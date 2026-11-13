import { transaction } from './database.js';
import { choice, fail, id, object, revision, text, tournamentParams, webLink } from './schema.js';

const camera = { anyOf: [
  object({ playerId: id, kind: choice('camera', 'streamkit') }, ['playerId']),
  object({ url: webLink, kind: choice('camera', 'streamkit'), css: text(32000) }, ['url', 'kind']),
  { type: 'null' },
] };

export function registerBroadcast({ route, db, getTournament, snapshot }) {
  const find = db.prepare('SELECT * FROM broadcast_state WHERE tournament_id = ?');
  const findPlayer = db.prepare('SELECT id, nickname, camera_url, streamkit_url, streamkit_css FROM players WHERE id = ?');
  function resolve(value) {
    if (!value) return null;
    const source = JSON.parse(value);
    if (!source.playerId) return source;
    const player = findPlayer.get(source.playerId);
    if (source.kind !== 'streamkit' && player.camera_url) {
      return { ...source, nickname: player.nickname, kind: 'camera', url: player.camera_url };
    }
    if (source.kind !== 'camera' && player.streamkit_url) return { ...source, nickname: player.nickname, kind: 'streamkit',
      url: player.streamkit_url, css: player.streamkit_css };
    return source;
  }
  function read(row) {
    return { revision: row?.revision ?? 0, matchId: row?.match_id ?? null,
      statisticsPlayerId: row?.statistics_player_id ?? null,
      camera1: resolve(row?.camera_one), camera2: resolve(row?.camera_two) };
  }
  const path = '/api/tournaments/:tournamentId/broadcast';
  route('GET', path, 'Получить настройки трансляции и камер', (request, reply) => {
    const { tournamentId } = request.params;
    getTournament(tournamentId, request.actor);
    return reply.header('Cache-Control', 'no-store').send(read(find.get(tournamentId)));
  }, { secured: true, params: tournamentParams });
  route('PATCH', path, 'Изменить матч, игрока для статистики или камеры интервью', (request, reply) => {
    const { tournamentId } = request.params;
    const state = transaction(db, () => {
      const tournament = getTournament(tournamentId, request.actor);
      const row = find.get(tournamentId);
      const update = request.body;
      if ((row?.revision ?? 0) !== update.revision) fail(409, 'Refresh the broadcast before editing.');
      if (update.matchId && !snapshot(tournament).matches.some(match =>
        match.id === update.matchId && match.playerA && match.playerB)) fail(400, 'Match has no confirmed pairing.');
      for (const playerId of [update.statisticsPlayerId, update.camera1?.playerId, update.camera2?.playerId]) {
        if (playerId && !findPlayer.get(playerId)) fail(400, 'Unknown broadcast player.');
      }
      for (const source of [update.camera1, update.camera2]) {
        if (source?.playerId && !resolve(JSON.stringify(source)).url) {
          fail(400, 'The selected player has no matching camera or avatar URL.');
        }
      }
      const encode = (key, previous) => update[key] === undefined ? previous ?? null :
        update[key] === null ? null : JSON.stringify(update[key]);
      db.prepare(`INSERT INTO broadcast_state VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(tournament_id) DO UPDATE SET revision=excluded.revision, match_id=excluded.match_id,
        statistics_player_id=excluded.statistics_player_id, camera_one=excluded.camera_one,
        camera_two=excluded.camera_two`).run(tournamentId, update.revision + 1,
        update.matchId === undefined ? row?.match_id ?? null : update.matchId,
        update.statisticsPlayerId === undefined ? row?.statistics_player_id ?? null : update.statisticsPlayerId,
        encode('camera1', row?.camera_one), encode('camera2', row?.camera_two));
      return read(find.get(tournamentId));
    });
    return reply.header('Cache-Control', 'no-store').send(state);
  }, { secured: true, params: tournamentParams, body: {
    ...object({ revision, matchId: { anyOf: [text(10), { type: 'null' }] },
      statisticsPlayerId: { anyOf: [id, { type: 'null' }] }, camera1: camera, camera2: camera }, ['revision']),
    minProperties: 2,
  } });
}
