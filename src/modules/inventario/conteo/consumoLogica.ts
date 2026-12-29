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
//   · 304: un producto que se cuenta en Barra y en Cocina («compartido») trae UN número, el mismo en las dos listas. Sale del
//     total del área y va una vez en «Compartidos». Lo que le falta puede ser un lugar de la otra área: se dice cuál y de cuál.
//   · 337: lo que no se cuenta («Se gasta al comprar») y lo que no tocaba van en sus renglones (aparteLogica), fuera de `productos`, de la
//     cobertura y de «parcial».
//   · Los colones los ve solo gerencia (owner, contador y manager de su local): la base ya rechaza al resto (42501).
import { AREAS, NOMBRE_AREA, type Area } from './conteoLogica'
import { otraArea } from './compartidosLogica'
import { parsearNoTocaba, parsearSeGasta, type NoTocaba, type SeGasta } from './aparteLogica'

const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const txtN = (x: unknown): string | null => (typeof x === 'string' && x ? x : null)
const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === '') return null
  const n = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(n) ? n : null
}
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

/** `todavia_no` (304): en esa fecha el compartido todavía no se contaba en ese lugar; no es que falte contarlo. */
export type EstadoLugar = 'a_medias' | 'sin_aprobar' | 'sin_contar' | 'sin_linea' | 'todavia_no'
/** `aMedias`: el lugar se aprobó a medias y este producto quedó sin contar (301). `area`: solo en un compartido (304). */
export interface LugarFalta { lugar: string; estado: EstadoLugar; aMedias?: true; area?: Area }
export type Motivo = 'ok' | 'primer_conteo' | 'falta_a' | 'falta_b' | 'sin_regla' | 'negativo' | 'sin_lugar'
const MOTIVOS: readonly Motivo[] = ['ok', 'primer_conteo', 'falta_a', 'falta_b', 'sin_regla', 'negativo', 'sin_lugar']
const ESTADOS: readonly EstadoLugar[] = ['a_medias', 'sin_aprobar', 'sin_contar', 'sin_linea', 'todavia_no']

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
  /** 336: compras que entraron con la hora de la foto, y las que van por la fecha de la factura. */
  llegoPorFoto: number
  llegoSinConfirmar: number
  /** 336: cantidad que, por la hora de la foto, quedó de este lado de un conteo pero pudo estar ya contada (la foto es un tope). */
  dudaDesde: number
  dudaHasta: number
  /** 336: la factura es de después de un conteo y la foto de antes: la compra pasó al período anterior. */
  movioDesde: number
  movioHasta: number
  otrasAreas: Area[]
  /** 304: en este período se contó en las dos áreas; no suma en el total del área. */
  compartido: boolean
}
/** 304: lo compartido, una sola vez. `seGastoCrc` null = ningún gasto con costo: «—», no 0. */
export interface Compartidos { productos: number; conConsumo: number; negativos: number; sinCosto: number; seGastoCrc: number | null }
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
  compartidos: Compartidos
  compradoSinLugar: { productos: number; compradoCrc: number }
  fechas: FechaConteo[]
  productos: FilaConsumo[]
  /** 337: null = ninguno (o una base sin la 337). */
  seGasta: SeGasta | null
  noTocaba: NoTocaba | null
}

const faltas = (x: unknown): LugarFalta[] =>
  arr(x).map(f => ({ lugar: txt(obj(f).lugar), estado: txt(obj(f).estado) as EstadoLugar,
    ...(obj(f).a_medias === true ? { aMedias: true as const } : {}),
    ...(AREAS.includes(obj(f).area as Area) ? { area: obj(f).area as Area } : {}) }))
    .filter(f => f.lugar && ESTADOS.includes(f.estado))

/** Respuesta de `inv_consumo_real` → modelo de la pantalla (lista blanca: lo que no está acá no llega a la pantalla). */
export function parsearConsumo(d: unknown): Consumo {
  const o = obj(d)
  const c = obj(o.cobertura)
  const s = obj(o.comprado_sin_lugar)
  const k = obj(o.compartidos)
  return {
    local: txt(o.local), area: txt(o.area), desde: txtN(o.desde), hasta: txtN(o.hasta), dias: num(o.dias),
    cobertura: {
      productos: num(c.productos) ?? 0, conTotalDesde: num(c.con_total_desde) ?? 0, conTotalHasta: num(c.con_total_hasta) ?? 0,
      conConsumo: num(c.con_consumo) ?? 0, negativos: num(c.negativos) ?? 0, sinCosto: num(c.sin_costo) ?? 0, parcial: c.parcial === true,
    },
    seGastoCrc: num(o.se_gasto_crc) ?? 0,
    compartidos: { productos: num(k.productos) ?? 0, conConsumo: num(k.con_consumo) ?? 0, negativos: num(k.negativos) ?? 0, sinCosto: num(k.sin_costo) ?? 0, seGastoCrc: num(k.se_gasto_crc) },
    compradoSinLugar: { productos: num(s.productos) ?? 0, compradoCrc: num(s.comprado_crc) ?? 0 },
    fechas: arr(o.fechas).map(x => {
      const f = obj(x)
      return { fecha: txt(f.fecha), lugares: num(f.lugares) ?? 0, sirven: num(f.sirven) ?? 0 }
    }).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f.fecha)),
    seGasta: parsearSeGasta(o.se_gasta_al_comprar), noTocaba: parsearNoTocaba(o.no_tocaba),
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
        llegoPorFoto: num(p.llego_por_foto) ?? 0, llegoSinConfirmar: num(p.llego_sin_confirmar) ?? 0, dudaDesde: num(p.duda_desde) ?? 0, dudaHasta: num(p.duda_hasta) ?? 0,
        movioDesde: num(p.movio_desde) ?? 0, movioHasta: num(p.movio_hasta) ?? 0,
        otrasAreas: arr(p.otras_areas).filter((a): a is Area => a === 'barra' || a === 'cocina'), compartido: p.compartido === true,
      }
    }).filter(p => p.producto_id),
  }
}

// ── Textos ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Por qué un lugar deja al producto sin total ese día. En un compartido dice también de qué área es el lugar. */
export function textoFalta(f: LugarFalta): string {
  const lugar = f.area ? `«${f.lugar}» (${NOMBRE_AREA[f.area]})` : `«${f.lugar}»`
  switch (f.estado) {
    case 'a_medias': return `${lugar} quedó a medias, sin aprobar`
    case 'sin_aprobar': return `falta aprobar ${lugar}`
    case 'sin_contar': return f.aMedias ? `sin contar en ${lugar} (aprobado a medias)` : `${lugar} no se contó`
    case 'sin_linea': return `${lugar} no trae este producto`
    case 'todavia_no': return `todavía no se contaba en ${lugar}`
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
 * «Qué falta contar»: por área y lugar, cuántos productos del período quedaron sin número en esa fecha (lugar que nadie
 * contó, o contado a medias). Primero el área de la pantalla; en cada una, el más grande arriba. Un compartido puede traer
 * lugares de la otra área (304), y dos lugares de áreas distintas pueden llamarse igual. Lo que solo falta aprobar no entra
 * acá, ni la fecha en que un compartido todavía no se contaba en el área nueva: no hay nada que contar.
 */
export interface FaltaContar { area: Area; lugar: string; productos: number }
export function faltaContar(c: Pick<Consumo, 'productos'>, cual: 'desde' | 'hasta', area: Area): FaltaContar[] {
  const m = new Map<string, FaltaContar>()
  for (const p of c.productos) {
    for (const f of cual === 'desde' ? p.faltanDesde : p.faltanHasta) {
      if (f.estado !== 'sin_contar' && f.estado !== 'sin_linea') continue
      const a = f.area ?? area
      const x = m.get(`${a}|${f.lugar}`) ?? { area: a, lugar: f.lugar, productos: 0 }
      m.set(`${a}|${f.lugar}`, { ...x, productos: x.productos + 1 })
    }
  }
  return [...m.values()].sort((x, y) => Number(y.area === area) - Number(x.area === area) || y.productos - x.productos || x.lugar.localeCompare(y.lugar, 'es'))
}
/** «Cámara» (2) · «Bodega» (1); con lugares de la otra área, cada grupo con su nombre: «Barra: … — Cocina: …». */
export function textoFaltaContar(fs: readonly FaltaContar[], area: Area): string {
  const grupo = (a: Area) => fs.filter(f => f.area === a).map(f => `«${f.lugar}» (${f.productos})`).join(' · ')
  if (!fs.some(f => f.area !== area)) return grupo(area)
  return [area, otraArea(area)].filter(a => grupo(a)).map(a => `${NOMBRE_AREA[a]}: ${grupo(a)}`).join(' — ')
}

/** 304 · ¿A algún compartido le falta un lugar de la otra área en alguna de las dos fechas? (entonces se miran sus fechas) */
export const faltaLaOtra = (c: Pick<Consumo, 'productos'>, area: Area): boolean =>
  c.productos.some(p => p.compartido && [...p.faltanDesde, ...p.faltanHasta].some(f => f.area === otraArea(area) && f.estado !== 'todavia_no'))
/**
 * 304 · Cada área contó en otra fecha (cambio de mes: una el lunes y la otra el día 1). Dice qué fecha del período no contó la
 * otra área, cuál es la suya más cercana y qué fechas sirven en las dos (todo lo contado, aprobado: las que ofrece el
 * selector y dan número). null = la otra contó en las dos fechas del período.
 */
export function fechasDistintas(c: Pick<Consumo, 'desde' | 'hasta' | 'fechas'>, area: Area, otra: readonly FechaConteo[], fechaTexto: (iso: string) => string): string | null {
  const suyas = otra.map(f => f.fecha)
  const faltan = [c.desde, c.hasta].filter((f): f is string => !!f && !suyas.includes(f))
  if (faltan.length === 0) return null
  const lejos = (x: string, y: string) => Math.abs(Date.parse(x) - Date.parse(y))
  const partes = faltan.map(f => {
    const cerca = [...suyas].sort((x, y) => lejos(x, f) - lejos(y, f))[0]
    return `${NOMBRE_AREA[area]} contó el ${fechaTexto(f)}; ${NOMBRE_AREA[otraArea(area)]} no contó ese día${cerca ? ` (su conteo más cercano es el ${fechaTexto(cerca)})` : ' ni ningún otro'}`
  })
  const sirve = (f: FechaConteo) => f.sirven > 0 && f.sirven === f.lugares
  const comunes = c.fechas.filter(sirve).map(f => f.fecha).filter(f => otra.some(x => x.fecha === f && sirve(x))).slice(0, 3)
  return `${partes.join('. ')}. ${comunes.length >= 2
    ? `Para los compartidos, elegí fechas que tengan las dos: ${comunes.map(fechaTexto).join(' · ')}.`
    : 'Los compartidos tienen consumo cuando las dos áreas cuentan el mismo día.'}`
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
  for (const a of f.otrasAreas) m.push(f.compartido ? `compartido con ${NOMBRE_AREA[a]}: el número es de las dos y no suma en el total del área` : `también se cuenta en ${NOMBRE_AREA[a]}`)
  return m
}

/** 336: cómo se sabe cuándo llegó lo que entró. null = no entró nada, o la base todavía no lo dice. */
export function textoLlegada(f: Pick<FilaConsumo, 'llegoPorFoto' | 'llegoSinConfirmar'>): string | null {
  const [foto, sin] = [f.llegoPorFoto, f.llegoSinConfirmar]
  if (foto + sin === 0) return null
  if (sin === 0) return 'llegada por la foto'
  if (foto === 0) return 'llegada sin confirmar'
  return `llegada: ${foto} por la foto, ${sin} sin confirmar`
}
/** 336: lo que la foto cambió de período: pudo estar ya contado (el conteo cayó entre la factura y la foto), o llegó antes que su factura. */
export function textosDuda(f: Pick<FilaConsumo, 'dudaDesde' | 'dudaHasta' | 'movioDesde' | 'movioHasta'>, numero: (n: number) => string, fechaTexto: (iso: string) => string, desde: string | null, hasta: string | null): string[] {
  const t: string[] = []
  if (f.dudaDesde > 0 && desde) t.push(`${numero(f.dudaDesde)} de lo que entró tiene la foto después del conteo del ${fechaTexto(desde)}: pudo estar ya contado ese día`)
  if (f.dudaHasta > 0 && hasta) t.push(`no se sumó ${numero(f.dudaHasta)}: la foto es de después del conteo del ${fechaTexto(hasta)}; pudo estar ya contado ese día`)
  if (f.movioHasta > 0 && hasta) t.push(`se sumó ${numero(f.movioHasta)} con factura del ${fechaTexto(hasta)} o después: la foto es de antes de contar`)
  if (f.movioDesde > 0 && desde) t.push(`no se sumó ${numero(f.movioDesde)} con factura del ${fechaTexto(desde)} o después: la foto es de antes de contar, ya estaba`)
  return t
}

/** «₡ 36 000» (sin decimales: es un total de gerencia; el detalle por unidad queda en el costo). null → «—». */
export function colonesTexto(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—'
  const r = Math.round(n)
  const s = Math.abs(r).toLocaleString('es-CR', { maximumFractionDigits: 0 })
  return `${r < 0 ? '−' : ''}₡ ${s}`
}

/** Línea de cobertura del conteo (RC-12: ningún total sin su cobertura). */
export function textoCobertura(c: Cobertura, compartidos = 0, conRegla = false): string {
  const x = compartidos === 0 ? '' : compartidos === 1 ? ' (incluye 1 compartido, que no suma en el total del área)' : ` (incluye ${compartidos} compartidos, que no suman en el total del área)`
  return `Conteo: ${c.conConsumo} de ${c.productos} productos ${conRegla ? 'que tocaba contar, ' : ''}con los dos conteos${x}`
}

/** Error de la base → texto para la pantalla (nunca el error crudo). */
export function textoErrorConsumo(code: string | undefined, mensaje: string): string {
  if (code === '42501') return 'No tenés acceso al consumo de este local.'
  if (code === 'PGRST202' || code === '42883') return 'El consumo todavía no está en la base: avisá al owner.'
  if (/POSTERIOR/.test(mensaje)) return 'El período va de un conteo a otro posterior: elegí otra fecha de partida.'
  return 'No se pudo leer el consumo. Probá de nuevo; si sigue, avisá al owner.'
}
