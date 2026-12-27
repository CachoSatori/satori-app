// Recetario PR 2 · contrato con la mig 291 (estático: lee la migración y el cliente).
//   · la única rpc del cliente existe en la 291 con exactamente esos argumentos;
//   · el cliente no lee ninguna tabla directo (todo pasa por la función, que exige gerencia);
//   · la 291 no da EXECUTE a anon, no reemplaza ninguna función y no escribe nada (I5, RC-9).
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/291_inv_consumo_real.sql'), 'utf8')
const cliente = fs.readFileSync(path.join(raiz, 'src/shared/api/invConsumo.ts'), 'utf8')

describe('contrato 291 — consumo real por producto', () => {
  it('la rpc del cliente existe en la 291 con esos argumentos', () => {
    const firma = /create function public\.inv_consumo_real\(([^)]*)\)/.exec(sql)
    expect(firma).not.toBeNull()
    const args = (firma?.[1] ?? '').split(',').map(a => a.trim().split(/\s+/)[0])
    expect(args).toEqual(['p_local', 'p_area', 'p_desde', 'p_hasta'])
    const llamadas = [...cliente.matchAll(/\.rpc\('(\w+)',\s*\{([^}]*)\}/g)].filter(x => x[1] !== 'inv_consumo_producto')   // 322: su contrato es aparte
    expect(llamadas).toHaveLength(1)
    expect(llamadas[0][1]).toBe('inv_consumo_real')
    expect([...llamadas[0][2].matchAll(/(p_\w+)\s*:/g)].map(x => x[1])).toEqual(args)
  })
  it('el cliente no lee tablas directo', () => {
    expect(cliente).not.toMatch(/\.from\(/)
  })
  it('la 291: sin anon, sin reemplazar funciones, sin escribir', () => {
    expect(sql).toMatch(/revoke all on function public\.inv_consumo_real\(text, text, date, date\) from public, anon;/)
    expect(sql).toMatch(/grant execute on function public\.inv_consumo_real\(text, text, date, date\) to authenticated;/)
    expect(sql).not.toMatch(/create or replace function/i)
    const cuerpo = sql.slice(sql.indexOf('as $$'), sql.lastIndexOf('end $$;'))
    expect(cuerpo).not.toMatch(/\b(insert\s+into|update\s+public|delete\s+from|cash_movements|pg_net)\b/i)
    expect(sql).toMatch(/^begin;$/m)
    expect(sql).toMatch(/^commit;$/m)
  })
  it('la 291 exige gerencia del local con locales estrictos (la misma de inv_stock) y ningún local por defecto', () => {
    expect(sql).toContain("if not public._inv_conteo_gerencia(p_local) then")
    expect(sql).toContain("raise exception 'sin acceso al consumo de este local' using errcode = '42501'")
    expect(sql).toContain("if p_local is null then")
  })
})
