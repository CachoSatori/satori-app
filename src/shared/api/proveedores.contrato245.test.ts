// Mig 245 (Proveedores PR 1: identidad) — contrato estático. Lee la migración, la vuelta atrás y la batería y frena:
//   · que las columnas de pago de la base (v_cols) se separen de las de la app (CAMPOS_PAGO_PROVEEDOR);
//   · que la guarda (R13) no exija los md5 de PROD (10-dic) de lo que reemplaza, o que la vuelta atrás no devuelva
//     `_suppliers_guarda_pago` (215) y `_suppliers_cedula` (231) letra por letra;
//   · que una función nueva no sea SECURITY DEFINER con search_path fijo, o quede ejecutable por anon;
//   · que la 245 toque plata (cash_movements, pagos) o sagrados, o que el DELETE deje de ser solo del dueño;
//   · que la búsqueda deje de excluir al receptor o el alta deje de rechazarlo.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CAMPOS_PAGO_PROVEEDOR } from '../utils/proveedorDatosPago'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/245_proveedor_identidad.sql')
const rollback = leer('scripts/sql/245_rollback.sql')
const bateria = leer('scripts/sql/245_pruebas.sql')
const m215 = leer('supabase/migrations/215_suppliers_datos_pago_owner.sql')
const m231 = leer('supabase/migrations/231_proveedor_unico.sql')
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
const MD5 = {
  guardaPago: '91acdec3cec3d0e3510db281ac3f641f',
  cedula: 'f7741d429c703c04a63e969c6f5abc03',
  politicaUpdate: 'b16656e61038e89a713ef919cd4bce40',
}

/** Cuerpo de una función (de `create … function <firma>` hasta el `$$;` que la cierra). */
function cuerpo(src: string, firma: string): string {
  const i = src.search(new RegExp(String.raw`create (or replace )?function public\.${firma.replace(/[().]/g, m => '\\' + m)}`))
  expect(i, firma).toBeGreaterThanOrEqual(0)
  const ini = src.indexOf('as $$', i)
  const fin = src.indexOf('\n$$;', ini)
  return src.slice(ini, fin)
}

describe('contrato 245 — identidad del proveedor', () => {
  it('las columnas de pago de la base siguen siendo las de la app, en el mismo orden', () => {
    const m = sql.match(/v_cols\s+text\[\] := array\[([^\]]+)\]/)
    expect(m).not.toBeNull()
    expect(m![1].split(',').map(x => x.trim().replace(/'/g, ''))).toEqual([...CAMPOS_PAGO_PROVEEDOR])
  })

  it('R13: la guarda exige los md5 de PROD y la vuelta atrás los comprueba al terminar', () => {
    for (const v of Object.values(MD5)) {
      expect(sql).toContain(`is distinct from '${v}'`)
      expect(rollback).toContain(`is distinct from '${v}'`)
    }
  })

  it('la vuelta atrás devuelve _suppliers_guarda_pago (215) y _suppliers_cedula (231) letra por letra', () => {
    expect(cuerpo(rollback, '_suppliers_guarda_pago()')).toBe(cuerpo(m215, '_suppliers_guarda_pago()'))
    expect(cuerpo(rollback, '_suppliers_cedula()')).toBe(cuerpo(m231, '_suppliers_cedula()'))
  })

  it('D-3 solo cambia quién pasa: el cuerpo de la guarda de pago es el de la 215 con el contador sumado', () => {
    const viejo = cuerpo(m215, '_suppliers_guarda_pago()')
    const nuevo = cuerpo(sql, '_suppliers_guarda_pago()')
    const norm = (s: string) => s.replace(/'contador', /g, '').replace(/ o el contador/g, '').replace(/--[^\n]*\n/g, '')
      .replace(/ pueden cambiar/g, ' puede cambiar').replace(/\s+/g, ' ')
    expect(norm(nuevo)).toBe(norm(viejo))
    // el DELETE sigue solo owner (o sistema)
    expect(nuevo).toMatch(/if tg_op = 'DELETE' then\s+if v_rol not in \('owner', 'sistema'\) then/)
  })

  it('cada función de la 245 es SECURITY DEFINER con search_path fijo; anon no ejecuta nada', () => {
    const s = sinComentarios(sql)
    const funciones = [...s.matchAll(/create (?:or replace )?function public\.(\w+)\(/g)].map(m => m[1])
    expect(funciones.sort()).toEqual(['_suppliers_cedula', '_suppliers_guarda_pago', '_suppliers_sin_fe_config',
                                      'proveedor_alta', 'proveedor_buscar'])
    for (const f of funciones) {
      const i = s.search(new RegExp(String.raw`function public\.${f}\(`))
      const cab = s.slice(i, s.indexOf('as $$', i))
      expect(cab, f).toMatch(/security definer\s+set search_path = public, pg_temp/)
    }
    expect(s).toMatch(/revoke all on function public\._suppliers_sin_fe_config\(\), public\.proveedor_buscar\(text, integer\),\s+public\.proveedor_alta\([^)]+\)\s+from public, anon, authenticated;/)
    expect(s).not.toMatch(/grant [^;]* to [^;]*anon/)
    expect(s).toMatch(/revoke all on table public\.hacienda_contribuyentes from public, anon, authenticated;/)
    expect(s).toMatch(/create view public\.proveedores_aviso_cuenta_pago with \(security_invoker = true\)/)
  })

  it('la 245 no toca plata ni sagrados, y no sale a internet', () => {
    const s = sinComentarios(sql)
    for (const t of ['cash_movements', 'cash_sessions', 'tip_', 'supplier_credits', 'credit_applications', 'pg_net', 'net.http', 'http_get'])
      expect(s, t).not.toContain(t)
  })

  it('receptor: la búsqueda lo excluye en proveedores, FE y caché; el alta lo rechaza; la FE manda sobre la foto', () => {
    const b = cuerpo(sql, 'proveedor_buscar(')
    expect(b.match(/not in \(select rec\.cedula from rec where rec\.cedula is not null\)/g)?.length).toBe(3)
    const a = cuerpo(sql, 'proveedor_alta(')
    expect(a).toContain("raise exception 'CEDULA_RECEPTOR:")
    // decisión del dueño 10-dic: desactivado no unido → se devuelve, no se duplica ni se reactiva
    expect(a).toMatch(/not s\.is_active and s\.fusionado_en is null[\s\S]*?'accion', 'ya_existe_desactivado'/)
    expect(a).not.toMatch(/set is_active = true/)
    expect(a).toMatch(/if v_ced_fe is not null and v_ced_fe is distinct from v_ced then[\s\S]*?v_ced := v_ced_fe;/)
  })

  it('la batería corre por los cuatro roles, termina en ROLLBACK y espera tantos casos como tiene', () => {
    expect(bateria).toMatch(/\('OW',[\s\S]*\('CO',[\s\S]*\('MA',[\s\S]*\('CA',/)
    expect(bateria.trimEnd().endsWith('rollback;')).toBe(true)
    const casos = bateria.match(/^select '\d\d /gm)?.length ?? 0
    expect(bateria).toContain(`v_esp constant int := ${casos};`)
  })
})
