-- 242_pruebas · factor de UNA compra, servicio revisado y FE sin receptor al P&L (mig 242). Transacción que termina en
-- ROLLBACK: no deja nada.
-- LOCALES FICTICIOS 'prueba-242a' y 'prueba-242b', cédulas con patrón obvio (3101000242NN), «Proveedor de prueba 242-N»,
-- cuenta ficticia 'prueba242_gasto', usuarios y montos inventados. Necesita una base CON la 241 (o la 226 y la 217) y SIN
-- la 242: staging o un Postgres 16 local armado con `HASTA=241 bash scripts/sql/local_armar_base.sh <base>` (+ preludios
-- con --local, R38). Se arma y se corre con scripts/sql/242_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): @@preludio@@ · @@242@@ (la migración; rota a propósito con --mutar) · @@extra@@ (casos
-- 90–93 de guarda y vuelta atrás, solo en local: llevan la migración entera como texto).
-- Casos: A factor solo para esta compra · B «Es producto, está bien» · C FE sin receptor · I5 nada escribe
-- cash_movements · 90–93 guarda y vuelta atrás.
begin;
-- @@preludio@@
do $esquema242$
begin
  if to_regprocedure('public.inv_compras_sincronizar(text)') is null or to_regclass('public.fe_emisor_gasto') is null then
    raise exception '242_pruebas: falta la 226 o la 217';
  end if;
  if to_regprocedure('public.inv_movimiento_factor_compra(uuid,numeric,text)') is not null then
    raise exception '242_pruebas: la 242 ya está aplicada';
  end if;
end
$esquema242$;
create temp table _r242 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r242 to public;
grant usage on sequence _r242_n_seq to public;
create temp table _id242 (k text primary key, id uuid) on commit drop;
grant all on _id242 to public;
create temp table _t242 (k text primary key, v text) on commit drop;   -- respuestas (texto o «ERR …»)
grant all on _t242 to public;
create temp table _c242 on commit drop as
select '00000000-0000-4000-8242-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8242-0000000000c1'::uuid as conta,
       '00000000-0000-4000-8242-0000000000a1'::uuid as mgr,      -- manager del local a
       '00000000-0000-4000-8242-0000000000a3'::uuid as mgrb,     -- manager del local b
       '00000000-0000-4000-8242-0000000000e2'::uuid as cajero;   -- cajero del local a
grant select on _c242 to public;
insert into public.locations (id, name, is_active) values ('prueba-242a', 'Local de prueba 242a', false),
  ('prueba-242b', 'Local de prueba 242b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 242"}'::jsonb from _c242 c, unnest(array[c.owner_id, c.conta, c.mgr, c.mgrb, c.cajero]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c242 c, (values (1, 'owner'), (2, 'contador'), (3, 'manager'), (4, 'manager'), (5, 'cajero')) r(i, rol)
 where p.id = (array[c.owner_id, c.conta, c.mgr, c.mgrb, c.cajero])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-242a' from _c242;
insert into public.profile_locations (profile_id, location_id) select mgrb, 'prueba-242b' from _c242;
insert into public.profile_locations (profile_id, location_id) select cajero, 'prueba-242a' from _c242;
insert into public.pl_cuentas (id, nombre, tipo, activo, orden) values ('prueba242_gasto', 'Gasto ficticio 242', 'gasto_operativo', true, 999)
  on conflict (id) do nothing;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id242 where _id242.k = $1 $$;
create function pg_temp.d(n integer) returns timestamptz language sql stable as
$$ select ((now() at time zone 'America/Costa_Rica')::date - n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '091242' || '310100024200' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000242' || lpad(n::text, 2, '0') $$;
-- comprobante con UNA línea. estado 'ok' (con local) o 'receptor_distinto' (sin local, con motivo y receptor)
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, total numeric, codigo text default 'CAJ',
                           cant numeric default 1, loc text default 'prueba-242a', tipo text default 'factura',
                           moneda text default 'CRC', cabys text default '2300000000000', estado text default 'ok',
                           motivo text default null, receptor text default '3101999242') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      receptor_cedula, moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
                                      xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (case when estado = 'receptor_distinto' then null else loc end, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'),
          emision, pg_temp.ced(emisor), 'Proveedor de prueba 242-' || emisor, receptor,
          moneda, case when moneda = 'CRC' then 1 else 500 end, total, 0, total, 'prueba-242/' || n || '.xml',
          md5('242-' || n) || md5('242b-' || n), estado, motivo, 'prueba-242', emision)
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, cabys, codigo, 'Renglon de prueba 242', cant, 'Unid', null, total / cant, total, total, 0, total);
  insert into _id242 values (k, i);
  return i;
end $$;
-- correr una consulta como el usuario u: texto o «ERR <sqlstate> <mensaje>»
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
create function pg_temp.guardar(k text, v text) returns text language sql as
$$ insert into _t242 values (k, v) on conflict on constraint _t242_pkey do update set v = excluded.v returning v $$;
create function pg_temp.r(k text) returns text language sql as $$ select v from _t242 where _t242.k = $1 $$;
create function pg_temp.rj(k text) returns jsonb language sql as $$ select case when v like '{%' then v::jsonb end from _t242 where _t242.k = $1 $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r242 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
create function pg_temp.u(rol text) returns uuid language sql as
$$ select case rol when 'owner' then owner_id when 'contador' then conta when 'mgr' then mgr when 'mgrb' then mgrb else cajero end from _c242 $$;
-- el movimiento NO reemplazado de la línea 1 de un comprobante
create function pg_temp.mov(comp text) returns public.inv_movimientos language sql as
$$ select m.* from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id(comp) and m.estado <> 'reemplazado' $$;
create function pg_temp.sync(loc text default 'prueba-242a') returns text language sql as
$$ select pg_temp.ver(pg_temp.u('owner'), format('select public.inv_compras_sincronizar(%L)::text', loc)) $$;
create function pg_temp.cola(rol text default 'owner', loc text default 'prueba-242a') returns jsonb language plpgsql as $$
declare t text := pg_temp.ver(pg_temp.u(rol), format('select public.inv_cola(%L)::text', loc));
begin return case when t like '{%' then t::jsonb end; end $$;
grant execute on all functions in schema pg_temp to public;

update public.fe_ajustes set corte_historico = pg_temp.d(60);
create temp table _cash0 on commit drop as select count(*) as n, md5(string_agg(id::text, ',' order by id)) as h from public.cash_movements;

-- ── Datos A: un producto con regla 1 caja = 50 ud ─────────────────────────────────────────────────────────────────
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select l, 'Producto ficticio 242 ' || l, 'ud', 'cocina', 'alimentos', (select c.id from public.pl_cuentas c where c.tipo = 'costo_ventas' and c.activo order by c.orden limit 1),
       owner_id, 'owner' from _c242, unnest(array['prueba-242a', 'prueba-242b']) l;
insert into _id242 select case p.location_id when 'prueba-242a' then 'pa' else 'pb' end, p.id from public.inv_productos p where p.nombre like 'Producto ficticio 242 %';
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select l, pg_temp.ced(1), public._inv_llave('CAJ', '2300000000000', 'Renglon de prueba 242', public._inv_unidad('Unid', null)), 'CAJ', '2300000000000', null,
       public._inv_unidad('Unid', null), pg_temp.id(case l when 'prueba-242a' then 'pa' else 'pb' end), 50, owner_id, 'owner'
  from _c242, unnest(array['prueba-242a', 'prueba-242b']) l;
insert into _id242 select case r.location_id when 'prueba-242a' then 'ra' else 'rb' end, r.id from public.inv_linea_producto r where r.proveedor = pg_temp.ced(1) and r.vigente;
-- referencia: 1 caja a ₡50 000 → ₡1000 por ud
select pg_temp.fe('f0', 1, 1, pg_temp.d(20), 50000);
select pg_temp.fe('f0b', 2, 1, pg_temp.d(20), 50000, loc => 'prueba-242b');
select pg_temp.sync();
select pg_temp.sync('prueba-242b');
-- f1: esa caja trajo 400 ud (₡400 000) → con la regla (50) da ₡8000 por ud → «a confirmar»
select pg_temp.fe('f1', 3, 1, pg_temp.d(10), 400000);
-- f2: una caja de 10 ud a ₡4 000 000 (precio raro de verdad): con 50 → ₡80 000; con 10 → ₡400 000; las dos lejos de la referencia
select pg_temp.fe('f2', 4, 1, pg_temp.d(9), 4000000);
-- fb: lo mismo en el local b
select pg_temp.fe('fb', 5, 1, pg_temp.d(10), 400000, loc => 'prueba-242b');
select pg_temp.sync();
select pg_temp.sync('prueba-242b');

-- ══ Antes de la 242: la regla y el estado de partida ══════════════════════════════════════════════════════════════
select pg_temp.ok('A0 antes: f1, f2 y fb quedan «a confirmar» con el factor de la regla (50)',
  (pg_temp.mov('f1')).estado = 'a_confirmar' and (pg_temp.mov('f1')).factor_usado = 50
  and (pg_temp.mov('f2')).estado = 'a_confirmar' and (pg_temp.mov('fb')).estado = 'a_confirmar' and (pg_temp.mov('f0')).estado = 'vigente',
  format('f1=%s f2=%s fb=%s', (pg_temp.mov('f1')).estado, (pg_temp.mov('f2')).estado, (pg_temp.mov('fb')).estado));
insert into _id242 select 'm1', (pg_temp.mov('f1')).id;
insert into _id242 select 'm2', (pg_temp.mov('f2')).id;
insert into _id242 select 'mb', (pg_temp.mov('fb')).id;

-- ── Datos B: una regla a producto sobre una línea que Hacienda marca como servicio (cerveza ficticia) ───────────────
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-242a', pg_temp.ced(2), public._inv_llave('SRV', '7130000000000', 'Renglon de prueba 242', public._inv_unidad('Unid', null)), 'SRV', '7130000000000', null,
       public._inv_unidad('Unid', null), pg_temp.id('pa'), 1, owner_id, 'owner' from _c242;
insert into _id242 select 'rs', r.id from public.inv_linea_producto r where r.proveedor = pg_temp.ced(2) and r.vigente;
select pg_temp.fe('s1', 10, 2, pg_temp.d(8), 1200, 'SRV', 1, cabys => '7130000000000');
select pg_temp.fe('s2', 11, 2, pg_temp.d(7), 1200, 'SRV', 1, cabys => '7130000000000');

-- ── Datos C: tiquetes SIN receptor (pólizas ficticias, USD) ──────────────────────────────────────────────────────────
-- c1, c2: aceptables · c3: otro motivo más · c4: receptor DISTINTO (otra cédula) con el motivo «sin cédula» forzado (si la
-- vista mirara solo el motivo, entraría) · c5: receptor no configurado · c8: otro emisor sin decisión
select pg_temp.fe('c1', 20, 9, pg_temp.d(150), 100, 'POL', 1, tipo => 'tiquete', moneda => 'USD', cabys => '7130000000000', estado => 'receptor_distinto',
                  motivo => 'emisor no conocido (cédula sin cargar en emisores conocidos) · sin cédula del receptor', receptor => null);
select pg_temp.fe('c2', 21, 9, pg_temp.d(30), 80, 'POL', 1, tipo => 'tiquete', moneda => 'USD', cabys => '7130000000000', estado => 'receptor_distinto',
                  motivo => 'sin cédula del receptor', receptor => null);
select pg_temp.fe('c3', 22, 9, pg_temp.d(30), 70, 'POL', 1, tipo => 'tiquete', moneda => 'USD', cabys => '7130000000000', estado => 'receptor_distinto',
                  motivo => 'sin cédula del receptor · otro XML con la misma clave', receptor => null);
select pg_temp.fe('c4', 23, 9, pg_temp.d(30), 60, 'POL', 1, tipo => 'tiquete', moneda => 'USD', cabys => '7130000000000', estado => 'receptor_distinto',
                  motivo => 'sin cédula del receptor', receptor => '3101888242');
select pg_temp.fe('c5', 24, 9, pg_temp.d(30), 50, 'POL', 1, tipo => 'tiquete', moneda => 'USD', cabys => '7130000000000', estado => 'receptor_distinto',
                  motivo => 'cédula del receptor no configurada', receptor => '3101888242');
-- c6 (ronda 2): motivo aceptable pero RECHAZADO por Hacienda: no entra ni cuenta como aceptado
select pg_temp.fe('c6', 25, 9, pg_temp.d(30), 45, 'POL', 1, tipo => 'tiquete', moneda => 'USD', cabys => '7130000000000', estado => 'receptor_distinto',
                  motivo => 'sin cédula del receptor', receptor => null);
insert into public.fe_respuestas (clave, mensaje, fuente, recibido_en, huella, estado)
values (pg_temp.clave(25), 'rechazado', 'prueba-242', now(), md5('r242-25') || md5('r242b-25'), 'ok');
select pg_temp.fe('c8', 28, 8, pg_temp.d(30), 40, 'POL', 1, tipo => 'tiquete', moneda => 'USD', cabys => '7130000000000', estado => 'receptor_distinto',
                  motivo => 'sin cédula del receptor', receptor => null);
create temp table _fe0 on commit drop as
select md5(string_agg(row(c.*)::text, '|' order by c.id)) as h from public.fe_comprobantes c where c.id in (select id from _id242 where k like 'c%');

-- ══ La 242 ════════════════════════════════════════════════════════════════════════════════════════════════════════
-- @@242@@

-- ══ A · «Factor solo para esta compra» ════════════════════════════════════════════════════════════════════════════
select pg_temp.guardar('a_caj', pg_temp.ver(pg_temp.u('cajero'), format('select public.inv_movimiento_factor_compra(%L, 400, null)::text', pg_temp.id('m1'))));
select pg_temp.guardar('a_mgrb', pg_temp.ver(pg_temp.u('mgrb'), format('select public.inv_movimiento_factor_compra(%L, 400, null)::text', pg_temp.id('m1'))));
select pg_temp.ok('A1 cajero y el manager de OTRO local no pueden (42501)',
  pg_temp.r('a_caj') like 'ERR 42501%' and pg_temp.r('a_mgrb') like 'ERR 42501%otro local%', pg_temp.r('a_caj') || ' / ' || pg_temp.r('a_mgrb'));
select pg_temp.guardar('a_igual', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_movimiento_factor_compra(%L, 50, null)::text', pg_temp.id('m1'))));
select pg_temp.guardar('a_cero', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_movimiento_factor_compra(%L, 0, null)::text', pg_temp.id('m1'))));
select pg_temp.guardar('a_tope', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_movimiento_factor_compra(%L, 100001, null)::text', pg_temp.id('m1'))));
select pg_temp.guardar('a_vig', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_movimiento_factor_compra(%L, 400, null)::text', (pg_temp.mov('f0')).id)));
select pg_temp.ok('A2 mismo factor de la regla, 0, > 100000 o una compra que ya cuenta: 22023 sin tocar nada',
  pg_temp.r('a_igual') like 'ERR 22023%mismo factor%' and pg_temp.r('a_cero') like 'ERR 22023%' and pg_temp.r('a_tope') like 'ERR 22023%'
  and pg_temp.r('a_vig') like 'ERR 22023%' and (pg_temp.mov('f1')).id = pg_temp.id('m1') and (pg_temp.mov('f1')).estado = 'a_confirmar'
  and not exists (select 1 from public.inv_factor_compra f where f.location_id in ('prueba-242a', 'prueba-242b')),
  concat_ws(' / ', pg_temp.r('a_igual'), pg_temp.r('a_cero'), pg_temp.r('a_tope'), pg_temp.r('a_vig')));
select pg_temp.guardar('a1', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_movimiento_factor_compra(%L, 400, %L)::text', pg_temp.id('m1'), 'bulto grande')));
select pg_temp.ok('A3 owner: ESA compra queda vigente con 1 caja = 400 (400 ud a ₡1000), la vieja «reemplazado» con el rastro',
  pg_temp.rj('a1') ->> 'resultado' = 'corregido'
  and (pg_temp.mov('f1')).estado = 'vigente' and (pg_temp.mov('f1')).factor_usado = 400 and (pg_temp.mov('f1')).cantidad = 400
  and (pg_temp.mov('f1')).costo_unitario = 1000 and (pg_temp.mov('f1')).motivo_estado = 'factor solo para esta compra'
  and (pg_temp.mov('f1')).regla_id = pg_temp.id('ra')
  and (select m.estado = 'reemplazado' and m.motivo_estado = 'factor_compra:' || (pg_temp.rj('a1') ->> 'id') and m.estado_por = pg_temp.u('owner')
         from public.inv_movimientos m where m.id = pg_temp.id('m1')),
  pg_temp.r('a1') || ' · ' || coalesce((pg_temp.mov('f1')).estado || ' f=' || (pg_temp.mov('f1')).factor_usado || ' c=' || (pg_temp.mov('f1')).costo_unitario, 'sin mov'));
select pg_temp.ok('A4 rastro: quién, rol, cuándo, factor de la regla (50) y nuevo (400), movimiento viejo y nuevo, nota',
  (select count(*) = 1 and bool_and(f.por = pg_temp.u('owner') and f.rol = 'owner' and f.en is not null and f.factor_regla = 50 and f.factor = 400
          and f.movimiento_id = pg_temp.id('m1') and f.movimiento_nuevo = (pg_temp.mov('f1')).id and f.nota = 'bulto grande' and f.vigente
          and f.regla_id = pg_temp.id('ra'))
     from public.inv_factor_compra f where f.location_id in ('prueba-242a', 'prueba-242b')), null);
select pg_temp.ok('A5 la regla NO cambia (misma fila, vigente, 50)',
  (select r.vigente and r.factor = 50 from public.inv_linea_producto r where r.id = pg_temp.id('ra'))
  and (select count(*) = 1 from public.inv_linea_producto r where r.vigente and r.location_id = 'prueba-242a' and r.proveedor = pg_temp.ced(1)), null);
select pg_temp.guardar('a_sync', pg_temp.sync());
select pg_temp.ok('A6 volver a sincronizar no cambia nada: la compra sigue con 400, una sola no reemplazada, sin insertar',
  pg_temp.rj('a_sync') ->> 'insertados' = '0' and (pg_temp.mov('f1')).factor_usado = 400 and (pg_temp.mov('f1')).estado = 'vigente'
  and (select count(*) from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('f1') and m.estado <> 'reemplazado') = 1,
  pg_temp.r('a_sync'));
select pg_temp.fe('f3', 6, 1, pg_temp.d(5), 50000);
select pg_temp.sync();
select pg_temp.ok('A7 la compra siguiente del mismo artículo usa la regla (50) y entra vigente',
  (pg_temp.mov('f3')).factor_usado = 50 and (pg_temp.mov('f3')).estado = 'vigente', (pg_temp.mov('f3')).estado);
select pg_temp.guardar('a_otra', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_movimiento_factor_compra(%L, 300, null)::text', (pg_temp.mov('f1')).id)));
select pg_temp.ok('A8 la compra ya corregida (vigente) no se vuelve a tocar desde acá (22023)', pg_temp.r('a_otra') like 'ERR 22023%', pg_temp.r('a_otra'));
-- manager de SU local, con un factor que igual queda lejos de la referencia: una persona lo miró → vigente
select pg_temp.guardar('a2', pg_temp.ver(pg_temp.u('mgr'), format('select public.inv_movimiento_factor_compra(%L, 10, null)::text', pg_temp.id('m2'))));
select pg_temp.ok('A9 manager de su local: vigente aunque se aleje 3× de la referencia (la miró una persona), rol manager',
  pg_temp.rj('a2') ->> 'resultado' = 'corregido' and (pg_temp.mov('f2')).estado = 'vigente' and (pg_temp.mov('f2')).factor_usado = 10
  and (select f.rol = 'manager' and f.por = pg_temp.u('mgr') from public.inv_factor_compra f where f.movimiento_id = pg_temp.id('m2')),
  pg_temp.r('a2') || ' · ' || coalesce((pg_temp.mov('f2')).estado, '-'));
select pg_temp.ok('A10 inv_cola ya no la muestra en «Compras a confirmar»; la del local b sigue',
  not exists (select 1 from jsonb_array_elements(pg_temp.cola() -> 'a_confirmar') x where x ->> 'id' in (pg_temp.id('m1')::text, pg_temp.id('m2')::text))
  and exists (select 1 from jsonb_array_elements(pg_temp.cola('owner', 'prueba-242b') -> 'a_confirmar') x where x ->> 'id' = pg_temp.id('mb')::text), null);
select pg_temp.ok('A11 el rastro se lee según el local: cajero y manager de otro local no ven nada; el manager del local, sí',
  pg_temp.ver(pg_temp.u('cajero'), 'select count(*)::text from public.inv_factor_compra') = '0'
  and pg_temp.ver(pg_temp.u('mgrb'), 'select count(*)::text from public.inv_factor_compra') = '0'
  and pg_temp.ver(pg_temp.u('mgr'), 'select count(*)::text from public.inv_factor_compra') = '2',
  concat_ws(' / ', pg_temp.ver(pg_temp.u('cajero'), 'select count(*)::text from public.inv_factor_compra'),
            pg_temp.ver(pg_temp.u('mgrb'), 'select count(*)::text from public.inv_factor_compra'),
            pg_temp.ver(pg_temp.u('mgr'), 'select count(*)::text from public.inv_factor_compra')));
-- la regla cambia (otra fila): el factor de esa compra deja de aplicarse y manda la regla nueva
update public.inv_linea_producto r set vigente = false, reemplazado_por = pg_temp.u('owner'), reemplazado_en = now() where r.id = pg_temp.id('ra');
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-242a', pg_temp.ced(1), public._inv_llave('CAJ', '2300000000000', 'Renglon de prueba 242', public._inv_unidad('Unid', null)), 'CAJ', '2300000000000', null,
       public._inv_unidad('Unid', null), pg_temp.id('pa'), 400, owner_id, 'owner' from _c242;
select pg_temp.sync();
select pg_temp.ok('A12 regla nueva: esa compra se rearma con la regla nueva (sin «:p»), una sola no reemplazada',
  (pg_temp.mov('f1')).regla_id <> pg_temp.id('ra') and (pg_temp.mov('f1')).idem_key not like '%:p%' and (pg_temp.mov('f1')).factor_usado = 400
  and (select count(*) from public.inv_movimientos m where m.fe_comprobante_id = pg_temp.id('f1') and m.estado <> 'reemplazado') = 1
  -- ronda 2: el rastro no queda huérfano: al dejar de estar vigente la regla, el factor de esa compra tampoco
  and (select not f.vigente and f.motivo_baja = 'la regla cambió' and f.baja_en is not null
         from public.inv_factor_compra f where f.movimiento_id = pg_temp.id('m1')), null);

-- ══ B · «Es producto, está bien» ═══════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('B0 la regla a producto sobre líneas de servicio está en la lista, con su regla_id',
  exists (select 1 from jsonb_array_elements(pg_temp.cola() -> 'servicios_producto') x where x ->> 'regla_id' = pg_temp.id('rs')::text and (x ->> 'lineas')::int = 2), null);
create temp table _b0 on commit drop as
select (select count(*) from public.inv_movimientos) as movs, (select count(*) from public.fe_linea_cuenta) as cuentas,
       (select md5(string_agg(row(r.*)::text, '|' order by r.id)) from public.inv_linea_producto r) as reglas;
select pg_temp.guardar('b_mgr', pg_temp.ver(pg_temp.u('mgr'), format('select public.inv_servicio_producto_revisar(%L, null)::text', pg_temp.id('rs'))));
select pg_temp.guardar('b_caj', pg_temp.ver(pg_temp.u('cajero'), format('select public.inv_servicio_producto_revisar(%L, null)::text', pg_temp.id('rs'))));
select pg_temp.ok('B1 manager y cajero no pueden (42501): lo deciden owner o contador, como la lista',
  pg_temp.r('b_mgr') like 'ERR 42501%' and pg_temp.r('b_caj') like 'ERR 42501%', pg_temp.r('b_mgr'));
select pg_temp.guardar('b1', pg_temp.ver(pg_temp.u('contador'), format('select public.inv_servicio_producto_revisar(%L, %L)::text', pg_temp.id('rs'), 'es cerveza')));
select pg_temp.guardar('b2', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_servicio_producto_revisar(%L, null)::text', pg_temp.id('rs'))));
select pg_temp.ok('B2 contador: revisada (rastro con rol y nota); un segundo toque dice «ya_estaba»',
  pg_temp.rj('b1') ->> 'resultado' = 'revisado' and pg_temp.rj('b2') ->> 'resultado' = 'ya_estaba'
  and (select count(*) = 1 and bool_and(v.rol = 'contador' and v.por = pg_temp.u('contador') and v.nota = 'es cerveza' and v.producto_id = pg_temp.id('pa'))
         from public.inv_servicio_producto_revisado v where v.regla_id = pg_temp.id('rs')),
  pg_temp.r('b1') || ' / ' || pg_temp.r('b2'));
select pg_temp.ok('B3 sale de «Servicios asociados a un producto»',
  not exists (select 1 from jsonb_array_elements(pg_temp.cola() -> 'servicios_producto') x where x ->> 'proveedor' = pg_temp.ced(2)), null);
select pg_temp.ok('B4 no pasa nada a cuenta: reglas, movimientos y reglas a cuenta iguales',
  (select movs from _b0) = (select count(*) from public.inv_movimientos) and (select cuentas from _b0) = (select count(*) from public.fe_linea_cuenta)
  and (select reglas from _b0) = (select md5(string_agg(row(r.*)::text, '|' order by r.id)) from public.inv_linea_producto r), null);
update public.inv_linea_producto r set vigente = false, reemplazado_por = pg_temp.u('owner'), reemplazado_en = now() where r.id = pg_temp.id('rs');
select pg_temp.guardar('b_vieja', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_servicio_producto_revisar(%L, null)::text', pg_temp.id('rs'))));
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-242a', pg_temp.ced(2), public._inv_llave('SRV', '7130000000000', 'Renglon de prueba 242', public._inv_unidad('Unid', null)), 'SRV', '7130000000000', null,
       public._inv_unidad('Unid', null), pg_temp.id('pb'), 1, owner_id, 'owner' from _c242;
select pg_temp.ok('B5 una regla que ya no está vigente: 22023; la regla NUEVA vuelve a la lista (se revisa de nuevo)',
  pg_temp.r('b_vieja') like 'ERR 22023%'
  and exists (select 1 from jsonb_array_elements(pg_temp.cola() -> 'servicios_producto') x where x ->> 'proveedor' = pg_temp.ced(2)), pg_temp.r('b_vieja'));

-- ══ C · FE sin receptor ════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('C0 antes de aceptar: ninguno de los sin receptor está en fe_comprobantes_pl',
  not exists (select 1 from public.fe_comprobantes_pl v where v.id in (select id from _id242 where k like 'c%')), null);
select pg_temp.guardar('c_lista_mgr', pg_temp.ver(pg_temp.u('mgr'), 'select public.fe_sin_receptor()::text'));
select pg_temp.guardar('c_lista', pg_temp.ver(pg_temp.u('contador'), 'select public.fe_sin_receptor()::text'));
select pg_temp.ok('C1 la lista: manager no (42501); contador ve el emisor con 4 sin receptor (2 aceptables; 1 otro motivo y 1 rechazado, afuera) y sin decisión',
  pg_temp.r('c_lista_mgr') like 'ERR 42501%'
  and exists (select 1 from jsonb_array_elements(pg_temp.rj('c_lista') -> 'emisores') x
               where x ->> 'cedula' = pg_temp.ced(9) and (x ->> 'comprobantes')::int = 4 and (x ->> 'aceptables')::int = 2
                 and (x ->> 'otros_motivos')::int = 2 and x -> 'decision' = 'null'::jsonb and (x ->> 'lineas')::int = 4)
  and exists (select 1 from jsonb_array_elements(pg_temp.rj('c_lista') -> 'cuentas') x where x ->> 'id' = 'prueba242_gasto')
  and not exists (select 1 from jsonb_array_elements(pg_temp.rj('c_lista') -> 'cuentas') x
                   where x ->> 'id' in (select id from public.pl_cuentas where tipo = 'costo_ventas')),
  left(pg_temp.r('c_lista'), 300));
select pg_temp.guardar('c_conta', pg_temp.ver(pg_temp.u('contador'), format('select public.fe_sin_receptor_aceptar(%L, %L, %L, null)::text', 'prueba-242a', pg_temp.ced(9), 'prueba242_gasto')));
select pg_temp.guardar('c_mgr', pg_temp.ver(pg_temp.u('mgr'), format('select public.fe_sin_receptor_aceptar(%L, %L, %L, null)::text', 'prueba-242a', pg_temp.ced(9), 'prueba242_gasto')));
select pg_temp.ok('C2 contador y manager no aceptan (42501): solo el owner',
  pg_temp.r('c_conta') like 'ERR 42501%' and pg_temp.r('c_mgr') like 'ERR 42501%', pg_temp.r('c_conta'));
select pg_temp.guardar('c_cv', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_aceptar(%L, %L, %L, null)::text', 'prueba-242a', pg_temp.ced(9),
                                          (select c.id from public.pl_cuentas c where c.tipo = 'costo_ventas' and c.activo order by c.orden limit 1))));
select pg_temp.guardar('c_sin', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_aceptar(%L, %L, %L, null)::text', 'prueba-242a', pg_temp.ced(1), 'prueba242_gasto')));
select pg_temp.ok('C3 cuenta de costo de ventas, o un emisor sin comprobantes sin receptor: 22023',
  pg_temp.r('c_cv') like 'ERR 22023%' and pg_temp.r('c_sin') like 'ERR 22023%', pg_temp.r('c_cv') || ' / ' || pg_temp.r('c_sin'));
create temp table _g0 on commit drop as
select pg_temp.ver(pg_temp.u('owner'), format('select public.fe_gastos_por_cuenta(%L, %L, %L)::text', 'prueba-242a',
                   (now() at time zone 'America/Costa_Rica')::date - 200, (now() at time zone 'America/Costa_Rica')::date))::jsonb as g;
select pg_temp.guardar('c1', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_aceptar(%L, %L, %L, %L)::text', 'prueba-242a', pg_temp.ced(9), 'prueba242_gasto', 'pólizas')));
select pg_temp.ok('C4 owner acepta: 2 comprobantes entran, 2 quedan afuera (otro motivo y rechazado); decisión de gasto nueva a la cuenta',
  pg_temp.rj('c1') ->> 'resultado' = 'aceptado' and (pg_temp.rj('c1') ->> 'comprobantes')::int = 2 and (pg_temp.rj('c1') ->> 'quedan_afuera')::int = 2
  and (select count(*) = 1 and bool_and(g.cuenta_pl = 'prueba242_gasto' and g.location_id = 'prueba-242a' and g.rol = 'owner')
         from public.fe_emisor_gasto g where g.vigente and g.cedula = pg_temp.ced(9))
  and (select count(*) = 1 and bool_and(d.por = pg_temp.u('owner') and d.rol = 'owner' and d.nota = 'pólizas' and d.gasto_id is not null)
         from public.fe_emisor_sin_receptor d where d.vigente and d.cedula = pg_temp.ced(9)),
  pg_temp.r('c1'));
select pg_temp.ok('C5 fe_comprobantes_pl: entran c1 y c2 con el local; NO c3 (otro motivo), c4 (receptor distinto), c5, c6 (rechazado) ni el otro emisor',
  (select array_agg(i.k order by i.k) from public.fe_comprobantes_pl v join _id242 i on i.id = v.id where i.k like 'c%') = array['c1', 'c2']
  and (select bool_and(v.location_id = 'prueba-242a') from public.fe_comprobantes_pl v where v.id in (pg_temp.id('c1'), pg_temp.id('c2'))),
  (select string_agg(i.k, ',' order by i.k) from public.fe_comprobantes_pl v join _id242 i on i.id = v.id where i.k like 'c%'));
create temp table _g1 on commit drop as
select pg_temp.ver(pg_temp.u('owner'), format('select public.fe_gastos_por_cuenta(%L, %L, %L)::text', 'prueba-242a',
                   (now() at time zone 'America/Costa_Rica')::date - 200, (now() at time zone 'America/Costa_Rica')::date))::jsonb as g;
select pg_temp.ok('C6 P&L del local: la cuenta suma ₡90 000 (USD 180 × 500), origen gasto_emisor, 2 líneas; el total sube eso mismo',
  exists (select 1 from jsonb_array_elements((select g from _g1) -> 'cuentas') x
           where x ->> 'cuenta' = 'prueba242_gasto' and x ->> 'origen' = 'gasto_emisor' and (x ->> 'monto_crc')::numeric = 90000 and (x ->> 'lineas')::int = 2)
  and ((select g from _g1) ->> 'total_crc')::numeric - ((select g from _g0) ->> 'total_crc')::numeric = 90000,
  (select g::text from _g1));
select pg_temp.ok('C7 las filas de fe_comprobantes NO cambian (estado, motivo, local null)',
  (select md5(string_agg(row(c.*)::text, '|' order by c.id)) from public.fe_comprobantes c
    where c.id in (select id from _id242 where k like 'c%' and k <> 'c9')) = (select h from _fe0), null);
select pg_temp.ok('C8 RLS: el manager no ve estos comprobantes en la vista ni las decisiones (como un comprobante sin local)',
  pg_temp.ver(pg_temp.u('mgr'), format('select count(*)::text from public.fe_comprobantes_pl where id in (%L, %L)', pg_temp.id('c1'), pg_temp.id('c2'))) = '0'
  and pg_temp.ver(pg_temp.u('mgr'), 'select count(*)::text from public.fe_emisor_sin_receptor') = '0'
  and pg_temp.ver(pg_temp.u('contador'), format('select count(*)::text from public.fe_comprobantes_pl where id in (%L, %L)', pg_temp.id('c1'), pg_temp.id('c2'))) = '2', null);
select pg_temp.fe('c9', 29, 9, pg_temp.d(1), 30, 'POL', 1, tipo => 'tiquete', moneda => 'USD', cabys => '7130000000000', estado => 'receptor_distinto',
                  motivo => 'emisor no conocido (cédula sin cargar en emisores conocidos) · sin cédula del receptor', receptor => null);
select pg_temp.ok('C9 la próxima que llega de ese emisor entra sola', exists (select 1 from public.fe_comprobantes_pl v where v.id = pg_temp.id('c9')), null);
select pg_temp.guardar('c1b', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_aceptar(%L, %L, %L, null)::text', 'prueba-242a', pg_temp.ced(9), 'prueba242_gasto')));
select pg_temp.ok('C10 aceptar de nuevo igual: «ya_estaba», sin otra fila', pg_temp.rj('c1b') ->> 'resultado' = 'ya_estaba'
  and (select count(*) from public.fe_emisor_sin_receptor where cedula = pg_temp.ced(9)) = 1, pg_temp.r('c1b'));
select pg_temp.ok('C11 Líneas y costos: las líneas de ese emisor no se ofrecen para asociar y figura como gasto por proveedor',
  not exists (select 1 from jsonb_array_elements(pg_temp.cola() -> 'grupos') x where x ->> 'proveedor' = pg_temp.ced(9))
  and not exists (select 1 from jsonb_array_elements(pg_temp.cola() -> 'historico') x where x ->> 'proveedor' = pg_temp.ced(9))
  and exists (select 1 from jsonb_array_elements(pg_temp.cola() -> 'gastos_emisor') x where x ->> 'proveedor' = pg_temp.ced(9)), null);
select pg_temp.guardar('c_q_conta', pg_temp.ver(pg_temp.u('contador'), format('select public.fe_sin_receptor_quitar(%L, %L)::text',
                       (select id from public.fe_emisor_sin_receptor where vigente and cedula = pg_temp.ced(9)), 'no va')));
select pg_temp.guardar('c_q_sin', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_quitar(%L, %L)::text',
                       (select id from public.fe_emisor_sin_receptor where vigente and cedula = pg_temp.ced(9)), ' ')));
select pg_temp.ok('C12 quitar: el contador no (42501); sin nota no (22023)',
  pg_temp.r('c_q_conta') like 'ERR 42501%' and pg_temp.r('c_q_sin') like 'ERR 22023%', pg_temp.r('c_q_conta') || ' / ' || pg_temp.r('c_q_sin'));
select pg_temp.guardar('c_q', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_quitar(%L, %L)::text',
                       (select id from public.fe_emisor_sin_receptor where vigente and cedula = pg_temp.ced(9)), 'era de otra empresa')));
select pg_temp.ok('C13 owner quita: salen del P&L, baja la decisión de gasto que creó, queda el rastro de la baja',
  pg_temp.rj('c_q') ->> 'resultado' = 'quitado' and (pg_temp.rj('c_q') ->> 'gasto_bajado')::boolean
  and not exists (select 1 from public.fe_comprobantes_pl v where v.id in (select id from _id242 where k like 'c%'))
  and not exists (select 1 from public.fe_emisor_gasto g where g.vigente and g.cedula = pg_temp.ced(9))
  and (select bool_and(not d.vigente and d.baja_por = pg_temp.u('owner') and d.nota_baja = 'era de otra empresa') from public.fe_emisor_sin_receptor d where d.cedula = pg_temp.ced(9)),
  pg_temp.r('c_q'));
-- una decisión de gasto que YA estaba (la tomó el contador antes) no la baja «Quitar»
insert into public.fe_emisor_gasto (location_id, cedula, cuenta_pl, nota, por, rol)
select 'prueba-242b', pg_temp.ced(9), 'prueba242_gasto', 'ya estaba', conta, 'contador' from _c242;
select pg_temp.guardar('c2', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_aceptar(%L, %L, %L, null)::text', 'prueba-242b', pg_temp.ced(9), 'prueba242_gasto')));
select pg_temp.guardar('c_q2', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_quitar(%L, %L)::text',
                       (select id from public.fe_emisor_sin_receptor where vigente and cedula = pg_temp.ced(9)), 'prueba')));
select pg_temp.ok('C14 con la decisión de gasto que ya estaba: se reusa (no crea otra) y «Quitar» no la baja',
  pg_temp.rj('c2') ->> 'resultado' = 'aceptado' and not (pg_temp.rj('c2') ->> 'gasto_nuevo')::boolean
  and pg_temp.rj('c_q2') ->> 'resultado' = 'quitado' and not (pg_temp.rj('c_q2') ->> 'gasto_bajado')::boolean
  and exists (select 1 from public.fe_emisor_gasto g where g.vigente and g.cedula = pg_temp.ced(9) and g.nota = 'ya estaba'),
  pg_temp.r('c2') || ' / ' || pg_temp.r('c_q2'));

-- ronda 2: una decisión de gasto con OTRA cuenta que no creó esta pantalla no se pisa: aceptar se niega
insert into public.pl_cuentas (id, nombre, tipo, activo, orden) values ('prueba242_gasto2', 'Gasto ficticio 242 bis', 'gasto_operativo', true, 999)
  on conflict (id) do nothing;
insert into public.fe_emisor_gasto (location_id, cedula, cuenta_pl, nota, por, rol)
select 'prueba-242a', pg_temp.ced(9), 'prueba242_gasto2', 'otra cuenta', conta, 'contador' from _c242
on conflict (location_id, cedula) where vigente do nothing;   -- con la mutación quitar_sin_gasto la de C4 sigue vigente
select pg_temp.guardar('c3', pg_temp.ver(pg_temp.u('owner'), format('select public.fe_sin_receptor_aceptar(%L, %L, %L, null)::text', 'prueba-242a', pg_temp.ced(9), 'prueba242_gasto')));
select pg_temp.ok('C15 con gasto por proveedor a OTRA cuenta (de otra decisión): aceptar se niega (22023) y esa decisión queda igual',
  pg_temp.r('c3') like 'ERR 22023%otra cuenta%'
  and exists (select 1 from public.fe_emisor_gasto g where g.vigente and g.location_id = 'prueba-242a' and g.cedula = pg_temp.ced(9)
                and g.cuenta_pl = 'prueba242_gasto2' and g.nota = 'otra cuenta')
  and not exists (select 1 from public.fe_emisor_sin_receptor d where d.vigente and d.cedula = pg_temp.ced(9)), pg_temp.r('c3'));

-- ══ I5: nada de esto escribe cash_movements ══════════════════════════════════════════════════════════════════════
select pg_temp.ok('I5 cash_movements igual que al empezar',
  (select count(*) from public.cash_movements) = (select n from _cash0)
  and (select md5(string_agg(id::text, ',' order by id)) from public.cash_movements) is not distinct from (select h from _cash0), null);

-- A13 (ronda 2): un factor puntual que queda VIGENTE al final (local b), para la vuelta atrás de los casos 92
select pg_temp.guardar('a13', pg_temp.ver(pg_temp.u('owner'), format('select public.inv_movimiento_factor_compra(%L, 400, null)::text', pg_temp.id('mb'))));
select pg_temp.ok('A13 local b: factor solo para esta compra (queda vigente)',
  pg_temp.rj('a13') ->> 'resultado' = 'corregido' and (pg_temp.mov('fb')).factor_usado = 400 and (pg_temp.mov('fb')).estado = 'vigente', pg_temp.r('a13'));

-- @@extra@@

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 400) end as detalle from _r242 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end as resumen,
       coalesce(json_agg(json_build_object('caso', caso, 'detalle', left(detalle, 300))) filter (where ok is not true), '[]') as fallas,
       nullif(current_setting('x.med242', true), '') as medicion
  from _r242;
rollback;
