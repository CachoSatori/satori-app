-- 288_pruebas · Facturas sueltas, fase 2 (deshacer desde el Cruce).
-- STAGING (con la 274 aplicada) en UNA transacción descartada: arma datos ficticios, aplica la 288, corre los casos, cada
-- MUTACIÓN (función rota a propósito en una subtransacción que se deshace), mide P2, aplica el rollback y termina en un
-- error que descarta todo. Nunca prod. Se arma con scripts/sql/288_pruebas.py. Resultado: «288-OK …» o «288-FALLAN …».
--
-- MARCADORES: «-- @@288@@» → cuerpo de la 288 sin begin/commit; «-- @@288R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p288a y p288b. OW owner (el primero activo) · CO contador · MA manager A · MB manager B ·
-- CA cajero A. Proveedor S1 (vinculado). Emisor 9 sin proveedor ni destino (caso «emisor»).
begin;
create temp table _r288 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r288 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k288 (k text primary key, id uuid) on commit drop;
grant select on _k288 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k288 where k = p_k $f$;
create sequence pg_temp.s288 start 100;
insert into _k288 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8288-0000000000c0'), ('MA', '00000000-0000-4000-8288-0000000000ba'),
  ('MB', '00000000-0000-4000-8288-0000000000bb'), ('CA', '00000000-0000-4000-8288-0000000000ca');
insert into public.locations (id, name) values ('p288a', 'Local Ficticio A'), ('p288b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k288 where k in ('CO', 'MA', 'MB', 'CA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('CA', 'cajero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p288a', true), (pg_temp.k('MB'), 'p288b', true), (pg_temp.k('CA'), 'p288a', true);
update public.fe_ajustes set sueltas_desde = (now() at time zone 'America/Costa_Rica')::date - 14 where id;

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
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000288' || lpad(n::text, 2, '0') $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '191226' || '310100028800' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 17) % 100000000)::text, 8, '0') $$;
create function pg_temp.prov(k text, n integer) returns void language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8288-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) values (i, 'Proveedor de prueba 288-' || n, pg_temp.ced(n));
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(n), i, true, now())
    on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  insert into _k288 values (k, i);
end $$;
create function pg_temp.fe(k text, emisor integer, dias integer, total numeric, loc text default 'p288a') returns uuid language plpgsql as $$
declare i uuid; n integer := nextval('pg_temp.s288');
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, condicion_venta, plazo_credito, total_venta_neta, total_impuesto,
                                      total_comprobante, ref_clave, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), now() - make_interval(days => dias), pg_temp.ced(emisor),
          'Emisor de prueba 288-' || emisor, 'CRC', 1, '02', '30', total, 0, total, null, 'prueba-288/' || n || '.xml',
          md5('288-' || n) || md5('288b-' || n), 'ok', null, 'prueba-288', now() - make_interval(days => dias))
  returning id into i;
  insert into _k288 as t values (k, i) on conflict on constraint _k288_pkey do update set id = excluded.id;
  return i;
end $$;

select pg_temp.prov('S1', 1);
select pg_temp.fe('A1', 1, 5, 11000);     -- sin_foto: descartar en sueltas, deshacer en el Cruce (owner)
select pg_temp.fe('A2', 1, 2, 12000);     -- 2 días: no está suelta
select pg_temp.fe('A3', 1, 6, 13000);     -- sin_foto: descartar en sueltas, deshacer en el Cruce (manager)
select pg_temp.fe('A4', 1, 7, 14000);     -- sin_foto: descartar y deshacer DESDE sueltas (bitácora una vez)
select pg_temp.fe('A5', 1, 8, 15000);     -- sin_foto: descartada y deshecha en el Cruce sin pasar por sueltas
select pg_temp.fe('A6', 1, 4, 16000);     -- sin_foto: para «Más tarde»
select pg_temp.fe('E1', 9, 0, 30000);     -- emisor
select pg_temp.fe('E2', 9, 1, 31000);     -- emisor
select pg_temp.fe('B1', 1, 5, 50000, 'p288b');
create temp table _cm0 on commit drop as select md5(coalesce(string_agg(md5(to_jsonb(m)::text), '' order by m.id), '')) as h from public.cash_movements m;

-- @@288@@   (aquí va el cuerpo de la 288 sin begin/commit)

-- ayudas
create function pg_temp.lista(u text, loc text default 'p288a') returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(u), format('public.fe_sueltas(%L)', loc)) $f$;
create function pg_temp.esta(fe text, u text default 'OW') returns boolean language sql as $f$
  select exists (select 1 from jsonb_array_elements(coalesce(pg_temp.lista(u) -> 'abiertas', '[]')) x where x ->> 'id' = pg_temp.k(fe)::text) $f$;
create function pg_temp.resuelta(fe text, u text default 'OW') returns jsonb language sql as $f$
  select x from jsonb_array_elements(coalesce(pg_temp.lista(u) -> 'resueltas', '[]')) x where x ->> 'id' = pg_temp.k(fe)::text $f$;
create function pg_temp.descar(u text, fe text, motivo text, nota text default null) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(u), format('public.fe_suelta_descartar(%L, %L, %L)', pg_temp.k(fe), motivo, nota)) $f$;
create function pg_temp.desh(u text, decision text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(u), format('public.fe_suelta_deshacer(%L)', decision)) $f$;
create function pg_temp.cruce_desh(u text, fe text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(u), format('public.fe_cruce_deshacer(%L, %L)', pg_temp.k(fe), 'deshecho en el Cruce (prueba)')) $f$;
create function pg_temp.estado(u text, fe text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(u), format('public.fe_suelta_estado(%L)', pg_temp.k(fe))) $f$;
create function pg_temp.dec(p_id text) returns public.fe_aviso_suelta language sql as $f$ select a.* from public.fe_aviso_suelta a where a.id = p_id::uuid $f$;
create function pg_temp.bit_desh(p_id text) returns bigint language sql as $f$
  select count(*) from public.fe_aviso_suelta_bitacora b where b.decision_id = p_id::uuid and b.accion = 'deshacer' $f$;
create function pg_temp.bit_nota(p_id text) returns text language sql as $f$
  select string_agg(coalesce(b.nota, '∅') || '/' || b.rol || '/' || b.por, ',') from public.fe_aviso_suelta_bitacora b where b.decision_id = p_id::uuid and b.accion = 'deshacer' $f$;

-- ── chequeos reutilizables (casos y mutaciones usan los mismos) ──────────────────────────────────────────────────────
-- deshecho en el Cruce por `u` → la decisión queda «deshecha» por `u`, UN renglón de bitácora con la nota del Cruce, la
-- factura vuelve y «Deshacer» desde sueltas responde ya_estaba
create function pg_temp.chk_cruce(fe text, u text, rol text, quien_descarta text default null) returns boolean language plpgsql as $f$
declare r jsonb; d text; c jsonb; v public.fe_aviso_suelta; ok boolean;
begin
  r := pg_temp.descar(coalesce(quien_descarta, u), fe, 'repetida'); d := r ->> 'decision_id';
  if d is null then return false; end if;
  c := pg_temp.cruce_desh(u, fe);
  v := pg_temp.dec(d);
  ok := c ->> 'resultado' = 'deshecha' and v.vigente is false and v.baja = 'deshecha' and v.deshecha_por = pg_temp.k(u)
        and v.deshecha_en is not null and pg_temp.bit_desh(d) = 1
        and pg_temp.bit_nota(d) = 'Deshecho en el Cruce de compras/' || rol || '/' || pg_temp.k(u)
        and pg_temp.esta(fe) and pg_temp.resuelta(fe) is null
        and (pg_temp.desh(u, d)) ->> 'resultado' = 'ya_estaba' and pg_temp.bit_desh(d) = 1;
  return ok;
end $f$;
-- emisor: el contador lo descarta en sueltas; el dueño quita la marca en «Emisores sin proveedor»
create function pg_temp.chk_emisor() returns boolean language plpgsql as $f$
declare r jsonb; d text; v public.fe_aviso_suelta;
begin
  r := pg_temp.descar('CO', 'E1', 'no_es_nuestra'); d := r ->> 'decision_id';
  if d is null or pg_temp.esta('E2') then return false; end if;
  perform pg_temp.como(pg_temp.k('OW'), format('public.fe_emisor_destino_quitar(%L, %L)', pg_temp.ced(9), 'quitada en Emisores (prueba)'));
  v := pg_temp.dec(d);
  return v.vigente is false and v.baja = 'deshecha' and v.deshecha_por = pg_temp.k('OW') and pg_temp.bit_desh(d) = 1
     and pg_temp.bit_nota(d) = 'Marca «no es proveedor» quitada en Emisores sin proveedor/owner/' || pg_temp.k('OW')
     and pg_temp.esta('E1') and pg_temp.esta('E2');
end $f$;
-- deshacer DESDE sueltas: una sola baja y un solo renglón «deshacer» (sin nota del Cruce); el cruce queda deshecho
create function pg_temp.chk_desde_sueltas() returns boolean language plpgsql as $f$
declare r jsonb; d text; r2 jsonb; v public.fe_aviso_suelta; v_cr bigint;
begin
  r := pg_temp.descar('MA', 'A4', 'no_es_nuestra'); d := r ->> 'decision_id';
  select id into v_cr from public.fe_cruces where comprobante_id = pg_temp.k('A4') and vigente;
  r2 := pg_temp.desh('MA', d);
  v := pg_temp.dec(d);
  return r2 ->> 'resultado' = 'deshecha' and v.baja = 'deshecha' and v.deshecha_por = pg_temp.k('MA')
     and pg_temp.bit_desh(d) = 1 and pg_temp.bit_nota(d) = '∅/manager/' || pg_temp.k('MA')
     and not (select vigente from public.fe_cruces where id = v_cr) and pg_temp.esta('A4');
end $f$;
create function pg_temp.chk_emisor_desde_sueltas() returns boolean language plpgsql as $f$
declare r jsonb; d text; r2 jsonb;
begin
  r := pg_temp.descar('CO', 'E1', 'personal'); d := r ->> 'decision_id';
  r2 := pg_temp.desh('OW', d);
  return r2 ->> 'resultado' = 'deshecha' and pg_temp.bit_desh(d) = 1 and pg_temp.bit_nota(d) = '∅/owner/' || pg_temp.k('OW')
     and not exists (select 1 from public.fe_emisor_destino where cedula = pg_temp.ced(9) and vigente) and pg_temp.esta('E1');
end $f$;
create function pg_temp.chk_estado() returns boolean language plpgsql as $f$
declare e1 jsonb; e2 jsonb; e3 jsonb; r jsonb; ok boolean;
begin
  e1 := pg_temp.estado('MA', 'A6'); e2 := pg_temp.estado('OW', 'A2'); e3 := pg_temp.estado('CO', 'E2');
  ok := (e1 ->> 'suelta')::boolean and e1 ->> 'caso' = 'sin_foto' and (e2 ->> 'suelta')::boolean is false
        and (e3 ->> 'suelta')::boolean and e3 ->> 'caso' = 'emisor';
  r := pg_temp.como(pg_temp.k('MA'), format('public.fe_suelta_posponer(%L)', pg_temp.k('A6')));
  e1 := pg_temp.estado('MA', 'A6');
  ok := ok and (e1 ->> 'suelta')::boolean is false and (e1 ->> 'pospuesta_hasta')::date = (now() at time zone 'America/Costa_Rica')::date + 3;
  perform pg_temp.desh('MA', r ->> 'decision_id');
  return ok and ((pg_temp.estado('MA', 'A6')) ->> 'suelta')::boolean;
end $f$;
create function pg_temp.chk_estado_permisos() returns boolean language sql as $f$
  select pg_temp.err(pg_temp.estado('MB', 'A6')) = '42501' and pg_temp.err(pg_temp.estado('CA', 'A6')) = '42501'
     and pg_temp.err(pg_temp.como(null, format('public.fe_suelta_estado(%L)', pg_temp.k('A6')))) = '42501'
     and ((pg_temp.estado('MB', 'B1')) ->> 'suelta')::boolean
     -- el chequeo de ROL va antes que todo lo demás: el cajero (que sí tiene local) choca con él, no con el del local;
     -- con una factura que no existe sería 22023 sin el chequeo de rol (m7 lo rompe y esto cae)
     and (pg_temp.estado('CA', 'A6')) ->> 'error' like '42501:Lo ven el dueño%'
     and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.fe_suelta_estado(%L)', '00000000-0000-4000-8288-ffffffffffff'))) = '42501'
     and pg_temp.err(pg_temp.como(null, format('public.fe_suelta_estado(%L)', '00000000-0000-4000-8288-ffffffffffff'))) = '42501' $f$;

-- ── casos ────────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('T01 sin_foto descartada en sueltas y deshecha en el Cruce por el dueño: baja, bitácora, vuelve, ya_estaba', pg_temp.chk_cruce('A1', 'OW', 'owner'));
select pg_temp.r('T02 descartada por el dueño, deshecha en el Cruce por el encargado: queda el encargado', pg_temp.chk_cruce('A3', 'MA', 'manager', 'OW'));
select pg_temp.r('T03 emisor: marca quitada en Emisores sin proveedor → baja y bitácora; vuelven sus dos FE', pg_temp.chk_emisor());
select pg_temp.r('T04 deshacer desde sueltas (sin_foto): una baja y UN renglón, el cruce deshecho', pg_temp.chk_desde_sueltas());
select pg_temp.r('T05 deshacer desde sueltas (emisor): un renglón, marca quitada', pg_temp.chk_emisor_desde_sueltas());
do $c$
declare n0 bigint; m0 bigint; c jsonb;
begin
  select count(*) into n0 from public.fe_aviso_suelta_bitacora;
  select count(*) into m0 from public.fe_aviso_suelta where vigente;
  perform pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_resolver(%L, %L, null, 0, %L)', pg_temp.k('A5'), 'descartar', 'directo en el Cruce'));
  c := pg_temp.cruce_desh('OW', 'A5');
  perform pg_temp.r('T06 descarte hecho y deshecho en el Cruce sin pasar por sueltas: el disparador no toca nada',
    c ->> 'resultado' = 'deshecha' and (select count(*) from public.fe_aviso_suelta_bitacora) = n0
    and (select count(*) from public.fe_aviso_suelta where vigente) = m0 and pg_temp.esta('A5'), c::text);
end $c$;
do $c$
declare r jsonb; d text; c jsonb;
begin
  -- un «Más tarde» vigente no se toca si alguien descarta y deshace en el Cruce (no es un descarte de sueltas)
  r := pg_temp.como(pg_temp.k('OW'), format('public.fe_suelta_posponer(%L)', pg_temp.k('A6'))); d := r ->> 'decision_id';
  perform pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_resolver(%L, %L, null, 0, %L)', pg_temp.k('A6'), 'descartar', 'directo'));
  c := pg_temp.cruce_desh('OW', 'A6');
  perform pg_temp.r('T07 «Más tarde» vigente: el Cruce no lo da de baja', (pg_temp.dec(d)).vigente and pg_temp.bit_desh(d) = 0, c::text);
  perform pg_temp.desh('OW', d);
end $c$;
select pg_temp.r('T08 fe_suelta_estado: suelta / no (2 días) / emisor; con «Más tarde» no, con la fecha', pg_temp.chk_estado());
select pg_temp.r('T09 fe_suelta_estado: manager de otro local, cajero y anon no (42501); manager B ve la suya', pg_temp.chk_estado_permisos());
select pg_temp.r('T10 permisos: anon no ejecuta lo nuevo; el disparador no se llama por la API',
  not has_function_privilege('anon', 'public.fe_suelta_estado(uuid)'::regprocedure, 'execute')
  and not has_function_privilege('anon', 'public.fe_suelta_deshacer(uuid)'::regprocedure, 'execute')
  and not has_function_privilege('authenticated', 'public._fe_aviso_suelta_cerrar_por_fuera()'::regprocedure, 'execute')
  and has_function_privilege('authenticated', 'public.fe_suelta_estado(uuid)'::regprocedure, 'execute'));
select pg_temp.r('T11 la decisión dada de baja por el disparador no se puede reescribir (inmutable de la 274)',
  (select count(*) from public.fe_aviso_suelta a where a.location_id = 'p288a' and not a.vigente and a.deshecha_en is null) = 0);
select pg_temp.r('Q01 cash_movements no cambió (I5)', (select md5(coalesce(string_agg(md5(to_jsonb(m)::text), '' order by m.id), '')) from public.cash_movements m) = (select h from _cm0));
select pg_temp.r('Q02 fe_conciliacion, fe_cruce_deshacer y fe_emisor_destino_quitar no se tocaron',
  (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) = '7d8d2d4acc86b578799a6570f55d6263'
  and (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_cruce_deshacer(uuid,text)'::regprocedure) = '92a2b955bc0a34dddc879b728983a39d'
  and (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_emisor_destino_quitar(text,text)'::regprocedure) = 'a4724be6f1d04418367499c184523f5a');

-- ── mutaciones ─────────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _m288 (mut text, cae boolean) on commit drop;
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
    insert into _m288 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- (el permiso de LOCAL de fe_suelta_estado no tiene mutación propia: _fe_sueltas_calc lo vuelve a exigir; el de ROL sí: m7)
-- cada mutación con datos propios (FE nuevas), para no depender de lo que ya pasó
select pg_temp.fe('X1', 1, 5, 61000);
select pg_temp.fe('X2', 1, 5, 62000);
select pg_temp.fe('X3', 1, 5, 63000);
select pg_temp.mutar('m1 el Cruce no da de baja (sin_foto)', 'public._fe_aviso_suelta_cerrar_por_fuera()', 'x.ref_cruce = old.id', 'false', $$pg_temp.chk_cruce('X1', 'OW', 'owner')$$);
select pg_temp.mutar('m2 Emisores no da de baja (emisor)', 'public._fe_aviso_suelta_cerrar_por_fuera()', 'x.ref_destino = old.id', 'false', 'pg_temp.chk_emisor()');
select pg_temp.mutar('m3 sin la nota de dónde se deshizo', 'public._fe_aviso_suelta_cerrar_por_fuera()', 'v_nota := ''Deshecho en el Cruce de compras'';', 'v_nota := null;', $$pg_temp.chk_cruce('X2', 'OW', 'owner')$$);
select pg_temp.mutar('m4 sin quién (siempre el autor de la decisión)', 'public._fe_aviso_suelta_cerrar_por_fuera()', 'v_uid  := coalesce(v_uid, new.reemplazado_por);', 'v_uid  := null;', $$pg_temp.chk_cruce('X3', 'MA', 'manager', 'OW')$$);
select pg_temp.mutar('m5 orden viejo: deshacer afuera antes de la baja', 'public.fe_suelta_deshacer(uuid)', 'v_ir := ''cruce'';', 'perform public.fe_cruce_deshacer(a.comprobante_id, ''orden viejo'');', 'pg_temp.chk_desde_sueltas()');
select pg_temp.mutar('m7 estado sin el chequeo de rol', 'public.fe_suelta_estado(uuid)', 'if public._fe_rol_compras() is null then', 'if false then', 'pg_temp.chk_estado_permisos()');
select pg_temp.mutar('m6 estado ignora «Más tarde»', 'public.fe_suelta_estado(uuid)', '''suelta'', v_hasta is null', '''suelta'', true', 'pg_temp.chk_estado()');

-- ── P2: 300 FE sueltas más en p288a y tiempo de fe_suelta_estado ────────────────────────────────────────────────────
create temp table _p2 (que text, ms numeric) on commit drop;
do $p2$
declare t0 timestamptz; i integer; j jsonb;
begin
  for i in 1..150 loop perform pg_temp.fe('P2a' || i, 1, 3 + (i % 10), 100000 + i * 1000); end loop;
  for i in 1..150 loop perform pg_temp.fe('P2b' || i, 10 + (i % 40), (i % 12), 100000 + i * 1000); end loop;
  t0 := clock_timestamp(); j := pg_temp.estado('OW', 'P2a7');
  insert into _p2 values ('estado_' || coalesce(j ->> 'suelta', j ->> 'error'), extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); j := pg_temp.lista('OW');
  insert into _p2 values ('fe_sueltas_' || jsonb_array_length(j -> 'abiertas'), extract(epoch from clock_timestamp() - t0) * 1000);
end $p2$;
select pg_temp.r('P2 estado responde con 300 sueltas más', ((pg_temp.estado('OW', 'P2a7')) ->> 'suelta')::boolean);

-- ── vuelta atrás ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@288R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: fe_suelta_deshacer vuelve al md5 de la 274; sin disparadores ni fe_suelta_estado',
  (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_suelta_deshacer(uuid)'::regprocedure) = 'f723245a95944ae193a474370ba31c5a'
  and to_regprocedure('public.fe_suelta_estado(uuid)') is null and to_regprocedure('public._fe_aviso_suelta_cerrar_por_fuera()') is null
  and not exists (select 1 from pg_trigger where tgname in ('trg_fe_cruces_cierra_suelta', 'trg_fe_emisor_destino_cierra_suelta')));
do $c$
declare r jsonb; d text;
begin
  r := pg_temp.descar('OW', 'X1', 'repetida'); d := r ->> 'decision_id';
  perform pg_temp.r('R2 después del rollback, deshacer desde sueltas sigue andando (274)', (pg_temp.desh('OW', d)) ->> 'resultado' = 'deshecha' and pg_temp.esta('X1'), r::text);
end $c$;

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 400) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r288;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m288;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 16 or v_mut_mal > 0 then
    raise exception '288-FALLAN: pasaron % de % (esperados 16) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '288-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
