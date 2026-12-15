-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 269 · Conteo: «Encuesta de ubicación» (dónde va cada producto sin lugar)             ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Caso (15-dic): hay productos activos de Cocina y de Barra «sin lugar» (no aparecen al contar) y «Ubicar productos»
-- le resulta complicado al personal. Pedido del dueño: una encuesta en Satori Conteo, una vez al jefe de cocina y otra
-- al de barra: un producto por pantalla, elige el área (Barra o Cocina) y uno o varios lugares de esa área, o «No lo
-- usamos / no lo tenemos», o «No sé». Al final, resumen y «Enviar». Las respuestas NO aplican nada: quedan como
-- propuestas; el coordinador las aplica después con inv_ubicar y la firma del dueño (no es parte de esta migración).
--
-- Esquema:
--   · inv_ubicacion_propuestas (nueva): local, área de la encuesta, producto, área elegida, lugares[], «no se usa»,
--     «no sé», quién (empleado elegido como en el conteo), aparato, horas del servidor, estado
--     (borrador → pendiente → aplicada | descartada). «borrador» = respondida en el aparato, sin «Enviar»: así la
--     encuesta se retoma donde quedó aunque se borre el navegador. RLS sin políticas y sin grants: solo por funciones.
--   · inv_encuesta_config (nueva, configuración por local; decisión del dueño 15-dic): la encuesta muestra solo los
--     productos sin lugar con una COMPRA VIGENTE en los últimos dias_compra días (inv_movimientos tipo compra, estado
--     vigente, fecha >= hoy CR − dias_compra). Se carga 90 para cada local existente. dias_compra null = sin ese filtro
--     (segunda vuelta: todos los sin lugar). Local sin fila = la encuesta no muestra nada (cerrado por defecto). Se cambia
--     con una fila, sin PR (scripts/sql/269_presentacion_marcar.sql, paso 5). Misma RLS: sin políticas ni grants.
--   · inv_encuesta_presentacion (nueva, configuración): productos que, después de los lugares, preguntan «¿En qué
--     presentación lo guardan?» con opciones fijas + «Otra: ___» (pedido del dueño 15-dic). El coordinador marca un
--     producto con UNA FILA (sin PR): ver scripts/sql/269_presentacion_marcar.sql. La respuesta queda en la propuesta
--     (presentacion, presentacion_otra); no toca el catálogo. Misma RLS: sin políticas ni grants.
-- Funciones (aparato: anon y authenticated, la credencial es la llave, igual que inv_aparato_catalogo de la 244):
--   · inv_encuesta_ubicacion(credencial, área): productos activos del local SIN LUGAR ACTIVO que admite el área (los
--     'general' salen en las dos), sin los marcados «no se guarda en esta área» (251) y sin los que ya tienen una
--     respuesta enviada (pendiente) de la encuesta de esa área; con los lugares de Barra y Cocina, el personal para
--     «¿Quién responde?» y el borrador de ESTE aparato. Nunca stock, costo ni proveedor.
--   · inv_encuesta_responder(credencial, área, producto, empleado, área elegida, lugares, no se usa, no sé,
--     presentación, presentación «otra»): guarda (o corrige) la respuesta como borrador del aparato. Si el producto
--     pregunta presentación, con área y lugares es obligatoria (una opción de la lista, o «Otra» con texto). Si el producto ya no está en la lista (lo ubicaron mientras
--     tanto), no guarda nada y devuelve ya_no_esta.
--   · inv_encuesta_enviar(credencial, área, empleado): los borradores del aparato en esa área pasan a «pendiente».
-- Gerencia (authenticated; owner y manager del local; el resto 42501):
--   · inv_encuesta_propuestas(local, estado): la lista con sus marcas de conflicto: barra_y_cocina (el mismo producto
--     en Barra por uno y en Cocina por otro), no_se, no_se_usa, lugares_distintos, area_no_admite, ya_tiene_lugar.
-- No toca: inv_producto_lugar, el catálogo (la presentación queda solo en la propuesta), inv_ubicar_propuestas, inv_productos, conteos, stock, cash_movements (I5) ni sagrados.
-- No reemplaza ninguna función existente. Sin pg_net. Vuelta atrás: scripts/sql/269_rollback.sql. Pruebas:
-- scripts/sql/269_pruebas.sql. Cómo leer las propuestas para aplicarlas: scripts/sql/269_leer_propuestas.sql.

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda269$
begin
  if to_regprocedure('public._inv_aparato(text)') is null or to_regprocedure('public._inv_conteo_empleados(text)') is null
     or to_regprocedure('public._inv_area_admite(text,text)') is null or to_regclass('public.inv_ubicar_propuestas') is null
     or to_regclass('public.inv_dispositivos') is null then
    raise exception '269: falta la 244/247/251: se para sin tocar nada';
  end if;
  if to_regclass('public.inv_ubicacion_propuestas') is not null
     or to_regprocedure('public.inv_encuesta_ubicacion(text,text)') is not null
     or to_regprocedure('public.inv_encuesta_propuestas(text,text)') is not null
     or to_regclass('public.inv_encuesta_presentacion') is not null
     or to_regclass('public.inv_encuesta_config') is not null then
    raise exception '269: lo de la 269 ya existe: se para sin tocar nada';
  end if;
  if exists (select 1 from supabase_migrations.schema_migrations where version = '269') then
    raise exception '269: la 269 ya está en el ledger: se para sin tocar nada';
  end if;
end $guarda269$;

-- ── 1. Tabla de propuestas ─────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_ubicacion_propuestas (
  id             uuid        primary key default gen_random_uuid(),
  location_id    text        not null references public.locations (id),
  encuesta_area  text        not null check (encuesta_area in ('barra', 'cocina')),
  producto_id    uuid        not null references public.inv_productos (id),
  area_elegida   text        check (area_elegida in ('barra', 'cocina')),
  lugares        uuid[]      not null default '{}',
  no_se_usa      boolean     not null default false,
  no_se          boolean     not null default false,
  empleado_id    uuid        not null references public.employees (id),
  aparato_id     uuid        not null references public.inv_dispositivos (id),
  estado         text        not null default 'borrador' check (estado in ('borrador', 'pendiente', 'aplicada', 'descartada')),
  creado_en      timestamptz not null default now(),
  respondido_en  timestamptz not null default now(),
  enviado_en     timestamptz,
  resuelto_por   uuid,
  resuelto_en    timestamptz,
  nota           text        check (nota is null or length(nota) <= 300),
  -- «¿En qué presentación lo guardan?» (solo productos de inv_encuesta_presentacion, solo con área y lugares)
  presentacion       text    check (presentacion is null or length(btrim(presentacion)) between 1 and 60),
  presentacion_otra  boolean not null default false,
  constraint inv_ubicacion_propuestas_presentacion_ck check ((presentacion is null or area_elegida is not null)
                                                             and (presentacion is not null or not presentacion_otra)),
  -- una sola respuesta: un área con 1 a 10 lugares, o «no se usa», o «no sé»
  constraint inv_ubicacion_propuestas_respuesta_ck check (
    (area_elegida is not null and cardinality(lugares) between 1 and 10 and not no_se_usa and not no_se)
    or (area_elegida is null and cardinality(lugares) = 0 and no_se_usa and not no_se)
    or (area_elegida is null and cardinality(lugares) = 0 and no_se and not no_se_usa)),
  constraint inv_ubicacion_propuestas_envio_ck check ((estado = 'borrador') = (enviado_en is null)),
  constraint inv_ubicacion_propuestas_resuelta_ck check ((estado in ('aplicada', 'descartada')) = (resuelto_en is not null))
);
-- un borrador por aparato, encuesta y producto (corregir = pisar el borrador)
create unique index inv_ubicacion_propuestas_borrador_uq on public.inv_ubicacion_propuestas (aparato_id, encuesta_area, producto_id)
  where estado = 'borrador';
create index inv_ubicacion_propuestas_local_idx on public.inv_ubicacion_propuestas (location_id, estado, producto_id);
alter table public.inv_ubicacion_propuestas enable row level security;
revoke all on table public.inv_ubicacion_propuestas from public, anon, authenticated;
-- Sin políticas ni grants: se lee y se escribe solo por las funciones de abajo.
comment on table public.inv_ubicacion_propuestas is
  'Mig 269. Encuesta de ubicación (Satori Conteo): dónde dice el jefe del área que va cada producto sin lugar. NO aplica nada: el coordinador la aplica con inv_ubicar y firma, y marca aplicada o descartada. borrador = respondida en el aparato sin «Enviar».';

-- Configuración: productos que preguntan la presentación. Una fila activa por producto; se marca o se apaga sin PR.
create table public.inv_encuesta_presentacion (
  id           uuid        primary key default gen_random_uuid(),
  location_id  text        not null references public.locations (id),
  producto_id  uuid        not null references public.inv_productos (id),
  opciones     text[]      not null check (cardinality(opciones) between 1 and 8
                                           and array_position(opciones, null) is null),
  activo       boolean     not null default true,
  creado_por   uuid,
  creado_en    timestamptz not null default now(),
  nota         text        check (nota is null or length(nota) <= 300)
);
create unique index inv_encuesta_presentacion_activa_uq on public.inv_encuesta_presentacion (producto_id) where activo;
alter table public.inv_encuesta_presentacion enable row level security;
revoke all on table public.inv_encuesta_presentacion from public, anon, authenticated;
comment on table public.inv_encuesta_presentacion is
  'Mig 269. Productos que en la encuesta de ubicación preguntan «¿En qué presentación lo guardan?» (opciones fijas + «Otra»). Configuración: el coordinador agrega o apaga filas (activo) sin PR. No toca el catálogo.';

-- Configuración por local: ventana de compras de la encuesta (días). null = sin filtro; sin fila = nada.
create table public.inv_encuesta_config (
  location_id    text        primary key references public.locations (id),
  dias_compra    integer     check (dias_compra is null or dias_compra between 1 and 3650),
  actualizado_en timestamptz not null default now(),
  nota           text        check (nota is null or length(nota) <= 300)
);
alter table public.inv_encuesta_config enable row level security;
revoke all on table public.inv_encuesta_config from public, anon, authenticated;
comment on table public.inv_encuesta_config is
  'Mig 269. Encuesta de ubicación: dias_compra = solo productos con una compra vigente en esos días (inv_movimientos). null = todos los sin lugar; sin fila = la encuesta no muestra nada. Se cambia con una fila, sin PR.';
-- decisión del dueño (15-dic): 90 días para cada local que existe hoy
insert into public.inv_encuesta_config (location_id, dias_compra, nota)
select l.id, 90, 'mig 269: decisión del dueño 15-dic (compra vigente en los últimos 90 días)' from public.locations l;

-- ── 2. Lista de la encuesta (interna) ──────────────────────────────────────────────────────────────────────────────
-- Productos activos del local, que admite el área, sin ningún lugar activo en el local, sin la marca «no se guarda en
-- esta área» (251), sin una respuesta ya enviada de la encuesta de esa área y con una compra vigente dentro de la
-- ventana de inv_encuesta_config (hoy CR − dias_compra; null = sin ventana; sin fila = nada).
create function public._inv_encuesta_productos(p_local text, p_area text)
returns setof public.inv_productos language sql stable security definer set search_path = public, pg_temp as $$
  select p.* from public.inv_productos p
   where p.location_id = p_local and p.activo and public._inv_area_admite(p_area, p.area)
     and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                      where pl.producto_id = p.id and pl.activo and lg.baja_en is null and lg.location_id = p_local)
     and not exists (select 1 from public.inv_ubicar_propuestas f
                      where f.fuente = 'fuera_area' and f.estado = 'descartada' and f.location_id = p_local
                        and f.area = p_area and f.producto_id = p.id)
     and not exists (select 1 from public.inv_ubicacion_propuestas e
                      where e.location_id = p_local and e.encuesta_area = p_area and e.producto_id = p.id
                        and e.estado = 'pendiente')
     and exists (select 1 from public.inv_encuesta_config k
                  where k.location_id = p_local
                    and (k.dias_compra is null
                         or exists (select 1 from public.inv_movimientos m
                                     where m.producto_id = p.id and m.location_id = p_local and m.tipo = 'compra'
                                       and m.estado = 'vigente'
                                       and m.fecha >= (now() at time zone 'America/Costa_Rica')::date - k.dias_compra)))
$$;

create function public._inv_encuesta_area(d public.inv_dispositivos, p_area text)
returns void language plpgsql stable set search_path = public, pg_temp as $$
begin
  if p_area is null or not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
  end if;
end $$;

-- ── 3. Abrir la encuesta (aparato) ─────────────────────────────────────────────────────────────────────────────────
create function public.inv_encuesta_ubicacion(p_credencial text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  perform public._inv_encuesta_area(d, p_area);
  return jsonb_build_object(
    'local', d.location_id, 'area', p_area,
    'productos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad,
                                                               'contenido', p.contenido_base, 'unidad_base', p.unidad_base,
                                                               'presentaciones', (select to_jsonb(c.opciones) from public.inv_encuesta_presentacion c
                                                                                   where c.producto_id = p.id and c.activo
                                                                                     and c.location_id = d.location_id))
                                            order by p.nombre, p.id)
                             from public._inv_encuesta_productos(d.location_id, p_area) p), '[]'::jsonb),
    'lugares', coalesce((select jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre, 'area', lg.area)
                                          order by lg.area, lg.orden, lg.nombre, lg.id)
                           from public.inv_lugares lg
                          where lg.location_id = d.location_id and lg.baja_en is null and lg.area in ('barra', 'cocina')), '[]'::jsonb),
    'empleados', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre) order by e.nombre, e.id)
                             from public._inv_conteo_empleados(d.location_id) e), '[]'::jsonb),
    'borrador', coalesce((select jsonb_agg(jsonb_build_object('producto_id', b.producto_id, 'area', b.area_elegida,
                                                              'lugares', to_jsonb(b.lugares), 'no_se_usa', b.no_se_usa,
                                                              'no_se', b.no_se, 'empleado_id', b.empleado_id,
                                                              'presentacion', b.presentacion, 'presentacion_otra', b.presentacion_otra)
                                           order by b.respondido_en, b.id)
                            from public.inv_ubicacion_propuestas b
                           where b.aparato_id = d.id and b.encuesta_area = p_area and b.estado = 'borrador'
                             and exists (select 1 from public._inv_encuesta_productos(d.location_id, p_area) q
                                          where q.id = b.producto_id)), '[]'::jsonb));
end $$;

-- ── 4. Responder (aparato): guarda o corrige el borrador ───────────────────────────────────────────────────────────
create function public.inv_encuesta_responder(p_credencial text, p_area text, p_producto uuid, p_empleado uuid,
                                              p_area_elegida text, p_lugares uuid[], p_no_se_usa boolean, p_no_se boolean,
                                              p_presentacion text, p_presentacion_otra boolean)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_aparato(p_credencial);
  v_lugares uuid[]; v_id uuid; v_no_usa boolean := coalesce(p_no_se_usa, false); v_no_se boolean := coalesce(p_no_se, false);
  v_pres text := nullif(btrim(coalesce(p_presentacion, '')), ''); v_otra boolean := coalesce(p_presentacion_otra, false);
  v_opciones text[];
begin
  perform public._inv_encuesta_area(d, p_area);
  if p_empleado is null or not exists (select 1 from public._inv_conteo_empleados(d.location_id) x where x.id = p_empleado) then
    raise exception 'elegí quién responde' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_lugares from unnest(coalesce(p_lugares, '{}')) x where x is not null;
  if (p_area_elegida is not null)::int + v_no_usa::int + v_no_se::int <> 1 then
    raise exception 'elegí un área, «No lo usamos» o «No sé»' using errcode = '22023';
  end if;
  if p_area_elegida is not null then
    if p_area_elegida not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
    if cardinality(v_lugares) = 0 then raise exception 'marcá al menos un lugar' using errcode = '22023'; end if;
    if cardinality(v_lugares) > 10 then raise exception 'son demasiados lugares' using errcode = '22023'; end if;
    if exists (select 1 from unnest(v_lugares) x
                where not exists (select 1 from public.inv_lugares lg where lg.id = x and lg.location_id = d.location_id
                                     and lg.area = p_area_elegida and lg.baja_en is null)) then
      raise exception 'algún lugar no es de % en este local', p_area_elegida using errcode = '22023';
    end if;
  elsif cardinality(v_lugares) > 0 then
    raise exception 'con «No lo usamos» o «No sé» no se marcan lugares' using errcode = '22023';
  end if;
  -- si ya no está en la lista (lo ubicaron mientras tanto, se desactivó o ya se envió), no se guarda nada
  if not exists (select 1 from public._inv_encuesta_productos(d.location_id, p_area) q where q.id = p_producto) then
    return jsonb_build_object('ok', false, 'ya_no_esta', true, 'producto_id', p_producto);
  end if;
  -- «¿En qué presentación lo guardan?»: solo los productos configurados, y ahí obligatoria con área y lugares
  select c.opciones into v_opciones from public.inv_encuesta_presentacion c
   where c.producto_id = p_producto and c.activo and c.location_id = d.location_id;
  if v_opciones is null or p_area_elegida is null then
    if v_pres is not null or v_otra then
      raise exception 'este producto no lleva presentación' using errcode = '22023';
    end if;
  elsif v_pres is null then
    raise exception 'elegí la presentación' using errcode = '22023';
  elsif v_otra then
    if length(v_pres) > 60 then raise exception 'la presentación es muy larga' using errcode = '22023'; end if;
  elsif not (v_pres = any (v_opciones)) then
    raise exception 'esa presentación no está en la lista' using errcode = '22023';
  end if;
  insert into public.inv_ubicacion_propuestas (location_id, encuesta_area, producto_id, area_elegida, lugares, no_se_usa, no_se,
                                               empleado_id, aparato_id, presentacion, presentacion_otra)
  values (d.location_id, p_area, p_producto, p_area_elegida, v_lugares, v_no_usa, v_no_se, p_empleado, d.id, v_pres, v_otra)
  on conflict (aparato_id, encuesta_area, producto_id) where estado = 'borrador'
  do update set area_elegida = excluded.area_elegida, lugares = excluded.lugares, no_se_usa = excluded.no_se_usa,
                no_se = excluded.no_se, empleado_id = excluded.empleado_id, presentacion = excluded.presentacion,
                presentacion_otra = excluded.presentacion_otra, respondido_en = now()
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'producto_id', p_producto);
end $$;

-- ── 5. Enviar (aparato): los borradores del aparato en esa área pasan a «pendiente» ────────────────────────────────
create function public.inv_encuesta_enviar(p_credencial text, p_area text, p_empleado uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial); v_n int;
begin
  perform public._inv_encuesta_area(d, p_area);
  if p_empleado is null or not exists (select 1 from public._inv_conteo_empleados(d.location_id) x where x.id = p_empleado) then
    raise exception 'elegí quién responde' using errcode = '22023';
  end if;
  -- quien envía queda como responsable de todas las respuestas de ese envío
  update public.inv_ubicacion_propuestas set estado = 'pendiente', enviado_en = now(), empleado_id = p_empleado
   where aparato_id = d.id and encuesta_area = p_area and estado = 'borrador';
  get diagnostics v_n = row_count;
  return jsonb_build_object('enviadas', v_n);
end $$;

-- ── 6. Lista para la gerencia (owner y manager del local) con conflictos ───────────────────────────────────────────
create function public.inv_encuesta_propuestas(p_local text, p_estado text default 'pendiente')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := (select public.get_my_role())::text;
begin
  if p_local is null or not (v_rol = 'owner' or (v_rol = 'manager' and public.puede_ver_local_estricto(p_local))) then
    raise exception 'no podés ver la encuesta de ubicación de este local' using errcode = '42501';
  end if;
  if p_estado is not null and p_estado not in ('pendiente', 'aplicada', 'descartada', 'borrador') then
    raise exception 'estado desconocido' using errcode = '22023';
  end if;
  return coalesce((
    with x as (
      select r.*, p.nombre, p.unidad, p.area as area_producto
        from public.inv_ubicacion_propuestas r join public.inv_productos p on p.id = r.producto_id
       where r.location_id = p_local and (p_estado is null or r.estado = p_estado)
    )
    select jsonb_agg(jsonb_build_object(
             'id', x.id, 'producto_id', x.producto_id, 'nombre', x.nombre, 'unidad', x.unidad,
             'encuesta_area', x.encuesta_area, 'area_elegida', x.area_elegida, 'estado', x.estado,
             'no_se_usa', x.no_se_usa, 'no_se', x.no_se,
             'presentacion', x.presentacion, 'presentacion_otra', x.presentacion_otra,
             'lugares', coalesce((select jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre, 'area', lg.area)
                                                   order by lg.orden, lg.nombre, lg.id)
                                    from public.inv_lugares lg where lg.id = any (x.lugares)), '[]'::jsonb),
             'quien', (select e.nombre from public._inv_conteo_empleados(p_local) e where e.id = x.empleado_id),
             'aparato', (select dd.nombre from public.inv_dispositivos dd where dd.id = x.aparato_id),
             'respondido_en', x.respondido_en, 'enviado_en', x.enviado_en,
             'conflictos', to_jsonb(array_remove(array[
               -- el mismo producto en Barra por uno y en Cocina por otro (¿lo comparten o se confundieron?)
               case when x.area_elegida is not null and exists (
                      select 1 from x y where y.producto_id = x.producto_id and y.id <> x.id
                                          and y.area_elegida is not null and y.area_elegida <> x.area_elegida)
                    then 'barra_y_cocina' end,
               case when x.no_se then 'no_se' end,
               case when x.no_se_usa then 'no_se_usa' end,
               -- misma área, otros lugares
               case when x.area_elegida is not null and exists (
                      select 1 from x y where y.producto_id = x.producto_id and y.id <> x.id
                                          and y.area_elegida = x.area_elegida
                                          and not (y.lugares @> x.lugares and x.lugares @> y.lugares))
                    then 'lugares_distintos' end,
               -- inv_ubicar no lo dejaría: el área del producto no admite esa área (247)
               case when x.area_elegida is not null and not public._inv_area_admite(x.area_elegida, x.area_producto)
                    then 'area_no_admite' end,
               -- mientras tanto alguien ya lo ubicó
               case when exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                                  where pl.producto_id = x.producto_id and pl.activo and lg.baja_en is null
                                    and lg.location_id = p_local)
                    then 'ya_tiene_lugar' end], null)))
           order by x.nombre, x.producto_id, x.encuesta_area, x.enviado_en, x.id)
      from x), '[]'::jsonb);
end $$;

-- ── 7. Permisos ────────────────────────────────────────────────────────────────────────────────────────────────────
do $permisos269$
declare f text;
begin
  foreach f in array array['public._inv_encuesta_productos(text,text)', 'public._inv_encuesta_area(public.inv_dispositivos,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  -- las del aparato: como inv_aparato_catalogo (la credencial es la llave; sin credencial válida, 42501)
  foreach f in array array['public.inv_encuesta_ubicacion(text,text)',
                           'public.inv_encuesta_responder(text,text,uuid,uuid,text,uuid[],boolean,boolean,text,boolean)',
                           'public.inv_encuesta_enviar(text,text,uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  execute 'revoke all on function public.inv_encuesta_propuestas(text,text) from public, anon';
  execute 'grant execute on function public.inv_encuesta_propuestas(text,text) to authenticated';
end $permisos269$;

commit;
