// (16-dic, mig 272) Lectura de los pendientes generados por la factura electrónica de un servicio. Datos ficticios.
import { describe, expect, it } from 'vitest'
import { infoPendienteFe, textoVence } from './pendienteFe'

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
