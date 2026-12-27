// Mig 312 · contrato de los combos con el costo por plato (309). La 312 le agrega dos reglas a `inv_receta_costos`: un plato que va
// adentro de otro cuenta solo si rinde en «porcion» y si no está dado de baja. Si la 312 se aplica sin la 309, avisa y sigue (frenar
// trabaría Branching). Lo que cierra ese hueco es esta prueba: cualquier migración posterior que vuelva a crear esa función tiene que
// traer las dos reglas, y entonces el Gate de ESE PR cae hasta que las tenga.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = path.resolve(__dirname, '../../../supabase/migrations')
const CREA = /create\s+(?:or\s+replace\s+)?function\s+public\.inv_receta_costos\s*\(/i
/** null = está bien. */
export function faltaEnCostos(archivo: string, sql: string): string | null {
  if (Number(archivo.slice(0, 3)) <= 312 || !CREA.test(sql)) return null
  const cuerpo = sql.slice(sql.search(CREA))
  if (!cuerpo.includes('_recetario_plato_de_baja(')) return 'no mira si el plato que va adentro está dado de baja'
  if (!/s\.tipo\s*=\s*'plato'\s+and\s+s\.rinde_unidad\s*<>\s*'porcion'/.test(cuerpo)) return 'cuenta como porciones un plato que rinde en otra unidad'
  return null
}

describe('312 — combos y costo por plato', () => {
  it('ninguna migración posterior a la 312 vuelve a crear inv_receta_costos sin las reglas de los combos', () => {
    const mal = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).map(f => [f, faltaEnCostos(f, fs.readFileSync(path.join(dir, f), 'utf8'))]).filter(x => x[1])
    expect(mal).toEqual([])
  })
  it('la guarda muerde', () => {
    const crea = 'create function public.inv_receta_costos(p_local text) returns jsonb as $$ '
    expect(faltaEnCostos('313_x.sql', crea)).toMatch(/dado de baja/)
    expect(faltaEnCostos('313_x.sql', `${crea} public._recetario_plato_de_baja(s.id, p_local, v_f)`)).toMatch(/otra unidad/)
    expect(faltaEnCostos('313_x.sql', `${crea} public._recetario_plato_de_baja(s.id, p_local, v_f) (s.tipo = 'plato' and s.rinde_unidad <> 'porcion')`)).toBeNull()
    expect(faltaEnCostos('309_x.sql', crea)).toBeNull()
  })
})
