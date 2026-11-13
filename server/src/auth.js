import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
let activeHashes = 0;
async function deriveKey(password, salt, length) {
  if (activeHashes >= 8) throw Object.assign(new Error('Authentication is busy. Please try again later.'), { statusCode: 503 });
  activeHashes++;
  try { return await scryptAsync(password, salt, length); }
  finally { activeHashes--; }
}

export function newSecret() {
  return randomBytes(32).toString('base64url');
}

export function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

export async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await deriveKey(password, salt, 64)).toString('hex');
}

const dummyHash = await passwordHash(newSecret());

export async function validPassword(password, hash = dummyHash) {
  const wellFormed = typeof hash === 'string' && /^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(hash);
  const [salt, key] = (wellFormed ? hash : dummyHash).split(':');
  const derived = await deriveKey(password, salt, 64);
  return timingSafeEqual(Buffer.from(key, 'hex'), derived) && wellFormed;
}
