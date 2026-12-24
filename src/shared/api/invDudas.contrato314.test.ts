// Contrato con la 314: cada RPC existe con esos argumentos, y las respuestas y motivos de la app son los que acepta y manda la base.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc, functions: { invoke: vi.fn() } } }))
import { aparatoDudaResponder, aparatoDudas, dudasLeer } from './invDudas'
import { CAUSAS, TEXTO_CAUSA } from '../../modules/inventario/conteo/dudasLogica'
import type { RespuestaDuda } from '../../modules/inventario/conteo/colaDudas'

const SQL = readFileSync(join(__dirname, '../../../supabase/migrations/314_conteo_dudas.sql'), 'utf8')
const firma = (fn: string) => [...new RegExp(`create function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*\\nreturns`).exec(SQL)![1].matchAll(/\b(p_\w+)\s/g)].map(m => m[1]).sort()
const lista = (x: string) => [...x.matchAll(/'(\w+)'/g)].map(m => m[1])
const r: RespuestaDuda = { duda: 'd', huella: 'h', area: 'barra', empleado: 'e', quien: 'J', nombre: 'P', causa: 'no_se', cantidad: null, otro: null, en: '' }
beforeEach(() => { H.rpc.mockReset().mockResolvedValue({ data: { ok: true }, error: null }) })

describe('contrato 314', () => {
  it('nombres y argumentos', async () => {
    await aparatoDudas('c', 'barra', 'e', '2026-12-28'); await aparatoDudaResponder('c', r); await dudasLeer('l', 'barra', '2026-12-28')
    expect(H.rpc.mock.calls).toHaveLength(3)
    for (const [fn, args] of H.rpc.mock.calls) expect([fn, Object.keys(args).sort()]).toEqual([fn, firma(fn)])
  })
  it('las respuestas de cada clase son las que acepta la base', () => {
    const [, subio, bajo, lugar] = /when 'subio' then array\[(.*?)\][\s\S]*?when 'bajo' then array\[(.*?)\] else array\[(.*?)\]/.exec(SQL)!
    expect([lista(subio), lista(bajo), lista(lugar)]).toEqual([CAUSAS.subio, CAUSAS.bajo, CAUSAS.lugar_sin_numero])
    expect(lista(/check \(causa in \((.*?)\)\)/.exec(SQL)![1]).sort()).toEqual(Object.keys(TEXTO_CAUSA).sort())
  })
  it('ok, cambió, sin señal, sin habilitar y rechazo', async () => {
    expect(await aparatoDudaResponder('c', r)).toEqual({ tipo: 'ok' })
    H.rpc.mockResolvedValue({ data: { ok: false, motivo: 'cambio' }, error: null }); expect(await aparatoDudaResponder('c', r)).toEqual({ tipo: 'cambio' })
    H.rpc.mockRejectedValue(new TypeError('Failed to fetch')); expect(await aparatoDudaResponder('c', r)).toEqual({ tipo: 'red' })
    H.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'este aparato no está habilitado: avisá al gerente' } }); expect(await aparatoDudaResponder('c', r)).toEqual({ tipo: 'red' })
    H.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'esa respuesta no va con esta pregunta' } }); expect(await aparatoDudaResponder('c', r)).toMatchObject({ tipo: 'rechazo' })
  })
  it('base sin la 314: «falta»; cortó por tiempo: se distingue de no tener señal', async () => {
    H.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'x' } }); expect(await aparatoDudas('c', 'barra', 'e', '2026-12-28')).toMatchObject({ falta: true })
    H.rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'x' } }); expect(await aparatoDudas('c', 'barra', 'e', '2026-12-28')).toMatchObject({ red: true, tarde: true })
  })
})
