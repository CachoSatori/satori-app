-- 306_pruebas · Club: control por descuento, activación con el primer uso, alta sin vencimiento.
-- STAGING o Postgres 16 local, en UNA transacción descartada (termina en error a propósito). Nunca prod.
-- Se arma con scripts/sql/306_pruebas.py [--aplicada] [--mutar Mn]. Resultado: «306-OK …» o «306-FALLAN …».
-- Todo ficticio: locales p306a y p306b. La historia se siembra ANTES de aplicar la 306 y se compara antes y después.
begin;
create temp table _r (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), left(p_det, 1500)) $f$;
create temp table _k (k text primary key, id uuid) on commit drop;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k where k = p_k $f$;
grant select on _k to authenticated, anon;

-- ── usuarios y locales ──
insert into _k values ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1));
insert into _k select x, ('00000000-0000-4000-8306-0000000000' || n)::uuid from (values ('MA','a1'),('MB','b1'),('CA','c1'),('CB','c2'),('CI','c3'),('CO','d1'),('SA','e1')) v(x, n);
insert into public.locations (id, name) values ('p306a', 'Local Ficticio A'), ('p306b', 'Local Ficticio B');
insert into public.club_config (location_id, nombre, club_activo, promo_articulo_codigo, lc_excepciones_desde, buscar_tope_minuto, turno_corte)
values ('p306a', 'Local Ficticio A', true, '1123', (now() - interval '40 days')::date, 60, '16:00'), ('p306b', 'Local Ficticio B', true, null, null, 30, '16:00');
insert into auth.users (id, raw_user_meta_data) select id, jsonb_build_object('full_name', 'Ficticio ' || k) from _k where k <> 'OW';
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = x.k <> 'CI'
  from (values ('MA','manager'),('MB','manager'),('CA','cajero'),('CB','cajero'),('CI','cajero'),('CO','contador'),('SA','salonero')) x(k, rol) where p.id = pg_temp.k(x.k);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal)
select pg_temp.k(k), l, true from (values ('MA','p306a'),('MB','p306b'),('CA','p306a'),('CB','p306b'),('CI','p306a'),('SA','p306a')) x(k, l);

create function pg_temp.como(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', case when p_k = 'ANON' then '{"role":"anon"}' else json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text end, true);
  execute 'set local role ' || case when p_k = 'ANON' then 'anon' else 'authenticated' end;
  begin execute 'select to_jsonb(x) from (' || p_sql || ') x' into v;
  exception when others then v := jsonb_build_object('error', sqlstate || ':' || sqlerrm); end;
  reset role; perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
-- hora CR de hace N días
create function pg_temp.h(p_dias int, p_hora text) returns timestamptz language sql stable as $f$
  select ((public._pos_jornada(now()) - p_dias)::text || ' ' || p_hora)::timestamp at time zone 'America/Costa_Rica' $f$;
create function pg_temp.tk(p_k text, p_loc text, p_nf text, p_f timestamptz, p_mesa text, p_pct numeric, p_estado text default 'C', p_cod text default null) returns void language plpgsql as $f$
declare v_id uuid := gen_random_uuid(); v_n numeric := 10000 * (100 - p_pct) / 100;
begin
  insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area_factura, mesa_factura,
    descuento_crc, servicio_crc, iva_crc, total_crc, pax_alerta, pax)
  values (v_id, p_loc, p_nf, p_f, p_estado, 'salon', 'cajero', true, 'S', p_mesa, 10000 * p_pct / 100, v_n * 0.1, v_n * 0.13, v_n * 1.23, 'ok', 2);
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia) values (v_id, '10', 'Plato Ficticio', 1, 10000, v_n, 1);
  if p_cod is not null then
    insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia) values (v_id, p_cod, 'Marca', 1, 0, 0, 9);
  end if;
  insert into _k values (p_k, v_id);
end $f$;
create function pg_temp.socio(p_k text, p_nombre text, p_loc text, p_estado text, p_desde timestamptz, p_tel text, p_edad boolean default true) returns void language plpgsql as $f$
declare v uuid := gen_random_uuid();
begin
  insert into public.club_miembros (id, location_id, tipo, nombre) values (v, p_loc, 'socio', p_nombre);
  update public.club_miembro_roles set estado = p_estado, alta_por = 'autoalta', desde = p_desde, mayor_edad_en = case when p_edad then p_desde end,
         validado_en = case when p_estado = 'pendiente' then null else p_desde end, baja_por = case when p_estado = 'baja' then 'gerencia' end where miembro_id = v and rol = 'socio';
  insert into public.club_miembros_contacto (miembro_id, location_id, telefono) values (v, p_loc, p_tel);
  insert into _k values (p_k, v);
end $f$;
create function pg_temp.est(p_k text) returns text language sql stable as $f$ select estado from public.club_miembro_roles where miembro_id = pg_temp.k(p_k) and rol = 'socio' $f$;

insert into public.club_promociones (location_id, nombre, para, estado, porcentaje, cortesias) values
  ('p306a', 'Local Club Ficticio', '{socio}', 'vigente', 15, 0), ('p306b', 'Local Club Ficticio', '{socio}', 'vigente', 15, 0);
insert into public.club_marcadores_descuento (location_id, codigo_producto, nombre, pct_esperado) values
  ('p306a', '856', 'LC', null), ('p306a', '857', 'INV', null), ('p306a', '1123', 'PROMO', 10), ('p306a', '700', 'Hotel Ficticio', null) on conflict (location_id, codigo_producto) do nothing;

select pg_temp.socio('S1', 'Zoraida Ficticia Uno', 'p306a', 'activo', now() - interval '30 days', '+50600000001');
select pg_temp.socio('S2', 'Zoraida Ficticia Dos', 'p306a', 'activo', now() - interval '30 days', '+50600000002');
select pg_temp.socio('S3', 'Ñandú Pérez Ficticio', 'p306a', 'activo', now() - interval '20 days', '+50600000003');
select pg_temp.socio('SV', 'Vence Ficticio', 'p306a', 'activo', now() - interval '3 days', '+50600000004');
select pg_temp.socio('P1', 'Pendiente Ficticio Uno', 'p306a', 'pendiente', '2026-11-27 12:00-06', '+50600000011');
select pg_temp.socio('P2', 'Pendiente Ficticio Dos', 'p306a', 'pendiente', '2026-12-10 12:00-06', '+50600000012');
select pg_temp.socio('PE', 'Pendiente Sin Edad', 'p306a', 'pendiente', '2026-12-10 12:00-06', '+50600000013');
select pg_temp.socio('N1', 'Nuevo Ficticio Uno', 'p306a', 'pendiente', '2026-12-22 00:00-06', '+50600000021');
select pg_temp.socio('N2', 'Nuevo Ficticio Dos', 'p306a', 'pendiente', '2026-12-22 00:00-06', '+50600000022');
select pg_temp.socio('N3', 'Nuevo Ficticio Tres', 'p306a', 'pendiente', '2026-12-22 00:00-06', '+50600000023');
select pg_temp.socio('N4', 'Nuevo Ficticio Cuatro', 'p306a', 'pendiente', '2026-12-22 00:00-06', '+50600000024');
select pg_temp.socio('SB', 'Zoraida Ficticia Baja', 'p306a', 'baja', now() - interval '30 days', '+50600000005');
select pg_temp.socio('SL', 'Zoraida Del Otro Local', 'p306b', 'activo', now() - interval '30 days', '+50600000006');
update public.club_miembro_roles set provisional_hasta = now() + interval '3 days', registrado_por = pg_temp.k('CA') where miembro_id = pg_temp.k('SV');
update public.club_miembro_roles set referido_por = pg_temp.k('S2') where miembro_id = pg_temp.k('S1');
insert into public.club_miembros (id, location_id, tipo, nombre) values ('00000000-0000-4000-8306-0000000000f1', 'p306a', 'referente', 'Zoraida Referente');
insert into _k values ('RF', '00000000-0000-4000-8306-0000000000f1');

-- ── historia (antes de la 306) ──
select pg_temp.tk('H1', 'p306a', '9306001', pg_temp.h(10, '19:00'), '1', 15, 'C', '856');   -- 856 sin visita → abierta
select pg_temp.tk('H2', 'p306a', '9306002', pg_temp.h(11, '19:00'), '2', 15, 'C', '857');   -- ídem, ya resuelta
select pg_temp.tk('H3', 'p306a', '9306003', pg_temp.h(9, '19:00'),  '3', 15);               -- visita sin 856
select pg_temp.tk('H4', 'p306a', '9306004', pg_temp.h(8, '19:00'),  '4', 10, 'C', '1123');  -- promo sin cupón
select pg_temp.tk('H5', 'p306a', '9306005', pg_temp.h(7, '19:00'),  '5', 50);               -- descuento sin respaldo
select pg_temp.tk('H6', 'p306a', '9306006', pg_temp.h(6, '19:00'),  '6', 15, 'C', '856');   -- visita con 856
select pg_temp.tk('H7', 'p306a', '9306007', pg_temp.h(5, '19:00'),  '7', 0,  'C', '856');   -- pagada con créditos y con 856
update public.pos_ndf_tickets set cxc_crc = 100 where id = pg_temp.k('H7');
insert into public.club_excepciones_resueltas (location_id, tipo, ref, nota, resuelto_por) values ('p306a', 'LC_SIN_REGISTRO', 'lc:9306002', 'nota vieja', pg_temp.k('OW'));
insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, registrado_por, client_op_id, pos_ref, visita_clave, porcentaje, estado_beneficio, aplicar)
select 'p306a', pg_temp.k(s), (t.fecha_registra at time zone 'America/Costa_Rica')::date, t.fecha_registra, pg_temp.k('CA'), gen_random_uuid(),
       jsonb_build_object('modo', 'factura', 'numero_factura', t.numero_factura, 'mesa', t.mesa_factura, 'area', 'S', 'hora', t.fecha_registra), 'factura:' || t.numero_factura, 15, 'aplica', '{}'::jsonb
  from (values ('S1', 'H3'), ('S2', 'H6')) x(s, h) join public.pos_ndf_tickets t on t.id = pg_temp.k(x.h);

create function pg_temp.foto(p text) returns jsonb language plpgsql as $f$
declare v jsonb; begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  if p = 'exc' then
    select jsonb_object_agg(e.tipo || '|' || e.ref, jsonb_build_object('res', e.resuelta, 'nota', e.nota, 'd', e.detalle - 'resuelta_por')) into v
      from public.club_excepciones(((now() at time zone 'America/Costa_Rica')::date - 30), (now() at time zone 'America/Costa_Rica')::date, 'p306a') e where e.ref not like 'config:%';
  elsif p = 'tab' then
    select jsonb_agg(public.club_tablero_mes((date_trunc('month', pg_temp.h(d, '12:00')))::date, 'p306a') - 'generado_en') into v from unnest(array[1, 32]) d;
  elsif p = 'rank' then
    select jsonb_build_object('r', to_jsonb(x)) - 'generado_en' into v from (select public.club_ranking_socios((now() - interval '30 days')::date, now()::date, 'p306a') #- '{generado_en}' as z) x;
  end if;
  perform set_config('request.jwt.claims', '', true); return v; end $f$;
create temp table _f on commit drop as select p, pg_temp.foto(p) j from unnest(array['exc','tab','rank']) p;
create temp table _s on commit drop as select (select count(*) from public.club_visitas_socio) vis, (select count(*) from public.club_movimientos) mov, (select count(*) from public.club_premios) pre,
  (select coalesce(sum(personas), 0) from public.club_saldos) sal, (select count(*) from public.cash_movements) caja;

-- un alta vieja sin la edad registrada (hoy el disparador no la deja nacer así)
set constraints all immediate;
alter table public.club_miembro_roles disable trigger club_roles_mayor_edad_trg;
update public.club_miembro_roles set mayor_edad_en = null where miembro_id = pg_temp.k('PE') and rol = 'socio';
alter table public.club_miembro_roles enable trigger club_roles_mayor_edad_trg;

-- @@306@@
set constraints all immediate;
alter table public.club_miembro_roles disable trigger club_roles_mayor_edad_trg;   -- la prueba mueve «desde» a mano

-- ── A. datos de la migración ──
select pg_temp.r('A1 pendientes de antes del 22-dic: activos', pg_temp.est('P1') = 'activo' and pg_temp.est('P2') = 'activo');
select pg_temp.r('A2 los de hoy y el que no tiene edad siguen pendientes', pg_temp.est('N1') = 'pendiente' and pg_temp.est('PE') = 'pendiente' and pg_temp.est('SB') = 'baja');
select pg_temp.r('A3 rastro con motivo por alta', (select count(*) from public.club_auditoria where accion = 'socio_activado_regla' and objeto_id in (pg_temp.k('P1'), pg_temp.k('P2')) and despues->>'motivo' like 'Decisión del dueño%') = 2);
select pg_temp.r('A4 sin visitas, movimientos, premios, saldos ni caja nuevos', (select (s.vis, s.mov, s.pre, s.sal, s.caja) = ((select count(*) from public.club_visitas_socio), (select count(*) from public.club_movimientos),
  (select count(*) from public.club_premios), (select coalesce(sum(personas), 0) from public.club_saldos), (select count(*) from public.cash_movements)) from _s s));
select pg_temp.r('A5 el provisional queda sin plazo', (select provisional_hasta is null and estado = 'activo' from public.club_miembro_roles where miembro_id = pg_temp.k('SV') and rol = 'socio'));

-- ── B. antes y después ──
select pg_temp.r('B1 Tablero igual', pg_temp.foto('tab') = (select j from _f where p = 'tab'));
select pg_temp.r('B2 ranking de socios: igual, salvo las altas activadas que entran con cero visitas', (select
  (select jsonb_agg(x order by x->>'id') from jsonb_array_elements(b.j->'r'->'z'->'socios') x where (x->>'id')::uuid not in (pg_temp.k('P1'), pg_temp.k('P2')))
    = (select jsonb_agg(x order by x->>'id') from jsonb_array_elements(a.j->'r'->'z'->'socios') x)
  and (select count(*) = 2 and bool_and(x->>'visitas' = '0' and x->>'venta_respaldada_crc' = '0') from jsonb_array_elements(b.j->'r'->'z'->'socios') x where (x->>'id')::uuid in (pg_temp.k('P1'), pg_temp.k('P2')))
  from (select j from _f where p = 'rank') a, (select pg_temp.foto('rank') j) b),
  (select string_agg(x.key || ': ' || coalesce(x.value::text, '-') || ' → ' || coalesce(y.value::text, '-'), ' | ') from jsonb_each((select j->'r'->'z' from _f where p = 'rank')) x full join jsonb_each(pg_temp.foto('rank')->'r'->'z') y on y.key = x.key where x.key <> 'socios' and x.value is distinct from y.value));
select pg_temp.r('B2b totales del ranking: solo cambia la cantidad de socios (+2 activados)', (select (b.t - 'socios') = (a.t - 'socios') and (b.t->>'socios')::int = (a.t->>'socios')::int + 2
  from (select j->'r'->'z'->'totales' t from _f where p = 'rank') a, (select pg_temp.foto('rank')->'r'->'z'->'totales' t) b));
create temp table _d on commit drop as
  select coalesce(a.key, b.key) k, a.value va, b.value vb from jsonb_each((select j from _f where p = 'exc')) a full join jsonb_each(pg_temp.foto('exc')) b on b.key = a.key;
select pg_temp.r('B3 ninguna excepción aparece ni desaparece', not exists (select 1 from _d where va is null or vb is null), (select string_agg(k, ', ') from _d where va is null or vb is null));
select pg_temp.r('B4 las retiradas abiertas quedan cerradas con motivo', (select count(*) = 5 and bool_and((vb->>'res')::boolean and vb->>'nota' like 'Cerrada por cambio de regla%') from _d
  where split_part(k, '|', 1) in ('LC_SIN_REGISTRO','REGISTRO_LC_SIN_856','PROMO_SIN_CUPON','CUPON_SIN_PROMO','SOCIO_ALTA_SIN_CONFIRMAR') and not (va->>'res')::boolean), (select string_agg(k, ', ') from _d where not (va->>'res')::boolean));
select pg_temp.r('B5 la que ya estaba resuelta conserva su nota', (select vb->>'nota' = 'nota vieja' from _d where k = 'LC_SIN_REGISTRO|lc:9306002'));
select pg_temp.r('B6 el resto, idéntico', not exists (select 1 from _d where va is distinct from vb and split_part(k, '|', 1) not in ('LC_SIN_REGISTRO','REGISTRO_LC_SIN_856','PROMO_SIN_CUPON','SOCIO_ALTA_SIN_CONFIRMAR')),
  (select string_agg(k, ', ') from _d where va is distinct from vb));
select pg_temp.r('B7 la del 50 % y el canje con 856 de antes siguen abiertas', (select count(*) = 2 from _d where k in ('DESCUENTO_SIN_RESPALDO|desc:9306005', 'CANJE_CON_DESCUENTO|canje-desc:9306007') and not (vb->>'res')::boolean));
-- a partir de acá, «desde la 306» = hace 4 días (para probar facturas nuevas)
update public.club_config_global set control_articulos_hasta = pg_temp.h(4, '05:00');

-- ── C. QR: el primer uso activa ──
insert into public.pos_ndf_cursor (local, last_poll_at) values ('p306a', now() + interval '1 hour') on conflict (local) do update set last_poll_at = excluded.last_poll_at;
select pg_temp.tk('Q1', 'p306a', '9306101', now() - interval '6 minutes', '31', 15);
select pg_temp.tk('Q2', 'p306a', '9306102', now() - interval '5 minutes', '32', 15, 'R');
select pg_temp.tk('Q3', 'p306a', '9306103', now() - interval '4 minutes', null, 15, 'R');   -- cobrada, sin mesa
insert into _k select 'OP' || g, ('00000000-0000-4000-8306-00000000' || lpad(g::text, 4, '0'))::uuid from generate_series(1, 40) g;
create temp table _v (k text primary key, j jsonb) on commit drop;
create function pg_temp.visita(p_como text, p_s text, p_nf text, p_op text) returns jsonb language sql as $f$
  select pg_temp.como(p_como, format($q$select * from public.club_socio_visita(%L::uuid, %L::jsonb, %L::uuid, 'p306a') as r$q$, pg_temp.k(p_s), jsonb_build_object('modo', 'factura', 'local', 'p306a', 'numero_factura', p_nf), pg_temp.k(p_op))) $f$;
insert into _v values ('c1', pg_temp.visita('CA', 'N1', '9306101', 'OP1'));
select pg_temp.r('C1 el pendiente queda activo y su primera visita ya lleva el 15 %', (select j->'r'->>'estado' = 'aplica' and (j->'r'->>'porcentaje')::numeric = 15 and (j->'r'->>'primera_vez')::boolean from _v where k = 'c1') and pg_temp.est('N1') = 'activo', (select j::text from _v where k = 'c1'));
select pg_temp.r('C2 los textos no piden artículos', (select (j->'r'->>'texto') || (j->'r'->'avisos')::text !~ '856|857|1123|INVITADO|LOCAL CLUB' and j->'r'->'articulo_lc' = 'null'::jsonb from _v where k = 'c1'));
insert into _v values ('c3', pg_temp.visita('CA', 'N1', '9306101', 'OP1')), ('c3b', pg_temp.visita('CA', 'N1', '9306101', 'OP2'));
select pg_temp.r('C3 reintento y segundo escaneo: la misma visita', (select bool_and(coalesce((j->'r'->>'repetida')::boolean, false)) from _v where k in ('c3','c3b')) and (select count(*) = 1 from public.club_visitas_socio where miembro_id = pg_temp.k('N1')));
select pg_temp.r('C4 rastro: quién, vía y local; una sola vez', (select count(*) = 1 and bool_and(actor = pg_temp.k('CA') and despues->>'via' = 'qr' and despues->>'location' = 'p306a') from public.club_auditoria where accion = 'socio_activado_uso' and objeto_id = pg_temp.k('N1')));
insert into _v values ('c5', pg_temp.visita('CA', 'PE', '9306102', 'OP3'));
select pg_temp.r('C5 sin la edad no se activa ni se registra', (select j->>'error' like 'P0001:Falta confirmar que es mayor%' from _v where k = 'c5') and pg_temp.est('PE') = 'pendiente' and not exists (select 1 from public.club_visitas_socio where miembro_id = pg_temp.k('PE')));
insert into _v values ('c6', pg_temp.visita('CA', 'SB', '9306102', 'OP4'));
select pg_temp.r('C6 la baja no se activa', (select j->>'error' like 'P0001:No es socio activo%' from _v where k = 'c6') and pg_temp.est('SB') = 'baja');
insert into _v values ('c7', pg_temp.visita('CA', 'N2', '9306101', 'OP5'));
select pg_temp.r('C7 segundo socio en la misma factura: activo, como invitado y sin artículo', (select j->'r'->>'estado' = 'como_invitado' and (j->'r'->>'texto') || (j->'r'->'avisos')::text !~ '857' from _v where k = 'c7') and pg_temp.est('N2') = 'activo', (select j::text from _v where k = 'c7'));
insert into _v values ('c8', pg_temp.visita('CA', 'S1', '9306103', 'OP6'));
select pg_temp.r('C8 QR con factura cobrada sin mesa: el aviso ya no la pide', (select j->'r'->>'estado' = 'aplica' from _v where k = 'c8')
  and (select x.registrado from public._pos_descuentos_cruce_nucleo('p306a', public._pos_jornada(now()), public._pos_jornada(now()), null) x where x.ticket_id = pg_temp.k('Q3')), (select j::text from _v where k = 'c8'));
-- app vieja: valida primero y después registra
insert into _v values ('c9', pg_temp.como('CA', format($q$select * from public.club_socio_validar_v2(%L::uuid, true, null, 'p306a') as r$q$, pg_temp.k('N3'))));
select pg_temp.r('C9 app vieja: «Validar socio» sigue andando y no pone plazo', (select j->'r'->>'estado' = 'activo' and j->'r'->'provisional_hasta' = 'null'::jsonb from _v where k = 'c9')
  and (select estado = 'activo' and provisional_hasta is null from public.club_miembro_roles where miembro_id = pg_temp.k('N3') and rol = 'socio'), (select j::text from _v where k = 'c9'));
insert into _v values ('c10', pg_temp.como('CA', $q$select * from public.club_socio_alta_caja_v3('Alta Ficticia En Caja', '60000099', null, true, true, null, null, null, 'p306a') as r$q$));
select pg_temp.r('C10 alta en caja: activa, sin plazo y sin excepción', (select j->'r'->>'estado' = 'activo' and j->'r'->'provisional_hasta' = 'null'::jsonb from _v where k = 'c10')
  and not (pg_temp.foto('exc') ? ('SOCIO_ALTA_SIN_CONFIRMAR|alta:' || (select j->'r'->>'miembro_id' from _v where k = 'c10'))), (select j::text from _v where k = 'c10'));

-- ── D. aviso: buscar y asignar ──
select pg_temp.tk('D1', 'p306a', '9306201', pg_temp.h(1, '19:00'), '41', 15);
select pg_temp.tk('D2', 'p306a', '9306202', pg_temp.h(1, '20:00'), '42', 15);
select pg_temp.tk('D3', 'p306a', '9306203', pg_temp.h(1, '13:00'), '43', 15);
select pg_temp.tk('D4', 'p306a', '9306204', pg_temp.h(1, '20:30'), '44', 30);
select pg_temp.tk('D5', 'p306a', '9306205', pg_temp.h(1, '21:00'), '45', 10);
select pg_temp.tk('D6', 'p306a', '9306206', pg_temp.h(3, '19:00'), '46', 15);
select pg_temp.tk('D7', 'p306a', '9306207', pg_temp.h(1, '21:10'), null, 15, 'R');
select pg_temp.tk('D8', 'p306b', '9306208', pg_temp.h(1, '19:00'), '1', 15);
select pg_temp.tk('D9', 'p306a', '9306209', pg_temp.h(1, '21:20'), '49', 0);
create function pg_temp.asigna(p_como text, p_t text, p_s text, p_op text, p_loc text default 'p306a') returns jsonb language sql as $f$
  select pg_temp.como(p_como, format('select * from public.club_socio_asignar_factura(%L, %L::uuid, %L::uuid, %L::uuid) as r', p_loc, pg_temp.k(p_t), pg_temp.k(p_s), pg_temp.k(p_op))) $f$;
create function pg_temp.busca(p_como text, p_q text, p_loc text default 'p306a') returns jsonb language sql as $f$
  select pg_temp.como(p_como, format('select coalesce(jsonb_agg(b), ''[]'') as r from public.club_socio_buscar_caja(%L, %L) b', p_loc, p_q)) $f$;
select pg_temp.r('D1 busca por nombre: activos del local, sin la baja, sin el otro local y sin el referente', pg_temp.busca('CA', 'zoráida')->'r' @> '[{"ultimos4":"0001"},{"ultimos4":"0002"}]' and jsonb_array_length(pg_temp.busca('CA', 'zoráida')->'r') = 2, pg_temp.busca('CA', 'zoráida')::text);
select pg_temp.r('D2 devuelve solo id, nombre, 4 dígitos y primera vez', (select array_agg(x order by x) = array['id','nombre','primera_vez','ultimos4'] from jsonb_object_keys(pg_temp.busca('CA', 'zor')->'r'->0) x));
select pg_temp.r('D3 por los últimos 4; el pendiente sale con «primera vez»', pg_temp.busca('CA', '0024')->'r'->0->>'nombre' = 'Nuevo Ficticio Cuatro' and (pg_temp.busca('CA', '0024')->'r'->0->>'primera_vez')::boolean);
select pg_temp.r('D4 menos de 3 letras, comodines y vacío: no', pg_temp.busca('CA', 'zo')->>'error' like 'P0001%' and pg_temp.busca('CA', '%%%')->>'error' like 'P0001%' and pg_temp.busca('CA', '')->>'error' like 'P0001%' and pg_temp.busca('CA', 'zor%')->'r' = '[]');
insert into _v values ('d5', pg_temp.asigna('CA', 'D1', 'S2', 'OP11'));
select pg_temp.r('D5 asigna: visita de AYER a la hora de la factura, 15 %, sin cortesías ni créditos', (select j->'r'->>'estado' = 'aplica' from _v where k = 'd5') and
  (select count(*) = 1 and bool_and(v.registrada_en = pg_temp.h(1, '19:00') and v.fecha = public._pos_jornada(now()) - 1 and v.porcentaje = 15 and v.cortesias = '[]' and v.registrado_por = pg_temp.k('CA')) from public.club_visitas_socio v where v.pos_ref->>'ticket_id' = pg_temp.k('D1')::text)
  and (select count(*) from public.club_movimientos) = (select mov from _s), (select j::text from _v where k = 'd5'));
select pg_temp.r('D6 el aviso ya la da por registrada', (select x.registrado and x.registro = 'club_socio' and x.registro_exacto from public._pos_descuentos_cruce_nucleo('p306a', public._pos_jornada(now()) - 1, public._pos_jornada(now()) - 1, null) x where x.ticket_id = pg_temp.k('D1')));
insert into _v values ('d7a', pg_temp.asigna('CA', 'D1', 'S2', 'OP11')), ('d7b', pg_temp.asigna('CA', 'D1', 'S2', 'OP12')), ('d7c', pg_temp.asigna('CA', 'D1', 'S3', 'OP13')), ('d7d', pg_temp.asigna('CA', 'D1', 'S3', 'OP11'));
select pg_temp.r('D7 reintentos: la misma visita; a otro socio, no', (select bool_and(coalesce((j->'r'->>'repetida')::boolean, false)) from _v where k in ('d7a','d7b')) and (select j->>'error' like 'P0001:Ese pedido ya%' from _v where k = 'd7c')
  and (select j->>'error' like 'P0001:Esta operación ya se usó%' from _v where k = 'd7d') and (select count(*) = 1 from public.club_visitas_socio where pos_ref->>'ticket_id' = pg_temp.k('D1')::text), (select string_agg(j::text, ' ') from _v where k like 'd7%'));
insert into _v values ('d8', pg_temp.asigna('CA', 'D2', 'S2', 'OP14')), ('d8b', pg_temp.asigna('CA', 'D3', 'S2', 'OP15'));
select pg_temp.r('D8 tope por comida a la hora de la factura: otra cena no; el almuerzo del mismo día sí', (select j->>'error' like 'P0001:Ya usó su beneficio de la cena%' from _v where k = 'd8') and (select j->'r'->>'estado' = 'aplica' from _v where k = 'd8b'), (select string_agg(j::text, ' ') from _v where k like 'd8%'));
insert into _v values ('d9', pg_temp.asigna('CA', 'D2', 'N4', 'OP16'));
select pg_temp.r('D9 el pendiente elegido por nombre se activa con esa asignación', (select (j->'r'->>'primera_vez')::boolean from _v where k = 'd9') and pg_temp.est('N4') = 'activo'
  and (select despues->>'via' = 'aviso_descuento' from public.club_auditoria where accion = 'socio_activado_uso' and objeto_id = pg_temp.k('N4')), (select j::text from _v where k = 'd9'));
insert into _v values ('d10a', pg_temp.asigna('CA', 'D4', 'S3', 'OP17')), ('d10b', pg_temp.asigna('CA', 'D5', 'S3', 'OP18')), ('d10c', pg_temp.asigna('CA', 'D9', 'S3', 'OP19'));
select pg_temp.r('D10 solo el descuento del socio: 30 %, 10 % y sin descuento, no', (select bool_and(coalesce(j->>'error', '') like 'P0001:Ese %') from _v where k like 'd10%'), (select string_agg(j::text, ' ') from _v where k like 'd10%'));
insert into _v values ('d11a', pg_temp.asigna('CA', 'D6', 'S3', 'OP20')), ('d11b', pg_temp.asigna('MA', 'D6', 'S3', 'OP21'));
select pg_temp.r('D11 hace 3 días: el cajero no, el manager sí', (select j->>'error' like 'P0001:Ese pedido es muy viejo%' from _v where k = 'd11a') and (select j->'r'->>'estado' = 'aplica' from _v where k = 'd11b'), (select string_agg(j::text, ' ') from _v where k like 'd11%'));
insert into _v values ('d12', pg_temp.asigna('CA', 'D7', 'S3', 'OP22')), ('d12b', pg_temp.asigna('CA', 'D7', 'SV', 'OP23'));
select pg_temp.r('D12 cobrada («R») y sin mesa: se asigna una vez y sale del aviso', (select j->'r'->>'estado' = 'aplica' from _v where k = 'd12') and (select j->>'error' like 'P0001:Ese pedido ya%' from _v where k = 'd12b')
  and (select x.registrado from public._pos_descuentos_cruce_nucleo('p306a', public._pos_jornada(now()) - 1, public._pos_jornada(now()) - 1, null) x where x.ticket_id = pg_temp.k('D7')), (select string_agg(j::text, ' ') from _v where k like 'd12%'));

-- ── E. permisos ──
select pg_temp.r('E1 contador, salonero, inactivo, otro local y anon: ni buscan ni asignan', (select bool_and(coalesce(pg_temp.busca(k, 'zor')->>'error', '') like '42501%' and coalesce(pg_temp.asigna(k, 'D2', 'S3', 'OP30')->>'error', '') like '42501%') from unnest(array['CO','SA','CI','CB','MB','ANON']) k),
  (select string_agg(k || ' ' || pg_temp.busca(k, 'zor')::text, ' ') from unnest(array['CO','SA','CI','CB','MB','ANON']) k));
select pg_temp.r('E2 factura de otro local por el propio: no', pg_temp.asigna('CA', 'D8', 'S3', 'OP31')->>'error' like 'P0001:Ese pedido no tiene descuento%');
select pg_temp.r('E3 funciones internas sin permiso; las nuevas, solo con sesión', not exists (
  select 1 from pg_proc p, unnest(array['anon','authenticated','service_role']) u where p.pronamespace = 'public'::regnamespace
     and p.proname in ('_club_socio_activar_uso','_pos_descuentos_cruce_nucleo','_club_aviso_que_vale','club_socio_buscar_caja','club_socio_asignar_factura')
     and has_function_privilege(u, p.oid, 'execute') is distinct from (u = 'authenticated' and p.proname not like '\_%')));
select pg_temp.r('E4 todas con search_path y definer', (select bool_and(prosecdef and coalesce(proconfig::text, '') like '%search_path%') from pg_proc where pronamespace = 'public'::regnamespace and proname in ('_club_socio_activar_uso','_pos_descuentos_cruce_nucleo','club_socio_buscar_caja','club_socio_asignar_factura','club_socio_provisional','club_socio_validar__nucleo','club_socios_mantenimiento','pos_descuentos_cruce')));
update public.club_config set buscar_tope_minuto = 5 where location_id = 'p306a';
select pg_temp.r('E5 tope por minuto y rastro sin el texto buscado', pg_temp.busca('CA', 'zor')->>'error' like 'P0001:Demasiadas%' and (select bool_and(despues::text !~* 'zor') from public.club_auditoria where accion = 'buscar' and actor = pg_temp.k('CA')));

-- ── F. sin vencimiento, premios, 90 días y retos ──
update public.club_miembro_roles set estado = 'pendiente', validado_en = null, desde = now() - interval '200 days' where miembro_id = pg_temp.k('PE') and rol = 'socio';
insert into _v values ('f1', to_jsonb(public.club_socios_mantenimiento()));
select pg_temp.r('F1 la tarea diaria no borra ni vence: el alta de hace 200 días sigue con su contacto', pg_temp.est('PE') = 'pendiente' and exists (select 1 from public.club_miembros_contacto where miembro_id = pg_temp.k('PE') and telefono is not null)
  and (select j->>'autoaltas_purgadas' = '0' and j->>'provisionales_vencidas' = '0' from _v where k = 'f1') and pg_temp.est('SV') = 'activo');
select pg_temp.r('F2 el premio por referir nace con la factura cobrada, sin artículo', (select count(*) = 1 from public.club_premios where referido = pg_temp.k('S1') and beneficiario = pg_temp.k('S2') and ticket_id = pg_temp.k('H3')));
select pg_temp.r('F3 retos y 90 días: la visita sin 856 cuenta; sin factura, no', public.club_reto_visita_con_factura('p306a', jsonb_build_object('modo', 'factura', 'numero_factura', '9306003')) and not public.club_reto_visita_con_factura('p306a', jsonb_build_object('modo', 'factura', 'numero_factura', '9999999'))
  and public.club_primeros90_visitas(pg_temp.k('S1'), public._pos_jornada(now()) - 20, 90, public._pos_jornada(now()) + 5) = 1 + (select count(distinct v.fecha) from public.club_visitas_socio v join public.pos_ndf_tickets t on t.numero_factura = v.pos_ref->>'numero_factura' and t.estado = 'C' where v.miembro_id = pg_temp.k('S1')));
select pg_temp.r('F4 los 90 días de quien se activó solo corren desde ese uso', public.club_primeros90_alta(pg_temp.k('N4')) = public._pos_jornada(now()) - 1 or public.club_primeros90_alta(pg_temp.k('N4')) = date '2026-12-22', public.club_primeros90_alta(pg_temp.k('N4'))::text);

-- ── G. Excepciones con facturas nuevas ──
select pg_temp.tk('G1', 'p306a', '9306301', pg_temp.h(2, '19:00'), '61', 15, 'C', '856');  -- marcada y sin registro
select pg_temp.tk('G2', 'p306a', '9306302', pg_temp.h(2, '19:30'), '62', 0, 'C', '856');   -- canje con el artículo, sin descuento
select pg_temp.tk('G3', 'p306a', '9306303', pg_temp.h(2, '20:00'), '63', 20);              -- canje con descuento
select pg_temp.tk('G4', 'p306a', '9306304', pg_temp.h(2, '20:30'), '64', 25, 'C', '700');  -- otro marcador
update public.pos_ndf_tickets set cxc_crc = 100 where id in (pg_temp.k('G2'), pg_temp.k('G3'));
create temp table _e on commit drop as select key k, value v from jsonb_each(pg_temp.foto('exc'));
select pg_temp.r('G1 el 856 ya no respalda un descuento ni abre «Local Club sin registro»', exists (select 1 from _e where k = 'DESCUENTO_SIN_RESPALDO|desc:9306301') and not exists (select 1 from _e where k = 'LC_SIN_REGISTRO|lc:9306301'));
select pg_temp.r('G2 lo registrado en la app respalda: QR y asignadas no salen', not exists (select 1 from _e where k in ('DESCUENTO_SIN_RESPALDO|desc:9306101','DESCUENTO_SIN_RESPALDO|desc:9306201','DESCUENTO_SIN_RESPALDO|desc:9306202','DESCUENTO_SIN_RESPALDO|desc:9306203')));
select pg_temp.r('G3 sin registro (30 %) sí sale; con otro marcador no', exists (select 1 from _e where k = 'DESCUENTO_SIN_RESPALDO|desc:9306204') and not exists (select 1 from _e where k = 'DESCUENTO_SIN_RESPALDO|desc:9306304'));
select pg_temp.r('G4 canje: con descuento sale, solo con el artículo no', exists (select 1 from _e where k = 'CANJE_CON_DESCUENTO|canje-desc:9306303') and not exists (select 1 from _e where k = 'CANJE_CON_DESCUENTO|canje-desc:9306302'));
select pg_temp.r('G5 ninguna retirada abierta', not exists (select 1 from _e where split_part(k, '|', 1) in ('LC_SIN_REGISTRO','REGISTRO_LC_SIN_856','PROMO_SIN_CUPON','CUPON_SIN_PROMO','SOCIO_ALTA_SIN_CONFIRMAR') and not (v->>'res')::boolean));
select pg_temp.r('G6 sin las filas «pendiente de configuración» de la promo', not exists (select 1 from public.club_config where false) and
  (pg_temp.como('MB', $q$select count(*) as r from public.club_excepciones((now() - interval '3 days')::date, now()::date, 'p306b') where tipo in ('PROMO_SIN_CUPON','CUPON_SIN_PROMO')$q$)->>'r') = '0');
select pg_temp.r('G7 con el tipo pedido, lo mismo que sin pedirlo', (select count(*) from _e where split_part(k, '|', 1) = 'DESCUENTO_SIN_RESPALDO')::text =
  pg_temp.como('OW', $q$select count(*) as r from public.club_excepciones(((now() at time zone 'America/Costa_Rica')::date - 30), (now() at time zone 'America/Costa_Rica')::date, 'p306a', 'DESCUENTO_SIN_RESPALDO')$q$)->>'r');

-- ── I. la mesa rota: lo registrado en el almuerzo no tapa la cena ──
select pg_temp.tk('I1', 'p306a', '9306401', pg_temp.h(2, '13:30'), '71', 15);
select pg_temp.tk('I2', 'p306a', '9306402', pg_temp.h(2, '13:55'), '71', 15);   -- el invitado, 25 min después
select pg_temp.tk('I3', 'p306a', '9306403', pg_temp.h(2, '14:45'), '71', 15);   -- otra gente, misma comida
select pg_temp.tk('I4', 'p306a', '9306404', pg_temp.h(2, '20:00'), '71', 15);   -- la cena
select pg_temp.tk('I5', 'p306a', '9306405', pg_temp.h(2, '12:10'), '71', 15);   -- quien se fue antes de abrir ese pedido
update public.pos_ndf_tickets set numero_pedido = '771', pedido_abierto_en = pg_temp.h(2, '12:20') where id = pg_temp.k('I1');
update public.pos_ndf_tickets set numero_pedido = '779', pedido_abierto_en = pg_temp.h(2, '12:40') where id = pg_temp.k('I2');   -- con pedido propio: no es «dividida»
insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, registrado_por, client_op_id, pos_ref, visita_clave, porcentaje, estado_beneficio, aplicar)
select 'p306a', pg_temp.k('SV'), public._pos_jornada(now()) - 2, pg_temp.h(2, '13:20'), pg_temp.k('CA'), gen_random_uuid(),
       jsonb_build_object('modo', 'pedido', 'pedido', '771', 'mesa', '71', 'area', 'S', 'abierto_en', pg_temp.h(2, '12:20'), 'hora', pg_temp.h(2, '13:20')), 'pedido:771', 15, 'aplica', '{}'::jsonb;
create function pg_temp.reg(p_dias int) returns text language sql as $f$
  select string_agg(right(x.numero_factura, 1) || case when not x.registrado then '-' when x.registro_exacto then '=' else '~' end, ' ' order by x.numero_factura)
    from public._pos_descuentos_cruce_nucleo('p306a', public._pos_jornada(now()) - p_dias, public._pos_jornada(now()) - p_dias, null) x where x.numero_factura like '93064%' $f$;
select pg_temp.r('I1 la del socio, exacta; el invitado, por cercanía; las otras tres de la mesa, sin registrar', pg_temp.reg(2) = '1= 2~ 3- 4- 5-', pg_temp.reg(2));
create temp table _i on commit drop as select key k from jsonb_each(pg_temp.foto('exc'));
select pg_temp.r('I2 Excepciones: salen las tres sin registro y no la del socio ni la del invitado', (select string_agg(right(k, 1), '' order by k) from _i where k like 'DESCUENTO_SIN_RESPALDO|desc:93064%') = '345', (select string_agg(k, ' ') from _i where k like '%93064%'));
insert into _v values ('i3', pg_temp.asigna('MA', 'I4', 'N3', 'OP32'));
select pg_temp.r('I3 y la cena se le puede asignar a otro socio', (select j->'r'->>'estado' = 'aplica' from _v where k = 'i3') and pg_temp.reg(2) = '1= 2~ 3- 4= 5-', (select j::text from _v where k = 'i3'));
-- el invitado que pagó tarde: el socio ya usó su beneficio en esa comida; se anota a su nombre, sin otra visita
insert into _v values ('i5', pg_temp.asigna('MA', 'I3', 'SV', 'OP34'));
insert into _v values ('i5b', pg_temp.como('MA', format('select public.pos_descuento_club_anotar(%L, %L, %L, %L, gen_random_uuid()) as r', 'p306a', pg_temp.k('I3'), pg_temp.k('SV'), 'Misma mesa que la visita del socio')));
select pg_temp.r('I5 invitado tarde: no se asigna de nuevo, se anota y sale del aviso', (select j->>'error' like 'P0001:Ya usó su beneficio%' from _v where k = 'i5') and pg_temp.reg(2) = '1= 2~ 3= 4= 5-', (select string_agg(j::text, ' ') from _v where k like 'i5%') || pg_temp.reg(2));
delete from _i; insert into _i select key from jsonb_each(pg_temp.foto('exc'));
select pg_temp.r('I6 lo anotado a mano sale del aviso y sigue en Excepciones; lo asignado, no', (select string_agg(right(k, 1), '' order by k) from _i where k like 'DESCUENTO_SIN_RESPALDO|desc:93064%') = '35', (select string_agg(k, ' ') from _i where k like '%93064%'));
-- cambio de mesa: leyó el QR en la 74 y pagó en la 75; su invitado paga en la 75. Un pedido abierto después de su factura es otra gente
select pg_temp.tk('I8', 'p306a', '9306408', pg_temp.h(4, '20:30'), '75', 15);
select pg_temp.tk('I9', 'p306a', '9306409', pg_temp.h(4, '20:40'), '75', 15);
select pg_temp.tk('I0', 'p306a', '9306400', pg_temp.h(4, '20:55'), '75', 15);
update public.pos_ndf_tickets t set numero_pedido = v.p, pedido_abierto_en = pg_temp.h(4, v.a) from (values ('I8','781','19:30'),('I9','782','19:50'),('I0','783','20:35')) v(k, p, a) where t.id = pg_temp.k(v.k);
insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, registrado_por, client_op_id, pos_ref, visita_clave, porcentaje, estado_beneficio, aplicar)
select 'p306a', pg_temp.k('SV'), public._pos_jornada(now()) - 4, pg_temp.h(4, '20:00'), pg_temp.k('CA'), gen_random_uuid(),
       jsonb_build_object('modo', 'pedido', 'pedido', '781', 'mesa', '74', 'area', 'S', 'abierto_en', pg_temp.h(4, '19:30'), 'hora', pg_temp.h(4, '20:00')), 'pedido:781', 15, 'aplica', '{}'::jsonb;
select pg_temp.r('I7 se cambió de mesa: cubre a su invitado en la nueva, no al pedido que se abrió después', pg_temp.reg(4) = '0- 8= 9~', pg_temp.reg(4));
-- anotada a mano y después leída de verdad: vale el registro, no la nota
insert into _v values ('i8', pg_temp.como('MA', format('select public.pos_descuento_club_anotar(%L, %L, %L, null, gen_random_uuid()) as r', 'p306a', pg_temp.k('I0'), pg_temp.k('SV'))));
insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, registrado_por, client_op_id, pos_ref, visita_clave, porcentaje, estado_beneficio, aplicar)
select 'p306a', pg_temp.k('N3'), public._pos_jornada(now()) - 4, pg_temp.h(4, '20:56'), pg_temp.k('CA'), gen_random_uuid(),
       jsonb_build_object('modo', 'factura', 'numero_factura', '9306400', 'mesa', '75', 'area', 'S', 'hora', pg_temp.h(4, '20:55')), 'factura:9306400', 15, 'aplica', '{}'::jsonb;
select pg_temp.r('I8 anotada y después registrada: respalda', (select not (j ? 'error') from _v where k = 'i8')
  and (select x.registro = 'club_socio' from public._pos_descuentos_cruce_nucleo('p306a', public._pos_jornada(now()) - 4, public._pos_jornada(now()) - 4, null) x where x.numero_factura = '9306400')
  and not exists (select 1 from jsonb_each(pg_temp.foto('exc')) e where e.key like 'DESCUENTO_SIN_RESPALDO|desc:9306400%'), (select j::text from _v where k = 'i8'));
-- pedido leído y todavía sin factura: cubre su mesa hasta 2 horas después
select pg_temp.tk('I6', 'p306a', '9306406', pg_temp.h(3, '20:40'), '72', 15);
select pg_temp.tk('I7', 'p306a', '9306407', pg_temp.h(3, '22:30'), '72', 15);
insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, registrado_por, client_op_id, pos_ref, visita_clave, porcentaje, estado_beneficio, aplicar)
select 'p306a', pg_temp.k('SV'), public._pos_jornada(now()) - 3, pg_temp.h(3, '20:00'), pg_temp.k('CA'), gen_random_uuid(),
       jsonb_build_object('modo', 'pedido', 'pedido', '772', 'mesa', '72', 'area', 'S', 'abierto_en', pg_temp.h(3, '19:30'), 'hora', pg_temp.h(3, '20:00')), 'pedido:772', 15, 'aplica', '{}'::jsonb;
select pg_temp.r('I4 pedido sin factura todavía: cubre 2 horas, no la noche entera', pg_temp.reg(3) = '6~ 7-', pg_temp.reg(3));

-- ── J. pagada con créditos: sin descuento, la misma regla del QR ──
select pg_temp.tk('J1', 'p306a', '9306501', pg_temp.h(1, '21:30'), '81', 15);
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, creditos, personas_por_credito, valor_credito_crc, fecha_visita, origen, pos_ref, visita_clave)
values ('p306a', pg_temp.k('RF'), 'canje', -6, 1, 6, 18000, pg_temp.h(1, '21:29'), 'app', jsonb_build_object('modo', 'factura', 'numero_factura', '9306501', 'hora', pg_temp.h(1, '21:29')), 'factura:9306501');
insert into _v values ('j1', pg_temp.asigna('CA', 'J1', 'S1', 'OP33'));
select pg_temp.r('J1 no se asigna ni activa nada', (select j->>'error' like 'P0001:Esa cuenta se pagó con créditos%' from _v where k = 'j1') and not exists (select 1 from public.club_visitas_socio where pos_ref->>'ticket_id' = pg_temp.k('J1')::text), (select j::text from _v where k = 'j1'));

-- ── K. aviso de privacidad: la versión anterior se acepta 7 días y queda anotada la que se leyó ──
insert into public.club_web_clave (sha256) values (encode(extensions.digest('clave-de-prueba-del-club-306-0123456789abcdef', 'sha256'), 'hex'));
select set_config('request.headers', '{"x-club-web":"clave-de-prueba-del-club-306-0123456789abcdef"}', true);
update public.club_config_global set club_url = coalesce(club_url, 'https://club.ejemplo.test');
insert into public.club_negocios (id, location_id, nombre, tipo) values ('00000000-0000-4000-8306-0000000000d1', 'p306a', 'Negocio Ficticio', 'hotel');
insert into public.club_negocios_contacto (negocio_id, token_inscripcion) values ('00000000-0000-4000-8306-0000000000d1', repeat('ab', 16));
create function pg_temp.alta(p_v text, p_tel text) returns jsonb language sql as $f$
  select pg_temp.como('ANON', format('select * from public.club_socio_autoalta(%L::jsonb) as r', jsonb_build_object('nombre', 'Alta Ficticia', 'whatsapp', p_tel, 'acepto', p_v, 'mayor_edad', true, 'local', 'p306a'))) $f$;
create function pg_temp.refe(p_v text, p_tel text) returns jsonb language sql as $f$
  select pg_temp.como('ANON', format('select * from public.club_referente_autoalta_negocio(%L, %L::jsonb) as r', repeat('ab', 16), jsonb_build_object('nombre', 'Referente Ficticia', 'whatsapp', p_tel, 'acepto', p_v, 'mayor_edad', true))) $f$;
create function pg_temp.cupo(p_v text, p_tel text) returns jsonb language sql as $f$
  select pg_temp.como('ANON', format('select * from public.club_cupon_crear(%L, %L::jsonb) as r', (select codigo from public.club_miembros where id = pg_temp.k('RF')), jsonb_build_object('nombre', 'Turista Ficticia', 'whatsapp', p_tel, 'acepto', p_v, 'optin', true))) $f$;
create function pg_temp.verde(p_tel text) returns text language sql stable as $f$
  select r.aviso_version from public.club_miembros_contacto c join public.club_miembro_roles r on r.miembro_id = c.miembro_id where right(c.telefono, 8) = p_tel limit 1 $f$;
insert into _v values ('k5', pg_temp.alta('v1.5', '60000071')), ('k4', pg_temp.alta('v1.4', '60000072')), ('k3', pg_temp.alta('v1.3', '60000073')), ('kn', pg_temp.alta(null, '60000074')),
  ('kr4', pg_temp.refe('v1.4', '60000075')), ('kr5', pg_temp.refe('v1.5', '60000076')), ('kr3', pg_temp.refe('v1.3', '60000077')),
  ('kc4', pg_temp.cupo('v1.4', '60000078')), ('kc3', pg_temp.cupo('v1.3', '60000079'));
select pg_temp.r('K1 alta: v1.5 y v1.4 entran, cada una con su versión; v1.3 y sin versión, no', pg_temp.verde('60000071') = 'v1.5' and pg_temp.verde('60000072') = 'v1.4' and (select bool_and(coalesce(j->>'error', '') like 'P0001:Datos no válidos%') from _v where k in ('k3','kn')), (select string_agg(k || ' ' || j::text, ' ') from _v where k in ('k5','k4','k3','kn')));
select pg_temp.r('K2 link del equipo: ídem', pg_temp.verde('60000075') = 'v1.4' and pg_temp.verde('60000076') = 'v1.5' and (select j->>'error' like 'P0001:Datos no válidos%' from _v where k = 'kr3'), (select string_agg(k || ' ' || j::text, ' ') from _v where k like 'kr%'));
select pg_temp.r('K3 contacto del cupón: ídem', (select k.aviso_version from public.club_cupones_contactos k where k.whatsapp like '%60000078') = 'v1.4' and (select j->>'error' like 'P0001:%' from _v where k = 'kc3'), (select string_agg(k || ' ' || j::text, ' ') from _v where k like 'kc%'));
-- pg_temp.como('ANON', format('select * from public.club_cupon_contacto(%L, %L::jsonb) as r', (select codigo from public.club_cupones c where not exists (select 1 from public.club_cupones_contactos k where k.cupon_id = c.id) and c.referente_id = pg_temp.k('RF') limit 1), '{}'::jsonb));
-- el número lo anotó otra persona (ya no hay purga que lo suelte): la gerencia lo borra de esa ficha y su dueño se puede anotar
insert into _v select 'k7', pg_temp.como('MA', format('select public.club_miembro_guardar_v2(%L, %L, %L, null, %L, %L::jsonb, null, %L) as r', c.miembro_id, 'socio', 'Alta Ficticia', 'activo', '{"telefono":"","email":"","optin_whatsapp":false,"optin_email":false}', 'p306a')) from public.club_miembros_contacto c where right(c.telefono, 8) = '60000071';
select pg_temp.r('K5 gerencia suelta un número', (select not (j ? 'error') from _v where k = 'k7') and pg_temp.verde('60000071') is null, (select j::text from _v where k = 'k7'));
insert into _v values ('k8', pg_temp.alta('v1.5', '60000071'));
select pg_temp.r('K6 y su dueño se anota con él', pg_temp.verde('60000071') = 'v1.5', (select j::text from _v where k = 'k8'));
update public.club_config_global set aviso_anterior_hasta = now();
insert into _v values ('kv', pg_temp.alta('v1.4', '60000080')), ('kv5', pg_temp.alta('v1.5', '60000081'));
select pg_temp.r('K4 pasado el plazo, v1.4 se rechaza y v1.5 sigue', (select j->>'error' like 'P0001:Datos no válidos%' from _v where k = 'kv') and pg_temp.verde('60000081') = 'v1.5');
select set_config('request.headers', '', true);

-- ── H. saldos y caja ──
select pg_temp.r('H1 ni movimientos (salvo el canje sembrado en J), ni caja en toda la prueba', (select mov + 1 = (select count(*) from public.club_movimientos) and sal - 6 = (select coalesce(sum(personas), 0) from public.club_saldos) and caja = (select count(*) from public.cash_movements) from _s));

do $fin$
declare v text;
begin
  select string_agg(caso || coalesce(' [' || detalle || ']', ''), E'\n' order by n) into v from _r where not ok;
  if v is not null then raise exception '306-FALLAN % de %: %', (select count(*) from _r where not ok), (select count(*) from _r), v; end if;
  raise exception '306-OK % casos', (select count(*) from _r);
end $fin$;
rollback;
