/**
 * Cómo le dicen en cada local a las áreas del PoS (dueño, 24-dic: en Santa Teresa, M = «Salón» y 3 = «Barra»). ÚNICO lugar con
 * esos nombres; el orden es el de la grilla de mesas. El PoS manda solo el código: un área o un local que no está acá se
 * muestra con su código («Área X») y va después. No se inventa ni se hereda de otro local.
 */
import { localActual } from '../../shared/api/club'

const AREAS: Record<string, ReadonlyArray<{ codigo: string; nombre: string }>> = {
  'santa-teresa': [{ codigo: 'M', nombre: 'Salón' }, { codigo: '3', nombre: 'Barra' }],
}
const delLocal = (local: string | null) => (local ? AREAS[local] : undefined) ?? []

export const nombreArea = (area: string | null | undefined, local: string | null = localActual()): string | null =>
  area ? delLocal(local).find(a => a.codigo === area)?.nombre ?? `Área ${area}` : null

/** Primero las que tienen nombre, en el orden de arriba; después el resto, por código. */
export function compararAreas(a: string, b: string, local: string | null = localActual()): number {
  const puesto = (x: string) => { const i = delLocal(local).findIndex(y => y.codigo === x); return i < 0 ? Infinity : i }
  const pa = puesto(a), pb = puesto(b)
  return pa === pb ? a.localeCompare(b, 'es', { numeric: true }) : pa - pb
}
