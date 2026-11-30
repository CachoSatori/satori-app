-- 207_pruebas · compras F2: cruce factura electrónica ↔ Bandeja ↔ pago (mig 207).
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS ('prueba-207', 'prueba-207b'), cédulas con patrón
-- obvio (3102020707NN receptor, 3101000007NN emisor), proveedores «Proveedor de prueba 207-N», usuarios, sha y montos
-- inventados. Necesita una base CON la 201 y SIN la 207: staging (ledger 205) o un Postgres 16 local armado con
-- `bash scripts/sql/local_armar_base.sh <base>` (+ 207_preludio_local.sql, que pone `--local`: deja el esquema como el real, R38).
-- Se arma y se corre con scripts/sql/207_pruebas.py (--armar [--local] [--staging] | --psql "<conexión>" [--local]
-- [--mutar todas | X]). --staging: UN solo bloque DO que devuelve el resultado como ERROR con el JSON (sin begin/rollback:
-- el error deshace todo). Nunca contra PROD.
-- MARCADORES: «-- @@preludio@@» · «-- @@207@@» → supabase/migrations/207_fe_cruce_bandeja.sql (con --mutar, rota a
-- propósito) · «-- @@207_rollback@@» → scripts/sql/207_rollback.sql · «-- @@207_texto@@» → la 207 como texto (caso 91)
-- · «-- @@fin@@» → el resultado (select en psql; raise en --staging).
begin;
-- @@preludio@@
-- R38: la batería corre sobre el esquema REAL (staging/prod). Si la base no se parece, se para acá con el motivo.
do $esquema207$
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'cash_movements' and column_name = 'status') is distinct from 'text' then
    raise exception '207_pruebas: cash_movements.status no es text como en staging/prod (local: falta 207_preludio_local.sql, --local)';
  end if;
  if to_regtype('public.movement_status') is not null or to_regtype('public.currency') is null or to_regtype('public.user_role') is null then
    raise exception '207_pruebas: tipos distintos de staging/prod (movement_status no existe, currency y user_role sí)';
  end if;
end
$esquema207$;
create temp table _r207 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r207 to public;
grant usage on sequence _r207_n_seq to public;
create temp table _a207 (k text primary key, v text) on commit drop;
grant all on _a207 to public;
create temp table _j207 (k text primary key, v jsonb) on commit drop;
grant all on _j207 to public;
create temp table _id207 (k text primary key, id uuid) on commit drop;
grant all on _id207 to public;

create temp table _c207 on commit drop as
select '00000000-0000-4000-8207-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8207-0000000000a1'::uuid as mgr_a,
       '00000000-0000-4000-8207-0000000000a2'::uuid as mgr_b,
       '00000000-0000-4000-8207-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8207-0000000000e2'::uuid as cajero;
grant select on _c207 to public;
insert into public.locations (id, name, is_active) values ('prueba-207', 'Local de prueba 207', false), ('prueba-207b', 'Local de prueba 207b', false)
on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 207"}'::jsonb
  from _c207 c, unnest(array[c.owner_id, c.mgr_a, c.mgr_b, c.contador, c.cajero]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c207 c, (values (1, 'owner'), (2, 'manager'), (3, 'manager'), (4, 'contador'), (5, 'cajero')) r(i, rol)
 where p.id = (array[c.owner_id, c.mgr_a, c.mgr_b, c.contador, c.cajero])[r.i];
-- el manager A solo ve prueba-207; el B solo prueba-207b (se le saca santa-teresa, que es el local por defecto)
insert into public.profile_locations (profile_id, location_id) select mgr_a, 'prueba-207' from _c207;
insert into public.profile_locations (profile_id, location_id) select mgr_b, 'prueba-207b' from _c207;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id207 where _id207.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '281126' || '310100000700' || lpad(n::text, 20, '0') || '1' || '00000207' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000007' || lpad(n::text, 2, '0') $$;
-- FE por el camino de la Edge (fe_ingestar, como postgres). dias = días atrás de la emisión (hora CR).
create function pg_temp.fe(k text, n integer, emisor integer, total numeric, dias integer,
                           receptor text default '310202070701', tipo text default 'factura', ref integer default null,
                           moneda text default 'CRC')
returns uuid language plpgsql as $$
declare v jsonb; sha text := md5('207-' || n) || md5('207b-' || n);
begin
  v := public.fe_ingestar(jsonb_build_object(
    'fuente', 'prueba-207', 'lote', 'lote-prueba-207', 'estado', 'ok', 'motivos', '[]'::jsonb,
    'xml_path', '2026/11/' || pg_temp.clave(n) || '/' || sha || '.xml', 'xml_sha256', sha,
    'comprobante', jsonb_build_object(
      'clave', pg_temp.clave(n), 'tipo', tipo, 'version', '4.4', 'consecutivo', lpad(n::text, 20, '0'),
      'fecha_emision', pg_temp.d(dias)::text || 'T10:00:00-06:00', 'emisor_cedula', pg_temp.ced(emisor),
      'emisor_nombre', 'Proveedor de prueba 207-' || emisor, 'receptor_cedula', receptor, 'moneda', moneda, 'tipo_cambio', '1.00000',
      'total_venta_neta', total::text, 'total_impuesto', '0', 'total_comprobante', total::text,
      'ref_tipo_doc', case when ref is not null then '01' end, 'ref_clave', case when ref is not null then pg_temp.clave(ref) end),
    'lineas', '[]'::jsonb));
  insert into _id207 values (k, (v ->> 'id')::uuid);
  return (v ->> 'id')::uuid;
end $$;
create function pg_temp.mov(k text, loc text, sup text, monto numeric, estado text default 'pendiente') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id,
                                     approved_at)
  select c.owner_id, 'egreso_mercaderia', monto, 'Prueba 207 ' || k, estado, loc, pg_temp.id(sup),   -- status es TEXT en staging/prod (R38)
         case when estado = 'aprobado' then now() - interval '2 days' end
    from _c207 c returning id into i;
  insert into _id207 values (k, i);
  return i;
end $$;
-- recepción en la Bandeja: «procesado» enlazada a un pago, o «nuevo» sin pago. dias = días atrás de la carga (hora CR).
create function pg_temp.doc(k text, n integer, cedula text, total numeric, dias integer, clave integer default null,
                            mov text default null, moneda text default 'CRC', raw jsonb default null)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-207/' || n || '.jpg', md5('foto-207-' || n), case when clave is not null then pg_temp.clave(clave) end, 'factura',
          coalesce(raw, jsonb_build_object('tipo', 'factura', 'proveedor', 'Proveedor de prueba 207-' || n, 'proveedor_cedula', cedula,
                                           'numero_documento', lpad(n::text, 8, '0'),
                                           'clave_fe', case when clave is not null then pg_temp.clave(clave) end,
                                           'moneda', moneda, 'total', total)),
          case when mov is null then 'nuevo' else 'procesado' end, pg_temp.id(mov),
          (pg_temp.d(dias) + time '10:00') at time zone 'America/Costa_Rica')
  returning id into i;
  insert into _id207 values (k, i);
  return i;
end $$;
-- (la huella deja afuera la foto 83, que la prueba carga a propósito después de la decisión a mano)
-- ejecuta q con el JWT real del rol (regla 4)
create function pg_temp.ver(u uuid, q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function pg_temp.anon(q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  return r;
end $$;
create function pg_temp.como(k text, u uuid, q text) returns void language sql as
$$ insert into _a207 values (k, pg_temp.ver(u, q)) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.a(k text) returns text language sql as $$ select v from _a207 where _a207.k = $1 $$;
create function pg_temp.res(k text) returns text language sql as $$ select v::jsonb ->> 'resultado' from _a207 where _a207.k = $1 and v like '{%' $$;
-- lee la conciliación como u (local opcional) y la guarda en _j207 con la clave k
create function pg_temp.leer(p_k text, u uuid, loc text default null) returns text language plpgsql as $$
declare t text;
begin
  t := pg_temp.ver(u, format('select public.fe_conciliacion(%L, 120)::text', loc));
  insert into _j207 as j values (p_k, case when t like '{%' then t::jsonb end) on conflict on constraint _j207_pkey do update set v = excluded.v;
  insert into _a207 as a values (p_k, t) on conflict on constraint _a207_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.cj(k text, comp text) returns jsonb language sql as
$$ select x from _j207 j, jsonb_array_elements(j.v -> 'comprobantes') x where j.k = $1 and x ->> 'id' = pg_temp.id(comp)::text $$;
create function pg_temp.e(k text, comp text) returns text language sql as $$ select pg_temp.cj(k, comp) ->> 'estado' $$;
create function pg_temp.rj(k text, doc text, idx integer default 0) returns jsonb language sql as
$$ select x from _j207 j, jsonb_array_elements(j.v -> 'recepciones') x
    where j.k = $1 and x ->> 'document_id' = pg_temp.id(doc)::text and (x ->> 'indice')::int = idx $$;
create function pg_temp.re(k text, doc text, idx integer default 0) returns text language sql as $$ select pg_temp.rj(k, doc, idx) ->> 'estado' $$;
create function pg_temp.error_de(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
-- huella de lo que la 207 NO puede escribir (Caja, Bandeja, F1)
create function pg_temp.huella() returns text language sql as $$
  select md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.cash_movements t where t.location_id like 'prueba-207%'), ''))
      || md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.documents t where t.image_path like 'prueba-207/%' and t.image_path <> 'prueba-207/83.jpg'), ''))
      || md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.fe_comprobantes t where t.fuente = 'prueba-207'), ''))
$$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos de F1 (como la Edge) ─────────────────────────────────────────────────────────────────────────────────────
insert into public.fe_receptores (cedula, location_id, activo) values ('310202070701', 'prueba-207', true), ('310202070702', 'prueba-207b', true);
insert into public.fe_emisores_conocidos (cedula, activo)
select pg_temp.ced(n), true from generate_series(1, 20) n where n <> 11;   -- el 11 no es conocido: su FE entra «revisar»
insert into public.suppliers (name) select 'Proveedor de prueba 207-' || n from generate_series(1, 20) n;
insert into _id207 select 's' || n, s.id from generate_series(1, 20) n join public.suppliers s on s.name = 'Proveedor de prueba 207-' || n;

-- ═══ La 207 ══════════════════════════════════════════════════════════════════════════════════════════════════════
-- @@207@@

-- vínculos emisor → proveedor y configuración (como owner, por la API: la tabla la escribe él)
create temp table _cfg207 on commit drop as select 1;
select pg_temp.como('cfg_link', c.owner_id,
  'with x as (insert into public.fe_emisor_proveedor (cedula, supplier_id) values '
  || (select string_agg(format('(%L, %L::uuid)', pg_temp.ced(n), pg_temp.id('s' || n)), ', ' order by n)
        from generate_series(1, 20) n where n not in (4, 12))
  || ' returning 1) select count(*)::text from x')
  from _c207 c;
select pg_temp.como('cfg_s3', c.owner_id,
  format('insert into public.proveedor_compras_config (supplier_id, location_id, emite_fe) values (%L, ''prueba-207'', false) returning ''ok''', pg_temp.id('s3')))
  from _c207 c;

-- ── Escenarios (A = prueba-207) ───────────────────────────────────────────────────────────────────────────────────
-- 1 · por clave, mismo total
select pg_temp.mov('m1', 'prueba-207', 's1', 10000);
select pg_temp.fe('f1', 1, 1, 10000, 3);
select pg_temp.doc('d1', 1, '310100000701', 10000, 2, 1, 'm1');
-- 2 · por clave, total distinto
select pg_temp.mov('m2', 'prueba-207', 's2', 25000);
select pg_temp.fe('f2', 2, 2, 25900, 3);
select pg_temp.doc('d2', 2, '310100000702', 25000, 2, 2, 'm2');
-- 3 · sin clave en la foto: cédula (con guiones) + total dentro del margen + fecha en la ventana
select pg_temp.mov('m3', 'prueba-207', 's1', 5030);
select pg_temp.fe('f3', 3, 1, 5000, 5);
select pg_temp.doc('d3', 3, '3-101-000007-01', 5030, 4, null, 'm3');
-- 4 · fuera del margen (20.500 contra 20.000: margen 1 % = 200)  · 5 · fuera de la ventana posterior (40 días > 30)
select pg_temp.fe('f4', 4, 12, 20000, 5);
select pg_temp.doc('d4', 4, '310100000712', 20500, 4);
select pg_temp.fe('f5', 5, 12, 7000, 40);
select pg_temp.doc('d5', 5, '310100000712', 7000, 0);
-- 6 · otra moneda (FE en USD, foto en colones)
select pg_temp.fe('f6', 6, 13, 100, 2, moneda => 'USD');
select pg_temp.doc('d6', 6, '310100000713', 100, 1);
-- 7 · la foto no trae cédula: se usa el proveedor del pago enlazado (vínculo emisor 2 → proveedor 2)
select pg_temp.mov('m7', 'prueba-207', 's2', 3000);
select pg_temp.fe('f7', 7, 2, 3000, 2);
select pg_temp.doc('d7', 7, null, 3000, 1, null, 'm7');
-- 8 · dos recepciones posibles para una FE
select pg_temp.fe('f8', 8, 4, 8000, 3);
select pg_temp.doc('d8a', 81, '310100000704', 8000, 3);
select pg_temp.doc('d8b', 82, '310100000704', 8000, 2);
-- 9 · una recepción posible para dos FE
select pg_temp.fe('f9a', 9, 14, 6000, 3);
select pg_temp.fe('f9b', 10, 14, 6000, 2);
select pg_temp.doc('d9', 9, '310100000714', 6000, 2);
-- 10/11 · sin recepción: dentro de la ventana posterior (29 días) y vencida (31 días)
select pg_temp.fe('f10', 11, 15, 1000, 29);
select pg_temp.fe('f11', 12, 15, 1500, 31);
-- 12/13 · recepción sin FE: dentro de 15 días y vencida · 14 · proveedor «no emite FE»
select pg_temp.doc('d12', 12, '310100000716', 1100, 10);
select pg_temp.doc('d13', 13, '310100000716', 1300, 20);
select pg_temp.mov('m14', 'prueba-207', 's3', 900);
select pg_temp.doc('d14', 14, null, 900, 20, null, 'm14');
-- 15 · NC parcial · 16 · NC total · 17 · pagada antes de una NC
select pg_temp.mov('m15', 'prueba-207', 's6', 8000);
select pg_temp.fe('f15', 15, 6, 10000, 6);
select pg_temp.fe('n15', 115, 6, 2000, 4, tipo => 'nota_credito', ref => 15);
select pg_temp.doc('d15', 15, '310100000706', 8000, 5, 15, 'm15');
select pg_temp.fe('f16', 16, 6, 4000, 6);
select pg_temp.fe('n16', 116, 6, 4000, 5, tipo => 'nota_credito', ref => 16);
select pg_temp.doc('d16', 16, '310100000706', 4000, 5, 16);
select pg_temp.mov('m17', 'prueba-207', 's6', 9000, 'aprobado');
select pg_temp.fe('f17', 17, 6, 9000, 10);
select pg_temp.doc('d17', 17, '310100000706', 9000, 9, 17, 'm17');
select pg_temp.fe('n17', 117, 6, 500, 0, tipo => 'nota_credito', ref => 17);
-- 18/19 · posible refacturación (mismo emisor, mismo total, 2 días de diferencia; la primera ya cruzó por clave)
select pg_temp.fe('f18', 18, 5, 12000, 8);
select pg_temp.doc('d18', 18, '310100000705', 12000, 7, 18);
select pg_temp.fe('f19', 19, 5, 12000, 6);
-- 20/21 · una foto con dos facturas (raw_json.documentos)
select pg_temp.fe('f20', 20, 8, 1100, 3);
select pg_temp.fe('f21', 21, 8, 2200, 3);
select pg_temp.doc('d20', 20, null, null, 2, raw => jsonb_build_object('documentos', jsonb_build_array(
  jsonb_build_object('tipo', 'factura', 'proveedor_cedula', '310100000708', 'clave_fe', pg_temp.clave(20), 'moneda', 'CRC', 'total', 1100),
  jsonb_build_object('tipo', 'factura', 'proveedor_cedula', '310100000708', 'clave_fe', pg_temp.clave(21), 'moneda', 'CRC', 'total', 2200))));
-- 22 · el pago se borra (la foto queda huérfana) · 23 · lo mismo con un cruce elegido a mano
select pg_temp.mov('m22', 'prueba-207', 's9', 3300);
select pg_temp.fe('f22', 22, 9, 3300, 5);
select pg_temp.doc('d22', 22, '310100000709', 3300, 4, 22, 'm22');
select pg_temp.mov('m23', 'prueba-207', 's9', 4400);
select pg_temp.fe('f23', 23, 9, 4400, 5);
select pg_temp.doc('d23', 23, '310100000709', 4400, 4, null, 'm23');
-- 24 · rechazada por Hacienda · 25 · emisor no conocido (F1 la deja «revisar»)
select pg_temp.fe('f24', 24, 10, 5500, 3);
select public.fe_respuesta_registrar(jsonb_build_object('fuente', 'prueba-207', 'lote', 'lote-prueba-207',
  'respuesta', jsonb_build_object('clave', pg_temp.clave(24), 'mensaje', 'rechazado', 'detalle', 'prueba rechazo', 'receptor_cedula', '310202070701')));
select pg_temp.doc('d24', 24, '310100000710', 5500, 2, 24);
select pg_temp.fe('f25', 25, 11, 2500, 3);
-- 26 · para reclasificar como personal · 27 · para mover a otro local · 28 · receptor distinto (sin local)
select pg_temp.fe('f26', 26, 1, 7700, 3);
select pg_temp.fe('f27', 27, 1, 8800, 3);
select pg_temp.fe('f28', 28, 1, 9900, 3, receptor => '310202070799');
-- 29/30 · pago que agrupa dos facturas (proveedor 7)
select pg_temp.fe('f29', 29, 7, 10000, 10);
select pg_temp.fe('f30', 30, 7, 15000, 8);
select pg_temp.mov('m29', 'prueba-207', 's7', 25000);
select pg_temp.mov('m30', 'prueba-207', 's7', 30000);
select pg_temp.fe('f32', 32, 1, 15000, 8);   -- otro proveedor (1), mismo total que la 30: la suma calzaría
-- 31 · otra FE del local B (para permisos)
select pg_temp.fe('f31', 31, 1, 3100, 3, receptor => '310202070702');
-- 38 · una recepción de otro local (su pago es de B) no se elige para una FE de A
select pg_temp.mov('mB', 'prueba-207b', 's13', 100);
select pg_temp.doc('dB', 38, '310100000713', 100, 1, null, 'mB');
-- 39 · la misma clave en dos fotos → «Para revisar» (no «en espera»)
select pg_temp.fe('f33', 33, 17, 3300, 3);
select pg_temp.doc('d33a', 331, '310100000717', 3300, 2, 33);
select pg_temp.doc('d33b', 332, '310100000717', 3300, 1, 33);
-- 40 · un grupo no toma una factura de otro local (proveedor 7, en B; la suma calzaría)
select pg_temp.fe('f34', 34, 7, 15000, 8, receptor => '310202070702');
select pg_temp.fe('f35', 35, 7, 9000, 9);
select pg_temp.mov('m40', 'prueba-207', 's7', 24000);
-- 41 · un grupo no toma una factura que ya tiene su pago por la foto (f1, pagada por m1; f32 + f1 = 25.000)
select pg_temp.mov('m41', 'prueba-207', 's1', 25000);
-- 42 · decisión A del dueño (30-nov): la foto de f42 está unida a un pago RECHAZADO → f42 cuenta como sin pago y se agrupa
select pg_temp.mov('m42', 'prueba-207', 's18', 5000, 'rechazado');
select pg_temp.fe('f42', 42, 18, 5000, 6);
select pg_temp.doc('d42', 42, '310100000718', 5000, 5, 42, 'm42');
select pg_temp.fe('f43', 43, 18, 7000, 4);
select pg_temp.mov('m43', 'prueba-207', 's18', 12000);

-- decisión a mano del 23, antes de borrar su pago (como contador)
select pg_temp.como('r23', c.contador, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f23'), pg_temp.id('d23'))) from _c207 c;
select pg_temp.leer('antes_borrar', c.owner_id) from _c207 c;
delete from public.cash_movements where id = pg_temp.id('m22');
-- el pago del 23 se borra con la RPC REAL de Caja (owner, como la app): borra el movimiento, la FK de la 016 (SET NULL)
-- deja la foto huérfana ANTES de su paso 8, así que la foto NO se borra: queda huérfana (deja de ser vigente)
select pg_temp.como('rpc_m23', c.owner_id,
  format('select ''ok'' from (select public.delete_movement_cascade(%L, ''prueba 207: borrar pago'')) x', pg_temp.id('m23'))) from _c207 c;
select pg_temp.leer('tras_rpc', c.owner_id) from _c207 c;
insert into _a207 select 'd23_tras_rpc', (select coalesce(estado || '|' || coalesce(linked_movement_id::text, 'sin pago'), 'borrada')
                                            from public.documents where id = pg_temp.id('d23'));
-- y si alguien borra esa foto huérfana a mano, el cruce a mano no lo traba
insert into _a207 select 'del_d23', pg_temp.error_de(format('delete from public.documents where id = %L', pg_temp.id('d23')));

-- ═══ Lectura 1 (owner, todos los locales: las fotos «nuevo» todavía no tienen local) ══════════════════════════════════════════════════════════════════════════════════
select pg_temp.leer('o1', c.owner_id) from _c207 c;
create temp table _h207 on commit drop as select pg_temp.huella() as antes;

-- ═══ A. Permisos de lectura ═══════════════════════════════════════════════════════════════════════════════════════
insert into _r207 (caso, ok, detalle)
select '01 la configuración y los vínculos los carga el owner (cfg); anon y cajero no leen el cruce (42501); anon no ejecuta',
       pg_temp.a('cfg_link') = '18' and pg_temp.a('cfg_s3') = 'ok'
       and pg_temp.anon('select public.fe_conciliacion(null, 120)::text') = 'ERR 42501'
       and pg_temp.ver(c.cajero, 'select public.fe_conciliacion(null, 120)::text') = 'ERR 42501'
       and not has_function_privilege('anon', 'public.fe_conciliacion(text,integer)', 'execute')
       and not has_function_privilege('anon', 'public.fe_cruce_resolver(uuid,text,uuid,integer,text)', 'execute')
       and not has_table_privilege('anon', 'public.fe_cruces', 'select'),
       concat_ws(' / ', pg_temp.a('cfg_link'), pg_temp.a('cfg_s3'), pg_temp.anon('select public.fe_conciliacion(null, 120)::text'))
  from _c207 c;
select pg_temp.leer('ma', c.mgr_a, null), pg_temp.leer('mb', c.mgr_b, null), pg_temp.leer('ct', c.contador, null),
       pg_temp.leer('mab', c.mgr_a, 'prueba-207b') from _c207 c;
insert into _r207 (caso, ok, detalle)
select '02 manager: solo sus locales (A no ve la FE de B ni la del receptor distinto; B ve la suya; A pidiendo B → 42501); contador ve todo',
       pg_temp.cj('ma', 'f1') is not null and pg_temp.cj('ma', 'f31') is null and pg_temp.cj('ma', 'f28') is null
       and pg_temp.cj('mb', 'f31') is not null and pg_temp.cj('mb', 'f1') is null
       and pg_temp.a('mab') = 'ERR 42501'
       and pg_temp.cj('ct', 'f1') is not null and pg_temp.cj('ct', 'f31') is not null and pg_temp.cj('ct', 'f28') is not null
       and pg_temp.e('ct', 'f28') = 'para_revisar',
       concat_ws(' / ', pg_temp.a('mab'), pg_temp.e('ct', 'f28'))
  from _c207 c;

-- ═══ B. Reglas del cruce (§5.1) ══════════════════════════════════════════════════════════════════════════════════
insert into _r207 (caso, ok, detalle)
select '03 regla 1 (clave): conciliada por clave; la recepción toma el estado y el pago enlazado (pendiente)',
       pg_temp.e('o1', 'f1') = 'conciliada' and pg_temp.cj('o1', 'f1') ->> 'metodo' = 'clave'
       and pg_temp.cj('o1', 'f1') ->> 'document_id' = pg_temp.id('d1')::text
       and pg_temp.cj('o1', 'f1') ->> 'pago_movimiento' = pg_temp.id('m1')::text and pg_temp.cj('o1', 'f1') ->> 'pago_estado' = 'pendiente'
       and pg_temp.re('o1', 'd1') = 'conciliada' and pg_temp.rj('o1', 'd1') ->> 'comprobante_id' = pg_temp.id('f1')::text,
       pg_temp.cj('o1', 'f1')::text;
insert into _r207 (caso, ok, detalle)
select '04 clave con total distinto → montos_distintos con las dos cifras (FE 25.900, foto 25.000, diferencia −900)',
       pg_temp.e('o1', 'f2') = 'montos_distintos' and (pg_temp.cj('o1', 'f2') ->> 'esperado')::numeric = 25900
       and (pg_temp.cj('o1', 'f2') ->> 'total_recepcion')::numeric = 25000 and (pg_temp.cj('o1', 'f2') ->> 'diferencia')::numeric = -900
       and pg_temp.re('o1', 'd2') = 'montos_distintos',
       pg_temp.cj('o1', 'f2')::text;
insert into _r207 (caso, ok, detalle)
select '05 regla 2: cédula (con guiones en la foto) + total dentro del margen (5.030 vs 5.000) + fecha → conciliada',
       pg_temp.e('o1', 'f3') = 'conciliada' and pg_temp.cj('o1', 'f3') ->> 'metodo' = 'cedula_total_fecha'
       and pg_temp.cj('o1', 'f3') ->> 'document_id' = pg_temp.id('d3')::text,
       pg_temp.cj('o1', 'f3')::text;
insert into _r207 (caso, ok, detalle)
select '06 fuera del margen (20.500 vs 20.000) → no cruza: la FE espera y la foto «falta FE»',
       pg_temp.e('o1', 'f4') = 'espera_recepcion' and pg_temp.re('o1', 'd4') = 'falta_fe', pg_temp.e('o1', 'f4') || ' / ' || pg_temp.re('o1', 'd4');
insert into _r207 (caso, ok, detalle)
select '07 fuera de la ventana (foto 40 días después de la emisión, ventana +30) → no cruza; la FE queda «FE sin recepción»',
       pg_temp.e('o1', 'f5') = 'fe_sin_recepcion' and pg_temp.re('o1', 'd5') = 'falta_fe', pg_temp.e('o1', 'f5') || ' / ' || pg_temp.re('o1', 'd5');
insert into _r207 (caso, ok, detalle)
select '08 otra moneda (FE en USD, foto en ₡) → no cruza', pg_temp.e('o1', 'f6') = 'espera_recepcion', pg_temp.e('o1', 'f6');
insert into _r207 (caso, ok, detalle)
select '09 foto sin cédula: usa el proveedor del pago enlazado (vínculo emisor → proveedor) → conciliada',
       pg_temp.e('o1', 'f7') = 'conciliada' and pg_temp.cj('o1', 'f7') ->> 'document_id' = pg_temp.id('d7')::text, pg_temp.cj('o1', 'f7')::text;
insert into _r207 (caso, ok, detalle)
select '10 regla 3: dos recepciones posibles → «Para revisar», nunca elige; candidatos en orden fijo (diferencia, distancia, carga)',
       pg_temp.e('o1', 'f8') = 'para_revisar' and pg_temp.cj('o1', 'f8') ->> 'document_id' is null
       and jsonb_array_length(pg_temp.cj('o1', 'f8') -> 'candidatos') = 2
       and pg_temp.cj('o1', 'f8') -> 'candidatos' -> 0 ->> 'document_id' = pg_temp.id('d8a')::text
       and pg_temp.re('o1', 'd8a') = 'para_revisar' and pg_temp.re('o1', 'd8b') = 'para_revisar',
       pg_temp.cj('o1', 'f8')::text;
insert into _r207 (caso, ok, detalle)
select '11 regla 3: una recepción que calza con dos FE → las dos «Para revisar» (ninguna se la queda)',
       pg_temp.e('o1', 'f9a') = 'para_revisar' and pg_temp.e('o1', 'f9b') = 'para_revisar' and pg_temp.re('o1', 'd9') = 'para_revisar',
       pg_temp.e('o1', 'f9a') || ' / ' || pg_temp.e('o1', 'f9b');

-- ═══ C. Casos borde (§5.3) ═══════════════════════════════════════════════════════════════════════════════════════
insert into _r207 (caso, ok, detalle)
select '12 factura antes de la entrega: «en espera» hasta vencer la ventana posterior (29 días) y recién ahí «FE sin recepción» (31)',
       pg_temp.e('o1', 'f10') = 'espera_recepcion' and pg_temp.e('o1', 'f11') = 'fe_sin_recepcion'
       and (pg_temp.cj('o1', 'f10') ->> 'vence')::date = pg_temp.d(29) + 30,
       pg_temp.e('o1', 'f10') || ' / ' || pg_temp.e('o1', 'f11');
insert into _r207 (caso, ok, detalle)
select '13 factura después de la entrega: «falta FE» (día 10 de 15) y vencida (20 > 15); proveedor «no emite FE» → «Recibo sin FE», sin aviso',
       pg_temp.re('o1', 'd12') = 'falta_fe' and (pg_temp.rj('o1', 'd12') ->> 'dias')::int = 10 and (pg_temp.rj('o1', 'd12') ->> 'dias_limite')::int = 15
       and pg_temp.re('o1', 'd13') = 'falta_fe_vencida' and pg_temp.re('o1', 'd14') = 'recibo_sin_fe',
       concat_ws(' / ', pg_temp.re('o1', 'd12'), pg_temp.re('o1', 'd13'), pg_temp.re('o1', 'd14'));
insert into _r207 (caso, ok, detalle)
select '14 NC parcial: esperado = factura − NC (10.000 − 2.000) y calza con la foto de 8.000; la NC se muestra unida a su factura',
       pg_temp.e('o1', 'f15') = 'conciliada' and (pg_temp.cj('o1', 'f15') ->> 'esperado')::numeric = 8000
       and jsonb_array_length(pg_temp.cj('o1', 'f15') -> 'notas') = 1
       and pg_temp.e('o1', 'n15') = 'nota_credito' and pg_temp.cj('o1', 'n15') ->> 'factura_id' = pg_temp.id('f15')::text,
       pg_temp.cj('o1', 'f15')::text;
insert into _r207 (caso, ok, detalle)
select '15 NC total → «Anulada por NC» (factura y su foto), sin tocar la Caja',
       pg_temp.e('o1', 'f16') = 'anulada_nc' and pg_temp.re('o1', 'd16') = 'anulada_nc', pg_temp.e('o1', 'f16') || ' / ' || pg_temp.re('o1', 'd16');
insert into _r207 (caso, ok, detalle)
select '16 pagada antes de que llegara una NC → aviso «pagada con NC posterior»; una pendiente con NC no lo lleva',
       (pg_temp.cj('o1', 'f17') ->> 'pagada_con_nc_posterior')::boolean and pg_temp.cj('o1', 'f17') ->> 'pago_estado' = 'aprobado'
       and not (pg_temp.cj('o1', 'f15') ->> 'pagada_con_nc_posterior')::boolean,
       pg_temp.cj('o1', 'f17')::text;
insert into _r207 (caso, ok, detalle)
select '17 misma compra con dos claves (mismo emisor, total y fecha cercana, sin NC) → «Para revisar: posible refacturación»',
       pg_temp.e('o1', 'f18') = 'conciliada' and pg_temp.e('o1', 'f19') = 'para_revisar'
       and pg_temp.cj('o1', 'f19') ->> 'motivo' like 'posible refacturación%',
       pg_temp.cj('o1', 'f19')::text;
insert into _r207 (caso, ok, detalle)
select '18 una foto con dos facturas: cada una cruza por separado (índice 0 y 1)',
       pg_temp.e('o1', 'f20') = 'conciliada' and pg_temp.e('o1', 'f21') = 'conciliada'
       and (pg_temp.cj('o1', 'f21') ->> 'indice')::int = 1
       and pg_temp.re('o1', 'd20', 0) = 'conciliada' and pg_temp.re('o1', 'd20', 1) = 'conciliada',
       concat_ws(' / ', pg_temp.e('o1', 'f20'), pg_temp.e('o1', 'f21'), pg_temp.cj('o1', 'f21') ->> 'indice');
insert into _r207 (caso, ok, detalle)
select '19 pago borrado: la foto queda huérfana (deja de ser vigente) y la FE vuelve a esperar; si era un cruce a mano, «Para revisar»',
       pg_temp.e('antes_borrar', 'f22') = 'conciliada' and pg_temp.e('o1', 'f22') = 'espera_recepcion' and pg_temp.rj('o1', 'd22') is null
       and pg_temp.res('r23') = 'elegida' and pg_temp.e('antes_borrar', 'f23') = 'conciliada'
       and pg_temp.e('o1', 'f23') = 'para_revisar' and pg_temp.cj('o1', 'f23') ->> 'motivo' like 'la recepción elegida a mano ya no está vigente%',
       concat_ws(' / ', pg_temp.e('antes_borrar', 'f22'), pg_temp.e('o1', 'f22'), pg_temp.a('r23'), pg_temp.e('o1', 'f23'));
insert into _r207 (caso, ok, detalle)
select '20 rechazada por Hacienda: no entra al cruce (la foto con su clave muestra «rechazada»); no cuenta para el P&L',
       pg_temp.e('o1', 'f24') = 'rechazada_hacienda' and pg_temp.re('o1', 'd24') = 'rechazada_hacienda'
       and not exists (select 1 from public.fe_comprobantes_pl p where p.id = pg_temp.id('f24')),
       pg_temp.e('o1', 'f24');
insert into _r207 (caso, ok, detalle)
select '21 lectura dudosa de F1 (emisor no conocido) → «Para revisar» con el motivo de F1; no cruza',
       pg_temp.e('o1', 'f25') = 'para_revisar' and pg_temp.cj('o1', 'f25') ->> 'motivo' like 'lectura de la FE: %emisor no conocido%',
       pg_temp.cj('o1', 'f25') ->> 'motivo';

insert into _r207 (caso, ok, detalle)
select '37 borrar el pago con delete_movement_cascade (RPC real): la foto queda huérfana (no se borra) y la FE elegida a mano pasa a «Para revisar»; borrar después la foto no se traba',
       pg_temp.a('rpc_m23') = 'ok' and pg_temp.a('d23_tras_rpc') = 'procesado|sin pago'
       and pg_temp.e('tras_rpc', 'f23') = 'para_revisar'
       and pg_temp.a('del_d23') = 'ok'
       and (select document_id is null and vigente from public.fe_cruces x where x.comprobante_id = pg_temp.id('f23'))
       and pg_temp.e('o1', 'f23') = 'para_revisar',
       concat_ws(' / ', pg_temp.a('rpc_m23'), pg_temp.a('d23_tras_rpc'), pg_temp.e('tras_rpc', 'f23'), pg_temp.a('del_d23'));

-- ═══ D. Resolver a mano (regla 4) ═════════════════════════════════════════════════════════════════════════════════
select pg_temp.como('r8_caj', c.cajero, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f8'), pg_temp.id('d8b'))),
       pg_temp.como('r8_mb', c.mgr_b, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f8'), pg_temp.id('d8b'))),
       pg_temp.como('r8', c.contador, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f8'), pg_temp.id('d8b'))),
       pg_temp.como('r8_otra', c.owner_id, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f9a'), pg_temp.id('d8b'))),
       pg_temp.como('r8_bis', c.contador, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f8'), pg_temp.id('d8b'))),
       pg_temp.como('r9_sin_nota', c.mgr_a, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''  '')::text', pg_temp.id('f9a'))),
       pg_temp.como('r9', c.mgr_a, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''servicio sin entrega física'')::text', pg_temp.id('f9a'))),
       pg_temp.como('r_clave_ajena', c.owner_id, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f4'), pg_temp.id('d1'))),
       pg_temp.como('r_nota', c.owner_id, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('n15'), pg_temp.id('d4'))),
       pg_temp.como('r_otro_local', c.owner_id, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f6'), pg_temp.id('dB')))
  from _c207 c;
-- un candidato «mejor» aparece después de la decisión: la decisión a mano no se pisa
select pg_temp.doc('d8c', 83, '310100000704', 8000, 3);
select pg_temp.leer('o2', c.owner_id) from _c207 c;
insert into _r207 (caso, ok, detalle)
select '22 resolver: cajero 42501 y manager de otro local 42501; el contador elige → conciliada «manual», con quién; no la pisa un candidato nuevo',
       pg_temp.a('r8_caj') = 'ERR 42501' and pg_temp.a('r8_mb') = 'ERR 42501' and pg_temp.res('r8') = 'elegida'
       and pg_temp.e('o2', 'f8') = 'conciliada' and pg_temp.cj('o2', 'f8') ->> 'metodo' = 'manual'
       and pg_temp.cj('o2', 'f8') ->> 'document_id' = pg_temp.id('d8b')::text
       and (select resuelto_por = c.contador and resuelto_rol = 'contador' from public.fe_cruces x where x.comprobante_id = pg_temp.id('f8') and x.vigente)
       and pg_temp.re('o2', 'd8a') = 'falta_fe',
       concat_ws(' / ', pg_temp.a('r8_caj'), pg_temp.a('r8_mb'), pg_temp.a('r8'), pg_temp.e('o2', 'f8'), pg_temp.re('o2', 'd8a'))
  from _c207 c;
insert into _r207 (caso, ok, detalle)
select '23 la misma recepción no se elige para otra factura; repetir la misma decisión no deja otra fila; una recepción con la clave de otra FE no se elige; las notas no se resuelven a mano',
       pg_temp.a('r8_otra') like 'ERR 22023' and pg_temp.res('r8_bis') = 'ya_estaba'
       and (select count(*) from public.fe_cruces x where x.comprobante_id = pg_temp.id('f8')) = 1
       and pg_temp.a('r_clave_ajena') = 'ERR 22023' and pg_temp.a('r_nota') = 'ERR 22023',
       concat_ws(' / ', pg_temp.a('r8_otra'), pg_temp.a('r8_bis'), pg_temp.a('r_clave_ajena'), pg_temp.a('r_nota'));
insert into _r207 (caso, ok, detalle)
select '24 descartar pide nota (22023 sin ella); el manager de su local descarta → «descartada»; la otra FE queda sola con la recepción y cruza',
       pg_temp.a('r9_sin_nota') = 'ERR 22023' and pg_temp.res('r9') = 'descartada'
       and pg_temp.e('o2', 'f9a') = 'descartada' and pg_temp.cj('o2', 'f9a') ->> 'motivo' = 'servicio sin entrega física'
       and pg_temp.e('o2', 'f9b') = 'conciliada',
       concat_ws(' / ', pg_temp.a('r9_sin_nota'), pg_temp.a('r9'), pg_temp.e('o2', 'f9a'), pg_temp.e('o2', 'f9b'));
select pg_temp.como('u9_caj', c.cajero, format('select public.fe_cruce_deshacer(%L, null)::text', pg_temp.id('f9a'))),
       pg_temp.como('u9', c.mgr_a, format('select public.fe_cruce_deshacer(%L, ''me equivoqué'')::text', pg_temp.id('f9a'))),
       pg_temp.como('u9_bis', c.mgr_a, format('select public.fe_cruce_deshacer(%L, null)::text', pg_temp.id('f9a')))
  from _c207 c;
select pg_temp.leer('o3', c.owner_id) from _c207 c;
insert into _r207 (caso, ok, detalle)
select '25 deshacer: vuelve al automático (las dos «Para revisar» otra vez); la decisión vieja queda con quién y cuándo (no se borra)',
       pg_temp.a('u9_caj') = 'ERR 42501' and pg_temp.res('u9') = 'deshecha' and pg_temp.res('u9_bis') = 'no_habia'
       and pg_temp.e('o3', 'f9a') = 'para_revisar' and pg_temp.e('o3', 'f9b') = 'para_revisar'
       and (select count(*) = 1 and bool_and(not vigente and reemplazado_por = c.mgr_a and reemplazado_en is not null)
              from public.fe_cruces x where x.comprobante_id = pg_temp.id('f9a')),
       concat_ws(' / ', pg_temp.a('u9_caj'), pg_temp.a('u9'), pg_temp.e('o3', 'f9a'))
  from _c207 c;

-- ═══ E. Reclasificar (§12.3) ═════════════════════════════════════════════════════════════════════════════════════
select pg_temp.como('k26_mgr', c.mgr_a, format('select public.fe_reclasificar(%L, ''personal'', null, null)::text', pg_temp.id('f26'))),
       pg_temp.como('k26_caj', c.cajero, format('select public.fe_reclasificar(%L, ''personal'', null, null)::text', pg_temp.id('f26'))),
       pg_temp.como('k26', c.contador, format('select public.fe_reclasificar(%L, ''personal'', null, ''compra del dueño'')::text', pg_temp.id('f26'))),
       pg_temp.como('k27', c.owner_id, format('select public.fe_reclasificar(%L, ''otro_local'', ''prueba-207b'', null)::text', pg_temp.id('f27'))),
       pg_temp.como('k27_mismo', c.owner_id, format('select public.fe_reclasificar(%L, ''otro_local'', ''prueba-207'', null)::text', pg_temp.id('f1'))),
       pg_temp.como('k28', c.contador, format('select public.fe_reclasificar(%L, ''otro_local'', ''prueba-207'', ''era de A'')::text', pg_temp.id('f28'))),
       pg_temp.como('k_sin_destino', c.contador, format('select public.fe_reclasificar(%L, ''otro_local'', null, null)::text', pg_temp.id('f1')))
  from _c207 c;
select pg_temp.leer('o4', c.owner_id), pg_temp.leer('ma4', c.mgr_a, null), pg_temp.leer('mb4', c.mgr_b, null) from _c207 c;
insert into _r207 (caso, ok, detalle)
select '26 «personal» (contador): sale del cruce («excluida») y del P&L, el comprobante sigue ahí y queda quién/cuándo; manager y cajero no reclasifican',
       pg_temp.a('k26_mgr') = 'ERR 42501' and pg_temp.a('k26_caj') = 'ERR 42501' and pg_temp.res('k26') = 'personal'
       and pg_temp.e('o4', 'f26') = 'excluida' and pg_temp.cj('o4', 'f26') ->> 'clase' = 'personal'
       and exists (select 1 from public.fe_comprobantes x where x.id = pg_temp.id('f26'))
       and not exists (select 1 from public.fe_comprobantes_pl p where p.id = pg_temp.id('f26'))
       and exists (select 1 from public.fe_comprobantes_pl p where p.id = pg_temp.id('f1'))
       and (select por = c.contador and rol = 'contador' and vigente from public.fe_clasificaciones k where k.comprobante_id = pg_temp.id('f26')),
       concat_ws(' / ', pg_temp.a('k26_mgr'), pg_temp.a('k26'), pg_temp.e('o4', 'f26'))
  from _c207 c;
insert into _r207 (caso, ok, detalle)
select '27 «otro local»: lo mueve (el manager A deja de verlo, el B lo ve con su local; P&L con el local nuevo); un receptor distinto se asigna a A; destino = su local o vacío → 22023',
       pg_temp.res('k27') = 'otro_local' and pg_temp.cj('ma4', 'f27') is null and pg_temp.cj('mb4', 'f27') ->> 'location_id' = 'prueba-207b'
       and pg_temp.cj('mb4', 'f27') ->> 'location_original' = 'prueba-207'
       and (select location_id from public.fe_comprobantes_pl p where p.id = pg_temp.id('f27')) = 'prueba-207b'
       and (select location_id from public.fe_comprobantes x where x.id = pg_temp.id('f27')) = 'prueba-207'
       and pg_temp.res('k28') = 'otro_local' and pg_temp.cj('ma4', 'f28') ->> 'location_id' = 'prueba-207'
       and pg_temp.a('k27_mismo') = 'ERR 22023' and pg_temp.a('k_sin_destino') = 'ERR 22023',
       concat_ws(' / ', pg_temp.a('k27'), pg_temp.cj('mb4', 'f27') ->> 'location_id', pg_temp.a('k27_mismo'), pg_temp.a('k_sin_destino'));
select pg_temp.como('k26_vuelve', c.owner_id, format('select public.fe_reclasificar(%L, ''normal'', null, null)::text', pg_temp.id('f26'))),
       pg_temp.como('k26_vuelve_bis', c.owner_id, format('select public.fe_reclasificar(%L, ''normal'', null, null)::text', pg_temp.id('f26')))
  from _c207 c;
select pg_temp.leer('o5', c.owner_id) from _c207 c;
insert into _r207 (caso, ok, detalle)
select '28 «normal» lo devuelve (vuelve al P&L y al cruce); el historial queda (2 filas, la vieja reemplazada); repetir no cambia nada',
       pg_temp.res('k26_vuelve') = 'normal' and pg_temp.res('k26_vuelve_bis') = 'ya_estaba'
       and pg_temp.e('o5', 'f26') <> 'excluida' and exists (select 1 from public.fe_comprobantes_pl p where p.id = pg_temp.id('f26'))
       and (select count(*) from public.fe_clasificaciones k where k.comprobante_id = pg_temp.id('f26')) = 2,
       concat_ws(' / ', pg_temp.a('k26_vuelve'), pg_temp.a('k26_vuelve_bis'), pg_temp.e('o5', 'f26'));

-- ═══ F. Pago que agrupa varias facturas (§5.3) ═══════════════════════════════════════════════════════════════════
select pg_temp.como('g_caj', c.cajero, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m29'), pg_temp.id('f29'), pg_temp.id('f30'))),
       pg_temp.como('g_mb', c.mgr_b, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m29'), pg_temp.id('f29'), pg_temp.id('f30'))),
       pg_temp.como('g_suma', c.mgr_a, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m30'), pg_temp.id('f29'), pg_temp.id('f30'))),
       pg_temp.como('g_otro_prov', c.mgr_a, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m29'), pg_temp.id('f29'), pg_temp.id('f32'))),
       pg_temp.como('g_uno', c.mgr_a, format('select public.fe_pago_grupo_confirmar(%L, array[%L]::uuid[])::text', pg_temp.id('m29'), pg_temp.id('f29'))),
       pg_temp.como('g', c.mgr_a, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m29'), pg_temp.id('f29'), pg_temp.id('f30'))),
       pg_temp.como('g_bis', c.mgr_a, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m30'), pg_temp.id('f29'), pg_temp.id('f30'))),
       pg_temp.como('g_otro_local', c.owner_id, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m40'), pg_temp.id('f34'), pg_temp.id('f35'))),
       pg_temp.como('g_ya_pagada', c.owner_id, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m41'), pg_temp.id('f1'), pg_temp.id('f32'))),
       pg_temp.como('g_rechazado', c.owner_id, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('m43'), pg_temp.id('f42'), pg_temp.id('f43')))
  from _c207 c;
select pg_temp.leer('o6', c.owner_id) from _c207 c;
insert into _r207 (caso, ok, detalle)
select '29 pago agrupado: el manager confirma «este pago cubre 2 facturas» (suma 25.000 = pago); cajero y manager de otro local 42501',
       pg_temp.a('g_caj') = 'ERR 42501' and pg_temp.a('g_mb') = 'ERR 42501' and pg_temp.res('g') = 'confirmado'
       and pg_temp.cj('o6', 'f29') ->> 'pago_via' = 'grupo' and pg_temp.cj('o6', 'f29') ->> 'pago_movimiento' = pg_temp.id('m29')::text
       and pg_temp.cj('o6', 'f30') ->> 'pago_estado' = 'pendiente',
       concat_ws(' / ', pg_temp.a('g_caj'), pg_temp.a('g_mb'), pg_temp.a('g'))
  from _c207 c;
insert into _r207 (caso, ok, detalle)
select '30 pago agrupado: suma que no calza, factura de otro proveedor (aunque la suma calce), una sola factura o facturas ya agrupadas → 22023',
       pg_temp.a('g_suma') = 'ERR 22023' and pg_temp.a('g_otro_prov') = 'ERR 22023' and pg_temp.a('g_uno') = 'ERR 22023'
       and pg_temp.a('g_bis') = 'ERR 22023',
       concat_ws(' / ', pg_temp.a('g_suma'), pg_temp.a('g_otro_prov'), pg_temp.a('g_uno'), pg_temp.a('g_bis'));
select pg_temp.como('gu', c.contador, format('select public.fe_pago_grupo_deshacer(%L, ''era otro'')::text', pg_temp.id('m29'))) from _c207 c;
insert into _r207 (caso, ok, detalle)
select '31 deshacer el grupo: queda registrado (vigente = false, con quién); el pago no cambió',
       pg_temp.res('gu') = 'deshecho'
       and (select count(*) = 2 and bool_and(not vigente and deshecho_por = c.contador) from public.fe_pago_grupos g where g.cash_movement_id = pg_temp.id('m29'))
       and (select status::text = 'pendiente' and amount_crc = 25000 from public.cash_movements m where m.id = pg_temp.id('m29')),
       pg_temp.a('gu')
  from _c207 c;

-- ═══ G. Nada de plata ni de Caja/Bandeja/F1 ══════════════════════════════════════════════════════════════════════
insert into _r207 (caso, ok, detalle)
select '32 resolver, deshacer, reclasificar y agrupar NO escriben cash_movements, documents ni fe_comprobantes (huella igual)',
       pg_temp.huella() = h.antes, null from _h207 h;
select pg_temp.como('w_cruce', c.owner_id, format('insert into public.fe_cruces (comprobante_id, decision, estado, resuelto_por, resuelto_rol, document_id) values (%L, ''elegir'', ''conciliada'', %L, ''owner'', %L) returning ''escribió''', pg_temp.id('f4'), c.owner_id, pg_temp.id('d4'))),
       pg_temp.como('w_clase', c.contador, format('insert into public.fe_clasificaciones (comprobante_id, clase, por, rol) values (%L, ''personal'', %L, ''contador'') returning ''escribió''', pg_temp.id('f4'), c.contador)),
       pg_temp.como('w_grupo', c.mgr_a, format('insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, confirmado_por, confirmado_rol) values (%L, %L, %L, ''manager'') returning ''escribió''', pg_temp.id('m30'), pg_temp.id('f4'), c.mgr_a)),
       pg_temp.como('w_link_ct', c.contador, format('insert into public.fe_emisor_proveedor (cedula, supplier_id) values (''310100000704'', %L) returning ''escribió''', pg_temp.id('s4'))),
       pg_temp.como('w_cfg_mgr', c.mgr_a, format('insert into public.proveedor_compras_config (supplier_id, location_id, margen_pct) values (%L, ''prueba-207'', 5) returning ''escribió''', pg_temp.id('s1'))),
       pg_temp.como('w_av_mgr', c.mgr_a, 'insert into public.compras_avisos_local (location_id, avisos_manager) values (''prueba-207'', true) returning ''escribió'''),
       pg_temp.como('w_sello', c.owner_id, format('insert into public.compras_avisos_local (location_id, avisos_manager, actualizado_por) values (''prueba-207b'', true, %L) returning ''escribió''', c.contador))
  from _c207 c;
insert into _r207 (caso, ok, detalle)
select '33 nadie escribe directo las decisiones (42501); la configuración la escribe solo el owner (contador y manager 42501) y sin falsear quién',
       pg_temp.a('w_cruce') = 'ERR 42501' and pg_temp.a('w_clase') = 'ERR 42501' and pg_temp.a('w_grupo') = 'ERR 42501'
       and pg_temp.a('w_link_ct') = 'ERR 42501' and pg_temp.a('w_cfg_mgr') = 'ERR 42501' and pg_temp.a('w_av_mgr') = 'ERR 42501'
       and pg_temp.a('w_sello') = 'ERR 42501',
       concat_ws(' / ', pg_temp.a('w_cruce'), pg_temp.a('w_clase'), pg_temp.a('w_grupo'), pg_temp.a('w_link_ct'), pg_temp.a('w_cfg_mgr'), pg_temp.a('w_av_mgr'), pg_temp.a('w_sello'));

-- ═══ H. Ficha corregida por el owner y aviso al manager (§5.4, §12.1) ════════════════════════════════════════════
select pg_temp.como('cfg12', c.owner_id,
  format('with a as (insert into public.fe_emisor_proveedor (cedula, supplier_id) values (''310100000712'', %L) returning 1), '
         || 'b as (insert into public.proveedor_compras_config (supplier_id, location_id, margen_pct, ventana_despues) values (%L, ''prueba-207'', 3, 45) returning 1) '
         || 'select ''ok'' from a, b', pg_temp.id('s12'), pg_temp.id('s12')))
  from _c207 c;
select pg_temp.leer('o7', c.owner_id) from _c207 c;
insert into _r207 (caso, ok, detalle)
select '34 el owner ajusta margen (3 %) y ventana (+45) del proveedor: la FE de 20.000 cruza con la foto de 20.500 y la de hace 40 días cruza',
       pg_temp.a('cfg12') = 'ok' and pg_temp.e('o7', 'f4') = 'conciliada' and pg_temp.e('o7', 'f5') = 'conciliada',
       concat_ws(' / ', pg_temp.a('cfg12'), pg_temp.e('o7', 'f4'), pg_temp.e('o7', 'f5'));
select pg_temp.como('av', c.owner_id, 'insert into public.compras_avisos_local (location_id, avisos_manager) values (''prueba-207'', true) returning ''ok''') from _c207 c;
select pg_temp.leer('ma8', c.mgr_a, null), pg_temp.leer('mb8', c.mgr_b, null) from _c207 c;
insert into _r207 (caso, ok, detalle)
select '35 aviso al manager: apagado al arrancar ([]); el owner lo enciende para A y el manager A lo ve, el B no; owner y contador siempre (*)',
       (select v -> 'avisos_locales' from _j207 where k = 'ma') = '[]'::jsonb
       and (select v -> 'avisos_locales' from _j207 where k = 'ma8') = '["prueba-207"]'::jsonb
       and (select v -> 'avisos_locales' from _j207 where k = 'mb8') = '[]'::jsonb
       and (select v -> 'avisos_locales' from _j207 where k = 'ct') = '["*"]'::jsonb,
       concat_ws(' / ', (select v ->> 'avisos_locales' from _j207 where k = 'ma'), (select v ->> 'avisos_locales' from _j207 where k = 'ma8'));
insert into _r207 (caso, ok, detalle)
select '36 «hoy» es Costa Rica (no UTC) y dos lecturas seguidas dan lo mismo (orden fijo, R06)',
       (select (v ->> 'hoy')::date from _j207 where k = 'o7') = (now() at time zone 'America/Costa_Rica')::date
       and pg_temp.ver(c.owner_id, 'select public.fe_conciliacion(''prueba-207'', 120)::text')
           = pg_temp.ver(c.owner_id, 'select public.fe_conciliacion(''prueba-207'', 120)::text'),
       (select v ->> 'hoy' from _j207 where k = 'o7')
  from _c207 c;

insert into _r207 (caso, ok, detalle)
select '38 resolver a mano: una recepción cuyo pago es de otro local no se elige (22023)',
       pg_temp.a('r_otro_local') = 'ERR 22023', pg_temp.a('r_otro_local');
insert into _r207 (caso, ok, detalle)
select '39 la misma clave en dos fotos → «Para revisar» con el motivo (no «en espera de recepción»); las dos fotos toman ese estado',
       pg_temp.e('o1', 'f33') = 'para_revisar' and pg_temp.cj('o1', 'f33') ->> 'motivo' = 'misma clave en 2 recepciones'
       and pg_temp.re('o1', 'd33a') = 'para_revisar' and pg_temp.re('o1', 'd33b') = 'para_revisar',
       concat_ws(' / ', pg_temp.e('o1', 'f33'), pg_temp.cj('o1', 'f33') ->> 'motivo');
insert into _r207 (caso, ok, detalle)
select '40 pago agrupado: una factura de otro local (mismo proveedor, la suma calza con un pago de 24.000) → 22023',
       pg_temp.a('g_otro_local') = 'ERR 22023', pg_temp.a('g_otro_local');
insert into _r207 (caso, ok, detalle)
select '41 pago agrupado: una factura que ya tiene su pago por la foto (pago_via recepción) → 22023 en la base, no solo en la pantalla',
       pg_temp.cj('o1', 'f1') ->> 'pago_via' = 'recepcion' and pg_temp.a('g_ya_pagada') = 'ERR 22023', pg_temp.a('g_ya_pagada');
insert into _r207 (caso, ok, detalle)
select '42 decisión A: la foto unida a un pago RECHAZADO no cuenta como pago (pago_via null) y la factura se agrupa; con pago pendiente o aprobado sí cuenta',
       pg_temp.e('o1', 'f42') = 'conciliada' and pg_temp.cj('o1', 'f42') ->> 'pago_via' is null
       and pg_temp.cj('o1', 'f1') ->> 'pago_via' = 'recepcion' and pg_temp.cj('o1', 'f1') ->> 'pago_estado' = 'pendiente'
       and pg_temp.cj('o1', 'f17') ->> 'pago_via' = 'recepcion' and pg_temp.cj('o1', 'f17') ->> 'pago_estado' = 'aprobado'
       and pg_temp.res('g_rechazado') = 'confirmado' and pg_temp.a('g_ya_pagada') = 'ERR 22023',
       concat_ws(' / ', pg_temp.cj('o1', 'f42') ->> 'pago_via', pg_temp.a('g_rechazado'));

-- ═══ J. Vuelta atrás ═════════════════════════════════════════════════════════════════════════════════════════════
-- @@207_rollback@@
insert into _r207 (caso, ok, detalle)
select '90 después de 207_rollback.sql: sin tablas, vista ni funciones de la 207; F1, Bandeja y Caja intactas',
       to_regclass('public.fe_cruces') is null and to_regclass('public.fe_clasificaciones') is null
       and to_regclass('public.fe_pago_grupos') is null and to_regclass('public.fe_emisor_proveedor') is null
       and to_regclass('public.proveedor_compras_config') is null and to_regclass('public.compras_avisos_local') is null
       and to_regclass('public.fe_comprobantes_pl') is null
       and to_regprocedure('public.fe_conciliacion(text,integer)') is null and to_regprocedure('public.fe_num(text)') is null
       and to_regprocedure('public.fe_cruce_resolver(uuid,text,uuid,integer,text)') is null
       and to_regprocedure('public.fe_reclasificar(uuid,text,text,text)') is null
       and to_regprocedure('public.fe_pago_grupo_confirmar(uuid,uuid[])') is null
       and to_regprocedure('public._fe_rol_compras()') is null and to_regprocedure('public._fe_puede_local(text)') is null
       and pg_temp.huella() = h.antes,
       null from _h207 h;

-- la 207 entra otra vez y, corrida dos veces, la segunda se para sin tocar nada (guarda)
insert into _a207 select 'j91a', pg_temp.error_de(
-- @@207_texto@@
);
insert into _a207 select 'j91b', pg_temp.error_de(
-- @@207_texto@@
);
insert into _r207 (caso, ok, detalle)
select '91 guarda: la 207 entra sobre la base sin ella y, otra vez, se para con P0001 «ya existe»',
       pg_temp.a('j91a') = 'ok' and pg_temp.a('j91b') like 'P0001 207: % ya existe: se para sin tocar nada',
       concat_ws(' / ', pg_temp.a('j91a'), pg_temp.a('j91b'));

-- @@fin@@
select n, caso, case when ok then 'OK' else 'FALLA' end as resultado, left(coalesce(detalle, ''), 300) as detalle from _r207 order by n;
select json_build_object(
  'ok', (select count(*) from _r207 where ok), 'fallas', (select count(*) from _r207 where ok is not true),
  'fallaron', (select json_agg(json_build_array(left(caso, 2), left(coalesce(detalle, ''), 200)) order by n) from _r207 where ok is not true)) as resultado;
rollback;
