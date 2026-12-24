// ─────────────────────────────────────────────────────────────────────────────────────────────
//  Un pago = UN correo al proveedor (24-dic). Con mala señal la app (o el navegador, solo) repite la llamada y el
//  proveedor recibía dos correos iguales. Dos frenos, sin tabla nueva:
//    1. El sello `proveedor_notificado_at`: si TODAS las facturas del lote ya se avisaron después de pagarse y hace
//       menos de 24 h, la repetición no manda nada. Con una sola sin avisar, sale el correo del lote ENTERO.
//    2. Idempotency-Key de Resend, para lo que el sello no alcanza a ver (dos llamadas a la vez, o murió antes de sellar):
//       misma clave y mismo cuerpo dentro de 24 h → Resend devuelve la respuesta original y no manda otro; todavía en
//       curso → 409 `concurrent_idempotent_requests`; misma clave con otro cuerpo → 409 `invalid_idempotent_request`.
//       https://resend.com/docs/dashboard/emails/idempotency-keys (leído el 24-dic-2026; clave de 1 a 256 caracteres).
//  La clave = ids del lote (ordenados) + el cuerpo EXACTO. Los ids van porque dos facturas distintas pueden dar el mismo
//  correo (mismo monto y día, sin referencia); el cuerpo, porque corregir un dato (p. ej. el correo) tiene que poder salir.
//  Reenvío pedido por una persona: trae `reenvio` (un uuid por pedido), que cambia la clave: sale siempre, una vez.
//  Sin red ni Deno (el fetch entra por parámetro): lo usan index.ts y las pruebas (vitest).
// ─────────────────────────────────────────────────────────────────────────────────────────────
import { momentoDelPago, type EdicionMovimiento, type MovimientoPago } from './pago.ts'

/** Lo que dura una clave en Resend. Dentro de este plazo, una repetición sin `reenvio` no es un pedido nuevo. */
export const VENTANA_MS = 24 * 60 * 60 * 1000
/** Esperas entre intentos cuando no se sabe si salió: siempre con la MISMA clave, así que insistir no duplica. */
export const ESPERAS_MS = [1000, 2000, 4000]
const TOPE_MS = 10_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `reenvio` del cuerpo de la llamada: ausente = automático (o la app anterior). Con otra cosa que no sea uuid, error. */
export function reenvioDelCuerpo(body: unknown): { reenvio: string | null } | { error: string } {
  const r = (body && typeof body === 'object' ? body as { reenvio?: unknown } : {}).reenvio
  if (r === undefined || r === null) return { reenvio: null }
  if (typeof r !== 'string' || !UUID.test(r)) return { error: 'Pedido de reenvío inválido' }
  return { reenvio: r.toLowerCase() }
}

/**
 * ¿Hay que mandar? `sufijo` distingue en la clave un pedido nuevo de una repetición.
 * Un sello anterior al último pago (se deshizo y se volvió a pagar) no cuenta. Con todo avisado hace 24 h o más y sin
 * `reenvio`, es el «Reenviar» de la app anterior: sale, y el sello viejo en la clave evita que salga dos veces.
 */
export function decidirEnvio(lote: MovimientoPago[], edits: EdicionMovimiento[], ahora: string, reenvio: string | null):
  { enviar: true; sufijo: string } | { enviar: false } {
  if (reenvio) return { enviar: true, sufijo: `-reenvio-${reenvio}` }
  const sellos = lote.map((m) => {
    const sello = Date.parse(m.proveedor_notificado_at ?? '')
    return sello >= Date.parse(momentoDelPago(m, edits, ahora).iso) ? sello : NaN
  })
  if (sellos.some((s) => Number.isNaN(s))) return { enviar: true, sufijo: '' }
  const ultimo = Math.max(...sellos)
  return Date.parse(ahora) - ultimo < VENTANA_MS ? { enviar: false } : { enviar: true, sufijo: `-tras-${ultimo}` }
}

export interface Correo { from: string; to: string[]; subject: string; html: string }

export async function claveDelPago(ids: string[], cuerpo: string, sufijo: string): Promise<string> {
  const datos = new TextEncoder().encode(`${[...ids].sort().join(',')}\n${cuerpo}`)
  const huella = [...new Uint8Array(await crypto.subtle.digest('SHA-256', datos))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `pago-${huella}${sufijo}`
}

/** `salio` solo si Resend confirmó con el id del correo. `sinConfirmar` = puede haber salido: no se sella ni se da por enviado. */
export type Resultado = { salio: true; id: string } | { salio: false; sinConfirmar: boolean; error: string }

export async function enviarUnaVez(
  p: { apiKey: string; correo: Correo; ids: string[]; sufijo: string },
  pedir: (url: string, init: RequestInit) => Promise<Response>,
  esperar: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<Resultado> {
  const body = JSON.stringify(p.correo)
  const headers = {
    'Authorization': `Bearer ${p.apiKey}`, 'Content-Type': 'application/json',
    'Idempotency-Key': await claveDelPago(p.ids, body, p.sufijo),
  }
  for (let i = 0; ; i++) {
    let error: string
    try {
      const res = await pedir('https://api.resend.com/emails', { method: 'POST', headers, body, signal: AbortSignal.timeout(TOPE_MS) })
      const d = await res.json().catch(() => ({})) as { id?: unknown; name?: unknown }
      if (res.ok && typeof d.id === 'string' && d.id) return { salio: true, id: d.id }
      error = `Resend ${res.status}: ${JSON.stringify(d)}`
      // Un rechazo claro (dirección mala, clave de API, otro cuerpo con la misma clave) no se arregla insistiendo.
      const dudoso = res.ok || res.status >= 500 || res.status === 429 || d.name === 'concurrent_idempotent_requests'
      if (!dudoso) return { salio: false, sinConfirmar: false, error }
    } catch (e) {
      error = `Resend sin respuesta: ${String(e)}`   // pudo haber salido: el reintento con la misma clave lo aclara
    }
    if (i >= ESPERAS_MS.length) return { salio: false, sinConfirmar: true, error }
    await esperar(ESPERAS_MS[i])
  }
}
