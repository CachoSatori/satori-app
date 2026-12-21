// (16-dic, mig 272) Lectura de los pendientes generados por la factura electrónica de un servicio. Datos ficticios.
import { describe, expect, it, vi } from 'vitest'
import { infoPendienteFe, textoVence, leerFeServicios } from './pendienteFe'

const D = 'Servicio de prueba · FE 00100001010000000123 · dic 2026 · vence 2026-12-31 · fact 2026-12-01'

describe('infoPendienteFe', () => {
  it('lee el vencimiento y los días que faltan (hoy en CR)', () => {
    expect(infoPendienteFe(D, '2026-12-16')).toEqual({ vence: '2026-12-31', dias: 15, revisar: false })
    expect(textoVence(infoPendienteFe(D, '2026-12-16')!)).toBe('Vence en 15 días (2026-12-31)')
  })
  it('hoy, mañana y vencida', () => {
    expect(textoVence(infoPendienteFe(D, '2026-12-31')!)).toBe('Vence hoy (2026-12-31)')
    expect(textoVence(infoPendienteFe(D, '2026-12-30')!)).toBe('Vence en 1 día (2026-12-31)')
    expect(textoVence(infoPendienteFe(D, '2027-01-01')!)).toBe('Vencida hace 1 día (2026-12-31)')
    expect(textoVence(infoPendienteFe(D, '2027-01-10')!)).toBe('Vencida hace 10 días (2026-12-31)')
  })
  it('«⚠ REVISAR» (llegó una nota de crédito) se marca', () => {
    const r = infoPendienteFe('⚠ REVISAR: llegó una nota de crédito (0001, CRC 500): no pagar sin revisar · ' + D, '2026-12-16')
    expect(r).toMatchObject({ vence: '2026-12-31', revisar: true })
  })
  it('un pendiente cargado a mano no es de la FE', () => {
    for (const d of ['Pago semanal', 'Proveedor de prueba · fact 2026-12-01', '', null, undefined,
                     'Algo · FE 1 · dic 2026 · vence 2026-13-45 · fact 2026-12-01'])
      expect(infoPendienteFe(d, '2026-12-16')).toBeNull()
  })
})

const filas = vi.hoisted(() => ({ data: [] as unknown[] }))
vi.mock('../../shared/api/supabase', () => {
  const q = { select: () => q, in: () => Promise.resolve({ data: filas.data, error: null }) }
  return { supabase: { from: () => q } }
})

describe('leerFeServicios', () => {
  it('separa «ya cargado» (por pago) y «sin pago» reciente (borrado en los últimos 45 días)', async () => {
    filas.data = [
      { comprobante_id: 'c1', supplier_id: 's', pago_mano_id: 'm1', consecutivo: '1', vence: '2027-01-01', motivo: null, estado: 'ya_cargado', actualizado_en: '2026-12-16T10:00:00Z' },
      { comprobante_id: 'c2', supplier_id: 's', pago_mano_id: null, consecutivo: '2', vence: '2027-01-02', motivo: 'se borró', estado: 'borrado', actualizado_en: '2026-12-15T10:00:00Z' },
      { comprobante_id: 'c3', supplier_id: 's', pago_mano_id: null, consecutivo: '3', vence: '2026-09-01', motivo: 'viejo', estado: 'borrado', actualizado_en: '2026-09-01T10:00:00Z' },
    ]
    const r = await leerFeServicios('2026-12-16')
    expect([...r.cubiertas.keys()]).toEqual(['m1'])
    expect(r.sinPago.map(x => x.comprobante_id)).toEqual(['c2'])
  })
  it('(289) la nota de débito de un servicio («revisar» SIN movimiento) avisa; un pendiente en «revisar» CON movimiento no', async () => {
    filas.data = [
      { comprobante_id: 'n1', supplier_id: 's', cash_movement_id: null, pago_mano_id: null, consecutivo: '9', vence: null, motivo: 'nota de débito de un servicio', estado: 'revisar', actualizado_en: '2026-12-16T10:00:00Z' },
      { comprobante_id: 'n2', supplier_id: 's', cash_movement_id: null, pago_mano_id: null, consecutivo: '8', vence: null, motivo: 'vieja', estado: 'revisar', actualizado_en: '2026-09-01T10:00:00Z' },
      { comprobante_id: 'f1', supplier_id: 's', cash_movement_id: 'm9', pago_mano_id: null, consecutivo: '7', vence: '2027-01-01', motivo: 'Hacienda rechazó esta factura', estado: 'revisar', actualizado_en: '2026-12-16T10:00:00Z' },
    ]
    const r = await leerFeServicios('2026-12-16')
    expect(r.sinPago).toEqual([{ comprobante_id: 'n1', supplier_id: 's', consecutivo: '9', vence: null, motivo: 'nota de débito de un servicio', nd: true }])
    expect(r.cubiertas.size).toBe(0)
  })
})

describe('(289) avisos «⚠ REVISAR» nuevos en la descripción', () => {
  it('rechazo de Hacienda y reclasificación: se marcan y el vencimiento se sigue leyendo', () => {
    for (const av of ['⚠ REVISAR: Hacienda rechazó esta factura. No pagar sin confirmar.', '⚠ REVISAR: esta factura se pasó a otra empresa.',
                      '⚠ REVISAR: esta factura se pasó a personal.', '⚠ REVISAR: esta factura se pasó a otro local.'])
      expect(infoPendienteFe(`${av} · ${D}`, '2026-12-16')).toEqual({ vence: '2026-12-31', dias: 15, revisar: true })
    // dos avisos apilados (rechazo encima de una NC)
    expect(infoPendienteFe('⚠ REVISAR: Hacienda rechazó esta factura. No pagar sin confirmar. · ⚠ REVISAR: llegó una nota de crédito (1, CRC 5): no pagar sin revisar · ' + D, '2026-12-16'))
      .toMatchObject({ revisar: true, vence: '2026-12-31' })
  })
})
