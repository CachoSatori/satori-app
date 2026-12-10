#!/usr/bin/env python3
"""
Corre scripts/sql/244_pruebas.sql (conteo físico C1: esquema, permisos, aparato sin sesión, I16 y stock en tres fechas):
llena los marcadores con el cuerpo de la 244 y el de su rollback, todo dentro de una transacción que termina en ROLLBACK,
y sale 1 si algún caso falla o no hay resultado. Corre ANTES de aplicar (R15): Postgres 16 local armado con
local_armar_base.sh (HASTA=243), o staging con --armar (el conector corre el SQL armado, que termina en ROLLBACK).

  python3 scripts/sql/244_pruebas.py --local "host=<socket> port=5499 user=pgv dbname=X" --semilla-local
  python3 scripts/sql/244_pruebas.py ... --mutar todas   # cada mutación tiene que hacer caer sus casos (R41)
  python3 scripts/sql/244_pruebas.py --armar [--mutar X] # solo imprime el SQL armado (no conecta a nada)

--semilla-local: crea, DENTRO de la transacción descartada, un owner ficticio (la base local no trae usuarios).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/244_inv_conteo_esquema.sql'
ROLLBACK = RAIZ / 'scripts/sql/244_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/244_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8244-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8244-0000000000aa';
insert into public.locations (id, name) values ('santa-teresa', 'Local Ficticio ST') on conflict (id) do nothing;
"""

# nombre → ([(texto de la 244, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # I16 apagado: quien contó aprueba su propio conteo
    'i16_apagado': ([("  if e.perfil_id = auth.uid()\n     or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid()) then",
                      "  if false then", 1)], {'11', '12'}),
    # un lugar parcial no frena el ancla (se borra la condición «todos los lugares aprobados»)
    'parcial_ancla': ([("                             and e.tipo = 'completo' and e.aprobado_en is not null))\n$$;",
                        "                             and e.tipo = 'completo' and e.aprobado_en is not null) and false)\n$$;", 1)], {'11', '17'}),
    # convención de cierre en vez de apertura: el flujo del día del conteo queda ANTES
    'cierre_no_apertura': ([("coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= b.ancla",
                             "coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) > b.ancla", 1)], {'13', '18', '24'}),
    # FE tardía: los flujos no se cortan en el ancla (entra todo lo anterior)
    'fe_tardia': ([("coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= b.ancla",
                    "coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= b.ancla - 3650", 1)], {'14', '18'}),
    # el momento es la emisión aunque haya recepción
    'emision_no_recepcion': ([("coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= b.ancla",
                               "m.fecha >= b.ancla", 1)], {'14'}),
    # el jefe de un área configura cualquier área de su local
    'jefe_cualquier_area': ([("where j.vigente and j.location_id = p_local and j.area = p_area", "where j.vigente and j.location_id = p_local", 1)],
                            {'04', '27'}),
    # el aparato recibe stock (la última cantidad aprobada) en el catálogo
    'aparato_recibe_stock': ([("'banda_min', b.minimo, 'banda_max', b.maximo)", "'banda_min', b.minimo, 'banda_max', b.maximo, 'stock', b.cantidad)", 1)],
                             {'19'}),
    # «la vez pasada» se muestra siempre, aunque el valor esté dentro de la banda
    'vez_pasada_siempre': ([("  if b.minimo is null or p_valor is null or (p_valor >= b.minimo and p_valor <= b.maximo) then",
                             "  if b.minimo is null then", 1)], {'21'}),
    # anon puede leer las tablas
    'anon_lee_tablas': ([("execute format('grant select on table public.%I to authenticated', t);",
                          "execute format('grant select on table public.%I to anon, authenticated', t);", 1)], {'25'}),
    # «completo» al que le faltan productos se guarda completo
    'completo_con_faltantes': ([("  if v_tipo = 'completo' and v_faltan > 0 then v_tipo := 'parcial'; end if;", "", 1)], {'15'}),
    # un producto puede estar en dos áreas
    'producto_dos_areas': ([("              where o.area <> v.area and o.location_id = v.location_id) then", "              where false) then", 1)], {'07'}),
    # B9 apagado: se acepta cualquier fecha vieja
    'b9_apagado': ([("  if public._inv_hoy_cr() > v_fecha + 1 then", "  if false then", 1)], {'23'}),
    # aparato de otro local lee el lugar
    'aparato_otro_local': ([("  if not found or lg.location_id <> d.location_id or not (lg.area = any (d.areas)) then", "  if not found then", 1)], {'22'}),
    # ── ronda 2 (verificador independiente y decisiones del dueño, 10-dic)
    'local_091': ([('    else coalesce((select array_agg(pl.location_id order by pl.location_id) from public.profile_locations pl\n                    where pl.profile_id = auth.uid()), array[]::text[])', '    else public.mis_locales()', 1)], {'32'}),
    'producto_fuera_del_lugar': ([('where pl.lugar_id = v_lugar.id and pl.producto_id = v_prod and pl.activo and p.activo', 'where pl.producto_id = v_prod', 1)], {'33'}),
    'empleados_sin_local': ([('     and (e.location_id = p_local\n          or', '     and (true\n          or', 1)], {'20'}),
    'sin_carga': ([("  update public.employees e set location_id = 'santa-teresa'\n", '  update public.employees e set location_id = e.location_id\n', 1)], {'34'}),
    'sin_tope': ([("where not ok and en > now() - interval '15 minutes') >= 20 then", "where not ok and en > now() - interval '15 minutes') >= 100000 then", 1)], {'36'}),
    'sin_vencimiento': ([("\n     and vence_en > now() and coalesce(ultimo_uso, habilitado_en) > now() - interval '35 days';", ';', 1)], {'35'}),
    'revision_sin_aparato': ([("'habilitado_por', d.habilitado_por,\n                                                   'habilitado_por_nombre', ph.full_name", "\n                                                   'habilitado_por_nombre', ph.full_name", 1)], {'37'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 244')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


def armar(mutar: str | None, semilla: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, fn in (('@@244@@', cuerpo), ('@@244R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'244_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '244 FALLA' in l or '244 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'244-FALLAN: ([0-9a-z,]+)', p.stderr)
        if m:
            return [{'caso': c, 'ok': False} for c in m.group(1).split(',')]
        sys.exit(f'ERROR: {p.stderr[:800]}')
    linea = next((l for l in p.stdout.splitlines() if l.startswith('[{')), None)
    if not linea:
        sys.exit(f'SIN RESULTADO: {p.stdout[:400]}')
    return json.loads(linea)


def main() -> None:
    args = sys.argv[1:]
    mutar = args[args.index('--mutar') + 1] if '--mutar' in args else None
    semilla = '--semilla-local' in args
    if mutar and mutar != 'todas' and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar} (hay: {", ".join(MUTACIONES)})')
    if '--armar' in args:
        print(armar(None if mutar == 'todas' else mutar, semilla))
        return
    if '--local' not in args:
        sys.exit('falta --local "<conexión>" (la batería escribe datos ficticios: solo Postgres local)')
    local = args[args.index('--local') + 1]
    if mutar:
        malas = []
        for nombre in (MUTACIONES if mutar == 'todas' else [mutar]):
            caen = {c['caso'].split(' ')[0] for c in correr(armar(nombre, semilla), local) if not c['ok']}
            esperadas = MUTACIONES[nombre][1]
            print(f"{'muerde' if esperadas <= caen else 'NO MUERDE'} {nombre}: caen {sorted(caen)} (esperadas {sorted(esperadas)})")
            if not esperadas <= caen:
                malas.append(nombre)
        sys.exit(1 if malas else 0)
    casos = correr(armar(None, semilla), local)
    for c in casos:
        print(('ok   ' if c['ok'] else 'FALLA ') + c['caso'] + (f" · {c['detalle']}" if c.get('detalle') else ''))
    caen = [c for c in casos if not c['ok']]
    print(f'── {len(casos)} casos · {len(casos) - len(caen)} ok')
    sys.exit(1 if caen else 0)


if __name__ == '__main__':
    main()
