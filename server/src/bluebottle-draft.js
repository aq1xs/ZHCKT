import {matchBluebottle} from './bluebottle.js';
const key=v=>String(v||'').normalize('NFKC').trim().toLowerCase();
const phases=['BEGIN','BAN1','BAN2','PICK1','PICK2','END','WAIT'];
const error=message=>Object.assign(new Error(message),{status:422});
export function normalizeBluebottleDraft(state,catalog,receivedAt=Date.now()) {
  if(state?.isTestingEnvironment!==false||state.isConnected!==true||state.isActive!==true)return null;
  const phase=typeof state.timer?.phaseName==='number'?phases[state.timer.phaseName]:state.timer?.phaseName;
  const champion=c=>{
    if(!c)return null;
    const found=Object.values(catalog.champions).find(x=>key(x.id)===key(c.alias)||Number(x.key)===c.id);
    return found?.id||null;
  };
  const team=native=>{
    if(!native||!Array.isArray(native.slots)||native.slots.length>5||!Array.isArray(native.bans)||native.bans.length>5)throw error('Invalid BlueBottle draft roster.');
    const members=native.metaData?.members||[],timeline=native.timeline||[];
    const players=native.slots.map(slot=>{
      if(!slot||!Number.isInteger(slot.id))throw error('Invalid BlueBottle draft slot.');
      // Team metadata includes historical members. Only slot.player identifies the live participant.
      const matches=slot.player?members.filter(p=>key(p.puuid)===key(slot.player)):[],member=matches.length===1?matches[0]:null;
      const name=String(member?.alias||'').split('#')[0],riotId=member?.alias?.includes('#')?member.alias:member?.alias&&member?.tag?member.alias+'#'+member.tag:null;
      const pick=champion(slot.champion),locked=Boolean(pick&&(phase==='END'||timeline.some(e=>[1,'Pick'].includes(e.type)&&champion(e.champion)===pick)));
      return {cellId:slot.id,name,riotId,summoner:riotId||'',pick,champion:pick||'',locked,active:slot.isActive===true};
    });
    if(new Set(players.map(p=>p.cellId)).size!==players.length)throw error('Duplicate BlueBottle draft slot.');
    const pending=native.bans.findIndex(b=>b?.isActive===true);
    return {players,picks:players.map(p=>p.pick),bans:native.bans.map(b=>b?.isActive?null:champion(b?.champion)),bansKnown:true,
      banning:pending>=0,pendingBanIndex:pending,pendingBan:pending>=0?champion(native.bans[pending]?.champion):null};
  };
  const seconds=Number.isFinite(state.timer?.timeRemaining)?Math.max(0,state.timer.timeRemaining):null;
  return {blue:team(state.blueTeam),red:team(state.redTeam),phase:phases.includes(phase)?phase:'UNKNOWN',seconds,receivedAt};
}

export function createBluebottleDraftFeed(catalog,{url,onChange=()=>{}}={}) {
  let latest=null,raw=null,connected=false,packets=0,failure=null,socket,reconnect,stopped=false,session=0,wasActive=false,context=null,blockedSession=null;
  function receive(frame,now=Date.now()){
    if(frame?.type!=='champion-select-state-update'||frame.state?.isTestingEnvironment!==false)return false;
    try{const next=normalizeBluebottleDraft(frame.state,catalog,now);if(next&&!wasActive)session++;wasActive=Boolean(next);latest=next;raw=frame;packets++;failure=null;return true;}
    catch(e){latest=null;failure=e.message;return false;}
  }
  function view(state,now=Date.now()){
    const tournament=state.tournaments.find(t=>t.id===state.tournamentId),match=tournament?.matches.find(m=>m.id===state.matchId);
    const nextContext={series:tournament?.id+':'+match?.id,game:match?.games.length};
    if(context?.series===nextContext.series&&context.game!==nextContext.game)blockedSession=session;
    context=nextContext;
    const enabled=state.settings.source==='live'&&state.settings.draftProvider!=='manual';
    const stale=!connected||!latest||now-latest.receivedAt>5000||!!failure;
    let draft=stale?null:structuredClone(latest);
    if(draft){
      draft.seconds=latest.seconds===null?null:Math.max(0,Math.ceil(latest.seconds-(now-latest.receivedAt)/1000));
      for(const side of ['blue','red'])for(const p of draft[side].players){const profiles=p.riotId?state.players.filter(x=>key(x.riotId)===key(p.riotId)):[];p.displayName=profiles.length===1?profiles[0].name:p.name;}
    }
    const mapping=blockedSession===session?{ready:false,reason:'Waiting for a new champion-select session after the recorded game'}:draft&&match?matchBluebottle({teams:{blue:draft.blue,red:draft.red}},state,tournament,match):{ready:false,reason:'Waiting for an active BlueBottle draft'};
    return {source:'bluebottle',connected,packets,error:failure,stale,enabled,auto:enabled,mapping,myTeamSide:null,latest:draft,draft};
  }
  function start(){
    if(stopped||!url)return;
    const ws=socket=new WebSocket(url),deadline=setTimeout(()=>ws.close(),5000);
    ws.onopen=()=>{clearTimeout(deadline);connected=true;onChange();};
    ws.onmessage=({data})=>{if(typeof data!=='string'||data.length>2*1024*1024)return;let frame;try{frame=JSON.parse(data);}catch{return;}if(receive(frame))onChange();};
    ws.onclose=()=>{clearTimeout(deadline);connected=false;latest=raw=null;onChange();if(!stopped)reconnect=setTimeout(start,1500);};
    ws.onerror=()=>ws.close();
  }
  return {view,receive,start,raw:()=>raw,connect(){connected=true;},disconnect(){connected=false;latest=raw=null;},
    close(){stopped=true;clearTimeout(reconnect);socket?.close();},
    control(state,p){if(!['auto','manual','reset'].includes(p.mode))throw error('BlueBottle already supplies blue and red sides.');if(p.mode==='reset')latest=raw=null;},
    confirmed(state){const f=view(state),t=state.tournaments.find(t=>t.id===state.tournamentId),m=t?.matches.find(m=>m.id===state.matchId),size=t?.mode==='1v1'?1:5;
      if(!f.enabled||f.stale||!f.mapping.ready||f.mapping.teamIds.join()!==m.teamIds.join())throw error(f.mapping.reason||'No matching fresh BlueBottle draft.');
      for(const side of ['blue','red'])if(f.draft[side].players.length!==size||f.draft[side].players.some(p=>!p.locked||!p.pick))throw error('All player picks must be known and locked.');
      return {blue:f.draft.blue,red:f.draft.red,seconds:0};
    }};
}
