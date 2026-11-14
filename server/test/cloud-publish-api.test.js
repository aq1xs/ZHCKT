import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/database.js';
import { createApp } from '../src/app.js';
import { passwordHash } from '../src/auth.js';
import { hash } from '../../cloud/src/model.js';

test('only an owner publishes, export stays private, published tournaments cannot be deleted',async ctx=>{
  const dir=mkdtempSync(join(tmpdir(),'zhckt-publish-api-')),dbPath=join(dir,'test.sqlite'),db=openDatabase(dbPath),id=randomUUID();
  for(const role of ['owner','organizer'])db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(randomUUID(),role,await passwordHash('test-password'),role);
  db.prepare("INSERT INTO tournaments(id,name,format,best_of,round_formats,grand_final_reset,created_at) VALUES(?,'API test','double',1,'{}',1,?)").run(id,new Date().toISOString());
  for(let i=1;i<=8;i++){const player=randomUUID();db.prepare('INSERT INTO players(id,name,nickname) VALUES(?,?,?)').run(player,'Private','Player '+i);db.prepare('INSERT INTO participants VALUES(?,?,?)').run(id,player,i);}db.close();
  let remote={version:0,contentHash:''},document;
  const fetchImpl=async(url,options)=>{if(options.method==='PUT'){const body=JSON.parse(options.body);document=body.document;remote={version:remote.version+1,contentHash:hash(document)};}return {ok:true,json:async()=>remote};};
  const app=await createApp({dbPath,cloudSync:{config:{enabled:true,origin:'https://cloud.example',publishToken:'a'.repeat(43),tournamentIds:[id]},configPath:join(dir,'config.json'),statePath:join(dir,'state.json'),fetchImpl}});
  ctx.after(async()=>{await app.close();rmSync(dir,{recursive:true,force:true});});
  const headers={};for(const role of ['owner','organizer']){const r=await app.inject({method:'POST',url:'/api/auth/login',payload:{username:role,password:'test-password'}});headers[role]={authorization:'Bearer '+r.json().token};}
  const url='/api/cloud/tournaments/'+id+'/publish';
  assert.equal((await app.inject({method:'POST',url})).statusCode,401);
  assert.equal((await app.inject({method:'POST',url,headers:headers.organizer})).statusCode,403);
  const published=await app.inject({method:'POST',url,headers:headers.owner});assert.equal(published.statusCode,200,published.body);
  assert.equal(document.featuredTournamentId,id);assert.doesNotMatch(published.body,/publishToken|Private/);
  assert.equal((await app.inject({method:'DELETE',url:'/api/tournaments/'+id,headers:headers.owner})).statusCode,409);
  for(const role of [null,'organizer'])assert.equal((await app.inject({url:'/api/cloud/tournaments/'+id+'/predictions/export',headers:role?headers[role]:{}})).statusCode,role?403:401);
});
