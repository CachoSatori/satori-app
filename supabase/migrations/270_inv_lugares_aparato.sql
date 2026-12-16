-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 270 · Conteo: «Lugares y orden» en Satori Conteo (la tablet, sin sesión)             ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Caso (15-dic): el personal de Barra y Cocina pide reorganizar los lugares de guardado y el orden de los productos
-- (así aparecen al contar). Hoy eso está en la app completa (Inventario → «Lugares y orden», RPC de la 244/247) y pide
-- sesión. Decisión del dueño (15-dic, pop-up): dentro de Satori Conteo, con el código del aparato; SOLO el jefe de esa
-- área (elige su nombre como en el conteo y la base verifica la marca vigente de inv_jefes_area, la misma regla que
-- _inv_puede_configurar usa para el jefe con sesión). Cada aparato ve y cambia solo los lugares de SU local y de SUS
-- áreas.
--
-- Qué hace:
--   · Saca el «hacer» de las tres RPC de lugares a funciones internas (_inv_lugar_guardar_hacer, _inv_lugar_baja_hacer,
--     _inv_lugar_productos_hacer) que reciben quién lo hace (p_por). Las RPC de siempre (inv_lugar_guardar,
--     inv_lugar_baja, inv_lugar_productos) quedan IGUAL para la app completa: mismo permiso, mismos errores, mismo
--     orden de chequeos; solo llaman a la interna con auth.uid(). Guarda md5 (R13) de las tres: prod = staging el 15-dic.
--   · inv_lugares_bitacora (nueva): cada acción desde el aparato, con empleado y aparato, lo de antes y lo de después.
--     RLS sin políticas ni grants (se lee por SQL; ninguna pantalla la muestra todavía).
--   · Funciones del aparato (anon y authenticated; la credencial es la llave, como las de la 244/265/269):
--       inv_aparato_lugares(credencial, área, empleado)                     → lugares del área con sus productos
--       inv_aparato_lugar_guardar(credencial, área, empleado, lugar, nombre) → crear (lugar null) o renombrar
--       inv_aparato_lugares_ordenar(credencial, área, empleado, lugares[])   → orden de los lugares (la lista entera)
--       inv_aparato_lugar_baja(credencial, área, empleado, lugar)            → baja (solo vacío y sin conteo abierto)
--       inv_aparato_lugar_ordenar(credencial, área, empleado, lugar, productos[]) → orden de los productos (los mismos)
--       inv_aparato_lugar_sacar(credencial, área, empleado, lugar, producto, destino) → sacar o pasar a otro lugar
--     Sumar productos NO está (eso es la encuesta y «Ubicar productos»).
--
-- Cuidados del conteo (267): el orden no toca lo contado (las líneas van por producto, no por posición) y reordenar
-- deja el producto activo en el lugar, así que la fusión de un parcial lo sigue encontrando. Lo que SÍ perdería algo:
-- sacar o mover un producto que ya se contó en un envío sin aprobar de una fecha que todavía se puede enviar (el
-- parcial siguiente no lo copiaría), o dar de baja un lugar con un envío así (_inv_conteo_guardar rechaza un lugar dado
-- de baja). Eso se frena con «conteo abierto». Un lugar dado de baja nunca se borra (baja_en), como en la 244.
-- La baja desde el aparato es más estricta que inv_lugar_baja: solo con el lugar vacío (decisión del dueño: «solo si
-- queda vacío o tras mover sus productos»); la de la app completa sigue igual.
--
-- No toca: conteos, stock, catálogo de productos, inv_ubicar_*, la encuesta, cash_movements (I5) ni sagrados. Sin
-- pg_net. Vuelta atrás: scripts/sql/270_rollback.sql. Pruebas: scripts/sql/270_pruebas.sql (con 270_pruebas.py).

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda270$
declare v_mal text;
begin
  if to_regprocedure('public._inv_aparato(text)') is null or to_regprocedure('public._inv_conteo_empleados(text)') is null
     or to_regprocedure('public._inv_puede_configurar(text,text)') is null or to_regprocedure('public._inv_area_admite(text,text)') is null
     or to_regprocedure('public._inv_conteo_fecha(date)') is null or to_regprocedure('public._inv_hoy_cr()') is null
     or to_regclass('public.inv_jefes_area') is null or to_regclass('public.inv_conteo_envios') is null then
    raise exception '270: falta la 244/247/254: se para sin tocar nada';
  end if;
  if to_regclass('public.inv_lugares_bitacora') is not null
     or to_regprocedure('public._inv_lugar_guardar_hacer(text,text,uuid,text,integer,uuid)') is not null
     or to_regprocedure('public.inv_aparato_lugares(text,text,uuid)') is not null then
    raise exception '270: lo de la 270 ya existe: se para sin tocar nada';
  end if;
  if exists (select 1 from supabase_migrations.schema_migrations where version = '270') then
    raise exception '270: la 270 ya está en el ledger: se para sin tocar nada';
  end if;
  -- R13: las tres que se reemplazan tienen que ser las leídas en prod y staging el 15-dic (ledger 269)
  select string_agg(f, ', ') into v_mal
    from (values ('public.inv_lugar_guardar(text,text,uuid,text,integer)', '30daf573f26c8502b2faa1d32fc38961'),
                 ('public.inv_lugar_baja(uuid)', '6d372447f9506455f82a837b9b616e3d'),
                 ('public.inv_lugar_productos(uuid,uuid[])', 'c8a162888470e620d4af8a4741414b23')) x(f, h)
   where to_regprocedure(f) is null or md5(pg_get_functiondef(to_regprocedure(f))) <> h;
  if v_mal is not null then
    raise exception '270: cambió alguna función que se reemplaza (%): se para sin tocar nada', v_mal;
  end if;
end $guarda270$;

-- ── 1. Bitácora ────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_lugares_bitacora (
  id           uuid        primary key default gen_random_uuid(),
  location_id  text        not null references public.locations (id),
  area         text        not null check (area in ('barra', 'cocina')),
  accion       text        not null check (accion in ('crear', 'renombrar', 'ordenar_lugares', 'baja', 'ordenar_productos',
                                                      'sacar_producto', 'mover_producto')),
  lugar_id     uuid        references public.inv_lugares (id),
  producto_id  uuid        references public.inv_productos (id),
  destino_id   uuid        references public.inv_lugares (id),
  antes        jsonb,
  despues      jsonb,
  empleado_id  uuid        not null references public.employees (id),
  aparato_id   uuid        not null references public.inv_dispositivos (id),
  en           timestamptz not null default now(),
  constraint inv_lugares_bitacora_lugar_ck check (lugar_id is not null or accion = 'ordenar_lugares'),
  constraint inv_lugares_bitacora_producto_ck check ((producto_id is not null) = (accion in ('sacar_producto', 'mover_producto'))),
  constraint inv_lugares_bitacora_destino_ck check ((destino_id is not null) = (accion = 'mover_producto'))
);
create index inv_lugares_bitacora_local_idx on public.inv_lugares_bitacora (location_id, area, en desc);
alter table public.inv_lugares_bitacora enable row level security;
revoke all on table public.inv_lugares_bitacora from public, anon, authenticated;
comment on table public.inv_lugares_bitacora is
  'Mig 270. «Lugares y orden» desde Satori Conteo (aparato): cada acción con empleado (el jefe del área que eligió su nombre) y aparato, lo de antes y lo de después. Sin políticas ni grants: se lee por SQL.';

-- ── 2. El «hacer» de las RPC de lugares, con quién lo hace (p_por) ────────────────────────────────────────────────
-- Internas: NO chequean permisos (lo hace quien las llama). Cuerpos = los de la 244/247 con auth.uid() → p_por.
create function public._inv_lugar_guardar_hacer(p_local text, p_area text, p_id uuid, p_nombre text, p_orden integer, p_por uuid)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.inv_lugares (location_id, area, nombre, orden, creado_por)
    values (p_local, p_area, btrim(p_nombre), coalesce(p_orden, 0), p_por) returning id into v_id;
    return v_id;
  end if;
  update public.inv_lugares set nombre = btrim(coalesce(p_nombre, nombre)), orden = coalesce(p_orden, orden),
         actualizado_por = p_por, actualizado_en = now()
   where id = p_id;
  return p_id;
end $$;

create function public._inv_lugar_baja_hacer(p_id uuid, p_por uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  update public.inv_producto_lugar set activo = false, baja_por = p_por, baja_en = now() where lugar_id = p_id and activo;
  update public.inv_lugares set baja_por = p_por, baja_en = now() where id = p_id;
end $$;

create function public._inv_lugar_productos_hacer(p_lugar uuid, p_productos uuid[], p_por uuid)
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

-- ── 3. Las RPC de la app completa: mismo permiso y mismos errores, el «hacer» en la interna ───────────────────────
create or replace function public.inv_lugar_guardar(p_local text, p_area text, p_id uuid, p_nombre text, p_orden integer)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares;
begin
  if p_id is not null then
    select * into v from public.inv_lugares where id = p_id for update;
    if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
    p_local := v.location_id; p_area := v.area;
  end if;
  if not public._inv_puede_configurar(p_local, p_area) then
    raise exception 'no podés configurar los lugares de % en este local', p_area using errcode = '42501';
  end if;
  return public._inv_lugar_guardar_hacer(p_local, p_area, p_id, p_nombre, p_orden, auth.uid());
end $$;

create or replace function public.inv_lugar_baja(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares;
begin
  select * into v from public.inv_lugares where id = p_id for update;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(v.location_id, v.area) then
    raise exception 'no podés configurar los lugares de % en este local', v.area using errcode = '42501';
  end if;
  perform public._inv_lugar_baja_hacer(p_id, auth.uid());
end $$;

create or replace function public.inv_lugar_productos(p_lugar uuid, p_productos uuid[])
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares;
begin
  select * into v from public.inv_lugares where id = p_lugar for update;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(v.location_id, v.area) then
    raise exception 'no podés configurar los lugares de % en este local', v.area using errcode = '42501';
  end if;
  return public._inv_lugar_productos_hacer(p_lugar, p_productos, auth.uid());
end $$;

-- ── 4. Aparato: quién y dónde ──────────────────────────────────────────────────────────────────────────────────────
-- Aparato válido (244), área del aparato, empleado activo del local (como en el conteo) y JEFE vigente de esa área en
-- ese local (inv_jefes_area: la misma marca que mira _inv_puede_configurar para el jefe con sesión).
create function public._inv_lugares_aparato(p_credencial text, p_area text, p_empleado uuid)
returns public.inv_dispositivos language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if p_area is null or not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
  end if;
  if p_empleado is null or not exists (select 1 from public._inv_conteo_empleados(d.location_id) x where x.id = p_empleado) then
    raise exception 'elegí tu nombre' using errcode = '22023';
  end if;
  if not exists (select 1 from public.inv_jefes_area j join public.employees e on e.id = j.employee_id
                  where j.vigente and j.location_id = d.location_id and j.area = p_area
                    and j.employee_id = p_empleado and e.is_active) then
    raise exception 'solo el jefe de % puede cambiar los lugares', case p_area when 'barra' then 'Barra' else 'Cocina' end
      using errcode = '42501';
  end if;
  return d;
end $$;

-- Quién queda en las columnas *_por (sin FK; antes siempre un perfil): el perfil del empleado si tiene, si no el id del
-- empleado. El quién completo (empleado y aparato) está en la bitácora.
create function public._inv_lugares_por(p_empleado uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(e.profile_id, e.id) from public.employees e where e.id = p_empleado
$$;

-- Lugar activo del local y del área del aparato (si no, 42501: otro local u otra área no se tocan). Con lock.
create function public._inv_lugares_del_aparato(d public.inv_dispositivos, p_area text, p_lugar uuid)
returns public.inv_lugares language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares;
begin
  select * into v from public.inv_lugares where id = p_lugar for update;
  if not found or v.baja_en is not null or v.location_id <> d.location_id or v.area <> p_area then
    raise exception 'ese lugar no es de % en este local', p_area using errcode = '42501';
  end if;
  return v;
end $$;

-- «Conteo abierto»: el envío vigente, sin aprobar, de una fecha que todavía se puede enviar (hasta el día siguiente,
-- como _inv_conteo_guardar). Ahí lo contado depende de que el producto siga en el lugar (fusión de la 267).
create function public._inv_lugar_envio_abierto(p_lugar uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select e.id from public.inv_conteo_envios e
   where e.lugar_id = p_lugar and e.estado = 'vigente' and e.tipo <> 'prueba' and e.aprobado_en is null
     and public._inv_hoy_cr() <= e.fecha_conteo + 1
   order by e.fecha_conteo desc, e.recibido_en desc limit 1
$$;

create function public._inv_lugar_productos_ids(p_lugar uuid)
returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(pl.producto_id order by pl.orden, p.nombre, p.id), '{}')
    from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = p_lugar and pl.activo and p.activo
$$;

-- ── 5. Leer (aparato) ──────────────────────────────────────────────────────────────────────────────────────────────
-- Lista blanca: del lugar id, nombre, orden y si tiene un conteo abierto; del producto id, nombre, unidad, orden y si ya
-- se contó en ese conteo abierto. Nunca stock, costo ni proveedor.
create function public.inv_aparato_lugares(p_credencial text, p_area text, p_empleado uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_lugares_aparato(p_credencial, p_area, p_empleado);
begin
  return jsonb_build_object(
    'local', d.location_id, 'area', p_area,
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
               'conteo_abierto', ab.id is not null,
               'productos', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden,
                                                     'contado', exists (select 1 from public.inv_conteo_lineas l
                                                                         where l.envio_id = ab.id and l.producto_id = p.id))
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
        left join lateral (select public._inv_lugar_envio_abierto(lg.id) as id) ab on true
       where lg.location_id = d.location_id and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;

-- ── 6. Crear o renombrar (aparato) ─────────────────────────────────────────────────────────────────────────────────
create function public.inv_aparato_lugar_guardar(p_credencial text, p_area text, p_empleado uuid, p_lugar uuid, p_nombre text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_lugares_aparato(p_credencial, p_area, p_empleado);
  v public.inv_lugares; v_nombre text := btrim(coalesce(p_nombre, '')); v_id uuid; v_orden int;
begin
  if length(v_nombre) < 1 then raise exception 'escribí el nombre del lugar' using errcode = '22023'; end if;
  if length(v_nombre) > 60 then raise exception 'el nombre es muy largo (hasta 60 letras)' using errcode = '22023'; end if;
  if exists (select 1 from public.inv_lugares o where o.location_id = d.location_id and o.area = p_area and o.baja_en is null
                and lower(btrim(o.nombre)) = lower(v_nombre) and o.id is distinct from p_lugar) then
    raise exception 'ya hay un lugar que se llama «%»', v_nombre using errcode = '22023';
  end if;
  if p_lugar is null then
    select coalesce(max(orden), 0) + 1 into v_orden from public.inv_lugares
     where location_id = d.location_id and area = p_area and baja_en is null;
    v_id := public._inv_lugar_guardar_hacer(d.location_id, p_area, null, v_nombre, v_orden, public._inv_lugares_por(p_empleado));
    insert into public.inv_lugares_bitacora (location_id, area, accion, lugar_id, despues, empleado_id, aparato_id)
    values (d.location_id, p_area, 'crear', v_id, jsonb_build_object('nombre', v_nombre, 'orden', v_orden), p_empleado, d.id);
    return jsonb_build_object('id', v_id, 'accion', 'crear');
  end if;
  v := public._inv_lugares_del_aparato(d, p_area, p_lugar);
  if v.nombre = v_nombre then return jsonb_build_object('id', v.id, 'accion', 'igual'); end if;
  perform public._inv_lugar_guardar_hacer(d.location_id, p_area, v.id, v_nombre, null, public._inv_lugares_por(p_empleado));
  insert into public.inv_lugares_bitacora (location_id, area, accion, lugar_id, antes, despues, empleado_id, aparato_id)
  values (d.location_id, p_area, 'renombrar', v.id, jsonb_build_object('nombre', v.nombre), jsonb_build_object('nombre', v_nombre),
          p_empleado, d.id);
  return jsonb_build_object('id', v.id, 'accion', 'renombrar');
end $$;

-- ── 7. Orden de los lugares (aparato): la lista ENTERA del área, tal como la ve la pantalla ───────────────────────
create function public.inv_aparato_lugares_ordenar(p_credencial text, p_area text, p_empleado uuid, p_lugares uuid[])
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_lugares_aparato(p_credencial, p_area, p_empleado);
  v_actual uuid[]; v_n int := 0; i int; v_por uuid := public._inv_lugares_por(p_empleado);
begin
  p_lugares := coalesce(p_lugares, '{}');
  -- con lock: nadie crea ni da de baja en el medio
  select coalesce(array_agg(id order by orden, nombre, id), '{}') into v_actual
    from (select id, orden, nombre from public.inv_lugares
           where location_id = d.location_id and area = p_area and baja_en is null for update) x;
  if cardinality(p_lugares) <> (select count(distinct x) from unnest(p_lugares) x)
     or not (p_lugares @> v_actual and v_actual @> p_lugares) then
    raise exception 'la lista de lugares cambió mientras tanto: actualizá y volvé a ordenar' using errcode = 'P0001';
  end if;
  for i in 1 .. cardinality(p_lugares) loop
    if (select orden from public.inv_lugares where id = p_lugares[i]) <> i then
      perform public._inv_lugar_guardar_hacer(d.location_id, p_area, p_lugares[i], null, i, v_por);
      v_n := v_n + 1;
    end if;
  end loop;
  if v_n > 0 then
    insert into public.inv_lugares_bitacora (location_id, area, accion, antes, despues, empleado_id, aparato_id)
    values (d.location_id, p_area, 'ordenar_lugares', to_jsonb(v_actual), to_jsonb(p_lugares), p_empleado, d.id);
  end if;
  return jsonb_build_object('cambiados', v_n);
end $$;

-- ── 8. Baja (aparato): solo vacío y sin conteo abierto. Nunca se borra (baja_en). ─────────────────────────────────
create function public.inv_aparato_lugar_baja(p_credencial text, p_area text, p_empleado uuid, p_lugar uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_lugares_aparato(p_credencial, p_area, p_empleado);
  v public.inv_lugares := public._inv_lugares_del_aparato(d, p_area, p_lugar);
  v_n int;
begin
  select cardinality(public._inv_lugar_productos_ids(v.id)) into v_n;
  if v_n > 0 then
    raise exception '«%» todavía tiene % productos: pasalos a otro lugar o sacalos antes de darlo de baja', v.nombre, v_n
      using errcode = 'P0001';
  end if;
  if public._inv_lugar_envio_abierto(v.id) is not null then
    raise exception '«%» tiene un conteo abierto sin aprobar: se puede dar de baja cuando lo aprueben o cuando cierre ese conteo', v.nombre using errcode = 'P0001';
  end if;
  perform public._inv_lugar_baja_hacer(v.id, public._inv_lugares_por(p_empleado));
  insert into public.inv_lugares_bitacora (location_id, area, accion, lugar_id, antes, empleado_id, aparato_id)
  values (d.location_id, p_area, 'baja', v.id, jsonb_build_object('nombre', v.nombre, 'orden', v.orden), p_empleado, d.id);
  return jsonb_build_object('id', v.id, 'accion', 'baja');
end $$;

-- ── 9. Orden de los productos de un lugar (aparato): los MISMOS productos, en otro orden ───────────────────────────
create function public.inv_aparato_lugar_ordenar(p_credencial text, p_area text, p_empleado uuid, p_lugar uuid, p_productos uuid[])
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_lugares_aparato(p_credencial, p_area, p_empleado);
  v public.inv_lugares := public._inv_lugares_del_aparato(d, p_area, p_lugar);
  v_actual uuid[] := public._inv_lugar_productos_ids(v.id);
begin
  p_productos := coalesce(p_productos, '{}');
  if cardinality(p_productos) <> (select count(distinct x) from unnest(p_productos) x)
     or not (p_productos @> v_actual and v_actual @> p_productos) then
    raise exception 'la lista de «%» cambió mientras tanto: actualizá y volvé a ordenar', v.nombre using errcode = 'P0001';
  end if;
  if p_productos = v_actual then return jsonb_build_object('id', v.id, 'accion', 'igual'); end if;
  perform public._inv_lugar_productos_hacer(v.id, p_productos, public._inv_lugares_por(p_empleado));
  insert into public.inv_lugares_bitacora (location_id, area, accion, lugar_id, antes, despues, empleado_id, aparato_id)
  values (d.location_id, p_area, 'ordenar_productos', v.id, to_jsonb(v_actual), to_jsonb(p_productos), p_empleado, d.id);
  return jsonb_build_object('id', v.id, 'accion', 'ordenar_productos');
end $$;

-- ── 10. Sacar un producto de un lugar, o pasarlo a otro del área (aparato) ─────────────────────────────────────────
-- Destino null = sacar (queda sin ese lugar; si no está en otro, vuelve a «sin lugar» y la encuesta lo puede mostrar).
-- Con destino: se suma al final del destino (si ya estaba ahí, solo sale del origen). No se saca lo que ya se contó en
-- un conteo abierto de ese lugar (el parcial siguiente no lo copiaría: se perdería lo contado).
create function public.inv_aparato_lugar_sacar(p_credencial text, p_area text, p_empleado uuid, p_lugar uuid, p_producto uuid,
                                               p_destino uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_lugares_aparato(p_credencial, p_area, p_empleado);
  v public.inv_lugares := public._inv_lugares_del_aparato(d, p_area, p_lugar);
  w public.inv_lugares; v_actual uuid[] := public._inv_lugar_productos_ids(v.id); v_dest uuid[];
  v_por uuid := public._inv_lugares_por(p_empleado); v_ya boolean := false; v_nombre text;
begin
  if p_producto is null or not (p_producto = any (v_actual)) then
    raise exception 'ese producto ya no está en «%»: actualizá la lista', v.nombre using errcode = 'P0001';
  end if;
  select p.nombre into v_nombre from public.inv_productos p where p.id = p_producto;
  if exists (select 1 from public.inv_conteo_lineas l where l.envio_id = public._inv_lugar_envio_abierto(v.id)
                and l.producto_id = p_producto) then
    raise exception '«%» ya se contó en «%» y ese conteo sigue abierto: se puede mover cuando lo aprueben o cuando cierre ese conteo', v_nombre, v.nombre
      using errcode = 'P0001';
  end if;
  if p_destino is not null then
    if p_destino = v.id then raise exception 'elegí otro lugar' using errcode = '22023'; end if;
    w := public._inv_lugares_del_aparato(d, p_area, p_destino);
    v_dest := public._inv_lugar_productos_ids(w.id);
    v_ya := p_producto = any (v_dest);
    if not v_ya then
      perform public._inv_lugar_productos_hacer(w.id, v_dest || p_producto, v_por);
    end if;
  end if;
  perform public._inv_lugar_productos_hacer(v.id, array_remove(v_actual, p_producto), v_por);
  insert into public.inv_lugares_bitacora (location_id, area, accion, lugar_id, producto_id, destino_id, antes, despues,
                                           empleado_id, aparato_id)
  values (d.location_id, p_area, case when p_destino is null then 'sacar_producto' else 'mover_producto' end, v.id, p_producto,
          w.id, jsonb_build_object('origen', to_jsonb(v_actual), 'destino', to_jsonb(v_dest)),
          jsonb_build_object('ya_estaba', v_ya), p_empleado, d.id);
  return jsonb_build_object('accion', case when p_destino is null then 'sacar' else 'mover' end, 'ya_estaba', v_ya);
end $$;

-- ── 11. Permisos ───────────────────────────────────────────────────────────────────────────────────────────────────
do $permisos270$
declare f text;
begin
  foreach f in array array['public._inv_lugar_guardar_hacer(text,text,uuid,text,integer,uuid)', 'public._inv_lugar_baja_hacer(uuid,uuid)',
                           'public._inv_lugar_productos_hacer(uuid,uuid[],uuid)', 'public._inv_lugares_aparato(text,text,uuid)',
                           'public._inv_lugares_por(uuid)', 'public._inv_lugares_del_aparato(public.inv_dispositivos,text,uuid)',
                           'public._inv_lugar_envio_abierto(uuid)', 'public._inv_lugar_productos_ids(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  -- las del aparato: como inv_aparato_catalogo (la credencial es la llave; sin credencial válida, 42501)
  foreach f in array array['public.inv_aparato_lugares(text,text,uuid)',
                           'public.inv_aparato_lugar_guardar(text,text,uuid,uuid,text)',
                           'public.inv_aparato_lugares_ordenar(text,text,uuid,uuid[])',
                           'public.inv_aparato_lugar_baja(text,text,uuid,uuid)',
                           'public.inv_aparato_lugar_ordenar(text,text,uuid,uuid,uuid[])',
                           'public.inv_aparato_lugar_sacar(text,text,uuid,uuid,uuid,uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $permisos270$;

commit;
