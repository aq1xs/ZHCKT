import { randomUUID } from 'node:crypto';
import { newSecret, tokenHash } from './auth.js';
import { transaction } from './database.js';
import { limits } from './security.js';
import { fail, id, object, revision, text, tournamentParams } from './schema.js';

const ranks = {
  single: ['1', '2', '3–4', '3–4', '5–8', '5–8', '5–8', '5–8'],
  double: ['1', '2', '3', '4', '5–6', '5–6', '7–8', '7–8'],
};
const playerIds = { type: 'array', items: id, minItems: 8, maxItems: 8, uniqueItems: true };

function points(order, standings) {
  const actual = new Map(standings.map(row => [row.playerId, row.place]));
  return order.reduce((total, playerId, index) => {
    const predicted = ranks.double[index];
    const place = actual.get(playerId);
    if (index < 4) return total + (place === predicted ? 3 : ['1', '2', '3', '4'].includes(place) ? 1 : 0);
    return total + (place === predicted ? (index < 6 ? 2 : 1) : 0);
  }, 0);
}

export function registerPredictions({ route, db, getTournament, snapshot, publish }) {
  function ownPrediction(request) {
    const token = request.headers['x-prediction-token'];
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      fail(401, 'Prediction token required.');
    }
    const row = db.prepare('SELECT * FROM predictions WHERE tournament_id = ? AND token_hash = ?')
      .get(request.params.tournamentId, tokenHash(token));
    if (!row) fail(404, 'Prediction not found.');
    return row;
  }
  function checkOpen(tournament, order) {
    if (tournament.started_at) fail(409, 'Predictions are closed.');
    const participants = new Set(db.prepare('SELECT player_id FROM participants WHERE tournament_id = ?')
      .all(tournament.id).map(row => row.player_id));
    if (!order.every(id => participants.has(id))) fail(400, 'Every pick must be a tournament participant.');
  }
  const read = row => ({ id: row.id, nickname: row.nickname, playerIds: JSON.parse(row.player_order),
    revision: row.revision });
  const privateSchema = { params: tournamentParams, security: [{ predictionToken: [] }] };

  route('GET', '/api/tournaments/:tournamentId/predictions', 'Проценты прогнозов и итоговый рейтинг', request => {
    const tournament = getTournament(request.params.tournamentId);
    const state = snapshot(tournament);
    const rows = db.prepare('SELECT * FROM predictions WHERE tournament_id = ? ORDER BY id').all(tournament.id);
    const groups = [...new Set(ranks[tournament.format])];
    const percentages = state.participants.map(player => {
      const counts = Object.fromEntries(groups.map(place => [place, 0]));
      for (const row of rows) {
        const index = JSON.parse(row.player_order).indexOf(player.id);
        counts[ranks[tournament.format][index]]++;
      }
      return { playerId: player.id, nickname: player.nickname, places: groups.map(place => ({
        place, count: counts[place], percent: rows.length ? counts[place] * 100 / rows.length : 0,
      })) };
    });
    const scored = state.status === 'completed' && tournament.format === 'double';
    const leaderboard = scored ? rows.map(row => ({
      nickname: row.nickname, points: points(JSON.parse(row.player_order), state.standings),
    })).sort((a, b) => b.points - a.points || a.nickname.localeCompare(b.nickname)) : null;
    return { open: !tournament.started_at, total: rows.length, groups, percentages,
      scoring: tournament.format === 'double' ? 'double_elimination' : 'pending', leaderboard };
  }, { params: tournamentParams });

  route('POST', '/api/tournaments/:tournamentId/predictions', 'Сохранить прогноз зрителя', (request, reply) => {
    const token = newSecret();
    const row = transaction(db, () => {
      const tournament = getTournament(request.params.tournamentId);
      const { nickname, playerIds: order } = request.body;
      checkOpen(tournament, order);
      const id = randomUUID();
      db.prepare(`INSERT INTO predictions (id, tournament_id, nickname, token_hash, player_order)
        VALUES (?, ?, ?, ?, ?)`).run(id, tournament.id, nickname.trim(), tokenHash(token), JSON.stringify(order));
      return db.prepare('SELECT * FROM predictions WHERE id = ?').get(id);
    });
    publish({ type: 'predictions.updated', tournamentId: request.params.tournamentId });
    return reply.header('Cache-Control', 'no-store').code(201).send({ ...read(row), editToken: token });
  }, { params: tournamentParams, success: 201, rateLimit: limits.predictionCreate, body: object({ nickname: text(80), playerIds }) });

  route('GET', '/api/tournaments/:tournamentId/predictions/mine', 'Открыть личный прогноз', (request, reply) => {
    const row = ownPrediction(request);
    const tournament = getTournament(row.tournament_id);
    const state = snapshot(tournament);
    return reply.header('Cache-Control', 'no-store').send({ ...read(row), open: !tournament.started_at,
      points: state.status === 'completed' && tournament.format === 'double'
        ? points(JSON.parse(row.player_order), state.standings) : null,
    });
  }, { ...privateSchema, rateLimit: limits.predictionRead });

  route('PUT', '/api/tournaments/:tournamentId/predictions/mine', 'Изменить личный прогноз', (request, reply) => {
    const row = transaction(db, () => {
      const current = ownPrediction(request);
      const tournament = getTournament(current.tournament_id);
      const { nickname, playerIds: order, revision } = request.body;
      checkOpen(tournament, order);
      if (revision !== current.revision) fail(409, 'Refresh the prediction before editing.');
      db.prepare(`UPDATE predictions SET nickname = ?, player_order = ?, revision = revision + 1
        WHERE id = ?`).run(nickname.trim(), JSON.stringify(order), current.id);
      return db.prepare('SELECT * FROM predictions WHERE id = ?').get(current.id);
    });
    publish({ type: 'predictions.updated', tournamentId: request.params.tournamentId });
    return reply.header('Cache-Control', 'no-store').send(read(row));
  }, { ...privateSchema, rateLimit: limits.predictionEdit, body: object({ nickname: text(80), playerIds, revision }) });
}
