// Pages Function: /api/* → functions/_lib/api.js
//
// (10-nov) /api/salud dice quién contestó (encabezado «x-club-api»):
// · Con el service binding CLUB_API (se carga en el PANEL de Pages → Settings → Bindings; decisión del dueño, 10-nov):
//   /api lo atiende el Worker satori-club-api, que tiene los topes. Sin zona del dominio en Cloudflare (el DNS queda en SiteGround) no hay Workers Routes: el único camino
//   al Worker es este binding. La IP real del cliente la ve ESTA función (Pages es el borde del pedido); se le pasa al
//   Worker en «x-club-ip», sin depender de qué hace Cloudflare con CF-Connecting-IP en un service binding. El Worker
//   marca «x-club-api: worker».
// · Sin el binding: el router corre acá, en Pages, y marca «x-club-api: pages». (12-nov) Pages NO puede tener los topes
//   RL_CREAR y RL_LEER (no admite esos bindings en su configuración; el deploy de cf1a61d falló por eso), así que crear y
//   leer responden 503: falla cerrada. No es un plan A: es la señal de que falta el binding en el panel.
import { manejar } from '../_lib/api.js'
import { HOST_INTERNO, ENCABEZADO_IP } from '../../worker/interno.js'
import { ENCABEZADO_ENTORNO, esSitioDePrueba } from '../../worker/entorno.js'

/** Las respuestas de una función no llevan `_headers`: en el sitio de prueba, el «no me indexes» se pone acá. */
const sinIndexar = r => { const h = new Headers(r.headers); h.set('X-Robots-Tag', 'noindex, nofollow'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }) }

export async function onRequest({ request, env, params }) {
  // (28-dic) Sitio de PRUEBA: contesta SOLO su Worker, que valida el token de Cloudflare Access (worker/acceso.js) antes de mirar nada. Sin el
  // binding no se responde con las variables de Pages: esta función no valida, así que no puede dar datos.
  const prueba = esSitioDePrueba(new URL(request.url).hostname)
  const api = prueba ? env.CLUB_API_STAGING : env.CLUB_API   // cada sitio lee SOLO su binding: el del otro, puesto por error, no hace nada
  if (prueba && typeof api?.fetch !== 'function') {
    return sinIndexar(new Response('{"error":"falta_el_binding_club_api_staging"}', { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }))
  }
  if (api && typeof api.fetch === 'function') {
    const ip = request.headers.get('CF-Connecting-IP') || ''
    const origen = new URL(request.url)
    const h = new Headers(request.headers)
    h.set(ENCABEZADO_IP, ip)
    if (prueba) h.set(ENCABEZADO_ENTORNO, 'staging'); else h.delete(ENCABEZADO_ENTORNO)   // lo pone el sitio, nunca el cliente
    const pedido = new Request(`https://${HOST_INTERNO}${origen.pathname}${origen.search}`,
      { method: request.method, headers: h, body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer() })
    const r = await api.fetch(pedido)
    return prueba ? sinIndexar(r) : r
  }
  const path = Array.isArray(params.path) ? params.path.join('/') : String(params.path || '')
  const r = await manejar(request, env, path)
  const h = new Headers(r.headers)
  h.set('x-club-api', 'pages')
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h })
}
