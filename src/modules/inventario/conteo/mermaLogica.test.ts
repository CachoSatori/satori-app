// 316 · textos, kilos y preguntas de «Anotar merma». Datos ficticios.
import { describe, expect, it } from 'vitest'
import { admiteKilos, cantidadTexto, comoSeCuenta, deKilos, enSentencia, parsearMermasGerencia, porProducto, preguntaDe, textoPregunta, vivas, type AntesDeGuardar } from './mermaLogica'
import type { ProductoConteo } from './conteoLogica'
const p = (unidad: string, mas: Partial<ProductoConteo> = {}): ProductoConteo => ({ id: 'x', nombre: 'X', unidad, orden: 1, ...mas })
const PAQ = p('ud', { unidad_base: 'g', contenido_base: 5000 })
const NADA = new Set<never>()
const q = (producto: ProductoConteo, valor: number, enKilos = false): AntesDeGuardar => ({ producto, valor, enKilos })

describe('cómo se dice', () => {
  it('cantidades', () => {
    expect([[800, 'g'], [1200, 'g'], [12000, 'g'], [3, 'ud'], [1, 'botella'], [2, 'botella'], [0.5, 'galon'], [2.5, 'botella'], [0.2, 'ud'], [1.35, 'litro']].map(([n, u]) => cantidadTexto(n as number, u as string)))
      .toEqual(['800 g', '1\u00a0200 g', '12\u00a0000 g', '3 ud', '1 botella', '2 botellas', '½ galón', '2 ½ botellas', '0,2 ud', '1,35 litros'])
    expect(cantidadTexto(1200, 'g', 1.2)).toBe('1,2 kg')
  })
  it('la frase de hecho, tal cual la spec', () => {
    expect(enSentencia('Pescado A', { cantidad: 800, unidad: 'g', kilos: null, motivo: 'se_vencio', nota: null })).toBe('Anotado: 800 g de Pescado A · se venció o se puso feo.')
    expect(enSentencia('Salsa B', { cantidad: 1, unidad: 'galon', kilos: null, motivo: 'otro', nota: 'se mojó' })).toBe('Anotado: 1 galón de Salsa B · otro: se mojó.')
  })
  it('cómo se cuenta', () => { expect([p('g'), PAQ, p('botella'), p('ud')].map(comoSeCuenta)).toEqual(['se cuenta en gramos', 'se cuenta por unidad de 5 kg', 'se cuenta por botella', 'se cuenta por unidad']) })
})
describe('kilos', () => {
  it('en gramos, o por unidad con el peso cargado; nunca se inventa', () => { expect([p('g'), PAQ, p('ud'), p('ud', { unidad_base: 'ml', contenido_base: 750 }), p('botella', { unidad_base: 'g', contenido_base: 500 }), p('ud', { unidad_base: 'ud', contenido_base: 1 }), p('ud', { unidad_base: 'g', contenido_base: null })].map(admiteKilos)).toEqual([true, true, false, false, false, false, false]) })
  it('la cuenta', () => { expect([deKilos(1.2, p('g')), deKilos(1, PAQ), deKilos(0.35, PAQ)]).toEqual([1200, 0.2, 0.07]) })
})
describe('lo que se pregunta', () => {
  it('¿gramos o kilos?: solo en gramos y con un número chico', () => {
    expect(preguntaDe(q(p('g'), 5), [], NADA)).toEqual({ que: 'gramos' }); expect(preguntaDe(q(p('g'), 50), [], NADA)).toBeNull()
    expect(preguntaDe(q(p('g'), 5, true), [], NADA)).toBeNull(); expect(preguntaDe(q(p('ud'), 5), [], NADA)).toBeNull(); expect(preguntaDe(q(p('g'), 5), [], new Set(['gramos'] as const))).toBeNull()
    expect(textoPregunta({ que: 'gramos' }, q(p('g'), 5))).toBe('¿Son 5 gramos o 5 kilos?')
  })
  it('número raro: por un tope fijo de la unidad', () => {
    expect(preguntaDe(q(p('botella'), 12), [], NADA)).toBeNull(); expect(preguntaDe(q(p('botella'), 24), [], NADA)).toEqual({ que: 'raro' }); expect(preguntaDe(q(p('g'), 11, true), [], NADA)).toEqual({ que: 'raro' })
    expect(textoPregunta({ que: 'raro' }, q(p('botella'), 24))).toBe('¿Seguro que son 24 botellas?')
  })
  it('repetida: el mismo producto y el mismo número en los últimos 10 minutos', () => {
    const ver = (min: number, cantidad = 2) => preguntaDe(q(p('botella'), 2), [{ cantidad, min }], NADA)
    expect([ver(3.7), ver(11), ver(3, 1), ver(-5)]).toEqual([{ que: 'repetida', min: 3 }, null, null, null])
    expect(preguntaDe(q(p('g'), 1.2, true), [{ cantidad: 1200, min: 1 }], NADA)).toMatchObject({ que: 'repetida' })
    expect(textoPregunta({ que: 'repetida', min: 3 }, q(p('botella'), 2))).toBe('Hace 3 min ya se anotaron 2 botellas de este producto. ¿Es otra?')
    expect(textoPregunta({ que: 'repetida', min: 0 }, q(p('botella'), 1))).toBe('Recién ya se anotó 1 botella de este producto. ¿Es otra?')
  })
})
it('gerencia: por producto y motivo; las anuladas no suman; si cambió la unidad, no se mezclan', () => {
  const f = { producto_id: 'a', nombre: 'Aguacate', unidad: 'ud', unidad_hoy: 'ud', motivo: 'se_vencio', momento: '2026-12-09T16:00:00Z', recibida_en: '2026-12-09T16:00:00Z', quien: 'Nombre A', aparato: 'T', costo: 999 }
  const ms = parsearMermasGerencia([{ ...f, id: '1', cantidad: 2 }, { ...f, id: '2', cantidad: 1.5, motivo: 'se_cayo' }, { ...f, id: '3', cantidad: 50, anulada_en: '2026-12-09T17:00:00Z', anulada_motivo: 'cantidad', anulo: 'Nombre A' }, { ...f, id: '4', cantidad: 300, unidad: 'g' }])
  expect(vivas(ms)).toBe(3); expect(JSON.stringify(ms)).not.toMatch(/999|costo/)
  expect(porProducto(ms).map(x => [x.unidad, x.total, x.cambioUnidad, x.motivos])).toEqual([['ud', 3.5, false, [{ motivo: 'se_vencio', cantidad: 2 }, { motivo: 'se_cayo', cantidad: 1.5 }]], ['g', 300, true, [{ motivo: 'se_vencio', cantidad: 300 }]]])
})
