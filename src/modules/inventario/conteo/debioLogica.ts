// Recetario PR 10 · «Debió gastarse» y la diferencia (mig 322, `inv_consumo_producto`).
//
// Lógica pura, sin red ni DOM. La cuenta la hace la base; acá se lee con lista blanca y se arman los textos. Reglas de la pantalla:
//   · Nunca un total sin su cobertura (RC-12). Con las fichas cubriendo menos del 95 % de la venta del rubro, «debió» es un piso («al
//     menos») y la diferencia un techo («hasta»): lo que falta ligar aparece como diferencia y no es de nadie.
//   · Los totales comparan lo mismo de los dos lados. Lo que se gastó y ninguna ficha dice cuánto lleva va aparte, sin diferencia.
//   · Lo que no se sabe es «—» con su motivo, nunca un cero (RC-5).
//   · Es por producto, nunca por persona (RC-13). Cortesías, aparte (D-RC-7).
import type { Consumo, FilaConsumo } from './consumoLogica'

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === '') return null
  const n = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(n) ? n : null
}
const cero = (x: unknown) => num(x) ?? 0

export interface Comparados { grupos: number; productos: number; mirar: number; seGasto: number | null; vendido: number | null; cortesia: number | null; debio: number | null; diferencia: number | null }
export interface Costeado { crc: number | null; incompleto: boolean }
export interface Teorico {
  rubro: 'bebida' | 'comida'
  /** Parte de la venta del rubro con ficha publicada y completa (0 a 1). null = no hay venta cargada. */
  pct: number | null
  sinDecidir: number
  parcial: boolean
  diasConVenta: number
  comparados: Comparados
  compartidos: { grupos: number; diferencia: number | null; parcial: boolean }
  sinComparar: number
  sinFicha: { productos: number; sinCosto: number; seGasto: number | null }
  noVan: number
  cortesias: { comida: Costeado; bebida: Costeado }
  cortesiasSinDetalle: number
  personalEnPos: number
}
export type EstadoGrupo = 'mirar' | 'medible' | 'sin_dato' | 'negativo' | 'falta_dato'
const ESTADOS: readonly EstadoGrupo[] = ['mirar', 'medible', 'sin_dato', 'negativo', 'falta_dato']
/** Un grupo de consumo: un producto solo (casi siempre), o los que se comparan juntos porque una ficha usa cualquiera. */
export interface Grupo {
  id: string
  tipo: 'producto' | 'ingrediente' | 'colones'
  productos: string[]
  ingredientes: string[]
  unidad: string | null
  estado: EstadoGrupo
  /** A una parte de lo vendido le falta un dato para pasarla a la unidad del producto. */
  parte: boolean
  compartido: boolean
  parcial: boolean
  seGasto: number | null
  vendido: number | null
  cortesia: number | null
  debio: number | null
  diferencia: number | null
  margen: number | null
  diferenciaCrc: number | null
  costoPosterior: boolean
  sinNumero: string[]
  esperado: number | null
}
export interface Detalle {
  productoId: string
  conteos: { fecha: string; producto: string; lugar: string; cantidad: number; muyDistinto: boolean; confirmado: boolean; aprobado: boolean }[]
  compras: { producto: string; tipo: string; factura: string; recibido: string | null; cantidad: number; aConfirmar: boolean }[]
  vendido: { codigo: string; nombre: string; ficha: string; uds: number; udsCero: number; vendido: number | null; cortesia: number | null; incompleta: boolean; publicada: string | null }[]
  sinLigar: { codigos: number; uds: number; primeros: { nombre: string; uds: number }[] }
}
export interface Debio { teorico: Teorico; grupos: Grupo[]; noVan: string[]; detalle: Detalle | null }

const costeado = (x: unknown): Costeado => ({ crc: num(obj(x).crc), incompleto: obj(x).incompleto === true })
const lista = (x: unknown) => arr(x).map(txt).filter(Boolean)

/** Lo que agrega `inv_consumo_producto` a la respuesta de «Consumo». null = la base todavía no lo trae, o es el primer conteo. */
export function parsearDebio(d: unknown): Debio | null {
  const o = obj(d)
  if (!o.teorico) return null
  const t = obj(o.teorico); const c = obj(t.cobertura); const k = obj(t.comparados); const s = obj(t.compartidos); const f = obj(t.sin_ficha); const co = obj(t.cortesias)
  return {
    teorico: {
      rubro: t.rubro === 'bebida' ? 'bebida' : 'comida', pct: num(c.pct), sinDecidir: cero(c.sin_decidir),
      parcial: t.parcial !== false,      // si no lo dice, es parcial: nunca se da por completo sin saberlo
      diasConVenta: cero(t.dias_con_venta),
      comparados: { grupos: cero(k.grupos), productos: cero(k.productos), mirar: cero(k.mirar), seGasto: num(k.se_gasto_crc), vendido: num(k.vendido_crc), cortesia: num(k.cortesia_crc), debio: num(k.debio_crc), diferencia: num(k.diferencia_crc) },
      compartidos: { grupos: cero(s.grupos), diferencia: num(s.diferencia_crc), parcial: s.parcial !== false },
      sinComparar: cero(t.sin_comparar), sinFicha: { productos: cero(f.productos), sinCosto: cero(f.sin_costo), seGasto: num(f.se_gasto_crc) }, noVan: cero(t.no_van),
      cortesias: { comida: costeado(co.comida), bebida: costeado(co.bebida) }, cortesiasSinDetalle: cero(t.cortesias_sin_detalle), personalEnPos: cero(t.personal_en_pos),
    },
    grupos: arr(o.grupos).map((x): Grupo => {
      const g = obj(x)
      return {
        id: txt(g.id), tipo: g.tipo === 'ingrediente' || g.tipo === 'colones' ? g.tipo : 'producto', productos: lista(g.productos), ingredientes: lista(g.ingredientes), unidad: txt(g.unidad) || null,
        estado: ESTADOS.includes(g.estado as EstadoGrupo) ? g.estado as EstadoGrupo : 'sin_dato', parte: g.parte === true, compartido: g.compartido === true, parcial: g.parcial !== false,
        seGasto: num(g.se_gasto), vendido: num(g.vendido), cortesia: num(g.cortesia), debio: num(g.debio), diferencia: num(g.diferencia), margen: num(g.margen), diferenciaCrc: num(g.diferencia_crc),
        costoPosterior: g.costo_posterior === true, sinNumero: arr(g.sin_numero).map(y => txt(obj(y).nombre)).filter(Boolean), esperado: num(g.esperado),
      }
    }).filter(g => g.id && g.productos.length > 0),
    noVan: lista(o.no_van_en_recetas),
    detalle: o.detalle ? parsearDetalle(o.detalle) : null,
  }
}
function parsearDetalle(d: unknown): Detalle {
  const o = obj(d); const s = obj(o.sin_ligar)
  return {
    productoId: txt(o.producto_id),
    conteos: arr(o.conteos).map(x => { const c = obj(x); return { fecha: txt(c.fecha), producto: txt(c.producto), lugar: txt(c.lugar), cantidad: cero(c.cantidad), muyDistinto: c.muy_distinto === true, confirmado: c.confirmado === true, aprobado: c.aprobado === true } }),
    compras: arr(o.compras).map(x => { const c = obj(x); return { producto: txt(c.producto), tipo: txt(c.tipo), factura: txt(c.factura), recibido: txt(c.recibido) || null, cantidad: cero(c.cantidad), aConfirmar: c.a_confirmar === true } }),
    vendido: arr(o.vendido).map(x => { const c = obj(x); return { codigo: txt(c.codigo), nombre: txt(c.nombre), ficha: txt(c.ficha), uds: cero(c.uds), udsCero: cero(c.uds_cero), vendido: num(c.vendido), cortesia: num(c.cortesia), incompleta: c.incompleta === true, publicada: txt(c.publicada) || null } }),
    sinLigar: { codigos: cero(s.codigos), uds: cero(s.uds), primeros: arr(s.primeros).map(x => ({ nombre: txt(obj(x).nombre), uds: cero(obj(x).uds) })) },
  }
}

// ── Lo que ve cada fila ───────────────────────────────────────────────────────────────────────────────────────────
export interface FilaDebio { grupo: Grupo | null; junto: boolean; debio: number | null; diferencia: number | null; diferenciaCrc: number | null; parcial: boolean; marca: string | null }

export function filaDebio(f: Pick<FilaConsumo, 'producto_id' | 'seGasto'>, d: Debio): FilaDebio {
  const nada = { grupo: null, junto: false, debio: null, diferencia: null, diferenciaCrc: null, parcial: d.teorico.parcial }
  const g = d.grupos.find(x => x.productos.includes(f.producto_id)) ?? null
  if (!g) return { ...nada, marca: d.noVan.includes(f.producto_id) ? 'no va en recetas' : 'ninguna ficha dice cuánto lleva' }
  if (g.tipo !== 'producto') return { ...nada, grupo: g, junto: true, marca: `se compara junto: «${g.ingredientes.join('» y «')}»` }
  return { grupo: g, junto: false, debio: g.debio, diferencia: g.diferencia, diferenciaCrc: g.diferenciaCrc, parcial: g.parcial, marca: marcaGrupo(g) }
}

/** La marca de una diferencia. Con fichas sin ligar, «se gastó de más» puede ser solo eso: se dice en la misma marca. */
export function marcaGrupo(g: Grupo): string | null {
  const partes: string[] = []
  if (g.estado === 'mirar') partes.push(g.parcial && (g.diferencia ?? 0) > 0 ? '● para mirar · puede ser menor: faltan fichas' : '● para mirar')
  else if (g.estado === 'medible') partes.push('○ dentro de lo medible')
  else if (g.estado === 'falta_dato') partes.push('falta un dato para pasar la receta a la unidad del producto')
  if (g.parte && g.estado !== 'falta_dato') partes.push('a una parte de lo vendido le falta un dato: no está sumada')
  if (g.diferencia !== null && g.diferenciaCrc === null) partes.push(g.costoPosterior ? 'sin colones: el costo a mano se cargó después de ese conteo' : 'sin colones: falta el costo')
  return partes.length > 0 ? partes.join(' · ') : null
}

/** Más diferencia en colones arriba, sin importar el signo; lo que no se compara queda después, en el orden que trae la base. */
export function ordenar(filas: readonly FilaConsumo[], d: Debio): FilaConsumo[] {
  const peso = new Map(filas.map(f => [f.producto_id, Math.abs(filaDebio(f, d).diferenciaCrc ?? 0)]))
  return filas.map((f, i) => ({ f, i })).sort((a, b) => (peso.get(b.f.producto_id) ?? 0) - (peso.get(a.f.producto_id) ?? 0) || a.i - b.i).map(x => x.f)
}
/** Grupos de varios productos: se comparan todos juntos, en un renglón propio. */
export const gruposJuntos = (d: Debio): Grupo[] => d.grupos.filter(g => g.tipo !== 'producto')

// ── Textos ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const porciento = (x: number): string => {
  const p = x * 100
  return `${p > 0 && p < 1 ? 'menos de 1' : p < 100 && p > 99 ? 99 : Math.round(p)} %`
}
export const conSigno = (n: number | null): string =>
  n === null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('es-CR', { maximumFractionDigits: 2 })}`
export const colonesConSigno = (n: number | null): string =>
  n === null ? '—' : `${Math.round(n) > 0 ? '+' : Math.round(n) < 0 ? '−' : ''}₡ ${Math.abs(Math.round(n)).toLocaleString('es-CR', { maximumFractionDigits: 0 })}`

export const textoCoberturaFichas = (t: Teorico): string =>
  t.pct === null ? `fichas de ${t.rubro}: no hay ventas cargadas` : `fichas de ${t.rubro}: ${porciento(t.pct)} de la venta`

export function avisoParcial(t: Teorico): { titulo: string; texto: string } | null {
  if (!t.parcial) return null
  if (t.pct === null) return { titulo: `PARCIAL: no hay venta de ${t.rubro} cargada en este período.`, texto: 'Sin ventas no se sabe cuánto debió gastarse.' }
  return {
    titulo: `PARCIAL: las fichas cubren el ${porciento(t.pct)} de la ${t.rubro} vendida.`,
    texto: '«Debió gastarse» es un mínimo: lo que gastó lo que todavía no tiene ficha completa aparece como diferencia. Una diferencia en más puede ser solo eso.',
  }
}
export function textoComparados(t: Teorico, colones: (n: number | null) => string): string {
  const c = t.comparados
  if (c.grupos === 0) return 'Todavía no hay ningún producto para comparar: hace falta que tenga los dos conteos, una ficha que diga cuánto lleva y su costo.'
  const cuantos = c.productos === 1 ? 'En el único producto que se puede comparar' : `En los ${c.productos} productos que se pueden comparar`
  return `${cuantos}: se gastó ${colones(c.seGasto)} · debió gastarse ${t.parcial ? 'al menos ' : ''}${colones(c.debio)} · diferencia ${t.parcial ? 'hasta ' : ''}${colonesConSigno(c.diferencia)}`
}
export const textoDebio = (t: Teorico, colones: (n: number | null) => string): string | null =>
  t.comparados.grupos === 0 ? null : `Debió gastarse = lo vendido ${colones(t.comparados.vendido)} + cortesías ${colones(t.comparados.cortesia)}. La comida del personal todavía no se anota${t.personalEnPos > 0 ? ` (el PoS marcó ${t.personalEnPos})` : ''}: queda dentro de la diferencia.`
export function textoCortesias(t: Teorico, colones: (n: number | null) => string): string | null {
  const uno = (n: string, c: Costeado) => c.crc === null && !c.incompleto ? null : `${n} ${c.incompleto ? 'al menos ' : ''}${colones(c.crc ?? (c.incompleto ? null : 0))}`
  const p = [uno('comida', t.cortesias.comida), uno('bebida', t.cortesias.bebida)].filter((x): x is string => x !== null)
  const s = t.cortesiasSinDetalle > 0 ? `Sin detalle (no dicen qué fue): ${t.cortesiasSinDetalle}; quedan dentro de la diferencia.` : null
  if (p.length === 0 && !s) return null
  return [p.length > 0 ? `Cortesías de todo el local, con su plato: ${p.join(' · ')}. Van aparte: no son diferencia.` : 'Cortesías.', s].filter(Boolean).join(' ')
}

// ── «Esperado», en la revisión de un lugar (antes de aprobar) ───────────────────────────────────────────────────────
/** Lo que debería haber del producto entero. `desde`: el conteo del que parte. */
export interface Esperado { cantidad: number; margen: number; parcial: boolean }
export interface Esperados { desde: string; porProducto: ReadonlyMap<string, Esperado> }
export function esperadosDe(c: Pick<Consumo, 'desde' | 'debio'>): Esperados | null {
  if (!c.desde || !c.debio) return null
  const m = new Map<string, Esperado>()
  for (const g of c.debio.grupos) {
    if (g.tipo === 'producto' && g.esperado !== null) m.set(g.productos[0], { cantidad: g.esperado, margen: g.margen ?? 0, parcial: g.parcial || g.parte })
  }
  return { desde: c.desde, porProducto: m }
}
/**
 * ¿Lo contado se aleja de lo esperado más que el margen? Solo si el lugar es el único del producto (si no, falta sumar los otros).
 * Con fichas sin ligar, «esperado» es un techo: que haya MENOS no dice nada; que haya MÁS, sí.
 */
export function marcaEsperado(f: { contado: number | null; lugares: number; compartido: boolean }, e: Esperado | undefined): string | null {
  if (!e || f.contado === null || f.lugares > 1 || f.compartido) return null
  if (f.contado > e.cantidad + e.margen) return '⚑ hay más de lo esperado: ¿falta una compra o está mal contado?'
  if (!e.parcial && f.contado < e.cantidad - e.margen) return '⚑ hay menos de lo esperado: conviene recontar antes de aprobar'
  return null
}
