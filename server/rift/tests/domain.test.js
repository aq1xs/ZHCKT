const { test } = require('node:test');
const assert = require('node:assert/strict');
const { initialState, active, apply, locks, score } = require('../lib/domain');
function setup(mode = '1v1', bestOf = 3) { const s = initialState(), { tournament: t, match: m } = active(s); t.mode = mode; t.bestOf = bestOf; m.bestOf = bestOf; return s; }
function picks(s, blue, red) { return apply(s, 'draft', { blue: { picks: blue }, red: { picks: red }, seconds: 30 }); }
function result(s, side = 0) { const { match: m } = active(s); return apply(s, 'result', { winner: m.teamIds[side], expectedGame: m.games.length + 1 }); }
test('1v1 winner-only locks persist across side swaps and reset for new series', () => {
  let s = setup(); s = picks(s, ['Camille'], ['Fiora']); s = result(s);
  let { tournament: t, match: m } = active(s); const winner = m.teamIds[0];
  assert.deepEqual(locks(t, m, winner)[0].champions, ['Camille']); assert.deepEqual(locks(t, m, m.teamIds[1]), []);
  s = apply(s, 'swap'); assert.throws(() => picks(s, ['Fiora'], ['Camille']), /Fearless/);
  s = picks(s, ['Fiora'], ['Garen']); s = result(s, 0);
  assert.equal(score(active(s).match, winner), 1);
  s = apply(s, 'series', { blue: s.teams[0].id, red: s.teams[1].id });
  ({ tournament: t, match: m } = active(s)); assert.deepEqual(locks(t, m, winner), []);
});
test('5v5 fearless locks all picks for each team, even the loser', () => {
  let s = setup('5v5'); s = picks(s, ['Camille', 'Zac', 'Yasuo', 'Zeri', 'Braum'], ['Ornn', 'Vi', 'Yone', 'Vayne', 'Leona']); s = result(s);
  const { tournament: t, match: m } = active(s); assert.equal(locks(t, m, m.teamIds[1])[0].champions.length, 5);
  assert.throws(() => picks(s, ['Camille'], ['Ahri']), /Fearless/);
});
test('standalone series use their own BO and retain it when tournament settings are saved', () => {
  let s = setup('1v1', 3);
  active(s).tournament.fearless = false;
  active(s).match.fearless = false;
  const [blue, red] = s.teams.map(team => team.id);
  s = apply(s, 'series', { blue, red, bestOf: '5' });
  const customId = active(s).match.id;
  let t = active(s).tournament;
  s = apply(s, 'tournament', { ...t, bestOf: 1 });
  assert.equal(active(s).match.bestOf, 5);
  assert.equal(active(s).tournament.matches[0].bestOf, 1);
  s = result(picks(s, ['Akali'], ['Fiora']));
  assert.equal(active(s).match.resolved, undefined);
  assert.deepEqual(locks(active(s).tournament, active(s).match, blue), []);
  s = result(picks(s, ['Akali'], ['Fiora']));
  assert.equal(active(s).match.resolved, undefined);
  s = result(picks(s, ['Akali'], ['Fiora']));
  assert.equal(active(s).match.resolved, true);
  assert.equal(active(s).match.id, customId);
  s = apply(s, 'series', { blue, red, bestOf: 1 });
  s = result(picks(s, ['Akali'], ['Fiora']));
  assert.equal(active(s).match.resolved, true);
  assert.throws(() => apply(s, 'series', { blue, red, bestOf: 2 }), /BO1, BO3 or BO5/);
  s = apply(s, 'series', { blue, red });
  assert.equal(active(s).match.bestOf, active(s).tournament.bestOf);
});
test('duel BO5 locks only each winner’s picks through undo, side swaps and series reset', async () => {
  let s = setup('1v1', 5);
  const [a, b] = active(s).match.teamIds;
  s = result(picks(s, ['Akali'], ['Fiora']));
  s = result(picks(s, ['Garen'], ['Akali']), 1);
  s = result(picks(s, ['Garen'], ['Jax']));
  let { tournament: t, match: m } = active(s);
  assert.deepEqual(locks(t, m, a).flatMap(g => g.champions), ['Akali', 'Garen']);
  assert.deepEqual(locks(t, m, b).flatMap(g => g.champions), ['Akali']);
  const shared = await import('../../../desktop/src/rift/shared.js');
  assert.deepEqual(shared.locks(t, m, a), locks(t, m, a));
  assert.throws(() => picks(s, ['Garen'], ['Jax']), /Fearless/);
  s = apply(s, 'undoResult');
  assert.doesNotThrow(() => picks(s, ['Garen'], ['Jax']));
  s = apply(s, 'swap');
  assert.throws(() => picks(s, ['Jax'], ['Akali']), /Fearless/);
  s = apply(s, 'series', { blue: a, red: b, bestOf: 5 });
  ({ tournament: t, match: m } = active(s));
  assert.deepEqual(locks(t, m, a), []);
});
test('an existing duel BO3 can enable Fearless only when its picks are compatible', () => {
  const s = setup();
  const { tournament: t, match: m } = active(s);
  t.fearless = m.fearless = false;
  const settings = { ...t, fearless: true };
  const afterWin = result(picks(s, ['Akali'], ['Fiora']));
  const enabled = apply(afterWin, 'tournament', settings);
  const current = active(enabled);
  assert.equal(current.match.id, m.id);
  assert.deepEqual(locks(current.tournament, current.match, m.teamIds[0])[0].champions, ['Akali']);
  assert.throws(() => picks(enabled, ['Akali'], ['Fiora']), /Fearless/);
  assert.doesNotThrow(() => picks(enabled, ['Garen'], ['Akali']));
  const repeated = picks(afterWin, ['Akali'], ['Fiora']);
  assert.throws(() => apply(repeated, 'tournament', settings), /Cannot enable Fearless/);
  assert.throws(() => apply(result(repeated, 1), 'tournament', settings), /Cannot enable Fearless/);
});
test('BO1 has no 1v1 winner lock; double submit and finished results are rejected', () => {
  let s = setup('1v1', 1); s = picks(s, ['Camille'], ['Fiora']); s = result(s);
  const { tournament: t, match: m } = active(s); assert.equal(m.resolved, true); assert.deepEqual(locks(t, m, m.teamIds[0]), []); assert.throws(() => result(s), /unavailable/);
  let another = setup(); another = picks(another, ['Camille'], ['Fiora']); another = result(another);
  assert.throws(() => apply(another, 'result', { winner: active(another).match.teamIds[0], expectedGame: 1 }), /already changed/);
});
test('results require complete picks and undo removes only latest fearless history', () => {
  let s = setup(); assert.throws(() => result(s), /Complete the picks/);
  s = result(picks(s, ['Camille'], ['Fiora'])); s = result(picks(s, ['Garen'], ['Fiora']), 1);
  s = apply(s, 'undoResult'); const { tournament: t, match: m } = active(s);
  assert.equal(m.games.length, 1); assert.equal(locks(t, m, m.teamIds[0]).length, 1); assert.equal(locks(t, m, m.teamIds[1]).length, 0);
});
test('three-team bracket resolves bye, advances winner and prevents undo after next round starts', () => {
  let s = setup('1v1', 1); s = apply(s, 'player', { name: 'Third', riotId: 'Third#EUW' });
  s = apply(s, 'bracket', { teamIds: active(s).tournament.participantIds });
  let { tournament: t, match: m } = active(s); const semiId = m.id;
  assert.equal(t.rounds.length, 2); assert.equal(t.matches.filter(m => m.bye).length, 1);
  s = result(picks(s, ['Camille'], ['Fiora'])); t = active(s).tournament;
  const final = t.matches.find(m => m.id === t.rounds[1][0]); assert.ok(final.teamIds.every(Boolean));
  s = apply(s, 'selectMatch', { id: final.id }); s = result(picks(s, ['Garen'], ['Ahri']));
  s = apply(s, 'selectMatch', { id: semiId }); assert.throws(() => apply(s, 'undoResult'), /next round has started/);
});
test('undo before next round invalidates bracket advancement', () => {
  let s = setup('1v1', 1); s = apply(s, 'player', { name: 'Third', riotId: 'Third#EUW' }); s = apply(s, 'bracket', { teamIds: active(s).tournament.participantIds });
  s = result(picks(s, ['Camille'], ['Fiora'])); s = apply(s, 'undoResult');
  const t = active(s).tournament, final = t.matches.find(m => m.id === t.rounds[1][0]); assert.deepEqual(final.teamIds, [null, null]);
});
test('settings clamp layout and reject untrusted logo protocols', () => {
  let s = initialState(); s = apply(s, 'settings', { scale: 9, scoreboardBottom: -20, blue: 'url(https://invalid)' }); assert.equal(s.settings.scale, 1.2); assert.equal(s.settings.scoreboardBottom, 0); assert.equal(s.settings.blue, '#38bdf8');
  assert.throws(() => apply(s, 'team', { name: 'X', logo: 'javascript:alert(1)' }), /Logo/);
});
test('sponsor settings validate artwork, clamp geometry, and allow clearing', () => {
  const original = initialState();
  let s = apply(original, 'settings', { sponsor: true, sponsorLogo: 'data:image/png;base64,aGVsbG8=', sponsorWidth: 999, sponsorHeight: 1 });
  assert.equal(s.settings.sponsorWidth, 480); assert.equal(s.settings.sponsorHeight, 90);
  assert.equal(s.settings.sponsorLogo, 'data:image/png;base64,aGVsbG8=');
  assert.equal(original.settings.sponsorLogo, '');
  assert.throws(() => apply(s, 'settings', { sponsorLogo: 'javascript:alert(1)' }), /Logo/);
  s = apply(s, 'settings', { sponsor: false, sponsorLogo: '' });
  assert.equal(s.settings.sponsor, false); assert.equal(s.settings.sponsorLogo, '');
});

test('result modal is bound to its series and draft timer can pause', () => {
  let s = setup(); const previousId = active(s).match.id;
  s = apply(s, 'series', { blue: s.teams[0].id, red: s.teams[1].id }); s = picks(s, ['Camille'], ['Fiora']);
  assert.throws(() => apply(s, 'result', { winner: s.teams[0].id, expectedGame: 1, matchId: previousId }), /series changed/);
  s = apply(s, 'draftTimer', { running: true }); assert.ok(active(s).match.draft.endsAt > Date.now());
  s = apply(s, 'draftTimer', { running: false }); assert.equal(active(s).match.draft.endsAt, null); assert.ok(active(s).match.draft.seconds <= 30);
});
test('Companion display names and Data Dragon IDs share fearless identity', () => {
  let s = setup(); s = result(picks(s, ['Wukong'], ['Fiora']));
  assert.throws(() => picks(s, ['MonkeyKing'], ['Fiora']), /Fearless/);
  assert.throws(() => apply(setup(), 'draft', { blue: { picks: ['Camille'], bans: ['Camille'] }, red: { picks: ['Fiora'] } }), /current bans/);
  assert.throws(() => picks(setup('5v5'), ['Camille'], ['Camille']), /both teams/);
});
