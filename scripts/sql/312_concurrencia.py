#!/usr/bin/env python3
"""
312 · dos personas publicando recetas a la vez, con dos sesiones REALES. Solo Postgres local, en una base descartable que ya tiene la
312 (escribe datos ficticios y los deja): nunca staging ni prod.

  createdb -T <base con la 312> conc312 && python3 scripts/sql/312_concurrencia.py "host=/tmp port=5499 user=postgres dbname=conc312"

Casos (cada uno con fichas propias):
  1 ciclo de tres: con P→Q publicada, Q→R y R→P a la vez. Una entra y la otra se rechaza por ciclo.
  2 ciclo de cuatro sin fichas en común: con A→B y C→D publicadas, B→C y D→A a la vez. Ídem (los candados por ficha no alcanzan).
  3 publicaciones cruzadas (X lleva a Y mientras Y lleva a Z): nadie recibe un «deadlock»; entran las dos.
  4 el componente cambia de rinde mientras se publica el combo: la segunda se rechaza.
  5 quien no alcanza el turno en 5 s recibe un mensaje para reintentar (55P03), y al reintentar entra.
Después, dos mutaciones: sin volver a mirar el árbol, el caso 1 deja un ciclo; sin el turno, el caso 2 también. Sale 0 si todo da.
"""
import re
import subprocess
import sys
import time

if len(sys.argv) != 2 or re.search(r'supabase|pooler|https?:', sys.argv[1]) or not re.search(r'host=(/|localhost|127\.0\.0\.1)', sys.argv[1]):
    sys.exit('uso: 312_concurrencia.py "host=/tmp port=… user=… dbname=…"  (solo Postgres local)')
DSN = sys.argv[1]
OW = '00000000-0000-4000-8312-00000000c0c0'
JWT = f"""select set_config('request.jwt.claims', '{{"sub":"{OW}","role":"authenticated"}}', false);"""
corrida = str(int(time.time()))
n = 0


def sql(q: str, jwt: str = JWT) -> str:
    r = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', DSN, '-c', jwt + q], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ''


def abrir(q: str) -> subprocess.Popen:
    p = subprocess.Popen(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', DSN], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, text=True)
    p.stdin.write(JWT + q)
    p.stdin.close()
    p.stdin = None
    return p


def fin(p: subprocess.Popen) -> str:
    _, e = p.communicate(timeout=60)
    return 'ok' if p.returncode == 0 else ' '.join(e.split())


def ficha(rinde: str = 'porcion') -> str:
    """Un plato publicado, de un solo ingrediente."""
    global n
    n += 1
    r = sql(f"insert into public.inv_recetas (nombre, area, tipo) values ('Conc 312 {corrida} {n}', 'cocina', 'plato') returning id;")
    publicar(r, None, rinde)
    return r


def borrador(r: str, sub, rinde: str = 'porcion') -> str:
    linea = f"'subreceta_id', '{sub}', 'cantidad', 1, 'unidad', 'porcion'" if sub else "'insumo_id', (select id from public.inv_receta_insumos where nombre = 'Conc 312 insumo'), 'cantidad', 1 + random(), 'unidad', 'g'"
    return sql(f"""select public.recetario_version_guardar('{r}', null, null, '{{"rinde_cantidad":1,"rinde_unidad":"{rinde}"}}', jsonb_build_array(jsonb_build_object({linea})));""")


def publicar(r: str, sub, rinde: str = 'porcion') -> None:
    sql(f"select public.recetario_version_publicar('{borrador(r, sub, rinde)}', null);")


def a_la_vez(v1: str, v2: str, pausa: float = 1.5) -> tuple:
    """La sesión 1 publica y tarda en confirmar; la 2 publica mientras tanto."""
    p1 = abrir(f"begin; select public.recetario_version_publicar('{v1}', null); select pg_sleep({pausa}); commit;")
    time.sleep(0.6)
    p2 = abrir(f"begin; select public.recetario_version_publicar('{v2}', null); commit;")
    return fin(p1), fin(p2)


def cruzadas(v1: str, r2: str, v2: str, r1: str) -> tuple:
    """Cada sesión tiene trabada su ficha antes de que la otra publique (el cruce que terminaba en deadlock)."""
    q = "begin; select 1 from public.inv_recetas where id = '%s' for update; select pg_sleep(0.8); select public.recetario_version_publicar('%s', null); commit;"
    p1, p2 = abrir(q % (r1, v1)), abrir(q % (r2, v2))
    return fin(p1), fin(p2)


def hay_ciclo(*fichas: str) -> bool:
    ids = ','.join(f"'{f}'::uuid" for f in fichas)
    return sql(f"""with recursive u as (select distinct on (v.receta_id) v.id, v.receta_id from public.inv_receta_versiones v
        where v.estado = 'publicada' and v.receta_id in ({ids}) order by v.receta_id, v.numero desc),
      a as (select u.receta_id p, l.subreceta_id h from u join public.inv_receta_lineas l on l.version_id = u.id where l.subreceta_id is not null),
      c (o, h, n) as (select p, h, 1 from a union all select c.o, a.h, c.n + 1 from c join a on a.p = c.h where c.n < 6)
      select count(*) > 0 from c where o = h;""") == 't'


def ciclo3() -> tuple:
    p, q, r = ficha(), ficha(), ficha()
    publicar(p, q)
    x = a_la_vez(borrador(q, r), borrador(r, p))
    return x, hay_ciclo(p, q, r)


def ciclo4() -> tuple:
    a, b, c, d = ficha(), ficha(), ficha(), ficha()
    publicar(a, b)
    publicar(c, d)
    x = a_la_vez(borrador(b, c), borrador(d, a))
    return x, hay_ciclo(a, b, c, d)


def con_mutacion(fn: str, de: str, a: str, caso) -> bool:
    antes = subprocess.run(['psql', '-X', '-qAt', DSN, '-c', f"select pg_get_functiondef('{fn}'::regprocedure)"], capture_output=True, text=True).stdout
    if antes.count(de) != 1:
        raise RuntimeError(f'{fn}: el ancla no está una sola vez')
    sql(antes.replace(de, a) + ';')
    try:
        return caso()[1]
    finally:
        sql(antes + ';')


sql(f"""insert into auth.users (id, raw_user_meta_data) values ('{OW}', '{{"full_name":"Ficticio Conc"}}') on conflict do nothing;
insert into public.profiles (id, full_name, role, is_active) values ('{OW}', 'Ficticio Conc', 'owner', true) on conflict (id) do update set role = 'owner', is_active = true;
insert into public.inv_receta_insumos (nombre, unidad_base) values ('Conc 312 insumo', 'g') on conflict do nothing;""", '')
res = []


def caso(nombre: str, ok: bool, det: object = '') -> None:
    res.append(ok)
    print(('ok    ' if ok else 'FALLA ') + nombre + ('' if ok else f' · {det}'))


x, c = ciclo3()
caso('1 ciclo de tres: entra una, la otra se rechaza por ciclo', x[0] == 'ok' and '22023' in x[1] and 'ciclo' in x[1] and not c, (x, c))
x, c = ciclo4()
caso('2 ciclo de cuatro sin fichas en común: ídem', x[0] == 'ok' and '22023' in x[1] and 'ciclo' in x[1] and not c, (x, c))
X, Y, Z = ficha(), ficha(), ficha()
x = cruzadas(borrador(X, Y), Y, borrador(Y, Z), X)
caso('3 cruzadas: entran las dos, sin «deadlock»', x == ('ok', 'ok'), x)
D, K = ficha(), ficha()
vk, vd = borrador(K, D), borrador(D, None)
sql(f"update public.inv_receta_versiones set rinde_unidad = 'ud', rinde_cantidad = 8 where id = '{vd}';")
x = a_la_vez(vk, vd)
caso('4 el componente cambia de rinde mientras se publica el combo', x[0] == 'ok' and 'tiene que rendir en porciones' in x[1], x)
E, F = ficha(), ficha()
ve, vf = borrador(E, D), borrador(F, D)
x = a_la_vez(ve, vf, 7)
sin_turno = x[0] == 'ok' and '55P03' in x[1] and 'Probá de nuevo' in x[1] and 'deadlock' not in x[1]
sql(f"select public.recetario_version_publicar('{vf}', null);")
caso('5 sin turno en 5 s: mensaje claro, y al reintentar entra', sin_turno, x)
caso('m1 sin volver a mirar el árbol: el caso 1 deja un ciclo', con_mutacion(
    'public._recetario_publica_plato()', 'v_mal := public._recetario_arbol_error(new.receta_id, new.location_id, v_todas);', 'v_mal := null;', ciclo3))
caso('m2 sin el turno: el caso 2 deja un ciclo', con_mutacion('public._recetario_publica_plato()', 'perform public._recetario_turno_publicar();', '', ciclo4))
print(f"312-CONCURRENCIA {'OK' if all(res) else 'FALLA'}: {sum(res)} de {len(res)}")
sys.exit(0 if all(res) else 1)
