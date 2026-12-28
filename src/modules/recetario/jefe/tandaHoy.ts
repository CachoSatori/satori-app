/**
 * «Hoy: 5 recetas» (mejoras 1 y 2 del recorrido del 27-dic). Con 125 fichas por revisar la tablet mostraba 125 filas y nadie
 * empezaba: el jefe ve cinco, las que más venta destraban, y sigue si quiere. Lógica PURA; quien la guarda es `almacenJefe`.
 *
 *  · La tanda es del día (Costa Rica) y del jefe, y no se mueve mientras trabaja: enviar una no trae otra en su lugar.
 *  · Lo devuelto y lo que quedó a medias entra siempre, aunque la tanda ya estuviera armada: es trabajo empezado.
 *  · Las que no están escritas nunca entran solas: llevan más tiempo y van aparte, al final.
 *  · Los porcentajes salen de la prioridad que guarda el dueño. Sin ninguna cargada no se habla de porcentaje.
 */
import type { FichaJefe } from './jefeLogica'

export const POR_TANDA = 5
export interface Tanda { dia: string; ids: string[] }

/** Una ficha por revisar, en el orden de la lista. `empezada`: devuelta, o con algo en este aparato sin enviar. */
export interface PorHacer { id: string; empezada: boolean; aparte: boolean }

/** Las de hoy. Con la tanda de otro día (o ninguna) arma una nueva; con la de hoy, solo suma lo empezado que falte. */
export function tandaDe(guardada: Tanda | null, hoy: string, porHacer: readonly PorHacer[], existen: ReadonlySet<string>): Tanda {
  const empezadas = porHacer.filter(p => p.empezada).map(p => p.id)
  const deHoy = guardada?.dia === hoy ? guardada.ids.filter(id => existen.has(id)) : []
  if (deHoy.length > 0) return { dia: hoy, ids: [...deHoy, ...empezadas.filter(id => !deHoy.includes(id))] }
  return sumar({ dia: hoy, ids: empezadas }, porHacer, Math.max(0, POR_TANDA - empezadas.length))
}
/** «Seguir con 5 más». */
export function sumar(t: Tanda, porHacer: readonly PorHacer[], cuantas = POR_TANDA): Tanda {
  return { dia: t.dia, ids: [...t.ids, ...porHacer.filter(p => !p.aparte && !t.ids.includes(p.id)).slice(0, cuantas).map(p => p.id)] }
}

/** Minutos para esas fichas: 40 s cada una y 35 s por dato que falta (estimación; se ajusta con la primera semana real). */
export const minutos = (datosQueFaltan: readonly number[]): number =>
  Math.ceil(datosQueFaltan.reduce((s, n) => s + 40 + 35 * n, 0) / 60)

/** ¿El dueño ya cargó la prioridad por venta? */
export const hayPrioridad = (fichas: readonly Pick<FichaJefe, 'ventaPct'>[]) => fichas.some(f => f.ventaPct > 0)

/**
 * Qué parte de la venta frena lo que falta (0 a 100), o null sin prioridad. No se usa `falta_pct` de la base: suma cada
 * preparación además de los platos que la llevan (una salsa de 20 platos cuenta 21 veces) y con la prioridad cargada da 100.
 * Acá cada plato cuenta una vez, y está frenado si falta él o alguna de sus preparaciones.
 */
export function ventaFrenada(fichas: readonly FichaJefe[], falta: (id: string) => boolean): number | null {
  if (!hayPrioridad(fichas)) return null
  const subs = new Map(fichas.map(f => [f.id, f.lineas.flatMap(l => (l.subId ? [l.subId] : []))]))
  const frenada = (id: string, camino: readonly string[]): boolean =>
    falta(id) || (subs.get(id) ?? []).some(s => !camino.includes(s) && frenada(s, [...camino, id]))
  return Math.min(100, fichas.filter(f => f.tipo !== 'preparacion' && frenada(f.id, [])).reduce((s, f) => s + f.ventaPct, 0))
}
/** «el 54 %», sin decimales: suma de partes ya redondeadas. */
export const pctEntero = (x: number) => (x > 0 && x < 1 ? 'menos del 1 %' : `el ${Math.round(x)} %`)
