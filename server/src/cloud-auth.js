import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { importJWK, jwtVerify } from 'jose';
import { ACCESS_ISSUER, ACCESS_AUDIENCE, validAccessClaims } from '../../cloud/src/access-contract.js';
import { createAccessStore } from './access-store.js';
import { newSecret, tokenHash } from './auth.js';
import { transaction } from './database.js';
import { fail } from './schema.js';
const readConfig=()=>JSON.parse(readFileSync(new URL('./access-public.json',import.meta.url),'utf8'));

export async function createCloudAuth({db,config=readConfig(),store=createAccessStore(),fetchImpl=fetch,now=Date.now}={}) {
  const origin=new URL(config.origin);
  if(origin.protocol!=='https:' || origin.origin!==config.origin || origin.username || origin.password || config.publicJwk.d) throw new Error('Invalid access service configuration.');
  const publicKey=await importJWK(config.publicJwk,'EdDSA');
  let saved=await store.load() ?? {deviceId:randomUUID(),lease:null,lastSeen:now()};
  let nextCheck=0,online=false,queue=Promise.resolve();
  const serial=operation=>{const task=queue.then(operation);queue=task.catch(()=>{});return task;};
  async function persist() {await store.save(saved);}
  async function invalidate() {
    saved.lease=null;online=false;nextCheck=0;
    db.prepare('DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM cloud_sessions)').run();
    await persist();
  }
  async function claims(value=saved.lease) {
    try {
      if(now()<saved.lastSeen-60_000) throw new Error('Clock rollback');
      const {payload}=await jwtVerify(value,publicKey,{algorithms:['EdDSA'],issuer:ACCESS_ISSUER,audience:ACCESS_AUDIENCE,
        typ:'JWT',requiredClaims:['sub','iat','exp','jti'],currentDate:new Date(now())});
      if(!validAccessClaims(payload,saved.deviceId) || payload.iat*1000>now()+60_000) throw new Error('Invalid claims');
      return payload;
    } catch {fail(401,'Вход истёк. Подключитесь к интернету и введите ключ доступа.');}
  }
  async function remote(path,body,lease) {
    let response;
    try {response=await fetchImpl(new URL(path,origin),{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(7000),
      headers:{...(lease?{Authorization:'Bearer '+lease}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});}
    catch {fail(503,'Сервер доступа недоступен. Проверьте интернет.');}
    if(!response.ok) {
      // Only availability failures allow the unexpired offline lease; a denial never does.
      if(response.status===401 || response.status===403) fail(response.status,'Ключ недействителен, отозван, истёк или исчерпан лимит устройств.');
      if(response.status===409) fail(409,'Нельзя отозвать последнего администратора.');
      if(response.status===400) fail(400,'Проверьте имя, срок и параметры ключа.');
      fail(503,'Сервер доступа временно недоступен.');
    }
    try {return await response.json();} catch {fail(503,'Сервер доступа вернул неверный ответ.');}
  }
  async function check(force=false) {
    if(!saved.lease) fail(401,'Введите ключ доступа.');
    if(force || now()>=nextCheck) {
      try {
        const result=await remote('/api/access/refresh',{},saved.lease);
        const verified=await claims(result.lease);
        saved.lease=result.lease;saved.lastSeen=Math.max(saved.lastSeen,now(),verified.iat*1000);online=true;
        nextCheck=now()+5*60_000;await persist();
      } catch(error) {
        if(error.statusCode===401 || error.statusCode===403) {await invalidate();fail(401,'Доступ отозван или истёк. Введите действующий ключ.');}
        if(error.statusCode!==503) throw error;
        online=false;nextCheck=now()+60_000;
      }
    }
    const p=await claims();
    if(now()-saved.lastSeen>=60_000) {saved.lastSeen=now();await persist();}
    return p;
  }
  function actor(p) {
    // Each licensed user owns their local workspace; cloud administration is a separate role.
    let user=db.prepare('SELECT u.id,u.username,u.role FROM cloud_users c JOIN users u ON u.id=c.user_id WHERE c.key_id=?').get(p.sub);
    if(!user) {
      const id=randomUUID(),username='key_'+p.sub.replaceAll('-','').slice(0,32);
      transaction(db,()=>{
        db.prepare('INSERT INTO users(id,username,password_hash,role) VALUES(?,?,?,?)').run(id,username,'!cloud-only','owner');
        db.prepare('INSERT INTO cloud_users(key_id,user_id) VALUES(?,?)').run(p.sub,id);
      });
      user={id,username,role:'owner'};
    }
    return {...user,username:p.label,cloudRole:p.role,access:{online,expiresAt:p.exp*1000,keyId:p.sub}};
  }
  function session(p) {
    const token=newSecret(),user=actor(p),expiresAt=p.exp*1000;
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(tokenHash(token),user.id,expiresAt);
    db.prepare('INSERT INTO cloud_sessions VALUES(?,?,?)').run(tokenHash(token),p.sub,p.sid);
    return {token,expiresAt,user};
  }
  return {
    login:key=>serial(async()=> {
      const result=await remote('/api/access/login',{key,deviceId:saved.deviceId,deviceName:'ZHCKT Desktop'});
      // An online activation also repairs a clock that was temporarily set incorrectly.
      const previous=saved.lastSeen;saved.lastSeen=now();
      let p;try {p=await claims(result.lease);} catch(error) {saved.lastSeen=previous;throw error;}
      await invalidate();saved.lease=result.lease;saved.lastSeen=Math.max(now(),p.iat*1000);online=true;nextCheck=now()+5*60_000;
      await persist();return session(p);
    }),
    resume:()=>serial(async()=>session(await check(true))),
    authorize:token=>serial(async()=> {
      const local=db.prepare('SELECT * FROM cloud_sessions WHERE token_hash=?').get(tokenHash(token));
      if(!local) fail(401,'Введите ключ доступа.');
      const p=await check();
      if(p.sub!==local.key_id || p.sid!==local.session_id) fail(401,'Войдите заново.');
      db.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').run(p.exp*1000,tokenHash(token));
      return actor(p);
    }),
    logout:()=>serial(invalidate),
    admin:(path,body)=>serial(async()=> {
      const p=await check();if(p.role!=='admin')fail(403,'Требуется ключ администратора.');
      try {return await remote(path,body,saved.lease);} catch(error) {
        if(error.statusCode===401 || error.statusCode===403) await invalidate();
        throw error;
      }
    }),
  };
}
