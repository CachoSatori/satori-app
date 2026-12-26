-- 318_pruebas · Corregir una propina de un día cerrado. UNA transacción descartada, sobre una base con la 307: aplica la 318, corre
-- los casos y las mutaciones, aplica el rollback y termina en un error que descarta todo. Nunca prod. Se arma con 318_pruebas.py.
-- Resultado: «318-OK …» o «318-FALLAN …». Todo ficticio: local propio y días de 1999.
-- Turno base: TC 500 · efectivo ₡20.000 · barra electrónica ₡10.000 · A (salón) ₡30.000 electrónico · B (barra).
--   electrónico = 30.000 + 10.000 = ₡40.000 (lo que paga Caja) · pozo = 20.000 + 10.000 + 30.000 = ₡60.000.
begin;
create temp table _antes318 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- @@318@@
create temp table _r318 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r318 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k318 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p_k text) returns uuid language plpgsql as $f$
declare v uuid; begin
  select id into v from _k318 where k = p_k;
  if v is null then insert into _k318 (k) values (p_k) returning id into v; end if; return v; end $f$;
create temp table _t318 (t text primary key, n serial, dia date) on commit drop;

select pg_temp.k(x) from unnest(array['OW', 'O2', 'CO', 'MA', 'MB', 'CA', 'SA', 'IN']) x;
insert into public.locations (id, name) values ('p318z', 'Local Ficticio 318 Z'), ('p318y', 'Local Ficticio 318 Y');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 318 ' || k)::jsonb from _k318;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('O2', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true),
               ('CA', 'cajero', true), ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k318);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p318z', true), (pg_temp.k('MB'), 'p318y', true),
  (pg_temp.k('CA'), 'p318z', true), (pg_temp.k('SA'), 'p318z', true);
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('A'), 'Ana Ficticia', 'salonero', true, 'p318z'),
  (pg_temp.k('B'), 'Beto Ficticio', 'barman', true, 'p318z'), (pg_temp.k('C'), 'Caro Ficticia', 'salonero', true, 'p318z');

-- arma un turno propio en su propio día. p_pago: nada · pendiente · rechazado · abierto (pagado, día sin cierre) · cerrado (pagado, cierre completo)
create function pg_temp.arma(p text, p_pago text) returns void language plpgsql as $f$
declare d date; begin
  insert into _t318 (t) values (p); update _t318 set dia = date '1999-01-01' + n where t = p returning dia into d;
  insert into public.tip_sessions (id, session_date, shift_type, exchange_rate, status, opened_by, pool_efectivo_crc, pool_barra_electronico_crc, pool_total_crc, location_id)
    values (pg_temp.k(p), d, 'PM', 500, 'closed', pg_temp.k('OW'), 20000, 10000, 60000, 'p318z');
  insert into public.tip_entries (session_id, employee_id, hours_worked, tip_amount_crc, points, payout_crc)
    values (pg_temp.k(p), pg_temp.k('A'), 8, 30000, 80, 40000), (pg_temp.k(p), pg_temp.k('B'), 8, 0, 20, 20000);
  if p_pago = 'nada' then return; end if;
  insert into public.cash_sessions (id, opened_by, session_date, status, location_id) values (pg_temp.k(p || '/s'), pg_temp.k('CA'), d, 'closed', 'p318z');
  insert into public.cash_movements (id, session_id, created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id)
    values (pg_temp.k(p || '/p'), pg_temp.k(p || '/s'), pg_temp.k('CA'), 'egreso_personal', 40000, 'Propinas turno ' || d || ' Noche', 'Propinas por turno', 'Efectivo', 'Registradora',
            case p_pago when 'pendiente' then 'pendiente' when 'rechazado' then 'rechazado' else 'aprobado' end, 'p318z');
  if p_pago = 'cerrado' then insert into public.cash_cierres_dia (session_date, tipo, manager, location_id) values (d, 'completo', 'Ficticio', 'p318z'); end if;
end $f$;
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; begin
  if p_uid is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- 'ACEPTÓ' y no null: un null en un bool_and da verde (PR #671)
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.previa(p_quien text, p text) returns jsonb language sql set work_mem = '4MB' as $f$ select pg_temp.como(pg_temp.k(p_quien), format('public.propina_correccion_previa(%L)', pg_temp.k(p))) $f$;
-- corrige: A pasa a tener p_a de electrónico. p = turno, p_id = pedido
create function pg_temp.corr(p text, p_id text, p_a numeric, p_elige text default null, p_motivo text default 'se cargó mal', p_conf boolean default false,
  p_quien text default 'MA', p_huella text default null, p_total numeric default null) returns jsonb language sql as $f$
  select pg_temp.como(case when p_quien = 'anon' then null else pg_temp.k(p_quien) end, format('public.propina_turno_corregir(%L, %L, %L, %L::jsonb, null, %L::jsonb, %L, %L, %L)', pg_temp.k(p || p_id), pg_temp.k(p),
    coalesce(p_huella, pg_temp.previa('OW', p)->>'huella', 'x'),
    jsonb_build_array(jsonb_build_object('employee_id', pg_temp.k('A'), 'hours_worked', 8, 'tip_amount_crc', p_a, 'tip_amount_usd', 0, 'covered_role', null, 'points', 80, 'payout_crc', p_a + 10000),
                      jsonb_build_object('employee_id', pg_temp.k('B'), 'hours_worked', 8, 'tip_amount_crc', 0, 'tip_amount_usd', 0, 'covered_role', null, 'points', 20, 'payout_crc', 20000)),
    jsonb_build_object('pool_efectivo_crc', 20000, 'pool_efectivo_usd', 0, 'pool_barra_crc', 0, 'pool_barra_electronico_crc', 10000, 'pool_total_crc', coalesce(p_total, p_a + 30000)),
    p_motivo, p_elige, p_conf)) $f$;
-- Las lecturas llevan un `set` para que Postgres no las meta en la consulta de afuera: así ven lo que se acaba de escribir.
-- la regla de pozo.ts (contribucionPozo) para este local: caja física, efectivo, ni pendiente ni rechazado
create function pg_temp.pozo() returns numeric language sql set work_mem = '4MB' as $f$
  select coalesce(sum(case when movement_type = 'ingreso' then amount_crc when movement_type like 'egreso%' then -amount_crc else 0 end), 0) from public.cash_movements
   where location_id = 'p318z' and caja_origen in ('Caja Fuerte', 'Caja Proveedores', 'Registradora') and coalesce(method, '') in ('', 'Efectivo') and status = 'aprobado' $f$;
-- propinasPagadasEnFecha (propinaPago.ts) del día del turno y de hoy
create function pg_temp.pagadas(p_dia date) returns numeric language sql set work_mem = '4MB' as $f$
  select coalesce(sum(m.amount_crc), 0) from public.cash_movements m left join public.cash_sessions s on s.id = m.session_id
   where m.location_id = 'p318z' and m.subcategory = 'Propinas por turno' and m.status = 'aprobado' and m.method <> 'Transferencia'
     and coalesce(s.session_date, (m.created_at at time zone 'America/Costa_Rica')::date) = p_dia $f$;
create function pg_temp.hoy() returns date language sql as $f$ select (now() at time zone 'America/Costa_Rica')::date $f$;
create function pg_temp.pago(p text) returns numeric language sql set work_mem = '4MB' as $f$ select amount_crc from public.cash_movements where id = pg_temp.k(p || '/p') $f$;
create function pg_temp.elec(p text) returns numeric language sql set work_mem = '4MB' as $f$ select (public._propina_correccion_estado(pg_temp.k(p))->>'electronico')::numeric $f$;
create function pg_temp.vig(p text) returns numeric language sql set work_mem = '4MB' as $f$ select (public._propina_correccion_estado(pg_temp.k(p))->>'vigente')::numeric $f$;
create function pg_temp.aj(p text, p_id text) returns public.cash_movements language sql set work_mem = '4MB' as $f$ select m from public.cash_movements m where client_op_id = pg_temp.k(p || p_id) $f$;
create function pg_temp.dia(p text) returns date language sql as $f$ select dia from _t318 where t = p $f$;
create temp table _p318 (k text primary key, v numeric) on commit drop;
create function pg_temp.marca(p text) returns void language sql set work_mem = '4MB' as $f$ insert into _p318 values (p, pg_temp.pozo()) $f$;
create function pg_temp.mueve(p text) returns numeric language sql set work_mem = '4MB' as $f$ select pg_temp.pozo() - v from _p318 where k = p $f$;

-- ── T · cada fila de la tabla ──
select pg_temp.arma('t1', 'nada'); select pg_temp.marca('t1');
select pg_temp.r('T01 sin pago: se corrige y Caja no cambia', x @> '{"estado": "listo", "caso": "sin_pago"}' and pg_temp.elec('t1') = 45000 and pg_temp.mueve('t1') = 0, x::text)
  from (select pg_temp.corr('t1', 'a', 35000, null, null) x) q;
select pg_temp.r('T01b sin pago y con elección: no se guarda', pg_temp.err(pg_temp.corr('t1', 'b', 36000, 'efectivo_hoy')) = 'PC001' and pg_temp.elec('t1') = 45000);
select pg_temp.arma('t2', 'rechazado'); select pg_temp.marca('t2');
select pg_temp.r('T02 pago rechazado: se corrige y el rechazado queda como estaba', x @> '{"caso": "sin_pago"}' and pg_temp.pago('t2') = 40000 and pg_temp.mueve('t2') = 0, x::text)
  from (select pg_temp.corr('t2', 'a', 35000, null, null) x) q;
select pg_temp.arma('t3', 'pendiente'); select pg_temp.marca('t3');
select pg_temp.r('T03 pendiente: cambia su monto a 45.000, el pozo no se mueve', x @> '{"caso": "pendiente"}' and pg_temp.pago('t3') = 45000 and pg_temp.mueve('t3') = 0
  and (select status from public.cash_movements where id = pg_temp.k('t3/p')) = 'pendiente', x::text) from (select pg_temp.corr('t3', 'a', 35000, null, null) x) q;
select pg_temp.arma('t4', 'abierto'); select pg_temp.marca('t4');
select pg_temp.r('T04 pagado, día abierto: cambia el monto (40.000 → 45.000) y el pozo baja 5.000', x @> '{"caso": "dia_abierto"}' and pg_temp.pago('t4') = 45000 and pg_temp.mueve('t4') = -5000
  and pg_temp.pagadas(pg_temp.dia('t4')) = 45000, x::text) from (select pg_temp.corr('t4', 'a', 35000, null, null) x) q;
select pg_temp.arma('t5', 'cerrado'); select pg_temp.marca('t5');
select pg_temp.r('T05 día cerrado sin motivo: no', pg_temp.err(pg_temp.corr('t5', 'x', 30000, null, '  ')) = 'PC004');
select pg_temp.r('T06 día cerrado, el electrónico no cambia: con motivo, sin elección y sin Caja', x @> '{"caso": "dia_cerrado", "diferencia": 0}' and pg_temp.mueve('t5') = 0 and pg_temp.pago('t5') = 40000, x::text)
  from (select pg_temp.corr('t5', 'a', 30000) x) q;
select pg_temp.r('T06b sin diferencia no se acepta una elección', pg_temp.err(pg_temp.corr('t5', 'b', 30000, 'efectivo_hoy')) = 'PC001');

-- ── S · sube 5.000 con el día cerrado ──
select pg_temp.arma('s1', 'cerrado'); select pg_temp.marca('s1');
select pg_temp.r('S01 sube sin elegir, o con una elección de baja: no, y no quedó NADA (propinas, Caja ni rastro)',
  pg_temp.err(pg_temp.corr('s1', 'x', 35000)) = 'PC002' and pg_temp.err(pg_temp.corr('s1', 'x', 35000, 'devuelto_efectivo')) = 'PC002' and pg_temp.err(pg_temp.corr('s1', 'x', 35000, 'cualquiera')) = 'PC002'
  and pg_temp.elec('s1') = 40000 and pg_temp.mueve('s1') = 0 and not exists (select 1 from public.propina_correcciones where tip_session_id = pg_temp.k('s1')));
select pg_temp.r('S02 efectivo hoy: pozo −5.000, pago viejo intacto, movimiento de HOY', x @> '{"diferencia": 5000}' and pg_temp.mueve('s1') = -5000 and pg_temp.pago('s1') = 40000 and pg_temp.elec('s1') = 45000
  and (pg_temp.aj('s1', 'a')).movement_type = 'egreso_personal' and (pg_temp.aj('s1', 'a')).amount_crc = 5000 and (pg_temp.aj('s1', 'a')).session_id is null
  and ((pg_temp.aj('s1', 'a')).created_at at time zone 'America/Costa_Rica')::date = pg_temp.hoy() and (pg_temp.aj('s1', 'a')).location_id = 'p318z', x::text)
  from (select pg_temp.corr('s1', 'a', 35000, 'efectivo_hoy') x) q;
select pg_temp.r('S03 el ajuste no es «Propinas por turno», no suma en lo pagado del día viejo ni de hoy, y dice «propina»', pg_temp.pagadas(pg_temp.dia('s1')) = 40000 and pg_temp.pagadas(pg_temp.hoy()) = 0
  and (pg_temp.aj('s1', 'a')).subcategory = 'Ajuste de propinas' and (pg_temp.aj('s1', 'a')).description !~ '^Propinas turno' and (pg_temp.aj('s1', 'a')).account_id is null);
create function pg_temp.dos(p text) returns jsonb language plpgsql as $f$
declare h text := pg_temp.previa('OW', p)->>'huella'; a jsonb; b jsonb; c jsonb; begin
  a := pg_temp.corr(p, 'a', 35000, 'efectivo_hoy', p_huella => h); b := pg_temp.corr(p, 'a', 35000, 'efectivo_hoy', p_huella => h);
  c := pg_temp.corr(p, 'a', 36000, 'efectivo_hoy', p_huella => h);
  return jsonb_build_object('a', a, 'b', b, 'c', c, 'd', pg_temp.corr(p, 'z', 35000, 'efectivo_hoy', p_huella => h)); end $f$;
select pg_temp.arma('s2', 'cerrado'); select pg_temp.marca('s2');
select pg_temp.r('S04 el mismo pedido otra vez no duplica; con otros datos o con lo que se vio antes, no guarda', x->'a' @> '{"repetido": false}' and x->'b' @> '{"repetido": true, "diferencia": 5000}'
  and x#>>'{a,movimiento_id}' = x#>>'{b,movimiento_id}' and pg_temp.err(x->'c') = 'PC007' and pg_temp.err(x->'d') = 'PC001' and pg_temp.mueve('s2') = -5000 and pg_temp.elec('s2') = 45000, x::text) from (select pg_temp.dos('s2') x) q;
select pg_temp.arma('s3', 'cerrado'); select pg_temp.marca('s3');
select pg_temp.r('S05 transferencia: pendiente, desde Banco, el pozo no se mueve', x @> '{"diferencia": 5000}' and pg_temp.mueve('s3') = 0 and (pg_temp.aj('s3', 'a')).method = 'Transferencia'
  and (pg_temp.aj('s3', 'a')).caja_origen = 'Banco' and (pg_temp.aj('s3', 'a')).status = 'pendiente' and pg_temp.vig('s3') = 45000, x::text) from (select pg_temp.corr('s3', 'a', 35000, 'transferencia') x) q;
-- ── J · un ajuste que todavía puede cambiar de estado (H1) ──
select pg_temp.r('J01 con la transferencia pendiente, ni subir, ni bajar, ni volver al original: PC008 y no queda nada', pg_temp.err(pg_temp.corr('s3', 'j1', 40000, 'efectivo_hoy')) = 'PC008'
  and pg_temp.err(pg_temp.corr('s3', 'j2', 30000, 'no_se_recupera')) = 'PC008' and pg_temp.err(pg_temp.corr('s3', 'j3', 30000, 'devuelto_efectivo')) = 'PC008' and pg_temp.err(pg_temp.corr('s3', 'j4', 40000)) = 'PC008'
  and pg_temp.elec('s3') = 45000 and pg_temp.mueve('s3') = 0 and (select count(*) from public.propina_correcciones where tip_session_id = pg_temp.k('s3')) = 1);
select pg_temp.r('J02 sin diferencia de plata sí se corrige (horas), con la transferencia pendiente', pg_temp.corr('s3', 'j5', 35000) @> '{"caso": "dia_cerrado", "diferencia": 0}');
update public.cash_movements set status = 'rechazado' where client_op_id = pg_temp.k('s3a');
select pg_temp.r('S06 si rechazan esa transferencia, vuelve a deberse: guardar igual pide elegir de nuevo', pg_temp.vig('s3') = 40000 and pg_temp.err(pg_temp.corr('s3', 'b', 35000)) = 'PC002'
  and pg_temp.corr('s3', 'c', 35000, 'efectivo_hoy') @> '{"diferencia": 5000}' and pg_temp.mueve('s3') = -5000);
select pg_temp.arma('s4', 'cerrado'); select pg_temp.marca('s4');
select pg_temp.r('S07 ya estaba pagado: solo el rastro', x @> '{"diferencia": 5000, "movimiento_id": null}' and pg_temp.mueve('s4') = 0 and pg_temp.aj('s4', 'a') is null and pg_temp.vig('s4') = 45000, x::text)
  from (select pg_temp.corr('s4', 'a', 35000, 'ya_pagado') x) q;
select pg_temp.arma('s5', 'cerrado'); select pg_temp.marca('s5');
select pg_temp.r('S08 diferencia mayor que lo pagado: pide confirmar (y confirmada entra)', pg_temp.err(pg_temp.corr('s5', 'x', 330000, 'efectivo_hoy')) = 'PC003' and pg_temp.elec('s5') = 40000 and pg_temp.mueve('s5') = 0
  and pg_temp.corr('s5', 'a', 80000, 'efectivo_hoy', p_conf => true) @> '{"diferencia": 50000}' and pg_temp.mueve('s5') = -50000);

-- ── B · baja 5.000 ──
select pg_temp.arma('b1', 'cerrado'); select pg_temp.marca('b1');
select pg_temp.r('B01 baja sin elegir o con una de subida: no', pg_temp.err(pg_temp.corr('b1', 'x', 25000)) = 'PC002' and pg_temp.err(pg_temp.corr('b1', 'x', 25000, 'ya_pagado')) = 'PC002');
select pg_temp.r('B02 lo devolvieron en efectivo: ingreso de hoy, pozo +5.000, y no suma como propina pagada', x @> '{"diferencia": -5000}' and pg_temp.mueve('b1') = 5000 and pg_temp.pago('b1') = 40000
  and (pg_temp.aj('b1', 'a')).movement_type = 'ingreso' and (pg_temp.aj('b1', 'a')).caja_origen = 'Registradora' and pg_temp.pagadas(pg_temp.hoy()) = 0 and pg_temp.vig('b1') = 35000, x::text)
  from (select pg_temp.corr('b1', 'a', 25000, 'devuelto_efectivo') x) q;
select pg_temp.arma('b2', 'cerrado'); select pg_temp.marca('b2');
select pg_temp.r('B03 no se recupera: solo el rastro', x @> '{"diferencia": -5000}' and pg_temp.mueve('b2') = 0 and pg_temp.vig('b2') = 35000 and pg_temp.elec('b2') = 35000, x::text) from (select pg_temp.corr('b2', 'a', 25000, 'no_se_recupera') x) q;

-- ── D · dos seguidas, ida y vuelta ──
select pg_temp.arma('d1', 'cerrado'); select pg_temp.marca('d1');
select pg_temp.r('D01 40 → 45 → 52 (mil): paga 5.000 y después 7.000, no 12.000', pg_temp.corr('d1', 'a', 35000, 'efectivo_hoy') @> '{"diferencia": 5000}' and pg_temp.corr('d1', 'b', 42000, 'efectivo_hoy') @> '{"diferencia": 7000}'
  and pg_temp.mueve('d1') = -12000 and pg_temp.vig('d1') = 52000 and pg_temp.pago('d1') = 40000);
select pg_temp.r('D02 volver al valor original pide decir si la plata volvió; si volvió, el pozo queda como al principio', pg_temp.err(pg_temp.corr('d1', 'c', 30000)) = 'PC002'
  and pg_temp.corr('d1', 'd', 30000, 'devuelto_efectivo') @> '{"diferencia": -12000}' and pg_temp.mueve('d1') = 0 and pg_temp.vig('d1') = 40000);
select pg_temp.arma('d2', 'cerrado'); select pg_temp.marca('d2');
select pg_temp.r('D03 «ya estaba pagado» +5.000 y después baja a 40.000: la diferencia es −5.000', pg_temp.corr('d2', 'a', 35000, 'ya_pagado') @> '{"diferencia": 5000}'
  and pg_temp.corr('d2', 'b', 30000, 'no_se_recupera') @> '{"diferencia": -5000}' and pg_temp.mueve('d2') = 0 and pg_temp.vig('d2') = 40000);
select pg_temp.arma('d3', 'cerrado'); select pg_temp.marca('d3');
select pg_temp.corr('d3', 'a', 35000, 'efectivo_hoy'); delete from public.cash_cierres_dia where session_date = pg_temp.dia('d3');
select pg_temp.r('D04 deshacen el cierre y corrigen a 47.000: el pago viejo queda en 42.000 (47 − 5 ya ajustados): el equipo recibe 47.000 en total',
  pg_temp.corr('d3', 'b', 37000, null, null) @> '{"caso": "dia_abierto", "diferencia": 2000}' and pg_temp.pago('d3') = 42000 and pg_temp.mueve('d3') = -7000 and pg_temp.vig('d3') = 47000);

-- ── J (sigue) y G ──
select pg_temp.arma('j1', 'cerrado'); select pg_temp.marca('j1'); select pg_temp.corr('j1', 'a', 35000, 'transferencia');
delete from public.cash_cierres_dia where session_date = pg_temp.dia('j1');
select pg_temp.r('J03 deshecho el cierre, con el ajuste pendiente: tampoco', pg_temp.previa('MA', 'j1')->>'caso' = 'dia_abierto' and pg_temp.err(pg_temp.corr('j1', 'b', 37000, null)) = 'PC008' and pg_temp.pago('j1') = 40000);
update public.cash_movements set status = 'pendiente' where id = pg_temp.k('j1/p');
select pg_temp.r('J04 con el pago viejo pendiente: tampoco', pg_temp.previa('MA', 'j1')->>'caso' = 'pendiente' and pg_temp.err(pg_temp.corr('j1', 'b', 37000, null)) = 'PC008');
update public.cash_movements set status = 'rechazado' where id = pg_temp.k('j1/p');
select pg_temp.r('J05 con el pago viejo rechazado: tampoco', pg_temp.previa('MA', 'j1')->>'caso' = 'sin_pago' and pg_temp.err(pg_temp.corr('j1', 'b', 37000, null)) = 'PC008' and pg_temp.elec('j1') = 45000);
select pg_temp.arma('j2', 'cerrado'); select pg_temp.marca('j2'); select pg_temp.corr('j2', 'a', 35000, 'transferencia');
update public.cash_movements set status = 'aprobado' where client_op_id = pg_temp.k('j2a');
select pg_temp.r('J06 aprobada: 45.000 pagados de verdad, y volver a 40.000 mide −5.000', pg_temp.vig('j2') = 45000 and pg_temp.corr('j2', 'b', 30000, 'devuelto_efectivo') @> '{"diferencia": -5000}' and pg_temp.mueve('j2') = 5000 and pg_temp.vig('j2') = 40000);
select pg_temp.arma('j3', 'cerrado'); select pg_temp.marca('j3'); select pg_temp.corr('j3', 'a', 35000, 'efectivo_hoy');
update public.cash_movements set amount_crc = 4000 where client_op_id = pg_temp.k('j3a');
select pg_temp.r('J07 le cambian el monto al ajuste a mano (5.000 → 4.000): faltan 1.000, y se piden aunque no se toque el electrónico', pg_temp.vig('j3') = 44000 and pg_temp.err(pg_temp.corr('j3', 'b', 35000)) = 'PC002'
  and pg_temp.corr('j3', 'c', 35000, 'efectivo_hoy') @> '{"diferencia": 1000}' and pg_temp.mueve('j3') = -5000);
update public.cash_movements set status = 'pendiente' where client_op_id = pg_temp.k('j3a');
select pg_temp.r('J08 vuelven a «Pendiente» un ajuste en efectivo: el pozo lo devuelve y frena igual', pg_temp.mueve('j3') = -1000 and pg_temp.err(pg_temp.corr('j3', 'd', 36000, 'efectivo_hoy')) = 'PC008');
select pg_temp.arma('j4', 'cerrado'); select pg_temp.corr('j4', 'a', 35000, 'efectivo_hoy');
update public.cash_movements set movement_type = 'ingreso' where client_op_id = pg_temp.k('j4a');
select pg_temp.r('J09 le cambian el tipo a mano: ingreso cuenta al revés y traspaso no cuenta (como en el pozo)', pg_temp.vig('j4') = 35000);
update public.cash_movements set movement_type = 'traspaso' where client_op_id = pg_temp.k('j4a');
select pg_temp.r('J09b traspaso', pg_temp.vig('j4') = 40000);

-- ── G · borran el pago viejo después de un ajuste (H3) ──
create function pg_temp.resta(p_quien text, p text) returns numeric language sql set work_mem = '4MB' as $f$ select (pg_temp.como(pg_temp.k(p_quien), 'public.propina_ajustes_desde(date ''1999-01-01'')')->>pg_temp.k(p)::text)::numeric $f$;
select pg_temp.arma('g1', 'cerrado'); select pg_temp.marca('g1'); select pg_temp.corr('g1', 'a', 35000, 'efectivo_hoy');
delete from public.cash_movements where id = pg_temp.k('g1/p');
select pg_temp.r('G01 sin el pago, quedan por pagar 45.000 − 5.000 ya ajustados; lo ve también el cajero', pg_temp.elec('g1') - pg_temp.resta('CA', 'g1') = 40000 and pg_temp.resta('MA', 'g1') = 5000 and pg_temp.resta('CO', 'g1') = 5000);
insert into public.cash_movements (created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id, created_at)
  values (pg_temp.k('CA'), 'egreso_personal', 40000, 'Propinas turno ' || pg_temp.dia('g1') || ' Noche', 'Propinas por turno', 'Efectivo', 'Registradora', 'aprobado', 'p318z', pg_temp.dia('g1') + time '18:00');
select pg_temp.r('G02 pagado de nuevo por 40.000: 45.000 en total, ni un colón más', pg_temp.vig('g1') = 45000 and pg_temp.mueve('g1') = -5000);
select pg_temp.r('G03 el salonero, el inactivo y anon no; el encargado de otro local no ve este turno', pg_temp.err(pg_temp.como(pg_temp.k('SA'), 'public.propina_ajustes_desde(date ''1999-01-01'')')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('IN'), 'public.propina_ajustes_desde(date ''1999-01-01'')')) = '42501' and pg_temp.err(pg_temp.como(null, 'public.propina_ajustes_desde(date ''1999-01-01'')')) = '42501' and pg_temp.resta('MB', 'g1') is null);
select pg_temp.arma('g2', 'cerrado'); select pg_temp.corr('g2', 'a', 35000, 'efectivo_hoy'); delete from public.cash_movements where id = pg_temp.k('g2/p');
update public.tip_sessions set pool_barra_electronico_crc = 0 where id = pg_temp.k('g2');
select pg_temp.r('G04 sin pago, un electrónico menor que lo ya ajustado no se guarda', pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.propina_turno_corregir(gen_random_uuid(), %L, %L, %L::jsonb, null, %L::jsonb)', pg_temp.k('g2'), pg_temp.previa('MA', 'g2')->>'huella',
  jsonb_build_array(jsonb_build_object('employee_id', pg_temp.k('A'), 'hours_worked', 8, 'tip_amount_crc', 4000, 'points', 80, 'payout_crc', 24000), jsonb_build_object('employee_id', pg_temp.k('B'), 'hours_worked', 8, 'points', 20, 'payout_crc', 0)),
  '{"pool_efectivo_crc": 20000, "pool_efectivo_usd": 0, "pool_barra_crc": 0, "pool_barra_electronico_crc": 0, "pool_total_crc": 24000}'))) = 'PC005');
-- Sube a 90.000 (ajuste +50.000), baja a 20.000 (devuelven 70.000) y borran esa devolución: quedan 50.000 ajustados y un electrónico de 20.000.
-- Como encargado y por los caminos de la app: delete_movement_cascade, deshacer_cierre_dia y el estado del pago en Movimientos.
-- (El permiso de tabla ya existe en Supabase; la base local no lo trae. La RLS sigue mandando.)
grant select, update, delete on public.cash_movements, public.cash_cierres_dia to authenticated;
create function pg_temp.sobra(p text, p_como text) returns text language plpgsql as $f$ declare v text; v_pago uuid := pg_temp.k(p || '/p'); begin
  v := pg_temp.err(pg_temp.corr(p, 'a', 80000, 'efectivo_hoy', p_conf => true)) || pg_temp.err(pg_temp.corr(p, 'b', 10000, 'devuelto_efectivo'))
    || pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('(select 1 from public.delete_movement_cascade(%L, %L))', (pg_temp.aj(p, 'b')).id, 'ficticio')));
  if p_como = 'dia_abierto' then v := v || pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.deshacer_cierre_dia(%L::date)', pg_temp.dia(p))));
  else
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('MA'), 'role', 'authenticated')::text, true); set local role authenticated;
    update public.cash_movements set status = p_como where id = v_pago;
    reset role; perform set_config('request.jwt.claims', '', true);
  end if;
  return v || ' ' || (pg_temp.previa('MA', p)->>'caso') || ' ' || round((pg_temp.previa('MA', p)->>'electronico')::numeric) || ' ' || round((pg_temp.previa('MA', p)->>'ajustes')::numeric);
end $f$;
create function pg_temp.intacto(p text, p_id text) returns boolean language sql set work_mem = '4MB' as $f$
  select pg_temp.pago(p) = 40000 and pg_temp.elec(p) = 20000 and not exists (select 1 from public.propina_correcciones where id = pg_temp.k(p || p_id)) $f$;
select pg_temp.arma('g5', 'cerrado'); select pg_temp.arma('g6', 'cerrado'); select pg_temp.arma('g7', 'cerrado');
select pg_temp.r('G05 día abierto, mismo electrónico y ajustes mayores: no se guarda y el pago no queda en −30.000', x = 'ACEPTÓACEPTÓACEPTÓACEPTÓ dia_abierto 20000 50000'
  and pg_temp.err(pg_temp.corr('g5', 'c', 10000, null, null)) = 'PC005' and pg_temp.intacto('g5', 'c'), x || ' · pago ' || pg_temp.pago('g5')) from (select pg_temp.sobra('g5', 'dia_abierto') x) q;
select pg_temp.r('G05b ídem cambiando el electrónico', pg_temp.err(pg_temp.corr('g5', 'd', 9000, null, null)) = 'PC005' and pg_temp.intacto('g5', 'd'));
select pg_temp.r('G06 ídem con el pago vuelto a «Pendiente»', x = 'ACEPTÓACEPTÓACEPTÓ pendiente 20000 50000'
  and pg_temp.err(pg_temp.corr('g6', 'c', 10000, null, null)) = 'PC005' and pg_temp.intacto('g6', 'c'), x || ' · pago ' || pg_temp.pago('g6')) from (select pg_temp.sobra('g6', 'pendiente') x) q;
select pg_temp.r('G07 ídem con el pago rechazado: no hay pago que cambiar, se corrigen las horas y Caja no cambia', x = 'ACEPTÓACEPTÓACEPTÓ sin_pago 20000 50000'
  and pg_temp.corr('g7', 'c', 10000, null, null) @> '{"caso": "sin_pago", "diferencia": 0}' and pg_temp.pago('g7') = 40000, x) from (select pg_temp.sobra('g7', 'rechazado') x) q;
select pg_temp.r('G08 resuelto en Movimientos (borran también el ajuste de 50.000), el mismo electrónico ya se guarda: el pago queda en 20.000', pg_temp.err(pg_temp.como(pg_temp.k('MA'),
    format('(select 1 from public.delete_movement_cascade(%L, %L))', (pg_temp.aj('g5', 'a')).id, 'ficticio'))) = 'ACEPTÓ'
  and pg_temp.corr('g5', 'e', 10000, null, null) @> '{"caso": "dia_abierto", "diferencia": -20000}' and pg_temp.pago('g5') = 20000 and pg_temp.vig('g5') = 20000);

-- ── K · una diferencia anotada sin plata y el día sin cerrar: se frena y se pide cerrar (decisión del dueño, 26-dic) ──
create function pg_temp.reabre(p text) returns text language sql as $f$ select pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.deshacer_cierre_dia(%L::date)', pg_temp.dia(p)))) $f$;
create function pg_temp.cierra(p text) returns text language plpgsql as $f$ begin insert into public.cash_cierres_dia (session_date, tipo, manager, location_id) values (pg_temp.dia(p), 'completo', 'Ficticio', 'p318z'); return 'ACEPTÓ'; end $f$;
create function pg_temp.igual(p text, p_id text, p_elec numeric) returns boolean language sql set work_mem = '4MB' as $f$
  select pg_temp.pago(p) = 40000 and pg_temp.elec(p) = p_elec and pg_temp.mueve(p) = 0 and not exists (select 1 from public.propina_correcciones where id = pg_temp.k(p || p_id)) $f$;
select pg_temp.arma('k1', 'cerrado'); select pg_temp.arma('k2', 'cerrado'); select pg_temp.marca('k1'); select pg_temp.marca('k2');
select pg_temp.corr('k1', 'a', 25000, 'no_se_recupera'); select pg_temp.corr('k2', 'a', 35000, 'ya_pagado');
select pg_temp.r('K01 «no se recupera» −5.000 y el cierre deshecho: ni volver a 40.000 (quedaba en 45.000) ni bajar más', pg_temp.reabre('k1') = 'ACEPTÓ' and pg_temp.previa('MA', 'k1')->>'caso' = 'dia_abierto'
  and pg_temp.err(pg_temp.corr('k1', 'b', 30000, null, null)) = 'PC009' and pg_temp.err(pg_temp.corr('k1', 'b', 20000, null, null)) = 'PC009' and pg_temp.igual('k1', 'b', 35000), 'pago ' || pg_temp.pago('k1'));
select pg_temp.r('K02 «ya estaba pagado» +5.000 y el cierre deshecho: ni volver a 40.000 (quedaba en 35.000) ni subir más', pg_temp.reabre('k2') = 'ACEPTÓ' and pg_temp.previa('MA', 'k2')->>'caso' = 'dia_abierto'
  and pg_temp.err(pg_temp.corr('k2', 'b', 30000, null, null)) = 'PC009' and pg_temp.err(pg_temp.corr('k2', 'b', 40000, null, null)) = 'PC009' and pg_temp.igual('k2', 'b', 45000), 'pago ' || pg_temp.pago('k2'));
select pg_temp.r('K03 el mensaje dice qué hacer y de qué día es el pago', x->>'error' = 'PC009:Cerrá primero el día y corregí ahí. Este turno tiene una diferencia anotada que no pasó por Caja (su pago es del ' || pg_temp.dia('k1') || ').', x::text)
  from (select pg_temp.corr('k1', 'b', 30000, null, null) x) q;
select pg_temp.r('K04 solo las horas (sin diferencia) sí se guarda, y el pago no cambia', pg_temp.corr('k1', 'h', 25000, null, null) @> '{"caso": "dia_abierto", "diferencia": 0}' and pg_temp.corr('k2', 'h', 35000, null, null) @> '{"caso": "dia_abierto", "diferencia": 0}'
  and pg_temp.pago('k1') = 40000 and pg_temp.pago('k2') = 40000);
select pg_temp.r('K05 la salida sirve: con el día cerrado se vuelve a 40.000, sin plata nueva y con el pago en 40.000', pg_temp.cierra('k1') = 'ACEPTÓ' and pg_temp.cierra('k2') = 'ACEPTÓ'
  and pg_temp.corr('k1', 'c', 30000, 'ya_pagado') @> '{"caso": "dia_cerrado", "diferencia": 5000}' and pg_temp.corr('k2', 'c', 30000, 'no_se_recupera') @> '{"caso": "dia_cerrado", "diferencia": -5000}'
  and pg_temp.igual('k1', 'b', 40000) and pg_temp.igual('k2', 'b', 40000) and pg_temp.vig('k1') = 40000 and pg_temp.vig('k2') = 40000);
select pg_temp.arma('k3', 'cerrado'); select pg_temp.corr('k3', 'a', 25000, 'no_se_recupera'); update public.cash_movements set status = 'pendiente' where id = pg_temp.k('k3/p');
select pg_temp.r('K06 con el pago «Pendiente» y el día YA cerrado no manda a cerrar: dice marcarlo pagado', pg_temp.previa('MA', 'k3')->>'caso' = 'pendiente' and x->>'error' like 'PC009:%marcalo pagado en Caja, cerrá el día si falta%rechazalo en Caja y corregí de nuevo.'
  and pg_temp.pago('k3') = 40000 and pg_temp.elec('k3') = 35000 and pg_temp.corr('k3', 'h', 25000, null, null) @> '{"caso": "pendiente", "diferencia": 0}', x::text) from (select pg_temp.corr('k3', 'b', 30000, null, null) x) q;
update public.cash_movements set status = 'aprobado', method = 'Transferencia', caja_origen = 'Banco' where id = pg_temp.k('k3/p');  -- = aprobacionPropinaFields()
select pg_temp.r('K07 marcado pagado, ya se corrige con el día cerrado', pg_temp.corr('k3', 'c', 30000, 'ya_pagado') @> '{"caso": "dia_cerrado", "diferencia": 5000}' and pg_temp.pago('k3') = 40000);
select pg_temp.arma('k4', 'cerrado'); select pg_temp.corr('k4', 'a', 80000, 'ya_pagado', p_conf => true); select pg_temp.corr('k4', 'b', 10000, 'devuelto_efectivo');
delete from public.cash_movements where client_op_id = pg_temp.k('k4b');
select pg_temp.r('K08 lo anotado es más que la propina: manda a cerrar el día y no a Movimientos, donde no hay ajuste que borrar; cerrado, se resuelve', pg_temp.reabre('k4') = 'ACEPTÓ' and pg_temp.previa('MA', 'k4') @> '{"ajustes": 50000, "electronico": 20000}'
  and pg_temp.err(pg_temp.corr('k4', 'c', 10000, null, null)) = 'PC009' and pg_temp.pago('k4') = 40000 and pg_temp.cierra('k4') = 'ACEPTÓ'
  and pg_temp.corr('k4', 'd', 10000, 'no_se_recupera') @> '{"diferencia": -70000}' and pg_temp.vig('k4') = 20000 and pg_temp.pago('k4') = 40000);
select pg_temp.arma('k5', 'cerrado'); select pg_temp.corr('k5', 'a', 80000, 'ya_pagado', p_conf => true); delete from public.cash_movements where id = pg_temp.k('k5/p');
select pg_temp.r('K09 con el pago borrado y «ya estaba pagado» 50.000, no se baja de ahí', pg_temp.previa('MA', 'k5')->>'caso' = 'sin_pago' and pg_temp.err(pg_temp.corr('k5', 'b', 30000, null, null)) = 'PC005' and pg_temp.elec('k5') = 90000);
select pg_temp.arma('k6', 'cerrado');
select pg_temp.r('K10 borde: electrónico = ajustes en Caja (50.000): se guarda y el pago queda en 0', pg_temp.sobra('k6', 'dia_abierto') like '% dia_abierto 20000 50000'
  and pg_temp.corr('k6', 'c', 40000, null, null) @> '{"caso": "dia_abierto", "diferencia": -40000}' and pg_temp.pago('k6') = 0 and pg_temp.vig('k6') = 50000);

create function pg_temp.rompe(p_sql text) returns text language plpgsql as $f$ begin execute p_sql; return 'ACEPTÓ'; exception when others then return sqlstate; end $f$;
create function pg_temp.hace(p_sql text) returns boolean language sql as $f$ select pg_temp.rompe(p_sql) = 'ACEPTÓ' $f$;
-- ── L · el pago se borró o se rechazó: se pide la propina corregida (decisión del dueño, 26-dic) ──
-- por_pagar = lo que muestra «Propinas por pagar» al cajero (electrónico − propina_ajustes_desde); tiene que ser lo mismo que dice la previa.
create function pg_temp.por_pagar(p text) returns numeric language sql set work_mem = '4MB' as $f$ select case when pg_temp.previa('MA', p)->>'caso' = 'sin_pago'
  and (pg_temp.previa('MA', p)->>'ajustes')::numeric = coalesce(pg_temp.resta('CA', p), 0) then pg_temp.elec(p) - coalesce(pg_temp.resta('CA', p), 0) end $f$;
create function pg_temp.quita(p text, p_como text default 'borrado') returns text language plpgsql as $f$ declare v uuid; begin
  select id into v from public.cash_movements where description = 'Propinas turno ' || pg_temp.dia(p) || ' Noche' and status <> 'rechazado';
  if p_como = 'borrado' then return pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('(select 1 from public.delete_movement_cascade(%L, %L))', v, 'ficticio'))); end if;
  update public.cash_movements set status = p_como where id = v; return 'ACEPTÓ'; end $f$;
create function pg_temp.paga(p text) returns numeric language sql as $f$
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id, created_at)
    values (pg_temp.k('CA'), 'egreso_personal', pg_temp.por_pagar(p), 'Propinas turno ' || pg_temp.dia(p) || ' Noche', 'Propinas por turno', 'Efectivo', 'Registradora', 'aprobado', 'p318z', pg_temp.dia(p) + time '18:00') returning amount_crc $f$;
create function pg_temp.sola(p text, p_id text, p_a numeric) returns boolean language sql as $f$ select pg_temp.corr(p, p_id, p_a) @> '{"estado": "listo", "diferencia": 0}' $f$;  -- solo horas: no aparece una diferencia
select pg_temp.arma('l' || i, 'cerrado') from generate_series(1, 13) i;
create function pg_temp.l_vuelve(p text, p_como text) returns text language plpgsql as $f$ declare v text := ''; begin
  perform pg_temp.corr(p, 'a', 25000, 'no_se_recupera'); perform pg_temp.quita(p, p_como); v := round(pg_temp.por_pagar(p))::text;
  v := v || ' ' || pg_temp.err(pg_temp.corr(p, 'b', 30000, null, null)) || ' ' || round(pg_temp.por_pagar(p)) || ' ' || round(pg_temp.paga(p)) || ' ' || round(pg_temp.vig(p)) || ' ' || pg_temp.sola(p, 'c', 30000);
  return v; end $f$;
select pg_temp.r('L01 «no se recupera» y borran el pago: pide 35.000; vuelven a 40.000: pide 40.000 (pedía 45.000); pagado, no aparece otra diferencia', x = '35000 ACEPTÓ 40000 40000 40000 true', x) from (select pg_temp.l_vuelve('l1', 'borrado') x) q;
select pg_temp.r('L02 ídem con el pago rechazado', x = '35000 ACEPTÓ 40000 40000 40000 true', x) from (select pg_temp.l_vuelve('l2', 'rechazado') x) q;
select pg_temp.r('L03 «no se recupera», borran el pago y pagan los 35.000 que pide: queda en paz', pg_temp.corr('l3', 'a', 25000, 'no_se_recupera') is not null and pg_temp.quita('l3') = 'ACEPTÓ' and pg_temp.paga('l3') = 35000 and pg_temp.vig('l3') = 35000 and pg_temp.sola('l3', 'b', 25000));
select pg_temp.r('L04 bajó con «no se recupera» y volvió con «ya estaba pagado»; borran el pago: pide 40.000, no 35.000', pg_temp.corr('l4', 'a', 25000, 'no_se_recupera') is not null and pg_temp.corr('l4', 'b', 30000, 'ya_pagado') is not null
  and pg_temp.quita('l4') = 'ACEPTÓ' and pg_temp.por_pagar('l4') = 40000);
select pg_temp.r('L05 al revés («ya estaba pagado» y después «no se recupera»): también 40.000', pg_temp.corr('l5', 'a', 35000, 'ya_pagado') is not null and pg_temp.corr('l5', 'b', 30000, 'no_se_recupera') is not null
  and pg_temp.quita('l5', 'rechazado') = 'ACEPTÓ' and pg_temp.por_pagar('l5') = 40000);
select pg_temp.r('L06 «ya estaba pagado» se sigue descontando: 45.000 − 5.000', pg_temp.corr('l6', 'a', 35000, 'ya_pagado') is not null and pg_temp.quita('l6') = 'ACEPTÓ' and pg_temp.por_pagar('l6') = 40000 and pg_temp.paga('l6') = 40000 and pg_temp.sola('l6', 'b', 35000));
select pg_temp.r('L07 un ajuste con movimiento se sigue contando: devolvieron 5.000 en efectivo, se pagan 40.000 y quedan 35.000', pg_temp.corr('l7', 'a', 25000, 'devuelto_efectivo') is not null and pg_temp.quita('l7') = 'ACEPTÓ'
  and pg_temp.paga('l7') = 40000 and pg_temp.vig('l7') = 35000 and pg_temp.sola('l7', 'b', 25000));
select pg_temp.r('L08 pendiente que nunca se pagó: frena; rechazado, se corrige y pide 40.000', pg_temp.corr('l8', 'a', 25000, 'no_se_recupera') is not null and pg_temp.quita('l8', 'pendiente') = 'ACEPTÓ' and pg_temp.err(pg_temp.corr('l8', 'b', 30000, null, null)) = 'PC009'
  and pg_temp.quita('l8', 'rechazado') = 'ACEPTÓ' and pg_temp.corr('l8', 'c', 30000, null, null) @> '{"caso": "sin_pago"}' and pg_temp.por_pagar('l8') = 40000);
select pg_temp.r('L09 dos pagos seguidos, «no se recupera» en cada uno: cada baja se va con el suyo', pg_temp.corr('l9', 'a', 25000, 'no_se_recupera') is not null and pg_temp.quita('l9') = 'ACEPTÓ' and pg_temp.paga('l9') = 35000
  and pg_temp.corr('l9', 'b', 20000, 'no_se_recupera') @> '{"caso": "dia_cerrado", "diferencia": -5000}' and pg_temp.vig('l9') = 30000 and pg_temp.quita('l9') = 'ACEPTÓ' and pg_temp.por_pagar('l9') = 30000 and pg_temp.paga('l9') = 30000 and pg_temp.sola('l9', 'c', 20000));
select pg_temp.r('L10 dos pagos: la baja del primero (borrado) no se compensa con lo «ya pagado» del segundo (vivo)', pg_temp.corr('l10', 'a', 25000, 'no_se_recupera') is not null and pg_temp.quita('l10') = 'ACEPTÓ' and pg_temp.paga('l10') = 35000
  and pg_temp.corr('l10', 'b', 30000, 'ya_pagado') @> '{"diferencia": 5000}' and pg_temp.vig('l10') = 40000 and pg_temp.sola('l10', 'c', 30000) and pg_temp.quita('l10') = 'ACEPTÓ' and pg_temp.por_pagar('l10') = 35000);
select pg_temp.r('L11 el pago rechazado vuelve a «Pagado»: lo anotado vuelve a contar', pg_temp.corr('l11', 'a', 25000, 'no_se_recupera') is not null and pg_temp.quita('l11', 'rechazado') = 'ACEPTÓ' and pg_temp.por_pagar('l11') = 35000
  and pg_temp.hace(format('update public.cash_movements set status = ''aprobado'' where id = %L', pg_temp.k('l11/p'))) and pg_temp.vig('l11') = 35000);
select pg_temp.r('L12 lo anotado se compensó (neto 0) y reabren: no frena, y 42.000 deja el pago en 42.000', pg_temp.corr('l12', 'a', 25000, 'no_se_recupera') is not null and pg_temp.corr('l12', 'b', 30000, 'ya_pagado') is not null and pg_temp.reabre('l12') = 'ACEPTÓ'
  and pg_temp.corr('l12', 'c', 32000, null, null) @> '{"caso": "dia_abierto", "diferencia": 2000}' and pg_temp.pago('l12') = 42000);
create function pg_temp.efectivo_y_baja(p text) returns numeric language sql as $f$ select case when pg_temp.corr(p, 'a', 40000, 'efectivo_hoy') @> '{"diferencia": 10000}'
  and pg_temp.corr(p, 'b', 35000, 'no_se_recupera') @> '{"diferencia": -5000}' and pg_temp.quita(p) = 'ACEPTÓ' then pg_temp.por_pagar(p) end $f$;
select pg_temp.r('L13 subió 10.000 en efectivo y bajó 5.000 «no se recupera»; borran el pago: 45.000 − 10.000 = 35.000 (el efectivo no tapa la baja anotada)', x = 35000, x::text) from (select pg_temp.efectivo_y_baja('l13') x) q;

-- ── C · otro aparato cambió algo después de que se vio ──
create function pg_temp.pisado(p text, p_sql text, p_elige text default 'efectivo_hoy') returns text language plpgsql as $f$
declare h text := pg_temp.previa('MA', p)->>'huella'; begin execute p_sql; return pg_temp.err(pg_temp.corr(p, 'q' || md5(p_sql), 35000, p_elige, p_huella => h)); end $f$;
select pg_temp.arma('c1', 'cerrado'); select pg_temp.marca('c1');
select pg_temp.r('C01 cambió una propina, las horas, el pozo, el pago, el estado del pago o el cierre: no guarda y lo dice', bool_and(ok), string_agg(ok::text, ',')) from (
  select pg_temp.pisado('c1', q) = 'PC001' as ok from unnest(array[
    format('update public.tip_entries set tip_amount_crc = 31000 where session_id = %L and employee_id = %L', pg_temp.k('c1'), pg_temp.k('A')),
    format('update public.tip_entries set hours_worked = 7 where session_id = %L and employee_id = %L', pg_temp.k('c1'), pg_temp.k('B')),
    format('update public.tip_sessions set pool_efectivo_crc = 21000 where id = %L', pg_temp.k('c1')),
    format('update public.cash_movements set amount_crc = 41000 where id = %L', pg_temp.k('c1/p')),
    format('update public.cash_movements set status = %L where id = %L', 'pendiente', pg_temp.k('c1/p')),
    format('update public.cash_movements set status = %L where id = %L', 'aprobado', pg_temp.k('c1/p')),
    format('delete from public.cash_cierres_dia where session_date = %L', pg_temp.dia('c1'))]) q) z;
select pg_temp.arma('c2', 'cerrado'); select pg_temp.corr('c2', 'a', 35000, 'transferencia');
select pg_temp.r('C03 aprobaron, rechazaron o le cambiaron el monto al ajuste mientras se editaba: no guarda', bool_and(ok), string_agg(ok::text, ',')) from (
  select pg_temp.pisado('c2', format('update public.cash_movements set %s where client_op_id = %L', q, pg_temp.k('c2a'))) = 'PC001' as ok from unnest(array['status = ''aprobado''', 'amount_crc = 4000', 'status = ''rechazado''']) q) z;
select pg_temp.r('C02 nada de eso dejó algo escrito', not exists (select 1 from public.propina_correcciones where tip_session_id = pg_temp.k('c1')));

-- ── E · datos que no cierran ──
select pg_temp.arma('e1', 'cerrado'); select pg_temp.marca('e1');
select pg_temp.r('E01 el total del pozo no es la suma de sus partes: no', pg_temp.err(pg_temp.corr('e1', 'x', 35000, 'efectivo_hoy', p_total => 99000)) = '22023');
create function pg_temp.cruda(p text, p_per text, p_quitar text default 'null', p_poz text default null) returns text language sql as $f$
  select pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.propina_turno_corregir(gen_random_uuid(), %L, %L, %L::jsonb, %s, %L::jsonb, %L, %L)', pg_temp.k(p), pg_temp.previa('MA', p)->>'huella', p_per, p_quitar,
    coalesce(p_poz, '{"pool_efectivo_crc": 20000, "pool_efectivo_usd": 0, "pool_barra_crc": 0, "pool_barra_electronico_crc": 10000, "pool_total_crc": 65000}'), 'motivo', 'efectivo_hoy'))) $f$;
create function pg_temp.pj(p text, p_h text, p_crc text, p_pago text) returns text language sql as $f$
  select format('{"employee_id": "%s", "hours_worked": %s, "tip_amount_crc": %s, "tip_amount_usd": 0, "points": 1, "payout_crc": %s}', pg_temp.k(p), p_h, p_crc, p_pago) $f$;
select pg_temp.r('E02 falta una persona que estaba, repetida, sin horas, en negativo, NaN o que no suma: no', bool_and(ok), string_agg(ok::text, ',')) from (
  select pg_temp.cruda('e1', '[' || q || ']') = '22023' as ok from unnest(array[pg_temp.pj('A', '8', '35000', '65000'),
    pg_temp.pj('A', '8', '35000', '45000') || ',' || pg_temp.pj('A', '8', '35000', '20000'), pg_temp.pj('A', '0', '35000', '45000') || ',' || pg_temp.pj('B', '8', '0', '20000'),
    pg_temp.pj('A', '8', '-1', '45000') || ',' || pg_temp.pj('B', '8', '0', '20000'), pg_temp.pj('A', '8', '"NaN"', '45000') || ',' || pg_temp.pj('B', '8', '0', '20000'),
    pg_temp.pj('A', '8', '35000', 'null') || ',' || pg_temp.pj('B', '8', '0', '20000'), pg_temp.pj('A', '8', '35000', '35000') || ',' || pg_temp.pj('B', '8', '0', '20000'), '']) q) z;
select pg_temp.r('E03 un pozo negativo o vacío: no', pg_temp.cruda('e1', '[' || pg_temp.pj('A', '8', '35000', '45000') || ',' || pg_temp.pj('B', '8', '0', '20000') || ']', 'null', '{"pool_efectivo_crc": -1}') = '22023');
select pg_temp.r('E04 nada quedó escrito en e1', pg_temp.elec('e1') = 40000 and pg_temp.mueve('e1') = 0 and not exists (select 1 from public.propina_correcciones where tip_session_id = pg_temp.k('e1')));
select pg_temp.r('E05 sacar a una persona a propósito y sumar otra sí', pg_temp.cruda('e1', '[' || pg_temp.pj('C', '8', '35000', '45000') || ',' || pg_temp.pj('B', '8', '0', '20000') || ']', format('array[%L]::uuid[]', pg_temp.k('A'))) = 'ACEPTÓ');
select pg_temp.r('E05b quedan dos, sin la que se sacó, y el rastro la recuerda', (select count(*) from public.tip_entries where session_id = pg_temp.k('e1')) = 2 and not exists (select 1 from public.tip_entries where session_id = pg_temp.k('e1') and employee_id = pg_temp.k('A'))
  and (select antes->'entradas' @> jsonb_build_array(jsonb_build_object('employee_id', pg_temp.k('A'))) from public.propina_correcciones where tip_session_id = pg_temp.k('e1')));
select pg_temp.arma('e2', 'cerrado');
insert into public.cash_movements (created_by, session_id, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id)
  select created_by, session_id, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id from public.cash_movements where id = pg_temp.k('e2/p');
select pg_temp.r('E06 el turno tiene dos pagos en Caja: con diferencia no se adivina; sin diferencia se corrige', pg_temp.err(pg_temp.corr('e2', 'x', 35000, 'efectivo_hoy')) = 'PC005' and pg_temp.corr('e2', 'a', 30000) @> '{"diferencia": 0}');
select pg_temp.arma('e3', 'cerrado');
insert into public.tip_sessions (session_date, shift_type, status, opened_by, location_id) values (pg_temp.dia('e3'), 'PM', 'closed', pg_temp.k('OW'), 'p318z');
select pg_temp.r('E07 el turno está repetido en Propinas: con diferencia no se adivina', pg_temp.err(pg_temp.corr('e3', 'x', 35000, 'efectivo_hoy')) = 'PC005');
select pg_temp.arma('e4', 'nada'); update public.tip_sessions set status = 'open' where id = pg_temp.k('e4');
select pg_temp.r('E08 un turno abierto no se corrige por acá', pg_temp.err(pg_temp.corr('e4', 'x', 35000)) = '22023');
select pg_temp.arma('e5', 'cerrado'); update public.cash_cierres_dia set location_id = 'p318y' where session_date = pg_temp.dia('e5');
select pg_temp.r('E09 el cierre completo de OTRO local no cierra este día', pg_temp.previa('MA', 'e5')->>'caso' = 'dia_abierto');
select pg_temp.arma('e6', 'cerrado'); update public.cash_cierres_dia set tipo = 'parcial_mediodia' where session_date = pg_temp.dia('e6');
select pg_temp.r('E10 con solo el mediodía sellado, el día sigue abierto', pg_temp.previa('MA', 'e6')->>'caso' = 'dia_abierto');

-- ── P · permisos ──
select pg_temp.arma('p1', 'cerrado'); select pg_temp.marca('p1');
select pg_temp.r('P01 cajero, contador, salonero, dueño inactivo, encargado de otro local y anon: ni leen la previa ni corrigen', bool_and(ok), string_agg(ok::text, ',')) from (
  select pg_temp.err(pg_temp.corr('p1', 'x' || q, 35000, 'efectivo_hoy', p_quien => q)) = '42501' and pg_temp.err(pg_temp.previa(q, 'p1')) = '42501' as ok from unnest(array['CA', 'CO', 'SA', 'IN', 'MB']) q
  union all select pg_temp.err(pg_temp.corr('p1', 'xan', 35000, 'efectivo_hoy', p_quien => 'anon')) = '42501' and pg_temp.err(pg_temp.como(null, format('public.propina_correccion_previa(%L)', pg_temp.k('p1')))) = '42501') z;
select pg_temp.r('P02 dueño y encargado del local sí', pg_temp.corr('p1', 'a', 35000, 'efectivo_hoy', p_quien => 'OW') @> '{"estado": "listo"}' and pg_temp.corr('p1', 'b', 36000, 'efectivo_hoy', p_quien => 'MA') @> '{"diferencia": 1000}');
create function pg_temp.ven(p_quien text) returns int language sql set work_mem = '4MB' as $f$ select (pg_temp.como(pg_temp.k(p_quien), '(select count(*) from public.propina_correcciones where location_id = ''p318z'')')->>0)::int $f$;
select pg_temp.r('P03 el rastro lo leen dueño, encargado del local y contador; los demás, nada', pg_temp.ven('OW') > 5 and pg_temp.ven('MA') = pg_temp.ven('OW') and pg_temp.ven('CO') = pg_temp.ven('OW')
  and pg_temp.ven('CA') = 0 and pg_temp.ven('SA') = 0 and pg_temp.ven('MB') = 0 and pg_temp.ven('IN') = 0);
select pg_temp.r('P04 nadie escribe el rastro por la API, ni corre las funciones internas', (select bool_and(not has_table_privilege(r, t, a)) from unnest(array['anon', 'authenticated']) r,
    unnest(array['public.propina_correcciones', 'public.propina_correcciones_vistas']) t, unnest(array['insert', 'update', 'delete', 'truncate']) a)
  and not has_table_privilege('anon', 'public.propina_correcciones', 'select') and not has_table_privilege('authenticated', 'public.propina_correcciones_vistas', 'select')
  and (select bool_and(not has_function_privilege(r, p.oid, 'execute')) and count(*) = 10 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.pronamespace = 'public'::regnamespace and p.proname like '\_propina\_%'));
select pg_temp.r('P05 ni la base lo edita ni lo borra', pg_temp.rompe('update public.propina_correcciones set motivo = ''x''') = '42501' and pg_temp.rompe('delete from public.propina_correcciones') = '42501'
  and pg_temp.rompe('truncate public.propina_correcciones cascade') = '42501');
select pg_temp.r('P06 search_path fijo en todas las funciones nuevas', (select bool_and(coalesce(array_to_string(proconfig, ',') like '%search_path=public, pg_temp%', false)) from pg_proc
  where pronamespace = 'public'::regnamespace and proname ~ 'propina_(correccion|turno_corregir|ajustes)'));

-- ── H · a qué día va la plata ──
select pg_temp.arma('h1', 'cerrado'); select pg_temp.arma('h2', 'cerrado'); select pg_temp.arma('h3', 'cerrado');
insert into public.cash_sessions (id, opened_by, session_date, shift_type, status, location_id) values (pg_temp.k('ayer'), pg_temp.k('CA'), pg_temp.hoy() - 1, 'Noche', 'closed', 'p318z');
select pg_temp.marca('h1');
select pg_temp.r('H01 ayer quedó sin cierre: efectivo no (ese conteo no cuadraría); transferencia y «ya pagado» sí', pg_temp.err(pg_temp.corr('h1', 'x', 35000, 'efectivo_hoy')) = 'PC006' and pg_temp.elec('h1') = 40000
  and pg_temp.err(pg_temp.corr('h1', 'y', 25000, 'devuelto_efectivo')) = 'PC006' and pg_temp.corr('h1', 'a', 35000, 'transferencia') @> '{"estado": "listo"}' and pg_temp.mueve('h1') = 0
  and pg_temp.previa('MA', 'h1')#>>'{caja,sin_cerrar}' = (pg_temp.hoy() - 1)::text);
update public.cash_sessions set status = 'open' where id = pg_temp.k('ayer');
select pg_temp.r('H02 pasada la medianoche, con la caja de ayer todavía abierta: va a ESA caja (su día y su cuadre)', pg_temp.corr('h2', 'a', 35000, 'efectivo_hoy') @> '{"estado": "listo"}'
  and (pg_temp.aj('h2', 'a')).session_id = pg_temp.k('ayer') and (pg_temp.aj('h2', 'a')).shift = 'Noche');
select pg_temp.r('H03 una devolución entra a esa caja como ingreso y no como pago a proveedor', pg_temp.corr('h3', 'a', 25000, 'devuelto_efectivo') @> '{"estado": "listo"}'
  and (pg_temp.aj('h3', 'a')).session_id = pg_temp.k('ayer') and (pg_temp.aj('h3', 'a')).caja_origen <> 'Caja Proveedores');
delete from public.cash_sessions where id = pg_temp.k('ayer');
select pg_temp.r('H04 si borran ese ajuste de Caja, la diferencia vuelve a deberse', pg_temp.vig('h2') = 40000 and pg_temp.vig('h3') = 40000);

-- ── M · un turno con de todo (H8): mediodía, dólares, rol cubierto y barra en efectivo ──
-- TC 500 · efectivo 10.000 + US$10 (5.000) · barra efectivo 6.000 · barra electrónica 4.000 · A ₡20.000 + US$20 (10.000) · B (barman) cubre salonero con ₡3.000
--   electrónico = 20.000 + 10.000 + 3.000 + 4.000 = 37.000 · pozo = 15.000 + 10.000 + 33.000 = 58.000
select pg_temp.arma('m1', 'cerrado');
update public.tip_sessions set shift_type = 'AM' where id = pg_temp.k('m1');
update public.cash_movements set description = 'Propinas turno ' || pg_temp.dia('m1') || ' Mediodía' where id = pg_temp.k('m1/p');
create function pg_temp.mixto(p text, p_id text, p_cubre text) returns jsonb language sql set work_mem = '4MB' as $f$
  select pg_temp.como(pg_temp.k('MA'), format('public.propina_turno_corregir(%L, %L, %L, %L::jsonb, null, %L::jsonb, %L, %L)', pg_temp.k(p || p_id), pg_temp.k(p), pg_temp.previa('MA', p)->>'huella',
    jsonb_build_array(jsonb_build_object('employee_id', pg_temp.k('A'), 'hours_worked', 6.5, 'tip_amount_crc', 20000, 'tip_amount_usd', 20, 'covered_role', null, 'points', 65, 'payout_crc', 38000),
                      jsonb_build_object('employee_id', pg_temp.k('B'), 'hours_worked', 8, 'tip_amount_crc', 3000, 'tip_amount_usd', 0, 'covered_role', p_cubre, 'points', 20, 'payout_crc', 20000)),
    '{"pool_efectivo_crc": 10000, "pool_efectivo_usd": 10, "pool_barra_crc": 6000, "pool_barra_electronico_crc": 4000, "pool_total_crc": 58000}', 'motivo mixto', 'no_se_recupera')) $f$;
select pg_temp.r('M01 sin la cobertura, la propina del barman no entra al pozo y el total no cierra', pg_temp.err(pg_temp.mixto('m1', 'x', null)) = '22023');
select pg_temp.r('M02 mediodía, dólares, cobertura y barra en efectivo: electrónico 37.000, diferencia −3.000', x @> '{"caso": "dia_cerrado", "diferencia": -3000}' and pg_temp.elec('m1') = 37000, x::text) from (select pg_temp.mixto('m1', 'a', 'salonero') x) q;
select pg_temp.r('M03 quedó guardado cada campo', (select (hours_worked, tip_amount_crc, tip_amount_usd, covered_role, points, payout_crc) = (6.5, 20000, 20, null::varchar, 65, 38000) is not false and covered_role is null from public.tip_entries where session_id = pg_temp.k('m1') and employee_id = pg_temp.k('A'))
  and (select covered_role = 'salonero' and tip_amount_crc = 3000 and payout_crc = 20000 from public.tip_entries where session_id = pg_temp.k('m1') and employee_id = pg_temp.k('B'))
  and (select pool_efectivo_crc = 10000 and pool_efectivo_usd = 10 and pool_barra_crc = 6000 and pool_barra_electronico_crc = 4000 and pool_total_crc = 58000 from public.tip_sessions where id = pg_temp.k('m1')));
select pg_temp.r('M04 el rastro guarda el antes y el después, no dos veces lo mismo', (select electronico_antes = 40000 and electronico_despues = 37000 and motivo = 'motivo mixto' and hecho_rol = 'manager' and hecho_por = pg_temp.k('MA') and turno = 'AM' and dia_caja = pg_temp.dia('m1')
  and antes#>>'{turno,pool_total_crc}' = '60000' and despues#>>'{turno,pool_total_crc}' = '58000' and (antes#>>'{pago,monto}')::numeric = 40000
  and exists (select 1 from jsonb_array_elements(antes->'entradas') e where e->>'employee_id' = pg_temp.k('A')::text and (e->>'tip_amount_crc')::numeric = 30000)
  and exists (select 1 from jsonb_array_elements(despues->'entradas') e where e->>'employee_id' = pg_temp.k('A')::text and (e->>'tip_amount_usd')::numeric = 20)
  and exists (select 1 from jsonb_array_elements(despues->'entradas') e where e->>'employee_id' = pg_temp.k('B')::text and e->>'covered_role' = 'salonero')
  from public.propina_correcciones where id = pg_temp.k('m1a')));
select pg_temp.arma('m2', 'cerrado'); update public.tip_sessions set shift_type = 'AM' where id = pg_temp.k('m2');
select pg_temp.r('M05 el pago de la noche no es el del mediodía', pg_temp.previa('MA', 'm2')->>'caso' = 'sin_pago');
select pg_temp.corr('m2', 'a', 30000, null, null);
select pg_temp.arma('m3', 'cerrado'); update public.tip_sessions set shift_type = 'AM' where id = pg_temp.k('m3');
update public.cash_movements set description = 'Propinas turno ' || pg_temp.dia('m3') || ' Mediodía' where id = pg_temp.k('m3/p');
select pg_temp.r('M06 el ajuste de un mediodía dice «Mediodía»', pg_temp.corr('m3', 'a', 35000, 'transferencia') @> '{"diferencia": 5000}' and (pg_temp.aj('m3', 'a')).description = 'Ajuste de propina del ' || pg_temp.dia('m3') || ' Mediodía (se paga la diferencia)');
select pg_temp.arma('m4', 'cerrado'); update public.cash_movements set location_id = 'p318y' where id = pg_temp.k('m4/p');
select pg_temp.r('M07 un pago igual pero de OTRO local no es el de este turno', pg_temp.previa('MA', 'm4')->>'caso' = 'sin_pago' and pg_temp.previa('MA', 'm4')->>'pagos' = '0');
select pg_temp.arma('m5', 'nada');
insert into public.cash_movements (id, created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id, created_at)
  values (pg_temp.k('m5/p'), pg_temp.k('CA'), 'egreso_personal', 40000, 'Propinas turno ' || pg_temp.dia('m5') || ' Noche', 'Propinas por turno', 'Efectivo', 'Registradora', 'aprobado', 'p318z', (pg_temp.dia('m5') + 1 + time '05:30') at time zone 'UTC');
insert into public.cash_cierres_dia (session_date, tipo, manager, location_id) values (pg_temp.dia('m5'), 'completo', 'Ficticio', 'p318z');
select pg_temp.r('M08 pago sin turno creado a las 23:30 CR (05:30 UTC del otro día): cuenta en SU día, que está cerrado', pg_temp.previa('MA', 'm5') @> jsonb_build_object('caso', 'dia_cerrado') and pg_temp.previa('MA', 'm5')#>>'{pago,dia}' = pg_temp.dia('m5')::text);

-- ── V · aviso al dueño ──
create function pg_temp.porver(p_quien text) returns jsonb language sql set work_mem = '4MB' as $f$ select pg_temp.como(pg_temp.k(p_quien), 'public.propina_correcciones_por_ver()') $f$;
create function pg_temp.avisa(p_quien text, p text) returns boolean language sql as $f$ select pg_temp.porver(p_quien) @> jsonb_build_array(jsonb_build_object('id', pg_temp.k(p))) $f$;
select pg_temp.r('V01 el dueño ve las de día cerrado de otros; no las suyas ni las de día abierto', pg_temp.avisa('OW', 's1a') and pg_temp.avisa('OW', 'p1b') and not pg_temp.avisa('OW', 'p1a') and pg_temp.avisa('O2', 'p1a')
  and not pg_temp.avisa('OW', 't4a') and not pg_temp.avisa('OW', 't1a'));
select pg_temp.r('V02 «Visto» la saca solo para ese dueño, y repetirlo no falla', pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.propina_correccion_vista(%L)', pg_temp.k('s1a')))) = 'ACEPTÓ'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.propina_correccion_vista(%L)', pg_temp.k('s1a')))) = 'ACEPTÓ' and not pg_temp.avisa('OW', 's1a') and pg_temp.avisa('O2', 's1a'));
select pg_temp.r('V03 encargado, cajero, contador y anon no', (select bool_and(pg_temp.err(pg_temp.porver(q)) = '42501' and pg_temp.err(pg_temp.como(pg_temp.k(q), format('public.propina_correccion_vista(%L)', pg_temp.k('s2a')))) = '42501')
  from unnest(array['MA', 'CA', 'CO', 'SA', 'IN']) q) and pg_temp.err(pg_temp.como(null, 'public.propina_correcciones_por_ver()')) = '42501');

-- otro local: el dueño ve los dos; el encargado del otro lee solo el suyo
insert into public.propina_correcciones (id, tip_session_id, location_id, turno_fecha, turno, caso, electronico_antes, electronico_despues, motivo, antes, despues, pedido, hecho_por, hecho_rol)
  values (pg_temp.k('otroy'), pg_temp.k('otroyt'), 'p318y', date '1999-12-01', 'PM', 'dia_cerrado', 1, 1, 'otro local', '{}', '{}', 'x', pg_temp.k('MB'), 'manager');
select pg_temp.r('V04 el aviso dice de qué local es cada una', (select count(distinct a->>'local') = 2 from jsonb_array_elements(pg_temp.porver('OW')) a where a->>'local' in ('p318y', 'p318z'))
  and pg_temp.porver('OW') @> jsonb_build_array(jsonb_build_object('id', pg_temp.k('otroy'), 'local', 'p318y')) and pg_temp.ven('MB') = 0);
select pg_temp.r('V05 el encargado del otro local lee la suya y no las de este', (pg_temp.como(pg_temp.k('MB'), '(select jsonb_agg(distinct location_id) from public.propina_correcciones)')) = '["p318y"]');

-- ── N · casos que faltaban ──
select pg_temp.arma('n1', 'cerrado');
create function pg_temp.de_otro(p text) returns text language plpgsql as $f$ declare h text := pg_temp.previa('OW', p)->>'huella'; begin
  perform pg_temp.corr(p, 'a', 35000, 'efectivo_hoy', p_huella => h);
  return pg_temp.err(pg_temp.corr(p, 'a', 35000, 'efectivo_hoy', p_huella => h, p_quien => 'OW')); end $f$;
select pg_temp.r('N01 el mismo pedido desde otra persona no se toma como repetido', pg_temp.de_otro('n1') = 'PC007');
select pg_temp.arma('n2', 'cerrado');
create function pg_temp.en_las_dos(p text) returns text language sql as $f$ select pg_temp.cruda(p, '[' || pg_temp.pj('A', '8', '35000', '45000') || ',' || pg_temp.pj('B', '8', '0', '20000') || ']', format('array[%L]::uuid[]', pg_temp.k('A'))) $f$;
select pg_temp.r('N02 una persona en la lista y a la vez en «quitar»: no', pg_temp.en_las_dos('n2') = '22023' and pg_temp.elec('n2') = 40000);
insert into public.cash_sessions (id, opened_by, session_date, status, location_id) values (pg_temp.k('nab'), pg_temp.k('CA'), pg_temp.dia('n2'), 'open', 'p318z');
create function pg_temp.caja() returns jsonb language sql set work_mem = '4MB' as $f$ select public._propina_correccion_caja('p318z') $f$;
select pg_temp.r('N03 una caja abierta de un día ya cerrado no recibe la plata: va a hoy', pg_temp.caja()->>'session_id' is null and pg_temp.caja()->>'dia' = pg_temp.hoy()::text);
-- el reloj a las 23:30 CR del 30-dic-1999 (05:30 UTC del 31)
create function pg_temp.caja_de_noche() returns text language plpgsql as $f$ declare d text := pg_get_functiondef('public._propina_correccion_caja(text)'::regprocedure); v text; begin
  if position('now()' in d) = 0 then return 'sin now()'; end if;
  execute replace(d, 'now()', 'timestamptz ''1999-12-31 05:30+00'''); v := pg_temp.caja()->>'dia'; raise exception 'noche:%', v;
exception when others then return split_part(sqlerrm, 'noche:', 2); end $f$;
select pg_temp.r('N04 a las 23:30 de Costa Rica, «hoy» es hoy y no mañana', pg_temp.caja_de_noche() = '1999-12-30', pg_temp.caja_de_noche());
-- un dueño que dejara de ver un local: ni le avisa ni lo puede marcar
create function pg_temp.sin_local_y(p_que text) returns text language plpgsql as $f$ declare v text; begin
  create or replace function public.puede_ver_local(p_local text) returns boolean language sql stable security definer set search_path to 'public', 'pg_temp' as $x$ select p_local <> 'p318y' $x$;
  v := case p_que when 'aviso' then (pg_temp.porver('OW') @> jsonb_build_array(jsonb_build_object('id', pg_temp.k('otroy'))))::text
       else pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.propina_correccion_vista(%L)', pg_temp.k('otroy')))) end;
  raise exception 'tapado:%', v;
exception when others then return split_part(sqlerrm, 'tapado:', 2); end $f$;
select pg_temp.r('N05 el aviso y «Visto» respetan el local', pg_temp.avisa('OW', 'otroy') and pg_temp.sin_local_y('aviso') = 'false' and pg_temp.sin_local_y('visto') = '42501');
create function pg_temp.desde(p_dia date, p text) returns boolean language sql set work_mem = '4MB' as $f$ select pg_temp.como(pg_temp.k('CA'), format('public.propina_ajustes_desde(%L)', p_dia)) ? pg_temp.k(p)::text $f$;
select pg_temp.r('N06 lo ajustado del mismo día del corte entra; el de un día antes no', pg_temp.desde(pg_temp.dia('g1'), 'g1') and not pg_temp.desde(pg_temp.dia('g1') + 1, 'g1'));

-- (la caja abierta de N03 queda: es de un día cerrado y no se usa)
-- ── X · mutaciones: cada una deshace un arreglo y su caso tiene que caer ──
create temp table _m318 (mut text, cae boolean, det text) on commit drop;
create function pg_temp.mutar(p_mut text, p_fn text, p_de text, p_a text, p_caso text) returns void language plpgsql as $f$
declare d text; v boolean; begin
  d := pg_get_functiondef(p_fn::regprocedure);
  if (length(d) - length(replace(d, p_de, ''))) / length(p_de) <> 1 then insert into _m318 values (p_mut, false, 'ancla repetida o ausente'); return; end if;
  begin
    execute replace(d, p_de, p_a); execute 'select ' || p_caso into v;
    raise exception 'mut318:%', coalesce(v, false);
  exception when others then
    insert into _m318 values (p_mut, sqlerrm = 'mut318:f' or sqlerrm = 'mut318:false', sqlerrm);
  end;
end $f$;
create function pg_temp.fc() returns text language sql as $$ select 'public.propina_turno_corregir(uuid,uuid,text,jsonb,uuid[],jsonb,text,text,boolean)' $$;
create function pg_temp.fa() returns text language sql as $$ select 'public._propina_ajustes(uuid)' $$;
create function pg_temp.fe() returns text language sql as $$ select 'public._propina_correccion_estado(uuid)' $$;
do $x$ declare i int; begin for i in 1..55 loop perform pg_temp.arma('x' || i, case when i = 13 then 'abierto' else 'cerrado' end); end loop; end $x$;
create function pg_temp.mixto_arma(p text) returns boolean language plpgsql as $f$ begin
  update public.tip_sessions set shift_type = 'AM' where id = pg_temp.k(p);
  update public.cash_movements set description = 'Propinas turno ' || pg_temp.dia(p) || ' Mediodía' where id = pg_temp.k(p || '/p');
  return pg_temp.mixto(p, 'a', 'salonero') @> '{"estado": "listo"}'; end $f$;
-- dos ajustes (5.000 y 7.000) que alguien edita a mano a 4.000 y 8.000: la suma es la misma, pero no es lo que se vio
create function pg_temp.compensados(p text) returns boolean language plpgsql as $f$ declare h text; begin
  perform pg_temp.corr(p, 'a', 35000, 'efectivo_hoy'); perform pg_temp.corr(p, 'b', 42000, 'efectivo_hoy');
  h := pg_temp.previa('MA', p)->>'huella';
  update public.cash_movements set amount_crc = 4000 where client_op_id = pg_temp.k(p || 'a'); update public.cash_movements set amount_crc = 8000 where client_op_id = pg_temp.k(p || 'b');
  return pg_temp.previa('MA', p)->>'huella' <> h; end $f$;
create function pg_temp.ida(p text) returns boolean language sql as $f$ select pg_temp.corr(p, 'a', 35000, 'efectivo_hoy') @> '{"diferencia": 5000}' and pg_temp.corr(p, 'b', 42000, 'efectivo_hoy') @> '{"diferencia": 7000}' $f$;
select pg_temp.mutar('X01 mide contra el pago original (cobraría dos veces)', pg_temp.fe(), 'p.amount_crc + v_aj.suma end', 'p.amount_crc end', $$pg_temp.ida('x1')$$);
select pg_temp.mutar('X02 no compara lo que se vio', pg_temp.fc(), $$md5(v_antes::text) <> p_huella$$, 'false', $$pg_temp.pisado('x2', format('update public.cash_movements set amount_crc = 41000 where id = %L', pg_temp.k('x2/p'))) = 'PC001'$$);
select pg_temp.mutar('X03 sin el freno del pedido repetido', pg_temp.fc(), 'if found then', 'if false then', $$pg_temp.dos('x3')->'b' @> '{"repetido": true}'$$);
select pg_temp.mutar('X04 no pide el motivo', pg_temp.fc(), 'if v_motivo is null then', 'if false then', $$pg_temp.err(pg_temp.corr('x4', 'a', 30000, null, ' ')) = 'PC004'$$);
select pg_temp.mutar('X05 no pide elegir', pg_temp.fc(), $$in ('efectivo_hoy', 'transferencia', 'ya_pagado')) is not true$$, $$in ('efectivo_hoy', 'transferencia', 'ya_pagado')) is false$$, $$pg_temp.err(pg_temp.corr('x5', 'a', 35000)) = 'PC002'$$);
select pg_temp.mutar('X06 no pide confirmar el monto', pg_temp.fc(), 'v_dif > v_vig and', 'false and', $$pg_temp.err(pg_temp.corr('x6', 'a', 330000, 'efectivo_hoy')) = 'PC003'$$);
select pg_temp.mutar('X07 el ajuste como «Propinas por turno»', pg_temp.fc(), $$'Ajuste de propinas'$$, $$'Propinas por turno'$$, $$pg_temp.corr('x7', 'a', 35000, 'efectivo_hoy') is not null and pg_temp.pagadas(pg_temp.hoy()) = 0$$);
select pg_temp.mutar('X08 la transferencia sale de la caja', pg_temp.fc(), $$then 'Banco' else$$, $$then 'Registradora' else$$, $$pg_temp.corr('x8', 'a', 35000, 'transferencia') is not null and (pg_temp.aj('x8', 'a')).caja_origen = 'Banco'$$);
select pg_temp.mutar('X09 la devolución sale en vez de entrar', pg_temp.fc(), $$'egreso_personal' else 'ingreso'$$, $$'egreso_personal' else 'egreso_personal'$$, $$pg_temp.corr('x9', 'a', 25000, 'devuelto_efectivo') is not null and (pg_temp.aj('x9', 'a')).movement_type = 'ingreso'$$);
select pg_temp.mutar('X10 el cierre de otro local cuenta', pg_temp.fe(), 'c.location_id = p.location_id and', '', $$pg_temp.previa('MA', 'e5')->>'caso' = 'dia_abierto'$$);
select pg_temp.mutar('X11 el mediodía sellado cuenta como día cerrado', pg_temp.fe(), $$and c.tipo = 'completo'$$, '', $$pg_temp.previa('MA', 'e6')->>'caso' = 'dia_abierto'$$);
select pg_temp.mutar('X12 un ajuste rechazado sigue contando', pg_temp.fa(), $$when m.id is null or m.status = 'rechazado' then 0$$, 'when m.id is null then 0',
  $$pg_temp.corr('x12', 'a', 35000, 'transferencia') is not null and pg_temp.rompe(format('update public.cash_movements set status = ''rechazado'' where client_op_id = %L', pg_temp.k('x12a'))) = 'ACEPTÓ' and pg_temp.vig('x12') = 40000$$);
select pg_temp.mutar('X13 el día abierto pisa lo ya ajustado', pg_temp.fc(), $$v_elec - (v_antes->>'ajustes')::numeric$$, 'v_elec',
  $$pg_temp.corr('x14', 'a', 35000, 'efectivo_hoy') is not null and pg_temp.rompe(format('delete from public.cash_cierres_dia where session_date = %L', pg_temp.dia('x14'))) = 'ACEPTÓ' and pg_temp.corr('x14', 'b', 37000, null) is not null and pg_temp.pago('x14') = 42000$$);
select pg_temp.mutar('X14 dos pagos: adivina', pg_temp.fc(), $$(v_antes->>'pagos')::int > 1 or$$, '', $$pg_temp.err(pg_temp.corr('e2', 'm', 35000, 'efectivo_hoy')) = 'PC005'$$);
select pg_temp.mutar('X15 el cajero corrige', 'public._propina_correccion_permiso(uuid)', $$('owner', 'manager')$$, $$('owner', 'manager', 'cajero')$$, $$pg_temp.err(pg_temp.corr('x15', 'a', 35000, 'efectivo_hoy', p_quien => 'CA')) = '42501'$$);
select pg_temp.mutar('X16 un encargado corrige otro local', 'public._propina_correccion_permiso(uuid)', 'or not public.puede_ver_local(v_local)', '', $$pg_temp.err(pg_temp.corr('x16', 'a', 35000, 'efectivo_hoy', p_quien => 'MB')) = '42501'$$);
select pg_temp.mutar('X17 se pierde una persona', pg_temp.fc(), 'and not (e.employee_id = any (coalesce(p_quitar, ''{}'')))', 'and false', $$pg_temp.cruda('x17', '[' || pg_temp.pj('A', '8', '35000', '65000') || ']') = '22023'$$);
select pg_temp.mutar('X18 un reparto que no suma', pg_temp.fc(), 'abs(v_total - v_pagado) > v_n + 1', 'false', $$pg_temp.cruda('x18', '[' || pg_temp.pj('A', '8', '35000', '1') || ',' || pg_temp.pj('B', '8', '0', '1') || ']') = '22023'$$);
insert into public.cash_sessions (id, opened_by, session_date, status, location_id) values (pg_temp.k('ayer2'), pg_temp.k('CA'), pg_temp.hoy() - 1, 'closed', 'p318z');
select pg_temp.mutar('X19 efectivo con un día anterior sin cerrar', pg_temp.fc(), $$v_caja->>'sin_cerrar' is not null$$, 'false', $$pg_temp.err(pg_temp.corr('x19', 'a', 35000, 'efectivo_hoy')) = 'PC006'$$);
update public.cash_sessions set status = 'open' where id = pg_temp.k('ayer2');
select pg_temp.mutar('X20 no va a la caja abierta', pg_temp.fc(), $$(v_caja->>'session_id')::uuid$$, 'null', $$pg_temp.corr('x20', 'a', 35000, 'efectivo_hoy') is not null and (pg_temp.aj('x20', 'a')).session_id = pg_temp.k('ayer2')$$);
delete from public.cash_sessions where id = pg_temp.k('ayer2');
select pg_temp.mutar('X21 deja corregir con un ajuste pendiente (H1)', pg_temp.fc(), $$(v_antes->>'ajustes_pendientes')::int > 0$$, 'false', $$pg_temp.corr('x21', 'a', 35000, 'transferencia') is not null and pg_temp.err(pg_temp.corr('x21', 'b', 30000, 'no_se_recupera')) = 'PC008'$$);
select pg_temp.mutar('X22 el freno del pendiente también corta lo que no mueve plata', pg_temp.fc(), 'and (v_elec <> v_elec_a or v_dif <> 0) then', 'then', $$pg_temp.corr('x22', 'a', 35000, 'transferencia') is not null and pg_temp.corr('x22', 'b', 35000) @> '{"diferencia": 0}'$$);
select pg_temp.mutar('X23 el freno mira solo el día cerrado', pg_temp.fc(), $$and (v_elec <> v_elec_a or v_dif <> 0) then$$, $$and v_caso = 'dia_cerrado' and (v_elec <> v_elec_a or v_dif <> 0) then$$,
  $$pg_temp.corr('x23', 'a', 35000, 'transferencia') is not null and pg_temp.hace(format('delete from public.cash_cierres_dia where session_date = %L', pg_temp.dia('x23'))) and pg_temp.err(pg_temp.corr('x23', 'b', 37000, null)) = 'PC008'$$);
select pg_temp.mutar('X24 los ajustes no entran en lo que se compara', pg_temp.fe(), $$'ajustes_pendientes', v_aj.pendientes,
    'monto_pendiente', v_aj.suma_pendiente,
    'ajustes_detalle', v_aj.detalle,$$, $$'ajustes_pendientes', v_aj.pendientes,$$, $$pg_temp.compensados('x24')$$);
select pg_temp.mutar('X25 lo ajustado se cuenta por turno ajeno (H3)', pg_temp.fa(), 'c.tip_session_id = p_session', 'c.pago_id = (select id from public.cash_movements where id = c.pago_id)',
  $$pg_temp.corr('x25', 'a', 35000, 'efectivo_hoy') is not null and pg_temp.hace(format('delete from public.cash_movements where id = %L', pg_temp.k('x25/p'))) and pg_temp.resta('CA', 'x25') = 5000$$);
select pg_temp.mutar('X26 un ajuste vuelto traspaso cuenta como pagado', pg_temp.fa(), $$when m.movement_type like 'egreso%' then m.amount_crc
                      else 0 end$$, 'else m.amount_crc end', $$pg_temp.vig('j4') = 40000$$);
select pg_temp.mutar('X27 no mira los dólares', pg_temp.fe(), 'e.tip_amount_crc + e.tip_amount_usd * t.exchange_rate', 'e.tip_amount_crc', $$pg_temp.elec('m1') = 37000$$);
select pg_temp.mutar('X28 el mediodía busca el pago de la noche', pg_temp.fe(), $$case when t.shift_type in ('AM', 'Mediodía', 'Mañana') then 'Mediodía'$$, $$case when t.shift_type in ('AM', 'Mediodía', 'Mañana') then 'Noche'$$, $$pg_temp.previa('MA', 'm3')->>'caso' = 'dia_cerrado'$$);
select pg_temp.mutar('X29 no guarda el rol cubierto', pg_temp.fc(), 'covered_role = excluded.covered_role,', '', $$pg_temp.mixto_arma('x29') and exists (select 1 from public.tip_entries where session_id = pg_temp.k('x29') and covered_role = 'salonero')$$);
select pg_temp.mutar('X30 el control del total ignora la barra en efectivo', pg_temp.fc(), $$+ (p_pozos->>'pool_barra_crc')::numeric + (p_pozos->>'pool_barra_electronico_crc')::numeric$$, $$+ (p_pozos->>'pool_barra_electronico_crc')::numeric$$, $$pg_temp.mixto_arma('x30')$$);
select pg_temp.mutar('X31 el rastro guarda el antes dos veces', pg_temp.fc(), $$jsonb_build_object('turno', v_despues->'turno', 'entradas', v_despues->'entradas')$$, $$jsonb_build_object('turno', v_antes->'turno', 'entradas', v_antes->'entradas')$$,
  $$pg_temp.mixto_arma('x31') and (select despues#>>'{turno,pool_total_crc}' = '58000' from public.propina_correcciones where id = pg_temp.k('x31a'))$$);
select pg_temp.mutar('X32 el pago de otro local cuenta', pg_temp.fe(), $$select * into p from public.cash_movements m
   where m.subcategory = 'Propinas por turno' and m.description = v_clave and m.location_id = t.location_id$$, $$select * into p from public.cash_movements m
   where m.subcategory = 'Propinas por turno' and m.description = v_clave$$, $$pg_temp.previa('MA', 'm4')->>'caso' = 'sin_pago'$$);
select pg_temp.mutar('X33 el día del pago sale en UTC', pg_temp.fe(), $$(p.created_at at time zone 'America/Costa_Rica')::date$$, $$(p.created_at at time zone 'UTC')::date$$, $$pg_temp.previa('MA', 'm5')#>>'{pago,dia}' = pg_temp.dia('m5')::text$$);
select pg_temp.mutar('X34 lo ajustado de otro local se ve', 'public.propina_ajustes_desde(date)', 'and public.puede_ver_local(c.location_id)', '', $$pg_temp.resta('MB', 'd1') is null and pg_temp.resta('MB', 'j3') is null$$);
select pg_temp.mutar('X35 el pedido repetido no mira quién', pg_temp.fc(), 'or v_ya.hecho_por <> v_uid', '', $$pg_temp.de_otro('x35') = 'PC007'$$);
select pg_temp.mutar('X36 deja a alguien en las dos listas', pg_temp.fc(), $$where employee_id = any (coalesce(p_quitar, '{}'))) then$$, 'where false) then', $$pg_temp.en_las_dos('x36') = '22023'$$);
select pg_temp.mutar('X37 usa una caja abierta de un día cerrado', 'public._propina_correccion_caja(text)', $$and not exists (select 1 from public.cash_cierres_dia c where c.session_date = s.session_date and c.location_id = p_local and c.tipo = 'completo')
     order by$$, 'order by', $$pg_temp.caja()->>'session_id' is null$$);
select pg_temp.mutar('X38 hoy en UTC', 'public._propina_correccion_caja(text)', 'America/Costa_Rica', 'UTC', $$pg_temp.caja_de_noche() = '1999-12-30'$$);
select pg_temp.mutar('X39 avisa de un local que no ve', 'public.propina_correcciones_por_ver()', 'and public.puede_ver_local(c.location_id)', '', $$pg_temp.sin_local_y('aviso') = 'false'$$);
select pg_temp.mutar('X40 marca lo de un local que no ve', 'public.propina_correccion_vista(uuid)', 'and public.puede_ver_local(c.location_id)', '', $$pg_temp.sin_local_y('visto') = '42501'$$);
select pg_temp.mutar('X41 el corte deja afuera su propio día', 'public.propina_ajustes_desde(date)', 'c.turno_fecha >= p_desde', 'c.turno_fecha > p_desde', $$pg_temp.desde(pg_temp.dia('g1'), 'g1')$$);
select pg_temp.mutar('X42 los ajustes mayores frenan solo si cambia el electrónico', pg_temp.fc(), 'and (v_elec <> v_elec_a or v_dif <> 0) and v_elec <', 'and v_elec <> v_elec_a and v_elec <',
  $$pg_temp.sobra('x42', 'dia_abierto') is not null and pg_temp.err(pg_temp.corr('x42', 'c', 10000, null, null)) = 'PC005'$$);
select pg_temp.mutar('X43 ídem, solo mira el día abierto', pg_temp.fc(), $$v_caso <> 'dia_cerrado' and (v_elec <> v_elec_a or v_dif <> 0) and v_elec <$$, $$v_caso = 'dia_abierto' and (v_elec <> v_elec_a or v_dif <> 0) and v_elec <$$,
  $$pg_temp.sobra('x43', 'pendiente') is not null and pg_temp.err(pg_temp.corr('x43', 'c', 10000, null, null)) = 'PC005'$$);
create function pg_temp.anota(p text, p_a numeric, p_elige text) returns boolean language sql as $f$ select pg_temp.corr(p, 'a', p_a, p_elige) @> '{"estado": "listo"}' and pg_temp.reabre(p) = 'ACEPTÓ' $f$;
select pg_temp.mutar('X44 sin el freno de lo anotado', pg_temp.fc(), $$(select coalesce(sum((a->>'monto')::numeric), 0) from jsonb_array_elements(v_antes->'ajustes_detalle') a where a->>'estado' = 'anotado') <> 0$$, 'false', $$pg_temp.anota('x44', 25000, 'no_se_recupera') and pg_temp.err(pg_temp.corr('x44', 'b', 30000, null, null)) = 'PC009'$$);
select pg_temp.mutar('X45 lo anotado frena también las horas', pg_temp.fc(), $$and v_dif <> 0 and (select coalesce$$, $$and (select coalesce$$, $$pg_temp.anota('x45', 35000, 'ya_pagado') and pg_temp.corr('x45', 'b', 35000, null, null) @> '{"diferencia": 0}'$$);
select pg_temp.mutar('X46 lo anotado frena solo con el día abierto', pg_temp.fc(), $$v_caso in ('pendiente', 'dia_abierto') and v_dif <> 0$$, $$v_caso = 'dia_abierto' and v_dif <> 0$$,
  $$pg_temp.anota('x46', 25000, 'no_se_recupera') and pg_temp.hace(format('update public.cash_movements set status = ''pendiente'' where id = %L', pg_temp.k('x46/p'))) and pg_temp.err(pg_temp.corr('x46', 'b', 30000, null, null)) = 'PC009'$$);
select pg_temp.mutar('X47 cualquier ajuste con plata también manda a cerrar', pg_temp.fc(), $$(select coalesce(sum((a->>'monto')::numeric), 0) from jsonb_array_elements(v_antes->'ajustes_detalle') a where a->>'estado' = 'anotado') <> 0$$, $$(v_antes->>'correcciones')::int > 0$$, $$pg_temp.anota('x47', 35000, 'efectivo_hoy') and pg_temp.corr('x47', 'b', 37000, null, null) @> '{"diferencia": 2000}'$$);
select pg_temp.mutar('X48 el borde: frena cuando el pago queda en 0', pg_temp.fc(), $$and v_elec < (v_antes->>'ajustes')::numeric then$$, $$and v_elec <= (v_antes->>'ajustes')::numeric then$$,
  $$pg_temp.sobra('x48', 'dia_abierto') is not null and pg_temp.corr('x48', 'c', 40000, null, null) @> '{"diferencia": -40000}'$$);
create function pg_temp.pide(p text, p_como text default 'borrado') returns numeric language sql as $f$ select case when pg_temp.corr(p, 'a', 25000, 'no_se_recupera') is not null and pg_temp.quita(p, p_como) = 'ACEPTÓ' then pg_temp.por_pagar(p) end $f$;
select pg_temp.mutar('X49 lo que no se recupera sigue contando sin su pago', pg_temp.fa(), $$v.id is not null or sum(c.diferencia) filter (where c.movimiento_id is null) over (partition by c.pago_id) >= 0$$, 'true', $$pg_temp.pide('x49') = 35000$$);
select pg_temp.mutar('X50 ignora «no se recupera» a secas, sin mirar el neto', pg_temp.fa(), $$v.id is not null or sum(c.diferencia) filter (where c.movimiento_id is null) over (partition by c.pago_id) >= 0$$, $$v.id is not null or c.diferencia >= 0$$,
  $$pg_temp.corr('x50', 'a', 25000, 'no_se_recupera') is not null and pg_temp.corr('x50', 'b', 30000, 'ya_pagado') is not null and pg_temp.quita('x50') = 'ACEPTÓ' and pg_temp.por_pagar('x50') = 40000$$);
select pg_temp.mutar('X51 el neto mezcla los pagos', pg_temp.fa(), 'over (partition by c.pago_id)', 'over ()', $$pg_temp.pide('x51') = 35000 and pg_temp.paga('x51') = 35000 and pg_temp.corr('x51', 'b', 30000, 'ya_pagado') is not null and pg_temp.vig('x51') = 40000$$);
select pg_temp.mutar('X52 un pago rechazado cuenta como vivo', pg_temp.fa(), $$ and v.status <> 'rechazado'$$, '', $$pg_temp.pide('x52', 'rechazado') = 35000$$);
select pg_temp.mutar('X53 sin su pago, tampoco descuenta lo «ya pagado»', pg_temp.fa(), $$v.id is not null or sum(c.diferencia) filter (where c.movimiento_id is null) over (partition by c.pago_id) >= 0$$, 'v.id is not null', $$pg_temp.corr('x53', 'a', 35000, 'ya_pagado') is not null and pg_temp.quita('x53') = 'ACEPTÓ' and pg_temp.por_pagar('x53') = 40000$$);
select pg_temp.mutar('X54 lo anotado frena aunque se haya compensado', pg_temp.fc(), $$(select coalesce(sum((a->>'monto')::numeric), 0) from jsonb_array_elements(v_antes->'ajustes_detalle') a where a->>'estado' = 'anotado') <> 0$$, $$v_antes->'ajustes_detalle' @> '[{"estado": "anotado"}]'$$,
  $$pg_temp.corr('x54', 'a', 25000, 'no_se_recupera') is not null and pg_temp.corr('x54', 'b', 30000, 'ya_pagado') is not null and pg_temp.reabre('x54') = 'ACEPTÓ' and pg_temp.corr('x54', 'c', 32000, null, null) @> '{"diferencia": 2000}'$$);
select pg_temp.mutar('X55 el neto suma también los ajustes con movimiento', pg_temp.fa(), ' filter (where c.movimiento_id is null)', '', $$pg_temp.efectivo_y_baja('x55') = 35000$$);
insert into _r318 (caso, ok, detalle) select 'MUT ' || mut || ' → cae', cae, det from _m318;

-- ── vuelta atrás ──
-- @@318R@@
select pg_temp.r('R01 no queda ninguna función de más ni distinta (salvo el candado del rastro)', not exists (
  (select f, h, acl from _antes318 except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> '_propina_correcciones_inmutable' except select f, h, acl from _antes318)));
select pg_temp.r('R02 el rastro con filas queda, sin acceso, y los ajustes siguen en Caja', exists (select 1 from public.propina_correcciones) and not has_table_privilege('authenticated', 'public.propina_correcciones', 'select') and (pg_temp.aj('s1', 'a')).amount_crc = 5000);

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 500) || ']', ''), E'\n') filter (where ok is not true) into v_n, v_m, v_mal from _r318;
  if v_mal is null then raise exception '318-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'318-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
