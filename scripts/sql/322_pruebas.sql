-- 322_pruebas · Recetario PR 10: debió gastarse y diferencia (_inv_teorico_nucleo, inv_consumo_teorico, inv_consumo_producto).
-- En UNA transacción descartada (base local, o staging con el conector): aplica la 322, corre los casos, cada MUTACIÓN (función rota
-- a propósito, en una subtransacción que se deshace), mide P2, aplica el rollback y termina en un error que descarta todo. Nunca
-- prod. Se arma con scripts/sql/322_pruebas.py. Resultado: «322-OK …» o «322-FALLAN …».
-- MARCADORES: «-- @@322@@» cuerpo de la 322 · «-- @@322R@@» rollback.
--
-- Todo ficticio, local p322a (y p322b). A = hoy − 10, B = hoy − 3. La cuenta a mano de la semana y la del día A+1 están en
-- docs/pases/PASE-322-debio-gastarse.md: los números de acá salen de ESA cuenta, no de la función.
begin;
-- @@322@@   (aquí va el cuerpo de la 322 sin begin/commit)
create temp table _r322 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m322 (mut text, cae boolean) on commit drop;
create temp table _k322 (k text primary key, id uuid not null) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r322 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
insert into _k322 (k, id) select x, ('00000000-0000-4000-8322-' || lpad(n::text, 12, '0'))::uuid
  from unnest(array['OW', 'CO', 'MA', 'MB', 'CK', 'SA', 'CJ', 'XX', 'E1', 'LF', 'LD', 'LC', 'LQ',
    'X', 'V', 'Y', 'P3', 'P3B', 'J', 'W', 'N', 'Q', 'NEG', 'Z1', 'Z2', 'MP', 'SC', 'X2',
    'IX', 'IV', 'IY', 'I3', 'IJ', 'IK', 'IQ', 'INEG', 'IZA', 'IZB', 'IMP', 'ISC', 'ISP', 'IAG',
    'TA', 'TB', 'TC', 'BV', 'TY', 'T3', 'TJ', 'TQ', 'TNEG', 'TZ', 'TMP', 'TSC', 'INC', 'CMB', 'PRE', 'TPRE', 'SINP', 'BOR']) with ordinality u(x, n);
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k322 where k = p_k $f$;
create function pg_temp.h() returns date language sql stable as $f$ select (now() at time zone 'America/Costa_Rica')::date $f$;
create function pg_temp.a() returns date language sql stable as $f$ select pg_temp.h() - 10 $f$;
create function pg_temp.b() returns date language sql stable as $f$ select pg_temp.h() - 3 $f$;
create function pg_temp.ts(p_d date, p_t time default '20:00') returns timestamptz language sql stable as $f$ select (p_d + p_t) at time zone 'America/Costa_Rica' $f$;

insert into public.locations (id, name) values ('p322a', 'Local Ficticio A'), ('p322b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k322 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'SA', 'CJ', 'XX');
insert into public.profiles (id, full_name, role, is_active) select id, 'Ficticio ' || k, 'runner'::public.user_role, true from _k322 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'SA', 'CJ', 'XX')
on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = x.k <> 'XX'
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('CK', 'cocina'), ('SA', 'salonero'), ('CJ', 'cajero'), ('XX', 'manager')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k322 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'SA', 'CJ', 'XX'));
insert into public.profile_locations (profile_id, location_id, principal)
select pg_temp.k(k), case k when 'MB' then 'p322b' else 'p322a' end, true from unnest(array['MA', 'MB', 'CK', 'SA', 'CJ', 'XX']) k;
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('E1'), 'Persona Ficticia 322', 'cocina', true, 'p322a');

-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.c(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  if p_k is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text, true); set local role authenticated;
  end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.cp(p_area text default 'barra', p_u text default 'CO', p_prod text default null, p_a date default pg_temp.a(), p_b date default pg_temp.b(), p_l text default 'p322a') returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_consumo_producto(%L, %L, %L::date, %L::date, %L::uuid)', p_l, p_area, p_a, p_b, pg_temp.k(p_prod))) $f$;
create function pg_temp.ct(p_u text default 'CO', p_a date default pg_temp.a(), p_b date default pg_temp.b(), p_l text default 'p322a') returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_consumo_teorico(%L, %L::date, %L::date)', p_l, p_a, p_b)) $f$;
create function pg_temp.g(p jsonb, p_k text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'grupos') x where x->'productos' ? pg_temp.k(p_k)::text $f$;
create function pg_temp.p(p jsonb, p_k text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'productos') x where x->>'producto_id' = pg_temp.k(p_k)::text $f$;
create function pg_temp.i(p jsonb, p_k text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'ingredientes') x where x->>'ingrediente_id' = pg_temp.k(p_k)::text $f$;
create function pg_temp.n(p jsonb, p_c text) returns numeric language sql as $f$ select (p->>p_c)::numeric $f$;
create function pg_temp.sin_rastro(p_sql text) returns boolean language plpgsql as $f$
declare v boolean;
begin
  begin execute 'select (' || p_sql || ')' into v; raise exception 'SR'; exception when others then if sqlerrm <> 'SR' then raise; end if; end;
  return coalesce(v, false);
end $f$;

-- ── siembra ──
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, costo_manual, costo_manual_en, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
select pg_temp.k(k), 'p322a', 'Producto Ficticio ' || k, u, ar, 'alimentos', 'alimentos', true, cm, case when cm is not null then now() - interval '1 day' end, pg_temp.k('OW'), 'owner', b, cb, case when b is not null then 'manual' when k = 'N' then 'no_aplica' end
  from (values ('X', 'botella', 'barra', 'ml', 750, null), ('V', 'ud', 'barra', 'ud', 1, null), ('Y', 'botella', 'barra', 'ml', 750, null), ('P3', 'paquete', 'cocina', 'g', 1000, null), ('P3B', 'paquete', 'cocina', 'g', 1000, null),
    ('J', 'paquete', 'cocina', 'g', 1000, null), ('W', 'botella', 'barra', 'ml', 1000, null), ('N', 'paquete', 'barra', null, null, null), ('Q', 'botella', 'barra', 'ml', 750, null), ('NEG', 'botella', 'barra', 'ml', 750, null),
    ('Z1', 'paquete', 'cocina', 'g', 1000, null), ('Z2', 'paquete', 'cocina', 'g', 500, null), ('MP', 'botella', 'barra', 'ml', 1000, 5000), ('SC', 'botella', 'barra', 'ml', 1000, null), ('X2', 'botella', 'barra', 'ml', 1000, null)) v(k, u, ar, b, cb, cm);
create function pg_temp.compra(p_k text, p_f date, p_cant numeric, p_costo numeric, p_estado text default 'vigente') returns void language sql as $f$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  select 'p322a', 'compra', pg_temp.k(p_k), p_cant, p_costo, 'CRC', 1, p_f, 'prov-322', 'foto', 'p322-' || x, 'p322-' || x, 1, p_cant, p_estado from (select gen_random_uuid() x) g $f$;
select pg_temp.compra(k, pg_temp.a() + d, q, c, e) from (values ('X', 1, 6, 18000, 'vigente'), ('X', 2, 5, 18000, 'a_confirmar'), ('V', 0, 24, 800, 'vigente'), ('V', 7, 9, 800, 'vigente'), ('Y', -30, 4, 11000, 'vigente'),
  ('P3', -20, 30, 6000, 'vigente'), ('P3B', -20, 10, 5000, 'vigente'), ('J', -20, 10, 3000, 'vigente'), ('W', -20, 5, 1000, 'vigente'), ('N', -20, 5, 700, 'vigente'), ('Q', -20, 5, 9000, 'vigente'),
  ('NEG', -20, 5, 9000, 'vigente'), ('Z1', -20, 1, 2000, 'vigente'), ('Z2', -20, 1, 1500, 'vigente'), ('X2', -20, 5, 24000, 'vigente')) v(k, d, q, c, e);
-- lugares, asignaciones y los dos conteos: «frente» y «depósito» de Barra, «cámara» de Cocina; en B, «trastienda» de Barra quedó sin aprobar
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
select pg_temp.k(k), 'p322a', ar, nom, 1, pg_temp.k('OW'), now() - interval '60 days' from (values ('LF', 'barra', 'Frente 322'), ('LD', 'barra', 'Depósito 322'), ('LC', 'cocina', 'Cámara 322'), ('LQ', 'barra', 'Trastienda 322')) v(k, ar, nom);
create temp table _c322 (lugar text, prod text, ca numeric, cb numeric) on commit drop;
insert into _c322 values ('LF', 'X', 4.5, 3), ('LD', 'X', 8, 8), ('LF', 'V', 48, 30), ('LF', 'Y', 8, 5.5), ('LF', 'W', 5, 2), ('LF', 'N', 5, 3), ('LQ', 'Q', 3, 1), ('LF', 'NEG', 2, 3), ('LF', 'MP', 5, 2), ('LF', 'SC', 5, 2),
  ('LC', 'P3', 20, 11), ('LC', 'P3B', 10, 7), ('LC', 'J', 20, 10), ('LC', 'Z1', 5, 4), ('LC', 'Z2', 5, 3);
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select 'p322a', pg_temp.k(lugar), pg_temp.k(prod), 1, true, pg_temp.k('OW'), now() - interval '60 days' from _c322;
create function pg_temp.contar(p_l text, p_f date, p_ok boolean) returns uuid language sql as $f$
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
  select gen_random_uuid(), 'p322a', lg.area, lg.id, p_f, pg_temp.k('E1'), pg_temp.k('OW'), 'completo', 'vigente', now(), now(), case when p_ok then pg_temp.k('MA') end, case when p_ok then now() end
    from public.inv_lugares lg where lg.id = pg_temp.k(p_l) returning id $f$;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion)
select z.id, pg_temp.k(c.prod), q, case when q <> floor(q) then floor(q) end, case when q <> floor(q) then q - floor(q) end
  from (select l, f, pg_temp.contar(l, f, not (l = 'LQ' and f = pg_temp.b())) as id from unnest(array['LF', 'LD', 'LC', 'LQ']) l, unnest(array[pg_temp.a(), pg_temp.b()]) f) z
  join _c322 c on c.lugar = z.l cross join lateral (select case when z.f = pg_temp.a() then c.ca else c.cb end as q) y;

insert into public.inv_receta_insumos (id, nombre, unidad_base) select pg_temp.k(k), 'Ingrediente Ficticio ' || k || ' 322', b
  from (values ('IX', 'ml'), ('IV', 'ud'), ('IY', 'ml'), ('I3', 'g'), ('IJ', 'ml'), ('IK', 'ud'), ('IQ', 'ml'), ('INEG', 'ml'), ('IZA', 'g'), ('IZB', 'g'), ('IMP', 'ml'), ('ISC', 'ml'), ('ISP', 'g'), ('IAG', 'ml')) v(k, b);
insert into public.inv_recetas (id, nombre, area, tipo) select pg_temp.k(k), 'Ficha Ficticia ' || k || ' 322', case when k in ('T3', 'TJ', 'TZ', 'INC', 'CMB', 'PRE', 'TPRE', 'SINP') then 'cocina' else 'barra' end,
       case when k = 'PRE' then 'preparacion' when k = 'BV' then 'reventa' else 'plato' end
  from unnest(array['TA', 'TB', 'TC', 'BV', 'TY', 'T3', 'TJ', 'TQ', 'TNEG', 'TZ', 'TMP', 'TSC', 'INC', 'CMB', 'PRE', 'TPRE', 'SINP', 'BOR']) k;
create function pg_temp.lineas(p text) returns jsonb language sql as $f$      -- «IX 50 ml, @T3 1 porcion» (con @ lleva otra ficha)
  select jsonb_agg(jsonb_build_object(case when a[1] like '@%' then 'subreceta_id' else 'insumo_id' end, pg_temp.k(ltrim(a[1], '@')), 'cantidad', a[2]::numeric, 'unidad', a[3]) order by n)
    from (select string_to_array(btrim(x), ' ') a, n from unnest(string_to_array(p, ',')) with ordinality u(x, n)) z $f$;
create function pg_temp.pub(p_k text, p_lin text, p_rinde numeric default 1, p_un text default 'porcion') returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  perform public.recetario_version_publicar(public.recetario_version_guardar(pg_temp.k(p_k), null, null, jsonb_strip_nulls(jsonb_build_object('rinde_cantidad', p_rinde, 'rinde_unidad', p_un)), pg_temp.lineas(p_lin)), null);
  perform set_config('request.jwt.claims', '', true);
end $f$;
-- una versión que vale desde un día pasado: la 246 publica desde hoy, así que se escribe directo (los disparadores corren igual)
create function pg_temp.pub_en(p_k text, p_lin text, p_dia date, p_local text default null) returns uuid language plpgsql as $f$
declare v uuid := gen_random_uuid();
begin
  insert into public.inv_receta_versiones (id, receta_id, location_id, creado_por, rinde_cantidad, rinde_unidad) values (v, pg_temp.k(p_k), p_local, pg_temp.k('OW'), 1, 'porcion');
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad)
  select v, n, (x->>'insumo_id')::uuid, (x->>'subreceta_id')::uuid, (x->>'cantidad')::numeric, x->>'unidad' from jsonb_array_elements(pg_temp.lineas(p_lin)) with ordinality e(x, n);
  update public.inv_receta_versiones set estado = 'publicada', vigente_desde = pg_temp.ts(p_dia, '00:00'), huella = v::text, publicado_por = pg_temp.k('OW'), publicado_en = now(),
         numero = 1 + coalesce((select max(numero) from public.inv_receta_versiones z where z.receta_id = pg_temp.k(p_k) and z.location_id is not distinct from p_local), 0) where id = v;
  return v;
end $f$;
select pg_temp.pub('TA', 'IX 50 ml'); select pg_temp.pub('TB', 'IX 1.5 oz'); select pg_temp.pub('TC', 'IX 90 ml, IAG 100 ml'); select pg_temp.pub('BV', 'IV 1 ud'); select pg_temp.pub('TY', 'IY 150 ml');
select pg_temp.pub('T3', 'I3 200 g'); select pg_temp.pub('TJ', 'IJ 200 ml, IK 2 ud', 2); select pg_temp.pub('TQ', 'IQ 90 ml'); select pg_temp.pub('TNEG', 'INEG 75 ml'); select pg_temp.pub('TZ', 'IZA 100 g, IZB 50 g');
select pg_temp.pub('TMP', 'IMP 100 ml'); select pg_temp.pub('TSC', 'ISC 100 ml'); select pg_temp.pub('INC', 'I3 100 g, ISP 10 g'); select pg_temp.pub('CMB', '@T3 1 porcion, @TA 0.5 porcion');
select pg_temp.pub('PRE', 'I3 600 g', 900, 'g'); select pg_temp.pub('TPRE', '@PRE 45 g'); select pg_temp.pub('SINP', 'I3 100 g', 2, 'ud');

create function pg_temp.li(p_filas jsonb) returns jsonb language sql as $f$ select pg_temp.c('CO', format('public.inv_insumo_producto_lote(%L::uuid, ''p322a'', %L::jsonb)', gen_random_uuid(), p_filas)) $f$;
create function pg_temp.ip(p_i text, p_ps text, p_desde date default null) returns jsonb language sql as $f$      -- «P3:0.76,P3B:0.7» · «J:1:0.45» (rinde : conversión) · null = no se compra
  select jsonb_strip_nulls(jsonb_build_object('insumo_id', pg_temp.k(p_i), 'destino', case when p_ps is null then 'no_se_compra' else 'producto' end, 'desde', p_desde,
    'productos', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('producto_id', pg_temp.k(split_part(x, ':', 1)), 'rendimiento', nullif(split_part(x, ':', 2), '')::numeric, 'conversion', nullif(split_part(x, ':', 3), '')::numeric))) from unnest(string_to_array(p_ps, ',')) x))) $f$;
create function pg_temp.pos(p_cod text, p_ficha text, p_porc numeric default 1, p_desde date default null) returns jsonb language sql as $f$
  select pg_temp.c('CO', format('public.inv_receta_pos_lote(%L::uuid, ''p322a'', %L::jsonb)', gen_random_uuid(),
    jsonb_build_array(jsonb_strip_nulls(case when p_ficha is null then jsonb_build_object('codigo', p_cod, 'destino', 'no_gasta') else jsonb_build_object('codigo', p_cod, 'destino', 'receta', 'receta_id', pg_temp.k(p_ficha), 'porciones', p_porc, 'desde', p_desde) end)))) $f$;
create temp table _l322 on commit drop as select pg_temp.li(jsonb_build_array(pg_temp.ip('IX', 'X'), pg_temp.ip('IV', 'V'), pg_temp.ip('IY', 'Y'), pg_temp.ip('I3', 'P3:0.76,P3B:0.7'), pg_temp.ip('IJ', 'J:1:0.45'), pg_temp.ip('IK', 'J:1:0.0125'),
  pg_temp.ip('IQ', 'Q'), pg_temp.ip('INEG', 'NEG'), pg_temp.ip('IZA', 'Z1,Z2'), pg_temp.ip('IZB', 'Z1'), pg_temp.ip('IMP', 'MP'), pg_temp.ip('ISC', 'SC'), pg_temp.ip('IAG', null))) as ins, 0 as pos;
insert into public.pos_familias (local, familia, nombre, categoria) values ('p322a', 5, 'BEBIDAS', 'bebida'), ('p322a', 2, 'COMIDAS', 'comida'), ('p322a', 17, 'CORTESIA', 'cortesia'), ('p322a', 6, 'PERSONAL', 'personal'), ('p322a', 30, 'MERCH', 'merch') on conflict do nothing;
create temp table _v322 (cod text, ficha text, fam int, u1 numeric, u5 numeric, precio numeric) on commit drop;   -- cuántos el día A+1 y cuántos el A+5
insert into _v322 values ('TA', 'TA', 5, 20, 21, 100), ('TB', 'TB', 5, 10, 20, 100), ('TC', 'TC', 5, 1, 10, 100), ('BV', 'BV', 5, 5, 40, 100), ('TY', 'TY', 5, 4, 8, 100), ('SD', null, 5, 1, 2, 500), ('TQ', 'TQ', 5, 0, 1, 100), ('TNEG', 'TNEG', 5, 0, 1, 100),
  ('TMP', 'TMP', 5, 0, 10, 10), ('TSC', 'TSC', 5, 0, 10, 10), ('T3', 'T3', 2, 12, 30, 100), ('TJ', 'TJ', 2, 0, 30, 100), ('TZ', 'TZ', 2, 0, 10, 100), ('CMB', 'CMB', 2, 0, 0, 100), ('INC', 'INC', 2, 0, 0, 100), ('TPRE', 'TPRE', 2, 0, 0, 100), ('SINP', 'SINP', 2, 0, 0, 100),
  ('BOR', 'BOR', 5, 0, 0, 100), ('PER', '-', 5, 0, 0, 100), ('GOR', null, 30, 1, 0, 9000);
insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) select 'p322a', cod, 'VENTA FICTICIA ' || cod, fam, pg_temp.h() - 60, pg_temp.h() from _v322 on conflict do nothing;
update _l322 set pos = (select count(*) from _v322 v, lateral pg_temp.pos(v.cod, nullif(v.ficha, '-')) x where v.ficha is not null and (x->>'ligados')::int = 1);
create sequence pg_temp.fac;
create function pg_temp.vender(p_dia date, p_cod text, p_uds numeric, p_monto numeric, p_hora time default '20:00', p_estado text default 'C', p_fam int default null) returns void language sql as $f$
  with t as (insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
             values (gen_random_uuid(), 'p322a', 'F322-' || nextval('pg_temp.fac'), pg_temp.ts(p_dia, p_hora), p_estado, 'salon', 'sistema', false, 'ok') returning id)
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia) select t.id, p_cod, 'VENTA', p_uds, p_monto, coalesce(p_fam, (select fam from _v322 where cod = p_cod)) from t $f$;
select pg_temp.vender(pg_temp.a() + d, cod, u, u * precio) from _v322, lateral (values (1, u1), (5, u5)) x(d, u) where u > 0;
-- un artículo de merch cada día que no se vendió nada: hay ventas cargadas en los 7 días (si no, todo el período es parcial: E08)
select pg_temp.vender(pg_temp.a() + d, 'GOR', 1, 10) from unnest(array[0, 3, 4, 6]) d;
-- cortesías: 2 «TB» y 1 «T3» en ₡0. Y lo que NO entra: la del día B, la de antes de A, una abierta, la genérica y la del personal
select pg_temp.vender(pg_temp.a() + 5, 'TB', 2, 0), pg_temp.vender(pg_temp.a() + 5, 'T3', 1, 0), pg_temp.vender(pg_temp.b(), 'TA', 50, 5000, '00:01'), pg_temp.vender(pg_temp.a() - 1, 'TA', 50, 5000, '23:59'),
  pg_temp.vender(pg_temp.a() + 2, 'TA', 50, 5000, '20:00', 'X'), pg_temp.vender(pg_temp.a() + 2, 'CORT', 4, 0, '20:00', 'C', 17), pg_temp.vender(pg_temp.a() + 2, 'PERS', 7, 0, '20:00', 'C', 6);

-- ── A. La semana, a mano ──
select pg_temp.r('A00 la siembra entró entera', (select (ins->>'ligados')::int = 13 and pos = 18 from _l322), (select ins::text || pos from _l322));
create function pg_temp.gr(p_area text, p_k text, p_gasto numeric, p_vend numeric, p_cort numeric, p_dif numeric, p_crc numeric, p_margen numeric, p_estado text) returns boolean language sql as $f$
  select abs(pg_temp.n(x, 'se_gasto') - p_gasto) < 0.001 and abs(pg_temp.n(x, 'vendido') - p_vend) < 0.001 and abs(pg_temp.n(x, 'cortesia') - p_cort) < 0.001 and abs(pg_temp.n(x, 'debio') - p_vend - p_cort) < 0.001
     and abs(pg_temp.n(x, 'diferencia') - p_dif) < 0.001 and abs(pg_temp.n(x, 'diferencia_crc') - p_crc) < 1 and abs(pg_temp.n(x, 'margen') - p_margen) < 0.001 and x->>'estado' = p_estado from pg_temp.g(pg_temp.cp(p_area), p_k) x $f$;
create function pg_temp.a01() returns boolean language sql as $f$ select pg_temp.gr('barra', 'X', 7.5, 5.8533, 0.12, 1.5267, 27480, 0.5, 'mirar') $f$;
select pg_temp.r('A01 X: 4 390 ml = 5,8533 botellas + 2 cortesías (0,12); de más 1,5267 = ₡27 480', pg_temp.a01(), pg_temp.g(pg_temp.cp(), 'X')::text);
select pg_temp.r('A02 V (se vende tal cual): 42 contra 45, −3 = −₡2 400', pg_temp.gr('barra', 'V', 42, 45, 0, -3, -2400, 1.35, 'mirar'), pg_temp.g(pg_temp.cp(), 'V')::text);
select pg_temp.r('A03 Y: 2,5 contra 2,4: dentro de lo medible (2 lecturas de un octavo)', pg_temp.gr('barra', 'Y', 2.5, 2.4, 0, 0.1, 1100, 0.25, 'medible'), pg_temp.g(pg_temp.cp(), 'Y')::text);
create function pg_temp.a04() returns boolean language sql as $f$ select pg_temp.gr('cocina', 'P3', 8940, 8400, 200, 340, 2624.16, 365, 'medible') and pg_temp.g(pg_temp.cp('cocina'), 'P3')->>'tipo' = 'ingrediente' and pg_temp.g(pg_temp.cp('cocina'), 'P3')->>'unidad' = 'g' $f$;
select pg_temp.r('A04 caso 8: un ingrediente de dos productos: 9 × 760 + 3 × 700 = 8 940 g limpios contra 8 400 + 200', pg_temp.a04(), pg_temp.g(pg_temp.cp('cocina'), 'P3')::text);
create function pg_temp.a05() returns boolean language sql as $f$ select pg_temp.gr('cocina', 'J', 10, 9.0667, 0, 0.9333, 2800, 0.272, 'mirar') $f$;
select pg_temp.r('A05 caso 9: un producto para dos ingredientes: 6,6667 + 2,4 = 9,0667 kilos', pg_temp.a05(), pg_temp.g(pg_temp.cp('cocina'), 'J')::text);
-- ZA: 1 000 g · ZB: 500 g. ZA cuesta (2000 + 1500) ÷ (1000 + 500) = 2,3333 el gramo; ZB, 2. Debió: 2 333,33 + 1 000. Se gastó 1 × 2 000 + 2 × 1 500
select pg_temp.r('A06 varios de los dos lados: en colones, sin cantidad inventada', pg_temp.gr('cocina', 'Z1', 5000, 3333.3333, 0, 1666.6667, 1666.67, 875, 'mirar') and x->>'tipo' = 'colones' and x->>'unidad' is null and jsonb_array_length(x->'productos') = 2, x::text) from pg_temp.g(pg_temp.cp('cocina'), 'Z1') x;
select pg_temp.r('A07 «Trastienda» sin aprobar: Q sin número, con su motivo; debió, sí', x->>'estado' = 'sin_dato' and x->>'se_gasto' is null and x->>'diferencia' is null and x->>'diferencia_crc' is null and pg_temp.n(x, 'debio') = 0.12
  and x->'sin_numero'->0->>'motivo' = 'falta_b', x::text) from pg_temp.g(pg_temp.cp(), 'Q') x;
create function pg_temp.a08() returns boolean language sql as $f$ select x->>'estado' = 'negativo' and x->>'diferencia' is null from pg_temp.g(pg_temp.cp(), 'NEG') x $f$;
select pg_temp.r('A08 caso 22: consumo negativo: sin diferencia', pg_temp.a08());
create function pg_temp.a09() returns boolean language sql as $f$ select pg_temp.n(x, 'diferencia') = 2 and x->>'diferencia_crc' is null and x->>'costo_posterior' = 'true' and pg_temp.g(pg_temp.cp(), 'SC')->>'costo_posterior' = 'false' and pg_temp.g(pg_temp.cp(), 'SC')->>'diferencia_crc' is null from pg_temp.g(pg_temp.cp(), 'MP') x $f$;
select pg_temp.r('A09 un costo a mano cargado después del período no se usa y se dice; sin costo, sin colones; la cantidad, sí', pg_temp.a09(), pg_temp.g(pg_temp.cp(), 'MP')::text);
select pg_temp.r('A10 W: ninguna ficha lo lleva: sin grupo, sin diferencia', pg_temp.g(pg_temp.cp(), 'W') is null and pg_temp.n(pg_temp.p(pg_temp.cp(), 'W'), 'se_gasto') = 3);
-- comparados de Barra: X, V, Y (Q, NEG, MP y SC no): 135 000 + 33 600 + 27 500 · vendido 105 360 + 36 000 + 26 400 · cortesía 2 160
create function pg_temp.a11() returns boolean language sql as $f$
  select pg_temp.n(t->'comparados', 'grupos') = 3 and pg_temp.n(t->'comparados', 'se_gasto_crc') = 196100 and pg_temp.n(t->'comparados', 'vendido_crc') = 167760 and pg_temp.n(t->'comparados', 'cortesia_crc') = 2160
     and pg_temp.n(t->'comparados', 'debio_crc') = 169920 and pg_temp.n(t->'comparados', 'diferencia_crc') = 26180 and pg_temp.n(t->'comparados', 'mirar') = 2 and pg_temp.n(t->'comparados', 'de_mas_crc') = 28580 and pg_temp.n(t->'comparados', 'de_menos_crc') = -2400
     and (select string_agg(k || ' ' || (t->'reparto'->k->>'productos') || ' ' || trim_scale(pg_temp.n(t->'reparto'->k, 'crc')) || ' ' || (t->'reparto'->k->>'sin_costo'), ' · ' order by k) from jsonb_object_keys(t->'reparto') k)
         = 'comparado 3 196100 0 · dos_areas 0 0 0 · no_van 1 1400 0 · sin_comparar 4 15000 1 · sin_ficha 1 3000 0' from (select pg_temp.cp()->'teorico' as t) z $f$;
select pg_temp.r('A11 los totales comparan lo mismo de los dos lados; de más y de menos por separado; W aparte; N no va en recetas', pg_temp.a11(), (pg_temp.cp()->'teorico')::text);
-- bebida: 4 100 + 3 000 + 1 100 + 4 500 + 1 200 + 100 + 100 + 100 + 100 = 14 300 cubiertos de 15 800 (SD 1 500)
create function pg_temp.a12() returns boolean language sql as $f$ select pg_temp.n(t->'cobertura', 'pct') = 0.9051 and t->>'parcial' = 'true' and pg_temp.n(t->'cobertura', 'sin_decidir') = 1 and pg_temp.n(t, 'cortesias_sin_detalle') = 4 and pg_temp.n(t, 'personal_en_pos') = 7 and pg_temp.n(t, 'dias_con_venta') = 7 and pg_temp.n(t, 'dias_sin_venta') = 0 from (select pg_temp.cp()->'teorico' as t) z $f$;
select pg_temp.r('A12 cobertura de bebida 14 300 ÷ 15 800; el merch no cuenta; las 4 genéricas y las 7 del personal, a la vista', pg_temp.a12(), (pg_temp.cp()->'teorico')::text);
select pg_temp.r('A13 comida: todo ligado y completo: 100 %, no es parcial', pg_temp.n(t->'cobertura', 'pct') = 1 and t->>'parcial' = 'false' and pg_temp.g(pg_temp.cp('cocina'), 'J')->>'parcial' = 'false') from (select pg_temp.cp('cocina')->'teorico' as t) z;
select pg_temp.r('A14 cortesías con su costo por receta, de comida y de bebida, aparte', pg_temp.n(k->'bebida', 'crc') = 2160 and abs(pg_temp.n(k->'comida', 'crc') - 1543.62) < 0.02 and k->'comida'->>'incompleto' = 'false', k::text) from (select pg_temp.cp()->'teorico'->'cortesias' as k) z;

-- ── D. Un día recalculado a mano: A+1 (la tabla está en el PASE) ──
create function pg_temp.dia(p_i text, p_v numeric) returns boolean language sql as $f$ select coalesce(pg_temp.n(pg_temp.i(pg_temp.ct('CO', pg_temp.a() + 1, pg_temp.a() + 2), p_i), 'vendido') = p_v, false) $f$;
select pg_temp.r('D' || i || ' ese día pide ' || v, pg_temp.dia(i, v), (pg_temp.ct('CO', pg_temp.a() + 1, pg_temp.a() + 2)->'ingredientes')::text) from (values ('IX', 1540), ('IV', 5), ('IY', 600), ('I3', 2400), ('IAG', 100), ('IJ', 0)) x(i, v);

-- ── B. Lo que cambia y lo que no ──
create function pg_temp.doble() returns boolean language plpgsql as $f$
declare a jsonb := pg_temp.ct(); b jsonb;
begin
  update public.pos_ndf_ticket_lines l set cantidad = l.cantidad * 2, monto = l.monto * 2 from public.pos_ndf_tickets t where t.id = l.ticket_id and t.local = 'p322a';
  b := pg_temp.ct();
  return jsonb_array_length(a->'ingredientes') >= 12 and (select bool_and((y->>'total')::numeric = 2 * (x->>'total')::numeric) and count(*) = jsonb_array_length(a->'ingredientes') from jsonb_array_elements(a->'ingredientes') x join jsonb_array_elements(b->'ingredientes') y on y->>'ingrediente_id' = x->>'ingrediente_id')
     and a->'coberturas' = b->'coberturas';
end $f$;
select pg_temp.r('B01 el doble de ventas, el doble de teórico en cada ingrediente; la misma cobertura', pg_temp.sin_rastro('pg_temp.doble()'));
create function pg_temp.b02() returns boolean language plpgsql as $f$
declare a jsonb := pg_temp.ct(); b jsonb;
begin
  perform pg_temp.vender(pg_temp.a() + 3, 'SD', 100, 50000); b := pg_temp.ct();
  return a->'ingredientes' = b->'ingredientes' and pg_temp.n(b->'coberturas'->'bebida', 'pct') = round(14300 / 65800.0, 4) and jsonb_array_length(b->'sin_decidir') = 2 and b->'sin_decidir'->1->>'codigo' = 'GOR' is not null;
end $f$;
select pg_temp.r('B02 un código sin decisión no descuenta nada y baja la cobertura', pg_temp.sin_rastro('pg_temp.b02()'));
create function pg_temp.v2(p_dia int default 4) returns uuid language sql as $f$ select pg_temp.pub_en('TA', 'IX 80 ml', pg_temp.a() + p_dia) $f$;
create function pg_temp.ix() returns numeric language sql as $f$ select pg_temp.n(pg_temp.i(pg_temp.ct(), 'IX'), 'vendido') $f$;
create function pg_temp.b03() returns boolean language plpgsql as $f$ begin perform pg_temp.v2(); return pg_temp.ix() = 4390 + 21 * 30 and pg_temp.ct()->>'tramos' = '2'; end $f$;
select pg_temp.r('B03 caso 11: versión nueva desde A+4: 20 a 50 ml y 21 a 80 ml, cada venta con la de su día', pg_temp.sin_rastro('pg_temp.b03()'));
create function pg_temp.b04() returns boolean language plpgsql as $f$
declare v uuid := pg_temp.v2(); begin
  insert into public.inv_receta_retiros (version_id, motivo, hecho_por) values (v, 'deshacer', pg_temp.k('OW')); return pg_temp.ix() = 4390; end $f$;
select pg_temp.r('B04 esa versión se deshace: vuelve a valer la anterior en todo el período', pg_temp.sin_rastro('pg_temp.b04()'));
create function pg_temp.b05() returns boolean language plpgsql as $f$
declare v uuid := pg_temp.v2(); c uuid := pg_temp.pub_en('TA', 'IX 60 ml', pg_temp.h()); begin
  insert into public.inv_receta_retiros (version_id, motivo, corregida_por, hecho_por) values (v, 'corrige_error', c, pg_temp.k('OW')); return pg_temp.ix() = 4390 + 21 * 10; end $f$;
select pg_temp.r('B05 caso 12: corregir la versión 2 ocupa su lugar desde A+4, y no vuelve a valer la 1', pg_temp.sin_rastro('pg_temp.b05()'));
create function pg_temp.b06() returns boolean language plpgsql as $f$ begin perform pg_temp.pos('TB', 'TC', 1, pg_temp.a() + 4); return pg_temp.ix() = 4390 + 20 * (90 - 45); end $f$;
select pg_temp.r('B06 caso 10: un código que pasa a otra ficha desde A+4: lo de antes, con la de antes', pg_temp.sin_rastro('pg_temp.b06()'));
create function pg_temp.b07() returns boolean language plpgsql as $f$
declare g jsonb; begin
  perform pg_temp.li(jsonb_build_array(pg_temp.ip('IX', 'X2', pg_temp.a() + 4)));
  g := pg_temp.g(pg_temp.cp(), 'X');
  return g->>'tipo' = 'ingrediente' and jsonb_array_length(g->'productos') = 2 and pg_temp.n(g, 'vendido') = 4390 and g->>'se_gasto' is null and g->'sin_numero'->0->>'motivo' = 'sin_lugar_de_conteo';
end $f$;
select pg_temp.r('B07 un ingrediente que cambia de producto a mitad: un solo grupo, y si el nuevo no se cuenta no hay diferencia', pg_temp.sin_rastro('pg_temp.b07()'));
create function pg_temp.b08() returns boolean language plpgsql as $f$ begin
  perform pg_temp.li(jsonb_build_array(pg_temp.ip('IX', 'X:0.8', pg_temp.a() + 4)));
  -- A+1: 1 540 ml ÷ 750 · A+5: (2 850 + 90 de cortesía) ÷ 600
  return abs(pg_temp.n(pg_temp.g(pg_temp.cp(), 'X'), 'debio') - (1540 / 750.0 + 2940 / 600.0)) < 0.001; end $f$;
select pg_temp.r('B08 cuánto se aprovecha cambia desde A+4: cada venta con el suyo', pg_temp.sin_rastro('pg_temp.b08()'));
create function pg_temp.b09() returns boolean language plpgsql as $f$ begin
  perform pg_temp.vender(pg_temp.a() + 3, 'CMB', 10, 1000);
  return pg_temp.ix() = 4390 + 10 * 25 and pg_temp.n(pg_temp.i(pg_temp.ct(), 'I3'), 'vendido') = 8400 + 2000 and pg_temp.n(pg_temp.ct()->'coberturas'->'comida', 'pct') = 1; end $f$;
select pg_temp.r('B09 un combo descuenta lo de sus platos una sola vez (1 de T3 y media de TA), y está cubierto', pg_temp.sin_rastro('pg_temp.b09()'));
create function pg_temp.b10() returns boolean language plpgsql as $f$ begin
  perform pg_temp.vender(pg_temp.a() + 3, 'INC', 10, 1000);
  return pg_temp.n(pg_temp.i(pg_temp.ct(), 'I3'), 'vendido') = 9400 and pg_temp.n(pg_temp.ct()->'coberturas'->'comida', 'pct') = round(8200 / 9200.0, 4) and pg_temp.ct()->'incompletos'->0->'faltan'->0->>'tipo' = 'ingrediente_sin_producto'; end $f$;
select pg_temp.r('B10 caso 15: la ficha incompleta descuenta lo que sabe, dice qué le falta y no cubre', pg_temp.sin_rastro('pg_temp.b10()'));
create function pg_temp.b11() returns boolean language plpgsql as $f$ begin
  perform pg_temp.vender(pg_temp.a() + 3, 'SINP', 10, 1000), pg_temp.vender(pg_temp.a() + 3, 'BOR', 10, 1000);
  return pg_temp.n(pg_temp.i(pg_temp.ct(), 'I3'), 'vendido') = 8400 and (select array_agg(x->'faltan'->0->>'tipo' order by x->>'codigo') from jsonb_array_elements(pg_temp.ct()->'incompletos') x) = array['sin_publicar', 'sin_porciones']; end $f$;
select pg_temp.r('B11 sin publicar o sin saber las porciones: no descuenta nada y lo dice', pg_temp.sin_rastro('pg_temp.b11()'));
create function pg_temp.b12() returns boolean language plpgsql as $f$ begin
  perform pg_temp.vender(pg_temp.a() + 3, 'TPRE', 10, 1000); return pg_temp.n(pg_temp.i(pg_temp.ct(), 'I3'), 'vendido') = 8400 + 300; end $f$;
select pg_temp.r('B12 una preparación: 45 g de una tanda de 900 g que lleva 600 g', pg_temp.sin_rastro('pg_temp.b12()'));
create function pg_temp.b13() returns boolean language plpgsql as $f$ begin
  perform pg_temp.pos('TA', 'TA', 0.5); return pg_temp.ix() = 4390 - 41 * 25; end $f$;
select pg_temp.r('B13 caso 18: media porción', pg_temp.sin_rastro('pg_temp.b13()'));
create function pg_temp.b14() returns boolean language plpgsql as $f$
declare a jsonb := pg_temp.ct(); begin
  perform pg_temp.vender(pg_temp.a() + 3, 'PER', 500, 0), pg_temp.vender(pg_temp.a() + 3, 'PER', 1, 700); return pg_temp.ct()->'ingredientes' = a->'ingredientes' and pg_temp.n(pg_temp.ct()->'coberturas'->'bebida', 'pct') = round(15000 / 16500.0, 4); end $f$;
select pg_temp.r('B14 caso 6: «no gasta producto» no descuenta y cuenta como decidido', pg_temp.sin_rastro('pg_temp.b14()'));
create function pg_temp.b15() returns boolean language plpgsql as $f$ begin
  update public.inv_productos set contenido_base = null, unidad_base = null, contenido_origen = null where id = pg_temp.k('Y');
  return pg_temp.g(pg_temp.cp(), 'Y')->>'estado' = 'falta_dato' and pg_temp.g(pg_temp.cp(), 'Y')->>'debio' is null and pg_temp.n(pg_temp.cp()->'teorico'->'cobertura', 'pct') < 0.9051; end $f$;
select pg_temp.r('B15 caso 14: sin el dato para convertir no hay «debió», nunca un cero', pg_temp.sin_rastro('pg_temp.b15()'));
create function pg_temp.b16() returns boolean language plpgsql as $f$ begin
  insert into public.inv_receta_propuestas (id, receta_id, location_id, area, accion, estado, contenido, empleado_id, perfil_id, version_publicada, sobre_huella)
  select gen_random_uuid(), pg_temp.k('TA'), 'p322a', 'barra', 'asi_lo_hacemos', 'publicada', '{"lineas": [], "dudas": [{"texto": "No sé: «Ingrediente X»"}]}', pg_temp.k('E1'), pg_temp.k('CK'), v.id, 'x' from public.inv_receta_versiones v where v.receta_id = pg_temp.k('TA') and v.estado = 'publicada';
  return pg_temp.ix() = 4390 and pg_temp.n(pg_temp.ct()->'coberturas'->'bebida', 'pct') = round(10200 / 15800.0, 4); end $f$;
select pg_temp.r('B16 un «no sé» del jefe sin cerrar: descuenta lo que la ficha dice y no cubre', pg_temp.sin_rastro('pg_temp.b16()'));
create function pg_temp.b17() returns boolean language plpgsql as $f$ begin
  insert into public.inv_receta_local (receta_id, location_id, activa, actualizado_en) values (pg_temp.k('T3'), 'p322a', false, pg_temp.ts(pg_temp.a() + 4, '09:00'));
  perform pg_temp.vender(pg_temp.a() + 2, 'CMB', 10, 1000), pg_temp.vender(pg_temp.a() + 5, 'CMB', 10, 1000);
  return pg_temp.n(pg_temp.i(pg_temp.ct(), 'I3'), 'vendido') = 8400 + 2000 and pg_temp.n(pg_temp.ct()->'coberturas'->'comida', 'pct') = round(9200 / 10200.0, 4); end $f$;
select pg_temp.r('B17 un plato sacado de uso en A+4 deja incompleto al combo desde ese día, no antes', pg_temp.sin_rastro('pg_temp.b17()'));
create function pg_temp.b18() returns boolean language plpgsql as $f$ begin
  perform pg_temp.vender(pg_temp.b() - 1, 'TA', 1, 100, '23:30'); return pg_temp.ix() = 4440; end $f$;
select pg_temp.r('B18 una venta de las 23:30 de la víspera de B entra (día de Costa Rica)', pg_temp.sin_rastro('pg_temp.b18()'));

-- ── E. «Se gastó» y «Esperado» ──
create function pg_temp.igual() returns boolean language sql as $f$
  select bool_and((pg_temp.cp(ar) - 'teorico' - 'grupos' - 'no_van_en_recetas' - 'detalle') = pg_temp.c('CO', format('public.inv_consumo_real(''p322a'', %L, %L::date, %L::date)', ar, pg_temp.a(), pg_temp.b()))) from unnest(array['barra', 'cocina']) ar $f$;
select pg_temp.r('E01 todo lo de inv_consumo_real vuelve igual, letra por letra', pg_temp.igual());
select pg_temp.r('E02 un producto de un solo lugar: el mismo «se gastó» que la revisión (vez pasada + compras − contado)', count(*) = 12 and bool_and(pg_temp.n(pg_temp.p(pg_temp.cp(lg.area), c.prod), 'se_gasto') = c.ca + coalesce(m.q, 0) - c.cb))
  from _c322 c join public.inv_lugares lg on lg.id = pg_temp.k(c.lugar) left join lateral (select sum(x.cantidad) q from public.inv_movimientos x where x.producto_id = pg_temp.k(c.prod) and x.estado = 'vigente' and x.fecha >= pg_temp.a() and x.fecha < pg_temp.b()) m on true where c.prod not in ('X', 'Q');
create function pg_temp.e03() returns boolean language plpgsql as $f$
declare g jsonb; begin
  perform pg_temp.vender(pg_temp.h() - 2, 'BV', 4, 400), pg_temp.vender(pg_temp.h() - 1, 'GOR', 1, 10);
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select pg_temp.contar('LF', pg_temp.h(), false), pg_temp.k('V'), 20;
  g := pg_temp.g(pg_temp.cp('barra', 'CO', null, null, pg_temp.h()), 'V');      -- quedaron 30, entraron 9 el día B y se vendieron 4
  return pg_temp.n(g, 'esperado') = 35 and g->>'estado' = 'sin_dato' and g->>'diferencia' is null and g->>'parcial' = 'false';
end $f$;
select pg_temp.r('E03 «Esperado» antes de aprobar: 30 + 9 − 4 = 35, sin usar lo que se contó', pg_temp.sin_rastro('pg_temp.e03()'));
select pg_temp.r('E04 un grupo de varios productos no tiene un «esperado» por producto', pg_temp.g(pg_temp.cp('cocina'), 'P3')->>'esperado' is null and pg_temp.n(pg_temp.g(pg_temp.cp(), 'X'), 'esperado') = round(18.5 - 5.973333, 4));
create function pg_temp.e05() returns boolean language plpgsql as $f$ begin
  delete from public.pos_ndf_ticket_lines l using public.pos_ndf_tickets t where t.id = l.ticket_id and t.local = 'p322a';
  return pg_temp.cp()->'teorico'->>'parcial' = 'true' and pg_temp.cp()->'teorico'->'cobertura'->>'pct' is null; end $f$;
select pg_temp.r('E05 sin ninguna venta cargada no hay cobertura: es parcial, no «completo»', pg_temp.sin_rastro('pg_temp.e05()'));
select pg_temp.r('E06 primer conteo: sin período no hay teórico', pg_temp.cp('barra', 'CO', null, null, pg_temp.a())->'teorico' = 'null'::jsonb and pg_temp.cp('barra', 'CO', null, null, pg_temp.a())->>'error' is null);
create function pg_temp.e07() returns boolean language plpgsql as $f$ begin      -- P3B pasa a contarse en Barra: el grupo I3 queda entre las dos áreas
  update public.inv_lugares set area = 'barra' where id = pg_temp.k('LQ');
  update public.inv_conteo_envios set aprobado_en = now(), aprobado_por = pg_temp.k('MA') where lugar_id = pg_temp.k('LQ');
  delete from public.inv_conteo_lineas l using public.inv_conteo_envios e where e.id = l.envio_id and e.lugar_id = pg_temp.k('LC') and l.producto_id = pg_temp.k('P3B');
  delete from public.inv_producto_lugar where producto_id = pg_temp.k('P3B');
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) values ('p322a', pg_temp.k('LQ'), pg_temp.k('P3B'), 1, true, pg_temp.k('OW'), now() - interval '60 days');
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select e.id, pg_temp.k('P3B'), case when e.fecha_conteo = pg_temp.a() then 10 else 7 end from public.inv_conteo_envios e where e.lugar_id = pg_temp.k('LQ');
  return pg_temp.n(pg_temp.g(pg_temp.cp('cocina'), 'P3'), 'se_gasto') = 8940 and pg_temp.g(pg_temp.cp('cocina'), 'P3')->>'compartido' = 'true' and pg_temp.g(pg_temp.cp('barra'), 'P3')->'diferencia' = pg_temp.g(pg_temp.cp('cocina'), 'P3')->'diferencia'
     and pg_temp.g(pg_temp.cp('cocina'), 'P3')->>'parcial' = 'true' and pg_temp.n(pg_temp.cp('cocina')->'teorico'->'comparados', 'grupos') = 2 and pg_temp.n(pg_temp.cp('cocina')->'teorico'->'compartidos', 'grupos') = 1; end $f$;
select pg_temp.r('E07 un ingrediente que sale de productos de las dos áreas: el mismo número en las dos, y fuera del total de cada una', pg_temp.sin_rastro('pg_temp.e07()'));

create function pg_temp.a15() returns boolean language sql as $f$ select bool_and((select sum((x.value->>'crc')::numeric) from jsonb_each(c->'teorico'->'reparto') x) = pg_temp.n(c, 'se_gasto_crc')) from (select pg_temp.cp(ar) as c from unnest(array['barra', 'cocina']) ar) z $f$;
select pg_temp.r('A15 el reparto suma justo lo que se gastó en el área', pg_temp.a15());
create function pg_temp.b19() returns boolean language plpgsql as $f$      -- PIE se cargó como plato que rinde 8 porciones; hoy es una preparación que rinde 8 «ud» y el combo sigue diciendo «1 porción»
declare a numeric := pg_temp.n(pg_temp.i(pg_temp.ct(), 'I3'), 'vendido'); v uuid := gen_random_uuid(); begin
  insert into public.inv_recetas (id, nombre, area, tipo) values (v, 'Ficha Ficticia PIE 322', 'cocina', 'plato');
  insert into _k322 values ('PIE', v), ('CPIE', gen_random_uuid());
  insert into public.inv_recetas (id, nombre, area, tipo) values (pg_temp.k('CPIE'), 'Ficha Ficticia CPIE 322', 'cocina', 'plato');
  perform pg_temp.pub('PIE', 'I3 800 g', 8), pg_temp.pub('CPIE', '@PIE 1 porcion');
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) values ('p322a', 'CPIE', 'VENTA FICTICIA CPIE', 2, pg_temp.h() - 60, pg_temp.h());
  perform pg_temp.pos('CPIE', 'CPIE'); insert into _v322 values ('CPIE', 'CPIE', 2, 0, 0, 100); perform pg_temp.vender(pg_temp.a() + 3, 'CPIE', 10, 1000);
  if pg_temp.n(pg_temp.i(pg_temp.ct(), 'I3'), 'vendido') <> a + 1000 then return false; end if;      -- mientras rinde en porciones, 10 × 100 g
  set local session_replication_role = replica;
  update public.inv_recetas set tipo = 'preparacion' where id = v; update public.inv_receta_versiones set rinde_unidad = 'ud' where receta_id = v;
  set local session_replication_role = origin;
  return pg_temp.n(pg_temp.i(pg_temp.ct(), 'I3'), 'vendido') = a and pg_temp.n(pg_temp.ct()->'coberturas'->'comida', 'pct') = round(8200 / 9200.0, 4)
     and exists (select 1 from jsonb_array_elements(pg_temp.ct()->'incompletos') x where x->>'codigo' = 'CPIE' and x->'faltan' @> '[{"tipo": "preparacion_otra_medida"}]'); end $f$;
select pg_temp.r('B19 una línea en porciones de algo que rinde en «ud» (ya no es plato): no descuenta un octavo, y no cubre (regla de la 321)', pg_temp.sin_rastro('pg_temp.b19()'));
create function pg_temp.sin_dias() returns void language sql as $f$      -- se borran las facturas de dos días: la venta de comida y bebida es la misma
  with t as (select t.id from public.pos_ndf_tickets t where t.local = 'p322a' and t.fecha_registra >= pg_temp.ts(pg_temp.a() + 3, '00:00') and t.fecha_registra < pg_temp.ts(pg_temp.a() + 5, '00:00')),
       l as (delete from public.pos_ndf_ticket_lines l using t where l.ticket_id = t.id returning 1)
  update public.pos_ndf_tickets x set estado = 'X' from t where x.id = t.id $f$;
create function pg_temp.e08() returns boolean language plpgsql as $f$ begin
  perform pg_temp.sin_dias();
  return (select t->'cobertura'->>'pct' = '1.0000' and t->>'parcial' = 'true' and t->>'dias_sin_venta' = '2' and t->'comparados'->>'parcial' = 'true' from (select pg_temp.cp('cocina')->'teorico' as t) z); end $f$;
select pg_temp.r('E08 todo ligado y sin ventas cargadas en 2 de los 7 días: es parcial, y dice cuántos faltan', pg_temp.sin_rastro('pg_temp.e08()'));
create function pg_temp.e09() returns boolean language plpgsql as $f$ begin
  perform pg_temp.sin_dias(); return (select bool_and(x->>'parcial' = 'true') and count(*) = 3 from jsonb_array_elements(pg_temp.cp('cocina')->'grupos') x); end $f$;
select pg_temp.r('E09 …también en cada producto (y en su «Esperado»)', pg_temp.sin_rastro('pg_temp.e09()'));
create function pg_temp.e10() returns boolean language plpgsql as $f$ begin      -- una ficha de Barra, en borrador, usa lo de J (Cocina); la bebida está al 90 %
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  perform public.recetario_version_guardar(pg_temp.k('BOR'), null, null, '{"rinde_cantidad": 1, "rinde_unidad": "porcion"}', pg_temp.lineas('IJ 10 ml'));
  perform set_config('request.jwt.claims', '', true);
  return pg_temp.g(pg_temp.cp('cocina'), 'J')->>'parcial' = 'true' and pg_temp.g(pg_temp.cp('cocina'), 'P3')->>'parcial' = 'false' and pg_temp.cp('cocina')->'teorico'->>'parcial' = 'false' and pg_temp.cp('cocina')->'teorico'->'comparados'->>'parcial' = 'true'; end $f$;
select pg_temp.r('E10 un producto que también usa una ficha de la otra área mira las dos coberturas; los demás, la suya', pg_temp.sin_rastro('pg_temp.e10()'));

create function pg_temp.borr(p_k text, p_lin text, p_local text default null) returns void language sql as $f$      -- un borrador, sin publicar
  with v as (insert into public.inv_receta_versiones (id, receta_id, location_id, creado_por, rinde_cantidad, rinde_unidad) values (gen_random_uuid(), pg_temp.k(p_k), p_local, pg_temp.k('OW'), 1, 'porcion') returning id)
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad)
  select v.id, n, (x->>'insumo_id')::uuid, (x->>'subreceta_id')::uuid, (x->>'cantidad')::numeric, x->>'unidad' from v, jsonb_array_elements(pg_temp.lineas(p_lin)) with ordinality e(x, n) $f$;
create function pg_temp.eb(p_area text) returns text language sql as $f$      -- los grupos que algún borrador lleva, y cuántos ingredientes de borrador no tienen producto
  select coalesce((select string_agg(k.k, ',' order by k.k) from _k322 k where pg_temp.g(c, k.k)->>'en_borrador' = 'true'), '-') || ' ' || (c->'teorico'->>'borradores_sin_ligar') from (select pg_temp.cp(p_area) as c) z $f$;
create function pg_temp.e11() returns boolean language plpgsql as $f$      -- IXB: otro ingrediente que también sale de X y que ninguna ficha vendida usa. ISP sin ligar; IAG no se compra
declare a jsonb := pg_temp.cp(); b jsonb; begin
  if pg_temp.eb('barra') || pg_temp.eb('cocina') is distinct from '- 0- 0' then return false; end if;
  insert into _k322 values ('IXB', gen_random_uuid()); insert into public.inv_receta_insumos (id, nombre, unidad_base) values (pg_temp.k('IXB'), 'Ingrediente Ficticio IXB 322', 'ml');
  perform pg_temp.li(jsonb_build_array(pg_temp.ip('IXB', 'X'))); perform pg_temp.borr('BOR', 'IXB 30 ml, ISP 5 g, IAG 10 ml'); b := pg_temp.cp();
  return pg_temp.eb('barra') = 'X 1' and pg_temp.eb('cocina') = '- 1' and a->'teorico'->'comparados' = b->'teorico'->'comparados'
     and (select bool_and(pg_temp.g(b, k) - 'en_borrador' = pg_temp.g(a, k) - 'en_borrador') from unnest(array['X', 'V', 'Y']) k); end $f$;
select pg_temp.r('E11 un borrador que usa otro ingrediente del mismo producto lo lleva; lo sin ligar se cuenta; ninguna cuenta cambia', pg_temp.sin_rastro('pg_temp.e11()'), pg_temp.eb('barra'));
create function pg_temp.e12() returns boolean language plpgsql as $f$ begin perform pg_temp.borr('BOR', '@PRE 45 g'); return pg_temp.eb('cocina') = 'P3,P3B 0' and pg_temp.eb('barra') = '- 0'; end $f$;
select pg_temp.r('E12 un borrador que lleva una preparación publicada lleva también lo de adentro', pg_temp.sin_rastro('pg_temp.e12()'));
create function pg_temp.e13() returns boolean language plpgsql as $f$ begin perform pg_temp.borr('BOR', 'IV 1 ud, ISP 5 g', 'p322b'); return pg_temp.eb('barra') = '- 0'; end $f$;
select pg_temp.r('E13 el borrador de otro local no cuenta', pg_temp.sin_rastro('pg_temp.e13()'));

-- ── F. El detalle ──
create function pg_temp.det(p_k text, p_area text default 'barra') returns jsonb language sql as $f$ select pg_temp.cp(p_area, 'CO', p_k)->'detalle' $f$;
select pg_temp.r('F01 conteos por lugar y fecha, compras (también la que está a confirmar) y lo vendido por código', jsonb_array_length(d->'conteos') = 4 and jsonb_array_length(d->'compras') = 2 and (select count(*) = 1 from jsonb_array_elements(d->'compras') x where x->>'a_confirmar' = 'true')
  and jsonb_array_length(d->'vendido') = 3 and abs((select sum((x->>'vendido')::numeric + (x->>'cortesia')::numeric) from jsonb_array_elements(d->'vendido') x) - 5.9733) < 0.001 and d->'vendido'->0->>'publicada' = pg_temp.h()::text, d::text) from pg_temp.det('X') d;
select pg_temp.r('F02 sin ligar: cuántos códigos del rubro y cuántas unidades', d->'sin_ligar'->>'codigos' = '1' and (d->'sin_ligar'->>'uds')::numeric = 3 and jsonb_array_length(d->'sin_ligar'->'primeros') = 1) from pg_temp.det('X') d;
select pg_temp.r('F03 el detalle de un grupo trae todos sus productos; el de uno sin ficha, lo suyo', jsonb_array_length(pg_temp.det('P3', 'cocina')->'conteos') = 4 and jsonb_array_length(pg_temp.det('W')->'conteos') = 2 and pg_temp.det('W')->'vendido' = '[]'::jsonb);
select pg_temp.r('F04 ni proveedor ni persona en la respuesta', (pg_temp.cp('barra', 'CO', 'X')::text || pg_temp.ct()::text) !~* 'prov-322|proveedor|empleado|Persona Ficticia|creado_por');

create function pg_temp.f05() returns boolean language plpgsql as $f$      -- TB pasa a la ficha TC en A+4: 10 con una y 20 (+ 2 de cortesía) con la otra
declare v jsonb; begin
  perform pg_temp.pos('TB', 'TC', 1, pg_temp.a() + 4);
  select jsonb_agg(x order by (x->>'uds')::numeric) into v from jsonb_array_elements(pg_temp.det('X')->'vendido') x where x->>'codigo' = 'TB';
  return jsonb_array_length(v) = 2 and pg_temp.n(v->0, 'uds') = 10 and pg_temp.n(v->0, 'uds_cero') = 0 and v->0->>'ficha_id' = pg_temp.k('TB')::text and pg_temp.n(v->0, 'vendido') = 0.6
     and pg_temp.n(v->1, 'uds') = 20 and pg_temp.n(v->1, 'uds_cero') = 2 and v->1->>'ficha_id' = pg_temp.k('TC')::text and pg_temp.n(v->1, 'vendido') = 2.4; end $f$;
select pg_temp.r('F05 un código que cambió de ficha: las unidades de cada una, no el total dos veces', pg_temp.sin_rastro('pg_temp.f05()'));

-- ── P. Permisos ──
create function pg_temp.nada(p_k text, p_l text default 'p322a') returns boolean language sql as $f$
  select bool_and(x ? 'error' and left(x->>'error', 5) = '42501' and (select count(*) from jsonb_object_keys(x)) = 1) from unnest(array[pg_temp.cp('barra', p_k, 'X', pg_temp.a(), pg_temp.b(), p_l), pg_temp.ct(p_k, pg_temp.a(), pg_temp.b(), p_l)]) x $f$;
select pg_temp.r('P01 dueño, contador y manager de ese local ven lo mismo', pg_temp.cp('barra', 'OW') = pg_temp.cp() and pg_temp.cp('barra', 'MA') = pg_temp.cp() and pg_temp.ct('MA') = pg_temp.ct('OW') and pg_temp.cp() ? 'grupos');
select pg_temp.r('P02 ' || q || ': 42501 y nada más', pg_temp.nada(k)) from (values ('CK', 'cocina'), ('SA', 'salonero'), ('CJ', 'cajero'), ('MB', 'manager de otro local'), ('XX', 'manager con la cuenta inactiva'), (null, 'anon')) v(k, q);
select pg_temp.r('P03 el manager de A no ve B; sin local, 42501; nadie con sesión llama a la interna', pg_temp.nada('MA', 'p322b') and pg_temp.nada('MA', null) and pg_temp.nada('OW', null)
  and left(pg_temp.c('OW', format('public._inv_teorico_nucleo(''p322a'', %L::date, %L::date)', pg_temp.a(), pg_temp.b()))->>'error', 5) = '42501');
select pg_temp.r('P04 las tres son STABLE; fechas al revés, futuras o de más de 400 días: 22023', (select count(*) = 3 from pg_proc where proname in ('_inv_teorico_nucleo', 'inv_consumo_teorico', 'inv_consumo_producto') and provolatile = 's')
  and (select bool_and(left(x->>'error', 5) = '22023') from unnest(array[pg_temp.ct('CO', pg_temp.b(), pg_temp.a()), pg_temp.ct('CO', pg_temp.a(), pg_temp.h() + 1), pg_temp.ct('CO', pg_temp.h() - 500, pg_temp.h()), pg_temp.ct('CO', null, pg_temp.b()), pg_temp.cp('barra', 'CO', null, pg_temp.a(), pg_temp.h() + 5)]) x));
select pg_temp.r('P05 lo de un local no se mezcla con el otro', pg_temp.ct('OW', pg_temp.a(), pg_temp.b(), 'p322b')->'ingredientes' = '[]'::jsonb and pg_temp.ct('OW', pg_temp.a(), pg_temp.b(), 'p322b')->>'dias_con_venta' = '0');

-- ── M. Mutaciones: cada chequeo es verdadero sin mutar (M0) y falso con la función rota ──
create temp table _x322 (mut text, fn text, de text, a text, chequeo text) on commit drop;
insert into _x322 values
 ('m01 usa la versión de hoy', 'N', 'public._recetario_vigente(dr.receta_id, p_local, dr.dia)', 'public._recetario_vigente(dr.receta_id, p_local, current_date)', 'pg_temp.b03()'),
 ('m02 ignora el retiro', 'public._recetario_vigente(uuid,text,date)', 't.motivo = ''deshacer''', 'false', 'pg_temp.b04()'),
 ('m03 la corrección no ocupa el lugar de la mala', 'public._recetario_vigente(uuid,text,date)', 't.motivo = ''corrige_error''', 'false', 'pg_temp.b05()'),
 ('m04 usa el vínculo de hoy para el código', 'N', 'order by sg.ini, p.pos_codigo, (coalesce(p.vigente_desde, ''-infinity''::date) <= sg.ini) desc,', 'order by sg.ini, p.pos_codigo, p.vigente_desde desc nulls last,', 'pg_temp.b06()'),
 ('m05 el juego de productos no cambia con la fecha', 'N', 'public._inv_insumo_vinculos(p_local, jg.insumo_id, jg.dia)', 'public._inv_insumo_vinculos(p_local, jg.insumo_id, p_desde)', 'pg_temp.b08()'),
 ('m06 un código sin decisión cuenta como cubierto', 'N', 'filter (where cs.cubierto), 0) as cts_cubierto', 'filter (where cs.cubierto is not false), 0) as cts_cubierto', 'pg_temp.a12()'),
 ('m07 un total sin avisar que es parcial', 'C', '''parcial'', v_sin_dias > 0 or coalesce(v_pct, 0) < 0.95, ''tope_parcial''', '''parcial'', false, ''tope_parcial''', 'pg_temp.a12()'),
 ('m08 sin ventas se da por completo', 'C', '''parcial'', v_sin_dias > 0 or coalesce(v_pct, 0) < 0.95, ''tope_parcial''', '''parcial'', coalesce(v_pct, 1) < 0.95, ''tope_parcial''', 'pg_temp.e05()'),
 ('m09 las cortesías quedan en la diferencia', 'C', 're.gasto - te.v - te.k as dif', 're.gasto - te.v as dif', 'pg_temp.a01()'),
 ('m10 las cortesías cuentan como vendidas', 'N', 'coalesce(sum(vl.uds) filter (where vl.cts <> 0), 0) as uds', 'sum(vl.uds) as uds', 'pg_temp.a01()'),
 ('m11 entra lo vendido el día B', 'N', 'tk.fecha_registra <  (p_hasta::timestamp', 'tk.fecha_registra <  ((p_hasta + 1)::timestamp', 'pg_temp.ix() = 4390 and (pg_temp.ct()->>''dias_con_venta'') = ''7'''),
 ('m12 el día es UTC', 'N', 'tk.fecha_registra <  (p_hasta::timestamp at time zone ''America/Costa_Rica'')', 'tk.fecha_registra <  (p_hasta::timestamp at time zone ''UTC'')', 'pg_temp.b18()'),
 ('m13 cuenta facturas abiertas', 'N', 'and tk.estado = ''C''', '', 'pg_temp.ix() = 4390'),
 ('m14 el combo suma dos veces', 'N', 'e.tandas * s.tandas, e.nivel + 1', 'e.tandas * s.tandas * 2, e.nivel + 1', 'pg_temp.b09()'),
 ('m15 no baja por las fichas de adentro', 'N', 'where e.corte is null and s.tandas is not null)', 'where false)', 'pg_temp.b09()'),
 ('m16 ignora las porciones del vínculo', 'N', 'sum(cs.uds * cs.porciones / f.porciones) as uds,', 'sum(cs.uds / f.porciones) as uds,', 'pg_temp.b13()'),
 ('m17 ignora cuántas porciones rinde', 'N', 'then w.rinde_cantidad when w.rinde_unidad is null', 'then 1 when w.rinde_unidad is null', 'pg_temp.a05()'),
 ('m18 una incompleta cuenta como cubierta', 'N', 'lk.destino = ''receta'' and mal.raiz is null', 'lk.destino = ''receta''', 'pg_temp.b10()'),
 ('m19 la duda del jefe no baja la cobertura', 'N', 'and vn.receta_id = d.receta_id where d.cierre is null', 'and vn.receta_id = d.receta_id where false', 'pg_temp.b16()'),
 ('m20 sin «se aprovecha»', 'public._inv_vinculo_factor(text,text,numeric,numeric,numeric,text,text,numeric)', 'p_contenido * p_rendimiento', 'p_contenido', 'pg_temp.a04()'),
 ('m21 sin conversión como 1', 'public._inv_vinculo_factor(text,text,numeric,numeric,numeric,text,text,numeric)', 'p_contenido * p_conversion * p_rendimiento', 'p_contenido * p_rendimiento', 'pg_temp.a05()'),
 ('m22 sin el dato para convertir, un cero', 'C', 'sum(uj.v) as v, sum(uj.k) as k, bool_or(uj.v is null) as parte', 'coalesce(sum(uj.v), 0) as v, coalesce(sum(uj.k), 0) as k, bool_or(uj.v is null) as parte', 'pg_temp.b15()'),
 ('m23 un negativo da diferencia', 'C', 'fr.se_gasto is not null and fr.se_gasto >= 0', 'fr.se_gasto is not null', 'pg_temp.a08()'),
 ('m24 el costo a mano de después se usa', 'public._inv_costos_a_fecha(text,date,uuid[])', '(p.costo_manual_en at time zone ''America/Costa_Rica'')::date <= p_fecha', 'true', 'pg_temp.a09()'),
 ('m25 el total suma lo que ninguna ficha lleva', 'C', 'sum(cmp.gasto * cmp.costo), 2), ''vendido_crc''', 'sum(cmp.gasto * cmp.costo) + (select rp.crc from rp where rp.clase = ''sin_ficha''), 2), ''vendido_crc''', 'pg_temp.a11()'),
 ('m26 margen sin contar las lecturas', 'C', 'greatest(re.lectura, 0.03 * (te.v + te.k)) as margen', '0.03 * (te.v + te.k) as margen', 'pg_temp.a01()'),
 ('m27 el plato sacado de uso sigue contando', 'N', 'when b.subreceta_id is not null then ''plato_de_baja''', 'when false then null', 'pg_temp.b17()'),
 ('m28 sacado de uso: también antes de esa fecha', 'N', 'public._recetario_plato_de_baja(q.subreceta_id, p_local, sg.ini)', 'public._recetario_plato_de_baja(q.subreceta_id, p_local, p_hasta)', 'pg_temp.b17()'),
 -- hay más de un candado (rol y local · cuenta y local · en la de productos, además, el de inv_consumo_real): se sacan juntos
 ('m29 un manager de otro local entra', 'T', '#candados', '', 'pg_temp.nada(''MB'')'),
 ('m30 la cuenta inactiva entra', 'T', '#candados', '', 'pg_temp.nada(''XX'')'),
 ('m33 cocina entra', 'T', '#candados', '', 'pg_temp.nada(''CK'')'),
 ('m34 un salonero entra', 'T', '#candados', '', 'pg_temp.nada(''SA'')'),
 ('m31 «esperado» usa lo contado', 'C', 'round(fr.habia + fr.entro - gr.debio, 4)', 'round(fr.habia + fr.entro - fr.se_gasto, 4)', 'pg_temp.e03()'),
 ('m32 compartido adentro del total del área', 'C', 'from cmp where not cmp.compartido)', 'from cmp)', 'pg_temp.e07()'),
 ('m35 una porción de algo que rinde en «ud» descuenta 1/8', 'N', '(l.es_plato or l.unidad = ''porcion'')', '(l.es_plato)', 'pg_temp.b19()'),
 ('m36 con días sin ventas el total sale firme', 'C', '''parcial'', v_sin_dias > 0 or coalesce(v_pct, 0) < 0.95, ''tope_parcial''', '''parcial'', coalesce(v_pct, 0) < 0.95, ''tope_parcial''', 'pg_temp.e08()'),
 ('m37 con días sin ventas cada producto sale firme', 'C', 'select gt.*, v_sin_dias > 0 or', 'select gt.*,', 'pg_temp.e09()'),
 ('m38 las unidades del código, con cada ficha', 'N', '''uds'', x.uds, ''uds_cero''', '''uds'', (select sum(z.uds) from cs z where z.codigo = x.codigo), ''uds_cero''', 'pg_temp.f05()'),
 ('m39 lo que no se puede comparar no aparece en el reparto', 'C', 'when cmp.g is not null then ''comparado'' else ''sin_comparar'' end', 'when cmp.g is not null then ''comparado'' end', 'pg_temp.a15()'),
 ('m40 de más y de menos se tapan', 'C', 'filter (where cmp.dif > 0)', '', 'pg_temp.a11()'),
 ('m41 la otra área no importa', 'C', '(re.compartido or ot.g is not null)', 're.compartido', 'pg_temp.e10()'),
 ('m42 una ficha publicada pasa por borrador', 'C', 'where b.estado = ''borrador''', 'where b.estado in (''borrador'', ''publicada'')', 'pg_temp.e11()'),
 ('m43 no mira lo que lleva adentro', 'C', 'on l.version_id = bv.ver where l.subreceta_id is not null', 'on l.version_id = bv.ver where false', 'pg_temp.e12()'),
 ('m44 cuenta el borrador de otro local', 'C', '(b.location_id is null or b.location_id = p_local)', 'true', 'pg_temp.e13()'),
 ('m45 lo que no se compra cuenta como sin ligar', 'C', 'where bi.destino is null', 'where bi.producto_id is null', 'pg_temp.e11()');
create function pg_temp.fn(p text) returns regprocedure language sql as $f$ select (case p when 'N' then 'public._inv_teorico_nucleo(text,date,date)' when 'T' then 'public.inv_consumo_teorico(text,date,date)' when 'C' then 'public.inv_consumo_producto(text,text,date,date,uuid)' else p end)::regprocedure $f$;
-- el chequeo escribe a veces: va siempre en una subtransacción que se deshace
create function pg_temp.mutar(p_mut text, p_fn text, p_de text, p_a text, p_ch text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    if p_fn is not null then
      v_def := pg_get_functiondef(pg_temp.fn(p_fn));
      if p_de = '#candados' then
        v_def := replace(replace(v_def, 'if not coalesce(public._fe_puede_local(p_local), false) then', 'if false then'), 'perform public._inv_vinculos_rol(p_local);', ''); p_de := '$function$'; p_a := p_de;
      elsif (length(v_def) - length(replace(v_def, p_de, ''))) / length(p_de) <> 1 then raise exception 'ancla %', (length(v_def) - length(replace(v_def, p_de, ''))) / length(p_de); end if;
      execute replace(v_def, p_de, p_a);
    end if;
    execute 'select (' || p_ch || ')' into v_ok;
    raise exception '%', case when coalesce(v_ok, false) then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    if p_fn is null then perform pg_temp.r('M0 sin mutar se cumple: ' || p_ch, sqlerrm = 'MUT:se_cumple', sqlerrm);
    else insert into _m322 values (p_mut || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 90) || ')' end, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end); end if;
  end;
end $f$;
select pg_temp.mutar(null, null, null, null, c) from (select distinct chequeo as c from _x322) z;
select pg_temp.mutar(mut, fn, de, a, chequeo) from _x322;

-- ── P2: 3 meses. Primero el triple de prod (informa, y el núcleo solo tiene que quedar lejos del plan malo de 7 s); después, con las
-- facturas de prod, la meta de la spec: menos de 3 s. El triple: 300 fichas (60 con dos versiones y fecha), 700 códigos, 450 productos contados, 9 000 facturas con
-- 54 000 líneas, 16 000 compras, y 30 días distintos en que cambió algo ──
insert into public.locations (id, name) values ('p322p', 'Local Ficticio P2') on conflict do nothing;
create temp table _q322 (t text, n int, id uuid default gen_random_uuid(), primary key (t, n)) on commit drop;
insert into _q322 (t, n) select 'p', i from generate_series(1, 450) i union all select 'i', i from generate_series(1, 400) i union all select 'r', i from generate_series(1, 300) i union all select 's', i from generate_series(1, 90) i
  union all select 'l', i from generate_series(1, 40) i union all select 'v', i from generate_series(1, 450) i;
create function pg_temp.q(p_t text, p_n int) returns uuid language sql stable as $f$ select id from _q322 where t = p_t and n = p_n $f$;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
select id, 'p322p', 'Producto P2 ' || n, 'botella', case when n <= 180 then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner', 'ml', 750, 'manual' from _q322 where t = 'p';
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select id, 'p322p', case when n <= 12 then 'barra' else 'cocina' end, 'Lugar P2 ' || n, n, pg_temp.k('OW'), now() - interval '200 days' from _q322 where t = 'l';
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en)
select 'p322p', pg_temp.q('l', x.l), q.id, 1, true, pg_temp.k('OW'), now() - interval '200 days' from _q322 q cross join lateral (select case when q.n <= 180 then 1 + q.n % 12 else 13 + q.n % 28 end as l union select case when q.n <= 180 then 1 + (q.n + 5) % 12 else 13 + (q.n + 9) % 28 end where q.n % 3 = 0) x where q.t = 'p';
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
select gen_random_uuid(), 'p322p', lg.area, lg.id, pg_temp.h() - 91 + 7 * s, pg_temp.k('E1'), pg_temp.k('OW'), 'completo', 'vigente', now(), now(), pg_temp.k('MA'), now() from public.inv_lugares lg, generate_series(0, 13) s where lg.location_id = 'p322p';
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select e.id, pl.producto_id, case when e.fecha_conteo < pg_temp.h() - 45 then 60 else 10 end from public.inv_conteo_envios e join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id where e.location_id = 'p322p';
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
select 'p322p', 'compra', pg_temp.q('p', 1 + i % 450), 1 + i % 5, 100 + i % 900, 'CRC', 1, pg_temp.h() - (i % 180), 'prov-322', 'foto', 'p322p-' || i, 'p322p-' || i, 1, 1 + i % 5, 'vigente' from generate_series(1, 16000) i;
insert into public.inv_receta_insumos (id, nombre, unidad_base) select id, 'Ingrediente P2 ' || n || ' 322', 'ml' from _q322 where t = 'i';
insert into public.inv_recetas (id, nombre, area, tipo) select id, 'Ficha P2 ' || t || n || ' 322', case when n % 5 < 2 then 'barra' else 'cocina' end, case t when 's' then 'preparacion' else 'plato' end from _q322 where t in ('r', 's');
create temp table _w322 on commit drop as      -- versiones: preparaciones, platos, y la segunda de 60 platos, en 30 días distintos
  select gen_random_uuid() as id, q.id as receta, q.t, q.n, 1 as num, now() - interval '150 days' as desde from _q322 q where q.t in ('r', 's')
  union all select gen_random_uuid(), q.id, q.t, q.n, 2, pg_temp.ts(pg_temp.h() - 88 + 3 * (q.n % 30), '00:00') from _q322 q where q.t = 'r' and q.n <= 60;
set local session_replication_role = replica;      -- publicar 450 de a una pide turno 450 veces: no es lo que se mide
insert into public.inv_receta_versiones (id, receta_id, creado_por, rinde_cantidad, rinde_unidad, estado, numero, vigente_desde, huella, publicado_por, publicado_en)
select id, receta, pg_temp.k('OW'), case t when 's' then 1000 else 1 end, case t when 's' then 'ml' else 'porcion' end, 'publicada', num, desde, id::text, pg_temp.k('OW'), desde from _w322;
insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad)
select w.id, l, case when w.t = 's' or l > 2 then pg_temp.q('i', 1 + (w.n * 7 + l * 31) % 400) end, case when w.t = 'r' and l <= 2 then pg_temp.q('s', 1 + (w.n + l * 13) % 90) end, 10 + l, 'ml' from _w322 w, generate_series(1, 7) l;
insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por, filas) select pg_temp.q('v', 1), 'p322p', 'venta', pg_temp.k('OW'), '[]';
insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) select 'p322p', 'Q' || i, 'VENTA P2 ' || i, case when i % 5 < 2 then 5 else 2 end, pg_temp.h() - 90, pg_temp.h() from generate_series(1, 700) i;
insert into public.pos_familias (local, familia, nombre, categoria) values ('p322p', 5, 'BEBIDAS', 'bebida'), ('p322p', 2, 'COMIDAS', 'comida');
insert into public.inv_receta_pos (location_id, pos_codigo, destino, receta_id, lote_id, creado_por) select 'p322p', 'Q' || i, 'receta', pg_temp.q('r', 1 + i % 300), pg_temp.q('v', 1), pg_temp.k('OW') from generate_series(1, 600) i;
insert into public.inv_insumo_producto (location_id, insumo_id, destino, producto_id, insumo_base, producto_base, lote_id, creado_por)
select 'p322p', q.id, 'producto', pg_temp.q('p', x.p), 'ml', 'ml', pg_temp.q('v', 1), pg_temp.k('OW') from _q322 q cross join lateral (select q.n as p union select q.n + 1 where q.n % 20 = 0) x where q.t = 'i';
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
select gen_random_uuid(), 'p322p', 'Q322-' || i, now() - interval '1 day' * (1 + i % 91), 'C', 'salon', 'sistema', false, 'ok' from generate_series(1, 9000) i;
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia)
select t.id, 'Q' || (1 + abs(hashtext(t.numero_factura || l)) % 700), 'VENTA', 1 + l % 2, case when l = 6 and right(t.numero_factura, 1) = '3' then 0 else 5000 end, null from public.pos_ndf_tickets t, generate_series(1, 6) l where t.local = 'p322p';
set local session_replication_role = origin;
analyze public.inv_conteo_envios; analyze public.inv_conteo_lineas; analyze public.inv_movimientos; analyze public.pos_ndf_tickets; analyze public.pos_ndf_ticket_lines; analyze public.inv_receta_versiones; analyze public.inv_receta_lineas;
do $p2$
declare t0 timestamptz; v jsonb; m numeric[]; x record; g int; tr text; vuelta int; txt text := '';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  for vuelta in 1 .. 2 loop
    m := '{}';
    if vuelta = 2 then      -- un tercio de las facturas: 3 000 con 18 000 líneas, lo de prod en 3 meses. Lo demás queda igual o más grande que prod
      delete from public.pos_ndf_ticket_lines l using public.pos_ndf_tickets t where t.id = l.ticket_id and t.local = 'p322p' and right(t.numero_factura, 1) not in ('1', '2', '3') and t.numero_factura !~ '[45]4$';
      delete from public.pos_ndf_tickets t where t.local = 'p322p' and not exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id);
    end if;
    for x in select * from (values (1, 'barra', 91, null), (2, 'barra', 91, 5), (3, 'cocina', 91, null), (4, 'cocina', 7, null)) q(o, ar, d, p) order by o loop
      t0 := clock_timestamp(); v := public.inv_consumo_producto('p322p', x.ar, pg_temp.h() - x.d, pg_temp.h(), pg_temp.q('p', x.p));
      m := m || round(extract(epoch from clock_timestamp() - t0) * 1000);
      if x.o = 3 then g := jsonb_array_length(v->'grupos'); end if;
    end loop;
    t0 := clock_timestamp(); v := public.inv_consumo_teorico('p322p', pg_temp.h() - 91, pg_temp.h()); m := m || round(extract(epoch from clock_timestamp() - t0) * 1000); tr := v->>'tramos';
    if vuelta = 1 then perform pg_temp.r('P2a el triple: el núcleo solo, menos de 3 000 ms, con muchos grupos y 30 tramos', m[5] < 3000 and g > 100 and tr::int >= 30, m::text);
    else perform pg_temp.r('P2b 3 meses de facturas de prod: cada llamada, menos de 3 000 ms', (select max(z) from unnest(m) z) < 3000 and (select count(*) between 2700 and 3300 from public.pos_ndf_tickets where local = 'p322p'), m::text); end if;
    txt := txt || format('%s (%s facturas): Barra %s ms · con detalle %s · Cocina %s · Cocina 1 semana %s · teórico solo %s · ', case vuelta when 1 then 'triple' else 'prod' end,
                         (select count(*) from public.pos_ndf_tickets where local = 'p322p'), m[1], m[2], m[3], m[4], m[5]);
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('t322.p2', txt || tr || ' tramos, ' || g || ' grupos en Cocina', true);
end $p2$;

-- ── vuelta atrás ──
-- @@322R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: no queda nada de la 322 y lo demás sigue', not exists (select 1 from pg_proc where proname in ('_inv_teorico_nucleo', 'inv_consumo_teorico', 'inv_consumo_producto'))
  and to_regprocedure('public.inv_consumo_real(text,text,date,date)') is not null and to_regprocedure('public.inv_receta_costos(text,date,uuid)') is not null);

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_n int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), ' | ') filter (where not ok) into v_ok, v_esp, v_mal from _r322;
  select string_agg(mut || case when cae is null then ' ERROR' else ' NO muerde' end, ', ') filter (where cae is not true), count(*) filter (where cae is not true), count(*) into v_mut, v_mut_mal, v_n from _m322;
  if v_ok < v_esp or v_mut_mal > 0 or v_n <> 45 or v_esp < 80 then
    raise exception '322-FALLAN: pasaron % de % · fallan: % · mutaciones (%): % · P2: %', v_ok, v_esp, v_mal, v_n, v_mut, current_setting('t322.p2', true);
  end if;
  raise exception '322-OK: pasaron % de % · % mutaciones, todas muerden · P2: % · rollback ok', v_ok, v_esp, v_n, current_setting('t322.p2', true);
end
$fin$;
