import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRepository } from '../src/repository.js';
import { accessHash, newAccessKey } from '../src/access.js';

const directory=new URL('../../server/data/private/',import.meta.url);
mkdirSync(directory,{recursive:true});
const path=new URL('owner-access-key.txt',directory),key=newAccessKey();
// Write before committing, exclusively: never lose the only plaintext copy or overwrite an existing key.
writeFileSync(path,key+'\n',{flag:'wx',mode:0o600});
try {
  await createRepository().query('SELECT access_bootstrap($1,$2,$3,$4)',[randomUUID(),accessHash(key),key.slice(0,14),'Owner']);
} catch (error) {
  // An uncertain network outcome may already have committed. Keep the file for recovery.
  if (error.code==='Z0409') unlinkSync(path);
  console.error('Bootstrap did not confirm success. Check the private key file and administrator records.');
  process.exitCode=1;
}
if (!process.exitCode) console.log('Administrator created. Key saved privately in server/data/private/owner-access-key.txt');
