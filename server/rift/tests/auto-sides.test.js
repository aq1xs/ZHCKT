const { test } = require('node:test');
const assert = require('node:assert/strict');
const { initialState, active, apply } = require('../lib/domain');
const { normalizeEvent, createDraftFeed } = require('../lib/champ-select');
const { autoSides } = require('../lib/auto-sides');
const catalog = require('../../../desktop/public/assets/catalog.json');
const { event } = require('./fixtures/champ-select');

function setup() {
  const state = initialState(), m = active(state).match, e = event(true);
  for (const [i, group] of ['myTeam', 'theirTeam'].entries()) e.data[group].forEach((p, j) => {
    p.team = i ? 1 : 2; p.gameName = `${group}${j}`; p.tagLine = 'EUW'; p.assignedPosition = ['top', 'jungle', 'middle', 'bottom', 'utility'][j];
    state.players.push({ teamId: m.teamIds[i], riotId: `${p.gameName}#EUW`, role: 'ADC', name: `Alias ${i}-${j}` });
  });
  state.settings.draftAuto = true;
  return { state, m, e };
}
test('myTeam may be red: exact roster matching follows participant identity, not series order', () => {
  const { state, m, e } = setup();
  const s = normalizeEvent(e, catalog), result = autoSides(s, state, m);
  assert.equal(result.myTeamSide, 'red'); assert.equal(result.ready, true);
  assert.deepEqual(result.teamIds, [...m.teamIds].reverse());
  assert.equal(s.myTeam.players[2].assignedPosition, 'middle');
  assert.equal(s.myTeam.players[2].riotId, 'myTeam2#EUW');
});
test('missing team, conflicting rosters, duplicate Riot IDs and another series never guess', () => {
  const { state, m, e } = setup();
  const s = normalizeEvent(e, catalog);
  s.myTeam.players[0].team = null;
  assert.equal(autoSides(s, state, m).myTeamSide, null);
  s.myTeam.players[0].team = 2;
  state.players.push({ teamId: m.teamIds[1], riotId: 'myTeam0#EUW' });
  assert.equal(autoSides(s, state, m).ready, false);
  state.players.pop(); state.players.forEach(p => { if (p.teamId === m.teamIds[0]) p.teamId = 'different-series'; });
  assert.match(autoSides(s, state, m).reason, /another series/);
});
test('spectator empty myTeam plus red team=2 still places the observed player on red', () => {
  const { state, m, e } = setup(); e.data.myTeam = []; e.data.theirTeam = [e.data.theirTeam[0]]; e.data.theirTeam[0].team = 2;
  const s = normalizeEvent(e, catalog), result = autoSides(s, state, m);
  assert.equal(result.myTeamSide, 'blue'); assert.equal(result.teamIds[0], null);
  assert.equal(result.teamIds[1], m.teamIds[1]); assert.equal(result.ready, false);
});
test('auto preference survives, but draft from another game/series is cleared', () => {
  let { state, m, e } = setup(); const feed = createDraftFeed(catalog);
  feed.connect(); feed.view(state); feed.receive(e);
  assert.equal(feed.view(state).auto, true); assert.equal(feed.view(state).draft.red.picks[0], 'Camille');
  state = apply(state, 'swap');
  state = apply(state, 'draft', feed.confirmed(state));
  state = apply(state, 'result', { expectedGame: 1, winner: m.teamIds[0] });
  assert.equal(feed.view(state).auto, true); assert.equal(feed.view(state).latest, null);
  assert.equal(feed.view(state).mapping.ready, false);
  assert.equal(createDraftFeed(catalog).view(state).latest, null);
});
test('current positions override profiles; nicknames follow Riot ID through role and champion swaps', async () => {
  const { orderPlayers, registeredPlayer } = await import('../../../desktop/src/rift/player-order.js');
  const roster = [{ teamId: 'a', name: 'augustina', riotId: 'Player#EUW', role: 'BOT' }, { teamId: 'a', name: 'old mid', riotId: 'Other#EUW', role: 'MID' }];
  const players = [
    { summoner: 'Other#EUW', quest: { role: 'BOT' } },
    { summoner: 'Top#EUW', quest: { role: 'TOP' } },
    { summoner: 'Player#EUW', quest: { role: 'MID' } },
    { summoner: 'Support#EUW', quest: { role: 'SUPPORT' } },
    { summoner: 'Jungle#EUW', quest: { role: 'JUNGLE' } }
  ];
  const ordered = orderPlayers(players, roster, 'a');
  assert.deepEqual(ordered.map(p => p.summoner), ['Top#EUW', 'Jungle#EUW', 'Player#EUW', 'Other#EUW', 'Support#EUW']);
  assert.equal(registeredPlayer(roster, ordered[2], 'a').name, 'augustina');
  assert.equal(registeredPlayer(roster, { riotId: 'Player#DIFFERENT' }, 'a'), null);
  assert.equal(registeredPlayer([...roster, { teamId: 'a', riotId: 'Player#OTHER' }], { summoner: 'Player' }, 'a'), null);
  const draft = players.map(p => ({ riotId: p.summoner, assignedPosition: p.quest.role }));
  assert.equal(orderPlayers(draft, roster, 'a')[2].riotId, 'Player#EUW');
  players[0].quest = null; // saved MID must not evict a current MID
  assert.equal(orderPlayers(players, roster, 'a')[2].summoner, 'Player#EUW');
});
