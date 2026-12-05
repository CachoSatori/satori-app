-- M7 · Proveedores con >= 3 fotos de factura y 0 FE en los últimos 30 días.
-- Mide: cuántos proveedores compran «sin FE» en la práctica. Decide: alcance del PR 8 (proveedor «no emite FE») (spec §7.2, M7).
-- Solo lectura. Conteos únicamente; no se muestran proveedores. La foto se asigna al proveedor del pago enlazado.
-- «Sin emisor vinculado» separa el caso en que la ausencia de FE puede ser solo un hueco del puente fe_emisor_proveedor.
with fotos as (
  select m.supplier_id, count(*) n
  from documents d join cash_movements m on m.id = d.linked_movement_id
  where d.tipo = 'factura' and d.estado <> 'descartado' and m.supplier_id is not null
    and d.created_at >= now() - interval '30 days'
  group by 1
),
fe as (
  select distinct s.supplier_id from (
    select c.supplier_id from fe_comprobantes c
      where c.supplier_id is not null and c.fecha_emision >= now() - interval '30 days'
    union
    select e.supplier_id from fe_comprobantes c join fe_emisor_proveedor e on e.cedula = c.emisor_cedula and e.activo
      where c.fecha_emision >= now() - interval '30 days'
  ) s
),
vinc as (select distinct supplier_id from fe_emisor_proveedor where activo)
select (select count(*) from fotos) as proveedores_con_foto_30d,
       count(*) filter (where f.n >= 3) as con_3_o_mas_fotos,
       count(*) filter (where f.n >= 3 and f.supplier_id not in (select supplier_id from fe)) as con_3_fotos_y_0_fe,
       count(*) filter (where f.n >= 3 and f.supplier_id not in (select supplier_id from fe)
                          and f.supplier_id not in (select supplier_id from vinc)) as de_esos_sin_emisor_vinculado,
       count(*) filter (where f.n >= 3 and f.supplier_id not in (select supplier_id from fe)
                          and f.supplier_id in (select supplier_id from vinc)) as de_esos_con_emisor_vinculado
from fotos f
limit 1;
