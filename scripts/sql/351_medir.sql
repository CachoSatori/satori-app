-- P2 de la 351: tiempos con el volumen real y más, sobre una base con la 351. Transacción descartada. Nunca prod.
-- psql -v n=30 -v anios=1 -f scripts/sql/351_medir.sql   (y n=60, anios=3). 45 facturas por día; cada persona, 60 cambios de «participa» viejos.
begin;
insert into public.locations (id, name) values ('m351', 'Medir');
insert into auth.users (id, raw_user_meta_data) values ('35100000-0000-4000-8000-000000000009', '{"full_name": "Medidor Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '35100000-0000-4000-8000-000000000009';
create temp table g on commit drop as select i, gen_random_uuid() e, gen_random_uuid() f from generate_series(1, :n) i;
insert into public.employees (id, full_name, role, location_id) select e, 'PERSONA ' || i, 'salonero', 'm351' from g;
insert into public.per_fichas (id, location_id) select f, 'm351' from g;
insert into public.per_ficha_empleados (empleado_id, ficha_id, location_id, principal) select e, f, 'm351', true from g;
insert into public.per_contratos (ficha_id, location_id, ingreso) select f, 'm351', current_date - 900 from g;
insert into public.per_reglas_servicio (location_id, desde, por) values ('m351', current_date - 900, gen_random_uuid());
insert into public.per_servicio_participa (ficha_id, location_id, participa, desde, por) select f, 'm351', (i + t) % 5 > 0, current_date - 10 * t, gen_random_uuid() from g, generate_series(0, 59) t;
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, servicio_crc, pax_alerta)
  select 'm351', d || '-' || k, now() - d * interval '1 day' - k * interval '15 minutes', 'C', 'salon', 'cajero', true, round((random() * 9000)::numeric, 2), 'ok' from generate_series(0, 365 * :anios) d, generate_series(1, 45) k;
insert into public.tip_sessions (session_date, shift_type, opened_by, status, location_id) select current_date - d, t, '35100000-0000-4000-8000-000000000009', 'closed', 'm351' from generate_series(1, 90) d, unnest(array['AM', 'PM']) t;
insert into public.tip_entries (session_id, employee_id, hours_worked) select s.id, g.e, 5 from public.tip_sessions s, g where s.location_id = 'm351';
analyze public.pos_ndf_tickets; analyze public.per_servicio_participa; analyze public.tip_entries; analyze public.tip_sessions; analyze public.per_contratos; analyze public.per_fichas; analyze public.per_ficha_empleados; analyze public.employees;
select set_config('request.jwt.claims', '{"sub": "35100000-0000-4000-8000-000000000009", "role": "authenticated"}', true) \g /dev/null
select public.per_servicio_regla('m351') is not null \g /dev/null
\timing on
\echo regla
select jsonb_array_length(public.per_servicio_regla('m351')->'personas');
\echo vista, 16 días, ahora y nuevo
select public.per_servicio_vista('m351', current_date - 16, current_date - 1, jsonb_build_object('desde', current_date - 16, 'participan', (select jsonb_build_array(jsonb_build_object('ficha', f, 'participa', false)) from g where i = 1)))->'nuevo'->'control'->>'cuadra';
\echo vista, 62 días
select public.per_servicio_vista('m351', current_date - 62, current_date - 1)->'nuevo'->'control'->>'cuadra';
\timing off
rollback;
