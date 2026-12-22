#!/usr/bin/env python3
"""Arma la batería de la 306 (no conecta a nada: imprime el SQL).
  306_pruebas.py            aplica la 306 dentro de la transacción (base en la 304)
  306_pruebas.py --mutar M  además rompe algo a propósito: tiene que FALLAR en los casos que dice --lista
  306_pruebas.py --lista    mutación y casos que tienen que caer
Uso local: python3 scripts/sql/306_pruebas.py | psql -X -d <base en la 304>"""
import sys
from pathlib import Path

R = Path(__file__).resolve().parents[2]
E = "select pg_temp.editar('{}', $m${}$m$, $m${}$m$);"
VIS, ASI = 'public.club_socio_visita_base(uuid,jsonb,uuid,text)', 'public.club_socio_asignar_factura(text,uuid,uuid,uuid)'
EXC, NUC = 'public.club_excepciones__nucleo(date,date,text,text)', 'public._pos_descuentos_cruce_nucleo(text,date,date,text)'
BUS = 'public.club_socio_buscar_caja(text,text)'
MUT = {
    'M1': ('C1 C4 C7', E.format(VIS, "perform public._club_socio_activar_uso(p_miembro, v_loc, now(), 'qr');", 'null;')),
    'M2': ('C5', E.format(VIS, 'if v_primera and v_r.mayor_edad_en is null then', 'if false then')),
    'M3': ('D8 D9 F4', E.format(ASI, "if not coalesce((v_tc->>'libre')::boolean, false) then", 'if false then')),
    'M4': ('D8 D9 F4', E.format(ASI, 'public.club_socio_tope_comida(p_miembro, p_location, t.fecha_registra)', 'public.club_socio_tope_comida(p_miembro, p_location, now())')),
    'M5': ('D10 D12', E.format(ASI, "if v_banda is distinct from '15' and", 'if false and')),
    'M6': ('D9 F4', E.format(ASI, '  if v_prim then', '  if false then')),
    'M7': ('C8 D12', E.format(NUC, "when r.k not in ('club_tarjeta', 'club_socio') then", 'when true then')),
    'M8': ('D1', E.format(BUS, 'and public.club_puede_ver_local(m.location_id)', '')),
    'M9': ('E5', E.format(BUS, '>= v_tope then', '>= 100000 then')),
    'M10': ('G2', E.format(EXC, 'and not (t.f >= v_art and exists (select 1 from rgo where rgo.tid = t.id))', '')),
    'M11': ('G1', E.format(EXC, 'and (t.fecha_registra < v_art or not coalesce(z.codigo_producto in', 'and (true or not coalesce(z.codigo_producto in')),
    'M12': ('G4', E.format(EXC, 'and ((t.f >= v_art and t.dcto > 0)', 'and ((false)')),
    'M13': ('E3', 'grant execute on function public.club_socio_asignar_factura(text, uuid, uuid, uuid) to anon;'),
    'M14': ('A5', "update public.club_miembro_roles set provisional_hasta = now() where rol = 'socio' and estado = 'activo';"),
    'M15': ('D7', E.format(ASI, "and x.pos_ref->>'ticket_id' = p_ticket::text;", 'and false;')),
    'M16': ('I1 I2 I3 I4', E.format(NUC, 'and tb.fr between rx.ini and rx.fin', '')),
    'M17': ('J1', E.format(ASI, "where mv.tipo = 'canje' and", "where false and")),
    'M18': ('K1 K2 K3', "update public.club_config_global set aviso_anterior = null;"),
    'M19': ('K4', E.format('public._club_aviso_que_vale(text,text)', 'and now() < g.aviso_anterior_hasta', '')),
    'M20': ('I6', E.format('public.club_excepciones__nucleo(date,date,text,text)', "and c.registro <> 'club_anotado' ", '')),
    'M21': ('I7', E.format(NUC, 'and (tb.ab is null or rx.ult is null or tb.ab <= rx.ult)', '')),
    'M22': ('I7', E.format(NUC, 'where z.id = any (rx.ids)) mm(ar, me)', 'where false) mm(ar, me)')),
    'M23': ('I8', E.format(NUC, "(cand.k = 'club_anotado'), ", '')),
}


def cuerpo(ruta: str) -> str:
    return '\n'.join(l for l in (R / ruta).read_text().splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


a = sys.argv[1:]
if '--lista' in a:
    for k, (casos, _) in MUT.items():
        print(k, casos)
    raise SystemExit
sql = (R / 'scripts/sql/306_pruebas.sql').read_text()
marca = '\n-- @@306@@\n'
if sql.count(marca) != 1:
    raise SystemExit('falta el marcador @@306@@')
m = MUT[a[a.index('--mutar') + 1]][1] if '--mutar' in a else ''
print(sql.replace(marca, '\n' + cuerpo('supabase/migrations/306_club_descuento_y_primer_uso.sql') + '\n' + m + '\n'))
