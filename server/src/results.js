import { randomUUID } from 'node:crypto';
import { bracket } from './bracket.js';
import { championId } from './champions.js';
import { fail, gameFields, id, object, requiredGameFields, revision, text, tournamentParams } from './schema.js';

const matchParams = object({ tournamentId: id, matchId: { type: 'string', pattern: '^[WLF][1-7]$' } });
const normalize = body => ({
  winnerId: body.winnerId, reason: body.reason,
  championA: championId(body.championA), championB: championId(body.championB),
  durationSeconds: body.durationSeconds ?? null,
});

function nextMatch(state, matchId) {
  const match = state.matches.find(match => match.id === matchId);
  if (!match) fail(404, 'Match not found.');
  if (state.status !== 'in_progress' || !['ready', 'in_progress'].includes(match.status)) {
    fail(409, 'Match is not open for results.');
  }
  return match;
}

function validateGame(match, game) {
  if (![match.playerA, match.playerB].includes(game.winnerId)) fail(400, 'Winner must be a participant of this match.');
  if (match.lockedChampions[match.playerA].includes(game.championA) ||
    match.lockedChampions[match.playerB].includes(game.championB)) fail(409, 'Champion is locked for this player.');
}

export function registerResults({ route, db, getTournament, snapshot, change, publish }) {
  const proposal = db.prepare('SELECT * FROM game_proposals WHERE tournament_id = ? AND match_id = ?');
  const removeProposal = db.prepare('DELETE FROM game_proposals WHERE tournament_id = ? AND match_id = ?');

  function confirm(request, payload, requestId, proposalId) {
    const { tournamentId, matchId } = request.params;
    return change(tournamentId, () => {
      const tournament = getTournament(tournamentId, request.actor);
      const previous = db.prepare('SELECT * FROM games WHERE tournament_id = ? AND request_id = ?')
        .get(tournamentId, requestId);
      if (previous) {
        if (previous.match_id === matchId && (proposalId ||
          (previous.winner_id === payload.winnerId && previous.champion_a === payload.championA &&
          previous.champion_b === payload.championB && previous.reason === payload.reason &&
          previous.duration_seconds === payload.durationSeconds))) return false;
        fail(409, 'Request ID was already used for a different result.');
      }
      if (tournament.revision !== request.body.revision) fail(409, 'Refresh the tournament before confirming.');
      const match = nextMatch(snapshot(tournament), matchId);
      const gameNumber = match.scoreA + match.scoreB + 1;
      if (proposalId) {
        const pending = proposal.get(tournamentId, matchId);
        if (pending?.id !== proposalId || pending.game_number !== gameNumber ||
          pending.player_a !== match.playerA || pending.player_b !== match.playerB) {
          fail(409, 'The proposed result is stale.');
        }
        payload = normalize(JSON.parse(pending.payload));
      }
      validateGame(match, payload);
      db.prepare(`INSERT INTO games (tournament_id, match_id, number, request_id, player_a, player_b,
        champion_a, champion_b, winner_id, reason, duration_seconds, confirmed_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        tournamentId, matchId, gameNumber, requestId, match.playerA, match.playerB,
        payload.championA, payload.championB, payload.winnerId, payload.reason, payload.durationSeconds, request.actor.id
      );
      removeProposal.run(tournamentId, matchId);
    });
  }

  route('POST', '/api/tournaments/:tournamentId/matches/:matchId/games', 'Подтвердить результат вручную',
    request => confirm(request, normalize(request.body), request.body.requestId),
    { secured: true, params: matchParams, body: object({ requestId: id, revision, ...gameFields },
      ['requestId', 'revision', ...requiredGameFields]) });

  route('GET', '/api/tournaments/:tournamentId/matches/:matchId/proposal', 'Получить предложенный результат', request => {
    const { tournamentId, matchId } = request.params;
    getTournament(tournamentId, request.actor);
    const row = proposal.get(tournamentId, matchId);
    if (!row) fail(404, 'No pending result.');
    return { id: row.id, gameNumber: row.game_number, ...JSON.parse(row.payload) };
  }, { secured: true, params: matchParams });

  route('PUT', '/api/tournaments/:tournamentId/matches/:matchId/proposal', 'Предложить результат без публикации', request => {
    const { tournamentId, matchId } = request.params;
    let result;
    change(tournamentId, () => {
      const tournament = getTournament(tournamentId, request.actor);
      if (tournament.revision !== request.body.revision) fail(409, 'Refresh the tournament before proposing.');
      const match = nextMatch(snapshot(tournament), matchId);
      const game = normalize(request.body);
      validateGame(match, game);
      const proposalId = randomUUID();
      const gameNumber = match.scoreA + match.scoreB + 1;
      db.prepare(`INSERT INTO game_proposals VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tournament_id, match_id) DO UPDATE SET id=excluded.id, game_number=excluded.game_number,
        player_a=excluded.player_a, player_b=excluded.player_b, payload=excluded.payload,
        submitted_by=excluded.submitted_by`).run(tournamentId, matchId, proposalId, gameNumber,
        match.playerA, match.playerB, JSON.stringify(game), request.actor.id);
      result = { id: proposalId, gameNumber, ...game };
      return false;
    });
    return result;
  }, { secured: true, params: matchParams, body: object({ revision, ...gameFields },
    ['revision', ...requiredGameFields]) });

  route('POST', '/api/tournaments/:tournamentId/matches/:matchId/proposal/confirm', 'Подтвердить предложенный результат',
    request => confirm(request, null, request.body.proposalId, request.body.proposalId),
    { secured: true, params: matchParams, body: object({ proposalId: id, revision }) });

  route('PATCH', '/api/tournaments/:tournamentId/matches/:matchId/games/:number', 'Исправить игру с проверкой зависимых матчей',
    request => {
      const { tournamentId, matchId, number } = request.params;
      return change(tournamentId, () => {
        const tournament = getTournament(tournamentId, request.actor);
        if (tournament.revision !== request.body.revision) fail(409, 'Refresh the tournament before correcting.');
        const state = snapshot(tournament);
        const before = state.games.find(game => game.match_id === matchId && game.number === number);
        if (!before) fail(404, 'Game not found.');
        const update = normalize(request.body);
        const after = { ...before, winner_id: update.winnerId, champion_a: update.championA,
          champion_b: update.championB, reason: update.reason, duration_seconds: update.durationSeconds };
        const games = state.games.map(game => game === before ? after : game);
        const replayed = [];
        // Replay in bracket order. Refuse corrections that invalidate already recorded games.
        for (const match of state.matches) {
          for (const game of games.filter(game => game.match_id === match.id)) {
            const current = bracket(tournament, state.participants, replayed).matches.find(row => row.id === match.id);
            if (!current || !['ready', 'in_progress'].includes(current.status) ||
              current.playerA !== game.player_a || current.playerB !== game.player_b) {
              fail(409, 'Correction conflicts with recorded games in ' + match.id + '.');
            }
            if (match.id === matchId) validateGame(current, {
              winnerId: game.winner_id, championA: game.champion_a, championB: game.champion_b,
            });
            replayed.push(game);
          }
        }
        db.prepare(`UPDATE games SET winner_id=?, champion_a=?, champion_b=?, reason=?, duration_seconds=?
          WHERE tournament_id=? AND match_id=? AND number=?`).run(
          after.winner_id, after.champion_a, after.champion_b, after.reason, after.duration_seconds,
          tournamentId, matchId, number);
        db.prepare(`INSERT INTO game_corrections (tournament_id, match_id, game_number, actor_id,
          created_at, explanation, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
          tournamentId, matchId, number, request.actor.id, new Date().toISOString(),
          request.body.explanation.trim(), JSON.stringify(before), JSON.stringify(after));
        db.prepare('DELETE FROM game_proposals WHERE tournament_id = ?').run(tournamentId);
      });
    }, { secured: true, params: object({ ...matchParams.properties, number: { type: 'integer', minimum: 1, maximum: 5 } }),
      body: object({ revision, explanation: text(1000), ...gameFields }, ['revision', 'explanation', ...requiredGameFields]) });

  route('GET', '/api/tournaments/:tournamentId/corrections', 'Журнал исправлений результатов', request => {
    getTournament(request.params.tournamentId, request.actor);
    return db.prepare(`SELECT * FROM game_corrections WHERE tournament_id = ? ORDER BY id DESC`)
      .all(request.params.tournamentId).map(({ before_json, after_json, ...row }) => ({
        ...row, before: JSON.parse(before_json), after: JSON.parse(after_json),
      }));
  }, { secured: true, params: tournamentParams });
}
