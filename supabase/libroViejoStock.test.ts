// Libro viejo de stock cerrado (mig 232, C-6 de SPEC-flujo-compras-stock, hallazgo 328). Prueba estática del gate:
// ninguna migración desde la 232 vuelve a dejar escribir en `ingredients`, `inventory_movements`, `supplier_item_map` o
// `ingredient_prices` a un rol que no sea owner, ni devuelve TRUNCATE a anon/authenticated, ni (I5) escribe `cash_movements`.
// La prueba de permisos de verdad (usuarios por rol, en una base) es scripts/sql/232_pruebas.py.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const DIR = join(__dirname, 'migrations')
const TABLAS = 'ingredients|inventory_movements|supplier_item_map|ingredient_prices'

/** Las migraciones desde la 232 (incluida), sin comentarios de línea. */
function desde232(): { archivo: string; sql: string }[] {
  return readdirSync(DIR)
    .filter(f => /^\d{3}_.+\.sql$/.test(f) && Number(f.slice(0, 3)) >= 232)
    .map(f => ({ archivo: f, sql: readFileSync(join(DIR, f), 'utf8').replace(/--[^\n]*/g, '') }))
}

/** Cada `create policy … on public.<tabla del libro viejo> …;` que no es de lectura. */
export function politicasDeEscritura(sql: string): string[] {
  const re = new RegExp(String.raw`create\s+policy\s+\w+\s+on\s+public\.(?:${TABLAS})\b[^;]*;`, 'gi')
  return (sql.match(re) ?? []).filter(p => !/\bfor\s+select\b/i.test(p))
}

/** ¿La policy de escritura deja escribir a alguien que no es el owner? (`to authenticated` es el destinatario, no un rol). */
export function abiertaANoOwner(p: string): boolean {
  return /cajero|manager|contador|salonero|barman|auth\.role\(\)|\btrue\b/i.test(p.replace(/\bto\s+authenticated\b/i, ''))
}

describe('libro viejo de stock (232)', () => {
  const migs = desde232()

  it('la 232 está en el árbol', () => {
    expect(migs.map(m => m.archivo)).toContain('232_cerrar_libro_viejo_stock.sql')
  })

  it('las policies de escritura del libro viejo son solo del owner', () => {
    const malas: string[] = []
    for (const m of migs) {
      for (const p of politicasDeEscritura(m.sql)) {
        if (abiertaANoOwner(p)) {
          malas.push(`${m.archivo}: ${p.replace(/\s+/g, ' ').slice(0, 160)}`)
        }
      }
    }
    expect(malas).toEqual([])
  })

  it('nadie devuelve TRUNCATE (ni otra escritura directa) a anon/authenticated en esas tablas', () => {
    const re = new RegExp(String.raw`grant\s+[^;]*\b(truncate|insert|update|delete|all)\b[^;]*on\s+[^;]*public\.(?:${TABLAS})\b[^;]*to\s+[^;]*\b(anon|authenticated)\b`, 'gi')
    const malas = migs.filter(m => re.test(m.sql)).map(m => m.archivo)
    expect(malas).toEqual([])
  })

  it('I5: la 232 no escribe cash_movements', () => {
    const sql = migs.find(m => m.archivo.startsWith('232_'))?.sql ?? ''
    expect(sql).not.toMatch(/(insert\s+into|update|delete\s+from|truncate)\s+(public\.)?cash_movements\b/i)
  })

  it('la regla muerde: una policy que vuelve a abrirle la escritura al cajero se detecta', () => {
    const mala = "create policy x on public.inventory_movements for all to authenticated using (public.get_my_role() in ('owner','cajero'));"
    const buena = "create policy y on public.inventory_movements for select to authenticated using (public.get_my_role() in ('owner','cajero'));"
    expect(politicasDeEscritura(mala).filter(abiertaANoOwner)).toHaveLength(1)
    expect(politicasDeEscritura(buena)).toHaveLength(0)
    const owner = "create policy z on public.ingredients for all to authenticated using (public.get_my_role() = 'owner') with check (public.get_my_role() = 'owner');"
    expect(politicasDeEscritura(owner).filter(abiertaANoOwner)).toHaveLength(0)
  })
})
