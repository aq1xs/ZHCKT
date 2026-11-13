import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';
import { passwordHash } from '../src/auth.js';
import domain from '../rift/lib/domain.js';

async function fixture(t, options = {}) {
  const root = resolve(tmpdir()), directory = mkdtempSync(join(root, 'zhckt-studio-')), dbPath = join(directory, 'test.sqlite');
  const db = openDatabase(dbPath);
  db.prepare('INSERT INTO users VALUES (?,?,?,?)').run(randomUUID(), 'owner', await passwordHash('studio-test-password'), 'owner');
  db.close();
  let app = await createApp({ dbPath, ...options });
  t.after(async () => { await app.close(); assert.ok(resolve(directory).startsWith(root + sep)); rmSync(directory, { recursive: true, force: true }); });
  const session = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'owner', password: 'studio-test-password' } });
  const headers = { authorization: 'Bearer ' + session.json().token };
  async function call(method, url, payload, expected = 200) {
    const response = await app.inject({ method, url, payload, headers });
    assert.equal(response.statusCode, expected, response.body);
    return response.statusCode === 204 ? null : response.json();
  }
  const state = () => call('GET', '/api/studio/state');
  const action = async (action, payload = {}, expected = 200, revision) => call('POST', '/api/studio/action', { action, payload, revision: revision ?? (await state()).revision }, expected);
  return { get app() { return app; }, call, state, action, dbPath,
    async restart() { await app.close(); app = await createApp({ dbPath, ...options }); } };
}

test('Large avatar CSS survives studio profile saves and reloads without truncation; invalid oversize preserves revision', async t => {
  const f=await fixture(t),css='/*'+ 'a'.repeat(220_000) +'*/\n.avatar{opacity:1}';
  const p=await f.call('POST','/api/players',{name:'Avatar',nickname:'Avatar',riotId:'Avatar#TEST'},201);
  await f.action('player',{id:p.id,name:p.nickname,riotId:p.riotId,profileRevision:p.revision,streamkitUrl:'https://streamkit.discord.com/overlay/voice/123/456',streamkitCss:css});
  const saved=await f.call('GET','/api/players/'+p.id);assert.equal(saved.streamkitCss,css);
  await f.action('player',{id:p.id,name:p.nickname,riotId:p.riotId,profileRevision:saved.revision,streamkitCss:'x'.repeat(2*1024*1024+1)},400);
  const preserved=await f.call('GET','/api/players/'+p.id);assert.equal(preserved.revision,saved.revision);assert.equal(preserved.streamkitCss,css);
  const overlay=await f.app.inject('/api/studio/overlay');assert.ok(!overlay.body.includes(css));assert.ok(!overlay.body.includes('/overlay/voice/123/456'));
  await f.restart();assert.equal((await f.call('GET','/api/players/'+p.id)).streamkitCss,css);
});

test('Unbound live HUD cannot record its telemetry into an unrelated tournament',async t=>{
  const raw=JSON.parse(readFileSync(new URL('./fixtures/bluebottle-1.14.json',import.meta.url)));
  const relay=createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(raw));});
  await new Promise(resolve=>relay.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>relay.close(resolve)));
  const f=await fixture(t,{studioSeed:domain.initialState(),bluebottleUrl:'http://127.0.0.1:'+relay.address().port});
  let before;for(let i=0;i<30;i++){before=await f.state();if(before.status.bluebottle.unbound)break;await new Promise(r=>setTimeout(r,50));}
  assert.equal(before.status.connected,true);assert.equal(before.status.bluebottle.unbound,true);assert.ok(before.snapshot);
  assert.deepEqual(await f.call('GET','/api/studio/bluebottle/raw'),raw);
  const match=domain.active(before.state).match;
  const rejected=await f.action('result',{winner:match.teamIds[0],matchId:match.id,expectedGame:1,useLive:true},409);
  assert.match(rejected.message,/participants do not match/);
  const after=await f.state();assert.deepEqual(after.state,before.state);assert.equal(after.revision,before.revision);
});

test('Studio shares canonical profiles, preserves private fields and rejects stale forms', async t => {
  const f = await fixture(t);
  assert.equal((await f.app.inject('/api/studio/state')).statusCode, 401);
  const p = await f.call('POST', '/api/players', { name: 'Private legal name', nickname: 'Ahri player', riotId: 'Player#RU', cameraUrl: 'https://example.com/private-camera', streamkitCss: 'private css' }, 201);
  const stale = await f.state();
  await f.call('PUT', '/api/players/' + p.id, { ...p, id: undefined, name: p.name, nickname: 'Changed elsewhere', riotId: p.riotId, revision: p.revision });
  await f.action('player', { id: p.id, name: 'Stale', riotId: p.riotId, profileRevision: 0 }, 409, stale.revision);
  const current = await f.call('GET', '/api/players/' + p.id);
  await f.action('player', { id: p.id, name: 'Updated studio', riotId: p.riotId, profileRevision: current.revision, teamId: '', role: 'MID', region: 'RU' });
  const updated = await f.call('GET', '/api/players/' + p.id);
  assert.equal(updated.cameraUrl, p.cameraUrl); assert.equal(updated.streamkitCss, p.streamkitCss); assert.equal(updated.name, p.name);
  assert.equal(updated.nickname, 'Updated studio');
  const overlay = await f.app.inject('/api/studio/overlay');
  assert.ok(!overlay.body.includes('private-camera')); assert.ok(!overlay.body.includes('private css')); assert.ok(!overlay.body.includes('Private legal name'));
  await f.restart(); assert.equal((await f.state()).state.players.find(x => x.id === p.id).role, 'MID');
});

test('Studio ZHCKT adapter uses existing draw, results, canonical champions and identity after side swap', async t => {
  const f = await fixture(t), players = [];
  for (let i = 0; i < 8; i++) players.push(await f.call('POST', '/api/players', { name: 'Player ' + i, nickname: 'P' + i, riotId: 'Player' + i + '#RU' }, 201));
  await f.action('tournament', { mode: 'zhckt', name: 'Canonical', format: 'double', bestOf: 3, playerIds: players.map(x => x.id), logo: '', finalBestOf: null, resetFinalBestOf: null });
  let s = (await f.state()).state, tournament = domain.active(s).tournament;
  assert.equal(tournament.origin, 'zhckt');
  await f.action('bracket'); await f.action('start');
  await f.action('selectMatch', { id: 'W1' }); await f.action('swap');
  await f.action('draft', { blue: { picks: ['Ари'], bans: [] }, red: { picks: ['Jax'], bans: [] }, seconds: 30 });
  s = (await f.state()).state;
  const m = domain.active(s).match;
  await f.action('result', { winner: m.teamIds[0], matchId: m.id, expectedGame: 1, requestId: randomUUID(), reason: '100_cs', durationSeconds: 300 });
  const canonical = await f.call('GET', '/api/tournaments/' + tournament.id);
  assert.equal(canonical.games.length, 1); assert.equal(canonical.games[0].winner_id, m.teamIds[0]);
  assert.equal(canonical.games[0].champion_b, 'ahri'); assert.equal(canonical.games[0].champion_a, 'jax');
  assert.equal(canonical.games[0].reason, '100_cs');
  await f.action('draft', { blue: { picks: ['Ahri'], bans: [] }, red: { picks: ['Jax'], bans: [] } }, 400);
  await f.action('draft', { blue: { picks: ['invented'], bans: [] }, red: { picks: ['Jax'], bans: [] } }, 400);
  assert.deepEqual(domain.active((await f.state()).state).match.draft.blue.picks, []);
  const stats = await f.call('GET', '/api/stats/players'); assert.equal(stats.find(p => p.id === m.teamIds[0]).wins, 1);
});

test('Imported flexible series persist in SQLite without replacing ZHCKT data; auth and concurrent settings hold', async t => {
  const seed = domain.initialState();
  const f = await fixture(t, { studioSeed: seed });
  const before = await f.state();
  await f.action('settings', { scale: .8 });
  await f.action('settings', { scale: 1.1 }, 409, before.revision);
  assert.equal((await f.state()).state.settings.scale, .8);
  await f.action('draft', { blue: { picks: ['Ahri', 'Jax', 'Lux', 'Garen', 'Zed'] }, red: { picks: ['Akali', 'Ashe', 'Annie', 'Yasuo', 'Sona'] }, seconds: 45 });
  const m = domain.active((await f.state()).state).match;
  await f.action('result', { winner: m.teamIds[0], matchId: m.id, expectedGame: 1 });
  await f.restart();
  const restored = domain.active((await f.state()).state);
  assert.equal(restored.match.games.length, 1); assert.equal(restored.tournament.mode, '5v5');
  assert.deepEqual(await f.call('GET', '/api/tournaments'), []);
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/studio/action', payload: { action: 'settings', payload: { source: 'demo' }, revision: (await f.state()).revision } })).statusCode, 401);
  const account = await f.call('POST', '/api/organizers', { username: 'limited', password: 'limited-test-password' }, 201);
  assert.ok(account.id);
  const login = await f.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'limited', password: 'limited-test-password' } });
  const denied = await f.app.inject({ method: 'POST', url: '/api/studio/action', headers: { authorization: 'Bearer ' + login.json().token }, payload: { action: 'settings', payload: { source: 'demo' }, revision: (await f.state()).revision } });
  assert.equal(denied.statusCode, 403);
});

test('Telemetry is opt-in, authenticated and never automatically substituted with demo', async t => {
  const f = await fixture(t, { ingestKey: 'local-test-secret' });
  const payload = { schema: 'riftbroadcast/snapshot@1', game: { time: 30 }, teams: { blue: { players: [] }, red: { players: [] } } };
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/gamesense/ingest', payload })).statusCode, 401);
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/gamesense/ingest', payload, headers: { authorization: 'ApiKey local-test-secret' } })).statusCode, 200);
  assert.equal((await f.state()).snapshot.game.time, 30);
  await f.restart(); assert.equal((await f.state()).snapshot, null); assert.equal((await f.state()).status.source, 'live');
});

test('Approved profile links preserve existing identity, private fields and match references across import and restart', async t => {
  const root = resolve(tmpdir()), directory = mkdtempSync(join(root, 'zhckt-merge-')), dbPath = join(directory, 'test.sqlite');
  const originalId = randomUUID(), sourceId = randomUUID(), seed = domain.initialState();
  seed.players = [{ id: sourceId, name: 'Current Nick', riotId: 'NewId#RU', teamId: seed.teams[0].id, region: 'RU' }];
  seed.migrationPlayerLinks = { [sourceId]: originalId };
  const db = openDatabase(dbPath);
  db.prepare('INSERT INTO players (id,name,nickname,camera_url) VALUES (?,?,?,?)').run(originalId, 'Original full name', 'Old Nick', 'https://example.com/camera'); db.close();
  t.after(() => { assert.ok(resolve(directory).startsWith(root + sep)); rmSync(directory, { recursive: true, force: true }); });
  for (let i = 0; i < 2; i++) { const app = await createApp({ dbPath, studioSeed: seed }); await app.close(); }
  const restored = openDatabase(dbPath), player = restored.prepare('SELECT * FROM players').get();
  assert.equal(restored.prepare('SELECT count(*) AS n FROM players').get().n, 1);
  assert.equal(player.id, originalId); assert.equal(player.revision, 1); assert.equal(player.nickname, 'Current Nick'); assert.equal(player.riot_id, 'NewId#RU');
  assert.equal(player.name, 'Original full name'); assert.equal(player.camera_url, 'https://example.com/camera');
  const state = JSON.parse(restored.prepare('SELECT state FROM studio_workspace').get().state);
  assert.equal(state.playerMeta[originalId].teamId, seed.teams[0].id); assert.equal(state.playerMeta[sourceId], undefined); restored.close();
});

test('Captured-game preview is isolated and read-only', async () => {
  const snapshot = { schema: 'riftbroadcast/snapshot@1', game: { time: 30 }, teams: { blue: { players: [] }, red: { players: [] } } };
  const app = await createApp({ dbPath: ':memory:', studioSeed: domain.initialState(), studioFixture: snapshot });
  try {
    const overlay = (await app.inject('/api/studio/overlay')).json();
    assert.equal(overlay.status.source, 'fixture'); assert.equal(overlay.snapshot.game.time, 30);
    assert.equal((await app.inject({ method: 'POST', url: '/api/studio/action', payload: {} })).statusCode, 405);
  } finally { await app.close(); }
});

test('The original player endpoint cannot delete an identity used by a flexible studio series', async t => {
  let seed = domain.initialState();
  seed = domain.apply(seed, 'tournament', { mode: '1v1', name: 'Solo', bestOf: 3, fearless: true });
  seed = domain.apply(seed, 'player', { name: 'One', riotId: 'One#TEST' });
  seed = domain.apply(seed, 'player', { name: 'Two', riotId: 'Two#TEST' });
  seed = domain.apply(seed, 'series', { blue: seed.players[0].id, red: seed.players[1].id });
  const f = await fixture(t, { studioSeed: seed });
  await f.call('DELETE', '/api/players/' + seed.players[0].id, undefined, 409);
  assert.equal((await f.state()).state.players.length, 2);
});
