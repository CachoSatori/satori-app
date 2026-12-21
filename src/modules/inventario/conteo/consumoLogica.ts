// Recetario PR 2 · «Ver conteos → Consumo»: consumo real por producto entre dos conteos (mig 291, `inv_consumo_real`).
//
// Lógica pura, sin red ni DOM. La cuenta la hace la base (una sola definición); acá solo se lee con lista blanca y se
// arman los textos. Reglas que la pantalla respeta:
//   · Ancla por producto (D-RC-5 a): un producto tiene consumo cuando tiene número en TODOS sus lugares, aprobados, en
//     las dos fechas (un lugar aprobado a medias vale para lo que sí se contó, 301), aunque al área le falte otro lugar. Si le falta uno, la fila dice por qué (nunca un cero, RC-5).
//   · Se gastó = había + entró − quedó. Es la misma cuenta que la columna «Consumo» de la revisión de un lugar, sumada
//     por producto entero (revisionLogica.armarDetalle; la prueba de este archivo exige que den igual).
//   · «Debió gastarse» llega con las recetas (PR 10): hoy siempre «—».
//   · Un negativo sale marcado y no entra al total. Una compra «a confirmar» no suma y se avisa.
//   · Los colones los ve solo gerencia (owner, contador y manager de su local): la base ya rechaza al resto (42501).
import type { Area } from './conteoLogica'

const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const txtN = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === '') return null
  const n = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(n) ? n : null
}
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

export type EstadoLugar = 'a_medias' | 'sin_aprobar' | 'sin_contar' | 'sin_linea'
/** `aMedias`: el lugar se aprobó a medias y este producto quedó sin contar (301). */
export interface LugarFalta { lugar: string; estado: EstadoLugar; aMedias?: true }
export type Motivo = 'ok' | 'primer_conteo' | 'falta_a' | 'falta_b' | 'sin_regla' | 'negativo' | 'sin_lugar'
const MOTIVOS: readonly Motivo[] = ['ok', 'primer_conteo', 'falta_a', 'falta_b', 'sin_regla', 'negativo', 'sin_lugar']
const ESTADOS: readonly EstadoLugar[] = ['a_medias', 'sin_aprobar', 'sin_contar', 'sin_linea']

export interface FilaConsumo {
  producto_id: string
  nombre: string
  unidad: string
  habia: number | null
  entro: number | null
  quedo: number | null
  seGasto: number | null
  /** «Debió gastarse»: no existe hasta las recetas (PR 10). Siempre null → «—». */
  debio: null
  colones: number | null
  costo: number | null
  costoFuente: string | null
  negativo: boolean
  motivo: Motivo
  faltanDesde: LugarFalta[]
  faltanHasta: LugarFalta[]
  lugaresDesde: number
  lugaresHasta: number
  comprasAConfirmar: number
  sinRegla: number
  otrasAreas: Area[]
}
export interface Cobertura {
  productos: number
  conTotalDesde: number
  conTotalHasta: number
  conConsumo: number
  negativos: number
  sinCosto: number
  parcial: boolean
}
export interface FechaConteo { fecha: string; lugares: number; sirven: number }
export interface Consumo {
  local: string
  area: string
  desde: string | null
  hasta: string | null
  dias: number | null
  cobertura: Cobertura
  seGastoCrc: number
  compradoSinLugar: { productos: number; compradoCrc: number }
  fechas: FechaConteo[]
  productos: FilaConsumo[]
}

const faltas = (x: unknown): LugarFalta[] =>
  arr(x).map(f => ({ lugar: txt(obj(f).lugar), estado: txt(obj(f).estado) as EstadoLugar,
    ...(obj(f).a_medias === true ? { aMedias: true as const } : {}) }))
    .filter(f => f.lugar && ESTADOS.includes(f.estado))

/** Respuesta de `inv_consumo_real` → modelo de la pantalla (lista blanca: lo que no está acá no llega a la pantalla). */
export function parsearConsumo(d: unknown): Consumo {
  const o = obj(d)
  const c = obj(o.cobertura)
  const s = obj(o.comprado_sin_lugar)
  return {
    local: txt(o.local), area: txt(o.area), desde: txtN(o.desde), hasta: txtN(o.hasta), dias: num(o.dias),
    cobertura: {
      productos: num(c.productos) ?? 0, conTotalDesde: num(c.con_total_desde) ?? 0, conTotalHasta: num(c.con_total_hasta) ?? 0,
      conConsumo: num(c.con_consumo) ?? 0, negativos: num(c.negativos) ?? 0, sinCosto: num(c.sin_costo) ?? 0, parcial: c.parcial === true,
    },
    seGastoCrc: num(o.se_gasto_crc) ?? 0,
    compradoSinLugar: { productos: num(s.productos) ?? 0, compradoCrc: num(s.comprado_crc) ?? 0 },
    fechas: arr(o.fechas).map(x => {
      const f = obj(x)
      return { fecha: txt(f.fecha), lugares: num(f.lugares) ?? 0, sirven: num(f.sirven) ?? 0 }
    }).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f.fecha)),
    productos: arr(o.productos).map((x): FilaConsumo => {
      const p = obj(x)
      const motivo = txt(p.motivo) as Motivo
      return {
        producto_id: txt(p.producto_id), nombre: txt(p.nombre), unidad: txt(p.unidad),
        habia: num(p.habia), entro: num(p.entro), quedo: num(p.quedo), seGasto: num(p.se_gasto), debio: null,
        colones: num(p.colones), costo: num(p.costo), costoFuente: txtN(p.costo_fuente),
        negativo: p.negativo === true, motivo: MOTIVOS.includes(motivo) ? motivo : 'falta_b',
        faltanDesde: faltas(p.faltan_desde), faltanHasta: faltas(p.faltan_hasta),
        lugaresDesde: num(p.lugares_desde) ?? 0, lugaresHasta: num(p.lugares_hasta) ?? 0,
        comprasAConfirmar: num(p.compras_a_confirmar) ?? 0, sinRegla: num(p.sin_regla) ?? 0,
        otrasAreas: arr(p.otras_areas).filter((a): a is Area => a === 'barra' || a === 'cocina'),
      }
    }).filter(p => p.producto_id),
  }
}

// ── Textos ────────────────────────────────────────────────────────────────────────────────────────────────────────
const NOMBRE_AREA_CORTO: Readonly<Record<Area, string>> = { barra: 'Barra', cocina: 'Cocina' }

/** Por qué un lugar deja al producto sin total ese día. */
export function textoFalta(f: LugarFalta): string {
  switch (f.estado) {
    case 'a_medias': return `«${f.lugar}» quedó a medias, sin aprobar`
    case 'sin_aprobar': return `falta aprobar «${f.lugar}»`
    case 'sin_contar': return f.aMedias ? `sin contar en «${f.lugar}» (aprobado a medias)` : `«${f.lugar}» no se contó`
    case 'sin_linea': return `«${f.lugar}» no trae este producto`
  }
}

/** Texto corto de la fila cuando no hay consumo (o hay que mirarlo). null = la fila está bien. */
export function textoMotivo(f: FilaConsumo, fechaTexto: (iso: string) => string, desde: string | null, hasta: string | null): string | null {
  const dia = (iso: string | null) => (iso ? fechaTexto(iso) : '')
  switch (f.motivo) {
    case 'ok': return null
    case 'primer_conteo': return 'sin dato: primer conteo, falta el anterior'
    case 'negativo': return '⚠ revisar: falta una compra o un conteo'
    case 'sin_lugar': return 'sin lugar: al contar dijeron que no está donde se contaba, y no tiene otro lugar. Se ubica en «Ubicar productos»'
    case 'sin_regla': return 'sin dato: hay un movimiento que todavía no se sabe sumar'
    case 'falta_a':
    case 'falta_b': {
      const lista = f.motivo === 'falta_a' ? f.faltanDesde : f.faltanHasta
      const cuando = dia(f.motivo === 'falta_a' ? desde : hasta)
      if (lista.length === 0) return `sin dato: no estaba en ningún lugar de conteo el ${cuando}`
      return `sin dato el ${cuando}: ${lista.map(textoFalta).join(' · ')}`
    }
  }
}

/**
 * «Qué falta contar»: por lugar, cuántos productos del período quedaron sin número en esa fecha (lugar que nadie contó, o
 * contado a medias). El más grande arriba. Lo que solo falta aprobar no entra acá: no hay nada que contar.
 */
export function faltaContar(c: Pick<Consumo, 'productos'>, cual: 'desde' | 'hasta'): { lugar: string; productos: number }[] {
  const m = new Map<string, number>()
  for (const p of c.productos) {
    for (const f of cual === 'desde' ? p.faltanDesde : p.faltanHasta) {
      if (f.estado === 'sin_contar' || f.estado === 'sin_linea') m.set(f.lugar, (m.get(f.lugar) ?? 0) + 1)
    }
  }
  return [...m].map(([lugar, productos]) => ({ lugar, productos })).sort((x, y) => y.productos - x.productos || x.lugar.localeCompare(y.lugar, 'es'))
}

/** Fecha más nueva que la del período con algo aprobado (a medias): el período por defecto no salta sola a ella (301). */
export const fechaMasNueva = (c: Pick<Consumo, 'fechas' | 'hasta'>): string | null =>
  c.fechas.filter(f => f.sirven > 0 && !!c.hasta && f.fecha > c.hasta).map(f => f.fecha).sort().at(-1) ?? null

/** Marcas que van además del motivo (compras a confirmar, producto contado en las dos áreas). */
export function marcasFila(f: FilaConsumo): string[] {
  const m: string[] = []
  if (f.comprasAConfirmar > 0) {
    m.push(f.comprasAConfirmar === 1 ? 'hay 1 compra a confirmar: no se sumó' : `hay ${f.comprasAConfirmar} compras a confirmar: no se sumaron`)
  }
  for (const a of f.otrasAreas) m.push(`también se cuenta en ${NOMBRE_AREA_CORTO[a]}`)
  return m
}

/** «₡ 36 000» (sin decimales: es un total de gerencia; el detalle por unidad queda en el costo). null → «—». */
export function colonesTexto(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  const r = Math.round(n)
  const s = Math.abs(r).toLocaleString('es-CR', { maximumFractionDigits: 0 })
  return `${r < 0 ? '−' : ''}₡ ${s}`
}

/** Línea de cobertura del conteo (RC-12: ningún total sin su cobertura). */
export function textoCobertura(c: Cobertura): string {
  return `Conteo: ${c.conConsumo} de ${c.productos} productos con los dos conteos`
}

/** Error de la base → texto para la pantalla (nunca el error crudo). */
export function textoErrorConsumo(code: string | undefined, mensaje: string): string {
  if (code === '42501') return 'No tenés acceso al consumo de este local.'
  if (code === 'PGRST202' || code === '42883') return 'El consumo todavía no está en la base: avisá al owner.'
  if (/POSTERIOR/.test(mensaje)) return 'El período va de un conteo a otro posterior: elegí otra fecha de partida.'
  return 'No se pudo leer el consumo. Probá de nuevo; si sigue, avisá al owner.'
}
