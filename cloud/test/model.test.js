import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture } from './fixture.js';
import { normalizeDocument, wireDocument } from '../src/validation.js';
import { hash, championStatistics, points } from '../src/model.js';
import { createCloudApp } from '../src/api.js';

test('cloud and local bracket implementations stay identical',()=> {
  assert.equal(readFileSync(new URL('../src/bracket.js',import.meta.url),'utf8'),readFileSync(new URL('../../server/src/bracket.js',import.meta.url),'utf8'));
});

test('featured tournament is validated, publicly readable and forecast exports identify selections',async t=>{
  const doc=fixture(),id=doc.tournaments[0].id;doc.featuredTournamentId=id;
  const normalized=normalizeDocument(doc);assert.equal(wireDocument(normalized.document).featuredTournamentId,id);
  assert.throws(()=>normalizeDocument({...doc,featuredTournamentId:doc.players[0].id}),/must be published/);
  const token='a'.repeat(43),prediction={id:'fixture-prediction',nickname:'Viewer',playerIds:doc.players.map(p=>p.id),revision:0};
  const app=createCloudApp({publishToken:token,repository:{state:async()=>({document:normalized.document,version:7}),predictions:async()=>[prediction]}});t.after(()=>app.close());
  const site=await app.inject('/api/site');assert.equal(site.statusCode,200);assert.equal(site.json().featuredTournamentId,id);assert.equal(site.json().version,7);
  assert.match(site.headers['vercel-cdn-cache-control'],/stale-while-revalidate=0/);
  const path='/api/admin/tournaments/'+id+'/predictions/export';assert.equal((await app.inject(path)).statusCode,401);
  const exported=await app.inject({url:path,headers:{authorization:'Bearer '+token}});
  assert.equal(exported.json().predictions[0].ranking[0].nickname,'Fixture 1');assert.equal(exported.json().predictions[0].ranking[4].place,'5–6');
  assert.doesNotMatch(exported.body,/editToken|token_hash/);assert.equal(exported.headers['cache-control'],'no-store');
});
test('canonical hashes, mirror picks and forecast scoring',()=> {
  assert.equal(hash({a:1,b:2}),hash({b:2,a:1}));
  const stats=championStatistics([{games:[{player_a:'a',player_b:'b',champion_a:'Jax',champion_b:'Jax',winner_id:'a'}]}]);
  assert.equal(stats[0].pickRate,1);assert.equal(stats[0].winRate,.5);assert.equal(stats[0].picks,2);
  const order=['1','2','3','4','5','6','7','8'];
  assert.equal(points(order,['1','2','3','4','5–6','5–6','7–8','7–8'].map((place,i)=>({place,playerId:order[i]}))),18);
});
test('publication rejects private fields and invalid game lineage',async t=> {
  let writes=0;
  const token='a'.repeat(43), app=createCloudApp({publishToken:token,repository:{limit:async()=>true,publish:async()=>{writes++;},cleanupLimits:async()=>{}}});
  t.after(()=>app.close());
  const doc=fixture();doc.players[0].cameraUrl='https://private.example/secret';
  const response=await app.inject({method:'PUT',url:'/api/sync/snapshot',headers:{authorization:'Bearer '+token},payload:{expectedVersion:0,document:doc}});
  assert.equal(response.statusCode,400);assert.equal(writes,0);
  const valid=fixture(), t0=valid.tournaments[0];
  t0.games=[{match_id:'W1',number:1,player_a:valid.players[2].id,player_b:valid.players[1].id,champion_a:'Ahri',champion_b:'Jax',winner_id:valid.players[2].id,reason:'first_blood',duration_seconds:null,source_match_code:null}];
  assert.throws(()=>normalizeDocument(valid),/Invalid game participants/);
  assert.equal((await app.inject({method:'PUT',url:'/api/sync/snapshot',payload:{}})).statusCode,401);
  assert.equal((await app.inject('/api/studio/overlay')).statusCode,404);
  assert.equal((await app.inject('/camera/1')).statusCode,404);
  assert.equal((await app.inject('/api/players')).statusCode,404);
});

test('historical date-only start is retained without inventing a timestamp',async t=> {
  const doc=fixture();doc.tournaments[0].startedAt='2026-11-07';
  const app=createCloudApp({publishToken:'a'.repeat(43),repository:{limit:async()=>true,
    publish:async(base,h,document)=>({startedAt:document.tournaments[0].startedAt,status:document.tournaments[0].status}),cleanupLimits:async()=>{}}});
  t.after(()=>app.close());
  const r=await app.inject({method:'PUT',url:'/api/sync/snapshot',headers:{authorization:'Bearer '+'a'.repeat(43)},payload:{expectedVersion:0,document:doc}});
  assert.equal(r.statusCode,200);assert.deepEqual(r.json(),{startedAt:'2026-11-07',status:'in_progress'});
});
