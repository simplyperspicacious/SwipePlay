const CACHE_NAME = 'swipeplay-cache-v1';

// Minimal offline shell requirements
const urlsToCache = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './icon.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(urlsToCache))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
        })
      );
    })
  );
  return self.clients.claim();
});

// Network-first strategy for dynamic content like API calls, cache-fallback for assets
self.addEventListener('fetch', event => {
  if (event.request.url.includes('/api/')) return; // Don't cache Serverless API calls
  if (event.request.url.includes('youtube.com')) return; // Don't cache youtube iframes
  
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
