-- 316 · P2: cuánto tardan las funciones de la merma con el volumen de un año largo. En transacción descartada; se arma con 316_pruebas.py medir.
-- 400 productos en 20 lugares y 26 000 mermas (35 por día y área, un año). Hoy en prod hay 0; el supuesto es varias veces lo esperado.
begin;
-- @@316@@
create temp table _t316 (que text, ms numeric, filas int) on commit drop;
do $m$
declare ow uuid; em uuid := gen_random_uuid(); de uuid := gen_random_uuid(); c text := repeat('m', 40); t timestamptz; v jsonb; i int; id1 uuid; antes bigint; hoy date := public._inv_hoy_cr();
begin
  select id into ow from public.profiles where role = 'owner' and is_active limit 1;
  if ow is null then ow := gen_random_uuid(); insert into auth.users (id, raw_user_meta_data) values (ow, '{"full_name": "Ficticio M"}'); update public.profiles set role = 'owner', is_active = true where id = ow; end if;
  insert into public.locations (id, name) values ('m316', 'Local Ficticio M');
  insert into public.employees (id, full_name, role, is_active, location_id) values (em, 'Nadie Ficticio', 'cocina', true, 'm316');
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values ('m316', 'cocina', hoy - 90, true, ow, hoy - 90);
  insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values (de, 'm316', 'T', array['cocina'], encode(sha256(convert_to(c, 'UTF8')), 'hex'), ow);
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por) select md5('m316l' || g)::uuid, 'm316', 'cocina', 'L' || g, g, ow from generate_series(1, 20) g;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol) select md5('m316p' || g)::uuid, 'm316', 'Prod ' || g, 'ud', 'cocina', 'alimentos', 'alimentos', true, ow, 'owner' from generate_series(1, 400) g;
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por) select 'm316', md5('m316l' || (g % 20 + 1))::uuid, md5('m316p' || g)::uuid, g, true, ow from generate_series(1, 400) g;
  insert into public.inv_mermas (id, location_id, area, producto_id, cantidad, unidad, motivo, anotada_en, recibida_en, momento, empleado_id, dispositivo_id)
    select gen_random_uuid(), 'm316', case g % 2 when 0 then 'cocina' else 'barra' end, md5('m316p' || (g * 7 % 400 + 1))::uuid, 1, 'ud', 'se_vencio', x.m, x.m, x.m, em, de from generate_series(1, 26000) g, lateral (select now() - g * interval '20 minutes' as m) x;
  for i in 1..3 loop
    t := clock_timestamp(); v := public.inv_aparato_merma_hoy(c, 'cocina'); insert into _t316 values ('mirar', extract(epoch from clock_timestamp() - t) * 1000, jsonb_array_length(v->'mermas'));
    id1 := gen_random_uuid(); t := clock_timestamp();
    perform public.inv_aparato_merma_anotar(c, 'cocina', jsonb_build_object('id', id1, 'empleado_id', em, 'producto_id', md5('m316p5')::uuid, 'cantidad', 2, 'unidad', 'ud', 'motivo', 'se_cayo', 'anotada_en', now(), 'reloj_aparato', now())); insert into _t316 values ('anotar', extract(epoch from clock_timestamp() - t) * 1000, 1);
    t := clock_timestamp(); perform public.inv_aparato_merma_anular(c, 'cocina', em, id1, 'no_era'); insert into _t316 values ('anular', extract(epoch from clock_timestamp() - t) * 1000, 1);
    perform set_config('request.jwt.claims', json_build_object('sub', ow, 'role', 'authenticated')::text, true);
    t := clock_timestamp(); v := public.inv_mermas('m316', 'cocina', hoy - 6, hoy); insert into _t316 values ('gerencia, 7 días', extract(epoch from clock_timestamp() - t) * 1000, jsonb_array_length(v));
    t := clock_timestamp(); v := public.inv_mermas('m316', 'cocina', hoy - 92, hoy); insert into _t316 values ('gerencia, 93 días', extract(epoch from clock_timestamp() - t) * 1000, jsonb_array_length(v));
  end loop;
end $m$;
do $f$ begin raise exception '316-MEDIDO %', (select string_agg(format('%s: %s–%s ms (%s filas)', que, round(a), round(b), n), ' · ' order by que) from (select que, min(ms) a, max(ms) b, max(filas) n from _t316 group by que) x); end $f$;
rollback;
