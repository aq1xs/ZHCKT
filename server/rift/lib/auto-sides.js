const key = value => String(value || '').normalize('NFKC').trim().toLowerCase();
const sideOf = value => [1, 100].includes(value) ? 'blue' : [2, 200].includes(value) ? 'red' : null;
// myTeam is relative to the observer. Only the explicit LCU team field is a map side.
function autoSides(session, state, match) {
  const fail = reason => ({ ready: false, reason, myTeamSide: null, teamIds: [null, null] });
  if (!session) return fail('Waiting for champion select');
  const groups = [session.myTeam, session.theirTeam];
  const sides = groups.map(g => {
    const values = g.players.map(p => sideOf(p.team));
    return values.length && values.every(v => v && v === values[0]) ? values[0] : null;
  });
  if (groups.some((g, i) => g.players.length && !sides[i])) return fail('Side unresolved: missing or conflicting team field');
  if (!groups[0].players.length && sides[1]) sides[0] = sides[1] === 'blue' ? 'red' : 'blue';
  if (!groups[1].players.length && sides[0]) sides[1] = sides[0] === 'blue' ? 'red' : 'blue';
  if (!sides[0] || sides[0] === sides[1]) return fail('Roster sides conflict');
  const teamIds = [null, null];
  const duel = state.tournaments.find(t => t.id === state.tournamentId)?.mode === '1v1';
  for (const [index, group] of groups.entries()) {
    const matches = new Set();
    for (const player of group.players) {
      if (!player.riotId?.includes('#')) continue;
      for (const registered of state.players) if (key(registered.riotId) === key(player.riotId)) {
        // New duels identify a player directly; existing team-backed series retain their IDs.
        const id = duel ? match?.teamIds.includes(registered.id) ? registered.id : match?.teamIds.includes(registered.teamId) ? registered.teamId : registered.id : registered.teamId;
        if (id) matches.add(id);
      }
    }
    if (matches.size > 1) return { ...fail('Roster conflict: players belong to different participants'), myTeamSide: sides[0] };
    const id = [...matches][0];
    if (id && !match?.teamIds.includes(id)) return { ...fail('Roster belongs to another series'), myTeamSide: sides[0] };
    teamIds[sides[index] === 'blue' ? 0 : 1] = id || null;
  }
  if (teamIds[0] && teamIds[0] === teamIds[1]) return { ...fail('The same participant was identified on both sides'), myTeamSide: sides[0] };
  const ready = teamIds.every(Boolean);
  return { ready, reason: ready ? 'Sides and participants matched by client data and Riot IDs' : 'Participant unresolved: register the series players with full Riot IDs', myTeamSide: sides[0], teamIds };
}
module.exports = { autoSides };
