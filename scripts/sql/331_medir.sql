-- 331_medir · Tiempo de Club → Excepciones con volumen parecido al de prod (28-dic: 42 753 facturas, 72 tarjetas viejas).
-- SOLO Postgres local, en una base descartable: siembra y deja los datos. Uso:
--   psql -X -d <base sin la 331> -v tarjetas=72 -f scripts/sql/331_medir.sql   → tiempos de «antes»
--   después aplicar la 331 y correr la parte de lectura:  psql … -v tarjetas=0 -f scripts/sql/331_medir.sql
\set QUIET on
select (:tarjetas > 0) as sembrar \gset
\if :sembrar
insert into public.locations (id, name) values ('p331v', 'Local Ficticio V') on conflict do nothing;
insert into public.club_config (location_id, nombre, club_activo, lc_excepciones_desde) values ('p331v', 'Local Ficticio V', true, current_date - 47) on conflict do nothing;
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8331-00000000aa01', '{"full_name":"Ficticio V"}') on conflict do nothing;
alter table public.profiles disable trigger user;
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8331-00000000aa01';
alter table public.profiles enable trigger user;
insert into public.club_miembros (id, location_id, tipo, nombre) values ('00000000-0000-4000-8331-00000000aa02', 'p331v', 'referente', 'Anfitrión Ficticio V') on conflict do nothing;
-- 42 753 facturas en 730 días (~59 por día), 5 líneas cada una, 1 de cada 12 con descuento
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area, area_factura, mesa, mesa_factura, numero_pedido, pedido_abierto_en, descuento_crc, total_crc, pax_alerta, pax, pax_nativo)
select 'p331v', (8000000 + g)::text, f, case when g % 120 = 0 then 'X' else 'C' end, 'salon', 'cajero', true, 'S', 'S', (g % 40)::text, (g % 40)::text,
       case when g % 9 > 0 then (g % 900)::text end, case when g % 9 > 0 then f - interval '1 hour' end, case when g % 12 = 0 then 1000 else 0 end, 9000, 'ok', 3, 3
  from (select g, now() - interval '3 hours' - (g * interval '1 minute' * 24.5) as f from generate_series(1, 42753) g) z;
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia)
select t.id, (hashtext(t.id::text || n) % 300)::text, 'Plato Ficticio', 1, 2000, 2000, 1 from public.pos_ndf_tickets t cross join generate_series(1, 5) n where t.local = 'p331v';
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, registrado_en, origen, pos_ref, visita_clave)
select 'p331v', '00000000-0000-4000-8331-00000000aa02', 'tarjeta', 2, 10, 100, t.fecha_registra, t.fecha_registra, 'app',
       jsonb_build_object('modo', 'pedido', 'pedido', t.numero_pedido, 'mesa', t.mesa, 'area', 'S', 'abierto_en', t.pedido_abierto_en, 'hora', t.fecha_registra - interval '10 minutes'), 'pedido:' || t.numero_factura
  from (select * from public.pos_ndf_tickets where local = 'p331v' and numero_pedido is not null order by fecha_registra desc limit 1000000) t
 where t.numero_factura::int % greatest(1, 2660 / :tarjetas) = 0 and t.fecha_registra > now() - interval '46 days' * greatest(1, :tarjetas / 72.0)
 limit :tarjetas;
analyze;
\endif
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8331-00000000aa01","role":"authenticated"}', false) as c \gset
select (select count(*) from public.pos_ndf_tickets where local = 'p331v') as facturas, (select count(*) from public.club_movimientos where location_id = 'p331v') as tarjetas;
\timing on
\echo Inicio (cuenta, 30 días), tres veces
select public.club_excepciones_abiertas(30, 'p331v');
select public.club_excepciones_abiertas(30, 'p331v');
select public.club_excepciones_abiertas(30, 'p331v');
\echo Pantalla (lista, 30 días)
select count(*), count(*) filter (where tipo = 'TARJETA_MANUAL') as tarjetas, count(*) filter (where tipo = 'TARJETA_MANUAL' and not resuelta) as por_revisar from public.club_excepciones(current_date - 30, current_date, 'p331v');
\echo Resolver (solo el tipo, 120 días)
select count(*) from public.club_excepciones(current_date - 120, current_date, 'p331v', 'TARJETA_MANUAL');
\timing off
