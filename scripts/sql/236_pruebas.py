#!/usr/bin/env python3
"""
Corre scripts/sql/236_pruebas.sql (club_socio_sumar_rol: sumar el rol de socio a un miembro con otro rol): llena los marcadores con el
cuerpo de la 236 y el de su rollback, todo dentro de una transacción que termina en ROLLBACK, y sale 1 si algún caso
falla o no hay resultado. Corre ANTES de aplicar (R15): Postgres 16 local armado con local_armar_base.sh (sin la 236).

  python3 scripts/sql/236_pruebas.py --local "host=/tmp port=5499 user=pgv dbname=X" --semilla-local
  python3 scripts/sql/236_pruebas.py ... --mutar todas   # cada mutación tiene que hacer caer sus casos
  python3 scripts/sql/236_pruebas.py --armar [--mutar X] # solo imprime el SQL armado (no conecta a nada)

--semilla-local: crea, DENTRO de la transacción descartada, un owner ficticio (la base local no trae usuarios).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/236_club_socio_sumar_rol.sql'
ROLLBACK = RAIZ / 'scripts/sql/236_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/236_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8236-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8236-0000000000aa';
"""

# nombre → ([(texto de la 236, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # sin «verifiqué residencia»
    'sin_residencia': ([("  if coalesce(p_verifico_residencia, false) is not true then\n", "  if false then\n", 1)], {'01'}),
    # sin «mayor de 18» (ni el chequeo propio ni el de club_socio_mayor_edad_registrar)
    'sin_edad': ([("  if coalesce(p_mayor_edad, false) is not true then\n", "  if false then\n", 1),
                  ("club_socio_mayor_edad_registrar(p_miembro, p_mayor_edad, 'sumar_rol')", "club_socio_mayor_edad_registrar(p_miembro, true, 'sumar_rol')", 1)],
                 {'01'}),
    # cualquier rol con sesión entra
    'sin_rol': ([("  if v_rol is null or v_rol not in ('owner','manager','cajero') then\n", "  if v_rol is null then\n", 1)], {'02'}),
    # el manager suma fichas de otro local
    'sin_local_ficha': ([("  perform public.club_exigir_local_de((select m.location_id from public.club_miembros m where m.id = p_miembro));   -- y la ficha\n", "", 1)], {'03'}),
    # activo sin provisional: nadie lo confirma ni queda quién lo cargó, y la solicitud sigue abierta
    'sin_provisional': ([("  perform public.club_socio_provisional(p_miembro, v_cfg.socio_provisional_dias);\n", "", 1)], {'04', '05', '08'}),
    # toca los otros roles
    'toca_otros': ([("  v_sol := exists (", "  update public.club_miembro_roles set actualizado_en = now() - interval '1 day' where miembro_id = p_miembro and rol <> 'socio';\n  v_sol := exists (", 1)], {'06'}),
    # cambia el link del portal
    'cambia_portal': ([("  v_sol := exists (", "  update public.club_miembros set token_portal = encode(extensions.gen_random_bytes(32), 'hex') where id = p_miembro;\n  v_sol := exists (", 1)], {'06'}),
    # sin auditoría
    'sin_auditoria': ([("  perform public.club_auditar('socio_sumar_rol',", "  perform public.club_auditar('otra_cosa',", 1)], {'07'}),
    # sin exigir otro rol activo
    'sin_otro_rol': ([("  if jsonb_array_length(v_otros) = 0 then\n", "  if false then\n", 1)], {'09'}),
    # deja sumar a quien ya es socio (pisa el estado)
    'pisa_socio': ([("  if found and v_r.estado <> 'baja' then\n", "  if false then\n", 1)], {'09'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 236')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


def armar(mutar: str | None, semilla: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, fn in (('@@236@@', cuerpo), ('@@236R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'236_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '236 FALLA' in l or '236 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'236-FALLAN: ([0-9a-z,]+)', p.stderr)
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
