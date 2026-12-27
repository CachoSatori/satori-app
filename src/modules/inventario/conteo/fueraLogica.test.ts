import { describe, expect, it } from 'vitest'
import { cuanto, diaCorto, diaYTurno, meses, parsearCosto, parsearFuera, preguntaDe, textoFalta, textoIgual, ultimaDe, type Anotada } from './fueraLogica'

const an = (x: Partial<Anotada>): Anotada => ({ id: 'a', receta: 'r', producto: null, nombre: 'Plato A', unidad: 'porcion', motivo: 'personal', cantidad: 5, porQue: null, nota: null, delPos: false, dia: '2026-12-08', turno: 'mediodia', momento: '', anulada: false, ...x })
describe('día y turno', () => {
  it('hasta las 5 de la mañana es la noche anterior; a las 4 de la tarde cambia el turno', () => {
    const t = (cr: string) => { const r = diaYTurno(Date.parse(`${cr}-06:00`)); return `${r.dia} ${r.turno}` }
    expect([t('2026-12-09T04:59:00'), t('2026-12-09T05:00:00'), t('2026-12-09T15:59:00'), t('2026-12-09T16:00:00'), t('2026-12-09T23:30:00')]).toEqual(['2026-12-08 noche', '2026-12-09 mediodia', '2026-12-09 mediodia', '2026-12-09 noche', '2026-12-09 noche'])
  })
  it('se dice corto', () => { expect(diaCorto('2026-12-28')).toBe('lun 28-dic'); expect([cuanto(1, 'porcion'), cuanto(2.5, 'porcion'), cuanto(800, 'g'), cuanto(2, 'botella')]).toEqual(['1 porción', '2,5 porciones', '800 g', '2 botellas']) })
})
describe('«Igual que ayer»', () => {
  const d = (anotado: unknown[], ultima: unknown = null) => parsearFuera({ platos: [], anotado, ultima })
  const f = (x: Record<string, unknown>) => ({ id: 'a', motivo: 'personal', receta_id: 'r', nombre: 'Plato A', cantidad: 5, unidad: 'porcion', dia: '2026-12-08', turno: 'mediodia', ...x })
  const ahora = { dia: '2026-12-09', turno: 'mediodia' as const }
  it('lo último de un turno anterior: ni lo de este turno, ni lo anulado, ni una cortesía', () => {
    expect(ultimaDe(d([f({ dia: '2026-12-09' }), f({ turno: 'noche', anulada: true }), f({ turno: 'noche', motivo: 'cortesia' }), f({ nombre: 'Este' })]), [], ahora)?.nombre).toBe('Este')
    expect(ultimaDe(d([]), [], ahora)).toBeNull()
  })
  it('lo que está en la cola de la tablet y es más nuevo gana', () => { expect(ultimaDe(d([], f({ nombre: 'Base', dia: '2026-12-07' })), [an({ nombre: 'Cola' })], ahora)?.nombre).toBe('Cola') })
  it('dice de cuándo es', () => { const u = { receta: 'r', producto: null, nombre: 'x', unidad: 'porcion', cantidad: 1, turno: 'mediodia' as const }
    expect(['2026-12-09', '2026-12-08', '2026-12-05'].map(dia => textoIgual({ ...u, dia }, ahora))).toEqual(['Igual que al mediodía', 'Igual que ayer', 'Igual que el sáb 5-dic']) })
})
describe('lo que se pregunta', () => {
  const x = { cosa: an({}), cantidad: 5, motivo: 'personal' as const, detalle: false }; const ahora = { dia: '2026-12-08', turno: 'mediodia' as const }
  it('repetida solo en el mismo turno y con el mismo motivo', () => {
    expect(preguntaDe(x, [an({})], [], ahora, new Set())).toEqual({ que: 'repetida', cantidad: 5 })
    expect(preguntaDe(x, [an({ turno: 'noche' }), an({ motivo: 'cortesia' }), an({ anulada: true }), an({ delPos: true })], [], ahora, new Set())).toBeNull()
  })
  it('lo del PoS se pregunta una vez, y un detalle nunca', () => {
    const pos = [{ nombre: 'Plato A', receta: 'r', cantidad: 2, momento: '' }]
    expect(preguntaDe(x, [], pos, ahora, new Set())).toEqual({ que: 'pos', cantidad: 2 }); expect(preguntaDe(x, [], pos, ahora, new Set(['pos']))).toBeNull(); expect(preguntaDe({ ...x, cantidad: 900, detalle: true }, [an({})], pos, ahora, new Set())).toBeNull()
  })
})
describe('lo que llega de la base', () => {
  it('la tablet copia solo lo permitido', () => {
    const t = JSON.stringify(parsearFuera({ platos: [{ id: 'r', nombre: 'A', costo: 777 }], productos: [{ id: 'p', nombre: 'B', unidad: 'ud', costo: 777, proveedor: 'prov' }], anotado: [{ id: 'a', cantidad: 1, quien: 'Nadie', crc: 777 }], pos: [{ nombre: 'C', cantidad: 1, monto: 777, salonero: 'Nadie' }] }))
    expect(t).not.toMatch(/777|prov|Nadie/)
  })
  it('sin las fichas (falta elegir jefe), no hay listas; un costo ilegible no es cero y un «al menos» que no vino se supone', () => {
    expect(parsearFuera({ jefes: [{ id: 'j', nombre: 'J' }], jefe: null }).listas).toBeNull()
    expect(parsearCosto({}).renglones.personal).toEqual({ crc: null, alMenos: true, anotaciones: 0, sinCosto: 0 })
  })
  it('por qué falta el costo, en palabras', () => { expect(textoFalta({ faltan: [{ tipo: 'ingrediente_sin_producto', nombre: 'Sal' }, { tipo: 'sin_publicar', nombre: null }] })).toBe('falta ligar un ingrediente: Sal (y 1 más)') })
  it('los meses: el de hoy llega hasta hoy inclusive; enero no rompe el año', () => { expect(meses('2027-01-15', 2).map(m => [m.id, m.desde, m.hasta])).toEqual([['2027-01', '2027-01-01', '2027-01-16'], ['2026-12', '2026-12-01', '2027-01-01']]) })
})
