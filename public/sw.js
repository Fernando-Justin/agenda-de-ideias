// Service worker da Agenda: abre sem rede com a última versão e
// nunca guarda respostas do Supabase (dados vêm do cache local do
// app e da fila offline, não daqui).
const CACHE = 'agenda-shell-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Supabase e qualquer origem externa: rede direto, sem cache.
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // Navegação: rede primeiro, casca guardada sem rede.
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('/index.html', copy));
          return response;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }
  // Arquivos com hash do build: cache primeiro, rede completa.
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })),
  );
});
