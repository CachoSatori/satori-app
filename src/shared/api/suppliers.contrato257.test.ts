// Mig 257 (Proveedores PR 4) — alta y edición de proveedores solo por las vías previstas. Lee la migración, la vuelta
// atrás, la batería y la app, y frena:
//   · que la lista blanca de la base (`v_libre`) y la de la app (CAMPOS_PROVEEDOR_PERSONAL) se separen;
//   · que una edición de manager o cajero desde «✏ Editar» mande alguna columna fuera de la lista blanca (la base la
//     rechazaría con VIA_PREVISTA y el formulario dejaría de andar);
//   · que la app vuelva a hacer INSERT o UPSERT directo en `suppliers` (el alta va por `proveedor_alta`, 245);
//   · que el respaldo de los alias (proveedorAlias.ts) toque otra columna que `aliases`;
//   · que la guarda (R13) no sea el md5 de PROD (12-dic) o que la vuelta atrás no devuelva la política de la 215;
//   · que la función del trigger deje de ser SECURITY INVOKER o de saltear a las funciones SECURITY DEFINER;
//   · que la 257 toque plata o sagrados.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAMPOS_PAGO_PROVEEDOR, CAMPOS_PROVEEDOR_PERSONAL, payloadProveedor, paramsSegunRol } from '../utils/proveedorDatosPago'
import { formDe } from '../../modules/proveedores/formProveedor'
import type { Supplier } from '../types/database'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/257_proveedor_via_prevista.sql')
const sql215 = leer('supabase/migrations/215_suppliers_datos_pago_owner.sql')
const rollback = leer('scripts/sql/257_rollback.sql')
const pruebas = leer('scripts/sql/257_pruebas.sql')
const MD5_PROD = '70684da4ddc1ab869ae579c412e032ea'
const sinComentarios = (s: string) => s.replace(/--[^\n]*/g, '')

function archivosTs(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return archivosTs(p)
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
  })
}

const PROVEEDOR_FICTICIO = {
  id: '00000000-0000-4000-8257-00000000f001', name: 'Proveedor Ficticio', category: 'Otros', contact: 'Contacto Ficticio',
  is_active: true, moneda: 'CRC', ciclo_pago: 'Semanal', metodo_pago: 'Transferencia', cuenta_iban: 'CR00ZZ2570000000000001',
  email: null, whatsapp: null, notificar_pago: 'no', aliases: [],
} as unknown as Supplier

describe('contrato 257 — proveedores solo por las vías previstas', () => {
  it('la lista blanca de la base es la de la app (más updated_at, que pone la base)', () => {
    const m = sql.match(/v_libre constant text\[\] := array\[([^\]]+)\]/)
    expect(m).not.toBeNull()
    const base = m![1].split(',').map(x => x.trim().replace(/'/g, ''))
    expect(base).toEqual([...CAMPOS_PROVEEDOR_PERSONAL, 'updated_at'])
    // ninguna columna de pago está en la lista blanca
    for (const c of CAMPOS_PAGO_PROVEEDOR) expect(base).not.toContain(c)
  })

  it('«✏ Editar» de manager y cajero manda solo columnas de la lista blanca; owner y contador, también las de pago', () => {
    for (const rol of ['manager', 'cajero']) {
      const p = payloadProveedor(paramsSegunRol({ ...formDe(PROVEEDOR_FICTICIO), id: PROVEEDOR_FICTICIO.id }, rol))
      const fuera = Object.keys(p).filter(k => k !== 'id' && !(CAMPOS_PROVEEDOR_PERSONAL as readonly string[]).includes(k))
      expect(fuera, rol).toEqual([])
      expect(Object.keys(p)).toEqual(expect.arrayContaining(['name', 'category', 'contact']))
    }
    for (const rol of ['owner', 'contador']) {
      const p = payloadProveedor(paramsSegunRol({ ...formDe(PROVEEDOR_FICTICIO), id: PROVEEDOR_FICTICIO.id }, rol))
      expect(Object.keys(p), rol).toEqual(expect.arrayContaining(['cuenta_iban', 'metodo_pago']))
    }
  })

  it('la app no hace INSERT ni UPSERT directo en suppliers', () => {
    const malos: string[] = []
    for (const f of archivosTs(path.join(raiz, 'src'))) {
      const t = fs.readFileSync(f, 'utf8')
      if (/from\(\s*['"]suppliers['"]\s*\)[\s\S]{0,80}?\.(insert|upsert)\s*\(/.test(t)) malos.push(path.relative(raiz, f))
    }
    expect(malos).toEqual([])
  })

  it('control: la búsqueda de INSERT directo muerde', () => {
    const t = "await supabase.from('suppliers')\n  .insert(payload)"
    expect(/from\(\s*['"]suppliers['"]\s*\)[\s\S]{0,80}?\.(insert|upsert)\s*\(/.test(t)).toBe(true)
  })

  it('el respaldo de los alias solo cambia aliases', () => {
    const t = leer('src/shared/api/proveedorAlias.ts')
    const updates = [...t.matchAll(/from\('suppliers'\)\.update\(\{([^}]*)\}\)/g)].map(m => m[1].trim())
    expect(updates).toEqual(['aliases: nuevos'])
  })

  it('R13: la guarda exige el md5 de PROD y la vuelta atrás devuelve la política de la 215 letra por letra', () => {
    expect(sql).toContain(`is distinct from '${MD5_PROD}'`)
    expect(rollback).toContain(`is distinct from '${MD5_PROD}'`)
    expect(sinComentarios(sql)).toMatch(/drop policy suppliers_op_insert on public\.suppliers;/)
    const de215 = sql215.match(/create policy suppliers_op_insert on public\.suppliers for insert to authenticated\n\s+with check \([^\n]+\);/)
    expect(de215).not.toBeNull()
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
    expect(norm(rollback)).toContain(norm(de215![0]))
  })

  it('INSERT directo solo owner; trigger INVOKER que saltea a las funciones DEFINER; la batería mide antes, después y rollback', () => {
    expect(sql).toMatch(/create policy suppliers_owner_insert on public\.suppliers for insert to authenticated\n\s+with check \(get_my_role\(\) = 'owner'::user_role\);/)
    expect(sql).toMatch(/create function public\._suppliers_via_prevista\(\)\nreturns trigger\nlanguage plpgsql\nsecurity invoker\nset search_path = public, pg_temp/)
    expect(sql).toContain("if current_user not in ('authenticated', 'anon') then\n    return new;")
    expect(sql).toMatch(/before insert or update on public\.suppliers\s+for each row execute function public\._suppliers_via_prevista\(\);/)
    expect(sql).toContain("revoke all on function public._suppliers_via_prevista() from public, anon;")
    for (const f of ["pg_temp.matriz('antes')", "pg_temp.matriz('despues')", "pg_temp.matriz('rollback')", '-- @@257@@', '-- @@257R@@']) {
      expect(pruebas).toContain(f)
    }
  })

  it('la 257 no toca plata, datos ni sagrados', () => {
    const s = sinComentarios(sql)
    expect(s).not.toMatch(/cash_movements|tip_|cierre|pozo/i)
    expect(s).not.toMatch(/\b(insert into|update|delete from)\s+public\.suppliers\b/i)
    expect(s).not.toMatch(/pg_net|net\.http/i)
  })
})
