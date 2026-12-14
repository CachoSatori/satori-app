-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 265 · Conteo: agregar en el momento un producto que falta en el lugar (por confirmar)  ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Decisión del dueño (14-dic, pop-up): si en un lugar falta un producto, CUALQUIERA que cuenta en el aparato lo puede
-- agregar en el momento: lo busca en el catálogo del área, se suma a ese lugar, se cuenta enseguida y queda «por
-- confirmar» para el jefe del área, el owner o el manager, que lo confirman o lo sacan en Lugares → Ubicar productos →
-- Por confirmar (la 251).
--
-- Esquema mínimo, sobre la estructura de propuestas de la 251:
--   · inv_ubicar_propuestas: fuente nueva 'aparato' + aparato_id (inv_dispositivos) + empleado_id (quien eligió «Soy…»).
--     creado_por pasa a admitir null SOLO con fuente 'aparato' (no hay sesión: el rastro es aparato + empleado + hora).
--     Una sola propuesta 'aparato' pendiente por (lugar, producto).
--   · inv_producto_lugar: la fila nueva es una asignación común de la 244 (por = quien habilitó el aparato, que es
--     responsable del aparato; el rastro fino queda en la propuesta). Así el producto aparece YA para contar en todos
--     los aparatos (el catálogo de la 254 lee inv_producto_lugar activo) y sale de «Sin ubicar».
-- Funciones:
--   · inv_aparato_productos(credencial, área) [anon, authenticated: credencial como las demás de /aparato]: los
--     productos activos que admite el área y que NO se cuentan en la otra área del local (regla de la 244), con los
--     lugares del área donde ya están. Solo id, nombre, unidad, lugares: nunca stock, costo ni proveedor.
--   · inv_aparato_agregar(credencial, lugar, producto, empleado) [anon, authenticated]: valida aparato (revocado,
--     vencido o sin uso: 42501), lugar del aparato y de un área del aparato (42501), empleado del local (22023),
--     producto activo del local y del área (22023), no en la otra área (23505); si ya está en el lugar, no hace nada
--     (ya_estaba). Anti-abuso: 30 agregados por aparato en 24 h y 15 pendientes por lugar (54000).
--   · inv_ubicar_pendientes (251, reemplazada, guarda md5): «por confirmar» suma las filas 'aparato' pendientes que
--     siguen en su lugar, con agregado_por, aparato y agregado_en.
--   · inv_ubicar (251, reemplazada, guarda md5): «✓ Va acá», «Otro lugar», «Sacar» y «✗» resuelven también la
--     propuesta 'aparato' (antes solo 'sugerencia'). Deshacer sigue igual (guarda el estado anterior).
-- No toca: cash_movements (I5), sagrados, conteos, inv_productos, inv_movimientos, el catálogo del conteo ni las
-- funciones de envío. Sin pg_net. Vuelta atrás: scripts/sql/265_rollback.sql. Pruebas: scripts/sql/265_pruebas.sql.

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda265$
declare v_md5 text;
begin
  if to_regclass('public.inv_ubicar_propuestas') is null or to_regprocedure('public._inv_aparato(text)') is null
     or to_regprocedure('public._inv_conteo_empleados(text)') is null or to_regprocedure('public._inv_area_admite(text,text)') is null then
    raise exception '265: falta la 244/247/251: se para sin tocar nada';
  end if;
  if to_regprocedure('public.inv_aparato_agregar(text,uuid,uuid,uuid)') is not null
     or to_regprocedure('public.inv_aparato_productos(text,text)') is not null
     or exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'inv_ubicar_propuestas' and column_name in ('aparato_id', 'empleado_id')) then
    raise exception '265: lo de la 265 ya existe: se para sin tocar nada';
  end if;
  -- R13: las dos funciones que se reemplazan tienen que ser las de la 251 (staging = 14-dic; prod: re-leer, PASE-265 §2)
  select md5(pg_get_functiondef('public.inv_ubicar_pendientes(text,text)'::regprocedure)) into v_md5;
  if v_md5 <> '6abcb0d574973731ed74ab9e9673ac42' then
    raise exception '265: inv_ubicar_pendientes cambió (md5 %): se para sin tocar nada', v_md5;
  end if;
  select md5(pg_get_functiondef('public.inv_ubicar(text,text,uuid,text,uuid,uuid)'::regprocedure)) into v_md5;
  if v_md5 <> 'f5f137c3ae0a1d5e5867d8a6bf2f350c' then
    raise exception '265: inv_ubicar cambió (md5 %): se para sin tocar nada', v_md5;
  end if;
end $guarda265$;

-- ── 1. Esquema ─────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.inv_ubicar_propuestas
  add column aparato_id  uuid references public.inv_dispositivos (id),
  add column empleado_id uuid references public.employees (id);
alter table public.inv_ubicar_propuestas drop constraint inv_ubicar_propuestas_fuente_check;
alter table public.inv_ubicar_propuestas add constraint inv_ubicar_propuestas_fuente_check
  check (fuente in ('planilla', 'sugerencia', 'fuera_area', 'aparato'));
alter table public.inv_ubicar_propuestas alter column creado_por drop not null;
alter table public.inv_ubicar_propuestas add constraint inv_ubicar_propuestas_aparato_ck
  check ((fuente = 'aparato') = (aparato_id is not null) and (fuente = 'aparato') = (empleado_id is not null)
         and (creado_por is not null or fuente = 'aparato'));
create unique index inv_ubicar_propuestas_aparato_uq on public.inv_ubicar_propuestas (lugar_id, producto_id)
  where fuente = 'aparato' and estado = 'pendiente';
create index inv_ubicar_propuestas_aparato_idx on public.inv_ubicar_propuestas (aparato_id, creado_en) where fuente = 'aparato';

-- ── 2. Catálogo del área para agregar (aparato) ────────────────────────────────────────────────────────────────────
create function public.inv_aparato_productos(p_credencial text, p_area text)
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

-- ── 3. Agregar al lugar (aparato) ──────────────────────────────────────────────────────────────────────────────────
create function public.inv_aparato_agregar(p_credencial text, p_lugar uuid, p_producto uuid, p_empleado uuid)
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

-- ── 4. «Por confirmar» con lo agregado en el conteo (251 + bloque «265») ───────────────────────────────────────────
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
                                          -- 265: lo agregado en el conteo (quién eligió «Soy…», qué aparato, cuándo)
                                          'agregado_por', x.agregado_por, 'aparato', x.aparato, 'agregado_en', x.agregado_en,
                                          'ya_en', coalesce((
                                            select jsonb_agg(jsonb_build_object('id', o.id, 'nombre', o.nombre, 'area', o.area)
                                                             order by o.area, o.orden, o.nombre, o.id)
                                              from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
                                             where pl.producto_id = x.producto_id and pl.activo and o.baja_en is null
                                               and o.location_id = p_local and o.id <> x.lugar_id), '[]'::jsonb))
                       order by lg.orden, lg.nombre, x.fuente, p.nombre, p.id)
        from (select q.lugar_id, q.producto_id, 'planilla'::text as fuente, null::text as nombre_origen,
                     null::text as agregado_por, null::text as aparato, null::timestamptz as agregado_en
                from public._inv_ubicar_planilla_pendientes(p_local, p_area) q
              union all
              select r.lugar_id, r.producto_id, 'sugerencia', r.nombre_origen, null, null, null
                from public.inv_ubicar_propuestas r
               where r.location_id = p_local and r.area = p_area and r.fuente = 'sugerencia' and r.estado = 'pendiente'
                 and not exists (select 1 from public.inv_ubicar_propuestas f
                                  where f.fuente = 'fuera_area' and f.estado = 'descartada' and f.location_id = p_local
                                    and f.area = p_area and f.producto_id = r.producto_id)
              union all
              -- 265: agregado en el conteo desde un aparato, mientras siga en ese lugar
              select r.lugar_id, r.producto_id, 'aparato', null,
                     (select x.nombre from public._inv_conteo_empleados(p_local) x where x.id = r.empleado_id),
                     (select d.nombre from public.inv_dispositivos d where d.id = r.aparato_id), r.creado_en
                from public.inv_ubicar_propuestas r
               where r.location_id = p_local and r.area = p_area and r.fuente = 'aparato' and r.estado = 'pendiente'
                 and exists (select 1 from public.inv_producto_lugar pl
                              where pl.lugar_id = r.lugar_id and pl.producto_id = r.producto_id and pl.activo)) x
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

-- ── 5. Un toque de «Ubicar productos» resuelve también lo agregado en el conteo (251 + «265») ─────────────────────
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

-- ── 6. Permisos ────────────────────────────────────────────────────────────────────────────────────────────────────
-- Las de /aparato: como inv_aparato_catalogo (la credencial es la llave; sin credencial válida, 42501).
do $permisos265$
declare f text;
begin
  foreach f in array array['public.inv_aparato_productos(text,text)', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  -- las reemplazadas conservan sus permisos (create or replace no los toca); se reafirman igual que en la 251
  foreach f in array array['public.inv_ubicar_pendientes(text,text)', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $permisos265$;

commit;
