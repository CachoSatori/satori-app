-- 274_pruebas · Aviso de facturas electrónicas sueltas (fase 1, «Ver»).
-- STAGING en UNA transacción descartada: arma datos ficticios, guarda la salida VIEJA de fe_emisores_sin_destino, aplica la
-- 274, corre los casos, cada MUTACIÓN (función rota a propósito en una subtransacción que se deshace), mide P2, aplica el
-- rollback y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/274_pruebas.py y se corre con el conector. Resultado: «274-OK …» o «274-FALLAN …».
--
-- MARCADORES: «-- @@274@@» → cuerpo de la 274 sin begin/commit; «-- @@274R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p274a y p274b. OW owner (el primero activo) · CO contador · MA manager A · MB manager B ·
-- M0 manager sin local · CA cajero A. Proveedores S1 (vinculado), S2 (vinculado, con la marca de la 272). Emisor 9 sin
-- proveedor ni destino (caso «emisor») · emisor 7 marcado «no es proveedor».
begin;
create temp table _r274 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r274 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k274 (k text primary key, id uuid) on commit drop;
grant select on _k274 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k274 where k = p_k $f$;
create sequence pg_temp.s274 start 100;
insert into _k274 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8274-0000000000c0'), ('MA', '00000000-0000-4000-8274-0000000000ba'),
  ('MB', '00000000-0000-4000-8274-0000000000bb'), ('M0', '00000000-0000-4000-8274-0000000000b0'),
  ('CA', '00000000-0000-4000-8274-0000000000ca');
insert into public.locations (id, name) values ('p274a', 'Local Ficticio A'), ('p274b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k274 where k in ('CO', 'MA', 'MB', 'M0', 'CA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('M0', 'manager'), ('CA', 'cajero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p274a', true), (pg_temp.k('MB'), 'p274b', true), (pg_temp.k('CA'), 'p274a', true);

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
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000274' || lpad(n::text, 2, '0') $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '161226' || '310100027400' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.prov(k text, n integer) returns void language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8274-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula) values (i, 'Proveedor de prueba 274-' || n, pg_temp.ced(n));
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(n), i, true, now())
    on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  insert into _k274 values (k, i);
end $$;
-- FE `k` del emisor `emisor`, emitida hace `dias` días (misma hora), en `loc`
create function pg_temp.fe(k text, emisor integer, dias integer, total numeric, loc text default 'p274a', tipo text default 'factura',
                           ref text default null) returns uuid language plpgsql as $$
declare i uuid; n integer := nextval('pg_temp.s274');
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, condicion_venta, plazo_credito, total_venta_neta, total_impuesto,
                                      total_comprobante, ref_clave, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), now() - make_interval(days => dias), pg_temp.ced(emisor),
          'Emisor de prueba 274-' || emisor, 'CRC', 1, '02', '30', total, 0, total, ref, 'prueba-274/' || n || '.xml',
          md5('274-' || n) || md5('274b-' || n), 'ok', null, 'prueba-274', now() - make_interval(days => dias))
  returning id into i;
  insert into _k274 as t values (k, i) on conflict on constraint _k274_pkey do update set id = excluded.id;
  return i;
end $$;

-- datos (ANTES de la 274, para comparar fe_emisores_sin_destino vieja y nueva con los mismos datos)
select pg_temp.prov('S1', 1);
select pg_temp.prov('S2', 2);
select pg_temp.fe('A1', 1, 5, 11000);                -- caso sin_foto
select pg_temp.fe('A2', 1, 2, 12000);                -- 2 días: todavía no
select pg_temp.fe('A3', 1, 4, 13000);                -- sin_foto (para descartar y deshacer por fuera)
select pg_temp.fe('A4', 1, 10, 14000);               -- sin_foto con más de 7 días (roja)
select pg_temp.fe('A5', 1, 15, 15000);               -- antes del arranque (D3): no
select pg_temp.fe('A6', 1, 6, 16000);                -- con pago unido (D1): no
select pg_temp.fe('AN', 1, 5, 1000, 'p274a', 'nota_credito', (select clave from public.fe_comprobantes where id = pg_temp.k('A1')));
select pg_temp.fe('M1', 2, 5, 20000);                -- proveedor con la marca de la 272: no (FE antes de la marca: sin pendiente)
select pg_temp.fe('E1', 9, 0, 30000);                -- caso emisor (apenas llega)
select pg_temp.fe('E2', 9, 1, 31000);                -- caso emisor
select pg_temp.fe('N1', 7, 5, 40000);                -- emisor marcado «no es proveedor»: no
select pg_temp.fe('B1', 1, 5, 50000, 'p274b');       -- otro local
insert into public.fe_emisor_destino (cedula, destino, nota, por, rol) values (pg_temp.ced(7), 'no_proveedor', 'Alquiler ficticio', pg_temp.k('OW'), 'owner');
insert into public.proveedor_fe_pendiente_marca (supplier_id, activo, por, rol) values (pg_temp.k('S2'), true, pg_temp.k('OW'), 'owner');
insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota)
select m.id, pg_temp.k('A6'), 'p274a', pg_temp.k('OW'), 'owner', 'prueba 274' from public.cash_movements m order by m.id limit 1;
-- foto de cash_movements y salida vieja de fe_emisores_sin_destino
create temp table _cm0 on commit drop as select md5(coalesce(string_agg(md5(to_jsonb(m)::text), '' order by m.id), '')) as h from public.cash_movements m;
create temp table _viejo on commit drop as
  select pg_temp.como(pg_temp.k('OW'), 'public.fe_emisores_sin_destino(null)') as todos,
         pg_temp.como(pg_temp.k('OW'), $q$public.fe_emisores_sin_destino('p274a')$q$) as uno,
         pg_temp.como(pg_temp.k('CO'), 'public.fe_emisores_sin_destino(null)') as co;

-- @@274@@   (aquí va el cuerpo de la 274 sin begin/commit)

-- ayudas de lectura
create function pg_temp.lista(u text, loc text) returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(u), format('public.fe_sueltas(%L)', loc)) $f$;
create function pg_temp.ids(j jsonb, campo text default 'abiertas') returns text[] language sql as $f$
  select coalesce(array_agg(x ->> 'id' order by x ->> 'id'), '{}') from jsonb_array_elements(coalesce(j -> campo, '[]')) x $f$;
create function pg_temp.esta(fe text, u text default 'OW') returns boolean language sql as $f$
  select pg_temp.k(fe)::text = any (pg_temp.ids(pg_temp.lista(u, 'p274a'))) $f$;
create function pg_temp.fila(fe text, u text default 'OW') returns jsonb language sql as $f$
  select x from jsonb_array_elements(pg_temp.lista(u, 'p274a') -> 'abiertas') x where x ->> 'id' = pg_temp.k(fe)::text $f$;
create function pg_temp.resuelta(fe text, u text default 'OW') returns jsonb language sql as $f$
  select x from jsonb_array_elements(pg_temp.lista(u, 'p274a') -> 'resueltas') x where x ->> 'id' = pg_temp.k(fe)::text $f$;
create function pg_temp.post(u text, fe text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(u), format('public.fe_suelta_posponer(%L)', pg_temp.k(fe))) $f$;
create function pg_temp.descar(u text, fe text, motivo text, nota text default null) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(u), format('public.fe_suelta_descartar(%L, %L, %L)', pg_temp.k(fe), motivo, nota)) $f$;
create function pg_temp.desh(u text, decision text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(u), format('public.fe_suelta_deshacer(%L)', decision)) $f$;
create function pg_temp.vigente(fe text) returns public.fe_aviso_suelta language sql as $f$
  select a.* from public.fe_aviso_suelta a where a.comprobante_id = pg_temp.k(fe) and a.vigente $f$;
create function pg_temp.hoy() returns date language sql as $f$ select (now() at time zone 'America/Costa_Rica')::date $f$;

-- ── chequeos reutilizables (casos y mutaciones usan los mismos) ──────────────────────────────────────────────────────
create function pg_temp.chk_tres_dias() returns boolean language sql as $f$ select not pg_temp.esta('A2') and pg_temp.esta('A1') $f$;
create function pg_temp.chk_marca() returns boolean language sql as $f$ select not pg_temp.esta('M1') $f$;
create function pg_temp.chk_pago() returns boolean language sql as $f$ select not pg_temp.esta('A6') $f$;
create function pg_temp.chk_arranque() returns boolean language sql as $f$ select not pg_temp.esta('A5') and pg_temp.esta('A4') $f$;
create function pg_temp.chk_casos() returns boolean language sql as $f$
  select (pg_temp.fila('A1') ->> 'caso') = 'sin_foto' and (pg_temp.fila('E1') ->> 'caso') = 'emisor'
     and not pg_temp.esta('N1') and not pg_temp.esta('AN') $f$;
create function pg_temp.chk_resumen_pospuestas() returns boolean language plpgsql as $f$
declare n0 int; n1 int; r jsonb; d text;
begin
  n0 := (pg_temp.como(pg_temp.k('MA'), 'public.fe_sueltas_resumen()') ->> 'total')::int;
  r := pg_temp.post('MA', 'A4'); d := r ->> 'decision_id';
  n1 := (pg_temp.como(pg_temp.k('MA'), 'public.fe_sueltas_resumen()') ->> 'total')::int;
  perform pg_temp.desh('MA', d);
  return n1 = n0 - 1;
end $f$;

-- ── casos: qué es suelta ─────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C01 casos: A1 sin_foto, E1 emisor; nota y emisor «no es proveedor» no', pg_temp.chk_casos());
select pg_temp.r('C02 sin_foto recién a los 3 días (A2 con 2 no)', pg_temp.chk_tres_dias());
select pg_temp.r('C03 proveedor con la marca de la 272 no avisa', pg_temp.chk_marca());
select pg_temp.r('C04 D1: unida a un pago no avisa', pg_temp.chk_pago());
select pg_temp.r('C05 D3: antes del arranque no; 10 días sí', pg_temp.chk_arranque());
select pg_temp.r('C06 arranque = hoy CR − 14', (select sueltas_desde from public.fe_ajustes where id) = pg_temp.hoy() - 14);
select pg_temp.r('C07 la lista exacta de p274a (OW)', pg_temp.ids(pg_temp.lista('OW', 'p274a'))
  = (select array_agg(pg_temp.k(x)::text order by pg_temp.k(x)::text) from unnest(array['A1', 'A3', 'A4', 'E1', 'E2']) x),
  pg_temp.lista('OW', 'p274a')::text);
select pg_temp.r('C08 fila: dias, total, moneda, consecutivo; emisor sin «puede_descartar» para el manager',
  (pg_temp.fila('A4') ->> 'dias')::int = 10 and (pg_temp.fila('A4') ->> 'total')::numeric = 14000 and pg_temp.fila('A4') ->> 'moneda' = 'CRC'
  and pg_temp.fila('A4') ->> 'consecutivo' is not null and (pg_temp.fila('E1', 'MA') ->> 'puede_descartar')::boolean is false
  and (pg_temp.fila('A1', 'MA') ->> 'puede_descartar')::boolean and (pg_temp.fila('E1', 'CO') ->> 'puede_descartar')::boolean);
select pg_temp.r('C09 orden: sin_foto primero, la más vieja primero', (select array_agg(x ->> 'id' order by o)
  from jsonb_array_elements(pg_temp.lista('OW', 'p274a') -> 'abiertas') with ordinality t(x, o))
  = array[pg_temp.k('A4'), pg_temp.k('A1'), pg_temp.k('A3'), pg_temp.k('E2'), pg_temp.k('E1')]::text[]);

-- 231: misma salida que antes (con los mismos datos, antes de cualquier decisión)
select pg_temp.r('Q01 fe_emisores_sin_destino: misma salida que la de la 231 (owner, un local y contador)', (select
  pg_temp.como(pg_temp.k('OW'), 'public.fe_emisores_sin_destino(null)') = v.todos
  and pg_temp.como(pg_temp.k('OW'), $q$public.fe_emisores_sin_destino('p274a')$q$) = v.uno
  and pg_temp.como(pg_temp.k('CO'), 'public.fe_emisores_sin_destino(null)') = v.co
  and jsonb_array_length(v.todos) > 0 and v.todos ? 'error' is false from _viejo v));
select pg_temp.r('Q02 el manager sigue sin ver fe_emisores_sin_destino', pg_temp.err(pg_temp.como(pg_temp.k('MA'), 'public.fe_emisores_sin_destino(null)')) = '42501');

-- ── permisos ─────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('P01 manager A ve su local; no el B (42501)', pg_temp.esta('A1', 'MA') and pg_temp.err(pg_temp.lista('MA', 'p274b')) = '42501');
select pg_temp.r('P02 manager B ve B1 en su local', pg_temp.k('B1')::text = any (pg_temp.ids(pg_temp.lista('MB', 'p274b'))));
select pg_temp.r('P03 contador ve cualquier local', pg_temp.esta('A1', 'CO') and pg_temp.k('B1')::text = any (pg_temp.ids(pg_temp.lista('CO', 'p274b'))));
select pg_temp.r('P04 cajero, anon y manager sin local: no', pg_temp.err(pg_temp.lista('CA', 'p274a')) = '42501'
  and pg_temp.err(pg_temp.como(null, $q$public.fe_sueltas('p274a')$q$)) = '42501' and pg_temp.err(pg_temp.lista('M0', 'p274a')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), 'public.fe_sueltas_resumen()')) = '42501'
  and pg_temp.err(pg_temp.como(null, 'public.fe_sueltas_resumen()')) = '42501');
select pg_temp.r('P05 resumen: manager sin local → 0; manager A solo su local',
  (pg_temp.como(pg_temp.k('M0'), 'public.fe_sueltas_resumen()') ->> 'total')::int = 0
  and (select array_agg(x ->> 'location_id') from jsonb_array_elements(pg_temp.como(pg_temp.k('MA'), 'public.fe_sueltas_resumen()') -> 'locales') x) = array['p274a']
  and (pg_temp.como(pg_temp.k('MA'), 'public.fe_sueltas_resumen()') ->> 'total')::int = 5
  and (pg_temp.como(pg_temp.k('MA'), 'public.fe_sueltas_resumen()') ->> 'sin_foto')::int = 3
  and (pg_temp.como(pg_temp.k('MA'), 'public.fe_sueltas_resumen()') ->> 'emisor')::int = 2
  and (pg_temp.como(pg_temp.k('MA'), 'public.fe_sueltas_resumen()') ->> 'viejas')::int = 1,
  pg_temp.como(pg_temp.k('MA'), 'public.fe_sueltas_resumen()')::text);
select pg_temp.r('P06 resumen owner suma los dos locales de prueba', (select (x ->> 'total')::int from jsonb_array_elements(
  pg_temp.como(pg_temp.k('OW'), 'public.fe_sueltas_resumen()') -> 'locales') x where x ->> 'location_id' = 'p274b') = 1);
select pg_temp.r('P07 manager A no pospone ni descarta en el local B; cajero no pospone',
  pg_temp.err(pg_temp.post('MA', 'B1')) = '42501' and pg_temp.err(pg_temp.descar('MA', 'B1', 'repetida')) = '42501'
  and pg_temp.err(pg_temp.post('CA', 'A1')) = '42501' and pg_temp.err(pg_temp.post('M0', 'A1')) = '42501');
select pg_temp.r('P08 nadie escribe directo en las tablas', pg_temp.err(pg_temp.hacer(pg_temp.k('OW'),
  format($q$insert into public.fe_aviso_suelta (comprobante_id, location_id, caso, accion, hasta, por, rol) values (%L, 'p274a', 'sin_foto', 'posponer', current_date, %L, 'owner')$q$, pg_temp.k('A1'), pg_temp.k('OW')))) = '42501'
  and pg_temp.err(pg_temp.hacer(pg_temp.k('OW'), format($q$insert into public.fe_aviso_suelta_bitacora (comprobante_id, location_id, accion, caso, por, rol) values (%L, 'p274a', 'posponer', 'sin_foto', %L, 'owner')$q$, pg_temp.k('A1'), pg_temp.k('OW')))) = '42501');
select pg_temp.r('P09 sin grants de ejecución para anon en las funciones nuevas', not exists (select 1 from pg_proc p
  where p.pronamespace = 'public'::regnamespace and (p.proname like 'fe_suelta%' or p.proname like '_fe_suelta%' or p.proname = '_fe_emisor_con_destino')
    and has_function_privilege('anon', p.oid, 'execute')));

-- ── «Más tarde» ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $c$
declare r jsonb; r2 jsonb; d text; ok boolean;
begin
  r := pg_temp.post('MA', 'A1'); d := r ->> 'decision_id';
  ok := r ->> 'resultado' = 'pospuesta' and (r ->> 'hasta')::date = pg_temp.hoy() + 3 and (r ->> 'veces_pospuesta')::int = 1
        and not pg_temp.esta('A1') and (pg_temp.resuelta('A1') ->> 'accion') = 'posponer';
  perform pg_temp.r('M01 Más tarde: 3 días, sale de la lista, va a Resueltas', ok, r::text);
  r2 := pg_temp.post('MA', 'A1');
  perform pg_temp.r('M02 Más tarde dos veces seguidas: ya_estaba', r2 ->> 'resultado' = 'ya_estaba');
  r2 := pg_temp.desh('MA', d);
  perform pg_temp.r('M03 Deshacer Más tarde: vuelve, no cuenta la vez', r2 ->> 'resultado' = 'deshecha' and pg_temp.esta('A1')
    and (pg_temp.fila('A1') ->> 'veces_pospuesta')::int = 0 and (pg_temp.vigente('A1')).id is null
    and (select deshecha_por from public.fe_aviso_suelta where id = d::uuid) = pg_temp.k('MA'));
  -- vence sola: la pospuesta con «hasta» = hoy vuelve a la lista con la cuenta
  r := pg_temp.post('OW', 'A1');
  alter table public.fe_aviso_suelta disable trigger trg_fe_aviso_suelta_inmutable;
  update public.fe_aviso_suelta set hasta = pg_temp.hoy() where id = (r ->> 'decision_id')::uuid;
  alter table public.fe_aviso_suelta enable trigger trg_fe_aviso_suelta_inmutable;
  ok := pg_temp.esta('A1') and (pg_temp.fila('A1') ->> 'veces_pospuesta')::int = 1 and pg_temp.resuelta('A1') is null;
  r2 := pg_temp.post('CO', 'A1');
  perform pg_temp.r('M04 vence sola y vuelve; otra vez cuenta 2 y reemplaza la vencida', ok and (r2 ->> 'veces_pospuesta')::int = 2
    and (select baja from public.fe_aviso_suelta where id = (r ->> 'decision_id')::uuid) = 'reemplazada'
    and (select count(*) from public.fe_aviso_suelta where comprobante_id = pg_temp.k('A1') and vigente) = 1, r2::text);
  perform pg_temp.desh('CO', r2 ->> 'decision_id');
end $c$;
select pg_temp.r('M05 resumen no cuenta las pospuestas', pg_temp.chk_resumen_pospuestas());
select pg_temp.r('M06 no se pospone algo que no está suelto (A2) ni una nota', pg_temp.err(pg_temp.post('OW', 'A2')) = '22023'
  and pg_temp.err(pg_temp.post('OW', 'AN')) = '22023');

-- ── «Descartar» y «Deshacer» ────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('D01 motivo fuera de la lista u «Otro» sin 3 letras: 22023', pg_temp.err(pg_temp.descar('MA', 'A1', 'cualquiera')) = '22023'
  and pg_temp.err(pg_temp.descar('MA', 'A1', 'otro', '12 3')) = '22023' and pg_temp.err(pg_temp.descar('MA', 'A1', 'otro')) = '22023'
  and pg_temp.err(pg_temp.descar('MA', 'A1', 'repetida', 'ab')) = '22023');
do $c$
declare r jsonb; r2 jsonb; d text; v_cr bigint;
begin
  perform pg_temp.post('MA', 'A1');   -- pospuesta y después descartada: la descartada la reemplaza
  r := pg_temp.descar('MA', 'A1', 'repetida', 'La misma que la anterior');
  d := r ->> 'decision_id';
  select id into v_cr from public.fe_cruces where comprobante_id = pg_temp.k('A1') and vigente;
  perform pg_temp.r('D02 sin_foto: manager descarta vía el cruce (fe_cruces descartar con la nota)', r ->> 'resultado' = 'descartada'
    and (select decision from public.fe_cruces where id = v_cr) = 'descartar'
    and (select nota from public.fe_cruces where id = v_cr) = 'Facturas sueltas · Repetida · La misma que la anterior'
    and (pg_temp.vigente('A1')).ref_cruce = v_cr and not pg_temp.esta('A1') and (pg_temp.resuelta('A1') ->> 'motivo') = 'repetida'
    and (select count(*) from public.fe_aviso_suelta where comprobante_id = pg_temp.k('A1') and vigente) = 1, r::text);
  r2 := pg_temp.desh('MA', d);
  perform pg_temp.r('D03 Deshacer el descarte: el cruce vuelve atrás y la factura vuelve', r2 ->> 'resultado' = 'deshecha'
    and not (select vigente from public.fe_cruces where id = v_cr) and pg_temp.esta('A1') and pg_temp.resuelta('A1') is null);
  -- descartada y deshecha POR FUERA (en el Cruce): ya no figura en Resueltas, vuelve sola y «Deshacer» dice ya_no_estaba
  r := pg_temp.descar('OW', 'A3', 'no_es_nuestra');
  perform pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_deshacer(%L, %L)', pg_temp.k('A3'), 'por fuera'));
  r2 := pg_temp.desh('OW', r ->> 'decision_id');
  perform pg_temp.r('D04 descarte deshecho en el Cruce: vuelve sola; Deshacer = ya_no_estaba', pg_temp.esta('A3')
    and r2 ->> 'resultado' = 'ya_no_estaba', r2::text);
end $c$;
do $c$
declare r jsonb; r2 jsonb; ok boolean;
begin
  perform pg_temp.r('D05 emisor: el manager no lo descarta (42501)', pg_temp.err(pg_temp.descar('MA', 'E1', 'no_es_nuestra')) = '42501'
    and pg_temp.esta('E1'));
  r := pg_temp.descar('CO', 'E1', 'otro', 'Es un alquiler');
  ok := r ->> 'resultado' = 'descartada' and r ->> 'caso' = 'emisor'
    and exists (select 1 from public.fe_emisor_destino where cedula = pg_temp.ced(9) and vigente and nota = 'Facturas sueltas · Otro · Es un alquiler')
    and not pg_temp.esta('E1') and not pg_temp.esta('E2')
    and not exists (select 1 from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), 'public.fe_emisores_sin_destino(null)')) x where x ->> 'cedula' = pg_temp.ced(9));
  perform pg_temp.r('D06 emisor: el contador lo marca «no es proveedor» (231); se van todas sus FE', ok, r::text);
  perform pg_temp.r('D07 Resueltas: el manager ve el descarte del emisor sin «Deshacer»; no lo deshace (42501)',
    (pg_temp.resuelta('E1', 'MA') ->> 'puede_deshacer')::boolean is false and pg_temp.err(pg_temp.desh('MA', r ->> 'decision_id')) = '42501');
  r2 := pg_temp.desh('OW', r ->> 'decision_id');
  perform pg_temp.r('D08 el dueño lo deshace: la marca se quita y vuelven las dos', r2 ->> 'resultado' = 'deshecha'
    and not exists (select 1 from public.fe_emisor_destino where cedula = pg_temp.ced(9) and vigente) and pg_temp.esta('E1') and pg_temp.esta('E2'));
end $c$;
select pg_temp.r('D09 bitácora: cada acción con quién, rol y cuándo', (select count(*) from public.fe_aviso_suelta_bitacora b
  where b.location_id = 'p274a' and b.por is not null and b.rol is not null) >= 12
  and exists (select 1 from public.fe_aviso_suelta_bitacora where accion = 'deshacer' and rol = 'manager')
  and exists (select 1 from public.fe_aviso_suelta_bitacora where accion = 'descartar' and caso = 'emisor' and rol = 'contador' and motivo = 'otro'));
select pg_temp.r('D10 nadie borra decisiones ni bitácora por la API', pg_temp.err(pg_temp.hacer(pg_temp.k('OW'), 'delete from public.fe_aviso_suelta_bitacora')) = '42501'
  and pg_temp.err(pg_temp.hacer(pg_temp.k('OW'), 'delete from public.fe_aviso_suelta')) = '42501'
  and pg_temp.err(pg_temp.hacer(pg_temp.k('OW'), 'update public.fe_aviso_suelta set nota = null')) = '42501');
do $c$
declare ok1 boolean := false; ok2 boolean := false; ok3 boolean := false;
begin
  begin update public.fe_aviso_suelta_bitacora set nota = 'x'; exception when others then ok1 := sqlstate = '42501'; end;
  begin delete from public.fe_aviso_suelta; exception when others then ok2 := sqlstate = '42501'; end;
  begin update public.fe_aviso_suelta set nota = 'cambiada' where not vigente; exception when others then ok3 := sqlstate = '42501'; end;
  perform pg_temp.r('D11 ni el dueño de la base reescribe la bitácora o las decisiones', ok1 and ok2 and ok3);
end $c$;
select pg_temp.r('D12 RLS: manager B no ve decisiones de A; manager A sí', (pg_temp.como(pg_temp.k('MB'),
  $q$(select count(*) from public.fe_aviso_suelta where location_id = 'p274a')$q$))::int = 0
  and (pg_temp.como(pg_temp.k('MA'), $q$(select count(*) from public.fe_aviso_suelta where location_id = 'p274a')$q$))::int > 0);

-- ── 231 igual que antes y nada de plata ──────────────────────────────────────────────────────────────────────────────
select pg_temp.r('Q03 cash_movements no cambió (I5)', (select md5(coalesce(string_agg(md5(to_jsonb(m)::text), '' order by m.id), '')) from public.cash_movements m) = (select h from _cm0));
select pg_temp.r('Q04 fe_conciliacion no se tocó', (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
  where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) = '7d8d2d4acc86b578799a6570f55d6263');

-- ── mutaciones ─────────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _m274 (mut text, cae boolean) on commit drop;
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
    insert into _m274 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
create function pg_temp.chk_fuera() returns boolean language plpgsql as $f$
begin
  perform pg_temp.descar('OW', 'A3', 'no_es_nuestra');
  perform pg_temp.como(pg_temp.k('OW'), format('public.fe_cruce_deshacer(%L, %L)', pg_temp.k('A3'), 'por fuera'));
  return pg_temp.resuelta('A3') is null;
end $f$;
create function pg_temp.chk_veces() returns boolean language plpgsql as $f$
declare r jsonb;
begin
  perform pg_temp.desh('MA', (pg_temp.post('MA', 'A4')) ->> 'decision_id');
  r := pg_temp.post('MA', 'A4');
  return (r ->> 'veces_pospuesta')::int = 1;
end $f$;
select pg_temp.mutar('m1 sin los 3 días', 'public._fe_sueltas_calc(text)', 'and v_hoy - c1.fem >= 3', '', 'pg_temp.chk_tres_dias()');
select pg_temp.mutar('m2 sin la marca 272', 'public._fe_sueltas_calc(text)', 'where m.supplier_id = c1.sup and m.vigente and m.activo', 'where false', 'pg_temp.chk_marca()');
select pg_temp.mutar('m3 sin D1 (pago unido)', 'public._fe_sueltas_calc(text)', 'and c.pago is null', '', 'pg_temp.chk_pago()');
select pg_temp.mutar('m4 sin D3 (arranque)', 'public._fe_sueltas_calc(text)', 'and c.fem >= v_desde', '', 'pg_temp.chk_arranque()');
select pg_temp.mutar('m5 casos cruzados', 'public._fe_sueltas_calc(text)', 'case when not k.con_destino then ''emisor'' else ''sin_foto'' end', 'case when not k.con_destino then ''sin_foto'' else ''emisor'' end', 'pg_temp.chk_casos()');
select pg_temp.mutar('m6 resumen cuenta pospuestas', 'public.fe_sueltas_resumen()', 'where public._fe_suelta_pospuesta(x.comprobante_id) is null', '', 'pg_temp.chk_resumen_pospuestas()');
select pg_temp.mutar('m7 sin regla del emisor (todo con destino)', 'public._fe_emisor_con_destino(text)', 'select exists (select 1 from public.fe_emisor_proveedor', 'select true or exists (select 1 from public.fe_emisor_proveedor', 'pg_temp.chk_casos()');
select pg_temp.mutar('m8 Más tarde 1 día', 'public.fe_suelta_posponer(uuid)', 'v_hasta := v_hoy + 3;', 'v_hasta := v_hoy + 1;',
  $$(select (r ->> 'hasta')::date = pg_temp.hoy() + 3 from (select pg_temp.post('MA', 'A4') r) z)$$);
select pg_temp.mutar('m9 la vez deshecha cuenta', 'public.fe_suelta_posponer(uuid)', 'and a.baja is distinct from ''deshecha''', '', 'pg_temp.chk_veces()');
select pg_temp.mutar('m10 Resueltas sin mirar el cruce', 'public.fe_sueltas(text)', 'where x.id = a.ref_cruce and x.vigente and x.decision = ''descartar''', 'where x.id = a.ref_cruce', 'pg_temp.chk_fuera()');

-- ── P2: 300 FE sueltas más en p274a y tiempo de fe_sueltas / fe_sueltas_resumen ────────────────────────────────────────
create temp table _p2 (que text, ms numeric) on commit drop;
do $p2$
declare t0 timestamptz; i integer; j jsonb;
begin
  for i in 1..150 loop perform pg_temp.fe('P2a' || i, 1, 3 + (i % 10), 100000 + i * 1000); end loop;
  for i in 1..150 loop perform pg_temp.fe('P2b' || i, 10 + (i % 40), (i % 12), 100000 + i * 1000); end loop;
  t0 := clock_timestamp(); j := pg_temp.lista('OW', 'p274a');
  insert into _p2 values ('fe_sueltas_' || jsonb_array_length(j -> 'abiertas'), extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); j := pg_temp.como(pg_temp.k('OW'), 'public.fe_sueltas_resumen()');
  insert into _p2 values ('resumen_' || (j ->> 'total'), extract(epoch from clock_timestamp() - t0) * 1000);
end $p2$;
select pg_temp.r('P2 las 300 nuevas aparecen', jsonb_array_length(pg_temp.lista('OW', 'p274a') -> 'abiertas') = 305);

-- ── vuelta atrás (con decisiones guardadas: conserva las tablas) ─────────────────────────────────────────────────────
-- @@274R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: fe_emisores_sin_destino vuelve al md5 de la 231 y sin funciones nuevas',
  (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_emisores_sin_destino(text)'::regprocedure) = '602cbc23c6a645d95c8dc798e625e1fd'
  and to_regprocedure('public.fe_sueltas(text)') is null and to_regprocedure('public._fe_emisor_con_destino(text)') is null
  and to_regclass('public.fe_aviso_suelta') is not null
  and not exists (select 1 from information_schema.columns where table_name = 'fe_ajustes' and column_name = 'sueltas_desde'));
select pg_temp.r('R2 después del rollback la 231 da lo mismo', (select pg_temp.como(pg_temp.k('CO'), 'public.fe_emisores_sin_destino(null)') ? 'error' is false));

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 400) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r274;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m274;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 43 or v_mut_mal > 0 then
    raise exception '274-FALLAN: pasaron % de % (esperados 43) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '274-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
