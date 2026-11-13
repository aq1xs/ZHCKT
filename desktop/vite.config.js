import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  build: { rollupOptions: { input: Object.fromEntries(['index', 'overlay', 'camera', 'nickname'].map(name =>
    [name, fileURLToPath(new URL('./' + name + '.html', import.meta.url))])) } },
  server: {
    watch: { ignored: ['**/src-tauri/**', '**/.cargo-cache/**', '**/.rustup/**'] },
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': process.env.ZHCKT_API_TARGET ?? 'http://127.0.0.1:3000',
      '/health': process.env.ZHCKT_API_TARGET ?? 'http://127.0.0.1:3000',
      '/ws': { target: process.env.ZHCKT_API_TARGET ?? 'http://127.0.0.1:3000', ws: true },
      '/studio-ws': { target: process.env.ZHCKT_API_TARGET ?? 'http://127.0.0.1:3000', ws: true },
      '/overlay': { target: process.env.ZHCKT_API_TARGET ?? 'http://127.0.0.1:3000', bypass: req => req.url.startsWith('/overlay.html') ? req.url : undefined },
      '/bluebottle': { target: process.env.ZHCKT_BLUEBOTTLE_TARGET ?? 'http://127.0.0.1:58871',
        rewrite: path => path.replace(/^\/bluebottle/, '') },
    },
  },
});
