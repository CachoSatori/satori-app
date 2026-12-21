#!/usr/bin/env python3
"""
303 · Dos personas a la vez (lo que una transacción descartada no puede probar). SOLO Postgres LOCAL: clona una base que tenga
hasta la 300, aplica la 303 y la siembra ficticia de 303_pruebas.sql, corre los casos con el inventario de verdad y borra el clon.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/303_concurrencia.py <base plantilla>
"""
from __future__ import annotations
import os, re, subprocess, sys, time
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
if not (os.environ.get('PGHOST', '').startswith('/') or os.environ.get('PGHOST') in ('localhost', '127.0.0.1')):
    sys.exit('303_concurrencia: solo una base LOCAL (PGHOST con el socket o localhost)')
if len(sys.argv) != 2:
    sys.exit(__doc__)
PLANTILLA, DB, MALOS = sys.argv[1], f'd303_{os.getpid()}', []


def psql(sql: str, db: str = DB) -> str:
    r = subprocess.run(['psql', '-X', '-At', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr[:1500])
    return r.stdout.strip()


class Sesion:
    def __init__(self) -> None:
        self.p = subprocess.Popen(['psql', '-X', '-At', '-q', '-d', DB], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)

    def manda(self, sql: str) -> None:
        self.p.stdin.write(sql + '\n\\echo @@fin\n'); self.p.stdin.flush()

    def lee(self) -> str:
        out = []
        while (l := self.p.stdout.readline()) and l.strip() != '@@fin':
            out.append(l.strip())
        return '\n'.join(out)

    def corre(self, sql: str) -> str:
        self.manda(sql); return self.lee()

    def fin(self) -> None:
        self.p.stdin.close(); self.p.wait()


def ok(caso: str, cond: bool, det: str = '') -> None:
    print(('ok    ' if cond else 'FALLA ') + caso + (f' · {det}' if det else ''), flush=True)
    if not cond:
        MALOS.append(caso)


def preparar() -> None:
    """Las utilidades de las tres baterías, en el esquema t3 (dos sesiones no comparten pg_temp) y confirmadas."""
    s264, s300, s303 = ((RAIZ / f'scripts/sql/{n}_pruebas.sql').read_text() for n in ('264', '300', '303'))
    a = s303.index('-- una compra con foto CONFIRMADA')
    s = (s264[s264.index('begin;') + 6:s264.index('\n-- ── Datos ──')] + s300[s300.index('create temp table _u300'):s300.index('create function pg_temp.casos()')]
         + s303[a:s303.index('-- la salida de la 273')])
    s = s.replace('schema pg_temp', 'schema t3').replace('pg_temp.', 't3.').replace(' on commit drop', '').replace('create temp table ', 'create table t3.').replace('_r264_n_seq', 't3._r264_n_seq')
    s = re.sub(r'(?<![.\w])(_r264|_id264|_c264|_u300|_txt300)\b(?!_n_seq)', r't3.\1', s)
    psql((RAIZ / 'supabase/migrations/303_fe_grupo_conserva_foto.sql').read_text())
    psql('create schema t3; grant usage on schema t3 to anon, authenticated;\nbegin;\n' + s + '\ngrant select on all tables in schema t3 to public; grant execute on all functions in schema t3 to public; commit;')


def como(k: str) -> str:
    return psql(f"select t3.como('{k}')")


def bloqueada() -> bool:
    for _ in range(100):
        if psql("select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'") != '0':
            return True
        time.sleep(.02)
    return False


def main() -> None:
    psql(f'create database {DB} template {PLANTILLA};', 'postgres')
    try:
        preparar()
        bien = lambda p: f'conciliada/su foto/grupo:{p} | conciliada | fe:1'
        libre = 'conciliada/su foto/sin pago | conciliada | fe:1'

        # C1 · las dos tocan «Confirmar» en el mismo pago
        psql("select t3.compra('a', 11, 7201, true), t3.pago('pa', 's1', 19, 7201)")
        a, b = Sesion(), Sesion(); a.corre('begin;'); ra = a.corre("select t3.conf('pa');"); b.manda("select t3.conf('pa');"); esp = bloqueada(); a.corre('commit;'); rb = b.lee(); a.fin(); b.fin()
        s = como('a'); ok('C1 dos «Confirmar» del mismo pago: una unión, una compra', 'confirmado' in ra and rb.startswith('ERR 22023') and esp and s == bien('pa'), f'{s} · la segunda: {rb[:70]}')

        # C2 · una confirma y la otra refresca el inventario antes y después del commit
        psql("select t3.compra('b', 12, 8302, true), t3.pago('pb', 's1', 19, 8302)")
        a = Sesion(); a.corre('begin;'); a.corre("select t3.conf('pb');"); s1 = como('b'); a.corre('commit;'); a.fin(); s2 = como('b')
        ok('C2 confirmar mientras otra sincroniza el inventario: siempre una compra', s1 == libre and s2 == bien('pb'), f'{s1} → {s2}')

        # C3 · una deshace y la otra confirma a la vez
        a, b = Sesion(), Sesion(); a.corre('begin;'); a.corre("select t3.desh('pb');"); b.manda("select t3.conf('pb');"); time.sleep(.5); a.corre('commit;'); rb = b.lee(); a.fin(); b.fin(); s1 = como('b')
        rc = psql("select t3.conf('pb')"); s2 = como('b')
        ok('C3 deshacer y confirmar a la vez, y volver a confirmar: siempre una compra', s1 in (libre, bien('pb')) and s2 == bien('pb'), f'{s1} → {s2}')

        # C4 · monto fijo: las dos confirman a la vez las dos facturas iguales, con una sola foto. Queda la duda, como hoy; a mano, una por factura
        psql("select t3.compra('d', 14, 9403, false), t3.pago('pd', 's1', 20, 9403)"); p = psql("select t3.id('prod_d')"); s0 = psql(f"select t3.inv('{p}')")
        psql("select t3.conf('pd'); select t3.fe('fe_e', 15, 1, 19, 9403), t3.pago('pe', 's1', 19, 9403); insert into t3._id264 values ('prod_e', t3.id('prod_d')); select t3.linea('e'); select t3.desh('pd');")
        a, b = Sesion(), Sesion(); a.corre('begin;'); b.corre('begin;'); ra = a.corre("select t3.conf('pd');"); rb = b.corre("select t3.conf('pe');"); a.corre('commit;'); b.corre('commit;'); a.fin(); b.fin(); s1 = psql(f"select t3.inv('{p}')")
        psql("select t3.ver(t3.ow(), format('select public.fe_cruce_resolver(%L, ''elegir'', %L)::text', t3.id('fe_d'), t3.id('doc_d')))"); s2 = psql(f"select t3.inv('{p}')")
        ok('C4 dos facturas iguales y una foto, sin pago todavía: el botón no sale; a mano, una compra por factura', s0 == 'fe:1' and ra.startswith('ERR 22023') and rb.startswith('ERR 22023') and s1 == 'fe:2 foto:1' and s2 == 'fe:2', f'{s0} → {s1} → {s2}')

        # C5 · mientras una confirma la primera, entra la segunda factura igual
        psql("select t3.compra('f', 16, 10504, true), t3.pago('pf', 's1', 20, 10504)"); p = psql("select t3.id('prod_f')")
        a = Sesion(); a.corre('begin;'); ra = a.corre("select t3.conf('pf');")
        psql("select t3.fe('fe_g', 17, 1, 19, 10504); insert into t3._id264 values ('prod_g', t3.id('prod_f')); select t3.linea('g');"); a.corre('commit;'); a.fin(); s1 = psql(f"select t3.inv('{p}')")
        ok('C5 llega otra factura igual mientras confirman: la foto pasa a la que no tiene pago; una compra por factura', 'confirmado' in ra and s1 == 'fe:2', s1)

        # C6 · las dos eligen a mano la misma foto para facturas distintas
        psql("select t3.pago('pg', 's1', 19, 10504); select t3.conf('pg')")
        q = lambda f: f"select t3.ver(t3.ow(), format('select public.fe_cruce_resolver(%L, ''elegir'', %L)::text', t3.id('{f}'), t3.id('doc_f')));"
        s0 = psql(f"select t3.inv('{p}')"); a, b = Sesion(), Sesion(); a.corre('begin;'); ra = a.corre(q('fe_f')); a.corre('commit;'); rb = b.corre(q('fe_g')); a.fin(); b.fin(); s1 = psql(f"select t3.inv('{p}')")
        ok('C6 la foto ya elegida para una no se elige para la otra; una compra por factura', s0 == 'fe:2 foto:1' and 'elegida' in ra and rb.startswith('ERR 22023') and s1 == 'fe:2', f'{s0} → {s1} · {rb[:60]}')
    finally:
        subprocess.run(['psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {DB} with (force)'])
    print('303-CONCURRENCIA:', 'OK' if not MALOS else 'FALLAN ' + ', '.join(MALOS))
    sys.exit(1 if MALOS else 0)


main()
