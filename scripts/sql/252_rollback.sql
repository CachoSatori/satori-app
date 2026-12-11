-- Vuelta atrás de la 252 (varios logins del PoS por empleado). Devuelve letra por letra `pos_mis_logins` y
-- `pos_nombres_por_login` (191), `pos_persona_clave` (194, immutable) y `club_pedidos_abiertos__nucleo` (150), comprobado
-- por md5, y borra lo nuevo: RPCs, disparador espejo, vista, tabla y bitácora.
-- Se para si hay logins ADICIONALES vigentes (sus cuentas volverían a quedar «sin empleado» y la carga del PASE se pierde)
-- salvo `set local satori.rollback_252 = 'forzar';` antes (se anota en el PASE). La bitácora se borra con la tabla:
-- antes de forzar, exportarla (select * from employee_pos_logins_bitacora) y pegarla en el PASE.
-- No toca `employees.pos_login` (el principal queda como estaba). Regla 10: si la 252 ya está en el ledger de prod, su .sql
-- se queda en main y esta vuelta atrás va como migración nueva con este cuerpo; en el mismo momento se revierte el código
-- de la app que llama a employee_pos_login_agregar / _quitar y lee pos_login_empleado.
begin;

do $g$
begin
  if to_regclass('public.employee_pos_logins') is null then
    raise exception '252 rollback: la 252 no está aplicada: no se toca nada';
  end if;
  if exists (select 1 from public.employee_pos_logins l where not l.principal and l.hasta is null)
     and coalesce(current_setting('satori.rollback_252', true), '') <> 'forzar' then
    raise exception '252 rollback: hay logins adicionales vigentes; se perderían. Decidilo y corré con satori.rollback_252 = forzar';
  end if;
end $g$;

-- ── 1. Funciones de antes (191, 194, 150) ─────────────────────────────────────────────────────────────────────
create or replace function public.pos_mis_logins()
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct btrim(e.pos_login)), array[]::text[])
  from public.employees e
  where auth.uid() is not null
    and e.profile_id = auth.uid()
    and nullif(btrim(e.pos_login), '') is not null
$$;
revoke all on function public.pos_mis_logins() from public, anon, authenticated;
grant execute on function public.pos_mis_logins() to service_role;
comment on function public.pos_mis_logins() is
  'Mig 191. Logins del PoS (employees.pos_login) del usuario actual. Interno: lo usan las funciones de ventas del PoS.';

create or replace function public.pos_nombres_por_login()
returns table (pos_login text, nombre text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select distinct on (btrim(e.pos_login)) btrim(e.pos_login) as pos_login, btrim(e.full_name) as nombre
  from public.employees e
  where public.get_my_role() in ('owner', 'manager', 'contador')
    and nullif(btrim(e.pos_login), '') is not null
    and nullif(btrim(e.full_name), '') is not null
  order by btrim(e.pos_login), e.is_active desc, e.created_at desc, e.id
$$;
revoke all on function public.pos_nombres_por_login() from public, anon;
grant execute on function public.pos_nombres_por_login() to authenticated;
comment on function public.pos_nombres_por_login() is
  'Mig 191. Login del PoS → nombre visible (solo esas dos columnas de employees). owner/manager/contador activos; el resto 0 filas.';

create or replace function public.pos_persona_clave(p_codigo text, p_dia date)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  with c as (select nullif(btrim(p_codigo), '') as cod),
  m(cod, clave, desde, hasta) as (values
    ('0909', '0909', date '2025-01-07', date '2026-05-09'),
    ('333',  '333',  date '2025-01-01', date '2025-10-22'),
    ('999',  '999',  date '2025-01-01', date '2025-07-02'),
    ('03',   '03',   date '2025-01-01', date '2026-01-18'),
    ('04',   '04',   date '2025-02-23', date '2025-05-07'),
    ('01',   '01',   null::date, null::date),
    ('235',  '01',   null::date, null::date),
    ('023',  '023',  null::date, null::date),
    ('555',  '023',  null::date, null::date),
    ('038',  '038',  null::date, null::date),
    ('266',  '038',  null::date, null::date)
  )
  select case
           when c.cod is null then null
           when m.cod is null then c.cod
           when p_dia is not null and ((m.desde is not null and p_dia < m.desde) or (m.hasta is not null and p_dia > m.hasta))
             then 'login ' || c.cod
           else m.clave
         end
  from c left join m on m.cod = c.cod
$$;
revoke all on function public.pos_persona_clave(text, date) from public, anon, authenticated;
grant execute on function public.pos_persona_clave(text, date) to service_role;
comment on function public.pos_persona_clave(text, date) is
  'Mig 194. Código del PoS → clave de persona (espejo de personasNdf.ts: alias y vigencias). Interno.';

create or replace function public.club_pedidos_abiertos__nucleo(p_location text DEFAULT NULL::text)
 RETURNS TABLE(pedido text, clave text, area text, mesa text, salonero text, total_crc numeric, pax integer, actualizado timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_rol public.user_role := public.get_my_role();
begin
  p_location := public.club_local(p_location, false);   -- LC-ML: el local sale de datos
  if v_rol is null or v_rol not in ('owner','manager','cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if not public.club_puente_fresco(p_location) then   -- CLUB-AUD-27: la caja pasa al plan B
    raise exception 'Puente sin datos: elegí la factura' using errcode = 'P0001';
  end if;
  return query
    select o.id_pedido, o.clave, nullif(upper(btrim(coalesce(o.area, ''))), ''), nullif(upper(btrim(coalesce(o.mesa, ''))), ''),
           coalesce((select e.full_name from public.employees e where e.pos_login = o.salonero_login and e.is_active limit 1), o.salonero_login),
           o.monto_estimado_crc, o.pax, o.updated_at
      from public.pos_ndf_open o
     where o.local = p_location and o.id_pedido is not null
     order by case when o.id_pedido ~ '^[0-9]+$' then lpad(o.id_pedido, 10, '0') else o.id_pedido end;
end;
$function$;
revoke all on function public.club_pedidos_abiertos__nucleo(text) from public, anon, authenticated;
grant execute on function public.club_pedidos_abiertos__nucleo(text) to service_role;

-- ── 2. Lo nuevo, en orden inverso ────────────────────────────────────────────────────────────────────────────
drop function public.employee_pos_login_quitar(uuid, text, text);
drop function public.employee_pos_login_agregar(uuid, text, text);
drop trigger trg_employee_pos_logins_sincroniza on public.employees;
drop function public.employee_pos_logins_sincroniza();
drop view public.pos_login_empleado;
drop table public.employee_pos_logins_bitacora;
drop function public._employee_pos_logins_bitacora_inmutable();
drop table public.employee_pos_logins;

-- ── 3. Verificación: los cuerpos son los de antes ────────────────────────────────────────────────────────────
do $v$
declare r record;
begin
  for r in select * from (values
    ('public.pos_mis_logins()',                    '29ee56b1aa46834b47615af9d815fa8f'),
    ('public.pos_nombres_por_login()',             'aadf9245e6e015242061b58257c1a9d2'),
    ('public.pos_persona_clave(text,date)',        '57d08a6d3e560b86443a3c72ca8171d7'),
    ('public.club_pedidos_abiertos__nucleo(text)', '02e46cd2d9f30bf9ffbb2cd80c657b59')
  ) as x(fn, esperado) loop
    if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)) is distinct from r.esperado then
      raise exception '252 rollback: % no volvió a su cuerpo de antes', r.fn;
    end if;
  end loop;
  if (select provolatile from pg_proc where oid = 'public.pos_persona_clave(text,date)'::regprocedure) <> 'i' then
    raise exception '252 rollback: pos_persona_clave no volvió a immutable';
  end if;
end $v$;

commit;
