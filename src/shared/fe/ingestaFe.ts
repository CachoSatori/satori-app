// Orquestación PURA de la Edge `fe-ingesta` (F1, spec §4.3): qué hace con cada XML de un sobre ya validado.
// Las dependencias (base, Storage, hash) se inyectan: la Edge le pasa las reales (Deno + supabase-js) y las pruebas,
// unas falsas en memoria. Acá no hay red ni secretos.
//
// Por XML (la falla es POR ÍTEM: un XML malo no tumba a los demás del mismo correo):
//   no se pudo decodificar (base64 / UTF-8) → bitácora «error» con el motivo           (422: pudo ser una FE)
//   roto            → bitácora «error» con el motivo                                  (422; si era una respuesta de
//                     Hacienda, «error» en la bitácora pero 200: la FE del correo ya entró)
//   no_comprobante  → bitácora «no_comprobante» (con motivo: raíz, «procesando», sin Clave)   (200)
//   respuesta       → fe_respuesta_registrar (nuevo / duplicado); lo tolerado (windows-1252, cola después del cierre)
//                     vuelve en `motivo` del resultado                                (200)
//   comprobante     → sube el XML a fe-xml (AAAA/MM/<clave>/<sha256>.xml; si ya está, es ESE mismo XML: sigue) y
//                     fe_ingestar, UNA transacción por comprobante en la base (nuevo / duplicado / revisar). Misma
//                     clave con otro sha: la base guarda la versión y lo deja a «revisar» (mig 201)  (200)
//   dato que la base rechaza (SQLSTATE 22xxx / 23xxx) → bitácora «error»              (422: reintentar no lo arregla)
//   falla de red, de Storage o de la base           → 500: el script NO etiqueta y reintenta (todo es idempotente)
// Siempre anota el latido de la fuente (la pantalla de control sabe que el script corre).

import { parsearFe } from './parseFe.ts'
import { codigoHttp, rutaXml, type ResultadoIngesta, type SobreFe } from './sobreFe.ts'

export interface ErrorRpc { code?: string; message: string }
export interface DepsIngesta {
  sha256(texto: string): Promise<string>
  /** Sube el XML; 'ya_existe' si la ruta ya tiene un objeto. Tira si falla. */
  subirXml(ruta: string, xml: string): Promise<'ok' | 'ya_existe'>
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: ErrorRpc | null }>
}

export interface ResultadoXml { i: number; resultado: ResultadoIngesta; clave_fin?: string; motivo?: string; es_respuesta?: true }
export interface RespuestaIngesta { status: 200 | 422 | 500; cuerpo: { ok: boolean; latido?: true; resultados: ResultadoXml[] } }

/**
 * ¿El error de Storage al subir dice «ese objeto ya existe»? Como la ruta lleva el sha del XML (rutaXml, mig 201), ya
 * existe = ese MISMO XML ya está guardado (llegó antes, o el script reintentó tras un 500): se trata como ÉXITO
 * idempotente y la base decide «duplicado». Nunca tapa un XML distinto: ese va a otra ruta. Si no se detecta, cada
 * reintento daría 500 para siempre y el correo nunca se etiquetaría.
 * Formas que manda storage-js según versión: `statusCode: '409'` (código del cuerpo), `status: 409` o `400` con
 * `error: 'Duplicate'`, y el mensaje «The resource already exists».
 */
export function esYaExisteStorage(e: unknown): boolean {
  if (e == null || typeof e !== 'object') return false
  const x = e as { statusCode?: unknown; status?: unknown; error?: unknown; message?: unknown }
  if (String(x.statusCode ?? '') === '409' || String(x.status ?? '') === '409') return true
  if (typeof x.error === 'string' && /^duplicate$/i.test(x.error.trim())) return true
  return typeof x.message === 'string' && /already exists|\bduplicate\b/i.test(x.message)
}

/** Lo que hace la Edge con la respuesta del `upload` de Storage (pura: la Edge le pasa la llamada real). */
export async function subirIdempotente(subir: () => Promise<{ error: unknown }>): Promise<'ok' | 'ya_existe'> {
  const { error } = await subir()
  if (!error) return 'ok'
  if (esYaExisteStorage(error)) return 'ya_existe'
  throw new Error(`storage: ${(error as { message?: string }).message ?? 'error'}`)
}

/** SQLSTATE de dato inválido o de restricción: el XML no entra nunca, reintentarlo no sirve. */
export const esErrorDeDato = (e: ErrorRpc | null) => !!e?.code && /^(22|23)/.test(e.code)

export async function procesarSobre(s: SobreFe, deps: DepsIngesta): Promise<RespuestaIngesta> {
  let fallaBase = false
  const lat = await deps.rpc('fe_latido', { p_fuente: s.fuente })
  if (lat.error) fallaBase = true
  if (s.latido) return { status: fallaBase ? 500 : 200, cuerpo: { ok: !fallaBase, latido: true, resultados: [] } }

  const anotar = async (resultado: ResultadoIngesta, clave: string | null, motivo: string | null) => {
    const { error } = await deps.rpc('fe_bitacora_anotar', {
      p_fuente: s.fuente, p_lote: s.lote, p_resultado: resultado, p_clave: clave, p_motivo: motivo,
    })
    if (error) fallaBase = true
  }

  const resultados: ResultadoXml[] = []
  if (s.sin_xml) {
    // Solo la categoría de lo que traía (pdf / imagen / otro), para contarlos aparte; nunca nombres ni contenido.
    const motivo = s.sin_xml_tipo ? `sin_xml_${s.sin_xml_tipo}` : null
    await anotar('sin_xml', null, motivo)
    resultados.push({ i: 0, resultado: 'sin_xml', ...(motivo ? { motivo } : {}) })
  }

  for (const [i, item] of s.xmls.entries()) {
    if (!item.ok) {
      await anotar('error', null, item.motivo)
      resultados.push({ i, resultado: 'error', motivo: item.motivo })
      continue
    }
    const xml = item.texto
    const nota = (...xs: (string | null | undefined)[]) => xs.filter(Boolean).join('; ') || undefined
    const r = parsearFe(xml)
    if (r.clase === 'roto') {
      const motivo = nota(r.motivo, item.nota)!
      await anotar('error', null, motivo)
      resultados.push({ i, resultado: 'error', motivo, ...(r.es_respuesta ? { es_respuesta: true as const } : {}) })
      continue
    }
    if (r.clase === 'no_comprobante') {
      const motivo = nota(`raíz ${r.raiz}`, r.motivo, item.nota)!
      await anotar('no_comprobante', null, motivo)
      resultados.push({ i, resultado: 'no_comprobante', motivo })
      continue
    }
    if (r.clase === 'respuesta') {
      const motivo = nota(...r.notas, item.nota)
      const { data, error } = await deps.rpc('fe_respuesta_registrar', { p: { fuente: s.fuente, lote: s.lote, respuesta: r.respuesta } })
      if (error) {
        if (esErrorDeDato(error)) {
          await anotar('error', r.respuesta.clave, `la base rechazó la respuesta (${error.code})`)
          resultados.push({ i, resultado: 'error', clave_fin: r.respuesta.clave.slice(-10), es_respuesta: true })
        } else fallaBase = true
        continue
      }
      resultados.push({
        i, resultado: ((data as { resultado?: ResultadoIngesta } | null)?.resultado ?? 'nuevo'), clave_fin: r.respuesta.clave.slice(-10),
        ...(motivo ? { motivo } : {}),
      })
      continue
    }
    // Segunda barrera: lo leído con tolerancia (windows-1252) es SOLO para respuestas. Si saliera un comprobante, no
    // entra: una FE tiene que ser UTF-8 válido.
    if (item.tolerante) {
      const motivo = 'FE con bytes que no son UTF-8 (no se acepta leída con tolerancia)'
      await anotar('error', r.comprobante.clave, motivo)
      resultados.push({ i, resultado: 'error', motivo })
      continue
    }

    const clave = r.comprobante.clave
    // 258: el sha se calcula UNA vez, del mismo texto que se sube, y va en la ruta y en la base: la fila siempre apunta
    // al archivo de SU sha.
    let sha: string
    let ruta: string
    try {
      sha = await deps.sha256(xml)
      ruta = rutaXml(clave, sha)
      await deps.subirXml(ruta, xml)
    } catch {
      fallaBase = true
      continue
    }
    const { data, error } = await deps.rpc('fe_ingestar', {
      p: {
        fuente: s.fuente, lote: s.lote, estado: r.estado, motivos: r.motivos, xml_path: ruta,
        xml_sha256: sha, comprobante: r.comprobante, lineas: r.lineas,
      },
    })
    if (error) {
      if (esErrorDeDato(error)) {
        await anotar('error', clave, `la base rechazó el comprobante (${error.code})`)
        resultados.push({ i, resultado: 'error', clave_fin: clave.slice(-10) })
      } else fallaBase = true
      continue
    }
    const res = (data as { resultado?: ResultadoIngesta } | null)?.resultado
    resultados.push({ i, resultado: res ?? 'nuevo', clave_fin: clave.slice(-10) })
  }

  const status = codigoHttp(resultados, fallaBase)
  return { status, cuerpo: { ok: status === 200, resultados } }
}
