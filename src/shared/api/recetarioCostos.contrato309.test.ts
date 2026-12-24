// «Costos» · contrato con la 309 (estático: lee la migración y el cliente). Lo que hace la base se prueba en 309_pruebas.sql.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const leer = (r: string) => fs.readFileSync(path.resolve(__dirname, '../../..', r), 'utf8')
const sql = leer('supabase/migrations/309_recetario_costo_por_plato.sql')
const H = vi.hoisted(() => ({ args: null as unknown, res: { data: null as unknown, error: null as unknown }, corta: false }))
vi.mock('./supabase', () => ({ supabase: { rpc: async (fn: string, a: unknown) => { H.args = [fn, a]; if (H.corta) throw new Error('red'); return H.res } } }))
import { cerrarDuda, leerCostos, reabrirDuda } from './recetarioCostos'
beforeEach(() => { H.corta = false; H.res = { data: { local: 'l', fecha: '2026-12-23', filas: [] }, error: null } })

describe('contrato 309', () => {
  it('el cliente llama a inv_receta_costos con sus tres argumentos', async () => {
    expect((await leerCostos('l', 'r')).ok).toBe(true)
    const firma = /create function public\.inv_receta_costos\(([^)]*)\)/.exec(sql)![1].split(',').map(a => a.trim().split(' ')[0])
    expect(H.args).toEqual(['inv_receta_costos', { p_local: 'l', p_fecha: null, p_receta: 'r' }])
    expect(Object.keys((H.args as [string, object])[1])).toEqual(firma)
  })
  it('cerrar y reabrir mandan los argumentos de su firma', async () => {
    H.res = { data: { resultado: 'cerrada', respuesta: 'no_lleva' }, error: null }
    expect((await cerrarDuda('l', 'r', 'k', 'no_lleva')).ok).toBe(true)
    expect(H.args).toEqual(['inv_receta_duda_cerrar', { p_local: 'l', p_receta: 'r', p_clave: 'k', p_respuesta: 'no_lleva' }])
    const firma = (fn: string) => new RegExp(`create function public\\.${fn}\\(([^)]*)\\)`).exec(sql)![1].split(',').map(a => a.trim().split(' ')[0])
    expect(Object.keys((H.args as [string, object])[1])).toEqual(firma('inv_receta_duda_cerrar'))
    H.res = { data: { resultado: 'reabierta' }, error: null }
    expect(await reabrirDuda('l', 'c')).toEqual({ ok: true, dato: true })
    expect(Object.keys((H.args as [string, object])[1])).toEqual(firma('inv_receta_duda_reabrir'))
  })
  it('al escribir, sin señal o con una respuesta rara no se dice «no cambió nada»; un 42501 trae el texto de la base', async () => {
    H.corta = true
    expect(await cerrarDuda('l', 'r', 'k', 'no_lleva')).toMatchObject({ ok: false, red: true, error: expect.stringContaining('no se sabe si quedó') })
    H.corta = false; H.res = { data: 'x', error: null }
    expect(await reabrirDuda('l', 'c')).toMatchObject({ ok: false, red: true })
    H.res = { data: null, error: { code: '42501', message: 'Las dudas de una ficha las cierran el dueño y el contador' } }
    expect(await cerrarDuda('l', 'r', 'k', 'no_lleva')).toEqual({ ok: false, error: 'Las dudas de una ficha las cierran el dueño y el contador.', red: false })
  })
  it('no reemplaza ninguna función; las tres que leen son «stable» y las dos que escriben, solo en su tabla', () => {
    const codigo = sql.replace(/--.*$/gm, '')
    expect([...codigo.matchAll(/create (or replace )?function public\.(\w+)/g)].map(m => [m[1], m[2]])).toEqual(['_inv_costos_a_fecha', '_recetario_duda_cierre_candado', '_recetario_dudas', 'inv_receta_duda_cerrar', 'inv_receta_duda_reabrir', 'inv_receta_costos'].map(f => [undefined, f]))
    expect(codigo.match(/language (sql|plpgsql) stable security definer set search_path = public, pg_temp/g)).toHaveLength(3)
    expect(codigo.match(/language plpgsql volatile security definer set search_path = public, pg_temp/g)).toHaveLength(2)
    expect([...codigo.matchAll(/\b(?:insert into|update|delete from|create table|alter table)\s+public\.(\w+)/g)].map(m => m[1]).filter(t => t !== 'inv_receta_duda_cierres')).toEqual([])
    expect(codigo).not.toMatch(/cash_movements|net\./i)
  })
  it('ni anon ni public las ejecutan; las internas, nadie con sesión; miran el permiso antes de leer; la tabla, sin grants', () => {
    for (const f of ['inv_receta_costos(text, date, uuid)', 'inv_receta_duda_cerrar(text, uuid, text, text)', 'inv_receta_duda_reabrir(text, uuid)']) expect(sql).toContain(`revoke all on function public.${f} from public, anon;`)
    for (const f of ['_inv_costos_a_fecha(text, date, uuid[])', '_recetario_dudas(text, uuid[])', '_recetario_duda_cierre_candado()']) expect(sql).toContain(`revoke all on function public.${f} from public, anon, authenticated;`)
    expect(sql).toContain('alter table public.inv_receta_duda_cierres enable row level security;')
    expect(sql).toContain('revoke all on table public.inv_receta_duda_cierres from public, anon, authenticated;')
    expect(sql.replace(/--.*$/gm, '')).not.toMatch(/grant [^;]*\banon\b|create policy/)
    for (const f of ['inv_receta_costos', 'inv_receta_duda_cerrar', 'inv_receta_duda_reabrir']) {
      const cuerpo = sql.slice(sql.indexOf(`create function public.${f}(`))
      expect(cuerpo.indexOf('_inv_vinculos_rol(p_local)'), f).toBeLessThan(cuerpo.search(/(from|into|update) public\./))
    }
  })
  it('un 42501 muestra el texto de la base; sin señal o una respuesta rara no se leen como «no hay platos»', async () => {
    H.res = { data: null, error: { code: '42501', message: 'Solo el dueño, el contador y el manager de ese local ven el costo de los platos' } }
    expect(await leerCostos('l')).toEqual({ ok: false, error: 'Solo el dueño, el contador y el manager de ese local ven el costo de los platos.', red: false })
    H.res = { data: { hola: 1 }, error: null }
    expect((await leerCostos('l')).ok).toBe(false)
    H.corta = true
    expect(await leerCostos('l')).toMatchObject({ ok: false, red: true })
  })
})
