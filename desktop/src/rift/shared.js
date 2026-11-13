export const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const value = x => Number.isFinite(x) ? Math.round(x) : '—';
export const gold = x => Number.isFinite(x) ? x >= 1000 ? `${(Math.round(x / 100) / 10).toFixed(1)}k` : String(Math.round(x)) : '—';
export const clock = x => Number.isFinite(x) ? `${Math.floor(Math.max(0, x) / 60)}:${String(Math.floor(Math.max(0, x) % 60)).padStart(2, '0')}` : '—:—';
export function active(state) { const tournament = state.tournaments.find(t => t.id === state.tournamentId); return { tournament, match: tournament?.matches.find(m => m.id === state.matchId) }; }
export const score = (m, id) => m?.games.filter(g => g.winner === id).length || 0;
export function participantIds(t) { return t?.participantIds || [...new Set((t?.matches || []).flatMap(m => m.teamIds).filter(Boolean))]; }
export function participantRoster(s, id) { const solo = s.players.find(p => p.id === id); return solo ? [solo] : s.players.filter(p => p.teamId === id); }
export function team(s, id) {
  const t = active(s).tournament, solo = s.players.find(p => p.id === id);
  if (solo) return { id, name: solo.name, tag: solo.name, logo: '', solo: true };
  if (t?.mode === '1v1' && id) {
    const roster = participantRoster(s, id), name = roster.length === 1 ? roster[0].name : 'PLAYER TBD';
    return { id, name, tag: name, logo: '', solo: true };
  }
  return s.teams.find(t => t.id === id) || { name: 'Awaiting participant', tag: 'TBD', logo: '' };
}
export function locks(t, m, id) { if (!m?.fearless || (t.mode === '1v1' && ![3, 5].includes(m.bestOf))) return []; return m.games.filter(g => t.mode !== '1v1' || g.winner === id).map(g => ({ game: g.number, champions: g.picks[id] || [] })); }
export function crest(t, cls = '') { return `<span class="crest ${cls}">${t.logo ? `<img src="${esc(t.logo)}" alt="${esc(t.name)}">` : esc((t.tag || t.name || '?').slice(0, 3))}</span>`; }
export function connect(onMessage, onConnection = () => {}) {
  let closed = false, ws, timer;
  function open() { ws = new WebSocket(window.__TAURI_INTERNALS__ ? 'ws://127.0.0.1:3000/studio-ws' : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/studio-ws`); ws.onopen = () => onConnection(true); ws.onmessage = e => { try { Promise.resolve(onMessage(JSON.parse(e.data))).catch(console.error); } catch (err) { console.error(err); } }; ws.onclose = () => { onConnection(false); if (!closed) timer = setTimeout(open, 1500); }; ws.onerror = () => ws.close(); }
  open(); return () => { closed = true; clearTimeout(timer); ws.close(); };
}
export async function catalog() {
  try {
    const data = await (await fetch('/assets/catalog.json')).json();
    try {
      const aliases = await (await fetch('/assets/champion-aliases.json')).json();
      for (const champion of Object.values(data.champions)) champion.nameRu = aliases.champions.find(c => c.id === champion.id.toLowerCase())?.nameRu;
    } catch { /* Artwork still works if an optional translation catalog is absent. */ }
    return data;
  } catch { return { champions: {}, items: {}, spells: {}, runes: {}, trees: [] }; }
}
export function champion(data, name) {
  const canon = x => String(x ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/^mega(?=gnar$)/, '');
  const n = canon(name); if (!n) return;
  return Object.values(data.champions).find(c => [c.name, c.id, c.nameRu, c.key].some(value => value != null && canon(value) === n));
}
export function portrait(data, name, cls = '') { const c = champion(data, name); return `<span class="portrait ${cls}" title="${esc(name || 'Not selected')}">${c ? `<img src="${c.icon}" alt="${esc(c.name)}">` : '<span>?</span>'}</span>`; }
