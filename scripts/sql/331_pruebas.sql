-- 331_pruebas · Club → Excepciones: la «Tarjeta vieja» se revisa solo cuando tiene algo raro.
-- Postgres 16 local (o STAGING), en UNA transacción descartada (termina en error a propósito). Nunca prod.
-- Se arma con scripts/sql/331_pruebas.py [--mutar Mn]. Resultado: «331-OK …» o «331-FALLAN …».
-- Todo ficticio: locales p331a y p331b. La lista se lee ANTES y DESPUÉS de aplicar la 331 y se compara.
begin;
create temp table _r (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), left(p_det, 900)) $f$;
create temp table _k (k text primary key, id uuid) on commit drop;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k where k = p_k $f$;

-- ── usuarios y locales ──
insert into _k select x, ('00000000-0000-4000-8331-0000000000' || n)::uuid
  from (values ('OW','a0'),('MA','a1'),('M2','a2'),('MB','b1'),('CA','c1'),('CO','d1'),('SA','e1'),('IN','e2'),('R1','f1'),('R2','f2'),('RB','f3')) v(x, n);
insert into public.locations (id, name) values ('p331a', 'Local Ficticio A'), ('p331b', 'Local Ficticio B');
insert into public.club_config (location_id, nombre, club_activo, lc_excepciones_desde, turno_corte)
values ('p331a', 'Local Ficticio A', true, current_date - 400, '16:00'), ('p331b', 'Local Ficticio B', true, null, '16:00');
insert into auth.users (id, raw_user_meta_data) select id, jsonb_build_object('full_name', 'Ficticio ' || k) from _k where k not like 'R_';
alter table public.profiles disable trigger user;
update public.profiles p set role = x.rol::public.user_role, is_active = x.k <> 'IN'
  from (values ('OW','owner'),('MA','manager'),('M2','manager'),('MB','manager'),('CA','cajero'),('CO','contador'),('SA','salonero'),('IN','manager')) x(k, rol) where p.id = pg_temp.k(x.k);
alter table public.profiles enable trigger user;
insert into public.profile_locations (profile_id, location_id, principal)
select pg_temp.k(k), l, true from (values ('MA','p331a'),('M2','p331a'),('MB','p331b'),('CA','p331a'),('SA','p331a'),('IN','p331a')) x(k, l);
insert into public.club_miembros (id, location_id, tipo, nombre) values
  (pg_temp.k('R1'), 'p331a', 'referente', 'Anfitrión Ficticio Uno'), (pg_temp.k('R2'), 'p331a', 'referente', 'Anfitrión Ficticio Dos'),
  (pg_temp.k('RB'), 'p331b', 'referente', 'Anfitrión Ficticio Del Otro');

create function pg_temp.como(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare v jsonb;
begin
  perform set_config('request.jwt.claims', case when p_k = 'ANON' then '{"role":"anon"}' else json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text end, true);
  execute 'set local role ' || case when p_k = 'ANON' then 'anon' else 'authenticated' end;
  begin execute 'select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (' || p_sql || ') x' into v;
  exception when others then v := jsonb_build_object('error', sqlstate || ':' || sqlerrm); end;
  reset role; perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
create function pg_temp.hoy() returns date language sql stable as $f$ select (now() at time zone 'America/Costa_Rica')::date $f$;
create function pg_temp.h(p_dias int) returns timestamptz language sql stable as $f$
  select ((pg_temp.hoy() - p_dias)::text || ' 12:00')::timestamp at time zone 'America/Costa_Rica' $f$;

-- factura del PoS (10 % justo si tiene descuento; personas por artículo, como en prod): pedido nulo = sin pedido (cuenta dividida)
create function pg_temp.tk(p_nf text, p_f timestamptz, p_ped text, p_mesa text, p_desc numeric, p_pax int, p_est text default 'C', p_loc text default 'p331a') returns uuid language sql as $f$
  insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, area, area_factura, mesa, mesa_factura,
    numero_pedido, pedido_abierto_en, descuento_crc, total_crc, pax_alerta, pax, pax_articulo)
  values (p_loc, p_nf, p_f, p_est, 'salon', 'cajero', true, 'S', 'S', p_mesa, p_mesa, p_ped, case when p_ped is not null then p_f - interval '1 hour' end,
          p_desc, case when p_desc > 0 then p_desc * 9 else 9000 end, 'ok', p_pax, p_pax) returning id $f$;
-- tarjeta vieja: modo pedido (abierto una hora antes de la factura), modo factura o tipeada. La registró la caja.
create function pg_temp.tv(p_k text, p_f timestamptz, p_modo text, p_n text, p_mesa text, p_per int, p_ref text default 'R1', p_loc text default 'p331a', p_por text default 'CA') returns void language plpgsql as $f$
declare v uuid := gen_random_uuid();
begin
  insert into public.club_movimientos (id, location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, factura_pos, fecha_visita, registrado_en, registrado_por, origen, pos_ref, visita_clave)
  values (v, p_loc, pg_temp.k(p_ref), 'tarjeta', p_per, 10, 100, case when p_modo = 'tipeada' then p_n end, p_f, p_f, pg_temp.k(p_por), 'app',
          case p_modo when 'pedido' then jsonb_build_object('modo','pedido','pedido',p_n,'mesa',p_mesa,'area','S','local',p_loc,'abierto_en',p_f - interval '1 hour','hora',p_f - interval '10 minutes')
                      when 'factura' then jsonb_build_object('modo','factura','numero_factura',p_n,'mesa',p_mesa,'area','S','local',p_loc,'hora',p_f)
                      when 'rota' then jsonb_build_object('modo','pedido','pedido',p_n,'mesa',p_mesa,'hora','no es una hora') end,
          case when p_modo in ('pedido','factura') then public.club_visita_canonica(p_loc, jsonb_build_object('modo',p_modo,'pedido',p_n,'numero_factura',p_n,'abierto_en',p_f - interval '1 hour'), null)
               when p_modo = 'tipeada' then public.club_visita_canonica(p_loc, null, p_n) end);
  insert into _k values (p_k, v);
end $f$;

-- ── siembra ── (N = cada tarjeta con su mesa propia)
select pg_temp.tk('9331001', pg_temp.h(3), '101', '1', 1000, 4);                select pg_temp.tv('BIEN', pg_temp.h(3), 'pedido', '101', '1', 4);
select pg_temp.tk('9331002', pg_temp.h(3), '102', '2', 0, 4);                   select pg_temp.tv('SINDESC', pg_temp.h(3), 'pedido', '102', '2', 2);
select pg_temp.tk('9331003', pg_temp.h(3), '103', '3', 1000, 4, 'X');           select pg_temp.tv('ANULADA', pg_temp.h(3), 'pedido', '103', '3', 2);
                                                                                select pg_temp.tv('SINFAC', pg_temp.h(3), 'pedido', '104', '4', 2);
select pg_temp.tk('9331005', pg_temp.h(3), '105', '5', 1000, 2);                select pg_temp.tv('DEMAS', pg_temp.h(3), 'pedido', '105', '5', 3);
select pg_temp.tk('9331006', now() - interval '1 hour', '106', '6', 1000, 4, 'R'); select pg_temp.tv('ENR', now() - interval '1 hour', 'pedido', '106', '6', 2);
insert into public.pos_ndf_open (local, clave, id_pedido, mesa, updated_at) values ('p331a', 'p107', '107', '7', now());
                                                                                select pg_temp.tv('ABIERTA', now() - interval '20 minutes', 'pedido', '107', '7', 2);
select pg_temp.tk('9331008', pg_temp.h(3), '108', '8', 1000, 0);                select pg_temp.tv('SINPAX', pg_temp.h(3), 'pedido', '108', '8', 2);
select pg_temp.tk('9331009', pg_temp.h(3), '109', '9', null, 4);                select pg_temp.tv('DESCNULO', pg_temp.h(3), 'pedido', '109', '9', 2);
select pg_temp.tk('9331010', pg_temp.h(3), '110', '10', 1000, 4);               select pg_temp.tv('FACBIEN', pg_temp.h(3), 'factura', '9331010', '10', 2);
select pg_temp.tk('9331011', pg_temp.h(3), '111', '11', 1000, 4, 'X');          select pg_temp.tv('FACANUL', pg_temp.h(3), 'factura', '9331011', '11', 2);
select pg_temp.tk('9331012', pg_temp.h(3), '112', '12', 1000, 4);               select pg_temp.tv('TIPEADA', pg_temp.h(3), 'tipeada', '9331012', '12', 2);
select pg_temp.tk('9331013', pg_temp.h(3), '113', '13', 1000, 4, 'X');          select pg_temp.tv('TIPANUL', pg_temp.h(3), 'tipeada', '9331013', '13', 2);
-- cuenta dividida: la principal sin descuento y la otra con descuento → tiene descuento
select pg_temp.tk('9331014', pg_temp.h(3), '114', '14', 0, 2);
select pg_temp.tk('9331015', pg_temp.h(3) + interval '5 minutes', null, '14', 1000, 2); select pg_temp.tv('DIVIDIDA', pg_temp.h(3), 'pedido', '114', '14', 4);
-- dos anfitriones en la misma mesa: 3 + 2 en una mesa de 4
select pg_temp.tk('9331016', pg_temp.h(3), '116', '16', 1000, 4);
select pg_temp.tv('DOS1', pg_temp.h(3), 'pedido', '116', '16', 3); select pg_temp.tv('DOS2', pg_temp.h(3), 'pedido', '116', '16', 2, 'R2');
-- anulada y vuelta a hacer con el mismo pedido
select pg_temp.tk('9331017', pg_temp.h(3), '117', '17', 1000, 4, 'X'); select pg_temp.tk('9331018', pg_temp.h(3) + interval '3 minutes', '117', '17', 1000, 4);
select pg_temp.tv('REHECHA', pg_temp.h(3), 'pedido', '117', '17', 2);
-- el mismo número de pedido, anulado otro día: no es de esta visita
select pg_temp.tk('9331019', pg_temp.h(5), '119', '19', 1000, 4, 'X'); select pg_temp.tk('9331020', pg_temp.h(3), '119', '19', 1000, 4);
select pg_temp.tv('OTRODIA', pg_temp.h(3), 'pedido', '119', '19', 2);
-- factura elegida a mano (la del pedido se anuló): vale la elegida
select pg_temp.tk('9331021', pg_temp.h(3), '121', '21', 1000, 4, 'X'); select pg_temp.tk('9331022', pg_temp.h(3) + interval '9 minutes', null, '22', 1000, 4);
select pg_temp.tv('AMANO', pg_temp.h(3), 'pedido', '121', '21', 2);
insert into public.club_cruces_manuales (movimiento_id, location_id, numero_factura) values (pg_temp.k('AMANO'), 'p331a', '9331022');
-- combinación: sin descuento y personas de más
select pg_temp.tk('9331023', pg_temp.h(3), '123', '23', 0, 1);                  select pg_temp.tv('COMBO', pg_temp.h(3), 'pedido', '123', '23', 5);
-- una por el pedido y otra por la factura dividida de la misma mesa (4 personas): mismo anfitrión, y anfitriones distintos
select pg_temp.tk('9331060', pg_temp.h(3), '160', '60', 1000, 2); select pg_temp.tk('9331061', pg_temp.h(3) + interval '5 minutes', null, '60', 1000, 2);
select pg_temp.tv('PEDFAC1', pg_temp.h(3), 'pedido', '160', '60', 4); select pg_temp.tv('PEDFAC2', pg_temp.h(3) + interval '1 hour', 'factura', '9331061', '60', 2);
select pg_temp.tk('9331062', pg_temp.h(3), '162', '62', 1000, 2); select pg_temp.tk('9331063', pg_temp.h(3) + interval '5 minutes', null, '62', 0, 2);
select pg_temp.tv('OTRANF1', pg_temp.h(3), 'pedido', '162', '62', 4); select pg_temp.tv('OTRANF2', pg_temp.h(3) + interval '1 hour', 'factura', '9331063', '62', 2, 'R2');
-- ídem, pero entre las dos no pasan de la mesa
select pg_temp.tk('9331064', pg_temp.h(3), '164', '64', 1000, 2); select pg_temp.tk('9331065', pg_temp.h(3) + interval '5 minutes', null, '64', 1000, 2);
select pg_temp.tv('CABEN1', pg_temp.h(3), 'pedido', '164', '64', 2); select pg_temp.tv('CABEN2', pg_temp.h(3) + interval '1 hour', 'factura', '9331065', '64', 2, 'R2');
-- tres: 3 por el pedido y 1 por cada dividida, en una mesa de 4. Desde una dividida, la otra se ve solo a través del pedido
select pg_temp.tk('9331066', pg_temp.h(3), '166', '66', 1000, 2);
select pg_temp.tk('9331067', pg_temp.h(3) + interval '4 minutes', null, '66', 1000, 1); select pg_temp.tk('9331068', pg_temp.h(3) + interval '5 minutes', null, '66', 1000, 1);
select pg_temp.tv('TRES1', pg_temp.h(3), 'pedido', '166', '66', 3); select pg_temp.tv('TRES2', pg_temp.h(3) + interval '1 hour', 'factura', '9331067', '66', 1, 'R2');
select pg_temp.tv('TRES3', pg_temp.h(3) + interval '1 hour', 'factura', '9331068', '66', 1);
-- personas por el dato del pedido (4) y por artículo en la dividida (2): son 4, no 6
select pg_temp.tk('9331069', pg_temp.h(3), '169', '69', 1000, 4); select pg_temp.tk('9331070', pg_temp.h(3) + interval '5 minutes', null, '69', 1000, 2);
update public.pos_ndf_tickets set pax_nativo = 4, pax_articulo = 0 where numero_factura = '9331069' and local = 'p331a';
select pg_temp.tv('MIXTA', pg_temp.h(3), 'pedido', '169', '69', 5);
-- la que gerencia cruzó a mano con una factura que ya tiene otra tarjeta
select pg_temp.tk('9331071', pg_temp.h(3), '171', '71', 1000, 2); select pg_temp.tv('MANO1', pg_temp.h(3), 'factura', '9331071', '71', 2);
select pg_temp.tv('MANO2', pg_temp.h(3), 'pedido', '172', '72', 2, 'R2');
insert into public.club_cruces_manuales (movimiento_id, location_id, numero_factura) values (pg_temp.k('MANO2'), 'p331a', '9331071');
-- el descuento no es del 10 %
select pg_temp.tk('9331080', pg_temp.h(3), '180', '80', 1500, 4); select pg_temp.tv('QUINCE', pg_temp.h(3), 'pedido', '180', '80', 2);
select pg_temp.tk('9331081', pg_temp.h(3), '181', '81', 120, 4);  select pg_temp.tv('UNO', pg_temp.h(3), 'pedido', '181', '81', 2);
select pg_temp.tk('9331082', pg_temp.h(3), '182', '82', 970, 4);  select pg_temp.tv('REDONDEA', pg_temp.h(3), 'pedido', '182', '82', 2);
select pg_temp.tk('9331083', pg_temp.h(3), '183', '83', 1060, 4); select pg_temp.tv('PASADO', pg_temp.h(3), 'pedido', '183', '83', 2);
update public.pos_ndf_tickets set total_crc = 10000 - descuento_crc where numero_factura between '9331080' and '9331083' and local = 'p331a';
select pg_temp.tk('9331084', pg_temp.h(3), '184', '84', 1000, 2); select pg_temp.tk('9331085', pg_temp.h(3) + interval '5 minutes', null, '84', 1500, 2);
update public.pos_ndf_tickets set total_crc = 8500 where numero_factura = '9331085' and local = 'p331a';
select pg_temp.tv('DIVQUINCE', pg_temp.h(3), 'pedido', '184', '84', 2);
select pg_temp.tk('9331086', pg_temp.h(3), '186', '86', 1000, 2); select pg_temp.tk('9331087', pg_temp.h(3) + interval '5 minutes', null, '86', null, 2);
select pg_temp.tv('DIVNULO', pg_temp.h(3), 'pedido', '186', '86', 2);
select pg_temp.tk('9331088', pg_temp.h(3), '188', '88', 1000, 2); update public.pos_ndf_tickets set total_crc = null where numero_factura = '9331088' and local = 'p331a';
select pg_temp.tv('SINTOTAL', pg_temp.h(3), 'pedido', '188', '88', 2);
-- con servicio e IVA: el 10 % es sobre lo de antes de sumarlos
select pg_temp.tk('9331089', pg_temp.h(3), '189', '89', 1000, 2); update public.pos_ndf_tickets set servicio_crc = 900, iva_crc = 1170, total_crc = 11070 where numero_factura = '9331089' and local = 'p331a';
select pg_temp.tv('CONIVA', pg_temp.h(3), 'pedido', '189', '89', 2);
-- cobrada hace dos días y trabada en R; y dos en R recién cobradas, para resolver
select pg_temp.tk('9331090', pg_temp.h(2), '190', '90', 1000, 2, 'R'); select pg_temp.tv('TRABADA', pg_temp.h(2), 'pedido', '190', '90', 2);
select pg_temp.tk('9331091', now() - interval '1 hour', '191', '91', 1000, 2, 'R'); select pg_temp.tv('ENR2', now() - interval '1 hour', 'pedido', '191', '91', 2);
-- viejas (fuera de los 30 días de la pantalla; la de 200 días, también fuera de los 120 de la segregación)
select pg_temp.tk('9331031', pg_temp.h(60), '131', '31', 0, 4);                 select pg_temp.tv('VIEJARARA', pg_temp.h(60), 'pedido', '131', '31', 2);
select pg_temp.tk('9331032', pg_temp.h(60), '132', '32', 1000, 4);              select pg_temp.tv('VIEJABIEN', pg_temp.h(60), 'pedido', '132', '32', 2);
select pg_temp.tk('9331033', pg_temp.h(60), '133', '33', 0, 4);                 select pg_temp.tv('VIEJARESUELTA', pg_temp.h(60), 'pedido', '133', '33', 2);
select pg_temp.tk('9331034', pg_temp.h(200), '134', '34', 0, 4);                select pg_temp.tv('MUYVIEJA', pg_temp.h(200), 'pedido', '134', '34', 2);
                                                                                select pg_temp.tv('ROTA', pg_temp.h(130), 'rota', '135', '35', 2);
                                                                                select pg_temp.tv('SINDATOS', pg_temp.h(90), 'nada', null, null, 2);
insert into public.club_excepciones_resueltas (location_id, tipo, ref, nota, resuelto_por) values
  ('p331a', 'TARJETA_MANUAL', pg_temp.k('VIEJARESUELTA')::text, 'la revisé', pg_temp.k('MA'));
-- revisada por una persona, sin nada raro
select pg_temp.tk('9331036', pg_temp.h(4), '136', '36', 1000, 4);               select pg_temp.tv('PERSONA', pg_temp.h(4), 'pedido', '136', '36', 2);
insert into public.club_excepciones_resueltas (location_id, tipo, ref, nota, resuelto_por) values ('p331a', 'TARJETA_MANUAL', pg_temp.k('PERSONA')::text, 'la vi yo', pg_temp.k('MA'));
-- el otro local
select pg_temp.tk('9331040', pg_temp.h(3), '140', '40', 0, 4, 'C', 'p331b');    select pg_temp.tv('OTROLOCAL', pg_temp.h(3), 'pedido', '140', '40', 2, 'RB', 'p331b');
-- otra excepción cualquiera, para ver que las demás no cambian: descuento que nadie registró
select pg_temp.tk('9331050', pg_temp.h(2), '150', '50', 500, 2);
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia)
select t.id, '10', 'Plato Ficticio', 1, 9000, 8000, 1 from public.pos_ndf_tickets t where t.local in ('p331a', 'p331b');

create temp table _l (cuando text, tipo text, ref text, fecha timestamptz, factura text, certeza text, detalle jsonb, resuelta boolean, nota text, resuelta_en timestamptz) on commit drop;
create function pg_temp.leer(p_cuando text, p_dias int default 30, p_hasta int default 0) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  delete from _l where cuando = p_cuando;
  insert into _l select p_cuando, e.* from public.club_excepciones(pg_temp.hoy() - p_dias, pg_temp.hoy() - p_hasta, 'p331a') e;
  perform set_config('request.jwt.claims', '', true);
end $f$;
create function pg_temp.mes(p_mes date) returns jsonb language plpgsql as $f$
declare v jsonb; begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  v := public.club_reporte_mes(p_mes, 'p331a', true) - 'generado_en';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
select pg_temp.leer('antes');
create temp table _s on commit drop as select md5(string_agg(m::text, '|' order by m.id)) as mov, (select md5(string_agg(s::text, '|' order by s::text)) from public.club_saldos s) as sal,
  (select count(*) from public.cash_movements) as caja, pg_temp.mes((pg_temp.hoy() - 60)) as rep from public.club_movimientos m;
create temp table _acl on commit drop as select proname, proacl::text as acl, proowner, prosecdef, provolatile, proconfig from pg_proc where proname in ('club_excepciones__nucleo', 'club_reporte_mes__nucleo', 'club_excepcion_resolver__nucleo');

-- @@331@@

create function pg_temp.mot(p_k text, p_cuando text default 'despues') returns text language sql stable as $f$
  select coalesce((select string_agg(x, ' ' order by x) from jsonb_array_elements_text(l.detalle->'motivos') x), '')
         || case when l.detalle ? 'revisada_por_app' then ' APP' else '' end || case when l.resuelta then ' RES' else ' ABIERTA' end
    from _l l where l.cuando = p_cuando and l.tipo = 'TARJETA_MANUAL' and l.ref = pg_temp.k(p_k)::text $f$;
create function pg_temp.es(p_caso text, p_k text, p_esp text) returns void language sql as $f$
  select pg_temp.r(p_caso, coalesce(pg_temp.mot(p_k), 'NO ESTÁ') = p_esp, coalesce(pg_temp.mot(p_k), 'NO ESTÁ')) $f$;
select pg_temp.leer('despues');

-- ── A. cada motivo ──
select pg_temp.es('A1 cerrada, con descuento y sin nada raro: la app', 'BIEN', ' APP RES');
select pg_temp.es('A2 sin descuento', 'SINDESC', 'sin_descuento ABIERTA');
select pg_temp.es('A3 anulada', 'ANULADA', 'factura_anulada ABIERTA');
select pg_temp.es('A4 sin factura', 'SINFAC', 'sin_factura ABIERTA');
select pg_temp.es('A5 más personas que la mesa', 'DEMAS', 'personas_de_mas ABIERTA');
select pg_temp.es('A6 en R: falta el cierre', 'ENR', 'falta_cierre ABIERTA');
select pg_temp.es('A7 cuenta abierta', 'ABIERTA', 'falta_cierre ABIERTA');
select pg_temp.es('A8 sin dato de personas', 'SINPAX', 'mesa_sin_dato ABIERTA');
select pg_temp.es('A9 sin dato de descuento', 'DESCNULO', 'descuento_sin_dato ABIERTA');
select pg_temp.es('A10 factura elegida en caja, bien', 'FACBIEN', ' APP RES');
select pg_temp.es('A11 factura elegida en caja, anulada', 'FACANUL', 'factura_anulada ABIERTA');
select pg_temp.es('A12 tipeada, bien', 'TIPEADA', ' APP RES');
select pg_temp.es('A13 tipeada, anulada', 'TIPANUL', 'factura_anulada ABIERTA');
select pg_temp.es('A14 cuenta dividida con descuento en una', 'DIVIDIDA', ' APP RES');
select pg_temp.es('A15 dos anfitriones suman juntos (1)', 'DOS1', 'personas_de_mas ABIERTA');
select pg_temp.es('A16 dos anfitriones suman juntos (2)', 'DOS2', 'personas_de_mas ABIERTA');
select pg_temp.es('A17 anulada y rehecha con el mismo pedido', 'REHECHA', 'factura_anulada ABIERTA');
select pg_temp.es('A18 el mismo pedido anulado otro día no cuenta', 'OTRODIA', ' APP RES');
select pg_temp.es('A19 factura elegida a mano por gerencia', 'AMANO', ' APP RES');
select pg_temp.es('A20 dos motivos a la vez', 'COMBO', 'personas_de_mas sin_descuento ABIERTA');
select pg_temp.es('A21 no se pudo leer', 'ROTA', 'no_se_pudo_leer ABIERTA');
select pg_temp.es('A22 sin pedido ni factura', 'SINDATOS', 'sin_factura ABIERTA');
select pg_temp.es('H1 pedido y factura dividida, mismo anfitrión: 4 + 2 en una mesa de 4 (por el pedido)', 'PEDFAC1', 'personas_de_mas ABIERTA');
select pg_temp.es('H2 ídem (por la factura)', 'PEDFAC2', 'personas_de_mas ABIERTA');
select pg_temp.es('H3 ídem, anfitriones distintos (por el pedido)', 'OTRANF1', 'personas_de_mas ABIERTA');
select pg_temp.es('H4 ídem, anfitriones distintos (por la factura, que además no tiene descuento)', 'OTRANF2', 'personas_de_mas sin_descuento ABIERTA');
select pg_temp.r('H5 comparten la mesa y entran: 2 + 2 en 4', pg_temp.mot('CABEN1') = ' APP RES' and pg_temp.mot('CABEN2') = ' APP RES', pg_temp.mot('CABEN1') || pg_temp.mot('CABEN2'));
select pg_temp.r('H6 tres que se ven a través del pedido: las tres', pg_temp.mot('TRES1') = 'personas_de_mas ABIERTA' and pg_temp.mot('TRES2') = 'personas_de_mas ABIERTA' and pg_temp.mot('TRES3') = 'personas_de_mas ABIERTA', concat_ws('/', pg_temp.mot('TRES1'), pg_temp.mot('TRES2'), pg_temp.mot('TRES3')));
select pg_temp.es('H7 las dos fuentes de personas no se suman', 'MIXTA', 'personas_de_mas ABIERTA');
select pg_temp.r('H8 cruzada a mano con una factura que ya tenía tarjeta: las dos', pg_temp.mot('MANO1') = 'personas_de_mas ABIERTA' and pg_temp.mot('MANO2') = 'personas_de_mas ABIERTA', concat_ws('/', pg_temp.mot('MANO1'), pg_temp.mot('MANO2')));
select pg_temp.es('J1 15 %', 'QUINCE', 'descuento_no_es_10 ABIERTA');
select pg_temp.es('J2 1,2 %', 'UNO', 'descuento_no_es_10 ABIERTA');
select pg_temp.es('J3 9,7 %: redondea a 10', 'REDONDEA', ' APP RES');
select pg_temp.es('J4 10,6 %: no', 'PASADO', 'descuento_no_es_10 ABIERTA');
select pg_temp.es('J5 dividida, una con 10 y otra con 15', 'DIVQUINCE', 'descuento_no_es_10 ABIERTA');
select pg_temp.es('J6 dividida, una con 10 y otra sin el dato', 'DIVNULO', 'descuento_sin_dato ABIERTA');
select pg_temp.es('J7 sin el total no se sabe el %', 'SINTOTAL', 'descuento_sin_dato ABIERTA');
select pg_temp.es('J8 con servicio e IVA', 'CONIVA', ' APP RES');
select pg_temp.es('L1 trabada en R hace dos días: ya no espera el cierre', 'TRABADA', 'sin_factura ABIERTA');
select pg_temp.r('A23 ninguna sin motivo queda abierta, ninguna con motivo la da por buena la app',
  not exists (select 1 from _l where cuando = 'despues' and tipo = 'TARJETA_MANUAL' and not resuelta and jsonb_array_length(detalle->'motivos') = 0)
  and not exists (select 1 from _l where cuando = 'despues' and tipo = 'TARJETA_MANUAL' and detalle ? 'revisada_por_app' and jsonb_array_length(detalle->'motivos') > 0));

-- ── B. quién la dio por buena ──
select pg_temp.r('B1 lo dice: la app, no una persona; sin fecha ni nombre', (select nota like 'La dio por buena la app, no una persona%' and resuelta_en is null and not detalle ? 'resuelta_por' from _l where cuando = 'despues' and ref = pg_temp.k('BIEN')::text));
select pg_temp.r('B2 si la revisó alguien, manda la persona', (select resuelta and nota = 'la vi yo' and detalle->>'resuelta_por' = 'Ficticio MA' and not detalle ? 'revisada_por_app' from _l where cuando = 'despues' and ref = pg_temp.k('PERSONA')::text));
select pg_temp.r('B3 trae las personas de la mesa y de la visita', (select (detalle->>'mesa_personas')::int = 4 and (detalle->>'visita_personas')::int = 5 from _l where cuando = 'despues' and ref = pg_temp.k('DOS1')::text));
update public.pos_ndf_tickets set estado = 'X' where numero_factura = '9331001' and local = 'p331a';
update public.pos_ndf_tickets set descuento_crc = 0 where numero_factura = '9331010' and local = 'p331a';
update public.pos_ndf_tickets set estado = 'C' where numero_factura = '9331006' and local = 'p331a';
select pg_temp.leer('despues');
select pg_temp.es('B4 se anula después: vuelve a aparecer', 'BIEN', 'factura_anulada ABIERTA');
select pg_temp.es('B5 le sacan el descuento después: vuelve a aparecer', 'FACBIEN', 'sin_descuento ABIERTA');
select pg_temp.es('B6 la que esperaba el cierre cierra bien: sale sola', 'ENR', ' APP RES');
update public.pos_ndf_tickets set estado = 'C' where numero_factura = '9331001' and local = 'p331a';
update public.pos_ndf_tickets set descuento_crc = 1000 where numero_factura = '9331010' and local = 'p331a';
update public.pos_ndf_tickets set estado = 'R' where numero_factura = '9331006' and local = 'p331a';
select pg_temp.leer('despues');

-- ── C. las viejas ──
select pg_temp.r('C1 rara de 60 días: sigue en la pantalla de 30', pg_temp.mot('VIEJARARA') = 'sin_descuento ABIERTA' and (select (detalle->>'fuera_del_periodo')::boolean from _l where cuando = 'despues' and ref = pg_temp.k('VIEJARARA')::text), pg_temp.mot('VIEJARARA'));
select pg_temp.r('C2 buena de 60 días y resuelta de 60 días: no se suman', pg_temp.mot('VIEJABIEN') is null and pg_temp.mot('VIEJARESUELTA') is null);
select pg_temp.r('C3 rara de 200 días: también', pg_temp.mot('MUYVIEJA') = 'sin_descuento ABIERTA');
select pg_temp.r('C4 antes de la 331 esas dos no salían', pg_temp.mot('VIEJARARA', 'antes') is null and pg_temp.mot('MUYVIEJA', 'antes') is null);
select pg_temp.leer('pasado', 100, 50);
select pg_temp.r('C5 mirando un período viejo, las raras de ahora siguen', pg_temp.mot('SINDESC', 'pasado') = 'sin_descuento ABIERTA' and pg_temp.mot('VIEJABIEN', 'pasado') = ' APP RES' and pg_temp.mot('BIEN', 'pasado') is null);
select pg_temp.r('C6 las del período no dicen «de otra fecha»', (select not bool_or((detalle->>'fuera_del_periodo')::boolean) from _l where cuando = 'despues' and tipo = 'TARJETA_MANUAL' and fecha >= pg_temp.h(30)));
select pg_temp.r('C7 cada tarjeta sale una sola vez', (select count(*) = count(distinct ref) from _l where cuando = 'despues' and tipo = 'TARJETA_MANUAL'));

-- ── D. lo demás no cambia ──
select pg_temp.r('D1 las otras excepciones, idénticas', (select count(*) > 0 from _l where cuando = 'antes' and tipo = 'DESCUENTO_SIN_RESPALDO') and not exists (
  (select tipo, ref, fecha, factura, certeza, detalle, resuelta, nota, resuelta_en from _l where cuando = 'antes' and tipo <> 'TARJETA_MANUAL' and ref not like 'config:%'
   except select tipo, ref, fecha, factura, certeza, detalle, resuelta, nota, resuelta_en from _l where cuando = 'despues' and tipo <> 'TARJETA_MANUAL')
  union all
  (select tipo, ref, fecha, factura, certeza, detalle, resuelta, nota, resuelta_en from _l where cuando = 'despues' and tipo <> 'TARJETA_MANUAL' and ref not like 'config:%'
   except select tipo, ref, fecha, factura, certeza, detalle, resuelta, nota, resuelta_en from _l where cuando = 'antes' and tipo <> 'TARJETA_MANUAL')));
select pg_temp.r('D2 de las tarjetas viejas que salían no se pierde ninguna ni cambia lo que decía', not exists (
  select 1 from _l a where a.cuando = 'antes' and a.tipo = 'TARJETA_MANUAL' and not exists (
    select 1 from _l d where d.cuando = 'despues' and d.tipo = a.tipo and d.ref = a.ref and d.fecha = a.fecha and d.factura is not distinct from a.factura and d.detalle @> a.detalle)));
select pg_temp.r('D3 el número del Inicio = abiertas de la lista', (pg_temp.como('MA', 'select public.club_excepciones_abiertas(30, ''p331a'') n')->0->>'n')::int
  = (select count(*) from _l where cuando = 'despues' and not resuelta and not (tipo = 'DESCUENTO_SIN_RESPALDO' and detalle->>'clasificacion' is not null)));
select pg_temp.r('D4 reporte de un mes viejo: solo lo de ese mes, y lo de la app aparte', (
  select (v.c->>'revisadas_por_app')::int = (select count(*) from _k join public.club_movimientos m on m.id = _k.id where k = 'VIEJABIEN')
     and (v.c->'por_tipo'->>'TARJETA_MANUAL')::int = (select count(*) from _k join public.club_movimientos m on m.id = _k.id where k in ('VIEJARARA')
                                                         or (k = 'SINDATOS' and date_trunc('month', m.fecha_visita at time zone 'America/Costa_Rica') = date_trunc('month', pg_temp.hoy() - 60)))
     and (v.c->>'resueltas')::int = 1
    from (select pg_temp.mes(pg_temp.hoy() - 60)->'calidad' as c) v), (pg_temp.mes(pg_temp.hoy() - 60)->'calidad')::text);
select pg_temp.r('D5 el resto del reporte, igual', (select rep - 'calidad' = pg_temp.mes(pg_temp.hoy() - 60) - 'calidad' from _s));

-- ── E. permisos ──
create function pg_temp.lee(p_k text, p_loc text default 'p331a') returns jsonb language sql as $f$
  select pg_temp.como(p_k, format('select * from public.club_excepciones(%L, %L, %L, ''TARJETA_MANUAL'')', pg_temp.hoy() - 30, pg_temp.hoy(), p_loc)) $f$;
select pg_temp.r('E1 ' || k || ' no lee', pg_temp.lee(k)->>'error' like '42501:%', pg_temp.lee(k)::text) from (values ('CA'),('CO'),('SA'),('IN'),('ANON')) x(k);
select pg_temp.r('E2 el manager de otro local no lee este', pg_temp.lee('MB') ? 'error', left(pg_temp.lee('MB')::text, 200));
select pg_temp.r('E3 manager y owner leen lo mismo', jsonb_array_length(pg_temp.lee('MA')) > 10 and pg_temp.lee('MA') = pg_temp.lee('OW'));
select pg_temp.r('E4 cada local, lo suyo', not (pg_temp.lee('MA')::text like '%' || pg_temp.k('OTROLOCAL') || '%') and jsonb_array_length(pg_temp.lee('MB', 'p331b')) = 1);
select pg_temp.r('E5 la función interna no la llama nadie: ' || k, pg_temp.como(k, format('select public._club_tarjeta_vieja_estado(%L)', pg_temp.k('BIEN')))->>'error' like '42501:%') from (values ('OW'),('MA'),('CA'),('ANON')) x(k);
select pg_temp.r('E7 la otra interna tampoco: ' || k, pg_temp.como(k, format('select public._club_movimiento_facturas(%L)', pg_temp.k('BIEN')))->>'error' like '42501:%') from (values ('OW'),('ANON')) x(k);
select pg_temp.r('E6 permisos, dueño y atributos de las tres editadas, iguales', not exists (
  select 1 from _acl a join pg_proc p on p.proname = a.proname where (p.proacl::text, p.proowner, p.prosecdef, p.provolatile, p.proconfig) is distinct from (a.acl, a.proowner, a.prosecdef, a.provolatile, a.proconfig)));

-- ── F. resolver: las mismas reglas ──
select pg_temp.tk('9331095', pg_temp.h(150), '195', '95', 0, 4); select pg_temp.tv('MIA', pg_temp.h(150), 'pedido', '195', '95', 2, 'R1', 'p331a', 'MA');
create function pg_temp.res(p_quien text, p_k text) returns jsonb language sql as $f$
  select pg_temp.como(p_quien, format('select public.club_excepcion_resolver(''TARJETA_MANUAL'', %L, ''nota ficticia'', ''p331a'') ok', pg_temp.k(p_k))) $f$;
select pg_temp.r('F1 quien la cargó no la resuelve', pg_temp.res('MA', 'MIA')->>'error' like 'P0001:No podés resolver%');
select pg_temp.r('F2 caja no resuelve', pg_temp.res('CA', 'SINDESC')->>'error' like '42501:%');
select pg_temp.r('F3 otro manager sí, aunque tenga más de 120 días', pg_temp.res('M2', 'MIA')->0->>'ok' = 'true' and pg_temp.res('M2', 'MUYVIEJA')->0->>'ok' = 'true');
select pg_temp.r('L2 mientras falta el cierre no la resuelve nadie', pg_temp.res('M2', 'ENR2')->>'error' like 'P0001:La factura todavía no está cerrada%' and pg_temp.res('OW', 'ENR2')->>'error' like 'P0001:La factura todavía no está cerrada%', pg_temp.res('OW', 'ENR2')::text);
update public.pos_ndf_tickets set estado = 'X' where numero_factura = '9331091' and local = 'p331a';
select pg_temp.leer('despues');
select pg_temp.es('L3 se anuló antes de cerrar: está, con su motivo', 'ENR2', 'factura_anulada ABIERTA');
select pg_temp.r('L4 y ahora sí se resuelve', pg_temp.res('M2', 'ENR2')->0->>'ok' = 'true' and pg_temp.res('M2', 'TRABADA')->0->>'ok' = 'true');
update public.pos_ndf_tickets set estado = 'X' where numero_factura = '9331036' and local = 'p331a';
select pg_temp.leer('despues');
select pg_temp.r('L5 lo que resolvió una persona no reaparece', pg_temp.mot('PERSONA') = 'factura_anulada RES' and pg_temp.mot('ENR2') = 'factura_anulada RES', pg_temp.mot('PERSONA'));
select pg_temp.r('F4 resuelta por una persona: sale de la lista de pendientes', pg_temp.mot('MUYVIEJA') is null and pg_temp.mot('MIA') is null);

-- ── G. solo lectura ──
select pg_temp.r('G1 ni movimientos, ni saldos, ni caja', (select s.caja = (select count(*) from public.cash_movements)
  and s.mov = (select md5(string_agg(m::text, '|' order by m.id)) from public.club_movimientos m where m.id <> pg_temp.k('MIA')) from _s s));
select pg_temp.r('G2 las dos lecturas nuevas son STABLE', (select bool_and(provolatile = 's') from pg_proc where proname in ('club_excepciones__nucleo', '_club_tarjeta_vieja_estado')));

do $fin$
declare v text;
begin
  select string_agg(caso || coalesce(' [' || detalle || ']', ''), E'\n' order by n) into v from _r where not ok;
  if v is not null then raise exception '331-FALLAN % de %: %', (select count(*) from _r where not ok), (select count(*) from _r), v; end if;
  raise exception '331-OK % casos', (select count(*) from _r);
end $fin$;
rollback;
