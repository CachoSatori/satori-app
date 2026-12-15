// R14 / regla 10 (verificador del #553, 15-dic): la vuelta atrás de una migración en PROD es una migración NUEVA; la fila
// del ledger y el .sql se quedan. Un `NNN_rollback.sql` que borra su fila de supabase_migrations.schema_migrations hace
// que Branching re-aplique la migración en el próximo push si el .sql sigue en main.
// Desde la 268 (los anteriores quedan como están: no se reescribe historia), ningún rollback lo hace en código: el borrado
// para STAGING va solo en un comentario, como en la 248. Tampoco `repair --status reverted`.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(__dirname, '..', 'scripts', 'sql')
const DESDE = 268

/** Quita comentarios `--` de línea (el borrado de staging se documenta así). */
export function sinComentarios(sql: string): string {
  return sql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
}
export function tocaLedger(sql: string): boolean {
  const c = sinComentarios(sql)
  return /\b(delete\s+from|update|truncate)\s+(only\s+)?supabase_migrations\.schema_migrations\b/i.test(c)
    || /repair\s+--status\s+reverted/i.test(c)
}

describe('rollbacks ≥ 268 no tocan el ledger (R14)', () => {
  const archivos = readdirSync(DIR).filter((f) => /^\d{3}_rollback\.sql$/.test(f) && Number(f.slice(0, 3)) >= DESDE)
  it('hay al menos uno (la 268): si no, esta prueba no prueba nada', () => {
    expect(archivos).toContain('268_rollback.sql')
  })
  it.each(archivos)('%s no borra ni cambia filas de supabase_migrations.schema_migrations', (f) => {
    expect(tocaLedger(readFileSync(join(DIR, f), 'utf8'))).toBe(false)
  })
  it('control: el detector muerde (código sí, comentario no)', () => {
    expect(tocaLedger("delete from supabase_migrations.schema_migrations where version = '268';")).toBe(true)
    expect(tocaLedger("DELETE FROM supabase_migrations.schema_migrations;")).toBe(true)
    expect(tocaLedger("-- delete from supabase_migrations.schema_migrations where version = '268';")).toBe(false)
    expect(tocaLedger('select 1;')).toBe(false)
  })
})
