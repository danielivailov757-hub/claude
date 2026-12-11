/*
 * Service worker: offline app shell + cached Chart.js and Inter font.
 * The GitHub Actions deploy replaces __BUILD_ID__ with the commit SHA, so every
 * deploy produces a new worker, which the app offers to load with a "Reload" banner.
 * Bump CACHE_VERSION for design or data-layout changes so every phone drops the old cached files.
 * Live crypto prices (Binance / CoinGecko) are not intercepted: they always go to the network.
 */
const CACHE_VERSION = 'v5-crypto-pnl-fixes';
const BUILD = '__BUILD_ID__';
const SHELL = 'ta-shell-' + CACHE_VERSION + '-' + BUILD;
const RUNTIME = 'ta-runtime-' + CACHE_VERSION;
const RUNTIME_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];
const CHART_JS = 'https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.min.js';

const ASSETS = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/styles.css',
  'js/stats.js',
  'js/csv.js',
  'js/bip39-english.js',
  'js/crypto.js',
  'js/accounts.js',
  'js/core.js',
  'js/ui.js',
  'js/prices.js',
  'js/charts.js',
  'js/views/dashboard.js',
  'js/views/trades.js',
  'js/views/add.js',
  'js/views/prop.js',
  'js/views/settings.js',
  'js/views/import.js',
  'js/views/account.js',
  'js/views/crypto.js',
  'js/views/crypto-add.js',
  'js/app.js',
  'js/mc-worker.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      await shell.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })));
      try {
        const cdn = await caches.open(RUNTIME);
        if (!(await cdn.match(CHART_JS))) await cdn.add(new Request(CHART_JS, { mode: 'cors' }));
      } catch (e) {
        /* offline during install: Chart.js is cached on first successful load instead */
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // Drop every cache from older versions (old shell, old 'ta-cdn-v1', etc.)
      await Promise.all(keys.filter((k) => k.startsWith('ta-') && k !== SHELL && k !== RUNTIME).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'VERSION' && event.ports[0]) event.ports[0].postMessage(BUILD);
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL);
        if (req.mode === 'navigate') {
          return (await cache.match('index.html')) || fetch(req);
        }
        return (await cache.match(req, { ignoreSearch: true })) || fetch(req);
      })()
    );
    return;
  }

  if (RUNTIME_HOSTS.includes(url.hostname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
        return res;
      })()
    );
  }
});
