-- 212_pruebas · nota de crédito / débito por referencia (mig 212). Transacción que termina en ROLLBACK: no deja nada.
-- LOCALES FICTICIOS 'prueba-212a' y 'prueba-212b', cédulas con patrón obvio (3101000212NN), «Proveedor de prueba 212-N»,
-- usuarios, sha y montos inventados. Necesita una base CON la 211 y SIN la 212: staging (cuando tenga la 211) o un
-- Postgres 16 local armado con `HASTA=211 bash scripts/sql/local_armar_base.sh <base>` (+ preludios con --local: R38).
-- Se arma y se corre con scripts/sql/212_pruebas.py (--armar [--local] | --psql "<conexión>" [--local] [--mutar todas | X]).
-- Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · casos de la tabla de códigos (src/shared/fe/refEfecto.casos.json) · la
-- migración (rota a propósito con --mutar) · la migración como texto (casos 90, 91 y 93) · la vuelta atrás.
-- Corte de los escenarios RELATIVO a hoy (T = hace 20 días, 00:00 CR), moviendo fe_ajustes (como la 209 y la 211).
begin;
-- @@preludio@@
-- las utilidades nombran objetos de la 212 (fe_referencias, _fe_notas) que recién existen después de aplicarla
set local check_function_bodies = off;
do $esquema212$
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'cash_movements' and column_name = 'status') is distinct from 'text' then
    raise exception '212_pruebas: cash_movements.status no es text como en staging/prod (local: --local)';
  end if;
  if to_regprocedure('public._fe211_puede_local(text)') is null or to_regprocedure('public.fe_gastos_por_cuenta(text,date,date)') is null then
    raise exception '212_pruebas: falta la 211';
  end if;
  if to_regprocedure('public._fe_notas(text,date)') is not null then
    raise exception '212_pruebas: la 212 ya está aplicada en esta base';
  end if;
end
$esquema212$;
create temp table _r212 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r212 to public;
grant usage on sequence _r212_n_seq to public;
create temp table _a212 (k text primary key, v text) on commit drop;
grant all on _a212 to public;
create temp table _j212 (k text primary key, v jsonb) on commit drop;
grant all on _j212 to public;
create temp table _id212 (k text primary key, id uuid) on commit drop;
grant all on _id212 to public;

create temp table _c212 on commit drop as
select '00000000-0000-4000-8212-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8212-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8212-0000000000a1'::uuid as mgr,      -- manager del local a
       '00000000-0000-4000-8212-0000000000e2'::uuid as cajero,   -- cajero del local a
       '00000000-0000-4000-8212-0000000000a2'::uuid as mgr0,     -- manager SIN local
       '00000000-0000-4000-8212-0000000000a3'::uuid as mgrb;     -- manager del local b
grant select on _c212 to public;
insert into public.locations (id, name, is_active) values ('prueba-212a', 'Local de prueba 212a', false),
  ('prueba-212b', 'Local de prueba 212b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 212"}'::jsonb from _c212 c, unnest(array[c.owner_id, c.contador, c.mgr, c.cajero, c.mgr0, c.mgrb]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c212 c, (values (1, 'owner'), (2, 'contador'), (3, 'manager'), (4, 'cajero'), (5, 'manager'), (6, 'manager')) r(i, rol)
 where p.id = (array[c.owner_id, c.contador, c.mgr, c.cajero, c.mgr0, c.mgrb])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-212a' from _c212;
insert into public.profile_locations (profile_id, location_id) select cajero, 'prueba-212a' from _c212;
insert into public.profile_locations (profile_id, location_id) select mgrb, 'prueba-212b' from _c212;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id212 where _id212.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
-- 10:00 CR del día T + n (n negativo: antes del corte)
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011226' || '310100021200' || lpad(n::text, 20, '0') || '1' || '00000212' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000212' || lpad(n::text, 2, '0') $$;
-- comprobante leído «ok» (directo a las tablas de F1). ref: clave de la factura a la que apunta (ref_* de la 199)
create function pg_temp.fe(k text, n integer, emisor integer, loc text, emision timestamptz, total numeric,
                           tipo text default 'factura', ref text default null, codigo text default null,
                           moneda text default 'CRC', ver text default '4.4', consec text default null)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, ref_tipo_doc, ref_clave,
                                      ref_codigo, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, ver, coalesce(consec, lpad(n::text, 20, '0')), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 212-' || emisor, moneda, case when moneda = 'CRC' then 1 else 500 end, total, 0, total,
          case when ref is not null then '01' end, ref, codigo, 'prueba-212/' || n || '.xml', md5('212-' || n) || md5('212b-' || n),
          'ok', 'prueba-212', coalesce(emision, now()))
  returning id into i;
  insert into _id212 values (k, i);
  return i;
end $$;
-- línea con código comercial (la llave de la 208 sale del código y la unidad)
create function pg_temp.lin(k text, num integer, codigo text, cant numeric, sub numeric, unidad text default 'Unid',
                            detalle text default null) returns void language sql as $$
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (pg_temp.id(k), num, '2300000000000', codigo, coalesce(detalle, 'Renglón de prueba 212-' || num), cant, unidad, null,
          sub / cant, sub, sub, 0, sub)
$$;
-- referencia extra (después de la 212: va a fe_referencias como lo haría fe_ingestar)
create function pg_temp.ref(k text, orden integer, numero text, codigo text) returns void language sql as $$
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id(k), orden, '01', codigo, numero)
$$;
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
create function pg_temp.anon(q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  return r;
end $$;
create function pg_temp.como(p_k text, u uuid, q text) returns text language plpgsql as $$
declare t text := pg_temp.ver(u, q);
begin
  insert into _a212 values (p_k, t) on conflict on constraint _a212_pkey do update set v = excluded.v;
  insert into _j212 values (p_k, case when t like '{%' or t like '[%' then t::jsonb end) on conflict on constraint _j212_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.a(k text) returns text language sql as $$ select v from _a212 where _a212.k = $1 $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j212 where _j212.k = $1 $$;
create function pg_temp.leer(k text, loc text default 'prueba-212a', u uuid default null) returns text language sql as
$$ select pg_temp.como(k, coalesce(u, (select owner_id from _c212)), format('select public.fe_conciliacion(%L, 400)::text', loc)) $$;
create function pg_temp.cj(k text, comp text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'comprobantes') x where x ->> 'id' = pg_temp.id(comp)::text $$;
create function pg_temp.e(k text, comp text) returns text language sql as $$ select coalesce(pg_temp.cj(k, comp) ->> 'estado', 'AUSENTE') $$;
create function pg_temp.sync(k text, loc text default 'prueba-212a') returns text language sql as
$$ select pg_temp.como(k, (select owner_id from _c212), format('select public.inv_compras_sincronizar(%L)::text', loc)) $$;
-- la nota k según _fe_notas: vínculo, efecto, origen (de la primera fila)
create function pg_temp.nv(k text) returns text language sql as
$$ select string_agg(x.vinculo || '/' || coalesce(x.efecto, '-') || '/' || x.origen, ',' order by x.factura_id)
     from public._fe_notas(null, null) x where x.nota_id = pg_temp.id(k) $$;
-- movimientos de inventario de un comprobante: «tipo:estado:motivo:cantidad», ordenados
create function pg_temp.movs(k text) returns text language sql as
$$ select coalesce(string_agg(m.tipo || ':' || m.estado || ':' || coalesce(m.motivo_estado, '-') || ':' || trim(to_char(m.cantidad, 'FM999990.####')), ','
                              order by m.fe_numero_linea, m.creado_en, m.idem_key), '')
     from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id(k) $$;
create function pg_temp.vig(k text) returns text language sql as
$$ select coalesce(string_agg(m.tipo || ':' || trim(to_char(m.cantidad, 'FM999990.####')), ',' order by m.fe_numero_linea, m.idem_key), '')
     from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id(k) and m.estado = 'vigente' $$;
create function pg_temp.decidir(k text, u uuid, nota text, decision text, factura text default null, efecto text default null,
                                texto text default 'Decisión de prueba 212', descontado boolean default false) returns text language sql as
$$ select pg_temp.como(k, u, format('select public.fe_nota_decidir(%L, %L, %L, %L, %L, %L)::text',
                                    pg_temp.id(nota), decision, pg_temp.id(factura), efecto, texto, descontado)) $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r212 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (ANTES de la 212) ─────────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t();
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'prueba-212a', 'Producto de prueba 212-' || n, 'ud', 'cocina', 'alimentos', 'alimentos', c.owner_id, 'owner'
  from _c212 c, generate_series(1, 2) n;
insert into _id212 select 'p' || n, p.id from generate_series(1, 2) n
  join public.inv_productos p on p.location_id = 'prueba-212a' and p.nombre = 'Producto de prueba 212-' || n;
-- reglas: CAJA (unidad) → producto 1 para los emisores 1..33 del local a
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-212a', pg_temp.ced(e), public._inv_llave('CAJA', '2300000000000', 'x', 'unid'), 'CAJA', '2300000000000', null, 'unid',
       pg_temp.id('p1'), 1, c.owner_id, 'owner'
  from _c212 c, generate_series(1, 33) e;

-- N1 · NC total, código 01, misma clave → anulada; N12 la rechaza Hacienda después
select pg_temp.fe('f1', 1, 1, 'prueba-212a', pg_temp.tt(5), 30000);  select pg_temp.lin('f1', 1, 'CAJA', 3, 30000);
select pg_temp.fe('n1', 101, 1, 'prueba-212a', pg_temp.tt(6), 30000, 'nota_credito', pg_temp.clave(1), '01');
select pg_temp.lin('n1', 1, 'CAJA', 3, 30000);
-- N2 · NC parcial 06, 1 de 3 cajas, línea que calza
select pg_temp.fe('f2', 2, 2, 'prueba-212a', pg_temp.tt(5), 30000);  select pg_temp.lin('f2', 1, 'CAJA', 3, 30000);
select pg_temp.fe('n2', 102, 2, 'prueba-212a', pg_temp.tt(7), 10000, 'nota_credito', pg_temp.clave(2), '06');
select pg_temp.lin('n2', 1, 'CAJA', 1, 10000);
-- N3 · NC parcial 01 (el caso real más común) → devolución (D4); N3b: 01 parcial con una línea que NO calza → por decidir
select pg_temp.fe('f3', 3, 3, 'prueba-212a', pg_temp.tt(5), 30000);  select pg_temp.lin('f3', 1, 'CAJA', 3, 30000);
select pg_temp.fe('n3', 103, 3, 'prueba-212a', pg_temp.tt(7), 10000, 'nota_credito', pg_temp.clave(3), '01');
select pg_temp.lin('n3', 1, 'CAJA', 1, 10000);
select pg_temp.fe('f3b', 4, 4, 'prueba-212a', pg_temp.tt(5), 30000); select pg_temp.lin('f3b', 1, 'CAJA', 3, 30000);
select pg_temp.fe('n3b', 104, 4, 'prueba-212a', pg_temp.tt(7), 12000, 'nota_credito', pg_temp.clave(4), '01');
select pg_temp.lin('n3b', 1, 'CAJA', 1, 10000);  select pg_temp.lin('n3b', 2, 'FLETE', 1, 2000);
-- N4 · NC 02 de 10 % con una línea «ajuste» que no calza con nada
select pg_temp.fe('f4', 5, 5, 'prueba-212a', pg_temp.tt(5), 20000);  select pg_temp.lin('f4', 1, 'CAJA', 2, 20000);
select pg_temp.fe('n4', 105, 5, 'prueba-212a', pg_temp.tt(7), 2000, 'nota_credito', pg_temp.clave(5), '02');
select pg_temp.lin('n4', 1, 'AJUSTE', 1, 2000, 'Unid', 'Ajuste de precio');
-- N5 · v4.3 con 03 (corrige monto) → ajuste de precio
select pg_temp.fe('f5', 6, 6, 'prueba-212a', pg_temp.tt(5), 20000, ver => '4.3');  select pg_temp.lin('f5', 1, 'CAJA', 2, 20000);
select pg_temp.fe('n5', 106, 6, 'prueba-212a', pg_temp.tt(7), 2000, 'nota_credito', pg_temp.clave(6), '03', ver => '4.3');
select pg_temp.lin('n5', 1, 'CAJA', 1, 2000);
-- N6 · NC que llega ANTES que su factura (hace 3 días); la factura entra después de la 212
select pg_temp.fe('n6', 107, 7, 'prueba-212a', pg_temp.tt(17), 8000, 'nota_credito', pg_temp.clave(7), '01');
select pg_temp.lin('n6', 1, 'CAJA', 1, 8000);
-- N7 · NC con una clave que no tenemos, emitida hace 18 días → sin factura; se une a mano a f7
select pg_temp.fe('n7', 108, 8, 'prueba-212a', pg_temp.tt(2), 5000, 'nota_credito', pg_temp.clave(999), '01');
select pg_temp.lin('n7', 1, 'CAJA', 1, 5000);
select pg_temp.fe('f7', 8, 8, 'prueba-212a', pg_temp.tt(1), 15000);   select pg_temp.lin('f7', 1, 'CAJA', 3, 15000);
-- N8 · la clave es de una factura de OTRO emisor (mismo total: si no se exigiera emisor, la anularía)
select pg_temp.fe('f8', 9, 9, 'prueba-212a', pg_temp.tt(5), 9000);    select pg_temp.lin('f8', 1, 'CAJA', 1, 9000);
select pg_temp.fe('n8', 109, 10, 'prueba-212a', pg_temp.tt(7), 9000, 'nota_credito', pg_temp.clave(9), '01');
select pg_temp.lin('n8', 1, 'CAJA', 1, 9000);
-- N9 · otra moneda · otro local
select pg_temp.fe('f9', 10, 11, 'prueba-212a', pg_temp.tt(5), 100, moneda => 'USD');  select pg_temp.lin('f9', 1, 'CAJA', 1, 100);
select pg_temp.fe('n9', 110, 11, 'prueba-212a', pg_temp.tt(7), 100, 'nota_credito', pg_temp.clave(10), '01');
select pg_temp.lin('n9', 1, 'CAJA', 1, 100);
select pg_temp.fe('f9b', 11, 12, 'prueba-212b', pg_temp.tt(5), 7000); select pg_temp.lin('f9b', 1, 'CAJA', 1, 7000);
select pg_temp.fe('n9b', 111, 12, 'prueba-212a', pg_temp.tt(7), 7000, 'nota_credito', pg_temp.clave(11), '01');
select pg_temp.lin('n9b', 1, 'CAJA', 1, 7000);
-- N10 · dos NC parciales que suman el total
select pg_temp.fe('f10', 12, 13, 'prueba-212a', pg_temp.tt(5), 40000); select pg_temp.lin('f10', 1, 'CAJA', 4, 40000);
select pg_temp.fe('n10a', 112, 13, 'prueba-212a', pg_temp.tt(6), 20000, 'nota_credito', pg_temp.clave(12), '06');
select pg_temp.lin('n10a', 1, 'CAJA', 2, 20000);
select pg_temp.fe('n10b', 113, 13, 'prueba-212a', pg_temp.tt(7), 20000, 'nota_credito', pg_temp.clave(12), '06');
select pg_temp.lin('n10b', 1, 'CAJA', 2, 20000);
-- N11 · las NC suman MÁS que la factura
select pg_temp.fe('f11', 13, 14, 'prueba-212a', pg_temp.tt(5), 10000); select pg_temp.lin('f11', 1, 'CAJA', 1, 10000);
select pg_temp.fe('n11', 114, 14, 'prueba-212a', pg_temp.tt(7), 15000, 'nota_credito', pg_temp.clave(13), '06');
select pg_temp.lin('n11', 1, 'CAJA', 1, 15000);
-- N13 · factura HISTÓRICA (antes del corte) anulada por una NC posterior al corte
select pg_temp.fe('fh', 14, 15, 'prueba-212a', pg_temp.tt(-10), 6000); select pg_temp.lin('fh', 1, 'CAJA', 1, 6000);
select pg_temp.fe('nh', 115, 15, 'prueba-212a', pg_temp.tt(2), 6000, 'nota_credito', pg_temp.clave(14), '01');
select pg_temp.lin('nh', 1, 'CAJA', 1, 6000);
-- N14 · Numero = consecutivo de 20 dígitos: una sola factura del emisor → une · dos con el mismo consecutivo → no
select pg_temp.fe('f14', 15, 16, 'prueba-212a', pg_temp.tt(5), 5000);  select pg_temp.lin('f14', 1, 'CAJA', 1, 5000);
select pg_temp.fe('n14', 116, 16, 'prueba-212a', pg_temp.tt(7), 5000, 'nota_credito', lpad('15', 20, '0'), '01');
select pg_temp.lin('n14', 1, 'CAJA', 1, 5000);
select pg_temp.fe('f14b', 16, 17, 'prueba-212a', pg_temp.tt(5), 5000, consec => '00100001010000000777');
select pg_temp.fe('f14c', 17, 17, 'prueba-212a', pg_temp.tt(6), 5000, consec => '00100001010000000777');
select pg_temp.fe('n14b', 117, 17, 'prueba-212a', pg_temp.tt(7), 5000, 'nota_credito', '00100001010000000777', '01');
-- N15 · NC con 3 referencias a 2 facturas: anula las dos (cada una por su total) · N15c: dos facturas, código 06 → a mano
select pg_temp.fe('f15a', 18, 18, 'prueba-212a', pg_temp.tt(5), 3000); select pg_temp.lin('f15a', 1, 'CAJA', 1, 3000);
select pg_temp.fe('f15b', 19, 18, 'prueba-212a', pg_temp.tt(5), 4000); select pg_temp.lin('f15b', 1, 'CAJA', 1, 4000);
select pg_temp.fe('n15', 118, 18, 'prueba-212a', pg_temp.tt(7), 7000, 'nota_credito', pg_temp.clave(18), '01');
select pg_temp.fe('n15c', 119, 18, 'prueba-212a', pg_temp.tt(7), 2000, 'nota_credito', pg_temp.clave(18), '06');
-- N16 · ND
select pg_temp.fe('f16', 20, 19, 'prueba-212a', pg_temp.tt(5), 10000); select pg_temp.lin('f16', 1, 'CAJA', 1, 10000);
select pg_temp.fe('nd16', 120, 19, 'prueba-212a', pg_temp.tt(7), 1500, 'nota_debito', pg_temp.clave(20), '10');
select pg_temp.lin('nd16', 1, 'CAJA', 1, 1500);
-- N17 · factura pagada (foto con su clave, pago aprobado) y DESPUÉS una NC de devolución → saldo a favor
select pg_temp.fe('f17', 21, 20, 'prueba-212a', pg_temp.tt(3), 12000); select pg_temp.lin('f17', 1, 'CAJA', 3, 12000);
insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, approved_at, created_at)
select c.owner_id, 'egreso_mercaderia', 12000, 'Prueba 212 pago f17', 'aprobado', 'prueba-212a', pg_temp.tt(4), pg_temp.tt(4) from _c212 c;
insert into _id212 select 'm17', id from public.cash_movements where description = 'Prueba 212 pago f17';
insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
values ('prueba-212/17.jpg', md5('foto-212-17'), pg_temp.clave(21), 'factura',
        jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(20), 'clave_fe', pg_temp.clave(21), 'moneda', 'CRC', 'total', 12000),
        'procesado', pg_temp.id('m17'), pg_temp.tt(4));
select pg_temp.fe('n17', 121, 20, 'prueba-212a', pg_temp.tt(8), 4000, 'nota_credito', pg_temp.clave(21), '06');
select pg_temp.lin('n17', 1, 'CAJA', 1, 4000);
update public.fe_comprobantes set recibido_en = pg_temp.tt(8) where id = pg_temp.id('n17');
-- N19 · factura que SUSTITUYE a otra (código 16)
select pg_temp.fe('f19old', 22, 21, 'prueba-212a', pg_temp.tt(5), 6000); select pg_temp.lin('f19old', 1, 'CAJA', 1, 6000);
select pg_temp.fe('f19', 23, 21, 'prueba-212a', pg_temp.tt(6), 6500, 'factura', pg_temp.clave(22), '16');   -- otro total: no es «refacturación»
select pg_temp.lin('f19', 1, 'CAJA', 1, 6500);
-- N20 · devolución mayor a lo comprado (devuelven 5, compraron 2)
select pg_temp.fe('f20', 24, 22, 'prueba-212a', pg_temp.tt(5), 20000); select pg_temp.lin('f20', 1, 'CAJA', 2, 20000);
select pg_temp.fe('n20', 124, 22, 'prueba-212a', pg_temp.tt(7), 5000, 'nota_credito', pg_temp.clave(24), '06');
select pg_temp.lin('n20', 1, 'CAJA', 5, 5000);
-- A · factura del local b con su NC (el cajero del local a no la ve)
select pg_temp.fe('f30', 30, 25, 'prueba-212b', pg_temp.tt(5), 9000);  select pg_temp.lin('f30', 1, 'CAJA', 1, 9000);
select pg_temp.fe('n30', 130, 25, 'prueba-212b', pg_temp.tt(7), 1000, 'nota_credito', pg_temp.clave(30), '02');
-- N27 (ronda 2) · NC informativa (08) por el total de la factura → no anula ni baja el esperado; v4.3 02 (corrige texto) igual
select pg_temp.fe('f27', 31, 26, 'prueba-212a', pg_temp.tt(5), 10000); select pg_temp.lin('f27', 1, 'CAJA', 1, 10000);
select pg_temp.fe('n27', 131, 26, 'prueba-212a', pg_temp.tt(7), 10000, 'nota_credito', pg_temp.clave(31), '08');
select pg_temp.lin('n27', 1, 'CAJA', 1, 10000);
select pg_temp.fe('f27v', 32, 27, 'prueba-212a', pg_temp.tt(5), 5000, ver => '4.3'); select pg_temp.lin('f27v', 1, 'CAJA', 1, 5000);
select pg_temp.fe('n27v', 132, 27, 'prueba-212a', pg_temp.tt(7), 5000, 'nota_credito', pg_temp.clave(32), '02', ver => '4.3');
select pg_temp.lin('n27v', 1, 'CAJA', 1, 5000);
-- N28 (ronda 2) · devolución 06 de 6000 + informativa 17 de 6000 en una factura de 10000 → no «excede»
select pg_temp.fe('f28', 33, 28, 'prueba-212a', pg_temp.tt(5), 10000); select pg_temp.lin('f28', 1, 'CAJA', 2, 10000);
select pg_temp.fe('n28a', 133, 28, 'prueba-212a', pg_temp.tt(6), 6000, 'nota_credito', pg_temp.clave(33), '06');
select pg_temp.lin('n28a', 1, 'CAJA', 1, 6000);
select pg_temp.fe('n28b', 134, 28, 'prueba-212a', pg_temp.tt(7), 6000, 'nota_credito', pg_temp.clave(33), '17');
select pg_temp.lin('n28b', 1, 'CAJA', 1, 6000);
-- H27 (ronda 2) · FE HISTÓRICA de 8000 con una NC informativa (11) de 2000 y una foto de 8000 sin clave, 2 días después:
-- la foto empareja con la histórica por el total SIN restar la informativa
select pg_temp.fe('fh27', 34, 29, 'prueba-212a', pg_temp.tt(-10), 8000); select pg_temp.lin('fh27', 1, 'CAJA', 1, 8000);
select pg_temp.fe('nh27', 135, 29, 'prueba-212a', pg_temp.tt(-9), 2000, 'nota_credito', pg_temp.clave(34), '11');
select pg_temp.lin('nh27', 1, 'CAJA', 1, 2000);
insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
select c.owner_id, 'egreso_mercaderia', 8000, 'Prueba 212 foto fh27', 'pendiente', 'prueba-212a', pg_temp.tt(-8) from _c212 c;
insert into _id212 select 'm27', id from public.cash_movements where description = 'Prueba 212 foto fh27';
insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
values ('prueba-212/h27.jpg', md5('foto-212-h27'), null, 'factura',
        jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(29), 'moneda', 'CRC', 'total', 8000),
        'procesado', pg_temp.id('m27'), pg_temp.tt(-8));
insert into _id212 select 'dh27', id from public.documents where image_path = 'prueba-212/h27.jpg';
-- N29 (ronda 3) · NC 01 por el total + informativa 08 de 500 en una factura de 10000 → la 08 queda sin_efecto (no «anula»):
-- esperado 0, no −500
select pg_temp.fe('f29', 36, 30, 'prueba-212a', pg_temp.tt(5), 10000); select pg_temp.lin('f29', 1, 'CAJA', 1, 10000);
select pg_temp.fe('n29a', 136, 30, 'prueba-212a', pg_temp.tt(6), 10000, 'nota_credito', pg_temp.clave(36), '01');
select pg_temp.lin('n29a', 1, 'CAJA', 1, 10000);
select pg_temp.fe('n29b', 137, 30, 'prueba-212a', pg_temp.tt(7), 500, 'nota_credito', pg_temp.clave(36), '08');
select pg_temp.lin('n29b', 1, 'CAJA', 1, 500);
-- N30 (ronda 3) · devolución 06 de 12000 (excede) + informativa 17 de 300 en una factura de 10000 → la 17 sin_efecto:
-- esperado −2000, no −2300
select pg_temp.fe('f30x', 37, 31, 'prueba-212a', pg_temp.tt(5), 10000); select pg_temp.lin('f30x', 1, 'CAJA', 1, 10000);
select pg_temp.fe('n30a', 138, 31, 'prueba-212a', pg_temp.tt(6), 12000, 'nota_credito', pg_temp.clave(37), '06');
select pg_temp.lin('n30a', 1, 'CAJA', 1, 12000);
select pg_temp.fe('n30b', 139, 31, 'prueba-212a', pg_temp.tt(7), 300, 'nota_credito', pg_temp.clave(37), '17');
select pg_temp.lin('n30b', 1, 'CAJA', 1, 300);
-- N31 (ronda 3) · factura de 10000 pagada y DESPUÉS una NC 01 por el total + una informativa 08 de 500 → saldo a favor
-- 10000 (la informativa no entra), no 10500
select pg_temp.fe('f31', 38, 32, 'prueba-212a', pg_temp.tt(3), 10000); select pg_temp.lin('f31', 1, 'CAJA', 1, 10000);
insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, approved_at, created_at)
select c.owner_id, 'egreso_mercaderia', 10000, 'Prueba 212 pago f31', 'aprobado', 'prueba-212a', pg_temp.tt(4), pg_temp.tt(4) from _c212 c;
insert into _id212 select 'm31', id from public.cash_movements where description = 'Prueba 212 pago f31';
insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
values ('prueba-212/31.jpg', md5('foto-212-31'), pg_temp.clave(38), 'factura',
        jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(32), 'clave_fe', pg_temp.clave(38), 'moneda', 'CRC', 'total', 10000),
        'procesado', pg_temp.id('m31'), pg_temp.tt(4));
select pg_temp.fe('n31a', 140, 32, 'prueba-212a', pg_temp.tt(8), 10000, 'nota_credito', pg_temp.clave(38), '01');
select pg_temp.lin('n31a', 1, 'CAJA', 1, 10000);
select pg_temp.fe('n31b', 141, 32, 'prueba-212a', pg_temp.tt(8), 500, 'nota_credito', pg_temp.clave(38), '08');
select pg_temp.lin('n31b', 1, 'CAJA', 1, 500);
update public.fe_comprobantes set recibido_en = pg_temp.tt(8) where id in (pg_temp.id('n31a'), pg_temp.id('n31b'));
-- N32 (ronda 3) · NC 01 por el total que el dueño marca a mano «sin efecto» (efecto_manual) → la factura no queda anulada
select pg_temp.fe('f32', 39, 33, 'prueba-212a', pg_temp.tt(5), 10000); select pg_temp.lin('f32', 1, 'CAJA', 1, 10000);
select pg_temp.fe('n32', 142, 33, 'prueba-212a', pg_temp.tt(7), 10000, 'nota_credito', pg_temp.clave(39), '01');
select pg_temp.lin('n32', 1, 'CAJA', 1, 10000);
-- S · NC sin referencia (leída «revisar» por el lector) y NC rechazada
select pg_temp.fe('nsr', 125, 23, 'prueba-212a', pg_temp.tt(7), 1000, 'nota_credito');
update public.fe_comprobantes set estado_parseo = 'revisar', motivo = 'nota sin InformacionReferencia/Numero' where id = pg_temp.id('nsr');

-- ANTES (cuerpos de la 211): un «Actualizar» crea las compras y los nc de hoy; foto de Caja y pagos
select pg_temp.sync('sync0');
create temp table _caja212 on commit drop as
select (select md5(coalesce(string_agg(m::text, '|' order by m.id), '')) from public.cash_movements m) as cm,
       (select md5(coalesce(string_agg(g::text, '|' order by g.id), '')) from public.fe_pago_grupos g) as pg;
select pg_temp.ok('00 antes: la NC total N1 genera hoy un nc y las compras de f1 siguen en el costo (el problema)',
       pg_temp.vig('f1') = 'compra:3' and pg_temp.vig('n1') = 'nc:-3', pg_temp.movs('f1') || ' | ' || pg_temp.movs('n1'));
select pg_temp.ok('00b antes: la NC de otro emisor (N8) igual resta stock (no se exige emisor)',
       pg_temp.vig('n8') = 'nc:-1', pg_temp.movs('n8'));

-- ═══ La 212 ══════════════════════════════════════════════════════════════════════════════════════════════════════
-- @@212@@

-- referencias extra (como las guardaría fe_ingestar): N15 con 3 (2 facturas) · N15c con 2 facturas de código 06
select pg_temp.ref('n15', 2, pg_temp.clave(19), '01');
select pg_temp.ref('n15', 3, pg_temp.clave(18), '01');
select pg_temp.ref('n15c', 2, pg_temp.clave(19), '06');

-- ═══ Tabla de códigos: la misma que vitest (contrato) ══════════════════════════════════════════════════════════════
create temp table _cr212 (id text, version text, codigo text, esperado text) on commit drop;
-- @@casos_ref@@
select pg_temp.ok('C ' || c.id || ' fe_ref_efecto(' || coalesce(quote_literal(c.version), 'null') || ', ' || coalesce(quote_literal(c.codigo), 'null') || ')',
       public.fe_ref_efecto(c.version, c.codigo) is not distinct from c.esperado,
       coalesce(public.fe_ref_efecto(c.version, c.codigo), 'null') || ' ≠ ' || c.esperado)
  from _cr212 c order by c.id;
select pg_temp.ok('C* la tabla de casos llegó (≥ 25) y fe_ref_efecto es inmutable, sin search_path; authenticated sí, anon no',
       (select count(*) from _cr212) >= 25
       and (select p.provolatile = 'i' and p.proconfig is null from pg_proc p where p.oid = 'public.fe_ref_efecto(text,text)'::regprocedure)
       and has_function_privilege('authenticated', 'public.fe_ref_efecto(text,text)', 'execute')
       and not has_function_privilege('anon', 'public.fe_ref_efecto(text,text)', 'execute'));

-- ═══ B. Backfill ════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('B1 backfill: una fila orden 1 por cada comprobante con ref_clave o ref_codigo (con su clave o consecutivo)',
       (select count(*) from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id
         where c.fuente = 'prueba-212' and r.orden = 1)
       = (select count(*) from public.fe_comprobantes c where c.fuente = 'prueba-212' and (c.ref_clave is not null or c.ref_codigo is not null))
       and (select r.clave_ref from public.fe_referencias r where r.comprobante_id = pg_temp.id('n1') and r.orden = 1) = pg_temp.clave(1)
       and (select r.consecutivo_ref from public.fe_referencias r where r.comprobante_id = pg_temp.id('n14') and r.orden = 1) = lpad('15', 20, '0')
       and (select r.clave_ref is null and r.consecutivo_ref is null from public.fe_referencias r where r.comprobante_id = pg_temp.id('n7')) is false);
select pg_temp.ok('B2 N15: 3 filas en fe_referencias',
       (select count(*) from public.fe_referencias r where r.comprobante_id = pg_temp.id('n15')) = 3);

-- ═══ N. Reglas (después de la 212) ════════════════════════════════════════════════════════════════════════════════
-- N6: la factura entra DESPUÉS de leer la nota
select pg_temp.ok('N6a la NC que llegó antes que su factura (3 días) → espera_factura',
       pg_temp.nv('n6') = 'espera_factura/-/auto', pg_temp.nv('n6'));
select pg_temp.leer('L1');
select pg_temp.ok('N6b en el cruce: «Nota: esperando su factura» (nota_espera_factura)', pg_temp.e('L1', 'n6') = 'nota_espera_factura', pg_temp.e('L1', 'n6'));
select pg_temp.fe('f6', 7, 7, 'prueba-212a', pg_temp.tt(16), 24000);  select pg_temp.lin('f6', 1, 'CAJA', 3, 24000);
select pg_temp.ok('N6c entra la factura → la nota queda unida sola (devolución por la línea que calza), y leerla dos veces da lo mismo',
       pg_temp.nv('n6') = 'unida/devolucion/auto' and pg_temp.nv('n6') = pg_temp.nv('n6'), pg_temp.nv('n6'));

select pg_temp.sync('sync1');
select pg_temp.leer('L2');
select pg_temp.ok('N1 NC total 01 → factura anulada_nc; sus compras «reemplazado» (anulada_nc:<nota>) y la nota sin movimiento vigente',
       pg_temp.e('L2', 'f1') = 'anulada_nc' and pg_temp.vig('f1') = '' and pg_temp.vig('n1') = ''
       and pg_temp.movs('f1') = 'compra:reemplazado:anulada_nc:' || right(pg_temp.clave(101), 10) || ':3'
       and pg_temp.cj('L2', 'f1') ->> 'nc_efecto' = 'anula',
       pg_temp.e('L2', 'f1') || ' | ' || pg_temp.movs('f1') || ' | ' || pg_temp.movs('n1'));
select pg_temp.ok('N1b el resultado del «Actualizar» cuenta las compras anuladas',
       (pg_temp.j('sync1') ->> 'anuladas')::int >= 1, pg_temp.a('sync1'));
select pg_temp.ok('N2 NC parcial 06 (1 de 3 cajas) → nc −1 con el producto de la factura; la compra sigue igual (promedio igual)',
       pg_temp.vig('n2') = 'nc:-1' and pg_temp.vig('f2') = 'compra:3' and pg_temp.nv('n2') = 'unida/devolucion/auto'
       and (select m.producto_id from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('n2') and m.estado = 'vigente')
           = (select m.producto_id from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('f2') and m.estado = 'vigente')
       and pg_temp.e('L2', 'f2') <> 'anulada_nc' and (pg_temp.cj('L2', 'f2') ->> 'esperado')::numeric = 20000,
       pg_temp.movs('n2') || ' | ' || pg_temp.nv('n2'));
select pg_temp.ok('N3 NC parcial 01 → devolución (D4): nc −1',
       pg_temp.nv('n3') = 'unida/devolucion/auto' and pg_temp.vig('n3') = 'nc:-1', pg_temp.nv('n3') || ' | ' || pg_temp.movs('n3'));
select pg_temp.ok('N3b NC parcial 01 con una línea que NO calza → por decidir: sin movimiento y la nota a «Para revisar»',
       pg_temp.nv('n3b') = 'unida/por_decidir/auto' and pg_temp.vig('n3b') = '' and pg_temp.e('L2', 'n3b') = 'para_revisar',
       pg_temp.nv('n3b') || ' | ' || pg_temp.movs('n3b'));
select pg_temp.ok('N4 NC 02 de 10 % → ajuste de precio: ningún movimiento; esperado −10 %',
       pg_temp.nv('n4') = 'unida/ajuste_precio/auto' and pg_temp.vig('n4') = '' and pg_temp.vig('f4') = 'compra:2'
       and (pg_temp.cj('L2', 'f4') ->> 'esperado')::numeric = 18000 and pg_temp.e('L2', 'n4') = 'nota_credito',
       pg_temp.nv('n4') || ' | ' || pg_temp.movs('n4'));
select pg_temp.ok('N4c la línea «ajuste» de la NC 02 no se ofrece en la cola como producto nuevo',
       pg_temp.ver(c.owner_id, 'select count(*)::text from jsonb_array_elements(public.inv_cola(''prueba-212a'') -> ''grupos'') g where g ->> ''codigo'' = ''AJUSTE''') = '0')
  from _c212 c;
select pg_temp.como('G1', c.owner_id, format('select public.fe_gastos_por_cuenta(''prueba-212a'', %L, %L)::text', pg_temp.d(30), pg_temp.d(0))) from _c212 c;
select pg_temp.ok('N4g gastos: las líneas de NC sin cuenta propia (el «ajuste» de N4 y el flete de N3b) heredan la cuenta de su factura (alimentos, −4000, «heredada»); nada queda «sin cuenta»',
       exists (select 1 from jsonb_array_elements(pg_temp.j('G1') -> 'cuentas') x
                where x ->> 'cuenta' = 'alimentos' and x ->> 'origen' = 'heredada' and (x ->> 'monto_crc')::numeric = -4000)
       and not exists (select 1 from jsonb_array_elements(pg_temp.j('G1') -> 'cuentas') x where x ->> 'origen' = 'sin_cuenta'),
       pg_temp.a('G1'));
-- ronda 2: «sin movimiento» = ninguno vigente NI «a confirmar» (el nc de N5 caería en a_confirmar por costo raro y
-- vig() no lo veía: la mutación nc_sin_efecto_a_stock no mordía N5)
select pg_temp.ok('N5 v4.3: 03 → ajuste de precio (sin movimiento vigente ni a confirmar); 02 → sin efecto (tabla)',
       pg_temp.nv('n5') = 'unida/ajuste_precio/auto' and public.fe_ref_efecto('4.3', '02') = 'sin_efecto'
       and not exists (select 1 from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('n5') and m.estado <> 'reemplazado'),
       pg_temp.nv('n5') || ' | ' || pg_temp.movs('n5'));
select pg_temp.ok('N6d la NC de N6 ya unida genera su devolución en el «Actualizar» siguiente',
       pg_temp.vig('n6') = 'nc:-1', pg_temp.movs('n6'));
select pg_temp.ok('N7a NC con clave que no tenemos, día 18 → sin_factura (en el cruce, «Nota sin su factura»)',
       pg_temp.nv('n7') = 'sin_factura/-/auto' and pg_temp.e('L2', 'n7') = 'nota_sin_factura', pg_temp.nv('n7') || ' ' || pg_temp.e('L2', 'n7'));
select pg_temp.ok('N8 clave de una factura de OTRO emisor → no une, no anula, no toca costos (vínculo otro_emisor, a revisar)',
       pg_temp.nv('n8') = 'otro_emisor/-/auto' and pg_temp.e('L2', 'f8') <> 'anulada_nc' and pg_temp.vig('f8') = 'compra:1'
       and pg_temp.vig('n8') = '' and pg_temp.e('L2', 'n8') = 'para_revisar',
       pg_temp.nv('n8') || ' | ' || pg_temp.e('L2', 'f8') || ' | ' || pg_temp.movs('n8'));
select pg_temp.ok('N9 otra moneda · otro local → no se une sola',
       pg_temp.nv('n9') = 'otra_moneda/-/auto' and pg_temp.nv('n9b') = 'otro_local/-/auto' and pg_temp.vig('n9b') = '',
       pg_temp.nv('n9') || ' ' || pg_temp.nv('n9b'));
select pg_temp.ok('N10 dos NC parciales que suman el total → anulada_nc; ninguna mueve stock',
       pg_temp.e('L2', 'f10') = 'anulada_nc' and pg_temp.vig('f10') = '' and pg_temp.vig('n10a') = '' and pg_temp.vig('n10b') = '',
       pg_temp.e('L2', 'f10') || ' | ' || pg_temp.nv('n10a'));
select pg_temp.ok('N11 Σ NC > total → «Para revisar» (las notas suman más), sin efecto en costos',
       pg_temp.e('L2', 'f11') = 'para_revisar' and pg_temp.cj('L2', 'f11') ->> 'motivo' like 'las notas de crédito suman más%'
       and pg_temp.nv('n11') = 'unida/excede/auto' and pg_temp.vig('f11') = 'compra:1' and pg_temp.vig('n11') = '',
       pg_temp.e('L2', 'f11') || ' | ' || pg_temp.nv('n11'));
select pg_temp.ok('N13 NC de factura histórica: fuera del cruce (la factura no aparece), la nota «Nota de crédito»; costos D7: compras fuera',
       pg_temp.nv('nh') = 'historica/anula/auto' and pg_temp.e('L2', 'fh') = 'AUSENTE' and pg_temp.e('L2', 'nh') = 'nota_credito'
       and pg_temp.vig('fh') = '' and pg_temp.movs('fh') like 'compra:reemplazado:anulada_nc:%',
       pg_temp.nv('nh') || ' | ' || pg_temp.movs('fh'));
select pg_temp.ok('N14 consecutivo de 20 dígitos: una sola factura del emisor → une · dos con el mismo consecutivo → no',
       pg_temp.nv('n14') = 'unida/anula/auto' and pg_temp.nv('n14b') in ('espera_factura/-/auto', 'sin_factura/-/auto'),
       pg_temp.nv('n14') || ' ' || pg_temp.nv('n14b'));
select pg_temp.ok('N15 3 referencias a 2 facturas, todas «anula», y suman → las dos anuladas (cada una por su total)',
       pg_temp.nv('n15') = 'unida/anula/auto,unida/anula/auto' and pg_temp.e('L2', 'f15a') = 'anulada_nc' and pg_temp.e('L2', 'f15b') = 'anulada_nc'
       and (select sum(x.monto) from public._fe_notas(null, null) x where x.nota_id = pg_temp.id('n15')) = 7000,
       pg_temp.nv('n15'));
select pg_temp.ok('N15c dos facturas con código 06 → varias_facturas: no se reparte, a mano', pg_temp.nv('n15c') = 'varias_facturas/-/auto', pg_temp.nv('n15c'));
select pg_temp.ok('N16 ND → sube el esperado; 0 movimientos',
       (pg_temp.cj('L2', 'f16') ->> 'esperado')::numeric = 11500 and pg_temp.movs('nd16') = '' and pg_temp.nv('nd16') = 'unida/debito/auto',
       pg_temp.cj('L2', 'f16')::text);
select pg_temp.ok('N17 factura pagada + NC posterior → saldo a favor 4000 (y «pagada con NC posterior»)',
       (pg_temp.cj('L2', 'f17') ->> 'saldo_a_favor')::numeric = 4000 and (pg_temp.cj('L2', 'f17') ->> 'pagada_con_nc_posterior')::boolean,
       pg_temp.cj('L2', 'f17')::text);
select pg_temp.como('SF1', c.contador, 'select public.fe_saldos_a_favor(''prueba-212a'')::text') from _c212 c;
select pg_temp.ok('N17b fe_saldos_a_favor lista la factura con su saldo',
       exists (select 1 from jsonb_array_elements(pg_temp.j('SF1') -> 'saldos') s where s ->> 'factura_id' = pg_temp.id('f17')::text and (s ->> 'saldo')::numeric = 4000),
       pg_temp.a('SF1'));
-- ronda 2 (decisión del dueño, 1-dic): los saldos a favor los ven SOLO owner y contador
select pg_temp.leer('LM', 'prueba-212a', (select mgr from _c212));
select pg_temp.ok('N18e fe_saldos_a_favor: manager de SU local (con y sin local en el pedido) y cajero → 42501; owner y contador sí',
       pg_temp.ver(c.mgr, 'select public.fe_saldos_a_favor(''prueba-212a'')::text') like 'ERR 42501%'
       and pg_temp.ver(c.mgr, 'select public.fe_saldos_a_favor(null)::text') like 'ERR 42501%'
       and pg_temp.ver(c.cajero, 'select public.fe_saldos_a_favor(''prueba-212a'')::text') like 'ERR 42501%'
       and pg_temp.ver(c.owner_id, 'select public.fe_saldos_a_favor(''prueba-212a'')::text') like '{%'
       and pg_temp.a('SF1') like '{%',
       pg_temp.ver(c.mgr, 'select public.fe_saldos_a_favor(''prueba-212a'')::text'))
  from _c212 c;
select pg_temp.ok('N18f fe_conciliacion: el manager del local ve la factura f17 pero con saldo_a_favor 0 (el owner, 4000)',
       pg_temp.cj('LM', 'f17') is not null and (pg_temp.cj('LM', 'f17') ->> 'saldo_a_favor')::numeric = 0
       and (pg_temp.cj('L2', 'f17') ->> 'saldo_a_favor')::numeric = 4000,
       coalesce(pg_temp.cj('LM', 'f17') ->> 'saldo_a_favor', 'AUSENTE'));
select pg_temp.decidir('D17', c.contador, 'n17', 'efecto', texto => 'El proveedor lo rebajó en la factura siguiente', descontado => true) from _c212 c;
select pg_temp.leer('L3');
select pg_temp.ok('N17c «Ya lo descontaron» → saldo 0, la nota sigue siendo devolución (el efecto no cambia)',
       (pg_temp.cj('L3', 'f17') ->> 'saldo_a_favor')::numeric = 0 and pg_temp.nv('n17') = 'unida/devolucion/auto', pg_temp.a('D17'));
select pg_temp.ok('N19 factura con código 16 → las dos «¿Reemplaza a…?» (para revisar); ningún efecto en costos',
       pg_temp.e('L2', 'f19') = 'para_revisar' and pg_temp.e('L2', 'f19old') = 'para_revisar'
       and pg_temp.cj('L2', 'f19') ->> 'motivo' like '¿Reemplaza a …%' and pg_temp.vig('f19') = 'compra:1' and pg_temp.vig('f19old') = 'compra:1',
       pg_temp.e('L2', 'f19') || ' ' || pg_temp.e('L2', 'f19old'));
select pg_temp.como('X19', c.owner_id, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''La reemplazó la nueva'')::text', pg_temp.id('f19old'))) from _c212 c;
select pg_temp.leer('L4');
select pg_temp.ok('N19b descartada la vieja, la nueva deja de pedir decisión',
       pg_temp.e('L4', 'f19old') = 'descartada' and coalesce(pg_temp.cj('L4', 'f19') ->> 'motivo', '') not like '¿Reemplaza%',
       pg_temp.e('L4', 'f19') || ' ' || (pg_temp.cj('L4', 'f19') ->> 'motivo'));
select pg_temp.ok('N20 devolución mayor a lo comprado → tope 2 (lo comprado) y la nota a «Para revisar»',
       (select string_agg(m.tipo || ':' || trim(to_char(m.cantidad, 'FM999990.####')), ',') from public.inv_movimientos m
         where m.fe_comprobante_id = pg_temp.id('n20') and m.estado <> 'reemplazado') = 'nc:-2' and pg_temp.e('L2', 'n20') = 'para_revisar'
       and pg_temp.cj('L2', 'n20') ->> 'motivo' like 'devolvieron más%', pg_temp.movs('n20') || ' | ' || (pg_temp.cj('L2', 'n20') ->> 'motivo'));
select pg_temp.ok('N21 NC sin referencia leída «revisar» → sigue «Para revisar» por lectura',
       pg_temp.e('L2', 'nsr') = 'para_revisar' and pg_temp.nv('nsr') = 'no_cuenta/-/auto', pg_temp.nv('nsr'));
select pg_temp.ok('N22 la nota unida dice a qué factura corrige (factura_ref con su clave)',
       pg_temp.cj('L2', 'n2') -> 'factura_ref' ->> 'clave_fin' = right(pg_temp.clave(2), 10) and pg_temp.cj('L2', 'n2') ->> 'factura_id' = pg_temp.id('f2')::text
       and pg_temp.cj('L2', 'n2') ->> 'nc_efecto' = 'devolucion', (pg_temp.cj('L2', 'n2'))::text);
select pg_temp.ok('N27 NC informativa (08) y v4.3 02 por el total → sin_efecto: la factura NO queda anulada, las compras siguen y la nota no mueve stock',
       pg_temp.nv('n27') = 'unida/sin_efecto/auto' and pg_temp.nv('n27v') = 'unida/sin_efecto/auto'
       and pg_temp.e('L2', 'f27') <> 'anulada_nc' and pg_temp.e('L2', 'f27v') <> 'anulada_nc'
       and pg_temp.vig('f27') = 'compra:1' and pg_temp.vig('f27v') = 'compra:1' and pg_temp.vig('n27') = '' and pg_temp.vig('n27v') = '',
       pg_temp.nv('n27') || ' ' || pg_temp.nv('n27v') || ' | ' || pg_temp.e('L2', 'f27') || ' | ' || pg_temp.movs('f27'));
select pg_temp.ok('N27b en el cruce, la informativa no baja el esperado (10000 y 5000)',
       (pg_temp.cj('L2', 'f27') ->> 'esperado')::numeric = 10000 and (pg_temp.cj('L2', 'f27v') ->> 'esperado')::numeric = 5000,
       (pg_temp.cj('L2', 'f27') ->> 'esperado') || ' ' || (pg_temp.cj('L2', 'f27v') ->> 'esperado'));
select pg_temp.ok('N28 devolución 6000 + informativa 6000 sobre 10000 → no «excede»: devolución y sin_efecto, esperado 4000',
       pg_temp.nv('n28a') = 'unida/devolucion/auto' and pg_temp.nv('n28b') = 'unida/sin_efecto/auto'
       and coalesce(pg_temp.cj('L2', 'f28') ->> 'motivo', '') not like 'las notas de crédito suman más%'
       and (pg_temp.cj('L2', 'f28') ->> 'esperado')::numeric = 4000 and pg_temp.vig('n28a') = 'nc:-1' and pg_temp.vig('n28b') = '',
       pg_temp.nv('n28a') || ' ' || pg_temp.nv('n28b') || ' | ' || (pg_temp.cj('L2', 'f28'))::text);
select pg_temp.ok('H27 foto ↔ FE histórica: la NC informativa no resta del total → la foto de 8000 queda fe_historica con esa FE',
       pg_temp.nv('nh27') = 'historica/sin_efecto/auto'
       and (select x ->> 'estado' = 'fe_historica' and x #>> '{historica,id}' = pg_temp.id('fh27')::text
              from jsonb_array_elements(pg_temp.j('L2') -> 'recepciones') x where x ->> 'document_id' = pg_temp.id('dh27')::text),
       pg_temp.nv('nh27') || ' | ' || coalesce((select x::text from jsonb_array_elements(pg_temp.j('L2') -> 'recepciones') x
                                                 where x ->> 'document_id' = pg_temp.id('dh27')::text), 'AUSENTE'));
select pg_temp.ok('N29 NC 01 por el total + informativa 08 → la 01 anula y la 08 queda sin_efecto (no «anula»): esperado 0',
       pg_temp.nv('n29a') = 'unida/anula/auto' and pg_temp.nv('n29b') = 'unida/sin_efecto/auto'
       and pg_temp.e('L2', 'f29') = 'anulada_nc' and (pg_temp.cj('L2', 'f29') ->> 'esperado')::numeric = 0,
       pg_temp.nv('n29a') || ' ' || pg_temp.nv('n29b') || ' | ' || (pg_temp.cj('L2', 'f29'))::text);
select pg_temp.ok('N30 devolución que excede + informativa 17 → la 06 «excede» y la 17 sin_efecto: esperado −2000 (no −2300)',
       pg_temp.nv('n30a') = 'unida/excede/auto' and pg_temp.nv('n30b') = 'unida/sin_efecto/auto'
       and (pg_temp.cj('L2', 'f30x') ->> 'esperado')::numeric = -2000,
       pg_temp.nv('n30a') || ' ' || pg_temp.nv('n30b') || ' | ' || (pg_temp.cj('L2', 'f30x'))::text);
select pg_temp.ok('N31 pagada + NC 01 posterior + informativa 08 posterior → saldo a favor 10000 (la 08 no entra), también en fe_saldos_a_favor',
       pg_temp.nv('n31b') = 'unida/sin_efecto/auto' and (pg_temp.cj('L2', 'f31') ->> 'saldo_a_favor')::numeric = 10000
       and exists (select 1 from jsonb_array_elements(pg_temp.j('SF1') -> 'saldos') s
                    where s ->> 'factura_id' = pg_temp.id('f31')::text and (s ->> 'saldo')::numeric = 10000),
       pg_temp.nv('n31b') || ' | ' || coalesce(pg_temp.cj('L2', 'f31') ->> 'saldo_a_favor', 'AUSENTE'));

-- N7: unir a mano, deshacer
select pg_temp.decidir('D7m', c.mgr, 'n7', 'unir', 'f7') from _c212 c;
select pg_temp.decidir('D7', c.contador, 'n7', 'unir', 'f7', texto => 'Es la factura de la semana pasada') from _c212 c;
select pg_temp.sync('sync2');
select pg_temp.leer('L5');
select pg_temp.ok('N7b el contador la une a mano → unida (origen manual), devolución de 1 caja',
       pg_temp.nv('n7') = 'unida/devolucion/manual' and pg_temp.vig('n7') = 'nc:-1' and pg_temp.e('L5', 'n7') = 'nota_credito'
       and (pg_temp.cj('L5', 'f7') ->> 'esperado')::numeric = 10000, pg_temp.nv('n7') || ' | ' || pg_temp.a('D7'));
select pg_temp.como('U7', c.contador, format('select public.fe_nota_deshacer(%L, %L)::text', pg_temp.id('n7'), 'Me equivoqué de factura')) from _c212 c;
select pg_temp.sync('sync3');
select pg_temp.ok('N7c «Deshacer» → vuelve a sin_factura; el nc sale (fuera) y la decisión queda registrada',
       pg_temp.nv('n7') = 'sin_factura/-/auto' and pg_temp.vig('n7') = ''
       and (select count(*) from public.fe_nota_decisiones d where d.comprobante_id = pg_temp.id('n7')) = 1
       and (select not d.vigente and d.nota_baja = 'Me equivoqué de factura' from public.fe_nota_decisiones d where d.comprobante_id = pg_temp.id('n7')),
       pg_temp.nv('n7') || ' | ' || pg_temp.movs('n7'));
select pg_temp.decidir('D7s', c.owner_id, 'n7', 'sin_factura', texto => 'El proveedor no la mandó nunca') from _c212 c;
select pg_temp.leer('L6');
select pg_temp.ok('N7d «No tenemos esa factura» → nota resuelta (Nota de crédito), sin efecto',
       pg_temp.e('L6', 'n7') = 'nota_credito' and pg_temp.nv('n7') = 'sin_factura/-/manual', pg_temp.e('L6', 'n7'));
-- N3b: decidir el efecto a mano
select pg_temp.decidir('D3b', c.owner_id, 'n3b', 'efecto', efecto => 'devolucion', texto => 'Devolvieron una caja; el flete se lo cobraron aparte') from _c212 c;
select pg_temp.sync('sync4');
select pg_temp.ok('N3c el dueño decide «Devolvieron mercadería» → nc −1 solo por la línea que calza',
       pg_temp.nv('n3b') = 'unida/devolucion/auto' and pg_temp.vig('n3b') = 'nc:-1', pg_temp.nv('n3b') || ' | ' || pg_temp.movs('n3b') || ' | ' || pg_temp.a('D3b'));
-- N32: «sin efecto» a mano sobre una NC 01 por el total (efecto_manual manda sobre «anula»)
select pg_temp.decidir('D32', c.owner_id, 'n32', 'efecto', efecto => 'sin_efecto', texto => 'Era una corrección de datos, no anula nada') from _c212 c;
select pg_temp.leer('L32');
select pg_temp.ok('N32 el dueño decide «sin efecto» sobre una NC 01 por el total → sin_efecto: la factura NO queda anulada y el esperado sigue en 10000',
       pg_temp.a('D32') like '{%' and pg_temp.nv('n32') = 'unida/sin_efecto/auto'
       and pg_temp.e('L32', 'f32') <> 'anulada_nc' and (pg_temp.cj('L32', 'f32') ->> 'esperado')::numeric = 10000,
       pg_temp.nv('n32') || ' | ' || pg_temp.e('L32', 'f32') || ' | ' || pg_temp.a('D32'));
select pg_temp.decidir('Dx', c.owner_id, 'n15c', 'efecto', efecto => 'devolucion') from _c212 c;
select pg_temp.ok('N23 «¿Qué corrige?» sobre una nota NO unida → 22023 «Primero uní la nota»', pg_temp.a('Dx') like 'ERR 22023%Primero uní%', pg_temp.a('Dx'));
select pg_temp.decidir('Dm', c.owner_id, 'n9b', 'unir', 'f9') from _c212 c;
select pg_temp.ok('N24 unir a una factura en otra moneda → 22023', pg_temp.a('Dm') like 'ERR 22023%monedas%', pg_temp.a('Dm'));
select pg_temp.decidir('Dn', c.owner_id, 'n9', 'unir', 'f9b', texto => 'x') from _c212 c;
select pg_temp.ok('N25 sin nota (menos de 3 letras) → 22023', pg_temp.a('Dn') like 'ERR 22023%', pg_temp.a('Dn'));

-- N12: Hacienda rechaza la NC total de N1 → las compras vuelven solas
insert into public.fe_respuestas (clave, mensaje, fuente, huella) values (pg_temp.clave(101), 'rechazado', 'prueba-212', md5('r212') || md5('r212b'));
select pg_temp.sync('sync5');
select pg_temp.leer('L7');
select pg_temp.ok('N12 NC rechazada por Hacienda después → las compras de f1 «vuelven» (volvio) y la factura deja de estar anulada',
       pg_temp.vig('f1') = 'compra:3' and pg_temp.movs('f1') like 'compra:vigente:volvio:3' and pg_temp.e('L7', 'f1') <> 'anulada_nc',
       pg_temp.movs('f1') || ' | ' || pg_temp.e('L7', 'f1'));
select pg_temp.sync('sync6');
select pg_temp.ok('N26 un segundo «Actualizar» no cambia nada (idempotente)',
       (pg_temp.j('sync6') ->> 'insertados')::int = 0 and (pg_temp.j('sync6') ->> 'reemplazados')::int = 0
       and (pg_temp.j('sync6') ->> 'anuladas')::int = 0 and (pg_temp.j('sync6') ->> 'revividos')::int = 0, pg_temp.a('sync6'));

-- ═══ Caja y pagos: nada (N17) ═══════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('N17d 0 filas nuevas o cambiadas en cash_movements y fe_pago_grupos (huella de toda la tabla antes y después)',
       (select md5(coalesce(string_agg(m::text, '|' order by m.id), '')) from public.cash_movements m) = (select cm from _caja212)
       and (select md5(coalesce(string_agg(g::text, '|' order by g.id), '')) from public.fe_pago_grupos g) = (select pg from _caja212));

-- ═══ Aviso en la Bandeja (D10) ══════════════════════════════════════════════════════════════════════════════════
select pg_temp.como('AV2', c.cajero, format('select public.fe_factura_notas_aviso(%L)::text', pg_temp.clave(2))) from _c212 c;
select pg_temp.como('AV8', c.cajero, format('select coalesce(public.fe_factura_notas_aviso(%L)::text, ''null'')', pg_temp.clave(8 + 900))) from _c212 c;
select pg_temp.como('AVb', c.cajero, format('select coalesce(public.fe_factura_notas_aviso(%L)::text, ''null'')', pg_temp.clave(30))) from _c212 c;
select pg_temp.ok('A1 el cajero ve el total a pagar de una factura con NC (20000, 1 nota); sin notas o de otro local: nada',
       (pg_temp.j('AV2') ->> 'esperado')::numeric = 20000 and (pg_temp.j('AV2') ->> 'notas_credito')::int = 1
       and pg_temp.a('AV8') = 'null' and pg_temp.a('AVb') = 'null', pg_temp.a('AV2') || ' | ' || pg_temp.a('AVb'));
select pg_temp.como('AV27', c.cajero, format('select public.fe_factura_notas_aviso(%L)::text', pg_temp.clave(31))) from _c212 c;
select pg_temp.ok('A3 aviso de una factura con NC informativa (08) por el total: esperado 10000 (no 0) y no anulada',
       (pg_temp.j('AV27') ->> 'esperado')::numeric = 10000 and not (pg_temp.j('AV27') ->> 'anulada')::boolean
       and (pg_temp.j('AV27') ->> 'notas_credito')::int = 1, pg_temp.a('AV27'));
select pg_temp.como('AV29', c.cajero, format('select public.fe_factura_notas_aviso(%L)::text', pg_temp.clave(36))) from _c212 c;
select pg_temp.ok('A4 aviso de una factura con NC 01 por el total + informativa 08: esperado 0 (no −500) y anulada',
       (pg_temp.j('AV29') ->> 'esperado')::numeric = 0 and (pg_temp.j('AV29') ->> 'anulada')::boolean, pg_temp.a('AV29'));
select pg_temp.ok('A2 anon no puede pedir el aviso',
       pg_temp.anon(format('select public.fe_factura_notas_aviso(%L)::text', pg_temp.clave(2))) like 'ERR%');

-- ═══ P. Permisos (N18) ══════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('N18a decidir: manager de su local, manager sin local y cajero → 42501; anon sin permiso',
       pg_temp.a('D7m') like 'ERR 42501%'
       and pg_temp.decidir('P1', c.mgr0, 'n8', 'sin_factura', texto => 'Probando permisos') like 'ERR 42501%'
       and pg_temp.decidir('P2', c.cajero, 'n8', 'sin_factura', texto => 'Probando permisos') like 'ERR 42501%'
       and pg_temp.decidir('P3', c.mgrb, 'n8', 'sin_factura', texto => 'Probando permisos') like 'ERR 42501%'
       and pg_temp.anon(format('select public.fe_nota_decidir(%L, ''sin_factura'', null, null, ''Probando'', false)::text', pg_temp.id('n8'))) like 'ERR%'
       and pg_temp.ver(c.mgr, format('select public.fe_nota_deshacer(%L, ''Probando permisos'')::text', pg_temp.id('n3b'))) like 'ERR 42501%',
       pg_temp.a('P1') || ' | ' || pg_temp.a('P2'))
  from _c212 c;
select pg_temp.ok('N18b fe_referencias: el manager ve las de su local y no las del otro; sin local, nada; cajero nada; anon nada',
       pg_temp.ver(c.mgr, format('select count(*)::text from public.fe_referencias where comprobante_id = %L', pg_temp.id('n2'))) = '1'
       and pg_temp.ver(c.mgrb, format('select count(*)::text from public.fe_referencias where comprobante_id = %L', pg_temp.id('n2'))) = '0'
       and pg_temp.ver(c.mgr0, 'select count(*)::text from public.fe_referencias') = '0'
       and pg_temp.ver(c.cajero, 'select count(*)::text from public.fe_referencias') = '0'
       and pg_temp.anon('select count(*)::text from public.fe_referencias') like 'ERR%')
  from _c212 c;
select pg_temp.ok('N18c fe_nota_decisiones: contador ve; manager de otro local y sin local, nada; nadie escribe directo',
       pg_temp.ver(c.contador, format('select count(*)::text from public.fe_nota_decisiones where comprobante_id = %L', pg_temp.id('n3b'))) = '1'
       and pg_temp.ver(c.mgrb, 'select count(*)::text from public.fe_nota_decisiones') = '0'
       and pg_temp.ver(c.mgr0, 'select count(*)::text from public.fe_nota_decisiones') = '0'
       and pg_temp.ver(c.owner_id, format('insert into public.fe_nota_decisiones (comprobante_id, decision, nota, por, rol) values (%L, ''sin_factura'', ''directo'', %L, ''owner'') returning 1', pg_temp.id('n8'), c.owner_id)) like 'ERR 42501%'
       and pg_temp.ver(c.owner_id, format('insert into public.fe_referencias (comprobante_id, orden, numero) values (%L, 5, ''1'') returning 1', pg_temp.id('n8'))) like 'ERR 42501%')
  from _c212 c;
select pg_temp.ok('N18d saldos a favor: manager de otro local → 42501; manager sin local no ve el local a; las internas no las llama authenticated',
       pg_temp.ver(c.mgrb, 'select public.fe_saldos_a_favor(''prueba-212a'')::text') like 'ERR 42501%'
       and pg_temp.ver(c.owner_id, 'select count(*)::text from public._fe_notas(null, null)') like 'ERR 42501%'
       and not has_function_privilege('authenticated', 'public._fe_notas(text,date)', 'execute'))
  from _c212 c;
select pg_temp.ok('N18g el manager ve el cruce de su local con las notas y sus estados nuevos (sin decidir)',
       pg_temp.ver(c.mgr, format('select x ->> ''estado'' from jsonb_array_elements(public.fe_conciliacion(''prueba-212a'', 400) -> ''comprobantes'') x where x ->> ''id'' = %L', pg_temp.id('n2'))) = 'nota_credito')
  from _c212 c;

-- ═══ I. fe_ingestar guarda las referencias ═════════════════════════════════════════════════════════════════════════
create function pg_temp.ingestar(n integer, refs jsonb, conref boolean) returns jsonb language sql as $$
  select public.fe_ingestar(jsonb_build_object('fuente', 'prueba-212', 'lote', 'L212', 'estado', 'ok',
    'xml_sha256', md5('i212-' || n) || md5('i212b-' || n), 'xml_path', 'prueba-212/' || md5('i212-' || n) || md5('i212b-' || n) || '.xml',
    'comprobante', jsonb_build_object('clave', pg_temp.clave(n), 'tipo', 'nota_credito', 'version', '4.4', 'consecutivo', lpad(n::text, 20, '0'),
       'fecha_emision', pg_temp.tt(10), 'emisor_cedula', pg_temp.ced(24), 'receptor_cedula', '3101999999', 'moneda', 'CRC', 'tipo_cambio', '1',
       'total_comprobante', '1000', 'ref_clave', case when conref then pg_temp.clave(2) end, 'ref_codigo', case when conref then '06' end,
       'ref_tipo_doc', case when conref then '01' end) || case when refs is null then '{}'::jsonb else jsonb_build_object('referencias', refs) end,
    'lineas', '[]'::jsonb))
$$;
select pg_temp.ingestar(301, (select jsonb_agg(jsonb_build_object('tipo_doc', '01', 'numero', pg_temp.clave(2), 'codigo', '06',
                                                                   'fecha', case when k = 2 then 'no-es-fecha' else '2026-11-20T10:00:00-06:00' end,
                                                                   'razon', 'Devolución ' || k)) from generate_series(1, 11) k), true);
select pg_temp.ingestar(302, null, true);
select pg_temp.ingestar(303, '[]'::jsonb, false);
select pg_temp.ok('I1 fe_ingestar: 11 referencias → guarda 10 (la 11.ª se ignora); fecha ilegible → null, no manda a revisar',
       (select count(*) from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id where c.clave = pg_temp.clave(301)) = 10
       and (select r.fecha_ref is null from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id where c.clave = pg_temp.clave(301) and r.orden = 2)
       and (select r.fecha_ref is not null from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id where c.clave = pg_temp.clave(301) and r.orden = 1));
select pg_temp.ok('I2 Edge anterior a la 212 (sin lista) → guarda la primera desde ref_*; sin referencia → ninguna',
       (select count(*) from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id where c.clave = pg_temp.clave(302)) = 1
       and (select r.codigo from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id where c.clave = pg_temp.clave(302)) = '06'
       and (select count(*) from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id where c.clave = pg_temp.clave(303)) = 0);
select pg_temp.ingestar(301, null, true);
select pg_temp.ok('I3 reingresar el mismo XML no duplica nada', (select count(*) from public.fe_referencias r join public.fe_comprobantes c on c.id = r.comprobante_id where c.clave = pg_temp.clave(301)) = 10);

-- ═══ 90–93. Guarda y vuelta atrás ═════════════════════════════════════════════════════════════════════════════════
do $g90$
begin
  begin
    execute @@212_texto@@;
    insert into _r212 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', false, 'corrió dos veces');
  exception when others then
    insert into _r212 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', sqlerrm like '212: %ya existen%', sqlerrm);
  end;
end
$g90$;
-- 92: vuelta atrás (antes del 91, que necesita la base SIN la 212)
-- @@212_rollback@@
select pg_temp.ok('92 la vuelta atrás deja los cinco cuerpos de la 201/211 (md5), borra las funciones nuevas y CONSERVA las tablas',
       (select string_agg(p.proname || '=' || md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname) from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and p.proname in ('fe_conciliacion', 'inv_cola', 'inv_compras_sincronizar', 'fe_gastos_por_cuenta', 'fe_ingestar'))
       = 'fe_conciliacion=e86fb1f80c258fe509e90fa7f9e4be79,fe_gastos_por_cuenta=d74f9d8eab0871fb8c1b64f60afa95a4,fe_ingestar=927be5f667795b2632ec30daa90a9c85,inv_cola=07b57c799fa76bc66107f245adb6dbdf,inv_compras_sincronizar=0c9044308d38ff4b934c180308b005d9'
       and to_regprocedure('public._fe_notas(text,date)') is null and to_regprocedure('public.fe_ref_efecto(text,text)') is null
       and to_regprocedure('public.fe_nota_decidir(uuid,text,uuid,text,text,boolean)') is null
       and to_regprocedure('public.fe_nota_deshacer(uuid,text)') is null and to_regprocedure('public.fe_saldos_a_favor(text)') is null
       and to_regprocedure('public.fe_factura_notas_aviso(text)') is null and to_regprocedure('public._fe212_ts(text)') is null
       and to_regclass('public.fe_referencias') is not null and to_regclass('public.fe_nota_decisiones') is not null);
select pg_temp.sync('sync_rb');
select pg_temp.ok('92b con la base vieja, un «Actualizar» devuelve las compras anuladas por la 212 (volvio) y vuelve el nc de siempre',
       not exists (select 1 from public.inv_movimientos m where m.motivo_estado like 'anulada_nc:%')
       and pg_temp.vig('f10') = 'compra:4' and pg_temp.vig('n2') = 'nc:-1' and pg_temp.vig('n4') = '', pg_temp.movs('f10') || ' | ' || pg_temp.a('sync_rb'));
do $g91$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_cola(text)'::regprocedure), 'v_conc jsonb;', 'v_conc jsonb; -- otra versión');
    execute @@212_texto@@;
    insert into _r212 (caso, ok, detalle) values ('91 la guarda md5 frena si un cuerpo vivo es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r212 (caso, ok, detalle) values ('91 la guarda md5 frena si un cuerpo vivo es otra versión',
                                                  sqlerrm like '212: public.inv_cola no es la de la 201/211%', sqlerrm);
  end;
end
$g91$;
create temp table _dec212 on commit drop as select count(*) as n, (select count(*) from public.fe_referencias) as r from public.fe_nota_decisiones;
do $g93$
begin
  execute @@212_texto@@;
  insert into _r212 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y conserva decisiones y referencias',
    to_regprocedure('public._fe_notas(text,date)') is not null
    and (select count(*) from public.fe_nota_decisiones) = (select n from _dec212) and (select n from _dec212) > 0
    and (select count(*) from public.fe_referencias) = (select r from _dec212), null);
exception when others then
  insert into _r212 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y conserva decisiones y referencias', false, sqlerrm);
end
$g93$;

-- @@fin@@
select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 400) end as detalle from _r212 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r212;
rollback;
