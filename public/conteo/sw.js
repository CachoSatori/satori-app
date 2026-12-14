// Service worker de «Satori Conteo» (14-dic). Alcance: SOLO la carpeta /conteo/ (el de la app grande sigue con el suyo;
// el navegador usa, para cada página, el de alcance más largo: en /conteo/ manda este, en el resto el de la app grande).
// Hecho a mano y chico a propósito (sin precache ni workbox), para no tocar el SW de la app grande ni su aviso R47:
//   · Páginas (navegación) dentro de /conteo/: SIEMPRE la portada de Conteo, red primero y, sin señal, la última
//     guardada. Cualquier ruta /conteo/lo-que-sea abre Conteo (la app vuelve sola a «Contar»).
//   · Archivos de la app (/assets/ con hash en el nombre, íconos de /conteo/): caché primero; nunca cambian de contenido.
//   · Todo lo demás (la base de datos, otros dominios, version.json): directo a la red, nunca de la caché.
// Nada se recarga solo: una versión nueva se toma al volver a abrir la app (la portada es red primero), así que no
// puede llevarse puesto un conteo a medio teclear (lo tecleado vive además en el borrador del aparato).
const CACHE = 'satori-conteo-v1'
const ALCANCE = new URL('./', self.location).pathname          // /satori-app/conteo/ (prod) o /conteo/ (staging)
const BASE = ALCANCE.replace(/conteo\/$/, '')                  // /satori-app/ o /
const PORTADA = ALCANCE                                        // conteo/index.html por índice de carpeta

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.add(new Request(PORTADA, { cache: 'reload' }))).catch(() => {}).then(() => self.skipWaiting()))
})

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('satori-conteo-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()))
})

async function portada() {
  const c = await caches.open(CACHE)
  try {
    const r = await fetch(new Request(PORTADA, { cache: 'no-store' }))
    if (r.ok) { await c.put(PORTADA, r.clone()); return r }
    return (await c.match(PORTADA)) || r
  } catch (err) {
    const g = await c.match(PORTADA)
    if (g) return g
    throw err
  }
}

async function archivo(req) {
  const c = await caches.open(CACHE)
  const g = await c.match(req)
  if (g) return g
  const r = await fetch(req)
  if (r.ok && r.type === 'basic') await c.put(req, r.clone())
  return r
}

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate') {
    if (url.pathname.startsWith(ALCANCE)) e.respondWith(portada())
    return
  }
  const esArchivo = url.pathname.startsWith(BASE + 'assets/') ||
    (url.pathname.startsWith(ALCANCE) && /\.(png|webmanifest)$/.test(url.pathname))
  if (esArchivo) e.respondWith(archivo(req))
})
