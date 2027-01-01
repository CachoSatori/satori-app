// El adaptador de Supabase de la apertura: cada consulta filtra por local y el 23505 es «choque», no un error suelto.
import { describe, it, expect, vi, beforeEach } from 'vitest'
const s = vi.hoisted(() => ({ llamadas: [] as string[], respuesta: { data: [] as unknown, error: null as unknown } }))
vi.mock('./supabase', () => ({
  supabase: { from: (t: string) => {
    s.llamadas.push(`from ${t}`)
    const q: unknown = new Proxy({}, { get: (_o, k: string) => k === 'then'
      ? (ok: (v: unknown) => void) => ok(s.respuesta)
      : (...a: unknown[]) => { if (k !== 'abortSignal') s.llamadas.push(`${k} ${JSON.stringify(a)}`); return q } })
    return q
  } },
}))
import { puertoApertura, abrirCajaDiaria } from './cajaApertura'
const d = { session_date: '2026-12-31', shift_type: 'Día', opened_by: 'u1', cajero_name: 'C', initial_cash_crc: 0, initial_cash_usd: 5, initial_suppliers_crc: 1000 }
beforeEach(() => { s.llamadas = []; s.respuesta = { data: [], error: null } })

describe('puertoApertura', () => {
  it('lee cajas y cierres del local pedido', async () => {
    await puertoApertura.leerCajas('santa-teresa', '2026-12-31')
    expect(s.llamadas).toContain('eq ["location_id","santa-teresa"]')
    expect(s.llamadas).toContain('or ["status.eq.open,session_date.eq.2026-12-31"]')
    s.llamadas = []
    await puertoApertura.tieneCierreCompleto('santa-teresa', '2026-12-31')
    expect(s.llamadas).toEqual(expect.arrayContaining(['from cash_cierres_dia', 'eq ["location_id","santa-teresa"]', 'eq ["session_date","2026-12-31"]', 'eq ["tipo","completo"]']))
  })
  it('crea con id, local y los mismos campos de siempre', async () => {
    await puertoApertura.insertar('id-1', 'santa-teresa', d)
    const fila = JSON.parse(s.llamadas.find(x => x.startsWith('insert'))!.slice(7))[0]
    expect(fila).toEqual({ ...d, id: 'id-1', location_id: 'santa-teresa', status: 'open', initial_service_crc: 0, notes: null })
  })
  it('23505 → choque; otro error se lanza', async () => {
    s.respuesta = { data: null, error: { code: '23505', message: 'duplicate key' } }
    expect(await puertoApertura.insertar('id-1', 'santa-teresa', d)).toBe('choque')
    s.respuesta = { data: null, error: { code: '42501', message: 'sin permiso' } }
    await expect(puertoApertura.insertar('id-1', 'santa-teresa', d)).rejects.toThrow('sin permiso')
  })
  it('borrar que no borró nada (permisos) no se da por hecho', async () => {
    await expect(puertoApertura.borrar('id-1')).rejects.toThrow()
  })
  it('sin conexión no abre ni consulta', async () => {
    Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true })
    try { await expect(abrirCajaDiaria('santa-teresa', d)).rejects.toThrow(/requiere conexión/) }
    finally { Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true }) }
    expect(s.llamadas).toEqual([])
  })
})
