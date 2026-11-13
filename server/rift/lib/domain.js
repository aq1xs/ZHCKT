const { randomUUID } = require('node:crypto');
const id = () => randomUUID();
const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
const label = (v, fallback = '') => String(v ?? fallback).trim().slice(0, 120);
let champions = [];
champions = Object.values(require('../../../desktop/public/assets/catalog.json').champions);
const aliases = require('../../src/data/champions.json').champions;
const key = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^mega(?=gnar$)/, '');
function championId(name) {
  if (!name) return '';
  const normalized = String(name).normalize('NFKC').trim().toLowerCase().replace(/[\s.'’_&-]/g, '');
  const known = aliases.find(c => [c.id, c.key, c.name, c.nameRu].some(x => String(x).normalize('NFKC').trim().toLowerCase().replace(/[\s.'’_&-]/g, '') === normalized));
  const match = champions.find(c => c.id.toLowerCase() === known?.id);
  if (!match) fail('Unknown champion. Choose a champion from the catalog.');
  return match.id;
}
const sameChampion = (a, b) => key(championId(a)) === key(championId(b));
const logo = v => { const s = String(v || ''); if (!s) return ''; if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length < 700000) return s; if (/^https?:\/\//.test(s) && s.length < 2000) return s; fail('Logo: PNG, JPEG or WebP up to 500 KB, or an HTTP(S) URL.'); };
function initialState() {
  const teams = [{ id: id(), name: 'Nord Esports', tag: 'NRD', logo: '' }, { id: id(), name: 'Solar Club', tag: 'SLR', logo: '' }];
  const tournament = { id: id(), name: 'JCKT Invitational', logo: '', mode: '5v5', bestOf: 3, fearless: true, participantIds: teams.map(t => t.id), rounds: [], matches: [] };
  const match = makeMatch(tournament, teams.map(t => t.id), 0, 0); tournament.matches.push(match);
  return { version: 1, tournaments: [tournament], teams, players: [], tournamentId: tournament.id, matchId: match.id,
    settings: { source: 'live', scene: 'ingame', blue: '#38bdf8', red: '#f5c542', topbar: true, scoreboard: true, objectives: true, runes: true, scoreboardWidth: 1120, scoreboardBottom: 28, scale: 1, sponsor: true, sponsorLogo: '', sponsorWidth: 360, sponsorHeight: 240 } };
}
function makeMatch(t, teamIds, round, index) { return { id: id(), teamIds, round, index, bestOf: t.bestOf, fearless: t.fearless, games: [], winner: null, draft: { blue: { picks: [], bans: [] }, red: { picks: [], bans: [] }, seconds: 30 }, bracket: false }; }
function active(state) { const tournament = state.tournaments.find(t => t.id === state.tournamentId); return { tournament, match: tournament?.matches.find(m => m.id === state.matchId) }; }
// Legacy series retain their participant IDs, including every historical Fearless key.
function participantIds(t) { return t?.participantIds || [...new Set((t?.matches || []).flatMap(m => m.teamIds).filter(Boolean))]; }
function validParticipant(s, t, pid) {
  if (t.mode === '5v5') return s.teams.some(x => x.id === pid);
  return s.players.some(x => x.id === pid) || (t.matches.some(m => m.teamIds.includes(pid)) && s.teams.some(x => x.id === pid));
}
function enroll(t, pid) { t.participantIds = [...new Set([...participantIds(t), pid])]; }
function score(match, teamId) { return match.games.filter(g => g.winner === teamId).length; }
function locks(t, m, teamId) {
  if (!m?.fearless || (t.mode === '1v1' && ![3, 5].includes(m.bestOf))) return [];
  return m.games.filter(g => t.mode !== '1v1' || g.winner === teamId).map(g => ({ game: g.number, champions: g.picks[teamId] || [] }));
}
function advance(t) {
  for (let r = 0; r < t.rounds.length; r++) for (const mid of t.rounds[r]) {
    const m = t.matches.find(x => x.id === mid);
    if (r > 0) {
      const feeders = t.rounds[r - 1].slice(m.index * 2, m.index * 2 + 2).map(x => t.matches.find(p => p.id === x));
      if (!feeders.every(x => x.resolved)) continue;
      m.teamIds = feeders.map(x => x.winner || null);
    }
    if (!m.resolved && m.teamIds.filter(Boolean).length <= 1) { m.winner = m.teamIds.find(Boolean) || null; m.resolved = true; m.bye = true; }
  }
}
function apply(state, action, payload = {}, snapshot) {
  const s = structuredClone(state); const { tournament: t, match: m } = active(s);
  switch (action) {
    case 'tournament': {
      const existing = s.tournaments.find(x => x.id === payload.id);
      const mode = ['1v1', '5v5'].includes(payload.mode) ? payload.mode : '5v5';
      const bestOf = [1, 3, 5].includes(Number(payload.bestOf)) ? Number(payload.bestOf) : 3;
      const enablingDuelFearless = existing?.mode === '1v1' && mode === '1v1' && [3, 5].includes(bestOf) && existing.bestOf === bestOf && !existing.fearless && !!payload.fearless;
      if (existing?.matches.some(x => x.games.length) && (mode !== existing.mode || bestOf !== existing.bestOf || (!!payload.fearless !== existing.fearless && !enablingDuelFearless))) fail('The format of a started tournament cannot be changed. Create a new tournament.');
      if (enablingDuelFearless) for (const match of existing.matches) {
        const history = { ...match, fearless: true, games: [] };
        const checkPicks = (participant, picks) => {
          const blocked = locks(existing, history, participant).flatMap(game => game.champions);
          if (picks.some(pick => blocked.some(ban => sameChampion(pick, ban)))) fail('Cannot enable Fearless: a recorded or saved pick reuses that player’s winning champion. Correct the picks or create a new tournament.');
        };
        for (const game of match.games) {
          for (const participant of match.teamIds) checkPicks(participant, game.picks[participant] || []);
          history.games.push(game);
        }
        if (!match.resolved) match.teamIds.forEach((participant, i) => checkPicks(participant, match.draft[i ? 'red' : 'blue'].picks));
      }
      if (existing?.matches.length && existing.mode !== mode) fail('Create a new tournament to change the mode of an existing series.');
      const next = { id: existing?.id || id(), name: label(payload.name), mode, bestOf, fearless: !!payload.fearless, logo: logo(payload.logo), participantIds: existing && existing.mode === mode ? participantIds(existing) : [], rounds: existing?.rounds || [], matches: existing?.matches || [] };
      if (!next.name) fail('Enter a tournament name.');
      if (existing) { Object.assign(existing, next); for (const match of existing.matches) { if (!match.customBestOf) match.bestOf = bestOf; match.fearless = next.fearless; } } else s.tournaments.push(next);
      s.tournamentId = next.id;
      s.matchId = (next.matches.find(x => x.id === s.matchId) || next.matches.find(x => !x.resolved && x.teamIds.every(Boolean)) || next.matches[0])?.id || null;
      break;
    }
    case 'selectTournament': { const next = s.tournaments.find(x => x.id === payload.id); if (!next) fail('Tournament not found.'); s.tournamentId = next.id; s.matchId = next.matches.find(x => !x.resolved && x.teamIds.every(Boolean))?.id || next.matches[0]?.id || null; break; }
    case 'team': {
      const v = { id: payload.id || id(), name: label(payload.name), tag: label(payload.tag).slice(0, 5).toUpperCase(), logo: logo(payload.logo) };
      if (!v.name) fail('Enter a team name.'); const old = s.teams.find(x => x.id === v.id); old ? Object.assign(old, v) : s.teams.push(v);
      if (!old && t?.mode === '5v5') enroll(t, v.id); break;
    }
    case 'player': {
      const v = { id: payload.id || id(), name: label(payload.name), teamId: payload.teamId || null, role: label(payload.role), riotId: label(payload.riotId), region: label(payload.region) };
      if (!v.name || (v.teamId && !s.teams.some(x => x.id === v.teamId))) fail('Enter a player name and a valid team, or select No team.');
      if (v.riotId && !/^.+#[^#]+$/.test(v.riotId)) fail('Use a full Riot ID, for example Faker#KR1.');
      const old = s.players.find(x => x.id === v.id); old ? Object.assign(old, v) : s.players.push(v);
      if (!old && t?.mode === '1v1' && !participantIds(t).includes(v.teamId)) enroll(t, v.id); break;
    }
    case 'deletePlayer': {
      const p = s.players.find(x => x.id === payload.id);
      if (s.tournaments.some(t => t.matches.some(m => m.teamIds.includes(payload.id) || (t.mode === '1v1' && p?.teamId && m.teamIds.includes(p.teamId))))) fail('This player is used by a series and cannot be deleted.');
      for (const t of s.tournaments) t.participantIds = participantIds(t).filter(id => id !== payload.id);
      s.players = s.players.filter(x => x.id !== payload.id); break;
    }
    case 'participants': {
      if (!t || !Array.isArray(payload.participantIds)) fail('Select a tournament and its participants.');
      const ids = [...new Set(payload.participantIds)];
      if (ids.some(id => !validParticipant(s, t, id))) fail('Register teams for 5v5 and individual players for 1v1.');
      const used = t.matches.flatMap(m => m.teamIds).filter(Boolean);
      if (used.some(id => !ids.includes(id))) fail('Participants already used by a series must remain registered.');
      if (t.mode === '1v1' && ids.some(id => s.players.some(p => p.id === id && p.teamId && ids.includes(p.teamId)))) fail('This player already has a legacy entry in this tournament. Keep the existing entry to preserve its history.');
      t.participantIds = ids; break;
    }
    case 'series': {
      if (!t) fail('Create a tournament first.');
      const ids = [payload.blue, payload.red]; if (ids[0] === ids[1] || ids.some(x => !participantIds(t).includes(x) || !validParticipant(s, t, x))) fail('Select two different participants registered in this tournament.');
      const customBestOf = Object.hasOwn(payload, 'bestOf');
      const bestOf = customBestOf ? Number(payload.bestOf) : t.bestOf;
      if (![1, 3, 5].includes(bestOf)) fail('Select BO1, BO3 or BO5.');
      const next = makeMatch(t, ids, 0, t.matches.length);
      next.bestOf = bestOf;
      if (customBestOf) next.customBestOf = true;
      t.matches.push(next); s.matchId = next.id; break;
    }
    case 'bracket': {
      if (!t) fail('Create a tournament first.');
      if (t.rounds.length) fail('A bracket already exists. Create a new tournament for another bracket.');
      const ids = [...new Set(payload.teamIds || [])]; if (ids.length < 2 || ids.length > 32 || ids.some(x => !participantIds(t).includes(x) || !validParticipant(s, t, x))) fail('Select 2 to 32 participants registered in this tournament.');
      const size = 2 ** Math.ceil(Math.log2(ids.length));
      // Distribute byes across pairs so all available opponents play in round one.
      const pairs = Array.from({ length: size / 2 }, (_, i) => [ids[i] || null, ids[i + size / 2] || null]);
      for (let round = 0, n = size / 2; n >= 1; round++, n /= 2) {
        const list = []; for (let index = 0; index < n; index++) { const next = makeMatch(t, round === 0 ? pairs[index] : [null, null], round, index); next.bracket = true; t.matches.push(next); list.push(next.id); } t.rounds.push(list);
      }
      advance(t); s.matchId = t.matches.find(x => x.bracket && !x.resolved && x.teamIds.every(Boolean))?.id || null; break;
    }
    case 'selectMatch': if (!t?.matches.some(x => x.id === payload.id)) fail('Series not found.'); s.matchId = payload.id; break;
    case 'draft': {
      if (!m || m.resolved) fail('Select an unfinished series.');
      const size = t.mode === '1v1' ? 1 : 5;
      for (const [i, side] of ['blue', 'red'].entries()) {
        const picks = (payload[side]?.picks || []).map(championId).filter(Boolean).slice(0, size);
        const banned = locks(t, m, m.teamIds[i]).flatMap(x => x.champions);
        if (picks.some(c => banned.some(b => sameChampion(b, c)))) fail('This champion is locked by the Fearless rule.');
        if (new Set(picks.map(x => x.toLowerCase())).size !== picks.length) fail('Duplicate champion in a roster.');
        m.draft[side] = { picks, bans: (payload[side]?.bans || []).map(championId).filter(Boolean).slice(0, 5) };
      }
      const allPicks = [...m.draft.blue.picks, ...m.draft.red.picks], allBans = [...m.draft.blue.bans, ...m.draft.red.bans];
      if (allPicks.some(c => allBans.some(b => sameChampion(b, c)))) fail('A selected champion is in the current bans.');
      if (t.mode === '5v5' && new Set(allPicks.map(key)).size !== allPicks.length) fail('A 5v5 champion cannot appear on both teams.');
      m.draft.seconds = Math.max(0, Math.min(180, Number(payload.seconds) || 0)); m.draft.endsAt = null; break;
    }
    case 'draftTimer': {
      if (!m || m.resolved) fail('Select an unfinished series.');
      if (payload.running) m.draft.endsAt = Date.now() + m.draft.seconds * 1000;
      else { if (m.draft.endsAt) m.draft.seconds = Math.max(0, Math.ceil((m.draft.endsAt - Date.now()) / 1000)); m.draft.endsAt = null; }
      break;
    }
    case 'result': {
      if (!m || m.resolved || !m.teamIds.every(Boolean)) fail('This series is unavailable for recording a result.');
      if (payload.matchId && payload.matchId !== m.id) fail('The active series changed. Reopen the result form.');
      if (payload.expectedGame !== m.games.length + 1) fail('The result has already changed. Refresh the page.');
      if (!m.teamIds.includes(payload.winner)) fail('The winner is not a participant in this series.');
      const picks = {}; const size = t.mode === '1v1' ? 1 : 5;
      for (const [i, side] of ['blue', 'red'].entries()) {
        const values = payload.useLive ? snapshot?.teams?.[side]?.players?.map(x => x.champion) : m.draft[side].picks;
        const champs = (values || []).slice(0, size).map(championId); const blocked = locks(t, m, m.teamIds[i]).flatMap(x => x.champions);
        if (champs.length !== size || champs.some(x => !x || x === '?')) fail('Complete the picks on both sides before recording a result.');
        if (new Set(champs.map(key)).size !== size || champs.some(c => blocked.some(b => sameChampion(b, c)))) fail('The picks violate Fearless rules or contain duplicates.');
        picks[m.teamIds[i]] = champs;
      }
      m.games.push({ number: m.games.length + 1, winner: payload.winner, picks, recordedAt: new Date().toISOString() });
      m.draft = { blue: { picks: [], bans: [] }, red: { picks: [], bans: [] }, seconds: 30 };
      if (score(m, payload.winner) >= Math.ceil(m.bestOf / 2)) { m.winner = payload.winner; m.resolved = true; if (m.bracket) advance(t); }
      break;
    }
    case 'undoResult': {
      if (!m?.games.length) fail('No result to undo.');
      if (m.bracket && t.matches.some(x => x.bracket && x.round > m.round && x.games.length)) fail('The next round has started; undo is unavailable.');
      const game = m.games.pop(); m.winner = null; m.resolved = false;
      m.teamIds.forEach((tid, i) => { m.draft[i ? 'red' : 'blue'].picks = game.picks[tid]; });
      if (m.bracket) { for (const x of t.matches.filter(x => x.bracket && x.round > m.round)) { x.teamIds = [null, null]; x.winner = null; x.resolved = false; x.bye = false; } advance(t); } break;
    }
    case 'swap': if (!m || m.resolved) fail('Select an active series.'); m.teamIds.reverse(); [m.draft.blue, m.draft.red] = [m.draft.red, m.draft.blue]; break;
    case 'settings': {
      const p = payload;
      for (const key of ['topbar', 'scoreboard', 'objectives', 'runes', 'sponsor', 'draftAuto']) if (typeof p[key] === 'boolean') s.settings[key] = p[key];
      if (Object.hasOwn(p, 'sponsorLogo')) s.settings.sponsorLogo = logo(p.sponsorLogo);
      for (const key of ['blue', 'red']) if (/^#[0-9a-f]{6}$/i.test(p[key])) s.settings[key] = p[key];
      if (['live', 'demo'].includes(p.source)) s.settings.source = p.source;
      if (['ingame', 'draft', 'hidden'].includes(p.scene)) s.settings.scene = p.scene;
      if (['bluebottle','manual'].includes(p.draftProvider)) s.settings.draftProvider=p.draftProvider;
      for (const key of ['duelBlue', 'duelRed', 'cameraBlue', 'cameraRed']) if (Object.hasOwn(p, key)) {
        if (typeof p[key] !== 'string' || p[key].length > 160 || /[\x00-\x1f]/.test(p[key])) fail('Invalid duel focus.');
        s.settings[key] = p[key];
      }
      for (const [key, min, max] of [['scoreboardWidth', 800, 1450], ['scoreboardBottom', 0, 300], ['scale', .7, 1.2], ['sponsorWidth', 160, 480], ['sponsorHeight', 90, 400]]) if (Number.isFinite(Number(p[key]))) s.settings[key] = Math.max(min, Math.min(max, Number(p[key])));
      break;
    }
    default: fail('Unknown action.');
  }
  return s;
}
module.exports = { initialState, active, score, locks, apply, participantIds };
