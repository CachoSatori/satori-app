-- M1 · Fotos desde el corte FE (2026-11-01 00:00 CR) cuyo total leído difiere del monto del pago enlazado,
-- y fotos subidas a más de 3 días de la fecha de factura.
-- Mide: tamaño real de la costura A (315). Decide: alcance del PR 7 (spec flujo compras y stock §7.2, M1).
-- Solo lectura. Devuelve conteos y porcentajes; ningún nombre, número ni monto.
with f as (
  select d.id,
         (d.raw_json->>'total')::numeric as total_leido,
         c.amount_crc as monto_pago,
         coalesce(nullif(d.raw_json->>'moneda',''),'CRC') as moneda_leida,
         nullif(d.raw_json->>'fecha','')::date as fecha_fact,
         (d.created_at at time zone 'America/Costa_Rica')::date as fecha_subida
  from documents d
  left join cash_movements c on c.id = d.linked_movement_id
  where d.created_at >= timestamptz '2026-11-01 00:00:00-06'
    and d.tipo = 'factura' and d.estado <> 'descartado'
)
select count(*) as fotos_factura_desde_corte,
       count(*) filter (where monto_pago is not null) as con_pago_enlazado,
       count(*) filter (where monto_pago is not null and total_leido is not null and moneda_leida = 'CRC') as comparables_crc,
       count(*) filter (where monto_pago is not null and total_leido is not null and moneda_leida = 'CRC'
                         and abs(total_leido - monto_pago) > greatest(0.02 * monto_pago, 50)) as total_difiere_mas_2pct_y_50,
       count(*) filter (where monto_pago is not null and total_leido is not null and moneda_leida = 'CRC'
                         and abs(total_leido - monto_pago) > 50) as total_difiere_mas_50,
       count(*) filter (where monto_pago is not null and total_leido is not null and moneda_leida = 'CRC'
                         and abs(total_leido - monto_pago) > 0.02 * monto_pago) as total_difiere_mas_2pct,
       count(*) filter (where fecha_fact is not null) as con_fecha_leida,
       count(*) filter (where fecha_fact is not null and fecha_subida - fecha_fact > 3) as subidas_mas_3_dias_despues,
       count(*) filter (where fecha_fact is not null and fecha_subida - fecha_fact > 30) as subidas_mas_30_dias_despues,
       round(100.0 * count(*) filter (where fecha_fact is not null and fecha_subida - fecha_fact > 3)
             / nullif(count(*) filter (where fecha_fact is not null), 0), 1) as pct_subidas_mas_3_dias
from f
limit 1;
