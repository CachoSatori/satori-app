#!/usr/bin/env python3
"""
Arma y corre scripts/sql/232_pruebas.sql (cerrar el libro viejo de stock: policies de ingredients, inventory_movements,
supplier_item_map e ingredient_prices; C-6, hallazgo 328). Todo termina en ROLLBACK.

  python3 scripts/sql/232_pruebas.py --armar [--local] [--mutar X]                  # imprime la batería armada (psql)
  python3 scripts/sql/232_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/232_pruebas.py --staging [--mutar todas | X]   # STAGING por la Management API (ref FIJO; termina
                                                                     # siempre en un ERROR con el resultado: no queda nada)
  python3 scripts/sql/232_pruebas.py --lista                         # mutaciones y casos que tienen que caer

--local: suma scripts/sql/232_preludio_local.sql (policies, trigger y grants como en PROD el 5-dic) para un Postgres 16
  armado con `PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita una base SIN la 232. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, os, re, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/232_cerrar_libro_viejo_stock.sql'
ROLLBACK = RAIZ / 'scripts/sql/232_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/232_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/232_pruebas.sql'
REF_STAGING = 'hwiatgicyyqyezqwldia'   # SOLO staging (regla 7): fijo, no se pasa por argumento

# La comprobación final de la migración frenaría casi toda mutación de permisos antes de que corran los casos: las
# mutaciones de permisos la apagan para que se vea que caen LAS PRUEBAS (y no solo la comprobación).
SIN_FIN = [("    raise exception '232: alguna policy de escritura", "    raise notice '232: alguna policy de escritura"),
           ("    raise exception '232: authenticated sigue con TRUNCATE", "    raise notice '232: authenticated sigue con TRUNCATE")]
OWNER = "(public.get_my_role() = 'owner') with check (public.get_my_role() = 'owner');"


def escritura(politica: str, roles: str) -> list[tuple[str, str]]:
    src = MIG.read_text()
    i = src.index(f'create policy {politica} on')
    j = src.index(OWNER, i) + len(OWNER)
    viejo = src[i:j]
    nuevo = viejo.replace(OWNER, f"(public.get_my_role() in ({roles})) with check (public.get_my_role() in ({roles}));")
    return [(viejo, nuevo)] + SIN_FIN


# nombre → ([(texto, reemplazo)] sobre la migración, casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # «revertir la policy»: la migración no cambia nada (solo la guarda) → todo vuelve a como está en prod
    'revertir': ([('-- ── 1. ingredients', '/* 232 revertida a propósito\n-- ── 1. ingredients'),
                  ('-- ── 6. Comprobación final', '232 revertida a propósito */\n-- ── 6. Comprobación final'),
                  ("    raise exception '232: no quedaron exactamente 8", "    raise notice '232: no quedaron exactamente 8")] + SIN_FIN,
                 {'1a', '1b', '1c', '2a', '2b', '2c', '3a', '3b', '4a', '4b', '5a', '5b', '8b', '8c', '8d', '8e'}),
    # el cajero sigue escribiendo inventory_movements
    'cajero_escribe_mov': (escritura('inv_mov_escribir_232', "'owner', 'cajero'"), {'1a', '1b', '1c'}),
    # el manager sigue escribiendo inventory_movements
    'manager_escribe_mov': (escritura('inv_mov_escribir_232', "'owner', 'manager'"), {'4a'}),
    # el cajero sigue escribiendo ingredients
    'cajero_escribe_ing': (escritura('ingredients_escribir_232', "'owner', 'manager', 'cajero'"), {'2a', '2b', '2c', '4b'}),
    # el cajero sigue escribiendo supplier_item_map / ingredient_prices
    'cajero_escribe_sim': (escritura('sim_escribir_232', "'owner', 'cajero'"), {'3a'}),
    'cajero_escribe_ip': (escritura('ip_escribir_232', "'owner', 'cajero'"), {'3b'}),
    # la escritura queda cerrada también para el owner (rompería lo que el owner hace en las pantallas en pausa)
    'owner_sin_escritura': ([("create policy inv_mov_escribir_232 on public.inventory_movements for all to authenticated\n"
                              "  using (public.get_my_role() = 'owner') with check (public.get_my_role() = 'owner');",
                              "create policy inv_mov_escribir_232 on public.inventory_movements for all to authenticated\n"
                              "  using (false) with check (false);")], {'6a', '6b'}),
    # el cajero pierde la lectura de inventory_movements (rompe la lista de la Bandeja)
    'cajero_sin_lectura_mov': ([("using (public.get_my_role() in ('owner', 'manager', 'contador', 'cajero'));",
                                 "using (public.get_my_role() in ('owner', 'manager', 'contador'));")], {'8a'}),
    # la lectura queda abierta a cualquier autenticado
    'lectura_abierta_mov': ([("create policy inv_mov_leer_232 on public.inventory_movements for select to authenticated\n"
                              "  using (public.get_my_role() in ('owner', 'manager', 'contador', 'cajero'));",
                              "create policy inv_mov_leer_232 on public.inventory_movements for select to authenticated\n"
                              "  using (true);")], {'8d'}),
    'lectura_abierta_ing': ([("create policy ingredients_leer_232 on public.ingredients for select to authenticated\n"
                              "  using (public.get_my_role() in ('owner', 'manager', 'contador'));",
                              "create policy ingredients_leer_232 on public.ingredients for select to authenticated\n"
                              "  using (true);")], {'8b', '8e'}),
    # el contador pierde la lectura
    'contador_sin_lectura': ([("create policy ingredients_leer_232 on public.ingredients for select to authenticated\n"
                               "  using (public.get_my_role() in ('owner', 'manager', 'contador'));",
                               "create policy ingredients_leer_232 on public.ingredients for select to authenticated\n"
                               "  using (public.get_my_role() in ('owner', 'manager'));")], {'7b'}),
    # TRUNCATE queda
    'truncate_queda': ([("revoke truncate on public.ingredients, public.inventory_movements, public.supplier_item_map, public.ingredient_prices\n"
                         "  from anon, authenticated;", "select 1;")] + SIN_FIN, {'5a', '5b'}),
    # TRUNCATE quitado solo a authenticated (anon lo conserva)
    'truncate_solo_authenticated': ([("  from anon, authenticated;", "  from authenticated;")], {'5c', '5f', '5g'}),
    # TRUNCATE quitado en 3 de las 4 tablas (queda en ingredient_prices)
    'truncate_sin_ip': ([("revoke truncate on public.ingredients, public.inventory_movements, public.supplier_item_map, public.ingredient_prices\n",
                          "revoke truncate on public.ingredients, public.inventory_movements, public.supplier_item_map\n")], {'5e', '5f', '5g'}),
    # ip_leer abierta al cajero
    'ip_leer_cajero': ([("create policy ip_leer_232 on public.ingredient_prices for select to authenticated\n"
                         "  using (public.get_my_role() in ('owner', 'manager', 'contador'));",
                         "create policy ip_leer_232 on public.ingredient_prices for select to authenticated\n"
                         "  using (public.get_my_role() in ('owner', 'manager', 'contador', 'cajero'));")], {'8f'}),
    # sin guarda: corre sobre policies que no son las de prod
    'sin_guarda': ([("  if v_md5 is distinct from '9f27d04e3b41aa8783a5118cfe81edaf' then", "  if false then")], {'90', '94'}),
}


# Mutaciones sobre la VUELTA ATRÁS (la migración queda como está): nombre → ([(texto, reemplazo)], casos que caen)
MUTACIONES_RB: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # la vuelta atrás no le devuelve TRUNCATE a anon
    'rollback_sin_truncate_anon': ([("  to anon, authenticated;", "  to authenticated;")], {'92'}),
}


def migracion(mutar: str | None) -> str:
    s = MIG.read_text()
    if mutar and mutar in MUTACIONES:
        cambios, _ = MUTACIONES[mutar]
        for viejo, nuevo in cambios:
            assert s.count(viejo) == 1, f'{mutar}: el ancla no está una sola vez: {viejo[:80]!r}'
            s = s.replace(viejo, nuevo)
    return s


def rollback_texto(mutar: str | None = None) -> str:
    rb = ROLLBACK.read_text()
    if mutar and mutar in MUTACIONES_RB:
        for viejo, nuevo in MUTACIONES_RB[mutar][0]:
            assert rb.count(viejo) == 1, f'{mutar}: el ancla no está una sola vez: {viejo[:80]!r}'
            rb = rb.replace(viejo, nuevo)
    rb = re.sub(r'^begin;\n', '', rb, count=1, flags=re.M)
    rb = re.sub(r'^commit;\n?', '', rb, count=1, flags=re.M)
    assert '$rb232t$' not in rb
    return '$rb232t$' + rb + '$rb232t$'


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    mig = migracion(mutar)
    assert '$mig232$' not in mig
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@232@@', mig)
    s = s.replace('@@232_texto@@', '$mig232$' + mig + '$mig232$')
    s = s.replace('@@232_rollback_texto@@', rollback_texto(mutar))
    assert not re.search(r'@@(preludio|232\w*)@@', s)
    return s


# En staging no hay psql: la cola de la batería se cambia por un ERROR con el resultado en JSON (la transacción nunca
# llega a commit: el error la aborta) y se lee del cuerpo de la respuesta.
_COLA = re.compile(r"\nselect n, case when ok[\s\S]*\nrollback;\n?$")
_FIN = ("\ndo $fin232r$ begin raise exception '232-RESULTADO %', (select jsonb_build_object('total', count(*), 'ok', count(*) filter (where ok),"
        " 'fallan', coalesce(jsonb_agg(split_part(caso, ' ', 1)) filter (where ok is not true), '[]'::jsonb)) from _r232)::text; end $fin232r$;\n")


def api_staging(sql: str) -> tuple[int, str]:
    """Management API sobre el ref FIJO de staging. Token: SUPABASE_ACCESS_TOKEN o el proxy de la sesión (nunca se imprime)."""
    req = urllib.request.Request(f'https://api.supabase.com/v1/projects/{REF_STAGING}/database/query', method='POST',
                                 data=json.dumps({'query': sql}).encode(),
                                 headers={'Authorization': f"Bearer {os.environ.get('SUPABASE_ACCESS_TOKEN', 'x')}",
                                          'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def correr_staging(sql: str) -> tuple[dict[str, bool], str]:
    out, n = _COLA.subn(lambda _: _FIN, sql)
    assert n == 1, 'no encontré la cola de la batería'
    _, txt = api_staging(out)
    m = re.search(r'232-RESULTADO (\{.*?\})(?:"|\\n|$)', txt.replace('\\"', '"'))
    if not m:
        return {}, txt[:1500]
    r = json.loads(m.group(1))
    res = {f'caso{i}': True for i in range(r['ok'])}
    for c in r['fallan']:
        res[c] = False
    return res, json.dumps(r, ensure_ascii=False)


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('232_pruebas: nunca contra PROD')
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True,
                       capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('232_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in {**MUTACIONES, **MUTACIONES_RB}.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        sys.exit(0)
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--armar' in a:
        print(armar(local, None if mutar == 'todas' else mutar))
        sys.exit(0)
    staging = '--staging' in a
    if not conn and not staging:
        sys.exit(__doc__)
    ejecutar = (lambda sql: correr_staging(sql)) if staging else (lambda sql: correr(conn, sql))
    if mutar is None:
        res, salida = ejecutar(armar(local))
        print(salida)
        sys.exit(0 if res and all(res.values()) else 1)
    todas = {**MUTACIONES, **MUTACIONES_RB}
    nombres = list(todas) if mutar == 'todas' else [mutar]
    malas = 0
    for nombre in nombres:
        res, salida = ejecutar(armar(local, nombre))
        caen = {k for k, v in res.items() if not v}
        faltan = todas[nombre][1] - caen
        if not res:
            print(f'✗ {nombre}: la batería no corrió\n{salida[-1500:]}')
            malas += 1
        elif faltan:
            print(f'✗ {nombre}: NO cayeron {sorted(faltan)} (cayeron {sorted(caen)})')
            malas += 1
        else:
            print(f'✓ {nombre}: caen {len(caen)} ({", ".join(sorted(caen))})')
    sys.exit(1 if malas else 0)
