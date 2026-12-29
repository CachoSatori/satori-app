#!/usr/bin/env python3
"""332 · Dos sesiones a la vez: un envío del conteo entrando y un cambio de frecuencia; y dos cambios del mismo producto. SOLO Postgres
local descartable (escribe y confirma): PGHOST tiene que ser un directorio. Uso:
  PGHOST=/dir PGPORT=… PGUSER=postgres python3 332_concurrencia.py <base con la 332>
El cambio espera al envío y rige desde la fecha siguiente (nunca sobre un conteo que ya entró); dos cambios quedan en orden."""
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


ow, em, lg, pr, loc = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4()), 'p332x' + uuid.uuid4().hex[:6]
ya(f"""insert into public.locations (id, name) values ('{loc}', 'Local Ficticio {loc}');
set session_replication_role = replica;
insert into auth.users (id) values ('{ow}');
insert into public.profiles (id, full_name, role, is_active) values ('{ow}', 'Ficticio 332', 'owner', true) on conflict (id) do update set role = 'owner', is_active = true;
insert into public.employees (id, full_name, role, is_active, location_id) values ('{em}', 'Ficticio 332', 'cocina', true, '{loc}');
insert into public.inv_lugares (id, location_id, area, nombre, creado_por) values ('{lg}', '{loc}', 'cocina', 'Lugar', '{ow}');
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
values ('{pr}', '{loc}', 'Ficticio {pr[:8]}', 'botella', 'cocina', 'alimentos', 'alimentos', true, '{ow}', 'owner');
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por) values ('{loc}', '{lg}', '{pr}', 1, '{ow}');""")
sesion = f"select set_config('request.jwt.claims', '{{\"sub\": \"{ow}\", \"role\": \"authenticated\"}}', false); set role authenticated;"
fijar = lambda f: f"select public.inv_conteo_frecuencia_fijar('{loc}', array['{pr}']::uuid[], '{f}', 'concurrencia');"
prox = ya(f"select public._inv_frecuencia_desde('{loc}', '{pr}', now())")
mal = 0


def dice(nombre: str, ok: bool, det: str) -> None:
    global mal
    mal += not ok
    print('OK ' if ok else 'MAL', nombre, '·', det)


# 1 · el envío toma el lugar «for update», como _inv_conteo_guardar, y todavía no confirmó cuando llega el cambio
p1 = psql(f"""begin; select 1 from public.inv_lugares where id = '{lg}' for update;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en)
values (gen_random_uuid(), '{loc}', 'cocina', '{lg}', '{prox}', '{em}', '{ow}', 'parcial', now()); select pg_sleep(1.5); commit;""")
time.sleep(0.5)
t = time.time(); p2 = psql(f'{sesion} {fijar("mensual")}'); s2 = p2.stdout.read(); p2.wait(); espera = time.time() - t
p1.stdout.read(); p1.wait()
desde = ya(f"select desde from public.inv_conteo_frecuencia where producto_id = '{pr}'")
dice('el cambio espera al envío y rige desde la fecha siguiente', p1.returncode == 0 and p2.returncode == 0 and espera > 0.5 and desde > prox, f'esperó {espera:.1f} s · envío {prox} · rige {desde}')
# 2 · dos cambios a la vez del mismo producto
p1 = psql(f'{sesion} begin; {fijar("nunca")} select pg_sleep(1.5); commit;')
time.sleep(0.5)
t = time.time(); p2 = psql(f'{sesion} {fijar("semanal")}'); s2 = p2.stdout.read(); p2.wait(); espera = time.time() - t
p1.stdout.read(); p1.wait()
filas = ya(f"select string_agg(n || ' ' || frecuencia, ', ' order by n) from public.inv_conteo_frecuencia where producto_id = '{pr}'")
dice('dos cambios quedan en orden y vale el último', p2.returncode == 0 and espera > 0.5 and filas == '1 mensual, 2 nunca, 3 semanal', f'esperó {espera:.1f} s · {filas}')
print('332-CONCURRENCIA', 'OK' if not mal else f'{mal} MAL')
sys.exit(bool(mal))
