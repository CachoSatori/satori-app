-- 216_pruebas · reglas del cruce exacto (mig 216). Transacción que termina en ROLLBACK: no deja nada.
-- LOCALES FICTICIOS 'prueba-216a' y 'prueba-216b', cédulas con patrón obvio (3101000216NN), «Proveedor de prueba 216-N»,
-- usuarios, sha y montos inventados. Necesita una base CON la 212 y SIN la 216 (staging o un Postgres 16 local armado con
-- `HASTA=215 bash scripts/sql/local_armar_base.sh <base>` + preludios con --local: R38).
-- Se arma y se corre con scripts/sql/216_pruebas.py (--armar [--local] | --psql "<conexión>" [--local] [--mutar todas | X]).
-- Nunca contra PROD. MARCADORES (los llena el .py): preludio · la 216 (rota a propósito con --mutar) · la 216 y su vuelta
-- atrás como texto · el md5 del cuerpo de la 216 armada.
-- Corte de los escenarios RELATIVO a hoy (T = hace 40 días, 00:00 CR), moviendo fe_ajustes (como la 209, 211, 212 y 214).
-- Casos: 1x «exacta» y la rival (el caso del dueño) · 2–5 competencia real y bordes de D12 · 6 lo que ya cruzaba solo
-- · 7 interruptor · 8 un toque · 10–14 refacturación con evidencia · 20–24 clave mal leída · P permisos · C contrato
-- · 90–93 guarda y vuelta atrás.
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema216$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null then
    raise exception '216_pruebas: falta la 212';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fe_conciliacion') is distinct from '39d116d5b3cac91da3db442388fbde0c' then
    raise exception '216_pruebas: fe_conciliacion no es la de la 212 (¿la 216 ya está aplicada?)';
  end if;
end
$esquema216$;
create temp table _r216 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r216 to public;
grant usage on sequence _r216_n_seq to public;
create temp table _j216 (k text primary key, v jsonb) on commit drop;
grant all on _j216 to public;
create temp table _id216 (k text primary key, id uuid) on commit drop;
grant all on _id216 to public;

create temp table _c216 on commit drop as
select '00000000-0000-4000-8216-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8216-0000000000a1'::uuid as mgr,      -- manager del local a
       '00000000-0000-4000-8216-0000000000a3'::uuid as mgrb,     -- manager del local b
       '00000000-0000-4000-8216-0000000000e2'::uuid as cajero;   -- cajero del local a
grant select on _c216 to public;
insert into public.locations (id, name, is_active) values ('prueba-216a', 'Local de prueba 216a', false),
  ('prueba-216b', 'Local de prueba 216b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 216"}'::jsonb from _c216 c, unnest(array[c.owner_id, c.mgr, c.mgrb, c.cajero]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c216 c, (values (1, 'owner'), (2, 'manager'), (3, 'manager'), (4, 'cajero')) r(i, rol)
 where p.id = (array[c.owner_id, c.mgr, c.mgrb, c.cajero])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-216a' from _c216;
insert into public.profile_locations (profile_id, location_id) select mgrb, 'prueba-216b' from _c216;
insert into public.profile_locations (profile_id, location_id) select cajero, 'prueba-216a' from _c216;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id216 where _id216.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(40) + time '00:00') at time zone 'America/Costa_Rica' $$;
-- 10:00 CR del día T + n (n negativo: antes del corte)
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(40) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011226' || '310100021600' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;   -- código de seguridad distinto por FE (como Hacienda)
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000216' || lpad(n::text, 2, '0') $$;
-- factura leída «ok» con UNA línea (código, cantidad)
create function pg_temp.fe(k text, n integer, emisor integer, emision timestamptz, total numeric, codigo text default 'CAJA',
                           cant numeric default 1, loc text default 'prueba-216a') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256,
                                      estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), 'factura', '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor), 'Proveedor de prueba 216-' || emisor,
          'CRC', 1, total, 0, total, 'prueba-216/' || n || '.xml', md5('216-' || n) || md5('216b-' || n), 'ok', 'prueba-216', emision)
  returning id into i;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', codigo, 'Renglón de prueba 216', cant, 'Unid', null, total / cant, total, total, 0, total);
  insert into _id216 values (k, i);
  return i;
end $$;
-- recepción de la Bandeja: pago PENDIENTE en Caja + foto con cédula, total y (opcional) clave leída
create function pg_temp.foto(k text, emisor integer, total numeric, cuando timestamptz, clave text default null,
                             loc text default 'prueba-216a') returns uuid language plpgsql as $$
declare m uuid; d uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, created_at)
  select c.owner_id, 'egreso_mercaderia', total, 'Prueba 216 ' || k, 'pendiente', loc, cuando from _c216 c returning id into m;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-216/' || k || '.jpg', md5('foto-216-' || k), clave, 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(emisor), 'moneda', 'CRC', 'total', total, 'clave_fe', clave),
          'procesado', m, cuando)
  returning id into d;
  insert into _id216 values (k, d);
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
create function pg_temp.leer(k text, u uuid default null, loc text default 'prueba-216a') returns text language plpgsql as $$
declare t text := pg_temp.ver(coalesce(u, (select owner_id from _c216)), format('select public.fe_conciliacion(%L, 400)::text', loc));
begin
  insert into _j216 values (k, case when t like '{%' then t::jsonb end) on conflict on constraint _j216_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j216 where _j216.k = $1 $$;
create function pg_temp.cj(k text, comp text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'comprobantes') x where x ->> 'id' = pg_temp.id(comp)::text $$;
create function pg_temp.e(k text, comp text) returns text language sql as $$ select coalesce(pg_temp.cj(k, comp) ->> 'estado', 'AUSENTE') $$;
create function pg_temp.rj(k text, doc text) returns jsonb language sql as
$$ select x from jsonb_array_elements(pg_temp.j(k) -> 'recepciones') x where x ->> 'document_id' = pg_temp.id(doc)::text $$;
create function pg_temp.re(k text, doc text) returns text language sql as $$ select coalesce(pg_temp.rj(k, doc) ->> 'estado', 'AUSENTE') $$;
-- candidatas de una factura: «k1,k2» en el orden que las manda la base (por nombre de la tabla de ids)
create function pg_temp.cands(k text, comp text) returns text language sql as
$$ select coalesce(string_agg(i.k, ',' order by x.o), '') from jsonb_array_elements(pg_temp.cj(k, comp) -> 'candidatos') with ordinality x(c, o)
     join _id216 i on i.id::text = x.c ->> 'document_id' $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r216 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t();
-- 1 · el caso del dueño: F1 y la recepción R1 el mismo día con diferencia 0; la «rival» F1r 19 días antes, dentro del
--     margen (1 % / ₡100) pero no exacta
select pg_temp.fe('f1', 1, 1, pg_temp.tt(30), 10000);
select pg_temp.fe('f1r', 2, 1, pg_temp.tt(11), 10050);
select pg_temp.foto('r1', 1, 10000, pg_temp.tt(30));
-- 2 · competencia real: una recepción exacta de DOS facturas
select pg_temp.fe('f2a', 3, 2, pg_temp.tt(20), 5000, 'A2');
select pg_temp.fe('f2b', 4, 2, pg_temp.tt(21), 5000, 'B2');
select pg_temp.foto('r2', 2, 5000, pg_temp.tt(20));
-- 3 · competencia real: DOS recepciones exactas de una factura
select pg_temp.fe('f3', 5, 3, pg_temp.tt(20), 7000);
select pg_temp.foto('r3a', 3, 7000, pg_temp.tt(20));
select pg_temp.foto('r3b', 3, 7000, pg_temp.tt(21));
-- 4 · D12: a 4 días ya no es exacta (con rival aparente)
select pg_temp.fe('f4', 6, 4, pg_temp.tt(20), 8000);
select pg_temp.fe('f4r', 7, 4, pg_temp.tt(22), 8040);
select pg_temp.foto('r4', 4, 8000, pg_temp.tt(24));
-- 5 · D12 en el borde: diferencia ₡1 y 3 días → exacta (con rival aparente)
select pg_temp.fe('f5', 8, 5, pg_temp.tt(20), 9000);
select pg_temp.fe('f5r', 9, 5, pg_temp.tt(25), 9050);
select pg_temp.foto('r5', 5, 9001, pg_temp.tt(23));
-- 25 · diferencia ₡2 (no exacta) con rival aparente → sigue para revisar
select pg_temp.fe('f25', 10, 25, pg_temp.tt(20), 2000);
select pg_temp.fe('f25r', 11, 25, pg_temp.tt(35), 2030);
select pg_temp.foto('r25', 25, 2002, pg_temp.tt(20));
-- 6 · lo que la regla 2 ya cruzaba sola (única de los dos lados) no cambia de método
select pg_temp.fe('f6', 12, 6, pg_temp.tt(20), 6000);
select pg_temp.foto('r6', 6, 6000, pg_temp.tt(20));
-- 6c · una conciliada de hoy (regla 2, foto sin clave) no se pierde porque aparezca una foto de clave ignorada que calza
select pg_temp.fe('f26', 13, 26, pg_temp.tt(20), 2600);
select pg_temp.foto('r26', 26, 2600, pg_temp.tt(20));
select pg_temp.foto('r26b', 26, 2610, pg_temp.tt(21), 'ZZZ-26');
-- 10 · refacturación con evidencia: mismo total, mismas líneas, a 2 días
select pg_temp.fe('f10a', 20, 10, pg_temp.tt(20), 4000, 'X10', 2);
select pg_temp.fe('f10b', 21, 10, pg_temp.tt(22), 4000, 'X10', 2);
-- 11 · mismo total, OTRAS líneas → no es refacturación
select pg_temp.fe('f11a', 22, 11, pg_temp.tt(20), 4000, 'X11', 2);
select pg_temp.fe('f11b', 23, 11, pg_temp.tt(22), 4000, 'Y11', 2);
-- 12 · total «parecido» (₡30, dentro del margen) y mismas líneas → ya no alcanza
select pg_temp.fe('f12a', 24, 12, pg_temp.tt(20), 4000, 'X12', 2);
select pg_temp.fe('f12b', 25, 12, pg_temp.tt(22), 4030, 'X12', 2);
-- 13 · una referencia a la otra (código 04, no sustituye), totales y líneas distintos → refacturación
select pg_temp.fe('f13a', 26, 13, pg_temp.tt(20), 3000, 'X13');
select pg_temp.fe('f13b', 27, 13, pg_temp.tt(28), 9000, 'Y13');
insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id('f13b'), 1, '01', '04', pg_temp.clave(26));
-- 14 · mismo total y mismas líneas a 9 días → fuera de la ventana de 7
select pg_temp.fe('f14a', 28, 14, pg_temp.tt(15), 4000, 'X14', 2);
select pg_temp.fe('f14b', 29, 14, pg_temp.tt(24), 4000, 'X14', 2);
-- 20 · la foto trae una clave que no es clave (no tiene 50 dígitos) → se ignora y juega la regla 2
select pg_temp.fe('f20', 40, 20, pg_temp.tt(20), 2500);
select pg_temp.foto('r20', 20, 2500, pg_temp.tt(20), '123-ABC');
-- 21 · clave de 50 dígitos mal leída (3 posiciones) de UNA factura del mismo emisor → clave_parecida; cruza por regla 2
select pg_temp.fe('f21', 41, 21, pg_temp.tt(20), 3300);
select pg_temp.foto('r21', 21, 3300, pg_temp.tt(20), overlay(overlay(overlay(pg_temp.clave(41) placing '9' from 30) placing '9' from 31) placing '8' from 40));
-- 22 · la de clave parecida va PRIMERA en las candidatas aunque otra calce mejor por monto (r22x también es candidata de
--      f22b, así que nadie cruzaba solo)
select pg_temp.fe('f22', 42, 22, pg_temp.tt(20), 2000);
select pg_temp.fe('f22b', 45, 22, pg_temp.tt(25), 2020, 'OTRO22');
select pg_temp.foto('r22x', 22, 2005, pg_temp.tt(20));
select pg_temp.foto('r22y', 22, 2010, pg_temp.tt(21), overlay(pg_temp.clave(42) placing '77' from 33));
-- 23 · la clave de una FE que SÍ existe sigue mandando (regla 1)
select pg_temp.fe('f23', 43, 23, pg_temp.tt(20), 1800);
select pg_temp.foto('r23', 23, 1800, pg_temp.tt(22), pg_temp.clave(43));
-- 24 · foto anterior al corte con clave mal leída ↔ FE histórica del mismo emisor y monto → «Con FE histórica»
select pg_temp.fe('h24', 44, 24, pg_temp.tt(-5), 1500);
select pg_temp.foto('r24', 24, 1500, pg_temp.tt(-3), 'XYZ');
-- 27 · (ronda 2) la gemela de una refacturación (mismo total y mismas líneas a 5 días) no es rival «aparente»
select pg_temp.fe('f27', 60, 27, pg_temp.tt(20), 2700, 'X27', 2);
select pg_temp.fe('f27r', 61, 27, pg_temp.tt(25), 2700, 'X27', 2);
select pg_temp.foto('r27', 27, 2700, pg_temp.tt(20));
-- 28 · (ronda 2) una factura que sustituye a otra (código 05, 212 D9) no se vuelve «exacta» aunque calce
select pg_temp.fe('f28old', 62, 31, pg_temp.tt(15), 5500, 'Y28');
select pg_temp.fe('f28', 63, 28, pg_temp.tt(20), 2800, 'X28');
select pg_temp.fe('f28r', 64, 28, pg_temp.tt(30), 2850, 'Z28');
insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id('f28'), 1, '01', '05', pg_temp.clave(62));
select pg_temp.foto('r28', 28, 2800, pg_temp.tt(20));
-- 29 · (ronda 2) la foto de OTRO local no es candidata (filtro de local de la regla 2)
select pg_temp.fe('f29', 65, 29, pg_temp.tt(20), 2900);
select pg_temp.foto('r29', 29, 2900, pg_temp.tt(20), null, 'prueba-216b');
-- P · local b (el manager del local a no lo ve)
select pg_temp.fe('fb', 50, 30, pg_temp.tt(30), 10000, 'CAJA', 1, 'prueba-216b');
select pg_temp.fe('fbr', 51, 30, pg_temp.tt(11), 10050, 'CAJA', 1, 'prueba-216b');
select pg_temp.foto('rb', 30, 10000, pg_temp.tt(30), null, 'prueba-216b');

-- ── antes (la 212) ──
select pg_temp.leer('antes');
select pg_temp.leer('antes_todos', null, null);

-- ── la 216 ──
-- @@216@@

select pg_temp.leer('o1');

-- ═══ 1. «Exacta» e inequívoca: el caso del dueño ═══════════════════════════════════════════════════════════════════
select pg_temp.ok('1a la factura exacta del mismo día con rival aparente → exacta_por_confirmar, método exacta, con SU recepción',
  pg_temp.e('antes', 'f1') = 'para_revisar' and pg_temp.e('o1', 'f1') = 'exacta_por_confirmar'
  and pg_temp.cj('o1', 'f1') ->> 'metodo' = 'exacta' and pg_temp.cj('o1', 'f1') ->> 'document_id' = pg_temp.id('r1')::text
  and (pg_temp.cj('o1', 'f1') ->> 'diferencia')::numeric = 0 and pg_temp.cj('o1', 'f1') ->> 'motivo' like 'misma plata%',
  pg_temp.cj('o1', 'f1')::text);
select pg_temp.ok('1b la rival que se queda sin candidatas vuelve a «en espera», sin aviso ni candidatas',
  pg_temp.e('antes', 'f1r') = 'para_revisar' and pg_temp.e('o1', 'f1r') = 'espera_recepcion'
  and pg_temp.cj('o1', 'f1r') ->> 'motivo' is null and jsonb_array_length(pg_temp.cj('o1', 'f1r') -> 'candidatos') = 0,
  pg_temp.cj('o1', 'f1r')::text);
select pg_temp.ok('1c Caja igual hasta el toque: la foto (pago pendiente) sigue «para revisar», sin factura unida, y dice de qué factura es la exacta',
  pg_temp.re('antes', 'r1') = 'para_revisar' and pg_temp.re('o1', 'r1') = 'para_revisar'
  and pg_temp.rj('o1', 'r1') ->> 'comprobante_id' is null and pg_temp.rj('o1', 'r1') ->> 'exacta_de' = pg_temp.id('f1')::text
  and pg_temp.rj('o1', 'r1') ->> 'pago_estado' = 'pendiente',
  pg_temp.rj('o1', 'r1')::text);
select pg_temp.ok('1d la exacta trae su candidata marcada exacta (para el toque)',
  pg_temp.cands('o1', 'f1') = 'r1' and (pg_temp.cj('o1', 'f1') -> 'candidatos' -> 0 ->> 'exacta')::boolean,
  pg_temp.cj('o1', 'f1') ->> 'candidatos');
select pg_temp.ok('1e una «por confirmar» no cuenta como cruzada para los costos (inv_compras_sincronizar solo usa conciliada / montos distintos)',
  pg_temp.e('o1', 'f1') not in ('conciliada', 'montos_distintos'));

-- ═══ 2–5. Competencia real y bordes de D12 ═════════════════════════════════════════════════════════════════════════
select pg_temp.ok('2 una recepción exacta de DOS facturas → las dos siguen para revisar (competencia real)',
  pg_temp.e('o1', 'f2a') = 'para_revisar' and pg_temp.e('o1', 'f2b') = 'para_revisar', pg_temp.e('o1', 'f2a') || '/' || pg_temp.e('o1', 'f2b'));
select pg_temp.ok('3 DOS recepciones exactas de una factura → para revisar con las dos',
  pg_temp.e('o1', 'f3') = 'para_revisar' and pg_temp.cands('o1', 'f3') = 'r3a,r3b', pg_temp.e('o1', 'f3') || ' ' || pg_temp.cands('o1', 'f3'));
select pg_temp.ok('4 D12: a 4 días ya no es exacta → para revisar (con su rival)',
  pg_temp.e('o1', 'f4') = 'para_revisar' and pg_temp.e('o1', 'f4r') = 'para_revisar', pg_temp.e('o1', 'f4') || '/' || pg_temp.e('o1', 'f4r'));
select pg_temp.ok('5 D12 en el borde (diferencia ₡1 y 3 días) → exacta; la rival vuelve a en espera',
  pg_temp.e('o1', 'f5') = 'exacta_por_confirmar' and pg_temp.e('o1', 'f5r') = 'espera_recepcion',
  pg_temp.e('o1', 'f5') || '/' || pg_temp.e('o1', 'f5r'));
select pg_temp.ok('25 diferencia ₡2 → no es exacta: sigue para revisar',
  pg_temp.e('o1', 'f25') = 'para_revisar' and pg_temp.e('o1', 'f25r') = 'para_revisar', pg_temp.e('o1', 'f25') || '/' || pg_temp.e('o1', 'f25r'));
select pg_temp.ok('6 lo que la regla 2 ya cruzaba solo (única de los dos lados) sigue conciliada por cédula, total y fecha',
  pg_temp.e('antes', 'f6') = 'conciliada' and pg_temp.e('o1', 'f6') = 'conciliada'
  and pg_temp.cj('o1', 'f6') ->> 'metodo' = 'cedula_total_fecha' and pg_temp.cj('o1', 'f6') ->> 'document_id' = pg_temp.id('r6')::text,
  pg_temp.cj('o1', 'f6') ->> 'metodo');
select pg_temp.ok('6b ninguna conciliada de antes cambia de pareja',
  not exists (select 1 from jsonb_array_elements(pg_temp.j('antes') -> 'comprobantes') a
               where a ->> 'estado' = 'conciliada'
                 and (pg_temp.cj('o1', (select i.k from _id216 i where i.id::text = a ->> 'id')) ->> 'estado' <> 'conciliada'
                      or pg_temp.cj('o1', (select i.k from _id216 i where i.id::text = a ->> 'id')) ->> 'document_id' is distinct from a ->> 'document_id')));

select pg_temp.ok('6c una conciliada de hoy no se pierde por una foto de clave ignorada que también calza (la foto queda sin FE)',
  pg_temp.e('antes', 'f26') = 'conciliada' and pg_temp.e('o1', 'f26') = 'conciliada'
  and pg_temp.cj('o1', 'f26') ->> 'document_id' = pg_temp.id('r26')::text and pg_temp.re('o1', 'r26b') like 'falta_fe%',
  pg_temp.e('o1', 'f26') || ' ' || pg_temp.re('o1', 'r26b'));

-- ═══ 10–14. Refacturación solo con evidencia ═══════════════════════════════════════════════════════════════════════
select pg_temp.ok('10 mismo total, mismas líneas, a 2 días → posible refacturación (las dos)',
  pg_temp.e('o1', 'f10a') = 'para_revisar' and pg_temp.e('o1', 'f10b') = 'para_revisar'
  and pg_temp.cj('o1', 'f10a') ->> 'motivo' like 'posible refacturación:%', pg_temp.cj('o1', 'f10a') ->> 'motivo');
select pg_temp.ok('11 mismo total con otras líneas → no es refacturación (antes sí)',
  pg_temp.e('antes', 'f11a') = 'para_revisar' and pg_temp.e('o1', 'f11a') = 'espera_recepcion' and pg_temp.e('o1', 'f11b') = 'espera_recepcion',
  pg_temp.e('o1', 'f11a') || '/' || pg_temp.e('o1', 'f11b'));
select pg_temp.ok('12 total parecido (dentro del margen) y mismas líneas → ya no alcanza (antes sí)',
  pg_temp.e('antes', 'f12a') = 'para_revisar' and pg_temp.e('o1', 'f12a') = 'espera_recepcion' and pg_temp.e('o1', 'f12b') = 'espera_recepcion',
  pg_temp.e('o1', 'f12a') || '/' || pg_temp.e('o1', 'f12b'));
select pg_temp.ok('13 una factura referencia a la otra (212) → refacturación aunque totales y líneas sean otros',
  pg_temp.e('antes', 'f13a') = 'espera_recepcion' and pg_temp.e('o1', 'f13a') = 'para_revisar' and pg_temp.e('o1', 'f13b') = 'para_revisar',
  pg_temp.e('o1', 'f13a') || '/' || pg_temp.e('o1', 'f13b'));
select pg_temp.ok('14 mismo total y mismas líneas a 9 días → fuera de la ventana de 7',
  pg_temp.e('o1', 'f14a') = 'espera_recepcion' and pg_temp.e('o1', 'f14b') = 'espera_recepcion',
  pg_temp.e('o1', 'f14a') || '/' || pg_temp.e('o1', 'f14b'));

-- ═══ 20–24. La clave mal leída no bloquea ══════════════════════════════════════════════════════════════════════════
select pg_temp.ok('20 clave que no es clave → se ignora: la foto calza exacta y queda POR CONFIRMAR (nunca se concilia sola, D2); en Caja la foto sigue igual',
  pg_temp.e('antes', 'f20') = 'espera_recepcion' and pg_temp.e('o1', 'f20') = 'exacta_por_confirmar'
  and pg_temp.cj('o1', 'f20') ->> 'document_id' = pg_temp.id('r20')::text
  and (pg_temp.rj('o1', 'r20') ->> 'clave_ignorada')::boolean and pg_temp.re('o1', 'r20') = pg_temp.re('antes', 'r20')
  and pg_temp.rj('o1', 'r20') ->> 'comprobante_id' is null and pg_temp.rj('o1', 'r20') ->> 'exacta_de' = pg_temp.id('f20')::text,
  pg_temp.e('o1', 'f20') || ' ' || pg_temp.re('o1', 'r20'));
select pg_temp.ok('21 clave de 50 dígitos mal leída (3 posiciones) de UNA factura → por confirmar y trae clave_parecida = esa factura',
  pg_temp.e('o1', 'f21') = 'exacta_por_confirmar' and pg_temp.rj('o1', 'r21') -> 'clave_parecida' ->> 'id' = pg_temp.id('f21')::text
  and pg_temp.rj('o1', 'r21') -> 'clave_parecida' ->> 'clave_fin' = right(pg_temp.clave(41), 10),
  pg_temp.rj('o1', 'r21')::text);
select pg_temp.ok('22 la de clave parecida va primera en las candidatas (aunque otra calce mejor por monto)',
  pg_temp.e('o1', 'f22') = 'para_revisar' and pg_temp.cands('o1', 'f22') = 'r22y,r22x'
  and (pg_temp.cj('o1', 'f22') -> 'candidatos' -> 0 ->> 'clave_parecida')::boolean,
  pg_temp.cands('o1', 'f22'));
select pg_temp.ok('23 la clave de una FE que existe sigue mandando (regla 1, método clave; no se ignora)',
  pg_temp.e('o1', 'f23') = 'conciliada' and pg_temp.cj('o1', 'f23') ->> 'metodo' = 'clave'
  and not (pg_temp.rj('o1', 'r23') ->> 'clave_ignorada')::boolean,
  pg_temp.cj('o1', 'f23') ->> 'metodo');
select pg_temp.ok('24 foto anterior al corte con clave mal leída ↔ FE histórica del mismo emisor y monto → «Con FE histórica»',
  pg_temp.re('antes', 'r24') = 'anterior_al_corte' and pg_temp.re('o1', 'r24') = 'fe_historica'
  and pg_temp.rj('o1', 'r24') -> 'historica' ->> 'id' = pg_temp.id('h24')::text,
  pg_temp.re('antes', 'r24') || ' → ' || pg_temp.re('o1', 'r24'));

-- ═══ 27–29 · ronda 2 ══════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('27 la gemela de una refacturación no cuenta como rival aparente: no hay exacta, sigue para revisar',
  pg_temp.e('o1', 'f27') = 'para_revisar' and pg_temp.cj('o1', 'f27') ->> 'document_id' is null and pg_temp.e('o1', 'f27r') = 'para_revisar',
  pg_temp.e('o1', 'f27') || '/' || pg_temp.e('o1', 'f27r'));
select pg_temp.ok('28 una factura «¿Reemplaza a…?» no toma su foto exacta: sigue para revisar sin foto y la rival no se libera',
  pg_temp.e('o1', 'f28') = 'para_revisar' and pg_temp.cj('o1', 'f28') ->> 'document_id' is null
  and pg_temp.cj('o1', 'f28') ->> 'motivo' like '¿Reemplaza%' and pg_temp.e('o1', 'f28r') = 'para_revisar',
  pg_temp.e('o1', 'f28') || '/' || pg_temp.e('o1', 'f28r'));
select pg_temp.leer('o1_todos', null, null);
select pg_temp.ok('29 la foto de otro local no es candidata (owner ve los dos locales)',
  pg_temp.e('o1_todos', 'f29') = 'espera_recepcion' and pg_temp.re('o1_todos', 'r29') like 'falta_fe%'
  and jsonb_array_length(pg_temp.cj('o1_todos', 'f29') -> 'candidatos') = 0, pg_temp.e('o1_todos', 'f29') || ' ' || pg_temp.re('o1_todos', 'r29'));
select pg_temp.ok('CJ Caja → Pendientes igual: ningún pago pendiente pasa a conciliada ni cambia de factura unida sin un toque',
  not exists (select 1 from jsonb_array_elements(pg_temp.j('antes_todos') -> 'recepciones') a
                join jsonb_array_elements(pg_temp.j('o1_todos') -> 'recepciones') b
                  on b ->> 'document_id' = a ->> 'document_id' and b ->> 'indice' = a ->> 'indice'
               where a ->> 'pago_estado' = 'pendiente'
                 and ((b ->> 'comprobante_id') is distinct from (a ->> 'comprobante_id')
                      or (b ->> 'estado' = 'conciliada' and a ->> 'estado' <> 'conciliada'))));

-- ═══ C. Contrato ═══════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ok('C1 la respuesta dice el interruptor (apagado por defecto) y la columna nace en false',
  (pg_temp.j('o1') ->> 'cruce_exacta_auto')::boolean = false
  and (select a.cruce_exacta_auto = false from public.fe_ajustes a)
  and (select is_nullable = 'NO' and column_default = 'false' from information_schema.columns
        where table_schema = 'public' and table_name = 'fe_ajustes' and column_name = 'cruce_exacta_auto'));
select pg_temp.ok('C2 fuera de estado, motivo, método, candidatas y su recepción, cada comprobante sale igual que antes',
  not exists (select 1 from jsonb_array_elements(pg_temp.j('antes') -> 'comprobantes') a
                join jsonb_array_elements(pg_temp.j('o1') -> 'comprobantes') b on b ->> 'id' = a ->> 'id'
               where (a - 'estado' - 'motivo' - 'metodo' - 'candidatos' - 'document_id' - 'indice' - 'total_recepcion' - 'diferencia'
                        - 'pago_movimiento' - 'pago_estado' - 'pago_via')
                     is distinct from (b - 'estado' - 'motivo' - 'metodo' - 'candidatos' - 'document_id' - 'indice' - 'total_recepcion'
                        - 'diferencia' - 'pago_movimiento' - 'pago_estado' - 'pago_via'))
  and jsonb_array_length(pg_temp.j('antes') -> 'comprobantes') = jsonb_array_length(pg_temp.j('o1') -> 'comprobantes')
  and jsonb_array_length(pg_temp.j('antes') -> 'recepciones') = jsonb_array_length(pg_temp.j('o1') -> 'recepciones'));

-- ═══ P. Permisos ═══════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.leer('mgr', mgr) from _c216;
select pg_temp.leer('mgrb', mgrb, null) from _c216;
select pg_temp.ok('P1 el manager del local a ve la exacta de su local y no la del local b; el del local b ve la suya',
  pg_temp.e('mgr', 'f1') = 'exacta_por_confirmar' and pg_temp.e('mgr', 'fb') = 'AUSENTE'
  and pg_temp.e('mgrb', 'fb') = 'exacta_por_confirmar' and pg_temp.e('mgrb', 'f1') = 'AUSENTE');
select pg_temp.ok('P2 el cajero y anon no leen el cruce (42501 / sin permiso)',
  pg_temp.ver(c.cajero, 'select public.fe_conciliacion(null, 400)::text') like 'ERR 42501%'
  and not has_function_privilege('anon', 'public.fe_conciliacion(text,integer)', 'execute')
  and has_function_privilege('authenticated', 'public.fe_conciliacion(text,integer)', 'execute')
  and (select p.prosecdef and p.proconfig::text like '%search_path=public, pg_temp%' from pg_proc p where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure))
  from _c216 c;

-- ═══ 7. Interruptor ════════════════════════════════════════════════════════════════════════════════════════════════
update public.fe_ajustes set cruce_exacta_auto = true;
select pg_temp.leer('auto');
select pg_temp.ok('7 con el interruptor prendido la exacta se concilia sola (método exacta, sin motivo); también la de clave ignorada',
  pg_temp.e('auto', 'f20') = 'conciliada' and pg_temp.re('auto', 'r20') = 'conciliada'
  and pg_temp.e('auto', 'f1') = 'conciliada' and pg_temp.cj('auto', 'f1') ->> 'metodo' = 'exacta'
  and pg_temp.cj('auto', 'f1') ->> 'document_id' = pg_temp.id('r1')::text and pg_temp.cj('auto', 'f1') ->> 'motivo' is null
  and pg_temp.e('auto', 'f1r') = 'espera_recepcion' and pg_temp.re('auto', 'r1') = 'conciliada'
  and (pg_temp.j('auto') ->> 'cruce_exacta_auto')::boolean,
  pg_temp.cj('auto', 'f1')::text);
update public.fe_ajustes set cruce_exacta_auto = false;

-- ═══ 8. Un toque ═══════════════════════════════════════════════════════════════════════════════════════════════════
select pg_temp.ver(owner_id, format('select public.fe_cruce_resolver(%L, ''elegir'', %L, 0, null)::text', pg_temp.id('f1'), pg_temp.id('r1'))) from _c216;
select pg_temp.leer('toque');
select pg_temp.ok('8 el toque («Es esta recepción», fe_cruce_resolver) la deja conciliada a mano; la rival sigue en espera',
  pg_temp.e('toque', 'f1') = 'conciliada' and pg_temp.cj('toque', 'f1') ->> 'metodo' = 'manual'
  and pg_temp.cj('toque', 'f1') ->> 'document_id' = pg_temp.id('r1')::text and pg_temp.e('toque', 'f1r') = 'espera_recepcion',
  pg_temp.cj('toque', 'f1')::text);

-- ═══ 90–93. Guarda y vuelta atrás ══════════════════════════════════════════════════════════════════════════════════
do $g90$
begin
  begin
    execute @@216_texto@@;
    insert into _r216 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', false, 'corrió dos veces');
  exception when others then
    insert into _r216 (caso, ok, detalle) values ('90 la guarda frena una segunda corrida', sqlerrm like '216: %se para sin tocar nada', sqlerrm);
  end;
end
$g90$;
do $g92$
begin
  execute @@216_rollback_texto@@;
  insert into _r216 (caso, ok, detalle) values ('92 la vuelta atrás deja el cuerpo de la 212 (md5), sin la columna y sin comentario',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_conciliacion(text,integer)'::regprocedure) = '39d116d5b3cac91da3db442388fbde0c'
    and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fe_ajustes' and column_name = 'cruce_exacta_auto')
    and obj_description('public.fe_conciliacion(text,integer)'::regprocedure, 'pg_proc') is null, null);
exception when others then
  insert into _r216 (caso, ok, detalle) values ('92 la vuelta atrás deja el cuerpo de la 212 (md5), sin la columna y sin comentario', false, sqlerrm);
end
$g92$;
select pg_temp.leer('rb');
select pg_temp.ok('92b después de la vuelta atrás el cruce es el de antes (salvo F1, que quedó a mano con el toque)',
  pg_temp.e('rb', 'f11a') = 'para_revisar' and pg_temp.e('rb', 'f20') = 'espera_recepcion' and pg_temp.j('rb') -> 'recepciones' -> 0 -> 'exacta_de' is null and pg_temp.e('rb', 'f5') = 'para_revisar'
  and pg_temp.e('rb', 'f1') = 'conciliada' and pg_temp.cj('rb', 'f1') ->> 'metodo' = 'manual' and pg_temp.j('rb') -> 'cruce_exacta_auto' is null);
do $g91$
begin
  begin
    execute replace(pg_get_functiondef('public.fe_conciliacion(text,integer)'::regprocedure), 'v_locs  text[];', 'v_locs  text[]; -- otra versión');
    execute @@216_texto@@;
    insert into _r216 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r216 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo es otra versión',
                                                  sqlerrm like '216: public.fe_conciliacion no es la de la 212%', sqlerrm);
  end;
end
$g91$;
do $g91b$
begin
  begin
    execute @@216_rollback_texto@@;
    insert into _r216 (caso, ok, detalle) values ('91b la vuelta atrás frena si el cuerpo vivo no es el de la 216', false, 'corrió igual');
  exception when others then
    insert into _r216 (caso, ok, detalle) values ('91b la vuelta atrás frena si el cuerpo vivo no es el de la 216',
                                                  sqlerrm like '216_rollback: public.fe_conciliacion no es la de la 216%', sqlerrm);
  end;
end
$g91b$;
do $g93$
begin
  execute @@216_texto@@;
  insert into _r216 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y deja el cuerpo de la 216',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.fe_conciliacion(text,integer)'::regprocedure) = '@@md5_216@@', null);
exception when others then
  insert into _r216 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y deja el cuerpo de la 216', false, sqlerrm);
end
$g93$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 400) end as detalle from _r216 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r216;
rollback;
