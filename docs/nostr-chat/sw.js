const CACHE = 'zellous-shell-v1';
const PINNED = /^https:\/\/cdn\.jsdelivr\.net\/(gh\/[^/]+\/[^/@]+@[0-9a-f]{40}\/|npm\/(@[^/]+\/)?[^/@]+@\d+\.\d+\.\d+)/;
const ours = (url) => url.origin === self.location.origin;
const keyOf = (url) => (ours(url) ? url.origin + url.pathname : url.href);

const keep = async (url, response) => {
  if (response.ok && response.status === 200) await (await caches.open(CACHE)).put(keyOf(url), response.clone());
  return response;
};
const held = async (url) => (await caches.open(CACHE)).match(keyOf(url));

const fromNetwork = async (request, url) => {
  try {
    return await keep(url, await fetch(request));
  } catch (error) {
    const copy = await held(url);
    if (copy) return copy;
    throw error;
  }
};
const buildOf = (href) => (new URL(href).pathname.match(/\/b\/([0-9a-f]{12})\//) || [])[1];
const dropOtherBuilds = async (cache, urls) => {
  const running = urls.map(buildOf).find(Boolean);
  if (!running) return;
  for (const request of await cache.keys()) if (buildOf(request.url) && buildOf(request.url) !== running) await cache.delete(request);
};

const fromCache = async (request, url) => (await held(url)) || keep(url, await fetch(request));

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('zellous-shell-') && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (ours(url)) event.respondWith(fromNetwork(request, url));
  else if (PINNED.test(url.href)) event.respondWith(fromCache(request, url));
});
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'warm') return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(event.data.urls.map(async (href) => {
      const url = new URL(href);
      if (!(ours(url) || PINNED.test(url.href)) || await cache.match(keyOf(url))) return;
      await keep(url, await fetch(url.href, { mode: 'cors', credentials: 'same-origin' }));
    }));
    await dropOtherBuilds(cache, event.data.urls);
  })().catch((error) => console.warn('[zellous] offline copy incomplete', error)));
});
