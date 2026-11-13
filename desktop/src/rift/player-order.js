const key = v => String(v || '').normalize('NFKC').trim().toLowerCase();
export function registeredPlayer(roster, player, teamId) {
  const identity = key(player?.riotId || player?.summoner || (player?.gameName && player?.tagLine ? `${player.gameName}#${player.tagLine}` : player?.name));
  if (!identity) return null;
  const solo = roster.find(p => p.id === teamId);
  const candidates = (solo ? [solo] : roster.filter(p => p.teamId === teamId)).filter(p => key(p.riotId) && (identity.includes('#') ? key(p.riotId) === identity : key(p.riotId).split('#')[0] === identity));
  return candidates.length === 1 ? candidates[0] : null;
}
export function normalizeRole(value) {
  const v = String(value || '').toUpperCase();
  return ({ TOP: 'TOP', JUNGLE: 'JUNGLE', JGL: 'JUNGLE', MIDDLE: 'MID', MID: 'MID', BOTTOM: 'ADC', BOT: 'ADC', ADC: 'ADC', UTILITY: 'SUPPORT', SUPPORT: 'SUPPORT', SUP: 'SUPPORT' })[v] || null;
}
export function currentRole(p) { return [p?.assignedPosition, p?.position, p?.role, p?.quest?.role].map(normalizeRole).find(Boolean) || null; }
export function orderPlayers(players, roster = [], teamId) {
  const roles = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'];
  const entries = players.map(p => ({ player: p, live: currentRole(p), fallback: normalizeRole(registeredPlayer(roster, p, teamId)?.role) }));
  // Place unique current roles first; a saved profile cannot take their slot.
  if (players.length === 5) {
    const slots = Array(5).fill(null), placed = new Set();
    for (const source of ['live', 'fallback']) for (const role of roles) {
      const index = roles.indexOf(role);
      const candidates = entries.filter(e => !placed.has(e) && (source === 'live' || !e.live) && e[source] === role);
      if (!slots[index] && candidates.length === 1) { slots[index] = candidates[0].player; placed.add(candidates[0]); }
    }
    const rest = entries.filter(e => !placed.has(e));
    return slots.map(p => p || rest.shift().player);
  }
  return [...entries].sort((a, b) => (roles.indexOf(a.live || a.fallback) + 1 || 6) - (roles.indexOf(b.live || b.fallback) + 1 || 6)).map(e => e.player);
}
