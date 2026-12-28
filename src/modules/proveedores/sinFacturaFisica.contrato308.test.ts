// Mig 308 — contrato app ↔ base: la RPC de la marca existe con esos parámetros, solo para authenticated (sin anon), la tabla
// que lee la ficha tiene esas columnas, los campos nuevos de Facturas sueltas salen de la base, y la 308 no escribe en Caja.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ llamadas: [] as { fn: string; args: Record<string, unknown> }[], resp: { data: null as unknown, error: null as unknown }, lanza: false, filtros: [] as [string, unknown][] }))
vi.mock('../../shared/api/supabase', () => ({
  supabase: {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => { H.llamadas.push({ fn, args }); return H.resp }),
    from: () => { const q = { select: () => q, eq: (c: string, v: unknown) => { H.filtros.push([c, v]); return q }, maybeSingle: async () => { if (H.lanza) throw new Error('se cortó'); return H.resp },
      then: (si: (r: unknown) => void, no: (e: unknown) => void) => (H.lanza ? no(new Error('se cortó')) : si(H.resp)) }; return q },
  },
}))
import { cambiarMarcaSinPapel, DIAS_OPCIONES, DIAS_POR_DEFECTO, leerMarcaSinPapel, leerMarcasSinPapel, TEXTO_NO_DISPONIBLE, TEXTO_NO_SE_GUARDO } from './sinFacturaFisica'
import { leerResumen, leerSuelta } from '../../shared/fe/sueltas'

const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/308_proveedor_sin_factura_fisica.sql'), 'utf8')
beforeEach(() => { H.lanza = false; H.filtros = []; H.llamadas = []; H.resp = { data: null, error: null } })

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
    for (const k of ['sin_papel', 'dias_aviso', 'sin_pago', 'viejas_sin_pago']) expect(sql, k).toContain(`'${k}'`)
    expect(leerSuelta({ id: 'x', caso: 'sin_foto', dias: 31, sin_papel: true, dias_aviso: 30 })).toMatchObject({ sin_papel: true, dias_aviso: 30 })
    expect(leerResumen({ total: 3, sin_pago: 2 }).sin_pago).toBe(2)
  })
  it('la 308 no escribe en Caja ni llama a pg_net', () => {
    const codigo = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')   // el encabezado dice lo que NO toca
    expect(codigo).not.toMatch(/(insert into|update|delete from)\s+public\.cash_movements/i)
    expect(codigo).not.toMatch(/pg_net|net\.http/i)
  })
  it('todas las marcas (Cruce de compras): con cualquier error o una fila que no se entiende, null; nunca «ninguna marcada»', async () => {
    const leer = (data: unknown, error: unknown = null) => { H.resp = { data, error }; return leerMarcasSinPapel() }
    expect(await leer([])).toEqual(new Map())
    expect(await leer([{ supplier_id: 'a', dias: 30 }, { supplier_id: 'b', dias: 45 }])).toEqual(new Map([['a', 30], ['b', 45]]))
    expect(await leer([{ supplier_id: 'a', dias: 30 }, { supplier_id: 'b', dias: 3 }])).toBeNull()
    expect(await leer([{ dias: 30 }])).toBeNull()
    expect(await leer(null)).toBeNull()
    expect(await leer(null, { code: 'PGRST205', message: 'no table' })).toBeNull()   // la base todavía sin la 308
    H.lanza = true
    expect(await leer([])).toBeNull()
  })
  it('una marca sacada no aparta: el Cruce pide solo la fila vigente y puesta (la sacada queda vigente con activo = false)', async () => {
    const filas = [{ supplier_id: 'puesta', dias: 30, vigente: true, activo: true }, { supplier_id: 'sacada', dias: 30, vigente: true, activo: false }, { supplier_id: 'vieja', dias: 30, vigente: false, activo: true }]
    H.resp = { get data() { return filas.filter(f => H.filtros.every(([c, v]) => f[c as 'activo'] === v)) }, error: null }
    expect([...(await leerMarcasSinPapel())!.keys()]).toEqual(['puesta'])
  })
  it('leer: sin fila es «sin marca»; un error o un dato raro NO es «sin marca»; sin la 308, no disponible', async () => {
    const leer = (data: unknown, error: unknown = null) => { H.resp = { data, error }; return leerMarcaSinPapel('p1') }
    const sin = { estado: 'ok', marca: { activo: false, dias: null, desde: null } }
    expect(await leer(null)).toEqual(sin)
    expect(await leer({ activo: false, dias: 30, desde: null })).toEqual(sin)
    expect(await leer({ activo: true, dias: 45, desde: null })).toEqual({ estado: 'ok', marca: { activo: true, dias: 45, desde: null } })
    expect(await leer(null, { code: '', message: 'TypeError: Failed to fetch' })).toEqual({ estado: 'error' })
    expect(await leer({ activo: true, dias: null, desde: null })).toEqual({ estado: 'error' })
    H.lanza = true
    expect(await leer(null), 'una excepción al leer').toEqual({ estado: 'error' })
    H.lanza = false
    for (const code of ['PGRST205', '42P01']) expect(await leer(null, { code, message: 'x' }), code).toEqual({ estado: 'no_disponible' })
  })
  it('guardar: sin la 308 o con un error técnico, el mensaje sale en español; los de la base, tal cual', async () => {
    const error = async (code: string, message: string) => {
      H.resp = { data: null, error: { code, message } }
      return cambiarMarcaSinPapel('p1', true, 30).then(() => 'guardó', (e: Error) => e.message)
    }
    expect(await error('PGRST202', 'Could not find the function public.proveedor_sin_factura_fisica_marcar in the schema cache')).toBe(TEXTO_NO_DISPONIBLE)
    expect(await error('42883', 'function does not exist')).toBe(TEXTO_NO_DISPONIBLE)
    expect(await error('', 'TypeError: Failed to fetch')).toBe(TEXTO_NO_SE_GUARDO)
    expect(await error('42501', 'permission denied for function x')).toBe(TEXTO_NO_SE_GUARDO)
    expect(await error('22023', 'PROVEEDOR_INACTIVO: ese proveedor está dado de baja o unido a otro')).toBe('ese proveedor está dado de baja o unido a otro')
  })
  it('al unir proveedores la marca pasa al que queda (disparador sobre fusionado_en); el rollback lo saca', () => {
    expect(sql).toMatch(/after update of fusionado_en on public\.suppliers\s+for each row when \(old\.fusionado_en is null and new\.fusionado_en is not null\)\s+execute function public\._sin_factura_fisica_union\(\)/)
    const vuelta = fs.readFileSync(path.resolve(__dirname, '../../../scripts/sql/308_rollback.sql'), 'utf8')
    expect(vuelta).toContain('drop trigger trg_sin_factura_fisica_union on public.suppliers;')
    expect(vuelta).toContain('drop function public._sin_factura_fisica_union();')
  })
})
