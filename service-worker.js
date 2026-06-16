/* ============================================================
   GEMBA NOTES — Service Worker
   Cachea el app shell (rutas RELATIVAS) para que la PWA sea
   instalable y funcione sin conexión.
   ============================================================ */

const CACHE_NAME = 'gemba-notes-v5';

// Rutas relativas al scope del SW → funciona en cualquier subcarpeta
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  // Dependencias CDN (necesarias para exportar a Word sin conexión)
  'https://unpkg.com/docx@8.5.0/build/index.umd.js',
  'https://cdnjs.cloudflare.com/ajax/libs/FileSaver.js/2.0.5/FileSaver.min.js'
];

// Instalación: precachear el shell
// IMPORTANTE: cache:'reload' fuerza ir a la RED, saltándose la caché HTTP del
// navegador. Sin esto, al actualizar la app el service worker puede precachear
// una versión ANTIGUA de app.js (GitHub Pages la sirve con max-age=600) y la
// app queda mezclada: index nuevo + código viejo.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

// Activación: limpiar cachés antiguas
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

// Fetch: cache-first con actualización a red como fallback
self.addEventListener('fetch', (event) => {
  // Solo GET; el resto pasa directo a la red
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          // Cachear en caliente las respuestas válidas del mismo origen
          if (response && response.status === 200 && event.request.url.startsWith(self.location.origin)) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => {
          // Sin red y sin caché: para navegaciones, devolver el index
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
        });
    })
  );
});
