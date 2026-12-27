// Recibe los avisos aunque la app esté cerrada. No guarda páginas en caché: siempre se abre la versión más nueva.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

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
