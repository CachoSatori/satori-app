// 285 · lo que la batería de staging no recorre: la 285 es la 267 + SOLO las dos claves del contenido, las guardas md5
// (sobre el cuerpo sin espacios, como en la base) coinciden con los archivos y el rollback vuelve EXACTO a la 267.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const leer = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8')
const M267 = leer('supabase/migrations/267_inv_conteo_parcial_fusiona.sql')
const M285 = leer('supabase/migrations/285_inv_conteo_catalogo_contenido.sql')
const RB = leer('scripts/sql/285_rollback.sql')

function cuerpo(sql: string, nombre: string): string {
  const i = sql.indexOf(`create or replace function public.${nombre}(`)
  expect(i, `${nombre} no está`).toBeGreaterThanOrEqual(0)
  const a = sql.indexOf('$$', i) + 2
  return sql.slice(a, sql.indexOf('$$', a))
}
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')
const CLAVES = `,\n                                                    -- 285: el contenido del paquete, para «ud · 5 kg» y «¿contaste en gramos?»\n                                                    'unidad_base', p.unidad_base, 'contenido_base', p.contenido_base)`

describe('285 · catálogo del conteo con el contenido del paquete', () => {
  it('la guarda pide la 267 tal cual (417866…, el md5 leído en prod y staging el 19-dic)', () => {
    expect(md5(cuerpo(M267, '_inv_conteo_catalogo'))).toBe('417866196c2e0d91741f0a1e8bac9b97')
    expect(M285).toContain("is distinct from '417866196c2e0d91741f0a1e8bac9b97'")
  })
  it('el cuerpo es el de la 267 + SOLO las dos claves (nada de stock, costo, proveedor ni precio)', () => {
    const c = cuerpo(M285, '_inv_conteo_catalogo')
    expect(c.replace(CLAVES, ')')).toBe(cuerpo(M267, '_inv_conteo_catalogo'))
    expect(c).not.toMatch(/'(stock|costo\w*|proveedor\w*|precio\w*|banda\w*)'/)
  })
  it('solo reemplaza esa función: sin DDL de tablas, permisos, datos, Caja ni pg_net', () => {
    const s = M285.replace(/--.*$/gm, '')
    expect(s.match(/create or replace function/g)).toHaveLength(1)
    expect(s).not.toMatch(/alter table|create table|grant |revoke |insert |update |delete |drop |cash_movements|pg_net/i)
    expect(M285).toMatch(/^begin;/m)
    expect(M285).toMatch(/^commit;/m)
  })
  it('el rollback vuelve EXACTO a la 267 y su guarda pide la 285', () => {
    expect(cuerpo(RB, '_inv_conteo_catalogo')).toBe(cuerpo(M267, '_inv_conteo_catalogo'))
    expect(RB).toContain(md5(cuerpo(M285, '_inv_conteo_catalogo')))
  })
})
