// Separate, read-only review server. Never injects fixtures into a live receiver.
const fs = require('node:fs');
const path = require('node:path');
const { active } = require('../lib/domain');
const args = process.argv.slice(2);
const root = path.resolve(args.find(a => !a.startsWith('--')) || path.join(__dirname, '..', 'tests', 'fixtures', 'captures', '2026-09-23T17-17-52-047Z'));
const mode = args.find(a => a.startsWith('--mode='))?.slice(7) || '5v5';
const port = Number(args.find(a => a.startsWith('--port='))?.slice(7) || 8081);
if (!['1v1', '5v5'].includes(mode) || !Number.isInteger(port) || port < 1024 || [3000, 8080].includes(port) || port > 65535) throw Error('Use --mode=1v1|5v5 and a review port other than 3000 or 8080.');
const snapshot = JSON.parse(fs.readFileSync(path.join(root, 'projector-snapshot.json'), 'utf8'));
const state = JSON.parse(fs.readFileSync(path.join(root, 'studio-state.json'), 'utf8'));
const { tournament } = active(state); tournament.mode = mode;
state.settings.source = 'live'; state.settings.scene = 'ingame';
if (args.includes('--early')) { snapshot.game.time = 60; snapshot.game.clock = '1:00'; }
void (async () => {
  const { createApp } = await import('../../src/app.js');
  const app = await createApp({ dbPath: ':memory:', studioSeed: state, studioFixture: snapshot, ingestKey: '' });
  await app.listen({ port, host: '127.0.0.1' });
  console.log(`Read-only ${mode} capture review: http://127.0.0.1:${port}/overlay?preview=1`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.close().then(() => process.exit(0)));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
