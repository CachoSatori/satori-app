-- 316_pruebas · Anotar merma. UNA transacción descartada, sobre una base con la 307 (con o sin la 314): aplica la 316, corre los casos y las
-- mutaciones, aplica el rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/316_pruebas.py.
-- Resultado: «316-OK …» o «316-FALLAN …». Todo ficticio. `_inv_conteo_fecha` se reemplaza (solo acá) por «ese mismo día».
begin;
create temp table _antes316 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- los permisos por defecto de Supabase, que una base local no trae: sin ellos, olvidarse un revoke no se nota
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
-- @@316@@
create temp table _r316 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r316 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
-- bool_and saltea los null; acá un null es «no se cumple»
create function pg_temp.y_no_null(a boolean, b boolean) returns boolean language sql immutable as $f$ select a and coalesce(b, false) $f$;
create aggregate pg_temp.todas(boolean) (sfunc = pg_temp.y_no_null, stype = boolean, initcond = 'true');
create function pg_temp.k(p text) returns uuid language sql immutable as $f$ select md5('p316|' || p)::uuid $f$;
create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable set search_path = public, pg_temp as $x$ select p_dia $x$;
create function pg_temp.hoy() returns date language sql stable as $f$ select public._inv_hoy_cr() $f$;
create function pg_temp.hora(p_dias int, p_h text) returns timestamptz language sql stable as $f$ select (pg_temp.hoy() - p_dias + p_h::time) at time zone 'America/Costa_Rica' $f$;
insert into auth.users (id, raw_user_meta_data) select pg_temp.k(x), json_build_object('full_name', 'Ficticio 316 ' || x)::jsonb from unnest(array['OW', 'CO', 'MA', 'MB', 'SA', 'IN']) x;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
insert into public.locations (id, name) values ('p316z', 'Local Ficticio 316 Z');
delete from public.profile_locations where profile_id in (select pg_temp.k(x) from unnest(array['MA', 'MB', 'SA']) x);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MB'), 'p316z', true);

-- ── Ayudas (las de la 314) ──
-- ── Ayudas: un local ficticio con Cocina (A y B) y Barra (C), una tablet de las dos áreas y un jefe por área ──
create function pg_temp.cred(p text) returns text language sql as $f$ select rpad('cred-' || p, 40, 'x') $f$;
create function pg_temp.arma(p text) returns void language plpgsql as $f$ begin
  insert into public.locations (id, name) values (p, 'Local Ficticio ' || p);
  insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), p, false), (pg_temp.k('SA'), p, false);
  insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k(p || 'JE'), 'Jefa Ficticia', 'cocina', true, p),
    (pg_temp.k(p || 'JB'), 'Jefe Barra', 'barman', true, p), (pg_temp.k(p || 'NO'), 'Nadie Ficticio', 'cocina', true, p);
  insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (pg_temp.k(p || 'JE'), p, 'cocina', pg_temp.k('OW')), (pg_temp.k(p || 'JB'), p, 'barra', pg_temp.k('OW'));
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) select p, a, pg_temp.hoy() - 90, true, pg_temp.k('OW'), pg_temp.hoy() - 90 from unnest(array['cocina', 'barra']) a;
  insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values
    (pg_temp.k(p || 'D'), p, 'Tablet ficticia', array['cocina', 'barra'], encode(sha256(convert_to(pg_temp.cred(p), 'UTF8')), 'hex'), pg_temp.k('OW')),
    (pg_temp.k(p || 'D2'), p, 'Tablet de barra', array['barra'], encode(sha256(convert_to(pg_temp.cred(p || '-2'), 'UTF8')), 'hex'), pg_temp.k('OW'));
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select pg_temp.k(p || l), p, case l when 'C' then 'barra' else 'cocina' end, 'Lugar ' || l, ascii(l), pg_temp.k('OW'), pg_temp.hora(90, '07:00')
    from unnest(array['A', 'B', 'C']) l;
end $f$;
-- un producto en sus lugares; con costo a mano para el orden
create function pg_temp.prod(p text, q text, p_unidad text, p_lug text, p_costo numeric default 10) returns void language plpgsql as $f$ begin
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen, costo_manual, costo_manual_por, costo_manual_en)
    values (pg_temp.k(p || q), p, 'Prod ' || q, p_unidad, case when p_lug like '%C%' and p_lug ~ '[AB]' then 'general' when p_lug = 'C' then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner',
      case when p_unidad = 'g' then 'g' end, case when p_unidad = 'g' then 1 end, case when p_unidad = 'g' then 'medida' end, p_costo, pg_temp.k('OW'), now());
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select p, pg_temp.k(p || l), pg_temp.k(p || q), 1, true, pg_temp.k('OW'), pg_temp.hora(90, '08:00') from regexp_split_to_table(p_lug, '') l;
end $f$;
-- un conteo de otro día, puesto directo en la base
create function pg_temp.antes(p text, p_dias int, p_lugar text, p_lin jsonb, p_origen text default 'app', p_h text default '09:00') returns void language plpgsql as $f$
declare e uuid := pg_temp.k(concat(p, p_dias, p_lugar, p_origen)); begin
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, estado, origen, origen_id, enviado_en, recibido_en, aprobado_por, aprobado_en)
    select e, p, lg.area, lg.id, pg_temp.hoy() - p_dias, case when p_origen = 'app' then pg_temp.k(p || 'NO') end, case when p_origen = 'app' then pg_temp.k(p || 'D') end, 'completo', case p_origen when 'app' then 'vigente' else 'reemplazado' end,
           p_origen, case when p_origen <> 'app' then e::text end, pg_temp.hora(p_dias, p_h), pg_temp.hora(p_dias, p_h), case when p_origen = 'app' then pg_temp.k('OW') end, case when p_origen = 'app' then now() end
      from public.inv_lugares lg where lg.id = pg_temp.k(p || p_lugar);
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select e, pg_temp.k(p || key), value::text::numeric from jsonb_each(p_lin);
end $f$;
-- una compra: «recibido» (hora cierta), «foto» (tope) o «sin_confirmar» (emisión)
create function pg_temp.compra(p text, q text, p_cant numeric, p_llego timestamptz, p_como text, p_costo numeric default 10, p_estado text default 'vigente', p_de text default null) returns void language plpgsql as $f$
declare n int := (select count(*) + 1 from public.fe_comprobantes where location_id = p); c uuid := pg_temp.k(concat(p, 'fe', n)); v_em timestamptz := case p_como when 'foto' then p_llego - interval '1 day' else p_llego end; begin
  insert into public.fe_comprobantes (id, location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente)
    values (c, p, left(replace(c::text, '-', '') || repeat('0', 50), 50), 'factura', '4.4', lpad(n::text, 20, '0'), v_em, 'FICTICIO', 'Proveedor Ficticio', 'CRC', 1, 900000 + abs(hashtext(c::text)) % 90000000, 'x', encode(sha256(convert_to(c::text, 'UTF8')), 'hex'), 'ok', 'correo');
  if p_como = 'foto' then insert into public.documents (image_path, sha256, tipo, raw_json, estado, created_at)
    select 'x', c::text, 'factura', jsonb_build_object('total', total_comprobante::text), 'pendiente', p_llego from public.fe_comprobantes where id = c; end if;
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en, proveedor, proveedor_nombre, origen, origen_linea, idem_key, fe_comprobante_id, factor_usado, cantidad_original, estado)
    values (coalesce(p_de, p), 'compra', pg_temp.k(p || q), p_cant, p_costo, 'CRC', 1, (v_em at time zone 'America/Costa_Rica')::date, case p_como when 'recibido' then p_llego end, 'FICTICIO', 'Proveedor Ficticio', 'fe', c::text, c::text, c, 1, p_cant, p_estado);
end $f$;
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; begin
  if p_uid is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true); return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- lo que la base ACEPTA devuelve «paso», nunca null: un null se perdía en `and` y en bool_and (las otras baterías siguen con la de antes)
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'paso') $f$;
-- contar HOY desde la tablet, por la función de siempre
create function pg_temp.env(p text, p_id text, p_lugar text, p_lin jsonb, p_no text[] default null, p_tipo text default 'parcial', p_conf boolean default true) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.cred(p), jsonb_build_object('id', pg_temp.k(p || p_id), 'empleado_id', pg_temp.k(p || 'NO'), 'lugar_id', pg_temp.k(p || p_lugar), 'tipo', p_tipo,
    'enviado_en', now(), 'reloj_aparato', now(), 'lineas', (select coalesce(jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(p || key), 'cantidad', value, 'fuera_confirmado', p_conf)), '[]') from jsonb_each(p_lin)),
    'no_esta', (select coalesce(jsonb_agg(pg_temp.k(p || x)), '[]') from unnest(p_no) x)))) $f$;
create function pg_temp.claves(p jsonb) returns text language sql as $f$ select string_agg(distinct key, ' ' order by key) from jsonb_array_elements(p) x, jsonb_object_keys(x) key $f$;
-- ── Ayudas de la merma ──
create function pg_temp.anotar(p text, p_id text, q text, p_cant numeric, p_mas jsonb default '{}', p_area text default 'cocina', p_cred text default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_merma_anotar(%L, %L, %L::jsonb)', coalesce(p_cred, pg_temp.cred(p)), p_area,
    jsonb_build_object('id', pg_temp.k(p || p_id), 'empleado_id', pg_temp.k(p || 'NO'), 'producto_id', pg_temp.k(p || q), 'cantidad', p_cant,
      'unidad', (select unidad from public.inv_productos where id = pg_temp.k(p || q)), 'motivo', 'se_vencio', 'anotada_en', now() - interval '1 minute', 'reloj_aparato', now()) || p_mas)) $f$;
create function pg_temp.anular(p text, p_id text, p_quien text default 'NO', p_motivo text default 'cantidad', p_area text default 'cocina', p_cred text default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_merma_anular(%L, %L, %L, %L, %L)', coalesce(p_cred, pg_temp.cred(p)), p_area, pg_temp.k(p || p_quien), pg_temp.k(p || p_id), p_motivo)) $f$;
create function pg_temp.lista(p text, p_area text default 'cocina', p_cred text default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_merma_hoy(%L, %L)', coalesce(p_cred, pg_temp.cred(p)), p_area)) $f$;
create function pg_temp.ger(p_quien text, p text, p_area text default 'cocina', p_desde int default 7, p_hasta int default 0) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_mermas(%L, %L, %L, %L)', p, p_area, pg_temp.hoy() - p_desde, pg_temp.hoy() - p_hasta)) $f$;
create function pg_temp.m(p text, p_id text) returns public.inv_mermas language sql as $f$ select x from public.inv_mermas x where id = pg_temp.k(p || p_id) $f$;
create function pg_temp.cuantas(p text) returns bigint language sql as $f$ select count(*) from public.inv_mermas where location_id = p $f$;
-- la anotó hace p_dias, al mediodía, y recién ahora hay señal
create function pg_temp.hace(p_dias int) returns jsonb language sql as $f$ select jsonb_build_object('anotada_en', case when p_dias = 0 then now() else pg_temp.hora(p_dias, '12:00') end, 'reloj_aparato', now()) $f$;
-- todo lo que una merma no puede mover: las tablas de inventario y de caja, enteras, y lo que devuelven stock y consumo en las dos áreas
create function pg_temp.mundo(p text) returns text language plpgsql as $f$ declare t text; h text; v text := ''; begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and (c.relname ~ '^inv' or c.relname in ('cash_movements', 'cash_sessions', 'documents', 'fe_comprobantes', 'employees')) and c.relname not in ('inv_mermas', 'inv_dispositivos') order by 1 loop
    execute format('select md5(coalesce(string_agg(x::text, %L order by x::text), %L)) from public.%I x', '|', '', t) into h; v := v || t || h;
  end loop;
  return md5(v || (select string_agg(pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(%L, %L)', p, a))::text || pg_temp.como(pg_temp.k('OW'), format('public.inv_consumo_real(%L, %L)', p, a))::text, '' order by a) from unnest(array['barra', 'cocina']) a)); end $f$;
create function pg_temp.probar(p_sql text) returns text language plpgsql as $f$ begin execute p_sql; raise exception 'PASO'; exception when others then return case when sqlerrm = 'PASO' then 'paso' else sqlstate end; end $f$;

-- ── Un local con stock y consumo de verdad: dos conteos aprobados y compras (el ejemplo de la spec §4: 48 + 24 − 30 = 42) ──
select pg_temp.arma('s1'), pg_temp.arma('s2');
select pg_temp.prod('s1', q, u, l) from (values ('cerv', 'botella', 'C'), ('pesc', 'g', 'A'), ('agua', 'ud', 'AB'), ('arroz', 'ud', 'B'), ('baja', 'ud', 'A'), ('dos', 'ud', 'AC'), ('sinc', 'ud', 'A')) v(q, u, l);
select pg_temp.prod('s2', 'pesc', 'g', 'A');
update public.inv_productos set unidad_base = 'g', contenido_base = 5000, contenido_origen = 'manual' where id = pg_temp.k('s1arroz');
update public.inv_productos set activo = false where id = pg_temp.k('s1baja');
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
  values (pg_temp.k('s1suelto'), 's1', 'Prod suelto', 'ud', 'cocina', 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner');
select pg_temp.antes('s1', 7, 'C', '{"cerv": 48, "dos": 4}'), pg_temp.antes('s1', 7, 'A', '{"pesc": 3000, "agua": 10, "dos": 6, "sinc": 9}'), pg_temp.antes('s1', 7, 'B', '{"agua": 5, "arroz": 8}');
select pg_temp.compra('s1', 'cerv', 24, pg_temp.hora(4, '09:00'), 'recibido', 700), pg_temp.compra('s1', 'pesc', 1000, pg_temp.hora(3, '09:00'), 'recibido', 9);
select pg_temp.antes('s1', 1, 'C', '{"cerv": 30, "dos": 3}'), pg_temp.antes('s1', 1, 'A', '{"pesc": 1500, "agua": 6, "dos": 2, "sinc": 7}'), pg_temp.antes('s1', 1, 'B', '{"agua": 1, "arroz": 5}');
select pg_temp.r('N00 el local de prueba tiene stock y «se gastó» de verdad (42)', pg_temp.como(pg_temp.k('OW'), $$public.inv_consumo_real('s1', 'barra')$$)::text ~ '\m42\M' and pg_temp.como(pg_temp.k('OW'), $$public.inv_stock('s1', 'barra')$$)::text ~ '"stock": 30\M',
  left(pg_temp.como(pg_temp.k('OW'), $$public.inv_consumo_real('s1', 'barra')$$)::text, 400) || left(pg_temp.como(pg_temp.k('OW'), $$public.inv_stock('s1', 'barra')$$)::text, 300));

-- ── A · anotar ──
select pg_temp.r('A01 anota y responde solo lo suyo', pg_temp.anotar('s1', 'm1', 'pesc', 800) - 'momento' = jsonb_build_object('ok', true, 'repetida', false, 'id', pg_temp.k('s1m1'), 'cantidad', 800));
select pg_temp.r('A02 queda qué, cuánto, por qué, quién, desde dónde y cuándo', (select (location_id, area, producto_id, cantidad, unidad, motivo, empleado_id, dispositivo_id) = ('s1', 'cocina', pg_temp.k('s1pesc'), 800::numeric, 'g', 'se_vencio', pg_temp.k('s1NO'), pg_temp.k('s1D'))
  and tecleado is null and nota is null and anulada_en is null and momento = now() - interval '1 minute' from pg_temp.m('s1', 'm1')));
select pg_temp.r('A03 el mismo id otra vez: «repetida», una fila', pg_temp.anotar('s1', 'm1', 'pesc', 800) @> '{"ok": true, "repetida": true}' and pg_temp.cuantas('s1') = 1);
select pg_temp.r('A04 el mismo id con otro contenido: rechazo, y la fila queda igual', (select pg_temp.todas(pg_temp.err(pg_temp.anotar('s1', 'm1', q, c, x)) = '23505') from (values
    ('pesc', 900, '{}'::jsonb), ('agua', 800, '{"unidad": "g"}'), ('pesc', 800, '{"motivo": "se_cayo"}'), ('pesc', 800, '{"motivo": "otro", "nota": "x"}'), ('pesc', 800, jsonb_build_object('empleado_id', pg_temp.k('s1JE'))), ('pesc', 800, '{"en_kilos": true}'),
    ('pesc', 800, '{"unidad": "ud"}'), ('pesc', 800, jsonb_build_object('anotada_en', now() - interval '9 minutes'))) v(q, c, x)) and (pg_temp.m('s1', 'm1')).cantidad = 800 and pg_temp.cuantas('s1') = 1);
select pg_temp.r('A05 el mismo id desde otra área: rechazo', pg_temp.err(pg_temp.anotar('s1', 'm1', 'pesc', 800, '{}', 'barra')) = '23505');
select pg_temp.r('A06 el mismo id desde otro local: rechazo, sin decir de quién es', pg_temp.anotar('s2', 'x', 'pesc', 800, jsonb_build_object('id', pg_temp.k('s1m1')))->>'error' = '23505:ese id ya se usó para otra merma'
  and pg_temp.err(pg_temp.anotar('s2', 'x', 'pesc', 800, jsonb_build_object('id', pg_temp.k('s1m1'), 'producto_id', pg_temp.k('s1pesc'), 'empleado_id', pg_temp.k('s1NO')))) = '23505');   -- todo igual menos el local
select pg_temp.r('A07 en kilos, un producto en gramos', pg_temp.anotar('s1', 'm2', 'pesc', 1.2, '{"en_kilos": true}')->>'cantidad' = '1200' and (select (tecleado, tecleado_unidad) = (1.2, 'kg') from pg_temp.m('s1', 'm2')) and pg_temp.anotar('s1', 'm2', 'pesc', 1.2, '{"en_kilos": true}') @> '{"repetida": true}');
select pg_temp.r('A08 en kilos, por unidad con contenido: 1 kg de un paquete de 5 kg = 0,2', pg_temp.anotar('s1', 'm3', 'arroz', 1, '{"en_kilos": true}')->>'cantidad' = '0.2' and (pg_temp.m('s1', 'm3')).unidad = 'ud');
select pg_temp.r('A09 en kilos sin el contenido cargado: no se inventa', pg_temp.anotar('s1', 'z', 'agua', 1, '{"en_kilos": true}')->>'error' ~ '^22023:.*cuánto pesa');
select pg_temp.r('A10 cantidad 0, negativa, NaN, infinita, enorme, vacía o texto', (select pg_temp.todas(pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, jsonb_build_object('cantidad', c))) = '22023') from unnest(array['0', '-1', 'NaN', 'Infinity', '1000000', null, 'hola']) c));
select pg_temp.r('A11 un producto de la otra área, sin lugar, de baja o de otro local', (select pg_temp.todas(pg_temp.err(pg_temp.anotar('s1', 'z', q, 1)) = '22023') from unnest(array['cerv', 'suelto', 'baja']) q)
  and pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, jsonb_build_object('producto_id', pg_temp.k('s2pesc')))) = '22023');
select pg_temp.r('A12 el que se cuenta en las dos áreas se anota desde cualquiera', pg_temp.anotar('s1', 'm4', 'dos', 1) ? 'ok' and pg_temp.anotar('s1', 'm5', 'dos', 2, '{}', 'barra') ? 'ok');
select pg_temp.r('A13 «Otro» sin nota, nota larga, motivo de un plato o inventado', (select pg_temp.todas(pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, x)) = '22023') from (values ('{"motivo": "otro"}'::jsonb), ('{"motivo": "otro", "nota": "  "}'),
  (jsonb_build_object('motivo', 'otro', 'nota', repeat('x', 81))), ('{"motivo": "salio_mal"}'), ('{"motivo": "sobro"}'), ('{"motivo": "recorte"}'), ('{"motivo": null}')) v(x)));
select pg_temp.r('A14 «Otro» con nota: sin espacios de más, y el reintento la reconoce', pg_temp.anotar('s1', 'm6', 'agua', 0.5, '{"motivo": "otro", "nota": "  Se mojó  "}') ? 'ok' and (pg_temp.m('s1', 'm6')).nota = 'Se mojó'
  and pg_temp.anotar('s1', 'm6', 'agua', 0.5, '{"motivo": "otro", "nota": "  Se mojó  "}') @> '{"repetida": true}'
  and pg_temp.err(pg_temp.anotar('s1', 'm6', 'agua', 0.5, '{"motivo": "otro", "nota": "Se cayó al piso"}')) = '23505');
select pg_temp.r('A15 quien no es empleado activo de este local', (select pg_temp.todas(pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, jsonb_build_object('empleado_id', e))) in ('42501', '22023')) from unnest(array[pg_temp.k('s2NO'), pg_temp.k('nadie'), null]) e));
select pg_temp.r('A16 credencial inventada, corta o de otra área; área nula', pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, '{}', 'cocina', repeat('q', 40))) = '42501' and pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, '{}', 'cocina', 'corta')) = '42501'
  and pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, '{}', 'cocina', pg_temp.cred('s1-2'))) = '42501' and pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, '{}', null)) = '42501');
select pg_temp.r('A17 envío ilegible: id, fechas o reloj absurdos', (select pg_temp.todas(pg_temp.anotar('s1', 'z', 'agua', 1, x)->>'error' like '22023:envío ilegible%') from (values ('{"id": "x"}'::jsonb), ('{"id": null}'), ('{"anotada_en": null}'), ('{"anotada_en": "infinity"}'), ('{"anotada_en": "-infinity"}'),
  ('{"anotada_en": "290000-01-01T00:00:00Z", "reloj_aparato": "infinity"}'), ('{"anotada_en": "0001-01-01T00:00:00Z"}'), ('{"reloj_aparato": "hola"}'), ('{"producto_id": null}'), ('{"unidad": null}'), ('{"en_kilos": "quizá"}')) v(x)));
select pg_temp.r('A18 un cuerpo que no es una merma', (select pg_temp.todas(pg_temp.err(pg_temp.como(null, format('public.inv_aparato_merma_anotar(%L, %L, %L::jsonb)', pg_temp.cred('s1'), 'cocina', x))) = '22023') from unnest(array['null', '[]', '{}', '"x"', '5']) x));
select pg_temp.r('A19 vale la hora del servidor menos la espera: tablet 5 h adelantada, sin señal 2 h', pg_temp.anotar('s1', 'm7', 'agua', 1, jsonb_build_object('anotada_en', now() + interval '3 hours', 'reloj_aparato', now() + interval '5 hours')) ? 'ok'
  and (select momento = now() - interval '2 hours' and anotada_en = now() + interval '3 hours' and recibida_en = now() from pg_temp.m('s1', 'm7')));
select pg_temp.r('A20 nunca después de ahora: reloj que retrocede, o sin reloj', pg_temp.anotar('s1', 'm8', 'agua', 1, jsonb_build_object('anotada_en', now() + interval '3 hours', 'reloj_aparato', now())) ? 'ok' and (pg_temp.m('s1', 'm8')).momento = now()
  and pg_temp.anotar('s1', 'm9', 'agua', 1, jsonb_build_object('anotada_en', now() + interval '3 hours', 'reloj_aparato', null)) ? 'ok' and (pg_temp.m('s1', 'm9')).momento = now());
update public.inv_productos set unidad = 'botella' where id = pg_temp.k('s1sinc');
select pg_temp.r('A21 cambió la unidad mientras esperaba: queda la que tenía, sin convertir, y gerencia ve las dos', pg_temp.anotar('s1', 'm10', 'sinc', 2, '{"unidad": "ud"}') ? 'ok' and (pg_temp.m('s1', 'm10')).unidad = 'ud'
  and (select x @> '{"unidad": "ud", "unidad_hoy": "botella"}' from jsonb_array_elements(pg_temp.ger('OW', 's1')) x where x->>'id' = pg_temp.k('s1m10')::text) and pg_temp.err(pg_temp.anotar('s1', 'z', 'sinc', 2, '{"unidad": "kilitos"}')) = '22023');
update public.inv_productos set unidad = 'ud' where id = pg_temp.k('s1sinc');
update public.inv_productos set activo = false where id = pg_temp.k('s1pesc'); update public.employees set is_active = false where id = pg_temp.k('s1NO');
select pg_temp.r('A22 el reintento vale aunque el producto o la persona ya no estén', pg_temp.anotar('s1', 'm1', 'pesc', 800) @> '{"ok": true, "repetida": true}');
update public.inv_productos set activo = true where id = pg_temp.k('s1pesc'); update public.employees set is_active = true where id = pg_temp.k('s1NO');
select pg_temp.r('A23 merma mayor que lo que había: se guarda sin decir nada', pg_temp.anotar('s1', 'm11', 'arroz', 500) - 'momento' = jsonb_build_object('ok', true, 'repetida', false, 'id', pg_temp.k('s1m11'), 'cantidad', 500));
update public.inv_conteo_areas set activo = false where location_id = 's1' and area = 'cocina';
select pg_temp.r('A24 área sin habilitar: no hay botón ni se anota', pg_temp.lista('s1') @> '{"disponible": false, "mermas": []}' and pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1)) = 'P0001');
update public.inv_conteo_areas set activo = true where location_id = 's1' and area = 'cocina';

-- ── L · lo que ve la tablet ──
select pg_temp.r('L01 lista blanca de claves', (select string_agg(k, ' ' order by k) from jsonb_object_keys(pg_temp.lista('s1')) k) = 'ahora disponible hoy mermas siempre'
  and pg_temp.claves(pg_temp.lista('s1')->'mermas') = 'anulada cantidad dia id momento motivo nombre nota producto_id tecleado tecleado_unidad unidad', pg_temp.claves(pg_temp.lista('s1')->'mermas'));
select pg_temp.r('L02 ni quién anotó, ni plata, ni proveedor, ni aparato', pg_temp.lista('s1')::text !~* 'cost|crc|₡|proveed|emplead|ficticio|tablet|quien|stock' and position(pg_temp.k('s1NO')::text in pg_temp.lista('s1')::text) = 0 and position(pg_temp.k('s1D')::text in pg_temp.lista('s1')::text) = 0);
select pg_temp.r('L03 solo su área y su local', jsonb_array_length(pg_temp.lista('s1')->'mermas') = 10 and jsonb_array_length(pg_temp.lista('s1', 'barra')->'mermas') = 1 and jsonb_array_length(pg_temp.lista('s2')->'mermas') = 0, pg_temp.lista('s1')::text);
select pg_temp.r('L04 credencial de otra área o inventada', pg_temp.err(pg_temp.lista('s1', 'cocina', pg_temp.cred('s1-2'))) = '42501' and pg_temp.err(pg_temp.lista('s1', 'cocina', repeat('q', 40))) = '42501' and pg_temp.lista('s1', 'barra', pg_temp.cred('s1-2')) ? 'mermas');
select pg_temp.r('L05 «lo de siempre»: primero lo que más se anota', pg_temp.lista('s1')->'siempre'->>0 = pg_temp.k('s1agua')::text and jsonb_array_length(pg_temp.lista('s1')->'siempre') = 5, pg_temp.lista('s1')->>'siempre');
select pg_temp.arma('s3'); select pg_temp.prod('s3', 'p' || g, 'ud', 'A') from generate_series(1, 11) g;
create temp table _s3 on commit drop as select pg_temp.anotar('s3', 'v' || g, 'p' || g, 1, pg_temp.hace(case g when 1 then 31 when 2 then 2 when 3 then 1 else 0 end)) as x from generate_series(1, 11) g;
update public.inv_producto_lugar set activo = false, baja_por = pg_temp.k('OW'), baja_en = now() where producto_id = pg_temp.k('s3p4');
select pg_temp.r('L06 hasta 8, de los últimos 30 días y que el área siga contando', (select pg_temp.todas(x ? 'ok') from _s3) and (select jsonb_array_length(l) = 8 and not l ? pg_temp.k('s3p1')::text and not l ? pg_temp.k('s3p4')::text from (select pg_temp.lista('s3')->'siempre' l) y));
select pg_temp.r('L07 hoy y ayer, no antes; con su día', (select count(*) = 9 and count(*) filter (where (x->>'dia')::date = pg_temp.hoy() - 1) = 1 from jsonb_array_elements(pg_temp.lista('s3')->'mermas') x));

select pg_temp.arma('s4'), pg_temp.prod('s4', 'dos', 'ud', 'AC');
select pg_temp.r('L08 «lo de siempre» de un área no trae lo que se anotó en la otra', pg_temp.anotar('s4', 'b1', 'dos', 1, '{}', 'barra') ? 'ok' and pg_temp.lista('s4', 'barra')->'siempre' ? pg_temp.k('s4dos')::text and pg_temp.lista('s4')->'siempre' = '[]');

-- ── X · anular ──
select pg_temp.r('X01 otra persona: no le toca', pg_temp.anular('s1', 'm1', 'JB')->>'error' = '42501:solo la anula quien la anotó o el jefe de Cocina' and (pg_temp.m('s1', 'm1')).anulada_en is null);
select pg_temp.r('X02 quien la anotó, el mismo día: queda la fila, con quién, cuándo y por qué', pg_temp.anular('s1', 'm1') = '{"ok": true, "repetida": false}' and (select anulada_en = now() and (anulada_motivo, anulada_empleado, anulada_dispositivo, cantidad) = ('cantidad', pg_temp.k('s1NO'), pg_temp.k('s1D'), 800::numeric) from pg_temp.m('s1', 'm1')));
select pg_temp.r('X03 otra vez: «repetida», y no cambia quién ni por qué', pg_temp.anular('s1', 'm1', 'JE', 'no_era') = '{"ok": true, "repetida": true}' and (pg_temp.m('s1', 'm1')).anulada_motivo = 'cantidad');
select pg_temp.r('X04 el jefe anula la de otro', pg_temp.anular('s1', 'm2', 'JE', 'no_era') @> '{"ok": true}' and (pg_temp.m('s1', 'm2')).anulada_empleado = pg_temp.k('s1JE') and (pg_temp.m('s1', 'm2')).empleado_id = pg_temp.k('s1NO'));
select pg_temp.r('X05 el jefe de Barra no es jefe en Cocina', pg_temp.err(pg_temp.anular('s1', 'm3', 'JB')) = '42501');
select pg_temp.r('X00 las de ayer y anteayer entraron', (select pg_temp.todas(pg_temp.anotar('s1', i, 'agua', 1, pg_temp.hace(d) || case when i = 'je' then jsonb_build_object('empleado_id', pg_temp.k('s1JE')) else '{}' end) ? 'ok') from (values ('ay1', 1), ('ay2', 1), ('ay3', 1), ('je', 1), ('an', 2)) v(i, d)));
select pg_temp.r('X06 al día siguiente: quien la anotó no; el jefe sí', pg_temp.anular('s1', 'ay1')->>'error' = '42501:es de ayer: solo la anula el jefe de Cocina' and pg_temp.anular('s1', 'ay1', 'JE') @> '{"ok": true}' and pg_temp.anular('s1', 'je', 'JE') @> '{"ok": true}');
select pg_temp.r('X07 dos días después: nadie desde la tablet', (select pg_temp.todas(pg_temp.anular('s1', 'an', q)->>'error' = 'P0001:ya no se anula desde acá. Avisale al encargado') from unnest(array['NO', 'JE']) q));
update public.inv_jefes_area set vigente = false where location_id = 's1' and area = 'cocina';
select pg_temp.r('X08 sin jefe marcado: la de ayer ya no se anula; la de hoy, quien la anotó', pg_temp.err(pg_temp.anular('s1', 'ay2')) = 'P0001' and pg_temp.err(pg_temp.anular('s1', 'ay2', 'JE')) = 'P0001' and pg_temp.err(pg_temp.anular('s1', 'm3', 'JE')) = '42501' and pg_temp.anular('s1', 'm3') @> '{"ok": true}');
update public.inv_jefes_area set vigente = true where location_id = 's1' and area = 'cocina';
select pg_temp.r('X09 de otra área, otro local o inventada: el mismo rechazo', (select count(*) = 3 and count(distinct e) = 1 and min(e) = '22023:esa merma no es de este local y área' from (values (pg_temp.anular('s1', 'm5', 'JE')->>'error'), (pg_temp.anular('s1', 'nada', 'JE')->>'error'),
  (pg_temp.como(null, format('public.inv_aparato_merma_anular(%L, %L, %L, %L, %L)', pg_temp.cred('s2'), 'cocina', pg_temp.k('s2JE'), pg_temp.k('s1m4'), 'no_era'))->>'error')) v(e)));
select pg_temp.r('X10 sin motivo o inventado, sin nombre, o con la credencial de otra área', pg_temp.err(pg_temp.anular('s1', 'm4', 'NO', null)) = '22023' and pg_temp.err(pg_temp.anular('s1', 'm4', 'NO', 'porque sí')) = '22023' and pg_temp.anular('s1', 'm4', 'nadie')->>'error' = '42501:el nombre elegido no es un empleado activo de este local'
  and pg_temp.err(pg_temp.anular('s1', 'm4', 'JE', 'no_era', 'cocina', pg_temp.cred('s1-2'))) = '42501');
select pg_temp.r('X11 la anulada sigue a la vista en la tablet, y no cuenta para «lo de siempre»', (select x->>'anulada' = 'true' from jsonb_array_elements(pg_temp.lista('s1')->'mermas') x where x->>'id' = pg_temp.k('s1m1')::text) and not pg_temp.lista('s1')->'siempre' ? pg_temp.k('s1pesc')::text);
select pg_temp.r('X12 reintentar una anulada no la revive', pg_temp.anotar('s1', 'm1', 'pesc', 800) @> '{"repetida": true}' and (pg_temp.m('s1', 'm1')).anulada_en is not null);

select pg_temp.r('X13 el día es el de Costa Rica: la de ayer a las 23:30 (en Londres ya es hoy) es de ayer', pg_temp.anotar('s1', 'noche', 'agua', 1, jsonb_build_object('anotada_en', pg_temp.hora(1, '23:30'), 'reloj_aparato', now())) ? 'ok'
  and pg_temp.anular('s1', 'noche')->>'error' like '42501:es de ayer%' and pg_temp.anular('s1', 'noche', 'JE') @> '{"ok": true}');

-- ── C · candado: ni el dueño de la base la cambia, la borra ni la vacía ──
select pg_temp.r('C01 no se cambia nada', (select pg_temp.todas(pg_temp.probar(format('update public.inv_mermas set %s where id = %L', x, pg_temp.k('s1m4'))) = '42501') from unnest(array['cantidad = 1.5', $$motivo = 'se_cayo'$$, $$momento = now() - interval '3 days'$$, $$nota = 'x'$$, 'empleado_id = null',
  $$cantidad = 9, anulada_en = now(), anulada_motivo = 'no_era', anulada_empleado = empleado_id, anulada_dispositivo = dispositivo_id$$, $$location_id = 's2'$$,
  $$momento = momento - interval '1 day', anulada_en = now(), anulada_motivo = 'no_era', anulada_empleado = empleado_id, anulada_dispositivo = dispositivo_id$$]) x));
select pg_temp.r('C02 una anulada no se des-anula ni cambia', (select pg_temp.todas(pg_temp.probar(format('update public.inv_mermas set %s where id = %L', x, pg_temp.k('s1m1'))) = '42501') from unnest(array['anulada_en = null, anulada_motivo = null, anulada_empleado = null, anulada_dispositivo = null', $$anulada_motivo = 'no_era'$$]) x));
select pg_temp.r('C03 no se borra ni se vacía', pg_temp.probar('delete from public.inv_mermas') = '42501' and pg_temp.probar('truncate public.inv_mermas') = '42501');
select pg_temp.r('C04 sin producto ni ficha no entra', pg_temp.probar(format($$insert into public.inv_mermas (id, location_id, area, cantidad, unidad, motivo, anotada_en, momento, empleado_id, dispositivo_id) values (%L, 's1', 'cocina', 1, 'ud', 'se_cayo', now(), now(), %L, %L)$$, pg_temp.k('q'), pg_temp.k('s1NO'), pg_temp.k('s1D'))) = '23514');

select pg_temp.r('C05 pasado el plazo, gerencia la anula con un update firmado (el del PASE), una vez', pg_temp.probar(format($$update public.inv_mermas set anulada_en = now(), anulada_motivo = 'no_era', anulada_perfil = %L where id = %L and anulada_en is null$$, pg_temp.k('OW'), pg_temp.k('s1an'))) = 'paso'
  and pg_temp.probar(format($$update public.inv_mermas set anulada_en = now(), anulada_motivo = 'no_era', anulada_perfil = %L where id = %L$$, pg_temp.k('OW'), pg_temp.k('s1m1'))) = '42501');

-- ── N · lo que no puede moverse ──
create function pg_temp.inmovil() returns boolean language plpgsql as $f$ declare a text := pg_temp.mundo('s1'); n bigint := pg_temp.cuantas('s1'); v boolean := false; begin begin
  if not (pg_temp.anotar('s1', 'i1', 'pesc', 900) ? 'ok' and pg_temp.anotar('s1', 'i2', 'pesc', 1, '{"en_kilos": true}') ? 'ok' and pg_temp.anotar('s1', 'i3', 'cerv', 3, '{"motivo": "se_cayo"}', 'barra') ? 'ok' and pg_temp.anotar('s1', 'i4', 'dos', 1, pg_temp.hace(1), 'barra') ? 'ok'
    and pg_temp.anotar('s1', 'i5', 'agua', 2, pg_temp.hace(3)) ? 'ok' and pg_temp.anular('s1', 'i2') ? 'ok' and pg_temp.anular('s1', 'i4', 'JB', 'repetida', 'barra') ? 'ok' and pg_temp.cuantas('s1') = n + 5) then raise exception 'no anotó'; end if;
  v := pg_temp.mundo('s1') = a; raise exception 'X';   -- lo anotado se descarta: no estorba a los casos de abajo
  exception when others then if sqlerrm <> 'X' then raise; end if; end; return v; end $f$;
select pg_temp.r('N01 stock, consumo, conteos, compras, catálogo y caja: iguales después de anotar y anular', pg_temp.inmovil());
select pg_temp.r('N02 contar y cerrar andan igual, con mermas', pg_temp.env('s1', 'e1', 'A', '{"pesc": 700, "agua": 1, "dos": 1, "sinc": 6}') ? 'id' and pg_temp.env('s1', 'e2', 'B', '{"agua": 1, "arroz": 4}') ? 'id'
  and pg_temp.como(null, format($$public.inv_aparato_cierre_cerrar(%L, 'cocina', %L, %L, %L, true)$$, pg_temp.cred('s1'), pg_temp.k('s1JE'), pg_temp.k('cz'), pg_temp.como(null, format($$public.inv_aparato_cierre_ver(%L, 'cocina')$$, pg_temp.cred('s1')))->>'huella')) ? 'cierre');

-- ── G · gerencia ──
select pg_temp.r('G01 dueño, contador y manager de ese local; el resto 42501', (select pg_temp.todas(jsonb_typeof(pg_temp.ger(x, 's1')) = 'array') from unnest(array['OW', 'CO', 'MA']) x) and (select pg_temp.todas(pg_temp.err(pg_temp.ger(x, 's1')) = '42501') from unnest(array['MB', 'SA', 'IN']) x)
  and pg_temp.err(pg_temp.como(null, format('public.inv_mermas(%L, %L, %L, %L)', 's1', 'cocina', pg_temp.hoy(), pg_temp.hoy()))) = '42501');
select pg_temp.r('G02 con quién la anotó, desde qué tablet y la anulación', (select x @> '{"quien": "Nadie Ficticio", "aparato": "Tablet ficticia", "anulada_motivo": "cantidad", "anulo": "Nadie Ficticio", "cantidad": 800}' from jsonb_array_elements(pg_temp.ger('CO', 's1')) x where x->>'id' = pg_temp.k('s1m1')::text));
select pg_temp.r('G03 sin plata ni proveedor', pg_temp.claves(pg_temp.ger('OW', 's1')) = 'anulada_en anulada_motivo anulo aparato cantidad id momento motivo nombre nota producto_id quien recibida_en tecleado tecleado_unidad unidad unidad_hoy', pg_temp.claves(pg_temp.ger('OW', 's1')));
select pg_temp.r('G04 por día de Costa Rica, con los dos bordes', jsonb_array_length(pg_temp.ger('MA', 's1', 'cocina', 1, 1)) = 5 and jsonb_array_length(pg_temp.ger('MA', 's1', 'cocina', 2, 2)) = 1 and jsonb_array_length(pg_temp.ger('MA', 's1', 'barra')) = 1);
select pg_temp.r('G05 fechas al revés, más de tres meses, área inventada o nula', pg_temp.err(pg_temp.ger('OW', 's1', 'cocina', 0, 1)) = '22023' and pg_temp.err(pg_temp.ger('OW', 's1', 'cocina', 93)) = '22023' and pg_temp.err(pg_temp.ger('OW', 's1', 'sushi')) = '22023' and pg_temp.err(pg_temp.ger('OW', 's1', null)) = '22023');

-- ── P · permisos de la base ──
select pg_temp.r('P01 la tabla no se lee ni se escribe directo', (select pg_temp.todas(not has_table_privilege(r, 'public.inv_mermas', p)) from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p) and (select relrowsecurity from pg_class where oid = 'public.inv_mermas'::regclass));
select pg_temp.r('P02 quién ejecuta qué', (select string_agg(p.proname || ':' || concat(case when has_function_privilege('anon', p.oid, 'execute') then 'a' end, case when has_function_privilege('authenticated', p.oid, 'execute') then 'u' end, case when has_function_privilege('service_role', p.oid, 'execute') then 's' end), ' ' order by p.proname collate "C")
     from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid::regprocedure::text not in (select f from _antes316))
  = '_inv_mermas_candado: inv_aparato_merma_anotar:au inv_aparato_merma_anular:au inv_aparato_merma_hoy:au inv_mermas:u');
select pg_temp.r('P03 search_path fijo; las que leen tablas, security definer', (select pg_temp.todas(p.proconfig::text like '%search_path=public, pg_temp%' and (p.prosecdef or p.proname = '_inv_mermas_candado')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid::regprocedure::text not in (select f from _antes316)));
select pg_temp.r('P04 la tabla no tiene ninguna columna de plata ni de proveedor', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_mermas' and column_name ~* 'cost|crc|colon|monto|proveed|precio'));
select pg_temp.r('P05 ninguna función de antes cambió', not exists (select f, h, acl from _antes316 where f !~ '_inv_conteo_fecha' except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace));
insert into public.inv_mermas (id, location_id, area, producto_id, cantidad, unidad, motivo, anotada_en, momento, empleado_id, dispositivo_id) select gen_random_uuid(), 's2', 'cocina', pg_temp.k('s2pesc'), 1, 'g', 'se_cayo', now(), now(), pg_temp.k('s2NO'), pg_temp.k('s2D') from generate_series(1, 200);
select pg_temp.r('P06 tope de 200 por aparato y día; otra tablet sigue, y un reintento también', pg_temp.err(pg_temp.anotar('s2', 'z', 'pesc', 1)) = '54000' and pg_temp.anotar('s1', 'm12', 'agua', 1) ? 'ok' and pg_temp.anotar('s1', 'm12', 'agua', 1) @> '{"repetida": true}');
select pg_temp.prod('s2', 'cerv', 'botella', 'C'), pg_temp.prod('s4', 'cerv', 'botella', 'C');
insert into public.inv_mermas (id, location_id, area, producto_id, cantidad, unidad, motivo, anotada_en, recibida_en, momento, empleado_id, dispositivo_id) select gen_random_uuid(), 's4', 'barra', pg_temp.k('s4cerv'), 1, 'botella', 'se_cayo', x.t, x.t, x.t, pg_temp.k('s4NO'), pg_temp.k('s4D2') from generate_series(1, 200), (select pg_temp.hora(1, '20:00') t) x;
select pg_temp.r('P08 el tope es del aparato, no del local, y del día de Costa Rica', pg_temp.anotar('s2', 'c1', 'cerv', 1, '{}', 'barra', pg_temp.cred('s2-2')) ? 'ok' and pg_temp.anotar('s4', 'c1', 'cerv', 1, '{}', 'barra', pg_temp.cred('s4-2')) ? 'ok');
update public.inv_dispositivos set revocado_en = now(), revocado_por = pg_temp.k('OW') where id = pg_temp.k('s3D');
select pg_temp.r('P07 aparato revocado: ni ve, ni anota, ni anula', pg_temp.err(pg_temp.lista('s3')) = '42501' and pg_temp.err(pg_temp.anotar('s3', 'z', 'p5', 1)) = '42501' and pg_temp.err(pg_temp.anular('s3', 'v5')) = '42501');

-- ── Mutaciones: cada chequeo se cumple con la 316 y deja de cumplirse sin esa línea ──
create temp table _m316 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_antes boolean; v_ok boolean; v_e text; begin
  begin execute 'select (' || p_chequeo || ')' into v_antes; raise exception 'X'; exception when others then if sqlerrm <> 'X' then v_antes := null; end if; end;
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then v_e := sqlerrm; end;
  insert into _m316 values (p_nombre || case when v_antes is not true then ' (el chequeo no se cumple sin mutar)' when v_e like 'MUT:%' then '' else ' (' || left(v_e, 120) || ')' end, coalesce(v_antes and v_e = 'MUT:cae', false));
end $f$;
create function pg_temp.fa() returns text language sql as $f$ select 'public.inv_aparato_merma_anotar(text,text,jsonb)' $f$;
create function pg_temp.fx() returns text language sql as $f$ select 'public.inv_aparato_merma_anular(text,text,uuid,uuid,text)' $f$;
create function pg_temp.fl() returns text language sql as $f$ select 'public.inv_aparato_merma_hoy(text,text)' $f$;
create function pg_temp.fg() returns text language sql as $f$ select 'public.inv_mermas(text,text,date,date)' $f$;
-- anota una y dice si el mundo quedó igual
create function pg_temp.quieto() returns boolean language plpgsql as $f$ declare a text := pg_temp.mundo('s1'); begin return pg_temp.anotar('s1', 'qq', 'arroz', 1) ? 'ok' and pg_temp.mundo('s1') = a; end $f$;
create function pg_temp.dos_veces() returns boolean language plpgsql as $f$ declare a bigint := pg_temp.cuantas('s1'); begin
  perform pg_temp.anotar('s1', 'dv', 'agua', 1); perform pg_temp.anotar('s1', 'dv', 'agua', 1); return pg_temp.cuantas('s1') = a + 1; end $f$;
select pg_temp.mutar('M01 el mismo id con otra cantidad pasa', pg_temp.fa(), 'coalesce(q.tecleado, q.cantidad), q.tecleado is not null', 'v_cant, v_kilos', $$pg_temp.err(pg_temp.anotar('s1', 'm1', 'pesc', 900)) = '23505'$$);
select pg_temp.mutar('M02 el id no es único: cada envío toma uno nuevo', pg_temp.fa(), 'values (n.id, d.location_id', 'values (gen_random_uuid(), d.location_id', 'pg_temp.dos_veces()');
select pg_temp.mutar('M03 dice quién anotó en la tablet', pg_temp.fl(), $$'motivo', m.motivo,$$, $$'motivo', m.motivo, 'empleado_id', m.empleado_id,$$, $$pg_temp.claves(pg_temp.lista('s1')->'mermas') !~ 'emplead'$$);
select pg_temp.mutar('M04 devuelve un costo a la tablet', pg_temp.fl(), $$'motivo', m.motivo,$$, $$'motivo', m.motivo, 'costo', p.costo_manual,$$, $$pg_temp.claves(pg_temp.lista('s1')->'mermas') !~ 'cost'$$);
select pg_temp.mutar('M05 acepta un producto de otra área', pg_temp.fa(), 'join public._inv_productos_del_area(d.location_id, p_area) a on a.id = x.id', '', $$pg_temp.err(pg_temp.anotar('s1', 'z', 'cerv', 1)) = '22023'$$);
select pg_temp.mutar('M06 acepta un producto de otro local', pg_temp.fa(), 'join public._inv_productos_del_area(d.location_id, p_area) a on a.id = x.id', '', $$pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, jsonb_build_object('producto_id', pg_temp.k('s2pesc')))) = '22023'$$);
select pg_temp.mutar('M07 no mira el área del aparato al anotar', pg_temp.fa(), '_inv_cierre_aparato(p_credencial, p_area)', '_inv_aparato(p_credencial)', $$pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, '{}', 'cocina', pg_temp.cred('s1-2'))) = '42501'$$);
select pg_temp.mutar('M08 no mira el área del aparato al leer', pg_temp.fl(), '_inv_cierre_aparato(p_credencial, p_area)', '_inv_aparato(p_credencial)', $$pg_temp.err(pg_temp.lista('s1', 'cocina', pg_temp.cred('s1-2'))) = '42501'$$);
select pg_temp.mutar('M09 no mira el área del aparato al anular', pg_temp.fx(), '_inv_cierre_aparato(p_credencial, p_area)', '_inv_aparato(p_credencial)', $$pg_temp.err(pg_temp.anular('s1', 'm4', 'JE', 'no_era', 'cocina', pg_temp.cred('s1-2'))) = '42501'$$);
select pg_temp.mutar('M10 escribe inv_movimientos', pg_temp.fa(), $$if found then return jsonb_build_object('ok', true, 'repetida', false$$, $$update public.inv_movimientos set cantidad = cantidad + 1 where location_id = d.location_id; if q.id is not null then return jsonb_build_object('ok', true, 'repetida', false$$, 'pg_temp.quieto()');
select pg_temp.mutar('M11 le resta la merma al conteo', pg_temp.fa(), $$if found then return jsonb_build_object('ok', true, 'repetida', false$$, $$update public.inv_conteo_lineas l set cantidad = greatest(0, l.cantidad - q.cantidad) where l.producto_id = q.producto_id; if q.id is not null then return jsonb_build_object('ok', true, 'repetida', false$$, 'pg_temp.quieto()');
select pg_temp.mutar('M12 sin freno de cantidad: la negativa solo la para la tabla', pg_temp.fa(), $$if (v_cant > 0 and v_cant < 1000000) is not true then$$, 'if v_cant is null then', $$pg_temp.err(pg_temp.anotar('s1', 'm1', 'pesc', 0)) = '22023'$$);
select pg_temp.mutar('M13 cualquiera la anula', pg_temp.fx(), 'q.empleado_id is distinct from p_empleado', 'false', $$pg_temp.err(pg_temp.anular('s1', 'm4', 'JB')) = '42501'$$);
select pg_temp.mutar('M14 quien la anotó la anula al día siguiente', pg_temp.fx(), 'not v_jefe and v_dias > 0', 'false', $$pg_temp.err(pg_temp.anular('s1', 'ay3')) = '42501'$$);
select pg_temp.mutar('M15 el jefe la anula sin plazo', pg_temp.fx(), 'v_dias > 1 or', 'false or', $$pg_temp.err(pg_temp.anular('s1', 'an', 'JE')) = 'P0001'$$);
select pg_temp.mutar('M16 el candado deja cambiar una anulada', '_inv_mermas_candado()', 'old.anulada_en is not null or ', '', $$pg_temp.probar(format('update public.inv_mermas set anulada_motivo = ''no_era'' where id = %L', pg_temp.k('s1m1'))) = '42501'$$);
select pg_temp.mutar('M17 el candado deja cambiar la cantidad al anular', '_inv_mermas_candado()', $$(to_jsonb(new) - array$$, $$(to_jsonb(old) - array$$, $$pg_temp.probar(format('update public.inv_mermas set cantidad = 9, anulada_en = now(), anulada_motivo = ''no_era'', anulada_empleado = empleado_id, anulada_dispositivo = dispositivo_id where id = %L', pg_temp.k('s1m4'))) = '42501'$$);
select pg_temp.mutar('M18 el candado deja borrar', '_inv_mermas_candado()', $$raise exception 'una merma no se borra: se anula' using errcode = '42501';$$, 'return old;', $$pg_temp.probar('delete from public.inv_mermas') = '42501'$$);
select pg_temp.mutar('M19 vale el reloj de la tablet', pg_temp.fa(), $$now() - greatest(v_reloj - n.anotada_en, interval '0')$$, 'n.anotada_en', $$pg_temp.anotar('s1', 'qr', 'agua', 1, jsonb_build_object('anotada_en', now() + interval '3 hours', 'reloj_aparato', now() + interval '5 hours')) ? 'ok' and (pg_temp.m('s1', 'qr')).momento = now() - interval '2 hours'$$);
select pg_temp.mutar('M20 inventa el factor', pg_temp.fa(), $$if n.unidad <> 'g' and (p.unidad_base$$, $$if false and (p.unidad_base$$, $$pg_temp.anotar('s1', 'z', 'agua', 1, '{"en_kilos": true}')->>'error' ~ 'cuánto pesa'$$);
select pg_temp.mutar('M21 la lee cualquier manager', pg_temp.fg(), 'is not true then
    raise exception ''sin acceso', 'is null then
    raise exception ''sin acceso', $$pg_temp.err(pg_temp.ger('MB', 's1')) = '42501' and pg_temp.err(pg_temp.ger('SA', 's1')) = '42501'$$);
select pg_temp.mutar('M22 el corte del día no es el de Costa Rica', pg_temp.fg(), $$p_desde::timestamp at time zone 'America/Costa_Rica'$$, $$p_desde::timestamp at time zone 'UTC'$$, $$pg_temp.anotar('s1', 'qn', 'agua', 1, jsonb_build_object('anotada_en', pg_temp.hora(5, '21:00'), 'reloj_aparato', now())) ? 'ok' and jsonb_array_length(pg_temp.ger('OW', 's1', 'cocina', 4, 3)) = 0$$);
select pg_temp.mutar('M23 las anuladas cuentan para «lo de siempre»', pg_temp.fl(), 'and m.anulada_en is null and', 'and', $$not pg_temp.lista('s1')->'siempre' ? pg_temp.k('s1pesc')::text$$);
select pg_temp.mutar('M24 la tablet ve las del otro local', pg_temp.fl(), 'where m.location_id = d.location_id and m.area = p_area and m.momento >=', 'where m.area = p_area and m.momento >=', $$position(pg_temp.k('s2pesc')::text in pg_temp.lista('s1')::text) = 0$$);
select pg_temp.mutar('M25 anula una de otra área', pg_temp.fx(), ' and m.area = p_area for update', ' for update', $$pg_temp.err(pg_temp.anular('s1', 'm5', 'JE')) = '22023'$$);
select pg_temp.mutar('M26 sin tope por aparato', pg_temp.fa(), '>= 200', '>= 2000000', $$pg_temp.err(pg_temp.anotar('s2', 'z', 'pesc', 1)) = '54000'$$);
select pg_temp.mutar('M27 anota alguien de otro local', pg_temp.fa(), 'where e.id = n.empleado_id', 'where true', $$pg_temp.err(pg_temp.anotar('s1', 'z', 'agua', 1, jsonb_build_object('empleado_id', pg_temp.k('nadie')))) = '42501'$$);
select pg_temp.mutar('M28 el tope cuenta también el reintento: lo que ya entró se rechaza', pg_temp.fa(), 'select * into q from public.inv_mermas m where m.id = n.id;
  if not found', 'select * into q from public.inv_mermas m where false;
  if not found', $$pg_temp.anotar('s2', 'z', 'pesc', 1, jsonb_build_object('id', (select id from public.inv_mermas where location_id = 's2' limit 1), 'motivo', 'se_cayo'))->>'error' = '23505:ese id ya se usó para otra merma'$$);
select pg_temp.mutar('M29 el jefe se reconoce sin mirar la marca', pg_temp.fx(), 'where j.id = p_empleado', 'where true', $$pg_temp.err(pg_temp.anular('s1', 'm4', 'JB')) = '42501'$$);
select pg_temp.mutar('M30 el mismo id con otra nota pasa por repetida', pg_temp.fa(), 'q.motivo, q.nota, q.anotada_en', 'q.motivo, n.nota, q.anotada_en', $$pg_temp.err(pg_temp.anotar('s1', 'm6', 'agua', 0.5, '{"motivo": "otro", "nota": "Se cayó al piso"}')) = '23505'$$);
select pg_temp.mutar('M31 el mismo id con otra persona pasa por repetida', pg_temp.fa(), 'q.producto_id, q.empleado_id, q.unidad', 'q.producto_id, n.empleado_id, q.unidad', $$pg_temp.err(pg_temp.anotar('s1', 'm1', 'pesc', 800, jsonb_build_object('empleado_id', pg_temp.k('s1JE')))) = '23505'$$);
select pg_temp.mutar('M32 el mismo id desde otro local pasa por repetida', pg_temp.fa(), 'if (q.location_id, q.area', 'if (d.location_id, q.area', $$pg_temp.err(pg_temp.anotar('s2', 'x', 'pesc', 800, jsonb_build_object('id', pg_temp.k('s1m1'), 'producto_id', pg_temp.k('s1pesc'), 'empleado_id', pg_temp.k('s1NO')))) = '23505'$$);
select pg_temp.mutar('M33 el plazo en hora de Londres', pg_temp.fx(), $$q.momento at time zone 'America/Costa_Rica'$$, $$q.momento at time zone 'UTC'$$, $$pg_temp.anotar('s1', 'qn2', 'agua', 1, jsonb_build_object('anotada_en', pg_temp.hora(1, '23:30'), 'reloj_aparato', now())) ? 'ok' and pg_temp.err(pg_temp.anular('s1', 'qn2')) = '42501'$$);
select pg_temp.mutar('M34 anota mal quién la anuló', pg_temp.fx(), 'anulada_empleado = p_empleado', 'anulada_empleado = q.empleado_id', $$pg_temp.anular('s1', 'm4', 'JE') ? 'ok' and (pg_temp.m('s1', 'm4')).anulada_empleado = pg_temp.k('s1JE')$$);
select pg_temp.mutar('M35 el candado deja mover la hora al anular', '_inv_mermas_candado()', $$array['anulada_en',$$, $$array['momento', 'anulada_en',$$, $$pg_temp.probar(format('update public.inv_mermas set momento = momento - interval ''1 day'', anulada_en = now(), anulada_motivo = ''no_era'', anulada_empleado = empleado_id, anulada_dispositivo = dispositivo_id where id = %L', pg_temp.k('s1m4'))) = '42501'$$);
select pg_temp.mutar('M36 «lo de siempre» mezcla áreas', pg_temp.fl(), 'm.area = p_area and m.anulada_en is null', 'm.anulada_en is null', $$pg_temp.lista('s4')->'siempre' = '[]'$$);
select pg_temp.mutar('M37 anula un nombre que no es de este local', pg_temp.fx(), 'where e.id = p_empleado', 'where true', $$pg_temp.anular('s1', 'm4', 'nadie')->>'error' like '%no es un empleado activo%'$$);
select pg_temp.mutar('M38 el tope es de todo el local', pg_temp.fa(), 'm.dispositivo_id = d.id', 'm.location_id = d.location_id', $$pg_temp.anotar('s2', 'c2', 'cerv', 1, '{}', 'barra', pg_temp.cred('s2-2')) ? 'ok'$$);
select pg_temp.mutar('M39 el tope cuenta el día en Londres', pg_temp.fa(), $$public._inv_hoy_cr()::timestamp at time zone 'America/Costa_Rica'$$, $$public._inv_hoy_cr()::timestamp at time zone 'UTC'$$, $$pg_temp.anotar('s4', 'c2', 'cerv', 1, '{}', 'barra', pg_temp.cred('s4-2')) ? 'ok'$$);
select pg_temp.mutar('M40 una función del aparato sin search_path', pg_temp.fl(), ' SET search_path TO ''public'', ''pg_temp''', '', $$(select pg_temp.todas(p.proconfig::text like '%search_path=public, pg_temp%') from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ 'merma')$$);
insert into _r316 (caso, ok) select 'MUT ' || mut || ' → cae', cae from _m316;

-- ── vuelta atrás ──
create temp table _con316 on commit drop as select count(*) as n from public.inv_mermas;
-- @@316R@@
select pg_temp.r('V01 no queda ninguna función de más ni distinta, salvo el candado de lo anotado', not exists (
  (select f, h, acl from _antes316 where f !~ '_inv_conteo_fecha' except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname not in ('_inv_conteo_fecha', '_inv_mermas_candado') except select f, h, acl from _antes316)));
select pg_temp.r('V02 lo anotado queda, sin acceso y con candado', (select count(*) = (select n from _con316) and count(*) > 0 from public.inv_mermas) and not has_table_privilege('authenticated', 'public.inv_mermas', 'select') and pg_temp.probar('delete from public.inv_mermas') = '42501');

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r316;
  if v_mal is null then raise exception '316-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'316-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
