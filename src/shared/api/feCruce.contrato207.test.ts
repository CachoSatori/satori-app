// Mig 207 — compras F2 (cruce factura electrónica ↔ Bandeja ↔ pago). Lee la migración (patrón de contrato199/203) y frena:
//   · que la app lea un campo que fe_conciliacion no manda (el dato se perdería en silencio y la pantalla diría «—»);
//   · que la 207 escriba la Caja, la Bandeja o las tablas de F1 (principio 1 de la spec: solo lectura);
//   · que una tabla nueva quede escribible por la API más allá de lo que escribe el owner, o una función ejecutable por anon;
//   · que la vuelta atrás se olvide de algo que la 207 crea;
//   · que reemplace una función de F1 (R13: no se toca lo que ya está en prod).
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const raiz = path.resolve(__dirname, '../../..')
const sql = fs.readFileSync(path.join(raiz, 'supabase/migrations/207_fe_cruce_bandeja.sql'), 'utf8')
const rollback = fs.readFileSync(path.join(raiz, 'scripts/sql/207_rollback.sql'), 'utf8')
const cruceTs = fs.readFileSync(path.join(raiz, 'src/shared/fe/cruce.ts'), 'utf8')
const parser = cruceTs.slice(cruceTs.indexOf('export function parsearConciliacion('), cruceTs.indexOf('export type Tono'))
const codigo = sql.replace(/--.*$/gm, '')
const plano = (s: string) => s.replace(/\s+/g, ' ')

const cuerpoConciliacion = (() => {
  const i = codigo.indexOf('create function public.fe_conciliacion(')
  return codigo.slice(i, codigo.indexOf('$function$;', i))
})()
// la 211 reemplaza fe_conciliacion y SUMA campos (servicio, historicas_posibles, historica): un campo que lee la app
// tiene que salir de la 207 o de la 211 (el cuerpo vigente; lo cuida feServicios.contrato211.test.ts)
const cuerpo211 = (() => {
  const c = fs.readFileSync(path.join(raiz, 'supabase/migrations/211_fe_servicios_clasificador.sql'), 'utf8').replace(/--.*$/gm, '')
  const i = c.indexOf('create or replace function public.fe_conciliacion(')
  return c.slice(i, c.indexOf('$function$;', i))
})()
// la 212 suma nc_efecto, nc_vinculo, nc_origen, factura_ref y saldo_a_favor (lo cuida feNotas.contrato212.test.ts)
const cuerpo212 = (() => {
  const c = fs.readFileSync(path.join(raiz, 'supabase/migrations/212_fe_nc_referencia.sql'), 'utf8').replace(/--.*$/gm, '')
  const i = c.indexOf('create or replace function public.fe_conciliacion(')
  return c.slice(i, c.indexOf('$function$;', i))
})()

// la 216 suma clave_ignorada, clave_parecida y cruce_exacta_auto (lo cuida feCruce.contrato216.test.ts)
const cuerpo216 = (() => {
  const c = fs.readFileSync(path.join(raiz, 'supabase/migrations/216_fe_cruce_reglas_exacta.sql'), 'utf8').replace(/--.*$/gm, '')
  const i = c.indexOf('create or replace function public.fe_conciliacion(')
  return c.slice(i, c.indexOf('$function$;', i))
})()

// la 273 suma monto_fuente (y candidatos[].por_pago): el cuerpo vigente
const cuerpo273 = (() => {
  const c = fs.readFileSync(path.join(raiz, 'supabase/migrations/273_fe_cruce_monto_del_pago.sql'), 'utf8').replace(/--.*$/gm, '')
  const i = c.indexOf('create or replace function public.fe_conciliacion(')
  return c.slice(i, c.indexOf('$function$;', i))
})()

describe('mig 207 — forma de fe_conciliacion (la app la lee por nombre de campo)', () => {
  // los campos que lee parsearConciliacion: c.xxx (comprobante), d.xxx (recepción), r.xxx (raíz)
  const leidos = (pref: string) => [...new Set([...parser.matchAll(new RegExp(`\\b${pref}\\.([a-z_]+)`, 'g'))].map(m => m[1]))]
  it('cada campo del comprobante que lee la app sale de la base', () => {
    const campos = leidos('c')
    expect(campos.length).toBeGreaterThan(25)
    for (const k of campos) expect(cuerpoConciliacion + cuerpo211 + cuerpo212 + cuerpo216 + cuerpo273, `falta '${k}'`).toContain(`'${k}', `)
  })
  it('cada campo de la recepción que lee la app sale de la base', () => {
    const campos = leidos('d')
    expect(campos.length).toBeGreaterThan(14)
    // `cedula_foto` lo suma la 260 (#537). Mientras la 260 no esté en el repo, la app lo lee como opcional (`'cedula_foto' in d`)
    const m260 = path.join(raiz, 'supabase/migrations/260_fe_cruce_cedula_del_pago.sql')
    const cuerpo260 = fs.existsSync(m260) ? fs.readFileSync(m260, 'utf8').replace(/--.*$/gm, '') : ''
    expect(parser).toContain("'cedula_foto' in d")
    for (const k of campos) {
      if (k === 'cedula_foto' && !cuerpo260) continue
      expect(cuerpoConciliacion + cuerpo211 + cuerpo212 + cuerpo216 + cuerpo260, `falta '${k}'`).toContain(`'${k}', `)
    }
  })
  it('raíz: hoy, rol, avisos_locales, comprobantes, recepciones', () => {
    for (const k of ['hoy', 'rol', 'avisos_locales', 'comprobantes', 'recepciones']) expect(cuerpoConciliacion).toContain(`'${k}', `)
  })
  it('cada estado que manda la base lo conoce la app (si no, la app lo mostraría como «Para revisar»)', () => {
    const estados = ['conciliada', 'montos_distintos', 'espera_recepcion', 'fe_sin_recepcion', 'para_revisar', 'anulada_nc',
      'descartada', 'rechazada_hacienda', 'excluida', 'falta_fe', 'falta_fe_vencida', 'recibo_sin_fe']
    for (const e of estados) {
      expect(cuerpoConciliacion).toContain(`'${e}'`)
      expect(cruceTs).toContain(`'${e}'`)
    }
  })
  it('«hoy» es Costa Rica', () => {
    expect(cuerpoConciliacion).toContain("v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;")
  })
})

describe('mig 207 — solo lectura sobre la Caja, la Bandeja y F1 (spec §3, principio 1)', () => {
  it('ninguna escritura sobre cash_movements, documents ni tablas fe_* de F1', () => {
    const tablas = ['cash_movements', 'cash_sessions', 'documents', 'fe_comprobantes', 'fe_lineas', 'fe_respuestas',
      'fe_receptores', 'fe_emisores_conocidos', 'fe_comprobante_versiones', 'fe_ingesta_bitacora', 'suppliers']
    for (const t of tablas) {
      expect(codigo, `escribe ${t}`).not.toMatch(new RegExp(`(insert\\s+into|update|delete\\s+from)\\s+public\\.${t}\\b`, 'i'))
      expect(codigo, `cambia ${t}`).not.toMatch(new RegExp(`alter\\s+table\\s+public\\.${t}\\b`, 'i'))
    }
  })
  it('no reemplaza funciones existentes (todo es create function nuevo)', () => {
    expect(codigo).not.toMatch(/create\s+or\s+replace/i)
  })
})

describe('mig 207 — permisos', () => {
  it('a authenticated: select de las tablas y escritura solo de la configuración que corrige el owner', () => {
    const grants = [...codigo.matchAll(/grant ([^;]+) to authenticated;/g)].map(m => plano(m[1]))
    expect(grants).toEqual([
      'select on table public.fe_emisor_proveedor, public.proveedor_compras_config, public.compras_avisos_local, public.fe_cruces, public.fe_clasificaciones, public.fe_pago_grupos',
      'insert (cedula, supplier_id, activo), update (supplier_id, activo) on table public.fe_emisor_proveedor',
      'insert (supplier_id, location_id, emite_fe, ventana_antes, ventana_despues, margen_pct, margen_min, dias_pedido, demora_dias), update (emite_fe, ventana_antes, ventana_despues, margen_pct, margen_min, dias_pedido, demora_dias) on table public.proveedor_compras_config',
      'insert (location_id, avisos_manager), update (avisos_manager) on table public.compras_avisos_local',
      'select on public.fe_comprobantes_pl',
      'execute on function public.fe_num(text)',
      'execute on function public.fe_conciliacion(text, integer)',
      'execute on function public.fe_cruce_resolver(uuid, text, uuid, integer, text)',
      'execute on function public.fe_cruce_deshacer(uuid, text)',
      'execute on function public.fe_reclasificar(uuid, text, text, text)',
      'execute on function public.fe_pago_grupo_confirmar(uuid, uuid[])',
      'execute on function public.fe_pago_grupo_deshacer(uuid, text)',
    ])
  })
  it('las tablas de decisiones (cruces, clases, grupos) no se escriben por la API: solo por sus funciones', () => {
    for (const t of ['fe_cruces', 'fe_clasificaciones', 'fe_pago_grupos']) {
      expect(codigo).not.toMatch(new RegExp(`grant (insert|update|delete)[^;]*public\\.${t}\\b`))
      expect(codigo).not.toMatch(new RegExp(`create policy \\w+ on public\\.${t}\\s+for (insert|update|delete|all)`))
    }
  })
  it('anon no ejecuta nada; las auxiliares de rol no las ejecuta nadie por la API; todas son security definer con search_path fijo', () => {
    expect(codigo).not.toMatch(/to\s+(anon|public)\s*;/)
    for (const f of ['_fe_rol_compras()', '_fe_puede_local(text)']) {
      expect(codigo).toContain(`revoke all on function public.${f} from public, anon, authenticated;`)
    }
    const funciones = [...codigo.matchAll(/create function public\.(\w+)\(([\s\S]*?)\$function\$/g)]
    expect(funciones.length).toBe(9)
    for (const m of funciones) expect(m[2], m[1]).toContain('set search_path = public, pg_temp')
    for (const f of ['fe_conciliacion', 'fe_cruce_resolver', 'fe_cruce_deshacer', 'fe_reclasificar', 'fe_pago_grupo_confirmar', 'fe_pago_grupo_deshacer']) {
      const m = funciones.find(x => x[1] === f)!
      expect(m[2], f).toContain('security definer')
    }
  })
  it('reclasificar: solo owner y contador · resolver y agrupar: owner, contador y manager de su local', () => {
    expect(plano(codigo)).toContain("if v_rol is null or v_rol not in ('owner', 'contador') then raise exception 'Solo el owner y el contador reclasifican comprobantes' using errcode = '42501';")
    expect(plano(codigo)).toContain("(select public.get_my_role())::text in ('owner', 'contador', 'manager')")
    expect(plano(codigo)).toContain("when 'manager' then p_local is not null and public.puede_ver_local(p_local)")
  })
  it('el aviso al manager arranca apagado (§12.1)', () => {
    expect(codigo).toContain('avisos_manager  boolean     not null default false,')
  })
})

describe('mig 207 — vuelta atrás', () => {
  it('207_rollback.sql saca todo lo que la 207 crea', () => {
    const tablas = [...codigo.matchAll(/create table public\.(\w+)/g)].map(m => m[1])
    const funciones = [...codigo.matchAll(/create function public\.(\w+)\(/g)].map(m => m[1])
    expect(tablas).toHaveLength(6)
    for (const t of tablas) expect(rollback).toContain(`drop table if exists public.${t};`)
    for (const f of funciones) expect(rollback).toMatch(new RegExp(`drop function if exists public\\.${f}\\(`))
    expect(rollback).toContain('drop view if exists public.fe_comprobantes_pl;')
  })
  it('no toca F1, la Bandeja ni la Caja', () => {
    expect(rollback.replace(/--.*$/gm, '')).not.toMatch(/fe_comprobantes\b|documents|cash_movements|fe_emisores_conocidos/)
  })
})
