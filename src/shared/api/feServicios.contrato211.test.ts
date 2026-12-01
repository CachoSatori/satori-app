// Mig 211 — servicios, clasificador, fotos ↔ FE históricas, gastos por cuenta. Lee la migración y frena:
//   · que la guarda (R13) no tenga el md5 de los cuerpos de la 209/210 que hay en el repo (medidos también en staging el
//     1-dic, solo lectura) o que la vuelta atrás no los deje LETRA POR LETRA;
//   · que el cuerpo nuevo pierda una línea del vigente (todo lo de la 209/210 sigue; los únicos cambios son los «211»);
//   · que cambie el orden de precedencia de los estados (cruce manda sobre servicio; FE histórica sobre «recibo sin FE»);
//   · que M2 o el hallazgo 265 se vayan, o que la app llame una función o un parámetro que la 211 no tiene;
//   · que las funciones nuevas pierdan permisos (revoke de public/anon, rol adentro, security definer + search_path).
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/211_fe_servicios_clasificador.sql')
const sql209 = leer('supabase/migrations/209_fe_historico_costos.sql')
const sql210 = leer('supabase/migrations/210_inv_costos_rendimiento.sql')
const rollback = leer('scripts/sql/211_rollback.sql')
const api = leer('src/shared/api/feServicios.ts')
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')
const plano = (s: string) => s.replace(/\s+/g, ' ')

function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const nuevo = cuerpos(sql)
const viejo = { fe_conciliacion: cuerpos(sql209).fe_conciliacion, inv_cola: cuerpos(sql209).inv_cola, inv_compras_sincronizar: cuerpos(sql210).inv_compras_sincronizar }
const rb = cuerpos(rollback)
const MD5: Record<keyof typeof viejo, string> = {
  fe_conciliacion: 'd2d5e0f9d5cc1c6fa5025b317c19dfc5', inv_cola: 'a13f78a5f151f1f5b42e8dcd5caf5850', inv_compras_sincronizar: '4d34a84d6557638bda027405171d4d05',
}
const FN = Object.keys(MD5) as (keyof typeof viejo)[]

describe('mig 211 — guarda (R13) y vuelta atrás', () => {
  it('los cuerpos vigentes del repo (209/210) tienen el md5 que la guarda espera', () => {
    for (const f of FN) {
      expect(md5(viejo[f]), f).toBe(MD5[f])
      expect(sql, f).toMatch(new RegExp(`\\('${f}',\\s+'${MD5[f]}'\\)`))
    }
    expect(sql).toContain("raise exception '211: public.% no es la de la 209/210 (md5 distinto): se para sin tocar nada', o;")
  })
  it('después de la 211 la guarda no vuelve a pasar (md5 nuevos distintos) y frena si las funciones nuevas ya existen', () => {
    for (const f of FN) expect(md5(nuevo[f]), f).not.toBe(MD5[f])
    expect(sql).toContain("raise exception '211: fe_clase_linea / funciones de la 211 ya existen: se para sin tocar nada'")
  })
  it('la vuelta atrás deja los tres cuerpos LETRA POR LETRA, borra las funciones nuevas y NO borra la tabla de decisiones', () => {
    for (const f of FN) expect(rb[f], f).toBe(viejo[f])
    expect(rollback).toMatch(/^begin;$/m)
    expect(rollback).toMatch(/^commit;$/m)
    for (const f of ['fe_gastos_por_cuenta', 'fe_servicios', 'fe_emisor_servicio_deshacer', 'fe_emisor_servicio_confirmar', 'fe_clase_linea'])
      expect(rollback).toContain(`drop function if exists public.${f}(`)
    expect(rollback).not.toMatch(/drop table/i)
    expect(rollback).toContain("motivo_estado = 'fe_historica'")
  })
})

describe('mig 211 — el cuerpo vigente se conserva (solo se agregan los cambios «211»)', () => {
  // líneas de la 209/210 que la 211 cambia A PROPÓSITO (cada una con su reemplazo, que tiene que estar)
  const CAMBIADAS: Record<string, [string, string][]> = {
    fe_conciliacion: [
      ["'pago_via', case when fe2.g_mov is not null then 'grupo' when fe2.d_mov is not null then 'recepcion' end,",
       "when fe2.estado = 'servicio_sin_recepcion' then 'banco' end,"],
      ["case when fe2.d_mov is not null then 'recepcion' end", ''],
      ["'pago_movimiento', null, 'pago_estado', null, 'pago_via', null, 'pagada_con_nc_posterior', false", "'servicio', false"],
      ["case when x.d_total is not null then x.d_total - f.esperado end as diferencia", 'coalesce(j.s_todas, false) as servicio'],
      ["a.cid as a_cid, a.document_id as a_doc, a.idx as a_idx, a.total as a_total, cn.n as cn_n, rf.hay as rf_hay", 's.todas as s_todas'],
      ["'dias', v_hoy - r.f_rec, 'dias_limite', r.d_antes", "'historicas_posibles', coalesce(hr.n, 0),"],
    ],
    inv_cola: [["'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha)", "'clase', s.clase, 'unidad_fe', s.unidad_fe)"]],
    inv_compras_sincronizar: [
      ["update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'fe_descruzada', estado_por = v_uid, estado_en = now()", ''],
      ["from fotos f where f.id = m.id and not f.cruzada and m.estado = 'reemplazado' and m.motivo_estado = 'fe_llego' returning 1",
       "and m.estado = 'reemplazado' and m.motivo_estado in ('fe_llego', 'fe_historica') returning 1"],
      ["select (select count(*) from a), (select count(*) from b) into v_n, v_n2;", "(select count(*) from a) + (select count(*) from a2)"],
      ["exists (select 1 from cruzadas z where z.doc = f.document_id and z.idx = f.indice) as cruzada", 'as historica'],
      ["return jsonb_build_object('resultado', 'ok', 'insertados', v_ins, 'reemplazados', v_rem, 'a_confirmar', v_conf, 'revividos', v_rev);",
       "'costo_cero', v_cero);"],
      ['v_cost := round(r.sub / v_cant, 6);', ''],   // sigue, pero ahora seguido de la guarda de costo cero
      ['with cruzadas as (', '), cruzadas as ('],      // ahora va detrás del CTE «historicas»
    ],
  }
  const lineas = (t: string) => t.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('--'))
  for (const f of FN) {
    it(`${f}: cada línea del cuerpo vigente sigue en el nuevo (salvo las cambiadas a propósito, con su reemplazo)`, () => {
      const nuevas = new Set(lineas(nuevo[f]))
      const permitidas = CAMBIADAS[f]
      const faltan = lineas(viejo[f]).filter(l => !nuevas.has(l) && !permitidas.some(([v]) => l.includes(v)))
      expect(faltan, f).toEqual([])
      for (const [, r] of permitidas) if (r) expect(nuevo[f], r).toContain(r)
    })
  }
})

describe('mig 211 — precedencias y arreglos', () => {
  const conc = plano(nuevo.fe_conciliacion)
  it('servicio: solo reemplaza a espera_recepcion / fe_sin_recepcion (va después de cruce, revisión y refacturación)', () => {
    const i = (s: string) => conc.indexOf(s)
    expect(i("when j.rf_hay then 'para_revisar'")).toBeGreaterThan(i("when j.kn_n = 1 then"))
    expect(i("then 'servicio_sin_recepcion'")).toBeGreaterThan(i("when j.rf_hay then 'para_revisar'"))
    expect(i("then 'servicio_por_confirmar'")).toBeGreaterThan(i("then 'servicio_sin_recepcion'"))
    expect(i("then 'espera_recepcion'")).toBeGreaterThan(i("then 'servicio_por_confirmar'"))
    expect(conc).toContain("when j.s_todas and j.es_servicio and j.es_pago = 'banco' then 'servicio_sin_recepcion'")   // D6: Caja → normal
    expect(conc).toContain('bool_and(public.fe_clase_linea(l.cabys, l.unidad) is not null) as todas')                // todas las líneas
    expect(conc).toContain('left join esv ev on ev.location_id = f.el and ev.cedula = f.emisor_cedula')              // por local efectivo
  })
  it('recepción: cruzada → revisión → fe_historica → recibo_sin_fe → anterior_al_corte → falta_fe', () => {
    const i = (s: string) => conc.indexOf(s)
    expect(i("when hr.n > 0 then 'fe_historica'")).toBeGreaterThan(i("when r.en_revision then 'para_revisar'"))
    expect(i("when r.d_emite_fe is false then 'recibo_sin_fe'")).toBeGreaterThan(i("when hr.n > 0 then 'fe_historica'"))
    expect(i("when r.created_at < v_corte then 'anterior_al_corte'")).toBeGreaterThan(i("when r.d_emite_fe is false then 'recibo_sin_fe'"))
    expect(i("when v_hoy - r.f_rec <= r.d_antes then 'falta_fe'")).toBeGreaterThan(i("then 'anterior_al_corte'"))
    expect(conc).toContain('and abs(r.f_rec - h.f_em) <= 7')          // D10
    expect(conc).toContain('and (r.dl is null or r.dl = h.el)')        // mismo local o foto sin local
    expect(conc).toContain("and not exists (select 1 from public.fe_respuestas x where x.clave = h.clave and x.mensaje = 'rechazado')")
  })
  it('sincronizar: M2 (FE sin fecha), hallazgo 265 (costo 0 se salta ANTES de entrar a v_keys) y foto con FE histórica', () => {
    const s = nuevo.inv_compras_sincronizar
    expect(s).toContain('and c.fecha_emision is not null')
    expect(s.indexOf('if v_cost <= 0 then')).toBeLessThan(s.indexOf('v_keys := v_keys || v_key;'))
    expect(s.indexOf('v_cost := round(r.sub / v_cant, 6);')).toBeLessThan(s.indexOf('if v_cost <= 0 then'))
    expect(plano(s)).toContain("motivo_estado = 'fe_historica'")
    expect(plano(s)).toContain("where c ->> 'estado' = 'fe_historica'")
  })
  it('inv_cola: la línea de servicio del emisor confirmado sale de la cola; la división 63 no (D5)', () => {
    expect(plano(nuevo.inv_cola)).toContain('and not (lk.clase is not null and not lk.div63 and exists (select 1 from es where es.location_id = lk.loc and es.cedula = lk.prov))')
  })
})

describe('mig 211 — permisos y lo que llama la app', () => {
  const NUEVAS = ['fe_emisor_servicio_confirmar(text, text, boolean, text, text, text)', 'fe_emisor_servicio_deshacer(uuid, text)',
    'fe_servicios(text)', 'fe_gastos_por_cuenta(text, date, date)',
    // ronda 2: «¿Es este el pago?» (riesgo §11.1)
    'fe_servicio_pago_candidatos(text, text)', 'fe_servicio_pago_decidir(uuid, uuid, boolean, text)',
    // ronda 3: «Deshacer: no era este pago»
    'fe_servicio_pago_deshacer(uuid, text)']
  it('funciones nuevas: security definer + search_path, revoke de public/anon/authenticated y grant solo a authenticated', () => {
    for (const f of NUEVAS) {
      const nombre = f.slice(0, f.indexOf('('))
      const def = sql.slice(sql.indexOf(`create function public.${nombre}(`), sql.indexOf('$function$;', sql.indexOf(`create function public.${nombre}(`)))
      expect(def, nombre).toContain('security definer')
      expect(def, nombre).toContain('set search_path = public, pg_temp')
      expect(def, nombre).toContain('_fe_rol_compras()')
      expect(sql).toContain(`revoke all on function public.${f} from public, anon, authenticated;`)
      expect(sql).toContain(`grant execute on function public.${f} to authenticated;`)
    }
    // confirmar, deshacer, decidir el pago y deshacer el pago: solo owner y contador (D2)
    expect(sql.match(/if v_rol is null or v_rol not in \('owner', 'contador'\) then/g)).toHaveLength(4)
    // y el deshacer de la 207 sobre un pago unido por «Sí», también (trigger)
    expect(sql).toContain('create trigger trg_fe_pago_grupos_candidato before update on public.fe_pago_grupos')
    // la tabla: RLS y sin escritura por la API
    expect(sql).toContain('alter table public.fe_emisor_servicio enable row level security;')
    expect(sql).toContain('revoke all on table public.fe_emisor_servicio from public, anon, authenticated;')
    expect(sql).toContain('grant select on table public.fe_emisor_servicio to authenticated;')
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*fe_emisor_servicio/)
    expect(sql).toContain('alter table public.fe_servicio_pago_descartes enable row level security;')
    expect(sql).toContain('revoke all on table public.fe_servicio_pago_descartes from public, anon, authenticated;')
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*fe_servicio_pago_descartes/)
  })
  it('cada rpc y cada parámetro que llama la app existen en la 211', () => {
    const llamadas = [...api.matchAll(/rpc\('(\w+)', \{([^}]*)\}/g)]
    expect(llamadas.length).toBe(6)
    for (const [, fn, args] of llamadas) {
      const i = sql.indexOf(`create function public.${fn}(`)
      expect(i, `falta ${fn}`).toBeGreaterThan(-1)
      const firma = sql.slice(i, sql.indexOf('\nreturns', i))
      for (const [, p] of args.matchAll(/(p_\w+):/g)) expect(firma, `${fn} no tiene ${p}`).toContain(p)
    }
  })
  it('no toca el .sql de migraciones anteriores ni Caja (regla 10, principio 1)', () => {
    for (const t of ['cash_movements', 'documents', 'fe_comprobantes', 'fe_lineas', 'inv_productos', 'pl_cuentas'])
      expect(sql, t).not.toMatch(new RegExp(`(insert into|update|delete from) public\\.${t}\\b`))
  })
})
