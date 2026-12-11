-- 249_rollback · Inventario C4: saca la carga desde las planillas. Vuelve _inv_anclas, inv_stock y _inv_banda al cuerpo
-- de la 244 e inv_conteo_revision al de la 247 (copiados tal cual), borra los conteos IMPORTADOS (son copia de la planilla, sin persona detrás: la planilla
-- sigue en Drive) y lo nuevo de la 249. Los lugares y asignaciones cargados SE QUEDAN (son configuración que los jefes
-- pueden haber ajustado y quizás ya tienen conteos de la app); solo pierden sus columnas origen_id / vigente_desde.
-- No toca conteos de la app. En el mismo momento va el PR que saca el .sql de main (si no, Branching la reaplica).
begin;
drop trigger if exists inv_conteo_envios_importado_guarda on public.inv_conteo_envios;
drop trigger if exists inv_conteo_areas_arranque_guarda on public.inv_conteo_areas;
drop function if exists public.inv_conteo_importar(text,text,uuid,jsonb);
drop function if exists public._inv_importado_admite(text,text);
drop function if exists public._inv_envio_importado_guarda();
drop function if exists public._inv_area_arranque_guarda();

delete from public.inv_conteo_lineas l using public.inv_conteo_envios e where e.id = l.envio_id and e.origen = 'importado';
delete from public.inv_conteo_envios where origen = 'importado';

alter table public.inv_conteo_envios drop constraint inv_conteo_envios_origen_ck;
alter table public.inv_conteo_envios add check (dispositivo_id is not null or perfil_id is not null);
alter table public.inv_conteo_envios alter column empleado_id set not null;
drop index if exists public.inv_conteo_envios_origen_uq;
alter table public.inv_conteo_envios drop column origen_id, drop column origen;
alter table public.inv_conteo_lineas drop column origen_id;
drop index if exists public.inv_producto_lugar_origen_uq;
alter table public.inv_producto_lugar drop column origen_id;
drop index if exists public.inv_lugares_origen_uq;
alter table public.inv_lugares drop column origen_id, drop column vigente_desde;

-- cuerpos de la 244, tal cual
create or replace function public._inv_banda(p_lugar uuid, p_producto uuid)
returns table (minimo numeric, maximo numeric, fecha date, cantidad numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select case when l.cantidad > 0 then round(l.cantidad / 3, 3) end,
         case when l.cantidad > 0 then round(l.cantidad * 3, 3) end,
         e.fecha_conteo, l.cantidad
    from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id
   where e.lugar_id = p_lugar and l.producto_id = p_producto
     and e.estado = 'vigente' and e.tipo = 'completo' and e.aprobado_en is not null
   order by e.fecha_conteo desc, e.aprobado_en desc
   limit 1
$$;

create or replace function public._inv_anclas(p_local text, p_area text, p_hasta date)
returns table (fecha date) language sql stable security definer set search_path = public, pg_temp as $$
  with f as (
    select distinct e.fecha_conteo as fecha from public.inv_conteo_envios e
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo <= p_hasta
       and e.estado = 'vigente' and e.tipo = 'completo' and e.aprobado_en is not null)
  select f.fecha from f
   where exists (select 1 from public.inv_lugares lg
                  where lg.location_id = p_local and lg.area = p_area
                    and lg.creado_en < ((f.fecha + 2)::timestamp at time zone 'America/Costa_Rica')
                    and (lg.baja_en is null or lg.baja_en >= (f.fecha::timestamp at time zone 'America/Costa_Rica')))
     and not exists (
       select 1 from public.inv_lugares lg
        where lg.location_id = p_local and lg.area = p_area
          and lg.creado_en < ((f.fecha + 2)::timestamp at time zone 'America/Costa_Rica')
          and (lg.baja_en is null or lg.baja_en >= (f.fecha::timestamp at time zone 'America/Costa_Rica'))
          and not exists (select 1 from public.inv_conteo_envios e
                           where e.lugar_id = lg.id and e.fecha_conteo = f.fecha and e.estado = 'vigente'
                             and e.tipo = 'completo' and e.aprobado_en is not null))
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
       and e.estado = 'vigente' and e.tipo = 'completo' and e.aprobado_en is not null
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

-- inv_conteo_revision: cuerpo de la 247, tal cual (la 249 le sumó «and e.origen = 'app'»)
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
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha), '[]'::jsonb);
end $$;

commit;
