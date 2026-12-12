-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 261 · Mi Rendimiento: el personal ve promedios, no su venta total                              ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- Numeración: era la 258; renumerada a la 261 el 12-dic (la 260 entró antes a main; R16).
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-261). Vía: merge → Branching.
--
-- Decisión del dueño (12-dic, pop-up, alcance «pantalla + base»): el salonero (y barman, barback, runner, cocina) NO ve
-- su venta total en colones en ningún lado de Mi Rendimiento, y la base NO se la manda: lo confunde (cree que es lo que
-- le queda al negocio) y lo desmotiva; lo que lo ayuda son los PROMEDIOS. Owner, manager (su local) y contador, igual.
--
-- Qué hace:
--   1. `pos_ventas_tickets_rango` y `pos_ventas_lineas` (252) reemplazadas (guarda md5, R13): se va la rama del
--      personal que agregó la 191. Cada factura traía su venta; sumadas, la venta total. El personal vuelve a recibir 0
--      filas (como antes de la 191). Owner, contador y manager (su local): letra por letra la 252.
--   2. `pos_mi_dias(local, desde, hasta, empleado)` NUEVA: mis días de venta en PROMEDIOS redondeados a ₡100 (venta de
--      salón por persona; por ítem solo los días sin personas; ticket por ítem; prom/plato; prom/bebida), personas,
--      unidades y productos en unidades. Nunca la venta, la de comida, la de bebida ni el delivery sin dividir. Misma
--      regla de neta que `pos_rend_base` (194/252). `empleado` = «Ver como»: solo el owner, mismo resultado que ese
--      empleado.
--   0. H1 del verificador (decisión del dueño 12-dic): la tabla vieja `ventas_dias` (venta por día de CADA salonero del
--      xls, ene–oct 2026) la leía cualquier rol activo. Su política de lectura pasa a owner, manager y contador (la tabla
--      no tiene local: el manager la sigue leyendo entera, como hoy). La app ya no la lee (ventasFuente.ts).
--   H3: «Ver como» del owner a alguien del personal = EXACTAMENTE lo que recibe esa persona: `pos_mi_rendimiento_equipo`
--      y `pos_mi_competencia` suman `p_empleado` (solo owner; con él, las claves de ese empleado y la vista del personal)
--      vía `_pos_rend_yo_de` (interna). Las firmas viejas (3 y 2 argumentos) se borran: con el default, la app llama igual.
--   3. `pos_mi_rendimiento_equipo` (255) reemplazada (guarda md5): el ranking pasa a «#N de M en VENTA POR PERSONA»,
--      solo entre quienes llegan a la muestra mínima de PAX del período (la de «Equipo» de Ventas: 30, no más de 10 por
--      día); si yo no llego, sin posición y `ranking_motivo = 'muestra_chica'`. La posición por ventas (`mi_posicion.
--      ventas`) solo para gerencia. Lo demás, letra por letra la 255.
-- Lo que se puede despejar: venta por persona × personas da la venta de salón APROXIMADA (±₡50 por persona y por día,
-- por el redondeo), lo aceptado por el dueño («venta por persona redondeada está bien»). Nunca exacta.
-- NO toca: propinas, sagrados, `cash_movements` (I5), Ventas v2 de gerencia, `pos_rend_*`, la 191/192 de propinas.
-- Vuelta atrás: scripts/sql/261_rollback.sql. Pruebas: scripts/sql/261_pruebas.sql (+ 261_pruebas.py; ROLLBACK).

begin;

-- ── 0. Guarda (R13): md5 del cuerpo (prosrc) en prod = staging = repo el 12-dic (ledger 257) ─────────────────────
do $guarda261$
declare
  r record;
begin
  for r in select * from (values
    ('public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)', '33113a810b8eac988b99a0b58796d347'),
    ('public.pos_ventas_lineas(uuid[],integer,integer)',                               'bf1a8f62c13d81b6f575c669789f0dfb'),
    ('public.pos_mi_rendimiento_equipo(text,date,date)',                               '0d562b2c393d64bc335f2d5e6a5958ea'),
    ('public.pos_mi_competencia(text,text)',                                           'b355eb2c65659445e1950ce1ed18b6eb')
  ) as x(fn, esperado) loop
    if to_regprocedure(r.fn) is null then
      raise exception '261: falta %: se para sin tocar nada', r.fn;
    end if;
    if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)) is distinct from r.esperado then
      raise exception '261: % no es la esperada (md5 %, se esperaba %): se para sin tocar nada',
        r.fn, (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)), r.esperado;
    end if;
  end loop;
  if to_regprocedure('public.pos_mis_logins_locales()') is null or to_regclass('public.pos_login_empleado') is null then
    raise exception '261: falta la 252: se para sin tocar nada';
  end if;
  if to_regprocedure('public.pos_mi_dias(text,date,date,uuid)') is not null
     or to_regprocedure('public._pos_rend_yo_de(text,uuid)') is not null then
    raise exception '261: algo de la 261 ya existe: se para sin tocar nada';
  end if;
  -- H1: las políticas vivas de ventas_dias (md5 de qual|with_check, prod = staging el 12-dic).
  if (select string_agg(p.policyname || '=' || md5(coalesce(p.qual, '') || '|' || coalesce(p.with_check, '')), ',' order by p.policyname)
        from pg_policies p where p.schemaname = 'public' and p.tablename = 'ventas_dias')
     is distinct from 'ventas_dias_read=13d7073f682231d8594175d5c46a4d72,ventas_dias_write=dfbdcd7219728284177622f87dbbc526' then
    raise exception '261: las políticas de ventas_dias no son las esperadas: se para sin tocar nada';
  end if;
end
$guarda261$;

-- ── 0. ventas_dias (H1): solo gerencia ────────────────────────────────────────────────────────────────────────
drop policy ventas_dias_read on public.ventas_dias;
create policy ventas_dias_read on public.ventas_dias for select to authenticated
  using ((select public.get_my_role()) = any (array['owner', 'manager', 'contador']::public.user_role[]));
comment on policy ventas_dias_read on public.ventas_dias is
  'Mig 261 (decisión del dueño 12-dic): la venta por día de cada salonero (xls, ene–oct 2026) solo la lee la gerencia. Antes: cualquier rol activo.';

-- ── 1. Facturas y líneas: el personal deja de leerlas ─────────────────────────────────────────────────────────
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
           public.mis_locales()    as locs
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
       -- 261: el personal ya no lee facturas (traían la venta de cada una: sumadas, su venta total).
       -- Mi Rendimiento lo lee por pos_mi_dias, en promedios redondeados.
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
           public.mis_locales()    as locs
  )
  select l.ticket_id, l.codigo_producto, l.nombre, l.cantidad, l.monto, l.familia, l.usuario_registra
  from public.pos_ndf_ticket_lines l
  join public.pos_ndf_tickets t on t.id = l.ticket_id
  cross join yo
  where l.ticket_id = any (p_ticket_ids)
    and (
          yo.rol in ('owner', 'contador')
       or (yo.rol = 'manager' and t.local = any (yo.locs))
       -- 261: el personal ya no lee líneas con monto (ver pos_ventas_tickets_rango).
    )
  order by l.ticket_id, l.id
  limit  least(greatest(coalesce(p_limit, 1000), 0), 1000)
  offset greatest(coalesce(p_offset, 0), 0)
$$;

-- ── 2. Mis días en promedios ─────────────────────────────────────────────────────────────────────────────
create function public.pos_mi_dias(p_local text, p_desde date, p_hasta date, p_empleado uuid default null)
returns table (
  dia        date,
  pax        numeric,   -- personas de mis facturas de salonero
  icom       numeric,   -- unidades de comida
  ibeb       numeric,   -- unidades de bebida
  salon_pax  numeric,   -- venta de salón ÷ personas, redondeada a ₡100 (null sin personas)
  salon_item numeric,   -- venta de salón ÷ unidades, redondeada a ₡100, SOLO en días sin personas (null si hay)
  total_item numeric,   -- venta ÷ unidades (ticket por ítem), redondeada a ₡100
  plato      numeric,   -- venta de comida ÷ unidades de comida, redondeada a ₡100
  bebida     numeric,   -- venta de bebida ÷ unidades de bebida, redondeada a ₡100
  prods      jsonb      -- [[producto, unidades, familia], …] SOLO unidades
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_rol text := public.get_my_role();
  v_logins text[];
begin
  if v_rol is null or v_rol not in ('owner', 'contador', 'manager', 'salonero', 'barman', 'barback', 'runner', 'cocina') then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 410 then
    raise exception 'rango inválido (máximo 411 días)' using errcode = '22023';
  end if;
  if p_empleado is not null then
    -- «Ver como»: solo el owner, y recibe EXACTAMENTE lo mismo que recibiría ese empleado.
    if v_rol <> 'owner' then
      raise exception 'solo el owner puede ver como otro empleado' using errcode = '42501';
    end if;
    select coalesce(array_agg(distinct v.login), array[]::text[]) into v_logins
      from public.pos_login_empleado v where v.employee_id = p_empleado and v.location_id = p_local;
  else
    if v_rol not in ('owner', 'contador') and not (p_local = any (public.mis_locales())) then
      raise exception 'sin permiso para ese local' using errcode = '42501';
    end if;
    select coalesce(array_agg(distinct m.login), array[]::text[]) into v_logins
      from public.pos_mis_logins_locales() m where m.location_id = p_local;
  end if;

  return query
  with tk as materialized (   -- MIS facturas de salonero (las mismas que el personal leía por la 191/252)
    select t.id,
           (t.fecha_registra at time zone 'America/Costa_Rica')::date as dia,
           t.canal = 'delivery' as es_delivery,
           t.valor_servido_crc,
           case when coalesce(t.pax_articulo, 0) > 0 then t.pax_articulo else coalesce(t.pax, 0) end as pax
    from public.pos_ndf_tickets t
    where t.local = p_local
      and t.estado = 'C'
      and t.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica')
      and t.fecha_registra <  ((p_hasta + 1)::timestamp at time zone 'America/Costa_Rica')
      and t.registrado_por = 'salonero' and t.salonero_login is not null
      and coalesce(nullif(btrim(t.salonero_login), ''), '') not in ('02', '002')
      and btrim(t.salonero_login) = any (v_logins)
  ),
  ln as materialized (
    select l.ticket_id, upper(btrim(coalesce(l.nombre, l.codigo_producto, ''))) as prod, l.familia, l.monto,
           floor(coalesce(l.cantidad, 0) + 0.5) as q
    from public.pos_ndf_ticket_lines l join tk on tk.id = l.ticket_id
  ),
  lt as (   -- la regla de neta, comida y bebida de pos_rend_base (194/252), letra por letra
    select ln.ticket_id,
           count(*) as n,
           coalesce(sum(ln.monto) filter (where ln.familia is null or ln.familia not in (6, 17, 20)), 0) as neta,
           coalesce(sum(ln.monto) filter (where ln.familia in (2, 3, 4, 13, 16, 29) and ln.prod not in ('', 'PAX')), 0) as com,
           coalesce(sum(ln.monto) filter (where ln.familia = 5 and ln.prod not in ('', 'PAX')), 0) as beb,
           coalesce(sum(ln.q) filter (where ln.familia in (2, 3, 4, 13, 16, 29) and ln.prod not in ('', 'PAX')), 0) as icom,
           coalesce(sum(ln.q) filter (where ln.familia = 5 and ln.prod not in ('', 'PAX')), 0) as ibeb
    from ln group by ln.ticket_id
  ),
  f as (
    select tk.dia, tk.pax, tk.es_delivery,
           case when coalesce(lt.n, 0) > 0 then lt.neta else coalesce(tk.valor_servido_crc, 0) end as neta,
           coalesce(lt.com, 0) as com, coalesce(lt.beb, 0) as beb, coalesce(lt.icom, 0) as icom, coalesce(lt.ibeb, 0) as ibeb
    from tk left join lt on lt.ticket_id = tk.id
  ),
  d as (   -- por día; los montos NUNCA salen: solo divididos y redondeados a ₡100
    select f.dia,
           floor(sum(f.neta) + 0.5) as total,
           floor(sum(f.neta) + 0.5) - floor(coalesce(sum(f.neta) filter (where f.es_delivery), 0) + 0.5) as salon,
           sum(f.pax) as pax, floor(sum(f.com) + 0.5) as com, floor(sum(f.beb) + 0.5) as beb,
           sum(f.icom) as icom, sum(f.ibeb) as ibeb
    from f group by f.dia
  ),
  pr as (
    select tk.dia, ln.prod, sum(ln.q) as q, min(ln.familia) as familia
    from ln join tk on tk.id = ln.ticket_id
    where ln.familia in (2, 3, 4, 5, 13, 16, 29) and ln.prod not in ('', 'PAX')
    group by tk.dia, ln.prod
  )
  select d.dia, d.pax::numeric, d.icom::numeric, d.ibeb::numeric,
         case when d.pax > 0 then round(d.salon / d.pax, -2) end,
         case when d.pax = 0 and d.icom + d.ibeb > 0 then round(d.salon / (d.icom + d.ibeb), -2) end,   -- solo sin personas
         case when d.icom + d.ibeb > 0 then round(d.total / (d.icom + d.ibeb), -2) end,
         case when d.icom > 0 then round(d.com / d.icom, -2) end,
         case when d.ibeb > 0 then round(d.beb / d.ibeb, -2) end,
         coalesce((select jsonb_agg(jsonb_build_array(pr.prod, pr.q, pr.familia) order by pr.q desc, pr.prod)
                     from pr where pr.dia = d.dia and pr.q <> 0), '[]'::jsonb)
  from d
  order by d.dia;
end
$$;
revoke all on function public.pos_mi_dias(text, date, date, uuid) from public, anon;
grant execute on function public.pos_mi_dias(text, date, date, uuid) to authenticated;
comment on function public.pos_mi_dias(text, date, date, uuid) is
  'Mig 261. Mi Rendimiento: MIS días de venta (facturas de salonero de mis logins del local) en PROMEDIOS redondeados a ₡100 (venta de salón por persona y por ítem, ticket por ítem, prom/plato, prom/bebida), personas, unidades y productos en unidades. NUNCA la venta total ni un monto sin dividir (decisión del dueño, 12-dic). p_empleado: solo owner («Ver como»), mismo resultado que vería ese empleado.';


-- ── 3. El equipo: ranking por venta por persona ──────────────────────────────────────────────────────────
-- Las claves de ventas de UN empleado en un local (sus logins), para «Ver como». Interna: sin EXECUTE para la API.
create function public._pos_rend_yo_de(p_local text, p_empleado uuid)
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct public.pos_persona_clave(v.login, null, p_local)), array[]::text[])
  from public.pos_login_empleado v
  where v.employee_id = p_empleado and v.location_id = p_local
$$;
revoke all on function public._pos_rend_yo_de(text, uuid) from public, anon, authenticated;
grant execute on function public._pos_rend_yo_de(text, uuid) to service_role;

drop function public.pos_mi_rendimiento_equipo(text, date, date);
create function public.pos_mi_rendimiento_equipo(p_local text, p_desde date, p_hasta date, p_empleado uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  k_min constant integer := 4;
  -- 261: muestra mínima de personas (PAX) para entrar al ranking por venta por persona = la de «Equipo» de Ventas
  -- (umbralMuestraChica: 30, pero no más de 10 por día del período).
  k_mues integer := least(30, 10 * greatest(1, p_hasta - p_desde + 1));
  v_yo text[];
  v_gerencia boolean;
  v_out jsonb;
begin
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 400 then
    raise exception 'rango inválido (máximo 401 días)' using errcode = '22023';
  end if;
  if p_empleado is not null then
    -- 261 (H3): «Ver como», solo owner: EXACTAMENTE lo que recibe ese empleado (sus claves y la vista del personal).
    if public.get_my_role() is distinct from 'owner' then
      raise exception 'solo el owner puede ver como otro empleado' using errcode = '42501';
    end if;
    v_yo := public._pos_rend_yo_de(p_local, p_empleado);
    v_gerencia := false;
  else
    v_yo := public.pos_rend_yo(p_local);
    v_gerencia := public.get_my_role() in ('owner', 'contador', 'manager');
  end if;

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
    select soy, total, pax,
           case when pax > 0 then salon / pax end as prom_pax,
           case when pax > 0 then ibeb_adj / pax end as beb_pax,
           case when pax > 0 then icom / pax end as comida_pax,
           case when icom + ibeb_adj > 0 then total / (icom + ibeb_adj) end as prom_ticket,
           case when dias > 0 then pax / dias end as pax_dia
    from rp where total > 0
  ),
  yo as (   -- mis indicadores (pueden ser varias claves si tengo alias: se suman)
    select sum(total) as total, sum(pax) as pax,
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
  ),
  -- 261: el ranking es por VENTA POR PERSONA, solo entre quienes llegan a la muestra mínima de PAX del período.
  elig as materialized (select p.soy, p.prom_pax from pers p where p.pax >= k_mues and p.prom_pax is not null),
  rk as (
    select (select count(*) from elig)::int as n,
           (select y.pax >= k_mues and y.prom_pax is not null from yo y) as yo_elig,
           1 + (select count(*) from elig e, yo y where not e.soy and e.prom_pax > y.prom_pax)::int as posicion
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
      -- 261: «#N de M en venta por persona»: M = quienes llegan a la muestra mínima; sale solo si yo llego y somos K o más.
      'ranking', (select case when coalesce(c.soy, false) and coalesce(rk.yo_elig, false) and rk.n >= k_min then
          jsonb_build_object('posicion', rk.posicion, 'de', rk.n, 'por', 'venta_por_persona', 'muestra_min', k_mues) end from rk),
      'ranking_motivo', (select case when not coalesce(c.soy, false) then null
                                     when not coalesce(rk.yo_elig, false) then 'muestra_chica'
                                     when rk.n < k_min then 'grupo_chico' end from rk),
      'muestra_min', k_mues,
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
            -- 261: la posición por VENTAS (monto total) solo para gerencia; el personal no la recibe.
            'mi_posicion', case when coalesce(c.soy, false) then
                (select case when v_gerencia then to_jsonb(pos) else to_jsonb(pos) - 'ventas' end from pos) end)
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
revoke all on function public.pos_mi_rendimiento_equipo(text, date, date, uuid) from public, anon;
grant execute on function public.pos_mi_rendimiento_equipo(text, date, date, uuid) to authenticated;

-- ── 4. Competencias: «Ver como» (H3) ────────────────────────────────────────────────────────────────────────
drop function public.pos_mi_competencia(text, text);
create function public.pos_mi_competencia(p_local text, p_comp text, p_empleado uuid default null)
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
  if p_empleado is not null then
    -- 261 (H3): «Ver como», solo owner: lo mismo que recibe ese empleado.
    if public.get_my_role() is distinct from 'owner' then
      raise exception 'solo el owner puede ver como otro empleado' using errcode = '42501';
    end if;
    v_yo := public._pos_rend_yo_de(p_local, p_empleado);
  else
    v_yo := public.pos_rend_yo(p_local);
  end if;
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
revoke all on function public.pos_mi_competencia(text, text, uuid) from public, anon;
grant execute on function public.pos_mi_competencia(text, text, uuid) to authenticated;
comment on function public.pos_mi_competencia(text, text, uuid) is
  'Mig 194 (+252, +261). Mi posición y mis puntos en una competencia; nombre y puntos del líder siempre (decisiones A y B, 18-nov); mediana de puntos solo con 4+ participantes. p_empleado: «Ver como», solo owner.';

comment on function public.pos_mi_rendimiento_equipo(text, date, date, uuid) is
  'Mig 194 (+255, +261). Agregados del equipo para Mi Rendimiento (posición por venta por persona con muestra mínima de PAX, general, mediana/promedio por persona, Prom/PAX por día de semana, ICP del equipo, tapas N5–N7). Sin filas ni montos de otras personas. Siempre: proporciones del local, año pasado, Prom/PAX por día, ICP y tapas del local; con menos de 4 personas, sin posición, sin cuántas son y sin promedio/mediana. La posición por ventas, solo gerencia. p_empleado: «Ver como», solo owner, igual que ese empleado.';
comment on function public.pos_ventas_tickets_rango(text, timestamptz, timestamptz, integer, integer) is
  'Mig 067 (+191, +252, +261). Facturas cerradas del PoS de un local: owner y contador todas; manager las de sus locales; el personal, ninguna (261: Mi Rendimiento lee pos_mi_dias).';
comment on function public.pos_ventas_lineas(uuid[], integer, integer) is
  'Mig 067 (+191, +252, +261). Líneas de facturas: owner y contador; manager de sus locales; el personal, ninguna (261).';

commit;
