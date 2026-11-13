import rateLimit from '@fastify/rate-limit';

export const limits = {
  general: { max: 600, timeWindow: 60_000 },
  login: { max: 10, timeWindow: 60_000 },
  organizer: { max: 10, timeWindow: 60_000 },
  predictionCreate: { max: 10, timeWindow: 60_000 },
  predictionEdit: { max: 30, timeWindow: 60_000 },
  predictionRead: { max: 60, timeWindow: 60_000 },
};

export async function registerSecurity(app) {
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer');
    if (request.headers.authorization || request.headers['x-prediction-token'] ||
        request.url.startsWith('/api/auth/')) reply.header('Cache-Control', 'no-store');
  });
  await app.register(rateLimit, {
    ...limits.general, cache: 10_000,
    errorResponseBuilder: () => Object.assign(new Error('Too many requests. Please try again later.'), { statusCode: 429 }),
  });
}
