// Contrato PURO entre el script del correo (scripts/apps-script/liq-correo/) y la Edge `liq-ingesta` (spec §3.1–3.2).
//   { fuente, lote, pdfs: [{ b64 }] }   · fuente = rótulo de la cuenta; lote = id del envío (no es el lote del banco)
//   { fuente, latido: true }            · en cada corrida, aunque no haya correos
//   { fuente, reprocesar: true }        · releer desde el bucket lo que quedó sin leer con un lector más viejo
// NUNCA el cuerpo, el remitente, el asunto ni el nombre del adjunto.

export const TOPE_PDF_BYTES = 500 * 1024
export const TOPE_PDFS_POR_PEDIDO = 10
export const TOPE_CUERPO_BYTES = 7 * 1024 * 1024   // 10 PDF de 500 KB en base64

export type ItemPdf = { ok: true; bytes: Uint8Array } | { ok: false; motivo: string }
export type SobreLiq =
  | { tipo: 'latido' | 'reprocesar'; fuente: string }
  | { tipo: 'pdfs'; fuente: string; envio: string; pdfs: ItemPdf[] }
export type ValidacionLiq = { ok: true; valor: SobreLiq } | { ok: false; error: string }

const FUENTE = /^[a-z0-9][a-z0-9-]{0,39}$/
const ENVIO = /^[A-Za-z0-9_-]{8,64}$/

/** base64 → bytes de un PDF. La falla es por ítem: uno malo no tumba a los demás del correo. */
function leerItem(b64: string): ItemPdf {
  let bytes: Uint8Array
  try { bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0)) } catch { return { ok: false, motivo: 'base64 inválido' } }
  if (bytes.length > TOPE_PDF_BYTES) return { ok: false, motivo: 'el PDF pasa de 500 KB' }
  // La firma «%PDF-» puede venir después de unos bytes sueltos; pdf.js la busca en el primer KB.
  if (!new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) return { ok: false, motivo: 'el adjunto no es un PDF' }
  return { ok: true, bytes }
}

export function validarSobreLiq(body: unknown): ValidacionLiq {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Cuerpo inválido' }
  const b = body as Record<string, unknown>
  if (typeof b.fuente !== 'string' || !FUENTE.test(b.fuente)) return { ok: false, error: 'fuente inválida' }
  if (b.latido === true) return { ok: true, valor: { tipo: 'latido', fuente: b.fuente } }
  if (b.reprocesar === true) return { ok: true, valor: { tipo: 'reprocesar', fuente: b.fuente } }
  if (typeof b.lote !== 'string' || !ENVIO.test(b.lote)) return { ok: false, error: 'lote inválido' }
  if (!Array.isArray(b.pdfs) || !b.pdfs.length) return { ok: false, error: 'sin PDF' }
  if (b.pdfs.length > TOPE_PDFS_POR_PEDIDO) return { ok: false, error: `más de ${TOPE_PDFS_POR_PEDIDO} PDF en un pedido` }
  const b64s = b.pdfs.map(x => (x as { b64?: unknown } | null)?.b64)
  if (!b64s.every((x): x is string => typeof x === 'string')) return { ok: false, error: 'falta b64' }
  return { ok: true, valor: { tipo: 'pdfs', fuente: b.fuente, envio: b.lote, pdfs: b64s.map(leerItem) } }
}
