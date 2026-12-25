-- 284_pruebas · Descuentos del PoS sin registrar + descuento de empleado con QR.
-- STAGING o Postgres 16 local en UNA transacción descartada: huellas de lo que NO se toca, aplica la 284, datos ficticios,
-- casos, MUTACIONES (función rota a propósito en una subtransacción que se deshace), P2 con volumen de prod, vuelta atrás,
-- y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/284_pruebas.py. Resultado: «284-OK …» o «284-FALLAN …».
--
-- MARCADORES: «-- @@284@@» → cuerpo de la 284 sin begin/commit; «-- @@284R@@» → cuerpo del rollback sin begin/commit;
-- «-- @@284H@@» → nada, o (con --aplicada, sobre una base que YA tiene la 284) un chequeo de que está.
--
-- Todo ficticio. Locales p284a y p284b. OW owner (el primero activo) · MA manager A · MB manager B · CA cajero A ·
-- CO contador · UA usuario salonero A (empleado EA) · UB usuario salonero A (empleado EB2, para «ve solo lo suyo»).
-- Empleados: EA (UA), EB (sin usuario), EC (local B), ECA (el propio cajero CA), EX (inactivo).
begin;
create temp table _r284 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r284 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k284 (k text primary key, id uuid, t text) on commit drop;
grant select on _k284 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k284 where k = p_k $f$;
create function pg_temp.kt(p_k text) returns text language sql stable as $f$ select t from _k284 where k = p_k $f$;
create function pg_temp.huella(p_fn text) returns text language sql stable as $f$
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = p_fn::regprocedure $f$;

-- huellas de lo que la 284 NO toca (Club y caja)
create temp table _h284 on commit drop as
select f, pg_temp.huella(f) as h from unnest(array['public.club_cruce_facturas(text,jsonb,text)', 'public.club_cruce_detalle(text,jsonb,text)',
  'public.club_pos_ref(jsonb,text)', 'public.club_puede_ver_local(text)', 'public.get_my_role()']) f
 where to_regprocedure(f) is not null;
-- @@284H@@

-- @@284@@

-- ── datos ficticios ───────────────────────────────────────────────────────────────────────────
insert into _k284 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8284-0000000000a1'), ('MB', '00000000-0000-4000-8284-0000000000b1'),
  ('CA', '00000000-0000-4000-8284-0000000000c1'), ('CO', '00000000-0000-4000-8284-0000000000d1'),
  ('UA', '00000000-0000-4000-8284-0000000000e1'), ('UB', '00000000-0000-4000-8284-0000000000e2');
insert into public.locations (id, name) values ('p284a', 'Local Ficticio A'), ('p284b', 'Local Ficticio B') on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values ('p284a', 'Local Ficticio A', true), ('p284b', 'Local Ficticio B', true)
  on conflict (location_id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k284 where k in ('MA', 'MB', 'CA', 'CO', 'UA', 'UB');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('MB', 'manager'), ('CA', 'cajero'), ('CO', 'contador'), ('UA', 'salonero'), ('UB', 'salonero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p284a', true), (pg_temp.k('MB'), 'p284b', true), (pg_temp.k('CA'), 'p284a', true),
  (pg_temp.k('UA'), 'p284a', true), (pg_temp.k('UB'), 'p284a', true);
insert into public.employees (id, full_name, role, profile_id, is_active, location_id) values
  ('00000000-0000-4000-8284-00000000ea01', 'Empleado Ficticio A', 'salonero', pg_temp.k('UA'), true, 'p284a'),
  ('00000000-0000-4000-8284-00000000ea02', 'Empleado Ficticio B', 'cocina', null, true, 'p284a'),
  ('00000000-0000-4000-8284-00000000ea03', 'Empleado Ficticio C', 'salonero', null, true, 'p284b'),
  ('00000000-0000-4000-8284-00000000ea04', 'Empleado Ficticio Cajero', 'cajero', pg_temp.k('CA'), true, 'p284a'),
  ('00000000-0000-4000-8284-00000000ea05', 'Empleado Ficticio Inactivo', 'cocina', null, false, 'p284a'),
  ('00000000-0000-4000-8284-00000000ea06', 'Empleado Ficticio B2', 'salonero', pg_temp.k('UB'), true, 'p284a');
insert into _k284 (k, id) values ('EA', '00000000-0000-4000-8284-00000000ea01'), ('EB', '00000000-0000-4000-8284-00000000ea02'),
  ('EC', '00000000-0000-4000-8284-00000000ea03'), ('ECA', '00000000-0000-4000-8284-00000000ea04'),
  ('EX', '00000000-0000-4000-8284-00000000ea05'), ('EB2', '00000000-0000-4000-8284-00000000ea06');
insert into public.club_miembros (id, location_id, tipo, nombre, estado) values
  ('00000000-0000-4000-8284-0000000000f1', 'p284a', 'referente', 'Referente Ficticio', 'activo'),
  ('00000000-0000-4000-8284-0000000000f2', 'p284a', 'socio', 'Socio Ficticio', 'activo'),
  ('00000000-0000-4000-8284-0000000000f3', 'p284a', 'socio', 'Socio Ficticio Baja', 'baja');
insert into _k284 (k, id) values ('RF', '00000000-0000-4000-8284-0000000000f1'), ('SO', '00000000-0000-4000-8284-0000000000f2'),
  ('SX', '00000000-0000-4000-8284-0000000000f3');

-- hora base: mediodía de la jornada de hoy; ayer y hace 3 jornadas
create function pg_temp.h(p_dias int, p_min int) returns timestamptz language sql stable as $f$
  select ((public._pos_jornada(now()) - p_dias)::timestamp + interval '12 hours' + p_min * interval '1 minute') at time zone 'America/Costa_Rica' $f$;
-- ticket: neto (sin servicio ni IVA, ya con descuento) = 100 − pct → total = neto + 10 % servicio + 13 % IVA
create function pg_temp.tk(p_k text, p_loc text, p_nf text, p_dias int, p_min int, p_area text, p_mesa text, p_pct numeric, p_estado text default 'C')
returns void language plpgsql as $f$
declare v_id uuid := gen_random_uuid(); v_neto numeric := 10000 * (100 - p_pct) / 100;
begin
  insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura,
                                      mesa_factura, descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta)
  values (v_id, p_loc, p_nf, pg_temp.h(p_dias, p_min), p_estado, 'salon', 'cajero', true, p_area, p_mesa,
          10000 * p_pct / 100, round(v_neto * 0.10), round(v_neto * 0.13), v_neto + round(v_neto * 0.10) + round(v_neto * 0.13), 'ok');
  insert into _k284 (k, id) values (p_k, v_id);
end $f$;
select pg_temp.tk('T10',  'p284a', '9284001', 0, 0,  'S', '05', 10);
select pg_temp.tk('T10b', 'p284a', '9284002', 0, 5,  'S', '5', 10);     -- cuenta dividida de la misma mesa
select pg_temp.tk('T15',  'p284a', '9284003', 0, 10, 'S', '7', 15);
select pg_temp.tk('T15i', 'p284a', '9284004', 0, 12, 'S', '7', 15);     -- invitado del socio (857) que paga aparte
select pg_temp.tk('T30',  'p284a', '9284005', 0, 20, 'S', '9', 30);
select pg_temp.tk('T30b', 'p284a', '9284006', 0, 25, 'B', '2', 30, 'R'); -- cobrada, sin cierre del PoS
select pg_temp.tk('TOT',  'p284a', '9284007', 0, 30, 'S', '3', 4);
select pg_temp.tk('T10c', 'p284a', '9284008', 0, 35, 'S', '11', 10);
select pg_temp.tk('T15x', 'p284a', '9284009', 0, 40, 'S', '5', 15);     -- 15 % en la mesa de la tarjeta: NO la cubre
select pg_temp.tk('T30o', 'p284a', '9284010', 3, 0,  'S', '9', 30);     -- hace 3 jornadas
select pg_temp.tk('T30o2', 'p284a', '9284017', 3, 5,  'S', '8', 30);    -- hace 3 jornadas (para M12)
select pg_temp.tk('T30y', 'p284a', '9284011', 1, 0,  'S', '4', 30);     -- ayer
select pg_temp.tk('TB30', 'p284b', '9284012', 0, 0,  'S', '1', 30);     -- local B
select pg_temp.tk('TX',   'p284a', '9284013', 0, 50, 'S', '6', 30, 'X'); -- anulada: no cuenta
select pg_temp.tk('T30c', 'p284a', '9284014', 0, 55, 'S', '12', 30);
select pg_temp.tk('T15y', 'p284a', '9284015', 0, 60, 'S', '13', 15);
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, mesa_factura, total_crc, pax_alerta)
values ('p284a', '9284016', pg_temp.h(0, 1), 'C', 'salon', 'cajero', true, '5', 12000, 'ok');   -- sin descuento: no aparece
-- registros del Club: tarjeta de referente en la mesa 5 (cruce exacto a T10), visita de socio 15 % en la mesa 7
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen, pos_ref)
values ('p284a', pg_temp.k('RF'), 'tarjeta', 2, 4, 1000, pg_temp.h(0, 0),
        'app', jsonb_build_object('modo', 'factura', 'numero_factura', '9284001', 'area', 'S', 'mesa', '5', 'hora', pg_temp.h(0, 0)));
insert into public.club_visitas_socio (location_id, miembro_id, fecha, client_op_id, porcentaje, estado_beneficio, aplicar, pos_ref)
values ('p284a', pg_temp.k('SO'), public._pos_jornada(now()), gen_random_uuid(), 15, 'aplica', '{}'::jsonb,
        jsonb_build_object('modo', 'pedido', 'pedido', '77', 'area', 'S', 'mesa', '7', 'hora', pg_temp.h(0, 9), 'abierto_en', pg_temp.h(0, 8)));

-- como(usuario, expr): la expresión como ese usuario; errores como {"error": "SQLSTATE:msg"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(r, 'null'::jsonb);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql immutable as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.msg(p jsonb) returns text language sql immutable as $f$ select coalesce(substr(p->>'error', 7), 'ACEPTÓ') $f$;
-- cruce de hoy (jornada) como u, en jsonb: lista de {nf, banda, registrado, registro}
create function pg_temp.cruce(u uuid, p_loc text default 'p284a', p_desde int default 0) returns jsonb language sql as $f$
  select pg_temp.como(u, format($q$(select coalesce(jsonb_agg(jsonb_build_object('nf', c.numero_factura, 'banda', c.banda,
    'reg', c.registrado, 'registro', c.registro, 'pct', c.pct, 'exacto', c.registro_exacto) order by c.numero_factura), '[]'::jsonb)
    from public.pos_descuentos_cruce(%L, public._pos_jornada(now()) - %s, public._pos_jornada(now()), null) c)$q$, p_loc, p_desde)) $f$;
create function pg_temp.fila(p jsonb, p_nf text) returns jsonb language sql immutable as $f$
  select e from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) e where e->>'nf' = p_nf $f$;
create function pg_temp.reg(p_nf text, u uuid default null) returns boolean language sql as $f$
  select (pg_temp.fila(pg_temp.cruce(coalesce(u, pg_temp.k('MA'))), p_nf)->>'reg')::boolean $f$;
-- registrar empleado: ticket (k) o pos, token o empleado
create function pg_temp.reg_emp(u uuid, p_ticket text, p_token text, p_emp uuid, p_nota text default null, p_op uuid default null, p_loc text default 'p284a')
returns jsonb language sql as $f$
  select pg_temp.como(u, format('public.pos_descuento_empleado_registrar(%L, %L::uuid, null, %L, %L::uuid, %L, %L::uuid)',
    p_loc, pg_temp.k(p_ticket), p_token, p_emp, p_nota, coalesce(p_op, gen_random_uuid()))) $f$;
-- huella de lo que no puede cambiar: caja y cierres, Club (movimientos, visitas, saldos)
create function pg_temp.huella_datos() returns text language plpgsql stable as $f$
declare v text := ''; t text; x text;
begin
  foreach t in array array['cash_movements', 'cash_sessions', 'cash_cierres_dia', 'club_movimientos', 'club_visitas_socio', 'club_saldos'] loop
    if to_regclass('public.' || t) is not null then
      execute format('select coalesce(md5(string_agg(md5(r::text), '''' order by md5(r::text))), ''-'') from public.%I r', t) into x;
      v := v || t || '=' || x || ';';
    end if;
  end loop;
  return v;
end $f$;
insert into _k284 (k, t) values ('HD0', pg_temp.huella_datos());

-- ── A · catálogo y permisos ───────────────────────────────────────────────────────────────────
select pg_temp.r('A1 anon no ejecuta nada nuevo; authenticated no ejecuta las internas',
  not has_function_privilege('anon', 'public.pos_descuentos_cruce(text,date,date,text)', 'execute')
  and not has_function_privilege('anon', 'public.pos_descuento_empleado_registrar(text,uuid,jsonb,text,uuid,text,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.empleado_qr_mio()', 'execute')
  and not has_function_privilege('authenticated', 'public._empleado_qr_resolver(text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public._empleado_qr_nuevo(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._pos_descuento_ticket(text,uuid,text)', 'execute')
  and has_function_privilege('authenticated', 'public.pos_descuentos_cruce(text,date,date,text)', 'execute'));
select pg_temp.r('A2 empleado_qr: RLS sin políticas ni privilegios; usos: solo select para authenticated',
  (select relrowsecurity from pg_class where oid = 'public.empleado_qr'::regclass)
  and not exists (select 1 from pg_policies where tablename = 'empleado_qr')
  and not has_table_privilege('authenticated', 'public.empleado_qr', 'select')
  and (select relrowsecurity from pg_class where oid = 'public.pos_descuento_usos'::regclass)
  and has_table_privilege('authenticated', 'public.pos_descuento_usos', 'select')
  and not has_table_privilege('authenticated', 'public.pos_descuento_usos', 'insert')
  and not has_table_privilege('authenticated', 'public.pos_descuento_usos', 'update')
  and not has_table_privilege('authenticated', 'public.pos_descuento_usos', 'delete'));
select pg_temp.r('A3 las nuevas con estado: SECURITY DEFINER con search_path fijo',
  (select bool_and(p.prosecdef and coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=public, pg_temp%') from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('pos_descuentos_cruce', 'pos_descuentos_resumen', 'empleado_qr_mio',
      'empleado_qr_renovar', 'empleado_qr_gerencia', 'empleado_qr_leer', 'pos_descuento_empleado_registrar', 'pos_descuento_club_anotar',
      'pos_descuento_empleado_reporte', 'pos_descuento_empleado_detalle', 'pos_descuento_mios')));
select pg_temp.r('A4 bandas y fórmula: 10/15/30 con su margen, el resto «otro»; % sobre subtotal sin servicio ni IVA y antes del descuento',
  public._pos_descuento_banda(7.4) = 'otro' and public._pos_descuento_banda(7.6) = '10' and public._pos_descuento_banda(12.4) = '10'
  and public._pos_descuento_banda(12.6) = '15' and public._pos_descuento_banda(17.4) = '15' and public._pos_descuento_banda(27.6) = '30'
  and public._pos_descuento_banda(32.6) = 'otro' and public._pos_descuento_banda(50) = 'otro'
  and public._pos_descuento_pct(11070, 900, 1170, 1000) = 10.0 and public._pos_descuento_pct(1000, 0, 0, 0) is null);
select pg_temp.r('A5 jornada: las 00:30 CR son de la jornada anterior; las 05:30 de la del día',
  public._pos_jornada('2026-12-19 00:30-06'::timestamptz) = date '2026-12-18'
  and public._pos_jornada('2026-12-19 05:30-06'::timestamptz) = date '2026-12-19');

-- ── B · cruce ─────────────────────────────────────────────────────────────────────────────────
insert into _k284 (k, t) values ('C0', pg_temp.cruce(pg_temp.k('MA'))::text);
select pg_temp.r('B1 tickets del día con descuento: 11 de A (sin anulada, sin el de 0, sin el de otro local, sin los de días viejos)',
  jsonb_array_length(pg_temp.kt('C0')::jsonb) = 11, pg_temp.kt('C0'));
select pg_temp.r('B2 tarjeta cruza exacto con su factura y cubre la cuenta dividida de la misma mesa (mesa con o sin ceros)',
  (pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284001')->>'reg')::boolean and (pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284001')->>'exacto')::boolean
  and (pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284002')->>'reg')::boolean
  and pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284002')->>'registro' = 'club_tarjeta');
select pg_temp.r('B3 socio escaneado en la mesa cubre su 15 % y el del invitado que paga aparte',
  (pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284003')->>'reg')::boolean and (pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284004')->>'reg')::boolean
  and pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284004')->>'registro' = 'club_socio');
select pg_temp.r('B4 por tipo: el 15 % en la mesa de la tarjeta NO queda cubierto; 10 % y 30 % sueltos tampoco',
  not (pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284009')->>'reg')::boolean and not (pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284008')->>'reg')::boolean
  and not (pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284005')->>'reg')::boolean
  and pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284009')->>'banda' = '15' and pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284007')->>'banda' = 'otro');
select pg_temp.r('B5 la cobrada sin cierre del PoS (R) aparece',
  pg_temp.fila(pg_temp.kt('C0')::jsonb, '9284006') is not null);
select pg_temp.r('B6 resumen por banda: 10 → 3 (1 sin), 15 → 4 (2 sin), 30 → 3 (3 sin), otro → 1',
  pg_temp.como(pg_temp.k('MA'), $q$(select jsonb_agg(jsonb_build_object('b', banda, 't', tickets, 's', sin_registrar) order by banda)
     from public.pos_descuentos_resumen('p284a', public._pos_jornada(now()), public._pos_jornada(now())))$q$)
  = '[{"b": "10", "s": 1, "t": 3}, {"b": "15", "s": 2, "t": 4}, {"b": "30", "s": 3, "t": 3}, {"b": "otro", "s": 1, "t": 1}]'::jsonb,
  pg_temp.como(pg_temp.k('MA'), $q$(select jsonb_agg(r) from public.pos_descuentos_resumen('p284a', public._pos_jornada(now()), public._pos_jornada(now())) r)$q$)::text);
select pg_temp.r('B7 turno: con «manana» (antes de las 16:00) están los de mediodía; «noche» no',
  pg_temp.como(pg_temp.k('MA'), $q$(select count(*) from public.pos_descuentos_cruce('p284a', public._pos_jornada(now()), public._pos_jornada(now()), 'manana'))$q$) = '11'::jsonb
  and pg_temp.como(pg_temp.k('MA'), $q$(select count(*) from public.pos_descuentos_cruce('p284a', public._pos_jornada(now()), public._pos_jornada(now()), 'noche'))$q$) = '0'::jsonb);
select pg_temp.r('B8 permisos del cruce: cajero A sí (hoy); cajero ayer sí; hace 3 jornadas no; manager B en A no; salonero no; contador sí',
  jsonb_typeof(pg_temp.cruce(pg_temp.k('CA'))) = 'array' and jsonb_typeof(pg_temp.cruce(pg_temp.k('CA'), 'p284a', 1)) = 'array'
  and pg_temp.err(pg_temp.cruce(pg_temp.k('CA'), 'p284a', 3)) = '42501'
  and pg_temp.err(pg_temp.cruce(pg_temp.k('MB'))) = '42501' and pg_temp.err(pg_temp.cruce(pg_temp.k('UA'))) = '42501'
  and pg_temp.err(pg_temp.cruce(pg_temp.k('CA'), 'p284b')) = '42501'
  and jsonb_typeof(pg_temp.cruce(pg_temp.k('CO'))) = 'array');
select pg_temp.r('B9 rango de más de 62 días o al revés: error claro',
  pg_temp.err(pg_temp.como(pg_temp.k('OW'), $q$(select count(*) from public.pos_descuentos_cruce('p284a', current_date - 70, current_date, null))$q$)) = '22023'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), $q$(select count(*) from public.pos_descuentos_cruce('p284a', current_date, current_date - 1, null))$q$)) = '22023');

-- ── C · QR del empleado ───────────────────────────────────────────────────────────────────────
insert into _k284 (k, t) values ('QA', pg_temp.como(pg_temp.k('UA'), 'public.empleado_qr_mio()')->>'token');
insert into _k284 (k, t) values ('QA2', pg_temp.como(pg_temp.k('UA'), 'public.empleado_qr_mio()')->>'token');
select pg_temp.r('C1 mi QR: 32 hex, el mismo al volver a pedirlo, uno vigente',
  pg_temp.kt('QA') ~ '^[0-9a-f]{32}$' and pg_temp.kt('QA') = pg_temp.kt('QA2')
  and (select count(*) from public.empleado_qr where employee_id = pg_temp.k('EA') and revocado_en is null) = 1);
select pg_temp.r('C2 sin ficha ligada: null (no error); el manager no tiene ficha',
  pg_temp.como(pg_temp.k('MA'), 'public.empleado_qr_mio()') = 'null'::jsonb);
select pg_temp.r('C3 la caja lee de quién es el QR; con otro local: error',
  pg_temp.como(pg_temp.k('CA'), format('public.empleado_qr_leer(%L, %L)', pg_temp.kt('QA'), 'p284a'))->>'nombre' = 'Empleado Ficticio A'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.empleado_qr_leer(%L, %L)', pg_temp.kt('QA'), 'p284b'))) = '42501'
  and pg_temp.msg(pg_temp.como(pg_temp.k('CA'), format('public.empleado_qr_leer(%L, %L)', repeat('a', 32), 'p284a'))) = 'QR no reconocido');
insert into _k284 (k, t) values ('QA3', pg_temp.como(pg_temp.k('UA'), 'public.empleado_qr_renovar()')->>'token');
select pg_temp.r('C4 renovar: el viejo deja de servir (QR revocado no sirve), el nuevo sí',
  pg_temp.kt('QA3') <> pg_temp.kt('QA')
  and pg_temp.msg(pg_temp.como(pg_temp.k('CA'), format('public.empleado_qr_leer(%L, %L)', pg_temp.kt('QA'), 'p284a'))) like 'Ese QR ya no sirve%'
  and pg_temp.como(pg_temp.k('CA'), format('public.empleado_qr_leer(%L, %L)', pg_temp.kt('QA3'), 'p284a'))->>'nombre' = 'Empleado Ficticio A');
insert into _k284 (k, t) values ('QBR', pg_temp.como(pg_temp.k('MA'), format('public.empleado_qr_gerencia(%L, %L)', pg_temp.k('EB'), 'renovar'))::text);
-- el token del QR de EB se lee como dueño de la tabla (la gerencia ya no lo recibe): solo para armar las pruebas
insert into _k284 (k, t) values ('QB', (select token from public.empleado_qr where employee_id = pg_temp.k('EB') and revocado_en is null));
select pg_temp.r('C5 gerencia: manager A renueva el QR del empleado sin usuario; manager B no; cajero no; inactivo no',
  (pg_temp.kt('QBR')::jsonb->>'vigente')::boolean and pg_temp.kt('QB') ~ '^[0-9a-f]{32}$'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.empleado_qr_gerencia(%L, %L)', pg_temp.k('EB'), 'estado'))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.empleado_qr_gerencia(%L, %L)', pg_temp.k('EB'), 'estado'))) = '42501'
  and pg_temp.msg(pg_temp.como(pg_temp.k('OW'), format('public.empleado_qr_gerencia(%L, %L)', pg_temp.k('EX'), 'renovar'))) = 'Empleado inactivo: no tiene QR');
select pg_temp.r('C6 la gerencia nunca recibe el token (estado, renovar, anular)',
  not (pg_temp.kt('QBR')::jsonb ? 'token')
  and not (pg_temp.como(pg_temp.k('OW'), format('public.empleado_qr_gerencia(%L, %L)', pg_temp.k('EA'), 'estado')) ? 'token')
  and (pg_temp.como(pg_temp.k('OW'), format('public.empleado_qr_gerencia(%L, %L)', pg_temp.k('EA'), 'estado'))->>'vigente')::boolean);

-- ── D · registrar el descuento de empleado ──────────────────────────────────────────────────────
insert into _k284 (k, id) values ('OP1', gen_random_uuid());
insert into _k284 (k, t) values ('R1', pg_temp.reg_emp(pg_temp.k('CA'), 'T30', pg_temp.kt('QA3'), null, null, pg_temp.k('OP1'))::text);
select pg_temp.r('D1 cajero registra el 30 % con el QR contra el pedido: un registro con quién lo recibió, quién lo dio, monto y %',
  (pg_temp.kt('R1')::jsonb->>'repetido') = 'false'
  and exists (select 1 from public.pos_descuento_usos u where u.ticket_id = pg_temp.k('T30') and u.employee_id = pg_temp.k('EA')
              and u.registrado_por = pg_temp.k('CA') and u.via = 'qr' and u.descuento_crc = 3000 and u.pct = 30.0 and u.tipo = 'empleado'),
  pg_temp.kt('R1'));
select pg_temp.r('D2 un descuento registrado deja de aparecer como sin registrar (exacto)',
  pg_temp.reg('9284005') and not pg_temp.reg('9284014'));
select pg_temp.r('D3 idempotente: el mismo op devuelve el mismo registro; otro op sobre el mismo pedido: «ya tiene»',
  (pg_temp.reg_emp(pg_temp.k('CA'), 'T30', pg_temp.kt('QA3'), null, null, pg_temp.k('OP1'))->>'repetido') = 'true'
  and pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30', pg_temp.kt('QA3'), null)) = 'Ese pedido ya tiene un descuento registrado'
  and (select count(*) from public.pos_descuento_usos where ticket_id = pg_temp.k('T30')) = 1);
select pg_temp.r('D4 QR revocado no sirve para registrar',
  pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30c', pg_temp.kt('QA'), null)) like 'Ese QR ya no sirve%');
insert into _k284 (k, t) values ('D5a', pg_temp.reg_emp(pg_temp.k('CA'), 'T30b', null, pg_temp.k('EB'))::text);
insert into _k284 (k, t) values ('D5b', pg_temp.reg_emp(pg_temp.k('CA'), 'T30b', null, pg_temp.k('EB'), 'Se le apagó el celular')::text);
select pg_temp.r('D5 de la lista: sin nota no; con nota sí, y queda «lista»',
  pg_temp.msg(pg_temp.kt('D5a')::jsonb) = 'Sin QR: escribí por qué (mínimo 5 letras)'
  and (pg_temp.kt('D5b')::jsonb->>'repetido') = 'false'
  and (select via from public.pos_descuento_usos where ticket_id = pg_temp.k('T30b')) = 'lista', pg_temp.kt('D5a') || pg_temp.kt('D5b'));
select pg_temp.r('D6 el cajero no registra su propio descuento; empleado de otro local o inactivo: no',
  pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30c', null, pg_temp.k('ECA'), 'Almuerzo del cajero')) like 'No podés registrar tu propio descuento%'
  and pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30c', null, pg_temp.k('EC'), 'Empleado de B')) = 'Empleado de otro local'
  and pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30c', null, pg_temp.k('EX'), 'Empleado inactivo')) = 'Empleado inactivo o no encontrado');
select pg_temp.r('D7 ventana: el cajero no registra uno de hace 3 jornadas (sí el de ayer); el manager sí el viejo',
  pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30o', pg_temp.kt('QB'), null)) like 'Ese pedido es muy viejo%'
  and (pg_temp.reg_emp(pg_temp.k('CA'), 'T30y', pg_temp.kt('QB'), null)->>'repetido') = 'false'
  and (pg_temp.reg_emp(pg_temp.k('MA'), 'T30o', pg_temp.kt('QB'), null)->>'repetido') = 'false');
select pg_temp.r('D8 permisos: salonero no registra; manager B no registra en A; ticket de otro local no; anulada no',
  pg_temp.err(pg_temp.reg_emp(pg_temp.k('UA'), 'T30c', pg_temp.kt('QB'), null)) = '42501'
  and pg_temp.err(pg_temp.reg_emp(pg_temp.k('MB'), 'T30c', pg_temp.kt('QB'), null)) = '42501'
  and pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'TB30', pg_temp.kt('QB'), null)) like 'Ese pedido no tiene descuento en el PoS%'
  and pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'TX', pg_temp.kt('QB'), null)) like 'Ese pedido no tiene descuento en el PoS%');
-- ejecutar(usuario, sentencia): una sentencia suelta como ese usuario; devuelve el SQLSTATE o 'ok'
create function pg_temp.ejecutar(p_uid uuid, p_sql text) returns text language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute p_sql;
  reset role; perform set_config('request.jwt.claims', '', true);
  return 'ok';
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return sqlstate;
end $f$;
select pg_temp.r('D9 nadie escribe la tabla directo (ni el owner por la API)',
  pg_temp.ejecutar(pg_temp.k('OW'), $q$insert into public.pos_descuento_usos (location_id, tipo, employee_id, ticket_id, jornada, via, registrado_por, client_op_id) values ('p284a', 'empleado', '00000000-0000-4000-8284-00000000ea02', null, current_date, 'qr', auth.uid(), gen_random_uuid())$q$) = '42501'
  and pg_temp.ejecutar(pg_temp.k('OW'), 'delete from public.pos_descuento_usos') = '42501'
  and pg_temp.ejecutar(pg_temp.k('OW'), $q$update public.pos_descuento_usos set nota = 'x'$q$) = '42501');
do $d10$ begin
  begin update public.pos_descuento_usos set nota = 'cambiada'; perform pg_temp.r('D10 update como dueño de la tabla: frenado', false);
  exception when others then perform pg_temp.r('D10 update como dueño de la tabla: frenado', sqlerrm like '%solo inserción%'); end;
end $d10$;
select pg_temp.r('D11 con el pedido abierto (pos_ref): pide un pedido válido (club_pos_ref)',
  pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.pos_descuento_empleado_registrar(%L, null, %L::jsonb, %L, null, null, %L::uuid)',
    'p284a', '{"modo":"pedido","pedido":"999"}', pg_temp.kt('QB'), gen_random_uuid()))) = 'P0001');

-- ── E · anotar Club desde el aviso ──────────────────────────────────────────────────────────────
select pg_temp.r('E1 cajero anota al socio en el 15 % suelto: queda registrado; NO toca club_movimientos ni visitas',
  (pg_temp.como(pg_temp.k('CA'), format('public.pos_descuento_club_anotar(%L, %L::uuid, %L::uuid, null, %L::uuid)', 'p284a', pg_temp.k('T15y'), pg_temp.k('SO'), gen_random_uuid()))->>'repetido') = 'false');
select pg_temp.r('E2 el anotado cubre su ticket; socio de baja: no',
  pg_temp.reg('9284015')
  and pg_temp.msg(pg_temp.como(pg_temp.k('CA'), format('public.pos_descuento_club_anotar(%L, %L::uuid, %L::uuid, null, %L::uuid)', 'p284a', pg_temp.k('T10c'), pg_temp.k('SX'), gen_random_uuid()))) = 'Esa persona no está activa en el Club');

-- ── F · reportes y privacidad ─────────────────────────────────────────────────────────────────
select pg_temp.r('F1 reporte del mes: owner y manager A ven por persona (EA 1 · EB 3); manager B, cajero y salonero no',
  (select jsonb_object_agg(x->>'nombre', x->>'usos') from jsonb_array_elements(pg_temp.como(pg_temp.k('MA'),
     format($q$(select jsonb_agg(r) from public.pos_descuento_empleado_reporte(%L::date, 'p284a') r)$q$, public._pos_jornada(now())))) x)
   = jsonb_build_object('Empleado Ficticio A', '1', 'Empleado Ficticio B', (select count(*) from public.pos_descuento_usos where employee_id = pg_temp.k('EB') and date_trunc('month', jornada) = date_trunc('month', public._pos_jornada(now())))::text)
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format($q$(select count(*) from public.pos_descuento_empleado_reporte(%L::date, 'p284a'))$q$, current_date))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format($q$(select count(*) from public.pos_descuento_empleado_reporte(%L::date, 'p284a'))$q$, current_date))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('UA'), format($q$(select count(*) from public.pos_descuento_empleado_reporte(%L::date, 'p284a'))$q$, current_date))) = '42501');
select pg_temp.r('F2 detalle: quién lo dio, mesa y monto',
  (select x->>'registrado_por' from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'),
     format($q$(select jsonb_agg(r) from public.pos_descuento_empleado_detalle(%L::date, 'p284a', %L::uuid) r)$q$, public._pos_jornada(now()), pg_temp.k('EA')))) x limit 1)
   = 'Ficticio CA');
select pg_temp.r('F3 un empleado ve solo lo suyo (EA 1, EB2 0) y solo por pos_descuento_mios: la tabla no la lee (ni lo suyo)',
  pg_temp.como(pg_temp.k('UA'), format($q$(select count(*) from public.pos_descuento_mios(%L::date))$q$, public._pos_jornada(now()))) = '1'::jsonb
  and pg_temp.como(pg_temp.k('UB'), format($q$(select count(*) from public.pos_descuento_mios(%L::date))$q$, public._pos_jornada(now()))) = '0'::jsonb
  and pg_temp.como(pg_temp.k('UA'), '(select count(*) from public.pos_descuento_usos)') = '0'::jsonb   -- ronda 2: el empleado no lee la tabla
  and pg_temp.como(pg_temp.k('UB'), '(select count(*) from public.pos_descuento_usos)') = '0'::jsonb
  and pg_temp.como(pg_temp.k('CA'), '(select count(*) from public.pos_descuento_usos)') = '0'::jsonb
  and pg_temp.como(pg_temp.k('MB'), '(select count(*) from public.pos_descuento_usos)') = '0'::jsonb);

-- ── G · el cierre no cambia ─────────────────────────────────────────────────────────────────────
select pg_temp.r('G1 caja, cierres y Club: mismos datos antes y después de todo lo de arriba (el aviso no cambia ningún número del cierre)',
  pg_temp.huella_datos() = pg_temp.kt('HD0'), pg_temp.huella_datos());
select pg_temp.r('G2 lo que no se tocó (Club) sigue igual', not exists (select 1 from _h284 where pg_temp.huella(f) is distinct from h));

-- ── H · ronda 2 del verificador ──────────────────────────────────────────────────────────────────
-- T30f: factura cobrada hace 10 min (el escáner la elige en plan B); T30p: factura del pedido 88 (escaneado abierto);
-- T30q: otro 30 % en la misma mesa que T30p, 2 h después (no cruza exacto con el pedido).
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura,
                                    mesa_factura, descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta, numero_pedido, pedido_abierto_en)
values ('00000000-0000-4000-8284-0000000001a1', 'p284a', '9284018', now() - interval '10 minutes', 'R', 'salon', 'cajero', true, 'S', '15', 3000, 700, 910, 8610, 'ok', null, null),
       ('00000000-0000-4000-8284-0000000001a2', 'p284a', '9284019', pg_temp.h(0, 80), 'C', 'salon', 'cajero', true, 'S', '16', 3000, 700, 910, 8610, 'ok', '88', pg_temp.h(0, 70)),
       ('00000000-0000-4000-8284-0000000001a3', 'p284a', '9284020', pg_temp.h(0, 200), 'C', 'salon', 'cajero', true, 'S', '16', 3000, 700, 910, 8610, 'ok', null, null);
insert into _k284 (k, id) values ('T30f', '00000000-0000-4000-8284-0000000001a1'), ('T30p', '00000000-0000-4000-8284-0000000001a2'),
  ('T30q', '00000000-0000-4000-8284-0000000001a3');
create function pg_temp.reg_pos(u uuid, p_pos jsonb, p_token text) returns jsonb language sql as $f$
  select pg_temp.como(u, format('public.pos_descuento_empleado_registrar(%L, null, %L::jsonb, %L, null, null, %L::uuid)',
    'p284a', p_pos::text, p_token, gen_random_uuid())) $f$;
insert into _k284 (k, t) values ('H1a', pg_temp.reg_pos(pg_temp.k('CA'), '{"modo":"factura","numero_factura":"9284018"}', pg_temp.kt('QA3'))::text);
insert into _k284 (k, t) values ('H1b', pg_temp.reg_pos(pg_temp.k('CA'), '{"modo":"factura","numero_factura":"9284018"}', pg_temp.kt('QB'))::text);
insert into _k284 (k, t) values ('H1c', pg_temp.reg_emp(pg_temp.k('CA'), 'T30f', pg_temp.kt('QB'), null)::text);
select pg_temp.r('H1 escáner ×2 sobre la misma factura + aviso sobre ese ticket → 1 registro (con ticket_id)',
  (pg_temp.kt('H1a')::jsonb->>'repetido') = 'false'
  and pg_temp.msg(pg_temp.kt('H1b')::jsonb) = 'Ese pedido ya tiene un descuento registrado'
  and pg_temp.msg(pg_temp.kt('H1c')::jsonb) = 'Ese pedido ya tiene un descuento registrado'
  and (select count(*) from public.pos_descuento_usos where ticket_id = pg_temp.k('T30f') or pos_clave = 'f:9284018') = 1,
  pg_temp.kt('H1a') || pg_temp.kt('H1b') || pg_temp.kt('H1c'));
-- pedido 88 escaneado con el pedido abierto (como lo deja el escáner; club_pos_ref pide el puente vivo: se inserta como dueño)
insert into public.pos_descuento_usos (location_id, tipo, employee_id, pos_ref, pos_clave, jornada, via, registrado_por, client_op_id)
values ('p284a', 'empleado', pg_temp.k('EB2'),
        jsonb_build_object('modo', 'pedido', 'pedido', '88', 'area', 'S', 'mesa', '16', 'hora', pg_temp.h(0, 75), 'abierto_en', pg_temp.h(0, 70)),
        'p:88@' || pg_temp.h(0, 70)::text, public._pos_jornada(pg_temp.h(0, 75)), 'qr', pg_temp.k('CA'), gen_random_uuid());
insert into _k284 (k, t) values ('H2', pg_temp.reg_emp(pg_temp.k('CA'), 'T30p', pg_temp.kt('QB'), null)::text);
select pg_temp.r('H2 el ticket que cruza con un pedido ya registrado no se registra otra vez (aviso)',
  pg_temp.msg(pg_temp.kt('H2')::jsonb) = 'Ese pedido ya tiene un descuento registrado' and pg_temp.reg('9284019'), pg_temp.kt('H2'));
do $h3$ begin
  begin
    insert into public.pos_descuento_usos (location_id, tipo, employee_id, pos_ref, pos_clave, jornada, via, registrado_por, client_op_id)
    values ('p284a', 'empleado', pg_temp.k('EA'), '{"modo":"pedido","pedido":"88"}', 'p:88@' || pg_temp.h(0, 70)::text, current_date, 'qr', pg_temp.k('CA'), gen_random_uuid());
    perform pg_temp.r('H3 la base frena un segundo registro del mismo pedido (índice único)', false);
  exception when unique_violation then perform pg_temp.r('H3 la base frena un segundo registro del mismo pedido (índice único)', true);
  end;
end $h3$;
select pg_temp.r('H4 30 %: solo el cruce exacto (el QR del pedido 88 no cubre otro 30 % de esa mesa)',
  pg_temp.reg('9284019') and not pg_temp.reg('9284020'));
select pg_temp.r('H5 anotar del Club sobre un ticket que el cruce ya da por registrado: no',
  pg_temp.msg(pg_temp.como(pg_temp.k('CA'), format('public.pos_descuento_club_anotar(%L, %L::uuid, %L::uuid, null, %L::uuid)', 'p284a', pg_temp.k('T10b'), pg_temp.k('SO'), gen_random_uuid()))) = 'Ese pedido ya está registrado en el Club');
insert into _k284 (k, t) values ('H6', pg_temp.reg_emp(pg_temp.k('MA'), 'T30q', null, pg_temp.k('EB'), 'No trajo el celular')::text);
select pg_temp.r('H6 sin QR desde gerencia queda «vía gerencia» (con nota)',
  (select via from public.pos_descuento_usos where ticket_id = pg_temp.k('T30q')) = 'gerencia'
  and pg_temp.msg(pg_temp.reg_emp(pg_temp.k('MA'), 'T30c', null, pg_temp.k('EB'))) = 'Sin QR: escribí por qué (mínimo 5 letras)', pg_temp.kt('H6'));

-- ── H7 · ronda 3: pedido abierto escaneado → su factura queda en «R» (cobrada, sin cierre del PoS) ──────────────────
insert into public.pos_ndf_cursor (local, last_poll_at) values ('p284a', now()) on conflict (local) do update set last_poll_at = now(), last_error = null;
insert into _k284 (k, t) values ('AB7', (now() - interval '20 minutes')::text);
insert into public.pos_ndf_open (local, clave, id_pedido, mesa, area, updated_at, pedido_abierto_en, monto_estimado_crc)
values ('p284a', 'pedido:h7:777', '777', '17', 'S', pg_temp.kt('AB7')::timestamptz, pg_temp.kt('AB7')::timestamptz, 8610);
insert into _k284 (k, t) values ('H7a', pg_temp.reg_pos(pg_temp.k('CA'), '{"modo":"pedido","pedido":"777","clave":"pedido:h7:777"}', pg_temp.kt('QA3'))::text);
-- el pedido se cobra: la factura entra en «R» con el mismo número de pedido y la misma apertura
delete from public.pos_ndf_open where local = 'p284a' and clave = 'pedido:h7:777';
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura,
                                    mesa_factura, descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta, numero_pedido, pedido_abierto_en)
values ('00000000-0000-4000-8284-0000000001a7', 'p284a', '9284021', now() - interval '5 minutes', 'R', 'salon', 'cajero', true, 'S', '17',
        3000, 700, 910, 8610, 'ok', '777', pg_temp.kt('AB7')::timestamptz);
insert into _k284 (k, id) values ('T777', '00000000-0000-4000-8284-0000000001a7');
insert into _k284 (k, t) values ('H7b', pg_temp.reg_emp(pg_temp.k('CA'), 'T777', pg_temp.kt('QB'), null)::text);
insert into _k284 (k, t) values ('H7c', pg_temp.reg_pos(pg_temp.k('CA'), '{"modo":"factura","numero_factura":"9284021"}', pg_temp.kt('QB'))::text);
select pg_temp.r('H7 pedido abierto escaneado y su factura en «R»: aviso y escáner por factura no registran otra vez (1 registro) y el aviso no la muestra',
  (pg_temp.kt('H7a')::jsonb->>'repetido') = 'false'
  and pg_temp.msg(pg_temp.kt('H7b')::jsonb) = 'Ese pedido ya tiene un descuento registrado'
  and pg_temp.msg(pg_temp.kt('H7c')::jsonb) = 'Ese pedido ya tiene un descuento registrado'
  and (select count(*) from public.pos_descuento_usos where pos_pedido = '777' or ticket_id = pg_temp.k('T777') or pos_clave = 'f:9284021') = 1
  and coalesce((pg_temp.fila(pg_temp.cruce(pg_temp.k('CA')), '9284021')->>'reg')::boolean, false)
  and pg_temp.fila(pg_temp.cruce(pg_temp.k('CA')), '9284021')->>'registro' = 'empleado',
  pg_temp.kt('H7a') || pg_temp.kt('H7b') || pg_temp.kt('H7c'));
select pg_temp.r('H8 el reporte liga el registro por pedido con su factura en «R» (monto y mesa)',
  (select x->>'descuento_crc' from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'),
     format($q$(select jsonb_agg(r) from public.pos_descuento_empleado_detalle(%L::date, 'p284a', %L::uuid) r)$q$, public._pos_jornada(now()), pg_temp.k('EA')))) x
    where x->>'mesa' = '17') = '3000');

-- ── H9/H10 · ronda 4: cuenta dividida SIN número de pedido (la 2.ª factura de la mesa) en «R» ──────────────────────
-- H9: el pedido 777 (mesa 17, área S) ya está registrado por el escáner; su segunda factura entra sin pedido y en «R».
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura,
                                    mesa_factura, descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta)
values ('00000000-0000-4000-8284-0000000001a8', 'p284a', '9284022', now() - interval '4 minutes', 'R', 'salon', 'cajero', true, 'S', '17',
        3000, 700, 910, 8610, 'ok');
insert into _k284 (k, id) values ('T777d', '00000000-0000-4000-8284-0000000001a8');
insert into _k284 (k, t) values ('H9a', pg_temp.reg_emp(pg_temp.k('CA'), 'T777d', pg_temp.kt('QB'), null)::text);
select pg_temp.r('H9 dividida sin pedido en «R» del pedido escaneado: el aviso no la muestra y no deja registrar otra vez',
  pg_temp.msg(pg_temp.kt('H9a')::jsonb) = 'Ese pedido ya tiene un descuento registrado'
  and coalesce((pg_temp.fila(pg_temp.cruce(pg_temp.k('CA')), '9284022')->>'reg')::boolean, false)
  and (select count(*) from public.pos_descuento_usos where pos_pedido = '777' or ticket_id in (pg_temp.k('T777'), pg_temp.k('T777d'))) = 1,
  pg_temp.kt('H9a'));
-- H10: mesa 18 con dos pedidos que se pisan (779 escaneado, 780 sin registrar) y una dividida sin pedido en la ventana
-- de los dos: es ambigua, no se marca (aparece sin registrar y se puede registrar aparte).
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura,
                                    mesa_factura, descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta, numero_pedido, pedido_abierto_en)
values ('00000000-0000-4000-8284-0000000001b1', 'p284a', '9284023', now() - interval '9 minutes', 'R', 'salon', 'cajero', true, 'S', '18',
        3000, 700, 910, 8610, 'ok', '779', date_trunc('second', now()) - interval '25 minutes'),
       ('00000000-0000-4000-8284-0000000001b2', 'p284a', '9284024', now() - interval '7 minutes', 'C', 'salon', 'cajero', true, 'S', '18',
        0, 700, 910, 8610, 'ok', '780', date_trunc('second', now()) - interval '15 minutes'),
       ('00000000-0000-4000-8284-0000000001b3', 'p284a', '9284025', now() - interval '6 minutes', 'R', 'salon', 'cajero', true, 'S', '18',
        3000, 700, 910, 8610, 'ok', null, null);
insert into public.pos_descuento_usos (location_id, tipo, employee_id, pos_ref, pos_clave, pos_pedido, pos_abierto_en, jornada, via, registrado_por, client_op_id)
values ('p284a', 'empleado', pg_temp.k('EB2'), jsonb_build_object('modo', 'pedido', 'pedido', '779', 'area', 'S', 'mesa', '18'),
        'p:779@h10', '779', date_trunc('second', now()) - interval '25 minutes', public._pos_jornada(now()), 'qr', pg_temp.k('CA'), gen_random_uuid());
select pg_temp.r('H10 dividida ambigua (en la ventana de otro pedido de la mesa): no se marca; la principal del 779 sí',
  not coalesce((pg_temp.fila(pg_temp.cruce(pg_temp.k('CA')), '9284025')->>'reg')::boolean, false)
  and coalesce((pg_temp.fila(pg_temp.cruce(pg_temp.k('CA')), '9284023')->>'reg')::boolean, false)
  and not public._pos_descuento_ya_registrado('00000000-0000-4000-8284-0000000001b3'));

-- ── P2 · volumen de prod (~200 tickets con descuento en 31 jornadas + ~70 registros del Club, x2) ─────────────────
create temp table _p2 (que text, ms numeric) on commit drop;
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura, mesa_factura,
                                    descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta)
select 'p284a', '8284' || lpad(g::text, 6, '0'), pg_temp.h(g % 31, g % 300), 'C', 'salon', 'cajero', true, 'S', (g % 25)::text,
       case when g % 30 = 0 then 1000 * (1 + g % 3) else 0 end, 900, 1170, 10000, 'ok'
  from generate_series(1, 6000) g;
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen, pos_ref)
select 'p284a', pg_temp.k('RF'), 'tarjeta', 2, 4, 1000, pg_temp.h(g % 31, g % 300), 'app',
       jsonb_build_object('modo', 'factura', 'numero_factura', '8284' || lpad((g * 30)::text, 6, '0'), 'area', 'S', 'mesa', ((g * 30) % 25)::text,
                          'hora', pg_temp.h(g % 31, g % 300))
  from generate_series(1, 140) g;
do $p2$
declare t0 timestamptz; n bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  t0 := clock_timestamp();
  select count(*) into n from public.pos_descuentos_cruce('p284a', public._pos_jornada(now()) - 31, public._pos_jornada(now()), null);
  insert into _p2 values ('cruce_31_jornadas_' || n, extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  select count(*) into n from public.pos_descuentos_cruce('p284a', public._pos_jornada(now()), public._pos_jornada(now()), null);
  insert into _p2 values ('cruce_hoy_' || n, extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  select count(*) into n from public.pos_descuento_empleado_reporte(public._pos_jornada(now()), 'p284a');
  insert into _p2 values ('reporte_' || n, extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('request.jwt.claims', '', true);
end $p2$;
select pg_temp.r('P2 cruce del mes en menos de 3 s y el del día en menos de 0,5 s',
  (select bool_and(case when que like 'cruce_31%' then ms < 3000 else ms < 500 end) from _p2), (select string_agg(que || '=' || round(ms), ' ') from _p2));

-- ── mutaciones ──────────────────────────────────────────────────────────────────────────────
create temp table _m284 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m284 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- varias anclas a la vez (el arreglo de la ronda 2 tiene tres capas: ticket, clave y control previo)
create function pg_temp.mutar_n(p_nombre text, p_fn text, p_de text[], p_a text[], p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean; i int;
begin
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    for i in 1 .. array_length(p_de, 1) loop
      if position(p_de[i] in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
      v_def := replace(v_def, p_de[i], p_a[i]);
    end loop;
    execute v_def;
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m284 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar('M1 el cruce no mira el tipo (la tarjeta cubre el 15 %)', 'public.pos_descuentos_cruce(text,date,date,text)',
  $s$where (tb.b = 'otro' or rx.rb = tb.b or (rx.rb is null and tb.b in ('10', '15')))$s$, 'where true',
  $c$(not pg_temp.reg('9284009'))$c$);
select pg_temp.mutar('M2 el cruce sin regla de mesa (el invitado del socio queda sin registrar)', 'public.pos_descuentos_cruce(text,date,date,text)',
  'tb.me is not null and rx.me = tb.me', 'false and rx.me = tb.me',
  $c$(pg_temp.reg('9284004'))$c$);
select pg_temp.mutar('M3 el cruce ignora los usos de empleado', 'public.pos_descuentos_cruce(text,date,date,text)',
  'where u.location_id = p_location and u.jornada', 'where false and u.location_id = p_location and u.jornada',
  $c$(pg_temp.reg('9284005'))$c$);
select pg_temp.mutar('M4 QR revocado sirve', 'public._empleado_qr_resolver(text,text)',
  'if q.revocado_en is not null then', 'if false then',
  $c$(pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30c', pg_temp.kt('QA'), null)) like 'Ese QR ya no sirve%')$c$);
select pg_temp.mutar('M5 el cajero registra su propio descuento', 'public.pos_descuento_empleado_registrar(text,uuid,jsonb,text,uuid,text,uuid)',
  'if e.profile_id is not null and e.profile_id = auth.uid() then', 'if false then',
  $c$(pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30c', null, pg_temp.k('ECA'), 'Almuerzo del cajero')) like 'No podés registrar tu propio descuento%')$c$);
select pg_temp.mutar('M6 el reporte sin chequeo de rol', 'public._pos_descuento_gerencia(text)',
  $s$not in ('owner', 'manager')$s$, $s$not in ('owner', 'manager', 'cajero', 'salonero')$s$,
  $c$(pg_temp.err(pg_temp.como(pg_temp.k('UA'), format($q$(select count(*) from public.pos_descuento_empleado_reporte(%L::date, 'p284a'))$q$, current_date))) = '42501')$c$);
select pg_temp.mutar('M7 mis descuentos sin filtro por persona', 'public.pos_descuento_mios(date)',
  'and x.employee_id in (select e.id from public.employees e where e.profile_id = auth.uid())', '',
  $c$(pg_temp.como(pg_temp.k('UB'), format($q$(select count(*) from public.pos_descuento_mios(%L::date))$q$, public._pos_jornada(now()))) = '0'::jsonb)$c$);
select pg_temp.mutar('M8 el cruce sin chequeo de local', 'public.pos_descuentos_cruce(text,date,date,text)',
  'if not public.club_puede_ver_local(p_location) then', 'if false then',
  $c$(pg_temp.err(pg_temp.cruce(pg_temp.k('MB'))) = '42501')$c$);
select pg_temp.mutar('M9 la caja ve días viejos', 'public.pos_descuentos_cruce(text,date,date,text)',
  $s$if v_rol = 'cajero' and p_desde < public._pos_jornada(now()) - 1 then$s$, 'if false then',
  $c$(pg_temp.err(pg_temp.cruce(pg_temp.k('CA'), 'p284a', 3)) = '42501')$c$);
select pg_temp.mutar('M10 un pedido con dos registros (aviso)', 'public._pos_descuento_ticket(text,uuid,text)',
  'if public._pos_descuento_ya_registrado(t.id) then', 'if false then',
  $c$(pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30p', pg_temp.kt('QB'), null)) = 'Ese pedido ya tiene un descuento registrado')$c$);
select pg_temp.mutar('M11 la fórmula del % con servicio adentro', 'public._pos_descuento_pct(numeric,numeric,numeric,numeric)',
  'else round(100 * p_descuento / (coalesce(p_total, 0) - coalesce(p_servicio, 0) - coalesce(p_iva, 0) + p_descuento), 1)',
  'else round(100 * p_descuento / (coalesce(p_total, 0) + p_descuento), 1)',
  $c$(public._pos_descuento_pct(11070, 900, 1170, 1000) = 10.0)$c$);
select pg_temp.mutar('M12 la ventana de la caja no corta', 'public._pos_descuento_ticket(text,uuid,text)',
  $s$if p_rol = 'cajero' then v_dias := 1; end if;$s$, 'null;',
  $c$(pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30o2', pg_temp.kt('QA3'), null)) like 'Ese pedido es muy viejo%')$c$);

select pg_temp.mutar('M13 el ticket no mira los pedidos escaneados', 'public._pos_descuento_ya_registrado(uuid)',
  'or exists (select 1 from public.pos_descuento_usos u join', 'or false and exists (select 1 from public.pos_descuento_usos u join',
  $c$(pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T30p', pg_temp.kt('QB'), null)) = 'Ese pedido ya tiene un descuento registrado')$c$);
select pg_temp.mutar('M14 el 30 % se cubre por mesa', 'public.pos_descuentos_cruce(text,date,date,text)',
  'or (rx.k <> ''empleado'' and tb.me is not null', 'or (tb.me is not null',
  $c$(not pg_temp.reg('9284020'))$c$);
select pg_temp.mutar('M15 anotar sin mirar el cruce', 'public.pos_descuento_club_anotar(text,uuid,uuid,text,uuid)',
  'where c.ticket_id = t.id and c.registrado) then', 'where false) then',
  $c$(pg_temp.msg(pg_temp.como(pg_temp.k('CA'), format('public.pos_descuento_club_anotar(%L, %L::uuid, %L::uuid, null, %L::uuid)', 'p284a', pg_temp.k('T10b'), pg_temp.k('SO'), gen_random_uuid()))) = 'Ese pedido ya está registrado en el Club')$c$);
select pg_temp.mutar_n('M16 el escáner como antes de la ronda 2 (sin ticket, sin clave, sin control): la factura se registra dos veces',
  'public.pos_descuento_empleado_registrar(text,uuid,jsonb,text,uuid,text,uuid)',
  array['if t.id is not null and public._pos_descuento_ya_registrado(t.id) then',
        'if exists (select 1 from public.pos_descuento_usos x where x.location_id = p_location and x.pos_clave = v_clave) then',
        'values (p_location, ''empleado'', e.id, t.id, v_pos, v_clave,'],
  array['if false then', 'if false then', 'values (p_location, ''empleado'', e.id, null, v_pos, null,'],
  $c$(pg_temp.msg(pg_temp.reg_pos(pg_temp.k('CA'), '{"modo":"factura","numero_factura":"9284018"}', pg_temp.kt('QB'))) = 'Ese pedido ya tiene un descuento registrado')$c$);

select pg_temp.mutar('M17 el pedido escaneado solo cruza con facturas en «C» (como club_cruce_facturas)', 'public._pos_descuento_facturas_del_pedido(text,text,timestamptz)',
  'and t.estado in (''C'', ''R'')', 'and t.estado = ''C''',
  $c$(pg_temp.msg(pg_temp.reg_pos(pg_temp.k('CA'), '{"modo":"factura","numero_factura":"9284021"}', pg_temp.kt('QB'))) = 'Ese pedido ya tiene un descuento registrado'
     and coalesce((pg_temp.fila(pg_temp.cruce(pg_temp.k('CA')), '9284021')->>'reg')::boolean, false))$c$);
select pg_temp.mutar('M18 el aviso no usa el cruce por pedido (la factura en «R» vuelve a aparecer)', 'public.pos_descuentos_cruce(text,date,date,text)',
  'else coalesce(r.pids, ''{}''::uuid[])', 'else ''{}''::uuid[]',
  $c$(coalesce((pg_temp.fila(pg_temp.cruce(pg_temp.k('CA')), '9284021')->>'reg')::boolean, false))$c$);

select pg_temp.mutar('M19 sin divididas (la 2.ª factura de la mesa en «R» se registra otra vez)', 'public._pos_descuento_facturas_del_pedido(text,text,timestamptz)',
  'from (select ped.id, ped.fr from ped union select div.id, div.fr from div) x', 'from (select ped.id, ped.fr from ped) x',
  $c$(pg_temp.msg(pg_temp.reg_emp(pg_temp.k('CA'), 'T777d', pg_temp.kt('QB'), null)) = 'Ese pedido ya tiene un descuento registrado')$c$);
select pg_temp.mutar('M20 marca también las ambiguas', 'public._pos_descuento_facturas_del_pedido(text,text,timestamptz)',
  'and not exists (', 'and true or not exists (',
  $c$(not coalesce((pg_temp.fila(pg_temp.cruce(pg_temp.k('CA')), '9284025')->>'reg')::boolean, false))$c$);

-- ── vuelta atrás ────────────────────────────────────────────────────────────────────────────
create function pg_temp.rb() returns text language plpgsql as $f$
begin
  execute $rb284$
-- @@284R@@
$rb284$;
  return 'sin error';
exception when others then
  return sqlerrm;
end $f$;
insert into _k284 (k, t) values ('RB1', coalesce(pg_temp.rb(), 'sin error'));
select pg_temp.r('R1 con datos: el rollback saca las funciones y CONSERVA las tablas (auditoría)',
  pg_temp.kt('RB1') = 'sin error' and to_regprocedure('public.pos_descuentos_cruce(text,date,date,text)') is null
  and to_regprocedure('public.empleado_qr_mio()') is null
  and to_regclass('public.pos_descuento_usos') is not null and to_regclass('public.empleado_qr') is not null, pg_temp.kt('RB1'));
select pg_temp.r('R2 después del rollback, lo que no se tocó sigue igual', not exists (select 1 from _h284 where pg_temp.huella(f) is distinct from h));

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 400) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r284;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m284;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 51 or v_mut_mal > 0 or (select count(*) from _m284) <> 20 then
    raise exception '284-FALLAN: pasaron % de % (esperados 51) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '284-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
