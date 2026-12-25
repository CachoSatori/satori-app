-- 266_pruebas · Caja: posible pago repetido (mismo proveedor, monto y día CR) y «Sí, es otro pago».
-- STAGING en UNA transacción descartada: aplica la 266, corre los casos, cada MUTACIÓN (función rota a propósito con
-- pg_get_functiondef + replace, en una subtransacción que se deshace), aplica el rollback y termina en un error que
-- descarta todo. Nunca prod. Se arma con scripts/sql/266_pruebas.py y se corre con el conector.
-- Resultado: el error final «266-OK …» o «266-FALLAN …».
--
-- MARCADORES: «-- @@266@@» → cuerpo de la 266 sin begin/commit; «-- @@266R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p266a y p266b. OW owner (el primero activo) · CA cajero de A · CB cajero de B · SA salonero de A.
begin;
-- @@266@@   (aquí va el cuerpo de la 266 sin begin/commit)
create temp table _r266 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r266 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k266 (k text primary key, id uuid) on commit drop;
grant select on _k266 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k266 where k = p_k $f$;
insert into _k266 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CA', '00000000-0000-4000-8266-0000000000ca'), ('CB', '00000000-0000-4000-8266-0000000000cb'),
  ('SA', '00000000-0000-4000-8266-000000000a5a');
insert into public.locations (id, name) values ('p266a', 'Local Ficticio A'), ('p266b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k266 where k in ('CA', 'CB', 'SA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CA', 'cajero'), ('CB', 'cajero'), ('SA', 'salonero')) x(k, rol) where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('CA'), 'p266a', true), (pg_temp.k('CB'), 'p266b', true), (pg_temp.k('SA'), 'p266a', true);

create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.tt(n integer, h integer default 10) returns timestamptz language sql stable as
$$ select (pg_temp.d(n) + make_time(h, 0, 0)) at time zone 'America/Costa_Rica' $$;
create function pg_temp.prov(k text, n integer) returns void language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8266-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name) values (i, 'Proveedor de prueba 266-' || n);
  perform set_config('satori.proveedor_231', '', true);
  insert into _k266 values (k, i);
end $$;
-- pago `k` del proveedor `sup` en el local, registrado el día `dia` a las `h` (CR); con `ses_dia`, dentro de un turno de ESE día
create function pg_temp.pago(k text, sup text, loc text, dia integer, crc numeric, usd numeric default 0, h integer default 10,
                             estado text default 'aprobado', ses_dia integer default null) returns void language plpgsql as $$
declare m uuid; s uuid;
begin
  if ses_dia is not null then
    insert into public.cash_sessions (session_date, opened_by, location_id) values (pg_temp.d(ses_dia), pg_temp.k('OW'), loc)
    returning id into s;
  end if;
  insert into public.cash_movements (created_by, session_id, movement_type, amount_crc, amount_usd, currency, description, status,
                                     location_id, created_at, supplier_id, method, caja_origen)
  values (pg_temp.k('CA'), s, 'egreso_mercaderia', crc, usd, 'CRC', 'Ref prueba 266 ' || k, estado, loc, pg_temp.tt(dia, h),
          pg_temp.k(sup), 'Transferencia', 'Banco')
  returning id into m;
  insert into _k266 values (k, m);
end $$;
-- ¿el par (x, y) está en la lista que ve `quien` (local A)?
create function pg_temp.par(quien text, x text, y text, loc text default 'p266a') returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(pg_temp.como(pg_temp.k(quien), format('public.caja_pagos_repetidos(%L, %L)', loc, pg_temp.d(60)))) e
                  where (e->>'mov_a')::uuid = least(pg_temp.k(x), pg_temp.k(y)) and (e->>'mov_b')::uuid = greatest(pg_temp.k(x), pg_temp.k(y))) $$;
create function pg_temp.n(quien text, loc text) returns integer language sql as $$
  select jsonb_array_length(pg_temp.como(pg_temp.k(quien), format('public.caja_pagos_repetidos(%L, %L)', loc, pg_temp.d(60)))) $$;

select pg_temp.prov('S1', 1), pg_temp.prov('S2', 2), pg_temp.prov('S3', 3), pg_temp.prov('S4', 4), pg_temp.prov('S5', 5), pg_temp.prov('S6', 6);
-- S1: el caso real (dos pagos iguales hoy, misma referencia, los dos aprobados)
select pg_temp.pago('M1', 'S1', 'p266a', 0, 125000, 0, 10), pg_temp.pago('M2', 'S1', 'p266a', 0, 125000, 0, 11);
-- S1 en el local B, mismo monto y día: no es par con A
select pg_temp.pago('MB', 'S1', 'p266b', 0, 125000);
-- S2: M3 en un turno de hace 2 días pero registrado hoy (regla 11: su día es el del turno); M4 sin turno, hace 2 días; M5 sin turno, hoy
select pg_temp.pago('M3', 'S2', 'p266a', 0, 80000, 0, 9, 'aprobado', 2), pg_temp.pago('M4', 'S2', 'p266a', 2, 80000),
       pg_temp.pago('M5', 'S2', 'p266a', 0, 80000, 0, 15);
-- S3: ₡1 de diferencia = par · S4: ₡2 = no
select pg_temp.pago('M6', 'S3', 'p266a', 1, 50000), pg_temp.pago('M7', 'S3', 'p266a', 1, 50001),
       pg_temp.pago('M8', 'S4', 'p266a', 1, 50000), pg_temp.pago('M9', 'S4', 'p266a', 1, 50002);
-- S5: dólares, $0,50 de diferencia = no · S6: uno rechazado = no
select pg_temp.pago('MA', 'S5', 'p266a', 1, 0, 100), pg_temp.pago('MC', 'S5', 'p266a', 1, 0, 100.5),
       pg_temp.pago('MD', 'S6', 'p266a', 1, 30000), pg_temp.pago('ME', 'S6', 'p266a', 1, 30000, 0, 12, 'rechazado');

-- ── casos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C01 caso real: dos iguales hoy (cajero A)', pg_temp.par('CA', 'M1', 'M2'));
select pg_temp.r('C02 local B no se cruza con A', not pg_temp.par('OW', 'M1', 'MB') and not pg_temp.par('OW', 'M2', 'MB'));
select pg_temp.r('C03 día del turno (regla 11): M3 y M4 son par', pg_temp.par('CA', 'M3', 'M4'));
select pg_temp.r('C04 día del turno: M3 y M5 NO (M5 es de hoy, M3 del turno de hace 2 días)', not pg_temp.par('CA', 'M3', 'M5'));
select pg_temp.r('C05 ₡1 de diferencia = par', pg_temp.par('CA', 'M6', 'M7'));
select pg_temp.r('C06 ₡2 de diferencia = no', not pg_temp.par('CA', 'M8', 'M9'));
select pg_temp.r('C07 $ exacto: $100 vs $100,50 = no', not pg_temp.par('CA', 'MA', 'MC'));
select pg_temp.r('C08 rechazado no cuenta', not pg_temp.par('CA', 'MD', 'ME'));
select pg_temp.r('C09 local A: exactamente 3 pares', pg_temp.n('CA', 'p266a') = 3, pg_temp.n('CA', 'p266a')::text);
select pg_temp.r('C10 cajero A no ve el local B', pg_temp.err(pg_temp.como(pg_temp.k('CA'), $$public.caja_pagos_repetidos('p266b', null)$$)) = '42501');
select pg_temp.r('C11 cajero B ve su local (0 pares)', pg_temp.n('CB', 'p266b') = 0);
select pg_temp.r('C12 salonero no', pg_temp.err(pg_temp.como(pg_temp.k('SA'), $$public.caja_pagos_repetidos(null, null)$$)) = '42501');
select pg_temp.r('C13 anon no', pg_temp.como(null, $$public.caja_pagos_repetidos(null, null)$$) ? 'error');
select pg_temp.r('C14 trae quién y referencia', (select (e->'a'->>'quien') is not null and (e->'b'->>'referencia') like 'Ref prueba 266 %'
  from jsonb_array_elements(pg_temp.como(pg_temp.k('CA'), $$public.caja_pagos_repetidos('p266a', null)$$)) e
  where (e->>'mov_a')::uuid = least(pg_temp.k('M1'), pg_temp.k('M2')) limit 1));
-- confirmar «es otro pago»
select pg_temp.r('C15 cajero A confirma M2 vs M1 → 1', pg_temp.como(pg_temp.k('CA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[], %L)', pg_temp.k('M2'), pg_temp.k('M1'), 'prueba')) = '1'::jsonb);
select pg_temp.r('C16 confirmado ya no sale', not pg_temp.par('CA', 'M1', 'M2'));
select pg_temp.r('C17 rastro: quién y rol', exists (select 1 from public.caja_pago_repetido_ok
  where mov_a = least(pg_temp.k('M1'), pg_temp.k('M2')) and confirmado_por = pg_temp.k('CA') and confirmado_rol = 'cajero' and nota = 'prueba'));
select pg_temp.r('C18 confirmar otra vez → 0', pg_temp.como(pg_temp.k('CA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[])', pg_temp.k('M1'), pg_temp.k('M2'))) = '0'::jsonb);
select pg_temp.r('C19 pagos distintos no se confirman', pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[])', pg_temp.k('M8'), pg_temp.k('M9')))) = '22023');
select pg_temp.r('C20 cajero A no confirma un pago de B', pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[])', pg_temp.k('MB'), pg_temp.k('M1')))) = '42501');
select pg_temp.r('C21 salonero no confirma', pg_temp.err(pg_temp.como(pg_temp.k('SA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[])', pg_temp.k('M6'), pg_temp.k('M7')))) = '42501');
select pg_temp.r('C28 no se confirma contra un pago rechazado', pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[])', pg_temp.k('MD'), pg_temp.k('ME')))) = '22023'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[])', pg_temp.k('ME'), pg_temp.k('MD')))) = '22023');
select pg_temp.r('C22 insert directo en la tabla: no', pg_temp.como(pg_temp.k('CA'), format($q$(with x as (insert into public.caja_pago_repetido_ok (mov_a, mov_b, location_id, confirmado_rol) values (%L, %L, 'p266a', 'cajero') returning 1) select count(*) from x)$q$, least(pg_temp.k('M6'), pg_temp.k('M7')), greatest(pg_temp.k('M6'), pg_temp.k('M7')))) ? 'error');
select pg_temp.r('C23 cajero B no lee la confirmación de A', pg_temp.como(pg_temp.k('CB'), 'select count(*) from public.caja_pago_repetido_ok where location_id = ''p266a''') = '0'::jsonb);
select pg_temp.r('C24 cajero A sí la lee', pg_temp.como(pg_temp.k('CA'), 'select count(*) from public.caja_pago_repetido_ok where location_id = ''p266a''') = '1'::jsonb);
-- borrar uno de los dos: el par deja de salir (y la confirmación se va con el pago)
delete from public.cash_movements where id = pg_temp.k('M7');
select pg_temp.r('C25 borrado uno, el par no sale', not pg_temp.par('CA', 'M6', 'M7') and pg_temp.n('CA', 'p266a') = 1);
delete from public.cash_movements where id = pg_temp.k('M2');
select pg_temp.r('C26 la confirmación se va con el pago (FK)', not exists (select 1 from public.caja_pago_repetido_ok where location_id = 'p266a'));
select pg_temp.r('C27 la 266 no escribe cash_movements (I5)', not exists (select 1 from pg_proc p where p.proname in ('caja_pagos_repetidos', 'caja_pago_repetido_confirmar', '_caja_pago_dia')
  and p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+public\.cash_movements'));

-- ── mutaciones (cada una en una subtransacción que se deshace) ─────────────────────────────────────────────────────
create temp table _m266 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m266 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- vuelvo a poner un par igual en S3 para las mutaciones
select pg_temp.pago('M7b', 'S3', 'p266a', 1, 50001), pg_temp.pago('M2b', 'S1', 'p266a', 0, 125000, 0, 13);
select pg_temp.mutar('m1 ±₡1 → exacto', 'public.caja_pagos_repetidos(text,date)', '<= 1', '<= 0', $$pg_temp.par('CA', 'M6', 'M7b')$$);
select pg_temp.mutar('m2 día del registro en vez del turno', 'public.caja_pagos_repetidos(text,date)',
  'coalesce(s.session_date, (cm.created_at at time zone ''America/Costa_Rica'')::date) as dia',
  '(cm.created_at at time zone ''America/Costa_Rica'')::date as dia', $$pg_temp.par('CA', 'M3', 'M4')$$);
select pg_temp.mutar('m3 sin filtro de local', 'public.caja_pagos_repetidos(text,date)', 'and b.location_id = a.location_id', '',
  $$not pg_temp.par('OW', 'M1', 'MB', null) and not pg_temp.par('OW', 'M2b', 'MB', null)$$);
select pg_temp.mutar('m4 rechazados cuentan', 'public.caja_pagos_repetidos(text,date)', 'and cm.status::text <> ''rechazado''', '',
  $$not pg_temp.par('CA', 'MD', 'ME')$$);
select pg_temp.mutar('m5 confirmar sin chequear monto', 'public.caja_pago_repetido_confirmar(uuid,uuid[],text)',
  'or abs(coalesce(v_o.amount_crc, 0) - coalesce(v_m.amount_crc, 0)) > 1', '',
  $$pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[])', pg_temp.k('M8'), pg_temp.k('M9')))) = '22023'$$);
select pg_temp.mutar('m6 sin rol', 'public.caja_pagos_repetidos(text,date)', 'v_rol not in (''owner'', ''manager'', ''contador'', ''cajero'')', 'false',
  $$pg_temp.err(pg_temp.como(pg_temp.k('SA'), 'public.caja_pagos_repetidos(null, null)')) = '42501'$$);

select pg_temp.mutar('m7 confirmar contra un rechazado', 'public.caja_pago_repetido_confirmar(uuid,uuid[],text)',
  'or v_o.status::text = ''rechazado''', '',
  $$pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.caja_pago_repetido_confirmar(%L, array[%L]::uuid[])', pg_temp.k('MD'), pg_temp.k('ME')))) = '22023'$$);

-- ── vuelta atrás ───────────────────────────────────────────────────────────────────────────────────────────────────
-- @@266R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: nada de la 266 queda', to_regclass('public.caja_pago_repetido_ok') is null
  and to_regprocedure('public.caja_pagos_repetidos(text,date)') is null and to_regprocedure('public.caja_pago_repetido_confirmar(uuid,uuid[],text)') is null
  and to_regprocedure('public._caja_pago_dia(uuid)') is null);

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r266;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m266;
  if v_ok < v_esp or v_esp <> 29 or v_mut_mal > 0 then
    raise exception '266-FALLAN: pasaron % de % (esperados 29) · fallan: % · mutaciones: %', v_ok, v_esp, v_mal, v_mut;
  end if;
  raise exception '266-OK: pasaron % de % · mutaciones: % · rollback ok', v_ok, v_esp, v_mut;
end
$fin$;
