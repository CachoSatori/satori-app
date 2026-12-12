// Mig 262 — regla por proveedor para las líneas de foto. Lee la migración y frena:
//   · que la guarda (R13) no tenga el md5 de inv_cola de la 242 (leído en PROD en solo lectura el 12-dic, ledger 257) o
//     que la vuelta atrás no la deje LETRA POR LETRA;
//   · que el cuerpo nuevo de inv_cola pierda una línea de la 242 fuera de la lista de cambios A PROPÓSITO;
//   · que la 262 escriba Caja, pagos, documents, inv_movimientos, fe_* o use pg_net;
//   · permisos: las RPC con _fe_rol_compras/_fe_puede_local (los de inv_foto_confirmar), las internas sin EXECUTE, la tabla
//     solo lectura; cuentas nuevas de gasto operativo; «no es compra» solo con regla;
//   · que la app llame lo que la base tiene y lea lo que manda.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsearCola } from '../fe/costos'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/262_inv_foto_regla_proveedor.sql')
const sql242 = leer('supabase/migrations/242_inv_factor_compra_servicio_revisado_fe_sin_receptor.sql')
const rollback = leer('scripts/sql/262_rollback.sql')
const api = leer('src/shared/api/invCompras.ts')
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')
function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const nuevos = cuerpos(sql)
const MD5_COLA_242 = '90ba31dc3927a61cc853629a96cc6eae'
const lineas = (s: string) => s.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '')
// líneas de inv_cola de la 242 que la 262 cambia A PROPÓSITO
const QUITADAS = [
  "    select r ->> 'location_id' as loc, (r ->> 'document_id')::uuid as doc, (r ->> 'indice')::int as idx, r, it.v as item, it.i - 1 as item_i",
  "                 'total', public.fe_num(f.item ->> 'total'))",
]
// sin comentarios de línea entera (para buscar escrituras)
const codigo = (s: string) => s.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')

describe('mig 262 — guarda (R13) y vuelta atrás', () => {
  it('la guarda exige la inv_cola de la 242 por md5 y el md5 es el del archivo de la 242', () => {
    expect(md5(cuerpos(sql242).inv_cola)).toBe(MD5_COLA_242)
    expect(sql).toContain(`is distinct from '${MD5_COLA_242}'`)
  })
  it('inv_cola nueva = la de la 242 + solo lo marcado «262» (ninguna otra línea se pierde)', () => {
    const nuevas = new Set(lineas(nuevos.inv_cola))
    const faltan = lineas(cuerpos(sql242).inv_cola).filter(l => !nuevas.has(l) && !QUITADAS.includes(l))
    expect(faltan).toEqual([])
    for (const q of QUITADAS) expect(lineas(cuerpos(sql242).inv_cola)).toContain(q)
    const agregadas = lineas(nuevos.inv_cola).filter(l => !lineas(cuerpos(sql242).inv_cola).includes(l))
    expect(agregadas.length).toBeGreaterThan(0)
    expect(agregadas.filter(l => l.includes('262')).length).toBeGreaterThanOrEqual(4)
  })
  it('la vuelta atrás deja inv_cola LETRA POR LETRA como la 242 y lo comprueba por md5', () => {
    expect(md5(cuerpos(rollback).inv_cola)).toBe(MD5_COLA_242)
    expect(rollback).toContain(`is distinct from '${MD5_COLA_242}'`)
    for (const f of ['inv_foto_regla_crear', 'inv_foto_regla_quitar', 'inv_foto_reglas_aplicar', '_inv_foto_regla_aplicar', '_inv_foto_regla_union', '_inv_proveedor_final']) {
      expect(rollback).toMatch(new RegExp(`drop function public\\.${f}\\(`))
    }
    expect(rollback).toContain('drop column regla_id')
    expect(rollback).toContain("check (destino in ('producto', 'cuenta'))")
  })
})

describe('mig 262 — lo que NO toca', () => {
  it('no escribe Caja, pagos, documents, inv_movimientos, fe_* ni usa pg_net (I5)', () => {
    const c = codigo(sql)
    for (const t of ['cash_movements', 'documents', 'inv_movimientos', 'supplier_credits', 'fe_comprobantes', 'fe_lineas', 'fe_emisor_gasto']) {
      expect(c, t).not.toMatch(new RegExp(`(insert\\s+into|update|delete\\s+from)\\s+public\\.${t}\\b`, 'i'))
    }
    expect(c).not.toMatch(/net\.http|pg_net/i)
    expect(c).not.toMatch(/function public\.inv_foto_confirmar|function public\.inv_compras_sincronizar/)
  })
  it('solo escribe sus tablas: inv_foto_regla_proveedor, inv_foto_lineas (filas de regla) y las 3 cuentas', () => {
    const escrituras = [...codigo(sql).matchAll(/(?:insert\s+into|update|delete\s+from)\s+public\.(\w+)/gi)].map(m => m[1])
    expect(new Set(escrituras)).toEqual(new Set(['pl_cuentas', 'inv_foto_regla_proveedor', 'inv_foto_lineas']))
    // en inv_foto_lineas solo se borran filas de regla sin movimiento
    for (const m of codigo(sql).matchAll(/delete from public\.inv_foto_lineas[^;]*;/g)) {
      expect(m[0]).toMatch(/regla_id = [\w.]+ and f\.movimiento_id is null and f\.destino in \('cuenta', 'no_compra'\)/)
    }
  })
})

describe('mig 262 — permisos y reglas', () => {
  it('las RPC piden el rol de compras y el local (como inv_foto_confirmar); las internas sin EXECUTE; tabla solo lectura', () => {
    for (const f of ['inv_foto_regla_crear', 'inv_foto_regla_quitar', 'inv_foto_reglas_aplicar']) {
      expect(nuevos[f], f).toContain('public._fe_rol_compras()')
      expect(nuevos[f], f).toContain('public._fe_puede_local(')
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${f}\\([^)]*\\) to authenticated;`))
    }
    for (const f of ['_inv_foto_regla_aplicar', '_inv_proveedor_final', '_inv_foto_regla_union']) {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon, authenticated;`))
      expect(sql).not.toMatch(new RegExp(`grant execute on function public\\.${f}\\(`))
    }
    expect(sql).toContain('revoke all on table public.inv_foto_regla_proveedor from public, anon, authenticated;')
    expect(sql).toContain('grant select on table public.inv_foto_regla_proveedor to authenticated;')
    expect((sql.match(/security definer\nset search_path = public, pg_temp/g) ?? []).length).toBe(7)
  })
  it('cuentas nuevas de gasto operativo; la regla a cuenta solo acepta gasto operativo; «no es compra» solo con regla', () => {
    expect(sql).toMatch(/\('entretenimiento', 'Entretenimiento', 'a7500', 101\)/)
    expect(sql).toMatch(/\('delivery', +'Delivery', +null, +102\)/)
    expect(sql).toMatch(/\('envios', +'Envíos', +null, +103\)/)
    expect(sql).toContain("on conflict (id) do nothing;")
    expect(nuevos.inv_foto_regla_crear).toContain("c.tipo = 'gasto_operativo'")
    expect(sql).toContain("or (destino = 'no_compra' and producto_id is null and cuenta_pl is null and regla_id is not null)")
    expect(sql).toContain('on public.inv_foto_regla_proveedor (location_id, supplier_id) where vigente;')
  })
  it('regla de la 209: la regla solo toca «recibo sin FE»; lo que espera FE sigue en la cola (verificador, ronda 2)', () => {
    expect(nuevos._inv_foto_regla_aplicar).toContain("where r ->> 'estado' = 'recibo_sin_fe' and")
    expect(nuevos._inv_foto_regla_aplicar).not.toContain('falta_fe')
    expect(nuevos.inv_cola).toContain("and not (r ->> 'estado' = 'recibo_sin_fe'")
  })
  it('unión de proveedores: trigger al poner fusionado_en; la regla sigue al que queda', () => {
    expect(sql).toMatch(/after update of fusionado_en on public\.suppliers\s+for each row when \(old\.fusionado_en is null and new\.fusionado_en is not null\)/)
    expect(nuevos._inv_foto_regla_union).toContain("motivo_baja = 'conflicto_union'")
    expect(nuevos._inv_foto_regla_aplicar).toContain("public._inv_proveedor_final((r ->> 'supplier_id')::uuid) as sup")
    expect(nuevos.inv_cola).toContain("rp.supplier_id = public._inv_proveedor_final((r ->> 'supplier_id')::uuid)")
  })
})

describe('mig 262 — contrato con la app', () => {
  it('la app llama las RPC con los parámetros que la base declara', () => {
    expect(api).toContain("rpc('inv_foto_regla_crear', {")
    for (const p of ['p_local', 'p_proveedor', 'p_destino', 'p_cuenta', 'p_nota']) expect(sql).toMatch(new RegExp(`inv_foto_regla_crear\\([^)]*${p}`))
    expect(api).toMatch(/p_local: local, p_proveedor: proveedor, p_destino: [^,]+, p_cuenta: [^,]+, p_nota: nota/)
    expect(api).toContain("rpc('inv_foto_regla_quitar', { p_id: id, p_nota: nota }")
    expect(api).toContain("sb.rpc('inv_foto_reglas_aplicar', { p_local: local })")
  })
  it('la app lee lo que manda inv_cola (fotos con supplier_id, reglas_foto, avisos); base vieja → listas vacías', () => {
    for (const k of ["'supplier_id', f.sup", "'proveedor_ficha'", "'reglas_foto'", "'reglas_foto_avisos'"]) expect(nuevos.inv_cola).toContain(k)
    const c = parsearCola({
      fotos: [{ location_id: 'l', document_id: 'd', indice: 0, item: 0, estado: 'recibo_sin_fe', supplier_id: 's1', proveedor_ficha: 'Ficticio' }],
      reglas_foto: [{ id: 'r', location_id: 'l', supplier_id: 's1', proveedor: 'Ficticio', destino: 'no_compra', cuenta: null, lineas: '3' }],
      reglas_foto_avisos: [{ id: 'a', location_id: 'l', supplier_id: 's2', proveedor: 'Otro', nota_baja: 'x', baja_en: null }],
    })
    expect(c.fotos[0].supplier_id).toBe('s1')
    expect(c.reglas_foto?.[0]).toMatchObject({ id: 'r', destino: 'no_compra', cuenta: null, lineas: 3 })
    expect(c.reglas_foto_avisos?.[0].id).toBe('a')
    const viejo = parsearCola({ fotos: [{ location_id: 'l', document_id: 'd', indice: 0, item: 0 }] })
    expect(viejo.reglas_foto).toEqual([])
    expect(viejo.fotos[0].supplier_id).toBeNull()
  })
})
