-- 297_pruebas · Nadie llama directo a post_accounting_entry y los dos asientos automáticos siguen saliendo.
-- Postgres 16 local (scripts/sql/local_armar_base.sh) o STAGING, en UNA transacción que termina en error y descarta todo. Nunca
-- prod. Todo ficticio. Se arma con scripts/sql/297_pruebas.py. Resultado: «297-OK …» o «297-FALLAN …».
begin;
create temp table _r297 (n serial, caso text, ok boolean, det text) on commit drop;
create temp table _k297 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p text) returns uuid language sql stable as $f$ select id from _k297 where k = p $f$;
create function pg_temp.r(p text, o boolean, d text default null) returns void language sql as $f$ insert into _r297 (caso, ok, det) values (p, coalesce(o, false), d) $f$;
insert into _k297 (k) values ('OW'), ('IN'), ('MO'), ('TA'), ('IG');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 297 ' || k)::jsonb from _k297 where k in ('OW', 'IN');
update public.profiles set role = 'owner', is_active = true where id = pg_temp.k('OW');
grant execute on function public.post_accounting_entry(date, text, numeric, text, uuid, text, text, numeric, uuid, text) to authenticated;   -- como en prod
grant select, insert on public.cash_movements to authenticated;   -- como en prod (la base local no lo trae); la RLS decide igual
insert into public.inventory_review_task (id, status, entry_date) values (pg_temp.k('TA'), 'PENDIENTE', date '2026-12-01');
create function pg_temp.como(p_k text, p_sql text) returns text language plpgsql as $f$
declare v text := 'ok';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute p_sql; exception when others then v := sqlstate || ' · ' || sqlerrm; end;
  reset role;
  return v;
end $f$;
create function pg_temp.a_mano(p_k text) returns text language sql as $f$ select pg_temp.como(p_k,
  format('select public.post_accounting_entry(date ''2026-12-01'', %L, 1, ''ficticio'', gen_random_uuid(), ''ficticio'')', (select id from public.finance_accounts order by id limit 1))) $f$;

do $a$ declare v text; begin
  v := pg_temp.a_mano('IN'); perform pg_temp.r('T0 antes: una cuenta inactiva asienta a mano (la prueba distingue)', v = 'ok', v);
end $a$;

-- @@297@@

do $b$ declare v text; begin
  v := pg_temp.a_mano('IN'); perform pg_temp.r('T1 inactiva: 42501', v like '42501%', v);
  v := pg_temp.a_mano('OW'); perform pg_temp.r('T2 ni el owner la llama directo: 42501', v like '42501%', v);
  -- asiento automático de caja: un movimiento operativo aprobado, cargado como owner
  v := pg_temp.como('OW', format($q$ insert into public.cash_movements (id, movement_type, description, amount_crc, currency, status, classification, account_id, created_by)
         values (%L, 'egreso_operativo', 'Ficticio 297', 100, 'CRC', 'aprobado', 'operativa', %L, %L) $q$, pg_temp.k('MO'), (select id from public.finance_accounts order by id limit 1), pg_temp.k('OW')));
  perform pg_temp.r('T3 caja: el movimiento entra y deja su asiento', v = 'ok' and (select count(*) = 1 from public.accounting_entries where source_id = pg_temp.k('MO') and kind = 'gasto_operativo'), v);
  -- asiento de la revisión de inventario
  v := pg_temp.como('OW', format($q$ select public.complete_inventory_review(%L, '[{"qty_delta": 1, "unit": "ud", "unit_cost": 10}]'::jsonb, 'Ficticio 297') $q$, pg_temp.k('TA')));
  perform pg_temp.r('T4 revisión de inventario: completa y deja su asiento', v = 'ok' and (select count(*) = 1 from public.accounting_entries where source_id = pg_temp.k('TA') and kind = 'compra_inventario'), v);
end $b$;

-- @@297R@@

do $c$ declare v text; begin
  v := pg_temp.a_mano('IN'); perform pg_temp.r('R1 con el rollback vuelve lo de antes', v = 'ok', v);
end $c$;
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || coalesce(det, '') || ']', ' | ') filter (where not ok) into t, m from _r297;
  if m is null then raise exception '297-OK · pasaron % de %', t, t; else raise exception '297-FALLAN: %', m; end if;
end $fin$;
rollback;
