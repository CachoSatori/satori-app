#!/usr/bin/env python3
"""
298 · Dos personas a la vez (lo que una transacción descartada no puede probar). SOLO Postgres LOCAL: clona una base que
tenga hasta la 297 (scripts/sql/local_armar_base.sh con HASTA=297), le aplica la 298 y los datos ficticios de
298_pruebas.sql, corre cada caso con dos sesiones de psql y borra el clon. Nunca staging ni prod.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/298_concurrencia.py <base plantilla>

Cada caso corre también con su arreglo deshecho (mutación): tiene que caer. Sale 0 solo si todo cuadra.
"""
from __future__ import annotations
import os, re, subprocess, sys, time
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
if not (os.environ.get('PGHOST', '').startswith('/') or os.environ.get('PGHOST') in ('localhost', '127.0.0.1')):
    sys.exit('298_concurrencia: solo una base LOCAL (PGHOST con el socket o localhost)')
if len(sys.argv) != 2:
    sys.exit(__doc__)
PLANTILLA, DB = sys.argv[1], f'c298_{os.getpid()}'


def psql(sql: str, db: str = DB) -> str:
    r = subprocess.run(['psql', '-X', '-At', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr[:1500])
    return r.stdout.strip()


def preparar() -> None:
    """La puesta a punto de 298_pruebas.sql, en el esquema t9 (dos sesiones no comparten pg_temp) y confirmada."""
    psql((RAIZ / 'supabase/migrations/298_recetario_esquema_vinculos.sql').read_text())
    bat = (RAIZ / 'scripts/sql/298_pruebas.sql').read_text()
    ini = bat[bat.index('create temp table _r298'):bat.index('-- ── A. Ligar lo que se vende')]
    ini = ini.replace('pg_temp.', 't9.').replace(' on commit drop', '')
    ini = ini.replace('create temp table ', 'create table t9.')
    ini = re.sub(r'(?<![.\w])(_k298|_r298|_m298)\b', r't9.\1', ini)
    psql('create schema t9; grant usage on schema t9 to anon, authenticated;\nbegin;\n' + ini + '\ncommit;')


class Sesion:
    """Una sesión de psql con su transacción; la salida va a un archivo del proceso (se lee al terminar)."""
    def __init__(self) -> None:
        self.p = subprocess.Popen(['psql', '-X', '-At', '-q', '-d', DB], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, text=True, bufsize=1)
        self.manda('select pg_backend_pid();')
        self.pid = int(self.p.stdout.readline())

    def manda(self, sql: str) -> None:
        self.p.stdin.write(sql + '\n'); self.p.stdin.flush()

    def fin(self) -> str:
        self.p.stdin.close(); salida = self.p.stdout.read(); self.p.wait(); return salida


def espera(pid: int, sql: str) -> str:
    """Hasta que la sesión quede esperando un candado o termine ESA consulta (antes de empezarla todavía muestra la anterior)."""
    for _ in range(400):
        e = psql(f"select state || '|' || coalesce(wait_event_type, '') from pg_stat_activity where pid = {pid} and starts_with(query, $q${sql[:60]}$q$)")
        if e.endswith('|Lock'):
            return 'espera'
        if e.startswith('idle'):
            return 'termino'
        time.sleep(0.025)
    raise RuntimeError('la sesión no llegó a ningún estado')


def carrera(a: str, b: str) -> tuple[str, str, str]:
    """A corre y NO confirma; B corre (espera o termina); A confirma; B confirma. → (salida A, salida B, qué hizo B)."""
    s1, s2 = Sesion(), Sesion()
    s1.manda('begin;'); s1.manda(a); espera(s1.pid, a)
    s2.manda('begin;'); s2.manda(b); que = espera(s2.pid, b)
    s1.manda('commit;'); sal1 = s1.fin()
    s2.manda('commit;'); return sal1, s2.fin(), que


def li(u: str, lote: str, filas: str) -> str:
    return f"select t9.li('{u}', '{lote}', '{filas}');"


def lv(u: str, lote: str, filas: str) -> str:
    return f"select t9.lv('{u}', '{lote}', '{filas}');"


def ing(prod: str, desde: str = '') -> str:
    d = f',"desde":"{desde}"' if desde else ''
    return '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{' + prod + '}"}]' + d + '}]'


VIG_IU = "select count(*) from public.inv_insumo_producto where insumo_id = t9.k('IU') and vigente"
BAJA = "select t9.c('OW', format('public.inv_producto_activo(%L::uuid, false)', t9.k('{}')));"


def c1_ingrediente() -> bool:
    """Dos personas ligan el mismo ingrediente a productos distintos: queda uno solo."""
    _, b, que = carrera(li('CO', 'L1', ing('PU')), li('OW', 'L2', ing('PG')))
    return que == 'espera' and '"ligados": 1' in b and psql(VIG_IU) == '1'


def c2_codigo() -> bool:
    """Lo mismo con lo que se vende: el segundo reemplaza al primero (sin error de repetido)."""
    _, b, que = carrera(lv('CO', 'L1', '[{"codigo":"C1","destino":"no_gasta"}]'), lv('OW', 'L2', '[{"codigo":"C1","destino":"receta","receta_id":"{RA}"}]'))
    return que == 'espera' and '"ligados": 1' in b and psql("select destino from public.inv_receta_pos where pos_codigo = 'C1' and vigente") == 'receta'


def c3_doble_toque() -> bool:
    """El mismo lote dos veces a la vez: el segundo contesta «repetido» (no 23505), en los dos tipos."""
    _, b, _ = carrera(li('CO', 'L1', ing('PU')), li('CO', 'L1', ing('PU')))
    _, d, _ = carrera(lv('CO', 'L2', '[{"codigo":"C1","destino":"no_gasta"}]'), lv('CO', 'L2', '[{"codigo":"C1","destino":"no_gasta"}]'))
    return '"repetido": true' in b and '"repetido": true' in d


def c4_baja() -> bool:
    """Se liga mientras otro da de baja el producto, en los dos órdenes: nunca queda ligado a uno inactivo."""
    _, b, _ = carrera(li('CO', 'L1', ing('PU')), BAJA.format('PU'))
    _, d, _ = carrera(BAJA.format('PG'), li('CO', 'L2', ing('PG')))
    malos = psql('select count(*) from public.inv_insumo_producto w join public.inv_productos p on p.id = w.producto_id where w.vigente and not p.activo')
    return '22023' in b and 'producto_inactivo' in d and malos == '0'


def c5_deshacer_liga() -> bool:
    """Uno liga «desde» una fecha mientras otro deshace el lote anterior: el deshacer lo ve y no toca nada."""
    psql(li('CO', 'L1', ing('PU')) + lv('CO', 'L3', '[{"codigo":"C1","destino":"receta","receta_id":"{RA}"}]'))
    _, b, q1 = carrera(li('OW', 'L2', ing('PG', '2099-01-15')), "select t9.desh('CO', 'L1');")
    _, d, q2 = carrera(lv('OW', 'L4', '[{"codigo":"C1","destino":"no_gasta","desde":"2099-01-15"}]'), "select t9.desh('CO', 'L3');")
    return q1 == q2 == 'espera' and '"cambiados_despues": 1' in b and '"cambiados_despues": 1' in d and psql(VIG_IU) == '2'


def c6_orden() -> bool:
    """Dos lotes con las mismas 80 filas en orden contrario, a la vez, 8 veces: ninguno se traba con el otro."""
    psql("""insert into public.inv_receta_insumos (id, nombre, unidad_base)
            select ('00000000-0000-4000-8299-' || lpad(to_hex(n), 12, '0'))::uuid, 'Orden 298 ' || n, 'g' from generate_series(1, 80) n""")
    q = """select t9.c('CO', format('public.inv_insumo_producto_lote(gen_random_uuid(), ''p298a'', %L::jsonb)',
             (select jsonb_agg(jsonb_build_object('insumo_id', ('00000000-0000-4000-8299-' || lpad(to_hex(n), 12, '0'))::uuid,
                                                  'destino', case when {i} %% 2 = {par} then 'no_se_compra' else 'producto' end,
                                                  'productos', jsonb_build_array(jsonb_build_object('producto_id', t9.k('PG')))) order by n {dir})
                from generate_series(1, 80) n)));""".replace('%%', '%')
    ses = [Sesion(), Sesion()]
    for i in range(8):
        for s, d, par in ((ses[0], 'asc', 0), (ses[1], 'desc', 1)):
            s.manda(q.format(i=i, dir=d, par=par))
    sal = ''.join(s.fin() for s in ses)
    return '40P01' not in sal and sal.count('"rechazados": 0') == 16 and psql(
        "select count(*) from (select insumo_id from public.inv_insumo_producto where vigente and insumo_id::text like '00000000-0000-4000-8299%' group by 1 having count(*) <> 1) x") == '0'


def mutar(fn: str, de: str, a: str) -> str:
    return f"""do $m$ declare d text := pg_get_functiondef('{fn}'::regprocedure); begin
      if position($a${de}$a$ in d) = 0 then raise exception 'ancla no encontrada en {fn}'; end if;
      execute replace(d, $a${de}$a$, $b${a}$b$); end $m$;"""


CAND = mutar('public._inv_vinculo_candados(text,text[],uuid[])', 'perform pg_advisory_xact_lock(k);', 'null;')
DESH = mutar('public._inv_vinculos_lote_deshacer(uuid,uuid)', 'perform public._inv_vinculo_candados(l.location_id,',
             "perform public._inv_vinculo_candados('otro',")
LOTE = ''.join(mutar(f'public.{f}(uuid,text,jsonb)', "perform pg_advisory_xact_lock(public._inv_vinculo_llave('', 'lote', p_lote::text));", 'null;')
               for f in ('inv_receta_pos_lote', 'inv_insumo_producto_lote'))
PROD = mutar('public.inv_insumo_producto_lote(uuid,text,jsonb)', 'order by p.id for share;', 'order by p.id;')
CASOS = [('C1 mismo ingrediente', c1_ingrediente, CAND), ('C2 mismo código', c2_codigo, CAND), ('C3 doble toque', c3_doble_toque, LOTE),
         ('C4 baja del producto', c4_baja, PROD), ('C5 deshacer y ligar', c5_deshacer_liga, DESH), ('C6 orden de los candados', c6_orden, None)]


def en_clon(fn, mutacion: str | None) -> bool:
    psql(f'drop database if exists {DB}; ', 'postgres'); psql(f'create database {DB} template {DB}_p', 'postgres')
    if mutacion:
        psql(mutacion)
    return fn()


def main() -> None:
    mal = 0
    psql(f'create database {DB} template {PLANTILLA}', 'postgres')
    try:
        preparar()
        psql(f'alter database {DB} rename to {DB}_p', 'postgres')
        for nombre, fn, mut in CASOS:
            ok = en_clon(fn, None)
            muerde = None if mut is None else not en_clon(fn, mut)
            mal += (not ok) + (muerde is False)
            print(f"{'ok ' if ok else 'MAL'} {nombre}: {fn.__doc__.strip()} · mutación: {'—' if muerde is None else 'muerde' if muerde else 'NO MUERDE'}")
    finally:
        for d in (DB, f'{DB}_p'):
            psql(f'drop database if exists {d} with (force)', 'postgres')
    print('298-CONCURRENCIA-' + ('OK' if not mal else f'FALLAN {mal}'))
    sys.exit(1 if mal else 0)


if __name__ == '__main__':
    main()
