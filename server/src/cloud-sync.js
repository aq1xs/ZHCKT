import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, hash, projectTournament } from '../../cloud/src/model.js';
import { normalizeDocument, wireDocument } from '../../cloud/src/validation.js';

export const cloudConfigPath = fileURLToPath(new URL('../data/cloud-sync.json',import.meta.url));
const defaultStatePath = fileURLToPath(new URL('../data/cloud-sync-state.json',import.meta.url));
function readJson(path, fallback) { try { return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')); } catch(error) { if(error.code==='ENOENT') return fallback; throw error; } }
function saveJson(path,value) {
  mkdirSync(dirname(path),{recursive:true}); const temp=path+'.tmp';
  writeFileSync(temp,JSON.stringify(value,null,2),{mode:0o600}); renameSync(temp,path);
}
export function cloudDocument(db, tournamentIds, featuredTournamentId) {
  const players=db.prepare('SELECT id,nickname FROM players ORDER BY id').all();
  const tournaments=tournamentIds.map(id=> {
    const t=db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
    // Missing allowlisted tournaments are an error, never an implicit remote deletion.
    if(!t) throw new Error('A published tournament is missing locally. Review cloud-sync.json.');
    const participants=db.prepare('SELECT p.id,p.nickname,tp.slot FROM participants tp JOIN players p ON p.id=tp.player_id WHERE tp.tournament_id=? ORDER BY tp.slot,p.id').all(id);
    const games=db.prepare('SELECT * FROM games WHERE tournament_id=? ORDER BY match_id,number').all(id);
    return projectTournament(t,participants,games);
  });
  // Publish only players belonging to explicitly allowlisted tournaments, not future test profiles.
  const ids=new Set(tournaments.flatMap(t=>t.participants.map(p=>p.id)));
  return wireDocument({schemaVersion:1,...(featuredTournamentId!==undefined?{featuredTournamentId}:{}),players:players.filter(p=>ids.has(p.id)),tournaments});
}

export function createCloudPublisher({db,configPath=cloudConfigPath,config=readJson(configPath,null),statePath=defaultStatePath,
  fetchImpl=fetch,intervalMs=10_000}={}) {
  let timer, running, stopped=false,queue=Promise.resolve();
  config=config?structuredClone(config):null;
  const state=readJson(statePath,{version:0,contentHash:'',lastSuccess:null});
  if(state.contentHash && !state.tournamentIds)state.tournamentIds=[...(config?.tournamentIds??[])];
  const status={enabled:Boolean(config?.enabled),origin:config?.origin??null,lastSuccess:state.lastSuccess??null,
    version:state.version??0,pending:false,error:null};
  const view=()=>({...status,tournamentIds:[...(state.tournamentIds??[])],queuedTournamentIds:[...(config?.tournamentIds??[])],
    featuredTournamentId:state.featuredTournamentId??null,requestedFeaturedTournamentId:config?.featuredTournamentId??null});
  if(!status.enabled) return {status:view,start(){},async tick(){},async stop(){},publishTournament(){fail(503,'Cloud publication is disabled.');}};
  const url=new URL(config.origin);
  if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash || url.pathname!=='/' || !/^[A-Za-z0-9_-]{43}$/.test(config.publishToken??'') || !Array.isArray(config.tournamentIds) || !config.tournamentIds.length) throw new Error('Invalid cloud publisher configuration.');
  async function request(path,options={}) {
    const response=await fetchImpl(new URL(path,url),{...options,redirect:'error',signal:AbortSignal.timeout(20_000),
      headers:{Authorization:'Bearer '+config.publishToken,...(options.body?{'Content-Type':'application/json'}:{})}});
    if(!response.ok) throw new Error(response.status===409?'Cloud revision conflict. Publication stopped; review the cloud version.':'Cloud request failed ('+response.status+').');
    return response.json();
  }
  async function run() {
    try {
      const document=cloudDocument(db,config.tournamentIds,config.featuredTournamentId),contentHash=hash(document);
      if(contentHash===state.contentHash) {status.pending=false;status.error=null;return;}
      status.pending=true;
      const remote=await request('/api/sync/status');
      if(remote.contentHash!==contentHash && Number(remote.version)!==Number(state.version)) throw new Error('Cloud revision conflict. Publication stopped; review the cloud version.');
      const result=remote.contentHash===contentHash?remote:await request('/api/sync/snapshot',{method:'PUT',body:JSON.stringify({expectedVersion:state.version,document})});
      const next={version:Number(result.version),contentHash,lastSuccess:new Date().toISOString(),
        tournamentIds:[...config.tournamentIds],featuredTournamentId:config.featuredTournamentId??null};
      saveJson(statePath,next);Object.assign(state,next);Object.assign(status,next,{pending:false,error:null});
    } catch(error) {status.error=error.message;status.pending=true;}
  }
  const enqueue=work=>{const next=queue.then(work);queue=next.catch(()=>{});return next;};
  return {
    status:view,
    tick(){if(stopped)return Promise.resolve();return running??=enqueue(run).finally(()=>{running=null;});},
    publishTournament(id){return enqueue(async()=>{
      if(stopped)fail(503,'Cloud publisher is stopped.');
      if(!db.prepare('SELECT id FROM tournaments WHERE id=?').get(id))fail(404,'Tournament not found.');
      const next={...config,tournamentIds:[...new Set([...config.tournamentIds,id])],featuredTournamentId:id};
      // Validate before persisting the publication intent. The retry survives offline/restarts.
      normalizeDocument(cloudDocument(db,next.tournamentIds,id));
      saveJson(configPath,next);config=next;status.pending=true;
      await run();return view();
    });},
    start(){ if(timer||stopped)return; this.tick(); timer=setInterval(()=>this.tick(),intervalMs);timer.unref(); },
    async stop(){stopped=true;clearInterval(timer);await queue;},
    exportPredictions(id){ if(!config.tournamentIds.includes(id)) fail(409,'Tournament is not published.'); return request('/api/admin/tournaments/'+encodeURIComponent(id)+'/predictions/export'); },
  };
}
