#!/usr/bin/env python3
"""
Corre scripts/sql/243_pruebas.sql (Club por local: cada usuario lee y opera el Club solo en sus locales; sin local, en
ninguno): llena los marcadores con el cuerpo de la 243 y el de su rollback, todo dentro de una transacción que termina en
ROLLBACK, y sale 1 si algún caso falla o no hay resultado. Corre ANTES de aplicar (R15): Postgres 16 local armado con
local_armar_base.sh (HASTA=242), o staging con --armar (el conector corre el SQL armado, que termina en ROLLBACK).

  python3 scripts/sql/243_pruebas.py --local "host=<socket> port=5499 user=pgv dbname=X" --semilla-local
  python3 scripts/sql/243_pruebas.py ... --mutar todas   # cada mutación tiene que hacer caer sus casos (R41)
  python3 scripts/sql/243_pruebas.py --armar [--mutar X] # solo imprime el SQL armado (no conecta a nada)

--semilla-local: crea, DENTRO de la transacción descartada, un owner ficticio (la base local no trae usuarios).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/243_club_por_local.sql'
ROLLBACK = RAIZ / 'scripts/sql/243_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/243_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8243-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8243-0000000000aa';
insert into public.locations (id, name) values ('santa-teresa', 'Local Ficticio ST') on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values ('santa-teresa', 'Club Ficticio ST', false) on conflict do nothing;
"""

_GUARDA = "  if public.get_my_role() is null or public.get_my_role() in ('owner', 'contador') then\n    return;\n  end if;"
_MANAGER = "  if public.get_my_role() is distinct from 'manager'::public.user_role then\n    return;\n  end if;"
_RLS_MIEMBROS = ("alter policy club_staff_select on public.club_miembros using (\n  public.get_my_role() is not null\n"
                 "  and public.get_my_role() = any (array['owner', 'manager', 'cajero', 'contador']::public.user_role[])\n"
                 "  and ((select public.get_my_role()) = any (array['owner', 'contador']")

# nombre → ([(texto de la 243, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # los cortes por p_location y por id vuelven a ser solo del manager (lo de antes de la 243)
    'exigir_solo_manager': ([(_GUARDA, _MANAGER, 2)], {'17', '18'}),
    # el filtro de las listas vuelve a ser solo del manager
    've_ficha_solo_manager': ([("  select public.get_my_role() is null\n      or public.get_my_role() in ('owner', 'contador')\n",
                                "  select public.get_my_role() is distinct from 'manager'::public.user_role\n", 1)], {'19'}),
    # sin local = santa-teresa (el defecto de la 091) en vez de ninguno
    'sin_local_santa_teresa': ([("      then coalesce((select array_agg(l.id order by l.id) from public.locations l), array[]::text[])\n    else coalesce(",
                                 "      then coalesce((select array_agg(l.id order by l.id) from public.locations l), array[]::text[])\n"
                                 "    when not exists (select 1 from public.profile_locations pl where pl.profile_id = auth.uid()) then array['santa-teresa']\n"
                                 "    else coalesce(", 1)], {'01', '02', '05', '06', '15b', '21'}),
    # club_puede_ver_local con mis_locales() de la 091 (manager sin local → santa-teresa)
    'puede_ver_091': ([("p_location = any (public.club_mis_locales()), false)", "p_location = any (public.mis_locales()), false)", 1)], {'21'}),
    # la RLS de club_miembros deja pasar al cajero de cualquier local (lo de antes)
    'rls_miembros_cajero_todo': ([(_RLS_MIEMBROS, _RLS_MIEMBROS.replace("array['owner', 'contador']", "array['owner', 'contador', 'cajero']"), 1)],
                                 {'04', '05'}),
    # las seis funciones se quedan con puede_ver_local / mis_locales de la 091
    'sin_cambio_seis': ([("    execute v_new;\n", "", 1),
                         ("      raise exception '243: % quedó con puede_ver_local / mis_locales', r.fn;", "      null;", 1)],
                        {'15b', '21', '22'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 243')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


def armar(mutar: str | None, semilla: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, fn in (('@@243@@', cuerpo), ('@@243R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'243_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '243 FALLA' in l or '243 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'243-FALLAN: ([0-9a-z,]+)', p.stderr)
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
