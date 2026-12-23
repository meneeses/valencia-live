import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Vercel serves from '/', GitHub Pages from '/valencia-live/': set BASE_PATH for the latter.
const base = process.env.BASE_PATH ?? '/';

// Social networks need an absolute image URL, so the deploy says where it will live.
const siteUrl = process.env.SITE_URL ?? '';

export default defineConfig({
  base,
  plugins: [
    react(),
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
