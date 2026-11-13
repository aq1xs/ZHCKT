import { mkdirSync, writeFileSync } from 'node:fs';
import { createRepository } from '../src/repository.js';
const repo = createRepository();
// One SQL statement gives a consistent snapshot, including all revisions and hashed edit tokens.
const [backup] = await repo.query(`SELECT now() AS captured_at,
  (SELECT row_to_json(s) FROM published_state s WHERE id=1) AS state,
  (SELECT coalesce(jsonb_agg(h),'[]') FROM published_history h) AS history,
  (SELECT coalesce(jsonb_agg(p),'[]') FROM viewer_predictions p) AS predictions,
  (SELECT coalesce(jsonb_agg(k),'[]') FROM access_keys k) AS access_keys,
  (SELECT coalesce(jsonb_agg(d),'[]') FROM access_devices d) AS access_devices,
  (SELECT coalesce(jsonb_agg(a),'[]') FROM access_audit a) AS access_audit`);
const directory = new URL('../../server/data/backups/',import.meta.url);
mkdirSync(directory,{recursive:true});
const path = new URL('cloud-'+new Date().toISOString().replaceAll(':','-')+'.json',directory);
writeFileSync(path,JSON.stringify(backup,null,2),{mode:0o600});
console.log('Cloud backup saved in server/data/backups.');
