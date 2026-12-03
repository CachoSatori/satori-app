#!/usr/bin/env python3
"""
Arma y corre scripts/sql/215_pruebas.sql (datos de pago de proveedores solo owner + bitácora, AUD-277): casos con el JWT
de cajero, manager, contador y owner, sin usuario (sistema) y anónimo, más la vuelta atrás. Todo termina en ROLLBACK.

  python3 scripts/sql/215_pruebas.py --armar [--local] [--mutar X]                  # imprime la batería armada (psql)
  python3 scripts/sql/215_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/215_pruebas.py --lista                                        # mutaciones y casos que tienen que caer
  python3 scripts/sql/215_pruebas.py --medir [--local] [--psql "<conexión>"]          # P2: UN bloque DO (sirve para el conector
                                                                                    # de STAGING); el resultado sale como ERROR JSON

--local: suma scripts/sql/215_preludio_local.sql (suppliers como en PROD, R38) para un Postgres 16 armado con
  `HASTA=214 PGHOST=/tmp PGPORT=5499 PGUSER=pgv bash scripts/sql/local_armar_base.sh <base>`.
Necesita una base SIN la 215. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/215_suppliers_datos_pago_owner.sql'
ROLLBACK = RAIZ / 'scripts/sql/215_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/215_preludio_local.sql'
BATERIA = RAIZ / 'scripts/sql/215_pruebas.sql'

# nombre → ([(texto, reemplazo)] sobre la migración, casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # el cajero (y el manager) pueden cambiar la cuenta IBAN: la columna sale de la lista de pago
    'cajero_cambia_iban': ([("v_cols  text[] := array['cuenta_iban', ", "v_cols  text[] := array[")],
                           {'C2', 'C2b', 'M1', 'M7', 'O1', 'O5'}),
    # el manager cuenta como dueño
    'manager_como_owner': ([("  if tg_op = 'UPDATE' and cardinality(v_camb) > 0 and v_rol not in ('owner', 'sistema') then",
                             "  if tg_op = 'UPDATE' and cardinality(v_camb) > 0 and v_rol not in ('owner', 'manager', 'sistema') then")],
                           {'M1', 'M2', 'M7'}),
    # el trigger no frena el UPDATE (solo anota)
    'sin_freno_update': ([("  if tg_op = 'UPDATE' and cardinality(v_camb) > 0 and v_rol not in ('owner', 'sistema') then",
                           "  if false then")],
                         {'C2', 'C2b', 'C3', 'C4', 'C5', 'C6', 'C7', 'M1', 'M2', 'M7'}),
    # la política de DELETE deja borrar a cajero y manager
    'delete_abierto': ([("  using (get_my_role() = 'owner'::user_role);",
                         "  using (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role]));")],
                       {'00', 'C8', 'M4'}),
    # el trigger no frena el DELETE (camino DEFINER)
    'delete_sin_trigger': ([("    if v_rol not in ('owner', 'sistema') then\n      raise exception 'SOLO_DUENO: solo el dueño puede borrar",
                             "    if false then\n      raise exception 'SOLO_DUENO: solo el dueño puede borrar")],
                           {'C8b'}),
    # alta de cajero/manager con cuenta, correo, WhatsApp o aviso
    'alta_con_iban': ([("  if tg_op = 'INSERT' and v_rol not in ('owner', 'sistema')\n", "  if tg_op = 'INSERT' and false\n")],
                      {'C10', 'C10b', 'M5'}),
    # comparación cruda: '' contra null cuenta como cambio y frena una edición que no cambió nada
    'sin_normalizar': ([("    if tg_op = 'UPDATE' and a is distinct from b then",
                         "    if tg_op = 'UPDATE' and (v_old ->> c) is distinct from (v_new ->> c) then")],
                       {'C11'}),
    # la bitácora guarda el IBAN entero
    'iban_sin_mascara': ([("        a := public._iban_enmascarado(a);\n        b := public._iban_enmascarado(b);\n", "")],
                         {'O1', 'O5', 'B1'}),
    # el dueño no queda en la bitácora
    'owner_sin_bitacora': ([("    if a is distinct from b and (tg_op = 'UPDATE' or b is not null) then",
                             "    if v_rol <> 'owner' and a is distinct from b and (tg_op = 'UPDATE' or b is not null) then")],
                           {'O1', 'O2', 'O5'}),
    # el nombre no queda en la bitácora
    'sin_nombre_en_bitacora': ([("  foreach c in array v_cols || array['name', 'aliases'] loop", "  foreach c in array v_cols || array['aliases'] loop")], {'B4'}),
    # ronda 2: los alias no quedan en la bitácora
    'sin_alias_en_bitacora': ([("  foreach c in array v_cols || array['name', 'aliases'] loop", "  foreach c in array v_cols || array['name'] loop")], {'B5'}),
    # ronda 2: un JWT authenticated SIN sub pasa como «sistema»
    'auth_sin_sub_como_sistema': ([("  elsif v_claim in ('anon', 'authenticated') then", "  elsif v_claim in ('anon') then")], {'S3'}),
    # un JWT anónimo (sin usuario) pasa como «sistema»
    'anon_como_sistema': ([("  elsif v_claim in ('anon', 'authenticated') then\n    v_rol := 'sin_rol';\n", "")], {'S2'}),
    # la bitácora se puede editar y borrar (desde postgres)
    'bitacora_editable': ([("  raise exception 'BITACORA_INMUTABLE: la bitácora de proveedores no se edita ni se borra' using errcode = '42501';",
                            "  return new;")], {'B3'}),
    # el manager lee la bitácora
    'bitacora_legible_manager': ([("  using ((select public.get_my_role())::text in ('owner', 'contador'));",
                                   "  using ((select public.get_my_role())::text in ('owner', 'contador', 'manager'));")], {'M6'}),
    # el contador no lee la bitácora
    'bitacora_sin_contador': ([("  using ((select public.get_my_role())::text in ('owner', 'contador'));",
                                "  using ((select public.get_my_role())::text in ('owner'));")], {'K2'}),
}

# P2 (R39): metas de la medición (ms, mediana) — prod tiene 91 proveedores; se mide con 1000 (×11)
METAS = {
    'update_1_iban_owner': 5.0,          # el dueño cambia la cuenta de un proveedor
    'update_1_nombre_cajero': 5.0,       # el cajero edita el nombre
    'insert_1_cajero': 5.0,              # alta desde Caja
    'update_todos_nombre_owner': 400.0,  # 1000 filas de una vez (peor caso; la app nunca lo hace)
    'select_activos': 20.0,              # getSuppliers (no pasa por el trigger)
}


def migracion(mutar: str | None) -> str:
    mig = MIG.read_text()
    if mutar:
        for viejo, nuevo in MUTACIONES[mutar][0]:
            if mig.count(viejo) != 1:
                sys.exit(f'mutación {mutar}: el texto calza {mig.count(viejo)} veces:\n{viejo}')
            mig = mig.replace(viejo, nuevo)
    return mig


def sin_tx(s: str) -> str:
    s = re.sub(r'^begin;\n', '', s, flags=re.M)
    return re.sub(r'^commit;\n', '', s, flags=re.M)


def armar(local: bool, mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    s = s.replace('-- @@preludio@@', PRELUDIO.read_text() if local else '-- (sin preludio: staging)')
    s = s.replace('-- @@215@@', sin_tx(migracion(mutar)))
    s = s.replace('-- @@215_rollback@@', sin_tx(ROLLBACK.read_text()))
    assert '@@215' not in s and '@@preludio' not in s
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('215_pruebas: nunca contra PROD')
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True,
                       capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


# ═════════════════════════════ P2: medición (antes y después de la 215) ═════════════════════════════
MEDIR = r'''
do $med215$
declare
  v_owner uuid := '00000000-0000-4000-8215-0000000000f9';
  v_caj   uuid := '00000000-0000-4000-8215-0000000000c9';
  v_antes jsonb;
  v_desp  jsonb;
begin
  execute $f$create function pg_temp._ms(q text, n int, uid uuid) returns numeric language plpgsql as $b$
    declare t0 timestamptz; v numeric[] := '{}';
    begin
      for i in 1..n loop
        perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
        set local role authenticated;
        t0 := clock_timestamp(); execute replace(q, '#', i::text);
        v := v || round((extract(epoch from clock_timestamp() - t0) * 1000)::numeric, 2);
        reset role;
      end loop;
      perform set_config('request.jwt.claims', '', true);
      return (select percentile_disc(0.5) within group (order by u) from unnest(v) u);
    end $b$$f$;
  execute $f$create function pg_temp._esc(own uuid, caj uuid, fase text) returns jsonb language sql as $b$
    select jsonb_build_object(
      'update_1_iban_owner', pg_temp._ms($q$update public.suppliers set cuenta_iban = 'CR00 0000 0000 0000 0000 0#' where name = 'Proveedor de prueba 215-m-#'$q$, 21, own),
      'update_1_nombre_cajero', pg_temp._ms($q$update public.suppliers set contact = 'nota #' where name = 'Proveedor de prueba 215-m-#'$q$, 21, caj),
      'insert_1_cajero', pg_temp._ms(format($q$insert into public.suppliers (name, moneda) values ('Proveedor de prueba 215-n-%s-#', 'CRC')$q$, fase), 21, caj),
      'update_todos_nombre_owner', pg_temp._ms($q$update public.suppliers set category = 'Otros #' where name like 'Proveedor de prueba 215-m-%'$q$, 3, own),
      'select_activos', pg_temp._ms($q$select count(*) from (select * from public.suppliers where is_active order by name) z$q$, 11, caj))
  $b$$f$;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 215 medir"}'), (v_caj, '{"full_name":"Ficticio 215 medir B"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.profiles set role = 'cajero', is_active = true where id = v_caj;
  insert into public.suppliers (name, category, moneda, ciclo_pago, metodo_pago)
  select 'Proveedor de prueba 215-m-' || n, 'Otros', 'CRC', 'Semanal', 'Efectivo' from generate_series(1, 1000) n;
  analyze public.suppliers;
  begin
    v_antes := pg_temp._esc(v_owner, v_caj, 'antes');
    raise exception using errcode = 'P0215', message = 'deshacer';
  exception when sqlstate 'P0215' then null;
  end;
  execute @@215_texto@@;
  v_desp := pg_temp._esc(v_owner, v_caj, 'despues');
  raise exception '%', jsonb_build_object(
    'semilla', jsonb_build_object('proveedores', (select count(*) from public.suppliers)),
    'antes_ms', v_antes, 'despues_ms', v_desp, 'metas_ms', '@@metas@@'::jsonb,
    'bitacora_filas', (select count(*) from public.suppliers_bitacora),
    'cumple', (select bool_and((v_desp ->> k)::numeric <= m::numeric) from jsonb_each_text('@@metas@@'::jsonb) e(k, m)))::text;
end
$med215$;
'''


def medir(local: bool = False) -> str:
    mig = sin_tx(MIG.read_text())
    assert '$mig215$' not in mig
    pre = 'begin;\n' + PRELUDIO.read_text() + '\n' if local else ''   # local: el DO termina en ERROR → la transacción se descarta
    return pre + (MEDIR.replace('@@215_texto@@', '$mig215$' + mig + '$mig215$')
                 .replace('@@metas@@', json.dumps(METAS)))


if __name__ == '__main__':
    a = sys.argv[1:]
    local = '--local' in a
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('215_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (ms):', json.dumps(METAS))
        sys.exit(0)
    if '--medir' in a:
        sql = medir(local)
        if not conn:
            print(sql)
            sys.exit(0)
        r = subprocess.run(['psql', conn, '-X', '-q'], input=sql, text=True, capture_output=True)
        m = re.search(r'ERROR:\s+(\{.*\})', r.stderr)
        print(json.dumps(json.loads(m.group(1)), indent=1, ensure_ascii=False) if m else r.stderr + r.stdout)
        sys.exit(0)
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--armar' in a:
        print(armar(local, None if mutar == 'todas' else mutar))
        sys.exit(0)
    if not conn:
        sys.exit(__doc__)
    if mutar is None:
        res, salida = correr(conn, armar(local))
        print(salida)
        sys.exit(0 if res and all(res.values()) else 1)
    nombres = list(MUTACIONES) if mutar == 'todas' else [mutar]
    malas = 0
    for nombre in nombres:
        res, salida = correr(conn, armar(local, nombre))
        caen = {k for k, v in res.items() if not v}
        faltan = MUTACIONES[nombre][1] - caen
        if not res:
            print(f'✗ {nombre}: la batería no corrió\n{salida[-1500:]}')
            malas += 1
        elif faltan:
            print(f'✗ {nombre}: NO cayeron {sorted(faltan)} (cayeron {sorted(caen)})')
            malas += 1
        else:
            print(f'✓ {nombre}: caen {len(caen)} ({", ".join(sorted(caen))})')
    sys.exit(1 if malas else 0)
