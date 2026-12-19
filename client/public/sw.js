// JitsiDeck Service Worker — handles W3C Web Push (iOS 16.4+ Home Screen PWA, Android, Desktop)
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'JitsiDeck',
    body: 'Incoming call',
    url: '/',
    tag: 'jitsideck-push',
    requireInteraction: true,
    callId: '',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      try {
        payload.body = event.data.text() || payload.body;
      } catch {
        // keep default
      }
    }
  }

  const options = {
    body: payload.body,
    icon: '/icon-192.png',
    badge: '/apple-touch-icon.png',
    tag: payload.tag || 'jitsideck-push',
    renotify: true,
    requireInteraction: Boolean(payload.requireInteraction),
    data: {
      url: payload.url || '/',
      callId: payload.callId || '',
    },
  };

  // Always call showNotification inside push handler (strictly required by iOS Safari userVisibleOnly)
  event.waitUntil(self.registration.showNotification(payload.title || 'JitsiDeck', options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.postMessage({
            type: 'jitsideck:push-click',
            url: targetUrl,
            callId: event.notification.data && event.notification.data.callId,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
