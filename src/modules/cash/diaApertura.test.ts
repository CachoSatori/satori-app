// Qué días se pueden abrir (incidente del 31-dic). Reloj del 1-ene y de fin de mes. Datos ficticios.
import { describe, it, expect } from 'vitest'
import { diasApertura } from './diaApertura'
import { relojCaja } from '../../shared/utils/jornada'
import type { CashCierreDia, CashSession } from '../../shared/types/database'

const caja = (session_date: string, status = 'closed', location_id = 'santa-teresa') => ({ id: session_date, session_date, status, location_id } as unknown as CashSession)
const cierre = (session_date: string, tipo = 'completo', location_id = 'santa-teresa') => ({ session_date, tipo, location_id } as unknown as CashCierreDia)
const a = (hora: string, dia = '2027-01-01') => relojCaja(new Date(`${dia}T${hora}:00-06:00`))
const dias = (reloj = a('12:00'), sessions: CashSession[] = [], cierres: CashCierreDia[] | null = []) =>
  diasApertura({ reloj, local: 'santa-teresa', sessions, cierres })

describe('ayer sin caja: se pregunta; el orden depende de la hora', () => {
  it.each([['00:00', 'ayer'], ['00:30', 'ayer'], ['05:59', 'ayer'], ['06:00', 'hoy'], ['12:00', 'hoy'], ['23:59', 'hoy']])('%s → primero %s', (h, primero) => {
    const d = dias(a(h))
    expect(d.preguntar).toBe(true)
    expect(d.abribles).toEqual(primero === 'ayer' ? ['2026-12-31', '2027-01-01'] : ['2027-01-01', '2026-12-31'])
  })
  it('fin de mes: el 1-dic ofrece el 30-nov', () => expect(dias(a('00:30', '2026-12-01')).abribles).toEqual(['2026-11-30', '2026-12-01']))
  it('la de hoy ya existe (cerrada): queda solo la de ayer', () => {
    const d = dias(a('12:00'), [caja('2027-01-01')])
    expect(d).toMatchObject({ preguntar: true, abribles: ['2026-12-31'] })
  })
  it('un Mediodía sellado de ayer no es cierre completo: se sigue pudiendo abrir', () =>
    expect(dias(a('12:00'), [], [cierre('2026-12-31', 'parcial_mediodia')]).preguntar).toBe(true))
  it('cierres sin leer: se ofrece (lo decide la base)', () => expect(dias(a('12:00'), [], null).preguntar).toBe(true))
})
describe('ayer resuelto: solo hoy, sin pregunta', () => {
  it.each([
    ['caja de ayer abierta', [caja('2026-12-31', 'open')], []],
    ['caja de ayer cerrada', [caja('2026-12-31')], []],
    ['ayer con cierre completo', [], [cierre('2026-12-31')]],
  ])('%s', (_c, s, c) => expect(dias(a('00:30'), s, c)).toMatchObject({ preguntar: false, abribles: ['2027-01-01'] }))
})
it('por local: la caja o el cierre de OTRO local no resuelven el ayer de este', () => {
  expect(dias(a('00:30'), [caja('2026-12-31', 'closed', 'nosara')], [cierre('2026-12-31', 'completo', 'nosara')]).preguntar).toBe(true)
})
