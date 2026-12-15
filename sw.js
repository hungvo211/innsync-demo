// Innsync service worker: shows push notifications, also when the app is closed. It caches nothing.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
const open = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });
self.addEventListener('push', e => e.waitUntil((async () => {
  let d = {}; try { d = e.data.json(); } catch {}
  const seen = (await open()).filter(c => c.visibilityState === 'visible');
  seen.forEach(c => c.postMessage({ innsync: 'refresh' }));
  // The open app shows its own pop-up with sound. Safari insists on a system notification for every push.
  const ua = self.navigator.userAgent, safari = /iPhone|iPad|Macintosh/.test(ua) && !/Chrome|Firefox|Edg/.test(ua);
  if (seen.length && !safari && !d.test) return;
  await self.registration.showNotification(d.title || 'Innsync', { body: d.body || '', icon: '/icon-192.png', badge: '/icon-192.png', tag: d.id || 'innsync', renotify: true, vibrate: [200, 100, 200], data: { id: d.id || '' } });
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const id = (e.notification.data || {}).id || '';
  e.waitUntil((async () => {
    const c = (await open())[0];
    if (c) { await c.focus().catch(() => {}); c.postMessage({ innsync: 'open', id }); } else await self.clients.openWindow('/' + (id ? '?n=' + encodeURIComponent(id) : ''));
  })());
});
