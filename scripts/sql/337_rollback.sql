-- 337 · Vuelta atrás: inv_stock e inv_consumo_real como los deja la 336 y _inv_frecuencia, _inv_toca e inv_conteo_frecuencias como las deja la 332; saca las tres internas nuevas.
-- No hay datos que devolver: la 337 no escribe nada. Las frecuencias guardadas quedan (vuelven a no usarse) y los mensuales sin contar un lunes
-- salen otra vez como «falta». Va ANTES que la vuelta atrás de la 336 y de la 332, y DESPUÉS de la de las partes 3 y 5 (338, 339). Con la 337 en
-- el ledger de prod va como migración nueva (regla 10).
begin;
do $guarda337r$
declare v_dep text;
begin
  if to_regprocedure('public._inv_frecuencia_tramos(text,uuid)') is null then raise exception '337 rollback: la 337 no está: se para sin tocar nada'; end if;
  select string_agg(p.oid::regprocedure::text, ', ') into v_dep from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosrc ~ '_inv_frecuencia_(tramos|rige|toca)'
     and p.proname not in ('_inv_frecuencia', '_inv_toca', '_inv_frecuencia_tramos', 'inv_conteo_frecuencias', 'inv_stock', 'inv_consumo_real');
  if v_dep is not null then raise exception '337 rollback: todavía la usan %: primero la vuelta atrás de esa parte', v_dep; end if;
end $guarda337r$;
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
  base as (    -- por producto: la última fecha anclada en que se contó (sin ninguna: sin total)
    select distinct on (pr.producto_id) pr.producto_id, x.fecha_conteo as ancla, x.cant as conteo, x.momento
      from prods pr left join lin x on x.producto_id = pr.producto_id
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
            order by p.nombre, b.producto_id), '[]'::jsonb))
    into v_res
    from base b join public.inv_productos p on p.id = b.producto_id
    left join flujos f on f.producto_id = b.producto_id
    left join otra o on o.producto_id = b.producto_id;   -- 304
  return v_res;
end $function$;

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
           case when nx.producto_id is not null and li.producto_id is null then 'no_esta'   -- 302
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
      left join noe nx on nx.lugar_id = a.lugar_id and nx.k = a.k and nx.producto_id = a.producto_id),
  per as (                   -- 304: compartidos de verdad (_inv_compartidos): en qué áreas tuvo lugar en A o en B
    select est.producto_id, array_agg(distinct est.area) as areas, bool_or(est.k = 'a') as en_a
      from est join public._inv_compartidos(p_local) c(id) on c.id = est.producto_id group by est.producto_id),
  nue as (                   -- 304: área que en B lo cuenta y en A todavía no lo tenía: en A falta su número (no es un cero)
    select b.producto_id, jsonb_agg(jsonb_build_object('lugar', b.nombre, 'estado', 'todavia_no', 'area', b.area) order by b.nombre) as faltan
      from est b join per on per.producto_id = b.producto_id and per.en_a
     where b.k = 'b' and b.estado <> 'no_esta'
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
                      filter (where estado not in ('ok', 'no_esta')), '[]'::jsonb) as faltan
      from est group by producto_id, k),
  prods as (                 -- productos del área: con lugar activo del área hoy, o con un lugar del área en A o en B
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
       and not exists (select 1 from per where per.producto_id = pl.producto_id and not (p_area = any (per.areas)))   -- 304: ese período era solo de la otra área
    union
    select producto_id from est where area = p_area),
  mom as (                   -- 336: a qué hora se contó cada producto en cada fecha (el último de sus lugares; tope, el fin del día siguiente)
    select lin.producto_id, max(greatest((v_a::timestamp at time zone 'America/Costa_Rica'), least(coalesce(lin.contado_en, v_a::timestamp at time zone 'America/Costa_Rica'), ((v_a + 2)::timestamp at time zone 'America/Costa_Rica')))) filter (where lin.k = 'a') as a,
           max(greatest((v_b::timestamp at time zone 'America/Costa_Rica'), least(coalesce(lin.contado_en, v_b::timestamp at time zone 'America/Costa_Rica'), ((v_b + 2)::timestamp at time zone 'America/Costa_Rica')))) filter (where lin.k = 'b') as b
      from lin group by lin.producto_id),
  llg as materialized (      -- 336: cada movimiento contra los dos conteos. Con hora de llegada manda la hora; sin hora, la fecha de la factura
    select m.producto_id, m.cantidad, m.tipo, m.estado, m.recibido_en is not null as con_hora,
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
           coalesce(sum(m.cantidad) filter (where m.tras_a and m.antes_b and m.fecha_tras_b and m.con_hora and m.estado = 'vigente' and m.tipo = 'compra'), 0) as movio_b
      from llg m
     group by m.producto_id),
  fil as (
    select p.id, p.nombre, p.unidad,
           case when nue.producto_id is null then ta.total end as habia, tb.total as quedo,   -- 304
           coalesce(cardinality(per.areas) = 2, false) as compartido,   -- 304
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
           case when sin_lugar_b or sin_lugar_a then 'sin_lugar'   -- 302: dijeron que no está donde se contaba, y no tiene otro lugar contado
                when v_a is null then 'primer_conteo'
                when habia is null then 'falta_a'
                when quedo is null then 'falta_b'
                when sin_regla > 0 then 'sin_regla'
                when se_gasto < 0 then 'negativo'
                else 'ok' end as motivo
      from fil),
  sin_lugar as (             -- comprado en el período y sin ningún lugar de conteo activo (de eso no hay consumo real)
    select count(distinct p.id) as productos, round(coalesce(sum(m.cantidad * m.costo_crc), 0), 2) as comprado
      from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
     where v_a is not null and m.location_id = p_local and p.location_id = p_local
       and m.tipo = 'compra' and m.estado = 'vigente' and coalesce(p.inventariable, true)
       and public._inv_area_admite(p_area, p.area)   -- del área (regla de la 247: barra ← barra · cocina ← cocina, sushi · general → las dos)
       and m.fecha >= v_a and m.fecha < v_b   -- 336: esto es plata comprada, va por la fecha de la factura
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and lg.baja_en is null))
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'desde', v_a, 'hasta', v_b,
           'dias', case when v_a is not null and v_b is not null then v_b - v_a end,
           'regla', 'ancla por producto (D-RC-5): con número en todos sus lugares, aprobados, en las dos fechas',
           'debio_gastarse', null,
           'cobertura', jsonb_build_object(
              'productos', (select count(*) from fil2),
              'con_total_desde', (select count(*) from fil2 where habia is not null),
              'con_total_hasta', (select count(*) from fil2 where quedo is not null),
              'con_consumo', (select count(*) from fil2 where se_gasto is not null),
              'negativos', (select count(*) from fil2 where se_gasto < 0),
              'sin_costo', (select count(*) from fil2 where se_gasto >= 0 and costo is null),
              'parcial', (select count(*) from fil2 where se_gasto is null) > 0),
           'se_gasto_crc', (select round(coalesce(sum(colones), 0), 2) from fil2 where se_gasto >= 0 and colones is not null and not compartido),   -- 304
           -- 304: lo compartido va aparte: la misma línea sale en Barra y en Cocina y se suma UNA vez. Sin ningún gasto: null, no 0
           'compartidos', (select jsonb_build_object('productos', count(*), 'con_consumo', count(se_gasto),
                                                     'negativos', count(*) filter (where se_gasto < 0),
                                                     'sin_costo', count(*) filter (where se_gasto >= 0 and costo is null),
                                                     'se_gasto_crc', round(sum(colones) filter (where se_gasto >= 0), 2))
                             from fil2 where compartido),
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
                from fil2 f), '[]'::jsonb))
    into v_res;
  return v_res;
end $function$;

create or replace function public._inv_frecuencia(p_local text, p_producto uuid, p_fecha date)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select f.frecuencia from public.inv_conteo_frecuencia f
                    where f.location_id = p_local and f.producto_id = p_producto and f.desde <= p_fecha
                    order by f.desde desc, f.n desc limit 1), 'semanal')
$$;

-- ¿Se cuenta en esa fecha de conteo? p_fecha es la que da _inv_conteo_fecha (lunes o día 1).
create or replace function public._inv_toca(p_local text, p_producto uuid, p_fecha date)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case public._inv_frecuencia(p_local, p_producto, p_fecha)
           when 'nunca' then false when 'mensual' then extract(day from p_fecha) = 1 else true end
$$;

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
      select jsonb_agg(jsonb_build_object('producto_id', p.id, 'ahora', a.j, 'proxima', x.j) order by lower(p.nombre), p.id)
        from public.inv_productos p
        left join lateral (
          select jsonb_build_object('frecuencia', f.frecuencia, 'desde', f.desde, 'motivo', f.motivo, 'en', f.en,
                                    'por', (select q.full_name from public.profiles q where q.id = f.por)) as j
            from public.inv_conteo_frecuencia f where f.location_id = p_local and f.producto_id = p.id and f.desde <= v_hoy
           order by f.desde desc, f.n desc limit 1) a on true
        left join lateral (
          select jsonb_build_object('frecuencia', f.frecuencia, 'desde', f.desde, 'motivo', f.motivo, 'en', f.en,
                                    'por', (select q.full_name from public.profiles q where q.id = f.por)) as j
            from public.inv_conteo_frecuencia f where f.location_id = p_local and f.producto_id = p.id and f.desde > v_hoy
           order by f.desde desc, f.n desc limit 1) x on true
       where p.location_id = p_local and (a.j is not null or x.j is not null)
         and (p_area is null or public._inv_area_admite(p_area, p.area))), '[]'::jsonb));
end $$;

drop function public._inv_frecuencia_tramos(text, uuid);
drop function public._inv_frecuencia_toca(text, date);
drop function public._inv_frecuencia_rige(text, uuid, date, timestamptz);
commit;
