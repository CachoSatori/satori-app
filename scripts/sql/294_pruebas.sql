-- 294_pruebas · Los triggers siguen disparando sin EXECUTE para la API, y la API ya no puede ejecutarlos.
-- Corre en STAGING con el conector, en UNA transacción que termina en error y descarta todo. Nunca prod. Datos ficticios
-- o de staging, sin mostrarlos. «-- @@294@@» → cuerpo de la 294 sin begin/commit; «-- @@294R@@» → el del rollback.
-- Para armarla: scripts/sql/294_pruebas.py. Resultado: «294-OK …» o «294-FALLAN …».
begin;
create temp table _r294 (n serial, caso text, ok boolean) on commit drop;
create function pg_temp.r(p text, o boolean) returns void language sql as $f$ insert into _r294 (caso, ok) values (p, coalesce(o, false)) $f$;
create function pg_temp.abiertas() returns int language sql as $f$
  select count(*)::int from unnest(array['handle_new_user', 'log_movement_edit', 'unif_on_cash_movement']) f(n)
    cross join unnest(array['anon', 'authenticated']) x(rol)
   where has_function_privilege(x.rol, to_regprocedure('public.' || f.n || '()'), 'execute') $f$;
create temp table _md5 on commit drop as
  select proname, md5(pg_get_functiondef(oid)) m, coalesce(proacl::text, '') acl from pg_proc
   where pronamespace = 'public'::regnamespace and proname in ('get_my_role', 'handle_new_user', 'log_movement_edit', 'unif_on_cash_movement');
create temp table _ids on commit drop as
  select (select id from public.profiles where is_active and role::text = 'owner' order by id limit 1) ow,
         (select id from public.cash_movements where amount_crc > 0 order by id limit 1) mov,
         (select id from public.finance_accounts order by id limit 1) cuenta, gen_random_uuid() nuevo;
grant select on _ids to authenticated;

select pg_temp.r('T0 antes: las 3 abiertas a anon y authenticated (la prueba distingue)', pg_temp.abiertas() = 6);

-- @@294@@

select pg_temp.r('T1 después: ninguna abierta', pg_temp.abiertas() = 0);
select pg_temp.r('T2 cuerpos iguales', not exists (select 1 from _md5 a join pg_proc p on p.proname = a.proname
   and p.pronamespace = 'public'::regnamespace where md5(pg_get_functiondef(p.oid)) <> a.m));
select pg_temp.r('T3 get_my_role sin cambio de permisos', (select a.acl = p.proacl::text from _md5 a join pg_proc p on p.proname = a.proname
   and p.pronamespace = 'public'::regnamespace where a.proname = 'get_my_role'));
select pg_temp.r('T4 service_role conserva EXECUTE', has_function_privilege('service_role', 'public.handle_new_user()', 'execute'));

-- El rol authenticated, YA SIN execute, edita un movimiento: los dos triggers de caja tienen que disparar igual.
create temp table _antes on commit drop as select
  (select count(*) from public.movement_edits where movement_id = (select mov from _ids)) edits,
  (select count(*) from public.accounting_entries where source_id = (select mov from _ids) and kind = 'gasto_operativo') asientos;
select set_config('request.jwt.claims', json_build_object('sub', ow, 'role', 'authenticated')::text, true) from _ids;
set local role authenticated;
update public.cash_movements set amount_crc = amount_crc + 1, classification = 'operativa', status = 'aprobado',
       account_id = (select cuenta from _ids) where id = (select mov from _ids);
reset role;
select pg_temp.r('T5 log_movement_edit dispara como authenticated', (select count(*) from public.movement_edits where movement_id = (select mov from _ids)) = (select edits + 1 from _antes));
select pg_temp.r('T6 unif_on_cash_movement dispara como authenticated', (select count(*) from public.accounting_entries where source_id = (select mov from _ids) and kind = 'gasto_operativo') = greatest((select asientos from _antes), 1));
insert into auth.users (id, email, raw_user_meta_data) select nuevo, 'ficticio294', '{"full_name":"Ficticio 294"}'::jsonb from _ids;
select pg_temp.r('T7 handle_new_user crea el perfil inactivo', exists (select 1 from public.profiles where id = (select nuevo from _ids) and not is_active and role::text = 'salonero'));

-- Mutación: sacar el revoke de UNA función tiene que hacer caer T1.
do $x$ begin
  grant execute on function public.log_movement_edit() to public;
  perform pg_temp.r('M1 con PUBLIC de vuelta, T1 caería', pg_temp.abiertas() = 2);
  revoke execute on function public.log_movement_edit() from public;
end $x$;

-- @@294R@@
select pg_temp.r('R1 rollback: ACL como antes', pg_temp.abiertas() = 6 and not exists (
  select 1 from _md5 a join pg_proc p on p.proname = a.proname and p.pronamespace = 'public'::regnamespace
   where (select array_agg(x::text order by x::text) from unnest(p.proacl) x) is distinct from
         (select array_agg(x::text order by x::text) from unnest(a.acl::aclitem[]) x)));
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso, ' | ') filter (where not ok) into t, m from _r294;
  if m is null then raise exception '294-OK · pasaron % de %', t, t; else raise exception '294-FALLAN: %', m; end if;
end $fin$;
rollback;
