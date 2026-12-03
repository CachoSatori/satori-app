// Mig 216 — reglas del cruce (SPEC-bandeja-compras-ia, pieza 3: §3.1, §3.2, §3.3, D2, D12). Lee la migración y frena:
//   · que la guarda (R13) no tenga el md5 del cuerpo vigente de fe_conciliacion (212; leído también en PROD en solo
//     lectura el 2-dic, ledger 215) o que la vuelta atrás no lo deje LETRA POR LETRA y no frene sobre otro cuerpo;
//   · que el cuerpo nuevo pierda una línea del de la 212 fuera de la lista de cambios A PROPÓSITO (QUITADAS);
//   · que la 216 escriba datos (solo suma la columna del interruptor, apagada) o pierda permisos;
//   · que el «fe_num en línea» deje de ser el mismo cálculo que public.fe_num (207);
//   · que la base mande un estado, método o campo que la app no conoce.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ESTADOS, parsearConciliacion } from '../fe/cruce'

const raiz = path.resolve(__dirname, '../../..')
const leer = (r: string) => fs.readFileSync(path.join(raiz, r), 'utf8')
const sql = leer('supabase/migrations/216_fe_cruce_reglas_exacta.sql')
const sql212 = leer('supabase/migrations/212_fe_nc_referencia.sql')
const sql207 = leer('supabase/migrations/207_fe_cruce_bandeja.sql')
const rollback = leer('scripts/sql/216_rollback.sql')
const md5 = (s: string) => createHash('md5').update(s.replace(/\s/g, '')).digest('hex')

function cuerpos(texto: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of texto.matchAll(/create (?:or replace )?function public\.(\w+)\([\s\S]*?as \$function\$([\s\S]*?)\$function\$;/g)) out[m[1]] = m[2]
  return out
}
const nuevo = cuerpos(sql).fe_conciliacion
const viejo = cuerpos(sql212).fe_conciliacion
const MD5_212 = '39d116d5b3cac91da3db442388fbde0c'
const lineas = (s: string) => s.split('\n').map(l => l.trimEnd()).filter(l => l.trim() !== '')
// líneas del cuerpo de la 212 que la 216 cambia A PROPÓSITO (todo lo demás tiene que seguir)
const QUITADAS = [
  "           public.fe_num(d0.v ->> 'total') as total,",
  "           g.emite_fe as d_emite_fe, coalesce(g.ventana_antes, 15) as d_antes",
  "      from f join d2 on d2.clave = f.clave",
  "           abs(d2.total - f.esperado) as dif, abs(d2.f_rec - f.f_em) as dist",
  "      join d2 on d2.clave is null and d2.cedula = regexp_replace(coalesce(f.emisor_cedula, ''), '\\D', '', 'g')",
  "  ccn as (select cid, count(*) as n from cand group by cid),",
  "  dcn as (select document_id, idx, count(*) as n from cand group by document_id, idx),",
  "  auto as (",
  "      join ccn on ccn.cid = cand.cid and ccn.n = 1",
  "      join dcn on dcn.document_id = cand.document_id and dcn.idx = cand.idx and dcn.n = 1",
  "  -- posible refacturación: otra factura del mismo emisor, local y moneda, mismo total (margen) y a 7 días o menos",
  "    select distinct f.id, true as hay",
  "       and abs(coalesce(g.total, 0) - coalesce(f.total, 0)) <= f.margen and abs(g.f_em - f.f_em) <= 7",
  "      left join ccn cn on cn.cid = f.id",
  "               when j.rf_hay then 'posible refacturación: otra factura del mismo emisor, mismo total y fecha cercana'",
  "          case when j.m_cid is not null then 'manual' when j.kn_n = 1 then 'clave' when j.a_cid is not null then 'cedula_total_fecha' end as metodo,",
  "               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_doc end as document_id,",
  "               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_idx end as idx,",
  "               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_total end as d_total",
  "                                               'fecha', c.f_rec, 'diferencia', c.total - f.esperado)",
  "                            order by c.dif, c.dist, c.created_at, c.document_id, c.idx) as j",
  "      from cand c join f on f.id = c.cid",
  "    select fe2.*, cj.j as cand_json from fe2 left join cand_j cj on cj.cid = fe2.id and fe2.estado = 'para_revisar'",
  "    select distinct c.document_id, c.idx from cand c join fe on fe.id = c.cid and fe.estado = 'para_revisar'",
  "      left join fe_clave kx on kx.clave = d2.clave and fx.id is null",
  "      from rec r join hc h on h.clave = r.clave",
  "      join hc h on r.clave is null and h.ced = r.cedula and h.moneda = r.moneda",
  "             'comprobante_id', r.cid,",
  "             'estado', case when r.cid is not null then r.estado_fe",
  "                                 'total', hh.total, 'moneda', hh.moneda) end",
]

describe('mig 216 — guarda (R13) y vuelta atrás', () => {
  it('el cuerpo vigente del repo (212) tiene el md5 que la guarda espera', () => {
    expect(md5(viejo)).toBe(MD5_212)
    expect(sql).toContain(`is distinct from '${MD5_212}' then`)
    expect(sql).toContain("raise exception '216: public.fe_conciliacion no es la de la 212 (md5 distinto): se para sin tocar nada';")
  })
  it('la 216 reemplaza SOLO fe_conciliacion y no escribe datos: suma UNA columna (el interruptor, apagado)', () => {
    expect(Object.keys(cuerpos(sql))).toEqual(['fe_conciliacion'])
    const codigo = sql.replace(/--.*$/gm, '')
    expect(codigo).not.toMatch(/\b(insert\s+into|update\s+public\.|delete\s+from|drop\s+|create\s+table|truncate)\b/i)
    expect([...codigo.matchAll(/alter\s+table/gi)]).toHaveLength(1)
    expect(codigo).toContain('alter table public.fe_ajustes add column cruce_exacta_auto boolean not null default false;')
    expect(md5(nuevo)).not.toBe(MD5_212)
  })
  it('la vuelta atrás deja el cuerpo de la 212 LETRA POR LETRA, saca la columna y frena si el vivo no es el de la 216', () => {
    expect(cuerpos(rollback).fe_conciliacion).toBe(viejo)
    expect(rollback).toContain(`is distinct from '${md5(nuevo)}' then`)
    expect(rollback).toMatch(/^begin;$/m)
    expect(rollback).toMatch(/^commit;$/m)
    expect(rollback).toContain('comment on function public.fe_conciliacion(text, integer) is null;')
    expect(rollback).toContain('alter table public.fe_ajustes drop column cruce_exacta_auto;')
  })
  it('permisos y atributos iguales a la 212: revoke public/anon, grant authenticated, security definer, sin nestloop', () => {
    for (const t of [sql, rollback]) {
      expect(t).toContain('revoke all on function public.fe_conciliacion(text, integer) from public, anon;')
      expect(t).toContain('grant execute on function public.fe_conciliacion(text, integer) to authenticated;')
    }
    expect(sql).toMatch(/security definer\nset search_path = public, pg_temp\nset enable_nestloop = off\nset jit = off\nas \$function\$/)
  })
})

describe('mig 216 — el resto del cuerpo queda igual', () => {
  it('toda línea de la 212 sigue en la 216, salvo las QUITADAS', () => {
    const n = new Set(lineas(nuevo))
    expect(lineas(viejo).filter(l => !n.has(l))).toEqual(QUITADAS)
  })
  it('«fe_num en línea» (P2) es el mismo cálculo que public.fe_num de la 207', () => {
    const fn = /create function public\.fe_num\(p text\)[\s\S]*?as \$function\$\s*select ([\s\S]*?);\s*\$function\$/.exec(sql207)?.[1]
    expect(fn).toBeTruthy()
    const enLinea = (fn as string).replace(/\bp\b/g, "d0.v ->> 'total'")
    expect(nuevo.replace(/\s+/g, ' ')).toContain(enLinea.replace(/\s+/g, ' ') + ' as total,')
    expect(nuevo).not.toContain('public.fe_num(')
  })
  it('lo nuevo: exacta ≤ 1 y ≤ 3 días (D12), interruptor (D2), refacturación con mismas líneas o referencia, clave ignorada', () => {
    const p = nuevo.replace(/\s+/g, ' ')
    expect(p).toContain("(abs(d2.total - f.esperado) <= case when f.moneda = 'CRC' then 1 else 0.01 end and abs(d2.f_rec - f.f_em) <= 3) as exacta")
    expect(p).toContain("when j.x_cid is not null then case when v_auto then 'conciliada' else 'exacta_por_confirmar' end")
    expect(p).toContain('where rf0.por_ref or a.firma is not distinct from b.firma')
    expect(p).toContain('case when d1.clave in (select xc.clave from public.fe_comprobantes xc) then d1.clave end as clave_cruce')
    expect(p).toContain('v_auto boolean := coalesce((select a.cruce_exacta_auto from public.fe_ajustes a limit 1), false);')
  })
})

describe('mig 216 — la app y la base', () => {
  it('cada estado y método que manda la 216 lo conoce la app', () => {
    expect(nuevo).toContain("'exacta_por_confirmar'")
    expect(ESTADOS.exacta_por_confirmar.texto).toMatch(/falta confirmar/)
    const c = parsearConciliacion({ comprobantes: [{ id: 'x', estado: 'exacta_por_confirmar', metodo: 'exacta' }] })
    expect(c.comprobantes[0]).toMatchObject({ estado: 'exacta_por_confirmar', metodo: 'exacta' })
  })
  it('los campos nuevos salen de la base: cruce_exacta_auto, clave_ignorada, clave_parecida, exacta', () => {
    for (const k of ['cruce_exacta_auto', 'clave_ignorada', 'clave_parecida', 'exacta', 'exacta_de']) expect(nuevo).toContain(`'${k}', `)
  })
  it('la 216 está registrada (operacion2) y en la tabla de ESTADO', () => {
    const reg = JSON.parse(leer('supabase/migraciones-reservadas.json'))
    expect(reg.asignadas['216']).toMatchObject({ nombre: 'fe_cruce_reglas_exacta', bloque: 'operacion2', rama: 'claude/compras-p3-reglas-cruce' })
    expect(leer('ESTADO.md')).toMatch(/\| 216 \|/)
  })
})
