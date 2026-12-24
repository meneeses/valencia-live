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

/** Underground a request can hang for a minute. After this long, what arrived last time will do. */
const PATIENCE_MS = 4_000;
/** Once that happened, nobody should wait as long again for the next file, for a while. */
const LITTLE_PATIENCE_MS = 400;
let slowUntil = 0;

/** The newest there is, or the last one that arrived when there is no connection or hardly any. */
async function fresh(event, request, key = request) {
  const asked = Date.now();
  const coming = fetch(request).then((response) => {
    if (Date.now() - asked < PATIENCE_MS) slowUntil = 0;
    const copy = response.clone();
    event.waitUntil(keep(key, copy));
    return response;
  });
  // Goes on after the old one was shown, so that the next visit has the new one.
  event.waitUntil(coming.catch(() => {}));
  const late = new Promise((resolve) => setTimeout(resolve, asked < slowUntil ? LITTLE_PATIENCE_MS : PATIENCE_MS));
  const first = await Promise.race([coming.catch(() => null), late]);
  if (first) return first;
  slowUntil = Date.now() + 30_000;
  return (await caches.match(key)) ?? coming;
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
