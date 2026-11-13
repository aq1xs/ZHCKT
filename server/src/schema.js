export const text = (maxLength, minLength = 1) => ({
  type: 'string', minLength, maxLength, pattern: '\\S',
});
export const choice = (...values) => ({ type: typeof values[0], enum: values });
export const object = (properties, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
});
export const id = { type: 'string', format: 'uuid' };
export const revision = { type: 'integer', minimum: 0 };
export const tournamentParams = object({ tournamentId: id });
export const gameFields = {
  winnerId: id,
  championA: text(80),
  championB: text(80),
  reason: choice('first_blood', '100_cs', 'first_tower'),
  durationSeconds: { type: ['integer', 'null'], minimum: 0 },
};
export const requiredGameFields = ['winnerId', 'championA', 'championB', 'reason'];
export const webLink = { type: 'string', maxLength: 2048, format: 'uri', pattern: '^https?://' };

export function fail(statusCode, message) {
  throw Object.assign(new Error(message), { statusCode });
}
