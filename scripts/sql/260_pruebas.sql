-- 260_pruebas · cruce foto ↔ FE con la cédula del PROVEEDOR DEL PAGO (mig 260). Transacción que termina en ROLLBACK: no
-- deja nada.
-- LOCAL FICTICIO 'prueba-260a', cédulas con patrón obvio (3101000260NN), «Proveedor de prueba 260-N», usuario, montos
-- inventados. Necesita una base CON la 257 y SIN la 260 (staging, o un Postgres 16 local armado con
-- `HASTA=257 bash scripts/sql/local_armar_base.sh <base>` + el preludio --local, que agrega suppliers.cedula: R38).
-- Se arma y se corre con scripts/sql/260_pruebas.py (--armar [--local] [--sin-vuelta] | --psql "<conexión>" [--local] [--mutar todas | X]).
-- Nunca contra PROD. MARCADORES (los llena el .py): preludio · la 260 (rota a propósito con --mutar) · la 260 y su vuelta
-- atrás como texto (casos 90–92).
-- Corte RELATIVO a hoy (T = hace 40 días, 00:00 CR), moviendo fe_ajustes (como la 226).
-- Casos: A cédula mal leída y proveedor con cédula · B foto sin proveedor · C proveedor sin cédula · D FE de OTRO
-- proveedor con la cédula mal leída (no cruza; I10 frena) · E cruce a mano con el proveedor correcto (I10 deja) · G
-- proveedor sin cédula con un emisor vinculado · K la clave manda · H
-- _fe_fotos_ventana · I 209 (foto anterior al corte) · P permisos · I5 · 90–92 guarda, huella y vuelta atrás.
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema260$
begin
  if to_regprocedure('public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)') is null
     or to_regprocedure('public._fe_fotos_ventana(date,date)') is null then
    raise exception '260_pruebas: falta la 226 o la 239';
  end if;
  if (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_conciliacion(text,integer)'::regprocedure)
     is distinct from '1d361f8a4ca16ba4135749c265276678' then
    raise exception '260_pruebas: fe_conciliacion no es la de la 216 (¿la 260 ya está aplicada?)';
  end if;
end
$esquema260$;
create temp table _r260 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r260 to public;
grant usage on sequence _r260_n_seq to public;
create temp table _j260 (k text primary key, v jsonb) on commit drop;
grant all on _j260 to public;
create temp table _id260 (k text primary key, id uuid) on commit drop;
grant all on _id260 to public;
create temp table _t260 (k text primary key, v text) on commit drop;
grant all on _t260 to public;

create temp table _c260 on commit drop as
select '00000000-0000-4000-8260-0000000000b1'::uuid as owner_id;
grant select on _c260 to public;
insert into public.locations (id, name, is_active) values ('prueba-260a', 'Local de prueba 260a', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select owner_id, '{"full_name":"Ficticio 260"}'::jsonb from _c260;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c260 c where p.id = c.owner_id;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id260 where _id260.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(40) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(40) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011226' || '310100026000' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000260' || lpad(n::text, 2, '0') $$;
-- proveedor de la Bandeja (cédula opcional) y su emisor vinculado (fe_emisor_proveedor; la 231 deja uno solo por proveedor)
create function pg_temp.prov(k text, n integer, ced integer, emisores integer[] default '{}') returns uuid language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8260-0000000c' || lpad(n::text, 4, '0'))::uuid; e integer;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) values (i, 'Proveedor de prueba 260-' || n, case when ced is not null then pg_temp.ced(ced) end);
  perform set_config('satori.proveedor_231', '', true);
  foreach e in array emisores loop
    -- (en staging el alta con cédula ya crea el vínculo de su propia cédula: 231/245)
    insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(e), i, true, now())
      on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  end loop;
  insert into _id260 values (k, i);
  return i;
end $$;
-- comprobante leído «ok» con UNA línea
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, total numeric) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, recibido_en)
  values ('prueba-260a', pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor), 'Proveedor de prueba 260-' || emisor,
          'CRC', 1, total, 0, total, 'prueba-260/' || n || '.xml', md5('260-' || n) || md5('260b-' || n), 'ok', 'prueba-260', emision)
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', 'C' || n, 'Renglón de prueba 260', 1, 'Unid', null, total, total, total, 0, total);
  insert into _id260 values (k, i);
  return i;
end $$;
-- recepción de la Bandeja: pago PENDIENTE en Caja (con o sin proveedor) + foto con la cédula LEÍDA (o sin), total y clave
create function pg_temp.foto(k text, leida integer, total numeric, cuando timestamptz, sup uuid default null, clave text default null)
returns uuid language plpgsql as $$
declare m uuid; d uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at, supplier_id)
  select c.owner_id, 'egreso_mercaderia', total, 'Prueba 260 ' || k, 'pendiente', 'prueba-260a', cuando, sup from _c260 c returning id into m;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-260/' || k || '.jpg', md5('foto-260-' || k), null, 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor_cedula', case when leida is not null then pg_temp.ced(leida) end,
                             'moneda', 'CRC', 'total', total, 'clave_fe', clave),
          'procesado', m, cuando)
  returning id into d;
  insert into _id260 values (k, d);
  return d;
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
declare t text := pg_temp.ver((select owner_id from _c260), 'select public.fe_conciliacion(''prueba-260a'', 120)::text');
begin
  insert into _j260 values (k, case when t like '{%' then t::jsonb end) on conflict on constraint _j260_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j260 where _j260.k = $1 $$;
create function pg_temp.cj(k text, comp text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'comprobantes') x where x ->> 'id' = pg_temp.id(comp)::text $$;
create function pg_temp.rj(k text, doc text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'recepciones') x where x ->> 'document_id' = pg_temp.id(doc)::text $$;
-- «estado/foto»: estado de la factura y qué recepción tomó (clave del caso o «-»)
create function pg_temp.e(k text, comp text) returns text language sql as
$$ select coalesce(pg_temp.cj($1, $2) ->> 'estado', 'AUSENTE') || '/' ||
          coalesce((select i.k from _id260 i where i.id::text = pg_temp.cj($1, $2) ->> 'document_id'), '-') $$;
-- el cruce a mano (owner), con la respuesta guardada
create function pg_temp.elegir(k text, comp text, doc text) returns text language plpgsql as $$
declare r text := pg_temp.ver((select owner_id from _c260),
                              format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id(comp), pg_temp.id(doc)));
begin
  insert into _t260 values (k, r) on conflict on constraint _t260_pkey do update set v = excluded.v;
  return r;
end $$;
create function pg_temp.r(k text) returns text language sql as $$ select v from _t260 where _t260.k = $1 $$;
create function pg_temp.dec(comp text) returns text language sql as
$$ select coalesce((select x.estado || '/' || coalesce((select i.k from _id260 i where i.id = x.document_id), '-')
                      from public.fe_cruces x where x.comprobante_id = pg_temp.id(comp) and x.vigente), '-') $$;
-- cédula de una foto según _fe_fotos_ventana (la ventana cubre todo el escenario)
create function pg_temp.ven(doc text) returns text language sql as
$$ select coalesce((select v.cedula from public._fe_fotos_ventana(pg_temp.d(60), pg_temp.d(-1)) v where v.document_id = pg_temp.id(doc)), '-') $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r260 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t(), cruce_exacta_auto = false;
-- A · el caso del dueño: proveedor con cédula 1, la IA leyó 91 (dígito cambiado); FE del proveedor, mismo monto y día
select pg_temp.prov('s1', 1, 1);
select pg_temp.fe('f1', 1, 1, pg_temp.tt(30), 10000);
select pg_temp.foto('r1', 91, 10000, pg_temp.tt(30), pg_temp.id('s1'));
-- B · foto SIN proveedor (pago sin supplier_id): manda la leída
select pg_temp.fe('f2', 2, 2, pg_temp.tt(30), 20000);
select pg_temp.foto('r2', 2, 20000, pg_temp.tt(30));
-- C · proveedor SIN cédula ni emisor vinculado: manda la leída
select pg_temp.prov('s3', 3, null);
select pg_temp.fe('f3', 3, 3, pg_temp.tt(30), 30000);
select pg_temp.foto('r3', 3, 30000, pg_temp.tt(30), pg_temp.id('s3'));
-- D · la IA leyó en la foto del proveedor 4 la cédula 5 = la de OTRO proveedor que tiene una FE con el mismo monto
select pg_temp.prov('s4', 4, 4);
select pg_temp.prov('s5', 5, 5);
select pg_temp.fe('f5', 5, 5, pg_temp.tt(30), 40000);
select pg_temp.foto('r4', 5, 40000, pg_temp.tt(30), pg_temp.id('s4'));
-- E · cédula mal leída, montos distintos (no cruza solo): el cruce a mano con SU proveedor tiene que pasar I10
select pg_temp.prov('s6', 6, 6);
select pg_temp.fe('f6', 6, 6, pg_temp.tt(30), 50000);
select pg_temp.foto('r6', 96, 58000, pg_temp.tt(30), pg_temp.id('s6'));
-- G · proveedor sin cédula con UN emisor vinculado (8); la IA leyó 98
select pg_temp.prov('s8', 8, null, array[8]);
select pg_temp.fe('f8', 8, 8, pg_temp.tt(30), 80000);
select pg_temp.foto('r8', 98, 80000, pg_temp.tt(30), pg_temp.id('s8'));
-- K · la foto trae la CLAVE de la FE (regla 1) y la cédula mal leída: cruza por clave, antes y después
select pg_temp.prov('s10', 10, 10);
select pg_temp.fe('f10', 10, 10, pg_temp.tt(30), 90000);
select pg_temp.foto('r10', 92, 90000, pg_temp.tt(30), pg_temp.id('s10'), pg_temp.clave(10));
-- I · 209: foto ANTERIOR al corte con la cédula mal leída y su FE histórica (antes del corte) del proveedor 9
select pg_temp.prov('s9', 9, 9);
select pg_temp.fe('h9', 9, 9, pg_temp.tt(-5), 15000);
select pg_temp.foto('r9', 99, 15000, pg_temp.tt(-5), pg_temp.id('s9'));
create temp table _m260 on commit drop as select count(*) as n, md5(string_agg(m::text, '|' order by m.id)) as h
  from public.cash_movements m where m.location_id = 'prueba-260a';
grant all on _m260 to public;

-- ── antes (216 / 226 / 239) ──
select length(pg_temp.leer('antes'));
create temp table _v260 on commit drop as
select k, pg_temp.ven(k) as ced from unnest(array['r1', 'r2', 'r4', 'r8']) k;
grant all on _v260 to public;
select pg_temp.elegir('antes_e', 'f6', 'r6');
select pg_temp.elegir('antes_d', 'f5', 'r4');
select pg_temp.ok('0 ANTES (la 216) el bug existe: la foto A no cruza, la foto D cruza con la FE de OTRO proveedor, I10 frena E y deja D',
  pg_temp.e('antes', 'f1') = 'espera_recepcion/-' and pg_temp.e('antes', 'f5') = 'conciliada/r4'
  and pg_temp.r('antes_e') like 'ERR 22023 Esa recepción es de otro proveedor%' and pg_temp.r('antes_d') not like 'ERR%',
  concat_ws(' · ', pg_temp.e('antes', 'f1'), pg_temp.e('antes', 'f5'), pg_temp.r('antes_e'), pg_temp.r('antes_d')));
-- la decisión de antes (D, a mano) se borra para que el después mire la regla, no la decisión
delete from public.fe_cruces where comprobante_id = pg_temp.id('f5');

-- ── la 260 ──
-- @@260@@

select length(pg_temp.leer('o1'));

-- ═══ A–G, K. La regla ═════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('A1 cédula mal leída + proveedor con cédula: cruza con la FE de su proveedor (regla 2, cedula_total_fecha)',
  pg_temp.e('o1', 'f1') = 'conciliada/r1' and pg_temp.cj('o1', 'f1') ->> 'metodo' = 'cedula_total_fecha'
  and pg_temp.rj('o1', 'r1') ->> 'comprobante_id' = pg_temp.id('f1')::text and pg_temp.rj('o1', 'r1') ->> 'estado' = 'conciliada',
  pg_temp.e('o1', 'f1') || ' ' || coalesce(pg_temp.rj('o1', 'r1') ->> 'estado', ''));
select pg_temp.ok('A2 la recepción trae la cédula del proveedor en «cedula» y la leída aparte en «cedula_foto»',
  pg_temp.rj('o1', 'r1') ->> 'cedula' = pg_temp.ced(1) and pg_temp.rj('o1', 'r1') ->> 'cedula_foto' = pg_temp.ced(91)
  and pg_temp.rj('o1', 'r2') ->> 'cedula_foto' = pg_temp.ced(2),
  (pg_temp.rj('o1', 'r1') ->> 'cedula') || ' / ' || coalesce(pg_temp.rj('o1', 'r1') ->> 'cedula_foto', 'null'));
select pg_temp.ok('B foto sin proveedor: manda la leída (cruza como antes)',
  pg_temp.e('o1', 'f2') = 'conciliada/r2' and pg_temp.e('antes', 'f2') = 'conciliada/r2' and pg_temp.rj('o1', 'r2') ->> 'cedula' = pg_temp.ced(2),
  pg_temp.e('antes', 'f2') || ' → ' || pg_temp.e('o1', 'f2'));
select pg_temp.ok('C proveedor sin cédula ni emisor: manda la leída (cruza como antes)',
  pg_temp.e('o1', 'f3') = 'conciliada/r3' and pg_temp.e('antes', 'f3') = 'conciliada/r3' and pg_temp.rj('o1', 'r3') ->> 'cedula' = pg_temp.ced(3),
  pg_temp.e('antes', 'f3') || ' → ' || pg_temp.e('o1', 'f3'));
select pg_temp.ok('D1 cédula mal leída = la de OTRO proveedor: ya NO cruza con la FE ajena (la foto queda con la cédula de su proveedor)',
  pg_temp.e('o1', 'f5') = 'espera_recepcion/-' and pg_temp.rj('o1', 'r4') ->> 'comprobante_id' is null
  and pg_temp.rj('o1', 'r4') ->> 'cedula' = pg_temp.ced(4) and pg_temp.rj('o1', 'r4') ->> 'estado' = 'falta_fe',
  pg_temp.e('o1', 'f5') || ' ' || coalesce(pg_temp.rj('o1', 'r4') ->> 'estado', ''));
select pg_temp.elegir('d', 'f5', 'r4');
select pg_temp.ok('D2 I10: el cruce a mano de esa foto con la FE del otro proveedor se rechaza y no guarda nada',
  pg_temp.r('d') like 'ERR 22023 Esa recepción es de otro proveedor%' and pg_temp.dec('f5') = '-', pg_temp.r('d'));
select pg_temp.elegir('e', 'f6', 'r6');
select pg_temp.ok('E I10: cédula mal leída pero el proveedor del pago es el de la FE: el cruce a mano pasa (montos distintos, sin tocar montos)',
  pg_temp.dec('f6') = 'montos_distintos/r6' and pg_temp.r('e') like '{%', coalesce(pg_temp.r('e'), '') || ' ' || pg_temp.dec('f6'));
select pg_temp.ok('G proveedor sin cédula con UN emisor vinculado: manda ese emisor, no la leída',
  pg_temp.e('o1', 'f8') = 'conciliada/r8' and pg_temp.e('antes', 'f8') = 'espera_recepcion/-' and pg_temp.rj('o1', 'r8') ->> 'cedula' = pg_temp.ced(8),
  pg_temp.e('antes', 'f8') || ' → ' || pg_temp.e('o1', 'f8'));
select pg_temp.ok('K la clave de la foto sigue mandando (regla 1), antes y después',
  pg_temp.e('o1', 'f10') = 'conciliada/r10' and pg_temp.e('antes', 'f10') = 'conciliada/r10' and pg_temp.cj('o1', 'f10') ->> 'metodo' = 'clave',
  pg_temp.e('antes', 'f10') || ' → ' || pg_temp.e('o1', 'f10'));
select pg_temp.ok('N ningún cruce cambia de proveedor: toda factura cruzada lo está con una foto de SU proveedor (o sin proveedor)',
  not exists (select 1 from jsonb_array_elements(pg_temp.j('o1') -> 'comprobantes') c
               join jsonb_array_elements(pg_temp.j('o1') -> 'recepciones') r on r ->> 'document_id' = c ->> 'document_id'
               join public.suppliers s on s.id = (r ->> 'supplier_id')::uuid
              where s.cedula is not null and s.cedula <> c ->> 'emisor_cedula'
                and not exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = c ->> 'emisor_cedula' and ep.supplier_id = s.id and ep.activo)));

-- ═══ H. _fe_fotos_ventana (medidor 239) ═══════════════════════════════════════════════════════════════════════════
select pg_temp.ok('H la ventana del medidor usa la misma cédula que el cruce (antes: la leída)',
  pg_temp.ven('r1') = pg_temp.ced(1) and pg_temp.ven('r2') = pg_temp.ced(2) and pg_temp.ven('r4') = pg_temp.ced(4)
  and pg_temp.ven('r8') = pg_temp.ced(8)
  and (select ced from _v260 where k = 'r1') = pg_temp.ced(91) and (select ced from _v260 where k = 'r4') = pg_temp.ced(5),
  (select string_agg(k || '=' || right(ced, 2), ' ') from _v260) || ' → ' ||
  concat_ws(' ', right(pg_temp.ven('r1'), 2), right(pg_temp.ven('r2'), 2), right(pg_temp.ven('r4'), 2), right(pg_temp.ven('r8'), 2)));

-- ═══ I. 209: una foto anterior al corte nunca queda «falta FE» ofrecible ══════════════════════════════════════════
select pg_temp.ok('I foto anterior al corte con la cédula mal leída: antes «anterior_al_corte», ahora calza con su FE histórica (fe_historica); nunca «falta FE»',
  pg_temp.rj('antes', 'r9') ->> 'estado' = 'anterior_al_corte' and pg_temp.rj('o1', 'r9') ->> 'estado' = 'fe_historica'
  and pg_temp.rj('o1', 'r9') -> 'historica' ->> 'id' = pg_temp.id('h9')::text,
  (pg_temp.rj('antes', 'r9') ->> 'estado') || ' → ' || (pg_temp.rj('o1', 'r9') ->> 'estado'));

-- ═══ P · I5 ════════════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('P las internas siguen cerradas a authenticated y fe_conciliacion abierta solo a authenticated (no anon)',
  not has_function_privilege('authenticated', 'public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public._fe_fotos_ventana(date,date)', 'execute')
  and has_function_privilege('authenticated', 'public.fe_conciliacion(text,integer)', 'execute')
  and not has_function_privilege('anon', 'public.fe_conciliacion(text,integer)', 'execute'));
select pg_temp.ok('I5 cash_movements no cambió (ni filas ni contenido) con lecturas y cruces a mano',
  (select count(*) from public.cash_movements m where m.location_id = 'prueba-260a') = (select n from _m260)
  and (select md5(string_agg(m::text, '|' order by m.id)) from public.cash_movements m where m.location_id = 'prueba-260a') = (select h from _m260));

-- ═══ 90–92. Guarda, huella y vuelta atrás ═════════════════════════════════════════════════════════════════════════
-- @@vuelta_desde@@
select length(pg_temp.leer('o2'));
do $v90$
declare v text;
begin
  begin
    execute @@260_texto@@;
    v := 'corrió dos veces';
  exception when others then v := sqlerrm;
  end;
  perform pg_temp.ok('90 la guarda frena correr la 260 dos veces (los cuerpos vivos ya no son los de la 216/226/239)',
                     v like '260: public.fe_conciliacion no es la esperada%', v);
end
$v90$;
do $v91$
declare v text; h text;
begin
  begin
    execute @@260_rollback_texto@@;
  exception when others then
    perform pg_temp.ok('91 la vuelta atrás deja los tres cuerpos exactos de la 226, la 239 y la 216 (md5) y el cruce vuelve a ser el de antes',
                       false, 'la vuelta atrás no corrió: ' || sqlerrm);
    return;
  end;
  select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ' ' order by p.proname) into h from pg_proc p
   where p.oid in ('public.fe_conciliacion(text,integer)'::regprocedure, 'public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)'::regprocedure,
                   'public._fe_fotos_ventana(date,date)'::regprocedure);
  perform pg_temp.ok('91 la vuelta atrás deja los tres cuerpos exactos de la 226, la 239 y la 216 (md5) y el cruce vuelve a ser el de antes',
                     h = 'a3f937b00c25595eb119302302c823a0 9188da4471d356cf6206314ebe1f7e13 1d361f8a4ca16ba4135749c265276678'
                     and pg_temp.leer('rb') like '{%'
                     and pg_temp.e('rb', 'f1') = 'espera_recepcion/-' and pg_temp.e('rb', 'f5') = 'conciliada/r4'
                     and not exists (select 1 from jsonb_array_elements(pg_temp.j('rb') -> 'recepciones') r where r ? 'cedula_foto'), h);
  begin
    execute @@260_rollback_texto@@;
    v := 'corrió sin la 260';
  exception when others then v := sqlerrm;
  end;
  perform pg_temp.ok('91b la vuelta atrás sin la 260 aplicada no toca nada (guarda)', v like '260_rollback:%', v);
  begin
    execute @@260_texto@@;
  exception when others then
    perform pg_temp.ok('92 la 260 se vuelve a aplicar sobre la vuelta atrás y el cruce queda igual que la primera vez', false, sqlerrm);
    return;
  end;
  perform pg_temp.ok('92 la 260 se vuelve a aplicar sobre la vuelta atrás y el cruce queda igual que la primera vez',
                     pg_temp.leer('o3') like '{%' and pg_temp.j('o3') -> 'comprobantes' = pg_temp.j('o2') -> 'comprobantes'
                     and pg_temp.j('o3') -> 'recepciones' = pg_temp.j('o2') -> 'recepciones');
end
$v91$;
-- @@vuelta_hasta@@

select n, case when ok then 'ok' else 'FALLA' end, caso, coalesce(detalle, '') from _r260 order by n;
rollback;
