-- 273_pruebas · cruce foto ↔ FE con el MONTO DEL PAGO como respaldo del total leído (mig 273). Transacción que termina
-- en ROLLBACK: no deja nada.
-- LOCAL FICTICIO 'prueba-273a', cédulas con patrón obvio (3101000273NN), «Proveedor de prueba 273-N», usuario y montos
-- inventados. Necesita una base CON la 260 y SIN la 273 (staging, o un Postgres 16 local armado con
-- `HASTA=259 bash scripts/sql/local_armar_base.sh <base>` + `alter table suppliers add column cedula text` + la 260: R38).
-- Se arma y se corre con scripts/sql/273_pruebas.py (--armar [--sin-vuelta] [--conector] | --psql "<conexión>" [--mutar todas | X]).
-- Nunca contra PROD. MARCADORES (los llena el .py): la 273 (rota a propósito con --mutar) · la 273 y su vuelta atrás como
-- texto (casos 90–92).
-- Corte RELATIVO a hoy (T = hace 40 días, 00:00 CR), moviendo fe_ajustes (como la 260).
-- Casos: A foto sin total · B total mal leído · C la foto ya calza (y otra FE con el monto del pago no se la roba) ·
-- D dos candidatas por el pago (ambigüedad) · E pago compartido por dos fotos (sin respaldo) · G pago rechazado (sin
-- respaldo) · H margen sin relajar · K clave + total vacío · M cruce a mano · U dólares (y pago mixto sin respaldo) ·
-- Q pago en dólares con foto leída en colones (ronda 2) · W pago de un grupo 207/211 (ronda 2) · R total legible que no
-- calza → «conciliada por monto del pago · revisar foto» (ronda 2) · N foto de dos facturas · T no egreso · X revisar_foto
-- solo en conciliada · V/V2/V3 factura con pago de grupo (pendiente de la 272): sin segundo pago (ronda 3) ·
-- Z nada cambia donde la foto calza · P permisos · I5 · 90–92 guarda, huella y vuelta atrás.
begin;
set local check_function_bodies = off;
do $esquema273$
begin
  if (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_conciliacion(text,integer)'::regprocedure)
     is distinct from '5f3756776e1fb7224cb1a120dc608e17' then
    raise exception '273_pruebas: fe_conciliacion no es la de la 260 (¿la 273 ya está aplicada?)';
  end if;
end
$esquema273$;
create temp table _r273 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r273 to public;
grant usage on sequence _r273_n_seq to public;
create temp table _j273 (k text primary key, v jsonb) on commit drop;
grant all on _j273 to public;
create temp table _id273 (k text primary key, id uuid) on commit drop;
grant all on _id273 to public;
create temp table _t273 (k text primary key, v text) on commit drop;
grant all on _t273 to public;

create temp table _c273 on commit drop as
select '00000000-0000-4000-8273-0000000000b1'::uuid as owner_id;
grant select on _c273 to public;
insert into public.locations (id, name, is_active) values ('prueba-273a', 'Local de prueba 273a', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select owner_id, '{"full_name":"Ficticio 273"}'::jsonb from _c273;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c273 c where p.id = c.owner_id;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id273 where _id273.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(40) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(40) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011226' || '310100027300' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000273' || lpad(n::text, 2, '0') $$;
-- proveedor de la Bandeja con su cédula (la 231/245 dejan UNA por proveedor y el vínculo derivado)
create function pg_temp.prov(k text, n integer) returns uuid language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8273-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) values (i, 'Proveedor de prueba 273-' || n, pg_temp.ced(n));
  perform set_config('satori.proveedor_231', '', true);
  insert into _id273 values (k, i);
  return i;
end $$;
-- comprobante leído «ok» con UNA línea
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, total numeric, moneda text default 'CRC',
                           clave text default null) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, recibido_en)
  values ('prueba-273a', coalesce(clave, pg_temp.clave(n)), 'factura', '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 273-' || emisor, moneda, 1, total, 0, total, 'prueba-273/' || n || '.xml', md5('273-' || n) || md5('273b-' || n),
          'ok', 'prueba-273', emision)
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', 'C' || n, 'Renglón de prueba 273-' || n, 1, 'Unid', null, total, total, total, 0, total);
  insert into _id273 values (k, i);
  return i;
end $$;
-- pago en Caja (egreso del proveedor) con su monto
create function pg_temp.pago(k text, crc numeric, cuando timestamptz, sup uuid, usd numeric default 0, estado text default 'pendiente',
                             tipo text default 'egreso_mercaderia')
returns uuid language plpgsql as $$
declare m uuid;
begin
  -- ronda 2: status va como literal (%L): en staging y prod es text; en la base local armada desde las migraciones puede
  -- ser el enum movement_status. Un literal sin tipo entra en los dos (antes: cast a public.movement_status)
  execute format('insert into public.cash_movements (created_by, movement_type, amount_crc, amount_usd, description, status, location_id, created_at, supplier_id)
                  select c.owner_id, %L, $1, $2, $3, %L, ''prueba-273a'', $4, $5 from _c273 c returning id', tipo, estado)
    into m using crc, usd, 'Prueba 273 ' || k, cuando, sup;
  insert into _id273 values (k, m);
  return m;
end $$;
-- foto de la Bandeja ligada a un pago: total LEÍDO (null = sin total legible), moneda leída y clave opcional
create function pg_temp.foto(k text, total numeric, mov uuid, cuando timestamptz, clave text default null, moneda text default 'CRC')
returns uuid language plpgsql as $$
declare d uuid;
begin
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-273/' || k || '.jpg', md5('foto-273-' || k), null, 'factura',
          jsonb_build_object('tipo', 'factura', 'moneda', moneda, 'total', total, 'clave_fe', clave),
          'procesado', mov, cuando)
  returning id into d;
  insert into _id273 values (k, d);
  return d;
end $$;
-- ronda 3: foto con DOS facturas (raw_json.documentos), las dos sin total
create function pg_temp.foto2(k text, mov uuid, cuando timestamptz)
returns uuid language plpgsql as $$
declare d uuid;
begin
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-273/' || k || '.jpg', md5('foto-273-' || k), null, 'factura',
          jsonb_build_object('documentos', jsonb_build_array(jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', null),
                                                             jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', null))),
          'procesado', mov, cuando)
  returning id into d;
  insert into _id273 values (k, d);
  return d;
end $$;
-- ronda 3: pago de grupo vigente para una factura (como el pendiente que genera la 272: origen fe_servicio_272; si el
-- check de origen de esta base no lo conoce, sin origen: la regla mira cualquier grupo vigente)
create function pg_temp.grupo(mov uuid, comp uuid) returns void language plpgsql as $$
begin
  begin
    insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, origen)
    select mov, comp, 'prueba-273a', c.owner_id, 'owner', 'fe_servicio_272' from _c273 c;
  exception when check_violation then
    insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol)
    select mov, comp, 'prueba-273a', c.owner_id, 'owner' from _c273 c;
  end;
end $$;
create function pg_temp.ver(u uuid, q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate || ' ' || sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function pg_temp.leer(k text) returns text language plpgsql as $$
declare t text := pg_temp.ver((select owner_id from _c273), 'select public.fe_conciliacion(''prueba-273a'', 120)::text');
begin
  insert into _j273 values (k, case when t like '{%' then t::jsonb end) on conflict on constraint _j273_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j273 where _j273.k = $1 $$;
create function pg_temp.cj(k text, comp text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'comprobantes') x where x ->> 'id' = pg_temp.id(comp)::text $$;
create function pg_temp.rj(k text, doc text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'recepciones') x where x ->> 'document_id' = pg_temp.id(doc)::text $$;
-- «estado/foto/fuente»: estado de la factura, qué recepción tomó y de dónde salió el monto
create function pg_temp.e(k text, comp text) returns text language sql as
$$ select coalesce(pg_temp.cj($1, $2) ->> 'estado', 'AUSENTE') || '/' ||
          coalesce((select i.k from _id273 i where i.id::text = pg_temp.cj($1, $2) ->> 'document_id'), '-') || '/' ||
          coalesce(pg_temp.cj($1, $2) ->> 'monto_fuente', '-') $$;
create function pg_temp.elegir(k text, comp text, doc text) returns text language plpgsql as $$
declare r text := pg_temp.ver((select owner_id from _c273),
                              format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id(comp), pg_temp.id(doc)));
begin
  insert into _t273 values (k, r) on conflict on constraint _t273_pkey do update set v = excluded.v;
  return r;
end $$;
create function pg_temp.r(k text) returns text language sql as $$ select v from _t273 where _t273.k = $1 $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r273 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (cada caso con su proveedor: no se cruzan entre sí) ───────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t(), cruce_exacta_auto = false;
-- A · foto SIN total legible; el pago del cajero = la FE
select pg_temp.prov('s1', 1);
select pg_temp.fe('f1', 1, 1, pg_temp.tt(30), 10000);
select pg_temp.foto('r1', null, pg_temp.pago('m1', 10000, pg_temp.tt(30), pg_temp.id('s1')), pg_temp.tt(30));
-- B · total MAL leído (un cero de más); el pago = la FE (dentro del margen: 1 % o ₡100)
select pg_temp.prov('s2', 2);
select pg_temp.fe('f2', 2, 2, pg_temp.tt(30), 20000);
select pg_temp.foto('r2', 200000, pg_temp.pago('m2', 20050, pg_temp.tt(31), pg_temp.id('s2')), pg_temp.tt(31));
-- C · la foto YA calza por su total (30000); el pago es otro monto (31500) y hay OTRA FE del mismo proveedor por 31500
select pg_temp.prov('s3', 3);
select pg_temp.fe('f3', 3, 3, pg_temp.tt(30), 30000);
select pg_temp.fe('f3b', 31, 3, pg_temp.tt(30), 31500);
select pg_temp.foto('r3', 30000, pg_temp.pago('m3', 31500, pg_temp.tt(30), pg_temp.id('s3')), pg_temp.tt(30));
-- D · dos fotos sin total, sus dos pagos calzan con la MISMA FE (el proveedor entrega todos los días)
select pg_temp.prov('s4', 4);
select pg_temp.fe('f4', 4, 4, pg_temp.tt(30), 40000);
select pg_temp.foto('r4a', null, pg_temp.pago('m4a', 40000, pg_temp.tt(29), pg_temp.id('s4')), pg_temp.tt(29));
select pg_temp.foto('r4b', null, pg_temp.pago('m4b', 40000, pg_temp.tt(31), pg_temp.id('s4')), pg_temp.tt(31));
-- E · UN pago ligado a DOS fotos sin total: el monto del pago no es el de ninguna (sin respaldo)
select pg_temp.prov('s5', 5);
select pg_temp.fe('f5', 5, 5, pg_temp.tt(30), 50000);
select pg_temp.pago('m5', 50000, pg_temp.tt(30), pg_temp.id('s5'));
select pg_temp.foto('r5a', null, pg_temp.id('m5'), pg_temp.tt(30));
select pg_temp.foto('r5b', null, pg_temp.id('m5'), pg_temp.tt(30));
-- G · pago RECHAZADO: sin respaldo
select pg_temp.prov('s6', 6);
select pg_temp.fe('f6', 6, 6, pg_temp.tt(30), 60000);
select pg_temp.foto('r6', null, pg_temp.pago('m6', 60000, pg_temp.tt(30), pg_temp.id('s6'), 0, 'rechazado'), pg_temp.tt(30));
-- H · el pago se pasa del margen (1 % de 70000 = 700): no se relaja
select pg_temp.prov('s7', 7);
select pg_temp.fe('f7', 7, 7, pg_temp.tt(30), 70000);
select pg_temp.foto('r7', null, pg_temp.pago('m7', 70800, pg_temp.tt(30), pg_temp.id('s7')), pg_temp.tt(30));
-- K · la foto trae la CLAVE de la FE pero no el total: la pareja es por clave; el estado, con el monto del pago
select pg_temp.prov('s8', 8);
select pg_temp.fe('f8', 8, 8, pg_temp.tt(30), 80000);
select pg_temp.foto('r8', null, pg_temp.pago('m8', 80000, pg_temp.tt(30), pg_temp.id('s8')), pg_temp.tt(30), pg_temp.clave(8));
-- M · cruce a mano de una foto con el total mal leído (8 en vez de 90000); el pago calza
select pg_temp.prov('s9', 9);
select pg_temp.fe('f9', 9, 9, pg_temp.tt(30), 90000);
select pg_temp.foto('r9', 8, pg_temp.pago('m9', 90000, pg_temp.tt(30), pg_temp.id('s9')), pg_temp.tt(30));
select pg_temp.fe('f9b', 91, 9, pg_temp.tt(30), 90000);   -- otra FE del proveedor por lo mismo: la foto tomada a mano no se le ofrece
-- U · dólares: FE USD 120, pago en amount_usd 120, foto sin total → respaldo; y un pago MIXTO (colones y dólares) sin respaldo
select pg_temp.prov('s10', 10);
select pg_temp.fe('f10', 10, 10, pg_temp.tt(30), 120, 'USD');
select pg_temp.foto('r10', null, pg_temp.pago('m10', 0, pg_temp.tt(30), pg_temp.id('s10'), 120), pg_temp.tt(30), null, 'USD');
select pg_temp.prov('s11', 11);
select pg_temp.fe('f11', 11, 11, pg_temp.tt(30), 130, 'USD');
select pg_temp.foto('r11', null, pg_temp.pago('m11', 5000, pg_temp.tt(30), pg_temp.id('s11'), 130), pg_temp.tt(30), null, 'USD');
-- Q · (ronda 2, moneda) FE en USD 140; el pago en dólares 140; la foto SIN total y leída en COLONES (moneda por defecto).
-- _fe_cruce_aplicar rechaza esa pareja («otra moneda»): la 273 no la puede proponer
select pg_temp.prov('s14', 14);
select pg_temp.fe('f14', 14, 14, pg_temp.tt(30), 140, 'USD');
select pg_temp.foto('r14', null, pg_temp.pago('m14', 0, pg_temp.tt(30), pg_temp.id('s14'), 140), pg_temp.tt(30), null, 'CRC');
-- Q2 · lo mismo con la CLAVE de la FE en la foto: la pareja es por clave (como siempre), pero sin respaldo del pago
select pg_temp.prov('s16', 16);
select pg_temp.fe('f16', 16, 16, pg_temp.tt(30), 160, 'USD');
select pg_temp.foto('r16', null, pg_temp.pago('m16', 0, pg_temp.tt(30), pg_temp.id('s16'), 160), pg_temp.tt(30), pg_temp.clave(16), 'CRC');
-- W · (ronda 2, grupos) la foto sin total; su pago (= la FE) es de un grupo 207/211 vigente que paga OTRA factura: sin respaldo
select pg_temp.prov('s15', 15);
select pg_temp.fe('f15', 15, 15, pg_temp.tt(30), 17000);
select pg_temp.fe('f15g', 151, 15, pg_temp.tt(20), 9000);
select pg_temp.foto('r15', null, pg_temp.pago('m15', 17000, pg_temp.tt(30), pg_temp.id('s15')), pg_temp.tt(30));
insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol)
select pg_temp.id('m15'), pg_temp.id('f15g'), 'prueba-273a', c.owner_id, 'owner' from _c273 c;
-- N · (ronda 3) foto con DOS facturas sin total; su pago = la FE: sin respaldo (el pago no es el monto de una sola)
select pg_temp.prov('s21', 21);
select pg_temp.fe('f21', 21, 21, pg_temp.tt(30), 21000);
select pg_temp.foto2('r21', pg_temp.pago('m21', 21000, pg_temp.tt(30), pg_temp.id('s21')), pg_temp.tt(30));
-- T · (ronda 3) foto sin total ligada a un movimiento que NO es egreso de mercadería u operativo: sin respaldo
select pg_temp.prov('s22', 22);
select pg_temp.fe('f22', 22, 22, pg_temp.tt(30), 22000);
select pg_temp.foto('r22', null, pg_temp.pago('m22', 22000, pg_temp.tt(30), pg_temp.id('s22'), 0, 'pendiente', 'egreso_personal'), pg_temp.tt(30));
-- X · (ronda 3) «exacta por confirmar» por el monto del pago de una foto con un total legible que no calza (x_rev) y otra
-- foto sin total por el monto del pago dentro del margen: revisar_foto vale SOLO en «conciliada» (acá, false)
select pg_temp.prov('s23', 23);
select pg_temp.fe('f23', 23, 23, pg_temp.tt(30), 23000);
select pg_temp.foto('r23a', 99999, pg_temp.pago('m23a', 23000, pg_temp.tt(30), pg_temp.id('s23')), pg_temp.tt(30));
select pg_temp.foto('r23b', null, pg_temp.pago('m23b', 23060, pg_temp.tt(32), pg_temp.id('s23')), pg_temp.tt(32));
-- V · (ronda 3, doble pago) FE con un pendiente de la 272 (grupo vigente) y una foto sin total de OTRO pago por el mismo
-- monto: no se empareja (sería pagarla dos veces)
select pg_temp.prov('s24', 24);
select pg_temp.fe('f24', 24, 24, pg_temp.tt(30), 24000);
select pg_temp.grupo(pg_temp.pago('m24g', 24000, pg_temp.tt(30), pg_temp.id('s24'), 0, 'pendiente', 'egreso_operativo'), pg_temp.id('f24'));
select pg_temp.foto('r24', null, pg_temp.pago('m24', 24000, pg_temp.tt(31), pg_temp.id('s24')), pg_temp.tt(31));
-- V2 · lo mismo por la regla 2 de siempre: foto con el total = la FE pero de OTRO pago → no se cruza
select pg_temp.prov('s25', 25);
select pg_temp.fe('f25', 25, 25, pg_temp.tt(30), 25000);
select pg_temp.grupo(pg_temp.pago('m25g', 25000, pg_temp.tt(30), pg_temp.id('s25'), 0, 'pendiente', 'egreso_operativo'), pg_temp.id('f25'));
select pg_temp.foto('r25', 25000, pg_temp.pago('m25', 25000, pg_temp.tt(31), pg_temp.id('s25')), pg_temp.tt(31));
-- V3 · la foto de SU pago de grupo, con el total = la FE: se cruza como siempre
select pg_temp.prov('s26', 26);
select pg_temp.fe('f26', 26, 26, pg_temp.tt(30), 26000);
select pg_temp.pago('m26g', 26000, pg_temp.tt(30), pg_temp.id('s26'));
select pg_temp.grupo(pg_temp.id('m26g'), pg_temp.id('f26'));
select pg_temp.foto('r26', 26000, pg_temp.id('m26g'), pg_temp.tt(30));
-- Y · FE que ya tiene su foto por el total + otra foto SIN total cuyo pago calza con ella: no le agrega una rival
select pg_temp.prov('s13', 13);
select pg_temp.fe('f13', 13, 13, pg_temp.tt(30), 15500);
select pg_temp.foto('r13', 15500, pg_temp.pago('m13', 15500, pg_temp.tt(30), pg_temp.id('s13')), pg_temp.tt(30));
select pg_temp.foto('r13b', null, pg_temp.pago('m13b', 15500, pg_temp.tt(31), pg_temp.id('s13')), pg_temp.tt(31));
-- Z · foto que calza por su total, con pago igual (lo de siempre)
select pg_temp.prov('s12', 12);
select pg_temp.fe('f12', 12, 12, pg_temp.tt(30), 15000);
select pg_temp.foto('r12', 15000, pg_temp.pago('m12', 15000, pg_temp.tt(30), pg_temp.id('s12')), pg_temp.tt(30));
create temp table _m273 on commit drop as select count(*) as n, md5(string_agg(m::text, '|' order by m.id)) as h
  from public.cash_movements m where m.location_id = 'prueba-273a';
grant all on _m273 to public;

-- ── antes (la 260) ──
select length(pg_temp.leer('antes'));
select pg_temp.elegir('antes_m', 'f9', 'r9');
select pg_temp.ok('0 ANTES (la 260) el bug existe: sin total o con total mal leído la FE no cruza; con clave y sin total queda «montos distintos»; a mano, «montos distintos»',
  pg_temp.e('antes', 'f1') = 'espera_recepcion/-/-' and pg_temp.e('antes', 'f2') = 'espera_recepcion/-/-'
  and pg_temp.e('antes', 'f8') like 'montos_distintos/r8/%' and pg_temp.e('antes', 'f3') = 'conciliada/r3/-'
  and pg_temp.r('antes_m') like '{%' and pg_temp.leer('antes2') like '{%' and pg_temp.e('antes2', 'f9') like 'montos_distintos/r9/%',
  concat_ws(' · ', pg_temp.e('antes', 'f1'), pg_temp.e('antes', 'f2'), pg_temp.e('antes', 'f8'), pg_temp.e('antes2', 'f9')));

-- ── la 273 ──
-- @@273@@

select length(pg_temp.leer('o1'));

-- ═══ La regla ═════════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('A foto sin total: cruza por el monto del pago (regla 2, cedula_total_fecha, monto_fuente pago, total_recepcion = pago)',
  pg_temp.e('o1', 'f1') = 'conciliada/r1/pago' and pg_temp.cj('o1', 'f1') ->> 'metodo' = 'cedula_total_fecha'
  and (pg_temp.cj('o1', 'f1') ->> 'total_recepcion')::numeric = 10000 and pg_temp.rj('o1', 'r1') ->> 'estado' = 'conciliada'
  and pg_temp.rj('o1', 'r1') ->> 'total' is null,
  pg_temp.e('o1', 'f1'));
select pg_temp.ok('B total mal leído: cruza por el monto del pago (dentro del margen de la FE)',
  pg_temp.e('o1', 'f2') = 'conciliada/r2/pago' and (pg_temp.cj('o1', 'f2') ->> 'diferencia')::numeric = 50, pg_temp.e('o1', 'f2'));
select pg_temp.ok('R (ronda 2) total legible que no calza (B regla 2, M a mano): «conciliada por monto del pago · revisar foto» (revisar_foto y motivo); sin total (A) o por clave sin total (K): conciliada limpia',
  pg_temp.cj('o1', 'f2') ->> 'revisar_foto' = 'true' and pg_temp.cj('o1', 'f2') ->> 'motivo' like '%revisar foto'
  and pg_temp.cj('o1', 'f9') ->> 'revisar_foto' = 'true' and pg_temp.cj('o1', 'f9') ->> 'motivo' like '%revisar foto'
  and pg_temp.cj('o1', 'f1') ->> 'revisar_foto' = 'false' and pg_temp.cj('o1', 'f1') ->> 'motivo' is null
  and pg_temp.cj('o1', 'f8') ->> 'revisar_foto' = 'false' and pg_temp.cj('o1', 'f12') ->> 'revisar_foto' = 'false',
  concat_ws(' · ', pg_temp.cj('o1', 'f2') ->> 'revisar_foto', pg_temp.cj('o1', 'f9') ->> 'revisar_foto', pg_temp.cj('o1', 'f1') ->> 'revisar_foto',
            pg_temp.cj('o1', 'f2') ->> 'motivo'));
select pg_temp.ok('Q (ronda 2) pago en dólares y foto leída en colones: la 273 NO propone la pareja (la FE sigue esperando, sin candidatas); «Es esta recepción» la rechaza por otra moneda, igual que antes; con clave, la pareja sigue y el estado NO sale del pago',
  pg_temp.e('o1', 'f14') = 'espera_recepcion/-/-' and pg_temp.cj('o1', 'f14') -> 'candidatos' = '[]'::jsonb
  and pg_temp.elegir('q_mano', 'f14', 'r14') like '%otra moneda%'
  and pg_temp.e('o1', 'f16') like 'montos_distintos/r16/%' and pg_temp.e('o1', 'f16') not like '%/pago',
  concat_ws(' · ', pg_temp.e('o1', 'f14'), pg_temp.r('q_mano'), pg_temp.e('o1', 'f16')));
select pg_temp.ok('N (ronda 3) foto con dos facturas: su pago no respalda a ninguna',
  pg_temp.e('o1', 'f21') = 'espera_recepcion/-/-' and pg_temp.cj('o1', 'f21') -> 'candidatos' = '[]'::jsonb, pg_temp.e('o1', 'f21'));
select pg_temp.ok('T (ronda 3) un movimiento que no es egreso de mercadería u operativo no respalda',
  pg_temp.e('o1', 'f22') = 'espera_recepcion/-/-', pg_temp.e('o1', 'f22'));
select pg_temp.ok('X (ronda 3) «exacta por confirmar» por el pago con foto de otro total: revisar_foto solo en conciliada (false)',
  pg_temp.e('o1', 'f23') = 'exacta_por_confirmar/r23a/pago' and pg_temp.cj('o1', 'f23') ->> 'revisar_foto' = 'false',
  pg_temp.e('o1', 'f23') || ' · ' || coalesce(pg_temp.cj('o1', 'f23') ->> 'revisar_foto', 'null'));
select pg_temp.ok('V (ronda 3) FE con pendiente de grupo (272): una foto de otro pago no se empareja ni queda como candidata',
  pg_temp.e('o1', 'f24') = 'espera_recepcion/-/-' and pg_temp.cj('o1', 'f24') -> 'candidatos' = '[]'::jsonb
  and pg_temp.cj('o1', 'f24') ->> 'pago_via' = 'grupo' and pg_temp.rj('o1', 'r24') ->> 'comprobante_id' is null,
  pg_temp.e('o1', 'f24') || ' · ' || coalesce(pg_temp.cj('o1', 'f24') ->> 'pago_via', '-'));
select pg_temp.ok('V2 (ronda 3) por la regla 2 tampoco: foto de otro pago con el total de una FE que ya tiene grupo',
  pg_temp.e('o1', 'f25') = 'espera_recepcion/-/-' and pg_temp.rj('o1', 'r25') ->> 'comprobante_id' is null, pg_temp.e('o1', 'f25'));
select pg_temp.ok('V3 (ronda 3) la foto de SU pago de grupo se cruza como siempre',
  pg_temp.e('o1', 'f26') = 'conciliada/r26/foto', pg_temp.e('o1', 'f26'));
select pg_temp.ok('W (ronda 2) el pago de un grupo 207/211 no respalda la foto (la FE sigue esperando)',
  pg_temp.e('o1', 'f15') = 'espera_recepcion/-/-' and pg_temp.cj('o1', 'f15') -> 'candidatos' = '[]'::jsonb, pg_temp.e('o1', 'f15'));
select pg_temp.ok('C la foto ya calza por su total: sigue con su FE por la foto; la otra FE con el monto del pago NO se la lleva ni la vuelve ambigua',
  pg_temp.e('o1', 'f3') = 'conciliada/r3/foto' and pg_temp.e('o1', 'f3b') = 'espera_recepcion/-/-'
  and pg_temp.cj('o1', 'f3b') -> 'candidatos' = '[]'::jsonb,
  pg_temp.e('o1', 'f3') || ' · ' || pg_temp.e('o1', 'f3b'));
select pg_temp.ok('Y una FE que ya calza por la foto no gana una rival por el monto del pago de otra foto',
  pg_temp.e('o1', 'f13') = 'conciliada/r13/foto' and (pg_temp.cj('o1', 'f13') - 'monto_fuente' - 'revisar_foto') = pg_temp.cj('antes', 'f13')
  and pg_temp.rj('o1', 'r13b') ->> 'comprobante_id' is null, pg_temp.e('o1', 'f13'));
select pg_temp.ok('D dos candidatas por el monto del pago: ambigüedad, nadie elige solo (para revisar, 2 candidatas marcadas por_pago)',
  pg_temp.e('o1', 'f4') = 'para_revisar/-/-' and jsonb_array_length(pg_temp.cj('o1', 'f4') -> 'candidatos') = 2
  and (select bool_and((c ->> 'por_pago')::boolean) from jsonb_array_elements(pg_temp.cj('o1', 'f4') -> 'candidatos') c)
  and pg_temp.rj('o1', 'r4a') ->> 'estado' = 'para_revisar',
  pg_temp.e('o1', 'f4') || ' ' || coalesce(pg_temp.cj('o1', 'f4') -> 'candidatos', 'null')::text);
select pg_temp.ok('E un pago ligado a dos fotos no es el monto de ninguna: sin respaldo (la FE sigue esperando)',
  pg_temp.e('o1', 'f5') = 'espera_recepcion/-/-', pg_temp.e('o1', 'f5'));
select pg_temp.ok('G pago rechazado: sin respaldo', pg_temp.e('o1', 'f6') = 'espera_recepcion/-/-', pg_temp.e('o1', 'f6'));
select pg_temp.ok('H el margen no se relaja: un pago 800 arriba de una FE de 70000 (margen 700) no cruza',
  pg_temp.e('o1', 'f7') = 'espera_recepcion/-/-', pg_temp.e('o1', 'f7'));
select pg_temp.ok('K clave sin total: misma pareja (clave), estado conciliada con el monto del pago',
  pg_temp.e('o1', 'f8') = 'conciliada/r8/pago' and pg_temp.cj('o1', 'f8') ->> 'metodo' = 'clave'
  and pg_temp.cj('o1', 'f8') ->> 'motivo' is null, pg_temp.e('o1', 'f8'));
select pg_temp.ok('M cruce a mano con el total mal leído: la decisión manda (misma pareja) y el estado sale del monto del pago',
  pg_temp.e('o1', 'f9') = 'conciliada/r9/pago' and pg_temp.cj('o1', 'f9') ->> 'metodo' = 'manual'
  and pg_temp.e('o1', 'f9b') = 'espera_recepcion/-/-', pg_temp.e('o1', 'f9') || ' · ' || pg_temp.e('o1', 'f9b'));
select pg_temp.ok('U dólares: el pago en dólares respalda una FE en dólares; un pago mixto (colones y dólares) no',
  pg_temp.e('o1', 'f10') = 'conciliada/r10/pago' and pg_temp.e('o1', 'f11') = 'espera_recepcion/-/-',
  pg_temp.e('o1', 'f10') || ' · ' || pg_temp.e('o1', 'f11'));
select pg_temp.ok('Z donde la foto ya calza, nada cambia: misma salida que la 260 salvo la marca monto_fuente = foto',
  (pg_temp.cj('o1', 'f12') - 'monto_fuente' - 'revisar_foto') = pg_temp.cj('antes', 'f12') and pg_temp.cj('o1', 'f12') ->> 'monto_fuente' = 'foto'
  and (pg_temp.cj('o1', 'f3') - 'monto_fuente' - 'revisar_foto') = pg_temp.cj('antes', 'f3')
  and pg_temp.rj('o1', 'r12') = pg_temp.rj('antes', 'r12') and pg_temp.rj('o1', 'r3') = pg_temp.rj('antes', 'r3'),
  pg_temp.e('antes', 'f12') || ' → ' || pg_temp.e('o1', 'f12'));
select pg_temp.ok('Z2 ninguna factura que tenía pareja cambia de pareja',
  not exists (select 1 from jsonb_array_elements(pg_temp.j('antes2') -> 'comprobantes') a
               join jsonb_array_elements(pg_temp.j('o1') -> 'comprobantes') n on n ->> 'id' = a ->> 'id'
              where a ->> 'document_id' is not null and (a ->> 'document_id', a ->> 'indice') is distinct from (n ->> 'document_id', n ->> 'indice')
                and a ->> 'id' <> pg_temp.id('f25')::text));   -- V2: el único cambio buscado (en prod, 0 casos)
select pg_temp.ok('S las notas (no facturas) traen monto_fuente null y el resto de la salida tiene la misma forma',
  (select bool_and(x ? 'monto_fuente' and x ? 'revisar_foto') from jsonb_array_elements(pg_temp.j('o1') -> 'comprobantes') x)
  and (pg_temp.j('o1') - 'comprobantes' - 'recepciones' - 'hoy') = (pg_temp.j('antes') - 'comprobantes' - 'recepciones' - 'hoy'));

-- ═══ P · I5 ════════════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('P fe_conciliacion sigue abierta solo a authenticated (no anon)',
  has_function_privilege('authenticated', 'public.fe_conciliacion(text,integer)', 'execute')
  and not has_function_privilege('anon', 'public.fe_conciliacion(text,integer)', 'execute'));
select pg_temp.ok('I5 cash_movements no cambió (ni filas ni contenido)',
  (select count(*) from public.cash_movements m where m.location_id = 'prueba-273a') = (select n from _m273)
  and (select md5(string_agg(m::text, '|' order by m.id)) from public.cash_movements m where m.location_id = 'prueba-273a') = (select h from _m273));

-- ═══ 90–92. Guarda, huella y vuelta atrás ═════════════════════════════════════════════════════════════════════════
-- @@vuelta_desde@@
do $v90$
declare v text;
begin
  begin
    execute @@273_texto@@;
    v := 'corrió dos veces';
  exception when others then v := sqlerrm;
  end;
  perform pg_temp.ok('90 la guarda frena correr la 273 dos veces (el cuerpo vivo ya no es el de la 260)',
                     v like '273: public.fe_conciliacion no es la de la 260%', v);
end
$v90$;
do $v91$
declare v text; h text;
begin
  begin
    execute @@273_rollback_texto@@;
  exception when others then
    perform pg_temp.ok('91 la vuelta atrás deja el cuerpo exacto de la 260 (md5) y el cruce vuelve a ser el de antes', false, sqlerrm);
    return;
  end;
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into h from pg_proc p where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure;
  perform pg_temp.ok('91 la vuelta atrás deja el cuerpo exacto de la 260 (md5) y el cruce vuelve a ser el de antes',
                     h = '5f3756776e1fb7224cb1a120dc608e17' and pg_temp.leer('rb') like '{%'
                     and pg_temp.e('rb', 'f1') = 'espera_recepcion/-/-' and pg_temp.e('rb', 'f9') like 'montos_distintos/r9/%', h);
  begin
    execute @@273_rollback_texto@@;
    v := 'corrió sin la 273';
  exception when others then v := sqlerrm;
  end;
  perform pg_temp.ok('91b la vuelta atrás sin la 273 aplicada no toca nada (guarda)', v like '273_rollback:%', v);
  begin
    execute @@273_texto@@;
  exception when others then
    perform pg_temp.ok('92 la 273 se vuelve a aplicar sobre la vuelta atrás y el cruce queda igual que la primera vez', false, sqlerrm);
    return;
  end;
  perform pg_temp.ok('92 la 273 se vuelve a aplicar sobre la vuelta atrás y el cruce queda igual que la primera vez',
                     pg_temp.leer('o3') like '{%' and pg_temp.j('o3') -> 'comprobantes' = pg_temp.j('o1') -> 'comprobantes'
                     and pg_temp.j('o3') -> 'recepciones' = pg_temp.j('o1') -> 'recepciones');
end
$v91$;
-- @@vuelta_hasta@@

select n, case when ok then 'ok' else 'FALLA' end, caso, coalesce(detalle, '') from _r273 order by n;
rollback;
