-- 246_mutaciones_staging · Las cuatro mutaciones pedidas (y dos de la ronda 2: unidad e insumo en uso) para la 246, en una base que YA la tiene (staging después de
-- aplicarla). Cada una corre la prueba SIN la mutación (tiene que fallar) y CON ella (tiene que pasar = la prueba muerde),
-- dentro de una subtransacción que se deshace; todo termina en error con el resumen (el conector muestra solo eso) y el
-- ROLLBACK descarta los datos ficticios. Las 17 mutaciones completas sobre la batería: scripts/sql/246_pruebas.py --mutar todas.
begin;
insert into public.locations (id, name) values ('p246a', 'Local Ficticio A') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8246-0000000000c1', '{"full_name":"Ficticio CK"}');
update public.profiles set role = 'cocina', is_active = true where id = '00000000-0000-4000-8246-0000000000c1';
insert into public.profile_locations (profile_id, location_id, principal) values ('00000000-0000-4000-8246-0000000000c1', 'p246a', true);
insert into public.inv_receta_insumos (id, nombre, unidad_base) values ('00000000-0000-4000-8246-00000000a001', 'Ficticio 246 mut', 'g');
insert into public.inv_recetas (id, nombre, area, tipo) values ('00000000-0000-4000-8246-00000000b001', 'Ficticia 246 mut', 'cocina', 'preparacion'),
  ('00000000-0000-4000-8246-00000000b002', 'Ficticio 246 mut plato', 'cocina', 'plato');
insert into public.inv_receta_versiones (id, receta_id, creado_por) values
  ('00000000-0000-4000-8246-00000000c001', '00000000-0000-4000-8246-00000000b002', (select id from public.profiles where role::text = 'owner' and is_active limit 1)),
  ('00000000-0000-4000-8246-00000000c002', '00000000-0000-4000-8246-00000000b001', (select id from public.profiles where role::text = 'owner' and is_active limit 1));
insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad) values ('00000000-0000-4000-8246-00000000c001', 0, '00000000-0000-4000-8246-00000000a001', 5, 'g');
update public.inv_receta_versiones set estado = 'publicada', numero = 1, vigente_desde = now(), huella = 'x', publicado_por = creado_por, publicado_en = now()
 where id = '00000000-0000-4000-8246-00000000c001';
create function pg_temp.probar(p_mut text, p_prueba text) returns text language plpgsql as $f$
declare v text;
begin
  begin
    if p_mut is not null then execute p_mut; end if;
    begin execute p_prueba; v := 'pasa'; exception when others then v := 'error ' || sqlstate; end;
    raise exception 'deshacer' using errcode = 'P0246';
  exception when sqlstate 'P0246' then null;
  end;
  return v;
end $f$;
create function pg_temp.como_ck(p_sql text) returns text language sql as $f$
  select format('do $x$ begin perform set_config(''request.jwt.claims'', %L, true); set local role authenticated; %s; reset role; end $x$',
                json_build_object('sub', '00000000-0000-4000-8246-0000000000c1', 'role', 'authenticated')::text, p_sql) $f$;
create temp table _m (mutacion text, caso text, sin_mutacion text, con_mutacion text);
insert into _m values
('publicada_editable', '08 update de una versión publicada',
  pg_temp.probar(null, $s$update public.inv_receta_versiones set notas = 'x' where id = '00000000-0000-4000-8246-00000000c001'$s$),
  pg_temp.probar('drop trigger trg_inv_receta_versiones_inmutable on public.inv_receta_versiones',
                 $s$update public.inv_receta_versiones set notas = 'x' where id = '00000000-0000-4000-8246-00000000c001'$s$)),
('anon_lee', '01 anon que lee',
  pg_temp.probar(null, $s$do $x$ begin set local role anon; perform count(*) from public.inv_recetas; reset role; end $x$$s$),
  pg_temp.probar('grant select on public.inv_recetas to anon', $s$do $x$ begin set local role anon; perform count(*) from public.inv_recetas; reset role; end $x$$s$)),
('linea_doble', '05 línea con insumo y sub-receta',
  pg_temp.probar(null, $s$insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad) values ('00000000-0000-4000-8246-00000000c002', 0, '00000000-0000-4000-8246-00000000a001', '00000000-0000-4000-8246-00000000b001', 5, 'g')$s$),
  pg_temp.probar('alter table public.inv_receta_lineas drop constraint inv_receta_lineas_insumo_o_sub, add constraint inv_receta_lineas_insumo_o_sub check (num_nonnulls(insumo_id, subreceta_id) >= 0)',
                 $s$insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad) values ('00000000-0000-4000-8246-00000000c002', 0, '00000000-0000-4000-8246-00000000a001', '00000000-0000-4000-8246-00000000b001', 5, 'g')$s$)),
('personal_escribe', '03/04 cocina que escribe directo',
  pg_temp.probar(null, pg_temp.como_ck($s$insert into public.inv_receta_insumos (nombre, unidad_base) values ('Ficticio 246 directo', 'g')$s$)),
  pg_temp.probar('grant insert on public.inv_receta_insumos to authenticated; create policy mut on public.inv_receta_insumos for insert to authenticated with check (true)',
                 pg_temp.como_ck($s$insert into public.inv_receta_insumos (nombre, unidad_base) values ('Ficticio 246 directo', 'g')$s$))),
-- ronda 2
('unidad_incompatible', '24 línea en ml de un insumo en g',
  pg_temp.probar(null, $s$insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad) values ('00000000-0000-4000-8246-00000000c002', 0, '00000000-0000-4000-8246-00000000a001', 5, 'ml')$s$),
  pg_temp.probar('drop trigger trg_inv_receta_lineas_unidad on public.inv_receta_lineas',
                 $s$insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad) values ('00000000-0000-4000-8246-00000000c002', 0, '00000000-0000-4000-8246-00000000a001', 5, 'ml')$s$)),
('insumo_cambia_base', '25 insumo de una ficha publicada cambia de unidad base',
  pg_temp.probar(null, $s$update public.inv_receta_insumos set unidad_base = 'ml' where id = '00000000-0000-4000-8246-00000000a001'$s$),
  pg_temp.probar('drop trigger trg_inv_receta_insumos_cambio on public.inv_receta_insumos',
                 $s$update public.inv_receta_insumos set unidad_base = 'ml' where id = '00000000-0000-4000-8246-00000000a001'$s$));
do $con$ begin
  raise exception '246-MUTACIONES: %', (select json_agg(json_build_object('mutacion', mutacion, 'caso', caso, 'sin', sin_mutacion, 'con', con_mutacion,
    'muerde', sin_mutacion like 'error%' and con_mutacion = 'pasa')) from _m)::text;
end $con$;
rollback;
