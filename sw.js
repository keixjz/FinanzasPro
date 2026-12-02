// Service worker: red primero, caché como respaldo offline.
// version.json y las APIs de tasas nunca se cachean: siempre deben reflejar el estado real.
const CACHE_NAME = 'kontakei-shell-v15';

const APP_SHELL = [
    './',
    './index.html',
    './style.css',
    './script.js',
    './updater.js',
    './manifest.json',
    './favicon.ico',
    './favicon.svg',
    './icon-192.png',
    './icon-512.png',
    './icon-maskable-192.png',
    './icon-maskable-512.png'
];

// Recursos externos que también deben estar disponibles sin conexión.
const EXTRA_ASSETS = [
    'https://cdn.jsdelivr.net/npm/chart.js',
    'https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap'
];

const NO_CACHE = [
    'version.json',
    'dolarvzla.com',
    'cromstudio.com.ve',
    'dolarapi.com'
];

function shouldSkipCaching(url) {
    return NO_CACHE.some(fragment => url.href.includes(fragment));
}

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(async (cache) => {
                await cache.addAll(APP_SHELL);
                await Promise.all(EXTRA_ASSETS.map(url =>
                    cache.add(new Request(url, { mode: 'cors' })).catch(() => null)
                ));
            })
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);

    if (url.pathname.endsWith('/version.json')) {
        event.respondWith(fetch(request));
        return;
    }

    if (url.origin !== self.location.origin) {
        if (shouldSkipCaching(url)) return;

        event.respondWith(
            fetch(request)
                .then((response) => {
                    if (response && (response.status === 200 || response.type === 'opaque')) {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                    }
                    return response;
                })
                .catch(async () => (await caches.match(request)) || new Response('', { status: 503 }))
        );
        return;
    }

    if (request.mode === 'navigate') {
        event.respondWith(
            fetch(request)
                .then((response) => {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
                    return response;
                })
                .catch(() => caches.match('./index.html'))
        );
        return;
    }

    event.respondWith(
        fetch(request)
            .then((response) => {
                if (response && response.status === 200) {
                    const copy = response.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                }
                return response;
            })
            .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
    );
});
