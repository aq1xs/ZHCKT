import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {bluebottleSnapshot} from '../src/bluebottle.js';
import {createBluebottleHistory} from '../src/bluebottle-history.js';
import * as hud from '../../desktop/src/rift/bluebottle-hud.js';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url)));
const raw=read('./fixtures/bluebottle-1.14.json');
const catalog=read('../../desktop/public/assets/catalog.json');
catalog.bluebottle=read('../../desktop/public/assets/bluebottle-index.json');
Object.assign(catalog.spells,read('../../desktop/public/assets/summoner-variants.json').spells);
const abilities=read('../../desktop/public/assets/abilities.json'),variants=read('../../desktop/public/assets/spell-variants.json');

test('All 60 native abilities resolve exact local icons; native hashes take priority over a guessed champion kit',()=>{
  const snapshot=bluebottleSnapshot(raw,catalog);
  let icons=0;
  for(const side of ['blue','red'])for(const p of snapshot.teams[side].players)for(const s of p.spells){
    const asset=['D','F'].includes(s.slot)?hud.summonerAsset(catalog,s):hud.abilityIcon(abilities,variants,p.champion,s.slot,s);
    assert.ok(asset?.icon,`${p.champion}/${s.slot}/${s.scriptName}`);assert.ok(readFileSync(new URL('../../desktop/public'+asset.icon,import.meta.url)).length>32);icons++;
  }
  assert.equal(icons,60);
  assert.equal(hud.abilityIcon(abilities,variants,'Yasuo','Q',{source:'bluebottle',scriptName:'UnknownForm'}),null);
  assert.equal(hud.abilityIcon(abilities,variants,'Yasuo','Q',{source:'bluebottle',scriptName:'UnknownForm',icon:'/assets/exact.png'}).icon,'/assets/exact.png');
  assert.equal(hud.abilityIcon(abilities,variants,'Rammus','W',{source:'bluebottle',scriptName:'DefensiveBallCurlCancel'}).icon,abilities.champions.Rammus.W.icon);
  assert.equal(hud.summonerAsset(catalog,{scriptName:'SummonerFlashPerksHextechFlashtraptionV2'}).icon,catalog.runes[8306].icon);
});

test('Captured live replay cannot show future kills/timers or count a replayed dragon twice',()=>{
  const trace=read('./fixtures/bluebottle-objective-trace.json'),history=createBluebottleHistory();
  let last;
  for(const point of trace){
    const frame=structuredClone(raw),s=frame.snapshot.state;s.gameTime=point.gameTime;s.gameStatus=point.paused?3:2;frame.paused=point.paused;
    s.dragonPitTimer=point.dragon;s.baronPitTimer=point.baron;s.inhibitors=point.inhibitors;
    s.scoreboard.teams.forEach((t,i)=>Object.assign(t,point.teams[i]));
    last=history.apply(bluebottleSnapshot(frame,catalog),frame);
    if(point.gameTime===920.1579){
      assert.deepEqual(last.objectives.dragon.taken.blue.types,[]);assert.deepEqual(last.objectives.dragon.taken.red.types,[]);
      assert.equal(last.objectives.dragon.nextSpawnAt,null);assert.equal(hud.objectiveTimer(last,'dragon').visible,false);
      assert.deepEqual(hud.powerPlays(last,'blue'),[]);assert.deepEqual(hud.powerPlays(last,'red'),[]);
    }
  }
  assert.ok(last.capabilities.dragonHistoryReplaying);
  assert.deepEqual(last.objectives.dragon.taken.blue.types,['Hextech']);
  assert.deepEqual(last.objectives.dragon.taken.red.types,[]);
  assert.equal(last.objectives.dragon.nextSpawnAt,1312.5206);
});

test('BlueBottle clock follows speed, freezes on pause/disconnect, bounds extrapolation and respects replay rewinds',()=>{
  const frame={source:'bluebottle',game:{time:100,utcTime:10000,state:'running',playbackSpeed:2}};
  assert.equal(hud.hudSnapshot(frame,true,10500).game.time,101);
  assert.equal(hud.hudSnapshot(frame,true,9999).game.time,100);
  assert.equal(hud.hudSnapshot(frame,true,90000).game.time,104);
  assert.equal(hud.hudSnapshot(frame,false,12000),frame);
  const paused={...frame,game:{...frame.game,state:'paused'}};assert.equal(hud.hudSnapshot(paused,true,15000),paused);
  const rewind={...frame,game:{...frame.game,time:50,utcTime:12000}};assert.equal(hud.hudSnapshot(rewind,true,12000).game.time,50);
});

test('Replayed dragon baseline resumes future events once and resets for a different roster',()=>{
  const history=createBluebottleHistory();
  function sample(time,dragons,identity){
    const frame=structuredClone(raw);frame.snapshot.state.gameTime=time;
    frame.snapshot.state.scoreboard.teams[0].dragons=dragons;
    if(identity)frame.snapshot.state.tabs.Order.players[0].id=identity;
    return history.apply(bluebottleSnapshot(frame,catalog),frame);
  }
  sample(100,['hextech']);sample(200,['hextech','chemtech']);
  assert.deepEqual(sample(150,['hextech','chemtech']).objectives.dragon.taken.blue.types,['Hextech']);
  assert.deepEqual(sample(199,['hextech','chemtech','chemtech']).objectives.dragon.taken.blue.types,['Hextech']);
  assert.deepEqual(sample(201,['hextech','chemtech','chemtech']).objectives.dragon.taken.blue.types,['Hextech','Chemtech']);
  assert.deepEqual(sample(220,['hextech','chemtech','chemtech','ocean']).objectives.dragon.taken.blue.types,['Hextech','Chemtech','Ocean']);
  assert.deepEqual(sample(10,[],'new-match-player').objectives.dragon.taken.blue.types,[]);
});

test('Pit spawn times are absolute; elapsed timers and zero/null never assert a live monster',()=>{
  const snap=bluebottleSnapshot(raw,catalog);snap.game.time=1000;
  snap.objectives.dragon={reported:true,occupant:'dragon',type:'Chemtech',nextSpawnAt:1312.5206};
  assert.ok(Math.abs(hud.objectiveTimer(snap,'dragon').remaining-312.5206)<1e-6);
  assert.equal(hud.objectiveTimer(snap,'dragon').state,'countdown');
  snap.game.time=1312.6;assert.equal(hud.objectiveTimer(snap,'dragon').state,'elapsed');
  assert.equal(hud.objectiveTimer(snap,'dragon').alive,null);assert.equal(hud.objectiveTimer(snap,'dragon').available,null);
  for(const occupant of ['grubs','herald','baron']){snap.objectives.baron={reported:true,occupant,nextSpawnAt:0};assert.equal(hud.objectiveTimer(snap,'baron').icon,occupant);assert.equal(hud.objectiveTimer(snap,'baron').state,'elapsed');}
  snap.objectives.dragon.nextSpawnAt=null;assert.equal(hud.objectiveTimer(snap,'dragon').state,'unknown');
  snap.objectives.dragon=null;assert.equal(hud.objectiveTimer(snap,'dragon').visible,false);
});

test('Native dragon histories are authoritative observations, without Companion buff guesses or fabricated totals',()=>{
  const snap=bluebottleSnapshot(raw,catalog);snap.objectives.dragon.taken.blue.types=['Hextech','Chemtech'];
  snap.teams.blue.players[0].buffs=[{name:'dragonbuffwater',stacks:9,startTime:300,endTime:-1}];
  const history=hud.dragonHistory(snap,'blue');assert.deepEqual(history.types,['Hextech','Chemtech']);assert.equal(history.confirmed,false);
  assert.equal(hud.grubCount(snap,'blue'),snap.teams.blue.voidgrubs);
});

test('Power plays use their own end time and signed gold; inhibitor timers do not borrow monster timing',()=>{
  const snap={game:{time:1200},teams:{blue:{powerPlays:{baron:{startTime:1100,endTime:1280,gold:-350,kills:1,deaths:2},dragon:{startTime:1201,endTime:1300}}}},objectives:{inhibitors:[{side:1,inhibitors:{L1:{reported:true,lastKillAt:1000,nextSpawnAt:1300}}},{side:2,inhibitors:{L0:{reported:true,lastKillAt:null,nextSpawnAt:1300}}}]}};
  assert.deepEqual(hud.powerPlays(snap,'blue').map(p=>[p.kind,p.remaining,p.gold]),[['baron',80,-350]]);
  assert.deepEqual(hud.inhibitorTimers(snap),[{side:'blue',lane:'L1',remaining:100}]);
  snap.game.time=1280;assert.deepEqual(hud.powerPlays(snap,'blue').map(p=>p.kind),['dragon']);
  snap.game.time=1300;assert.deepEqual(hud.powerPlays(snap,'blue'),[]);assert.deepEqual(hud.inhibitorTimers(snap),[]);
});

test('Inventory slots, counters, quest progress, resources, XP and ability toggles retain native meanings',()=>{
  const all=[{slot:0,id:3340},{slot:6,id:1234},{slot:7,id:2138}];
  assert.equal(hud.inventorySlots(all).regular[0].id,3340);assert.equal(hud.inventorySlots(all).trinket.id,1234);assert.equal(hud.inventorySlots(all).recall.id,2138);
  assert.deepEqual(hud.itemCounter({stacks:20,charges:3,count:2}),{value:20,kind:'stacks'});
  assert.deepEqual(hud.itemCounter({stacks:0,charges:3,count:2}),{value:3,kind:'charges'});
  assert.equal(hud.itemCounter({stacks:0,charges:1,count:1}),null);
  assert.equal(hud.resourceKind({type:'unknown'},{resource:'mana'}).type,'unknown');
  assert.equal(hud.experienceProgress({experience:{previousLevel:100,current:125,nextLevel:200}}),.25);
  assert.equal(hud.experienceProgress({experience:{previousLevel:100,current:125,nextLevel:100}}),null);
  assert.equal(hud.cooldown({readyAt:0},100),0);assert.equal(hud.cooldown({readyAt:null},100),null);
  assert.equal(hud.spellState({readyAt:150,level:0},100).state,'unlearned');
  assert.equal(hud.spellState({readyAt:0,level:1,isToggled:true},100).active,true);
  assert.equal(hud.respawnSeconds({respawnAt:140,respawnIn:55},130),10);
});
