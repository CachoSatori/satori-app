// Recetario PR 7 · lista, decisiones, conflictos y frases. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { sugerir, type Ficha, type Producto, type Vendido } from './sugerencias'
import {
  armarFilas, decididos, decisionDe, decisionDeFila, decisionSugerida, estaMarcada, filaParaLaBase, fraseDeshecho, fraseLigados, huellas, leerNumero, motivoTexto, parsearDeshecho,
  parsearLote, parsearVinculos, pct, pisados, reconciliar, seDanDeBaja, separarCambiados, vendidosSinDecidir, type Decision, type Fila,
} from './ventaLogica'

const F: Ficha[] = [{ id: 'f1', nombre: 'Plato A', area: 'cocina', tipo: 'plato' }]
const P: Producto = { id: 'p1', nombre: 'Gaseosa Ficticia 330 ml', unidad: 'botella', area: 'barra', base: 'ml', contenido: 330 }
const v = (codigo: string, nombre: string, categoria: string | null = 'comida'): Vendido => ({ codigo, nombre, categoria, pct: 0.1, vendidos: 3, seCobra: true })
const fila = (x: Vendido): Fila => ({ v: x, s: sugerir(x, F, [P]) })

describe('qué va marcado y qué se manda', () => {
  it('solo mismo nombre y no gasta; «Sí» (elección) marca la parecida', () => {
    expect(estaMarcada(fila(v('1', 'PLATO A')), undefined)).toBe(true)
    expect(estaMarcada(fila(v('2', 'PERSONAS', null)), undefined)).toBe(true)
    const parecida = fila(v('3', 'PLATO A GRANDE'))
    expect(parecida.s.seccion).toBe('se_parece')
    expect(estaMarcada(parecida, undefined)).toBe(false)
    expect(estaMarcada(parecida, { marca: true, decision: null })).toBe(true)
    expect(estaMarcada(fila(v('4', 'GASEOSA FICTICIA', 'bebida')), undefined)).toBe(false)
    expect(estaMarcada(fila(v('5', 'NADA CONOCIDO')), { marca: true, decision: null })).toBe(false)   // sin decisión no hay qué ligar
  })
  it('«se vende tal cual» manda el producto comprado y cuánto lleva: sin eso la base no crea el vínculo', () => {
    const f = fila(v('4', 'GASEOSA FICTICIA', 'bebida'))
    expect(filaParaLaBase('4', decisionDe(f, undefined)!)).toEqual({ codigo: '4', destino: 'tal_cual', porciones: 1, producto_id: 'p1', cantidad: 330, unidad: 'ml' })
  })
  it('un producto de Salón o General no se liga de un toque: hay que decir el área', () => {
    const x = v('4', 'GASEOSA FICTICIA', 'bebida')
    expect(decisionSugerida(x, sugerir(x, [], [{ ...P, area: 'salon' }]))).toBeNull()
  })
  it('de la fila mandada se vuelve a armar la misma decisión', () => {
    const ds: Decision[] = [{ tipo: 'receta', recetaId: 'f1', nombre: 'Plato A', area: 'cocina', sugerencia: 'se_parece', similitud: 0.8, porciones: 0.5, desde: '2026-12-15' },
      { tipo: 'no_gasta', porciones: 1 }, { tipo: 'pedir_ficha', area: 'sushi', porciones: 1 }, { tipo: 'tal_cual', producto: P, cantidad: 150, unidad: 'ml', area: null, porciones: 1 }]
    for (const d of ds) expect(decisionDeFila(filaParaLaBase('1', d), F, [P]), d.tipo).toEqual(d)
  })
  it('las otras decisiones, como las pide la 298', () => {
    expect(filaParaLaBase('1', decisionDe(fila(v('1', 'PLATO A')), undefined)!)).toEqual({ codigo: '1', destino: 'receta', porciones: 1, receta_id: 'f1', sugerencia: 'mismo_nombre', similitud: 1 })
    expect(filaParaLaBase('1', { tipo: 'receta', recetaId: 'f1', nombre: 'Plato A', area: 'cocina', sugerencia: 'manual', porciones: 0.5, desde: '2026-12-15' }))
      .toEqual({ codigo: '1', destino: 'receta', porciones: 0.5, desde: '2026-12-15', receta_id: 'f1', sugerencia: 'manual' })
    expect(filaParaLaBase('1', { tipo: 'no_gasta', porciones: 1 })).toEqual({ codigo: '1', destino: 'no_gasta', porciones: 1 })
    expect(filaParaLaBase('1', { tipo: 'pedir_ficha', area: 'sushi', porciones: 1 })).toEqual({ codigo: '1', destino: 'pedir_ficha', porciones: 1, area: 'sushi' })
  })
})

describe('la lista de lo que se vende', () => {
  const tupla = (codigo: string | null, montoCts: number, unidades: number, familia: number | null = 1, canal = 'salon') =>
    ({ codigo, nombre: `L${codigo}`, familia, canal, unidades, montoCts, facturas: 1, categoria: 'comida', unidadesCero: 0 })
  const cat = [{ codigo: '7', nombre: 'SIETE', familia: 1, rinde: 1, vistoDesde: '', vistoHasta: '', categoria: 'bebida' }]
  it('completa los 100 de Salud con todo lo vendido, suma canales y deja afuera lo ligado, lo que no es venta y lo sin código', () => {
    const ventas = { catalogo: cat, productos: [tupla('7', 3000, 2), tupla('7', 3000, 1, 1, 'llevar'), tupla('8', 2000, 1), tupla('9', 2000, 9), tupla('6', 500, 1, 6), tupla(null, 100, 1), tupla('0', 0, 0)] }
    const r = vendidosSinDecidir([{ codigo: '9', nombre: 'NUEVE', pct: 0.21, vendidos: 9 }], ventas, new Set(['8']))
    expect(r).toEqual([
      { codigo: '7', nombre: 'SIETE', pct: 0.6, vendidos: 3, categoria: 'bebida', seCobra: true },
      { codigo: '9', nombre: 'NUEVE', pct: 0.21, vendidos: 9, categoria: null, seCobra: true },
    ])
    expect(JSON.stringify(r)).not.toMatch(/monto|cts/i)
  })
  it('si no se pudo leer la venta, siguen los de Salud', () => {
    expect(vendidosSinDecidir([{ codigo: '9', nombre: null, pct: 0.2, vendidos: 9 }], null, new Set())).toEqual([{ codigo: '9', nombre: '9', pct: 0.2, vendidos: 9, categoria: null, seCobra: true }])
  })
  it('«no se cobra» sale del monto real: lo que redondea a 0 % se cobra; lo que nunca tuvo monto, no; sin saberlo, se cobra', () => {
    const ventas = { catalogo: [], productos: [tupla('grande', 10_000_000, 1), tupla('poco', 100, 1), tupla('gratis', 0, 5), tupla('ida', 500, 1), tupla('ida', -500, 1, 1, 'llevar')] }
    const sal = (codigo: string) => ({ codigo, nombre: codigo, pct: 0, vendidos: 1 })
    const r = vendidosSinDecidir([sal('poco'), sal('gratis'), sal('solo-salud')], ventas, new Set())
    expect(Object.fromEntries(r.map(x => [x.codigo, x.seCobra]))).toEqual({ grande: true, poco: true, gratis: false, ida: true, 'solo-salud': true })
    expect(pct(r.find(x => x.codigo === 'poco')!.pct)).toBe('menos de 0,1 %')
  })
})

const vinc = (id: string, codigo: string, desde: string | null = null) => ({ id, codigo, destino: 'receta', receta_id: 'f', receta: 'Plato A', receta_tipo: 'plato', porciones: 1, desde,
  nombre_pos: 'X', nombre_pos_hoy: 'X', cambio_de_nombre: false, sugerencia: 'manual' })
const crudo = (codigos: object[]) => ({ local: 'l', hoy: '2026-12-23', codigos, lotes: [{ id: 'a', tipo: 'venta', hecho_en: '2026-12-23T10:00:00Z', yo: true, ligados: 2 }, { id: 'b', tipo: 'ingredientes', hecho_en: '2026-12-23T10:00:00Z', yo: true, ligados: 1 }] })

describe('lo ligado y dos personas a la vez', () => {
  it('lee los vínculos; de los lotes, solo los de venta; una fila que no entiende no la saltea', () => {
    const r = parsearVinculos(crudo([vinc('1', 'c')]))!
    expect(r.lotes.map(l => l.id)).toEqual(['a'])
    expect(parsearVinculos(crudo([{ ...vinc('1', 'c'), destino: 'raro' }]))).toBeNull()
  })
  it('vale hoy el de fecha más nueva que no pase de hoy; si todos empiezan después, el primero', () => {
    const r = parsearVinculos(crudo([vinc('1', 'c'), vinc('2', 'c', '2026-12-10'), vinc('3', 'c', '2027-01-05'), vinc('4', 'd', '2027-01-01'), vinc('5', 'd', '2027-02-01')]))!
    expect(decididos(r).map(x => [x.vale.id, x.despues.map(y => y.id)])).toEqual([['2', ['3']], ['4', ['5']]])
  })
  it('lo que otra persona ligó, cambió o deshizo desde que se leyó no se manda', () => {
    const visto = huellas([{ id: '1', codigo: 'cambiado' }, { id: '2', codigo: 'igual' }, { id: '3', codigo: 'deshecho' }])
    const ahora = huellas([{ id: '9', codigo: 'cambiado' }, { id: '2', codigo: 'igual' }, { id: '8', codigo: 'nuevo' }])
    const r = separarCambiados(['cambiado', 'igual', 'deshecho', 'nuevo', 'libre'].map(codigo => ({ codigo })), visto, ahora)
    expect(r.van.map(x => x.codigo)).toEqual(['igual', 'libre'])
    expect(r.cambiados).toEqual(['cambiado', 'deshecho', 'nuevo'])
  })
  it('si entraron en el mismo instante, se sabe por lo que el lote dio de baja', () => {
    const r = parsearLote({ lote: 'x', ligados: 2, filas: [{ i: 1, codigo: 'c', resultado: 'ligado', anteriores: ['1'] }, { i: 2, codigo: 'd', resultado: 'ligado', anteriores: ['7'] }] })!
    expect(pisados(r.filas, new Map([['c', '1']]))).toEqual(['d'])
  })
})

describe('al releer la lista', () => {
  const marcaDe = (e: ReturnType<typeof reconciliar>, c: string) => e.elecciones.sinDecidir.get(c)
  const nada = { sinDecidir: new Map(), decididos: new Map() }
  const con = (x: Vendido, fichas: Ficha[]) => armarFilas([x], fichas, [])
  it('una marcada sola cuya propuesta cambió queda sin marcar; si propone lo mismo, sigue', () => {
    const x = v('1', 'PLATO A')
    const antes = { filas: con(x, F), visto: huellas([]) }
    const otra = con(x, [{ ...F[0], id: 'f2' }])
    const r = reconciliar(antes, { filas: otra, visto: huellas([]) }, nada)
    expect([r.cambiaron, marcaDe(r, '1')]).toEqual([['1'], { marca: false, decision: null, cambio: true }])
    expect(estaMarcada(otra[0], marcaDe(r, '1'))).toBe(false)
    expect(reconciliar(antes, antes, nada).cambiaron).toEqual([])
  })
  it('una que se veía sin marcar no aparece marcada sola', () => {
    const x = v('1', 'PLATO A')
    expect(reconciliar({ filas: con(x, []), visto: huellas([]) }, { filas: con(x, F), visto: huellas([]) }, nada).cambiaron).toEqual(['1'])
  })
  it('lo que otra persona cambió pierde la marca; lo de nuestro propio lote, no', () => {
    const e = { sinDecidir: new Map(), decididos: new Map([['c', { marca: true, decision: { tipo: 'no_gasta' as const, porciones: 1 } }], ['d', { marca: true, decision: null }]]) }
    const antes = { filas: [], visto: new Map([['c', '1'], ['d', '2']]) }, ahora = { filas: [], visto: new Map([['c', '9'], ['d', '2']]) }
    const r = reconciliar(antes, ahora, e)
    expect([r.deOtro, [...r.elecciones.decididos.keys()]]).toEqual([['c'], ['d']])
    expect(reconciliar(antes, ahora, e, new Set(['c'])).deOtro).toEqual([])
  })
  it('un cambio da de baja lo programado con esa fecha o después', () => {
    const f = parsearVinculos(crudo([vinc('1', 'c', '2027-01-05'), vinc('2', 'c', '2027-02-01')]))!.codigos
    expect([null, '2026-12-23', '2027-01-06', '2027-03-01'].map(d => seDanDeBaja(f, d).map(x => x.id))).toEqual([['1', '2'], ['1', '2'], ['2'], []])
  })
})

describe('frases', () => {
  it('ligados', () => {
    expect(fraseLigados({ ligados: 51, yaEstaban: 0, rechazados: 0 }, 0, 0.4)).toBe('51 ligados. La venta con decisión pasó de 0 % a 40 %.')
    expect(fraseLigados({ ligados: 1, yaEstaban: 2, rechazados: 1 }, null, null)).toBe('1 ligado; 2 ya estaban; 1 no se ligó (abajo, por qué).')
    expect(fraseLigados({ ligados: 0, yaEstaban: 0, rechazados: 2 }, null, null)).toBe('No se ligó ninguno (abajo, por qué).')
    expect(fraseLigados({ ligados: 0, yaEstaban: 2, rechazados: 0 }, null, null)).toBe('No se ligó ninguno nuevo; 2 ya estaban.')
  })
  it('deshacer informa lo que quedó como estaba y por qué', () => {
    const q = (motivo: string, i: number) => ({ i, motivo })
    expect(fraseDeshecho(parsearDeshecho({ deshechos: 48, quedaron: [q('cambio_despues', 1), q('cambio_despues', 2), q('ficha_en_uso', 3)] })!))
      .toBe('48 deshechos; 3 quedaron como están: 2 se cambiaron después, 1 usa una ficha que ya se tocó o se usa en otro lado.')
    expect(fraseDeshecho(parsearDeshecho({ deshechos: 1, quedaron: [] })!)).toBe('1 deshecho: volvió a quedar como antes.')
    expect(fraseDeshecho(parsearDeshecho({ deshechos: 5, quedaron: [], ya_deshecho: true })!)).toContain('ya estaba deshecho')
  })
  it('el detalle crudo de la base no sale nunca', () => {
    expect(motivoTexto({ motivo: 'error', detalle: '23505: duplicate key' })).not.toMatch(/23505|duplicate/)
    expect(motivoTexto({ motivo: 'error', detalle: '42501: algo' })).toContain('no puede crear')
  })
  it('porcentajes: poco no es cero', () => {
    expect([pct(0), pct(0.0004), pct(0.031), pct(0.4)]).toEqual(['0 %', 'menos de 0,1 %', '3,1 %', '40 %'])
  })
  it('un número ilegible o ambiguo no es un número (nunca 0)', () => {
    expect(['', 'abc', '0', '1.500', '1,250', '-3', '1e3'].map(leerNumero)).toEqual([null, null, null, null, null, null, null])
    expect(['150', '1500', '0,5', '1.5', '0.125'].map(leerNumero)).toEqual([150, 1500, 0.5, 1.5, 0.125])
  })
})
