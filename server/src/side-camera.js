const key=v=>String(v||'').normalize('NFKC').trim().toLowerCase();
export function cameraPlayer(state, snapshot, status, draftFeed, side) {
  const profiles=state.players||[],t=state.tournaments.find(t=>t.id===state.tournamentId),m=t?.matches.find(m=>m.id===state.matchId);
  const i=side==='blue'?0:1, participant=m?.teamIds[i];
  let candidates=profiles.filter(p=>p.id===participant||p.teamId===participant);
  let live;
  if(state.settings.scene==='draft'&&draftFeed?.enabled&&draftFeed?.draft) live=draftFeed.stale?[]:draftFeed.draft[side]?.players||[];
  else if(state.settings.source==='live'&&status?.bluebottle?.unbound&&snapshot) {
    live=snapshot.teams[side]?.players||[];
  }
  if(t?.mode==='1v1'&&live?.length>1){const selected=state.settings[side==='blue'?'duelBlue':'duelRed'];live=live.filter(p=>key(p.riotId||p.summoner)===key(selected));}
  if(live) candidates=live.flatMap(p=>{const identity=key(p.riotId||p.summoner);const matches=identity.includes('#')?profiles.filter(x=>key(x.riotId)===identity):[];return matches.length===1?matches:[];});
  const chosen=state.settings[side==='blue'?'cameraBlue':'cameraRed'];
  return candidates.length===1?candidates[0]:chosen?candidates.find(p=>p.id===chosen)||null:null;
}

// Camera URLs are local broadcast data. Never put them in the public HUD feed.
export async function localCameraAccess(request,reply) {
  const remote=request.raw.socket.remoteAddress;
  const host=String(request.headers.host||'');
  const local=/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(host);
  const origin=request.headers.origin;
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(remote)||!local||
    request.headers['sec-fetch-site']==='cross-site'||origin&&!['http://'+host,'https://'+host].includes(origin)) {
    return reply.code(403).send({message:'Camera sources are available only on this computer.'});
  }
  reply.header('Cache-Control','no-store');
}
