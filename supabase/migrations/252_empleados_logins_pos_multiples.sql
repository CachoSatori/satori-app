-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 252 · Empleados: varios logins del PoS por empleado, únicos POR LOCAL                         ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-252). Vía: merge → Branching.
--
-- Problema: el PoS guarda en cada cuenta el login con el que entró la persona (`pos_ndf_tickets.salonero_login`,
-- `cajero_login`). Si alguien pierde su usuario y le dan otro, sus cuentas viejas quedan «sin empleado»: hoy
-- `employees.pos_login` admite uno solo, y además es único en TODA la base (índice de la 062), aunque cada local tiene
-- su propio PoS con sus propios logins.
--
-- Decisiones del dueño (11-dic):
--   D1. Los logins ADICIONALES los asigna el owner, o un manager SOLO a empleados de SU local (el del empleado). El
--       manager no toca sus propios logins. El principal (`employees.pos_login`) sigue siendo solo del owner (150).
--   D2. El login es único POR LOCAL (local + login), no global. Ningún lado usa un local por defecto: todo lo que busca
--       un empleado por login filtra también por el local de la factura.
--
-- Qué hace:
--   1. `_empleado_local(empleado)`: el local de un empleado = `employees.location_id`; si está vacío, el único local de
--      su perfil (`profile_locations`); si no hay uno solo, ninguno (misma regla que la 244, sin elegir uno).
--   2. `employee_pos_logins` (local, login, empleado): un login vigente (hasta null) pertenece a UN empleado POR LOCAL
--      (índice único local + login). La fila `principal` es espejo de `employees.pos_login`. Carga: el principal de cada
--      empleado, en el local del empleado; si el empleado no tiene local (inactivos viejos), en el único local donde ese
--      login facturó. Si alguno no tiene local por ninguno de los dos caminos, se para sin tocar nada.
--   3. Se borra el índice único GLOBAL `employees_pos_login_key` (062): la unicidad pasa a la tabla, por local.
--   4. `pos_login_empleado` (vista, security_invoker): LA lectura única «local + login vigente → empleado».
--   5. Disparador en `employees` (pos_login y location_id): el principal abre su fila en el local del empleado (sin
--      local: se rechaza) y se rechaza si ese login ya es de otro empleado EN ESE LOCAL. Un empleado con adicionales no
--      queda sin principal. No se cambia de local a un empleado con logins vigentes de otro local.
--   6. `employee_pos_login_agregar` / `_quitar`: owner, o manager con el local del empleado entre los suyos
--      (`puede_ver_local_estricto`, 244). Bitácora inmutable.
--   7. Lecturas, todas por local (reemplazo con guarda md5, R13; cuerpos leídos en PROD y staging el 11-dic):
--      · nuevas: `pos_mis_logins_locales()` (mis logins con su local), `pos_persona_clave(código, día, local)` (un
--        adicional cuenta como el principal de su empleado EN ESE local; el alias histórico sigue en la de 2 argumentos,
--        que no se toca) y `pos_nombres_por_login(local)`.
--      · reemplazadas: `pos_rend_base`, `pos_rend_productos`, `pos_rend_yo`, `pos_mi_competencia` (194),
--        `pos_ventas_tickets_rango`, `pos_ventas_lineas` (191), `club_pedidos_abiertos__nucleo`,
--        `club_excepcion_actor`, `club_excepcion_segregacion` (150; la segregación sigue con el PRINCIPAL, ahora del
--        local de la excepción).
--      · borradas (globales, ya sin llamadas): `pos_mis_logins()` y `pos_nombres_por_login()` (191).
--      Con un login por empleado y todo en un local, los números dan idénticos (medido en staging, 90 días: PASE-252).
--      `pos_rend_productos` calcula la clave una vez por factura (no por línea): mismo resultado, sin pagar la búsqueda
--      del adicional en cada línea (P2: 400 días ≈ lo de antes).
-- No toca: propinas, `tip_*`, sagrados, `cash_movements` (I5), `club_employees_pos_login_guardia` (150),
--   `employees_borrado_guardia` (092), `mis_locales` (091), `pos_persona_clave(text,date)` (194).
-- Vuelta atrás: scripts/sql/252_rollback.sql. Pruebas: scripts/sql/252_pruebas.sql (oráculo, multi-local, permisos y 9 mutaciones).

begin;

-- ── 0. Guarda (R13) ──────────────────────────────────────────────────────────────────────────────────────────
do $guarda252$
declare
  r record;
begin
  for r in select * from (values
    ('public.pos_mis_logins()',                                  '29ee56b1aa46834b47615af9d815fa8f'),
    ('public.pos_nombres_por_login()',                           'aadf9245e6e015242061b58257c1a9d2'),
    ('public.pos_rend_base(text,date,date)',                     '74dbd4977782018cbd5554ca21022823'),
    ('public.pos_rend_productos(text,date,date)',                '661de21ed77d8dc907cba46ce4e0ba74'),
    ('public.pos_rend_yo(text)',                                 'bd81b95de4bc67a7c4712c7d3830f216'),
    ('public.pos_mi_competencia(text,text)',                     'a184e83264bf7a85e416eb33713ad8e7'),
    ('public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)', 'c05063fa98bdbcda148ec3caa895db54'),
    ('public.pos_ventas_lineas(uuid[],integer,integer)',         '45c9b378826697f568295a91123429b0'),
    ('public.club_pedidos_abiertos__nucleo(text)',               '02e46cd2d9f30bf9ffbb2cd80c657b59'),
    ('public.club_excepcion_actor(text,text,text)',              '02b16fe8390bdf7094b4ac7e7e476a48'),
    ('public.club_excepcion_segregacion(text,text,text,user_role)', '13a79c370d51c978ba67e30cc0753a38'),
    -- de las que se depende sin tocarlas
    ('public.pos_persona_clave(text,date)',                      '57d08a6d3e560b86443a3c72ca8171d7'),
    ('public.club_employees_pos_login_guardia()',                '2c5179be930a3f541cd4c2f386456989'),
    ('public.employees_borrado_guardia()',                       'a67524d8cb5491eb0c4a190c7165f87e'),
    ('public.puede_ver_local_estricto(text)',                    '0fe18cdc6d47aa89509ef8b2e5d72307'),
    ('public.mis_locales_estricto()',                            '991346f6b1371c981932eed84a6a2331')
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
     or to_regprocedure('public._empleado_local(uuid)') is not null
     or to_regprocedure('public.pos_mis_logins_locales()') is not null
     or to_regprocedure('public.pos_persona_clave(text,date,text)') is not null
     or to_regprocedure('public.pos_nombres_por_login(text)') is not null
     or to_regprocedure('public.employee_pos_login_agregar(uuid,text,text)') is not null
     or to_regprocedure('public.employee_pos_login_quitar(uuid,text,text)') is not null then
    raise exception '252: algo de la 252 ya existe: se para sin tocar nada';
  end if;
  if (select indexdef from pg_indexes where schemaname = 'public' and indexname = 'employees_pos_login_key') is distinct from
     'CREATE UNIQUE INDEX employees_pos_login_key ON public.employees USING btree (pos_login) WHERE (pos_login IS NOT NULL)' then
    raise exception '252: el índice único de employees.pos_login (062) no es el esperado: se para sin tocar nada';
  end if;
  if to_regclass('public.employees') is null
     or (select data_type from information_schema.columns
          where table_schema = 'public' and table_name = 'employees' and column_name = 'location_id') is distinct from 'text' then
    raise exception '252: falta employees.location_id (244): se para sin tocar nada';
  end if;
  if exists (select 1 from public.employees e where e.pos_login is not null and (e.pos_login <> btrim(e.pos_login) or e.pos_login = '')) then
    raise exception '252: hay employees.pos_login con espacios o vacío: limpiarlo antes (se para sin tocar nada)';
  end if;
end
$guarda252$;

-- ── 1. El local de un empleado ───────────────────────────────────────────────────────────────────────────────
create function public._empleado_local(p_employee_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(e.location_id,
                  (select min(pl.location_id) from public.profile_locations pl
                    where e.profile_id is not null and pl.profile_id = e.profile_id
                   having count(*) = 1))
  from public.employees e
  where e.id = p_employee_id
$$;
revoke all on function public._empleado_local(uuid) from public, anon, authenticated;
comment on function public._empleado_local(uuid) is
  'Mig 252. Local de un empleado: employees.location_id; si está vacío, el ÚNICO local de su perfil; si no, null (sin local por defecto). Interno.';

-- ── 2. Tabla y bitácora ──────────────────────────────────────────────────────────────────────────────────────
create table public.employee_pos_logins (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  location_id text not null references public.locations(id),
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
  'Mig 252. Logins del PoS de cada empleado, por local (vigente = hasta null; único por local + login). La fila principal '
  'es espejo de employees.pos_login. Se escribe solo por employee_pos_login_agregar / _quitar y por el disparador de employees.';
create unique index employee_pos_logins_local_login_vigente on public.employee_pos_logins (location_id, login) where hasta is null;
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
  location_id text not null,
  login       text not null,
  actor       uuid,
  rol         text,
  motivo      text
);
comment on table public.employee_pos_logins_bitacora is 'Mig 252. Bitácora inmutable de los logins del PoS por empleado y local.';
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

-- Carga: el principal de cada empleado que lo tiene, en su local. Sin local (inactivos viejos): el ÚNICO local donde ese
-- login facturó. Sin bitácora: es el estado de hoy, no un cambio. Si a alguno no se le encuentra local, se para.
do $carga252$
declare v_n int;
begin
  create temp table _carga252 on commit drop as
  select e.id as employee_id, e.pos_login as login,
         coalesce(public._empleado_local(e.id),
                  (select min(x.local) from (
                     select t.local from public.pos_ndf_tickets t where btrim(t.salonero_login) = e.pos_login
                     union
                     select t.local from public.pos_ndf_tickets t where btrim(t.cajero_login) = e.pos_login) x
                   having count(*) = 1)) as location_id
  from public.employees e
  where e.pos_login is not null;
  select count(*) into v_n from _carga252 where location_id is null;
  if v_n > 0 then
    raise exception '252: % empleado(s) con login del PoS sin local (ni en la ficha, ni en su perfil, ni por sus facturas): '
      'asignales el local antes (se para sin tocar nada)', v_n;
  end if;
  insert into public.employee_pos_logins (employee_id, location_id, login, principal)
  select c.employee_id, c.location_id, c.login, true from _carga252 c;
end
$carga252$;

-- La unicidad pasa a ser por local: fuera el índice GLOBAL de la 062.
drop index public.employees_pos_login_key;

-- ── 3. La lectura única local + login → empleado ─────────────────────────────────────────────────────────────
create view public.pos_login_empleado with (security_invoker = true) as
  select l.location_id, l.login, l.employee_id, l.principal, l.desde
  from public.employee_pos_logins l
  where l.hasta is null;
comment on view public.pos_login_empleado is
  'Mig 252. Login vigente del PoS (por local) → empleado (principal y adicionales). La única lectura de ese vínculo.';
revoke all on public.pos_login_empleado from public, anon, authenticated;
grant select on public.pos_login_empleado to authenticated;

-- ── 4. Espejo del principal y local del empleado ────────────────────────────────────────────────────────────
create function public.employee_pos_logins_sincroniza()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_nuevo  text := nullif(btrim(new.pos_login), '');
  v_local  text;
  v_rol    text := (select p.role::text from public.profiles p where p.id = auth.uid());
  v_cambia_login boolean := tg_op = 'INSERT' or new.pos_login is distinct from old.pos_login;
  v_cambia_local boolean := tg_op = 'UPDATE' and new.location_id is distinct from old.location_id;
  r public.employee_pos_logins%rowtype;
begin
  if not v_cambia_login and not v_cambia_local then
    return null;
  end if;
  v_local := public._empleado_local(new.id);
  if v_cambia_login then
    select * into r from public.employee_pos_logins l where l.employee_id = new.id and l.principal and l.hasta is null;
    if r.id is not null and r.login is not distinct from v_nuevo and r.location_id is not distinct from v_local then
      v_cambia_login := false;   -- nada cambió de verdad
    end if;
  end if;
  if v_cambia_login then
    if v_nuevo is null and exists (select 1 from public.employee_pos_logins l
                                    where l.employee_id = new.id and not l.principal and l.hasta is null) then
      raise exception 'Este empleado tiene logins del PoS adicionales: quitalos antes de dejarlo sin login principal'
        using errcode = 'P0001';
    end if;
    if v_nuevo is not null and v_local is null then
      raise exception 'Para cargarle un login del PoS, el empleado necesita su local: elegilo en la ficha'
        using errcode = 'P0001';
    end if;
    if r.id is not null then
      update public.employee_pos_logins set hasta = now(), cerrado_por = auth.uid() where id = r.id;
      insert into public.employee_pos_logins_bitacora (accion, employee_id, location_id, login, actor, rol)
      values ('principal_baja', new.id, r.location_id, r.login, auth.uid(), v_rol);
    end if;
    if v_nuevo is not null then
      if exists (select 1 from public.employee_pos_logins l
                  where l.employee_id = new.id and l.location_id = v_local and l.login = v_nuevo and l.hasta is null) then
        update public.employee_pos_logins set principal = true
         where employee_id = new.id and location_id = v_local and login = v_nuevo and hasta is null;
      else
        begin
          insert into public.employee_pos_logins (employee_id, location_id, login, principal, creado_por)
          values (new.id, v_local, v_nuevo, true, auth.uid());
        exception when unique_violation then
          raise exception 'El login % ya es de otro empleado en este local: quitáselo primero', v_nuevo using errcode = 'P0001';
        end;
      end if;
      insert into public.employee_pos_logins_bitacora (accion, employee_id, location_id, login, actor, rol)
      values ('principal_alta', new.id, v_local, v_nuevo, auth.uid(), v_rol);
    end if;
  end if;
  -- Un login es del PoS de UN local: no se cambia de local a quien tiene logins vigentes de otro.
  if exists (select 1 from public.employee_pos_logins l
              where l.employee_id = new.id and l.hasta is null and l.location_id is distinct from v_local) then
    raise exception 'Este empleado tiene logins del PoS de otro local: quitáselos antes de cambiarlo de local'
      using errcode = 'P0001';
  end if;
  return null;
end
$$;
revoke all on function public.employee_pos_logins_sincroniza() from public, anon, authenticated;
create trigger trg_employee_pos_logins_sincroniza after insert or update of pos_login, location_id on public.employees
  for each row execute function public.employee_pos_logins_sincroniza();

-- ── 5. Agregar y quitar (owner, o manager del local del empleado) ───────────────────────────────────────────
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
  v_local text;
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
  v_local := public._empleado_local(p_employee_id);
  if v_rol = 'manager' then
    if v_local is null or not public.puede_ver_local_estricto(v_local) then   -- D1: solo empleados de SU local
      raise exception 'Un manager asigna logins del PoS solo a empleados de su local' using errcode = '42501';
    end if;
    if v_emp.profile_id is not distinct from auth.uid() then
      raise exception 'Un manager no se asigna logins del PoS a sí mismo: lo hace otro manager o el owner' using errcode = '42501';
    end if;
  end if;
  if v_local is null then
    raise exception 'El empleado no tiene local: elegilo en la ficha antes de cargarle logins del PoS' using errcode = 'P0001';
  end if;
  select l.employee_id into v_otro from public.employee_pos_logins l
   where l.location_id = v_local and l.login = v_login and l.hasta is null;
  if v_otro = p_employee_id then
    return jsonb_build_object('ok', true, 'ya_estaba', true);
  elsif v_otro is not null then
    raise exception 'El login % ya es de otro empleado en este local: quitáselo primero', v_login using errcode = 'P0001';
  end if;
  if v_emp.pos_login is null then
    -- Sin principal: el login entra como principal (lo cambia solo el owner; lo exige la guardia de la 150).
    if v_rol <> 'owner' then
      raise exception 'Este empleado no tiene login principal: el principal lo carga el owner' using errcode = '42501';
    end if;
    update public.employees set pos_login = v_login where id = p_employee_id;
    return jsonb_build_object('ok', true, 'principal', true);
  end if;
  insert into public.employee_pos_logins (employee_id, location_id, login, principal, creado_por)
  values (p_employee_id, v_local, v_login, false, auth.uid());
  insert into public.employee_pos_logins_bitacora (accion, employee_id, location_id, login, actor, rol, motivo)
  values ('alta', p_employee_id, v_local, v_login, auth.uid(), v_rol, nullif(btrim(coalesce(p_motivo, '')), ''));
  return jsonb_build_object('ok', true, 'principal', false);
end
$$;
revoke all on function public.employee_pos_login_agregar(uuid, text, text) from public, anon;
grant execute on function public.employee_pos_login_agregar(uuid, text, text) to authenticated;
comment on function public.employee_pos_login_agregar(uuid, text, text) is
  'Mig 252. Agrega un login del PoS a un empleado, en su local (owner; manager solo de su local y no a sí mismo; el principal, solo el owner). Con bitácora.';

create function public.employee_pos_login_quitar(p_employee_id uuid, p_login text, p_motivo text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol   text := public.get_my_role()::text;
  v_login text := btrim(coalesce(p_login, ''));
  v_local text;
  v_fila  public.employee_pos_logins%rowtype;
begin
  if v_rol is null or v_rol not in ('owner', 'manager') then
    raise exception 'Solo el owner o un manager quitan logins del PoS' using errcode = '42501';
  end if;
  if v_rol = 'manager' then
    v_local := public._empleado_local(p_employee_id);
    if v_local is null or not public.puede_ver_local_estricto(v_local) then   -- D1: solo empleados de SU local
      raise exception 'Un manager quita logins del PoS solo a empleados de su local' using errcode = '42501';
    end if;
    if exists (select 1 from public.employees e where e.id = p_employee_id and e.profile_id = auth.uid()) then
      raise exception 'Un manager no cambia sus propios logins del PoS' using errcode = '42501';
    end if;
  end if;
  select * into v_fila from public.employee_pos_logins l
   where l.employee_id = p_employee_id and l.login = v_login and l.hasta is null for update;
  if not found then
    raise exception 'Ese login no es de este empleado' using errcode = 'P0002';
  end if;
  if v_rol = 'manager' and not public.puede_ver_local_estricto(v_fila.location_id) then
    raise exception 'Un manager quita logins del PoS solo de su local' using errcode = '42501';
  end if;
  if v_fila.principal then
    raise exception 'El login principal se cambia en Editar (solo el owner)' using errcode = 'P0001';
  end if;
  update public.employee_pos_logins set hasta = now(), cerrado_por = auth.uid() where id = v_fila.id;
  insert into public.employee_pos_logins_bitacora (accion, employee_id, location_id, login, actor, rol, motivo)
  values ('baja', p_employee_id, v_fila.location_id, v_login, auth.uid(), v_rol, nullif(btrim(coalesce(p_motivo, '')), ''));
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function public.employee_pos_login_quitar(uuid, text, text) from public, anon;
grant execute on function public.employee_pos_login_quitar(uuid, text, text) to authenticated;
comment on function public.employee_pos_login_quitar(uuid, text, text) is
  'Mig 252. Quita (cierra) un login ADICIONAL del PoS de un empleado (owner; manager solo de su local y no los suyos). Con bitácora.';

-- ── 6. Lecturas nuevas, por local ────────────────────────────────────────────────────────────────────────────
create function public.pos_mis_logins_locales()
returns table (location_id text, login text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select distinct v.location_id, v.login
  from public.pos_login_empleado v
  join public.employees e on e.id = v.employee_id
  where auth.uid() is not null
    and e.profile_id = auth.uid()
$$;
revoke all on function public.pos_mis_logins_locales() from public, anon, authenticated;
grant execute on function public.pos_mis_logins_locales() to service_role;
comment on function public.pos_mis_logins_locales() is
  'Mig 252. Logins vigentes del PoS del usuario actual, con su local (principal y adicionales). Interno: ventas del PoS y Mi Rendimiento.';

create function public.pos_persona_clave(p_codigo text, p_dia date, p_local text)
returns text
language plpgsql   -- plpgsql: guarda el plan entre llamadas (va una vez por factura en pos_rend_base / _productos)
stable
set search_path = public, pg_temp
as $$
declare v_principal text;
begin
  -- Un login ADICIONAL vigente en ESE local cuenta como el principal de su empleado; después, el alias histórico de
  -- siempre (pos_persona_clave de 2 argumentos, 194). Sin adicionales, da lo mismo que la de 2 argumentos.
  select p.login into v_principal
    from public.pos_login_empleado a
    join public.pos_login_empleado p
      on p.employee_id = a.employee_id and p.principal and p.location_id = a.location_id
   where a.location_id = p_local and a.login = nullif(btrim(p_codigo), '') and not a.principal
   limit 1;
  return public.pos_persona_clave(coalesce(v_principal, p_codigo), p_dia);
end
$$;
revoke all on function public.pos_persona_clave(text, date, text) from public, anon, authenticated;
grant execute on function public.pos_persona_clave(text, date, text) to service_role;
comment on function public.pos_persona_clave(text, date, text) is
  'Mig 252. Código del PoS en un local → clave de persona (un adicional = el principal de su empleado en ese local; luego el alias de la 194). Interno.';

create function public.pos_nombres_por_login(p_local text)
returns table (pos_login text, nombre text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select distinct on (v.login) v.login as pos_login, btrim(e.full_name) as nombre
  from public.pos_login_empleado v
  join public.employees e on e.id = v.employee_id
  where public.get_my_role() in ('owner', 'manager', 'contador')
    and v.location_id = p_local
    and nullif(btrim(e.full_name), '') is not null
  order by v.login, v.principal desc, e.is_active desc, e.created_at desc, e.id
$$;
revoke all on function public.pos_nombres_por_login(text) from public, anon;
grant execute on function public.pos_nombres_por_login(text) to authenticated;
comment on function public.pos_nombres_por_login(text) is
  'Mig 191 + 252. Login del PoS (principal o adicional) de UN local → nombre visible. owner/manager/contador activos; el resto 0 filas.';

-- ── 7. Las que buscaban un empleado por login: ahora por local (lo demás, letra por letra igual) ─────────────
create or replace function public.pos_rend_base(p_local text, p_desde date, p_hasta date)
returns table (
  clave      text,      -- persona (mesero) o balde de caja
  es_mesero  boolean,
  dia        date,
  total      numeric,   -- neta, redondeada por clave-día (como armarDia)
  delivery   numeric,
  pax        numeric,
  com        numeric,
  beb        numeric,
  icom       numeric,
  ibeb       numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with tk as (
    select t.id,
           (t.fecha_registra at time zone 'America/Costa_Rica')::date as dia,
           t.canal, t.registrado_por, t.cajero_login, t.valor_servido_crc,
           case when coalesce(t.pax_articulo, 0) > 0 then t.pax_articulo else coalesce(t.pax, 0) end as pax,
           (t.registrado_por = 'salonero' and t.salonero_login is not null
              and coalesce(nullif(btrim(t.salonero_login), ''), '') not in ('02', '002')) as es_mesero,
           t.salonero_login
    from public.pos_ndf_tickets t
    where t.local = p_local
      and t.estado = 'C'
      and t.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica')
      and t.fecha_registra <  ((p_hasta + 1)::timestamp at time zone 'America/Costa_Rica')
  ),
  lt as (
    select l.ticket_id,
           count(*) as n,
           coalesce(sum(l.monto) filter (where l.familia is null or l.familia not in (6, 17, 20)), 0) as neta,
           coalesce(sum(l.monto) filter (where l.familia in (2, 3, 4, 13, 16, 29)
                     and upper(btrim(coalesce(l.nombre, l.codigo_producto, ''))) not in ('', 'PAX')), 0) as com,
           coalesce(sum(l.monto) filter (where l.familia = 5
                     and upper(btrim(coalesce(l.nombre, l.codigo_producto, ''))) not in ('', 'PAX')), 0) as beb,
           coalesce(sum(floor(coalesce(l.cantidad, 0) + 0.5)) filter (where l.familia in (2, 3, 4, 13, 16, 29)
                     and upper(btrim(coalesce(l.nombre, l.codigo_producto, ''))) not in ('', 'PAX')), 0) as icom,
           coalesce(sum(floor(coalesce(l.cantidad, 0) + 0.5)) filter (where l.familia = 5
                     and upper(btrim(coalesce(l.nombre, l.codigo_producto, ''))) not in ('', 'PAX')), 0) as ibeb
    from public.pos_ndf_ticket_lines l
    join tk on tk.id = l.ticket_id
    group by l.ticket_id
  ),
  f as (
    select tk.dia, tk.es_mesero, tk.pax,
           case when tk.es_mesero then coalesce(public.pos_persona_clave(tk.salonero_login, tk.dia, p_local), '')
                when tk.registrado_por = 'cajero' and tk.canal = 'salon' then '~caja salon'
                when tk.registrado_por = 'cajero' then case when tk.cajero_login = '222' then '~caja tarde' else '~caja manana' end
                when tk.registrado_por = 'sin_pedido' and tk.canal = 'salon' then '~salon sin mesero'
                else '~sistema y otros' end as clave,
           case when coalesce(lt.n, 0) > 0 then lt.neta else coalesce(tk.valor_servido_crc, 0) end as neta,
           tk.canal = 'delivery' as es_delivery,
           coalesce(lt.com, 0) as com, coalesce(lt.beb, 0) as beb, coalesce(lt.icom, 0) as icom, coalesce(lt.ibeb, 0) as ibeb
    from tk left join lt on lt.ticket_id = tk.id
  )
  select f.clave, f.es_mesero, f.dia,
         floor(sum(f.neta) + 0.5),
         floor(coalesce(sum(f.neta) filter (where f.es_delivery), 0) + 0.5),
         sum(f.pax),
         floor(sum(f.com) + 0.5), floor(sum(f.beb) + 0.5),
         sum(f.icom), sum(f.ibeb)
  from f
  group by f.clave, f.es_mesero, f.dia
$$;

create or replace function public.pos_rend_productos(p_local text, p_desde date, p_hasta date)
returns table (clave text, prod text, q numeric)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with tk as materialized (   -- 252: la clave se calcula una vez por factura (y por local), no por línea
    select t.id, public.pos_persona_clave(t.salonero_login, (t.fecha_registra at time zone 'America/Costa_Rica')::date, p_local) as clave
    from public.pos_ndf_tickets t
    where t.local = p_local
      and t.estado = 'C'
      and t.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica')
      and t.fecha_registra <  ((p_hasta + 1)::timestamp at time zone 'America/Costa_Rica')
      and t.registrado_por = 'salonero' and t.salonero_login is not null
      and coalesce(nullif(btrim(t.salonero_login), ''), '') not in ('02', '002')
  )
  select tk.clave,
         upper(btrim(coalesce(l.nombre, l.codigo_producto, ''))),
         sum(floor(coalesce(l.cantidad, 0) + 0.5))
  from tk
  join public.pos_ndf_ticket_lines l on l.ticket_id = tk.id
  where l.familia in (2, 3, 4, 5, 13, 16, 29)
    and upper(btrim(coalesce(l.nombre, l.codigo_producto, ''))) not in ('', 'PAX')
  group by 1, 2
$$;

create or replace function public.pos_rend_yo(p_local text)
returns text[]
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public.get_my_role();
  v_claves text[];
begin
  if v_rol is null or v_rol not in ('owner', 'contador', 'manager', 'salonero', 'barman', 'barback', 'runner', 'cocina') then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  -- manager y personal: solo sus locales (`mis_locales()`, 091: sin asignación = santa-teresa). owner/contador: todos.
  if v_rol not in ('owner', 'contador') and not (p_local = any (public.mis_locales())) then
    raise exception 'sin permiso para ese local' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct public.pos_persona_clave(x.login, null, p_local)), array[]::text[])
    into v_claves
  from public.pos_mis_logins_locales() x
  where x.location_id = p_local;   -- 252: solo mis logins de ESTE local
  if v_rol in ('salonero', 'barman', 'barback', 'runner', 'cocina') and cardinality(v_claves) = 0 then
    raise exception 'sin login del PoS' using errcode = '42501';
  end if;
  return v_claves;
end
$$;

create or replace function public.pos_mi_competencia(p_local text, p_comp text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  k_min constant integer := 4;
  v_yo text[];
  v_c jsonb;
  v_desde date;
  v_hasta date;
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_out jsonb;
begin
  v_yo := public.pos_rend_yo(p_local);
  select c.data into v_c from public.ventas_comps c where c.data->>'id' = p_comp order by c.created_at desc limit 1;
  if v_c is null then
    return jsonb_build_object('participa', false, 'motivo', 'no_existe');
  end if;
  v_desde := (v_c->>'inicio')::date;
  v_hasta := least((v_c->>'fin')::date, v_hoy);
  if v_hasta < v_desde or v_hasta - v_desde > 400 then
    return jsonb_build_object('participa', false, 'motivo', 'sin_dias');
  end if;

  with
  parts as (
    select distinct btrim(p) as nombre from jsonb_array_elements_text(coalesce(v_c->'parts', '[]'::jsonb)) p
    where nullif(btrim(p), '') is not null
  ),
  claves as (   -- participante → claves de persona (por los logins de los empleados con ese nombre)
    select pa.nombre, public.pos_persona_clave(v.login, null, p_local) as clave
    from parts pa
    join public.employees e on btrim(e.full_name) = pa.nombre
    join public.pos_login_empleado v on v.employee_id = e.id and v.principal and v.location_id = p_local   -- 252: su principal en ESTE local
  ),
  prods as (
    select upper(btrim(x->>'name')) as prod, coalesce((x->>'pts')::numeric, 1) as pts
    from jsonb_array_elements(coalesce(v_c->'prods', '[]'::jsonb)) x where jsonb_typeof(x) = 'object'
    union all
    select upper(btrim(x #>> '{}')), 1 from jsonb_array_elements(coalesce(v_c->'prods', '[]'::jsonb)) x where jsonb_typeof(x) = 'string'
  ),
  q as (select * from public.pos_rend_productos(p_local, v_desde, v_hasta)),
  puntos as (
    select pa.nombre,
           coalesce((select sum(q.q * pr.pts) from q join prods pr on pr.prod = q.prod
                     where q.clave in (select c.clave from claves c where c.nombre = pa.nombre)), 0) as pts,
           exists (select 1 from claves c where c.nombre = pa.nombre and c.clave = any (v_yo)) as soy
    from parts pa
  ),
  r as (select count(*) as n, count(*) filter (where soy) as yo_n,
               max(pts) filter (where soy) as mis,
               (select count(*) from parts pa where not exists (select 1 from claves c where c.nombre = pa.nombre)) as sin_res
        from puntos)
  select case when r.yo_n = 0 then jsonb_build_object('participa', false, 'motivo', 'no_participa')
         else jsonb_build_object(
           'participa', true,
           'de', r.n,
           'posicion', 1 + (select count(*) from puntos where not soy and pts > r.mis),
           'mis_puntos', r.mis,
           -- Decisiones del dueño 18-nov 13:58 («A») y 15:03 («B»): el líder con su nombre y sus puntos, SIEMPRE.
           'lider_nombre', (select nombre from puntos order by pts desc, nombre limit 1),
           'lider_puntos', (select max(pts) from puntos),
           'mediana_puntos', case when r.n >= k_min then (select percentile_cont(0.5) within group (order by pts) from puntos) end,
           'sin_resolver', r.sin_res,
           'motivo', case when r.n < k_min then 'grupo_chico' end)
         end
  into v_out
  from r;
  return v_out;
end
$$;

create or replace function public.pos_ventas_tickets_rango(
  p_local  text,
  p_desde  timestamptz,
  p_hasta  timestamptz,
  p_limit  integer default 1000,
  p_offset integer default 0
)
returns table (
  id                uuid,
  numero_factura    text,
  estado            text,
  fecha_registra    timestamptz,
  fecha_cierra      timestamptz,
  cajero_login      text,
  canal             text,
  mesa              text,
  salonero_login    text,
  registrado_por    text,
  servicio_crc      numeric,
  total_crc         numeric,
  valor_servido_crc numeric,
  iva_crc           numeric,
  regalia_crc       numeric,
  pax               integer,
  pax_articulo      integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with yo as (
    select public.get_my_role()    as rol,
           public.mis_locales()    as locs,
           array(select m.login from public.pos_mis_logins_locales() m where m.location_id = p_local) as logins   -- 252: los de ESTE local
  )
  select t.id, t.numero_factura, t.estado, t.fecha_registra, t.fecha_cierra, t.cajero_login,
         t.canal, t.mesa, t.salonero_login, t.registrado_por, t.servicio_crc, t.total_crc,
         t.valor_servido_crc, t.iva_crc, t.regalia_crc, t.pax, t.pax_articulo
  from public.pos_ndf_tickets t
  cross join yo
  where t.local = p_local
    and t.estado = 'C'
    and t.fecha_registra >= p_desde
    and t.fecha_registra <  p_hasta
    and (
          yo.rol in ('owner', 'contador')
       or (yo.rol = 'manager' and t.local = any (yo.locs))
       or (yo.rol in ('salonero', 'barman', 'barback', 'runner', 'cocina')
           and btrim(t.salonero_login) = any (yo.logins))
    )
  order by t.fecha_registra, t.id
  limit  least(greatest(coalesce(p_limit, 1000), 0), 1000)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

create or replace function public.pos_ventas_lineas(
  p_ticket_ids uuid[],
  p_limit      integer default 1000,
  p_offset     integer default 0
)
returns table (
  ticket_id        uuid,
  codigo_producto  text,
  nombre           text,
  cantidad         numeric,
  monto            numeric,
  familia          integer,
  usuario_registra text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with yo as (
    select public.get_my_role()    as rol,
           public.mis_locales()    as locs,
           array(select m.location_id || '|' || m.login from public.pos_mis_logins_locales() m) as logins   -- 252: local|login
  )
  select l.ticket_id, l.codigo_producto, l.nombre, l.cantidad, l.monto, l.familia, l.usuario_registra
  from public.pos_ndf_ticket_lines l
  join public.pos_ndf_tickets t on t.id = l.ticket_id
  cross join yo
  where l.ticket_id = any (p_ticket_ids)
    and (
          yo.rol in ('owner', 'contador')
       or (yo.rol = 'manager' and t.local = any (yo.locs))
       or (yo.rol in ('salonero', 'barman', 'barback', 'runner', 'cocina')
           and (t.local || '|' || btrim(t.salonero_login)) = any (yo.logins))
    )
  order by l.ticket_id, l.id
  limit  least(greatest(coalesce(p_limit, 1000), 0), 1000)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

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
           coalesce((select e.full_name from public.pos_login_empleado v join public.employees e on e.id = v.employee_id   -- 252: por local
                      where v.location_id = p_location and v.login = btrim(o.salonero_login) and e.is_active
                      order by v.principal desc limit 1),
                    o.salonero_login),
           o.monto_estimado_crc, o.pax, o.updated_at
      from public.pos_ndf_open o
     where o.local = p_location and o.id_pedido is not null
     order by case when o.id_pedido ~ '^[0-9]+$' then lpad(o.id_pedido, 10, '0') else o.id_pedido end;
end;
$function$;
revoke all on function public.club_pedidos_abiertos__nucleo(text) from public, anon, authenticated;
grant execute on function public.club_pedidos_abiertos__nucleo(text) to service_role;

create or replace function public.club_excepcion_actor(p_tipo text, p_ref text, p_location text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'pos_logins', coalesce(e.detalle->'pos_logins', '[]'::jsonb),
    'logins_fijos', coalesce(e.detalle->'logins_fijos', '[]'::jsonb),
    'turno', e.detalle->>'turno',
    'mapeo', (select coalesce(jsonb_agg(jsonb_build_object('login', l.login, 'employee_id', em.id, 'profile_id', em.profile_id)), '[]'::jsonb)
                from jsonb_array_elements_text(coalesce(e.detalle->'pos_logins', '[]'::jsonb)) l(login)
                left join public.pos_login_empleado v on v.login = l.login and v.principal and v.location_id = p_location   -- 252: el principal, en ESTE local
                left join public.employees em on em.id = v.employee_id),
    'registradores', coalesce(e.detalle->'registradores', '[]'::jsonb),
    'en', now())
    from public.club_excepciones((now() at time zone 'America/Costa_Rica')::date - 120,
                                 (now() at time zone 'America/Costa_Rica')::date, p_location, p_tipo) e
   where e.tipo = p_tipo and e.ref = p_ref
   limit 1
$$;

create or replace function public.club_excepcion_segregacion(p_tipo text, p_ref text, p_location text, p_rol public.user_role)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_reg jsonb; v_hay boolean; v_logins jsonb; v_mapeados uuid[]; v_sin_mapa boolean; v_fijos jsonb; v_turno text;
begin
  -- CLUB-AUD-36: la excepción tiene que figurar HOY en club_excepciones (ventana de 120 días hasta hoy). Así nadie
  -- «pre-resuelve» un (tipo, ref) que todavía no existe ni resuelve algo inventado.
  select true, e.detalle->'registradores', e.detalle->'pos_logins', e.detalle->'logins_fijos', e.detalle->>'turno'
    into v_hay, v_reg, v_logins, v_fijos, v_turno
    from public.club_excepciones((now() at time zone 'America/Costa_Rica')::date - 120,
                                 (now() at time zone 'America/Costa_Rica')::date, p_location, p_tipo) e
   where e.tipo = p_tipo and e.ref = p_ref
   limit 1;
  if v_hay is null then
    raise exception 'Esa excepción no figura hoy en la lista: actualizá la pantalla' using errcode = 'P0001';
  end if;
  -- LC-A5 (Ismael, 08-nov): las que salen solo del PoS se segregan por quien COBRÓ la factura en el PoS (cajero o salonero),
  -- con su login mapeado al empleado (employees.pos_login → profile_id). El manager la resuelve si NO es esa persona; si
  -- algún login de la factura no está mapeado (o no hay login), la resuelve el owner.
  if p_tipo in ('LC_SIN_REGISTRO','DESCUENTO_SIN_RESPALDO','CORTESIA_SIN_SOCIO','CORTESIA_NO_CONFIGURADA') and p_rol <> 'owner' then
    -- (08-nov) con un login FIJO de caja no hay una persona detrás: la resuelve el owner (que identifica por fecha y turno)
    if jsonb_array_length(coalesce(v_fijos, '[]'::jsonb)) > 0 then
      raise exception 'Esta factura se cobró con un login fijo de caja (%, turno %): la resuelve el owner',
        (select string_agg(x, ', ') from jsonb_array_elements_text(v_fijos) x), coalesce(v_turno, '—') using errcode = 'P0001';
    end if;
    select array_agg(e.profile_id) filter (where e.profile_id is not null),
           coalesce(bool_or(e.profile_id is null), true) or jsonb_array_length(coalesce(v_logins, '[]'::jsonb)) = 0
      into v_mapeados, v_sin_mapa
      from jsonb_array_elements_text(coalesce(v_logins, '[]'::jsonb)) l(login)
      left join public.pos_login_empleado v on v.login = l.login and v.principal and v.location_id = p_location   -- 252: el principal, en ESTE local
      left join public.employees e on e.id = v.employee_id;
    if v_sin_mapa then
      raise exception 'Esta excepción sale del PoS y quien cobró la factura no tiene su login del PoS cargado en Empleados: la resuelve el owner'
        using errcode = 'P0001';
    end if;
    if auth.uid() = any(v_mapeados) then
      raise exception 'Esta factura la cobraste vos en el PoS: la resuelve otro manager o el owner' using errcode = 'P0001';
    end if;
  end if;
  -- La segregación es por el REGISTRANTE del movimiento (registradores = registrado_por de los movimientos).
  if v_reg is null or jsonb_typeof(v_reg) <> 'array' or auth.uid() is null or not (v_reg ? auth.uid()::text) then
    return;
  end if;
  if p_tipo in ('TARJETA_MANUAL', 'CANJE_SIN_CODIGO') then
    raise exception 'No podés resolver una excepción de un registro tuyo: la resuelve otra persona' using errcode = 'P0001';
  end if;
  if p_rol <> 'owner' then
    raise exception 'Esta excepción es de un registro tuyo: la resuelve el owner' using errcode = 'P0001';
  end if;
end;
$$;

-- Las globales de la 191 quedan sin llamadas: fuera (nada busca un login sin su local).
drop function public.pos_mis_logins();
drop function public.pos_nombres_por_login();

-- ── 8. Verificación ──────────────────────────────────────────────────────────────────────────────────────────
do $verif252$
begin
  if (select count(*) from public.employee_pos_logins) <> (select count(*) from public.employees where pos_login is not null)
     or exists (select 1 from public.employees e where e.pos_login is not null and not exists (
                  select 1 from public.pos_login_empleado v where v.employee_id = e.id and v.principal and v.login = e.pos_login)) then
    raise exception '252: la carga no dejó exactamente el principal de cada empleado';
  end if;
  if to_regclass('public.employees_pos_login_key') is not null then
    raise exception '252: quedó el índice global de la 062';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.prosrc ~ 'pos_mis_logins\(\)') then
    raise exception '252: queda una función que llama a pos_mis_logins()';
  end if;
  if has_table_privilege('anon', 'public.employee_pos_logins', 'SELECT')
     or has_table_privilege('authenticated', 'public.employee_pos_logins', 'INSERT')
     or has_table_privilege('authenticated', 'public.employee_pos_logins', 'UPDATE')
     or has_table_privilege('authenticated', 'public.employee_pos_logins', 'DELETE')
     or has_table_privilege('authenticated', 'public.employee_pos_logins_bitacora', 'INSERT')
     or has_table_privilege('anon', 'public.pos_login_empleado', 'SELECT')
     or has_function_privilege('anon', 'public.employee_pos_login_agregar(uuid,text,text)', 'execute')
     or has_function_privilege('anon', 'public.employee_pos_login_quitar(uuid,text,text)', 'execute')
     or has_function_privilege('anon', 'public.pos_nombres_por_login(text)', 'execute')
     or has_function_privilege('authenticated', 'public._empleado_local(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.pos_persona_clave(text,date,text)', 'execute')
     or has_function_privilege('authenticated', 'public.pos_mis_logins_locales()', 'execute')
     or has_function_privilege('authenticated', 'public.pos_rend_base(text,date,date)', 'execute')
     or has_function_privilege('authenticated', 'public.club_pedidos_abiertos__nucleo(text)', 'execute')
     or has_function_privilege('authenticated', 'public.club_excepcion_segregacion(text,text,text,user_role)', 'execute') then
    raise exception '252: permisos abiertos de más';
  end if;
end
$verif252$;

commit;
