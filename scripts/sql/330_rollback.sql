-- Vuelta atrás de la 330 (employees por local). Va como migración NUEVA (regla 10). Deja las dos políticas y los permisos exactamente como antes.
-- Ojo: vuelve a abrir la escritura y la lectura del encargado sobre todos los locales. Con el segundo local cargado, no usarla sin decisión del dueño.
begin;
set local lock_timeout = '5s';
do $r330$ begin
  if (select array_agg(policyname::text order by policyname::text collate "C") from pg_policies where schemaname = 'public' and tablename = 'employees')
     is distinct from array['Gerencia agrega empleados', 'Gerencia cambia empleados', 'Gerencia lee empleados', 'Todos ven empleados activos'] then
    raise exception 'vuelta atrás 330: las políticas de employees no son las de la 330. Se para sin tocar nada';
  end if;
end $r330$;
drop policy "Gerencia lee empleados" on public.employees;
drop policy "Gerencia agrega empleados" on public.employees;
drop policy "Gerencia cambia empleados" on public.employees;
alter policy "Todos ven empleados activos" on public.employees using (is_active = true and public.get_my_role() is not null);
create policy "Owners y managers gestionan empleados" on public.employees for all
  using (public.get_my_role() = any (array['owner'::public.user_role, 'manager'::public.user_role]));
grant delete on public.employees to authenticated;
grant insert, update, delete on public.employees to anon;
commit;
