-- Vuelta atrás de la 257 (Proveedores PR 4: vías previstas). Borra el trigger y su función y devuelve la política
-- `suppliers_op_insert` de la 215 letra por letra (se comprueba por md5 de cmd|roles|qual|with_check).
-- No hay datos que deshacer: la 257 no escribe filas.
-- Regla 10: si la 257 ya está en el ledger de prod, su .sql se queda en main y la vuelta atrás va como migración nueva con
-- este cuerpo (y un PR que saca el .sql de main en el mismo momento solo si todavía no está en el ledger).
begin;

do $g$
begin
  if to_regprocedure('public._suppliers_via_prevista()') is null then
    raise exception '257 rollback: la 257 no está aplicada: no se toca nada';
  end if;
end $g$;

drop trigger trg_suppliers_via_prevista on public.suppliers;
drop function public._suppliers_via_prevista();
drop policy suppliers_owner_insert on public.suppliers;
create policy suppliers_op_insert on public.suppliers for insert to authenticated
  with check (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role]));

do $v$
begin
  if (select md5(cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '')) from pg_policies
       where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_op_insert')
       is distinct from '70684da4ddc1ab869ae579c412e032ea' then
    raise exception '257 rollback: la política suppliers_op_insert no quedó como la de la 215';
  end if;
end $v$;

commit;
