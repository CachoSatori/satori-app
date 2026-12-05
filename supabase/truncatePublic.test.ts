// Sin TRUNCATE para anon/authenticated en public (mig 233). Prueba estática del gate: ninguna migración desde la 233
// vuelve a darles TRUNCATE (o ALL) en una tabla suelta, ni lo devuelve a los privilegios por defecto de las tablas nuevas.
// Complementa (no repite) supabase/libroViejoStock.test.ts del #467 (mig 232), que ya cubre las 4 tablas del libro viejo y
// `grant … on all tables in schema public`. La prueba de permisos de verdad (en una base) es scripts/sql/233_pruebas.py.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(__dirname, 'migrations')
const ROLES = /\b(anon|authenticated|public)\b/i
const PRIVS = /\b(truncate|all)\b/i
// Objetos que no son tablas (ahí `grant all` es normal, p. ej. `grant all on function … to authenticated`) y la forma
// `all tables in schema`, que ya mira el #467.
const NO_TABLA = /^(function|functions|procedure|procedures|routine|routines|sequence|sequences|schema|type|domain|database|language|large\s+object|tablespace|foreign|all\s+(tables|sequences|functions|procedures|routines)\s+in\s+schema)\b/i

/** Las migraciones desde la 233 (incluida), sin comentarios de línea. */
function desde233(): { archivo: string; sql: string }[] {
  return readdirSync(DIR)
    .filter(f => /^\d{3}_.+\.sql$/.test(f) && Number(f.slice(0, 3)) >= 233)
    .map(f => ({ archivo: f, sql: readFileSync(join(DIR, f), 'utf8').replace(/--[^\n]*/g, '') }))
}

/** `grant <truncate|all> on [table] <tabla> to <anon|authenticated|public>` (tabla suelta, también dentro de un format()). */
export function grantsTruncateTabla(sql: string): string[] {
  const malas: string[] = []
  const re = /\bgrant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+([^;']*)/gi
  for (const m of sql.matchAll(re)) {
    const [todo, privs, objeto, roles] = m
    if (/\bdefault\s+privileges\b/i.test(sql.slice(Math.max(0, m.index! - 200), m.index!).split(';').pop() ?? '')) continue
    if (PRIVS.test(privs) && !NO_TABLA.test(objeto.trim()) && ROLES.test(roles)) malas.push(todo.replace(/\s+/g, ' '))
  }
  return malas
}

/** `alter default privileges … grant <truncate|all> on tables to <anon|authenticated|public>`. */
export function defaultsConTruncate(sql: string): string[] {
  const re = /\balter\s+default\s+privileges\b[^;]*?\bgrant\s+([^;]*?)\s+on\s+tables\s+to\s+([^;]*)/gi
  return [...sql.matchAll(re)].filter(m => PRIVS.test(m[1]) && ROLES.test(m[2])).map(m => m[0].replace(/\s+/g, ' '))
}

describe('sin TRUNCATE para anon/authenticated en public (233)', () => {
  const migs = desde233()

  it('la 233 está en el árbol y hace los dos revoke', () => {
    const m = migs.find(x => x.archivo === '233_revocar_truncate_public.sql')
    expect(m).toBeTruthy()
    expect(m!.sql).toMatch(/revoke\s+truncate\s+on\s+all\s+tables\s+in\s+schema\s+public\s+from\s+anon,\s*authenticated\s*;/i)
    expect(m!.sql).toMatch(/alter\s+default\s+privileges\s+for\s+role\s+postgres\s+in\s+schema\s+public\s+revoke\s+truncate\s+on\s+tables\s+from\s+anon,\s*authenticated\s*;/i)
  })

  it('ninguna migración desde la 233 devuelve TRUNCATE (o ALL) a anon/authenticated en una tabla', () => {
    const malas = migs.flatMap(m => grantsTruncateTabla(m.sql).map(g => `${m.archivo}: ${g}`))
    expect(malas).toEqual([])
  })

  it('ninguna migración desde la 233 devuelve TRUNCATE (o ALL) a los privilegios por defecto de las tablas', () => {
    const malas = migs.flatMap(m => defaultsConTruncate(m.sql).map(g => `${m.archivo}: ${g}`))
    expect(malas).toEqual([])
  })

  it('I5: la 233 no escribe cash_movements', () => {
    const sql = migs.find(m => m.archivo.startsWith('233_'))?.sql ?? ''
    expect(sql).not.toMatch(/(insert\s+into|update|delete\s+from|truncate)\s+(public\.)?cash_movements\b/i)
  })

  it('fixtures rojos: tabla suelta y privilegios por defecto', () => {
    expect(grantsTruncateTabla('grant truncate on public.sops to authenticated;')).toHaveLength(1)
    expect(grantsTruncateTabla('grant select, truncate on table public.cash_sessions to anon;')).toHaveLength(1)
    expect(grantsTruncateTabla('grant all on public.tip_entries to authenticated, service_role;')).toHaveLength(1)
    expect(grantsTruncateTabla("execute format('grant truncate on table public.%I to authenticated', t);")).toHaveLength(1)
    expect(defaultsConTruncate('alter default privileges for role postgres in schema public grant all on tables to authenticated;')).toHaveLength(1)
    expect(defaultsConTruncate('alter default privileges in schema public grant truncate on tables to anon;')).toHaveLength(1)
  })

  it('fixtures verdes: lo normal no se marca', () => {
    expect(grantsTruncateTabla('grant select on public.sops to authenticated;')).toHaveLength(0)
    expect(grantsTruncateTabla('grant all on function public.f() to authenticated;')).toHaveLength(0)
    expect(grantsTruncateTabla('grant truncate on public.sops to service_role;')).toHaveLength(0)
    expect(grantsTruncateTabla('grant all on all tables in schema public to authenticated;')).toHaveLength(0) // la mira el #467
    expect(grantsTruncateTabla('alter default privileges for role postgres in schema public grant all on tables to authenticated;')).toHaveLength(0)
    expect(defaultsConTruncate('alter default privileges for role postgres in schema public grant select on tables to authenticated;')).toHaveLength(0)
    expect(defaultsConTruncate('alter default privileges for role postgres in schema public grant all on functions to authenticated;')).toHaveLength(0)
  })
})
