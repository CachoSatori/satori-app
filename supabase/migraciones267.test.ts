// 267 · lo que la batería de staging no recorre del rollback: que scripts/sql/267_rollback.sql vuelva EXACTO a la 256
// (_inv_conteo_guardar) y a la 254 (_inv_conteo_catalogo), y que las guardas md5 (sobre el cuerpo sin espacios, como
// en la base) coincidan con los cuerpos de los archivos.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const leer = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8')
const M254 = leer('supabase/migrations/254_inv_conteo_permisos_reconteo.sql')
const M256 = leer('supabase/migrations/256_inv_conteo_menores_254.sql')
const M267 = leer('supabase/migrations/267_inv_conteo_parcial_fusiona.sql')
const RB = leer('scripts/sql/267_rollback.sql')

/** Cuerpo ($$ … $$) de la función `nombre` en el texto. */
function cuerpo(sql: string, nombre: string): string {
  const i = sql.indexOf(`create or replace function public.${nombre}(`)
  expect(i, `${nombre} no está`).toBeGreaterThanOrEqual(0)
  const a = sql.indexOf('$$', i) + 2
  return sql.slice(a, sql.indexOf('$$', a))
}
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')

describe('267 · guardas y vuelta atrás', () => {
  it('la guarda de la 267 pide la 256 y la 254 tal cual', () => {
    expect(M267).toContain(md5(cuerpo(M256, '_inv_conteo_guardar')))
    expect(M267).toContain(md5(cuerpo(M254, '_inv_conteo_catalogo')))
  })
  it('la guarda del rollback pide la 267 tal cual', () => {
    expect(RB).toContain(md5(cuerpo(M267, '_inv_conteo_guardar')))
    expect(RB).toContain(md5(cuerpo(M267, '_inv_conteo_catalogo')))
  })
  it('el rollback vuelve EXACTO a la 256 y a la 254', () => {
    expect(cuerpo(RB, '_inv_conteo_guardar')).toBe(cuerpo(M256, '_inv_conteo_guardar'))
    expect(cuerpo(RB, '_inv_conteo_catalogo')).toBe(cuerpo(M254, '_inv_conteo_catalogo'))
  })
  it('la 267 solo reemplaza esas dos funciones, agrega UNA columna nullable y no toca Caja ni datos', () => {
    expect(M267.match(/create or replace function/g)).toHaveLength(2)
    const sinComent = M267.replace(/--.*$/gm, '')
    // A3: la única DDL es la columna contado_en (nullable, sin default ni backfill)
    expect(sinComent.match(/alter table[^;]*;/gi)).toEqual(['alter table public.inv_conteo_lineas add column if not exists contado_en timestamptz;'])
    expect(sinComent).not.toMatch(/cash_movements|pg_net|drop |update public\.inv_conteo_lineas set contado_en/i)
    expect(M267).toMatch(/^begin;/m)
    expect(M267).toMatch(/^commit;/m)
  })
  it('el rollback saca la columna de la 267 después de volver las funciones', () => {
    expect(RB).toMatch(/alter table public\.inv_conteo_lineas drop column if exists contado_en;\s*commit;/)
  })
})
