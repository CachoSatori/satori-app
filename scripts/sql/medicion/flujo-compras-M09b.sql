-- M9 (complemento) · Artículos activos por categoría dentro de cada área, con y sin precio.
-- Mismo propósito que M09 (lista de críticos, PR 14). Solo lectura, solo conteos.
select coalesce(pr.area,'(sin área)') area, coalesce(pr.categoria,'(sin categoría)') categoria, count(*) activos,
       count(*) filter (where pr.costo_manual is not null or exists (select 1 from inv_movimientos m where m.producto_id = pr.id and m.estado = 'vigente' and m.tipo = 'compra')) con_precio
from inv_productos pr where pr.activo group by 1,2 order by 1, 3 desc limit 60;
