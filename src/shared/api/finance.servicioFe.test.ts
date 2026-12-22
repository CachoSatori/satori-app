// (16-dic, mig 272) Finanzas (P&L en vivo): el pendiente que genera la FE de un servicio marcado va a la CUENTA DE
// SERVICIOS (account_id explícito), nunca a Food Cost (a5200). Datos ficticios.
import { describe, it, expect, vi } from 'vitest'

const filas = vi.hoisted(() => ({ cash: [] as unknown[] }))
vi.mock('./supabase', () => {
  const q = { select: () => q, gte: () => q, lt: () => q, order: () => q, range: () => Promise.resolve({ data: filas.cash, error: null }) }
  return { supabase: { from: () => q } }
})
vi.mock('../../modules/ventas/ventasFuente', () => ({ ventasDelRango: async () => ({ dias: {} }) }))
import { getLiveActuals } from './finance'

let n = 0
const mov = (o: Record<string, unknown>) => ({ id: `m${++n}`, movement_type: 'egreso_operativo', subcategory: 'Operativo', description: 'Servicio de prueba · FE 1 · dic 2026 · vence 2027-01-15 · fact 2026-12-16',
  amount_crc: 48250, status: 'pendiente', created_at: '2026-12-16T15:00:00Z', account_id: null, ...o })

describe('getLiveActuals · pendientes de servicios (mig 272)', () => {
  it('con su cuenta de servicios: suma en esa cuenta y nada en Food Cost', async () => {
    filas.cash = [mov({ account_id: 'a7760' }), mov({ account_id: 'a7750', amount_crc: 32900 })]
    const cells = await getLiveActuals(2026)
    expect(cells.find(c => c.account_id === 'a7760' && c.month === 12)?.amount).toBe(48250)
    expect(cells.find(c => c.account_id === 'a7750' && c.month === 12)?.amount).toBe(32900)
    expect(cells.some(c => c.account_id === 'a5200')).toBe(false)
  })
  it('sin cuenta (ni en la marca ni en la 211): gasto operativo, nunca Food Cost', async () => {
    filas.cash = [mov({ account_id: null })]
    const cells = await getLiveActuals(2026)
    expect(cells.some(c => c.account_id === 'a5200')).toBe(false)
    expect(cells.find(c => c.account_id === 'a7120')?.amount).toBe(48250)
  })
  it('muerde: el mismo pendiente como mercadería sin cuenta caería en Food Cost', async () => {
    filas.cash = [mov({ movement_type: 'egreso_mercaderia', subcategory: 'Proveedor mercadería', account_id: null })]
    const cells = await getLiveActuals(2026)
    expect(cells.find(c => c.account_id === 'a5200')?.amount).toBe(48250)
  })
})
