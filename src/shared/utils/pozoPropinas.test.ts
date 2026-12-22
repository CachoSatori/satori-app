// El pozo que muestran Inicio, los resúmenes y el reporte del mes. Montos ficticios.
import { describe, expect, it } from 'vitest'
import { pozoTurno, type EntradaPozo, type TurnoPozo } from './pozoPropinas'
import { calcHistory } from './tipCalculations'
import type { UserRole } from '../types/database'

const TURNO: TurnoPozo = { id: 't', status: 'open', pool_total_crc: null, pool_efectivo_crc: 5_000, pool_efectivo_usd: 0, pool_barra_crc: 1_000, pool_barra_electronico_crc: 2_000, exchange_rate: 500 }
const e = (rol: UserRole, crc: number, usd = 0, covered_role: UserRole | null = null): EntradaPozo => ({ rol, covered_role, tip_amount_crc: crc, tip_amount_usd: usd })
/** Lo que sumaban las pantallas antes: sin la propina electrónica de cada persona. */
const antes = (t: TurnoPozo) => (t.pool_efectivo_crc ?? 0) + (t.pool_efectivo_usd ?? 0) * (t.exchange_rate ?? 640) + (t.pool_barra_crc ?? 0) + (t.pool_barra_electronico_crc ?? 0)

describe('pozoTurno', () => {
  it('turno abierto con casi toda la propina electrónica: entra la de cada salonero, los dólares con su tipo de cambio', () => {
    expect(pozoTurno(TURNO, [e('salonero', 60_000), e('salonero', 20_000, 20)])).toBe(98_000)
    expect(antes(TURNO)).toBe(8_000)
  })
  it('lo individual de la barra no entra: ni por su rol ni por cubrir ese puesto; un barman que cubre sala, sí', () => {
    expect(pozoTurno(TURNO, [e('barman', 9_000), e('salonero', 9_000, 0, 'barman')])).toBe(8_000)
    expect(pozoTurno(TURNO, [e('barman', 9_000, 0, 'salonero')])).toBe(17_000)
  })
  it('propina de alguien sin rol a la vista (contador y un empleado dado de baja): error, nunca otro número', () => {
    const oculto = (crc: number, usd = 0, covered_role: string | null = null): EntradaPozo => ({ rol: null, covered_role, tip_amount_crc: crc, tip_amount_usd: usd })
    expect(() => pozoTurno(TURNO, [e('salonero', 60_000), oculto(9_000)])).toThrow(/no se puede leer/)
    expect(() => pozoTurno(TURNO, [oculto(0, 5)])).toThrow()
    // sin propina, o con el puesto que cubrió, el número es cierto
    expect(pozoTurno(TURNO, [e('salonero', 60_000), oculto(0)])).toBe(68_000)
    expect([pozoTurno(TURNO, [oculto(9_000, 0, 'barman')]), pozoTurno(TURNO, [oculto(9_000, 0, 'salonero')])]).toEqual([8_000, 17_000])
    expect(pozoTurno({ ...TURNO, status: 'closed', pool_total_crc: 70_000 }, [oculto(9_000)])).toBe(70_000)
  })
  it('turno cerrado: el total guardado, también si es cero, aunque lo demás diga otra cosa', () => {
    expect(pozoTurno({ ...TURNO, status: 'closed', pool_total_crc: 70_000 }, [e('salonero', 1)])).toBe(70_000)
    expect(pozoTurno({ ...TURNO, status: 'closed', pool_total_crc: 0 }, [])).toBe(0)
  })
  it('cerrado sin total guardado (turnos viejos): se arma como uno abierto', () => {
    expect(pozoTurno({ ...TURNO, status: 'closed' }, [e('salonero', 60_000)])).toBe(68_000)
  })
  it('pozo cerrado = lo que se repartió: el total que guarda el cierre es la suma de los pagos (₡1 por persona de redondeo)', () => {
    const personas: Array<{ id: string; role: UserRole; hours: number; crc: number; usd: number; cubre: UserRole | null }> = [
      { id: 'a', role: 'salonero', hours: 6, crc: 61_300, usd: 13, cubre: null }, { id: 'b', role: 'salonero', hours: 5, crc: 42_750, usd: 0, cubre: null },
      { id: 'c', role: 'runner', hours: 6, crc: 0, usd: 0, cubre: null }, { id: 'd', role: 'barman', hours: 7, crc: 0, usd: 0, cubre: null }, { id: 'f', role: 'salonero', hours: 4, crc: 0, usd: 0, cubre: 'barback' },
    ]
    const calc = calcHistory(
      personas.map(p => ({ employee_id: p.id, hours_worked: p.hours, tip_amount_crc: p.crc, tip_amount_usd: p.usd, points: null, payout_crc: null, covered_role: p.cubre })),
      personas.map(p => ({ id: p.id, full_name: p.id, role: p.role })),
      [{ role: 'salonero', points: 10 }, { role: 'runner', points: 6 }, { role: 'barman', points: 8 }, { role: 'barback', points: 5 }],
      { pool_efectivo_crc: 5_000, pool_efectivo_usd: 0, pool_barra_crc: 3_000, exchange_rate: 500 })
    const cerrado = pozoTurno({ ...TURNO, status: 'closed', pool_total_crc: calc.totalPool }, [])
    const repartido = calc.rows.reduce((s, r) => s + r.payout_crc, 0)
    expect(Math.abs(cerrado - repartido)).toBeLessThanOrEqual(personas.length)
    // y el mismo turno, un minuto antes de cerrar, ya mostraba ese número
    expect(pozoTurno(TURNO, personas.map(p => e(p.role, p.crc, p.usd, p.cubre)))).toBeCloseTo(cerrado, 6)
    expect(antes(TURNO)).toBeLessThan(cerrado / 10)
  })
})
