// «Qué pedir hoy» en el Inicio (28-dic): a quién toca pedirle, por local; si algo no se pudo leer, falla (nunca «a nadie»). Ficticio.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
const H = vi.hoisted(() => ({ hoy: '2026-12-14', falla: '' }))
vi.mock('./supabase', () => ({ supabase: { rpc, from: () => ({ select: async () => ({ data: [{ id: 'a', name: 'Local A', is_active: true }, { id: 'b', name: 'Local B', is_active: true }, { id: 'c', name: 'Cerrado', is_active: false }] }) }) } }))
import { olvidarPedidosDeHoy, pedidoDiasGuardar, pedidosDeHoy, pedidosDeHoyGuardados } from './invQuePedir'

const p = (id: string, activado: boolean, pide: string | null) => ({ supplier_id: id, nombre: `Prov ${id}`, activado, dias: [1], demora: 0, pide, llega: null, productos: 1, facturas: 9, propuesta: [1], por_dia: [] })
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-15T05:30:00Z'))   // 23:30 del 14 en CR
  H.falla = ''; olvidarPedidosDeHoy()
  rpc.mockImplementation(async (f: string, a: { p_local: string }) => {
    if (f === 'mis_locales_estricto') return { data: ['a', 'b', 'c'], error: null }
    if (H.falla === a.p_local) return { data: null, error: { code: '57014', message: 'timeout' } }
    return { data: { hoy: '2026-12-14', semanas: 13, proveedores: a.p_local === 'a' ? [p('1', true, '2026-12-14'), p('2', true, '2026-12-16'), p('3', false, null)] : [] }, error: null }
  })
})
afterEach(() => { vi.useRealTimers(); rpc.mockReset() })

describe('pedidosDeHoy', () => {
  it('solo activados que piden hoy, por local activo; se guarda 5 minutos y solo para esa persona y ese día', async () => {
    expect(await pedidosDeHoy('u1')).toEqual([{ local: 'a', nombreLocal: 'Local A', hoy: '2026-12-14', proveedores: [{ id: '1', nombre: 'Prov 1' }] }, { local: 'b', nombreLocal: 'Local B', hoy: '2026-12-14', proveedores: [] }])
    expect(pedidosDeHoyGuardados('u1')).toHaveLength(2); expect(pedidosDeHoyGuardados('u2')).toBeNull()
    vi.setSystemTime(new Date('2026-12-15T05:36:00Z')); expect(pedidosDeHoyGuardados('u1')).toBeNull()
    vi.setSystemTime(new Date('2026-12-15T05:58:00Z')); await pedidosDeHoy('u1')
    vi.setSystemTime(new Date('2026-12-15T06:01:00Z')); expect(pedidosDeHoyGuardados('u1')).toBeNull()   // ya es 15 en CR
  })
  it('si falla un solo local, falla todo y no queda guardado', async () => {
    H.falla = 'b'
    await expect(pedidosDeHoy('u1')).rejects.toThrow(); expect(pedidosDeHoyGuardados('u1')).toBeNull()
  })
  it('activar o sacar un proveedor hace que el Inicio relea', async () => {
    await pedidosDeHoy('u1'); await pedidoDiasGuardar('a', '3', [1], 0)
    expect(pedidosDeHoyGuardados('u1')).toBeNull()
  })
})
