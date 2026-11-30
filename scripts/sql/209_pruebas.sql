-- 209_pruebas · facturas electrónicas HISTÓRICAS (antes del corte) solo para costos (mig 209).
-- Transacción que termina en ROLLBACK: no deja nada. LOCAL FICTICIO 'prueba-209', cédulas con patrón obvio
-- (310202090901 receptor, 3101000009NN emisor), proveedores «Proveedor de prueba 209-N», usuarios, sha y montos inventados.
-- Necesita una base CON la 208 y SIN la 209: staging (ledger 208) o un Postgres 16 local armado con
-- `HASTA=208 bash scripts/sql/local_armar_base.sh <base>` (+ 207_preludio_local.sql, que pone `--local`: R38).
-- Se arma y se corre con scripts/sql/209_pruebas.py (--armar [--local] [--staging | --staging-aplicada] |
-- --psql "<conexión>" [--local] [--mutar todas | X]). Nunca contra PROD.
-- MARCADORES: «-- @@preludio@@» · «-- @@209@@» → supabase/migrations/209_fe_historico_costos.sql (con --mutar, rota a
-- propósito) · «-- @@209_rollback@@» → scripts/sql/209_rollback.sql · «-- @@209_texto@@» → la 209 como texto (caso 91)
-- · «@@H207» + «@@» (juntos) → (función, md5) de los 3 cuerpos de la 207 · «-- @@fin@@» → el resultado.
-- El corte de los escenarios se pone RELATIVO a hoy (T = hace 20 días, 00:00 CR) moviendo fe_ajustes: así la batería no
-- depende del día en que se corre, y de paso prueba que el corte vive en UN lugar.
begin;
-- @@preludio@@
-- R38: la batería corre sobre el esquema REAL (staging/prod). Si la base no se parece, se para acá con el motivo.
do $esquema209$
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'cash_movements' and column_name = 'status') is distinct from 'text' then
    raise exception '209_pruebas: cash_movements.status no es text como en staging/prod (local: falta 207_preludio_local.sql, --local)';
  end if;
  if to_regtype('public.movement_status') is not null or to_regtype('public.currency') is null or to_regtype('public.user_role') is null then
    raise exception '209_pruebas: tipos distintos de staging/prod (movement_status no existe, currency y user_role sí)';
  end if;
  if to_regprocedure('public.fe_conciliacion(text,integer)') is null or to_regclass('public.fe_pago_grupos') is null then
    raise exception '209_pruebas: falta la 207';
  end if;
  if to_regprocedure('public.inv_cola(text)') is null or to_regclass('public.inv_foto_lineas') is null then
    raise exception '209_pruebas: falta la 208';
  end if;
end
$esquema209$;
create temp table _r209 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r209 to public;
grant usage on sequence _r209_n_seq to public;
create temp table _a209 (k text primary key, v text) on commit drop;
grant all on _a209 to public;
create temp table _j209 (k text primary key, v jsonb) on commit drop;
grant all on _j209 to public;
create temp table _id209 (k text primary key, id uuid) on commit drop;
grant all on _id209 to public;

create temp table _c209 on commit drop as
select '00000000-0000-4000-8209-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8209-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8209-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8209-0000000000e2'::uuid as cajero;
grant select on _c209 to public;
insert into public.locations (id, name, is_active) values ('prueba-209', 'Local de prueba 209', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 209"}'::jsonb from _c209 c, unnest(array[c.owner_id, c.contador, c.mgr, c.cajero]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c209 c, (values (1, 'owner'), (2, 'contador'), (3, 'manager'), (4, 'cajero')) r(i, rol)
 where p.id = (array[c.owner_id, c.contador, c.mgr, c.cajero])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-209' from _c209;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id209 where _id209.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
-- T: el corte de los escenarios = hace 20 días a las 00:00 hora CR (así una foto JUSTO en el corte ya es «falta FE vencida»)
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '281126' || '310100000900' || lpad(n::text, 20, '0') || '1' || '00000209' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000009' || lpad(n::text, 2, '0') $$;
-- FE por el camino de la Edge (fe_ingestar, como postgres), con la emisión EXACTA y una línea (lo que lee F3)
create function pg_temp.fe(k text, n integer, emisor integer, total numeric, emision timestamptz,
                           tipo text default 'factura', ref integer default null)
returns uuid language plpgsql as $$
declare v jsonb; sha text := md5('209-' || n) || md5('209b-' || n);
begin
  v := public.fe_ingestar(jsonb_build_object(
    'fuente', 'prueba-209', 'lote', 'lote-prueba-209', 'estado', 'ok', 'motivos', '[]'::jsonb,
    'xml_path', '2026/11/' || pg_temp.clave(n) || '/' || sha || '.xml', 'xml_sha256', sha,
    'comprobante', jsonb_build_object(
      'clave', pg_temp.clave(n), 'tipo', tipo, 'version', '4.4', 'consecutivo', lpad(n::text, 20, '0'),
      'fecha_emision', to_char(emision at time zone 'America/Costa_Rica', 'YYYY-MM-DD"T"HH24:MI:SS.MS') || '-06:00',
      'emisor_cedula', pg_temp.ced(emisor),
      'emisor_nombre', 'Proveedor de prueba 209-' || emisor, 'receptor_cedula', '310202090901', 'moneda', 'CRC', 'tipo_cambio', '1.00000',
      'total_venta_neta', total::text, 'total_impuesto', '0', 'total_comprobante', total::text,
      'ref_tipo_doc', case when ref is not null then '01' end, 'ref_clave', case when ref is not null then pg_temp.clave(ref) end),
    'lineas', jsonb_build_array(jsonb_build_object('numero_linea', 1, 'detalle', 'Insumo de prueba 209', 'cantidad', '2',
                                                   'unidad', 'kg', 'precio_unitario', (total / 2)::text, 'monto_total', total::text,
                                                   'subtotal', total::text, 'total_linea', total::text))));
  insert into _id209 values (k, (v ->> 'id')::uuid);
  return (v ->> 'id')::uuid;
end $$;
create function pg_temp.mov(k text, sup text, monto numeric) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id)
  select c.owner_id, 'egreso_mercaderia', monto, 'Prueba 209 ' || k, 'pendiente', 'prueba-209', pg_temp.id(sup)   -- status TEXT (R38)
    from _c209 c returning id into i;
  insert into _id209 values (k, i);
  return i;
end $$;
-- recepción de la Bandeja «procesado» enlazada a un pago (con la clave de la FE, o sin clave = null), con un ítem leído
create function pg_temp.doc(k text, n integer, cedula text, total numeric, cuando timestamptz, clave integer, mov text)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-209/' || n || '.jpg', md5('foto-209-' || n), case when clave is not null then pg_temp.clave(clave) end, 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor', 'Proveedor de prueba 209-' || n, 'proveedor_cedula', cedula,
                             'clave_fe', case when clave is not null then pg_temp.clave(clave) end, 'moneda', 'CRC', 'total', total,
                             'items', jsonb_build_array(jsonb_build_object('descripcion', 'Insumo de foto 209', 'cantidad', 1,
                                                                           'precio_unitario', total, 'total', total))),
          'procesado', pg_temp.id(mov), cuando)
  returning id into i;
  insert into _id209 values (k, i);
  return i;
end $$;
-- ejecuta q con el JWT real del rol (regla 4)
create function pg_temp.ver(u uuid, q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate || ' ' || sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function pg_temp.anon(q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  return r;
end $$;
create function pg_temp.como(k text, u uuid, q text) returns void language sql as
$$ insert into _a209 values (k, pg_temp.ver(u, q)) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.a(k text) returns text language sql as $$ select v from _a209 where _a209.k = $1 $$;
create function pg_temp.leer(p_k text, u uuid) returns text language plpgsql as $$
declare t text;
begin
  t := pg_temp.ver(u, 'select public.fe_conciliacion(''prueba-209'', 400)::text');
  insert into _j209 values (p_k, case when t like '{%' then t::jsonb end) on conflict on constraint _j209_pkey do update set v = excluded.v;
  insert into _a209 values (p_k, t) on conflict on constraint _a209_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.cj(k text, comp text) returns jsonb language sql as
$$ select x from _j209 j, jsonb_array_elements(j.v -> 'comprobantes') x where j.k = $1 and x ->> 'id' = pg_temp.id(comp)::text $$;
create function pg_temp.e(k text, comp text) returns text language sql as $$ select coalesce(pg_temp.cj(k, comp) ->> 'estado', 'AUSENTE') $$;
create function pg_temp.re(k text, doc text) returns text language sql as
$$ select x ->> 'estado' from _j209 j, jsonb_array_elements(j.v -> 'recepciones') x
    where j.k = $1 and x ->> 'document_id' = pg_temp.id(doc)::text $$;
-- cola de F3 como u: ¿ofrece la foto k?
create function pg_temp.en_cola(u uuid, doc text) returns text language plpgsql as $$
declare t text;
begin
  t := pg_temp.ver(u, 'select public.inv_cola(''prueba-209'')::text');
  if t not like '{%' then return t; end if;
  return (exists (select 1 from jsonb_array_elements(t::jsonb -> 'fotos') f where f ->> 'document_id' = pg_temp.id(doc)::text))::text;
end $$;
create function pg_temp.confirmar(u uuid, doc text) returns text language sql as
$$ select pg_temp.ver(u, format('select public.inv_foto_confirmar(%L, 0, 0, ''cuenta'', null, null, null, null, %L, null)::text',
                                pg_temp.id(doc), (select id from public.pl_cuentas where activo order by orden, id limit 1))) $$;
create function pg_temp.error_de(q text) returns text language plpgsql as $$
begin execute q; return 'ok'; exception when others then return sqlstate || ' ' || sqlerrm; end $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos de F1 (como la Edge) ─────────────────────────────────────────────────────────────────────────────────────
insert into public.fe_receptores (cedula, location_id, activo) values ('310202090901', 'prueba-209', true);
insert into public.fe_emisores_conocidos (cedula, activo)
select pg_temp.ced(n), true from generate_series(1, 13) n where n <> 9;   -- el 9 no es conocido: su FE entra «revisar»
insert into public.suppliers (name) select 'Proveedor de prueba 209-' || n from generate_series(1, 13) n;
insert into _id209 select 's' || n, s.id from generate_series(1, 13) n join public.suppliers s on s.name = 'Proveedor de prueba 209-' || n;
insert into public.fe_emisor_proveedor (cedula, supplier_id) select pg_temp.ced(n), pg_temp.id('s' || n) from generate_series(1, 13) n;
insert into public.compras_avisos_local (location_id, avisos_manager) values ('prueba-209', true);
-- el proveedor 10 «no emite FE»: sus fotos son «recibo sin FE» (las ofrece la cola de F3 sin importar los días)
insert into public.proveedor_compras_config (supplier_id, location_id, emite_fe) select pg_temp.id('s10'), 'prueba-209', false;

-- ═══ La 209 ══════════════════════════════════════════════════════════════════════════════════════════════════════
-- @@209@@

-- ═══ A. El corte vive en UN lugar ═══════════════════════════════════════════════════════════════════════════════
insert into _r209 (caso, ok, detalle)
select '01 corte por defecto = 2026-11-29 00:00 hora CR, en una sola fila de fe_ajustes, y fe_corte_historico() lo devuelve',
       (select count(*) from public.fe_ajustes) = 1
       and public.fe_corte_historico() = timestamptz '2026-11-29 00:00:00-06'
       and (select corte_historico from public.fe_ajustes) = public.fe_corte_historico(),
       public.fe_corte_historico()::text;

select pg_temp.como('aj_owner_lee', c.owner_id, 'select count(*)::text from public.fe_ajustes') from _c209 c;
select pg_temp.como('aj_cajero_lee', c.cajero, 'select count(*)::text from public.fe_ajustes') from _c209 c;
select pg_temp.como('aj_owner_cambia', c.owner_id, 'with x as (update public.fe_ajustes set corte_historico = now() returning 1) select count(*)::text from x') from _c209 c;
select pg_temp.como('aj_owner_alta', c.owner_id, 'with x as (insert into public.fe_ajustes (id, corte_historico) values (true, now()) returning 1) select count(*)::text from x') from _c209 c;
select pg_temp.como('aj_mgr_ejecuta', c.mgr, 'select public.fe_corte_historico()::text') from _c209 c;
insert into _r209 (caso, ok, detalle)
select '02 por la API nadie cambia el corte (ni el owner: 42501); owner lee 1 fila, cajero 0; anon no lee ni ejecuta',
       pg_temp.a('aj_owner_lee') = '1' and pg_temp.a('aj_cajero_lee') = '0'
       and pg_temp.a('aj_owner_cambia') like 'ERR 42501%' and pg_temp.a('aj_owner_alta') like 'ERR 42501%'
       and pg_temp.a('aj_mgr_ejecuta') not like 'ERR%'
       and pg_temp.anon('select count(*)::text from public.fe_ajustes') like 'ERR%'
       and pg_temp.anon('select public.fe_corte_historico()::text') like 'ERR%'
       and public.fe_corte_historico() = timestamptz '2026-11-29 00:00:00-06',
       concat_ws(' | ', pg_temp.a('aj_owner_lee'), pg_temp.a('aj_cajero_lee'), pg_temp.a('aj_owner_cambia'), pg_temp.a('aj_owner_alta'));

-- los escenarios usan T = hace 20 días 00:00 CR: el corte se mueve con UNA sentencia (la del PASE)
update public.fe_ajustes set corte_historico = pg_temp.t();

-- ── Escenarios ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- H1 · histórica con su foto y su pago (por clave): con la 207 sería «conciliada»
select pg_temp.mov('mH1', 's1', 10000);
select pg_temp.fe('fH1', 1, 1, 10000, pg_temp.t() - interval '5 days');
select pg_temp.doc('dH1', 1, '310100000901', 10000, pg_temp.t() - interval '4 days', 1, 'mH1');
-- H2 · histórica vieja sin recepción (con la 207: «FE sin recepción», aviso)
select pg_temp.fe('fH2', 2, 2, 2000, pg_temp.t() - interval '40 days');
-- H3 · histórica de un emisor no conocido (F1 la deja «revisar»: con la 207 iría a «Para revisar»)
select pg_temp.fe('fH3', 3, 9, 3000, pg_temp.t() - interval '3 days');
-- B · el borde: emitida EXACTAMENTE en el corte (nueva) y un segundo antes (histórica)
select pg_temp.fe('fB0', 4, 3, 4000, pg_temp.t());
select pg_temp.fe('fB1', 5, 3, 4100, pg_temp.t() - interval '1 second');
-- N1 · nueva con su foto y su pago (por clave): «conciliada»
select pg_temp.mov('mN1', 's4', 5000);
select pg_temp.fe('fN1', 6, 4, 5000, pg_temp.t() + interval '2 days');
select pg_temp.doc('dN1', 6, '310100000904', 5000, pg_temp.t() + interval '3 days', 6, 'mN1');
-- NC · nota de crédito NUEVA de una factura histórica (H5)
select pg_temp.fe('fH5', 7, 5, 6000, pg_temp.t() - interval '2 days');
select pg_temp.fe('nN5', 8, 5, 1000, pg_temp.t() + interval '1 day', tipo => 'nota_credito', ref => 7);
-- G · pago agrupado: dos históricas (proveedor 6) y dos nuevas (proveedor 7) cuya suma calza con el pago
select pg_temp.fe('fG1', 9, 6, 1000, pg_temp.t() - interval '6 days');
select pg_temp.fe('fG2', 10, 6, 2000, pg_temp.t() - interval '5 days');
select pg_temp.mov('mG', 's6', 3000);
select pg_temp.fe('fG3', 11, 7, 1500, pg_temp.t() + interval '1 day');
select pg_temp.fe('fG4', 12, 7, 2500, pg_temp.t() + interval '2 days');
select pg_temp.mov('mG2', 's7', 4000);
-- R · nueva sin recepción, para descartar a mano (control del caso 30)
select pg_temp.fe('fR', 13, 8, 7000, pg_temp.t() + interval '1 day');
-- NB · el borde en las notas: factura justo en el corte con NC nueva (se une) · factura un segundo antes con NC nueva
--      (histórica: motivo) · NC emitida un segundo antes del corte de la factura nueva (histórica: afuera)
select pg_temp.fe('fNb0', 20, 11, 4000, pg_temp.t());
select pg_temp.fe('nNb0', 21, 11, 500, pg_temp.t() + interval '1 day', tipo => 'nota_credito', ref => 20);
select pg_temp.fe('fNb1', 22, 11, 4200, pg_temp.t() - interval '1 second');
select pg_temp.fe('nNb1', 23, 11, 600, pg_temp.t() + interval '1 day', tipo => 'nota_credito', ref => 22);
select pg_temp.fe('nNb2', 24, 11, 100, pg_temp.t() - interval '1 second', tipo => 'nota_credito', ref => 20);
-- PB · el borde en el pago agrupado: (justo en el corte + nueva) se agrupa · (un segundo antes + nueva) no
select pg_temp.fe('fP0', 25, 12, 1000, pg_temp.t());
select pg_temp.fe('fP0b', 26, 12, 2000, pg_temp.t() + interval '1 day');
select pg_temp.mov('mP0', 's12', 3000);
select pg_temp.fe('fP1', 27, 13, 1500, pg_temp.t() - interval '1 second');
select pg_temp.fe('fP1b', 28, 13, 2500, pg_temp.t() + interval '1 day');
select pg_temp.mov('mP1', 's13', 4000);
-- FB · fotos para la cola de F3 (208), decisión del dueño (30-nov): el corte saca SOLO las que esperaban una FE.
--      «recibo sin FE» (no emite FE): justo en el corte y un segundo antes → las dos entran.
--      «falta FE vencida»: justo en el corte → entra · un segundo antes y 8 días antes → afuera (su FE sería histórica)
select pg_temp.mov('mS0', 's10', 900);
select pg_temp.doc('dS0', 30, '310100000910', 900, pg_temp.t(), null, 'mS0');
select pg_temp.mov('mS1', 's10', 950);
select pg_temp.doc('dS1', 31, '310100000910', 950, pg_temp.t() - interval '1 second', null, 'mS1');
select pg_temp.mov('mV', 's11', 777);
select pg_temp.doc('dV', 32, '310100000911', 777, pg_temp.t() - interval '8 days', null, 'mV');
select pg_temp.mov('mF0', 's11', 778);
select pg_temp.doc('dF0', 33, '310100000911', 778, pg_temp.t(), null, 'mF0');
select pg_temp.mov('mF1', 's11', 779);
select pg_temp.doc('dF1', 34, '310100000911', 779, pg_temp.t() - interval '1 second', null, 'mF1');

create temp table _n209 on commit drop as
select (select count(*) from public.cash_movements) as movs, (select count(*) from public.documents) as docs;
grant select on _n209 to public;

-- ═══ B. Lo histórico no entra al cruce, a la cola ni a los avisos; lo nuevo sí ════════════════════════════════════
select pg_temp.leer('o1', c.owner_id) from _c209 c;
select pg_temp.leer('m1', c.mgr) from _c209 c;
insert into _r209 (caso, ok, detalle)
select '10 una histórica con foto y pago NO aparece en el cruce (owner ni manager); una nueva con foto y pago sí, «conciliada»',
       pg_temp.e('o1', 'fH1') = 'AUSENTE' and pg_temp.e('m1', 'fH1') = 'AUSENTE'
       and pg_temp.e('o1', 'fN1') = 'conciliada' and pg_temp.e('m1', 'fN1') = 'conciliada',
       concat_ws(' | ', pg_temp.e('o1', 'fH1'), pg_temp.e('o1', 'fN1'), left(pg_temp.a('o1'), 80));
insert into _r209 (caso, ok, detalle)
select '11 la histórica sin recepción y la de emisor no conocido NO salen (ni «FE sin recepción» ni «Para revisar»)',
       pg_temp.e('o1', 'fH2') = 'AUSENTE' and pg_temp.e('o1', 'fH3') = 'AUSENTE'
       and not exists (select 1 from _j209 j, jsonb_array_elements(j.v -> 'comprobantes') x
                        where j.k = 'o1' and (x ->> 'id')::uuid in (pg_temp.id('fH2'), pg_temp.id('fH3'), pg_temp.id('fH1'), pg_temp.id('fH5'),
                                                                     pg_temp.id('fG1'), pg_temp.id('fG2'), pg_temp.id('fB1'))),
       concat_ws(' | ', pg_temp.e('o1', 'fH2'), pg_temp.e('o1', 'fH3'));
insert into _r209 (caso, ok, detalle)
select '12 el borde: emitida justo en el corte entra (nueva); un segundo antes queda afuera (histórica)',
       pg_temp.e('o1', 'fB0') <> 'AUSENTE' and pg_temp.e('o1', 'fB1') = 'AUSENTE',
       concat_ws(' | ', pg_temp.e('o1', 'fB0'), pg_temp.e('o1', 'fB1'));
insert into _r209 (caso, ok, detalle)
select '13 la foto de la histórica sigue en la Bandeja como antes (sin FE cruzada: «falta FE»), no se pierde',
       pg_temp.re('o1', 'dH1') in ('falta_fe', 'falta_fe_vencida'),
       pg_temp.re('o1', 'dH1');
insert into _r209 (caso, ok, detalle)
select '14 la NC nueva de una factura histórica no va a «Para revisar»: sale como nota_credito con el motivo',
       pg_temp.e('o1', 'nN5') = 'nota_credito' and (pg_temp.cj('o1', 'nN5') ->> 'motivo') like '%histórica%',
       concat_ws(' | ', pg_temp.e('o1', 'nN5'), pg_temp.cj('o1', 'nN5') ->> 'motivo');
insert into _r209 (caso, ok, detalle)
select '15 borde de las notas: NC nueva de una factura emitida JUSTO en el corte se une a ella; de una un segundo antes sale con el motivo; una NC un segundo antes del corte queda afuera',
       pg_temp.e('o1', 'nNb0') = 'nota_credito' and pg_temp.cj('o1', 'nNb0') ->> 'factura_id' = pg_temp.id('fNb0')::text
       and pg_temp.cj('o1', 'nNb0') ->> 'motivo' is null
       and pg_temp.e('o1', 'nNb1') = 'nota_credito' and pg_temp.cj('o1', 'nNb1') ->> 'factura_id' is null
       and (pg_temp.cj('o1', 'nNb1') ->> 'motivo') like '%histórica%'
       and pg_temp.e('o1', 'fNb1') = 'AUSENTE' and pg_temp.e('o1', 'nNb2') = 'AUSENTE'
       and (pg_temp.cj('o1', 'fNb0') ->> 'esperado')::numeric = 3500,
       concat_ws(' | ', pg_temp.e('o1', 'nNb0'), pg_temp.cj('o1', 'nNb0') ->> 'factura_id', pg_temp.e('o1', 'nNb1'),
                 pg_temp.cj('o1', 'nNb1') ->> 'motivo', pg_temp.e('o1', 'nNb2'), pg_temp.cj('o1', 'fNb0') ->> 'esperado');

-- ═══ C. Ni a mano ni en pagos ════════════════════════════════════════════════════════════════════════════════════
select pg_temp.como('res_hist', c.contador, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''prueba'')::text', pg_temp.id('fH2'))) from _c209 c;
select pg_temp.como('res_hist_elegir', c.owner_id, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('fH1'), pg_temp.id('dH1'))) from _c209 c;
select pg_temp.como('res_nueva', c.contador, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''prueba'')::text', pg_temp.id('fR'))) from _c209 c;
insert into _r209 (caso, ok, detalle)
select '20 resolver a mano una histórica: 22023 «histórico» (descartar y elegir), sin fila en fe_cruces; una nueva sí',
       pg_temp.a('res_hist') like 'ERR 22023%histórico%' and pg_temp.a('res_hist_elegir') like 'ERR 22023%histórico%'
       and pg_temp.a('res_nueva') like '{%descartada%'
       and not exists (select 1 from public.fe_cruces x where x.comprobante_id in (pg_temp.id('fH1'), pg_temp.id('fH2'))),
       concat_ws(' | ', pg_temp.a('res_hist'), pg_temp.a('res_hist_elegir'), pg_temp.a('res_nueva'));
select pg_temp.como('res_borde0', c.contador, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''prueba'')::text', pg_temp.id('fB0'))) from _c209 c;
select pg_temp.como('res_borde1', c.contador, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''prueba'')::text', pg_temp.id('fB1'))) from _c209 c;
insert into _r209 (caso, ok, detalle)
select '23 borde del cruce a mano: emitida JUSTO en el corte se resuelve; un segundo antes, 22023 «histórico»',
       pg_temp.a('res_borde0') like '{%descartada%' and pg_temp.a('res_borde1') like 'ERR 22023%histórico%',
       concat_ws(' | ', pg_temp.a('res_borde0'), pg_temp.a('res_borde1'));
select pg_temp.como('grp_borde0', c.mgr, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('mP0'), pg_temp.id('fP0'), pg_temp.id('fP0b'))) from _c209 c;
select pg_temp.como('grp_borde1', c.mgr, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('mP1'), pg_temp.id('fP1'), pg_temp.id('fP1b'))) from _c209 c;
insert into _r209 (caso, ok, detalle)
select '24 borde del pago agrupado: con una emitida JUSTO en el corte se agrupa; con una un segundo antes, 22023 (sin fila)',
       pg_temp.a('grp_borde0') like '{%confirmado%' and pg_temp.a('grp_borde1') like 'ERR 22023%histórica%'
       and not exists (select 1 from public.fe_pago_grupos g where g.cash_movement_id = pg_temp.id('mP1')),
       concat_ws(' | ', pg_temp.a('grp_borde0'), pg_temp.a('grp_borde1'));
select pg_temp.como('grp_hist', c.mgr, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('mG'), pg_temp.id('fG1'), pg_temp.id('fG2'))) from _c209 c;
select pg_temp.como('grp_nueva', c.mgr, format('select public.fe_pago_grupo_confirmar(%L, array[%L, %L]::uuid[])::text', pg_temp.id('mG2'), pg_temp.id('fG3'), pg_temp.id('fG4'))) from _c209 c;
insert into _r209 (caso, ok, detalle)
select '21 un pago no agrupa facturas históricas (22023, sin fila en fe_pago_grupos); dos nuevas sí',
       pg_temp.a('grp_hist') like 'ERR 22023%histórica%' and pg_temp.a('grp_nueva') like '{%confirmado%'
       and not exists (select 1 from public.fe_pago_grupos g where g.cash_movement_id = pg_temp.id('mG')),
       concat_ws(' | ', pg_temp.a('grp_hist'), pg_temp.a('grp_nueva'));
select pg_temp.leer('o2', c.owner_id) from _c209 c;
insert into _r209 (caso, ok, detalle)
select '22 las históricas no salen como facturas libres para un pago (pago_via null de un histórico no aparece)',
       pg_temp.e('o2', 'fG1') = 'AUSENTE' and pg_temp.e('o2', 'fG2') = 'AUSENTE' and pg_temp.cj('o2', 'fG3') ->> 'pago_via' = 'grupo',
       concat_ws(' | ', pg_temp.e('o2', 'fG1'), pg_temp.cj('o2', 'fG3') ->> 'pago_via');

-- ═══ F. Fotos de antes del corte: ni en la cola de F3 ni se confirman (doble costo, 208) ══════════════════════════
create temp table _f209 on commit drop as
select (select count(*) from public.inv_foto_lineas) as fl, (select count(*) from public.inv_movimientos) as mv;
grant select on _f209 to public;
insert into _r209 (caso, ok, detalle)
select '50 la conciliación ve las fotos como antes (sin FE): recibo sin FE ×2 y falta FE vencida ×3',
       pg_temp.re('o1', 'dS0') = 'recibo_sin_fe' and pg_temp.re('o1', 'dS1') = 'recibo_sin_fe' and pg_temp.re('o1', 'dV') = 'falta_fe_vencida'
       and pg_temp.re('o1', 'dF0') = 'falta_fe_vencida' and pg_temp.re('o1', 'dF1') = 'falta_fe_vencida',
       concat_ws(' | ', pg_temp.re('o1', 'dS0'), pg_temp.re('o1', 'dS1'), pg_temp.re('o1', 'dV'), pg_temp.re('o1', 'dF0'), pg_temp.re('o1', 'dF1'));
insert into _r209 (caso, ok, detalle)
select '51 cola de F3 (owner y manager): «falta FE» JUSTO en el corte entra; un segundo antes y la vieja, afuera; «recibo sin FE» viejo entra',
       pg_temp.en_cola(c.owner_id, 'dF0') = 'true' and pg_temp.en_cola(c.owner_id, 'dF1') = 'false' and pg_temp.en_cola(c.owner_id, 'dV') = 'false'
       and pg_temp.en_cola(c.owner_id, 'dS0') = 'true' and pg_temp.en_cola(c.owner_id, 'dS1') = 'true'
       and pg_temp.en_cola(c.mgr, 'dS1') = 'true' and pg_temp.en_cola(c.mgr, 'dV') = 'false',
       concat_ws(' | ', pg_temp.en_cola(c.owner_id, 'dF0'), pg_temp.en_cola(c.owner_id, 'dF1'), pg_temp.en_cola(c.owner_id, 'dV'),
                 pg_temp.en_cola(c.owner_id, 'dS0'), pg_temp.en_cola(c.owner_id, 'dS1'))
  from _c209 c;
insert into _a209 select 'conf_f1', pg_temp.confirmar(c.mgr, 'dF1') from _c209 c on conflict (k) do update set v = excluded.v;
insert into _a209 select 'conf_v', pg_temp.confirmar(c.owner_id, 'dV') from _c209 c on conflict (k) do update set v = excluded.v;
insert into _r209 (caso, ok, detalle)
select '52 confirmar una «falta FE» de antes del corte (un segundo antes, o vieja): 22023, sin línea ni movimiento',
       pg_temp.a('conf_f1') like 'ERR 22023%anterior al corte%' and pg_temp.a('conf_v') like 'ERR 22023%anterior al corte%'
       and (select fl from _f209) = (select count(*) from public.inv_foto_lineas)
       and (select mv from _f209) = (select count(*) from public.inv_movimientos),
       concat_ws(' | ', pg_temp.a('conf_f1'), pg_temp.a('conf_v'));
insert into _a209 select 'conf_f0', pg_temp.confirmar(c.mgr, 'dF0') from _c209 c on conflict (k) do update set v = excluded.v;
insert into _a209 select 'conf_s1', pg_temp.confirmar(c.mgr, 'dS1') from _c209 c on conflict (k) do update set v = excluded.v;
insert into _r209 (caso, ok, detalle)
select '53 se confirman la «falta FE» JUSTO en el corte y el «recibo sin FE» de un segundo antes (no emite FE: entra al costo)',
       pg_temp.a('conf_f0') like '{%"resultado": "cuenta"%' and pg_temp.a('conf_s1') like '{%"resultado": "cuenta"%'
       and (select count(*) from public.inv_foto_lineas f where f.document_id in (pg_temp.id('dF0'), pg_temp.id('dS1'))) = 2,
       concat_ws(' | ', pg_temp.a('conf_f0'), pg_temp.a('conf_s1'));

-- ═══ D. Para costos sí (lo que lee F3) ═══════════════════════════════════════════════════════════════════════════
insert into _r209 (caso, ok, detalle)
select '30 las históricas se guardan igual: fe_comprobantes, fe_lineas y fe_comprobantes_pl (precio/costo de F3)',
       (select count(*) from public.fe_comprobantes_pl p where p.id in (pg_temp.id('fH1'), pg_temp.id('fH2'), pg_temp.id('fG1'), pg_temp.id('fB1'))) = 4
       and (select count(*) from public.fe_lineas l where l.comprobante_id in (pg_temp.id('fH1'), pg_temp.id('fH2'), pg_temp.id('fH3'))) = 3
       and (select count(*) from _n209 n where n.movs = (select count(*) from public.cash_movements) and n.docs = (select count(*) from public.documents)) = 1,
       (select count(*) from public.fe_comprobantes_pl p where p.id in (pg_temp.id('fH1'), pg_temp.id('fH2'), pg_temp.id('fG1'), pg_temp.id('fB1')))::text;
insert into _r209 (caso, ok, detalle)
select '31 fe_es_historico: la misma regla (emisión, o recepción si no hay emisión; el corte es «nuevo»)',
       public.fe_es_historico(pg_temp.t(), null) = false
       and public.fe_es_historico(pg_temp.t() - interval '1 second', null) = true
       and public.fe_es_historico(null, pg_temp.t() - interval '1 second') = true
       and public.fe_es_historico(pg_temp.t(), pg_temp.t() - interval '9 days') = false
       and public.fe_es_historico(null, null) is null,
       null;

-- ═══ E. Cambiar el corte en el único lugar mueve todo ════════════════════════════════════════════════════════════
update public.fe_ajustes set corte_historico = pg_temp.t() - interval '60 days';
select pg_temp.leer('o3', c.owner_id) from _c209 c;
select pg_temp.como('res_tras_corte', c.contador, format('select public.fe_cruce_resolver(%L, ''descartar'', null, 0, ''prueba'')::text', pg_temp.id('fH2'))) from _c209 c;
insert into _a209 select 'cola_tras_corte', pg_temp.en_cola(c.owner_id, 'dV') from _c209 c;
insert into _r209 (caso, ok, detalle)
select '40 con el corte 60 días antes (UNA sentencia en fe_ajustes): la H1 vuelve al cruce «conciliada», la NC se une a su factura, la H2 se resuelve y la foto vieja vuelve a la cola',
       pg_temp.e('o3', 'fH1') = 'conciliada' and pg_temp.e('o3', 'fB1') <> 'AUSENTE' and pg_temp.e('o3', 'fH5') <> 'AUSENTE'
       and pg_temp.a('res_tras_corte') like '{%descartada%' and pg_temp.a('cola_tras_corte') = 'true',
       concat_ws(' | ', pg_temp.e('o3', 'fH1'), pg_temp.e('o3', 'fB1'), pg_temp.a('res_tras_corte'), pg_temp.a('cola_tras_corte'));
update public.fe_ajustes set corte_historico = pg_temp.t();

-- ═══ I. Guarda ═════════════════════════════════════════════════════════════════════════════════════════════════
insert into _r209 (caso, ok, detalle)
select '91 la guarda: con la 209 aplicada, correrla otra vez se para sin tocar nada (fe_ajustes ya existe)',
       pg_temp.error_de(
-- @@209_texto@@
       ) like 'P0001 209: fe_ajustes / fe_corte_historico / fe_es_historico ya existen%',
       null;

-- ═══ J. Vuelta atrás ═════════════════════════════════════════════════════════════════════════════════════════════
-- @@209_rollback@@
select pg_temp.leer('o4', c.owner_id) from _c209 c;
insert into _r209 (caso, ok, detalle)
select '90 la vuelta atrás deja las 5 funciones como la 207/208 (md5) y saca fe_ajustes y las 2 funciones nuevas; lo histórico vuelve a verse',
       (select count(*) = 5 and bool_and(md5(regexp_replace(p.prosrc, '\s', '', 'g')) = x.h)
          from (values @@H207@@) x(f, h)
          join pg_proc p on p.proname = x.f and p.pronamespace = 'public'::regnamespace)
       and to_regclass('public.fe_ajustes') is null and to_regprocedure('public.fe_corte_historico()') is null
       and to_regprocedure('public.fe_es_historico(timestamptz,timestamptz)') is null
       and pg_temp.e('o4', 'fH2') <> 'AUSENTE',
       left(coalesce(pg_temp.a('o4'), ''), 120);

-- @@fin@@
select json_build_object('bateria', '209', 'ok', (select count(*) from _r209 where ok), 'fallas', (select count(*) from _r209 where ok is not true),
       'fallaron', (select json_agg(json_build_array(left(caso, 2), left(coalesce(detalle, ''), 200)) order by n) from _r209 where ok is not true));
rollback;
