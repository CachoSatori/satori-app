// «Hoy: 5 recetas» · lógica pura. Todo ficticio.
import { describe, expect, it } from 'vitest'
import type { FichaJefe } from './jefeLogica'
import { minutos, ordenPorPlato, platosCompletos, tandaDe, ventaPropia, type Estado, type PorHacer } from './tandaHoy'

const p = (id: string, x: Partial<PorHacer> = {}): PorHacer => ({ id, empezada: false, aparte: false, ...x })
const OCHO = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(x => p(x))
const todos = new Set([...OCHO.map(x => x.id), 'z'])
const HOY = '2026-12-28'

describe('la tanda', () => {
  it('sin tanda o con la de ayer: las cinco primeras; las que no están escritas nunca entran solas', () => {
    expect(tandaDe(null, HOY, [p('z', { aparte: true }), ...OCHO], todos, true).ids).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(tandaDe({ dia: '2026-12-27', ids: ['g', 'h'], porVenta: true }, HOY, OCHO, todos, true)).toEqual({ dia: HOY, ids: ['a', 'b', 'c', 'd', 'e'], porVenta: true })
  })
  it('enviar una no trae otra en su lugar', () => {
    const t = tandaDe(null, HOY, OCHO, todos, true)
    expect(tandaDe(t, HOY, OCHO.slice(3), todos, true).ids).toEqual(t.ids)
  })
  it('lo devuelto o a medias entra siempre: primero en una nueva, sumado en la de hoy', () => {
    const conH = OCHO.map(x => (x.id === 'h' ? p('h', { empezada: true }) : x))
    expect(tandaDe(null, HOY, conH, todos, true).ids).toEqual(['h', 'a', 'b', 'c', 'd'])
    expect(tandaDe({ dia: HOY, ids: ['a', 'b'], porVenta: true }, HOY, conH, todos, true).ids).toEqual(['a', 'b', 'h'])
  })
  it('una ficha que ya no está en la lista no cuenta como hecha', () => {
    expect(tandaDe({ dia: HOY, ids: ['a', 'borrada'], porVenta: true }, HOY, OCHO, todos, true).ids).toEqual(['a'])
  })
  it('armada sin prioridad y después llega: se arma de nuevo solo si no empezó ninguna', () => {
    const vieja = { dia: HOY, ids: ['f', 'g', 'h'], porVenta: false }
    expect(tandaDe(vieja, HOY, OCHO, todos, true)).toEqual({ dia: HOY, ids: ['a', 'b', 'c', 'd', 'e'], porVenta: true })
    expect(tandaDe(vieja, HOY, OCHO.filter(x => x.id !== 'f'), todos, true)).toEqual(vieja)                                    // mandó una
    expect(tandaDe(vieja, HOY, OCHO.map(x => (x.id === 'g' ? p('g', { empezada: true }) : x)), todos, true)).toEqual(vieja)      // tiene una a medias
    expect(tandaDe(vieja, HOY, OCHO, todos, false)).toEqual(vieja)
  })
  it('minutos: 40 s por ficha y 35 s por dato, para arriba', () => {
    expect([minutos([0]), minutos([0, 0, 2, 1, 0]), minutos([])]).toEqual([1, 6, 0])
  })
})

type X = { subs?: string[]; combo?: string[]; estado?: string; dudas?: boolean; baja?: boolean; afuera?: string[] }
const f = (id: string, tipo: string, ventaPct: number, x: X = {}) => ({ x, id, nombre: id, tipo, ventaPct, estado: x.estado ?? 'por_revisar',
  huecos: (x.combo ?? []).map((_, linea) => ({ tipo: 'subreceta_no_preparacion', linea })), afuera: (x.combo ?? []).map((texto, orden) => ({ orden, texto: `1 ${texto}` })) }) as unknown as FichaJefe & { x: X }
const estadoEn = (fs: (FichaJefe & { x: X })[]) => (id: string): Estado | undefined => {
  const y = fs.find(z => z.id === id)
  if (!y) return undefined
  const mandada = (y.estado as string) === 'enviada'
  return { falta: !mandada, sinEscribir: (y.estado as string) === 'sin_escribir', lista: mandada && !y.x.dudas && !y.x.baja, baja: y.x.baja === true,
    subs: [...(y.x.subs ?? []).map(s => ({ id: s, publicada: false })), ...(y.x.afuera ?? []).map(s => ({ id: s, publicada: s === 'publicada' }))] }
}
const orden = (fs: (FichaJefe & { x: X })[]) => ordenPorPlato(fs, estadoEn(fs)).map(y => y.id)

describe('el orden: plato por plato, del que más vende al que menos', () => {
  // la salsa que llevan todos destraba más que nadie, pero sola no completa nada
  const base = [f('salsa-de-todos', 'preparacion', 30), f('masa', 'preparacion', 12), f('relleno', 'preparacion', 12),
    f('uno', 'plato', 12, { subs: ['masa'] }), f('dos', 'plato', 9, { subs: ['salsa-de-todos'] }), f('tres', 'plato', 9, { subs: ['salsa-de-todos', 'masa'] })]
  it('primero lo que lleva y después el plato; lo compartido no se repite; lo que no lleva ningún plato, al final', () => {
    expect(orden(base)).toEqual(['masa', 'uno', 'salsa-de-todos', 'dos', 'tres', 'relleno'])
  })
  it('en cadena, de adentro hacia afuera; una que se lleva a sí misma no cuelga', () => {
    expect(orden([f('uno', 'plato', 5, { subs: ['salsa'] }), f('salsa', 'preparacion', 5, { subs: ['fondo'] }), f('fondo', 'preparacion', 5, { subs: ['salsa'] })])).toEqual(['fondo', 'salsa', 'uno'])
  })
  it('el que depende de algo sin escribir va detrás de los que se pueden terminar, también en cadena, y antes de lo que no se vende', () => {
    const fs = [f('trabado', 'plato', 40, { subs: ['salsa'] }), f('salsa', 'preparacion', 40, { subs: ['vacia'] }), f('vacia', 'preparacion', 40, { estado: 'sin_escribir' }),
      f('libre', 'plato', 2), f('sin-venta', 'plato', 0)]
    expect(orden(fs)).toEqual(['libre', 'vacia', 'salsa', 'trabado', 'sin-venta'])
  })
  it('lo devuelto, primero; sin prioridad, el orden que traen', () => {
    expect(orden([f('dev', 'plato', 1, { estado: 'devuelta' }), f('b', 'plato', 9)])).toEqual(['dev', 'b'])
    expect(orden([f('b', 'plato', 0, { subs: ['a'] }), f('a', 'preparacion', 0)])).toEqual(['b', 'a'])
  })
  it('la venta de un combo no adelanta a los platos que lleva', () => {
    const fs = [f('rollo', 'plato', 12), f('rollo grande', 'plato', 11), f('otro', 'plato', 8), f('combo', 'plato', 10, { combo: ['Rollo Grande', 'rollo'] })]
    expect([...ventaPropia(fs)]).toEqual(expect.arrayContaining([['rollo', 2], ['rollo grande', 1], ['otro', 8], ['combo', 10]]))
    expect(orden(fs)).toEqual(['combo', 'otro', 'rollo', 'rollo grande'])
  })
})

describe('el avance: platos completos', () => {
  const cuenta = (...fs: (FichaJefe & { x: X })[]) => platosCompletos(fs, estadoEn(fs))
  const E = 'enviada'
  it('cuenta el plato mandado solo si también está todo lo que lleva', () => {
    expect(cuenta(f('p', 'plato', 9, { estado: E, subs: ['s'] }), f('s', 'preparacion', 9))).toEqual({ hechos: 0, total: 1 })
    expect(cuenta(f('p', 'plato', 9, { estado: E, subs: ['s'] }), f('s', 'preparacion', 9, { estado: E }))).toEqual({ hechos: 1, total: 1 })
    expect(cuenta(f('p', 'plato', 9, { estado: E, subs: ['s'] }), f('s', 'preparacion', 9, { estado: E, subs: ['t'] }), f('t', 'preparacion', 9))).toEqual({ hechos: 0, total: 1 })
  })
  it('con dudas no está completo; el que ya no se hace no cuenta; una preparación de otra área, solo publicada', () => {
    expect(cuenta(f('p', 'plato', 9, { estado: E, dudas: true }), f('q', 'plato', 9, { estado: E, baja: true }), f('r', 'plato', 9))).toEqual({ hechos: 0, total: 2 })
    expect(cuenta(f('p', 'plato', 9, { estado: E, afuera: ['publicada'] }), f('q', 'plato', 9, { estado: E, afuera: ['ajena'] }))).toEqual({ hechos: 1, total: 2 })
  })
})
