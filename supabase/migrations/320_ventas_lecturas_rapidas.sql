-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 320 · Ventas: las lecturas no recalculan el permiso ni la categoría por cada fila            ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en ninguna base sin la firma del dueño sobre el SHA (PASE-320). Vía: merge →
-- Branching. Va DESPUÉS de la 319.
--
-- Mismas filas, mismo orden, mismos permisos, menos trabajo. La causa de fondo: una función que da siempre lo mismo
-- dentro de la consulta se corría por cada fila.
--   1. `pos_ventas_tickets_rango` y `pos_ventas_lineas` (261): `with yo as (get_my_role(), mis_locales())` se usa una vez,
--      así que Postgres la mete en el filtro y la corre por cada factura o línea leída. Pasa a `as materialized`.
--   2. `_pos_mix_facturas` (263; la usan `pos_ventas_mix` y `_pos_mix_tapas_equipo`): llamaba a
--      `pos_categoria_efectiva` hasta tres veces por línea vendida. Ahora una vez por familia (CTE `fam`), y por línea
--      solo cuando el código tiene categoría propia o la familia no está en el catálogo.
--   3. `pos_ventas_mix` (263): el cuadre leía la tabla de líneas ENTERA (todos los años) además de las del rango. Ahora
--      entra por el índice, factura por factura. Es lo que pesa en la primera apertura, con la base en frío.
-- Se reemplazan con `create or replace`: conservan dueño, grants, security definer y search_path (la batería lo compara).
-- NO toca: datos, índices, `_pos_mix_tapas_equipo`, `pos_categoria_efectiva`, `get_my_role`, `mis_locales`, `cash_movements` (I5) ni sagrados.
-- Vuelta atrás: scripts/sql/320_rollback.sql. Pruebas: scripts/sql/320_pruebas.sql (+ 320_pruebas.py; ROLLBACK).

begin;

-- ── 0. Guarda (R13): md5 del cuerpo vigente (261 y 263) ──────────────────────────────────────────────────────────
do $guarda320$
declare
  r record;
begin
  for r in select * from (values
    ('public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)', '087ef8fd255a201e0631c0bda6b7b68e'),
    ('public.pos_ventas_lineas(uuid[],integer,integer)', '69a1a9f7f9e1225c0e65ed6e0d663ed7'),
    ('public._pos_mix_facturas(text,date,date)', '12c9fb659605d461b0b2440095e020a6'),
    ('public.pos_ventas_mix(text,date,date)', '7d5eaef43ced23e843f823c36ead8b28'),
    ('public.pos_categoria_efectiva(integer,text,text)', '304cb8432d943ef99ada3aa953f81516')   -- solo se mira: es la regla que se usa
  ) as x(fn, esperado) loop
    if to_regprocedure(r.fn) is null then
      raise exception '320: falta %: se para sin tocar nada', r.fn;
    end if;
    if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)) is distinct from r.esperado then
      raise exception '320: % no es la esperada (md5 %, se esperaba %): se para sin tocar nada',
        r.fn, (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(r.fn)), r.esperado;
    end if;
  end loop;
end
$guarda320$;

-- ── 1. Facturas y líneas: el permiso se resuelve una vez ──────────────────────────────────────────────────────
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
  -- 320: «materialized» = una sola vez por llamada. Sin eso Postgres mete las dos funciones en el filtro y las corre
  -- por CADA fila (el manager, además, mis_locales).
  with yo as materialized (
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
  -- 320: «materialized» = una sola vez por llamada. Sin eso Postgres mete las dos funciones en el filtro y las corre
  -- por CADA fila (el manager, además, mis_locales).
  with yo as materialized (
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

-- ── 2. Mix: la categoría por familia y el cuadre por índice ────────────────────────────────────────────────────────
create or replace function public._pos_mix_facturas(p_local text, p_desde date, p_hasta date)
returns table (
  id              uuid,
  jornada         date,     -- día de la caja
  dia_cr          date,     -- día CR de la factura (para resolver el login a persona, como «Equipo»)
  turno           text,     -- 'mañana' | 'noche'
  inferido        boolean,  -- sin caja 111/222: día y turno salieron del reloj
  salonero_login  text,     -- btrim; null si no tiene
  es_mesero       boolean,  -- registrado por un salonero con login que no es de sistema (02/002), como la 194
  sin_pedido      boolean,  -- sin número de pedido (cuentas divididas o cobros de caja sin apertura)
  pax             integer,  -- personas cargadas (artículo pax si > 0; si no, pax)
  fuera           text,     -- null · 'duenos' · 'regalia' · 'menu'
  u_tapa numeric, u_roll numeric, u_nigiri_sashimi numeric, u_combo numeric, u_plato numeric, u_mediodia numeric,
  u_sin_clase numeric,      -- unidades vendidas × rinde, por clase
  i_tapa numeric, i_roll numeric, i_nigiri_sashimi numeric, i_combo numeric, i_plato numeric, i_mediodia numeric,
                            -- unidades incluidas (₡0 o familia 17), por clase
  u_comida        numeric,  -- unidades vendidas × rinde de categoría comida
  neta_tapa       numeric,  -- Σ monto de las líneas vendidas de clase tapa
  neta_comida     numeric,  -- Σ monto de las líneas vendidas de categoría comida
  u_postre        numeric,  -- 263: unidades vendidas × rinde de clase postre (al final: nadie lee por posición)
  i_postre        numeric   -- 263: unidades incluidas de clase postre
)
-- Sin `security definer` ni `set` A PROPÓSITO: así Postgres la INLINEA en quien la llama (las dos funciones de abajo,
-- security definer con search_path fijo) y planifica con las fechas reales; como función aparte planificaba con
-- parámetros genéricos y un año tardaba ~5 s (P2). Todo va calificado con `public.`; nadie de la API la puede llamar.
language sql
stable
as $$
  with w as materialized (
    select tk.id, tk.fecha_registra, tk.fecha_cierra, tk.canal, tk.salonero_login, tk.registrado_por, tk.numero_pedido,
           tk.pax, tk.pax_articulo, tk.total_crc, tk.valor_servido_crc,
           coalesce(nullif(btrim(tk.cajero_login), ''), '(sin cajero)') as caja,
           (tk.fecha_registra at time zone 'America/Costa_Rica') as pared
    from public.pos_ndf_tickets tk
    where tk.local = p_local
      and tk.estado = 'C'
      and tk.fecha_registra >= ((p_desde - 1)::timestamp at time zone 'America/Costa_Rica')
      and tk.fecha_registra <  ((p_hasta + 2)::timestamp at time zone 'America/Costa_Rica')
  ),
  s as (
    -- Lote = (caja, cierre); abierto (sin cierre) = (caja, día CR de la venta) (`claveLote`). La apertura del lote es
    -- la primera factura del lote (cualquier canal): ventana, no un join (P2: el join con «is not distinct from» no se
    -- puede hacer por hash y un año tardaba ~7 s).
    select w.id, w.salonero_login, w.registrado_por, w.numero_pedido, w.pax, w.pax_articulo, w.total_crc,
           w.valor_servido_crc, w.canal, w.pared::date as dia_cr, extract(hour from w.pared)::int as hora,
           w.fecha_cierra is null as abierto,
           case w.caja when '111' then 'mañana' when '222' then 'noche' end as turno_caja,
           (min(w.fecha_registra) over (partition by w.caja, w.fecha_cierra,
                                                     case when w.fecha_cierra is null then w.pared::date end)
              at time zone 'America/Costa_Rica')::date as jornada_lote
    from w
  ),
  u as (
    select s.*,
           case when s.turno_caja is null then s.dia_cr
                when s.abierto and s.turno_caja = 'noche' and s.hora < 7 then s.dia_cr - 1
                else s.jornada_lote end as jornada,
           coalesce(s.turno_caja, case when s.hora between 6 and 16 then 'mañana' else 'noche' end) as turno,
           s.turno_caja is null as inferido
    from s
    where s.canal = 'salon'
  ),
  f as materialized (select * from u where u.jornada between p_desde and p_hasta),
  -- 320: la categoría de cada familia, resuelta una vez por familia y no una (o más) por línea vendida.
  -- `pos_categoria_efectiva` (198) sigue siendo la única regla; no se puede inlinear (fija search_path) y con unas
  -- 70 mil líneas por año era lo más caro del mix.
  fam as materialized (
    select fa.familia, fa.categoria, fa.clase_mix,
           public.pos_categoria_efectiva(fa.familia, fa.categoria, null) as efectiva
    from public.pos_familias fa where fa.local = p_local
  ),
  l as (
    select ln.ticket_id, ln.familia, coalesce(ln.monto, 0) as monto,
           floor(coalesce(ln.cantidad, 0) + 0.5)::int as uds,   -- enteros: 20 sumas por línea (P2)
           coalesce(a.rinde_personas, 1) as rinde,
           case when coalesce(ln.monto, 0) > 0 and (ln.familia is null or ln.familia not in (6, 17, 20)) then 'v'
                else 'i' end as tipo,
           case when ln.familia in (6, 17, 20) then 'sin_clase'
                else coalesce(a.clase_mix, fa.clase_mix, 'sin_clase') end as clase,
           -- 320: solo se llama por línea si el código tiene categoría propia o la familia no está en el catálogo.
           case when a.categoria is null and fa.familia is not null then fa.efectiva
                else public.pos_categoria_efectiva(ln.familia, fa.categoria, a.categoria) end as categoria
    -- Desde las facturas (índice de ticket_id): con `= any (array(...))` el planificador estimaba 72 líneas y cruzaba
    -- las facturas en bucle (P2).
    from f
    join public.pos_ndf_ticket_lines ln on ln.ticket_id = f.id
    left join fam fa on fa.familia = ln.familia
    left join public.pos_producto_ajustes a on a.local = p_local and a.codigo = nullif(btrim(ln.codigo_producto), '')
  ),
  lt as materialized (
    select l.ticket_id, count(*) as n,
           coalesce(sum(l.monto) filter (where l.familia is null or l.familia not in (6, 17, 20)), 0) as neta,
           coalesce(sum(l.monto) filter (where l.familia = 28), 0) as neta_duenos,
           coalesce(bool_or(l.categoria = 'menu_especial'), false) as menu,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'tapa'), 0)           as u_tapa,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'roll'), 0)           as u_roll,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'nigiri_sashimi'), 0) as u_nigiri_sashimi,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'combo'), 0)          as u_combo,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'plato'), 0)          as u_plato,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'mediodia'), 0)       as u_mediodia,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'sin_clase'), 0)      as u_sin_clase,
           coalesce(sum(l.uds) filter (where l.tipo = 'i' and l.clase = 'tapa'), 0)           as i_tapa,
           coalesce(sum(l.uds) filter (where l.tipo = 'i' and l.clase = 'roll'), 0)           as i_roll,
           coalesce(sum(l.uds) filter (where l.tipo = 'i' and l.clase = 'nigiri_sashimi'), 0) as i_nigiri_sashimi,
           coalesce(sum(l.uds) filter (where l.tipo = 'i' and l.clase = 'combo'), 0)          as i_combo,
           coalesce(sum(l.uds) filter (where l.tipo = 'i' and l.clase = 'plato'), 0)          as i_plato,
           coalesce(sum(l.uds) filter (where l.tipo = 'i' and l.clase = 'mediodia'), 0)       as i_mediodia,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.categoria = 'comida'), 0) as u_comida,
           coalesce(sum(l.uds * l.rinde) filter (where l.tipo = 'v' and l.clase = 'postre'), 0)         as u_postre,
           coalesce(sum(l.uds) filter (where l.tipo = 'i' and l.clase = 'postre'), 0)                     as i_postre,
           coalesce(sum(l.monto) filter (where l.tipo = 'v' and l.clase = 'tapa'), 0)                as neta_tapa,
           coalesce(sum(l.monto) filter (where l.tipo = 'v' and l.categoria = 'comida'), 0)          as neta_comida
    from l group by l.ticket_id
  )
  select f.id, f.jornada, f.dia_cr, f.turno, f.inferido,
         nullif(btrim(f.salonero_login), ''),
         (f.registrado_por = 'salonero' and coalesce(nullif(btrim(f.salonero_login), ''), '') not in ('', '02', '002')),
         f.numero_pedido is null,
         case when coalesce(f.pax_articulo, 0) > 0 then f.pax_articulo else coalesce(f.pax, 0) end,
         -- Afuera ENTERA (spec §3 y D4): mesa de dueños (`esMesaDeDuenos`: la familia 28 es más de la mitad de la
         -- neta), regalía total (`esRegaliaTotal` sin clase de ingreso: total ≤ 0 y neta 0) y menú cerrado.
         case when lt.n is not null and lt.neta_duenos > 0 and lt.neta_duenos * 2 > lt.neta then 'duenos'
              when f.total_crc is not null and f.total_crc <= 0
                   and (case when lt.n is null then coalesce(f.valor_servido_crc, 0) else lt.neta end) = 0 then 'regalia'
              when coalesce(lt.menu, false) then 'menu' end,
         coalesce(lt.u_tapa, 0), coalesce(lt.u_roll, 0), coalesce(lt.u_nigiri_sashimi, 0), coalesce(lt.u_combo, 0),
         coalesce(lt.u_plato, 0), coalesce(lt.u_mediodia, 0), coalesce(lt.u_sin_clase, 0),
         coalesce(lt.i_tapa, 0), coalesce(lt.i_roll, 0), coalesce(lt.i_nigiri_sashimi, 0), coalesce(lt.i_combo, 0),
         coalesce(lt.i_plato, 0), coalesce(lt.i_mediodia, 0),
         coalesce(lt.u_comida, 0), coalesce(lt.neta_tapa, 0), coalesce(lt.neta_comida, 0),
         coalesce(lt.u_postre, 0), coalesce(lt.i_postre, 0)
  from f left join lt on lt.ticket_id = f.id
$$;

create or replace function public.pos_ventas_mix(p_local text, p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol public.user_role := public.get_my_role();
  v_out jsonb;
begin
  -- Los permisos de `pos_ventas_productos` (198), letra por letra.
  if v_rol is null or v_rol not in ('owner', 'manager', 'contador') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_local is null or p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Parámetros inválidos' using errcode = '22023';
  end if;
  -- 401 días como la 194 (P2: un año ≈ 3 s; dos años pasaban los 8 s del tope de la API).
  if p_hasta - p_desde > 400 then
    raise exception 'El rango no puede pasar de 401 días' using errcode = '22023';
  end if;
  if v_rol = 'manager' and not public.puede_ver_local(p_local) then   -- 255: el manager, solo su local
    raise exception 'No autorizado para este local' using errcode = '42501';
  end if;

  with f as materialized (select * from public._pos_mix_facturas(p_local, p_desde, p_hasta)),
  b as (select * from f where f.fuera is null),
  tu as (
    select f.turno,
           count(*) filter (where f.fuera is null)                                   as mesas,
           count(*) filter (where f.fuera is null and f.pax > 0)                     as mesas_con_pax,
           coalesce(sum(f.pax) filter (where f.fuera is null and f.pax > 0), 0)      as personas,
           count(*) filter (where f.fuera is null and f.u_tapa > 0)                  as mesas_con_tapa,
           count(*) filter (where f.fuera is null and f.u_postre > 0)                as mesas_con_postre,   -- 263
           count(*) filter (where f.fuera is null and f.pax = 0)                     as sin_pax,
           count(*) filter (where f.fuera is null and f.pax = 0 and f.sin_pedido)    as sin_pax_sin_pedido,
           count(*) filter (where f.fuera = 'duenos')                                as fuera_duenos,
           count(*) filter (where f.fuera = 'regalia')                               as fuera_regalia,
           count(*) filter (where f.fuera = 'menu')                                  as fuera_menu,
           count(*) filter (where f.inferido)                                        as inferidas,
           -- N5–N7 del local (todas las mesas de la base, no solo las de meseros): para Mi Rendimiento de gerencia
           coalesce(sum(f.u_tapa) filter (where f.fuera is null), 0)                 as u_tapa,
           coalesce(sum(f.u_comida) filter (where f.fuera is null), 0)               as u_comida,
           coalesce(sum(floor(f.neta_tapa * 100 + 0.5)) filter (where f.fuera is null), 0)   as neta_tapa_cts,
           coalesce(sum(floor(f.neta_comida * 100 + 0.5)) filter (where f.fuera is null), 0) as neta_comida_cts,
           coalesce(sum(f.u_postre) filter (where f.fuera is null), 0)               as u_postre          -- 263
    from f group by f.turno
  ),
  gr as (
    -- Solo mesas con personas cargadas (A1): la base de N1 y N4.
    select b.turno,
           case when b.pax = 1 then '1' when b.pax = 2 then '2' when b.pax <= 4 then '3-4' else '5+' end as tamano,
           (b.u_plato + b.u_mediodia + b.u_combo) > 0 as principal,
           count(*) as mesas, sum(b.pax) as personas,
           sum(b.u_tapa) as tapa, sum(b.u_roll) as roll, sum(b.u_nigiri_sashimi) as nigiri_sashimi,
           sum(b.u_combo) as combo, sum(b.u_plato) as plato, sum(b.u_mediodia) as mediodia, sum(b.u_postre) as postre,
           sum(b.i_tapa) as i_tapa, sum(b.i_roll) as i_roll, sum(b.i_nigiri_sashimi) as i_nigiri_sashimi,
           sum(b.i_combo) as i_combo, sum(b.i_plato) as i_plato, sum(b.i_mediodia) as i_mediodia, sum(b.i_postre) as i_postre
    from b where b.pax > 0
    group by 1, 2, 3
  ),
  sa as (
    -- Por salonero (login del PoS) y día CR de la factura: la app lo resuelve a nombre con la regla de «Equipo».
    select b.salonero_login as login, b.dia_cr,
           count(*) as mesas, count(*) filter (where b.u_tapa > 0) as mesas_con_tapa,
           sum(b.u_tapa) as u_tapa, sum(b.u_comida) as u_comida,
           sum(floor(b.neta_tapa * 100 + 0.5)) as neta_tapa_cts, sum(floor(b.neta_comida * 100 + 0.5)) as neta_comida_cts,
           count(*) filter (where b.u_postre > 0) as mesas_con_postre, sum(b.u_postre) as u_postre   -- 263
    from b where b.es_mesero
    group by 1, 2
  ),
  -- Cuadre (criterio 1): la base de `pos_ventas_productos` (día CR de la factura, canal salón, todas las facturas C),
  -- partida en vendidas por clase (unidades sin «rinde») + incluidas. Tiene que dar sus unidades.
  cq as (
    select case when coalesce(ln.monto, 0) > 0 and (ln.familia is null or ln.familia not in (6, 17, 20)) then
                  case when ln.familia in (6, 17, 20) then 'sin_clase' else coalesce(a.clase_mix, fa.clase_mix, 'sin_clase') end
                else 'incluidas' end as balde,
           floor(coalesce(ln.cantidad, 0) + 0.5) as uds
    from public.pos_ndf_tickets tk
    -- 320: por el índice de cada factura (las mismas páginas que ya leyó `f`). Con un join común, en rangos largos
    -- Postgres recorre la tabla entera, con los otros años, y en frío eso cuesta segundos. «offset 0» lo fija.
    cross join lateral (select x.familia, x.codigo_producto, x.monto, x.cantidad
                          from public.pos_ndf_ticket_lines x where x.ticket_id = tk.id offset 0) ln
    left join public.pos_familias fa on fa.local = p_local and fa.familia = ln.familia
    left join public.pos_producto_ajustes a on a.local = p_local and a.codigo = nullif(btrim(ln.codigo_producto), '')
    where tk.local = p_local and tk.estado = 'C' and tk.canal = 'salon'
      and tk.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica')
      and tk.fecha_registra <  ((p_hasta + 1)::timestamp at time zone 'America/Costa_Rica')
  )
  select jsonb_build_object(
    'clases', jsonb_build_array('tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia', 'postre'),
    'turnos', coalesce((select jsonb_agg(to_jsonb(tu) order by tu.turno) from tu), '[]'::jsonb),
    'grupos', coalesce((select jsonb_agg(to_jsonb(gr) order by gr.turno, gr.tamano, gr.principal) from gr), '[]'::jsonb),
    -- [login, día CR, mesas, mesas con tapa, unidades de tapa, unidades de comida, neta de tapas (cts), neta de comida (cts),
    --  263: mesas con postre, unidades de postre] (el arreglo crece solo por el final)
    'saloneros', coalesce((select jsonb_agg(jsonb_build_array(sa.login, sa.dia_cr, sa.mesas, sa.mesas_con_tapa, sa.u_tapa,
                             sa.u_comida, sa.neta_tapa_cts, sa.neta_comida_cts, sa.mesas_con_postre, sa.u_postre)
                             order by sa.login, sa.dia_cr) from sa), '[]'::jsonb),
    'cuadre', (select jsonb_object_agg(x.balde, x.uds) from (select cq.balde, sum(cq.uds) as uds from cq group by cq.balde) x)
  ) into v_out;
  return v_out;
end;
$function$;

commit;
