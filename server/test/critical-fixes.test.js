import assert from 'node:assert/strict';
import { randomUUID, scryptSync } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { passwordHash, validPassword } from '../src/auth.js';
import { championId } from '../src/champions.js';
import { openDatabase } from '../src/database.js';
import { limits } from '../src/security.js';

async function fixture(t, options = {}) {
  const root = resolve(tmpdir());
  const directory = mkdtempSync(join(root, 'zhckt-regression-'));
  const dbPath = join(directory, 'test.sqlite');
  const db = openDatabase(dbPath);
  const password = 'regression-password';
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?)').run(randomUUID(), 'owner', await passwordHash(password), 'owner');
  db.close();
  const app = await createApp({ dbPath, ...options });
  t.after(async () => {
    await app.close();
    assert.ok(resolve(directory).startsWith(root + sep));
    rmSync(directory, { recursive: true, force: true });
  });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'owner', password } });
  assert.equal(login.statusCode, 200);
  const headers = { authorization: 'Bearer ' + login.json().token };
  async function call(method, url, payload, expected = 200, extra = {}) {
    const response = await app.inject({ method, url, payload, headers, ...extra });
    assert.equal(response.statusCode, expected, response.body);
    return response.body ? response.json() : null;
  }
  const players = [];
  for (let i = 0; i < 8; i++) players.push(await call('POST', '/api/players', {
    name: 'Player ' + i, nickname: 'P' + i, riotId: 'Riot' + i + '#TEST',
  }, 201));
  async function tournament(start = false) {
    let state = await call('POST', '/api/tournaments', { name: 'Regression', format: 'single', bestOf: 5,
      playerIds: players.map(p => p.id) }, 201);
    const path = '/api/tournaments/' + state.id;
    if (start) {
      state = await call('POST', path + '/draw', { mode: 'quick', revision: state.revision });
      state = await call('POST', path + '/start');
    }
    return { state, path };
  }
  return { app, dbPath, call, headers, password, players, tournament };
}

test('Canonical champions protect results, proposals, corrections and idempotent retries', async t => {
  const { call, tournament } = await fixture(t);
  const catalog = await call('GET', '/api/champions');
  assert.ok(catalog.champions.length > 150);
  for (const alias of ['Ahri', 'Ари', '103', ' AHRI ']) assert.equal(championId(alias), 'ahri');
  for (const alias of ['Wukong', 'Вуконг', 'MonkeyKing']) assert.equal(championId(alias), 'monkeyking');
  assert.throws(() => championId('Ahri\u200b'));
  assert.throws(() => championId('not-a-real-champion'));
  let { state, path } = await tournament(true);
  const match = state.matches.find(m => m.id === 'W1');
  const url = path + '/matches/W1';
  const payload = { requestId: randomUUID(), revision: state.revision, winnerId: match.playerA,
    championA: 'Ahri', championB: 'Jax', reason: 'first_blood' };
  state = await call('POST', url + '/games', payload);
  const retry = await call('POST', url + '/games', { ...payload, championA: 'Ари', championB: 'Джакс' });
  assert.equal(retry.revision, state.revision);
  assert.equal(retry.games.length, 1);
  await call('POST', url + '/games', { ...payload, revision: state.revision, requestId: randomUUID(), championA: 'Ари' }, 409);
  await call('POST', url + '/games', { ...payload, revision: state.revision, requestId: randomUUID(), championA: 'invented' }, 400);
  const { requestId, ...proposal } = { ...payload, revision: state.revision, championA: 'invented' };
  await call('PUT', url + '/proposal', proposal, 400);
  await call('PATCH', url + '/games/1', { ...proposal, explanation: 'Invalid correction' }, 400);
  assert.equal((await call('GET', path)).revision, state.revision);
  assert.equal((await call('GET', path + '/corrections')).length, 0);
  const offered = await call('PUT', url + '/proposal', { ...proposal, championA: 'Вуконг' });
  assert.equal(offered.championA, 'monkeyking');
  state = await call('POST', url + '/proposal/confirm', { revision: state.revision, proposalId: offered.id });
  assert.deepEqual(state.matches.find(m => m.id === 'W1').lockedChampions[match.playerA], ['ahri', 'monkeyking']);
  await call('POST', url + '/games', { ...payload, revision: state.revision, requestId: randomUUID(), championA: 'Wukong' }, 409);
});

test('Player revisions reject missing and stale versions without losing newer fields', async t => {
  const { app, call, players, headers } = await fixture(t);
  const { id, ...original } = players[0];
  const path = '/api/players/' + id;
  const { revision, ...unversioned } = original;
  await call('PUT', path, unversioned, 400);
  const newer = await call('PUT', path, { ...original, cameraUrl: 'https://vdo.ninja/?view=new-camera' });
  assert.equal(newer.revision, original.revision + 1);
  await call('PUT', path, { ...original, nickname: 'Stale name' }, 409);
  assert.deepEqual(await call('GET', path), newer);
  const { id: ignored, ...current } = newer;
  const attempts = await Promise.all(['One', 'Two'].map(nickname => app.inject({ method: 'PUT', url: path,
    headers, payload: { ...current, nickname } })));
  assert.deepEqual(attempts.map(r => r.statusCode).sort(), [200, 409]);
  const winner = attempts.find(r => r.statusCode === 200).json();
  assert.equal(winner.cameraUrl, newer.cameraUrl);
  assert.equal(winner.revision, newer.revision + 1);
});

test('Login rate limit cannot be bypassed by forged proxy headers or another username', async t => {
  const { app } = await fixture(t);
  const address = '192.0.2.10';
  for (let i = 0; i < limits.login.max; i++) {
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: address,
      headers: { 'x-forwarded-for': '198.51.100.' + i }, payload: { username: i % 2 ? 'owner' : 'missing', password: 'wrong' } });
    assert.equal(response.statusCode, 401);
    assert.equal(response.json().message, 'Invalid credentials.');
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  const blocked = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: address,
    headers: { 'x-forwarded-for': '203.0.113.1' }, payload: { username: 'someoneelse', password: 'wrong' } });
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  const other = await app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.0.2.11',
    payload: { username: 'owner', password: 'wrong' } });
  assert.equal(other.statusCode, 401);
});

test('Predictions are throttled across tournaments and edits preserve the last accepted version', async t => {
  const { app, players, tournament, call } = await fixture(t);
  const { path } = await tournament();
  const other = await tournament();
  const payload = { nickname: 'Viewer', playerIds: players.map(p => p.id) };
  const saved = [];
  for (let i = 0; i < limits.predictionCreate.max; i++) saved.push(await call('POST', path + '/predictions', payload, 201, { headers: {} }));
  const blocked = await app.inject({ method: 'POST', url: other.path + '/predictions', payload });
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  assert.equal((await call('GET', path + '/predictions')).total, limits.predictionCreate.max);
  const headers = { 'x-prediction-token': saved[0].editToken };
  for (let revision = 0; revision < limits.predictionEdit.max; revision++) {
    await call('PUT', path + '/predictions/mine', { ...payload, revision }, 200, { headers });
  }
  await call('PUT', path + '/predictions/mine', { ...payload, revision: limits.predictionEdit.max }, 429, { headers });
  assert.equal((await call('GET', path + '/predictions/mine', undefined, 200, { headers })).revision, limits.predictionEdit.max);
});

test('Production configuration hides Swagger and applies safe response and body limits', async t => {
  const { app, headers } = await fixture(t, { docs: false });
  for (const url of ['/docs/', '/docs/json', '/docs/yaml', '/docs/static/swagger-ui-bundle.js']) {
    assert.equal((await app.inject(url)).statusCode, 404);
  }
  const profile = await app.inject({ url: '/api/players', headers });
  assert.equal(profile.headers['cache-control'], 'no-store');
  assert.equal(profile.headers['x-content-type-options'], 'nosniff');
  assert.equal(profile.headers['referrer-policy'], 'no-referrer');
  const oversized = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'owner', password: 'x'.repeat(129 * 1024) } });
  assert.equal(oversized.statusCode, 413);
  assert.equal((await app.inject('/health')).statusCode, 200);
});

test('Async password hashes keep legacy hashes valid, yield to I/O and bound concurrent work', async () => {
  const salt = '1234567890abcdef1234567890abcdef';
  const legacy = salt + ':' + scryptSync('legacy-password', salt, 64).toString('hex');
  const operation = validPassword('legacy-password', legacy);
  assert.ok(operation instanceof Promise);
  await nextTurn();
  assert.equal(await operation, true);
  assert.equal(await validPassword('wrong', legacy), false);
  assert.equal(await validPassword('legacy-password', 'corrupt-hash'), false);
  const results = await Promise.allSettled(Array.from({ length: 12 }, () => validPassword('legacy-password', legacy)));
  assert.equal(results.filter(r => r.status === 'fulfilled' && r.value === true).length, 8);
  assert.ok(results.filter(r => r.status === 'rejected').every(r => r.reason.statusCode === 503));
});

test('Upgrade canonicalizes existing aliases atomically, retains correction history and is repeatable', async t => {
  const { dbPath, call, tournament, players } = await fixture(t);
  const { state, path } = await tournament(true);
  const match = state.matches.find(m => m.id === 'W1');
  const recorded = await call('POST', path + '/matches/W1/games', { revision: state.revision, requestId: randomUUID(),
    winnerId: match.playerA, championA: 'Ahri', championB: 'Jax', reason: 'first_blood' });
  await call('PATCH', path + '/matches/W1/games/1', { revision: recorded.revision, explanation: 'Historical correction',
    winnerId: match.playerA, championA: 'Ahri', championB: 'Jax', reason: '100_cs' });
  let db = new DatabaseSync(dbPath);
  db.exec("DELETE FROM schema_migrations WHERE name = '005-canonical-champion-ids'");
  db.exec("UPDATE games SET champion_a='Ари', champion_b='Wukong'");
  db.exec("UPDATE game_corrections SET before_json=json_set(before_json, '$.champion_a', 'Ари')");
  const originalAudit = db.prepare('SELECT * FROM game_corrections ORDER BY id').all();
  db.close();
  db = openDatabase(dbPath);
  assert.deepEqual({ ...db.prepare('SELECT champion_a, champion_b FROM games').get() }, { champion_a: 'ahri', champion_b: 'monkeyking' });
  assert.equal(db.prepare('SELECT revision FROM players WHERE id=?').get(players[0].id).revision, 0);
  assert.deepEqual(db.prepare('SELECT * FROM game_corrections ORDER BY id').all(), originalAudit);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
  db = openDatabase(dbPath);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE name = '005-canonical-champion-ids'").get().n, 1);
  db.exec("DELETE FROM schema_migrations WHERE name = '005-canonical-champion-ids'");
  db.exec("UPDATE games SET champion_a='unknown-champion', champion_b='Вуконг'");
  db.close();
  assert.throws(() => openDatabase(dbPath), /migration rolled back/);
  db = new DatabaseSync(dbPath);
  assert.equal(db.prepare('SELECT champion_b FROM games').get().champion_b, 'Вуконг');
  db.close();
});

test('A populated pre-fix database gets player revisions without losing private settings', () => {
  const directory = mkdtempSync(join(tmpdir(), 'zhckt-migration-'));
  const path = join(directory, 'legacy.sqlite');
  let db;
  try {
    db = new DatabaseSync(path);
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY) STRICT');
    for (const name of readdirSync(new URL('../src/migrations/', import.meta.url)).filter(n => n < '004').sort()) {
      db.exec(readFileSync(new URL('../src/migrations/' + name, import.meta.url), 'utf8'));
      db.prepare('INSERT INTO schema_migrations VALUES (?)').run(name);
    }
    db.prepare('INSERT INTO players (id,name,nickname,riot_id,camera_url,streamkit_css) VALUES (?,?,?,?,?,?)')
      .run(randomUUID(), 'Private name', 'Nickname', 'Name#TAG', 'https://vdo.ninja/?view=legacy', '.voice {color:red}');
    db.close();
    db = openDatabase(path);
    const player = db.prepare('SELECT * FROM players').get();
    assert.equal(player.revision, 0);
    assert.equal(player.camera_url, 'https://vdo.ninja/?view=legacy');
    assert.equal(player.streamkit_css, '.voice {color:red}');
  } finally {
    db?.close();
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    rmSync(directory, { recursive: true, force: true });
  }
});
