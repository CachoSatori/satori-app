// «Costos» · contrato con la 309 (estático: lee la migración y el cliente). Lo que hace la base se prueba en 309_pruebas.sql.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const leer = (r: string) => fs.readFileSync(path.resolve(__dirname, '../../..', r), 'utf8')
const sql = leer('supabase/migrations/309_recetario_costo_por_plato.sql')
const H = vi.hoisted(() => ({ args: null as unknown, res: { data: null as unknown, error: null as unknown }, corta: false }))
vi.mock('./supabase', () => ({ supabase: { rpc: async (fn: string, a: unknown) => { H.args = [fn, a]; if (H.corta) throw new Error('red'); return H.res } } }))
import { leerCostos } from './recetarioCostos'
beforeEach(() => { H.corta = false; H.res = { data: { local: 'l', fecha: '2026-12-23', filas: [] }, error: null } })

describe('contrato 309', () => {
  it('el cliente llama a inv_receta_costos con sus tres argumentos', async () => {
    expect((await leerCostos('l', 'r')).ok).toBe(true)
    const firma = /create function public\.inv_receta_costos\(([^)]*)\)/.exec(sql)![1].split(',').map(a => a.trim().split(' ')[0])
    expect(H.args).toEqual(['inv_receta_costos', { p_local: 'l', p_fecha: null, p_receta: 'r' }])
    expect(Object.keys((H.args as [string, object])[1])).toEqual(firma)
  })
  it('crea solo tres funciones, de solo lectura; no reemplaza ninguna ni escribe', () => {
    const codigo = sql.replace(/--.*$/gm, '')
    expect([...codigo.matchAll(/create (or replace )?function public\.(\w+)/g)].map(m => [m[1], m[2]])).toEqual([[undefined, '_inv_costos_a_fecha'], [undefined, '_recetario_dudas'], [undefined, 'inv_receta_costos']])
    expect(codigo.match(/language (sql|plpgsql) stable security definer set search_path = public, pg_temp/g)).toHaveLength(3)
    expect(codigo).not.toMatch(/\b(insert into|update public|delete from|create table|alter table|cash_movements|net\.)/i)
  })
  it('ni anon ni public la ejecutan; la interna, nadie con sesión; mira el permiso antes de leer', () => {
    expect(sql).toMatch(/revoke all on function public\.inv_receta_costos\(text, date, uuid\) from public, anon;/)
    expect(sql).toMatch(/revoke all on function public\._inv_costos_a_fecha\(text, date, uuid\[\]\) from public, anon, authenticated;/)
    expect(sql).toMatch(/revoke all on function public\._recetario_dudas\(uuid\) from public, anon, authenticated;/)
    expect(sql.replace(/--.*$/gm, '')).not.toMatch(/grant [^;]*\banon\b/)
    const cuerpo = sql.slice(sql.indexOf('create function public.inv_receta_costos'))
    expect(cuerpo.indexOf('_inv_vinculos_rol(p_local)')).toBeLessThan(cuerpo.indexOf('from public.'))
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
