// background service worker for Nivora Assistant
// Minimal - just keeps extension alive, stock DevTools remains untouched
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', () => console.log('[Assistant bg] active'));
