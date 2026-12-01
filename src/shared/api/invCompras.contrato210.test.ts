// Mig 210 — rendimiento de inv_compras_sincronizar (lo llama inv_linea_resolver) e inv_avisos_precio (ronda 2).
// Lee la migración y frena:
//   · que la 210 reemplace la función desde otra versión (R13: la guarda tiene el md5 de la 208, medido en prod y
//     staging el 30-nov) o que la vuelta atrás no deje el cuerpo de la 208 tal cual;
//   · que el cuerpo nuevo cambie algo FUERA de los dos bloques marcados «210» (el resto, letra por letra);
//   · que la llave se vuelva a calcular por cada par regla × línea (lo que pasaba el statement_timeout de 8 s);
//   · que la 210 toque otra cosa (tablas, índices, resolver, permisos distintos).
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/210_inv_costos_rendimiento.sql')
const sql208 = leer('supabase/migrations/208_compras_f3_lineas_costos.sql')
const rollback = leer('scripts/sql/210_rollback.sql')
const sinComentarios = (s: string) => s.replace(/--.*$/gm, '')
const plano = (s: string) => s.replace(/\s+/g, ' ')
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')
const MD5_208 = '6ca4ff661d71ce34ab0521a180b20783'
const MD5_AVISOS_208 = '1d804c8448c4d97e3bb69ee4118e5db1'

function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const c208 = cuerpos(sql208).inv_compras_sincronizar
const c210 = cuerpos(sql).inv_compras_sincronizar
const cRb = cuerpos(rollback).inv_compras_sincronizar
const a208 = cuerpos(sql208).inv_avisos_precio
const a210 = cuerpos(sql).inv_avisos_precio
const aRb = cuerpos(rollback).inv_avisos_precio
const sinLineasComentario = (t: string) => t.replace(/^\s*--.*\n/gm, '')

// los dos bloques que cambia la 210: la consulta del bucle y el «fuera»
const BUCLE = / {4}for r in\n[\s\S]*?\n {4}loop\n/
const FUERA = / {5}where m\.location_id = v_loc and m\.origen = 'fe' and m\.estado <> 'reemplazado'[\s\S]*?;\n/

describe('mig 210 — guarda y vuelta atrás', () => {
  it('el cuerpo de la 208 en el repo tiene el md5 que la guarda espera (el medido en prod y staging)', () => {
    expect(md5(c208)).toBe(MD5_208)
    expect(sql).toContain(`is distinct from '${MD5_208}' then`)
    expect(sql).toContain("raise exception '210: public.inv_compras_sincronizar no es la de la 208 (md5 distinto): se para sin tocar nada'")
  })
  it('la vuelta atrás deja el cuerpo de la 208 tal cual y en una transacción', () => {
    expect(cRb).toBe(c208)
    expect(md5(cRb)).toBe(MD5_208)
    expect(rollback).toMatch(/^begin;$/m)
    expect(rollback).toMatch(/^commit;$/m)
  })
  it('después de la 210 la guarda frena una segunda corrida (el md5 nuevo es otro)', () => {
    expect(md5(c210)).not.toBe(MD5_208)
  })
})

describe('mig 210 — el resto del cuerpo queda letra por letra', () => {
  it('fuera de los dos bloques marcados, el cuerpo de la 210 es el de la 208', () => {
    const sacar = (s: string) => s.replace(BUCLE, '<<BUCLE>>').replace(FUERA, '<<FUERA>>')
    expect(sinLineasComentario(sacar(c210))).toBe(sinLineasComentario(sacar(c208)))
  })
  it('la consulta del bucle devuelve las mismas columnas, con los mismos nombres, en el mismo orden de filas', () => {
    const bucle = plano(c210.match(BUCLE)![0])
    for (const col of ['lin.cid', 'lin.clave', 'lin.tipo', 'lin.moneda', 'lin.tipo_cambio', 'lin.emisor_cedula', 'lin.fecha,',
      'as emisor_nombre', 'lin.numero_linea', 'lin.cantidad', 'lin.unidad', 'lin.unidad_comercial', 'lin.sub', 'lin.imp',
      'rg.id as regla_id', 'rg.producto_id', 'rg.factor']) expect(bucle, col).toContain(col)
    expect(bucle).toContain('order by lin.fecha_emision, lin.clave, lin.numero_linea loop')
    expect(plano(c208.match(BUCLE)![0])).toContain('order by c.fecha_emision, c.clave, l.numero_linea loop')
    // mismos filtros que la 208
    for (const f of ["c.location_id = v_loc and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito')",
      'and c.emisor_cedula is not null', 'and l.cantidad > 0 and coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) > 0',
      'rg.vigente and rg.location_id = v_loc']) expect(bucle, f).toContain(f)
  })
  it('la llave se calcula UNA vez por línea (CTE materializada) y se cruza por igualdad con la regla', () => {
    const bucle = plano(c210.match(BUCLE)![0])
    expect(bucle).toContain('with lin as materialized (')
    expect(bucle.match(/public\._inv_llave\(/g)).toHaveLength(1)
    expect(bucle).toContain('rg.proveedor = lin.emisor_cedula and rg.llave = lin.llave')
    expect(bucle).not.toMatch(/rg\.llave = public\._inv_llave/)
  })
  it('«lo que ya no corresponde» usa un anti-join (mismo resultado: v_keys sin nulos, idem_key not null)', () => {
    const fuera = plano(c210.match(FUERA)![0])
    expect(fuera).toContain('and not exists (select 1 from unnest(v_keys) k(x) where k.x = m.idem_key);')
    expect(plano(c208.match(FUERA)![0])).toContain('and not (m.idem_key = any (v_keys));')
  })
})

describe('mig 210 ronda 2 — inv_avisos_precio: el permiso, una vez por local', () => {
  it('guarda con el md5 de la 208 (prod = staging = repo) y vuelta atrás al cuerpo de la 208 tal cual', () => {
    expect(md5(a208)).toBe(MD5_AVISOS_208)
    expect(sql).toContain(`is distinct from '${MD5_AVISOS_208}' then`)
    expect(sql).toContain("raise exception '210: public.inv_avisos_precio no es la de la 208 (md5 distinto): se para sin tocar nada'")
    expect(aRb).toBe(a208)
    expect(md5(a210)).not.toBe(MD5_AVISOS_208)
  })
  it('los locales permitidos se calculan UNA vez (arreglo) y el filtro por movimiento ya no llama a _fe_puede_local', () => {
    expect(a210).toContain('  v_locs text[] := array(select l.id from public.locations l where public._fe_puede_local(l.id));\n')
    expect(a210).toContain('       and x.location_id = any (v_locs)\n')
    expect(a210).not.toContain('public._fe_puede_local(x.location_id)')
    // la primera comprobación (owner/contador/manager del local; el resto 42501) no cambia
    expect(plano(a210)).toContain("if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then raise exception 'Solo owner, contador y el manager de ese local ven costos' using errcode = '42501';")
  })
  it('fuera de esas dos líneas, el cuerpo es el de la 208 letra por letra', () => {
    const sacar = (t: string) => t
      .replace('  v_locs text[] := array(select l.id from public.locations l where public._fe_puede_local(l.id));\n', '')
      .replace('       and x.location_id = any (v_locs)\n', '<<PERMISO>>')
      .replace('       and public._fe_puede_local(x.location_id)\n', '<<PERMISO>>')
    expect(sinLineasComentario(sacar(a210))).toBe(sinLineasComentario(sacar(a208)))
  })
  it('misma firma, stable, security definer, search_path y permisos', () => {
    const codigo = sinComentarios(sql)
    expect(codigo).toContain('create or replace function public.inv_avisos_precio(p_local text default null, p_umbral numeric default 8)\nreturns jsonb\nlanguage plpgsql\nstable\nsecurity definer\nset search_path = public, pg_temp')
    expect(codigo).toContain('revoke all on function public.inv_avisos_precio(text, numeric) from public, anon, authenticated;')
    expect(codigo).toContain('grant execute on function public.inv_avisos_precio(text, numeric) to authenticated;')
  })
})

describe('mig 210 — no toca otra cosa', () => {
  it('termina analizando inv_linea_producto (nunca analizada en prod: el plan creía que había 1 regla)', () => {
    expect(sinComentarios(sql).trimEnd().endsWith('analyze public.inv_linea_producto;')).toBe(true)
  })
  it('solo reemplaza inv_compras_sincronizar e inv_avisos_precio, con la misma firma, dueño y permisos', () => {
    const codigo = sinComentarios(sql)
    expect(Object.keys(cuerpos(sql))).toEqual(['inv_compras_sincronizar', 'inv_avisos_precio'])
    expect(codigo).toContain('create or replace function public.inv_compras_sincronizar(p_local text default null)\nreturns jsonb\nlanguage plpgsql\nvolatile\nsecurity definer\nset search_path = public, pg_temp')
    expect(codigo).toContain('revoke all on function public.inv_compras_sincronizar(text) from public, anon, authenticated;')
    expect(codigo).toContain('grant execute on function public.inv_compras_sincronizar(text) to authenticated;')
    expect(codigo).not.toMatch(/\b(create|alter|drop)\s+(table|index|view|trigger|policy)\b/i)
    expect(codigo).not.toContain('function public.inv_linea_resolver')
    expect(codigo).not.toMatch(/\b(insert into|update|delete from)\s+public\.(?!inv_movimientos)/i)
  })
  it('no toca archivos sagrados ni otras migraciones', () => {
    expect(sql).not.toMatch(/cashUtils|tipCalculations|computeTotals|cierrePozo|posFiscal/)
  })
})
