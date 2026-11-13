import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function dpapi(action, data) {
  if (process.platform!=='win32') throw new Error('Persistent access sessions require Windows DPAPI.');
  return new Promise((resolve,reject)=> {
    const child=spawn(join(process.env.SystemRoot ?? 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoLogo','-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('../scripts/protect-session.ps1',import.meta.url))],
      {windowsHide:true,stdio:['pipe','pipe','pipe']});
    const chunks=[];let size=0;
    const timer=setTimeout(()=>{child.kill();reject(new Error('Secure session storage timed out.'));},8000);
    child.stdout.on('data',chunk=>{size+=chunk.length;if(size>32_768)child.kill();else chunks.push(chunk);});
    child.stderr.resume();
    child.on('error',()=>{clearTimeout(timer);reject(new Error('Secure session storage is unavailable.'));});
    child.on('close',code=>{clearTimeout(timer);if(code===0)resolve(Buffer.from(Buffer.concat(chunks).toString().trim(),'base64'));else reject(new Error('Cannot read or write the Windows-protected access session.'));});
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify({action,data:Buffer.from(data).toString('base64')}));
  });
}
export function createAccessStore(path=fileURLToPath(new URL('../data/access-session.bin',import.meta.url))) {
  return {
    async load() {
      let bytes;try {bytes=await readFile(path);} catch(error) {if(error.code==='ENOENT')return null;throw error;}
      return JSON.parse((await dpapi('unprotect',bytes)).toString('utf8'));
    },
    async save(value) {
      const bytes=await dpapi('protect',JSON.stringify(value));
      await mkdir(dirname(path),{recursive:true});
      await writeFile(path+'.tmp',bytes,{mode:0o600});await rename(path+'.tmp',path);
    },
  };
}
