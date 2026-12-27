#!/usr/bin/env python3
"""
321 · publicar y deshacer a la vez, con dos sesiones REALES. Solo Postgres local, en una base descartable que ya tiene la 321 (escribe
datos ficticios y los deja): nunca staging ni prod.

  createdb -T <base con la 321> conc321 && python3 scripts/sql/321_concurrencia.py "host=/tmp port=5511 user=postgres dbname=conc321"

Casos (cada uno con fichas propias):
  1 A lleva a B desde una fecha futura, y B lleva a A hoy, a la vez: entra una sola.
  2 se publica B→A mientras otro deshace el lote que había sacado a B de A: el segundo no deshace nada.
  3 al revés: primero deshacer, después publicar: no se publica.
  4 dos personas deshacen el mismo lote: se deshace una vez.
  5 quien no alcanza el turno en 5 s: no se deshace nada, mensaje para reintentar, y al reintentar se deshace.
  6 un retiro escrito por un script (la ficha todavía no llevaba otras) mientras se publica su versión futura, que sí: se rechaza.
Después, mutaciones: sin el turno, los casos 1 y 2 dejan un círculo; preguntando antes de tomar el turno, el 6 también. Sale 0 si todo da.
"""
import re
import subprocess
import sys
import time

if len(sys.argv) != 2 or re.search(r'supabase|pooler|https?:', sys.argv[1]) or not re.search(r'host=(/|localhost|127\.0\.0\.1)', sys.argv[1]):
    sys.exit('uso: 321_concurrencia.py "host=/tmp port=… user=… dbname=…"  (solo Postgres local)')
PSQL = ['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', sys.argv[1]]
OW = '00000000-0000-4000-8321-00000000c0c0'
JWT = f"""select set_config('request.jwt.claims', '{{"sub":"{OW}","role":"authenticated"}}', false);"""
corrida, n = str(int(time.time())), 0


def sql(q: str, jwt: str = JWT) -> str:
    r = subprocess.run([*PSQL, '-c', jwt + q], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''


def abrir(q: str) -> subprocess.Popen:
    p = subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    p.stdin.write(JWT + q)
    p.stdin.close()
    p.stdin = None
    return p


def fin(p: subprocess.Popen) -> tuple:
    o, e = p.communicate(timeout=60)
    return ('ok', o) if p.returncode == 0 else ('mal', ' '.join(e.split()))


def borrador(r: str, sub) -> str:
    linea = f"'subreceta_id', '{sub}', 'cantidad', 1, 'unidad', 'porcion'" if sub else "'insumo_id', (select id from public.inv_receta_insumos where nombre = 'Conc 321 insumo'), 'cantidad', 1 + random(), 'unidad', 'g'"
    return sql(f"""select public.recetario_version_guardar('{r}', null, null, '{{"rinde_cantidad":1,"rinde_unidad":"porcion"}}', jsonb_build_array(jsonb_build_object({linea})));""")


def publica(v: str, dias: int = 0) -> str:
    return f"select public.recetario_version_publicar('{v}', {f'now() + {dias} * interval $$1 day$$' if dias else 'null'});"


def ficha() -> str:
    global n
    n += 1
    r = sql(f"insert into public.inv_recetas (nombre, area, tipo) values ('Conc 321 {corrida} {n}', 'cocina', 'plato') returning id;")
    sql(publica(borrador(r, None)))
    return r


def lote_que_saca(a: str, b: str) -> str:
    """A llevaba a B y un lote publicó otra sin B (la fila y la revisión, como las deja «Para publicar»)."""
    sql(publica(borrador(a, b)))
    v = borrador(a, None)
    sql(publica(v))
    return sql(f"""with l as (insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values (gen_random_uuid(), 'conc321', 'publicar', '{OW}') returning id),
      p as (insert into public.inv_receta_propuestas (id, receta_id, location_id, area, accion, estado, perfil_id, version_publicada, lote_id)
            select gen_random_uuid(), '{a}', 'conc321', 'cocina', 'asi_lo_hacemos', 'publicada', '{OW}', '{v}', l.id from l returning id, lote_id)
      select lote_id || ' ' || id from p;""") + ' ' + v


def cerrar(x: str) -> str:
    lote, prop, v = x.split()
    sql(f"""update public.inv_receta_lotes set filas = jsonb_build_array(jsonb_build_object('propuesta', '{prop}', 'version', '{v}', 'resultado', 'publicada')), resultado = '{{}}' where id = '{lote}';""")
    return lote


def deshace(lote: str) -> str:
    return f"select public.inv_receta_lote_deshacer('{lote}');"


def a_la_vez(q1: str, q2: str, pausa: float = 1.5) -> tuple:
    p1 = abrir(f'begin; {q1} select pg_sleep({pausa}); commit;')
    time.sleep(0.6)
    p2 = abrir(f'begin; {q2} commit;')
    return fin(p1), fin(p2)


def circulo(*fichas: str) -> bool:
    """Con otra cuenta: ¿A lleva a B y B lleva a A, el mismo día, hoy o en los próximos 12?"""
    a, b = fichas
    lleva = "exists (select 1 from public.inv_receta_lineas l where l.version_id = public._recetario_vigente('%s', null, public._recetario_hoy() + d) and l.subreceta_id = '%s')"
    return sql(f"select coalesce(bool_or({lleva % (a, b)} and {lleva % (b, a)}), false) from generate_series(0, 12) d;") == 't'


def caso1() -> tuple:
    a, b = ficha(), ficha()
    x = a_la_vez(publica(borrador(a, b), 10), publica(borrador(b, a)))
    return x, circulo(a, b)


def caso6() -> tuple:
    """A vale hoy sin nada adentro y B lleva a A. Se publica A→B para después (vale desde ese día si B ya no la lleva); el retiro de la
    versión de hoy de A la adelanta (D-RC-4: la primera vale hacia atrás)."""
    a, b = ficha(), ficha()
    sql(publica(borrador(b, a)))
    sql(publica(borrador(b, None), 10))
    v1 = sql(f"select id from public.inv_receta_versiones where receta_id = '{a}' and estado = 'publicada';")
    x = a_la_vez(publica(borrador(a, b), 11), f"insert into public.inv_receta_retiros (version_id, motivo, hecho_por) values ('{v1}', 'deshacer', '{OW}');")
    return x, circulo(a, b)


def caso2() -> tuple:
    a, b = ficha(), ficha()
    lote = cerrar(lote_que_saca(a, b))
    x = a_la_vez(publica(borrador(b, a)), deshace(lote))
    return x, circulo(a, b)


sql(f"""insert into auth.users (id, raw_user_meta_data) values ('{OW}', '{{"full_name":"Ficticio Conc"}}') on conflict do nothing;
insert into public.locations (id, name) values ('conc321', 'Local Conc') on conflict do nothing;
insert into public.profiles (id, full_name, role, is_active) values ('{OW}', 'Ficticio Conc', 'owner', true) on conflict (id) do update set role = 'owner', is_active = true;
insert into public.inv_receta_insumos (nombre, unidad_base) values ('Conc 321 insumo', 'g') on conflict do nothing;""", '')
res = []


def caso(nombre: str, ok: bool, det: object = '') -> None:
    res.append(ok)
    print(('ok    ' if ok else 'FALLA ') + nombre + ('' if ok else f' · {det}'))


x, c = caso1()
caso('1 versión futura y versión de hoy a la vez: entra una sola', x[0][0] == 'ok' and '22023' in x[1][1] and 'adentro de sí misma' in x[1][1] and not c, (x, c))
x, c = caso2()
caso('2 publicar y, mientras, deshacer: no se deshace nada', x[0][0] == 'ok' and 'No se deshizo nada' in x[1][1] and not c, (x, c))
A, B = ficha(), ficha()
L = cerrar(lote_que_saca(A, B))
x = a_la_vez(deshace(L), publica(borrador(B, A)))
caso('3 deshacer y, mientras, publicar: no se publica', x[0][0] == 'ok' and 'adentro de sí misma' in x[1][1] and not circulo(A, B), x)
A, B = ficha(), ficha()
L = cerrar(lote_que_saca(A, B))
x = a_la_vez(deshace(L), deshace(L))
caso('4 dos deshacen el mismo lote: una vez', x[0][0] == 'ok' and '"ya_deshecho": true' in x[1][1] and sql(f"select count(*) from public.inv_receta_retiros where lote_id = '{L}';") == '1', x)
A, B, D = ficha(), ficha(), ficha()
L = cerrar(lote_que_saca(A, B))
x = a_la_vez(publica(borrador(D, B)), deshace(L), 7)
bien = x[0][0] == 'ok' and '55P03' in x[1][1] and 'no se deshizo nada' in x[1][1] and 'deadlock' not in x[1][1]
caso('5 sin turno en 5 s: no se deshace nada, y al reintentar sí', bien and '"deshechos": 1' in sql(deshace(L)), x)
x, c = caso6()
caso('6 retiro por script mientras se publica una versión futura: se rechaza', x[0][0] == 'ok' and '22023' in x[1][1] and 'adentro de sí misma' in x[1][1] and not c, (x, c))
RT = 'public._recetario_retiro_arbol()'
antes = subprocess.run([*PSQL, '-c', f"select pg_get_functiondef('{RT}'::regprocedure)"], capture_output=True, text=True).stdout
i, j = antes.index('  begin\n    perform public._recetario_turno'), antes.index('  -- ninguna de sus versiones')
bloque, k = antes[i:j], antes.index('  v_mal := public._recetario_arbol_problema')
sql(antes[:i] + antes[j:k] + bloque + antes[k:] + ';')
try:
    caso('m3 el turno después de preguntar: el caso 6 deja un círculo', caso6()[1])
finally:
    sql(antes + ';')
FN = 'public._recetario_turno_publicar()'
antes = subprocess.run([*PSQL, '-c', f"select pg_get_functiondef('{FN}'::regprocedure)"], capture_output=True, text=True).stdout
sql(f'create or replace function {FN} returns void language sql as $$ select null::void $$;')
try:
    caso('m1 sin el turno: el caso 1 deja un círculo', caso1()[1])
    caso('m2 sin el turno: el caso 2 deja un círculo', caso2()[1])
finally:
    sql(antes + ';')
print(f"321-CONCURRENCIA {'OK' if all(res) else 'FALLA'}: {sum(res)} de {len(res)}")
sys.exit(0 if all(res) else 1)
