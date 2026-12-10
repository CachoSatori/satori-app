// Mig 242 — factor de UNA compra, «Es producto, está bien» y FE sin receptor al P&L. Lee la migración y frena:
//   · que la guarda (R13) no tenga el md5 de los cuerpos vigentes (inv_compras_sincronizar de la 226, inv_cola de la 217 y
//     la vista de la 207; leídos también en PROD en solo lectura el 9-dic, ledger 241) o que la vuelta atrás no los deje
//     LETRA POR LETRA;
//   · que los cuerpos nuevos pierdan una línea de los viejos fuera de la lista de cambios A PROPÓSITO (QUITADAS);
//   · que la 242 toque Caja, fe_comprobantes, fe_conciliacion, fe_gastos_por_cuenta o inv_linea_resolver;
//   · permisos (factor de una compra: owner, contador y manager de su local; servicio revisado: owner y contador; sin
//     receptor: aceptar y quitar SOLO owner; tablas solo lectura);
//   · la regla general del receptor distinto (la vista exige receptor_cedula null y el motivo exacto);
//   · que la app llame lo que la base tiene y lea lo que manda.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsearCola } from '../fe/costos'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/242_inv_factor_compra_servicio_revisado_fe_sin_receptor.sql')
const sql226 = leer('supabase/migrations/226_fe_cruce_exacta.sql')
const sql217 = leer('supabase/migrations/217_fe_emisor_gasto.sql')
const sql207 = leer('supabase/migrations/207_fe_cruce_bandeja.sql')
const rollback = leer('scripts/sql/242_rollback.sql')
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')

function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const vista = (t: string) => (t.match(/create (?:or replace )?view public\.fe_comprobantes_pl[\s\S]*?\('normal', 'otro_local'\);/) ?? [''])[0]
const nuevos = cuerpos(sql)
const viejos = { inv_compras_sincronizar: cuerpos(sql226).inv_compras_sincronizar, inv_cola: cuerpos(sql217).inv_cola }
const MD5 = { inv_compras_sincronizar: '11af9493ba403fb82827ecf2b8d15c76', inv_cola: '38e6c4317d9a7d788547e7d9f9b48262' }
const lineas = (s: string) => s.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '')
// líneas de los cuerpos viejos que la 242 cambia A PROPÓSITO (todo lo demás tiene que seguir)
const QUITADAS: Record<keyof typeof MD5, string[]> = {
  inv_compras_sincronizar: [
    '             rg.id as regla_id, rg.producto_id, rg.factor',
    "      v_key := 'fe:' || r.clave || ':' || r.numero_linea || ':r' || r.regla_id;",
    "      v_est := case when v_ult is not null and (v_crc > v_ult * 3 or v_crc * 3 < v_ult) then 'a_confirmar' else 'vigente' end;",
    "              case when v_est = 'a_confirmar' then 'factor: el costo se aleja más de 3 veces del último' end, v_uid);",
  ],
  inv_cola: [
    "                 'regla_unidad', r.unidad)",
    "               join public.inv_productos p on p.id = r.producto_id), '[]'::jsonb),",
  ],
}

describe('mig 242 — guarda (R13) y vuelta atrás', () => {
  it('los cuerpos vigentes del repo tienen el md5 que la guarda espera; la vista de la 207, el suyo', () => {
    for (const f of ['inv_compras_sincronizar', 'inv_cola'] as const) {
      expect(md5(viejos[f])).toBe(MD5[f])
      expect(sql).toMatch(new RegExp(`\\('${f}',\\s+'${MD5[f]}'\\)`))
    }
    expect(sql).toContain("if md5(pg_get_viewdef('public.fe_comprobantes_pl'::regclass)) is distinct from '73661de5ca35c8d79c9a98eeaeb07f7b' then")
    expect(sql).toContain("raise exception '242: public.% no es la de la 226/217 (md5 distinto): se para sin tocar nada', o;")
  })
  it('reemplaza SOLO inv_compras_sincronizar, inv_cola y la vista; no toca Caja, fe_comprobantes, conciliación, gastos ni el resolver', () => {
    expect(Object.keys(nuevos).sort()).toEqual([
      '_fe_sin_receptor_motivo_ok', '_inv_factor_compra_regla_baja', 'fe_sin_receptor', 'fe_sin_receptor_aceptar', 'fe_sin_receptor_quitar', 'inv_cola',
      'inv_compras_sincronizar', 'inv_movimiento_factor_compra', 'inv_servicio_producto_revisar'])
    const codigo = sql.replace(/--.*$/gm, '')
    expect(codigo).not.toMatch(/function public\.(fe_conciliacion|fe_gastos_por_cuenta|inv_linea_resolver|fe_ingestar)\(/)
    expect(codigo).not.toMatch(/\bcash_movements\b/)
    expect(codigo).not.toMatch(/update\s+public\.fe_comprobantes\b|insert\s+into\s+public\.fe_comprobantes\b/i)
    expect(codigo).not.toMatch(/\b(delete\s+from|truncate|drop\s+table|alter\s+table\s+public\.(inv_movimientos|fe_lineas|fe_comprobantes|documents|cash_))/i)
  })
  it('la vuelta atrás deja los dos cuerpos y la vista LETRA POR LETRA, frena si el vivo no es el de la 242 y conserva las tablas', () => {
    const rb = cuerpos(rollback)
    expect(rb.inv_compras_sincronizar).toBe(viejos.inv_compras_sincronizar)
    expect(rb.inv_cola).toBe(viejos.inv_cola)
    expect(vista(rollback).replace('create or replace view', 'create view')).toBe(vista(sql207))
    expect(rollback).toContain(`('inv_compras_sincronizar', '${md5(nuevos.inv_compras_sincronizar)}')`)
    expect(rollback).toContain(`('inv_cola',                '${md5(nuevos.inv_cola)}')`)
    expect(rollback).toMatch(/^begin;$/m)
    expect(rollback).toMatch(/^commit;$/m)
    for (const f of ['fe_sin_receptor_quitar', 'fe_sin_receptor_aceptar', 'fe_sin_receptor', '_fe_sin_receptor_motivo_ok',
                     'inv_servicio_producto_revisar', 'inv_movimiento_factor_compra']) {
      expect(rollback).toContain(`drop function public.${f}(`)
    }
    expect(rollback).not.toMatch(/drop table/i)   // conserva las decisiones de personas
    // ronda 2: antes de restaurar, la compra con factor propio vuelve «a confirmar» con la regla (la 226 no la revive sola)
    expect(rollback).toContain("set estado = 'a_confirmar', motivo_estado = 'factor: vuelta atrás de la 242 (vuelve con el factor de la regla)'")
    expect(rollback).toContain("update public.inv_factor_compra f set vigente = false, baja_en = now(), motivo_baja = 'vuelta atrás de la 242' where f.vigente;")
    expect(rollback.indexOf("set estado = 'a_confirmar'")).toBeLessThan(rollback.indexOf('-- ── inv_compras_sincronizar (226) ──'))
    expect(rollback).toContain('drop trigger if exists trg_inv_factor_compra_regla_baja on public.inv_linea_producto;')
    // la vista se restaura ANTES de sacar la función que usa
    expect(rollback.indexOf('create or replace view public.fe_comprobantes_pl')).toBeLessThan(rollback.indexOf('drop function public._fe_sin_receptor_motivo_ok('))
  })
})

describe('mig 242 — el resto de los cuerpos queda igual', () => {
  for (const f of ['inv_compras_sincronizar', 'inv_cola'] as const) {
    it(`${f}: toda línea del cuerpo viejo sigue en la 242, salvo las QUITADAS`, () => {
      const n = new Set(lineas(nuevos[f]))
      expect(lineas(viejos[f]).filter(l => !n.has(l))).toEqual(QUITADAS[f])
    })
  }
  it('la vista: la 207 + la rama sin receptor (local de la decisión, receptor null, sin local, motivo exacto)', () => {
    const v = vista(sql).replace(/\s+/g, ' ')
    expect(v).toContain('coalesce(k.location_destino, c.location_id, s.location_id) as location_id')
    expect(v).toContain("on s.vigente and s.cedula = c.emisor_cedula and c.estado_parseo = 'receptor_distinto' and c.receptor_cedula is null and c.location_id is null")
    expect(v).toContain("where (c.estado_parseo = 'ok' or (s.id is not null and public._fe_sin_receptor_motivo_ok(c.motivo)))")
    for (const l of ["and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito')",
                     "and not exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado')",
                     "and coalesce(k.clase, 'normal') in ('normal', 'otro_local');"]) expect(v).toContain(l)
    expect(sql).toContain('create or replace view public.fe_comprobantes_pl with (security_invoker = true) as')
  })
  it('el motivo aceptable: «sin cédula del receptor» y a lo sumo «emisor no conocido…» (los textos EXACTOS de la ingesta)', () => {
    const f = nuevos._fe_sin_receptor_motivo_ok
    expect(f).toContain("'sin cédula del receptor' = any (string_to_array(p_motivo, ' · '))")
    expect(f).toContain("where u.x not in ('sin cédula del receptor', 'emisor no conocido (cédula sin cargar en emisores conocidos)')")
    expect(leer('src/shared/fe/parseFe.ts')).toContain("motivos.push('sin cédula del receptor')")
    expect(leer('supabase/migrations/203_fe_emisor_recordar.sql')).toContain("'emisor no conocido (cédula sin cargar en emisores conocidos)'")
  })
  it('sincronizar: el factor de esa compra solo con ESA regla y esa línea; entra vigente; la llave lleva «:p»', () => {
    const s = nuevos.inv_compras_sincronizar.replace(/\s+/g, ' ')
    expect(s).toContain("left join public.inv_factor_compra fc on fc.vigente and fc.regla_id = rg.id and fc.origen_linea = 'fe:' || lin.clave || ':' || lin.numero_linea")
    expect(s).toContain('coalesce(fc.factor, rg.factor) as factor, fc.id as fc_id')
    expect(s).toContain("coalesce(':p' || r.fc_id, '')")
    expect(s).toContain("v_est := case when r.fc_id is not null then 'vigente'")
  })
})

describe('mig 242 — permisos', () => {
  it('públicas: revoke de public/anon/authenticated y execute solo a authenticated; tablas solo lectura', () => {
    for (const f of ['inv_movimiento_factor_compra(uuid, numeric, text)', 'inv_servicio_producto_revisar(uuid, text)', 'fe_sin_receptor()',
                     'fe_sin_receptor_aceptar(text, text, text, text)', 'fe_sin_receptor_quitar(uuid, text)', '_fe_sin_receptor_motivo_ok(text)']) {
      expect(sql).toContain(`revoke all on function public.${f} from public, anon, authenticated;`)
      expect(sql).toContain(`grant execute on function public.${f} to authenticated;`)
    }
    for (const t of ['inv_factor_compra', 'inv_servicio_producto_revisado', 'fe_emisor_sin_receptor']) {
      expect(sql).toContain(`alter table public.${t} enable row level security;`)
      expect(sql).toContain(`grant select on table public.${t} to authenticated;`)
      expect(sql).not.toMatch(new RegExp(`grant (insert|update|delete|all)[^;]*${t}`))
    }
    for (const f of ['inv_movimiento_factor_compra', 'inv_servicio_producto_revisar', 'fe_sin_receptor', 'fe_sin_receptor_aceptar', 'fe_sin_receptor_quitar']) {
      expect(sql).toMatch(new RegExp(`create function public\\.${f}\\([^)]*\\)\\s*returns jsonb\\s*language plpgsql\\s*(volatile|stable)\\s*security definer\\s*set search_path = public, pg_temp`))
    }
  })
  it('ronda 2: la regla que deja de estar vigente da de baja su factor de una compra (trigger), sin execute para nadie', () => {
    expect(sql).toContain('after update of vigente on public.inv_linea_producto')
    expect(sql).toContain('for each row when (old.vigente and not new.vigente)')
    expect(sql).toContain('revoke all on function public._inv_factor_compra_regla_baja() from public, anon, authenticated;')
    expect(sql).not.toContain('grant execute on function public._inv_factor_compra_regla_baja')
  })
  it('ronda 2: aceptar no pisa un gasto por proveedor ajeno y cuenta solo lo que entra a la vista', () => {
    expect(nuevos.fe_sin_receptor_aceptar).toContain('if found and v_g.cuenta_pl <> v_cta and v_g.id is distinct from v_prev.gasto_id then')
    expect(nuevos.fe_sin_receptor_aceptar).toContain('left join public.fe_comprobantes_pl v on v.id = c.id')
    expect(nuevos.fe_sin_receptor).toContain("r.mensaje = 'rechazado'")
  })
  it('roles: factor de una compra como «El factor está bien»; servicio revisado owner/contador; sin receptor SOLO owner', () => {
    expect(nuevos.inv_movimiento_factor_compra).toContain('public._fe_puede_local(v_m.location_id)')
    expect(nuevos.inv_movimiento_factor_compra).toContain("v_m.estado is distinct from 'a_confirmar' or v_m.origen is distinct from 'fe'")
    expect(nuevos.inv_servicio_producto_revisar).toContain("v_rol not in ('owner', 'contador')")
    expect(nuevos.fe_sin_receptor_aceptar).toContain("v_rol is distinct from 'owner'")
    expect(nuevos.fe_sin_receptor_quitar).toContain("v_rol is distinct from 'owner'")
    expect(nuevos.fe_sin_receptor).toContain("v_rol not in ('owner', 'contador')")
    expect(nuevos.fe_sin_receptor_aceptar).toContain("c.tipo <> 'costo_ventas'")
  })
})

describe('mig 242 — la app y la base', () => {
  it('servicios_producto trae regla_id; la app lo lee (base vieja: null, sin botón)', () => {
    expect(nuevos.inv_cola).toContain("'regla_unidad', r.unidad, 'regla_id', r.id)")
    const c = parsearCola({ servicios_producto: [{ location_id: 'l', proveedor: '3101000000', regla_unidad: 'unid', regla_id: 'rg' }] })
    expect(c.servicios_producto[0].regla_id).toBe('rg')
    expect(parsearCola({ servicios_producto: [{ location_id: 'l', proveedor: '3101000000', regla_unidad: 'unid' }] }).servicios_producto[0].regla_id).toBeNull()
  })
  it('cada rpc nueva y sus parámetros existen en la 242', () => {
    const api = leer('src/shared/api/invCompras.ts') + leer('src/shared/api/feSinReceptor.ts')
    const llamadas = [...api.matchAll(/rpc\('(inv_movimiento_factor_compra|inv_servicio_producto_revisar|fe_sin_receptor\w*)', \{([^}]*)\}/g)]
    expect(llamadas.map(l => l[1]).sort()).toEqual(['fe_sin_receptor', 'fe_sin_receptor_aceptar', 'fe_sin_receptor_quitar',
                                                     'inv_movimiento_factor_compra', 'inv_servicio_producto_revisar'])
    for (const [, fn, args] of llamadas) {
      const i = sql.indexOf(`create function public.${fn}(`)
      expect(i, fn).toBeGreaterThan(-1)
      const firma = sql.slice(i, sql.indexOf(')', sql.indexOf('(', i) + 1))
      for (const p of [...args.matchAll(/(p_\w+):/g)].map(m => m[1])) expect(firma, `${fn}.${p}`).toContain(p)
    }
  })
  it('número registrado: 242 en migraciones-reservadas.json, con su vuelta atrás y su batería', () => {
    const j = JSON.parse(leer('supabase/migraciones-reservadas.json'))
    expect(j.asignadas['242']).toMatchObject({ nombre: 'inv_factor_compra_servicio_revisado_fe_sin_receptor', bloque: 'operacion2' })
    expect(fs.existsSync(path.join(raiz, 'scripts/sql/242_pruebas.sql'))).toBe(true)
    expect(fs.existsSync(path.join(raiz, 'scripts/sql/242_pruebas.py'))).toBe(true)
  })
})
