/** «Recetas por revisar»: qué pasa con el renglón al elegir otro ingrediente o tocar «No sé». Lógica pura. */
import { baseUnidad, esAgregada, mismoRef, volverAComoEstaba, type LineaRev, type Ref } from './jefeLogica'
import { textoCantidad } from './revisionLocal'
import type { UnidadReceta } from '../logica/unidades'

/**
 * Pone `ref` en el renglón. Una cantidad es de SU ingrediente: al cambiarlo se vuelve a preguntar «¿cuánto?» y la de antes queda
 * de ayuda (con ella se va la nota, que hablaba del otro). Se conserva sola cuando es la que la ficha traía para un renglón
 * sin identificar («Agua · 500 ml» → cuál agua), o si se elige el mismo.
 */
export function elegirRef(l: LineaRev, ref: Ref, unidad: UnidadReceta): LineaRev {
  const limpia = { noLleva: false, noSe: false, dudaTexto: null }
  if (mismoRef(l.ref, ref)) return { ...l, ...limpia }
  if (l.original?.ref && mismoRef(l.original.ref, ref)) return { ...volverAComoEstaba(l), ...limpia }
  const sinIdentificar = l.ref === null || (l.original?.ref === null && l.cantidad === l.original.cantidad && l.unidad === l.original.unidad)
  const sirve = l.unidad === 'a_gusto' || ((l.cantidad ?? 0) > 0 && l.unidad !== null && (ref.tipo === 'sub' || baseUnidad(l.unidad) === ref.medida))
  if (sinIdentificar && sirve) return { ...l, ...limpia, ref, deEncuesta: false }
  const cant = textoCantidad({ ...l, ...limpia })
  return { ...l, ...limpia, ref, deEncuesta: false, unidad, cantidad: null, nota: null, anterior: l.ref && cant ? `${l.ref.nombre} · ${cant}` : l.anterior }
}
/** Lo que dice la ficha adentro de una duda ya enviada, para no anidar «No sé: «No sé: …»». */
export function loDicho(t: string): string {
  const m = /(?:^No sé|sin escribir|En la ficha dice): «(.+)»$/.exec(t)
  return m ? loDicho(m[1]) : t
}
const dudaDeAntes = (l: LineaRev): string | null => l.original?.dudaTexto ?? (l.k.startsWith('d') ? l.dicho : null)
/** «No sé» o «sin escribir» en «¿cuál es?»: lo elegido deja de valer y el renglón vuelve a decir lo que venía. */
const sinElegir = (l: LineaRev): Partial<LineaRev> => (l.original
  ? { ref: l.original.ref, cantidad: l.original.cantidad, unidad: l.original.unidad, nota: l.original.nota, anterior: undefined }
  : l.hueco === 'cual' && l.dicho ? { ref: null, cantidad: null } : {})
export const noSeCual = (l: LineaRev): Partial<LineaRev> => ({ ...sinElegir(l), noSe: true, noLleva: false, dudaTexto: dudaDeAntes(l) })
export const prepSinEscribir = (l: LineaRev): Partial<LineaRev> =>
  ({ ...sinElegir(l), noSe: true, noLleva: false, dudaTexto: `Es una preparación nuestra sin escribir: «${loDicho(l.dicho ?? '').slice(0, 120)}»` })
/** «No sé» en «¿cuánto?»: si el ingrediente lo eligió el jefe, la duda dice ese y lo que venía (puede haber elegido mal). */
export function noSeCuanto(l: LineaRev): Partial<LineaRev> {
  const venia = l.dicho ? loDicho(l.dicho) : l.original?.ref?.nombre
  const elegido = !esAgregada(l) && l.ref && venia && (l.original ? !mismoRef(l.ref, l.original.ref) : l.hueco === 'cual')
  return { noSe: true, noLleva: false, dudaTexto: elegido ? `No sé cuánto: «${l.ref!.nombre.slice(0, 80)}». En la ficha dice: «${venia.slice(0, 80)}»` : l.ref ? null : dudaDeAntes(l) }
}
