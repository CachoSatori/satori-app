-- recetario_pr5_staging · Recetario PR 5 «Para publicar» (sin migración): los criterios de §5 contra las funciones VIVAS
-- de la 292 y la 246, con el JWT de cada rol, en UNA transacción que se descarta (termina en un error con el resumen).
-- Corre en STAGING con el conector (o en Postgres 16 local con la 292 aplicada). Nunca prod. Todo ficticio.
--   · 8 fichas en un toque = 8 versiones publicadas y UN lote; la 9.ª (la revisó quien publica) no se publica (RC-11)
--   · «Deshacer» vuelve exacto: ninguna de las 8 queda con versión vigente; las revisiones vuelven a «enviada» tal cual
--   · la que tiene aviso no viene «limpia» en recetario_propuestas (la pantalla no la marca)
--   · «Sacar de uso» = recetario_local_activar(false) + recetario_propuesta_devolver(descartar): no publica nada
--   · el manager lee y no publica (42501)
--   · MUTACIÓN: si el deshacer no retira la versión, alguna queda vigente → la prueba cae
-- Resultado (en el mensaje del error final): «PR5-OK n de n · mutación muerde» o «PR5-FALLAN …».
begin;
create temp table _r5 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r5 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k5 (k text primary key, id uuid) on commit drop;
grant select on _k5 to authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k5 where k = p_k $f$;
insert into _k5 (k, id) values ('OW', '00000000-0000-4000-8505-0000000000a0'), ('CO', '00000000-0000-4000-8505-0000000000c0'),
  ('MA', '00000000-0000-4000-8505-0000000000a1'), ('JC', '00000000-0000-4000-8505-0000000000e2'),
  ('I1', '00000000-0000-4000-8505-000000000c01');
insert into _k5 (k, id) select 'R' || i, gen_random_uuid() from generate_series(1, 11) i;
insert into _k5 (k, id) select 'P' || i, gen_random_uuid() from generate_series(1, 11) i;
insert into _k5 (k, id) values ('L1', gen_random_uuid()), ('L2', gen_random_uuid()), ('LM', gen_random_uuid());

insert into public.locations (id, name) values ('prc5a', 'Local Ficticio PR5') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select id, '{"full_name":"Ficticio PR5"}'::jsonb from _k5 where k in ('OW', 'CO', 'MA');
insert into public.profiles (id, full_name, role, is_active)
select id, 'Ficticio PR5 ' || k, 'runner'::public.user_role, true from _k5 where k in ('OW', 'CO', 'MA') on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (pg_temp.k('OW'), pg_temp.k('CO'), pg_temp.k('MA'));
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'prc5a', true);
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('JC'), 'Jefe Ficticio PR5', 'cocina', true, 'prc5a');
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values (pg_temp.k('JC'), 'prc5a', 'cocina', true, pg_temp.k('OW'));
insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, habilitado_en, vence_en, ultimo_uso)
values ('prc5a', 'Tablet ficticia PR5', array['cocina'], encode(sha256(convert_to(repeat('q', 40), 'UTF8')), 'hex'), pg_temp.k('OW'), now(), now() + interval '180 days', now());
insert into _k5 (k, id) select 'DC', id from public.inv_dispositivos where nombre = 'Tablet ficticia PR5';
insert into public.inv_receta_insumos (id, nombre, unidad_base, activo) values (pg_temp.k('I1'), 'Ficticio PR5 arroz', 'g', true);
insert into public.inv_recetas (id, nombre, area, tipo) select pg_temp.k('R' || i), 'Ficticio PR5 plato ' || i, 'cocina', 'plato' from generate_series(1, 11) i;
-- revisiones del jefe, ya enviadas desde la tablet (P1..P8 limpias · P9 la tocó también el contador · P10 «no se hace
-- más» · P11 con una duda = aviso)
insert into public.inv_receta_propuestas (id, receta_id, location_id, area, contenido, accion, estado, empleado_id, aparato_id,
                                          ultimo_empleado_id, revisores, revisores_perfil, enviado_en)
select pg_temp.k('P' || i), pg_temp.k('R' || i), 'prc5a', 'cocina',
       case when i = 10 then '{"lineas":[],"dudas":[]}'::jsonb
            else jsonb_build_object('lineas', jsonb_build_array(jsonb_build_object('insumo_id', pg_temp.k('I1'), 'cantidad', 100 + i, 'unidad', 'g')),
                                    'dudas', case when i = 11 then '[{"texto":"¿cuánto lleva?"}]'::jsonb else '[]'::jsonb end) end,
       case when i = 10 then 'no_se_hace_mas' else 'asi_lo_hacemos' end, 'enviada', pg_temp.k('JC'), pg_temp.k('DC'),
       pg_temp.k('JC'), array[pg_temp.k('JC')], case when i = 9 then array[pg_temp.k('CO')] else '{}'::uuid[] end, now()
  from generate_series(1, 11) i;

create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- recetario_local_activar devuelve void: se llama con perform (ok o el error)
create function pg_temp.activar(p_uid uuid, p_receta uuid, p_local text, p_activa boolean) returns jsonb language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.recetario_local_activar(p_receta, p_local, p_activa);
  reset role; perform set_config('request.jwt.claims', '', true);
  return '{"ok":true}'::jsonb;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.ids8() returns uuid[] language sql as $f$ select array_agg(pg_temp.k('P' || i) order by i) from generate_series(1, 8) i $f$;
create function pg_temp.vigentes8() returns int language sql as $f$
  select count(*)::int from generate_series(1, 8) i where public._recetario_vigente(pg_temp.k('R' || i), 'prc5a', (now() at time zone 'America/Costa_Rica')::date) is not null $f$;
create function pg_temp.foto8() returns jsonb language sql as $f$
  select jsonb_agg(jsonb_build_array(p.estado, p.version_publicada, p.lote_id, p.resuelto_por, p.contenido) order by p.id)
    from public.inv_receta_propuestas p where p.id = any (pg_temp.ids8()) $f$;
create temp table _antes (foto jsonb, nver int, md5_deshacer text) on commit drop;
insert into _antes select pg_temp.foto8(), (select count(*)::int from public.inv_receta_versiones where receta_id in (select id from _k5 where k like 'R%')),
  (select md5(prosrc) from pg_proc where oid = 'public.inv_receta_lote_deshacer(uuid)'::regprocedure);

-- 1 · la lista: 11 enviadas; avisos solo en P10 (no se hace más) y P11 (duda); P1..P9 sin aviso; «desde la tablet»
do $c1$
declare l jsonb := pg_temp.como(pg_temp.k('CO'), $q$public.recetario_propuestas('prc5a', 'enviada')$q$); x jsonb; n_limpias int := 0; n_aviso int := 0; tablet boolean := true;
begin
  for x in select value from jsonb_array_elements(l->'propuestas') loop
    if jsonb_array_length(x->'avisos') = 0 then n_limpias := n_limpias + 1; else n_aviso := n_aviso + 1; end if;
    tablet := tablet and x->>'aparato' = 'Tablet ficticia PR5';
  end loop;
  perform pg_temp.r('lista: 9 sin aviso y 2 con aviso (la duda no viene limpia)', n_limpias = 9 and n_aviso = 2, l::text);
  perform pg_temp.r('lista: cada una dice desde qué tablet', tablet);
  perform pg_temp.r('lista: el contador publica', (l->>'puede_publicar')::boolean);
  perform pg_temp.r('lista: sin claves de plata', not (l::text ~* '"[a-z_]*(precio|costo|monto|price|cost|colon)[a-z_]*"\s*:'));
end $c1$;

-- 2 · manager: lee, no publica
select pg_temp.r('manager lee (puede_publicar = false)', (pg_temp.como(pg_temp.k('MA'), $q$public.recetario_propuestas('prc5a', 'enviada')$q$)->>'puede_publicar') = 'false');
select pg_temp.r('manager no publica (42501)', left(pg_temp.como(pg_temp.k('MA'),
  format('public.recetario_propuestas_publicar(%L::uuid, %L, %L::uuid[])', pg_temp.k('LM'), 'prc5a', pg_temp.ids8()))->>'error', 5) = '42501');

-- 3 · un toque: las 8 + la 9 (RC-11) en UN lote
create temp table _pub (r jsonb) on commit drop;
insert into _pub select pg_temp.como(pg_temp.k('CO'), format('public.recetario_propuestas_publicar(%L::uuid, %L, %L::uuid[])',
  pg_temp.k('L1'), 'prc5a', pg_temp.ids8() || pg_temp.k('P9')));
select pg_temp.r('publicar: 8 publicadas', ((select r from _pub)->>'publicadas')::int = 8, (select r::text from _pub));
select pg_temp.r('publicar: 8 versiones nuevas publicadas, una por ficha',
  (select count(*) from public.inv_receta_versiones v where v.estado = 'publicada' and v.receta_id in (select pg_temp.k('R' || i) from generate_series(1, 8) i)) = 8
  and (select count(distinct v.receta_id) from public.inv_receta_versiones v where v.estado = 'publicada' and v.receta_id in (select pg_temp.k('R' || i) from generate_series(1, 8) i)) = 8);
select pg_temp.r('publicar: UN lote', (select count(*) from public.inv_receta_lotes where location_id = 'prc5a') = 1);
select pg_temp.r('publicar: las 8 quedan vigentes', pg_temp.vigentes8() = 8);
select pg_temp.r('RC-11: la que revisó el contador no se publica', exists (select 1 from jsonb_array_elements((select r from _pub)->'filas') f
  where f->>'propuesta' = pg_temp.k('P9')::text and f->>'resultado' = 'la_reviso_quien_publica')
  and not exists (select 1 from public.inv_receta_versiones where receta_id = pg_temp.k('R9')));
select pg_temp.r('reintento del mismo lote: no duplica', (pg_temp.como(pg_temp.k('CO'), format('public.recetario_propuestas_publicar(%L::uuid, %L, %L::uuid[])',
  pg_temp.k('L1'), 'prc5a', pg_temp.ids8()))->>'repetido') = 'true'
  and (select count(*) from public.inv_receta_versiones v where v.estado = 'publicada' and v.receta_id in (select pg_temp.k('R' || i) from generate_series(1, 8) i)) = 8);
select pg_temp.r('lista: el lote aparece en «Últimos lotes»', jsonb_array_length(pg_temp.como(pg_temp.k('CO'), $q$public.recetario_propuestas('prc5a', 'enviada')$q$)->'lotes') = 1);

-- 4 · deshacer: vuelve exacto
select pg_temp.r('deshacer: 8 deshechas', (pg_temp.como(pg_temp.k('CO'), format('public.inv_receta_lote_deshacer(%L::uuid)', pg_temp.k('L1')))->>'deshechos')::int = 8);
select pg_temp.r('deshacer: NINGUNA queda con versión vigente', pg_temp.vigentes8() = 0, pg_temp.vigentes8()::text);
select pg_temp.r('deshacer: las revisiones vuelven exactas (estado, versión, lote, quién, contenido)', pg_temp.foto8() = (select foto from _antes));
select pg_temp.r('deshacer: la historia queda (las 8 versiones siguen, retiradas)',
  (select count(*) from public.inv_receta_retiros t join public.inv_receta_versiones v on v.id = t.version_id
    where t.motivo = 'deshacer' and t.anulado_en is null and v.receta_id in (select pg_temp.k('R' || i) from generate_series(1, 8) i)) = 8);

-- 5 · «Sacar de uso» (P10): apaga la receta en el local y descarta la revisión; no publica nada
-- (en dos sentencias: dentro de una sola, la subconsulta de inv_receta_local se evalúa antes que la llamada)
select pg_temp.r('sacar de uso: el contador apaga la receta en el local', not (pg_temp.activar(pg_temp.k('CO'), pg_temp.k('R10'), 'prc5a', false) ? 'error'));
select pg_temp.r('sacar de uso: queda apagada en el local', (select activa from public.inv_receta_local where receta_id = pg_temp.k('R10') and location_id = 'prc5a') = false);
select pg_temp.r('sacar de uso: cierra la revisión (descartada)', (pg_temp.como(pg_temp.k('CO'), format('public.recetario_propuesta_devolver(%L::uuid, %L, true)',
  pg_temp.k('P10'), 'Sacada de uso: el jefe dice que ya no se hace'))->>'estado') = 'descartada');
select pg_temp.r('sacar de uso: no publica nada', not exists (select 1 from public.inv_receta_versiones where receta_id = pg_temp.k('R10')));
select pg_temp.r('sacar de uso: el manager de otro local no puede (42501)', left(pg_temp.activar(pg_temp.k('MA'), pg_temp.k('R10'), 'santa-teresa', false)->>'error', 5) = '42501');

-- 6 · MUTACIÓN: el deshacer que no retira la versión deja alguna vigente → la prueba de arriba tiene que caer
do $mut$
declare d text; v int;
begin
  begin
    select pg_get_functiondef('public.inv_receta_lote_deshacer(uuid)'::regprocedure) into d;
    if position($t$values (v_ver.id, 'deshacer', p_lote, v_uid);$t$ in d) = 0 then raise exception 'MUT-SIN-ANCLA'; end if;
    execute replace(d, $t$insert into public.inv_receta_retiros (version_id, motivo, lote_id, hecho_por) values (v_ver.id, 'deshacer', p_lote, v_uid);$t$, 'null;');
    -- contenido distinto: así son versiones nuevas («publicada»), no «sin cambios» contra las retiradas
    update public.inv_receta_propuestas p set contenido = jsonb_set(p.contenido, '{lineas,0,cantidad}', to_jsonb(999)) where p.id = any (pg_temp.ids8());
    if (pg_temp.como(pg_temp.k('CO'), format('public.recetario_propuestas_publicar(%L::uuid, %L, %L::uuid[])', pg_temp.k('L2'), 'prc5a', pg_temp.ids8()))->>'publicadas')::int <> 8 then
      raise exception 'MUT-NO-PUBLICO';
    end if;
    perform pg_temp.como(pg_temp.k('CO'), format('public.inv_receta_lote_deshacer(%L::uuid)', pg_temp.k('L2')));
    v := pg_temp.vigentes8();
    raise exception 'MUT:%', v;
  exception when others then
    perform pg_temp.r('mutación «el deshacer no retira» muerde (quedan vigentes)', sqlerrm like 'MUT:%' and sqlerrm <> 'MUT:0', sqlerrm);
  end;
end $mut$;
select pg_temp.r('después de la mutación, la función viva quedó igual y nada vigente', (select md5(prosrc) from pg_proc where oid = 'public.inv_receta_lote_deshacer(uuid)'::regprocedure)
  = (select md5_deshacer from _antes) and pg_temp.vigentes8() = 0);

do $fin$
declare t int; b int; malos text; mut text;
begin
  select count(*), count(*) filter (where ok) into t, b from _r5;
  select detalle into mut from _r5 where caso like 'mutación%';
  select string_agg(caso || coalesce(' [' || left(detalle, 300) || ']', ''), ' | ' order by n) into malos from _r5 where not ok;
  raise exception '%', case when t = b then format('PR5-OK %s de %s · mutación muerde (%s) · rollback ok', b, t, mut)
                            else format('PR5-FALLAN %s de %s: %s', t - b, t, malos) end;
end $fin$;
