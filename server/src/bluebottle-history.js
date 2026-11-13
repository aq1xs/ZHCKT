// BlueBottle 1.14's observed dragon list can survive a replay rewind and append
// the same kill again. Keep time-indexed observations for this live connection.
// This is transient telemetry, never tournament state or a claimed complete count.
export function createBluebottleHistory() {
  let roster='',highWater=-1,lastNative=null,observed={blue:[],red:[]},history=[],objectiveHistory=[],replaying=false;
  const copy=value=>structuredClone(value);
  function reset(){roster='';highWater=-1;lastNative=null;observed={blue:[],red:[]};history=[];objectiveHistory=[];replaying=false;}
  function apply(snapshot,raw) {
    if(!snapshot){if(raw?.connected===false||!raw?.snapshot)reset();return snapshot;}
    const identity=['Order','Chaos'].map(side=>(raw.snapshot.state.tabs?.[side]?.players||[]).map(p=>p.id||`${p.playerName}#${p.playerHashtag||''}`).sort().join('|')).join('/');
    if(roster&&identity!==roster)reset();roster=identity;
    const time=snapshot.game.time, native=Object.fromEntries(['blue','red'].map(side=>[side,[...(snapshot.objectives.dragon.taken[side].types||[])]]));
    if(lastNative===null){observed=copy(native);history.push({time,observed:copy(observed)});}
    else if(time<highWater-.5){
      replaying=true;
      const past=history.findLast(h=>h.time<=time);
      observed=past?copy(past.observed):{blue:[],red:[]};
    }else if(replaying){
      // The source may now contain duplicates. Its current list is a baseline,
      // not new kills. Resume deltas only after reaching previously observed time.
      observed=copy(history.at(-1)?.observed||{blue:[],red:[]});replaying=false;
    }else{
      for(const side of ['blue','red']){
        const before=lastNative[side],next=native[side];
        if(next.length>=before.length&&before.every((type,i)=>type===next[i]))observed[side].push(...next.slice(before.length));
        else if(next.join()!==before.join())observed[side]=[]; // Source reset/ambiguous replacement: do not invent history.
      }
      if(JSON.stringify(observed)!==JSON.stringify(history.at(-1)?.observed))history.push({time,observed:copy(observed)});
    }
    if(replaying){
      const past=objectiveHistory.findLast(h=>h.time<=time);
      if(past){
        const taken=snapshot.objectives.dragon.taken;
        snapshot.objectives=copy(past.objectives);snapshot.objectives.dragon.taken=taken;
        for(const side of ['blue','red'])snapshot.teams[side].powerPlays=copy(past.powerPlays[side]);
      }else{
        for(const kind of ['dragon','baron'])Object.assign(snapshot.objectives[kind],{reported:false,nextSpawnAt:null,lastKillAt:null,timerState:'unknown'});
        snapshot.objectives.inhibitors=[];
        for(const side of ['blue','red'])snapshot.teams[side].powerPlays={baron:null,dragon:null};
      }
      snapshot.capabilities.objectiveHistoryAvailable=Boolean(past);
    }else{
      const objectives=copy(snapshot.objectives);delete objectives.dragon.taken;
      const powerPlays=Object.fromEntries(['blue','red'].map(side=>[side,copy(snapshot.teams[side].powerPlays)]));
      const signature=JSON.stringify([objectives,powerPlays]);
      if(signature!==objectiveHistory.at(-1)?.signature)objectiveHistory.push({time,objectives,powerPlays,signature});
      if(objectiveHistory.length>4096)objectiveHistory.shift();
      snapshot.capabilities.objectiveHistoryAvailable=true;
    }
    highWater=Math.max(highWater,time);lastNative=native;
    for(const kind of ['dragon','baron']){
      const objective=snapshot.objectives[kind];
      objective.timerState=Number.isFinite(objective.nextSpawnAt)?(objective.nextSpawnAt-time>.5?'countdown':'elapsed'):'unknown';
    }
    for(const side of ['blue','red'])Object.assign(snapshot.objectives.dragon.taken[side],{types:[...observed[side]],observedCount:observed[side].length,complete:false,replaying});
    snapshot.capabilities.dragonHistoryReplaying=replaying;
    return snapshot;
  }
  return {apply,reset};
}
