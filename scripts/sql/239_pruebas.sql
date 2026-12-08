-- 239_pruebas · medidor «Cobertura de fotos» (mig 239, solo lectura). Transacción que termina en ROLLBACK: no deja nada.
-- LOCALES FICTICIOS 'prueba-239a' y 'prueba-239b', cédulas con patrón obvio (3101000239NN), «Proveedor de prueba
-- 239-N», usuarios, sha y montos inventados. Necesita una base con la 216 (fe_conciliacion) y SIN la 239 (staging o un
-- Postgres 16 local armado con local_armar_base.sh). Se arma y se corre con scripts/sql/239_pruebas.py.
-- Nunca contra PROD. MARCADORES (los llena el .py): «-- @@239@@» la 239 (rota a propósito con --mutar) · «-- @@239R@@» su
-- vuelta atrás (sin begin/commit).
-- La ventana de prueba está en el FUTURO (lunes D = hoy + ~400 días): ninguna foto ni FE real de la base cae adentro,
-- así el oráculo es exacto aunque la base tenga datos.
-- Casos: 01–04 oráculo por semana (baldes, sub-baldes, ítems, lectura IA) · 05–07 por local y hasta exclusivo · 08–11
-- regla de candidata y ventana (moneda, otro tipo, descartada, proformas) · 12–14 semana 3 (ronda 2: FE ya unida a otra
-- foto, exacta por confirmar, NC, FE excluida y rechazada) · 15 FE histórica = A (el corte se mueve) · P permisos y
-- validación (P9 tope de 365 días) · S catálogo (stable, definer, search_path, grants) · 90–92 guarda y vuelta atrás.
begin;
set local check_function_bodies = off;
do $esquema239$
begin
  if to_regprocedure('public.fe_conciliacion(text,integer)') is null then
    raise exception '239_pruebas: falta fe_conciliacion (216)';
  end if;
  if to_regprocedure('public.fe_cobertura_fotos(date,date,text)') is not null then
    raise exception '239_pruebas: la 239 ya está aplicada';
  end if;
end
$esquema239$;
-- @@239@@   (aquí va el cuerpo de la 239 sin begin/commit)
create temp table _r239 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r239 to public;
grant usage on sequence _r239_n_seq to public;
create temp table _c239 on commit drop as
select '00000000-0000-4000-8239-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8239-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8239-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8239-0000000000e1'::uuid as cajero,
       date_trunc('week', (now() at time zone 'America/Costa_Rica')::date + 400)::date as d;
grant select on _c239 to public;
insert into public.locations (id, name, is_active) values ('prueba-239a', 'Local de prueba 239a', false),
  ('prueba-239b', 'Local de prueba 239b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 239"}'::jsonb from _c239 c, unnest(array[c.owner_id, c.mgr, c.contador, c.cajero]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c239 c, (values (1, 'owner'), (2, 'manager'), (3, 'contador'), (4, 'cajero')) r(i, rol)
 where p.id = (array[c.owner_id, c.mgr, c.contador, c.cajero])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-239a' from _c239;
insert into public.profile_locations (profile_id, location_id) select cajero, 'prueba-239a' from _c239;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.dd(n integer) returns date language sql stable as $$ select d + n from _c239 $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.dd(n) + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011239' || '310100023900' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000239' || lpad(n::text, 2, '0') $$;
create function pg_temp.fe(n integer, emisor integer, dia integer, total numeric, moneda text default 'CRC',
                           tipo text default 'factura') returns uuid
language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, recibido_en)
  values ('prueba-239a', pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), pg_temp.tt(dia), pg_temp.ced(emisor),
          'Proveedor de prueba 239-' || emisor, moneda, case when moneda = 'CRC' then 1 else 500 end, total, 0, total,
          'prueba-239/' || n || '.xml', md5('239-' || n) || md5('239b-' || n), 'ok', 'prueba-239', pg_temp.tt(dia))
  returning id into i;
  return i;
end $$;
-- foto: con pago (loc no null) o sin pago (loc null); tipo de la IA; ítems [cantidad numérica?, precio numérico?]
create function pg_temp.foto(k text, emisor integer, total numeric, dia integer, loc text default 'prueba-239a',
                             tipo text default 'factura', moneda text default 'CRC', clave integer default null,
                             items jsonb default '[{"cantidad": 1, "precio_unitario": 5}]', rr boolean default false,
                             conf numeric default 0.9, estado text default 'procesado') returns uuid language plpgsql as $$
declare m uuid; d uuid;
begin
  if loc is not null then
    insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
    select c.owner_id, 'egreso_mercaderia', total, 'Prueba 239 ' || k, 'pendiente', loc, pg_temp.tt(dia) from _c239 c returning id into m;
  end if;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-239/' || k || '.jpg', md5('foto-239-' || k), case when clave is not null then pg_temp.clave(clave) end, tipo,
          jsonb_strip_nulls(jsonb_build_object('tipo', tipo, 'proveedor_cedula', case when emisor is not null then pg_temp.ced(emisor) end,
                             'moneda', moneda, 'total', total, 'items', items, 'requiere_revision', rr, 'confianza', conf)),
          estado, m, pg_temp.tt(dia))
  returning id into d;
  return d;
end $$;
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
-- el medidor como el usuario u: la lista de semanas como jsonb (o {"error": …})
create function pg_temp.med(u uuid, desde integer, hasta integer, loc text default null) returns jsonb language plpgsql as $$
declare t text := pg_temp.ver(u, format('select coalesce(jsonb_agg(to_jsonb(x) order by x.semana), ''[]'')::text from public.fe_cobertura_fotos(%L::date, %L::date, %L) x',
                                        pg_temp.dd(desde), pg_temp.dd(hasta), loc));
begin
  return case when t like '[%' then t::jsonb else jsonb_build_object('error', t) end;
end $$;
create function pg_temp.sem(j jsonb, i integer) returns jsonb language sql immutable as
$$ select case when jsonb_typeof(j) = 'array' then coalesce(j -> i, '{}'::jsonb) else '{}'::jsonb end $$;
-- compara las claves pedidas de una semana; devuelve null si todo calza o «clave: esperado≠real, …»
create function pg_temp.dif(got jsonb, esp jsonb) returns text language sql immutable as
$$ select string_agg(e.key || ': ' || e.value::text || '≠' || coalesce(got -> e.key, 'null'::jsonb)::text, ', ' order by e.key)
     from jsonb_each(esp) e where (got -> e.key) is distinct from e.value $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r239 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (todo en la ventana futura: semana 1 = D..D+6, semana 2 = D+7..D+13) ─────────────────────────────────────
-- A1: foto con la clave de su FE (regla 1). 3 ítems, 2 numéricos; requiere revisión; confianza 0,4 (baja)
select pg_temp.fe(1, 1, 1, 10000);
select pg_temp.foto('A1', 1, 10000, 1, clave => 1,
       items => '[{"cantidad":1,"precio_unitario":5},{"cantidad":2,"precio_unitario":3},{"cantidad":null,"precio_unitario":4}]',
       rr => true, conf => 0.4);
-- A2: regla 2 del cruce (misma cédula, mismo total, un día después, única de los dos lados)
select pg_temp.fe(2, 2, 2, 20000);
select pg_temp.foto('A2', 2, 20000, 3);
-- B proforma (con pago): el cruce no mira proformas; FE del mismo emisor y total. 2 ítems sin cantidad; sin confianza
select pg_temp.fe(3, 3, 2, 30000);
select pg_temp.foto('Bprof', 3, 30000, 3, tipo => 'proforma',
       items => '[{"cantidad":null,"precio_unitario":5},{"precio_unitario":5}]', rr => true, conf => null);
-- B sin pago: factura sin pago enlazado (el cruce no la ve), FE del mismo emisor y total
select pg_temp.fe(4, 4, 3, 40000);
select pg_temp.foto('Bsinpago', 4, 40000, 4, loc => null);
-- B por revisar: dos fotos con pago calzan con la misma FE (ninguna exacta) → el cruce las deja «para revisar»
select pg_temp.fe(5, 5, 3, 50000);
select pg_temp.foto('Brev1', 5, 50100, 4);
select pg_temp.foto('Brev2', 5, 50200, 5);
-- B otra cédula: la foto dice cédula 7, la FE de igual total (±₡1) y a 1 día es de la cédula 8
select pg_temp.fe(8, 8, 4, 70000.50);
select pg_temp.foto('Botra', 7, 70000, 5);
-- C (moneda): foto en USD con el mismo número que una FE en colones a 0 días → NO es candidata; emisor 9 nunca mandó FE
select pg_temp.fe(10, 10, 5, 80000);
select pg_temp.foto('Cusd', 9, 80000, 5, moneda => 'USD');
-- C sin pago, sin FE
select pg_temp.foto('Csinpago', 11, 11111, 6, loc => null);
-- semana 2 · C emite FE (el emisor 1 tiene FE, pero ninguna calza) en el local b
select pg_temp.foto('Cemite', 1, 99999, 8, loc => 'prueba-239b');
-- semana 2 · C nunca mandó FE, sin ítems
select pg_temp.foto('Cnunca', 12, 12345, 9, items => '[]');
-- semana 2 · B mismo emisor «vencida»: FE del emisor 6 a +0,5 % y 19 días DESPUÉS (fuera de la ventana del cruce, dentro de ±30)
select pg_temp.fe(6, 6, 29, 60300);
select pg_temp.foto('Bmismo', 6, 60000, 10);
-- excluidas: tipo «otro» y una factura descartada (las dos con FE que calzaría)
select pg_temp.fe(13, 13, 2, 13000);
select pg_temp.foto('Xotro', 13, 13000, 2, tipo => 'otro');
select pg_temp.foto('Xdesc', 13, 13000, 2, estado => 'descartado');
-- proforma SIN candidata (cae en C, no en B): emisor 14, nunca mandó FE
select pg_temp.foto('Cprof', 14, 14141, 9, tipo => 'proforma');
-- semana 3 (ronda 2 del #491) ──────────────────────────────────────────────────────────────────────────────────
-- X2 (I1): la FE 21 ya está unida a OTRA foto (regla 2, día 31). Esta foto del mismo emisor a +0,5 % y 17 días antes
-- (fuera de la ventana del cruce, dentro de ±30) NO tiene FE propia → C emite FE, no B mismo emisor
select pg_temp.fe(21, 21, 31, 21000);
select pg_temp.foto('X2dueña', 21, 21000, 31);
select pg_temp.foto('X2', 21, 21105, 14);
-- X3 (M1): foto con una clave que no es de ninguna FE, exacta con la FE 22 → «exacta por confirmar» → B por revisar (no A)
select pg_temp.fe(22, 22, 15, 22000);
select pg_temp.foto('X3', 22, 22000, 16, clave => 999);
-- X4 (M2): solo hay una NOTA DE CRÉDITO del emisor 23 con el mismo total → no es candidata → C nunca FE
select pg_temp.fe(23, 23, 15, 23000, tipo => 'nota_credito');
select pg_temp.foto('X4', 23, 23000, 16);
-- X5 (M2): FE del emisor 24 reclasificada «personal» y FE del emisor 25 rechazada por Hacienda → no son candidatas → C emite FE
insert into public.fe_clasificaciones (comprobante_id, clase, por, rol)
select pg_temp.fe(24, 24, 15, 24000), 'personal', c.owner_id, 'owner' from _c239 c;
select pg_temp.foto('X5a', 24, 24000, 16);
select pg_temp.fe(25, 25, 15, 25000);
insert into public.fe_respuestas (clave, mensaje, fuente, huella) values (pg_temp.clave(25), 'rechazado', 'prueba-239', md5('r239') || md5('r239b'));
select pg_temp.foto('X5b', 25, 25000, 16);
-- X1 (I2, semana 4): FE del emisor 40 que va a quedar HISTÓRICA (el corte se mueve al día 30 más abajo) y su foto
select pg_temp.fe(40, 40, 22, 40400);
select pg_temp.foto('X1', 40, 40400, 23);

-- ── Casos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
do $casos$
declare
  o uuid := (select owner_id from _c239);
  j jsonb := pg_temp.med(o, 0, 14);
  s1 jsonb := pg_temp.sem(j, 0);
  s2 jsonb := pg_temp.sem(j, 1);
  x text;
begin
  perform pg_temp.ok('00 owner lee 2 semanas', jsonb_typeof(j) = 'array' and jsonb_array_length(j) = 2, left(j::text, 300));
  -- semana 1: A1 A2 · Bprof Bsinpago Brev1 Brev2 Botra · Cusd Csinpago (Xotro y Xdesc no cuentan)
  x := pg_temp.dif(s1, jsonb_build_object('semana', pg_temp.dd(0), 'docs', 9, 'a_docs', 2, 'b_docs', 5, 'c_docs', 2));
  perform pg_temp.ok('01 semana 1: baldes A/B/C', x is null, x);
  x := pg_temp.dif(s1, '{"b_proforma":1,"b_sin_pago":1,"b_por_revisar":2,"b_mismo_emisor":0,"b_otra_cedula":1,"c_sin_pago":1,"c_emite_fe":0,"c_nunca_fe":1}');
  perform pg_temp.ok('02 semana 1: sub-baldes', x is null, x);
  x := pg_temp.dif(s1, '{"items":12,"a_items":4,"b_items":6,"c_items":2,"items_numericos":9,"docs_requiere_revision":2,"docs_confianza_baja":2,"pct_items_numericos":75.0,"pct_requiere_revision":22.2,"pct_confianza_baja":22.2}');
  perform pg_temp.ok('03 semana 1: ítems y lectura IA', x is null, x);
  -- semana 2: Cemite Cnunca Cprof · Bmismo
  x := pg_temp.dif(s2, jsonb_build_object('semana', pg_temp.dd(7), 'docs', 4, 'a_docs', 0, 'b_docs', 1, 'c_docs', 3,
                                         'b_mismo_emisor', 1, 'c_emite_fe', 1, 'c_nunca_fe', 2, 'c_sin_pago', 0, 'b_proforma', 0,
                                         'items', 3, 'b_items', 1, 'c_items', 2, 'items_numericos', 3, 'docs_confianza_baja', 0));
  perform pg_temp.ok('04 semana 2: mismo emisor, emite FE, nunca (con proforma sin candidata)', x is null, x);
  -- por local: a sin las fotos sin pago ni la del local b; b solo Cemite
  j := pg_temp.med(o, 0, 14, 'prueba-239a');
  x := coalesce(pg_temp.dif(pg_temp.sem(j, 0), '{"docs":7,"a_docs":2,"b_docs":4,"c_docs":1,"b_sin_pago":0,"c_sin_pago":0}'), '')
       || coalesce(' | ' || pg_temp.dif(pg_temp.sem(j, 1), '{"docs":3,"c_emite_fe":0}'), '');
  perform pg_temp.ok('05 local a: sin fotos sin pago ni del local b', x = '', x);
  j := pg_temp.med(o, 0, 14, 'prueba-239b');
  perform pg_temp.ok('06 local b: solo su foto', jsonb_typeof(j) = 'array' and jsonb_array_length(j) = 1
                     and pg_temp.dif(pg_temp.sem(j, 0), jsonb_build_object('semana', pg_temp.dd(7), 'docs', 1, 'c_emite_fe', 1)) is null, j::text);
  -- semana 1 sola, sin la 2 (hasta exclusivo)
  j := pg_temp.med(o, 0, 7);
  perform pg_temp.ok('07 hasta es exclusivo', jsonb_typeof(j) = 'array' and jsonb_array_length(j) = 1, left(j::text, 200));
  -- la regla de candidatas: el par Cusd ↔ FE en colones no existe; Botra calza solo por «total idéntico»
  perform pg_temp.ok('08 candidatas: otra moneda no calza',
    not exists (select 1 from public._fe_foto_candidatas(pg_temp.dd(0), pg_temp.dd(14)) c
                 join public.documents d on d.id = c.document_id where d.image_path = 'prueba-239/Cusd.jpg'));
  perform pg_temp.ok('09 candidatas: Botra por total idéntico, no mismo emisor',
    (select bool_and(c.total_identico and not c.mismo_emisor) and count(*) = 1 from public._fe_foto_candidatas(pg_temp.dd(0), pg_temp.dd(14)) c
       join public.documents d on d.id = c.document_id where d.image_path = 'prueba-239/Botra.jpg'));
  perform pg_temp.ok('10 ventana: tipo otro y descartada afuera',
    (select count(*) from public._fe_fotos_ventana(pg_temp.dd(0), pg_temp.dd(14)) f
       join public.documents d on d.id = f.document_id where d.image_path in ('prueba-239/Xotro.jpg', 'prueba-239/Xdesc.jpg')) = 0);
  perform pg_temp.ok('11 ventana: proformas cuentan (2)',
    (select count(*) from public._fe_fotos_ventana(pg_temp.dd(0), pg_temp.dd(14)) f where f.tipo = 'proforma'
        and f.cedula like '3101000239%') = 2);
  -- permisos: solo owner; anon ni siquiera ejecuta
  perform pg_temp.ok('P1 manager 42501', pg_temp.ver((select mgr from _c239), format('select count(*)::text from public.fe_cobertura_fotos(%L, %L)', pg_temp.dd(0), pg_temp.dd(14))) like 'ERR 42501%');
  perform pg_temp.ok('P2 contador 42501', pg_temp.ver((select contador from _c239), format('select count(*)::text from public.fe_cobertura_fotos(%L, %L)', pg_temp.dd(0), pg_temp.dd(14))) like 'ERR 42501%');
  perform pg_temp.ok('P3 cajero 42501', pg_temp.ver((select cajero from _c239), format('select count(*)::text from public.fe_cobertura_fotos(%L, %L)', pg_temp.dd(0), pg_temp.dd(14))) like 'ERR 42501%');
  perform pg_temp.ok('P4 sin sesión 42501', pg_temp.ver(null, format('select count(*)::text from public.fe_cobertura_fotos(%L, %L)', pg_temp.dd(0), pg_temp.dd(14))) like 'ERR 42501%');
  perform pg_temp.ok('P5 authenticated no ejecuta las internas',
    pg_temp.ver(o, format('select count(*)::text from public._fe_foto_candidatas(%L, %L)', pg_temp.dd(0), pg_temp.dd(14))) like 'ERR 42501%'
    and pg_temp.ver(o, format('select count(*)::text from public._fe_fotos_ventana(%L, %L)', pg_temp.dd(0), pg_temp.dd(14))) like 'ERR 42501%');
  perform pg_temp.ok('P6 ventana al revés 22023', pg_temp.ver(o, format('select count(*)::text from public.fe_cobertura_fotos(%L, %L)', pg_temp.dd(14), pg_temp.dd(0))) like 'ERR 22023%');
  perform pg_temp.ok('P7 ventana de más de 92 días 22023', pg_temp.ver(o, format('select count(*)::text from public.fe_cobertura_fotos(%L, %L)', pg_temp.dd(0), pg_temp.dd(93))) like 'ERR 22023%');
  perform pg_temp.ok('P8 anon no ejecuta', not has_function_privilege('anon', 'public.fe_cobertura_fotos(date,date,text)', 'execute'));
  -- catálogo: nada puede escribir (stable), definer solo la pública, search_path fijo en las tres
  perform pg_temp.ok('S1 las tres stable con search_path fijo',
    (select count(*) from pg_proc p where p.oid in ('public.fe_cobertura_fotos(date,date,text)'::regprocedure,
        'public._fe_foto_candidatas(date,date,jsonb)'::regprocedure, 'public._fe_fotos_ventana(date,date)'::regprocedure)
        and p.provolatile = 's' and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')) = 3);
  perform pg_temp.ok('S2 definer solo fe_cobertura_fotos',
    (select prosecdef from pg_proc where oid = 'public.fe_cobertura_fotos(date,date,text)'::regprocedure)
    and not (select prosecdef from pg_proc where oid = 'public._fe_foto_candidatas(date,date,jsonb)'::regprocedure)
    and not (select prosecdef from pg_proc where oid = 'public._fe_fotos_ventana(date,date)'::regprocedure));
end
$casos$;

-- ── Ronda 2: semana 3 (I1, M1, M2), tope de 365 días y FE histórica (I2) ────────────────────────────────────────────
do $casos2$
declare
  o uuid := (select owner_id from _c239);
  j jsonb := pg_temp.med(o, 14, 21);
  x text;
  h date := (now() at time zone 'America/Costa_Rica')::date;
begin
  x := pg_temp.dif(pg_temp.sem(j, 0), '{"docs":5,"a_docs":0,"b_docs":1,"c_docs":4,"b_por_revisar":1,"b_mismo_emisor":0,"c_emite_fe":3,"c_nunca_fe":1}');
  perform pg_temp.ok('12 semana 3: FE ya unida, exacta por confirmar, NC, excluida y rechazada', x is null, coalesce(x, '') || ' ' || left(j::text, 300));
  -- fe_conciliacion necesita la sesión de alguien de compras: la del owner, solo para esta lectura
  perform set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, true);
  perform pg_temp.ok('13 X2: la FE ya unida a otra foto no es candidata (con las recepciones)',
    not exists (select 1 from public._fe_foto_candidatas(pg_temp.dd(14), pg_temp.dd(15),
                  (public.fe_conciliacion(null, 30) -> 'recepciones')) c
                 join public.documents d on d.id = c.document_id where d.image_path = 'prueba-239/X2.jpg'));
  perform pg_temp.ok('14 X2: sin recepciones la regla es pura (la FE sí calza)',
    exists (select 1 from public._fe_foto_candidatas(pg_temp.dd(14), pg_temp.dd(15)) c
             join public.documents d on d.id = c.document_id where d.image_path = 'prueba-239/X2.jpg'));
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.ok('P9 desde más de 365 días atrás 22023',
    pg_temp.ver(o, format('select count(*)::text from public.fe_cobertura_fotos(%L, %L)', h - 400, h - 380)) like 'ERR 22023%');
end
$casos2$;
-- X1: el corte pasa al día 30 → la FE 40 (día 22) es histórica y su foto (día 23) queda «fe_historica» → A
update public.fe_ajustes set corte_historico = pg_temp.tt(30);
do $casos3$
declare j jsonb := pg_temp.med((select owner_id from _c239), 21, 28); x text;
begin
  x := pg_temp.dif(pg_temp.sem(j, 0), jsonb_build_object('semana', pg_temp.dd(21), 'docs', 1, 'a_docs', 1, 'b_docs', 0));
  perform pg_temp.ok('15 X1: foto que calza con una FE histórica cuenta como A', x is null, coalesce(x, '') || ' ' || left(j::text, 300));
end
$casos3$;

-- ── Guarda y vuelta atrás ──────────────────────────────────────────────────────────────────────────────────────────
do $g$
begin
  begin
    -- @@239G@@   (aquí va la guarda de la 239, tal cual, como «execute $gq$ … $gq$;»)
    perform pg_temp.ok('90 la guarda frena una segunda corrida', false);
  exception when others then
    perform pg_temp.ok('90 la guarda frena una segunda corrida', sqlerrm like '239: algo de la 239 ya existe%', sqlerrm);
  end;
end
$g$;
-- @@239R@@   (aquí va scripts/sql/239_rollback.sql sin begin/commit)
select pg_temp.ok('91 vuelta atrás: no queda ninguna función',
  to_regprocedure('public.fe_cobertura_fotos(date,date,text)') is null and to_regprocedure('public._fe_foto_candidatas(date,date,jsonb)') is null
  and to_regprocedure('public._fe_fotos_ventana(date,date)') is null);
select pg_temp.ok('92 fe_conciliacion intacta', (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
  where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) = '1d361f8a4ca16ba4135749c265276678');

select jsonb_agg(jsonb_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n)::text as r239 from _r239;
rollback;
