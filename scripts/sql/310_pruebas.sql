-- 310_pruebas · «Qué pedir» (inv_que_pedir, inv_que_pedir_dias). Una transacción descartada: aplica la 310 (salvo con
-- --aplicada), siembra dos locales ficticios, corre los 22 casos a mano de 310_casos.json, los bordes, los permisos por rol,
-- las MUTACIONES (función rota a propósito, en una subtransacción que se deshace), P2 con volumen y el rollback. Termina en
-- un error que descarta todo: «310-OK …» o «310-FALLAN …». Nunca prod. Se arma con scripts/sql/310_pruebas.py.
--
-- Marcadores: «-- @@310@@» · «-- @@310R@@» · @@CASOS@@.
-- Todo ficticio. OW owner · CO contador · MA manager de A · MB manager de B · MZ manager sin local · CA cajero · KO cocina
-- · SA salonero · IN owner inactivo · anon (la tablet «Satori Conteo» entra sin sesión: es anon).
-- Hoy = lunes 2026-12-14. Personas: 100 por día y 200 los sábados (28 días = 3 200; una semana = 800).
-- Compra de lunes y miércoles, 8 en 28 días, cantidad q → uso por persona = 8q ÷ 3 200.
begin;
-- @@310@@
create temp table _r310 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r310 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k310 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k310 where k = p_k $f$;
insert into _k310 (k) values ('OW'), ('CO'), ('MA'), ('MB'), ('MZ'), ('CA'), ('KO'), ('SA'), ('IN');
insert into public.locations (id, name) values ('p310a', 'Local Ficticio 310 A'), ('p310b', 'Local Ficticio 310 B'), ('p310p', 'Local Ficticio 310 P');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 310 ' || k)::jsonb from _k310;
update public.profiles p set role = x.rol::public.user_role, is_active = x.k <> 'IN'
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('MZ', 'manager'), ('CA', 'cajero'),
               ('KO', 'cocina'), ('SA', 'salonero'), ('IN', 'owner')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k310);
insert into public.profile_locations (profile_id, location_id, principal)
select pg_temp.k(k), l, true from (values ('MA', 'p310a'), ('MB', 'p310b'), ('CA', 'p310a'), ('KO', 'p310a'), ('SA', 'p310a')) v(k, l);

-- ── siembra ────────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.prov(p_k text, p_ced text, p_cat text) returns void language sql as $f$
  insert into _k310 (k) values (p_k) on conflict do nothing;
  insert into public.suppliers (id, name, category, cedula, is_active) values (pg_temp.k(p_k), 'Proveedor de prueba ' || p_k, p_cat, p_ced, true) $f$;
create function pg_temp.prod(p_k text, p_unidad text, p_cat text default 'alimentos', p_local text default 'p310a') returns void language sql as $f$
  insert into _k310 (k) values (p_k) on conflict do nothing;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
  values (pg_temp.k(p_k), p_local, 'Producto ' || p_k, p_unidad, 'cocina', p_cat, 'alimentos', true, pg_temp.k('OW'), 'owner',
          case p_unidad when 'g' then 'g' end, case p_unidad when 'g' then 1 end, case p_unidad when 'g' then 'medida' end) $f$;
create function pg_temp.mov(p_prod text, p_ced text, p_fecha date, p_cant numeric, p_factor numeric, p_uni text, p_tipo text default 'compra',
                            p_estado text default 'vigente') returns void language sql as $f$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen,
                                      origen_linea, idem_key, factor_usado, cantidad_original, unidad_original, estado)
  select p.location_id, p_tipo, p.id, p_cant, 1, 'CRC', 1, p_fecha, p_ced, 'foto', 'p310-' || gen_random_uuid(), 'p310-' || gen_random_uuid(),
         p_factor, p_cant / p_factor, p_uni, p_estado from public.inv_productos p where p.id = pg_temp.k(p_prod) $f$;
-- lunes y miércoles de las últimas 12 semanas completas
create function pg_temp.seguido(p_prod text, p_ced text, p_cant numeric, p_factor numeric, p_uni text) returns void language sql as $f$
  select pg_temp.mov(p_prod, p_ced, date '2026-12-14' - 7 * s + d, p_cant, p_factor, p_uni) from generate_series(1, 12) s, unnest(array[0, 2]) d $f$;

insert into public.pos_ndf_tickets (local, numero_factura, estado, fecha_registra, canal, registrado_por, con_servicio, pax_alerta, pax)
select 'p310a', 'p310-' || g, 'C', (d + time '22:30') at time zone 'America/Costa_Rica', 'salon', 'salonero', true, 'ok',
       case when extract(isodow from d) = 6 then 200 else 100 end
  from (select g, date '2026-12-14' - g as d from generate_series(1, 120) g) x;
-- no cuentan: anuladas, de otro local y de hoy
insert into public.pos_ndf_tickets (local, numero_factura, estado, fecha_registra, canal, registrado_por, con_servicio, pax_alerta, pax) values
  ('p310a', 'p310-x', 'X', timestamptz '2026-12-10 20:00-06', 'salon', 'salonero', true, 'ok', 900),
  ('p310b', 'p310-b', 'C', timestamptz '2026-12-10 20:00-06', 'salon', 'salonero', true, 'ok', 900),
  ('p310a', 'p310-h', 'C', timestamptz '2026-12-14 00:30-06', 'salon', 'salonero', true, 'ok', 900);

select pg_temp.prov('PF', '9310000001', 'Pescados y Mariscos'), pg_temp.prov('PV', '9310000002', 'Verduras y Frutas'),
       pg_temp.prov('PA', '9310000003', 'Abarrotes'), pg_temp.prov('P0', '9310000004', 'Otros'), pg_temp.prov('PB', '9310000005', 'Otros'),
       pg_temp.prov('P1', '9310000006', 'Pescados y Mariscos'), pg_temp.prov('P3', '9310000007', 'Pescados y Mariscos'), pg_temp.prov('P7', '9310000008', 'Pescados y Mariscos'),
       pg_temp.prov('P8', '9310000009', 'Pescados y Mariscos'), pg_temp.prov('P9', '9310000010', 'Abarrotes');
select pg_temp.prod(k, 'g') from unnest(array['A', 'B', 'V', 'K', 'G', 'Z', 'S', 'N', 'E', 'R', 'M', 'D', 'O', 'H', 'I', 'J', 'Q', 'T']) k;
select pg_temp.prod('U', 'ud'), pg_temp.prod('C', 'ud'), pg_temp.prod('W', 'botella', 'vinos'), pg_temp.prod('QB', 'g', 'alimentos', 'p310b');
select pg_temp.seguido('A', '9310000001', 40000, 1000, 'kg'),      -- 100 g por persona
       pg_temp.seguido('B', '9310000001', 4000, 1000, 'Kg'),       -- 10 g
       pg_temp.seguido('V', '9310000002', 40000, 1000, 'kg'), pg_temp.seguido('U', '9310000002', 8, 1, 'unid'),   -- 0,02
       pg_temp.seguido('G', '9310000002', 4000, 5000, 'cj'), pg_temp.seguido('K', '9310000003', 4000, 2000, 'un'),
       pg_temp.seguido('C', '9310000003', 8, 12, 'cj'), pg_temp.seguido('W', '9310000001', 6, 1, 'unid'),
       pg_temp.seguido('QB', '9310000005', 4000, 1000, 'kg'),
       pg_temp.seguido('H', '9310000006', 40000, 1000, 'kg'), pg_temp.seguido('I', '9310000007', 40000, 1000, 'kg'), pg_temp.seguido('J', '9310000008', 40000, 1000, 'kg'),
       pg_temp.seguido('T', '9310000009', 40000, 1000, 'kg'), pg_temp.seguido('Q', '9310000010', 4000, 2000, 'un');   -- 100 g
-- Z varía mucho: 8 compras en 28 días, semanas de 8 y 0,8 kg · S: parejo (variación 0) pero 7 días de compra en 28 · N: 2 en 90
select pg_temp.mov('Z', '9310000001', date '2026-12-14' - 7 * s + d, case when s % 2 = 0 then 4000 else 400 end, 1000, 'kg') from generate_series(1, 9) s, unnest(array[0, 2]) d;
select pg_temp.mov('S', '9310000001', date '2026-12-14' - 7 * s + d, case when s = 1 then 4000 else 2000 end, 1000, 'kg') from generate_series(1, 12) s, unnest(array[0, 2]) d where s > 1 or d = 0;
select pg_temp.mov('N', '9310000001', date '2026-12-14' - 20 * s, 2000, 1000, 'kg') from generate_series(1, 2) s;
-- E: como B, con nota de crédito, compra de HOY, una «a confirmar» y una de hace 2 días: uso = (8·4000 + 4000 − 2000) ÷ 3200
select pg_temp.seguido('E', '9310000001', 4000, 1000, 'kg');
select pg_temp.mov('E', '9310000001', date '2026-12-12', 4000, 1000, 'kg'), pg_temp.mov('E', '9310000001', date '2026-12-10', -2000, 1000, 'kg', 'nc'),
       pg_temp.mov('E', '9310000001', date '2026-12-14', 9000, 1000, 'kg'), pg_temp.mov('E', '9310000001', date '2026-12-11', 50000, 1000, 'kg', 'compra', 'a_confirmar');
-- R: semanas de 6, 8, 10 kg (variación chica): rango. Promedio de 28 días = 32 kg → 10 g
select pg_temp.mov('R', '9310000003', date '2026-12-14' - 7 * s + d, (array[3000, 5000, 4000, 4000])[1 + s % 4], 1000, 'kg') from generate_series(1, 12) s, unnest(array[0, 2]) d;
-- M: también a PV, pero el de siempre es PF (más días) · D: igual cantidad de días en los dos: el más reciente (PV)
select pg_temp.seguido('M', '9310000001', 4000, 1000, 'kg'), pg_temp.mov('M', '9310000002', date '2026-12-11', 1000, 1000, 'kg'),
       pg_temp.mov('D', '9310000001', date '2026-12-01', 1000, 1000, 'kg'), pg_temp.mov('D', '9310000002', date '2026-12-02', 1000, 1000, 'kg');
-- O: 28 días comprando 12 lunes; proveedor sin activar (propuesta)
select pg_temp.mov('O', '9310000004', date '2026-12-14' - 7 * s, 1000, 1000, 'kg') from generate_series(1, 6) s;
select pg_temp.mov('O', '9310000004', date '2026-12-15' - 7 * s, 1000, 1000, 'kg') from generate_series(1, 5) s;

-- ── ayudantes ──────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.como(p_k text, p_sql text) returns jsonb language plpgsql as $f$   -- 'anon' = sin sesión
declare r jsonb; v uuid := pg_temp.k(p_k);
begin
  if p_k = 'anon' then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true); set local role authenticated;
  end if;
  execute 'select to_jsonb(' || p_sql || ')' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p ->> 'error', 5) $f$;
create function pg_temp.dias(p_k text, p_prov text, p_dias text, p_demora text, p_local text default 'p310a') returns jsonb language sql as $f$
  select pg_temp.como(p_k, format('public.inv_que_pedir_dias(%L, %L, %s, %s)', p_local, pg_temp.k(p_prov), p_dias, p_demora)) $f$;
create function pg_temp.lista(p_k text, p_local text default 'p310a') returns jsonb language sql as $f$
  select pg_temp.como(p_k, format('public.inv_que_pedir(%L, null, null, %L)', p_local, date '2026-12-14')) $f$;
create function pg_temp.ped(p_k text, p_prov text, p_hay jsonb default '{}', p_fecha date default '2026-12-14', p_local text default 'p310a') returns jsonb language sql as $f$
  select pg_temp.como(p_k, format('public.inv_que_pedir(%L, %L, %L, %L)', p_local, pg_temp.k(p_prov), p_hay, p_fecha)) $f$;
create function pg_temp.hay(p_prod text, p_n numeric) returns jsonb language sql as $f$
  select case when p_n is null then '{}'::jsonb else jsonb_build_object(pg_temp.k(p_prod), p_n) end $f$;
create function pg_temp.fila(p jsonb, p_prod text) returns jsonb language sql as $f$
  select e from jsonb_array_elements(p -> 'productos') e where e ->> 'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.uno(p_prov text, p_prod text, p_n numeric, p_fecha date default '2026-12-14') returns jsonb language sql as $f$
  select pg_temp.fila(pg_temp.ped('OW', p_prov, pg_temp.hay(p_prod, p_n), p_fecha), p_prod) $f$;
create function pg_temp.enlista(p jsonb, p_prov text) returns jsonb language sql as $f$
  select e from jsonb_array_elements(p -> 'proveedores') e where e ->> 'supplier_id' = pg_temp.k(p_prov)::text $f$;

-- ── días de pedido: quién los carga y qué queda ────────────────────────────────────────────────────────────────────
insert into public.proveedor_compras_config (supplier_id, location_id, ventana_antes, emite_fe) values (pg_temp.k('PF'), 'p310a', 4, true);
select pg_temp.r('D01 sin días no está activado y pedirlo da 22023', pg_temp.enlista(pg_temp.lista('OW'), 'PF') ->> 'activado' = 'false'
  and pg_temp.err(pg_temp.ped('OW', 'PF')) = '22023', pg_temp.ped('OW', 'PF')::text);
select pg_temp.r('D02 el manager carga en su local', pg_temp.dias('MA', 'PF', 'array[6,1,2,3,4,5,1]', '0') -> 'dias' = '[1,2,3,4,5,6]');
select pg_temp.r('D03 contador y owner, también', pg_temp.dias('CO', 'PV', 'array[4,1]', '1') -> 'dias' = '[1,4]' and pg_temp.dias('OW', 'PA', 'array[1]', '1') -> 'dias' = '[1]');
select pg_temp.dias('OW', 'P1', 'array[1,2,3,4,5,6]', '1'), pg_temp.dias('OW', 'P3', 'array[1,2,3,4,5,6]', '3'), pg_temp.dias('OW', 'P7', 'array[1]', '1'), pg_temp.dias('OW', 'P8', 'array[1]', '0'), pg_temp.dias('OW', 'P9', 'array[1]', '10');   -- casos 14 a 22
select pg_temp.r('D04 solo cambia días y demora; queda quién', exists (select 1 from public.proveedor_compras_config c where c.supplier_id = pg_temp.k('PF')
  and c.location_id = 'p310a' and c.ventana_antes = 4 and c.emite_fe and c.demora_dias = 0 and c.actualizado_por = pg_temp.k('MA')));
select pg_temp.r('D05 nadie más: otro manager, sin local, cajero, cocina, salonero, inactivo y anon → 42501',
  (select bool_and(pg_temp.err(pg_temp.dias(q, 'PF', 'array[2]', '0')) = '42501') from unnest(array['MB', 'MZ', 'CA', 'KO', 'SA', 'IN', 'anon']) q));
select pg_temp.r('D06 día 8, día 0, sin demora, demora 61 y proveedor ajeno → 22023', (select bool_and(pg_temp.err(x) = '22023') from unnest(array[
  pg_temp.dias('OW', 'PF', 'array[8]', '0'), pg_temp.dias('OW', 'PF', 'array[0]', '0'), pg_temp.dias('OW', 'PF', 'array[1]', 'null'),
  pg_temp.dias('OW', 'PF', 'array[1]', '61'), pg_temp.dias('OW', 'ZZ', 'array[1]', '0')]) x));
select pg_temp.r('D07 local nulo o inventado → no', pg_temp.err(pg_temp.dias('OW', 'PF', 'array[1]', '0', null)) = '22023'
  and pg_temp.err(pg_temp.dias('OW', 'PF', 'array[1]', '0', 'p310-no')) = '22023' and pg_temp.err(pg_temp.dias('MA', 'PF', 'array[1]', '0', null)) = '42501');
select pg_temp.r('D08 vacío desactiva y no crea filas', pg_temp.dias('OW', 'P0', 'null', 'null') -> 'dias' = 'null'
  and not exists (select 1 from public.proveedor_compras_config where supplier_id = pg_temp.k('P0')));

-- ── la lista ───────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('L01 activados y propuestos; sin cédula ni contacto', pg_temp.enlista(pg_temp.lista('MA'), 'PF') ->> 'activado' = 'true'
  and pg_temp.enlista(pg_temp.lista('MA'), 'P0') ->> 'activado' = 'false' and position('931000000' in pg_temp.lista('MA')::text) = 0);
select pg_temp.r('L02 propone lo de 6 semanas de 13 (lunes 6 sí, martes 5 no)', pg_temp.enlista(pg_temp.lista('OW'), 'P0') -> 'propuesta' = '[1]'
  and pg_temp.enlista(pg_temp.lista('OW'), 'P0') -> 'por_dia' = '[{"dia": 1, "semanas": 6}, {"dia": 2, "semanas": 5}]', pg_temp.enlista(pg_temp.lista('OW'), 'P0')::text);
select pg_temp.r('L03 otro local no se mezcla', pg_temp.enlista(pg_temp.lista('OW'), 'PB') is null and pg_temp.enlista(pg_temp.lista('MB', 'p310b'), 'PB') is not null
  and pg_temp.enlista(pg_temp.lista('MB', 'p310b'), 'PF') is null);
select pg_temp.r('L04 próximo pedido y llegada', pg_temp.enlista(pg_temp.lista('OW'), 'PV') @> '{"pide": "2026-12-14", "llega": "2026-12-15", "dias": [1, 4], "demora": 1}');

-- ── los 22 casos a mano (310_casos.json) ───────────────────────────────────────────────────────────────────────────
create function pg_temp.casos() returns table (caso text, ok boolean, detalle text) language sql as $f$
  select 'C ' || (c ->> 'caso'),
         f -> 'pedir' = c -> 'pedir' and f ->> 'palabra' = c ->> 'palabra' and f ->> 'aviso' is not distinct from c ->> 'aviso'
         and f ->> 'motivo' is not distinct from c ->> 'motivo' and (f ->> 'factor')::numeric = (c ->> 'factor')::numeric and f -> 'suelto' = c -> 'suelto'
         and f ->> 'unidad' = c ->> 'unidad', f::text
    from jsonb_array_elements(@@CASOS@@::jsonb) c cross join lateral (select pg_temp.uno(c ->> 'proveedor', c ->> 'producto', (c ->> 'hay')::numeric) as f offset 0) x $f$;
select pg_temp.r(caso, ok, detalle) from pg_temp.casos();
select pg_temp.r('C son 22', (select count(*) from _r310 where caso like 'C %') = 22);

-- ── bordes ─────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('B01 el porqué de A: 320 kg ÷ 3 200 = 100 g; cubre 10 kg, colchón 10, tope 20, sugerido 15',
  pg_temp.uno('PF', 'A', 5000) -> 'cuenta' @> '{"uso": 100, "comprado_28": 320000, "personas_28": 3200, "dias_compra_28": 8, "cubre": 10000, "colchon_dias": 1, "colchon": 10000, "vida_util_dias": 2, "tope": 20000, "antes_de_llegar": 0, "hay": 5000, "sirve": 5000, "queda": 5000, "sugerido": 15000}',
  pg_temp.uno('PF', 'A', 5000)::text);
select pg_temp.r('B02 el sábado se esperan 200 (mediana del mismo día)', pg_temp.ped('OW', 'PA') -> 'personas' @> '[{"fecha": "2026-12-19", "personas": 200}, {"fecha": "2026-12-18", "personas": 100}]'
  and (pg_temp.ped('OW', 'PA') ->> 'dias_cubre')::int = 8);
select pg_temp.r('B03 E: la NC resta; lo de hoy y lo «a confirmar» no entran al uso (34 000 ÷ 3 200)', (pg_temp.uno('PF', 'E', 0) -> 'cuenta' ->> 'uso')::numeric = 10.625, pg_temp.uno('PF', 'E', 0)::text);
select pg_temp.r('B04 E: facturado hace poco, hoy y hace 2 días; la última es la de hoy', pg_temp.uno('PF', 'E', null) -> 'recientes' = '[{"fecha": "2026-12-14", "cantidad": 9000}, {"fecha": "2026-12-12", "cantidad": 4000}]'
  and pg_temp.uno('PF', 'E', null) -> 'ultima' = '{"fecha": "2026-12-14", "cantidad": 9000}', pg_temp.uno('PF', 'E', null)::text);
select pg_temp.r('B05 R: rango alrededor del número y nunca del lado equivocado', (pg_temp.uno('PA', 'R', 0) -> 'rango' ->> 0)::numeric < (pg_temp.uno('PA', 'R', 0) ->> 'pedir')::numeric
  and (pg_temp.uno('PA', 'R', 0) -> 'rango' ->> 1)::numeric > (pg_temp.uno('PA', 'R', 0) ->> 'pedir')::numeric, pg_temp.uno('PA', 'R', 0)::text);
select pg_temp.r('B06 V con demora 0, 1 y 4 (más que los 3 días que dura): con 0 cuenta desde hoy, y siempre hay número (4: llega el viernes, con el sábado de 200)',
  pg_temp.dias('OW', 'PV', 'array[1,4]', '0') is not null and pg_temp.uno('PV', 'V', 2000) @> '{"pedir": 28, "cuenta": {"tope": 30000, "antes_de_llegar": 0}}'
  and pg_temp.dias('OW', 'PV', 'array[1,4]', '4') is not null and pg_temp.uno('PV', 'V', 2000) @> '{"pedir": 40, "cuenta": {"tope": 40000, "antes_de_llegar": 40000}}'
  and pg_temp.dias('OW', 'PV', 'array[1,4]', '1') is not null and pg_temp.uno('PV', 'V', 2000) @> '{"pedir": 30, "cuenta": {"tope": 30000, "antes_de_llegar": 10000}}', pg_temp.uno('PV', 'V', 2000)::text);
select pg_temp.r('B06b hoy no se pide: el martes 8 el próximo es el lunes 14 y llega el 15; lo que dura cuenta desde ahí', pg_temp.uno('P7', 'J', 0, '2026-12-08') @> '{"pedir": 20, "cuenta": {"tope": 20000, "antes_de_llegar": 80000}}'
  and pg_temp.ped('OW', 'P7', '{}', '2026-12-08') @> '{"pide": "2026-12-14", "llega": "2026-12-15"}', pg_temp.uno('P7', 'J', 0, '2026-12-08')::text);
select pg_temp.r('B13 no alcanza hasta que llegue: hasta qué día y cuánto falta (verdura 2 de 10 · abarrotes 0 de 11 · hay 15, alcanza hasta el lunes · alcanza justo: nada)',
  pg_temp.uno('PV', 'V', 2000) -> 'antes' = '{"hasta": null, "falta": 8000}' and pg_temp.uno('P9', 'Q', 0) -> 'antes' = '{"hasta": null, "falta": 11000}'
  and pg_temp.uno('P9', 'Q', 1500) -> 'antes' = '{"hasta": "2026-12-14", "falta": 9500}' and pg_temp.uno('P1', 'H', 10000) -> 'antes' = 'null'
  and pg_temp.uno('PF', 'A', 0) -> 'antes' = 'null', pg_temp.uno('P9', 'Q', 1500)::text);
select pg_temp.r('B14 lo que hay sirve como mucho 2 días desde hoy: 35 kg y 3 días antes de que llegue → sirve 20, hasta el martes, faltan 10',
  pg_temp.uno('P3', 'I', 35000) @> '{"antes": {"hasta": "2026-12-15", "falta": 10000}, "cuenta": {"sirve": 20000, "queda": 0}}', pg_temp.uno('P3', 'I', 35000)::text);
select pg_temp.r('B15 no llega al pedido siguiente, también con pedido 0: hasta qué día y cuánto falta',
  pg_temp.uno('P8', 'T', 40000) @> '{"pedir": 0, "antes": null, "despues": {"hasta": "2026-12-15", "falta": 60000}}'
  and pg_temp.uno('P7', 'J', 40000) @> '{"pedir": 10, "antes": null, "despues": {"hasta": "2026-12-16", "falta": 60000}}'
  and pg_temp.uno('PV', 'U', 3.5) -> 'despues' = '{"hasta": "2026-12-16", "falta": 0.5}' and pg_temp.uno('PF', 'A', 25000) @> '{"pedir": 0, "despues": null}', pg_temp.uno('P8', 'T', 40000)::text);
select pg_temp.r('B07 vinos afuera y contados', pg_temp.fila(pg_temp.ped('OW', 'PF'), 'W') is null and pg_temp.ped('OW', 'PF') ->> 'vinos_afuera' = '1');
select pg_temp.r('B08 proveedor de siempre: M sale en PF y PV lo nombra; empate D → el más reciente', pg_temp.fila(pg_temp.ped('OW', 'PV'), 'M') is null
  and pg_temp.ped('OW', 'PV') -> 'de_otro' = '["Producto M"]' and pg_temp.fila(pg_temp.ped('OW', 'PF'), 'M') is not null
  and pg_temp.fila(pg_temp.ped('OW', 'PV'), 'D') is not null and pg_temp.fila(pg_temp.ped('OW', 'PF'), 'D') is null);
select pg_temp.r('B09 PoS atrasado 4 días: nadie tiene número y dice por qué', pg_temp.ped('OW', 'PF', pg_temp.hay('A', 0), '2026-12-14') ->> 'ventas_al_dia' = 'true');
savepoint pos310;
delete from public.pos_ndf_tickets where local = 'p310a' and fecha_registra >= timestamptz '2026-12-12 00:00-06';
create temp table _pos310 on commit drop as select pg_temp.ped('OW', 'PF', pg_temp.hay('A', 0)) as j;
do $$ declare j jsonb := (select j from _pos310); begin
  if not (j ->> 'ventas_al_dia' = 'true' and pg_temp.fila(j, 'A') ->> 'palabra' = 'aproximado') then raise exception '310-FALLAN: B09a % ', j; end if; end $$;
delete from public.pos_ndf_tickets where local = 'p310a' and fecha_registra >= timestamptz '2026-12-11 00:00-06';
do $$ declare j jsonb := pg_temp.ped('OW', 'PF', pg_temp.hay('A', 0)); begin
  if not (j ->> 'ventas_al_dia' = 'false' and pg_temp.fila(j, 'A') @> '{"palabra": "a_ojo", "motivo": "faltan_ventas", "pedir": null, "cuenta": null}') then
    raise exception '310-FALLAN: B09b %', j; end if; end $$;
rollback to savepoint pos310;
select pg_temp.r('B10 regla dura en TODOS los productos: sin «aproximado» o sin Hay no hay pedir, rango ni cuenta; con número, fuente, ≥ 0 y dentro del tope',
  (select bool_and(case when e ->> 'palabra' <> 'aproximado' or h.sin then e -> 'pedir' = 'null' and e -> 'rango' = 'null' and e -> 'cuenta' = 'null'
                        else e ->> 'fuente' = 'compras' and coalesce((e ->> 'pedir')::numeric, 0) >= 0
                             and (e -> 'pedir' = 'null' or (e ->> 'pedir')::numeric between (e -> 'rango' ->> 0)::numeric and (e -> 'rango' ->> 1)::numeric)
                             and (e -> 'cuenta' -> 'tope' = 'null' or coalesce((e ->> 'pedir')::numeric, 0) * (e ->> 'factor')::numeric <= (e -> 'cuenta' ->> 'tope')::numeric + 0.001) end)
     from unnest(array['PF', 'PV', 'PA', 'P1', 'P3', 'P7', 'P8', 'P9']) q cross join (values (0, false), (700, false), (3333, false), (12345, false), (40000, false), (null, true)) h(n, sin)
     cross join lateral jsonb_array_elements(pg_temp.ped('OW', q, case when h.sin then '{}' else (select jsonb_object_agg(id, h.n) from _k310) end) -> 'productos') e));
select pg_temp.r('B11 «Hay» negativo, texto o no-objeto → 22023; fecha futura → 22023', pg_temp.err(pg_temp.ped('OW', 'PF', pg_temp.hay('A', -1))) = '22023'
  and pg_temp.err(pg_temp.ped('OW', 'PF', jsonb_build_object(pg_temp.k('A'), 'x'))) = '22023' and pg_temp.err(pg_temp.ped('OW', 'PF', '[1]')) = '22023'
  and pg_temp.err(pg_temp.ped('OW', 'PF', '{}', current_date + 5)) = '22023');
select pg_temp.r('B12 de noche en CR el día es el de CR (las 22:30 cuentan ese día)', (pg_temp.ped('OW', 'PF', pg_temp.hay('A', 0)) -> 'productos' -> 0) is not null
  and (pg_temp.uno('PF', 'A', 0) -> 'cuenta' ->> 'personas_28')::int = 3200);

-- ── permisos ───────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('P01 owner, contador y manager de su local leen lo mismo', pg_temp.ped('CO', 'PF', pg_temp.hay('A', 0)) = pg_temp.ped('OW', 'PF', pg_temp.hay('A', 0))
  and pg_temp.ped('MA', 'PF', pg_temp.hay('A', 0)) = pg_temp.ped('OW', 'PF', pg_temp.hay('A', 0)) and pg_temp.lista('MA') = pg_temp.lista('OW'));
select pg_temp.r('P02 nadie más, ni la lista ni el pedido → 42501', (select bool_and(pg_temp.err(pg_temp.lista(q)) = '42501' and pg_temp.err(pg_temp.ped(q, 'PF')) = '42501')
  from unnest(array['MB', 'MZ', 'CA', 'KO', 'SA', 'IN', 'anon']) q));
select pg_temp.r('P03 sin local no hay datos', pg_temp.err(pg_temp.lista('OW', null)) = '22023' and pg_temp.err(pg_temp.lista('OW', 'p310-no')) = '22023' and pg_temp.err(pg_temp.lista('MA', null)) = '42501');
select pg_temp.r('P04 definer, search_path fijo, sin anon ni public; la de leer es stable y no escribe', (select bool_and(p.prosecdef and p.proconfig = '{"search_path=public, pg_temp"}'
    and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute')
    and p.proacl::text !~ '[{,]=' and p.prosrc !~* '(cash_movements|pg_net|net\.http|insert\s+into\s+public\.inv_|update\s+public\.inv_)')
    and count(*) = 2 and bool_or(p.proname = 'inv_que_pedir' and p.provolatile = 's' and p.prosrc !~* '\m(insert|update|delete)\M')
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'inv\_que\_pedir%'));
select pg_temp.r('P05 sin costos, montos, cédulas ni contactos en la respuesta', pg_temp.ped('MA', 'PF', pg_temp.hay('A', 0))::text !~* '(costo|crc|cedula|whatsapp|iban|931000000|"email)');

-- ── mutaciones ─────────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _m310 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    select pg_get_functiondef(p.oid) into v_def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_fn;
    if (length(v_def) - length(replace(v_def, p_de, ''))) / length(p_de) <> 1 then raise exception 'ancla no encontrada o repetida'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m310 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 80) || ')' end,
                              case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
create function pg_temp.c(p_n int) returns boolean language sql as $f$ select ok from pg_temp.casos() where caso like 'C ' || p_n || ' %' $f$;
select pg_temp.mutar('M01 «A ojo» y «Sin datos» con número', 'inv_que_pedir', $$where b.palabra = 'aproximado' and b.hay$$, $$where b.hay$$, 'pg_temp.c(9) and pg_temp.c(10) and pg_temp.c(11)');
select pg_temp.mutar('M02 número sin «Hay»', 'inv_que_pedir', $$'aproximado' and b.hay is not null$$, $$'aproximado'$$, 'pg_temp.c(12)');
select pg_temp.mutar('M03 sugerido negativo', 'inv_que_pedir', $$greatest(least(c.hace_falta, c.tope) - c.queda, 0) as sugerido$$, $$least(c.hace_falta, c.tope) - c.hay as sugerido$$, 'pg_temp.c(2)');
select pg_temp.mutar('M04 sin tope de vida útil', 'inv_que_pedir', $$greatest(least(c.hace_falta, c.tope) - c.queda, 0) as sugerido$$, $$greatest(c.hace_falta - c.queda, 0) as sugerido$$, 'pg_temp.c(4)');
select pg_temp.mutar('M05 redondeo que pasa el tope', 'inv_que_pedir', $$xc is not null and ceil$$, $$false and ceil$$, 'pg_temp.c(3)');
select pg_temp.mutar('M06 no entra ni una y dice 0', 'inv_que_pedir', $$when abajo > 0 then abajo end$$, $$else abajo end$$, 'pg_temp.c(8)');
select pg_temp.mutar('M07 umbral de variación', 'inv_que_pedir', '<= 0.35', '<= 9', 'pg_temp.c(9)');
select pg_temp.mutar('M08 umbral de días de compra', 'inv_que_pedir', $$coalesce(c.d28, 0) >= 8$$, $$coalesce(c.d28, 0) >= 7$$, 'pg_temp.c(10)');
select pg_temp.mutar('M09 colchón fresco de medio día', 'inv_que_pedir', $$'Pescados y Mariscos' then 1$$, $$'Pescados y Mariscos' then 0.5$$, 'pg_temp.c(1)');
select pg_temp.mutar('M10 lo de hoy entra al uso', 'inv_que_pedir', $$where m.fecha < v_hoy and$$, $$where m.fecha <= v_hoy and$$, $$(pg_temp.uno('PF', 'E', 0) -> 'cuenta' ->> 'uso')::numeric = 10.625$$);
select pg_temp.mutar('M11 la regla vieja (lo que dura, desde hoy: tope − hay), demora 1', 'inv_que_pedir', $$greatest(least(i.hay, i.dura_hoy) - i.previo, 0) as queda,$$, $$i.hay as queda,$$, 'pg_temp.c(14) and pg_temp.c(15)');
select pg_temp.mutar('M20 los días que dura, contados desde hoy, demora mayor que la vida útil', 'inv_que_pedir', $$e.f >= v_pide1 + v_demora and e.f < v_pide1 + v_demora + b.vida$$, $$e.f < v_hoy + b.vida$$, $$pg_temp.dias('OW', 'PV', 'array[1,4]', '4') is not null and pg_temp.uno('PV', 'V', 2000) @> '{"pedir": 40}'$$);
select pg_temp.mutar('M21 lo que se gasta antes de que llegue agranda el pedido', 'inv_que_pedir', $$e.f >= v_pide1 + v_demora and e.f < v_pide1 + v_demora + b.vida$$, $$e.f < v_pide1 + v_demora + b.vida$$, 'pg_temp.c(4)');
select pg_temp.mutar('M22 lo que queda al llegar no se descuenta', 'inv_que_pedir', $$greatest(least(i.hay, i.dura_hoy) - i.previo, 0) as queda,$$, $$0::numeric as queda,$$, 'pg_temp.c(15) and pg_temp.c(19)');
select pg_temp.mutar('M24 lo que falta antes de que llegue se suma al pedido', 'inv_que_pedir', $$i.cubre - i.previo + i.mas as hace_falta$$, $$i.cubre - least(i.hay, i.previo) + i.mas as hace_falta$$, 'pg_temp.c(20)');
select pg_temp.mutar('M25 no avisa que no alcanza hasta que llegue', 'inv_que_pedir', $$'antes', case when f.falta_antes >= f.minimo$$, $$'antes', case when false$$, $$pg_temp.uno('P9', 'Q', 0) -> 'antes' <> 'null'$$);
select pg_temp.mutar('M26 con pedido 0 no avisa que no llega al siguiente', 'inv_que_pedir', $$when f.pide is not null and f.falta_despues >= f.minimo then 'tope_corto'$$, $$when f.pide > 0 and f.falta_despues >= f.minimo then 'tope_corto'$$, 'pg_temp.c(21)');
select pg_temp.mutar('M27 lo que hay no vence nunca', 'inv_que_pedir', $$greatest(least(i.hay, i.dura_hoy) - i.previo, 0) as queda,$$, $$greatest(i.hay - i.previo, 0) as queda,$$, 'pg_temp.c(17) and pg_temp.c(22)');
select pg_temp.mutar('M28 lo vencido cuenta para llegar a la entrega', 'inv_que_pedir', $$least(i.hay, i.dura_hoy) as sirve$$, $$i.hay as sirve$$, $$pg_temp.uno('P3', 'I', 35000) -> 'antes' <> 'null'$$);
select pg_temp.mutar('M23 la demora no se suma a la llegada', 'inv_que_pedir', $$e.f >= v_pide1 + v_demora and e.f < v_pide1 + v_demora + b.vida$$, $$e.f >= v_pide1 and e.f < v_pide1 + b.vida$$, $$pg_temp.dias('OW', 'PV', 'array[1,4]', '4') is not null and pg_temp.uno('PV', 'V', 2000) @> '{"pedir": 40}'$$);
select pg_temp.mutar('M12 leer sin ser gerencia', 'inv_que_pedir', $$public._inv_conteo_gerencia(p_local) is not true$$, 'false', $$pg_temp.err(pg_temp.ped('MB', 'PF')) = '42501' and pg_temp.err(pg_temp.ped('CA', 'PF')) = '42501'$$);
select pg_temp.mutar('M13 sin local', 'inv_que_pedir', $$if v_local is null then$$, $$if false then$$, $$pg_temp.err(pg_temp.lista('OW', null)) = '22023'$$);
select pg_temp.mutar('M14 vinos adentro', 'inv_que_pedir', $$where p.de_siempre and p.categoria <> 'vinos'$$, $$where p.de_siempre$$, $$pg_temp.fila(pg_temp.ped('OW', 'PF'), 'W') is null$$);
select pg_temp.mutar('M15 PoS atrasado con número', 'inv_que_pedir', $$max(f) >= v_hoy - 3$$, $$true$$, $$pg_temp.ped('OW', 'PF', '{}', '2026-12-20') ->> 'ventas_al_dia' = 'false'$$);
select pg_temp.mutar('M16 cargar días sin permiso', 'inv_que_pedir_dias', $$public._inv_conteo_gerencia(p_local) is not true$$, 'false', $$pg_temp.err(pg_temp.dias('MB', 'PF', 'array[2]', '0')) = '42501'$$);
select pg_temp.mutar('M17 personas: promedio de cualquier día en vez del mismo día', 'inv_que_pedir', 'd.f - 7 * k', 'd.f - k', $$pg_temp.ped('OW', 'PA') -> 'personas' @> '[{"fecha": "2026-12-19", "personas": 200}]'$$);
select pg_temp.mutar('M19 sin vida útil tratado como «no cabe nada»', 'inv_que_pedir', 'case when c.tope is not null then greatest(c.tope - c.queda, 0) end as cabe', 'greatest(coalesce(c.tope, 0) - c.queda, 0) as cabe', 'pg_temp.c(7)');
select pg_temp.mutar('M18 redondear hacia abajo siempre', 'inv_que_pedir', 'ceil(x / paso) * paso as arriba', 'floor(x / paso) * paso as arriba', 'pg_temp.c(6)');

-- ── P2: el triple de los movimientos de prod y sus facturas del PoS, en un local aparte ───────────────────────────
insert into _k310 (k) select 'pp' || i from generate_series(1, 700) i;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
select pg_temp.k('pp' || i), 'p310p', 'Volumen ' || i, 'ud', 'cocina', 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner' from generate_series(1, 700) i;
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, unidad_original)
select 'p310p', 'compra', k.id, 1 + i % 9, 1, 'CRC', 1, date '2026-12-13' - i % 230, case when k.k like '%7' then '9310000001' else '93100001' || lpad((i % 23)::text, 2, '0') end,
       'foto', 'p310p' || i, 'p310p' || i, 1, 1 + i % 9, 'unid'
  from (select i, 1 + (i * 7919) % 700 as p from generate_series(1, 20000) i) x join _k310 k on k.k = 'pp' || x.p;
insert into public.pos_ndf_tickets (local, numero_factura, estado, fecha_registra, canal, registrado_por, con_servicio, pax_alerta, pax)
select 'p310p', 'v' || i, 'C', timestamptz '2026-12-13 20:00-06' - make_interval(mins => i * 19), 'salon', 'salonero', true, 'ok', 2 from generate_series(1, 42000) i;
select pg_temp.dias('OW', 'PF', 'array[1,3,5]', '1', 'p310p');
analyze public.inv_movimientos; analyze public.pos_ndf_tickets; analyze public.inv_productos;   -- como prod, con estadísticas
create temp table _t310 (que text, ms numeric) on commit drop;
do $$ declare t timestamptz; j jsonb; begin
  for i in 1..2 loop
    t := clock_timestamp(); j := pg_temp.lista('OW', 'p310p'); insert into _t310 values ('lista ' || i, extract(epoch from clock_timestamp() - t) * 1000);
    t := clock_timestamp(); j := pg_temp.ped('OW', 'PF', (select jsonb_object_agg(id, 1) from _k310 where k like 'pp%'), '2026-12-14', 'p310p');
    insert into _t310 values ('pedido ' || i || ' (' || jsonb_array_length(j -> 'productos') || ' productos)', extract(epoch from clock_timestamp() - t) * 1000);
  end loop; end $$;
select pg_temp.r('T01 P2: primera y segunda llamada por debajo de 2 s', (select max(ms) < 2000 from _t310), (select string_agg(que || ' ' || round(ms) || ' ms', ' · ') from _t310));

-- @@310R@@
select pg_temp.r('R01 rollback: no queda ninguna de las dos y los días cargados siguen', not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
  and proname like 'inv\_que\_pedir%') and exists (select 1 from public.proveedor_compras_config where supplier_id = pg_temp.k('PA') and dias_pedido = '{1}'));

do $$ declare v_mal text; v_mut text; v_n int; v_m int; begin
  select string_agg(caso || coalesce(' → ' || left(detalle, 700), ''), E'\n') into v_mal from _r310 where not ok;
  select string_agg(mut, ' · ') into v_mut from _m310 where cae is not true;
  select count(*) into v_n from _r310; select count(*) into v_m from _m310;
  if v_mal is not null or v_mut is not null or v_m <> 28 then
    raise exception E'310-FALLAN: % \n mutaciones que no caen: % (de %)', coalesce(v_mal, '—'), coalesce(v_mut, '—'), v_m; end if;
  raise exception '310-OK: % casos · caen las % mutaciones · %', v_n, v_m, (select string_agg(que || ' ' || round(ms) || ' ms', ' · ') from _t310);
end $$;
rollback;
