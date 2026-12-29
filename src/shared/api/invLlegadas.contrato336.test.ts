// Contrato con la mig 336 (estático + cliente): qué escribe, qué no toca, y que la plata no lee la hora de llegada.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: H.rpc } }))
import { LLEGADAS_OCUPADO, sincronizarLlegadas } from './invLlegadas'
import { llegadaDe } from '../fe/productosAsociaciones'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/336_compras_hora_llegada.sql'), 'utf8')
const codigo = sql.replace(/--[^\n]*/g, '')
const cuerpo = (fn: string) => codigo.slice(codigo.search(new RegExp(`function public\\.${fn}\\(`, 'i')))
afterEach(() => vi.clearAllMocks())

describe('contrato 336 — hora de llegada', () => {
  it('de inv_movimientos escribe solo recibido_en; ni caja, ni documentos, ni facturas, ni pg_net', () => {
    const escrituras = [...codigo.matchAll(/\b(update|insert into|delete from)\s+public\.(\w+)(?:\s+\w+)?\s+(set\s+\w+)?/gi)].map(m => [m[1], m[2], m[3] ?? ''].join(' ').trim())
    expect(escrituras).toEqual(['update inv_movimientos set recibido_en', 'insert into inv_llegada_desde'].sort((a, b) => escrituras.indexOf(a) - escrituras.indexOf(b)))
    expect(codigo).not.toMatch(/net\.http|cron\./)
  })
  it('no reemplaza la carga de compras ni ninguna función de costo', () => {
    const reemplaza = [...codigo.matchAll(/create or replace function public\.(\w+)/gi)].map(m => m[1]).sort()
    expect(reemplaza).toEqual(['_inv_movimientos_solo_estado', 'inv_consumo_real', 'inv_stock'])
  })
  it('el costo y lo comprado sin lugar siguen con la fecha de la factura', () => {
    const c = cuerpo('inv_consumo_real')
    expect(c).toContain('m.fecha > v_b - 90 and m.fecha <= v_b')
    expect(c.slice(c.indexOf('sin_lugar as ('), c.indexOf('select jsonb_build_object('))).not.toContain('recibido_en')
  })
  it('las claves que lee la pantalla salen de la migración', () => {
    for (const k of ['llego_por_foto', 'llego_sin_confirmar', 'duda_desde', 'duda_hasta', 'movio_desde', 'movio_hasta']) expect(cuerpo('inv_consumo_real')).toContain(`'${k}'`)
  })
  it('cliente: manda el local, y una base sin la 336 no es un error', async () => {
    H.rpc.mockResolvedValueOnce({ data: { resultado: 'ok', cambios: 3 }, error: null })
    expect(await sincronizarLlegadas('l')).toEqual({ ok: true, data: { cambios: 3 } })
    expect(H.rpc).toHaveBeenCalledWith('inv_llegadas_sincronizar', { p_local: 'l' })
    H.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
    expect(await sincronizarLlegadas()).toEqual({ ok: true, data: { cambios: 0 } })
    H.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014' } })
    expect(await sincronizarLlegadas()).toMatchObject({ ok: false, error: expect.stringMatching(/No se pudo revisar/) })
  })
  it('«ocupado»: prueba una vez más y, si sigue, lo dice (nunca «al día»)', async () => {
    H.rpc.mockResolvedValueOnce({ data: { cambios: 2, ocupado: true }, error: null }).mockResolvedValueOnce({ data: { cambios: 1, ocupado: false }, error: null })
    expect(await sincronizarLlegadas(null, 0)).toEqual({ ok: true, data: { cambios: 3 } })
    H.rpc.mockClear(); H.rpc.mockResolvedValue({ data: { cambios: 0, ocupado: true }, error: null })
    expect(await sincronizarLlegadas(null, 0)).toEqual({ ok: false, error: LLEGADAS_OCUPADO })
    expect(H.rpc).toHaveBeenCalledTimes(2)
    H.rpc.mockReset()
  })
  it('ficha: «por la foto» con día y hora de Costa Rica, «sin confirmar», y nada en lo que no cuenta', () => {
    expect(llegadaDe({ tipo: 'compra', estado: 'vigente', recibido_en: '2026-12-08T05:30:00Z' })).toBe('2026-12-07 23:30 · por la foto')
    expect(llegadaDe({ tipo: 'compra', estado: 'vigente', recibido_en: null })).toBe('sin confirmar')
    expect(llegadaDe({ tipo: 'nc', estado: 'vigente', recibido_en: null })).toBeNull()
    expect(llegadaDe({ tipo: 'compra', estado: 'reemplazado', recibido_en: '2026-12-08T05:30:00Z' })).toBeNull()
  })
})
