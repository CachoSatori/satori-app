// Mig 288 — contrato app ↔ base de la fase 2 de Facturas sueltas: la RPC nueva existe en la 288 con ese parámetro y grant
// a authenticated (sin anon), los campos que lee la app salen de la base, el disparador cubre las dos pantallas de afuera
// (Cruce y Emisores sin proveedor) y nada escribe Caja ni llama a pg_net.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ llamadas: [] as { fn: string; args: Record<string, unknown> }[], resp: { data: null as unknown, error: null as unknown } }))
vi.mock('./supabase', () => ({
  supabase: { rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => { H.llamadas.push({ fn, args }); return H.resp }) },
}))
import { getEstadoSuelta } from './feSueltas'

const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/288_fe_sueltas_fase2.sql'), 'utf8')
const rollback = fs.readFileSync(path.resolve(__dirname, '../../../scripts/sql/288_rollback.sql'), 'utf8')
beforeEach(() => { H.llamadas = []; H.resp = { data: null, error: null } })

describe('288 · RPC', () => {
  it('fe_suelta_estado existe con p_comprobante, grant a authenticated y revoke a anon', async () => {
    await getEstadoSuelta('fe-1')
    expect(H.llamadas).toEqual([{ fn: 'fe_suelta_estado', args: { p_comprobante: 'fe-1' } }])
    expect(sql).toMatch(/create function public\.fe_suelta_estado\(p_comprobante uuid\)/)
    expect(sql).toContain('grant execute on function public.fe_suelta_estado(uuid) to authenticated;')
    expect(sql).toContain('revoke all on function public.fe_suelta_estado(uuid) from public, anon, authenticated;')
  })
  it('los campos que lee la app salen de la base', () => {
    for (const k of ['suelta', 'caso', 'pospuesta_hasta']) expect(sql, k).toContain(`'${k}'`)
  })
  it('lee la respuesta; un error se dice', async () => {
    H.resp = { data: { suelta: true, caso: 'sin_foto', pospuesta_hasta: null }, error: null }
    expect(await getEstadoSuelta('fe-1')).toEqual({ ok: true, data: { suelta: true, caso: 'sin_foto', pospuesta_hasta: null } })
    H.resp = { data: null, error: { code: '42501', message: 'x' } }
    const r = await getEstadoSuelta('fe-2')
    expect(r.ok).toBe(false)
  })
})

describe('288 · base', () => {
  it('el disparador mira el Cruce (descarte vigente → no) y la marca «no es proveedor», y no se llama por la API', () => {
    expect(sql).toMatch(/create trigger trg_fe_cruces_cierra_suelta after update of vigente on public\.fe_cruces\s+for each row when \(old\.vigente and not new\.vigente and old\.decision = 'descartar'\)/)
    expect(sql).toMatch(/create trigger trg_fe_emisor_destino_cierra_suelta after update of vigente on public\.fe_emisor_destino\s+for each row when \(old\.vigente and not new\.vigente\)/)
    expect(sql).toContain('revoke all on function public._fe_aviso_suelta_cerrar_por_fuera() from public, anon, authenticated;')
  })
  it('fe_suelta_deshacer da de baja su decisión ANTES de deshacer afuera (si no, el disparador la da de baja dos veces)', () => {
    const cuerpo = /create or replace function public\.fe_suelta_deshacer[\s\S]*?\n\$\$;/.exec(sql)![0]
    const baja = cuerpo.indexOf("update public.fe_aviso_suelta x set vigente = false, baja = 'deshecha'")
    expect(baja).toBeGreaterThan(0)
    expect(cuerpo.indexOf('perform public.fe_cruce_deshacer(')).toBeGreaterThan(baja)
    expect(cuerpo.indexOf('perform public.fe_emisor_destino_quitar(')).toBeGreaterThan(baja)
  })
  it('guardas md5 de las funciones que se llaman; el rollback vuelve a la de la 274', () => {
    for (const fn of ['fe_suelta_deshacer(uuid)', '_fe_sueltas_calc(text)', 'fe_conciliacion(text,integer)', 'fe_cruce_deshacer(uuid,text)',
                      'fe_emisor_destino_quitar(text,text)']) {
      expect(sql, fn).toContain(`'public.${fn}'`)
    }
    expect(rollback).toContain("is distinct from 'f723245a95944ae193a474370ba31c5a'")
    expect(rollback).toContain('drop trigger if exists trg_fe_cruces_cierra_suelta')
  })
  it('ni Caja ni pg_net; begin/commit', () => {
    expect(sql).not.toMatch(/(insert into|update|delete from)\s+public\.cash_movements/i)
    expect(sql).not.toMatch(/net\.http/i)
    expect(sql).toMatch(/^begin;$/m)
    expect(sql).toMatch(/^commit;$/m)
  })
})
