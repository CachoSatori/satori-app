// Finanzas: si Caja no se pudo leer, el real falla entero; un año sin egresos inflaría la utilidad. Datos ficticios.
import { expect, it, vi } from 'vitest'
vi.mock('./supabase', () => {
  const q = { select: () => q, gte: () => q, lte: () => Promise.resolve({ data: null, error: { message: 'sin señal' } }) }
  return { supabase: { from: () => q } }
})
vi.mock('../../modules/ventas/ventasFuente', () => ({ ventasDelRango: async () => ({ dias: {} }) }))
import { getLiveActuals } from './finance'

it('getLiveActuals falla si falla la lectura de Caja', async () => {
  await expect(getLiveActuals(2026)).rejects.toThrow('sin señal')
})
