#!/usr/bin/env python3
"""
Corre scripts/sql/237_pruebas.sql (club_caja_miembros y club_caja_solicitudes_socio: el Club en la pestaña «Miembros» de
la Caja, solo lectura y por local): llena los marcadores con el cuerpo de la 237 y el de su rollback, todo dentro de una
transacción que termina en ROLLBACK, y sale 1 si algún caso falla o no hay resultado. Corre ANTES de aplicar (R15):
Postgres 16 local armado con local_armar_base.sh (sin la 237; con la 236).

  python3 scripts/sql/237_pruebas.py --local "host=<socket> port=5499 user=pgv dbname=X" --semilla-local
  python3 scripts/sql/237_pruebas.py ... --mutar todas   # cada mutación tiene que hacer caer sus casos
  python3 scripts/sql/237_pruebas.py --armar [--mutar X] # solo imprime el SQL armado (no conecta a nada)

--semilla-local: crea, DENTRO de la transacción descartada, un owner ficticio (la base local no trae usuarios).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/237_club_caja_miembros_lectura.sql'
ROLLBACK = RAIZ / 'scripts/sql/237_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/237_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8237-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8237-0000000000aa';
"""

# nombre → ([(texto de la 237, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # cualquier rol con sesión entra a la lista (contador, salonero)
    'sin_rol_lista': ([("  if v_rol is null or v_rol not in ('owner','manager','cajero') then\n    raise exception 'Sin permiso' using errcode = '42501';\n  end if;\n  if p_location is null or not public.puede_ver_local(p_location) then\n    raise exception 'Sin permiso en ese local' using errcode = '42501';\n  end if;\n  return query\n    select m.id",
                        "  if v_rol is null then\n    raise exception 'Sin permiso' using errcode = '42501';\n  end if;\n  if p_location is null or not public.puede_ver_local(p_location) then\n    raise exception 'Sin permiso en ese local' using errcode = '42501';\n  end if;\n  return query\n    select m.id", 1)], {'02'}),
    # cualquier rol entra a las solicitudes
    'sin_rol_solicitudes': ([("  if v_rol is null or v_rol not in ('owner','manager','cajero') then\n    raise exception 'Sin permiso' using errcode = '42501';\n  end if;\n  if p_location is null or not public.puede_ver_local(p_location) then\n    raise exception 'Sin permiso en ese local' using errcode = '42501';\n  end if;\n  return query\n    select q.miembro_id",
                              "  if v_rol is null then\n    raise exception 'Sin permiso' using errcode = '42501';\n  end if;\n  if p_location is null or not public.puede_ver_local(p_location) then\n    raise exception 'Sin permiso en ese local' using errcode = '42501';\n  end if;\n  return query\n    select q.miembro_id", 1)], {'06'}),
    # no exige que el local pedido sea del usuario (las dos funciones)
    'sin_local_propio': ([("  if p_location is null or not public.puede_ver_local(p_location) then\n", "  if p_location is null then\n", 2)], {'03', '06'}),
    # la lista devuelve todos los locales
    'sin_filtro_lista': ([("     where m.location_id = p_location\n     order by m.nombre;", "     order by m.nombre;", 1)], {'01'}),
    # las solicitudes devuelven todos los locales
    'sin_filtro_solicitudes': ([("     where q.atendida_en is null and m.location_id = p_location\n", "     where q.atendida_en is null\n", 1)], {'05'}),
    # el WhatsApp completo
    'wa_completo': ([("then right(d, 4) end", "then d end", 1)], {'04'}),
    # sin rastro
    'sin_auditoria': ([("  perform public.club_auditar('caja_miembros_listar',", "  perform public.club_auditar('otra_cosa',", 1)], {'07'}),
    # rastro sin tope: una fila por cada apertura (lo que marcó el verificador del #478)
    'sin_tope': ([("and a.en > now() - interval '12 hours') then", "and false) then", 1)], {'11', '12'}),
    # tope por persona, sin el local: el owner que abre A y después B deja una sola fila
    'tope_sin_local': ([("                    and a.despues->>'location' = p_location and a.en", "                    and a.en", 1)], {'13'}),
    # ventana más corta que 12 h: la fila de hace 11 h ya no frena
    'ventana_corta': ([("interval '12 hours') then", "interval '10 hours') then", 1)], {'12'}),
    # ventana más larga que 12 h: la fila de hace 13 h todavía frena
    'ventana_larga': ([("interval '12 hours') then", "interval '14 hours') then", 1)], {'12'}),
    # la lista devuelve error: la batería tiene que MARCAR caso por caso (no abortar)
    'lista_error': ([("  return query\n    select m.id", "  raise exception 'roto a propósito' using errcode = 'P0001';\n  return query\n    select m.id", 1)],
                    {'01', '04', '07', '08', '11', '12', '13'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 237')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


def armar(mutar: str | None, semilla: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, fn in (('@@237@@', cuerpo), ('@@237R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'237_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '237 FALLA' in l or '237 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'237-FALLAN: ([0-9a-z,]+)', p.stderr)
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
