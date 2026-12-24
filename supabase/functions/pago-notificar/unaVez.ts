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
//  Lo que pide una persona trae una marca (uuid) que cambia la clave: `reenvio` sale siempre, una vez; `intento`, después
//  de un rechazo claro, sale si nadie lo mandó mientras tanto.
//  Sin red ni Deno (el fetch entra por parámetro): lo usan index.ts y las pruebas (vitest).
// ─────────────────────────────────────────────────────────────────────────────────────────────
import { momentoDelPago, type EdicionMovimiento, type MovimientoPago } from './pago.ts'

/** Lo que dura una clave en Resend. Dentro de este plazo, una repetición sin `reenvio` no es un pedido nuevo. */
export const VENTANA_MS = 24 * 60 * 60 * 1000
/** Esperas entre intentos cuando no se sabe si salió: siempre con la MISMA clave, así que insistir no duplica. */
export const ESPERAS_MS = [1000, 2000, 4000]
const TOPE_MS = 10_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Marcas que pone la app cuando lo pide una persona. Sin ninguna = el envío automático (o la app anterior). */
export interface Marcas {
  /** «Reenviar» de algo ya avisado: sale aunque el sello diga que ya salió. */
  reenvio: string | null
  /** Nuevo intento después de un RECHAZO CLARO: cambia la clave, pero si otro ya lo mandó (sello) no sale. */
  intento: string | null
}

/** Marcas del cuerpo de la llamada: cada una, ausente o un uuid. Con otra cosa, error. */
export function marcasDelCuerpo(body: unknown): Marcas | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as { reenvio?: unknown; intento?: unknown }
  const uuid = (v: unknown) => v === undefined || v === null ? null : typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : undefined
  const reenvio = uuid(b.reenvio), intento = uuid(b.intento)
  return reenvio === undefined || intento === undefined ? { error: 'Pedido de reenvío inválido' } : { reenvio, intento }
}

/**
 * ¿Hay que mandar? `sufijo` distingue en la clave un pedido nuevo de una repetición.
 * Un sello anterior al último pago (se deshizo y se volvió a pagar) no cuenta. Con todo avisado hace 24 h o más y sin
 * `reenvio`, es el «Reenviar» de la app anterior: sale, y el sello viejo en la clave evita que salga dos veces.
 */
export function decidirEnvio(lote: MovimientoPago[], edits: EdicionMovimiento[], ahora: string, marcas: Marcas):
  { enviar: true; sufijo: string } | { enviar: false } {
  if (marcas.reenvio) return { enviar: true, sufijo: `-reenvio-${marcas.reenvio}` }
  const intento = marcas.intento ? `-intento-${marcas.intento}` : ''
  const sellos = lote.map((m) => {
    const sello = Date.parse(m.proveedor_notificado_at ?? '')
    return sello >= Date.parse(momentoDelPago(m, edits, ahora).iso) ? sello : NaN
  })
  if (sellos.some((s) => Number.isNaN(s))) return { enviar: true, sufijo: intento }
  const ultimo = Math.max(...sellos)
  return Date.parse(ahora) - ultimo < VENTANA_MS ? { enviar: false } : { enviar: true, sufijo: `-tras-${ultimo}${intento}` }
}

export interface Correo { from: string; to: string[]; subject: string; html: string }

export async function claveDelPago(ids: string[], cuerpo: string, sufijo: string): Promise<string> {
  const datos = new TextEncoder().encode(`${[...ids].sort().join(',')}\n${cuerpo}`)
  const huella = [...new Uint8Array(await crypto.subtle.digest('SHA-256', datos))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `pago-${huella}${sufijo}`
}

/**
 * `salio` solo si Resend confirmó con el id del correo. Si no:
 *  · sinConfirmar = false → RECHAZO CLARO en todos los intentos: seguro que no salió. La documentación no dice si Resend
 *    guarda el rechazo con la clave (el diagrama de su blog sugiere que sí), y entonces repetirla daría el mismo rechazo
 *    por 24 h: el próximo intento de una persona va con clave nueva (`intento`), que no
 *    duplica ESE pedido. Queda una esquina: si uno anterior salió sin respuesta ni sello, y quien llama ya no lo recuerda.
 *  · sinConfirmar = true → pudo haber salido (corte, tiempo vencido, 5xx, 408, 409): se repite SIEMPRE la misma clave.
 */
export type Resultado = { salio: true; id: string }
  | { salio: false; sinConfirmar: boolean; error: string; http: number | null; codigo: string | null }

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
  let duda = false   // una sola respuesta dudosa alcanza: un rechazo posterior no prueba que la primera no salió
  for (let i = 0; ; i++) {
    let error: string, http: number | null = null, codigo: string | null = null
    try {
      const res = await pedir('https://api.resend.com/emails', { method: 'POST', headers, body, signal: AbortSignal.timeout(TOPE_MS) })
      const d = await res.json().catch(() => ({})) as { id?: unknown; name?: unknown }
      if (res.ok && typeof d.id === 'string' && d.id) return { salio: true, id: d.id }
      http = res.status
      codigo = typeof d.name === 'string' && /^[a-z_]{1,60}$/.test(d.name) ? d.name : null
      error = `Resend ${http}: ${JSON.stringify(d)}`
      const rechazo = http >= 400 && http < 500 && http !== 408 && http !== 409
      if (!rechazo) duda = true
      // Dirección mala, clave de API…: insistir no lo arregla. El 429 (muchos pedidos juntos) sí se espera.
      else if (http !== 429) return { salio: false, sinConfirmar: duda, error, http, codigo }
    } catch (e) {
      duda = true
      error = `Resend sin respuesta: ${String(e)}`
    }
    if (i >= ESPERAS_MS.length) return { salio: false, sinConfirmar: duda, error, http, codigo }
    await esperar(ESPERAS_MS[i])
  }
}
