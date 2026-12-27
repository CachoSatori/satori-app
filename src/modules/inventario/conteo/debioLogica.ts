// Recetario PR 10 · «Debió gastarse» y la diferencia (mig 322, `inv_consumo_producto`).
//
// Lógica pura, sin red ni DOM. La cuenta la hace la base; acá se lee con lista blanca y se arman los textos. Reglas de la pantalla:
//   · Nunca un total sin su cobertura (RC-12). Con las fichas cubriendo menos del 95 % de la venta del rubro, «debió» es un piso («al
//     menos») y la diferencia un techo («hasta»): lo que falta ligar aparece como diferencia y no es de nadie.
//   · Un día del período sin ventas cargadas es lo mismo: falta venta, así que todo es parcial, y se dice cuántos días.
//   · Con algo parcial, «de más» no prueba nada: va a «Todavía no se sabe», nunca a «Para mirar»; ni se acusa ni se descarta una falta. «De menos» sí: aun con lo poco que se
//     sabe, lo vendido ya pide más de lo que se gastó.
//   · Los totales comparan lo mismo de los dos lados. Lo que queda afuera se dice al lado, con su plata (`reparto`: suma justo el total).
//   · Lo que no se sabe es «—» con su motivo, nunca un cero (RC-5).
//   · Es por producto, nunca por persona (RC-13). Cortesías, aparte (D-RC-7).
import type { Consumo, FilaConsumo } from './consumoLogica'
import { parsearMonto, textoMonto, type Monto } from './fueraLogica'

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])
const txt = (x: unknown): string => (typeof x === 'string' ? x : '')
const num = (x: unknown): number | null => {
  if (x === null || x === undefined || x === '') return null
  const n = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(n) ? n : null
}
const cero = (x: unknown) => num(x) ?? 0

export interface Comparados { grupos: number; productos: number; mirar: number; seGasto: number | null; vendido: number | null; cortesia: number | null; /** 326: con lo que falta saber. null = la base todavía no lo trae. */ aparte: { cortesia: Monto; personal: Monto } | null; debio: number | null; diferencia: number | null; deMas: number | null; deMenos: number | null; parcial: boolean }
/** A dónde va lo gastado en el área. `dos_areas`: se compara con productos de la otra área, fuera del total de cada una. */
export type Clase = 'comparado' | 'sin_comparar' | 'sin_ficha' | 'no_van' | 'dos_areas'
const CLASES: readonly Clase[] = ['comparado', 'sin_comparar', 'sin_ficha', 'no_van', 'dos_areas']
export interface Parte { productos: number; crc: number; sinCosto: number }
export interface Costeado { crc: number | null; incompleto: boolean }
export interface Teorico {
  rubro: 'bebida' | 'comida'
  /** Parte de la venta del rubro con ficha publicada y completa (0 a 1). null = no hay venta cargada. */
  pct: number | null
  sinDecidir: number
  parcial: boolean
  diasConVenta: number
  /** Días del período sin ninguna factura cargada. */
  diasSinVenta: number
  comparados: Comparados
  compartidos: { grupos: number; diferencia: number | null; parcial: boolean }
  reparto: Readonly<Record<Clase, Parte>>
  cortesias: { comida: Costeado; bebida: Costeado }
  cortesiasSinDetalle: number
  /** 326: lo anotado en la app. `sueltos`: productos anotados que ninguna ficha lleva. null = base sin la 326. */
  anotado: { personal: number; cortesias: number; porSaber: PorSaber; /** Solo lo de esta área: lo único que puede explicar un «de más» suyo. */ deAca: PorSaber; sueltos: ReadonlyMap<string, number> } | null
  /** 326: lo gastado en el área menos lo que se fue aparte. `techo`: falta saber algo de lo aparte, puede ser menos. `piso`: falta contar o costear un producto, puede ser más. */
  costoArea: { crc: number | null; aparte: Monto; techo: boolean; piso: boolean; sinRestar: boolean; /** Se anotó más de lo que se gastó: no hay un costo que mostrar. */ pasado: boolean } | null
  personalEnPos: number
  /** Ingredientes de borradores sin producto ligado: no se sabe a cuál corresponden. */
  borradoresSinLigar: number
}
/** Lo que no se sabe y sigue adentro de la diferencia y del costo del área: `fichas` sin terminar, cortesías `genericas` y `dias` con venta sin comida del personal anotada. */
export interface PorSaber { fichas: number; genericas: number; dias: number }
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
  personal: number | null
  debio: number | null
  diferencia: number | null
  margen: number | null
  diferenciaCrc: number | null
  costoPosterior: boolean
  /** ¿Algún borrador de ficha lleva un producto del grupo? null = la base no lo dice. */
  enBorrador: boolean | null
  sinNumero: string[]
  esperado: number | null
}
export interface Detalle {
  productoId: string
  conteos: { fecha: string; producto: string; lugar: string; cantidad: number; muyDistinto: boolean; confirmado: boolean; aprobado: boolean }[]
  compras: { producto: string; tipo: string; factura: string; recibido: string | null; cantidad: number; aConfirmar: boolean }[]
  vendido: { codigo: string; nombre: string; fichaId: string; ficha: string; uds: number; udsCero: number; vendido: number | null; cortesia: number | null; incompleta: boolean; publicada: string | null }[]
  /** 326: lo que se sirvió sin cobrar y se anotó, por ficha. Nunca quién. */
  anotado: { nombre: string; cortesia: number | null; personal: number | null }[]
  sinLigar: { codigos: number; uds: number; primeros: { nombre: string; uds: number }[] }
}
export interface Debio { teorico: Teorico; grupos: Grupo[]; noVan: string[]; detalle: Detalle | null }

const costeado = (x: unknown): Costeado => ({ crc: num(obj(x).crc), incompleto: obj(x).incompleto === true })
const porSaber = (x: unknown): PorSaber => { const p = obj(x); return { fichas: cero(p.personal) + cero(p.cortesia), genericas: cero(p.genericas), dias: cero(p.dias) } }
const hayPorSaber = (p: PorSaber) => p.fichas + p.genericas + p.dias > 0
const lista = (x: unknown) => arr(x).map(txt).filter(Boolean)

/** Lo que agrega `inv_consumo_producto` a la respuesta de «Consumo». null = la base todavía no lo trae, o es el primer conteo. */
export function parsearDebio(d: unknown): Debio | null {
  const o = obj(d)
  if (!o.teorico) return null
  const t = obj(o.teorico); const c = obj(t.cobertura); const k = obj(t.comparados); const s = obj(t.compartidos); const re = obj(t.reparto); const co = obj(t.cortesias); const an = obj(t.anotado); const ca = obj(t.costo_area); const ps = obj(an.por_saber)
  const aca = porSaber(obj(an.por_area)[t.rubro === 'bebida' ? 'barra' : 'cocina'] ?? ps)
  return {
    teorico: {
      rubro: t.rubro === 'bebida' ? 'bebida' : 'comida', pct: num(c.pct), sinDecidir: cero(c.sin_decidir),
      parcial: t.parcial !== false || hayPorSaber(aca),      // si no lo dice, es parcial: nunca se da por completo sin saberlo. 326: lo que falta saber de esta área también puede explicar un «de más»
      diasConVenta: cero(t.dias_con_venta), diasSinVenta: cero(t.dias_sin_venta),
      comparados: { grupos: cero(k.grupos), productos: cero(k.productos), mirar: cero(k.mirar), seGasto: num(k.se_gasto_crc), vendido: num(k.vendido_crc), cortesia: num(k.cortesia_crc), aparte: k.personal ? { cortesia: parsearMonto(k.cortesia), personal: parsearMonto(k.personal) } : null, debio: num(k.debio_crc), diferencia: num(k.diferencia_crc), deMas: num(k.de_mas_crc), deMenos: num(k.de_menos_crc), parcial: k.parcial !== false },
      compartidos: { grupos: cero(s.grupos), diferencia: num(s.diferencia_crc), parcial: s.parcial !== false },
      reparto: Object.fromEntries(CLASES.map(x => { const y = obj(re[x]); return [x, { productos: cero(y.productos), crc: cero(y.crc), sinCosto: cero(y.sin_costo) }] })) as Record<Clase, Parte>,
      cortesias: { comida: costeado(co.comida), bebida: costeado(co.bebida) }, cortesiasSinDetalle: cero(t.cortesias_sin_detalle),
      anotado: t.anotado ? { personal: cero(an.personal), cortesias: cero(an.cortesias), porSaber: porSaber(ps), deAca: aca, sueltos: new Map(arr(an.sueltos).map(x => [txt(obj(x).p), cero(obj(x).q)])) } : null,
      costoArea: t.costo_area ? { crc: num(ca.crc), aparte: parsearMonto(ca.aparte), techo: ca.techo !== false, piso: ca.piso !== false, sinRestar: ca.sin_restar === true, pasado: ca.pasado === true } : null,
      personalEnPos: cero(t.personal_en_pos), borradoresSinLigar: cero(t.borradores_sin_ligar),
    },
    grupos: arr(o.grupos).map((x): Grupo => {
      const g = obj(x)
      return {
        id: txt(g.id), tipo: g.tipo === 'ingrediente' || g.tipo === 'colones' ? g.tipo : 'producto', productos: lista(g.productos), ingredientes: lista(g.ingredientes), unidad: txt(g.unidad) || null,
        estado: ESTADOS.includes(g.estado as EstadoGrupo) ? g.estado as EstadoGrupo : 'sin_dato', parte: g.parte === true, compartido: g.compartido === true, parcial: g.parcial !== false,
        seGasto: num(g.se_gasto), vendido: num(g.vendido), cortesia: num(g.cortesia), personal: num(g.personal), debio: num(g.debio), diferencia: num(g.diferencia), margen: num(g.margen), diferenciaCrc: num(g.diferencia_crc),
        costoPosterior: g.costo_posterior === true, enBorrador: typeof g.en_borrador === 'boolean' ? g.en_borrador : null, sinNumero: arr(g.sin_numero).map(y => txt(obj(y).nombre)).filter(Boolean), esperado: num(g.esperado),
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
    vendido: arr(o.vendido).map(x => { const c = obj(x); return { codigo: txt(c.codigo), nombre: txt(c.nombre), fichaId: txt(c.ficha_id), ficha: txt(c.ficha), uds: cero(c.uds), udsCero: cero(c.uds_cero), vendido: num(c.vendido), cortesia: num(c.cortesia), incompleta: c.incompleta === true, publicada: txt(c.publicada) || null } }),
    anotado: arr(o.anotado).map(x => { const c = obj(x); return { nombre: txt(c.nombre), cortesia: num(c.cortesia), personal: num(c.personal) } }),
    sinLigar: { codigos: cero(s.codigos), uds: cero(s.uds), primeros: arr(s.primeros).map(x => ({ nombre: txt(obj(x).nombre), uds: cero(obj(x).uds) })) },
  }
}

// ── En qué parte de la lista va cada producto ──────────────────────────────────────────────────────────────────────
/** mirar: la única que pide algo. faltan: «de más», pero falta venta o fichas y puede ser solo eso. bien: dentro de lo medible. */
export type Seccion = 'mirar' | 'negativo' | 'faltan' | 'bien' | 'sin_comparar' | 'sin_ficha' | 'no_van'
export const SECCIONES: readonly Seccion[] = ['mirar', 'negativo', 'faltan', 'bien', 'sin_comparar', 'sin_ficha', 'no_van']
/** Un renglón de la lista: un producto, o los varios de los que sale un ingrediente (se comparan juntos). */
export interface Renglon { id: string; seccion: Seccion; filas: FilaConsumo[]; grupo: Grupo | null; junto: boolean }

function seccionDe(g: Grupo): Seccion {
  if (g.estado === 'negativo') return 'negativo'
  if (g.diferencia === null || g.diferenciaCrc === null || g.estado === 'sin_dato' || g.estado === 'falta_dato') return 'sin_comparar'
  if (g.estado === 'medible') return 'bien'
  return (g.parcial || g.parte) && g.diferencia > 0 ? 'faltan' : 'mirar'
}
/** Cada producto del área en una sola sección; adentro, más plata de diferencia (o de gasto, si no hay diferencia) arriba. */
export function secciones(filas: readonly FilaConsumo[], d: Debio): Record<Seccion, Renglon[]> {
  const res = Object.fromEntries(SECCIONES.map(x => [x, []])) as unknown as Record<Seccion, Renglon[]>
  const juntos = new Map<string, Renglon>()
  for (const f of filas) {
    const g = d.grupos.find(x => x.productos.includes(f.producto_id)) ?? null
    const ya = g && juntos.get(g.id)
    if (ya) { ya.filas.push(f); continue }
    const seccion: Seccion = g ? seccionDe(g) : f.negativo ? 'negativo' : d.noVan.includes(f.producto_id) ? 'no_van' : 'sin_ficha'
    const x: Renglon = { id: f.producto_id, seccion, filas: [f], grupo: g, junto: !!g && g.tipo !== 'producto' }
    if (g && x.junto) juntos.set(g.id, x)
    res[seccion].push(x)
  }
  const plata = (x: Renglon) => Math.abs(x.grupo?.diferenciaCrc ?? 0)
  const gasto = (x: Renglon) => x.filas.reduce((a, f) => a + (f.colones ?? 0), 0)
  for (const k of SECCIONES) res[k].sort((a, b) => plata(b) - plata(a) || gasto(b) - gasto(a))      // sort es estable: a igual plata, el orden de la base
  return res
}
/** Cuántos de «Todavía no se sabe» se ven sin desplegar. */
export const A_LA_VISTA = 3
/** Primero los que ningún borrador lleva (cargar esas fichas no los explica); adentro de cada parte, el orden que traen: más plata arriba. */
export function repartirFaltan(xs: readonly Renglon[]): { vista: Renglon[]; resto: Renglon[] } {
  const sinBorrador = (x: Renglon) => x.grupo?.enBorrador === false
  const orden = [...xs.filter(sinBorrador), ...xs.filter(x => !sinBorrador(x))]
  return { vista: orden.slice(0, A_LA_VISTA), resto: orden.slice(A_LA_VISTA) }
}
/** Qué se sabe de las fichas de un renglón de «Todavía no se sabe», en pocas palabras. */
export const marcaBorrador = (g: Grupo | null): string | null =>
  !g || g.enBorrador === null ? null : g.enBorrador ? 'un borrador de ficha lo lleva' : 'ningún borrador de ficha lo lleva'
/** La plata que va al lado del título de una sección plegada. Lo compartido entre las áreas no suma (no está en los totales). */
export function montoSeccion(k: Seccion, xs: readonly Renglon[], t: Teorico, colones: (n: number | null) => string): string | null {
  if (k === 'faltan') return `hasta ${colonesConSigno(xs.reduce((a, x) => a + (x.grupo?.compartido ? 0 : x.grupo?.diferenciaCrc ?? 0), 0))}`
  if (k === 'bien') {      // con esto, el resumen de arriba cierra: lo de «Para mirar» + lo que falta saber + lo que puede errar el conteo
    const suma = (sg: 1 | -1) => xs.reduce((a, x) => a + (x.grupo?.compartido ? 0 : Math.max(sg * (x.grupo?.diferenciaCrc ?? 0), 0)), 0) * sg
    return `${colonesConSigno(suma(1))} / ${colonesConSigno(suma(-1))}`
  }
  if (k === 'sin_comparar' || k === 'sin_ficha' || k === 'no_van') return t.reparto[k].crc === 0 && xs.some(x => x.filas.some(f => f.colones === null)) ? '—' : colones(t.reparto[k].crc)
  return null
}

/** Lo que conviene saber de un renglón además de su número. null = nada. */
export function marcaGrupo(g: Grupo): string | null {
  const partes: string[] = []
  if (g.estado === 'falta_dato') partes.push('falta un dato para pasar la receta a la unidad del producto')
  if (g.parte && g.estado !== 'falta_dato') partes.push('a una parte de lo vendido le falta un dato: no está sumada')
  if (g.diferencia !== null && g.diferenciaCrc === null) partes.push(g.costoPosterior ? 'sin colones: el costo a mano se cargó después de ese conteo' : 'sin colones: falta el costo')
  if (g.tipo !== 'producto' && g.diferencia === null) {
    partes.push(g.estado === 'negativo' ? 'uno da negativo: falta una compra o un conteo' : g.sinNumero.length > 0 ? `falta el número de ${g.sinNumero.map(n => `«${n}»`).join(' y ')}` : 'falta un dato para compararlos')
  }
  return partes.length > 0 ? partes.join(' · ') : null
}
/** El rótulo del número grande. Con algo parcial, «de más» es lo máximo y «de menos», lo mínimo. */
export const rotuloDiferencia = (g: Grupo): string => {
  const n = g.diferencia ?? 0
  if (n === 0) return 'Diferencia'
  const p = g.parcial || g.parte
  return n > 0 ? `Se gastó de más${p ? ', hasta' : ''}` : `Se gastó de menos${p ? ', al menos' : ''}`
}

// ── Textos ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const porciento = (x: number): string => {
  const p = x * 100
  return `${p > 0 && p < 1 ? 'menos de 1' : p < 100 && p > 99 ? 99 : Math.round(p)} %`
}
export const conSigno = (n: number | null): string =>
  n === null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('es-CR', { maximumFractionDigits: 2 })}`
export const colonesConSigno = (n: number | null): string =>
  n === null ? '—' : `${Math.round(n) > 0 ? '+' : Math.round(n) < 0 ? '−' : ''}₡ ${Math.abs(Math.round(n)).toLocaleString('es-CR', { maximumFractionDigits: 0 })}`

const dias = (n: number) => (n === 1 ? '1 día' : `${n} días`)
const TOPE_PARCIAL = 0.95
/** Qué hace parcial al período: fichas sin ligar, días sin venta cargada, y (326) la comida o las cortesías que no se saben. */
const causas = (t: Teorico) => ({ fichas: t.pct === null || t.pct < TOPE_PARCIAL, ventas: t.diasSinVenta, saber: t.anotado && textoPorSaber(t.anotado.deAca) })
const juntar = (p: readonly string[]) => (p.length < 2 ? p.join('') : `${p.slice(0, -1).join(', ')} y ${p[p.length - 1]}`)
/** Por qué es parcial, en pocas palabras: «faltan fichas», «faltan ventas de 2 días», «falta la comida del personal de 2 días». */
export function queFalta(t: Teorico): string {
  const c = causas(t)
  const p = [c.fichas ? 'fichas' : null, c.ventas > 0 ? `ventas de ${dias(c.ventas)}` : null].filter((x): x is string => !!x)
  if (p.length === 0 && c.saber) return `falta ${c.saber}`
  return `faltan ${p.length > 0 ? p.join(' y ') : 'fichas'}${c.saber ? `, y ${c.saber}` : ''}`
}
/** Lo que puede haber detrás de «Todavía no se sabe»: ni se acusa ni se descarta una falta. */
export function textoFaltan(t: Teorico): string {
  const c = causas(t)
  const p = !t.parcial ? 'una ficha de la otra área sin cargar, un dato que falta' : [c.fichas || (c.ventas === 0 && !c.saber) ? 'una ficha sin cargar' : null, c.ventas > 0 ? 'ventas sin cargar' : null, c.saber && 'comida del personal o cortesías que nadie anotó'].filter(Boolean).join(', ')
  return `Se gastó más de lo que piden las fichas. Puede ser ${p} o una falta real: todavía no se puede afirmar.`
}
/** La única franja de arriba. null = está todo: no hay nada que avisar. */
export function franja(t: Teorico): { titulo: string; texto: string; ligar: boolean } | null {
  if (!t.parcial) return null
  const c = causas(t)
  const total = t.diasConVenta + t.diasSinVenta
  const faltanDias = c.ventas > 0 ? `faltan las ventas de ${c.ventas} de los ${total} días` : null
  if (t.pct === null) return { titulo: `Parcial: ${faltanDias ?? `no hay venta de ${t.rubro} cargada`}.`, texto: 'Sin ventas no se sabe cuánto debió gastarse.', ligar: false }
  const conFicha = t.pct < TOPE_PARCIAL || (!faltanDias && !c.saber) ? `las fichas cubren el ${porciento(t.pct)} de la ${t.rubro} vendida` : null
  return { titulo: `Parcial: ${juntar([conFicha, faltanDias, c.saber && `falta ${c.saber}`].filter((x): x is string => !!x))}.`, texto: 'Lo que sale «de más» puede ser solo eso.', ligar: !!conFicha }
}
/** Qué parte de lo gastado se está comparando y cuánta plata queda en cada grupo de afuera. `total`: lo gastado en el área. */
export function textoReparto(t: Teorico, total: number, colones: (n: number | null) => string): { comparado: string; afuera: string | null } {
  const r = t.reparto
  const uno = (k: Clase, n: string) => r[k].crc > 0 || r[k].sinCosto > 0 ? `${n} ${colones(r[k].crc)}${r[k].sinCosto > 0 ? ` (${r[k].sinCosto} sin costo, no ${r[k].sinCosto === 1 ? 'suma' : 'suman'})` : ''}` : null
  const p = [uno('sin_ficha', 'sin ficha'), uno('sin_comparar', 'con ficha y sin poder comparar'), uno('dos_areas', 'se compara junto con la otra área'), uno('no_van', 'no van en recetas')].filter(Boolean)
  return {
    comparado: total > 0 ? `Se compara el ${porciento(r.comparado.crc / total)} de lo gastado: ${colones(r.comparado.crc)} de ${colones(total)}.` : 'Todavía no hay gasto con costo para comparar.',
    afuera: p.length > 0 ? `Queda afuera: ${p.join(' · ')}.` : null,
  }
}
export const SIN_COMPARADOS = 'Todavía no hay ningún producto para comparar: hace falta que tenga los dos conteos, una ficha que diga cuánto lleva y su costo.'
/** Lo que falta saber, en palabras: «la comida del personal de 6 días, 2 cortesías sin decir qué fueron y 1 ficha sin terminar». null = nada. */
export function textoPorSaber(p: PorSaber): string | null {
  const x = [p.dias > 0 && `la comida del personal de ${dias(p.dias)}`, p.genericas > 0 && (p.genericas === 1 ? '1 cortesía sin decir qué fue' : `${p.genericas} cortesías sin decir qué fueron`),
    p.fichas > 0 && (p.fichas === 1 ? '1 anotación o cortesía con la ficha sin terminar' : `${p.fichas} anotaciones o cortesías con la ficha sin terminar`)].filter((y): y is string => !!y)
  return x.length === 0 ? null : x.length === 1 ? x[0] : `${x.slice(0, -1).join(', ')} y ${x[x.length - 1]}`
}
export function textoDebio(t: Teorico, colones: (n: number | null) => string): string | null {
  const k = t.comparados
  if (k.grupos === 0) return null
  // lo de esta área; lo de la otra, solo si toca un producto que usan las dos (la base lo dice con «al menos»)
  const falta = t.anotado && (textoPorSaber(t.anotado.deAca) ?? (k.aparte && (k.aparte.cortesia.alMenos || k.aparte.personal.alMenos) ? textoPorSaber(t.anotado.porSaber) : null))
  const partes = k.aparte ? `cortesías ${textoMonto(k.aparte.cortesia, colones)} + comida del personal ${textoMonto(k.aparte.personal, colones)}` : `cortesías ${colones(k.cortesia)}`
  const cuenta = `De lo que se compara: se gastó ${colones(k.seGasto)} y debió gastarse ${k.parcial || falta ? 'al menos ' : ''}${colones(k.debio)} (lo vendido ${colones(k.vendido)} + ${partes}).`
  if (!t.anotado) return `${cuenta} La comida del personal todavía no se anota${t.personalEnPos > 0 ? ` (el PoS marcó ${t.personalEnPos})` : ''}: queda dentro de la diferencia.`
  return falta ? `${cuenta} Falta ${falta}: sigue dentro de la diferencia.` : cuenta
}
/** El costo del área limpio (RC-14): el único que sirve para compararla. Firme solo si no falta nada; si no, dice para dónde puede errar. null = la base no lo trae. */
export function textoCostoArea(t: Teorico, area: string, colones: (n: number | null) => string): { monto: string; falta: string | null; sabidos: string | null } | null {
  const c = t.costoArea
  if (!c) return null
  const x = [t.anotado && textoPorSaber(t.anotado.porSaber), c.sinRestar ? 'restar algo anotado que no tiene conteo o costo' : null, c.piso ? 'contar o costear algún producto' : null].filter(Boolean)
  // cuánto de esto se sabe: los días con venta en que Cocina anotó la comida (o dijo que no hubo)
  const sabidos = t.anotado && t.diasConVenta > 0 ? `Comida del personal anotada: ${Math.max(t.diasConVenta - t.anotado.porSaber.dias, 0)} de ${dias(t.diasConVenta)}.` : null
  if (c.pasado) return { monto: `Costo de ${area}, sin cortesías ni comida del personal: —`, falta: `Lo anotado aparte (${textoMonto(c.aparte, colones)}) pasa lo que se gastó: hay una anotación, un conteo o una compra mal.`, sabidos }
  const como = c.crc === null ? '' : c.techo && c.piso ? 'por ahora ' : c.techo ? 'hasta ' : c.piso ? 'al menos ' : ''
  return { monto: `Costo de ${area}, sin cortesías ni comida del personal: ${como}${colones(c.crc)}`, falta: x.length > 0 ? `Falta ${x.join('; ')}.` : null, sabidos }
}
/** Sin la 326 en la base. Con ella, lo dice «Comida del personal y cortesías», al pie, con el costo de cada día. */
export function textoCortesias(t: Teorico, colones: (n: number | null) => string): string | null {
  if (t.anotado) return null
  const uno = (n: string, c: Costeado) => c.crc === null && !c.incompleto ? null : `${n} ${c.incompleto ? 'al menos ' : ''}${colones(c.crc ?? (c.incompleto ? null : 0))}`
  const p = [uno('comida', t.cortesias.comida), uno('bebida', t.cortesias.bebida)].filter((x): x is string => x !== null)
  const s = t.cortesiasSinDetalle > 0 ? `Sin detalle (no dicen qué fue): ${t.cortesiasSinDetalle}; quedan dentro de la diferencia.` : null
  if (p.length === 0 && !s) return null
  return [p.length > 0 ? `Cortesías de todo el local, con su plato: ${p.join(' · ')}. Van aparte: no son diferencia.` : 'Cortesías.', s].filter(Boolean).join(' ')
}

// ── «Esperado», en la revisión de un lugar (antes de aprobar) ───────────────────────────────────────────────────────
/** Lo que debería haber del producto entero. `desde`: el conteo del que parte. */
/** `faltaCompra`: la cuenta da negativo (se vendió más de lo que había): nunca se muestra un «esperado» bajo cero. */
export interface Esperado { cantidad: number; margen: number; parcial: boolean; faltaCompra: boolean }
export interface Esperados { desde: string; porProducto: ReadonlyMap<string, Esperado> }
export function esperadosDe(c: Pick<Consumo, 'desde' | 'debio'>): Esperados | null {
  if (!c.desde || !c.debio) return null
  const m = new Map<string, Esperado>()
  for (const g of c.debio.grupos) {
    if (g.tipo === 'producto' && g.esperado !== null) m.set(g.productos[0], { cantidad: Math.max(g.esperado, 0), margen: g.margen ?? 0, parcial: g.parcial || g.parte, faltaCompra: g.esperado < -(g.margen ?? 0) })
  }
  return { desde: c.desde, porProducto: m }
}
/**
 * ¿Lo contado se aleja de lo esperado más que el margen? Solo si el lugar es el único del producto (si no, falta sumar los otros).
 * Con fichas sin ligar, «esperado» es un techo: que haya MENOS no dice nada; que haya MÁS, sí.
 */
export function marcaEsperado(f: { contado: number | null; lugares: number; compartido: boolean }, e: Esperado | undefined): string | null {
  if (e?.faltaCompra) return '⚑ falta una compra: se vendió más de lo que había'      // vale en cualquier lugar: es del producto entero
  if (!e || f.contado === null || f.lugares > 1 || f.compartido) return null
  if (f.contado > e.cantidad + e.margen) return '⚑ hay más de lo esperado: ¿falta una compra o está mal contado?'
  if (!e.parcial && f.contado < e.cantidad - e.margen) return '⚑ hay menos de lo esperado: conviene recontar antes de aprobar'
  return null
}
