-- M4 · Facturas con NC: cuántas tienen NC recibida antes de la fecha real del pago y pago por el total; cuántas tienen 2 o más NC.
-- Mide: tamaño de las costuras 307/308. Decide: alcance del PR 4 (spec §7.2, M4).
-- Solo lectura. Conteos únicamente. «Pago» = movimiento enlazado a una foto cuya clave FE es la de la factura,
-- o cruce a mano vigente (el cruce automático no se guarda, por eso es un piso). Fecha real del pago = día de registro (regla 11).
with nc as (
  select c.id as nc_id, c.fecha_emision as nc_fecha, f.id as fac_id, f.total_comprobante as fac_total
  from fe_comprobantes c
  join fe_referencias r on r.comprobante_id = c.id and r.tipo_doc = '01'
  join fe_comprobantes f on f.clave = r.clave_ref
  where c.tipo = 'nota_credito' and c.fecha_emision >= timestamptz '2026-11-01 00:00:00-06'
),
pago as (
  select fac_id, min(m.created_at) as pagado_en, sum(m.amount_crc) as pagado
  from (
    select f.id as fac_id, d.linked_movement_id as mov from fe_comprobantes f join documents d on d.clave_fe = f.clave
    where d.linked_movement_id is not null
    union
    select x.comprobante_id, d.linked_movement_id from fe_cruces x join documents d on d.id = x.document_id
    where x.vigente and d.linked_movement_id is not null
  ) q join cash_movements m on m.id = q.mov
  group by 1
),
x as (
  select n.fac_id, count(distinct n.nc_id) as n_nc,
         bool_or(p.pagado_en is not null) as pagada,
         bool_or(p.pagado_en is not null and n.nc_fecha < p.pagado_en) as nc_antes_del_pago,
         bool_or(p.pagado_en is not null and p.pagado >= n.fac_total * 0.999) as pago_por_el_total
  from nc n left join pago p on p.fac_id = n.fac_id group by 1
)
select (select count(*) from fe_comprobantes where tipo = 'nota_credito' and fecha_emision >= timestamptz '2026-11-01 00:00:00-06') as nc_desde_corte,
       count(*) as facturas_con_nc,
       count(*) filter (where n_nc >= 2) as facturas_con_2_o_mas_nc,
       count(*) filter (where pagada) as de_esas_con_pago_enlazado,
       count(*) filter (where nc_antes_del_pago) as nc_antes_del_pago,
       count(*) filter (where nc_antes_del_pago and pago_por_el_total) as nc_antes_del_pago_y_pago_por_el_total
from x
limit 1;
