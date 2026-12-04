// Mig 222 (contenido por unidad, SPEC-contenido-por-unidad §5): contrato entre la base y la lógica pura de la pieza 1.
//  · `_inv_base_de_unidad` (SQL) = `baseDeUnidad` (contenidoArticulo.ts) = la tabla única de `conversiones.ts`.
//  · Las listas de la base (bases g/ml/ud, orígenes del contenido) = los tipos de contenidoArticulo.ts.
//  · `inv_contenido_pendientes` devuelve, por línea, todo lo que pide `LineaArticulo` (lo lee `proponerContenido`).
//  · `inv_costos` publica las 3 claves nuevas y divide SOLO en `_inv_costo_base` (spec §2.3).
// Lee el texto de la migración (no hay base en el gate): la batería SQL (scripts/sql/222_pruebas.py) prueba el resto.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { baseDeUnidad } from './contenidoArticulo'
import { ML_POR_GALON, ML_POR_L } from './conversiones'
import { UNIDADES } from './costos'

const RAIZ = path.resolve(__dirname, '../../..')
const MIG = fs.readFileSync(path.join(RAIZ, 'supabase/migrations/222_inv_contenido_por_unidad.sql'), 'utf8')
const ART = fs.readFileSync(path.resolve(__dirname, 'contenidoArticulo.ts'), 'utf8')

/** El cuerpo de una función de la migración (entre $function$). */
function cuerpo(nombre: string): string {
  const m = MIG.match(new RegExp(`create (?:or replace )?function public\\.${nombre}\\([\\s\\S]*?as \\$function\\$([\\s\\S]*?)\\$function\\$;`))
  if (!m) throw new Error(`no está ${nombre}`)
  return m[1]
}
/** Los literales de una lista «in ('a', 'b')» que sigue a un texto. */
function lista(despuesDe: string): string[] {
  const i = MIG.indexOf(despuesDe)
  if (i < 0) throw new Error(`no está «${despuesDe}»`)
  const m = MIG.slice(i).match(/in \(([^)]*)\)/)
  return (m?.[1].match(/'([^']+)'/g) ?? []).map(x => x.slice(1, -1))
}
/** Los literales de un tipo unión de contenidoArticulo.ts. */
function union(tipo: string): string[] {
  const m = ART.match(new RegExp(`export type ${tipo} = ([^\\n]+)`))
  return (m?.[1].match(/'([^']+)'/g) ?? []).map(x => x.slice(1, -1))
}

describe('mig 222 · contrato con la lógica pura', () => {
  it('la base fija de los artículos de medida: SQL = baseDeUnidad = conversiones.ts', () => {
    const f = cuerpo('_inv_base_de_unidad')
    const base = (u: string) => f.match(new RegExp(`case p_unidad[^\\n]*when '${u}' then '(\\w+)'`))?.[1]
    const cont = (u: string) => Number(f.match(new RegExp(`when '${u}' then (\\d+(?:\\.\\d+)?)::numeric`))?.[1])
    for (const u of UNIDADES) {
      const ts = baseDeUnidad(u)
      if (ts) expect({ u, base: base(u), contenido: cont(u) }).toEqual({ u, base: ts.base, contenido: ts.contenido })
      else expect(f.includes(`'${u}'`), `la unidad de conteo ${u} no tiene base fija en la SQL`).toBe(false)
    }
    expect([baseDeUnidad('litro')?.contenido, baseDeUnidad('galon')?.contenido]).toEqual([ML_POR_L, ML_POR_GALON])
  })

  it('las listas de la base son las de contenidoArticulo.ts (bases y orígenes)', () => {
    expect(lista('inv_productos_unidad_base_chk check (unidad_base is null or unidad_base').sort()).toEqual(union('BaseUso').sort())
    expect(lista('inv_productos_contenido_origen_chk\n    check (contenido_origen is null or contenido_origen').sort())
      .toEqual(union('OrigenContenido').sort())
  })

  it('las unidades de stock de la guarda son las de la app (costos.ts)', () => {
    expect(lista("p.unidad is null or p.unidad not").sort()).toEqual([...UNIDADES].sort())
  })

  it('inv_contenido_pendientes devuelve por línea todo lo que pide LineaArticulo', () => {
    const iface = ART.match(/export interface LineaArticulo \{([\s\S]*?)\n\}/)?.[1] ?? ''
    const campos = [...iface.matchAll(/^\s+(\w+)\??:/gm)].map(m => m[1])
    expect(campos.length).toBeGreaterThan(5)
    const pend = cuerpo('inv_contenido_pendientes')
    for (const c of campos) expect(pend.includes(`'${c}',`), `falta «${c}» en las líneas de inv_contenido_pendientes`).toBe(true)
  })

  it('inv_costos: las 3 claves nuevas, y la división solo en _inv_costo_base (spec §2.3)', () => {
    const c = cuerpo('inv_costos')
    for (const k of ['unidad_base', 'contenido_base', 'costo_base']) expect(c.includes(`'${k}'`)).toBe(true)
    expect(c).toContain('public._inv_costo_base(f.referencia, f.contenido_base)')
    expect(c.match(/\/\s*f\.contenido_base/)).toBeNull()
    // las líneas nuevas llevan la marca «-- 222» (la batería prueba que, sin ellas, el cuerpo es el de la 208)
    expect(c.split('\n').filter(l => l.includes('-- 222')).length).toBe(2)
  })

  it('D6-bis en la base: el manager completa un vacío con factura, nombre, sugerencia u «Otro…»; solo artículos activos', () => {
    const f = cuerpo('inv_producto_contenido')
    expect(f).toContain("if v_rol = 'manager' then")
    expect(f).toContain("p_origen not in ('factura', 'nombre', 'habitual', 'manual')")
    expect(f).toContain('if not v_p.activo then')
  })
})
