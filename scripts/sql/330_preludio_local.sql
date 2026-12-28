-- 330_preludio_local · SOLO Postgres local armado con local_armar_base.sh. Deja employees y tip_entries como prod (catálogo leído el 28-dic):
-- prod no tiene las políticas de la 001 (se sacaron a mano antes del baseline) y sí los permisos por defecto de Supabase.
drop policy if exists todos_ven_empleados_activos       on public.employees;
drop policy if exists owner_manager_gestionan_empleados on public.employees;
drop policy if exists "Owners y managers gestionan empleados" on public.employees;
create policy "Owners y managers gestionan empleados" on public.employees for all
  using (public.get_my_role() = any (array['owner'::public.user_role, 'manager'::public.user_role]));
drop policy if exists gerencia_ve_entradas_propinas    on public.tip_entries;
drop policy if exists empleado_ve_sus_entradas         on public.tip_entries;
drop policy if exists owner_manager_gestionan_entradas on public.tip_entries;
grant usage on schema public, auth to anon, authenticated, service_role;
grant select, insert, update, delete, references, trigger on public.employees to authenticated, service_role;
grant insert, update, delete, references, trigger on public.employees to anon;
grant select, insert, update, delete on public.tip_entries, public.tip_sessions, public.profiles, public.profile_locations to authenticated, service_role;
grant insert, select on public.employee_bajas to service_role;
