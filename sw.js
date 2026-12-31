// Lets the app open without signal. It asks the internet for a newer copy first,
// so your edits show up, and uses the copy on the phone if that is slow or offline.
const CACHE = 'ghost-mode-files-1';
const FILES = [
  './', 'index.html', 'style.css', 'score.js', 'data.js', 'app.js', 'lines.txt',
  'manifest.webmanifest', 'icon-180.png', 'icon-512.png',
];
const PATIENCE = 2500; // milliseconds to wait on a weak signal

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(FILES.map(f => new Request(f, { cache: 'no-cache' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('ghost-mode-files-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;

  const fromNetwork = fetch(request.url, { cache: 'no-cache' }).then(async response => {
    if (response.ok) await (await caches.open(CACHE)).put(request.url, response.clone());
    return response;
  });
  event.waitUntil(fromNetwork.catch(() => {}));

  event.respondWith((async () => {
    const saved = await (await caches.open(CACHE)).match(request.url, { ignoreSearch: true });
    if (!saved) return fromNetwork;
    const tooSlow = new Promise(resolve => setTimeout(() => resolve(saved), PATIENCE));
    return Promise.race([fromNetwork.then(r => r.ok ? r : saved).catch(() => saved), tooSlow]);
  })());
});
