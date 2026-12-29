// Contrato con la 307: cada RPC que llama la app existe con esos nombres de argumento, y cada estado que manda la base se conoce.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc, functions: { invoke: H.invoke } } }))
import { aparatoCierreCerrar, aparatoCierreVer, cierreCorreo, cierreEstado, cierreReabrir, cierresPendientes } from './invCierre'
import { parsearResumen } from '../../modules/inventario/conteo/cierreLogica'

const SQL = readFileSync(join(__dirname, '../../../supabase/migrations/307_conteo_cierre_jefe.sql'), 'utf8')
const firma = (fn: string) => [...new RegExp(`create function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*\\nreturns`).exec(SQL)![1].matchAll(/\b(p_\w+)\s/g)].map(m => m[1]).sort()
beforeEach(() => { H.rpc.mockReset().mockResolvedValue({ data: { cierre: { id: 'c' } }, error: null }); H.invoke.mockReset().mockResolvedValue({ data: { ok: true }, error: null }) })

describe('contrato 307', () => {
  it('nombres y argumentos', async () => {
    await aparatoCierreVer('c', 'barra')
    await aparatoCierreCerrar('c', 'barra', { id: 'i', fecha: '2026-12-28', empleado: 'e', huella: 'h', aMedias: true, confirmar: [] })
    await cierreEstado('l', 'barra', '2026-12-28'); await cierreReabrir('i', 'motivo')
    H.rpc.mockResolvedValueOnce({ data: [], error: null }); await cierresPendientes()   // la única que devuelve una lista
    expect(H.rpc.mock.calls).toHaveLength(5)
    for (const [fn, args] of H.rpc.mock.calls) expect([fn, Object.keys(args).sort()]).toEqual([fn, firma(fn)])
  })
  it('la app conoce todos los estados de lugar que escribe la base', () => {
    const caso = /select g\.\*, case([\s\S]*?)end as estado/.exec(SQL)![1]
    const estados = [...caso.matchAll(/(?:then|else) '(\w+)'/g)].map(m => m[1])
    expect(new Set(estados).size).toBe(8)
    for (const e of estados) expect(parsearResumen({ lugares: [{ id: 'x', estado: e }] }).lugares[0].estado).toBe(e)
  })
  it('base sin la 307: «falta», y el Inicio sin avisos; otra falla del Inicio no se calla', async () => {
    H.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'x' } })
    expect(await aparatoCierreVer('c', 'barra')).toMatchObject({ ok: false, falta: true })
    expect(await cierresPendientes()).toEqual([])
    H.rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'x' } })
    await expect(cierresPendientes()).rejects.toThrow()
  })
  it('«cambio» sale del detalle de la base (el mismo texto que levanta la 307)', async () => {
    expect(SQL).toContain("detail = 'cambio'")
    H.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'el conteo cambió', details: 'cambio' } })
    expect(await aparatoCierreCerrar('c', 'barra', { id: 'i', fecha: '2026-12-28', empleado: 'e', huella: 'h', aMedias: true, confirmar: [] })).toMatchObject({ cambio: true, error: 'El conteo cambió.' })
  })
  it('correo: con credencial desde la tablet, sin ella desde gerencia; nunca lanza', async () => {
    expect(await cierreCorreo('i', 'cred')).toBe(true)
    expect(H.invoke).toHaveBeenCalledWith('conteo-cierre-email', { body: { cierre_id: 'i', credencial: 'cred' } })
    await cierreCorreo('i'); expect(H.invoke).toHaveBeenLastCalledWith('conteo-cierre-email', { body: { cierre_id: 'i' } })
    H.invoke.mockRejectedValue(new Error('x')); expect(await cierreCorreo('i')).toBe(false)
  })
})
