// Mig 224 (hallazgo 291): la app llama solo funciones y parámetros que la 224 define, lee solo claves que devuelve y solo
// columnas que tiene la bitácora. Lee los archivos del repo (sin base).
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/224_inv_producto_reasignar.sql'), 'utf8').replace(/--.*$/gm, '')
const api = fs.readFileSync(path.join(raiz, 'src/shared/api/invCompras.ts'), 'utf8')
const logica = fs.readFileSync(path.join(raiz, 'src/shared/fe/reasignar.ts'), 'utf8')
const pantalla = fs.readFileSync(path.join(raiz, 'src/modules/inventario/InvProductos.tsx'), 'utf8')

const firma = (fn: string) => {
  const i = sql.indexOf(`create function public.${fn}(`)
  return i < 0 ? '' : sql.slice(i, sql.indexOf(')\nreturns', i))
}
const cuerpo = (fn: string) => {
  const i = sql.indexOf(`create function public.${fn}(`)
  return sql.slice(i, sql.indexOf('$function$;', i))
}

describe('mig 224 — contrato app ↔ base', () => {
  it('cada rpc de reasignar y cada parámetro existen en la 224', () => {
    const llamadas = [...api.matchAll(/rpc\('(inv_producto_reasign\w+)', \{([^}]*)\}/g)]
    expect(llamadas.length).toBe(3)
    for (const [, fn, args] of llamadas) {
      expect(firma(fn), `falta ${fn}`).not.toBe('')
      for (const [, p] of args.matchAll(/(p_\w+):/g)) expect(firma(fn), `${fn} no tiene ${p}`).toContain(p)
    }
  })
  it('la vista y el resultado: la app lee solo claves que la base manda', () => {
    const r = cuerpo('inv_producto_reasignar')
    for (const [, k] of logica.slice(logica.indexOf('export function parsearVista'), logica.indexOf('\n}\n', logica.indexOf('export function parsearVista'))).matchAll(/\br\.([a-z_0-9]+)/g))
      expect(r, `inv_producto_reasignar no manda '${k}'`).toContain(`'${k}'`)
    for (const [, k] of pantalla.matchAll(/r\.data\.([a-z_0-9]+)/g)) expect(r, k).toContain(`'${k}'`)
  })
  it('el historial: cada columna leída existe en la bitácora', () => {
    const tabla = sql.slice(sql.indexOf('create table public.inv_producto_reasignacion ('), sql.indexOf(');', sql.indexOf('create table public.inv_producto_reasignacion (')))
    const sel = /from\('inv_producto_reasignacion'\)\s*\.select\('([^']+)'\)/.exec(api)
    expect(sel).not.toBeNull()
    // R06: orden estable (dos pasos en el mismo instante no se cambian de lugar entre lecturas)
    expect(api).toContain(".order('en', { ascending: false }).order('id')")
    for (const c of (sel as RegExpExecArray)[1].split(',').map(x => x.trim())) expect(tabla, c).toMatch(new RegExp(`\\n\\s+${c}\\s`))
  })
  it('no reemplaza ninguna función existente ni escribe Caja, Bandeja o FE (R13)', () => {
    expect(sql).not.toMatch(/create\s+or\s+replace/i)
    for (const t of ['cash_movements', 'documents', 'fe_comprobantes', 'fe_lineas', 'inv_foto_lineas', 'suppliers'])
      expect(sql, t).not.toMatch(new RegExp(`(insert\\s+into|update|delete\\s+from)\\s+public\\.${t}\\b`, 'i'))
  })
  it('inv_movimientos: solo cambia el estado (nunca insert ni delete directo; las compras nuevas las hace el sincronizador)', () => {
    expect(sql).not.toMatch(/insert\s+into\s+public\.inv_movimientos/i)
    expect(sql).not.toMatch(/delete\s+from\s+public\.inv_movimientos/i)
    const updates = [...sql.matchAll(/update public\.inv_movimientos \w+\s+set ([\s\S]*?)\n\s+where/g)]
    expect(updates.length).toBe(2)
    for (const m of updates)
      for (const col of m[1].split(',').map(x => x.trim().split(/\s*=/)[0]))
        expect(['estado', 'motivo_estado', 'estado_por', 'estado_en'], col).toContain(col)
  })
  it('323: los candados van en el orden del resolver (llave de regla → fila del artículo → inv-sync) y con su misma llave', () => {
    const m208 = fs.readFileSync(path.join(raiz, 'supabase/migrations/208_compras_f3_lineas_costos.sql'), 'utf8')
    expect(m208).toContain("hashtextextended('inv-regla:' || p_local || '|' || p_proveedor || '|' || v_llave, 208)")
    for (const fn of ['inv_producto_reasignar', 'inv_producto_reasignacion_deshacer']) {
      const c = cuerpo(fn)
      const regla = c.indexOf("'inv-regla:' || r.location_id || '|' || r.proveedor || '|' || r.llave")
      const fila = c.indexOf('for update')
      const sync = c.indexOf("hashtextextended('inv-sync:'")
      expect(regla, fn).toBeGreaterThan(0)
      expect(fila, fn).toBeGreaterThan(regla)
      expect(sync, fn).toBeGreaterThan(fila)
    }
  })
  it('owner y contador: las dos funciones lo exigen en la base', () => {
    expect(cuerpo('inv_producto_reasignar')).toContain("v_rol not in ('owner', 'contador')")
    expect(cuerpo('inv_producto_reasignacion_deshacer')).toContain("v_rol not in ('owner', 'contador')")
  })
})
