-- M3 · Facturas gemelas: mismo emisor y mismo total a <= 7 días entre sí (desde el corte FE, 2026-11-01 00:00 CR),
-- con y sin igual cantidad de líneas; más los cruces decididos a mano hoy.
-- Mide: cuántas FE podrían confundirse al cruzar. Decide: validar D-G21-1 con números (PR 3) (spec §7.2, M3).
-- Solo lectura. Conteos únicamente. «Exacta por confirmar» se calcula dentro de la función de cruce y no se guarda
-- (la función pide sesión de usuario): acá se mide el insumo (gemelas) y las decisiones a mano vigentes.
with fe as (
  select c.id, c.emisor_cedula, c.total_comprobante, c.fecha_emision::date as f,
         (select count(*) from fe_lineas l where l.comprobante_id = c.id) as nl
  from fe_comprobantes c
  where c.fecha_emision >= timestamptz '2026-11-01 00:00:00-06' and c.tipo = 'factura'
),
par as (
  select a.id as a, b.id as b, (a.nl = b.nl) as mismas_lineas
  from fe a join fe b on a.emisor_cedula = b.emisor_cedula and a.total_comprobante = b.total_comprobante
                     and a.id < b.id and abs(a.f - b.f) <= 7
)
select (select count(*) from fe) as facturas_desde_corte,
       (select count(*) from par) as pares_gemelos_emisor_y_total,
       (select count(*) from par where mismas_lineas) as pares_gemelos_igual_n_lineas,
       (select count(*) from (select a from par union select b from par) s) as facturas_en_algun_par,
       (select count(*) from fe_cruces where vigente) as cruces_a_mano_vigentes,
       (select count(*) from fe_cruces where vigente and metodo = 'manual') as cruces_a_mano_metodo_manual
limit 1;
