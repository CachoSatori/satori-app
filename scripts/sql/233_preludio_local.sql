-- 233_preludio_local · SOLO para 233_pruebas.py en un Postgres 16 LOCAL armado con local_armar_base.sh (HASTA=232).
-- Nunca staging ni prod. Deja los permisos de TRUNCATE y los privilegios por defecto de public como en PROD el 5-dic
-- (leídos en solo lectura, PASE-233 §3). Esta lista es una copia INDEPENDIENTE de la de 233_rollback.sql: la batería
-- compara «antes» contra «después de la vuelta atrás», así que si alguna de las dos se equivoca, cae.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'postgres') then create role postgres nologin; end if;
end $$;
grant usage, create on schema public to postgres;
grant usage on schema public to anon, authenticated, service_role;

do $p233$
declare
  v_anon text[] := array['cash_cierres_dia','customer_interactions','customers','documents','employees','exchange_rates',
    'finance_accounts','finance_actuals','finance_budget','ingredient_prices','ingredients','inventory_movements',
    'inventory_review_task','loyalty_config','loyalty_rewards','profiles','recipe_ingredients','recipes','role_tip_points',
    'supplier_item_map'];
  v_auth text[] := array['accounting_entries','cash_cierres_dia','cash_movements','cash_sessions','credit_applications',
    'customer_interactions','customers','documents','employee_bajas','employees','exchange_rates','finance_accounts',
    'finance_actuals','finance_budget','ingredient_prices','ingredients','inventory_movements','inventory_review_task',
    'locations','loyalty_config','loyalty_rewards','movement_deletions','movement_edits','pos_mesas_internas',
    'pos_ndf_cursor','pos_ndf_open','pos_ndf_ticket_lines','pos_ndf_tickets','product_map','profile_locations','profiles',
    'recipe_ingredients','recipes','role_tip_points','sops','supplier_credits','supplier_item_map','suppliers',
    'tip_entries','tip_sessions','ventas_comps','ventas_dias','ventas_hist','ventas_metas'];
  v_t text;
begin
  -- Las tablas de prod que el árbol local no crea (objetos hechos a mano antes del baseline) se crean vacías.
  foreach v_t in array (v_anon || v_auth) loop
    if to_regclass('public.' || quote_ident(v_t)) is null then
      execute format('create table public.%I (id int)', v_t);
    end if;
  end loop;
  -- Todas las tablas de public son de postgres en prod.
  for v_t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm') loop
    execute format('alter table public.%I owner to postgres', v_t);
  end loop;
  -- TRUNCATE exactamente como en prod; service_role con TRUNCATE en todas (prod: 130/132; no se toca).
  execute 'revoke truncate on all tables in schema public from anon, authenticated';
  execute 'grant truncate on all tables in schema public to service_role';
  foreach v_t in array v_anon loop execute format('grant truncate on public.%I to anon', v_t); end loop;
  foreach v_t in array v_auth loop execute format('grant truncate on public.%I to authenticated', v_t); end loop;
  -- Para que haya algo más que conservar: SELECT a authenticated en todas (en prod lo tiene).
  execute 'grant select on all tables in schema public to authenticated';
end
$p233$;

-- Privilegios por defecto de postgres en public como en prod (PG16 no tiene MAINTAIN: arwdDxt).
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public grant all on tables to authenticated, service_role;

-- Funciones que la guarda NO tiene que frenar (como las de prod): un trigger que compara TG_OP con 'TRUNCATE', una
-- invocadora que solo lo nombra en un comentario, y una SECURITY DEFINER que sí trunca (corre como su dueño).
create or replace function public._p233_tg_op() returns trigger language plpgsql as $f$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then raise exception 'no'; end if;
  return null;
end $f$;
create or replace function public._p233_comentario() returns int language plpgsql as $f$
begin
  -- acá no se hace truncate public.sops, solo se nombra
  return 1;
end $f$;
create or replace function public._p233_definer() returns void language plpgsql security definer as $f$
begin
  truncate public.sops;
end $f$;
grant execute on function public._p233_tg_op(), public._p233_comentario(), public._p233_definer() to anon, authenticated;
