import { randomInt, randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import websocket from '@fastify/websocket';
import { newSecret, passwordHash, tokenHash, validPassword } from './auth.js';
import { bracket } from './bracket.js';
import { openDatabase, transaction } from './database.js';
import { playerStatistics } from './statistics.js';
import { registerPredictions } from './predictions.js';
import { registerResults } from './results.js';
import { registerBroadcast } from './broadcast.js';
import { championCatalog } from './champions.js';
import { registerSecurity, limits } from './security.js';
import { registerStudio } from './studio.js';
import { STREAMKIT_CSS_LIMIT } from './streamkit-camera.js';
import { createCloudPublisher } from './cloud-sync.js';
import { createCloudAuth } from './cloud-auth.js';
import { text, choice, object, id, revision, tournamentParams, fail } from './schema.js';

const username = { type: 'string', pattern: '^[a-zA-Z0-9_.-]{3,40}$' };
const bestOf = choice(1, 3, 5);
const nullableLink = { anyOf: [
  { type: 'string', maxLength: 2048, format: 'uri', pattern: '^https?://' },
  { type: 'null' },
] };
const playerFields = {
  name: text(120), nickname: text(80), riotId: { ...text(100), pattern: '^[^#]+#[^#]+$' },
  cameraUrl: nullableLink, streamkitUrl: nullableLink,
  streamkitCss: { type: ['string', 'null'], maxLength: STREAMKIT_CSS_LIMIT },
};
const errorSchema = {
  type: 'object', properties: {
    statusCode: { type: 'integer' }, error: { type: 'string' }, message: { type: 'string' },
  },
};

export async function createApp({ dbPath, logger = false,
  studioSeed, studioFixture, bluebottleUrl, bluebottleDraftUrl, ingestKey = process.env.ZHCKT_INGEST_API_KEY ?? '',
  origins = (process.env.ZHCKT_CORS_ORIGINS ?? '').split(',').map(value => value.trim()).filter(Boolean),
  docs = process.env.ZHCKT_ENABLE_DOCS === '1' || (process.env.NODE_ENV !== 'production' && process.env.ZHCKT_ENABLE_DOCS !== '0'),
  trustedProxies = (process.env.ZHCKT_TRUSTED_PROXIES ?? '').split(',').map(value => value.trim()).filter(Boolean),
  cloudSync = false, cloudAuth = false,
} = {}) {
  const app = Fastify({
    logger: logger ? { ...(logger === true ? {} : logger), redact: [
      'req.headers.authorization', 'req.headers["x-prediction-token"]', 'req.body.password',
      'res.headers["set-cookie"]', 'req.url', 'req.body.key', 'req.body.lease',
    ] } : false,
    trustProxy: trustedProxies.length ? trustedProxies : false,
    bodyLimit: 128 * 1024, requestTimeout: 15_000,
    ajv: { customOptions: { removeAdditional: false } },
  });
  if (studioFixture) {
    if (dbPath !== ':memory:') throw new Error('Capture review requires an isolated in-memory database.');
    app.addHook('onRequest', async (request, reply) => {
      if (!['GET', 'HEAD'].includes(request.method)) return reply.code(405).send({ message: 'Capture review is read-only.' });
    });
    ingestKey = '';
  }
  const db = openDatabase(dbPath);
  let cloudPublisher;
  const access = cloudAuth ? await createCloudAuth({db,...(cloudAuth===true?{}:cloudAuth)}) : null;
  const sockets = new Set();
  app.addHook('onClose', async () => db.close());
  app.setErrorHandler((error, request, reply) => {
    const statusCode = error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
    if (statusCode >= 500) request.log.error({ err: error }, 'Request failed');
    if (statusCode === 503) reply.header('Retry-After', '1');
    if (statusCode >= 500) return reply.code(statusCode).send({
      statusCode, error: statusCode === 503 ? 'Service Unavailable' : 'Internal Server Error',
      message: statusCode === 503 ? 'Server is busy. Please try again later.' : 'Internal server error.',
    });
    return reply.send(error);
  });
  app.decorateRequest('actor', null);
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (access) {
      const host=request.headers.host ?? '';
      if(!/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host)) fail(403,'Local server host required.');
      if(request.url.startsWith('/api/') && origin && ![`http://${host}`,`https://${host}`,'tauri://localhost','http://tauri.localhost','https://tauri.localhost'].includes(origin)) fail(403,'Cross-origin access denied.');
    }
    if (!origin || !origins.includes(origin)) return;
    reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
    reply.header('Access-Control-Expose-Headers', 'Retry-After');
    if (request.method === 'OPTIONS') {
      return reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
        .header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Prediction-Token')
        .code(204).send();
    }
  });
  await registerSecurity(app);
  await app.register(websocket, { options: { maxPayload: 256 * 1024 } });
  await app.register(swagger, { openapi: {
    info: { title: 'ZHCKT API', version: '0.1.0', description:
      'Локальный API турниров 1×1. WebSocket /ws публикует tournament.updated; после события загрузите GET /api/tournaments/{tournamentId}.' },
    components: { securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer' },
      predictionToken: { type: 'apiKey', in: 'header', name: 'X-Prediction-Token' },
    } },
  } });
  if (docs) await app.register(swaggerUi, { routePrefix: '/docs' });

  async function requireUser(request) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization ?? '');
    if (!match) fail(401, 'Organizer login required.');
    if (access) { request.actor=await access.authorize(match[1]); return; }
    request.actor = db.prepare(`
      SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON s.user_id = u.id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `).get(tokenHash(match[1]), Date.now());
    if (!request.actor) fail(401, 'Session expired or invalid.');
  }

  function route(method, url, summary, handler, { secured = false, success = 200, rateLimit, bodyLimit, ...schema } = {}) {
    app.route({ method, url, handler, preHandler: secured ? async request => requireUser(request) : undefined,
      ...(rateLimit ? { config: { rateLimit } } : {}),
      ...(bodyLimit ? { bodyLimit } : {}),
      schema: { summary, ...(secured ? { security: [{ bearerAuth: [] }] } : {}),
        response: { [success]: success === 204 ? { type: 'null', description: 'Операция выполнена' } :
          { description: 'Операция выполнена' }, '4xx': errorSchema }, ...schema },
    });
  }

  function getTournament(tournamentId, actor) {
    const tournament = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(tournamentId);
    if (!tournament) fail(404, 'Tournament not found.');
    if (actor && actor.role !== 'owner' && !db.prepare(
      'SELECT 1 FROM tournament_organizers WHERE tournament_id = ? AND user_id = ?'
    ).get(tournamentId, actor.id)) fail(403, 'Tournament access required.');
    return tournament;
  }

  function snapshot(tournament) {
    const participants = db.prepare(`
      SELECT p.id, p.nickname, tp.slot FROM participants tp
      JOIN players p ON p.id = tp.player_id WHERE tp.tournament_id = ?
      ORDER BY tp.slot, p.nickname, p.id
    `).all(tournament.id);
    const games = db.prepare(`
      SELECT match_id, number, player_a, player_b, champion_a, champion_b, winner_id, reason,
        duration_seconds, source_match_code
      FROM games WHERE tournament_id = ? ORDER BY match_id, number
    `).all(tournament.id);
    const { matches, standings } = bracket(tournament, participants, games);
    const drawn = participants.every(player => player.slot !== null);
    return {
      id: tournament.id, name: tournament.name, format: tournament.format,
      bestOf: tournament.best_of, roundFormats: JSON.parse(tournament.round_formats),
      finalBestOf: tournament.final_best_of, resetFinalBestOf: tournament.reset_final_best_of,
      grandFinalReset: Boolean(tournament.grand_final_reset),
      eventDate: tournament.event_date, sourceUrl: tournament.source_url,
      map: 'howling_abyss', drawMode: tournament.draw_mode, revision: tournament.revision,
      status: standings.length ? 'completed' : tournament.started_at ? 'in_progress' :
        drawn ? 'ready' : tournament.draw_mode ? 'drawing' : 'awaiting_draw',
      participants, matches, games, standings,
    };
  }

  function change(tournamentId, mutate) {
    let changed;
    const state = transaction(db, () => {
      changed = mutate();
      if (changed !== false) {
        db.prepare('UPDATE tournaments SET revision = revision + 1 WHERE id = ?').run(tournamentId);
      }
      return snapshot(getTournament(tournamentId));
    });
    if (changed !== false) {
      publish({ type: 'tournament.updated', tournamentId, revision: state.revision });
    }
    return state;
  }

  function publish(event) {
    const message = JSON.stringify(event);
    for (const socket of sockets) {
      if (socket.readyState === 1) socket.send(message, () => {});
    }
  }

  app.get('/ws', { websocket: true, schema: { hide: true } }, socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));
  });
  route('GET', '/health', 'Проверить сервер и базу', () => {
    db.prepare('SELECT 1').get();
    return { status: 'ok', service: 'zhckt', studio: 1 };
  });
  route('POST', '/api/auth/login', 'Получить токен организатора', async request => {
    if(access) fail(403,'Вход по паролю отключён. Используйте облачный ключ доступа.');
    const { username, password } = request.body;
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!await validPassword(password, user?.password_hash) || !user) fail(401, 'Invalid credentials.');
    const token = newSecret();
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash(token), user.id, expiresAt);
    return { token, expiresAt, user: { id: user.id, username: user.username, role: user.role } };
  }, { rateLimit: limits.login, body: object({ username, password: text(200) }) });
  route('GET','/api/auth/method','Способ входа',()=>({method:access?'key':'password',offlineHours:access?24:0}));
  if(access) {
    route('POST','/api/auth/key','Вход по облачному ключу',request=>access.login(request.body.key),{
      rateLimit:limits.login,body:object({key:{type:'string',pattern:'^zhckt_[A-Za-z0-9_-]{43}$'}}),
    });
    route('POST','/api/auth/resume','Восстановить подтверждённый вход',()=>access.resume(),{rateLimit:limits.login,body:object({})});
    route('GET','/api/access/keys','Ключи доступа',()=>access.admin('/api/admin/access-keys'),{secured:true});
    route('POST','/api/access/keys','Создать ключ доступа',request=>access.admin('/api/admin/access-keys',request.body),{
      secured:true,rateLimit:limits.organizer,body:object({label:text(80),role:choice('admin','operator'),
        maxDevices:{type:'integer',minimum:1,maximum:20},expiresAt:{anyOf:[{type:'string',format:'date-time'},{type:'null'}]}}),
    });
    for(const operation of ['revoke','reset-devices']) route('POST','/api/access/keys/:keyId/'+operation,'Изменить доступ',
      request=>access.admin('/api/admin/access-keys/'+request.params.keyId+'/'+operation,{}),
      {secured:true,rateLimit:limits.organizer,params:object({keyId:id}),body:object({})});
  }
  route('GET', '/api/auth/me', 'Проверить сессию организатора', request => request.actor, { secured: true });
  route('POST', '/api/auth/logout', 'Завершить текущую сессию', async (request, reply) => {
    if(access) await access.logout();
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(request.headers.authorization.split(' ')[1]));
    return reply.code(204).send();
  }, { secured: true, success: 204 });
  route('POST', '/api/organizers', 'Создать аккаунт организатора', async (request, reply) => {
    if(access) fail(403,'Создавайте облачные ключи в разделе «Доступ».');
    if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
    const { username, password } = request.body;
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, 'Username already exists.');
    const user = { id: randomUUID(), username, role: 'organizer' };
    const hash = await passwordHash(password);
    // Hashing yields to other requests; check uniqueness again before inserting.
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, 'Username already exists.');
    db.prepare('INSERT INTO users VALUES (?, ?, ?, ?)').run(user.id, username, hash, user.role);
    return reply.code(201).send(user);
  }, { secured: true, success: 201, rateLimit: limits.organizer, body: object({ username, password: text(200, 12) }) });
  route('GET', '/api/organizers', 'Список аккаунтов организаторов', request => {
    if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
    return db.prepare("SELECT id, username, role FROM users WHERE role = 'organizer' ORDER BY username").all();
  }, { secured: true });

  const playerSelect = `SELECT id, name, nickname, riot_id AS riotId, camera_url AS cameraUrl,
    streamkit_url AS streamkitUrl, streamkit_css AS streamkitCss, revision FROM players`;
  route('GET', '/api/players', 'Список профилей игроков для организатора',
    () => db.prepare(playerSelect + ' ORDER BY nickname, id').all(), { secured: true });
  const playerParams = object({ playerId: id });
  route('GET', '/api/players/:playerId', 'Получить профиль игрока', request => {
    const player = db.prepare(playerSelect + ' WHERE id = ?').get(request.params.playerId);
    if (!player) fail(404, 'Player not found.');
    return player;
  }, { secured: true, params: playerParams });
  route('DELETE', '/api/players/:playerId', 'Удалить профиль без турнирной истории', (request, reply) => {
    if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
    const { playerId } = request.params;
    transaction(db, () => {
      if (db.prepare('SELECT 1 FROM participants WHERE player_id = ?').get(playerId)) {
        fail(409, 'Player belongs to a tournament.');
      }
      if (db.prepare(`SELECT 1 FROM broadcast_state WHERE statistics_player_id = ?
        OR json_extract(camera_one, '$.playerId') = ? OR json_extract(camera_two, '$.playerId') = ?`)
        .get(playerId, playerId, playerId)) fail(409, 'Player is used in a broadcast.');
      const workspace = db.prepare('SELECT state FROM studio_workspace WHERE id=1').get();
      if (workspace) {
        const studio = JSON.parse(workspace.state), teamId = studio.playerMeta?.[playerId]?.teamId;
        if (studio.tournaments.some(t => t.matches.some(m => m.teamIds.includes(playerId) ||
          (t.mode === '1v1' && teamId && m.teamIds.includes(teamId))))) fail(409, 'Player belongs to a studio series.');
        for (const t of studio.tournaments) if (t.participantIds) t.participantIds = t.participantIds.filter(id => id !== playerId);
        if (studio.playerMeta) delete studio.playerMeta[playerId];
        db.prepare('UPDATE studio_workspace SET state=?,revision=revision+1 WHERE id=1').run(JSON.stringify(studio));
      }
      if (!db.prepare('DELETE FROM players WHERE id = ?').run(playerId).changes) fail(404, 'Player not found.');
    });
    return reply.code(204).send();
  }, { secured: true, success: 204, params: playerParams });
  function savePlayer(playerId, data, create) {
    const { name, nickname, riotId, cameraUrl = null, streamkitUrl = null, streamkitCss = null } = data;
    const normalizedRiotId = riotId?.trim() ?? null;
    if (normalizedRiotId && db.prepare('SELECT 1 FROM players WHERE riot_id = ? AND id != ?').get(normalizedRiotId, playerId)) {
      fail(409, 'Riot ID already exists.');
    }
    const values = [name.trim(), nickname.trim(), normalizedRiotId, cameraUrl, streamkitUrl, streamkitCss];
    if (create) db.prepare(`INSERT INTO players (id, name, nickname, riot_id, camera_url, streamkit_url, streamkit_css)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(playerId, ...values);
    else if (!db.prepare(`UPDATE players SET name=?, nickname=?, riot_id=?, camera_url=?,
      streamkit_url=?, streamkit_css=?, revision=revision+1 WHERE id=? AND revision=?`)
      .run(...values, playerId, data.revision).changes) {
      if (!db.prepare('SELECT 1 FROM players WHERE id=?').get(playerId)) fail(404, 'Player not found.');
      fail(409, 'Player profile changed. Reload the profile before saving.');
    }
    return db.prepare(playerSelect + ' WHERE id = ?').get(playerId);
  }
  const playerBody = object(playerFields, ['name', 'nickname', 'riotId']);
  route('POST', '/api/players', 'Добавить игрока', (request, reply) =>
    reply.code(201).send(savePlayer(randomUUID(), request.body, true)),
  { secured: true, success: 201, bodyLimit: STREAMKIT_CSS_LIMIT * 6 + 65536, body: playerBody });
  route('PUT', '/api/players/:playerId', 'Заменить данные профиля игрока',
    request => transaction(db, () => savePlayer(request.params.playerId, request.body, false)),
    { secured: true, bodyLimit: STREAMKIT_CSS_LIMIT * 6 + 65536, params: object({ playerId: id }), body: object({
      ...playerFields, revision, riotId: { anyOf: [playerFields.riotId, { type: 'null' }] },
    }, ['name', 'nickname', 'riotId', 'revision']) });

  route('GET', '/api/champions', 'Локальный справочник чемпионов', () => championCatalog);

  route('GET', '/api/stats/players', 'Статистика игроков за все турниры', () => playerStatistics(db));
  route('GET', '/api/tournaments/:tournamentId/stats', 'Статистика игроков за турнир', request => {
    const { tournamentId } = request.params;
    getTournament(tournamentId);
    return playerStatistics(db, tournamentId);
  }, { params: tournamentParams });

  route('GET', '/api/tournaments', 'Список турниров', () =>
    db.prepare('SELECT * FROM tournaments ORDER BY created_at DESC, id').all().map(tournament => {
      const { id, name, format, status, revision, eventDate, sourceUrl } = snapshot(tournament);
      return { id, name, format, status, revision, eventDate, sourceUrl };
    }));
  route('GET', '/api/tournaments/:tournamentId', 'Участники, сетка, игры и итоговые места',
    request => snapshot(getTournament(request.params.tournamentId)), { params: tournamentParams });
  const roundFormatSchema = object({ w1: bestOf, w2: bestOf, w3: bestOf, l1: bestOf,
    l2: bestOf, l3: bestOf, l4: bestOf }, []);
  const playerIdsSchema = { type: 'array', items: id, minItems: 8, maxItems: 8, uniqueItems: true };
  function validateFormat({ format, grandFinalReset, resetFinalBestOf, roundFormats }) {
    if (resetFinalBestOf !== null && !grandFinalReset) fail(400, 'Reset BO requires final reset.');
    if (format === 'single' && (grandFinalReset || Object.keys(roundFormats).some(key => key.startsWith('l')))) {
      fail(400, 'Lower rounds and final reset are only available in Double Elimination.');
    }
  }
  route('PATCH', '/api/tournaments/:tournamentId', 'Изменить настройки турнира', request => {
    const { tournamentId } = request.params;
    const { revision, name, playerIds, ...settings } = request.body;
    return change(tournamentId, () => {
      const current = getTournament(tournamentId, request.actor);
      if (revision !== current.revision) fail(409, 'Refresh the tournament before editing.');
      if (current.draw_mode || current.started_at) {
        if (playerIds || Object.keys(settings).length) fail(409, 'Tournament settings are locked after drawing.');
      }
      const format = settings.format ?? current.format;
      const grandFinalReset = settings.grandFinalReset ?? Boolean(current.grand_final_reset);
      const roundFormats = settings.roundFormats ?? JSON.parse(current.round_formats);
      const finalBestOf = 'finalBestOf' in settings ? settings.finalBestOf : current.final_best_of;
      const resetFinalBestOf = 'resetFinalBestOf' in settings ? settings.resetFinalBestOf : current.reset_final_best_of;
      validateFormat({ format, grandFinalReset, resetFinalBestOf, roundFormats });
      if (playerIds) {
        const existing = new Set(db.prepare('SELECT player_id FROM participants WHERE tournament_id = ?')
          .all(tournamentId).map(row => row.player_id));
        if (playerIds.some(id => !existing.has(id))) {
          if (db.prepare('SELECT 1 FROM predictions WHERE tournament_id = ?').get(tournamentId)) {
            fail(409, 'Participants are locked once predictions exist.');
          }
          const exists = db.prepare('SELECT 1 FROM players WHERE id = ?');
          if (playerIds.some(id => !exists.get(id))) fail(400, 'Unknown participant.');
          db.prepare('DELETE FROM participants WHERE tournament_id = ?').run(tournamentId);
          const insert = db.prepare('INSERT INTO participants (tournament_id, player_id) VALUES (?, ?)');
          for (const id of playerIds) insert.run(tournamentId, id);
        }
      }
      if (format !== current.format && db.prepare('SELECT 1 FROM predictions WHERE tournament_id = ?').get(tournamentId)) {
        fail(409, 'Format is locked once predictions exist.');
      }
      db.prepare(`UPDATE tournaments SET name=?, format=?, best_of=?, round_formats=?, final_best_of=?,
        reset_final_best_of=?, grand_final_reset=? WHERE id=?`).run(name?.trim() ?? current.name,
        format, settings.bestOf ?? current.best_of, JSON.stringify(roundFormats), finalBestOf,
        resetFinalBestOf, Number(grandFinalReset), tournamentId);
    });
  }, { secured: true, params: tournamentParams, body: { ...object({
    revision: { type: 'integer', minimum: 0 }, name: text(120), format: choice('single', 'double'),
    bestOf, playerIds: playerIdsSchema, roundFormats: roundFormatSchema,
    finalBestOf: { anyOf: [bestOf, { type: 'null' }] }, resetFinalBestOf: { anyOf: [bestOf, { type: 'null' }] },
    grandFinalReset: { type: 'boolean' },
  }, ['revision']), minProperties: 2 } });
  route('DELETE', '/api/tournaments/:tournamentId', 'Удалить турнир и связанные результаты', (request, reply) => {
    if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
    const { tournamentId } = request.params;
    if (cloudPublisher?.status().queuedTournamentIds.includes(tournamentId)) fail(409,'Published tournaments are kept in the website archive and cannot be deleted locally.');
    transaction(db, () => {
      getTournament(tournamentId);
      for (const table of ['broadcast_state', 'game_proposals', 'game_corrections', 'predictions',
        'games', 'tournament_organizers', 'participants']) {
        db.prepare('DELETE FROM ' + table + ' WHERE tournament_id = ?').run(tournamentId);
      }
      db.prepare('DELETE FROM tournaments WHERE id = ?').run(tournamentId);
    });
    publish({ type: 'tournament.deleted', tournamentId });
    return reply.code(204).send();
  }, { secured: true, success: 204, params: tournamentParams });
  route('POST', '/api/tournaments', 'Создать турнир 1×1 на восемь игроков', (request, reply) => {
    const { name, format, playerIds, bestOf, roundFormats = {}, finalBestOf = null, resetFinalBestOf = null,
      grandFinalReset = false } = request.body;
    validateFormat({ format, grandFinalReset, resetFinalBestOf, roundFormats });
    const tournamentId = randomUUID();
    const state = change(tournamentId, () => {
      const exists = db.prepare('SELECT 1 FROM players WHERE id = ?');
      if (playerIds.some(playerId => !exists.get(playerId))) fail(400, 'Unknown participant.');
      db.prepare(`INSERT INTO tournaments
        (id, name, format, best_of, round_formats, final_best_of, grand_final_reset, created_at, reset_final_best_of)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(tournamentId, name.trim(), format, bestOf,
        JSON.stringify(roundFormats), finalBestOf, Number(grandFinalReset), new Date().toISOString(), resetFinalBestOf);
      const insert = db.prepare('INSERT INTO participants (tournament_id, player_id) VALUES (?, ?)');
      for (const playerId of playerIds) insert.run(tournamentId, playerId);
      db.prepare('INSERT INTO tournament_organizers VALUES (?, ?)').run(tournamentId, request.actor.id);
    });
    return reply.code(201).send(state);
  }, { secured: true, success: 201, body: object({
    name: text(120), format: choice('single', 'double'),
    playerIds: playerIdsSchema,
    bestOf, roundFormats: roundFormatSchema,
    finalBestOf: bestOf, resetFinalBestOf: bestOf, grandFinalReset: { type: 'boolean' },
  }, ['name', 'format', 'playerIds', 'bestOf']) });
  route('PUT', '/api/tournaments/:tournamentId/organizers/:userId', 'Назначить организатора турнира',
    (request, reply) => {
      if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
      const { tournamentId, userId } = request.params;
      getTournament(tournamentId);
      if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'organizer'").get(userId)) {
        fail(404, 'Organizer not found.');
      }
      db.prepare('INSERT OR IGNORE INTO tournament_organizers VALUES (?, ?)').run(tournamentId, userId);
      return reply.code(204).send();
    }, { secured: true, success: 204, params: object({ tournamentId: id, userId: id }) });
  route('GET', '/api/tournaments/:tournamentId/organizers', 'Список назначенных организаторов', request => {
    if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
    getTournament(request.params.tournamentId);
    return db.prepare(`SELECT u.id, u.username, u.role FROM tournament_organizers o
      JOIN users u ON u.id=o.user_id WHERE o.tournament_id=? AND u.role='organizer' ORDER BY u.username`)
      .all(request.params.tournamentId);
  }, { secured: true, params: tournamentParams });
  route('DELETE', '/api/tournaments/:tournamentId/organizers/:userId', 'Отозвать доступ организатора',
    (request, reply) => {
      if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
      const { tournamentId, userId } = request.params;
      getTournament(tournamentId);
      db.prepare('DELETE FROM tournament_organizers WHERE tournament_id=? AND user_id=?').run(tournamentId, userId);
      return reply.code(204).send();
    }, { secured: true, success: 204, params: object({ tournamentId: id, userId: id }) });

  route('POST', '/api/tournaments/:tournamentId/draw', 'Быстрая жеребьёвка или один прокрут колеса', request => {
    const { tournamentId } = request.params;
    const { mode, revision } = request.body;
    return change(tournamentId, () => {
      const tournament = getTournament(tournamentId, request.actor);
      if (tournament.revision !== revision) fail(409, 'Refresh the tournament before drawing.');
      if (tournament.draw_mode && tournament.draw_mode !== mode) fail(409, 'Draw mode is already set.');
      const remaining = db.prepare(`SELECT player_id FROM participants
        WHERE tournament_id = ? AND slot IS NULL`).all(tournamentId);
      if (!remaining.length) fail(409, 'Draw is final.');
      const count = mode === 'wheel' ? 1 : remaining.length;
      let slot = 9 - remaining.length;
      const assign = db.prepare('UPDATE participants SET slot = ? WHERE tournament_id = ? AND player_id = ?');
      for (let index = 0; index < count; index++) {
        const [selected] = remaining.splice(randomInt(remaining.length), 1);
        assign.run(slot++, tournamentId, selected.player_id);
      }
      db.prepare('UPDATE tournaments SET draw_mode = ? WHERE id = ?').run(mode, tournamentId);
    });
  }, { secured: true, params: tournamentParams, body: object({
    mode: choice('quick', 'wheel'), revision: { type: 'integer', minimum: 0 },
  }) });

  route('POST', '/api/tournaments/:tournamentId/start', 'Начать турнир после жеребьёвки', request => {
    const { tournamentId } = request.params;
    return change(tournamentId, () => {
      const tournament = getTournament(tournamentId, request.actor);
      if (tournament.started_at) return false;
      if (snapshot(tournament).status !== 'ready') fail(409, 'Complete the draw first.');
      db.prepare('UPDATE tournaments SET started_at = ? WHERE id = ?').run(new Date().toISOString(), tournamentId);
    });
  }, { secured: true, params: tournamentParams });

  const context = { route, db, getTournament, snapshot, change, publish };
  registerResults(context);
  registerPredictions(context);
  registerBroadcast(context);
  await registerStudio({ app, db, requireUser, getTournament, snapshot, seed: studioSeed, fixture: studioFixture, ingestKey, bluebottleUrl, bluebottleDraftUrl });
  if (cloudSync) {
    const publisher = cloudPublisher = createCloudPublisher({ db, ...(cloudSync===true?{}:cloudSync) });
    route('GET', '/api/cloud/status', 'Состояние публикации в облако', () => publisher.status(), { secured: true });
    route('POST', '/api/cloud/sync', 'Опубликовать изменения', async request => {
      if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
      await publisher.tick(); return publisher.status();
    }, { secured: true });
    route('POST', '/api/cloud/tournaments/:tournamentId/publish', 'Опубликовать и сделать главным на сайте', async (request,reply) => {
      if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
      getTournament(request.params.tournamentId);
      const status=await publisher.publishTournament(request.params.tournamentId);
      if(status.pending)reply.code(202);
      return status;
    }, { secured: true, params: tournamentParams });
    route('GET', '/api/cloud/tournaments/:tournamentId/predictions/export', 'Выгрузить облачные прогнозы', async request => {
      if (request.actor.role !== 'owner') fail(403, 'Owner access required.');
      if (!publisher.status().enabled) fail(503, 'Cloud publication is disabled.');
      return publisher.exportPredictions(request.params.tournamentId);
    }, { secured: true, params: tournamentParams });
    app.addHook('onReady', async () => publisher.start());
    app.addHook('onClose', async () => publisher.stop());
  }
  return app;
}
