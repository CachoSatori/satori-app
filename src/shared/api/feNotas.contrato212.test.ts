// Mig 212 — nota de crédito / débito por referencia. Lee la migración y frena:
//   · que la guarda (R13) no tenga el md5 de los cuerpos vigentes del repo (211 y 201; leídos también en PROD en solo
//     lectura el 1-dic) o que la vuelta atrás no los deje LETRA POR LETRA;
//   · que un cuerpo nuevo pierda una línea del vigente fuera de la lista de cambios A PROPÓSITO (QUITADAS);
//   · que la tabla de códigos de la app (refEfecto) y la de la base (fe_ref_efecto) se separen de refEfecto.casos.json;
//   · que las funciones nuevas pierdan permisos (revoke de public/anon, rol adentro, security definer + search_path) o
//     que _fe_notas quede ejecutable por authenticated;
//   · que la 212 escriba en Caja o en los pagos (cash_movements, fe_pago_grupos): la 212 no mueve plata.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { refEfecto } from '../fe/notas'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/212_fe_nc_referencia.sql')
const sql211 = leer('supabase/migrations/211_fe_servicios_clasificador.sql')
const sql201 = leer('supabase/migrations/201_fe_versiones_revisar.sql')
const rollback = leer('scripts/sql/212_rollback.sql')
const api = leer('src/shared/api/feCruce.ts')
const casos = JSON.parse(leer('src/shared/fe/refEfecto.casos.json')).casos as { id: string; version: string | null; codigo: string | null; esperado: string }[]
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')
const plano = (s: string) => s.replace(/\s+/g, ' ')

function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const nuevo = cuerpos(sql)
const c211 = cuerpos(sql211)
const viejo: Record<string, string> = {
  fe_conciliacion: c211.fe_conciliacion, inv_cola: c211.inv_cola, inv_compras_sincronizar: c211.inv_compras_sincronizar,
  fe_gastos_por_cuenta: c211.fe_gastos_por_cuenta, fe_ingestar: cuerpos(sql201).fe_ingestar,
}
const rb = cuerpos(rollback)
const MD5: Record<string, string> = {
  fe_conciliacion: 'e86fb1f80c258fe509e90fa7f9e4be79', inv_cola: '07b57c799fa76bc66107f245adb6dbdf',
  inv_compras_sincronizar: '0c9044308d38ff4b934c180308b005d9', fe_gastos_por_cuenta: 'd74f9d8eab0871fb8c1b64f60afa95a4',
  fe_ingestar: '927be5f667795b2632ec30daa90a9c85',
}
const FN = Object.keys(MD5)

describe('mig 212 — guarda (R13) y vuelta atrás', () => {
  it('los cuerpos vigentes del repo (211 y 201) tienen el md5 que la guarda espera', () => {
    for (const f of FN) {
      expect(md5(viejo[f]), f).toBe(MD5[f])
      expect(sql, f).toMatch(new RegExp(`\\('${f}',\\s+'${MD5[f]}'\\)`))
    }
    expect(sql).toContain("raise exception '212: public.% no es la de la 201/211 (md5 distinto): se para sin tocar nada', o;")
  })
  it('después de la 212 la guarda no vuelve a pasar (md5 nuevos distintos)', () => {
    for (const f of FN) expect(md5(nuevo[f]), f).not.toBe(MD5[f])
  })
  it('la vuelta atrás deja los cinco cuerpos LETRA POR LETRA, borra las funciones nuevas y NO borra las tablas', () => {
    for (const f of FN) expect(rb[f], f).toBe(viejo[f])
    expect(rollback).toMatch(/^begin;$/m)
    expect(rollback).toMatch(/^commit;$/m)
    for (const f of ['fe_factura_notas_aviso', 'fe_saldos_a_favor', 'fe_nota_deshacer', 'fe_nota_decidir', '_fe_notas', 'fe_ref_efecto', '_fe212_ts'])
      expect(rollback).toContain(`drop function if exists public.${f}(`)
    expect(rollback).not.toMatch(/drop table/i)
    expect(rollback).toContain("motivo_estado like 'anulada_nc:%'")
  })
})

describe('mig 212 — el cuerpo vigente se conserva (solo cambian las líneas «212»)', () => {
  // líneas de la 211/201 que la 212 cambia A PROPÓSITO; todo lo demás tiene que seguir, letra por letra
  const QUITADAS: Record<string, string[]> = {
  fe_conciliacion: [
    "select n.id, n.tipo, n.total, n.recibido_en, f.id as fact_id",
    "from c1 n",
    "join c1 f on f.clave = n.ref_clave and f.tipo in ('factura', 'tiquete', 'factura_compra') and f.moneda = n.moneda",
    "where n.tipo in ('nota_credito', 'nota_debito') and n.estado_parseo = 'ok'",
    "and n.hacienda is distinct from 'rechazado' and n.clase not in ('otra_empresa', 'personal')",
    "sum(case when tipo = 'nota_credito' then -coalesce(total, 0) else coalesce(total, 0) end) as ajuste,",
    "jsonb_agg(jsonb_build_object('id', id, 'tipo', tipo, 'total', total) order by recibido_en, id) as notas",
    "when coalesce(aj.n_nc, 0) > 0",
    "and abs(coalesce(c1.total, 0) + coalesce(aj.ajuste, 0)) <= greatest(abs(coalesce(c1.total, 0)) * c1.m_pct / 100, c1.m_min)",
    "s.todas as s_todas, ev.es_servicio as es_servicio, ev.pago as es_pago -- 211",
    "case when f.base = 'para_revisar' then 'lectura de la FE: ' || coalesce(f.motivo_parseo, 'revisar')",
    "select c1.*, nc.fact_id,",
    "when nc.fact_id is not null then c1.tipo",
    "when hr.hist then c1.tipo -- 209: nota de una factura histórica: no se manda a revisar",
    "when nc.fact_id is null and c1.clase not in ('otra_empresa', 'personal') and c1.hacienda is distinct from 'rechazado' and hr.hist",
    "when nc.fact_id is null and c1.clase not in ('otra_empresa', 'personal') and c1.hacienda is distinct from 'rechazado'",
    "then 'nota sin su factura en el período (o en otra moneda)' end as motivo",
    "from c1 left join nc on nc.id = c1.id",
    "left join lateral (select true as hist from public.fe_comprobantes h",
    "where h.clave = c1.ref_clave and coalesce(h.fecha_emision, h.recibido_en) < v_corte) hr on true",
    "'servicio', false -- 211",
    "select n.ref_clave, n.moneda,",
    "sum(case when n.tipo = 'nota_credito' then -coalesce(n.total_comprobante, 0) else coalesce(n.total_comprobante, 0) end) as aj",
    "from public.fe_comprobantes n",
    "where n.tipo in ('nota_credito', 'nota_debito') and n.estado_parseo = 'ok' and n.ref_clave in (select hc.clave from hc)",
    "and not exists (select 1 from public.fe_respuestas x where x.clave = n.clave and x.mensaje = 'rechazado')",
    "group by n.ref_clave, n.moneda",
    "left join hn on hn.ref_clave = h.clave and hn.moneda = h.moneda",
  ],
  inv_cola: [
  ],
  inv_compras_sincronizar: [
    "where m.idem_key = v_key and m.estado = 'reemplazado' and m.motivo_estado = 'fuera'",
    "'costo_cero', v_cero); -- 211",
  ],
  fe_gastos_por_cuenta: [
    "with lin as materialized (",
    "select c.location_id as loc, c.emisor_cedula as ced, c.tipo,",
    "select lin.monto,",
    "select res.cuenta, res.origen, sum(res.monto) as monto, count(*) as lineas from res group by res.cuenta, res.origen",
  ],
  fe_ingestar: [
  ],
  }
  for (const f of FN) {
    it(`${f}: cada línea del cuerpo vigente sigue, salvo las de la lista`, () => {
      const n = plano(nuevo[f])
      const faltan = viejo[f].split('\n').map(l => plano(l.trim())).filter(l => l && !l.startsWith('--') && !n.includes(l))
      expect(faltan).toEqual(QUITADAS[f])
    })
  }
})

describe('mig 212 — tabla de códigos (contrato TS ↔ SQL)', () => {
  it('refEfecto da lo de refEfecto.casos.json (la batería SQL corre el mismo JSON contra fe_ref_efecto)', () => {
    expect(casos.length).toBeGreaterThanOrEqual(25)
    for (const c of casos) expect(refEfecto(c.version, c.codigo), c.id).toBe(c.esperado)
  })
  it('cada código de v4.4 y v4.3 que nombra la función SQL da la misma clase en la gemela', () => {
    const f = nuevo.fe_ref_efecto
    const v43 = f.slice(0, f.indexOf('else'))
    const v44 = f.slice(f.indexOf('else'))
    for (const [v, txt] of [['4.3', v43], ['4.4', v44]] as const) {
      for (const m of txt.matchAll(/when '(\d\d)' then '(\w+)'/g)) expect(refEfecto(v, m[1]), `${v} ${m[1]}`).toBe(m[2])
    }
  })
})

describe('mig 212 — permisos y nada de plata', () => {
  it('las funciones que llama la app son security definer con search_path, revocan public/anon y la app usa sus parámetros', () => {
    for (const [f, firma] of [['fe_nota_decidir', 'uuid, text, uuid, text, text, boolean'], ['fe_nota_deshacer', 'uuid, text'],
                              ['fe_saldos_a_favor', 'text'], ['fe_factura_notas_aviso', 'text']] as const) {
      const i = sql.indexOf(`create function public.${f}(`)
      const cab = sql.slice(i, sql.indexOf('as $function$', i))
      expect(cab, f).toContain('security definer')
      expect(cab, f).toContain('set search_path = public, pg_temp')
      expect(sql, f).toContain(`revoke all on function public.${f}(${firma}) from public, anon, authenticated;`)
      expect(sql, f).toContain(`grant execute on function public.${f}(${firma}) to authenticated;`)
      expect(api, f).toContain(`'${f}'`)
    }
    for (const p of ['p_nota', 'p_decision', 'p_factura', 'p_efecto', 'p_texto', 'p_descontado', 'p_local', 'p_clave']) expect(api).toContain(p)
  })
  it('decidir y deshacer: solo owner y contador (42501 al resto)', () => {
    expect(nuevo.fe_nota_decidir).toContain("if v_rol is null or v_rol not in ('owner', 'contador') then")
    expect(nuevo.fe_nota_deshacer).toContain("if v_rol is null or v_rol not in ('owner', 'contador') then")
  })
  it('_fe_notas es interna: authenticated no la ejecuta', () => {
    expect(sql).toContain('revoke all on function public._fe_notas(text, date) from public, anon, authenticated;')
    expect(sql).not.toMatch(/grant execute on function public\._fe_notas/)
  })
  it('la 212 no escribe en Caja ni en los pagos', () => {
    const sentencias = sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    expect(sentencias).not.toMatch(/(insert into|update|delete from)\s+public\.(cash_movements|fe_pago_grupos|documents)\b/i)
  })
})
