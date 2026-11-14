export function statistics(players, games, matches = []) {
  const rate = (wins, losses) => ({ games: wins + losses, wins, losses, winRate: wins + losses ? wins / (wins + losses) : null });
  const entries = new Map(players.map(p => [p.id, { id: p.id, nickname: p.nickname, wins: 0, losses: 0,
    seriesWins: 0, seriesLosses: 0, champions: new Map(), opponents: new Map(),
    winsByReason: { first_blood: 0, '100_cs': 0, first_tower: 0 }, lossesByReason: { first_blood: 0, '100_cs': 0, first_tower: 0 },
    duration: 0, gamesWithDuration: 0 }]));
  for (const game of games) for (const [id, champion, opponent] of [[game.player_a, game.champion_a, game.player_b], [game.player_b, game.champion_b, game.player_a]]) {
    const entry = entries.get(id); if (!entry) continue;
    const won = game.winner_id === id, field = won ? 'wins' : 'losses'; entry[field]++;
    entry[won ? 'winsByReason' : 'lossesByReason'][game.reason]++;
    if (game.duration_seconds != null) { entry.duration += game.duration_seconds; entry.gamesWithDuration++; }
    for (const [map, key] of [[entry.champions, champion], [entry.opponents, opponent]]) {
      const item = map.get(key) ?? { wins: 0, losses: 0 }; item[field]++; map.set(key, item);
    }
  }
  for (const match of matches) if (match.winnerId) {
    if (entries.has(match.winnerId)) entries.get(match.winnerId).seriesWins++;
    if (entries.has(match.loserId)) entries.get(match.loserId).seriesLosses++;
  }
  return [...entries.values()].map(e => ({ id: e.id, nickname: e.nickname, ...rate(e.wins, e.losses),
    seriesWins: e.seriesWins, seriesLosses: e.seriesLosses, winsByReason: e.winsByReason, lossesByReason: e.lossesByReason,
    gamesWithDuration: e.gamesWithDuration, averageDurationSeconds: e.gamesWithDuration ? e.duration / e.gamesWithDuration : null,
    champions: [...e.champions].map(([champion, s]) => ({ champion, ...rate(s.wins, s.losses) })).sort((a, b) => b.games - a.games || a.champion.localeCompare(b.champion)),
    opponents: [...e.opponents].map(([playerId, s]) => ({ playerId, ...rate(s.wins, s.losses) }))
  }));
}

export function championStatistics(tournaments) {
  const games = tournaments.flatMap(t => t.games), entries = new Map();
  for (const g of games) for (const champ of new Set([g.champion_a, g.champion_b])) {
    const e = entries.get(champ) ?? { champion: champ, games: 0, picks: 0, wins: 0, losses: 0, players: new Set() }; e.games++;
    for (const [id, c] of [[g.player_a, g.champion_a], [g.player_b, g.champion_b]]) if (c === champ) {
      e.picks++; e.players.add(id); g.winner_id === id ? e.wins++ : e.losses++;
    }
    entries.set(champ, e);
  }
  return [...entries.values()].map(e => ({ ...e, players: e.players.size,
    pickRate: games.length ? e.games / games.length : null, winRate: e.picks ? e.wins / e.picks : null }));
}

export const ranks = { single: ['1', '2', '3–4', '3–4', '5–8', '5–8', '5–8', '5–8'], double: ['1', '2', '3', '4', '5–6', '5–6', '7–8', '7–8'] };
export function points(order, standings) {
  const actual = new Map(standings.map(r => [r.playerId, r.place]));
  return order.reduce((n, id, i) => n + (i < 4 ? actual.get(id) === ranks.double[i] ? 3 : ['1','2','3','4'].includes(actual.get(id)) ? 1 : 0 : actual.get(id) === ranks.double[i] ? i < 6 ? 2 : 1 : 0), 0);
}
export const predictionsOpen = t => !t.startedAt && !t.games.length && !['in_progress', 'completed'].includes(t.status);
export function predictionSummary(t, rows) {
  const groups = [...new Set(ranks[t.format])];
  return { open: predictionsOpen(t), total: rows.length, groups,
    percentages: t.participants.map(p => ({ playerId: p.id, nickname: p.nickname,
      places: groups.map(place => { const count = rows.filter(r => ranks[t.format][r.playerIds.indexOf(p.id)] === place).length;
        return { place, count, percent: rows.length ? count * 100 / rows.length : 0 }; }) })),
    scoring: t.format === 'double' ? 'double_elimination' : 'pending',
    leaderboard: t.status === 'completed' && t.format === 'double' ? rows.map(r => ({ nickname: r.nickname,
      points: points(r.playerIds, t.standings) })).sort((a,b) => b.points-a.points || a.nickname.localeCompare(b.nickname)) : null };
}
