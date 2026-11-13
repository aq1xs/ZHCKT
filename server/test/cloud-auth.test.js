import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { createApp } from '../src/app.js';
import { ACCESS_ISSUER, ACCESS_AUDIENCE } from '../../cloud/src/access-contract.js';
import { newSecret } from '../src/auth.js';
import { createCloudAuth } from '../src/cloud-auth.js';
import { openDatabase } from '../src/database.js';

async function fixture() {
  const pair=await generateKeyPair('EdDSA'),config={origin:ACCESS_ISSUER,publicJwk:await exportJWK(pair.publicKey)};
  const keyId=randomUUID(),sid=newSecret(),key='zhckt_'+newSecret();let time=Date.now(),stored=null,mode='online',calls=0;
  const store={load:async()=>structuredClone(stored),save:async value=>{stored=structuredClone(value);}};
  const token=async(deviceId,overrides={})=>new SignJWT({deviceId,sid,role:'admin',label:'Test owner',...overrides})
    .setProtectedHeader({alg:'EdDSA',typ:'JWT'}).setSubject(keyId).setIssuer(ACCESS_ISSUER).setAudience(ACCESS_AUDIENCE)
    .setIssuedAt(Math.floor(time/1000)).setExpirationTime(Math.floor(time/1000)+86400).setJti(randomUUID()).sign(pair.privateKey);
  const fetchImpl=async(url,options)=> {
    calls++;if(mode==='offline')throw new Error('No connection');
    if(mode==='revoked')return new Response('{}',{status:401});
    const body=JSON.parse(options.body??'{}'),deviceId=body.deviceId??stored.deviceId;
    if(url.pathname.endsWith('/login') && body.key!==key)return new Response('{}',{status:401});
    return Response.json({lease:await token(deviceId)});
  };
  return {config,store,fetchImpl,now:()=>time,key,token,stored:()=>stored,calls:()=>calls,mode:value=>mode=value,
    advance:ms=>time+=ms,setStore:value=>stored=value};
}

test('cloud access: legacy bypass, origin, revocation, restart and 24-hour offline boundary',async t=> {
  const f=await fixture(),db=openDatabase(':memory:');t.after(()=>db.close());
  let auth=await createCloudAuth({db,...f});
  await assert.rejects(auth.login('zhckt_'+newSecret()),{statusCode:401});
  const login=await auth.login(f.key);assert.equal(login.user.cloudRole,'admin');
  assert.equal(JSON.stringify(f.stored()).includes(f.key),false,'Never persist the access key');
  f.mode('offline');f.advance(6*60_000);
  const offline=await auth.authorize(login.token);assert.equal(offline.access.online,false);
  f.advance(23*60*60_000);
  auth=await createCloudAuth({db,...f});const resumed=await auth.resume();assert.equal(resumed.user.access.online,false);
  assert.equal((await auth.authorize(resumed.token)).cloudRole,'admin');
  f.advance(55*60_000);await assert.rejects(auth.authorize(resumed.token),{statusCode:401});
  f.mode('online');const renewed=await auth.login(f.key);assert.equal(renewed.user.access.online,true);
  f.mode('revoked');f.advance(6*60_000);await assert.rejects(auth.authorize(renewed.token),{statusCode:401});
  assert.equal(f.stored().lease,null);await assert.rejects(auth.resume(),{statusCode:401});
});

test('signed offline leases reject edits, wrong device, unsupported role and clock rollback',async t=> {
  const f=await fixture(),db=openDatabase(':memory:');t.after(()=>db.close());
  let auth=await createCloudAuth({db,...f});await auth.login(f.key);f.mode('offline');
  const saved=structuredClone(f.stored()),parts=saved.lease.split('.');
  const payload=JSON.parse(Buffer.from(parts[1],'base64url'));payload.exp+=86400;
  parts[1]=Buffer.from(JSON.stringify(payload)).toString('base64url');f.setStore({...saved,lease:parts.join('.')});
  auth=await createCloudAuth({db,...f});await assert.rejects(auth.resume(),{statusCode:401});
  f.setStore({...saved,lease:await f.token(randomUUID())});auth=await createCloudAuth({db,...f});await assert.rejects(auth.resume(),{statusCode:401});
  f.setStore({...saved,lease:await f.token(saved.deviceId,{role:'root'})});auth=await createCloudAuth({db,...f});await assert.rejects(auth.resume(),{statusCode:401});
  f.setStore(saved);f.advance(-120_000);auth=await createCloudAuth({db,...f});await assert.rejects(auth.resume(),{statusCode:401});
});

test('HTTP access: password bypass closed, host/CSRF rejected, HUD and cameras independent',async t=> {
  const f=await fixture(),app=await createApp({dbPath:':memory:',cloudAuth:f});t.after(()=>app.close());
  const call=(method,url,payload,headers={})=>app.inject({method,url,payload,headers});
  assert.equal((await call('GET','/api/auth/method')).json().method,'key');
  assert.equal((await call('POST','/api/auth/login',{username:'owner',password:'old-password'})).statusCode,403);
  assert.equal((await call('POST','/api/auth/resume',{}, {origin:'https://evil.example'})).statusCode,403);
  assert.equal((await call('GET','/health',undefined,{host:'evil.example'})).statusCode,403);
  const login=(await call('POST','/api/auth/key',{key:f.key})).json(),headers={authorization:'Bearer '+login.token};
  assert.ok(login.token);assert.equal((await call('GET','/api/studio/state',undefined,headers)).statusCode,200);
  f.mode('revoked');f.advance(6*60_000);
  assert.equal((await call('GET','/api/studio/state',undefined,headers)).statusCode,401);
  for(const path of ['/api/studio/overlay','/camera/1','/camera/2','/nickname/1','/nickname/2'])
    assert.equal((await call('GET',path)).statusCode,200,path);
});

test('logout removes offline permission and invalidates every previous local session',async t=> {
  const f=await fixture(),db=openDatabase(':memory:');t.after(()=>db.close());
  const auth=await createCloudAuth({db,...f}),first=await auth.login(f.key),second=await auth.resume();
  await auth.logout();await assert.rejects(auth.authorize(first.token),{statusCode:401});
  await assert.rejects(auth.authorize(second.token),{statusCode:401});
  const restarted=await createCloudAuth({db,...f});await assert.rejects(restarted.resume(),{statusCode:401});
});
