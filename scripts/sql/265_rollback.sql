-- 265 · Vuelta atrás de «agregar producto que falta en el lugar» (aparato). Saca las dos funciones nuevas, vuelve
-- inv_ubicar_pendientes e inv_ubicar a la 251 (mismo texto: el md5 vuelve a 6abcb0d5… / f5f137c3…) y saca la fuente
-- 'aparato' (borra SOLO esas propuestas). NO toca inv_producto_lugar: lo agregado desde el aparato queda en su lugar
-- como asignación común (lo sacan desde «Lugares» si no va). Con la 265 en el ledger de prod, la vuelta atrás va como
-- migración nueva (regla 10), no borrando el .sql.
begin;
drop function if exists public.inv_aparato_agregar(text,uuid,uuid,uuid);
drop function if exists public.inv_aparato_productos(text,text);
-- inv_ubicar_pendientes y inv_ubicar tal cual la 251
create or replace function public.inv_ubicar_pendientes(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_area is null or p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if not (public._inv_puede_configurar(p_local, p_area) or public._inv_conteo_gerencia(p_local)) then
    raise exception 'no podés ver los productos de % en este local', p_area using errcode = '42501';
  end if;
  return jsonb_build_object(
    'puede', public._inv_puede_configurar(p_local, p_area),
    'lugares', coalesce((select jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden)
                                          order by lg.orden, lg.nombre, lg.id)
                           from public.inv_lugares lg
                          where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb),
    'por_confirmar', coalesce((
      select jsonb_agg(jsonb_build_object('producto_id', x.producto_id, 'nombre', p.nombre, 'unidad', p.unidad,
                                          'lugar_id', x.lugar_id, 'fuente', x.fuente, 'nombre_origen', x.nombre_origen,
                                          'ya_en', coalesce((
                                            select jsonb_agg(jsonb_build_object('id', o.id, 'nombre', o.nombre, 'area', o.area)
                                                             order by o.area, o.orden, o.nombre, o.id)
                                              from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
                                             where pl.producto_id = x.producto_id and pl.activo and o.baja_en is null
                                               and o.location_id = p_local and o.id <> x.lugar_id), '[]'::jsonb))
                       order by lg.orden, lg.nombre, x.fuente, p.nombre, p.id)
        from (select q.lugar_id, q.producto_id, 'planilla'::text as fuente, null::text as nombre_origen
                from public._inv_ubicar_planilla_pendientes(p_local, p_area) q
              union all
              select r.lugar_id, r.producto_id, 'sugerencia', r.nombre_origen
                from public.inv_ubicar_propuestas r
               where r.location_id = p_local and r.area = p_area and r.fuente = 'sugerencia' and r.estado = 'pendiente'
                 and not exists (select 1 from public.inv_ubicar_propuestas f
                                  where f.fuente = 'fuera_area' and f.estado = 'descartada' and f.location_id = p_local
                                    and f.area = p_area and f.producto_id = r.producto_id)) x
        join public.inv_productos p on p.id = x.producto_id and p.activo
        join public.inv_lugares lg on lg.id = x.lugar_id and lg.baja_en is null), '[]'::jsonb),
    'sin_ubicar', coalesce((
      select jsonb_agg(jsonb_build_object('producto_id', p.id, 'nombre', p.nombre, 'unidad', p.unidad) order by p.nombre, p.id)
        from public.inv_productos p
       where p.location_id = p_local and p.activo and public._inv_area_admite(p_area, p.area)
         and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                          where pl.producto_id = p.id and pl.activo and lg.baja_en is null and lg.location_id = p_local)
         and not exists (select 1 from public.inv_ubicar_propuestas r
                          where r.location_id = p_local and r.area = p_area and r.producto_id = p.id
                            and ((r.fuente = 'fuera_area' and r.estado = 'descartada')
                                 or (r.fuente = 'sugerencia' and r.estado = 'pendiente')))), '[]'::jsonb));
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
     where location_id = p_local and area = p_area and producto_id = p_producto and fuente = 'sugerencia'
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
delete from public.inv_ubicar_propuestas where fuente = 'aparato';
drop index if exists public.inv_ubicar_propuestas_aparato_uq;
drop index if exists public.inv_ubicar_propuestas_aparato_idx;
alter table public.inv_ubicar_propuestas drop constraint if exists inv_ubicar_propuestas_aparato_ck;
alter table public.inv_ubicar_propuestas drop constraint inv_ubicar_propuestas_fuente_check;
alter table public.inv_ubicar_propuestas add constraint inv_ubicar_propuestas_fuente_check
  check (fuente in ('planilla', 'sugerencia', 'fuera_area'));
alter table public.inv_ubicar_propuestas alter column creado_por set not null;
alter table public.inv_ubicar_propuestas drop column if exists aparato_id, drop column if exists empleado_id;
commit;
