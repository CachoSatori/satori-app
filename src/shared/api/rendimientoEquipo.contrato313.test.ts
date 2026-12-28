// Contrato de la 313: agrega SOLO tres datos a `pos_mi_competencia`, y su vuelta atrás es la función de la 261 letra por letra.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const leer = (f: string) => readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8')
const fn = (sql: string) => {
  const i = sql.search(/create (or replace )?function public\.pos_mi_competencia\(/)
  const desde = sql.indexOf('as $$', i) + 5
  return sql.slice(desde, sql.indexOf('$$;', desde))
}
const claves = (cuerpo: string) => new Set([...cuerpo.matchAll(/^\s*(?:.*jsonb_build_object\()?'([a-z_]+)',/gm)].map(m => m[1]))
const md5 = (t: string) => createHash('md5').update(t).digest('hex')

const V261 = fn(leer('supabase/migrations/261_mi_rendimiento_sin_total.sql'))
const M313 = leer('supabase/migrations/313_competencia_lider_califica.sql')
const ATRAS = leer('scripts/sql/313_rollback.sql')

describe('313 · pos_mi_competencia', () => {
  it('la guarda espera la 261, y la vuelta atrás espera la 313 y repone la 261', () => {
    expect(M313).toContain(`is distinct from '${md5(V261)}'`)
    expect(ATRAS).toContain(`is distinct from '${md5(fn(M313))}'`)
    expect(fn(ATRAS)).toBe(V261)
  })
  it('los datos nuevos son esos tres y ninguno más', () => {
    const antes = claves(V261)
    expect([...claves(fn(M313))].filter(k => !antes.has(k)).sort()).toEqual(['ganador_nombre', 'lider_califica', 'resultado'])
  })
  it('sin mínimos no agrega nada; no cambia permisos ni tablas', () => {
    expect(fn(M313)).toContain("if (v_min_pts is not null or v_min_uds is not null) and (v_out->>'participa')::boolean then")
    expect(M313).not.toMatch(/^\s*(grant|revoke|alter|drop|insert|update|delete)\b/im)
  })
})
