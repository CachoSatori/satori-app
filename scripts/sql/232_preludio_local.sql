-- 232_preludio_local · SOLO con `232_pruebas.py --local` (Postgres 16 armado con `local_armar_base.sh`). Corre DENTRO de la
-- transacción descartada, antes de todo. En staging NO va.
-- Deja el libro viejo de stock como estaba en PROD el 5-dic (leído en solo lectura, PASE-232 §3):
--   · las dos policies de lectura «cualquier autenticado» (`inv_read_ingredients`, `inv_read_mov`), creadas a mano en
--     prod antes del baseline: el repo no las tiene;
--   · el trigger `trg_update_stock` (AFTER INSERT, invocador) que suma `qty_delta` a `ingredients.current_stock`;
--   · los grants de tabla de Supabase (todo a anon y authenticated, incluido TRUNCATE);
--   · RLS prendida en `ingredients` e `inventory_movements` (en prod lo está; el baseline del repo no la prende);
--   · las 3 FK de `inventory_movements` (leídas en prod el 5-dic): ingrediente ON DELETE CASCADE, pago y documento ON DELETE
--     SET NULL (el baseline local no las tiene);
--   · la columna `auth.users.encrypted_password` (el shim local no la trae) para la clave de gerencia de la cascada.
grant usage on schema public, auth, extensions to anon, authenticated;
grant all on public.ingredients, public.inventory_movements, public.supplier_item_map, public.ingredient_prices
  to anon, authenticated;
grant execute on all functions in schema auth to anon, authenticated;
alter table public.ingredients enable row level security;
alter table public.inventory_movements enable row level security;
alter table auth.users add column if not exists encrypted_password text;
create policy inv_read_ingredients on public.ingredients for select using (auth.role() = 'authenticated'::text);
create policy inv_read_mov on public.inventory_movements for select using (auth.role() = 'authenticated'::text);
create or replace function public.update_ingredient_stock() returns trigger language plpgsql as $function$
BEGIN
  UPDATE public.ingredients
  SET current_stock = current_stock + NEW.qty_delta, updated_at = now()
  WHERE id = NEW.ingredient_id;
  RETURN NEW;
END;
$function$;
drop trigger if exists trg_update_stock on public.inventory_movements;
create trigger trg_update_stock after insert on public.inventory_movements for each row execute function public.update_ingredient_stock();
do $fk232$
begin
  if not exists (select 1 from pg_constraint where conname = 'inventory_movements_ingredient_id_fkey') then
    alter table public.inventory_movements add constraint inventory_movements_ingredient_id_fkey
      foreign key (ingredient_id) references public.ingredients(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'inventory_movements_cash_movement_id_fkey') then
    alter table public.inventory_movements add constraint inventory_movements_cash_movement_id_fkey
      foreign key (cash_movement_id) references public.cash_movements(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'inventory_movements_document_id_fkey') then
    alter table public.inventory_movements add constraint inventory_movements_document_id_fkey
      foreign key (document_id) references public.documents(id) on delete set null;
  end if;
end
$fk232$;
