-- 311_pruebas · Alérgenos: todo lo conocido, y nunca una afirmación de que algo no tiene. Usa la siembra ficticia de 292_pruebas.sql (la
-- pega scripts/sql/311_pruebas.py en «-- @@SIEMBRA@@»). Postgres 16 local, en UNA transacción que termina en error y descarta todo. Nunca
-- prod. Resultado: «311-OK …» o «311-FALLAN …». Las mutaciones rompen una función a propósito y exigen que el chequeo deje de pasar.
-- @@SIEMBRA@@
create temp table _r311 (n serial, caso text, ok boolean, det text) on commit drop;
create function pg_temp.t(p text, o boolean, d text default null) returns void language sql as $f$ insert into _r311 (caso, ok, det) values (p, coalesce(o, false), d) $f$;
insert into _k292 (k, id) select x, gen_random_uuid() from unnest(array['N1','N2','N3','N4','N5','S1','S2','S3','X1','X2','X3','X4','X5','X6','CB','MS','RQ','RT']) x;
insert into auth.users (id, raw_user_meta_data) values (pg_temp.k('MS'), '{"full_name":"Ficticio MS"}');   -- manager sin local
insert into public.profiles (id, full_name, role, is_active) values (pg_temp.k('MS'), 'Ficticio MS', 'manager', true) on conflict (id) do nothing;
update public.profiles set role = 'manager', is_active = true where id = pg_temp.k('MS');
delete from public.profile_locations where profile_id = pg_temp.k('MS');
insert into public.inv_receta_insumos (id, nombre, unidad_base, alergenos) values
  (pg_temp.k('N1'), 'Ficticio 311 uno', 'g', '{}'), (pg_temp.k('N2'), 'Ficticio 311 dos', 'g', '{soja}'), (pg_temp.k('N3'), 'Ficticio 311 tres', 'g', '{mani}'),
  (pg_temp.k('N4'), 'Ficticio 311 fideos noodles', 'g', '{}'), (pg_temp.k('N5'), 'Ficticio 311 cinco', 'g', '{apio}');
insert into public.inv_recetas (id, nombre, area, tipo) select pg_temp.k(x), 'Ficticio 311 ' || x, 'cocina', case when x like 'S%' then 'preparacion' else 'plato' end
  from unnest(array['S1','S2','S3','X1','X2','X3','X4','X5','X6','CB']) x;
-- guarda (y publica, si p_pub) una ficha como lo hace la app; devuelve la respuesta o {"error": …}
create function pg_temp.pt(p_rec text, p_cab text, p_lin text, p_u text default 'OW', p_local text default null, p_pub boolean default true, p_desde timestamptz default null) returns jsonb language plpgsql as $f$
declare v jsonb := pg_temp.c(p_u, format('public.recetario_version_guardar(%L::uuid, %L, null, %L::jsonb, %L::jsonb)', pg_temp.k(p_rec), p_local,
  '{"rinde_cantidad":1,"rinde_unidad":"kg"}'::jsonb || p_cab::jsonb, pg_temp.ids(p_lin)));
begin
  if v ? 'error' or not p_pub then return v; end if;
  return pg_temp.c(p_u, format('public.recetario_version_publicar(%L::uuid, %L::timestamptz)', v #>> '{}', p_desde));
end $f$;
create function pg_temp.dir(p_sql text) returns jsonb language plpgsql as $f$ begin execute p_sql; return '{}'; exception when others then return jsonb_build_object('error', sqlstate || ':' || sqlerrm); end $f$;
create function pg_temp.un(p_ins text) returns text language sql as $f$ select format('{"insumo_id":"{%s}","cantidad":1,"unidad":"g"}', p_ins) $f$;
create function pg_temp.sub(p_rec text) returns text language sql as $f$ select format('{"subreceta_id":"{%s}","cantidad":1,"unidad":"g"}', p_rec) $f$;

-- @@311@@

-- lo que ve la pantalla de una ficha o un ingrediente
create function pg_temp.it(p_k text, p_u text default 'OW') returns jsonb language plpgsql as $f$
begin return (select x from jsonb_array_elements(pg_temp.c(p_u, 'public.recetario_alergenos()')->'items') x where x->>'id' = pg_temp.k(p_k)::text); end $f$;
create function pg_temp.lleva(p_k text) returns text language plpgsql as $f$ begin return (select string_agg(x, ',') from jsonb_array_elements_text(nullif(pg_temp.it(p_k)->'lleva', 'null')) x); end $f$;
create function pg_temp.nombran(p_k text) returns text language plpgsql as $f$ begin return (select string_agg(x, ',') from jsonb_array_elements_text(nullif(pg_temp.it(p_k)->'nombran', 'null')) x); end $f$;
create function pg_temp.sumar(p_u text, p_tipo text, p_k text, p_l text) returns jsonb language sql as $f$ select pg_temp.c(p_u, format('public.recetario_alergenos_sumar(%L, %L::uuid, %L::text[])::text', p_tipo, pg_temp.k(p_k), p_l)) $f$;
create function pg_temp.quitar(p_u text, p_k text, p_a text, p_huella text default null) returns jsonb language plpgsql as $f$
declare i jsonb := pg_temp.it(p_k); begin return pg_temp.c(p_u, format('public.recetario_alergenos_quitar(%L::bigint, %L, %L)::text',
  coalesce((select x->>'id' from jsonb_array_elements(nullif(i->'sumados', 'null')) x where x->>'alergeno' = p_a), '-1'), p_a, coalesce(p_huella, i->>'huella'))); end $f$;

do $a$ declare v jsonb; h text; begin
  -- nunca una afirmación de que no tiene
  v := pg_temp.pt('X1', '{"alergenos":[]}', '[' || pg_temp.un('N1') || ']');
  perform pg_temp.t('A1 una lista vacía al guardar queda en null, y publicar no pide nada', v->>'resultado' = 'publicada' and not exists (select 1 from public.inv_receta_versiones where alergenos = '{}'), v::text);
  v := pg_temp.it('X1'); perform pg_temp.t('A2 sin nada conocido la base devuelve null, no una lista vacía', v ? 'lleva' and v->'lleva' = 'null' and v->'nombran' = 'null', v::text);
  v := pg_temp.c('OW', 'public.recetario_alergenos()'); perform pg_temp.t('A3 en ninguna parte de la respuesta hay una lista vacía ni un «ninguno», y el aviso va siempre',
    v::text not like '%[]%' and v::text !~* 'ningun|no tiene|sin al[eé]rgen' and v->>'aviso' = 'Ante una alergia, consultar con cocina.', left(v::text, 200));
  perform pg_temp.t('A4 sumar una lista vacía, nula o inventada no se puede', pg_temp.err(pg_temp.sumar('OW', 'ficha', 'X1', '{}')) = '22023' and pg_temp.err(pg_temp.sumar('OW', 'ficha', 'X1', null)) = '22023'
    and pg_temp.err(pg_temp.sumar('OW', 'ficha', 'X1', '{inventado}')) = '22023' and pg_temp.err(pg_temp.sumar('OW', 'ficha', 'X1', '{NULL}')) = '22023');
  -- (1) lo sumado en una salsa sube al plato y al combo
  perform pg_temp.pt('S2', '{}', '[' || pg_temp.un('N1') || ']'); perform pg_temp.pt('S1', '{}', '[' || pg_temp.sub('S2') || ',' || pg_temp.un('N2') || ']');
  perform pg_temp.pt('X2', '{"rinde_unidad":"porcion"}', '[' || pg_temp.sub('S1') || ']');
  v := pg_temp.pt('CB', '{"rinde_unidad":"porcion"}', '[' || pg_temp.un('N1') || ']', p_pub => false);
  update public.inv_receta_lineas set insumo_id = null, subreceta_id = pg_temp.k('X2'), unidad = 'porcion' where version_id = (v #>> '{}')::uuid;      -- combo: un plato que lleva otro (312)
  perform pg_temp.t('B1 antes: lleva solo la soja del ingrediente de adentro', pg_temp.lleva('X2') = 'soja' and pg_temp.lleva('CB') = 'soja', pg_temp.lleva('X2'));
  v := pg_temp.sumar('OW', 'ficha', 'S2', '{sesamo}'); perform pg_temp.t('B2 lo sumado en la salsa de más abajo sube a la otra, al plato y al combo', pg_temp.lleva('S1') = 'sesamo,soja' and pg_temp.lleva('X2') = 'sesamo,soja' and pg_temp.lleva('CB') = 'sesamo,soja', v::text);
  perform pg_temp.sumar('OW', 'ingrediente', 'N1', '{huevo}'); perform pg_temp.t('B3 y lo sumado en un ingrediente, a todo lo que lo lleva', pg_temp.lleva('N1') = 'huevo' and pg_temp.lleva('CB') = 'huevo,sesamo,soja' and pg_temp.lleva('X1') = 'huevo');
  -- (2) al reabrir aparece marcado
  v := pg_temp.it('S2'); perform pg_temp.t('B4 al reabrir, lo sumado viene marcado como sumado a mano', v->'sumados'->0->>'alergeno' = 'sesamo' and (v->'sumados'->0->>'id') is not null and jsonb_array_length(v->'sumados') = 1, v::text);
  perform pg_temp.pt('S2', '{"notas":"versión dos"}', '[' || pg_temp.un('N1') || ']'); perform pg_temp.t('B5 y sigue después de publicar otra versión', pg_temp.lleva('CB') = 'huevo,sesamo,soja');
  v := pg_temp.sumar('OW', 'ficha', 'S2', '{sesamo}'); perform pg_temp.t('B6 sumarlo de nuevo no lo duplica', (select count(*) = 1 from public.inv_receta_alergenos_sumados where receta_id = pg_temp.k('S2')), v::text);
  -- (3) lo que avisó el jefe, con la duda abierta o resuelta
  perform pg_temp.pt('X3', '{}', '[' || pg_temp.un('N5') || ']');
  perform pg_temp.guardar('DC', 'cocina', 'JC', 'RQ', 'X3', 'asi_lo_hacemos', '{"lineas":[' || pg_temp.un('N5') || ',' || pg_temp.un('N3') || '],"nota":"también mostaza","dudas":[{"texto":"¿La salsa lleva camarón?"}]}');
  perform pg_temp.t('C1 guardado sin enviar no cuenta', pg_temp.lleva('X3') = 'apio', pg_temp.lleva('X3'));
  perform pg_temp.enviar('DC', 'cocina', 'JC', 'RQ'); perform pg_temp.t('C2 enviado: suma su ingrediente, su nota y su duda', pg_temp.lleva('X3') = 'apio,crustaceos,mani,mostaza', pg_temp.lleva('X3'));
  v := pg_temp.pub('OW', 'L1', array['RQ'], 'corrige_error'); perform pg_temp.pt('X3', '{}', '[' || pg_temp.un('N5') || ']');
  perform pg_temp.t('C3 publicado, y publicada otra versión después: lo que avisó sigue', pg_temp.lleva('X3') = 'apio,crustaceos,mostaza', pg_temp.lleva('X3') || v::text);
  perform pg_temp.guardar('DC', 'cocina', 'JC', 'RT', 'X1', 'asi_lo_hacemos', '{"lineas":[' || pg_temp.un('N3') || ']}'); perform pg_temp.enviar('DC', 'cocina', 'JC', 'RT');
  perform pg_temp.t('C4 enviado sobre otra', pg_temp.lleva('X1') = 'huevo,mani'); perform pg_temp.c('OW', format('public.recetario_propuesta_devolver(%L::uuid, ''No va'', true)', pg_temp.k('RT')));
  perform pg_temp.t('C5 descartado, deja de contar', pg_temp.lleva('X1') = 'huevo');
  -- (4) variantes, borradores y versiones: lo que vale, no lo deshecho
  perform pg_temp.pt('S3', '{}', '[' || pg_temp.un('N5') || ']'); perform pg_temp.pt('X4', '{}', '[' || pg_temp.sub('S3') || ']');
  v := pg_temp.pt('S3', '{}', '[' || pg_temp.un('N3') || ']', 'MB', 'p292b', false); perform pg_temp.t('D1 el borrador de la variante de un local suma', pg_temp.lleva('X4') = 'apio,mani', v::text);
  perform pg_temp.pt('S3', '{}', '[' || pg_temp.un('N2') || ']', p_desde => now() + interval '3 days'); perform pg_temp.t('D2 y la versión que empieza después', pg_temp.lleva('X4') = 'apio,mani,soja', pg_temp.lleva('X4'));
  perform pg_temp.pt('X5', '{}', '[' || pg_temp.un('N3') || ']'); perform pg_temp.pt('X5', '{}', '[' || pg_temp.un('N5') || ']');
  insert into public.inv_receta_retiros (version_id, motivo, hecho_por) select id, 'deshacer', pg_temp.k('OW') from public.inv_receta_versiones where receta_id = pg_temp.k('X5') and numero = 2;
  perform pg_temp.t('D3 con la última deshecha vale la anterior, con su maní', pg_temp.lleva('X5') = 'mani', pg_temp.lleva('X5'));
  -- (5) los textos y los nombres de ingredientes, aparte
  perform pg_temp.pt('X6', '{"pasos":[{"texto":"Mezclar.\najonjolí al servir"}],"pcc":[{"texto":"No mezclar con prawn"}],"notas":"Wasabi aparte"}', '[' || pg_temp.un('N4') || ',{"insumo_id":"{N2}","cantidad":1,"unidad":"g","nota":"soya oscura"}]');
  perform pg_temp.t('E1 pasos, «Cuidado», notas y nombre del ingrediente; sin repetir lo que ya lleva', pg_temp.nombran('X6') = 'crustaceos,gluten,mostaza,sesamo' and pg_temp.lleva('X6') = 'soja', pg_temp.nombran('X6'));
  perform pg_temp.t('E2 el ingrediente también dice lo que nombra', pg_temp.nombran('N4') = 'gluten' and pg_temp.lleva('N4') is null);
  perform pg_temp.t('E3 palabras nuevas', public._recetario_alergenos_palabras('ostión') = '{moluscos}' and public._recetario_alergenos_palabras('Kanikama') = '{crustaceos,pescado}' and public._recetario_alergenos_palabras('dorado EMPANIZADO') = '{gluten,pescado}'
    and public._recetario_alergenos_palabras('wasabi') = '{mostaza}' and public._recetario_alergenos_palabras('noodles, prawns') = '{crustaceos,gluten}');
  perform pg_temp.t('E4 no se limpia nada: lo que podría ser de verdad se muestra', public._recetario_alergenos_palabras('soya clara') = '{huevo,soja}' and public._recetario_alergenos_palabras('cerveza clara') = '{gluten,huevo}'
    and public._recetario_alergenos_palabras('mayo 30 g') = '{huevo}' and public._recetario_alergenos_palabras('leche de coco, nuez moscada') = '{frutos_de_cascara,lacteos}');
  perform pg_temp.t('E5 wantán, salsa inglesa, hoisin, tilapia, bacalao y mascarpone', public._recetario_alergenos_palabras('Wantán') = '{gluten}' and public._recetario_alergenos_palabras('salsa inglesa') = '{gluten,pescado,soja}'
    and public._recetario_alergenos_palabras('hoisin') = '{gluten,sesamo,soja}' and public._recetario_alergenos_palabras('tilapia') = '{pescado}' and public._recetario_alergenos_palabras('bacalao') = '{pescado}' and public._recetario_alergenos_palabras('mascarpone') = '{lacteos}');
  -- lo que la importación dejó afuera: PA lleva I1 e I2 y tiene una línea afuera; el combo CI, dos piezas sin cargar
  update public.inv_receta_importacion set fuente = '{"lineas":[{"orden":0,"texto":"Arroz","insumo":"Ficticio 292 arroz","valida":true},{"orden":2,"texto":"tofu firme","insumo":null,"valida":false}]}' where receta_id = pg_temp.k('PA');
  update public.inv_recetas set id_origen = 'p311-x5' where id = pg_temp.k('X5');
  update public.inv_receta_importacion set dudas = '[{"tipo":"insumo_fuera_glosario","linea":1,"detalle":"base: x"}]', fuente = '{"lineas":[{"orden":0,"texto":"Pieza uno","sub":"p311-x5","valida":false},{"orden":1,"texto":"Pieza dos","insumo":"ficticio 311 DOS","valida":true},{"orden":2,"texto":"entró con gluten","valida":true}]}' where receta_id = pg_temp.k('PC');
  perform pg_temp.t('E6 una línea que no entró: su texto', pg_temp.nombran('PA') = 'soja', pg_temp.nombran('PA'));
  perform pg_temp.t('E7 y lo que lleva la ficha o el ingrediente que nombra; la que sí entró no se cuenta dos veces', pg_temp.lleva('PC') = 'mani,soja' and pg_temp.nombran('PC') is null, pg_temp.lleva('PC') || coalesce(pg_temp.nombran('PC'), ''));
  insert into _k292 (k, id) values ('X8', gen_random_uuid()); insert into public.inv_recetas (id, nombre, area, tipo) values (pg_temp.k('X8'), 'Ficticio 311 X8', 'cocina', 'plato');
  perform pg_temp.pt('X8', '{}', '[' || pg_temp.sub('SP') || ']');
  insert into public.inv_receta_importacion (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente, resultado, corrida_id)
    values (pg_temp.k('SP'), 'p311-sp', false, 'x', 'por_completar', '[]', '{"lineas":[{"orden":0,"texto":"queso crema","valida":false}]}', 'creada', (select max(id) from public.inv_receta_import_corridas));
  perform pg_temp.t('E8 también la de una preparación de adentro, aunque no esté escrita', pg_temp.nombran('X8') = 'lacteos', pg_temp.nombran('X8'));
  -- sacar: solo lo sumado a mano, diciendo cuál, con la pantalla al día
  perform pg_temp.t('F1 lo que viene de un ingrediente no se saca', pg_temp.err(pg_temp.quitar('OW', 'N2', 'soja')) = '22023' and pg_temp.lleva('N2') = 'soja');
  perform pg_temp.t('F2 si dice otro del que es, tampoco', pg_temp.err(pg_temp.c('OW', format('public.recetario_alergenos_quitar(%L::bigint, ''mani'', %L)::text', pg_temp.it('S2')->'sumados'->0->>'id', pg_temp.it('S2')->>'huella'))) = '22023');
  h := pg_temp.it('S2')->>'huella'; perform pg_temp.sumar('OW', 'ficha', 'S2', '{lacteos}');
  perform pg_temp.t('F3 desde una pantalla vieja se rechaza', pg_temp.err(pg_temp.quitar('OW', 'S2', 'sesamo', h)) = '22023' and pg_temp.lleva('S2') = 'huevo,lacteos,sesamo');
  v := pg_temp.quitar('OW', 'S2', 'sesamo'); perform pg_temp.t('F4 con la pantalla al día saca ese y solo ese, y baja del combo', not coalesce(v ? 'error', false) and pg_temp.lleva('S2') = 'huevo,lacteos' and pg_temp.lleva('CB') = 'huevo,lacteos,soja', v::text);
  perform pg_temp.t('F5 no se borra ni se cambia por atrás', pg_temp.err(pg_temp.dir('delete from public.inv_receta_alergenos_sumados')) = '42501' and pg_temp.err(pg_temp.dir('update public.inv_receta_alergenos_sumados set alergeno = ''apio''')) = '42501' );
  -- la tablet del jefe: lo mismo que ve gerencia, de su área y solo con su credencial
  v := pg_temp.c(null, format('public.recetario_alergenos_jefe(%L, ''cocina'', %L::uuid)', pg_temp.cred('DC'), pg_temp.k('JC')));
  perform pg_temp.t('G1 el jefe ve lo mismo que gerencia', (select x->'lleva' = pg_temp.it('CB')->'lleva' and x->'nombran' = pg_temp.it('CB')->'nombran' from jsonb_array_elements(v) x where x->>'id' = pg_temp.k('CB')::text)
    and v::text not like '%[]%', left(v::text, 300));
  perform pg_temp.t('G2 solo su área', not exists (select 1 from jsonb_array_elements(v) x where x->>'id' = pg_temp.k('PB')::text) and exists (select 1 from jsonb_array_elements(v) x where x->>'id' = pg_temp.k('PS')::text));
  perform pg_temp.t('G3 sin credencial, revocada, de otra área o sin ser jefe: no', pg_temp.err(pg_temp.c(null, 'public.recetario_alergenos_jefe(null, ''cocina'')')) = '42501' and pg_temp.err(pg_temp.c(null, format('public.recetario_alergenos_jefe(%L, ''cocina'', %L::uuid)', pg_temp.cred('DR'), pg_temp.k('JC')))) = '42501'
    and pg_temp.err(pg_temp.c(null, format('public.recetario_alergenos_jefe(%L, ''barra'', %L::uuid)', pg_temp.cred('DC'), pg_temp.k('JB')))) = '42501' and pg_temp.err(pg_temp.c(null, format('public.recetario_alergenos_jefe(%L, ''cocina'', %L::uuid)', pg_temp.cred('DC'), pg_temp.k('EN')))) = '42501');
  -- quién
  perform pg_temp.t('H1 suma y saca solo el owner', not exists (select 1 from unnest(array['CO', 'MA', 'CK', null]) u where pg_temp.err(pg_temp.sumar(u, 'ficha', 'X1', '{mani}')) is distinct from '42501'
    or pg_temp.err(pg_temp.quitar(u, 'S2', 'lacteos')) is distinct from '42501'));
  perform pg_temp.t('H2 leen los tres de gerencia; cocina, manager sin local y sin sesión, no', pg_temp.it('X1', 'CO') is not null and pg_temp.it('X1', 'MA') is not null and pg_temp.c('MA', 'public.recetario_alergenos()')->'puede_sumar' = 'false'
    and pg_temp.err(pg_temp.c('CK', 'public.recetario_alergenos()')) = '42501' and pg_temp.err(pg_temp.c('MS', 'public.recetario_alergenos()')) = '42501' and pg_temp.err(pg_temp.c(null, 'public.recetario_alergenos()')) = '42501');
  perform pg_temp.t('H3 tablas y ayudantes cerrados', not exists (select 1 from pg_proc where proname like '\_recetario\_alergenos\_%' and proname not in ('_recetario_alergenos_ok') and (has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute')))
    and not has_table_privilege('authenticated', 'public.inv_receta_alergenos_sumados', 'select,insert,update,delete') and not has_table_privilege('anon', 'public.inv_receta_alergenos_sumados', 'select,insert,update,delete'));
  perform pg_temp.t('H4 publicar e importar son los de antes', (select count(*) = 4 from pg_proc where (proname, md5(prosrc)) in (('_recetario_insumo_cambio', '60347f4be1e60b6a2f9bb6f13cc68b49'), ('recetario_version_publicar', '33670582b89651cb1bdc000ea94bf9ae'),
    ('recetario_importar_lote', '79c26ee4bb43488512581416e3dd4287'), ('_recetario_alergenos_derivados', 'e72e7d9901cc8df2d47c4608fb2c1722'))));
end $a$;

-- ── Mutaciones ──────────────────────────────────────────────────────────────────────────────────────────────────────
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
create function pg_temp.sin_vacias() returns boolean language plpgsql as $f$ begin return not exists (select 1 from public.inv_receta_versiones where alergenos = '{}'); end $f$;
create function pg_temp.jefe_no_ve(p_k text) returns boolean language plpgsql as $f$ begin return not exists (select 1 from jsonb_array_elements(pg_temp.c(null, format('public.recetario_alergenos_jefe(%L, ''cocina'', %L::uuid)', pg_temp.cred('DC'), pg_temp.k('JC')))) x where x->>'id' = pg_temp.k(p_k)::text); end $f$;
do $m$ declare e text := 'public._recetario_alergenos_estado()'; q text := 'public.recetario_alergenos_quitar(bigint,text,text)'; begin
  perform pg_temp.mut('(1) lo sumado en una ficha no cuenta', e, 'where s.receta_id is not null and s.quitado_en is null', 'where false', $q$pg_temp.lleva('CB') = 'huevo,lacteos,soja'$q$);
  perform pg_temp.mut('(1) no sube al combo', e, 'join lin on lin.receta = a.receta where lin.subreceta_id is not null', 'join lin on lin.receta = a.receta where false', $q$pg_temp.lleva('CB') = 'huevo,lacteos,soja'$q$);
  perform pg_temp.mut('(2) al reabrir no viene marcado', 'public.recetario_alergenos()', 'where coalesce(s.receta_id, s.insumo_id) = e.id', 'where false', $q$pg_temp.it('S2')->'sumados'->0->>'alergeno' = 'lacteos'$q$);
  perform pg_temp.mut('(3) la duda resuelta se olvida', e, 'p.estado <> ''descartada''', 'p.estado not in (''descartada'', ''publicada'')', $q$pg_temp.lleva('X3') = 'apio,crustaceos,mostaza'$q$);
  perform pg_temp.mut('(4) no mira borradores', e, 'v.estado in (''borrador'', ''propuesta'')', 'false', $q$pg_temp.lleva('X4') = 'apio,mani,soja'$q$);
  perform pg_temp.mut('(4) no mira lo que empieza después', e, 'v.vigente_desde > now()', 'false', $q$pg_temp.lleva('X4') = 'apio,mani,soja'$q$);
  perform pg_temp.mut('(4) una deshecha cuenta como la que vale', e, 'public._recetario_vigente(r.id, loc.l, public._recetario_hoy())', '(select z.id from public.inv_receta_versiones z where z.receta_id = r.id and z.estado = ''publicada'' order by z.numero desc limit 1)', $q$pg_temp.lleva('X5') = 'mani'$q$);
  perform pg_temp.mut('(5) no mira los nombres de ingredientes', e, 'select lin.receta, unnest(ing.palabras)', 'select lin.receta, null::text', $q$pg_temp.nombran('X6') = 'crustaceos,gluten,mostaza,sesamo'$q$);
  perform pg_temp.mut('(5) no mira los pasos', e, 'v.pasos || v.pcc', 'v.pcc', $q$pg_temp.nombran('X6') = 'crustaceos,gluten,mostaza,sesamo'$q$);
  perform pg_temp.mut('una lista vacía se guarda', 'public._recetario_alergenos_sin_vacia()', 'if new.alergenos = ''{}''', 'if false', $q$(pg_temp.pt('X1','{"alergenos":[]}','[{"insumo_id":"{N1}","cantidad":3,"unidad":"g"}]') is not null and pg_temp.sin_vacias())$q$);
  perform pg_temp.mut('se saca desde una pantalla vieja', q, 'and e.huella = p_huella', '', $q$pg_temp.err(pg_temp.quitar('OW','S2','lacteos','vieja')) = '22023'$q$);
  perform pg_temp.mut('se saca sin decir cuál', q, 'or s.alergeno is distinct from p_alergeno', '', $q$pg_temp.err(pg_temp.c('OW', format('public.recetario_alergenos_quitar(%L::bigint, ''mani'', %L)::text', pg_temp.it('S2')->'sumados'->0->>'id', pg_temp.it('S2')->>'huella'))) = '22023'$q$);
  perform pg_temp.mut('(2) limpia «clara»', 'public._recetario_alergenos_palabras(text)', 'translate(lower(normalize(coalesce(p_texto, ''''))),', 'translate(regexp_replace(lower(normalize(coalesce(p_texto, ''''))), ''(soya|cerveza) clara'', '''', ''g''),', $q$public._recetario_alergenos_palabras('soya clara') @> '{soja}'$q$);
  perform pg_temp.mut('(4) no mira lo que no entró', e, 'where x->>''valida'' is distinct from ''true''', 'where false', $q$pg_temp.nombran('PA') = 'soja'$q$);
  perform pg_temp.mut('(4) ni las piezas de un combo', e, 'on s.id_origen = x->>''sub''', 'on false', $q$pg_temp.lleva('PC') = 'mani,soja'$q$);
  perform pg_temp.mut('el jefe ve otra área', 'public.recetario_alergenos_jefe(text,text,uuid,text)', 'and public._recetario_area_jefe(r.area) = p_area', '', $q$pg_temp.jefe_no_ve('PB')$q$);
  perform pg_temp.mut('suma el contador', 'public._recetario_alergenos_solo_owner()', '<> ''owner''', 'not in (''owner'', ''contador'')', $q$pg_temp.err(pg_temp.sumar('CO','ficha','X1','{mani}')) = '42501'$q$);
end $m$;

-- ── P2: volumen de prod o más, con textos ───────────────────────────────────────────────────────────────────────────
do $p2$ declare t0 timestamptz; v jsonb; ms numeric; begin
  insert into public.inv_receta_insumos (nombre, unidad_base) select 'Ficticio P2 i' || g, 'g' from generate_series(1, 231) g;
  insert into public.inv_recetas (nombre, area, tipo) select 'Ficticio P2 r' || g, 'cocina', case when g <= 77 then 'preparacion' else 'plato' end from generate_series(1, 199) g;
  insert into public.inv_receta_versiones (receta_id, creado_por, pasos, notas) select id, pg_temp.k('OW'), (select jsonb_agg(jsonb_build_object('texto', repeat('Cortar en láminas finas y reservar en frío. ', 4))) from generate_series(1, 6)),
    repeat('Nota larga de la ficha. ', 20) from public.inv_recetas where nombre like 'Ficticio P2 r%';
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad)
    select v.id, g, (select id from public.inv_receta_insumos where nombre = 'Ficticio P2 i' || (1 + (hashtext(r.nombre || g) & 1023) % 231)), 1, 'g'
      from public.inv_receta_versiones v join public.inv_recetas r on r.id = v.receta_id, generate_series(1, 4) g where r.nombre like 'Ficticio P2 r%';
  insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad)
    select v.id, 10 + g, (select id from public.inv_recetas where nombre = 'Ficticio P2 r' || (case when n.n <= 77 then n.n - 20 * g else 1 + (n.n * g) % 77 end)), 1, 'g'
      from (select r.id, replace(r.nombre, 'Ficticio P2 r', '')::int n from public.inv_recetas r where r.nombre like 'Ficticio P2 r%') n
      join public.inv_receta_versiones v on v.receta_id = n.id, generate_series(1, 2) g where n.n > 77 or n.n - 20 * g > 0;
  insert into public.inv_receta_importacion (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente, resultado, corrida_id)
    select r.id, 'p2-' || r.nombre, false, 'x', 'por_completar', (select jsonb_agg(jsonb_build_object('tipo', 'x', 'linea', g, 'detalle', 'base: x')) from generate_series(1, 3) g),
           jsonb_build_object('lineas', (select jsonb_agg(jsonb_build_object('orden', g, 'texto', 'Línea ficticia ' || g, 'insumo', 'Ficticio P2 i' || g, 'valida', g > 6)) from generate_series(1, 9) g)), 'creada',
           (select max(id) from public.inv_receta_import_corridas) from public.inv_recetas r where r.nombre like 'Ficticio P2 r%';
  t0 := clock_timestamp(); v := pg_temp.c('OW', 'public.recetario_alergenos()'); ms := extract(epoch from clock_timestamp() - t0) * 1000;
  perform pg_temp.t('P2 leer todo (meta 1500 ms)', ms < 1500 and jsonb_array_length(v->'items') > 430, round(ms)::text);
  raise notice 'P2: % items en % ms, % KB', jsonb_array_length(v->'items'), round(ms), length(v::text) / 1024;
end $p2$;

-- @@311R@@

select pg_temp.t('R1 rollback: sin funciones; lo sumado queda, cerrado', (select count(*) = 2 from pg_proc where proname like '%recetario%alergenos%' and proname <> '_recetario_alergenos_candado')
  and (select count(*) > 0 from public.inv_receta_alergenos_sumados) and pg_temp.err(pg_temp.dir('delete from public.inv_receta_alergenos_sumados')) = '42501'
  and not has_table_privilege('authenticated', 'public.inv_receta_alergenos_sumados', 'select'));
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || left(coalesce(det, ''), 300) || ']', ' | ') filter (where not ok) into t, m from _r311;
  if m is null then raise exception '311-OK · pasaron % de %', t, t; else raise exception '311-FALLAN: %', m; end if;
end $fin$;
