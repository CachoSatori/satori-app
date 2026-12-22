-- 304 · Vuelta atrás: los cuerpos de la 249, la 265, la 270 y la 302. Se para si algún producto está HOY en lugares de las dos áreas: con
-- los cuerpos viejos cada área mostraría «lo suyo + toda la compra» y Barra + Cocina sumaría dos veces. Primero se saca de una.
-- Los períodos en que estuvo en las dos vuelven a sumarse en los dos totales (como en la 302). La tabla queda, sin acceso, como
-- rastro. Con la 304 en el ledger de prod, va como migración nueva (regla 10).
begin;
do $guarda304r$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._inv_lugar_productos_hacer(uuid,uuid[],uuid)', 'c273351a088475f47ddb22ebd1997804'),
      ('public.inv_aparato_agregar(text,uuid,uuid,uuid)', 'c2a9f0b0509cd2ccae6c7dbda8d2ab13'),
      ('public.inv_aparato_productos(text,text)', 'afd28a4c803771206e6ecb9753404b3d'),
      ('public.inv_consumo_real(text,text,date,date)', 'b774d2e106729bf7a082d1213d96a714'),
      ('public.inv_stock(text,text,date)', 'd8c2319c5a8d862dced41874cc72b3fb'),
      ('public.inv_ubicar(text,text,uuid,text,uuid,uuid)', 'afa0d539e5fad7efb1218ac04f458987')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '304 rollback: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
  -- que nadie ubique un producto mientras se mira
  lock table public.inv_producto_lugar in share row exclusive mode;
  select string_agg(distinct p.nombre, ', ') into v
    from public.inv_productos p
   where (select count(distinct lg.area) from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
           where pl.producto_id = p.id and pl.activo and lg.baja_en is null and lg.location_id = p.location_id) > 1;
  if v is not null then
    raise exception '304 rollback: todavía se cuentan en las dos áreas: %. Primero sacalos de una. Se para sin tocar nada', v;
  end if;
end $guarda304r$;
drop function public.inv_producto_compartir(text, uuid, boolean);

create or replace function public._inv_lugar_productos_hacer(p_lugar uuid, p_productos uuid[], p_por uuid)
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares; v_mal record;
begin
  select * into v from public.inv_lugares where id = p_lugar for update;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  p_productos := coalesce(p_productos, array[]::uuid[]);
  if cardinality(p_productos) <> (select count(distinct x) from unnest(p_productos) x) then
    raise exception 'un producto está repetido en la lista' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_productos) x
              where not exists (select 1 from public.inv_productos p where p.id = x and p.location_id = v.location_id and p.activo)) then
    raise exception 'un producto no es de este local o está inactivo' using errcode = '22023';
  end if;
  -- 247: el área del producto tiene que ser la del lugar (general va en cualquiera)
  select p.nombre, p.area into v_mal from unnest(p_productos) x join public.inv_productos p on p.id = x
   where not public._inv_area_admite(v.area, p.area) order by p.nombre limit 1;
  if found then
    raise exception 'el producto «%» es de %: no va en un lugar de %', v_mal.nombre, v_mal.area, v.area using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_productos) x join public.inv_producto_lugar pl on pl.producto_id = x and pl.activo
               join public.inv_lugares o on o.id = pl.lugar_id
              where o.area <> v.area and o.location_id = v.location_id) then
    raise exception 'un producto ya se cuenta en otra área de este local' using errcode = '23505';
  end if;
  update public.inv_producto_lugar set activo = false, baja_por = p_por, baja_en = now()
   where lugar_id = p_lugar and activo
     and (not (producto_id = any (p_productos))
          or orden <> array_position(p_productos, producto_id));
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  select v.location_id, p_lugar, x, o, p_por from unnest(p_productos) with ordinality u(x, o)
   where not exists (select 1 from public.inv_producto_lugar pl where pl.lugar_id = p_lugar and pl.producto_id = x and pl.activo);
  return cardinality(p_productos);
end $$;

create or replace function public.inv_ubicar(p_local text, p_area text, p_producto uuid, p_accion text, p_de uuid, p_a uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_prod public.inv_productos; v_a public.inv_lugares; v_bajas uuid[] := '{}'; v_altas uuid[] := '{}';
  v_prop jsonb := '[]'::jsonb; v_id uuid; v_nuevo uuid; v_estado text; v_final uuid; r record; v_pl uuid; v_pp uuid[];
begin
  if p_area is null or p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if p_accion is null or p_accion not in ('aca', 'otro', 'sacar', 'fuera') then
    raise exception 'acción desconocida' using errcode = '22023';
  end if;
  if not public._inv_puede_configurar(p_local, p_area) then
    raise exception 'no podés ubicar los productos de % en este local', p_area using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('inv-ubicar|' || p_local || '|' || coalesce(p_producto::text, '')));
  select * into v_prod from public.inv_productos where id = p_producto and location_id = p_local and activo;
  if not found then raise exception 'ese producto no es de este local o está inactivo' using errcode = '22023'; end if;
  if p_accion in ('aca', 'otro') and p_a is null then raise exception 'falta el lugar' using errcode = '22023'; end if;
  if p_accion = 'sacar' and p_de is null then raise exception 'falta de qué lugar sacarlo' using errcode = '22023'; end if;
  if p_de is not null then perform public._inv_ubicar_lugar(p_local, p_area, p_de); end if;
  if p_a is not null then
    v_a := public._inv_ubicar_lugar(p_local, p_area, p_a);
    -- 247: el área del producto tiene que ser la del lugar
    if not public._inv_area_admite(p_area, v_prod.area) then
      raise exception 'el producto «%» es de %: no va en un lugar de %', v_prod.nombre, v_prod.area, p_area using errcode = '22023';
    end if;
    -- 244: un producto se cuenta en una sola área por local
    if exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
                where pl.producto_id = p_producto and pl.activo and o.baja_en is null
                  and o.location_id = p_local and o.area <> p_area) then
      raise exception 'el producto «%» ya se cuenta en otra área de este local', v_prod.nombre using errcode = '23505';
    end if;
  end if;

  -- Pares de la planilla que resuelve este toque: se toman ANTES de dar de baja (después ya no están activos)
  select coalesce(array_agg(q.lugar_id), '{}') into v_pp from public._inv_ubicar_planilla_pendientes(p_local, p_area) q
   where q.producto_id = p_producto and (p_accion = 'fuera' or q.lugar_id = coalesce(p_de, p_a));

  -- Bajas en inv_producto_lugar
  if p_accion in ('otro', 'sacar') and p_de is not null and p_de is distinct from p_a then
    for v_pl in update public.inv_producto_lugar set activo = false, baja_por = auth.uid(), baja_en = now()
                 where lugar_id = p_de and producto_id = p_producto and activo returning id loop
      v_bajas := v_bajas || v_pl;
    end loop;
  elsif p_accion = 'fuera' then
    for v_pl in update public.inv_producto_lugar pl set activo = false, baja_por = auth.uid(), baja_en = now()
                  from public.inv_lugares lg
                 where lg.id = pl.lugar_id and lg.location_id = p_local and lg.area = p_area
                   and pl.producto_id = p_producto and pl.activo returning pl.id loop
      v_bajas := v_bajas || v_pl;
    end loop;
  end if;
  -- Alta en el lugar «a» (al final), si no estaba
  if p_accion in ('aca', 'otro')
     and not exists (select 1 from public.inv_producto_lugar where lugar_id = p_a and producto_id = p_producto and activo) then
    insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
    values (p_local, p_a, p_producto,
            coalesce((select max(orden) from public.inv_producto_lugar where lugar_id = p_a and activo), 0) + 1, auth.uid())
    returning id into v_nuevo;
    v_altas := v_altas || v_nuevo;
  end if;

  -- Propuestas que resuelve este toque (se guarda el estado anterior para deshacer)
  v_estado := case p_accion when 'aca' then 'confirmada' when 'otro' then 'movida' else 'descartada' end;
  v_final := case when p_accion in ('aca', 'otro') then p_a end;
  for r in
    -- planilla: pares pendientes del lugar «de» (o «a» si no vino «de»); en «fuera», todos los del área
    select x as lugar_id from unnest(v_pp) x
  loop
    insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, fuente, estado, lugar_final,
                                              creado_por, resuelto_por, resuelto_en)
    values (p_local, p_area, p_producto, r.lugar_id, 'planilla', v_estado, v_final, auth.uid(), auth.uid(), now())
    on conflict (lugar_id, producto_id) where fuente = 'planilla'
    do update set estado = excluded.estado, lugar_final = excluded.lugar_final,
                  resuelto_por = excluded.resuelto_por, resuelto_en = excluded.resuelto_en
    returning id into v_id;
    v_prop := v_prop || jsonb_build_object('id', v_id, 'estado', 'pendiente', 'lugar_final', null,
                                           'resuelto_por', null, 'resuelto_en', null);
  end loop;
  for r in
    select * from public.inv_ubicar_propuestas
     where location_id = p_local and area = p_area and producto_id = p_producto and fuente in ('sugerencia', 'aparato') -- 265
       and estado = 'pendiente' and (p_accion = 'fuera' or lugar_id = coalesce(p_de, p_a))
     for update
  loop
    v_prop := v_prop || jsonb_build_object('id', r.id, 'estado', r.estado, 'lugar_final', r.lugar_final,
                                           'resuelto_por', r.resuelto_por, 'resuelto_en', r.resuelto_en);
    update public.inv_ubicar_propuestas set estado = v_estado, lugar_final = v_final, resuelto_por = auth.uid(), resuelto_en = now()
     where id = r.id;
  end loop;
  -- Marca «no se guarda en esta área»: se pone con «fuera» y se anula al ubicarlo en el área
  if p_accion = 'fuera' then
    if not exists (select 1 from public.inv_ubicar_propuestas where fuente = 'fuera_area' and estado = 'descartada'
                     and location_id = p_local and area = p_area and producto_id = p_producto) then
      insert into public.inv_ubicar_propuestas (location_id, area, producto_id, fuente, estado, creado_por, resuelto_por, resuelto_en)
      values (p_local, p_area, p_producto, 'fuera_area', 'descartada', auth.uid(), auth.uid(), now()) returning id into v_id;
      v_prop := v_prop || jsonb_build_object('id', v_id, 'estado', 'anulada', 'lugar_final', null,
                                             'resuelto_por', null, 'resuelto_en', null);
    end if;
  elsif p_accion in ('aca', 'otro') then
    for r in select * from public.inv_ubicar_propuestas where fuente = 'fuera_area' and estado = 'descartada'
               and location_id = p_local and area = p_area and producto_id = p_producto for update loop
      v_prop := v_prop || jsonb_build_object('id', r.id, 'estado', r.estado, 'lugar_final', null,
                                             'resuelto_por', r.resuelto_por, 'resuelto_en', r.resuelto_en);
      update public.inv_ubicar_propuestas set estado = 'anulada', resuelto_por = auth.uid(), resuelto_en = now() where id = r.id;
    end loop;
  end if;

  insert into public.inv_ubicar_acciones (location_id, area, producto_id, accion, de_lugar, a_lugar, pl_bajas, pl_altas, propuestas, por)
  values (p_local, p_area, p_producto, p_accion, p_de, p_a, v_bajas, v_altas, v_prop, auth.uid())
  returning id into v_id;
  return jsonb_build_object('accion', v_id, 'producto_id', p_producto,
                            'lugares', public._inv_ubicar_lugares_de(p_local, p_producto));
end $$;

create or replace function public.inv_aparato_agregar(p_credencial text, p_lugar uuid, p_producto uuid, p_empleado uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_aparato(p_credencial);
  lg public.inv_lugares; v_prod public.inv_productos; v_pl uuid; v_orden int; v_prop uuid;
begin
  select * into lg from public.inv_lugares where id = p_lugar;
  if not found or lg.baja_en is not null or lg.location_id <> d.location_id or not (lg.area = any (d.areas)) then
    raise exception 'el lugar no es de este aparato' using errcode = '42501';
  end if;
  if p_empleado is null or not exists (select 1 from public._inv_conteo_empleados(d.location_id) x where x.id = p_empleado) then
    raise exception 'elegí quién cuenta antes de agregar' using errcode = '22023';
  end if;
  select * into v_prod from public.inv_productos where id = p_producto and location_id = d.location_id and activo;
  if not found then raise exception 'ese producto no es de este local o está inactivo' using errcode = '22023'; end if;
  if not public._inv_area_admite(lg.area, v_prod.area) then
    raise exception 'el producto «%» es de %: no va en un lugar de %', v_prod.nombre, v_prod.area, lg.area using errcode = '22023';
  end if;
  -- mismo candado que inv_ubicar (251): un producto, un toque a la vez
  perform pg_advisory_xact_lock(hashtext('inv-ubicar|' || d.location_id || '|' || p_producto::text));
  if exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
              where pl.producto_id = p_producto and pl.activo and o.baja_en is null
                and o.location_id = d.location_id and o.area <> lg.area) then
    raise exception 'el producto «%» ya se cuenta en otra área de este local', v_prod.nombre using errcode = '23505';
  end if;
  select id, orden into v_pl, v_orden from public.inv_producto_lugar where lugar_id = p_lugar and producto_id = p_producto and activo;
  if found then
    return jsonb_build_object('ya_estaba', true, 'lugar_id', p_lugar,
                              'producto', jsonb_build_object('id', v_prod.id, 'nombre', v_prod.nombre, 'unidad', v_prod.unidad, 'orden', v_orden));
  end if;
  -- anti-abuso: un aparato no llena los lugares de productos (30 en 24 h; 15 pendientes por lugar)
  perform pg_advisory_xact_lock(hashtext('inv-aparato-agregar|' || d.id::text));
  if (select count(*) from public.inv_ubicar_propuestas
       where fuente = 'aparato' and aparato_id = d.id and creado_en > now() - interval '24 hours') >= 30 then
    raise exception 'este aparato ya agregó 30 productos hoy: avisá al jefe del área' using errcode = '54000';
  end if;
  if (select count(*) from public.inv_ubicar_propuestas
       where fuente = 'aparato' and lugar_id = p_lugar and estado = 'pendiente') >= 15 then
    raise exception 'este lugar ya tiene 15 productos por confirmar: avisá al jefe del área' using errcode = '54000';
  end if;
  v_orden := coalesce((select max(orden) from public.inv_producto_lugar where lugar_id = p_lugar and activo), 0) + 1;
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  values (d.location_id, p_lugar, p_producto, v_orden, d.habilitado_por)
  returning id into v_pl;
  insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, fuente, aparato_id, empleado_id)
  values (d.location_id, lg.area, p_producto, p_lugar, 'aparato', d.id, p_empleado)
  returning id into v_prop;
  return jsonb_build_object('ya_estaba', false, 'lugar_id', p_lugar, 'propuesta', v_prop,
                            'producto', jsonb_build_object('id', v_prod.id, 'nombre', v_prod.nombre, 'unidad', v_prod.unidad, 'orden', v_orden));
end $$;

create or replace function public.inv_aparato_productos(p_credencial text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if p_area is null or not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad,
             'lugares', coalesce((select jsonb_agg(lg.nombre order by lg.orden, lg.nombre, lg.id)
                                    from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                                   where pl.producto_id = p.id and pl.activo and lg.baja_en is null
                                     and lg.location_id = d.location_id and lg.area = p_area), '[]'::jsonb))
           order by p.nombre, p.id)
      from public.inv_productos p
     where p.location_id = d.location_id and p.activo and public._inv_area_admite(p_area, p.area)
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and o.baja_en is null
                          and o.location_id = d.location_id and o.area <> p_area)), '[]'::jsonb);
end $$;

create or replace function public.inv_stock(p_local text, p_area text, p_fecha date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_fecha date := coalesce(p_fecha, public._inv_hoy_cr()); v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al stock de este local' using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  with anclas as (select a.fecha from public._inv_anclas(p_local, p_area, v_fecha) a),
  lin as (     -- lo contado por producto en cada fecha anclada (suma de sus lugares)
    select l.producto_id, e.fecha_conteo, sum(l.cantidad) as cant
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
    select distinct on (pr.producto_id) pr.producto_id, x.fecha_conteo as ancla, x.cant as conteo
      from prods pr left join lin x on x.producto_id = pr.producto_id
     order by pr.producto_id, x.fecha_conteo desc nulls last),
  flujos as (
    select b.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from base b
      join public.inv_movimientos m on m.producto_id = b.producto_id and m.location_id = p_local
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= b.ancla
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) <= v_fecha
     where b.ancla is not null
     group by b.producto_id)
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
              'stock', case when b.ancla is null or coalesce(f.sin_regla, 0) > 0 then null else b.conteo + coalesce(f.neto, 0) end,
              'negativo', b.ancla is not null and coalesce(f.sin_regla, 0) = 0 and b.conteo + coalesce(f.neto, 0) < 0,
              'sin_total', b.ancla is null,
              'sin_regla', coalesce(f.sin_regla, 0),
              'compras_a_confirmar', coalesce(f.a_confirmar, 0))
            order by p.nombre, b.producto_id), '[]'::jsonb))
    into v_res
    from base b join public.inv_productos p on p.id = b.producto_id
    left join flujos f on f.producto_id = b.producto_id;
  return v_res;
end $$;

create or replace function public.inv_consumo_real(p_local text, p_area text, p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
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
    select env.k, env.lugar_id, l.producto_id, l.cantidad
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
  tot as (                   -- total contado por producto y fecha: solo con TODOS sus lugares «ok» (D-RC-5 a)
    select producto_id, k,
           case when bool_and(estado = 'ok') filter (where estado <> 'no_esta') then sum(cantidad) end as total,   -- 302: sin ningún otro lugar, null (nunca cero)
           count(*) filter (where estado <> 'no_esta') as lugares,
           bool_and(estado = 'no_esta') as sin_lugar,   -- 302
           array_agg(distinct area) as areas,
           coalesce(jsonb_agg(jsonb_build_object('lugar', nombre, 'estado', estado)
                                       || case when lugar_a_medias then '{"a_medias": true}'::jsonb else '{}'::jsonb end order by nombre)
                      filter (where estado not in ('ok', 'no_esta')), '[]'::jsonb) as faltan
      from est group by producto_id, k),
  prods as (                 -- productos del área: con lugar activo del área hoy, o con un lugar del área en A o en B
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
    union
    select producto_id from est where area = p_area),
  flu as (                   -- [A, B): compras y NC vigentes suman; «a confirmar» aparte; otro tipo vigente = sin regla
    select m.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from public.inv_movimientos m join prods pr on pr.producto_id = m.producto_id
     where v_a is not null and m.location_id = p_local
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
     group by m.producto_id),
  fil as (
    select p.id, p.nombre, p.unidad,
           ta.total as habia, tb.total as quedo,
           case when v_a is not null then round(coalesce(f.neto, 0), 4) end as entro,
           coalesce(f.sin_regla, 0) as sin_regla, coalesce(f.a_confirmar, 0) as a_confirmar,
           ta.faltan as faltan_a, tb.faltan as faltan_b, ta.lugares as lugares_a, tb.lugares as lugares_b,
           coalesce(tb.sin_lugar, false) as sin_lugar_b, coalesce(ta.sin_lugar, false) as sin_lugar_a,   -- 302
           (select array_agg(distinct x order by x) from unnest(coalesce(ta.areas, '{}') || coalesce(tb.areas, '{}')) x
             where x <> p_area) as otras_areas,
           case when ta.total is not null and tb.total is not null and coalesce(f.sin_regla, 0) = 0
                then round(ta.total + coalesce(f.neto, 0) - tb.total, 4) end as se_gasto,
           c.costo, c.fuente
      from prods pr
      join public.inv_productos p on p.id = pr.producto_id and p.location_id = p_local
      left join tot ta on ta.producto_id = p.id and ta.k = 'a'
      left join tot tb on tb.producto_id = p.id and tb.k = 'b'
      left join flu f on f.producto_id = p.id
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
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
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
           'se_gasto_crc', (select round(coalesce(sum(colones), 0), 2) from fil2 where se_gasto >= 0 and colones is not null),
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
                       'otras_areas', to_jsonb(coalesce(f.otras_areas, '{}'::text[])))
                     order by abs(f.colones) desc nulls last, f.motivo = 'ok' desc, lower(f.nombre), f.id)
                from fil2 f), '[]'::jsonb))
    into v_res;
  return v_res;
end $$;

drop function public.inv_compartidos_lista(text);
drop function public._inv_compartidos(text);
drop function public._inv_compartidos_marcados(text, uuid[]);

commit;
