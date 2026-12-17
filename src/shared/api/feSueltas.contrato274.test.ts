// Mig 274 — contrato app ↔ base: cada RPC existe en la 274 con esos parámetros y grant a authenticated (sin anon), los
// motivos y casos que conoce la app son los de la migración, los campos que lee la app son los que arma la base, y los
// errores 42501 / 22023 se muestran con texto para la pantalla.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ llamadas: [] as { fn: string; args: Record<string, unknown> }[], resp: { data: null as unknown, error: null as unknown } }))
vi.mock('./supabase', () => ({
  supabase: { rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => { H.llamadas.push({ fn, args }); return H.resp }) },
}))
import { deshacerSuelta, descartarSuelta, getResumenSueltas, getSueltas, posponerSuelta } from './feSueltas'
import { MOTIVOS } from '../fe/sueltas'

const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/274_fe_aviso_sueltas.sql'), 'utf8')
beforeEach(() => { H.llamadas = []; H.resp = { data: null, error: null } })

describe('274 · RPC', () => {
  it('cada llamada usa una función y parámetros de la 274, con grant a authenticated y revoke a anon', async () => {
    await getSueltas('local-a')
    await getResumenSueltas()
    await posponerSuelta('fe-1')
    await descartarSuelta('fe-1', 'repetida', null)
    await deshacerSuelta('d-1')
    expect(H.llamadas.map(l => l.fn)).toEqual(['fe_sueltas', 'fe_sueltas_resumen', 'fe_suelta_posponer', 'fe_suelta_descartar', 'fe_suelta_deshacer'])
    const grant = /grant execute on function ([\s\S]*?) to authenticated;/g
    const concedidas = [...sql.matchAll(grant)].map(m => m[1]).join(' ')
    const revocadas = [...sql.matchAll(/revoke all on function ([\s\S]*?) from public, anon, authenticated;/g)].map(m => m[1]).join(' ')
    for (const { fn, args } of H.llamadas) {
      const firma = new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`).exec(sql)
      expect(firma, fn).not.toBeNull()
      for (const k of Object.keys(args)) expect(firma![1], `${fn}.${k}`).toContain(k)
      expect(concedidas, fn).toContain(`public.${fn}(`)
      expect(revocadas, fn).toContain(`public.${fn}(`)
    }
  })
  it('los motivos de la app son los del check de la tabla y los de la función', () => {
    const check = /motivo\s+text\s+check \(motivo is null or motivo in \(([^)]*)\)\)/.exec(sql)
    expect(check?.[1].split(',').map(x => x.trim().replace(/'/g, ''))).toEqual(MOTIVOS.map(m => m.id))
    expect(sql).toContain(`p_motivo not in (${MOTIVOS.map(m => `'${m.id}'`).join(', ')})`)
  })
  it('los campos que lee la app salen de la base', () => {
    for (const k of ['id', 'caso', 'emisor_nombre', 'emisor_cedula', 'consecutivo', 'clave_fin', 'fecha_emision', 'moneda', 'total',
                     'dias', 'veces_pospuesta', 'puede_descartar', 'decision_id', 'accion', 'hasta', 'motivo', 'nota', 'por_nombre',
                     'en', 'puede_deshacer', 'abiertas', 'resueltas', 'desde', 'sin_foto', 'emisor', 'viejas', 'locales', 'location_id']) {
      expect(sql, k).toContain(`'${k}'`)
    }
  })
  it('ninguna función de la 274 escribe en Caja ni llama a pg_net', () => {
    expect(sql).not.toMatch(/(insert into|update|delete from)\s+public\.cash_movements/i)
    expect(sql).not.toMatch(/net\.http/i)
  })
  it('un 22023 se muestra sin etiqueta; un 42501 con el texto de permiso; sin respuesta, el texto por defecto', async () => {
    H.resp = { data: null, error: { code: '22023', message: 'Con «Otro», escribí el motivo (3 letras o más)' } }
    expect(await descartarSuelta('fe-1', 'otro', 'x')).toEqual({ ok: false, error: 'Con «Otro», escribí el motivo (3 letras o más)' })
    H.resp = { data: null, error: { code: '42501', message: 'x' } }
    const r = await getSueltas('local-b')
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toMatch(/permiso/)
    H.resp = { data: null, error: { code: 'XX000', message: 'interno' } }
    expect(await posponerSuelta('fe-1')).toEqual({ ok: false, error: 'No se pudo posponer.' })
  })
})
