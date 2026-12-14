// Social Desk Management: makes the dashboard installable as an app. It caches nothing: every page
// and every record always comes from your server, so nothing private is kept on the device by this file.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
