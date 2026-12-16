// 271 · lo que la batería de staging no recorre: que scripts/sql/271_rollback.sql vuelva EXACTO a la 267, que las guardas
// md5 (sobre el cuerpo sin espacios, como en la base) coincidan con los archivos, y que la 271 sea solo lo que dice.
// Y del lado del cliente: la respuesta «repetido» de la base se lee con sus «descartadas» (invConteo.ts).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const leer = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8')
const M267 = leer('supabase/migrations/267_inv_conteo_parcial_fusiona.sql')
const M271 = leer('supabase/migrations/271_inv_conteo_reintento_descartadas.sql')
const RB = leer('scripts/sql/271_rollback.sql')
const CLIENTE = leer('src/shared/api/invConteo.ts')

function cuerpo(sql: string, nombre: string): string {
  const i = sql.indexOf(`create or replace function public.${nombre}(`)
  expect(i, `${nombre} no está`).toBeGreaterThanOrEqual(0)
  const a = sql.indexOf('$$', i) + 2
  return sql.slice(a, sql.indexOf('$$', a))
}
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')

describe('271 · guardas y vuelta atrás', () => {
  it('la guarda de la 271 pide la 267 tal cual (y es el md5 leído en prod el 16-dic)', () => {
    expect(md5(cuerpo(M267, '_inv_conteo_guardar'))).toBe('5b48d4aa19c46c76ed1151eac051c09c')
    expect(M271).toContain(`is distinct from '${md5(cuerpo(M267, '_inv_conteo_guardar'))}'`)
  })
  it('la guarda del rollback pide la 271 tal cual y el rollback vuelve EXACTO a la 267', () => {
    expect(RB).toContain(`is distinct from '${md5(cuerpo(M271, '_inv_conteo_guardar'))}'`)
    expect(cuerpo(RB, '_inv_conteo_guardar')).toBe(cuerpo(M267, '_inv_conteo_guardar'))
    expect(RB).toMatch(/alter table public\.inv_conteo_envios drop column if exists descartadas;\s*commit;/)
  })
  it('la 271 reemplaza UNA función, agrega UNA columna nullable y no toca Caja, datos ni pg_net', () => {
    expect(M271.match(/create or replace function/g)).toHaveLength(1)
    const sinComent = M271.replace(/--.*$/gm, '')
    expect(sinComent.match(/alter table[^;]*;/gi)).toEqual(['alter table public.inv_conteo_envios add column if not exists descartadas jsonb;'])
    expect(sinComent).not.toMatch(/cash_movements|pg_net|drop |grant |revoke /i)
    // la única escritura nueva: las descartadas del envío que se está guardando
    expect(sinComent.match(/update public\.inv_conteo_envios set descartadas[^;]*;/g)).toEqual(['update public.inv_conteo_envios set descartadas = v_descartadas where id = v_id;'])
    expect(M271).toMatch(/^begin;/m)
    expect(M271).toMatch(/^commit;/m)
  })
  it('fuera de los bloques «271», el cuerpo es el de la 267', () => {
    const g = cuerpo(M271, '_inv_conteo_guardar')
    const sin271 = g
      .replace(/,\n\s*'descartadas', coalesce\(v_previo\.descartadas, '\[\]'::jsonb\)\); {3}-- 271/g, ');')
      .replace(/ {2}-- 271: un reloj absurdo[^\n]*\n {2}begin\n {4}v_hora := case([\s\S]*?) end;\n {2}exception[\s\S]*?end if;\n/, (_m, c) => `  v_hora := case${c.replace(/\n {2}/g, '\n')} end;\n`)
      .replace(/ {2}-- 271: las que no pisaron[\s\S]*?end if;\n\n/, '')
    expect(sin271.replace(/\s+/g, ' ')).toBe(cuerpo(M267, '_inv_conteo_guardar').replace(/\s+/g, ' '))
  })
})

describe('271 · reintento y reloj absurdo', () => {
  const g = cuerpo(M271, '_inv_conteo_guardar')
  it('las DOS respuestas «repetido» devuelven las descartadas guardadas', () => {
    expect(g.match(/'repetido', true[\s\S]*?'descartadas', coalesce\(v_previo\.descartadas, '\[\]'::jsonb\)\)/g)).toHaveLength(2)
  })
  it('un reloj absurdo es «envío ilegible» (22023): overflow atrapado y tope de finitud y de un año', () => {
    expect(g).toContain('exception when datetime_field_overflow or interval_field_overflow then')
    expect(g).toContain("if v_hora is null or not isfinite(v_hora) or v_hora < now() - interval '366 days' then")
    expect(g.match(/raise exception 'envío ilegible \(id, empleado o fecha\)' using errcode = '22023';/g)).toHaveLength(3)
  })
  it('el cliente lee «descartadas» de toda respuesta ok, repetida o no (no hace falta cambiarlo)', () => {
    const f = CLIENTE.slice(CLIENTE.indexOf('async function enviarRpc'), CLIENTE.indexOf('// ── Contar con sesión'))
    expect(f).toMatch(/repetido: r\.repetido === true[\s\S]*descartadas: descartadas\(r\.descartadas\)/)
    expect(f).not.toMatch(/repetido[^\n]*\?[^\n]*descartadas/)
  })
})
