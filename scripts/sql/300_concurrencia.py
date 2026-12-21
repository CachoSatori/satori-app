#!/usr/bin/env python3
"""
300 · Dos sesiones a la vez y volumen (lo que una transacción descartada no puede probar). SOLO Postgres LOCAL: clona una
base que tenga hasta la 299, aplica la 300 y la siembra ficticia de 300_pruebas.sql, corre los casos y borra el clon.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/300_concurrencia.py <base plantilla>

Sale 0 solo si todo cuadra. M1 a M3 son las mutaciones (sin cada candado, su caso cae).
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
    # columnas que prod tiene desde antes del baseline y la base local no: las usa reemplazar_pago_caja (C12)
    psql(''.join(f'alter table public.cash_movements add column if not exists {c} {t};' for c, t in dict(supplier_name='text', employee_name='text', shift='text',
         subcategory='text', classification='text', suggested_classification='text', suggested_confidence='numeric', exchange_rate='numeric', currency='text',
         client_op_id='uuid', attachments='jsonb').items()))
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


# UNA llamada, sin volver a llamar («releer»); UNIR, como la pantalla
UNA = "select (j ->> 'unidas') || '|' || coalesce(j ->> 'error_unir', '') || '|' || coalesce(j ->> 'releer', 'false') from (select t3.unir1() as j) x;"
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
        a.corre('begin;'); sa = a.corre(UNA); b.manda(UNIR.format(p=p) + '\n\\echo @@fin')
        esperando = '0'
        for _ in range(60):
            esperando = psql("select count(*) from pg_stat_activity where datname = current_database() and wait_event = 'advisory'")
            if esperando == '1':
                break
            time.sleep(.02)
        a.corre('commit;'); a.fin(); sb = b.fin().split('\n')[0]
        ok('C1 dos pantallas a la vez: una fila; la segunda espera y la ve unida', sa == '1||true' and sb == '0||-' and esperando == '1' and psql(VIG.format(p=p)) == '1', f'{sa} {sb} esperando={esperando}')
        # C2 · alguien está confirmando a mano ESE pago: la app no espera ni lo pisa
        p = pareja(2, 2200); a = Sesion(); a.corre('begin;'); a.corre(f"select t3.conf('{p}');")
        t = time.time(); s = psql(UNIR.format(p=p)); t = time.time() - t; a.corre('commit;'); a.fin(); s2 = psql(UNIR.format(p=p))
        ok('C2 confirmación manual en curso: la app la saltea, sin esperar; queda la de la persona', s == '0||exacta' and t < .8 and s2 == '0||-'
           and psql(f"select t3.g('{p}')") == 'f2/exacta_264', f'{s} en {t:.2f} s · {s2}')
        # C3 · al revés: la app la está uniendo y alguien toca «Confirmar»
        p = pareja(3, 2300); a, b = Sesion(), Sesion(); a.corre('begin;'); a.corre(UNA); b.manda(f"select t3.conf('{p}');\n\\echo @@fin"); time.sleep(.8)
        a.corre('commit;'); a.fin(); sb = b.fin()
        ok('C3 «Confirmar» mientras la app la une: «ya se unió», una sola fila', 'ERR 22023' in sb and psql(VIG.format(p=p)) == '1', sb.split('\n')[0][:90])
        # C4 · el candado trabado no deja a la pantalla sin cruce
        p = pareja(4, 2400); a = Sesion(); a.corre("begin; select pg_advisory_xact_lock(hashtextextended('fe-exactas-solas', 300));")
        t = time.time(); s = psql(UNIR.format(p=p)); t = time.time() - t; a.corre('rollback;'); a.fin()
        ok('C4 candado trabado: a 1 s devuelve la lectura con el código del error', s == '0|55P03|exacta' and .9 < t < 2.5, f'{s} en {t:.1f} s')
        # C5 · con la llamada SIN confirmar, Caja aprueba, edita y carga sin esperar
        a = Sesion(); a.corre('begin;'); s = a.corre(UNA)
        t = time.time(); psql(f"set lock_timeout = '500ms'; update public.cash_movements set status = 'aprobado', approved_at = now(), amount_crc = 2401 where id = t3.id('{p}'); select t3.pago('p5', 's1', 5, 9);")
        t = time.time() - t; a.corre('commit;'); a.fin(); ok('C5 Caja aprueba, edita y carga mientras la app une', s == '1||true' and t < .5, f'{t * 1000:.0f} ms')
        # C6 · alguien la deshace mientras la app corre
        p = pareja(6, 2600); psql(UNIR.format(p=p)); a = Sesion(); a.corre('begin;'); a.corre(f"select t3.ver(t3.ow(), format('select public.fe_pago_grupo_deshacer(%L)::text', t3.id('{p}')));")
        psql(UNIR.format(p=p)); a.corre('commit;'); a.fin(); s = psql(UNIR.format(p=p))
        ok('C6 deshecha mientras la app corre: no vuelve', s == '0||exacta' and psql(VIG.format(p=p)) == '0', s)
        # C8 · Caja tiene el pago tomado (borrar, cambiar, aplicar crédito): la pantalla no espera, une los demás y no da error
        p, q = pareja(8, 2800), pareja(9, 2900); p8 = p; toma = f"begin; select 1 from public.cash_movements where id = t3.id('{p}') for update;"
        base = time.time(); psql('select t3.leer()'); base = time.time() - base
        a = Sesion(); a.corre(toma); t = time.time(); s = psql(UNIR.format(p=p)); t = time.time() - t; a.corre('rollback;'); a.fin()
        ok('C8 Caja tiene el pago tomado: se saltea sin esperar y une el otro', s == '1||exacta' and t < base + .7 and psql(VIG.format(p=q)) == '1' and psql(VIG.format(p=p)) == '0', f'{s} en {t:.2f} s')
        # C9 · Caja borrando un pago unido que la app quiere soltar: tampoco espera
        psql(f"update public.cash_movements set amount_crc = 1 where id = t3.id('{q}')"); a = Sesion(); a.corre(f"begin; delete from public.cash_movements where id = t3.id('{q}');")
        t = time.time(); s = psql(UNIR.format(p=q)); t = time.time() - t; a.corre('commit;'); a.fin()
        ok('C9 Caja está borrando el pago que la app iba a soltar: no espera', '55P03' not in s and t < .9, f'{s} en {t:.2f} s')
        # C10 · cuánto puede esperar Caja: lo que tarda UNA llamada en soltar las filas (100 parejas), medido desde Caja
        psql("select t3.pago('m' || n, 's1', 5, 50000 + n * 3), t3.fe('n' || n, 3000 + n, 1, 5, 50000 + n * 3) from generate_series(1, 100) n")
        b = Sesion(); b.manda('select t3.unir1() - \'cruce\';\n\\echo @@fin'); peor = 0.0
        while b.p.poll() is None and psql("select count(*) from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = t3.id('m100')") == '0':
            t = time.time(); psql("begin; select 1 from public.cash_movements where id = t3.id('m1') for update; rollback;"); peor = max(peor, time.time() - t)
        b.fin(); ok('C10 espera de Caja mientras se unen 100', peor < 1, f'la peor, {peor * 1000:.0f} ms')
        # C11 · el candado de la factura: alguien está uniendo la MISMA factura con otro pago, sin confirmar
        psql(UNIR.format(p='p8')); p = pareja(11, 3100); psql("select t3.pago('otro', 's1', 30, 77)")
        ins = ("begin; select pg_advisory_xact_lock(hashtextextended('fe-comp:' || t3.id('f11')::text, 264)); insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol) "
               "values (t3.id('otro'), t3.id('f11'), 'prueba-264a', t3.ow(), 'owner');")
        a = Sesion(); a.corre(ins); s = psql(UNIR.format(p=p)); a.corre('rollback;'); a.fin(); ok('C11 otra persona está con esa factura: se saltea, sin esperar ni error', s == '0||exacta', s)
        # C12 · deshecha y después editada con el reemplazar_pago_caja REAL (Caja Diaria): el pago nuevo no se une solo
        p = pareja(12, 3200); psql(UNIR.format(p=p)); antes = psql(f"select t3.g('{p}')"); psql(f"select t3.ver(t3.ow(), format('select public.fe_pago_grupo_deshacer(%L)::text', t3.id('{p}')))")
        ses = psql("insert into public.cash_sessions (session_date, opened_by, location_id) values (t3.d(5), t3.ow(), 'prueba-264a') returning id")
        psql(f"update public.cash_movements set session_id = '{ses}', method = 'Transferencia', caja_origen = 'Banco', created_at = t3.tt(1) where id = t3.id('{p}')")
        nuevo = psql(f"""select set_config('request.jwt.claims', json_build_object('sub', t3.ow(), 'role', 'authenticated')::text, false);
            select public.reemplazar_pago_caja(t3.id('{p}'), jsonb_build_object('id', gen_random_uuid(), 'session_id', '{ses}', 'amount_crc', 3200, 'amount_usd', 0, 'supplier_id', t3.id('s1'),
              'method', 'Transferencia', 'caja_origen', 'Banco', 'description', 'otra referencia'), null, null) -> 'nuevo' ->> 'id'""").split('\n')[-1]
        psql(f"update public.cash_movements set created_at = t3.tt(5) where id = '{nuevo}'"); psql(UNIR.format(p=p))
        ok('C12 deshecha y editada en Caja Diaria: el pago nuevo no se une solo', antes == 'f12/exacta_auto' and psql(f"select count(*) from public.fe_pago_grupos where cash_movement_id = '{nuevo}'") == '0'
           and psql(f"select count(*) from public.cash_movements where id = t3.id('{p}')") == '0' and psql("select j ->> 'tipo' from jsonb_array_elements(t3.leer() -> 'pares') j where j ->> 'movimiento' = '" + nuevo + "'") == 'exacta')
        # Mutaciones: sin cada candado, su caso cae
        d = psql("select pg_get_functiondef('public.fe_pago_exactas_unir(text)'::regprocedure)")
        def mutar(viejo: str, nuevo_: str) -> None:
            assert d.count(viejo) == 1, viejo
            psql(d.replace(viejo, nuevo_))
        mutar('if not pg_try_advisory_xact_lock(c_candado) then', 'if false then')
        p = pareja(7, 2700); a = Sesion(); a.corre('begin;'); a.corre(UNA); s = psql(UNIR.format(p=p)); a.corre('commit;'); a.fin(); ok('M1 sin el candado general, C1 cae', s != '0||-', s)
        mutar("continue when not pg_try_advisory_xact_lock(hashtextextended('fe-comp:' || r.comprobante::text, 264));", '')
        a = Sesion(); a.corre(ins); s = psql(UNIR.format(p='p11')); a.corre('rollback;'); a.fin(); ok('M2 sin el candado de factura, C11 cae', s != '0||exacta', s)
        mutar('for key share skip locked', 'for key share')
        a = Sesion(); a.corre(toma.replace(f"'{p8}'", f"'{pareja(13, 3300)}'")); s = psql(UNIR.format(p='p13')); a.corre('rollback;'); a.fin(); ok('M3 sin «skip locked», C8 cae', '55P03' in s, s)
        psql(d)
        # P2 · volumen: ~1.200 facturas y ~1.500 pagos en 120 días
        psql("""select t3.pago('v' || n, 's1', 1 + n % 58, 20000 + n * 3) from generate_series(1, 1500) n;
                select t3.fe('w' || n, 1000 + n, 1, 1 + n % 58, 20000 + n * 3) from generate_series(1, 1200) n; analyze;""")
        med = lambda q: float(re.search(r'Execution Time: ([\d.]+)', psql(f"select set_config('request.jwt.claims', json_build_object('sub', t3.ow(), 'role', 'authenticated')::text, false); explain analyze {q}"))[1])
        base = min(med("select public.fe_conciliacion('prueba-264a', 120)") for _ in range(3))
        vueltas = 0
        while psql("select t3.unir1() ->> 'releer'") == 'true' and vueltas < 40:   # la primera vez: une todo, de a 100
            vueltas += 1
        prim = psql("select count(*) from public.fe_pago_grupos where origen = 'exacta_auto' and vigente")
        psql('analyze')
        norm = min(med("select public.fe_pago_exactas_unir('prueba-264a')") for _ in range(3))
        psql("update public.fe_pago_grupos set vigente = false, deshecho_en = now(), motivo_suelta = 'monto_distinto' where id in (select id from public.fe_pago_grupos where origen = 'exacta_auto' and vigente limit 1100)")
        uno = med("select public.fe_pago_exactas_unir('prueba-264a')")
        ok('P2 volumen', int(prim) >= 1200 and uno < 4000, f'cruce solo {base:.0f} ms · abrir sin nada por unir {norm:.0f} ms · una tanda de 100, {uno:.0f} ms · {vueltas} tandas la primera vez')
    finally:
        subprocess.run(['psql', '-X', '-q', '-d', 'postgres', '-c', f'drop database if exists {DB} with (force)'])
    print('300-CONCURRENCIA:', 'OK' if not MALOS else 'FALLAN ' + ', '.join(MALOS))
    sys.exit(1 if MALOS else 0)


main()
