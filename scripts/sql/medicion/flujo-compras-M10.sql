-- M10 · Líneas de FE sin código comercial: cuántas abren una llave nueva por llevar peso, lote o fecha en el detalle.
-- Mide: el alcance del hallazgo 289 (la llave `d|cabys|detalle|unidad` cambia cuando el detalle trae peso, lote o fecha).
-- Decide: si el 289 merece arreglo (spec §7.2, M10).
-- Solo lectura. Conteos únicamente; no se muestran detalles. Dos vistas: reglas vigentes (inv_linea_producto)
-- y líneas de FE desde el corte (2026-11-01 00:00 CR).
with reglas as (
  select llave, detalle_norm, cabys from inv_linea_producto where vigente and llave like 'd|%'
),
marc as (
  select llave, cabys, regexp_replace(coalesce(detalle_norm,''), '[0-9]+([.,][0-9]+)?', '#', 'g') as molde,
         (coalesce(detalle_norm,'') ~* '[0-9]+([.,][0-9]+)?\s*(kg|kgs|gr|g|lb|ml|l|lt|oz)\y') as peso,
         (coalesce(detalle_norm,'') ~* '(\ylote\y|\ylt[ -]?[0-9]|\yl[0-9]{3,})') as lote,
         (coalesce(detalle_norm,'') ~ '[0-9]{1,2}[/-][0-9]{1,2}([/-][0-9]{2,4})?') as fecha
  from reglas
),
lin as (
  select l.comprobante_id, l.numero_linea, l.cabys,
         (l.detalle ~* '[0-9]+([.,][0-9]+)?\s*(kg|kgs|gr|g|lb|ml|l|lt|oz)\y') as peso,
         (l.detalle ~* '(\ylote\y|\ylt[ -]?[0-9]|\yl[0-9]{3,})') as lote,
         (l.detalle ~ '[0-9]{1,2}[/-][0-9]{1,2}([/-][0-9]{2,4})?') as fecha
  from fe_lineas l join fe_comprobantes c on c.id = l.comprobante_id
  where c.fecha_emision >= timestamptz '2026-11-01 00:00:00-06' and c.tipo = 'factura'
    and (l.codigo_comercial is null or btrim(l.codigo_comercial) = '')
)
select (select count(*) from inv_linea_producto where vigente) as reglas_vigentes,
       (select count(*) from reglas) as reglas_sin_codigo_llave_d,
       (select count(*) from marc where peso) as llave_d_con_peso,
       (select count(*) from marc where lote) as llave_d_con_lote,
       (select count(*) from marc where fecha) as llave_d_con_fecha,
       (select count(*) from marc where peso or lote or fecha) as llave_d_con_alguno,
       (select count(*) from (select cabys, molde from marc group by 1,2 having count(*) > 1) s) as moldes_con_2_o_mas_llaves_por_numeros,
       (select coalesce(sum(n),0) from (select count(*) n from marc group by cabys, molde having count(*) > 1) s) as reglas_en_esos_moldes,
       (select count(*) from lin) as lineas_fe_sin_codigo_desde_corte,
       (select count(*) from lin where peso or lote or fecha) as de_esas_con_peso_lote_o_fecha
limit 1;
