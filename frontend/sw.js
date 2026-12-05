// sw.js — Service Worker do V8PRO (PWA).
//
// Correções aplicadas nesta versão (cache v3):
// 1. O erro "Failed to execute 'put' on 'Cache': Request method
//    'POST' is unsupported" acontecia porque o cache.put() podia
//    ser chamado com requisições não-GET. O guarda já existia no
//    topo do handler, mas o put() não tinha proteção nenhuma —
//    agora o método é verificado de novo antes do put e qualquer
//    falha de cache é engolida, sem quebrar a resposta.
// 2. Nome do cache subiu para v3, forçando o navegador a descartar
//    o service worker antigo que ainda gerava o erro.
// 3. Só cacheia respostas same-origin (type 'basic'), nunca
//    respostas opacas de CDN.
const CACHE_NAME = 'v8pro-cache-v6';
const urlsToCache = [
  '/',
  '/index.html',
  '/manifest.json',
  '/styles.css',
  '/script.js',
  '/logo-v8.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/firestore-v2.js'
];

// Install Event
self.addEventListener('install', event => {
  self.skipWaiting(); // Force the waiting service worker to become the active service worker.
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        return cache.addAll(urlsToCache);
      })
  );
});

// Activate Event
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.map(cacheName => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName); // Clean old caches
          }
        })
      );
    })
  );
  self.clients.claim();
});

// Fetch Event - Network First Strategy
self.addEventListener('fetch', event => {
  // Ignorar requisições de API, POST, PUT, PATCH, DELETE — só cacheia GET de assets
  if (
    event.request.url.includes('/api/') ||
    event.request.url.includes('/admin/') ||
    event.request.method !== 'GET'
  ) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then(response => {
        // Só cacheia respostas GET válidas e same-origin.
        // O put() é protegido: se o método não for GET ou o cache
        // falhar, a resposta segue normalmente para a página.
        if (response && response.status === 200 && response.type === 'basic') {
          const responseClone = response.clone();
          caches.open(CACHE_NAME)
            .then(cache => {
              if (event.request.method === 'GET') {
                return cache.put(event.request, responseClone);
              }
            })
            .catch(() => { /* cache é opcional — nunca quebra a navegação */ });
        }
        return response;
      })
      .catch(() => {
        // Se a internet falhar, tenta pegar do cache
        return caches.match(event.request);
      })
  );
});
