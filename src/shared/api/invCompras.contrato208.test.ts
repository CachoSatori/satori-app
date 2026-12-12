// Mig 208 — compras F3-mín. Lee la migración (patrón de contrato207) y frena:
//   · que la app lea un campo que la base no manda (el dato se perdería en silencio);
//   · que la app llame una función o un parámetro que la 208 no define (la llamada fallaría en prod);
//   · que la 208 escriba la Caja, la Bandeja, F1 o F2 (principio 1 de la spec), o el inventario viejo;
//   · que una tabla nueva quede escribible por la API (salvo el plan de cuentas) o una función ejecutable por anon;
//   · que inv_movimientos acepte otro tipo que compra/nc (F4/F5 no se activan acá);
//   · que la vuelta atrás se olvide de algo que la 208 crea.
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/208_compras_f3_lineas_costos.sql'), 'utf8')
const rollback = fs.readFileSync(path.join(raiz, 'scripts/sql/208_rollback.sql'), 'utf8')
const costosTs = fs.readFileSync(path.join(raiz, 'src/shared/fe/costos.ts'), 'utf8')
const api = fs.readFileSync(path.join(raiz, 'src/shared/api/invCompras.ts'), 'utf8')
const codigo = sql.replace(/--.*$/gm, '')

const cuerpo = (fn: string) => {
  const i = codigo.indexOf(`create function public.${fn}(`)
  expect(i, `falta ${fn}`).toBeGreaterThan(-1)
  return codigo.slice(i, codigo.indexOf('$function$;', i))
}
const parser = (nombre: string) => costosTs.slice(costosTs.indexOf(`export function ${nombre}(`), costosTs.indexOf('\n}\n', costosTs.indexOf(`export function ${nombre}(`)))
const leidos = (src: string, pref: string) => [...new Set([...src.matchAll(new RegExp(`\\b${pref}\\.([a-z_0-9]+)`, 'g'))].map(m => m[1]))]

describe('mig 208 — la app lee solo campos que la base manda', () => {
  it('inv_cola: grupos (g.), fotos (f.), a confirmar (m.), productos (p.), cuentas (c.), sin cantidad (s.), antecedentes (a.)', () => {
    // la 211 reemplaza inv_cola y SUMA campos y listas (clase, unidad_fe, sin_fecha, costo_cero, servicios_producto)
    const c211 = fs.readFileSync(path.join(raiz, 'supabase/migrations/211_fe_servicios_clasificador.sql'), 'utf8').replace(/--.*$/gm, '')
    const i211 = c211.indexOf('create or replace function public.inv_cola(')
    // la 242 suma regla_id a servicios_producto (contrato en invCompras.contrato242.test.ts)
    const c242 = fs.readFileSync(path.join(raiz, 'supabase/migrations/242_inv_factor_compra_servicio_revisado_fe_sin_receptor.sql'), 'utf8').replace(/--.*$/gm, '')
    const i242 = c242.indexOf('create or replace function public.inv_cola(')
    // la 262 suma supplier_id y proveedor_ficha a fotos y las listas reglas_foto (contrato en invCompras.contrato262.test.ts)
    const c262 = fs.readFileSync(path.join(raiz, 'supabase/migrations/262_inv_foto_regla_proveedor.sql'), 'utf8').replace(/--.*$/gm, '')
    const i262 = c262.indexOf('create or replace function public.inv_cola(')
    const body = cuerpo('inv_cola') + c211.slice(i211, c211.indexOf('$function$;', i211)) + c242.slice(i242, c242.indexOf('$function$;', i242))
      + c262.slice(i262, c262.indexOf('$function$;', i262))
    const p = parser('parsearCola') + parser('parsearSinCantidad')
    for (const pref of ['g', 'f', 'm', 'p', 'c', 's', 'a']) {
      const campos = leidos(p, pref)
      expect(campos.length, pref).toBeGreaterThan(1)
      for (const k of campos) expect(body, `inv_cola no manda '${k}' (${pref}.)`).toContain(`'${k}'`)
    }
  })
  it('inv_costos y inv_avisos_precio', () => {
    // la 222 reemplaza inv_costos y SUMA unidad_base, contenido_base y costo_base (contrato en invCompras.contrato222.test.ts)
    const de222 = new Set(['unidad_base', 'contenido_base'])
    for (const k of leidos(parser('parsearCostos'), 'p').filter(k => !de222.has(k))) expect(cuerpo('inv_costos'), k).toContain(`'${k}'`)
    for (const k of leidos(parser('parsearAvisos'), 'a')) expect(cuerpo('inv_avisos_precio'), k).toContain(`'${k}'`)
  })
  it('cada rpc y cada parámetro que llama la app existen en la 208 (o en la 222: contenido, invCompras.contrato222.test.ts; o en la 224: reasignar, invCompras.contrato224.test.ts; o en la 229; o en la 242)', () => {
    const de222 = new Set(['inv_contenido_pendientes', 'inv_producto_contenido'])
    const de229 = new Set(['inv_producto_editar', 'inv_lote_aceptar', 'inv_lote_deshacer'])   // invCompras.contrato229.test.ts
    const de242 = new Set(['inv_movimiento_factor_compra', 'inv_servicio_producto_revisar'])   // invCompras.contrato242.test.ts
    const de262 = new Set(['inv_foto_regla_crear', 'inv_foto_regla_quitar', 'inv_foto_reglas_aplicar'])   // invCompras.contrato262.test.ts
    const llamadas = [...api.matchAll(/rpc\('(\w+)', \{([^}]*)\}/g)].filter(([, fn]) => !fn.startsWith('inv_producto_reasign') && !de222.has(fn) && !de229.has(fn) && !de242.has(fn) && !de262.has(fn))
    expect(llamadas.length).toBeGreaterThanOrEqual(10)
    for (const [, fn, args] of llamadas) {
      const firma = codigo.slice(codigo.indexOf(`create function public.${fn}(`), codigo.indexOf(')\nreturns', codigo.indexOf(`create function public.${fn}(`)))
      expect(firma, `falta ${fn}`).not.toBe('')
      for (const [, p] of args.matchAll(/(p_\w+):/g)) expect(firma, `${fn} no tiene ${p}`).toContain(p)
    }
  })
})

describe('mig 208 — solo lectura sobre Caja, Bandeja, F1, F2 y el inventario viejo', () => {
  it('ninguna escritura sobre esas tablas', () => {
    const tablas = ['cash_movements', 'cash_sessions', 'documents', 'fe_comprobantes', 'fe_lineas', 'fe_respuestas', 'fe_receptores',
      'fe_emisores_conocidos', 'fe_cruces', 'fe_clasificaciones', 'fe_pago_grupos', 'fe_emisor_proveedor', 'proveedor_compras_config',
      'suppliers', 'finance_accounts', 'ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices']
    for (const t of tablas) {
      expect(codigo, `escribe ${t}`).not.toMatch(new RegExp(`(insert\\s+into|update|delete\\s+from)\\s+public\\.${t}\\b`, 'i'))
      expect(codigo, `cambia ${t}`).not.toMatch(new RegExp(`alter\\s+table\\s+public\\.${t}\\b`, 'i'))
    }
  })
  it('no reemplaza ninguna función existente (R13)', () => {
    expect(codigo).not.toMatch(/create\s+or\s+replace/i)
  })
})

describe('mig 208 — permisos y ledger', () => {
  const tablas = ['pl_cuentas', 'inv_productos', 'inv_linea_producto', 'fe_linea_cuenta', 'inv_foto_lineas', 'inv_movimientos', 'inv_avisos_vistos']
  it('cada tabla: RLS encendida y revoke a public, anon y authenticated', () => {
    for (const t of tablas) expect(codigo, t).toMatch(new RegExp(`alter table public\\.${t}\\s+enable row level security`))
    const rev = codigo.slice(codigo.indexOf('revoke all on table public.pl_cuentas'), codigo.indexOf('from public, anon, authenticated;', codigo.indexOf('revoke all on table public.pl_cuentas')))
    for (const t of tablas) expect(rev, t).toContain(`public.${t}`)
  })
  it('por la API solo se escribe el plan de cuentas (owner y contador); el resto, solo por funciones', () => {
    const grants = [...codigo.matchAll(/grant\s+(insert|update|delete)[\s\S]*?on table public\.(\w+)/gi)].map(m => m[2])
    expect([...new Set(grants)]).toEqual(['pl_cuentas'])
  })
  it('cada función: SECURITY DEFINER con search_path fijo, y anon sin execute', () => {
    const fns = [...codigo.matchAll(/create function public\.(\w+)\(([^)]*)\)/g)]
    expect(fns.length).toBe(16)
    for (const [, fn] of fns) {
      const b = cuerpo(fn)
      expect(b, fn).toContain('set search_path = public, pg_temp')
      expect(codigo, fn).toMatch(new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon`))
      if (fn.startsWith('inv_')) expect(b, fn).toContain('security definer')
    }
  })
  it('F3-mín: el ledger acepta solo compra y nc (nada de conteo, merma ni consumo teórico)', () => {
    expect(codigo).toContain("tipo               text        not null check (tipo in ('compra', 'nc'))")
  })
  it('el ledger solo cambia de estado: disparador before update or delete, y TRUNCATE frenado', () => {
    expect(codigo).toMatch(/create trigger trg_inv_movimientos_solo_estado before update or delete on public\.inv_movimientos/)
    expect(codigo).toMatch(/create trigger trg_inv_movimientos_sin_truncate before truncate on public\.inv_movimientos/)
  })
  it('«hoy» es Costa Rica en costos, avisos y cola', () => {
    for (const fn of ['inv_costos', 'inv_avisos_precio', 'inv_cola']) {
      expect(cuerpo(fn)).toContain("v_hoy date := (now() at time zone 'America/Costa_Rica')::date;".replace('v_hoy date', fn === 'inv_cola' ? 'v_hoy  date' : 'v_hoy date'))
    }
  })
})

describe('mig 208 — vuelta atrás', () => {
  it('borra cada tabla y función que crea', () => {
    for (const [, t] of codigo.matchAll(/create table public\.(\w+)/g)) expect(rollback, t).toContain(`drop table if exists public.${t};`)
    for (const [, f] of codigo.matchAll(/create function public\.(\w+)\(/g)) expect(rollback, f).toContain(`drop function if exists public.${f}(`)
  })
})
