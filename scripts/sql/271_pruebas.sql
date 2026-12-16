-- 271_pruebas · Conteo: el reintento devuelve las «descartadas» y un reloj absurdo es «envío ilegible».
-- STAGING (con la 267 aplicada) en UNA transacción descartada: aplica la 271, corre los casos, cada MUTACIÓN (función
-- rota a propósito con pg_get_functiondef + replace) y la vuelta atrás en subtransacciones que se deshacen, y termina con
-- un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/271_pruebas.py (pega la 271 y la guarda de su rollback en los marcadores) y se corre con el
-- conector. Resultado: el error final «271-OK …» o «271-FALLAN …».
--
-- MARCADORES: «-- @@271@@» → cuerpo de la 271 sin begin/commit; «-- @@271R@@» → guarda del rollback.
--
-- Todo ficticio. Local p271a. OW owner (el primero activo). Empleado E1. Lugar L1 con 3 productos (P1..P3).
-- Hoy fijado en el lunes 2026-12-14.
begin;
create temp table _orig271 on commit drop as
select pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = '_inv_conteo_guardar';
-- @@271@@   (aquí va el cuerpo de la 271 sin begin/commit)
create temp table _k271 (k text primary key, id uuid, txt text) on commit drop;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k271 where k = p_k $f$;
create function pg_temp.md5f(p_nombre text) returns text language sql as $f$
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = p_nombre $f$;
insert into _k271 (k, txt) values ('md5g', pg_temp.md5f('_inv_conteo_guardar')), ('cash0', (select count(*)::text from public.cash_movements));
insert into _k271 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('E1', '00000000-0000-4000-8271-0000000000e1');

create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp
as $f$ select coalesce(nullif(current_setting('t271.hoy', true), '')::date, (now() at time zone 'America/Costa_Rica')::date) $f$;
select set_config('t271.hoy', '2026-12-14', true);

insert into public.locations (id, name) values ('p271a', 'Local Ficticio 271') on conflict (id) do nothing;
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('E1'), 'Ana Ficticia', 'barman', true, 'p271a');
create function pg_temp.como_ow(p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
end $f$;
select pg_temp.como_ow('public.inv_conteo_area_configurar(''p271a'', ''barra'', ''2026-12-01'')');
insert into _k271 (k, id) select 'L1', trim(both '"' from pg_temp.como_ow('public.inv_lugar_guardar(''p271a'', ''barra'', null, ''Estante ficticio'', 1)')::text)::uuid;
update public.inv_lugares set creado_en = '2026-11-01 08:00-06' where location_id = 'p271a';
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'p271a', 'Ficticio 271 P' || g, 'botella', 'barra', 'alimentos',
       (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
  from generate_series(1, 3) g;
insert into _k271 (k, id) select right(nombre, 2), id from public.inv_productos where location_id = 'p271a';
select pg_temp.como_ow(format('public.inv_lugar_productos(%L, array[%L, %L, %L]::uuid[])', pg_temp.k('L1'), pg_temp.k('P1'), pg_temp.k('P2'), pg_temp.k('P3')));

-- envío directo a _inv_conteo_guardar. p_lin = [[«Pn», cantidad], …]. p_perfil null + p_disp = otro origen.
create function pg_temp.env(p_tipo text, p_lin jsonb, p_enviado text, p_reloj text default null, p_id uuid default null,
                            p_disp uuid default null, p_perfil_ow boolean default true) returns jsonb language plpgsql as $f$
begin
  return public._inv_conteo_guardar('p271a', array['barra'], p_disp, case when p_perfil_ow then pg_temp.k('OW') end,
    jsonb_strip_nulls(jsonb_build_object(
      'id', coalesce(p_id, gen_random_uuid()), 'lugar_id', pg_temp.k('L1'), 'empleado_id', pg_temp.k('E1'), 'tipo', p_tipo,
      'enviado_en', p_enviado, 'reloj_aparato', p_reloj,
      'lineas', (select jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(x->>0), 'cantidad', (x->>1)::numeric))
                   from jsonb_array_elements(p_lin) x))));
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.desc_ids(r jsonb) returns text language sql as $f$
  select coalesce(string_agg(k.k, ',' order by k.k), '') from jsonb_array_elements(case when jsonb_typeof(r->'descartadas') = 'array' then r->'descartadas' else '[]' end) d
    join _k271 k on k.id = (d->>'producto_id')::uuid $f$;

-- Casos: devuelven las filas que fallan (texto).
create function pg_temp.casos() returns text[] language plpgsql as $casos$
declare
  f text[] := '{}';
  r jsonb; ra jsonb; rb jsonb; rc jsonb;
begin
  -- 01 · A (13:00) P1 y P2; B (13:30) corrige P1. Ninguno descarta nada.
  ra := pg_temp.env('parcial', '[["P1", 5], ["P2", 5]]', '2026-12-14 13:00-06');
  rb := pg_temp.env('parcial', '[["P1", 7]]', '2026-12-14 13:30-06');
  if ra ? 'error' or rb ? 'error' or pg_temp.desc_ids(ra) <> '' or pg_temp.desc_ids(rb) <> '' then f := f || ('01 ' || ra::text || rb::text); end if;
  -- 02 · C llega TARDE (tecleado 13:10) con P1 y P3: P1 no pisa (la de B es más nueva) y vuelve en «descartadas»; P3 entra
  rc := pg_temp.env('parcial', '[["P1", 1], ["P3", 3]]', '2026-12-14 13:10-06');
  if rc ? 'error' or pg_temp.desc_ids(rc) <> 'P1' or (rc->>'viejas')::int <> 1 then f := f || ('02 ' || rc::text); end if;
  -- 03 · el envío C guarda sus descartadas (para el reintento); A y B no tienen (null)
  if (select pg_temp.desc_ids(jsonb_build_object('descartadas', descartadas)) from public.inv_conteo_envios where id = (rc->>'id')::uuid) <> 'P1'
     or (select descartadas from public.inv_conteo_envios where id = (rb->>'id')::uuid) is not null then f := f || '03'::text; end if;
  -- 04 · LA DEL VERIFICADOR: se cortó la respuesta de C y el aparato reintenta con el MISMO id → repetido CON las descartadas
  r := pg_temp.env('parcial', '[["P1", 1], ["P3", 3]]', '2026-12-14 13:10-06', null, (rc->>'id')::uuid);
  if (r->>'repetido')::boolean is not true or pg_temp.desc_ids(r) <> 'P1' then f := f || ('04 ' || coalesce(r::text, '')); end if;
  -- 05 · reintento de B (no descartó nada): repetido con descartadas [] (no inventa)
  r := pg_temp.env('parcial', '[["P1", 7]]', '2026-12-14 13:30-06', null, (rb->>'id')::uuid);
  if (r->>'repetido')::boolean is not true or r->'descartadas' is distinct from '[]'::jsonb then f := f || ('05 ' || coalesce(r::text, '')); end if;
  -- 06 · reintento de C desde OTRO origen (rama «solo repetido»): también trae las descartadas
  r := pg_temp.env('parcial', '[["P1", 1], ["P3", 3]]', '2026-12-14 13:10-06', null, (rc->>'id')::uuid, gen_random_uuid(), false);
  if (r->>'repetido')::boolean is not true or pg_temp.desc_ids(r) <> 'P1' then f := f || ('06 ' || coalesce(r::text, '')); end if;
  -- 07 · reloj del aparato en el año 290000: «envío ilegible» (22023), no «timestamp out of range» (22008)
  r := pg_temp.env('parcial', '[["P2", 1]]', '2026-12-14 13:40-06', '290000-01-01 00:00+00');
  if left(r->>'error', 5) is distinct from '22023' or r->>'error' not like '%envío ilegible%' then f := f || ('07 ' || coalesce(r::text, '')); end if;
  -- 08 · enviado_en «-infinity» sin reloj, y reloj «infinity»: 22023
  r := pg_temp.env('parcial', '[["P2", 1]]', '-infinity');
  if left(r->>'error', 5) is distinct from '22023' then f := f || ('08a ' || coalesce(r::text, '')); end if;
  r := pg_temp.env('parcial', '[["P2", 1]]', '2026-12-14 13:40-06', 'infinity');
  if left(r->>'error', 5) is distinct from '22023' then f := f || ('08b ' || coalesce(r::text, '')); end if;
  -- 09 · más de un año «esperando» en el aparato (reloj − enviado > 366 días): 22023
  r := pg_temp.env('parcial', '[["P2", 1]]', (now() - interval '2 years')::text, now()::text);
  if left(r->>'error', 5) is distinct from '22023' then f := f || ('09 ' || coalesce(r::text, '')); end if;
  -- 10 · un reloj normal sigue entrando (1 minuto de espera) y no deja nada roto: P2 = 4
  r := pg_temp.env('parcial', '[["P2", 4]]', (now() - interval '1 minute')::text, now()::text);
  if r ? 'error' or (select cantidad from public.inv_conteo_lineas where envio_id = (r->>'id')::uuid and producto_id = pg_temp.k('P2')) <> 4
  then f := f || ('10 ' || coalesce(r::text, '')); end if;
  -- 11 · Caja intacta (I5)
  if (select count(*)::text from public.cash_movements) <> (select txt from _k271 where k = 'cash0') then f := f || '11'::text; end if;
  return f;
end $casos$;

create temp table _res271 (corrida text, fallan text[]) on commit drop;
create function pg_temp.correr(p_nombre text, p_de text, p_a text) returns void language plpgsql as $f$
declare v text[] := array['no corrió']; d text;
begin
  begin
    if p_de is not null then
      d := pg_get_functiondef('public._inv_conteo_guardar'::regproc);
      if position(p_de in d) = 0 then v := array['ancla no encontrada']; raise exception using errcode = 'XX271'; end if;
      execute replace(d, p_de, p_a);
    end if;
    v := pg_temp.casos();
    raise exception using errcode = 'XX271', message = 'deshacer';
  exception when sqlstate 'XX271' then null;
  end;
  insert into _res271 values (p_nombre, v);
end $f$;

select pg_temp.correr('normal', null, null);
select pg_temp.correr('M1 el reintento no devuelve las descartadas', '''descartadas'', coalesce(v_previo.descartadas, ''[]''::jsonb));', '''descartadas'', ''[]''::jsonb);');
select pg_temp.correr('M2 el envío no guarda sus descartadas', 'update public.inv_conteo_envios set descartadas = v_descartadas where id = v_id;', 'null;');
select pg_temp.correr('M3 sin atrapar el overflow del reloj', 'exception when datetime_field_overflow or interval_field_overflow then', 'exception when division_by_zero then');
select pg_temp.correr('M4 sin el tope de finitud y de un año', 'if v_hora is null or not isfinite(v_hora) or v_hora < now() - interval ''366 days'' then', 'if false then');

-- Vuelta atrás: la guarda del rollback (md5 de la 271) pasa, y volver al cuerpo de antes deja el md5 de la 267 y sin columna.
-- (Que scripts/sql/271_rollback.sql traiga el texto EXACTO de la 267 lo prueba supabase/migraciones271.test.ts.)
create function pg_temp.vuelta() returns text language plpgsql as $f$
declare g text; d text;
begin
  begin
-- @@271R@@   (aquí va la guarda del rollback)
    for d in select def from _orig271 loop execute d; end loop;
    alter table public.inv_conteo_envios drop column if exists descartadas;
    g := pg_temp.md5f('_inv_conteo_guardar');
    if exists (select 1 from information_schema.columns where table_name = 'inv_conteo_envios' and column_name = 'descartadas') then g := 'columna'; end if;
    raise exception using errcode = 'XX271';
  exception when sqlstate 'XX271' then null;
  end;
  return case when g = '5b48d4aa19c46c76ed1151eac051c09c' then 'ok' else 'md5 ' || coalesce(g, '?') end;
end $f$;

do $fin$
declare
  normal text[] := (select fallan from _res271 where corrida = 'normal');
  muts text := (select string_agg(corrida || ' → caen ' || cardinality(fallan), '; ' order by corrida) from _res271 where corrida <> 'normal');
  mut_vivas text := (select string_agg(corrida, ', ') from _res271 where corrida <> 'normal' and (cardinality(fallan) = 0 or fallan = array['ancla no encontrada']));
  vta text := pg_temp.vuelta();
begin
  if cardinality(normal) = 0 and mut_vivas is null and vta = 'ok' then
    raise exception '271-OK · 11 casos · mutaciones: % · vuelta atrás ok · md5 271: %', muts, (select txt from _k271 where k = 'md5g');
  end if;
  raise exception '271-FALLAN · normal: % · mutaciones vivas: % · vuelta atrás: %', array_to_string(normal, ' | '), mut_vivas, vta;
end $fin$;
rollback;
