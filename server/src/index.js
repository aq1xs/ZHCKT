import { createApp } from './app.js';
// Production starts with the canonical ZHCKT records only; never reimport demo/source data.
const app = await createApp({ logger: true, cloudSync: true, cloudAuth: true, bluebottleUrl: 'http://127.0.0.1:58871', bluebottleDraftUrl:'ws://127.0.0.1:58869/ws/pre' });
try {
  await app.listen({ host: '127.0.0.1', port: Number(process.env.ZHCKT_PORT ?? 3000) });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exitCode = 1;
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => app.close());
}
