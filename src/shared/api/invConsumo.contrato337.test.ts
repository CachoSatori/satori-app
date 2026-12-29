// Contrato con la mig 337 (estático): qué reemplaza, qué no toca, y que las claves que lee la pantalla salen de la migración.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/337_conteo_frecuencia_calculos.sql')
const codigo = sql.replace(/--[^\n]*/g, '')
const vuelta = leer('scripts/sql/337_rollback.sql').replace(/--[^\n]*/g, '')
const nombres = (s: string, re: RegExp) => [...s.matchAll(re)].map(m => m[1]).sort()
const cuerpo = (fuente: string, fn: string) => { const i = fuente.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`); return fuente.slice(i, fuente.indexOf('$function$;', i)) }

describe('contrato 337 — stock y consumo usan la regla', () => {
  it('reemplaza solo stock, consumo y, de la 332, las dos internas y lo que lee la app; no escribe ningún dato', () => {
    expect(nombres(codigo, /create or replace function public\.(\w+)/gi)).toEqual(['_inv_frecuencia', '_inv_toca', 'inv_consumo_real', 'inv_conteo_frecuencias', 'inv_stock'])
    expect(nombres(codigo, /create function public\.(\w+)/g)).toEqual(['_inv_frecuencia_rige', '_inv_frecuencia_toca', '_inv_frecuencia_tramos'])
    expect(codigo).not.toMatch(/\b(insert\s+into|update\s+public|delete\s+from|create\s+table|cash_movements|net\.http|cron\.)/i)
    expect(codigo).not.toMatch(/\bgrant\b/i)
  })
  it('una sola función decide qué decisión vale cada día: nadie más lee la tabla', () => {
    expect(codigo.match(/from public\.inv_conteo_frecuencia\b/g)).toHaveLength(2)   // las dos ramas de _inv_frecuencia_tramos
    const lee = codigo.slice(codigo.indexOf('function public.inv_conteo_frecuencias('))
    expect(lee).toContain('_inv_frecuencia_tramos(p_local)')
  })
  it('el rollback devuelve los cuerpos de la 336 y la 332, y saca lo nuevo', () => {
    const m336 = leer('supabase/migrations/336_compras_hora_llegada.sql').replace(/--[^\n]*/g, '')
    for (const f of ['inv_stock', 'inv_consumo_real']) expect(cuerpo(vuelta, f)).toBe(cuerpo(m336, f))
    expect(nombres(vuelta, /drop function public\.(\w+)/g)).toEqual(['_inv_frecuencia_rige', '_inv_frecuencia_toca', '_inv_frecuencia_tramos'])
  })
  it('las claves nuevas que lee la pantalla salen de la migración', () => {
    const lee = leer('src/modules/inventario/conteo/aparteLogica.ts')
    const claves = [...new Set([...lee.matchAll(/\b(?:o|p|obj\(x\)|obj\(o\.compartidos\))\.([a-z_]+)\b/g)].map(m => m[1]))]
    expect(claves.length).toBeGreaterThan(20)
    const c = cuerpo(sql, 'inv_consumo_real')
    for (const k of [...claves, 'se_gasta_al_comprar', 'no_tocaba']) expect(c, k).toContain(`'${k}'`)
    for (const k of ['no_se_cuenta', 'frecuencia']) expect(cuerpo(sql, 'inv_stock')).toContain(`"${k}"`)
  })
  it('«se gastó», la cobertura y «parcial» salen solo de lo medido', () => {
    const final = cuerpo(sql, 'inv_consumo_real').split("'regla', 'ancla por producto")[1].split('case when exists (select 1 from gas)')[0]
    expect(final).toContain('from med')
    expect(final).not.toMatch(/from fil2/)
  })
})
