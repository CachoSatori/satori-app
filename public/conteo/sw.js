// Service worker de «Satori Conteo» (14-dic). Alcance: SOLO la carpeta /conteo/ (el de la app grande sigue con el suyo;
// el navegador usa, para cada página, el de alcance más largo: en /conteo/ manda este, en el resto el de la app grande).
// Hecho a mano y chico a propósito (sin precache ni workbox), para no tocar el SW de la app grande ni su aviso R47:
//   · Páginas (navegación) dentro de /conteo/: SIEMPRE la portada de Conteo, red primero y, sin señal, la última
//     guardada. Cualquier ruta /conteo/lo-que-sea abre Conteo (la app vuelve sola a «Contar»).
//   · Archivos de la app (/assets/ con hash en el nombre, íconos de /conteo/): caché primero; nunca cambian de contenido.
//   · (16-dic, menor de #546) Poda: cada portada nueva que llega de la red dice qué archivos usa esta versión
//     (<script src> y <link href> de /assets/). Al instalar se guardan esos (así la primera visita ya abre sin señal) y,
//     cada vez que la portada llega de la red se borran de la caché los /assets/ que ya no nombra. Conteo no tiene
//     partes que se carguen después (todo sale de la portada), así que no se borra nada que la versión nueva use.
//   · Todo lo demás (la base de datos, otros dominios, version.json): directo a la red, nunca de la caché.
// Nada se recarga solo: una versión nueva se toma al volver a abrir la app (la portada es red primero), así que no
// puede llevarse puesto un conteo a medio teclear (lo tecleado vive además en el borrador del aparato).
const CACHE = 'satori-conteo-v1'
const ALCANCE = new URL('./', self.location).pathname          // /satori-app/conteo/ (prod) o /conteo/ (staging)
const BASE = ALCANCE.replace(/conteo\/$/, '')                  // /satori-app/ o /
const PORTADA = ALCANCE                                        // conteo/index.html por índice de carpeta

/** Caminos de /assets/ que nombra la portada (script, modulepreload, css). Sin hash raro: solo lo que está en el HTML. */
function assetsDe(html) {
  const s = new Set()
  const re = /(?:src|href)="([^"]+)"/g
  let m
  while ((m = re.exec(html)) !== null) {
    const p = new URL(m[1], self.location).pathname
    if (p.startsWith(BASE + 'assets/')) s.add(p)
  }
  return s
}

/** Borra de la caché los /assets/ que la portada nueva ya no usa. Sin ninguno en la portada (HTML raro), no borra nada. */
async function podar(c, usados) {
  if (usados.size === 0) return
  for (const req of await c.keys()) {
    const p = new URL(req.url).pathname
    if (p.startsWith(BASE + 'assets/') && !usados.has(p)) await c.delete(req)
  }
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE)
    const r = await fetch(new Request(PORTADA, { cache: 'reload' }))
    if (!r.ok) return
    const html = await r.clone().text()
    await c.put(PORTADA, r)
    // los archivos de esta versión, para que la app abra sin señal desde la primera visita (si uno falla, se baja al usarlo)
    await Promise.all([...assetsDe(html)].map(p => c.add(new Request(p, { cache: 'reload' })).catch(() => {})))
  })().catch(() => {}).then(() => self.skipWaiting()))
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
    if (r.ok) {
      const html = await r.clone().text()
      await c.put(PORTADA, r.clone())
      await podar(c, assetsDe(html)).catch(() => {})   // deploy nuevo: fuera lo de la versión anterior (misma portada: no borra nada)
      return r
    }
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
