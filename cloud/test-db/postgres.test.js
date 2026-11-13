import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRepository } from '../src/repository.js';
import { createCloudApp } from '../src/api.js';
import { fixture } from '../test/fixture.js';

test('real Postgres: publish CAS, vote tokens, races, privacy and distributed limits',{timeout:120_000},async t=> {
  const schema='qa_'+randomBytes(8).toString('hex'), admin=createRepository(), repo=createRepository(undefined,{testSchema:schema});
  const originalVersion=Number((await admin.query('SELECT version FROM public.published_state WHERE id=1'))[0].version);
  await admin.query('CREATE SCHEMA '+schema);
  t.after(()=>admin.query('DROP SCHEMA '+schema+' CASCADE'));
  const statements=readFileSync(new URL('../src/schema.sql',import.meta.url),'utf8').match(/(?:\$\$[\s\S]*?\$\$|'(?:''|[^'])*'|--[^\n]*|[^;])+;/g);
  await repo.transaction(statements);
  const token=randomBytes(32).toString('base64url'),app=createCloudApp({repository:repo,publishToken:token,origins:['https://viewer.example']});
  t.after(()=>app.close());
  async function call(method,url,payload,status=200,headers={}) {
    const r=await app.inject({method,url,payload,headers});assert.equal(r.statusCode,status,r.body);return r.json();
  }
  const doc=fixture(),id=doc.tournaments[0].id,path='/api/tournaments/'+id+'/predictions',auth={authorization:'Bearer '+token};
  await call('PUT','/api/sync/snapshot',{expectedVersion:0,document:doc},401);
  const first=await call('PUT','/api/sync/snapshot',{expectedVersion:0,document:doc},200,auth);
  assert.equal(first.version,1);
  assert.equal((await call('PUT','/api/sync/snapshot',{expectedVersion:0,document:doc},200,auth)).version,1);
  const data={nickname:'Viewer',playerIds:doc.players.map(p=>p.id)};
  const pick=await call('POST',path,data,201),own={'x-prediction-token':pick.editToken};
  assert.equal((await call('GET',path+'/mine',undefined,200,own)).nickname,'Viewer');
  await call('GET',path+'/mine',undefined,401);
  const summary=await call('GET',path);assert.equal(summary.total,1);assert.doesNotMatch(JSON.stringify(summary),/editToken|Viewer|token_hash/);
  const results=await Promise.all([1,2].map(()=>app.inject({method:'PUT',url:path+'/mine',payload:{...data,nickname:'Changed',revision:0},headers:own})));
  assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);
  const changed=structuredClone(doc);changed.tournaments[0].name='Updated';
  await call('PUT','/api/sync/snapshot',{expectedVersion:0,document:changed},409,auth);
  await call('PUT','/api/sync/snapshot',{expectedVersion:1,document:changed},200,auth);
  assert.equal((await call('GET',path)).total,1);
  await call('PUT','/api/sync/snapshot',{expectedVersion:2,document:{schemaVersion:1,players:[],tournaments:[]}},409,auth);
  changed.tournaments[0].startedAt=new Date().toISOString();
  await call('PUT','/api/sync/snapshot',{expectedVersion:2,document:changed},200,auth);
  await call('POST',path,data,409);
  await call('PUT',path+'/mine',{...data,revision:1},409,own);
  const exported=await call('GET','/api/admin/tournaments/'+id+'/predictions/export',undefined,200,auth);
  assert.equal(exported.predictions.length,1);assert.doesNotMatch(JSON.stringify(exported),/token_hash|editToken/);
  await call('POST',path,data,403,{origin:'https://evil.example'});
  // Independent repository instances share the PostgreSQL counter.
  const repo2=createRepository(undefined,{testSchema:schema});
  assert.equal(await repo.limit('test-limit',1),true);assert.equal(await repo2.limit('test-limit',1),false);
  const privateResponse=await app.inject({url:path+'/mine',headers:own});
  assert.equal(privateResponse.headers['vercel-cdn-cache-control'],'no-store');
  const publicResponse=await app.inject('/api/tournaments');assert.match(publicResponse.headers['vercel-cdn-cache-control'],/s-maxage/);
  assert.equal(Number((await admin.query('SELECT version FROM public.published_state WHERE id=1'))[0].version),originalVersion,'Test must not touch production state');
});
