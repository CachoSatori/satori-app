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
  perform pg_temp.r9('T8 anon sin EXECUTE', not has_function_privilege('anon', 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)', 'execute'));
end $b$;

-- @@299R@@

select pg_temp.r9('R1 rollback: el cuerpo de la 292', (select md5(prosrc) = 'e9fc421e93cfaa0673556b3662069a8b' from pg_proc where oid = 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)'::regprocedure));
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || left(coalesce(det, ''), 300) || ']', ' | ') filter (where not ok) into t, m from _r299;
  if m is null then raise exception '299-OK · pasaron % de %', t, t; else raise exception '299-FALLAN: %', m; end if;
end $fin$;
rollback;
