import Fastify from 'fastify';
import { createCloudApp } from './api.js';
// Vercel's Fastify adapter detects this listener; no WebSocket, browser or SQLite runtime here.
const app = createCloudApp({fastifyFactory:Fastify});
app.listen({port:Number(process.env.PORT ?? 3001)}).catch(() => {
  console.error('Cloud API listener failed');
  process.exitCode=1;
});
