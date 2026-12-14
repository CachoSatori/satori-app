// «Satori Conteo» (14-dic): la app de conteo instalable, aparte de la app grande. Vive en {BASE}conteo/ con su propio
// HTML, manifiesto, íconos (daruma amarillo) y service worker. Desde acá no se llega a nada más de la app: cualquier
// otra ruta dentro de /conteo/ vuelve a la portada («Contar»), y no hay menú ni links a la app grande.

/** Carpeta de la app de conteo, con la base del build (`/satori-app/` en prod, `/` en staging). */
export const carpetaConteo = (base: string): string => `${base.replace(/\/?$/, '/')}conteo/`

/** Link completo para abrir en la tablet (lo muestra «Aparatos» en la app grande). */
export const linkAppConteo = (origen: string, base: string): string => `${origen}${carpetaConteo(base)}`

/** ¿Hay que volver a la portada? Toda ruta que no sea exactamente la carpeta (o su index.html) vuelve a «Contar». */
export function rutaAVolver(pathname: string, base: string): string | null {
  const c = carpetaConteo(base)
  return pathname === c || pathname === `${c}index.html` ? null : c
}

/** Registra el SW propio de Conteo con alcance SOLO de la carpeta (no pisa el de la app grande). */
export function registrarSwConteo(base: string, sw: Pick<ServiceWorkerContainer, 'register'> | undefined): Promise<unknown> | null {
  if (!sw) return null
  const c = carpetaConteo(base)
  return sw.register(`${c}sw.js`, { scope: c, updateViaCache: 'none' }).catch(() => null)
}

/** Si la ruta no es la portada, la reemplaza por la portada (sin sumar historial). true = volvió. */
export function volverAContar(base: string, loc: Pick<Location, 'pathname'>, hist: Pick<History, 'replaceState'>): boolean {
  const destino = rutaAVolver(loc.pathname, base)
  if (destino === null) return false
  hist.replaceState(null, '', destino)
  return true
}
