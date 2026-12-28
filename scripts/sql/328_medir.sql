-- P2 de la 328 · volumen sintético muy por encima del real (5.000 miembros, 200.000 eventos, 5.000 iPhone), transacción
-- descartada, sobre una base que ya tiene la 328. Metas: encolar la cola entera < 3 s; lo demás < 100 ms.
begin;
do $p2$
declare t timestamptz; o text := ''; n int; m uuid; v bigint;
begin
  insert into public.club_config (location_id, nombre) values ('p328p2', 'Ficticio P2') on conflict do nothing;
  insert into public.club_miembros (location_id, tipo, nombre) select 'p328p2', 'referente', 'Ficticia ' || g from generate_series(1, 5000) g;
  insert into public.club_pase_eventos (miembro_id, motivo, creado_en)
    select x.id, 'movimiento', now() - interval '1 day' from (select id from public.club_miembros where location_id = 'p328p2') x, generate_series(1, 40);
  update public.club_pase_eventos set creado_en = now() - interval '1 day' where creado_en > now() - interval '1 minute';
  insert into public.club_apple_aparatos (aparato, push_token) select 'aparato-' || id, md5(id::text) || md5(id::text) from public.club_miembros where location_id = 'p328p2';
  insert into public.club_apple_registros (aparato, pass_type_id, serie, miembro_id, cambio) select 'aparato-' || id, 'pass.test.p2.club', public.club_apple_serie(id), id, 0 from public.club_miembros where location_id = 'p328p2';
  analyze public.club_pase_eventos; analyze public.club_apple_registros; analyze public.club_apple_aparatos;
  select id into m from public.club_miembros where location_id = 'p328p2' limit 1;
  t := clock_timestamp(); n := public.club_apple_encolar(); o := o || format('encolar todo %s ms (%s marcados) · ', round(extract(epoch from clock_timestamp() - t) * 1000), n);
  insert into public.club_pase_eventos (miembro_id, motivo, creado_en) values (m, 'movimiento', now() - interval '1 hour');
  t := clock_timestamp(); n := public.club_apple_encolar(); o := o || format('encolar uno %s ms (%s) · ', round(extract(epoch from clock_timestamp() - t) * 1000, 1), n);
  t := clock_timestamp(); select count(*), max(cambio) into n, v from public.club_apple_pendientes('pass.test.p2.club', 1000); o := o || format('pendientes %s ms (%s) · ', round(extract(epoch from clock_timestamp() - t) * 1000, 1), n);
  t := clock_timestamp(); perform public.club_apple_avisado('pass.test.p2.club', 'aparato-' || m, v, true); o := o || format('avisado %s ms · ', round(extract(epoch from clock_timestamp() - t) * 1000, 1));
  t := clock_timestamp(); perform public.club_apple_cambiados('aparato-' || m, 'pass.test.p2.club', null); o := o || format('cambiados %s ms · ', round(extract(epoch from clock_timestamp() - t) * 1000, 1));
  t := clock_timestamp(); perform public.club_apple_ultimo_cambio(m); o := o || format('último cambio %s ms · ', round(extract(epoch from clock_timestamp() - t) * 1000, 1));
  t := clock_timestamp(); perform public.club_apple_registrar('aparato-otro', repeat('b', 64), 'pass.test.p2.club', public.club_apple_serie(m)); o := o || format('registrar %s ms', round(extract(epoch from clock_timestamp() - t) * 1000, 1));
  raise exception 'P2 %', o;
end $p2$;
rollback;
