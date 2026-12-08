#!/usr/bin/env python3
"""
Corre scripts/sql/240_pruebas.sql (club_socio_visitas: sección «Visitas» de la ficha del socio, solo lectura, owner y
manager con el filtro de local de la ficha): llena los marcadores con el cuerpo de la 240 y el de su rollback, todo dentro de una
transacción que termina en ROLLBACK, y sale 1 si algún caso falla o no hay resultado. Corre ANTES de aplicar (R15):
Postgres 16 local armado con local_armar_base.sh (sin la 240).

  python3 scripts/sql/240_pruebas.py --local "host=<socket> port=5499 user=pgv dbname=X" --semilla-local
  python3 scripts/sql/240_pruebas.py ... --mutar todas   # cada mutación tiene que hacer caer sus casos
  python3 scripts/sql/240_pruebas.py --armar [--mutar X] # solo imprime el SQL armado (no conecta a nada): así se
                                                         # corre en staging (conector o Management API), que termina en ROLLBACK

--semilla-local: crea, DENTRO de la transacción descartada, un owner ficticio (la base local no trae usuarios).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/240_club_socio_visitas.sql'
ROLLBACK = RAIZ / 'scripts/sql/240_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/240_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8240-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8240-0000000000aa';
"""

# nombre → ([(texto de la 240, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # el manager ve también las visitas de otros locales (sin el filtro de local sobre la visita)
    'sin_filtro_visitas': ([("       and public.club_ve_ficha(v.location_id)\n", "", 1)], {'02', '18'}),
    # el manager abre la ficha de otro local (sin club_exigir_local_de)
    'sin_filtro_ficha': ([("  perform public.club_exigir_local_de(v_loc);", "  -- sin control de la ficha", 1)], {'03'}),
    # M2: control propio con texto crudo que la app no traduce (lo que tenía la ronda 1)
    'texto_crudo': ([("  perform public.club_exigir_local_de(v_loc);",
                      "  if not public.club_ve_ficha(v_loc) then raise exception 'Esta ficha es de otro local' using errcode = '42501'; end if;", 1)], {'03'}),
    # orden ascendente: la más vieja arriba
    'orden_asc': ([("order by v.registrada_en desc, v.id desc", "order by v.registrada_en asc, v.id asc", 1)], {'01', '02', '06', '18'}),
    # cualquier rol con sesión
    'sin_rol': ([("v_rol not in ('owner','manager')", "v_rol not in ('owner','manager','cajero','contador')", 1)], {'04'}),
    # X3: sin la guarda del rol nulo (usuario inactivo)
    'sin_rol_null': ([("if v_rol is null or v_rol not in", "if v_rol not in", 1)], {'17'}),
    # la página siguiente repite la última fila (<= en vez de <)
    'pagina_repite': ([("(v.registrada_en, v.id) < (p_antes, p_antes_id)", "(v.registrada_en, v.id) <= (p_antes, p_antes_id)", 1)], {'06', '15', '16'}),
    # X1: el cursor ignora el id (salta los empates en el corte)
    'sin_id_cursor': ([("(v.registrada_en, v.id) < (p_antes, p_antes_id)", "v.registrada_en < p_antes", 1)], {'15'}),
    # sin el cruce con el PoS (solo el número del pos_ref): una visita por pedido cruzada no mostraría su factura
    'sin_cruce': ([("from unnest(public.club_cruce_facturas(v.location_id, v.pos_ref, null))", "from unnest('{}'::uuid[])", 1)], {'08'}),
    # sin el tope de página
    'sin_tope': ([("limit least(greatest(coalesce(p_limite, 20), 1), 100)", "limit p_limite", 1)], {'12', '16'}),
    # X2: tope de 1000 en vez de 100
    'tope_1000': ([("limit least(greatest(coalesce(p_limite, 20), 1), 100)", "limit least(greatest(coalesce(p_limite, 20), 1), 1000)", 1)], {'16'}),
    # la función devuelve error: la batería tiene que MARCAR caso por caso (no abortar)
    'todo_error': ([("  return query\n    select v.id", "  raise exception 'roto a propósito' using errcode = 'P0001';\n  return query\n    select v.id", 1)],
                   {'01', '02', '06', '07', '08', '09', '10', '12', '15', '16', '18'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 240')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


def armar(mutar: str | None, semilla: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, fn in (('@@240@@', cuerpo), ('@@240R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'240_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '240 FALLA' in l or '240 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'240-FALLAN: ([0-9a-z,]+)', p.stderr)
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
