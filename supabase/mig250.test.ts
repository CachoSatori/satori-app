// Mig 250 · hora por plato. Contrato estático (corre en el Gate, sin base): la ingesta nueva es la 082 letra por letra
// salvo el INSERT de líneas; la huella que exige la guarda sale del archivo de la 082; el rollback devuelve la 082 tal
// cual; las columnas nuevas son nulas y sin default; no toca cash_movements (I5) ni usa pg_net.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = resolve(__dirname, '..')
const leer = (r: string) => readFileSync(resolve(raiz, r), 'utf8')
const M082 = leer('supabase/migrations/082_pos_ndf_ingesta_transaccional.sql')
const M250 = leer('supabase/migrations/250_pos_lineas_hora_por_plato.sql')
const R250 = leer('scripts/sql/250_rollback.sql')

const FIRMA = 'create or replace function public.pos_ndf_ingestar('
function funcion(sql: string): string {
  const i = sql.indexOf(FIRMA)
  expect(i, 'pos_ndf_ingestar en el archivo').toBeGreaterThanOrEqual(0)
  const a = sql.indexOf('as $$', i)
  return sql.slice(i, sql.indexOf('$$;', a + 5) + 3)
}
const cuerpo = (f: string) => f.slice(f.indexOf('as $$') + 5, f.lastIndexOf('$$;'))
const huella = (f: string) => createHash('md5').update(cuerpo(f).replace(/\s/g, '')).digest('hex')

/** El INSERT de líneas (con su comentario 250) de cada versión. */
const insert250 = (f: string) => f.slice(f.indexOf('  -- 250: las cinco horas'), f.indexOf("   where v_ids ? (x ->> 'numero_factura');"))
const insert082 = (f: string) =>
  f.slice(f.indexOf('  insert into public.pos_ndf_ticket_lines'), f.indexOf("   where v_ids ? (x ->> 'numero_factura');"))

describe('mig 250 · contrato estático', () => {
  const f082 = funcion(M082)
  const f250 = funcion(M250)

  it('pos_ndf_ingestar de la 250 = la de la 082 salvo el INSERT de líneas', () => {
    expect(insert250(f250).length).toBeGreaterThan(100)
    expect(f250.replace(insert250(f250), insert082(f082))).toBe(f082)
  })

  it('el INSERT nuevo guarda las cinco horas, todas por _pos_ndf_instante', () => {
    for (const k of ['registra', 'envia', 'preparando', 'prepara', 'sirve']) {
      expect(insert250(f250)).toContain(`public._pos_ndf_instante(x ->> 'pedido_${k}_en')`)
    }
  })

  it('la huella que exige la guarda es la del cuerpo de la 082 (la de prod y staging al 11-dic)', () => {
    const h = huella(f082)
    expect(h).toBe('6f1b15b829c3cbb24e81af793cc127f4')
    expect(M250).toContain(`if v_h <> '${h}' then`)
    expect(R250).toContain(`<> '${h}' then`)
  })

  it('el rollback devuelve la 082 letra por letra', () => {
    expect(funcion(R250)).toBe(f082)
  })

  it('columnas nulas y sin default (nunca una hora inventada; no reescribe la tabla)', () => {
    const cols = [...M250.matchAll(/add column (pedido_\w+_en)\s+([^,;]+)[,;]/g)]
    expect(cols.map((c) => c[1]).sort()).toEqual(
      ['pedido_envia_en', 'pedido_prepara_en', 'pedido_preparando_en', 'pedido_registra_en', 'pedido_sirve_en'])
    for (const c of cols) expect(c[2].trim()).toBe('timestamptz')
  })

  it('el ayudante no usa bloque de excepción (una subtransacción por línea: 4× más lento, medido)', () => {
    const i = M250.indexOf('create function public._pos_ndf_instante(p text)')
    const ayudante = M250.slice(i, M250.indexOf('$f$;', i))
    expect(ayudante).toContain('language sql')
    expect(ayudante).not.toMatch(/exception/i)
    expect(ayudante).toContain("pg_catalog.pg_input_is_valid(p, 'timestamptz')")
  })

  it('no toca cash_movements (I5) ni usa pg_net', () => {
    const sinComentarios = (sql: string) => sql.replace(/--.*$/gm, '')
    for (const sql of [M250, R250].map(sinComentarios)) {
      expect(sql).not.toMatch(/cash_movements/)
      expect(sql).not.toMatch(/pg_net|net\.http/)
    }
  })
})
