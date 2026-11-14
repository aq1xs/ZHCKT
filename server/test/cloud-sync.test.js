import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../src/database.js';
import { createCloudPublisher, cloudDocument } from '../src/cloud-sync.js';
import { hash } from '../../cloud/src/model.js';
import { predictionsCsv } from '../../desktop/src/rift/prediction-export.js';

test('publication preserves local data, retries lost acknowledgements and refuses stale overwrites',async t=> {
  const directory=mkdtempSync(join(tmpdir(),'zhckt-cloud-')), db=openDatabase(':memory:');
  t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true});});
  const id=randomUUID();
  db.prepare(`INSERT INTO tournaments(id,name,format,best_of,round_formats,grand_final_reset,created_at) VALUES(?,'Cloud test','single',1,'{}',0,?)`).run(id,new Date().toISOString());
  for(let i=1;i<=8;i++) {const player=randomUUID();db.prepare('INSERT INTO players(id,name,nickname,riot_id,camera_url,streamkit_css) VALUES(?,?,?,?,?,?)').run(player,'Private name','Player '+i,'Secret#'+i,'https://private.example','private-css');db.prepare('INSERT INTO participants VALUES(?,?,?)').run(id,player,i);}
  let remote={version:0,contentHash:''},offline=true,lost=false,writes=0;
  const fetchImpl=async(url,options)=> {
    if(offline)throw new Error('offline');
    if(options.method==='PUT') {writes++;const payload=JSON.parse(options.body);assert.equal(payload.expectedVersion,remote.version);remote={version:remote.version+1,contentHash:hash(payload.document)};if(lost){lost=false;throw new Error('lost response');}}
    return {ok:true,json:async()=>remote};
  };
  const args={db,statePath:join(directory,'state.json'),config:{enabled:true,origin:'https://cloud.example',publishToken:'a'.repeat(43),tournamentIds:[id]},fetchImpl};
  const publisher=createCloudPublisher(args);
  await publisher.tick();assert.equal(publisher.status().pending,true);assert.equal(writes,0);
  offline=false;lost=true;await publisher.tick();assert.equal(writes,1);assert.equal(publisher.status().pending,true);
  await publisher.tick();assert.equal(writes,1);assert.equal(publisher.status().pending,false);assert.equal(publisher.status().version,1);
  assert.doesNotMatch(JSON.stringify(cloudDocument(db,[id])),/Private|Secret|camera|css/);
  await publisher.tick();assert.equal(writes,1);
  const restarted=createCloudPublisher(args);await restarted.tick();assert.equal(writes,1);
  db.prepare('UPDATE tournaments SET name=? WHERE id=?').run('Local changed',id);remote={version:2,contentHash:'foreign'};
  await restarted.tick();assert.match(restarted.status().error,/conflict/);assert.equal(writes,1);
  assert.equal(db.prepare('SELECT count(*) n FROM players').get().n,8);
  assert.equal(JSON.parse(readFileSync(args.statePath,'utf8')).version,1);
  await publisher.stop();await restarted.stop();
});

test('feature publication queues offline, survives restart and retains the published archive',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'zhckt-feature-')),db=openDatabase(':memory:');
  t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true});});
  const ids=[randomUUID(),randomUUID()];
  for(const id of ids){
    db.prepare("INSERT INTO tournaments(id,name,format,best_of,round_formats,grand_final_reset,created_at) VALUES(?,?,'double',1,'{}',1,?)").run(id,'Published '+id,new Date().toISOString());
    for(let slot=1;slot<=8;slot++){const player=randomUUID();db.prepare('INSERT INTO players(id,name,nickname) VALUES(?,?,?)').run(player,'Private name','Player '+slot);db.prepare('INSERT INTO participants VALUES(?,?,?)').run(id,player,slot);}
  }
  let remote={version:0,contentHash:''},remoteDocument,offline=false,writes=0;
  const fetchImpl=async(url,options)=>{
    if(offline)throw Error('offline');
    if(options.method==='PUT'){const body=JSON.parse(options.body);assert.equal(body.expectedVersion,remote.version);writes++;remoteDocument=body.document;remote={version:remote.version+1,contentHash:hash(remoteDocument)};}
    return {ok:true,json:async()=>remote};
  };
  const paths={statePath:join(directory,'state.json'),configPath:join(directory,'config.json')};
  const publisher=createCloudPublisher({db,...paths,fetchImpl,config:{enabled:true,origin:'https://cloud.example',publishToken:'a'.repeat(43),tournamentIds:[ids[0]]}});
  await publisher.tick();assert.equal(writes,1);
  offline=true;const queued=await publisher.publishTournament(ids[1]);
  assert.equal(queued.pending,true);assert.equal(queued.requestedFeaturedTournamentId,ids[1]);assert.equal(queued.featuredTournamentId,null);
  assert.deepEqual(queued.tournamentIds,[ids[0]]);assert.equal(remoteDocument.tournaments.length,1);
  assert.doesNotMatch(JSON.stringify(queued),/publishToken|aaaaaaa|Private/);
  await publisher.stop();offline=false;
  const resumed=createCloudPublisher({db,...paths,fetchImpl});await resumed.tick();
  assert.equal(resumed.status().pending,false);assert.equal(remoteDocument.featuredTournamentId,ids[1]);assert.equal(remoteDocument.tournaments.length,2);
  await Promise.all([resumed.tick(),resumed.publishTournament(ids[0])]);
  assert.equal(remoteDocument.featuredTournamentId,ids[0]);assert.equal(remoteDocument.tournaments.length,2);
  const saved=JSON.parse(readFileSync(paths.configPath,'utf8'));assert.equal(saved.featuredTournamentId,ids[0]);assert.deepEqual(saved.tournamentIds,ids);
  await assert.rejects(resumed.publishTournament(randomUUID()),/not found/);
  assert.equal(JSON.parse(readFileSync(paths.configPath,'utf8')).featuredTournamentId,ids[0]);
  await resumed.stop();
});

test('prediction CSV includes names, handles quotes/newlines and neutralizes formulas',()=>{
  const participants=Array.from({length:8},(_,i)=>({id:String(i),nickname:i===0?'=HYPERLINK("https://bad")':'Player '+i}));
  const csv=predictionsCsv({format:'double',participants,predictions:[{nickname:' @SUM(1,2)',playerIds:participants.map(p=>p.id),revision:2,points:12}]});
  assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('"\' @SUM(1,2)"'));assert.ok(csv.includes('"\'=HYPERLINK(""https://bad"")"'));
  assert.ok(csv.includes('"Player 7";"12";"2"'));
});
