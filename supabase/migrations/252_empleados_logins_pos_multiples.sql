-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 252 · Empleados: varios logins del PoS por empleado («945 y 946 son la misma persona»)       ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-252). Vía: merge → Branching.
--
-- Problema: el PoS guarda en cada cuenta el login con el que entró la persona (`pos_ndf_tickets.salonero_login`,
-- `cajero_login`). Si alguien pierde su usuario y le dan otro, sus cuentas viejas quedan «sin empleado»: hoy
-- `employees.pos_login` admite uno solo (índice único de la 062).
--
-- Qué hace:
--   1. `employee_pos_logins`: un login vigente (hasta null) pertenece a UN solo empleado (índice único). La fila
--      `principal` es espejo de `employees.pos_login`, que sigue siendo el principal (compatibilidad: la app, las Edge, el
--      Club y el historial de la 150 lo siguen leyendo). Carga: el principal de cada empleado que lo tiene. Quitar un
--      login no borra: cierra la fila (`hasta`).
--   2. `pos_login_empleado` (vista, security_invoker): LA lectura única «login vigente → empleado».
--   3. Disparador `employee_pos_logins_sincroniza` en `employees`: cuando cambia `pos_login` (lo cambia solo el owner, lo
--      exige `club_employees_pos_login_guardia` de la 150, que NO se toca) cierra la fila principal vieja y abre la nueva.
--      Si el login nuevo es un adicional vigente de OTRO empleado, se rechaza. Un empleado con adicionales no puede
--      quedar sin principal (así `employees_borrado_guardia` de la 092 sigue cubriendo a todo empleado con login).
--   4. `employee_pos_login_agregar(empleado, login, motivo)` y `employee_pos_login_quitar(...)`: owner o manager
--      activos. 3 dígitos. Rechaza un login vigente de otro empleado. A un empleado SIN principal, el login entra como
--      principal y solo lo hace el owner (misma regla de la 150). Un manager no se asigna logins a sí mismo. El principal
--      no se quita por acá (se cambia en Editar, owner). Todo queda en `employee_pos_logins_bitacora` (inmutable).
--   5. Reemplaza (R13, guarda md5 del cuerpo vivo leída en PROD y en staging el 11-dic, ledger prod 246 / staging 249):
--      · `pos_mis_logins()` 29ee56b1aa46834b47615af9d815fa8f → suma los adicionales (Mi Rendimiento y «solo lo suyo»).
--      · `pos_nombres_por_login()` aadf9245e6e015242061b58257c1a9d2 → el adicional sale con el nombre de su empleado.
--      · `pos_persona_clave(text,date)` 57d08a6d3e560b86443a3c72ca8171d7 → un adicional cuenta como el principal de su
--        empleado (una sola persona en el equipo de Mi Rendimiento y en las competencias). Pasa de immutable a stable
--        (ahora lee una tabla). Sin adicionales, devuelve lo mismo que antes para todo código.
--      · `club_pedidos_abiertos__nucleo(text)` 02e46cd2d9f30bf9ffbb2cd80c657b59 → nombre del salonero también por adicional.
--      En las cuatro, la lógica de antes va PRIMERO y el adicional solo completa: con un solo login, idéntico.
-- No toca (a propósito): `club_excepcion_segregacion` y `club_excepcion_actor` (la segregación del Club sigue con el login
--   PRINCIPAL, que cambia solo el owner: un adicional cargado por un manager no puede abrirle la puerta a resolver una
--   excepción propia; la factura de un adicional queda «sin mapa» → la resuelve el owner, como hoy) · `pos_mi_competencia`
--   (toma el principal y `pos_persona_clave` ya junta) · `employees_borrado_guardia` · propinas, `tip_*`, sagrados,
--   `cash_movements` (I5), Edge (`cierre-email`, `monthly-report` siguen con el principal: pendiente aparte, regla 2).
-- Vuelta atrás: scripts/sql/252_rollback.sql. Pruebas: scripts/sql/252_pruebas.sql (+ 252_pruebas.py, mutaciones y oráculo).

begin;

-- ── 0. Guarda (R13) ──────────────────────────────────────────────────────────────────────────────────────────
do $guarda252$
declare
  r record;
begin
  for r in select * from (values
    ('public.pos_mis_logins()',                        '29ee56b1aa46834b47615af9d815fa8f'),
    ('public.pos_nombres_por_login()',                 'aadf9245e6e015242061b58257c1a9d2'),
    ('public.pos_persona_clave(text,date)',            '57d08a6d3e560b86443a3c72ca8171d7'),
    ('public.club_pedidos_abiertos__nucleo(text)',     '02e46cd2d9f30bf9ffbb2cd80c657b59'),
    -- de las que se depende sin tocarlas (si cambiaron, la regla de este diseño puede no valer)
    ('public.club_employees_pos_login_guardia()',      '2c5179be930a3f541cd4c2f386456989'),
    ('public.employees_borrado_guardia()',             'a67524d8cb5491eb0c4a190c7165f87e')
  ) as x(fn, esperado) loop
    if to_regprocedure(r.fn) is null then
      raise exception '252: falta %: se para sin tocar nada', r.fn;
    end if;
    if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)) is distinct from r.esperado then
      raise exception '252: % no es la esperada (md5 %, se esperaba %): se para sin tocar nada',
        r.fn, (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)), r.esperado;
    end if;
  end loop;
  if to_regclass('public.employee_pos_logins') is not null or to_regclass('public.employee_pos_logins_bitacora') is not null
     or to_regclass('public.pos_login_empleado') is not null
     or to_regprocedure('public.employee_pos_login_agregar(uuid,text,text)') is not null
     or to_regprocedure('public.employee_pos_login_quitar(uuid,text,text)') is not null then
    raise exception '252: algo de la 252 ya existe: se para sin tocar nada';
  end if;
  if exists (select 1 from public.employees e where e.pos_login is not null and (e.pos_login <> btrim(e.pos_login) or e.pos_login = '')) then
    raise exception '252: hay employees.pos_login con espacios o vacío: limpiarlo antes (se para sin tocar nada)';
  end if;
end
$guarda252$;

-- ── 1. Tabla y bitácora ──────────────────────────────────────────────────────────────────────────────────────
create table public.employee_pos_logins (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  login       text not null check (login ~ '^[0-9A-Za-z]{1,10}$'),
  principal   boolean not null default false,
  desde       timestamptz not null default now(),
  hasta       timestamptz,
  creado_por  uuid,
  creado_en   timestamptz not null default now(),
  cerrado_por uuid,
  check (hasta is null or hasta >= desde)
);
comment on table public.employee_pos_logins is
  'Mig 252. Logins del PoS de cada empleado (vigente = hasta null). La fila principal es espejo de employees.pos_login. '
  'Se escribe solo por employee_pos_login_agregar / _quitar y por el disparador de employees.';
create unique index employee_pos_logins_login_vigente on public.employee_pos_logins (login) where hasta is null;
create unique index employee_pos_logins_principal_vigente on public.employee_pos_logins (employee_id) where principal and hasta is null;
create index employee_pos_logins_empleado on public.employee_pos_logins (employee_id);

alter table public.employee_pos_logins enable row level security;
revoke all on public.employee_pos_logins from public, anon, authenticated;
grant select on public.employee_pos_logins to authenticated;
-- Lo ve quien ve al empleado (la RLS de employees decide: gerencia todos, el resto los activos).
create policy employee_pos_logins_lectura on public.employee_pos_logins for select to authenticated
  using (exists (select 1 from public.employees e where e.id = employee_id));

create table public.employee_pos_logins_bitacora (
  id          bigserial primary key,
  en          timestamptz not null default now(),
  accion      text not null check (accion in ('alta', 'baja', 'principal_alta', 'principal_baja')),
  employee_id uuid not null,            -- sin FK: la historia queda aunque se borre el empleado
  login       text not null,
  actor       uuid,
  rol         text,
  motivo      text
);
comment on table public.employee_pos_logins_bitacora is 'Mig 252. Bitácora inmutable de los logins del PoS por empleado.';
alter table public.employee_pos_logins_bitacora enable row level security;
revoke all on public.employee_pos_logins_bitacora from public, anon, authenticated;
grant select on public.employee_pos_logins_bitacora to authenticated;
create policy employee_pos_logins_bitacora_lectura on public.employee_pos_logins_bitacora for select to authenticated
  using (public.get_my_role() in ('owner', 'manager'));

create function public._employee_pos_logins_bitacora_inmutable()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'La bitácora de logins del PoS no se modifica ni se borra' using errcode = '42501';
end
$$;
revoke all on function public._employee_pos_logins_bitacora_inmutable() from public, anon, authenticated;
create trigger employee_pos_logins_bitacora_inmutable before update or delete on public.employee_pos_logins_bitacora
  for each row execute function public._employee_pos_logins_bitacora_inmutable();
create trigger employee_pos_logins_bitacora_truncate before truncate on public.employee_pos_logins_bitacora
  for each statement execute function public._employee_pos_logins_bitacora_inmutable();

-- Carga: el principal de cada empleado que lo tiene (sin bitácora: es el estado de hoy, no un cambio).
insert into public.employee_pos_logins (employee_id, login, principal)
select e.id, e.pos_login, true from public.employees e where e.pos_login is not null;

-- ── 2. La lectura única login → empleado ─────────────────────────────────────────────────────────────────────
create view public.pos_login_empleado with (security_invoker = true) as
  select l.login, l.employee_id, l.principal, l.desde
  from public.employee_pos_logins l
  where l.hasta is null;
comment on view public.pos_login_empleado is
  'Mig 252. Login vigente del PoS → empleado (principal y adicionales). La única lectura de ese vínculo para las funciones.';
revoke all on public.pos_login_empleado from public, anon, authenticated;
grant select on public.pos_login_empleado to authenticated;

-- ── 3. Espejo del principal ──────────────────────────────────────────────────────────────────────────────────
create function public.employee_pos_logins_sincroniza()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_nuevo text := nullif(btrim(new.pos_login), '');
  v_viejo text;
  v_rol   text := (select p.role::text from public.profiles p where p.id = auth.uid());
begin
  if tg_op = 'UPDATE' and new.pos_login is not distinct from old.pos_login then
    return null;
  end if;
  select l.login into v_viejo from public.employee_pos_logins l
   where l.employee_id = new.id and l.principal and l.hasta is null;
  if v_viejo is not distinct from v_nuevo then
    return null;
  end if;
  if v_nuevo is null and exists (select 1 from public.employee_pos_logins l
                                  where l.employee_id = new.id and not l.principal and l.hasta is null) then
    raise exception 'Este empleado tiene logins del PoS adicionales: quitalos antes de dejarlo sin login principal'
      using errcode = 'P0001';
  end if;
  if v_viejo is not null then
    update public.employee_pos_logins set hasta = now(), cerrado_por = auth.uid()
     where employee_id = new.id and principal and hasta is null;
    insert into public.employee_pos_logins_bitacora (accion, employee_id, login, actor, rol)
    values ('principal_baja', new.id, v_viejo, auth.uid(), v_rol);
  end if;
  if v_nuevo is not null then
    if exists (select 1 from public.employee_pos_logins l where l.employee_id = new.id and l.login = v_nuevo and l.hasta is null) then
      update public.employee_pos_logins set principal = true
       where employee_id = new.id and login = v_nuevo and hasta is null;
    else
      begin
        insert into public.employee_pos_logins (employee_id, login, principal, creado_por)
        values (new.id, v_nuevo, true, auth.uid());
      exception when unique_violation then
        raise exception 'El login % ya es un login del PoS de otro empleado: quitáselo primero', v_nuevo using errcode = 'P0001';
      end;
    end if;
    insert into public.employee_pos_logins_bitacora (accion, employee_id, login, actor, rol)
    values ('principal_alta', new.id, v_nuevo, auth.uid(), v_rol);
  end if;
  return null;
end
$$;
revoke all on function public.employee_pos_logins_sincroniza() from public, anon, authenticated;
create trigger trg_employee_pos_logins_sincroniza after insert or update of pos_login on public.employees
  for each row execute function public.employee_pos_logins_sincroniza();

-- ── 4. Agregar y quitar (owner o manager) ───────────────────────────────────────────────────────────────────
create function public.employee_pos_login_agregar(p_employee_id uuid, p_login text, p_motivo text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol   text := public.get_my_role()::text;
  v_login text := btrim(coalesce(p_login, ''));
  v_emp   public.employees%rowtype;
  v_otro  uuid;
begin
  if v_rol is null or v_rol not in ('owner', 'manager') then
    raise exception 'Solo el owner o un manager asignan logins del PoS' using errcode = '42501';
  end if;
  if v_login !~ '^[0-9]{3}$' then
    raise exception 'El login del PoS son 3 dígitos (ej. 041).' using errcode = '22023';
  end if;
  select * into v_emp from public.employees e where e.id = p_employee_id for update;
  if not found then
    raise exception 'Empleado inexistente' using errcode = 'P0002';
  end if;
  if v_rol = 'manager' and v_emp.profile_id is not distinct from auth.uid() then
    raise exception 'Un manager no se asigna logins del PoS a sí mismo: lo hace otro manager o el owner' using errcode = '42501';
  end if;
  select l.employee_id into v_otro from public.employee_pos_logins l where l.login = v_login and l.hasta is null;
  if v_otro = p_employee_id then
    return jsonb_build_object('ok', true, 'ya_estaba', true);
  elsif v_otro is not null then
    raise exception 'El login % ya es de otro empleado: quitáselo primero', v_login using errcode = 'P0001';
  end if;
  if v_emp.pos_login is null then
    -- Sin principal: el login entra como principal (lo cambia solo el owner; lo exige la guardia de la 150).
    if v_rol <> 'owner' then
      raise exception 'Este empleado no tiene login principal: el principal lo carga el owner' using errcode = '42501';
    end if;
    update public.employees set pos_login = v_login where id = p_employee_id;
    return jsonb_build_object('ok', true, 'principal', true);
  end if;
  insert into public.employee_pos_logins (employee_id, login, principal, creado_por)
  values (p_employee_id, v_login, false, auth.uid());
  insert into public.employee_pos_logins_bitacora (accion, employee_id, login, actor, rol, motivo)
  values ('alta', p_employee_id, v_login, auth.uid(), v_rol, nullif(btrim(coalesce(p_motivo, '')), ''));
  return jsonb_build_object('ok', true, 'principal', false);
end
$$;
revoke all on function public.employee_pos_login_agregar(uuid, text, text) from public, anon;
grant execute on function public.employee_pos_login_agregar(uuid, text, text) to authenticated;
comment on function public.employee_pos_login_agregar(uuid, text, text) is
  'Mig 252. Agrega un login del PoS a un empleado (owner o manager; el principal, solo el owner). Con bitácora.';

create function public.employee_pos_login_quitar(p_employee_id uuid, p_login text, p_motivo text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol   text := public.get_my_role()::text;
  v_login text := btrim(coalesce(p_login, ''));
  v_fila  public.employee_pos_logins%rowtype;
begin
  if v_rol is null or v_rol not in ('owner', 'manager') then
    raise exception 'Solo el owner o un manager quitan logins del PoS' using errcode = '42501';
  end if;
  if v_rol = 'manager' and exists (select 1 from public.employees e where e.id = p_employee_id and e.profile_id = auth.uid()) then
    raise exception 'Un manager no cambia sus propios logins del PoS' using errcode = '42501';
  end if;
  select * into v_fila from public.employee_pos_logins l
   where l.employee_id = p_employee_id and l.login = v_login and l.hasta is null for update;
  if not found then
    raise exception 'Ese login no es de este empleado' using errcode = 'P0002';
  end if;
  if v_fila.principal then
    raise exception 'El login principal se cambia en Editar (solo el owner)' using errcode = 'P0001';
  end if;
  update public.employee_pos_logins set hasta = now(), cerrado_por = auth.uid() where id = v_fila.id;
  insert into public.employee_pos_logins_bitacora (accion, employee_id, login, actor, rol, motivo)
  values ('baja', p_employee_id, v_login, auth.uid(), v_rol, nullif(btrim(coalesce(p_motivo, '')), ''));
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function public.employee_pos_login_quitar(uuid, text, text) from public, anon;
grant execute on function public.employee_pos_login_quitar(uuid, text, text) to authenticated;
comment on function public.employee_pos_login_quitar(uuid, text, text) is
  'Mig 252. Quita (cierra) un login ADICIONAL del PoS de un empleado (owner o manager). Con bitácora.';

-- ── 5. Las funciones que leen el vínculo: lo de antes primero, el adicional completa ─────────────────────────
create or replace function public.pos_mis_logins()
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct x.login), array[]::text[])
  from (
    select btrim(e.pos_login) as login
    from public.employees e
    where auth.uid() is not null
      and e.profile_id = auth.uid()
      and nullif(btrim(e.pos_login), '') is not null
    union all
    select v.login   -- 252: los logins adicionales vigentes
    from public.pos_login_empleado v
    join public.employees e on e.id = v.employee_id
    where auth.uid() is not null
      and e.profile_id = auth.uid()
  ) x
$$;
revoke all on function public.pos_mis_logins() from public, anon, authenticated;
grant execute on function public.pos_mis_logins() to service_role;
comment on function public.pos_mis_logins() is
  'Mig 191 + 252. Logins del PoS del usuario actual (principal y adicionales). Interno: lo usan las funciones de ventas del PoS.';

create or replace function public.pos_nombres_por_login()
returns table (pos_login text, nombre text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select distinct on (x.pos_login) x.pos_login, x.nombre
  from (
    select btrim(e.pos_login) as pos_login, btrim(e.full_name) as nombre, 0 as orden, e.is_active, e.created_at, e.id
    from public.employees e
    where public.get_my_role() in ('owner', 'manager', 'contador')
      and nullif(btrim(e.pos_login), '') is not null
      and nullif(btrim(e.full_name), '') is not null
    union all
    select v.login, btrim(e.full_name), 1, e.is_active, e.created_at, e.id   -- 252: el adicional, con el nombre de su empleado
    from public.pos_login_empleado v
    join public.employees e on e.id = v.employee_id
    where public.get_my_role() in ('owner', 'manager', 'contador')
      and not v.principal
      and nullif(btrim(e.full_name), '') is not null
  ) x
  order by x.pos_login, x.orden, x.is_active desc, x.created_at desc, x.id
$$;
revoke all on function public.pos_nombres_por_login() from public, anon;
grant execute on function public.pos_nombres_por_login() to authenticated;
comment on function public.pos_nombres_por_login() is
  'Mig 191 + 252. Login del PoS (principal o adicional) → nombre visible. owner/manager/contador activos; el resto 0 filas.';

create or replace function public.pos_persona_clave(p_codigo text, p_dia date)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  with c0 as (select nullif(btrim(p_codigo), '') as cod0),
  c as (   -- 252: un login adicional vigente cuenta como el principal de su empleado
    select coalesce((select p.login
                       from public.pos_login_empleado a
                       join public.pos_login_empleado p on p.employee_id = a.employee_id and p.principal
                      where a.login = c0.cod0 and not a.principal
                      limit 1), c0.cod0) as cod
    from c0
  ),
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
  'Mig 194 + 252. Código del PoS → clave de persona (alias y vigencias de personasNdf.ts; un login adicional = el principal de su empleado). Interno.';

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
           coalesce((select e.full_name from public.employees e where e.pos_login = o.salonero_login and e.is_active limit 1),
                    (select e.full_name from public.pos_login_empleado v join public.employees e on e.id = v.employee_id   -- 252
                      where v.login = btrim(o.salonero_login) and not v.principal and e.is_active limit 1),
                    o.salonero_login),
           o.monto_estimado_crc, o.pax, o.updated_at
      from public.pos_ndf_open o
     where o.local = p_location and o.id_pedido is not null
     order by case when o.id_pedido ~ '^[0-9]+$' then lpad(o.id_pedido, 10, '0') else o.id_pedido end;
end;
$function$;
revoke all on function public.club_pedidos_abiertos__nucleo(text) from public, anon, authenticated;
grant execute on function public.club_pedidos_abiertos__nucleo(text) to service_role;

-- ── 6. Verificación ──────────────────────────────────────────────────────────────────────────────────────────
do $verif252$
begin
  if (select count(*) from public.employee_pos_logins) <> (select count(*) from public.employees where pos_login is not null)
     or exists (select 1 from public.employees e where e.pos_login is not null and not exists (
                  select 1 from public.pos_login_empleado v where v.employee_id = e.id and v.principal and v.login = e.pos_login)) then
    raise exception '252: la carga no dejó exactamente el principal de cada empleado';
  end if;
  if has_table_privilege('anon', 'public.employee_pos_logins', 'SELECT')
     or has_table_privilege('authenticated', 'public.employee_pos_logins', 'INSERT')
     or has_table_privilege('authenticated', 'public.employee_pos_logins', 'UPDATE')
     or has_table_privilege('authenticated', 'public.employee_pos_logins', 'DELETE')
     or has_table_privilege('authenticated', 'public.employee_pos_logins_bitacora', 'INSERT')
     or has_table_privilege('anon', 'public.pos_login_empleado', 'SELECT')
     or has_function_privilege('anon', 'public.employee_pos_login_agregar(uuid,text,text)', 'execute')
     or has_function_privilege('anon', 'public.employee_pos_login_quitar(uuid,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.pos_persona_clave(text,date)', 'execute')
     or has_function_privilege('authenticated', 'public.pos_mis_logins()', 'execute')
     or has_function_privilege('authenticated', 'public.club_pedidos_abiertos__nucleo(text)', 'execute') then
    raise exception '252: permisos abiertos de más';
  end if;
end
$verif252$;

commit;
