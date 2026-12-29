// Contrato con la mig 338 (estático): qué reemplaza, qué no toca, y que las claves nuevas que lee el correo salen de la migración.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sinNotas = (s: string) => s.replace(/--[^\n]*/g, '')
const codigo = sinNotas(leer('supabase/migrations/338_conteo_frecuencia_cierre.sql'))
const vuelta = sinNotas(leer('scripts/sql/338_rollback.sql'))
const nombres = (s: string, re: RegExp) => [...s.matchAll(re)].map(m => m[1]).sort()
/** El cuerpo de una función, sin espacios: entre su primer «$$» y el siguiente (o «$function$»). */
const cuerpo = (fuente: string, fn: string): string => {
  const desde = fuente.search(new RegExp(`create (or replace )?function public\\.${fn}\\(`, 'i'))
  expect(desde, fn).toBeGreaterThanOrEqual(0)
  const m = /\$(\w*)\$([\s\S]*?)\$\1\$/.exec(fuente.slice(desde))
  return (m?.[2] ?? '').replace(/\s/g, '')
}
const CUATRO = ['_inv_anclas', '_inv_cierre_resumen', '_inv_conteo_guardar', '_inv_reconteo_tapar']

describe('contrato 338 — guardar, anclas y cierre usan la regla', () => {
  it('reemplaza solo cuatro funciones, suma tres internas sin permiso y no toca nada más', () => {
    expect(nombres(codigo, /create or replace function public\.(\w+)/gi)).toEqual(CUATRO)
    expect(nombres(codigo, /create function public\.(\w+)/g)).toEqual(['_inv_envios_incompletos', '_inv_lugar_no_toca', '_inv_lugar_no_tocan'])
    expect(codigo).toMatch(/revoke all on function public\._inv_envios_incompletos[^;]+_inv_lugar_no_tocan[^;]+_inv_lugar_no_toca[^;]+from public, anon, authenticated;/)
    expect(codigo).not.toMatch(/\b(grant|create\s+table|alter\s+table|delete\s+from|cash_movements|net\.http|cron\.)/i)
  })
  it('solo escribe guardar, y en las mismas tablas que antes', () => {
    const g = codigo.slice(codigo.indexOf('function public._inv_conteo_guardar('), codigo.indexOf('function public._inv_anclas('))
    const escribe = /\b(?:insert into|update) public\.(\w+)/g
    expect(nombres(codigo.replace(g, ''), escribe)).toEqual([])
    expect([...new Set(nombres(g, escribe))]).toEqual(['inv_conteo_envios', 'inv_conteo_lineas', 'inv_conteo_no_esta'])
  })
  it('la regla sale de los tramos de la 337; la tabla solo la lee quien pregunta qué estaba librado al recibir un conteo', () => {
    const i = codigo.indexOf('create function public._inv_envios_incompletos('), fin = codigo.indexOf('$$;', i)
    expect(codigo.slice(0, i) + codigo.slice(fin)).not.toMatch(/public\.inv_conteo_frecuencia\b/)
    expect(codigo).toContain('_inv_frecuencia_tramos(p_local)')
  })
  it('las anclas arman los tramos una sola vez, no por lugar y fecha', () => {
    expect(cuerpo(codigo, '_inv_anclas').match(/_inv_lugar_no_toca\(/g)).toHaveLength(1)
    expect(cuerpo(codigo, '_inv_anclas')).toContain('fromlibresn')
    expect(cuerpo(codigo, '_inv_lugar_no_toca').match(/_inv_frecuencia_tramos\(/g)).toHaveLength(1)
  })
  it('ancla y cierre preguntan por los «completos» a los que hoy les falta algo', () => {
    for (const f of ['_inv_anclas', '_inv_cierre_resumen']) expect(cuerpo(codigo, f).match(/_inv_envios_incompletos\(/g), f).toHaveLength(1)
  })
  it('el rollback devuelve los cuerpos de la 302, la 249, la 307 y la 323, y saca lo nuevo', () => {
    for (const [fn, mig] of [['_inv_conteo_guardar', '302_conteo_no_esta_aca'], ['_inv_anclas', '249_inv_conteo_importado'],
      ['_inv_cierre_resumen', '307_conteo_cierre_jefe'], ['_inv_reconteo_tapar', '323_reconteo_a_ciegas']]) {
      expect(cuerpo(vuelta, fn), fn).toBe(cuerpo(sinNotas(leer(`supabase/migrations/${mig}.sql`)), fn))
    }
    expect(vuelta).toMatch(/drop function public\._inv_envios_incompletos\([^)]*\), public\._inv_lugar_no_tocan\([^)]*\), public\._inv_lugar_no_toca\([^)]*\);/)
  })
  it('las claves nuevas que lee el correo las escribe el resumen', () => {
    const correo = leer('supabase/functions/conteo-cierre-email/correo.ts'), r = cuerpo(codigo, '_inv_cierre_resumen')
    for (const k of ['no_tocaban', 'proximo_mensual', 'no_se_cuentan', 'lugares_no_tocan']) {
      expect(correo).toContain(`r.${k}`)
      expect(r, k).toContain(`'${k}'`)
    }
    expect(correo).toContain('s.no_tocaba')
    expect(r).toContain('{"no_tocaba":true}')
  })
})
