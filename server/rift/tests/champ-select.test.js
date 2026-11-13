const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeEvent, createDraftFeed } = require('../lib/champ-select');
const { initialState, apply, active } = require('../lib/domain');
const catalog = require('../../../desktop/public/assets/catalog.json');
const { event } = require('./fixtures/champ-select');

test('LCU IDs, hover/lock, bans, timer, missing players and swaps', () => {
  const input = event();
  let d = normalizeEvent(input, catalog, 1000);
  assert.equal(d.myTeam.picks[0], 'Camille');
  assert.equal(d.myTeam.players[0].locked, false);
  assert.equal(d.theirTeam.picks[0], 'Ornn');
  assert.equal(d.myTeam.bans[0], 'Ahri');
  assert.equal(d.endsAt, 31000);
  input.data.actions[0][0].completed = true;
  input.data.myTeam[0].championId = 164;
  d = normalizeEvent(input, catalog, 1000);
  assert.equal(d.myTeam.players[0].locked, true);
  input.data.myTeam[0].championId = 98; // post-lock trade: roster wins over old action
  assert.equal(normalizeEvent(input, catalog).myTeam.picks[0], 'Shen');
  input.data.theirTeam = []; input.data.timer = {};
  d = normalizeEvent(input, catalog);
  assert.equal(d.seconds, null); assert.deepEqual(d.theirTeam.players, []);
});
test('unknown champion IDs stay unknown and malformed structures are rejected', () => {
  const input = event(); input.data.myTeam[0].championId = 99999;
  assert.equal(normalizeEvent(input, catalog).myTeam.picks[0], '#99999');
  input.data.myTeam.push({ ...input.data.myTeam[0] });
  assert.throws(() => normalizeEvent(input, catalog));
  input.data.myTeam.pop(); input.data.bans.myTeamBans = 'bad';
  assert.throws(() => normalizeEvent(input, catalog));
  assert.equal(normalizeEvent({ module: 'lcu-champ-select', eventType: 'Delete' }, catalog), null);
});
test('explicit side mapping, disconnect freeze, out-of-order messages and binding lifetime', () => {
  let state = initialState(); const feed = createDraftFeed(catalog);
  feed.connect(); feed.receive(event(), 1000);
  assert.equal(feed.view(state, 1000).draft, null);
  feed.control(state, { mode: 'companion', myTeamSide: 'red' });
  assert.equal(feed.view(state, 5000).draft.red.picks[0], 'Camille');
  assert.equal(feed.view(state, 5000).draft.seconds, 26);
  const old = event(); old.timestamp = '2026-09-26T00:00:00Z';
  assert.equal(feed.receive(old, 5000), false);
  feed.disconnect(6000);
  assert.equal(feed.view(state, 10000).draft.seconds, 25);
  assert.equal(feed.view(state, 10000).stale, true);
  state = apply(state, 'swap'); assert.equal(feed.view(state).enabled, false);
  feed.control(state, { mode: 'companion', myTeamSide: 'blue' });
  state = apply(state, 'settings', { source: 'demo' }); assert.equal(feed.view(state).enabled, false);
});
test('capturing requires complete locked known rosters; result starts a fresh binding', () => {
  let state = initialState(); const feed = createDraftFeed(catalog);
  feed.connect(); feed.receive(event()); feed.control(state, { mode: 'companion', myTeamSide: 'blue' });
  assert.throws(() => feed.confirmed(state), /must be locked/);
  feed.receive(event(true));
  state = apply(state, 'draft', feed.confirmed(state));
  assert.equal(active(state).match.draft.blue.picks.length, 5);
  state = apply(state, 'result', { winner: active(state).match.teamIds[0], expectedGame: 1 });
  assert.equal(feed.view(state).enabled, false);
  assert.equal(active(state).match.games.length, 1);
});
test('duel without action lists can receive ARAM assignments; empty/delete never revive a saved draft', () => {
  const state = initialState(); active(state).tournament.mode = '1v1';
  const feed = createDraftFeed(catalog), e = event(true, true); e.data.actions = [];
  feed.connect(); feed.receive(e); feed.control(state, { mode: 'companion', myTeamSide: 'blue' });
  assert.equal(feed.confirmed(state).blue.picks[0], 'Camille');
  feed.receive({ module: 'lcu-champ-select', eventType: 'Delete' });
  assert.equal(feed.view(state).draft, null);
  assert.throws(() => feed.confirmed(state));
  assert.equal(createDraftFeed(catalog).view(state).enabled, false);
});
