// Worker de retirada: ninguna caché de HTML, API, sesión ni recursos de la aplicación.
// La red atiende todas las peticiones (sin handler fetch). Se publica en la misma URL
// para que las instalaciones antiguas lo reciban aunque el registro esté desactivado.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('devs-erp-pos-')) await caches.delete(key);
    await self.clients.claim();
    await self.registration.unregister();
  })());
});
