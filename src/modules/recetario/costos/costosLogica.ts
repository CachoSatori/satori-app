/**
 * Recetario → «Costos» (PR 9, SPEC-recetario-consumo-por-producto §2.6). Lógica pura: lee la respuesta de
 * `inv_receta_costos` (mig 309) y la pone en palabras. No calcula costos: eso es de la base.
 *
 * Regla que manda (RC-5): un costo incompleto nunca se muestra como completo. Por eso `parsearCostos` no confía en que la
 * respuesta venga prolija: si la fila no dice «completo» con un costo, se queda sin costo, sin % y sin margen.
 */
import { fi } from '../../../shared/utils'
import { cantidadTexto, unidadTexto } from '../fichas/fichasLogica'

/** `clave` solo en una duda (del jefe o una línea de Drive): con ella y la ficha (`id`) se cierra. */
export interface Falta { tipo: string; nombre: string | null; ingrediente: string | null; detalle?: string | null; id?: string | null; clave?: string | null }
export type RespuestaDuda = 'ya_se_agrego' | 'no_lleva'
/** Una duda que alguien ya cerró: qué dijo, quién y qué día (hora de Costa Rica). */
export interface DudaCerrada { cierre: string; detalle: string; respuesta: RespuestaDuda; por: string | null; en: string | null }
export interface SubaDeFila { ingredienteId: string; colones: number }
export interface Suba { ingredienteId: string; ingrediente: string; fichas: string[]; productos: { nombre: string; unidad: string; antes: number; ahora: number }[] }
export interface FilaCosto {
  codigo: string | null; nombre: string; recetaId: string; ficha: string; area: string; porciones: number
  vendidos: number; cortesias: number; pctVenta: number; precio: number | null
  completo: boolean; costo: number | null; alMenos: number | null; pctCosto: number | null; margen: number | null
  faltan: Falta[]; estimados: string[]; costoAntes: number | null; subio: boolean; subas: SubaDeFila[]; fichaCambio: boolean
  /** Lo demás que cambió en un plato que subió: así los renglones suman el «+₡ por plato». */
  otrasSubas: number; bajo: number; bajaron: string[]
  /** Completa hoy, pero de estos ingredientes no se sabe cuánto costaban hace 30 días: no se puede comparar. */
  sinAntes: string[]
}
export interface ProductoLinea {
  nombre: string; unidad: string; unidadBase: string | null; contenido: number | null; referencia: number | null; fuente: string | null
  compras: number; comprado: number; conversion: number | null; ultima: string | null; aprovecha: number; revisado: boolean; falta: string | null
}
export type EstadoLinea = 'ok' | 'no_costea' | 'no_se_compra' | 'incompleto'
export interface LineaCosto {
  orden: number; nombre: string; preparacionId: string | null; cantidad: number | null; unidad: string; base: string | null
  estado: EstadoLinea; costo: number | null; alMenos: number | null; porBase: number | null; estimado: boolean; falta: string | null; productos: ProductoLinea[]
}
export interface FichaCosto {
  id: string; nombre: string; tipo: string; porcionTexto: string | null; version: number | null; vigenteDesde: string | null; deEsteLocal: boolean
  rinde: number | null; rindeUnidad: string | null; tanda: number | null; tandaAlMenos: number | null; faltan: Falta[]; cerradas: DudaCerrada[]; lineas: LineaCosto[]
}
export interface Costos {
  local: string; fecha: string; desde: string; hasta: string
  /** Dueño y contador: la base lo vuelve a exigir al escribir. */
  cierraDudas: boolean
  /** `confiable` null = la respuesta no la trajo: se dice «sin comprobar», nunca 0 %. */
  cobertura: { confiable: number | null; codigos: number; sinDecidir: number; sinDecidirPct: number }
  filas: FilaCosto[]; subas: Suba[]; fichas: FichaCosto[]
}

type O = Record<string, unknown>
const obj = (x: unknown): O => (x && typeof x === 'object' && !Array.isArray(x) ? x as O : {})
const lista = (x: unknown): O[] => (Array.isArray(x) ? x.map(obj) : [])
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const str = (x: unknown): string | null => (typeof x === 'string' && x !== '' ? x : null)
const textos = (x: unknown): string[] => (Array.isArray(x) ? x : []).map(String)
const faltas = (x: unknown): Falta[] => lista(x).map(f => ({ tipo: str(f.tipo) ?? 'desconocido', nombre: str(f.nombre), ingrediente: str(f.ingrediente), detalle: str(f.detalle), id: str(f.id), clave: str(f.clave) }))
const RESPUESTAS: readonly RespuestaDuda[] = ['ya_se_agrego', 'no_lleva']
const ESTADOS: readonly string[] = ['ok', 'no_costea', 'no_se_compra', 'incompleto']

export function parsearCostos(d: unknown): Costos | null {
  const r = obj(d), local = str(r.local), fecha = str(r.fecha)
  if (!local || !fecha || !Array.isArray(r.filas)) return null
  const c = obj(r.cobertura)
  return {
    local, fecha, desde: str(r.desde) ?? '', hasta: str(r.hasta) ?? '', cierraDudas: r.cierra_dudas === true,
    cobertura: { confiable: num(c.con_costo_confiable), codigos: num(c.codigos_vendidos) ?? 0, sinDecidir: num(c.sin_decidir) ?? 0, sinDecidirPct: num(c.sin_decidir_pct) ?? 0 },
    filas: lista(r.filas).map(f => {
      const costo = num(f.costo), faltan = faltas(f.faltan)
      const completo = f.estado === 'completo' && costo !== null && faltan.length === 0
      return {
        codigo: str(f.codigo), nombre: str(f.nombre) ?? str(f.ficha) ?? '—', recetaId: str(f.receta_id) ?? '', ficha: str(f.ficha) ?? '', area: str(f.area) ?? '',
        porciones: num(f.porciones) ?? 1, vendidos: num(f.vendidos) ?? 0, cortesias: num(f.cortesias) ?? 0, pctVenta: num(f.pct_venta) ?? 0, precio: num(f.precio),
        completo, costo: completo ? costo : null, alMenos: completo ? null : num(f.al_menos),
        pctCosto: completo ? num(f.pct_costo) : null, margen: completo ? num(f.margen) : null,
        faltan, estimados: textos(f.estimados), costoAntes: completo ? num(f.costo_antes) : null, subio: completo && f.subio === true,
        subas: lista(f.subas).map(s => ({ ingredienteId: str(s.ingrediente_id) ?? '', colones: num(s.colones) ?? 0 })), fichaCambio: f.ficha_cambio === true,
        otrasSubas: num(f.otras_subas) ?? 0, bajo: num(f.bajo) ?? 0, bajaron: textos(f.bajaron), sinAntes: completo ? textos(f.sin_antes) : [],
      }
    }),
    subas: lista(r.subas).map(s => ({
      ingredienteId: str(s.ingrediente_id) ?? '', ingrediente: str(s.ingrediente) ?? '', fichas: (Array.isArray(s.fichas) ? s.fichas : []).map(String),
      productos: lista(s.productos).map(p => ({ nombre: str(p.nombre) ?? '', unidad: str(p.unidad) ?? '', antes: num(p.antes) ?? 0, ahora: num(p.ahora) ?? 0 })),
    })),
    fichas: lista(r.fichas).map(f => ({
      id: str(f.id) ?? '', nombre: str(f.nombre) ?? '', tipo: str(f.tipo) ?? '', porcionTexto: str(f.porcion_texto), version: num(f.version), vigenteDesde: str(f.vigente_desde), deEsteLocal: f.de_este_local === true,
      rinde: num(f.rinde), rindeUnidad: str(f.rinde_unidad), tanda: num(f.tanda), tandaAlMenos: num(f.tanda_al_menos), faltan: faltas(f.faltan),
      cerradas: lista(f.cerradas).flatMap(d => {
        const cierre = str(d.cierre), respuesta = RESPUESTAS.find(x => x === d.respuesta)
        return cierre && respuesta ? [{ cierre, respuesta, detalle: str(d.detalle) ?? '', por: str(d.por), en: str(d.en) }] : []
      }),
      lineas: lista(f.lineas).map(l => ({
        orden: num(l.orden) ?? 0, nombre: str(l.nombre) ?? '—', preparacionId: str(l.preparacion_id), cantidad: num(l.cantidad), unidad: str(l.unidad) ?? '', base: str(l.base),
        estado: (ESTADOS.includes(String(l.estado)) ? l.estado : 'incompleto') as EstadoLinea,
        costo: num(l.costo), alMenos: num(l.al_menos), porBase: num(l.por_base), estimado: l.estimado === true, falta: str(l.falta),
        productos: lista(l.productos).map(p => ({
          nombre: str(p.nombre) ?? '', unidad: str(p.unidad) ?? '', unidadBase: str(p.unidad_base), contenido: num(p.contenido), referencia: num(p.referencia), fuente: str(p.fuente),
          compras: num(p.compras) ?? 0, comprado: num(p.comprado) ?? 0, conversion: num(p.conversion), ultima: str(p.ultima), aprovecha: num(p.aprovecha) ?? 1, revisado: p.revisado === true, falta: str(p.falta),
        })),
      })),
    })),
  }
}

// ── las cuatro listas de arriba (y las fichas sin ligar) ──
export type Lista = 'vendidos' | 'caros' | 'subieron' | 'incompletos' | 'sin_ligar'
/** Las filas de cada lista. La base ya las manda por parte de la venta. En «más caros» un incompleto no entra: no se sabe cuánto cuesta. */
export function filasDe(c: Costos, lista: Lista): FilaCosto[] {
  const vende = c.filas.filter(f => f.codigo !== null)
  switch (lista) {
    case 'vendidos': return vende
    case 'caros': return vende.filter(f => f.completo).sort((a, b) => (b.costo ?? 0) - (a.costo ?? 0))
    case 'subieron': return vende.filter(f => f.subio).sort((a, b) => subaColones(b) - subaColones(a))
    case 'incompletos': return vende.filter(f => !f.completo)
    case 'sin_ligar': return c.filas.filter(f => f.codigo === null)
  }
}
export const subaColones = (f: FilaCosto): number => (f.costo ?? 0) - (f.costoAntes ?? 0)
/** Lo que se vende y lleva un ingrediente que subió («Esa suba toca 3 platos»). */
export const tocadasPor = (c: Costos, ingredienteId: string): FilaCosto[] => {
  const s = c.subas.find(x => x.ingredienteId === ingredienteId)
  return s ? c.filas.filter(f => f.codigo !== null && s.fichas.includes(f.recetaId)) : []
}

// ── palabras ──
/** Sin decimales; lo que existe pero no llega a 1 % no se dice «0 %». */
export const pct = (n: number): string => n > 0 && n < 0.005 ? 'menos de 1 %' : `${new Intl.NumberFormat('es-CR', { maximumFractionDigits: 0 }).format(n * 100)} %`
export const costoTexto = (f: FilaCosto): string => (f.completo ? fi(f.costo) : f.alMenos !== null ? `al menos ${fi(f.alMenos)}` : '—')
export const subioTexto = (f: FilaCosto): string => `subió ${pct(f.costoAntes ? subaColones(f) / f.costoAntes : 0)}`
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic']
export const diaTexto = (d: string | null): string => (d ? `${Number(d.slice(8, 10))}-${MESES[Number(d.slice(5, 7)) - 1] ?? ''}` : '')

const POR: Record<string, string> = { ud: 'por unidad', botella: 'por botella', paquete: 'por paquete', litro: 'por litro', galon: 'por galón', cubeta: 'por cubeta', orden: 'por orden' }
/** El costo de una unidad de stock. Lo que se lleva en gramos se dice por kilo: «₡8 por gramo» no le dice nada a nadie. */
export const costoProducto = (n: number, unidad: string): string => (unidad === 'g' ? `${fi(n * 1000)} por kilo` : `${fi(n)} ${POR[unidad] ?? `por ${unidad}`}`)

/** «900 g», «2 unidades»: lo que manda la base («2 ud»), en palabras. */
const rindeTexto = (d: string | null | undefined): string => {
  const [n, u] = (d ?? '').split(' ')
  return u ? (u === 'ud' ? `${cantidadTexto(Number(n), null)} ${n === '1' ? 'unidad' : 'unidades'}` : cantidadTexto(Number(n), u)) : 'otra cosa que porciones'
}
const N = (n: number, max = 2) => new Intl.NumberFormat('es-CR', { maximumFractionDigits: max }).format(n)
const VARIOS: Record<string, string> = { ud: 'unidades', botella: 'botellas', paquete: 'paquetes', litro: 'litros', galon: 'galones', cubeta: 'cubetas', orden: 'órdenes' }
/** Cuánto se compró, para rehacer un promedio: «20 paquetes», «3,5 kg». */
export const compradoTexto = (n: number, unidad: string): string => (unidad === 'g' ? `${N(n / 1000)} kg` : `${N(n)} ${n === 1 ? unidad.replace('galon', 'galón').replace('ud', 'unidad') : VARIOS[unidad] ?? unidad}`)
/** La conversión como se cargó (unidades base del ingrediente por 1 del producto), en palabras de cocina: «1 litro pesa 1 030 g». */
export function conversionTexto(c: number, ing: string | null, prod: string | null): string | null {
  switch (`${prod}>${ing}`) {
    case 'ml>g': return `1 litro pesa ${N(c * 1000, 0)} g`
    case 'g>ml': return `1 litro pesa ${N(1000 / c, 0)} g`
    case 'ud>g': return `1 unidad pesa ${N(c)} g`
    case 'g>ud': return `1 unidad pesa ${N(1 / c)} g`
    case 'ud>ml': return `1 unidad tiene ${N(c)} ml`
    case 'ml>ud': return `1 unidad tiene ${N(1 / c)} ml`
    default: return null
  }
}

/** Por qué «Subieron» puede quedarse corto: lo que no se puede comparar con hace 30 días (nunca «ninguno subió» si no se sabe). */
export function sinCompararTexto(c: Costos): string | null {
  const v = c.filas.filter(f => f.codigo !== null), inc = v.filter(f => !f.completo).length, sin = v.filter(f => f.sinAntes.length > 0).length
  if (inc + sin === 0) return null
  const porque = [inc > 0 && `${inc} porque ${inc === 1 ? 'está incompleto' : 'están incompletos'}`, sin > 0 && `${sin} porque no se sabe cuánto costaba algo que ${sin === 1 ? 'lleva' : 'llevan'}`].filter(Boolean).join(' y ')
  return `${inc + sin} de ${v.length} no se ${inc + sin === 1 ? 'puede' : 'pueden'} comparar con hace 30 días: ${porque}.`
}

export const RESPUESTA_TXT: Record<RespuestaDuda, string> = { ya_se_agrego: 'Ya se agregó', no_lleva: 'No lleva' }
/** «No lleva», Ana P., 23-dic */
export const cerradaTexto = (d: { respuesta: RespuestaDuda; por: string | null; en: string | null }): string =>
  [`«${RESPUESTA_TXT[d.respuesta]}»`, d.por, diaTexto(d.en)].filter(Boolean).join(', ')

export function faltaTexto(f: Falta): string {
  const x = `«${f.nombre ?? '?'}»`, i = `«${f.ingrediente ?? '?'}»`
  switch (f.tipo) {
    case 'sin_publicar': return `falta publicar la ficha ${x}`
    case 'preparacion_sin_rinde': return `falta cuánto rinde ${x}`
    case 'preparacion_otra_medida': return `${x} rinde en una medida y la ficha la pide en otra`
    case 'sin_porciones': return `${x} rinde ${rindeTexto(f.detalle)}: ¿cuántas porciones salen?`
    case 'duda_del_jefe': return `quedó una duda del jefe sin cerrar en ${x}: ${f.detalle ?? 'no sé'}`
    case 'linea_sin_cargar': return `no entró a ${x} la ${f.detalle ?? 'línea'} (de la ficha de Drive)`
    case 'nada_se_costea': return `nada de lo que lleva ${x} tiene una cantidad que se pueda costear`
    case 'costo_a_mano_posterior': return `no se sabe cuánto costaba ${x} ese día: el costo a mano se cargó después`
    case 'ciclo': return `${x} se lleva a sí misma: hay que corregir la ficha`
    case 'muchos_niveles': return `${x} queda a más de 4 preparaciones de distancia: hay que corregir la ficha`
    case 'ingrediente_sin_producto': return `falta decir con qué producto se hace ${i}`
    case 'producto_sin_contenido': return `falta cuánto trae ${x}`
    case 'producto_inactivo': return `${x} está dado de baja: hay que ligar ${i} al que lo reemplaza`
    case 'cambio_de_medida': return `${x} cambió de medida: hay que volver a ligar ${i}`
    case 'falta_conversion': return `falta cuánto pesa o cuánto trae ${x} para medir ${i}`
    case 'producto_sin_costo': return `${x} no tiene compras ni un costo cargado a mano`
    default: return `falta un dato de ${x}`
  }
}

/** De dónde sale el costo de una línea, en renglones. `sub` es la preparación de esa línea, si la lleva. */
export function deDonde(l: LineaCosto, sub?: FichaCosto): string[] {
  if (l.estado === 'no_costea') return ['no se costea']
  if (l.estado === 'no_se_compra') return ['no se compra: ₡0 por decisión']
  if (l.preparacionId) {
    if (l.falta) return [faltaTexto({ tipo: l.falta, nombre: l.nombre, ingrediente: null })]
    if (!sub) return []
    const rinde = `rinde ${cantidadTexto(sub.rinde, sub.rindeUnidad)}`
    return [sub.tanda !== null ? `su tanda cuesta ${fi(sub.tanda)} y ${rinde}` : `${sub.tandaAlMenos !== null ? `su tanda cuesta al menos ${fi(sub.tandaAlMenos)}` : 'su tanda todavía no tiene costo'} y ${rinde} · incompleta`]
  }
  if (l.productos.length === 0) return [faltaTexto({ tipo: 'ingrediente_sin_producto', nombre: l.nombre, ingrediente: l.nombre })]
  const r = l.productos.map(p => {
    if (p.falta) return faltaTexto({ tipo: p.falta, nombre: p.nombre, ingrediente: l.nombre })
    const partes = [p.nombre, `${costoProducto(p.referencia ?? 0, p.unidad)}${['g', 'ud', 'litro'].includes(p.unidad) || p.contenido === null ? '' : ` (trae ${cantidadTexto(p.contenido, p.unidadBase)})`}`]
    partes.push(p.fuente === 'promedio_90' ? `${p.compras === 1 ? '1 compra' : `promedio de ${p.compras} compras`} en 90 días (${compradoTexto(p.comprado, p.unidad)})`
      : p.fuente === 'ultimo' ? `última compra, ${diaTexto(p.ultima)}: hace más de 90 días` : 'cargado a mano')
    const conv = p.conversion !== null && p.unidadBase !== l.base ? conversionTexto(p.conversion, l.base, p.unidadBase) : null
    if (conv) partes.push(conv)
    if (p.aprovecha < 1) partes.push(`se aprovecha el ${pct(p.aprovecha)}`)
    else if (!p.revisado) partes.push('falta revisar cuánto se aprovecha')
    return partes.join(' · ')
  })
  if (l.porBase !== null) {
    r.push(`${l.productos.length === 1 ? 'sale a' : l.estimado ? 'promedio simple:' : 'promedio según lo comprado:'} ₡${N(l.porBase)} cada ${unidadTexto(l.base ?? '')} que llega al plato`)
  }
  return r
}
