// A display-only view. Never save these participants or series to the studio database.
export function livePresentation(configured, snapshot, status, scene, draftFeed = {}) {
  const draft=scene==='draft'&&draftFeed.source==='bluebottle'&&draftFeed.enabled&&!draftFeed.mapping?.ready;
  if (!configured || !draft && (scene !== 'ingame' || status.source !== 'live' || !status.bluebottle?.unbound || snapshot?.source !== 'bluebottle')) return configured;
  // The operator selects the layout. A live roster must never overwrite it.
  const selected = configured.tournaments.find(t=>t.id===configured.tournamentId)?.mode;
  const mode = ['1v1','5v5'].includes(selected) ? selected : ['blue','red'].every(side=>snapshot?.teams?.[side]?.players?.length===1) ? '1v1' : '5v5';
  const teams = [{id:'live-blue',name:'Blue side',tag:'BLUE',logo:''},{id:'live-red',name:'Red side',tag:'RED',logo:''}];
  const match={id:'live-game',teamIds:teams.map(t=>t.id),games:[],fearless:false,telemetryOnly:true,draft:{blue:{picks:[],bans:[]},red:{picks:[],bans:[]}}};
  const tournament={id:'live-view',name:draft?'Current draft':'Current game',mode,fearless:false,matches:[match],participantIds:match.teamIds};
  return {...configured,teams,players:[],tournaments:[tournament],tournamentId:tournament.id,matchId:match.id};
}

export function livePlayerKey(player) {
  return player?.summoner || (player?.name && player?.champion ? `anonymous:${player.name}:${player.champion}` : '');
}

export function hudPlayerName(player, profileName) {
  return profileName?.trim() || player?.displayName?.trim() || (player?.name || player?.summoner || '').split('#')[0].trim() || 'Waiting';
}

// A team game has no implicit duel opponent. Focus is display-only and cannot
// make the server's tournament/result identity check pass.
export function duelPlayer(snapshot, side, settings = {}) {
  const players = snapshot?.teams?.[side]?.players || [];
  if (players.length === 1) return players[0];
  const selected = settings[side === 'blue' ? 'duelBlue' : 'duelRed'];
  const matches = selected ? players.filter(p=>livePlayerKey(p)===selected) : [];
  return matches.length === 1 ? matches[0] : null;
}
