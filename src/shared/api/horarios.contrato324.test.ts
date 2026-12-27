// Contrato con la 324 (estático: lee la migración y el cliente): cada rpc existe con esos argumentos; anon nada; lo que la pantalla
// sabe resolver (detalle) y los frenos tienen su palabra; la curva no nombra colones.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
vi.mock('./supabase', () => ({ supabase: {} }))
import { FRENO } from '../../modules/horarios/logica'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/324_horarios_semana.sql'), 'utf8')
const cliente = fs.readFileSync(path.join(raiz, 'src/shared/api/horarios.ts'), 'utf8')
const cuerpo = (fn: string) => { const i = sql.indexOf(`function public.${fn}(`); return sql.slice(i, sql.indexOf('end $$;', i)) }

describe('contrato 324 — horarios', () => {
  const llamadas = [...cliente.matchAll(/rpc<[^(]*>\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
  it('cada rpc del cliente existe con esos argumentos, y están las diez', () => {
    const enSql = [...sql.matchAll(/create function public\.(hor_\w+)\(([^)]*)\)/g)].map(x => ({ fn: x[1], args: x[2].split(',').map(a => a.trim().split(/\s+/)[0]) }))
    expect(llamadas.map(x => x.fn).sort()).toEqual(enSql.map(x => x.fn).sort())
    expect(enSql).toHaveLength(10)
    for (const { fn, args } of llamadas) expect(args, fn).toEqual(enSql.find(x => x.fn === fn)!.args)
  })
  it('toda función que escribe pasa por el portón (rol, local, candado)', () => {
    for (const fn of ['hor_semana_armar', 'hor_editar', 'hor_publicar', 'hor_preparar', 'hor_plantilla_guardar', 'hor_puesto_guardar', 'hor_empleado_puestos_guardar']) expect(cuerpo(fn), fn).toContain('perform public._hor_porton(p_local')
  })
  it('cada detalle de la base está en el cliente, y cada freno tiene palabras', () => {
    const detalles = [...new Set([...sql.matchAll(/detail = '(\w+)'/g)].map(x => x[1]))]
    for (const d of detalles) expect(cliente, d).toContain(`'${d}'`)
    const frenos = [...new Set([...cuerpo('hor_editar').matchAll(/v_por := '(\w+)'/g)].map(x => x[1]))]
    expect(frenos.sort()).toEqual(Object.keys(FRENO).sort())
  })
  it('no toca caja, propinas ni empleados', () => {
    expect(sql).not.toMatch(/(insert into|update|delete from|alter table) public\.(cash_|tip_|employees|profiles)/i)
  })
})
