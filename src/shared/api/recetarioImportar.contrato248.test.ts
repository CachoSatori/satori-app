// Pantalla «Importar fichas» ↔ mig 248 (sin migración nueva). Frena que la app llame a la RPC con otro parámetro, lea
// campos del resumen que la base no devuelve (o deje de leer uno), o lea columnas que las tablas no tienen.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { contarDudas, parsearResumen } from './recetarioImportar'
import { FORMATO_LOTE } from '../../modules/recetario/importar/validarLote'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/248_recetario_importador.sql').replace(/--[^\n]*/g, ' ')
const api = leer('src/shared/api/recetarioImportar.ts')

describe('contrato con la 248', () => {
  it('RPC y parámetro', () => {
    expect(sql).toMatch(/function public\.recetario_importar_lote\(p_lote jsonb\)/)
    expect(api).toContain("sb.rpc('recetario_importar_lote', { p_lote: lote })")
  })
  it('el formato que valida el cliente es el que exige la base', () => {
    expect(sql).toContain(`p_lote->>'formato' is distinct from '${FORMATO_LOTE}'`)
  })
  it('las claves del resumen = las que arma la base', () => {
    const bloque = "'corrida', v_corrida" + sql.split("'corrida', v_corrida")[1].split('into v_resumen')[0]
    const claves = [...bloque.matchAll(/(?:^\s*|v_\w+,\s*)'([a-z_]+)',/gm)].map(m => m[1]).sort()
    expect(claves).toEqual(Object.keys(parsearResumen({})).sort())
  })
  it('solo el owner importa (la pantalla no decide el permiso) y anon no ejecuta', () => {
    expect(sql).toContain("coalesce(public._recetario_rol(), '') <> 'owner'")
    expect(sql).toContain("using errcode = '42501'")
    expect(sql).toContain('revoke all on function public.recetario_importar_lote(jsonb) from public, anon;')
  })
  it('columnas que lee la app existen', () => {
    const corr = sql.split('create table if not exists public.inv_receta_import_corridas (')[1].split(');')[0]
    for (const c of ['id', 'hecho_por', 'hecho_en', 'formato', 'huella_lote', 'resumen']) expect(corr).toMatch(new RegExp(`\\b${c}\\b`))
    expect(api).toContain(".select('id, hecho_por, hecho_en, formato, huella_lote, resumen')")
    const imp = sql.split('create table if not exists public.inv_receta_importacion (')[1].split(');')[0]
    for (const c of ['dudas', 'corrida_id']) expect(imp).toMatch(new RegExp(`\\b${c}\\b`))
    expect(api).toContain(".from('inv_receta_importacion').select('dudas').eq('corrida_id', corrida)")
  })
  it('los estados que la pantalla nombra existen en la base', () => {
    for (const e of ['creada', 'actualizada', 'sin_cambios', 'rechazada', 'error', 'conflicto_publicada_a_mano']) expect(sql).toContain(`'${e}'`)
  })
})

describe('parseo', () => {
  it('resumen con basura → ceros, sin romper', () => {
    expect(parsearResumen(null).fichas).toBe(0)
    expect(parsearResumen({ fichas: '3', resultados: { creada: 2, x: 'y' } }).resultados).toEqual({ creada: 2, x: 0 })
  })
  it('contarDudas por tipo', () => {
    expect(contarDudas([{ dudas: [{ tipo: 'ciclo' }, { tipo: 'ciclo' }, {}] }, { dudas: null }]))
      .toEqual({ fichas: 2, por_tipo: { ciclo: 2, otra: 1 } })
  })
})
