// «Hoy: 5 recetas» · lógica pura. Todo ficticio.
import { describe, expect, it } from 'vitest'
import { ordenar, type FichaJefe } from './jefeLogica'
import { hayPrioridad, minutos, pctEntero, tandaDe, ventaFrenada, type PorHacer } from './tandaHoy'

const p = (id: string, x: Partial<PorHacer> = {}): PorHacer => ({ id, empezada: false, aparte: false, ...x })
const OCHO = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(x => p(x))
const todos = new Set([...OCHO.map(x => x.id), 'z'])
const HOY = '2026-12-28'

describe('la tanda', () => {
  it('sin tanda o con la de ayer: las cinco primeras; las que no están escritas nunca entran solas', () => {
    expect(tandaDe(null, HOY, [p('z', { aparte: true }), ...OCHO], todos).ids).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(tandaDe({ dia: '2026-12-27', ids: ['g', 'h'] }, HOY, OCHO, todos)).toEqual({ dia: HOY, ids: ['a', 'b', 'c', 'd', 'e'] })
  })
  it('enviar una no trae otra en su lugar', () => {
    const t = tandaDe(null, HOY, OCHO, todos)
    expect(tandaDe(t, HOY, OCHO.slice(3), todos).ids).toEqual(t.ids)
  })
  it('lo devuelto o a medias entra siempre: primero en una nueva, sumado en la de hoy', () => {
    const conH = OCHO.map(x => (x.id === 'h' ? p('h', { empezada: true }) : x))
    expect(tandaDe(null, HOY, conH, todos).ids).toEqual(['h', 'a', 'b', 'c', 'd'])
    expect(tandaDe({ dia: HOY, ids: ['a', 'b'] }, HOY, conH, todos).ids).toEqual(['a', 'b', 'h'])
  })
  it('una ficha que ya no está en la lista no cuenta como hecha', () => {
    expect(tandaDe({ dia: HOY, ids: ['a', 'borrada'] }, HOY, OCHO, todos).ids).toEqual(['a'])
  })
  it('minutos: 40 s por ficha y 35 s por dato, para arriba', () => {
    expect([minutos([0]), minutos([0, 0, 2, 1, 0]), minutos([])]).toEqual([1, 6, 0])
  })
})

const f = (id: string, tipo: string, ventaPct: number, subs: string[] = []) =>
  ({ id, nombre: id, tipo, ventaPct, estado: 'por_revisar', lineas: subs.map(subId => ({ subId })) }) as unknown as FichaJefe
describe('la venta que frena lo que falta', () => {
  // una salsa (30 %) que llevan los dos platos: la base sumaría 30 + 20 + 10 = 60
  const fichas = [f('salsa', 'preparacion', 30), f('uno', 'plato', 20, ['salsa']), f('dos', 'plato', 10, ['salsa'])]
  const con = (...faltan: string[]) => ventaFrenada(fichas, id => faltan.includes(id))
  it('cada plato cuenta una vez, y sigue frenado si le falta una preparación', () => {
    expect(con('salsa', 'uno', 'dos')).toBe(30)
    expect(con('salsa')).toBe(30)
    expect(con('uno')).toBe(20)
    expect(con()).toBe(0)
  })
  it('en cadena, y una preparación que se lleva a sí misma no cuelga', () => {
    const cadena = [f('base', 'preparacion', 20, ['mezcla']), f('mezcla', 'preparacion', 20, ['base']), f('uno', 'plato', 20, ['mezcla'])]
    expect(ventaFrenada(cadena, id => id === 'base')).toBe(20)
    expect(ventaFrenada(cadena, () => false)).toBe(0)
  })
  it('sin prioridad cargada no hay porcentaje: null, nunca 0', () => {
    const sin = fichas.map(x => ({ ...x, ventaPct: 0 }))
    expect(hayPrioridad(sin)).toBe(false)
    expect(ventaFrenada(sin, () => true)).toBeNull()
  })
  it('en palabras', () => { expect([pctEntero(53.96), pctEntero(0.4)]).toEqual(['el 54 %', 'menos del 1 %']) })
})
it('ordenar: por la venta que destraba y, a igual venta, la preparación antes que su plato; sin prioridad, por nombre', () => {
  expect(ordenar([f('a-plato', 'plato', 12), f('salsa', 'preparacion', 12), f('z-plato', 'plato', 40)]).map(x => x.id)).toEqual(['z-plato', 'salsa', 'a-plato'])
  expect(ordenar([f('b', 'preparacion', 0), f('a', 'plato', 0)]).map(x => x.id)).toEqual(['a', 'b'])
})
