-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 232 · Cerrar el libro viejo de stock (contrato C-6, hallazgo 328)                      ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Problema (hallazgo 328; SPEC-flujo-compras-stock §0 costura D, §3 C-6, §4.2 PR 13): el modelo viejo de stock
-- (`ingredients`, `inventory_movements`, `supplier_item_map`, `ingredient_prices`, mig 017) lo puede ESCRIBIR el cajero
-- (policies `*_write` «for all» con owner, manager y cajero) y `ingredients` e `inventory_movements` los LEE cualquier
-- usuario autenticado (salonero, barman, cocina…: `auth.role() = 'authenticated'`, creadas a mano antes del baseline).
-- Ninguna de las cuatro tiene `location_id`. Las pantallas que lo usan están EN PAUSA desde el 2-dic (solo el owner las ve
-- con el interruptor de Admin → Locales) y en prod no hay escrituras desde agosto (lectura del 5-dic, PASE-232 §3).
--
-- Qué hace (solo permisos; ninguna fila cambia, ninguna función cambia):
--   · Escritura de las cuatro tablas: SOLO owner (C-6). El cajero y el manager dejan de poder insertar, cambiar o borrar.
--   · Lectura:
--       - `inventory_movements`: owner, manager, contador y CAJERO. El cajero la sigue leyendo porque la Bandeja
--         (`listDocsNeedingInventory`, ruta /inbox) pregunta qué facturas ya tienen inventario; sin esa lectura la lista
--         «📦 Inventario pendiente» del cajero crecería (cambio visible). Es el único camino vivo del cajero.
--       - `ingredients`, `supplier_item_map`, `ingredient_prices`: owner, manager y contador (los roles de /inventario).
--   · `TRUNCATE` (no pasa por RLS) se le quita a `anon` y `authenticated` en las cuatro.
-- Caminos que siguen andando sin tocarlos: `delete_movement_cascade` (la llama el cajero desde Caja con clave de gerencia;
--   SECURITY DEFINER del dueño de la tabla, que salta RLS) y `complete_inventory_review` (SECURITY DEFINER, owner/manager/
--   contador). El trigger `trg_update_stock` (AFTER INSERT, invocador) corre con quien inserta: el owner conserva la
--   escritura de `ingredients`, y dentro de las funciones DEFINER corre como el dueño de la tabla.
-- No toca: `inventory_review_task` (PR 9), `recipes`/`recipe_ingredients`, el ledger nuevo `inv_*`, `cash_movements`,
--   funciones, Edge ni sagrados. No agrega `location_id` (el modelo viejo se retira en el PR 20; no se inventa acá).
-- Guarda: las policies vivas de las cuatro tablas tienen que ser EXACTAMENTE las de prod leídas el 5-dic (8 policies;
--   md5 de nombre|comando|roles|using|check, ordenadas: 9f27d04e…), con RLS prendida; si no, se para sin tocar nada.
-- Vuelta atrás exacta: scripts/sql/232_rollback.sql. Pruebas: scripts/sql/232_pruebas.py (batería y mutaciones).

-- ── 0. Guarda ────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda232$
declare
  v_md5   text;
  v_names text;
begin
  if (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
         and c.relname in ('ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices')) <> 4 then
    raise exception '232: falta alguna de las 4 tablas del libro viejo o no tiene RLS prendida: se para sin tocar nada';
  end if;
  select md5(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|'
                        || coalesce(with_check, ''), E'\n' order by tablename, policyname)),
         string_agg(tablename || '.' || policyname, ', ' order by tablename, policyname)
    into v_md5, v_names
    from pg_policies
   where schemaname = 'public' and tablename in ('ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices');
  if v_md5 is distinct from '9f27d04e3b41aa8783a5118cfe81edaf' then
    raise exception '232: las policies vivas del libro viejo no son las leídas en prod el 5-dic (hay: %): se para sin tocar nada',
      coalesce(v_names, 'ninguna');
  end if;
end
$guarda232$;

-- ── 1. ingredients ───────────────────────────────────────────────────────────────────────────────────────────
drop policy inv_read_ingredients  on public.ingredients;
drop policy inv_write_ingredients on public.ingredients;
create policy ingredients_leer_232 on public.ingredients for select to authenticated
  using (public.get_my_role() in ('owner', 'manager', 'contador'));
create policy ingredients_escribir_232 on public.ingredients for all to authenticated
  using (public.get_my_role() = 'owner') with check (public.get_my_role() = 'owner');

-- ── 2. inventory_movements ───────────────────────────────────────────────────────────────────────────────────
drop policy inv_read_mov  on public.inventory_movements;
drop policy inv_write_mov on public.inventory_movements;
create policy inv_mov_leer_232 on public.inventory_movements for select to authenticated
  using (public.get_my_role() in ('owner', 'manager', 'contador', 'cajero'));
create policy inv_mov_escribir_232 on public.inventory_movements for all to authenticated
  using (public.get_my_role() = 'owner') with check (public.get_my_role() = 'owner');

-- ── 3. supplier_item_map ─────────────────────────────────────────────────────────────────────────────────────
drop policy sim_read  on public.supplier_item_map;
drop policy sim_write on public.supplier_item_map;
create policy sim_leer_232 on public.supplier_item_map for select to authenticated
  using (public.get_my_role() in ('owner', 'manager', 'contador'));
create policy sim_escribir_232 on public.supplier_item_map for all to authenticated
  using (public.get_my_role() = 'owner') with check (public.get_my_role() = 'owner');

-- ── 4. ingredient_prices ─────────────────────────────────────────────────────────────────────────────────────
drop policy ip_read  on public.ingredient_prices;
drop policy ip_write on public.ingredient_prices;
create policy ip_leer_232 on public.ingredient_prices for select to authenticated
  using (public.get_my_role() in ('owner', 'manager', 'contador'));
create policy ip_escribir_232 on public.ingredient_prices for all to authenticated
  using (public.get_my_role() = 'owner') with check (public.get_my_role() = 'owner');

-- ── 5. TRUNCATE no pasa por RLS ──────────────────────────────────────────────────────────────────────────────
revoke truncate on public.ingredients, public.inventory_movements, public.supplier_item_map, public.ingredient_prices
  from anon, authenticated;

-- ── 6. Comprobación final (si no queda como se espera, la migración entera vuelve atrás) ──────────────────────
do $fin232$
begin
  if (select count(*) from pg_policies where schemaname = 'public'
       and tablename in ('ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices')) <> 8 then
    raise exception '232: no quedaron exactamente 8 policies en el libro viejo';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public'
              and tablename in ('ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices')
              and cmd <> 'SELECT' and (coalesce(qual, '') ~ 'cajero|manager|contador' or coalesce(with_check, '') ~ 'cajero|manager|contador')) then
    raise exception '232: alguna policy de escritura del libro viejo sigue abierta a un rol que no es owner';
  end if;
  if has_table_privilege('authenticated', 'public.inventory_movements', 'TRUNCATE') then
    raise exception '232: authenticated sigue con TRUNCATE en inventory_movements';
  end if;
end
$fin232$;
