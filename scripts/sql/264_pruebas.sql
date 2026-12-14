-- 264_pruebas · pago ↔ FE exacta 1 a 1 (mig 264). STAGING (ledger 263, SIN la 264) en UNA transacción que termina en
-- ROLLBACK: no deja nada. Nunca contra PROD.
-- Se arma con scripts/sql/264_pruebas.py --armar [--mutar X] (imprime el SQL para el conector).
-- MARCADORES (los llena el .py): la 264 sin begin/commit · las mutaciones (subbloques que se deshacen) · la guarda y
-- la vuelta atrás como texto (casos 90–91).
-- Todo ficticio: local 'prueba-264a', cédulas 3101000264NN, «Proveedor de prueba 264-N», montos inventados, usuarios
-- ficticios (owner y salonero). Corte RELATIVO a hoy (hace 60 días), moviendo fe_ajustes (como la 260).
-- Casos: A el caso del dueño (foto PROFORMA + FE exacta a 1 día, diferencia < ₡1) · B una FE calza con dos pagos y hay
-- otra FE: cada pago con la MÁS CERCANA, sin reutilizar · C dos pagos iguales a la misma distancia: EMPATE (ninguno
-- tiene pareja) · Q dos pagos iguales a distinta distancia: gana el más cercano · R con p_con_cruce trae el cruce · D a 10 días: no · E diferencia de ₡1,50: no · F pago con foto FACTURA (recepción): no entra (manda
-- el cruce por la foto, aunque la foto no calce con la FE) · G FE de OTRO proveedor con el mismo total: no · H rechazado: no · J muchas FE libres (> 14):
-- la exacta igual aparece · K confirmar une (origen exacta_264, pago_via grupo), segunda vez se frena, deshacer la
-- devuelve · L un empate no se confirma · L3 el pago sin pareja tampoco · W1/W2 borde 23:30/00:30 CR de los 7 días ·
-- W130 borde CR de la ventana de 130 días · G1–G3 guarda md5 y ledger (para sin tocar nada; Gm las rompe y muerde) ·
-- P permisos · I5 · 90 guarda · 91 vuelta atrás.
begin;
create temp table _r264 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r264 to public;
grant usage on sequence _r264_n_seq to public;
create temp table _id264 (k text primary key, id uuid) on commit drop;
grant all on _id264 to public;
create temp table _c264 on commit drop as
select '00000000-0000-4000-8264-0000000000b1'::uuid as owner_id, '00000000-0000-4000-8264-0000000000b2'::uuid as sal_id;
grant select on _c264 to public;
insert into public.locations (id, name, is_active) values ('prueba-264a', 'Local de prueba 264a', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select owner_id, '{"full_name":"Ficticio 264"}'::jsonb from _c264;
insert into auth.users (id, raw_user_meta_data) select sal_id, '{"full_name":"Ficticio 264 s"}'::jsonb from _c264;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c264 c where p.id = c.owner_id;
update public.profiles p set role = 'salonero'::public.user_role, is_active = true from _c264 c where p.id = c.sal_id;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id264 where _id264.k = $1 $$;
create function pg_temp.k(i uuid) returns text language sql as $$ select coalesce((select k from _id264 where id = $1), '?') $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.tt(n integer, h integer default 10) returns timestamptz language sql stable as
$$ select (pg_temp.d(n) + make_time(h, 0, 0)) at time zone 'America/Costa_Rica' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000264' || lpad(n::text, 2, '0') $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011226' || '310100026400' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.prov(k text, n integer) returns uuid language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8264-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) values (i, 'Proveedor de prueba 264-' || n, pg_temp.ced(n));
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(n), i, true, now())
    on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  insert into _id264 values (k, i);
  return i;
end $$;
create function pg_temp.fe(k text, n integer, emisor integer, dia integer, total numeric) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, recibido_en)
  values ('prueba-264a', pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), pg_temp.tt(dia, 9), pg_temp.ced(emisor),
          'Proveedor de prueba 264-' || emisor, 'CRC', 1, total, 0, total, 'prueba-264/' || n || '.xml', md5('264-' || n) || md5('264b-' || n),
          'ok', 'prueba-264', pg_temp.tt(dia, 9))
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', 'C' || n, 'Renglón de prueba 264 ' || n, 1, 'Unid', null, total, total, total, 0, total);
  insert into _id264 values (k, i);
  return i;
end $$;
-- pago de Caja del proveedor (con foto opcional: 'proforma' o 'factura'), a las `h` del día `dia`
create function pg_temp.pago(k text, sup text, dia integer, monto numeric, foto text default null, h integer default 10,
                             estado text default 'pendiente', foto_total numeric default null) returns uuid language plpgsql as $$
declare m uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
  select c.owner_id, 'egreso_mercaderia', monto, 'Prueba 264 ' || k, estado, 'prueba-264a', pg_temp.tt(dia, h), pg_temp.id(sup)
    from _c264 c returning id into m;
  if foto is not null then
    insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
    values ('prueba-264/' || k || '.jpg', md5('foto-264-' || k), null, foto,
            jsonb_build_object('tipo', foto, 'moneda', 'CRC', 'total', coalesce(foto_total, monto)), 'procesado', m, pg_temp.tt(dia, h));
  end if;
  insert into _id264 values (k, m);
  return m;
end $$;
create function pg_temp.ver(u uuid, q text) returns text language plpgsql as $$
declare r text;
begin
  if u is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate || ' ' || sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function pg_temp.ow() returns uuid language sql as $$ select owner_id from _c264 $$;
-- «pago→FE» de los pares de la prueba, ordenado (p. ej. «pa→fa pb1→fb1»)
create function pg_temp.pares() returns text language sql as $$
  select coalesce(string_agg(pg_temp.k((x ->> 'movimiento')::uuid) || '→' || pg_temp.k((x ->> 'comprobante')::uuid)
                             || case when x ->> 'tipo' = 'empate' then '~' else '' end, ' '
                             order by pg_temp.k((x ->> 'movimiento')::uuid)), '')
    from jsonb_array_elements(pg_temp.ver(pg_temp.ow(), 'select public.fe_pago_exactas(''prueba-264a'')::text')::jsonb -> 'pares') x
$$;
create function pg_temp.par(mov text) returns text language sql as $$
  select coalesce((select p from regexp_split_to_table(pg_temp.pares(), ' ') p where p like $1 || '→%'), $1 || '→-')
$$;
create function pg_temp.conf(mov text, u uuid default null) returns text language sql as $$
  select pg_temp.ver(coalesce($2, pg_temp.ow()), format('select public.fe_pago_exacta_confirmar(%L)::text', pg_temp.id($1)))
$$;
create function pg_temp.via(comp text) returns text language sql as $$
  select coalesce(x ->> 'pago_via', 'null') || '/' || coalesce(case when x ->> 'pago_movimiento' is not null
                                                                    then pg_temp.k((x ->> 'pago_movimiento')::uuid) end, '-')
    from jsonb_array_elements(pg_temp.ver(pg_temp.ow(), 'select public.fe_conciliacion(''prueba-264a'', 120)::text')::jsonb -> 'comprobantes') x
   where x ->> 'id' = pg_temp.id($1)::text
$$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r264 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.tt(60, 0), cruce_exacta_auto = false;
select pg_temp.prov('s1', 1), pg_temp.prov('s2', 2);
-- A · foto proforma (no es recepción), FE al día siguiente con ₡0,38 de diferencia
select pg_temp.pago('pa', 's1', 10, 4381, 'proforma'), pg_temp.fe('fa', 1, 1, 9, 4380.62);
-- B · fb1 calza con pb1 (0 días) y con pb2 (2 días); fb2 calza con pb2 (1 día) y con pb1 (3 días)
select pg_temp.pago('pb1', 's1', 20, 10000, 'proforma'), pg_temp.pago('pb2', 's1', 18, 10000);
select pg_temp.fe('fb1', 2, 1, 20, 10000), pg_temp.fe('fb2', 3, 1, 17, 10000);
-- C · una FE, dos pagos iguales a 1 día cada uno (uno antes, otro después): EMPATE, no se ofrece pareja a ninguno
select pg_temp.fe('fc', 4, 1, 30, 15000), pg_temp.pago('pc1', 's1', 31, 15000, null, 8), pg_temp.pago('pc2', 's1', 29, 15000, null, 11);
-- D · a 10 días · E · ₡1,50 de diferencia
select pg_temp.pago('pd', 's1', 25, 20000), pg_temp.fe('fd', 5, 1, 15, 20000);
select pg_temp.pago('pe', 's1', 12, 5000), pg_temp.fe('fe', 6, 1, 12, 5001.50);
-- F · el pago tiene foto FACTURA (recepción del cruce): manda el cruce por la foto, no entra acá
select pg_temp.pago('pf', 's1', 14, 7000, 'factura'), pg_temp.fe('ff', 7, 1, 14, 7000);
-- F2 · foto FACTURA con otro total (no cruza con ninguna FE: lejos de todas): la FE queda libre y el pago igual NO entra
select pg_temp.pago('pf2', 's1', 16, 6000, 'factura', 10, 'pendiente', 3000), pg_temp.fe('ff2', 10, 1, 16, 6000);
-- G · FE de OTRO proveedor con el mismo total y día
select pg_temp.pago('pg', 's1', 5, 8000), pg_temp.fe('fg', 8, 2, 5, 8000);
-- H · pago rechazado con FE exacta
select pg_temp.pago('ph', 's1', 6, 9100, null, 10, 'rechazado'), pg_temp.fe('fh', 9, 1, 6, 9100);
-- J · 16 FE libres más del proveedor, ninguna exacta de nadie (montos de 11.111 a 11.126)
select pg_temp.fe('fj' || n, 100 + n, 1, 3 + (n % 20), 11110 + n) from generate_series(1, 16) n;
select pg_temp.pago('pj', 's1', 2, 4444, 'proforma'), pg_temp.fe('fjx', 99, 1, 3, 4444.4);
-- Q · una FE, dos pagos iguales a DISTINTA distancia (0 y 2 días): gana el más cercano; el otro queda sin pareja
select pg_temp.fe('fq', 11, 1, 35, 12000), pg_temp.pago('pq1', 's1', 35, 12000), pg_temp.pago('pq2', 's1', 37, 12000);
-- W · bordes de fecha CR. W1: pago 23:30 CR del día −28 y FE 00:30 CR del día −20 = 8 días CR (en UTC serían 7): sin
-- pareja. W2: pago 23:30 CR del −40 y FE 00:30 CR del −33 = 7 días CR: pareja (borde incluido).
select pg_temp.pago('pw', 's1', 28, 13000), pg_temp.fe('fw', 12, 1, 20, 13000);
select pg_temp.pago('pv', 's1', 40, 13500), pg_temp.fe('fv', 13, 1, 33, 13500);
update public.cash_movements set created_at = (pg_temp.d(28) + time '23:30') at time zone 'America/Costa_Rica' where id = pg_temp.id('pw');
update public.cash_movements set created_at = (pg_temp.d(40) + time '23:30') at time zone 'America/Costa_Rica' where id = pg_temp.id('pv');
update public.fe_comprobantes set fecha_emision = (pg_temp.d(20) + time '00:30') at time zone 'America/Costa_Rica',
       recibido_en = (pg_temp.d(20) + time '00:30') at time zone 'America/Costa_Rica' where id = pg_temp.id('fw');
update public.fe_comprobantes set fecha_emision = (pg_temp.d(33) + time '00:30') at time zone 'America/Costa_Rica',
       recibido_en = (pg_temp.d(33) + time '00:30') at time zone 'America/Costa_Rica' where id = pg_temp.id('fv');
-- W130 · la ventana de 130 días en fecha CR (el cruce real solo trae FE de 120 días: se le pasa un cruce armado a la
-- interna). Pago a las 00:30 CR del día −130 (entra) y a las 23:30 CR del día −131 (no entra), cada uno con su FE.
select pg_temp.pago('p130', 's1', 130, 14100), pg_temp.pago('p131', 's1', 131, 14200);
update public.cash_movements set created_at = (pg_temp.d(130) + time '00:30') at time zone 'America/Costa_Rica' where id = pg_temp.id('p130');
update public.cash_movements set created_at = (pg_temp.d(131) + time '23:30') at time zone 'America/Costa_Rica' where id = pg_temp.id('p131');
insert into _id264 values ('f130', '00000000-0000-4000-8264-0000000f0130'), ('f131', '00000000-0000-4000-8264-0000000f0131');
create function pg_temp.syn() returns text language plpgsql as $$ begin return (
  select coalesce(string_agg(pg_temp.k(x.movimiento) || '→' || pg_temp.k(x.comprobante), ' ' order by pg_temp.k(x.movimiento)), '')
    from public._fe_pago_exactas('prueba-264a', jsonb_build_object('recepciones', '[]'::jsonb, 'comprobantes', jsonb_build_array(
      jsonb_build_object('id', pg_temp.id('f130'), 'tipo', 'factura', 'pago_via', null, 'estado', 'espera_recepcion', 'supplier_id', pg_temp.id('s1'),
                         'location_id', 'prueba-264a', 'moneda', 'CRC', 'esperado', 14100, 'fecha_emision', pg_temp.d(124)),
      jsonb_build_object('id', pg_temp.id('f131'), 'tipo', 'factura', 'pago_via', null, 'estado', 'espera_recepcion', 'supplier_id', pg_temp.id('s1'),
                         'location_id', 'prueba-264a', 'moneda', 'CRC', 'esperado', 14200, 'fecha_emision', pg_temp.d(125))))) x);
end $$;
create temp table _m264 on commit drop as
select count(*) as n, md5(string_agg(m::text, '|' order by m.id)) as h from public.cash_movements m where m.location_id = 'prueba-264a';
grant select on _m264 to public;

-- ═══ Casos (una función: la corre la batería y, de nuevo, cada mutación en un subbloque que se deshace) ═══════════
create function pg_temp.casos() returns table (caso text, ok boolean, detalle text) language plpgsql as $$
declare v text; w text;
begin
  -- A–J · pares
  caso := 'A'; ok := pg_temp.par('pa') = 'pa→fa'; detalle := 'proforma + FE exacta a 1 día (dif < ₡1): pareja · ' || pg_temp.pares(); return next;
  caso := 'B'; ok := pg_temp.par('pb1') = 'pb1→fb1' and pg_temp.par('pb2') = 'pb2→fb2'; detalle := 'una FE de dos pagos: cada pago con la más cercana, sin reutilizar'; return next;
  caso := 'C'; ok := pg_temp.par('pc1') = 'pc1→fc~' and pg_temp.par('pc2') = 'pc2→fc~'; detalle := 'dos pagos iguales a la misma distancia: empate para los dos, sin pareja'; return next;
  caso := 'Q'; ok := pg_temp.par('pq1') = 'pq1→fq' and pg_temp.par('pq2') = 'pq2→-'; detalle := 'dos pagos iguales a distinta distancia: gana el más cercano, la FE no se reutiliza'; return next;
  caso := 'D'; ok := pg_temp.par('pd') = 'pd→-'; detalle := 'a 10 días: sin pareja'; return next;
  caso := 'E'; ok := pg_temp.par('pe') = 'pe→-' and pg_temp.via('fe') = 'null/-'; detalle := 'diferencia de ₡1,50: sin pareja (y la FE sigue libre) · ' || pg_temp.via('fe'); return next;
  caso := 'F'; ok := pg_temp.par('pf') = 'pf→-' and pg_temp.via('ff') = 'recepcion/pf' and pg_temp.par('pf2') = 'pf2→-' and pg_temp.via('ff2') = 'null/-';
  detalle := 'pago con foto factura (recepción): no entra, cruce o no con la FE · ' || pg_temp.via('ff') || ' ' || pg_temp.via('ff2'); return next;
  caso := 'G'; ok := pg_temp.par('pg') = 'pg→-'; detalle := 'FE de otro proveedor: sin pareja'; return next;
  caso := 'H'; ok := pg_temp.par('ph') = 'ph→-'; detalle := 'pago rechazado: sin pareja'; return next;
  caso := 'J'; ok := pg_temp.par('pj') = 'pj→fjx'; detalle := 'con más de 14 FE libres la exacta igual aparece'; return next;
  caso := 'J2'; ok := (select count(*) = count(distinct split_part(p, '→', 1)) and count(*) = count(distinct split_part(p, '→', 2))
                         from regexp_split_to_table(pg_temp.pares(), ' ') p where p not like '%~');
  detalle := 'en las exactas, cada FE y cada pago una sola vez'; return next;
  caso := 'W1'; ok := pg_temp.par('pw') = 'pw→-'; detalle := 'pago 23:30 CR y FE 00:30 CR a 8 días CR (7 en UTC): sin pareja'; return next;
  caso := 'W2'; ok := pg_temp.par('pv') = 'pv→fv'; detalle := 'pago 23:30 CR y FE 00:30 CR a 7 días CR: pareja (borde incluido)'; return next;
  v := pg_temp.syn();
  caso := 'W130'; ok := v = 'p130→f130'; detalle := 'ventana CR: 00:30 del día −130 entra, 23:30 del −131 no · ' || v; return next;
  v := pg_temp.ver(pg_temp.ow(), 'select public.fe_pago_exactas(''prueba-264a'', true)::text');
  caso := 'R'; ok := (v::jsonb -> 'cruce') = (pg_temp.ver(pg_temp.ow(), 'select public.fe_conciliacion(''prueba-264a'', 120)::text'))::jsonb
         and jsonb_array_length(v::jsonb -> 'pares') > 0
         and not (pg_temp.ver(pg_temp.ow(), 'select public.fe_pago_exactas(''prueba-264a'')::text')::jsonb ? 'cruce');
  detalle := 'con p_con_cruce devuelve el mismo cruce que fe_conciliacion (una sola lectura); sin él, no'; return next;
  -- K–L · confirmar y deshacer (dentro de la transacción de la prueba)
  v := pg_temp.conf('pa');
  caso := 'K1'; ok := v like '{%"resultado": "confirmado"%' and (select count(*) from public.fe_pago_grupos g where g.vigente
         and g.cash_movement_id = pg_temp.id('pa') and g.comprobante_id = pg_temp.id('fa') and g.origen = 'exacta_264') = 1;
  detalle := 'confirmar une el pago con su FE (una fila, origen exacta_264) · ' || v; return next;
  caso := 'K2'; ok := pg_temp.via('fa') = 'grupo/pa' and pg_temp.par('pa') = 'pa→-'; detalle := 'la FE queda pagada por ese pago (pago_via grupo) y sale de los pares · ' || pg_temp.via('fa'); return next;
  v := pg_temp.conf('pa');
  caso := 'K3'; ok := v like 'ERR 22023%'; detalle := 'confirmar dos veces se frena · ' || v; return next;
  v := pg_temp.ver(pg_temp.ow(), format('select public.fe_pago_grupo_deshacer(%L, %L)::text', pg_temp.id('pa'), 'prueba 264'));
  caso := 'K4'; ok := v like '{%' and pg_temp.par('pa') = 'pa→fa' and pg_temp.via('fa') = 'null/-'; detalle := 'deshacer (207) la devuelve a los pares · ' || v || ' · ' || pg_temp.par('pa') || ' · ' || pg_temp.via('fa'); return next;
  v := pg_temp.conf('pc2');
  caso := 'L'; ok := v like 'ERR 22023%'; detalle := 'un empate no se confirma · ' || v; return next;
  v := pg_temp.conf('pd');
  caso := 'L3'; ok := v like 'ERR 22023%'; detalle := 'el pago sin pareja no se confirma · ' || v; return next;
  v := pg_temp.conf('pg');
  caso := 'L2'; ok := v like 'ERR 22023%'; detalle := 'el pago con FE de otro proveedor no se confirma · ' || v; return next;
  -- P · I5
  v := pg_temp.ver((select sal_id from _c264), 'select public.fe_pago_exactas(''prueba-264a'')::text');
  w := pg_temp.conf('pb1', (select sal_id from _c264));
  caso := 'P'; ok := v like 'ERR 42501%' and w like 'ERR 42501%'; detalle := 'salonero: 42501 al leer y al confirmar'; return next;
  v := pg_temp.ver(null, 'select public.fe_pago_exactas(null)::text');
  caso := 'P2'; ok := v like 'ERR 42501%' and not has_function_privilege('authenticated', 'public._fe_pago_exactas(text,jsonb)', 'execute')
         and not has_function_privilege('anon', 'public.fe_pago_exacta_confirmar(uuid)', 'execute');
  detalle := 'anon no ejecuta; la interna cerrada a authenticated · ' || v; return next;
  caso := 'I5'; ok := (select count(*) from public.cash_movements m where m.location_id = 'prueba-264a') = (select n from _m264)
         and (select md5(string_agg(m::text, '|' order by m.id)) from public.cash_movements m where m.location_id = 'prueba-264a') = (select h from _m264);
  detalle := 'cash_movements no cambió con lecturas, confirmaciones y deshacer'; return next;
end $$;
grant execute on all functions in schema pg_temp to public;

-- antes de la 264 (P2 del cambio): ninguna función nueva
select pg_temp.ok('0 antes: no existe fe_pago_exactas', to_regprocedure('public.fe_pago_exactas(text,boolean)') is null);

-- ═══ G · guarda md5 y ledger, ANTES de aplicar la 264: cada una rompe algo en un subbloque, corre la 264 entera y tiene
-- que parar con su mensaje SIN tocar nada (check de la 211 igual, ninguna función nueva). Gm: la guarda rota a propósito
-- (sin esa comprobación) → la 264 corre y la prueba lo detecta (muerde).
create temp table _txt264 (k text primary key, v text) on commit drop;
insert into _txt264 values ('mig', @@264M_texto@@);
insert into _txt264 select 'sin_md5', replace(v, 'raise exception ''264: public._fe_pago_grupo_candidato_guarda no es la esperada', 'raise notice ''264: x') from _txt264 where k = 'mig';
insert into _txt264 select 'sin_ledger', replace(v, 'raise exception ''264: la 264 ya está en el ledger', 'raise notice ''264: x') from _txt264 where k = 'mig';
create function pg_temp.guarda(p_romper text, p_mig text, p_espera text) returns text language plpgsql as $$
declare v text; w text; d text;
begin
  begin
    if p_romper = 'ledger' then
      insert into supabase_migrations.schema_migrations (version, name) values ('264', 'prueba 264');
    else
      d := pg_get_functiondef(p_romper::regprocedure);
      if p_romper like '%candidato_guarda%' then
        execute replace(d, 'return new;', 'return new; -- cambiada');
      else
        execute replace(d, '''Solo owner, contador y manager ven el cruce de compras''', '''Solo owner, contador y manager ven el cruce de compras.''');
      end if;
    end if;
    begin
      execute (select t.v from _txt264 t where t.k = p_mig);
      v := 'corrió';
    exception when others then v := sqlerrm;
    end;
    raise exception 'G:%|%', case when v like p_espera
                                   and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conname = 'fe_pago_grupos_origen_chk')
                                       = 'CHECK (((origen IS NULL) OR (origen = ''candidato_211''::text)))'
                                   and to_regprocedure('public.fe_pago_exactas(text,boolean)') is null
                                   and to_regprocedure('public._fe_pago_exactas(text,jsonb)') is null then 1 else 0 end, v;
  exception when others then w := sqlerrm;
  end;
  return w;
end $$;
select pg_temp.ok('G1 guarda md5: la guarda del trigger de la 211 cambiada → para sin tocar nada', g like 'G:1|%', g)
  from (select pg_temp.guarda('public._fe_pago_grupo_candidato_guarda()', 'mig', '264: public._fe_pago_grupo_candidato_guarda no es la esperada%') g) x;
select pg_temp.ok('G2 guarda md5: fe_conciliacion cambiada → para sin tocar nada', g like 'G:1|%', g)
  from (select pg_temp.guarda('public.fe_conciliacion(text,integer)', 'mig', '264: public.fe_conciliacion no es la esperada%') g) x;
select pg_temp.ok('G3 guarda ledger: la 264 ya en el ledger → para sin tocar nada', g like 'G:1|%', g)
  from (select pg_temp.guarda('ledger', 'mig', '264: la 264 ya está en el ledger%') g) x;
select pg_temp.ok('Gm1 sin la comprobación md5 la 264 corre y G1 lo detecta (muerde)', g like 'G:0|%', g)
  from (select pg_temp.guarda('public._fe_pago_grupo_candidato_guarda()', 'sin_md5', '264: public._fe_pago_grupo_candidato_guarda no es la esperada%') g) x;
select pg_temp.ok('Gm3 sin la comprobación del ledger la 264 corre y G3 lo detecta (muerde)', g like 'G:0|%', g)
  from (select pg_temp.guarda('ledger', 'sin_ledger', '264: la 264 ya está en el ledger%') g) x;
select pg_temp.ok('G0 después de las guardas todo sigue como antes (nada quedó a medias)',
  to_regprocedure('public.fe_pago_exactas(text,boolean)') is null
  and not exists (select 1 from supabase_migrations.schema_migrations where version = '264'));

-- ── La 264 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@264@@

insert into _r264 (caso, ok, detalle) select * from pg_temp.casos();

-- ═══ Mutaciones (R41): cada una rompe la 264 en un subbloque que se deshace; los casos que caen se listan ══════════
-- @@mutaciones@@

-- ═══ 90–91 · guarda y vuelta atrás ════════════════════════════════════════════════════════════════════════════════
select pg_temp.conf('pb1');
do $v90$
declare v text;
begin
  begin
    execute @@264G_texto@@;
    v := 'corrió dos veces';
  exception when others then v := sqlerrm;
  end;
  perform pg_temp.ok('90 la guarda frena correr la 264 dos veces', v like '264:%', v);
end
$v90$;
do $v91$
declare v text;
begin
  begin
    execute @@264R_texto@@;
    v := 'ok';
  exception when others then v := sqlerrm;
  end;
  perform pg_temp.ok('91 la vuelta atrás borra las funciones, devuelve el check de la 211 y deja la unión como común',
    v = 'ok' and to_regprocedure('public.fe_pago_exactas(text,boolean)') is null and to_regprocedure('public._fe_pago_exactas(text,jsonb)') is null
    and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conname = 'fe_pago_grupos_origen_chk')
        = 'CHECK (((origen IS NULL) OR (origen = ''candidato_211''::text)))'
    and (select count(*) from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = pg_temp.id('pb1') and g.origen is null) = 1, v);
end
$v91$;

select n, case when ok then 'ok' else 'FALLA' end as r, caso, coalesce(detalle, '') as detalle from _r264 order by n;
rollback;
