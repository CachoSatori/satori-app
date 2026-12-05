-- 231_pruebas · proveedor único (mig 231, SPEC-flujo-compras-stock C-5).
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS 'prueba-231a' / 'prueba-231b', cédulas con patrón
-- obvio (3101000231NN), «Proveedor de prueba 231 …», usuarios, sha y montos inventados. Necesita una base CON la 215 y la
-- 217 y SIN la 231: staging o un Postgres 16 local armado con `HASTA=230 bash scripts/sql/local_armar_base.sh <base>`
-- (+ preludios con --local: R38). Se arma y se corre con scripts/sql/231_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · la migración (rota a propósito con --mutar) · la migración y la vuelta atrás
-- como texto (casos 90–95).
-- Escenario: S1 ya vinculado a la cédula 1 (vínculo de la 207) · S2 sin cédula con alias «Distribuidora ficticia dos»
-- (la FE de la cédula 2 trae ese nombre comercial) · S3 y S3b activos con el mismo nombre (la FE de la cédula 3 los
-- nombra: ambiguo) · S4 inactivo · S5 sin cédula · la cédula 4 no se parece a nadie (alta) · la cédula 6 tiene una FE
-- anterior al corte. Egresos pendientes y aprobados de S1, S2, S3 y uno sin proveedor; un crédito de S1.
begin;
-- @@preludio@@
set local check_function_bodies = off;
-- La migración y la vuelta atrás, UNA vez como texto (cada bloque a staging tiene que quedar < 100 KB).
create temp table _txt231 (k text primary key, t text) on commit drop;
insert into _txt231 values ('mig', @@231_texto@@), ('rollback', @@231_rollback_texto@@);
do $esquema231$
begin
  if to_regclass('public.suppliers_bitacora') is null or to_regclass('public.fe_emisor_gasto') is null then
    raise exception '231_pruebas: falta la 215 o la 217';
  end if;
  if to_regprocedure('public._proveedor_resolver_emisor(text,text)') is not null then
    raise exception '231_pruebas: la 231 ya está aplicada en esta base';
  end if;
end
$esquema231$;
create temp table _r231 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r231 to public;
grant usage on sequence _r231_n_seq to public;
create temp table _id231 (k text primary key, id uuid) on commit drop;
grant all on _id231 to public;
create temp table _c231 on commit drop as
select '00000000-0000-4000-8231-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8231-0000000000c1'::uuid as cont,
       '00000000-0000-4000-8231-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8231-0000000000d1'::uuid as caj;
grant select on _c231 to public;
insert into public.locations (id, name, is_active) values ('prueba-231a', 'Local de prueba 231a', false),
  ('prueba-231b', 'Local de prueba 231b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 231"}'::jsonb from _c231 c, unnest(array[c.owner_id, c.cont, c.mgr, c.caj]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c231 c where p.id = c.owner_id;
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c231 c where p.id = c.cont;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c231 c where p.id = c.mgr;
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c231 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-231a' from _c231 union all select caj, 'prueba-231a' from _c231;
update public.fe_ajustes set corte_historico = now() - interval '60 days';

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id231 where _id231.k = $1 $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000231' || lpad(n::text, 2, '0') $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '051226' || '310100023100' || lpad(n::text, 20, '0') || '1' || '00000231' $$;
create function pg_temp.fe(n integer, cedula text, nombre text, comercial text, dias integer, loc text default 'prueba-231a',
                           estado text default 'ok') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_tipo_id,
                                      emisor_nombre, emisor_nombre_comercial, moneda, tipo_cambio, total_venta_neta, total_impuesto,
                                      total_comprobante, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (case when estado = 'receptor_distinto' then null else loc end, pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'),
          now() - dias * interval '1 day', cedula, '02', nombre, comercial, 'CRC', 1, 1000, 0, 1000,
          'prueba-231/' || n || '.xml', md5('231-' || n) || md5('231b-' || n), estado,
          case when estado <> 'ok' then 'prueba 231' end, 'prueba-231', now() - dias * interval '1 day')
  returning id into i;
  return i;
end $$;
create function pg_temp.sup(k text, nombre text, activo boolean default true, alias text[] default null) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.suppliers (name, is_active, aliases) values (nombre, activo, alias) returning id into i;
  insert into _id231 values (k, i) on conflict on constraint _id231_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.mov(k text, sup text, monto numeric, estado text, loc text default 'prueba-231a') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, supplier_name)
  select c.owner_id, 'egreso_mercaderia', monto, 'Prueba 231 ' || k, estado, loc, pg_temp.id(sup), coalesce(sup, '')
    from _c231 c returning id into i;
  insert into _id231 values (k, i);
  return i;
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
create function pg_temp.anon(q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  return r;
end $$;
create function pg_temp.como(quien text, q text) returns text language sql as $$
  select pg_temp.ver((select case quien when 'owner' then owner_id when 'contador' then cont when 'manager' then mgr else caj end from _c231), q)
$$;
create temp table _act231 (k text primary key, r text) on commit drop;
grant all on _act231 to public;
-- Primero la acción (y se guarda su resultado), después el chequeo: en un mismo SELECT el orden de evaluación no está garantizado.
create function pg_temp.hacer(k text, quien text, q text) returns text language plpgsql as $$
declare v text;
begin
  v := pg_temp.como(quien, q);
  insert into _act231 values (k, v) on conflict on constraint _act231_pkey do update set r = excluded.r;
  return v;
end $$;
create function pg_temp.j(t text) returns jsonb language plpgsql immutable as $$
begin return t::jsonb; exception when others then return null; end $$;
create function pg_temp.r(k text) returns text language sql as $$ select r from _act231 where _act231.k = $1 $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r231 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
-- Lo que lee Caja → Pendientes y Proveedores (CashPendientes, proveedoresStatus): egresos, su proveedor y sus créditos.
create function pg_temp.caja() returns text language sql as $$
  select md5(coalesce((select string_agg(row(m.id, m.amount_crc, m.amount_usd, m.status, m.movement_type, m.supplier_id, m.supplier_name,
                                             m.location_id, m.created_at, s.name, s.email, s.whatsapp, s.notificar_pago, s.ciclo_pago,
                                             s.metodo_pago, s.moneda, s.cuenta_iban, s.aliases, s.is_active, s.category, s.contact)::text,
                                         '|' order by m.id)
                         from public.cash_movements m left join public.suppliers s on s.id = m.supplier_id), '')
         || coalesce((select string_agg(to_jsonb(c)::text, '|' order by c.id) from public.supplier_credits c), '')
         || coalesce((select string_agg(to_jsonb(a)::text, '|' order by a.id) from public.credit_applications a), ''))
$$;
-- Los proveedores que ya existían, sin las columnas nuevas (updated_at incluido).
create function pg_temp.sups_viejos() returns text language sql as $$
  select md5(coalesce(string_agg((to_jsonb(s) - 'cedula' - 'cedula_tipo' - 'razon_social' - 'cedula_origen')::text, '|' order by s.id), ''))
    from public.suppliers s where s.id in (select id from _id231 where k like 'S%')
$$;
-- Invariante: vínculo activo (C → P) ⇔ P activo y P.cedula = C. Devuelve cuántas filas la rompen.
create function pg_temp.desfase() returns integer language sql as $$
  select (select count(*) from public.fe_emisor_proveedor ep join public.suppliers s on s.id = ep.supplier_id
           where ep.activo and (not s.is_active or s.cedula is distinct from ep.cedula))::int
       + (select count(*) from public.suppliers s where s.is_active and s.cedula is not null
           and not exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = s.cedula and ep.supplier_id = s.id and ep.activo))::int
$$;
create function pg_temp.sin_destino(quien text default 'owner', loc text default null) returns text language sql as $$
  select pg_temp.como(quien, format('select public.fe_emisores_sin_destino(%L)::text', loc))
$$;
create function pg_temp.en_lista(n integer) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(pg_temp.j(pg_temp.sin_destino())) e where e ->> 'cedula' = pg_temp.ced(n))
$$;

-- ── escenario (ANTES de la 231) ─────────────────────────────────────────────────────────────────────────────────────
select pg_temp.sup('S1', 'Proveedor de prueba 231 Uno');
select pg_temp.sup('S2', 'Proveedor de prueba 231 Dos', true, array['Distribuidora ficticia dos']);
select pg_temp.sup('S3', 'Proveedor de prueba 231 Tres');
select pg_temp.sup('S3b', 'proveedor de prueba 231 tres.');
select pg_temp.sup('S4', 'Proveedor de prueba 231 Cuatro inactivo', false);
select pg_temp.sup('S5', 'Proveedor de prueba 231 Cinco');
select pg_temp.sup('S8', 'Proveedor de prueba 231 Ocho', true, array['Distribuidora ficticia ocho']);
insert into public.fe_emisor_proveedor (cedula, supplier_id) values (pg_temp.ced(1), pg_temp.id('S1'));
-- updated_at viejo (si el relleno lo pisara, el caso 2 lo ve: now() es la hora de la transacción)
alter table public.suppliers disable trigger trg_suppliers_updated_at;
update public.suppliers set updated_at = now() - interval '10 days' where id in (select id from _id231 where k like 'S%');
alter table public.suppliers enable trigger trg_suppliers_updated_at;
select pg_temp.fe(1, pg_temp.ced(1), 'Razón social ficticia 231 Uno S.A.', 'Uno ficticio', 5);
select pg_temp.fe(2, pg_temp.ced(2), 'Razón social ficticia 231 Dos S.A.', 'Distribuidora Ficticia Dos', 4);
select pg_temp.fe(3, pg_temp.ced(3), 'Proveedor de prueba 231 Tres', null, 4);
select pg_temp.fe(4, pg_temp.ced(4), 'Razón social ficticia 231 Cuatro', 'Emisor ficticio 231 Cuatro', 3);
select pg_temp.fe(5, pg_temp.ced(4), 'Razón social ficticia 231 Cuatro', 'Emisor ficticio 231 Cuatro', 2, 'prueba-231b');
select pg_temp.fe(6, pg_temp.ced(6), 'Razón social ficticia 231 Seis', null, 90);
select pg_temp.fe(7, pg_temp.ced(7), 'Razón social ficticia 231 Siete', null, 3, 'prueba-231b');
select pg_temp.fe(8, pg_temp.ced(8), 'Razón social ficticia 231 Ocho S.A.', 'Distribuidora Ficticia Ocho', 3);
-- desempate (ronda 2): misma fecha_emision → manda la clave mayor. ced 1: la de clave mayor (60) entra DESPUÉS;
-- ced 50: la de clave mayor (62) entra ANTES; ced 51: la de clave mayor (64) entra DESPUÉS.
select pg_temp.fe(60, pg_temp.ced(1), 'Razón social ficticia 231 Uno bis', 'Uno ficticio', 5);
select pg_temp.fe(62, pg_temp.ced(50), 'Razón social ficticia 231 Cincuenta Z', 'Emisor ficticio 231 Cincuenta Z', 2);
select pg_temp.fe(61, pg_temp.ced(50), 'Razón social ficticia 231 Cincuenta A', 'Emisor ficticio 231 Cincuenta A', 2);
select pg_temp.fe(63, pg_temp.ced(51), 'Razón social ficticia 231 Cincuentaiuno A', 'Emisor ficticio 231 Cincuentaiuno A', 2);
select pg_temp.fe(64, pg_temp.ced(51), 'Razón social ficticia 231 Cincuentaiuno Z', 'Emisor ficticio 231 Cincuentaiuno Z', 2);
select pg_temp.mov('M1', 'S1', 12000, 'pendiente');
select pg_temp.mov('M2', 'S1', 3000, 'aprobado');
select pg_temp.mov('M3', 'S2', 4500, 'pendiente');
select pg_temp.mov('M4', 'S3', 800, 'pendiente', 'prueba-231b');
select pg_temp.mov('M5', null, 650, 'pendiente');
insert into public.supplier_credits (supplier_id, origin, amount_crc, motivo, created_by)
select pg_temp.id('S1'), 'sobrepago', 500, 'Crédito de prueba 231', c.owner_id from _c231 c;
create temp table _antes231 on commit drop as select pg_temp.caja() as caja, pg_temp.sups_viejos() as sups;

-- ── guardas (cada una en su subtransacción: lo que hace se deshace) ──────────────────────────────────────────────────
do $g91$
begin
  begin
    execute replace(pg_get_functiondef('public._suppliers_guarda_pago()'::regprocedure), 'v_camb  text[] := ''{}'';', 'v_camb  text[] := ''{}''; -- otra');
    execute (select t from _txt231 where k = 'mig');
    raise exception 'CORRIÓ IGUAL';
  exception when others then
    perform pg_temp.ok('91 la guarda md5 frena si _suppliers_guarda_pago viva es otra versión',
                       sqlerrm like '231: public._suppliers_guarda_pago no es la de la 215%', sqlerrm);
  end;
end
$g91$;
do $g92$
begin
  begin
    insert into public.fe_emisor_proveedor (cedula, supplier_id) values (pg_temp.ced(9), pg_temp.id('S1'));
    execute (select t from _txt231 where k = 'mig');
    raise exception 'CORRIÓ IGUAL';
  exception when others then
    perform pg_temp.ok('92 la guarda frena si un proveedor tiene dos cédulas vinculadas', sqlerrm like '231: hay un proveedor con dos cédulas%', sqlerrm);
  end;
end
$g92$;
do $g93$
begin
  begin
    create trigger trg_x231 after insert on public.fe_comprobantes for each row execute function public.fe_receptores_sello();
    execute (select t from _txt231 where k = 'mig');
    raise exception 'CORRIÓ IGUAL';
  exception when others then
    perform pg_temp.ok('93 la guarda frena si fe_comprobantes ya tiene un trigger', sqlerrm like '231: los triggers%', sqlerrm);
  end;
end
$g93$;

do $apl231$ begin execute (select t from _txt231 where k = 'mig'); end $apl231$;

select pg_temp.ok('1a relleno: S1 queda con la cédula de su vínculo, origen «vinculo» y la razón social de la FE más nueva (empate de fecha: clave mayor)',
  (select cedula = pg_temp.ced(1) and cedula_origen = 'vinculo' and cedula_tipo = '02' and razon_social = 'Razón social ficticia 231 Uno bis'
     from public.suppliers where id = pg_temp.id('S1')));
select pg_temp.ok('1b relleno: los que no tenían vínculo quedan sin cédula',
  (select count(*) = 0 from public.suppliers where id in (pg_temp.id('S2'), pg_temp.id('S3'), pg_temp.id('S5')) and cedula is not null));
select pg_temp.ok('2 relleno: las columnas viejas de los proveedores (updated_at incluido) quedan iguales',
  (select sups from _antes231) = pg_temp.sups_viejos());
select pg_temp.ok('3 contrato de Caja: egresos, proveedor y créditos idénticos después de la migración', (select caja from _antes231) = pg_temp.caja());
select pg_temp.ok('3b invariante vínculo ⇔ cédula del proveedor después del relleno', pg_temp.desfase() = 0, pg_temp.desfase()::text);
select pg_temp.ok('3c el interruptor del alta automática arranca APAGADO', (select not proveedor_alta_auto from public.fe_ajustes where id));

-- ── 4–5 · dos activos con la misma cédula ────────────────────────────────────────────────────────────────────────
select pg_temp.ok('4 dos ACTIVOS con la misma cédula → rechazo (23505)',
  pg_temp.como('owner', format('update public.suppliers set cedula = %L where id = %L returning 1', pg_temp.ced(1), pg_temp.id('S2'))) like 'ERR 23505%');
select pg_temp.ok('4b la cédula se normaliza: con guiones y espacios también choca',
  pg_temp.como('owner', format('update public.suppliers set cedula = %L where id = %L returning 1', '3-101-000231 01', pg_temp.id('S2'))) like 'ERR 23505%');
select pg_temp.ok('5a un INACTIVO puede tener la misma cédula (historia)',
  pg_temp.como('owner', format('update public.suppliers set cedula = %L where id = %L returning 1', pg_temp.ced(1), pg_temp.id('S4'))) = '1');
select pg_temp.ok('5b reactivarlo con la cédula de un activo → rechazo',
  pg_temp.como('owner', format('update public.suppliers set is_active = true where id = %L returning 1', pg_temp.id('S4'))) like 'ERR 23505%');
select pg_temp.ok('5c el inactivo no se llevó el vínculo', (select supplier_id = pg_temp.id('S1') and activo from public.fe_emisor_proveedor where cedula = pg_temp.ced(1)));

-- ── 6–7 · quién cambia la cédula ─────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('6a cajero no cambia la cédula (SOLO_DUENO)',
  pg_temp.como('cajero', format('update public.suppliers set cedula = %L where id = %L returning 1', pg_temp.ced(20), pg_temp.id('S5'))) like 'ERR 42501%SOLO_DUENO%');
select pg_temp.ok('6b cajero no da de alta con cédula',
  pg_temp.como('cajero', format('insert into public.suppliers (name, cedula) values (%L, %L) returning 1', 'Proveedor de prueba 231 Caja', pg_temp.ced(21))) like 'ERR 42501%SOLO_DUENO%');
select pg_temp.ok('6c cajero sigue dando de alta SIN cédula (Caja como hoy)',
  pg_temp.como('cajero', format('insert into public.suppliers (name) values (%L) returning 1', 'Proveedor de prueba 231 Caja')) = '1');
select pg_temp.ok('6d cajero sigue editando el nombre y la categoría',
  pg_temp.como('cajero', format('update public.suppliers set category = %L where id = %L returning 1', 'Prueba', pg_temp.id('S5'))) = '1');
select pg_temp.ok('7 manager no cambia la cédula',
  pg_temp.como('manager', format('update public.suppliers set cedula = %L where id = %L returning 1', pg_temp.ced(20), pg_temp.id('S5'))) like 'ERR 42501%');
select pg_temp.ok('7b manager no cambia la razón social',
  pg_temp.como('manager', format('update public.suppliers set razon_social = %L where id = %L returning 1', 'Otra', pg_temp.id('S1'))) like 'ERR 42501%');

-- ── 8 · el vínculo se deriva del proveedor ───────────────────────────────────────────────────────────────────────
select pg_temp.como('owner', format('update public.suppliers set cedula = %L where id = %L returning 1', pg_temp.ced(20), pg_temp.id('S5')));
select pg_temp.ok('8a poner la cédula al proveedor crea su vínculo activo',
  (select supplier_id = pg_temp.id('S5') and activo from public.fe_emisor_proveedor where cedula = pg_temp.ced(20)));
select pg_temp.ok('8b el cambio de cédula queda en la bitácora de proveedores',
  exists (select 1 from public.suppliers_bitacora b where b.supplier_id = pg_temp.id('S5') and b.columna = 'cedula' and b.despues = pg_temp.ced(20) and b.rol = 'owner'));
select pg_temp.como('owner', format('update public.suppliers set cedula = null where id = %L returning 1', pg_temp.id('S5')));
select pg_temp.ok('8c sacarle la cédula apaga el vínculo', (select not activo from public.fe_emisor_proveedor where cedula = pg_temp.ced(20)));
select pg_temp.como('owner', format('update public.suppliers set cedula = %L where id = %L returning 1', pg_temp.ced(20), pg_temp.id('S5')));
select pg_temp.como('owner', format('update public.suppliers set is_active = false where id = %L returning 1', pg_temp.id('S5')));
select pg_temp.ok('8d desactivar el proveedor apaga el vínculo', (select not activo from public.fe_emisor_proveedor where cedula = pg_temp.ced(20)));
select pg_temp.como('owner', format('update public.suppliers set is_active = true where id = %L returning 1', pg_temp.id('S5')));
select pg_temp.ok('8e reactivarlo lo vuelve a vincular', (select activo and supplier_id = pg_temp.id('S5') from public.fe_emisor_proveedor where cedula = pg_temp.ced(20)));
select pg_temp.como('owner', format('update public.suppliers set cedula = null where id = %L returning 1', pg_temp.id('S5')));
select pg_temp.ok('8f invariante después de 8a–8e', pg_temp.desfase() = 0, pg_temp.desfase()::text);

-- ── 9–10 · la pantalla de hoy (escribe directo en fe_emisor_proveedor) ────────────────────────────────────────────
select pg_temp.hacer('9a', 'owner', format('insert into public.fe_emisor_proveedor (cedula, supplier_id) values (%L, %L) returning 1', pg_temp.ced(2), pg_temp.id('S2')));
select pg_temp.ok('9a el owner vincula como hoy (insert) y el proveedor recibe la cédula',
  pg_temp.r('9a') = '1'
  and (select cedula = pg_temp.ced(2) and cedula_origen = 'vinculo' from public.suppliers where id = pg_temp.id('S2')));
select pg_temp.hacer('9b', 'owner', format('update public.fe_emisor_proveedor set supplier_id = %L where cedula = %L returning 1', pg_temp.id('S5'), pg_temp.ced(2)));
select pg_temp.ok('9b cambiar el proveedor del vínculo pasa la cédula: el anterior la pierde',
  pg_temp.r('9b') = '1'
  and (select cedula is null from public.suppliers where id = pg_temp.id('S2'))
  and (select cedula = pg_temp.ced(2) from public.suppliers where id = pg_temp.id('S5')));
select pg_temp.hacer('9c', 'owner', format('update public.fe_emisor_proveedor set activo = false where cedula = %L returning 1', pg_temp.ced(2)));
select pg_temp.ok('9c desvincular (activo = false) le saca la cédula',
  pg_temp.r('9c') = '1'
  and (select cedula is null from public.suppliers where id = pg_temp.id('S5')));
select pg_temp.ok('10a vincular a un proveedor que ya tiene OTRA cédula → rechazo',
  pg_temp.como('owner', format('update public.fe_emisor_proveedor set supplier_id = %L, activo = true where cedula = %L returning 1', pg_temp.id('S1'), pg_temp.ced(2)))
  like 'ERR 22023%PROVEEDOR_CON_OTRA_CEDULA%');
select pg_temp.ok('10b vincular a un proveedor inactivo → rechazo',
  pg_temp.como('owner', format('update public.fe_emisor_proveedor set supplier_id = %L, activo = true where cedula = %L returning 1', pg_temp.id('S4'), pg_temp.ced(2)))
  like 'ERR 22023%PROVEEDOR_INACTIVO%');
select pg_temp.ok('10c el contador sigue sin escribir vínculos (RLS de la 207)',
  coalesce(pg_temp.como('contador', format('update public.fe_emisor_proveedor set activo = true where cedula = %L returning 1', pg_temp.ced(2))), 'nada') <> '1');
select pg_temp.ok('10d el manager que vincula a un proveedor inactivo recibe 42501 (no el 22023 que cuenta que está inactivo)',
  pg_temp.como('manager', format('insert into public.fe_emisor_proveedor (cedula, supplier_id) values (%L, %L) returning 1', pg_temp.ced(41), pg_temp.id('S4')))
  like 'ERR 42501%');
select pg_temp.ok('10e el manager que vincula a un proveedor con otra cédula recibe 42501 (no 22023)',
  pg_temp.como('manager', format('insert into public.fe_emisor_proveedor (cedula, supplier_id) values (%L, %L) returning 1', pg_temp.ced(41), pg_temp.id('S1')))
  like 'ERR 42501%');
select pg_temp.ok('11 invariante después de 9–10', pg_temp.desfase() = 0, pg_temp.desfase()::text);

-- ── 12–13 · lista de emisores sin proveedor ni destino ───────────────────────────────────────────────────────────
select pg_temp.ok('12a la lista trae 2, 3, 4, 7 y 8; no la 1 (vinculada) ni la 6 (antes del corte)',
  pg_temp.en_lista(2) and pg_temp.en_lista(3) and pg_temp.en_lista(4) and pg_temp.en_lista(7) and pg_temp.en_lista(8) and not pg_temp.en_lista(1) and not pg_temp.en_lista(6),
  pg_temp.sin_destino());
select pg_temp.ok('12b sugerencias: 8 → mismo nombre (S8, por alias) · 2 → a mano (se desvinculó en 9c) · 3 → ambiguo · 4 → alta',
  (select bool_and(case e ->> 'cedula'
                     when pg_temp.ced(8) then e ->> 'sugerencia' = 'mismo_nombre' and e ->> 'sugerido_supplier_id' = pg_temp.id('S8')::text
                     when pg_temp.ced(2) then e ->> 'sugerencia' = 'a_mano' and e ->> 'sugerido_supplier_id' is null
                     when pg_temp.ced(3) then e ->> 'sugerencia' = 'ambiguo'
                     when pg_temp.ced(4) then e ->> 'sugerencia' = 'alta' and (e ->> 'n_fe')::int = 2
                     else true end)
     from jsonb_array_elements(pg_temp.j(pg_temp.sin_destino())) e), pg_temp.sin_destino());
select pg_temp.ok('12c por local: prueba-231b trae 4 y 7, no 2',
  (select count(*) filter (where e ->> 'cedula' in (pg_temp.ced(4), pg_temp.ced(7))) = 2 and count(*) filter (where e ->> 'cedula' = pg_temp.ced(2)) = 0
     from jsonb_array_elements(pg_temp.j(pg_temp.sin_destino('owner', 'prueba-231b'))) e));
select pg_temp.ok('12d desempate: misma fecha → nombre de la FE de clave mayor (entre antes o después)',
  (select bool_and(case e ->> 'cedula' when pg_temp.ced(50) then e ->> 'nombre' = 'Emisor ficticio 231 Cincuenta Z'
                                         when pg_temp.ced(51) then e ->> 'nombre' = 'Emisor ficticio 231 Cincuentaiuno Z' else true end)
          and count(*) filter (where e ->> 'cedula' in (pg_temp.ced(50), pg_temp.ced(51))) = 2
     from jsonb_array_elements(pg_temp.j(pg_temp.sin_destino())) e), pg_temp.sin_destino());
select pg_temp.ok('13a cajero no lee la lista', pg_temp.sin_destino('cajero') like 'ERR 42501%');
select pg_temp.ok('13b manager no lee la lista (todo)', pg_temp.sin_destino('manager') like 'ERR 42501%');
select pg_temp.ok('13c manager no lee la lista (su local)', pg_temp.sin_destino('manager', 'prueba-231a') like 'ERR 42501%');
select pg_temp.ok('13d contador lee la lista (todo y por local)',
  pg_temp.sin_destino('contador') like '[%' and pg_temp.sin_destino('contador', 'prueba-231b') like '[%');
select pg_temp.ok('13e anon no ejecuta nada de la 231',
  pg_temp.anon('select public.fe_emisores_sin_destino(null)::text') like 'ERR 42501%'
  and pg_temp.anon(format('select public.proveedor_alta_desde_fe(%L)::text', pg_temp.ced(4))) like 'ERR 42501%');
select pg_temp.ok('13f nadie llama la interna _proveedor_resolver_emisor',
  pg_temp.como('owner', format('select public._proveedor_resolver_emisor(%L, %L)::text', pg_temp.ced(4), 'alta')) like 'ERR 42501%');

-- ── 14 · destino «no es proveedor» ───────────────────────────────────────────────────────────────────────────────
select pg_temp.hacer('14a', 'contador', format('select public.fe_emisor_no_es_proveedor(%L, %L)::text', pg_temp.ced(7), 'Es un alquiler ficticio'));
select pg_temp.ok('14a el contador marca «no es proveedor» y sale de la lista',
  pg_temp.r('14a') like '%marcado%'
  and not pg_temp.en_lista(7));
select pg_temp.ok('14i la tabla de marcas (con la nota) la leen owner y contador; manager y cajero no ven filas',
  pg_temp.como('owner', 'select count(*)::text from public.fe_emisor_destino') = '1'
  and pg_temp.como('contador', 'select count(*)::text from public.fe_emisor_destino') = '1'
  and pg_temp.como('manager', 'select count(*)::text from public.fe_emisor_destino') = '0'
  and pg_temp.como('cajero', 'select count(*)::text from public.fe_emisor_destino') = '0');
select pg_temp.ok('14j marcados: owner los lee (con nombre y nota); manager 42501',
  (select e ->> 'nombre' = 'Razón social ficticia 231 Siete' and e ->> 'nota' = 'Es un alquiler ficticio'
     from jsonb_array_elements(pg_temp.j(pg_temp.como('owner', 'select public.fe_emisores_no_proveedor()::text'))) e
    where e ->> 'cedula' = pg_temp.ced(7))
  and pg_temp.como('manager', 'select public.fe_emisores_no_proveedor()::text') like 'ERR 42501%');
select pg_temp.ok('14b sin nota → 22023',
  pg_temp.como('owner', format('select public.fe_emisor_no_es_proveedor(%L, %L)::text', pg_temp.ced(4), 'x')) like 'ERR 22023%');
select pg_temp.ok('14c el manager no marca', pg_temp.como('manager', format('select public.fe_emisor_no_es_proveedor(%L, %L)::text', pg_temp.ced(4), 'nota de prueba')) like 'ERR 42501%');
select pg_temp.ok('14d un emisor con proveedor no se marca',
  pg_temp.como('owner', format('select public.fe_emisor_no_es_proveedor(%L, %L)::text', pg_temp.ced(1), 'nota de prueba')) like 'ERR 22023%YA_VINCULADO%');
select pg_temp.ok('14e la decisión no se escribe directo (sin grant)',
  pg_temp.como('owner', format('insert into public.fe_emisor_destino (cedula, destino, nota, por, rol) values (%L, %L, %L, %L, %L) returning 1',
                               pg_temp.ced(4), 'no_proveedor', 'directo', (select owner_id from _c231), 'owner')) like 'ERR 42501%');
do $g14g$
begin
  begin
    delete from public.fe_emisor_destino where cedula = pg_temp.ced(7);
    perform pg_temp.ok('14f borrar una decisión frena', false, 'borró');
  exception when others then
    perform pg_temp.ok('14f borrar una decisión frena', sqlerrm like 'fe_emisor_destino: las decisiones no se borran%', sqlerrm);
  end;
  begin
    update public.fe_emisor_destino set nota = 'otra' where cedula = pg_temp.ced(7);
    perform pg_temp.ok('14g editar una decisión frena', false, 'editó');
  exception when others then
    perform pg_temp.ok('14g editar una decisión frena', sqlerrm like 'fe_emisor_destino: solo se da de baja%', sqlerrm);
  end;
end
$g14g$;
select pg_temp.hacer('14h', 'owner', format('select public.fe_emisor_destino_quitar(%L, %L)::text', pg_temp.ced(7), 'Me equivoqué'));
select pg_temp.ok('14h quitar la marca (con nota) la vuelve a la lista y deja la fila con quién',
  pg_temp.r('14h') like '%quitado%'
  and pg_temp.en_lista(7)
  and exists (select 1 from public.fe_emisor_destino d where d.cedula = pg_temp.ced(7) and not d.vigente and d.reemplazada_por = (select owner_id from _c231)));
select pg_temp.como('contador', format('select public.fe_emisor_no_es_proveedor(%L, %L)::text', pg_temp.ced(7), 'Es un alquiler ficticio'));

-- ── 15 · alta desde la factura ──────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('15a el contador no da de alta', pg_temp.como('contador', format('select public.proveedor_alta_desde_fe(%L)::text', pg_temp.ced(4))) like 'ERR 42501%');
select pg_temp.hacer('15b', 'owner', format('select public.proveedor_alta_desde_fe(%L)::text', pg_temp.ced(4)));
select pg_temp.ok('15b el dueño da de alta con los datos de la última FE: nombre comercial, razón social, tipo, origen fe_alta y vínculo',
  pg_temp.r('15b') like '%"alta"%'
  and (select count(*) = 1 and bool_and(s.name = 'Emisor ficticio 231 Cuatro' and s.razon_social = 'Razón social ficticia 231 Cuatro'
                                        and s.cedula_tipo = '02' and s.cedula_origen = 'fe_alta' and s.is_active)
         from public.suppliers s where s.cedula = pg_temp.ced(4))
  and exists (select 1 from public.fe_emisor_proveedor ep join public.suppliers s on s.id = ep.supplier_id
               where ep.cedula = pg_temp.ced(4) and ep.activo and s.cedula = pg_temp.ced(4))
  and not pg_temp.en_lista(4));
select pg_temp.hacer('15c', 'owner', format('select public.proveedor_alta_desde_fe(%L)::text', pg_temp.ced(4)));
select pg_temp.ok('15c dos veces → YA_VINCULADO (no crea otro)',
  pg_temp.r('15c') like 'ERR 22023%YA_VINCULADO%'
  and (select count(*) = 1 from public.suppliers where cedula = pg_temp.ced(4)));
select pg_temp.ok('15d un emisor marcado «no es proveedor» no se da de alta',
  pg_temp.como('owner', format('select public.proveedor_alta_desde_fe(%L)::text', pg_temp.ced(7))) like 'ERR 22023%YA_CON_DESTINO%');
select pg_temp.ok('15e el alta queda en la bitácora de proveedores como alta del dueño',
  exists (select 1 from public.suppliers_bitacora b join public.suppliers s on s.id = b.supplier_id
           where s.cedula = pg_temp.ced(4) and b.accion = 'alta' and b.columna = 'cedula' and b.rol = 'owner'));

select pg_temp.hacer('15f', 'owner', format('select public.proveedor_alta_desde_fe(%L)::text', pg_temp.ced(50)));
select pg_temp.ok('15f desempate en el alta: misma fecha → nombre y razón social de la FE de clave mayor',
  (select name = 'Emisor ficticio 231 Cincuenta Z' and razon_social = 'Razón social ficticia 231 Cincuenta Z' from public.suppliers where cedula = pg_temp.ced(50)),
  pg_temp.r('15f'));

-- ── 16 · resolver de una vez (el dueño) ─────────────────────────────────────────────────────────────────────────
-- La base puede traer emisores AJENOS a la batería (staging tiene datos reales): el resolver los cuenta igual. Se cuentan
-- aparte, por grupo, desde la misma lista, y se restan: lo de la batería (cédulas pg_temp.ced) tiene que dar 1 por grupo.
create function pg_temp.grupos_sd(propios boolean) returns jsonb language sql as $$
  select coalesce(jsonb_object_agg(g, n), '{}'::jsonb) from (
    select case e ->> 'sugerencia' when 'alta' then 'alta' when 'mismo_nombre' then 'vinculado_por_nombre'
                                   when 'a_mano' then 'decidido_a_mano' else 'ambiguo' end g, count(*) n
      from jsonb_array_elements(pg_temp.j(pg_temp.sin_destino())) e
     where (e ->> 'cedula' like '3101000231%') = propios group by 1) x
$$;
create function pg_temp.uno_por_grupo(v jsonb) returns boolean language sql as $$
  select not (v ->> 'aplicado')::boolean
     and bool_and(coalesce((v -> 'resultado' ->> g)::int, 0) - coalesce((pg_temp.grupos_sd(false) ->> g)::int, 0) = 1
                  and (pg_temp.grupos_sd(true) ->> g)::int = 1)
    from unnest(array['vinculado_por_nombre', 'ambiguo', 'decidido_a_mano', 'alta']) g
$$;
select pg_temp.hacer('16a', 'owner', 'select public.fe_emisores_resolver(false)::text');
select pg_temp.ok('16a vista previa: cuenta sin escribir; de la batería, 1 por grupo (por nombre, ambiguo, a mano, alta), sin contar emisores ajenos',
  pg_temp.uno_por_grupo(pg_temp.j(pg_temp.r('16a')))
  and (select cedula is null from public.suppliers where id = pg_temp.id('S8')), pg_temp.r('16a') || ' ajenos ' || pg_temp.grupos_sd(false)::text);
-- Variante: un emisor AJENO sin destino (cae en «alta») no cambia el 16a. Se deshace al salir (subtransacción).
do $g16a2$
declare v jsonb; aj jsonb; listo boolean := false; bien boolean := false; det text;
begin
  begin
    perform pg_temp.fe(70, '310199923170', 'Emisor ajeno ficticio 231 Setenta', null, 1);
    v := pg_temp.j(pg_temp.como('owner', 'select public.fe_emisores_resolver(false)::text'));
    aj := pg_temp.grupos_sd(false);
    bien := pg_temp.uno_por_grupo(v)
            and (aj ->> 'alta')::int >= 1 and (v -> 'resultado' ->> 'alta')::int >= 2
            and exists (select 1 from jsonb_array_elements(pg_temp.j(pg_temp.sin_destino())) e
                         where e ->> 'cedula' = '310199923170' and e ->> 'sugerencia' = 'alta');
    det := v::text || ' ajenos ' || aj::text;
    listo := true;
    raise exception 'deshacer 16a2';
  exception when others then
    if not listo then det := sqlerrm; bien := false; end if;
  end;
  perform pg_temp.ok('16a2 con un emisor ajeno sin destino (alta) el 16a sigue dando 1 por grupo de la batería', bien, det);
end
$g16a2$;
select pg_temp.ok('16a3 el emisor ajeno de la variante no quedó', not exists (select 1 from public.fe_comprobantes where emisor_cedula = '310199923170'));
select pg_temp.ok('16b el contador no resuelve', pg_temp.como('contador', 'select public.fe_emisores_resolver(true)::text') like 'ERR 42501%');
select pg_temp.hacer('16c', 'owner', 'select public.fe_emisores_resolver(true)::text');
select pg_temp.ok('16c aplicar: 8 queda en S8 (alias, fe_nombre); 2 (desvinculado a mano) NO se re-vincula; 3 ambiguo NO crea un tercero; quedan 2 de la batería (los ajenos no cuentan)',
  (select (r ->> 'quedan_sin_destino')::int = jsonb_array_length(pg_temp.j(pg_temp.sin_destino())) from (select pg_temp.j(pg_temp.r('16c')) r) x)
  and (select count(*) = 2 from jsonb_array_elements(pg_temp.j(pg_temp.sin_destino())) e where e ->> 'cedula' like '3101000231%')
  and (select cedula = pg_temp.ced(8) and cedula_origen = 'fe_nombre' from public.suppliers where id = pg_temp.id('S8'))
  and (select cedula is null from public.suppliers where id = pg_temp.id('S2'))
  and not exists (select 1 from public.fe_emisor_proveedor where cedula = pg_temp.ced(2) and activo)
  and (select count(*) = 0 from public.suppliers where cedula = pg_temp.ced(3))
  and (select count(*) = 2 from public.suppliers where public._proveedor_norm(name) = public._proveedor_norm('Proveedor de prueba 231 Tres')));
select pg_temp.ok('16d invariante después de 15–16', pg_temp.desfase() = 0, pg_temp.desfase()::text);

-- ── 17 · FE nueva y el interruptor ───────────────────────────────────────────────────────────────────────────────
select pg_temp.fe(10, pg_temp.ced(10), 'Razón social ficticia 231 Diez', null, 1);
select pg_temp.ok('17a interruptor APAGADO: el emisor nuevo queda en la lista (no se crea nada)',
  pg_temp.en_lista(10) and not exists (select 1 from public.suppliers where cedula = pg_temp.ced(10)));
update public.fe_ajustes set proveedor_alta_auto = true;
select pg_temp.fe(11, pg_temp.ced(11), 'Razón social ficticia 231 Once', 'Once ficticio', 1);
select pg_temp.ok('17b interruptor ENCENDIDO: emisor nuevo sin parecido → alta con vínculo; NO queda en la lista',
  exists (select 1 from public.suppliers s join public.fe_emisor_proveedor ep on ep.supplier_id = s.id and ep.activo
           where s.cedula = pg_temp.ced(11) and s.cedula_origen = 'fe_alta' and s.name = 'Once ficticio')
  and not pg_temp.en_lista(11));
select pg_temp.sup('S12', 'Proveedor de prueba 231 Doce');
select pg_temp.fe(12, pg_temp.ced(12), 'Proveedor de prueba 231 Doce', null, 1);
select pg_temp.ok('17c emisor nuevo con el mismo nombre que un proveedor sin cédula → se le pone a ese (no crea otro)',
  (select cedula = pg_temp.ced(12) and cedula_origen = 'fe_nombre' from public.suppliers where id = pg_temp.id('S12'))
  and (select count(*) = 1 from public.suppliers where cedula = pg_temp.ced(12)));
select pg_temp.fe(13, pg_temp.ced(13), 'Razón social ficticia 231 Trece', null, 90);
select pg_temp.fe(14, pg_temp.ced(14), 'Razón social ficticia 231 Catorce', null, 1, 'prueba-231a', 'revisar');
select pg_temp.fe(15, pg_temp.ced(15), 'Razón social ficticia 231 Quince', null, 1, null, 'receptor_distinto');
select pg_temp.ok('17d antes del corte, «revisar» o de otro receptor → nada',
  not exists (select 1 from public.suppliers where cedula in (pg_temp.ced(13), pg_temp.ced(14), pg_temp.ced(15))));
do $g17e$
begin
  perform pg_temp.fe(16, '12345678', 'Razón social ficticia 231 Dieciséis', null, 1);
  perform pg_temp.ok('17e si resolver falla (cédula inválida) la FE entra igual: la ingesta no se frena',
                     exists (select 1 from public.fe_comprobantes where clave = pg_temp.clave(16)));
exception when others then
  perform pg_temp.ok('17e si resolver falla (cédula inválida) la FE entra igual: la ingesta no se frena', false, sqlerrm);
end
$g17e$;
select pg_temp.fe(17, pg_temp.ced(1), 'Razón social ficticia 231 Uno S.A.', 'Uno ficticio', 1);
select pg_temp.ok('17f FE de un emisor ya vinculado → nada cambia', (select count(*) = 1 from public.suppliers where cedula = pg_temp.ced(1) and is_active));
select pg_temp.ok('17g sin usuario en el JWT (como la ingesta) el alta queda como «sistema» en la bitácora',
  exists (select 1 from public.suppliers_bitacora b join public.suppliers s on s.id = b.supplier_id
           where s.cedula = pg_temp.ced(11) and b.accion = 'alta' and b.columna = 'cedula' and b.rol = 'sistema'));
-- V20: desvínculo a mano + FE nueva (encendido) → no se re-vincula sola
select pg_temp.sup('S40', 'Proveedor de prueba 231 Cuarenta');
select pg_temp.como('owner', format('insert into public.fe_emisor_proveedor (cedula, supplier_id) values (%L, %L) returning 1', pg_temp.ced(40), pg_temp.id('S40')));
select pg_temp.como('owner', format('update public.fe_emisor_proveedor set activo = false where cedula = %L returning 1', pg_temp.ced(40)));
select pg_temp.fe(40, pg_temp.ced(40), 'Razón social ficticia 231 Cuarenta', 'Proveedor de prueba 231 Cuarenta', 0);
select pg_temp.ok('17i encendido: un emisor desvinculado a mano NO se re-vincula solo con la FE siguiente (queda «a mano» en la lista)',
  not exists (select 1 from public.fe_emisor_proveedor where cedula = pg_temp.ced(40) and activo)
  and (select cedula is null from public.suppliers where id = pg_temp.id('S40'))
  and (select e ->> 'sugerencia' = 'a_mano' from jsonb_array_elements(pg_temp.j(pg_temp.sin_destino())) e where e ->> 'cedula' = pg_temp.ced(40)));
-- V21: proveedor dado de baja + FE nueva (encendido) → no renace otro activo con la misma cédula
select pg_temp.como('owner', format('update public.suppliers set is_active = false where id = %L returning 1', pg_temp.id('S12')));
select pg_temp.fe(41, pg_temp.ced(12), 'Proveedor de prueba 231 Doce', null, 0);
select pg_temp.ok('17j encendido: un proveedor dado de baja NO renace como otro activo con su cédula',
  (select count(*) = 1 and bool_and(not is_active) from public.suppliers where cedula = pg_temp.ced(12)));
select pg_temp.hacer('17k', 'owner', format('select public.proveedor_alta_desde_fe(%L)::text', pg_temp.ced(40)));
select pg_temp.ok('17k «Crear proveedor» del dueño SÍ funciona sobre un emisor decidido a mano (vínculo activo al nuevo)',
  pg_temp.r('17k') like '%"alta"%'
  and exists (select 1 from public.fe_emisor_proveedor ep join public.suppliers s on s.id = ep.supplier_id
               where ep.cedula = pg_temp.ced(40) and ep.activo and s.cedula_origen = 'fe_alta'), pg_temp.r('17k'));
update public.fe_ajustes set proveedor_alta_auto = false;
select pg_temp.ok('17h invariante después de 17', pg_temp.desfase() = 0, pg_temp.desfase()::text);

-- ── 18 · candidatos a duplicado (decide el dueño) ────────────────────────────────────────────────────────────────
select pg_temp.ok('18a el dueño ve el par S3/S3b por mismo nombre, con sus pendientes',
  (select count(*) = 1 from jsonb_array_elements(pg_temp.j(pg_temp.como('owner', 'select public.proveedores_duplicados()::text'))) e
    where e ->> 'motivo' = 'mismo_nombre' and least(e ->> 'a', e ->> 'b') = least(pg_temp.id('S3')::text, pg_temp.id('S3b')::text)
      and ((e ->> 'a_pendientes')::int + (e ->> 'b_pendientes')::int) = 1));
select pg_temp.ok('18b ningún par activo con la misma cédula',
  (select count(*) = 0 from jsonb_array_elements(pg_temp.j(pg_temp.como('owner', 'select public.proveedores_duplicados()::text'))) e
    where e ->> 'motivo' = 'misma_cedula'));
select pg_temp.ok('18c el manager y el contador no lo ven',
  pg_temp.como('manager', 'select public.proveedores_duplicados()::text') like 'ERR 42501%'
  and pg_temp.como('contador', 'select public.proveedores_duplicados()::text') like 'ERR 42501%');

-- ── 19–21 · Caja intacta ─────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('19 ninguna función de la 231 escribe cash_movements (I5)',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public'
                 and p.proname in ('_cedula_norm', '_proveedor_norm', '_proveedor_rol', '_suppliers_cedula', '_suppliers_vinculo_derivado',
                                   '_fe_emisor_proveedor_a_supplier', '_proveedor_resolver_emisor', '_fe_comprobante_proveedor_auto',
                                   '_fe_emisor_destino_inmutable', 'proveedor_alta_desde_fe', 'fe_emisor_no_es_proveedor',
                                   'fe_emisor_destino_quitar', 'fe_emisores_sin_destino', 'fe_emisores_resolver', 'proveedores_duplicados',
                                   '_emisor_decidido_a_mano', 'fe_emisores_no_proveedor')
                 and p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+(public\.)?(cash_movements|supplier_credits|credit_applications)\M'));
select pg_temp.ok('20 ninguna función de la 231 se puede ejecutar como anon',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
                 and p.proname in ('_proveedor_resolver_emisor', 'proveedor_alta_desde_fe', 'fe_emisor_no_es_proveedor', 'fe_emisor_destino_quitar',
                                   'fe_emisores_sin_destino', 'fe_emisores_resolver', 'proveedores_duplicados', '_suppliers_vinculo_derivado',
                                   '_emisor_decidido_a_mano', 'fe_emisores_no_proveedor')));
select pg_temp.ok('21 contrato de Caja: idéntico DESPUÉS de todo lo anterior (altas, vínculos, marcas, FE nuevas)',
  (select caja from _antes231) = pg_temp.caja());

-- ── 90–95 · migración y vuelta atrás como texto ─────────────────────────────────────────────────────────────────
do $g90$
begin
  begin
    execute (select t from _txt231 where k = 'mig');
    raise exception 'CORRIÓ IGUAL';
  exception when others then
    perform pg_temp.ok('90 la migración dos veces frena («ya existe»)', sqlerrm like '231: algo de la 231 ya existe%', sqlerrm);
  end;
end
$g90$;
do $g94$
declare
  v text;
begin
  begin
    execute (select t from _txt231 where k = 'rollback');
    -- después de la vuelta atrás: el vínculo vuelve a ser lo que escribe el owner (sin tocar el proveedor), sin índice ni funciones
    insert into public.fe_emisor_proveedor (cedula, supplier_id) values (pg_temp.ced(30), pg_temp.id('S5'));
    v := concat_ws(',',
      (select cedula is null from public.suppliers where id = pg_temp.id('S5'))::text,
      (to_regprocedure('public.fe_emisores_sin_destino(text)') is null)::text,
      (to_regclass('public.suppliers_cedula_activa_uq') is null)::text,
      (to_regclass('public.fe_emisor_destino') is not null)::text,
      (not exists (select 1 from information_schema.columns where table_name = 'fe_ajustes' and column_name = 'proveedor_alta_auto'))::text,
      (exists (select 1 from information_schema.columns where table_name = 'suppliers' and column_name = 'cedula'))::text,
      (not exists (select 1 from pg_trigger t where t.tgrelid = 'public.fe_comprobantes'::regclass and not t.tgisinternal))::text);
    raise exception 'R94 %', v;
  exception when others then
    perform pg_temp.ok('94 vuelta atrás: vínculos como en la 207, sin funciones, índice, interruptor ni triggers; quedan columnas y decisiones',
                       sqlerrm = 'R94 true,true,true,true,true,true,true', sqlerrm);
  end;
end
$g94$;
do $g95$
begin
  begin
    execute (select t from _txt231 where k = 'rollback');
    execute (select t from _txt231 where k = 'rollback');
    perform pg_temp.ok('95 la vuelta atrás dos veces frena («no está»)', false, 'corrió');
  exception when others then
    perform pg_temp.ok('95 la vuelta atrás dos veces frena («no está»)', sqlerrm like '231_rollback: la 231 no está%', sqlerrm);
  end;
end
$g95$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 600) end as detalle from _r231 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r231;
rollback;
