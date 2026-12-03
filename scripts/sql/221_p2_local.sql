-- 221 · P2 LOCAL (volumen ficticio parecido al de prod) · DESCUENTO_SIN_RESPALDO y reporte de descuentos, antes (184) y
-- después (221). Solo Postgres local: escribe datos ficticios y termina en ROLLBACK. El runner pega la 221 en el marcador.
--   python3 scripts/sql/221_pruebas.py --armar-p2 | psql "<local>" -X -q
-- Volumen: 1 local, 430 días (400 + los 30 de referencia), 45 facturas C por día (≈ 19 400), 8 líneas por factura
-- (≈ 155 000 líneas; prod el 3-dic: ≈ 41 000 facturas en todo el historial del local), 24 % con descuento del PoS
-- (prod nov: 217 de 914), la mitad pareja al 10 %. Mide club_excepciones (DESCUENTO_SIN_RESPALDO) de 30, 120 y 400 días
-- y el reporte de 400 días.
begin;
set local timezone = 'UTC';
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8221-0000000000aa', '{"full_name":"Owner Ficticio"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8221-0000000000aa';
insert into public.locations (id, name) values ('pruebap2x', 'Local Ficticio P2') on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values ('pruebap2x', 'Local Ficticio P2', true);
insert into public.club_descuentos_tipo (location_id, nombre, pct) values ('pruebap2x', 'Ficticio 10', 10), ('pruebap2x', 'Ficticio 15', 15);
insert into public.club_marcadores_descuento (location_id, codigo_producto, nombre, pct_esperado) values ('pruebap2x', 'MKP2', 'Marcador', null);

create temp table _tp2 on commit drop as
select gen_random_uuid() as id, d, i, (('2026-11-30'::date - d) + time '19:00' + make_interval(mins => i)) as f,
       case when i % 25 < 3 then 'pareja' when i % 25 < 6 then 'mixta' when i % 25 = 6 then 'marcador' else 'normal' end as clase
  from generate_series(0, 429) d, generate_series(1, 45) i;
create temp table _lp2 on commit drop as
select t.id as tid, 'P' || ((t.i * 7 + j * 13) % 120) as cod, j,
       (1000 + ((t.i * 7 + j * 13) % 120) * 50)::numeric as lista,
       case t.clase when 'pareja' then 0.9 when 'mixta' then case when j % 3 = 0 then 0.85 else 1 end
                    when 'marcador' then 0.8 else 1 end as factor
  from _tp2 t, generate_series(1, 8) j;
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, fecha_cierra, estado, canal, registrado_por,
                                    con_servicio, pax, pax_alerta, total_crc, descuento_crc)
select t.id, 'pruebap2x', 'P2' || lpad(row_number() over (order by t.f)::text, 7, '0'), t.f at time zone 'America/Costa_Rica',
       t.f at time zone 'America/Costa_Rica', 'C', 'salon', 'salonero', true, 2, 'ok',
       s.neto, s.dsc
  from _tp2 t join (select tid, sum(lista * factor) as neto, sum(lista * (1 - factor)) as dsc from _lp2 group by tid) s on s.tid = t.id;
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia, es_cortesia)
select l.tid, l.cod, 'Plato ficticio', 1, null, l.lista * l.factor, 2, false from _lp2 l;
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia, es_cortesia)
select t.id, 'MKP2', 'Marcador', 1, null, 0, 2, false from _tp2 t where t.clase = 'marcador';
analyze public.pos_ndf_tickets; analyze public.pos_ndf_ticket_lines;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8221-0000000000aa","role":"authenticated"}', true);

create temp table _m (etapa text, que text, dias int, filas int, ms numeric) on commit drop;
-- 4 llamadas al núcleo por etapa (3 listas + 1 reporte): con más de 5 en la misma sesión el plan puede pasar a genérico y
-- tardar minutos (hallazgo preexistente, PASE-221 §5; pasa igual con la 184)
create function pg_temp.medir(p_etapa text) returns void language plpgsql as $f$
declare v_d int; v_t timestamptz; v_n int;
begin
  foreach v_d in array array[30, 120, 400] loop
    v_t := clock_timestamp();
    select count(*) into v_n from public.club_excepciones('2026-11-30'::date - v_d, '2026-11-30', 'pruebap2x', 'DESCUENTO_SIN_RESPALDO');
    insert into _m values (p_etapa, 'excepciones DSR', v_d, v_n, round(extract(epoch from clock_timestamp() - v_t) * 1000));
  end loop;
  v_t := clock_timestamp();
  select count(*) into v_n from public.club_reporte_descuentos('2026-11-30'::date - 400, '2026-11-30', 'pruebap2x');
  insert into _m values (p_etapa, 'reporte', 400, v_n, round(extract(epoch from clock_timestamp() - v_t) * 1000));
end $f$;
select pg_temp.medir('antes');
-- @@221@@
select pg_temp.medir('despues');
select etapa || ' · ' || que || ' · ' || dias || ' días · ' || filas || ' filas · ' || ms || ' ms' from _m order by que, dias, etapa;
select 'facturas ' || count(*) || ' · líneas ' || (select count(*) from _lp2) from _tp2;
rollback;
