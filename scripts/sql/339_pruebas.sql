-- 339_pruebas · La lista de la tablet dice qué no toca. UNA transacción descartada sobre una base local con la 338; se arma con scripts/sql/339_pruebas.py, que
-- pone antes las ayudas de 338_pruebas.sql. Nunca prod. Todo ficticio. Termina en un error que descarta todo: «339-OK …» o «339-FALLAN …».
create function pg_temp.dia(p_d date) returns void language sql as $f$ select set_config('t338.f', '', true), set_config('t339.hoy', p_d::text, true) $f$;   -- un día del calendario
create function pg_temp.vuelve() returns void language sql as $f$ select set_config('t339.hoy', '', true), pg_temp.en(pg_temp.lunes()) $f$;
create function pg_temp.lista(p text, p_area text default 'cocina') returns jsonb language sql as $f$ select pg_temp.como(null, format('public.inv_aparato_catalogo(%L, %L)', pg_temp.cred(p), p_area)) $f$;
-- lo de esa fecha de conteo, por nombre: «Prod M→2027-02-01 Prod N✗»
create function pg_temp.dice(p_lista jsonb, p_n int default 0) returns text language sql as $f$
  select coalesce(string_agg(p.nombre || case when (y->>'nunca')::boolean then '✗' else '' end || coalesce('→' || (y->>'proxima'), ''), ' ' order by p.nombre), 'nada')
    from jsonb_array_elements(p_lista->'no_tocan'->p_n->'productos') y join public.inv_productos p on p.id = (y->>'id')::uuid $f$;
-- la cuenta que hace la tablet SOLO con su lista: toca, o no toca y tiene número, o lo pidieron recontar; de «no se cuenta», nada
create function pg_temp.tablet(p_lista jsonb) returns table (lugar uuid, nombre text, total int, contados int, libre boolean) language sql as $f$
  with n as (select y->>'id' as id, (y->>'nunca')::boolean as nunca from jsonb_array_elements(p_lista->'no_tocan') z, jsonb_array_elements(z->'productos') y where z->>'fecha' = p_lista->>'fecha_conteo'),
  q as (select l->>'id' as lugar, l->>'nombre' as nombre, l->'envio' = 'null' as sin_envio, pr->>'id' as id, n.id is not null as no_toca, coalesce(n.nunca, false) as nunca,
               exists (select 1 from jsonb_array_elements(l->'envio'->'lineas') x where x->>'producto_id' = pr->>'id') as numero, coalesce(l->'envio'->'pedido'->'tapados' ? (pr->>'id'), false) as pedido
          from jsonb_array_elements(p_lista->'lugares') l, jsonb_array_elements(l->'productos') pr left join n on n.id = pr->>'id')
  select q.lugar::uuid, q.nombre, count(*) filter (where not no_toca or not nunca and (numero or pedido))::int, count(*) filter (where numero and not nunca)::int,
         bool_and(sin_envio) and count(*) filter (where not no_toca or not nunca and (numero or pedido)) = 0
    from q group by 1, 2 $f$;
-- la tablet y el cierre dicen lo mismo: total y contados de cada lugar, y qué lugares no se piden. Lo que «no está acá» la tablet lo cuenta como respondido y el cierre lo saca
create function pg_temp.igual(p text, p_que text, p_area text default 'cocina') returns void language plpgsql as $f$ declare c jsonb := pg_temp.lista(p, p_area); r jsonb := pg_temp.res(p, p_area); v text; begin
  perform pg_temp.a(not c ? 'error' and not r ? 'error' and c->>'fecha_conteo' = r->>'fecha', p_que || ': ' || left(c::text, 80));
  select string_agg(format('%s: tablet %s/%s, base %s', coalesce(t.nombre, b.j->>'nombre'), t.contados, t.total, b.j), ' | ') into v
    from (select * from pg_temp.tablet(c) where not libre) t full join (select (x->>'id')::uuid as id, x as j from jsonb_array_elements(r->'lugares') x) b on b.id = t.lugar
   where t.lugar is null or b.id is null or t.contados <> (b.j->>'contados')::int
      or t.total <> (b.j->>'total')::int + case when b.j->>'estado' in ('listo', 'a_medias') then (select count(*) from jsonb_array_elements(b.j->'salen') s where not s ? 'no_tocaba') else 0 end;
  perform pg_temp.a(v is null, p_que || ': ' || left(v, 400));
  perform pg_temp.a(coalesce((select jsonb_agg(t.nombre order by t.nombre) from pg_temp.tablet(c) t where libre), '[]') = coalesce(r->'lugares_no_tocan', '[]'), p_que || ': lugares que no se piden');
end $f$;

-- ── Sin reglas: letra por letra lo mismo ──
create function pg_temp.sec() returns jsonb language plpgsql as $f$ declare o jsonb := '[]'; d date; begin
  begin
    perform pg_temp.base('q', false); perform pg_temp.antes('q', 7, 'A', '{"P": 100, "Q": 5, "M": 5, "N": 5}');
    o := o || pg_temp.lista('q') || pg_temp.lista('q', 'barra');
    perform pg_temp.env('q', '1', 'A', '{"P": 1, "Q": 2}'); o := o || pg_temp.lista('q');
    perform pg_temp.env('q', '2', 'A', '{"M": 3}', array['N'], null, 'NO', 'completo'); o := o || pg_temp.lista('q');
    perform pg_temp.pedir('MA', 'q', 'A', array['P', 'N']); o := o || pg_temp.lista('q') || pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_catalogo(''q'', ''cocina'')');
    perform pg_temp.env('q', '3', 'B', '{"S": 4}', null, null, 'NO', 'completo'); perform pg_temp.aprobar('q', 'B'); o := o || pg_temp.lista('q');
    foreach d in array array['2027-01-04', '2027-01-31', '2027-02-01', '2027-03-02', '2027-04-01']::date[] loop perform pg_temp.dia(d); o := o || pg_temp.lista('q'); end loop;
    o := o || pg_temp.como(null, format('public.inv_aparato_catalogo(%L, %L)', pg_temp.cred('q-2'), 'cocina'));
    raise exception 'fin' using errcode = 'P0338';
  exception when sqlstate 'P0338' then null; end;
  perform pg_temp.vuelve(); return regexp_replace(o::text, '("pedido": \{[^{}]*"id": ")[0-9a-f-]{36}', '\1pedido', 'g')::jsonb; end $f$;   -- el id del pedido es al azar
create temp table _antes on commit drop as select pg_temp.sec() as j;

-- volumen: 480 productos, 17 lugares; todos contados hoy (la lista más pesada)
insert into public.locations (id, name) values ('p339v', 'Local Ficticio 339 V');
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('vEC'), 'Ficticio 339 cuenta', 'cocina', true, 'p339v');
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por) select 'p339v', a, pg_temp.hoy() - 90, true, pg_temp.k('OW') from unnest(array['cocina', 'barra']) a;
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
select pg_temp.k('vl' || i), 'p339v', case when i <= 4 then 'barra' else 'cocina' end, 'Lugar V ' || i, i, pg_temp.k('OW'), pg_temp.hora(400, '12:00') from generate_series(1, 17) i;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
select pg_temp.k('vp' || i), 'p339v', 'Producto V ' || i, 'botella', case when i <= 217 then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner' from generate_series(1, 480) i;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en)
select 'p339v', pg_temp.k('vl' || case when i <= 217 then 1 + i % 4 else 5 + i % 13 end), pg_temp.k('vp' || i), i, pg_temp.k('OW'), pg_temp.hora(400, '12:00') from generate_series(1, 480) i;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en)
select pg_temp.k('ve' || l || '|' || i), 'p339v', case when l <= 4 then 'barra' else 'cocina' end, pg_temp.k('vl' || l), pg_temp.lunes() - 7 * i, pg_temp.k('vEC'), pg_temp.k('OW'), 'completo', 'vigente', now(), now() from generate_series(1, 17) l, generate_series(0, 26) i;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select e.id, pl.producto_id, 1 + pl.orden % 40 from public.inv_conteo_envios e join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id where e.location_id = 'p339v';
analyze public.inv_conteo_envios; analyze public.inv_conteo_lineas; analyze public.inv_producto_lugar; analyze public.inv_productos; analyze public.inv_lugares;
create temp table _ms (cuando text, ms numeric) on commit drop;
create function pg_temp.medir(p text) returns void language plpgsql as $f$ declare a text; i int; t timestamptz; x jsonb; begin
  for i in 1 .. 5 loop foreach a in array array['barra', 'cocina'] loop
    t := clock_timestamp(); x := public._inv_conteo_catalogo('p339v', a); insert into _ms values (p, extract(epoch from clock_timestamp() - t) * 1000); end loop; end loop; end $f$;
select pg_temp.medir('1 antes');
-- @@339@@
select pg_temp.medir('2 sin reglas');
select pg_temp.r('I01 sin reglas, 13 listas (vacía, a medias, con «no está», con reconteo, aprobada, cinco fechas) letra por letra iguales', a.j = d.j and jsonb_array_length(a.j) = 13 and a.j::text ~ '"tapados"' and a.j::text !~ 'no_tocan',
  (select string_agg(x.o::text, ',') from (select y.o from jsonb_array_elements(a.j) with ordinality y(v, o) join jsonb_array_elements(d.j) with ordinality z(v, o) using (o) where y.v is distinct from z.v) x)) from _antes a, (select pg_temp.sec() as j) d;

-- ── Escenarios ──
create function pg_temp.s01() returns void language plpgsql as $f$ declare d record; begin   -- el calendario: qué no toca hoy, qué no toca la próxima, y cuándo vuelve
  perform pg_temp.base('z');
  for d in select * from (values
    (date '2027-01-04', '2027-01-04', 'Prod M→2027-02-01 Prod ME→2027-02-01 Prod N✗ Prod NE✗', '2027-01-11', 'Prod M→2027-02-01 Prod ME→2027-02-01 Prod N✗ Prod NE✗'),   -- lunes
    ('2027-01-31', '2027-01-25', 'Prod M→2027-02-01 Prod ME→2027-02-01 Prod N✗ Prod NE✗', '2027-02-01', 'Prod N✗ Prod NE✗'),                                        -- domingo; mañana es lunes y día 1
    ('2027-02-01', '2027-02-01', 'Prod N✗ Prod NE✗', '2027-02-08', 'Prod M→2027-03-01 Prod ME→2027-03-01 Prod N✗ Prod NE✗'),                                        -- lunes y día 1
    ('2027-03-31', '2027-03-29', 'Prod M→2027-04-01 Prod ME→2027-04-01 Prod N✗ Prod NE✗', '2027-04-01', 'Prod N✗ Prod NE✗'),
    ('2027-04-01', '2027-04-01', 'Prod N✗ Prod NE✗', '2027-04-05', 'Prod M→2027-05-01 Prod ME→2027-05-01 Prod N✗ Prod NE✗'),                                        -- jueves, día 1
    ('2027-05-02', '2027-05-01', 'Prod N✗ Prod NE✗', '2027-05-03', 'Prod M→2027-06-01 Prod ME→2027-06-01 Prod N✗ Prod NE✗')) v(hoy, f1, d1, f2, d2) loop               -- el día 1 fue sábado
    perform pg_temp.dia(d.hoy);
    perform pg_temp.a(pg_temp.lista('z')->'no_tocan'->0->>'fecha' = d.f1 and pg_temp.lista('z')->'no_tocan'->1->>'fecha' = d.f2 and jsonb_array_length(pg_temp.lista('z')->'no_tocan') = 2, d.hoy || ': las dos fechas ' || (pg_temp.lista('z')->'no_tocan')::text);
    perform pg_temp.a(pg_temp.lista('z')->>'fecha_conteo' = d.f1, d.hoy || ': la primera es la del conteo');
    perform pg_temp.a(pg_temp.dice(pg_temp.lista('z')) = d.d1, d.hoy || ': ' || pg_temp.dice(pg_temp.lista('z'))); perform pg_temp.a(pg_temp.dice(pg_temp.lista('z'), 1) = d.d2, d.hoy || ', la que sigue: ' || pg_temp.dice(pg_temp.lista('z'), 1));
  end loop; end $f$;
create function pg_temp.s02() returns void language plpgsql as $f$ begin   -- decisiones que cambian: la próxima vez es la de la regla que rija ese día
  perform pg_temp.base('z'); perform pg_temp.dia('2027-01-04');
  perform pg_temp.frec('z', 'M', 'semanal', '2027-01-18'), pg_temp.frec('z', 'N', 'mensual', '2027-02-08'), pg_temp.frec('z', 'P', 'nunca', '2027-01-11');
  perform pg_temp.a(pg_temp.dice(pg_temp.lista('z')) = 'Prod M→2027-01-18 Prod ME→2027-02-01 Prod N✗→2027-03-01 Prod NE✗', pg_temp.dice(pg_temp.lista('z')));
  perform pg_temp.a(pg_temp.dice(pg_temp.lista('z'), 1) = 'Prod M→2027-01-18 Prod ME→2027-02-01 Prod N✗→2027-03-01 Prod NE✗ Prod P✗', pg_temp.dice(pg_temp.lista('z'), 1));
  perform pg_temp.frec('z', 'ME', 'semanal', '2027-01-04'); perform pg_temp.a(pg_temp.dice(pg_temp.lista('z')) !~ 'ME', 'corregido a semanal, toca');
end $f$;
create function pg_temp.s03() returns void language plpgsql as $f$ begin   -- cuándo viaja la clave
  perform pg_temp.base('z', false); perform pg_temp.dia('2027-01-04');
  perform pg_temp.frec('z', 'M', 'semanal', '2027-01-04'), pg_temp.frec('z', 'P', 'nunca', '2026-01-05'), pg_temp.frec('z', 'P', 'semanal', '2026-06-01'); perform pg_temp.a(not pg_temp.lista('z') ? 'no_tocan', 'solo semanales, o una regla que ya terminó: no viaja');
  perform pg_temp.frec('z', 'X', 'nunca'); perform pg_temp.a(not pg_temp.lista('z') ? 'no_tocan' and pg_temp.dice(pg_temp.lista('z', 'barra')) = 'Prod X✗', 'la de Barra no llega a Cocina');
  perform pg_temp.frec('z', 'Q', 'mensual', '2027-01-18'); perform pg_temp.a(pg_temp.lista('z')->'no_tocan' = '[{"fecha": "2027-01-04", "productos": []}, {"fecha": "2027-01-11", "productos": []}]', 'una regla que todavía no rige: viaja vacía');
end $f$;
create function pg_temp.s04() returns void language plpgsql as $f$ begin   -- solo lo que está en un lugar del área, de este local
  perform pg_temp.base('z'); perform pg_temp.base('y', false); perform pg_temp.dia('2027-01-04');
  perform pg_temp.a(not pg_temp.lista('y') ? 'no_tocan', 'la regla de un local no toca al otro');
  update public.inv_producto_lugar set activo = false, baja_en = now(), baja_por = pg_temp.k('OW') where producto_id = pg_temp.k('zM'); perform pg_temp.a(pg_temp.dice(pg_temp.lista('z')) = 'Prod ME→2027-02-01 Prod N✗ Prod NE✗', 'sacado del lugar');
  update public.inv_productos set activo = false where id = pg_temp.k('zN'); perform pg_temp.a(pg_temp.dice(pg_temp.lista('z')) = 'Prod ME→2027-02-01 Prod NE✗', 'inactivo');
  update public.inv_lugares set baja_en = now(), baja_por = pg_temp.k('OW') where id = pg_temp.k('zE'); perform pg_temp.a(not pg_temp.lista('z') ? 'no_tocan', 'el lugar de baja');
end $f$;
create function pg_temp.s05() returns void language plpgsql as $f$ begin   -- un lunes, la tablet cuenta lo mismo que el cierre, paso a paso
  perform pg_temp.base('z'); perform pg_temp.igual('z', 'vacío'); perform pg_temp.a(pg_temp.res('z')->>'total' = '3', 'tocan 3');
  perform pg_temp.env('z', '1', 'A', '{"P": 1}'); perform pg_temp.igual('z', 'a medias');
  perform pg_temp.env('z', '2', 'A', '{"Q": 2, "M": 7, "N": 0}', null, null, 'NO', 'completo'); perform pg_temp.igual('z', 'con un mensual de más y un «no se cuenta»'); perform pg_temp.a(pg_temp.lg('z', 'A')->>'total' = '3', 'el mensual suma, el otro no');
  perform pg_temp.env('z', '3', 'E', '{"NE": 4}'); perform pg_temp.igual('z', 'E, contado aunque no tocaba'); perform pg_temp.env('z', '4', 'E', '{"ME": 4}'); perform pg_temp.igual('z', 'E, con su mensual');
  perform pg_temp.env('z', '5', 'A', '{}', array['M', 'Q']); perform pg_temp.igual('z', '«no está» de uno que toca y de uno que no');
  perform pg_temp.env('z', '6', 'B', '{"S": 4}', null, null, 'NO', 'completo'); perform pg_temp.igual('z', 'todo'); perform pg_temp.igual('z', 'barra', 'barra');
end $f$;
create function pg_temp.s06() returns void language plpgsql as $f$ begin   -- el día 1
  perform pg_temp.base('z'); perform pg_temp.en(pg_temp.dia1()); perform pg_temp.igual('z', 'vacío'); perform pg_temp.a(pg_temp.res('z')->>'total' = '5', 'tocan 5');
  perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2, "N": 9}', null, null, 'NO', 'completo'), pg_temp.env('z', '2', 'E', '{"ME": 1}', null, null, 'NO', 'completo'); perform pg_temp.igual('z', 'falta M');
  perform pg_temp.a(pg_temp.lg('z', 'A')->'faltan' = '["Prod M"]', 'y lo dice'); end $f$;
create function pg_temp.s07() returns void language plpgsql as $f$ declare q text; begin   -- con reconteo pedido
  foreach q in array array['P', 'M', 'N'] loop
    perform pg_temp.base('z' || q); perform pg_temp.env('z' || q, '1', 'A', jsonb_build_object('P', 1, 'Q', 2, 'M', 3, 'N', 4)); perform pg_temp.igual('z' || q, q || ' antes del pedido');
    perform pg_temp.pedir('MA', 'z' || q, 'A', array[q]); perform pg_temp.a(pg_temp.lg('z' || q, 'A')->>'estado' = 'reconteo', q || ' pedido'); perform pg_temp.igual('z' || q, q || ' pedido');
    perform pg_temp.env('z' || q, 'r', 'A', jsonb_build_object(q, 8), null, pg_temp.ped('z' || q, 'A')); perform pg_temp.igual('z' || q, q || ' recontado');
  end loop; end $f$;
create function pg_temp.s08() returns void language plpgsql as $f$ declare h date := (now() at time zone 'America/Costa_Rica')::date; c jsonb; begin   -- la decisión del mismo día: vale según qué se contó antes de tomarla
  alter table public.inv_conteo_frecuencia drop constraint inv_conteo_frecuencia_desde_check; perform pg_temp.en(h);
  perform pg_temp.base('z', false); perform pg_temp.prod('z', 'V', 'botella', 'AB'); perform pg_temp.frec('z', 'V', 'nunca', h, now() - interval '10 seconds'); c := pg_temp.lista('z');
  perform pg_temp.a(pg_temp.dice(c) = 'Prod V✗' and pg_temp.res('z')->>'no_se_cuentan' = '2', 'rige hoy: ' || pg_temp.dice(c)); perform pg_temp.igual('z', 'rige');
  perform pg_temp.env('z', '1', 'B', '{"S": 4}', null, null, 'NO', 'completo'); perform pg_temp.igual('z', 'B, sin V');
  perform pg_temp.env('z', '2', 'A', '{"P": 1, "V": 3}', null, null, 'NO', 'parcial', '20 seconds'); c := pg_temp.lista('z');
  perform pg_temp.a(pg_temp.dice(c) = 'nada' and pg_temp.dice(c, 1) = 'Prod V✗' and pg_temp.lg('z', 'B')->'faltan' = '["Prod V"]', 'llegó uno contado antes: V toca hoy y deja de tocar la próxima');
  perform pg_temp.igual('z', 'después de correrse');
  perform pg_temp.base('y', false); perform pg_temp.frec('y', 'M', 'mensual', h, now() - interval '10 seconds'); perform pg_temp.env('y', '1', 'A', '{"P": 1, "M": 3}'); perform pg_temp.igual('y', 'contado después de decidir');
  perform pg_temp.pedir('MA', 'y', 'A', array['M']); perform pg_temp.igual('y', 'y pedido');
end $f$;
-- a ciegas: con número, con «no está» o sin nada antes, la tablet recibe lo mismo; también si la regla cambió ese día
create function pg_temp.ciego(q text, p_como text, p_apr boolean, p_hoy boolean) returns text language plpgsql as $f$ declare h date := (now() at time zone 'America/Costa_Rica')::date; n int; o text; begin
  begin   -- los tres casos usan los mismos ids: se arman y se descartan
    if p_hoy then perform pg_temp.en(h); end if; perform pg_temp.base('z', not p_hoy); if p_hoy then perform pg_temp.frec('z', q, 'nunca', h, now() - interval '10 seconds'); end if;
    perform pg_temp.env('z', '1', 'A', '{"P": 1, "Q": 2}'::jsonb || case p_como when 'num' then jsonb_build_object(q, 7) else '{}' end, case p_como when 'no' then array[q] end, null, 'NO', case when p_apr then 'completo' else 'parcial' end, case when p_hoy then interval '20 seconds' else '0' end);
    if p_apr then perform pg_temp.aprobar('z', 'A'); end if; perform pg_temp.a(not pg_temp.pedir('MA', 'z', 'A', array[q]) ? 'error', 'se pide'); if not p_apr then perform pg_temp.igual('z', 'y el cierre coincide'); end if;   -- de un lugar aprobado la lista no trae los números (302)
    select count(*) into n from public.inv_conteo_lineas l join public.inv_conteo_envios e on e.id = l.envio_id where e.location_id = 'z' and e.estado = 'vigente' and l.producto_id = pg_temp.k('z' || q); perform pg_temp.a((n > 0) = (p_como = 'num'), 'el número está solo cuando está');
    o := regexp_replace(pg_temp.lista('z')::text, '("pedido": \{[^{}]*"id": ")[0-9a-f-]{36}', '\1pedido', 'g') || ' ' || pg_temp.dice(pg_temp.lista('z')) || '/' || pg_temp.dice(pg_temp.lista('z'), 1);
    raise exception 'fin' using errcode = 'P0339';
  exception when sqlstate 'P0339' then null; end;
  return o; end $f$;
create function pg_temp.s09() returns void language plpgsql as $f$ declare q text; h boolean; ap boolean; a text; b text; c text; begin
  alter table public.inv_conteo_frecuencia drop constraint inv_conteo_frecuencia_desde_check;
  foreach q in array array['M', 'N'] loop foreach h in array array[false, true] loop foreach ap in array array[false, true] loop if h then continue when ap; end if;   -- con la decisión corrida, sin él el lugar queda a medias y no se aprueba completo
    a := pg_temp.ciego(q, 'num', ap, h); b := case when ap then a else pg_temp.ciego(q, 'no', ap, h) end;   -- al aprobar, lo que «no está acá» sale del lugar (302): ya no se puede pedir
    c := pg_temp.ciego(q, 'nada', ap, h);
    perform pg_temp.a(a = c and b = c and a ~ '"tapados"' and a ~ 'no_tocan', format('%s hoy=%s aprobado=%s: %s | %s | %s', q, h, ap, right(a, 300), right(b, 300), right(c, 300)));
  end loop; end loop; end loop; end $f$;
create function pg_temp.s10() returns void language plpgsql as $f$ declare i int; q text; d date; c jsonb; v text; n int := 0; begin   -- al azar contra la regla mirada producto por producto
  perform setseed(0.339); perform pg_temp.base('z', false);
  foreach q in array array['P', 'Q', 'M', 'N', 'S', 'ME', 'NE'] loop for i in 1 .. 5 loop
    perform pg_temp.frec('z', q, (array['semanal', 'mensual', 'nunca'])[1 + floor(random() * 3)::int], date '2027-01-04' + 7 * floor(random() * 14)::int, '2026-12-28 10:00-06', i); end loop; end loop;
  for i in 0 .. 60 loop d := date '2027-01-03' + 2 * i; perform pg_temp.dia(d); c := pg_temp.lista('z');
    select string_agg(format('%s %s', p.nombre, z.y), ' | ') into v from generate_series(0, 1) k cross join lateral (select (c->'no_tocan'->k->>'fecha')::date as f) f
      join public.inv_productos p on p.location_id = 'z' and p.area = 'cocina' left join lateral (select y from jsonb_array_elements(c->'no_tocan'->k->'productos') y where y->>'id' = p.id::text) z on true
     where (z.y is null) is distinct from public._inv_toca('z', p.id, f.f)
        or z.y is not null and ((z.y->>'nunca')::boolean is distinct from (public._inv_frecuencia('z', p.id, f.f) = 'nunca')
           or (z.y->>'proxima')::date is distinct from (select min(x::date) from generate_series(f.f + 1, public._inv_conteo_fecha(d) + 70, interval '1 day') x where public._inv_conteo_fecha(x::date) = x::date and public._inv_toca('z', p.id, x::date)));
    if c ? 'no_tocan' then n := n + 1; perform pg_temp.a(v is null, d || ': ' || left(v, 300)); end if;
    perform pg_temp.a((select count(*) from pg_temp.tablet(c)) = 3 and (select sum(total) from pg_temp.tablet(c)) = (pg_temp.res('z')->>'total')::int, d || ': total');
  end loop; perform pg_temp.a(n > 40, 'casi siempre había reglas: ' || n); end $f$;
create function pg_temp.correr(p_s text) returns text language plpgsql as $f$ declare v text; begin
  begin execute 'select pg_temp.' || p_s || '()'; raise exception 'bien' using errcode = 'P0338';
  exception when sqlstate 'P0338' then v := 'bien'; when others then v := sqlstate || ' ' || sqlerrm; end;
  perform pg_temp.vuelve(); return v; end $f$;
do $c$ declare s text; v text; begin for s in select p.proname from pg_proc p where p.pronamespace = pg_my_temp_schema() and p.proname ~ '^s\d\d$' order by 1 loop
  v := pg_temp.correr(s); perform pg_temp.r(s, v = 'bien', v); end loop; end $c$;

-- ── Permisos y alcance ──
select pg_temp.r('F01 cambió una función y hay una nueva', (select string_agg(cosa, ' ' order by cosa) from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella) = '_inv_conteo_catalogo(text,text) _inv_conteo_no_tocan(text,text,date)',
  (select string_agg(cosa, ' ' order by cosa) from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella));
select pg_temp.r('F02 las dos: definer, search_path fijo, STABLE, sin anon ni sesión', count(*) = 2 and bool_and(p.prosecdef and p.provolatile = 's' and coalesce(p.proconfig::text, '') like '%search_path=public, pg_temp%'
  and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'))) from pg_proc p where p.proname in ('_inv_conteo_catalogo', '_inv_conteo_no_tocan');
create function pg_temp.guarda() returns text language plpgsql as $f$ begin
-- @@339G@@
  return 'paso'; exception when others then return sqlerrm; end $f$;
select pg_temp.r('F03 la guarda no deja aplicarla dos veces', pg_temp.guarda() like '339: no son las esperadas%', pg_temp.guarda());

-- ── M. Mutaciones ──
create function pg_temp.mutar(p_n text, p_fn text, p_de text, p_a text, p_s text) returns void language plpgsql as $f$ declare d text; v text; c int; begin
  begin
    d := pg_get_functiondef(p_fn::regprocedure); c := (length(d) - length(replace(d, p_de, ''))) / length(p_de);
    if c <> 1 then raise exception 'ANCLA % veces', c; end if;
    execute replace(d, p_de, p_a);
    if p_s = 'I01' then v := case when (select a.j = pg_temp.sec() from _antes a) then 'bien' else 'P0001 NO: ya no es letra por letra' end; else v := pg_temp.correr(p_s); end if;
    raise exception '%', case when v = 'bien' then 'NO MUERDE' when v like 'P0001 NO: %' then 'cae: ' || v else 'OTRO ERROR ' || v end;
  exception when others then v := sqlerrm; end;
  perform pg_temp.vuelve(); perform pg_temp.r('MUT ' || p_n, v like 'cae: %', left(v, 260)); end $f$;
create function pg_temp.mn(n text, d text, a text, s text) returns void language sql as $f$ select pg_temp.mutar(n, 'public._inv_conteo_no_tocan(text,text,date)', d, a, s) $f$;
select pg_temp.mutar('C1 la lista no dice nada', 'public._inv_conteo_catalogo(text,text)', '|| public._inv_conteo_no_tocan(p_local, p_area, v_fecha)', '', 's01');
select pg_temp.mutar('C2 la del día de hoy y no la del conteo', 'public._inv_conteo_catalogo(text,text)', '_inv_conteo_no_tocan(p_local, p_area, v_fecha)', '_inv_conteo_no_tocan(p_local, p_area, v_hoy)', 's01');
select pg_temp.mutar('C3 vuelve a viajar el número de lo pedido', 'public._inv_conteo_catalogo(text,text)', 'and l.producto_id <> all (rp.tapados)', '', 's09');
select pg_temp.mn('N1 sin reglas viaja igual', 'exists (select 1 from pr)', 'true', 'I01');
select pg_temp.mn('N2 solo semanales viaja igual', $$where tr.frecuencia <> 'semanal'$$, '', 's03');
select pg_temp.mn('N3 una regla que ya terminó viaja', 'where t.hasta > p_fecha and exists', 'where exists', 's03');
select pg_temp.mn('N4 de otra área', 'and l.area = p_area', '', 's03');
select pg_temp.mn('N5 sacado del lugar', 'and pl.activo', '', 's04');
select pg_temp.mn('N6 inactivo', 'and p.activo', '', 's04');
select pg_temp.mn('N7 lugar de baja', 'and l.baja_en is null', '', 's04');
select pg_temp.mn('N8 dice los que tocan', 'x.f = c.f and not x.toca', 'x.f = c.f and x.toca', 's05');
select pg_temp.mn('N9 los dice a todos', 'x.f = c.f and not x.toca', 'x.f = c.f', 's06');
select pg_temp.mn('N10 «no se cuenta» no se distingue', $$'nunca', x.frecuencia = 'nunca'$$, $$'nunca', false$$, 's05');
select pg_temp.mn('N11 un mensual sale como «no se cuenta»', $$'nunca', x.frecuencia = 'nunca'$$, $$'nunca', true$$, 's05');
select pg_temp.mn('N13 la próxima, aunque no toque', 'filter (where dia.toca) over', 'over', 's01');
select pg_temp.mn('N14 la próxima es cualquier día', 'where public._inv_conteo_fecha(p_fecha + i) = p_fecha + i', '', 's01');
select pg_temp.mn('N15 falta la fecha que sigue', 'limit 2', 'limit 1', 's01');
select pg_temp.mn('N16 vale la decisión hasta el día en que cambia', 'cal.f < tr.hasta', 'cal.f <= tr.hasta', 's10');
select pg_temp.mn('N17 la decisión empieza un día tarde', 'cal.f >= tr.desde', 'cal.f > tr.desde', 's08');
select pg_temp.mn('N18 no alcanza a ver el mes que viene', 'generate_series(0, 70)', 'generate_series(0, 14)', 's01');
select pg_temp.mn('N19 la fecha que sigue repite la de hoy', 'where x.f = c.f and not x.toca', 'where x.f = p_fecha and not x.toca', 's01');
select pg_temp.mn('N20 dice lo que ya tiene número', 'and not x.toca)', $$and not x.toca and not exists (select 1 from public.inv_conteo_lineas q join public.inv_conteo_envios e on e.id = q.envio_id where e.estado = 'vigente' and e.fecha_conteo = p_fecha and q.producto_id = x.producto_id))$$, 's09');

-- ── Volumen ──
insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por, en)
select 'p339v', pg_temp.k('vp' || i), case when i % 5 = 2 then 'nunca' else 'mensual' end, date '2026-01-05', 'prueba ficticia', pg_temp.k('lote'), pg_temp.k('OW'), timestamptz '2026-01-02 10:00-06' from generate_series(1, 480) i where i % 5 = 2 or i % 3 = 1 or i % 13 = 4;
analyze public.inv_conteo_frecuencia; select pg_temp.medir('3 con 256 reglas');
insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por, en)
select 'p339v', pg_temp.k('vp' || i), (array['semanal', 'mensual', 'nunca'])[1 + (i + m) % 3], date '2026-06-01' + 7 * m, 'prueba ficticia', pg_temp.k('lote'), pg_temp.k('OW'), timestamptz '2026-01-02 11:00-06' + m * interval '1 minute' from generate_series(1, 480) i, generate_series(0, 43) m;
analyze public.inv_conteo_frecuencia; select pg_temp.medir('4 con ' || (select count(*) from public.inv_conteo_frecuencia where location_id = 'p339v') || ' decisiones');
-- la carga más pesada para la 337: los 480 productos cambiados el mismo día del conteo (mira los conteos de ese día, producto por producto)
alter table public.inv_conteo_frecuencia disable trigger inv_conteo_frecuencia_solo_suma;
update public.inv_conteo_frecuencia set en = (desde + time '06:00') at time zone 'America/Costa_Rica' where location_id = 'p339v' and desde = (select max(f.desde) from public.inv_conteo_frecuencia f where f.location_id = 'p339v' and f.desde <= pg_temp.lunes());
analyze public.inv_conteo_frecuencia; select pg_temp.medir('5 y 480 tomadas el mismo día');
do $m$ declare t timestamptz := clock_timestamp(); x jsonb; begin x := public._inv_cierre_resumen('p339v', 'cocina', pg_temp.lunes()); insert into _ms values ('6 (ahí mismo, el resumen del cierre de la 338)', extract(epoch from clock_timestamp() - t) * 1000); end $m$;
select pg_temp.r('T01 la lista, en menos de 1 s con cualquier carga', (select max(ms) from _ms where cuando < '5') < 1000);
select pg_temp.r('T02 los tramos se arman una sola vez', (length(prosrc) - length(replace(prosrc, '_inv_frecuencia_tramos(', ''))) / length('_inv_frecuencia_tramos(') = 1 and prosrc ~ 'with tr as materialized') from pg_proc where proname = '_inv_conteo_no_tocan';

-- ── R · vuelta atrás ──
-- @@339R@@
select pg_temp.r('V01 después del rollback, funciones y permisos son los de antes', not exists (select 1 from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella));
select pg_temp.r('V02 y las listas también', (select a.j = pg_temp.sec() from _antes a));

do $fin$
declare v_mal text; v_n int; v_m int; v_t text;
begin
  select count(*) filter (where caso not like 'MUT %'), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where ok is not true) into v_n, v_m, v_mal from _r338;
  select string_agg(format('%s: mediana %s, hasta %s ms', substr(cuando, 3), m, x), ' · ' order by cuando) into v_t from (select cuando, round(percentile_cont(0.5) within group (order by ms)::numeric) as m, round(max(ms)) as x from _ms group by cuando) z;
  if v_mal is null then raise exception E'339-OK % casos · caen las % mutaciones\n%', v_n, v_m, v_t;
  else raise exception E'339-FALLAN de %:\n%\n%', v_n + v_m, v_mal, v_t; end if;
end $fin$;
rollback;
