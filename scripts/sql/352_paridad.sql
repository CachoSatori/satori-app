-- 352_paridad · STAGING, una transacción que termina en ROLLBACK (`352_pruebas.py --paridad`). Con las ventas que ya están:
-- noviembre y diciembre de 2024 y 2025, antes y después de la 352, tienen que dar lo mismo; y cuánto tarda cada función.
begin;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub',
  (select id from public.profiles where is_active and role::text = 'owner' order by id limit 1))::text, true);
create temp table _par352 (etapa text, fn text, per text, h text, ms numeric) on commit drop;
create function pg_temp.medir(p_etapa text) returns void language plpgsql as $m$
declare f record; p record; j jsonb; t0 timestamptz; v_ms numeric; i int;
begin
  for p in select * from (values ('nov-24', '2024-11-01', '2024-11-30'), ('dic-24', '2024-12-01', '2024-12-31'), ('nov-25', '2025-11-01', '2025-11-30'),
                                 ('dic-25', '2025-12-01', '2025-12-31'), ('año 25', '2025-01-01', '2025-12-31')) x(per, d, h) loop
    for f in select * from (values ('pos_ventas_productos'), ('pos_ventas_mix'), ('pos_ventas_resumen'), ('pos_mi_rendimiento_equipo'), ('excepciones')) x(fn) loop
      continue when p.per = 'año 25' and f.fn in ('pos_ventas_resumen', 'pos_mi_rendimiento_equipo', 'excepciones');
      v_ms := null;
      for i in 1 .. 2 loop
        t0 := clock_timestamp();
        execute case when f.fn = 'excepciones'
          then format('select coalesce(jsonb_agg(to_jsonb(x) order by x.ref), ''[]'') from public.club_excepciones__nucleo(%L, %L, ''santa-teresa'', ''CORTESIA_NO_CONFIGURADA'') x', p.d, p.h)
          else format('select to_jsonb(public.%I(''santa-teresa'', %L, %L))', f.fn, p.d, p.h) end into j;
        v_ms := least(v_ms, extract(epoch from clock_timestamp() - t0) * 1000);
      end loop;
      -- El dato de más de un código reutilizado (la posición 9) es lo único nuevo: se saca para comparar.
      if f.fn = 'pos_ventas_productos' then
        j := jsonb_set(j, '{productos}', (select jsonb_agg(case when jsonb_array_length(q) = 10 then q - 9 else q end order by o) from jsonb_array_elements(j -> 'productos') with ordinality z(q, o)));
      end if;
      insert into _par352 values (p_etapa, f.fn, p.per, md5(j::text), round(v_ms));
    end loop;
  end loop;
end $m$;
select pg_temp.medir('antes');
-- @@352@@
select pg_temp.medir('despues');
-- El bloque del tasting con volumen: el plato más vendido hace de tasting. Ocho pedidos en la misma sesión a propósito: desde el
-- sexto Postgres puede pasar al plan genérico, y ahí apareció uno de 20 s.
create temp table _t352 (n serial, per text, ms numeric, mesas text) on commit drop;
insert into public.pos_producto_vigencias (local, codigo, desde, nombre, tipo)
select 'santa-teresa', codigo_producto, '2024-01-01', 'x', 'tasting' from public.pos_ndf_ticket_lines where familia in (2, 3) group by 2 order by count(*) desc limit 1;
do $t$ declare t0 timestamptz; j jsonb; d date; begin
  for i in 1 .. 4 loop
    foreach d in array array['2025-12-01', '2025-01-01']::date[] loop
      t0 := clock_timestamp();
      j := public.pos_ventas_tasting('santa-teresa', d, '2025-12-31');
      insert into _t352 (per, ms, mesas) values ('desde ' || d, round(extract(epoch from clock_timestamp() - t0) * 1000), j ->> 'mesas');
    end loop;
  end loop;
end $t$;
select jsonb_build_object(
  'distintas', (select count(*) from _par352 a join _par352 d using (fn, per) where a.etapa = 'antes' and d.etapa = 'despues' and a.h <> d.h),
  'comparadas', (select count(*) from _par352 where etapa = 'antes'),
  'ms', (select jsonb_object_agg(a.fn || ' ' || a.per, a.ms || ' → ' || d.ms || case when a.h <> d.h then ' DISTINTA' else '' end)
           from _par352 a join _par352 d using (fn, per) where a.etapa = 'antes' and d.etapa = 'despues'),
  'tasting_ms', (select jsonb_agg(jsonb_build_array(per, ms, mesas) order by n) from _t352),
  'nombres_de_antes', (select jsonb_object_agg(codigo, length(nombre)) from public.pos_producto_vigencias where hasta is not null)) as paridad;
rollback;
