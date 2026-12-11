-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 251 · Inventario: «Ubicar productos» — confirmar la propuesta, sin ubicar, mover       ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Pedido del dueño (11-dic): una lista simple para que el jefe de Barra o de Cocina confirme con un toque si cada
-- producto se guarda en el lugar propuesto («✓ Va acá» · «Otro lugar» · «✗ No se guarda en esta área»), con «Deshacer»
-- del último; los productos del área que no están en ningún lugar; y un buscador para mover, sumar o sacar.
--
-- Por qué hace falta esquema (la 249 no alcanza): la 249 carga las asignaciones de la planilla como hechas
-- (`inv_producto_lugar.origen_id`), pero no guarda si un jefe las confirmó; y «no se guarda en esta área» no tiene
-- dónde quedar (un producto «general» sin lugar volvería a aparecer siempre). Lo mínimo:
--   · inv_ubicar_propuestas: producto → lugar sugerido, con estado pendiente · confirmada · movida · descartada.
--     Origen 'importado' (cada asignación de la 249) o 'parecido' (un «sin mapear» con candidato, que carga el dueño
--     de la base con inv_ubicar_proponer). Repetible por origen_id.
--   · inv_area_fuera: «este producto no se guarda en esta área» (solo inserción con «activo»).
--   · inv_ubicar_acciones: cada toque guarda qué cambió, para que «Deshacer» deje todo EXACTAMENTE como estaba
--     (borra las asignaciones que creó, reactiva las que dio de baja, devuelve el estado de las propuestas).
-- Permisos: los de la 244/247 (`_inv_puede_configurar`: owner, manager del local, jefe vigente de ESA área y ese
-- local); la gerencia (owner, contador, manager del local) lee. El jefe lee solo por la función (las tablas, como en la 244,
-- solo las lee directo la gerencia). Un producto va solo en un lugar de su área
-- (`_inv_area_admite`, 247) y en una sola área por local (244). Escritura solo por funciones SECURITY DEFINER.
-- Nada de costo, proveedor ni stock en ninguna respuesta. No toca Caja (cash_movements, I5), sagrados,
-- inv_productos, inv_movimientos, conteos ni funciones existentes. anon: nada.
-- Vuelta atrás: scripts/sql/251_rollback.sql. Pruebas y mutaciones: scripts/sql/251_pruebas.sql (+ .py).

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda251$
begin
  if to_regprocedure('public._inv_area_admite(text,text)') is null or to_regprocedure('public.inv_lugar_catalogo(text,text)') is null then
    raise exception '251: falta la 247 (_inv_area_admite / inv_lugar_catalogo): se para sin tocar nada';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'inv_producto_lugar' and column_name = 'origen_id') then
    raise exception '251: falta la 249 (inv_producto_lugar.origen_id): se para sin tocar nada';
  end if;
  if to_regclass('public.inv_ubicar_propuestas') is not null or to_regclass('public.inv_area_fuera') is not null
     or to_regclass('public.inv_ubicar_acciones') is not null then
    raise exception '251: las tablas de la 251 ya existen: se para sin tocar nada';
  end if;
end $guarda251$;

-- ── 1. Tablas ──────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_ubicar_propuestas (
  id            uuid        primary key default gen_random_uuid(),
  location_id   text        not null references public.locations (id),
  area          text        not null check (area in ('barra', 'cocina')),
  producto_id   uuid        not null references public.inv_productos (id),
  lugar_id      uuid        not null references public.inv_lugares (id),
  origen        text        not null check (origen in ('importado', 'parecido')),
  origen_id     text        not null unique,
  estado        text        not null default 'pendiente' check (estado in ('pendiente', 'confirmada', 'movida', 'descartada')),
  lugar_final   uuid        references public.inv_lugares (id),
  creado_en     timestamptz not null default now(),
  decidido_por  uuid,
  decidido_en   timestamptz,
  check ((estado = 'pendiente') = (decidido_en is null))
);
create index inv_ubicar_propuestas_pend_idx on public.inv_ubicar_propuestas (location_id, area) where estado = 'pendiente';

create table public.inv_area_fuera (
  id            uuid        primary key default gen_random_uuid(),
  location_id   text        not null references public.locations (id),
  area          text        not null check (area in ('barra', 'cocina')),
  producto_id   uuid        not null references public.inv_productos (id),
  activo        boolean     not null default true,
  por           uuid        not null,
  en            timestamptz not null default now(),
  baja_por      uuid,
  baja_en       timestamptz
);
create unique index inv_area_fuera_activo_uq on public.inv_area_fuera (location_id, area, producto_id) where activo;

create table public.inv_ubicar_acciones (
  id            uuid        primary key default gen_random_uuid(),
  location_id   text        not null references public.locations (id),
  area          text        not null check (area in ('barra', 'cocina')),
  producto_id   uuid        not null references public.inv_productos (id),
  tipo          text        not null check (tipo in ('aca', 'otro', 'fuera', 'sumar', 'mover', 'sacar')),
  por           uuid        not null,
  en            timestamptz not null default clock_timestamp(),
  deshacer      jsonb       not null,
  deshecha_en   timestamptz
);
create index inv_ubicar_acciones_prod_idx on public.inv_ubicar_acciones (location_id, producto_id, en);

-- ── 2. RLS: lectura directa solo de la gerencia (como la 244); el jefe lee por inv_ubicar_estado; escritura solo por
--    funciones; acciones sin grant ────────────────────────────────────────────────────────────────────────────────────
do $rls251$
declare t text;
begin
  foreach t in array array['inv_ubicar_propuestas', 'inv_area_fuera', 'inv_ubicar_acciones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
  foreach t in array array['inv_ubicar_propuestas', 'inv_area_fuera'] loop
    execute format('create policy %I on public.%I for select to authenticated using ('
                   '(select public.get_my_role()) in (''owner'', ''contador'') '
                   'or ((select public.get_my_role()) = ''manager'' and public.puede_ver_local_estricto(location_id)))', t || '_leer', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end $rls251$;

-- ── 3. Ayudantes internos (sin EXECUTE para nadie). p_log acumula lo que hay que deshacer. ────────────────────────
-- Poner el producto en el lugar (si ya está, nada). Valida local, área del producto (247) y una sola área por local
-- (244). Si estaba marcado «no se guarda en esta área», esa marca se da de baja (queda en el log).
create function public._inv_ubicar_poner(p_lugar uuid, p_producto uuid, p_log jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares; p public.inv_productos; v_id uuid; v_f uuid;
begin
  select * into v from public.inv_lugares where id = p_lugar;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  select * into p from public.inv_productos where id = p_producto;
  if not found or p.location_id <> v.location_id or not p.activo then
    raise exception 'un producto no es de este local o está inactivo' using errcode = '22023';
  end if;
  if not public._inv_area_admite(v.area, p.area) then
    raise exception 'el producto «%» es de %: no va en un lugar de %', p.nombre, p.area, v.area using errcode = '22023';
  end if;
  if exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
              where pl.producto_id = p_producto and pl.activo and o.area <> v.area and o.location_id = v.location_id) then
    raise exception 'el producto «%» ya se cuenta en otra área de este local', p.nombre using errcode = '23505';
  end if;
  if not exists (select 1 from public.inv_producto_lugar where lugar_id = p_lugar and producto_id = p_producto and activo) then
    insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
    values (v.location_id, p_lugar, p_producto,
            coalesce((select max(orden) from public.inv_producto_lugar where lugar_id = p_lugar and activo), 0) + 1, auth.uid())
    returning id into v_id;
    p_log := jsonb_set(p_log, '{pl_nuevas}', (p_log->'pl_nuevas') || to_jsonb(v_id));
  end if;
  update public.inv_area_fuera set activo = false, baja_por = auth.uid(), baja_en = now()
   where location_id = v.location_id and area = v.area and producto_id = p_producto and activo
  returning id into v_f;
  if v_f is not null then p_log := jsonb_set(p_log, '{fuera_bajas}', (p_log->'fuera_bajas') || to_jsonb(v_f)); end if;
  return p_log;
end $$;

-- Sacar el producto del lugar (si no está, nada).
create function public._inv_ubicar_quitar(p_lugar uuid, p_producto uuid, p_log jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  for v_id in update public.inv_producto_lugar set activo = false, baja_por = auth.uid(), baja_en = now()
                where lugar_id = p_lugar and producto_id = p_producto and activo returning id loop
    p_log := jsonb_set(p_log, '{pl_bajas}', (p_log->'pl_bajas') || to_jsonb(v_id));
  end loop;
  return p_log;
end $$;

-- Cerrar una propuesta pendiente (guarda el estado anterior en el log).
create function public._inv_ubicar_cerrar(p_id uuid, p_estado text, p_final uuid, p_log jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  p_log := jsonb_set(p_log, '{propuestas}', (p_log->'propuestas') || jsonb_build_array(p_id));
  update public.inv_ubicar_propuestas set estado = p_estado, lugar_final = p_final, decidido_por = auth.uid(), decidido_en = now()
   where id = p_id and estado = 'pendiente';
  return p_log;
end $$;

-- «No se guarda en esta área»: lo saca de todos los lugares del área, lo marca y descarta sus propuestas pendientes.
create function public._inv_ubicar_fuera(p_local text, p_area text, p_producto uuid, p_log jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_l uuid; v_id uuid;
begin
  for v_l in select distinct pl.lugar_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
              where pl.producto_id = p_producto and pl.activo and lg.location_id = p_local and lg.area = p_area loop
    p_log := public._inv_ubicar_quitar(v_l, p_producto, p_log);
  end loop;
  for v_id in select id from public.inv_ubicar_propuestas
               where location_id = p_local and area = p_area and producto_id = p_producto and estado = 'pendiente' loop
    p_log := public._inv_ubicar_cerrar(v_id, 'descartada', null, p_log);
  end loop;
  if not exists (select 1 from public.inv_area_fuera where location_id = p_local and area = p_area and producto_id = p_producto and activo) then
    insert into public.inv_area_fuera (location_id, area, producto_id, por) values (p_local, p_area, p_producto, auth.uid())
    returning id into v_id;
    p_log := jsonb_set(p_log, '{fuera_nuevas}', (p_log->'fuera_nuevas') || to_jsonb(v_id));
  end if;
  return p_log;
end $$;

-- Log vacío con el estado previo de las propuestas que se van a tocar (se completa en _inv_ubicar_guardar).
create function public._inv_ubicar_log0()
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select '{"pl_nuevas": [], "pl_bajas": [], "propuestas": [], "fuera_nuevas": [], "fuera_bajas": []}'::jsonb
$$;

-- Guarda la acción. Para las propuestas, el log guarda la FOTO previa (estado, final, quién, cuándo) de cada una.
create function public._inv_ubicar_guardar(p_local text, p_area text, p_producto uuid, p_tipo text, p_log jsonb, p_previas jsonb)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  p_log := jsonb_set(p_log, '{propuestas}', coalesce((
    select jsonb_agg(x) from jsonb_array_elements(p_previas) x
     where (p_log->'propuestas') ? (x->>'id')), '[]'::jsonb));
  insert into public.inv_ubicar_acciones (location_id, area, producto_id, tipo, por, deshacer)
  values (p_local, p_area, p_producto, p_tipo, auth.uid(), p_log) returning id into v_id;
  return v_id;
end $$;

-- Foto de las propuestas de un producto en un área (antes de tocarlas).
create function public._inv_ubicar_previas(p_local text, p_area text, p_producto uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'estado', estado, 'lugar_final', lugar_final,
                                               'decidido_por', decidido_por, 'decidido_en', decidido_en)), '[]'::jsonb)
    from public.inv_ubicar_propuestas where location_id = p_local and area = p_area and producto_id = p_producto
$$;

revoke all on function public._inv_ubicar_poner(uuid,uuid,jsonb) from public, anon, authenticated;
revoke all on function public._inv_ubicar_quitar(uuid,uuid,jsonb) from public, anon, authenticated;
revoke all on function public._inv_ubicar_cerrar(uuid,text,uuid,jsonb) from public, anon, authenticated;
revoke all on function public._inv_ubicar_fuera(text,text,uuid,jsonb) from public, anon, authenticated;
revoke all on function public._inv_ubicar_log0() from public, anon, authenticated;
revoke all on function public._inv_ubicar_guardar(text,text,uuid,text,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public._inv_ubicar_previas(text,text,uuid) from public, anon, authenticated;

-- ── 4. Lectura: lugares del área, «por confirmar» y «sin ubicar» (solo id, nombre, unidad y lugares) ───────────────
create function public.inv_ubicar_estado(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_area is null or p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if not (public._inv_puede_configurar(p_local, p_area) or public._inv_conteo_gerencia(p_local)) then
    raise exception 'sin acceso a los lugares de % en este local', p_area using errcode = '42501';
  end if;
  return jsonb_build_object(
    'puede', public._inv_puede_configurar(p_local, p_area),
    'lugares', coalesce((select jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre) order by lg.orden, lg.nombre, lg.id)
                           from public.inv_lugares lg where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb),
    'por_confirmar', coalesce((
      select jsonb_agg(jsonb_build_object('propuesta_id', u.id, 'producto_id', p.id, 'nombre', p.nombre, 'unidad', p.unidad,
               'lugar_id', lg.id, 'lugar', lg.nombre, 'lugar_activo', lg.baja_en is null,
               'ya_en', coalesce((select jsonb_agg(o.nombre order by o.orden, o.nombre) from public.inv_producto_lugar pl
                                   join public.inv_lugares o on o.id = pl.lugar_id
                                  where pl.producto_id = p.id and pl.activo and o.baja_en is null and o.location_id = p_local), '[]'::jsonb))
             order by lg.orden, lg.nombre, p.nombre, u.id)
        from public.inv_ubicar_propuestas u join public.inv_productos p on p.id = u.producto_id
        join public.inv_lugares lg on lg.id = u.lugar_id
       where u.location_id = p_local and u.area = p_area and u.estado = 'pendiente' and p.activo), '[]'::jsonb),
    'sin_ubicar', coalesce((
      select jsonb_agg(jsonb_build_object('producto_id', p.id, 'nombre', p.nombre, 'unidad', p.unidad) order by p.nombre, p.id)
        from public.inv_productos p
       where p.location_id = p_local and p.activo and public._inv_area_admite(p_area, p.area)
         and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                          where pl.producto_id = p.id and pl.activo and lg.baja_en is null and lg.location_id = p_local)
         and not exists (select 1 from public.inv_area_fuera f where f.location_id = p_local and f.area = p_area
                          and f.producto_id = p.id and f.activo)
         and not exists (select 1 from public.inv_ubicar_propuestas u where u.location_id = p_local and u.area = p_area
                          and u.producto_id = p.id and u.estado = 'pendiente')), '[]'::jsonb));
end $$;

-- ── 5. Decidir una propuesta: 'aca' · 'otro' (p_lugar del MISMO área y local) · 'fuera' ────────────────────────────
create function public.inv_ubicar_decidir(p_propuesta uuid, p_accion text, p_lugar uuid default null)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare u public.inv_ubicar_propuestas; d public.inv_lugares; v_log jsonb := public._inv_ubicar_log0(); v_prev jsonb;
begin
  select * into u from public.inv_ubicar_propuestas where id = p_propuesta for update;
  if not found then raise exception 'propuesta desconocida' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(u.location_id, u.area) then
    raise exception 'no podés configurar los lugares de % en este local', u.area using errcode = '42501';
  end if;
  if u.estado <> 'pendiente' then raise exception 'esta propuesta ya se decidió' using errcode = 'P0001'; end if;
  v_prev := public._inv_ubicar_previas(u.location_id, u.area, u.producto_id);
  if p_accion = 'otro' and p_lugar = u.lugar_id then p_accion := 'aca'; end if;
  if p_accion = 'aca' then
    v_log := public._inv_ubicar_poner(u.lugar_id, u.producto_id, v_log);
    v_log := public._inv_ubicar_cerrar(u.id, 'confirmada', u.lugar_id, v_log);
  elsif p_accion = 'otro' then
    select * into d from public.inv_lugares where id = p_lugar;
    if not found or d.baja_en is not null or d.location_id <> u.location_id or d.area <> u.area then
      raise exception 'ese lugar no es de % en este local', u.area using errcode = '22023';
    end if;
    v_log := public._inv_ubicar_quitar(u.lugar_id, u.producto_id, v_log);
    v_log := public._inv_ubicar_poner(p_lugar, u.producto_id, v_log);
    v_log := public._inv_ubicar_cerrar(u.id, 'movida', p_lugar, v_log);
  elsif p_accion = 'fuera' then
    v_log := public._inv_ubicar_fuera(u.location_id, u.area, u.producto_id, v_log);
  else
    raise exception 'acción desconocida' using errcode = '22023';
  end if;
  return public._inv_ubicar_guardar(u.location_id, u.area, u.producto_id, p_accion, v_log, v_prev);
end $$;

-- ── 6. Un producto sin propuesta (sin ubicar o buscador): 'sumar' · 'mover' · 'sacar' · 'fuera' ────────────────────
-- p_lugar = destino (sumar, mover); p_desde = origen (mover, sacar). Los dos, del MISMO local y área.
create function public.inv_ubicar_producto(p_local text, p_area text, p_producto uuid, p_accion text,
                                           p_lugar uuid default null, p_desde uuid default null)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare p public.inv_productos; v_log jsonb := public._inv_ubicar_log0(); v_prev jsonb; x uuid;
begin
  if p_area is null or p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(p_local, p_area) then
    raise exception 'no podés configurar los lugares de % en este local', p_area using errcode = '42501';
  end if;
  select * into p from public.inv_productos where id = p_producto for update;
  if not found or p.location_id <> p_local or not p.activo then
    raise exception 'un producto no es de este local o está inactivo' using errcode = '22023';
  end if;
  if not public._inv_area_admite(p_area, p.area) then
    raise exception 'el producto «%» es de %: no va en un lugar de %', p.nombre, p.area, p_area using errcode = '22023';
  end if;
  foreach x in array array[p_lugar, p_desde] loop
    if x is not null and not exists (select 1 from public.inv_lugares where id = x and baja_en is null
                                        and location_id = p_local and area = p_area) then
      raise exception 'ese lugar no es de % en este local', p_area using errcode = '22023';
    end if;
  end loop;
  v_prev := public._inv_ubicar_previas(p_local, p_area, p_producto);
  if p_accion in ('mover', 'sacar') then
    if p_desde is null or not exists (select 1 from public.inv_producto_lugar where lugar_id = p_desde and producto_id = p_producto and activo) then
      raise exception 'el producto no está en ese lugar' using errcode = '22023';
    end if;
    v_log := public._inv_ubicar_quitar(p_desde, p_producto, v_log);
  end if;
  if p_accion in ('sumar', 'mover') then
    if p_lugar is null then raise exception 'falta el lugar' using errcode = '22023'; end if;
    v_log := public._inv_ubicar_poner(p_lugar, p_producto, v_log);
  elsif p_accion = 'fuera' then
    v_log := public._inv_ubicar_fuera(p_local, p_area, p_producto, v_log);
  elsif p_accion <> 'sacar' then
    raise exception 'acción desconocida' using errcode = '22023';
  end if;
  return public._inv_ubicar_guardar(p_local, p_area, p_producto, p_accion, v_log, v_prev);
end $$;

-- ── 7. Deshacer: solo quien lo hizo, solo la última acción sobre ese producto, y si nada cambió después ────────────
create function public.inv_ubicar_deshacer(p_accion uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare a public.inv_ubicar_acciones; x jsonb; v_id uuid; r public.inv_producto_lugar;
begin
  select * into a from public.inv_ubicar_acciones where id = p_accion for update;
  if not found then raise exception 'acción desconocida' using errcode = '22023'; end if;
  if a.por is distinct from auth.uid() then raise exception 'solo quien lo hizo lo puede deshacer' using errcode = '42501'; end if;
  if not public._inv_puede_configurar(a.location_id, a.area) then
    raise exception 'no podés configurar los lugares de % en este local', a.area using errcode = '42501';
  end if;
  if a.deshecha_en is not null then raise exception 'ya se deshizo' using errcode = 'P0001'; end if;
  if exists (select 1 from public.inv_ubicar_acciones b where b.location_id = a.location_id and b.producto_id = a.producto_id
              and b.deshecha_en is null and (b.en, b.id) > (a.en, a.id)) then
    raise exception 'hubo otro cambio de este producto después: ya no se puede deshacer' using errcode = 'P0001';
  end if;
  -- lo que creó: tiene que seguir igual (si alguien lo cambió desde «Lugares», no se toca nada)
  for v_id in select (jsonb_array_elements_text(a.deshacer->'pl_nuevas'))::uuid loop
    if not exists (select 1 from public.inv_producto_lugar where id = v_id and activo) then
      raise exception 'el lugar cambió después: ya no se puede deshacer' using errcode = 'P0001';
    end if;
    delete from public.inv_producto_lugar where id = v_id;
  end loop;
  for v_id in select (jsonb_array_elements_text(a.deshacer->'pl_bajas'))::uuid loop
    select * into r from public.inv_producto_lugar where id = v_id;
    if r.activo or exists (select 1 from public.inv_producto_lugar o where o.lugar_id = r.lugar_id and o.producto_id = r.producto_id and o.activo)
       or exists (select 1 from public.inv_lugares where id = r.lugar_id and baja_en is not null) then
      raise exception 'el lugar cambió después: ya no se puede deshacer' using errcode = 'P0001';
    end if;
    update public.inv_producto_lugar set activo = true, baja_por = null, baja_en = null where id = v_id;
  end loop;
  for x in select * from jsonb_array_elements(a.deshacer->'propuestas') loop
    update public.inv_ubicar_propuestas set estado = x->>'estado', lugar_final = (x->>'lugar_final')::uuid,
           decidido_por = (x->>'decidido_por')::uuid, decidido_en = (x->>'decidido_en')::timestamptz
     where id = (x->>'id')::uuid;
  end loop;
  for v_id in select (jsonb_array_elements_text(a.deshacer->'fuera_nuevas'))::uuid loop
    delete from public.inv_area_fuera where id = v_id;
  end loop;
  for v_id in select (jsonb_array_elements_text(a.deshacer->'fuera_bajas'))::uuid loop
    update public.inv_area_fuera set activo = true, baja_por = null, baja_en = null where id = v_id;
  end loop;
  update public.inv_ubicar_acciones set deshecha_en = now() where id = a.id;
  return jsonb_build_object('ok', true, 'producto_id', a.producto_id);
end $$;

-- ── 8. Cargar propuestas (dueño de la base, con firma; sin EXECUTE para la API) ────────────────────────────────────
-- Siempre: una propuesta 'importado' por cada asignación ACTIVA de la planilla (249) del local y área. Además, el plan
-- (opcional): [{producto_id, lugar (nombre del lugar del área), origen_id}] con los «sin mapear» que tienen candidato
-- (origen 'parecido'; scripts/inventario-c4). Repetible por origen_id. Devuelve cuántas propuestas nuevas entraron.
create function public.inv_ubicar_proponer(p_local text, p_area text, p_plan jsonb default '[]'::jsonb)
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_n int := 0; v_m int; x jsonb; v_lugar uuid; p public.inv_productos;
begin
  insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, origen, origen_id)
  select lg.location_id, lg.area, pl.producto_id, pl.lugar_id, 'importado', 'pl:' || pl.origen_id
    from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
   where pl.activo and pl.origen_id is not null and lg.baja_en is null and lg.location_id = p_local and lg.area = p_area
  on conflict (origen_id) do nothing;
  get diagnostics v_n = row_count;
  for x in select * from jsonb_array_elements(coalesce(p_plan, '[]'::jsonb)) loop
    select id into v_lugar from public.inv_lugares where location_id = p_local and area = p_area and baja_en is null
       and lower(btrim(nombre)) = lower(btrim(x->>'lugar'));
    select * into p from public.inv_productos where id = (x->>'producto_id')::uuid;
    if v_lugar is null or p.id is null or p.location_id <> p_local or not p.activo or not public._inv_area_admite(p_area, p.area)
       or coalesce(x->>'origen_id', '') = '' then
      raise exception 'plan: fila inválida (%): lugar o producto que no son de % en este local', x->>'origen_id', p_area using errcode = '22023';
    end if;
    insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, origen, origen_id)
    values (p_local, p_area, p.id, v_lugar, 'parecido', x->>'origen_id') on conflict (origen_id) do nothing;
    get diagnostics v_m = row_count;
    v_n := v_n + v_m;
  end loop;
  return v_n;
end $$;

revoke all on function public.inv_ubicar_proponer(text,text,jsonb) from public, anon, authenticated;
revoke all on function public.inv_ubicar_estado(text,text) from public, anon;
revoke all on function public.inv_ubicar_decidir(uuid,text,uuid) from public, anon;
revoke all on function public.inv_ubicar_producto(text,text,uuid,text,uuid,uuid) from public, anon;
revoke all on function public.inv_ubicar_deshacer(uuid) from public, anon;
grant execute on function public.inv_ubicar_estado(text,text) to authenticated;
grant execute on function public.inv_ubicar_decidir(uuid,text,uuid) to authenticated;
grant execute on function public.inv_ubicar_producto(text,text,uuid,text,uuid,uuid) to authenticated;
grant execute on function public.inv_ubicar_deshacer(uuid) to authenticated;

-- ── 9. Propuestas de lo ya importado (staging: lo de la 249; prod hoy: nada) ───────────────────────────────────────
select public.inv_ubicar_proponer(x.location_id, x.area)
  from (select distinct location_id, area from public.inv_lugares where origen_id is not null) x;
