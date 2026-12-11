-- B2 · ¿reenviar un día duplica o pisa? · STAGING · termina en ERROR a propósito (todo se deshace) · datos ficticios.
-- Ver docs/pases/PASE-puente-unificado.md §C.2. Medido el 11-dic en staging (que NO tiene la 250: se aplicó el cuerpo
-- de supabase/migrations/250_pos_lineas_hora_por_plato.sql adentro de la MISMA transacción, antes de este bloque).
-- Resultado del 11-dic:
--   envio1 tickets=2 filas=3 · envio2 tickets=2 filas=3 huella igual (iguales=t) → reenviar NO duplica ni cambia nada;
--   envio3 con clave_fe y una hora en null → clave_fe=NULL, sirve=NULL → la ingesta PISA con null (no hay coalesce).
-- Uso: begin; <cuerpo de la 250 si staging no la tiene>; <este bloque>; rollback;
do $prueba$
declare
  tk jsonb := '[
   {"numero_factura":"900001","fecha_registra":"2026-01-15T01:00:00Z","fecha_cierra":"2026-01-15T02:00:00Z","estado":"C","canal":"salon","registrado_por":"salonero","con_servicio":true,"pax_alerta":"ok","pax_nativo":0,"pax_articulo":0,"pax":2,"total_crc":1000,"total_fuente":"pos","clave_fe":"CLAVE-FICTICIA-1","consecutivo_fe":"CONS-1"},
   {"numero_factura":"900002","fecha_registra":"2026-01-15T03:00:00Z","fecha_cierra":"2026-01-15T04:00:00Z","estado":"C","canal":"llevar","registrado_por":"cajero","con_servicio":false,"pax_alerta":"ok","pax_nativo":0,"pax_articulo":0,"pax":1,"total_crc":2000,"total_fuente":"pos"}]';
  ln jsonb := '[
   {"numero_factura":"900001","codigo_producto":"100","nombre":"PRUEBA A","cantidad":1,"precio":500,"monto":500,"familia":1,"pedido_registra_en":"2026-01-15T00:50:00.000Z","pedido_envia_en":"2026-01-15T00:51:00.000Z","pedido_preparando_en":null,"pedido_prepara_en":"2026-01-15T01:05:00.000Z","pedido_sirve_en":null},
   {"numero_factura":"900001","codigo_producto":"101","nombre":"PRUEBA B","cantidad":1,"precio":500,"monto":500,"familia":1,"pedido_registra_en":"2026-01-15T00:50:00.000Z","pedido_envia_en":"2026-01-15T00:51:00.000Z","pedido_preparando_en":"2026-01-15T00:55:00.000Z","pedido_prepara_en":"2026-01-15T01:06:00.000Z","pedido_sirve_en":"2026-01-15T01:10:00.000Z"},
   {"numero_factura":"900002","codigo_producto":"100","nombre":"PRUEBA A","cantidad":4,"precio":500,"monto":2000,"familia":1}]';
  h1 text; h2 text; n1 int; n2 int; n3 int; t1 int; t2 int; t3 int; r1 jsonb; r2 jsonb; r3 jsonb; c3 text; k3 text;
  q text := $q$ select count(*)::int, md5(coalesce(string_agg(t.numero_factura||'#'||(to_jsonb(t)-'id'-'ingested_at')::text||'#'||coalesce((to_jsonb(l)-'id'-'ticket_id')::text,''), '|' order by t.numero_factura||'#'||coalesce((to_jsonb(l)-'id'-'ticket_id')::text,'')),'')) from public.pos_ndf_tickets t left join public.pos_ndf_ticket_lines l on l.ticket_id=t.id where t.local='prueba-b2' $q$;
begin
  r1 := public.pos_ndf_ingestar('prueba-b2', tk, ln, null, null);
  execute q into n1, h1; select count(*) into t1 from public.pos_ndf_tickets where local='prueba-b2';
  r2 := public.pos_ndf_ingestar('prueba-b2', tk, ln, null, null);
  execute q into n2, h2; select count(*) into t2 from public.pos_ndf_tickets where local='prueba-b2';
  -- tercer envío: la misma factura con clave_fe null y una hora null (¿pisa?)
  r3 := public.pos_ndf_ingestar('prueba-b2',
          jsonb_set(tk, '{0,clave_fe}', 'null'::jsonb),
          jsonb_set(ln, '{1,pedido_sirve_en}', 'null'::jsonb), null, null);
  execute q into n3; select count(*) into t3 from public.pos_ndf_tickets where local='prueba-b2';
  select coalesce(clave_fe,'NULL') into k3 from public.pos_ndf_tickets where local='prueba-b2' and numero_factura='900001';
  select coalesce(l.pedido_sirve_en::text,'NULL') into c3 from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id=l.ticket_id where t.local='prueba-b2' and l.codigo_producto='101';
  raise exception 'RESULTADO_B2 envio1 tickets=% filas=% huella=% rpc=% | envio2 tickets=% filas=% huella=% rpc=% iguales=% | envio3(null) tickets=% filas=% clave_fe=% sirve_101=% rpc=%',
    t1, n1, left(h1,8), r1->>'lineas', t2, n2, left(h2,8), r2->>'lineas', (h1=h2 and n1=n2 and t1=t2), t3, n3, k3, c3, r3->>'lineas';
end
$prueba$;
