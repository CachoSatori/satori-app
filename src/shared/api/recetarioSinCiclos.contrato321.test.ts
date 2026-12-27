// Mig 321 · contrato de «Salud» con la pantalla: cada motivo nuevo que manda la base tiene su texto (sin él diría «falta un dato»), y es el
// mismo que «Costos» ya sabe decir. Y que nadie vuelva a crear Salud o el árbol sin lo de la 321.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { faltaTexto } from '../../modules/recetario/costos/costosLogica'
import { saludCruda } from '../../modules/recetario/salud/saludFicticia.testutil'
import { parsearSalud } from '../../modules/recetario/salud/saludLogica'

const dir = path.resolve(__dirname, '../../../supabase/migrations')
const sql = fs.readFileSync(path.join(dir, '321_recetario_sin_ciclos.sql'), 'utf8')
const nuevos = [...(/in \('ciclo', ([^)]*?'sin_porciones')/.exec(sql)?.[0] ?? '').matchAll(/'(\w+)'/g)].map(m => m[1])

describe('321 — sin círculos', () => {
  it('cada motivo nuevo de Salud tiene texto en las dos pantallas', () => {
    expect(nuevos).toEqual(['ciclo', 'muchos_niveles', 'duda_del_jefe', 'linea_sin_cargar', 'nada_se_costea', 'sin_porciones'])
    const s = parsearSalud(saludCruda({ datos_que_faltan: { cuantos: nuevos.length, frena: 0.1, items: nuevos.map(tipo => ({ tipo, clave: 'r1', receta_id: 'r1', nombre: 'Ficha Ficticia', frena: 0.1 })) } }))
    const r = s!.grupos.find(g => g.clave === 'datos')!.renglones
    expect(r).toHaveLength(nuevos.length)
    for (const x of r) expect(x.detalle).not.toBe('falta un dato')
    for (const tipo of nuevos) expect(faltaTexto({ tipo, nombre: 'Ficha', ingrediente: null } as Parameters<typeof faltaTexto>[0])).not.toMatch(/^falta un dato/)
  })
  it('ninguna migración posterior vuelve a crear esas funciones sin lo de la 321', () => {
    const faltan = (f: string, t: string): string[] => Number(f.slice(0, 3)) <= 321 ? [] : [
      ...(/create\s+(?:or\s+replace\s+)?function\s+public\.inv_recetas_salud\s*\(/i.test(t) && !t.includes("'muchos_niveles'") ? [`${f}: Salud calla los círculos`] : []),
      ...(/create\s+(?:or\s+replace\s+)?function\s+public\._recetario_arbol_error\s*\(/i.test(t) && !t.includes('_recetario_arbol_mirar(') ? [`${f}: el árbol no mira las fechas`] : [])]
    expect(fs.readdirSync(dir).filter(f => f.endsWith('.sql')).flatMap(f => faltan(f, fs.readFileSync(path.join(dir, f), 'utf8')))).toEqual([])
    expect(faltan('330_x.sql', 'create or replace function public.inv_recetas_salud(p text)')).toHaveLength(1)
    expect(faltan('330_x.sql', 'create or replace function public._recetario_arbol_error(p uuid)')).toHaveLength(1)
  })
})
