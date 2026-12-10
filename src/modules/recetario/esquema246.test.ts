// Contrato entre la tabla de unidades de R1 (logica/unidades.ts) y su gemela SQL de la migración 246
// (`_recetario_unidad` y los checks de `inv_receta_lineas.unidad` e `inv_receta_versiones.rinde_unidad`).
// Si alguien cambia una de las dos (p. ej. la oz de receta a 29,57 ml), esta prueba cae (SPEC-recetario-interactivo §2.8).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ML_POR_OZ_RECETA, UNIDAD_RECETA } from './logica/unidades'

const SQL = readFileSync(join(__dirname, '../../../supabase/migrations/246_recetario_esquema.sql'), 'utf8')

function tablaSql(): Record<string, { base: string; mult: number } | { noCostea: true }> {
  const i = SQL.indexOf('create or replace function public._recetario_unidad(')
  const cuerpo = SQL.slice(i, SQL.indexOf('$$;', i))
  const filas: Record<string, { base: string; mult: number } | { noCostea: true }> = {}
  for (const m of cuerpo.matchAll(/\('([a-z_]+)', (?:'([a-z]+)'|null), (?:([0-9.]+)(?:::numeric)?|null)\)/g)) {
    filas[m[1]] = m[2] ? { base: m[2], mult: Number(m[3]) } : { noCostea: true }
  }
  return filas
}

function listaCheck(columna: string): string[] {
  const i = SQL.search(new RegExp(`\\n  ${columna}\\s+text\\s`))
  if (i < 0) throw new Error(`no encuentro la columna ${columna}`)
  const dentro = /in \(([^)]*)\)/.exec(SQL.slice(i, i + 400))
  if (!dentro) throw new Error(`no encuentro el check de ${columna}`)
  return [...dentro[1].matchAll(/'([a-z_]+)'/g)].map(x => x[1]).sort()
}

describe('migración 246 ↔ unidades de R1', () => {
  it('la tabla SQL es idéntica a UNIDAD_RECETA (unidad, base y multiplicador)', () => {
    expect(tablaSql()).toEqual(UNIDAD_RECETA)
  })

  it('la oz de RECETA vale 30 ml en los dos lados (D-G23-7), no la de compras', () => {
    expect(ML_POR_OZ_RECETA).toBe(30)
    expect(tablaSql().oz).toEqual({ base: 'ml', mult: 30 })
  })

  it('el check de la línea acepta exactamente las unidades de R1', () => {
    expect(listaCheck('unidad')).toEqual(Object.keys(UNIDAD_RECETA).sort())
  })

  it('el rinde solo acepta unidades que costean', () => {
    const costean = Object.entries(UNIDAD_RECETA).filter(([, f]) => !('noCostea' in f)).map(([u]) => u).sort()
    expect(listaCheck('rinde_unidad')).toEqual(costean)
  })

  it('ninguna columna de plata ni merma en las tablas del recetario', () => {
    const tablas = [...SQL.matchAll(/create table if not exists public\.(inv_receta\w*) \(([\s\S]*?)\n\);/g)]
    expect(tablas.map(t => t[1]).sort()).toEqual(
      ['inv_receta_categorias', 'inv_receta_insumo_cambios', 'inv_receta_insumos', 'inv_receta_lineas', 'inv_receta_local',
       'inv_receta_versiones', 'inv_recetas'].sort())
    for (const [, , cuerpo] of tablas) {
      const columnas = cuerpo.split('\n').map(l => /^\s{2}([a-z_]+)\s/.exec(l)?.[1]).filter(Boolean)
      expect(columnas.filter(c => /precio|costo|monto|crc|usd|importe|total|merma|margen/.test(c!))).toEqual([])
    }
  })
})
