self.addEventListener('install', () => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const rawRoute = event.notification?.data?.route || 'dashboard';
    const cleanRoute = String(rawRoute).replace(/^#\/?/, '') || 'dashboard';
    const targetHash = `#/${cleanRoute}`;

    event.waitUntil((async () => {
        const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clientList) {
            if ('focus' in client) {
                await client.focus();
                client.postMessage({ type: 'befhue:navigate', route: cleanRoute });
                return;
            }
        }
        if (self.clients.openWindow) {
            await self.clients.openWindow(`/${targetHash}`);
        }
    })());
});
