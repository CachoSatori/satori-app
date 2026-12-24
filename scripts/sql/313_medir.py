#!/usr/bin/env python3
"""
313 · Tiempos con volumen (P2). SOLO Postgres LOCAL y en la misma máquina: clona una base que tenga hasta la 300 o más (sin la 313), la llena con la
forma de prod (conteos leídos el 24-dic: 390 facturas vivas, 990 históricas, 32 notas, 850 pagos, 45 proveedores, uno con la cuarta parte de todo) × factor,
y mide antes y después.

  PGHOST=/tmp PGPORT=5499 PGUSER=postgres python3 scripts/sql/313_medir.py <base plantilla> [factores, p. ej. 1,3]

«cpu» = ms de procesador del proceso de Postgres (/proc/<pid>/schedstat): no depende de qué más corra en la máquina, y es lo que se agota en prod.
«fría» = primera llamada de una conexión nueva (arma el plan); «tibia» = las siguientes. Tope de 8 s, como prod.
"""
from __future__ import annotations
import importlib.util, os, statistics as st, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

R = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('e313', R / 'scripts/sql/313_equivalencia.py'); e = importlib.util.module_from_spec(spec); spec.loader.exec_module(e)
DB = f'm313_{os.getpid()}'
CONF = {'ANTES': 't313.confirmar_vieja', 'DESPUÉS': 'public.fe_pago_exacta_confirmar'}
UNIR = {'ANTES': 't313.unir_vieja', 'DESPUÉS': 'public.fe_pago_exactas_unir'}


class Conexion:
    def __init__(self) -> None:
        self.p = subprocess.Popen(['psql', '-X', '-At', '-q', '-d', DB], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        self.pid = self.q('select pg_backend_pid();')[0]; self.q("set statement_timeout = '8s'; select t313.como('owner');")

    def q(self, sql: str) -> list[str]:
        self.p.stdin.write(sql + '\n\\echo @@\n'); self.p.stdin.flush(); o = []
        while (l := self.p.stdout.readline()) and l.strip() != '@@':
            o.append(l.strip())
        return o

    def cpu(self) -> float:
        return int(Path(f'/proc/{self.pid}/schedstat').read_text().split()[0]) / 1e6

    def mide(self, sql: str) -> tuple[float, float, list[str]]:
        c, t = self.cpu(), time.time(); r = self.q(sql)
        return self.cpu() - c, (time.time() - t) * 1000, r

    def fin(self) -> None:
        self.p.stdin.close(); self.p.wait()


def nums(x: list[float]) -> str:
    return f'mediana {st.median(x):.0f}, peor {max(x):.0f}'


def main() -> None:
    a = sys.argv[1:]
    for f in [int(x) for x in (a[1] if len(a) > 1 else '1,3').split(',')]:
        e.preparar(a[0], DB)
        try:
            e.psql(f"""select t313.sembrar('{{"prov":{45 * f},"fe":{390 * f},"hist":{990 * f},"notas":{32 * f},"pagos":{850 * f},"dias":55,"montos":3000,"uno_por_factura":true,"raro":0,"lineas":5}}', 0.1); analyze;""", DB)
            print(f'× {f} · ' + e.psql("select (select count(*) from fe_comprobantes) || ' comprobantes, ' || (select count(*) from fe_lineas) || ' renglones, ' || (select count(*) from cash_movements) || ' pagos, ' || (select count(*) from documents) || ' fotos'", DB))
            # 14 pagos con pareja repartidos entre todos los proveedores, el más grande incluido
            ids = e.psql("""select t313.como('owner'); with x as (select x.movimiento, row_number() over (order by n.n desc, m.id) as k, count(*) over () as t from public._fe_pago_exactas('e15-a') x
                join cash_movements m on m.id = x.movimiento join (select supplier_id, count(*) as n from cash_movements group by 1) n using (supplier_id) where x.tipo = 'exacta')
                select movimiento from x where (k - 1) % greatest(1, t / 14) = 0 order by k limit 14""", DB).split()
            for k, fn in CONF.items():
                fria, tibia, reloj = [], [], []
                for i in ids:
                    c = Conexion()
                    for v in range(3):
                        ms, w, r = c.mide(f"begin; select {fn}('{i}') ->> 'resultado'; rollback;"); assert r == ['confirmado'], r
                        (tibia if v else fria).append(ms); reloj.append(w)
                    c.fin()
                print(f'  {k:<8} confirmar un pago (ms cpu): fría {nums(fria)} · tibia {nums(tibia)} · reloj {nums(reloj)}', flush=True)
            for k, fn in CONF.items():
                cs = [Conexion() for _ in ids]
                with ThreadPoolExecutor(14) as ex:
                    t0 = time.time(); r = list(ex.map(lambda z: z[0].mide(f"begin; select {fn}('{z[1]}') ->> 'resultado'; rollback;"), zip(cs, ids))); t0 = time.time() - t0
                print(f"  {k:<8} 14 a la vez, conexiones nuevas (reloj, 2 procesadores): {nums([x[1] for x in r])} ms · {sum('confirmado' not in x[2] for x in r)} cortes · la última a los {t0 * 1000:.0f} ms", flush=True)
                [c.fin() for c in cs]
            # la pantalla, día normal: todo lo viejo ya unido y entran 5 pagos con su factura, de 3 proveedores
            c = Conexion()
            while 'true' in c.q("select public.fe_pago_exactas_unir('e15-a') ->> 'releer';"):
                pass
            c.q("""insert into cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
                select (select id from t313.yo where rol = 'owner'), 'egreso_mercaderia', 777000 + n, 'nuevo', 'pendiente', 'e15-a', now(), (select supplier_id from fe_emisor_proveedor where cedula = t313.ced(n % 3 + 2)) from generate_series(1, 5) n;
                insert into fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, moneda, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente)
                select 'e15-a', t313.clave(700000 + n), 'factura', '4.4', lpad((700000 + n)::text, 20, '0'), now(), t313.ced(n % 3 + 2), 'CRC', 777000 + n, 'z', md5('z') || md5('y'), 'ok', 'p' from generate_series(1, 5) n; analyze;""")
            c.fin()
            print('  proveedores con algo posible: ' + e.psql("select t313.como('owner'); select cardinality(public._fe_exactas_proveedores_posibles('e15-a'))", DB).split()[-1] + ' (prod, 24-dic: 3)')
            for k, fn in UNIR.items():
                c = Conexion(); c.q('begin;'); vs = []
                for _ in range(8):
                    ms, w, r = c.mide(f"select coalesce(j ->> 'releer', 'fin') || ' ' || (j ->> 'unidas') || '+' || (j ->> 'soltadas_ahora') from (select {fn}('e15-a') as j offset 0) x;")
                    vs.append(f'{ms:.0f} ({r[0].split()[1]})')
                    if r[0].startswith('fin'):
                        break
                otra = c.mide(f"select length({fn}('e15-a')::text);")[0]; c.q('rollback;'); c.fin()
                print(f"  {k:<8} abrir la pantalla con 5 por unir, vueltas en ms cpu (unidas+soltadas): {' · '.join(vs)} = {sum(int(v.split()[0]) for v in vs)} · otra vez, sin nada por hacer: {otra:.0f}", flush=True)
        finally:
            e.psql(f'drop database if exists {DB} with (force);', 'postgres')


if __name__ == '__main__':
    main()
