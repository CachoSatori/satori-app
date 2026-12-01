// Contrato PURO entre el script de Apps Script (scripts/apps-script/fe-correo/) y la Edge `fe-ingesta` (F1, spec §4.2–4.3).
// Lo usan las pruebas (vitest) y la Edge (Deno). Nada de base ni red.
//
// El script manda, por correo (o por tanda de un correo grande):
//   { fuente, lote, xmls: [{ b64 }] }                · fuente = rótulo de la cuenta (p. ej. 'santa-teresa'), no secreto
//   { fuente, lote, sin_xml: true, sin_xml_tipo? }  · sin_xml_tipo = 'pdf' | 'imagen' | 'otro' (solo la categoría)
//   { fuente, latido: true }                        · en cada corrida, aunque no haya correos (pantalla de control)
// NUNCA el cuerpo del correo, el remitente, el asunto ni el nombre de los adjuntos (spec §4.2).

import { RAIZ_RESPUESTA } from './parseFe.ts'
import { raizDelPrefijo } from './xmlMini.ts'

export const TOPE_CUERPO_BYTES = 2 * 1024 * 1024        // por pedido (spec §4.3)
export const TOPE_XML_BYTES = 1024 * 1024               // por XML ya decodificado
export const TOPE_XMLS_POR_PEDIDO = 20

/** Qué adjuntos traía un correo sin XML (solo la categoría: nunca el nombre ni el contenido). */
export const TIPOS_SIN_XML = ['pdf', 'imagen', 'otro'] as const
export type TipoSinXml = (typeof TIPOS_SIN_XML)[number]

/**
 * Un XML del sobre, ya decodificado. La falla es POR XML (no por sobre): un base64 o UTF-8 inválido deja ESE ítem en
 * `ok: false` y el resto del correo se procesa igual.
 * `tolerante`: respuesta de Hacienda con bytes que no son UTF-8, leída como windows-1252 (nunca una FE).
 */
export type ItemXml =
  | { ok: true; texto: string; tolerante: boolean; nota: string | null }
  | { ok: false; motivo: string }

export interface SobreFe {
  fuente: string
  lote: string
  latido: boolean
  sin_xml: boolean
  sin_xml_tipo?: TipoSinXml | null
  xmls: ItemXml[]
}

export type Validacion = { ok: true; valor: SobreFe } | { ok: false; error: string }

const FUENTE = /^[a-z0-9][a-z0-9-]{0,39}$/
const LOTE = /^[A-Za-z0-9_-]{8,64}$/
const B64 = /^[A-Za-z0-9+/]*={0,2}$/

/** base64 → bytes; null si no es base64. */
function bytesDeB64(b64: string): Uint8Array | null {
  const limpio = b64.replace(/\s+/g, '')
  if (limpio.length % 4 !== 0 || !B64.test(limpio)) return null
  try {
    const bin = atob(limpio)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

const utf8Estricto = (bytes: Uint8Array): string | null => {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return null }
}

/** base64 → texto UTF-8 (estricto: un byte inválido no se «arregla» en silencio). null si no es base64 o UTF-8 válido. */
export function decodificarB64(b64: string): string | null {
  const bytes = bytesDeB64(b64)
  return bytes ? utf8Estricto(bytes) : null
}

/** Nombre local de la raíz mirando los bytes del principio (ASCII), ANTES de decodificar. */
function raizDeBytes(bytes: Uint8Array): string | null {
  let s = ''
  const n = Math.min(bytes.length, 4096)
  for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[i])
  return raizDelPrefijo(s)
}

/**
 * Un ítem del sobre → ItemXml. UTF-8 estricto para TODO, con una sola excepción acotada: si el principio (ASCII, antes
 * de decodificar) dice que la raíz es `MensajeHacienda`, una respuesta con bytes inválidos se lee como windows-1252 y
 * queda la nota. Una FE (o cualquier otra raíz) con un byte inválido sigue siendo error DE ESE ÍTEM. Además, si una
 * lectura tolerante terminara siendo un comprobante, `procesarSobre` la rechaza (segunda barrera).
 */
export function decodificarItem(b64: string): ItemXml {
  const bytes = bytesDeB64(b64)
  if (!bytes) return { ok: false, motivo: 'base64 inválido' }
  const texto = utf8Estricto(bytes)
  if (texto != null) return { ok: true, texto, tolerante: false, nota: null }
  if (raizDeBytes(bytes) === RAIZ_RESPUESTA) {
    return {
      ok: true, texto: new TextDecoder('windows-1252').decode(bytes), tolerante: true,
      nota: 'respuesta de Hacienda con bytes que no son UTF-8: leída como windows-1252',
    }
  }
  return { ok: false, motivo: 'el XML no es UTF-8 válido' }
}

export function validarSobre(body: unknown): Validacion {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Cuerpo inválido' }
  const b = body as Record<string, unknown>
  if (typeof b.fuente !== 'string' || !FUENTE.test(b.fuente)) return { ok: false, error: 'fuente inválida' }
  if (b.latido === true) {
    return { ok: true, valor: { fuente: b.fuente, lote: '', latido: true, sin_xml: false, xmls: [] } }
  }
  if (typeof b.lote !== 'string' || !LOTE.test(b.lote)) return { ok: false, error: 'lote inválido' }
  const sinXml = b.sin_xml === true
  const lista = b.xmls ?? []
  if (!Array.isArray(lista)) return { ok: false, error: 'xmls tiene que ser una lista' }
  if (lista.length > TOPE_XMLS_POR_PEDIDO) return { ok: false, error: `más de ${TOPE_XMLS_POR_PEDIDO} XML en un pedido` }
  if (!sinXml && lista.length === 0) return { ok: false, error: 'sin XML' }
  if (sinXml && lista.length > 0) return { ok: false, error: 'sin_xml con XML adjuntos' }
  let tipo: TipoSinXml | null = null
  if (b.sin_xml_tipo != null) {
    if (!sinXml) return { ok: false, error: 'sin_xml_tipo solo va con sin_xml' }
    if (!(TIPOS_SIN_XML as readonly unknown[]).includes(b.sin_xml_tipo)) return { ok: false, error: 'sin_xml_tipo inválido' }
    tipo = b.sin_xml_tipo as TipoSinXml
  }
  // Forma y topes: se validan para el sobre ENTERO (un sobre mal armado no se procesa a medias).
  for (const [i, x] of lista.entries()) {
    const b64 = (x as { b64?: unknown } | null)?.b64
    if (typeof b64 !== 'string') return { ok: false, error: `xml ${i + 1}: falta b64` }
    if (b64.length > Math.ceil(TOPE_XML_BYTES / 3) * 4 + 4) return { ok: false, error: `xml ${i + 1}: pasa de 1 MB` }
  }
  // Contenido: falla POR ÍTEM (base64 o UTF-8 inválido no tumba al resto del correo).
  const xmls = lista.map(x => decodificarItem((x as { b64: string }).b64))
  return { ok: true, valor: { fuente: b.fuente, lote: b.lote, latido: false, sin_xml: sinXml, sin_xml_tipo: tipo, xmls } }
}

/** Resultado por XML, el mismo que queda en `fe_ingesta_bitacora.resultado`. */
export type ResultadoIngesta = 'nuevo' | 'duplicado' | 'revisar' | 'no_comprobante' | 'sin_xml' | 'error'

/** Lo que necesita `codigoHttp` de cada ítem. `es_respuesta`: el ítem era una respuesta de Hacienda, no una FE. */
export interface ResultadoParaCodigo { resultado: ResultadoIngesta; es_respuesta?: boolean }

/**
 * Código HTTP de la respuesta al script (spec §4.2). Dice la verdad sobre las FE del correo:
 *   200 → «fe-procesada» (o «fe-sin-xml»): TODAS las FE quedaron guardadas (o eran duplicado / no comprobante), aunque
 *         una respuesta de Hacienda no se haya podido leer o guardar (eso queda en la bitácora);
 *   422 → alguna FE (o algo que pudo ser una FE: XML ilegible sin raíz de respuesta) NO entró: «fe-error». Lo bueno del
 *         mismo correo YA quedó guardado, y reintentarlo es idempotente;
 *   500 → falló la base: sin etiqueta, la próxima corrida reintenta.
 */
export function codigoHttp(resultados: ResultadoParaCodigo[], fallaBase: boolean): 200 | 422 | 500 {
  if (fallaBase) return 500
  return resultados.some(r => r.resultado === 'error' && !r.es_respuesta) ? 422 : 200
}

/**
 * Ruta del XML en el bucket privado `fe-xml`: AAAA/MM/<clave>/<sha256>.xml, con año y mes DE LA CLAVE (no depende del
 * local). El sha va en la ruta (mig 201, hallazgo 258): dos XML distintos con la misma clave nunca comparten archivo, y
 * «ese objeto ya existe» quiere decir «ese MISMO XML ya está guardado». La 201 rechaza una ruta que no termina así.
 */
export function rutaXml(clave: string, sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('rutaXml: sha256 inválido')
  const mm = clave.slice(5, 7)
  const aa = clave.slice(7, 9)
  return `20${aa}/${mm}/${clave}/${sha256}.xml`
}
