-- 215_preludio_local · SOLO Postgres 16 LOCAL (R38): deja `public.suppliers` como está en PROD (leído en solo lectura el
-- 2-dic, ledger 212). Las migraciones del árbol no la reproducen: prod tiene columnas y políticas creadas a mano antes
-- del baseline. Nunca contra staging ni prod.
--   · columnas moneda, ciclo_pago, metodo_pago, cuenta_iban (con los defaults de prod);
--   · políticas: solo «Managers y owners ven proveedores» (SELECT owner/manager/cajero), suppliers_contador_select,
--     suppliers_op_write y suppliers_proveedor_select; las dos de la 001 que prod no tiene, afuera;
--   · el trigger de updated_at se llama trg_suppliers_updated_at.
alter table public.suppliers
  add column if not exists moneda text default 'CRC',
  add column if not exists ciclo_pago text default 'Semanal',
  add column if not exists metodo_pago text default 'Efectivo',
  add column if not exists cuenta_iban text default '';
drop policy if exists gerencia_ve_proveedores on public.suppliers;
drop policy if exists owner_manager_gestionan_proveedores on public.suppliers;
drop policy if exists "Managers y owners ven proveedores" on public.suppliers;
create policy "Managers y owners ven proveedores" on public.suppliers for select
  using (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role]));
do $$
begin
  if exists (select 1 from pg_trigger where tgrelid = 'public.suppliers'::regclass and tgname = 'suppliers_updated_at') then
    alter trigger suppliers_updated_at on public.suppliers rename to trg_suppliers_updated_at;
  end if;
end
$$;
-- grants de tabla como en prod (authenticated: select, insert, update, delete; la RLS decide)
grant select, insert, update, delete on public.suppliers to authenticated;
