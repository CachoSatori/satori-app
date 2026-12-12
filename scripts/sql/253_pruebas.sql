-- 253_pruebas · Modo «solo horas» (pos_ndf_horas_completar).
-- Staging en UNA transacción descartada: (la 250 si falta) + la 253, los casos, el rollback, y termina en ROLLBACK.
-- Nunca prod. Se corre con scripts/sql/253_pruebas.py (--armar imprime el SQL para el conector de staging; --mutar X rompe la
-- 253 a propósito y cada mutación tiene que hacer caer sus casos).
--
-- MARCADORES que llena el runner: «@@250@@» → las partes 1 y 2 de la 250 (columnas y _pos_ndf_instante, lo único de la
-- 250 que usa la 253; solo con --con-250: staging al 11-dic no la tiene); «@@253@@» → cuerpo de la 253 (con --mutar, roto); «@@253R@@» → cuerpo de 253_rollback.sql.
--
-- Datos ficticios: local «zz-prueba-253», facturas 99253xxx, productos «ZZ253-*». El caso 12 (volumen, P2) usa claves
-- REALES de staging (factura y producto de un mes entero) con horas inventadas, dentro de la transacción descartada.
-- Lo que se prueba que NO cambia, con huella md5 de la TABLA ENTERA (todas las filas de todos los locales):
--   · pos_ndf_ticket_lines: cada columna menos las cinco horas (id incluido: no se borra ni se inserta);
--   · pos_ndf_tickets: la fila entera;
--   · cash_movements: la fila entera (I5).
begin;

create temp table _caja253 on commit drop as
  select count(*) as n, md5(coalesce(string_agg(to_jsonb(m)::text, ',' order by m.id), '')) as huella from public.cash_movements m;

-- @@250@@

-- @@253@@

create temp table _r253 (n serial, caso text, ok boolean, detalle text) on commit drop;

-- huellas de todo lo que NO son horas (se recalculan después de cada escritura)
create function pg_temp.h_lineas() returns text language sql as $f$
  select md5(coalesce(string_agg((to_jsonb(l) - 'pedido_registra_en' - 'pedido_envia_en' - 'pedido_preparando_en'
                                  - 'pedido_prepara_en' - 'pedido_sirve_en')::text, ',' order by l.id), ''))
    from public.pos_ndf_ticket_lines l
$f$;
create function pg_temp.h_tickets() returns text language sql as $f$
  select md5(coalesce(string_agg(to_jsonb(t)::text, ',' order by t.id), '')) from public.pos_ndf_tickets t
$f$;
create function pg_temp.horas(p_nf text, p_cod text) returns text language sql as $f$
  select string_agg(concat_ws('|', to_char(l.pedido_registra_en at time zone 'America/Costa_Rica', 'HH24:MI'),
                              to_char(l.pedido_envia_en at time zone 'America/Costa_Rica', 'HH24:MI'),
                              to_char(l.pedido_preparando_en at time zone 'America/Costa_Rica', 'HH24:MI'),
                              to_char(l.pedido_prepara_en at time zone 'America/Costa_Rica', 'HH24:MI'),
                              to_char(l.pedido_sirve_en at time zone 'America/Costa_Rica', 'HH24:MI')), ' / ' order by l.id)
    from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
   where t.local = 'zz-prueba-253' and t.numero_factura = p_nf and l.codigo_producto = p_cod
$f$;
-- celdas de hora no nulas en las líneas ficticias
create function pg_temp.n_horas() returns bigint language sql as $f$
  select coalesce(sum(num_nonnulls(l.pedido_registra_en, l.pedido_envia_en, l.pedido_preparando_en, l.pedido_prepara_en,
                                   l.pedido_sirve_en)), 0)
    from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id where t.local = 'zz-prueba-253'
$f$;
create function pg_temp.tot(r jsonb, k text) returns int language sql as $f$ select (r -> 'totales' ->> k)::int $f$;

-- caso 15 (no pisa ninguna de las cinco): factura ficticia 99253005 del 10-dic con seis líneas. ZZ253-D1 … D5 tienen
-- cuatro horas YA guardadas y una sola en null (D1 sin registra, D2 sin envia, …, D5 sin sirve); ZZ253-D6 tiene las cinco.
-- El lote trae las cinco horas DISTINTAS para las seis. Tiene que: llenar solo la que estaba en null en D1…D5, dejar las
-- otras cuatro como estaban (5 conflictos contados) y no tocar D6 (ya completa). Como en D1…D5 la fila SÍ se actualiza
-- (tiene una en null), invertir el coalesce de cualquiera de las cinco columnas la pisa: muerde por columna.
-- Todo corre en un sub-bloque que se deshace (excepción propia): no cambia los datos ni las huellas de los otros casos.
create function pg_temp.caso15() returns text language plpgsql as $f$
declare r jsonb; v_det text; v_ok boolean; v_lote jsonb;
begin
  begin
    insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio,
                                        pax_alerta, total_crc, efectivo_crc)
    values ('zz-prueba-253', '99253005', '2026-12-10T21:00:00-06:00', 'C', 'salon', 'salonero', true, 'ok', 6000, 6000);
    insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia,
      pedido_registra_en, pedido_envia_en, pedido_preparando_en, pedido_prepara_en, pedido_sirve_en)
    select t.id, 'ZZ253-D' || i, 'Plato D', 1, 1000, 1000, 2,
           case when i = 1 then null else timestamptz '2026-12-10 20:10:00-06' end,
           case when i = 2 then null else timestamptz '2026-12-10 20:11:00-06' end,
           case when i = 3 then null else timestamptz '2026-12-10 20:12:00-06' end,
           case when i = 4 then null else timestamptz '2026-12-10 20:13:00-06' end,
           case when i = 5 then null else timestamptz '2026-12-10 20:14:00-06' end
      from public.pos_ndf_tickets t, generate_series(1, 6) i
     where t.local = 'zz-prueba-253' and t.numero_factura = '99253005';
    select jsonb_agg(jsonb_build_object('numero_factura', '99253005', 'codigo_producto', 'ZZ253-D' || i, 'dia', '2026-12-10',
             'pedido_registra_en', '2026-12-11T02:50:00.000Z', 'pedido_envia_en', '2026-12-11T02:51:00.000Z',
             'pedido_preparando_en', '2026-12-11T02:52:00.000Z', 'pedido_prepara_en', '2026-12-11T02:53:00.000Z',
             'pedido_sirve_en', '2026-12-11T02:54:00.000Z') order by i)
      into v_lote from generate_series(1, 6) i;
    r := public.pos_ndf_horas_completar('zz-prueba-253', v_lote, false);
    select bool_and(
             l.pedido_registra_en = case when d = 1 then timestamptz '2026-12-10 20:50:00-06' else timestamptz '2026-12-10 20:10:00-06' end
         and l.pedido_envia_en = case when d = 2 then timestamptz '2026-12-10 20:51:00-06' else timestamptz '2026-12-10 20:11:00-06' end
         and l.pedido_preparando_en = case when d = 3 then timestamptz '2026-12-10 20:52:00-06' else timestamptz '2026-12-10 20:12:00-06' end
         and l.pedido_prepara_en = case when d = 4 then timestamptz '2026-12-10 20:53:00-06' else timestamptz '2026-12-10 20:13:00-06' end
         and l.pedido_sirve_en = case when d = 5 then timestamptz '2026-12-10 20:54:00-06' else timestamptz '2026-12-10 20:14:00-06' end)
           and count(*) = 6,
           string_agg(d || ':' || concat_ws('|', to_char(l.pedido_registra_en at time zone 'America/Costa_Rica', 'HH24:MI'),
             to_char(l.pedido_envia_en at time zone 'America/Costa_Rica', 'HH24:MI'),
             to_char(l.pedido_preparando_en at time zone 'America/Costa_Rica', 'HH24:MI'),
             to_char(l.pedido_prepara_en at time zone 'America/Costa_Rica', 'HH24:MI'),
             to_char(l.pedido_sirve_en at time zone 'America/Costa_Rica', 'HH24:MI')), ' ' order by d)
      into v_ok, v_det
      from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id,
           lateral (select substr(l.codigo_producto, 8)::int as d) x
     where t.local = 'zz-prueba-253' and t.numero_factura = '99253005';
    v_ok := v_ok and pg_temp.tot(r, 'lineas_actualizadas') = 5 and pg_temp.tot(r, 'lineas_con_conflicto') = 6
            and pg_temp.tot(r, 'lineas_ya_completas') = 1 and pg_temp.tot(r, 'columnas_a_llenar') = 5;
    raise exception using errcode = 'P0003', message = case when v_ok then 'ok' else 'mal' end || ' · ' || v_det
      || ' · ' || (r -> 'totales')::text;
  exception when sqlstate 'P0003' then
    return sqlerrm;
  end;
end
$f$;

-- ── Datos ficticios, con INSERT directo (como los deja la ingesta): 3 facturas del 10-dic CR, una del 11-dic ────────
-- 99253001: ZZ253-A ×2 líneas sin hora · ZZ253-B 1 línea sin hora
-- 99253002: ZZ253-A 1 línea con registra y envia YA guardadas (las demás null)
-- 99253003: ZZ253-C 1 línea sin hora (factura del 11-dic: para «otro día»)
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio,
                                    pax_alerta, total_crc, efectivo_crc)
select 'zz-prueba-253', nf, fr::timestamptz, 'C', 'salon', 'salonero', true, 'ok', 3000, 3000
  from (values ('99253001', '2026-12-10T19:00:00-06:00'), ('99253002', '2026-12-10T20:00:00-06:00'),
               ('99253003', '2026-12-11T12:00:00-06:00')) v(nf, fr);
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia,
                                         pedido_registra_en, pedido_envia_en)
select t.id, v.cod, v.nom, v.cant, 1000, v.cant * 1000, v.fam, v.r::timestamptz, v.e::timestamptz
  from (values ('99253001', 'ZZ253-A', 'Plato A', 1, 2, null, null), ('99253001', 'ZZ253-A', 'Plato A', 1, 2, null, null),
               ('99253001', 'ZZ253-B', 'Plato B', 1, 3, null, null),
               ('99253002', 'ZZ253-A', 'Plato A', 3, 2, '2026-12-11T02:00:00Z', '2026-12-11T02:01:00Z'),
               ('99253003', 'ZZ253-C', 'Plato C', 1, 2, null, null)) v(nf, cod, nom, cant, fam, r, e)
  join public.pos_ndf_tickets t on t.local = 'zz-prueba-253' and t.numero_factura = v.nf;

create temp table _antes253 on commit drop as
  select (select count(*) from public.pos_ndf_ticket_lines) as n_lineas, (select count(*) from public.pos_ndf_tickets) as n_tickets,
         pg_temp.h_lineas() as h_lineas, pg_temp.h_tickets() as h_tickets,
         (select md5(string_agg(l.id::text, ',' order by l.id)) from public.pos_ndf_ticket_lines l) as h_ids;

-- el lote de las pruebas: las 5 horas de la 99253001 A (19:10 … 19:40 CR del 10-dic), B, la 99253002 A (con una hora de
-- registra DISTINTA de la guardada: conflicto, no se pisa), una clave sin ticket, una sin línea, y la 99253003 con día 10
create temp table _lote253 on commit drop as select jsonb_build_array(
  jsonb_build_object('numero_factura', '99253001', 'codigo_producto', 'ZZ253-A', 'dia', '2026-12-10',
    'pedido_registra_en', '2026-12-11T01:10:00.000Z', 'pedido_envia_en', '2026-12-11T01:11:00.000Z',
    'pedido_preparando_en', '2026-12-11T01:15:00.000Z', 'pedido_prepara_en', '2026-12-11T01:30:00.000Z',
    'pedido_sirve_en', '2026-12-11T01:40:00.000Z'),
  jsonb_build_object('numero_factura', '99253001', 'codigo_producto', 'ZZ253-B', 'dia', '2026-12-10',
    'pedido_registra_en', '2026-12-11T01:12:00.000Z', 'pedido_envia_en', null),
  jsonb_build_object('numero_factura', '99253002', 'codigo_producto', 'ZZ253-A', 'dia', '2026-12-10',
    'pedido_registra_en', '2026-12-11T02:59:00.000Z', 'pedido_envia_en', '2026-12-11T02:01:00.000Z',
    'pedido_preparando_en', '2026-12-11T02:05:00.000Z'),
  jsonb_build_object('numero_factura', '99253999', 'codigo_producto', 'ZZ253-A', 'dia', '2026-12-10',
    'pedido_registra_en', '2026-12-11T01:00:00.000Z'),
  jsonb_build_object('numero_factura', '99253001', 'codigo_producto', 'ZZ253-Z', 'dia', '2026-12-10',
    'pedido_registra_en', '2026-12-11T01:00:00.000Z'),
  jsonb_build_object('numero_factura', '99253003', 'codigo_producto', 'ZZ253-C', 'dia', '2026-12-10',
    'pedido_registra_en', 'basura', 'pedido_sirve_en', '2026-12-11T18:30:00.000Z')) as lote;

-- 01 catálogo y permisos
insert into _r253 (caso, ok, detalle)
select '01 catálogo: INVOKER, search_path fijo; solo service_role ejecuta (anon, authenticated y public no)',
       not p.prosecdef and p.proconfig @> array['search_path=public, pg_temp']
   and has_function_privilege('service_role', p.oid, 'execute')
   and not has_function_privilege('anon', p.oid, 'execute')
   and not has_function_privilege('authenticated', p.oid, 'execute')
   and not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'),
       coalesce(p.proacl::text, '-')
  from pg_proc p where p.oid = 'public.pos_ndf_horas_completar(text,jsonb,boolean)'::regprocedure;

-- 02 anon y authenticated no la pueden llamar; service_role sí (de verdad, con el rol puesto)
do $c2$
declare v_anon text := 'llamó'; v_auth text := 'llamó'; v_sr text; v_lote jsonb := (select lote from _lote253);
begin
  begin
    set local role anon;
    perform public.pos_ndf_horas_completar('zz-prueba-253', '[]'::jsonb, true);
  exception when insufficient_privilege then v_anon := 'negado';
  end;
  reset role;
  begin
    set local role authenticated;
    perform public.pos_ndf_horas_completar('zz-prueba-253', '[]'::jsonb, true);
  exception when insufficient_privilege then v_auth := 'negado';
  end;
  reset role;
  begin
    set local role service_role;
    v_sr := public.pos_ndf_horas_completar('zz-prueba-253', v_lote, true) ->> 'seco';
  exception when others then v_sr := 'error: ' || sqlerrm;
  end;
  reset role;
  insert into _r253 (caso, ok, detalle)
  values ('02 rol real: anon negado, authenticated negado, service_role llama', v_anon = 'negado' and v_auth = 'negado' and v_sr = 'true',
          v_anon || ' · ' || v_auth || ' · ' || coalesce(v_sr, '-'));
exception when others then
  reset role;
  insert into _r253 (caso, ok, detalle) values ('02 rol real: anon negado, authenticated negado, service_role llama', false, sqlerrm);
end
$c2$;

-- 03 seco (y el valor por defecto es seco): no escribe NADA y cuenta lo que haría
do $c3$
declare r jsonb; r0 jsonb;
begin
  r  := public.pos_ndf_horas_completar('zz-prueba-253', (select lote from _lote253), true);
  r0 := public.pos_ndf_horas_completar('zz-prueba-253', (select lote from _lote253));
  insert into _r253 (caso, ok, detalle)
  select '03 seco: nada cambia; cuenta 5 líneas a completar, 0 actualizadas; sin p_seco = seco',
         (r ->> 'seco')::boolean and (r0 ->> 'seco')::boolean
     and pg_temp.tot(r, 'claves') = 6 and pg_temp.tot(r, 'lineas_encontradas') = 5
     and pg_temp.tot(r, 'lineas_a_completar') = 5 and pg_temp.tot(r, 'lineas_actualizadas') = 0
     and pg_temp.tot(r0, 'lineas_actualizadas') = 0
     and pg_temp.h_lineas() = a.h_lineas and pg_temp.h_tickets() = a.h_tickets
     and pg_temp.n_horas() = 2,
         r::text
    from _antes253 a;
exception when others then
  insert into _r253 (caso, ok, detalle) values ('03 seco: nada cambia; cuenta 5 líneas a completar, 0 actualizadas; sin p_seco = seco', false, sqlerrm);
end
$c3$;

-- 04 real: completa las horas; NINGUNA otra columna de NINGUNA línea ni ticket cambia; ni una fila de más o de menos
do $c4$
declare r jsonb;
begin
  r := public.pos_ndf_horas_completar('zz-prueba-253', (select lote from _lote253), false);
  create temp table _r04 on commit drop as select r;
  insert into _r253 (caso, ok, detalle)
  select '04 real: 5 líneas actualizadas; huella de lo que no es hora IGUAL (líneas, tickets, ids, cantidades)',
         not (r ->> 'seco')::boolean and pg_temp.tot(r, 'lineas_actualizadas') = 5
     and pg_temp.tot(r, 'lineas_a_completar') = 5
     and (select count(*) from public.pos_ndf_ticket_lines) = a.n_lineas
     and (select count(*) from public.pos_ndf_tickets) = a.n_tickets
     and (select md5(string_agg(l.id::text, ',' order by l.id)) from public.pos_ndf_ticket_lines l) = a.h_ids
     and pg_temp.h_lineas() = a.h_lineas and pg_temp.h_tickets() = a.h_tickets,
         r::text
    from _antes253 a;
exception when others then
  insert into _r253 (caso, ok, detalle) values ('04 real: 5 líneas actualizadas; huella de lo que no es hora IGUAL (líneas, tickets, ids, cantidades)', false, sqlerrm);
end
$c4$;

-- 05 las horas quedan como instante (hora CR) en las DOS líneas del mismo producto; B solo la que llegó
insert into _r253 (caso, ok, detalle)
select '05 horas guardadas: A ×2 con las cinco; B solo registra (null no pisa nada)',
       pg_temp.horas('99253001', 'ZZ253-A') = '19:10|19:11|19:15|19:30|19:40 / 19:10|19:11|19:15|19:30|19:40'
   and (select l.pedido_registra_en = timestamptz '2026-12-10 19:12:00-06'
               and num_nonnulls(l.pedido_envia_en, l.pedido_preparando_en, l.pedido_prepara_en, l.pedido_sirve_en) = 0
          from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
         where t.local = 'zz-prueba-253' and t.numero_factura = '99253001' and l.codigo_producto = 'ZZ253-B'),
       pg_temp.horas('99253001', 'ZZ253-A');

-- 06 NUNCA pisa: la 99253002 tenía registra 20:00 CR y llegó 20:59 → queda 20:00 y cuenta 1 conflicto; preparando (null) se llena
insert into _r253 (caso, ok, detalle)
select '06 no pisa una hora guardada (conflicto contado) y llena solo la que estaba en null',
       l.pedido_registra_en = timestamptz '2026-12-10 20:00:00-06' and l.pedido_envia_en = timestamptz '2026-12-10 20:01:00-06'
   and l.pedido_preparando_en = timestamptz '2026-12-10 20:05:00-06' and l.pedido_prepara_en is null and l.pedido_sirve_en is null
   and pg_temp.tot((select r from _r04), 'lineas_con_conflicto') = 1,
       to_jsonb(l)::text
  from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
 where t.local = 'zz-prueba-253' and t.numero_factura = '99253002';

-- 07 no encontradas: sin ticket y sin línea se cuentan y NO se inserta nada
insert into _r253 (caso, ok, detalle)
select '07 no encontradas: 1 sin ticket, 1 sin línea; ninguna fila nueva',
       pg_temp.tot(r, 'claves_sin_ticket') = 1 and pg_temp.tot(r, 'claves_sin_linea') = 1
   and pg_temp.tot(r, 'claves_no_encontradas') = 2
   and not exists (select 1 from public.pos_ndf_tickets where local = 'zz-prueba-253' and numero_factura = '99253999')
   and not exists (select 1 from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
                    where t.local = 'zz-prueba-253' and l.codigo_producto = 'ZZ253-Z'),
       r::text
  from _r04;

-- 08 ilegible y otro día: «basura» queda null y se cuenta; la 99253003 es del 11 y vino con día 10 → se cuenta
insert into _r253 (caso, ok, detalle)
select '08 hora ilegible → null y contada; ticket de otro día contado (y la hora buena sí entra)',
       pg_temp.tot(r, 'horas_ilegibles') = 1 and pg_temp.tot(r, 'claves_otro_dia') = 1
   and (select l.pedido_registra_en is null and l.pedido_sirve_en = timestamptz '2026-12-11 12:30:00-06'
          from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
         where t.local = 'zz-prueba-253' and t.numero_factura = '99253003'),
       r::text
  from _r04;

-- 09 idempotente: repetir el mismo lote no cambia nada (0 actualizadas, todas ya completas)
do $c9$
declare r jsonb; v_h text := pg_temp.horas('99253001', 'ZZ253-A');
begin
  r := public.pos_ndf_horas_completar('zz-prueba-253', (select lote from _lote253), false);
  insert into _r253 (caso, ok, detalle)
  select '09 repetir: 0 actualizadas, 5 ya completas, mismas horas',
         pg_temp.tot(r, 'lineas_actualizadas') = 0 and pg_temp.tot(r, 'lineas_a_completar') = 0
     and pg_temp.tot(r, 'lineas_ya_completas') = 5 and pg_temp.horas('99253001', 'ZZ253-A') = v_h
     and pg_temp.h_lineas() = a.h_lineas,
         r::text
    from _antes253 a;
exception when others then
  insert into _r253 (caso, ok, detalle) values ('09 repetir: 0 actualizadas, 5 ya completas, mismas horas', false, sqlerrm);
end
$c9$;

-- 10 lote mal armado: se rechaza ENTERO (clave extra, repetida, día inválido, seco null, local raro, > 5000, no arreglo)
do $c10$
declare v_ok int := 0; v_det text := '';
  v_casos text[] := array[
    $q$select public.pos_ndf_horas_completar('zz-prueba-253', '[{"numero_factura":"99253001","codigo_producto":"ZZ253-A","dia":"2026-12-10","monto":1}]', false)$q$,
    $q$select public.pos_ndf_horas_completar('zz-prueba-253', '[{"numero_factura":"99253001","codigo_producto":"ZZ253-A","dia":"2026-12-10"},{"numero_factura":"99253001","codigo_producto":"ZZ253-A","dia":"2026-12-10"}]', false)$q$,
    $q$select public.pos_ndf_horas_completar('zz-prueba-253', '[{"numero_factura":"99253001","codigo_producto":"ZZ253-A","dia":"2026-02-31"}]', false)$q$,
    $q$select public.pos_ndf_horas_completar('zz-prueba-253', '[]', null)$q$,
    $q$select public.pos_ndf_horas_completar('ZZ PRUEBA', '[]', true)$q$,
    $q$select public.pos_ndf_horas_completar('zz-prueba-253', (select jsonb_agg(jsonb_build_object('numero_factura', g::text, 'codigo_producto', 'X', 'dia', '2026-12-10')) from generate_series(1, 5001) g), true)$q$,
    $q$select public.pos_ndf_horas_completar('zz-prueba-253', '{"numero_factura":"99253001"}', true)$q$,
    $q$select public.pos_ndf_horas_completar('zz-prueba-253', '[{"numero_factura":"","codigo_producto":"ZZ253-A","dia":"2026-12-10"}]', true)$q$];
  q text;
begin
  foreach q in array v_casos loop
    begin
      execute q;
      v_det := v_det || ' [pasó: ' || left(q, 90) || ']';
    exception when sqlstate 'P0001' then v_ok := v_ok + 1;
    end;
  end loop;
  insert into _r253 (caso, ok, detalle) values ('10 lotes mal armados: los 8 rechazados (P0001)', v_ok = 8, v_ok || '/8' || v_det);
end
$c10$;

-- 11 otro local: el mismo lote con otro local no encuentra nada (el local manda, sale del secreto en la Edge)
do $c11$
declare r jsonb;
begin
  r := public.pos_ndf_horas_completar('zz-otro-253', (select lote from _lote253), false);
  insert into _r253 (caso, ok, detalle)
  select '11 otro local: 0 encontradas, 0 actualizadas', pg_temp.tot(r, 'lineas_encontradas') = 0
     and pg_temp.tot(r, 'lineas_actualizadas') = 0 and pg_temp.tot(r, 'claves_sin_ticket') = 6, r::text;
end
$c11$;

-- 12 VOLUMEN (P2): claves reales de staging, un mes entero (hasta 5000 claves por lote, en lotes), horas inventadas.
--    Mide el seco y el real; después, la huella de todo lo que no es hora sigue IGUAL en las 237 mil líneas.
do $c12$
declare v_mes date; v_lotes jsonb[]; v_lote jsonb; v_t0 timestamptz; v_ms_seco numeric := 0; v_ms_real numeric := 0;
        v_claves int := 0; v_enc int := 0; v_act int := 0; v_nf int := 0; r jsonb; v_max_ms numeric := 0; v_ms numeric;
begin
  select date_trunc('month', max(t.fecha_registra at time zone 'America/Costa_Rica'))::date - interval '1 month'
    into v_mes from public.pos_ndf_tickets t where t.local = 'santa-teresa';
  with k as (
    select distinct t.numero_factura nf, l.codigo_producto cod, (t.fecha_registra at time zone 'America/Costa_Rica')::date dia
      from public.pos_ndf_tickets t join public.pos_ndf_ticket_lines l on l.ticket_id = t.id
     where t.local = 'santa-teresa' and t.estado = 'C' and l.codigo_producto is not null
       and t.fecha_registra >= (v_mes::timestamp at time zone 'America/Costa_Rica')
       and t.fecha_registra <  ((v_mes + interval '1 month')::timestamp at time zone 'America/Costa_Rica')
  ), n as (select k.*, (row_number() over (order by dia, nf, cod) - 1) / 5000 as grupo from k)
  select array_agg(lote order by grupo), sum(c) into v_lotes, v_claves from (
    select grupo, count(*) c, jsonb_agg(jsonb_build_object('numero_factura', nf, 'codigo_producto', cod, 'dia', dia,
             'pedido_registra_en', to_char((dia + time '19:00') at time zone 'America/Costa_Rica' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"'),
             'pedido_envia_en',    to_char((dia + time '19:01') at time zone 'America/Costa_Rica' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"'))) lote
      from n group by grupo) g;
  foreach v_lote in array coalesce(v_lotes, array[]::jsonb[]) loop
    v_t0 := clock_timestamp();
    r := public.pos_ndf_horas_completar('santa-teresa', v_lote, true);
    v_ms_seco := v_ms_seco + extract(epoch from clock_timestamp() - v_t0) * 1000;
    v_t0 := clock_timestamp();
    r := public.pos_ndf_horas_completar('santa-teresa', v_lote, false);
    v_ms := extract(epoch from clock_timestamp() - v_t0) * 1000; v_ms_real := v_ms_real + v_ms; v_max_ms := greatest(v_max_ms, v_ms);
    v_enc := v_enc + pg_temp.tot(r, 'lineas_encontradas'); v_act := v_act + pg_temp.tot(r, 'lineas_actualizadas');
    v_nf := v_nf + pg_temp.tot(r, 'claves_no_encontradas');
  end loop;
  insert into _r253 (caso, ok, detalle)
  select '12 volumen (P2): mes real de staging; todas encontradas; huella de lo que no es hora IGUAL; lote ≤ 5000 en < 8 s',
         v_claves > 1000 and v_nf = 0 and v_enc > 0 and v_act = v_enc and v_max_ms < 8000
     and pg_temp.h_lineas() = a.h_lineas and pg_temp.h_tickets() = a.h_tickets
     and (select count(*) from public.pos_ndf_ticket_lines) = a.n_lineas,
         format('mes %s · claves %s en %s lote(s) · líneas %s · actualizadas %s · seco %s ms · real %s ms (máx. por lote %s ms)',
                to_char(v_mes, 'YYYY-MM'), v_claves, coalesce(array_length(v_lotes, 1), 0), v_enc, v_act,
                round(v_ms_seco), round(v_ms_real), round(v_max_ms))
    from _antes253 a;
exception when others then
  insert into _r253 (caso, ok, detalle) values ('12 volumen (P2): mes real de staging; todas encontradas; huella de lo que no es hora IGUAL; lote ≤ 5000 en < 8 s', false, sqlerrm);
end
$c12$;

-- 13 caja intacta (I5)
insert into _r253 (caso, ok, detalle)
select '13 caja intacta (cash_movements, huella entera)',
       (select (n, huella) from _caja253) = (select (count(*), md5(coalesce(string_agg(to_jsonb(m)::text, ',' order by m.id), '')))
                                               from public.cash_movements m),
       null;

-- 15 NUNCA pisa ninguna de las cinco horas (ver pg_temp.caso15): cada columna guardada queda, solo se llena la null
do $c15$
declare v text;
begin
  v := pg_temp.caso15();
  insert into _r253 (caso, ok, detalle)
  values ('15 no pisa ninguna de las cinco horas guardadas; llena solo la null; la completa ni se toca', v like 'ok %', v);
exception when others then
  insert into _r253 (caso, ok, detalle) values ('15 no pisa ninguna de las cinco horas guardadas; llena solo la null; la completa ni se toca', false, sqlerrm);
end
$c15$;

-- 14 rollback: saca la función y nada más
do $c14$
begin
  execute $rb253$
-- @@253R@@
$rb253$;
  insert into _r253 (caso, ok, detalle)
  select '14 rollback: sin la función; columnas de la 250 y huellas intactas',
         to_regprocedure('public.pos_ndf_horas_completar(text,jsonb,boolean)') is null
     and (select count(*) from information_schema.columns where table_schema = 'public'
           and table_name = 'pos_ndf_ticket_lines' and column_name like 'pedido\_%\_en') = 5
     and pg_temp.h_lineas() = a.h_lineas,
         null
    from _antes253 a;
exception when others then
  insert into _r253 (caso, ok, detalle) values ('14 rollback: sin la función; columnas de la 250 y huellas intactas', false, sqlerrm);
end
$c14$;

-- casos esperados: 15
do $$
declare r record; v_tot int; v_ok int; v_lista text; v_esp constant int := 15; v_info text;
begin
  for r in select caso, detalle from _r253 where ok is not true order by n loop
    raise warning '253 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r253;
  select detalle into v_info from _r253 where caso like '12 %';
  if v_tot <> v_esp then
    raise exception '253-FALLAN: se esperaban % casos y hubo % (falló el armado)', v_esp, v_tot;
  elsif v_lista is not null then
    raise exception '253-FALLAN: % · %/% ok · P2: % · detalle: %', v_lista, v_ok, v_tot, v_info,
      (select string_agg(split_part(caso, ' ', 1) || '=' || left(coalesce(detalle, '-'), 300), ' | ' order by n) from _r253 where ok is not true);
  else
    raise exception '253-OK: %/% · P2: %', v_ok, v_tot, v_info;
  end if;
end
$$;

rollback;
