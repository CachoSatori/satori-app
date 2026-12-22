// Mig 308 — contrato app ↔ base: la RPC de la marca existe con esos parámetros, solo para authenticated (sin anon), la tabla
// que lee la ficha tiene esas columnas, los campos nuevos de Facturas sueltas salen de la base, y la 308 no escribe en Caja.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ llamadas: [] as { fn: string; args: Record<string, unknown> }[], resp: { data: null as unknown, error: null as unknown } }))
vi.mock('../../shared/api/supabase', () => ({
  supabase: { rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => { H.llamadas.push({ fn, args }); return H.resp }) },
}))
import { cambiarMarcaSinPapel, DIAS_OPCIONES, DIAS_POR_DEFECTO } from './sinFacturaFisica'
import { leerResumen, leerSuelta } from '../../shared/fe/sueltas'

const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/308_proveedor_sin_factura_fisica.sql'), 'utf8')
beforeEach(() => { H.llamadas = []; H.resp = { data: null, error: null } })

describe('308 · contrato', () => {
  it('la RPC y sus parámetros son los de la 308, con grant a authenticated y revoke a anon', async () => {
    H.resp = { data: { resultado: 'marcado', activo: true, dias: 30, desde: '2026-12-22T15:00:00Z' }, error: null }
    expect(await cambiarMarcaSinPapel('p1', true, 30)).toEqual({ activo: true, dias: 30, desde: '2026-12-22T15:00:00Z' })
    const { fn, args } = H.llamadas[0]
    expect(fn).toBe('proveedor_sin_factura_fisica_marcar')
    const firma = /create function public\.proveedor_sin_factura_fisica_marcar\(([^)]*)\)/.exec(sql)
    expect(firma).not.toBeNull()
    for (const k of Object.keys(args)) expect(firma![1], k).toContain(k)
    expect(sql).toMatch(/revoke all on function public\.proveedor_sin_factura_fisica_marcar\(uuid, boolean, integer, text\) from public, anon, authenticated;/)
    expect(sql).toMatch(/grant execute on function public\.proveedor_sin_factura_fisica_marcar\(uuid, boolean, integer, text\) to authenticated;/)
  })
  it('los días del selector y el de por defecto entran en el check de la tabla (7 a 90; 30)', () => {
    expect(sql).toContain('dias           integer not null default 30 check (dias between 7 and 90)')
    expect(DIAS_POR_DEFECTO).toBe(30)
    for (const d of DIAS_OPCIONES) expect(d >= 7 && d <= 90, String(d)).toBe(true)
  })
  it('la ficha lee columnas que existen', () => {
    for (const c of ['supplier_id', 'activo', 'dias', 'desde', 'vigente']) expect(sql, c).toMatch(new RegExp(`\\n  ${c}\\s`))
  })
  it('los campos nuevos que lee Facturas sueltas salen de la base', () => {
    for (const k of ['sin_papel', 'dias_aviso', 'sin_pago']) expect(sql, k).toContain(`'${k}'`)
    expect(leerSuelta({ id: 'x', caso: 'sin_foto', dias: 31, sin_papel: true, dias_aviso: 30 })).toMatchObject({ sin_papel: true, dias_aviso: 30 })
    expect(leerResumen({ total: 3, sin_pago: 2 }).sin_pago).toBe(2)
  })
  it('la 308 no escribe en Caja ni llama a pg_net', () => {
    const codigo = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')   // el encabezado dice lo que NO toca
    expect(codigo).not.toMatch(/(insert into|update|delete from)\s+public\.cash_movements/i)
    expect(codigo).not.toMatch(/pg_net|net\.http/i)
  })
})
