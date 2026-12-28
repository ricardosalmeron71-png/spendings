// Recibe los avisos aunque la app esté cerrada y abre siempre la versión más nueva.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// La página se pide sin usar la copia que guarda el navegador: una copia vieja apunta a archivos que ya no existen
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate' || e.request.url.includes('revisar.html')) return;
  e.respondWith(fetch(self.registration.scope, { cache: 'no-cache' }).then((r) => (r.ok ? r : fetch(e.request)), () => fetch(e.request)));
});

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data.json();
  } catch {}
  e.waitUntil(
    self.registration.showNotification(d.title || 'spendings$$', {
      body: d.body || '',
      tag: d.tag,
      icon: 'icon-192.png',
      badge: 'badge-96.png',
      data: { screen: d.screen || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const screen = String(e.notification.data?.screen || '/');
  const scope = self.registration.scope;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.startsWith(scope));
      if (!open) return self.clients.openWindow(scope + '?open=' + encodeURIComponent(screen));
      open.postMessage({ screen });
      return open.focus();
    }),
  );
});
