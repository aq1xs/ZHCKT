// Synthetic protocol fixture, NOT a recording from a real lobby.
function event(locked = false, duel = false) {
  const blue = duel ? [164] : [164, 154, 157, 221, 201], red = duel ? [516] : [516, 254, 777, 67, 89];
  return { module: 'lcu-champ-select', eventType: 'Update', timestamp: '2026-09-27T00:00:00Z', data: {
    myTeam: blue.map((id, i) => ({ cellId: i, championId: locked ? id : 0, championPickIntent: id, summonerName: `Test Blue ${i + 1}` })),
    theirTeam: red.map((id, i) => ({ cellId: i + 5, championId: locked ? id : 0, championPickIntent: id, summonerName: `Test Red ${i + 1}` })),
    actions: [[...blue.map((id, i) => ({ id: i, actorCellId: i, championId: id, type: 'pick', completed: locked, isInProgress: !locked && i === 0, isAllyAction: true })), ...red.map((id, i) => ({ id: i + 5, actorCellId: i + 5, championId: id, type: 'pick', completed: locked, isInProgress: false, isAllyAction: false }))]],
    bans: { myTeamBans: [103], theirTeamBans: [84] },
    timer: { phase: locked ? 'FINALIZATION' : 'BAN_PICK', adjustedTimeLeftInPhase: locked ? 10000 : 30000 }
  } };
}
module.exports = { event };
