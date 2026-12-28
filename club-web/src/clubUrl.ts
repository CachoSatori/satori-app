/**
 * (09-nov, auditoría) Validación del dominio público del Club (`VITE_CLUB_URL`). Módulo sin `import.meta.env` para que
 * lo usen también `vite.config.ts` (frena el build de producción) y las pruebas.
 */
const RE_CLUB_URL = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i

/** `https://…` sin barra final, o null si falta o está mal formada. */
export function clubUrlValida(env: string | undefined): string | null {
  const v = (env ?? '').trim().replace(/\/+$/, '')
  return RE_CLUB_URL.test(v) ? v : null
}

export const ERROR_SIN_CLUB_URL =
  'club-web: falta VITE_CLUB_URL (o no es https://<dominio> sin ruta). En producción no se arranca con el origen: ' +
  'los QR y links del Club saldrían con el dominio equivocado. Cargarla en Cloudflare Pages → Settings → Variables.'

/**
 * (28-dic) Sitio de PRUEBA (docs/club-satori/PORTAL-STAGING.md). Misma regla que `esSitioDePrueba` de worker/entorno.js: el build no
 * importa nada del Worker; que digan lo mismo lo cuida worker/entorno.test.mjs.
 */
export const esUrlDePrueba = (url: string | undefined): boolean => {
  try { return /(^|\.)satori-club-staging(-[a-z0-9]+)?\.pages\.dev$/.test(new URL(url ?? '').hostname) } catch { return false }
}

/** Frena el build si el proyecto de Pages y `VITE_CLUB_URL` no son del mismo sitio: los QR de uno llevarían al otro. */
export function errorDeSitio(clubUrl: string | undefined, paginasUrl: string | undefined): string | null {
  if (!paginasUrl || esUrlDePrueba(clubUrl) === esUrlDePrueba(paginasUrl)) return null
  return esUrlDePrueba(paginasUrl)
    ? 'club-web: este es el proyecto de PRUEBA y VITE_CLUB_URL no es su dirección. Cargá https://<proyecto de prueba>.pages.dev.'
    : 'club-web: VITE_CLUB_URL es la del sitio de PRUEBA y este no es ese proyecto. Los QR de los clientes saldrían a la prueba.'
}

/** La página del sitio de prueba: franja fija y «PRUEBA» en el título. En el sitio de verdad no cambia ni un byte. */
export function marcarPrueba(html: string, clubUrl: string | undefined): string {
  if (!esUrlDePrueba(clubUrl)) return html
  return html.replace('<title>', '<title>PRUEBA · ').replace('<body>',
    '<body>\n  <div role="note" style="position:sticky;top:0;z-index:99;background:#b3261e;color:#fff;font:700 14px/1.4 system-ui,sans-serif;text-align:center;padding:6px 12px">SITIO DE PRUEBA · no sirve en el restaurante</div>')
}
