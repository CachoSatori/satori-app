-- P2 de la 324: tiempos con 2 años de semanas llenas en dos locales ficticios (208 semanas, ~19.000 turnos). Transacción descartada, sobre
-- una base con la 324 aplicada. Nunca prod. psql -f scripts/sql/324_medir.sql
begin;
insert into public.locations (id, name) values ('m324a', 'Medir A'), ('m324b', 'Medir B');
insert into auth.users (id, raw_user_meta_data) values ('32400000-0000-4000-8000-000000000001', '{"full_name": "Medidor Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '32400000-0000-4000-8000-000000000001';
insert into public.employees (id, full_name, role, is_active, location_id)
select ('32400000-0000-4000-8000-0000000001' || lpad(i::text, 2, '0'))::uuid, 'Persona ' || i, 'salonero', true, case when i <= 15 then 'm324a' else 'm324b' end from generate_series(1, 30) i;
select set_config('request.jwt.claims', '{"sub": "32400000-0000-4000-8000-000000000001", "role": "authenticated"}', true) \g /dev/null
select public.hor_preparar('m324a') is not null, public.hor_preparar('m324b') is not null \g /dev/null
insert into public.hor_semanas (location_id, lunes, temporada, estado, publicada_en)
select l, date_trunc('week', public._hor_hoy())::date - 7 * i, 'alta', 'publicada', now() from unnest(array['m324a', 'm324b']) l, generate_series(1, 104) i;
insert into public.hor_turnos (id, semana_id, dia, puesto_id, entrada, salida, plaza, empleado_id)
select gen_random_uuid(), s.id, s.lunes + d, (select id from public.hor_puestos p where p.location_id = s.location_id and p.nombre = 'Salón'), case when n <= 6 then time '11:00' else time '17:00' end,
       case when n <= 6 then time '16:00' else time '23:00' end, n, ('32400000-0000-4000-8000-0000000001' || lpad((n + case when s.location_id = 'm324a' then 0 else 15 end)::text, 2, '0'))::uuid
  from public.hor_semanas s, generate_series(0, 6) d, generate_series(1, 13) n where s.location_id like 'm324%';
analyze public.hor_turnos; analyze public.hor_semanas;
\timing on
\echo armar copiando (91 turnos)
select jsonb_array_length(public.hor_semana_armar('m324a', date_trunc('week', public._hor_hoy())::date, 'copiar', 'alta')->'turnos');
\echo leer
select jsonb_array_length(public.hor_semana('m324a', date_trunc('week', public._hor_hoy())::date)->'turnos');
\echo un cambio
select public.hor_editar('m324a', date_trunc('week', public._hor_hoy())::date, (select jsonb_build_array(jsonb_build_object('op', gen_random_uuid(), 'turno', id, 'base', 1, 'accion', 'quitar')) from public.hor_turnos where semana_id = (select id from public.hor_semanas where location_id = 'm324a' and estado = 'borrador') limit 1))->'resultados'->0->>'estado';
\echo 50 cambios juntos
select count(*) from jsonb_array_elements(public.hor_editar('m324a', date_trunc('week', public._hor_hoy())::date, (select jsonb_agg(jsonb_build_object('op', gen_random_uuid(), 'turno', id, 'base', 1, 'accion', 'guardar', 'dia', dia, 'puesto_id', puesto_id,
  'entrada', entrada, 'salida', salida, 'plaza', plaza, 'empleado_id', null)) from (select * from public.hor_turnos where semana_id = (select id from public.hor_semanas where location_id = 'm324a' and estado = 'borrador') limit 50) x))->'resultados') r where r->>'estado' = 'ok';
\echo publicar
select public.hor_publicar('m324a', date_trunc('week', public._hor_hoy())::date, (select revision from public.hor_semanas where location_id = 'm324a' and estado = 'borrador'), 'medir')->'semana'->>'estado';
\timing off
rollback;
