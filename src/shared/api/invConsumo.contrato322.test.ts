// «Debió gastarse» · contrato con la 322 (estático: lee la migración y el cliente). Lo que hace la base se prueba en 322_pruebas.sql.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/322_recetario_debio_gastarse.sql'), 'utf8')
const codigo = sql.replace(/--.*$/gm, '')
const H = vi.hoisted(() => ({ llamadas: [] as [string, Record<string, unknown>][], res: {} as Record<string, unknown> }))
vi.mock('./supabase', () => ({ supabase: { rpc: async (fn: string, a: Record<string, unknown>) => { H.llamadas.push([fn, a]); return H.res[fn] ?? { data: { area: 'barra' }, error: null } } } }))
import { consumoProductoLeer } from './invConsumo'
beforeEach(() => { H.llamadas = []; H.res = {} })

describe('contrato 322', () => {
  it('el cliente llama a inv_consumo_producto con los argumentos de su firma', async () => {
    expect((await consumoProductoLeer('l', 'barra', null, '2026-11-09', 'p')).ok).toBe(true)
    const firma = /create function public\.inv_consumo_producto\(([^)]*)\)/.exec(sql)![1].split(',').map(a => a.trim().split(' ')[0])
    expect(H.llamadas).toEqual([['inv_consumo_producto', { p_local: 'l', p_area: 'barra', p_desde: null, p_hasta: '2026-11-09', p_producto: 'p' }]])
    expect(Object.keys(H.llamadas[0][1])).toEqual(firma)
  })
  it('si la base todavía no la tiene se lee el consumo de antes; un 42501 no se tapa', async () => {
    H.res.inv_consumo_producto = { data: null, error: { code: 'PGRST202', message: 'x' } }
    expect(await consumoProductoLeer('l', 'barra', null, null)).toMatchObject({ ok: true, data: { debio: null } })
    expect(H.llamadas.map(x => x[0])).toEqual(['inv_consumo_producto', 'inv_consumo_real'])
    H.llamadas = []; H.res.inv_consumo_producto = { data: null, error: { code: '42501', message: 'x' } }
    expect(await consumoProductoLeer('l', 'barra', null, null)).toMatchObject({ ok: false, code: '42501' })
    expect(H.llamadas).toHaveLength(1)
  })
  it('tres funciones nuevas y STABLE; no reemplaza, no crea tablas ni escribe nada', () => {
    expect([...codigo.matchAll(/create (or replace )?function public\.(\w+)/g)].map(m => [m[1], m[2]])).toEqual(['_inv_teorico_nucleo', 'inv_consumo_teorico', 'inv_consumo_producto'].map(f => [undefined, f]))
    expect(codigo.match(/language (sql|plpgsql) stable security definer set search_path = public, pg_temp/g)).toHaveLength(3)
    expect(codigo).not.toMatch(/insert into|update public|delete from|create table|alter table|create policy|cash_movements|net\./i)
  })
  it('anon no ejecuta ninguna, la interna nadie con sesión, y las dos miran rol, cuenta y local antes de leer', () => {
    expect(codigo).not.toMatch(/grant [^;]*\banon\b/)
    expect(sql).toContain('revoke all on function public._inv_teorico_nucleo(text, date, date) from public, anon, authenticated;')
    for (const f of ['inv_consumo_teorico(text, date, date)', 'inv_consumo_producto(text, text, date, date, uuid)']) expect(sql).toContain(`revoke all on function public.${f} from public, anon;`)
    for (const f of ['inv_consumo_teorico', 'inv_consumo_producto']) {
      const cuerpo = codigo.slice(codigo.indexOf(`create function public.${f}(`))
      const [a, b, c] = ["_fe_puede_local(p_local), false) then", 'perform public._inv_vinculos_rol(p_local);', 'public._inv_teorico_nucleo('].map(x => cuerpo.indexOf(x))
      expect(a).toBeGreaterThan(0); expect(b).toBeGreaterThan(a); expect(c).toBeGreaterThan(b)
    }
  })
  it('«se gastó» sale de inv_consumo_real y el costo de _inv_costos_a_fecha: no hay otra copia de esas cuentas', () => {
    expect(codigo).toContain('public.inv_consumo_real(p_local, p_area, p_desde, p_hasta)')
    expect(codigo).toContain('public._inv_costos_a_fecha(p_local, v_b,')
    expect(codigo).not.toMatch(/costo_manual|costo_crc/)
  })
})
