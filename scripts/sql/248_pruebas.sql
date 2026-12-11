-- 248_pruebas · Recetario R3: importador de fichas (recetario_importar_lote). Staging en UNA transacción descartada:
-- aplica la 248, corre la batería, aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/248_pruebas.py (--armar imprime el SQL para el conector de staging; --mutar X rompe la 248 a
-- propósito y cada mutación tiene que hacer caer sus casos, R41).
--
-- MARCADORES: «-- @@248@@» → cuerpo de la 248; «-- @@248R@@» → cuerpo del rollback (los dos sin begin/commit).
-- Requiere la 246 aplicada (staging: ledger 246). Todo ficticio: fichas «Ficticia X», insumos «… ficticio».
-- Usuarios (JWT simulado): OW owner (el primero activo) · MA manager · CK cocina.
begin;
-- @@248@@   (aquí va el cuerpo de la 248 sin begin/commit)
create temp table _r248 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r248 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k248 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k248 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k248 where k = p_k $f$;
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$
  insert into _k248 (k, txt) values (p_k, p::text) on conflict (k) do update set txt = excluded.txt $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k248 where k = p_k $f$;

insert into _k248 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8248-0000000000a1'), ('CK', '00000000-0000-4000-8248-0000000000c1');
insert into public.locations (id, name) values ('p248a', 'Local Ficticio A') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k248 where k <> 'OW';
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('CK', 'cocina')) x(k, rol) where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p248a', true), (pg_temp.k('CK'), 'p248a', true);

-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.c(p_k text, p_sql text) returns jsonb language sql as $f$
  select pg_temp.como(case when p_k is null then null else pg_temp.k(p_k) end, p_sql) $f$;
create function pg_temp.imp(p_k text, p_lote text) returns jsonb language sql as $f$
  select pg_temp.c(p_k, format('public.recetario_importar_lote(pg_temp.j(%L))', p_lote)) $f$;

-- Constructores del lote ficticio (forma de src/modules/recetario/importar/tipos.ts)
create function pg_temp.l(p_orden int, p_insumo text, p_sub text, p_cant numeric, p_unidad text, p_valida boolean default true)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('orden', p_orden, 'texto', 'línea ' || p_orden, 'insumo', p_insumo, 'sub', p_sub,
                            'cantidad', p_cant, 'unidad', p_unidad, 'valida', p_valida, 'fuente', 'ficha') $f$;
create function pg_temp.f(p_id text, p_tipo text, p_estado text, p_carpeta text, p_lineas jsonb, p_extra jsonb default '{}')
returns jsonb language sql immutable as $f$
  select jsonb_build_object('id_origen', p_id, 'area', 'cocina', 'tipo', p_tipo, 'nombre', 'Ficticia ' || p_id,
    'categoria', 'Pruebas ficticias', 'referida', false, 'reemplaza', '[]'::jsonb, 'carpeta', p_carpeta,
    'estado_fuente', case when p_estado = 'completa' then 'Completa' else 'Incompleta' end,
    'alergenos_revisados', p_estado = 'completa',
    'cabecera', jsonb_build_object('rinde_cantidad', 1000, 'rinde_unidad', 'g', 'porcion_texto', null, 'presentacion', null,
                                   'decoracion', null, 'notas', null, 'pasos', '[{"texto":"Mezclar"}]'::jsonb, 'pcc', '[]'::jsonb,
                                   'alergenos', '[]'::jsonb),
    'lineas', p_lineas, 'dudas', '[]'::jsonb, 'estado', p_estado) || p_extra $f$;
create function pg_temp.lote(p_fichas jsonb) returns jsonb language sql immutable as $f$
  select jsonb_build_object('formato', 'satori-fichas-2027/v1',
    'glosario', '[{"nombre":"Harina ficticia","unidad_base":"g"},{"nombre":"Agua ficticia","unidad_base":"ml"},
                  {"nombre":"Huevo ficticio","unidad_base":"ud"},{"nombre":"Leche ficticia","unidad_base":"ml"}]'::jsonb,
    'fichas', p_fichas, 'dudas_glosario', '[]'::jsonb, 'conteo', '{}'::jsonb) $f$;
-- cuántas versiones publicadas / borradores tiene la receta de ese id_origen
create function pg_temp.pub(p_id text) returns int language sql stable as $f$
  select count(*)::int from public.inv_receta_versiones v join public.inv_recetas r on r.id = v.receta_id
   where r.id_origen = p_id and v.estado = 'publicada' $f$;
create function pg_temp.res(p_id text) returns text language sql stable as $f$
  select i.resultado from public.inv_receta_importacion i where i.id_origen = p_id $f$;
create function pg_temp.conteo() returns jsonb language sql stable as $f$
  select jsonb_build_object('recetas', (select count(*) from public.inv_recetas), 'versiones', (select count(*) from public.inv_receta_versiones),
    'lineas', (select count(*) from public.inv_receta_lineas), 'insumos', (select count(*) from public.inv_receta_insumos),
    'importacion', (select count(*) from public.inv_receta_importacion), 'categorias', (select count(*) from public.inv_receta_categorias)) $f$;

-- Un insumo que YA existe con otra base (g) que la del glosario del lote (ml): sus líneas quedan dudosas.
select pg_temp.c('OW', 'public.recetario_insumo_guardar(null, ''Leche ficticia'', ''g'', ''{}''::text[], true)');

-- Lote 1
select pg_temp.g('L1', pg_temp.lote(jsonb_build_array(
  pg_temp.f('t248-P1', 'preparacion', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, 'Harina ficticia', null, 500, 'g'), pg_temp.l(1, 'Agua ficticia', null, 300, 'ml'))),
  pg_temp.f('t248-A', 'plato', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, null, 't248-P1', 100, 'g'), pg_temp.l(1, 'Huevo ficticio', null, 1, 'ud'))),
  pg_temp.f('t248-I', 'plato', 'por_completar', 'incompletas', jsonb_build_array(pg_temp.l(0, 'Harina ficticia', null, 50, 'g'))),
  pg_temp.f('t248-X', 'plato', 'completa', 'incompletas', jsonb_build_array(pg_temp.l(0, 'Harina ficticia', null, 10, 'g'))),
  pg_temp.f('t248-U', 'plato', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, 'Huevo ficticio', null, 1, 'xyz'), pg_temp.l(1, 'Harina ficticia', null, 10, 'g'))),
  pg_temp.f('t248-N', 'plato', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, 'Huevo ficticio', null, 1, null), pg_temp.l(1, 'Harina ficticia', null, 10, 'g'))),
  pg_temp.f('t248-B', 'plato', 'por_completar', 'incompletas', jsonb_build_array(pg_temp.l(0, null, 'ref:cocina:salsa ficticia', 20, 'g')),
            '{"dudas":[{"tipo":"subreceta_sin_ficha","linea":0,"detalle":"x"}]}'),
  pg_temp.f('ref:cocina:salsa ficticia', 'preparacion', 'por_completar', null, '[]', '{"referida":true,"carpeta":null,"estado_fuente":null}'),
  pg_temp.f('t248-C1', 'preparacion', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, null, 't248-C2', 50, 'g'), pg_temp.l(1, 'Harina ficticia', null, 10, 'g'))),
  pg_temp.f('t248-C2', 'preparacion', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, null, 't248-C1', 50, 'g'), pg_temp.l(1, 'Harina ficticia', null, 10, 'g'))),
  pg_temp.f('t248-K', 'plato', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, 'Leche ficticia', null, 100, 'ml'), pg_temp.l(1, 'Harina ficticia', null, 10, 'g')))
)));

-- ── 01. Permisos: solo el owner importa ─────────────────────────────────────
select pg_temp.g('MA1', pg_temp.imp('MA', 'L1'));
select pg_temp.g('CK1', pg_temp.imp('CK', 'L1'));
select pg_temp.g('AN1', pg_temp.imp(null, 'L1'));
select pg_temp.r('01 permisos: manager y cocina 42501; anon no ejecuta; nada se escribió',
  pg_temp.j('MA1')->>'error' like '42501%' and pg_temp.j('CK1')->>'error' like '42501%' and pg_temp.j('AN1') ? 'error'
  and not exists (select 1 from public.inv_recetas where id_origen like 't248-%'),
  concat_ws(' | ', pg_temp.j('MA1')::text, pg_temp.j('CK1')::text, pg_temp.j('AN1')::text));

-- ── 02. Primera corrida ──────────────────────────────────────────────────────
select pg_temp.g('R1', pg_temp.imp('OW', 'L1'));
select pg_temp.g('N1', pg_temp.conteo());
select pg_temp.r('02 primera corrida: 10 fichas + 1 referida, 2 completas (P1 y A), sin errores ni rechazos',
  (pg_temp.j('R1')->>'fichas')::int = 10 and (pg_temp.j('R1')->>'referidas')::int = 1 and (pg_temp.j('R1')->>'completas')::int = 2
  and coalesce((pg_temp.j('R1')->'resultados'->>'error')::int, 0) = 0 and (pg_temp.j('R1')->>'rechazadas')::int = 0
  and (select count(*) from public.inv_recetas where id_origen like 't248-%' or id_origen like 'ref:cocina:salsa%') = 11,
  pg_temp.j('R1')::text);
select pg_temp.r('03 se publicó solo lo completo: P1 y A con 1 versión; A con 2 líneas (sub-receta + insumo)',
  pg_temp.pub('t248-P1') = 1 and pg_temp.pub('t248-A') = 1
  and (select count(*) from public.inv_receta_lineas l join public.inv_receta_versiones v on v.id = l.version_id
        join public.inv_recetas r on r.id = v.receta_id where r.id_origen = 't248-A' and v.estado = 'publicada') = 2
  and pg_temp.res('t248-A') = 'publicada',
  (select json_agg(json_build_object(id_origen, resultado)) from public.inv_receta_importacion)::text);

-- ── 04. Incompleta nunca se publica (aunque el lote diga «completa» con carpeta Incompletas) ──
select pg_temp.r('04 incompletas: I (por completar) y X (dice completa, carpeta Incompletas) quedan en borrador, sin publicar',
  pg_temp.pub('t248-I') = 0 and pg_temp.pub('t248-X') = 0
  and exists (select 1 from public.inv_receta_versiones v join public.inv_recetas r on r.id = v.receta_id
               where r.id_origen = 't248-I' and v.estado = 'borrador')
  and (select estado from public.inv_receta_importacion where id_origen = 't248-X') = 'por_completar');

-- ── 05. Unidad desconocida o vacía: nunca «1»/«ud»; la línea no entra y la ficha no se publica ──
select pg_temp.r('05 unidad desconocida (U: «xyz», N: vacía): no se publican, duda unidad_desconocida, la línea no entra',
  pg_temp.pub('t248-U') = 0 and pg_temp.pub('t248-N') = 0
  and (select dudas from public.inv_receta_importacion where id_origen = 't248-U') @> '[{"tipo":"unidad_desconocida"}]'
  and (select dudas from public.inv_receta_importacion where id_origen = 't248-N') @> '[{"tipo":"unidad_desconocida"}]'
  and (select count(*) from public.inv_receta_lineas l join public.inv_receta_versiones v on v.id = l.version_id
        join public.inv_recetas r on r.id = v.receta_id where r.id_origen in ('t248-U', 't248-N') and l.insumo_id =
        (select id from public.inv_receta_insumos where nombre = 'Huevo ficticio')) = 0,
  (select json_agg(dudas) from public.inv_receta_importacion where id_origen in ('t248-U', 't248-N'))::text);

-- ── 06. Referida y ciclo e insumo con otra base ──────────────────────────────
select pg_temp.r('06 referida: preparación vacía sin versión; B ligado a ella y sin publicar',
  (select tipo from public.inv_recetas where id_origen = 'ref:cocina:salsa ficticia') = 'preparacion'
  and not exists (select 1 from public.inv_receta_versiones v join public.inv_recetas r on r.id = v.receta_id where r.id_origen = 'ref:cocina:salsa ficticia')
  and pg_temp.pub('t248-B') = 0
  and exists (select 1 from public.inv_receta_lineas l join public.inv_receta_versiones v on v.id = l.version_id
               join public.inv_recetas r on r.id = v.receta_id
              where r.id_origen = 't248-B' and l.subreceta_id = (select id from public.inv_recetas where id_origen = 'ref:cocina:salsa ficticia')));
select pg_temp.r('07 ciclo C1↔C2 (las dos «completas»): ninguna se publica, duda ciclo, sin error',
  pg_temp.pub('t248-C1') = 0 and pg_temp.pub('t248-C2') = 0
  and (select dudas from public.inv_receta_importacion where id_origen = 't248-C1') @> '[{"tipo":"ciclo"}]'
  and pg_temp.res('t248-C1') <> 'error' and pg_temp.res('t248-C2') <> 'error',
  (select json_agg(json_build_object(id_origen, resultado, 'd', dudas)) from public.inv_receta_importacion where id_origen like 't248-C%')::text);
select pg_temp.r('08 insumo que ya existe con otra base: no se cambia, K queda dudosa y sin publicar',
  (select unidad_base from public.inv_receta_insumos where nombre = 'Leche ficticia') = 'g' and pg_temp.pub('t248-K') = 0
  and (select dudas from public.inv_receta_importacion where id_origen = 't248-K') @> '[{"tipo":"insumo_fuera_glosario"}]'
  and (pg_temp.j('R1')->>'insumos_en_conflicto')::int = 1);

-- ── 09. Segunda corrida idéntica: no duplica ni crea nada ─────────────────────
select pg_temp.g('R2', pg_temp.imp('OW', 'L1'));
select pg_temp.r('09 re-importar el mismo lote: todo «sin_cambios», mismos conteos (recetas, versiones, líneas, insumos)',
  pg_temp.j('R2')->'resultados' = '{"sin_cambios": 11}'::jsonb and pg_temp.conteo() = pg_temp.j('N1'),
  concat_ws(' | ', pg_temp.j('R2')::text, pg_temp.j('N1')::text, pg_temp.conteo()::text));

-- ── 10. Cambio en una ficha: versión nueva solo ahí ──────────────────────────
select pg_temp.g('L3', jsonb_set(pg_temp.j('L1'), '{fichas,1,lineas,1,cantidad}', '2'));
select pg_temp.g('R3', pg_temp.imp('OW', 'L3'));
select pg_temp.r('10 cambio en A: A pasa a v2; P1 sigue con 1 versión; el resto sin cambios',
  pg_temp.pub('t248-A') = 2 and pg_temp.pub('t248-P1') = 1 and pg_temp.res('t248-A') = 'publicada'
  and (pg_temp.j('R3')->'resultados'->>'sin_cambios')::int = 10
  and (select max(numero) from public.inv_receta_versiones v join public.inv_recetas r on r.id = v.receta_id where r.id_origen = 't248-A') = 2,
  pg_temp.j('R3')::text);

-- ── 11. No pisa lo hecho a mano ──────────────────────────────────────────────
-- A: el owner publica a mano una v3; I: el owner edita a mano el borrador que dejó el importador.
select pg_temp.g('VA', pg_temp.c('OW', format($q$public.recetario_version_guardar(%L, null, null,
  '{"pasos":[{"texto":"A mano"}],"pcc":[]}'::jsonb, %L::jsonb)$q$, (select id from public.inv_recetas where id_origen = 't248-A'),
  jsonb_build_array(jsonb_build_object('insumo_id', (select id from public.inv_receta_insumos where nombre = 'Huevo ficticio'), 'cantidad', 3, 'unidad', 'ud')))));
select pg_temp.g('PA', pg_temp.c('OW', format('public.recetario_version_publicar(%L, null)', pg_temp.j('VA') #>> '{}')));
select pg_temp.g('EI', pg_temp.c('OW', format($q$public.recetario_version_guardar(%L, null, %L, '{"pasos":[],"pcc":[]}'::jsonb, %L::jsonb)$q$,
  (select id from public.inv_recetas where id_origen = 't248-I'), (select version_id from public.inv_receta_importacion where id_origen = 't248-I'),
  jsonb_build_array(jsonb_build_object('insumo_id', (select id from public.inv_receta_insumos where nombre = 'Harina ficticia'), 'cantidad', 60, 'unidad', 'g')))));
select pg_temp.g('L4', jsonb_set(jsonb_set(pg_temp.j('L3'), '{fichas,1,lineas,1,cantidad}', '4'), '{fichas,2,lineas,0,cantidad}', '55'));
select pg_temp.g('R4', pg_temp.imp('OW', 'L4'));
select pg_temp.r('11 publicada a mano (A v3) y borrador editado a mano (I): conflicto, no se tocan; se reintenta en la próxima',
  pg_temp.j('PA')->>'resultado' = 'publicada' and pg_temp.pub('t248-A') = 3
  and pg_temp.res('t248-A') = 'conflicto_publicada_a_mano' and pg_temp.res('t248-I') = 'conflicto_borrador_editado'
  and (select l.cantidad from public.inv_receta_lineas l where l.version_id = (select version_id from public.inv_receta_importacion where id_origen = 't248-I')) = 60,
  concat_ws(' | ', pg_temp.j('PA')::text, pg_temp.j('R4')::text, pg_temp.j('EI')::text));

-- ── 12. Adopción: la referida recibe su ficha (mismo id, sin duplicar) ────────
select pg_temp.g('L5', jsonb_set(pg_temp.j('L4'), '{fichas}', (pg_temp.j('L4')->'fichas') - 7 || jsonb_build_array(
  pg_temp.f('t248-S1', 'preparacion', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, 'Harina ficticia', null, 5, 'g')),
            '{"reemplaza":["ref:cocina:salsa ficticia"]}'))));
select pg_temp.g('ANT', to_jsonb((select id from public.inv_recetas where id_origen = 'ref:cocina:salsa ficticia')));
select pg_temp.g('R5', pg_temp.imp('OW', 'L5'));
select pg_temp.r('12 adopción: la ficha nueva toma la receta referida (mismo id), no hay receta nueva y se publica',
  (select id from public.inv_recetas where id_origen = 't248-S1') = (pg_temp.j('ANT') #>> '{}')::uuid
  and not exists (select 1 from public.inv_recetas where id_origen = 'ref:cocina:salsa ficticia')
  and (select count(*) from public.inv_recetas where id_origen like 't248-%') = 11 and pg_temp.pub('t248-S1') = 1,
  pg_temp.j('R5')::text);

-- ── 13. RLS del seguimiento ──────────────────────────────────────────────────
select pg_temp.r('13 seguimiento: owner lo lee; manager y cocina no ven filas; nadie escribe directo',
  (pg_temp.c('OW', 'select count(*) from public.inv_receta_importacion')#>>'{}')::int > 0
  and (pg_temp.c('MA', 'select count(*) from public.inv_receta_importacion')#>>'{}')::int = 0
  and (pg_temp.c('CK', 'select count(*) from public.inv_receta_import_corridas')#>>'{}')::int = 0
  and not has_table_privilege('authenticated', 'public.inv_receta_import_corridas', 'INSERT')
  and not has_table_privilege('authenticated', 'public.inv_receta_importacion', 'UPDATE')
  and pg_temp.c(null, 'select count(*) from public.inv_receta_importacion') ? 'error');

-- ── 16–18. No pisa lo hecho a mano (identidad y borrador propio) y cadena de sub-recetas (ronda 2, verificador) ──
-- fx: cambia un campo de la ficha de ese id_origen dentro del lote.
create function pg_temp.fx(p_lote jsonb, p_id text, p_ruta text[], p_val jsonb) returns jsonb language sql immutable as $f$
  select jsonb_set(p_lote, '{fichas}', (select jsonb_agg(case when x->>'id_origen' = p_id then jsonb_set(x, p_ruta, p_val) else x end order by o)
                                          from jsonb_array_elements(p_lote->'fichas') with ordinality e(x, o))) $f$;
-- 16: el owner renombra P1 en la app; en Drive también cambia el nombre.
select pg_temp.g('RN', pg_temp.c('OW', format($q$public.recetario_receta_guardar(%L, 'Ficticia renombrada en la app', 'cocina', 'preparacion', %L, true, null)$q$,
  (select id from public.inv_recetas where id_origen = 't248-P1'), (select categoria_id from public.inv_recetas where id_origen = 't248-P1'))));
-- 17: el owner abre a mano un borrador sobre S1 (publicada por el importador); en Drive S1 cambia.
select pg_temp.g('BS', pg_temp.c('OW', format($q$public.recetario_version_guardar(%L, null, null, '{"pasos":[{"texto":"Borrador a mano"}],"pcc":[],"rinde_cantidad":1000,"rinde_unidad":"g"}'::jsonb, %L::jsonb)$q$,
  (select id from public.inv_recetas where id_origen = 't248-S1'),
  jsonb_build_array(jsonb_build_object('insumo_id', (select id from public.inv_receta_insumos where nombre = 'Harina ficticia'), 'cantidad', 7, 'unidad', 'g')))));
-- 18: cadena Q (plato, completa) → S2a (preparación, completa) → S2b (preparación, incompleta). Una sola pasada no alcanza.
select pg_temp.g('L6', pg_temp.fx(pg_temp.fx(pg_temp.j('L5'), 't248-P1', '{nombre}', '"Ficticia renombrada en Drive"'),
                                   't248-S1', '{lineas,0,cantidad}', '6'));
select pg_temp.g('L6', jsonb_set(pg_temp.j('L6'), '{fichas}', (pg_temp.j('L6')->'fichas') || jsonb_build_array(
  pg_temp.f('t248-Q', 'plato', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, null, 't248-S2a', 10, 'g'), pg_temp.l(1, 'Huevo ficticio', null, 1, 'ud'))),
  pg_temp.f('t248-S2a', 'preparacion', 'completa', 'completas', jsonb_build_array(pg_temp.l(0, null, 't248-S2b', 10, 'g'), pg_temp.l(1, 'Harina ficticia', null, 5, 'g'))),
  pg_temp.f('t248-S2b', 'preparacion', 'por_completar', 'incompletas', jsonb_build_array(pg_temp.l(0, 'Harina ficticia', null, 5, 'g'))))));
select pg_temp.g('R6', pg_temp.imp('OW', 'L6'));
select pg_temp.r('16 identidad editada a mano: el nombre de la app se conserva aunque Drive lo cambie; duda identidad_editada_a_mano',
  jsonb_typeof(pg_temp.j('RN')) = 'string'
  and (select nombre from public.inv_recetas where id_origen = 't248-P1') = 'Ficticia renombrada en la app'
  and (select dudas from public.inv_receta_importacion where id_origen = 't248-P1') @> '[{"tipo":"identidad_editada_a_mano"}]',
  concat_ws(' | ', pg_temp.j('RN')::text, (select nombre from public.inv_recetas where id_origen = 't248-P1'),
            (select dudas::text from public.inv_receta_importacion where id_origen = 't248-P1')));
select pg_temp.r('17 borrador a mano sobre una publicada por el importador: conflicto_borrador_a_mano; no se republica ni se toca el borrador',
  jsonb_typeof(pg_temp.j('BS')) = 'string' and pg_temp.res('t248-S1') = 'conflicto_borrador_a_mano' and pg_temp.pub('t248-S1') = 1
  and (select l.cantidad from public.inv_receta_lineas l where l.version_id = (case when jsonb_typeof(pg_temp.j('BS')) = 'string' then (pg_temp.j('BS') #>> '{}')::uuid end)) = 7
  and (select estado from public.inv_receta_versiones where id = (case when jsonb_typeof(pg_temp.j('BS')) = 'string' then (pg_temp.j('BS') #>> '{}')::uuid end)) = 'borrador',
  concat_ws(' | ', pg_temp.j('BS')::text, pg_temp.res('t248-S1'), pg_temp.pub('t248-S1')::text));
select pg_temp.r('18 cadena Q → S2a (completa) → S2b (incompleta): ninguna se publica, Q y S2a «por completar», sin error',
  pg_temp.pub('t248-Q') = 0 and pg_temp.pub('t248-S2a') = 0 and pg_temp.pub('t248-S2b') = 0
  and (select estado from public.inv_receta_importacion where id_origen = 't248-Q') = 'por_completar'
  and (select estado from public.inv_receta_importacion where id_origen = 't248-S2a') = 'por_completar'
  and pg_temp.res('t248-Q') <> 'error' and pg_temp.res('t248-S2a') <> 'error',
  (select json_agg(json_build_object(id_origen, resultado, 'e', estado)) from public.inv_receta_importacion where id_origen in ('t248-Q', 't248-S2a', 't248-S2b'))::text);

-- ── 14. P2: 300 fichas × 10 líneas (≈ el doble de las 101 reales) ─────────────
select pg_temp.g('LP', jsonb_build_object('formato', 'satori-fichas-2027/v1',
  'glosario', (select jsonb_agg(jsonb_build_object('nombre', 'Insumo ficticio ' || i, 'unidad_base', 'g')) from generate_series(1, 60) i),
  'fichas', (select jsonb_agg(pg_temp.f('t248-p2-' || n, 'plato', case when n % 3 = 0 then 'completa' else 'por_completar' end,
                                        case when n % 3 = 0 then 'completas' else 'incompletas' end,
                                        (select jsonb_agg(pg_temp.l(o, 'Insumo ficticio ' || (1 + (n * 7 + o) % 60), null, 10 + o, 'g'))
                                           from generate_series(0, 9) o)))
               from generate_series(1, 300) n),
  'dudas_glosario', '[]'::jsonb, 'conteo', '{}'::jsonb));
do $p2$
declare t0 timestamptz; r jsonb;
begin
  t0 := clock_timestamp();
  r := pg_temp.imp('OW', 'LP');
  perform pg_temp.g('P2A', jsonb_build_object('ms', round(extract(epoch from clock_timestamp() - t0) * 1000), 'r', r));
  t0 := clock_timestamp();
  r := pg_temp.imp('OW', 'LP');
  perform pg_temp.g('P2B', jsonb_build_object('ms', round(extract(epoch from clock_timestamp() - t0) * 1000), 'r', r));
end $p2$;
select pg_temp.r('14 P2 (300 fichas, 3000 líneas): primera < 20 s; re-importación < 5 s y toda sin_cambios; 100 publicadas',
  (pg_temp.j('P2A')->>'ms')::numeric < 20000 and (pg_temp.j('P2B')->>'ms')::numeric < 5000
  and pg_temp.j('P2B')->'r'->'resultados' = '{"sin_cambios": 300}'::jsonb and (pg_temp.j('P2A')->'r'->>'completas')::int = 100,
  jsonb_build_object('primera_ms', pg_temp.j('P2A')->'ms', 'reimport_ms', pg_temp.j('P2B')->'ms', 'r', pg_temp.j('P2A')->'r')::text);

-- ── 15. Rollback ─────────────────────────────────────────────────────────────
-- @@248R@@   (aquí va el cuerpo de scripts/sql/248_rollback.sql sin begin/commit)
select pg_temp.r('15 rollback: sin la función; tablas de seguimiento conservadas (tenían corridas); la 246 intacta',
  to_regprocedure('public.recetario_importar_lote(jsonb)') is null and to_regclass('public.inv_receta_importacion') is not null
  and to_regprocedure('public.recetario_version_publicar(uuid,timestamptz)') is not null);

-- Resultado (corto: el detalle solo si falla o es la medición P2)
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', case when ok is not true or caso like '14 %' then detalle end) order by n) from _r248;

do $$
declare
  r record;
  v_esp constant int := 18;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r248 where ok is not true order by n loop
    raise warning '248 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r248;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '248 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '248 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '248-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
