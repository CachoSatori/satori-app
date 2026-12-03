#!/usr/bin/env python3
"""
Arma y corre scripts/sql/220_pruebas.sql («Visto» de los avisos del Inicio por usuario, hallazgo 297): casos con el JWT de
dos usuarios ficticios y anon, más la vuelta atrás. Todo termina en ROLLBACK.

  python3 scripts/sql/220_pruebas.py --armar [--mutar X]                       # imprime la batería armada (psql)
  python3 scripts/sql/220_pruebas.py --psql "<conexión>" [--local] [--mutar todas | X]   # corre y dice si muerde
  python3 scripts/sql/220_pruebas.py --lista                                   # mutaciones y casos que tienen que caer
  python3 scripts/sql/220_pruebas.py --medir [--psql "<conexión>"]             # P2: UN bloque DO (sirve para el conector
                                                                               # de STAGING); el resultado sale como ERROR JSON

--local: no hace falta preludio (la 220 solo usa auth.users y auth.uid()); se acepta por simetría con las otras baterías.
  Base local: `HASTA=219 PGHOST=… PGPORT=… PGUSER=… bash scripts/sql/local_armar_base.sh <base>`.
Necesita una base SIN la 220. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
"""
from __future__ import annotations
import json, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/220_aviso_visto.sql'
ROLLBACK = RAIZ / 'scripts/sql/220_rollback.sql'
BATERIA = RAIZ / 'scripts/sql/220_pruebas.sql'

_GUARDA_DELETE = ("  if has_table_privilege('authenticated', 'public.aviso_visto', 'DELETE')\n"
                  "     or has_table_privilege('authenticated', 'public.aviso_visto', 'TRUNCATE')\n")
_GUARDA_POL = "     or exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'aviso_visto' and cmd in ('DELETE', 'ALL')) then\n"

# nombre → ([(texto, reemplazo)] sobre la migración, casos que tienen que caer)
MUTACIONES: dict[str, tuple[list[tuple[str, str]], set[str]]] = {
    # cualquiera lee el «visto» de los demás
    'lee_todo': ([("create policy aviso_visto_lee on public.aviso_visto for select to authenticated\n  using (usuario = (select auth.uid()));",
                   "create policy aviso_visto_lee on public.aviso_visto for select to authenticated\n  using (true);")], {'U3'}),
    # cualquiera crea filas a nombre de otro
    'alta_sin_check': ([("create policy aviso_visto_alta on public.aviso_visto for insert to authenticated\n  with check (usuario = (select auth.uid()));",
                         "create policy aviso_visto_alta on public.aviso_visto for insert to authenticated\n  with check (true);")], {'U4'}),
    # cualquiera pisa el «visto» de otro. Con solo el update abierto NO alcanza (Postgres exige también la política de
    # lectura para las filas que el UPDATE filtra con WHERE: defensa en profundidad), así que se abren las dos.
    'update_y_lectura_abiertos': ([("  using (usuario = (select auth.uid()))\n  with check (usuario = (select auth.uid()));",
                                    "  using (true)\n  with check (true);"),
                                   ("create policy aviso_visto_lee on public.aviso_visto for select to authenticated\n  using (usuario = (select auth.uid()));",
                                    "create policy aviso_visto_lee on public.aviso_visto for select to authenticated\n  using (true);")],
                                  {'U3', 'U5', 'U5b'}),
    # el update no revisa a quién queda la fila
    'update_sin_check': ([("  using (usuario = (select auth.uid()))\n  with check (usuario = (select auth.uid()));",
                           "  using (usuario = (select auth.uid()))\n  with check (true);")], {'U5b'}),
    # se puede borrar (grant + política; la guarda de la migración se saca para que la mutación llegue a la batería)
    'delete_abierto': ([("grant select, insert, update on table public.aviso_visto to authenticated;",
                         "grant select, insert, update, delete on table public.aviso_visto to authenticated;\n"
                         "create policy aviso_visto_borra on public.aviso_visto for delete to authenticated using (true);"),
                        (_GUARDA_DELETE, "  if false\n"),
                        ("  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'aviso_visto') <> 3\n" + _GUARDA_POL,
                         "  if false then\n")], {'U6', 'G1'}),
    # el «visto» retrocede si otro aparato manda uno más viejo
    'retrocede': ([("    set visto_hasta = greatest(v.visto_hasta, excluded.visto_hasta),", "    set visto_hasta = excluded.visto_hasta,")], {'U7'}),
    # la función ignora al usuario: todos comparten una fila (la «misma clave para todos» en la base)
    'misma_fila_para_todos': ([("  values (auth.uid(), p_aviso, p_hasta)", "  values ('00000000-0000-4000-8220-00000000000a', p_aviso, p_hasta)")],
                              {'U8'}),
    # cualquier texto como aviso
    'sin_lista_avisos': ([("  aviso       text        not null check (aviso in ('cambios_proveedores')),", "  aviso       text        not null,")], {'U9'}),
    # anon corre la función (y la guarda de la migración se saca)
    'anon_ejecuta': ([("grant execute on function public.aviso_marcar_visto(text, timestamptz) to authenticated;",
                       "grant execute on function public.aviso_marcar_visto(text, timestamptz) to authenticated, anon;\n"
                       "grant select on table public.aviso_visto to anon;"),
                      ("  if has_function_privilege('anon', 'public.aviso_marcar_visto(text, timestamptz)', 'EXECUTE') then",
                       "  if false then"),
                      ("     or has_table_privilege('anon', 'public.aviso_visto', 'SELECT')\n", "")], {'U10'}),
    # la función como SECURITY DEFINER (saltea la RLS) — la guarda de la migración se saca
    'definer': ([("security invoker\nset search_path = public, pg_temp", "security definer\nset search_path = public, pg_temp"),
                 ("  if (select prosecdef from pg_proc where oid = 'public.aviso_marcar_visto(text, timestamptz)'::regprocedure) then",
                  "  if false then")], {'G1'}),
}

# P2 (R39): metas en ms (mediana). Prod hoy (3-dic, solo lectura): 4 perfiles activos owner/contador que verían la tarjeta; se mide con 1000
# usuarios con su fila (×250) para ver que la lectura y el upsert son por clave primaria y no crecen con la tabla.
METAS = {
    'marcar_visto': 5.0,    # aviso_marcar_visto con fila existente (upsert por PK)
    'leer_visto': 5.0,      # select del «visto» propio (como lo pide el Inicio)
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


def armar(mutar: str | None = None) -> str:
    s = BATERIA.read_text()
    s = s.replace('-- @@220@@', sin_tx(migracion(mutar)))
    s = s.replace('-- @@220_rollback@@', sin_tx(ROLLBACK.read_text()))
    assert '@@220' not in s
    return s


def correr(conn: str, sql: str) -> tuple[dict[str, bool], str]:
    if 'yiczgdti' in conn:
        sys.exit('220_pruebas: nunca contra PROD')
    r = subprocess.run(['psql', conn, '-X', '-q', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True,
                       capture_output=True)
    res: dict[str, bool] = {}
    for linea in r.stdout.splitlines():
        p = linea.split('\t')
        if len(p) >= 3 and p[0].isdigit() and p[1].strip() in ('ok', 'FALLA'):
            clave = p[2].split(' ')[0]
            res[clave] = res.get(clave, True) and p[1].strip() == 'ok'
    return res, r.stdout + r.stderr


# ═════════════════════════════ P2: medición ═════════════════════════════
MEDIR = r'''
do $med220$
declare
  v_yo uuid := '00000000-0000-4000-8220-0000000000f9';
  v_res jsonb;
begin
  execute @@220_texto@@;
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
  insert into auth.users (id, raw_user_meta_data)
  select ('00000000-0000-4000-8220-' || lpad(to_hex(n), 12, '0'))::uuid, '{"full_name":"Ficticio 220 medir"}'
    from generate_series(4096, 4096 + 999) n;
  insert into auth.users (id, raw_user_meta_data) values (v_yo, '{"full_name":"Ficticio 220 medir yo"}');
  insert into public.aviso_visto (usuario, aviso, visto_hasta)
  select id, 'cambios_proveedores', now() from auth.users where id::text like '00000000-0000-4000-8220-%';
  analyze public.aviso_visto;
  v_res := jsonb_build_object(
    'marcar_visto', pg_temp._ms($q$select public.aviso_marcar_visto('cambios_proveedores', now() + interval '# seconds')$q$, 51, v_yo),
    'leer_visto', pg_temp._ms($q$select visto_hasta from public.aviso_visto where aviso = 'cambios_proveedores'$q$, 51, v_yo));
  raise exception '%', jsonb_build_object(
    'semilla', jsonb_build_object('filas_aviso_visto', (select count(*) from public.aviso_visto)),
    'ms', v_res, 'metas_ms', '@@metas@@'::jsonb,
    'cumple', (select bool_and((v_res ->> k)::numeric <= m::numeric) from jsonb_each_text('@@metas@@'::jsonb) e(k, m)))::text;
end
$med220$;
'''


def medir() -> str:
    mig = sin_tx(MIG.read_text())
    assert '$mig220$' not in mig
    return MEDIR.replace('@@220_texto@@', '$mig220$' + mig + '$mig220$').replace('@@metas@@', json.dumps(METAS))


if __name__ == '__main__':
    a = sys.argv[1:]
    conn = a[a.index('--psql') + 1] if '--psql' in a else None
    if conn and 'yiczgdti' in conn:
        sys.exit('220_pruebas: nunca contra PROD')
    if '--lista' in a:
        for k, (_, caen) in MUTACIONES.items():
            print(f'{k}: caen {", ".join(sorted(caen))}')
        print('METAS (ms):', json.dumps(METAS))
        sys.exit(0)
    if '--medir' in a:
        sql = medir()
        if not conn:
            print(sql)
            sys.exit(0)
        r = subprocess.run(['psql', conn, '-X', '-q'], input=sql, text=True, capture_output=True)
        m = re.search(r'ERROR:\s+(\{.*\})', r.stderr)
        print(json.dumps(json.loads(m.group(1)), indent=1, ensure_ascii=False) if m else r.stderr + r.stdout)
        sys.exit(0 if m and json.loads(m.group(1)).get('cumple') else 1)
    mutar = a[a.index('--mutar') + 1] if '--mutar' in a else None
    if '--armar' in a:
        print(armar(None if mutar == 'todas' else mutar))
        sys.exit(0)
    if not conn:
        sys.exit(__doc__)
    if mutar is None:
        res, salida = correr(conn, armar())
        print(salida)
        sys.exit(0 if res and all(res.values()) else 1)
    nombres = list(MUTACIONES) if mutar == 'todas' else [mutar]
    malas = 0
    for nombre in nombres:
        res, salida = correr(conn, armar(nombre))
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
