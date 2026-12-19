/**
 * R3 — validación EN EL CLIENTE del `lote.json` que arma `scripts/recetario/armar-lote.ts`, antes de mandarlo a
 * `recetario_importar_lote` (mig 248). Un archivo que no es un lote no se manda: ni a medias ni «a ver qué dice la base».
 *
 * La base vuelve a validar todo lo que decide si algo se publica (el lote no se cree a sí mismo); esto es la primera
 * puerta, para que un archivo equivocado (otro JSON, un lote truncado, uno editado a mano) se frene con un motivo claro.
 * Lógica PURA: sin red ni base.
 */
import { UNIDAD_RECETA } from '../logica/unidades'
import { resumirLote, type ResumenLote } from './armarLote'
import type { AreaReceta, Lote, TipoDuda } from './tipos'

export const FORMATO_LOTE = 'satori-fichas-2027/v1'

/**
 * Tope del archivo. Medido en staging el 18-dic: PostgREST aceptó cuerpos de hasta 16 MB (el de 40 MB cayó por el
 * `statement_timeout` de 8 s del rol `authenticated`, no por tamaño), y un lote real de 145 fichas (237 KB) tardó
 * 0,76 s en la base con todo «creada». 5 MB son ~20 veces el lote real: de sobra, y lejos de los dos límites.
 */
export const TOPE_BYTES = 5 * 1024 * 1024
/** Tope de fichas por lote (el real: 145 con las referidas). Más que esto es un archivo que no esperamos. */
export const TOPE_FICHAS = 3000

const AREAS: readonly AreaReceta[] = ['cocina', 'sushi', 'barra']
const TIPOS_DUDA: ReadonlySet<TipoDuda> = new Set<TipoDuda>([
  'unidad_desconocida', 'cantidad_invalida', 'insumo_fuera_glosario', 'unidad_incompatible', 'subreceta_sin_ficha',
  'subreceta_no_preparacion', 'ciclo', 'profundidad', 'rinde_dudoso', 'alergeno_desconocido', 'glosario_base_distinta',
  'sin_ingredientes', 'tipo_desconocido',
])

export type Validacion = { ok: true; lote: Lote } | { ok: false; motivos: string[] }

const esObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const esTextoONull = (x: unknown) => x === null || typeof x === 'string'
const esNumONull = (x: unknown) => x === null || (typeof x === 'number' && Number.isFinite(x))
const esUnidadONull = (x: unknown) => x === null || (typeof x === 'string' && Object.hasOwn(UNIDAD_RECETA, x))

/** Valida el TEXTO del archivo (no un objeto ya parseado): así también se frena un JSON roto o un archivo que no es texto. */
export function validarLoteTexto(texto: string, bytes: number): Validacion {
  if (bytes > TOPE_BYTES) {
    return { ok: false, motivos: [`El archivo pesa ${(bytes / 1024 / 1024).toFixed(1)} MB: el tope es ${TOPE_BYTES / 1024 / 1024} MB. Revisá que sea el lote.json de las fichas.`] }
  }
  let dato: unknown
  try { dato = JSON.parse(texto) } catch { return { ok: false, motivos: ['El archivo no es un JSON válido.'] } }
  return validarLote(dato)
}

export function validarLote(dato: unknown): Validacion {
  const m: string[] = []
  const tope = () => m.length >= 8
  if (!esObj(dato)) return { ok: false, motivos: ['El archivo no es un lote de fichas (se espera un objeto JSON).'] }
  if (dato.formato !== FORMATO_LOTE) return { ok: false, motivos: [`El archivo no es un lote de fichas (formato «${String(dato.formato ?? '')}», se espera «${FORMATO_LOTE}»).`] }
  if (!Array.isArray(dato.fichas)) m.push('Falta la lista «fichas».')
  if (!Array.isArray(dato.glosario)) m.push('Falta la lista «glosario».')
  if (!Array.isArray(dato.dudas_glosario)) m.push('Falta la lista «dudas_glosario».')
  const c = dato.conteo
  if (!esObj(c) || typeof c.archivos !== 'number' || typeof c.fichas !== 'number' || typeof c.referidas !== 'number'
      || !esNumONull(c.tablero)) m.push('Falta el «conteo» de control del lote.')
  if (m.length) return { ok: false, motivos: m }

  const fichas = dato.fichas as unknown[]
  if (fichas.length === 0) return { ok: false, motivos: ['El lote no trae fichas.'] }
  if (fichas.length > TOPE_FICHAS) return { ok: false, motivos: [`El lote trae ${fichas.length} fichas: el tope es ${TOPE_FICHAS}.`] }

  ;(dato.glosario as unknown[]).forEach((g, i) => {
    if (tope()) return
    if (!esObj(g) || typeof g.nombre !== 'string' || !g.nombre.trim() || !['g', 'ml', 'ud'].includes(g.unidad_base as string)) {
      m.push(`Glosario, fila ${i + 1}: falta el nombre o la unidad base (g, ml o ud).`)
    }
  })

  const ids = new Set<string>()
  fichas.forEach((f, i) => {
    if (tope()) return
    const donde = `Ficha ${i + 1}`
    if (!esObj(f)) { m.push(`${donde}: no es una ficha.`); return }
    if (typeof f.id_origen !== 'string' || !f.id_origen.trim()) { m.push(`${donde}: falta el id de origen.`); return }
    if (ids.has(f.id_origen)) { m.push(`${donde}: id de origen repetido.`); return }
    ids.add(f.id_origen)
    if (!AREAS.includes(f.area as AreaReceta)) m.push(`${donde}: área «${String(f.area)}» fuera de la lista.`)
    if (f.tipo !== 'plato' && f.tipo !== 'preparacion') m.push(`${donde}: tipo «${String(f.tipo)}» fuera de la lista.`)
    if (typeof f.nombre !== 'string' || !f.nombre.trim()) m.push(`${donde}: falta el nombre.`)
    if (typeof f.referida !== 'boolean' || typeof f.alergenos_revisados !== 'boolean') m.push(`${donde}: faltan marcas (referida / alérgenos revisados).`)
    if (f.estado !== 'completa' && f.estado !== 'por_completar') m.push(`${donde}: estado «${String(f.estado)}» fuera de la lista.`)
    if (!(f.carpeta === null || f.carpeta === 'completas' || f.carpeta === 'incompletas')) m.push(`${donde}: carpeta fuera de la lista.`)
    if (!esTextoONull(f.categoria) || !esTextoONull(f.estado_fuente)) m.push(`${donde}: categoría o estado de la fuente mal formados.`)
    if (!Array.isArray(f.reemplaza) || !f.reemplaza.every(x => typeof x === 'string')) m.push(`${donde}: «reemplaza» mal formado.`)
    const cab = f.cabecera
    if (!esObj(cab) || !esNumONull(cab.rinde_cantidad) || !esUnidadONull(cab.rinde_unidad) || !Array.isArray(cab.pasos)
        || !Array.isArray(cab.pcc) || !(cab.alergenos === null || Array.isArray(cab.alergenos))) {
      m.push(`${donde}: cabecera mal formada.`)
    }
    if (!Array.isArray(f.dudas) || !f.dudas.every(d => esObj(d) && TIPOS_DUDA.has(d.tipo as TipoDuda) && typeof d.detalle === 'string')) {
      m.push(`${donde}: dudas mal formadas.`)
    }
    if (!Array.isArray(f.lineas)) { m.push(`${donde}: faltan las líneas.`); return }
    f.lineas.forEach((l, j) => {
      if (tope()) return
      if (!esObj(l) || typeof l.orden !== 'number' || typeof l.texto !== 'string' || typeof l.valida !== 'boolean'
          || !esTextoONull(l.insumo) || !esTextoONull(l.sub) || !esNumONull(l.cantidad) || !esUnidadONull(l.unidad)
          || (l.fuente !== 'ficha' && l.fuente !== 'recetario_cocteles')) {
        m.push(`${donde}, línea ${j + 1}: mal formada.`)
      }
    })
  })
  if (m.length) return { ok: false, motivos: tope() ? [...m, '… y puede haber más.'] : m }
  return { ok: true, lote: dato as unknown as Lote }
}

export interface FilaArea { area: AreaReceta; fichas: number; completas: number; por_completar: number; dudosas: number }

export interface ResumenPrevio extends ResumenLote {
  fichas: number
  por_area: FilaArea[]
  insumos_glosario: number
}

/** Resumen ANTES de importar. Mismas definiciones que `resumirLote` (y que el resumen de la 248) para no confundir. */
export function resumenPrevio(l: Lote): ResumenPrevio {
  const reales = l.fichas.filter(f => !f.referida)
  const por_area = AREAS.map(area => {
    const de = reales.filter(f => f.area === area)
    return {
      area, fichas: de.length,
      completas: de.filter(f => f.estado === 'completa').length,
      por_completar: de.filter(f => f.estado === 'por_completar' && f.dudas.length === 0).length,
      dudosas: de.filter(f => f.dudas.length > 0).length,
    }
  }).filter(a => a.fichas > 0)
  return { ...resumirLote(l), fichas: reales.length, por_area, insumos_glosario: l.glosario.length }
}
