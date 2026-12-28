-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 330 · employees por local: el encargado, solo su local; borrar por la API, nadie         ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Va DESPUÉS de la 327 y ANTES de sumar el segundo local.
--
-- Causa: el permiso de gerencia sobre employees es de cuando había un solo local y nunca miró location_id (244).
-- Qué cambia (solo permisos; ningún dato, columna, función ni disparador):
--   · Dueño: lee, agrega y cambia todo, igual que hoy.
--   · Encargado: lee, agrega y cambia solo a la gente de SUS locales, activa o no, y lee además su propia fila. No puede pasar a nadie a un local ajeno
--     ni traerlo de uno ajeno (USING mira la fila de antes; WITH CHECK, la de después). Una fila sin local es solo del dueño.
--   · Contador, cajero y el resto del personal: leen a los activos, igual que hoy, y no escriben. Cuenta inactiva: nada, igual que hoy.
--   · Borrar por la API: nadie, tampoco el dueño. La app no borra empleados: los desactiva. El canal de administración (service_role, postgres) sigue
--     pudiendo, con el rastro de la 092.
--   · anon: pierde los permisos de escritura de la tabla, que RLS ya frenaba.
-- «Sus locales» = mis_locales_estricto() (244): un encargado SIN local asignado no ve a nadie. No se usa mis_locales() (091), que a quien no tiene
-- local le da uno por defecto. Las funciones per_* (327), employee_pos_login_* (252) y el resto son SECURITY DEFINER y traen su propio control.
-- Vuelta atrás: scripts/sql/330_rollback.sql. Pruebas: scripts/sql/330_correr.sh. Sin pg_net, caja (I5), propinas ni sagrados.

begin;
set local lock_timeout = '5s';

-- ── 0. Guarda: si la base no es la que se midió, se para sin tocar nada ──
do $guarda330$
declare v text; n int;
begin
  if to_regprocedure('public.per_alta(text,uuid,text,text,date,uuid,text,text,numeric,numeric,boolean)') is null then
    raise exception '330: falta la 327. Se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.get_my_role()')) is distinct from '1273c17300496e809d2f9108f644d934'
     or (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.mis_locales_estricto()')) is distinct from '991346f6b1371c981932eed84a6a2331' then
    raise exception '330: get_my_role o mis_locales_estricto no son las esperadas. Se para sin tocar nada';
  end if;
  if not exists (select 1 from pg_class where oid = 'public.employees'::regclass and relrowsecurity)
     or exists (select 1 from unnest(array['select', 'insert', 'update', 'delete']) x where not has_table_privilege('authenticated', 'public.employees', x))
     or has_table_privilege('anon', 'public.employees', 'select') then
    raise exception '330: RLS o los permisos de employees no son los esperados. Se para sin tocar nada';
  end if;
  -- las dos políticas de hoy, y ninguna más (sin espacios, paréntesis ni «public.»: el texto depende del search_path)
  select string_agg(concat_ws('|', policyname, permissive, cmd, roles::text, regexp_replace(replace(coalesce(qual, '-'), 'public.', ''), '[\s()]', '', 'g'), coalesce(with_check, '-')), E'\n' order by policyname)
    into v from pg_policies where schemaname = 'public' and tablename = 'employees';
  if v is distinct from
       E'Owners y managers gestionan empleados|PERMISSIVE|ALL|{public}|get_my_role=ANYARRAY[''owner''::user_role,''manager''::user_role]|-\n'
    || E'Todos ven empleados activos|PERMISSIVE|SELECT|{authenticated}|is_active=trueANDget_my_roleISNOTNULL|-' then
    raise exception '330: las políticas de employees no son las esperadas. Se para sin tocar nada';
  end if;
  -- a nadie se le apaga la pantalla: todo encargado activo con su local, y toda persona activa con el suyo
  select count(*) into n from public.profiles p where p.role = 'manager' and p.is_active and not exists (select 1 from public.profile_locations l where l.profile_id = p.id);
  if n > 0 then raise exception '330: hay % encargado(s) activo(s) sin local: asignáselo antes. Se para sin tocar nada', n; end if;
  select count(*) into n from public.employees where is_active and location_id is null;
  if n > 0 then raise exception '330: hay % empleado(s) activo(s) sin local: elegíselo antes. Se para sin tocar nada', n; end if;
end $guarda330$;

-- ── 1. Lectura ──
-- El encargado sale de la regla general: si no, seguiría leyendo a los activos de cualquier local.
alter policy "Todos ven empleados activos" on public.employees
  using (is_active = true and (select public.get_my_role()) is not null and (select public.get_my_role()) <> 'manager');

drop policy "Owners y managers gestionan empleados" on public.employees;

create policy "Gerencia lee empleados" on public.employees for select to authenticated
  using ((select public.get_my_role()) = 'owner'
      or ((select public.get_my_role()) = 'manager'
          and (location_id = any ((select public.mis_locales_estricto())::text[]) or profile_id = (select auth.uid()))));

-- ── 2. Escritura ── (sin política de DELETE a propósito)
create policy "Gerencia agrega empleados" on public.employees for insert to authenticated
  with check ((select public.get_my_role()) = 'owner'
           or ((select public.get_my_role()) = 'manager' and location_id = any ((select public.mis_locales_estricto())::text[])));

create policy "Gerencia cambia empleados" on public.employees for update to authenticated
  using ((select public.get_my_role()) = 'owner'
      or ((select public.get_my_role()) = 'manager' and location_id = any ((select public.mis_locales_estricto())::text[])))
  with check ((select public.get_my_role()) = 'owner'
           or ((select public.get_my_role()) = 'manager' and location_id = any ((select public.mis_locales_estricto())::text[])));

-- ── 3. Permisos de la tabla ──
revoke delete on public.employees from authenticated;
revoke insert, update, delete on public.employees from anon;

commit;
