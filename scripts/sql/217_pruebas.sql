-- 217_pruebas · gasto por proveedor (mig 217). Transacción que termina en ROLLBACK: no deja nada.
-- LOCALES FICTICIOS 'prueba-217a' y 'prueba-217b', cédulas con patrón obvio (3101000217NN), «Proveedor de prueba 217-N»,
-- usuarios, sha y montos inventados (cada línea vale 1000). Necesita una base CON la 214 (y la 212) y SIN la 217:
-- staging (ledger 215 al 2-dic) o un Postgres 16 local armado con `HASTA=215 bash scripts/sql/local_armar_base.sh <base>`
-- (+ preludios con --local: R38). Se arma y se corre con scripts/sql/217_pruebas.py. Nunca contra PROD.
-- Corte RELATIVO a hoy (T = hace 20 días, 00:00 CR), moviendo fe_ajustes (como la 209, 211, 212 y 214).
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema217$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null then
    raise exception '217_pruebas: falta la 212';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_cola') is distinct from 'ec799d226f1417c1a105f4235227fb07' then
    raise exception '217_pruebas: inv_cola no es la de la 214 (¿falta la 214 o la 217 ya está aplicada?)';
  end if;
end
$esquema217$;
create temp table _r217 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r217 to public;
grant usage on sequence _r217_n_seq to public;
create temp table _j217 (k text primary key, v jsonb) on commit drop;
grant all on _j217 to public;
create temp table _id217 (k text primary key, id uuid) on commit drop;
grant all on _id217 to public;

create temp table _c217 on commit drop as
select '00000000-0000-4000-8217-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8217-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8217-0000000000a1'::uuid as mgr,      -- manager del local a
       '00000000-0000-4000-8217-0000000000e2'::uuid as cajero,   -- cajero del local a
       '00000000-0000-4000-8217-0000000000a3'::uuid as mgrb,     -- manager del local b
       '00000000-0000-4000-8217-0000000000a4'::uuid as mgr0;     -- manager SIN local
grant select on _c217 to public;
insert into public.locations (id, name, is_active) values ('prueba-217a', 'Local de prueba 217a', false),
  ('prueba-217b', 'Local de prueba 217b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 217"}'::jsonb from _c217 c, unnest(array[c.owner_id, c.contador, c.mgr, c.cajero, c.mgrb, c.mgr0]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c217 c, (values (1, 'owner'), (2, 'contador'), (3, 'manager'), (4, 'cajero'), (5, 'manager'), (6, 'manager')) r(i, rol)
 where p.id = (array[c.owner_id, c.contador, c.mgr, c.cajero, c.mgrb, c.mgr0])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-217a' from _c217;
insert into public.profile_locations (profile_id, location_id) select cajero, 'prueba-217a' from _c217;
insert into public.profile_locations (profile_id, location_id) select mgrb, 'prueba-217b' from _c217;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id217 where _id217.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '021226' || '310100021700' || lpad(n::text, 20, '0') || '1' || '00000217' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000217' || lpad(n::text, 2, '0') $$;
create function pg_temp.fe(k text, n integer, emisor integer, loc text, emision timestamptz, tipo text default 'factura') returns uuid
language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 217-' || emisor, 'CRC', 1, 1000, 0, 1000,
          'prueba-217/' || n || '.xml', md5('217-' || n) || md5('217b-' || n), 'ok', 'prueba-217', emision)
  returning id into i;
  insert into _id217 values (k, i);
  return i;
end $$;
create function pg_temp.lin(k text, num integer, codigo text, cabys text default '2300000000000', unidad text default 'Unid')
returns void language sql as $$
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (pg_temp.id(k), num, cabys, codigo, 'Renglón de prueba 217 ' || codigo, 2, unidad, null, 500, 1000, 1000, 0, 1000)
$$;
create function pg_temp.ver(u uuid, q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate || ' ' || sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function pg_temp.anon(q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  return r;
end $$;
-- guarda el resultado (jsonb) de q corrido como u con la clave k
create function pg_temp.g(k text, u uuid, q text) returns text language plpgsql as $$
declare t text := pg_temp.ver(u, q);
begin
  insert into _j217 values (k, case when t like '{%' or t like '[%' then t::jsonb end) on conflict on constraint _j217_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.js(t text) returns jsonb language sql immutable as $$ select case when t like '{%' then t::jsonb end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j217 where _j217.k = $1 $$;
create function pg_temp.cola(k text, u uuid, loc text) returns text language sql as
$$ select pg_temp.g(k, u, format('select public.inv_cola(%L)::text', loc)) $$;
create function pg_temp.gas(k text, u uuid, loc text) returns text language sql as
$$ select pg_temp.g(k, u, format('select public.fe_gastos_por_cuenta(%L, %L, %L)::text', loc, pg_temp.d(60), pg_temp.d(0))) $$;
-- códigos (ordenados) de una lista de la cola k
create function pg_temp.cods(k text, lista text) returns text language sql as
$$ select coalesce(string_agg(x ->> 'codigo', ',' order by x ->> 'codigo' collate "C"), '')
     from jsonb_array_elements(coalesce(pg_temp.j(k) -> lista, '[]')) x where x ->> 'location_id' like 'prueba-217%' $$;
-- fila (cuenta, origen) de fe_gastos_por_cuenta k → «lineas/monto»
create function pg_temp.fila(k text, cta text, origen text) returns text language sql as
$$ select coalesce((select (x ->> 'lineas') || '/' || ((x ->> 'monto_crc')::numeric)::bigint
                      from jsonb_array_elements(pg_temp.j(k) -> 'cuentas') x
                     where x ->> 'cuenta' is not distinct from cta and x ->> 'origen' = origen), '-') $$;
create function pg_temp.tot(k text) returns text language sql as
$$ select ((pg_temp.j(k) ->> 'total_crc')::numeric)::bigint || '/' || (select sum((x ->> 'lineas')::int) from jsonb_array_elements(pg_temp.j(k) -> 'cuentas') x) $$;
-- foto de las tablas que D5 toca, en los locales de prueba (para «deshacer devuelve el estado exacto»)
create function pg_temp.foto() returns text language sql as $$
  select md5(coalesce((select string_agg(to_jsonb(r)::text, '|' order by r.id) from public.inv_linea_producto r where r.location_id like 'prueba-217%'), '')
          || '#' || coalesce((select string_agg(to_jsonb(r)::text, '|' order by r.id) from public.fe_linea_cuenta r where r.location_id like 'prueba-217%'), '')
          || '#' || coalesce((select string_agg((to_jsonb(r) - 'costo_crc')::text, '|' order by r.id) from public.inv_movimientos r where r.location_id like 'prueba-217%'), '')
          || '#' || coalesce((select string_agg(to_jsonb(r)::text, '|' order by r.id) from public.inv_productos r where r.location_id like 'prueba-217%'), ''))
$$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r217 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (con la 214, ANTES de la 217) ────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t();
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'prueba-217a', n, 'ud', 'general', 'insumos', 'mantenimiento', c.owner_id, 'owner'
  from _c217 c, unnest(array['Producto de prueba 217 uno', 'Producto de prueba 217 dos', 'Producto de prueba 217 tres']) n;
insert into _id217 select 'p1', p.id from public.inv_productos p where p.location_id = 'prueba-217a' and p.nombre = 'Producto de prueba 217 uno';
insert into _id217 select 'p2', p.id from public.inv_productos p where p.location_id = 'prueba-217a' and p.nombre = 'Producto de prueba 217 dos';
insert into _id217 select 'p3', p.id from public.inv_productos p where p.location_id = 'prueba-217a' and p.nombre = 'Producto de prueba 217 tres';
-- emisor 1 («ferretería»), local a: 21 renglones distintos desde el corte, sin regla (la aceptación: 21 salen con un toque)
select pg_temp.fe('f' || n, n, 1, 'prueba-217a', pg_temp.tt(1 + n % 10)) from generate_series(1, 21) n;
select pg_temp.lin('f' || n, 1, 'F' || lpad(n::text, 2, '0')) from generate_series(1, 21) n;
-- … uno antes del corte (histórico), dos con regla a ARTÍCULO (D5), uno con regla a CUENTA, uno de la división 63
select pg_temp.fe('h1', 30, 1, 'prueba-217a', pg_temp.tt(-5));  select pg_temp.lin('h1', 1, 'HIST1');
select pg_temp.fe('r1', 31, 1, 'prueba-217a', pg_temp.tt(2));   select pg_temp.lin('r1', 1, 'PRODREG');  select pg_temp.lin('r1', 2, 'PRODREG2');
                                                                select pg_temp.lin('r1', 3, 'CTAREG');   select pg_temp.lin('r1', 4, 'DIV63', '6331000000000');
-- emisor 1 también en el local b (la decisión es por local)
select pg_temp.fe('b1', 40, 1, 'prueba-217b', pg_temp.tt(3));   select pg_temp.lin('b1', 1, 'BF');
-- emisor 2: proveedor de servicios confirmado con un bien y una NC (servicio + gasto: cada línea en UN lugar)
select pg_temp.fe('s1', 50, 2, 'prueba-217a', pg_temp.tt(4));   select pg_temp.lin('s1', 1, 'SRV', '8410000000000', 'Sp');  select pg_temp.lin('s1', 2, 'BIEN');
select pg_temp.fe('n1', 51, 2, 'prueba-217a', pg_temp.tt(5), 'nota_credito');  select pg_temp.lin('n1', 1, 'NCB');
insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol)
select 'prueba-217a', pg_temp.ced(2), true, 'banco', 'servicios', c.owner_id, 'owner' from _c217 c;
-- emisor 3 (control, sin decisión): uno con regla al artículo 2 (que lo comparte con el emisor 1) y uno sin regla
select pg_temp.fe('o1', 60, 3, 'prueba-217a', pg_temp.tt(6));   select pg_temp.lin('o1', 1, 'OTRO');  select pg_temp.lin('o1', 2, 'OTRO2');
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-217a', pg_temp.ced(e), public._inv_llave(cod, '2300000000000', 'x', 'unid'), cod, '2300000000000', null, 'unid',
       pg_temp.id(p), 1, c.owner_id, 'owner'
  from _c217 c, (values (1, 'PRODREG', 'p1'), (1, 'PRODREG2', 'p2'), (3, 'OTRO', 'p2'),
                       -- artículo 3: una regla del emisor 1 y otra del 3, las dos SIN líneas (sin compras): lo protege la otra regla
                       (1, 'PRODREG3', 'p3'), (3, 'OTRO3', 'p3')) v(e, cod, p);
insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, cuenta_pl, creado_por, creado_rol)
select 'prueba-217a', pg_temp.ced(1), public._inv_llave('CTAREG', '2300000000000', 'x', 'unid'), 'CTAREG', '2300000000000', null, 'unid',
       'limpieza', c.owner_id, 'owner' from _c217 c;
-- movimientos de compra de las tres reglas (el camino de la app) y uno «a confirmar» (D5 lo devuelve tal cual)
select pg_temp.ver(owner_id, 'select public.inv_compras_sincronizar(''prueba-217a'')::text') from _c217;
update public.inv_movimientos m set estado = 'a_confirmar', motivo_estado = 'prueba 217: a confirmar'
 where m.location_id = 'prueba-217a' and m.fe_comprobante_id = pg_temp.id('r1') and m.fe_numero_linea = 2;

-- ── ANTES de la 217 ───────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.cola('pre_a', owner_id, 'prueba-217a') from _c217;
select pg_temp.gas('pre_g', owner_id, 'prueba-217a') from _c217;

-- ── la 217 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@217@@

select pg_temp.cola('a0', owner_id, 'prueba-217a'), pg_temp.cola('b0', owner_id, 'prueba-217b'), pg_temp.gas('g0', owner_id, 'prueba-217a') from _c217;
insert into _j217 values ('foto0', to_jsonb(pg_temp.foto()));

-- 0 · aplicar la 217 no cambia nada
select pg_temp.ok('00a la 217 sola no cambia la cola (salvo la lista nueva, vacía) ni los gastos',
  pg_temp.j('a0') - 'gastos_emisor' = pg_temp.j('pre_a') and pg_temp.j('a0') -> 'gastos_emisor' = '[]'::jsonb
  and pg_temp.j('g0') = pg_temp.j('pre_g'));
select pg_temp.ok('00b punto de partida: 21 renglones F + DIV63 del emisor 1 en la cola; HIST1 en el histórico; sync hizo 3 compras',
  pg_temp.cods('a0', 'grupos') = 'BIEN,DIV63,F01,F02,F03,F04,F05,F06,F07,F08,F09,F10,F11,F12,F13,F14,F15,F16,F17,F18,F19,F20,F21,NCB,OTRO2'
  and pg_temp.cods('a0', 'historico') = 'HIST1'
  and (select count(*) from public.inv_movimientos m where m.location_id = 'prueba-217a' and m.estado <> 'reemplazado') = 3,
  pg_temp.cods('a0', 'grupos'));
select pg_temp.ok('00c gastos de partida: producto 3, regla 1, servicio 1, sin cuenta 26 (24 000)',
  pg_temp.fila('g0', 'mantenimiento', 'producto') = '3/3000' and pg_temp.fila('g0', 'limpieza', 'regla') = '1/1000'
  and pg_temp.fila('g0', 'servicios', 'emisor') = '1/1000' and pg_temp.fila('g0', null, 'sin_cuenta') = '26/24000'
  and pg_temp.tot('g0') = '29000/31', pg_temp.j('g0')::text);

-- 1 · confirmar (owner): los 21 salen con un toque
select pg_temp.g('c1', owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L, %L)::text', 'prueba-217a', pg_temp.ced(1), 'mantenimiento', 'ferretería'))
  from _c217;
select pg_temp.cola('a1', owner_id, 'prueba-217a'), pg_temp.cola('b1', owner_id, 'prueba-217b'), pg_temp.gas('g1', owner_id, 'prueba-217a') from _c217;
select pg_temp.ok('1a confirmar → «confirmado»; alcance: 21 renglones y 21 grupos desde el corte, 22 líneas en total, 3 reglas a artículo (D5)',
  pg_temp.j('c1') ->> 'resultado' = 'confirmado'
  and pg_temp.j('c1') -> 'alcance' @> '{"lineas_desde_corte": 21, "grupos_desde_corte": 21, "lineas": 22, "reglas_producto": 3, "lineas_div63": 1}',
  pg_temp.j('c1')::text);
select pg_temp.ok('1b inv_cola: salen los 21 y el histórico; quedan la división 63 y lo de otros emisores',
  pg_temp.cods('a1', 'grupos') = 'BIEN,DIV63,NCB,OTRO2' and pg_temp.cods('a1', 'historico') = ''
  and jsonb_array_length(pg_temp.j('a0') -> 'grupos') - jsonb_array_length(pg_temp.j('a1') -> 'grupos') = 21, pg_temp.cods('a1', 'grupos'));
select pg_temp.ok('1c la decisión es del local: en el b el emisor sigue pendiente',
  pg_temp.cods('b1', 'grupos') = 'BF' and pg_temp.j('b1') - 'gastos_emisor' = pg_temp.j('b0') - 'gastos_emisor');
select pg_temp.ok('1d inv_cola.gastos_emisor: la decisión con su cuenta y las 3 reglas que D5 tocaría',
  jsonb_array_length(pg_temp.j('a1') -> 'gastos_emisor') = 1
  and pg_temp.j('a1') -> 'gastos_emisor' -> 0 @> jsonb_build_object('proveedor', pg_temp.ced(1), 'cuenta', 'mantenimiento', 'reglas_producto', 3,
                                                                    'decision_id', pg_temp.j('c1') ->> 'id', 'location_id', 'prueba-217a', 'rol', 'owner')
  and pg_temp.j('a1') -> 'gastos_emisor' -> 0 -> 'pase_id' = 'null'::jsonb, (pg_temp.j('a1') -> 'gastos_emisor')::text);
select pg_temp.ok('1e gastos: 22 líneas a mantenimiento como gasto_emisor; producto, regla y servicio iguales; total y líneas IGUALES (sin doble conteo)',
  pg_temp.fila('g1', 'mantenimiento', 'gasto_emisor') = '22/22000' and pg_temp.fila('g1', 'mantenimiento', 'producto') = '3/3000'
  and pg_temp.fila('g1', 'limpieza', 'regla') = '1/1000' and pg_temp.fila('g1', 'servicios', 'emisor') = '1/1000'
  and pg_temp.fila('g1', null, 'sin_cuenta') = '4/2000' and pg_temp.tot('g1') = pg_temp.tot('g0'), pg_temp.j('g1')::text);
select pg_temp.ok('1f confirmar no toca reglas, artículos ni movimientos', pg_temp.foto() = pg_temp.j('foto0') #>> '{}');

-- 2 · contador + proveedor de servicios: cada línea en UN lugar
select pg_temp.g('c2', contador, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(2), 'limpieza'))
  from _c217;
select pg_temp.cola('a2', owner_id, 'prueba-217a'), pg_temp.gas('g2', owner_id, 'prueba-217a') from _c217;
select pg_temp.ok('2a el contador confirma; el servicio sigue en la cuenta del servicio, el bien y la NC van al gasto (la NC resta, no hereda)',
  pg_temp.j('c2') ->> 'resultado' = 'confirmado'
  and pg_temp.fila('g2', 'servicios', 'emisor') = '1/1000' and pg_temp.fila('g2', 'limpieza', 'gasto_emisor') = '2/0'
  and pg_temp.fila('g2', null, 'sin_cuenta') = '2/2000' and pg_temp.fila('g2', null, 'heredada') = '-'
  and pg_temp.tot('g2') = pg_temp.tot('g0'), pg_temp.j('g2')::text);
select pg_temp.ok('2b inv_cola: quedan solo la división 63 y el emisor sin decisión', pg_temp.cods('a2', 'grupos') = 'DIV63,OTRO2', pg_temp.cods('a2', 'grupos'));

-- 3 · repetir, cambiar de cuenta, deshacer
select pg_temp.g('c3', owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(1), 'mantenimiento'))
  from _c217;
select pg_temp.ok('3a la misma cuenta otra vez → «ya_estaba», misma decisión',
  pg_temp.j('c3') ->> 'resultado' = 'ya_estaba' and pg_temp.j('c3') ->> 'id' = pg_temp.j('c1') ->> 'id');
select pg_temp.g('c4', owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(1), 'descartables'))
  from _c217;
select pg_temp.gas('g4', owner_id, 'prueba-217a') from _c217;
select pg_temp.ok('3b otra cuenta → decisión nueva (la anterior queda reemplazada) y los gastos se mueven a la cuenta nueva',
  pg_temp.j('c4') ->> 'resultado' = 'confirmado' and pg_temp.j('c4') ->> 'id' <> pg_temp.j('c1') ->> 'id'
  and (select not vigente and reemplazada_en is not null from public.fe_emisor_gasto where id = (pg_temp.j('c1') ->> 'id')::uuid)
  and pg_temp.fila('g4', 'descartables', 'gasto_emisor') = '22/22000' and pg_temp.fila('g4', 'mantenimiento', 'gasto_emisor') = '-'
  and pg_temp.tot('g4') = pg_temp.tot('g0'));
select pg_temp.ok('3c deshacer sin nota (o corta) → 22023',
  pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_deshacer(%L, %L)::text', pg_temp.j('c4') ->> 'id', 'no')) like 'ERR 22023%') from _c217 c;
select pg_temp.g('d4', owner_id, format('select public.fe_emisor_gasto_deshacer(%L, %L)::text', pg_temp.j('c4') ->> 'id', 'era mercadería')) from _c217;
select pg_temp.g('d2', contador, format('select public.fe_emisor_gasto_deshacer(%L, %L)::text', pg_temp.j('c2') ->> 'id', 'prueba de deshacer')) from _c217;
select pg_temp.cola('a3', owner_id, 'prueba-217a'), pg_temp.gas('g3', owner_id, 'prueba-217a') from _c217;
select pg_temp.ok('3d deshacer (owner y contador) devuelve inv_cola y fe_gastos_por_cuenta EXACTOS y las tablas iguales',
  pg_temp.j('d4') ->> 'resultado' = 'deshecho' and pg_temp.j('d2') ->> 'resultado' = 'deshecho'
  and pg_temp.j('a3') = pg_temp.j('a0') and pg_temp.j('g3') = pg_temp.j('g0') and pg_temp.foto() = pg_temp.j('foto0') #>> '{}');
select pg_temp.ok('3e deshacer otra vez → «ya_estaba»; la decisión deshecha guarda quién, cuándo y por qué',
  pg_temp.js(pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_deshacer(%L, %L)::text', pg_temp.j('c4') ->> 'id', 'otra vez'))) ->> 'resultado' = 'ya_estaba'
  and (select nota_baja = 'era mercadería' and reemplazada_por = c.owner_id from public.fe_emisor_gasto where id = (pg_temp.j('c4') ->> 'id')::uuid))
  from _c217 c;

-- 4 · validaciones
select pg_temp.ok('4a cuenta de costo de ventas (alimentos) → 22023: eso se inventaría',
  pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(1), 'alimentos')) like 'ERR 22023%Elegí una cuenta de gasto%') from _c217 c;
select pg_temp.ok('4b cuenta inexistente, cédula inválida, local inexistente → 22023',
  pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(1), 'no-existe')) like 'ERR 22023%'
  and pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', '12', 'mantenimiento')) like 'ERR 22023%'
  and pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'no-existe-217', pg_temp.ced(1), 'mantenimiento')) like 'ERR 22023%')
  from _c217 c;
select pg_temp.ok('4c emisor sin facturas en ese local → 22023',
  pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217b', pg_temp.ced(3), 'mantenimiento')) like 'ERR 22023%Ese emisor no tiene facturas%') from _c217 c;

-- 5 · permisos (§5.1: owner y contador; el manager lo ve, no lo decide)
select pg_temp.g('c5', owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(1), 'mantenimiento'))
  from _c217;
select pg_temp.ok('5a manager de su local, cajero y anónimo: no confirman, no deshacen, no ven ni aplican D5',
  pg_temp.ver(c.mgr, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(3), 'mantenimiento')) like 'ERR 42501%'
  and pg_temp.ver(c.mgr, format('select public.fe_emisor_gasto_deshacer(%L, %L)::text', pg_temp.j('c5') ->> 'id', 'no soy dueño')) like 'ERR 42501%'
  and pg_temp.ver(c.mgr, format('select public.fe_emisor_gasto_pasar_anterior(%L)::text', pg_temp.j('c5') ->> 'id')) like 'ERR 42501%'
  and pg_temp.ver(c.cajero, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(3), 'mantenimiento')) like 'ERR 42501%'
  and pg_temp.ver(c.cajero, format('select public.fe_emisor_gasto_pase_deshacer(%L, %L)::text', gen_random_uuid(), 'no soy dueño')) like 'ERR 42501%'
  and pg_temp.anon(format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(3), 'mantenimiento')) like 'ERR 42501%'
  and (select vigente from public.fe_emisor_gasto where id = (pg_temp.j('c5') ->> 'id')::uuid)) from _c217 c;
select pg_temp.ok('5b leer la tabla: el manager ve SU local; el de otro local, el manager sin local y el cajero no ven nada',
  pg_temp.ver(c.mgr, 'select count(*) from public.fe_emisor_gasto where location_id like ''prueba-217%''') = (select count(*)::text from public.fe_emisor_gasto where location_id = 'prueba-217a')
  and pg_temp.ver(c.mgrb, 'select count(*) from public.fe_emisor_gasto where location_id like ''prueba-217%''') = '0'
  and pg_temp.ver(c.mgr0, 'select count(*) from public.fe_emisor_gasto where location_id like ''prueba-217%''') = '0'
  and pg_temp.ver(c.cajero, 'select count(*) from public.fe_emisor_gasto where location_id like ''prueba-217%''') = '0'
  and pg_temp.ver(c.mgr, 'select count(*) from public.fe_emisor_gasto_pase') = '0'
  and pg_temp.anon('select count(*) from public.fe_emisor_gasto') like 'ERR 42501%') from _c217 c;
select pg_temp.ok('5c inv_cola del manager de su local trae la decisión; la del b, no',
  pg_temp.ver(c.mgr, 'select jsonb_array_length(public.inv_cola(''prueba-217a'') -> ''gastos_emisor'')::text') = '1'
  and pg_temp.ver(c.mgrb, 'select jsonb_array_length(public.inv_cola(''prueba-217b'') -> ''gastos_emisor'')::text') = '0') from _c217 c;
select pg_temp.ok('5d permisos de las funciones: públicas solo para authenticated; las internas para nadie; security definer con search_path',
  (select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute')
                   and not has_function_privilege('public', f, 'execute'))
     from unnest(array['public.fe_emisor_gasto_confirmar(text,text,text,text)', 'public.fe_emisor_gasto_deshacer(uuid,text)',
                       'public.fe_emisor_gasto_pasar_anterior(uuid,boolean)', 'public.fe_emisor_gasto_pase_deshacer(uuid,text)',
                       'public.inv_cola(text)', 'public.fe_gastos_por_cuenta(text,date,date)']) f)
  and (select bool_and(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'))
         from unnest(array['public._fe_emisor_gasto_pase_revertir(uuid,text)', 'public._fe_emisor_gasto_alcance(text,text)']) f)
  and (select bool_and(p.prosecdef and coalesce(p.proconfig::text, '') like '%search_path=public, pg_temp%') from pg_proc p
        where p.pronamespace = 'public'::regnamespace and (p.proname like '%emisor_gasto%' or p.proname in ('inv_cola', 'fe_gastos_por_cuenta')))
  and not has_table_privilege('authenticated', 'public.fe_emisor_gasto', 'insert')
  and not has_table_privilege('authenticated', 'public.fe_emisor_gasto', 'update')
  and not has_table_privilege('authenticated', 'public.fe_emisor_gasto_pase', 'update'));

-- 6 · D5: pasar también lo anterior (vista, solo owner aplica, deshacer exacto)
select pg_temp.cola('a5', owner_id, 'prueba-217a'), pg_temp.gas('g5', owner_id, 'prueba-217a') from _c217;
select pg_temp.g('v6', contador, format('select public.fe_emisor_gasto_pasar_anterior(%L)::text', pg_temp.j('c5') ->> 'id')) from _c217;
select pg_temp.ok('6a vista (contador): 3 reglas, 2 compras (una a confirmar), 1 artículo queda sin uso (los compartidos no); no cambia nada',
  pg_temp.j('v6') @> '{"resultado": "vista", "reglas": 3, "movimientos": 2, "productos": 1, "productos_nombres": ["Producto de prueba 217 uno"]}'
  and (pg_temp.j('v6') ->> 'costo_crc')::numeric = 1000 and pg_temp.foto() = pg_temp.j('foto0') #>> '{}', pg_temp.j('v6')::text);
select pg_temp.ok('6b el contador NO aplica (solo el dueño, con firma)',
  pg_temp.ver(c.contador, format('select public.fe_emisor_gasto_pasar_anterior(%L, true)::text', pg_temp.j('c5') ->> 'id')) like 'ERR 42501%solo el dueño%') from _c217 c;
select pg_temp.g('p6', owner_id, format('select public.fe_emisor_gasto_pasar_anterior(%L, true)::text', pg_temp.j('c5') ->> 'id')) from _c217;
select pg_temp.cola('a6', owner_id, 'prueba-217a'), pg_temp.gas('g6', owner_id, 'prueba-217a') from _c217;
select pg_temp.ok('6c aplicar (owner): reglas del emisor dadas de baja, sus compras fuera del costo, el artículo sin uso inactivo, el compartido activo',
  pg_temp.j('p6') @> '{"resultado": "pasado", "reglas": 3, "movimientos": 2, "productos": 1}'
  and (select count(*) from public.inv_linea_producto r where r.vigente and r.location_id = 'prueba-217a' and r.proveedor = pg_temp.ced(1)) = 0
  and (select count(*) from public.inv_movimientos m where m.location_id = 'prueba-217a' and m.proveedor = pg_temp.ced(1)
         and m.estado = 'reemplazado' and m.motivo_estado = 'gasto_emisor') = 2
  and (select not activo from public.inv_productos where id = pg_temp.id('p1'))
  and (select activo from public.inv_productos where id = pg_temp.id('p2')) and (select activo from public.inv_productos where id = pg_temp.id('p3'))
  and (select count(*) from public.inv_linea_producto r where r.vigente and r.proveedor = pg_temp.ced(3)) = 2, pg_temp.j('p6')::text);
select pg_temp.ok('6d después del pase: gastos sin doble conteo (producto 3→1, gasto 22→24), la cola no cambia, el pase se ve en la cola',
  pg_temp.fila('g6', 'mantenimiento', 'producto') = '1/1000' and pg_temp.fila('g6', 'mantenimiento', 'gasto_emisor') = '24/24000'
  and pg_temp.tot('g6') = pg_temp.tot('g0') and pg_temp.j('a6') -> 'grupos' = pg_temp.j('a5') -> 'grupos'
  and pg_temp.j('a6') -> 'gastos_emisor' -> 0 ->> 'pase_id' = pg_temp.j('p6') ->> 'pase'
  and (pg_temp.j('a6') -> 'gastos_emisor' -> 0 ->> 'reglas_producto')::int = 0, pg_temp.j('g6')::text);
select pg_temp.ok('6e un segundo pase → 22023; sincronizar después no revive esas compras',
  pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_pasar_anterior(%L, true)::text', pg_temp.j('c5') ->> 'id')) like 'ERR 22023%ya se pasó%'
  and pg_temp.ver(c.owner_id, 'select public.inv_compras_sincronizar(''prueba-217a'')::text') like '{%'
  and (select count(*) from public.inv_movimientos m where m.location_id = 'prueba-217a' and m.proveedor = pg_temp.ced(1)
         and m.estado = 'reemplazado' and m.motivo_estado = 'gasto_emisor') = 2) from _c217 c;
select pg_temp.g('u6', owner_id, format('select public.fe_emisor_gasto_pase_deshacer(%L, %L)::text', pg_temp.j('p6') ->> 'pase', 'prueba de deshacer el pase')) from _c217;
select pg_temp.cola('a7', owner_id, 'prueba-217a'), pg_temp.gas('g7', owner_id, 'prueba-217a') from _c217;
select pg_temp.ok('6f deshacer el pase devuelve EXACTO reglas, compras (la «a confirmar» incluida), artículos, cola y gastos; la decisión sigue',
  pg_temp.j('u6') @> '{"resultado": "deshecho", "reglas": 3, "movimientos": 2, "productos": 1, "quedaron": []}'
  and pg_temp.foto() = pg_temp.j('foto0') #>> '{}' and pg_temp.j('a7') = pg_temp.j('a5') and pg_temp.j('g7') = pg_temp.j('g5')
  and (select vigente from public.fe_emisor_gasto where id = (pg_temp.j('c5') ->> 'id')::uuid), pg_temp.j('u6')::text);
-- deshacer la DECISIÓN con un pase vigente: deshace el pase primero
select pg_temp.g('p8', owner_id, format('select public.fe_emisor_gasto_pasar_anterior(%L, true)::text', pg_temp.j('c5') ->> 'id')) from _c217;
select pg_temp.g('d8', contador, format('select public.fe_emisor_gasto_deshacer(%L, %L)::text', pg_temp.j('c5') ->> 'id', 'vuelve a inventario')) from _c217;
select pg_temp.cola('a8', owner_id, 'prueba-217a'), pg_temp.gas('g8', owner_id, 'prueba-217a') from _c217;
select pg_temp.ok('6g deshacer la decisión con pase vigente: deshace el pase y todo vuelve EXACTO al punto de partida',
  pg_temp.j('p8') ->> 'resultado' = 'pasado' and pg_temp.j('d8') ->> 'resultado' = 'deshecho'
  and pg_temp.j('d8') -> 'pase' @> '{"resultado": "deshecho", "reglas": 3, "movimientos": 2, "productos": 1}'
  and pg_temp.foto() = pg_temp.j('foto0') #>> '{}' and pg_temp.j('a8') = pg_temp.j('a0') and pg_temp.j('g8') = pg_temp.j('g0')
  and not exists (select 1 from public.fe_emisor_gasto_pase where vigente), pg_temp.j('d8')::text);
-- algo del pase cambió después: se deshace el resto y se dice cuál quedó
select pg_temp.g('c9', owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(1), 'mantenimiento')) from _c217;
select pg_temp.g('p9', owner_id, format('select public.fe_emisor_gasto_pasar_anterior(%L, true)::text', pg_temp.j('c9') ->> 'id')) from _c217;
select pg_temp.ver(owner_id, format('select public.inv_linea_resolver(%L, %L, %L, %L, %L, %L, %L, null, null, %L)::text',
                                    'prueba-217a', pg_temp.ced(1), 'PRODREG', '2300000000000', 'x', 'unid', 'cuenta', 'limpieza')) from _c217;
select pg_temp.g('u9', owner_id, format('select public.fe_emisor_gasto_pase_deshacer(%L, %L)::text', pg_temp.j('p9') ->> 'pase', 'deshacer con un cambio en el medio')) from _c217;
select pg_temp.ok('6h si una llave se reasoció en el medio: vuelve el resto, esa regla y su compra quedan, y se dice cuáles',
  pg_temp.j('u9') @> '{"resultado": "deshecho", "reglas": 2, "movimientos": 1}'
  and jsonb_array_length(pg_temp.j('u9') -> 'quedaron') = 2
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.proveedor = pg_temp.ced(1) and r.codigo_comercial = 'PRODREG2')
  and not exists (select 1 from public.inv_linea_producto r where r.vigente and r.proveedor = pg_temp.ced(1) and r.codigo_comercial = 'PRODREG')
  and (select resto is not null and not vigente from public.fe_emisor_gasto_pase where id = (pg_temp.j('p9') ->> 'pase')::uuid), pg_temp.j('u9')::text);
select pg_temp.ok('6i el pase guarda quién y cuándo; deshacerlo otra vez → «ya_estaba»; otro emisor (local a) también se puede pasar',
  (select por = c.owner_id and rol = 'owner' and cardinality(reglas) = 3 from public.fe_emisor_gasto_pase where id = (pg_temp.j('p6') ->> 'pase')::uuid)
  and pg_temp.js(pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_pase_deshacer(%L, %L)::text', pg_temp.j('p9') ->> 'pase', 'otra vez'))) ->> 'resultado' = 'ya_estaba'
  and pg_temp.js(pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_pasar_anterior(%L, true)::text',
        pg_temp.js(pg_temp.ver(c.owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(3), 'mantenimiento'))) ->> 'id'))) ->> 'resultado' = 'pasado'
  ) from _c217 c;

-- 6j–6m · emisor 4 (aparte, para no mover los conteos de arriba): D5 deja la división 63, la vista dice cuentas y meses,
-- y las tres guardas del deshacer (regla reasociada a otro artículo · otra compra que cuenta en la línea · artículo tocado después)
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'prueba-217a', 'Producto de prueba 217 ' || n, 'ud', 'general', 'insumos', 'limpieza', c.owner_id, 'owner'
  from _c217 c, unnest(array['cuatro a', 'cuatro b', 'cuatro c', 'cuatro d']) n;
insert into _id217 select 'p4' || right(p.nombre, 1), p.id from public.inv_productos p
 where p.location_id = 'prueba-217a' and p.nombre like 'Producto de prueba 217 cuatro _';
select pg_temp.fe('q1', 70, 4, 'prueba-217a', pg_temp.tt(-30));  select pg_temp.lin('q1', 1, 'L4A');
select pg_temp.fe('q2', 71, 4, 'prueba-217a', pg_temp.tt(2));    select pg_temp.lin('q2', 1, 'L4B');  select pg_temp.lin('q2', 2, 'L4D', '6331000000000');
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-217a', pg_temp.ced(4), public._inv_llave(cod, cab, 'x', 'unid'), cod, cab, null, 'unid', pg_temp.id(p), 1, c.owner_id, 'owner'
  from _c217 c, (values ('L4A', '2300000000000', 'p4a'), ('L4B', '2300000000000', 'p4b'), ('L4D', '6331000000000', 'p4d')) v(cod, cab, p);
select pg_temp.ver(owner_id, 'select public.inv_compras_sincronizar(''prueba-217a'')::text') from _c217;
select pg_temp.g('c10', owner_id, format('select public.fe_emisor_gasto_confirmar(%L, %L, %L)::text', 'prueba-217a', pg_temp.ced(4), 'mantenimiento')) from _c217;
select pg_temp.g('v10', owner_id, format('select public.fe_emisor_gasto_pasar_anterior(%L)::text', pg_temp.j('c10') ->> 'id')) from _c217;
select pg_temp.ok('6j vista: la regla de la división 63 queda como está; cambian limpieza → mantenimiento en 2 líneas y 2 meses (sin montos nuevos)',
  pg_temp.j('v10') @> '{"resultado": "vista", "reglas": 2, "reglas_div63_quedan": 1, "movimientos": 2, "productos": 2, "lineas_misma_cuenta": 0, "meses": 2}'
  and pg_temp.j('v10') -> 'cuentas' = '[{"de": "limpieza", "a": "mantenimiento", "lineas": 2}]'::jsonb
  and jsonb_array_length(pg_temp.j('v10') -> 'meses_lista') = 2, pg_temp.j('v10')::text);
select pg_temp.g('p10', owner_id, format('select public.fe_emisor_gasto_pasar_anterior(%L, true)::text', pg_temp.j('c10') ->> 'id')) from _c217;
select pg_temp.ok('6k aplicar no da de baja la regla de la división 63 (su línea sigue con artículo, no «sin cuenta»)',
  pg_temp.j('p10') @> '{"resultado": "pasado", "reglas": 2}'
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.proveedor = pg_temp.ced(4) and r.codigo_comercial = 'L4D')
  and (select activo from public.inv_productos where id = pg_temp.id('p4d')), pg_temp.j('p10')::text);
-- en el medio: (A) L4A se reasocia a OTRO artículo · (B) aparece otra compra que cuenta en la línea de L4B · (C) el artículo b se toca después
select pg_temp.ver(owner_id, format('select public.inv_linea_resolver(%L, %L, %L, %L, %L, %L, %L, %L, 1)::text',
                                    'prueba-217a', pg_temp.ced(4), 'L4A', '2300000000000', 'x', 'unid', 'producto', pg_temp.id('p4c'))) from _c217;
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, impuesto_unitario, moneda, tipo_cambio, fecha,
                                    proveedor, proveedor_nombre, origen, origen_linea, idem_key, fe_comprobante_id, fe_numero_linea, regla_id,
                                    factor_usado, cantidad_original, unidad_original, estado, motivo_estado)
select location_id, tipo, producto_id, cantidad, costo_unitario, impuesto_unitario, moneda, tipo_cambio, fecha, proveedor, proveedor_nombre,
       origen, origen_linea, idem_key || ':otra', fe_comprobante_id, fe_numero_linea, null, factor_usado, cantidad_original, unidad_original,
       'vigente', 'prueba 217: otra compra'
  from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('q2') and m.fe_numero_linea = 1 and m.motivo_estado = 'gasto_emisor';
update public.inv_productos set actualizado_en = actualizado_en + interval '1 minute' where id = pg_temp.id('p4b');
select pg_temp.g('u10', owner_id, format('select public.fe_emisor_gasto_pase_deshacer(%L, %L)::text', pg_temp.j('p10') ->> 'pase', 'guardas del deshacer')) from _c217;
select pg_temp.ok('6l guarda de la regla: L4A reasociada a otro artículo no se pisa (queda, y se dice); la nueva sigue',
  pg_temp.j('u10') ->> 'resultado' = 'deshecho'
  and pg_temp.j('u10') -> 'quedaron' @> jsonb_build_array(jsonb_build_object('regla',
        (select r.id from public.inv_linea_producto r where r.proveedor = pg_temp.ced(4) and r.codigo_comercial = 'L4A' and r.producto_id = pg_temp.id('p4a'))))
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.proveedor = pg_temp.ced(4) and r.codigo_comercial = 'L4A' and r.producto_id = pg_temp.id('p4c'))
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.proveedor = pg_temp.ced(4) and r.codigo_comercial = 'L4B'),
  pg_temp.j('u10')::text);
select pg_temp.ok('6m guarda de la compra: con otra compra que cuenta en la línea, la vieja queda «reemplazada» (y se dice); nunca dos a la vez',
  pg_temp.j('u10') ->> 'resultado' = 'deshecho' and (pg_temp.j('u10') ->> 'movimientos')::int = 0
  and (select count(*) from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('q2') and m.fe_numero_linea = 1 and m.estado <> 'reemplazado') = 1
  and pg_temp.j('u10') -> 'quedaron' @> jsonb_build_array(jsonb_build_object('movimiento',
        (select m.id::text from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('q2') and m.fe_numero_linea = 1 and m.motivo_estado = 'gasto_emisor'))),
  pg_temp.j('u10')::text);
select pg_temp.ok('6n guarda del artículo: el que se tocó después del pase queda como está (y se dice); el otro vuelve a activo',
  pg_temp.j('u10') ->> 'resultado' = 'deshecho' and (pg_temp.j('u10') ->> 'productos')::int = 1
  and pg_temp.j('u10') -> 'quedaron' @> jsonb_build_array(jsonb_build_object('producto', pg_temp.id('p4b')::text))
  and (select not activo from public.inv_productos where id = pg_temp.id('p4b'))
  and (select activo from public.inv_productos where id = pg_temp.id('p4a')), pg_temp.j('u10')::text);

-- 90 · vuelta atrás: frena con un pase vigente; sin pase, deja los cuerpos de la 214/212 y conserva las tablas
do $g90$
begin
  begin
    execute @@217_rollback_texto@@;
    insert into _r217 (caso, ok, detalle) values ('90 la vuelta atrás frena con un pase de lo anterior vigente', false, 'corrió igual');
  exception when others then
    insert into _r217 (caso, ok, detalle) values ('90 la vuelta atrás frena con un pase de lo anterior vigente',
                                                  sqlerrm like '217_rollback: hay un pase de lo anterior vigente%', sqlerrm);
  end;
end
$g90$;
update public.fe_emisor_gasto_pase set vigente = false, deshecho_en = now() where vigente;   -- (a mano, solo para seguir probando)
do $g90b$
begin
  execute @@217_rollback_texto@@;
  insert into _r217 (caso, ok, detalle) values ('90b la vuelta atrás deja inv_cola (214) y fe_gastos_por_cuenta (212) y saca las funciones; conserva las tablas',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) = 'ec799d226f1417c1a105f4235227fb07'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_gastos_por_cuenta(text,date,date)'::regprocedure) = 'c12b7b2760ec28b8377233f46e60a0e2'
    and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like '%emisor_gasto%')
    and to_regclass('public.fe_emisor_gasto') is not null and to_regclass('public.fe_emisor_gasto_pase') is not null, null);
exception when others then
  insert into _r217 (caso, ok, detalle) values ('90b la vuelta atrás deja inv_cola (214) y fe_gastos_por_cuenta (212) y saca las funciones; conserva las tablas', false, sqlerrm);
end
$g90b$;
do $g91$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_cola(text)'::regprocedure), 'v_conc jsonb;', 'v_conc jsonb; -- otra versión');
    execute @@217_texto@@;
    insert into _r217 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r217 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo es otra versión',
                                                  sqlerrm like '217: public.inv_cola no es la de la 214/212%', sqlerrm);
  end;
end
$g91$;
do $g92$
begin
  begin
    execute @@217_rollback_texto@@;
    insert into _r217 (caso, ok, detalle) values ('92 la vuelta atrás frena si el cuerpo vivo no es el de la 217', false, 'corrió igual');
  exception when others then
    insert into _r217 (caso, ok, detalle) values ('92 la vuelta atrás frena si el cuerpo vivo no es el de la 217',
                                                  sqlerrm like '217_rollback: public.inv_cola no es la de la 217%', sqlerrm);
  end;
end
$g92$;
do $g93$
begin
  execute @@217_texto@@;
  insert into _r217 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre (reusa las tablas) y deja los cuerpos de la 217',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) = '@@md5_cola@@'
    and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_gastos_por_cuenta(text,date,date)'::regprocedure) = '@@md5_gastos@@'
    and exists (select 1 from public.fe_emisor_gasto where location_id = 'prueba-217a' and vigente), null);
exception when others then
  insert into _r217 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre (reusa las tablas) y deja los cuerpos de la 217', false, sqlerrm);
end
$g93$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 600) end as detalle from _r217 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r217;
rollback;
