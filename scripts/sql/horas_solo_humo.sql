-- Humo del modo «solo horas» (mig 253 · H1–H3 del PASE-horas-solo) · prod · SOLO LECTURA · antes y después.
-- Repo público: devuelve conteos y huellas (md5), nunca montos, nombres ni logins.
--
-- Reemplazar ‹CORTE› por el día siguiente al último que va a tocar H3 (el que imprime el preámbulo, `$CORTE_HUMO`) y correr
-- UNA vez antes de H1, después de H2 (piloto) y al final de H3. Esperado DESPUÉS, en TODOS los meses:
--   tickets, lineas, huella_tickets, huella_lineas, huella_montos  → IDÉNTICAS a antes (la 253 solo puede cambiar horas:
--                                                                  ni un monto, ni un id, ni una fila de más o de menos);
--   h_registra … h_sirve, lineas_con_hora                          → iguales o MAYORES (solo suben, nunca bajan).
-- Si una huella cambia: PARAR y avisar. (A diferencia del B2 del #523, acá el id de la línea NO cambia: la huella lo incluye.)
-- Las huellas incluyen fechas: correr «antes» y «después» con el mismo conector (misma zona de sesión).
begin read only;
select to_char(t.fecha_registra at time zone 'America/Costa_Rica', 'YYYY-MM') as mes,
       count(distinct t.id)                                         as tickets,
       count(l.id)                                                  as lineas,
       count(l.pedido_registra_en)                                  as h_registra,
       count(l.pedido_envia_en)                                     as h_envia,
       count(l.pedido_preparando_en)                                as h_preparando,
       count(l.pedido_prepara_en)                                   as h_prepara,
       count(l.pedido_sirve_en)                                     as h_sirve,
       count(l.id) filter (where num_nonnulls(l.pedido_registra_en, l.pedido_envia_en, l.pedido_preparando_en,
                                              l.pedido_prepara_en, l.pedido_sirve_en) > 0) as lineas_con_hora,
       -- el ticket ENTERO (id e ingested_at incluidos: «solo horas» no toca la tabla de tickets)
       left(md5(string_agg(distinct to_jsonb(t)::text, '|' order by to_jsonb(t)::text)), 12) as huella_tickets,
       -- la línea entera MENOS las cinco horas (id y ticket_id incluidos: no se borra ni se inserta)
       left(md5(coalesce(string_agg((to_jsonb(l) - 'pedido_registra_en' - 'pedido_envia_en' - 'pedido_preparando_en'
                                     - 'pedido_prepara_en' - 'pedido_sirve_en')::text, '|' order by l.id), '')), 12) as huella_lineas,
       -- solo plata (redundante con las dos de arriba, a propósito: es la que pidió el dueño)
       left(md5(string_agg(distinct concat_ws(';', t.id, t.total_crc, t.efectivo_crc, t.tarjeta_crc, t.electronico_crc,
                                     t.deposito_crc, t.cheque_crc, t.cxc_crc, t.dolares_efectivo, t.dolares_tarjeta,
                                     t.vuelto_crc, t.descuento_crc, t.servicio_crc, t.valor_servido_crc, t.iva_crc,
                                     t.regalia_crc), '|'
                                     order by concat_ws(';', t.id, t.total_crc, t.efectivo_crc, t.tarjeta_crc, t.electronico_crc,
                                     t.deposito_crc, t.cheque_crc, t.cxc_crc, t.dolares_efectivo, t.dolares_tarjeta,
                                     t.vuelto_crc, t.descuento_crc, t.servicio_crc, t.valor_servido_crc, t.iva_crc,
                                     t.regalia_crc))
                || coalesce(string_agg(concat_ws(';', l.id, l.cantidad, l.precio, l.monto), '|' order by l.id), '')), 12)
                                                                    as huella_montos
  from public.pos_ndf_tickets t
  left join public.pos_ndf_ticket_lines l on l.ticket_id = t.id
 where t.local = 'santa-teresa'
   and t.fecha_registra >= timestamptz '2024-01-01 00:00:00-06:00'
   and t.fecha_registra <  timestamptz '‹CORTE› 00:00:00-06:00'   -- ← CORTE (el $CORTE_HUMO del preámbulo)
 group by 1
 order by 1;
rollback;
