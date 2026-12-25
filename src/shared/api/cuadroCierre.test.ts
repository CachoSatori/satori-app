// ¿Cuadró la caja? (24-dic): sale de lo guardado al cerrar, y un dato que falta nunca es «Cuadró». Montos inventados.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { desdeBase, type Base, type Fila } from '../../test/baseSimulada.testutil'

const H = vi.hoisted(() => ({ tablas: {}, falla: () => false }) as Base)
vi.mock('./supabase', () => ({ supabase: { from: (t: string) => desdeBase(H)(t) } }))
import { cuadroDelCierre } from '../../modules/cash/cuadro'
import { leerCierreDe, leerUltimoCierre } from './cuadroCierre'

const cierre = (session_date: string, diferencia_crc: number | null, o: Fila = {}): Fila =>
  ({ session_date, tipo: 'completo', diferencia_crc, ajuste_tipo: '', location_id: 'santa-teresa', ...o })
const ajuste = (dia: string, usd: number, o: Fila = {}): Fila => ({ location_id: 'santa-teresa', subcategory: 'Ajuste de cierre',
  description: `Ajuste de cierre ${dia} · x · motivo`, movement_type: usd > 0 ? 'ingreso' : 'egreso_operativo', amount_crc: 0, amount_usd: Math.abs(usd), ...o })
const dice = (crc: number | null, usd = 0, tipo = '') => {
  const c = cuadroDelCierre({ session_date: '2026-12-21', tipo: 'completo', diferencia_crc: crc, ajuste_tipo: tipo },
    usd === 0 ? [] : [{ movement_type: usd > 0 ? 'ingreso' : 'egreso_operativo', amount_usd: Math.abs(usd) }])
  return [c.titular, c.detalle, c.tono]
}

beforeEach(() => { H.tablas = {}; H.falla = () => false })

describe('qué dice', () => {
  it.each([
    [0, 'Cuadró'], [499.99, 'Cuadró'], [-499.99, 'Cuadró'], [500, 'Sobraron ₡500'], [-500, 'Faltaron ₡500'], [-12_300, 'Faltaron ₡12.300'], [8_150.4, 'Sobraron ₡8.150'],
  ])('diferencia de %d: %s (la tolerancia de Caja → Resumen, ₡500)', (crc, texto) => { expect(dice(crc)[0]).toBe(texto) })
  it('colores del dueño: cuadró verde, faltó rojo, sobró dorado', () => {
    expect([dice(0)[2], dice(-900)[2], dice(900)[2]]).toEqual(['musgo', 'laca', 'oro'])
  })
  it('dólares: con los colones bien, no dice «Cuadró»; en sentidos contrarios, dice los dos', () => {
    expect(dice(100, -20, 'Faltante')).toEqual(['Faltaron $ 20,00', null, 'laca'])
    expect(dice(-900, -20, 'Faltante')).toEqual(['Faltaron ₡900 y $ 20,00', null, 'laca'])
    expect(dice(900, -20, 'Sobrante')).toEqual(['Faltaron $ 20,00', 'sobraron ₡900', 'laca'])
    expect(dice(-900, 20, 'Faltante')).toEqual(['Faltaron ₡900', 'sobraron $ 20,00', 'laca'])
  })
  it('lo que falta se dice: sin la diferencia guardada, o con un ajuste en dólares que ya no está', () => {
    expect(dice(null)).toEqual(['Sin dato', 'el cierre no guardó la diferencia', null])
    expect(dice(120, 0, 'Faltante')).toEqual(['Faltaron dólares', 'el monto ya no está en Movimientos', 'laca'])
  })
})

describe('qué cierre lee', () => {
  it('el último completo por su fecha: ni el mediodía de hoy, ni otro local, ni uno futuro', async () => {
    H.tablas.cash_cierres_dia = [cierre('2026-12-20', -5_000), cierre('2026-12-21', 700), cierre('2026-12-22', 0, { tipo: 'parcial_mediodia' }),
      cierre('2026-12-22', 9_000, { location_id: 'otro' }), cierre('2026-12-25', 9_000)]
    expect(await leerUltimoCierre('2026-12-22')).toMatchObject({ fecha: '2026-12-21', titular: 'Sobraron ₡700' })
  })
  it('deshecho, vuelve al anterior; vuelto a cerrar, dice lo nuevo', async () => {
    H.tablas.cash_cierres_dia = [cierre('2026-12-20', -5_000), cierre('2026-12-21', 700)]
    H.tablas.cash_cierres_dia.pop()
    expect(await leerUltimoCierre('2026-12-22')).toMatchObject({ fecha: '2026-12-20', titular: 'Faltaron ₡5.000' })
    H.tablas.cash_cierres_dia.push(cierre('2026-12-21', 0))
    expect(await leerUltimoCierre('2026-12-22')).toMatchObject({ fecha: '2026-12-21', titular: 'Cuadró' })
  })
  it('los dólares son los del ajuste de ESE día y ese local', async () => {
    H.tablas.cash_cierres_dia = [cierre('2026-12-21', 0, { ajuste_tipo: 'Faltante' })]
    H.tablas.cash_movements = [ajuste('2026-12-21', -15), ajuste('2026-12-20', -99), ajuste('2026-12-21', 40, { location_id: 'otro' })]
    expect((await leerUltimoCierre('2026-12-22'))!.titular).toBe('Faltaron $ 15,00')
    expect(await leerCierreDe('2026-12-21')).toMatchObject({ titular: 'Faltaron $ 15,00' })
  })
  it('un día sin cierre, con solo el mediodía, y sin ningún cierre', async () => {
    H.tablas.cash_cierres_dia = [cierre('2026-12-22', 0, { tipo: 'parcial_mediodia' })]
    expect(await leerCierreDe('2026-12-21')).toBeNull()
    expect(await leerCierreDe('2026-12-22')).toBe('mediodia')
    expect(await leerUltimoCierre('2026-12-22')).toBeNull()
  })
  it.each(['cash_cierres_dia', 'cash_movements'])('si no se lee %s, rechaza: nunca «Cuadró»', async t => {
    H.tablas.cash_cierres_dia = [cierre('2026-12-21', 0)]
    H.falla = x => x === t
    await expect(leerUltimoCierre('2026-12-22')).rejects.toThrow('falló')
    await expect(leerCierreDe('2026-12-21')).rejects.toThrow('falló')
  })
})
