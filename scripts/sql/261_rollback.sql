-- 261_rollback · Vuelta atrás de la 261 (Mi Rendimiento sin la venta total del personal). Deja las cuatro funciones
-- reemplazadas como estaban (252 y 255, letra por letra: md5 de prod del 12-dic, con sus firmas, permisos y comentarios),
-- la política de lectura de ventas_dias como estaba, y borra pos_mi_dias y _pos_rend_yo_de. Antes de correrlo en
-- prod: firma del dueño y, en el mismo momento, el revert del CÓDIGO de la app (la pantalla del personal lee pos_mi_dias;
-- sin ella ve «sin ventas» hasta el revert). El .sql de la 261 se queda en main y su fila del ledger también (regla 10).
-- No toca ventas, propinas ni caja.
begin;

do $guarda261r$
begin
  if to_regprocedure('public.pos_mi_dias(text,date,date,uuid)') is null then
    raise exception '261 rollback: la 261 no está aplicada: se para sin tocar nada';
  end if;
end
$guarda261r$;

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

drop function public.pos_mi_rendimiento_equipo(text, date, date, uuid);
create function public.pos_mi_rendimiento_equipo(p_local text, p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  k_min constant integer := 4;
  v_yo text[];
  v_gerencia boolean;
  v_out jsonb;
begin
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 400 then
    raise exception 'rango inválido (máximo 401 días)' using errcode = '22023';
  end if;
  v_yo := public.pos_rend_yo(p_local);
  v_gerencia := public.get_my_role() in ('owner', 'contador', 'manager');

  with
  base as materialized (select * from public.pos_rend_base(p_local, p_desde, p_hasta)),
  adj as (
    select p.clave, sum(p.q * coalesce(nullif(pm.multiplicador, 0), 1)) as q
    from public.pos_rend_productos(p_local, p_desde, p_hasta) p
    join public.product_map pm on pm.nombre = p.prod and pm.tipo = 'bebida'
    group by p.clave
  ),
  por as materialized (
    select b.clave, count(*)::int as dias, sum(b.total) as total, sum(b.total - b.delivery) as salon,
           sum(b.pax) as pax, sum(b.icom) as icom, sum(b.ibeb) as ibeb
    from base b where b.es_mesero group by b.clave
  ),
  rp as materialized (
    select por.*, case when coalesce(adj.q, 0) <> 0 then adj.q else por.ibeb end as ibeb_adj,
           por.clave = any (v_yo) as soy
    from por left join adj on adj.clave = por.clave
  ),
  pers as materialized (   -- una fila por persona con venta: NUNCA sale de la función como fila
    select soy, total,
           case when pax > 0 then salon / pax end as prom_pax,
           case when pax > 0 then ibeb_adj / pax end as beb_pax,
           case when pax > 0 then icom / pax end as comida_pax,
           case when icom + ibeb_adj > 0 then total / (icom + ibeb_adj) end as prom_ticket,
           case when dias > 0 then pax / dias end as pax_dia
    from rp where total > 0
  ),
  yo as (   -- mis indicadores (pueden ser varias claves si tengo alias: se suman)
    select sum(total) as total,
           case when sum(pax) > 0 then sum(salon) / sum(pax) end as prom_pax,
           case when sum(pax) > 0 then sum(ibeb_adj) / sum(pax) end as beb_pax,
           case when sum(pax) > 0 then sum(icom) / sum(pax) end as comida_pax,
           case when sum(icom + ibeb_adj) > 0 then sum(total) / sum(icom + ibeb_adj) end as prom_ticket,
           case when sum(dias) > 0 then sum(pax) / sum(dias) end as pax_dia
    from rp where soy and total > 0
  ),
  cuenta as (select count(*)::int as n, bool_or(soy) as soy from pers),
  gen as (
    select coalesce(sum(total) filter (where es_mesero), 0) as total,
           coalesce(sum(total - delivery), 0) as salon_todo,
           coalesce(sum(pax), 0) as pax,
           coalesce(sum(pax) filter (where es_mesero), 0) as pax_sal,
           coalesce(sum(icom) filter (where es_mesero), 0) as icom,
           coalesce(sum(ibeb) filter (where es_mesero), 0) as ibeb
    from base
  ),
  -- La misma ventana corrida 364 días (52 semanas: mismo día de semana), solo para las proporciones del local.
  gen_ap as (
    select count(*) as filas,
           coalesce(sum(total) filter (where es_mesero), 0) as total,
           coalesce(sum(total - delivery), 0) as salon_todo,
           coalesce(sum(pax), 0) as pax,
           coalesce(sum(pax) filter (where es_mesero), 0) as pax_sal,
           coalesce(sum(icom) filter (where es_mesero), 0) as icom,
           coalesce(sum(ibeb) filter (where es_mesero), 0) as ibeb
    from public.pos_rend_base(p_local, p_desde - 364, p_hasta - 364)
  ),
  tips as (
    select coalesce(sum(coalesce(e.tip_amount_crc, 0) + coalesce(e.tip_amount_usd, 0) * coalesce(s.exchange_rate, 0)), 0) as gen
    from public.tip_sessions s join public.tip_entries e on e.session_id = s.id
    where s.status = 'closed' and s.location_id = p_local and s.session_date between p_desde and p_hasta
  ),
  dow as (
    select extract(dow from b.dia)::int as dow,
           count(distinct b.clave) filter (where b.es_mesero and b.total > 0) as personas,
           sum(b.total - b.delivery) as salon_todo, sum(b.pax) as pax
    from base b group by 1
  ),
  pos as (   -- mi posición en cada indicador (1 = el mejor); null si no tengo el dato
    select
      case when y.prom_pax    is not null then 1 + (select count(*) from pers p where not p.soy and p.prom_pax    > y.prom_pax)    end as prom_pax,
      case when y.beb_pax     is not null then 1 + (select count(*) from pers p where not p.soy and p.beb_pax     > y.beb_pax)     end as beb_pax,
      case when y.comida_pax  is not null then 1 + (select count(*) from pers p where not p.soy and p.comida_pax  > y.comida_pax)  end as comida_pax,
      case when y.prom_ticket is not null then 1 + (select count(*) from pers p where not p.soy and p.prom_ticket > y.prom_ticket) end as prom_ticket,
      case when y.pax_dia     is not null then 1 + (select count(*) from pers p where not p.soy and p.pax_dia     > y.pax_dia)     end as pax_dia,
      case when y.total       is not null then 1 + (select count(*) from pers p where not p.soy and p.total       > y.total)       end as ventas
    from yo y
  )
  select case
    when not v_gerencia and not coalesce(c.soy, false) then
      jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'k_min', k_min, 'yo', false, 'personas', null,
                         'motivo', 'sin_ventas')
    else jsonb_build_object(
      'desde', p_desde, 'hasta', p_hasta, 'k_min', k_min,
      'yo', coalesce(c.soy, false),
      -- Cuántas personas: solo con K o más (con menos, el número solo ayudaría a despejar a alguien).
      'personas', case when c.n >= k_min then c.n end,
      'motivo', case when c.n < k_min then 'grupo_chico' end,
      -- Posición y equipo (mediana/promedio): SOLO con K o más personas (decisión del dueño 18-nov 13:58, opción C).
      'ranking', case when coalesce(c.soy, false) and c.n >= k_min then
          jsonb_build_object('posicion', (select ventas from pos), 'de', c.n) end,
      -- Proporciones del local: SIEMPRE (sin plata total, sin posición).
      'general', (
          select jsonb_build_object(
            'prom_pax',    case when g.pax > 0 then round(g.salon_todo / g.pax, -2) end,
            'comida_pax',  case when g.pax > 0 then round(g.icom / g.pax, 2) end,
            'beb_pax',     case when g.pax_sal > 0 then round(g.ibeb / g.pax_sal, 2) end,
            'prom_ticket', case when g.icom + g.ibeb > 0 then round(g.total / (g.icom + g.ibeb), -2) end)
          from gen g),
      -- Las mismas proporciones, misma ventana del año pasado (−364 días). `general` null = sin datos del año pasado.
      'anio_pasado', (
          select jsonb_build_object(
            'desde', p_desde - 364, 'hasta', p_hasta - 364,
            'general', case when g.filas > 0 then jsonb_build_object(
              'prom_pax',    case when g.pax > 0 then round(g.salon_todo / g.pax, -2) end,
              'comida_pax',  case when g.pax > 0 then round(g.icom / g.pax, 2) end,
              'beb_pax',     case when g.pax_sal > 0 then round(g.ibeb / g.pax_sal, 2) end,
              'prom_ticket', case when g.icom + g.ibeb > 0 then round(g.total / (g.icom + g.ibeb), -2) end) end)
          from gen_ap g),
      'equipo', case when c.n >= k_min then (
          select jsonb_build_object(
            'de', c.n,
            'mediana', jsonb_build_object(
               'prom_pax',    round((percentile_cont(0.5) within group (order by p.prom_pax))::numeric, -2),
               'beb_pax',     round((percentile_cont(0.5) within group (order by p.beb_pax))::numeric, 2),
               'comida_pax',  round((percentile_cont(0.5) within group (order by p.comida_pax))::numeric, 2),
               'prom_ticket', round((percentile_cont(0.5) within group (order by p.prom_ticket))::numeric, -2),
               'pax_dia',     round((percentile_cont(0.5) within group (order by p.pax_dia))::numeric, 1)),
            'promedio', jsonb_build_object(
               'prom_pax',    round(avg(p.prom_pax), -2),
               'beb_pax',     round(avg(p.beb_pax), 2),
               'comida_pax',  round(avg(p.comida_pax), 2),
               'prom_ticket', round(avg(p.prom_ticket), -2),
               'pax_dia',     round(avg(p.pax_dia), 1)),
            'mi_posicion', case when coalesce(c.soy, false) then (select to_jsonb(pos) from pos) end)
          from pers p) end,
      'por_dow', (select coalesce(jsonb_agg(jsonb_build_object('dow', d.dow,
                     'prom_pax', case when d.pax > 0 then round(d.salon_todo / d.pax, -2) end)
                     order by d.dow), '[]'::jsonb) from dow d),
      -- ICP del equipo: SIEMPRE (decisión del dueño 18-nov 15:03, «B»), es una proporción del local.
      'icp_equipo', (select case when g.total > 0 then round(t.gen / g.total * 100, 1) end from gen g, tips t))
    end
  into v_out
  from cuenta c;
  -- 255: tapas (N5–N7). No en la respuesta «sin_ventas» (el personal que no vendió no recibe nada del equipo).
  if v_out ? 'general' then
    v_out := v_out || jsonb_build_object('tapas', public._pos_mix_tapas_equipo(p_local, p_desde, p_hasta, v_yo, k_min));
  end if;
  return v_out;
end
$$;
revoke all on function public.pos_mi_rendimiento_equipo(text, date, date) from public, anon;
grant execute on function public.pos_mi_rendimiento_equipo(text, date, date) to authenticated;

drop function public.pos_mi_competencia(text, text, uuid);
create function public.pos_mi_competencia(p_local text, p_comp text)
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
revoke all on function public.pos_mi_competencia(text, text) from public, anon;
grant execute on function public.pos_mi_competencia(text, text) to authenticated;
comment on function public.pos_mi_competencia(text, text) is
  'Mig 194. Mi posición y mis puntos en una competencia; nombre y puntos del líder siempre (decisiones A y B, 18-nov); mediana de puntos solo con 4+ participantes.';

drop function public._pos_rend_yo_de(text, uuid);

drop policy ventas_dias_read on public.ventas_dias;
create policy ventas_dias_read on public.ventas_dias for select to authenticated
  using ((select public.get_my_role()) is not null);


drop function public.pos_mi_dias(text, date, date, uuid);

comment on function public.pos_ventas_tickets_rango(text, timestamptz, timestamptz, integer, integer) is
  'Mig 067 + 191. Tickets C de un rango, SIN medios de pago ni clase_ingreso. owner/contador: todo; manager: sus locales; personal: solo sus facturas (salonero_login = su pos_login).';
comment on function public.pos_ventas_lineas(uuid[], integer, integer) is
  'Mig 067 + 191. Líneas de un conjunto de tickets, solo de tickets que el usuario puede ver (mismo criterio que pos_ventas_tickets_rango).';
comment on function public.pos_mi_rendimiento_equipo(text, date, date) is
  'Mig 194 (+255). Agregados del equipo para Mi Rendimiento (posición, general, mediana/promedio por persona, Prom/PAX por día de semana, ICP del equipo, tapas N5–N7). Sin filas ni montos de otras personas. Siempre: proporciones del local, año pasado, Prom/PAX por día, ICP y tapas del local; con menos de 4 personas, sin posición, sin cuántas son y sin promedio/mediana.';

do $huella261r$
declare r record;
begin
  for r in select * from (values
    ('public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)', '33113a810b8eac988b99a0b58796d347'),
    ('public.pos_ventas_lineas(uuid[],integer,integer)',                               'bf1a8f62c13d81b6f575c669789f0dfb'),
    ('public.pos_mi_rendimiento_equipo(text,date,date)',                               '0d562b2c393d64bc335f2d5e6a5958ea'),
    ('public.pos_mi_competencia(text,text)',                                           'b355eb2c65659445e1950ce1ed18b6eb')
  ) as x(fn, esperado) loop
    if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)) is distinct from r.esperado then
      raise exception '261 rollback: % no volvió a la 252/255: se deshace todo', r.fn;
    end if;
  end loop;
  if to_regprocedure('public.pos_mi_rendimiento_equipo(text,date,date,uuid)') is not null
     or to_regprocedure('public.pos_mi_competencia(text,text,uuid)') is not null
     or to_regprocedure('public._pos_rend_yo_de(text,uuid)') is not null then
    raise exception '261 rollback: quedó una firma de la 261: se deshace todo';
  end if;
  if (select string_agg(p.policyname || '=' || md5(coalesce(p.qual, '') || '|' || coalesce(p.with_check, '')), ',' order by p.policyname)
        from pg_policies p where p.schemaname = 'public' and p.tablename = 'ventas_dias')
     is distinct from 'ventas_dias_read=13d7073f682231d8594175d5c46a4d72,ventas_dias_write=dfbdcd7219728284177622f87dbbc526' then
    raise exception '261 rollback: las políticas de ventas_dias no volvieron: se deshace todo';
  end if;
end
$huella261r$;

commit;
