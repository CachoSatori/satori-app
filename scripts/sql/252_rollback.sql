-- Vuelta atrás de la 252 (varios logins del PoS por empleado, únicos por local). Devuelve letra por letra las funciones
-- que reemplazó (150, 191, 194), recrea `pos_mis_logins()` y `pos_nombres_por_login()` (191) y el índice único GLOBAL
-- de `employees.pos_login` (062), todo comprobado por md5; borra lo nuevo: RPCs, disparador, vista, tabla, bitácora y
-- las lecturas por local.
-- Se para:
--   · si hay logins ADICIONALES vigentes (sus cuentas volverían a quedar «sin empleado» y la carga del PASE se pierde),
--     salvo `set local satori.rollback_252 = 'forzar';` antes (se anota en el PASE). La bitácora se borra con la tabla:
--     antes de forzar, exportarla (select * from employee_pos_logins_bitacora) y pegarla en el PASE;
--   · si dos empleados de locales distintos ya usan el mismo `pos_login` (el índice global no se puede recrear): eso no
--     se fuerza, se resuelve a mano con el dueño.
-- No toca `employees.pos_login` (el principal queda como estaba). Regla 10: si la 252 ya está en el ledger de prod, su .sql
-- se queda en main y esta vuelta atrás va como migración nueva con este cuerpo; en el mismo momento se revierte el código
-- de la app que llama a employee_pos_login_agregar / _quitar, pos_nombres_por_login(local) y lee pos_login_empleado.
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
  if exists (select 1 from public.employees e where e.pos_login is not null group by e.pos_login having count(*) > 1) then
    raise exception '252 rollback: hay el mismo pos_login en dos empleados (locales distintos): el índice global de la 062 no se puede recrear';
  end if;
end $g$;

-- ── 1. Lo nuevo que llama a lo de antes, primero afuera ──────────────────────────────────────────────────────
drop function public.employee_pos_login_quitar(uuid, text, text);
drop function public.employee_pos_login_agregar(uuid, text, text);
drop trigger trg_employee_pos_logins_sincroniza on public.employees;
drop function public.employee_pos_logins_sincroniza();

-- ── 2. Las globales de la 191, como estaban ─────────────────────────────────────────────────────────────────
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
revoke all on function public.pos_mis_logins() from public, anon, authenticated;
grant execute on function public.pos_mis_logins() to service_role;
comment on function public.pos_mis_logins() is
  'Mig 191. Logins del PoS (employees.pos_login) del usuario actual. Interno: lo usan las funciones de ventas del PoS.';
revoke all on function public.pos_nombres_por_login() from public, anon;
grant execute on function public.pos_nombres_por_login() to authenticated;
comment on function public.pos_nombres_por_login() is
  'Mig 191. Login del PoS → nombre visible (solo esas dos columnas de employees). owner/manager/contador activos; el resto 0 filas.';

-- ── 3. Las reemplazadas, letra por letra (150, 191, 194; create or replace conserva permisos y comentarios) ──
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
           case when tk.es_mesero then coalesce(public.pos_persona_clave(tk.salonero_login, tk.dia), '')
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
  select public.pos_persona_clave(t.salonero_login, (t.fecha_registra at time zone 'America/Costa_Rica')::date),
         upper(btrim(coalesce(l.nombre, l.codigo_producto, ''))),
         sum(floor(coalesce(l.cantidad, 0) + 0.5))
  from public.pos_ndf_tickets t
  join public.pos_ndf_ticket_lines l on l.ticket_id = t.id
  where t.local = p_local
    and t.estado = 'C'
    and t.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica')
    and t.fecha_registra <  ((p_hasta + 1)::timestamp at time zone 'America/Costa_Rica')
    and t.registrado_por = 'salonero' and t.salonero_login is not null
    and coalesce(nullif(btrim(t.salonero_login), ''), '') not in ('02', '002')
    and l.familia in (2, 3, 4, 5, 13, 16, 29)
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
  select coalesce(array_agg(distinct public.pos_persona_clave(x, null)), array[]::text[])
    into v_claves
  from unnest(public.pos_mis_logins()) x;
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
    select pa.nombre, public.pos_persona_clave(e.pos_login, null) as clave
    from parts pa
    join public.employees e on btrim(e.full_name) = pa.nombre and nullif(btrim(e.pos_login), '') is not null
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
           public.pos_mis_logins() as logins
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
           public.pos_mis_logins() as logins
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
           and btrim(t.salonero_login) = any (yo.logins))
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
           coalesce((select e.full_name from public.employees e where e.pos_login = o.salonero_login and e.is_active limit 1), o.salonero_login),
           o.monto_estimado_crc, o.pax, o.updated_at
      from public.pos_ndf_open o
     where o.local = p_location and o.id_pedido is not null
     order by case when o.id_pedido ~ '^[0-9]+$' then lpad(o.id_pedido, 10, '0') else o.id_pedido end;
end;
$function$;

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
                left join public.employees em on em.pos_login = l.login),
    'registradores', coalesce(e.detalle->'registradores', '[]'::jsonb),
    'en', now())
    from public.club_excepciones((now() at time zone 'America/Costa_Rica')::date - 120,
                                 (now() at time zone 'America/Costa_Rica')::date, p_location, p_tipo) e
   where e.tipo = p_tipo and e.ref = p_ref
   limit 1
$$;

-- club_excepcion_segregacion: se devuelve sobre su cuerpo vivo (un comentario de la 150 tiene un nombre de persona y
-- no se copia a scripts/): se cambia SOLO el join de la 252 por el de antes; la verificación de abajo lo compara por md5.
do $seg$
declare d text := pg_get_functiondef('public.club_excepcion_segregacion(text,text,text,public.user_role)'::regprocedure);
begin
  if position('left join public.pos_login_empleado v on v.login = l.login and v.principal and v.location_id = p_location   -- 252: el principal, en ESTE local
      left join public.employees e on e.id = v.employee_id;' in d) = 0 then
    raise exception '252 rollback: club_excepcion_segregacion no tiene el join de la 252';
  end if;
  execute replace(d, 'left join public.pos_login_empleado v on v.login = l.login and v.principal and v.location_id = p_location   -- 252: el principal, en ESTE local
      left join public.employees e on e.id = v.employee_id;', 'left join public.employees e on e.pos_login = l.login;');
end $seg$;

-- ── 4. El resto de lo nuevo ─────────────────────────────────────────────────────────────────────────────────
drop function public.pos_nombres_por_login(text);
drop function public.pos_persona_clave(text, date, text);
drop function public.pos_mis_logins_locales();
drop view public.pos_login_empleado;
drop table public.employee_pos_logins_bitacora;
drop function public._employee_pos_logins_bitacora_inmutable();
drop table public.employee_pos_logins;
drop function public._empleado_local(uuid);

-- ── 5. El índice único global de la 062 ─────────────────────────────────────────────────────────────────────
create unique index employees_pos_login_key on public.employees (pos_login) where pos_login is not null;

-- ── 6. Verificación: los cuerpos son los de antes ────────────────────────────────────────────────────────────
do $v$
declare r record;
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
    ('public.pos_persona_clave(text,date)',                      '57d08a6d3e560b86443a3c72ca8171d7')
  ) as x(fn, esperado) loop
    if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)) is distinct from r.esperado then
      raise exception '252 rollback: % no volvió a su cuerpo de antes', r.fn;
    end if;
  end loop;
  if (select indexdef from pg_indexes where schemaname = 'public' and indexname = 'employees_pos_login_key') is distinct from
     'CREATE UNIQUE INDEX employees_pos_login_key ON public.employees USING btree (pos_login) WHERE (pos_login IS NOT NULL)' then
    raise exception '252 rollback: el índice de la 062 no volvió igual';
  end if;
  if has_function_privilege('authenticated', 'public.pos_mis_logins()', 'execute')
     or not has_function_privilege('authenticated', 'public.pos_nombres_por_login()', 'execute') then
    raise exception '252 rollback: permisos de la 191 distintos';
  end if;
end $v$;

commit;
