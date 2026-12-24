-- M6 · Notas que referencian una NC (cadenas NC ↔ ND) y NC con más de una referencia (NC de varias facturas).
-- Mide: cuánto pesan los hallazgos 298/299. Decide: si 298/299 valen un PR propio (spec §7.2, M6).
-- Solo lectura. Conteos únicamente. «Desde el corte» y «todo el historial» por separado.
with r as (
  select c.id as comp, c.tipo, c.fecha_emision >= timestamptz '2026-11-01 00:00:00-06' as desde_corte,
         count(distinct fr.clave_ref) as n_ref,
         bool_or(fr.tipo_doc = '03') as ref_a_nc,
         bool_or(fr.tipo_doc = '02') as ref_a_nd
  from fe_comprobantes c join fe_referencias fr on fr.comprobante_id = c.id
  group by 1,2,3
)
select desde_corte,
       count(*) filter (where tipo <> 'nota_credito' and ref_a_nc) as comprobantes_no_nc_que_referencian_una_nc,
       count(*) filter (where tipo = 'nota_credito' and ref_a_nc) as nc_que_referencian_una_nc,
       count(*) filter (where ref_a_nd) as que_referencian_una_nd,
       count(*) filter (where tipo = 'nota_credito') as nc_con_referencias,
       count(*) filter (where tipo = 'nota_credito' and n_ref > 1) as nc_con_mas_de_una_referencia
from r group by desde_corte order by desde_corte limit 2;
