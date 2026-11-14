import { cpSync, mkdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root=fileURLToPath(new URL('.',import.meta.url)),out=join(root,'dist');
mkdirSync(out,{recursive:true});
cpSync(join(root,'public'),out,{recursive:true});
for(const file of ['app.js','art.js','styles.css','public-model.js'])copyFileSync(join(root,'src',file),join(out,file));
console.log('Built public website: assets and code only; data loads from the cloud.');
