#!/usr/bin/env python3
"""
Batería de la 233 (TRUNCATE fuera para anon y authenticated en public y en los privilegios por defecto de postgres).
SOLO Postgres 16 LOCAL: cada escenario corre en una base nueva copiada de una plantilla (se borra al final). Nunca staging
ni prod (no acepta conexiones remotas: exige PGHOST con un socket local o localhost).

  PGHOST=/tmp PGPORT=5499 PGUSER=pgv python3 scripts/sql/233_pruebas.py --armar            # plantilla (árbol ≤ 232 + preludio)
  PGHOST=/tmp PGPORT=5499 PGUSER=pgv python3 scripts/sql/233_pruebas.py                    # escenarios con la 233 tal cual
  PGHOST=/tmp PGPORT=5499 PGUSER=pgv python3 scripts/sql/233_pruebas.py --mutar todas      # cada mutación tiene que caer
  PGHOST=/tmp PGPORT=5499 PGUSER=pgv python3 scripts/sql/233_pruebas.py --real-232 <ref>   # además, con la 232 real de <ref>

Escenarios:
  A  233 sola: nadie (anon/authenticated) con TRUNCATE (catálogo e intento real), lo demás igual, service_role igual,
     tabla nueva de postgres sin TRUNCATE; vuelta atrás = foto de antes (TRUNCATE tabla por tabla y default ACL).
  B  la 232 (simulada: su revoke y sus 8 policies) antes: mismo resultado; vuelta atrás = foto de antes (sin las 4).
  C  la 232 (simulada) después de la 233: mismo resultado final.
  D  guarda: una función INVOCADORA que trunca y authenticated ejecuta → la 233 frena y no cambia nada.
"""
from __future__ import annotations
import argparse, os, re, subprocess, sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
MIG = RAIZ / 'supabase/migrations/233_revocar_truncate_public.sql'
ROLLBACK = RAIZ / 'scripts/sql/233_rollback.sql'
PRELUDIO = RAIZ / 'scripts/sql/233_preludio_local.sql'
PLANTILLA = 'p233_plantilla'
LIBRO = ['ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices']

SIM_232 = (
    "revoke truncate on public.ingredients, public.inventory_movements, public.supplier_item_map, public.ingredient_prices "
    "from anon, authenticated;\n"
    + ''.join(f"create policy {p} on public.{t} for select to authenticated using (false);\n" for t, p in [
        ('ingredients', 'ingredients_leer_232'), ('ingredients', 'ingredients_escribir_232'),
        ('inventory_movements', 'inv_mov_leer_232'), ('inventory_movements', 'inv_mov_escribir_232'),
        ('supplier_item_map', 'sim_leer_232'), ('supplier_item_map', 'sim_escribir_232'),
        ('ingredient_prices', 'ip_leer_232'), ('ingredient_prices', 'ip_escribir_232')]))

SIN_FIN = [("    raise exception '233: anon/authenticated conservan", "    raise notice '233: anon/authenticated conservan"),
           ("    raise exception '233: los privilegios por defecto", "    raise notice '233: los privilegios por defecto")]

# nombre → (reemplazos en la migración, reemplazos en el rollback, casos que TIENEN que caer)
MUTACIONES: dict[str, tuple[list, list, set[str]]] = {
    'sin_revoke_tablas': ([('revoke truncate on all tables in schema public from anon, authenticated;', '')] + SIN_FIN, [],
                          {'A1', 'A2', 'B1', 'C1'}),
    'sin_default': ([('alter default privileges for role postgres in schema public revoke truncate on tables from anon, authenticated;', '')]
                    + SIN_FIN, [], {'A5', 'A6', 'B5', 'C5'}),
    'revoke_de_mas': ([('revoke truncate on all tables in schema public from anon, authenticated;',
                        'revoke truncate, select on all tables in schema public from anon, authenticated;')], [], {'A3', 'B3'}),
    'toca_service_role': ([('revoke truncate on all tables in schema public from anon, authenticated;',
                            'revoke truncate on all tables in schema public from anon, authenticated, service_role;')], [],
                          {'A4', 'B4'}),
    'sin_guarda': ([("    raise exception '233: estas funciones", "    raise notice '233: estas funciones")], [], {'D1', 'D2'}),
    'rollback_sin_una_tabla': ([], [("'recipe_ingredients','recipes','role_tip_points','sops','supplier_credits'",
                                     "'recipe_ingredients','recipes','role_tip_points','supplier_credits'")], {'A7', 'B7'}),
    'rollback_sin_default': ([], [('alter default privileges for role postgres in schema public grant truncate on tables to authenticated;', '')],
                             {'A8', 'B8'}),
    'rollback_ignora_232': ([], [('  v_con232 := (select count(*)', '  v_con232 := false and (select count(*)')], {'B7'}),
}


def local_o_salir() -> None:
    h = os.environ.get('PGHOST', '')
    if not (h.startswith('/') or h in ('localhost', '127.0.0.1')):
        sys.exit('233_pruebas: solo Postgres LOCAL (PGHOST = socket o localhost). Nunca staging ni prod.')


def psql(db: str, sql: str, check: bool = True) -> subprocess.CompletedProcess:
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql,
                       capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError(f'psql {db}: {r.stderr.strip()[:500]}')
    return r


def q(db: str, sql: str) -> str:
    return psql(db, sql).stdout.strip()


FOTO_TRUNC = """select coalesce(string_agg(r.rol || ':' || c.relname, ',' order by r.rol, c.relname), '')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join (values ('anon'), ('authenticated')) r(rol)
 where n.nspname = 'public' and c.relkind in ('r','p','v','m','f') and has_table_privilege(r.rol, c.oid, 'TRUNCATE');"""
FOTO_OTROS = """select md5(coalesce(string_agg(c.relname || ':' || a.grantee::regrole::text || ':' || a.privilege_type, ','
                order by c.relname, a.grantee::regrole::text, a.privilege_type), ''))
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
 where n.nspname = 'public' and a.grantee <> 0 and a.privilege_type <> 'TRUNCATE'
   and a.grantee::regrole::text in ('anon', 'authenticated');"""
FOTO_SR = """select md5(coalesce(string_agg(c.relname, ',' order by c.relname), '')) from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r','p') and has_table_privilege('service_role', c.oid, 'TRUNCATE');"""
FOTO_DEF = """select coalesce(d.defaclacl::text, '') from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace
 where d.defaclrole = 'postgres'::regrole and n.nspname = 'public' and d.defaclobjtype = 'r';"""
# Intento REAL: cada tabla de public, como anon y como authenticated, en un subbloque. Cuenta todo lo que NO sea «permiso
# denegado» (el permiso se revisa antes que las FK y los triggers BEFORE TRUNCATE: si cae por otra cosa, el permiso pasó).
INTENTO = """do $i$ declare t text; r text; n int := 0; begin
  for r in select unnest(array['anon','authenticated']) loop
    for t in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
              where s.nspname = 'public' and c.relkind in ('r','p') loop
      begin
        execute format('set local role %I', r);
        execute format('truncate public.%I', t);
        raise exception using errcode = 'P0233';
      exception
        when insufficient_privilege then null;
        when others then n := n + 1;
      end;
    end loop;
  end loop;
  raise notice 'PASARON=%', n;
end $i$;"""


def intento_real(db: str) -> int:
    r = psql(db, 'begin;\n' + INTENTO + '\nrollback;')
    m = re.search(r'PASARON=(\d+)', r.stderr)
    if not m:
        raise RuntimeError('intento real sin resultado: ' + r.stderr[:300])
    return int(m.group(1))


def tabla_nueva(db: str) -> tuple[bool, bool, bool]:
    out = q(db, """begin; set local role postgres; create table public.p233_nueva (id int); reset role;
      select has_table_privilege('anon','public.p233_nueva','TRUNCATE')::text || ',' ||
             has_table_privilege('authenticated','public.p233_nueva','TRUNCATE')::text || ',' ||
             has_table_privilege('authenticated','public.p233_nueva','SELECT')::text; rollback;""")
    a, b, c = out.splitlines()[-1].split(',')
    return a == 'true', b == 'true', c == 'true'


def nueva_db(nombre: str) -> None:
    psql('postgres', f'drop database if exists {nombre};')
    psql('postgres', f'create database {nombre} template {PLANTILLA};')


def foto(db: str) -> dict:
    return {'trunc': q(db, FOTO_TRUNC), 'otros': q(db, FOTO_OTROS), 'sr': q(db, FOTO_SR), 'def': q(db, FOTO_DEF)}


def chequear_233(db: str, antes: dict, p: str, res: dict) -> None:
    d = foto(db)
    res[p + '1'] = d['trunc'] == ''                                  # catálogo: nadie con TRUNCATE
    res[p + '2'] = intento_real(db) == 0                             # intento real: ningún TRUNCATE pasa
    res[p + '3'] = d['otros'] == antes['otros']                      # el resto de los permisos, igual
    res[p + '4'] = d['sr'] == antes['sr']                            # service_role, igual
    res[p + '5'] = not re.search(r'(anon|authenticated)=[a-zA-Z]*D', d['def'])   # default ACL sin D
    na, nb, nsel = tabla_nueva(db)
    res[p + '6'] = (not na) and (not nb) and nsel                   # tabla nueva: sin TRUNCATE, con SELECT


def correr(mig: str, rb: str, real232: str | None) -> dict[str, bool]:
    res: dict[str, bool] = {}
    # A: 233 sola + vuelta atrás
    nueva_db('p233_a'); antes = foto('p233_a')
    if antes['trunc'].count(',') + 1 != 64:
        raise RuntimeError(f'preludio: se esperaban 64 pares rol:tabla con TRUNCATE, hay {antes["trunc"].count(",") + 1}')
    res['A0'] = intento_real('p233_a') == 64                       # el intento real muerde: antes pasan los 64
    psql('p233_a', mig)
    chequear_233('p233_a', antes, 'A', res)
    r = psql('p233_a', rb, check=False)
    d = foto('p233_a')
    res['A7'] = r.returncode == 0 and d['trunc'] == antes['trunc'] and d['otros'] == antes['otros']
    res['A8'] = r.returncode == 0 and d['def'] == antes['def']
    # B: 232 (simulada) antes
    nueva_db('p233_b'); psql('p233_b', SIM_232); antes = foto('p233_b')
    psql('p233_b', mig)
    chequear_233('p233_b', antes, 'B', res)
    r = psql('p233_b', rb, check=False)
    d = foto('p233_b')
    res['B7'] = r.returncode == 0 and d['trunc'] == antes['trunc'] and not any(
        x.split(':')[-1] in LIBRO for x in d['trunc'].split(',') if x)
    res['B8'] = r.returncode == 0 and d['def'] == antes['def']
    # C: 232 (simulada) después
    nueva_db('p233_c'); antes = foto('p233_c')
    psql('p233_c', mig); psql('p233_c', SIM_232)
    chequear_233('p233_c', antes, 'C', res)
    # D: guarda
    nueva_db('p233_d')
    psql('p233_d', "create function public.p233_vacia() returns void language plpgsql as $f$ begin truncate public.sops; end $f$;"
                   "grant execute on function public.p233_vacia() to authenticated;")
    antes = foto('p233_d')
    r = psql('p233_d', mig, check=False)
    res['D1'] = r.returncode != 0 and '233: estas funciones' in r.stderr
    res['D2'] = foto('p233_d') == antes
    # E (opcional): la 232 REAL de <ref> con su preludio, antes y después
    if real232:
        def show(path: str) -> str:
            return subprocess.run(['git', '-C', str(RAIZ), 'show', f'{real232}:{path}'], capture_output=True, text=True,
                                  check=True).stdout
        m232, pre232 = show('supabase/migrations/232_cerrar_libro_viejo_stock.sql'), show('scripts/sql/232_preludio_local.sql')
        for orden, db in (('antes', 'p233_e1'), ('despues', 'p233_e2')):
            nueva_db(db); psql(db, pre232)
            if orden == 'antes':
                psql(db, m232); psql(db, mig)
            else:
                psql(db, mig); psql(db, m232)
            res[f'E_{orden}'] = foto(db)['trunc'] == '' and intento_real(db) == 0
    for db in ('p233_a', 'p233_b', 'p233_c', 'p233_d', 'p233_e1', 'p233_e2'):
        psql('postgres', f'drop database if exists {db};')
    return res


def armar() -> None:
    env = dict(os.environ, HASTA='232')
    subprocess.run(['bash', str(RAIZ / 'scripts/sql/local_armar_base.sh'), PLANTILLA, str(RAIZ)], env=env, check=True)
    psql(PLANTILLA, PRELUDIO.read_text())
    print(f'plantilla {PLANTILLA} lista')


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--armar', action='store_true')
    ap.add_argument('--mutar')
    ap.add_argument('--real-232')
    a = ap.parse_args()
    local_o_salir()
    if a.armar:
        armar(); return
    mig, rb = MIG.read_text(), ROLLBACK.read_text()
    if not a.mutar:
        res = correr(mig, rb, a.real_232)
        for k in sorted(res):
            print(f'{k}: {"OK" if res[k] else "FALLA"}')
        ok = all(res.values())
        print(f'233_pruebas: {"VERDE" if ok else "ROJO"} {sum(res.values())}/{len(res)}')
        sys.exit(0 if ok else 1)
    nombres = list(MUTACIONES) if a.mutar == 'todas' else [a.mutar]
    todo_bien = True
    for n in nombres:
        rm, rr, deben = MUTACIONES[n]
        m2, r2 = mig, rb
        for viejo, nuevo in rm:
            if viejo not in m2: sys.exit(f'mutación {n}: texto no encontrado en la migración: {viejo[:60]}')
            m2 = m2.replace(viejo, nuevo)
        for viejo, nuevo in rr:
            if viejo not in r2: sys.exit(f'mutación {n}: texto no encontrado en el rollback: {viejo[:60]}')
            r2 = r2.replace(viejo, nuevo)
        try:
            res = correr(m2, r2, None)
        except RuntimeError as e:
            print(f'mutación {n}: la batería cortó ({e}) → cuenta como caída'); continue
        cayeron = {k for k, v in res.items() if not v}
        ok = deben <= cayeron
        todo_bien &= ok
        print(f'mutación {n}: caen {len(cayeron)} ({",".join(sorted(cayeron))}) · tenían que caer {",".join(sorted(deben))} → {"MUERDE" if ok else "NO MUERDE"}')
    sys.exit(0 if todo_bien else 1)


if __name__ == '__main__':
    main()
