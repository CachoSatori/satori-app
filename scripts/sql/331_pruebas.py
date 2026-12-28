#!/usr/bin/env python3
"""Arma la batería de la 331 (no conecta a nada: imprime el SQL).
  331_pruebas.py            aplica la 331 dentro de la transacción (base en la 306 o posterior)
  331_pruebas.py --mutar M  además rompe algo a propósito: tiene que FALLAR en los casos que dice --lista
  331_pruebas.py --lista    mutación y casos que tienen que caer
Uso local: python3 scripts/sql/331_pruebas.py | psql -X -d <base>"""
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
EST, NUC = 'public._club_tarjeta_vieja_estado(uuid)', 'public.club_excepciones__nucleo(date,date,text,text)'
RES = 'public.club_excepcion_resolver__nucleo(text,text,text,text)'
REP = 'public.club_reporte_mes__nucleo(date,text,boolean)'
EDITAR = """create function pg_temp.mutar(p_sig text, p_a text, p_b text) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig));
begin
  if (length(v) - length(replace(v, p_a, ''))) / length(p_a) <> 1 then raise exception 'mutación: el texto no está una vez'; end if;
  execute replace(v, p_a, p_b);
end $$;
"""


def m(sig, a, b):
    return f"select pg_temp.mutar('{sig}', $m${a}$m$, $m${b}$m$);"


MUT = {
    'M1': ('A2 A20 C1', m(EST, 'elsif not v_desc then', 'elsif false then')),
    'M2': ('A3 A11 A13 A17', m(EST, "if v_x then v_mot := v_mot || 'factura_anulada'::text; end if;", 'v_x := false;')),
    'M3': ('A5 A15 A20', m(EST, 'elsif v_per > v_pax then', 'elsif false then')),
    'M4': ('A8', m(EST, "if coalesce(v_pax, 0) <= 0 then v_mot := v_mot || 'mesa_sin_dato'::text;", 'if coalesce(v_pax, 0) <= 0 then null;')),
    'M5': ('A15 A16', m(EST, "         and v.visita_clave in (select x.visita_clave from public.club_movimientos x where x.id = any (v_movs)\n                                union all\n                                select public.", "         and v.visita_clave in (select public.")
           + "select pg_temp.mutar('" + EST + "', $m$'numero_factura', t.numero_factura), null)$m$, $m$'numero_factura', '0'), null)$m$);"),
    'M6': ('A21', m(EST, "exception when others then\n  return jsonb_build_object('motivos', jsonb_build_array('no_se_pudo_leer'));",
                    "exception when others then\n  return jsonb_build_object('motivos', '[]'::jsonb);")),
    'M7': ('A4 A22', m(EST, "        then 'falta_cierre' else 'sin_factura' end::text;\n    end if;", "        then 'falta_cierre' else 'falta_cierre' end::text;\n    end if;")),
    'M8': ('A18', m(EST, "and t.fecha_registra >= least(v_abre, v_hora) - interval '2 minutes' and t.fecha_registra < v_hora + interval '18 hours'\n                        and (t.pedido_abierto_en is null or abs(extract(epoch from t.pedido_abierto_en - v_abre)) < 2)", '')),
    'M9': ('A19', m(EST, 'if not v_mano and not v_x then', 'if not v_x then')),
    'M10': ('C1 C3 F3', m(NUC, "            or not exists (select 1 from public.club_excepciones_resueltas z\n                            where z.location_id = p_location and z.tipo = 'TARJETA_MANUAL' and z.ref = m.id::text)", '')),
    'M11': ('C2', m(NUC, "where not m.fuera or m.est->'motivos' is distinct from '[]'::jsonb", 'where true')),
    'M12': ('B2', m(NUC, "else ex.detalle - 'revisada_por_app' end)", 'else ex.detalle end)')),
    'M13': ('A1 B6', m(NUC, "r.id is not null or ex.detalle ? 'revisada_por_app',", 'r.id is not null,')),
    'M14': ('D4', m(REP, "where not coalesce((x.detalle->>'fuera_del_periodo')::boolean, false)", 'where true')),
    'M15': ('D4', m(REP, "where x.resuelta and not x.detalle ? 'revisada_por_app'", 'where x.resuelta')),
    'M16': ('E5', 'grant execute on function public._club_tarjeta_vieja_estado(uuid) to authenticated;'),
    'M17': ('E4', m(NUC, "where m.location_id = p_location and m.origen = 'app' and m.tipo = 'tarjeta' and m.cupon_id is null", "where m.origen = 'app' and m.tipo = 'tarjeta' and m.cupon_id is null")),
    'M18': ('A9 J6 J7', m(EST, "if v_dnull then v_mot := v_mot || 'descuento_sin_dato'::text;", 'if v_dnull then null;')),
    'M19': ('A6 A7 L2', m(EST, "        then 'falta_cierre' else 'sin_factura' end::text;\n    end if;", "        then 'sin_factura' else 'sin_factura' end::text;\n    end if;")),
    'M20': ('H2 H4 H6', m(EST, 'and t.id = any (public._club_movimiento_facturas(v.id))) z;', 'and false) z;')),
    'M21': ('H1 H3 H6', m(EST, "'numero_factura', t.numero_factura), null)", "'numero_factura', '0'), null)")),
    'M22': ('H6', m(EST, '    exit when cardinality(v_mas) = cardinality(v_movs);\n    v_movs := v_mas;', '    v_movs := v_mas;')
            + "select pg_temp.mutar('" + EST + "', $m$unnest(public._club_movimiento_facturas(q.id)) f(id);$m$, $m$unnest(public._club_movimiento_facturas(q.id)) f(id); exit;$m$);"),
    'M23': ('H7', m(EST, 'greatest(sum(t.pax_nativo), sum(t.pax) filter (where t.pax_nativo = 0))', 'greatest(sum(t.pax_nativo), sum(t.pax))')),
    'M24': ('H8', m(EST, 'on v.id = cm.movimiento_id and', 'on false and')),
    'M25': ('J1 J2 J4 J5', m(EST, "if v_no10 then v_mot := v_mot || 'descuento_no_es_10'::text; end if;", '')),
    'M26': ('J3', m(EST, '- c_pct) > 0.5', '- c_pct) > 0.1')),
    'M27': ('J4', m(EST, '- c_pct) > 0.5', '- c_pct) > 2')),
    'M28': ('L2', m(RES, "p_tipo = 'TARJETA_MANUAL' and public.", "false and public.")),
    'M29': ('L1', m(EST, "when now() < m.fecha_visita + interval '24 hours' and (", 'when (')),
}


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


a = sys.argv[1:]
if '--lista' in a:
    for k, (casos, _) in MUT.items():
        print(k, casos)
    raise SystemExit
sql = (R / 'scripts/sql/331_pruebas.sql').read_text()
marca = '\n-- @@331@@\n'
if sql.count(marca) != 1:
    raise SystemExit('falta el marcador @@331@@')
mut = EDITAR + MUT[a[a.index('--mutar') + 1]][1] if '--mutar' in a else ''
print(sql.replace(marca, '\n' + cuerpo('supabase/migrations/331_club_tarjeta_vieja_rara.sql') + '\n' + mut + '\n'))
