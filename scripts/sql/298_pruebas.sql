-- 298_pruebas · Recetario PR 6: esquema de vínculos (N3 lo que se vende → ficha, N4 ingrediente → producto, N8 preguntas,
-- lotes con deshacer, salud de recetas, el gancho de baja de producto).
-- Corre en STAGING con el conector (o en una base con la 292), en UNA transacción descartada: aplica la 298 (salvo
-- --ya-aplicada), corre los casos, cada MUTACIÓN (función rota a propósito con pg_get_functiondef + replace, en una
-- subtransacción que se deshace), mide P2 (dato del lugar + volumen sintético: 300 fichas y 700 códigos), aplica el
-- rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/298_pruebas.py.
-- G01–G16 (hallazgos del verificador, 21-dic): ningún vínculo queda mal en silencio; cada uno con su mutación (m13–m32).
-- Lo que necesita dos sesiones (candados, doble toque, baja del producto) está en scripts/sql/298_concurrencia.py.
-- Resultado: «298-OK …» o «298-FALLAN …».
--
-- MARCADORES: «-- @@298@@» → cuerpo de la 298 sin begin/commit (vacío con --ya-aplicada); «-- @@298R@@» → rollback.
--
-- Todo ficticio. Locales p298a y p298b. Usuarios: OW owner · CO contador · MA manager de A · MB manager de B · CK cocina
-- de A. Empleados de A: JC jefe de Cocina (sin usuario) · JB jefe de Barra. Aparato DC (A, Cocina).
-- Productos de A: PG (g, 1 kg, costo) · PH (g, 1 kg, costo) · PM (ml, 750 ml, costo) · PU (ud, costo) · PX (g, sin
-- contenido). De B: PB. Ingredientes: IG (g) · IM (ml) · IW (g, se compra por litro: PM) · IU (ud).
-- Fichas: RA plato (IG 120 g, IM 30 ml) · RS preparación (IG 900 g, rinde 900 g) · RB plato (RS 40 g, IW 20 g).
-- Códigos de A: C1 (60 % de la venta) · C2 (30 %) · C3 (10 %) · C4 · C5. De B: CB.
begin;
-- @@298@@   (aquí va el cuerpo de la 298 sin begin/commit)
create temp table _r298 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m298 (mut text, cae boolean) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r298 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k298 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k298 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k298 where k = p_k $f$;
insert into _k298 (k, id) values
  ('OW', '00000000-0000-4000-8298-0000000000a0'), ('CO', '00000000-0000-4000-8298-0000000000c0'),
  ('MA', '00000000-0000-4000-8298-0000000000a1'), ('MB', '00000000-0000-4000-8298-0000000000b1'),
  ('CK', '00000000-0000-4000-8298-0000000000c1'), ('UB', '00000000-0000-4000-8298-0000000000ba'),
  ('JC', '00000000-0000-4000-8298-0000000000e2'), ('JB', '00000000-0000-4000-8298-0000000000e1'),
  ('RA', '00000000-0000-4000-8298-000000000a01'), ('RS', '00000000-0000-4000-8298-000000000a02'),
  ('RB', '00000000-0000-4000-8298-000000000a03'),
  ('IG', '00000000-0000-4000-8298-000000000c01'), ('IM', '00000000-0000-4000-8298-000000000c02'),
  ('IW', '00000000-0000-4000-8298-000000000c03'), ('IU', '00000000-0000-4000-8298-000000000c04'),
  ('PG', '00000000-0000-4000-8298-000000000d01'), ('PH', '00000000-0000-4000-8298-000000000d02'),
  ('PM', '00000000-0000-4000-8298-000000000d03'), ('PU', '00000000-0000-4000-8298-000000000d04'),
  ('PX', '00000000-0000-4000-8298-000000000d05'), ('PB', '00000000-0000-4000-8298-000000000d06');
insert into _k298 (k, id) select x, gen_random_uuid() from unnest(array['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'LA',
  'LB', 'LC', 'LD', 'LE', 'LF', 'Q1', 'Q2', 'Q3', 'Q4']) x;

insert into public.locations (id, name) values ('p298a', 'Local Ficticio A'), ('p298b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k298 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'UB');
insert into public.profiles (id, full_name, role, is_active)
select id, 'Ficticio ' || k, 'runner'::public.user_role, true from _k298 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'UB')
on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('CK', 'cocina'), ('UB', 'barman')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k298 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'UB'));
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p298a', true), (pg_temp.k('MB'), 'p298b', true), (pg_temp.k('CK'), 'p298a', true), (pg_temp.k('UB'), 'p298a', true);
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values
  (pg_temp.k('JC'), 'Celia Ficticia', 'cocina', true, 'p298a', null),
  (pg_temp.k('JB'), 'Bruno Ficticio', 'barman', true, 'p298a', pg_temp.k('UB'));
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values
  (pg_temp.k('JC'), 'p298a', 'cocina', true, pg_temp.k('OW')), (pg_temp.k('JB'), 'p298a', 'barra', true, pg_temp.k('OW'));
insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, habilitado_en, vence_en, ultimo_uso)
values ('p298a', 'Tablet 298 DC', array['cocina'], encode(sha256(convert_to(repeat('k', 40), 'UTF8')), 'hex'), pg_temp.k('OW'), now(),
        now() + interval '180 days', now());
-- productos (sin plata en ninguna tabla nueva: el costo de referencia es el manual de la 208)
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, costo_manual, creado_por, creado_rol,
                                  unidad_base, contenido_base, contenido_origen)
select pg_temp.k(k), l, 'Producto Ficticio ' || k, 'paquete', a, 'alimentos', 'alimentos', true, c, pg_temp.k('OW'), 'owner', b, cb,
       case when b is not null then 'manual' end
  from (values ('PG', 'p298a', 'cocina', 5.5, 'g', 1000), ('PH', 'p298a', 'cocina', 4.5, 'g', 1000),
               ('PM', 'p298a', 'cocina', 3.5, 'ml', 750), ('PU', 'p298a', 'barra', 2.5, 'ud', 1),
               ('PX', 'p298a', 'cocina', 1.5, null, null), ('PB', 'p298b', 'cocina', 5.5, 'g', 1000)) v(k, l, a, c, b, cb);
-- lugares: Cocina cuenta PG, PH y PM (lo que el jefe puede elegir)
insert into public.inv_lugares (id, location_id, area, nombre, creado_por) values
  ('00000000-0000-4000-8298-00000000f001', 'p298a', 'cocina', 'Cámara 298', pg_temp.k('OW'));
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, activo, por, orden)
select 'p298a', '00000000-0000-4000-8298-00000000f001', pg_temp.k(k), true, pg_temp.k('OW'), n::int
  from unnest(array['PG', 'PH', 'PM']) with ordinality u(k, n);
-- glosario y fichas (publicadas por el owner por la 246)
insert into public.inv_receta_insumos (id, nombre, unidad_base) values
  (pg_temp.k('IG'), 'Ingrediente Ficticio IG 298', 'g'), (pg_temp.k('IM'), 'Ingrediente Ficticio IM 298', 'ml'),
  (pg_temp.k('IW'), 'Ingrediente Ficticio IW 298', 'g'), (pg_temp.k('IU'), 'Ingrediente Ficticio IU 298', 'ud');
insert into public.inv_recetas (id, nombre, area, tipo) values
  (pg_temp.k('RA'), 'Plato Ficticio RA 298', 'cocina', 'plato'), (pg_temp.k('RS'), 'Preparación Ficticia RS 298', 'cocina', 'preparacion'),
  (pg_temp.k('RB'), 'Plato Ficticio RB 298', 'cocina', 'plato');
do $fichas$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  perform public.recetario_version_publicar(public.recetario_version_guardar(pg_temp.k('RA'), null, null, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('insumo_id', pg_temp.k('IG'), 'cantidad', 120, 'unidad', 'g'),
                      jsonb_build_object('insumo_id', pg_temp.k('IM'), 'cantidad', 30, 'unidad', 'ml'))), null);
  perform public.recetario_version_publicar(public.recetario_version_guardar(pg_temp.k('RS'), null, null,
    '{"rinde_cantidad": 900, "rinde_unidad": "g"}'::jsonb,
    jsonb_build_array(jsonb_build_object('insumo_id', pg_temp.k('IG'), 'cantidad', 900, 'unidad', 'g'))), null);
  perform public.recetario_version_publicar(public.recetario_version_guardar(pg_temp.k('RB'), null, null, '{}'::jsonb,
    jsonb_build_array(jsonb_build_object('subreceta_id', pg_temp.k('RS'), 'cantidad', 40, 'unidad', 'g'),
                      jsonb_build_object('insumo_id', pg_temp.k('IW'), 'cantidad', 20, 'unidad', 'g'))), null);
  perform set_config('request.jwt.claims', '', true);
end $fichas$;
-- lo que se vende: C1 60 %, C2 30 %, C3 10 % de la venta de A en los últimos 30 días; CB es de B
insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta)
select l, c, 'VENTA FICTICIA ' || c, 1, current_date - 60, current_date
  from (values ('p298a', 'C1'), ('p298a', 'C2'), ('p298a', 'C3'), ('p298a', 'C4'), ('p298a', 'C5'), ('p298b', 'CB')) v(l, c)
on conflict do nothing;
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
values ('00000000-0000-4000-8298-00000000e001', 'p298a', 'F298-1', now() - interval '3 days', 'C', 'salon', 'sistema', false, 'ok');
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia)
values ('00000000-0000-4000-8298-00000000e001', 'C1', 'VENTA FICTICIA C1', 6, 600, 1),
       ('00000000-0000-4000-8298-00000000e001', 'C2', 'VENTA FICTICIA C2', 3, 300, 1),
       ('00000000-0000-4000-8298-00000000e001', 'C3', 'VENTA FICTICIA C3', 1, 100, 1);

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
create function pg_temp.ids(p text) returns text language plpgsql stable as $f$
declare x record; s text := p;
begin
  for x in select k, id from _k298 where id is not null loop s := replace(s, '{' || x.k || '}', x.id::text); end loop;
  return s;
end $f$;
-- lote de lo que se vende / de ingredientes, como U, con el lote L (texto con {XX})
create function pg_temp.lv(p_u text, p_lote text, p_filas text, p_local text default 'p298a') returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_receta_pos_lote(%L::uuid, %L, %L::jsonb)', coalesce(pg_temp.k(p_lote), gen_random_uuid()), p_local, pg_temp.ids(p_filas))) $f$;
create function pg_temp.li(p_u text, p_lote text, p_filas text, p_local text default 'p298a') returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_insumo_producto_lote(%L::uuid, %L, %L::jsonb)', coalesce(pg_temp.k(p_lote), gen_random_uuid()), p_local, pg_temp.ids(p_filas))) $f$;
create function pg_temp.desh(p_u text, p_lote text) returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_receta_lote_deshacer(%L::uuid)', pg_temp.k(p_lote))) $f$;
create function pg_temp.salud(p_u text default 'CO', p_local text default 'p298a') returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_recetas_salud(%L)', p_local)) $f$;
-- lo vigente de A, sin columnas de auditoría: para comparar «estado exacto»
create function pg_temp.snap() returns jsonb language sql as $f$
  select jsonb_build_object(
    'pos', (select coalesce(jsonb_agg(jsonb_build_array(id, pos_codigo, destino, receta_id, porciones, vigente_desde) order by id), '[]')
              from public.inv_receta_pos where location_id = 'p298a' and vigente),
    'ins', (select coalesce(jsonb_agg(jsonb_build_array(id, insumo_id, destino, producto_id, rendimiento, conversion, vigente_desde) order by id), '[]')
              from public.inv_insumo_producto where location_id = 'p298a' and vigente)) $f$;
create function pg_temp.fila(p jsonb, p_i int) returns jsonb language sql as $f$
  select f from jsonb_array_elements(p->'filas') f where (f->>'i')::int = p_i $f$;
create function pg_temp.update_cae(p_sql text) returns text language plpgsql as $f$
declare v text := 'paso';
begin
  begin execute p_sql; raise exception using errcode = 'XX298';
  exception when others then v := sqlstate; end;
  return v;
end $f$;

-- ── A. Ligar lo que se vende ──────────────────────────────────────────────────────────────────────────────────────
create temp table _s298 (k text primary key, v jsonb) on commit drop;
insert into _s298 values ('antes', pg_temp.snap());
insert into _s298 values ('L1', pg_temp.lv('CO', 'L1',
  '[{"codigo":"C1","destino":"receta","receta_id":"{RA}","sugerencia":"mismo_nombre","similitud":1},
    {"codigo":"C2","destino":"no_gasta"},
    {"codigo":"CB","destino":"no_gasta"}]'));
select pg_temp.r('A01 lote: 2 ligados; un código de otro local se rechaza («no_es_de_este_local»)',
  ((select v from _s298 where k = 'L1')->>'ligados')::int = 2
  and pg_temp.fila((select v from _s298 where k = 'L1'), 3)->>'motivo' = 'no_es_de_este_local'
  and not exists (select 1 from public.inv_receta_pos where pos_codigo = 'CB'),
  (select v::text from _s298 where k = 'L1'));
insert into _s298 values ('despues_L1', pg_temp.snap());
select pg_temp.r('A02 el mismo lote otra vez: «repetido», mismas filas y nada nuevo',
  (pg_temp.lv('CO', 'L1', '[{"codigo":"C1","destino":"no_gasta"}]')->>'repetido') = 'true'
  and pg_temp.snap() = (select v from _s298 where k = 'despues_L1'));
select pg_temp.r('A03 otro lote con lo mismo: «ya estaba» en las dos filas y nada nuevo',
  (pg_temp.lv('CO', 'L2', '[{"codigo":"C1","destino":"receta","receta_id":"{RA}"},{"codigo":"C2","destino":"no_gasta"}]')->>'ya_estaban')::int = 2
  and pg_temp.snap() = (select v from _s298 where k = 'despues_L1'));
-- A04: cambiar C1 a RB y C2 a receta RA (con 2 porciones); deshacer deja el estado exacto
select pg_temp.lv('CO', 'L3', '[{"codigo":"C1","destino":"receta","receta_id":"{RB}"},{"codigo":"C2","destino":"receta","receta_id":"{RA}","porciones":2}]');
select pg_temp.r('A04 deshacer deja el estado exacto (las mismas filas vigentes, ids incluidos)',
  pg_temp.snap() <> (select v from _s298 where k = 'despues_L1')
  and (pg_temp.desh('CO', 'L3')->>'deshechos')::int = 2
  and pg_temp.snap() = (select v from _s298 where k = 'despues_L1'));
select pg_temp.r('A05 deshacer dos veces: «ya_deshecho»; el manager de B no deshace un lote de A (42501)',
  (pg_temp.desh('CO', 'L3')->>'ya_deshecho') = 'true' and pg_temp.err(pg_temp.desh('MB', 'L1')) = '42501'
  and pg_temp.err(pg_temp.desh('MA', 'L1')) = '42501');
-- A06: vínculo con fecha (caso 10): desde el 15-ene-2027 C3 es RB; antes, RA; sin ninguno anterior, vale el primero
select pg_temp.lv('CO', 'L4', '[{"codigo":"C3","destino":"receta","receta_id":"{RB}","desde":"2027-01-15"}]');
select pg_temp.r('A06 con una sola fecha futura, el primero vale desde siempre',
  (select receta_id from public._inv_receta_pos_vigente('p298a', 'C3', date '2026-01-01')) = pg_temp.k('RB'));
select pg_temp.lv('CO', 'L5', '[{"codigo":"C3","destino":"receta","receta_id":"{RA}"}]');
select pg_temp.r('A07 ligar «desde siempre» reemplaza también el de fecha posterior (lo da de baja el lote)',
  (select count(*) from public.inv_receta_pos where location_id = 'p298a' and pos_codigo = 'C3' and vigente) = 1);
select pg_temp.lv('CO', 'L6', '[{"codigo":"C3","destino":"receta","receta_id":"{RB}","desde":"2027-01-15"}]');
select pg_temp.r('A08 cada día usa el vínculo de su día: 10-ene → RA, 20-ene → RB',
  (select receta_id from public._inv_receta_pos_vigente('p298a', 'C3', date '2027-01-10')) = pg_temp.k('RA')
  and (select receta_id from public._inv_receta_pos_vigente('p298a', 'C3', date '2027-01-20')) = pg_temp.k('RB'));
select pg_temp.r('A09 permisos: manager de A liga; manager de B en A, cocina y anon: 42501; sin local por defecto',
  (pg_temp.lv('MA', null, '[{"codigo":"C4","destino":"no_gasta"}]')->>'ligados')::int = 1
  and pg_temp.err(pg_temp.lv('MB', null, '[{"codigo":"C4","destino":"no_gasta"}]')) = '42501'
  and pg_temp.err(pg_temp.lv('CK', null, '[{"codigo":"C4","destino":"no_gasta"}]')) = '42501'
  and pg_temp.err(pg_temp.lv(null, null, '[{"codigo":"C4","destino":"no_gasta"}]')) = '42501'
  and pg_temp.err(pg_temp.lv('OW', null, '[{"codigo":"C4","destino":"no_gasta"}]', null)) = '42501');

-- ── B. Ligar ingredientes ─────────────────────────────────────────────────────────────────────────────────────────
insert into _s298 values ('LI1', pg_temp.li('CO', 'L7',
  '[{"insumo_id":"{IG}","destino":"producto","productos":[{"producto_id":"{PG}","rendimiento":0.8}]},
    {"insumo_id":"{IM}","destino":"producto","productos":[{"producto_id":"{PM}"}]},
    {"insumo_id":"{IW}","destino":"producto","productos":[{"producto_id":"{PM}"}]},
    {"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PB}"}]}]'));
select pg_temp.r('B01 bases distintas sin conversión: se liga con «falta un dato» (no se asume 1); producto de otro local: rechazo',
  pg_temp.fila((select v from _s298 where k = 'LI1'), 3)->'avisos' ? 'falta_conversion'
  and ((select v from _s298 where k = 'LI1')->>'falta_un_dato')::int = 1
  and (select conversion from public.inv_insumo_producto where insumo_id = pg_temp.k('IW') and vigente) is null
  and pg_temp.fila((select v from _s298 where k = 'LI1'), 4)->>'motivo' = 'producto_no_es_de_este_local'
  and public._inv_vinculo_factor('g', 'ml', 750, null, 1, 'g', 'ml', null) is null and public._inv_vinculo_factor('g', 'g', 1000, null, 0.8, 'g', 'g', null) = 800,
  (select v::text from _s298 where k = 'LI1'));
select pg_temp.r('B02 la lectura de lo ligado dice «falta un dato» y lo que da cada unidad (1 kg al 80 % = 800 g)',
  (select bool_and(case e->>'insumo_id' when pg_temp.k('IW')::text then (e->>'falta_un_dato')::boolean
                                        when pg_temp.k('IG')::text then (e->>'da')::numeric = 800 else true end)
     from jsonb_array_elements(pg_temp.c('MA', 'public.inv_vinculos(''p298a'')')->'ingredientes') e));
select pg_temp.r('B03 «cuánto se aprovecha»: el manager no lo cambia; 0 o más de 100 % se rechaza',
  pg_temp.fila(pg_temp.li('MA', null, '[{"insumo_id":"{IG}","destino":"producto","productos":[{"producto_id":"{PG}","rendimiento":0.7}]}]'), 1)->>'motivo'
    = 'aprovechamiento_lo_fijan_dueno_y_contador'
  and pg_temp.fila(pg_temp.li('OW', null, '[{"insumo_id":"{IG}","destino":"producto","productos":[{"producto_id":"{PG}","rendimiento":0}]}]'), 1)->>'motivo'
    = 'aprovechamiento_fuera_de_rango'
  and pg_temp.fila(pg_temp.li('OW', null, '[{"insumo_id":"{IG}","destino":"producto","productos":[{"producto_id":"{PG}","rendimiento":1.2}]}]'), 1)->>'motivo'
    = 'aprovechamiento_fuera_de_rango'
  and (pg_temp.li('MA', null, '[{"insumo_id":"{IG}","destino":"producto","productos":[{"producto_id":"{PG}","rendimiento":0.8}]}]')->>'ya_estaban')::int = 1);
-- B04: deshacer no pisa un cambio posterior (juego de varios productos)
create function pg_temp.no_pisa() returns boolean language plpgsql as $f$
declare l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l0 uuid := gen_random_uuid(); r jsonb;
begin
  perform pg_temp.c('CO', format('public.inv_insumo_producto_lote(%L::uuid, ''p298a'', %L::jsonb)', l0,
    pg_temp.ids('[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}"}]}]')));
  perform pg_temp.c('CO', format('public.inv_insumo_producto_lote(%L::uuid, ''p298a'', %L::jsonb)', l1,
    pg_temp.ids('[{"insumo_id":"{IU}","destino":"no_se_compra"}]')));
  perform pg_temp.c('OW', format('public.inv_insumo_producto_lote(%L::uuid, ''p298a'', %L::jsonb)', l2,
    pg_temp.ids('[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PG}","conversion":5},{"producto_id":"{PH}","conversion":6}]}]')));
  r := pg_temp.c('CO', format('public.inv_receta_lote_deshacer(%L::uuid)', l1));
  return (r->>'cambiados_despues')::int = 1 and (r->>'deshechos')::int = 0
     and (select array_agg(producto_id order by producto_id) from public.inv_insumo_producto
           where location_id = 'p298a' and insumo_id = pg_temp.k('IU') and vigente) = array[pg_temp.k('PG'), pg_temp.k('PH')]
     and (select count(*) from public.inv_insumo_producto where insumo_id = pg_temp.k('IU') and vigente and producto_id = pg_temp.k('PU')) = 0;
end $f$;
select pg_temp.r('B04 deshacer no pisa un cambio posterior (lo cuenta en «cambiados_despues» y deja lo de después)', pg_temp.no_pisa());
-- (la escritura va en su propia sentencia: una subconsulta de la MISMA sentencia no ve lo que escribe la función)
insert into _s298 values ('B05', pg_temp.li('CO', null, '[{"insumo_id":"{IM}","destino":"producto","productos":[{"producto_id":"{PM}"}],"desde":"2027-02-01"}]'));
select pg_temp.r('B05 juego con fecha: cada día usa el suyo (_inv_insumo_vinculos)',
  ((select v from _s298 where k = 'B05')->>'ligados')::int = 1
  and (select count(*) from public._inv_insumo_vinculos('p298a', pg_temp.k('IM'), date '2027-01-31')) = 1
  and (select vigente_desde from public._inv_insumo_vinculos('p298a', pg_temp.k('IM'), date '2027-01-31')) is null
  and (select vigente_desde from public._inv_insumo_vinculos('p298a', pg_temp.k('IM'), date '2027-02-02')) = date '2027-02-01',
  (select json_agg(json_build_array(vigente_desde, producto_id, vigente)) from public.inv_insumo_producto where insumo_id = pg_temp.k('IM'))::text);

-- ── C. Salud de recetas ───────────────────────────────────────────────────────────────────────────────────────────
-- C1 → RA (IG con PG, IM con PM: completo) · C2 → no gasta · C3 → RA hoy (RB desde 2027). Todo con decisión.
select pg_temp.r('C01 salud: con decisión 100 %, con ficha 100 %, costo confiable 100 % (C1 y C3 a RA completo, C2 no gasta)',
  (pg_temp.salud()->'metrica'->>'con_decision')::numeric = 1 and (pg_temp.salud()->'metrica'->>'con_costo_confiable')::numeric = 1,
  (pg_temp.salud()->'metrica')::text);
-- C3 pasa a RB hoy: RB lleva IW (en g) con PM (por litro) sin conversión → «falta un dato» y no costea
select pg_temp.lv('CO', 'L8', '[{"codigo":"C3","destino":"receta","receta_id":"{RB}"}]');
create function pg_temp.sin_conversion_no_costea() returns boolean language sql as $f$
  select (pg_temp.salud()->'metrica'->>'con_costo_confiable')::numeric = 0.9
     and exists (select 1 from jsonb_array_elements(pg_temp.salud()->'grupos'->'datos_que_faltan'->'items') e
                  where e->>'tipo' = 'falta_conversion' and e->>'insumo_id' = pg_temp.k('IW')::text and (e->>'frena')::numeric = 0.1) $f$;
select pg_temp.r('C02 bases distintas sin conversión: «falta un dato» y no costea (E3 90 %, frena el 10 %)', pg_temp.sin_conversion_no_costea(),
  (pg_temp.salud()->'metrica')::text || ' ' || (pg_temp.salud()->'grupos'->'datos_que_faltan')::text);
select pg_temp.li('CO', 'L9', '[{"insumo_id":"{IW}","destino":"producto","productos":[{"producto_id":"{PM}","conversion":1.03}]}]');
select pg_temp.r('C03 con la conversión (1 litro pesa 1 030 g), costea: E3 100 %; da 772,5 g por botella',
  (pg_temp.salud()->'metrica'->>'con_costo_confiable')::numeric = 1
  and public._inv_vinculo_factor('g', 'ml', 750, 1.03, 1, 'g', 'ml', null) = 772.5);
select pg_temp.r('C04 salud: lo ve gerencia de su local; manager de B, cocina y anon: 42501',
  pg_temp.err(pg_temp.salud('MB')) = '42501' and pg_temp.err(pg_temp.salud('CK')) = '42501' and pg_temp.err(pg_temp.salud(null)) = '42501'
  and pg_temp.salud('MA') ? 'metrica');
select pg_temp.r('C05 salud sin plata: ninguna clave de costo, precio o colones',
  pg_temp.salud()::text !~* '"(costo|precio|monto|colones|crc)[a-z_]*":');
-- C06: pedir la ficha y «se vende tal cual»
insert into _s298 values ('LA', pg_temp.lv('CO', 'LA',
  '[{"codigo":"C5","destino":"pedir_ficha","area":"cocina"},
    {"codigo":"C4","destino":"tal_cual","producto_id":"{PU}","cantidad":1,"unidad":"ud"}]'));
select pg_temp.r('C06 «pedir la ficha» crea una ficha vacía ligada; «tal cual» crea ficha publicada de una línea, su ingrediente y el vínculo con el producto',
  ((select v from _s298 where k = 'LA')->>'ligados')::int = 2
  and (select count(*) from public.inv_receta_versiones v where v.receta_id = (pg_temp.fila((select v from _s298 where k = 'LA'), 1)->>'receta')::uuid) = 0
  and public._recetario_vigente((pg_temp.fila((select v from _s298 where k = 'LA'), 2)->>'receta')::uuid, 'p298a', current_date) is not null
  and exists (select 1 from public.inv_insumo_producto w
               where w.id = (pg_temp.fila((select v from _s298 where k = 'LA'), 2)->'creados'->>'vinculo_insumo')::uuid
                 and w.producto_id = pg_temp.k('PU') and w.vigente),
  (select v::text from _s298 where k = 'LA'));
insert into _s298 values ('DLA', pg_temp.desh('CO', 'LA'));
select pg_temp.r('C07 deshacer «tal cual» y «pedir la ficha»: la versión se retira, el vínculo se da de baja y las fichas quedan inactivas',
  ((select v from _s298 where k = 'DLA')->>'deshechos')::int = 2
  and public._recetario_vigente((pg_temp.fila((select v from _s298 where k = 'LA'), 2)->>'receta')::uuid, 'p298a', current_date) is null
  and not exists (select 1 from public.inv_insumo_producto w
                   where w.id = (pg_temp.fila((select v from _s298 where k = 'LA'), 2)->'creados'->>'vinculo_insumo')::uuid and w.vigente)
  and (select count(*) from public.inv_recetas r where r.activa and r.id in ((pg_temp.fila((select v from _s298 where k = 'LA'), 1)->>'receta')::uuid,
                                                                           (pg_temp.fila((select v from _s298 where k = 'LA'), 2)->>'receta')::uuid)) = 0,
  (select v::text from _s298 where k = 'LA') || ' / ' || coalesce((select deshacer_resultado::text from public.inv_receta_lotes where id = pg_temp.k('LA')), 'sin deshacer'));

-- ── D. El gancho de la 229 (caso 27) ──────────────────────────────────────────────────────────────────────────────
select pg_temp.r('D01 un producto ligado no se da de baja (22023, dice qué ingrediente); uno sin ligar sí',
  public._inv_freno_baja_articulo(pg_temp.k('PG')) like 'Este producto lo usa el ingrediente «Ingrediente Ficticio IG 298»%'
  and pg_temp.err(pg_temp.c('OW', format('public.inv_producto_activo(%L::uuid, false)', pg_temp.k('PG')))) = '22023'
  and (pg_temp.c('OW', format('public.inv_producto_activo(%L::uuid, false)', pg_temp.k('PX')))->>'resultado') = 'inactivo'
  and (pg_temp.c('OW', format('public.inv_producto_activo(%L::uuid, true)', pg_temp.k('PX')))->>'resultado') = 'activo');

-- ── E. Preguntas al jefe (N8) ─────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('E01 gerencia pregunta; el mismo id es «repetida»; otra igual pendiente es «ya_preguntado»; una que no calza con las medidas, 22023',
  (pg_temp.c('MA', pg_temp.ids('public.inv_insumo_pregunta_crear(''{Q1}''::uuid, ''p298a'', ''cocina'', ''{IG}''::uuid, ''con_que_producto'')'))->>'ok') = 'true'
  and (pg_temp.c('MA', pg_temp.ids('public.inv_insumo_pregunta_crear(''{Q1}''::uuid, ''p298a'', ''cocina'', ''{IG}''::uuid, ''con_que_producto'')'))->>'repetida') = 'true'
  and (pg_temp.c('CO', pg_temp.ids('public.inv_insumo_pregunta_crear(''{Q2}''::uuid, ''p298a'', ''cocina'', ''{IG}''::uuid, ''con_que_producto'')'))->>'motivo') = 'ya_preguntado'
  and (pg_temp.c('CO', pg_temp.ids('public.inv_insumo_pregunta_crear(''{Q3}''::uuid, ''p298a'', ''cocina'', ''{IW}''::uuid, ''peso_litro'', ''{PM}''::uuid)'))->>'ok') = 'true'
  and pg_temp.err(pg_temp.c('CO', pg_temp.ids('public.inv_insumo_pregunta_crear(''{Q4}''::uuid, ''p298a'', ''cocina'', ''{IW}''::uuid, ''peso_unidad'', ''{PM}''::uuid)'))) = '22023'
  and pg_temp.err(pg_temp.c('MB', pg_temp.ids('public.inv_insumo_pregunta_crear(''{Q4}''::uuid, ''p298a'', ''cocina'', ''{IG}''::uuid, ''con_que_producto'')'))) = '42501');
create function pg_temp.jefe() returns jsonb language sql as $f$
  select pg_temp.c('CK', format('public.inv_insumo_preguntas_jefe(%L, ''cocina'', %L::uuid)', repeat('k', 40), pg_temp.k('JC'))) $f$;
select pg_temp.r('E02 el jefe ve sus 2 preguntas y los productos que cuenta su área; sin plata ni proveedor; anon no ejecuta',
  jsonb_array_length(pg_temp.jefe()->'preguntas') = 2 and jsonb_array_length(pg_temp.jefe()->'productos') = 3
  and pg_temp.jefe()::text !~* '(costo|precio|monto|proveedor|stock)'
  and pg_temp.err(pg_temp.c(null, format('public.inv_insumo_preguntas_jefe(%L, ''cocina'', %L::uuid)', repeat('k', 40), pg_temp.k('JC')))) = '42501'
  and (pg_temp.c('CK', format('public.inv_insumo_preguntas_jefe(%L, ''cocina'')', repeat('k', 40)))->'preguntas') = 'null'::jsonb,
  pg_temp.jefe()::text);
select pg_temp.r('E03 el jefe contesta: solo productos de su área; la respuesta no liga nada; repetir es «repetida»; gerencia ve quién',
  pg_temp.err(pg_temp.c('CK', format('public.inv_insumo_pregunta_responder(%L, ''cocina'', %L::uuid, %L::uuid, array[%L]::uuid[])',
     repeat('k', 40), pg_temp.k('JC'), pg_temp.k('Q1'), pg_temp.k('PU')))) = '22023'
  and (pg_temp.c('CK', format('public.inv_insumo_pregunta_responder(%L, ''cocina'', %L::uuid, %L::uuid, array[%L, %L]::uuid[])',
     repeat('k', 40), pg_temp.k('JC'), pg_temp.k('Q1'), pg_temp.k('PG'), pg_temp.k('PH')))->>'ok') = 'true'
  and (pg_temp.c('CK', format('public.inv_insumo_pregunta_responder(%L, ''cocina'', %L::uuid, %L::uuid, array[%L, %L]::uuid[])',
     repeat('k', 40), pg_temp.k('JC'), pg_temp.k('Q1'), pg_temp.k('PH'), pg_temp.k('PG')))->>'repetida') = 'true'
  and (select count(*) from public.inv_insumo_producto where insumo_id = pg_temp.k('IG') and vigente) = 1
  and (select e->>'respondio' from jsonb_array_elements(pg_temp.c('CO', 'public.inv_insumo_preguntas(''p298a'')')->'preguntas') e
        where e->>'id' = pg_temp.k('Q1')::text) is not null);

-- ── F. Candados y permisos de tablas ──────────────────────────────────────────────────────────────────────────────
select pg_temp.r('F01 candados: un vínculo no se borra ni cambia de destino; una pregunta respondida no cambia; nada se vacía; sin acceso directo',
  pg_temp.update_cae('delete from public.inv_receta_pos where location_id = ''p298a''') = '42501'
  and pg_temp.update_cae('update public.inv_insumo_producto set rendimiento = 0.5 where location_id = ''p298a''') = '42501'
  and pg_temp.update_cae(format('update public.inv_insumo_preguntas set estado = ''anulada'', anulado_por = %L, anulado_en = now() where id = %L', pg_temp.k('OW'), pg_temp.k('Q1'))) = '42501'
  and pg_temp.update_cae('truncate public.inv_receta_pos') <> 'XX298'
  and pg_temp.update_cae(format('insert into public.inv_receta_pos (location_id, pos_codigo, destino, lote_id, creado_por) values (''p298a'', ''CB'', ''no_gasta'', %L, %L)', pg_temp.k('L1'), pg_temp.k('OW'))) = '22023'
  and pg_temp.err(pg_temp.c('MA', '(select count(*) from public.inv_receta_pos)')) = '42501'
  and pg_temp.err(pg_temp.c('MA', 'public._inv_vinculo_factor(''g'', ''g'', 1, null, 1, ''g'', ''g'', null)')) = '42501');
select pg_temp.r('F02 nada de la 298 ejecutable por anon; internas sin authenticated',
  not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
                and p.proname in ('inv_receta_pos_lote', 'inv_insumo_producto_lote', 'inv_recetas_salud', 'inv_vinculos', 'inv_insumo_preguntas',
                                  'inv_insumo_pregunta_crear', 'inv_insumo_pregunta_anular', 'inv_insumo_preguntas_jefe', 'inv_insumo_pregunta_responder',
                                  '_inv_vinculo_factor', '_inv_receta_pos_vigente', '_inv_insumo_vinculos', '_inv_vinculos_rol',
                                  '_inv_vinculos_lote_deshacer', '_inv_productos_del_area', '_inv_conversion_avisos',
                                  '_inv_vinculo_cambio_medida', '_inv_insumo_desde', '_inv_vinculo_llave', '_inv_vinculo_candados')
                and has_function_privilege('anon', p.oid, 'execute'))
  and not has_function_privilege('authenticated', 'public._inv_vinculos_lote_deshacer(uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._inv_receta_pos_vigente(text,text,date)', 'execute')
  and (select bool_and(p.prosecdef = false or coalesce(p.proconfig::text, '') like '%search_path%') and count(*) = 21 from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.proname in ('inv_receta_pos_lote', 'inv_insumo_producto_lote', 'inv_recetas_salud', 'inv_vinculos', 'inv_insumo_preguntas',
                            'inv_insumo_pregunta_crear', 'inv_insumo_pregunta_anular', 'inv_insumo_preguntas_jefe', 'inv_insumo_pregunta_responder',
                            '_inv_vinculo_factor', '_inv_receta_pos_vigente', '_inv_insumo_vinculos', '_inv_vinculos_rol',
                            '_inv_vinculos_lote_deshacer', '_inv_productos_del_area', '_inv_conversion_avisos',
                                  '_inv_vinculo_cambio_medida', '_inv_insumo_desde', '_inv_vinculo_llave', '_inv_vinculo_candados', 'inv_receta_lote_deshacer')));

-- ── G. Ningún vínculo queda mal en silencio (hallazgos del verificador, 21-dic) ─────────────────────────────────────
-- Cada caso es una función que corre en una subtransacción descartada (no deja rastro) y que su mutación vuelve a usar.
create function pg_temp.sin_rastro(p_chequeo text) returns boolean language plpgsql as $f$
declare v_ok boolean;
begin
  begin
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception 'SUB:%', coalesce(v_ok::text, 'null');
  exception when others then
    if sqlerrm not like 'SUB:%' then raise notice '298 sin_rastro: %', sqlerrm; end if;
    return sqlerrm = 'SUB:true';
  end;
end $f$;
create function pg_temp.lig(p_insumo text) returns jsonb language sql as $f$   -- lo ligado de un ingrediente, como lo lee gerencia
  select e from jsonb_array_elements(pg_temp.c('CO', 'public.inv_vinculos(''p298a'')')->'ingredientes') e
   where e->>'insumo_id' = pg_temp.k(p_insumo)::text order by e->>'desde' desc nulls last limit 1 $f$;
create function pg_temp.lote(p_tipo text, p_u text, p_lote uuid, p_filas text) returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.%I(%L::uuid, ''p298a'', %L::jsonb)', case p_tipo when 'v' then 'inv_receta_pos_lote' else 'inv_insumo_producto_lote' end,
                               p_lote, pg_temp.ids(p_filas))) $f$;
create function pg_temp.des(p_u text, p_lote uuid) returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_receta_lote_deshacer(%L::uuid)', p_lote)) $f$;
create function pg_temp.u_vig(p_insumo text, p_dia date) returns uuid[] language sql as $f$
  select array_agg(producto_id order by producto_id) from public._inv_insumo_vinculos('p298a', pg_temp.k(p_insumo), p_dia) $f$;

-- G01: IW (g) ligado a PM (750 ml) con 1,03; corrigen PM a «12 ud»: falta un dato, no costea, y volver a ligar no es «ya estaba»
create function pg_temp.g01() returns boolean language plpgsql as $f$
declare a jsonb; b jsonb; s jsonb; r jsonb; d jsonb; t constant text := '[{"insumo_id":"{IW}","destino":"producto","productos":[{"producto_id":"{PM}","conversion":1.03}]}]';
begin
  perform pg_temp.li('CO', null, t);
  a := pg_temp.lig('IW');
  perform pg_temp.c('CO', format('public.inv_producto_contenido(%L::uuid, ''ud'', 12, ''manual'')', pg_temp.k('PM')));
  b := pg_temp.lig('IW'); s := pg_temp.salud()->'grupos'->'datos_que_faltan'->'items';
  r := pg_temp.li('CO', null, t); d := pg_temp.lig('IW');
  return (a->>'da')::numeric = 772.5 and not (a->>'falta_un_dato')::boolean
     and b->>'producto_base' = 'ud' and (b->>'falta_un_dato')::boolean and (b->>'cambio_de_medida')::boolean and b->>'da' is null
     and exists (select 1 from jsonb_array_elements(s) e where e->>'tipo' = 'cambio_de_medida' and e->>'insumo_id' = pg_temp.k('IW')::text
                    and e->>'producto_id' = pg_temp.k('PM')::text and e->>'insumo' is not null)
     and (r->>'ligados')::int = 1 and not (d->>'falta_un_dato')::boolean;
end $f$;
create function pg_temp.g01b() returns boolean language plpgsql as $f$   -- por unidad (IU) y de ml a g: la misma conversión, otra medida
declare b jsonb; r jsonb; t constant text := '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PM}","conversion":0.05}]}]';
begin
  perform pg_temp.li('CO', null, t);
  perform pg_temp.c('CO', format('public.inv_producto_contenido(%L::uuid, ''g'', 750, ''manual'')', pg_temp.k('PM')));
  b := pg_temp.lig('IU'); r := pg_temp.li('CO', null, t);
  return (b->>'falta_un_dato')::boolean and (r->>'ligados')::int = 1 and not (pg_temp.lig('IU')->>'falta_un_dato')::boolean;
end $f$;
select pg_temp.r('G01 el producto cambia de medida: la conversión vieja no se aplica («falta un dato», también en Salud); religar la confirma',
  pg_temp.sin_rastro('pg_temp.g01()') and pg_temp.sin_rastro('pg_temp.g01b()'));
-- G02: producto por unidad: lo que pesa «1 unidad» se cargó con 1 ud; corregirlo a 12 ud pide el dato de nuevo. Un producto
-- sin contenido que se completa con la misma medida del ingrediente queda listo solo (no «cambió»).
create function pg_temp.g02() returns boolean language plpgsql as $f$
declare a jsonb; b jsonb; x1 jsonb; x2 jsonb;
begin
  perform pg_temp.li('CO', null, '[{"insumo_id":"{IW}","destino":"producto","productos":[{"producto_id":"{PU}","conversion":300}]}]');
  a := pg_temp.lig('IW');
  perform pg_temp.c('CO', format('public.inv_producto_contenido(%L::uuid, ''ud'', 12, ''manual'')', pg_temp.k('PU')));
  b := pg_temp.lig('IW');
  perform pg_temp.li('CO', null, '[{"insumo_id":"{IW}","destino":"producto","productos":[{"producto_id":"{PX}"}]}]');
  x1 := pg_temp.lig('IW');
  perform pg_temp.c('CO', format('public.inv_producto_contenido(%L::uuid, ''g'', 500, ''manual'')', pg_temp.k('PX')));
  x2 := pg_temp.lig('IW');
  return (a->>'da')::numeric = 300 and (b->>'falta_un_dato')::boolean and b->>'da' is null
     and (x1->>'falta_un_dato')::boolean and (x2->>'da')::numeric = 500;
end $f$;
select pg_temp.r('G02 por unidad: si cambia el contenido, la conversión se pide de nuevo; completar un producto vacío con la misma medida sí sirve', pg_temp.sin_rastro('pg_temp.g02()'));
-- G03: la medida que vio quien liga ya no es la del producto: rechazo claro
create function pg_temp.g03() returns boolean language sql as $f$
  select pg_temp.fila(pg_temp.li('CO', null, '[{"insumo_id":"{IW}","insumo_base":"g","destino":"producto","productos":[{"producto_id":"{PU}","producto_base":"ml","conversion":1.03}]}]'), 1)->>'motivo' = 'cambio_la_medida' $f$;
select pg_temp.r('G03 si la medida cambió entre que se vio y se ligó: «cambio_la_medida»', pg_temp.sin_rastro('pg_temp.g03()'));

-- G04: «se vende tal cual» PH, con un ingrediente «Producto Ficticio PH» ligado a PG o «no se compra»: rechazo y nada escrito
create function pg_temp.g04(p_ligado text) returns boolean language plpgsql as $f$
declare v_i uuid; s0 jsonb; r jsonb; v_n int;
begin
  insert into public.inv_receta_insumos (nombre, unidad_base) values ('Producto Ficticio PH', 'g') returning id into v_i;
  perform pg_temp.li('CO', null, '[{"insumo_id":"' || v_i || '",' || p_ligado || '}]');
  s0 := pg_temp.snap(); select count(*) into v_n from public.inv_recetas;
  r := pg_temp.fila(pg_temp.lv('CO', null, '[{"codigo":"C4","destino":"tal_cual","producto_id":"{PH}","cantidad":100,"unidad":"g"}]'), 1);
  return r->>'motivo' = 'ingrediente_ligado_a_otro_producto' and pg_temp.snap() = s0 and (select count(*) from public.inv_recetas) = v_n;
end $f$;
create function pg_temp.g04_ok() returns boolean language plpgsql as $f$   -- ligado al mismo: se liga; y si solo desde mañana es otro, también se rechaza
declare v_i uuid; a jsonb; b jsonb;
begin
  insert into public.inv_receta_insumos (nombre, unidad_base) values ('Producto Ficticio PH', 'g') returning id into v_i;
  perform pg_temp.li('CO', null, '[{"insumo_id":"' || v_i || '","destino":"producto","productos":[{"producto_id":"{PH}"}]}]');
  a := pg_temp.fila(pg_temp.lv('CO', null, '[{"codigo":"C4","destino":"tal_cual","producto_id":"{PH}","cantidad":100,"unidad":"g"}]'), 1);
  perform pg_temp.li('CO', null, '[{"insumo_id":"' || v_i || '","destino":"producto","productos":[{"producto_id":"{PG}"}],"desde":"' || (current_date + 5) || '"}]');
  b := pg_temp.fila(pg_temp.lv('CO', null, '[{"codigo":"C5","destino":"tal_cual","producto_id":"{PH}","cantidad":100,"unidad":"g"}]'), 1);
  return a->>'resultado' = 'ligado' and not a ? 'avisos' and b->>'motivo' = 'ingrediente_ligado_a_otro_producto';
end $f$;
select pg_temp.r('G04 «tal cual»: si el ingrediente con ese nombre es otro producto o «no se compra», se rechaza y no crea nada; si es el mismo, liga',
  pg_temp.sin_rastro('pg_temp.g04(''"destino":"producto","productos":[{"producto_id":"{PG}"}]'')')
  and pg_temp.sin_rastro('pg_temp.g04(''"destino":"no_se_compra"'')') and pg_temp.sin_rastro('pg_temp.g04_ok()'));

-- G05: el lote toma el candado del ingrediente y el del código (dos personas a la vez: scripts/sql/298_concurrencia.py)
create function pg_temp.candado(p_tipo text, p_clave text) returns boolean language sql volatile as $f$
  select exists (select 1 from pg_locks l where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.objsubid = 1
                    and ((l.classid::bigint << 32) | l.objid::bigint) = public._inv_vinculo_llave('p298a', p_tipo, p_clave)) $f$;
create function pg_temp.g05() returns boolean language plpgsql as $f$
declare v_i uuid; a boolean; b boolean;
begin
  insert into public.inv_receta_insumos (nombre, unidad_base) values ('Ingrediente Ficticio G05', 'g') returning id into v_i;
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) values ('p298a', 'G05', 'VENTA G05', 1, current_date, current_date);
  a := pg_temp.candado('insumo', v_i::text) or pg_temp.candado('codigo', 'G05');
  perform pg_temp.li('CO', null, '[{"insumo_id":"' || v_i || '","destino":"no_se_compra"}]');
  perform pg_temp.lv('CO', null, '[{"codigo":"G05","destino":"no_gasta"}]');
  return not a and pg_temp.candado('insumo', v_i::text) and pg_temp.candado('codigo', 'G05');
end $f$;
select pg_temp.r('G05 ligar toma el candado por local e ingrediente, y por local y código', pg_temp.sin_rastro('pg_temp.g05()'));

-- G06 (RC-4): el lote 1 liga el código a RA; el 2, RB desde una fecha. Deshacer el 1 no toca nada (si no, RB valdría antes)
create function pg_temp.g06(p_tipo text) returns boolean language plpgsql as $f$
declare l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); s jsonb; r jsonb; r2 jsonb; d text := (current_date + 30)::text;
begin
  if p_tipo = 'v' then
    perform pg_temp.lote('v', 'CO', l1, '[{"codigo":"C5","destino":"receta","receta_id":"{RA}"}]');
    perform pg_temp.lote('v', 'OW', l2, '[{"codigo":"C5","destino":"receta","receta_id":"{RB}","desde":"' || d || '"}]');
  else
    perform pg_temp.lote('i', 'CO', l1, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}"}]}]');
    perform pg_temp.lote('i', 'OW', l2, '[{"insumo_id":"{IU}","destino":"no_se_compra","desde":"' || d || '"}]');
  end if;
  s := pg_temp.snap(); r := pg_temp.des('CO', l1);
  if (r->>'deshechos')::int <> 0 or (r->>'cambiados_despues')::int <> 1 or r->'quedaron'->0->>'motivo' <> 'cambio_despues' or pg_temp.snap() <> s then
    return false;
  end if;
  r2 := pg_temp.des('OW', l2);      -- el 2 sí se deshace: queda como antes de él
  return (r2->>'deshechos')::int = 1
     and case when p_tipo = 'v' then (select receta_id from public._inv_receta_pos_vigente('p298a', 'C5', current_date + 40)) = pg_temp.k('RA')
              else pg_temp.u_vig('IU', current_date + 40) = array[pg_temp.k('PU')] end;
end $f$;
select pg_temp.r('G06 deshacer un lote con otro posterior «desde una fecha» (código e ingrediente): no se toca, y lo dice',
  pg_temp.sin_rastro('pg_temp.g06(''v'')') and pg_temp.sin_rastro('pg_temp.g06(''i'')'));
-- G07 (RC-4): «pedir la ficha», otro la escribe (borrador o publicada); deshacer no la apaga ni la desliga
create function pg_temp.g07(p_publicar boolean) returns boolean language plpgsql as $f$
declare l1 uuid := gen_random_uuid(); v_r uuid; v_v text; r jsonb;
begin
  v_r := (pg_temp.fila(pg_temp.lote('v', 'CO', l1, '[{"codigo":"C4","destino":"pedir_ficha","area":"cocina"}]'), 1)->>'receta')::uuid;
  v_v := pg_temp.c('OW', format('public.recetario_version_guardar(%L::uuid, null, null, ''{}''::jsonb, %L::jsonb)', v_r,
                                pg_temp.ids('[{"insumo_id":"{IG}","cantidad":50,"unidad":"g"}]'))) #>> '{}';
  if p_publicar then perform pg_temp.c('OW', format('public.recetario_version_publicar(%L::uuid, null)', v_v)); end if;
  r := pg_temp.des('CO', l1);
  return (r->>'cambiados_despues')::int = 1 and r->'quedaron'->0->>'motivo' = 'ficha_en_uso'
     and (select activa from public.inv_recetas where id = v_r)
     and exists (select 1 from public.inv_receta_pos where receta_id = v_r and vigente)
     and (not p_publicar or public._recetario_vigente(v_r, 'p298a', current_date) is not null);
end $f$;
select pg_temp.r('G07 deshacer «pedir la ficha» cuando otro ya la escribió o publicó: la ficha sigue activa y ligada',
  pg_temp.sin_rastro('pg_temp.g07(true)') and pg_temp.sin_rastro('pg_temp.g07(false)'));
-- G08: otro lote usa lo que creó un «tal cual»: la misma ficha (otro código) o el ingrediente (otro «tal cual»)
create function pg_temp.g08(p_modo text) returns boolean language plpgsql as $f$
declare l1 uuid := gen_random_uuid(); v_f jsonb; r jsonb; t text := '"destino":"tal_cual","producto_id":"{PG}","cantidad":100,"unidad":"g"}]'; s jsonb;
begin
  v_f := pg_temp.fila(pg_temp.lote('v', 'CO', l1, '[{"codigo":"C4",' || t), 1);
  if p_modo = 'ficha' then perform pg_temp.lv('OW', null, '[{"codigo":"C5","destino":"receta","receta_id":"' || (v_f->>'receta') || '"}]');
  else perform pg_temp.lv('OW', null, '[{"codigo":"C5",' || t); end if;
  s := pg_temp.snap(); r := pg_temp.des('CO', l1);
  return v_f->'creados' ? 'vinculo_insumo' and r->'quedaron'->0->>'motivo' = 'ficha_en_uso' and pg_temp.snap() = s
     and public._recetario_vigente((v_f->>'receta')::uuid, 'p298a', current_date) is not null;
end $f$;
select pg_temp.r('G08 deshacer un «tal cual» que otro lote ya usa (la ficha o el ingrediente): no se toca',
  pg_temp.sin_rastro('pg_temp.g08(''ficha'')') and pg_temp.sin_rastro('pg_temp.g08(''ingrediente'')'));

-- G09: religar «desde hoy» destraba la baja del producto viejo; «desde» una fecha futura, no (todavía vale); el futuro también frena
create function pg_temp.baja(p_k text) returns text language sql as $f$
  select coalesce(x->>'resultado', pg_temp.err(x)) from pg_temp.c('OW', format('public.inv_producto_activo(%L::uuid, false)', pg_temp.k(p_k))) x $f$;
create function pg_temp.g09() returns boolean language plpgsql as $f$
declare a text; b text; c text; d text; h date := public._recetario_hoy();
begin
  perform pg_temp.li('CO', null, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}"}]}]');
  perform pg_temp.li('CO', null, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PX}"}],"desde":"' || (h + 10) || '"}]');
  a := pg_temp.baja('PU'); b := pg_temp.baja('PX');
  perform pg_temp.li('CO', null, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PX}"}],"desde":"' || h || '"}]');
  c := pg_temp.baja('PU'); d := pg_temp.baja('PX');
  return a = '22023' and b = '22023' and c = 'inactivo' and d = '22023';
end $f$;
select pg_temp.r('G09 el freno de baja mira el juego que vale hoy o después, no el ya reemplazado', pg_temp.sin_rastro('pg_temp.g09()'));
-- G10: deshacer no vuelve a hacer valer un producto que hoy está inactivo
create function pg_temp.g10() returns boolean language plpgsql as $f$
declare l2 uuid := gen_random_uuid(); r jsonb; h text := public._recetario_hoy()::text;
begin
  perform pg_temp.li('CO', null, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}"}]}]');
  perform pg_temp.lote('i', 'CO', l2, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PX}"}],"desde":"' || h || '"}]');
  if pg_temp.baja('PU') <> 'inactivo' then return false; end if;
  r := pg_temp.des('CO', l2);
  return r->'quedaron'->0->>'motivo' = 'anterior_inactivo' and pg_temp.u_vig('IU', h::date) = array[pg_temp.k('PX')];
end $f$;
select pg_temp.r('G10 deshacer no repone un producto que ya se dio de baja', pg_temp.sin_rastro('pg_temp.g10()'));

-- G11: el contador confirma 100 %: queda revisado (no «ya estaba»); otra vez, sí «ya estaba»
create function pg_temp.g11() returns boolean language plpgsql as $f$
declare a jsonb; b jsonb; v boolean; t constant text := '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}","rendimiento":1}]}]';
begin
  perform pg_temp.li('MA', null, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}"}]}]');
  v := (pg_temp.lig('IU')->>'rendimiento_revisado')::boolean;
  a := pg_temp.li('CO', null, t); b := pg_temp.li('CO', null, t);
  return not v and (a->>'ligados')::int = 1 and (pg_temp.lig('IU')->>'rendimiento_revisado')::boolean and (b->>'ya_estaban')::int = 1;
end $f$;
select pg_temp.r('G11 confirmar 100 % deja el aprovechamiento revisado', pg_temp.sin_rastro('pg_temp.g11()'));
-- G12: un ingrediente inactivo que ya estaba ligado se puede religar (destraba el producto); uno que nunca se ligó, no
create function pg_temp.g12() returns boolean language plpgsql as $f$
declare a jsonb; b jsonb;
begin
  perform pg_temp.li('CO', null, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}"}]}]');
  update public.inv_receta_insumos set activo = false where id = pg_temp.k('IU');
  a := pg_temp.li('CO', null, '[{"insumo_id":"{IU}","destino":"no_se_compra"}]');
  update public.inv_receta_insumos set activo = false where nombre = 'Producto Ficticio PU';
  b := pg_temp.li('CO', null, '[{"insumo_id":"' || (select id from public.inv_receta_insumos where nombre = 'Producto Ficticio PU') || '","destino":"no_se_compra"}]');
  return (a->>'ligados')::int = 1 and pg_temp.baja('PU') = 'inactivo' and pg_temp.fila(b, 1)->>'motivo' = 'ingrediente_no_existe';
end $f$;
select pg_temp.r('G12 un ingrediente inactivo se puede religar, no ligar por primera vez', pg_temp.sin_rastro('pg_temp.g12()'));
-- G13: el manager saca y vuelve a poner el producto: vuelve el 76 % revisado. El de un lote DESHECHO no se recuerda
create function pg_temp.g13(p_deshacer boolean) returns boolean language plpgsql as $f$
declare l1 uuid := gen_random_uuid(); e jsonb;
begin
  perform pg_temp.lote('i', 'CO', l1, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}","rendimiento":0.76}]}]');
  if p_deshacer then perform pg_temp.des('CO', l1); end if;
  perform pg_temp.li('MA', null, '[{"insumo_id":"{IU}","destino":"no_se_compra"}]');
  perform pg_temp.li('MA', null, '[{"insumo_id":"{IU}","destino":"producto","productos":[{"producto_id":"{PU}"}]}]');
  e := pg_temp.lig('IU');
  return case when p_deshacer then (e->>'rendimiento')::numeric = 1 and not (e->>'rendimiento_revisado')::boolean
              else (e->>'rendimiento')::numeric = 0.76 and (e->>'rendimiento_revisado')::boolean end;
end $f$;
select pg_temp.r('G13 sacar y volver a poner un producto no borra el aprovechamiento que fijó el contador (el de un lote deshecho no cuenta)',
  pg_temp.sin_rastro('pg_temp.g13(false)') and pg_temp.sin_rastro('pg_temp.g13(true)'));
-- G14: «tal cual» y «pedir la ficha» repetidos en otro lote: «ya estaba», sin otra ficha; con otra cantidad, sí se liga
create function pg_temp.g14() returns boolean language plpgsql as $f$
declare n int; a jsonb; b jsonb; t constant text := '[{"codigo":"C4","destino":"tal_cual","producto_id":"{PG}","cantidad":100,"unidad":"g"},{"codigo":"C5","destino":"pedir_ficha","area":"cocina"}]';
begin
  perform pg_temp.lv('CO', null, t); select count(*) into n from public.inv_recetas;
  a := pg_temp.lv('CO', null, t);
  if (a->>'ya_estaban')::int <> 2 or (select count(*) from public.inv_recetas) <> n then return false; end if;
  b := pg_temp.lv('CO', null, replace(t, '"cantidad":100', '"cantidad":200'));
  return (b->>'ligados')::int = 1 and (b->>'ya_estaban')::int = 1;
end $f$;
select pg_temp.r('G14 «tal cual» y «pedir la ficha» repetidos en otro lote no crean otra ficha', pg_temp.sin_rastro('pg_temp.g14()'));
-- G15: porciones distintas no es «ya estaba»
create function pg_temp.g15() returns boolean language plpgsql as $f$
declare a jsonb; b jsonb; t constant text := '[{"codigo":"C5","destino":"receta","receta_id":"{RA}","porciones":2}]';
begin
  perform pg_temp.lv('CO', null, '[{"codigo":"C5","destino":"receta","receta_id":"{RA}"}]');
  a := pg_temp.lv('CO', null, t); b := pg_temp.lv('CO', null, t);
  return (a->>'ligados')::int = 1 and (b->>'ya_estaban')::int = 1
     and (select porciones from public._inv_receta_pos_vigente('p298a', 'C5', current_date)) = 2;
end $f$;
select pg_temp.r('G15 «ya estaba» mira las porciones', pg_temp.sin_rastro('pg_temp.g15()'));
-- G16: una cuenta inactiva (de cualquier rol de gerencia) no liga, no lee y no deshace
create function pg_temp.g16() returns boolean language plpgsql as $f$
declare u text; v boolean := true;
begin
  update public.profiles set is_active = false where id in (pg_temp.k('OW'), pg_temp.k('CO'), pg_temp.k('MA'));
  foreach u in array array['OW', 'CO', 'MA'] loop
    v := v and pg_temp.err(pg_temp.lv(u, null, '[{"codigo":"C4","destino":"no_gasta"}]')) = '42501'
           and pg_temp.err(pg_temp.li(u, null, '[{"insumo_id":"{IU}","destino":"no_se_compra"}]')) = '42501'
           and pg_temp.err(pg_temp.salud(u)) = '42501' and pg_temp.err(pg_temp.c(u, 'public.inv_vinculos(''p298a'')')) = '42501'
           and pg_temp.err(pg_temp.c(u, 'public.inv_insumo_preguntas(''p298a'')')) = '42501' and pg_temp.err(pg_temp.desh(u, 'L1')) = '42501'
           and pg_temp.update_cae(format('select set_config(''request.jwt.claims'', %L, true), public._inv_vinculos_rol(''p298a'')',
                                         json_build_object('sub', pg_temp.k(u), 'role', 'authenticated'))) = '42501';
  end loop;
  return coalesce(v, false);
end $f$;
select pg_temp.r('G16 cuenta inactiva: 42501 en ligar, leer, preguntar y deshacer', pg_temp.sin_rastro('pg_temp.g16()'));

-- ── Mutaciones ────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    select regexp_replace(pg_get_functiondef(p_fn::regprocedure), '\n[ \t]+', E'\n', 'g') into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m298 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 80) || ')' end,
                              case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- vuelve a ligar C3 a RB y a dejar IW sin conversión (los chequeos de m1 y m11 parten de ahí)
create function pg_temp.c02_otra() returns boolean language plpgsql as $f$
begin
  perform pg_temp.li('CO', null, '[{"insumo_id":"{IW}","destino":"producto","productos":[{"producto_id":"{PM}"}]}]');
  return pg_temp.sin_conversion_no_costea();
end $f$;
select pg_temp.mutar('m1 tratar «sin conversión» como 1', 'public._inv_vinculo_factor(text,text,numeric,numeric,numeric,text,text,numeric)',
  'when p_conversion is null then null', 'when p_conversion is null then p_contenido * p_rendimiento', 'pg_temp.c02_otra()');
select pg_temp.mutar('m2 el deshacer pisa un cambio posterior', 'public._inv_vinculos_lote_deshacer(uuid,uuid)',
  'if v_mot is null then', 'if true then', 'pg_temp.no_pisa()');
select pg_temp.mutar('m3 ligar un código que no es de ese local', 'public.inv_receta_pos_lote(uuid,text,jsonb)',
  'select p.nombre into v_nom from public.pos_productos p where p.local = p_local and p.codigo = v_cod;',
  'select p.nombre into v_nom from public.pos_productos p where p.codigo = v_cod limit 1;',
  'pg_temp.fila(pg_temp.lv(''CO'', null, ''[{"codigo":"CB","destino":"no_gasta"}]''), 1)->>''motivo'' = ''no_es_de_este_local''');
select pg_temp.mutar('m4 el mismo vínculo otra vez no dice «ya estaba»', 'public.inv_receta_pos_lote(uuid,text,jsonb)',
  'if v_dest in (''receta'', ''no_gasta'')', 'if false and v_dest in (''receta'', ''no_gasta'')',
  '(pg_temp.lv(''CO'', null, ''[{"codigo":"C2","destino":"no_gasta"}]'')->>''ya_estaban'')::int = 1');
select pg_temp.mutar('m5 el mismo lote dos veces (reintento) no se reconoce', 'public.inv_receta_pos_lote(uuid,text,jsonb)',
  'select * into v_lote from public.inv_receta_lotes where id = p_lote;
if found then', 'select * into v_lote from public.inv_receta_lotes where id = p_lote;
if false then', '(pg_temp.lv(''CO'', ''L1'', ''[{"codigo":"C1","destino":"no_gasta"}]'')->>''repetido'') = ''true''');
create function pg_temp.exacto() returns boolean language plpgsql as $f$
declare s0 jsonb := pg_temp.snap(); l uuid := gen_random_uuid();
begin
  perform pg_temp.c('CO', format('public.inv_receta_pos_lote(%L::uuid, ''p298a'', %L::jsonb)', l,
    pg_temp.ids('[{"codigo":"C1","destino":"no_gasta"},{"codigo":"C2","destino":"receta","receta_id":"{RB}"}]')));
  perform pg_temp.c('CO', format('public.inv_receta_lote_deshacer(%L::uuid)', l));
  return pg_temp.snap() = s0;
end $f$;
select pg_temp.mutar('m6 el deshacer no repone lo anterior', 'public._inv_vinculos_lote_deshacer(uuid,uuid)',
  'update public.inv_receta_pos set vigente = true, baja_por = null, baja_en = null, baja_lote = null
where id = any (v_ant) and not vigente;', 'update public.inv_receta_pos set vigente = true, baja_por = null, baja_en = null, baja_lote = null
where false;', 'pg_temp.exacto()');
select pg_temp.mutar('m7 manager de otro local liga', 'public._inv_vinculos_rol(text)',
  'or p_local is null or not (p_local = any (public._recetario_mis_locales())) then', 'or p_local is null then',
  'pg_temp.err(pg_temp.lv(''MB'', null, ''[{"codigo":"C4","destino":"no_gasta"}]'')) = ''42501''');
select pg_temp.mutar('m8 el manager cambia «cuánto se aprovecha»', 'public.inv_insumo_producto_lote(uuid,text,jsonb)',
  'if v_rol = ''manager'' and v_r <> coalesce(v_prev.rendimiento, 1) then', 'if false then',
  'pg_temp.fila(pg_temp.li(''MA'', null, ''[{"insumo_id":"{IG}","destino":"producto","productos":[{"producto_id":"{PG}","rendimiento":0.7}]}]''), 1)->>''motivo'' = ''aprovechamiento_lo_fijan_dueno_y_contador''');
select pg_temp.mutar('m9 el gancho vacío (un producto ligado se da de baja)', 'public._inv_freno_baja_articulo(uuid)',
  'where v.producto_id = p_producto and v.vigente', 'where false',
  'pg_temp.err(pg_temp.c(''OW'', format(''public.inv_producto_activo(%L::uuid, false)'', pg_temp.k(''PG'')))) = ''22023''');
select pg_temp.mutar('m10 la pregunta llega al jefe con un costo', 'public.inv_insumo_preguntas_jefe(text,text,uuid,text)',
  '''id'', q.id, ''tipo'', q.tipo,', '''id'', q.id, ''costo'', 1, ''tipo'', q.tipo,',
  'pg_temp.jefe()::text !~* ''costo''');
select pg_temp.mutar('m11 costo confiable sin mirar lo que falta', 'public.inv_recetas_salud(text,integer)',
  'c2.e2 and (c2.destino = ''no_gasta'' or not exists (select 1 from ap where ap.raiz = c2.receta_id)) as e3', 'c2.e2 as e3', 'pg_temp.c02_otra()');
select pg_temp.mutar('m12 el lote de ingredientes no se deshace con su regla', 'public.inv_receta_lote_deshacer(uuid)',
  'if l.tipo in (''venta'', ''ingredientes'') then', 'if l.tipo in (''venta'') then',
  '(pg_temp.c(''CO'', format(''public.inv_receta_lote_deshacer(%L::uuid)'', (select id from public.inv_receta_lotes where location_id = ''p298a'' and tipo = ''ingredientes'' and deshecho_en is null limit 1)))->>''tipo'') = ''ingredientes''');

-- hallazgos del 21-dic (G01–G16): cada arreglo, deshecho
select pg_temp.mutar('m13 la medida del producto cambia y no se nota', 'public._inv_vinculo_cambio_medida(text,text,numeric,numeric,text,text,numeric)',
  '(p_prod_ligada is not null and p_prod_ligada is distinct from p_prod_base)', 'false', 'pg_temp.g01b()');
select pg_temp.mutar('m14 religar con otra medida dice «ya estaba»', 'public.inv_insumo_producto_lote(uuid,text,jsonb)',
  'and w.producto_base is not distinct from j->>''base''', '', 'pg_temp.g01b()');
select pg_temp.mutar('m15 por unidad: el contenido cambia y no se nota', 'public._inv_vinculo_cambio_medida(text,text,numeric,numeric,text,text,numeric)',
  '(p_conversion is not null and p_prod_base = ''ud'' and p_contenido_ligado is distinct from p_contenido)', 'false', 'pg_temp.g02()');
select pg_temp.mutar('m16 la medida que vio quien liga no se compara', 'public.inv_insumo_producto_lote(uuid,text,jsonb)',
  'y->>''producto_base'' is distinct from v_prod.unidad_base', 'false', 'pg_temp.g03()');
select pg_temp.mutar('m17 «tal cual» no mira a qué está ligado el ingrediente', 'public.inv_receta_pos_lote(uuid,text,jsonb)',
  'and w.producto_id is distinct from v_prod.id', 'and false', 'pg_temp.g04(''"destino":"no_se_compra"'')');
select pg_temp.mutar('m18 sin candados', 'public._inv_vinculo_candados(text,text[],uuid[])', 'perform pg_advisory_xact_lock(k);', 'null;', 'pg_temp.g05()');
select pg_temp.mutar('m19 deshacer no mira otra fecha del mismo código', 'public._inv_vinculos_lote_deshacer(uuid,uuid)',
  'and coalesce(p.vigente_desde, ''-infinity''::date) >= v_slot', 'and false', 'pg_temp.g06(''v'')');
select pg_temp.mutar('m20 deshacer no mira otra fecha del mismo ingrediente', 'public._inv_vinculos_lote_deshacer(uuid,uuid)',
  'and coalesce(w.vigente_desde, ''-infinity''::date) >= v_slot', 'and false', 'pg_temp.g06(''i'')');
select pg_temp.mutar('m21 deshacer «pedir la ficha» apaga la que otro publicó', 'public._inv_vinculos_lote_deshacer(uuid,uuid)',
  'w.id is distinct from v_ver', 'false', 'pg_temp.g07(true)');
select pg_temp.mutar('m22 deshacer retira una ficha que usa otro código', 'public._inv_vinculos_lote_deshacer(uuid,uuid)',
  'where p.receta_id = v_rec and p.vigente and p.id <> all (v_nuevos)', 'where false', 'pg_temp.g08(''ficha'')');
select pg_temp.mutar('m23 deshacer desliga un ingrediente que usa otro «tal cual»', 'public._inv_vinculos_lote_deshacer(uuid,uuid)',
  'and p.sugerencia = ''tal_cual'' and p.lote_id <> p_lote', 'and false', 'pg_temp.g08(''ingrediente'')');
select pg_temp.mutar('m24 el freno de baja mira también lo ya reemplazado', 'public._inv_freno_baja_articulo(uuid)',
  'and coalesce(v.vigente_desde, ''-infinity''::date) >= public._inv_insumo_desde(v.location_id, v.insumo_id, public._recetario_hoy())', '', 'pg_temp.g09()');
select pg_temp.mutar('m25 deshacer repone un producto inactivo', 'public._inv_vinculos_lote_deshacer(uuid,uuid)',
  'where not p.activo', 'where false', 'pg_temp.g10()');
select pg_temp.mutar('m26 «ya estaba» no mira «revisado»', 'public.inv_insumo_producto_lote(uuid,text,jsonb)',
  'and w.rendimiento_revisado = (j->>''revisado'')::boolean', '', 'pg_temp.g11()');
select pg_temp.mutar('m27 un ingrediente inactivo ligado no se puede religar', 'public.inv_insumo_producto_lote(uuid,text,jsonb)',
  '(i2.activo or exists', '(i2.activo or false and exists', 'pg_temp.g12()');
select pg_temp.mutar('m28 se olvida el aprovechamiento del contador', 'public.inv_insumo_producto_lote(uuid,text,jsonb)',
  '(w.vigente or (w.rendimiento_revisado and w.baja_lote is distinct from w.lote_id))', 'w.vigente', 'pg_temp.g13(false)');
select pg_temp.mutar('m29 se recuerda el de un lote deshecho', 'public.inv_insumo_producto_lote(uuid,text,jsonb)',
  'and w.baja_lote is distinct from w.lote_id', '', 'pg_temp.g13(true)');
select pg_temp.mutar('m30 «tal cual» o «pedir» repetido crea otra ficha', 'public.inv_receta_pos_lote(uuid,text,jsonb)',
  'if v_estaba is not null then', 'if false then', 'pg_temp.g14()');
select pg_temp.mutar('m31 «ya estaba» no mira las porciones', 'public.inv_receta_pos_lote(uuid,text,jsonb)',
  'and p.receta_id is not distinct from v_rec and p.porciones = v_porc', 'and p.receta_id is not distinct from v_rec', 'pg_temp.g15()');
select pg_temp.mutar('m32 una cuenta inactiva pasa el control de rol', 'public._inv_vinculos_rol(text)',
  'if auth.uid() is null or v_rol not in (''owner'', ''contador'', ''manager'')
or not exists (select 1 from public.profiles pf where pf.id = auth.uid() and pf.is_active)
or p_local is null or not (p_local = any (public._recetario_mis_locales())) then', 'if auth.uid() is null then', 'pg_temp.g16()');

select pg_temp.r('M0 cada chequeo de las mutaciones da verdadero SIN mutar (si no, «muerde» no prueba nada)',
  pg_temp.sin_rastro('pg_temp.c02_otra()') and pg_temp.sin_rastro('pg_temp.no_pisa()') and pg_temp.sin_rastro('pg_temp.exacto()')
  and pg_temp.sin_rastro('pg_temp.fila(pg_temp.lv(''CO'', null, ''[{"codigo":"CB","destino":"no_gasta"}]''), 1)->>''motivo'' = ''no_es_de_este_local''')
  and pg_temp.sin_rastro('(pg_temp.lv(''CO'', null, ''[{"codigo":"C2","destino":"no_gasta"}]'')->>''ya_estaban'')::int = 1')
  and pg_temp.sin_rastro('(pg_temp.lv(''CO'', ''L1'', ''[{"codigo":"C1","destino":"no_gasta"}]'')->>''repetido'') = ''true''')
  and pg_temp.sin_rastro('pg_temp.err(pg_temp.lv(''MB'', null, ''[{"codigo":"C4","destino":"no_gasta"}]'')) = ''42501''')
  and pg_temp.sin_rastro('pg_temp.fila(pg_temp.li(''MA'', null, ''[{"insumo_id":"{IG}","destino":"producto","productos":[{"producto_id":"{PG}","rendimiento":0.7}]}]''), 1)->>''motivo'' = ''aprovechamiento_lo_fijan_dueno_y_contador''')
  and pg_temp.sin_rastro('pg_temp.err(pg_temp.c(''OW'', format(''public.inv_producto_activo(%L::uuid, false)'', pg_temp.k(''PG'')))) = ''22023''')
  and pg_temp.sin_rastro('pg_temp.jefe()::text !~* ''costo''')
  and pg_temp.sin_rastro('(pg_temp.c(''CO'', format(''public.inv_receta_lote_deshacer(%L::uuid)'', (select id from public.inv_receta_lotes where location_id = ''p298a'' and tipo = ''ingredientes'' and deshecho_en is null limit 1)))->>''tipo'') = ''ingredientes'''));

-- ── P2 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- real: la salud de santa-teresa en staging (si existe), con lo que haya ligado; sintético: 300 fichas, 700 códigos
do $p2$
declare t0 timestamptz; v jsonb; t_real numeric := 0; t_lv numeric; t_li numeric; t_s numeric; t_v numeric; i int; rid uuid; f jsonb := '[]';
        g jsonb := '[]'; tk uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  if exists (select 1 from public.locations where id = 'santa-teresa') then
    t0 := clock_timestamp(); v := public.inv_recetas_salud('santa-teresa'); perform public.inv_recetas_salud('santa-teresa');
    t_real := round(extract(epoch from clock_timestamp() - t0) * 500);
    perform set_config('t298.p2', format('real santa-teresa: salud %s ms (%s códigos vendidos en 30 días)', t_real, v->>'codigos_vendidos'), true);
  end if;
  -- 100 ingredientes y 100 productos (con costo manual) en p298a; 300 fichas de 4 líneas (1 de cada 10 lleva RS)
  insert into public.inv_receta_insumos (id, nombre, unidad_base)
  select ('00000000-0000-4000-8295-' || lpad(to_hex(n), 12, '0'))::uuid, 'P2 298 ingrediente ' || n, 'g' from generate_series(1, 100) n;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, costo_manual, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
  select ('00000000-0000-4000-8296-' || lpad(to_hex(n), 12, '0'))::uuid, 'p298a', 'P2 298 producto ' || n, 'paquete', 'cocina', 'alimentos', 'alimentos', true, 1, pg_temp.k('OW'), 'owner', 'g', 1000, 'manual'
    from generate_series(1, 100) n;
  for i in 1 .. 300 loop
    rid := ('00000000-0000-4000-8297-' || lpad(to_hex(i), 12, '0'))::uuid;
    insert into public.inv_recetas (id, nombre, area, tipo) values (rid, 'P2 298 ficha ' || i, 'cocina', 'plato');
    perform public.recetario_version_publicar(public.recetario_version_guardar(rid, null, null, '{}'::jsonb,
      (select jsonb_agg(x) from (select jsonb_build_object('insumo_id', ('00000000-0000-4000-8295-' || lpad(to_hex(1 + (i * 7 + gg.m) % 100), 12, '0'))::uuid,
                                                            'cantidad', 10 + gg.m, 'unidad', 'g') x from generate_series(1, 4) gg(m)
                                 union all select jsonb_build_object('subreceta_id', pg_temp.k('RS'), 'cantidad', 30, 'unidad', 'g') where i % 10 = 0) s)), null);
  end loop;
  -- 700 códigos, 1 factura con 3 líneas por cada uno en 30 días (2 100 líneas)
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta)
  select 'p298a', 'P2C' || n, 'P2 VENTA ' || n, 1, current_date - 60, current_date from generate_series(1, 700) n on conflict do nothing;
  for i in 1 .. 700 loop
    tk := gen_random_uuid();
    insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
    values (tk, 'p298a', 'F298P2-' || i, now() - ((i % 29) + 1) * interval '1 day', 'C', 'salon', 'sistema', false, 'ok');
    insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia)
    select tk, 'P2C' || i, 'P2 VENTA ' || i, 1, 1000 + i, 1 from generate_series(1, 3);
    f := f || jsonb_build_array(jsonb_build_object('codigo', 'P2C' || i, 'destino', 'receta',
                                                   'receta_id', ('00000000-0000-4000-8297-' || lpad(to_hex(1 + i % 300), 12, '0'))::uuid));
  end loop;
  for i in 1 .. 100 loop
    g := g || jsonb_build_array(jsonb_build_object('insumo_id', ('00000000-0000-4000-8295-' || lpad(to_hex(i), 12, '0'))::uuid, 'destino', 'producto',
             'productos', jsonb_build_array(jsonb_build_object('producto_id', ('00000000-0000-4000-8296-' || lpad(to_hex(i), 12, '0'))::uuid, 'rendimiento', 0.9))));
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('CO'), 'role', 'authenticated')::text, true);
  t0 := clock_timestamp(); v := public.inv_receta_pos_lote(gen_random_uuid(), 'p298a', f); t_lv := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('t298.p2lv', v->>'ligados', true);
  t0 := clock_timestamp(); perform public.inv_insumo_producto_lote(gen_random_uuid(), 'p298a', g); t_li := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); v := public.inv_recetas_salud('p298a'); t_s := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); perform public.inv_vinculos('p298a'); t_v := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('t298.p2', coalesce(current_setting('t298.p2', true), '') || format(
    ' · sintético (300 fichas de 4-5 líneas, 700 códigos, 2 100 líneas de venta): ligar 700 en un lote %s ms (%s ligados), 100 ingredientes %s ms, salud %s ms (E3 %s), lo ligado %s ms',
    t_lv, current_setting('t298.p2lv', true), t_li, t_s, v->'metrica'->>'con_costo_confiable', t_v), true);
  perform set_config('t298.p2max', greatest(t_s, t_real)::text, true);
  perform set_config('t298.p2e3', coalesce(v->'metrica'->>'con_costo_confiable', '?'), true);
end $p2$;
select pg_temp.r('P2 salud con 300 fichas y 700 códigos < 2000 ms (y el lote de 700 liga los 700)',
  current_setting('t298.p2max', true)::numeric < 2000 and current_setting('t298.p2lv', true)::int = 700,
  current_setting('t298.p2', true));

-- ── vuelta atrás ──────────────────────────────────────────────────────────────────────────────────────────────────
-- con datos, las tablas se quedan; las funciones nuevas se van; las tres reemplazadas vuelven a su cuerpo (md5)
-- @@298R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: funciones fuera, las reemplazadas con su md5 de la 229/292, tablas con datos se quedan',
  to_regprocedure('public.inv_recetas_salud(text,integer)') is null and to_regprocedure('public.inv_receta_pos_lote(uuid,text,jsonb)') is null
  and (select md5(prosrc) from pg_proc where oid = 'public._inv_freno_baja_articulo(uuid)'::regprocedure) = '5e5126a2265b0c8b9777aee1b430201e'
  and (select md5(prosrc) from pg_proc where oid = 'public.inv_producto_activo(uuid,boolean)'::regprocedure) = 'e870b2af467252aa446d469bbb2c1484'
  and (select md5(prosrc) from pg_proc where oid = 'public.inv_receta_lote_deshacer(uuid)'::regprocedure) = '54c2a2f6dae06604f896953ef13661ec'
  and to_regclass('public.inv_receta_pos') is not null);

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 600) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r298;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m298;
  if v_ok < v_esp or v_esp <> 46 or v_mut_mal > 0 then
    raise exception '298-FALLAN: pasaron % de % (esperados 46) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, current_setting('t298.p2', true);
  end if;
  raise exception '298-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, current_setting('t298.p2', true);
end
$fin$;
