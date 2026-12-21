// Recetario → «Fichas» (PR 1, sin migración) ↔ 246 y 248. Frena que la app lea columnas que las tablas no tienen, que
// pida una columna de plata, que el manager le pida a la base la ficha de origen (la 248 se la niega: vería «nada» y
// lo confundiría con «entraron todas»), o que una respuesta con una clave de plata llegue a la pantalla.
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const H = vi.hoisted(() => ({ tablas: [] as string[], respuesta: {} as Record<string, unknown[]> }))
vi.mock('./supabase', () => {
  const builder = (t: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'order', 'is', 'eq']) b[m] = () => b
    b.range = () => Promise.resolve({ data: H.respuesta[t] ?? [], error: null })
    return b
  }
  return { supabase: { from: (t: string) => { H.tablas.push(t); return builder(t) } } }
})

import {
  COLS_CATEGORIAS, COLS_IMPORTACION, COLS_INSUMOS, COLS_LINEAS, COLS_RECETAS, COLS_VERSIONES, ROLES_ORIGEN, getFichas,
} from './recetarioFichas'
import { CLAVE_PLATA } from '../../modules/recetario/fichas/fichasLogica'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8').replace(/--[^\n]*/g, ' ')
const sql246 = leer('supabase/migrations/246_recetario_esquema.sql')
const sql248 = leer('supabase/migrations/248_recetario_importador.sql')
const tabla = (sql: string, t: string) => sql.split(`create table if not exists public.${t} (`)[1].split(');')[0]
const cols = (lista: string) => lista.split(',').map(c => c.trim()).map(c => (c.includes(':') ? c.split(':')[1] : c).split('->')[0])

describe('columnas que lee la app existen (246 y 248) y ninguna es de plata', () => {
  const casos: [string, string, string][] = [
    [sql246, 'inv_recetas', COLS_RECETAS], [sql246, 'inv_receta_categorias', COLS_CATEGORIAS],
    [sql246, 'inv_receta_versiones', COLS_VERSIONES], [sql246, 'inv_receta_lineas', COLS_LINEAS],
    [sql246, 'inv_receta_insumos', COLS_INSUMOS], [sql248, 'inv_receta_importacion', COLS_IMPORTACION],
  ]
  for (const [sql, t, lista] of casos) {
    it(t, () => {
      const def = tabla(sql, t)
      for (const c of cols(lista)) expect(def, `${t}.${c}`).toMatch(new RegExp(`^\\s*${c}\\s`, 'm'))
      expect(lista).not.toMatch(CLAVE_PLATA)
    })
  }
  it('las tablas del recetario no tienen columnas de plata (RC-1)', () => {
    for (const t of ['inv_recetas', 'inv_receta_versiones', 'inv_receta_lineas', 'inv_receta_insumos']) {
      const nombres = tabla(sql246, t).split('\n').map(l => l.trim().split(/\s+/)[0]).filter(Boolean)
      expect(nombres.filter(n => CLAVE_PLATA.test(n)), t).toEqual([])
    }
  })
})

describe('quién lee la ficha de origen', () => {
  it('la pantalla usa los mismos roles que la política de la 248', () => {
    expect(sql248).toContain("using ((select public._recetario_rol()) in (''owner'', ''contador''))")
    expect([...ROLES_ORIGEN]).toEqual(['owner', 'contador'])
  })
  it('la 246 deja al manager leer los borradores de la base (las líneas que ve)', () => {
    expect(sql246).toMatch(/= 'manager'\s+and \(location_id is null or/)
  })
})

describe('getFichas', () => {
  beforeEach(() => { H.tablas = []; H.respuesta = {} })

  it('owner y contador piden la ficha de origen; el manager no', async () => {
    for (const rol of ['owner', 'contador']) {
      H.tablas = []
      expect((await getFichas(rol)).ok).toBe(true)
      expect(H.tablas).toContain('inv_receta_importacion')
    }
    H.tablas = []
    const r = await getFichas('manager')
    expect(r.ok).toBe(true)
    expect(H.tablas).not.toContain('inv_receta_importacion')
    expect(H.tablas.sort()).toEqual(['inv_receta_categorias', 'inv_receta_insumos', 'inv_receta_lineas', 'inv_receta_versiones', 'inv_recetas'])
  })

  it('si la respuesta trae una clave de plata, no se muestra nada', async () => {
    H.respuesta = { inv_recetas: [{ id: 'r1', nombre: 'Plato ficticio', area: 'cocina', tipo: 'plato', activa: true, id_origen: null, categoria_id: null, costo: 1 }] }
    const r = await getFichas('owner')
    expect(r.ok).toBe(false)
  })

  it('arma las fichas con lo que volvió', async () => {
    H.respuesta = {
      inv_recetas: [{ id: 'r1', nombre: 'Plato ficticio', area: 'cocina', tipo: 'plato', activa: true, id_origen: 'drive-x', categoria_id: null }],
      inv_receta_importacion: [{ receta_id: 'r1', referida: false, estado: 'por_completar', resultado: 'creada', corrida_id: 1,
        actualizado_en: '2026-12-11T12:00:00Z', version_id: null, carpeta: 'incompletas', estado_fuente: 'Incompleta',
        lineas_origen: [{ orden: 0, texto: 'algo', valida: false }], dudas: [] }],
    }
    const r = await getFichas('owner')
    expect(r.ok && r.dato[0].afuera?.length).toBe(1)
  })
})
