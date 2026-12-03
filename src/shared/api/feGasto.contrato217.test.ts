// Mig 217 — gasto por proveedor (SPEC-bandeja-compras-ia, pieza 4, §3.4 y D5). Lee la migración y frena:
//   · que la guarda (R13) no tenga el md5 de los cuerpos vigentes (inv_cola de la 214, fe_gastos_por_cuenta de la 212;
//     leídos también en PROD en solo lectura el 2-dic, ledger 215) o que la vuelta atrás no los deje LETRA POR LETRA;
//   · que los cuerpos nuevos pierdan una línea de los viejos fuera de la lista de cambios A PROPÓSITO (QUITADAS);
//   · que la 217 toque fe_conciliacion (pieza 3, mig 216), inv_compras_sincronizar o inv_linea_resolver;
//   · permisos (confirmar y deshacer: owner y contador; aplicar D5: solo owner; internas sin execute);
//   · que la app lea lo que la base manda (gastos_emisor, origen gasto_emisor) y tolere una base vieja.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsearCola } from '../fe/costos'
import { parsearConfirmarGasto, parsearGastos, parsearPaseGasto } from '../fe/servicios'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/217_fe_emisor_gasto.sql')
const sql214 = leer('supabase/migrations/214_inv_cola_desde_corte.sql')
const sql212 = leer('supabase/migrations/212_fe_nc_referencia.sql')
const rollback = leer('scripts/sql/217_rollback.sql')
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')

function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const nuevos = cuerpos(sql)
const viejos = { inv_cola: cuerpos(sql214).inv_cola, fe_gastos_por_cuenta: cuerpos(sql212).fe_gastos_por_cuenta }
const MD5 = { inv_cola: 'ec799d226f1417c1a105f4235227fb07', fe_gastos_por_cuenta: 'c12b7b2760ec28b8377233f46e60a0e2' }
const lineas = (s: string) => s.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '')
// líneas de los cuerpos viejos que la 217 cambia A PROPÓSITO (todo lo demás tiene que seguir)
const QUITADAS: Record<keyof typeof MD5, string[]> = {
  inv_cola: [],
  fe_gastos_por_cuenta: [
    "                when lin.clase is not null and not lin.div63 and es.id is not null then 'emisor' else 'sin_cuenta' end as origen,",
    '           coalesce(p.cuenta_pl, rc.cuenta_pl, case when lin.clase is not null and not lin.div63 then es.cuenta_pl end) as cuenta',
  ],
}

describe('mig 217 — guarda (R13) y vuelta atrás', () => {
  it('los cuerpos vigentes del repo tienen el md5 que la guarda espera', () => {
    for (const f of ['inv_cola', 'fe_gastos_por_cuenta'] as const) {
      expect(md5(viejos[f])).toBe(MD5[f])
      expect(sql).toContain(`('${f}',`)
      expect(sql).toContain(`'${MD5[f]}')`)
    }
    expect(sql).toContain("raise exception '217: public.% no es la de la 214/212 (md5 distinto): se para sin tocar nada', o;")
  })
  it('reemplaza SOLO inv_cola y fe_gastos_por_cuenta; no toca fe_conciliacion, la sincronización ni el resolver', () => {
    expect(Object.keys(nuevos).sort()).toEqual([
      '_fe_emisor_gasto_alcance', '_fe_emisor_gasto_pase_revertir', 'fe_emisor_gasto_confirmar', 'fe_emisor_gasto_deshacer',
      'fe_emisor_gasto_pasar_anterior', 'fe_emisor_gasto_pase_deshacer', 'fe_gastos_por_cuenta', 'inv_cola'])
    const codigo = sql.replace(/--.*$/gm, '')
    expect(codigo).not.toMatch(/function public\.(fe_conciliacion|inv_compras_sincronizar|inv_linea_resolver)\(/)
    expect(codigo).not.toMatch(/\b(delete\s+from|truncate|drop\s+table|alter\s+table\s+public\.(inv_|fe_lineas|fe_comprobantes|documents|cash_))/i)
  })
  it('la vuelta atrás deja los dos cuerpos LETRA POR LETRA, frena si el vivo no es el de la 217 o hay un pase vigente', () => {
    const rb = cuerpos(rollback)
    expect(rb.inv_cola).toBe(viejos.inv_cola)
    expect(rb.fe_gastos_por_cuenta).toBe(viejos.fe_gastos_por_cuenta)
    expect(rollback).toContain(`('inv_cola',             '${md5(nuevos.inv_cola)}')`)
    expect(rollback).toContain(`('fe_gastos_por_cuenta', '${md5(nuevos.fe_gastos_por_cuenta)}')`)
    expect(rollback).toContain('hay un pase de lo anterior vigente')
    expect(rollback).toMatch(/^begin;$/m)
    expect(rollback).toMatch(/^commit;$/m)
    for (const f of ['fe_emisor_gasto_confirmar', 'fe_emisor_gasto_deshacer', 'fe_emisor_gasto_pasar_anterior',
                     'fe_emisor_gasto_pase_deshacer', '_fe_emisor_gasto_pase_revertir', '_fe_emisor_gasto_alcance']) {
      expect(rollback).toContain(`drop function public.${f}(`)
    }
    expect(rollback).not.toMatch(/drop table/i)   // conserva las decisiones
  })
})

describe('mig 217 — el resto de los cuerpos queda igual', () => {
  for (const f of ['inv_cola', 'fe_gastos_por_cuenta'] as const) {
    it(`${f}: toda línea del cuerpo viejo sigue en la 217, salvo las QUITADAS`, () => {
      const n = new Set(lineas(nuevos[f]))
      expect(lineas(viejos[f]).filter(l => !n.has(l))).toEqual(QUITADAS[f])
    })
  }
  it('precedencia: producto → regla → servicio → gasto del emisor → sin cuenta; la división 63 no va al gasto', () => {
    const g = nuevos.fe_gastos_por_cuenta.replace(/\s+/g, ' ')
    expect(g).toContain("when lin.clase is not null and not lin.div63 and es.id is not null then 'emisor' when not lin.div63 and eg.id is not null then 'gasto_emisor'")
    expect(g).toContain('case when not lin.div63 then eg.cuenta_pl end) as cuenta')
    const c = nuevos.inv_cola.replace(/\s+/g, ' ')
    expect(c).toContain('and not (not lk.div63 and exists (select 1 from eg where eg.location_id = lk.loc and eg.cedula = lk.prov))')
    expect(c).toContain("'gastos_emisor', coalesce(")
  })
})

describe('mig 217 — permisos', () => {
  it('públicas: revoke de public/anon/authenticated y execute solo a authenticated; internas sin execute', () => {
    for (const f of ['fe_emisor_gasto_confirmar(text, text, text, text)', 'fe_emisor_gasto_deshacer(uuid, text)',
                     'fe_emisor_gasto_pasar_anterior(uuid, boolean)', 'fe_emisor_gasto_pase_deshacer(uuid, text)']) {
      expect(sql).toContain(`revoke all on function public.${f} from public, anon, authenticated;`)
      expect(sql).toContain(`grant execute on function public.${f} to authenticated;`)
    }
    for (const f of ['_fe_emisor_gasto_pase_revertir(uuid, text)', '_fe_emisor_gasto_alcance(text, text)']) {
      expect(sql).toContain(`revoke all on function public.${f} from public, anon, authenticated;`)
      expect(sql).not.toContain(`grant execute on function public.${f}`)
    }
    expect(sql).toContain('grant select on table public.fe_emisor_gasto to authenticated;')
    expect(sql).not.toMatch(/grant (insert|update|delete|all)[^;]*fe_emisor_gasto/)
  })
  it('confirmar y deshacer: owner y contador; aplicar D5: solo owner; cuenta de gasto (no costo de ventas)', () => {
    expect(nuevos.fe_emisor_gasto_confirmar).toContain("v_rol not in ('owner', 'contador')")
    expect(nuevos.fe_emisor_gasto_deshacer).toContain("v_rol not in ('owner', 'contador')")
    expect(nuevos.fe_emisor_gasto_pasar_anterior).toContain("if p_aplicar and v_rol <> 'owner' then")
    expect(nuevos.fe_emisor_gasto_confirmar).toContain("c.tipo <> 'costo_ventas'")
    expect(nuevos.fe_emisor_gasto_pasar_anterior).toContain('v_d63')   // ronda 2: D5 deja la división 63
  })
})

describe('mig 217 — la app y la base', () => {
  it('la base manda gastos_emisor y gasto_emisor; la app los lee', () => {
    const cola = parsearCola({ gastos_emisor: [{ decision_id: 'd', location_id: 'l', proveedor: '3101000000', cuenta: 'mantenimiento',
                                                 reglas_producto: '3', pase_id: null }] })
    expect(cola.gastos_emisor).toEqual([{ decision_id: 'd', location_id: 'l', proveedor: '3101000000', emisor_nombre: null,
                                          cuenta: 'mantenimiento', decidido_en: null, rol: null, reglas_producto: 3, pase_id: null }])
    expect(parsearCola({ grupos: [] }).gastos_emisor).toEqual([])   // base vieja
    expect(parsearGastos({ cuentas: [{ cuenta: 'mantenimiento', origen: 'gasto_emisor', monto_crc: 1, lineas: 1 }] }).cuentas[0].origen).toBe('gasto_emisor')
  })
  it('confirmar y D5: la respuesta se lee sin inventar nada', () => {
    expect(parsearConfirmarGasto({ resultado: 'confirmado', id: 'x', alcance: { lineas_desde_corte: 21, grupos_desde_corte: 21 } }))
      .toMatchObject({ resultado: 'confirmado', id: 'x', alcance: { lineas_desde_corte: 21, grupos_desde_corte: 21, reglas_producto: 0 } })
    expect(parsearPaseGasto({ resultado: 'vista', reglas: 2, productos_nombres: ['a', 1] }))
      .toMatchObject({ resultado: 'vista', reglas: 2, movimientos: 0, productos_nombres: ['a'] })
    expect(parsearPaseGasto({ resultado: 'otra' }).resultado).toBeNull()
    expect(parsearPaseGasto({ resultado: 'vista', reglas_div63_quedan: 1, meses: 2, meses_lista: ['2026-10', '2026-11'],
                              cuentas: [{ de: 'limpieza', a: 'mantenimiento', lineas: '2' }] }))
      .toMatchObject({ reglas_div63_quedan: 1, meses: 2, meses_lista: ['2026-10', '2026-11'], lineas_misma_cuenta: 0,
                       cuentas: [{ de: 'limpieza', a: 'mantenimiento', lineas: 2 }] })
    // la vista la manda la base
    for (const k of ['reglas_div63_quedan', 'cuentas', 'lineas_misma_cuenta', 'meses', 'meses_lista']) expect(nuevos.fe_emisor_gasto_pasar_anterior).toContain(`'${k}'`)
  })
  it('cada rpc y cada parámetro que llama la app (feGasto.ts) existen en la 217', () => {
    const api = leer('src/shared/api/feGasto.ts')
    const llamadas = [...api.matchAll(/rpc\('(\w+)', \{([^}]*)\}/g)]
    expect(llamadas.map(l => l[1])).toEqual(['fe_emisor_gasto_confirmar', 'fe_emisor_gasto_deshacer', 'fe_emisor_gasto_pasar_anterior',
                                              'fe_emisor_gasto_pase_deshacer'])
    for (const [, fn, args] of llamadas) {
      const i = sql.indexOf(`create function public.${fn}(`)
      expect(i, fn).toBeGreaterThan(-1)
      const firma = sql.slice(i, sql.indexOf(')', sql.indexOf('(', i) + 1))
      for (const p of [...args.matchAll(/(p_\w+):/g)].map(m => m[1])) expect(firma, `${fn}.${p}`).toContain(p)
    }
  })
  it('número registrado: 217 (y la 216 de la pieza 3) en migraciones-reservadas.json y en la tabla de ESTADO', () => {
    const j = JSON.parse(leer('supabase/migraciones-reservadas.json'))
    expect(j.asignadas['217']).toMatchObject({ nombre: 'fe_emisor_gasto', bloque: 'operacion2' })
    expect(j.asignadas['216']).toBeTruthy()
    expect(leer('ESTADO.md')).toMatch(/\| 217 \|/)
  })
})
