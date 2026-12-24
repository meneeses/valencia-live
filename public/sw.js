/**
 * Lets the app open without a connection, in the metro for example. Live data is never kept here:
 * /api and the other hosts go straight to the network, and the app itself deals with their failures.
 */
const CACHE = 'valencia-live-1';
/** Each new version of the app brings new files with new names. The oldest ones go. */
const MOST_FILES = 260;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE && name.startsWith('valencia-live-')) await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);

async function keep(request, response) {
  if (!response.ok || response.type !== 'basic') return;
  const cache = await caches.open(CACHE);
  await cache.put(request, response);
  const kept = await cache.keys();
  for (const old of kept.slice(0, Math.max(0, kept.length - MOST_FILES))) await cache.delete(old);
}

/** The newest there is, and the last one that arrived when there is no connection. */
async function fresh(event, request, key = request) {
  try {
    const response = await fetch(request);
    event.waitUntil(keep(key, response.clone()));
    return response;
  } catch (error) {
    const kept = await caches.match(key);
    if (kept) return kept;
    throw error;
  }
}

/** Files that never change under the same name. */
async function kept(event, request) {
  const found = await caches.match(request);
  if (found) return found;
  const response = await fetch(request);
  event.waitUntil(keep(request, response.clone()));
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/api/')) return;
  const root = new URL('./', self.location.href).pathname;
  if (request.mode === 'navigate') event.respondWith(fresh(event, request, root));
  else if (url.pathname.startsWith(`${root}assets/`)) event.respondWith(kept(event, request));
  else event.respondWith(fresh(event, request));
});
