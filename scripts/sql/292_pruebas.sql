-- 292_pruebas · Recetario PR 3: revisar y publicar (revisión del jefe, publicar, retiro, lote, _recetario_vigente, D-RC-2).
-- Corre en Postgres 16 LOCAL (base de scripts/sql/local_armar_base.sh, sin la 292) o en STAGING con el conector, en UNA
-- transacción descartada: aplica la 292, corre los casos, cada MUTACIÓN (función rota a propósito con pg_get_functiondef
-- + replace, en una subtransacción que se deshace), mide P2 (dato del lugar donde corre + volumen sintético), aplica el
-- rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/292_pruebas.py.
-- Resultado: «292-OK …» o «292-FALLAN …».
--
-- MARCADORES: «-- @@292@@» → cuerpo de la 292 sin begin/commit (vacío con --ya-aplicada: staging que ya la tiene);
-- «-- @@292R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p292a y p292b. Usuarios: OW owner (y empleado EO, jefe de Cocina de A) · CO contador ·
-- MA manager de A · MB manager de B · CK cocina de A · UB barman de A con usuario (empleado JB, jefe de Barra de A).
-- Empleados de A: JC jefe de Cocina (sin usuario) · EN sin marca. De B: JZ jefe de Cocina.
-- Aparatos: DC A Cocina · DB A Barra · DZ B Cocina · DR A Cocina revocado.
-- Fichas: PA plato cocina (borrador importado: I1 120 g, I2 30 ml; una línea afuera) · PS plato sushi sin versión ·
-- SP preparación cocina sin escribir · PB plato barra (borrador importado) · PC plato cocina (borrador importado).
begin;
-- @@292@@   (aquí va el cuerpo de la 292 sin begin/commit)
create temp table _r292 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r292 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k292 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k292 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k292 where k = p_k $f$;
create function pg_temp.set(p_k text, p_id uuid, p_txt text default null) returns void language sql as $f$
  insert into _k292 (k, id, txt) values (p_k, p_id, p_txt) on conflict (k) do update set id = excluded.id, txt = excluded.txt $f$;
insert into _k292 (k, id) values
  ('OW', '00000000-0000-4000-8292-0000000000a0'), ('CO', '00000000-0000-4000-8292-0000000000c0'),
  ('MA', '00000000-0000-4000-8292-0000000000a1'), ('MB', '00000000-0000-4000-8292-0000000000b1'),
  ('CK', '00000000-0000-4000-8292-0000000000c1'), ('UB', '00000000-0000-4000-8292-0000000000ba'),
  ('EO', '00000000-0000-4000-8292-0000000000e0'), ('JC', '00000000-0000-4000-8292-0000000000e2'),
  ('JB', '00000000-0000-4000-8292-0000000000e1'), ('EN', '00000000-0000-4000-8292-0000000000e3'),
  ('JZ', '00000000-0000-4000-8292-0000000000e5'),
  ('PA', '00000000-0000-4000-8292-000000000a01'), ('PS', '00000000-0000-4000-8292-000000000a02'),
  ('PB', '00000000-0000-4000-8292-000000000a03'), ('PC', '00000000-0000-4000-8292-000000000a04'),
  ('SP', '00000000-0000-4000-8292-000000000b01'), ('SB', '00000000-0000-4000-8292-000000000b02'),
  ('I1', '00000000-0000-4000-8292-000000000c01'), ('I2', '00000000-0000-4000-8292-000000000c02'),
  ('I3', '00000000-0000-4000-8292-000000000c03');

insert into public.locations (id, name) values ('p292a', 'Local Ficticio A'), ('p292b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k292 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'UB');
insert into public.profiles (id, full_name, role, is_active)
select id, 'Ficticio ' || k, 'runner'::public.user_role, true from _k292 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'UB')
on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('CK', 'cocina'), ('UB', 'barman')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k292 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'UB'));
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p292a', true), (pg_temp.k('MB'), 'p292b', true), (pg_temp.k('CK'), 'p292a', true), (pg_temp.k('UB'), 'p292a', true);
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values
  (pg_temp.k('EO'), 'Olga Ficticia', 'cocina', true, 'p292a', pg_temp.k('OW')),
  (pg_temp.k('JC'), 'Celia Ficticia', 'cocina', true, 'p292a', null),
  (pg_temp.k('JB'), 'Bruno Ficticio', 'barman', true, 'p292a', pg_temp.k('UB')),
  (pg_temp.k('EN'), 'Nico Ficticio', 'cocina', true, 'p292a', null),
  (pg_temp.k('JZ'), 'Zoe Ficticia', 'cocina', true, 'p292b', null);
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values
  (pg_temp.k('EO'), 'p292a', 'cocina', true, pg_temp.k('OW')), (pg_temp.k('JC'), 'p292a', 'cocina', true, pg_temp.k('OW')),
  (pg_temp.k('JB'), 'p292a', 'barra', true, pg_temp.k('OW')), (pg_temp.k('JZ'), 'p292b', 'cocina', true, pg_temp.k('OW'));
insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, habilitado_en, vence_en, revocado_en, ultimo_uso)
select l, n, a, encode(sha256(convert_to(c, 'UTF8')), 'hex'), pg_temp.k('OW'), now(), now() + interval '180 days', rv, now()
  from (values ('p292a', 'Tablet 292 DC', array['cocina'], repeat('f', 40), null::timestamptz),
               ('p292a', 'Tablet 292 DB', array['barra'], repeat('g', 40), null),
               ('p292b', 'Tablet 292 DZ', array['cocina'], repeat('h', 40), null),
               ('p292a', 'Tablet 292 DR', array['cocina'], repeat('i', 40), now())) v(l, n, a, c, rv);
insert into _k292 (k, id) select right(nombre, 2), id from public.inv_dispositivos where nombre like 'Tablet 292 %';
create function pg_temp.cred(p_k text) returns text language sql immutable as $f$
  select repeat(case p_k when 'DC' then 'f' when 'DB' then 'g' when 'DZ' then 'h' else 'i' end, 40) $f$;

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
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
-- reemplaza «{XX}» por el id de XX
create function pg_temp.ids(p text) returns text language plpgsql stable as $f$
declare x record; s text := p;
begin
  for x in select k, id from _k292 where id is not null loop s := replace(s, '{' || x.k || '}', x.id::text); end loop;
  return s;
end $f$;
create function pg_temp.fichas(p_dev text, p_area text, p_emp text) returns jsonb language sql as $f$
  select pg_temp.c(null, format('public.recetario_jefe_fichas(%L, %L, %L::uuid)', pg_temp.cred(p_dev), p_area, pg_temp.k(p_emp))) $f$;
-- guardar como lo hace la tablet: «sobre_version» = lo que la tablet mostró (la fuente de esa ficha en el local del aparato)
create function pg_temp.guardar(p_dev text, p_area text, p_emp text, p_id text, p_rec text, p_accion text, p_cont text) returns jsonb language plpgsql as $f$
declare v_sobre uuid;
begin
  select public._recetario_fuente(pg_temp.k(p_rec), d.location_id) into v_sobre
    from public.inv_dispositivos d where d.huella = encode(sha256(convert_to(pg_temp.cred(p_dev), 'UTF8')), 'hex');
  return pg_temp.c(null, format('public.recetario_jefe_guardar(%L, %L, %L::uuid, %L::uuid, %L::uuid, %L, %L::jsonb, %L::uuid)',
    pg_temp.cred(p_dev), p_area, pg_temp.k(p_emp), pg_temp.k(p_id), pg_temp.k(p_rec), p_accion, pg_temp.ids(p_cont), v_sobre));
end $f$;
-- corre un chequeo y deshace lo que haya escrito (subtransacción)
create function pg_temp.sin_rastro(p_chequeo text) returns boolean language plpgsql as $f$
declare v_ok boolean;
begin
  begin
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception 'SUB:%', coalesce(v_ok::text, 'null');
  exception when others then
    if sqlerrm not like 'SUB:%' then raise notice '292 sin_rastro: %', sqlerrm; end if;
    return sqlerrm = 'SUB:true';
  end;
end $f$;
create function pg_temp.enviar(p_dev text, p_area text, p_emp text, p_id text) returns jsonb language sql as $f$
  select pg_temp.c(null, format('public.recetario_jefe_enviar(%L, %L, %L::uuid, %L::uuid)', pg_temp.cred(p_dev), p_area, pg_temp.k(p_emp), pg_temp.k(p_id))) $f$;
create function pg_temp.pub(p_u text, p_lote text, p_ids text[], p_tipo text default null, p_desde date default null) returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.recetario_propuestas_publicar(%L::uuid, ''p292a'', %L::uuid[], %L, %L::date)',
    pg_temp.k(p_lote), (select array_agg(pg_temp.k(x)) from unnest(p_ids) x), p_tipo, p_desde)) $f$;
create function pg_temp.desh(p_u text, p_lote text) returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_receta_lote_deshacer(%L::uuid)', pg_temp.k(p_lote))) $f$;
create function pg_temp.vig(p_rec text, p_dia date, p_local text default 'p292a') returns uuid language sql as $f$
  select public._recetario_vigente(pg_temp.k(p_rec), p_local, p_dia) $f$;
create function pg_temp.fila(p jsonb, p_prop text) returns jsonb language sql as $f$
  select f from jsonb_array_elements(p->'filas') f where f->>'propuesta' = pg_temp.k(p_prop)::text $f$;
create function pg_temp.nver(p_rec text) returns int language sql as $f$
  select count(*)::int from public.inv_receta_versiones where receta_id = pg_temp.k(p_rec) and estado = 'publicada' $f$;
create function pg_temp.hoy() returns date language sql as $f$ select (now() at time zone 'America/Costa_Rica')::date $f$;
-- ids nuevos (revisiones y lotes)
insert into _k292 (k, id) select x, gen_random_uuid() from unnest(array['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'RZ', 'RB', 'RC', 'RE',
  'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'LB', 'LC', 'LD', 'RX', 'LX', 'LY', 'LM']) x;

-- recetario ficticio: insumos, recetas y borradores que deja el importador 248 (del owner)
insert into public.inv_receta_insumos (id, nombre, unidad_base, activo) values
  (pg_temp.k('I1'), 'Ficticio 292 arroz', 'g', true), (pg_temp.k('I2'), 'Ficticio 292 vinagre', 'ml', true),
  (pg_temp.k('I3'), 'Ficticio 292 limón', 'ud', true);
insert into public.inv_recetas (id, nombre, area, tipo) values
  (pg_temp.k('PA'), 'Ficticio 292 plato A', 'cocina', 'plato'), (pg_temp.k('PS'), 'Ficticio 292 roll S', 'sushi', 'plato'),
  (pg_temp.k('PB'), 'Ficticio 292 trago B', 'barra', 'plato'), (pg_temp.k('PC'), 'Ficticio 292 plato C', 'cocina', 'plato'),
  (pg_temp.k('SP'), 'Ficticio 292 salsa P', 'cocina', 'preparacion'), (pg_temp.k('SB'), 'Ficticio 292 jarabe B', 'barra', 'preparacion');
insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote) values (pg_temp.k('OW'), 'prueba-292', 'p292');
create function pg_temp.importar(p_rec text, p_lin text) returns void language plpgsql as $f$
declare v uuid;
begin
  v := (pg_temp.c('OW', format('public.recetario_version_guardar(%L::uuid, null, null, %L::jsonb, %L::jsonb)', pg_temp.k(p_rec),
        '{"pasos":[{"texto":"Paso ficticio uno"}],"pcc":[{"texto":"Frío ficticio"}],"nota_cambio":"Importada de Drive (corrida prueba)"}',
        pg_temp.ids(p_lin))) #>> '{}')::uuid;
  insert into public.inv_receta_importacion (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente, version_id, version_huella, resultado, corrida_id)
  values (pg_temp.k(p_rec), 'p292-' || p_rec, false, md5(p_rec), 'por_completar',
          '[{"tipo":"cantidad_invalida","linea":2,"detalle":"cantidad «2 cdas colmadas»"}]',
          jsonb_build_object('lineas', jsonb_build_array(
            jsonb_build_object('orden', 0, 'texto', 'Arroz ficticio', 'insumo', 'Ficticio 292 arroz', 'unidad', 'g', 'cantidad', 120, 'valida', true),
            jsonb_build_object('orden', 2, 'texto', 'Limón ficticio', 'insumo', 'Ficticio 292 limón', 'unidad', 'cda', 'cantidad', null, 'valida', false, 'precio', 999))),
          v, public._recetario_huella(v), 'creada', (select max(id) from public.inv_receta_import_corridas where formato = 'prueba-292'));
  perform pg_temp.set('V' || p_rec, v);
end $f$;
select pg_temp.importar('PA', '[{"insumo_id":"{I1}","cantidad":120,"unidad":"g"},{"insumo_id":"{I2}","cantidad":30,"unidad":"ml"}]');
select pg_temp.importar('PB', '[{"insumo_id":"{I2}","cantidad":60,"unidad":"ml"}]');
select pg_temp.importar('PC', '[{"insumo_id":"{I1}","cantidad":80,"unidad":"g"}]');

-- ── el aparato: lista blanca, jefe vigente, área y local ───────────────────────────────────────────────────────────
create function pg_temp.sin_plata(p jsonb) returns boolean language sql as $f$
  select not exists (select 1 from jsonb_path_query(p, 'strict $.**') x
                      where jsonb_typeof(x) = 'object'
                        and exists (select 1 from jsonb_object_keys(x) k where k ~* '(precio|costo|monto|price|cost|colon|proveedor|stock)'))
 $f$;
create function pg_temp.a02() returns boolean language plpgsql as $f$
declare v jsonb := pg_temp.fichas('DC', 'cocina', 'JC'); n text[];
begin
  select array_agg(f->>'nombre' order by f->>'nombre') into n from jsonb_array_elements(v->'fichas') f where f->>'nombre' like 'Ficticio 292 %';
  return n = array['Ficticio 292 plato A', 'Ficticio 292 plato C', 'Ficticio 292 roll S', 'Ficticio 292 salsa P']
     and pg_temp.sin_plata(v)
     and (select array_agg(k order by k) from jsonb_object_keys(v) k) = array['area', 'fichas', 'insumos', 'jefes', 'local', 'preparaciones', 'resumen']
     and not exists (select 1 from jsonb_array_elements(v->'fichas') f, jsonb_object_keys(f) k
                      where k not in ('id', 'nombre', 'tipo', 'area', 'venta_pct', 'estado', 'fuente_version', 'fuente_publicada', 'lineas',
                                      'rinde', 'pasos', 'cuidado', 'alergenos', 'huecos', 'afuera', 'respuestas', 'revision'));
end $f$;
select pg_temp.r('A01 aparato sin jefe elegido: solo la lista de jefes (las recetas son secreto)',
  (pg_temp.fichas('DC', 'cocina', null)->'fichas') = 'null'::jsonb
  and jsonb_array_length(pg_temp.fichas('DC', 'cocina', null)->'jefes') = 2
  and (pg_temp.fichas('DC', 'cocina', 'EN')->'fichas') = 'null'::jsonb, pg_temp.fichas('DC', 'cocina', null)::text);
select pg_temp.r('A02 jefe de Cocina: ve Cocina y Sushi (no Barra), lista blanca sin plata (ni la columna de más de la ficha de origen)',
  pg_temp.a02(), left(pg_temp.fichas('DC', 'cocina', 'JC')::text, 500));
create function pg_temp.a05() returns boolean language plpgsql as $f$
declare v jsonb := pg_temp.fichas('DC', 'cocina', 'JC');
begin
  return exists (select 1 from jsonb_array_elements(v->'insumos') e where e->>'nombre' = 'Ficticio 292 arroz')
     and not exists (select 1 from jsonb_array_elements(v->'insumos') e where e->>'nombre' in ('Ficticio 292 limón', 'Ficticio 292 nuevo co'))
     and exists (select 1 from jsonb_array_elements(v->'preparaciones') e where e->>'nombre' = 'Ficticio 292 salsa P')
     and not exists (select 1 from jsonb_array_elements(v->'preparaciones') e where e->>'nombre' = 'Ficticio 292 jarabe B');
end $f$;
select pg_temp.r('A05 §3.6: la tablet recibe solo los ingredientes que lleva alguna ficha de su área y las preparaciones de su área (ni el glosario entero ni las de Barra)',
  pg_temp.a05(), (pg_temp.fichas('DC', 'cocina', 'JC')->'preparaciones')::text);
select pg_temp.r('A03 la ficha trae lo importado: líneas, huecos, lo que quedó afuera y estado «por revisar»',
  (select (f->>'estado') = 'por_revisar' and jsonb_array_length(f->'lineas') = 2 and jsonb_array_length(f->'huecos') = 1
          and jsonb_array_length(f->'afuera') = 1 and (f->'afuera'->0->>'texto') = 'Limón ficticio' and f->'alergenos' = 'null'::jsonb
     from jsonb_array_elements(pg_temp.fichas('DC', 'cocina', 'JC')->'fichas') f where f->>'id' = pg_temp.k('PA')::text)
  and (select (f->>'estado') = 'sin_escribir' from jsonb_array_elements(pg_temp.fichas('DC', 'cocina', 'JC')->'fichas') f where f->>'id' = pg_temp.k('SP')::text));
select pg_temp.r('A04 área, local y credencial: Barra en tablet de Cocina, revocado, anon sin nada → 42501',
  pg_temp.err(pg_temp.fichas('DC', 'barra', 'JB')) = '42501' and pg_temp.err(pg_temp.fichas('DR', 'cocina', 'JC')) = '42501'
  and pg_temp.err(pg_temp.c(null, 'public.recetario_jefe_fichas(null, ''cocina'', null, ''p292a'')')) = '42501'
  and pg_temp.err(pg_temp.guardar('DC', 'cocina', 'EN', 'RE', 'PA', 'asi_lo_hacemos', '{}')) = '42501'
  and pg_temp.err(pg_temp.guardar('DB', 'barra', 'JB', 'RE', 'PA', 'asi_lo_hacemos', '{}')) = '42501'
  and pg_temp.err(pg_temp.guardar('DB', 'barra', 'JC', 'RE', 'PB', 'asi_lo_hacemos', '{}')) = '42501');

-- ── el jefe guarda y envía ─────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.set('C1', null, '{"lineas":[{"insumo_id":"{I1}","cantidad":12,"unidad":"g"},{"insumo_id":"{I2}","cantidad":30,"unidad":"ml"},{"insumo_nuevo":{"nombre":"Ficticio 292 sésamo","unidad_base":"g"},"cantidad":5,"unidad":"g"},{"subreceta_id":"{SP}","cantidad":40,"unidad":"g"}],"dudas":[{"texto":"No sé cuánto sésamo"}]}');
select pg_temp.set('G1', null, pg_temp.guardar('DC', 'cocina', 'JC', 'R1', 'PA', 'asi_lo_hacemos', (select txt from _k292 where k = 'C1'))::text);
select pg_temp.set('G1b', null, pg_temp.guardar('DC', 'cocina', 'JC', 'R1', 'PA', 'asi_lo_hacemos', (select txt from _k292 where k = 'C1'))::text);
select pg_temp.r('B01 guardar: idempotente por id (el mismo envío dos veces = una revisión)',
  ((select txt from _k292 where k = 'G1')::jsonb->>'nueva') = 'true' and ((select txt from _k292 where k = 'G1b')::jsonb->>'nueva') = 'false'
  and (select count(*) from public.inv_receta_propuestas where receta_id = pg_temp.k('PA')) = 1
  and (select sobre_version = pg_temp.k('VPA') and sobre_huella is not null from public.inv_receta_propuestas where id = pg_temp.k('R1')),
  (select txt from _k292 where k = 'G1'));
select pg_temp.set('B02a', null, pg_temp.guardar('DC', 'cocina', 'EO', 'R9', 'PA', 'asi_lo_hacemos', '{"lineas":[]}')::text);
select pg_temp.set('B02b', null, pg_temp.guardar('DZ', 'cocina', 'JZ', 'RZ', 'PA', 'asi_lo_hacemos', '{"lineas":[]}')::text);
select pg_temp.r('B02 una sola abierta por ficha y local: otro id → «otra_abierta» con la que hay; el jefe de B tiene la suya',
  ((select txt from _k292 where k = 'B02a')::jsonb->>'motivo') = 'otra_abierta' and ((select txt from _k292 where k = 'B02a')::jsonb->>'id') = pg_temp.k('R1')::text
  and ((select txt from _k292 where k = 'B02b')::jsonb->>'ok') = 'true'
  and (select location_id from public.inv_receta_propuestas where id = pg_temp.k('RZ')) = 'p292b');
select pg_temp.r('B03 contenido: unidad de otra medida, preparación que no es preparación, cantidad cero → 22023',
  pg_temp.err(pg_temp.guardar('DC', 'cocina', 'JC', 'R2', 'PC', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I1}","cantidad":10,"unidad":"ml"}]}')) = '22023'
  and pg_temp.err(pg_temp.guardar('DC', 'cocina', 'JC', 'R2', 'PC', 'asi_lo_hacemos', '{"lineas":[{"subreceta_id":"{PA}","cantidad":10,"unidad":"g"}]}')) = '22023'
  and pg_temp.err(pg_temp.guardar('DC', 'cocina', 'JC', 'R2', 'PC', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I1}","cantidad":0,"unidad":"g"}]}')) = '22023'
  and pg_temp.err(pg_temp.guardar('DC', 'cocina', 'JC', 'R2', 'PC', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I1}","subreceta_id":"{SP}","cantidad":1,"unidad":"g"}]}')) = '22023'
  and pg_temp.err(pg_temp.guardar('DC', 'cocina', 'JC', 'R2', 'PC', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"no-es-un-id","cantidad":1,"unidad":"g"}]}')) = '22023');
select pg_temp.r('B04 enviar: preparación sin rinde → 22023; con rinde, enviada; dos veces, «repetida»',
  (pg_temp.guardar('DC', 'cocina', 'JC', 'R3', 'SP', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I2}","cantidad":500,"unidad":"ml"}]}')->>'ok') = 'true'
  and pg_temp.err(pg_temp.enviar('DC', 'cocina', 'JC', 'R3')) = '22023'
  and (pg_temp.guardar('DC', 'cocina', 'JC', 'R3', 'SP', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I2}","cantidad":500,"unidad":"ml"}],"rinde":{"cantidad":450,"unidad":"g"}}')->>'ok') = 'true'
  and (pg_temp.enviar('DC', 'cocina', 'JC', 'R3')->>'estado') = 'enviada'
  and (pg_temp.enviar('DC', 'cocina', 'JC', 'R3')->>'repetida') = 'true'
  and (pg_temp.enviar('DC', 'cocina', 'JC', 'R1')->>'estado') = 'enviada');
select pg_temp.set('B05a', null, pg_temp.c('UB', pg_temp.ids('public.recetario_jefe_guardar(null, ''barra'', null, ''{RB}''::uuid, ''{PB}''::uuid, ''asi_lo_hacemos'', ''{"lineas":[{"insumo_id":"{I2}","cantidad":45,"unidad":"ml"}]}''::jsonb, ''{VPB}''::uuid, ''p292a'')'))::text);
select pg_temp.set('B05b', null, pg_temp.c('UB', pg_temp.ids('public.recetario_jefe_enviar(null, ''barra'', null, ''{RB}''::uuid, ''p292a'')'))::text);
select pg_temp.r('B05 por sesión: el jefe de Barra con usuario guarda y envía lo suyo; con Cocina → 42501; otro rol → 42501',
  ((select txt from _k292 where k = 'B05a')::jsonb->>'ok') = 'true' and ((select txt from _k292 where k = 'B05b')::jsonb->>'estado') = 'enviada'
  and pg_temp.err(pg_temp.c('UB', 'public.recetario_jefe_fichas(null, ''cocina'', null, ''p292a'')')) = '42501'
  and pg_temp.err(pg_temp.c('CK', 'public.recetario_jefe_fichas(null, ''cocina'', null, ''p292a'')')) = '42501'
  and (select perfil_id = pg_temp.k('UB') and aparato_id is null from public.inv_receta_propuestas where id = pg_temp.k('RB')),
  (select txt from _k292 where k = 'B05a'));

-- ── gerencia: ver, permisos ────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.set('PR', null, pg_temp.c('MA', 'public.recetario_propuestas(''p292a'')')::text);
select pg_temp.r('C01 propuestas: el manager de A lee (no publica); avisos de cambio grande, ingrediente nuevo, preparación sin publicar y dudas',
  ((select txt from _k292 where k = 'PR')::jsonb->>'puede_publicar') = 'false'
  and (select array_agg(a->>'tipo' order by a->>'tipo') from jsonb_array_elements((select txt from _k292 where k = 'PR')::jsonb->'propuestas') p,
          jsonb_array_elements(p->'avisos') a where p->>'id' = pg_temp.k('R1')::text) = array['cambio_grande', 'dudas', 'insumo_nuevo', 'sub_sin_publicar']
  and (select count(*) from jsonb_array_elements((select txt from _k292 where k = 'PR')::jsonb->'propuestas')) = 3,
  left((select txt from _k292 where k = 'PR'), 600));
select pg_temp.r('C02 RC-8: manager de B, cocina, anon → 42501; manager publica o deshace → 42501',
  pg_temp.err(pg_temp.c('MB', 'public.recetario_propuestas(''p292a'')')) = '42501'
  and pg_temp.err(pg_temp.c('CK', 'public.recetario_propuestas(''p292a'')')) = '42501'
  and pg_temp.err(pg_temp.c(null, 'public.recetario_propuestas(''p292a'')')) = '42501'
  and pg_temp.err(pg_temp.pub('MA', 'L9', array['R1'])) = '42501');

-- ── publicar ───────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.set('P1', null, pg_temp.pub('CO', 'L1', array['R1'])::text);
select pg_temp.set('VA1', ((select txt from _k292 where k = 'P1')::jsonb->'filas'->0->>'version')::uuid);
select pg_temp.r('D01 el contador publica (D-RC-2): versión 1 de la base, autor el contador, ingrediente nuevo creado, borrador importado descartado',
  (pg_temp.fila((select txt from _k292 where k = 'P1')::jsonb, 'R1')->>'resultado') = 'publicada'
  and (pg_temp.fila((select txt from _k292 where k = 'P1')::jsonb, 'R1')->>'borrador_importado_descartado') = 'true'
  and (select numero = 1 and location_id is null and publicado_por = pg_temp.k('CO') and creado_por = pg_temp.k('CO')
         from public.inv_receta_versiones where id = pg_temp.k('VA1'))
  and not exists (select 1 from public.inv_receta_versiones where id = pg_temp.k('VPA'))
  and (select count(*) from public.inv_receta_lineas where version_id = pg_temp.k('VA1')) = 4
  and exists (select 1 from public.inv_receta_insumos where nombre = 'Ficticio 292 sésamo' and unidad_base = 'g')
  and (select estado = 'publicada' and version_publicada = pg_temp.k('VA1') and lote_id = pg_temp.k('L1') from public.inv_receta_propuestas where id = pg_temp.k('R1'))
  and (select pasos = '[{"texto":"Paso ficticio uno"}]'::jsonb from public.inv_receta_versiones where id = pg_temp.k('VA1')),
  (select txt from _k292 where k = 'P1'));
select pg_temp.r('D02 D-RC-4: la primera versión vale hoy y también hacia atrás',
  pg_temp.vig('PA', pg_temp.hoy()) = pg_temp.k('VA1') and pg_temp.vig('PA', date '2026-01-01') = pg_temp.k('VA1')
  and pg_temp.vig('PA', date '2026-01-01', null) = pg_temp.k('VA1') and pg_temp.vig('PC', pg_temp.hoy()) is null);
select pg_temp.r('D03 publicar dos veces la misma revisión deja UNA versión (otro lote: «ya_publicada»; el mismo lote: «repetido»)',
  (pg_temp.fila(pg_temp.pub('CO', 'L2', array['R1']), 'R1')->>'resultado') = 'ya_publicada'
  and (pg_temp.pub('CO', 'L1', array['R1'])->>'repetido') = 'true'
  and pg_temp.nver('PA') = 1);
select pg_temp.r('D04 una publicada no cambia: el jefe guarda encima → «ya_publicada» (sin error crudo)',
  (pg_temp.guardar('DC', 'cocina', 'JC', 'R1', 'PA', 'asi_lo_hacemos', '{"lineas":[]}')->>'motivo') = 'ya_publicada');
create function pg_temp.update_cae(p_sql text) returns text language plpgsql as $f$
declare v text := 'paso';
begin
  begin execute p_sql; raise exception using errcode = 'XX292';
  exception when others then v := sqlstate; end;
  return v;
end $f$;
select pg_temp.r('D05 candados: revisión publicada, versión publicada, retiro y lote no se cambian ni se borran (42501)',
  pg_temp.update_cae(format('update public.inv_receta_propuestas set contenido = ''{}'' where id = %L', pg_temp.k('R1'))) = '42501'
  and pg_temp.update_cae(format('delete from public.inv_receta_propuestas where id = %L', pg_temp.k('R3'))) = '42501'
  and pg_temp.update_cae(format('update public.inv_receta_versiones set notas = ''x'' where id = %L', pg_temp.k('VA1'))) = '42501'
  and pg_temp.update_cae(format('update public.inv_receta_lotes set filas = ''[]'' where id = %L', pg_temp.k('L1'))) = '42501'
  and pg_temp.update_cae(format('delete from public.inv_receta_lotes where id = %L', pg_temp.k('L1'))) = '42501');
-- RC-11: el owner es jefe de Cocina (EO): lo que revisó por sesión no lo publica él; lo publica el contador
select pg_temp.c('OW', pg_temp.ids('public.recetario_jefe_guardar(null, ''cocina'', null, ''{R4}''::uuid, ''{PS}''::uuid, ''asi_lo_hacemos'', ''{"lineas":[{"insumo_id":"{I1}","cantidad":150,"unidad":"g"}]}''::jsonb, null, ''p292a'')'));
select pg_temp.c('OW', pg_temp.ids('public.recetario_jefe_enviar(null, ''cocina'', null, ''{R4}''::uuid, ''p292a'')'));
create function pg_temp.rc11() returns boolean language plpgsql as $f$
declare v jsonb;
begin
  v := pg_temp.pub('OW', 'L3', array['R4']);
  return (pg_temp.fila(v, 'R4')->>'resultado') = 'la_reviso_quien_publica' and pg_temp.nver('PS') = 0;
end $f$;
select pg_temp.r('D06 RC-11: quien revisó no publica lo suyo (y no queda versión); el jefe de la tablet tampoco por su usuario',
  pg_temp.rc11());
select pg_temp.set('D07', null, pg_temp.pub('CO', 'L4', array['R4'])::text);
select pg_temp.r('D07 lo publica otro (contador): ok', (pg_temp.fila((select txt from _k292 where k = 'D07')::jsonb, 'R4')->>'resultado') = 'publicada' and pg_temp.nver('PS') = 1);
select pg_temp.r('D08 manager de A y la 246: el manager sigue sin escribir la base; el contador crea insumos y recetas, no los cambia',
  pg_temp.err(pg_temp.c('MA', pg_temp.ids('public.recetario_version_guardar(''{PC}''::uuid, null, null, ''{}''::jsonb, ''[]''::jsonb)'))) = '42501'
  and pg_temp.err(pg_temp.c('CO', 'public.recetario_insumo_guardar(null, ''Ficticio 292 nuevo co'', ''g'')')) = 'ACEPTÓ'
  and pg_temp.err(pg_temp.c('CO', pg_temp.ids('public.recetario_insumo_guardar(''{I1}''::uuid, ''Ficticio 292 cambiado'', ''g'')'))) = '42501'
  and pg_temp.err(pg_temp.c('CO', 'public.recetario_receta_guardar(null, ''Ficticio 292 receta co'', ''cocina'', ''plato'')')) = 'ACEPTÓ'
  and pg_temp.err(pg_temp.c('CO', pg_temp.ids('public.recetario_receta_guardar(''{PC}''::uuid, ''x'', ''cocina'', ''plato'')'))) = '42501'
  and pg_temp.err(pg_temp.c('CK', 'public.recetario_insumo_guardar(null, ''Ficticio 292 nuevo ck'', ''g'')')) = '42501');

-- ── volver a publicar: tipo de cambio, «cambia desde», «corrige un error» ─────────────────────────────────────────
select pg_temp.guardar('DC', 'cocina', 'JC', 'R5', 'PA', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I1}","cantidad":100,"unidad":"g"}]}');
select pg_temp.enviar('DC', 'cocina', 'JC', 'R5');
select pg_temp.set('E01', null, pg_temp.pub('CO', 'L5', array['R5'])::text);
select pg_temp.r('E01 una ficha ya publicada pide el tipo de cambio («falta_tipo_de_cambio») y no publica',
  (pg_temp.fila((select txt from _k292 where k = 'E01')::jsonb, 'R5')->>'resultado') = 'falta_tipo_de_cambio' and pg_temp.nver('PA') = 1);
select pg_temp.set('P6', null, pg_temp.pub('CO', 'L6', array['R5'], 'cambia_desde')::text);
select pg_temp.set('VA2', ((select txt from _k292 where k = 'P6')::jsonb->'filas'->0->>'version')::uuid);
-- historia simulada (la 246 no deja fechas pasadas): v1 desde el 1-ene, v2 desde el 1-feb
alter table public.inv_receta_versiones disable trigger trg_inv_receta_versiones_inmutable;
update public.inv_receta_versiones set vigente_desde = '2026-01-01 08:00-06' where id = pg_temp.k('VA1');
update public.inv_receta_versiones set vigente_desde = '2026-02-01 08:00-06' where id = pg_temp.k('VA2');
alter table public.inv_receta_versiones enable trigger trg_inv_receta_versiones_inmutable;
select pg_temp.r('E02 «cambia desde»: cada día usa la versión de su día',
  pg_temp.vig('PA', date '2026-01-15') = pg_temp.k('VA1') and pg_temp.vig('PA', date '2026-02-10') = pg_temp.k('VA2')
  and pg_temp.vig('PA', pg_temp.hoy()) = pg_temp.k('VA2') and pg_temp.vig('PA', date '2025-06-01') = pg_temp.k('VA1'));
select pg_temp.guardar('DC', 'cocina', 'JC', 'R6', 'PA', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I1}","cantidad":110,"unidad":"g"}]}');
select pg_temp.enviar('DC', 'cocina', 'JC', 'R6');
select pg_temp.set('P7', null, pg_temp.pub('CO', 'L7', array['R6'], 'corrige_error')::text);
select pg_temp.set('VA3', ((select txt from _k292 where k = 'P7')::jsonb->'filas'->0->>'version')::uuid);
create function pg_temp.e03() returns boolean language sql as $f$
  select pg_temp.vig('PA', date '2026-02-10') = pg_temp.k('VA3') and pg_temp.vig('PA', date '2026-01-15') = pg_temp.k('VA1')
     and pg_temp.vig('PA', pg_temp.hoy()) = pg_temp.k('VA3') $f$;
select pg_temp.r('E03 «corrige un error» de la v2: en todo su período vale la v3 (no vuelve la v1); antes, la v1',
  pg_temp.e03() and (select motivo = 'corrige_error' and corregida_por = pg_temp.k('VA3') from public.inv_receta_retiros where version_id = pg_temp.k('VA2'))
  and pg_temp.nver('PA') = 3, (select txt from _k292 where k = 'P7'));
-- futuro: el 1-feb del año que viene
select pg_temp.guardar('DC', 'cocina', 'JC', 'R7', 'PC', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I1}","cantidad":70,"unidad":"g"}]}');
select pg_temp.enviar('DC', 'cocina', 'JC', 'R7');
select pg_temp.set('PC1', ((pg_temp.pub('CO', 'L8', array['R7']))->'filas'->0->>'version')::uuid);
select pg_temp.guardar('DC', 'cocina', 'JC', 'R8', 'PC', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I1}","cantidad":90,"unidad":"g"}]}');
select pg_temp.enviar('DC', 'cocina', 'JC', 'R8');
select pg_temp.set('PC2', ((pg_temp.pub('CO', 'LC', array['R8'], 'cambia_desde', pg_temp.hoy() + 10))->'filas'->0->>'version')::uuid);
select pg_temp.r('E04 «cambia desde» un día que viene: hasta ese día vale la anterior',
  pg_temp.vig('PC', pg_temp.hoy()) = pg_temp.k('PC1') and pg_temp.vig('PC', pg_temp.hoy() + 10) = pg_temp.k('PC2')
  and pg_temp.err(pg_temp.pub('CO', 'LD', array['R8'], 'cambia_desde', pg_temp.hoy() - 1)) = '22023');

-- ── deshacer ───────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.set('PBL', null, pg_temp.pub('OW', 'LB', array['RB'])::text);
select pg_temp.set('VB1', ((select txt from _k292 where k = 'PBL')::jsonb->'filas'->0->>'version')::uuid);
create function pg_temp.deshacer_pb() returns boolean language plpgsql as $f$
declare v jsonb;
begin
  v := pg_temp.desh('OW', 'LB');
  return (v->>'deshechos') = '1' and pg_temp.vig('PB', pg_temp.hoy()) is null
     and pg_temp.vig('PB', date '2026-01-01') is null and pg_temp.nver('PB') = 1
     and exists (select 1 from public.inv_receta_versiones where id = pg_temp.k('VB1') and estado = 'publicada')
     and (select estado = 'enviada' and version_publicada is null from public.inv_receta_propuestas where id = pg_temp.k('RB'));
end $f$;
select pg_temp.set('F01a', null, pg_temp.desh('MA', 'LB')::text);
select pg_temp.set('F01v', pg_temp.vig('PB', pg_temp.hoy()));
select pg_temp.r('F01 deshacer: la ficha queda sin versión vigente, la historia intacta, la revisión vuelve a «enviada»',
  pg_temp.err((select txt from _k292 where k = 'F01a')::jsonb) = '42501' and pg_temp.k('F01v') = pg_temp.k('VB1') and pg_temp.deshacer_pb());
select pg_temp.set('F02a', null, pg_temp.desh('OW', 'LB')::text);
select pg_temp.set('F02b', null, pg_temp.pub('CO', 'L9', array['RB'])::text);
select pg_temp.r('F02 deshacer dos veces: «ya_deshecho»; volver a publicar lo mismo: la 246 dice «sin cambios», se anula el retiro y vuelve a valer (una sola versión)',
  ((select txt from _k292 where k = 'F02a')::jsonb->>'ya_deshecho') = 'true' and (pg_temp.fila((select txt from _k292 where k = 'F02b')::jsonb, 'RB')->>'resultado') = 'sin_cambios'
  and pg_temp.vig('PB', pg_temp.hoy()) = pg_temp.k('VB1') and pg_temp.nver('PB') = 1
  and (select count(*) from public.inv_receta_retiros where version_id = pg_temp.k('VB1') and anulado_en is null) = 0,
  (select txt from _k292 where k = 'F02b'));
select pg_temp.set('F03a', null, pg_temp.desh('CO', 'L7')::text);
select pg_temp.r('F03 deshacer la corrección: vuelve la v2 en su período y el retiro queda anulado (no borrado)',
  ((select txt from _k292 where k = 'F03a')::jsonb->>'deshechos') = '1'
  and pg_temp.vig('PA', date '2026-02-10') = pg_temp.k('VA2') and pg_temp.vig('PA', pg_temp.hoy()) = pg_temp.k('VA2')
  and (select anulado_en is not null from public.inv_receta_retiros where version_id = pg_temp.k('VA2') and motivo = 'corrige_error')
  and (select estado from public.inv_receta_propuestas where id = pg_temp.k('R6')) = 'enviada', (select txt from _k292 where k = 'F03a'));
select pg_temp.set('F04a', null, pg_temp.desh('CO', 'L1')::text);
select pg_temp.r('F04 deshacer el primer lote de PA (después se publicaron otras): no se toca y se informa',
  ((select txt from _k292 where k = 'F04a')::jsonb->>'cambiados_despues') = '1' and pg_temp.vig('PA', date '2026-01-15') = pg_temp.k('VA1'));

-- G-037 (#438): deshacer exige rol de gerencia y cuenta activa ANTES de mirar el lote; el autor degradado o inactivo no deshace
create function pg_temp.f05() returns boolean language plpgsql as $f$
declare v_deg text; v_ina text; v_nolote text;
begin
  begin
    update public.profiles set role = 'salonero' where id = pg_temp.k('CO');
    v_deg := pg_temp.err(pg_temp.desh('CO', 'L8'));
    v_nolote := pg_temp.err(pg_temp.c('CO', format('public.inv_receta_lote_deshacer(%L::uuid)', gen_random_uuid())));
    update public.profiles set role = 'contador', is_active = false where id = pg_temp.k('CO');
    v_ina := pg_temp.err(pg_temp.desh('CO', 'L8'));
    raise exception 'F05:%:%:%', v_deg, v_ina, v_nolote;
  exception when others then
    return sqlerrm = 'F05:42501:42501:42501';
  end;
end $f$;
select pg_temp.r('F05 G-037: el autor del lote degradado a salonero o inactivo → 42501; lote inexistente con rol inválido → 42501 (no «no existe»)',
  pg_temp.f05() and pg_temp.err(pg_temp.c('CO', format('public.inv_receta_lote_deshacer(%L::uuid)', gen_random_uuid()))) = '22023');
-- aparato vencido: más de 35 días sin uso (regla de _inv_aparato de la 244) → 42501
create function pg_temp.a06() returns boolean language plpgsql as $f$
declare v text;
begin
  begin
    update public.inv_dispositivos set ultimo_uso = now() - interval '36 days' where id = pg_temp.k('DC');
    v := pg_temp.err(pg_temp.fichas('DC', 'cocina', 'JC'));
    raise exception 'A06:%', v;
  exception when others then
    return sqlerrm = 'A06:42501';
  end;
end $f$;
select pg_temp.r('A06 credencial de aparato vencida (más de 35 días sin uso) → 42501 en recetario_jefe_fichas', pg_temp.a06());

-- ── devolver ───────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.set('G01a', null, pg_temp.c('CO', format('public.recetario_propuesta_devolver(%L::uuid, null)', pg_temp.k('R3')))::text);
select pg_temp.set('G01b', null, pg_temp.c('MA', format('public.recetario_propuesta_devolver(%L::uuid, ''x'')', pg_temp.k('R3')))::text);
select pg_temp.set('G01c', null, pg_temp.c('CO', format('public.recetario_propuesta_devolver(%L::uuid, ''Revisar una cantidad'')', pg_temp.k('R3')))::text);
select pg_temp.set('G01d', null, pg_temp.fichas('DC', 'cocina', 'JC')::text);
select pg_temp.set('G01e', null, pg_temp.guardar('DC', 'cocina', 'JC', 'R3', 'SP', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I2}","cantidad":400,"unidad":"ml"}],"rinde":{"cantidad":380,"unidad":"g"}}')::text);
select pg_temp.set('G01f', null, pg_temp.enviar('DC', 'cocina', 'JC', 'R3')::text);
select pg_temp.r('G01 devolver: motivo obligatorio; vuelve al jefe primera en su lista; guardar y enviar de nuevo',
  pg_temp.err((select txt from _k292 where k = 'G01a')::jsonb) = '22023' and pg_temp.err((select txt from _k292 where k = 'G01b')::jsonb) = '42501' and ((select txt from _k292 where k = 'G01c')::jsonb->>'estado') = 'devuelta'
  and ((select txt from _k292 where k = 'G01d')::jsonb->'fichas'->0->>'id') = pg_temp.k('SP')::text and ((select txt from _k292 where k = 'G01d')::jsonb->'fichas'->0->'revision'->>'motivo') = 'Revisar una cantidad'
  and ((select txt from _k292 where k = 'G01e')::jsonb->>'estado') = 'abierta' and ((select txt from _k292 where k = 'G01f')::jsonb->>'estado') = 'enviada');
select pg_temp.set('G02a', null, pg_temp.guardar('DC', 'cocina', 'JC', 'R2', 'PC', 'asi_lo_hacemos', '{"lineas":[{"insumo_nuevo":{"nombre":"Ficticio 292 vinagre","unidad_base":"g"},"cantidad":5,"unidad":"g"}]}')::text);
select pg_temp.set('G02b', null, pg_temp.enviar('DC', 'cocina', 'JC', 'R2')::text);
select pg_temp.set('G02c', null, pg_temp.c('CO', format('public.recetario_propuestas_publicar(gen_random_uuid(), ''p292a'', array[%L, %L]::uuid[], ''cambia_desde'')', pg_temp.k('R2'), pg_temp.k('R3')))::text);
select pg_temp.r('G02 un lote con una fila que la base rechaza: esa queda «error» y la otra se publica',
  ((select txt from _k292 where k = 'G02a')::jsonb->>'ok') = 'true' and ((select txt from _k292 where k = 'G02b')::jsonb->>'ok') = 'true'
  and (pg_temp.fila((select txt from _k292 where k = 'G02c')::jsonb, 'R2')->>'resultado') = 'error' and (pg_temp.fila((select txt from _k292 where k = 'G02c')::jsonb, 'R3')->>'resultado') = 'publicada' and ((select txt from _k292 where k = 'G02c')::jsonb->>'publicadas') = '1',
  (select txt from _k292 where k = 'G02c'));

-- ── privilegios, anon, I5 ──────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('H01 tablas: anon y authenticated no leen ni escriben directo (RLS sin políticas ni grants)',
  pg_temp.err(pg_temp.c(null, 'select count(*) from public.inv_receta_propuestas')) = '42501'
  and pg_temp.err(pg_temp.c('OW', 'select count(*) from public.inv_receta_retiros')) = '42501'
  and pg_temp.err(pg_temp.c('CO', 'select count(*) from public.inv_receta_lotes')) = '42501'
  and (select bool_and(c.relrowsecurity) from pg_class c where c.oid in ('public.inv_receta_propuestas'::regclass, 'public.inv_receta_retiros'::regclass, 'public.inv_receta_lotes'::regclass)));
select pg_temp.r('H02 anon ejecuta SOLO las tres del jefe (con credencial); las internas, nadie de afuera',
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
      and p.proname in ('_recetario_vigente', '_recetario_publicada_base', '_recetario_hoy', '_recetario_fuente', '_recetario_lineas_json',
                        '_recetario_contenido_json', '_recetario_contenido_normalizar', '_recetario_jefe', 'recetario_jefe_fichas',
                        'recetario_jefe_guardar', 'recetario_jefe_enviar', 'recetario_propuestas', 'recetario_propuestas_publicar',
                        'recetario_propuesta_devolver', 'inv_receta_lote_deshacer', '_recetario_puede_escribir', 'recetario_insumo_guardar',
                        'recetario_receta_guardar'))
    = array['recetario_jefe_enviar', 'recetario_jefe_fichas', 'recetario_jefe_guardar']
  and not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
                   and p.proname in ('_recetario_vigente', '_recetario_jefe', '_recetario_contenido_normalizar', '_recetario_fuente')));
select pg_temp.r('H03 seguridad de las funciones nuevas: SECURITY DEFINER con search_path fijo; ninguna escribe cash_movements, inv_movimientos ni usa pg_net',
  not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
                and p.proname in ('_recetario_vigente', '_recetario_jefe', 'recetario_jefe_fichas', 'recetario_jefe_guardar', 'recetario_jefe_enviar',
                                  'recetario_propuestas', 'recetario_propuestas_publicar', 'recetario_propuesta_devolver', 'inv_receta_lote_deshacer')
                and (not p.prosecdef or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
                     or p.prosrc ~* '(cash_movements|inv_movimientos|net\.http)')));

-- ── mutaciones (cada una en una subtransacción que se deshace) ─────────────────────────────────────────────────────
create temp table _m292 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    if p_fn is not null then
      -- sin sangría (el ancla viene compactada; así sirve igual con la 292 recién aplicada en la transacción o ya aplicada)
      select regexp_replace(pg_get_functiondef(p_fn::regprocedure), '\n[ \t]+', E'\n', 'g') into v_def;
      if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
      execute replace(v_def, p_de, p_a);
    end if;
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m292 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 80) || ')' end,
                              case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- revisión nueva para que el chequeo de RC-11 vuelva a correr (PS ya está publicada: otra ficha, PC tiene R2 enviada)
select pg_temp.c('OW', pg_temp.ids('public.recetario_jefe_guardar(null, ''cocina'', null, ''{RC}''::uuid, ''{SP}''::uuid, ''asi_lo_hacemos'', ''{"lineas":[{"insumo_id":"{I2}","cantidad":300,"unidad":"ml"}],"rinde":{"cantidad":280,"unidad":"g"}}''::jsonb, null, ''p292a'')'));
select pg_temp.c('OW', pg_temp.ids('public.recetario_jefe_enviar(null, ''cocina'', null, ''{RC}''::uuid, ''p292a'')'));
create function pg_temp.rc11b() returns boolean language plpgsql as $f$
begin
  return (pg_temp.fila(pg_temp.c('OW', format('public.recetario_propuestas_publicar(gen_random_uuid(), ''p292a'', array[%L]::uuid[], ''cambia_desde'')', pg_temp.k('RC'))), 'RC')->>'resultado')
         = 'la_reviso_quien_publica';
end $f$;
-- PB: otra versión publicada y deshecha → vuelve a valer VB1 (los chequeos de m4 y m6)
create function pg_temp.deshacer_pb_otra() returns boolean language plpgsql as $f$
declare v jsonb; nv uuid;
begin
  perform pg_temp.guardar('DB', 'barra', 'JB', 'RX', 'PB', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I2}","cantidad":75,"unidad":"ml"}]}');
  perform pg_temp.enviar('DB', 'barra', 'JB', 'RX');
  v := pg_temp.pub('CO', 'LX', array['RX'], 'cambia_desde');
  nv := (pg_temp.fila(v, 'RX')->>'version')::uuid;
  if nv is null or pg_temp.vig('PB', pg_temp.hoy()) <> nv then return false; end if;
  v := pg_temp.desh('CO', 'LX');
  return pg_temp.vig('PB', pg_temp.hoy()) = pg_temp.k('VB1') and pg_temp.vig('PB', date '2026-01-01') = pg_temp.k('VB1');
end $f$;
-- PA: «corrige un error» de la v2 (otra vez, con contenido nuevo) → en el período de la v2 vale la corrección (m5, m5b)
create function pg_temp.corregir_pa_otra() returns boolean language plpgsql as $f$
declare v jsonb; nv uuid;
begin
  perform pg_temp.guardar('DC', 'cocina', 'JC', 'R6', 'PA', 'asi_lo_hacemos', '{"lineas":[{"insumo_id":"{I1}","cantidad":115,"unidad":"g"}]}');
  perform pg_temp.enviar('DC', 'cocina', 'JC', 'R6');
  v := pg_temp.pub('CO', 'LY', array['R6'], 'corrige_error');
  nv := (pg_temp.fila(v, 'R6')->>'version')::uuid;
  return nv is not null and pg_temp.vig('PA', date '2026-02-10') = nv and pg_temp.vig('PA', date '2026-01-15') = pg_temp.k('VA1');
end $f$;
select pg_temp.r('M00 controles sin mutar (sin dejar rastro): RC-11, deshacer otra versión de PB, corregir otra vez la v2 de PA',
  pg_temp.sin_rastro('pg_temp.rc11b()') and pg_temp.sin_rastro('pg_temp.deshacer_pb_otra()') and pg_temp.sin_rastro('pg_temp.corregir_pa_otra()'));
select pg_temp.mutar('m1 dejar publicar al que revisó', 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)',
  'if v_uid = p.perfil_id or v_uid = any (p.revisores_perfil) or p.revisores && v_mis_emp then', 'if false then', 'pg_temp.rc11b()');
select pg_temp.mutar('m2 permitir cambiar una revisión publicada', 'public._recetario_propuesta_candado()',
  'if old.estado = ''publicada'' and', 'if false and',
  format('pg_temp.update_cae(%L) = ''42501''', format('update public.inv_receta_propuestas set contenido = ''{}'' where id = %L', pg_temp.k('R1'))));
select pg_temp.mutar('m3 quitar el filtro de área (lectura del jefe)', 'public.recetario_jefe_fichas(text,text,uuid,text)',
  'where r.activa and public._recetario_area_jefe(r.area) = p_area', 'where r.activa', 'pg_temp.a02()');
select pg_temp.mutar('m3b quitar el filtro de área (guardar del jefe)', 'public.recetario_jefe_guardar(text,text,uuid,uuid,uuid,text,jsonb,uuid,text)',
  'if not found or public._recetario_area_jefe(v_rec.area) is distinct from p_area then', 'if not found then',
  format('pg_temp.err(pg_temp.guardar(''DB'', ''barra'', ''JB'', ''RE'', ''PA'', ''asi_lo_hacemos'', ''{}'')) = ''42501'''));
select pg_temp.mutar('m4 ignorar el retiro al buscar la vigente', 'public._recetario_vigente(uuid,text,date)',
  'and not exists (select 1 from public.inv_receta_retiros t
                        where t.version_id = v.id and t.anulado_en is null and t.motivo = ''deshacer'')
  ), pick', '), pick',
  'pg_temp.deshacer_pb_otra()');
select pg_temp.mutar('m5 al corregir un error de la v2 vuelve a valer la v1 en su período', 'public._recetario_vigente(uuid,text,date)',
  't.anulado_en is null and t.motivo = ''deshacer'')
  ), pick', 't.anulado_en is null)
  ), pick', 'pg_temp.corregir_pa_otra()');
select pg_temp.mutar('m5b sin seguir la corrección (vale la versión mala)', 'public._recetario_vigente(uuid,text,date)',
  'select id from cadena order by n desc limit 1', 'select id from pick', 'pg_temp.corregir_pa_otra()');
select pg_temp.mutar('m6 deshacer no retira (la versión sigue vigente)', 'public.inv_receta_lote_deshacer(uuid)',
  'insert into public.inv_receta_retiros (version_id, motivo, lote_id, hecho_por) values (v_ver.id, ''deshacer'', p_lote, v_uid);', 'null;',
  'pg_temp.deshacer_pb_otra()');
select pg_temp.mutar('m7 el mismo lote dos veces (reintento) no se reconoce', 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)',
  'select * into v_lote from public.inv_receta_lotes where id = p_lote;
  if found then', 'select * into v_lote from public.inv_receta_lotes where id = p_lote;
  if false then', '(pg_temp.pub(''CO'', ''L1'', array[''R1''])->>''repetido'') = ''true''');
select pg_temp.mutar('m7b publicar otra vez una revisión ya publicada', 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)',
  'if p.estado = ''publicada'' then', 'if false then', '(pg_temp.fila(pg_temp.pub(''CO'', ''LM'', array[''R1'']), ''R1'')->>''resultado'') = ''ya_publicada''');
select pg_temp.mutar('m8 el aparato recibe un costo', 'public.recetario_jefe_fichas(text,text,uuid,text)',
  '''id'', f.id, ''nombre'', f.nombre,', '''id'', f.id, ''costo_plato'', 1, ''nombre'', f.nombre,', 'pg_temp.a02()');
select pg_temp.mutar('m9 guarda cualquier empleado (sin la marca de jefe vigente)', 'public._recetario_jefe(text,text,uuid,text)',
  'if v_emp is null or not exists (', 'if v_emp is null or false and not exists (',
  'pg_temp.err(pg_temp.guardar(''DC'', ''cocina'', ''EN'', ''RE'', ''PC'', ''asi_lo_hacemos'', ''{}'')) = ''42501''');
select pg_temp.mutar('m10 manager de otro local lee las propuestas', 'public.recetario_propuestas(text,text)',
  'or p_local is null or not (p_local = any (public._recetario_mis_locales()))', 'or p_local is null',
  'pg_temp.err(pg_temp.c(''MB'', ''public.recetario_propuestas(''''p292a'''')'')) = ''42501''');
select pg_temp.mutar('m11 el manager publica', 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)',
  'v_rol not in (''owner'', ''contador'')', 'v_rol not in (''owner'', ''contador'', ''manager'')',
  'pg_temp.err(pg_temp.pub(''MA'', ''L9'', array[''R1''])) = ''42501''');
select pg_temp.mutar('m13 la tablet recibe el glosario entero', 'public.recetario_jefe_fichas(text,text,uuid,text)',
  'where i.activo
and exists (', 'where i.activo
and true or exists (', 'pg_temp.a05()');
select pg_temp.mutar('m13b la tablet recibe las preparaciones de otra área', 'public.recetario_jefe_fichas(text,text,uuid,text)',
  'and (public._recetario_area_jefe(p.area) = p_area', 'and (true', 'pg_temp.a05()');
select pg_temp.mutar('m14 deshacer vuelve al chequeo viejo (el autor sin rol vigente deshace; «no existe» antes que el permiso)', 'public.inv_receta_lote_deshacer(uuid)',
  'if v_uid is null or v_rol not in (''owner'', ''contador'', ''manager'')
or not exists (select 1 from public.profiles pf where pf.id = v_uid and pf.is_active) then', 'if v_uid is null then',
  'pg_temp.f05()');
select pg_temp.mutar('m12 la primera versión no vale hacia atrás', 'public._recetario_vigente(uuid,text,date)',
  'select c.id from c
     order by', 'select c.id from c where c.ya
     order by',
  'pg_temp.vig(''PA'', date ''2025-06-01'') = pg_temp.k(''VA1'')');

-- P2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- dato real del lugar donde corre (staging: su recetario de santa-teresa con un aparato y un jefe de la prueba)
do $p2real$
declare t0 timestamptz; v jsonb; n int; e uuid := gen_random_uuid(); r int;
begin
  perform set_config('t292.p2', '', true); perform set_config('t292.p2max', '0', true);
  if exists (select 1 from public.locations where id = 'santa-teresa') then
    insert into public.employees (id, full_name, role, is_active, location_id) values (e, 'Ficticio P2', 'cocina', true, 'santa-teresa');
    insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values (e, 'santa-teresa', 'cocina', true, pg_temp.k('OW'));
    insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, ultimo_uso)
    values ('santa-teresa', 'Tablet 292 P2', array['cocina'], encode(sha256(convert_to(repeat('j', 40), 'UTF8')), 'hex'), pg_temp.k('OW'), now());
    select count(*) into r from public.inv_recetas;
    t0 := clock_timestamp();
    v := public.recetario_jefe_fichas(repeat('j', 40), 'cocina', e, null);
    perform set_config('t292.p2', format('real santa-teresa (%s recetas): fichas del jefe de Cocina %s ms (%s fichas, %s kB)', r,
      round(extract(epoch from clock_timestamp() - t0) * 1000), jsonb_array_length(v->'fichas'), length(v::text) / 1024), true);
    perform set_config('t292.p2max', round(extract(epoch from clock_timestamp() - t0) * 1000)::text, true);
  end if;
end $p2real$;
-- sintético: 300 fichas de cocina con borrador importado de 6 líneas, 300 revisiones enviadas, publicar 100 en un lote
do $p2sint$
declare t0 timestamptz; v jsonb; t1 numeric; t2 numeric; t3 numeric; t4 numeric; i int; rid uuid; ids uuid[] := '{}';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  for i in 1 .. 300 loop
    rid := ('00000000-0000-4000-8293-' || lpad(to_hex(i), 12, '0'))::uuid;
    insert into public.inv_recetas (id, nombre, area, tipo) values (rid, 'P2 292 ficha ' || i, case when i % 2 = 0 then 'cocina' else 'sushi' end, 'plato');
    perform public.recetario_version_guardar(rid, null, null, '{"pasos":[{"texto":"p"}]}'::jsonb,
      (select jsonb_agg(jsonb_build_object('insumo_id', pg_temp.k('I1'), 'cantidad', 10 + g, 'unidad', 'g')) from generate_series(1, 6) g));
  end loop;
  perform set_config('request.jwt.claims', '', true);
  t0 := clock_timestamp();
  for i in 1 .. 300 loop
    rid := ('00000000-0000-4000-8293-' || lpad(to_hex(i), 12, '0'))::uuid;
    perform public.recetario_jefe_guardar(pg_temp.cred('DC'), 'cocina', pg_temp.k('JC'), ('00000000-0000-4000-8294-' || lpad(to_hex(i), 12, '0'))::uuid,
      rid, 'asi_lo_hacemos', jsonb_build_object('lineas', jsonb_build_array(jsonb_build_object('insumo_id', pg_temp.k('I1'), 'cantidad', i, 'unidad', 'g'))), null);
    perform public.recetario_jefe_enviar(pg_temp.cred('DC'), 'cocina', pg_temp.k('JC'), ('00000000-0000-4000-8294-' || lpad(to_hex(i), 12, '0'))::uuid);
    if i <= 100 then ids := ids || ('00000000-0000-4000-8294-' || lpad(to_hex(i), 12, '0'))::uuid; end if;
  end loop;
  t1 := round(extract(epoch from clock_timestamp() - t0) * 1000 / 300.0, 1);
  t0 := clock_timestamp();
  v := public.recetario_jefe_fichas(pg_temp.cred('DC'), 'cocina', pg_temp.k('JC'), null);
  t2 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('CO'), 'role', 'authenticated')::text, true);
  t0 := clock_timestamp();
  perform public.recetario_propuestas('p292a');
  t3 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  perform public.recetario_propuestas_publicar(gen_random_uuid(), 'p292a', ids, 'cambia_desde');
  t4 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('t292.p2', current_setting('t292.p2', true) || format(' · sintético (300 fichas de 6 líneas, 300 revisiones): guardar+enviar %s ms c/u, fichas del jefe %s ms (%s fichas), propuestas %s ms, publicar 100 en un lote %s ms',
    t1, t2, jsonb_array_length(v->'fichas'), t3, t4), true);
  perform set_config('t292.p2max', greatest(current_setting('t292.p2max', true)::numeric, t2, t3, t4)::text, true);
  t0 := clock_timestamp();
  perform public._recetario_vigente(r.id, 'p292a', d) from public.inv_recetas r, (values (pg_temp.hoy()), (date '2026-01-01')) x(d);
  perform set_config('t292.p2', current_setting('t292.p2', true) || format(' · vigente de todas las recetas × 2 días %s ms', round(extract(epoch from clock_timestamp() - t0) * 1000)), true);
end $p2sint$;
select pg_temp.r('P2 fichas del jefe, propuestas y publicar 100 < 3000 ms', current_setting('t292.p2max', true)::numeric < 3000, current_setting('t292.p2max', true) || ' ms');

-- ── vuelta atrás ───────────────────────────────────────────────────────────────────────────────────────────────────
-- con datos de personas, las tablas se quedan; las funciones se van y las tres de la 246 vuelven a su cuerpo
-- @@292R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: funciones fuera, las tres de la 246 con su md5 de la 246, tablas con datos se quedan',
  to_regprocedure('public._recetario_vigente(uuid,text,date)') is null and to_regprocedure('public.recetario_jefe_fichas(text,text,uuid,text)') is null
  and to_regprocedure('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)') is null
  and (select string_agg(md5(prosrc), ',' order by proname) from pg_proc where pronamespace = 'public'::regnamespace
        and proname in ('_recetario_puede_escribir', 'recetario_insumo_guardar', 'recetario_receta_guardar'))
      = '02ac71bf2a3d85e60cc568bc6d50d0d7,fa0cee06e7d5188b37d5aa566d96440d,ea93ebe426dc361cbb0d454d6705f086'
  and to_regclass('public.inv_receta_propuestas') is not null
  and pg_temp.err(pg_temp.c('CO', 'public.recetario_insumo_guardar(null, ''Ficticio 292 post'', ''g'')')) = '42501');

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 400) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r292;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m292;
  if v_ok < v_esp or v_esp <> 38 or v_mut_mal > 0 then
    raise exception '292-FALLAN: pasaron % de % (esperados 38) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, current_setting('t292.p2', true);
  end if;
  raise exception '292-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, current_setting('t292.p2', true);
end
$fin$;
