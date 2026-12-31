// Orquestación PURA de la Edge `liq-ingesta` (spec §3.2): qué hace con cada PDF de un sobre ya validado. Las dependencias
// (base, Storage, hash, lector de PDF) se inyectan. Mismo patrón que src/shared/fe/ingestaFe.ts.
//
// Por PDF (la falla es POR ÍTEM):
//   no es un PDF                    → bitácora «error»                                                  (422)
//   no se puede abrir (clave, roto) → se guarda, queda «revisar» con lector 0                           (422: que alguien lo mire)
//                                     (puede ser una falla pasajera: reenviarlo o reprocesarlo lo relee SIEMPRE)
//   no pasa alguna comprobación     → se guarda, queda «revisar», no suma                               (200)
//   resumen del mes del banco       → se guarda y va a la bitácora: resumen · duplicado; sin fila          (200)
//   leído bien                      → nuevo · sin_local · duplicado · version                           (200)
//   la base lo rechaza (22xxx/23xxx)→ bitácora «error»                                                  (422)
//   red, Storage o base caídos      → 500: el script no etiqueta y reintenta (todo es idempotente)
import { esErrorDeDato, type ErrorRpc } from '../fe/ingestaFe.ts'
import { parseLiquidacion, resumenDelMes, VERSION_PARSER, type Liquidacion, type TextoPdf } from './parseLiquidacion.ts'
import type { SobreLiq } from './sobreLiq.ts'

export interface DepsLiq {
  sha256(bytes: Uint8Array): Promise<string>
  /** Sube el PDF; si esa ruta (que es su sha) ya está, es ese mismo PDF. Tira si falla. */
  subirPdf(ruta: string, bytes: Uint8Array): Promise<'ok' | 'ya_existe'>
  /** Tira si falla. */
  bajarPdf(ruta: string): Promise<Uint8Array>
  /** Tira si el PDF no se puede abrir. */
  leerPdf(bytes: Uint8Array): Promise<TextoPdf>
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: ErrorRpc | null }>
}
export interface ResultadoPdf { i: number; resultado: string; motivo?: string }
export interface RespuestaLiq { status: 200 | 422 | 500; cuerpo: { ok: boolean; resultados: ResultadoPdf[] } }

const RELEER_POR_PEDIDO = 10
/** Versión con la que queda un PDF que no se llegó a abrir: menor que cualquier lector, así nunca cuenta como ya leído. */
const LECTOR_NO_ABRIO = 0

export async function procesarSobreLiq(s: SobreLiq, deps: DepsLiq): Promise<RespuestaLiq> {
  const resultados: ResultadoPdf[] = []
  let caida = !!(await deps.rpc('datafono_latido', { p_fuente: s.fuente })).error
  let mirar = false   // algún PDF que una persona tiene que ver en el buzón
  const envio = s.tipo === 'pdfs' ? s.envio : s.tipo

  const error = async (i: number, sha: string | null, motivo: string) => {
    mirar = true
    if ((await deps.rpc('datafono_bitacora_error', { p_fuente: s.fuente, p_envio: envio, p_sha: sha, p_motivo: motivo })).error) caida = true
    resultados.push({ i, resultado: 'error', motivo })
  }
  const anotarResumen = async (i: number, sha: string, r: { desde: string; hasta: string }) => {
    const { data, error: e } = await deps.rpc('datafono_resumen_anotar', { p_fuente: s.fuente, p_envio: envio, p_sha: sha, p_desde: r.desde, p_hasta: r.hasta })
    if (e || !data) caida = true
    else resultados.push({ i, resultado: String(data) })
  }
  const guardar = async (i: number, sha: string, ruta: string, bytes: Uint8Array) => {
    let liq: Liquidacion
    let lector = VERSION_PARSER
    try {
      const texto = await deps.leerPdf(bytes)
      const resumen = resumenDelMes(texto)
      if (resumen) { await anotarResumen(i, sha, resumen); return }
      liq = parseLiquidacion(texto)
    } catch {
      mirar = true
      lector = LECTOR_NO_ABRIO
      liq = {
        estado: 'revisar', motivos: ['no se pudo abrir el PDF (con clave o dañado)'], lineas: [],
        cabecera: { lote: null, terminal: null, batch: null, moneda: null, corte_en: null, fecha_cierre: null, fecha_deposito: null, cuenta_ult4: null },
      }
    }
    const { data, error: e } = await deps.rpc('datafono_ingestar', {
      p: { fuente: s.fuente, envio, parser_version: lector, pdf_path: ruta, pdf_sha256: sha, ...liq },
    })
    if (e) {
      if (esErrorDeDato(e)) await error(i, sha, `la base rechazó la liquidación (${e.code})`)
      else caida = true
      return
    }
    const resultado = (data as { resultado?: string } | null)?.resultado
    if (!resultado) { caida = true; return }
    resultados.push({ i, resultado, ...(liq.motivos.length ? { motivo: liq.motivos.join(' · ') } : {}) })
  }

  if (s.tipo === 'pdfs') {
    for (const [i, item] of s.pdfs.entries()) {
      if (!item.ok) { await error(i, null, item.motivo); continue }
      const sha = await deps.sha256(item.bytes)
      const ruta = `${sha}.pdf`
      try { await deps.subirPdf(ruta, item.bytes) } catch { caida = true; continue }
      await guardar(i, sha, ruta, item.bytes)
    }
  } else if (s.tipo === 'reprocesar') {
    const { data, error: e } = await deps.rpc('datafono_por_releer', { p_version: VERSION_PARSER, p_max: RELEER_POR_PEDIDO })
    if (e) caida = true
    for (const [i, ruta] of ((data ?? []) as string[]).entries()) {
      let bytes: Uint8Array
      try { bytes = await deps.bajarPdf(ruta) } catch { caida = true; continue }
      await guardar(i, ruta.replace(/\.pdf$/, ''), ruta, bytes)
    }
  }
  const status = caida ? 500 : mirar ? 422 : 200
  return { status, cuerpo: { ok: status === 200, resultados } }
}
