// Mig 318 · el ajuste de una propina corregida no entra en el P&L (ni como gasto ni como ingreso), igual que las propinas. Ficticio.
import { expect, it, vi } from 'vitest'
const base = vi.hoisted(() => ({ filas: [] as unknown[] }))
vi.mock('./supabase', () => ({ supabase: { from: () => {
  const q: Record<string, unknown> = { then: (ok: (x: unknown) => unknown) => Promise.resolve({ data: base.filas, error: null }).then(ok) }
  for (const k of ['select', 'gte', 'lt', 'lte', 'order', 'range']) q[k] = () => q
  return q
} } }))
vi.mock('../../modules/ventas/ventasFuente', () => ({ ventasDelRango: async () => ({ dias: {} }) }))
import { ajuste318 } from '../../modules/cash/ajustePropina318.testutil'
import { getLiveActuals } from './finance'

const suma = async (filas: unknown[]) => { base.filas = filas; return (await getLiveActuals(2026)).reduce((s, c) => s + c.amount, 0) }
it('pagar, devolver o transferir la diferencia: P&L en 0', async () => {
  const created_at = '2026-12-25T18:00:00Z'
  const AJUSTES = [ajuste318(5000, 'efectivo', { created_at }), ajuste318(-3000, 'efectivo', { created_at }), { ...ajuste318(2000, 'transferencia', { created_at }), status: 'aprobado' }]
  expect(await suma(AJUSTES)).toBe(0)
  expect(await suma([{ ...AJUSTES[0], subcategory: 'Limpieza' }])).toBe(5000)   // muerde: con otra subcategoría sí entraría
})
