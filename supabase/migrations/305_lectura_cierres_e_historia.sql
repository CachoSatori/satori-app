-- 305 · Lectura por rol, paso 1 de 2: cierres del día e historia de ventas, y «mis propinas» sin leer el turno.
--
-- Decisión del dueño (21-dic): el personal ve solo lo suyo; el pozo queda para owner, manager, contador y cajero.
--   · cash_cierres_dia (cierre_read): owner, manager, contador y cajero, con la cuenta activa.
--   · ventas_hist (ventas_hist_read): owner, manager y contador, con la cuenta activa.
--   · mis_propinas(desde): lo propio de quien llama (fecha, turno, horas, propina y el tipo de cambio del turno), sin el pozo.
--     Mismas filas que hoy da la app: turnos cerrados, de sus locales, de los empleados atados a su perfil (mig 192).
-- La lectura de tip_sessions NO cambia acá: la app instalada en los teléfonos todavía la usa para la propina propia y sin esa
-- lectura mostraría cero. Se cierra en el paso 2 (scripts/sql/305_paso2_tip_sessions.sql), con la app nueva ya en los
-- teléfonos. Ninguna versión de la app pide cierres ni historia con un rol de piso: esas dos se cierran ya.
-- Sin cambios: escrituras, políticas *_por_local (RESTRICTIVE), tip_entries, datos, cash_movements (I5) y sagrados.
-- Vuelta atrás: scripts/sql/305_rollback.sql (migración nueva, regla 10). Pruebas: scripts/sql/305_pruebas.py.
begin;

do $guarda305$
declare r record;
begin
  for r in select * from (values
    ('cash_cierres_dia', 'cierre_read',      '90bdf1c2efbf8938183c5f8d74b46b13', array['cash_cierres_dia_por_local', 'cierre_read', 'cierre_write']),
    ('ventas_hist',      'ventas_hist_read', '3f2b3658e839fb83fadaac471e5d5af3', array['ventas_hist_read', 'ventas_hist_write'])
  ) as x(tabla, pol, huella, todas) loop
    if not (select c.relrowsecurity from pg_class c where c.oid = format('public.%I', r.tabla)::regclass) then
      raise exception '305: % tiene la RLS apagada: se para sin tocar nada', r.tabla;
    end if;
    if (select array_agg(p.policyname::text order by p.policyname::text collate "C") from pg_policies p
        where p.schemaname = 'public' and p.tablename = r.tabla) is distinct from r.todas then
      raise exception '305: % no tiene las políticas esperadas: se para sin tocar nada', r.tabla;
    end if;
    if (select md5(coalesce(p.qual, '') || '|' || coalesce(p.with_check, '') || '|' || p.cmd || '|' || p.permissive || '|' || p.roles::text)
        from pg_policies p where p.schemaname = 'public' and p.tablename = r.tabla and p.policyname = r.pol) is distinct from r.huella then
      raise exception '305: la política % no es la esperada: se para sin tocar nada', r.pol;
    end if;
  end loop;
  if to_regprocedure('public.propinas_mis_empleados()') is null or to_regprocedure('public.mis_locales()') is null then
    raise exception '305: falta propinas_mis_empleados() o mis_locales(): se para sin tocar nada';
  end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'mis_propinas') then
    raise exception '305: mis_propinas ya existe: se para sin tocar nada';
  end if;
end
$guarda305$;

create function public.mis_propinas(p_desde date)
returns table (session_date date, shift_type text, employee_id uuid, hours_worked numeric, payout_crc numeric,
               tip_amount_crc numeric, tip_amount_usd numeric, exchange_rate numeric)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.session_date, s.shift_type::text, e.employee_id, e.hours_worked, e.payout_crc,
         e.tip_amount_crc, e.tip_amount_usd, s.exchange_rate
  from public.tip_entries e
  join public.tip_sessions s on s.id = e.session_id
  where e.employee_id = any ((select public.propinas_mis_empleados())::uuid[])
    and s.location_id = any ((select public.mis_locales())::text[])
    and s.status = 'closed'
    and s.session_date >= coalesce(p_desde, '-infinity'::date)
  order by s.session_date desc, s.shift_type
$$;
revoke all on function public.mis_propinas(date) from public, anon;
grant execute on function public.mis_propinas(date) to authenticated, service_role;
comment on function public.mis_propinas(date) is
  '305: la propina de quien llama en los turnos cerrados desde p_desde. Sin montos del turno ni de otras personas; cuenta inactiva, vacío.';

drop policy cierre_read on public.cash_cierres_dia;
create policy cierre_read on public.cash_cierres_dia
  for select to authenticated
  using ((select public.get_my_role()) = any (array['owner', 'manager', 'contador', 'cajero']::public.user_role[]));

drop policy ventas_hist_read on public.ventas_hist;
create policy ventas_hist_read on public.ventas_hist
  for select to authenticated
  using ((select public.get_my_role()) = any (array['owner', 'manager', 'contador']::public.user_role[]));

commit;
