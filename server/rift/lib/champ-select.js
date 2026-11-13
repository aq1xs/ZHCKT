// Companion's filtered LCU session. This feed is independent of Gamesense.
const { active } = require('./domain');
const { autoSides } = require('./auto-sides');
const bad = () => { throw Object.assign(new Error('Invalid Champ Select event'), { status: 422 }); };
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const champId = v => v == null || v === -1 ? 0 : Number.isInteger(v) && v >= 0 && v < 100000 ? v : bad();
function normalizeEvent(event, catalog, now = Date.now()) {
  if (!object(event) || event.module !== 'lcu-champ-select' || !['Create', 'Update', 'Delete'].includes(event.eventType)) bad();
  if (event.eventType === 'Delete') return null;
  const d = event.data;
  if (!object(d) || !Array.isArray(d.myTeam) || !Array.isArray(d.theirTeam) || !Array.isArray(d.actions) || d.actions.length > 40) bad();
  const actions = d.actions.flatMap(group => {
    if (!Array.isArray(group) || group.length > 20 || group.some(a => !object(a) || !['pick', 'ban'].includes(a.type) || !Number.isInteger(a.actorCellId))) bad();
    for (const a of group) champId(a.championId);
    return group;
  });
  const ids = new Map(Object.values(catalog.champions).map(c => [Number(c.key), c.id]));
  const name = id => id ? ids.get(id) || `#${id}` : null;
  const cells = new Set();
  const readTeam = (players, ally) => {
    if (players.length > 5) bad();
    const roster = players.map(p => {
      if (!object(p) || !Number.isInteger(p.cellId) || p.cellId < 0 || p.cellId > 99 || cells.has(p.cellId)) bad();
      cells.add(p.cellId);
      const selected = champId(p.championId), intent = champId(p.championPickIntent);
      const pickActions = actions.filter(a => a.type === 'pick' && a.actorCellId === p.cellId);
      const a = pickActions.find(a => a.isInProgress) || pickActions.findLast(a => a.completed) || pickActions.at(-1);
      const id = selected || champId(a?.championId) || intent;
      const displayName = String(p.gameName || p.summonerName || '').slice(0, 80);
      const riotId = p.gameName && p.tagLine ? `${p.gameName}#${p.tagLine}` : displayName.includes('#') ? displayName : null;
      return { cellId: p.cellId, name: displayName, riotId: riotId?.slice(0, 160) || null, team: Number.isInteger(p.team) ? p.team : null, assignedPosition: String(p.assignedPosition || '').slice(0, 20), championId: id, pick: name(id), locked: !!id && (a ? !!a.completed : !!selected), active: !!a?.isInProgress };
    }).sort((a, b) => a.cellId - b.cellId);
    const rawBans = d.bans?.[ally ? 'myTeamBans' : 'theirTeamBans'];
    if (rawBans != null && (!Array.isArray(rawBans) || rawBans.length > 5)) bad();
    const ownActions = actions.filter(a => a.type === 'ban' && (typeof a.isAllyAction === 'boolean' ? a.isAllyAction === ally : players.some(p => p.cellId === a.actorCellId)));
    const bans = rawBans ? rawBans.map(v => name(champId(v))) : ownActions.filter(a => a.completed).map(a => name(champId(a.championId))).slice(0, 5);
    const pendingBan = ownActions.find(a => a.isInProgress && !a.completed);
    return { players: roster, picks: roster.map(p => p.pick), bans, bansKnown: Array.isArray(rawBans) || ownActions.length > 0, pendingBan: pendingBan ? name(champId(pendingBan.championId)) : null, banning: !!pendingBan };
  };
  const myTeam = readTeam(d.myTeam, true), theirTeam = readTeam(d.theirTeam, false);
  if (!myTeam.players.length && !theirTeam.players.length) bad();
  const timer = d.timer;
  if (timer != null && !object(timer)) bad();
  const remaining = timer?.adjustedTimeLeftInPhase ?? timer?.timeLeftInPhase;
  const seconds = Number.isFinite(remaining) && remaining >= 0 && remaining <= 600000 ? remaining / 1000 : null;
  return { myTeam, theirTeam, phase: String(timer?.phase || 'UNKNOWN').slice(0, 40), seconds, endsAt: seconds === null ? null : now + seconds * 1000, receivedAt: now };
}
function createDraftFeed(catalog) {
  let latest = null, raw = null, binding = null, connected = false, packets = 0, error = null, lastTimestamp = null;
  let context = null;
  function matches(state) {
    const { tournament: t, match: m } = active(state);
    return binding && m && !m.resolved && state.settings.source === 'live' && binding.tournamentId === t.id && binding.matchId === m.id && binding.game === m.games.length + 1 && binding.teamIds.join() === m.teamIds.join();
  }
  function view(state, now = Date.now()) {
    const { tournament: t, match: m } = active(state);
    const nextContext = `${t?.id}:${m?.id}:${m?.games.length}:${state.settings.source}`;
    if (context && context !== nextContext) { latest = raw = binding = null; }
    context = nextContext;
    if (binding && !matches(state)) binding = null;
    const auto = state.settings.draftAuto === true && state.settings.source === 'live' && !!m && !m.resolved;
    const mapping = auto ? autoSides(latest, state, m) : null;
    const myTeamSide = auto ? mapping.myTeamSide : binding?.myTeamSide;
    const stale = !connected || !!error || !latest || now > Math.max(latest.receivedAt + 15000, (latest.endsAt || 0) + 5000);
    const draft = latest && myTeamSide ? { blue: latest[myTeamSide === 'blue' ? 'myTeam' : 'theirTeam'], red: latest[myTeamSide === 'red' ? 'myTeam' : 'theirTeam'], phase: latest.phase, seconds: latest.seconds === null ? null : Math.max(0, Math.ceil((latest.endsAt - (stale ? Math.min(now, latest.frozenAt || latest.endsAt) : now)) / 1000)), receivedAt: latest.receivedAt } : null;
    return { connected, packets, error, stale, enabled: auto || !!binding, auto, mapping, myTeamSide: myTeamSide || null, latest, draft };
  }
  return {
    view,
    connect() { connected = true; latest = raw = null; lastTimestamp = null; error = null; },
    disconnect(now = Date.now()) { connected = false; if (latest) latest.frozenAt = now; },
    receive(event, now = Date.now()) {
      if (event?.module !== 'lcu-champ-select') return false;
      const next = normalizeEvent(event, catalog, now);
      const timestamp = Date.parse(event.timestamp);
      if (Number.isFinite(timestamp) && lastTimestamp !== null && timestamp < lastTimestamp) return false;
      latest = next; raw = event; packets++; error = null;
      if (Number.isFinite(timestamp)) lastTimestamp = timestamp;
      return true;
    },
    reject() { error = 'Draft event rejected: check the payload format'; if (latest && !latest.frozenAt) latest.frozenAt = Date.now(); },
    raw() { return raw; },
    control(state, payload) {
      if (payload.mode === 'manual') { binding = null; return; }
      if (payload.mode === 'reset') { binding = null; latest = raw = null; return; }
      const { tournament: t, match: m } = active(state);
      if (payload.mode === 'auto' && m && !m.resolved && m.teamIds.every(Boolean) && state.settings.source === 'live') { binding = null; return; }
      if (payload.mode !== 'companion' || !['blue', 'red'].includes(payload.myTeamSide) || !m || m.resolved || !m.teamIds.every(Boolean) || state.settings.source !== 'live') throw Object.assign(new Error('Select an active series, LIVE and the client team side.'), { status: 422 });
      binding = { tournamentId: t.id, matchId: m.id, game: m.games.length + 1, teamIds: [...m.teamIds], myTeamSide: payload.myTeamSide };
    },
    confirmed(state) {
      const feed = view(state), size = active(state).tournament?.mode === '1v1' ? 1 : 5;
      if (!feed.draft) throw Object.assign(new Error('No Companion draft is bound.'), { status: 422 });
      if (feed.auto && !feed.mapping.ready) throw Object.assign(new Error(feed.mapping.reason), { status: 422 });
      if (feed.auto && feed.mapping.teamIds.join() !== active(state).match.teamIds.join()) throw Object.assign(new Error('Wait for a fresh draft to confirm sides.'), { status: 422 });
      for (const side of ['blue', 'red']) {
        const players = feed.draft[side].players;
        if (players.length !== size || players.some(p => !p.locked || !p.pick || p.pick.startsWith('#'))) throw Object.assign(new Error('All player picks must be locked. Unknown IDs require a catalog update.'), { status: 422 });
      }
      return { blue: feed.draft.blue, red: feed.draft.red, seconds: 0 };
    }
  };
}
module.exports = { normalizeEvent, createDraftFeed };
