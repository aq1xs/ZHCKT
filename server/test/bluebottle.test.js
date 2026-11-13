import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { bluebottleSnapshot, bluebottleNames, matchBluebottle, createBluebottleClient } from '../src/bluebottle.js';
import { livePresentation, duelPlayer, livePlayerKey, hudPlayerName } from '../../desktop/src/rift/live-presentation.js';
import domain from '../rift/lib/domain.js';
const player = name => ({ playerName: name, playerHashtag: 'TEST', championAssets: { alias: 'Ahri' }, health: { current: 450, max: 900 }, resource: { type: 1, current: 80, max: 200 }, abilities: [{ level: 3, readyAt: 105, totalCooldown: 10 }], creepScore: 90 });
const packet = () => ({ connected: true, stale: false, paused: false, receivedAt: new Date().toISOString(), snapshot: { schema: 'rift-bluebottle-relay@1', state: { isTestingEnvironment: false, gameTime: 100, tabs: { Order: { players: [player('One')] }, Chaos: { players: [player('Two')] } }, scoreboard: { teams: [{ kills: 0, towers: 0 }, { kills: 0, towers: 0 }] }, dragonPitTimer: { type: 'DRAGON_CLASSIC', timeAlive: 300 } } } });
test('BlueBottle preserves unknowns, game-time cooldowns and exact Riot ID mapping', () => {
  const raw = packet(), snap = bluebottleSnapshot(raw), p = snap.teams.blue.players[0];
  assert.equal(p.summoner, 'One#TEST'); assert.equal(p.champion, 'Ahri'); assert.equal(p.vitals.resource.type, 'energy');
  assert.equal(p.scoreline.cs, 90); assert.equal(p.scoreline.deaths, null); assert.equal(p.spells[0].readyAt, 105); assert.equal(snap.objectives.dragon.nextSpawnAt, 300);
  raw.snapshot.state.tabs.Order.players[0].resource.type = 255; assert.equal(bluebottleSnapshot(raw).teams.blue.players[0].vitals.resource.type, 'unknown');
  const state = { players: [{ id: 'a', riotId: 'Two#TEST' }, { id: 'b', riotId: 'One#TEST' }] }, match = { teamIds: ['a', 'b'] };
  assert.deepEqual(matchBluebottle(snap, state, { mode: '1v1' }, match).teamIds, ['b', 'a']);
  state.players[0].riotId = 'Two#OTHER'; assert.equal(matchBluebottle(snap, state, { mode: '1v1' }, match).ready, false);
  raw.stale = true; assert.equal(bluebottleSnapshot(raw), null); raw.stale = false; raw.paused = true; assert.equal(bluebottleSnapshot(raw).game.time, 100);
  raw.snapshot.state.isTestingEnvironment = true; assert.equal(bluebottleSnapshot(raw), null); assert.throws(() => createBluebottleClient('http://example.com:58871'));
});
test('Bridge displays unmatched telemetry without binding a series; pause, stale data and frame auth remain protected', async t => {
  let raw = packet();
  const relay = createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(raw)); });
  await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve));
  const seed=domain.initialState();seed.players=[{id:'known-outside-series',name:'Nickname One',riotId:'One#TEST',teamId:'unrelated'}];
  const app = await createApp({ dbPath: ':memory:', studioSeed:seed, bluebottleUrl: 'http://127.0.0.1:' + relay.address().port });
  t.after(async () => { await app.close(); await new Promise(resolve => relay.close(resolve)); }); await app.ready();
  async function until(fn) { for (let i = 0; i < 50; i++) { const view = (await app.inject('/api/studio/overlay')).json(); if (fn(view)) return view; await new Promise(resolve => setTimeout(resolve, 50)); } assert.fail('Bridge did not update'); }
  let view = await until(v => v.status.bluebottle.relay); assert.equal(view.status.driver, 'bluebottle'); assert.ok(view.snapshot); assert.equal(view.status.connected,true); assert.equal(view.status.bluebottle.matched, false); assert.equal(view.status.bluebottle.unbound,true);
  assert.equal(view.snapshot.teams.blue.players[0].displayName,'Nickname One');
  assert.equal(view.snapshot.teams.blue.players[0].summoner,'One#TEST');
  assert.equal(view.snapshot.teams.red.players[0].displayName,'Two');
  assert.deepEqual(view.state.players,[]); // No extra profile exposure outside the selected series.
  assert.equal((await app.inject('/api/studio/bluebottle/frames')).statusCode, 401);
  assert.equal((await app.inject('/api/studio/bluebottle/raw')).statusCode, 401);
  raw = { ...raw, paused: true }; view = await until(v => v.status.bluebottle.paused); assert.equal(view.status.bluebottle.stale, false);
  raw = { ...raw, paused: false, stale: true }; view = await until(v => v.status.bluebottle.stale); assert.equal(view.snapshot, null);
  raw = { ...raw, connected: false }; await until(v => !v.status.bluebottle.connected);
});

test('HUD nicknames require unique full Riot IDs and never replace identity or copy private fields',()=>{
  const snapshot=bluebottleSnapshot(packet()),before=structuredClone(snapshot);
  const profile={riotId:' one#test ',name:'Caster One',fullName:'Private Name',cameraUrl:'private-camera'};
  const view=bluebottleNames(snapshot,[profile]);
  assert.equal(hudPlayerName(view.teams.blue.players[0]),'Caster One');
  assert.equal(view.teams.blue.players[0].summoner,'One#TEST');
  assert.equal(view.teams.blue.players[0].name,'One');
  assert.equal(view.teams.blue.players[0].fullName,undefined);assert.equal(view.teams.blue.players[0].cameraUrl,undefined);
  assert.deepEqual(snapshot,before);
  assert.equal(bluebottleNames(snapshot,[{...profile,riotId:'One#OTHER'}]).teams.blue.players[0].displayName,'One');
  assert.equal(bluebottleNames(snapshot,[profile,{...profile,name:'Other'}]).teams.blue.players[0].displayName,'One');
  assert.equal(hudPlayerName({name:'Unknown#TAG',summoner:'Unknown#TAG'}),'Unknown');
  assert.equal(hudPlayerName({summoner:'Fallback#TAG'}),'Fallback');assert.equal(hudPlayerName(null),'Waiting');
});

test('Native hashed cache URLs resolve items, runes and summoner spells only for the matching patch', () => {
  const raw = packet(), p = raw.snapshot.state.tabs.Order.players[0];
  p.abilities = [{ assets: { iconAsset: 'cache/game/aa/aaa.png' } }];
  p.perks = [{ iconPath: 'cache/game/bb/bbb.png' }];
  raw.snapshot.state.scoreboardBottom = { teams: [{ players: [{ items: [{slot:0,assetUrl:'cache/game/cc/ccc.png'}] }] }] };
  const assets = {patch:'16.22.1',spells:{SummonerFlash:{icon:'/assets/spells/SummonerFlash.png'}},runes:{8005:{icon:'/assets/runes/8005.png'}},items:{1001:{name:'Boots'}},
    bluebottle:{patch:'16.22.1',spells:{aaa:'SummonerFlash'},runes:{bbb:8005},items:{ccc:'1001'}}};
  const converted = bluebottleSnapshot(raw,assets).teams.blue.players[0];
  assert.equal(converted.spells[0].name,'SummonerFlash'); assert.deepEqual(converted.runes,[8005]); assert.equal(converted.items[0].id,1001);
  assets.bluebottle.patch='16.21.1'; const stale=bluebottleSnapshot(raw,assets).teams.blue.players[0];
  assert.equal(stale.items[0].id,null); assert.deepEqual(stale.runes,[]);
});

test('Team matches need a unique known anchor on both sides, without requiring all ten profiles', () => {
  const snap=bluebottleSnapshot(packet()); snap.teams.blue.players.push({...snap.teams.blue.players[0],summoner:'Unknown#TEST'});
  const state={players:[{id:'one',teamId:'a',riotId:'One#TEST'},{id:'two',teamId:'b',riotId:'Two#TEST'}]}, match={teamIds:['a','b']};
  assert.deepEqual(matchBluebottle(snap,state,{mode:'5v5'},match).teamIds,['a','b']);
  state.players.pop(); assert.equal(matchBluebottle(snap,state,{mode:'5v5'},match).ready,false);
});

const captured = JSON.parse(readFileSync(new URL('./fixtures/bluebottle-1.14.json',import.meta.url)));
const catalog = JSON.parse(readFileSync(new URL('../../desktop/public/assets/catalog.json',import.meta.url)));
const offlineIndex = JSON.parse(readFileSync(new URL('../../desktop/public/assets/bluebottle-index.json',import.meta.url)));
test('Unbound HUD respects the selected layout without rewriting the tournament or inferring mode from objectives',()=>{
  const configured={settings:{source:'live',scene:'ingame',scale:0.9},players:[{id:'private-profile'}],teams:[{id:'tournament-team'}],tournaments:[{id:'selected',mode:'1v1',matches:[]}],tournamentId:'selected',matchId:'selected-match'};
  const before=structuredClone(configured),snap=bluebottleSnapshot(captured,catalog),status={source:'live',bluebottle:{unbound:true}};
  const view=livePresentation(configured,snap,status,'ingame');
  assert.deepEqual(configured,before);assert.equal(view.tournaments[0].mode,'1v1');assert.equal(view.tournaments[0].matches[0].telemetryOnly,true);
  assert.deepEqual(view.teams.map(t=>t.tag),['BLUE','RED']);assert.deepEqual(view.players,[]);assert.equal(view.settings,configured.settings);
  for(const scene of ['draft','hidden'])assert.equal(livePresentation(configured,snap,status,scene),configured);
  assert.equal(livePresentation(configured,snap,{source:'demo',bluebottle:{unbound:true}},'ingame'),configured);
  assert.equal(livePresentation(configured,snap,{source:'live',bluebottle:{matched:true}},'ingame'),configured);
  assert.equal(livePresentation(configured,null,status,'ingame'),configured);
  configured.tournaments[0].mode='5v5';
  assert.equal(livePresentation(configured,bluebottleSnapshot(packet()),status,'ingame').tournaments[0].mode,'5v5');
  snap.objectives.dragon=null;snap.objectives.baron=null;
  assert.equal(livePresentation(configured,snap,status,'ingame').tournaments[0].mode,'5v5');
  configured.tournaments=[];
  assert.equal(livePresentation(configured,snap,status,'ingame').tournaments[0].mode,'5v5');
  assert.equal(livePresentation(configured,bluebottleSnapshot(packet()),status,'ingame').tournaments[0].mode,'1v1');
});

test('Duel preview selects unique live identities on each side; missing choices never select an arbitrary player',()=>{
  const snap=bluebottleSnapshot(captured,catalog), before=structuredClone(snap);
  assert.equal(duelPlayer(snap,'blue',{}),null);
  const chosen=snap.teams.blue.players[2], settings={duelBlue:livePlayerKey(chosen),duelRed:'Old#GAME'};
  assert.equal(duelPlayer(snap,'blue',settings),chosen);assert.equal(duelPlayer(snap,'red',settings),null);
  assert.deepEqual(snap,before);
  snap.teams.blue.players.reverse();assert.equal(duelPlayer(snap,'blue',settings),chosen);
  snap.teams.blue.players.push({...chosen});assert.equal(duelPlayer(snap,'blue',settings),null);
  const duel=bluebottleSnapshot(packet());assert.equal(duelPlayer(duel,'blue',settings),duel.teams.blue.players[0]);
  const old=domain.initialState(),next=domain.apply(old,'settings',settings);
  assert.deepEqual(next.tournaments,old.tournaments);assert.equal(next.settings.duelBlue,settings.duelBlue);
  assert.throws(()=>domain.apply(old,'settings',{duelBlue:{riotId:'Fake#ID'}}));
});
test('Captured BlueBottle 1.14 frame preserves native values for all ten players and resolves HUD assets',async()=>{
  const assets={...catalog,bluebottle:offlineIndex}, converted=bluebottleSnapshot(captured,assets);
  const {summonerAsset,abilityIcon,questAsset,resourceKind,inventorySlots}=await import('../../desktop/src/rift/bluebottle-hud.js');
  const spells=JSON.parse(readFileSync(new URL('../../desktop/public/assets/summoner-variants.json',import.meta.url))).spells;
  const abilities=JSON.parse(readFileSync(new URL('../../desktop/public/assets/abilities.json',import.meta.url)));
  const variants=JSON.parse(readFileSync(new URL('../../desktop/public/assets/spell-variants.json',import.meta.url)));
  const displayCatalog={...catalog,spells:{...catalog.spells,...spells}};
  assert.equal(converted.game.time,1730.4698);assert.equal(converted.game.state,'paused');
  for(const [i,side]of ['blue','red'].entries()){
    const native=captured.snapshot.state.scoreboardBottom.teams[i];
    assert.equal(converted.teams[side].players.length,5);
    for(const [j,p]of converted.teams[side].players.entries()){
      const bottom=native.players[j],top=captured.snapshot.state.tabs[i?'Chaos':'Order'].players[j];
      assert.ok(catalog.champions[p.champion],p.champion);
      assert.deepEqual([p.scoreline.kills,p.scoreline.deaths,p.scoreline.assists,p.scoreline.cs,p.scoreline.currentGold,p.scoreline.totalGold,p.scoreline.visionScore,p.scoreline.shutdown],
        [bottom.kills,bottom.deaths,bottom.assists,bottom.creepScore,bottom.gold,bottom.totalGold,bottom.visionScore,bottom.shutdown]);
      assert.equal(p.vitals.hp,top.health.current);assert.notEqual(resourceKind(p.vitals.resource).type,'unknown');
      assert.equal(p.spells.length,6);assert.equal(p.runes.length,6);
      for(const spell of p.spells){const asset=['D','F'].includes(spell.slot)?summonerAsset(displayCatalog,spell):abilityIcon(abilities,variants,p.champion,spell.slot,spell);
        assert.ok(asset?.icon,`${p.champion} ${spell.slot} ${spell.scriptName}`);
        assert.ok(readFileSync(new URL('../../desktop/public'+asset.icon,import.meta.url)).length>32);
      }
      assert.ok(questAsset(displayCatalog,p.quest)?.icon);assert.equal(p.items.filter(x=>x.slot===8).length,1);
      assert.equal(inventorySlots(p.items).regular.length,6);
      assert.deepEqual(p.items.map(x=>x.id),bottom.items.map(x=>x.id));
    }
  }
  assert.equal(converted.teams.blue.players[0].vitals.resource.type,'fury');assert.equal(converted.teams.blue.players[2].vitals.resource.type,'flow');
  assert.equal(converted.teams.red.players[1].champion,'Fiddlesticks');
  assert.equal(converted.teams.red.players[0].quest.complete,true);assert.equal(converted.teams.red.players[0].quest.role,'top');
});

test('Named scoreboards join by Riot ID and team ID even when rows are reordered',()=>{
  const raw=structuredClone(captured), expected=bluebottleSnapshot(raw,catalog);
  raw.snapshot.state.scoreboardBottom.teams.reverse();for(const team of raw.snapshot.state.scoreboardBottom.teams)team.players.reverse();
  assert.deepEqual(bluebottleSnapshot(raw,catalog),expected);
  raw.snapshot.state.scoreboardBottom.teams.find(t=>String(t.id)==='1').players.forEach(p=>p.name='Unrelated#ID');
  assert.equal(bluebottleSnapshot(raw,catalog).teams.blue.players[0].scoreline.kills,null);
});

test('Anonymized champion-name rows retain display stats without inventing a Riot ID',()=>{
  const raw=structuredClone(captured),p=raw.snapshot.state.tabs.Order.players[0],bottom=raw.snapshot.state.scoreboardBottom.teams[0].players[0];
  p.playerName='Tryndamere';p.playerHashtag='';bottom.name='Tryndamere';
  const displayed=bluebottleSnapshot(raw,catalog).teams.blue.players[0];
  assert.equal(displayed.summoner,'');assert.equal(displayed.name,'Tryndamere');assert.equal(displayed.scoreline.kills,bottom.kills);
  raw.snapshot.state.scoreboardBottom.teams[0].players.push({...bottom});
  assert.equal(bluebottleSnapshot(raw,catalog).teams.blue.players[0].scoreline.kills,null);
});

test('BlueBottle timers and observed objective history do not invent living monsters or completed history',async()=>{
  const raw=structuredClone(captured);raw.snapshot.state.scoreboard.teams[0].dragons=['fire','DRAGON_HEXTECH'];
  raw.snapshot.state.baronPitTimer={type:1,timeDestroy:1500,timeAlive:1800};
  const snap=bluebottleSnapshot(raw,catalog);const {dragonHistory,objectiveTimer}=await import('../../desktop/src/rift/bluebottle-hud.js');
  assert.equal(snap.objectives.dragon.type,'Ocean');assert.equal(snap.objectives.dragon.alive,null);
  assert.equal(snap.objectives.dragon.available,null);assert.equal(snap.objectives.baron.occupant,'herald');
  assert.equal(snap.objectives.baron.nextSpawnAt,1800);assert.equal(snap.teams.blue.barons,null);
  assert.deepEqual(dragonHistory(snap,'blue','live').types,['Infernal','Hextech']);assert.equal(dragonHistory(snap,'blue','live').confirmed,false);
  assert.equal(objectiveTimer(snap,'baron').icon,'herald');
  raw.snapshot.state.dragonPitTimer={type:'UNDEFINED',timeAlive:0};const unknown=bluebottleSnapshot(raw,catalog).objectives.dragon;
  assert.equal(unknown.type,null);assert.equal(unknown.nextSpawnAt,null);assert.equal(unknown.available,null);
});

test('Absent pit timers and power plays stay unknown, zero stacks survive, and numeric inhibitors are recognized',async()=>{
  const raw=structuredClone(captured),state=raw.snapshot.state;
  state.dragonPitTimer=null;delete state.baronPitTimer;
  state.tabs.Order.players[0].stacksData=0;state.tabs.Chaos.players[0].stacksData=147;
  state.scoreboard.teams[0].dragonPowerPlay=null;
  state.scoreboard.teams[1].dragonPowerPlay={gold:-500,kills:1,deaths:2,timeStart:1500,timeEnd:1680};
  state.inhibitors=[{teamid:1,side:0,inhibitors:{mid:{type:13,timeAlive:2000,timeDestroy:1700}}}];
  const snap=bluebottleSnapshot(raw,catalog),{objectiveTimer}=await import('../../desktop/src/rift/bluebottle-hud.js');
  assert.equal(snap.objectives.dragon.reported,false);assert.equal(snap.objectives.dragon.nextSpawnAt,null);
  assert.equal(snap.objectives.baron.reported,false);assert.equal(snap.objectives.dragon.available,null);
  assert.equal(objectiveTimer(snap,'dragon').visible,false);assert.equal(objectiveTimer(snap,'baron').visible,false);
  assert.equal(snap.teams.blue.powerPlays.dragon,null);assert.equal(snap.teams.red.powerPlays.dragon.gold,-500);
  assert.equal(snap.teams.blue.players[0].stacksData,0);assert.equal(snap.teams.red.players[0].stacksData,147);
  assert.equal(snap.objectives.inhibitors[0].inhibitors.mid.nextSpawnAt,2000);
  assert.equal(snap.objectives.inhibitors[0].inhibitors.mid.nativeType,'INHIBITOR_L1');
});
