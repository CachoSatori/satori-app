// Mig 215 (AUD-277) — datos de pago de proveedores solo owner + bitácora. Lee la migración, la vuelta atrás y la app y frena:
//   · que la lista de columnas de pago de la base (v_cols) y la de la app (CAMPOS_PAGO_PROVEEDOR) se separen;
//   · que la guarda (R13) no tenga el md5 de `suppliers_op_write` leído en PROD (2-dic) o que la vuelta atrás no lo
//     devuelva letra por letra (el texto de la 012);
//   · que DELETE deje de ser solo owner, que la bitácora quede escribible o legible por otros que owner/contador, o que el
//     IBAN entre a la bitácora sin enmascarar;
//   · que la 215 escriba en plata (cash_movements, pagos) o toque sagrados;
//   · que la app vuelva a mandar is_active o columnas de pago por defecto en una edición.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAMPOS_PAGO_PROVEEDOR, payloadProveedor } from '../utils/proveedorDatosPago'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/215_suppliers_datos_pago_owner.sql')
const sql012 = leer('supabase/migrations/012_cajero_operativo_rls.sql')
const rollback = leer('scripts/sql/215_rollback.sql')
const pruebas = leer('scripts/sql/215_pruebas.sql')
const cash = leer('src/shared/api/cash.ts')
const MD5_PROD = '34ced79d78f93b7b4c4bb399541396cf'
const sinComentarios = (s: string) => s.replace(/--[^\n]*/g, '')

describe('contrato 215 — datos de pago de proveedores', () => {
  it('las columnas de pago de la base son las de la app, en el mismo orden', () => {
    const m = sql.match(/v_cols\s+text\[\] := array\[([^\]]+)\]/)
    expect(m).not.toBeNull()
    const base = m![1].split(',').map(x => x.trim().replace(/'/g, ''))
    expect(base).toEqual([...CAMPOS_PAGO_PROVEEDOR])
  })

  it('R13: la guarda exige el md5 de PROD y la vuelta atrás devuelve la política de la 012 letra por letra', () => {
    expect(sql).toContain(`is distinct from '${MD5_PROD}'`)
    expect(rollback).toContain(`is distinct from '${MD5_PROD}'`)
    expect(pruebas).toContain(MD5_PROD)
    const de012 = sql012.split('\n').find(l => l.startsWith('CREATE POLICY suppliers_op_write'))
    expect(de012).toBeTruthy()
    expect(rollback.split('\n')).toContain(de012)
    expect(sinComentarios(sql)).toMatch(/drop policy suppliers_op_write on public\.suppliers;/)
  })

  it('DELETE solo owner; insert/update para owner, manager y cajero; trigger antes de insert, update y delete', () => {
    expect(sql).toMatch(/create policy suppliers_owner_delete on public\.suppliers for delete to authenticated\n\s+using \(get_my_role\(\) = 'owner'::user_role\);/)
    expect(sql).toMatch(/create policy suppliers_op_insert on public\.suppliers for insert/)
    expect(sql).toMatch(/create policy suppliers_op_update on public\.suppliers for update/)
    expect(sql).toMatch(/before insert or update or delete on public\.suppliers\s+for each row execute function public\._suppliers_guarda_pago\(\)/)
  })

  it('bitácora: solo inserción, lee owner y contador, IBAN enmascarado, función DEFINER con search_path', () => {
    expect(sql).toMatch(/revoke all on table public\.suppliers_bitacora from public, anon, authenticated;/)
    expect(sql).toMatch(/grant select on table public\.suppliers_bitacora to authenticated;/)
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*suppliers_bitacora/i)
    expect(sql).toContain("using ((select public.get_my_role())::text in ('owner', 'contador'));")
    expect(sql).toMatch(/if c = 'cuenta_iban' then\s+a := public\._iban_enmascarado\(a\);\s+b := public\._iban_enmascarado\(b\);/)
    expect(sql).toMatch(/security definer\nset search_path = public, pg_temp/)
    expect(sql).toMatch(/revoke all on function public\._suppliers_guarda_pago\(\) from public, anon, authenticated;/)
  })

  it('la 215 no toca plata ni sagrados', () => {
    const s = sinComentarios(sql)
    for (const t of ['cash_movements', 'cash_sessions', 'tip_', 'fe_pago', 'supplier_credits', 'credit_applications'])
      expect(s, t).not.toContain(t)
  })

  it('la app: una edición no manda is_active ni valores de pago por defecto; updateSupplier (PR 3: ex upsertSupplier) usa payloadProveedor', () => {
    expect(payloadProveedor({ id: 'S', name: 'Proveedor de prueba' })).toEqual({ name: 'Proveedor de prueba' })
    expect(cash).toMatch(/const payload = payloadProveedor\(params\)/)
    expect(cash).not.toMatch(/cuenta_iban: params\.cuenta_iban \?\? ''/)
  })
})
