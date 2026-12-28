-- P2 de la 327: tiempos con volumen parecido al real y diez veces más, sobre una base con la 327. Transacción descartada. Nunca prod.
-- psql -v n=30 -f scripts/sql/327_medir.sql   (y n=300). Por persona: 6 tarifas, 3 cuentas y 40 cambios; un tercio, además, con una baja vieja.
begin;
insert into public.locations (id, name) values ('m327', 'Medir');
insert into auth.users (id, raw_user_meta_data) values ('32700000-0000-4000-8000-000000000009', '{"full_name": "Medidor Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '32700000-0000-4000-8000-000000000009';
create temp table g on commit drop as select i, gen_random_uuid() e, gen_random_uuid() f from generate_series(1, :n) i;
insert into public.employees (id, full_name, role, location_id) select e, 'PERSONA ' || i, 'cocina', 'm327' from g;
insert into public.per_fichas (id, location_id, documento, telefono) select f, 'm327', 'DOC-' || (100000 + i), '8000' || lpad(i::text, 4, '0') from g;
insert into public.per_ficha_empleados (empleado_id, ficha_id, location_id, principal) select e, f, 'm327', true from g;
insert into public.per_contratos (ficha_id, location_id, ingreso) select f, 'm327', current_date - 400 from g;
insert into public.per_contratos (ficha_id, location_id, ingreso, salida, salida_motivo) select f, 'm327', current_date - 900, current_date - 700, 'temporada' from g where i % 3 = 0;
insert into public.per_tarifas (ficha_id, location_id, por_hora_crc, desde, por) select f, 'm327', 1000 + t, current_date - 400 + 60 * t, gen_random_uuid() from g, generate_series(0, 5) t;
insert into public.per_banco (ficha_id, location_id, banco, cuenta, titular, estado, por, resuelta_en) select f, 'm327', 'Banco', lpad(i::text, 8, '0') || t, 'Titular', case t when 3 then 'confirmada' else 'reemplazada' end, gen_random_uuid(), now() from g, generate_series(1, 3) t;
insert into public.per_cambios (ficha_id, location_id, accion, por) select f, 'm327', 'datos', gen_random_uuid() from g, generate_series(1, 40);
analyze public.per_fichas; analyze public.per_contratos; analyze public.per_tarifas; analyze public.per_banco; analyze public.per_cambios; analyze public.per_ficha_empleados; analyze public.employees;
select set_config('request.jwt.claims', '{"sub": "32700000-0000-4000-8000-000000000009", "role": "authenticated"}', true) \g /dev/null
select public.per_lista('m327') is not null \g /dev/null
\timing on
\echo lista
select jsonb_array_length(public.per_lista('m327')->'personas');
\echo ficha
select jsonb_array_length(public.per_ficha((select f from g where i = 3), 'm327')->'cambios');
\echo alta con documento y teléfono nuevos
select public.per_alta('m327', gen_random_uuid(), 'Nueva', 'cocina', current_date, null, '80009999', 'NUEVO-1', 1500) ? 'id';
\echo aviso de la misma persona
select public.per_alta('m327', gen_random_uuid(), 'Otra', 'cocina', current_date, null, null, 'NUEVO-1')->'misma'->>'por';
\echo guardar datos
select public.per_datos_guardar((select f from g where i = 3), 'm327', 1, '{"telefono": "80009998"}') ? 'id';
\timing off
rollback;
