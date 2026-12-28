// Las estaciones de Cocina · lógica pura. Todo ficticio.
import { expect, it } from 'vitest'
import { deEstacion, estacionDe, sinEstacion } from './estaciones'

const f = (id: string, area: string) => ({ id, area })
const MEZCLA = [f('a', 'cocina'), f('b', 'sushi'), f('c', ''), f('d', 'Sushi '), f('e', 'postres'), f('g', 'sushi')]

it('cada una sale en una sola estación; lo que no se reconoce, en Cocina y marcado', () => {
  expect(deEstacion(MEZCLA, 'cocina', 'sushi').map(x => x.id)).toEqual(['b', 'd', 'g'])
  expect(deEstacion(MEZCLA, 'cocina', 'cocina').map(x => x.id)).toEqual(['a', 'c', 'e'])
  expect(MEZCLA.filter(sinEstacion).map(x => x.id)).toEqual(['c', 'e'])
  expect(estacionDe(f('x', 'barra'))).toBe('cocina')
})
it('Barra no reparte nada; Cocina sin elegir no muestra ninguna', () => {
  expect(deEstacion(MEZCLA, 'barra', null)).toEqual(MEZCLA)
  expect(deEstacion(MEZCLA, 'cocina', null)).toEqual([])
})
