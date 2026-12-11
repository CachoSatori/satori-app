-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 251 · Inventario: ubicar productos (confirmar, sin ubicar, buscar y mover)             ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Pedido del dueño (11-dic): una lista simple para el jefe de Barra o de Cocina con los productos que la planilla puso
-- en un lugar (o que se sugieren para los «sin mapear»), un toque para confirmar si se guardan ahí o no, y un buscador
-- para cambiar dónde está guardado un producto.
--
-- Por qué hace falta esquema: la 249 carga las asignaciones de la planilla (inv_producto_lugar.origen_id) pero no
-- guarda si una persona las confirmó; los «sin mapear» quedaron en un archivo fuera de la base. Lo mínimo:
--   · inv_ubicar_propuestas: qué se propuso y qué decidió el jefe. Tres fuentes:
--       planilla   → una asignación importada por la 249 (par lugar–producto). Pendiente = sin fila o fila «pendiente»;
--                    la fila se crea al decidir (no hace falta sembrar nada: sigue a la 249 sola).
--       sugerencia → un «sin mapear» con su producto más parecido, cargado por inv_ubicar_propuestas_cargar (dueño de
--                    la base, sin EXECUTE para la API), repetible por origen_id.
--       fuera_area → marca «este producto no se guarda en esta área» (lo saca de «Sin ubicar» de esa área).
--   · inv_ubicar_acciones: cada toque, con lo que cambió (filas de inv_producto_lugar dadas de baja y creadas, estado
--     anterior de las propuestas), para «Deshacer» exacto. Solo inserción; deshacer marca deshecha_por/_en.
-- Funciones (authenticated; el permiso lo decide la base con _inv_puede_configurar de la 244: owner, manager del local
-- y jefe vigente de ESA área y ESE local; la gerencia de _inv_conteo_gerencia, contador incluido, LEE como en
-- inv_lugares de la 244):
--   · inv_ubicar_pendientes(local, área): lugares, «por confirmar» (con «también está en»: los otros lugares del
--     producto en el local) y «sin ubicar», más «puede» (si quien mira puede tocar). Solo id, nombre, unidad y lugar:
--     ni costo, ni proveedor, ni stock.
--   · inv_ubicar_buscar(local, área): los productos que admite el área con todos sus lugares del local (lo que muestra
--     «Buscar producto»); mismas columnas que inv_lugar_catalogo de la 247, pero la gerencia también lee.
--   · inv_ubicar(local, área, producto, acción, de, a): aca · otro · sacar · fuera. Reglas de la 247 (área del
--     producto: barra ← barra · cocina ← cocina, sushi · general → cualquiera) y de la 244 (un producto, un área por
--     local). Agregar a un lugar nunca saca de los otros lugares (un producto puede estar en dos estantes).
--   · inv_ubicar_deshacer(acción): solo quien la hizo, solo si nada cambió después en ese producto. Reactiva LA MISMA
--     fila de inv_producto_lugar que se dio de baja (conserva su id y su origen_id de la 249) y da de baja las que
--     creó el toque; no inserta filas nuevas.
-- No toca: funciones de la 244/247/249, inv_productos, inv_movimientos, conteos, Caja (cash_movements, I5), sagrados ni
-- datos existentes. anon: nada. Requiere la 247 y la 249 (guarda); usa _inv_conteo_gerencia de la 244.
-- Vuelta atrás: scripts/sql/251_rollback.sql. Pruebas y mutaciones: scripts/sql/251_pruebas.sql (+ .py).

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda251$
begin
  if to_regprocedure('public._inv_area_admite(text,text)') is null or to_regprocedure('public.inv_lugar_catalogo(text,text)') is null then
    raise exception '251: falta la 247 (_inv_area_admite, inv_lugar_catalogo): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_puede_configurar(text,text)') is null or to_regprocedure('public._inv_conteo_gerencia(text)') is null then
    raise exception '251: falta la 244 (_inv_puede_configurar, _inv_conteo_gerencia): se para sin tocar nada';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public'
        and ((table_name = 'inv_producto_lugar' and column_name = 'origen_id')
          or (table_name = 'inv_lugares' and column_name = 'origen_id'))) <> 2 then
    raise exception '251: falta la 249 (origen_id en inv_producto_lugar e inv_lugares): se para sin tocar nada';
  end if;
  if to_regclass('public.inv_ubicar_propuestas') is not null or to_regclass('public.inv_ubicar_acciones') is not null
     or to_regprocedure('public.inv_ubicar(text,text,uuid,text,uuid,uuid)') is not null
     or to_regprocedure('public.inv_ubicar_buscar(text,text)') is not null then
    raise exception '251: las tablas o funciones de la 251 ya existen: se para sin tocar nada';
  end if;
end $guarda251$;

-- ── 1. Tablas ──────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_ubicar_propuestas (
  id            uuid        primary key default gen_random_uuid(),
  location_id   text        not null references public.locations (id),
  area          text        not null check (area in ('barra', 'cocina')),
  producto_id   uuid        not null references public.inv_productos (id),
  lugar_id      uuid        references public.inv_lugares (id),
  fuente        text        not null check (fuente in ('planilla', 'sugerencia', 'fuera_area')),
  nombre_origen text        check (nombre_origen is null or length(nombre_origen) <= 200),
  origen_id     text,
  estado        text        not null default 'pendiente'
                            check (estado in ('pendiente', 'confirmada', 'movida', 'descartada', 'anulada')),
  lugar_final   uuid        references public.inv_lugares (id),
  creado_por    uuid        not null,
  creado_en     timestamptz not null default now(),
  resuelto_por  uuid,
  resuelto_en   timestamptz,
  constraint inv_ubicar_propuestas_lugar_ck check ((fuente = 'fuera_area') = (lugar_id is null)),
  constraint inv_ubicar_propuestas_fuera_ck check (fuente <> 'fuera_area' or estado in ('descartada', 'anulada')),
  constraint inv_ubicar_propuestas_origen_ck check ((fuente = 'sugerencia') = (origen_id is not null))
);
create unique index inv_ubicar_propuestas_origen_uq on public.inv_ubicar_propuestas (origen_id) where origen_id is not null;
create unique index inv_ubicar_propuestas_planilla_uq on public.inv_ubicar_propuestas (lugar_id, producto_id) where fuente = 'planilla';
create unique index inv_ubicar_propuestas_fuera_uq on public.inv_ubicar_propuestas (location_id, area, producto_id)
  where fuente = 'fuera_area' and estado = 'descartada';
create index inv_ubicar_propuestas_area_idx on public.inv_ubicar_propuestas (location_id, area, estado);

create table public.inv_ubicar_acciones (
  id            uuid        primary key default gen_random_uuid(),
  n             bigint      generated always as identity,
  location_id   text        not null references public.locations (id),
  area          text        not null check (area in ('barra', 'cocina')),
  producto_id   uuid        not null references public.inv_productos (id),
  accion        text        not null check (accion in ('aca', 'otro', 'sacar', 'fuera')),
  de_lugar      uuid        references public.inv_lugares (id),
  a_lugar       uuid        references public.inv_lugares (id),
  pl_bajas      uuid[]      not null default '{}',
  pl_altas      uuid[]      not null default '{}',
  propuestas    jsonb       not null default '[]'::jsonb,
  por           uuid        not null,
  en            timestamptz not null default now(),
  deshecha_por  uuid,
  deshecha_en   timestamptz
);
create index inv_ubicar_acciones_producto_idx on public.inv_ubicar_acciones (location_id, producto_id, n);

alter table public.inv_ubicar_propuestas enable row level security;
alter table public.inv_ubicar_acciones enable row level security;
revoke all on table public.inv_ubicar_propuestas from public, anon, authenticated;
revoke all on table public.inv_ubicar_acciones from public, anon, authenticated;
-- Sin políticas ni grants: se leen y escriben solo por las funciones de abajo.

-- ── 2. Ayudantes internos (sin EXECUTE para nadie) ─────────────────────────────────────────────────────────────────
-- Pares (lugar, producto) de la planilla que siguen activos y nadie decidió todavía.
create function public._inv_ubicar_planilla_pendientes(p_local text, p_area text)
returns table (lugar_id uuid, producto_id uuid) language sql stable security definer set search_path = public, pg_temp as $$
  select distinct pl.lugar_id, pl.producto_id
    from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
   where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
     and exists (select 1 from public.inv_producto_lugar o
                  where o.lugar_id = pl.lugar_id and o.producto_id = pl.producto_id and o.origen_id is not null)
     and not exists (select 1 from public.inv_ubicar_propuestas r
                      where r.fuente = 'planilla' and r.lugar_id = pl.lugar_id and r.producto_id = pl.producto_id
                        and r.estado <> 'pendiente')
$$;

-- Lugar válido (del local y del área, sin baja) o error.
create function public._inv_ubicar_lugar(p_local text, p_area text, p_lugar uuid)
returns public.inv_lugares language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares;
begin
  select * into v from public.inv_lugares where id = p_lugar;
  if not found or v.baja_en is not null or v.location_id <> p_local or v.area <> p_area then
    raise exception 'ese lugar no es de % en este local', p_area using errcode = '22023';
  end if;
  return v;
end $$;

-- Lugares activos de un producto en el local (para responder a la pantalla).
create function public._inv_ubicar_lugares_de(p_local text, p_producto uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre, 'area', lg.area)
                            order by lg.area, lg.orden, lg.nombre, lg.id), '[]'::jsonb)
    from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
   where pl.producto_id = p_producto and pl.activo and lg.baja_en is null and lg.location_id = p_local
$$;

revoke all on function public._inv_ubicar_planilla_pendientes(text,text) from public, anon, authenticated;
revoke all on function public._inv_ubicar_lugar(text,text,uuid) from public, anon, authenticated;
revoke all on function public._inv_ubicar_lugares_de(text,uuid) from public, anon, authenticated;

-- ── 3. Lectura: lugares, «por confirmar» y «sin ubicar» ────────────────────────────────────────────────────────────
create function public.inv_ubicar_pendientes(p_local text, p_area text)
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

-- «Buscar producto»: los productos que admite el área, con todos sus lugares del local (los de la otra área también,
-- para avisar «se cuenta en …»). Lee quien configura el área y la gerencia (contador incluido, solo lectura).
create function public.inv_ubicar_buscar(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_area is null or p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if not (public._inv_puede_configurar(p_local, p_area) or public._inv_conteo_gerencia(p_local)) then
    raise exception 'no podés ver los productos de % en este local', p_area using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'area', p.area,
                                        'lugares', public._inv_ubicar_lugares_de(p_local, p.id)) order by p.nombre, p.id)
      from public.inv_productos p
     where p.location_id = p_local and p.activo and public._inv_area_admite(p_area, p.area)), '[]'::jsonb);
end $$;

-- ── 4. Un toque ────────────────────────────────────────────────────────────────────────────────────────────────────
-- aca   : el producto va en «a» (si no estaba, se suma al final). Confirma la propuesta de «de» (o de «a»).
-- otro  : sale de «de» (si estaba) y va en «a». La propuesta de «de» queda «movida» a «a».
-- sacar : sale de «de». La propuesta de «de» queda «descartada».
-- fuera : sale de todos los lugares del área; las propuestas pendientes del área quedan «descartadas» y se marca
--         «no se guarda en esta área».
create function public.inv_ubicar(p_local text, p_area text, p_producto uuid, p_accion text, p_de uuid, p_a uuid)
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

-- ── 5. Deshacer (solo quien lo hizo, solo si nada cambió después en ese producto) ──────────────────────────────────
create function public.inv_ubicar_deshacer(p_accion uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare a public.inv_ubicar_acciones; x jsonb;
begin
  select * into a from public.inv_ubicar_acciones where id = p_accion for update;
  if not found or a.deshecha_en is not null then raise exception 'no hay nada para deshacer' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(a.location_id, a.area) or a.por is distinct from auth.uid() then
    raise exception 'solo quien lo hizo puede deshacerlo' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('inv-ubicar|' || a.location_id || '|' || a.producto_id::text));
  if exists (select 1 from public.inv_ubicar_acciones o where o.location_id = a.location_id and o.producto_id = a.producto_id
               and o.deshecha_en is null and o.n > a.n)
     or exists (select 1 from unnest(a.pl_altas) n join public.inv_producto_lugar x on x.id = n where not x.activo)
     or exists (select 1 from unnest(a.pl_bajas) n join public.inv_producto_lugar pl on pl.id = n
                  join public.inv_lugares lg on lg.id = pl.lugar_id
                 where pl.activo or lg.baja_en is not null
                    or exists (select 1 from public.inv_producto_lugar o where o.lugar_id = pl.lugar_id
                                 and o.producto_id = pl.producto_id and o.activo)) then
    raise exception 'ese producto cambió después: arreglalo desde «Buscar producto»' using errcode = '40001';
  end if;
  -- Las filas que creó el toque se dan de baja; las que dio de baja vuelven a estar activas, LA MISMA fila (mismo id,
  -- orden y origen_id de la 249): deshacer no inserta nada en inv_producto_lugar.
  update public.inv_producto_lugar set activo = false, baja_por = auth.uid(), baja_en = now()
   where id = any (a.pl_altas) and activo;
  update public.inv_producto_lugar set activo = true, baja_por = null, baja_en = null
   where id = any (a.pl_bajas) and not activo;
  for x in select * from jsonb_array_elements(a.propuestas) loop
    update public.inv_ubicar_propuestas
       set estado = x ->> 'estado', lugar_final = (x ->> 'lugar_final')::uuid,
           resuelto_por = (x ->> 'resuelto_por')::uuid, resuelto_en = (x ->> 'resuelto_en')::timestamptz
     where id = (x ->> 'id')::uuid;
  end loop;
  update public.inv_ubicar_acciones set deshecha_por = auth.uid(), deshecha_en = now() where id = a.id;
  return jsonb_build_object('accion', a.id, 'producto_id', a.producto_id,
                            'lugares', public._inv_ubicar_lugares_de(a.location_id, a.producto_id));
end $$;

-- ── 6. Carga de sugerencias (dueño de la base, con firma; sin EXECUTE para la API) ─────────────────────────────────
-- p_plan: { "version": 1, "local": "...", "area": "...", "propuestas": [{ "origen": "archivo|hoja|R<fila>|lugar",
--          "producto_id": "<uuid>", "lugar_origen": "<inv_lugares.origen_id de la 249>", "nombre": "<de la planilla>" }] }
-- Repetible: lo que ya existe por su origen se saltea. Lo que no cumple una regla se saltea y se cuenta (no falla).
create function public.inv_ubicar_propuestas_cargar(p_local text, p_area text, p_por uuid, p_plan jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare x jsonb; v_lg public.inv_lugares; v_prod public.inv_productos; n_ok int := 0; n_ya int := 0; n_lugar int := 0;
        n_prod int := 0; n_area int := 0; n_otra int := 0;
begin
  if p_area is null or p_area not in ('barra', 'cocina') or p_por is null
     or p_plan ->> 'local' is distinct from p_local or p_plan ->> 'area' is distinct from p_area
     or (p_plan ->> 'version') is distinct from '1' or jsonb_typeof(p_plan -> 'propuestas') <> 'array' then
    raise exception 'plan inválido' using errcode = '22023';
  end if;
  for x in select * from jsonb_array_elements(p_plan -> 'propuestas') loop
    if coalesce(x ->> 'origen', '') = '' then raise exception 'propuesta sin origen' using errcode = '22023'; end if;
    if exists (select 1 from public.inv_ubicar_propuestas where origen_id = x ->> 'origen') then n_ya := n_ya + 1; continue; end if;
    select * into v_lg from public.inv_lugares where origen_id = x ->> 'lugar_origen' and location_id = p_local
       and area = p_area and baja_en is null;
    if not found then n_lugar := n_lugar + 1; continue; end if;
    select * into v_prod from public.inv_productos where id = (x ->> 'producto_id')::uuid and location_id = p_local and activo;
    if not found then n_prod := n_prod + 1; continue; end if;
    if not public._inv_area_admite(p_area, v_prod.area) then n_area := n_area + 1; continue; end if;
    if exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
                where pl.producto_id = v_prod.id and pl.activo and o.baja_en is null and o.location_id = p_local and o.area <> p_area) then
      n_otra := n_otra + 1; continue;
    end if;
    insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, fuente, nombre_origen, origen_id, creado_por)
    values (p_local, p_area, v_prod.id, v_lg.id, 'sugerencia', left(x ->> 'nombre', 200), x ->> 'origen', p_por);
    n_ok := n_ok + 1;
  end loop;
  return jsonb_build_object('cargadas', n_ok, 'ya_estaban', n_ya, 'sin_lugar', n_lugar, 'producto_no_activo', n_prod,
                            'area_distinta', n_area, 'en_otra_area', n_otra);
end $$;

-- ── 7. Permisos de ejecución ───────────────────────────────────────────────────────────────────────────────────────
revoke all on function public.inv_ubicar_propuestas_cargar(text,text,uuid,jsonb) from public, anon, authenticated;
do $permisos251$
declare f text;
begin
  foreach f in array array['public.inv_ubicar_pendientes(text,text)', 'public.inv_ubicar_buscar(text,text)',
                           'public.inv_ubicar(text,text,uuid,text,uuid,uuid)',
                           'public.inv_ubicar_deshacer(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $permisos251$;
