// Service worker de Pase al Baño: guarda la app en el dispositivo para que abra sin internet.
// Al publicar una versión nueva, cambia el número de VERSION para que los dispositivos la descarguen.
const VERSION = 'pase-al-bano-v7';
const EXTERNOS = 'pase-al-bano-externos';
const ARCHIVOS = [
  './',
  './index.html',
  './app.js',
  './nube.js',
  './manifest.webmanifest',
  './icons/v2-favicon.svg',
  './icons/v2-icon-192.png',
  './icons/v2-icon-512.png',
  './icons/v2-icon-maskable-512.png',
  './icons/v2-apple-touch-icon.png'
];
// Bibliotecas de otros sitios que la app usa (tipografías, PDF y conexión con Firebase).
const HOSTS_EXTERNOS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', 'www.gstatic.com'];

self.addEventListener('install', e => {
  // cache:'reload' evita guardar una copia vieja que el navegador tuviera a la mano.
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(claves => Promise.all(claves.filter(k => k !== VERSION && k !== EXTERNOS).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// En un wifi sin salida a internet las peticiones no fallan: se quedan esperando.
// Por eso ninguna espera a la red más de unos segundos.
const conTiempo = (promesa, ms) => Promise.race([promesa, new Promise((_, mal) => setTimeout(() => mal(new Error('sin respuesta')), ms))]);
// Solo se guarda una respuesta que de verdad vino del sitio: un wifi con página de acceso
// responde con su propia página, y esa no debe reemplazar a la app.
const esPropia = res => res && res.ok && !res.redirected && res.type === 'basic';
const deVersion = url => caches.open(VERSION).then(c => c.match(url));
// Busca la página en cualquier copia guardada (también la de una versión anterior).
const paginaGuardada = () => deVersion('./index.html')
  .then(r => r || caches.match('./index.html', { ignoreSearch: true }))
  .then(r => r || caches.match('./', { ignoreSearch: true }));
// Si no hay copia y tampoco red, explica qué hacer en lugar del error del navegador.
const sinCopia = () => new Response(`<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Pase al Baño</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#EDF1EE;color:#1C2B26;font:17px/1.5 system-ui,sans-serif;padding:24px;box-sizing:border-box}
main{max-width:440px;background:#fff;border-radius:18px;padding:28px;box-shadow:0 6px 24px rgba(0,0,0,.08)}h1{margin:0 0 8px;font-size:22px;color:#1C4A3E}
button{margin-top:16px;font:inherit;font-weight:700;border:0;border-radius:12px;padding:12px 20px;background:#1C4A3E;color:#fff}</style></head>
<body><main><h1>Falta un paso para usarla sin internet</h1>
<p>Este equipo todavía no tiene guardada la app. Conéctalo a internet, ábrela una vez y espera unos segundos. Desde ese momento abre sin conexión.</p>
<p>Tus registros no se han perdido.</p>
<button onclick="location.reload()">Reintentar</button></main></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // La página siempre sale de la copia guardada: abre al instante, con o sin internet.
  // Las versiones nuevas llegan cuando cambia este archivo (VERSION).
  if (req.mode === 'navigate') {
    e.respondWith(
      paginaGuardada()
        .then(r => r || conTiempo(fetch(req), 8000).then(res => {
          // Si la descarga funcionó, la guarda para la próxima vez sin internet.
          if (esPropia(res) && (res.headers.get('content-type') || '').includes('html')) {
            const copia = res.clone();
            caches.open(VERSION).then(c => c.put('./index.html', copia));
          }
          return res;
        }))
        .catch(() => null)
        .then(r => r || sinCopia())
    );
    return;
  }

  // Configuración de Firebase: primero la red (para recibir cambios), pero sin esperar de más.
  if (url.origin === self.location.origin && url.pathname.endsWith('/firebase-config.txt')) {
    e.respondWith(
      conTiempo(fetch(req), 4000)
        .then(res => {
          const tipo = res.headers.get('content-type') || '';
          if (!esPropia(res) || tipo.includes('html')) throw new Error('respuesta ajena');
          const copia = res.clone();
          caches.open(VERSION).then(c => c.put(url.href, copia));
          return res;
        })
        .catch(() => deVersion(url.href).then(r => r || new Response('', { status: 404 })))
    );
    return;
  }

  // Archivos propios: primero la copia guardada.
  if (url.origin === self.location.origin) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || conTiempo(fetch(req), 8000).then(res => {
      // Si la copia se había borrado, la vuelve a guardar.
      if (esPropia(res) && ARCHIVOS.includes('.' + url.pathname.slice(self.registration.scope.length - url.origin.length - 1))) {
        const copia = res.clone();
        caches.open(VERSION).then(c => c.put(req, copia));
      }
      return res;
    })).catch(() => Response.error()));
    return;
  }

  // Bibliotecas externas con versión fija: se guardan la primera vez que se descargan.
  if (HOSTS_EXTERNOS.includes(url.hostname)) {
    e.respondWith(
      caches.open(EXTERNOS).then(c => c.match(req).then(r => r || conTiempo(fetch(req), 6000).then(res => {
        if (res.ok || res.type === 'opaque') c.put(req, res.clone());
        return res;
      }))).catch(() => Response.error())
    );
  }
});

// Al tocar un aviso del sistema, vuelve a la app.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(lista => {
    const abierta = lista.find(c => 'focus' in c);
    return abierta ? abierta.focus() : self.clients.openWindow('./');
  }));
});
