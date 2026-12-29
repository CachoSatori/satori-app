// Contrato con la mig 339 (estático): la lista de la tablet suma una clave y nada más; la regla sale de la 337 y la app lee justo esas claves.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sinNotas = (s: string) => s.replace(/--[^\n]*/g, '')
const codigo = sinNotas(leer('supabase/migrations/339_conteo_frecuencia_tablet.sql'))
const vuelta = sinNotas(leer('scripts/sql/339_rollback.sql'))
const nombres = (s: string, re: RegExp) => [...s.matchAll(re)].map(m => m[1])
const cuerpo = (fuente: string, fn: string): string => {
  const desde = fuente.search(new RegExp(`create (or replace )?function public\\.${fn}\\(`, 'i'))
  expect(desde, fn).toBeGreaterThanOrEqual(0)
  return (/\$(\w*)\$([\s\S]*?)\$\1\$/.exec(fuente.slice(desde))?.[2] ?? '').replace(/\s/g, '')
}
const de323 = cuerpo(sinNotas(leer('supabase/migrations/323_reconteo_a_ciegas.sql')), '_inv_conteo_catalogo')
const interna = cuerpo(codigo, '_inv_conteo_no_tocan')

describe('contrato 339 — la lista de la tablet dice qué no toca', () => {
  it('reemplaza una función, suma una interna sin permiso, no escribe y no toca nada más', () => {
    expect(nombres(codigo, /create or replace function public\.(\w+)/gi)).toEqual(['_inv_conteo_catalogo'])
    expect(nombres(codigo, /create function public\.(\w+)/g)).toEqual(['_inv_conteo_no_tocan'])
    expect(codigo).toMatch(/revoke all on function public\._inv_conteo_no_tocan\(text, text, date\) from public, anon, authenticated;/)
    expect(codigo).not.toMatch(/\b(grant|create\s+table|alter\s+|insert\s+into|update\s+public|delete\s+from|cash_movements|net\.http|cron\.)/i)
  })
  it('la lista es la de la 323 más una línea; el rollback la devuelve y saca la interna', () => {
    expect(cuerpo(codigo, '_inv_conteo_catalogo')).toBe(de323.replace(/\);end$/, ')||public._inv_conteo_no_tocan(p_local,p_area,v_fecha);end').replace(/;end;$/, '||public._inv_conteo_no_tocan(p_local,p_area,v_fecha);end;'))
    expect(cuerpo(vuelta, '_inv_conteo_catalogo')).toBe(de323)
    expect(vuelta).toContain('drop function public._inv_conteo_no_tocan(text, text, date);')
  })
  it('la regla sale de los tramos de la 337, armados una vez; no mira nada de lo contado', () => {
    expect(interna.match(/_inv_frecuencia_tramos\(/g)).toHaveLength(1); expect(interna).toContain('_inv_frecuencia_toca(')
    expect(interna).not.toMatch(/inv_conteo_(envios|lineas|no_esta|reconteos|frecuencia\b)/)
  })
  it('las claves que lee la app son las que escribe la base', () => {
    const app = leer('src/modules/inventario/conteo/tocaLogica.ts')
    for (const k of ['no_tocan', 'fecha', 'productos', 'id', 'nunca', 'proxima']) expect(interna, k).toContain(`'${k}'`)
    for (const k of ['nunca', 'proxima', 'id']) expect(app).toContain(`p.${k}`)
    expect(leer('src/modules/inventario/conteo/conteoLogica.ts')).toContain('parsearNoTocan(o.no_tocan)')
  })
  it('la app no decide la regla: no nombra las frecuencias, y qué día es lunes lo mira solo para saber qué conteo es, sin señal', () => {
    for (const f of ['tocaLogica.ts', 'HoyNoToca.tsx', 'ConteoFlujo.tsx', 'almacenAparato.ts']) {
      const app = leer(`src/modules/inventario/conteo/${f}`), i = app.indexOf('export function fechaDeConteo('), sin = i < 0 ? app : app.slice(0, i) + app.slice(app.indexOf('\n}\n', i))
      expect(app, f).not.toMatch(/'(semanal|mensual)'/); expect(sin, f).not.toMatch(/getUTCDay|getDay\(/)
    }
    expect(leer('src/modules/inventario/conteo/tocaLogica.ts').match(/fechaDeConteo\(/g)).toHaveLength(2)      // se define y la usa solo la lista guardada (`alConteoDeHoy`)
  })
})
