import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeBluebottleDraft,createBluebottleDraftFeed} from '../src/bluebottle-draft.js';
import {cameraPlayer} from '../src/side-camera.js';
import {createApp} from '../src/app.js';
import domain from '../rift/lib/domain.js';
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const raw=read('./fixtures/bluebottle-pregame.json'),catalog=read('../../desktop/public/assets/catalog.json');

test('Captured BlueBottle draft preserves one real side, assigned Shaco and seconds; inactive/test frames clear or reject',()=>{
  const d=normalizeBluebottleDraft(raw.state,catalog,1000);
  assert.deepEqual(d.blue.picks,['Shaco']);assert.deepEqual(d.red.players,[]);assert.equal(d.blue.players[0].riotId,'blueTeamMember14#TEST');
  assert.equal(d.phase,'END');assert.equal(d.seconds,22.449);assert.equal(d.blue.players[0].locked,true);
  assert.equal(normalizeBluebottleDraft({...raw.state,isActive:false},catalog),null);
  assert.equal(normalizeBluebottleDraft({...raw.state,isTestingEnvironment:true},catalog),null);
  const missing=structuredClone(raw.state);missing.blueTeam.metaData.members.find(p=>p.puuid===missing.blueTeam.slots[0].player).puuid='unrelated-old-member';
  assert.equal(normalizeBluebottleDraft(missing,catalog).blue.players[0].riotId,null);
});

test('Native hover/lock, ban index, negative timer, disconnect and mismatched series stay distinct',()=>{
  const s=structuredClone(raw.state);s.timer={phaseName:'PICK1',timeRemaining:-.266};s.blueTeam.slots[0].isActive=false;
  s.blueTeam.bans=[{champion:{id:103,alias:'Ahri'},isActive:false},{champion:{id:24,alias:'Jax'},isActive:true}];
  let d=normalizeBluebottleDraft(s,catalog);assert.equal(d.blue.players[0].locked,false);assert.equal(d.seconds,0);
  assert.deepEqual(d.blue.bans,['Ahri',null]);assert.equal(d.blue.pendingBan,'Jax');assert.equal(d.blue.pendingBanIndex,1);
  s.blueTeam.timeline=[{type:'Pick',champion:{id:35,alias:'Shaco'}}];assert.equal(normalizeBluebottleDraft(s,catalog).blue.players[0].locked,true);
  const feed=createBluebottleDraftFeed(catalog),state=domain.initialState();feed.connect();feed.receive(raw,1000);
  assert.equal(feed.view(state,1500).draft.seconds,22);assert.equal(feed.view(state,6100).draft,null);
  assert.equal(feed.view(state,1500).mapping.ready,false);assert.throws(()=>feed.confirmed(state));
  feed.disconnect();assert.equal(feed.view(state,1500).draft,null);
});

test('Camera 1 follows blue and Camera 2 red through side swaps; unbound preview requires exact identity',()=>{
  const state=domain.initialState(),m=domain.active(state).match;state.tournaments[0].mode='1v1';
  state.players=[{id:'a',name:'A',riotId:'One#TEST'},{id:'b',name:'B',riotId:'Two#TEST'}];m.teamIds=['a','b'];
  assert.equal(cameraPlayer(state,null,{},null,'blue').id,'a');assert.equal(cameraPlayer(state,null,{},null,'red').id,'b');
  const swapped=domain.apply(state,'swap');assert.equal(cameraPlayer(swapped,null,{},null,'blue').id,'b');assert.equal(cameraPlayer(swapped,null,{},null,'red').id,'a');
  const snapshot={teams:{blue:{players:[{summoner:'Two#TEST'}]},red:{players:[{summoner:'One#OTHER'}]}}},status={bluebottle:{unbound:true}};
  assert.equal(cameraPlayer(state,snapshot,status,null,'blue').id,'b');assert.equal(cameraPlayer(state,snapshot,status,null,'red'),null);
  state.settings.scene='draft';const feed={enabled:true,stale:false,draft:{blue:{players:[]},red:{players:[{riotId:'One#TEST'}]}}};
  assert.equal(cameraPlayer(state,null,{},feed,'blue'),null);assert.equal(cameraPlayer(state,null,{},feed,'red').id,'a');
  feed.draft.blue.players=[{riotId:'One#TEST'},{riotId:'Two#TEST'}];state.settings.duelBlue='Two#TEST';
  assert.equal(cameraPlayer(state,null,{},feed,'blue').id,'b');delete state.settings.duelBlue;
  assert.equal(cameraPlayer(state,null,{},feed,'blue'),null);
});

test('A recorded game cannot reuse the previous locked native session for the next game',()=>{
  const state=domain.initialState(),t=state.tournaments[0],m=t.matches[0];t.mode='1v1';m.teamIds=['a','b'];
  state.players=[{id:'a',riotId:'blueTeamMember14#TEST'},{id:'b',riotId:'Opponent#TEST'}];
  const frame=structuredClone(raw);frame.state.redTeam=structuredClone(frame.state.blueTeam);frame.state.redTeam.slots[0].player='other';frame.state.redTeam.metaData.members=[{puuid:'other',alias:'Opponent',tag:'TEST'}];
  const feed=createBluebottleDraftFeed(catalog);feed.connect();feed.receive(frame);assert.equal(feed.view(state).mapping.ready,true);assert.ok(feed.confirmed(state));
  m.games.push({});feed.receive(frame);assert.equal(feed.view(state).mapping.ready,false);assert.throws(()=>feed.confirmed(state),/new champion-select/);
  feed.receive({...frame,state:{...frame.state,isActive:false}});feed.receive(frame);assert.equal(feed.view(state).mapping.ready,true);
});

test('Local camera endpoints are transparent without a profile and reject remote/cross-site reads',async t=>{
  const app=await createApp({dbPath:':memory:',studioSeed:domain.initialState()});t.after(()=>app.close());
  const local=await app.inject({url:'/api/studio/camera/1',headers:{host:'127.0.0.1:3000'},remoteAddress:'127.0.0.1'});
  assert.equal(local.statusCode,200);assert.equal(local.json().side,'blue');assert.equal(local.json().url,null);
  for(const options of [{remoteAddress:'192.168.1.1',headers:{host:'127.0.0.1:3000'}},{remoteAddress:'127.0.0.1',headers:{host:'evil.example'}},{remoteAddress:'127.0.0.1',headers:{host:'127.0.0.1:3000',origin:'https://evil.example'}},{remoteAddress:'127.0.0.1',headers:{host:'127.0.0.1:3000','sec-fetch-site':'cross-site'}}])assert.equal((await app.inject({url:'/api/studio/camera/1',...options})).statusCode,403);
  assert.equal((await app.inject({url:'/api/studio/camera/9',headers:{host:'127.0.0.1:3000'}})).statusCode,404);
});
