import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { passwordHash } from '../src/auth.js';
import { openDatabase } from '../src/database.js';
import { championCatalog } from '../src/champions.js';

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'zhckt-test-'));
  const dbPath = join(directory, 'test.sqlite');
  const db = openDatabase(dbPath);
  const password = 'testing-password-123';
  db.prepare('INSERT INTO users VALUES (?, ?, ?, ?)').run(randomUUID(), 'owner', await passwordHash(password), 'owner');
  db.close();
  const app = await createApp({ dbPath, origins: ['http://localhost:5173'] });
  t.after(async () => {
    for (const socket of app.websocketServer.clients) socket.terminate();
    await app.close();
    rmSync(directory, { recursive: true });
  });
  async function call(method, url, payload, status = 200, headers = {}, remoteAddress = '127.0.0.1') {
    const response = await app.inject({ method, url, payload, headers, remoteAddress });
    assert.equal(response.statusCode, status, method + ' ' + url + ': ' + response.body);
    return response.body ? response.json() : null;
  }
  const login = (username, password) => call('POST', '/api/auth/login', { username, password });
  const owner = { authorization: 'Bearer ' + (await login('owner', password)).token };
  const players = [];
  for (let i = 0; i < 8; i++) {
    players.push(await call('POST', '/api/players', { name: 'Private ' + i, nickname: 'P' + i,
      riotId: 'Riot' + i + '#EUW', cameraUrl: 'https://vdo.ninja/?view=example' }, 201, owner));
  }
  async function create(options = {}, headers = owner) {
    const state = await call('POST', '/api/tournaments', { name: 'Test', format: 'single', bestOf: 1,
      playerIds: players.map(player => player.id), ...options }, 201, headers);
    return { state, path: '/api/tournaments/' + state.id };
  }
  return { app, call, owner, players, create, login, password, dbPath };
}

const game = (winnerId, suffix = '') => ({ winnerId, reason: 'first_blood',
  championA: suffix === '' ? 'Ahri' : championCatalog.champions[Number(suffix) * 2].id,
  championB: suffix === '' ? 'Jax' : championCatalog.champions[Number(suffix) * 2 + 1].id, durationSeconds: 101 });

test('Swagger, organizer permissions, private profiles and revision-safe wheel', async t => {
  const { app, call, owner, players, create, login, password } = await fixture(t);
  const docs = await app.inject('/docs/');
  assert.equal(docs.statusCode, 200);
  assert.match(docs.body, /swagger-ui/);
  assert.equal((await app.inject('/docs/static/swagger-ui-bundle.js')).statusCode, 200);
  const spec = await call('GET', '/docs/json');
  assert.ok(spec.paths['/api/tournaments/{tournamentId}/predictions/mine'].put.security);
  const preflight = await app.inject({ method: 'OPTIONS', url: '/api/players', headers: {
    origin: 'http://localhost:5173', 'access-control-request-method': 'POST',
  } });
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.equal((await app.inject({ url: '/health', headers: { origin: 'https://unlisted.example' } }))
    .headers['access-control-allow-origin'], undefined);
  await call('GET', '/api/players', null, 401);
  await call('POST', '/api/auth/login', { username: 'owner', password: 'incorrect' }, 401);
  await call('POST', '/api/players', { name: 'Other', nickname: 'Other', riotId: players[0].riotId }, 409, owner);
  const organizer = await call('POST', '/api/organizers', { username: 'referee', password }, 201, owner);
  const referee = { authorization: 'Bearer ' + (await login('referee', password)).token };
  assert.equal((await call('GET', '/api/auth/me', null, 200, referee)).role, 'organizer');
  await call('GET', '/api/organizers', null, 403, referee);
  assert.equal((await call('GET', '/api/organizers', null, 200, owner)).length, 1);
  let { state, path } = await create();
  await call('POST', path + '/start', null, 409, owner);
  await call('POST', path + '/draw', { mode: 'wheel', revision: state.revision }, 403, referee);
  await call('PUT', path + '/organizers/' + organizer.id, null, 204, owner);
  assert.equal((await call('GET', path + '/organizers', null, 200, owner))[0].id, organizer.id);
  for (let i = 1; i <= 8; i++) {
    const old = state.revision;
    state = await call('POST', path + '/draw', { mode: 'wheel', revision: old }, 200, referee);
    assert.equal(state.participants.filter(p => p.slot !== null).length, i);
    await call('POST', path + '/draw', { mode: 'wheel', revision: old }, 409, referee);
  }
  await call('POST', path + '/draw', { mode: 'wheel', revision: state.revision }, 409, referee);
  assert.doesNotMatch(JSON.stringify(await call('GET', path)), /Private|#EUW|vdo\.ninja/);
  await call('DELETE', path + '/organizers/' + organizer.id, null, 204, owner);
  await call('POST', path + '/start', null, 403, referee);
  await call('POST', '/api/auth/logout', null, 204, referee);
  await call('GET', '/api/auth/me', null, 401, referee);
});

test('Private result proposal, manual confirmation, correction audit and independent camera slots', async t => {
  const { call, owner, players, create } = await fixture(t);
  let { state, path } = await create();
  state = await call('POST', path + '/draw', { mode: 'quick', revision: state.revision }, 200, owner);
  state = await call('POST', path + '/start', null, 200, owner);
  const broadcastPath = path + '/broadcast';
  const first = await call('PATCH', broadcastPath, { revision: 0, matchId: 'W1', camera1: { playerId: players[0].id },
    camera2: { url: 'https://streamkit.discord.com/overlay/voice', kind: 'streamkit', css: '.voice {color:red}' } }, 200, owner);
  const second = await call('PATCH', broadcastPath, { revision: first.revision, matchId: 'W2',
    statisticsPlayerId: players[1].id }, 200, owner);
  assert.deepEqual(second.camera1, first.camera1);
  assert.deepEqual(second.camera2, first.camera2);
  await call('GET', broadcastPath, null, 401);
  await call('PATCH', broadcastPath, { revision: 0, camera1: null }, 409, owner);
  await call('PATCH', broadcastPath, { revision: second.revision, camera1: { playerId: players[0].id, kind: 'streamkit' } }, 400, owner);
  const m = state.matches.find(match => match.id === 'W1');
  const url = path + '/matches/W1';
  const proposed = await call('PUT', url + '/proposal', { revision: state.revision, ...game(m.playerA) }, 200, owner);
  assert.equal((await call('GET', path)).games.length, 0);
  await call('GET', url + '/proposal', null, 401);
  assert.equal((await call('GET', url + '/proposal', null, 200, owner)).id, proposed.id);
  const confirm = { revision: state.revision, proposalId: proposed.id };
  state = await call('POST', url + '/proposal/confirm', confirm, 200, owner);
  assert.equal((await call('POST', url + '/proposal/confirm', confirm, 200, owner)).revision, state.revision);
  await call('GET', url + '/proposal', null, 404, owner);
  const correction = { revision: state.revision, explanation: 'Checked replay', ...game(m.playerB) };
  state = await call('PATCH', url + '/games/1', correction, 200, owner);
  assert.equal(state.games[0].winner_id, m.playerB);
  const audit = await call('GET', path + '/corrections', null, 200, owner);
  assert.equal(audit[0].before.winner_id, m.playerA);
  assert.equal(audit[0].after.winner_id, m.playerB);
  for (const matchId of ['W2', 'W5']) {
    const match = state.matches.find(row => row.id === matchId);
    state = await call('POST', path + '/matches/' + matchId + '/games', {
      requestId: randomUUID(), revision: state.revision, ...game(match.playerA),
    }, 200, owner);
  }
  await call('PATCH', url + '/games/1', { ...correction, ...game(m.playerA), revision: state.revision }, 409, owner);
  assert.equal((await call('GET', path)).revision, state.revision);
  assert.equal((await call('GET', path + '/corrections', null, 200, owner)).length, 1);
  assert.ok((await call('GET', path + '/stats')).some(row => row.averageDurationSeconds === 101));
});

test('Predictions, private editing, real-time updates, both brackets and separate reset BO', async t => {
  const { app, call, owner, players, create } = await fixture(t);
  const socket = await app.injectWS('/ws', { socket: { remoteAddress: '127.0.0.1' } });
  t.after(() => socket.terminate());
  for (const [format, reset] of [['double', true], ['single', false], ['double', false]]) {
    const viewerIp = format === 'single' ? '192.0.2.2' : reset ? '192.0.2.1' : '192.0.2.3';
    let { state, path } = await create({ format, ...(reset ? {
      grandFinalReset: true, finalBestOf: 5, resetFinalBestOf: 3,
    } : {}) });
    state = await call('POST', path + '/draw', { mode: 'quick', revision: state.revision }, 200, owner);
    const slots = state.participants.map(p => p.id);
    const order = [0, 1, 4, 5, 6, 2, 3, 7].map(i => slots[i]);
    const predictions = path + '/predictions';
    const changed = new Promise(resolve => socket.once('message', bytes => resolve(JSON.parse(bytes))));
    const pick = await call('POST', predictions, { nickname: 'Viewer', playerIds: order }, 201, {}, viewerIp);
    assert.equal((await changed).type, 'predictions.updated');
    const headers = { 'x-prediction-token': pick.editToken };
    await call('GET', predictions + '/mine', null, 401);
    assert.deepEqual((await call('GET', predictions + '/mine', null, 200, headers)).playerIds, order);
    const edit = { nickname: 'Viewer2', playerIds: order, revision: pick.revision };
    await call('PUT', predictions + '/mine', edit, 200, headers);
    await call('PUT', predictions + '/mine', edit, 409, headers);
    const pub = await call('GET', predictions);
    assert.equal(pub.leaderboard, null);
    assert.doesNotMatch(JSON.stringify(pub), /Viewer|editToken/);
    assert.equal(pub.percentages.find(row => row.playerId === order[0]).places[0].percent, 100);
    const switched = [1, 0, 2, 3, 5, 4, 7, 6].map(index => order[index]);
    await call('POST', predictions, { nickname: 'Switched', playerIds: switched }, 201, {}, viewerIp);
    await call('POST', predictions, { nickname: 'Duplicate', playerIds: Array(8).fill(order[0]) }, 400, {}, viewerIp);
    state = await call('POST', path + '/start', null, 200, owner);
    await call('POST', predictions, { nickname: 'Late', playerIds: order }, 409, {}, viewerIp);
    await call('PUT', predictions + '/mine', { ...edit, revision: 1 }, 409, headers);
    for (let i = 0; state.status !== 'completed' && i < 30; i++) {
      const match = state.matches.find(row => ['ready', 'in_progress'].includes(row.status));
      assert.ok(match);
      if (match.id === 'F2' && match.status === 'ready') {
        assert.equal(match.bestOf, 3);
        assert.ok(Object.values(match.lockedChampions).every(locks => !locks.length));
      }
      const url = path + '/matches/' + match.id + '/games';
      const payload = { requestId: randomUUID(), revision: state.revision,
        ...game(match.id === 'F1' && reset ? match.playerB : match.playerA, i) };
      state = await call('POST', url, payload, 200, owner);
      assert.equal((await call('POST', url, payload, 200, owner)).revision, state.revision);
      if (match.id === 'F1' && reset && match.status === 'ready') {
        await call('POST', url, { ...payload, revision: state.revision, requestId: randomUUID() }, 409, owner);
      }
    }
    assert.equal(state.status, 'completed');
    assert.equal(new Set(state.standings.map(row => row.playerId)).size, 8);
    const result = await call('GET', predictions);
    if (format === 'single') assert.equal(result.leaderboard, null);
    else assert.deepEqual(result.leaderboard, [
      { nickname: 'Viewer2', points: 18 }, { nickname: 'Switched', points: 14 },
    ]);
  }
  socket.terminate();
});

test('Historical import survives reopening, keeps source scores and passes SQLite integrity', async t => {
  const { dbPath } = await fixture(t);
  const script = fileURLToPath(new URL('../src/import-first-tournament.js', import.meta.url));
  const run = () => {
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, ZHCKT_DB_PATH: dbPath,
      ZHCKT_IMPORT_PATH: fileURLToPath(new URL('./fixtures/tournament-history.json', import.meta.url)),
      ZHCKT_IMPORT_SOURCE_URL: 'https://example.invalid/test-tournament.json' } });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const imported = run();
  assert.equal(imported.games, 35);
  assert.equal(run().id, imported.id);
  const db = openDatabase(dbPath);
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM players WHERE riot_id IS NULL').get().n, 8);
  } finally { db.close(); }
  const reopened = await createApp({ dbPath });
  try {
    const state = (await reopened.inject('/api/tournaments/' + imported.id)).json();
    assert.equal(state.status, 'completed');
    const players = new Map(state.participants.map(player => [player.id, player.nickname]));
    assert.deepEqual(state.standings.slice(0, 4).map(row => players.get(row.playerId)),
      ['Player 1', 'Player 6', 'Player 8', 'Player 2']);
    assert.deepEqual(state.matches.filter(row => row.id.startsWith('F')).map(row =>
      [row.bestOf, players.get(row.winnerId), Math.max(row.scoreA, row.scoreB)]), [[5, 'Player 1', 3], [3, 'Player 1', 2]]);
  } finally { await reopened.close(); }
});
