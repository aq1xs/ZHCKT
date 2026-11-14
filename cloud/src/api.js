import Fastify from 'fastify';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createRepository } from './repository.js';
import { fail, statistics, championStatistics, predictionSummary, points, predictionsOpen, ranks } from './model.js';
import { publishSchema, paramsSchema, pickSchema, editSchema, normalizeDocument } from './validation.js';
import { registerAccess } from './access.js';

const digest = token => createHash('sha256').update(token).digest('hex');
export function createCloudApp({ repository = createRepository(), publishToken = process.env.PUBLISH_TOKEN,
  origins = (process.env.CORS_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean), logger = false,
  vercel = process.env.VERCEL === '1', fastifyFactory = Fastify, signingJwk } = {}) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(publishToken ?? '')) throw new Error('PUBLISH_TOKEN must be a 32-byte base64url secret');
  const app = fastifyFactory({ logger: logger ? { ...(logger===true?{}:logger), redact:['req.headers.authorization','req.body.key','req.body.lease','req.url'] } : false, bodyLimit: 2*1024*1024, requestTimeout: 20_000,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });
  const authorize = async request => {
    const value = request.headers.authorization?.replace(/^Bearer /,'') ?? '';
    if (!timingSafeEqual(Buffer.from(digest(value)),Buffer.from(digest(publishToken)))) fail(401,'Publication authorization required.');
  };
  const privatePick = request => {
    const value = request.headers['x-prediction-token'];
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) fail(401,'Prediction token required.');
    return digest(value);
  };
  const rate = (action, max) => async (request,reply) => {
    // Vercel overwrites x-real-ip at its trusted ingress. Local tests use the socket address.
    const ip = vercel ? String(request.headers['x-real-ip'] ?? request.ip) : request.ip;
    const key = createHmac('sha256',publishToken).update(action + ':' + ip).digest('hex');
    if (!await repository.limit(key,max)) { reply.header('Retry-After','60'); fail(429,'Too many requests. Try again in a minute.'); }
  };
  const state = async () => { const row=await repository.state(); if (!row) fail(503,'Database is not ready.'); return row; };
  const tournament = async id => { const row=await state(), t=row.document.tournaments.find(t => t.id===id); if (!t) fail(404,'Tournament not found.'); return t; };
  app.setErrorHandler((error,request,reply) => {
    const status = /^Z04\d\d$/.test(error.code ?? '') ? Number(error.code.slice(2)) : error.statusCode ?? 500;
    // Never log raw DB errors: driver messages can include SQL, credentials or private values.
    if (status>=500) request.log.error({ code:error.code ?? 'SERVER_ERROR' },'Cloud request failed');
    reply.header('Cache-Control','no-store').header('Vercel-CDN-Cache-Control','no-store').code(status)
      .send({ statusCode:status, message: status>=500 ? 'Service unavailable. Please retry.' : error.message });
  });
  app.addHook('onRequest',async(request,reply) => {
    reply.header('X-Content-Type-Options','nosniff').header('Referrer-Policy','no-referrer')
      .header('Cache-Control','no-store').header('Vercel-CDN-Cache-Control','no-store');
    const origin=request.headers.origin;
    const publicRead=['GET','HEAD'].includes(request.method) && !request.url.includes('/mine') && !request.url.startsWith('/api/admin') && !request.url.startsWith('/api/access') && !request.url.startsWith('/api/sync');
    if (publicRead) reply.header('Access-Control-Allow-Origin','*');
    else if (origin && (origins.includes(origin) || origin === 'https://' + request.headers.host)) reply.header('Access-Control-Allow-Origin',origin).header('Vary','Origin');
    else if (origin) fail(403,'Origin is not allowed.');
    if (request.method==='OPTIONS') return reply.header('Access-Control-Allow-Methods','GET,POST,PUT,OPTIONS')
      .header('Access-Control-Allow-Headers','Authorization,Content-Type,X-Prediction-Token').header('Access-Control-Max-Age','600').code(204).send();
  });
  function cached(reply, value, seconds=30, stale=60) { return reply.header('Cache-Control','public, max-age=0, must-revalidate')
    .header('Vercel-CDN-Cache-Control',`public, s-maxage=${seconds}, stale-while-revalidate=${stale}`).send(value); }
  app.get('/',async()=>({service:'zhckt-cloud',version:1,links:{health:'/health',tournaments:'/api/tournaments',statistics:'/api/stats/players'}}));
  app.get('/health',async()=>({status:(await state())?'ok':'unavailable',service:'zhckt-cloud'}));
  app.get('/api/site',async(request,reply)=>{
    const row=await state(),doc=row.document;
    return cached(reply,{...doc,version:Number(row.version),updatedAt:row.updated_at,
      featuredTournamentId:doc.featuredTournamentId ?? doc.tournaments[0]?.id ?? null},10,0);
  });
  app.get('/api/tournaments',async(request,reply)=>cached(reply,(await state()).document.tournaments.map(t=>({id:t.id,name:t.name,format:t.format,status:t.status,revision:t.revision,eventDate:t.eventDate}))));
  app.get('/api/tournaments/:tournamentId',{schema:{params:paramsSchema}},async(request,reply)=>cached(reply,await tournament(request.params.tournamentId)));
  app.get('/api/stats/players',async(request,reply)=> { const doc=(await state()).document; return cached(reply,statistics(doc.players,doc.tournaments.flatMap(t=>t.games),doc.tournaments.flatMap(t=>t.matches))); });
  app.get('/api/stats/champions',async(request,reply)=>cached(reply,championStatistics((await state()).document.tournaments)));
  app.get('/api/tournaments/:tournamentId/stats',{schema:{params:paramsSchema}},async(request,reply)=> { const t=await tournament(request.params.tournamentId); return cached(reply,statistics(t.participants,t.games,t.matches)); });
  app.get('/api/export',async(request,reply)=>cached(reply,(await state()).document));

  app.get('/api/sync/status',{onRequest:authorize},async()=> { const row=await state(); return {version:Number(row.version),contentHash:row.content_hash,updatedAt:row.updated_at}; });
  app.put('/api/sync/snapshot',{onRequest:authorize,preHandler:rate('publish',30),schema:{body:publishSchema}},async request=> {
    const {document,contentHash}=normalizeDocument(request.body.document);
    const result=await repository.publish(request.body.expectedVersion,contentHash,document);
    await repository.cleanupLimits(); return result;
  });
  const path='/api/tournaments/:tournamentId/predictions';
  app.get(path,{schema:{params:paramsSchema}},async(request,reply)=> { const t=await tournament(request.params.tournamentId); return cached(reply,predictionSummary(t,await repository.predictions(t.id)),10); });
  app.post(path,{preHandler:rate('create',10),schema:{params:paramsSchema,body:pickSchema}},async(request,reply)=> {
    const token=randomBytes(32).toString('base64url');
    const row=await repository.save(request.params.tournamentId,randomUUID(),digest(token),request.body);
    return reply.code(201).send({...row,editToken:token});
  });
  app.get(path+'/mine',{preHandler:rate('own',60),schema:{params:paramsSchema}},async request=> {
    const tokenHash=privatePick(request),t=await tournament(request.params.tournamentId), row=await repository.own(t.id,tokenHash);
    if (!row) fail(404,'Prediction not found.');
    return {...row,open:predictionsOpen(t),points:t.status==='completed'&&t.format==='double'?points(row.playerIds,t.standings):null};
  });
  app.put(path+'/mine',{preHandler:rate('edit',30),schema:{params:paramsSchema,body:editSchema}},async request=>
    repository.save(request.params.tournamentId,null,privatePick(request),request.body,request.body.revision));
  app.get('/api/admin/tournaments/:tournamentId/predictions/export',{onRequest:authorize,schema:{params:paramsSchema}},async request=> {
    const t=await tournament(request.params.tournamentId),rows=await repository.predictions(t.id);
    const names=new Map(t.participants.map(p=>[p.id,p.nickname]));
    return {tournamentId:t.id,tournament:t.name,format:t.format,exportedAt:new Date().toISOString(),participants:t.participants.map(p=>({id:p.id,nickname:p.nickname})),...predictionSummary(t,rows),
      predictions:rows.map(r=>({...r,ranking:r.playerIds.map((id,index)=>({position:index+1,place:ranks[t.format][index],playerId:id,nickname:names.get(id)??id})),points:t.status==='completed'&&t.format==='double'?points(r.playerIds,t.standings):null}))};
  });
  registerAccess(app,{repository,rate,signingJwk});
  return app;
}
