/**
 * Las dos estaciones del área Cocina: Cocina y Sushi (decisión del dueño, 28-dic: una segunda persona revisa sushi). Lógica PURA.
 *
 *  · La base manda juntas las de cocina y las de sushi (`_recetario_area_jefe`, mig 292), cada una con su `area`.
 *  · Cada receta sale en UNA sola estación: la suma de las dos es siempre el total. Lo que no se reconoce (vacío u otra
 *    palabra) sale en Cocina, marcado «sin estación»: el importador ya usa Cocina cuando la ficha de Drive no la trae.
 *  · Barra no tiene estaciones.
 */
import type { AreaJefe, FichaJefe } from './jefeLogica'

export type Estacion = 'cocina' | 'sushi'
export const NOMBRE_ESTACION: Record<Estacion, string> = { cocina: 'Cocina', sushi: 'Sushi' }
export const ESTACIONES: readonly Estacion[] = ['cocina', 'sushi']
export const otraEstacion = (e: Estacion): Estacion => (e === 'cocina' ? 'sushi' : 'cocina')

const reconocida = (area: string): Estacion | null => {
  const a = area.trim().toLowerCase()
  return a === 'cocina' || a === 'sushi' ? a : null
}
export const sinEstacion = (f: Pick<FichaJefe, 'area'>): boolean => reconocida(f.area) === null
export const estacionDe = (f: Pick<FichaJefe, 'area'>): Estacion => reconocida(f.area) ?? 'cocina'

/** Las que ve quien revisa. Barra: todas. Cocina sin estación elegida: ninguna (la pantalla pregunta primero). */
export function deEstacion<T extends Pick<FichaJefe, 'area'>>(fichas: readonly T[], area: AreaJefe, e: Estacion | null): T[] {
  return area === 'barra' ? [...fichas] : fichas.filter(f => estacionDe(f) === e)
}
