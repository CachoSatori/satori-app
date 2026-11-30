-- 208_pruebas · compras F3-mín: línea del proveedor → producto o cuenta, ledger y costo (mig 208).
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS ('prueba-208', 'prueba-208b'), cédulas con patrón
-- obvio (3102020808NN receptor, 3101000008NN emisor), «Proveedor de prueba 208-N», «Producto A/B/C/D», usuarios, sha y
-- montos inventados. Necesita una base CON la 207 y SIN la 208: staging (ledger 207) o un Postgres 16 local armado con
-- `HASTA=207 bash scripts/sql/local_armar_base.sh <base>` (+ 207_preludio_local.sql con `--local`: el esquema real, R38).
-- Se arma y se corre con scripts/sql/208_pruebas.py. Nunca contra PROD.
-- MARCADORES: «-- @@preludio@@» · «-- @@208@@» → la 208 (con --mutar, rota a propósito) · «-- @@208_rollback@@» ·
-- «-- @@208_texto@@» → la 208 como texto (caso 91) · «-- @@fin@@» → el resultado.
begin;
-- @@preludio@@
-- R38: la batería corre sobre el esquema REAL (staging/prod). Si la base no se parece, se para acá con el motivo.
do $esquema208$
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'cash_movements' and column_name = 'status') is distinct from 'text' then
    raise exception '208_pruebas: cash_movements.status no es text como en staging/prod (local: falta el preludio, --local)';
  end if;
  if to_regtype('public.movement_status') is not null or to_regtype('public.currency') is null or to_regtype('public.user_role') is null then
    raise exception '208_pruebas: tipos distintos de staging/prod (movement_status no existe, currency y user_role sí)';
  end if;
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'finance_accounts' and column_name = 'id') is distinct from 'text' then
    raise exception '208_pruebas: finance_accounts.id no es text como en staging/prod';
  end if;
  if to_regprocedure('public.fe_conciliacion(text,integer)') is null then
    raise exception '208_pruebas: falta la 207';
  end if;
end
$esquema208$;
create temp table _r208 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r208 to public;
grant usage on sequence _r208_n_seq to public;
create temp table _a208 (k text primary key, v text) on commit drop;
grant all on _a208 to public;
create temp table _j208 (k text primary key, v jsonb) on commit drop;
grant all on _j208 to public;
create temp table _id208 (k text primary key, id uuid) on commit drop;
grant all on _id208 to public;

create temp table _c208 on commit drop as
select '00000000-0000-4000-8208-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8208-0000000000a1'::uuid as mgr_a,
       '00000000-0000-4000-8208-0000000000a2'::uuid as mgr_b,
       '00000000-0000-4000-8208-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8208-0000000000e2'::uuid as cajero;
grant select on _c208 to public;
insert into public.locations (id, name, is_active) values ('prueba-208', 'Local de prueba 208', false), ('prueba-208b', 'Local de prueba 208b', false)
on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 208"}'::jsonb
  from _c208 c, unnest(array[c.owner_id, c.mgr_a, c.mgr_b, c.contador, c.cajero]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c208 c, (values (1, 'owner'), (2, 'manager'), (3, 'manager'), (4, 'contador'), (5, 'cajero')) r(i, rol)
 where p.id = (array[c.owner_id, c.mgr_a, c.mgr_b, c.contador, c.cajero])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr_a, 'prueba-208' from _c208;
insert into public.profile_locations (profile_id, location_id) select mgr_b, 'prueba-208b' from _c208;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id208 where _id208.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '301126' || '310100000800' || lpad(n::text, 20, '0') || '1' || '00000208' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000008' || lpad(n::text, 2, '0') $$;
-- una línea de FE (unidad de medida 'Unid'; la comercial, si viene, manda en la llave)
create function pg_temp.l(n integer, codigo text, uc text, cant numeric, sub numeric) returns jsonb language sql immutable as $$
  select jsonb_build_object('numero_linea', n, 'codigo_comercial', codigo, 'detalle', 'Detalle de prueba ' || coalesce(codigo, '-'),
                            'cabys', '1234567890123', 'cantidad', cant, 'unidad', 'Unid', 'unidad_comercial', uc,
                            'precio_unitario', round(sub / cant, 5), 'monto_total', sub, 'subtotal', sub,
                            'impuesto_tarifa', 13, 'impuesto_monto', round(sub * 0.13, 5), 'impuesto_neto', round(sub * 0.13, 5),
                            'total_linea', round(sub * 1.13, 5)) $$;
-- FE por el camino de la Edge (fe_ingestar, como postgres). dias = días atrás de la emisión (hora CR).
create function pg_temp.fe(k text, n integer, emisor integer, dias integer, lineas jsonb,
                           receptor text default '310202080801', tipo text default 'factura', ref integer default null)
returns uuid language plpgsql as $$
declare v jsonb; sha text := md5('208-' || n) || md5('208b-' || n);
        tot numeric := (select coalesce(sum((x ->> 'subtotal')::numeric), 0) from jsonb_array_elements(lineas) x);
begin
  v := public.fe_ingestar(jsonb_build_object(
    'fuente', 'prueba-208', 'lote', 'lote-prueba-208', 'estado', 'ok', 'motivos', '[]'::jsonb,
    'xml_path', '2026/11/' || pg_temp.clave(n) || '/' || sha || '.xml', 'xml_sha256', sha,
    'comprobante', jsonb_build_object(
      'clave', pg_temp.clave(n), 'tipo', tipo, 'version', '4.4', 'consecutivo', lpad(n::text, 20, '0'),
      'fecha_emision', pg_temp.d(dias)::text || 'T10:00:00-06:00', 'emisor_cedula', pg_temp.ced(emisor),
      'emisor_nombre', 'Proveedor de prueba 208-' || emisor, 'receptor_cedula', receptor, 'moneda', 'CRC', 'tipo_cambio', '1.00000',
      'total_venta_neta', tot::text, 'total_impuesto', round(tot * 0.13, 5)::text, 'total_comprobante', round(tot * 1.13, 5)::text,
      'ref_tipo_doc', case when ref is not null then '01' end, 'ref_clave', case when ref is not null then pg_temp.clave(ref) end),
    'lineas', lineas));
  insert into _id208 values (k, (v ->> 'id')::uuid);
  return (v ->> 'id')::uuid;
end $$;
create function pg_temp.mov(k text, loc text, sup text, monto numeric) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id)
  select c.owner_id, 'egreso_mercaderia', monto, 'Prueba 208 ' || k, 'pendiente', loc, pg_temp.id(sup) from _c208 c
  returning id into i;
  insert into _id208 values (k, i);
  return i;
end $$;
-- recepción en la Bandeja enlazada a un pago, con ítems leídos de la foto
create function pg_temp.doc(k text, n integer, cedula text, total numeric, dias integer, clave integer, mov text, items jsonb)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-208/' || n || '.jpg', md5('foto-208-' || n), case when clave is not null then pg_temp.clave(clave) end, 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor', 'Proveedor de prueba 208-' || n, 'proveedor_cedula', cedula,
                             'numero_documento', lpad(n::text, 8, '0'),
                             'clave_fe', case when clave is not null then pg_temp.clave(clave) end,
                             'moneda', 'CRC', 'total', total, 'items', items),
          'procesado', pg_temp.id(mov), (pg_temp.d(dias) + time '10:00') at time zone 'America/Costa_Rica')
  returning id into i;
  insert into _id208 values (k, i);
  return i;
end $$;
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
$$ insert into _a208 values (k, pg_temp.ver(u, q)) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.a(k text) returns text language sql as $$ select v from _a208 where _a208.k = $1 $$;
create function pg_temp.aj(k text) returns jsonb language sql as $$ select case when v like '{%' then v::jsonb end from _a208 where _a208.k = $1 $$;
create function pg_temp.res(k text) returns text language sql as $$ select v::jsonb ->> 'resultado' from _a208 where _a208.k = $1 and v like '{%' $$;
create function pg_temp.jg(p_k text, u uuid, q text) returns text language plpgsql as $$
declare t text;
begin
  t := pg_temp.ver(u, q);
  insert into _j208 as j values (p_k, case when t like '{%' then t::jsonb end) on conflict on constraint _j208_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j208 where _j208.k = $1 $$;
-- un producto de inv_costos (por nombre)
create function pg_temp.pc(k text, nombre text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'productos') x where x ->> 'nombre' = nombre $$;
-- un grupo de la cola (por código y unidad)
create function pg_temp.gq(k text, codigo text, unidad text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'grupos') x where x ->> 'codigo' = codigo and x ->> 'unidad' = unidad $$;
-- la consulta para asociar una línea (se corre con pg_temp.como, con el JWT del rol)
create function pg_temp.rq(loc text, emisor integer, codigo text, unidad text, destino text, prod text, factor numeric, cuenta text)
returns text language sql as $$
  select format('select public.inv_linea_resolver(%L, %L, %L, %L, %L, %L, %L, %L, %s, %L)::text',
         loc, pg_temp.ced(emisor), codigo, '1234567890123', 'Detalle de prueba ' || codigo, unidad, destino, pg_temp.id(prod),
         coalesce(factor::text, 'null'), cuenta) $$;
-- movimientos de una FE (clave n) por estado
create function pg_temp.mv(n integer, p_estado text default 'vigente') returns bigint language plpgsql as
$$ begin return (select count(*) from public.inv_movimientos m where m.origen_linea like 'fe:' || pg_temp.clave(n) || ':%' and m.estado = p_estado); end $$;
create function pg_temp.error_de(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
-- huella de lo que la 208 NO puede escribir (Caja, Bandeja, F1, F2). Deja afuera la FE 8, que la prueba carga a propósito después.
create function pg_temp.huella() returns text language sql as $$
  select md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.cash_movements t where t.location_id like 'prueba-208%'), ''))
      || md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.documents t where t.image_path like 'prueba-208/%'), ''))
      || md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.fe_comprobantes t where t.fuente = 'prueba-208' and t.clave <> pg_temp.clave(8)), ''))
      || md5(coalesce((select string_agg(t::text, '|' order by t.comprobante_id, t.numero_linea) from public.fe_lineas t
                        join public.fe_comprobantes c on c.id = t.comprobante_id where c.fuente = 'prueba-208' and c.clave <> pg_temp.clave(8)), ''))
      || md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.fe_cruces t where t.location_id like 'prueba-208%'), ''))
$$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos de F1/F2 (como la Edge y como el owner) ──────────────────────────────────────────────────────────────────
insert into public.fe_receptores (cedula, location_id, activo) values ('310202080801', 'prueba-208', true), ('310202080802', 'prueba-208b', true);
insert into public.fe_emisores_conocidos (cedula, activo) select pg_temp.ced(n), true from generate_series(1, 9) n;
insert into public.suppliers (name) select 'Proveedor de prueba 208-' || n from generate_series(1, 9) n;
insert into _id208 select 's' || n, s.id from generate_series(1, 9) n join public.suppliers s on s.name = 'Proveedor de prueba 208-' || n;
insert into public.proveedor_compras_config (supplier_id, location_id, emite_fe) values (pg_temp.id('s9'), 'prueba-208', false);

-- E1 vende «Producto A» por caja de 24 (₡24.000 la caja = ₡1.000 la unidad)
select pg_temp.fe('f1', 1, 1, 100, jsonb_build_array(pg_temp.l(1, 'ABC-24', 'caja', 3, 72000)));
select pg_temp.fe('f2', 2, 1, 40, jsonb_build_array(pg_temp.l(1, 'ABC-24', 'caja', 2, 48000)));
select pg_temp.fe('f3', 3, 1, 10, jsonb_build_array(pg_temp.l(1, 'ABC-24', 'caja', 1, 26400), pg_temp.l(2, 'FLETE', 'Sp', 1, 5000)));
select pg_temp.fe('f4', 4, 1, 5, jsonb_build_array(pg_temp.l(1, 'ABC-24', null, 10, 11000)));      -- misma línea, unidad nueva
select pg_temp.fe('f6', 6, 1, 20, jsonb_build_array(pg_temp.l(1, 'ABC-24', 'caja', 1, 24000)));    -- se reclasifica «personal»
select pg_temp.fe('nc1', 11, 1, 8, jsonb_build_array(pg_temp.l(1, 'ABC-24', 'caja', 0.5, 13200)), tipo => 'nota_credito', ref => 3);
-- E2 vende el mismo producto por unidad (₡1.100)
select pg_temp.fe('f5', 5, 2, 3, jsonb_build_array(pg_temp.l(1, 'X1', 'Ud', 24, 26400)));
-- E1 vende «Producto B» (gramos): bolsa de 5 kg y por kg
select pg_temp.fe('fb1', 21, 1, 30, jsonb_build_array(pg_temp.l(1, 'KG5', 'bolsa', 2, 10000)));
select pg_temp.fe('fb2', 22, 1, 2, jsonb_build_array(pg_temp.l(1, 'KG1', 'kg', 3, 3900)));
-- el otro local: misma línea de E1, otro receptor
select pg_temp.fe('f7', 7, 1, 4, jsonb_build_array(pg_temp.l(1, 'ABC-24', 'caja', 1, 24000)), receptor => '310202080802');

-- fotos: S9 «no emite FE» (recibo sin FE) · E3 con la clave de una FE que todavía no llegó (falta FE vencida)
select pg_temp.mov('m9', 'prueba-208', 's9', 11300);
select pg_temp.doc('d9', 9, null, 11300, 6, null, 'm9',
  '[{"descripcion":"Producto A suelto","cantidad":10,"unidad":"Ud","precio_unitario":1000,"total":10000},{"descripcion":"Bolsas","cantidad":1,"unidad":"paq","precio_unitario":1300,"total":1300}]'::jsonb);
-- el paso «Inventario» de la Bandeja (módulo viejo) dejó la foto 9 ligada a su pago: así delete_movement_cascade la BORRA
-- en su fase 8 (caso 40), igual que en la operación real
insert into public.ingredients (name, unit) values ('Ingrediente de prueba 208', 'unidad');
insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit, document_id, cash_movement_id, notes)
select i.id, 'purchase', 10, 'unidad', pg_temp.id('d9'), pg_temp.id('m9'), 'prueba 208'
  from public.ingredients i where i.name = 'Ingrediente de prueba 208';
select pg_temp.mov('m8', 'prueba-208', 's3', 5650);
select pg_temp.doc('d8', 8, '310100000803', 5650, 40, 8, 'm8',
  '[{"descripcion":"Producto A","cantidad":5,"unidad":"Ud","precio_unitario":1000,"total":5000},{"descripcion":"Producto A extra","cantidad":1,"unidad":"Ud","precio_unitario":1000,"total":1000}]'::jsonb);

-- ═══ La 208 ══════════════════════════════════════════════════════════════════════════════════════════════════════
-- @@208@@

create temp table _h208 on commit drop as select pg_temp.huella() as antes;
grant select on _h208 to public;

-- ═══ A. Catálogo ═══════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.como('pA', c.owner_id, 'select public.inv_producto_crear(''prueba-208'', ''Producto A'', ''ud'', ''cocina'', ''alimentos'', ''alimentos'')::text'),
       pg_temp.como('pB', c.mgr_a, 'select public.inv_producto_crear(''prueba-208'', ''Producto B'', ''g'', ''sushi'', ''alimentos'', ''alimentos'')::text'),
       pg_temp.como('pC', c.contador, 'select public.inv_producto_crear(''prueba-208'', ''Producto C'', ''botella'', ''barra'', ''licores'', ''licores'')::text'),
       pg_temp.como('pD', c.owner_id, 'select public.inv_producto_crear(''prueba-208'', ''Producto D'', ''paquete'', ''general'', ''insumos'', ''descartables'')::text'),
       pg_temp.como('pE', c.owner_id, 'select public.inv_producto_crear(''prueba-208b'', ''Producto A'', ''ud'', ''cocina'', ''alimentos'', ''alimentos'')::text'),
       pg_temp.como('p_sin_cuenta', c.owner_id, 'select public.inv_producto_crear(''prueba-208'', ''Producto X'', ''ud'', ''cocina'', ''alimentos'', null)::text'),
       pg_temp.como('p_sin_unidad', c.owner_id, 'select public.inv_producto_crear(''prueba-208'', ''Producto X'', ''kg'', ''cocina'', ''alimentos'', ''alimentos'')::text'),
       pg_temp.como('p_doble', c.owner_id, 'select public.inv_producto_crear(''prueba-208'', '' producto  a '', ''ud'', ''cocina'', ''alimentos'', ''alimentos'')::text'),
       pg_temp.como('p_mgr_otro', c.mgr_a, 'select public.inv_producto_crear(''prueba-208b'', ''Producto Y'', ''ud'', ''cocina'', ''alimentos'', ''alimentos'')::text'),
       pg_temp.como('p_cajero', c.cajero, 'select public.inv_producto_crear(''prueba-208'', ''Producto Y'', ''ud'', ''cocina'', ''alimentos'', ''alimentos'')::text')
  from _c208 c;
insert into _id208 select k, (pg_temp.a(k)::jsonb ->> 'id')::uuid from unnest(array['pA', 'pB', 'pC', 'pD', 'pE']) k where pg_temp.a(k) like '{%';
select pg_temp.como('costoD', c.contador, format('select public.inv_producto_costo_manual(%L, 500)::text', pg_temp.id('pD'))),
       pg_temp.como('costoD_mgr', c.mgr_a, format('select public.inv_producto_costo_manual(%L, 400)::text', pg_temp.id('pD'))),
       pg_temp.como('costoD_cero', c.owner_id, format('select public.inv_producto_costo_manual(%L, 0)::text', pg_temp.id('pD')))
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '01 alta de productos: owner, contador y manager de SU local; sin cuenta o con unidad fuera de la lista → 22023; nombre repetido (mayúsculas y espacios) → 22023',
       (select count(*) from unnest(array['pA', 'pB', 'pC', 'pD', 'pE']) k where pg_temp.res(k) = 'creado') = 5
       and pg_temp.a('p_sin_cuenta') = 'ERR 22023' and pg_temp.a('p_sin_unidad') = 'ERR 22023' and pg_temp.a('p_doble') = 'ERR 22023',
       concat_ws(' / ', pg_temp.a('pA'), pg_temp.a('p_sin_cuenta'), pg_temp.a('p_sin_unidad'), pg_temp.a('p_doble'));
insert into _r208 (caso, ok, detalle)
select '02 el manager no crea en otro local y el cajero no crea (42501); costo a mano: contador sí, manager no (42501), cero no (22023)',
       pg_temp.a('p_mgr_otro') = 'ERR 42501' and pg_temp.a('p_cajero') = 'ERR 42501' and pg_temp.res('costoD') = 'guardado'
       and pg_temp.a('costoD_mgr') = 'ERR 42501' and pg_temp.a('costoD_cero') = 'ERR 22023'
       and (select costo_manual from public.inv_productos where id = pg_temp.id('pD')) = 500,
       concat_ws(' / ', pg_temp.a('p_mgr_otro'), pg_temp.a('p_cajero'), pg_temp.a('costoD_mgr'), pg_temp.a('costoD_cero'));

-- ═══ B. La cola y la asociación (§6.1, §6.2, §6.7) ═════════════════════════════════════════════════════════════════
select pg_temp.jg('q0', c.owner_id, 'select public.inv_cola(''prueba-208'')::text') from _c208 c;
insert into _r208 (caso, ok, detalle)
select '03 cola: las líneas iguales se agrupan por proveedor + código + unidad (ABC-24 caja: 3 facturas + la de «personal» + la NC = 5); la unidad nueva va aparte; trae las cuentas',
       (pg_temp.gq('q0', 'ABC-24', 'caja') ->> 'lineas')::int = 5 and (pg_temp.gq('q0', 'ABC-24', 'unid') ->> 'lineas')::int = 1
       and pg_temp.gq('q0', 'FLETE', 'sp') is not null and pg_temp.gq('q0', 'X1', 'ud') is not null
       and jsonb_array_length(pg_temp.j('q0') -> 'cuentas') >= 9 and jsonb_array_length(pg_temp.j('q0') -> 'productos') = 4,
       concat_ws(' / ', pg_temp.gq('q0', 'ABC-24', 'caja') ->> 'lineas', jsonb_array_length(pg_temp.j('q0') -> 'grupos'));

select pg_temp.como('rA', c.mgr_a, pg_temp.rq('prueba-208', 1, 'ABC-24', 'caja', 'producto', 'pA', 24, null)) from _c208 c;
insert into _r208 (caso, ok, detalle)
select '04 asociar ABC-24 caja → Producto A × 24: una decisión resuelve todas las líneas, también las pasadas (5 movimientos)',
       pg_temp.res('rA') = 'asociada' and (pg_temp.aj('rA') ->> 'lineas')::int = 5
       and pg_temp.mv(1) = 1 and pg_temp.mv(2) = 1 and pg_temp.mv(3) = 1 and pg_temp.mv(6) = 1 and pg_temp.mv(11) = 1,
       pg_temp.a('rA');
insert into _r208 (caso, ok, detalle)
select '05 conversión: 3 cajas × 24 = 72 Ud a ₡1.000 sin IVA (₡72.000 / 72); el IVA va aparte (₡130 por Ud)',
       coalesce((select m.cantidad = 72 and m.costo_unitario = 1000 and m.costo_crc = 1000 and m.impuesto_unitario = 130 and m.factor_usado = 24
                   and m.cantidad_original = 3 and m.unidad_original = 'caja' and m.tipo = 'compra' and m.producto_id = pg_temp.id('pA')
                   from public.inv_movimientos m where m.origen_linea = 'fe:' || pg_temp.clave(1) || ':1' and m.estado = 'vigente'), false),
       (select concat_ws(' / ', m.cantidad, m.costo_unitario, m.impuesto_unitario) from public.inv_movimientos m
         where m.origen_linea = 'fe:' || pg_temp.clave(1) || ':1' and m.estado = 'vigente');
insert into _r208 (caso, ok, detalle)
select '06 nota de crédito: movimiento «nc» negativo (−12 Ud a ₡1.100), ligado a su comprobante',
       coalesce((select m.tipo = 'nc' and m.cantidad = -12 and m.costo_unitario = 1100 and m.fe_comprobante_id = pg_temp.id('nc1')
                   from public.inv_movimientos m where m.origen_linea = 'fe:' || pg_temp.clave(11) || ':1' and m.estado = 'vigente'), false),
       (select concat_ws(' / ', m.tipo, m.cantidad, m.costo_unitario) from public.inv_movimientos m
         where m.origen_linea = 'fe:' || pg_temp.clave(11) || ':1' and m.estado = 'vigente');

select pg_temp.como('rFlete', c.contador, pg_temp.rq('prueba-208', 1, 'FLETE', 'sp', 'cuenta', null, null, 'servicios')),
       pg_temp.como('rKG5', c.owner_id, pg_temp.rq('prueba-208', 1, 'KG5', 'bolsa', 'producto', 'pB', 5000, null)),
       pg_temp.como('rKG1', c.owner_id, pg_temp.rq('prueba-208', 1, 'KG1', 'kg', 'producto', 'pB', 1000, null)),
       pg_temp.como('rX1_mal', c.owner_id, pg_temp.rq('prueba-208', 2, 'X1', 'ud', 'producto', 'pA', 24, null))
  from _c208 c;
select pg_temp.jg('q1', c.owner_id, 'select public.inv_cola(''prueba-208'')::text') from _c208 c;
insert into _r208 (caso, ok, detalle)
select '07 línea sin producto → cuenta (§6.7): queda aprendida, no mueve stock y sale de la cola',
       pg_temp.res('rFlete') = 'cuenta' and pg_temp.gq('q1', 'FLETE', 'sp') is null
       and exists (select 1 from public.fe_linea_cuenta x where x.vigente and x.location_id = 'prueba-208' and x.cuenta_pl = 'servicios')
       and not exists (select 1 from public.inv_movimientos m where m.origen_linea = 'fe:' || pg_temp.clave(3) || ':2'),
       pg_temp.a('rFlete');
insert into _r208 (caso, ok, detalle)
select '08 unidad nueva: ABC-24 en «unid» sigue en la cola con el antecedente «caja × 24» (no se aplica el factor viejo)',
       pg_temp.gq('q1', 'ABC-24', 'unid') -> 'antecedentes' -> 0 ->> 'unidad' = 'caja'
       and (pg_temp.gq('q1', 'ABC-24', 'unid') -> 'antecedentes' -> 0 ->> 'factor')::numeric = 24
       and pg_temp.mv(4) = 0,
       pg_temp.gq('q1', 'ABC-24', 'unid')::text;
insert into _r208 (caso, ok, detalle)
select '09 gramos: bolsa de 5 kg × 2 = 10.000 g a ₡1/g; por kg × 1000: 3.000 g a ₡1,3/g',
       (select cantidad = 10000 and costo_crc = 1 from public.inv_movimientos where origen_linea = 'fe:' || pg_temp.clave(21) || ':1')
       and (select cantidad = 3000 and costo_crc = 1.3 from public.inv_movimientos where origen_linea = 'fe:' || pg_temp.clave(22) || ':1'),
       null;
insert into _r208 (caso, ok, detalle)
select '10 guarda del factor: X1 (por unidad) con factor 24 da ₡45,83 contra ₡1.100 → «a_confirmar», no cuenta, y se ve en la cola',
       pg_temp.mv(5, 'a_confirmar') = 1 and pg_temp.mv(5, 'vigente') = 0
       and jsonb_array_length(pg_temp.j('q1') -> 'a_confirmar') = 1
       and (pg_temp.j('q1') -> 'a_confirmar' -> 0 ->> 'ultimo_crc')::numeric = 1100,
       (pg_temp.j('q1') -> 'a_confirmar')::text;
select pg_temp.como('cf_mgr_b', c.mgr_b, format('select public.inv_movimiento_confirmar(%L)::text',
         (select id from public.inv_movimientos where origen_linea = 'fe:' || pg_temp.clave(5) || ':1' and estado = 'a_confirmar'))) from _c208 c;
insert into _r208 (caso, ok, detalle)
select '35 el manager de OTRO local no confirma un movimiento «a confirmar» de este (42501) y sigue «a confirmar»',
       pg_temp.a('cf_mgr_b') = 'ERR 42501' and pg_temp.mv(5, 'a_confirmar') = 1, pg_temp.a('cf_mgr_b');
select pg_temp.como('rX1', c.owner_id, pg_temp.rq('prueba-208', 2, 'X1', 'ud', 'producto', 'pA', 1, null)) from _c208 c;
insert into _r208 (caso, ok, detalle)
select '11 reasociar con factor 1: la regla vieja queda reemplazada (con quién) y el movimiento viejo también; uno solo vigente (24 Ud a ₡1.100)',
       pg_temp.res('rX1') = 'asociada' and pg_temp.mv(5, 'vigente') = 1 and pg_temp.mv(5, 'reemplazado') = 1 and pg_temp.mv(5, 'a_confirmar') = 0
       and (select count(*) from public.inv_linea_producto x where x.proveedor = pg_temp.ced(2) and not x.vigente and x.reemplazado_por is not null) = 1
       and (select cantidad = 24 and costo_crc = 1100 from public.inv_movimientos where origen_linea = 'fe:' || pg_temp.clave(5) || ':1' and estado = 'vigente'),
       pg_temp.a('rX1');

-- idempotencia
create temp table _n208 on commit drop as select count(*) as n from public.inv_movimientos m where m.location_id = 'prueba-208';
grant select on _n208 to public;
select pg_temp.como('s1', c.owner_id, 'select public.inv_compras_sincronizar(''prueba-208'')::text'),
       pg_temp.como('s2', c.contador, 'select public.inv_compras_sincronizar(''prueba-208'')::text'),
       pg_temp.como('s3', c.mgr_a, 'select public.inv_compras_sincronizar(''prueba-208'')::text'),
       pg_temp.como('rA2', c.owner_id, pg_temp.rq('prueba-208', 1, 'ABC-24', 'caja', 'producto', 'pA', 24, null))
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '12 la misma línea procesada N veces deja UN movimiento: tres sincronizaciones y la misma decisión otra vez («ya_estaba») no suman nada',
       (select count(*) from public.inv_movimientos m where m.location_id = 'prueba-208') = n.n
       and (pg_temp.aj('s3') ->> 'insertados')::int = 0 and pg_temp.res('rA2') = 'ya_estaba'
       and (select count(*) from public.inv_movimientos m where m.location_id = 'prueba-208' and m.estado <> 'reemplazado')
           = (select count(distinct origen_linea) from public.inv_movimientos m where m.location_id = 'prueba-208' and m.estado <> 'reemplazado'),
       concat_ws(' / ', n.n, pg_temp.a('s3'))
  from _n208 n;

-- ═══ C. Compras de foto (§6.4) ═════════════════════════════════════════════════════════════════════════════════════
select pg_temp.jg('q2', c.mgr_a, 'select public.inv_cola(''prueba-208'')::text') from _c208 c;
select pg_temp.como('f9_0', c.mgr_a, format('select public.inv_foto_confirmar(%L, 0, 0, ''producto'', %L, 1, 10, 1000, null, null)::text', pg_temp.id('d9'), pg_temp.id('pA'))),
       pg_temp.como('f9_1', c.mgr_a, format('select public.inv_foto_confirmar(%L, 0, 1, ''cuenta'', null, null, null, null, ''descartables'', null)::text', pg_temp.id('d9'))),
       pg_temp.como('f9_0b', c.mgr_a, format('select public.inv_foto_confirmar(%L, 0, 0, ''producto'', %L, 1, 10, 1000, null, null)::text', pg_temp.id('d9'), pg_temp.id('pA'))),
       pg_temp.como('f9_sin', c.owner_id, format('select public.inv_foto_confirmar(%L, 0, 5, ''producto'', %L, 1, 10, 1000, null, null)::text', pg_temp.id('d9'), pg_temp.id('pA'))),
       pg_temp.como('f8_cero', c.owner_id, format('select public.inv_foto_confirmar(%L, 0, 0, ''producto'', %L, 1, 0, 1000, null, null)::text', pg_temp.id('d8'), pg_temp.id('pA'))),
       pg_temp.como('f8_0', c.owner_id, format('select public.inv_foto_confirmar(%L, 0, 0, ''producto'', %L, 1, 5, 1000, null, null)::text', pg_temp.id('d8'), pg_temp.id('pA'))),
       pg_temp.como('f9_mgr_b', c.mgr_b, format('select public.inv_foto_confirmar(%L, 0, 1, ''cuenta'', null, null, null, null, ''limpieza'', null)::text', pg_temp.id('d9')))
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '13 fotos: las líneas de «recibo sin FE» y «falta FE» vencida entran a la cola marcadas, y SOLO cuentan cuando una persona las confirma',
       (select count(*) from jsonb_array_elements(pg_temp.j('q2') -> 'fotos') x where x ->> 'document_id' = pg_temp.id('d9')::text) = 2
       and (select count(*) from jsonb_array_elements(pg_temp.j('q2') -> 'fotos') x where x ->> 'document_id' = pg_temp.id('d8')::text) = 2
       and (select count(*) from jsonb_array_elements(pg_temp.j('q2') -> 'fotos') x where x ->> 'estado' = 'falta_fe_vencida') = 2
       and pg_temp.res('f9_0') = 'confirmada' and pg_temp.res('f9_1') = 'cuenta' and pg_temp.res('f9_0b') = 'ya_estaba'
       and pg_temp.res('f8_0') = 'confirmada'
       and (select count(*) from public.inv_movimientos m where m.origen = 'foto' and m.document_id = pg_temp.id('d9')) = 1,
       concat_ws(' / ', pg_temp.a('f9_0'), pg_temp.a('f9_1'), pg_temp.a('f9_0b'), pg_temp.a('f8_0'));
insert into _r208 (caso, ok, detalle)
select '14 foto: línea que no existe o cantidad cero → 22023; el manager de otro local → 42501',
       pg_temp.a('f9_sin') = 'ERR 22023' and pg_temp.a('f8_cero') = 'ERR 22023' and pg_temp.a('f9_mgr_b') = 'ERR 42501',
       concat_ws(' / ', pg_temp.a('f9_sin'), pg_temp.a('f8_cero'), pg_temp.a('f9_mgr_b'));
-- llega la FE de la compra de la foto 8 (misma clave): F2 la cruza; se asocia su línea y la de foto queda reemplazada
select pg_temp.fe('f8', 8, 3, 40, jsonb_build_array(pg_temp.l(1, 'Z9', 'Ud', 5, 5000)));
select pg_temp.como('rZ9', c.owner_id, pg_temp.rq('prueba-208', 3, 'Z9', 'ud', 'producto', 'pA', 1, null)) from _c208 c;
insert into _r208 (caso, ok, detalle)
select '15 foto + FE de la misma compra: 1 movimiento vigente (el de la FE) y 1 reemplazado (el de la foto, «fe_llego»); nunca suman los dos',
       pg_temp.res('rZ9') = 'asociada' and pg_temp.mv(8) = 1
       and (select estado = 'reemplazado' and motivo_estado = 'fe_llego' from public.inv_movimientos m where m.origen = 'foto' and m.document_id = pg_temp.id('d8'))
       and (select estado = 'vigente' from public.inv_movimientos m where m.origen = 'foto' and m.document_id = pg_temp.id('d9')),
       (select string_agg(estado || ':' || coalesce(motivo_estado, ''), ', ') from public.inv_movimientos m where m.origen = 'foto');

select pg_temp.como('f8_1', c.owner_id, format('select public.inv_foto_confirmar(%L, 0, 1, ''producto'', %L, 1, 1, 1000, null, null)::text', pg_temp.id('d8'), pg_temp.id('pA'))) from _c208 c;
insert into _r208 (caso, ok, detalle)
select '37 foto de una recepción que F2 ya concilió con su FE: no se confirma de foto (22023; manda la FE)',
       pg_temp.a('f8_1') = 'ERR 22023' and not exists (select 1 from public.inv_foto_lineas where document_id = pg_temp.id('d8') and item = 1),
       pg_temp.a('f8_1');

-- ═══ D. Costos (§6.3, §12.1) y «sin precio» (§7.4) ════════════════════════════════════════════════════════════════
select pg_temp.jg('c1', c.mgr_a, 'select public.inv_costos(''prueba-208'')::text') from _c208 c;
insert into _r208 (caso, ok, detalle)
select '17 último precio al lado del promedio (₡1.100, de X1 hace 3 días) y la referencia = promedio de 90 días',
       (pg_temp.pc('c1', 'Producto A') ->> 'ultimo')::numeric = 1100
       and (pg_temp.pc('c1', 'Producto A') ->> 'referencia')::numeric = (pg_temp.pc('c1', 'Producto A') ->> 'promedio_90')::numeric
       and pg_temp.pc('c1', 'Producto A') ->> 'fuente' = 'promedio_90',
       pg_temp.pc('c1', 'Producto A')::text;
select pg_temp.como('k6', c.contador, format('select public.fe_reclasificar(%L, ''personal'', null, ''compra del dueño'')::text', pg_temp.id('f6'))) from _c208 c;
select pg_temp.como('s4', c.owner_id, 'select public.inv_compras_sincronizar(''prueba-208'')::text') from _c208 c;
select pg_temp.jg('c2', c.owner_id, 'select public.inv_costos(''prueba-208'')::text') from _c208 c;
insert into _r208 (caso, ok, detalle)
select '18 factura reclasificada «personal» (§12.3): su movimiento queda reemplazado («fuera») y el promedio de 90 días baja a ₡1.043,243243 (115.800 / 111)',
       pg_temp.mv(6, 'reemplazado') = 1 and pg_temp.mv(6, 'vigente') = 0
       and (pg_temp.pc('c2', 'Producto A') ->> 'promedio_90')::numeric = 1043.243243
       and (pg_temp.pc('c1', 'Producto A') ->> 'promedio_90')::numeric = 1035.555556,
       concat_ws(' / ', pg_temp.pc('c1', 'Producto A') ->> 'promedio_90', pg_temp.pc('c2', 'Producto A') ->> 'promedio_90');
select pg_temp.como('k6b', c.contador, format('select public.fe_reclasificar(%L, ''normal'', null, null)::text', pg_temp.id('f6'))) from _c208 c;
select pg_temp.como('s5', c.owner_id, 'select public.inv_compras_sincronizar(''prueba-208'')::text') from _c208 c;
insert into _r208 (caso, ok, detalle)
select '19 vuelve a «normal»: el MISMO movimiento revive (no se duplica)',
       pg_temp.mv(6, 'vigente') = 1 and pg_temp.mv(6, 'reemplazado') = 0 and (pg_temp.aj('s5') ->> 'revividos')::int = 1,
       pg_temp.a('s5');
insert into _r208 (caso, ok, detalle)
select '20 «sin precio»: sin compra ni costo a mano → referencia null y sin_precio (NUNCA ₡0); con costo a mano → «manual» ₡500',
       pg_temp.pc('c2', 'Producto C') -> 'referencia' = 'null'::jsonb and (pg_temp.pc('c2', 'Producto C') ->> 'sin_precio')::boolean
       and pg_temp.pc('c2', 'Producto C') -> 'ultimo' = 'null'::jsonb
       and (pg_temp.pc('c2', 'Producto D') ->> 'referencia')::numeric = 500 and pg_temp.pc('c2', 'Producto D') ->> 'fuente' = 'manual'
       and not (pg_temp.pc('c2', 'Producto D') ->> 'sin_precio')::boolean,
       concat_ws(' / ', pg_temp.pc('c2', 'Producto C')::text, pg_temp.pc('c2', 'Producto D') ->> 'fuente');
insert into _r208 (caso, ok, detalle)
select '21 gramos: Producto B promedio (10.000×1 + 3.000×1,3) / 13.000 = ₡1,069231 por g; último ₡1,3',
       (pg_temp.pc('c2', 'Producto B') ->> 'promedio_90')::numeric = 1.069231 and (pg_temp.pc('c2', 'Producto B') ->> 'ultimo')::numeric = 1.3,
       pg_temp.pc('c2', 'Producto B')::text;
select pg_temp.jg('c3', c.mgr_b, 'select public.inv_costos(null)::text'),
       pg_temp.como('c_mgr_otro', c.mgr_a, 'select public.inv_costos(''prueba-208b'')::text'),
       pg_temp.como('c_cajero', c.cajero, 'select public.inv_costos(''prueba-208'')::text')
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '22 costos por local (§12.1-8): el manager B ve solo los de su local; el A no lee los del B (42501); el cajero nada (42501)',
       (select count(*) from jsonb_array_elements(pg_temp.j('c3') -> 'productos')) = 1
       and pg_temp.j('c3') -> 'productos' -> 0 ->> 'location_id' = 'prueba-208b'
       and pg_temp.a('c_mgr_otro') = 'ERR 42501' and pg_temp.a('c_cajero') = 'ERR 42501',
       concat_ws(' / ', pg_temp.a('c_mgr_otro'), pg_temp.a('c_cajero'));

-- ═══ E. Aviso de suba de precio (§6.3) ═════════════════════════════════════════════════════════════════════════════
select pg_temp.jg('a1', c.owner_id, 'select public.inv_avisos_precio(''prueba-208'', 8)::text'),
       pg_temp.jg('a15', c.owner_id, 'select public.inv_avisos_precio(''prueba-208'', 15)::text')
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '23 suba: la última compra de A a E1 (₡1.100) contra el promedio de las 3 anteriores de E1 (₡1.000) = +10 % > 8 %; impacto = ₡100 × 82 Ud de 30 días = ₡8.200',
       jsonb_array_length(pg_temp.j('a1') -> 'avisos') = 1
       and pg_temp.j('a1') -> 'avisos' -> 0 ->> 'producto' = 'Producto A'
       and (pg_temp.j('a1') -> 'avisos' -> 0 ->> 'antes')::numeric = 1000 and (pg_temp.j('a1') -> 'avisos' -> 0 ->> 'despues')::numeric = 1100
       and (pg_temp.j('a1') -> 'avisos' -> 0 ->> 'pct')::numeric = 10 and pg_temp.j('a1') -> 'avisos' -> 0 ->> 'sentido' = 'suba'
       and (pg_temp.j('a1') -> 'avisos' -> 0 ->> 'impacto_mensual')::numeric = 8200,
       (pg_temp.j('a1') -> 'avisos')::text;
insert into _r208 (caso, ok, detalle)
select '24 umbral 15 % → sin aviso; Producto B (+30 %) sin aviso porque el factor de la línea es nuevo (kg × 1000 contra bolsa × 5000)',
       jsonb_array_length(pg_temp.j('a15') -> 'avisos') = 0
       and not exists (select 1 from jsonb_array_elements(pg_temp.j('a1') -> 'avisos') x where x ->> 'producto' = 'Producto B'),
       (pg_temp.j('a15') -> 'avisos')::text;
select pg_temp.como('visto', c.mgr_a, format('select public.inv_aviso_visto(%L)::text', pg_temp.j('a1') -> 'avisos' -> 0 ->> 'movimiento_id')),
       pg_temp.como('visto_b', c.mgr_b, format('select public.inv_aviso_visto(%L)::text', pg_temp.j('a1') -> 'avisos' -> 0 ->> 'movimiento_id'))
  from _c208 c;
select pg_temp.jg('a2', c.owner_id, 'select public.inv_avisos_precio(''prueba-208'', 8)::text') from _c208 c;
insert into _r208 (caso, ok, detalle)
select '25 «Visto» lo saca de la lista (manager de su local); el manager de otro local no puede (42501)',
       pg_temp.res('visto') = 'visto' and pg_temp.a('visto_b') = 'ERR 42501' and jsonb_array_length(pg_temp.j('a2') -> 'avisos') = 0,
       concat_ws(' / ', pg_temp.a('visto'), pg_temp.a('visto_b'));

-- ═══ F. Permisos, local y escrituras prohibidas ════════════════════════════════════════════════════════════════════
select pg_temp.jg('qb', c.mgr_b, 'select public.inv_cola(''prueba-208b'')::text'),
       pg_temp.como('q_mgr_otro', c.mgr_a, 'select public.inv_cola(''prueba-208b'')::text'),
       pg_temp.como('q_cajero', c.cajero, 'select public.inv_cola(''prueba-208'')::text'),
       pg_temp.como('s_mgr_otro', c.mgr_a, 'select public.inv_compras_sincronizar(''prueba-208b'')::text'),
       pg_temp.como('r_mgr_otro', c.mgr_a, pg_temp.rq('prueba-208b', 1, 'ABC-24', 'caja', 'producto', 'pE', 24, null)),
       pg_temp.como('r_cajero', c.cajero, pg_temp.rq('prueba-208', 1, 'ABC-24', 'unid', 'producto', 'pA', 1, null)),
       pg_temp.como('r_prod_otro', c.owner_id, pg_temp.rq('prueba-208', 1, 'ABC-24', 'unid', 'producto', 'pE', 1, null)),
       pg_temp.como('r_factor0', c.owner_id, pg_temp.rq('prueba-208', 1, 'ABC-24', 'unid', 'producto', 'pA', 0, null)),
       pg_temp.como('r_nada', c.owner_id, pg_temp.rq('prueba-208', 1, 'NO-EXISTE', 'ud', 'producto', 'pA', 1, null))
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '26 multi-local: la línea del local B queda en la cola del B (su manager la ve) y no mueve el A; el manager A no lee, no sincroniza ni asocia en B (42501)',
       (pg_temp.gq('qb', 'ABC-24', 'caja') ->> 'lineas')::int = 1 and pg_temp.mv(7, 'vigente') = 0
       and pg_temp.a('q_mgr_otro') = 'ERR 42501' and pg_temp.a('s_mgr_otro') = 'ERR 42501' and pg_temp.a('r_mgr_otro') = 'ERR 42501',
       concat_ws(' / ', pg_temp.a('q_mgr_otro'), pg_temp.a('s_mgr_otro'), pg_temp.a('r_mgr_otro'));
insert into _r208 (caso, ok, detalle)
select '27 cajero y anon: nada (42501, sin execute); asociar a un producto de otro local, factor 0 o una llave sin líneas → 22023',
       pg_temp.a('q_cajero') = 'ERR 42501' and pg_temp.a('r_cajero') = 'ERR 42501'
       and pg_temp.anon('select public.inv_cola(null)::text') = 'ERR 42501'
       and not has_function_privilege('anon', 'public.inv_cola(text)', 'execute')
       and not has_function_privilege('anon', 'public.inv_linea_resolver(text,text,text,text,text,text,text,uuid,numeric,text)', 'execute')
       and pg_temp.a('r_prod_otro') = 'ERR 22023' and pg_temp.a('r_factor0') = 'ERR 22023' and pg_temp.a('r_nada') = 'ERR 22023',
       concat_ws(' / ', pg_temp.a('q_cajero'), pg_temp.a('r_prod_otro'), pg_temp.a('r_factor0'), pg_temp.a('r_nada'));
select pg_temp.como('w_mov', c.owner_id, format('insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, document_id) values (''prueba-208'', ''compra'', %L, 1, 1, ''CRC'', 1, current_date, ''x'', ''foto'', ''x'', ''x'', 1, 1, null) returning ''escribió''', pg_temp.id('pA'))),
       pg_temp.como('w_upd', c.owner_id, 'update public.inv_movimientos set cantidad = 1 where location_id = ''prueba-208'' returning ''escribió'''),
       pg_temp.como('w_prod', c.owner_id, 'insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol) values (''prueba-208'', ''Producto Z'', ''ud'', ''cocina'', ''alimentos'', ''alimentos'', gen_random_uuid(), ''owner'') returning ''escribió'''),
       pg_temp.como('w_regla', c.owner_id, format('insert into public.inv_linea_producto (location_id, proveedor, llave, unidad, producto_id, factor, creado_por, creado_rol) values (''prueba-208'', ''x'', ''x'', ''ud'', %L, 1, gen_random_uuid(), ''owner'') returning ''escribió''', pg_temp.id('pA'))),
       pg_temp.como('w_borrar_prod', c.owner_id, 'delete from public.inv_productos where location_id = ''prueba-208'' returning ''borró'''),
       pg_temp.como('w_cuenta_ct', c.contador, 'update public.pl_cuentas set finance_account_id = null where id = ''servicios'' returning ''ok'''),
       pg_temp.como('w_cuenta_mgr', c.mgr_a, 'insert into public.pl_cuentas (id, nombre, tipo) values (''prueba_208'', ''Prueba'', ''gasto_operativo'') returning ''escribió''')
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '28 nadie escribe directo el ledger, el catálogo ni lo aprendido, ni borra un producto (42501); el plan de cuentas: contador sí, manager no',
       pg_temp.a('w_mov') = 'ERR 42501' and pg_temp.a('w_upd') = 'ERR 42501' and pg_temp.a('w_prod') = 'ERR 42501'
       and pg_temp.a('w_regla') = 'ERR 42501' and pg_temp.a('w_borrar_prod') = 'ERR 42501'
       and pg_temp.a('w_cuenta_ct') = 'ok' and pg_temp.a('w_cuenta_mgr') = 'ERR 42501',
       concat_ws(' / ', pg_temp.a('w_mov'), pg_temp.a('w_upd'), pg_temp.a('w_prod'), pg_temp.a('w_regla'), pg_temp.a('w_borrar_prod'),
                 pg_temp.a('w_cuenta_ct'), pg_temp.a('w_cuenta_mgr'));
insert into _a208 select 't_upd', pg_temp.error_de(format('update public.inv_movimientos set cantidad = cantidad * 2 where idem_key like %L', 'fe:' || pg_temp.clave(1) || '%'));
insert into _a208 select 't_del', pg_temp.error_de(format('delete from public.inv_movimientos where idem_key like %L', 'fe:' || pg_temp.clave(1) || '%'));
insert into _a208 select 't_est', pg_temp.error_de(format('update public.inv_movimientos set motivo_estado = motivo_estado where idem_key like %L', 'fe:' || pg_temp.clave(1) || '%'));
insert into _r208 (caso, ok, detalle)
select '29 ledger que solo inserta: ni el dueño de la tabla cambia una cantidad ni borra (42501); solo cambia el estado',
       pg_temp.a('t_upd') like '42501 %' and pg_temp.a('t_del') like '42501 %' and pg_temp.a('t_est') = 'ok',
       concat_ws(' / ', pg_temp.a('t_upd'), pg_temp.a('t_del'), pg_temp.a('t_est'));
select pg_temp.como('cf', c.mgr_a, format('select public.inv_movimiento_confirmar(%L)::text',
         (select id from public.inv_movimientos where origen_linea = 'fe:' || pg_temp.clave(5) || ':1' and estado = 'vigente'))) from _c208 c;
insert into _r208 (caso, ok, detalle)
select '30 confirmar solo lo que está «a confirmar» (un vigente → 22023)', pg_temp.a('cf') = 'ERR 22023', pg_temp.a('cf');
insert into _r208 (caso, ok, detalle)
select '31 nada de la 208 escribe la Caja, la Bandeja, las FE ni los cruces (huella igual)', pg_temp.huella() = h.antes, null from _h208 h;
insert into _r208 (caso, ok, detalle)
select '32 plan de cuentas: la lista base de P1 mapeada a finance_accounts (alimentos → a5200) y «servicios» sin mapeo (pendiente del contador)',
       (select count(*) from public.pl_cuentas) >= 9
       and (select finance_account_id from public.pl_cuentas where id = 'alimentos') is not distinct from (select id from public.finance_accounts where id = 'a5200')
       and (select finance_account_id from public.pl_cuentas where id = 'servicios') is null
       and (select tipo from public.pl_cuentas where id = 'limpieza') = 'gasto_operativo',
       null;
insert into _r208 (caso, ok, detalle)
select '33 «hoy» es Costa Rica y dos lecturas seguidas de la cola y los costos dan lo mismo (orden fijo, R06)',
       (pg_temp.j('c2') ->> 'hoy')::date = (now() at time zone 'America/Costa_Rica')::date
       and pg_temp.ver(c.owner_id, 'select public.inv_cola(''prueba-208'')::text') = pg_temp.ver(c.owner_id, 'select public.inv_cola(''prueba-208'')::text')
       and pg_temp.ver(c.owner_id, 'select public.inv_costos(''prueba-208'')::text') = pg_temp.ver(c.owner_id, 'select public.inv_costos(''prueba-208'')::text'),
       pg_temp.j('c2') ->> 'hoy'
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '34 desactivar un producto: no se borra; inactivo no se ofrece para asociar (22023)',
       pg_temp.ver(c.owner_id, format('select public.inv_producto_activo(%L, false)::text', pg_temp.id('pC'))) like '%inactivo%'
       and pg_temp.ver(c.owner_id, format('select public.inv_linea_resolver(''prueba-208'', %L, ''ABC-24'', null, null, ''unid'', ''producto'', %L, 1, null)::text', pg_temp.ced(1), pg_temp.id('pC'))) = 'ERR 22023'
       and exists (select 1 from public.inv_productos where id = pg_temp.id('pC')),
       null
  from _c208 c;

-- ═══ G. Ronda 2 del verificador ════════════════════════════════════════════════════════════════════════════════════
select pg_temp.como('rls_b_mov', c.mgr_b, 'select count(*)::text from public.inv_movimientos where location_id = ''prueba-208'''),
       pg_temp.como('rls_b_prod', c.mgr_b, 'select count(*)::text from public.inv_productos where location_id = ''prueba-208'''),
       pg_temp.como('rls_b_regla', c.mgr_b, 'select count(*)::text from public.inv_linea_producto where location_id = ''prueba-208'''),
       pg_temp.como('rls_a_mov', c.mgr_a, 'select count(*)::text from public.inv_movimientos where location_id = ''prueba-208'''),
       pg_temp.como('rls_caj', c.cajero, 'select count(*)::text from public.inv_movimientos'),
       pg_temp.como('act_x', c.owner_id, 'select public.inv_producto_activo(''00000000-0000-4000-8208-00000000ffff'', true)::text')
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '36 lectura directa (RLS): el manager B no ve movimientos, productos ni reglas del local A (0 filas); el A sí; el cajero nada',
       pg_temp.a('rls_b_mov') = '0' and pg_temp.a('rls_b_prod') = '0' and pg_temp.a('rls_b_regla') = '0'
       and pg_temp.a('rls_a_mov')::int > 0 and pg_temp.a('rls_caj') = '0',
       concat_ws(' / ', pg_temp.a('rls_b_mov'), pg_temp.a('rls_b_prod'), pg_temp.a('rls_b_regla'), pg_temp.a('rls_a_mov'), pg_temp.a('rls_caj'));
insert into _r208 (caso, ok, detalle)
select '38 activar un producto que no existe → 22023 (no responde «activo»)', pg_temp.a('act_x') = 'ERR 22023', pg_temp.a('act_x');
insert into _a208 select 't_trunc', pg_temp.error_de('truncate public.inv_movimientos cascade');
insert into _r208 (caso, ok, detalle)
select '39 TRUNCATE del ledger: frenado (42501) aunque lo corra el dueño de la tabla', pg_temp.a('t_trunc') like '42501 %', pg_temp.a('t_trunc');

-- borrar en Caja el pago de la foto 9 (con su línea confirmada) con la RPC REAL de Caja: no se traba
create temp table _m9 on commit drop as
  select id from public.inv_movimientos where origen = 'foto' and document_id = pg_temp.id('d9');
grant select on _m9 to public;
select pg_temp.como('rpc_m9', c.owner_id,
  format('select ''ok'' from (select public.delete_movement_cascade(%L, ''prueba 208: borrar pago con foto en inventario'')) x', pg_temp.id('m9'))) from _c208 c;
select pg_temp.jg('q9', c.owner_id, 'select public.inv_cola(''prueba-208'')::text'),
       pg_temp.jg('c9', c.owner_id, 'select public.inv_costos(''prueba-208'')::text'),
       pg_temp.como('sd_mgr', c.mgr_a, format('select public.inv_movimiento_descartar(%L)::text', (select id from _m9))),
       pg_temp.como('sd_mgr_conf', c.mgr_a, format('select public.inv_movimiento_confirmar(%L)::text', (select id from _m9)))
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '40 borrar en Caja (delete_movement_cascade) un pago cuya foto tiene una compra confirmada: NO se traba; la foto se va, el movimiento queda «sin_documento» (document_id null), sale del promedio (₡1.038,4 = 129.800 / 125) y va a la cola',
       pg_temp.a('rpc_m9') = 'ok'
       and not exists (select 1 from public.documents where id = pg_temp.id('d9'))
       and not exists (select 1 from public.cash_movements where id = pg_temp.id('m9'))
       and coalesce((select estado = 'sin_documento' and document_id is null from public.inv_movimientos where id = (select id from _m9)), false)
       and (pg_temp.pc('c9', 'Producto A') ->> 'promedio_90')::numeric = 1038.4
       and exists (select 1 from jsonb_array_elements(pg_temp.j('q9') -> 'a_confirmar') x
                    where x ->> 'id' = (select id from _m9)::text and x ->> 'estado' = 'sin_documento'),
       concat_ws(' / ', pg_temp.a('rpc_m9'), (select estado from public.inv_movimientos where id = (select id from _m9)),
                 pg_temp.pc('c9', 'Producto A') ->> 'promedio_90');
select pg_temp.como('sd_ct', c.contador, format('select public.inv_movimiento_descartar(%L)::text', (select id from _m9))),
       pg_temp.como('sd_ct2', c.contador, format('select public.inv_movimiento_descartar(%L)::text', (select id from _m9)))
  from _c208 c;
insert into _r208 (caso, ok, detalle)
select '41 «sin_documento» lo deciden owner o contador: el manager no descarta ni mantiene (42501); el contador descarta → «reemplazado» (no se borra); otra vez → 22023',
       pg_temp.a('sd_mgr') = 'ERR 42501' and pg_temp.a('sd_mgr_conf') = 'ERR 42501' and pg_temp.res('sd_ct') = 'descartado'
       and pg_temp.a('sd_ct2') = 'ERR 22023'
       and coalesce((select estado = 'reemplazado' from public.inv_movimientos where id = (select id from _m9)), false),
       concat_ws(' / ', pg_temp.a('sd_mgr'), pg_temp.a('sd_mgr_conf'), pg_temp.a('sd_ct'), pg_temp.a('sd_ct2'));
-- la huella de Caja/Bandeja cambió A PROPÓSITO (el borrado de arriba): la vuelta atrás se compara contra la de ahora
update _h208 set antes = pg_temp.huella();

-- ═══ J. Vuelta atrás ═════════════════════════════════════════════════════════════════════════════════════════════
-- @@208_rollback@@
insert into _r208 (caso, ok, detalle)
select '90 después de 208_rollback.sql: sin tablas ni funciones de la 208; F1, F2, Bandeja y Caja intactas',
       to_regclass('public.inv_movimientos') is null and to_regclass('public.inv_productos') is null
       and to_regclass('public.inv_linea_producto') is null and to_regclass('public.fe_linea_cuenta') is null
       and to_regclass('public.inv_foto_lineas') is null and to_regclass('public.inv_avisos_vistos') is null
       and to_regclass('public.pl_cuentas') is null
       and to_regprocedure('public.inv_cola(text)') is null and to_regprocedure('public.inv_costos(text)') is null
       and to_regprocedure('public.inv_compras_sincronizar(text)') is null and to_regprocedure('public._inv_llave(text,text,text,text)') is null
       and to_regprocedure('public._inv_movimientos_solo_estado()') is null
       and to_regprocedure('public.fe_conciliacion(text,integer)') is not null
       and pg_temp.huella() = h.antes,
       null from _h208 h;
insert into _a208 select 'j91a', pg_temp.error_de(
-- @@208_texto@@
);
insert into _a208 select 'j91b', pg_temp.error_de(
-- @@208_texto@@
);
insert into _r208 (caso, ok, detalle)
select '91 guarda: la 208 entra sobre la base sin ella y, otra vez, se para con P0001 «ya existe»',
       pg_temp.a('j91a') = 'ok' and pg_temp.a('j91b') like 'P0001 208: % ya existe: se para sin tocar nada',
       concat_ws(' / ', pg_temp.a('j91a'), pg_temp.a('j91b'));

-- @@fin@@
select n, caso, case when ok then 'OK' else 'FALLA' end as resultado, left(coalesce(detalle, ''), 300) as detalle from _r208 order by n;
select json_build_object(
  'ok', (select count(*) from _r208 where ok), 'fallas', (select count(*) from _r208 where ok is not true),
  'fallaron', (select json_agg(json_build_array(left(caso, 2), left(coalesce(detalle, ''), 200)) order by n) from _r208 where ok is not true)) as resultado;
rollback;
