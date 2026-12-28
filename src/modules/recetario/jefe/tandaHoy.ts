/**
 * «Hoy: 5 recetas» (mejoras 1 y 2 del recorrido del 27-dic). Con 125 fichas por revisar la tablet mostraba 125 filas y nadie
 * empezaba: el jefe ve cinco y sigue si quiere. Lógica PURA; quien la guarda es `almacenJefe`.
 *
 *  · El orden es por plato, del que más vende al que menos: primero lo que le falta, después el plato. Así cada tanda deja
 *    platos enteros. Por la venta que destraba cada receta sola, las salsas que llevan todos iban primero y a las 30 recetas
 *    había la mitad de venta completa.
 *  · La tanda es del día (Costa Rica) y del jefe, y no se mueve mientras trabaja: enviar una no trae otra en su lugar.
 *  · Lo devuelto y lo que quedó a medias entra siempre, aunque la tanda ya estuviera armada: es trabajo empezado.
 *  · Las que no están escritas nunca entran solas: llevan más tiempo y van aparte, al final.
 *  · El avance se dice en platos completos, no en porcentaje de la venta: los combos suman su venta a los platos que llevan y
 *    la tablet no recibe cuánto es de cada uno. `falta_pct` de la base cuenta además cada preparación.
 */
import { normalizar } from '../../../shared/fe/sugerencias'
import type { FichaJefe } from './jefeLogica'

export const POR_TANDA = 5
/** `porVenta`: se armó con la prioridad del dueño ya cargada. */
export interface Tanda { dia: string; ids: string[]; porVenta: boolean }

/** Una ficha por revisar, en el orden de la lista. `empezada`: devuelta, o con algo en este aparato sin enviar. */
export interface PorHacer { id: string; empezada: boolean; aparte: boolean }

/** Las de hoy. Con la tanda de otro día (o ninguna) arma una nueva; con la de hoy, solo suma lo empezado que falte. Si se
 *  armó antes de que llegara la prioridad y no se empezó ninguna, se arma de nuevo; si ya empezó, no se le mueve la lista. */
export function tandaDe(guardada: Tanda | null, hoy: string, porHacer: readonly PorHacer[], existen: ReadonlySet<string>, porVenta: boolean): Tanda {
  const empezadas = porHacer.filter(p => p.empezada).map(p => p.id)
  const deHoy = guardada?.dia === hoy ? guardada.ids.filter(id => existen.has(id)) : []
  const sinEmpezar = deHoy.every(id => porHacer.some(p => p.id === id && !p.empezada))
  if (deHoy.length > 0 && !(porVenta && !guardada!.porVenta && sinEmpezar)) {
    return { dia: hoy, ids: [...deHoy, ...empezadas.filter(id => !deHoy.includes(id))], porVenta: guardada!.porVenta }
  }
  return sumar({ dia: hoy, ids: empezadas, porVenta }, porHacer, Math.max(0, POR_TANDA - empezadas.length))
}
/** «Seguir con 5 más». */
export function sumar(t: Tanda, porHacer: readonly PorHacer[], cuantas = POR_TANDA): Tanda {
  return { ...t, ids: [...t.ids, ...porHacer.filter(p => !p.aparte && !t.ids.includes(p.id)).slice(0, cuantas).map(p => p.id)] }
}

/** Minutos para esas fichas: 40 s cada una y 35 s por dato que falta (estimación; se ajusta con la primera semana real). */
export const minutos = (datosQueFaltan: readonly number[]): number =>
  Math.ceil(datosQueFaltan.reduce((s, n) => s + 40 + 35 * n, 0) / 60)

/** ¿El dueño ya cargó la prioridad por venta? */
export const hayPrioridad = (fichas: readonly Pick<FichaJefe, 'ventaPct'>[]) => fichas.some(f => f.ventaPct > 0)

/**
 * Lo que vende cada plato por su cuenta, SOLO para ordenar: a `ventaPct` se le saca la de los combos que lo nombran. El vínculo
 * no llega a la tablet: se busca el nombre del plato en el renglón que el importador marcó «es un plato, no una preparación».
 * Es una estimación: no se muestra.
 */
export function ventaPropia(fichas: readonly FichaJefe[]): Map<string, number> {
  const platos = fichas.filter(f => f.tipo !== 'preparacion').map(f => ({ f, n: normalizar(f.nombre) ?? '' })).filter(p => p.n !== '')
    .sort((a, b) => b.n.length - a.n.length)
  const combos = new Map<string, FichaJefe[]>()
  for (const c of fichas) {
    const renglones = new Set(c.huecos.filter(h => h.tipo === 'subreceta_no_preparacion').map(h => h.linea))
    const llevados = c.afuera.filter(a => renglones.has(a.orden)).map(a => normalizar(a.texto ?? '') ?? '')
      .map(t => platos.find(p => p.f.id !== c.id && t.includes(p.n))?.f.id)
    for (const id of new Set(llevados)) if (id) combos.set(id, [...(combos.get(id) ?? []), c])
  }
  const propia = (f: FichaJefe, camino: readonly string[]): number =>
    Math.max(0, f.ventaPct - (combos.get(f.id) ?? []).filter(c => !camino.includes(c.id)).reduce((s, c) => s + propia(c, [...camino, f.id]), 0))
  return new Map(platos.map(({ f }) => [f.id, propia(f, [])]))
}

/** Lo que hace falta saber de una ficha para ordenar y contar. */
export interface Estado {
  /** Falta que el jefe la mande. */
  falta: boolean
  /** Y todavía no está escrita. */
  sinEscribir: boolean
  /** Mandada o publicada, con receta y sin dudas. */
  lista: boolean
  /** Mandada como «No lo hacemos más». */
  baja: boolean
  /** Las preparaciones que lleva, como están ahora. `publicada` decide si es de otra área. */
  subs: readonly { id: string; publicada: boolean }[]
}

/**
 * El orden de trabajo. Devueltas primero; después plato por plato, del que más vende al que menos: lo que le falta (de adentro
 * hacia afuera) y él. Los que dependen de algo sin escribir van detrás de los que se pueden terminar. Al final, lo que no se
 * vende o no lo lleva ningún plato. Cada ficha sale una vez. Sin prioridad cargada, el orden que traen.
 */
export function ordenPorPlato(fichas: readonly FichaJefe[], estado: (id: string) => Estado | undefined): FichaJefe[] {
  if (!hayPrioridad(fichas)) return [...fichas]
  const porId = new Map(fichas.map(f => [f.id, f]))
  const propia = ventaPropia(fichas)
  const trabado = (id: string, camino: readonly string[] = []): boolean =>
    estado(id)?.sinEscribir === true || (estado(id)?.subs ?? []).some(s => !camino.includes(s.id) && trabado(s.id, [...camino, id]))
  const vende = (f: FichaJefe) => propia.get(f.id) ?? 0
  const platos = fichas.filter(f => f.tipo !== 'preparacion').map(f => ({ f, v: vende(f), t: trabado(f.id) }))
    .sort((a, b) => Number(b.v > 0) - Number(a.v > 0) || Number(a.t) - Number(b.t) || b.v - a.v)
  const salida = new Set<FichaJefe>(fichas.filter(f => f.estado === 'devuelta'))
  const visto = new Set<string>()
  const poner = (id: string) => {
    const f = porId.get(id)
    if (!f || visto.has(id)) return
    visto.add(id)
    for (const s of estado(id)?.subs ?? []) poner(s.id)
    salida.add(f)
  }
  for (const p of platos) poner(p.f.id)
  for (const f of fichas) poner(f.id)
  return [...salida]
}

/** Platos completos: mandados o publicados, sin dudas, y lo mismo todas sus preparaciones. Los que ya no se hacen no cuentan. */
export function platosCompletos(fichas: readonly FichaJefe[], estado: (id: string) => Estado | undefined): { hechos: number; total: number } {
  const completa = (id: string, camino: readonly string[]): boolean => {
    const e = estado(id)
    return !!e?.lista && e.subs.every(s => (estado(s.id) ? !camino.includes(s.id) && completa(s.id, [...camino, id]) : s.publicada))
  }
  const platos = fichas.filter(f => f.tipo !== 'preparacion' && !estado(f.id)?.baja)
  return { hechos: platos.filter(f => completa(f.id, [])).length, total: platos.length }
}
