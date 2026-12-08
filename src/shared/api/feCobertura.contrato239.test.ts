// Mig 239 — medidor «Cobertura de fotos». Lee la migración y frena:
//   · que la app espere un campo que la función no devuelve (o al revés);
//   · que la 239 escriba alguna tabla (I5 y más: es SOLO lectura) o toque fe_conciliacion / sagrados;
//   · permisos: la pública solo owner (42501) y sin anon; las internas sin execute para nadie;
//   · que la regla «hay FE candidata» viva en UNA función (la reutiliza la pieza 2) y exija la misma moneda;
//   · que la vuelta atrás borre las tres.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAMPOS_SEMANA } from '../fe/cobertura'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/239_fe_cobertura_fotos.sql')
const rollback = leer('scripts/sql/239_rollback.sql')
const codigo = sql.replace(/--[^\n]*/g, ' ')

describe('mig 239 — contrato con la app', () => {
  it('fe_cobertura_fotos devuelve semana + exactamente los campos que la pantalla lee (+ los tres %)', () => {
    const m = codigo.match(/function public\.fe_cobertura_fotos\([^)]*\)\s*returns table \(([\s\S]*?)\)\s*language/)
    expect(m).not.toBeNull()
    const cols = m![1].split(',').map(c => c.trim().split(/\s+/)[0])
    expect(cols[0]).toBe('semana')
    expect(cols.filter(c => c !== 'semana' && !c.startsWith('pct_')).sort()).toEqual([...CAMPOS_SEMANA].sort())
    expect(cols.filter(c => c.startsWith('pct_')).sort()).toEqual(['pct_confianza_baja', 'pct_items_numericos', 'pct_requiere_revision'])
  })
  it('la app llama a la RPC con los nombres de parámetros de la base', () => {
    const api = leer('src/shared/api/feCobertura.ts')
    expect(api).toContain("sb.rpc('fe_cobertura_fotos', { p_desde: desde, p_hasta: hasta, p_local: local })")
    expect(codigo).toMatch(/fe_cobertura_fotos\(p_desde date, p_hasta date, p_local text default null\)/)
  })
})

describe('mig 239 — solo lectura y permisos', () => {
  it('no escribe ninguna tabla ni cambia esquema fuera de sus tres funciones', () => {
    expect(codigo).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|truncate|merge\s+into|alter\s+table|create\s+table|drop\s+)/i)
    expect([...codigo.matchAll(/create (?:or replace )?function public\.(\w+)/g)].map(x => x[1]).sort())
      .toEqual(['_fe_foto_candidatas', '_fe_fotos_ventana', 'fe_cobertura_fotos'])
    expect(codigo).not.toMatch(/create or replace/i)   // ninguna reemplaza a otra
    expect(codigo).not.toMatch(/cashUtils|tipCalculations|cierrePozo|posFiscal/)
  })
  it('las tres son stable con search_path fijo; la pública es security definer y solo owner', () => {
    for (const f of ['_fe_fotos_ventana', '_fe_foto_candidatas', 'fe_cobertura_fotos']) {
      const cuerpo = codigo.split(`create function public.${f}(`)[1].split('$function$')[0]
      expect(cuerpo).toMatch(/\bstable\b/)
      expect(cuerpo).toMatch(/set search_path = public, pg_temp/)
      expect(cuerpo.includes('security definer')).toBe(f === 'fe_cobertura_fotos')
    }
    expect(codigo).toContain("public._fe_rol_compras() is distinct from 'owner' then")
    expect(codigo).toContain("using errcode = '42501'")
    expect(codigo).toContain('revoke all on function public.fe_cobertura_fotos(date, date, text) from public, anon;')
    expect(codigo).toContain('revoke all on function public._fe_fotos_ventana(date, date) from public, anon, authenticated;')
    expect(codigo).toContain('revoke all on function public._fe_foto_candidatas(date, date, jsonb) from public, anon, authenticated;')
  })
  it('guarda el cuerpo vivo de fe_conciliacion (216) y solo la LLAMA', () => {
    expect(codigo).toContain("'1d361f8a4ca16ba4135749c265276678'")
    expect(codigo).toMatch(/v_conc := public\.fe_conciliacion\(p_local,/)
  })
  it('la regla de candidata está en UNA función y exige la misma moneda en las dos reglas', () => {
    expect(codigo.match(/abs\(fo\.total - fe\.total\)/g)?.length).toBe(2)
    expect(codigo).toContain('from fo join fe on fe.moneda = fo.moneda and')
    // I1 (ronda 2 del #491): el medidor le pasa las recepciones del cruce: una FE ya tomada por OTRA foto no es candidata
    expect(codigo.split('create function public.fe_cobertura_fotos(')[1]).toContain("public._fe_foto_candidatas(p_desde, p_hasta, v_conc -> 'recepciones')")
    expect(codigo).toContain('and not exists (select 1 from tom where tom.cid = par.comprobante_id and tom.document_id is distinct from par.document_id)')
    expect(codigo).toContain("(values (r ->> 'comprobante_id'), (r ->> 'exacta_de'), (r -> 'historica' ->> 'id'))")
  })
  it('la vuelta atrás borra las tres y su fila del ledger', () => {
    for (const f of ['fe_cobertura_fotos(date, date, text)', '_fe_foto_candidatas(date, date, jsonb)', '_fe_fotos_ventana(date, date)']) {
      expect(rollback).toContain(`drop function if exists public.${f};`)
    }
    expect(rollback).toContain("delete from supabase_migrations.schema_migrations where version = '239';")
  })
})
