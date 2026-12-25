// La regla de «es el mismo pago» sola: el filtro de la base la repite, y las pruebas de pantalla no distinguen cuál de los dos frenó.
import { describe, it, expect, vi } from 'vitest'
vi.mock('./supabase', () => ({ supabase: {} }))
import { esElMismoPago } from './pagosParecidos'

const b = { crc: 60000, usd: 100, proveedor: 'Proveedor de prueba', fecha: '2026-12-20' }
const m = (crc: number, usd: number) => ({ amount_crc: crc, amount_usd: usd, supplier_name: 'Proveedor de prueba 1', created_at: '2026-12-22T18:00:00Z' })
describe('esElMismoPago', () => {
  it.each([[60000, 0, true], [61200, 0, true], [61300, 0, false], [0, 100, true], [0, 102, true], [0, 103, false], [0, 0, false], [50000, 100, true]])(
    '₡%d y $%d contra ₡60000 / $100 → %s', (crc, usd, es) => expect(esElMismoPago(m(crc, usd), b)).toBe(es))
  it('sin pedir dólares no los mira (la regla del pendiente que se propone)', () => {
    expect(esElMismoPago(m(0, 100), { ...b, usd: undefined })).toBe(false)
  })
})
