import type { IncomingMessage, ServerResponse } from 'node:http';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { createHandler } from './api/live.ts';

// Vercel serves from '/', GitHub Pages from '/valencia-live/': set BASE_PATH for the latter.
const base = process.env.BASE_PATH ?? '/';

// Social networks need an absolute image URL, so the deploy says where it will live.
const siteUrl = process.env.SITE_URL ?? '';

/** Runs the hosting's function inside `vite dev` and `vite preview`, so live trains work at home. */
const handler = createHandler((url, init) => fetch(url, init));
async function serveLive(request: IncomingMessage, response: ServerResponse) {
  const answer = await handler(new Request(`http://localhost${request.url ?? '/'}`, { method: request.method ?? 'GET' }));
  response.writeHead(answer.status, Object.fromEntries(answer.headers));
  response.end(await answer.text());
}

export default defineConfig({
  base,
  plugins: [
    react(),
    {
      name: 'live-proxy',
      configureServer: (server) => void server.middlewares.use('/api/live', serveLive),
      configurePreviewServer: (server) => void server.middlewares.use('/api/live', serveLive),
    },
    {
      name: 'site-url',
      transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', siteUrl || base.replace(/\/$/, '')),
    },
  ],
  server: { port: 5303, strictPort: true },
  preview: { port: 5313, strictPort: true },
  build: { target: 'es2023', chunkSizeWarningLimit: 700 },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
