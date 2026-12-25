// Mig 318 · el ajuste de una propina de un día cerrado contra las cuentas de Caja de verdad (pozo, debería, pagado, borrado del día).
// Cuentas a mano, datos ficticios: apertura 100.000 el 19-dic · propina pagada 40.000 el 20-dic · corrección el 25-dic.
import { describe, expect, it } from 'vitest'
import type { CashMovement, CashSession } from '../../shared/types/database'
import type { TipPayoutSummary } from '../../shared/api/tips'
import { ajuste318, SQL318, SUBCATEGORIA_318 } from './ajustePropina318.testutil'
import { diaOperativoBorrado, planBorradoDia } from './borrarDia'
import { basePozoParaCierre, deberiaPozo, esFilaDelCierre, fechaOperativa, SUBCAT_APERTURA_POZO } from './cierrePozo'
import { saldoCajaFuerte } from './cashUtils'
import { saldoPozoEfectivo } from './pozo'
import { avisoQuitarAjuste, notaAjustado, SUBCAT_AJUSTE_PROPINA } from './ajustePropina'
import { summarizeTipPayouts } from '../../shared/api/tips'
import { propinaEgresoFields, propinasPagadasEnFecha, propinasPorPagarDe, propKey } from './propinaPago'

const HOY = '2026-12-25', AHORA = '2026-12-25T18:00:00Z'
const SESIONES = [{ id: 's20', session_date: '2026-12-20' }, { id: 's25', session_date: HOY }] as unknown as CashSession[]
const FECHAS = new Map(SESIONES.map(s => [s.id, s.session_date]))
const turno = (session_date: string, shift_type = 'PM', total_electronico_crc = 40000) => ({ session_id: 't', session_date, shift_type, total_payout_crc: 0, total_electronico_crc }) as TipPayoutSummary
const apertura = { id: 'ap', session_id: null, created_at: '2026-12-19T12:00:00Z', movement_type: 'ingreso', amount_crc: 100000, amount_usd: 0, method: 'Efectivo',
  caja_origen: 'Caja Fuerte', status: 'aprobado', subcategory: SUBCAT_APERTURA_POZO, description: 'Apertura pozo 2026-12-19' } as unknown as CashMovement
const pago = { id: 'pago', session_id: 's20', created_at: '2026-12-21T04:00:00Z', status: 'aprobado', ...propinaEgresoFields(turno('2026-12-20')) } as unknown as CashMovement
const ANTES = [apertura, pago]
const deberia = (movs: CashMovement[], fecha: string) => deberiaPozo({ base: basePozoParaCierre(movs, SESIONES, fecha), efRealM: 0, efRealN: 0, vmUsd: 0, vnUsd: 0, retiroCrc: 0 }).crc

describe('el pozo cambia solo si la plata se movió, y el día en que se movió', () => {
  it('antes: 100.000 − 40.000 = 60.000', () => { expect(saldoPozoEfectivo(ANTES).crc).toBe(60000) })
  it.each([
    ['sube 5.000 en efectivo', ajuste318(5000, 'efectivo', { created_at: AHORA }), 55000],
    ['baja 5.000 y los devuelven', ajuste318(-5000, 'efectivo', { created_at: AHORA }), 65000],
    ['sube 5.000 por transferencia', ajuste318(5000, 'transferencia', { created_at: AHORA }), 60000],
  ] as const)('%s', (_n, aj, despues) => {
    const movs = [...ANTES, aj]
    expect(saldoPozoEfectivo(movs).crc).toBe(despues)
    expect(deberia(movs, HOY)).toBe(despues)
    for (const d of ['2026-12-20', '2026-12-24']) expect(deberia(movs, d), d).toBe(60000)   // los días anteriores no se enteran
  })
  it('la transferencia, ya marcada como pagada, tampoco toca el efectivo', () => {
    expect(saldoPozoEfectivo([...ANTES, { ...ajuste318(5000, 'transferencia', { created_at: AHORA }), status: 'aprobado' }]).crc).toBe(60000)
  })
  it('subir 5.000 y volver atrás con la plata devuelta deja 60.000', () => {
    expect(saldoPozoEfectivo([...ANTES, ajuste318(5000, 'efectivo', { created_at: AHORA }), ajuste318(-5000, 'efectivo', { created_at: AHORA })]).crc).toBe(60000)
  })
  it('la cuenta vieja de Caja Fuerte no lo ve: sale y entra por Registradora, igual que el pago de propinas', () => {
    expect(saldoCajaFuerte([...ANTES, ajuste318(5000, 'efectivo', { created_at: AHORA })])).toEqual(saldoCajaFuerte(ANTES))
  })
})

describe('el ajuste no es un pago de propinas', () => {
  const AJUSTES = [ajuste318(5000, 'efectivo', { created_at: AHORA, session_id: 's25' }), ajuste318(-3000, 'efectivo', { created_at: AHORA }), ajuste318(2000, 'transferencia', { created_at: AHORA })]
  it('no entra en «propinas pagadas» de ningún día: 40.000 el 20 y 0 hoy', () => {
    expect(propinasPagadasEnFecha([...ANTES, ...AJUSTES], SESIONES, '2026-12-20')).toBe(40000)
    expect(propinasPagadasEnFecha([...ANTES, ...AJUSTES], SESIONES, HOY)).toBe(0)
  })
  it('no marca como pagado ningún turno, ni el suyo', () => {
    const turnos = [turno('2026-12-20'), turno('2026-12-20', 'AM'), turno(HOY)]
    expect(propinasPorPagarDe(turnos, AJUSTES)).toEqual(turnos)
    expect(propinasPorPagarDe(turnos, [...ANTES, ...AJUSTES]).map(propKey)).toEqual(['Propinas turno 2026-12-20 Mediodía', 'Propinas turno 2026-12-25 Noche'])
  })
  it('no es una fila del cierre y su día es el de la plata, aunque la descripción nombre el día viejo', () => {
    for (const a of AJUSTES) {
      expect(esFilaDelCierre(a, '2026-12-20')).toBe(false)
      expect(fechaOperativa(a, FECHAS)).toBe(HOY)
      expect(diaOperativoBorrado(a, FECHAS)).toBe(HOY)
    }
    expect(planBorradoDia('2026-12-20', [pago], AJUSTES.slice(1), FECHAS).borrar.map(m => m.id)).toEqual(['pago'])   // «Borrar TODO el día» viejo no se lo lleva
  })
})

it('la base busca el pago con la misma clave que la app (propKey)', () => {
  expect(SQL318).toContain("'Propinas turno ' || to_char(t.session_date, 'YYYY-MM-DD') || ' '")
  expect(SQL318).toContain("when t.shift_type in ('AM', 'Mediodía', 'Mañana') then 'Mediodía' when t.shift_type in ('PM', 'Noche') then 'Noche'")
  expect(['AM', 'Mediodía', 'Mañana', 'PM', 'Noche'].map(s => propKey(turno('2026-12-20', s)).slice(26))).toEqual(['Mediodía', 'Mediodía', 'Mediodía', 'Noche', 'Noche'])
  expect(SUBCATEGORIA_318).toBe(SUBCAT_AJUSTE_PROPINA)
})

describe('borraron el pago viejo de un turno que ya tenía un ajuste', () => {
  const fila = (id: string) => ({ id, session_date: '2026-12-20', shift_type: 'PM', exchange_rate: 500, pool_barra_electronico_crc: 10000, tip_entries: [{ payout_crc: 0, tip_amount_crc: 35000, tip_amount_usd: 0 }] })
  it('electrónico 45.000 con 5.000 ya ajustados: por pagar 40.000, y el pozo termina en 100.000 − 45.000', () => {
    const [p] = summarizeTipPayouts([fila('t')], { t: 5000 })
    expect(p).toMatchObject({ total_electronico_crc: 40000, ajustado_crc: 5000 })
    const otraVez = { ...pago, id: 'pago2', ...propinaEgresoFields(p) } as CashMovement
    expect(saldoPozoEfectivo([apertura, ajuste318(5000, 'efectivo', { created_at: AHORA }), otraVez]).crc).toBe(55000)
  })
  it('una devolución de 5.000 suma; con todo ya ajustado no queda nada por pagar; los demás turnos, igual que siempre', () => {
    expect(summarizeTipPayouts([fila('t')], { t: -5000 })[0].total_electronico_crc).toBe(50000)
    expect(summarizeTipPayouts([fila('t')], { t: 45000 })).toEqual([])
    expect(summarizeTipPayouts([fila('t')], { otro: 5000 })).toEqual(summarizeTipPayouts([fila('t')]))
  })
  it('la lista dice por qué no es todo el electrónico', () => {
    expect(notaAjustado({ ajustado_crc: 5000 })).toContain('ya se ajustaron')
    expect(notaAjustado({ ajustado_crc: -5000 })).toContain('corrección anterior')
    expect(notaAjustado({})).toBe('')
  })
})
it('rechazar o borrar un ajuste avisa; cualquier otro movimiento, no', () => {
  const paga = ajuste318(5000, 'transferencia', { created_at: AHORA }), devuelve = ajuste318(-5000, 'efectivo', { created_at: AHORA })
  expect(avisoQuitarAjuste([pago, paga])).toContain('se le debe al equipo')
  expect(avisoQuitarAjuste([devuelve])).toContain('devolvió')
  expect(avisoQuitarAjuste([pago, apertura, undefined])).toBe('')
})
