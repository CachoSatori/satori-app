-- 215_pruebas · datos de pago de proveedores solo owner + bitácora (AUD-277). Transacción que termina en ROLLBACK: no
-- deja nada. Usuarios FICTICIOS (uno por rol: cajero, manager, contador, owner) creados acá adentro; proveedores
-- «Proveedor de prueba 215-…»; IBAN inventado con patrón obvio (CR00 0000 … 1234). Cada caso corre con el JWT del rol
-- (request.jwt.claims + set local role authenticated, regla 4). Necesita una base SIN la 215: staging (ref hwiatgic…)
-- o un Postgres 16 local (`HASTA=214 bash scripts/sql/local_armar_base.sh <base>` + --local). Nunca contra PROD.
-- Se arma y se corre con scripts/sql/215_pruebas.py. MARCADORES: preludio · la migración (rota con --mutar) · la vuelta
-- atrás (caso R1, al final).
begin;
-- @@preludio@@
do $esquema215$
begin
  if to_regclass('public.suppliers_bitacora') is not null then
    raise exception '215_pruebas: la 215 ya está aplicada en esta base';
  end if;
end
$esquema215$;
-- @@215@@
create temp table _r215 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r215 to public;
grant usage on sequence _r215_n_seq to public;

-- ── usuarios ficticios (uno por rol) ─────────────────────────────────────────────────────────────────
insert into auth.users (id, raw_user_meta_data) values
  ('00000000-0000-4000-8215-0000000000c1', '{"full_name":"Ficticio 215 cajero"}'),
  ('00000000-0000-4000-8215-0000000000a1', '{"full_name":"Ficticio 215 manager"}'),
  ('00000000-0000-4000-8215-0000000000d1', '{"full_name":"Ficticio 215 contador"}'),
  ('00000000-0000-4000-8215-0000000000f1', '{"full_name":"Ficticio 215 owner"}');
update public.profiles set is_active = true, role = case id
    when '00000000-0000-4000-8215-0000000000c1' then 'cajero'::user_role
    when '00000000-0000-4000-8215-0000000000a1' then 'manager'::user_role
    when '00000000-0000-4000-8215-0000000000d1' then 'contador'::user_role
    else 'owner'::user_role end
 where id::text like '00000000-0000-4000-8215-%';

-- JWT de cada rol: 'sistema' = sin JWT (postgres), 'anon' = JWT anónimo sin usuario, 'auth_sin_sub' = authenticated sin sub
create function pg_temp.jwt(p text) returns text language sql as $f$
  select case p
    when 'sistema' then ''
    when 'anon' then json_build_object('role', 'anon')::text
    when 'auth_sin_sub' then json_build_object('role', 'authenticated')::text
    else json_build_object('role', 'authenticated', 'sub', case p
      when 'cajero' then '00000000-0000-4000-8215-0000000000c1' when 'manager' then '00000000-0000-4000-8215-0000000000a1'
      when 'contador' then '00000000-0000-4000-8215-0000000000d1' else '00000000-0000-4000-8215-0000000000f1' end)::text end
$f$;
-- corre p_sql como el rol, por la API (role authenticated, con RLS) → 'ok:<filas>' o el sqlstate
create function pg_temp.como(p_rol text, p_sql text) returns text language plpgsql as $f$
declare n bigint;
begin
  perform set_config('request.jwt.claims', pg_temp.jwt(p_rol), true);
  if p_rol not in ('sistema', 'anon', 'auth_sin_sub') then set local role authenticated; end if;
  execute p_sql;
  get diagnostics n = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return 'ok:' || n;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return sqlstate;
end
$f$;
-- igual, pero SIN pasar por la RLS (como una función SECURITY DEFINER que llama el usuario): solo el trigger decide
create function pg_temp.definer(p_rol text, p_sql text) returns text language plpgsql as $f$
declare n bigint;
begin
  perform set_config('request.jwt.claims', pg_temp.jwt(p_rol), true);
  execute p_sql;
  get diagnostics n = row_count;
  perform set_config('request.jwt.claims', '', true);
  return 'ok:' || n;
exception when others then
  perform set_config('request.jwt.claims', '', true);
  return sqlstate;
end
$f$;
-- resultado de una acción, guardado antes de mirar su efecto (un mismo SELECT no ve lo que escribió su función)
create temp table _x215 (k text primary key, v text) on commit drop;
create function pg_temp.ck(p_caso text, p_ok boolean, p_det text) returns void language sql as $f$
  insert into _r215 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det)
$f$;
create function pg_temp.fila(p uuid) returns jsonb language sql as $f$
  select to_jsonb(s) - 'updated_at' - 'created_at' from public.suppliers s where s.id = p
$f$;

-- proveedores de prueba (como sistema: quedan en la bitácora con rol 'sistema')
insert into public.suppliers (id, name, category, moneda, ciclo_pago, metodo_pago, cuenta_iban, email, whatsapp, notificar_pago) values
  ('00000000-0000-4000-8215-000000000501', 'Proveedor de prueba 215-A', 'Otros', 'CRC', 'Semanal', 'Transferencia',
   'CR00 0000 0000 0000 0000 1234', 'prov215a@ejemplo.test', '80000000', 'email'),
  ('00000000-0000-4000-8215-000000000502', 'Proveedor de prueba 215-B', 'Otros', 'CRC', 'Semanal', 'Efectivo', '', null, null, 'no'),
  ('00000000-0000-4000-8215-000000000503', 'Proveedor de prueba 215-C', 'Otros', 'CRC', 'Semanal', 'Efectivo', '', null, null, 'no');
create temp table _antes215 on commit drop as select pg_temp.fila('00000000-0000-4000-8215-000000000501') as a;

-- ── 0. catálogo ─────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ck('00 catálogo: 3 políticas de escritura (insert, update, delete solo owner) · trigger · bitácora sin escritura',
  (select count(*) from pg_policies where tablename = 'suppliers' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')) = 3
  and exists (select 1 from pg_policies where tablename = 'suppliers' and policyname = 'suppliers_owner_delete'
                and qual = '(get_my_role() = ''owner''::user_role)')
  and exists (select 1 from pg_trigger where tgname = 'trg_suppliers_guarda_pago')
  and not has_table_privilege('authenticated', 'public.suppliers_bitacora', 'INSERT')
  and not has_table_privilege('anon', 'public.suppliers_bitacora', 'SELECT'),
  (select string_agg(policyname || ':' || cmd, ', ') from pg_policies where tablename = 'suppliers'));

-- ── C. cajero ───────────────────────────────────────────────────────────────────────────────────────
insert into _x215 values ('C1', pg_temp.como('cajero', $q$update public.suppliers set name = 'Proveedor de prueba 215-A bis', category = 'Bebidas', contact = 'nota ficticia'
                           where id = '00000000-0000-4000-8215-000000000501'$q$));
select pg_temp.ck('C1 cajero edita nombre, categoría y contacto → ok:1',
  (select v from _x215 where k = 'C1') = 'ok:1', null);
select pg_temp.ck('C2 cajero cambia la cuenta IBAN → 42501 y no cambia',
  (select r = '42501' from pg_temp.como('cajero', $q$update public.suppliers set cuenta_iban = 'CR99 9999 9999 9999 9999 9999'
                           where id = '00000000-0000-4000-8215-000000000501'$q$) r)
  and (select cuenta_iban from public.suppliers where id = '00000000-0000-4000-8215-000000000501') = 'CR00 0000 0000 0000 0000 1234', null);
select pg_temp.ck('C3 cajero cambia el correo → 42501',
  pg_temp.como('cajero', $q$update public.suppliers set email = 'otro215@ejemplo.test' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501', null);
select pg_temp.ck('C4 cajero cambia el WhatsApp → 42501',
  pg_temp.como('cajero', $q$update public.suppliers set whatsapp = '89999999' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501', null);
select pg_temp.ck('C5 cajero apaga el aviso de pago → 42501',
  pg_temp.como('cajero', $q$update public.suppliers set notificar_pago = 'no' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501', null);
select pg_temp.ck('C6 cajero desactiva el proveedor → 42501',
  pg_temp.como('cajero', $q$update public.suppliers set is_active = false where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501', null);
select pg_temp.ck('C7 cajero cambia método, moneda o ciclo → 42501 (los tres)',
  pg_temp.como('cajero', $q$update public.suppliers set metodo_pago = 'Efectivo' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501'
  and pg_temp.como('cajero', $q$update public.suppliers set moneda = 'USD' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501'
  and pg_temp.como('cajero', $q$update public.suppliers set ciclo_pago = 'Mensual' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501', null);
select pg_temp.ck('C8 cajero borra → la RLS no lo deja (0 filas) y el proveedor sigue',
  pg_temp.como('cajero', $q$delete from public.suppliers where id = '00000000-0000-4000-8215-000000000503'$q$) = 'ok:0'
  and exists (select 1 from public.suppliers where id = '00000000-0000-4000-8215-000000000503'), null);
select pg_temp.ck('C8b cajero borra por una función DEFINER (sin RLS) → el trigger frena 42501',
  pg_temp.definer('cajero', $q$delete from public.suppliers where id = '00000000-0000-4000-8215-000000000503'$q$) = '42501', null);
select pg_temp.ck('C2b cajero cambia la cuenta por una función DEFINER (sin RLS) → el trigger frena 42501',
  pg_temp.definer('cajero', $q$update public.suppliers set cuenta_iban = 'CR99' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501', null);
insert into _x215 values ('C9', pg_temp.como('cajero', $q$insert into public.suppliers (id, name, moneda, ciclo_pago, metodo_pago, cuenta_iban, email, whatsapp, notificar_pago, is_active)
                           values ('00000000-0000-4000-8215-000000000504', 'Proveedor de prueba 215-D', 'USD', 'Mensual', 'Transferencia', '', '', null, 'no', true)$q$));
select pg_temp.ck('C9 cajero da de alta con moneda, ciclo y método, sin cuenta ni contacto → ok:1 y queda «alta» en la bitácora',
  (select v from _x215 where k = 'C9') = 'ok:1'
  and (select count(*) from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000504' and accion = 'alta'
         and rol = 'cajero' and columna in ('moneda', 'ciclo_pago', 'metodo_pago')) = 3, null);
select pg_temp.ck('C10 cajero da de alta CON cuenta IBAN → 42501',
  pg_temp.como('cajero', $q$insert into public.suppliers (name, cuenta_iban) values ('Proveedor de prueba 215-E', 'CR00 0000 0000 0000 0000 5678')$q$) = '42501', null);
select pg_temp.ck('C10b cajero da de alta con correo, WhatsApp, aviso o inactivo → 42501 (los cuatro)',
  pg_temp.como('cajero', $q$insert into public.suppliers (name, email) values ('Proveedor de prueba 215-F', 'f215@ejemplo.test')$q$) = '42501'
  and pg_temp.como('cajero', $q$insert into public.suppliers (name, whatsapp) values ('Proveedor de prueba 215-G', '80000001')$q$) = '42501'
  and pg_temp.como('cajero', $q$insert into public.suppliers (name, notificar_pago) values ('Proveedor de prueba 215-H', 'email')$q$) = '42501'
  and pg_temp.como('cajero', $q$insert into public.suppliers (name, is_active) values ('Proveedor de prueba 215-I', false)$q$) = '42501', null);
insert into _x215 values ('C11', pg_temp.como('cajero', $q$update public.suppliers set email = '', whatsapp = '  ', cuenta_iban = null, name = 'Proveedor de prueba 215-B'
                           where id = '00000000-0000-4000-8215-000000000502'$q$));
select pg_temp.ck('C11 cajero guarda la ficha sin cambiar nada de pago ('''' ↔ null, espacios) → ok:1 (no frena de más)',
  (select v from _x215 where k = 'C11') = 'ok:1', null);
insert into _x215 values ('C12', pg_temp.como('cajero', $q$select public.proveedor_agregar_alias('00000000-0000-4000-8215-000000000502', 'Alias Ficticio Doscientos')$q$));
select pg_temp.ck('C12 cajero agrega un alias (mig 153) → sigue andando',
  to_regprocedure('public.proveedor_agregar_alias(uuid,text)') is null
  or (select v from _x215 where k = 'C12') = 'ok:1'
     and (select aliases from public.suppliers where id = '00000000-0000-4000-8215-000000000502') = array['Alias Ficticio Doscientos'],
  null);
select pg_temp.ck('C13 cajero no lee la bitácora (0 filas)',
  pg_temp.como('cajero', $q$select 1 from public.suppliers_bitacora$q$) = 'ok:0', null);

-- ── M. manager ──────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ck('M1 manager cambia la cuenta IBAN → 42501',
  pg_temp.como('manager', $q$update public.suppliers set cuenta_iban = 'CR99 9999 9999 9999 9999 9999' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501', null);
select pg_temp.ck('M2 manager cambia el correo, desactiva o cambia el método → 42501',
  pg_temp.como('manager', $q$update public.suppliers set email = 'm215@ejemplo.test' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501'
  and pg_temp.como('manager', $q$update public.suppliers set is_active = false where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501'
  and pg_temp.como('manager', $q$update public.suppliers set metodo_pago = 'Efectivo' where id = '00000000-0000-4000-8215-000000000501'$q$) = '42501', null);
insert into _x215 values ('M3', pg_temp.como('manager', $q$update public.suppliers set name = 'Proveedor de prueba 215-A', category = 'Otros' where id = '00000000-0000-4000-8215-000000000501'$q$));
select pg_temp.ck('M3 manager edita nombre y categoría → ok:1',
  (select v from _x215 where k = 'M3') = 'ok:1', null);
select pg_temp.ck('M4 manager borra → 0 filas',
  pg_temp.como('manager', $q$delete from public.suppliers where id = '00000000-0000-4000-8215-000000000503'$q$) = 'ok:0', null);
select pg_temp.ck('M5 manager da de alta con cuenta IBAN → 42501',
  pg_temp.como('manager', $q$insert into public.suppliers (name, cuenta_iban) values ('Proveedor de prueba 215-J', 'CR00 0000 0000 0000 0000 5678')$q$) = '42501', null);
select pg_temp.ck('M6 manager no lee la bitácora (0 filas)',
  pg_temp.como('manager', $q$select 1 from public.suppliers_bitacora$q$) = 'ok:0', null);
select pg_temp.ck('M7 lo que el cajero y el manager NO pudieron cambiar sigue igual (datos de pago del 215-A)',
  (select (pg_temp.fila('00000000-0000-4000-8215-000000000501') - 'name' - 'category' - 'contact')
          = (a - 'name' - 'category' - 'contact') from _antes215), null);

-- ── K. contador ─────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ck('K1 contador: update → 0 filas · insert → 42501 · delete → 0 filas',
  pg_temp.como('contador', $q$update public.suppliers set name = name where id = '00000000-0000-4000-8215-000000000501'$q$) = 'ok:0'
  and pg_temp.como('contador', $q$insert into public.suppliers (name) values ('Proveedor de prueba 215-K')$q$) = '42501'
  and pg_temp.como('contador', $q$delete from public.suppliers where id = '00000000-0000-4000-8215-000000000503'$q$) = 'ok:0', null);
select pg_temp.ck('K2 contador lee la bitácora',
  pg_temp.como('contador', $q$select 1 from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000501'$q$) <> 'ok:0', null);

-- ── O. owner ────────────────────────────────────────────────────────────────────────────────────────
insert into _x215 values ('O1', pg_temp.como('owner', $q$update public.suppliers set cuenta_iban = 'CR00 0000 0000 0000 0000 4321' where id = '00000000-0000-4000-8215-000000000501'$q$));
select pg_temp.ck('O1 owner cambia la cuenta IBAN → ok:1 y la bitácora la guarda enmascarada (antes ••••1234, después ••••4321)',
  (select v from _x215 where k = 'O1') = 'ok:1'
  and exists (select 1 from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000501' and columna = 'cuenta_iban'
                and accion = 'cambio' and antes = '••••1234' and despues = '••••4321' and rol = 'owner'
                and por = '00000000-0000-4000-8215-0000000000f1'),
  (select string_agg(columna || ' ' || coalesce(antes, '∅') || '→' || coalesce(despues, '∅') || ' ' || rol, '; ') from public.suppliers_bitacora
    where supplier_id = '00000000-0000-4000-8215-000000000501'));
insert into _x215 values ('O2', pg_temp.como('owner', $q$update public.suppliers set email = 'nuevo215@ejemplo.test', whatsapp = '81111111', is_active = false
                           where id = '00000000-0000-4000-8215-000000000501'$q$));
select pg_temp.ck('O2 owner cambia correo y WhatsApp y desactiva → ok:1 y queda una fila por columna',
  (select v from _x215 where k = 'O2') = 'ok:1'
  and (select count(*) from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000501' and rol = 'owner'
         and accion = 'cambio' and columna in ('email', 'whatsapp', 'is_active')) = 3, null);
select pg_temp.ck('O3 owner lee la bitácora',
  pg_temp.como('owner', $q$select 1 from public.suppliers_bitacora$q$) <> 'ok:0', null);
insert into _x215 values ('O4', pg_temp.como('owner', $q$delete from public.suppliers where id = '00000000-0000-4000-8215-000000000503'$q$));
select pg_temp.ck('O4 owner borra un proveedor sin movimientos → ok:1 y queda «baja»',
  (select v from _x215 where k = 'O4') = 'ok:1'
  and exists (select 1 from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000503' and accion = 'baja' and rol = 'owner'), null);
insert into _x215 values ('O5', pg_temp.como('owner', $q$insert into public.suppliers (id, name, cuenta_iban) values ('00000000-0000-4000-8215-000000000505', 'Proveedor de prueba 215-L', 'CR00 0000 0000 0000 0000 7777')$q$));
select pg_temp.ck('O5 owner da de alta con cuenta IBAN → ok:1 y alta enmascarada',
  (select v from _x215 where k = 'O5') = 'ok:1'
  and exists (select 1 from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000505' and columna = 'cuenta_iban'
                and accion = 'alta' and antes is null and despues = '••••7777'), null);

-- ── B. bitácora ─────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ck('B1 ninguna fila de la bitácora tiene un IBAN entero',
  not exists (select 1 from public.suppliers_bitacora where antes ~ 'CR[0-9 ]{6,}' or despues ~ 'CR[0-9 ]{6,}'), null);
select pg_temp.ck('B2 owner no puede editar ni borrar la bitácora por la API (42501, los dos)',
  pg_temp.como('owner', $q$update public.suppliers_bitacora set rol = 'x'$q$) = '42501'
  and pg_temp.como('owner', $q$delete from public.suppliers_bitacora$q$) = '42501', null);
select pg_temp.ck('B3 ni postgres la edita ni la borra (trigger de inmutabilidad)',
  pg_temp.definer('sistema', $q$update public.suppliers_bitacora set rol = 'x'$q$) = '42501'
  and pg_temp.definer('sistema', $q$delete from public.suppliers_bitacora$q$) = '42501', null);
select pg_temp.ck('B4 un cambio de nombre del cajero queda anotado (C1)',
  exists (select 1 from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000501' and columna = 'name' and rol = 'cajero'), null);
select pg_temp.ck('B5 el alias que agregó el cajero (C12) queda anotado con su rol',
  to_regprocedure('public.proveedor_agregar_alias(uuid,text)') is null
  or exists (select 1 from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000502' and columna = 'aliases'
               and accion = 'cambio' and rol = 'cajero' and despues like '%Alias Ficticio Doscientos%'), null);

-- ── S. sin usuario ──────────────────────────────────────────────────────────────────────────────────
insert into _x215 values ('S1', pg_temp.definer('sistema', $q$update public.suppliers set cuenta_iban = 'CR00 0000 0000 0000 0000 2222' where id = '00000000-0000-4000-8215-000000000502'$q$));
select pg_temp.ck('S1 sistema (sin JWT: postgres, service_role, cron) cambia la cuenta → ok:1 con rol sistema',
  (select v from _x215 where k = 'S1') = 'ok:1'
  and exists (select 1 from public.suppliers_bitacora where supplier_id = '00000000-0000-4000-8215-000000000502' and columna = 'cuenta_iban' and rol = 'sistema'), null);
select pg_temp.ck('S2 JWT anónimo (sin usuario) por una función DEFINER cambia la cuenta → 42501',
  pg_temp.definer('anon', $q$update public.suppliers set cuenta_iban = 'CR99' where id = '00000000-0000-4000-8215-000000000502'$q$) = '42501', null);
select pg_temp.ck('S3 JWT authenticated SIN sub por una función DEFINER cambia la cuenta → 42501 (no es «sistema»)',
  pg_temp.definer('auth_sin_sub', $q$update public.suppliers set cuenta_iban = 'CR99' where id = '00000000-0000-4000-8215-000000000502'$q$) = '42501', null);

-- ── R. vuelta atrás (al final: deshace la 215 dentro de esta misma transacción) ───────────────────────
-- @@215_rollback@@
select pg_temp.ck('R1 vuelta atrás: suppliers_op_write letra por letra (md5 34ced79d…), sin trigger ni políticas nuevas, y el cajero vuelve a poder cambiar la cuenta',
  (select md5(cmd || '|' || roles::text || '|' || qual || '|' || with_check) from pg_policies
     where tablename = 'suppliers' and policyname = 'suppliers_op_write') = '34ced79d78f93b7b4c4bb399541396cf'
  and not exists (select 1 from pg_trigger where tgname = 'trg_suppliers_guarda_pago')
  and (select count(*) from pg_policies where tablename = 'suppliers' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')) = 1
  and pg_temp.como('cajero', $q$update public.suppliers set cuenta_iban = 'CR11' where id = '00000000-0000-4000-8215-000000000502'$q$) = 'ok:1'
  and to_regclass('public.suppliers_bitacora') is not null,   -- tiene filas: se conserva
  null);

select n, case when ok then 'ok' else 'FALLA' end, caso, coalesce(detalle, '') from _r215 order by n;
select 'TOTAL', case when bool_and(ok) then 'ok' else 'FALLA' end, count(*) filter (where not ok) || ' fallan de ' || count(*), '' from _r215;
rollback;
