-- 299_pruebas · El owner publica lo que revisó; el contador no (RC-11). Usa la siembra ficticia de 292_pruebas.sql (la pega
-- scripts/sql/299_pruebas.py en «-- @@SIEMBRA@@»). Postgres 16 local o STAGING con la 292, en UNA transacción que termina en error y
-- descarta todo. Nunca prod. Resultado: «299-OK …» o «299-FALLAN …».
-- @@SIEMBRA@@
create temp table _r299 (n serial, caso text, ok boolean, det text) on commit drop;
create function pg_temp.r9(p text, o boolean, d text default null) returns void language sql as $f$ insert into _r299 (caso, ok, det) values (p, coalesce(o, false), d) $f$;
-- el contador también es jefe de Cocina (empleado EC)
select pg_temp.set('EC', '00000000-0000-4000-8299-0000000000e9');
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values (pg_temp.k('EC'), 'Ciro Ficticio', 'cocina', true, 'p292a', pg_temp.k('CO'));
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values (pg_temp.k('EC'), 'p292a', 'cocina', true, pg_temp.k('OW'));
create function pg_temp.revisa(p_u text, p_prop text, p_rec text) returns jsonb language plpgsql as $f$
begin
  perform pg_temp.c(p_u, pg_temp.ids(format('public.recetario_jefe_guardar(null, ''cocina'', null, ''{%s}''::uuid, ''{%s}''::uuid, ''asi_lo_hacemos'', ''{"lineas":[{"insumo_id":"{I1}","cantidad":150,"unidad":"g"}],"rinde":{"cantidad":1,"unidad":"porcion"}}''::jsonb, null, ''p292a'')', p_prop, p_rec)));
  return pg_temp.c(p_u, pg_temp.ids(format('public.recetario_jefe_enviar(null, ''cocina'', null, ''{%s}''::uuid, ''p292a'')', p_prop)));
end $f$;
create function pg_temp.pubv(p_u text, p_lote text, p_ids text[], p_vio jsonb) returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.recetario_propuestas_publicar(%L::uuid, ''p292a'', %L::uuid[], ''corrige_error'', null, %L::jsonb)',
    pg_temp.k(p_lote), (select array_agg(pg_temp.k(x)) from unnest(p_ids) x), p_vio)) $f$;
select pg_temp.revisa('OW', 'R4', 'PS');
select pg_temp.revisa('CO', 'R5', 'SP');
do $a$ declare v jsonb; begin
  perform pg_temp.r9('T0 las dos revisiones quedaron enviadas', (select count(*) = 2 from public.inv_receta_propuestas where id in (pg_temp.k('R4'), pg_temp.k('R5')) and estado = 'enviada'));
  v := pg_temp.pub('OW', 'L1', array['R4']); perform pg_temp.r9('T1 antes: el owner no publica lo suyo (la prueba distingue)', pg_temp.fila(v, 'R4')->>'resultado' = 'la_reviso_quien_publica', v::text);
end $a$;

-- @@299@@

do $b$ declare v jsonb; begin
  v := pg_temp.pub('CO', 'L2', array['R5']); perform pg_temp.r9('T2 el contador sigue sin publicar lo suyo', pg_temp.fila(v, 'R5')->>'resultado' = 'la_reviso_quien_publica' and pg_temp.nver('SP') = 0, v::text);
  v := pg_temp.pub('OW', 'L3', array['R4', 'R5']); perform pg_temp.r9('T3 el owner publica lo suyo y lo del contador, en un lote',
    pg_temp.fila(v, 'R4')->>'resultado' = 'publicada' and pg_temp.fila(v, 'R5')->>'resultado' = 'publicada' and pg_temp.nver('PS') = 1 and pg_temp.nver('SP') = 1, v::text);
  perform pg_temp.r9('T4 rastro: quién revisó y quién publicó', (select resuelto_por = pg_temp.k('OW') and pg_temp.k('EO') = any (revisores) from public.inv_receta_propuestas where id = pg_temp.k('R4')));
  v := pg_temp.pub('OW', 'L3', array['R4', 'R5']); perform pg_temp.r9('T5 el mismo lote otra vez: repetido, sin versión nueva', (v->>'repetido')::boolean and pg_temp.nver('PS') = 1, v::text);
  v := pg_temp.pub('MA', 'L4', array['R4']); perform pg_temp.r9('T6 el manager sigue sin publicar', pg_temp.err(v) = '42501', v::text);
  v := pg_temp.desh('OW', 'L3'); perform pg_temp.r9('T7 «Deshacer» sigue andando', pg_temp.vig('PS', pg_temp.hoy()) is null and v->>'error' is null, v::text);
  perform pg_temp.r9('T8 una sola función, anon sin EXECUTE, authenticated y service_role con', (select count(*) = 1 from pg_proc where proname = 'recetario_propuestas_publicar')
    and not has_function_privilege('anon', 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)', 'execute')
    and has_function_privilege('authenticated', 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)', 'execute')
    and has_function_privilege('service_role', 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)', 'execute'));
  -- lo que se vio: la fecha sale de recetario_propuestas, tal cual la recibe la pantalla
  declare v_vio jsonb; begin
    select jsonb_object_agg(x->>'id', x->>'enviado_en') into v_vio from jsonb_array_elements(pg_temp.c('OW', 'public.recetario_propuestas(''p292a'', ''enviada'')')->'propuestas') x;
    perform pg_temp.r9('T9 la lista trae la fecha de las dos', v_vio ?& array[pg_temp.k('R4')::text, pg_temp.k('R5')::text], v_vio::text);
    -- el jefe reenvía R5 (la hora cambia; adentro de una transacción now() no se mueve: se corre a mano)
    update public.inv_receta_propuestas set enviado_en = enviado_en + interval '1 microsecond' where id = pg_temp.k('R5');
    v := pg_temp.pubv('OW', 'L5', array['R4', 'R5'], v_vio);
    perform pg_temp.r9('T10 la reenviada no se publica («cambio_despues») y la otra sí', pg_temp.fila(v, 'R5')->>'resultado' = 'cambio_despues'
      and pg_temp.fila(v, 'R4')->>'resultado' in ('publicada', 'sin_cambios') and (select estado = 'enviada' from public.inv_receta_propuestas where id = pg_temp.k('R5')), v::text);
    v := pg_temp.pubv('OW', 'L6', array['R5'], '{}'); perform pg_temp.r9('T11 con la lista de vistas pero sin esa ficha: no se publica', pg_temp.fila(v, 'R5')->>'resultado' = 'cambio_despues', v::text);
    v := pg_temp.pub('OW', 'L7', array['R5'], 'corrige_error'); perform pg_temp.r9('T12 una app vieja (sin p_vistas) sigue publicando', pg_temp.fila(v, 'R5')->>'resultado' in ('publicada', 'sin_cambios'), v::text);
  end;
end $b$;

-- @@299R@@

select pg_temp.r9('R1 rollback: el cuerpo de la 292, una sola función y los permisos de antes', (select count(*) = 1 and min(md5(prosrc)) = 'e9fc421e93cfaa0673556b3662069a8b'
  and bool_and(has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')) from pg_proc where proname = 'recetario_propuestas_publicar'));
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || left(coalesce(det, ''), 300) || ']', ' | ') filter (where not ok) into t, m from _r299;
  if m is null then raise exception '299-OK · pasaron % de %', t, t; else raise exception '299-FALLAN: %', m; end if;
end $fin$;
rollback;
