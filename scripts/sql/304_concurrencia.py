#!/usr/bin/env python3
"""304 · Dos sesiones a la vez sobre la marca: sacar la marca y ubicar el producto en la otra área. SOLO Postgres local descartable
(escribe y confirma): PGHOST tiene que ser un directorio. Uso: PGHOST=/dir PGPORT=… PGUSER=postgres python3 304_concurrencia.py <base con la 304>
En los dos órdenes la segunda espera a la primera y nunca queda un producto SIN marca en las dos áreas."""
import os, subprocess, sys, time, uuid

if not os.environ.get('PGHOST', '').startswith('/'):
    raise SystemExit('PGHOST tiene que ser un directorio (Postgres local)')
DB = sys.argv[1]


def psql(sql: str) -> subprocess.Popen:
    p = subprocess.Popen(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, text=True)
    p.stdin.write(sql); p.stdin.close()
    return p


def ya(sql: str) -> str:
    p = psql(sql); s = p.stdout.read(); p.wait()
    if p.returncode:
        raise SystemExit(s)
    return s.strip()


ow, loc = str(uuid.uuid4()), 'p304x' + uuid.uuid4().hex[:6]
ya(f"""insert into public.locations (id, name) values ('{loc}', 'Local Ficticio {loc}');
set session_replication_role = replica;
insert into auth.users (id) values ('{ow}');
insert into public.profiles (id, full_name, role, is_active) values ('{ow}', 'Ficticio 304', 'owner', true) on conflict (id) do update set role = 'owner', is_active = true;""")
sesion = f"select set_config('request.jwt.claims', '{{\"sub\": \"{ow}\", \"role\": \"authenticated\"}}', false); set role authenticated;"
mal = 0
for via in ('fijar', 'ubicar'):
    for primero in ('sacar la marca', 'ubicar en Cocina'):
        ba, ca, pr = (str(uuid.uuid4()) for _ in range(3))
        ya(f"""insert into public.inv_lugares (id, location_id, area, nombre, creado_por) values ('{ba}', '{loc}', 'barra', '{ba[:8]}', '{ow}'), ('{ca}', '{loc}', 'cocina', '{ca[:8]}', '{ow}');
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
values ('{pr}', '{loc}', 'Ficticio {pr[:8]}', 'botella', 'general', 'alimentos', 'alimentos', true, '{ow}', 'owner');
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por) values ('{loc}', '{ba}', '{pr}', 1, '{ow}');
insert into public.inv_producto_compartido (location_id, producto_id, por) values ('{loc}', '{pr}', '{ow}');""")
        des = f"select public.inv_producto_compartir('{loc}', '{pr}', false);"
        ubi = (f"select public.inv_lugar_productos('{ca}', array['{pr}']::uuid[]);" if via == 'fijar'
               else f"select public.inv_ubicar('{loc}', 'cocina', '{pr}', 'aca', null, '{ca}');")
        a, b = (des, ubi) if primero == 'sacar la marca' else (ubi, des)
        p1 = psql(f'{sesion} begin; {a} select pg_sleep(1.5); commit;')
        time.sleep(0.5)
        t = time.time(); p2 = psql(f'{sesion} {b}'); s2 = p2.stdout.read(); p2.wait(); espera = time.time() - t
        s1 = p1.stdout.read(); p1.wait()
        areas, marca = ya(f"""select count(distinct lg.area), (select count(*) from public.inv_producto_compartido where producto_id = '{pr}' and baja_en is null)
          from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id where pl.producto_id = '{pr}' and pl.activo""").split('|')
        ok = p1.returncode == 0 and p2.returncode != 0 and espera > 0.5 and not (areas == '2' and marca == '0')
        mal += not ok
        print('OK ' if ok else 'MAL', f'{via}: primero {primero} · la segunda esperó {espera:.1f} s · áreas {areas} · marca {marca} ·', s2.strip().splitlines()[1 if s2.startswith('{') else 0][:150] if s2.strip() else s1[:200])
print('304-CONCURRENCIA', 'OK' if not mal else f'{mal} MAL')
sys.exit(bool(mal))
