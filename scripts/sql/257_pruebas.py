#!/usr/bin/env python3
"""
Corre scripts/sql/257_pruebas.sql (Proveedores PR 4: alta y edición de proveedores solo por las vías previstas): llena los
marcadores con el cuerpo de la 257 y el de su rollback, todo dentro de una transacción que termina en ROLLBACK, y sale 1
si algún caso falla o no hay resultado. Mide la matriz rol × operación ANTES, DESPUÉS y después del rollback.

  python3 scripts/sql/257_pruebas.py --armar [--mutar X] [--informe] # solo imprime el SQL armado (no conecta a nada);
                                                          # --informe: con todo verde aborta con la matriz y P2
  python3 scripts/sql/257_pruebas.py --local "<conexión>" --semilla-local [--mutar todas]
  python3 scripts/sql/257_pruebas.py --listar             # nombres de las mutaciones y los casos que tienen que caer

Con --mutar, el SQL armado tiene que abortar con «257-FALLAN: …» y traer al menos los casos esperados (R41).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/257_proveedor_via_prevista.sql'
ROLLBACK = RAIZ / 'scripts/sql/257_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/257_pruebas.sql'
SEMILLA = """
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8257-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8257-0000000000aa';
"""

# nombre → ([(texto de la 257, reemplazo, veces)], casos que tienen que caer)
MUTACIONES: dict[str, tuple] = {
    # la política de INSERT queda abierta (el trigger frena igual: cae el catálogo)
    'politica_abierta': ([("  with check (get_my_role() = 'owner'::user_role);", "  with check (true);", 1)], {'C1'}),
    # sin lista blanca: manager y cajero cambian cualquier columna que no cuiden la 215 ni la 257
    'sin_lista_blanca': ([("  if v_rol in ('manager', 'cajero') and v_otras is null then", "  if v_rol in ('manager', 'cajero') then", 1)], {'B-U3', 'C4'}),
    # el trigger también mira las funciones SECURITY DEFINER y el sistema: rompe «+ Nuevo Proveedor» y al sistema
    'mira_definer': ([("  if current_user not in ('authenticated', 'anon') then", "  if false then", 1)], {'B-R1', 'C5'}),
    # sin segunda llave en el INSERT (solo queda la política)
    'insert_trigger_abierto': ([("    if v_rol <> 'owner' then\n      raise exception 'VIA_PREVISTA: un proveedor nuevo",
                                 "    if false then\n      raise exception 'VIA_PREVISTA: un proveedor nuevo", 1)], {'B-I1', 'C3'}),
    # D-3 roto: el contador queda como el cajero
    'contador_bloqueado': ([("  if v_rol in ('owner', 'contador') then\n    return new;", "  if v_rol in ('owner') then\n    return new;", 1)], {'B-U3', 'C4'}),
}


def _sacar_beg_com(txt: str) -> str:
    return '\n'.join(l for l in txt.splitlines() if l.strip().lower() not in ('begin;', 'commit;'))


def cuerpo(mutar: str | None) -> str:
    mig = MIG.read_text(encoding='utf-8')
    if mutar:
        for viejo, nuevo, veces in MUTACIONES[mutar][0]:
            if mig.count(viejo) != veces:
                sys.exit(f'mutación {mutar}: el ancla no está (o está repetida) en la 257')
            mig = mig.replace(viejo, nuevo)
    return _sacar_beg_com(mig)


def cuerpo_rollback(_mutar: str | None) -> str:
    return _sacar_beg_com(ROLLBACK.read_text(encoding='utf-8'))


def armar(mutar: str | None, semilla: bool = False) -> str:
    sql = BATERIA.read_text(encoding='utf-8')
    for marca, fn in (('@@257@@', cuerpo), ('@@257R@@', cuerpo_rollback)):
        sql, n = re.subn(r'(?m)^ *-- ' + re.escape(marca) + r'.*$', lambda _: fn(mutar), sql)
        if n != 1:
            sys.exit(f'257_pruebas.sql: falta el marcador «-- {marca}» (o está repetido)')
    if semilla:
        sql = sql.replace('\nbegin;\n', '\nbegin;\n' + SEMILLA, 1)
    return sql


def correr(sql: str, local: str) -> list[dict]:
    p = subprocess.run(['psql', local, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    for l in p.stderr.splitlines():
        if '257 FALLA' in l or '257 RESUMEN' in l:
            print('   ', l.split('WARNING:  ')[-1].split('NOTICE:  ')[-1][:300])
    if p.returncode != 0:
        m = re.search(r'257-FALLAN: ([0-9A-Za-z,-]+)', p.stderr)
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
    if '--listar' in args:
        for n, (_, casos) in MUTACIONES.items():
            print(n, sorted(casos))
        return
    if mutar and mutar != 'todas' and mutar not in MUTACIONES:
        sys.exit(f'mutación desconocida: {mutar} (hay: {", ".join(MUTACIONES)})')
    if '--armar' in args:
        sql = armar(None if mutar == 'todas' else mutar, semilla)
        if '--informe' in args:
            # para el conector de staging (no devuelve notices): si todo pasa, aborta a propósito con la matriz y P2
            sql = sql.rstrip()
            assert sql.endswith('rollback;')
            sql = sql[:-len('rollback;')] + (
                "do $i$ begin raise exception '257-INFORME (todo pasó; aborta a propósito) %', (select json_agg(json_build_object("
                "'caso', split_part(caso, ' ', 1), 'detalle', detalle) order by n) from _r257 where caso ~ '^(A-|B-|P2)'); end $i$;\nrollback;\n")
        print(sql)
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
