-- 221 · P2 en STAGING con datos reales (Santa Teresa): tiempos y resultados de club_excepciones (DESCUENTO_SIN_RESPALDO)
-- y del reporte de descuentos, ANTES (184) y DESPUÉS (221 aplicada DENTRO de esta transacción). Termina en ROLLBACK: no
-- deja nada (ni la 221, ni filas). Devuelve UNA fila json con las medidas: solo conteos, montos agregados por mes y ms.
-- La corre la sesión de CC del dueño: python3 scripts/sql/221_pruebas.py --staging-p2 (ref de staging fijo).
-- Ojo (hallazgo preexistente, PASE-221 §5): más de 5 llamadas al núcleo en la MISMA sesión pueden pasar a plan genérico
-- y tardar minutos; por eso cada etapa llama 4 veces (3 listas + 1 reporte).
begin;
set local statement_timeout = '120s';
select set_config('request.jwt.claims', json_build_object('sub',
         (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1),
         'role', 'authenticated')::text, true);
create temp table _m221 (etapa text, que text, dias int, filas int, ms numeric, extra jsonb) on commit drop;
create function pg_temp.medir(p_etapa text) returns void language plpgsql as $f$
declare v_d int; v_t timestamptz; v_n int; v_x jsonb; v_h date := (now() at time zone 'America/Costa_Rica')::date;
begin
  foreach v_d in array array[30, 120, 400] loop
    v_t := clock_timestamp();
    select count(*), jsonb_build_object('lineas', sum(jsonb_array_length(coalesce(detalle->'lineas_sin_respaldo', '[]'))),
                                        'a_la_cuenta', count(*) filter (where (detalle->>'descuento_a_la_cuenta')::boolean))
      into v_n, v_x from public.club_excepciones(v_h - v_d, v_h, 'santa-teresa', 'DESCUENTO_SIN_RESPALDO');
    insert into _m221 values (p_etapa, 'excepciones DSR', v_d, v_n, round(extract(epoch from clock_timestamp() - v_t) * 1000), v_x);
  end loop;
  v_t := clock_timestamp();
  select count(*), jsonb_object_agg(z.mes, jsonb_build_array(z.f, z.m)) into v_n, v_x
    from (select r.mes, sum(r.facturas) f, sum(r.descuento_crc) m
            from public.club_reporte_descuentos(v_h - 400, v_h, 'santa-teresa') r group by r.mes) z;
  insert into _m221 values (p_etapa, 'reporte (mes: [facturas, monto])', 400, v_n, round(extract(epoch from clock_timestamp() - v_t) * 1000), v_x);
end $f$;
select pg_temp.medir('antes');
-- @@221@@
select pg_temp.medir('despues');
select json_agg(json_build_object('etapa', etapa, 'que', que, 'dias', dias, 'filas', filas, 'ms', ms, 'extra', extra)
                order by que, dias, etapa) as medidas from _m221;
rollback;
