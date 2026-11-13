// Gameplay presentation contract for BlueBottle 1.14. No Companion buff/event
// inference, invented spawn schedules, or roster-size layout decisions here.
const finite=Number.isFinite;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const key=v=>String(v||'').toLowerCase();
export function hudSnapshot(snapshot, connected, now=Date.now()) {
  const g=snapshot?.game;
  if(snapshot?.source!=='bluebottle'||!connected||g?.state!=='running'||!finite(g.utcTime)||!finite(g.time))return snapshot;
  const elapsed=clamp((now-g.utcTime)/1000,0,2), speed=finite(g.playbackSpeed)?g.playbackSpeed:1;
  return {...snapshot,game:{...g,time:g.time+elapsed*speed}};
}
export function cooldown(value,time) {
  return finite(value?.readyAt)&&finite(time)?Math.max(0,Math.ceil(value.readyAt-time)):null;
}
export function respawnSeconds(player,time) {
  return finite(player?.respawnAt)&&finite(time)?Math.max(0,Math.ceil(player.respawnAt-time)):player?.respawnIn??null;
}
export function spellState(spell,time) {
  const remaining=cooldown(spell,time),active=spell?.isToggled===true;
  const state=spell?.level===0?'unlearned':remaining===null?'unknown':remaining>0?'cooldown':'ready';
  return {state,remaining,active,progress:remaining>0&&spell?.maxCooldown>0?clamp(remaining/spell.maxCooldown,0,1):0};
}
const indexes=new WeakMap();
function spellIndex(variants){
  if(!variants)return new Map();if(indexes.has(variants))return indexes.get(variants);
  const result=new Map();
  for(const spells of Object.values(variants.champions||{}))for(const [name,asset]of Object.entries(spells)){
    const old=result.get(key(name));result.set(key(name),old===undefined||old?.icon===asset.icon?asset:null);
  }
  indexes.set(variants,result);return result;
}
export function abilityIcon(abilities,variants,championId,slot,spell) {
  const base=abilities?.champions?.[championId]?.[slot],script=key(spell?.scriptName);
  const cancel=championId==='Rammus'&&slot==='W'&&script==='defensiveballcurlcancel'?base:null;
  const exact=variants?.champions?.[championId]?.[script]||spellIndex(variants).get(script)||cancel|| (script&&key(base?.id)===script?base:null);
  // Native content hash wins, including forms and icons shared by several scripts.
  const icon=spell?.icon||exact?.icon||(spell?.source!=='bluebottle'&&!script?base?.icon:null);
  if(!icon)return null;
  return {...exact,id:exact?.id||spell?.scriptName,name:spell?.displayName||exact?.name||spell?.scriptName||slot,icon,
    maxCharges:script&&key(base?.id)===script?base?.maxCharges:null};
}
export function abilityUses(spell,asset) {
  const capacity=Number.isInteger(asset?.maxCharges)&&asset.maxCharges>0?asset.maxCharges:null;
  const charges=spell?.level!==0&&capacity!==null&&Number.isInteger(spell?.charges)&&spell.charges>=0&&spell.charges<=capacity?spell.charges:null;
  return {charges,capacity,stage:null};
}
export function summonerAsset(catalog,spell) {
  if(!spell)return null;const id=spell.scriptName||spell.name;
  const asset=catalog.spells?.[id];
  if(spell.icon)return {...asset,name:spell.displayName||asset?.name||id,icon:spell.icon};
  if(asset)return asset;
  if(id==='SummonerFlashPerksHextechFlashtraptionV2'&&catalog.runes?.[8306])return {...catalog.runes[8306],name:'Hexflash'};
  if(['S12_SummonerTeleportUpgrade','SummonerTeleportUpgrade'].includes(id))return catalog.items?.[1220]||null;
  return null;
}
export function resourceKind(resource) {
  const type=key(resource?.type),known=['mana','energy','fury','rage','heat','flow','shield','ferocity','bloodwell','none','ammo','moonlight','other','grit','courage','crimsonrush'];
  return {type:known.includes(type)?type:'unknown',source:known.includes(type)?'telemetry':'unknown'};
}
export function experienceProgress(p){
  const x=p?.experience;if(!finite(x?.current)||!finite(x.previousLevel)||!finite(x.nextLevel)||x.nextLevel<=x.previousLevel)return null;
  return clamp((x.current-x.previousLevel)/(x.nextLevel-x.previousLevel),0,1);
}
export function inventorySlots(items=[]) {
  const all=Array.isArray(items)?items:[],slot=n=>{const matches=all.filter(i=>i?.slot===n);return matches.length===1?matches[0]:null;};
  // Native slot 7 is Recall / Enhanced Recall, not a seventh inventory item.
  return {regular:Array.from({length:6},(_,i)=>slot(i)),trinket:slot(6),recall:slot(7)};
}
export function itemCounter(item){
  if(item?.stacks>0&&item.stacks<1000)return {value:Math.floor(item.stacks),kind:'stacks'};
  if(item?.charges>1&&item.charges<20000)return {value:Math.floor(item.charges),kind:'charges'};
  if(item?.count>1&&item.count<20000)return {value:Math.floor(item.count),kind:'count'};
  return null;
}
export function roleQuest(quest){
  const role=({top:'TOP',jungle:'JGL',mid:'MID',bot:'BOT',support:'SUP'})[quest?.role]||null;
  const progress=finite(quest?.progress)?clamp(quest.progress,0,1):null;
  return {role,state:quest?.complete===true?'complete':quest?.complete===false?'pending':'unknown',progress,
    label:quest?.complete===true?'✓':progress!==null?`${Math.floor(progress*100)}%`:'—'};
}
export function questAsset(catalog,quest){return catalog.items?.[quest?.rewardSlot?.itemId]||null;}
export function keystoneRune(catalog,runes=[]){
  const ids=new Set((Array.isArray(runes)?runes:[]).map(r=>typeof r==='number'?r:r?.id));
  const rune=(catalog.trees||[]).flatMap(t=>t.slots?.[0]?.runes||[]).find(r=>ids.has(r.id));
  return rune?{id:rune.id,...catalog.runes[rune.id]}:null;
}
export function goldAdvantage(blue,red){
  const b=blue?.scoreline?.totalGold,r=red?.scoreline?.totalGold;
  return finite(b)&&finite(r)?{amount:Math.abs(b-r),side:b>r?'blue':r>b?'red':null}:{amount:null,side:null};
}
export function visionScore(p){const n=p?.scoreline?.visionScore;return finite(n)&&n>=0?Math.round(n):null;}
export function grubCount(snapshot,side){const n=snapshot?.teams?.[side]?.voidgrubs;return Number.isInteger(n)&&n>=0?n:null;}
const elements={ocean:'Ocean',cloud:'Cloud',mountain:'Mountain',infernal:'Infernal',hextech:'Hextech',chemtech:'Chemtech',elder:'Elder'};
export function objectiveTimer(snapshot,kind){
  const obj=snapshot?.objectives?.[kind],time=snapshot?.game?.time,element=elements[key(obj?.type)];
  const icon=kind==='dragon'?element||'dragon':({baron:'baron',herald:'herald',grubs:'grubs'})[obj?.occupant];
  const remaining=finite(obj?.nextSpawnAt)&&finite(time)?Math.max(0,obj.nextSpawnAt-time):null;
  const visible=Boolean(obj&&obj.reported!==false&&icon&&(obj.occupant||snapshot.source!=='bluebottle'));
  return {visible,icon,label:kind==='dragon'?(element?`${element} dragon`:'Dragon'):({baron:'Baron',herald:'Herald',grubs:'Void Grubs'})[obj?.occupant]||'Baron pit',
    remaining,state:remaining===null?'unknown':remaining>.5?'countdown':'elapsed',alive:null,available:null};
}
export function dragonHistory(snapshot,side,source='live'){
  const taken=snapshot?.objectives?.dragon?.taken?.[side];
  return {types:(taken?.types||[]).map(t=>elements[key(t)]).filter(Boolean),confirmed:source==='demo'||taken?.complete===true,
    reported:taken?.reported!==false,reason:source==='demo'?'DEMO':taken?.replaying?'Observed history at this replay time; unobserved earlier kills are unknown':'Dragon kills observed by BlueBottle; earlier kills may be missing'};
}
export function powerPlays(snapshot,side){
  const time=snapshot?.game?.time;
  return Object.entries(snapshot?.teams?.[side]?.powerPlays||{}).filter(([,p])=>p&&finite(time)&&finite(p.startTime)&&finite(p.endTime)&&p.endTime>p.startTime&&p.startTime<=time&&time<p.endTime)
    .map(([kind,p])=>({...p,kind,label:kind==='dragon'?'Elder power play':'Baron power play',remaining:Math.max(0,p.endTime-time),progress:clamp((p.endTime-time)/(p.endTime-p.startTime),0,1)}));
}
export function inhibitorTimers(snapshot){
  const time=snapshot?.game?.time;if(!finite(time))return [];
  return (snapshot?.objectives?.inhibitors||[]).flatMap(team=>Object.entries(team.inhibitors||{}).filter(([,x])=>x?.reported!==false&&finite(x?.nextSpawnAt)&&x.nextSpawnAt>time&&finite(x?.lastKillAt)&&x.lastKillAt<=time).map(([lane,x])=>({side:team.side===1?'blue':team.side===2?'red':null,lane,remaining:x.nextSpawnAt-time}))).filter(x=>x.side);
}
