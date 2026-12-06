-- 232_rollback · vuelta atrás EXACTA de la 232 (cerrar el libro viejo de stock, C-6).
-- Deja las 8 policies y los grants de TRUNCATE tal como se leyeron en PROD el 5-dic (PASE-232 §3): md5 de las policies
-- 9f27d04e3b41aa8783a5118cfe81edaf. Ninguna fila cambia. Si las policies vivas no son las de la 232, se para.
-- Con la 232 en el ledger NO se borra su .sql (regla 10): si hay que volver, se corre esto y se saca la 232 de main en el
-- mismo momento (o una migración nueva que haga lo mismo).
begin;
do $guarda232r$
begin
  if (select count(*) from pg_policies where schemaname = 'public'
       and (tablename, policyname) in (('ingredients', 'ingredients_leer_232'), ('ingredients', 'ingredients_escribir_232'),
                                       ('inventory_movements', 'inv_mov_leer_232'), ('inventory_movements', 'inv_mov_escribir_232'),
                                       ('supplier_item_map', 'sim_leer_232'), ('supplier_item_map', 'sim_escribir_232'),
                                       ('ingredient_prices', 'ip_leer_232'), ('ingredient_prices', 'ip_escribir_232'))) <> 8 then
    raise exception '232_rollback: las policies vivas no son las de la 232: se para sin tocar nada';
  end if;
end
$guarda232r$;

drop policy ingredients_leer_232     on public.ingredients;
drop policy ingredients_escribir_232 on public.ingredients;
drop policy inv_mov_leer_232         on public.inventory_movements;
drop policy inv_mov_escribir_232     on public.inventory_movements;
drop policy sim_leer_232             on public.supplier_item_map;
drop policy sim_escribir_232         on public.supplier_item_map;
drop policy ip_leer_232              on public.ingredient_prices;
drop policy ip_escribir_232          on public.ingredient_prices;

create policy inv_read_ingredients on public.ingredients for select using (auth.role() = 'authenticated'::text);
create policy inv_write_ingredients on public.ingredients for all
  using (public.get_my_role() in ('owner', 'manager', 'cajero')) with check (public.get_my_role() in ('owner', 'manager', 'cajero'));
create policy inv_read_mov on public.inventory_movements for select using (auth.role() = 'authenticated'::text);
create policy inv_write_mov on public.inventory_movements for all
  using (public.get_my_role() in ('owner', 'manager', 'cajero')) with check (public.get_my_role() in ('owner', 'manager', 'cajero'));
create policy sim_read on public.supplier_item_map for select using (public.get_my_role() in ('owner', 'manager', 'contador', 'cajero'));
create policy sim_write on public.supplier_item_map for all
  using (public.get_my_role() in ('owner', 'manager', 'cajero')) with check (public.get_my_role() in ('owner', 'manager', 'cajero'));
create policy ip_read on public.ingredient_prices for select using (public.get_my_role() in ('owner', 'manager', 'contador', 'cajero'));
create policy ip_write on public.ingredient_prices for all
  using (public.get_my_role() in ('owner', 'manager', 'cajero')) with check (public.get_my_role() in ('owner', 'manager', 'cajero'));

grant truncate on public.ingredients, public.inventory_movements, public.supplier_item_map, public.ingredient_prices
  to anon, authenticated;

do $fin232r$
begin
  if (select md5(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|'
                            || coalesce(with_check, ''), E'\n' order by tablename, policyname))
        from pg_policies where schemaname = 'public'
         and tablename in ('ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices'))
     is distinct from '9f27d04e3b41aa8783a5118cfe81edaf' then
    raise exception '232_rollback: las policies no quedaron como las de prod del 5-dic (md5 distinto): vuelve atrás';
  end if;
end
$fin232r$;
commit;
