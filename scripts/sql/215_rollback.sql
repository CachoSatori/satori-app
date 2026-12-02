-- Rollback de la 215 (datos de pago de proveedores solo owner + bitácora, AUD-277).
-- Devuelve `suppliers_op_write` LETRA POR LETRA como la dejó la 012 (md5 de cmd|roles|qual|with_check =
-- 34ced79d78f93b7b4c4bb399541396cf, el mismo que exige la guarda de la 215), saca el trigger, las funciones y las
-- tres políticas nuevas, y borra la fila 215 del ledger.
-- La bitácora: si está VACÍA se borra; si tiene filas, se CONSERVA (es el rastro de quién cambió qué) con sus
-- triggers de inmutabilidad, y se avisa. Borrarla con filas es una decisión aparte del dueño.
-- Si se corre en prod, en el mismo momento sale el .sql de main (regla 10 / satori-migraciones-y-prod §6).
begin;
drop trigger if exists trg_suppliers_guarda_pago on public.suppliers;
drop function if exists public._suppliers_guarda_pago();
drop policy if exists suppliers_op_insert on public.suppliers;
drop policy if exists suppliers_op_update on public.suppliers;
drop policy if exists suppliers_owner_delete on public.suppliers;
CREATE POLICY suppliers_op_write ON public.suppliers FOR ALL TO authenticated USING (get_my_role() IN ('owner','manager','cajero')) WITH CHECK (get_my_role() IN ('owner','manager','cajero'));
do $$
begin
  if to_regclass('public.suppliers_bitacora') is not null then
    if exists (select 1 from public.suppliers_bitacora) then
      raise notice '215 rollback: suppliers_bitacora tiene filas: se conserva (decisión aparte del dueño)';
    else
      drop table public.suppliers_bitacora;
      drop function if exists public._suppliers_bitacora_inmutable();
    end if;
  end if;
end
$$;
drop function if exists public._iban_enmascarado(text);
do $$
begin
  if (select md5(cmd || '|' || roles::text || '|' || qual || '|' || with_check) from pg_policies
       where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_op_write')
     is distinct from '34ced79d78f93b7b4c4bb399541396cf' then
    raise exception '215 rollback: suppliers_op_write no quedó letra por letra como la de la 012';
  end if;
end
$$;
delete from supabase_migrations.schema_migrations where version = '215';
commit;
