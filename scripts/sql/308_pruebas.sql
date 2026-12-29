-- 308_pruebas · Proveedor «sin factura física»: Facturas sueltas espera el pago, no la foto.
-- STAGING en UNA transacción descartada: arma datos ficticios, guarda lo que dan fe_sueltas y fe_sueltas_resumen de la 274, aplica la
-- 308, exige lo mismo sin marcas, corre los casos, cada MUTACIÓN (función rota a propósito en una subtransacción que se deshace), mide
-- P2, aplica el rollback y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/308_pruebas.py y se corre con el conector. Resultado: «308-OK …» o «308-FALLAN …».
--
-- MARCADORES: «-- @@308@@» → cuerpo de la 308 sin begin/commit, como texto (se aplica dos veces: al principio y tras el rollback); «-- @@308R@@» → cuerpo del rollback sin begin/commit;
-- «-- @@UNIR@@» → scripts/sql/308_unir_proveedores.sql, como texto (el mismo que se usa de verdad).
--
-- Todo ficticio. Local p308a. OW owner · CO contador · MA manager de p308a · CA cajero de p308a.
-- Proveedores S1 (normal), S2 (el que se marca), S3 (con la marca de la 272 y la de la 308), S4 (dado de baja). Emisor 9 sin
-- proveedor (caso «emisor»).
begin;
create temp table _r308 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r308 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k308 (k text primary key, id uuid) on commit drop;
grant select on _k308 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k308 where k = p_k $f$;
create sequence pg_temp.s308 start 100;
insert into _k308 (k, id) values
  ('OW', '00000000-0000-4000-8307-0000000000aa'),
  ('CO', '00000000-0000-4000-8307-0000000000c0'), ('MA', '00000000-0000-4000-8307-0000000000ba'),
  ('CA', '00000000-0000-4000-8307-0000000000ca');
insert into public.locations (id, name) values ('p308a', 'Local Ficticio 308') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio 308 ' || k)::jsonb from _k308 where k in ('OW', 'CO', 'MA', 'CA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('CA', 'cajero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p308a', true), (pg_temp.k('CA'), 'p308a', true);
-- el arranque del aviso (274) y el corte FE histórico (209) se corren 60 y 90 días atrás: las facturas de prueba tienen hasta 45 días
update public.fe_ajustes set sueltas_desde = (now() at time zone 'America/Costa_Rica')::date - 60, corte_historico = now() - interval '90 days' where id;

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
create function pg_temp.hacer(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare n integer;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute p_sql;
  get diagnostics n = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return to_jsonb(n);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000307' || lpad(n::text, 2, '0') $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '221226' || '310100030700' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.prov(k text, n integer) returns void language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8307-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) values (i, 'Proveedor de prueba 308-' || n, pg_temp.ced(n));
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(n), i, true, now())
    on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  insert into _k308 values (k, i);
end $$;
-- FE `k` del emisor `emisor`, emitida hace `dias` días (misma hora), en p308a
create function pg_temp.fe(k text, emisor integer, dias integer, total numeric) returns uuid language plpgsql as $$
declare i uuid; n integer := nextval('pg_temp.s308');
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, condicion_venta, plazo_credito, total_venta_neta, total_impuesto,
                                      total_comprobante, ref_clave, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values ('p308a', pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), now() - make_interval(days => dias), pg_temp.ced(emisor),
          'Emisor de prueba 308-' || emisor, 'CRC', 1, '02', '30', total, 0, total, null, 'prueba-308/' || n || '.xml',
          md5('308-' || n) || md5('308b-' || n), 'ok', null, 'prueba-308', now() - make_interval(days => dias))
  returning id into i;
  insert into _k308 as t values (k, i) on conflict on constraint _k308_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.lista(u text) returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(u), 'public.fe_sueltas(''p308a'')') $f$;
create function pg_temp.resumen(u text) returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(u), 'public.fe_sueltas_resumen()') $f$;
-- lo del local de prueba en el resumen (el dueño ve también los locales reales de staging)
create function pg_temp.rl(u text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(coalesce(pg_temp.resumen(u) -> 'locales', '[]')) x where x ->> 'location_id' = 'p308a' $f$;
-- las abiertas como «K» o «K:30» (con la marca), ordenadas
create function pg_temp.abiertas(u text default 'OW') returns text language sql as $f$
  select coalesce(string_agg(k.k || case when (x ->> 'sin_papel')::boolean then ':' || (x ->> 'dias_aviso') else '' end, ',' order by k.k), '')
    from jsonb_array_elements(coalesce(pg_temp.lista(u) -> 'abiertas', '[]')) x join _k308 k on k.id = (x ->> 'id')::uuid $f$;
create function pg_temp.marcar(u text, s text, activo boolean, dias integer default 30) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(u), format('public.proveedor_sin_factura_fisica_marcar(%L::uuid, %L, %s, %L)', pg_temp.k(s), activo, dias, 'prueba 308')) $f$;

-- datos (ANTES de la 308)
select pg_temp.prov('S1', 1);
select pg_temp.prov('S2', 2);
select pg_temp.prov('S3', 3);
select pg_temp.prov('S4', 4);
update public.suppliers set is_active = false where id = pg_temp.k('S4');
select pg_temp.fe('A1', 1, 5, 11000);       -- normal, 5 días: sin foto
select pg_temp.fe('A2', 1, 2, 12000);       -- normal, 2 días: todavía no
select pg_temp.fe('F1', 2, 5, 21000);       -- S2, 5 días: sin foto hoy; con la marca (30) se va
select pg_temp.fe('F2', 2, 31, 22000);      -- S2, 31 días: con la marca (30) avisa, no roja
select pg_temp.fe('F3', 2, 40, 23000);      -- S2, 40 días con pago unido (D1): nunca
select pg_temp.fe('F4', 2, 45, 24000);      -- S2, 45 días: con la marca (30) avisa y es roja (45 > 37)
select pg_temp.fe('M1', 3, 35, 30000);      -- S3 con la marca de la 272: nunca
select pg_temp.fe('E1', 9, 1, 40000);       -- emisor que no conocemos: igual que antes
insert into public.proveedor_fe_pendiente_marca (supplier_id, activo, por, rol) values (pg_temp.k('S3'), true, pg_temp.k('OW'), 'owner');
insert into public.cash_movements (id, created_by, movement_type, amount_crc, description, status, location_id)
values ('00000000-0000-4000-8307-0000000000d1', pg_temp.k('OW'), 'egreso_mercaderia', 23000, 'Pago de prueba 308', 'aprobado', 'p308a');
insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota)
values ('00000000-0000-4000-8307-0000000000d1', pg_temp.k('F3'), 'p308a', pg_temp.k('OW'), 'owner', 'prueba 308');
create temp table _cm0 on commit drop as select md5(coalesce(string_agg(md5(to_jsonb(m)::text), '' order by m.id), '')) as h from public.cash_movements m;
create temp table _viejo on commit drop as
  select pg_temp.lista('OW') as lista_ow, pg_temp.lista('MA') as lista_ma, pg_temp.resumen('OW') as res_ow, pg_temp.resumen('MA') as res_ma;
-- quita las llaves nuevas de la 308 (para comparar con lo de la 274)
create function pg_temp.sin308(j jsonb) returns jsonb language sql as $f$
  select case when j ? 'abiertas' then jsonb_set(j, '{abiertas}', coalesce((select jsonb_agg(x - 'sin_papel' - 'dias_aviso') from jsonb_array_elements(j -> 'abiertas') x), '[]'))
              else (j - 'sin_pago' - 'viejas_sin_pago') || jsonb_build_object('locales', coalesce((select jsonb_agg(x - 'sin_pago' - 'viejas_sin_pago') from jsonb_array_elements(j -> 'locales') x), '[]')) end $f$;

create temp table _mig (t text) on commit drop;
insert into _mig values (
-- @@308@@
);
do $ap$ begin execute (select t from _mig); end $ap$;

-- ── sin marcas: lo mismo que la 274 ─────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('B1 antes de la 308 la lista era A1,E1,F1,F2,F4', (select string_agg(k.k, ',' order by k.k) from _viejo v, jsonb_array_elements(v.lista_ow -> 'abiertas') x join _k308 k on k.id = (x ->> 'id')::uuid) = 'A1,E1,F1,F2,F4');
select pg_temp.r('B2 sin marcas, fe_sueltas (dueño y encargado) da lo mismo que la 274, salvo las llaves nuevas',
  (select pg_temp.sin308(pg_temp.lista('OW')) = v.lista_ow and pg_temp.sin308(pg_temp.lista('MA')) = v.lista_ma from _viejo v));
select pg_temp.r('B3 sin marcas, el resumen da lo mismo que la 274 y sin_pago = 0',
  (select pg_temp.sin308(pg_temp.resumen('OW')) = v.res_ow and pg_temp.sin308(pg_temp.resumen('MA')) = v.res_ma and (pg_temp.resumen('OW') ->> 'sin_pago')::int = 0 from _viejo v),
  pg_temp.resumen('OW')::text);
select pg_temp.r('B4 sin marcas, cada abierta dice sin_papel false y dias_aviso null', pg_temp.abiertas() = 'A1,E1,F1,F2,F4'
  and (select bool_and(x -> 'sin_papel' = 'false' and x -> 'dias_aviso' = 'null') from jsonb_array_elements(pg_temp.lista('OW') -> 'abiertas') x));

-- ── quién marca ──────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('P1 el encargado no marca (42501)', pg_temp.err(pg_temp.marcar('MA', 'S2', true)) = '42501');
select pg_temp.r('P2 el contador no marca (42501)', pg_temp.err(pg_temp.marcar('CO', 'S2', true)) = '42501');
select pg_temp.r('P3 el cajero no marca (42501)', pg_temp.err(pg_temp.marcar('CA', 'S2', true)) = '42501');
select pg_temp.r('P4 anon no puede llamar la función', pg_temp.err(pg_temp.como(null, format('public.proveedor_sin_factura_fisica_marcar(%L::uuid, true, 30, null)', pg_temp.k('S2')))) = '42501');
select pg_temp.r('P5 días fuera de 7 a 90: 22023', pg_temp.err(pg_temp.marcar('OW', 'S2', true, 6)) = '22023' and pg_temp.err(pg_temp.marcar('OW', 'S2', true, 91)) = '22023');
select pg_temp.r('P6 un proveedor dado de baja no se marca (22023)', pg_temp.err(pg_temp.marcar('OW', 'S4', true)) = '22023');
select pg_temp.r('P7 nadie escribe la tabla directo', pg_temp.err(pg_temp.hacer(pg_temp.k('OW'),
  format('insert into public.proveedor_sin_factura_fisica (supplier_id, activo, por, rol) values (%L, true, %L, ''owner'')', pg_temp.k('S2'), pg_temp.k('OW')))) = '42501');
select pg_temp.r('P8 sacar una marca que no existe: sin_cambio y sin filas', pg_temp.marcar('OW', 'S2', false) ->> 'resultado' = 'sin_cambio'
  and not exists (select 1 from public.proveedor_sin_factura_fisica where supplier_id = pg_temp.k('S2')));

-- ── la marca ─────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C1 el dueño marca S2 (30 días)', pg_temp.marcar('OW', 'S2', true, 30) @> '{"resultado": "marcado", "activo": true, "dias": 30}');
select pg_temp.r('C2 queda una línea en la bitácora del proveedor', exists (select 1 from public.suppliers_bitacora b where b.supplier_id = pg_temp.k('S2')
  and b.columna = 'sin_factura_fisica' and b.antes = 'no' and b.despues = 'si · 30 días' and b.rol = 'owner'));
select pg_temp.r('C3 marcar igual otra vez: sin_cambio, sin fila nueva', pg_temp.marcar('OW', 'S2', true, 30) ->> 'resultado' = 'sin_cambio'
  and (select count(*) from public.proveedor_sin_factura_fisica where supplier_id = pg_temp.k('S2')) = 1);
select pg_temp.r('C4 con la marca: F1 (5 días) se va; F2 y F4 avisan con la marca; A1 y E1 igual; F3 (pago) y M1 (272) nunca',
  pg_temp.abiertas() = 'A1,E1,F2:30,F4:30', pg_temp.abiertas());
select pg_temp.r('C5 el encargado ve lo mismo', pg_temp.abiertas('MA') = 'A1,E1,F2:30,F4:30', pg_temp.abiertas('MA'));
select pg_temp.r('C6 resumen del local: total 4 · sin_foto 1 · sin_pago 2 · emisor 1 · viejas 1 (solo F4: 45 > 30 + 7), sin pago',
  pg_temp.rl('OW') @> '{"total": 4, "sin_foto": 1, "sin_pago": 2, "emisor": 1, "viejas": 1, "viejas_sin_pago": 1}', pg_temp.rl('OW')::text);
select pg_temp.r('C7 el resumen del encargado (solo su local) da lo mismo, también arriba',
  pg_temp.resumen('MA') @> '{"total": 4, "sin_foto": 1, "sin_pago": 2, "emisor": 1, "viejas": 1}', pg_temp.resumen('MA')::text);
select pg_temp.r('C8a cambiar a 45 días: cambiado', pg_temp.marcar('OW', 'S2', true, 45) ->> 'resultado' = 'cambiado');
select pg_temp.r('C8b a 45 días F2 (31) se va, F4 (45) sigue; bitácora 30 → 45', pg_temp.abiertas() = 'A1,E1,F4:45'
  and exists (select 1 from public.suppliers_bitacora b where b.supplier_id = pg_temp.k('S2') and b.antes = 'si · 30 días' and b.despues = 'si · 45 días'), pg_temp.abiertas());
select pg_temp.r('C9 a 45 días F4 no es roja (45 ≤ 52): viejas 0', (pg_temp.rl('OW') ->> 'viejas')::int = 0, pg_temp.rl('OW')::text);
select pg_temp.r('C10 la marca de la 272 sigue mandando (S3 con las dos marcas: M1 nunca)', pg_temp.marcar('OW', 'S3', true, 7) ->> 'resultado' = 'marcado'
  and position('M1' in pg_temp.abiertas()) = 0);
select pg_temp.r('C11 la leen owner, manager, cajero y contador; anon no',
  (select bool_and((pg_temp.como(pg_temp.k(u), format('(select count(*) from public.proveedor_sin_factura_fisica where supplier_id = %L and vigente)', pg_temp.k('S2'))))::text = '1')
     from unnest(array['OW', 'MA', 'CA', 'CO']) u)
  and pg_temp.err(pg_temp.como(null, '(select count(*) from public.proveedor_sin_factura_fisica)')) = '42501');

-- ── las decisiones de siempre andan con una factura marcada ──────────────────────────────────────────────────────────
select pg_temp.r('D1a «Más tarde» sobre F4 (marcada): pospuesta',
  pg_temp.como(pg_temp.k('MA'), format('public.fe_suelta_posponer(%L::uuid)', pg_temp.k('F4'))) ->> 'resultado' = 'pospuesta');
select pg_temp.r('D1b F4 sale de la lista y cae en Resueltas', pg_temp.abiertas('MA') = 'A1,E1'
  and (select bool_or((x ->> 'id')::uuid = pg_temp.k('F4')) from jsonb_array_elements(pg_temp.lista('MA') -> 'resueltas') x));
select pg_temp.r('D2 pospuesta no cuenta en el resumen (total 2, sin_pago 0)', pg_temp.rl('OW') @> '{"total": 2, "sin_pago": 0}', pg_temp.rl('OW')::text);
select pg_temp.r('D3a volver a 30 días: cambiado', pg_temp.marcar('OW', 'S2', true, 30) ->> 'resultado' = 'cambiado');
select pg_temp.r('D3b F2 vuelve y el encargado la puede descartar (caso sin_foto)',
  (select (x ->> 'puede_descartar')::boolean from jsonb_array_elements(pg_temp.lista('MA') -> 'abiertas') x where (x ->> 'id')::uuid = pg_temp.k('F2'))
  and pg_temp.como(pg_temp.k('MA'), format('public.fe_suelta_descartar(%L::uuid, ''personal'', null)', pg_temp.k('F2'))) ->> 'resultado' = 'descartada');
select pg_temp.r('D3c descartada, F2 sale de la lista', pg_temp.abiertas('MA') = 'A1,E1', pg_temp.abiertas('MA'));

-- ── sacar la marca ───────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('S1a sacar la marca: desmarcado', pg_temp.marcar('OW', 'S2', false) ->> 'resultado' = 'desmarcado');
select pg_temp.r('S1b F1 vuelve como «sin foto»; bitácora si · 30 días → no; queda el rastro', pg_temp.abiertas() = 'A1,E1,F1'
  and exists (select 1 from public.suppliers_bitacora b where b.supplier_id = pg_temp.k('S2') and b.antes = 'si · 30 días' and b.despues = 'no')
  and (select count(*) from public.proveedor_sin_factura_fisica where supplier_id = pg_temp.k('S2')) = 4
  and (select count(*) from public.proveedor_sin_factura_fisica where supplier_id = pg_temp.k('S2') and vigente and not activo) = 1, pg_temp.abiertas());

-- ── mutaciones ───────────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _m308 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin   -- sin mutar, lo que se mira tiene que cumplirse (si no, «cae» no diría nada)
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'SANO' else 'sin mutar ya no se cumple' end;
  exception when others then
    if sqlerrm <> 'SANO' then insert into _m308 values (p_nombre || ' (' || left(sqlerrm, 90) || ')', false); return; end if;
  end;
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m308 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 90) || ')' end,
                              coalesce(sqlerrm = 'MUT:cae', false));
  end;
end $f$;
-- vuelve a marcar S2 (30) para las mutaciones, con F5 (33 días) que avisa con la marca: F1 fuera, F4 sigue pospuesta, F2 descartada
select pg_temp.fe('F5', 2, 33, 25000);
select pg_temp.marcar('OW', 'S2', true, 30);
select pg_temp.r('M0 con la marca otra vez: A1,E1,F5:30 (F1 se va, F2 descartada, F4 pospuesta)', pg_temp.abiertas() = 'A1,E1,F5:30', pg_temp.abiertas());
select pg_temp.mutar('m1 el cálculo ignora la marca', 'public._fe_sueltas_calc(text)', 'coalesce(sp.dias, 3)', '3', $$pg_temp.abiertas() = 'A1,E1,F5:30'$$);
select pg_temp.mutar('m2 el cálculo lee la marca aunque no esté vigente', 'public._fe_sueltas_calc(text)', 'where m.vigente and m.activo', 'where m.activo', $$pg_temp.abiertas() = 'A1,E1,F5:30'$$);
select pg_temp.mutar('m3 la lista no dice que tiene la marca', 'public.fe_sueltas(text)', '''sin_papel'', a.dias_aviso is not null', '''sin_papel'', false',
  $$pg_temp.abiertas() = 'A1,E1,F5:30'$$);
select pg_temp.mutar('m4 el resumen cuenta las marcadas como sin foto', 'public.fe_sueltas_resumen()', 'and s.dias_aviso is null) as sin_foto', ') as sin_foto',
  $$(pg_temp.rl('OW') ->> 'sin_foto')::int = 1$$);
select pg_temp.mutar('m5 viejas sin la espera de la marca', 'public.fe_sueltas_resumen()', 'coalesce(s.dias_aviso, 0) + 7', '7',
  $$(pg_temp.rl('OW') ->> 'viejas')::int = 0$$);
select pg_temp.mutar('m6 cualquiera marca', 'public.proveedor_sin_factura_fisica_marcar(uuid,boolean,integer,text)', 'v_rol is distinct from ''owner''', 'false',
  $$pg_temp.err(pg_temp.marcar('MA', 'S1', true)) = '42501'$$);
select pg_temp.mutar('m7 sin bitácora', 'public.proveedor_sin_factura_fisica_marcar(uuid,boolean,integer,text)', 'insert into public.suppliers_bitacora', 'insert into pg_temp.x_no_existe',
  $$pg_temp.marcar('OW', 'S1', true, 20) ->> 'resultado' = 'marcado'$$);
-- una normal de 10 días y una marcada de 40 (30 + 7): viejas 2, de las que 1 es «sin pago»
create function pg_temp.dos_viejas() returns jsonb language plpgsql as $f$
begin perform pg_temp.fe('V1', 1, 10, 1000); perform pg_temp.fe('V2', 2, 40, 1000); return pg_temp.rl('OW'); end $f$;
select pg_temp.mutar('m8 viejas_sin_pago cuenta todas', 'public.fe_sueltas_resumen()', 's.dias > s.dias_aviso + 7', 's.dias > 7',
  $$pg_temp.dos_viejas() @> '{"viejas": 2, "viejas_sin_pago": 1}'$$);
-- las mutaciones y sus chequeos se deshacen solos (subtransacción); por las dudas, S1 queda sin marca para el P2.
select pg_temp.marcar('OW', 'S1', false);
select pg_temp.r('M8 después de las mutaciones todo sigue igual (S1 sin marca)', pg_temp.abiertas() = 'A1,E1,F5:30', pg_temp.abiertas());

-- ── P2: 300 FE más en p308a (150 de S2 marcada, 150 de S1) y tiempo de fe_sueltas / fe_sueltas_resumen ────────────────
create temp table _p2 (que text, ms numeric) on commit drop;
do $p2$
declare t0 timestamptz; i integer; j jsonb;
begin
  for i in 1..150 loop perform pg_temp.fe('P2a' || i, 2, 3 + (i % 50), 100000 + i * 1000); end loop;   -- S2: avisan las de 30 días o más
  for i in 1..150 loop perform pg_temp.fe('P2b' || i, 1, 3 + (i % 10), 100000 + i * 1000); end loop;   -- S1: avisan todas
  t0 := clock_timestamp(); j := pg_temp.lista('OW');
  insert into _p2 values ('fe_sueltas_' || jsonb_array_length(j -> 'abiertas'), extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); j := pg_temp.resumen('OW');
  insert into _p2 values ('resumen_' || (j ->> 'total') || '_sin_pago_' || (j ->> 'sin_pago'), extract(epoch from clock_timestamp() - t0) * 1000);
end $p2$;
select pg_temp.r('P2 con volumen: S1 suma 150 «sin foto» y S2 suma solo las de 30 días o más (69, más F5)',
  pg_temp.rl('OW') @> '{"sin_foto": 151, "sin_pago": 70}', pg_temp.rl('OW')::text);

-- ── unión de proveedores (fusionado_en, como sesión del sistema: hoy la hace un script firmado) ───────────────────────
create function pg_temp.unir(a text, b text, u text default null) returns text language plpgsql as $f$   -- u null = script (sistema)
begin
  if u is not null then perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(u), 'role', 'authenticated')::text, true); end if;
  update public.suppliers set is_active = false, fusionado_en = pg_temp.k(b) where id = pg_temp.k(a);
  perform set_config('request.jwt.claims', '', true);
  return pg_temp.vig(a) || '>' || pg_temp.vig(b);
end $f$;
create function pg_temp.vig(s text) returns text language sql as $f$   -- la marca vigente: «si:30», «no» (sacada) o «-» (sin decisión)
  select coalesce((select case when m.activo then 'si:' || m.dias else 'no' end from public.proveedor_sin_factura_fisica m
                    where m.supplier_id = pg_temp.k(s) and m.vigente), '-') $f$;
create function pg_temp.bit(s text) returns text language sql as $f$   -- lo último de la bitácora sobre la marca, con quién
  select b.antes || ' → ' || b.despues || ' · ' || b.rol || coalesce(' ' || (select k from _k308 where id = b.por), '')
    from public.suppliers_bitacora b where b.supplier_id = pg_temp.k(s) and b.columna = 'sin_factura_fisica' order by b.id desc limit 1 $f$;
select pg_temp.prov('U' || n, 20 + n) from generate_series(1, 22) n;
-- los que quedan: U2 con una factura de 2 días (todavía no avisa) · U10 con una de 3 días (avisa justo hoy) · U12 con una de 2 y otra de
-- 5 días que ya tiene pago unido (no avisa) · U14 con una de 5 días en «Más tarde» · U22, 2 días
select pg_temp.fe('G2', 22, 2, 26000), pg_temp.fe('G10', 30, 3, 27000), pg_temp.fe('G12', 32, 5, 28000), pg_temp.fe('G14', 34, 5, 29000);
insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota)
values ('00000000-0000-4000-8307-0000000000d1', pg_temp.k('G12'), 'p308a', pg_temp.k('OW'), 'owner', 'prueba 308');
select pg_temp.como(pg_temp.k('MA'), format('public.fe_suelta_posponer(%L::uuid)', pg_temp.k('G14')));
select pg_temp.marcar('OW', 'U' || n, true, d) from (values (1, 20), (3, 20), (4, 45), (5, 60), (6, 90), (8, 15), (9, 20), (11, 20), (13, 20),
  (15, 20), (17, 20), (18, 45), (19, 20)) x(n, d);
select pg_temp.marcar('OW', 'U6', false);
-- todas las uniones en una función: así las mutaciones las repiten (cada corrida se deshace)
create function pg_temp.uniones() returns text language sql as $f$
  select concat_ws(' ', pg_temp.unir('U1', 'U2'), pg_temp.unir('U3', 'U4'), pg_temp.unir('U5', 'U6'), pg_temp.unir('U7', 'U8'), pg_temp.unir('U9', 'U10'),
                   pg_temp.unir('U11', 'U12'), pg_temp.unir('U13', 'U14'), pg_temp.unir('U15', 'U16', 'CO'), pg_temp.unir('U17', 'U18', 'CO'),
                   pg_temp.unir('U19', 'U20', 'OW')) $f$;
create function pg_temp.probar_uniones() returns text language plpgsql as $f$
begin
  begin raise exception '%', pg_temp.uniones(); exception when others then return sqlerrm; end;
end $f$;
create function pg_temp.esperado() returns text language sql as $f$
  select '->si:20 ->si:20 si:60>no ->si:15 si:20>- ->si:20 si:20>- si:20>- si:20>si:45 ->si:20'::text $f$;
select pg_temp.mutar('m9 la unión pierde la marca', 'public._sin_factura_fisica_union()', 'values (v_dest, true, v_dias', 'values (v_dest, false, v_dias', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
select pg_temp.mutar('m10 con las dos marcas queda el plazo más largo', 'public._sin_factura_fisica_union()', 'least(v_a.dias, v_b.dias)', 'greatest(v_a.dias, v_b.dias)', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
select pg_temp.mutar('m11 la unión pisa la marca que el dueño sacó', 'public._sin_factura_fisica_union()', 'elsif v_b.id is not null and not v_b.activo then', 'elsif false then', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
select pg_temp.mutar('m12 pasa aunque el que queda ya avise', 'public._sin_factura_fisica_union()', E'v_n > 0 then\n      v_no', E'false then\n      v_no', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
select pg_temp.mutar('m13 avisa recién con dos (el límite)', 'public._sin_factura_fisica_union()', E'v_n > 0 then\n      v_no', E'v_n > 1 then\n      v_no', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
select pg_temp.mutar('m14 cuenta desde más de 3 días', 'public._sin_factura_fisica_union()', 'x.supplier_id = v_dest', 'x.supplier_id = v_dest and x.dias > 3', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
select pg_temp.mutar('m15 no pasa nunca', 'public._sin_factura_fisica_union()', E'v_n > 0 then\n      v_no', E'true then\n      v_no', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
select pg_temp.mutar('m16 ignora lo pospuesto', 'public._sin_factura_fisica_union()', 'x.supplier_id = v_dest', 'x.supplier_id = v_dest and public._fe_suelta_pospuesta(x.comprobante_id) is null', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
select pg_temp.mutar('m17 el contador mueve la marca', 'public._sin_factura_fisica_union()', 'v_rol not in (''owner'', ''sistema'')', 'false', $$pg_temp.probar_uniones() = pg_temp.esperado()$$);
create function pg_temp.unio_quien() returns text language plpgsql as $f$
declare v text := pg_temp.unir('U1', 'U2');
begin return (select m.rol || coalesce(m.por::text, '') from public.proveedor_sin_factura_fisica m where m.supplier_id = pg_temp.k('U2') and m.vigente); end $f$;
select pg_temp.mutar('m18 la fila queda a nombre de quien había marcado', 'public._sin_factura_fisica_union()', 'v_dias, auth.uid(), v_rol', 'v_dias, v_a.por, v_a.rol', $$pg_temp.unio_quien() = 'sistema'$$);
select pg_temp.r('U1 las uniones, en seco y de verdad: 1 pasa (la de 2 días no avisa) · 2 el plazo más corto · 3 sacada, sigue sin marca · 4 conserva la suya · 5 NO pasa (3 días: ya avisa) · 6 pasa (la vieja tiene pago) · 7 NO pasa (en «Más tarde») · 8 y 9 el contador no mueve nada · 10 el dueño',
  a = pg_temp.esperado() and b = a, b) from pg_temp.probar_uniones() a, lateral (select pg_temp.uniones() b where a is not null) z;
select pg_temp.r('U2 la que ya avisaba (U10) sigue avisando', (pg_temp.abiertas() || ',') ~ ',G10,');
select pg_temp.r('U3 la bitácora dice por qué no pasó', pg_temp.bit('U10') = 'no → no · no pasó la marca al unir: 1 factura ya avisa · sistema'
  and pg_temp.bit('U6') = 'no → no · no pasó la marca al unir: el dueño se la había sacado · sistema'
  and pg_temp.bit('U16') = 'no → no · no pasó la marca al unir: la pone solo el dueño · contador CO'
  and pg_temp.bit('U18') = 'si · 45 días → si · 45 días · no pasó la marca al unir: la pone solo el dueño · contador CO', concat_ws(' | ', pg_temp.bit('U10'), pg_temp.bit('U6'), pg_temp.bit('U16'), pg_temp.bit('U18')));
select pg_temp.r('U4 cuando pasa, queda en los dos y a nombre de quien unió (script = sistema, sin persona)',
  pg_temp.bit('U1') = 'si · 20 días → no · unido a otro proveedor · sistema' and pg_temp.bit('U4') = 'si · 45 días → si · 20 días · al unir proveedores · sistema'
  and pg_temp.bit('U20') = 'no → si · 20 días · al unir proveedores · owner OW'
  and (select m.por is null and m.rol = 'sistema' from public.proveedor_sin_factura_fisica m where m.supplier_id = pg_temp.k('U2') and m.vigente)
  and (select m.por = pg_temp.k('OW') and m.rol = 'owner' from public.proveedor_sin_factura_fisica m where m.supplier_id = pg_temp.k('U20') and m.vigente));
select pg_temp.r('U5 la función del disparador no se puede llamar desde la app', not has_function_privilege('authenticated', 'public._sin_factura_fisica_union()', 'execute')
  and not has_function_privilege('anon', 'public._sin_factura_fisica_union()', 'execute'));
update public.suppliers set fusionado_en = null where id = pg_temp.k('U1');
select pg_temp.r('U6 deshacer la unión no mueve marcas: queda en el que la recibió', pg_temp.vig('U1') || '>' || pg_temp.vig('U2') = '->si:20');
-- ── al revés: la marca del que queda no apaga avisos del absorbido ─────────────────────────────────────────────────────
-- W1 (10 días) → W2 (45): frena · W3 (2 días) → W4 (45): une · W5 (45 días justos) → W6 (45): une, sigue avisando · W7 (marca 20, 25
-- días) → W8 (45): con el contador frena, con el dueño queda en 20 y une · W9 (10 días) → W10 (marca de la 272): frena · W11 (10
-- días) → W12, sin marcas: une como siempre · con el script: W13 (10 días) → W14 (45, sin cédula) y W15 (marca 20, 5 días) → W16 (sin cédula)
select pg_temp.prov('W' || n, 60 + n) from generate_series(1, 16) n;
update public.suppliers set cedula = null where id in (pg_temp.k('W14'), pg_temp.k('W16'));
select pg_temp.fe('H' || e, 60 + e, d, 1000) from (values (1, 10), (3, 2), (5, 45), (7, 25), (9, 10), (11, 10), (13, 10), (15, 5)) x(e, d);
select pg_temp.marcar('OW', 'W' || n, true, d) from (values (2, 45), (4, 45), (6, 45), (7, 20), (8, 45), (14, 45), (15, 20)) x(n, d);
insert into public.proveedor_fe_pendiente_marca (supplier_id, activo, por, rol) values (pg_temp.k('W10'), true, pg_temp.k('OW'), 'owner');
create function pg_temp.foto(a text, b text) returns text language sql as $f$   -- todo lo que una unión podría cambiar
  select md5((select string_agg(s::text, '' order by s.id) from public.suppliers s where s.id in (pg_temp.k(a), pg_temp.k(b)))
    || (select coalesce(string_agg(m::text, '' order by m.id), '') from public.proveedor_sin_factura_fisica m)
    || (select count(*) from public.suppliers_bitacora) || (select string_agg(e::text, '' order by e.cedula) from public.fe_emisor_proveedor e)) $f$;
create function pg_temp.fallo(p_err text, p_igual boolean) returns text language sql as $f$   -- «CODIGO n igual»
  select concat_ws(' ', split_part(p_err, ':', 1), substring(p_err from 'dejarían de avisar: ([0-9]+)'), case when p_igual then 'igual' else 'CAMBIÓ' end) $f$;
create function pg_temp.unir2(a text, b text, u text default null) returns text language plpgsql as $f$
declare v_f text := pg_temp.foto(a, b); v text;
begin
  begin return pg_temp.unir(a, b, u); exception when others then v := sqlerrm; end;
  return pg_temp.fallo(v, pg_temp.foto(a, b) = v_f);
end $f$;
create temp table _unir (t text) on commit drop;
insert into _unir values (
-- @@UNIR@@
);
create function pg_temp.script(a text, b text, p_modo text default 'bien') returns text language plpgsql as $f$   -- el script de verdad; «invertido» = [3] antes de [2]
declare v_f text := pg_temp.foto(a, b); v text; p2 int; p3 int; p4 int;
  t text := (select replace(replace(x.t, '00000000-0000-0000-0000-00000000000a', pg_temp.k(a)::text), '00000000-0000-0000-0000-00000000000b', pg_temp.k(b)::text) from _unir x);
begin
  p2 := position('-- [2]' in t); p3 := position('-- [3]' in t); p4 := position('-- [4]' in t);
  if p2 = 0 or p3 < p2 or p4 < p3 then return 'el script no tiene los pasos en orden'; end if;
  if p_modo <> 'bien' then t := left(t, p2 - 1) || substr(t, p3, p4 - p3) || substr(t, p2, p3 - p2) || substr(t, p4); end if;
  if p_modo = 'sin_cinturon' then t := replace(t, 'if v_n > 0 then', 'if false then'); end if;
  begin execute t; return pg_temp.vig(a) || '>' || pg_temp.vig(b); exception when others then v := sqlerrm; end;
  return pg_temp.fallo(v, pg_temp.foto(a, b) = v_f);
end $f$;
create function pg_temp.reves() returns text language sql as $f$
  select concat_ws(' | ', pg_temp.unir2('W1', 'W2'), pg_temp.unir2('W3', 'W4'), pg_temp.unir2('W5', 'W6'), pg_temp.unir2('W7', 'W8', 'CO'),
    pg_temp.unir2('W7', 'W8', 'OW'), pg_temp.unir2('W9', 'W10'), pg_temp.unir2('W11', 'W12')) $f$;
create function pg_temp.probar_reves() returns text language plpgsql as $f$
begin
  begin raise exception '%', pg_temp.reves(); exception when others then return sqlerrm; end;
end $f$;
create function pg_temp.esperado2() returns text language sql as $f$
  select 'UNION_APAGA_AVISOS 1 igual | ->si:45 | ->si:45 | UNION_APAGA_AVISOS 1 igual | ->si:20 | UNION_APAGA_AVISOS 1 igual | ->-'::text $f$;
select pg_temp.mutar('m19 no frena', 'public._sin_factura_fisica_union()', E'v_n > 0 then\n      raise', E'false then\n      raise', $$pg_temp.probar_reves() = pg_temp.esperado2()$$);
select pg_temp.mutar('m20 frena también la que justo llega al plazo', 'public._sin_factura_fisica_union()', 'x.dias < v_fin', 'x.dias <= v_fin', $$pg_temp.probar_reves() = pg_temp.esperado2()$$);
select pg_temp.mutar('m21 no mira la marca de la 272', 'public._sin_factura_fisica_union()', 'v_272 := exists', 'v_272 := false and exists', $$pg_temp.probar_reves() = pg_temp.esperado2()$$);
select pg_temp.mutar('m22 con el contador cuenta como si la marca pasara', 'public._sin_factura_fisica_union()', 'v_a.id is not null and v_no is null then least', 'v_a.id is not null then least', $$pg_temp.probar_reves() = pg_temp.esperado2()$$);
create function pg_temp.sin_cinturon() returns text language plpgsql as $f$   -- une y calla la factura: se deshace
begin
  begin raise exception '%', pg_temp.script('W13', 'W14', 'sin_cinturon') || ' ' || (select count(*) from public._fe_sueltas_avisan() x where x.comprobante_id = pg_temp.k('H13'));
  exception when others then return sqlerrm; end;
end $f$;
insert into _m308 select 'm23 el script invertido sin el cinturón', pg_temp.sin_cinturon() = '->si:45 0';
-- sin dueño activo: se le hace buscar un rol que nadie tiene (la base no deja apagar al último dueño, SEC-01)
create function pg_temp.sin_dueno() returns text language plpgsql as $f$
begin
  begin
    execute replace(pg_get_functiondef('public._fe_sueltas_avisan()'::regprocedure), 'p.role::text = ''owner''', 'p.role::text = ''nadie''');
    raise exception '%', concat_ws(' | ', pg_temp.unir2('W3', 'W4'), pg_temp.unir2('W11', 'W12'), pg_temp.script('W15', 'W16'));
  exception when others then return sqlerrm; end;
end $f$;
select pg_temp.r('V1 sin ningún dueño activo: mensaje propio y nada cambia; una unión sin marcas no lo necesita', x = 'SIN_DUENO igual | ->- | SIN_DUENO igual', x) from pg_temp.sin_dueno() x;
select pg_temp.r('V3 al revés, en seco y de verdad: 1 frena · 2 une (2 días: no avisa) · 3 une (45 justos: sigue avisando) · 4 con el contador frena · 5 con el dueño queda el corto y une · 6 272: frena · 7 sin marcas: une',
  a = pg_temp.esperado2() and b = a, b) from pg_temp.probar_reves() a, lateral (select pg_temp.reves() b where a is not null) z;
create temp table _v4 on commit drop as select pg_temp.script('W13', 'W14', 'invertido') i, pg_temp.script('W13', 'W14') x, pg_temp.script('W15', 'W16') y;
select pg_temp.r('V2 script invertido (la cédula antes que la unión): el disparador no lo ve; el cinturón aborta y no queda nada', i = 'UNIR 1 igual', i) from _v4;
select pg_temp.r('V4 script en orden: con un aviso frena el disparador; sin avisos une, mueve la cédula y la marca pasa', x = 'UNION_APAGA_AVISOS 1 igual' and y = '->si:20'
  and (select s.cedula is null and not s.is_active from public.suppliers s where s.id = pg_temp.k('W15'))
  and (select s.cedula = pg_temp.ced(75) from public.suppliers s where s.id = pg_temp.k('W16')), concat_ws(' | ', x, y)) from _v4;
-- ── el script y lo que deja de avisar con razón (ronda 4) ──────────────────────────────────────────────────────────────
-- X1 → X2, con foto y pago del mismo monto: queda conciliada, une · X3 → X4, con dos fotos que calzan: por revisar, une. Los demás A ya
-- estaban de baja (sus facturas avisan como «no conocemos al emisor»): X5 (10 días) → X6 (marca 45): aborta · X7 (dos de 10 días, una
-- calza con foto y pago) → X8 (marca 45): aborta y cuenta 1, en orden e invertido · X9 (1 día) → X10: une · X11 (1 día) → X12 (marca
-- 45): aborta · X13 (3 días) → X14: une y sigue avisando · X15 (10 días, de servicio) → X16: aborta y dice que es por el servicio ·
-- X17 (1 día, de servicio) → X18: aborta igual (un servicio por confirmar no vuelve a avisar a los 3 días)
select pg_temp.prov('X' || n, 76 + n) from generate_series(1, 18) n;
update public.suppliers set cedula = null where id in (select pg_temp.k('X' || n * 2) from generate_series(1, 9) n);
update public.suppliers set is_active = false where id in (select pg_temp.k('X' || n) from unnest(array[5, 7, 9, 11, 13, 15, 17]) n);
select pg_temp.fe(k, 76 + e, d, t) from (values ('J1', 1, 10, 5001), ('J3', 3, 5, 5003), ('J5', 5, 10, 5005), ('J7', 7, 10, 5007), ('J7b', 7, 10, 7007),
  ('J9', 9, 1, 5009), ('J11', 11, 1, 5011), ('J13', 13, 3, 5013), ('J15', 15, 10, 5015), ('J17', 17, 1, 5017)) x(k, e, d, t);
insert into public.fe_lineas (comprobante_id, numero_linea, cabys, detalle, cantidad, unidad, precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
values (pg_temp.k('J15'), 1, '8300000000000', 'Servicio de prueba 308', 1, 'Sp', 5015, 5015, 5015, 0, 5015),
       (pg_temp.k('J17'), 1, '8300000000000', 'Servicio de prueba 308 (1 día)', 1, 'Sp', 5017, 5017, 5017, 0, 5017);
select pg_temp.marcar('OW', 'X' || n, true, 45) from unnest(array[6, 8, 12]) n;
create function pg_temp.recepcion(n integer, prov text, dias integer, total numeric) returns void language plpgsql as $f$   -- pago a `prov` con su foto
declare i uuid := ('00000000-0000-4000-8307-00000000e' || lpad(n::text, 3, '0'))::uuid;
begin
  insert into public.cash_movements (id, created_by, movement_type, amount_crc, description, status, location_id, supplier_id)
  values (i, pg_temp.k('OW'), 'egreso_mercaderia', total, 'Pago de prueba 308', 'aprobado', 'p308a', pg_temp.k(prov));
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-308/' || n || '.jpg', md5('foto-308-' || n), 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', total), 'procesado', i, now() - make_interval(days => dias));
end $f$;
select pg_temp.recepcion(1, 'X2', 10, 5001), pg_temp.recepcion(2, 'X4', 5, 5003), pg_temp.recepcion(3, 'X4', 5, 5003), pg_temp.recepcion(4, 'X8', 10, 5007);
create function pg_temp.avisan() returns text language sql as $f$   -- las J que avisan, y en qué quedaron la conciliada y la de revisar
  select concat_ws(' ', (select string_agg(k.k, ',' order by k.k collate "C") from public._fe_sueltas_avisan() x join _k308 k on k.id = x.comprobante_id where k.k ~ '^J'),
    (select string_agg(x ->> 'estado', ',' order by x ->> 'total') from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), 'public.fe_conciliacion(null, 120)') -> 'comprobantes') x
      where (x ->> 'id')::uuid in (pg_temp.k('J1'), pg_temp.k('J3')))) $f$;
create function pg_temp.casos4() returns text language sql as $f$
  select concat_ws(' | ', pg_temp.avisan(), pg_temp.script('X1', 'X2'), pg_temp.script('X3', 'X4'), pg_temp.script('X5', 'X6'), pg_temp.script('X7', 'X8'), pg_temp.script('X7', 'X8', 'invertido'),
    pg_temp.script('X9', 'X10'), pg_temp.script('X11', 'X12'), pg_temp.script('X13', 'X14'), pg_temp.script('X15', 'X16'), pg_temp.script('X17', 'X18'), pg_temp.avisan()) $f$;
create function pg_temp.probar4() returns text language plpgsql as $f$
begin
  begin raise exception '%', pg_temp.casos4(); exception when others then return sqlerrm; end;
end $f$;
create function pg_temp.esperado4() returns text language sql as $f$
  select 'J1,J11,J13,J15,J17,J3,J5,J7,J7b,J9 espera_recepcion,espera_recepcion | ->- | ->- | UNIR 1 igual | UNIR 1 igual | UNIR 1 igual | ->- | UNIR 1 igual | ->- | UNIR 1 igual | UNIR 1 igual | J11,J13,J15,J17,J5,J7,J7b conciliada,para_revisar'::text $f$;
create function pg_temp.mutar_script(p_nombre text, p_de text, p_a text) returns void language plpgsql as $f$
declare v text;
begin
  if pg_temp.probar4() is distinct from pg_temp.esperado4() then insert into _m308 values (p_nombre || ' (sin mutar ya no se cumple)', false); return; end if;
  begin
    if (select position(p_de in t) from _unir) = 0 then raise exception 'ancla no encontrada'; end if;
    update _unir set t = replace(t, p_de, p_a);
    v := pg_temp.probar4();
    raise exception '%', case when v = pg_temp.esperado4() then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m308 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 90) || ')' end, sqlerrm = 'MUT:cae');
  end;
end $f$;
select pg_temp.mutar_script('m24 cuenta también las resueltas', 'c.estado in (''espera_recepcion'', ''fe_sin_recepcion'', ''servicio_por_confirmar'')', 'true');
select pg_temp.mutar_script('m25 la recepción por revisar cuenta como perdida', 'c.estado in (''espera_recepcion'', ''fe_sin_recepcion'', ''servicio_por_confirmar'')', 'c.estado <> ''conciliada''');
select pg_temp.mutar_script('m26 la de 1 día frena aunque no haya marca', '(c.dias >= 3 or c.marca)', 'true');
select pg_temp.mutar_script('m27 la de 1 día no frena aunque la calle la marca', '(c.dias >= 3 or c.marca)', 'c.dias >= 3');
select pg_temp.mutar_script('m28 no mira el servicio por confirmar', ', ''servicio_por_confirmar'') and', ') and');
select pg_temp.mutar_script('m29 sin el cinturón', 'if v_n > 0 then', 'if false then');
select pg_temp.mutar_script('m30 el servicio de 1 día se pierde', ' or c.estado = ''servicio_por_confirmar''', '');
select pg_temp.r('Y1 conciliada une · por revisar une · callada por la marca aborta · mezcla aborta y cuenta 1, en orden e invertida · de baja con 1 día une · con marca aborta · 3 días une y avisa · servicio aborta, también el de 1 día',
  a = pg_temp.esperado4() and b = a, b) from pg_temp.probar4() a, lateral (select pg_temp.casos4() b where a is not null) z;
create function pg_temp.motivo(a text, b text) returns text language plpgsql as $f$   -- el motivo que da el script, tal cual
begin
  execute (select replace(replace(x.t, '00000000-0000-0000-0000-00000000000a', pg_temp.k(a)::text), '00000000-0000-0000-0000-00000000000b', pg_temp.k(b)::text) from _unir x);
  return 'unió';
exception when others then return substring(sqlerrm from 'Motivo: (.*)$'); end $f$;
select pg_temp.r('Y2 el mensaje dice la causa verdadera', x ~ '^1 por la marca del que queda: [^·]*$' and y ~ '^1 quedarían como servicio por confirmar[^·]*$', concat_ws(' | ', x, y))
  from (select pg_temp.motivo('X5', 'X6') x, pg_temp.motivo('X15', 'X16') y) z;
select pg_temp.r('S2 ninguna de estas pruebas (tampoco las uniones) tocó cash_movements (I5)', (select md5(coalesce(string_agg(md5(to_jsonb(m)::text), '' order by m.id), '')) from public.cash_movements m
  where m.id::text not like '00000000-0000-4000-8307-00000000e%') = (select h from _cm0));

-- ── vuelta atrás ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@308R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: las tres funciones vuelven al md5 de la 274, sin la función de marcar; la tabla queda sin acceso',
  (select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname collate "C") from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('_fe_sueltas_calc', 'fe_sueltas', 'fe_sueltas_resumen'))
  = '0a1045dc498a8ecf323a0b8df7ea8931,350c50a28f288b91921883fcc079f3dc,71a668651dd096b67fa21a9e426c1aa4'
  and to_regprocedure('public.proveedor_sin_factura_fisica_marcar(uuid,boolean,integer,text)') is null
  and to_regprocedure('public._sin_factura_fisica_union()') is null and to_regprocedure('public._fe_sueltas_avisan()') is null
  and not exists (select 1 from pg_trigger t where t.tgname = 'trg_sin_factura_fisica_union')
  and to_regclass('public.proveedor_sin_factura_fisica') is not null
  and not has_table_privilege('authenticated', 'public.proveedor_sin_factura_fisica', 'select'));
select pg_temp.r('R2 después del rollback F1 y las de S2 vuelven a avisar a los 3 días', position('F1' in pg_temp.abiertas()) > 0
  and pg_temp.resumen('OW') ? 'sin_pago' is false);

create temp table _marcas as select md5(string_agg(md5(m::text), '' order by m.id)) h, count(*) n from public.proveedor_sin_factura_fisica m;
do $ap$ begin execute (select t from _mig); end $ap$;
select pg_temp.r('R3 reaplicar la 308 después del rollback anda y no pierde ninguna marca', (select c.h = md5(string_agg(md5(m::text), '' order by m.id)) and c.n = count(*)
  from _marcas c, public.proveedor_sin_factura_fisica m group by c.h, c.n) and pg_temp.vig('S2') = 'si:30'
  and pg_temp.err(pg_temp.marcar('MA', 'S1', true)) = '42501' and pg_temp.marcar('OW', 'S1', true, 20) ->> 'resultado' = 'marcado');

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 400) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r308;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m308;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 51 or v_mut_mal > 0 then
    raise exception '308-FALLAN: pasaron % de % (esperados 51) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '308-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
rollback;
