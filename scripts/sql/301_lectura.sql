-- 301 · Lectura ANTES de aplicar (solo lectura, prod o staging): cuántos productos de Cocina tendrían número en TODOS sus
-- lugares el 14-dic, hoy y si se aprobaran los conteos a medias vigentes. Misma regla que inv_consumo_real. Sin nombres.
begin read only;
with p as (select 'santa-teresa'::text as loc, 'cocina'::text as area, date '2026-12-14' as f),
lug as (select lg.id, lg.area from public.inv_lugares lg, p where lg.location_id = p.loc
   and coalesce(lg.vigente_desde, lg.creado_en) < ((p.f + 2)::timestamp at time zone 'America/Costa_Rica')
   and (lg.baja_en is null or lg.baja_en >= (p.f::timestamp at time zone 'America/Costa_Rica'))),
env as (select e.id, e.lugar_id, e.tipo, (e.aprobado_en is not null or e.origen = 'importado') as aprobado
   from public.inv_conteo_envios e, p where e.location_id = p.loc and e.fecha_conteo = p.f and e.estado = 'vigente' and e.tipo <> 'prueba'),
lin as (select env.lugar_id, l.producto_id from env join public.inv_conteo_lineas l on l.envio_id = env.id),
asig as (select pl.producto_id, pl.lugar_id from public.inv_producto_lugar pl join lug on lug.id = pl.lugar_id, p
   where pl.location_id = p.loc and (pl.en < ((p.f + 2)::timestamp at time zone 'America/Costa_Rica') or pl.origen_id is not null)
     and ((pl.baja_en is null and pl.activo) or pl.baja_en >= (p.f::timestamp at time zone 'America/Costa_Rica'))
   union select lin.producto_id, lin.lugar_id from lin join lug on lug.id = lin.lugar_id),
est as (select a.producto_id, lug.area,
     coalesce(e.tipo = 'completo' and e.aprobado, false) and li.producto_id is not null as hoy,
     coalesce(e.tipo = 'parcial' or e.aprobado, false) and li.producto_id is not null as con_parciales
   from asig a join lug on lug.id = a.lugar_id left join env e on e.lugar_id = a.lugar_id
   left join lin li on li.lugar_id = a.lugar_id and li.producto_id = a.producto_id),
prods as (select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id, p
     where pl.activo and lg.location_id = p.loc and lg.area = p.area and lg.baja_en is null
   union select producto_id from est, p where est.area = p.area)
select count(*) as productos, count(*) filter (where t.hoy) as con_numero_hoy, count(*) filter (where t.con_parciales) as con_parciales_aprobados,
       (select count(*) from env join lug on lug.id = env.lugar_id, p where env.tipo = 'parcial' and lug.area = p.area) as parciales
  from prods left join (select producto_id, bool_and(hoy) as hoy, bool_and(con_parciales) as con_parciales from est group by 1) t using (producto_id);
commit;
