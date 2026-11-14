import { createHash } from 'node:crypto';
import { bracket } from './bracket.js';

export function fail(statusCode, message) { throw Object.assign(new Error(message), { statusCode }); }
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
export const hash = value => createHash('sha256').update(canonical(value)).digest('hex');

// Explicit projection: private profiles and telemetry never cross this boundary.
export function projectTournament(t, participants, games) {
  const publicPlayers = participants.map(p => ({ id: p.id, nickname: p.nickname, slot: p.slot }));
  const publicGames = games.map(g => Object.fromEntries(['match_id', 'number', 'player_a', 'player_b',
    'champion_a', 'champion_b', 'winner_id', 'reason', 'duration_seconds', 'source_match_code'].map(key => [key, g[key] ?? null])));
  const { matches, standings } = bracket(t, publicPlayers, publicGames);
  return { id: t.id, name: t.name, format: t.format, bestOf: t.best_of, roundFormats: JSON.parse(t.round_formats),
    finalBestOf: t.final_best_of, resetFinalBestOf: t.reset_final_best_of, grandFinalReset: Boolean(t.grand_final_reset),
    eventDate: t.event_date, map: 'howling_abyss', drawMode: t.draw_mode, revision: t.revision,
    startedAt: t.started_at, status: standings.length ? 'completed' : t.started_at ? 'in_progress' :
      publicPlayers.every(p => p.slot !== null) ? 'ready' : t.draw_mode ? 'drawing' : 'awaiting_draw',
    participants: publicPlayers, games: publicGames, matches, standings };
}

export { statistics, championStatistics, ranks, points, predictionsOpen, predictionSummary } from './public-model.js';
