-- M5 · Notas de crédito/débito de emisores sin proveedor vinculado, y notas en moneda distinta de CRC (desde el corte FE).
-- Mide: bordes del PR 4 (¿dónde vive un saldo cuyo emisor no tiene proveedor?). Decide: bordes de PR 4 (spec §7.2, M5).
-- Solo lectura. Conteos únicamente; no se muestran emisores.
with n as (
  select c.id, c.tipo, c.moneda, c.emisor_cedula,
         exists (select 1 from fe_emisor_proveedor e where e.cedula = c.emisor_cedula and e.activo) as con_proveedor
  from fe_comprobantes c
  where c.tipo <> 'factura' and c.tipo <> 'tiquete' and c.fecha_emision >= timestamptz '2026-11-01 00:00:00-06'
)
select count(*) as notas_desde_corte,
       count(*) filter (where not con_proveedor) as notas_emisor_sin_proveedor,
       count(distinct emisor_cedula) filter (where not con_proveedor) as emisores_distintos_sin_proveedor,
       count(*) filter (where moneda is distinct from 'CRC') as notas_moneda_no_crc,
       count(*) filter (where not con_proveedor and moneda is distinct from 'CRC') as ambas_cosas,
       (select count(*) from fe_comprobantes where fecha_emision >= timestamptz '2026-11-01 00:00:00-06' and moneda is distinct from 'CRC') as todas_las_fe_moneda_no_crc
from n
limit 1;
