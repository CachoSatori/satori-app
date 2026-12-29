-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 337 · Qué se cuenta y cada cuánto, parte 2: stock y consumo usan la regla               ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Va DESPUÉS de la 332 (la regla) y de la 336 (la hora de llegada): la guarda lo exige.
-- Regla única: un producto que no tocaba no falta, y uno que no se cuenta no tiene número: nunca cero.
--
--   · Sin filas en inv_conteo_frecuencia, inv_stock e inv_consumo_real contestan exactamente lo mismo que con la 336, clave por clave.
--   · inv_stock. «No se cuenta»: stock null y `no_se_cuenta`, aunque exista un 0 viejo. Mensual: último conteo + compras, como siempre,
--     con `frecuencia` para que la pantalla diga de cuándo es. Si dejó de contarse y volvió, lo contado antes ya no es punto de partida:
--     sin total hasta que se cuente (lo comprado mientras tanto se dio por gastado).
--   · inv_consumo_real. Tres grupos que no se tocan: `productos` (lo medido), `se_gasta_al_comprar` y `no_tocaba`. Cada compra del período,
--     con la fecha de llegada de la 336, está en uno solo. La cobertura y «parcial» miran solo lo medido.
--     «Se gasta al comprar» = las compras del período menos sus notas de crédito. Si el producto cambió en el medio, aparte (`cambio_crc`):
--     se suma lo que había cuando dejó de contarse, y se resta lo que quedó contado cuando empezó. Así un período largo da lo mismo que sus partes.
--     Un mensual se mide de día 1 a día 1; en un período que no empieza y termina un día 1 va en `no_tocaba`. Si lo contaron igual, vale.
--   · Un conteo hecho ANTES de fijar la regla y que llega después (tablet sin señal): vale con la regla de antes, y la nueva empieza en la
--     fecha siguiente. Lo resuelve _inv_frecuencia_tramos, de donde leen todos (también inv_conteo_frecuencias, lo que ve la app). La carga firmada con fecha pasada no pasa por acá.
--
-- Qué NO cambia: guardar, anclas, cierre, correo, dudas y la tablet (partes 3 a 5). No escribe ningún dato. Sin caja (I5), pagos ni
-- sagrados. Sin pg_net ni cron. Vuelta atrás: scripts/sql/337_rollback.sql. Pruebas: scripts/sql/337_pruebas.py. PASE: docs/pases/PASE-337-frecuencia-calculos.md.

begin;

-- ── 0. Guarda ──
do $guarda337$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.inv_stock(text,text,date)', 'c780a5dc26f6bf50c242d3071dfb2833'),             -- 336
      ('public.inv_consumo_real(text,text,date,date)', 'd629a42ea016dbf6e7f2c48e52d8c98f'),   -- 336
      ('public._inv_frecuencia(text,uuid,date)', 'cec2cb730722d6b2edadfe389228c131'),         -- 332
      ('public._inv_toca(text,uuid,date)', '29bdfeb421de2133986c72d2946a5ab8'),              -- 332
      ('public.inv_conteo_frecuencias(text,text)', '41bbfaedb73ceb0150ee1c7c33a80ef2')) f(sig, huella)   -- 332
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '337: no son las esperadas (falta la 332 o la 336, o alguien las cambió): %. Se para sin tocar nada', v;
  end if;
  if to_regprocedure('public._inv_frecuencia_tramos(text,uuid)') is not null or to_regprocedure('public._inv_frecuencia_rige(text,uuid,date,timestamptz)') is not null
     or to_regprocedure('public._inv_frecuencia_toca(text,date)') is not null then
    raise exception '337: lo de la 337 ya existe: se para sin tocar nada';
  end if;
end $guarda337$;

-- ── 1. Desde cuándo rige de verdad una decisión ──
-- Una decisión tomada el mismo día en que empieza (la app lo permite si el área todavía no mandó nada) no rige sobre un lugar que ya se había
-- contado a esa hora sin señal: para ese producto empieza en la fecha de conteo siguiente. contado_en es hora del servidor (267).
create function public._inv_frecuencia_rige(p_local text, p_producto uuid, p_desde date, p_en timestamptz)
returns date language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_desde = (p_en at time zone 'America/Costa_Rica')::date and exists (
           select 1 from public.inv_conteo_envios e
            where e.location_id = p_local and e.fecha_conteo = p_desde and e.estado = 'vigente' and e.tipo <> 'prueba'
              and (exists (select 1 from public.inv_producto_lugar pl where pl.lugar_id = e.lugar_id and pl.producto_id = p_producto and pl.en < p_en
                              and (pl.baja_en is null or pl.baja_en >= p_en))
                   or exists (select 1 from public.inv_conteo_lineas l where l.envio_id = e.id and l.producto_id = p_producto))
              and (exists (select 1 from public.inv_conteo_lineas l where l.envio_id = e.id and coalesce(l.contado_en, e.enviado_en) < p_en)
                   or exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = e.id and x.contado_en < p_en)))
         then least(public._inv_conteo_fecha(p_desde + 7), (date_trunc('month', p_desde) + interval '1 month')::date)
         else p_desde end
$$;

-- La única que dice si una frecuencia toca en una fecha de conteo; _inv_toca (332) y los cálculos la usan
create function public._inv_frecuencia_toca(p_frecuencia text, p_fecha date)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select case p_frecuencia when 'nunca' then false when 'mensual' then extract(day from p_fecha) = 1 else true end
$$;
create or replace function public._inv_toca(p_local text, p_producto uuid, p_fecha date)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select public._inv_frecuencia_toca(public._inv_frecuencia(p_local, p_producto, p_fecha), p_fecha)
$$;

-- ── 2. La regla, por tramos [desde, hasta): la ÚNICA que dice qué decisión vale cada día ──
-- Vale la última decisión (fecha pedida, n) que ya empezó. Cada una corta a las anteriores desde que ELLA empieza de verdad: por eso termina en el
-- menor comienzo de las que le siguen, y no en el de la siguiente. Así los tramos de un producto no se pisan ni dejan huecos, en cualquier orden.
-- Con p_producto lee solo ese (por índice). Un día sin tramo es semanal.
create function public._inv_frecuencia_tramos(p_local text, p_producto uuid default null)
returns table (producto_id uuid, frecuencia text, desde date, hasta date, id uuid)
language sql stable security definer rows 200 set search_path = public, pg_temp as $$
  select t.producto_id, t.frecuencia, t.desde, t.hasta, t.id
    from (select r.*, coalesce(min(r.desde) over (partition by r.producto_id order by r.pedida, r.n rows between 1 following and unbounded following), 'infinity') as hasta
            from (select f.id, f.producto_id, f.frecuencia, f.desde as pedida, f.n,
                         case when f.desde = (f.en at time zone 'America/Costa_Rica')::date
                              then public._inv_frecuencia_rige(p_local, f.producto_id, f.desde, f.en) else f.desde end as desde
                    from (select a.* from public.inv_conteo_frecuencia a where p_producto is null and a.location_id = p_local
                          union all
                          select b.* from public.inv_conteo_frecuencia b where b.location_id = p_local and b.producto_id = p_producto) f) r) t
   where t.desde < t.hasta
$$;
create or replace function public._inv_frecuencia(p_local text, p_producto uuid, p_fecha date)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select t.frecuencia from public._inv_frecuencia_tramos(p_local, p_producto) t
                    where p_producto is not null and p_fecha >= t.desde and p_fecha < t.hasta), 'semanal')
$$;
revoke all on function public._inv_frecuencia_toca(text, date), public._inv_frecuencia_rige(text, uuid, date, timestamptz), public._inv_frecuencia_tramos(text, uuid) from public, anon, authenticated;

-- Lo que lee la app («Productos» y «Se compra y no se cuenta»): la misma regla, con la fecha en que empieza de verdad
create or replace function public.inv_conteo_frecuencias(p_local text, p_area text default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_hoy date := public._inv_hoy_cr();
begin
  if p_area is not null and p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if (public._inv_conteo_gerencia(p_local) or (p_area is not null and public._inv_puede_configurar(p_local, p_area))) is not true then
    raise exception 'sin acceso a cada cuánto se cuenta en este local' using errcode = '42501';
  end if;
  return jsonb_build_object('hoy', v_hoy,
    'puede_cambiar', coalesce((select public.get_my_role())::text in ('owner', 'contador'), false),
    'productos', coalesce((
      with tr as materialized (   -- 337: por producto, el tramo que rige hoy y el último que viene
        select distinct on (t.producto_id, t.desde <= v_hoy) t.* from public._inv_frecuencia_tramos(p_local) t order by t.producto_id, t.desde <= v_hoy, t.desde desc)
      select jsonb_agg(jsonb_build_object('producto_id', p.id, 'ahora', a.j, 'proxima', x.j) order by lower(p.nombre), p.id)
        from public.inv_productos p
        left join lateral (
          select jsonb_build_object('frecuencia', t.frecuencia, 'desde', t.desde, 'motivo', f.motivo, 'en', f.en,
                                    'por', (select q.full_name from public.profiles q where q.id = f.por)) as j
            from tr t join public.inv_conteo_frecuencia f on f.id = t.id where t.producto_id = p.id and t.desde <= v_hoy
           order by t.desde desc limit 1) a on true
        left join lateral (
          select jsonb_build_object('frecuencia', t.frecuencia, 'desde', t.desde, 'motivo', f.motivo, 'en', f.en,
                                    'por', (select q.full_name from public.profiles q where q.id = f.por)) as j
            from tr t join public.inv_conteo_frecuencia f on f.id = t.id where t.producto_id = p.id and t.desde > v_hoy
           order by t.desde desc limit 1) x on true
       where p.location_id = p_local and (a.j is not null or x.j is not null)
         and (p_area is null or public._inv_area_admite(p_area, p.area))), '[]'::jsonb));
end $$;

-- ── 3. Stock (336 → 337) ──
CREATE OR REPLACE FUNCTION public.inv_stock(p_local text, p_area text, p_fecha date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_fecha date := coalesce(p_fecha, public._inv_hoy_cr()); v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al stock de este local' using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  with anclas as (select a.fecha from public._inv_anclas(p_local, p_area, v_fecha) a),
  tr as materialized (select t.producto_id, t.frecuencia, t.desde, t.hasta from public._inv_frecuencia_tramos(p_local) t),   -- 337
  nun as (     -- 337: hasta cuándo fue «no se cuenta» (si lo es hoy, infinity): lo contado antes de eso ya no sirve de punto de partida
    select tr.producto_id, max(tr.hasta) as hasta from tr where tr.frecuencia = 'nunca' and tr.desde <= v_fecha group by tr.producto_id),
  lin as (     -- lo contado por producto en cada fecha anclada (suma de sus lugares)
    select l.producto_id, e.fecha_conteo, sum(l.cantidad) as cant,
           max(greatest((e.fecha_conteo::timestamp at time zone 'America/Costa_Rica'), least(coalesce(l.contado_en, e.fecha_conteo::timestamp at time zone 'America/Costa_Rica'), ((e.fecha_conteo + 2)::timestamp at time zone 'America/Costa_Rica')))) as momento   -- 336: a qué hora se contó
      from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo in (select fecha from anclas)
       and e.estado = 'vigente' and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado') -- 249
     group by 1, 2),
  prods as (   -- productos del área: en un lugar activo del área, o contados en alguna ancla
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
    union
    select producto_id from lin),
  lib as materialized (select anclas.fecha from anclas where not public._inv_frecuencia_toca('mensual', anclas.fecha)),   -- 337: anclas en que un mensual no tocaba
  inc as (     -- 337: un mensual contado de más un lunes, pero no en todos sus lugares: esa suma no es su total
    select distinct lin.producto_id, lin.fecha_conteo from lin join lib on lib.fecha = lin.fecha_conteo
      join tr on tr.producto_id = lin.producto_id and tr.frecuencia = 'mensual' and lin.fecha_conteo >= tr.desde and lin.fecha_conteo < tr.hasta
      join public.inv_producto_lugar pl on pl.producto_id = lin.producto_id
       and (pl.en < ((lin.fecha_conteo + 2)::timestamp at time zone 'America/Costa_Rica') or pl.origen_id is not null)
       and ((pl.baja_en is null and pl.activo) or pl.baja_en >= (lin.fecha_conteo::timestamp at time zone 'America/Costa_Rica'))
      join public.inv_lugares lg on lg.id = pl.lugar_id and lg.location_id = p_local and lg.area = p_area
       and coalesce(lg.vigente_desde, lg.creado_en) < ((lin.fecha_conteo + 2)::timestamp at time zone 'America/Costa_Rica')
       and (lg.baja_en is null or lg.baja_en >= (lin.fecha_conteo::timestamp at time zone 'America/Costa_Rica'))
     where not exists (select 1 from public.inv_conteo_envios e where e.lugar_id = lg.id and e.fecha_conteo = lin.fecha_conteo and e.estado = 'vigente' and e.tipo <> 'prueba'
                          and (exists (select 1 from public.inv_conteo_lineas l where l.envio_id = e.id and l.producto_id = lin.producto_id)
                               or exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = e.id and x.producto_id = lin.producto_id and x.estado = 'sacado')))),
  base as (    -- por producto: la última fecha anclada en que se contó (sin ninguna: sin total)
    select distinct on (pr.producto_id) pr.producto_id, x.fecha_conteo as ancla, x.cant as conteo, x.momento
      from prods pr left join lin x on x.producto_id = pr.producto_id
       and not exists (select 1 from nun where nun.producto_id = x.producto_id and x.fecha_conteo < nun.hasta)   -- 337
       and not exists (select 1 from inc where inc.producto_id = x.producto_id and inc.fecha_conteo = x.fecha_conteo)   -- 337
     order by pr.producto_id, x.fecha_conteo desc nulls last),
  flujos as (
    select b.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from base b
      join public.inv_movimientos m on m.producto_id = b.producto_id and m.location_id = p_local
       -- 336: con hora de llegada, entra si llegó DESPUÉS de contarlo; sin hora, por la fecha de la factura como siempre
       and case when m.recibido_en is null then m.fecha >= b.ancla else m.recibido_en >= b.momento end
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) <= v_fecha
     where b.ancla is not null
     group by b.producto_id),
  otra as (    -- 304: compartidos de verdad que entre el ancla y la fecha pedida tuvieron lugar en la OTRA área: la compra es de las dos
    select b.producto_id from base b join public._inv_compartidos(p_local) c(id) on c.id = b.producto_id
     where exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                    where pl.producto_id = b.producto_id and lg.location_id = p_local and lg.area <> p_area
                      and case when pl.origen_id is not null then coalesce(lg.vigente_desde, lg.creado_en) else pl.en end
                          < ((v_fecha + 1)::timestamp at time zone 'America/Costa_Rica')
                      and coalesce(least(pl.baja_en, lg.baja_en), 'infinity')
                          >= (coalesce(b.ancla, v_fecha)::timestamp at time zone 'America/Costa_Rica')))
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'fecha', v_fecha, 'al', 'cierre del día',
           'ultima_ancla', (select max(fecha) from anclas),
           -- 249: la última ancla viene de la planilla (ningún conteo de la app esa fecha)
           'ultima_ancla_importada', coalesce((select bool_and(e.origen = 'importado') from public.inv_conteo_envios e
                                                where e.location_id = p_local and e.area = p_area and e.estado = 'vigente'
                                                  and e.tipo = 'completo' and e.fecha_conteo = (select max(fecha) from anclas)), false),
           'productos', coalesce(jsonb_agg(jsonb_build_object(
              'producto_id', b.producto_id, 'nombre', p.nombre, 'unidad', p.unidad,
              'ancla', b.ancla, 'conteo', b.conteo, 'flujos', coalesce(f.neto, 0),
              'stock', case when b.ancla is null or coalesce(f.sin_regla, 0) > 0 or o.producto_id is not null then null   -- 304
                            else b.conteo + coalesce(f.neto, 0) end,
              'negativo', b.ancla is not null and coalesce(f.sin_regla, 0) = 0 and o.producto_id is null and   -- 304
                          b.conteo + coalesce(f.neto, 0) < 0,
              'sin_total', b.ancla is null,
              'sin_regla', coalesce(f.sin_regla, 0),
              'compras_a_confirmar', coalesce(f.a_confirmar, 0),
              'compartido', o.producto_id is not null,   -- 304: sin stock por área; «contado_aca» = lo que contó esta área en su ancla
              'contado_aca', case when o.producto_id is not null then b.conteo end)
              -- 337: solo en los que no son semanales. «No se cuenta» no tiene número: nunca 0
              || case fr.frecuencia when 'nunca' then '{"frecuencia": "nunca", "no_se_cuenta": true}'::jsonb
                                    when 'mensual' then '{"frecuencia": "mensual"}'::jsonb else '{}'::jsonb end
            order by p.nombre, b.producto_id), '[]'::jsonb))
    into v_res
    from base b join public.inv_productos p on p.id = b.producto_id
    left join flujos f on f.producto_id = b.producto_id
    left join otra o on o.producto_id = b.producto_id   -- 304
    left join tr fr on fr.producto_id = b.producto_id and v_fecha >= fr.desde and v_fecha < fr.hasta;   -- 337
  return v_res;
end $function$;

-- ── 4. Consumo (336 → 337) ──
CREATE OR REPLACE FUNCTION public.inv_consumo_real(p_local text, p_area text, p_desde date DEFAULT NULL::date, p_hasta date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_hoy date := public._inv_hoy_cr();
  v_a date;
  v_b date;
  v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al consumo de este local' using errcode = '42501';
  end if;
  if p_local is null then                     -- RC-8: ningún local por defecto (el owner sin local no ve «todos»)
    raise exception 'falta el local' using errcode = '22023';
  end if;
  if p_area is null or p_area not in ('barra', 'cocina') then
    raise exception 'área desconocida' using errcode = '22023';
  end if;

  -- B: la pedida o la última fecha del área con algún envío COMPLETO que sirve (vigente y aprobado o importado). 301: un
  -- aprobado a medias no corre la fecha por defecto; solo si el área no tiene ninguna fecha con completos se usa la suya.
  -- A mano (p_desde, p_hasta) se elige cualquiera.
  v_b := coalesce(p_hasta, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')), (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id   -- 301
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'parcial' and e.aprobado_en is not null));
  -- A: la pedida o la anterior a B con algún envío que sirve
  v_a := coalesce(p_desde, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')), (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id   -- 301
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'parcial' and e.aprobado_en is not null));
  if v_a is not null and v_b is not null and v_a >= v_b then
    raise exception 'el período va de un conteo a otro POSTERIOR' using errcode = '22023';
  end if;

  with
  fx as (                    -- las dos fechas del período (A puede faltar: primer conteo)
    select 'a'::text as k, v_a as f where v_a is not null
    union all select 'b', v_b where v_b is not null),
  tr as materialized (select t.producto_id, t.frecuencia, t.desde, t.hasta from public._inv_frecuencia_tramos(p_local) t),   -- 337
  fq as materialized (       -- 337: los que NO son semanales en cada fecha, y si esa fecha les tocaba (_inv_frecuencia_toca, la única que lo decide)
    select fx.k, tr.producto_id, tr.frecuencia, public._inv_frecuencia_toca(tr.frecuencia, fx.f) as toca
      from tr join fx on fx.f >= tr.desde and fx.f < tr.hasta where tr.frecuencia <> 'semanal'),
  lug as (                   -- lugares vigentes del local en cada fecha (regla de _inv_anclas), de cualquier área
    select lg.id, lg.area, lg.nombre, fx.k, fx.f
      from public.inv_lugares lg cross join fx
     where lg.location_id = p_local
       and coalesce(lg.vigente_desde, lg.creado_en) < ((fx.f + 2)::timestamp at time zone 'America/Costa_Rica')
       and (lg.baja_en is null or lg.baja_en >= (fx.f::timestamp at time zone 'America/Costa_Rica'))),
  env as (                   -- el envío que vale de cada lugar en cada fecha: el vigente que no es de prueba
    select distinct on (e.lugar_id, fx.k) e.id, e.lugar_id, fx.k, e.tipo,
           (e.aprobado_en is not null or e.origen = 'importado') as aprobado
      from public.inv_conteo_envios e join fx on e.fecha_conteo = fx.f
     where e.location_id = p_local and e.estado = 'vigente' and e.tipo <> 'prueba'
     order by e.lugar_id, fx.k, e.recibido_en desc),
  lin as (
    select env.k, env.lugar_id, l.producto_id, l.cantidad, l.contado_en   -- 336
      from env join public.inv_conteo_lineas l on l.envio_id = env.id),
  noe as (                   -- 302: «no está en este lugar», aprobado (sacado): ese lugar no pide número de ese producto esa fecha
    select env.k, env.lugar_id, x.producto_id from env join public.inv_conteo_no_esta x on x.envio_id = env.id
     where env.aprobado and x.estado = 'sacado'),
  asig as (                  -- lugares de cada producto en cada fecha: asignado ese día, o con línea en el envío de ese día
    select pl.producto_id, lug.id as lugar_id, lug.k
      from public.inv_producto_lugar pl join lug on lug.id = pl.lugar_id
     where pl.location_id = p_local
       and (pl.en < ((lug.f + 2)::timestamp at time zone 'America/Costa_Rica') or pl.origen_id is not null)
       and ((pl.baja_en is null and pl.activo) or pl.baja_en >= (lug.f::timestamp at time zone 'America/Costa_Rica'))
    union
    select lin.producto_id, lin.lugar_id, lin.k from lin join lug on lug.id = lin.lugar_id and lug.k = lin.k),
  est as (                   -- estado de cada lugar de cada producto en cada fecha
    select a.producto_id, a.k, lug.nombre, lug.area, li.cantidad,
           case when fq.frecuencia = 'nunca' then 'no_se_cuenta'   -- 337: aunque traiga un número, nadie lo lee
                when nx.producto_id is not null and li.producto_id is null then 'no_esta'   -- 302
                when not fq.toca and not coalesce(e.aprobado and li.producto_id is not null, false) then 'no_tocaba'   -- 337: si se contó igual, vale
                when e.id is null then 'sin_contar'
                when e.tipo <> 'completo' and not e.aprobado then 'a_medias'
                when not e.aprobado then 'sin_aprobar'
                when li.producto_id is null and e.tipo <> 'completo' then 'sin_contar'   -- 301: aprobado a medias, y este no se contó
                when li.producto_id is null then 'sin_linea'
                else 'ok' end as estado,
           coalesce(e.tipo <> 'completo' and e.aprobado, false) as lugar_a_medias   -- 301
      from asig a
      join lug on lug.id = a.lugar_id and lug.k = a.k
      left join env e on e.lugar_id = a.lugar_id and e.k = a.k
      left join lin li on li.lugar_id = a.lugar_id and li.k = a.k and li.producto_id = a.producto_id
      left join noe nx on nx.lugar_id = a.lugar_id and nx.k = a.k and nx.producto_id = a.producto_id
      left join fq on fq.k = a.k and fq.producto_id = a.producto_id),   -- 337
  per as (                   -- 304: compartidos de verdad (_inv_compartidos): en qué áreas tuvo lugar en A o en B
    select est.producto_id, array_agg(distinct est.area) as areas, bool_or(est.k = 'a') as en_a
      from est join public._inv_compartidos(p_local) c(id) on c.id = est.producto_id group by est.producto_id),
  nue as (                   -- 304: área que en B lo cuenta y en A todavía no lo tenía: en A falta su número (no es un cero)
    select b.producto_id, jsonb_agg(jsonb_build_object('lugar', b.nombre, 'estado', 'todavia_no', 'area', b.area) order by b.nombre) as faltan
      from est b join per on per.producto_id = b.producto_id and per.en_a
     where b.k = 'b' and b.estado not in ('no_esta', 'no_tocaba', 'no_se_cuenta')   -- 337
       and not exists (select 1 from est a where a.k = 'a' and a.producto_id = b.producto_id and a.area = b.area)
     group by b.producto_id),
  tot as (                   -- total contado por producto y fecha: solo con TODOS sus lugares «ok» (D-RC-5 a)
    select producto_id, k,
           case when bool_and(estado = 'ok') filter (where estado <> 'no_esta') then sum(cantidad) end as total,   -- 302: sin ningún otro lugar, null (nunca cero)
           count(*) filter (where estado <> 'no_esta') as lugares,
           bool_and(estado = 'no_esta') as sin_lugar,   -- 302
           array_agg(distinct area) as areas,
           coalesce(jsonb_agg(jsonb_build_object('lugar', nombre, 'estado', estado)
                                       || case when lugar_a_medias then '{"a_medias": true}'::jsonb else '{}'::jsonb end
                                       || case when producto_id in (select per.producto_id from per where cardinality(per.areas) = 2)
                                               then jsonb_build_object('area', area) else '{}'::jsonb end order by nombre)   -- 304
                      filter (where estado not in ('ok', 'no_esta', 'no_tocaba', 'no_se_cuenta')), '[]'::jsonb) as faltan
      from est group by producto_id, k),
  sinl as (                  -- 337: «no se cuenta» y sin ningún lugar: se gasta al comprar igual (no es «sin lugar de conteo»). Uno general es de las dos áreas
    select p.id as producto_id, public._inv_area_admite('barra', p.area) and public._inv_area_admite('cocina', p.area) as de_las_dos
      from fq join public.inv_productos p on p.id = fq.producto_id
     where fq.k = 'b' and fq.frecuencia = 'nunca' and p.location_id = p_local and coalesce(p.inventariable, true) and public._inv_area_admite(p_area, p.area)
       and not exists (select 1 from est where est.producto_id = p.id)
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and lg.baja_en is null)),
  prods as (                 -- productos del área: con lugar activo del área hoy, o con un lugar del área en A o en B
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
       and not exists (select 1 from per where per.producto_id = pl.producto_id and not (p_area = any (per.areas)))   -- 304: ese período era solo de la otra área
    union
    select producto_id from est where area = p_area
    union
    select producto_id from sinl),   -- 337
  mom as (                   -- 336: a qué hora se contó cada producto en cada fecha (el último de sus lugares; tope, el fin del día siguiente)
    select lin.producto_id, max(greatest((v_a::timestamp at time zone 'America/Costa_Rica'), least(coalesce(lin.contado_en, v_a::timestamp at time zone 'America/Costa_Rica'), ((v_a + 2)::timestamp at time zone 'America/Costa_Rica')))) filter (where lin.k = 'a') as a,
           max(greatest((v_b::timestamp at time zone 'America/Costa_Rica'), least(coalesce(lin.contado_en, v_b::timestamp at time zone 'America/Costa_Rica'), ((v_b + 2)::timestamp at time zone 'America/Costa_Rica')))) filter (where lin.k = 'b') as b
      from lin
     where not exists (select 1 from fq where fq.producto_id = lin.producto_id and fq.k = lin.k and fq.frecuencia = 'nunca')   -- 337: ese número no se lee, su hora tampoco
     group by lin.producto_id),
  llg as materialized (      -- 336: cada movimiento contra los dos conteos. Con hora de llegada manda la hora; sin hora, la fecha de la factura
    select m.producto_id, m.cantidad, m.costo_crc, m.tipo, m.estado, m.recibido_en is not null as con_hora,
           case when m.recibido_en is null then m.fecha >= v_a
                else m.recibido_en >= coalesce(mom.a, v_a::timestamp at time zone 'America/Costa_Rica') end as tras_a,
           case when m.recibido_en is null then m.fecha < v_b
                else m.recibido_en < coalesce(mom.b, v_b::timestamp at time zone 'America/Costa_Rica') end as antes_b,
           m.fecha <= v_a as fact_a, m.fecha <= v_b as fact_b, m.fecha >= v_a as fecha_tras_a, m.fecha >= v_b as fecha_tras_b
      from public.inv_movimientos m join prods pr on pr.producto_id = m.producto_id left join mom on mom.producto_id = m.producto_id
     where v_a is not null and m.location_id = p_local and m.estado in ('vigente', 'a_confirmar')),
  flu as (                   -- entre A y B: compras y NC vigentes suman; «a confirmar» aparte; otro tipo vigente = sin regla
    select m.producto_id,
           coalesce(sum(m.cantidad) filter (where m.tras_a and m.antes_b and m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.tras_a and m.antes_b and m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.tras_a and m.antes_b and m.estado = 'a_confirmar') as a_confirmar,
           -- 336: cómo se sabe cuándo llegó cada compra que entró
           count(*) filter (where m.tras_a and m.antes_b and m.estado = 'vigente' and m.tipo = 'compra' and m.con_hora) as por_foto,
           count(*) filter (where m.tras_a and m.antes_b and m.estado = 'vigente' and m.tipo = 'compra' and not m.con_hora) as sin_confirmar,
           -- 336: la foto es un tope. Si el conteo cae entre la factura y la foto, la mercadería pudo estar ya contada: se dice
           coalesce(sum(m.cantidad) filter (where m.tras_a and m.antes_b and m.fact_a and m.con_hora and m.estado = 'vigente' and m.tipo = 'compra'), 0) as duda_a,
           coalesce(sum(m.cantidad) filter (where m.tras_a and not m.antes_b and m.fact_b and m.con_hora and m.estado = 'vigente' and m.tipo = 'compra'), 0) as duda_b,
           -- 336: al revés, la factura es de después del conteo y la foto de antes: la compra cambió de período
           coalesce(sum(m.cantidad) filter (where not m.tras_a and m.fecha_tras_a and m.antes_b and m.con_hora and m.estado = 'vigente' and m.tipo = 'compra'), 0) as movio_a,
           coalesce(sum(m.cantidad) filter (where m.tras_a and m.antes_b and m.fecha_tras_b and m.con_hora and m.estado = 'vigente' and m.tipo = 'compra'), 0) as movio_b,
           -- 337: la plata de esas compras (menos las notas de crédito), para lo que no se mide
           sum(m.cantidad * m.costo_crc) filter (where m.tras_a and m.antes_b and m.estado = 'vigente' and m.tipo in ('compra', 'nc')) as comprado_crc,
           count(*) filter (where m.tras_a and m.antes_b and m.estado = 'vigente' and m.tipo = 'compra' and m.costo_crc is null) as sin_costo
      from llg m
     group by m.producto_id),
  fil as (
    select p.id, p.nombre, p.unidad,
           case when nue.producto_id is null then ta.total end as habia, tb.total as quedo,   -- 304
           coalesce(cardinality(per.areas) = 2, sinl.de_las_dos, false) as compartido,   -- 304 · 337
           coalesce(qa.frecuencia = 'nunca', false) as nunca_a, coalesce(qb.frecuencia = 'nunca', false) as nunca_b,   -- 337
           coalesce(qa.toca, true) as toca_a, coalesce(qb.toca, true) as toca_b,   -- 337: sin fila, siempre toca
           round(coalesce(f.comprado_crc, 0), 2) as comprado_crc, coalesce(f.sin_costo, 0) as compras_sin_costo,   -- 337
           case when v_a is not null then round(coalesce(f.neto, 0), 4) end as entro,
           coalesce(f.sin_regla, 0) as sin_regla, coalesce(f.a_confirmar, 0) as a_confirmar,
           coalesce(f.por_foto, 0) as por_foto, coalesce(f.sin_confirmar, 0) as sin_confirmar, coalesce(f.duda_a, 0) as duda_a, coalesce(f.duda_b, 0) as duda_b,
           coalesce(f.movio_a, 0) as movio_a, coalesce(f.movio_b, 0) as movio_b,   -- 336
           case when nue.producto_id is null then ta.faltan else coalesce(ta.faltan, '[]'::jsonb) || nue.faltan end as faltan_a, tb.faltan as faltan_b, ta.lugares as lugares_a, tb.lugares as lugares_b,
           coalesce(tb.sin_lugar, false) as sin_lugar_b, coalesce(ta.sin_lugar, false) and nue.producto_id is null as sin_lugar_a,   -- 302 · 304
           (select array_agg(distinct x order by x) from unnest(coalesce(ta.areas, '{}') || coalesce(tb.areas, '{}')) x
             where x <> p_area) as otras_areas,
           case when ta.total is not null and nue.producto_id is null and tb.total is not null and coalesce(f.sin_regla, 0) = 0
                then round(ta.total + coalesce(f.neto, 0) - tb.total, 4) end as se_gasto,
           c.costo, c.fuente
      from prods pr
      join public.inv_productos p on p.id = pr.producto_id and p.location_id = p_local
      left join tot ta on ta.producto_id = p.id and ta.k = 'a'
      left join tot tb on tb.producto_id = p.id and tb.k = 'b'
      left join flu f on f.producto_id = p.id
      left join per on per.producto_id = p.id   -- 304
      left join nue on nue.producto_id = p.id   -- 304
      left join sinl on sinl.producto_id = p.id   -- 337
      left join fq qa on qa.producto_id = p.id and qa.k = 'a'   -- 337
      left join fq qb on qb.producto_id = p.id and qb.k = 'b'   -- 337
      left join lateral (    -- costo de referencia a la fecha B (regla de inv_costos con B en vez de hoy)
        select coalesce(pm.prom, ul.ult, p.costo_manual) as costo,
               case when pm.prom is not null then 'promedio_90' when ul.ult is not null then 'ultimo'
                    when p.costo_manual is not null then 'manual' end as fuente
          from (select round(sum(m.cantidad * m.costo_crc) / nullif(sum(m.cantidad), 0), 6) as prom
                  from public.inv_movimientos m
                 where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente'
                   and m.fecha > v_b - 90 and m.fecha <= v_b) pm
          left join lateral (select m.costo_crc as ult from public.inv_movimientos m
                              where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha <= v_b
                              order by m.fecha desc, m.creado_en desc, m.id desc limit 1) ul on true) c on v_b is not null),
  fil2 as (
    select fil.*,
           case when se_gasto is not null and costo is not null then round(se_gasto * costo, 2) end as colones,
           case when nunca_b or (nunca_a and (quedo is not null or not toca_b)) then 'no_se_cuenta'   -- 337
                when sin_lugar_b or sin_lugar_a then 'sin_lugar'   -- 302: dijeron que no está donde se contaba, y no tiene otro lugar contado
                when v_a is null and (toca_b or quedo is not null) then 'primer_conteo'
                when habia is null and toca_a then 'falta_a'
                when quedo is null and toca_b then 'falta_b'
                when habia is null or quedo is null then 'no_tocaba'   -- 337: nadie dejó de contarlo
                when sin_regla > 0 then 'sin_regla'
                when se_gasto < 0 then 'negativo'
                else 'ok' end as motivo
      from fil),
  med as (                   -- 337: lo que se mide. Lo demás va aparte, sin mezclarse: no baja la cobertura ni marca parcial
    select * from fil2 where motivo not in ('no_se_cuenta', 'no_tocaba')),
  gas as (                   -- 337: se gasta al comprar. Un producto que no se cuenta vale 0 en las dos puntas; si cambió en el medio, lo que había
    select fil2.*, case when nunca_b and not nunca_a and v_a is not null then 'dejo' when nunca_a and not nunca_b then 'empezo' end as cambio,   -- al dejar de contarse
           case when nunca_b and not nunca_a and v_a is not null then habia when nunca_a and not nunca_b then -quedo end as ajuste   -- se suma, y lo que quedó contado al empezar se resta:
      from fil2 where motivo = 'no_se_cuenta'),                                                                                      -- lo va a gastar el período siguiente
  sin_lugar as (             -- comprado en el período y sin ningún lugar de conteo activo (de eso no hay consumo real)
    select count(distinct p.id) as productos, round(coalesce(sum(m.cantidad * m.costo_crc), 0), 2) as comprado
      from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
     where v_a is not null and m.location_id = p_local and p.location_id = p_local
       and m.tipo = 'compra' and m.estado = 'vigente' and coalesce(p.inventariable, true)
       and public._inv_area_admite(p_area, p.area)   -- del área (regla de la 247: barra ← barra · cocina ← cocina, sushi · general → las dos)
       and m.fecha >= v_a and m.fecha < v_b   -- 336: esto es plata comprada, va por la fecha de la factura
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and lg.baja_en is null)
       and not exists (select 1 from fil2 where fil2.id = p.id and fil2.motivo in ('no_se_cuenta', 'no_tocaba')))   -- 337: ya está en su renglón
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'desde', v_a, 'hasta', v_b,
           'dias', case when v_a is not null and v_b is not null then v_b - v_a end,
           'regla', 'ancla por producto (D-RC-5): con número en todos sus lugares, aprobados, en las dos fechas',
           'debio_gastarse', null,
           'cobertura', jsonb_build_object(
              'productos', (select count(*) from med),
              'con_total_desde', (select count(*) from med where habia is not null),
              'con_total_hasta', (select count(*) from med where quedo is not null),
              'con_consumo', (select count(*) from med where se_gasto is not null),
              'negativos', (select count(*) from med where se_gasto < 0),
              'sin_costo', (select count(*) from med where se_gasto >= 0 and costo is null),
              'parcial', (select count(*) from med where se_gasto is null) > 0),
           'se_gasto_crc', (select round(coalesce(sum(colones), 0), 2) from med where se_gasto >= 0 and colones is not null and not compartido),   -- 304
           -- 304: lo compartido va aparte: la misma línea sale en Barra y en Cocina y se suma UNA vez. Sin ningún gasto: null, no 0
           'compartidos', (select jsonb_build_object('productos', count(*), 'con_consumo', count(se_gasto),
                                                     'negativos', count(*) filter (where se_gasto < 0),
                                                     'sin_costo', count(*) filter (where se_gasto >= 0 and costo is null),
                                                     'se_gasto_crc', round(sum(colones) filter (where se_gasto >= 0), 2))
                             from med where compartido),
           'comprado_sin_lugar', (select jsonb_build_object('productos', s.productos, 'comprado_crc', s.comprado) from sin_lugar s),
           'fechas', coalesce((   -- fechas de conteo del área (para elegir otro período): lugares que sirven de cuántos
              select jsonb_agg(jsonb_build_object('fecha', x.fecha_conteo, 'lugares', x.n, 'sirven', x.ok) order by x.fecha_conteo desc)
                from (select e.fecha_conteo, count(distinct e.lugar_id) as n,
                             count(distinct e.lugar_id) filter (where (   -- 301: el aprobado a medias también sirve
                                    e.aprobado_en is not null or e.origen = 'importado')) as ok
                        from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
                       where e.location_id = p_local and lg.area = p_area and e.estado = 'vigente' and e.tipo <> 'prueba'
                         and e.fecha_conteo <= v_hoy
                       group by e.fecha_conteo order by e.fecha_conteo desc limit 26) x), '[]'::jsonb),
           'productos', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'producto_id', f.id, 'nombre', f.nombre, 'unidad', f.unidad,
                       'habia', f.habia, 'entro', f.entro, 'quedo', f.quedo, 'se_gasto', f.se_gasto,
                       'debio', null, 'colones', f.colones, 'costo', f.costo, 'costo_fuente', f.fuente,
                       'negativo', coalesce(f.se_gasto < 0, false), 'motivo', f.motivo,
                       'faltan_desde', coalesce(f.faltan_a, '[]'::jsonb), 'faltan_hasta', coalesce(f.faltan_b, '[]'::jsonb),
                       'lugares_desde', coalesce(f.lugares_a, 0), 'lugares_hasta', coalesce(f.lugares_b, 0),
                       'compras_a_confirmar', f.a_confirmar, 'sin_regla', f.sin_regla,
                       'llego_por_foto', f.por_foto, 'llego_sin_confirmar', f.sin_confirmar,   -- 336
                       'duda_desde', trim_scale(f.duda_a), 'duda_hasta', trim_scale(f.duda_b),   -- 336
                       'movio_desde', trim_scale(f.movio_a), 'movio_hasta', trim_scale(f.movio_b),   -- 336
                       'otras_areas', to_jsonb(coalesce(f.otras_areas, '{}'::text[])), 'compartido', f.compartido)   -- 304
                     order by abs(f.colones) desc nulls last, f.motivo = 'ok' desc, lower(f.nombre), f.id)
                from med f), '[]'::jsonb))
         -- 337: dos renglones aparte. Sin ningún producto que no sea semanal, no salen y la respuesta es la de siempre
         || case when exists (select 1 from gas) then jsonb_build_object('se_gasta_al_comprar', (
              select jsonb_build_object('productos', count(*), 'con_compra', count(*) filter (where entro <> 0 or comprado_crc <> 0),
                       'comprado_crc', round(coalesce(sum(comprado_crc) filter (where not compartido), 0), 2),
                       'cambio_crc', round(sum(ajuste * costo) filter (where not compartido), 2),
                       'cambio_sin_dato', count(*) filter (where cambio = 'dejo' and ajuste is null or ajuste <> 0 and costo is null),
                       'compras_sin_costo', coalesce(sum(compras_sin_costo), 0), 'compras_a_confirmar', coalesce(sum(a_confirmar), 0),
                       'compartidos', jsonb_build_object('productos', count(*) filter (where compartido), 'comprado_crc', round(sum(comprado_crc) filter (where compartido), 2),
                                                         'cambio_crc', round(sum(ajuste * costo) filter (where compartido), 2)),
                       'detalle', jsonb_agg(jsonb_build_object('producto_id', id, 'nombre', nombre, 'unidad', unidad, 'comprado', entro, 'comprado_crc', case when v_a is not null then comprado_crc end,
                                    'cambio', cambio, 'ajuste', ajuste, 'ajuste_crc', round(ajuste * costo, 2), 'compartido', compartido, 'compras_a_confirmar', a_confirmar,
                                    'compras_sin_costo', compras_sin_costo, 'llego_por_foto', por_foto, 'llego_sin_confirmar', sin_confirmar)
                                  order by comprado_crc desc, lower(nombre), id)) from gas)) else '{}'::jsonb end
         || case when exists (select 1 from fil2 where motivo = 'no_tocaba') then jsonb_build_object('no_tocaba', (
              select jsonb_build_object('productos', count(*), 'comprado_crc', round(coalesce(sum(comprado_crc) filter (where not compartido), 0), 2),
                       'compartidos', jsonb_build_object('productos', count(*) filter (where compartido), 'comprado_crc', round(sum(comprado_crc) filter (where compartido), 2)),
                       'detalle', jsonb_agg(jsonb_build_object('producto_id', id, 'nombre', nombre, 'unidad', unidad, 'habia', habia, 'quedo', quedo, 'comprado', entro,
                                    'comprado_crc', case when v_a is not null then comprado_crc end, 'no_tocaba_desde', habia is null and not toca_a, 'no_tocaba_hasta', quedo is null and not toca_b,
                                    'compartido', compartido, 'compras_a_confirmar', a_confirmar) order by lower(nombre), id)) from fil2 where motivo = 'no_tocaba')) else '{}'::jsonb end
    into v_res;
  return v_res;
end $function$;

commit;
