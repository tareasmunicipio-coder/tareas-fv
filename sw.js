/* Tareas FV — service worker.
   Sirve para que la web se pueda instalar como app (celular y computadora).
   Siempre busca la versión nueva en internet primero; la copia guardada solo se usa
   si no hay conexión, para mostrar la pantalla en vez de un error.
   No guarda datos: lo que viene de Supabase (tareas, usuarios) nunca pasa por acá. */
const CACHE = 'tareasfv-v10';
const BASE = ['./', 'index.html', 'styles.css', 'config.js', 'app.js', 'herramientas.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/logo-transparente.png', 'icons/favicon.ico', 'personal.js', 'borradores.js', 'archivos.js',
  'icons/membrete-municipio.jpg', 'icons/membrete-franja.jpg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(claves => Promise.all(claves.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;   // Supabase y librerías: directo
  e.respondWith(
    fetch(e.request)
      .then(r => { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
