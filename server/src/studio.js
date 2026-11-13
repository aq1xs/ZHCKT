import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import staticFiles from '@fastify/static';
import domain from '../rift/lib/domain.js';
import demo from '../rift/lib/demo.js';
import draftModule from '../rift/lib/champ-select.js';
import { championId } from './champions.js';
import { transaction } from './database.js';
import { fail } from './schema.js';
import { bluebottleSnapshot, bluebottleNames, matchBluebottle, createBluebottleClient } from './bluebottle.js';
import { createBluebottleHistory } from './bluebottle-history.js';
import { cameraPlayer, localCameraAccess } from './side-camera.js';
import { createBluebottleDraftFeed } from './bluebottle-draft.js';
import { createStreamkitCamera, isStreamkitUrl, STREAMKIT_CSS_LIMIT } from './streamkit-camera.js';

const assets = JSON.parse(readFileSync(new URL('../../desktop/public/assets/catalog.json', import.meta.url)));
const bluebottleIndex = new URL('../../desktop/public/assets/bluebottle-index.json', import.meta.url);
if (existsSync(bluebottleIndex)) assets.bluebottle = JSON.parse(readFileSync(bluebottleIndex));
const emptyDraft = () => ({ blue: { picks: [], bans: [] }, red: { picks: [], bans: [] }, seconds: 30 });
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function validateSnapshot(value) {
  if (value?.schema !== 'riftbroadcast/snapshot@1' || !Number.isFinite(value.game?.time) || value.game.time < 0) fail(422, 'Expected a Gamesense snapshot with game.time.');
  for (const side of ['blue', 'red']) {
    const players = value.teams?.[side]?.players;
    if (!Array.isArray(players) || players.length > 5 || players.some(p => !p || typeof p.champion !== 'string')) fail(422, 'Invalid telemetry roster.');
    for (const player of players) for (const key of ['items', 'spells', 'runes']) {
      if (player[key] != null && (!Array.isArray(player[key]) || player[key].length > 64 || player[key].some(item => key === 'runes' ? !Number.isInteger(item) && !(item && Number.isInteger(item.id)) : !item || typeof item !== 'object'))) fail(422, 'Invalid telemetry collection.');
    }
  }
  return value;
}

export async function registerStudio({ app, db, requireUser, getTournament, snapshot: tournamentSnapshot, seed, fixture, ingestKey = '', bluebottleUrl, bluebottleDraftUrl }) {
  if (fixture) validateSnapshot(fixture);
  // Only presentation state and flexible-series records live here. ZHCKT bracket
  // scores and profiles always come from the existing authoritative tables.
  if (!db.prepare('SELECT 1 FROM studio_workspace').get()) transaction(db, () => {
    let initial = { ...domain.initialState(), teams: [], players: [], tournaments: [], tournamentId: null, matchId: null };
    if (seed) initial = structuredClone(seed);
    if (!ingestKey) initial.settings.draftAuto = false;
    const remap = new Map();
    for (const player of initial.players) {
      const riot = player.riotId?.trim() || null;
      const approvedId = initial.migrationPlayerLinks?.[player.id];
      const existing = approvedId ? db.prepare('SELECT * FROM players WHERE id=?').get(approvedId)
        : db.prepare('SELECT * FROM players WHERE id=? OR (riot_id IS NOT NULL AND lower(riot_id)=lower(?))').get(player.id, riot);
      if (approvedId && !existing) fail(409, 'An approved player merge target no longer exists.');
      if (approvedId && existing.riot_id && existing.riot_id.toLowerCase() !== riot?.toLowerCase()) fail(409, 'An approved player merge conflicts with a newer Riot ID.');
      const playerId = existing?.id ?? player.id;
      remap.set(player.id, playerId);
      if (!existing) db.prepare('INSERT INTO players (id,name,nickname,riot_id) VALUES (?,?,?,?)').run(playerId, player.name, player.name, riot);
      else if (approvedId) db.prepare('UPDATE players SET nickname=?,riot_id=?,revision=revision+1 WHERE id=?').run(player.name, riot, playerId);
    }
    function replace(value) {
      if (typeof value === 'string') return remap.get(value) ?? value;
      if (Array.isArray(value)) return value.map(replace);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, val]) => [remap.get(key) ?? key, replace(val)]));
      return value;
    }
    initial = replace(initial);
    for (const tournament of initial.tournaments) {
      tournament.origin = 'studio';
      tournament.imported = Boolean(seed);
      for (const match of tournament.matches) {
        for (const game of match.games) for (const id of Object.keys(game.picks)) game.picks[id] = game.picks[id].map(championId);
        for (const side of ['blue', 'red']) for (const key of ['picks', 'bans']) match.draft[side][key] = match.draft[side][key].map(championId);
      }
    }
    initial.playerMeta = Object.fromEntries(initial.players.map(({ id, teamId, role, region }) => [id, { teamId, role, region }]));
    delete initial.players;
    delete initial.migrationPlayerLinks;
    initial.presentations = {};
    db.prepare('INSERT INTO studio_workspace VALUES (1,0,?)').run(JSON.stringify(initial));
  });
  const draftFeed = bluebottleDraftUrl ? createBluebottleDraftFeed(assets,{url:bluebottleDraftUrl,onChange:()=>void updateNativeDraft()}) : draftModule.createDraftFeed(assets);
  const sockets = new Set();
  let live = null, receivedAt = null, packets = 0, demoStarted = Date.now(), lastRevision, producer;
  let queue = Promise.resolve();
  const readBluebottle = bluebottleUrl && !fixture ? createBluebottleClient(bluebottleUrl) : null;
  const feedAbort = new AbortController();
  let bluebottle = { enabled: Boolean(readBluebottle), relay: false, connected: false, paused: false, stale: true, reason: 'Start the desktop app to launch BlueBottle' };
  let bluebottleLive = null, bluebottleStamp, pollTimer, polling = false;
  const bluebottleHistory=createBluebottleHistory();
  const workspace = () => { const row = db.prepare('SELECT * FROM studio_workspace WHERE id=1').get(); return { ...row, value: JSON.parse(row.state) }; };
  const save = state => {
    db.prepare('UPDATE studio_workspace SET state=?, revision=revision+1 WHERE id=1').run(JSON.stringify(state));
  };
  function hydrate() {
    const row = workspace(), state = row.value;
    state.players = db.prepare('SELECT id,nickname,riot_id AS riotId,revision FROM players ORDER BY nickname').all()
      .map(p => ({ ...state.playerMeta[p.id], ...p, name: p.nickname }));
    const signatures = [row.revision, state.players.map(p => [p.id, p.revision])];
    for (const record of db.prepare('SELECT * FROM tournaments ORDER BY created_at DESC').all()) {
      const t = tournamentSnapshot(record), view = state.presentations[t.id] ?? {};
      signatures.push([t.id, t.revision]);
      const groups = [...new Set(t.matches.map(m => m.round))];
      state.tournaments.push({ ...t, competition: t, origin: 'zhckt', mode: '1v1', fearless: true, logo: view.logo ?? '',
        participantIds: t.participants.map(p => p.id),
        rounds: t.status === 'awaiting_draw' || t.status === 'drawing' ? [] : groups.map(r => t.matches.filter(m => m.round === r).map(m => m.id)),
        roundLabels: groups,
        matches: t.matches.map(m => {
          const presentation = view.matches?.[m.id] ?? {};
          const games = t.games.filter(g => g.match_id === m.id).map(g => ({ number: g.number, winner: g.winner_id,
            picks: { [g.player_a]: [g.champion_a], [g.player_b]: [g.champion_b] }, reason: g.reason, durationSeconds: g.duration_seconds }));
          const ids = presentation.swapped ? [m.playerB, m.playerA] : [m.playerA, m.playerB];
          const validDraft = presentation.game === games.length + 1 && presentation.participants === ids.join();
          return { id: m.id, teamIds: ids, canonicalPlayerA: m.playerA, round: groups.indexOf(m.round), roundLabel: m.round,
            bracket: true, bestOf: m.bestOf, fearless: true, resolved: m.status === 'completed', winner: m.winnerId,
            games, draft: validDraft ? presentation.draft : emptyDraft() };
        }) });
    }
    if (!state.tournaments.some(t => t.id === state.tournamentId)) state.tournamentId = state.tournaments.find(t => t.origin === 'zhckt')?.id ?? state.tournaments[0]?.id ?? null;
    const t = domain.active(state).tournament;
    if (!t?.matches.some(m => m.id === state.matchId)) state.matchId = t?.matches.find(m => !m.resolved && m.teamIds.every(Boolean))?.id ?? t?.matches[0]?.id ?? null;
    return { state, revision: digest(signatures) };
  }
  function persist(state) {
    for (const t of state.tournaments.filter(t => t.origin === 'zhckt')) {
      state.presentations[t.id] = { logo: t.logo, matches: Object.fromEntries(t.matches.map(m => [m.id, {
        swapped: m.teamIds[0] !== m.canonicalPlayerA, draft: m.draft, game: m.games.length + 1, participants: m.teamIds.join(),
      }])) };
    }
    state.tournaments = state.tournaments.filter(t => t.origin !== 'zhckt');
    delete state.players;
    save(state);
  }
  function message(full = true, privateView = false) {
    const { state, revision } = hydrate();
    const { tournament, match } = domain.active(state);
    const mapping = readBluebottle ? matchBluebottle(bluebottleLive, state, tournament, match) : null;
    const blueReady = mapping?.ready && mapping.teamIds.join() === match?.teamIds.join();
    // Viewing the current game does not bind it to a tournament series.
    // Result capture still requires exact participant mapping in prepareResult.
    const currentLive = readBluebottle ? bluebottleLive : receivedAt && Date.now() - receivedAt < 3500 ? live : null;
    const status = { source: fixture ? 'fixture' : state.settings.source, receivedAt, packets, connected: Boolean(!fixture && currentLive), schema: (fixture ?? currentLive)?.schema, gamePatch: (fixture ?? currentLive)?.game?.patch, ingestEnabled: Boolean(ingestKey),
      driver: readBluebottle ? 'bluebottle' : 'companion', bluebottle: { ...bluebottle, mapping: mapping?.reason, matched: Boolean(blueReady), unbound: Boolean(readBluebottle && currentLive && !blueReady) } };
    const snapshot = bluebottleNames(fixture ?? (state.settings.source === 'demo' ? demo.demoSnapshot(tournament?.mode, (Date.now() - demoStarted) / 1000) : currentLive), state.players);
    const feed = draftFeed.view(state);
    if (!privateView) {
      const { tournament: t, match } = domain.active(state);
      const ids = new Set(match?.teamIds ?? []);
      state.tournaments = t ? [t] : [];
      state.players = state.players.filter(p => ids.has(p.id) || ids.has(p.teamId));
      state.teams = state.teams.filter(t => ids.has(t.id));
      delete state.playerMeta; delete state.presentations;
    }
    return { type: full ? 'state' : 'snapshot', revision, ...(full ? { state } : {}), snapshot, status, draftFeed: feed };
  }
  function broadcast(force = false) {
    if (!sockets.size) return;
    const current = hydrate().revision, full = force || current !== lastRevision;
    lastRevision = current;
    const data = JSON.stringify(message(full));
    for (const ws of sockets) if (ws.readyState === 1) {
      if (ws.bufferedAmount > 4 * 1024 * 1024) ws.terminate(); else ws.send(data);
    }
  }
  async function invoke(request, method, url, payload) {
    const response = await app.inject({ method, url, payload, headers: { authorization: request.headers.authorization }, remoteAddress: request.ip });
    const body = response.statusCode === 204 ? null : response.json();
    if (response.statusCode >= 400) fail(response.statusCode, body.message ?? body.error);
    return body;
  }
  const owner = actor => { if (actor.role !== 'owner') fail(403, 'Owner access required for shared studio settings and flexible series.'); };
  function access(state, actor, action, payload) {
    if (['player', 'deletePlayer'].includes(action)) return;
    if (action === 'tournament' && !payload.id && payload.mode === 'zhckt') return;
    const id = action === 'selectTournament' || action === 'tournament' ? payload.id : state.tournamentId;
    const t = state.tournaments.find(t => t.id === id);
    if (t?.origin === 'zhckt' && !['settings', 'team'].includes(action)) getTournament(t.id, actor);
    else owner(actor);
  }
  async function perform(request) {
    const command = request.body;
    if (!command || typeof command.action !== 'string' || !command.payload || typeof command.payload !== 'object' || Array.isArray(command.payload)) fail(400, 'Invalid studio command.');
    let { state, revision } = hydrate();
    if (command.revision !== revision) fail(409, 'Data changed in another window. Your draft is preserved; reload it before saving.');
    const { action, payload: p } = command;
    access(state, request.actor, action, p);
    const { tournament: t, match: m } = domain.active(state);
    const canonical = t?.origin === 'zhckt';
    if (action === 'player') {
      // Validate broadcast metadata before the authoritative profile update.
      const checked = domain.apply(state, 'player', p).players.find(x => p.id ? x.id === p.id : !state.players.some(old => old.id === x.id));
      let previous;
      if (p.id) previous = await invoke(request, 'GET', '/api/players/' + p.id);
      const body = { name: p.fullName ?? previous?.name ?? p.name, nickname: p.name, riotId: p.riotId || null,
        cameraUrl: 'cameraUrl' in p ? p.cameraUrl || null : previous?.cameraUrl ?? null,
        streamkitUrl: 'streamkitUrl' in p ? p.streamkitUrl || null : previous?.streamkitUrl ?? null,
        streamkitCss: 'streamkitCss' in p ? p.streamkitCss || null : previous?.streamkitCss ?? null,
        ...(p.id ? { revision: p.profileRevision } : {}) };
      if (!p.id && !body.riotId) fail(400, 'Enter a full Riot ID to create a shared player profile.');
      const saved = await invoke(request, p.id ? 'PUT' : 'POST', '/api/players' + (p.id ? '/' + p.id : ''), body);
      state.playerMeta[saved.id] = { teamId: checked.teamId, role: checked.role, region: checked.region };
      if (!p.id && t?.origin !== 'zhckt' && t?.mode === '1v1') t.participantIds = [...new Set([...domain.participantIds(t), saved.id])];
    } else if (action === 'deletePlayer') {
      state = domain.apply(state, action, p); // Flexible-series references also block deletion.
      await invoke(request, 'DELETE', '/api/players/' + p.id);
      delete state.playerMeta[p.id];
    } else if (action === 'tournament' && (p.mode === 'zhckt' || state.tournaments.find(t => t.id === p.id)?.origin === 'zhckt')) {
      const existing = state.tournaments.find(t => t.id === p.id);
      const logo = domain.apply(state, 'settings', { sponsorLogo: p.logo ?? '' }).settings.sponsorLogo;
      const body = existing ? { revision: existing.revision, name: p.name } : { name: p.name, format: p.format || 'double', bestOf: Number(p.bestOf), playerIds: p.playerIds, grandFinalReset: p.format !== 'single' };
      if (!existing || existing.status === 'awaiting_draw') {
        for (const key of ['format', 'grandFinalReset', 'roundFormats', 'finalBestOf', 'resetFinalBestOf']) {
          if (key in p && (existing || p[key] !== null)) body[key] = p[key];
        }
        if ('bestOf' in p) body.bestOf = Number(p.bestOf);
      }
      if (existing && Array.isArray(p.playerIds) &&
          JSON.stringify([...p.playerIds].sort()) !== JSON.stringify([...existing.participantIds].sort())) body.playerIds = p.playerIds;
      const result = await invoke(request, existing ? 'PATCH' : 'POST', '/api/tournaments' + (existing ? '/' + existing.id : ''), body);
      state.tournamentId = result.id; state.matchId = null;
      if (existing) existing.logo = logo;
      state.presentations[result.id] = { ...state.presentations[result.id], logo };
    } else if (canonical && ['participants', 'bracket', 'start', 'result', 'series', 'undoResult'].includes(action)) {
      const path = '/api/tournaments/' + t.id;
      if (action === 'participants') await invoke(request, 'PATCH', path, { revision: t.revision, playerIds: p.participantIds });
      if (action === 'bracket') await invoke(request, 'POST', path + '/draw', { revision: t.revision, mode: 'quick' });
      if (action === 'start') await invoke(request, 'POST', path + '/start');
      if (action === 'series') fail(409, 'ZHCKT series are created by the bracket. Select a match, or create a flexible tournament for standalone series.');
      if (action === 'undoResult') fail(409, 'Open the match history in the Bracket tab to correct a result with an explanation.');
      if (action === 'result') {
        state = prepareResult(state, p);
        const selected = domain.active(state).match;
        const validated = domain.apply(state, 'result', p, live);
        const game = domain.active(validated).match.games.at(-1);
        const canonicalMatch = tournamentSnapshot(getTournament(t.id)).matches.find(x => x.id === selected.id);
        await invoke(request, 'POST', path + '/matches/' + selected.id + '/games', {
          revision: t.revision, requestId: p.requestId, winnerId: p.winner,
          championA: game.picks[canonicalMatch.playerA][0], championB: game.picks[canonicalMatch.playerB][0],
          reason: p.reason, durationSeconds: p.durationSeconds ?? null,
        });
        // Leave the saved draft tagged with the old game number; hydrate clears it.
      }
    } else if (action === 'draftSource') {
      if (!bluebottleDraftUrl && !ingestKey && !['manual', 'reset'].includes(p.mode)) fail(409, 'Companion receiver is disabled. Manual draft is available.');
      draftFeed.control(state, p);
      state = domain.apply(state, 'settings', bluebottleDraftUrl ? {draftProvider:p.mode==='manual'?'manual':p.mode==='auto'?'bluebottle':state.settings.draftProvider||'bluebottle'} : { draftAuto: p.mode === 'auto' || p.mode === 'reset' && state.settings.draftAuto === true });
    } else if (action === 'draftCapture') state = domain.apply(state, 'draft', draftFeed.confirmed(state));
    else {
      if (action === 'swap' && draftFeed.view(state).auto) fail(409, 'Disable automatic sides before swapping.');
      if (['draft', 'draftTimer'].includes(action) && draftFeed.view(state).enabled) fail(409, 'Switch to manual draft first.');
      if (action === 'result') state = prepareResult(state, p);
      if (action === 'settings' && p.source !== undefined && p.source !== state.settings.source) demoStarted = Date.now();
      state = domain.apply(state, action, p, live);
    }
    persist(state);
    broadcast(true);
    return message(true, true);
  }
  function prepareResult(state, p) {
    const feed = draftFeed.view(state);
    if (feed.auto && !feed.mapping?.ready) fail(409, 'Resolve both participant identities or use manual mode.');
    if (p.useLive && (state.settings.source !== 'live' || !receivedAt || Date.now() - receivedAt >= 3500)) fail(409, 'No fresh live snapshot.');
    if (p.useLive && readBluebottle) {
      const { tournament, match } = domain.active(state);
      const mapping = matchBluebottle(bluebottleLive, state, tournament, match);
      if (!mapping.ready || mapping.teamIds.join() !== match.teamIds.join()) fail(409, 'BlueBottle participants do not match the selected series.');
    }
    return !p.useLive && feed.enabled ? domain.apply(state, 'draft', draftFeed.confirmed(state)) : state;
  }
  const secured = { preHandler: async request => requireUser(request) };
  app.get('/api/studio/bluebottle/raw', secured, async () => {
    if (!readBluebottle) fail(409, 'BlueBottle receiver is disabled.');
    try { return await readBluebottle('/snapshot', feedAbort.signal); }
    catch { fail(409, 'BlueBottle relay is unavailable. Start the desktop app and check Connection.'); }
  });
  app.get('/api/studio/bluebottle/frames', secured, async request => {
    if (!readBluebottle) fail(409, 'BlueBottle receiver is disabled.');
    const after = request.query?.after;
    if (after !== undefined && (!/^\d{1,15}$/.test(String(after)) || !Number.isSafeInteger(Number(after)))) fail(400, 'Invalid frame sequence.');
    try {
      const feed = await readBluebottle('/frames' + (after === undefined ? '' : '?after=' + after), feedAbort.signal);
      if (!Array.isArray(feed.frames) || feed.frames.length > 180 || typeof feed.streamId !== 'string') fail(502, 'Invalid BlueBottle frames.');
      return feed;
    } catch { fail(409, 'BlueBottle relay is unavailable. Start the desktop app and check Connection.'); }
  });
  app.get('/api/studio/state', secured, () => message(true, true));
  app.get('/api/studio/overlay', () => message());
  const streamkitCamera = createStreamkitCamera();
  app.addHook('preClose', async () => streamkitCamera.close());
  function sidePlayer(slot) {
    const side=slot==='1'?'blue':'red',view=message(true,true);
    const selected=cameraPlayer(view.state,view.snapshot,view.status,view.draftFeed,side);
    return {side,selected};
  }
  app.get('/api/studio/nickname/:slot', {preHandler:localCameraAccess}, (request,reply) => {
    if(!['1','2'].includes(request.params.slot))return reply.code(404).send({message:'Unknown nickname slot.'});
    const {side,selected}=sidePlayer(request.params.slot);
    const profile=selected&&db.prepare('SELECT nickname FROM players WHERE id=?').get(selected.id);
    return {side,nickname:profile?.nickname||null};
  });
  function sideSource(slot) {
    const {side,selected}=sidePlayer(slot);
    const profile=selected&&db.prepare('SELECT nickname,camera_url,streamkit_url,streamkit_css FROM players WHERE id=?').get(selected.id);
    const candidate=profile?.camera_url||profile?.streamkit_url||null;
    let url=null;try{if(['http:','https:'].includes(new URL(candidate).protocol))url=candidate;}catch{}
    const kind=isStreamkitUrl(url)?'streamkit':'camera',css=kind==='streamkit'?profile?.streamkit_css||'':'';
    // An official Streamkit setup page is not an embeddable camera either.
    if(url&&new URL(url).hostname==='streamkit.discord.com'&&kind!=='streamkit')url=null;
    return {side,playerId:selected?.id||null,nickname:profile?.nickname||null,url,kind:url?kind:null,css,
      key:digest([selected?.id,url,css]),
      reason:!selected?'Choose a player on this side':!url?'Add a camera URL in the player profile':null,
      customCssSupported:true};
  }
  app.get('/api/studio/camera/:slot', {preHandler:localCameraAccess}, async (request,reply) => {
    const slot=request.params.slot;
    if(!['1','2'].includes(slot))return reply.code(404).send({message:'Unknown camera slot.'});
    const {css,...source}=sideSource(slot);
    if(source.kind!=='streamkit')await streamkitCamera.clear(slot);
    return {...source,renderStatus:source.kind==='streamkit'?streamkitCamera.status(slot,source.key):null};
  });
  app.get('/api/studio/camera/:slot/frame', {preHandler:localCameraAccess,config:{rateLimit:{max:3000,timeWindow:60_000}}}, async (request,reply) => {
    const slot=request.params.slot;
    if(!['1','2'].includes(slot))return reply.code(404).send();
    const source=sideSource(slot);
    if(source.kind!=='streamkit'){await streamkitCamera.clear(slot);return reply.code(204).send();}
    if(request.query.key!==source.key)return reply.code(409).send({message:'Camera changed.'});
    const frame=await streamkitCamera.frame(slot,source);
    // A side/profile change during capture must never show the previous player.
    if(sideSource(slot).key!==source.key)return reply.code(409).send({message:'Camera changed.'});
    return frame?reply.type('image/png').send(frame):reply.code(204).send();
  });
  app.get('/api/studio/snapshot', secured, () => live);
  app.get('/api/studio/draft', secured, () => ({ feed: draftFeed.view(hydrate().state), event: draftFeed.raw() }));
  app.get('/api/studio/export', secured, () => hydrate().state);
  app.post('/api/studio/action', { ...secured, bodyLimit: STREAMKIT_CSS_LIMIT * 6 + 65536 }, request => {
    const pending = queue.then(() => perform(request)).catch(error => { if (error.status) error.statusCode = error.status; throw error; });
    queue = pending.catch(() => {});
    return pending;
  });
  const sameOrigin = request => !request.headers.origin || ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', `http://${request.headers.host}`, `https://${request.headers.host}`].includes(request.headers.origin);
  app.get('/studio-ws', { websocket: true, preValidation: async request => { if (!sameOrigin(request)) fail(403, 'Cross-origin access denied.'); } }, socket => {
    sockets.add(socket); socket.send(JSON.stringify(message()));
    socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket));
  });
  const authenticateIngest = request => {
    if (!ingestKey) fail(503, 'Companion receiver is disabled.');
    const supplied = Buffer.from(request.headers.authorization ?? ''), expected = Buffer.from('ApiKey ' + ingestKey);
    if (!sameOrigin(request) || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) fail(401, 'Invalid ingest credentials.');
  };
  app.post('/api/gamesense/ingest', { bodyLimit: 2 * 1024 * 1024, preHandler: async request => authenticateIngest(request), config: { rateLimit: { max: 3600, timeWindow: 60000 } } }, request => {
    if (readBluebottle) fail(409, 'BlueBottle is the configured in-game source.');
    live = validateSnapshot(request.body); receivedAt = Date.now(); packets++; broadcast();
    return { success: true, gameTime: live.game.time };
  });
  // The optional Companion transport accepts a header key; no default/test key.
  app.get('/eventbus', { websocket: true, preValidation: async request => {
    if(bluebottleDraftUrl)fail(409,'BlueBottle is the configured draft source.');
    // Companion uses a query key. Redact the entire request URL from access logs.
    const key = request.query?.apikey;
    if (key) request.headers.authorization = 'ApiKey ' + key;
    authenticateIngest(request);
    if (producer) fail(409, 'A draft producer is already connected.');
  } }, socket => {
    producer = socket; socket.alive = true; draftFeed.connect();
    socket.on('error', () => {}); socket.on('pong', () => { socket.alive = true; });
    socket.on('message', (bytes, binary) => {
      try {
        if (binary) throw new Error();
        const state = hydrate().state;
        draftFeed.view(state);
        if (draftFeed.receive(JSON.parse(bytes.toString()))) {
          const feed = draftFeed.view(state), m = domain.active(state).match;
          const changed = feed.auto && !feed.stale && feed.mapping.ready && m.teamIds[0] !== feed.mapping.teamIds[0];
          if (changed) persist(domain.apply(state, 'swap'));
          broadcast(changed);
        }
      } catch { draftFeed.reject(); socket.send(JSON.stringify({ type: 'error', error: 'Invalid draft packet.' })); }
    });
    socket.on('close', () => { if (producer === socket) { producer = null; draftFeed.disconnect(); broadcast(); } });
  });
  async function pollBluebottle() {
    if (polling || feedAbort.signal.aborted) return;
    polling = true;
    try {
      const raw = await readBluebottle('/snapshot', feedAbort.signal);
      const normalized = bluebottleHistory.apply(bluebottleSnapshot(raw, assets),raw);
      const pending = queue.then(() => {
        if (feedAbort.signal.aborted) return;
        bluebottle = { enabled: true, relay: true, connected: raw.connected === true, paused: raw.paused === true, stale: raw.stale !== false,
          reason: !raw.connected ? 'BlueBottle client is not connected to the relay' : !raw.snapshot ? 'Waiting for a spectator game' : raw.stale ? 'Spectator data is stale' : raw.paused ? 'Spectator game paused' : 'Receiving BlueBottle spectator data' };
        bluebottleLive = normalized; live = normalized;
        receivedAt = normalized ? Date.now() : null;
        if (normalized && raw.receivedAt !== bluebottleStamp) { packets++; bluebottleStamp = raw.receivedAt; }
        const state = hydrate().state, { tournament, match } = domain.active(state);
        const mapping = matchBluebottle(normalized, state, tournament, match);
        if (state.settings.source === 'live' && state.settings.scene!=='draft' && mapping.ready && mapping.teamIds[0] !== match.teamIds[0]) persist(domain.apply(state, 'swap'));
        broadcast();
      });
      queue = pending.catch(() => {}); await pending;
    } catch {
      if (!feedAbort.signal.aborted) {
        bluebottleLive = null; live = null; receivedAt = null;
        bluebottle = { enabled: true, relay: false, connected: false, paused: false, stale: true, reason: 'BlueBottle relay unavailable. Start the desktop app; check BlueBottle sign-in if needed.' };
        broadcast();
      }
    } finally { polling = false; }
  }
  if (readBluebottle) { app.addHook('onReady', async () => { void pollBluebottle(); }); pollTimer = setInterval(() => void pollBluebottle(), 700); pollTimer.unref(); }
  async function updateNativeDraft(){
    const pending=queue.then(()=>{if(feedAbort.signal.aborted)return;const state=hydrate().state,feed=draftFeed.view(state),m=domain.active(state).match;
      if(state.settings.scene==='draft'&&feed.auto&&feed.mapping?.ready&&feed.mapping.teamIds[0]!==m.teamIds[0])persist(domain.apply(state,'swap'));
      broadcast();});queue=pending.catch(()=>{});await queue;
  }
  if(bluebottleDraftUrl){app.addHook('onReady',async()=>draftFeed.start());app.addHook('preClose',async()=>draftFeed.close());}
  const timer = setInterval(() => broadcast(), 1000); timer.unref();
  const heartbeat = setInterval(() => { if (producer) { if (!producer.alive) producer.terminate(); else { producer.alive = false; producer.ping(); } } }, 10000); heartbeat.unref();
  app.addHook('preClose', async () => { feedAbort.abort(); clearInterval(pollTimer); clearInterval(timer); clearInterval(heartbeat); for (const socket of sockets) socket.terminate(); producer?.terminate(); });
  const root = fileURLToPath(new URL('../../desktop/dist/', import.meta.url));
  if (existsSync(root)) {
    await app.register(staticFiles, { root, cacheControl: false, decorateReply: true,
      allowedPath: path => !path.endsWith('.map') && !path.includes('..') });
    for (const path of ['/overlay', '/draft', '/ingame']) app.get(path, (_, reply) => reply.sendFile('overlay.html'));
    for (const path of ['/camera/1', '/camera/2']) app.get(path, {preHandler:localCameraAccess}, (_, reply) => reply.sendFile('camera.html'));
    for (const path of ['/nickname/1', '/nickname/2']) app.get(path, {preHandler:localCameraAccess}, (_, reply) => reply.sendFile('nickname.html'));
    for (const path of ['/manage', '/manage.html']) app.get(path, (_, reply) => reply.redirect('/'));
  }
}
