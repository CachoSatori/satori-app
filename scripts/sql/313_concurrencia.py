#!/usr/bin/env python3
"""
313 · Dos personas a la vez. SOLO Postgres LOCAL: clona una base que tenga hasta la 300 o más (sin la 313), aplica la 313 y borra el clon.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/313_concurrencia.py <base plantilla>

Cada caso corre con la función vieja y con la nueva: tienen que contestar lo mismo. M: sin cada candado, su caso cae.
"""
from __future__ import annotations
import importlib.util, os, subprocess, sys, time
from pathlib import Path

R = Path(__file__).resolve().parents[2]
if not (os.environ.get('PGHOST', '').startswith('/') or os.environ.get('PGHOST') in ('localhost', '127.0.0.1')):
    sys.exit('313_concurrencia: solo una base LOCAL')
spec = importlib.util.spec_from_file_location('p313', R / 'scripts/sql/313_pruebas.py'); p313 = importlib.util.module_from_spec(spec); spec.loader.exec_module(p313)
DB = f'c313_{os.getpid()}'
MALOS: list[str] = []


def psql(q: str, db: str = DB) -> str:
    return p313.psql(q, db)


class Sesion:
    def __init__(self) -> None:
        self.p = subprocess.Popen(['psql', '-X', '-At', '-q', '-d', DB], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)

    def manda(self, q: str) -> None:
        self.p.stdin.write(q + '\n\\echo @@\n'); self.p.stdin.flush()

    def lee(self) -> str:
        o = []
        while (l := self.p.stdout.readline()) and l.strip() != '@@':
            o.append(l.strip())
        return ' '.join(x for x in o if x)

    def corre(self, q: str) -> str:
        self.manda(q); return self.lee()

    def fin(self) -> None:
        self.p.stdin.close(); self.p.wait()


def esperando() -> bool:
    for _ in range(150):
        if psql("select count(*) from pg_stat_activity where datname = current_database() and wait_event = 'advisory'") != '0':
            return True
        time.sleep(.02)
    return False


def ronda() -> dict[str, tuple]:
    """Las respuestas de cada caso; deja la base como estaba."""
    o: dict[str, tuple] = {}

    def dos(caso: str, a1: str, b1: str, medio: str = '') -> None:
        a, b = Sesion(), Sesion()
        a.corre('begin;'); ra = a.corre(a1)
        if medio:
            psql(medio)
        b.manda(b1); esp = esperando(); a.corre('commit;'); rb = b.lee(); a.fin(); b.fin()
        filas = psql("select string_agg(k.k || '=' || f.k || '/' || g.origen, ' ' order by k.k) from public.fe_pago_grupos g join t313.ids k on k.id = g.cash_movement_id join t313.ids f on f.id = g.comprobante_id where g.vigente")
        o[caso] = (ra[:26], rb, esp, filas)
        psql("set session_replication_role = replica; delete from public.fe_pago_grupos; delete from public.cash_movements where id = t313.id('cerca'); delete from t313.ids where k = 'cerca';")
    c = "select t313.conf('{}');".format
    # el mismo pago, dos personas
    dos('X1 mismo pago', c('exacto'), "select t313.conf('exacto', 'contador');")
    # dos pagos, la misma factura: mientras el primero confirma entra otro pago más cercano (para el segundo, la factura sigue libre)
    dos('X2 misma factura', c('un_dia'), c('cerca'), "select t313.pago('cerca', 's2', 5, 6000);")
    # la app une sola mientras una persona confirma el mismo pago: no lo pisa ni lo espera
    a = Sesion(); a.corre('begin;'); a.corre(c('exacto')); b = Sesion()
    r = b.corre("select t313.como('owner'); select (public.fe_pago_exactas_unir('e15-a')) ->> 'unidas';"); a.corre('commit;'); a.fin(); b.fin()
    o['X3 la app no pisa a la persona'] = (r, psql("select origen from public.fe_pago_grupos where vigente and cash_movement_id = t313.id('exacto')"))
    psql('set session_replication_role = replica; delete from public.fe_pago_grupos;')
    return o


def main() -> int:
    a = sys.argv[1:]
    psql(f'create database {DB} template {a[0]};', 'postgres')
    try:
        psql((R / 'scripts/sql/313_siembra.sql').read_text() + p313.CASOS + "select t313.pago('un_dia', 's2', 6, 6000), t313.fe('f6', 6, 2, 5, 6000);")
        vieja = ronda(); psql(p313.MIG); nueva = ronda()
        for k in vieja:
            igual = vieja[k] == nueva[k]
            print(('ok    ' if igual else 'FALLA ') + f'{k} · {nueva[k]}' + ('' if igual else f' · vieja {vieja[k]}'))
            if not igual:
                MALOS.append(k)
        no = '22023 Ese pago ya no tiene una factura electrónica exacta'
        firmes = {'X1 mismo pago': nueva['X1 mismo pago'][1].startswith(no) and nueva['X1 mismo pago'][2:] == (True, 'exacto=f1/exacta_264'),
                  'X2 misma factura': nueva['X2 misma factura'][1:] == ('22023 Esa factura ya está en otro pago', True, 'un_dia=f6/exacta_264'),
                  'X3 la app no pisa a la persona': nueva['X3 la app no pisa a la persona'][1] == 'exacta_264'}
        MALOS.extend(f'{k}: no es lo esperado' for k, v in firmes.items() if not v)
        d = psql("select pg_get_functiondef('public.fe_pago_exacta_confirmar(uuid)'::regprocedure)")
        for k, linea in (('X1 mismo pago', "  perform pg_advisory_xact_lock(hashtextextended('fe-pago:'"), ('X2 misma factura', "  perform pg_advisory_xact_lock(hashtextextended('fe-comp:'")):
            assert d.count(linea) == 1
            psql(d.replace(linea, '  -- ' + linea.strip())); r = ronda()[k]; psql(d); cae = r != nueva[k]
            print(('ok    ' if cae else 'FALLA ') + f'M sin su candado, {k} cae · {r[1][:90]}')
            if not cae:
                MALOS.append('M ' + k)
    finally:
        psql(f'drop database if exists {DB} with (force);', 'postgres')
    print('313-CONCURRENCIA ' + ('OK' if not MALOS else 'MAL: ' + '; '.join(MALOS)))
    return 1 if MALOS else 0


if __name__ == '__main__':
    sys.exit(main())
