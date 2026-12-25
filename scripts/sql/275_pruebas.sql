-- 275_pruebas · Proveedor con varias cuentas de receptor: la regla por cuenta decide pendiente (272) / otra empresa (207).
-- STAGING en UNA transacción descartada: aplica la 275, corre los casos, cada MUTACIÓN (función rota a propósito en una
-- subtransacción que se deshace), mide P2, aplica el rollback y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/275_pruebas.py y se corre con el conector. Resultado: «275-OK …» o «275-FALLAN …».
--
-- MARCADORES: «-- @@275@@» → cuerpo de la 275 sin begin/commit; «-- @@275R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Local p275a. OW owner (el primero activo) · MA manager · CA cajero · CO contador.
-- Proveedores: S1 (marca 272 + reglas: CUENTA A → pendiente, CUENTA B → otra_empresa, CUENTA C → otra_empresa),
-- S2 (marca 272, SIN reglas: como antes de la 275), S3 (reglas, SIN marca 272: «pendiente» no genera nada).
begin;
create temp table _cm0 on commit drop as select id, md5(to_jsonb(m)::text) as h from public.cash_movements m;
-- @@275@@   (aquí va el cuerpo de la 275 sin begin/commit)
create temp table _r275 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r275 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k275 (k text primary key, id uuid) on commit drop;
grant select on _k275 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k275 where k = p_k $f$;
create sequence pg_temp.s275 start 100;
insert into _k275 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8275-0000000000ba'), ('CA', '00000000-0000-4000-8275-0000000000ca'),
  ('CO', '00000000-0000-4000-8275-0000000000c0');
insert into public.locations (id, name) values ('p275a', 'Local Ficticio A') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k275 where k in ('MA', 'CA', 'CO');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('CA', 'cajero'), ('CO', 'contador')) x(k, rol)
 where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p275a', true), (pg_temp.k('CA'), 'p275a', true);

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
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000275' || lpad(n::text, 2, '0') $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '161226' || '310100027500' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.prov(k text, n integer) returns void language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8275-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula, ciclo_pago) values (i, 'Proveedor de prueba 275-' || n, pg_temp.ced(n), 'Mensual');
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(n), i, true, now())
    on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  insert into _k275 values (k, i);
end $$;
-- FE `k` del emisor `emisor`, receptor `rn` (nombre), emitida en `fecha`
create function pg_temp.fe(k text, emisor integer, rn text, fecha timestamptz default now() + interval '1 minute', total numeric default 1000,
                           tipo text default 'factura', ref text default null) returns uuid language plpgsql as $$
declare i uuid; n integer := nextval('pg_temp.s275');
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      receptor_nombre, moneda, tipo_cambio, condicion_venta, plazo_credito, total_venta_neta,
                                      total_impuesto, total_comprobante, ref_clave, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values ('p275a', pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), fecha, pg_temp.ced(emisor), 'Proveedor de prueba 275-' || emisor,
          rn, 'CRC', 1, '02', '30', total, 0, total, ref, 'prueba-275/' || n || '.xml', md5('275-' || n) || md5('275b-' || n), 'ok',
          'prueba-275', now())
  returning id into i;
  insert into _k275 as t values (k, i) on conflict on constraint _k275_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.pend(fe text) returns public.caja_pendiente_fe language sql as $$
  select p.* from public.caja_pendiente_fe p where p.comprobante_id = pg_temp.k(fe) $$;
create function pg_temp.clase(fe text) returns text language sql as $$
  select k.clase || '/' || k.rol from public.fe_clasificaciones k where k.comprobante_id = pg_temp.k(fe) and k.vigente $$;
create function pg_temp.apl(fe text) returns text language sql as $$
  select a.resultado from public.fe_cuenta_aplicada a where a.comprobante_id = pg_temp.k(fe) $$;
create function pg_temp.regla(sup text, cuenta text, destino text) returns jsonb language sql as $$
  select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_cuenta_regla_guardar(%L, %L, %L)', pg_temp.k(sup), cuenta, destino)) $$;

select pg_temp.prov('S1', 1); select pg_temp.prov('S2', 2); select pg_temp.prov('S3', 3);
-- FE vieja de S1 (antes de la regla y de la marca, después del corte): nunca genera ni se clasifica
select pg_temp.fe('VIEJA', 1, 'SOCIEDAD FICTICIA ( CUENTA B )', now() - interval '1 hour');
select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S1')));
select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S2')));
select pg_temp.r('C01 owner guarda reglas (cuenta normalizada)', (pg_temp.regla('S1', ' cuenta  a ', 'pendiente') ->> 'cuenta') = 'CUENTA A'
  and pg_temp.regla('S1', 'CUENTA B', 'otra_empresa') ->> 'resultado' = 'guardada'
  and pg_temp.regla('S1', 'CUENTA C', 'otra_empresa') ->> 'resultado' = 'guardada'
  and pg_temp.regla('S3', 'CUENTA A', 'pendiente') ->> 'resultado' = 'guardada');
select pg_temp.r('C02 la misma regla otra vez: sin_cambio', pg_temp.regla('S1', 'CUENTA B', 'otra_empresa') ->> 'resultado' = 'sin_cambio');
select pg_temp.r('C03 bitácora en suppliers_bitacora', (select count(*) from public.suppliers_bitacora b where b.supplier_id = pg_temp.k('S1')
  and b.columna = 'fe_cuenta_receptor') = 3);

-- ── chequeos reutilizables (casos y mutaciones) ──────────────────────────────────────────────────────────────────────
-- cuenta «pendiente» genera su pendiente (272)
create function pg_temp.chk_a() returns boolean language plpgsql as $$
declare v text := 'A' || nextval('pg_temp.s275');
begin
  perform pg_temp.fe(v, 1, 'SOCIEDAD FICTICIA ( CUENTA A )');
  return (pg_temp.pend(v)).estado = 'generada' and pg_temp.clase(v) is null and pg_temp.apl(v) = 'pendiente';
end $$;
-- cuenta sin regla (o sin paréntesis) de un proveedor marcado CON reglas: nada (la 272 queda frenada)
create function pg_temp.chk_sin() returns boolean language plpgsql as $$
declare v text := 'SP' || nextval('pg_temp.s275');
begin
  perform pg_temp.fe(v, 1, 'SOCIEDAD FICTICIA SIN CUENTA');
  return pg_temp.pend(v) is null and pg_temp.clase(v) is null and pg_temp.apl(v) = 'sin_regla';
end $$;
-- cuenta «otra_empresa»: clasificada (207) y SIN pendiente
create function pg_temp.chk_otra() returns boolean language plpgsql as $$
declare v text := 'B' || nextval('pg_temp.s275');
begin
  perform pg_temp.fe(v, 1, 'SOCIEDAD FICTICIA (cuenta b)');
  return pg_temp.pend(v) is null and pg_temp.clase(v) = 'otra_empresa/regla_275' and pg_temp.apl(v) = 'clasificada_otra_empresa'
     and not exists (select 1 from public.fe_comprobantes_pl x where x.id = pg_temp.k(v));
end $$;
-- emitida antes de la regla: nada
create function pg_temp.chk_antes() returns boolean language plpgsql as $$
declare v text := 'AN' || nextval('pg_temp.s275');
begin
  perform pg_temp.fe(v, 1, 'SOCIEDAD FICTICIA ( CUENTA B )', now() - interval '30 minutes');
  return pg_temp.clase(v) is null and pg_temp.apl(v) = 'antes_de_la_regla';
end $$;
-- el nombre llega después (reparseo): la cuenta «pendiente» genera al completarse
create function pg_temp.chk_tarde() returns boolean language plpgsql as $$
declare v text := 'T' || nextval('pg_temp.s275'); ok boolean; c public.fe_comprobantes;
begin
  perform pg_temp.fe(v, 1, null);
  ok := pg_temp.pend(v) is null and pg_temp.apl(v) = 'sin_regla';
  select * into c from public.fe_comprobantes where id = pg_temp.k(v);
  ok := ok and public.fe_receptor_completar(c.clave, c.xml_sha256, 'SOCIEDAD FICTICIA ( CUENTA A )') = 'completado';
  return ok and (pg_temp.pend(v)).estado = 'generada' and pg_temp.apl(v) = 'pendiente';
end $$;
-- una NC sin cuenta de un proveedor con reglas igual pasa a «revisar» el pendiente de su factura
create function pg_temp.chk_nc() returns boolean language plpgsql as $$
declare v text := 'NA' || nextval('pg_temp.s275'); c public.fe_comprobantes;
begin
  perform pg_temp.fe(v, 1, 'SOCIEDAD FICTICIA ( CUENTA A )', now() + interval '2 minutes', 777);
  select * into c from public.fe_comprobantes where id = pg_temp.k(v);
  perform pg_temp.fe('NC' || v, 1, 'SOCIEDAD SIN PARENTESIS', now() + interval '3 minutes', 100, 'nota_credito', c.clave);
  return (pg_temp.pend(v)).estado = 'revisar';
end $$;

select pg_temp.r('C04 cuenta pendiente genera su pendiente', pg_temp.chk_a());
select pg_temp.r('C05 cuenta otra_empresa: clasificada, sin pendiente, fuera del P&L', pg_temp.chk_otra());
select pg_temp.fe('CC', 1, 'SOCIEDAD FICTICIA ( CUENTA C )');
select pg_temp.r('C06 segunda cuenta de otra empresa', pg_temp.pend('CC') is null and pg_temp.clase('CC') = 'otra_empresa/regla_275');
select pg_temp.r('C07 sin paréntesis: sin_regla, ni pendiente ni clase', pg_temp.chk_sin());
select pg_temp.fe('DESC', 1, 'SOCIEDAD FICTICIA ( CUENTA Z )');
select pg_temp.r('C08 cuenta sin regla: nada', pg_temp.pend('DESC') is null and pg_temp.clase('DESC') is null);
select pg_temp.r('C09 antes de la regla: nada', pg_temp.chk_antes());
select pg_temp.r('C10 la FE vieja no se tocó', pg_temp.pend('VIEJA') is null and pg_temp.clase('VIEJA') is null);
select pg_temp.r('C11 el nombre llega después: genera al completarse', pg_temp.chk_tarde());
select pg_temp.r('C12 NC sin cuenta: su factura pasa a revisar', pg_temp.chk_nc());
select pg_temp.fe('S2X', 2, 'OTRA SOCIEDAD ( CUALQUIERA )');
select pg_temp.r('C13 proveedor marcado SIN reglas: genera como antes', (pg_temp.pend('S2X')).estado = 'generada' and pg_temp.apl('S2X') is null);
select pg_temp.fe('S3A', 3, 'SOCIEDAD FICTICIA ( CUENTA A )');
select pg_temp.r('C14 regla pendiente sin marca 272: no genera', pg_temp.pend('S3A') is null);
-- una clasificación de una persona no se pisa
do $p$
declare c public.fe_comprobantes;
begin
  perform pg_temp.fe('HUM', 1, null);
  perform pg_temp.como(pg_temp.k('CO'), format('public.fe_reclasificar(%L, %L)', pg_temp.k('HUM'), 'personal'));
  select * into c from public.fe_comprobantes where id = pg_temp.k('HUM');
  perform public.fe_receptor_completar(c.clave, c.xml_sha256, 'SOCIEDAD FICTICIA ( CUENTA B )');
  perform pg_temp.r('C15 clasificación de una persona no se pisa', pg_temp.clase('HUM') like 'personal/%' and pg_temp.apl('HUM') = 'ya_clasificada');
  perform pg_temp.r('C16 completar no pisa ni acepta otro sha',
    public.fe_receptor_completar(c.clave, c.xml_sha256, 'OTRO ( CUENTA A )') = 'sin_cambio'
    and public.fe_receptor_completar(c.clave, md5('x') || md5('y'), 'OTRO') = 'sin_cambio'
    and (select receptor_nombre from public.fe_comprobantes where id = c.id) = 'SOCIEDAD FICTICIA ( CUENTA B )');
end $p$;
-- permisos
select pg_temp.r('C17 manager, contador y cajero no guardan reglas (42501)',
  pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.proveedor_fe_cuenta_regla_guardar(%L, %L, %L)', pg_temp.k('S2'), 'X', 'pendiente'))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.proveedor_fe_cuenta_regla_guardar(%L, %L, %L)', pg_temp.k('S2'), 'X', 'pendiente'))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.proveedor_fe_cuenta_regla_guardar(%L, %L, %L)', pg_temp.k('S2'), 'X', 'pendiente'))) = '42501');
select pg_temp.r('C18 anon no ejecuta nada de la 275',
  pg_temp.err(pg_temp.como(null, format('public.proveedor_fe_cuenta_regla_guardar(%L, %L, %L)', pg_temp.k('S2'), 'X', 'pendiente'))) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public.proveedor_fe_cuentas(%L)', pg_temp.k('S1')))) = '42501');
select pg_temp.r('C19 authenticated no completa ni lee el destino',
  pg_temp.err(pg_temp.como(pg_temp.k('OW'), $$public.fe_receptor_completar('x', 'y', 'z')$$)) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public._fe_cuenta_destino(%L)', pg_temp.k('CC')))) = '42501');
select pg_temp.r('C20 contador ve cuentas y reglas; cajero no', (
  select jsonb_array_length(x -> 'reglas') = 3 and x -> 'vistas' @> '[{"cuenta": "CUENTA C", "n": 1}]'::jsonb
    from pg_temp.como(pg_temp.k('CO'), format('public.proveedor_fe_cuentas(%L)', pg_temp.k('S1'))) x)
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.proveedor_fe_cuentas(%L)', pg_temp.k('S1')))) = '42501',
  (pg_temp.como(pg_temp.k('CO'), format('public.proveedor_fe_cuentas(%L)', pg_temp.k('S1'))))::text);
select pg_temp.r('C21 tabla de reglas: contador lee, cajero no', (pg_temp.como(pg_temp.k('CO'), 'select count(*) from public.proveedor_fe_cuenta_regla'))::text <> '0'
  and (pg_temp.como(pg_temp.k('CA'), 'select count(*) from public.proveedor_fe_cuenta_regla'))::text = '0');
-- quitar una regla: desde ahí, esa cuenta es «sin_regla» (no genera ni clasifica)
select pg_temp.r('C22 quitar la regla', pg_temp.regla('S1', 'CUENTA C', null) ->> 'resultado' = 'quitada'
  and pg_temp.regla('S1', 'CUENTA C', null) ->> 'resultado' = 'sin_cambio');
select pg_temp.fe('CC2', 1, 'SOCIEDAD FICTICIA ( CUENTA C )');
select pg_temp.r('C23 cuenta con regla quitada: nada', pg_temp.clase('CC2') is null and pg_temp.pend('CC2') is null and pg_temp.apl('CC2') = 'sin_regla');
select pg_temp.r('C24 cuenta inválida o destino inválido: 22023',
  pg_temp.err(pg_temp.regla('S1', '(((', 'pendiente')) = '22023' and pg_temp.err(pg_temp.regla('S1', 'CUENTA D', 'gasto')) = '22023');
-- fe_ingestar guarda el nombre
do $i$
declare v jsonb; c jsonb;
begin
  insert into public.fe_receptores (cedula, location_id, activo, actualizado_en) values ('3101999275', 'p275a', true, now())
    on conflict (cedula) do update set location_id = 'p275a', activo = true;
  insert into public.fe_emisores_conocidos (cedula, activo, actualizado_en, nombre, origen) values (pg_temp.ced(1), true, now(), 'Proveedor de prueba 275-1', 'manual')
    on conflict (cedula) do update set activo = true;
  c := jsonb_build_object('clave', pg_temp.clave(9900), 'tipo', 'factura', 'version', '4.4', 'consecutivo', lpad('9900', 20, '0'),
       'fecha_emision', (now() + interval '5 minutes')::text, 'emisor_cedula', pg_temp.ced(1), 'emisor_nombre', 'Proveedor de prueba 275-1',
       'receptor_cedula', '3101999275', 'receptor_nombre', '  SOCIEDAD   FICTICIA ( CUENTA B ) ', 'moneda', 'CRC', 'tipo_cambio', '1',
       'total_venta_neta', '500', 'total_impuesto', '0', 'total_comprobante', '500');
  v := public.fe_ingestar(jsonb_build_object('fuente', 'prueba-275', 'lote', 'l1', 'estado', 'ok', 'motivos', '[]'::jsonb,
       'xml_sha256', md5('i1') || md5('i2'), 'xml_path', '2026/12/x/' || md5('i1') || md5('i2') || '.xml', 'comprobante', c, 'lineas', '[]'::jsonb));
  insert into _k275 values ('ING', (v ->> 'id')::uuid);
  perform pg_temp.r('C25 fe_ingestar guarda el nombre y aplica la regla',
    (select receptor_nombre from public.fe_comprobantes where id = pg_temp.k('ING')) = 'SOCIEDAD FICTICIA ( CUENTA B )'
    and pg_temp.clase('ING') = 'otra_empresa/regla_275' and pg_temp.pend('ING') is null, v::text);
  -- una Edge anterior (sin el campo) sigue funcionando: null
  c := (c - 'receptor_nombre') || jsonb_build_object('clave', pg_temp.clave(9901), 'consecutivo', lpad('9901', 20, '0'));
  v := public.fe_ingestar(jsonb_build_object('fuente', 'prueba-275', 'lote', 'l2', 'estado', 'ok', 'motivos', '[]'::jsonb,
       'xml_sha256', md5('j1') || md5('j2'), 'xml_path', '2026/12/y/' || md5('j1') || md5('j2') || '.xml', 'comprobante', c, 'lineas', '[]'::jsonb));
  perform pg_temp.r('C26 Edge anterior: entra con receptor_nombre null, sin pendiente', v ->> 'resultado' = 'nuevo'
    and (select receptor_nombre from public.fe_comprobantes where id = (v ->> 'id')::uuid) is null
    and not exists (select 1 from public.caja_pendiente_fe where comprobante_id = (v ->> 'id')::uuid), v::text);
end $i$;
select pg_temp.r('C27 _fe_receptor_cuenta: últimos paréntesis, mayúsculas, espacios', public._fe_receptor_cuenta('A (X) B ( cuenta   b )') = 'CUENTA B'
  and public._fe_receptor_cuenta(null) is null and public._fe_receptor_cuenta('X ()') is null);
-- cash: solo crecen las filas de caja_pendiente_fe; nada viejo cambió
select pg_temp.r('C28 cash solo crece por la 272', (
  select count(*) from public.cash_movements m where not exists (select 1 from _cm0 o where o.id = m.id)
     and not exists (select 1 from public.caja_pendiente_fe p where p.cash_movement_id = m.id)) = 0
  and not exists (select 1 from _cm0 o join public.cash_movements m on m.id = o.id where md5(to_jsonb(m)::text) <> o.h));

-- ── mutaciones ─────────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _m275 (mut text, cae boolean) on commit drop;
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
    insert into _m275 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar('m1 sin freno en la 272', 'public._fe_comprobante_genera_pendiente()', '<> ''pendiente'' then', '<> ''pendiente'' and false then', 'pg_temp.chk_sin()');
select pg_temp.mutar('m2 no clasifica', 'public._fe_comprobante_cuenta_receptor()', 'if v_des = ''otra_empresa'' then', 'if false then', 'pg_temp.chk_otra()');
select pg_temp.mutar('m3 sin fecha de la regla', 'public._fe_cuenta_destino(uuid)', 'c.fecha_emision < v_r.desde or', 'false or', 'pg_temp.chk_antes()');
select pg_temp.mutar('m4 el contador también guarda', 'public.proveedor_fe_cuenta_regla_guardar(uuid,text,text,text)', 'v_rol is distinct from ''owner''', 'v_rol not in (''owner'', ''contador'')',
  $$pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.proveedor_fe_cuenta_regla_guardar(%L, %L, %L)', pg_temp.k('S2'), 'X', 'pendiente'))) = '42501'$$);
select pg_temp.mutar('m5 el nombre tarde no genera', 'public._fe_comprobante_cuenta_receptor()', 'perform public._fe_pendiente_generar(new.id);', 'null;', 'pg_temp.chk_tarde()');
select pg_temp.mutar('m6 frena también las NC', 'public._fe_comprobante_genera_pendiente()', 'if new.tipo in (''factura'', ''tiquete'')', 'if true', 'pg_temp.chk_nc()');
select pg_temp.mutar('m7 cuenta por igualdad del nombre entero', 'public._fe_cuenta_destino(uuid)', 'r.cuenta = v_cta;', 'r.cuenta = c.receptor_nombre;', 'pg_temp.chk_a()');

-- ── P2: 600 FE de S1 (mitad cuenta A, mitad cuenta B) con y sin el trigger de la 275 ─────────────────────────────────
create temp table _p2 (que text, ms numeric) on commit drop;
do $p2$
declare t0 timestamptz; i integer;
begin
  t0 := clock_timestamp();
  for i in 1..300 loop perform pg_temp.fe('P2a' || i, 1, 'SOCIEDAD FICTICIA ( CUENTA A )', now() + interval '30 minutes', 1000 + i); end loop;
  for i in 1..300 loop perform pg_temp.fe('P2b' || i, 1, 'SOCIEDAD FICTICIA ( CUENTA B )', now() + interval '30 minutes', 2000 + i); end loop;
  insert into _p2 values ('con_275_600', extract(epoch from clock_timestamp() - t0) * 1000);
  alter table public.fe_comprobantes disable trigger trg_fe_comprobante_cuenta_receptor;
  t0 := clock_timestamp();
  for i in 1..300 loop perform pg_temp.fe('P2c' || i, 2, 'X ( CUENTA A )', now() + interval '31 minutes', 3000 + i); end loop;
  for i in 1..300 loop perform pg_temp.fe('P2d' || i, 2, 'X ( CUENTA B )', now() + interval '31 minutes', 4000 + i); end loop;
  insert into _p2 values ('sin_275_600', extract(epoch from clock_timestamp() - t0) * 1000);
  alter table public.fe_comprobantes enable trigger trg_fe_comprobante_cuenta_receptor;
end $p2$;
select pg_temp.r('C29 P2: 300 pendientes de A y 300 B clasificadas', (select count(*) from _k275 k join public.caja_pendiente_fe p on p.comprobante_id = k.id
  where k.k like 'P2a%' and p.estado = 'generada') = 300 and (select count(*) from _k275 k join public.fe_clasificaciones c on c.comprobante_id = k.id
  where k.k like 'P2b%' and c.vigente and c.clase = 'otra_empresa') = 300
  and not exists (select 1 from _k275 k join public.caja_pendiente_fe p on p.comprobante_id = k.id where k.k like 'P2b%'));

-- ── vuelta atrás ───────────────────────────────────────────────────────────────────────────────────────────────────
-- @@275R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: sin trigger 275, la 272 y fe_ingestar como antes',
  not exists (select 1 from pg_trigger where tgname = 'trg_fe_comprobante_cuenta_receptor')
  and (select md5(prosrc) from pg_proc where oid = 'public.fe_ingestar(jsonb)'::regprocedure) = 'eba0017160e7dde30500bac88a776a6b'
  and (select md5(prosrc) from pg_proc where oid = 'public._fe_comprobante_genera_pendiente()'::regprocedure) = 'b91dcefb996c020d58d5f50f10985deb');

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r275;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m275;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 30 or v_mut_mal > 0 then
    raise exception '275-FALLAN: pasaron % de % (esperados 30) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '275-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
