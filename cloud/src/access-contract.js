export const ACCESS_ISSUER = 'https://zhckt-api.vercel.app';
export const ACCESS_AUDIENCE = 'zhckt-studio';
export const OFFLINE_SECONDS = 24 * 60 * 60;
export const UUID_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
export function validAccessClaims(p, deviceId) {
  const uuid = new RegExp(UUID_PATTERN);
  return uuid.test(p.sub ?? '') && uuid.test(p.deviceId ?? '') && (!deviceId || p.deviceId === deviceId) &&
    /^[A-Za-z0-9_-]{43}$/.test(p.sid ?? '') && ['admin', 'operator'].includes(p.role) &&
    typeof p.label === 'string' && p.label.length <= 80 && Number.isInteger(p.iat) &&
    Number.isInteger(p.exp) && p.exp > p.iat && p.exp - p.iat <= OFFLINE_SECONDS;
}
