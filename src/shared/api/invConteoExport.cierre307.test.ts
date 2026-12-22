// 307 · la descarga dice quién hizo valer cada lugar: «Cerró <jefe>» o quien lo aprobó. Datos ficticios.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ cierreEstado: vi.fn(), conteoRevision: vi.fn(), tablas: {} as Record<string, unknown[]> }))
vi.mock('./invCierre', () => ({ cierreEstado: H.cierreEstado }))
vi.mock('./invConteo', () => ({ conteoRevision: H.conteoRevision }))
vi.mock('./supabase', () => {
  const q = (t: string): unknown => new Proxy({}, { get: (_o, k) => (k === 'then' ? (ok: (v: unknown) => unknown) => Promise.resolve({ data: H.tablas[t] ?? [], error: null }).then(ok) : () => q(t)) })
  return { supabase: { from: q } }
})
import { conteosExportLeer } from './invConteoExport'

const env = (id: string, lugar_id: string) => ({ id, area: 'cocina', lugar_id, fecha_conteo: '2026-12-28', tipo: 'completo', estado: 'vigente', origen: 'app', aprobado_en: 'x', reconteo_en: null })
const rev = (id: string, aprobado_por: object | null) => ({ id, origen: 'aparato', aparato: { nombre: 'T' }, conto: 'Ana P.', aprobado_por })
beforeEach(() => {
  H.tablas = { inv_conteo_envios: [env('e1', 'L1'), env('e2', 'L2'), env('e3', 'L3')] }
  H.conteoRevision.mockResolvedValue({ ok: true, data: [rev('e1', null), rev('e2', { nombre: 'Gerencia Ficticia' }), rev('e3', { nombre: 'Jefa Con Usuario' })] })
})
const leer = async () => { const r = await conteosExportLeer({ local: 'l', area: 'cocina', desde: '2026-12-28', hasta: '2026-12-28', incluirHistorial: false }); return r.ok ? r.data.envios.map(e => e.aprobadoPor) : r }

describe('«Aprobado por» en la descarga', () => {
  it('lo que cerró el jefe dice «Cerró …» (tenga usuario o no); lo que aprobó gerencia, igual que antes', async () => {
    H.cierreEstado.mockResolvedValue({ ok: true, data: { envios: { e1: 'Jefa F.', e3: 'Jefa C.' } } })
    expect(await leer()).toEqual(['Cerró Jefa F.', 'Gerencia Ficticia', 'Cerró Jefa C.'])
  })
  it('base sin la 307: como antes; otra falla no se calla', async () => {
    H.cierreEstado.mockResolvedValue({ ok: false, falta: true, error: '' })
    expect(await leer()).toEqual([null, 'Gerencia Ficticia', 'Jefa Con Usuario'])
    H.cierreEstado.mockResolvedValue({ ok: false, red: true, error: 'Sin señal' })
    expect(await leer()).toMatchObject({ ok: false, error: 'Sin señal' })
  })
})
