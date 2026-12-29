// El renglón de «Salud»: cuántos ingredientes no tienen producto. Una parte que no se pudo leer = null, nunca cero. Datos ficticios.
import { beforeEach, expect, it, vi } from 'vitest'

const S = vi.hoisted(() => ({ tablas: {} as Record<string, Record<string, unknown>[] | null>, vinculos: null as unknown }))
vi.mock('./supabase', () => ({ supabase: {
  from: (t: string) => { const q: Record<string, unknown> = {}; for (const m of ['select', 'eq', 'gte', 'order']) q[m] = () => q
    q.range = async () => (S.tablas[t] ? { data: S.tablas[t], error: null } : { data: null, error: { message: 'x' } }); return q },
  rpc: () => ({ abortSignal: async () => (S.vinculos ? { data: S.vinculos, error: null } : { data: null, error: { message: 'x' } }) }),
} }))
import { contarSinProducto } from './recetarioIngredientes'

const LLENO = {
  inv_recetas: [{ id: 'r', nombre: 'Plato A', area: 'cocina', activa: true }], inv_receta_versiones: [{ id: 'v', receta_id: 'r', location_id: null, numero: 1, estado: 'publicada' }],
  inv_receta_lineas: ['a', 'b'].map(id => ({ version_id: 'v', insumo_id: id, cantidad: 1, unidad: 'g' })),
  inv_receta_insumos: ['a', 'b'].map(id => ({ id, nombre: `Ing ${id}`, unidad_base: 'g', activo: true })),
}
beforeEach(() => { S.tablas = { ...LLENO }; S.vinculos = { local: 'L', hoy: '2026-12-28', lotes: [], ingredientes: [{ id: 'x', insumo_id: 'a', insumo_base: 'g', destino: 'producto', producto_id: 'p' }] } })

it('cuenta los que no tienen producto', async () => { expect(await contarSinProducto('L')).toEqual({ sinProducto: 1, total: 2 }) })
it('si falta cualquiera de las cinco lecturas, null', async () => {
  for (const t of Object.keys(LLENO)) { S.tablas = { ...LLENO, [t]: null }; expect(await contarSinProducto('L'), t).toBeNull() }
  S.tablas = { ...LLENO }; S.vinculos = null; expect(await contarSinProducto('L')).toBeNull()
})
