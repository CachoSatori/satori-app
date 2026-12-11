-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 249 · Inventario C4: arranque del conteo desde las planillas (lugares + histórico)     ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Pedido del coordinador (C4, 11-dic): que Barra y Cocina empiecen a contar en la app sin cargar nada a mano y que el
-- stock arranque con historia. El lector de las planillas (scripts/inventario-c4/) arma un PLAN (lugares, orden,
-- productos ya mapeados y conteos completos) y esta función lo carga, repetible y todo o nada.
--
-- Por qué hace falta esquema (el de la 244 no lo admite tal cual):
--   · Un envío de la 244 exige empleado y aparato o sesión, y solo ancla si está APROBADO por una persona que no contó
--     (I16). Un conteo de la planilla no tiene ni lo uno ni lo otro: inventar un empleado o un aprobador sería mentir.
--   · Antes del «arranque» del área no entra ningún conteo real (regla de la 244): el histórico es, por definición,
--     anterior al arranque.
--   Diseño mínimo: el envío lleva `origen` ('app' · 'importado') y `origen_id` (archivo|hoja|bloque|lugar|fecha). Un
--   importado NO tiene empleado, aparato, sesión ni aprobación (lo exige un check) y NUNCA se aprueba (un disparador lo
--   frena con su mensaje: I16 intacta para todo lo que cuenta una persona). Ancla el stock por su marca, no por una
--   aprobación: `_inv_anclas`, `inv_stock` y `_inv_banda` leen «aprobado O importado». `inv_stock` dice si la última
--   ancla es importada («ultima_ancla_importada»).
--   · La regla del arranque sigue para la app (`_inv_conteo_guardar` no se toca) y se extiende al revés: un importado
--     tiene que ser ANTERIOR al arranque del área (si el área ya está habilitada), y el arranque no se puede poner en o
--     antes de la última fecha importada (disparador en inv_conteo_areas). Así nunca conviven en la misma fecha.
--   · Lugar «vigente en F» (244) se mide desde `creado_en`. Un lugar de la planilla existía antes de cargarse: columna
--     nueva `vigente_desde` (null en los de la app) con la primera fecha importada del área; `creado_en` sigue siendo
--     la hora real de la carga.
--   · Repetible: `origen_id` único en lugares, asignaciones y envíos (y en cada línea, el de su fila). Lo que ya existe
--     por su origen se saltea aunque después lo hayan cambiado o dado de baja los jefes: una segunda corrida no deshace
--     lo que ajustaron en la app. El id del envío es md5 de su origen (el mismo en cada corrida).
--
-- Va DESPUÉS de la 247 (ronda 2: la exige, no cambia su archivo): la regla del área del producto (barra ← barra ·
-- cocina ← cocina, sushi · general → cualquiera) se aplica acá con su propio ayudante, igual a `_inv_area_admite`, y
-- la de la 244 (un producto en una sola área por local) también.
--
-- Reemplaza (guarda md5 sobre el cuerpo VIVO, sin espacios): _inv_anclas, inv_stock y _inv_banda (244; prod y staging
-- iguales al 11-dic) e inv_conteo_revision (247, `c34ac34d…`: sin los importados, que no se revisan ni se aprueban).
-- Misma firma: los permisos quedan como estaban.
-- No toca: Caja (cash_movements, I5), sagrados, inv_productos, inv_movimientos, employees, las demás funciones de la 247
-- ni los datos existentes (todas las columnas nuevas arrancan vacías o con su valor por defecto). anon: nada.
-- `inv_conteo_importar` no tiene EXECUTE para ningún rol de la API (anon, authenticated) ni para service_role: la corre
-- el dueño de la base (conector o Management API), con la firma del dueño. `p_por` es un dato que pone el que la corre
-- (la función exige que sea un owner activo); no es una autenticación. En prod NO se carga nada con este PR.
-- Vuelta atrás: scripts/sql/249_rollback.sql. Pruebas y mutaciones: scripts/sql/249_pruebas.sql (+ .py).

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda249$
declare o text; h text; v_ck int;
begin
  for o, h in select x.f, x.h from (values
      ('_inv_anclas', '66e42bb3530697ad8ae9e33d11793314'),
      ('inv_stock',   '0a3ce1c518bc7ff0894daeb3935d89af'),
      ('_inv_banda',  '7e63dd08f6137969a08860abd1a19b34')) x(f, h) loop
    if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = o) is distinct from h then
      raise exception '249: public.% no es la de la 244 (md5 distinto): se para sin tocar nada', o;
    end if;
  end loop;
  -- ronda 2: la 249 va DESPUÉS de la 247 (orden 247 → 248 → 249) y reemplaza su inv_conteo_revision
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_conteo_revision') is distinct from 'c34ac34de82f16b2a229941637fe428d' then
    raise exception '249: public.inv_conteo_revision no es la de la 247 (md5 distinto o falta la 247): se para sin tocar nada';
  end if;
  if to_regprocedure('public.inv_conteo_importar(text,text,uuid,jsonb)') is not null
     or to_regprocedure('public._inv_importado_admite(text,text)') is not null then
    raise exception '249: las funciones de la 249 ya existen: se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public'
               and ((table_name = 'inv_conteo_envios' and column_name in ('origen', 'origen_id'))
                 or (table_name = 'inv_lugares' and column_name in ('origen_id', 'vigente_desde'))
                 or (table_name in ('inv_producto_lugar', 'inv_conteo_lineas') and column_name = 'origen_id'))) then
    raise exception '249: las columnas de la 249 ya existen: se para sin tocar nada';
  end if;
  -- el único check de «aparato o sesión» de la 244 (se reemplaza por el de origen)
  select count(*) into v_ck from pg_constraint c
   where c.conrelid = 'public.inv_conteo_envios'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) = 'CHECK (((dispositivo_id IS NOT NULL) OR (perfil_id IS NOT NULL)))';
  if v_ck <> 1 then
    raise exception '249: inv_conteo_envios no tiene el check «aparato o sesión» de la 244: se para sin tocar nada';
  end if;
end $guarda249$;

-- ── 1. Esquema ─────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.inv_lugares add column origen_id text, add column vigente_desde timestamptz;
create unique index inv_lugares_origen_uq on public.inv_lugares (origen_id) where origen_id is not null;
alter table public.inv_producto_lugar add column origen_id text;
create unique index inv_producto_lugar_origen_uq on public.inv_producto_lugar (origen_id) where origen_id is not null;
alter table public.inv_conteo_lineas add column origen_id text;

alter table public.inv_conteo_envios
  add column origen text not null default 'app' check (origen in ('app', 'importado')),
  add column origen_id text;
create unique index inv_conteo_envios_origen_uq on public.inv_conteo_envios (origen_id) where origen_id is not null;
alter table public.inv_conteo_envios alter column empleado_id drop not null;
do $ck249$
declare v_nombre text;
begin
  select c.conname into v_nombre from pg_constraint c
   where c.conrelid = 'public.inv_conteo_envios'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) = 'CHECK (((dispositivo_id IS NOT NULL) OR (perfil_id IS NOT NULL)))';
  execute format('alter table public.inv_conteo_envios drop constraint %I', v_nombre);
end $ck249$;
-- app: como en la 244 (empleado + aparato o sesión, sin origen_id). importado: sin persona, sin aparato, sin sesión,
-- sin aprobación, completo y con su origen.
alter table public.inv_conteo_envios add constraint inv_conteo_envios_origen_ck check (
  (origen = 'app' and empleado_id is not null and (dispositivo_id is not null or perfil_id is not null) and origen_id is null)
  or (origen = 'importado' and empleado_id is null and dispositivo_id is null and perfil_id is null
      and aprobado_por is null and aprobado_en is null and tipo = 'completo' and origen_id is not null));

-- Un importado nunca se aprueba (I16: nadie «aprueba» un conteo que no vio contar) y su origen no cambia.
create function public._inv_envio_importado_guarda()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if old.origen = 'importado' and (new.aprobado_por is not null or new.aprobado_en is not null) then
    raise exception 'un conteo importado de la planilla no se aprueba: ancla por su marca, no por una persona (I16)'
      using errcode = 'P0001';
  end if;
  if new.origen is distinct from old.origen or new.origen_id is distinct from old.origen_id then
    raise exception 'el origen de un conteo no se cambia' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger inv_conteo_envios_importado_guarda before update on public.inv_conteo_envios
  for each row execute function public._inv_envio_importado_guarda();

-- El arranque de un área va DESPUÉS de lo importado (si no, importado y app convivirían en la misma fecha).
create function public._inv_area_arranque_guarda()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare v_max date;
begin
  select max(e.fecha_conteo) into v_max from public.inv_conteo_envios e
   where e.location_id = new.location_id and e.area = new.area and e.origen = 'importado';
  if v_max is not null and new.arranque <= v_max then
    raise exception 'el arranque de % tiene que ser posterior al último conteo importado de la planilla (%)', new.area, v_max
      using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger inv_conteo_areas_arranque_guarda before insert or update of arranque on public.inv_conteo_areas
  for each row execute function public._inv_area_arranque_guarda();
revoke all on function public._inv_envio_importado_guarda() from public, anon, authenticated;
revoke all on function public._inv_area_arranque_guarda() from public, anon, authenticated;

-- ── 2. Ayudante: el área del lugar admite el producto (misma regla que _inv_area_admite de la 247) ──────────────────
create function public._inv_importado_admite(p_area_lugar text, p_area_producto text)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p_area_producto = 'general'
                  or (p_area_lugar = 'barra' and p_area_producto = 'barra')
                  or (p_area_lugar = 'cocina' and p_area_producto in ('cocina', 'sushi')), false)
$$;
revoke all on function public._inv_importado_admite(text,text) from public, anon, authenticated;

-- ── 3. Ancla «aprobado O importado» (cuerpos de la 244 + las líneas «249») ──────────────────────────────────────────
create or replace function public._inv_banda(p_lugar uuid, p_producto uuid)
returns table (minimo numeric, maximo numeric, fecha date, cantidad numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select case when l.cantidad > 0 then round(l.cantidad / 3, 3) end,
         case when l.cantidad > 0 then round(l.cantidad * 3, 3) end,
         e.fecha_conteo, l.cantidad
    from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id
   where e.lugar_id = p_lugar and l.producto_id = p_producto
     and e.estado = 'vigente' and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado') -- 249
   order by e.fecha_conteo desc, e.aprobado_en desc nulls last
   limit 1
$$;

create or replace function public._inv_anclas(p_local text, p_area text, p_hasta date)
returns table (fecha date) language sql stable security definer set search_path = public, pg_temp as $$
  with f as (
    select distinct e.fecha_conteo as fecha from public.inv_conteo_envios e
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo <= p_hasta
       and e.estado = 'vigente' and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado'))
  select f.fecha from f
   where exists (select 1 from public.inv_lugares lg
                  where lg.location_id = p_local and lg.area = p_area
                    and coalesce(lg.vigente_desde, lg.creado_en) < ((f.fecha + 2)::timestamp at time zone 'America/Costa_Rica')
                    and (lg.baja_en is null or lg.baja_en >= (f.fecha::timestamp at time zone 'America/Costa_Rica')))
     and not exists (
       select 1 from public.inv_lugares lg
        where lg.location_id = p_local and lg.area = p_area
          and coalesce(lg.vigente_desde, lg.creado_en) < ((f.fecha + 2)::timestamp at time zone 'America/Costa_Rica')
          and (lg.baja_en is null or lg.baja_en >= (f.fecha::timestamp at time zone 'America/Costa_Rica'))
          and not exists (select 1 from public.inv_conteo_envios e
                           where e.lugar_id = lg.id and e.fecha_conteo = f.fecha and e.estado = 'vigente'
                             and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')))
$$;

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

-- ── 3b. Revisión de gerencia sin los importados (ronda 2, verificador 11-dic) ─────────────────────────────────────
-- Cuerpo de la 247 + una línea: un importado no tiene a nadie que lo contó ni se puede aprobar (I16, disparador de
-- arriba). Si la revisión lo listara, la pantalla lo mostraría «pendiente de aprobar» y «Aprobar» daría P0001. Es
-- historia de la planilla: se ve en el stock (ancla importada), no en la revisión. Misma firma: permisos como estaban.
create or replace function public.inv_conteo_revision(p_local text, p_area text, p_fecha date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso a los conteos de este local' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'lugar_id', e.lugar_id, 'lugar', lg.nombre, 'tipo', e.tipo, 'estado', e.estado,
             'enviado_en', e.enviado_en, 'recibido_en', e.recibido_en,
             'conto', (select x.nombre from public._inv_conteo_empleados(p_local) x where x.id = e.empleado_id),
             'empleado_id', e.empleado_id,
             'origen', case when e.dispositivo_id is not null then 'aparato' else 'sesion' end,
             'sesion', (select jsonb_build_object('id', pr.id, 'nombre', pr.full_name) from public.profiles pr where pr.id = e.perfil_id),
             'aparato', (select jsonb_build_object('nombre', d.nombre, 'habilitado_por', d.habilitado_por,
                                                   'habilitado_por_nombre', ph.full_name, 'habilitado_en', d.habilitado_en)
                           from public.inv_dispositivos d left join public.profiles ph on ph.id = d.habilitado_por
                          where d.id = e.dispositivo_id),
             'aprobado_por', (select jsonb_build_object('id', pa.id, 'nombre', pa.full_name) from public.profiles pa where pa.id = e.aprobado_por),
             'aprobado_en', e.aprobado_en,
             'lineas', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id),
             'fuera_banda', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda),
             'a_confirmar', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda and not l.fuera_confirmado))
           order by lg.orden, lg.nombre, e.recibido_en)
      from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha
       and e.origen = 'app'), '[]'::jsonb);                     -- 249: los importados no se revisan ni se aprueban
end $$;

-- ── 4. La carga: plan → lugares, asignaciones y conteos importados (todo o nada, repetible) ───────────────────────
-- Plan (versión 1), lo arma scripts/inventario-c4/planillas.ts:
--   { "version": 1, "local": "...", "area": "barra|cocina", "archivos": ["<id de archivo>", ...],
--     "productos": ["<uuid de inv_productos>", ...],                       -- los demás campos se refieren por índice
--     "lugares": [{ "nombre": "...", "orden": 10, "origen": "...",
--                   "productos": [{ "p": <índice>, "orden": 1, "origen": "..." }, ...] }, ...],
--     "envios": [{ "l": <índice de lugar>, "f": "AAAA-MM-DD", "a": <índice de archivo>, "h": "<hoja>", "b": "<bloque>",
--                  "x": [[<índice de producto>, <cantidad>, <fila>, <columna>], ...] }, ...] }
-- Origen del envío: archivo|hoja|bloque|lugar|fecha. Origen de la línea: archivo|hoja|R<fila>C<columna>|fecha.
-- Cada envío tiene que traer TODOS los productos de su lugar (completo): un parcial no se importa (no ancla).
create function public.inv_conteo_importar(p_local text, p_area text, p_por uuid, p_plan jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_prods uuid[]; v_archivos text[]; v_lug uuid[] := array[]::uuid[]; v_lprods jsonb[] := array[]::jsonb[];
  v_desde date; v_hasta date; v_arranque date; v_lg record; v_pp jsonb; v_e jsonb; v_x jsonb; v_id uuid; v_origen text;
  v_prod uuid; v_lugar uuid; v_fecha date; v_esperados uuid[]; v_vinieron uuid[]; i int;
  n_lug_nuevos int := 0; n_lug_ya int := 0; n_asig_nuevas int := 0; n_asig_ya int := 0;
  n_env_nuevos int := 0; n_env_ya int := 0; n_env_app int := 0; n_lin int := 0;
begin
  -- quién y qué
  if p_area is null or p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if not exists (select 1 from public.locations where id = p_local) then
    raise exception 'local desconocido' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_por and role::text = 'owner' and is_active) then
    raise exception 'la carga la firma un owner activo (p_por)' using errcode = '42501';
  end if;
  if p_plan is null or (p_plan ->> 'version') is distinct from '1' or (p_plan ->> 'local') is distinct from p_local
     or (p_plan ->> 'area') is distinct from p_area then
    raise exception 'plan ilegible: versión, local o área no coinciden' using errcode = '22023';
  end if;
  select array_agg(x::uuid order by o) into v_prods from jsonb_array_elements_text(p_plan -> 'productos') with ordinality t(x, o);
  select array_agg(x order by o) into v_archivos from jsonb_array_elements_text(p_plan -> 'archivos') with ordinality t(x, o);
  v_prods := coalesce(v_prods, array[]::uuid[]);
  if cardinality(v_prods) <> (select count(distinct x) from unnest(v_prods) x) then
    raise exception 'plan: un producto está repetido' using errcode = '22023';
  end if;
  -- cada producto: activo, de este local y de un área que este lugar admite (244 + 247); y no contado en otra área
  if exists (select 1 from unnest(v_prods) x where not exists (
               select 1 from public.inv_productos p where p.id = x and p.location_id = p_local and p.activo
                  and public._inv_importado_admite(p_area, p.area))) then
    raise exception 'plan: un producto no es de este local, está inactivo o es de otra área' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_prods) x join public.inv_producto_lugar pl on pl.producto_id = x and pl.activo
               join public.inv_lugares o on o.id = pl.lugar_id
              where o.area <> p_area and o.location_id = p_local) then
    raise exception 'plan: un producto ya se cuenta en otra área de este local' using errcode = '23505';
  end if;
  select min((e ->> 'f')::date), max((e ->> 'f')::date) into v_desde, v_hasta from jsonb_array_elements(p_plan -> 'envios') e;
  select arranque into v_arranque from public.inv_conteo_areas where location_id = p_local and area = p_area;
  if v_arranque is not null and v_hasta >= v_arranque then
    raise exception 'plan: hay conteos del % o después y el área arranca el %: lo importado va antes del arranque', v_arranque, v_arranque
      using errcode = 'P0001';
  end if;

  -- lugares y asignaciones (lo que ya existe por su origen no se toca)
  for v_lg in select l, o from jsonb_array_elements(p_plan -> 'lugares') with ordinality t(l, o) order by o loop
    v_origen := v_lg.l ->> 'origen';
    if v_origen is null or coalesce(btrim(v_lg.l ->> 'nombre'), '') = '' then
      raise exception 'plan: un lugar sin nombre u origen' using errcode = '22023';
    end if;
    select id into v_id from public.inv_lugares where origen_id = v_origen;
    if found then
      n_lug_ya := n_lug_ya + 1;
    else
      if exists (select 1 from public.inv_lugares where location_id = p_local and area = p_area and baja_en is null
                   and lower(btrim(nombre)) = lower(btrim(v_lg.l ->> 'nombre'))) then
        raise exception 'ya hay un lugar «%» hecho en la app: se para sin tocar nada', v_lg.l ->> 'nombre' using errcode = '23505';
      end if;
      insert into public.inv_lugares (location_id, area, nombre, orden, creado_por, origen_id, vigente_desde)
      values (p_local, p_area, btrim(v_lg.l ->> 'nombre'), (v_lg.l ->> 'orden')::int, p_por, v_origen,
              case when v_desde is not null then (v_desde::timestamp at time zone 'America/Costa_Rica') end)
      returning id into v_id;
      n_lug_nuevos := n_lug_nuevos + 1;
    end if;
    v_lug := v_lug || v_id;
    v_lprods := v_lprods || coalesce(v_lg.l -> 'productos', '[]'::jsonb);
    for v_pp in select x from jsonb_array_elements(coalesce(v_lg.l -> 'productos', '[]'::jsonb)) x loop
      v_prod := v_prods[(v_pp ->> 'p')::int + 1];
      if v_prod is null or (v_pp ->> 'origen') is null then
        raise exception 'plan: una asignación sin producto u origen' using errcode = '22023';
      end if;
      if exists (select 1 from public.inv_producto_lugar where origen_id = v_pp ->> 'origen')
         or exists (select 1 from public.inv_producto_lugar where lugar_id = v_id and producto_id = v_prod and activo) then
        n_asig_ya := n_asig_ya + 1;
      else
        insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, origen_id)
        values (p_local, v_id, v_prod, (v_pp ->> 'orden')::int, p_por, v_pp ->> 'origen');
        n_asig_nuevas := n_asig_nuevas + 1;
      end if;
    end loop;
  end loop;

  -- conteos completos importados
  for v_e in select e from jsonb_array_elements(coalesce(p_plan -> 'envios', '[]'::jsonb)) e loop
    i := (v_e ->> 'l')::int + 1;
    v_lugar := v_lug[i];
    v_fecha := (v_e ->> 'f')::date;
    if v_lugar is null or v_fecha is null or v_archivos[(v_e ->> 'a')::int + 1] is null then
      raise exception 'plan: un envío sin lugar, fecha o archivo' using errcode = '22023';
    end if;
    v_origen := v_archivos[(v_e ->> 'a')::int + 1] || '|' || (v_e ->> 'h') || '|' || (v_e ->> 'b') || '|'
                || (p_plan -> 'lugares' -> (i - 1) ->> 'nombre') || '|' || v_fecha;
    -- completo: exactamente los productos del lugar en el plan, sin repetir, cada uno con un número
    select coalesce(array_agg(u order by u), array[]::uuid[]) into v_esperados
      from (select v_prods[(x ->> 'p')::int + 1] as u from jsonb_array_elements(v_lprods[i]) x) s;
    select coalesce(array_agg(u order by u), array[]::uuid[]) into v_vinieron
      from (select v_prods[(x ->> 0)::int + 1] as u from jsonb_array_elements(v_e -> 'x') x) s;
    if cardinality(v_esperados) = 0 or v_esperados is distinct from v_vinieron then
      raise exception 'plan: el conteo % no trae exactamente los productos de su lugar (un parcial no se importa)', v_origen
        using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(v_e -> 'x') x
                where jsonb_typeof(x -> 1) <> 'number' or (x ->> 1)::numeric < 0 or (x ->> 1)::numeric >= 1000000) then
      raise exception 'plan: el conteo % trae una cantidad vacía o fuera de rango (vacío no es cero)', v_origen using errcode = '22023';
    end if;
    if exists (select 1 from public.inv_conteo_envios where origen_id = v_origen) then
      n_env_ya := n_env_ya + 1;
      continue;
    end if;
    if exists (select 1 from public.inv_conteo_envios where lugar_id = v_lugar and fecha_conteo = v_fecha
                 and estado = 'vigente' and tipo <> 'prueba') then
      n_env_app := n_env_app + 1;     -- ya hay un conteo vigente de ese lugar y fecha: manda el que está
      continue;
    end if;
    v_id := md5('inv-conteo-importado|' || v_origen)::uuid;
    insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, perfil_id,
                                          tipo, estado, enviado_en, origen, origen_id)
    values (v_id, p_local, p_area, v_lugar, v_fecha, null, null, null, 'completo', 'vigente', now(), 'importado', v_origen);
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, origen_id)
    select v_id, v_prods[(x ->> 0)::int + 1], (x ->> 1)::numeric,
           v_archivos[(v_e ->> 'a')::int + 1] || '|' || (v_e ->> 'h') || '|R' || (x ->> 2) || 'C' || (x ->> 3) || '|' || v_fecha
      from jsonb_array_elements(v_e -> 'x') x;
    n_env_nuevos := n_env_nuevos + 1;
    n_lin := n_lin + jsonb_array_length(v_e -> 'x');
  end loop;

  return jsonb_build_object('local', p_local, 'area', p_area,
    'lugares_nuevos', n_lug_nuevos, 'lugares_ya', n_lug_ya, 'asignaciones_nuevas', n_asig_nuevas, 'asignaciones_ya', n_asig_ya,
    'conteos_nuevos', n_env_nuevos, 'conteos_ya', n_env_ya, 'conteos_omitidos_por_app', n_env_app, 'lineas_nuevas', n_lin,
    'desde', v_desde, 'hasta', v_hasta);
end $$;
-- Ronda 2: también service_role (lo tenía por los privilegios por defecto del esquema). Solo el dueño de la base.
revoke all on function public.inv_conteo_importar(text,text,uuid,jsonb) from public, anon, authenticated, service_role;
