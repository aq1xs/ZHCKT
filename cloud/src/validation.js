import { fail, hash, projectTournament } from './model.js';

export const uuid = { type: 'string', format: 'uuid' };
export const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const str = n => ({ type: 'string', minLength: 1, maxLength: n, pattern: '\\S' });
const nullable = schema => ({ anyOf: [schema, { type: 'null' }] });
const int = max => ({ type: 'integer', minimum: 0, maximum: max });
const bestOf = { type: 'integer', enum: [1,3,5] };
const participant = object({ id: uuid, nickname: str(80), slot: nullable({ type: 'integer', minimum: 1, maximum: 8 }) });
const game = object({ match_id: { type: 'string', pattern: '^(W[1-7]|L[1-6]|F[12])$' }, number: { type: 'integer', minimum: 1, maximum: 5 },
  player_a: uuid, player_b: uuid, champion_a: str(80), champion_b: str(80), winner_id: uuid,
  reason: { enum: ['first_blood','100_cs','first_tower'] }, duration_seconds: nullable(int(86400)), source_match_code: nullable(str(80)) });
// Derived bracket fields are recomputed on the cloud; the wire payload is deliberately small.
export const tournamentSchema = object({ id: uuid, name: str(120), format: { enum: ['single','double'] }, bestOf,
  roundFormats: object(Object.fromEntries(['w1','w2','w3','l1','l2','l3','l4','final'].map(k => [k, bestOf])), []),
  finalBestOf: nullable(bestOf), resetFinalBestOf: nullable(bestOf), grandFinalReset: { type: 'boolean' },
  eventDate: nullable({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), map: { const: 'howling_abyss' },
  drawMode: { enum: [null,'quick','wheel'] }, revision: int(Number.MAX_SAFE_INTEGER),
  // Imported historical events record a date only; preserve that precision instead of inventing a start time.
  startedAt: { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'string', format: 'date' }, { type: 'null' }] },
  participants: { type: 'array', minItems: 8, maxItems: 8, items: participant },
  games: { type: 'array', maxItems: 75, items: game } });
export const documentSchema = object({ schemaVersion: { const: 1 }, featuredTournamentId: nullable(uuid), players: { type: 'array', maxItems: 2048,
  items: object({ id: uuid, nickname: str(80) }) }, tournaments: { type: 'array', maxItems: 200, items: tournamentSchema } }, ['schemaVersion','players','tournaments']);
export const publishSchema = object({ expectedVersion: int(Number.MAX_SAFE_INTEGER), document: documentSchema });
export const pickSchema = object({ nickname: str(80), playerIds: { type: 'array', minItems: 8, maxItems: 8, uniqueItems: true, items: uuid } });
export const editSchema = object({ ...pickSchema.properties, revision: int(Number.MAX_SAFE_INTEGER) });
export const paramsSchema = object({ tournamentId: uuid });
export function wireDocument(document) {
  return { schemaVersion: 1, ...(Object.hasOwn(document,'featuredTournamentId') ? {featuredTournamentId:document.featuredTournamentId} : {}), players: document.players.map(p => ({ id: p.id, nickname: p.nickname })),
    tournaments: document.tournaments.map(t => Object.fromEntries(Object.keys(tournamentSchema.properties).map(k => [k, t[k]]))) };
}
export function normalizeDocument(doc) {
  if (doc.featuredTournamentId != null && !doc.tournaments.some(t=>t.id===doc.featuredTournamentId)) fail(400,'Featured tournament must be published.');
  const players = new Map(doc.players.map(p => [p.id, p.nickname]));
  if (players.size !== doc.players.length || new Set(doc.tournaments.map(t => t.id)).size !== doc.tournaments.length) fail(400, 'Duplicate IDs.');
  const tournaments = doc.tournaments.map(t => {
    const ids = new Set(t.participants.map(p => p.id)), slots = t.participants.map(p => p.slot).filter(s => s !== null);
    if (ids.size !== 8 || new Set(slots).size !== slots.length || t.participants.some(p => players.get(p.id) !== p.nickname)) fail(400, 'Invalid participants.');
    if (new Set(t.games.map(g => g.match_id + '/' + g.number)).size !== t.games.length) fail(400, 'Duplicate games.');
    const row = { id:t.id, name:t.name, format:t.format, best_of:t.bestOf, round_formats:JSON.stringify(t.roundFormats),
      final_best_of:t.finalBestOf, reset_final_best_of:t.resetFinalBestOf, grand_final_reset:t.grandFinalReset,
      event_date:t.eventDate, draw_mode:t.drawMode, revision:t.revision, started_at:t.startedAt };
    const result = projectTournament(row, t.participants, t.games);
    for (const g of t.games) {
      const m = result.matches.find(m => m.id === g.match_id);
      if (!m || g.player_a !== m.playerA || g.player_b !== m.playerB || g.player_a === g.player_b || ![g.player_a,g.player_b].includes(g.winner_id)) fail(400, 'Invalid game participants.');
    }
    for (const m of result.matches) {
      const games = t.games.filter(g => g.match_id === m.id).sort((a,b) => a.number-b.number);
      if (games.some((g,i) => g.number !== i+1) || games.length > m.bestOf) fail(400, 'Invalid game sequence.');
      const wins = {};
      for (const g of games) { if (Object.values(wins).some(n => n >= Math.floor(m.bestOf/2)+1)) fail(400, 'Game after series completion.'); wins[g.winner_id] = (wins[g.winner_id] || 0)+1; }
    }
    return result;
  });
  const document = { schemaVersion: 1, ...(Object.hasOwn(doc,'featuredTournamentId') ? {featuredTournamentId:doc.featuredTournamentId} : {}), players: doc.players, tournaments };
  return { document, contentHash: hash(wireDocument(document)) };
}
