-- 233_rollback · vuelta atrás EXACTA de la 233 (TRUNCATE fuera para anon y authenticated en public).
-- Devuelve TRUNCATE tabla por tabla a la lista leída en PROD el 5-dic (PASE-233 §3; solo nombres de tabla, ningún dato) y
-- el TRUNCATE de los privilegios por defecto de postgres en public a authenticated (anon no lo tenía: 090).
-- Con la 232 aplicada (sus policies `*_232` existen), las 4 tablas del libro viejo NO se tocan: su TRUNCATE lo quitó la 232 y
-- lo devuelve solo 232_rollback. Orden si se deshacen las dos: primero este, después 232_rollback.
-- Una tabla de la lista que ya no exista se salta (se avisa con NOTICE). Con la 233 en el ledger NO se borra su .sql
-- (regla 10): si hay que volver, se corre esto y se saca la 233 de main en el mismo momento (o una migración nueva).
begin;

do $r233$
declare
  -- anon: 20 tablas (prod, 5-dic)
  v_anon text[] := array[
    'cash_cierres_dia','customer_interactions','customers','documents','employees','exchange_rates','finance_accounts',
    'finance_actuals','finance_budget','ingredient_prices','ingredients','inventory_movements','inventory_review_task',
    'loyalty_config','loyalty_rewards','profiles','recipe_ingredients','recipes','role_tip_points','supplier_item_map'];
  -- authenticated: 44 tablas (prod, 5-dic)
  v_auth text[] := array[
    'accounting_entries','cash_cierres_dia','cash_movements','cash_sessions','credit_applications','customer_interactions',
    'customers','documents','employee_bajas','employees','exchange_rates','finance_accounts','finance_actuals',
    'finance_budget','ingredient_prices','ingredients','inventory_movements','inventory_review_task','locations',
    'loyalty_config','loyalty_rewards','movement_deletions','movement_edits','pos_mesas_internas','pos_ndf_cursor',
    'pos_ndf_open','pos_ndf_ticket_lines','pos_ndf_tickets','product_map','profile_locations','profiles',
    'recipe_ingredients','recipes','role_tip_points','sops','supplier_credits','supplier_item_map','suppliers',
    'tip_entries','tip_sessions','ventas_comps','ventas_dias','ventas_hist','ventas_metas'];
  v_libro232 text[] := array['ingredients','inventory_movements','supplier_item_map','ingredient_prices'];
  v_con232 boolean;
  v_t text;
begin
  -- Guarda: la 233 tiene que estar aplicada (nadie con TRUNCATE en public). Si no, se para sin tocar nada.
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              cross join (values ('anon'), ('authenticated')) r(rol)
              where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
                and has_table_privilege(r.rol, c.oid, 'TRUNCATE')) then
    raise exception '233_rollback: anon/authenticated ya tienen TRUNCATE en alguna tabla: la 233 no está como se aplicó. Se para';
  end if;

  v_con232 := (select count(*) from pg_policies where schemaname = 'public'
                 and policyname in ('ingredients_leer_232', 'ingredients_escribir_232', 'inv_mov_leer_232',
                                    'inv_mov_escribir_232', 'sim_leer_232', 'sim_escribir_232', 'ip_leer_232',
                                    'ip_escribir_232')) > 0;

  foreach v_t in array v_anon loop
    continue when v_con232 and v_t = any (v_libro232);
    if to_regclass('public.' || quote_ident(v_t)) is null then
      raise notice '233_rollback: public.% ya no existe (anon): se salta', v_t; continue;
    end if;
    execute format('grant truncate on table public.%I to anon', v_t);
  end loop;
  foreach v_t in array v_auth loop
    continue when v_con232 and v_t = any (v_libro232);
    if to_regclass('public.' || quote_ident(v_t)) is null then
      raise notice '233_rollback: public.% ya no existe (authenticated): se salta', v_t; continue;
    end if;
    execute format('grant truncate on table public.%I to authenticated', v_t);
  end loop;
end
$r233$;

alter default privileges for role postgres in schema public grant truncate on tables to authenticated;

commit;
