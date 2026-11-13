import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { importJWK, jwtVerify, SignJWT } from 'jose';
import { ACCESS_ISSUER, ACCESS_AUDIENCE, OFFLINE_SECONDS, UUID_PATTERN, validAccessClaims } from './access-contract.js';
import { fail } from './model.js';

export const accessHash = key => createHash('sha256').update(key).digest('hex');
export const newAccessKey = () => 'zhckt_' + randomBytes(32).toString('base64url');
const object = properties => ({ type:'object', additionalProperties:false, properties, required:Object.keys(properties) });
const uuid = {type:'string',pattern:UUID_PATTERN};
const label = {type:'string',minLength:1,maxLength:80,pattern:'\\S'};

export function registerAccess(app, { repository:repo, rate, signingJwk = process.env.ACCESS_SIGNING_JWK }) {
  let keyPromise;
  async function signingKey() {
    if (!signingJwk) fail(503,'Access service is not configured.');
    return keyPromise ??= importJWK(typeof signingJwk === 'string' ? JSON.parse(signingJwk) : signingJwk, 'EdDSA');
  }
  async function verify(request) {
    const value = /^Bearer ([A-Za-z0-9_.-]{50,4096})$/.exec(request.headers.authorization ?? '')?.[1];
    if (!value) fail(401,'Access session required.');
    let payload;
    try {
      const jwk = typeof signingJwk === 'string' ? JSON.parse(signingJwk) : signingJwk;
      if (!jwk) fail(503,'Access service is not configured.');
      const {d, ...pub} = jwk;
      ({payload} = await jwtVerify(value,await importJWK(pub,'EdDSA'),{algorithms:['EdDSA'],issuer:ACCESS_ISSUER,audience:ACCESS_AUDIENCE,typ:'JWT',requiredClaims:['iat','exp','sub','jti']}));
      if (!validAccessClaims(payload)) throw new Error('Claims');
    } catch { fail(401,'Session expired or invalid. Enter your access key again.'); }
    const row = (await repo.query(`SELECT k.id,k.label,k.role,k.expires_at FROM access_keys k JOIN access_devices d ON d.key_id=k.id
      WHERE k.id=$1 AND d.device_id=$2 AND d.session_id=$3 AND k.revoked_at IS NULL
      AND (k.expires_at IS NULL OR k.expires_at>now())`,[payload.sub,payload.deviceId,payload.sid]))[0];
    if (!row) fail(401,'Access was revoked or expired.');
    return {row,payload};
  }
  async function lease(row, deviceId, sid) {
    const now=Math.floor(Date.now()/1000), exp=Math.min(now+OFFLINE_SECONDS,row.expires_at ? Math.floor(new Date(row.expires_at).getTime()/1000) : Infinity);
    if (exp<=now) fail(401,'Access has expired.');
    const token=await new SignJWT({deviceId,sid,role:row.role,label:row.label}).setProtectedHeader({alg:'EdDSA',typ:'JWT'})
      .setIssuer(ACCESS_ISSUER).setAudience(ACCESS_AUDIENCE).setSubject(row.id).setIssuedAt(now).setExpirationTime(exp).setJti(randomUUID()).sign(await signingKey());
    return {lease:token,expiresAt:exp*1000};
  }
  async function admin(request) {
    const actor=await verify(request);
    if (actor.row.role!=='admin') fail(403,'Administrator access required.');
    return actor.payload;
  }
  app.post('/api/access/login',{preHandler:rate('access-login',10),schema:{body:object({
    key:{type:'string',pattern:'^zhckt_[A-Za-z0-9_-]{43}$'},deviceId:uuid,deviceName:label,
  })}},async request=> {
    await signingKey(); // Do not occupy a device if signing is unavailable.
    const sid=randomBytes(32).toString('base64url'),{key,deviceId,deviceName}=request.body;
    const row=(await repo.query('SELECT access_activate($1,$2,$3,$4) AS result',[accessHash(key),deviceId,deviceName.trim(),sid]))[0].result;
    return lease(row,deviceId,sid);
  });
  app.post('/api/access/refresh',{preHandler:rate('access-refresh',120)},async request=> {
    const {row,payload}=await verify(request);
    await repo.query('UPDATE access_devices SET last_seen=now() WHERE key_id=$1 AND device_id=$2 AND session_id=$3',[payload.sub,payload.deviceId,payload.sid]);
    return lease(row,payload.deviceId,payload.sid);
  });
  app.get('/api/admin/access-keys',{preHandler:rate('access-admin',60)},async request=> {
    await admin(request);
    return {keys:await repo.query(`SELECT k.id,k.label,k.prefix,k.role,k.max_devices AS "maxDevices",k.created_at AS "createdAt",
      k.expires_at AS "expiresAt",k.revoked_at AS "revokedAt",coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',d.device_id,'name',d.name,'lastSeen',d.last_seen)) FROM access_devices d WHERE d.key_id=k.id),'[]') AS devices
      FROM access_keys k ORDER BY k.created_at DESC LIMIT 500`)};
  });
  app.post('/api/admin/access-keys',{preHandler:rate('access-admin-write',20),schema:{body:object({
    label,role:{type:'string',enum:['admin','operator']},maxDevices:{type:'integer',minimum:1,maximum:20},
    expiresAt:{anyOf:[{type:'string',format:'date-time'},{type:'null'}]},
  })}},async(request,reply)=> {
    const actor=await admin(request),data=request.body;
    if (data.expiresAt && Date.parse(data.expiresAt)<=Date.now()+60_000) fail(400,'Expiration must be at least one minute in the future.');
    const key=newAccessKey(),id=randomUUID();
    await repo.query('SELECT access_manage($1,$2,$3,$4,$5::jsonb)',[actor.sub,actor.deviceId,actor.sid,'create',JSON.stringify({
      ...data,id,label:data.label.trim(),hash:accessHash(key),prefix:key.slice(0,14),
    })]);
    return reply.code(201).send({id,key});
  });
  for (const action of ['revoke','reset-devices']) app.post('/api/admin/access-keys/:keyId/'+action,{
    preHandler:rate('access-admin-write',20),schema:{params:object({keyId:uuid})},
  },async request=> {
    const actor=await admin(request);
    await repo.query('SELECT access_manage($1,$2,$3,$4,$5::jsonb)',[actor.sub,actor.deviceId,actor.sid,action,JSON.stringify({id:request.params.keyId})]);
    return {ok:true};
  });
}
