-- 315_pruebas · Club → Resultados: la gente y la plata de las mismas mesas, con las que llegaron con tarjeta.
-- STAGING o Postgres 16 local, en UNA transacción descartada (termina en error a propósito). Nunca prod.
-- Se arma con scripts/sql/315_pruebas.py [--mutar Mn]. Resultado: «315-OK …» o «315-FALLAN …».
-- Todo ficticio y propio: locales p315*, abril a junio de 2001 (sin datos reales). Montos inventados. Cada caso de B corre dos
-- veces: solo, en su propio local, y junto con todos los demás en p315a (la suma tiene que dar igual).
begin;
create temp table _r (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), left(p_det, 900)) $f$;
create temp table _k (k text primary key, id uuid) on commit drop;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k where k = p_k $f$;

-- ── usuarios y locales ──
insert into _k values ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1));
insert into _k select x, ('00000000-0000-4000-8315-0000000000' || n)::uuid
  from (values ('MA','a1'),('MB','b1'),('CA','c1'),('CO','d1'),('CI','d2'),('SA','e1')) v(x, n);
insert into public.locations (id, name) values ('p315a', 'Local Ficticio A'), ('p315b', 'Local Ficticio B');
insert into public.club_config (location_id, nombre, club_activo, cortesia_costo_pct) values ('p315a', 'Local Ficticio A', true, 50), ('p315b', 'Local Ficticio B', true, 50);
insert into auth.users (id, raw_user_meta_data) select id, jsonb_build_object('full_name', 'Ficticio ' || k) from _k where k <> 'OW';
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = x.k <> 'CI'
  from (values ('MA','manager'),('MB','manager'),('CA','cajero'),('CO','contador'),('CI','contador'),('SA','salonero')) x(k, rol) where p.id = pg_temp.k(x.k);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal)
select pg_temp.k(k), l, true from (values ('MA','p315a'),('MB','p315b'),('CA','p315a'),('SA','p315a')) x(k, l);
insert into public.club_cortesias (location_id, codigo_producto, nombre) values ('p315a', 'C1', 'Cortesia de prueba');

-- ── gente del Club: dos anfitriones, un concierge, uno del equipo y dos socios ──
insert into _k select x, ('00000000-0000-4000-8315-0000000001' || n)::uuid
  from (values ('R1','01'),('R2','02'),('CP','03'),('EQ','04'),('S1','05'),('S2','06'),('RB','07'),('S3','08')) v(x, n);
insert into public.club_miembros (id, location_id, tipo, nombre)
select pg_temp.k(k), l, t, 'Persona Ficticia ' || k from (values ('R1','p315a','referente'),('R2','p315a','referente'),('CP','p315a','concierge_pm'),
  ('EQ','p315a','equipo'),('S1','p315a','socio'),('S2','p315a','socio'),('S3','p315a','socio'),('RB','p315b','referente')) x(k, l, t);

-- ── ayudantes: todo va al local de turno (p315.l) ──
select set_config('p315.l', 'p315a', true);
create function pg_temp.l() returns text language sql stable as $f$ select current_setting('p315.l') $f$;
create function pg_temp.h(p_f text) returns timestamptz language sql immutable as $f$ select ('2001-' || p_f)::timestamp at time zone 'America/Costa_Rica' $f$;   -- hora CR
-- factura con una línea; el monto ya trae el descuento adentro, como lo manda el PoS. La línea de familia 6 (servicio) no suma
create function pg_temp.tk(p_nf text, p_f text, p_lista numeric, p_pct numeric, p_pax int, p_mesa text default null, p_estado text default 'C', p_ped text default null,
                           p_abre text default null, p_regalia numeric default 0) returns void language plpgsql as $f$
declare v uuid := gen_random_uuid(); m numeric := p_lista * (100 - p_pct) / 100;
begin
  insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, fecha_cierra, estado, canal, registrado_por, con_servicio, area_factura, mesa_factura,
                                      numero_pedido, pedido_abierto_en, descuento_crc, servicio_crc, iva_crc, total_crc, regalia_crc, pax_alerta, pax)
  values (v, pg_temp.l(), p_nf, pg_temp.h(p_f), pg_temp.h(p_f), p_estado, 'salon', 'cajero', true, 'S', p_mesa, p_ped, pg_temp.h(p_abre),
          p_lista * p_pct / 100, m * 0.1, m * 0.13, m * 1.23, p_regalia, 'ok', p_pax);
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia)
  values (v, 'P1', 'Plato Ficticio', 1, p_lista, m, 1), (v, 'SV', 'Servicio', 1, 0, 777, 6);
end $f$;
-- lo que guarda la caja: una factura de la lista o un pedido abierto
create function pg_temp.fac(p_nf text, p_mesa text default null, p_hf text default null) returns jsonb language sql stable as $f$
  select jsonb_build_object('modo', 'factura', 'local', pg_temp.l(), 'numero_factura', p_nf, 'area', 'S', 'mesa', p_mesa, 'visita', pg_temp.l() || ':factura:' || p_nf)
         || case when p_hf is null then '{}'::jsonb else jsonb_build_object('hora_factura', pg_temp.h(p_hf)) end $f$;
create function pg_temp.ped(p_ped text, p_abre text, p_mesa text) returns jsonb language sql stable as $f$
  select jsonb_build_object('modo', 'pedido', 'local', pg_temp.l(), 'pedido', p_ped, 'area', 'S', 'mesa', p_mesa, 'abierto_en', pg_temp.h(p_abre),
                            'visita', pg_temp.l() || ':pedido:' || p_ped) $f$;
create function pg_temp.mov(p_tipo text, p_m text, p_pers int, p_f text, p_ref jsonb, p_cup boolean default false, p_cred numeric default null,
                            p_origen text default 'app', p_manual text default null) returns void language plpgsql as $f$
declare v_cup uuid; v uuid := gen_random_uuid();
begin
  if p_cup then
    insert into public.club_cupones (location_id, referente_id, estado, vence_en, usado_en, personas)
    values (pg_temp.l(), pg_temp.k(p_m), 'usado', pg_temp.h(p_f) + interval '9 days', pg_temp.h(p_f), p_pers) returning id into v_cup;
  end if;
  insert into public.club_movimientos (id, location_id, miembro_id, tipo, personas, creditos, personas_por_credito, valor_credito_crc, cupon_id, fecha_visita, registrado_en,
                                       origen, client_op_id, pos_ref, visita_clave, nota)
  values (v, pg_temp.l(), pg_temp.k(p_m), p_tipo, p_pers, p_cred, 6, 1000, v_cup, pg_temp.h(p_f), pg_temp.h(p_f), p_origen, gen_random_uuid(),
          p_ref || jsonb_build_object('hora', pg_temp.h(p_f)), p_ref->>'visita', 'prueba 315');
  if p_manual is not null then
    insert into public.club_cruces_manuales (movimiento_id, location_id, numero_factura) values (v, pg_temp.l(), p_manual);
  end if;
end $f$;
create function pg_temp.soc(p_m text, p_f text, p_ref jsonb) returns void language sql as $f$
  insert into public.club_visitas_socio (location_id, miembro_id, fecha, registrada_en, client_op_id, pos_ref, visita_clave, porcentaje, estado_beneficio, aplicar)
  values (pg_temp.l(), pg_temp.k(p_m), (pg_temp.h(p_f) at time zone 'America/Costa_Rica')::date, pg_temp.h(p_f), gen_random_uuid(),
          p_ref || jsonb_build_object('hora', pg_temp.h(p_f)), p_ref->>'visita', 15, 'aplica', '{}'::jsonb) $f$;
-- la respuesta como un usuario; un error sale como «ERR:<sqlstate>»
create function pg_temp.ver(p_k text, p_mes text, p_loc text default 'p315a', p_fn text default 'club_tablero_mes') returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', case when p_k is null then '' else json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text end, true);
  begin execute format('select public.%I(%L::date, %L)', p_fn, '2001-' || p_mes || '-01', p_loc) into r;
  exception when others then r := to_jsonb('ERR:' || sqlstate); end;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $f$;
create temp table _v (k text primary key, j jsonb) on commit drop;

-- ── A. Paridad: abril con socios y un canje, sin tarjetas. Lo que ya existía no puede cambiar ──
select pg_temp.tk('3150' || n, '03-' || (10 + n) || ' 20:00', 10000, 0, 2) from generate_series(1, 6) n;
select pg_temp.tk('31511', '04-02 20:30', 10000, 15, 3), pg_temp.tk('31512', '04-03 20:30', 10000, 0, 2, p_regalia => 10000), pg_temp.tk('31513', '04-04 13:00', 10000, 0, 4),
       pg_temp.tk('31514', '04-05 13:00', 8000, 0, 2), pg_temp.tk('31515', '04-05 14:00', 8000, 0, 2), pg_temp.tk('31516', '04-05 20:30', 8000, 0, 1);
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia)
select id, 'C1', 'Cortesia', 1, 3000, 0, 1 from public.pos_ndf_tickets where local = 'p315a' and numero_factura = '31511';
select pg_temp.soc('S1', '04-02 20:00', pg_temp.fac('31511')), pg_temp.soc('S2', '04-05 20:00', pg_temp.fac('31516')), pg_temp.mov('canje', 'R1', -6, '04-03 20:00', pg_temp.fac('31512'), false, 1);
insert into _v values ('abr_antes', pg_temp.ver('OW', '04')), ('inv_antes', pg_temp.ver('OW', '04', 'p315a', 'club_invitaciones_grupales_mes'));
create temp table _h on commit drop as select p.oid::regprocedure::text f, md5(p.prosrc) h, obj_description(p.oid) c, p.proacl::text a from pg_proc p
 where p.oid in ('public.club_tablero_mes(date,text)'::regprocedure, 'public.club_invitaciones_grupales_mes(date,text)'::regprocedure);
create temp table _caja on commit drop as select count(*) n from public.cash_movements;

-- @@315@@

insert into _v values ('abr', pg_temp.ver('OW', '04')), ('inv_abr', pg_temp.ver('OW', '04', 'p315a', 'club_invitaciones_grupales_mes'));
select pg_temp.r('A1 sin tarjetas, lo que ya existía no cambia ni un colón',
  (n - 'generado_en' - 'mesas') #- '{plata,canjes_viejos}' #- '{plata,canjes_viejos_crc}' #- '{plata,por_motivo,tarjeta}' = v - 'generado_en', n::text)
  from (select (select j from _v where k = 'abr') n, (select j from _v where k = 'abr_antes') v) x;
select pg_temp.r('A2 y la paridad se probó con algo adentro: descuento, cortesía, canje, regalía y cambio de lista', (j->'plata'->>'descuento_estimado_crc')::int = 1500 and (j->'plata'->>'cortesias_costo_crc')::int = 1500
  and (j->'plata'->>'venta_respaldada_crc')::int = 16500 and (j->'plata'->>'canjes_crc')::int = 1000 and (j->'regalia'->>'crc')::int = 10000, (j->'plata')::text) from _v where k = 'abr';
select pg_temp.r('A3 la invitación grupal, igual', jsonb_typeof(j) = 'object' and j = (select j from _v where k = 'inv_antes'), j::text) from _v where k = 'inv_abr';

-- ── B. Una mesa por caso: facturas, personas y plata que tienen que dar; de quién es; y lo que queda sin medir ──
create temp table _b (n serial, caso text, mes text, f int, p int, v int, quien text, sin_m int, sin_p int, que text) on commit drop;
insert into _b (caso, mes, f, p, v, quien, sin_m, sin_p, que) values
('tarjeta: el descuento ya está en lo cobrado, no se resta otra vez', '05', 1, 2, 9000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315101', '05-02 20:30', 10000, 10, 2, '1'), pg_temp.mov('tarjeta', 'R1', 2, '05-02 20:40', pg_temp.fac('315101', '1', '05-02 20:30'))$q$),
('tarjeta, cupón, socio y canje en la misma factura: una vez', '05', 1, 4, 12000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315102', '05-03 20:30', 20000, 10, 4, '2', p_regalia => 6000), pg_temp.mov('tarjeta', 'R2', 2, '05-03 20:00', pg_temp.fac('315102', '2')),
    pg_temp.mov('tarjeta', 'R1', 2, '05-03 20:01', pg_temp.fac('315102', '2'), true), pg_temp.mov('canje', 'EQ', -6, '05-03 20:02', pg_temp.fac('315102', '2'), false, 1),
    pg_temp.soc('S1', '05-03 20:03', pg_temp.fac('315102', '2'))$q$),
('cuenta dividida en tres facturas: las tres, con la gente del PoS (no la anotada otra vez)', '05', 3, 4, 18500, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315103', '05-04 21:00', 10000, 10, 3, '3', 'C', '33', '05-04 19:00'), pg_temp.tk('315104', '05-04 21:05', 5000, 10, 1, '3'), pg_temp.tk('315105', '05-04 21:10', 5000, 0, 0, '3'),
    pg_temp.mov('tarjeta', 'CP', 5, '05-04 19:10', pg_temp.ped('33', '05-04 19:00', '3'))$q$),
('cuenta dividida y el PoS sin gente en ninguna: la anotada, una sola vez', '05', 2, 5, 13500, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315131', '05-17 21:00', 10000, 10, 0, '31', 'C', '34', '05-17 19:00'), pg_temp.tk('315132', '05-17 21:05', 5000, 10, 0, '31'),
    pg_temp.mov('tarjeta', 'CP', 5, '05-17 19:10', pg_temp.ped('34', '05-17 19:00', '31'))$q$),
('factura anulada: ni gente ni plata; queda sin medir', '05', 0, 0, 0, null, 1, 3,
 $q$select pg_temp.tk('315106', '05-05 20:30', 90000, 10, 3, '4', 'X'), pg_temp.mov('tarjeta', 'R1', 3, '05-05 20:40', pg_temp.fac('315106', '4', '05-05 20:30'))$q$),
('dos tarjetas en la misma factura: una factura y su gente una vez', '05', 1, 5, 9000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315107', '05-06 20:30', 10000, 10, 5, '5'), pg_temp.mov('tarjeta', 'R1', 2, '05-06 20:40', pg_temp.fac('315107', '5')), pg_temp.mov('tarjeta', 'R2', 2, '05-06 20:41', pg_temp.fac('315107', '5'))$q$),
('dos tarjetas y el PoS sin gente: la que anotó la caja, 2 + 3', '05', 1, 5, 9000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315108', '05-07 20:30', 10000, 10, 0, '6'), pg_temp.mov('tarjeta', 'R1', 2, '05-07 20:40', pg_temp.fac('315108', '6')), pg_temp.mov('tarjeta', 'EQ', 3, '05-07 20:41', pg_temp.fac('315108', '6'))$q$),
('equipo y socio en la misma mesa: la trajo el equipo', '05', 1, 2, 9000, 'equipo', 0, 0,
 $q$select pg_temp.tk('315109', '05-08 20:30', 10000, 10, 2, '7'), pg_temp.mov('tarjeta', 'EQ', 2, '05-08 20:40', pg_temp.fac('315109', '7')), pg_temp.soc('S2', '05-08 20:41', pg_temp.fac('315109', '7'))$q$),
('socio y el PoS sin gente: al menos él', '05', 1, 1, 8500, 'socios', 0, 0,
 $q$select pg_temp.tk('315110', '05-09 20:30', 10000, 15, 0, '8'), pg_temp.soc('S1', '05-09 20:40', pg_temp.fac('315110', '8'))$q$),
('canje todo regalado: su gente, y ₡0 cobrado', '05', 1, 1, 0, 'canjes', 0, 0,
 $q$select pg_temp.tk('315111', '05-10 20:30', 6000, 0, 1, '9', p_regalia => 6000), pg_temp.mov('canje', 'R2', -6, '05-10 20:40', pg_temp.fac('315111', '9'), false, 1)$q$),
('pagaron aparte con otro pedido y el descuento del Club (regla de la 284): las dos, y la gente una vez', '05', 2, 4, 13500, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315112', '05-11 20:59', 10000, 10, 4, '10', 'C', '41', '05-11 19:30'), pg_temp.tk('315113', '05-11 21:00', 5000, 10, 0, '10', 'C', '42', '05-11 19:35'),
    pg_temp.mov('tarjeta', 'R1', 2, '05-11 21:30', pg_temp.fac('315113', '10', '05-11 21:00'))$q$),
('tarjeta cargada tres días tarde: es del mes de la factura', '05', 1, 2, 9000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315114', '05-31 21:00', 10000, 10, 2, '11'), pg_temp.mov('tarjeta', 'R1', 2, '06-03 19:00', pg_temp.fac('315114', '11', '05-31 21:00'))$q$),
('cargada contra otra mesa y corregida a mano en Excepciones: vale la elegida', '05', 1, 2, 10000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315115', '05-12 21:00', 10000, 0, 2, '12', 'C', '51', '05-12 20:30'), pg_temp.mov('tarjeta', 'R2', 2, '05-12 19:10', pg_temp.ped('50', '05-12 19:00', '99'), p_manual => '315115')$q$),
('elegida a mano y después anulada: sin medir', '05', 0, 0, 0, null, 1, 2,
 $q$select pg_temp.tk('315116', '05-13 21:00', 10000, 0, 2, '13', 'X'), pg_temp.mov('tarjeta', 'R2', 2, '05-13 19:10', pg_temp.ped('52', '05-13 19:00', '98'), p_manual => '315116')$q$),
('dos tarjetas y un socio en un pedido que nunca tuvo factura: una mesa, 3 personas', '05', 0, 0, 0, null, 1, 3,
 $q$select pg_temp.mov('tarjeta', 'R1', 2, '05-14 19:10', pg_temp.ped('60', '05-14 19:00', '14')), pg_temp.mov('tarjeta', 'R2', 1, '05-14 19:11', pg_temp.ped('60', '05-14 19:00', '14')),
    pg_temp.soc('S2', '05-14 19:12', pg_temp.ped('60', '05-14 19:00', '14'))$q$),
('anulada y cargada tarde: sin medir en el mes de la factura', '05', 0, 0, 0, null, 1, 2,
 $q$select pg_temp.tk('315118', '05-30 21:00', 10000, 10, 2, '16', 'X'), pg_temp.mov('tarjeta', 'R2', 2, '06-01 19:00', pg_temp.fac('315118', '16', '05-30 21:00'))$q$),
('tarjeta sin pedido ni factura: sin medir', '05', 0, 0, 0, null, 1, 4, $q$select pg_temp.mov('tarjeta', 'R1', 4, '05-15 19:10', null)$q$),
('la caja todavía no cerró (R): sin medir hasta que cierre', '05', 0, 0, 0, null, 1, 2,
 $q$select pg_temp.tk('315119', '05-18 21:00', 10000, 10, 2, '17', 'R', '61', '05-18 19:00'), pg_temp.mov('tarjeta', 'R1', 2, '05-18 19:10', pg_temp.ped('61', '05-18 19:00', '17'))$q$),
('la factura salió pasada la medianoche del 31: es del mes siguiente', '06', 1, 2, 9000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315117', '06-01 00:10', 10000, 10, 2, '15', 'C', '70', '05-31 22:00'), pg_temp.mov('tarjeta', 'CP', 2, '05-31 23:50', pg_temp.ped('70', '05-31 22:00', '15'))$q$),
-- B20 a B22: los tres casos que faltaban (verificador del #664, ronda 1)
('socio en un pedido que nunca tuvo factura: una mesa sin medir, y al menos una persona', '05', 0, 0, 0, null, 1, 1,
 $q$select pg_temp.soc('S3', '05-19 19:10', pg_temp.ped('80', '05-19 19:00', '18'))$q$),
('la misma mesa con dos tarjetas y la factura elegida a mano solo en una: está medida, no sale también como sin medir', '05', 1, 2, 10000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315120', '05-20 21:00', 10000, 0, 2, '19', 'C', '82', '05-20 20:30'), pg_temp.mov('tarjeta', 'R1', 1, '05-20 19:10', pg_temp.ped('81', '05-20 19:00', '97'), p_manual => '315120'),
    pg_temp.mov('tarjeta', 'R2', 1, '05-20 19:11', pg_temp.ped('81', '05-20 19:00', '97'))$q$),
('una tarjeta cubre una factura sin gente y la otra, las dos de la cuenta dividida: vale la gente del PoS, no se suma la anotada', '05', 2, 3, 15000, 'anfitriones', 0, 0,
 $q$select pg_temp.tk('315121', '05-21 21:00', 10000, 0, 0, '21', 'C', '90', '05-21 19:00'), pg_temp.tk('315122', '05-21 21:05', 5000, 0, 3, '21'),
    pg_temp.mov('tarjeta', 'R1', 2, '05-21 21:10', pg_temp.fac('315121', '21')), pg_temp.mov('tarjeta', 'R2', 2, '05-21 19:10', pg_temp.ped('90', '05-21 19:00', '21'))$q$);
do $b$
declare b record;
begin
  for b in select * from _b order by n loop
    insert into public.locations (id, name) values ('p315-' || b.n, 'Local Ficticio ' || b.n);
    insert into public.club_config (location_id, nombre, club_activo) values ('p315-' || b.n, 'Local Ficticio ' || b.n, true);
    perform set_config('p315.l', 'p315-' || b.n, true); execute b.que;
    perform set_config('p315.l', 'p315a', true); execute b.que;
  end loop;
end $b$;
-- ruido en p315a: una factura grande sin Club, y la carga inicial (canjes y tarjetas viejas con fecha de mayo). En p315b, el
-- MISMO número de factura con su propia tarjeta
select pg_temp.tk('315190', '05-16 20:30', 50000, 0, 6, '20'), pg_temp.mov('canje', 'R1', -60, '05-12 12:00', null, false, 10, 'migracion'),
       pg_temp.mov('tarjeta', 'R1', 90, '05-12 12:00', null, false, null, 'migracion'), pg_temp.mov('tarjeta', 'R2', 30, '05-12 12:00', null, false, null, 'papel');
select set_config('p315.l', 'p315b', true);
select pg_temp.tk('315101', '05-02 20:30', 70000, 0, 9, '1'), pg_temp.mov('tarjeta', 'RB', 9, '05-02 20:40', pg_temp.fac('315101', '1'));
select set_config('p315.l', 'p315a', true);

select pg_temp.r('B' || b.n || ' ' || b.caso,
  (m->>'facturas')::int = b.f and (m->>'personas')::int = b.p and (m->>'venta_crc')::int = b.v and (b.quien is null or (m->'por_origen'->b.quien->>'facturas')::int = b.f)
  and (m->'sin_medir'->>'mesas')::int = b.sin_m and (m->'sin_medir'->>'personas')::int = b.sin_p
  and (otro->'facturas')::int = 0 and (otro->'sin_medir'->>'mesas')::int = 0, m::text || ' · otro mes ' || otro::text)
  from _b b cross join lateral (select pg_temp.ver('OW', b.mes, 'p315-' || b.n)->'mesas' m, pg_temp.ver('OW', case b.mes when '05' then '06' else '05' end, 'p315-' || b.n)->'mesas' otro) x order by b.n;

-- ── C. Todo junto: suma igual, nada se mezcla ──
insert into _v values ('may', pg_temp.ver('OW', '05')), ('jun', pg_temp.ver('OW', '06')), ('may_b', pg_temp.ver('OW', '05', 'p315b'));
select pg_temp.r('C1 el mes entero = la suma de los casos (facturas, personas, plata y sin medir)', bool_and((v.j->'mesas'->>'facturas')::int = s.f and (v.j->'mesas'->>'personas')::int = s.p
  and (v.j->'mesas'->>'venta_crc')::int = s.v and (v.j->'mesas'->'sin_medir'->>'mesas')::int = s.sm and (v.j->'mesas'->'sin_medir'->>'personas')::int = s.sp), string_agg((v.j->'mesas')::text, ' '))
  from (select mes, sum(f) f, sum(p) p, sum(v) v, sum(sin_m) sm, sum(sin_p) sp from _b group by mes) s join _v v on v.k = case s.mes when '05' then 'may' else 'jun' end;
select pg_temp.r('C2 la frase y la venta respaldada son la misma plata', bool_and(j->'mesas'->'venta_crc' = j->'plata'->'venta_respaldada_crc' and j->'mesas'->'facturas' = j->'plata'->'facturas_club'), string_agg((j->'plata')::text, ' ')) from _v where k in ('abr', 'may', 'jun', 'may_b');
select pg_temp.r('C3 los orígenes suman el total', bool_and((select sum((o.value->>'facturas')::int) = (j->'mesas'->>'facturas')::int and sum((o.value->>'personas')::int) = (j->'mesas'->>'personas')::int
  and sum((o.value->>'venta_crc')::int) = (j->'mesas'->>'venta_crc')::int from jsonb_each(j->'mesas'->'por_origen') o)), string_agg((j->'mesas')::text, ' ')) from _v where k in ('abr', 'may', 'jun', 'may_b');
select pg_temp.r('C4 el costo no mezcla los canjes de la carga inicial: van aparte, y siguen en el pasivo', (j->'plata'->>'canjes')::int = 2 and (j->'plata'->>'canjes_crc')::int = 2000
  and (j->'plata'->>'canjes_viejos')::int = 1 and (j->'plata'->>'canjes_viejos_crc')::int = 10000 and (j->'pasivo'->'canjeados'->>'personas')::int = -66
  and (j->'plata'->>'costo_total_crc')::int = (j->'plata'->>'descuento_estimado_crc')::int + 2000, (j->'plata')::text || (j->'pasivo'->'canjeados')::text) from _v where k = 'may';
select pg_temp.r('C5 el descuento de las mesas con tarjeta entra al costo', (j->'plata'->>'descuento_estimado_crc')::int > 0 and (j->'plata'->'por_motivo'->'tarjeta'->>'facturas')::int > 10, (j->'plata')::text) from _v where k = 'may';
select pg_temp.r('C6 el otro local, con el mismo número de factura, solo lo suyo', (j->'mesas'->>'venta_crc')::int = 70000 and (j->'mesas'->>'personas')::int = 9 and (j->'mesas'->>'facturas')::int = 1, (j->'mesas')::text) from _v where k = 'may_b';
-- centavos: tres mesas de orígenes distintos con ,50 de colón. Redondear cada una por su lado daría ₡1 de más
insert into public.locations (id, name) values ('p315c', 'Local Ficticio C'); insert into public.club_config (location_id, nombre, club_activo) values ('p315c', 'Local Ficticio C', true);
select set_config('p315.l', 'p315c', true);
select pg_temp.tk('1', '05-02 20:30', 1000.5, 0, 1), pg_temp.tk('2', '05-02 20:31', 1000.5, 0, 1), pg_temp.tk('3', '05-02 20:32', 1000.5, 0, 1),
       pg_temp.mov('tarjeta', 'R1', 1, '05-02 20:40', pg_temp.fac('1')), pg_temp.mov('tarjeta', 'EQ', 1, '05-02 20:40', pg_temp.fac('2')), pg_temp.soc('S1', '05-02 20:40', pg_temp.fac('3'));
select pg_temp.r('C7 con centavos, los orígenes también suman el total', (select sum((o.value->>'venta_crc')::int) from jsonb_each(m->'por_origen') o) = (m->>'venta_crc')::int and (m->>'venta_crc')::int = 3002, m::text)
  from (select pg_temp.ver('OW', '05', 'p315c')->'mesas' m) x;
select set_config('p315.l', 'p315a', true);

-- ── D. La invitación grupal no cuenta dos veces una mesa que llegó con tarjeta ──
insert into public.club_negocios (id, location_id, nombre, tipo) values ('00000000-0000-4000-8315-0000000003a1', 'p315a', 'Negocio Ficticio', 'hotel');
insert into public.club_invitaciones_grupales (id, location_id, negocio_id, mes, meta, tarjetas, ganada_en, vence_en)
values ('00000000-0000-4000-8315-0000000003b1', 'p315a', '00000000-0000-4000-8315-0000000003a1', '2001-04-01', 1, 1, pg_temp.h('04-30 20:00'), pg_temp.h('06-30 20:00'));
insert into public.club_codigos_canje (id, location_id, miembro_id, codigo_hash, vence_en, invalidado_en) values ('00000000-0000-4000-8315-0000000003c1', 'p315a', pg_temp.k('R1'), repeat('3', 64), now() + interval '5 minutes', now());
insert into public.club_invitacion_usos (invitacion_id, location_id, encargado_id, integrantes, creditos, valor_credito_crc, pos_ref, client_op_id, codigo_canje_id, usada_en)
values ('00000000-0000-4000-8315-0000000003b1', 'p315a', pg_temp.k('R1'), 2, 2, 1000, pg_temp.fac('315101', '1'), gen_random_uuid(), '00000000-0000-4000-8315-0000000003c1', pg_temp.h('05-02 20:45'));
insert into _v values ('inv_may', pg_temp.ver('OW', '05', 'p315a', 'club_invitaciones_grupales_mes'));
select pg_temp.r('D1 «ya está en la venta respaldada» cuenta la mesa con tarjeta', (j->>'facturas')::int = 1 and (j->>'facturas_ya_en_club')::int = 1 and (j->>'venta_ya_en_club_crc')::int = 9000, j::text) from _v where k = 'inv_may';

-- ── E. Permisos, local estricto, sin nombres y rastro: como hoy ──
delete from _caja; insert into _caja select count(*) from public.cash_movements;
create temp table _aud on commit drop as select count(*) n from public.club_auditoria;
insert into _v values ('ma', pg_temp.ver('MA', '05')), ('co', pg_temp.ver('CO', '05')), ('mb', pg_temp.ver('MB', '05')), ('ca', pg_temp.ver('CA', '05')), ('sa', pg_temp.ver('SA', '05')), ('ci', pg_temp.ver('CI', '05')), ('nadie', pg_temp.ver(null, '05'));
select pg_temp.r('E1 manager de su local y contador ven lo mismo que el owner', bool_and(jsonb_typeof(j) = 'object' and j - 'generado_en' = (select j - 'generado_en' from _v where k = 'may')), string_agg(left(j::text, 60), ' ')) from _v where k in ('ma', 'co');
select pg_temp.r('E2 manager de otro local, cajero, salonero, contador inactivo y sin sesión: 42501', bool_and(j = '"ERR:42501"'::jsonb), string_agg(k || ' ' || left(j::text, 40), ' ')) from _v where k in ('mb', 'ca', 'sa', 'ci', 'nadie');
select pg_temp.r('E3 solo totales: ni nombres, ni facturas, ni pedidos, ni ids', jsonb_typeof(j) = 'object' and j::text !~* '(ficticia|3151|pedido|factura:|-4000-8315-)', substring(j::text from '(?i).{20}(ficticia|3151|pedido|factura:|-4000-8315-).{20}')) from _v where k = 'co';
select pg_temp.r('E4 cada lectura deja UNA fila de rastro con el mes y el local, sin datos', (select count(*) from public.club_auditoria) = (select n + 2 from _aud)
  and (select count(*) from public.club_auditoria a where a.accion = 'ver_tablero' and a.actor in (pg_temp.k('CO'), pg_temp.k('MA')) and a.despues = '{"mes":"2001-05","local":"p315a"}'::jsonb) = 2, (select count(*)::text from public.club_auditoria));
do $e$
declare v text := '';
begin
  execute 'set local role anon';
  begin perform public.club_tablero_mes('2001-05-01', 'p315a'); v := v || ' anon-tablero'; exception when insufficient_privilege then if sqlerrm not like 'permission denied for function%' then v := v || ' ' || sqlerrm; end if; end;
  begin perform public._club_registros_facturas('p315a', pg_temp.h('05-01 00:00'), pg_temp.h('06-01 00:00')); v := v || ' anon-interna'; exception when insufficient_privilege then null; end;
  execute 'set local role authenticated';
  begin perform public._club_registros_facturas('p315a', '2001-05-01', '2001-06-01'); v := v || ' app-interna'; exception when insufficient_privilege then null; end;
  execute 'reset role';
  perform pg_temp.r('E5 anon no ejecuta el Tablero, y la función interna no se llama desde la app', v = '', v);
end $e$;
select pg_temp.r('E6 no escribe en caja', (select count(*) from public.cash_movements) = (select n from _caja));

-- ── F. Vuelta atrás: las dos funciones, con sus permisos y su comentario, como estaban ──
-- @@315R@@
select pg_temp.r('F1 vuelta atrás exacta y sin la función interna', to_regprocedure('public._club_registros_facturas(text,timestamptz,timestamptz)') is null
  and (select count(*) from _h) = 2 and not exists (select 1 from _h left join pg_proc p on p.oid = to_regprocedure(_h.f) where md5(p.prosrc) is distinct from _h.h or p.proacl::text is distinct from _h.a or obj_description(p.oid) is distinct from _h.c),
  (select string_agg(_h.f || ' ' || _h.a || ' → ' || coalesce(p.proacl::text, '-'), ' ') from _h left join pg_proc p on p.oid = to_regprocedure(_h.f)));
insert into _v values ('abr_vuelta', pg_temp.ver('OW', '04'));
select pg_temp.r('F2 y abril da lo mismo que antes de aplicarla', (select j - 'generado_en' from _v where k = 'abr_vuelta') = (select j - 'generado_en' from _v where k = 'abr_antes'));

do $fin$
declare v text; n int;
begin
  select string_agg(split_part(caso, ' ', 1) || coalesce(' [' || detalle || ']', ''), E'\n' order by _r.n) into v from _r where not ok;
  select count(*) into n from _r;
  if v is not null then raise exception '315-FALLAN % de %: %', (select count(*) from _r where not ok), n, v; end if;
  if n <> 41 then raise exception '315-FALLAN: % casos y se esperaban 41 (NO PROBADO)', n; end if;
  raise exception '315-OK % casos', n;
end $fin$;
rollback;
