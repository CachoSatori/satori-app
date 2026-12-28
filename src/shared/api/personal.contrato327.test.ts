// Contrato con la 327 (estático: lee la migración y el cliente): cada rpc existe con esos argumentos; toda escritura pasa por el portón; lo que
// falta y los detalles tienen palabras; el encargado no recibe lo del dueño; no toca caja ni propinas; no trae valores de decreto.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
vi.mock('./supabase', () => ({ supabase: {} }))
import { FALTA, PUESTOS } from '../../modules/personal/logica'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/327_personal_ficha.sql'), 'utf8')
const cliente = fs.readFileSync(path.join(raiz, 'src/shared/api/personal.ts'), 'utf8')
const cuerpo = (fn: string) => { const i = sql.indexOf(`function public.${fn}(`); return sql.slice(i, sql.indexOf('$$;', i)) }

describe('contrato 327 — personal', () => {
  const enSql = [...sql.matchAll(/create function public\.(per_\w+)\(([^)]*)\)/g)].map(x => ({ fn: x[1], args: x[2].split(',').map(a => a.trim().split(/\s+/)[0]) }))
  it('cada rpc del cliente existe con esos argumentos, y están las catorce', () => {
    const llamadas = [...cliente.matchAll(/rpc<[^(]*>\('(\w+)',\s*\{([^}]*)\}/g)].map(x => ({ fn: x[1], args: [...x[2].matchAll(/(p_\w+)\s*:/g)].map(y => y[1]) }))
    expect(enSql).toHaveLength(14)
    expect(llamadas.map(x => x.fn).sort()).toEqual(enSql.map(x => x.fn).sort())
    for (const { fn, args } of llamadas) expect(args, fn).toEqual(enSql.find(x => x.fn === fn)!.args)
  })
  it('toda función que escribe pasa por el portón; lo del dueño lo pide así', () => {
    const lecturas = ['per_lista', 'per_ficha', 'per_minimos'], abiertas = ['per_alta', 'per_datos_guardar', 'per_volver']
    for (const { fn } of enSql.filter(x => !lecturas.includes(x.fn))) {
      expect(cuerpo(fn), fn).toMatch(abiertas.includes(fn) ? /public\._per_porton\(p_local, (null|p_ficha), false\)/ : /public\._per_porton\(p_local, (null|p_ficha), true\)/)
    }
  })
  it('cada cosa que puede faltar y cada detalle tienen palabras', () => {
    const faltan = [...cuerpo('_per_faltan').matchAll(/\(\d+, '(\w+)'/g)].map(x => x[1])
    expect([...faltan, 'ficha'].sort()).toEqual(Object.keys(FALTA).sort())
    for (const d of new Set([...sql.matchAll(/detail = '(\w+)'/g)].map(x => x[1]))) expect(cliente, d).toContain(`'${d}'`)
  })
  it('los puestos de la pantalla son los que acepta la base', () => {
    for (const fn of ['per_alta', 'per_minimo_guardar']) expect(cuerpo(fn)).toContain(`(${PUESTOS.map(p => `'${p}'`).join(', ')})`)
  })
  it('no toca caja, propinas ni perfiles, no siembra mínimos y a employees no le agrega nada', () => {
    expect(sql).not.toMatch(/(insert into|update|delete from|alter table) public\.(cash_|tip_|profiles)/i)
    expect(sql).not.toMatch(/alter table public\.employees/i)
    expect(sql).not.toMatch(/create or replace function/i)
    expect([...sql.matchAll(/insert into public\.(\w+)/g)].filter(x => x[1] === 'salarios_minimos')).toHaveLength(1)   // la de per_minimo_guardar
  })
  it('el cliente no guarda la ficha en el aparato', () => { expect(cliente).not.toMatch(/localStorage|idb|sessionStorage/i) })
})
