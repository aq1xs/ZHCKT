function record(target, won) {
  if (won) target.wins++;
  else target.losses++;
}

function withRate({ wins, losses }) {
  const games = wins + losses;
  return { games, wins, losses, winRate: games ? wins / games : null };
}

export function playerStatistics(db, tournamentId) {
  const players = tournamentId
    ? db.prepare(`SELECT p.id, p.nickname FROM players p JOIN participants tp ON p.id = tp.player_id
        WHERE tp.tournament_id = ? ORDER BY p.nickname, p.id`).all(tournamentId)
    : db.prepare('SELECT id, nickname FROM players ORDER BY nickname, id').all();
  const games = tournamentId
    ? db.prepare('SELECT * FROM games WHERE tournament_id = ?').all(tournamentId)
    : db.prepare('SELECT * FROM games').all();
  const entries = new Map(players.map(player => [player.id, {
    player, wins: 0, losses: 0, champions: new Map(),
    winsByReason: { first_blood: 0, '100_cs': 0, first_tower: 0 },
    durationTotal: 0, gamesWithDuration: 0,
  }]));

  for (const game of games) {
    for (const [playerId, champion] of [[game.player_a, game.champion_a], [game.player_b, game.champion_b]]) {
      const entry = entries.get(playerId);
      const won = game.winner_id === playerId;
      record(entry, won);
      if (won) entry.winsByReason[game.reason]++;
      if (game.duration_seconds !== null) {
        entry.gamesWithDuration++;
        entry.durationTotal += game.duration_seconds;
      }
      const stats = entry.champions.get(champion) ?? { wins: 0, losses: 0 };
      record(stats, won);
      entry.champions.set(champion, stats);
    }
  }

  return [...entries.values()].map(entry => ({
    ...entry.player,
    ...withRate(entry),
    winsByReason: entry.winsByReason,
    gamesWithDuration: entry.gamesWithDuration,
    averageDurationSeconds: entry.gamesWithDuration ? entry.durationTotal / entry.gamesWithDuration : null,
    champions: [...entry.champions].map(([champion, stats]) => ({ champion, ...withRate(stats) }))
      .sort((a, b) => b.games - a.games || a.champion.localeCompare(b.champion)),
  }));
}
