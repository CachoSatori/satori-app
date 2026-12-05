// Mig 231 (proveedor único) — lo que la app manda y lee: nombres de las RPC y sus parámetros (contra la migración), la
// lectura de la lista de emisores (lo raro se descarta, nada se inventa) y el texto de los errores 22023 sin la etiqueta.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ llamadas: [] as { fn: string; args: Record<string, unknown> }[], resp: { data: null as unknown, error: null as unknown } }))
vi.mock('./supabase', () => ({
  supabase: { rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => { H.llamadas.push({ fn, args }); return H.resp }) },
}))
import { altaProveedorDesdeFe, getEmisoresNoProveedor, getEmisoresSinDestino, leerEmisoresNoProveedor, leerEmisoresSinDestino, marcarNoEsProveedor, quitarNoEsProveedor } from './feCruce'

const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/231_proveedor_unico.sql'), 'utf8')

beforeEach(() => { H.llamadas = []; H.resp = { data: null, error: null } })

describe('231 · RPC', () => {
  it('cada llamada usa una función y parámetros que existen en la 231 y tienen grant a authenticated', async () => {
    await getEmisoresSinDestino(null)
    await altaProveedorDesdeFe('310100023104')
    await marcarNoEsProveedor('310100023107', 'Alquiler ficticio')
    await quitarNoEsProveedor('310100023107', 'Me equivoqué')
    await getEmisoresNoProveedor()
    for (const { fn, args } of H.llamadas) {
      const firma = new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`).exec(sql)
      expect(firma, fn).not.toBeNull()
      for (const k of Object.keys(args)) expect(firma![1]).toContain(k)
      expect(sql).toMatch(new RegExp(`grant execute on function[\\s\\S]*public\\.${fn}\\([\\s\\S]*?to authenticated;`))
    }
    expect(H.llamadas.map(l => l.fn)).toEqual(['fe_emisores_sin_destino', 'proveedor_alta_desde_fe', 'fe_emisor_no_es_proveedor', 'fe_emisor_destino_quitar', 'fe_emisores_no_proveedor'])
  })
  it('un 22023 de la base se muestra sin la etiqueta; un 42501 con el texto de permiso', async () => {
    H.resp = { data: null, error: { code: '22023', message: 'YA_VINCULADO: ese emisor ya tiene proveedor' } }
    expect(await altaProveedorDesdeFe('310100023104')).toEqual({ ok: false, error: 'ese emisor ya tiene proveedor' })
    H.resp = { data: null, error: { code: '42501', message: 'x' } }
    const r = await marcarNoEsProveedor('310100023104', 'nota')
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toMatch(/permiso/)
  })
})

describe('231 · lectura de la lista', () => {
  it('lee lo que manda la base y descarta lo que no tiene cédula; una sugerencia desconocida queda «ambiguo»', () => {
    const l = leerEmisoresSinDestino([
      { cedula: '310100023102', nombre: 'Distribuidora ficticia', razon_social: 'Razón social ficticia', n_fe: 3, ultima: '2026-12-01T10:00:00Z',
        sugerencia: 'mismo_nombre', sugerido_supplier_id: 's2' },
      { nombre: 'Sin cédula' },
      { cedula: '310100023103', sugerencia: 'otra_cosa', n_fe: 'x' },
    ])
    expect(l).toEqual([
      { cedula: '310100023102', nombre: 'Distribuidora ficticia', razon_social: 'Razón social ficticia', n_fe: 3, ultima: '2026-12-01T10:00:00Z',
        sugerencia: 'mismo_nombre', sugerido_supplier_id: 's2' },
      { cedula: '310100023103', nombre: null, razon_social: null, n_fe: 0, ultima: null, sugerencia: 'ambiguo', sugerido_supplier_id: null },
    ])
    expect(leerEmisoresSinDestino(null)).toEqual([])
  })
  it('las sugerencias que conoce la app son las que manda la base', () => {
    const m = /'sugerencia', case when m\.a_mano then '(\w+)' else case cardinality\(m\.ids\) when 0 then '(\w+)' when 1 then '(\w+)' else '(\w+)' end end/.exec(sql)
    expect(m?.slice(1)).toEqual(['a_mano', 'alta', 'mismo_nombre', 'ambiguo'])
  })
  it('marcados: lee lo que manda la base y descarta lo que no tiene cédula', () => {
    expect(leerEmisoresNoProveedor([{ cedula: '310100023107', nombre: 'Alquiler ficticio', nota: 'n', en: '2026-12-05T10:00:00Z' }, { nota: 'x' }]))
      .toEqual([{ cedula: '310100023107', nombre: 'Alquiler ficticio', nota: 'n', en: '2026-12-05T10:00:00Z' }])
  })
})
