-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 332 · Qué se cuenta y cada cuánto: la regla, guardada (parte 1)                         ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge.
-- Hoy todo se cuenta en cada fecha, y lo que nadie cuenta termina como 0. Esta parte SOLO guarda la regla, por producto y local:
--   semanal (cada lunes y el día 1) · mensual (solo el día 1) · nunca (no se cuenta).
-- Sin fila, un producto es semanal: lo de hoy. NINGÚN cálculo lee la tabla todavía (stock, consumo, conteo y cierre no cambian: no se
-- reemplaza ninguna función). Los cálculos la leen desde las partes siguientes, cada una con su firma.
--
--   · Cambian: owner y contador, de a uno o en lote, con motivo; queda quién y cuándo. Ven: la gerencia del local y el jefe vigente del
--     área (la suya). anon y el resto, nada. La tabla no tiene permisos directos ni políticas.
--   · Rige desde la próxima fecha de conteo (lunes o día 1) de HOY en adelante, hora de Costa Rica, en que el área del producto todavía
--     no tiene envíos. Nunca hacia atrás: el martes, el conteo del lunes que quedó sin hacer sigue con la regla que tenía.
--   · La tabla solo suma filas (un trigger lo exige). Corregir antes de la fecha es otra fila con el mismo `desde` y el `n` siguiente:
--     vale la última. Volver atrás una carga también es sumar filas.
--   · La carga inicial va por un script firmado aparte: puede insertar un `desde` anterior; esta migración no carga nada.
-- No depende de las 308 a 331. No toca datos, caja (I5) ni sagrados. Sin pg_net ni cron.
-- Vuelta atrás: scripts/sql/332_rollback.sql. Pruebas y mutaciones: scripts/sql/332_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda332$
declare v text;
begin
  select string_agg(f, ', ') into v from unnest(array[
    'public.get_my_role()', 'public.puede_ver_local_estricto(text)', 'public._inv_conteo_fecha(date)', 'public._inv_hoy_cr()',
    'public._inv_conteo_gerencia(text)', 'public._inv_puede_configurar(text,text)', 'public._inv_area_admite(text,text)']) f
   where to_regprocedure(f) is null;
  if v is not null then raise exception '332: faltan %. Se para sin tocar nada', v; end if;
  if to_regclass('public.inv_conteo_frecuencia') is not null then
    raise exception '332: inv_conteo_frecuencia ya existe: se para sin tocar nada';
  end if;
end $guarda332$;

-- ── 1. Tabla ──
create table public.inv_conteo_frecuencia (
  id           uuid        primary key default gen_random_uuid(),
  location_id  text        not null references public.locations (id),
  producto_id  uuid        not null references public.inv_productos (id),
  frecuencia   text        not null check (frecuencia in ('semanal', 'mensual', 'nunca')),
  desde        date        not null check (extract(isodow from desde) = 1 or extract(day from desde) = 1),   -- una fecha de conteo
  n            integer     not null default 1 check (n >= 1),
  motivo       text        not null check (length(btrim(motivo)) between 3 and 200),
  lote         uuid        not null,
  por          uuid        not null,
  en           timestamptz not null default now(),
  unique (location_id, producto_id, desde, n)
);
create index inv_conteo_frecuencia_lote_idx on public.inv_conteo_frecuencia (lote);
comment on table public.inv_conteo_frecuencia is
  '332: cada cuánto se cuenta un producto en un local, desde qué fecha de conteo, por qué, quién y cuándo. Vale la última fila (desde, n) que ya rige; sin fila, semanal. Solo suma filas y solo por funciones.';
alter table public.inv_conteo_frecuencia enable row level security;
revoke all on table public.inv_conteo_frecuencia from public, anon, authenticated;

create function public._inv_frecuencia_solo_suma()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'inv_conteo_frecuencia solo suma filas: para corregir, agregá otra' using errcode = '42501';
end $$;
create trigger inv_conteo_frecuencia_solo_suma before update or delete or truncate on public.inv_conteo_frecuencia
  for each statement execute function public._inv_frecuencia_solo_suma();

-- ── 2. La regla ──
-- La frecuencia que rige en esa fecha. Sin fila, semanal.
create function public._inv_frecuencia(p_local text, p_producto uuid, p_fecha date)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select f.frecuencia from public.inv_conteo_frecuencia f
                    where f.location_id = p_local and f.producto_id = p_producto and f.desde <= p_fecha
                    order by f.desde desc, f.n desc limit 1), 'semanal')
$$;

-- ¿Se cuenta en esa fecha de conteo? p_fecha es la que da _inv_conteo_fecha (lunes o día 1).
create function public._inv_toca(p_local text, p_producto uuid, p_fecha date)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case public._inv_frecuencia(p_local, p_producto, p_fecha)
           when 'nunca' then false when 'mensual' then extract(day from p_fecha) = 1 else true end
$$;

-- Desde cuándo rige un cambio hecho en p_ahora: la primera fecha de conteo, de hoy (Costa Rica) en adelante, sin envíos en el área del
-- producto (la de sus lugares; si no tiene, la de su ficha). Un envío que ya trae ese producto también cuenta. Nunca antes de una fila
-- ya guardada: así la última decisión es la que queda.
create function public._inv_frecuencia_desde(p_local text, p_producto uuid, p_ahora timestamptz)
returns date language sql stable security definer set search_path = public, pg_temp as $$
  with h as (select (p_ahora at time zone 'America/Costa_Rica')::date as hoy),
  lug as (select distinct lg.area from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
           where pl.producto_id = p_producto and pl.activo and lg.baja_en is null and lg.location_id = p_local),
  areas as (select area from lug
            union select a from unnest(array['barra', 'cocina']) a join public.inv_productos p on p.id = p_producto
             where not exists (select 1 from lug) and public._inv_area_admite(a, p.area)),
  prox as (select min(d.dia) as fecha from h cross join lateral (select h.hoy + i as dia from generate_series(0, 60) i) d
            where public._inv_conteo_fecha(d.dia) = d.dia
              and not exists (select 1 from public.inv_conteo_envios e
                               where e.location_id = p_local and e.fecha_conteo = d.dia and e.tipo <> 'prueba'
                                 and (e.area in (select area from areas)
                                      or exists (select 1 from public.inv_conteo_lineas l where l.envio_id = e.id and l.producto_id = p_producto))))
  select greatest(prox.fecha, (select max(f.desde) from public.inv_conteo_frecuencia f where f.location_id = p_local and f.producto_id = p_producto))
    from prox
$$;
revoke all on function public._inv_frecuencia_solo_suma(), public._inv_frecuencia(text, uuid, date), public._inv_toca(text, uuid, date),
  public._inv_frecuencia_desde(text, uuid, timestamptz) from public, anon, authenticated;

-- ── 3. Fijar, de a uno o en lote (owner y contador). Todo o nada ──
create function public.inv_conteo_frecuencia_fijar(p_local text, p_productos uuid[], p_frecuencia text, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_motivo text := btrim(coalesce(p_motivo, '')); v_ids uuid[]; v_mal text; v_lote uuid := gen_random_uuid(); v_res jsonb;
begin
  if coalesce((select public.get_my_role())::text in ('owner', 'contador'), false) is not true
     or public.puede_ver_local_estricto(p_local) is not true then
    raise exception 'solo el owner y el contador deciden cada cuánto se cuenta un producto' using errcode = '42501';
  end if;
  if p_frecuencia is null or p_frecuencia not in ('semanal', 'mensual', 'nunca') then
    raise exception 'elegí semanal, mensual o no se cuenta' using errcode = '22023';
  end if;
  if length(v_motivo) not between 3 and 200 then
    raise exception 'escribí el motivo (de 3 a 200 letras)' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(p_productos) x;
  if cardinality(v_ids) = 0 then raise exception 'elegí al menos un producto' using errcode = '22023'; end if;
  if cardinality(v_ids) > 1000 then raise exception 'son demasiados productos juntos: hasta 1000 por vez' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_ids) x where not exists (select 1 from public.inv_productos p where p.id = x and p.location_id = p_local)) then
    raise exception 'un producto no es de este local' using errcode = '22023';
  end if;
  select p.nombre into v_mal from public.inv_productos p where p.id = any (v_ids) and not p.activo order by p.nombre limit 1;
  if v_mal is not null then raise exception 'el producto «%» está inactivo', v_mal using errcode = '22023'; end if;

  -- un cambio a la vez por local; y se espera al envío que esté entrando (guardar toma el lugar «for update») para no regir sobre él
  perform pg_advisory_xact_lock(hashtext('inv-frecuencia|' || p_local));
  perform 1 from public.inv_lugares l where l.location_id = p_local and l.baja_en is null order by l.id for share;

  with d as materialized (
    select x as producto_id, public._inv_frecuencia_desde(p_local, x, now()) as desde from unnest(v_ids) x),
  nuevos as (
    insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, n, motivo, lote, por)
    select p_local, d.producto_id, p_frecuencia, d.desde,
           coalesce((select max(f.n) from public.inv_conteo_frecuencia f
                      where f.location_id = p_local and f.producto_id = d.producto_id and f.desde = d.desde), 0) + 1,
           v_motivo, v_lote, auth.uid()
      from d where public._inv_frecuencia(p_local, d.producto_id, d.desde) <> p_frecuencia   -- ya estaba así: no suma fila
    returning desde)
  select jsonb_build_object('lote', case when count(*) > 0 then v_lote end, 'frecuencia', p_frecuencia, 'cambiados', coalesce(sum(g.cuantos), 0),
           'ya_estaban', cardinality(v_ids) - coalesce(sum(g.cuantos), 0),
           'desde', coalesce(jsonb_agg(jsonb_build_object('fecha', g.desde, 'productos', g.cuantos) order by g.desde), '[]'::jsonb))
    into v_res from (select n.desde, count(*) as cuantos from nuevos n group by n.desde) g;
  return v_res;
end $$;

-- ── 4. Ver: gerencia del local (p_area null = todas) y el jefe vigente, solo su área ──
-- Trae los productos con alguna fila: `ahora` es lo que rige hoy (null = nunca se fijó: semanal) y `proxima`, lo último guardado que
-- todavía no rige. Los que no vienen son semanales.
create function public.inv_conteo_frecuencias(p_local text, p_area text default null)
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
revoke all on function public.inv_conteo_frecuencia_fijar(text, uuid[], text, text), public.inv_conteo_frecuencias(text, text) from public, anon;
grant execute on function public.inv_conteo_frecuencia_fijar(text, uuid[], text, text), public.inv_conteo_frecuencias(text, text) to authenticated;

commit;
