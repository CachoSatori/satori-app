// Invariante I5 (SPEC flujo compras/stock, §2.7): inventario, cruce o saldos nunca cambian un pago.
// Guarda estática: ninguna migración con número ≥ 225 escribe en public.cash_movements (insert, update,
// delete, truncate o merge; con o sin esquema, en mayúsculas o minúsculas, también dentro de cuerpos
// de funciones y de SQL dinámico). Los comentarios SQL no cuentan.
// Si de verdad hace falta una excepción: va en LISTA_BLANCA con número, motivo y firma del dueño.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const MIGRACIONES = join(__dirname, 'migrations')
const FIXTURE = join(__dirname, 'fixtures', 'i5', 'escribe_cash_movements.sql')
const DESDE = 225

/** Excepciones para migraciones ≥ 225. Toda entrada necesita firma del dueño (fecha y PR en el motivo). */
const LISTA_BLANCA: Record<string, string> = {
  '238_caja_pago_foto_y_saldo_favor.sql':
    'Firma del dueño 8-dic-2026 (PR #486): solo redefine reemplazar_pago_caja y delete_movement_cascade de la 206 ' +
    'con las mismas dos escrituras a cash_movements, sin escrituras nuevas; delete_supplier_credit no escribe cash_movements.',
  '272_fe_servicio_genera_pendiente.sql':
    'Firma del dueño PENDIENTE, decisión del dueño 16-dic-2026 (PR #561): la FE de un proveedor de servicio marcado crea UNA ' +
    'transferencia pendiente (insert, idempotente por clave) y, si llega una NC, solo antepone «⚠ REVISAR» a la descripción de ' +
    'ESE pendiente mientras siga pendiente; no toca montos, estados ni ningún otro movimiento.',
}
/** Lo que está firmado hoy. Sumar una excepción exige tocar esta lista también (y la firma en el PR). */
const FIRMADAS = ['238_caja_pago_foto_y_saldo_favor.sql', '272_fe_servicio_genera_pendiente.sql']

/**
 * Migraciones anteriores a la 225 que ya escriben en cash_movements (inventario al 5-dic-2026).
 * No se escanean como violación (son caja/plata viva y ya están en prod); se listan para que el
 * inventario sea explícito y la prueba de abajo falle si cambia.
 */
const LEGADAS = ['038', '039', '043', '044', '053', '069', '071', '074', '200', '202', '206']

const ID = String.raw`(?:"?public"?\s*\.\s*)?"?cash_movements"?(?![\w$])`
const ESCRITURA = new RegExp(
  String.raw`\b(?:insert\s+into|delete\s+from(?:\s+only)?|update(?:\s+only)?|truncate(?:\s+table)?(?:\s+only)?|merge\s+into(?:\s+only)?)\s+` + ID,
  'i',
)

// Quita los comentarios de línea (guion doble) y de bloque; las cadenas no se tocan: el SQL dinámico cuenta.
export function sinComentarios(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
}

export function escribeCashMovements(sql: string): boolean {
  return ESCRITURA.test(sinComentarios(sql))
}

function migraciones(): { version: number; texto: string; archivo: string }[] {
  return readdirSync(MIGRACIONES)
    .filter(f => /^\d+_.+\.sql$/.test(f))
    .map(f => ({ version: Number(f.split('_')[0]), texto: readFileSync(join(MIGRACIONES, f), 'utf8'), archivo: f }))
}

describe('I5 · el flujo de compras y stock no escribe cash_movements', () => {
  const migs = migraciones()

  it('ninguna migración ≥ 225 escribe en cash_movements (salvo la lista blanca)', () => {
    const infractoras = migs
      .filter(m => m.version >= DESDE && !(m.archivo in LISTA_BLANCA) && escribeCashMovements(m.texto))
      .map(m => m.archivo)
    expect(infractoras).toEqual([])
  })

  it('la lista blanca solo tiene las excepciones firmadas por el dueño', () => {
    expect(Object.keys(LISTA_BLANCA).sort()).toEqual([...FIRMADAS].sort())
    for (const [archivo, motivo] of Object.entries(LISTA_BLANCA)) expect(motivo, archivo).toMatch(/Firma del dueño .*\(PR #\d+\)/)
  })

  it('la excepción cubre solo lo firmado: cada migración de la lista blanca existe y escribe cash_movements', () => {
    for (const archivo of Object.keys(LISTA_BLANCA)) {
      const m = migs.find(x => x.archivo === archivo)
      expect(m, archivo).toBeDefined()
      expect(escribeCashMovements(m!.texto), archivo).toBe(true)
    }
  })

  it('el inventario de legadas (< 225) es exacto', () => {
    const reales = migs
      .filter(m => m.version < DESDE && escribeCashMovements(m.texto))
      .map(m => m.archivo.split('_')[0])
      .sort()
    expect(reales).toEqual([...LEGADAS].sort())
  })

  it('muerde: el fixture con «update public.cash_movements» se marca', () => {
    expect(escribeCashMovements(readFileSync(FIXTURE, 'utf8'))).toBe(true)
  })

  it('muerde: variantes (mayúsculas, sin esquema, comillas, delete, insert, truncate, EXECUTE)', () => {
    for (const sql of [
      'UPDATE PUBLIC.CASH_MOVEMENTS SET x = 1;',
      'update cash_movements set x = 1;',
      'update\n  public . cash_movements\n set x=1',
      'delete from public.cash_movements where true;',
      'INSERT INTO "public"."cash_movements" (a) values (1);',
      'insert into cash_movements select 1;',
      'truncate table public.cash_movements;',
      "execute 'update public.cash_movements set x = 1';",
      'with q as (update only public.cash_movements set x = 1 returning 1) select * from q;',
    ]) expect(escribeCashMovements(sql), sql).toBe(true)
  })

  it('no da falsos positivos: lecturas, triggers, otras tablas y comentarios', () => {
    for (const sql of [
      'select * from public.cash_movements;',
      'create trigger t after insert or update on public.cash_movements for each row execute function f();',
      'update public.cash_movements_audit set x = 1;',
      'insert into public.inv_movimientos (a) values (1);',
      'select 1 for update of cash_movements;',
      '-- update public.cash_movements set x = 1',
      '/* delete from public.cash_movements */ select 1;',
    ]) expect(escribeCashMovements(sql), sql).toBe(false)
  })
})
