import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { ACCESS_ISSUER } from '../src/access-contract.js';

const directory=new URL('../../server/data/private/',import.meta.url);
const privatePath=new URL('access-signing-jwk.json',directory),publicPath=new URL('../../server/src/access-public.json',import.meta.url);
if(existsSync(privatePath) || existsSync(publicPath))throw new Error('Signing configuration already exists. Do not overwrite an active signing key.');
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
mkdirSync(directory,{recursive:true});
writeFileSync(privatePath,JSON.stringify(privateKey.export({format:'jwk'})),{flag:'wx',mode:0o600});
writeFileSync(publicPath,JSON.stringify({origin:ACCESS_ISSUER,publicJwk:publicKey.export({format:'jwk'})},null,2)+'\n',{flag:'wx'});
console.log('Signing key saved in server/data/private. Public verification key saved in server/src/access-public.json.');
