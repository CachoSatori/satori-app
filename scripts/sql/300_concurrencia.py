#!/usr/bin/env python3
"""
300 · Dos sesiones a la vez y volumen (lo que una transacción descartada no puede probar). SOLO Postgres LOCAL: clona una
base que tenga hasta la 299, aplica la 300 y la siembra ficticia de 300_pruebas.sql, corre los casos y borra el clon.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/300_concurrencia.py <base plantilla>

Sale 0 solo si todo cuadra. C7 es la mutación (sin el candado, C1 cae).
"""
from __future__ import annotations
import os, re, subprocess, sys, time
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
if not (os.environ.get('PGHOST', '').startswith('/') or os.environ.get('PGHOST') in ('localhost', '127.0.0.1')):
    sys.exit('300_concurrencia: solo una base LOCAL (PGHOST con el socket o localhost)')
if len(sys.argv) != 2:
    sys.exit(__doc__)
PLANTILLA, DB = sys.argv[1], f'c300_{os.getpid()}'
MALOS: list[str] = []


def psql(sql: str, db: str = DB) -> str:
    r = subprocess.run(['psql', '-X', '-At', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr[:1500])
    return r.stdout.strip()


def preparar() -> None:
    """La siembra, en el esquema t3 (dos sesiones no comparten pg_temp) y confirmada."""
    s264, s300 = ((RAIZ / f'scripts/sql/{n}_pruebas.sql').read_text() for n in ('264', '300'))
    s = s264[s264.index('begin;') + 6:s264.index('\n-- ── Datos ──')] + s300[s300.index('create temp table _u300'):s300.index('create function pg_temp.casos()')]
    s = s.replace('schema pg_temp', 'schema t3').replace('pg_temp.', 't3.').replace(' on commit drop', '').replace('create temp table ', 'create table t3.')
    s = s.replace('_r264_n_seq', 't3._r264_n_seq')
    s = re.sub(r'(?<![.\w])(_r264|_id264|_c264|_u300|_txt300)\b(?!_n_seq)', r't3.\1', s)
    psql((RAIZ / 'supabase/migrations/300_fe_exactas_solas.sql').read_text())
    psql('create schema t3; grant usage on schema t3 to anon, authenticated;\nbegin;\n' + s
         + '\ngrant select on all tables in schema t3 to public; grant execute on all functions in schema t3 to public; commit;')


class Sesion:
    def __init__(self) -> None:
        self.p = subprocess.Popen(['psql', '-X', '-At', '-q', '-d', DB], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, text=True, bufsize=1)

    def manda(self, sql: str) -> None:
        self.p.stdin.write(sql + '\n'); self.p.stdin.flush()

    def corre(self, sql: str) -> str:
        self.manda(sql + "\n\\echo @@fin"); out = []
        while (l := self.p.stdout.readline()) and l.strip() != '@@fin':
            out.append(l.strip())
        return '\n'.join(out)

    def fin(self) -> str:
        self.p.stdin.close(); s = self.p.stdout.read(); self.p.wait(); return s


def ok(caso: str, cond: bool, det: str = '') -> None:
    print(('ok    ' if cond else 'FALLA ') + caso + (f' · {det}' if det else ''))
    if not cond:
        MALOS.append(caso)


UNIR = "select (j ->> 'unidas') || '|' || coalesce(j ->> 'error_unir', '') || '|' || t3.t(j, '{p}') from (select t3.unir() as j) x;"
VIG = "select count(*) from public.fe_pago_grupos where vigente and cash_movement_id = t3.id('{p}')"


def pareja(n: int, monto: int) -> str:
    psql(f"select t3.pago('p{n}', 's1', 5, {monto}), t3.fe('f{n}', {n}, 1, 5, {monto})")
    return f'p{n}'


def main() -> None:
    psql(f'create database {DB} template {PLANTILLA};', 'postgres')
    try:
        preparar()
        # C1 · dos pantallas a la vez: la segunda espera y devuelve ya unida (no llega a mostrar el botón)
        p = pareja(1, 2100); a, b = Sesion(), Sesion()
        a.corre('begin;'); sa = a.corre(UNIR.format(p=p)); b.manda(UNIR.format(p=p) + '\n\\echo @@fin'); time.sleep(1.2)
        esperando = psql("select count(*) from pg_stat_activity where datname = current_database() and wait_event = 'advisory'")
        a.corre('commit;'); a.fin(); sb = b.fin().split('\n')[0]
        ok('C1 dos pantallas a la vez: una fila; la segunda espera y la ve unida', sa == '1||-' and sb == '0||-' and esperando == '1' and psql(VIG.format(p=p)) == '1', f'{sa} {sb} esperando={esperando}')
        # C2 · alguien está confirmando a mano ESE pago: la app no espera ni lo pisa
        p = pareja(2, 2200); a = Sesion(); a.corre('begin;'); a.corre(f"select t3.conf('{p}');")
        t = time.time(); s = psql(UNIR.format(p=p)); t = time.time() - t; a.corre('commit;'); a.fin(); s2 = psql(UNIR.format(p=p))
        ok('C2 confirmación manual en curso: la app la saltea, sin esperar; queda la de la persona', s == '0||exacta' and t < 2.5 and s2 == '0||-'
           and psql(f"select t3.g('{p}')") == 'f2/exacta_264', f'{s} en {t:.2f} s · {s2}')
        # C3 · al revés: la app la está uniendo y alguien toca «Confirmar»
        p = pareja(3, 2300); a, b = Sesion(), Sesion(); a.corre('begin;'); a.corre(UNIR.format(p=p)); b.manda(f"select t3.conf('{p}');\n\\echo @@fin"); time.sleep(.8)
        a.corre('commit;'); a.fin(); sb = b.fin()
        ok('C3 «Confirmar» mientras la app la une: «ya se unió», una sola fila', 'ERR 22023' in sb and psql(VIG.format(p=p)) == '1', sb.split('\n')[0][:90])
        # C4 · el candado trabado no deja a la pantalla sin cruce
        p = pareja(4, 2400); a = Sesion(); a.corre("begin; select pg_advisory_xact_lock(hashtextextended('fe-exactas-solas', 300));")
        t = time.time(); s = psql(UNIR.format(p=p)); t = time.time() - t; a.corre('rollback;'); a.fin()
        ok('C4 candado trabado: a los 3 s devuelve la lectura con el aviso de error', s == '0|55P03|exacta' and 2.5 < t < 6, f'{s} en {t:.1f} s')
        # C5 · Caja no espera: con la corrida SIN confirmar, se aprueba, se edita y se carga un pago
        a = Sesion(); a.corre('begin;'); s = a.corre(UNIR.format(p=p))
        t = time.time(); psql(f"set lock_timeout = '500ms'; update public.cash_movements set status = 'aprobado', approved_at = now(), amount_crc = 2401 where id = t3.id('{p}'); select t3.pago('p5', 's1', 5, 9);")
        t = time.time() - t; a.corre('commit;'); a.fin(); ok('C5 Caja aprueba, edita y carga mientras la app une', s == '1||-' and t < .5, f'{t * 1000:.0f} ms')
        # C6 · alguien la deshace mientras la app corre
        p = pareja(6, 2600); psql(UNIR.format(p=p)); a = Sesion(); a.corre('begin;'); a.corre(f"select t3.ver(t3.ow(), format('select public.fe_pago_grupo_deshacer(%L)::text', t3.id('{p}')));")
        psql(UNIR.format(p=p)); a.corre('commit;'); a.fin(); s = psql(UNIR.format(p=p))
        ok('C6 deshecha mientras la app corre: no vuelve', s == '0||exacta' and psql(VIG.format(p=p)) == '0', s)
        # C7 · mutación: sin el candado general, la segunda pantalla no espera y muestra el botón
        d = psql("select pg_get_functiondef('public.fe_pago_exactas_unir(text)'::regprocedure)")
        psql(d.replace('if not pg_try_advisory_xact_lock(c_candado) then', 'if false then'))
        p = pareja(7, 2700); a = Sesion(); a.corre('begin;'); a.corre(UNIR.format(p=p)); s = psql(UNIR.format(p=p)); a.corre('commit;'); a.fin(); psql(d)
        ok('C7 mutación: sin el candado, C1 cae', s != '0||-', s)
        # P2 · volumen: ~1.200 facturas y ~1.500 pagos en 120 días
        psql("""select t3.pago('v' || n, 's1', 1 + n % 58, 20000 + n * 3) from generate_series(1, 1500) n;
                select t3.fe('w' || n, 1000 + n, 1, 1 + n % 58, 20000 + n * 3) from generate_series(1, 1200) n; analyze;""")
        med = lambda q: float(re.search(r'Execution Time: ([\d.]+)', psql(f"select set_config('request.jwt.claims', json_build_object('sub', t3.ow(), 'role', 'authenticated')::text, false); explain analyze {q}"))[1])
        base = min(med("select public.fe_conciliacion('prueba-264a', 120)") for _ in range(3))
        s = psql("select (t3.unir() - 'cruce' - 'pares' - 'grupos_app')::text")   # la primera vez: une todo
        prim = psql("select count(*) from public.fe_pago_grupos where origen = 'exacta_auto' and vigente")
        psql('analyze')
        norm = min(med("select public.fe_pago_exactas_unir('prueba-264a')") for _ in range(3))
        psql("update public.fe_pago_grupos set vigente = false, deshecho_en = now(), motivo_suelta = 'monto_distinto' where id in (select id from public.fe_pago_grupos where origen = 'exacta_auto' and vigente limit 1100)")
        uno = med("select public.fe_pago_exactas_unir('prueba-264a')")
        ok('P2 volumen', int(prim) >= 1200 and uno < 8000, f'cruce solo {base:.0f} ms · abrir sin nada por unir {norm:.0f} ms · unir 1.100 de una {uno:.0f} ms · {s}')
    finally:
        subprocess.run(['psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {DB} with (force)'])
    print('300-CONCURRENCIA:', 'OK' if not MALOS else 'FALLAN ' + ', '.join(MALOS))
    sys.exit(1 if MALOS else 0)


main()
