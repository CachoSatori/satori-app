// Mejora 2 (24-dic) · `contarActivos`: con el cliente real de Supabase y la red simulada. Solo cuenta (HEAD): no baja filas ni nombres.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const red = vi.hoisted(() => ({ pedidos: [] as Array<{ metodo: string; url: URL; prefer: string | null }>, rango: '*/0' as string | null, status: 200 }))
vi.mock('./supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabase: createClient('https://base.ejemplo.test', 'clave-de-prueba', { global: { fetch: async (u: RequestInfo | URL, o?: RequestInit) => {
    const h = new Headers(o?.headers)
    red.pedidos.push({ metodo: o?.method ?? 'GET', url: new URL(String(u)), prefer: h.get('prefer') })
    return new Response(null, { status: red.status, headers: red.rango ? { 'content-range': red.rango } : {} })
  } } }) }
})
import { contarActivos } from './club'

beforeEach(() => { red.pedidos = []; red.rango = '*/35'; red.status = 200 })

describe('contarActivos', () => {
  it('dos conteos del local: socios activos y anfitriones activos (sin el equipo), por la relación de la persona', async () => {
    expect(await contarActivos('local-a')).toEqual({ socios: 35, anfitriones: 35 })
    expect(red.pedidos.map(p => p.metodo)).toEqual(['HEAD', 'HEAD'])
    expect(red.pedidos.map(p => p.url.searchParams.get('rol')).sort()).toEqual(['in.(referente,concierge_pm)', 'in.(socio)'])
    for (const { url, prefer } of red.pedidos) {
      expect(url.pathname).toBe('/rest/v1/club_miembro_roles')
      expect(prefer).toContain('count=exact')
      expect(url.searchParams.get('estado')).toBe('eq.activo')
      expect(url.searchParams.get('club_miembros.location_id')).toBe('eq.local-a')
      expect(url.searchParams.get('select')).toBe('miembro_id,club_miembros!club_miembro_roles_miembro_id_fkey!inner(location_id)')
    }
  })
  it('si la base no contesta el conteo, o da error, NO es cero', async () => {
    red.rango = null
    await expect(contarActivos('local-a')).rejects.toThrow()
    red.rango = '*/35'; red.status = 403
    await expect(contarActivos('local-a')).rejects.toThrow()
  })
})
