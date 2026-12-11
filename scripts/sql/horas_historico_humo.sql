-- Humo de B2 (re-backfill de horas del histórico) · prod · SOLO LECTURA · antes y después de B2.
-- Ver docs/pases/PASE-puente-unificado.md §B2. Repo público: devuelve conteos y huellas (md5), nunca montos ni nombres.
--
-- Reemplazar ‹CORTE_HUMO› (el que imprime B2, mismo valor antes y después) y correr UNA vez antes y UNA después.
-- Esperado después, en cada mes que B2 marcó «ok»:
--   tickets, lineas, huella_tickets, huella_lineas  → IGUALES a antes (ningún otro dato cambió: ni montos, ni salonero,
--                                                     ni clave FE, ni una línea de más o de menos);
--   h_registra … h_sirve                            → iguales o MAYORES (solo suben las horas);
--   meses que B2 saltó                               → todo igual (no se mandaron).
-- Si una huella cambia en un mes «ok»: PARAR y avisar (algo además de las horas cambió; el PASE dice cómo volver).
begin read only;
select to_char(t.fecha_registra at time zone 'America/Costa_Rica', 'YYYY-MM') as mes,
       count(distinct t.id)                                         as tickets,
       count(l.id)                                                  as lineas,
       count(l.pedido_registra_en)                                  as h_registra,
       count(l.pedido_envia_en)                                     as h_envia,
       count(l.pedido_preparando_en)                                as h_preparando,
       count(l.pedido_prepara_en)                                   as h_prepara,
       count(l.pedido_sirve_en)                                     as h_sirve,
       count(l.id) filter (where l.pedido_registra_en is not null or l.pedido_envia_en is not null
                              or l.pedido_preparando_en is not null or l.pedido_prepara_en is not null
                              or l.pedido_sirve_en is not null)     as lineas_con_hora,
       -- huella del ticket entero menos id e ingested_at (cambia si cambia CUALQUIER otro campo)
       md5(string_agg(distinct (to_jsonb(t) - 'id' - 'ingested_at')::text, '|'
                  order by (to_jsonb(t) - 'id' - 'ingested_at')::text))          as huella_tickets,
       -- huella de las líneas sin id ni horas: como multiconjunto (B2 borra e inserta; el id cambia, el resto no)
       md5(coalesce(string_agg(t.numero_factura || '#' ||
             (to_jsonb(l) - 'id' - 'ticket_id' - 'pedido_registra_en' - 'pedido_envia_en' - 'pedido_preparando_en'
                          - 'pedido_prepara_en' - 'pedido_sirve_en')::text, '|'
             order by t.numero_factura || '#' ||
             (to_jsonb(l) - 'id' - 'ticket_id' - 'pedido_registra_en' - 'pedido_envia_en' - 'pedido_preparando_en'
                          - 'pedido_prepara_en' - 'pedido_sirve_en')::text), ''))          as huella_lineas
  from public.pos_ndf_tickets t
  left join public.pos_ndf_ticket_lines l on l.ticket_id = t.id
 where t.local = 'santa-teresa'
   and t.fecha_registra >= timestamptz '2024-01-01 00:00:00-06:00'
   and t.fecha_registra <  timestamptz '‹CORTE_HUMO› 00:00:00-06:00'   -- ← CORTE_HUMO (B2 lo imprime: el 1.º del mes en curso)
 group by 1
 order by 1;
rollback;
