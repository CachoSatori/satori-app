-- 263_rollback · Vuelta atrás de la 263 (clase «postre» en el mix). Deja las cinco funciones como las dejó la 255
-- (letra por letra: el md5 de prod del 12-dic), saca «postre» de los checks y borra la clase «postre» cargada (es
-- configuración, no venta: las filas de ajustes que existían SOLO por esa clase se borran; las demás quedan con la clase
-- de su familia). Antes de correrlo en prod: firma del dueño y, en el mismo momento, un revert del CÓDIGO de la app. El
-- .sql de la 263 se queda en main y su fila del ledger también (regla 10, R14). No toca ventas, caja ni
-- `pos_mi_rendimiento_equipo` (la 255 o la 258 siguen llamando a la interna con la misma firma).
begin;

do $guarda263r$
begin
  if not exists (select 1 from pg_constraint c where c.conname = 'pos_familias_clase_mix_chk'
                  and pg_get_constraintdef(c.oid) like '%postre%') then
    raise exception '263 rollback: la 263 no está aplicada: se para sin tocar nada';
  end if;
end
$guarda263r$;

-- 1. Los datos con «postre», fuera (la clase vuelve a ser la de la familia / sin_clase).
update public.pos_familias set clase_mix = null where clase_mix = 'postre';
delete from public.pos_producto_ajustes
 where clase_mix = 'postre' and rinde_personas = 1 and categoria is null;
update public.pos_producto_ajustes set clase_mix = null where clase_mix = 'postre';

-- 2. Los checks, como en la 255.
alter table public.pos_familias drop constraint pos_familias_clase_mix_chk;
alter table public.pos_familias add constraint pos_familias_clase_mix_chk
  check (clase_mix in ('tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia', 'sin_clase'));
alter table public.pos_producto_ajustes drop constraint pos_producto_ajustes_clase_mix_chk;
alter table public.pos_producto_ajustes add constraint pos_producto_ajustes_clase_mix_chk
  check (clase_mix in ('tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia', 'sin_clase'));
comment on column public.pos_familias.clase_mix is
  'Mig 255. Clase de mix POR DEFECTO de los productos de la familia (tapa, roll, nigiri_sashimi, combo, plato, mediodia, sin_clase). Null = sin_clase. La carga una migración; por código se cambia en pos_producto_ajustes.';

-- 3. Las funciones, como en la 255.
create or replace function public.pos_producto_ajuste_guardar(p_local text, p_codigo text, p_rinde integer, p_categoria text,
                                                   p_clase_mix text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol     public.user_role := public.get_my_role();
  v_cod     text := nullif(btrim(p_codigo), '');
  v_fam     integer;
  v_cat_fam text;
begin
  if v_rol is null or v_rol not in ('owner', 'manager') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_rol = 'manager' and not public.puede_ver_local(p_local) then
    raise exception 'No autorizado para este local' using errcode = '42501';
  end if;
  if p_local is null or v_cod is null or p_rinde is null or p_rinde < 1 or p_rinde > 20 then
    raise exception 'Parámetros inválidos' using errcode = '22023';
  end if;
  if p_categoria is not null
     and p_categoria not in ('comida', 'bebida', 'menu_especial', 'extras', 'merch', 'otros') then
    raise exception 'Categoría fuera de la lista' using errcode = '22023';
  end if;
  if p_clase_mix is not null
     and p_clase_mix not in ('tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia', 'sin_clase') then
    raise exception 'Clase de mix fuera de la lista' using errcode = '22023';
  end if;

  select p.familia, f.categoria into v_fam, v_cat_fam
  from public.pos_productos p
  left join public.pos_familias f on f.local = p.local and f.familia = p.familia
  where p.local = p_local and p.codigo = v_cod;
  if not found then
    raise exception 'Producto desconocido' using errcode = '22023';
  end if;
  -- Lo que no es venta (6, 17, 20) y las familias con cuenta propia no se recategorizan a mano.
  if p_categoria is not null and (v_fam in (6, 17, 20) or v_cat_fam in ('giftcard', 'pax', 'duenos')) then
    raise exception 'La categoría de este producto la fija su familia' using errcode = '22023';
  end if;
  -- Lo que no es venta nunca suma unidades vendidas: no lleva clase.
  if p_clase_mix is not null and v_fam in (6, 17, 20) then
    raise exception 'Este producto no es venta: no lleva clase de mix' using errcode = '22023';
  end if;

  if p_rinde = 1 and p_categoria is null and p_clase_mix is null then
    delete from public.pos_producto_ajustes a where a.local = p_local and a.codigo = v_cod;
  else
    insert into public.pos_producto_ajustes as a (local, codigo, rinde_personas, categoria, clase_mix, actualizado_por)
    values (p_local, v_cod, p_rinde, p_categoria, p_clase_mix, auth.uid())
    on conflict (local, codigo) do update set
      rinde_personas = excluded.rinde_personas, categoria = excluded.categoria, clase_mix = excluded.clase_mix,
      actualizado_en = now(), actualizado_por = excluded.actualizado_por;
  end if;
end;
$function$;

create or replace function public.pos_catalogo_productos(p_local text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol public.user_role := public.get_my_role();
begin
  if v_rol is null or v_rol not in ('owner', 'manager', 'contador') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_local is null then
    raise exception 'Parámetros inválidos' using errcode = '22023';
  end if;
  if v_rol = 'manager' and not public.puede_ver_local(p_local) then
    raise exception 'No autorizado para este local' using errcode = '42501';
  end if;

  return jsonb_build_object(
    -- `categoria` = la que vale hoy; `categoria_propia` = la que cargó una persona (null = la de su familia).
    -- 255: al final, `clase_mix` = la que vale hoy y `clase_mix_propia` = la del código (null = la de su familia).
    'productos', coalesce((select jsonb_agg(jsonb_build_array(p.codigo, p.nombre, p.familia,
                             public.pos_categoria_efectiva(p.familia, f.categoria, a.categoria), a.categoria,
                             coalesce(a.rinde_personas, 1), p.visto_desde, p.visto_hasta,
                             case when p.familia in (6, 17, 20) then 'sin_clase'
                                  else coalesce(a.clase_mix, f.clase_mix, 'sin_clase') end,
                             a.clase_mix)
                           order by p.codigo)
                           from public.pos_productos p
                           left join public.pos_producto_ajustes a on a.local = p.local and a.codigo = p.codigo
                           left join public.pos_familias f on f.local = p.local and f.familia = p.familia
                           where p.local = p_local), '[]'::jsonb),
    -- 255: al final, la clase por defecto de la familia (null = sin_clase).
    'familias',  coalesce((select jsonb_agg(jsonb_build_array(f.familia, f.nombre, f.categoria, f.orden, f.clase_mix)
                           order by f.familia) from public.pos_familias f where f.local = p_local), '[]'::jsonb),
    -- Lo que una persona puede elegir, y las categorías que fija la familia: la pantalla no guarda otra copia.
    'categorias_editables', jsonb_build_array('comida', 'bebida', 'menu_especial', 'extras', 'merch', 'otros'),
    'categorias_fijas',     jsonb_build_array('giftcard', 'pax', 'duenos', 'cortesia', 'personal', 'ingredientes'),
    'clases_mix',           jsonb_build_array('tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia', 'sin_clase')
  );
end;
$function$;

drop function public._pos_mix_facturas(text, date, date);
create function public._pos_mix_facturas(p_local text, p_desde date, p_hasta date)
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
  neta_comida     numeric   -- Σ monto de las líneas vendidas de categoría comida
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
  l as (
    select ln.ticket_id, ln.familia, coalesce(ln.monto, 0) as monto,
           floor(coalesce(ln.cantidad, 0) + 0.5)::int as uds,   -- enteros: 20 sumas por línea (P2)
           coalesce(a.rinde_personas, 1) as rinde,
           case when coalesce(ln.monto, 0) > 0 and (ln.familia is null or ln.familia not in (6, 17, 20)) then 'v'
                else 'i' end as tipo,
           case when ln.familia in (6, 17, 20) then 'sin_clase'
                else coalesce(a.clase_mix, fa.clase_mix, 'sin_clase') end as clase,
           public.pos_categoria_efectiva(ln.familia, fa.categoria, a.categoria) as categoria
    -- Desde las facturas (índice de ticket_id): con `= any (array(...))` el planificador estimaba 72 líneas y cruzaba
    -- las facturas en bucle (P2).
    from f
    join public.pos_ndf_ticket_lines ln on ln.ticket_id = f.id
    left join public.pos_familias fa on fa.local = p_local and fa.familia = ln.familia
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
         coalesce(lt.u_comida, 0), coalesce(lt.neta_tapa, 0), coalesce(lt.neta_comida, 0)
  from f left join lt on lt.ticket_id = f.id
$$;
revoke all on function public._pos_mix_facturas(text, date, date) from public, anon, authenticated;
grant execute on function public._pos_mix_facturas(text, date, date) to service_role;
comment on function public._pos_mix_facturas(text, date, date) is
  'Mig 255. Una fila por factura C de salón con jornada y turno de su caja (regla de ubicarFacturas), personas cargadas, motivo de exclusión (dueños, regalía total, menú cerrado) y unidades por clase de mix. Interna: sin EXECUTE para la API; sin security definer para que se inline en pos_ventas_mix y _pos_mix_tapas_equipo.';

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
           coalesce(sum(floor(f.neta_comida * 100 + 0.5)) filter (where f.fuera is null), 0) as neta_comida_cts
    from f group by f.turno
  ),
  gr as (
    -- Solo mesas con personas cargadas (A1): la base de N1 y N4.
    select b.turno,
           case when b.pax = 1 then '1' when b.pax = 2 then '2' when b.pax <= 4 then '3-4' else '5+' end as tamano,
           (b.u_plato + b.u_mediodia + b.u_combo) > 0 as principal,
           count(*) as mesas, sum(b.pax) as personas,
           sum(b.u_tapa) as tapa, sum(b.u_roll) as roll, sum(b.u_nigiri_sashimi) as nigiri_sashimi,
           sum(b.u_combo) as combo, sum(b.u_plato) as plato, sum(b.u_mediodia) as mediodia,
           sum(b.i_tapa) as i_tapa, sum(b.i_roll) as i_roll, sum(b.i_nigiri_sashimi) as i_nigiri_sashimi,
           sum(b.i_combo) as i_combo, sum(b.i_plato) as i_plato, sum(b.i_mediodia) as i_mediodia
    from b where b.pax > 0
    group by 1, 2, 3
  ),
  sa as (
    -- Por salonero (login del PoS) y día CR de la factura: la app lo resuelve a nombre con la regla de «Equipo».
    select b.salonero_login as login, b.dia_cr,
           count(*) as mesas, count(*) filter (where b.u_tapa > 0) as mesas_con_tapa,
           sum(b.u_tapa) as u_tapa, sum(b.u_comida) as u_comida,
           sum(floor(b.neta_tapa * 100 + 0.5)) as neta_tapa_cts, sum(floor(b.neta_comida * 100 + 0.5)) as neta_comida_cts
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
    join public.pos_ndf_ticket_lines ln on ln.ticket_id = tk.id
    left join public.pos_familias fa on fa.local = p_local and fa.familia = ln.familia
    left join public.pos_producto_ajustes a on a.local = p_local and a.codigo = nullif(btrim(ln.codigo_producto), '')
    where tk.local = p_local and tk.estado = 'C' and tk.canal = 'salon'
      and tk.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica')
      and tk.fecha_registra <  ((p_hasta + 1)::timestamp at time zone 'America/Costa_Rica')
  )
  select jsonb_build_object(
    'clases', jsonb_build_array('tapa', 'roll', 'nigiri_sashimi', 'combo', 'plato', 'mediodia'),
    'turnos', coalesce((select jsonb_agg(to_jsonb(tu) order by tu.turno) from tu), '[]'::jsonb),
    'grupos', coalesce((select jsonb_agg(to_jsonb(gr) order by gr.turno, gr.tamano, gr.principal) from gr), '[]'::jsonb),
    -- [login, día CR, mesas, mesas con tapa, unidades de tapa, unidades de comida, neta de tapas (cts), neta de comida (cts)]
    'saloneros', coalesce((select jsonb_agg(jsonb_build_array(sa.login, sa.dia_cr, sa.mesas, sa.mesas_con_tapa, sa.u_tapa,
                             sa.u_comida, sa.neta_tapa_cts, sa.neta_comida_cts) order by sa.login, sa.dia_cr) from sa), '[]'::jsonb),
    'cuadre', (select jsonb_object_agg(x.balde, x.uds) from (select cq.balde, sum(cq.uds) as uds from cq group by cq.balde) x)
  ) into v_out;
  return v_out;
end;
$function$;
comment on function public.pos_ventas_mix(text, date, date) is
  'Mig 255. Ventas v2, mix por persona (A-001; rango hasta 401 días): por turno de caja (cobertura de personas, mesas con tapa, afuera), por turno × tamaño de mesa × con/sin principal (solo mesas con personas), por salonero-día (login) y el cuadre de unidades contra pos_ventas_productos en salón. Sin facturas, mesas ni medios de pago. Owner/manager/contador; manager solo sus locales.';

create or replace function public._pos_mix_tapas_equipo(p_local text, p_desde date, p_hasta date, p_yo text[], p_k integer)
returns jsonb
-- plpgsql (no sql) a propósito: el SELECT estático se planifica con las fechas reales (planes a medida); como función
-- sql se planificaba con parámetros genéricos (P2).
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return (
  -- «Antes» (mi evolución) en la MISMA lectura: el período anterior del mismo largo, pegado antes, solo para lo mío y
  -- solo con períodos de menos de 200 días (P2: una lectura de hasta 400 días; Mi Rendimiento ya no pide dos veces).
  with ba as materialized (
    select f.*, f.jornada >= p_desde as actual
    from public._pos_mix_facturas(p_local,
           p_desde - (case when p_hasta - p_desde + 1 < 200 then p_hasta - p_desde + 1 else 0 end), p_hasta) f
    where f.fuera is null),
  b as (select * from ba where ba.actual),
  ld as (   -- por login y día: la clave de persona se busca una vez por grupo, no por factura (P2)
    select ba.salonero_login, ba.dia_cr, ba.actual,
           count(*) as mesas, count(*) filter (where ba.u_tapa > 0) as con_tapa,
           sum(ba.u_tapa) as ut, sum(ba.u_comida) as uc, sum(ba.neta_tapa) as nt, sum(ba.neta_comida) as nc
    from ba where ba.es_mesero group by 1, 2, 3
  ),
  pca as (   -- por PERSONA y tramo (252: principal y adicionales, por local): NUNCA sale de la función como fila
    select public.pos_persona_clave(ld.salonero_login, ld.dia_cr, p_local) as clave, ld.actual,
           sum(ld.mesas) as mesas, sum(ld.con_tapa) as con_tapa,
           sum(ld.ut) as ut, sum(ld.uc) as uc, sum(ld.nt) as nt, sum(ld.nc) as nc
    from ld group by 1, 2
  ),
  pc as (select * from pca where pca.actual),
  an as (select sum(mesas) as mesas, sum(con_tapa) as con_tapa, sum(ut) as ut, sum(uc) as uc, sum(nt) as nt, sum(nc) as nc
         from pca where not pca.actual and pca.clave = any (coalesce(p_yo, array[]::text[]))),
  pp as (
    select pc.clave = any (coalesce(p_yo, array[]::text[])) as soy, pc.mesas,
           case when pc.uc > 0 then pc.ut / pc.uc * 10 end          as n5,
           case when pc.nc > 0 then pc.nt / pc.nc * 100 end         as n6,
           pc.con_tapa::numeric / pc.mesas * 100                    as n7,
           pc.ut, pc.uc, pc.nt, pc.nc, pc.con_tapa
    from pc where pc.mesas > 0
  ),
  yo as (select sum(mesas) as mesas, sum(con_tapa) as con_tapa, sum(ut) as ut, sum(uc) as uc, sum(nt) as nt, sum(nc) as nc
         from pp where soy),
  lo as (select count(*) as mesas, count(*) filter (where u_tapa > 0) as con_tapa, sum(u_tapa) as ut, sum(u_comida) as uc,
                sum(neta_tapa) as nt, sum(neta_comida) as nc from b),
  cu as (select count(*)::int as n from pp)
  select jsonb_build_object(
    'k_min', p_k,
    -- Lo mío (todas mis claves sumadas). Mis mesas: para la muestra chica.
    'yo', (select case when yo.mesas > 0 then jsonb_build_object(
             'mesas', yo.mesas,
             'n5', case when yo.uc > 0 then round(yo.ut / yo.uc * 10, 2) end,
             'n6', case when yo.nc > 0 then round(yo.nt / yo.nc * 100, 1) end,
             'n7', round(yo.con_tapa::numeric / yo.mesas * 100, 1)) end from yo),
    -- Lo mío en el período anterior del mismo largo (null si no tuve mesas o el período tiene 200 días o más).
    'antes', (select case when an.mesas > 0 then jsonb_build_object(
             'mesas', an.mesas,
             'n5', case when an.uc > 0 then round(an.ut / an.uc * 10, 2) end,
             'n6', case when an.nc > 0 then round(an.nt / an.nc * 100, 1) end,
             'n7', round(an.con_tapa::numeric / an.mesas * 100, 1)) end from an),
    -- El local (todas las mesas de salón de la base): siempre, es una proporción del local.
    'local', (select case when lo.mesas > 0 then jsonb_build_object(
               'n5', case when lo.uc > 0 then round(lo.ut / lo.uc * 10, 2) end,
               'n6', case when lo.nc > 0 then round(lo.nt / lo.nc * 100, 1) end,
               'n7', round(lo.con_tapa::numeric / lo.mesas * 100, 1)) end from lo),
    -- Promedio y mediana por persona: SOLO con K o más personas (regla de la 194). Con menos, ni cuántas son.
    'equipo', (select case when cu.n >= p_k then (
                 select jsonb_build_object(
                   'de', cu.n,
                   'promedio', jsonb_build_object('n5', round(avg(pp.n5), 2), 'n6', round(avg(pp.n6), 1), 'n7', round(avg(pp.n7), 1)),
                   'mediana',  jsonb_build_object(
                     'n5', round((percentile_cont(0.5) within group (order by pp.n5))::numeric, 2),
                     'n6', round((percentile_cont(0.5) within group (order by pp.n6))::numeric, 1),
                     'n7', round((percentile_cont(0.5) within group (order by pp.n7))::numeric, 1)))
                 from pp) end from cu),
    'motivo', (select case when cu.n < p_k then 'grupo_chico' end from cu))
  );
end
$$;
comment on function public._pos_mix_tapas_equipo(text, date, date, text[], integer) is
  'Mig 255. Tapas para Mi Rendimiento: mis N5–N7 (y los del período anterior del mismo largo, con menos de 200 días), los del local y promedio/mediana del equipo solo con K o más personas. Interna: la llama pos_mi_rendimiento_equipo.';

commit;
