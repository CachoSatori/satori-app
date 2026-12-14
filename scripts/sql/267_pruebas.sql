-- 267_pruebas · Conteo: un parcial nuevo no borra lo ya contado (fusiona con el vigente).
-- STAGING (con la 244…256 y 265 aplicadas) en UNA transacción descartada: aplica la 267, corre los casos, cada MUTACIÓN
-- (función rota a propósito con pg_get_functiondef + replace) y la vuelta atrás en subtransacciones que se deshacen,
-- mide P2 y termina en ROLLBACK. Nunca prod.
-- Se arma con scripts/sql/267_pruebas.py (pega la 267 y su rollback en los marcadores) y se corre con el conector.
-- Resultado: el error final «267-OK …» o «267-FALLAN …» (la transacción se descarta igual).
--
-- MARCADORES: «-- @@267@@» → cuerpo de la 267 sin begin/commit; «-- @@267R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Local p267a. OW owner (el primero activo). Empleado E1. Lugares: LH «Heladera» con 53 productos
-- (el caso EXACTO del 14-dic), L2 y L3 con 3 productos. Hoy fijado en el lunes 2026-12-14.
begin;
create temp table _orig267 on commit drop as
select pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('_inv_conteo_guardar', '_inv_conteo_catalogo');
-- @@267@@   (aquí va el cuerpo de la 267 sin begin/commit)
create temp table _k267 (k text primary key, id uuid, txt text) on commit drop;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k267 where k = p_k $f$;
create function pg_temp.md5f(p_nombre text) returns text language sql as $f$
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = p_nombre $f$;
insert into _k267 (k, txt) values ('md5g', pg_temp.md5f('_inv_conteo_guardar')), ('md5c', pg_temp.md5f('_inv_conteo_catalogo')),
  ('cash0', (select count(*)::text from public.cash_movements));
insert into _k267 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('E1', '00000000-0000-4000-8267-0000000000e1');

create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp
as $f$ select coalesce(nullif(current_setting('t267.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date) $f$;
select set_config('t267.hoy', '2026-12-14', true);

insert into public.locations (id, name) values ('p267a', 'Local Ficticio 267') on conflict (id) do nothing;
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('E1'), 'Ana Ficticia', 'barman', true, 'p267a');
create function pg_temp.como_ow(p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
end $f$;
select pg_temp.como_ow('public.inv_conteo_area_configurar(''p267a'', ''barra'', ''2026-12-01'')');
insert into _k267 (k, id) select x.k, trim(both '"' from pg_temp.como_ow(format('public.inv_lugar_guardar(''p267a'', ''barra'', null, %L, %s)', x.n, x.o))::text)::uuid
  from (values ('LH', 'Heladera ficticia', 1), ('L2', 'Estante ficticio', 2), ('L3', 'Repisa ficticia', 3), ('L4', 'Freezer ficticio', 4)) x(k, n, o);
update public.inv_lugares set creado_en = '2026-11-01 08:00-06' where location_id = 'p267a';
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'p267a', 'Ficticio 267 ' || lpad(g::text, 2, '0'), 'botella', 'barra', 'alimentos',
       (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
  from generate_series(1, 62) g;
insert into _k267 (k, id) select 'P' || right(nombre, 2), id from public.inv_productos where location_id = 'p267a';
select pg_temp.como_ow(format('public.inv_lugar_productos(%L, %L::uuid[])', pg_temp.k('LH'),
  (select array_agg(pg_temp.k('P' || lpad(g::text, 2, '0'))) from generate_series(1, 53) g)));
select pg_temp.como_ow(format('public.inv_lugar_productos(%L, array[%L, %L, %L]::uuid[])', pg_temp.k('L2'), pg_temp.k('P54'), pg_temp.k('P55'), pg_temp.k('P56')));
select pg_temp.como_ow(format('public.inv_lugar_productos(%L, array[%L, %L, %L]::uuid[])', pg_temp.k('L3'), pg_temp.k('P57'), pg_temp.k('P58'), pg_temp.k('P59')));
select pg_temp.como_ow(format('public.inv_lugar_productos(%L, array[%L, %L, %L]::uuid[])', pg_temp.k('L4'), pg_temp.k('P60'), pg_temp.k('P61'), pg_temp.k('P62')));

-- envío directo a _inv_conteo_guardar (con sesión del owner: perfil OW). p_lin = [[«Pnn», cantidad, cerradas, fraccion], …]
create function pg_temp.env(p_lugar text, p_tipo text, p_lin jsonb, p_hora text, p_id uuid default null) returns jsonb language plpgsql as $f$
begin
  return public._inv_conteo_guardar('p267a', array['barra', 'cocina'], null, pg_temp.k('OW'), jsonb_build_object(
    'id', coalesce(p_id, gen_random_uuid()), 'lugar_id', pg_temp.k(p_lugar), 'empleado_id', pg_temp.k('E1'), 'tipo', p_tipo,
    'enviado_en', '2026-12-14 ' || p_hora || '-06',
    'lineas', (select jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(x->>0), 'cantidad', (x->>1)::numeric,
                                                   'cerradas', (x->>2)::numeric, 'fraccion', (x->>3)::numeric))
                 from jsonb_array_elements(p_lin) x)));
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- ronda 3 · reloj del aparato: `p_corrido` = cuánto está corrido el reloj del aparato (+ adelantado, − atrasado) y
-- `p_hace` = hace cuánto (en el reloj del servidor) se tecleó. Lo que viaja es lo que manda la pantalla: enviado_en (al
-- guardar) y reloj_aparato (al mandar), los dos con el reloj corrido. now() es fijo en la transacción: «el servidor recibe ahora».
create function pg_temp.env_reloj(p_lugar text, p_tipo text, p_lin jsonb, p_corrido interval, p_hace interval) returns jsonb language plpgsql as $f$
begin
  return public._inv_conteo_guardar('p267a', array['barra', 'cocina'], null, pg_temp.k('OW'), jsonb_build_object(
    'id', gen_random_uuid(), 'lugar_id', pg_temp.k(p_lugar), 'empleado_id', pg_temp.k('E1'), 'tipo', p_tipo,
    'enviado_en', now() + p_corrido - p_hace, 'reloj_aparato', now() + p_corrido,
    'lineas', (select jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(x->>0), 'cantidad', (x->>1)::numeric)) from jsonb_array_elements(p_lin) x)));
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.vig(p_lugar text) returns public.inv_conteo_envios language sql as $f$
  select * from public.inv_conteo_envios where lugar_id = pg_temp.k(p_lugar) and estado = 'vigente' and tipo <> 'prueba' $f$;
create function pg_temp.nlin(p uuid) returns int language sql as $f$ select count(*)::int from public.inv_conteo_lineas where envio_id = p $f$;
create function pg_temp.cant(p uuid, p_prod text) returns numeric language sql as $f$
  select cantidad from public.inv_conteo_lineas where envio_id = p and producto_id = pg_temp.k(p_prod) $f$;

-- Casos: devuelven las filas que fallan (texto). La corrida normal y cada mutación los corren en un bloque que se deshace.
create function pg_temp.casos() returns text[] language plpgsql as $casos$
declare
  f text[] := '{}';
  r jsonb; r1 jsonb; v public.inv_conteo_envios; c jsonb; t0 timestamptz; ms numeric; idr uuid;
begin
  -- 01 · 13:37 «Seguir después» con 53 productos (Heladera): queda vigente con 53
  r1 := pg_temp.env('LH', 'parcial', (select jsonb_agg(jsonb_build_array('P' || lpad(g::text, 2, '0'), g, null, null)) from generate_series(1, 53) g), '13:37:57');
  v := pg_temp.vig('LH');
  if r1 ? 'error' or v.id is distinct from (r1->>'id')::uuid or pg_temp.nlin(v.id) <> 53 or v.tipo <> 'parcial' then f := f || ('01 ' || r1::text); end if;
  -- 02 · 13:42 se corrige UN producto (P07 = 0,5 botella) con otro parcial de 1 línea: vigente con 53 y P07 corregido
  t0 := clock_timestamp();
  r := pg_temp.env('LH', 'parcial', '[["P07", 0.5, 0, 0.5]]', '13:42:02');
  ms := extract(epoch from clock_timestamp() - t0) * 1000;
  v := pg_temp.vig('LH');
  if r ? 'error' or v.id is distinct from (r->>'id')::uuid or pg_temp.nlin(v.id) <> 53 or pg_temp.cant(v.id, 'P07') <> 0.5
     or pg_temp.cant(v.id, 'P08') <> 8 or (r->>'fusionadas')::int <> 52 or v.tipo <> 'parcial' then
    f := f || ('02 ' || coalesce(r::text, '') || ' n=' || coalesce(pg_temp.nlin(v.id)::text, 'null'));
  end if;
  -- 02b · la línea corregida conserva cerradas y fracción
  if (select cerradas = 0 and fraccion = 0.5 from public.inv_conteo_lineas where envio_id = v.id and producto_id = pg_temp.k('P07')) is not true then f := f || '02b'::text; end if;
  -- 03 · el primero queda reemplazado y con sus 53 líneas intactas (nada se borra)
  if (select estado from public.inv_conteo_envios where id = (r1->>'id')::uuid) <> 'reemplazado' or pg_temp.nlin((r1->>'id')::uuid) <> 53
     or pg_temp.cant((r1->>'id')::uuid, 'P07') <> 7 then f := f || '03'::text; end if;
  -- 04 · el catálogo trae lo ya contado hoy del lugar (para que la pantalla lo muestre al reabrir)
  c := (select x from jsonb_array_elements(public._inv_conteo_catalogo('p267a', 'barra')->'lugares') x where x->>'id' = pg_temp.k('LH')::text);
  if jsonb_array_length(coalesce(c->'envio'->'lineas', '[]')) <> 53
     or (select (l->>'cantidad')::numeric from jsonb_array_elements(c->'envio'->'lineas') l where l->>'producto_id' = pg_temp.k('P07')::text) <> 0.5
     or (select (l->>'fraccion')::numeric from jsonb_array_elements(c->'envio'->'lineas') l where l->>'producto_id' = pg_temp.k('P07')::text) <> 0.5 then
    f := f || ('04 ' || coalesce(jsonb_array_length(c->'envio'->'lineas')::text, 'sin lineas'));
  end if;
  -- 05 · repetido (mismo id) no duplica ni fusiona dos veces
  r := pg_temp.env('LH', 'parcial', '[["P07", 0.5, 0, 0.5]]', '13:42:02', (r->>'id')::uuid);
  if (r->>'repetido')::boolean is not true or pg_temp.nlin((pg_temp.vig('LH')).id) <> 53 then f := f || ('05 ' || r::text); end if;
  -- 06 · completo en L2 y después un parcial de 1 (corrección): sigue completo con las 3
  r := pg_temp.env('L2', 'completo', '[["P54", 1, null, null], ["P55", 2, null, null], ["P56", 3, null, null]]', '14:00:00');
  r := pg_temp.env('L2', 'parcial', '[["P55", 9, null, null]]', '14:05:00');
  v := pg_temp.vig('L2');
  if r ? 'error' or v.tipo <> 'completo' or pg_temp.nlin(v.id) <> 3 or pg_temp.cant(v.id, 'P55') <> 9 or pg_temp.cant(v.id, 'P54') <> 1 then f := f || ('06 ' || r::text); end if;
  -- 07 · «Enviar» con lo que faltaba sobre un parcial: la base lo completa con lo ya contado → completo con 3
  r := pg_temp.env('L3', 'parcial', '[["P57", 1, null, null], ["P58", 2, null, null]]', '14:10:00');
  r := pg_temp.env('L3', 'completo', '[["P59", 3, null, null]]', '14:15:00');
  v := pg_temp.vig('L3');
  if r ? 'error' or v.tipo <> 'completo' or pg_temp.nlin(v.id) <> 3 or (r->>'faltan')::int <> 0 then f := f || ('07 ' || r::text); end if;
  -- 08 · un parcial (pedido parcial) que con lo conservado cubre todo, sobre un PARCIAL, sigue parcial («Seguir después»)
  r := pg_temp.env('LH', 'parcial', '[["P01", 1, null, null]]', '14:20:00');
  if r ? 'error' or (pg_temp.vig('LH')).tipo <> 'parcial' then f := f || ('08 ' || r::text); end if;
  -- 14 · A3: un envío VIEJO que llega tarde no pisa una corrección más nueva (14-dic, 14:30: la tablet reenvió lo de las
  --      13:42). 14:21 se corrige P10 = 99; llega uno «de las 13:50» con P10 = 3 y P11 = 4: P10 sigue 99 (más nueva),
  --      P11 pasa a 4 (su línea era de las 13:37), el resto intacto.
  r := pg_temp.env('LH', 'parcial', '[["P10", 99, null, null]]', '14:21:00');
  r := pg_temp.env('LH', 'parcial', '[["P10", 3, null, null], ["P11", 4, null, null]]', '13:50:00');
  v := pg_temp.vig('LH');
  if r ? 'error' or pg_temp.cant(v.id, 'P10') <> 99 or pg_temp.cant(v.id, 'P11') <> 4 or pg_temp.nlin(v.id) <> 53
     or (r->>'viejas')::int <> 1 or pg_temp.cant(v.id, 'P07') <> 0.5 then
    f := f || ('14 ' || coalesce(r::text, '') || ' P10=' || coalesce(pg_temp.cant(v.id, 'P10')::text, 'null') || ' P11=' || coalesce(pg_temp.cant(v.id, 'P11')::text, 'null'));
  end if;
  -- 14b · la hora de cada línea viaja con la copia: P10 conserva 14:21 aunque el envío vigente diga 13:50
  if (select contado_en from public.inv_conteo_lineas where envio_id = v.id and producto_id = pg_temp.k('P10')) is distinct from '2026-12-14 14:21-06'::timestamptz
     or (select contado_en from public.inv_conteo_lineas where envio_id = v.id and producto_id = pg_temp.k('P11')) is distinct from '2026-12-14 13:50-06'::timestamptz
  then f := f || '14b'::text; end if;
  -- 15 · 53 → 1 → 53: después de la corrección de 1, un parcial con los 53 (más nuevo) pisa todo y no fusiona nada
  r := pg_temp.env('LH', 'parcial', (select jsonb_agg(jsonb_build_array('P' || lpad(g::text, 2, '0'), 100 + g, null, null)) from generate_series(1, 53) g), '14:22:00');
  v := pg_temp.vig('LH');
  if r ? 'error' or pg_temp.nlin(v.id) <> 53 or (r->>'fusionadas')::int <> 0 or (r->>'viejas')::int <> 0
     or pg_temp.cant(v.id, 'P10') <> 110 or pg_temp.cant(v.id, 'P07') <> 107 then f := f || ('15 ' || r::text); end if;
  -- 09 · un producto que ya no está activo en el lugar no se copia
  update public.inv_producto_lugar set activo = false where lugar_id = pg_temp.k('L3') and producto_id = pg_temp.k('P57');
  r := pg_temp.env('L3', 'parcial', '[["P59", 4, null, null]]', '14:25:00');
  v := pg_temp.vig('L3');
  if r ? 'error' or pg_temp.nlin(v.id) <> 2 or pg_temp.cant(v.id, 'P57') is not null or v.tipo <> 'completo' then f := f || ('09 ' || r::text); end if;
  -- 10 · 254: lo APROBADO no se pisa sin «Pedir reconteo» (ni con un parcial)
  v := pg_temp.vig('L2');
  begin   -- solo un completo se aprueba (con una mutación puede no serlo: eso ya es una falla)
    update public.inv_conteo_envios set aprobado_en = now(), aprobado_por = pg_temp.k('OW') where id = v.id;
  exception when check_violation then f := f || '10pre no se pudo aprobar'::text;
  end;
  r := pg_temp.env('L2', 'parcial', '[["P54", 5, null, null]]', '15:00:00');
  if left(r->>'error', 5) <> 'P0001' or (pg_temp.vig('L2')).id <> v.id then f := f || ('10 ' || r::text); end if;
  -- 11 · el catálogo NO trae las líneas de un aprobado
  c := (select x from jsonb_array_elements(public._inv_conteo_catalogo('p267a', 'barra')->'lugares') x where x->>'id' = pg_temp.k('L2')::text);
  if jsonb_array_length(coalesce(c->'envio'->'lineas', '[]')) <> 0 or (c->'envio'->>'aprobado')::boolean is not true then f := f || ('11 ' || coalesce(c::text, '')); end if;
  -- 12 · 256: con reconteo pedido, un parcial sigue rechazado (no se fusiona sobre el aprobado); el completo entra
  update public.inv_conteo_envios set reconteo_en = now(), reconteo_por = pg_temp.k('OW'), reconteo_motivo = 'ficticio' where id = v.id;
  r := pg_temp.env('L2', 'parcial', '[["P54", 5, null, null]]', '15:05:00');
  if position('se manda completo' in coalesce(r->>'error', '')) = 0 then f := f || ('12a ' || r::text); end if;   -- el rechazo de la 256, no otro
  r := pg_temp.env('L2', 'completo', '[["P54", 5, null, null], ["P55", 6, null, null], ["P56", 7, null, null]]', '15:10:00');
  if r ? 'error' or (pg_temp.vig('L2')).tipo <> 'completo' or pg_temp.nlin((pg_temp.vig('L2')).id) <> 3 then f := f || ('12b ' || r::text); end if;
  -- 16 · RELOJ ADELANTADO (+5 min, el caso de staging): la tablet manda P60..P62 = 5 hace 4 min; otro aparato (reloj bien)
  --      corrige P60 = 3 hace 2 min. Gana la corrección (con la hora del aparato, la tablet «parecía» más nueva).
  r := pg_temp.env_reloj('L4', 'completo', '[["P60", 5], ["P61", 5], ["P62", 5]]', interval '5 minutes', interval '4 minutes');
  r := pg_temp.env_reloj('L4', 'parcial', '[["P60", 3]]', interval '0', interval '2 minutes');
  v := pg_temp.vig('L4');
  if r ? 'error' or pg_temp.cant(v.id, 'P60') is distinct from 3 or jsonb_array_length(r->'descartadas') <> 0 or v.tipo <> 'completo' then
    f := f || ('16 ' || coalesce(r::text, '') || ' P60=' || coalesce(pg_temp.cant(v.id, 'P60')::text, 'null'));
  end if;
  -- 17 · RELOJ ATRASADO (−5 min): otro aparato corrige P61 = 7 hace 1 min: gana (con la hora del aparato quedaba vieja)
  r := pg_temp.env_reloj('L4', 'parcial', '[["P61", 7]]', interval '-5 minutes', interval '1 minute');
  v := pg_temp.vig('L4');
  if r ? 'error' or pg_temp.cant(v.id, 'P61') is distinct from 7 or jsonb_array_length(r->'descartadas') <> 0 then
    f := f || ('17 ' || coalesce(r::text, '') || ' P61=' || coalesce(pg_temp.cant(v.id, 'P61')::text, 'null'));
  end if;
  -- 18 · reconteo de un APROBADO desde un aparato ATRASADO (−5 min): entra entero, no vuelve con los números aprobados
  begin
    update public.inv_conteo_envios set aprobado_en = now(), aprobado_por = pg_temp.k('OW'),
           reconteo_en = now(), reconteo_por = pg_temp.k('OW'), reconteo_motivo = 'ficticio' where id = v.id;
  exception when check_violation then f := f || '18pre no se pudo aprobar'::text;
  end;
  r := pg_temp.env_reloj('L4', 'completo', '[["P60", 1], ["P61", 1], ["P62", 1]]', interval '-5 minutes', interval '0');
  v := pg_temp.vig('L4');
  if r ? 'error' or (r->>'reconteo')::boolean is not true or jsonb_array_length(r->'descartadas') <> 0
     or pg_temp.cant(v.id, 'P60') is distinct from 1 or pg_temp.cant(v.id, 'P61') is distinct from 1 or pg_temp.cant(v.id, 'P62') is distinct from 1 then
    f := f || ('18 ' || coalesce(r::text, ''));
  end if;
  -- 19 · envío VIEJO de la cola que llega tarde, aparato ADELANTADO (+5): tecleado hace 10 min, P62 = 9 → no pisa el
  --      reconteo de recién y lo AVISA: descartadas = [P62 con su nombre]
  r := pg_temp.env_reloj('L4', 'parcial', '[["P62", 9]]', interval '5 minutes', interval '10 minutes');
  v := pg_temp.vig('L4');
  if r ? 'error' or pg_temp.cant(v.id, 'P62') is distinct from 1 or jsonb_array_length(r->'descartadas') <> 1
     or r->'descartadas'->0->>'producto_id' <> pg_temp.k('P62')::text or r->'descartadas'->0->>'nombre' <> 'Ficticio 267 62' then
    f := f || ('19 ' || coalesce(r::text, '') || ' P62=' || coalesce(pg_temp.cant(v.id, 'P62')::text, 'null'));
  end if;
  -- 19b · lo mismo con el aparato ATRASADO (−5): P61 = 9 tecleado hace 10 min → no pisa y lo avisa
  r := pg_temp.env_reloj('L4', 'parcial', '[["P61", 9], ["P60", 2]]', interval '-5 minutes', interval '10 minutes');
  v := pg_temp.vig('L4');
  if r ? 'error' or pg_temp.cant(v.id, 'P61') is distinct from 1 or pg_temp.cant(v.id, 'P60') is distinct from 1
     or jsonb_array_length(r->'descartadas') <> 2 or (r->>'viejas')::int <> 2 then
    f := f || ('19b ' || coalesce(r::text, ''));
  end if;
  -- 20 · aparato ADELANTADO (+5) en línea: su dato queda con la hora del SERVIDOR (no «en el futuro»), así una corrección
  --      de otro aparato un instante después (hace 0) no queda tapada
  r := pg_temp.env_reloj('L4', 'parcial', '[["P60", 4]]', interval '5 minutes', interval '0');
  v := pg_temp.vig('L4');
  if r ? 'error' or pg_temp.cant(v.id, 'P60') is distinct from 4
     or (select contado_en from public.inv_conteo_lineas where envio_id = v.id and producto_id = pg_temp.k('P60')) > now() then
    f := f || ('20 ' || coalesce(r::text, ''));
  end if;
  r := pg_temp.env_reloj('L4', 'parcial', '[["P60", 6]]', interval '0', interval '0');
  if r ? 'error' or pg_temp.cant((pg_temp.vig('L4')).id, 'P60') is distinct from 6 then f := f || ('20b ' || coalesce(r::text, '')); end if;
  -- 13 · Caja intacta (I5)
  if (select count(*)::text from public.cash_movements) <> (select txt from _k267 where k = 'cash0') then f := f || '13'::text; end if;
  return f || ('ms=' || round(ms, 1));   -- la medida del caso 02 (no es una falla)
end $casos$;

create temp table _res267 (corrida text, fallan text[]) on commit drop;
create function pg_temp.correr(p_nombre text, p_fn text, p_de text, p_a text) returns void language plpgsql as $f$
declare v text[] := array['no corrió']; d text;
begin
  begin
    if p_fn is not null then
      d := pg_get_functiondef(('public.' || p_fn)::regproc);
      if position(p_de in d) = 0 then v := array['ancla no encontrada']; raise exception using errcode = 'XX267'; end if;
      execute replace(d, p_de, p_a);
    end if;
    v := pg_temp.casos();
    raise exception using errcode = 'XX267', message = 'deshacer';
  exception when sqlstate 'XX267' then null;
  end;
  insert into _res267 values (p_nombre, array(select x from unnest(v) x where x not like 'ms=%'));
  if p_nombre = 'normal' then insert into _k267 (k, txt) values ('p2ms', (select substr(x, 4) from unnest(v) x where x like 'ms=%')); end if;
end $f$;

-- Corrida normal y mutaciones (cada una debe hacer caer casos)
select pg_temp.correr('normal', null, null, null);
select pg_temp.correr('M1 sin copiar las líneas del vigente', '_inv_conteo_guardar',
  'if v_prev is not null and v_tipo <> ''prueba'' then', 'if false then');
select pg_temp.correr('M2 catálogo sin líneas', '_inv_conteo_catalogo',
  'case when e.aprobado_en is null then', 'case when false then');
select pg_temp.correr('M3 sin pasar a completo', '_inv_conteo_guardar',
  'then v_tipo := ''completo''; end if;', 'then null; end if;');
select pg_temp.correr('M4 catálogo con líneas del aprobado', '_inv_conteo_catalogo',
  'case when e.aprobado_en is null then', 'case when true then');
select pg_temp.correr('M5 sin la llave de la 256', '_inv_conteo_guardar',
  'and v_vig.reconteo_en is not null and v_tipo = ''parcial'' then', 'and false then');
select pg_temp.correr('M6 un envío viejo pisa (sin mirar la hora de la línea)', '_inv_conteo_guardar',
  'and coalesce(l.contado_en, v_prev_rec) > v_hora) then', 'and false) then');
select pg_temp.correr('M7 la copia no conserva la hora de la línea', '_inv_conteo_guardar',
  'coalesce(l.contado_en, v_prev_rec)
', 'v_hora
');
select pg_temp.correr('M8 la hora es la del reloj del aparato (ronda 2)', '_inv_conteo_guardar',
  'else now() - greatest(v_reloj - v_enviado, interval ''0'') end;', 'else v_enviado end;');
select pg_temp.correr('M9 descarta en silencio (no devuelve cuáles)', '_inv_conteo_guardar',
  '''descartadas'', v_descartadas,', '''descartadas'', ''[]''::jsonb,');

-- P2: el caso del 14-dic (53 líneas) se midió en el caso 02 de la corrida normal; además, 400 líneas.
create function pg_temp.p2() returns text language plpgsql as $f$
declare t0 timestamptz; r jsonb; ms numeric; n int; lid uuid;
begin
  begin
    insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
    select 'p267a', 'Ficticio 267 P2 ' || g, 'ud', 'barra', 'alimentos',
           (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
      from generate_series(1, 400) g;
    lid := (trim(both '"' from pg_temp.como_ow('public.inv_lugar_guardar(''p267a'', ''barra'', null, ''P2 ficticio'', 9)')::text))::uuid;
    insert into _k267 (k, id) values ('LP', lid);
    perform pg_temp.como_ow(format('public.inv_lugar_productos(%L, %L::uuid[])', lid,
      (select array_agg(id) from public.inv_productos where nombre like 'Ficticio 267 P2 %')));
    r := public._inv_conteo_guardar('p267a', array['barra'], null, pg_temp.k('OW'), jsonb_build_object('id', gen_random_uuid(),
      'lugar_id', lid, 'empleado_id', pg_temp.k('E1'), 'tipo', 'parcial', 'enviado_en', '2026-12-14 10:00-06',
      'lineas', (select jsonb_agg(jsonb_build_object('producto_id', id, 'cantidad', 1)) from public.inv_productos where nombre like 'Ficticio 267 P2 %')));
    t0 := clock_timestamp();
    r := public._inv_conteo_guardar('p267a', array['barra'], null, pg_temp.k('OW'), jsonb_build_object('id', gen_random_uuid(),
      'lugar_id', lid, 'empleado_id', pg_temp.k('E1'), 'tipo', 'parcial', 'enviado_en', '2026-12-14 10:05-06',
      'lineas', jsonb_build_array(jsonb_build_object('producto_id', (select min(id::text) from public.inv_productos where nombre like 'Ficticio 267 P2 %'), 'cantidad', 2))));
    ms := extract(epoch from clock_timestamp() - t0) * 1000;
    n := (r->>'fusionadas')::int;
    t0 := clock_timestamp();
    perform public._inv_conteo_catalogo('p267a', 'barra');
    raise exception using errcode = 'XX267', message = format('400 líneas: guardar %s ms (fusionadas %s) · catálogo %s ms', round(ms, 1), n,
      round(extract(epoch from clock_timestamp() - t0) * 1000, 1));
  exception when sqlstate 'XX267' then return sqlerrm;
  end;
end $f$;

-- Vuelta atrás: la guarda del rollback (md5 de la 267) pasa, y volver a los cuerpos de antes deja el md5 de la 256 / 254.
-- (Que scripts/sql/267_rollback.sql traiga el texto EXACTO de la 256 y la 254 lo prueba supabase/migraciones267.test.ts;
-- acá se restauran desde la definición LEÍDA DE LA BASE antes de aplicar la 267, para que el texto sea más corto.)
create function pg_temp.vuelta() returns text language plpgsql as $f$
declare g text; c text; d text;
begin
  begin
-- @@267R@@   (aquí va la guarda del rollback)
    for d in select def from _orig267 loop execute d; end loop;
    alter table public.inv_conteo_lineas drop column if exists contado_en;
    g := pg_temp.md5f('_inv_conteo_guardar'); c := pg_temp.md5f('_inv_conteo_catalogo');
    if exists (select 1 from information_schema.columns where table_name = 'inv_conteo_lineas' and column_name = 'contado_en') then g := 'columna'; end if;
    raise exception using errcode = 'XX267';
  exception when sqlstate 'XX267' then null;
  end;
  return case when g = '3b059344dc6e9f7627d51000dabcb64c' and c = '80c0e4ce152aa020e72f036498df91ee' then 'ok' else 'md5 ' || coalesce(g, '?') || ' / ' || coalesce(c, '?') end;
end $f$;

do $fin$
declare
  normal text[] := (select fallan from _res267 where corrida = 'normal');
  muts text := (select string_agg(corrida || ' → caen ' || cardinality(fallan), '; ' order by corrida) from _res267 where corrida <> 'normal');
  mut_vivas text := (select string_agg(corrida, ', ') from _res267 where corrida <> 'normal' and (cardinality(fallan) = 0 or fallan = array['ancla no encontrada']));
  vta text := pg_temp.vuelta();
  p2 text := pg_temp.p2();
  hdr text := format('md5 267: guardar %s · catálogo %s · P2 53 líneas: %s ms · %s', (select txt from _k267 where k = 'md5g'),
                     (select txt from _k267 where k = 'md5c'), (select txt from _k267 where k = 'p2ms'), p2);
begin
  if cardinality(normal) = 0 and mut_vivas is null and vta = 'ok' then
    raise exception '267-OK · 23 casos (16 de antes + 7 de reloj) · mutaciones: % · vuelta atrás ok · %', muts, hdr;
  end if;
  raise exception '267-FALLAN · normal: % · mutaciones vivas: % · vuelta atrás: % · %', array_to_string(normal, ' | '), mut_vivas, vta, hdr;
end $fin$;
rollback;
