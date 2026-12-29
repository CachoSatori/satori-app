-- 336_pruebas · La hora de la foto como hora de llegada. UNA transacción descartada: siembra facturas, fotos y conteos parecidos a los de
-- prod, guarda lo que da la 304, aplica la 336, corre casos y mutaciones, aplica el rollback y termina en un error que descarta todo.
-- Nunca prod. Se arma con scripts/sql/336_pruebas.py. El tiempo de inv_compras_sincronizar, antes y después, con scripts/sql/336_medir.sh. Resultado: «336-OK …» o «336-FALLAN …». Todo ficticio.
-- Conteos de Barra en p336a, los tres a las 11:00: A (hace 15 días), M (hace 8) y B (ayer).
begin;
create temp table _r336 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _k336 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
grant select on _k336 to anon, authenticated;
create function pg_temp.r(c text, o boolean, d text default null) returns void language sql as $f$ insert into _r336 (caso, ok, detalle) values (c, coalesce(o, false), d) $f$;
create function pg_temp.k(p text) returns uuid language sql stable as $f$ select id from _k336 where k = p $f$;
create function pg_temp.d(p text) returns date language sql stable as $f$ select public._inv_hoy_cr() - case p when 'A' then 15 when 'M' then 8 else 1 end $f$;
-- «M+1 17:00» → esa hora de Costa Rica
create function pg_temp.t(p text) returns timestamptz language sql stable as $f$
  select (pg_temp.d(left(p, 1)) + coalesce(substring(p from '^.([+-]\d+)')::int, 0) + right(p, 5)::time) at time zone 'America/Costa_Rica' $f$;
insert into _k336 (k) values ('OW'), ('CO'), ('MA'), ('SA'), ('E1');
insert into public.locations (id, name) values ('p336a', 'Local Ficticio 336 A'), ('p336b', 'Local Ficticio 336 B'), ('p336v', 'Local Ficticio 336 V'), ('p336h', 'Local Ficticio 336 H');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 336 ' || k)::jsonb from _k336 where k in ('OW', 'CO', 'MA', 'SA');
insert into public.profiles (id, full_name, role) select id, 'Ficticio 336 ' || k, 'salonero' from _k336 where k in ('OW', 'CO', 'MA', 'SA') on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('SA', 'salonero')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k336);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p336a', true), (pg_temp.k('SA'), 'p336a', true);
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('E1'), 'Ficticio 336 cuenta', 'barman', true, 'p336a');
insert into public.fe_ajustes (id, corte_historico, cruce_exacta_auto) values (true, pg_temp.t('A-45 00:00'), false)
  on conflict (id) do update set corte_historico = excluded.corte_historico, cruce_exacta_auto = false;

create function pg_temp.prov(n int) returns void language plpgsql as $f$ begin
  insert into _k336 (k) values ('s' || n);
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) values (pg_temp.k('s' || n), 'Proveedor Ficticio 336-' || n, '3101000336' || lpad(n::text, 2, '0'));
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values ('3101000336' || lpad(n::text, 2, '0'), pg_temp.k('s' || n), true, now());
end $f$;
create function pg_temp.lugar(p_k text, p_local text) returns void language sql as $f$
  insert into _k336 (k) values (p_k);
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) values (pg_temp.k(p_k), p_local, 'barra', 'Lugar ' || p_k, 0, pg_temp.k('OW'), now() - interval '90 days') $f$;
create function pg_temp.prod(p_k text, p_local text default 'p336a', p_prov int default 1) returns void language sql as $f$
  insert into _k336 (k) values (p_k);
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
  values (pg_temp.k(p_k), p_local, 'Producto ' || p_k, 'botella', 'barra', 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner');
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
  select p_local, '3101000336' || lpad(p_prov::text, 2, '0'), public._inv_llave('C-' || p_k, '2413100000000', 'Renglón ' || p_k, public._inv_unidad('Unid', null)), 'C-' || p_k, 'renglon', public._inv_unidad('Unid', null), pg_temp.k(p_k), 1, pg_temp.k('OW'), 'owner' $f$;
create function pg_temp.asig(p_prod text, p_lugar text) returns void language sql as $f$
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select location_id, id, pg_temp.k(p_prod), 0, true, pg_temp.k('OW'), now() - interval '90 days' from public.inv_lugares where id = pg_temp.k(p_lugar) $f$;
-- factura con una línea por producto: «L1:3 L2:4» a ₡1000 la unidad
create function pg_temp.fe(p_k text, n int, p_local text, p_prov int, p_en timestamptz, p_lineas text) returns void language plpgsql as $f$
declare v_t numeric; begin
  insert into _k336 (k) values (p_k);
  select sum(split_part(x, ':', 2)::numeric * 1000) into v_t from unnest(string_to_array(p_lineas, ' ')) x;
  insert into public.fe_comprobantes (id, location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, tipo_cambio,
    total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (pg_temp.k(p_k), p_local, '506010126' || lpad(n::text, 41, '0'), 'factura', '4.4', lpad(n::text, 20, '0'), p_en, '3101000336' || lpad(p_prov::text, 2, '0'), 'Proveedor Ficticio 336-' || p_prov,
    'CRC', 1, v_t, 0, v_t, 'prueba-336/' || n || '.xml', md5('336-' || n) || md5('336b-' || n), 'ok', 'prueba-336', p_en);
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  select pg_temp.k(p_k), o, '2413100000000', 'C-' || split_part(x, ':', 1), 'Renglón ' || split_part(x, ':', 1), q, 'Unid', 1000, q * 1000, q * 1000, 0, q * 1000
    from unnest(string_to_array(p_lineas, ' ')) with ordinality u(x, o), lateral (select split_part(x, ':', 2)::numeric q) y;
end $f$;
-- foto en la Bandeja con su pago. p_clave: la de esa factura
create function pg_temp.foto(p_k text, p_prov int, p_en timestamptz, p_total numeric, p_clave text default null, p_local text default 'p336a', p_pago numeric default null, p_estado text default 'pendiente') returns void language plpgsql as $f$
declare m uuid; begin
  insert into _k336 (k) values (p_k);
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
  values (pg_temp.k('OW'), 'egreso_mercaderia', coalesce(p_pago, p_total), 'Prueba 336 ' || p_k, p_estado, p_local, p_en, pg_temp.k('s' || p_prov)) returning id into m;
  insert into public.documents (id, image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values (pg_temp.k(p_k), 'prueba-336/' || p_k || '.jpg', md5('foto-336-' || p_k), (select c.clave from public.fe_comprobantes c where c.id = pg_temp.k(p_clave)), 'factura',
          jsonb_strip_nulls(jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', p_total)), 'procesado', m, p_en);
end $f$;
-- conteo de un lugar: «L1:3 L2:4»; p_hora = a qué hora se contó (null: no quedó la hora)
create function pg_temp.conteo(p_lugar text, p_f text, p_hora timestamptz, p_lineas text) returns void language plpgsql as $f$ begin
  insert into _k336 (k) values (p_lugar || p_f) on conflict do nothing;
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
  select pg_temp.k(p_lugar || p_f), location_id, 'barra', id, pg_temp.d(p_f), pg_temp.k('E1'), pg_temp.k('OW'), 'completo', 'vigente', pg_temp.t(p_f || ' 11:00'), pg_temp.t(p_f || ' 11:00'), pg_temp.k('CO'), pg_temp.t(p_f || ' 12:00')
    from public.inv_lugares where id = pg_temp.k(p_lugar) on conflict do nothing;
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, contado_en)
  select pg_temp.k(p_lugar || p_f), pg_temp.k(split_part(x, ':', 1)), split_part(x, ':', 2)::numeric, p_hora from unnest(string_to_array(p_lineas, ' ')) x;
end $f$;
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; begin
  perform set_config('request.jwt.claims', case when p_uid is null then '{"role": "anon"}' else json_build_object('sub', p_uid, 'role', 'authenticated')::text end, true);
  if p_uid is null then set local role anon; else set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  if sqlstate like '42%' and sqlstate <> '42501' then raise; end if;
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.sync(p_local text default 'p336a') returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k('OW'), format('public.inv_compras_sincronizar(%L)', p_local)) $f$;
create function pg_temp.lleg(p_quien text default 'OW', p_local text default 'p336a') returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(p_quien), format('public.inv_llegadas_sincronizar(%L)', p_local)) $f$;
create function pg_temp.c(p_a text, p_b text, p_prod text) returns jsonb language sql as $f$
  select e from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), format('public.inv_consumo_real(%L, %L, %L::date, %L::date)', 'p336a', 'barra', pg_temp.d(p_a), pg_temp.d(p_b))) -> 'productos') e where e ->> 'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.n(p_a text, p_b text, p_prod text, p_campo text default 'entro') returns numeric language sql as $f$ select (pg_temp.c(p_a, p_b, p_prod) ->> p_campo)::numeric $f$;
create function pg_temp.s(p_prod text, p_fecha date default null) returns jsonb language sql as $f$
  select e from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(%L, %L, %L::date)', 'p336a', 'barra', coalesce(p_fecha, public._inv_hoy_cr()))) -> 'productos') e where e ->> 'producto_id' = pg_temp.k(p_prod)::text $f$;
-- la hora guardada de una factura, si es la misma en todas sus líneas vigentes («M+1 17:00» se compara con t())
create function pg_temp.h(p_fe text) returns timestamptz language sql as $f$
  select case when count(distinct coalesce(recibido_en, '-infinity')) = 1 then min(recibido_en) end from public.inv_movimientos where fe_comprobante_id = pg_temp.k(p_fe) and estado <> 'reemplazado' $f$;
-- negativos de los siete licores entre dos conteos
create function pg_temp.neg(p_a text, p_b text) returns bigint language sql as $f$ select count(*) from generate_series(1, 7) i where pg_temp.n(p_a, p_b, 'L' || i, 'se_gasto') < 0 $f$;

-- ── datos ──
select pg_temp.prov(1), pg_temp.prov(2), pg_temp.lugar('LA', 'p336a'), pg_temp.lugar('LB', 'p336a');
select pg_temp.prod(p), pg_temp.asig(p, 'LA') from unnest(string_to_array('L1 L2 L3 L4 L5 L6 L7 NO TA DU SF DF CL OL DP MO MD PG EX P2 HN MT KO VI X1 X2', ' ')) p;
select pg_temp.asig('P2', 'LB');
-- la factura de licores: emitida 2 días antes de M, llegó al día siguiente de M
select pg_temp.fe('fL', 1, 'p336a', 1, pg_temp.t('M-2 10:00'), 'L1:3 L2:4 L3:8 L4:3 L5:2 L6:2 L7:1'), pg_temp.foto('dL', 1, pg_temp.t('M+1 17:03'), 23000);
select pg_temp.fe('fNO', 2, 'p336a', 1, pg_temp.t('M 22:00'), 'NO:6'), pg_temp.foto('dNO', 1, pg_temp.t('M 09:00'), 6000);        -- llegó y se contó; la factura salió a la noche
select pg_temp.fe('fTA', 3, 'p336a', 1, pg_temp.t('M 08:00'), 'TA:7'), pg_temp.foto('dTA', 1, pg_temp.t('M 17:00'), 7000);        -- llegó el día del conteo, después de contar
select pg_temp.fe('fDU', 4, 'p336a', 1, pg_temp.t('M-3 08:00'), 'DU:9'), pg_temp.foto('dDU', 1, pg_temp.t('M 17:26'), 9000);      -- la foto es de después: pudo estar contada
select pg_temp.fe('fSF', 5, 'p336a', 1, pg_temp.t('M+2 08:00'), 'SF:11');                                                           -- sin foto
select pg_temp.fe('fDF', 6, 'p336a', 1, pg_temp.t('M-1 08:00'), 'DF:12'), pg_temp.foto('dDF1', 1, pg_temp.t('M+1 08:00'), 12000), pg_temp.foto('dDF2', 1, pg_temp.t('M+2 08:00'), 12000);   -- dos fotos posibles
select pg_temp.fe('fCL', 7, 'p336a', 1, pg_temp.t('M-1 08:00'), 'CL:13'), pg_temp.foto('dCL', 1, pg_temp.t('M+1 09:00'), 13000, 'fCL');           -- por la clave
select pg_temp.fe('fOL', 8, 'p336a', 1, pg_temp.t('M-1 08:00'), 'OL:14'), pg_temp.foto('dOL', 1, pg_temp.t('M+1 09:00'), 14000, 'fOL', 'p336b'); -- la clave calza, pero el pago es del otro local
select pg_temp.fe('fMD', 9, 'p336a', 1, pg_temp.t('M-1 08:00'), 'MD:15'), pg_temp.foto('dMD', 1, pg_temp.t('M+1 09:00'), 50000, 'fMD');           -- la clave calza y el monto no
select pg_temp.fe('fPG', 10, 'p336a', 1, pg_temp.t('M-1 08:00'), 'PG:16'), pg_temp.foto('dPG', 1, pg_temp.t('M+1 09:00'), null, null, 'p336a', 16000);   -- foto sin total: calzó por el pago
select pg_temp.fe('fP2', 11, 'p336a', 1, pg_temp.t('M-1 08:00'), 'P2:17'), pg_temp.foto('dP2', 1, pg_temp.t('M 12:00'), 17000);  -- entre los dos lugares (11:00 y 13:00)
select pg_temp.fe('fHN', 12, 'p336a', 1, pg_temp.t('M-1 08:00'), 'HN:18'), pg_temp.foto('dHN', 1, pg_temp.t('M 09:00'), 18000);  -- conteo sin hora
select pg_temp.fe('fMT', 13, 'p336a', 1, pg_temp.t('M-1 08:00'), 'MT:19'), pg_temp.foto('dMT', 1, pg_temp.t('M+1 09:00'), 19000); -- se contó a la mañana siguiente
select pg_temp.fe('fCO', 14, 'p336a', 1, pg_temp.t('M-1 08:00'), 'KO:21'), pg_temp.foto('dCO', 1, pg_temp.t('M+3 09:00'), 21000); -- número corregido 5 días después
select pg_temp.fe('fVI', 15, 'p336a', 1, pg_temp.t('A-20 08:00'), 'VI:22'), pg_temp.foto('dVI', 1, pg_temp.t('A-19 09:00'), 22000);
select pg_temp.fe('fX1', 16, 'p336a', 2, pg_temp.t('M-2 08:00'), 'X1:1'), pg_temp.fe('fX2', 17, 'p336a', 2, pg_temp.t('M-1 08:00'), 'X2:1');
update public.inv_linea_producto set proveedor = '310100033602' where producto_id in (pg_temp.k('X1'), pg_temp.k('X2'));
-- conteos: con los licores, M sin la mercadería y B con ella
select pg_temp.conteo('LA', f, case when p in ('HN') then null when p = 'MT' and f = 'M' then pg_temp.t('M+1 10:00') when p = 'KO' and f = 'M' then pg_temp.t('M+5 10:00') else pg_temp.t(f || ' 11:00') end, p || ':' || q)
  from unnest(array['A', 'M', 'B']) f, unnest(string_to_array('L1 L2 L3 L4 L5 L6 L7 NO TA DU SF DF CL OL MD PG P2 HN MT KO VI X1 X2', ' ')) p,
       lateral (select case when p ~ '^L\d' then case f when 'A' then 3 when 'M' then 2.75 else 2.5 + split_part(substring('L1:3 L2:4 L3:8 L4:3 L5:2 L6:2 L7:1' from p || ':\d'), ':', 2)::int end else 30 end as q) x;
select pg_temp.conteo('LB', f, pg_temp.t(f || ' 13:00'), 'P2:1') from unnest(array['A', 'M', 'B']) f;
select pg_temp.r('D0 la carga de compras entra completa: 23 líneas de factura', pg_temp.sync() @> '{"insertados": 23, "resultado": "ok"}', pg_temp.sync()::text);

-- @@VOL@@
-- volumen parecido a prod: 1020 facturas, 5400 líneas con regla, 300 productos y 330 fotos (las facturas de los últimos 45 días)
insert into _k336 (k) select 'v' || i from generate_series(1, 300) i union all select 'fv' || i from generate_series(1, 1020) i;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
select pg_temp.k('v' || i), 'p336v', 'Producto V ' || i, 'botella', 'barra', 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner' from generate_series(1, 300) i;
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'p336v', '31010003360' || (1 + i % 2), public._inv_llave('V-' || i, '2413100000000', 'Renglón V' || i, public._inv_unidad('Unid', null)), 'V-' || i, 'renglon', public._inv_unidad('Unid', null), pg_temp.k('v' || i), 1, pg_temp.k('OW'), 'owner' from generate_series(1, 300) i;
insert into public.fe_comprobantes (id, location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
select pg_temp.k('fv' || i), 'p336v', '506010126' || lpad((100000 + i)::text, 41, '0'), 'factura', '4.4', lpad((100000 + i)::text, 20, '0'), now() - make_interval(hours => i * 4), '31010003360' || (1 + i % 2), 'Proveedor Ficticio', 'CRC', 1,
       100000 + i * 137, 0, 100000 + i * 137, 'v336/' || i, md5('v' || i) || md5('w' || i), 'ok', 'prueba-336', now() - make_interval(hours => i * 4) from generate_series(1, 1020) i;
insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
select pg_temp.k('fv' || i), l, '2413100000000', 'V-' || p, 'Renglón V' || p, 1 + l, 'Unid', 100, 100 * (1 + l), 100 * (1 + l), 0, 100 * (1 + l)
  from generate_series(1, 1020) i, generate_series(1, 5 + (i % 10 < 3)::int) l, lateral (select 1 + ((i * 7 + l * 2 * 13) / 2 * 2 + i % 2 + 299) % 300 as p) x;
insert into public.cash_movements (id, created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
select md5('mv336' || i)::uuid, pg_temp.k('OW'), 'egreso_mercaderia', 100000 + i * 137, 'V336', 'pendiente', 'p336v', now() - make_interval(hours => i * 4 - 20), pg_temp.k('s' || (1 + i % 2)) from generate_series(1, 330) i;
insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
select 'v336/' || i, md5('dv' || i), '506010126' || lpad((100000 + i)::text, 41, '0'), 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', 100000 + i * 137), 'procesado', md5('mv336' || i)::uuid, now() - make_interval(hours => i * 4 - 20) from generate_series(1, 330) i;
analyze;
-- @@/VOL@@
-- @@FIN SIEMBRA@@
create temp table _ms (k text primary key, v numeric) on commit drop;
create function pg_temp.ms(p_k text, p_sql text) returns jsonb language plpgsql as $f$ declare t timestamptz := clock_timestamp(); j jsonb; begin
  execute 'select ' || p_sql into j; insert into _ms values (p_k, round(extract(epoch from clock_timestamp() - t) * 1000)); return j; end $f$;

-- lo que dice de plata cada función, y el libro entero sin recibido_en
create function pg_temp.plata() returns text language sql as $f$
  select md5(concat_ws('|', pg_temp.como(pg_temp.k('OW'), $$public.inv_costos('p336a')$$), pg_temp.como(pg_temp.k('OW'), $$public.inv_avisos_precio('p336a', 0)$$),
    (select string_agg(p.id || ':' || public._inv_costo_referencia(p.id), ',' order by p.id) from public.inv_productos p where p.location_id = 'p336a'),
    (select string_agg((to_jsonb(m) - 'recibido_en')::text, ',' order by m.id) from public.inv_movimientos m where m.location_id = 'p336a'))) $f$;
create function pg_temp.meses() returns text language sql as $f$
  select string_agg(mes || '=' || t, ' ' order by mes) from (select to_char(fecha, 'YYYY-MM') mes, sum(cantidad * costo_crc) t from public.inv_movimientos where estado = 'vigente' and location_id like 'p336%' group by 1) x $f$;
create function pg_temp.caja() returns text language sql as $f$ select md5(string_agg(m::text, '|' order by m.id)) from public.cash_movements m $f$;
create temp table _antes on commit drop as select pg_temp.plata() plata, pg_temp.meses() meses, pg_temp.caja() caja, pg_temp.neg('M', 'B') neg,
  pg_temp.como(pg_temp.k('OW'), format('public.inv_consumo_real(%L, %L, %L::date, %L::date)', 'p336a', 'barra', pg_temp.d('M'), pg_temp.d('B'))) cons,
  pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(%L, %L, %L::date)', 'p336a', 'barra', pg_temp.d('M') + 6)) stk, pg_temp.n('M', 'B', 'NO') noche;
create temp table _md5 on commit drop as select md5(prosrc) h from pg_proc where proname = 'inv_compras_sincronizar';

-- @@336@@

-- ── al aplicarla ──
create function pg_temp.sin_nuevo(j jsonb) returns jsonb language sql as $f$
  select jsonb_set(j, '{productos}', (select jsonb_agg(e - array['llego_por_foto', 'llego_sin_confirmar', 'duda_desde', 'duda_hasta', 'movio_desde', 'movio_hasta'] order by o) from jsonb_array_elements(j -> 'productos') with ordinality x(e, o))) $f$;
create function pg_temp.igual() returns boolean language sql as $f$
  select pg_temp.sin_nuevo(pg_temp.como(pg_temp.k('OW'), format('public.inv_consumo_real(%L, %L, %L::date, %L::date)', 'p336a', 'barra', pg_temp.d('M'), pg_temp.d('B')))) = a.cons
     and pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(%L, %L, %L::date)', 'p336a', 'barra', pg_temp.d('M') + 6)) = a.stk from _antes a $f$;
select pg_temp.r('A1 antes: la factura de licores da negativo en los siete, y la que llegó de mañana entra otra vez', (select neg = 7 and noche = 6 from _antes), (select neg || ' · ' || noche from _antes));
select pg_temp.r('A2 al aplicarla, consumo y stock dan lo mismo que la 304', pg_temp.igual());
select pg_temp.r('A3 con facturas de antes de ese día, sincronizar no cambia nada', pg_temp.lleg() @> '{"cambios": 0, "ocupado": false}' and pg_temp.igual(), pg_temp.lleg()::text);
select pg_temp.r('A4 inv_compras_sincronizar, byte a byte igual', (select h from _md5) = (select md5(prosrc) from pg_proc where proname = 'inv_compras_sincronizar'));

-- ── el relleno: correr la fecha para atrás (como el script aparte) ──
update public.inv_llegada_desde set desde = pg_temp.d('A') - 10 where location_id = 'p336a';
select pg_temp.r('B1 sincroniza y la segunda vez no cambia nada', (pg_temp.lleg('CO') ->> 'cambios')::int > 0 and pg_temp.lleg('MA') @> '{"cambios": 0}');
select pg_temp.r('B2 licores: los siete quedan con la hora de la foto y ninguno da negativo, ni antes ni después', pg_temp.h('fL') = pg_temp.t('M+1 17:03') and pg_temp.neg('M', 'B') = 0 and pg_temp.neg('A', 'M') = 0
  and pg_temp.n('A', 'M', 'L1') = 0 and pg_temp.n('M', 'B', 'L1') = 3 and pg_temp.n('M', 'B', 'L1', 'se_gasto') = 0.25, pg_temp.c('M', 'B', 'L1')::text);
select pg_temp.r('B3 llegó la mañana del conteo y la factura salió a la noche: entra antes del conteo, una sola vez', pg_temp.n('A', 'M', 'NO') = 6 and pg_temp.n('M', 'B', 'NO') = 0);
select pg_temp.r('B4 llegó ese día después de contar: entra después', pg_temp.n('A', 'M', 'TA') = 0 and pg_temp.n('M', 'B', 'TA') = 7);
select pg_temp.r('B5 sin foto: por la fecha de la factura, «sin confirmar»', pg_temp.h('fSF') is null and pg_temp.c('M', 'B', 'SF') @> '{"entro": 11, "llego_por_foto": 0, "llego_sin_confirmar": 1, "duda_desde": 0}' and pg_temp.c('M', 'B', 'L1') @> '{"llego_por_foto": 1, "llego_sin_confirmar": 0}');
select pg_temp.r('B6 el conteo cayó entre la factura y la foto: se avisa en los dos períodos; con foto antes del conteo, no', pg_temp.n('M', 'B', 'DU', 'duda_desde') = 9 and pg_temp.n('A', 'M', 'DU', 'duda_hasta') = 9 and pg_temp.n('M', 'B', 'DU', 'duda_hasta') = 0
  and pg_temp.n('A', 'M', 'NO', 'duda_hasta') = 0 and pg_temp.n('M', 'B', 'SF', 'duda_desde') = 0, pg_temp.c('A', 'M', 'DU')::text);
select pg_temp.r('B6b la foto cambió la compra de período: se dice cuánto, en los dos', pg_temp.n('A', 'M', 'NO', 'movio_hasta') = 6 and pg_temp.n('M', 'B', 'NO', 'movio_desde') = 6 and pg_temp.n('M', 'B', 'NO', 'movio_hasta') = 0
  and pg_temp.n('M', 'B', 'L1', 'movio_desde') = 0 and pg_temp.n('M', 'B', 'SF', 'movio_desde') = 0, pg_temp.c('M', 'B', 'NO')::text);
select pg_temp.r('B7 fotos dudosas no confirman: dos posibles, monto distinto, calzada por el pago, pago de otro local', pg_temp.h('fDF') is null and pg_temp.h('fMD') is null and pg_temp.h('fPG') is null and pg_temp.h('fOL') is null,
  concat_ws(' · ', pg_temp.h('fDF'), pg_temp.h('fMD'), pg_temp.h('fPG'), pg_temp.h('fOL')));
select pg_temp.r('B8 por la clave confirma', pg_temp.h('fCL') = pg_temp.t('M+1 09:00'));
select pg_temp.r('B9 en dos lugares vale el último que se contó (13:00): la foto de las 12:00 ya estaba', pg_temp.n('A', 'M', 'P2') = 17 and pg_temp.n('M', 'B', 'P2') = 0);
select pg_temp.r('B10 conteo sin hora: por día (la del día del conteo entra después)', pg_temp.n('A', 'M', 'HN') = 0 and pg_temp.n('M', 'B', 'HN') = 18);
select pg_temp.r('B11 contado a la mañana siguiente: lo que llegó antes de contar ya estaba', pg_temp.n('A', 'M', 'MT') = 19 and pg_temp.n('M', 'B', 'MT') = 0);
select pg_temp.r('B12 un número corregido 5 días después no corre el conteo: vale hasta el fin del día siguiente', pg_temp.n('A', 'M', 'KO') = 0 and pg_temp.n('M', 'B', 'KO') = 21);
select pg_temp.r('B13 una factura de antes de la fecha de arranque queda sin confirmar', pg_temp.h('fVI') is null);
-- cada compra está una sola vez: entre A y M, entre M y B, o en el stock después de B
create function pg_temp.una_vez() returns text language sql as $f$
  select string_agg(p, ' ') from unnest(string_to_array('L1 L2 L3 L4 L5 L6 L7 NO TA DU SF DF CL OL MD PG P2 HN MT KO X1 X2', ' ')) p
   where coalesce(pg_temp.n('A', 'M', p), 0) + coalesce(pg_temp.n('M', 'B', p), 0) + coalesce((pg_temp.s(p) ->> 'flujos')::numeric, 0)
         is distinct from (select sum(cantidad) from public.inv_movimientos where producto_id = pg_temp.k(p) and estado = 'vigente') $f$;
select pg_temp.r('C1 ninguna compra dos veces ni desaparecida (22 productos, tres tramos)', pg_temp.una_vez() is null, pg_temp.una_vez());
select pg_temp.r('C2 el consumo de A a B es la suma de los dos tramos', not exists (select 1 from unnest(string_to_array('L1 L3 NO TA DU SF P2 HN MT KO', ' ')) p where pg_temp.n('A', 'B', p) <> pg_temp.n('A', 'M', p) + pg_temp.n('M', 'B', p)));
select pg_temp.r('C3 plata: costos, avisos, referencia y el libro entero (sin la columna) no cambian', pg_temp.plata() = (select plata from _antes));
select pg_temp.r('C4 compras por mes, iguales; caja intacta', pg_temp.meses() = (select meses from _antes) and pg_temp.caja() = (select caja from _antes), pg_temp.meses());
-- stock: conteo de B sacado; el ancla es M
create function pg_temp.stk_m(p text) returns jsonb language sql as $f$ select pg_temp.s(p, pg_temp.d('M') + 6) $f$;
select pg_temp.r('S1 stock desde M: licores 2,75 + 3; la que ya estaba contada no suma; la de la tarde sí; sin hora, por día',
  (pg_temp.stk_m('L1') ->> 'stock')::numeric = 5.75 and (pg_temp.stk_m('NO') ->> 'flujos')::numeric = 0 and (pg_temp.stk_m('TA') ->> 'flujos')::numeric = 7 and (pg_temp.stk_m('P2') ->> 'flujos')::numeric = 0
  and (pg_temp.stk_m('HN') ->> 'flujos')::numeric = 18 and (pg_temp.stk_m('KO') ->> 'flujos')::numeric = 21, pg_temp.stk_m('L1')::text);
select pg_temp.r('S2 stock a una fecha anterior a la foto: todavía no llegó', (pg_temp.s('L1', pg_temp.d('M')) ->> 'flujos')::numeric = 0 and (pg_temp.s('L1', pg_temp.d('M') + 1) ->> 'flujos')::numeric = 3);

-- ── fotos que van y vienen ──
select pg_temp.foto('dX', 2, pg_temp.t('M+2 15:00'), 1000);   -- llega después de cargada la compra; calza con X1 y con X2
select pg_temp.r('F1 una foto que calza con dos facturas no confirma ninguna', pg_temp.lleg() ? 'cambios' and pg_temp.h('fX1') is null and pg_temp.h('fX2') is null);
select pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_resolver(%L::uuid, %L, %L::uuid, 0, null)', pg_temp.k('fX1'), 'elegir', pg_temp.k('dX')));
select pg_temp.r('F2 elegida a mano, confirma esa', pg_temp.lleg() @> '{"cambios": 1}' and pg_temp.h('fX1') = pg_temp.t('M+2 15:00') and pg_temp.h('fX2') is null);
update public.fe_cruces set vigente = false, reemplazado_en = now() where comprobante_id = pg_temp.k('fX1') and vigente;
select pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_resolver(%L::uuid, %L, %L::uuid, 0, null)', pg_temp.k('fX2'), 'elegir', pg_temp.k('dX')));
select pg_temp.r('F3 pasada a la otra factura: una se confirma y la otra deja de estarlo', pg_temp.lleg() @> '{"cambios": 2}' and pg_temp.h('fX1') is null and pg_temp.h('fX2') = pg_temp.t('M+2 15:00'));
delete from public.documents where id = pg_temp.k('dX');
select pg_temp.r('F4 borrada en Caja: vuelve a «sin confirmar» y a la fecha de la factura', pg_temp.lleg() @> '{"cambios": 1}' and pg_temp.h('fX2') is null and pg_temp.n('A', 'M', 'X2') = 1);
delete from public.documents where id = pg_temp.k('dDF2');
select pg_temp.r('F5 de dos fotos se borra una: la que queda confirma', pg_temp.lleg() @> '{"cambios": 1}' and pg_temp.h('fDF') = pg_temp.t('M+1 08:00'));
select pg_temp.r('F6 después de todo, cada compra sigue una sola vez y la plata igual', pg_temp.una_vez() is null and pg_temp.meses() = (select meses from _antes), pg_temp.una_vez());

-- ── una hora confirmada: con qué se queda y con qué se pierde ──
-- En un local aparte. Tres facturas confirmadas: NA por cédula, total y fecha · NK por su clave · NM elegida a mano. Y PT, de otro proveedor, sin foto.
select pg_temp.prov(3), pg_temp.prov(4);
select pg_temp.prod('NA', 'p336h', 3), pg_temp.prod('NK', 'p336h', 3), pg_temp.prod('NM', 'p336h', 3), pg_temp.prod('PT', 'p336h', 3);
select pg_temp.fe('fNA', 31, 'p336h', 3, pg_temp.t('M+1 08:00'), 'NA:50'), pg_temp.foto('dNA', 3, pg_temp.t('M+2 09:00'), 50000, null, 'p336h');
select pg_temp.fe('fNK', 32, 'p336h', 3, pg_temp.t('M+1 08:00'), 'NK:70'), pg_temp.foto('dNK', 3, pg_temp.t('M+2 10:00'), 70000, 'fNK', 'p336h');
select pg_temp.fe('fNM', 33, 'p336h', 3, pg_temp.t('M+1 08:00'), 'NM:90'), pg_temp.foto('dNM', 3, pg_temp.t('M+2 11:00'), 90000, null, 'p336h');
select pg_temp.fe('fPT', 34, 'p336h', 3, pg_temp.t('M+1 08:00'), 'PT:20');
create function pg_temp.elegir(p_fe text, p_doc text) returns void language plpgsql as $f$ declare j jsonb; begin
  j := pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_resolver(%L::uuid, %L, %L::uuid, 0, null)', pg_temp.k(p_fe), 'elegir', pg_temp.k(p_doc)));
  if j ? 'error' then raise exception 'elegir: %', j; end if; end $f$;
create function pg_temp.nc(p_fe text, p_total numeric) returns void language plpgsql as $f$ declare i uuid; begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
    xml_path, xml_sha256, estado_parseo, fuente, recibido_en, ref_clave)
  select location_id, '9' || right(clave, 49), 'nota_credito', '4.4', '9' || right(consecutivo, 19), pg_temp.t('M+3 08:00'), emisor_cedula, emisor_nombre, 'CRC', 1, p_total, 0, p_total, 'prueba-336/nc-' || p_fe, md5(p_fe) || md5('nc' || p_fe), 'ok',
    'prueba-336', pg_temp.t('M+3 08:00'), clave from public.fe_comprobantes where id = pg_temp.k(p_fe) returning id into i;
  insert into public.fe_referencias (comprobante_id, orden, codigo, numero) select i, 1, '03', clave from public.fe_comprobantes where id = pg_temp.k(p_fe) on conflict do nothing; end $f$;
select pg_temp.elegir('fNM', 'dNM'), pg_temp.sync('p336h'), pg_temp.lleg('OW', 'p336h');
create function pg_temp.estado(p_fe text) returns text language sql as $f$
  select concat_ws('/', e ->> 'estado', e ->> 'metodo') from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), 'public.fe_conciliacion(''p336h'', 400)') -> 'comprobantes') e where e ->> 'id' = pg_temp.k(p_fe)::text $f$;
select pg_temp.r('H0 las tres confirmadas, cada una por su camino', pg_temp.h('fNA') = pg_temp.t('M+2 09:00') and pg_temp.h('fNK') = pg_temp.t('M+2 10:00') and pg_temp.h('fNM') = pg_temp.t('M+2 11:00')
  and pg_temp.estado('fNA') = 'conciliada/cedula_total_fecha' and pg_temp.estado('fNK') = 'conciliada/clave' and pg_temp.estado('fNM') = 'conciliada/manual', concat_ws(' ', pg_temp.estado('fNA'), pg_temp.estado('fNK'), pg_temp.estado('fNM')));
-- hace algo, sincroniza, dice «estado del cruce → queda | se pierde | cambia» y lo deshace. p_antes = false: como si nunca se hubiera confirmado
create function pg_temp.tras(p_fe text, p_sql text, p_antes boolean default true) returns text language plpgsql as $f$ declare v text; h0 timestamptz := pg_temp.h(p_fe); h1 timestamptz; begin
  begin
    if not p_antes then update public.inv_movimientos set recibido_en = null where fe_comprobante_id = pg_temp.k(p_fe); end if;
    execute p_sql; perform pg_temp.lleg('OW', 'p336h'); h1 := pg_temp.h(p_fe);
    v := pg_temp.estado(p_fe) || ' → ' || case when h1 is null then 'se pierde' when h1 = h0 then 'queda' else 'cambia' end;
    raise exception 'deshacer';
  exception when others then if sqlerrm <> 'deshacer' then raise; end if; end;
  return v; end $f$;
create temp table _h (n int, fe text, que text, sql text, espera text, antes boolean default true) on commit drop;
insert into _h values
  (1, 'fNK', 'nota de crédito parcial, por la clave', $$select pg_temp.nc('fNK', 30000)$$, 'montos_distintos/clave → queda'),
  (2, 'fNM', 'nota de crédito parcial, a mano', $$select pg_temp.nc('fNM', 30000)$$, 'montos_distintos/manual → queda'),
  (3, 'fNA', 'nota de crédito parcial: el cruce suelta la foto', $$select pg_temp.nc('fNA', 20000)$$, 'espera_recepcion → queda'),
  (4, 'fNK', 'nota de crédito por el total', $$select pg_temp.nc('fNK', 70000)$$, 'anulada_nc/clave → queda'),
  (5, 'fNK', 'segunda foto con la misma clave', $$select pg_temp.foto('d2', 3, pg_temp.t('M+4 09:00'), 70000, 'fNK', 'p336h')$$, 'para_revisar → queda'),
  (6, 'fNA', 'otra foto parecida', $$select pg_temp.foto('d2', 3, pg_temp.t('M+4 09:00'), 50000, null, 'p336h')$$, 'para_revisar → queda'),
  (7, 'fNA', 'otra factura parecida', $$select pg_temp.fe('f2', 35, 'p336h', 3, pg_temp.t('M+1 08:00'), 'PT:50')$$, 'para_revisar → queda'),
  (8, 'fNK', 'el monto leído en la foto se corrige y ya no calza', $$update public.documents set raw_json = raw_json || '{"total": 1}' where id = pg_temp.k('dNK')$$, 'conciliada/clave → queda'),
  (9, 'fNA', 'pasa a otra empresa', $$insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, por, rol, vigente) values (pg_temp.k('fNA'), 'otra_empresa', 'p336h', pg_temp.k('OW'), 'owner', true)$$, 'excluida → queda'),
  (10, 'fNA', 'se borra la foto', $$delete from public.documents where id = pg_temp.k('dNA')$$, 'espera_recepcion → se pierde'),
  (11, 'fNM', 'se borra la foto elegida a mano', $$delete from public.documents where id = pg_temp.k('dNM')$$, 'para_revisar/manual → se pierde'),
  (12, 'fNK', 'se descarta la foto', $$update public.documents set estado = 'descartado' where id = pg_temp.k('dNK')$$, 'espera_recepcion → se pierde'),
  (13, 'fNA', 'la foto deja de ser una factura', $$update public.documents set tipo = 'proforma', raw_json = raw_json || '{"tipo": "proforma"}' where id = pg_temp.k('dNA')$$, 'espera_recepcion → se pierde'),
  (14, 'fNA', 'el pago de la foto pasa a otro proveedor', $$update public.cash_movements set supplier_id = pg_temp.k('s4') where id = (select linked_movement_id from public.documents where id = pg_temp.k('dNA'))$$, 'espera_recepcion → se pierde'),
  (15, 'fNK', 'el pago de la foto pasa a otro local', $$update public.cash_movements set location_id = 'p336b' where id = (select linked_movement_id from public.documents where id = pg_temp.k('dNK'))$$, 'conciliada/clave → se pierde'),
  (16, 'fNA', 'una persona pasa la foto a otra factura', $$select pg_temp.elegir('fPT', 'dNA')$$, 'espera_recepcion → se pierde'),
  (17, 'fNM', 'una persona elige otra foto que calza', $$select pg_temp.foto('d2', 3, pg_temp.t('M+4 09:00'), 90000, null, 'p336h'), pg_temp.elegir('fNM', 'd2')$$, 'conciliada/manual → cambia'),
  (18, 'fNM', 'una persona elige otra foto con otro monto', $$select pg_temp.foto('d2', 3, pg_temp.t('M+4 09:00'), 40000, null, 'p336h'), pg_temp.elegir('fNM', 'd2')$$, 'montos_distintos/manual → se pierde'),
  (19, 'fNM', 'deshace la unión y ya no calza sola', $$select pg_temp.nc('fNM', 30000), pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_deshacer(%L::uuid, null)', pg_temp.k('fNM')))$$, 'espera_recepcion → se pierde'),
  (20, 'fNA', 'descarta la factura («no hay recepción»)', $$select pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_resolver(%L::uuid, %L, null, 0, %L)', pg_temp.k('fNA'), 'descartar', 'no llegó'))$$, 'descartada/manual → se pierde');
insert into _h values
  (21, 'fNK', 'nota de crédito llegada antes de la primera vez', $$select pg_temp.nc('fNK', 30000)$$, 'montos_distintos/clave → queda', false),
  (22, 'fNK', 'dos fotos con la clave desde el principio: la más vieja', $$select pg_temp.foto('d2', 3, pg_temp.t('M+4 09:00'), 70000, 'fNK', 'p336h')$$, 'para_revisar → queda', false),
  (23, 'fNK', 'dos fotos con la clave y la más vieja, subida después', $$select pg_temp.foto('d2', 3, pg_temp.t('M+1 09:00'), 70000, 'fNK', 'p336h')$$, 'para_revisar → cambia', true),
  (24, 'fNA', 'dos fotos parecidas desde el principio: ninguna', $$select pg_temp.foto('d2', 3, pg_temp.t('M+4 09:00'), 50000, null, 'p336h')$$, 'para_revisar → se pierde', false),
  (25, 'fNK', 'dos fotos con la clave y se borra la vieja: la que queda', $$select pg_temp.foto('d2', 3, pg_temp.t('M+4 09:00'), 70000, 'fNK', 'p336h'); delete from public.documents where id = pg_temp.k('dNK')$$, 'conciliada/clave → cambia', true),
  (26, 'fNK', 'calzaba por la clave y una persona elige otra foto, con otro monto', $$select pg_temp.foto('d2', 3, pg_temp.t('M+4 09:00'), 40000, null, 'p336h'), pg_temp.elegir('fNK', 'd2')$$, 'montos_distintos/manual → se pierde', true);
select pg_temp.r('H' || n || ' ' || que, pg_temp.tras(fe, sql, antes) = espera, pg_temp.tras(fe, sql, antes) || ' (se esperaba ' || espera || ')') from _h order by n;
create function pg_temp.hh(p_n int) returns boolean language sql as $f$ select pg_temp.tras(fe, sql, antes) = espera from _h where n = p_n $f$;

-- ── una línea que cambia de regla nace con la llegada de su factura ──
create function pg_temp.regla() returns boolean language plpgsql as $f$ begin
  update public.inv_linea_producto set vigente = false, reemplazado_en = now() where producto_id = pg_temp.k('CL') and vigente;
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
  select location_id, proveedor, llave, codigo_comercial, detalle_norm, unidad, producto_id, 2, creado_por, creado_rol from public.inv_linea_producto where producto_id = pg_temp.k('CL') limit 1;
  perform pg_temp.sync();
  return (select count(*) = 1 and min(recibido_en) = pg_temp.t('M+1 09:00') and min(cantidad) = 26 from public.inv_movimientos where fe_comprobante_id = pg_temp.k('fCL') and estado = 'vigente');
end $f$;
create function pg_temp.regla_d() returns boolean language plpgsql as $f$ declare v boolean; begin begin v := pg_temp.regla(); raise exception 'deshacer'; exception when others then if sqlerrm <> 'deshacer' then raise; end if; end; return v; end $f$;
select pg_temp.r('G1 cambia la regla: la compra nueva ya sale «por la foto»', pg_temp.regla_d());

-- ── permisos, locales y candados ──
select pg_temp.r('P1 anon y salonero no; el manager, solo su local', pg_temp.lleg('nadie') ->> 'error' like '42501%' and pg_temp.lleg('SA') ->> 'error' like '42501%' and pg_temp.lleg('MA', 'p336b') ->> 'error' like '42501%' and pg_temp.lleg('MA') ->> 'resultado' = 'ok', pg_temp.lleg('nadie')::text);
select pg_temp.r('P2 lo interno y la tabla, cerrados', not has_function_privilege('authenticated', 'public._inv_llegadas(jsonb,text)', 'execute') and not has_function_privilege('anon', 'public.inv_llegadas_sincronizar(text)', 'execute')
  and not has_table_privilege('authenticated', 'public.inv_llegada_desde', 'select') and (select relrowsecurity from pg_class where oid = 'public.inv_llegada_desde'::regclass));
create function pg_temp.toca(p_set text, p_cual text default 'fL') returns text language plpgsql as $f$ begin
  begin execute format('update public.inv_movimientos set %s where fe_comprobante_id = %L', p_set, pg_temp.k(p_cual)); raise exception 'PASO'; exception when others then return case when sqlerrm = 'PASO' then 'pasa' else sqlstate end; end; end $f$;
select pg_temp.r('P3 el candado del libro: la llegada sola pasa; con cantidad, costo o fecha, no', pg_temp.toca('recibido_en = now()') = 'pasa' and pg_temp.toca('recibido_en = now(), cantidad = 1') = '42501' and pg_temp.toca('fecha = fecha + 1') = '42501'
  and pg_temp.toca('recibido_en = now(), costo_unitario = 1') = '42501' and pg_temp.toca('recibido_en = now(), fecha = fecha + 1') = '42501' and pg_temp.toca('estado = ''a_confirmar''') = 'pasa');
insert into public.inv_llegada_desde values ('p336b', pg_temp.d('A')) on conflict do nothing;
select pg_temp.r('P4 otro local, sin tocar', not exists (select 1 from public.inv_movimientos where location_id not in ('p336a', 'p336h') and origen = 'fe' and recibido_en is not null));

-- ── vuelta atrás del relleno: la fecha a hoy y sincronizar ──
create function pg_temp.vuelta() returns boolean language plpgsql as $f$ declare v boolean; begin
  begin update public.inv_llegada_desde set desde = public._inv_hoy_cr() where location_id = 'p336a'; perform pg_temp.lleg();
    v := pg_temp.igual() and not exists (select 1 from public.inv_movimientos where origen = 'fe' and location_id = 'p336a' and recibido_en is not null); raise exception 'deshacer';
  exception when others then if sqlerrm <> 'deshacer' then raise; end if; end; return v; end $f$;
select pg_temp.r('V1 volver la fecha a hoy deja todo como antes del relleno', pg_temp.vuelta());

-- @@VOL@@
select pg_temp.sync('p336v');
analyze public.inv_movimientos;   -- sin esto, la tabla recién llenada en la misma transacción a veces se recorre entera por cada línea
select pg_temp.ms('repetida 336', $$pg_temp.sync('p336v')$$);
select pg_temp.r('T1 volumen: 5406 compras cargadas', (select count(*) between 5000 and 5500 from public.inv_movimientos where location_id = 'p336v' and estado in ('vigente', 'a_confirmar')), (select count(*)::text from public.inv_movimientos where location_id = 'p336v'));
delete from public.inv_llegada_desde where location_id = 'p336v';
select pg_temp.ms('llegadas, relleno', $$pg_temp.lleg('OW', 'p336v')$$);
select pg_temp.ms('llegadas, sin cambios', $$pg_temp.lleg('OW', 'p336v')$$);
select pg_temp.ms('repetida 336 con llegadas', $$pg_temp.sync('p336v')$$);
select pg_temp.r('T2 un local sin fila mira todas; con volumen, llegadas < 4 s', (select count(*) > 1000 from public.inv_movimientos where location_id = 'p336v' and recibido_en is not null) and (select max(v) < 4000 from _ms where k like 'llegadas%'), (select count(*)::text from public.inv_movimientos where location_id = 'p336v' and recibido_en is not null));
-- @@/VOL@@

-- ── mutaciones: cada una se deshace sola ──
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean; begin
  begin execute 'select (' || p_chequeo || ')' into v_ok; raise exception '%', case when v_ok then 'SANO' else 'sin mutar no se cumple' end;
  exception when others then if sqlerrm <> 'SANO' then perform pg_temp.r('MUT ' || p_nombre, false, sqlerrm); return; end if; end;
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'se cumple igual' else 'MUT:cae' end;
  exception when others then perform pg_temp.r('MUT ' || p_nombre || ' → cae', sqlerrm = 'MUT:cae', sqlerrm); end;
end $f$;
\set CR 'public.inv_consumo_real(text,text,date,date)'
\set ST 'public.inv_stock(text,text,date)'
\set LL 'public._inv_llegadas(jsonb,text)'
\set SY 'public.inv_llegadas_sincronizar(text)'
\set CA 'public._inv_movimientos_solo_estado()'
select pg_temp.mutar('M1 el consumo ignora la llegada al empezar', :'CR', 'else m.recibido_en >= coalesce(mom.a', 'else m.fecha >= v_a or m.recibido_en < coalesce(mom.a', $$pg_temp.una_vez() is null$$);
select pg_temp.mutar('M2 compara por día y no por hora', :'CR', 'else m.recibido_en < coalesce(mom.b, ', 'else m.recibido_en < coalesce(null, ', $$pg_temp.n('A', 'M', 'NO') = 6$$);
select pg_temp.mutar('M3 toma el primer lugar contado, no el último', :'CR', 'max(greatest((v_b::timestamp', 'min(greatest((v_b::timestamp', $$pg_temp.n('A', 'M', 'P2') = 17$$);
select pg_temp.mutar('M4 sin tope para un número corregido después', :'CR', '((v_b + 2)::timestamp', '((v_b + 20)::timestamp', $$pg_temp.n('A', 'M', 'KO') = 0$$);
select pg_temp.mutar('M5 un conteo sin hora toma el fin del día siguiente', :'CR', $$least(coalesce(lin.contado_en, v_b::timestamp at time zone 'America/Costa_Rica'), $$, 'least(lin.contado_en, ', $$pg_temp.n('A', 'M', 'HN') = 0$$);
select pg_temp.mutar('M6 no avisa lo que pudo estar contado', :'CR', 'not m.antes_b and m.fact_b', 'false', $$pg_temp.n('A', 'M', 'DU', 'duda_hasta') = 9$$);
select pg_temp.mutar('M7 el stock ignora la hora del conteo', :'ST', 'm.recibido_en >= b.momento', $$m.recibido_en >= (b.ancla::timestamp at time zone 'America/Costa_Rica')$$, $$(pg_temp.stk_m('NO') ->> 'flujos')::numeric = 0$$);
select pg_temp.mutar('M8 el stock ignora la foto', :'ST', 'case when m.recibido_en is null then', 'case when true then', $$(pg_temp.stk_m('L1') ->> 'stock')::numeric = 5.75$$);
-- las de abajo vuelven a sincronizar con la función rota
create function pg_temp.sinc_h(p_fe text) returns timestamptz language plpgsql as $f$ begin perform pg_temp.lleg(); return pg_temp.h(p_fe); end $f$;
select pg_temp.mutar('M9 cualquier monto confirma', :'LL', 'and abs(c.total_recepcion - c.total) <= c.margen', '', $$pg_temp.sinc_h('fMD') is null$$);
select pg_temp.mutar('M10 la que calzó por el pago confirma', :'LL', $$c.monto_fuente = 'foto' or$$, 'true or', $$pg_temp.sinc_h('fPG') is null$$);
select pg_temp.mutar('M11 la foto de otro local confirma', :'LL', 'and (cm.id is null or cm.location_id = p_local)', '', $$pg_temp.sinc_h('fOL') is null$$);
select pg_temp.mutar('M18 la nota de crédito desconfirma (la primera vez)', :'LL', $$or c.estado = 'montos_distintos' and$$, 'or false and', $$pg_temp.hh(21)$$);
select pg_temp.mutar('M19 lo confirmado no se guarda', :'LL', $$where ya.id = c.id and$$, 'where false and', $$pg_temp.hh(3)$$);
select pg_temp.mutar('M20 dos fotos con la clave: ninguna', :'LL', $$where c.estado = 'para_revisar' and p.clave$$, 'where false and p.clave', $$pg_temp.hh(22)$$);
select pg_temp.mutar('M21 dos fotos con la clave: la más nueva', :'LL', $$min(p.created_at) from foto p
      where c.estado = 'para_revisar'$$, $$max(p.created_at) from foto p
      where c.estado = 'para_revisar'$$, $$pg_temp.hh(5)$$);
select pg_temp.mutar('M22 una foto borrada sigue confirmando', :'LL', $$from foto p where p.created_at = ya.hora$$, $$from (select ya.hora as created_at, gen_random_uuid() as id, 1 as facturas, ''::text as clave) p where p.created_at = ya.hora$$, $$pg_temp.hh(10)$$);
select pg_temp.mutar('M23 una foto descartada sigue confirmando', :'LL', $$(d.estado = 'nuevo' or (d.estado = 'procesado' and d.linked_movement_id is not null))$$, 'true', $$pg_temp.hh(12)$$);
select pg_temp.mutar('M24 una foto que ya no es factura sigue confirmando', :'LL', $$and coalesce(nullif(e.v ->> 'tipo', ''), d.tipo, 'factura') = 'factura'$$, '', $$pg_temp.hh(13)$$);
select pg_temp.mutar('M25 no mira que el pago pasó a otro proveedor', :'LL', 'and rec.cedula <> c.emisor', 'and false', $$pg_temp.hh(14)$$);
select pg_temp.mutar('M26 no mira que la tomó otra factura', :'LL', '< p.facturas', '< 99', $$pg_temp.hh(16)$$);
select pg_temp.mutar('M27 no mira que eligieron otra foto', :'LL', '(c.document_id is null or c.document_id = p.id', '(true', $$pg_temp.hh(26)$$);
select pg_temp.mutar('M28 no mira que deshicieron la unión', :'LL', 'and not x.vigente', 'and false', $$pg_temp.hh(19)$$);
select pg_temp.mutar('M29 no mira que descartaron la factura', :'LL', $$and c.estado <> 'descartada'$$, '', $$pg_temp.hh(20)$$);
select pg_temp.mutar('M30 no avisa la compra que cambió de período', :'CR', 'm.antes_b and m.fecha_tras_b', 'false', $$pg_temp.n('A', 'M', 'NO', 'movio_hasta') = 6$$);
select pg_temp.mutar('M12 una foto que se va no desconfirma', :'SY', 'm.recibido_en is not null or x.llego is not null', 'x.llego is not null', $$pg_temp.hh(10)$$);
select pg_temp.mutar('M13 ignora la fecha de arranque', :'SY', 'case when m.fecha >= x.desde then x.llego end', 'x.llego', $$pg_temp.sinc_h('fVI') is null$$);
select pg_temp.mutar('M14 entra cualquiera', :'SY', 'public._fe_rol_compras() is null or (p_local is not null and not public._fe_puede_local(p_local))', 'false', $$pg_temp.lleg('SA') ->> 'error' like '42501%' and pg_temp.lleg('MA', 'p336b') ->> 'error' like '42501%'$$);
select pg_temp.mutar('M15 el candado deja pasar la cantidad', :'CA', $$array['recibido_en', 'costo_crc']$$, $$array['recibido_en', 'costo_crc', 'cantidad']$$, $$pg_temp.toca('recibido_en = now(), cantidad = 1') = '42501'$$);
select pg_temp.mutar('M16 la línea nueva nace sin llegada', 'public._inv_movimientos_llegada()', 'm.recibido_en is not null', 'false', $$pg_temp.regla_d()$$);

-- ── rollback ──
-- @@336R@@
select pg_temp.r('R1 vuelta atrás: consumo y stock dan byte a byte lo de la 304, sin restos',
  pg_temp.como(pg_temp.k('OW'), format('public.inv_consumo_real(%L, %L, %L::date, %L::date)', 'p336a', 'barra', pg_temp.d('M'), pg_temp.d('B'))) = (select cons from _antes)
  and pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(%L, %L, %L::date)', 'p336a', 'barra', pg_temp.d('M') + 6)) = (select stk from _antes)
  and to_regprocedure('public.inv_llegadas_sincronizar(text)') is null and to_regclass('public.inv_llegada_desde') is null and pg_temp.toca('recibido_en = now()') = '42501'
  and not exists (select 1 from public.inv_movimientos where origen = 'fe' and recibido_en is not null));
select pg_temp.r('R2 los tres cuerpos, los de antes', (select string_agg(md5(regexp_replace(prosrc, '\s', '', 'g')), ',' order by proname collate "C") from pg_proc where pronamespace = 'public'::regnamespace
  and proname in ('_inv_movimientos_solo_estado', 'inv_consumo_real', 'inv_stock')) = 'a02f97b9db920a2933e4970d6a9f870d,b774d2e106729bf7a082d1213d96a714,d8c2319c5a8d862dced41874cc72b3fb');

do $fin$
declare v_mal text; v_n int; v_m int; v_t text; begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r336;
  select string_agg(k || ': ' || v || ' ms', E'\n' order by k) into v_t from _ms;
  if v_mal is null then raise exception E'336-OK % casos (% mutaciones caen)\n%', v_n, v_m, v_t; else raise exception E'336-FALLAN de %:\n%\n%', v_n, v_mal, v_t; end if;
end $fin$;
rollback;
