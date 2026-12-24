-- M9 · Artículos activos por área y categoría; con y sin precio; y concentración del gasto de 30 días por área
-- (cuántos artículos hacen falta para llegar al 50 %, 80 % del costo de compras de los últimos 30 días).
-- Mide: tamaño de la lista de críticos. Decide: lista de críticos y umbral (PR 14) (spec §7.2, M9).
-- Solo lectura. Sin nombres de artículos ni montos: solo conteos y proporciones. «Con precio» = costo manual
-- o al menos una compra vigente en inv_movimientos.
with p as (
  select pr.id, coalesce(pr.area,'(sin área)') area, coalesce(pr.categoria,'(sin categoría)') categoria,
         (pr.costo_manual is not null or exists (select 1 from inv_movimientos m where m.producto_id = pr.id and m.estado = 'vigente' and m.tipo = 'compra')) as con_precio
  from inv_productos pr where pr.activo
),
g as (
  select m.producto_id, sum(m.costo_crc * m.cantidad) as gasto
  from inv_movimientos m
  where m.estado = 'vigente' and m.tipo = 'compra' and m.fecha >= current_date - 30
  group by 1 having sum(m.costo_crc * m.cantidad) > 0
),
r as (
  select p.area, g.gasto,
         sum(g.gasto) over (partition by p.area order by g.gasto desc, p.id) / sum(g.gasto) over (partition by p.area) as acum
  from g join p on p.id = g.producto_id
)
select p.area,
       count(*) as activos,
       count(*) filter (where p.con_precio) as con_precio,
       count(*) filter (where not p.con_precio) as sin_precio,
       count(distinct p.categoria) as categorias,
       (select count(*) from r where r.area = p.area) as con_compra_30d,
       (select count(*) from r where r.area = p.area and r.acum <= 0.5) + 1 as articulos_para_50pct_del_gasto,
       (select count(*) from r where r.area = p.area and r.acum <= 0.8) + 1 as articulos_para_80pct_del_gasto,
       round(100.0 * (select coalesce(sum(r3.gasto) filter (where (select count(*) from r r4 where r4.area = r3.area and r4.gasto >= r3.gasto) <= 15), 0) / nullif(sum(r3.gasto), 0)
                      from r r3 where r3.area = p.area), 1) as pct_gasto_top15
from p group by p.area order by activos desc limit 20;
