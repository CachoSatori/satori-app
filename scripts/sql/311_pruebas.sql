-- 311_pruebas · Alérgenos sin confirmar. Usa la siembra ficticia de 292_pruebas.sql (la pega scripts/sql/311_pruebas.py en
-- «-- @@SIEMBRA@@»). Postgres 16 local o STAGING con la 299, en UNA transacción que termina en error y descarta todo. Nunca prod.
-- Resultado: «311-OK …» o «311-FALLAN …». Las mutaciones rompen una función a propósito y exigen que el chequeo deje de pasar.
-- @@SIEMBRA@@
create temp table _r311 (n serial, caso text, ok boolean, det text) on commit drop;
create function pg_temp.t(p text, o boolean, d text default null) returns void language sql as $f$ insert into _r311 (caso, ok, det) values (p, coalesce(o, false), d) $f$;
insert into _k292 (k, id) select x, gen_random_uuid() from unnest(array['N1','N2','N3','N4','N5','P1','P2','P3','X1','X2','X3','X4','X5','X6','X7','MS']) x;
-- MS: manager sin ningún local
insert into auth.users (id, raw_user_meta_data) values (pg_temp.k('MS'), '{"full_name":"Ficticio MS"}');
insert into public.profiles (id, full_name, role, is_active) values (pg_temp.k('MS'), 'Ficticio MS', 'manager', true) on conflict (id) do nothing;
update public.profiles set role = 'manager', is_active = true where id = pg_temp.k('MS');
delete from public.profile_locations where profile_id = pg_temp.k('MS');
insert into public.inv_receta_insumos (id, nombre, unidad_base, alergenos) values
  (pg_temp.k('N1'), 'Ficticio 311 uno', 'g', '{}'), (pg_temp.k('N2'), 'Ficticio 311 dos', 'g', '{soja,gluten}'),
  (pg_temp.k('N3'), 'Ficticio 311 tres', 'g', '{}'), (pg_temp.k('N4'), 'Ficticio 311 cuatro', 'g', '{}'), (pg_temp.k('N5'), 'Ficticio 311 cinco', 'g', '{}');
insert into public.inv_recetas (id, nombre, area, tipo) select pg_temp.k(x), 'Ficticio 311 ' || x, 'cocina', case when x like 'P%' then 'preparacion' else 'plato' end
  from unnest(array['P1','P2','P3','X1','X2','X3','X4','X5','X6','X7']) x;
-- guarda un borrador y lo publica como lo hace la app; devuelve la respuesta o {"error": …}
create function pg_temp.pd(p_u text, p_rec text, p_ale text, p_lin text, p_local text default null, p_desde timestamptz default null) returns jsonb language plpgsql as $f$
declare v jsonb;
begin
  v := pg_temp.c(p_u, format('public.recetario_version_guardar(%L::uuid, %L, null, %L::jsonb, %L::jsonb)', pg_temp.k(p_rec), p_local,
         format('{"rinde_cantidad":1,"rinde_unidad":"kg","alergenos":%s}', p_ale), pg_temp.ids(p_lin)));
  if v ? 'error' then return v; end if;
  return pg_temp.c(p_u, format('public.recetario_version_publicar(%L::uuid, %L::timestamptz)', v #>> '{}', p_desde));
end $f$;
create function pg_temp.conf(p_u text, p_ins text, p_l text, p_antes text default '{}', p_si boolean default true) returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.recetario_insumo_alergenos_confirmar(%L::uuid, %L::text[], %L::text[], %L)', pg_temp.k(p_ins), p_l, p_antes, p_si)) $f$;
create function pg_temp.si(p_ins text) returns boolean language sql as $f$ select (to_jsonb(i)->>'alergenos_revisado_en') is not null from public.inv_receta_insumos i where id = pg_temp.k(p_ins) $f$;
create function pg_temp.ficha(p_rec text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(pg_temp.c('OW', 'public.recetario_alergenos()')->'fichas') x where x->>'receta' = pg_temp.k(p_rec)::text $f$;
create function pg_temp.ins(p_ins text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(pg_temp.c('OW', 'public.recetario_alergenos()')->'insumos') x where x->>'id' = pg_temp.k(p_ins)::text $f$;
-- antes de la 311: una ficha de reventa ya publicada (null) y el problema (vacío se publica como «ninguno»)
select pg_temp.t('A0 antes: «ninguno» se publicaba sin que nadie mirara (la prueba distingue)', (pg_temp.pd('OW', 'X7', '[]', '[{"insumo_id":"{N5}","cantidad":1,"unidad":"g"}]'))->>'resultado' = 'publicada');
select pg_temp.pd('OW', 'X6', 'null', '[{"insumo_id":"{N5}","cantidad":1,"unidad":"g"}]');

-- el caso del verificador del #652: P4 v1 lleva maní; v2 no; v2 se deshace → vale la v1, y «ninguno» se publicaba igual
insert into _k292 (k, id) select x, gen_random_uuid() from unnest(array['P4','P5','X8','X9','N6','N7','LV']) x;
insert into public.inv_receta_insumos (id, nombre, unidad_base, alergenos) values (pg_temp.k('N6'), 'Ficticio 311 seis', 'g', '{mani}'), (pg_temp.k('N7'), 'Ficticio 311 siete', 'g', '{}');
insert into public.inv_recetas (id, nombre, area, tipo) select pg_temp.k(x), 'Ficticio 311 ' || x, 'cocina', case when x like 'P%' then 'preparacion' else 'plato' end from unnest(array['P4','P5','X8','X9']) x;
select pg_temp.pd('OW', 'P4', 'null', '[{"insumo_id":"{N6}","cantidad":1,"unidad":"g"}]');
select pg_temp.pd('OW', 'P4', 'null', '[{"insumo_id":"{N7}","cantidad":1,"unidad":"g"}]');
insert into public.inv_receta_retiros (version_id, motivo, hecho_por) select id, 'deshacer', pg_temp.k('OW') from public.inv_receta_versiones where receta_id = pg_temp.k('P4') and numero = 2;
select pg_temp.t('A00 antes: con la que vale llevando maní, «ninguno» se publicaba (la prueba distingue)', (pg_temp.pd('OW', 'X8', '[]', '[{"subreceta_id":"{P4}","cantidad":1,"unidad":"g"}]'))->>'resultado' = 'publicada');

-- @@311@@

do $a$ declare v jsonb; v_en timestamptz; begin
  perform pg_temp.t('A1 todo lo que existía arranca sin confirmar y conserva su lista', not exists (select 1 from public.inv_receta_insumos where alergenos_revisado_en is not null)
    and (select alergenos = '{soja,gluten}' from public.inv_receta_insumos where id = pg_temp.k('N2')));
  v := pg_temp.ficha('X7'); perform pg_temp.t('A2 lo ya publicado como «ninguno» sigue publicado y ahora falta confirmar', (v->>'publicada')::boolean and not (v->>'confirmada')::boolean and (v->>'faltan')::int = 1 and pg_temp.nver('X7') = 1, v::text);
  v := pg_temp.ficha('X6'); perform pg_temp.t('A3 lo mismo la publicada «por confirmar»', (v->>'publicada')::boolean and not (v->>'confirmada')::boolean, v::text);
  -- quién confirma
  perform pg_temp.t('B1 contador, manager, cocina y sin sesión no confirman', pg_temp.err(pg_temp.conf('CO', 'N1', '{}')) = '42501' and pg_temp.err(pg_temp.conf('MA', 'N1', '{}')) = '42501'
    and pg_temp.err(pg_temp.conf('CK', 'N1', '{}')) = '42501' and pg_temp.err(pg_temp.conf(null, 'N1', '{}')) = '42501' and not pg_temp.si('N1'));
  perform pg_temp.t('B2 nadie escribe la marca directo (ni el owner)', pg_temp.err(pg_temp.c('OW', '(select 1 from public.inv_receta_insumos where alergenos_revisado_en is null limit 1)')) is null
    and not has_table_privilege('authenticated', 'public.inv_receta_insumos', 'update') and not has_column_privilege('authenticated', 'public.inv_receta_insumos', 'alergenos_revisado_en', 'update'));
  perform pg_temp.t('B3 sin lista, con uno que no existe o con un nulo adentro: no confirma', pg_temp.err(pg_temp.conf('OW', 'N1', null)) = '22023' and pg_temp.err(pg_temp.conf('OW', 'N1', '{inventado}')) = '22023'
    and pg_temp.err(pg_temp.conf('OW', 'N1', '{NULL}')) = '22023' and not pg_temp.si('N1'));
  perform pg_temp.t('B4 otra persona cambió la lista: no confirma a ciegas', pg_temp.err(pg_temp.conf('OW', 'N2', '{}', '{}')) = '22023' and not pg_temp.si('N2'));
  v := pg_temp.conf('OW', 'N2', '{gluten,soja}', '{gluten,soja}'); perform pg_temp.t('B5 el owner confirma lo cargado; queda quién y cuándo', pg_temp.si('N2')
    and (select alergenos_revisado_por = pg_temp.k('OW') from public.inv_receta_insumos where id = pg_temp.k('N2')), v::text);
  select alergenos_revisado_en into v_en from public.inv_receta_insumos where id = pg_temp.k('N2');
  v := pg_temp.conf('OW', 'N2', '{gluten,soja}', '{}'); perform pg_temp.t('B6 reintento: «repetido», sin cambiar cuándo', (v->>'repetido')::boolean and (select alergenos_revisado_en = v_en from public.inv_receta_insumos where id = pg_temp.k('N2')), v::text);
  perform pg_temp.t('B7 queda anotado', (select count(*) = 1 from public.inv_receta_insumo_cambios where insumo_id = pg_temp.k('N2') and campo = 'alergenos_revisado' and antes = 'sin confirmar' and hecho_por = pg_temp.k('OW')));
  -- la marca se cae sola
  perform pg_temp.conf('OW', 'N1', '{}');
  perform pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''FICTICIO 311 uno '', ''g'', ''{}'', false)', pg_temp.k('N1')));
  perform pg_temp.t('C1 guardar sin cambiar lista ni nombre conserva la confirmación', pg_temp.si('N1'));
  perform pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''Ficticio 311 otro'', ''g'', ''{}'', true)', pg_temp.k('N1')));
  perform pg_temp.t('C2 cambiar el nombre la quita', not pg_temp.si('N1') and (select nombre = 'Ficticio 311 otro' from public.inv_receta_insumos where id = pg_temp.k('N1')));
  perform pg_temp.conf('OW', 'N1', '{}');
  perform pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''Ficticio 311 otro'', ''g'', ''{mani}'', true)', pg_temp.k('N1')));
  perform pg_temp.t('C3 cambiar la lista por «guardar» la quita', not pg_temp.si('N1') and (select alergenos = '{mani}' from public.inv_receta_insumos where id = pg_temp.k('N1')));
  perform pg_temp.conf('OW', 'N1', '{mani}', '{mani}'); update public.inv_receta_insumos set alergenos = '{}' where id = pg_temp.k('N1');
  perform pg_temp.t('C4 cambiarla con un script también', not pg_temp.si('N1'));
  v := pg_temp.c('CO', 'public.recetario_insumo_guardar(null, ''Ficticio 311 nuevo'', ''g'', ''{huevo}'', true)');
  perform pg_temp.t('C5 crear un ingrediente (con lista y todo) no lo confirma', (select alergenos_revisado_en is null and alergenos = '{huevo}' from public.inv_receta_insumos where id = (v #>> '{}')::uuid), v::text);
  perform pg_temp.conf('OW', 'N1', '{}'); perform pg_temp.conf('OW', 'N1', '{}', '{}', false);
  perform pg_temp.t('C6 «Deshacer» vuelve a sin confirmar', not pg_temp.si('N1'));
end $a$;

do $b$ declare v jsonb; begin
  -- publicar
  v := pg_temp.pd('OW', 'X1', '[]', '[{"insumo_id":"{N3}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.t('D1 «ninguno» con un ingrediente sin confirmar: no se publica y dice cuál', pg_temp.err(v) = 'P0311' and v->>'error' like '%Ficticio 311 tres%' and pg_temp.nver('X1') = 0, v::text);
  v := pg_temp.pd('OW', 'X1', '["gluten","soja"]', '[{"insumo_id":"{N2}","cantidad":1,"unidad":"g"},{"insumo_id":"{N3}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.t('D2 una lista a medias tampoco', pg_temp.err(v) = 'P0311', v::text);
  v := pg_temp.pd('OW', 'X1', 'null', '[{"insumo_id":"{N3}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.t('D3 «por confirmar» se publica como hasta ahora y se lee «falta confirmar»', v->>'resultado' = 'publicada' and not (pg_temp.ficha('X1')->>'confirmada')::boolean, v::text);
  -- adentro de preparaciones: X2 → P1 → P2 → N3
  v := pg_temp.pd('OW', 'X2', '[]', '[{"subreceta_id":"{P1}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.t('D4 una preparación sin escribir frena', pg_temp.err(v) = 'P0311', v::text);
  perform pg_temp.pd('OW', 'P2', 'null', '[{"insumo_id":"{N3}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.pd('OW', 'P1', 'null', '[{"subreceta_id":"{P2}","cantidad":1,"unidad":"g"},{"insumo_id":"{N2}","cantidad":1,"unidad":"g"}]');
  v := pg_temp.pd('OW', 'X2', '["gluten","soja"]', '[{"subreceta_id":"{P1}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.t('D5 sin confirmar dos niveles abajo frena', pg_temp.err(v) = 'P0311' and v->>'error' like '%tres%', v::text);
  perform pg_temp.pd('OW', 'X2', 'null', '[{"subreceta_id":"{P1}","cantidad":1,"unidad":"g"}]');
  v := pg_temp.ficha('X2'); perform pg_temp.t('D6 la lectura dice lo que ya se sabe y que falta', v->'contiene' = '["gluten","soja"]' and (v->>'faltan')::int = 1 and not (v->>'confirmada')::boolean, v::text);
  v := pg_temp.ins('N3'); perform pg_temp.t('D7 cuenta las recetas que lo llevan, también por preparaciones (X1, X2, P1, P2)', (v->>'recetas')::int = 4 and (v->>'publicadas')::int = 4, v::text);
  perform pg_temp.conf('OW', 'N3', '{}');
  v := pg_temp.ficha('X2'); perform pg_temp.t('D8 confirmado el último, la ficha publicada queda confirmada sin publicar de nuevo', (v->>'confirmada')::boolean and pg_temp.nver('X2') = 1, v::text);
  v := pg_temp.pd('OW', 'X2', '["gluten","soja"]', '[{"subreceta_id":"{P1}","cantidad":2,"unidad":"g"}]');
  perform pg_temp.t('D9 con todo confirmado, declarar la lista se publica', v->>'resultado' = 'publicada', v::text);
  v := pg_temp.pd('OW', 'X2', '[]', '[{"subreceta_id":"{P1}","cantidad":3,"unidad":"g"}]');
  perform pg_temp.t('D10 y declarar de menos sigue sin pasar (regla de la 246)', pg_temp.err(v) = '22023', v::text);
  -- preparación con versión que empieza después
  perform pg_temp.pd('OW', 'P3', 'null', '[{"insumo_id":"{N3}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.pd('OW', 'P3', 'null', '[{"insumo_id":"{N4}","cantidad":1,"unidad":"g"}]', null, now() + interval '3 days');
  v := pg_temp.pd('OW', 'X3', '[]', '[{"subreceta_id":"{P3}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.t('D11 mira la versión de la preparación que empieza después', pg_temp.err(v) = 'P0311' and v->>'error' like '%cuatro%', v::text);
  -- variante de un local
  perform pg_temp.pd('OW', 'P2', 'null', '[{"insumo_id":"{N4}","cantidad":1,"unidad":"g"}]', 'p292b');
  v := pg_temp.ficha('X2'); perform pg_temp.t('D12 la variante de un local cuenta para la ficha de la base', not (v->>'confirmada')::boolean and (v->>'faltan')::int = 1, v::text);
  v := pg_temp.pd('OW', 'X4', '["gluten","soja"]', '[{"subreceta_id":"{P1}","cantidad":1,"unidad":"g"}]', 'p292a');
  perform pg_temp.t('D13 la variante de A no mira la de B', v->>'resultado' = 'publicada', v::text);
  -- dudas del jefe
  perform pg_temp.pd('OW', 'X5', 'null', '[{"insumo_id":"{N3}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.t('D14 confirmada antes de la duda', (pg_temp.ficha('X5')->>'confirmada')::boolean);
  insert into public.inv_receta_propuestas (id, receta_id, location_id, area, contenido, accion, empleado_id, perfil_id, ultimo_empleado_id, revisores, revisores_perfil)
    values (pg_temp.k('R9'), pg_temp.k('X5'), 'p292a', 'cocina', '{"lineas":[],"dudas":[{"texto":"No sé qué más lleva"}]}', 'asi_lo_hacemos', pg_temp.k('JC'), pg_temp.k('CK'), pg_temp.k('JC'), array[pg_temp.k('JC')], '{}');
  update public.inv_receta_propuestas set estado = 'publicada', enviado_en = now(), resuelto_por = pg_temp.k('OW'), resuelto_en = now(),
    version_publicada = (select id from public.inv_receta_versiones where receta_id = pg_temp.k('X5') and estado = 'publicada') where id = pg_temp.k('R9');
  v := pg_temp.ficha('X5'); perform pg_temp.t('D15 una ficha publicada con dudas del jefe no queda confirmada', not (v->>'confirmada')::boolean and (v->>'dudas')::boolean, v::text);
  -- borrador y sin escribir nunca quedan confirmados
  perform pg_temp.conf('OW', 'I1', '{}');
  v := pg_temp.ficha('PC'); perform pg_temp.t('D16 un borrador no se da por confirmado aunque lo suyo lo esté', (v->>'faltan')::int = 0 and not (v->>'confirmada')::boolean, v::text);
  v := pg_temp.ficha('SP'); perform pg_temp.t('D17 una sin escribir tampoco', not (v->>'confirmada')::boolean, v::text);
  -- G: la lista sale de lo que vale, y lo publicado se lee siempre al día
  v := pg_temp.ficha('X8'); perform pg_temp.t('G1 lo publicado como «ninguno» con maní adentro ya dice maní', v->'contiene' = '["mani"]' and not (v->>'confirmada')::boolean, v::text);
  perform pg_temp.conf('OW', 'N6', '{mani}', '{mani}'); perform pg_temp.conf('OW', 'N7', '{}');
  v := pg_temp.pd('OW', 'X8', '[]', '[{"subreceta_id":"{P4}","cantidad":2,"unidad":"g"}]');
  perform pg_temp.t('G2 todo confirmado y la última deshecha: «ninguno» no pasa, nombra el maní', pg_temp.err(v) = '22023' and v->>'error' like '%mani%', v::text);
  v := pg_temp.pd('OW', 'X8', '["mani"]', '[{"subreceta_id":"{P4}","cantidad":2,"unidad":"g"}]'); perform pg_temp.t('G3 declarándolo, sí', v->>'resultado' = 'publicada', v::text);
  perform pg_temp.pd('OW', 'P5', 'null', '[{"insumo_id":"{N7}","cantidad":1,"unidad":"g"}]');
  perform pg_temp.pd('OW', 'X9', '[]', '[{"subreceta_id":"{P5}","cantidad":1,"unidad":"g"}]');
  v := pg_temp.ficha('X9'); perform pg_temp.t('G4 publicada con «ninguno» confirmado', (v->>'confirmada')::boolean and v->'contiene' = '[]', v::text);
  perform pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''Ficticio 311 siete'', ''g'', ''{sesamo}'', true)', pg_temp.k('N7')));
  v := pg_temp.ficha('X9'); perform pg_temp.t('G5 cambia el ingrediente de adentro: la publicada dice sésamo y «falta confirmar», sin publicarla de nuevo', not (v->>'confirmada')::boolean and v->'contiene' = '["sesamo"]' and pg_temp.nver('X9') = 1, v::text);
  perform pg_temp.conf('OW', 'N7', '{sesamo}', '{sesamo}');
  v := pg_temp.ficha('X9'); perform pg_temp.t('G6 confirmado el cambio: confirmada con la lista de ahora, no la vieja', (v->>'confirmada')::boolean and v->'contiene' = '["sesamo"]', v::text);
  perform pg_temp.pd('OW', 'P5', 'null', '[{"insumo_id":"{N7}","cantidad":1,"unidad":"g"},{"insumo_id":"{N6}","cantidad":1,"unidad":"g"}]');
  v := pg_temp.ficha('X9'); perform pg_temp.t('G7 cambia la preparación (versión nueva): la publicada suma el maní', v->'contiene' = '["mani","sesamo"]', v::text);
  -- quién lee
  v := pg_temp.c('MA', 'public.recetario_alergenos()'); perform pg_temp.t('E1 el manager y el contador ven y no confirman', not (v->>'puede_confirmar')::boolean and not (pg_temp.c('CO', 'public.recetario_alergenos()')->>'puede_confirmar')::boolean and (pg_temp.c('OW', 'public.recetario_alergenos()')->>'puede_confirmar')::boolean);
  perform pg_temp.t('E2 cocina, manager sin local y sin sesión no la leen', pg_temp.err(pg_temp.c('CK', 'public.recetario_alergenos()')) = '42501' and pg_temp.err(pg_temp.c('MS', 'public.recetario_alergenos()')) = '42501' and pg_temp.err(pg_temp.c(null, 'public.recetario_alergenos()')) = '42501');
  perform pg_temp.t('E3 lo que más recetas lleva, primero', (select bool_and(r >= s) from (select (x.v->>'recetas')::int r, lead((x.v->>'recetas')::int) over (order by x.n) s from jsonb_array_elements(pg_temp.c('OW', 'public.recetario_alergenos()')->'insumos') with ordinality x(v, n)) q where s is not null));
  perform pg_temp.t('E4 los tres ayudantes no se llaman desde afuera', not exists (select 1 from pg_proc where proname like '\_recetario\_alergenos\_%' and proname not in ('_recetario_alergenos_ok') and (has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute')))
    and not has_function_privilege('anon', 'public.recetario_alergenos()', 'execute') and not has_function_privilege('anon', 'public.recetario_insumo_alergenos_confirmar(uuid,text[],text[],boolean)', 'execute'));
end $b$;

-- importar: PZ usa PY (las dos «completas» y con alérgenos revisados en Drive); PY llega después por id
create function pg_temp.lote() returns jsonb language sql as $f$
  select '{"formato":"satori-fichas-2027/v1","glosario":[{"nombre":"Ficticio 311 importado","unidad_base":"g"}],"fichas":[
    {"id_origen":"p311-a","nombre":"Ficticio 311 salsa Z","area":"cocina","tipo":"preparacion","carpeta":"completas","estado":"completa","estado_fuente":"Completa","alergenos_revisados":true,"dudas":[],
     "cabecera":{"rinde_cantidad":1,"rinde_unidad":"kg","alergenos":[]},"lineas":[{"orden":0,"texto":"y","sub":"p311-b","cantidad":10,"unidad":"g","valida":true}]},
    {"id_origen":"p311-b","nombre":"Ficticio 311 salsa Y","area":"cocina","tipo":"preparacion","carpeta":"completas","estado":"completa","estado_fuente":"Completa","alergenos_revisados":true,"dudas":[],
     "cabecera":{"rinde_cantidad":1,"rinde_unidad":"kg","alergenos":[]},"lineas":[{"orden":0,"texto":"i","insumo":"Ficticio 311 importado","cantidad":10,"unidad":"g","valida":true}]}]}'::jsonb $f$;
create function pg_temp.imp() returns jsonb language sql as $f$ select pg_temp.c('OW', format('public.recetario_importar_lote(%L::jsonb)', pg_temp.lote())) $f$;
create function pg_temp.pubs() returns int language sql as $f$ select count(*)::int from public.inv_receta_versiones v join public.inv_recetas r on r.id = v.receta_id where r.id_origen like 'p311-%' and v.estado = 'publicada' $f$;
do $c$ declare v jsonb; begin
  v := pg_temp.imp();
  perform pg_temp.t('F1 importar no confirma ni publica: borradores con la duda, sin perder nada', pg_temp.pubs() = 0 and (v->'resultados'->>'creada')::int = 2 and v->'resultados'->'error' is null
    and not exists (select 1 from public.inv_receta_insumos where nombre = 'Ficticio 311 importado' and alergenos_revisado_en is not null)
    and (select count(*) = 2 from public.inv_receta_versiones w join public.inv_recetas r on r.id = w.receta_id where r.id_origen like 'p311-%' and w.estado = 'borrador')
    and exists (select 1 from public.inv_receta_importacion where id_origen = 'p311-b' and dudas @> '[{"tipo":"alergenos_sin_confirmar"}]'), v::text);
  v := pg_temp.imp(); perform pg_temp.t('F2 otra vez el mismo lote: sin cambios', (v->'resultados'->>'sin_cambios')::int = 2, v::text);
  update _k292 set id = (select id from public.inv_receta_insumos where nombre = 'Ficticio 311 importado') where k = 'P3'; perform pg_temp.conf('OW', 'P3', '{}');
  v := pg_temp.imp(); perform pg_temp.t('F3 confirmado, publica la de adentro; la que la lleva queda en borrador, sin error', pg_temp.pubs() = 1 and v->'resultados'->'error' is null, v::text);
  v := pg_temp.imp(); perform pg_temp.t('F4 y a la siguiente, la otra', pg_temp.pubs() = 2, v::text);
  v := pg_temp.imp(); perform pg_temp.t('F5 y después, sin cambios', (v->'resultados'->>'sin_cambios')::int = 2, v::text);
end $c$;

-- ── Mutaciones: cada chequeo pasa con la función buena y deja de pasar con la rota ──────────────────────────────────
create function pg_temp.mut(p_nombre text, p_sig text, p_viejo text, p_nuevo text, p_chequeo text) returns void language plpgsql as $f$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); v_sano boolean; v_roto boolean;
begin
  v_sano := pg_temp.sin_rastro(p_chequeo);
  if position(p_viejo in v) = 0 then perform pg_temp.t('M ' || p_nombre, false, 'ancla no encontrada'); return; end if;
  begin
    execute replace(v, p_viejo, p_nuevo);
    v_roto := pg_temp.sin_rastro(p_chequeo);
    raise exception 'DESHACER';
  exception when others then
    if sqlerrm <> 'DESHACER' then perform pg_temp.t('M ' || p_nombre, false, sqlerrm); return; end if;
  end;
  perform pg_temp.t('M ' || p_nombre || ' → muerde', v_sano and not coalesce(v_roto, false), format('sano=%s roto=%s', v_sano, v_roto));
end $f$;
update _k292 set id = gen_random_uuid() where k = 'P3';
create function pg_temp.imp_duda() returns boolean language plpgsql as $f$ begin
  perform pg_temp.c('OW', format('public.recetario_importar_lote(%L::jsonb)', replace(replace(pg_temp.lote()::text, 'p311-', 'p311m-'), 'Ficticio 311 importado', 'Ficticio 311 cuatro')));
  return exists (select 1 from public.inv_receta_importacion where id_origen = 'p311m-b' and dudas::text like '%de algún ingrediente%');
end $f$;
insert into public.inv_recetas (id, nombre, area, tipo) values (pg_temp.k('P3'), 'Ficticio 311 P3b', 'cocina', 'preparacion');
do $m$ declare
  pub text := 'public.recetario_version_publicar(uuid,timestamptz)'; fal text := 'public._recetario_alergenos_faltan(uuid[],uuid[],text)';
  ver text := 'public._recetario_alergenos_versiones(uuid,text)'; arb text := 'public._recetario_alergenos_arbol(uuid[],uuid[],text)';
  cam text := 'public._recetario_insumo_cambio()'; con text := 'public.recetario_insumo_alergenos_confirmar(uuid,text[],text[],boolean)';
  lis text := 'public.recetario_alergenos()'; imp text := 'public.recetario_importar_lote(jsonb)';
  directo text := $q$pg_temp.err(pg_temp.pd('OW','X1','[]','[{"insumo_id":"{N4}","cantidad":5,"unidad":"g"}]')) = 'P0311'$q$;
begin
  perform pg_temp.mut('publicar sin el freno', pub, 'if v.alergenos is not null and exists', 'if false and exists', directo);
  perform pg_temp.mut('faltan no mira la marca', fal, 'where i.alergenos_revisado_en is null', 'where false', directo);
  perform pg_temp.mut('faltan solo mira las listas vacías', fal, 'where i.alergenos_revisado_en is null', 'where i.alergenos_revisado_en is null and i.alergenos <> ''{}''', directo);
  perform pg_temp.mut('no baja por las preparaciones', arb, 'a.version_id and l.subreceta_id is not null', 'a.version_id and false', $q$pg_temp.err(pg_temp.pd('OW','X1','["gluten","soja"]','[{"subreceta_id":"{P1}","cantidad":7,"unidad":"g"}]')) = 'P0311'$q$);
  perform pg_temp.mut('una preparación sin escribir no cuenta', arb, 'case when not m.publicada then m.sub end', 'null::uuid', $q$pg_temp.err(pg_temp.pd('OW','X1','[]','[{"subreceta_id":"{P3}","cantidad":7,"unidad":"g"}]')) = 'P0311'$q$);
  perform pg_temp.mut('no mira lo que empieza después', ver, 'v.vigente_desde > now()', 'false', $q$(pg_temp.pd('OW','P3','null','[{"insumo_id":"{N3}","cantidad":1,"unidad":"g"}]') is not null and pg_temp.pd('OW','P3','null','[{"insumo_id":"{N4}","cantidad":1,"unidad":"g"}]',null,now() + interval '2 days') is not null and pg_temp.err(pg_temp.pd('OW','X1','[]','[{"subreceta_id":"{P3}","cantidad":7,"unidad":"g"}]')) = 'P0311')$q$);
  perform pg_temp.mut('no mira las variantes de local', ver, 'where p_local is null and v.receta_id = p_receta', 'where false', $q$not (pg_temp.ficha('X2')->>'confirmada')::boolean$q$);
  perform pg_temp.mut('las dudas del jefe no cuentan', fal, 'jsonb_array_length(coalesce(p.contenido->''dudas'', ''[]''::jsonb)) > 0', 'false', $q$not (pg_temp.ficha('X5')->>'confirmada')::boolean$q$);
  perform pg_temp.mut('un borrador puede salir confirmado', lis, '''confirmada'', v.publicada and', '''confirmada'',', $q$not (pg_temp.ficha('PC')->>'confirmada')::boolean$q$);
  perform pg_temp.mut('la lectura no pide rol', lis, 'v_rol not in (''owner'', ''contador'', ''manager'')', 'false', $q$pg_temp.err(pg_temp.c('CK','public.recetario_alergenos()')) = '42501'$q$);
  perform pg_temp.mut('confirma el contador', con, '<> ''owner''', 'not in (''owner'', ''contador'')', $q$pg_temp.err(pg_temp.conf('CO','N4','{}')) = '42501'$q$);
  perform pg_temp.mut('confirma sin mirar la lista de antes', con, 'if not (v.alergenos <@ p_antes and p_antes <@ v.alergenos)', 'if false', $q$pg_temp.err(pg_temp.conf('OW','N2','{}','{mani}')) = '22023'$q$);
  perform pg_temp.mut('la marca no se cae al cambiar la lista', cam, 'not (new.alergenos <@ old.alergenos and old.alergenos <@ new.alergenos)', 'false', $q$(pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''Ficticio 311 dos'', ''g'', ''{}'', true)', pg_temp.k('N2'))) is not null and not pg_temp.si('N2'))$q$);
  perform pg_temp.mut('ni al cambiar el nombre', cam, 'lower(btrim(new.nombre)) <> lower(btrim(old.nombre))', 'false', $q$(pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''Ficticio 311 zz'', ''g'', ''{gluten,soja}'', true)', pg_temp.k('N2'))) is not null and not pg_temp.si('N2'))$q$);
  perform pg_temp.mut('una versión deshecha cuenta como la que vale', ver, 'public._recetario_vigente(p_receta, loc.l, public._recetario_hoy())',
    '(select z.id from public.inv_receta_versiones z where z.receta_id = p_receta and z.estado = ''publicada'' and z.location_id is not distinct from loc.l order by z.numero desc limit 1)',
    $q$pg_temp.pd('OW','X1','[]','[{"subreceta_id":"{P4}","cantidad":9,"unidad":"g"}]')->>'error' like '%mani%'$q$);
  perform pg_temp.mut('la lectura no suma los ingredientes de ahora', lis, 'select u.receta, unnest(i.alergenos) as a from u', 'select u.receta, null::text as a from u', $q$pg_temp.ficha('X9')->'contiene' = '["mani","sesamo"]'$q$);
  perform pg_temp.mut('importar no mira la marca', imp, 'n.alergenos_revisado_en is null', 'false', 'pg_temp.imp_duda()');
end $m$;

-- ── P2: volumen de prod o más (231 ingredientes, 199 recetas, ~830 líneas, 136 por preparación, hasta 4 niveles) ─────
do $p2$ declare t0 timestamptz; v jsonb; ms1 numeric; ms2 numeric; v_v uuid; begin
  insert into public.inv_receta_insumos (nombre, unidad_base) select 'Ficticio P2 i' || g, 'g' from generate_series(1, 231) g;
  insert into public.inv_recetas (nombre, area, tipo) select 'Ficticio P2 r' || g, 'cocina', case when g <= 77 then 'preparacion' else 'plato' end from generate_series(1, 199) g;
  insert into public.inv_receta_versiones (receta_id, creado_por) select id, pg_temp.k('OW') from public.inv_recetas where nombre like 'Ficticio P2 r%';
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad)
    select v.id, g, (select id from public.inv_receta_insumos where nombre = 'Ficticio P2 i' || (1 + (hashtext(r.nombre || g) & 1023) % 231)), 1, 'g'
      from public.inv_receta_versiones v join public.inv_recetas r on r.id = v.receta_id, generate_series(1, 4) g where r.nombre like 'Ficticio P2 r%';
  insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad)
    select v.id, 10 + g, (select id from public.inv_recetas where nombre = 'Ficticio P2 r' || (case when n.n <= 77 then n.n - 20 * g else 1 + (n.n * g) % 77 end)), 1, 'g'
      from (select r.id, replace(r.nombre, 'Ficticio P2 r', '')::int n from public.inv_recetas r where r.nombre like 'Ficticio P2 r%') n
      join public.inv_receta_versiones v on v.receta_id = n.id, generate_series(1, 2) g where n.n > 77 or n.n - 20 * g > 0;
  analyze public.inv_receta_lineas; analyze public.inv_receta_versiones; analyze public.inv_receta_insumos; analyze public.inv_recetas;
  t0 := clock_timestamp(); v := pg_temp.c('OW', 'public.recetario_alergenos()'); ms1 := extract(epoch from clock_timestamp() - t0) * 1000;
  select id into v_v from public.inv_receta_versiones where receta_id = (select id from public.inv_recetas where nombre = 'Ficticio P2 r199');
  t0 := clock_timestamp(); perform pg_temp.c('OW', format('public.recetario_version_publicar(%L::uuid)', v_v)); ms2 := extract(epoch from clock_timestamp() - t0) * 1000;
  perform pg_temp.t(format('P2 %s ingredientes, %s fichas: leer %s ms (meta 1500), publicar %s ms (meta 300)', jsonb_array_length(v->'insumos'), jsonb_array_length(v->'fichas'), round(ms1), round(ms2)),
    ms1 < 1500 and ms2 < 300 and jsonb_array_length(v->'fichas') >= 199, format('%s / %s ms', round(ms1), round(ms2)));
  raise notice 'P2: leer % ms, publicar % ms, respuesta % KB', round(ms1), round(ms2), length(v::text) / 1024;
end $p2$;

-- @@311R@@

select pg_temp.t('R1 rollback: los cuatro cuerpos de antes, sin funciones ni columnas nuevas, y el registro queda',
  (select count(*) = 4 from pg_proc where (proname, md5(prosrc)) in (('_recetario_alergenos_derivados', 'e72e7d9901cc8df2d47c4608fb2c1722'), ('_recetario_insumo_cambio', '60347f4be1e60b6a2f9bb6f13cc68b49'), ('recetario_version_publicar', '33670582b89651cb1bdc000ea94bf9ae'), ('recetario_importar_lote', '79c26ee4bb43488512581416e3dd4287')))
  and to_regprocedure('public.recetario_alergenos()') is null and not exists (select 1 from information_schema.columns where table_name = 'inv_receta_insumos' and column_name like 'alergenos_rev%')
  and exists (select 1 from public.inv_receta_insumo_cambios where campo = 'alergenos_revisado')
  and has_function_privilege('authenticated', 'public.recetario_version_publicar(uuid,timestamptz)', 'execute') and not has_function_privilege('anon', 'public.recetario_version_publicar(uuid,timestamptz)', 'execute'));
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || left(coalesce(det, ''), 300) || ']', ' | ') filter (where not ok) into t, m from _r311;
  if m is null then raise exception '311-OK · pasaron % de %', t, t; else raise exception '311-FALLAN: %', m; end if;
end $fin$;
