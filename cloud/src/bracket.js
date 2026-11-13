const winners = [
  ['W1', 'w1', 1, 2], ['W2', 'w1', 3, 4],
  ['W3', 'w1', 5, 6], ['W4', 'w1', 7, 8],
  ['W5', 'w2', '+W1', '+W2'], ['W6', 'w2', '+W3', '+W4'],
  ['W7', 'w3', '+W5', '+W6'],
];
const losers = [
  ['L1', 'l1', '-W1', '-W2'], ['L2', 'l1', '-W3', '-W4'],
  ['L3', 'l2', '+L1', '-W6'], ['L4', 'l2', '+L2', '-W5'],
  ['L5', 'l3', '+L3', '+L4'], ['L6', 'l4', '+L5', '-W7'],
  ['F1', 'final', '+W7', '+L6'],
];

export function bracket(tournament, participants, games) {
  const slots = new Map(participants.map(player => [player.slot, player.id]));
  const matches = new Map();
  const roundFormats = JSON.parse(tournament.round_formats);
  const resolve = source => typeof source === 'number'
    ? slots.get(source) ?? null
    : matches.get(source.slice(1))[source[0] === '+' ? 'winnerId' : 'loserId'];

  function add([id, round, left, right]) {
    const playerA = resolve(left);
    const playerB = resolve(right);
    const final = round === 'final' || (tournament.format === 'single' && id === 'W7');
    const bestOf = (id === 'F2' ? tournament.reset_final_best_of : null) ??
      (final ? tournament.final_best_of : null) ?? roundFormats[round] ?? tournament.best_of;
    const played = games.filter(game => game.match_id === id);
    const scoreA = played.filter(game => game.winner_id === playerA).length;
    const scoreB = played.filter(game => game.winner_id === playerB).length;
    const needed = Math.floor(bestOf / 2) + 1;
    const winnerId = scoreA >= needed ? playerA : scoreB >= needed ? playerB : null;
    matches.set(id, {
      id, round, bestOf, sources: [left, right], playerA, playerB, scoreA, scoreB, winnerId,
      loserId: winnerId ? (winnerId === playerA ? playerB : playerA) : null,
      status: winnerId ? 'completed' : played.length ? 'in_progress' : playerA && playerB ? 'ready' : 'pending',
      lockedChampions: Object.fromEntries([playerA, playerB].filter(Boolean).map(id => [
        id, played.filter(game => game.winner_id === id)
          .map(game => game[game.player_a === id ? 'champion_a' : 'champion_b']),
      ])),
    });
  }

  winners.forEach(add);
  if (tournament.format === 'double') losers.forEach(add);
  const firstFinal = matches.get('F1');
  const reset = tournament.grand_final_reset && firstFinal?.winnerId &&
    firstFinal.winnerId === firstFinal.playerB;
  if (reset) add(['F2', 'final', '-F1', '+F1']);
  const final = matches.get(reset ? 'F2' : firstFinal ? 'F1' : 'W7');
  const standings = [];
  if (final.winnerId) {
    standings.push({ place: '1', playerId: final.winnerId }, { place: '2', playerId: final.loserId });
    const groups = firstFinal
      ? [['3', ['L6']], ['4', ['L5']], ['5–6', ['L3', 'L4']], ['7–8', ['L1', 'L2']]]
      : [['3–4', ['W5', 'W6']], ['5–8', ['W1', 'W2', 'W3', 'W4']]];
    for (const [place, ids] of groups) {
      for (const id of ids) standings.push({ place, playerId: matches.get(id).loserId });
    }
  }
  return { matches: [...matches.values()], standings };
}
