import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer as httpServer } from 'node:http';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { createApp } from '../../server/src/app.js';
import { openDatabase } from '../../server/src/database.js';
import { passwordHash } from '../../server/src/auth.js';

const root = resolve(tmpdir()), directory = mkdtempSync(join(root, 'zhckt-unified-')), dbPath = join(directory, 'test.sqlite');
const password = 'unified-test-password', db = openDatabase(dbPath), executable = process.env.ZHCKT_TEST_EXE;
db.prepare('INSERT INTO users VALUES (?,?,?,?)').run(randomUUID(), 'testowner', await passwordHash(password), 'owner'); db.close();
let raw = { connected: true, stale: true, paused: false, snapshot: null }, frames = [], seq = 0, feed, feedServer, relay, browser, vite, nativeProcess, app, page;
const streamId = randomUUID();
function emit(state) {
  const receivedAt = new Date().toISOString();
  raw = { connected: true, stale: false, paused: false, receivedAt, snapshot: { schema: 'rift-bluebottle-relay@1', state } };
  frames.push({ seq: ++seq, game: 1, receivedAt, state });
  feed?.send(JSON.stringify({ type: 'ingame-state-update', state }));
}
try {
  let bluebottleUrl;
  if (executable) {
    const require = createRequire(new URL('../../server/package.json', import.meta.url));
    const { WebSocketServer } = require('ws');
    feedServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise(resolve => feedServer.once('listening', resolve));
    feedServer.on('connection', socket => { feed = socket; socket.send(JSON.stringify({ type: 'gameStatus', gameState: 2 })); });
    process.env.ZHCKT_BLUEBOTTLE_UPSTREAM_PORT = String(feedServer.address().port);
    bluebottleUrl = 'http://127.0.0.1:58871';
  } else {
    relay = httpServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      const result = url.pathname === '/frames' ? { ...raw, snapshot: undefined, streamId, game: 1, frames: url.searchParams.has('after') ? frames.filter(f => f.seq > Number(url.searchParams.get('after'))) : frames.slice(-1) } : raw;
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result));
    });
    await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve));
    bluebottleUrl = 'http://127.0.0.1:' + relay.address().port;
  }
  app = await createApp({ dbPath, bluebottleUrl });
  const base = await app.listen({ host: '127.0.0.1', port: executable ? 3000 : 0 });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'testowner', password } });
  const headers = { authorization: 'Bearer ' + login.json().token };
  async function api(url, method = 'GET', payload) { const res = await app.inject({ method, url, payload, headers }); assert(res.statusCode < 300, res.body); return res.statusCode === 204 ? null : res.json(); }
  async function until(fn, description) { for (let i = 0; i < 100; i++) { const result = await fn(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 100)); } assert.fail(description); }
  if (executable) {
    nativeProcess = spawn(resolve(executable), [], { windowsHide: true, env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=39231', WEBVIEW2_USER_DATA_FOLDER: join(directory, 'webview') } });
    await until(async () => { try { browser = await chromium.connectOverCDP('http://127.0.0.1:39231', { timeout: 500 }); return browser; } catch { return false; } }, 'Native WebView did not start');
    page = browser.contexts()[0].pages().find(p => !p.url().startsWith('devtools:')) || await browser.contexts()[0].waitForEvent('page');
  } else {
    process.env.ZHCKT_API_TARGET = base; vite = await createServer({ server: { port: 0, strictPort: false } }); await vite.listen();
    browser = await chromium.launch({ channel: 'msedge', headless: true }); page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(vite.resolvedUrls.local[0]);
  }
  page.setDefaultTimeout(12000); await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const command = value => page.locator(`[data-command="${value}"]`).first(), comp = value => page.locator(`[data-competition="${value}"]`).first();
  const modal = page.locator('#modal'), field = name => modal.locator(`[name="${name}"]`), submit = () => modal.locator('.modal-actions .primary').click(), closed = () => modal.waitFor({ state: 'hidden' });
  await page.locator('[name="username"]').fill('testowner'); await page.locator('[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Ready to broadcast.' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#connection').textContent.includes('Server unavailable'));
  assert.equal(await page.locator('a[href*="manage"]').count(), 0);
  await command('page:teams').click();
  for (let i = 0; i < 8; i++) {
    await command('new-player').click(); await field('name').fill('Player ' + i); await field('fullName').fill('Full Name ' + i); await field('riotId').fill('Player' + i + '#TEST');
    if (i === 0) { await field('cameraUrl').fill('https://vdo.ninja/?view=test'); await field('streamkitCss').fill('.voice { color: red; }'); }
    await submit(); await closed();
  }
  const players = await api('/api/players'); assert.equal(players.length, 8); assert.equal(players[0].name.startsWith('Full Name'), true);
  console.log('PASS unified profiles');
  await command('page:tournaments').click(); await command('new-tournament').click();
  await field('name').fill('Unified Double'); await field('format').selectOption('double');
  await modal.locator('summary').click(); await field('w1').selectOption('3'); await field('finalBestOf').selectOption('5'); await field('resetFinalBestOf').selectOption('1');
  for (const input of await modal.locator('[name="playerId"]').all()) await input.check();
  await submit(); await closed();
  let t = (await api('/api/studio/state')).state.tournaments[0], tourPath = '/api/tournaments/' + t.id;
  assert.equal(t.finalBestOf, 5); assert.equal(t.resetFinalBestOf, 1); assert.equal(t.roundFormats.w1, 3);
  await command('page:bracket').click();
  for (let i = 1; i <= 8; i++) { await comp('draw:wheel').click(); await until(async () => (await api(tourPath)).participants.filter(p => p.slot !== null).length === i, 'Wheel assignment'); await page.waitForTimeout(950); }
  await comp('start').click(); await until(async () => (await api(tourPath)).status === 'in_progress', 'Tournament start');
  t = await api(tourPath); const match = t.matches.find(m => m.id === 'W1');
  assert.equal(new Set(t.participants.map(p => p.slot)).size, 8);
  console.log('PASS round settings, wheel and tournament start');
  await page.locator('[data-competition="match"][data-id="W1"]').click();
  await field('winnerId').selectOption(match.playerA); await field('championA').fill('invented champion'); await field('championB').fill('Jax'); await submit();
  await modal.locator('.form-error').filter({ hasText: /champion/i }).waitFor(); assert.equal((await api(tourPath)).games.length, 0);
  await field('championA').fill('Ари');
  const roster = [match.playerB, match.playerA].map((id, index) => { const profile = players.find(p => p.id === id); return { playerName: profile.riotId.split('#')[0], playerHashtag: 'TEST', champion: index ? 'Ahri' : 'Jax', championAssets: { alias: index ? 'Ahri' : 'Jax' }, level: 6, health: { current: 800, max: 1000 }, resource: { type: 0, current: 300, max: 400 }, respawnAt: 0, creepScore: 90, kills: 0 }; });
  const game = { isTestingEnvironment: false, gameTime: 120, patch: '16.22.1', tabs: { Order: { players: [roster[0]] }, Chaos: { players: [roster[1]] } }, scoreboard: { teams: [{ kills: 0, towers: 0, gold: 3000 }, { kills: 0, towers: 0, gold: 3000 }] } };
  if (executable) await until(() => feed, 'Managed relay must connect to test upstream');
  emit(structuredClone(game));
  await until(async () => (await api('/api/studio/state')).status.connected, 'BlueBottle must reach HUD');
  const view = await api('/api/studio/state'); assert.equal(view.state.tournaments.find(t => t.id === view.state.tournamentId).matches.find(m => m.id === 'W1').teamIds[0], match.playerB);
  await comp('track').click(); await modal.locator('#bluebottle-result-status').filter({ hasText: /90 CS/ }).waitFor();
  game.gameTime = 121; game.tabs.Chaos.players[0].creepScore = 100; emit(structuredClone(game));
  await comp('confirm').waitFor(); assert.equal((await api(tourPath)).games.length, 0);
  await comp('confirm').click(); await closed();
  assert.equal((await api(tourPath)).games[0].winner_id, match.playerA);
  console.log('PASS BlueBottle relay, identity mapping and confirmed proposal');
  await page.locator('[data-competition="match"][data-id="W1"]').click();
  await field('winnerId').selectOption(match.playerA); await field('championA').fill('Ари'); await field('championB').fill('Jax'); await submit();
  await modal.locator('.form-error').filter({ hasText: /locked|Fearless/i }).waitFor();
  await field('championA').fill('Garen'); await field('durationSeconds').fill('123'); await submit(); await closed();
  assert.equal((await api(tourPath)).matches.find(m => m.id === 'W5').playerA, match.playerA);
  await page.locator('[data-competition="match"][data-id="W1"]').click(); await comp('correct:W1:1').click();
  await field('durationSeconds').fill('125'); await field('explanation').fill('Verified against recording'); await submit(); await closed();
  assert.equal((await api(tourPath)).games[0].duration_seconds, 125); assert.equal((await api(tourPath + '/corrections')).length, 1);
  await comp('stats:' + t.id).click(); await page.getByRole('columnheader', { name: 'Win rate', exact: true }).waitFor();
  await page.getByRole('cell', { name: '100%', exact: true }).waitFor();
  assert.equal(await page.locator('tbody tr').first().locator('td').first().innerText(), players.find(p => p.id === match.playerA).nickname);
  assert.equal((await api('/api/stats/players')).find(p => p.id === match.playerA).wins, 2);
  await command('page:bracket').click();
  const artifacts = resolve('../audit/unified-studio'); mkdirSync(artifacts, { recursive: true }); await page.screenshot({ path: join(artifacts, executable ? 'native-bracket.png' : 'bracket.png'), fullPage: true });
  if (executable) feed.send(JSON.stringify({ type: 'gameStatus', gameState: 1 })); else raw = { ...raw, connected: false, stale: true };
  await until(async () => !(await api('/api/studio/state')).status.connected, 'Disconnect must clear HUD'); assert.equal((await api('/api/studio/overlay')).snapshot, null);
  await comp('delete:' + t.id).click(); await submit(); await closed(); assert.equal((await api('/api/tournaments')).length, 0);
  await command('page:tournaments').click(); await command('new-tournament').click();
  await field('name').fill('Quick single'); await field('format').selectOption('single');
  for (const input of await modal.locator('[name="playerId"]').all()) await input.check();
  await submit(); await closed();
  const quickId = (await api('/api/tournaments'))[0].id;
  await command('edit-tournament:' + quickId).click(); await field('name').fill('Quick single edited'); await field('bestOf').selectOption('1'); await submit(); await closed();
  assert.equal((await api('/api/tournaments/' + quickId)).bestOf, 1);
  await command('page:bracket').click(); await comp('draw:quick').click();
  await until(async () => (await api('/api/tournaments/' + quickId)).drawMode === 'quick', 'Quick draw');
  await comp('edit:' + quickId).click(); assert(await field('bestOf').isDisabled()); await command('close-modal').click();
  await comp('delete:' + quickId).click(); await submit(); await closed();
  await command('page:teams').click(); await command('edit-player:' + players[0].id).click(); await command('delete-player:' + players[0].id).click();
  assert.equal((await api('/api/players')).length, 8); // deletion requires the second explicit confirmation
  await submit(); await closed(); assert.equal((await api('/api/players')).length, 7);
  assert.deepEqual(errors, []);
  console.log('PASS unified studio: profiles, round BO/reset, 8 wheel draws + quick draw, pre/post-draw editing, start, champion validation, BlueBottle side mapping/proposal/confirmation, Fearless, correction audit, statistics, deletion, stale feed.');
} catch (error) {
  if (page) console.error((await page.locator('body').innerText()).slice(-2000)); throw error;
} finally {
  if (nativeProcess && nativeProcess.exitCode === null) { const ended = new Promise(resolve => nativeProcess.once('exit', resolve)); nativeProcess.kill(); await ended; }
  await browser?.close(); await vite?.close(); await app?.close();
  if (feedServer) { for (const socket of feedServer.clients) socket.terminate(); await new Promise(resolve => feedServer.close(resolve)); }
  if (relay) await new Promise(resolve => relay.close(resolve));
  if (nativeProcess) {
    let stopped = false; for (let i = 0; i < 25 && !stopped; i++) { try { await fetch('http://127.0.0.1:58871/status', { signal: AbortSignal.timeout(300) }); await new Promise(resolve => setTimeout(resolve, 200)); } catch { stopped = true; } }
    assert(stopped, 'App-owned relay must stop on app exit');
  }
  assert(resolve(directory).startsWith(root + sep));
  await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }).catch(error => { if (!executable || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error; console.warn('WebView temporary profile is still in use:', directory); });
}
