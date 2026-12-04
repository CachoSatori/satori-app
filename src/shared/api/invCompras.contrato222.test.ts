// Mig 222 (contenido por unidad), pieza 4: la app llama solo funciones y parámetros que la 222 define y lee solo claves que
// devuelve. Lee los archivos del repo (sin base); la batería SQL de la 222 prueba el resto (permisos, D6-bis, bitácora).
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/222_inv_contenido_por_unidad.sql'), 'utf8').replace(/--.*$/gm, '')
const api = fs.readFileSync(path.join(raiz, 'src/shared/api/invCompras.ts'), 'utf8')
const logica = fs.readFileSync(path.join(raiz, 'src/shared/fe/completarContenido.ts'), 'utf8')
const costosTs = fs.readFileSync(path.join(raiz, 'src/shared/fe/costos.ts'), 'utf8')

const desde = (fn: string) => {
  const m = new RegExp(`create (?:or replace )?function public\\.${fn}\\(`).exec(sql)
  expect(m, `falta ${fn}`).not.toBeNull()
  return (m as RegExpExecArray).index
}
const firma = (fn: string) => { const i = desde(fn); return sql.slice(i, sql.indexOf('\nreturns', i)) }
const cuerpo = (fn: string) => { const i = desde(fn); return sql.slice(i, sql.indexOf('$function$;', sql.indexOf('as $function$', i))) }
const funcion = (src: string, nombre: string) => src.slice(src.indexOf(`export function ${nombre}(`), src.indexOf('\n}\n', src.indexOf(`export function ${nombre}(`)))

describe('mig 222 — contrato app ↔ base (pieza 4)', () => {
  it('cada rpc de contenido y cada parámetro existen en la 222', () => {
    const llamadas = [...api.matchAll(/rpc\('(inv_contenido_pendientes|inv_producto_contenido)', \{([^}]*)\}/g)]
    expect(llamadas.map(m => m[1]).sort()).toEqual(['inv_contenido_pendientes', 'inv_producto_contenido'])
    for (const [, fn, args] of llamadas) {
      const ps = [...args.matchAll(/(p_\w+):/g)].map(m => m[1])
      expect(ps.length, fn).toBeGreaterThan(0)
      for (const p of ps) expect(firma(fn), `${fn} no tiene ${p}`).toContain(p)
    }
  })
  it('inv_contenido_pendientes: la app lee solo claves que la base manda (respuesta, artículo y línea)', () => {
    const b = cuerpo('inv_contenido_pendientes')
    const p = funcion(logica, 'parsearPendientes')
    for (const pref of ['r', 'p', 'l']) {
      const claves = [...new Set([...p.matchAll(new RegExp(`\\b${pref}\\.([a-z_0-9]+)`, 'g'))].map(m => m[1]))]
      expect(claves.length, pref).toBeGreaterThan(1)
      for (const k of claves) expect(b, `inv_contenido_pendientes no manda '${k}' (${pref}.)`).toContain(`'${k}'`)
    }
  })
  it('inv_costos (222): unidad_base y contenido_base que lee parsearCostos están entre las 3 claves nuevas', () => {
    const b = cuerpo('inv_costos')
    for (const k of ['unidad_base', 'contenido_base']) {
      expect(funcion(costosTs, 'parsearCostos'), k).toContain(`p.${k}`)
      expect(b, k).toContain(`'${k}', f.${k}`)
    }
  })
  it('lo que guarda la pantalla son valores que la base acepta (bases y orígenes; el manager no manda «no_aplica» a mano)', () => {
    const origenes = (sql.match(/contenido_origen in \(([^)]*)\)/)?.[1].match(/'([^']+)'/g) ?? []).map(x => x.slice(1, -1))
    for (const o of [...logica.matchAll(/origen: '([a-z_]+)'/g)].map(m => m[1])) expect(origenes, o).toContain(o)
    expect(origenes).not.toContain('')
    // D6-bis vive en la base: la función exige rol y local (la pantalla solo esconde)
    const f = cuerpo('inv_producto_contenido')
    expect(f).toContain("if v_rol = 'manager' then")
    expect(f).toContain('_fe_puede_local(v_p.location_id)')
    expect(f).toContain('if not v_p.activo then')
  })
})
