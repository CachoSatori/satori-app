-- 235_pruebas · cuenta corriente por proveedor (mig 235, solo lectura). Spec: docs/specs/SPEC-cuenta-corriente-proveedores.md §3 y §6.
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS 'prueba-235a' / 'prueba-235b' / 'prueba-235c',
-- cédulas con patrón obvio (3101235NNNNN), «Prueba 235 N SA», usuarios, sha y montos inventados. Necesita una base CON la
-- 212 y la 231 y SIN la 235: staging o un Postgres 16 local (local_armar_base.sh + preludios, ver 235_pruebas.py).
-- Se arma y se corre con scripts/sql/235_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): la migración (rota a propósito con --mutar) · la migración y la vuelta atrás como texto
-- (guardas) · las secuencias del oráculo.
-- Ayudantes rescatados por copia de la batería de la 234 (#470, cerrado): fe, pago, foto, agrupar, clasif, nota_dec, ver,
-- anon, comparación con el VALOR CRUDO (trim_scale, nunca to_char). Corte RELATIVO a hoy (T = hace 20 días, 00:00 CR).
begin;
set local check_function_bodies = off;
do $esquema235$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null or to_regprocedure('public._cedula_norm(text)') is null then
    raise exception '235_pruebas: falta la 212 o la 231';
  end if;
  if to_regprocedure('public._cc_cuentas(text,jsonb)') is not null then
    raise exception '235_pruebas: la 235 ya está aplicada en esta base';
  end if;
end
$esquema235$;
create temp table _r235 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r235 to public;
grant usage on sequence _r235_n_seq to public;
create temp table _id235 (k text primary key, id uuid) on commit drop;
grant all on _id235 to public;
create temp table _o235 (paso integer, evento text, que text, esperado text, real text) on commit drop;
grant all on _o235 to public;
create temp table _c235 on commit drop as
select '00000000-0000-4000-8235-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8235-0000000000c1'::uuid as cont,
       '00000000-0000-4000-8235-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8235-0000000000d1'::uuid as caj;
grant select on _c235 to public;
insert into public.locations (id, name, is_active) values ('prueba-235a', 'Local de prueba 235a', false),
  ('prueba-235b', 'Local de prueba 235b', false), ('prueba-235c', 'Local de prueba 235c', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 235"}'::jsonb from _c235 c, unnest(array[c.owner_id, c.cont, c.mgr, c.caj]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c235 c where p.id = c.owner_id;
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c235 c where p.id = c.cont;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c235 c where p.id = c.mgr;
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c235 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-235a' from _c235 union all select caj, 'prueba-235a' from _c235;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id235 where _id235.k = $1 $$;
create function pg_temp.reg(k text, i uuid) returns uuid language sql as
$$ insert into _id235 values ($1, $2) on conflict on constraint _id235_pkey do update set id = excluded.id returning id $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '061226' || '310123500000' || lpad(n::text, 20, '0') || '1' || '00000235' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101235' || lpad(n::text, 5, '0') $$;
-- proveedor (con cédula = cuenta; sin cédula = «sin cuenta»). El nombre por defecto no está contenido en otro (posible_duplicado)
create function pg_temp.sup(k text, n integer, nombre text default null, con_cedula boolean default true) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.suppliers (name, cedula) values (coalesce(nombre, 'Prueba 235 ' || n || ' SA'), case when con_cedula then pg_temp.ced(n) end)
  returning id into i;
  return pg_temp.reg(k, i);
end $$;
-- comprobante leído «ok»; ref: clave de la factura a la que apunta (fe_referencias, como fe_ingestar)
create function pg_temp.fe(k text, n integer, emisor integer, loc text, emision timestamptz, total numeric,
                           tipo text default 'factura', ref text default null, codigo text default null, moneda text default 'CRC')
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, ref_clave, ref_codigo,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Emisor de prueba 235-' || emisor, moneda, case when moneda = 'CRC' then 1 else 500 end, total, 0, total, ref, codigo,
          'prueba-235/' || n || '.xml', md5('235-' || n) || md5('235b-' || n), 'ok', 'prueba-235', emision)
  returning id into i;
  if ref is not null then
    insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (i, 1, '01', codigo, ref);
  end if;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', 'CAJA', 'Renglón de prueba 235', 1, 'Unid', null, total, total, total, 0, total);
  return pg_temp.reg(k, i);
end $$;
-- movimiento de Caja (approved_at vacío, como en prod)
-- ronda 3: un egreso nace con su foto de la Bandeja (fecha de factura = el día del registro, CR), como en Caja; foto => false
-- para un pago sin foto (X01)
create function pg_temp.pago(k text, sup text, loc text, monto numeric, creado timestamptz, estado text default 'aprobado',
                             tipo text default 'egreso_mercaderia', descr text default null, foto boolean default true)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
  select c.owner_id, tipo, monto, coalesce(descr, 'Prueba 235 ' || k), estado, loc, pg_temp.id(sup), creado from _c235 c returning id into i;
  if foto and tipo = 'egreso_mercaderia' then
    insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
    values ('prueba-235/auto-' || k || '.jpg', md5('foto-auto-235-' || k), 'factura',
            jsonb_build_object('tipo', 'factura', 'fecha', to_char((creado at time zone 'America/Costa_Rica')::date, 'YYYY-MM-DD')), 'procesado', i, now());
  end if;
  return pg_temp.reg(k, i);
end $$;
create function pg_temp.ingreso(k text, sup text, loc text, monto numeric, creado timestamptz, descr text default null) returns uuid
language sql as $$ select pg_temp.pago($1, $2, $3, $4, $5, 'aprobado', 'ingreso', coalesce($6, 'vuelto de prueba 235')) $$;
-- foto de la Bandeja unida al pago, con la clave de la factura (si n) y la fecha de factura leída (texto ISO)
-- ronda 4: la fecha por defecto es el día del registro del pago (CR), como la Bandeja; una foto con fecha EXPLÍCITA
-- reemplaza a la foto con la que nació el pago (se desvincula la automática): así el pago tiene solo la fecha del caso
create function pg_temp.foto(k text, mov text, n integer default null, fecha text default null, varias boolean default false)
returns uuid language plpgsql as $$
declare i uuid; f0 text;
begin
  f0 := to_char((select (m.created_at at time zone 'America/Costa_Rica')::date from public.cash_movements m where m.id = pg_temp.id(mov)), 'YYYY-MM-DD');
  if fecha is not null then
    update public.documents set linked_movement_id = null where image_path = 'prueba-235/auto-' || mov || '.jpg';
  end if;
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-235/' || k || '.jpg', md5('foto-235-' || k), case when n is not null then pg_temp.clave(n) end, 'factura',
          case when varias then jsonb_build_object('documentos', jsonb_build_array(
                 jsonb_build_object('tipo', 'factura', 'fecha', f0),
                 jsonb_build_object('tipo', 'factura', 'fecha', coalesce(fecha, f0))))
               else jsonb_build_object('tipo', 'factura', 'clave_fe', case when n is not null then pg_temp.clave(n) end,
                                       'fecha', coalesce(fecha, f0)) end,
          'procesado', pg_temp.id(mov), now()) returning id into i;
  return pg_temp.reg(k, i);
end $$;
-- crédito de Caja 053 (k = el crédito) y su aplicación (k = la aplicación)
create function pg_temp.cred(k text, sup text, monto numeric, creado timestamptz, origen text default null) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, source_movement_id, created_by, created_at)
  select pg_temp.id(sup), 'sobrepago', monto, 0, 'CRC', current_date, 'crédito de prueba 235', pg_temp.id(origen), owner_id, creado from _c235
  returning id into i;
  return pg_temp.reg(k, i);
end $$;
create function pg_temp.aplicar(k text, cred text, mov text, monto numeric) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by)
  select pg_temp.id(cred), pg_temp.id(mov), monto, owner_id from _c235 returning id into i;
  return pg_temp.reg(k, i);
end $$;
-- decisión de nota (212); deshacer = reemplazada
create function pg_temp.nota_dec(nota text, decision text, fact text default null, descontado boolean default false,
                                 efecto text default null) returns void language sql as $$
  insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, descontado, nota, por, rol)
  select pg_temp.id($1), f.location_id, $2, pg_temp.id($3), case when $2 = 'unir' then 'ajuste_precio' else $5 end, $4,
         'decisión de prueba 235', c.owner_id, 'owner'
    from _c235 c, public.fe_comprobantes f where f.id = pg_temp.id($1) $$;
create function pg_temp.nota_dec_deshacer(nota text) returns void language sql as $$
  update public.fe_nota_decisiones set vigente = false, reemplazada_en = now() where comprobante_id = pg_temp.id($1) and vigente $$;
create function pg_temp.clasif(comp text, clase text, destino text default null) returns void language sql as $$
  update public.fe_clasificaciones set vigente = false, reemplazada_en = now() where comprobante_id = pg_temp.id(comp) and vigente;
  insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, location_destino, nota, por, rol)
  select pg_temp.id(comp), clase, f.location_id, destino, 'clasificación de prueba 235', c.owner_id, 'owner'
    from _c235 c, public.fe_comprobantes f where f.id = pg_temp.id(comp) $$;
create function pg_temp.clasif_deshacer(comp text) returns void language sql as $$
  update public.fe_clasificaciones set vigente = false, reemplazada_en = now() where comprobante_id = pg_temp.id(comp) and vigente $$;
create function pg_temp.rechazar(comp text) returns void language sql as $$
  insert into public.fe_respuestas (clave, mensaje, fuente, huella)
  select f.clave, 'rechazado', 'prueba-235', md5(f.clave) || md5(f.clave || 'x') from public.fe_comprobantes f where f.id = pg_temp.id($1) $$;
create function pg_temp.descartar(fact text) returns void language sql as $$
  insert into public.fe_cruces (comprobante_id, location_id, decision, estado, nota, resuelto_por, resuelto_rol)
  select pg_temp.id(fact), f.location_id, 'descartar', 'descartada', 'descarte de prueba 235', c.owner_id, 'owner'
    from _c235 c, public.fe_comprobantes f where f.id = pg_temp.id(fact) $$;
create function pg_temp.elegir(fact text, doc text) returns void language sql as $$
  insert into public.fe_cruces (comprobante_id, location_id, document_id, indice_documento, decision, estado, nota, resuelto_por, resuelto_rol)
  select pg_temp.id(fact), f.location_id, pg_temp.id(doc), 0, 'elegir', 'conciliada', 'elegida de prueba', c.owner_id, 'owner'
    from _c235 c, public.fe_comprobantes f where f.id = pg_temp.id(fact) $$;
create function pg_temp.cruce_deshacer(fact text) returns void language sql as $$
  update public.fe_cruces set vigente = false, reemplazado_en = now() where comprobante_id = pg_temp.id(fact) and vigente $$;
create function pg_temp.agrupar(fact text, mov text) returns void language sql as $$
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota)
  select pg_temp.id(mov), pg_temp.id(fact), f.location_id, c.owner_id, 'owner', 'grupo de prueba 235'
    from _c235 c, public.fe_comprobantes f where f.id = pg_temp.id(fact) $$;
create function pg_temp.desagrupar(fact text) returns void language sql as $$
  update public.fe_pago_grupos set vigente = false, deshecho_en = now(), deshecho_por = (select owner_id from _c235)
   where comprobante_id = pg_temp.id(fact) and vigente $$;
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
-- ── lectores (la cuenta, como la calcula la 235; valor crudo) ──
-- «estado:motivo+motivo» de la cuenta del proveedor k en el local y la moneda; AUSENTE si no hay cuenta
create function pg_temp.cta(k text, loc text default 'prueba-235a', mon text default 'CRC') returns text language sql as $$
  select coalesce((select c.estado || ':' || array_to_string(c.motivos, '+') from public._cc_cuentas(null) c
                    where c.supplier_id = pg_temp.id($1) and c.location_id = $2 and c.moneda = $3), 'AUSENTE') $$;
create function pg_temp.est(k text, loc text default 'prueba-235a', mon text default 'CRC') returns text language sql as
$$ select split_part(pg_temp.cta($1, $2, $3), ':', 1) $$;
-- «exceso|neto|firme»
create function pg_temp.num(k text, loc text default 'prueba-235a', mon text default 'CRC') returns text language sql as $$
  select coalesce((select trim_scale(c.exceso)::text || '|' || trim_scale(c.neto)::text || '|' || trim_scale(c.firme)::text
                     from public._cc_cuentas(null) c where c.supplier_id = pg_temp.id($1) and c.location_id = $2 and c.moneda = $3), 'AUSENTE') $$;
-- la fila de un hecho: «dentro|motivo|nc»
create function pg_temp.mov(k text) returns text language sql as $$
  select coalesce((select string_agg(m.dentro::text || '|' || coalesce(m.motivo, '-') || '|' || coalesce(m.nc, '-'), ',')
                     from public._cc_movimientos() m where m.hecho_id = pg_temp.id($1)), 'AUSENTE') $$;
-- foto de TODAS las cuentas (I-2): texto ordenado
create function pg_temp.foto_cuentas() returns text language sql as $$
  select coalesce(string_agg(c.supplier_id::text || c.location_id || c.moneda || '=' || trim_scale(c.exceso)::text || ':'
                             || trim_scale(c.neto)::text || ':' || trim_scale(c.firme)::text || ':' || c.estado, ';'
                             order by c.supplier_id::text collate "C", c.location_id collate "C", c.moneda collate "C"), '')
    from public._cc_cuentas(null) c $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r235 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
create function pg_temp.es(caso text, obtenido text, esperado text) returns void language sql as
$$ select pg_temp.ok($1, $2 = $3, 'esperado ' || $3 || ', real ' || coalesce($2, 'null')) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos y corte (ANTES de la 235) ─────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t();
-- catálogo de public antes de la 235 (vuelta atrás exacta)
create temp table _cat235 on commit drop as
select p.oid::regprocedure::text as f, md5(regexp_replace(p.prosrc, '\s', '', 'g')) as m, p.proacl::text as acl
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public';

-- @@235@@

-- ══════════════════════════════ CASOS (spec §3; esperado = el de las tablas §3.1, §3.2 y §3.3) ══════════════════════
-- ── §3.1 · ronda 7 (V01–V19) ──
-- V01 · pago 11 000 ANTES del corte, FE 10 000 después, crédito sin origen ese día
select pg_temp.sup('v01', 1);
select pg_temp.fe('v01f', 1001, 1, 'prueba-235a', pg_temp.tt(1), 10000);
select pg_temp.pago('v01m', 'v01', 'prueba-235a', 11000, pg_temp.t() - interval '2 days');
select pg_temp.foto('v01d', 'v01m', 1001, to_char(pg_temp.d(19), 'YYYY-MM-DD'));
select pg_temp.cred('v01c', 'v01', 1000, pg_temp.t() - interval '2 days');
select pg_temp.es('V01 pago antes del corte: le debemos', pg_temp.cta('v01'), 'le_debemos:');
select pg_temp.ok('V01 aviso «FE con pago anterior al corte»',
  (select (m.extra ->> 'pago_anterior_corte')::boolean from public._cc_movimientos() m where m.hecho_id = pg_temp.id('v01f')));
-- V02 · igual, el vuelto volvió como ingreso ANTES del corte
select pg_temp.sup('v02', 2);
select pg_temp.fe('v02f', 1002, 2, 'prueba-235a', pg_temp.tt(1), 10000);
select pg_temp.pago('v02m', 'v02', 'prueba-235a', 11000, pg_temp.t() - interval '2 days');
select pg_temp.ingreso('v02i', 'v02', 'prueba-235a', 1000, pg_temp.t() - interval '2 days');
select pg_temp.es('V02 ingreso antes del corte: le debemos', pg_temp.cta('v02'), 'le_debemos:');
-- V03 · sin crédito ni ingreso
select pg_temp.sup('v03', 3);
select pg_temp.fe('v03f', 1003, 3, 'prueba-235a', pg_temp.tt(1), 10000);
select pg_temp.pago('v03m', 'v03', 'prueba-235a', 11000, pg_temp.t() - interval '2 days');
select pg_temp.es('V03 control: le debemos', pg_temp.cta('v03'), 'le_debemos:');
-- V04 · pago al A; crédito cargado a su duplicado por nombre B (sin cédula)
select pg_temp.sup('v04', 4, 'Prueba 235 duplicado cuatro SA');
select pg_temp.sup('v04b', 5, 'Prueba 235 duplicado cuatro SA', false);
select pg_temp.fe('v04f', 1004, 4, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v04m', 'v04', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.cred('v04c', 'v04b', 1000, pg_temp.tt(3));
select pg_temp.es('V04 a revisar · pago_de_mas + posible_duplicado', pg_temp.cta('v04'), 'a_revisar:pago_de_mas+posible_duplicado');
-- V05 · vuelto como ingreso SIN supplier_id (otro texto) → solo pago_de_mas; V05b de la categoría → + devolucion_sin_asignar
select pg_temp.sup('v05', 6);
select pg_temp.fe('v05f', 1005, 6, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v05m', 'v05', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.ingreso('v05i', null, 'prueba-235a', 1000, pg_temp.tt(3), 'Reintegro · vuelto Prueba 235 6 SA');
select pg_temp.es('V05 ingreso sin proveedor (otra categoría): a revisar · pago_de_mas', pg_temp.cta('v05'), 'a_revisar:pago_de_mas');
select pg_temp.sup('v05b', 7);
select pg_temp.fe('v05bf', 1006, 7, 'prueba-235c', pg_temp.tt(2), 10000);
select pg_temp.pago('v05bm', 'v05b', 'prueba-235c', 11000, pg_temp.tt(3));
select pg_temp.ingreso('v05bi', null, 'prueba-235c', 1000, pg_temp.tt(3), 'Devolución de proveedor · vuelto');
select pg_temp.es('V05b «Devolución de proveedor» sin proveedor: + devolucion_sin_asignar', pg_temp.cta('v05b', 'prueba-235c'),
                  'a_revisar:pago_de_mas+devolucion_sin_asignar');
select pg_temp.es('V05b el ingreso queda fuera con su motivo', pg_temp.mov('v05bi'), 'false|devolucion_sin_asignar|-');
-- V06 · un pago 11 500 cubre F 10 000 + G 1 500; solo F tiene foto
select pg_temp.sup('v06', 8);
select pg_temp.fe('v06f', 1007, 8, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('v06g', 1008, 8, 'prueba-235a', pg_temp.tt(2), 1500);
select pg_temp.pago('v06m', 'v06', 'prueba-235a', 11500, pg_temp.tt(2));
select pg_temp.foto('v06d', 'v06m', 1007);
select pg_temp.es('V06 al día', pg_temp.cta('v06'), 'al_dia:');
-- V07 · crédito «sobrepago» vivo nacido del pago; después borrado
select pg_temp.sup('v07', 9);
select pg_temp.fe('v07f', 1009, 9, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v07m', 'v07', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.cred('v07c', 'v07', 1000, pg_temp.tt(3), 'v07m');
select pg_temp.es('V07a con el crédito vivo: a revisar · pago_de_mas', pg_temp.cta('v07'), 'a_revisar:pago_de_mas');
select pg_temp.es('V07a «Caja ya tiene anotado ₡1 000»',
  pg_temp.ver((select owner_id from _c235), format('select trim_scale((x ->> %L)::numeric)::text from jsonb_array_elements(public.cc_proveedores_saldos(%L) -> %L) x where x ->> %L = %L',
              'caja_anotado', 'prueba-235a', 'cuentas', 'supplier_id', pg_temp.id('v07'))), '1000');
delete from public.supplier_credits where id = pg_temp.id('v07c');
select pg_temp.es('V07b crédito borrado sin rastro: igual', pg_temp.cta('v07'), 'a_revisar:pago_de_mas');
-- V08 · rechazado / pendiente / re-aprobado
select pg_temp.sup('v08', 10);
select pg_temp.fe('v08f', 1010, 10, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v08m', 'v08', 'prueba-235a', 11000, pg_temp.tt(3), 'rechazado');
select pg_temp.es('V08a rechazado: le debemos', pg_temp.cta('v08'), 'le_debemos:');
update public.cash_movements set status = 'pendiente' where id = pg_temp.id('v08m');
select pg_temp.es('V08b pendiente: le debemos', pg_temp.cta('v08'), 'le_debemos:');
update public.cash_movements set status = 'aprobado' where id = pg_temp.id('v08m');
select pg_temp.es('V08c re-aprobado: a revisar · pago_de_mas', pg_temp.cta('v08'), 'a_revisar:pago_de_mas');
-- V09 · pago ₡11 000 + $5 (mixto de Caja)
select pg_temp.sup('v09', 11);
select pg_temp.fe('v09f', 1011, 11, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v09m', 'v09', 'prueba-235a', 11000, pg_temp.tt(3));
update public.cash_movements set amount_usd = 5, exchange_rate = 500 where id = pg_temp.id('v09m');
select pg_temp.es('V09 mixto: a revisar · pago_de_mas + pago_mixto', pg_temp.cta('v09'), 'a_revisar:pago_de_mas+pago_mixto');
select pg_temp.es('V09 en CRC cuenta solo la parte en ₡', pg_temp.num('v09'), '1000|1000|0');
-- V10 · pago en USD sobre FE en colones
select pg_temp.sup('v10', 12);
select pg_temp.fe('v10f', 1012, 12, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v10m', 'v10', 'prueba-235a', 11000, pg_temp.tt(3));
update public.cash_movements set currency = 'USD', amount_usd = 22, exchange_rate = 500 where id = pg_temp.id('v10m');
select pg_temp.es('V10 CRC: le debemos', pg_temp.cta('v10'), 'le_debemos:');
select pg_temp.es('V10 USD: a revisar · moneda_usd', pg_temp.cta('v10', 'prueba-235a', 'USD'), 'a_revisar:pago_de_mas+moneda_usd');
-- V11 · FE en USD, pago en colones
select pg_temp.sup('v11', 13);
select pg_temp.fe('v11f', 1013, 13, 'prueba-235a', pg_temp.tt(2), 20, moneda => 'USD');
select pg_temp.pago('v11m', 'v11', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.es('V11 USD: le debemos', pg_temp.est('v11', 'prueba-235a', 'USD'), 'le_debemos');
select pg_temp.es('V11 CRC: a revisar · pago_de_mas', pg_temp.cta('v11'), 'a_revisar:pago_de_mas');
-- V12 · crédito del proveedor 1 h después del corte
select pg_temp.sup('v12', 14);
select pg_temp.fe('v12f', 1014, 14, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v12m', 'v12', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.cred('v12c', 'v12', 50, pg_temp.t() + interval '1 hour');
select pg_temp.es('V12 crédito 1 h después del corte: a revisar · pago_de_mas', pg_temp.cta('v12'), 'a_revisar:pago_de_mas');
-- V13 · ingreso con proveedor por 1 000
select pg_temp.sup('v13', 15);
select pg_temp.fe('v13f', 1015, 15, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v13m', 'v13', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.ingreso('v13i', 'v13', 'prueba-235a', 1000, pg_temp.t() + interval '2 hours');
select pg_temp.es('V13 al día', pg_temp.cta('v13'), 'al_dia:');
select pg_temp.es('V13 0 exacto', pg_temp.num('v13'), '0|0|0');
-- V14 · foto en P1 (10 000) y grupo en P2 (11 000), los dos aprobados
select pg_temp.sup('v14', 16);
select pg_temp.fe('v14f', 1016, 16, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v14m', 'v14', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.pago('v14n', 'v14', 'prueba-235a', 11000, pg_temp.tt(4));
select pg_temp.foto('v14d', 'v14m', 1016);
select pg_temp.agrupar('v14f', 'v14n');
select pg_temp.es('V14 pagada dos veces: a revisar · pago_de_mas', pg_temp.cta('v14'), 'a_revisar:pago_de_mas');
select pg_temp.es('V14 exceso 11 000', split_part(pg_temp.num('v14'), '|', 1), '11000');
-- V15 · pago al 130 %
select pg_temp.sup('v15', 17);
select pg_temp.fe('v15f', 1017, 17, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v15m', 'v15', 'prueba-235a', 13000, pg_temp.tt(3));
select pg_temp.es('V15 a revisar · pago_de_mas', pg_temp.cta('v15'), 'a_revisar:pago_de_mas');
-- V16 · crédito ANTERIOR al corte aplicado por ₡50: saldo inicial, vale como plata
select pg_temp.sup('v16', 18);
select pg_temp.fe('v16f', 1018, 18, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v16m', 'v16', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.cred('v16c', 'v16', 50, pg_temp.t() - interval '10 days');
select pg_temp.aplicar('v16a', 'v16c', 'v16m', 50);
select pg_temp.es('V16 a revisar · pago_de_mas, exceso 1 000', pg_temp.cta('v16') || ' ' || pg_temp.num('v16'), 'a_revisar:pago_de_mas 1000|1000|0');
-- V17 · pago 2 h en el futuro
select pg_temp.sup('v17', 19);
select pg_temp.fe('v17f', 1019, 19, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('v17m', 'v17', 'prueba-235a', 11000, now() + interval '2 hours');
select pg_temp.es('V17 le debemos + duda pago_fecha_futura', pg_temp.cta('v17'), 'le_debemos:pago_fecha_futura');
-- V18 · FE 9 999,99 y pago 10 000,49: 0,50 crudo
select pg_temp.sup('v18', 20);
select pg_temp.fe('v18f', 1020, 20, 'prueba-235a', pg_temp.tt(2), 9999.99);
select pg_temp.pago('v18m', 'v18', 'prueba-235a', 10000.49, pg_temp.tt(3));
select pg_temp.es('V18 al día, 0.5 exacto (valor crudo)', pg_temp.cta('v18') || ' ' || pg_temp.num('v18'), 'al_dia: 0.5|0.5|0');

-- ── §3.2 · ronda 8 (W01–W13) ──
-- W01 · P1 11 500 cubre F + G; G agrupada a un pago rechazado
select pg_temp.sup('w01', 101);
select pg_temp.fe('w01f', 2001, 101, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('w01g', 2002, 101, 'prueba-235a', pg_temp.tt(2), 1500);
select pg_temp.pago('w01m', 'w01', 'prueba-235a', 11500, pg_temp.tt(3)); select pg_temp.foto('w01d', 'w01m', 2001);
select pg_temp.pago('w01n', 'w01', 'prueba-235a', 1500, pg_temp.tt(3), 'rechazado');
select pg_temp.agrupar('w01g', 'w01n');
select pg_temp.es('W01 al día', pg_temp.cta('w01'), 'al_dia:');
-- W02 · G con foto en un pago pendiente; si se aprueba, G pagada dos veces
select pg_temp.sup('w02', 102);
select pg_temp.fe('w02f', 2003, 102, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('w02g', 2004, 102, 'prueba-235a', pg_temp.tt(2), 1500);
select pg_temp.pago('w02m', 'w02', 'prueba-235a', 11500, pg_temp.tt(3)); select pg_temp.foto('w02d', 'w02m', 2003);
select pg_temp.pago('w02n', 'w02', 'prueba-235a', 1500, pg_temp.tt(3), 'pendiente'); select pg_temp.foto('w02e', 'w02n', 2004);
select pg_temp.es('W02 al día', pg_temp.cta('w02'), 'al_dia:');
update public.cash_movements set status = 'aprobado' where id = pg_temp.id('w02n');
select pg_temp.es('W02 aprobado: a revisar · pago_de_mas 1 500', pg_temp.cta('w02') || ' ' || split_part(pg_temp.num('w02'), '|', 1),
                  'a_revisar:pago_de_mas 1500');
-- W03 · G de OTRA cédula (otro proveedor). Sin grupo: A a revisar, B le debemos. Nombre parecido: + posible_duplicado
select pg_temp.sup('w03', 103);
select pg_temp.sup('w03b', 104);
select pg_temp.fe('w03f', 2005, 103, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('w03g', 2006, 104, 'prueba-235a', pg_temp.tt(2), 1500);
select pg_temp.pago('w03m', 'w03', 'prueba-235a', 11500, pg_temp.tt(3)); select pg_temp.foto('w03d', 'w03m', 2005);
select pg_temp.es('W03 A: a revisar · pago_de_mas', pg_temp.cta('w03'), 'a_revisar:pago_de_mas');
select pg_temp.es('W03 B: le debemos', pg_temp.cta('w03b'), 'le_debemos:');
update public.suppliers set name = 'Prueba 235 103 SA sucursal' where id = pg_temp.id('w03b');
select pg_temp.es('W03 nombre parecido: + posible_duplicado (nunca confiable)', pg_temp.cta('w03'), 'a_revisar:pago_de_mas+posible_duplicado');
-- W04 · G emitida 2 días antes del corte, sin pago; P1 cubre las dos
select pg_temp.sup('w04', 105);
select pg_temp.fe('w04f', 2007, 105, 'prueba-235a', pg_temp.tt(0), 10000);
select pg_temp.fe('w04g', 2008, 105, 'prueba-235a', pg_temp.t() - interval '2 days', 1500);
select pg_temp.pago('w04m', 'w04', 'prueba-235a', 11500, pg_temp.tt(1)); select pg_temp.foto('w04d', 'w04m', 2007);
select pg_temp.es('W04 a revisar · pago_de_mas 1 500', pg_temp.cta('w04') || ' ' || pg_temp.num('w04'), 'a_revisar:pago_de_mas 1500|1500|0');
-- W05 · hermana sin pago a −7 días; W05b control a −8 días: el mismo resultado
select pg_temp.sup('w05', 106);
select pg_temp.fe('w05f', 2009, 106, 'prueba-235a', pg_temp.tt(9), 10000);
select pg_temp.pago('w05m', 'w05', 'prueba-235a', 11000, pg_temp.tt(9)); select pg_temp.foto('w05d', 'w05m', 2009);
select pg_temp.fe('w05g', 2010, 106, 'prueba-235a', pg_temp.tt(2) + interval '13 hours', 1500);
select pg_temp.es('W05 le debemos', pg_temp.cta('w05') || ' ' || pg_temp.num('w05'), 'le_debemos: -500|-500|-500');
select pg_temp.sup('w05b', 107);
select pg_temp.fe('w05h', 2011, 107, 'prueba-235a', pg_temp.tt(10), 10000);
select pg_temp.pago('w05n', 'w05b', 'prueba-235a', 11000, pg_temp.tt(10)); select pg_temp.foto('w05e', 'w05n', 2011);
select pg_temp.fe('w05i', 2012, 107, 'prueba-235a', pg_temp.tt(2) + interval '13 hours', 1500);
select pg_temp.es('W05b control −8 días: le debemos (igual que W05)', pg_temp.cta('w05b'), 'le_debemos:');
-- W06 · cédula de la hermana con guiones
select pg_temp.sup('w06', 108);
select pg_temp.fe('w06f', 2013, 108, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('w06g', 2014, 108, 'prueba-235a', pg_temp.tt(2), 1500);
update public.fe_comprobantes set emisor_cedula = '3-101-235-00108' where id = pg_temp.id('w06g');
select pg_temp.pago('w06m', 'w06', 'prueba-235a', 11500, pg_temp.tt(3)); select pg_temp.foto('w06d', 'w06m', 2013);
select pg_temp.es('W06 al día (_cedula_norm)', pg_temp.cta('w06'), 'al_dia:');
-- W07 · G (1 500) anulada por NC; P1 11 500 pagó F + G → confiable 1 500
select pg_temp.sup('w07', 109);
select pg_temp.fe('w07f', 2015, 109, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('w07g', 2016, 109, 'prueba-235a', pg_temp.tt(2), 1500);
select pg_temp.fe('w07n', 2017, 109, 'prueba-235a', pg_temp.tt(3), 1500, 'nota_credito', pg_temp.clave(2016), '01');
select pg_temp.pago('w07m', 'w07', 'prueba-235a', 11500, pg_temp.tt(3)); select pg_temp.foto('w07d', 'w07m', 2015);
select pg_temp.es('W07 confiable 1 500', pg_temp.cta('w07') || ' ' || pg_temp.num('w07'), 'confiable: 0|1500|1500');
-- W08 · G reclasificada «otra empresa»
select pg_temp.sup('w08', 110);
select pg_temp.fe('w08f', 2018, 110, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('w08g', 2019, 110, 'prueba-235a', pg_temp.tt(2), 1500);
select pg_temp.clasif('w08g', 'otra_empresa');
select pg_temp.pago('w08m', 'w08', 'prueba-235a', 11500, pg_temp.tt(3)); select pg_temp.foto('w08d', 'w08m', 2018);
select pg_temp.es('W08 a revisar · pago_de_mas 1 500', pg_temp.cta('w08') || ' ' || split_part(pg_temp.num('w08'), '|', 1), 'a_revisar:pago_de_mas 1500');
select pg_temp.es('W08 la FE reclasificada queda fuera (aviso)', pg_temp.mov('w08g'), 'false|reclasificada|-');
-- W09 · crédito 5 min antes del corte, pago 5 min después
select pg_temp.sup('w09', 111);
select pg_temp.fe('w09f', 2020, 111, 'prueba-235a', pg_temp.tt(0), 10000);
select pg_temp.pago('w09m', 'w09', 'prueba-235a', 11000, pg_temp.t() + interval '5 minutes');
select pg_temp.cred('w09c', 'w09', 1000, pg_temp.t() - interval '5 minutes');
select pg_temp.es('W09 a revisar · pago_de_mas', pg_temp.cta('w09'), 'a_revisar:pago_de_mas');
-- W10 · ingreso 5 min antes del corte
select pg_temp.sup('w10', 112);
select pg_temp.fe('w10f', 2021, 112, 'prueba-235a', pg_temp.tt(0), 10000);
select pg_temp.pago('w10m', 'w10', 'prueba-235a', 11000, pg_temp.t() + interval '5 minutes');
select pg_temp.ingreso('w10i', 'w10', 'prueba-235a', 1000, pg_temp.t() - interval '5 minutes');
select pg_temp.es('W10 a revisar · pago_de_mas', pg_temp.cta('w10'), 'a_revisar:pago_de_mas');
-- W11 · G con pago propio parcial de 100; P1 cubrió F + G
select pg_temp.sup('w11', 113);
select pg_temp.fe('w11f', 2022, 113, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('w11g', 2023, 113, 'prueba-235a', pg_temp.tt(2), 1500);
select pg_temp.pago('w11m', 'w11', 'prueba-235a', 11500, pg_temp.tt(3)); select pg_temp.foto('w11d', 'w11m', 2022);
select pg_temp.pago('w11n', 'w11', 'prueba-235a', 100, pg_temp.tt(3)); select pg_temp.foto('w11e', 'w11n', 2023);
select pg_temp.es('W11 al día (exceso 100)', pg_temp.cta('w11') || ' ' || split_part(pg_temp.num('w11'), '|', 1), 'al_dia: 100');
-- W12 · hermana a +7 días 23:59
select pg_temp.sup('w12', 114);
select pg_temp.fe('w12f', 2024, 114, 'prueba-235a', pg_temp.tt(2) - interval '10 hours', 10000);
select pg_temp.pago('w12m', 'w12', 'prueba-235a', 11000, pg_temp.tt(2)); select pg_temp.foto('w12d', 'w12m', 2024);
select pg_temp.fe('w12g', 2025, 114, 'prueba-235a', pg_temp.tt(9) + interval '13 hours 59 minutes', 1500);
select pg_temp.es('W12 le debemos', pg_temp.cta('w12'), 'le_debemos:');

-- ── §3.3 · casos nuevos (N01–N13) ──
-- N01 · F pagada exacta + NC parcial después → confiable = NC
select pg_temp.sup('n01', 201);
select pg_temp.fe('n01f', 3001, 201, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n01m', 'n01', 'prueba-235a', 10000, pg_temp.tt(3), foto => false); select pg_temp.foto('n01d', 'n01m', 3001);
select pg_temp.fe('n01n', 3002, 201, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(3001), '02');
select pg_temp.es('N01 confiable 1 000', pg_temp.cta('n01') || ' ' || pg_temp.num('n01'), 'confiable: 0|1000|1000');
select pg_temp.es('N01 la NC es firme', pg_temp.mov('n01n'), 'true|-|firme');
-- N01b · ronda 3 (X01, decisión del dueño 6-dic): el mismo pago SIN foto con fecha de factura → no confiable, mismo saldo
update public.documents set linked_movement_id = null where id = pg_temp.id('n01d');
select pg_temp.es('N01b pago sin fecha de factura: a revisar · pago_sin_fecha_factura, mismas cifras', pg_temp.cta('n01') || ' ' || pg_temp.num('n01'),
                  'a_revisar:pago_sin_fecha_factura 0|1000|1000');
select pg_temp.foto('n01e', 'n01m', null, to_char(pg_temp.d(19 + 61), 'YYYY-MM-DD'));
select pg_temp.es('N01b foto con fecha anterior al corte que no saca el pago (61 días): igual', pg_temp.cta('n01'), 'a_revisar:pago_sin_fecha_factura');
update public.documents set raw_json = jsonb_set(raw_json, '{fecha}', to_jsonb(to_char(pg_temp.d(20), 'YYYY-MM-DD'))) where id = pg_temp.id('n01e');
select pg_temp.es('N01b fecha = día del corte: vuelve a confiable', pg_temp.cta('n01'), 'confiable:');
-- N02 · F1 pagada de más, F2 pagada de menos por lo mismo → al día
select pg_temp.sup('n02', 202);
select pg_temp.fe('n02f', 3003, 202, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('n02g', 3004, 202, 'prueba-235a', pg_temp.tt(3), 5000);
select pg_temp.pago('n02m', 'n02', 'prueba-235a', 11000, pg_temp.tt(3)); select pg_temp.foto('n02d', 'n02m', 3003);
select pg_temp.pago('n02n', 'n02', 'prueba-235a', 4000, pg_temp.tt(4)); select pg_temp.foto('n02e', 'n02n', 3004);
select pg_temp.es('N02 al día', pg_temp.cta('n02') || ' ' || pg_temp.num('n02'), 'al_dia: 0|0|0');
-- N03 · F pagada exacta + NC, y otra FE sin pagar mayor que la NC → le debemos
select pg_temp.sup('n03', 203);
select pg_temp.fe('n03f', 3005, 203, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n03m', 'n03', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('n03n', 3006, 203, 'prueba-235a', pg_temp.tt(4), 1000, 'nota_credito', pg_temp.clave(3005), '02');
select pg_temp.fe('n03g', 3007, 203, 'prueba-235a', pg_temp.tt(6), 2000);
select pg_temp.es('N03 le debemos', pg_temp.cta('n03') || ' ' || pg_temp.num('n03'), 'le_debemos: -2000|-1000|-1000');
-- N04 · NC llega antes de pagar y se paga neto → al día
select pg_temp.sup('n04', 204);
select pg_temp.fe('n04f', 3008, 204, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('n04n', 3009, 204, 'prueba-235a', pg_temp.tt(3), 1000, 'nota_credito', pg_temp.clave(3008), '02');
select pg_temp.pago('n04m', 'n04', 'prueba-235a', 9000, pg_temp.tt(4));
select pg_temp.es('N04 al día', pg_temp.cta('n04') || ' ' || pg_temp.num('n04'), 'al_dia: -1000|0|0');
-- N05 · NC que anula + FE re-emitida sin pagar (Y01 de la 234) → al día
select pg_temp.sup('n05', 205);
select pg_temp.fe('n05f', 3010, 205, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n05m', 'n05', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('n05n', 3011, 205, 'prueba-235a', pg_temp.tt(4), 10000, 'nota_credito', pg_temp.clave(3010), '01');
select pg_temp.fe('n05g', 3012, 205, 'prueba-235a', pg_temp.tt(4), 10000);
select pg_temp.es('N05 al día', pg_temp.cta('n05') || ' ' || pg_temp.num('n05'), 'al_dia: -10000|0|0');
-- N06 · NC marcada «ya lo descontaron» → no suma
select pg_temp.sup('n06', 206);
select pg_temp.fe('n06f', 3013, 206, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n06m', 'n06', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('n06n', 3014, 206, 'prueba-235a', pg_temp.tt(4), 1000, 'nota_credito', pg_temp.clave(3013), '02');
select pg_temp.nota_dec('n06n', 'efecto', null, true);
select pg_temp.es('N06 no suma: al día', pg_temp.cta('n06') || ' ' || pg_temp.num('n06'), 'al_dia: 0|0|0');
select pg_temp.es('N06 la NC queda fuera', pg_temp.mov('n06n'), 'false|nc_descontada|-');
-- N07 · NC histórica (corrige una FE anterior al corte) → a revisar · nc_en_duda
select pg_temp.sup('n07', 207);
select pg_temp.fe('n07h', 3015, 207, 'prueba-235a', pg_temp.t() - interval '10 days', 10000);
select pg_temp.fe('n07n', 3016, 207, 'prueba-235a', pg_temp.tt(2), 1000, 'nota_credito', pg_temp.clave(3015), '02');
select pg_temp.es('N07 a revisar · nc_en_duda', pg_temp.cta('n07') || ' ' || pg_temp.num('n07'), 'a_revisar:nc_en_duda 0|1000|0');
-- N08 · anticipo → crédito 053 → 5 facturas cubiertas con aplicaciones: al día en cada paso (pago real)
--   (a) anticipo de ANTES del corte: el crédito es saldo inicial; cada pago vale lo que dice → al día en cada paso
select pg_temp.sup('n08', 208);
select pg_temp.cred('n08c', 'n08', 50000, pg_temp.t() - interval '15 days');
do $n08$
begin
  for i in 1 .. 5 loop
    perform pg_temp.fe('n08f' || i, 3020 + i, 208, 'prueba-235a', pg_temp.tt(i), 10000);
    perform pg_temp.pago('n08m' || i, 'n08', 'prueba-235a', 10000, pg_temp.tt(i));
    perform pg_temp.aplicar('n08a' || i, 'n08c', 'n08m' || i, 10000);
    perform pg_temp.es('N08a paso ' || i || ': al día', pg_temp.cta('n08') || ' ' || pg_temp.num('n08'), 'al_dia: 0|0|0');
  end loop;
end $n08$;
--   (b) anticipo DESDE el corte (pago P0 de 50 000 → crédito «sobrepago» nacido de P0): el pago real de cada factura es 0;
--       el exceso es lo que queda del anticipo y al final la cuenta queda al día
select pg_temp.sup('n08b', 209);
select pg_temp.pago('n08bm0', 'n08b', 'prueba-235a', 50000, pg_temp.tt(0));
select pg_temp.cred('n08bc', 'n08b', 50000, pg_temp.tt(0), 'n08bm0');
do $n08b$
begin
  for i in 1 .. 5 loop
    perform pg_temp.fe('n08bf' || i, 3030 + i, 209, 'prueba-235a', pg_temp.tt(i), 10000);
    perform pg_temp.pago('n08bm' || i, 'n08b', 'prueba-235a', 10000, pg_temp.tt(i));
    perform pg_temp.aplicar('n08ba' || i, 'n08bc', 'n08bm' || i, 10000);
    perform pg_temp.es('N08b paso ' || i || ': exceso = lo que queda del anticipo', split_part(pg_temp.num('n08b'), '|', 1),
                       (50000 - 10000 * i)::text);
  end loop;
end $n08b$;
select pg_temp.es('N08b al final: al día', pg_temp.cta('n08b'), 'al_dia:');
-- N09 · proveedor sin cédula con pagos → sin cuenta
select pg_temp.sup('n09', 210, null, false);
select pg_temp.pago('n09m', 'n09', 'prueba-235a', 7000, pg_temp.tt(3));
select pg_temp.es('N09 sin cuenta (no abre cuenta)', pg_temp.cta('n09'), 'AUSENTE');
select pg_temp.es('N09 el pago queda fuera · sin_cedula', pg_temp.mov('n09m'), 'false|sin_cedula|-');
-- N10 · I-2: deshacer y rehacer cruce, grupo y foto → ningún saldo cambia
select pg_temp.sup('n10', 211);
select pg_temp.fe('n10f', 3041, 211, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('n10g', 3042, 211, 'prueba-235a', pg_temp.tt(2), 2000);
select pg_temp.pago('n10m', 'n10', 'prueba-235a', 12500, pg_temp.tt(3));
select pg_temp.pago('n10p', 'n10', 'prueba-235a', 300, pg_temp.tt(4));
create temp table _n10 on commit drop as select pg_temp.foto_cuentas() as f;
select pg_temp.foto('n10d', 'n10m', 3041);
select pg_temp.descartar('n10g');
select pg_temp.agrupar('n10g', 'n10m');
select pg_temp.ok('N10 foto + descarte + grupo: ninguna cuenta cambia', pg_temp.foto_cuentas() = (select f from _n10));
select pg_temp.cruce_deshacer('n10g'); select pg_temp.desagrupar('n10g');
select pg_temp.elegir('n10g', 'n10d'); select pg_temp.agrupar('n10f', 'n10p');
update public.documents set linked_movement_id = pg_temp.id('n10p') where id = pg_temp.id('n10d');
select pg_temp.ok('N10 deshacer y rehacer (elegir, otro grupo, foto a otro pago): ninguna cuenta cambia', pg_temp.foto_cuentas() = (select f from _n10));
update public.documents set linked_movement_id = null where id = pg_temp.id('n10d');
select pg_temp.desagrupar('n10f'); select pg_temp.cruce_deshacer('n10g');
select pg_temp.ok('N10 foto suelta y todo deshecho: ninguna cuenta cambia', pg_temp.foto_cuentas() = (select f from _n10));
-- N11 · pago con foto de factura anterior al corte (B-1) → el pago sale, con aviso (también en una foto con varias)
select pg_temp.sup('n11', 212);
select pg_temp.fe('n11f', 3051, 212, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n11m', 'n11', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.pago('n11p', 'n11', 'prueba-235a', 4000, pg_temp.tt(3));
select pg_temp.foto('n11d', 'n11p', null, to_char(pg_temp.d(25), 'YYYY-MM-DD'));
select pg_temp.es('N11 el pago de la factura vieja sale: al día', pg_temp.cta('n11') || ' ' || pg_temp.num('n11'), 'al_dia: 0|0|0');
select pg_temp.es('N11 motivo factura_anterior_corte', pg_temp.mov('n11p'), 'false|factura_anterior_corte|-');
select pg_temp.ok('N11 aviso en el estado de cuenta',
  pg_temp.ver((select owner_id from _c235), format('select public.cc_proveedor_cuenta(%L, %L) -> %L ->> %L', pg_temp.id('n11'), 'prueba-235a',
              'avisos', 'pago_factura_anterior_corte')) = '1');
select pg_temp.sup('n11b', 213);
select pg_temp.fe('n11bf', 3052, 213, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n11bm', 'n11b', 'prueba-235a', 14000, pg_temp.tt(3));
select pg_temp.foto('n11bd', 'n11bm', null, to_char(pg_temp.d(21), 'YYYY-MM-DD'), true);
select pg_temp.es('N11b foto con dos facturas (una de antes del corte, otra del registro): el pago queda, con la duda (ronda 4: B-1 exige TODAS las fechas)',
  pg_temp.mov('n11bm') || ' ' || pg_temp.cta('n11b'), 'true|-|- a_revisar:pago_de_mas+pago_sin_fecha_factura');
update public.documents set raw_json = jsonb_set(raw_json, '{documentos,1,fecha}', to_jsonb(to_char(pg_temp.d(20), 'YYYY-MM-DD')))
 where id = pg_temp.id('n11bd');
select pg_temp.es('N11b la del día del corte: el pago entra', pg_temp.cta('n11b'), 'a_revisar:pago_de_mas');
-- N11c · B-1 con límite de 60 días (decisión del dueño 6-dic): la fecha de la foto tiene que ser anterior al corte Y a 60
-- días o menos antes del REGISTRO del pago (tt(3) = d(17)). Más vieja = mal leída: el pago queda. Sin fecha o con fecha
-- futura: el pago queda.
select pg_temp.sup('n11c', 219);
select pg_temp.fe('n11cf', 3053, 219, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n11c59', 'n11c', 'prueba-235a', 1000, pg_temp.tt(3)); select pg_temp.foto('n11cd59', 'n11c59', null, to_char(pg_temp.d(17 + 59), 'YYYY-MM-DD'));
select pg_temp.pago('n11c60', 'n11c', 'prueba-235a', 1000, pg_temp.tt(3)); select pg_temp.foto('n11cd60', 'n11c60', null, to_char(pg_temp.d(17 + 60), 'YYYY-MM-DD'));
select pg_temp.pago('n11c61', 'n11c', 'prueba-235a', 1000, pg_temp.tt(3)); select pg_temp.foto('n11cd61', 'n11c61', null, to_char(pg_temp.d(17 + 61), 'YYYY-MM-DD'));
select pg_temp.pago('n11cnu', 'n11c', 'prueba-235a', 1000, pg_temp.tt(3)); select pg_temp.foto('n11cdnu', 'n11cnu');
update public.documents set raw_json = raw_json - 'fecha' where id = pg_temp.id('n11cdnu');
select pg_temp.pago('n11cfu', 'n11c', 'prueba-235a', 1000, pg_temp.tt(3)); select pg_temp.foto('n11cdfu', 'n11cfu', null, to_char(pg_temp.d(0) + 5, 'YYYY-MM-DD'));
select pg_temp.pago('n11cm', 'n11c', 'prueba-235a', 7000, pg_temp.tt(3));
select pg_temp.es('N11c 59 días antes del registro: el pago sale', pg_temp.mov('n11c59'), 'false|factura_anterior_corte|-');
select pg_temp.es('N11c 60 días exactos: el pago sale', pg_temp.mov('n11c60'), 'false|factura_anterior_corte|-');
select pg_temp.es('N11c 61 días (fecha mal leída): el pago queda', pg_temp.mov('n11c61'), 'true|-|-');
select pg_temp.es('N11c foto sin fecha: el pago queda', pg_temp.mov('n11cnu'), 'true|-|-');
select pg_temp.es('N11c fecha futura: el pago queda', pg_temp.mov('n11cfu'), 'true|-|-');
select pg_temp.es('N11c la cuenta: 7 000 + 3 × 1 000 = la FE → al día; los pagos sin fecha o con fecha futura dejan la duda (ronda 4)', pg_temp.cta('n11c') || ' ' || pg_temp.num('n11c'), 'al_dia:pago_sin_fecha_factura 0|0|0');
-- N12 · mismo proveedor, dos locales: exceso en uno y deuda en el otro → a revisar · otro_local
select pg_temp.sup('n12', 214);
select pg_temp.fe('n12f', 3061, 214, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n12m', 'n12', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.fe('n12g', 3062, 214, 'prueba-235b', pg_temp.tt(2), 10000);
select pg_temp.pago('n12n', 'n12', 'prueba-235b', 9000, pg_temp.tt(3));
select pg_temp.es('N12 local a: a revisar · pago_de_mas + otro_local', pg_temp.cta('n12'), 'a_revisar:pago_de_mas+otro_local');
select pg_temp.es('N12 local b: le debemos', pg_temp.cta('n12', 'prueba-235b'), 'le_debemos:');
-- N13 · bordes: firme 500 / 499,99; exceso 500 / 500,01
select pg_temp.sup('n13a', 215);
select pg_temp.fe('n13af', 3071, 215, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n13am', 'n13a', 'prueba-235a', 10000, pg_temp.tt(3)); select pg_temp.foto('n13ad', 'n13am', 3071);
select pg_temp.fe('n13an', 3072, 215, 'prueba-235a', pg_temp.tt(4), 500, 'nota_credito', pg_temp.clave(3071), '02');
select pg_temp.es('N13 firme 500 exacto: confiable', pg_temp.cta('n13a'), 'confiable:');
select pg_temp.sup('n13b', 216);
select pg_temp.fe('n13bf', 3073, 216, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n13bm', 'n13b', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('n13bn', 3074, 216, 'prueba-235a', pg_temp.tt(4), 499.99, 'nota_credito', pg_temp.clave(3073), '02');
select pg_temp.es('N13 firme 499,99: al día', pg_temp.cta('n13b'), 'al_dia:');
select pg_temp.sup('n13c', 217);
select pg_temp.fe('n13cf', 3075, 217, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n13cm', 'n13c', 'prueba-235a', 10500, pg_temp.tt(3)); select pg_temp.foto('n13cd', 'n13cm', 3075);
select pg_temp.fe('n13cn', 3076, 217, 'prueba-235a', pg_temp.tt(4), 600, 'nota_credito', pg_temp.clave(3075), '02');
select pg_temp.es('N13 exceso 500 exacto + NC 600: confiable 600', pg_temp.cta('n13c') || ' ' || pg_temp.num('n13c'), 'confiable: 500|1100|600');
select pg_temp.sup('n13d', 218);
select pg_temp.fe('n13df', 3077, 218, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('n13dm', 'n13d', 'prueba-235a', 10500.01, pg_temp.tt(3));
select pg_temp.fe('n13dn', 3078, 218, 'prueba-235a', pg_temp.tt(4), 600, 'nota_credito', pg_temp.clave(3077), '02');
select pg_temp.es('N13 exceso 500,01: a revisar · pago_de_mas', pg_temp.cta('n13d'), 'a_revisar:pago_de_mas');

-- ── Propios: un caso por cada motivo de §2.3, «sin cuenta» y «fuera de cuenta» que no tiene caso arriba ──
-- P01 · NC firme + total nulo en otra FE del emisor → total_nulo bloquea confiable
select pg_temp.sup('p01', 301);
select pg_temp.fe('p01f', 4001, 301, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('p01m', 'p01', 'prueba-235a', 10000, pg_temp.tt(3)); select pg_temp.foto('p01d', 'p01m', 4001);
select pg_temp.fe('p01n', 4002, 301, 'prueba-235a', pg_temp.tt(4), 1000, 'nota_credito', pg_temp.clave(4001), '02');
select pg_temp.es('P01 sin la FE nula: confiable', pg_temp.cta('p01'), 'confiable:');
select pg_temp.fe('p01g', 4003, 301, 'prueba-235a', pg_temp.tt(5), 1);
update public.fe_comprobantes set total_comprobante = null where id = pg_temp.id('p01g');
select pg_temp.es('P01 FE sin total: a revisar · total_nulo', pg_temp.cta('p01'), 'a_revisar:total_nulo');
-- P02 · NC firme + FE del emisor sin local (receptor distinto) → fe_sin_local
select pg_temp.sup('p02', 302);
select pg_temp.fe('p02f', 4011, 302, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('p02m', 'p02', 'prueba-235a', 10000, pg_temp.tt(3)); select pg_temp.foto('p02d', 'p02m', 4011);
select pg_temp.fe('p02n', 4012, 302, 'prueba-235a', pg_temp.tt(4), 1000, 'nota_credito', pg_temp.clave(4011), '02');
select pg_temp.fe('p02g', 4013, 302, 'prueba-235a', pg_temp.tt(5), 3000);
update public.fe_comprobantes set location_id = null, estado_parseo = 'receptor_distinto', motivo = 'receptor de prueba' where id = pg_temp.id('p02g');
select pg_temp.es('P02 a revisar · fe_sin_local', pg_temp.cta('p02'), 'a_revisar:fe_sin_local');
-- P03 · NC firme + pago con moneda dudosa (USD sin monto en $) → pago_moneda_dudosa (el pago no cuenta)
select pg_temp.sup('p03', 303);
select pg_temp.fe('p03f', 4021, 303, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('p03m', 'p03', 'prueba-235a', 10000, pg_temp.tt(3)); select pg_temp.foto('p03d', 'p03m', 4021);
select pg_temp.fe('p03n', 4022, 303, 'prueba-235a', pg_temp.tt(4), 1000, 'nota_credito', pg_temp.clave(4021), '02');
select pg_temp.pago('p03p', 'p03', 'prueba-235a', 500, pg_temp.tt(5));
update public.cash_movements set amount_usd = 1, exchange_rate = null where id = pg_temp.id('p03p');
select pg_temp.es('P03 a revisar · pago_moneda_dudosa', pg_temp.cta('p03') || ' ' || pg_temp.num('p03'), 'a_revisar:pago_moneda_dudosa 0|1000|1000');
-- P04 · NC por decidir (código 04) → en duda: a revisar · nc_en_duda; «sin efecto» (08) no suma
select pg_temp.sup('p04', 304);
select pg_temp.fe('p04f', 4031, 304, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('p04m', 'p04', 'prueba-235a', 10000, pg_temp.tt(3)); select pg_temp.foto('p04d', 'p04m', 4031);
select pg_temp.fe('p04n', 4032, 304, 'prueba-235a', pg_temp.tt(4), 1000, 'nota_credito', pg_temp.clave(4031), '04');
select pg_temp.fe('p04s', 4033, 304, 'prueba-235a', pg_temp.tt(4), 700, 'nota_credito', pg_temp.clave(4031), '08');
select pg_temp.es('P04 a revisar · nc_en_duda', pg_temp.cta('p04') || ' ' || pg_temp.num('p04'), 'a_revisar:nc_en_duda 0|1000|0');
select pg_temp.es('P04 la «sin efecto» queda fuera', pg_temp.mov('p04s'), 'false|nc_sin_efecto|-');
select pg_temp.nota_dec('p04n', 'efecto', null, false, 'devolucion');
select pg_temp.es('P04 decidida (devolución): confiable', pg_temp.cta('p04'), 'confiable:');
-- P05 · NC de otro local que su factura (reclasificada) → en duda; NC sin referencia → en duda
select pg_temp.sup('p05', 305);
select pg_temp.fe('p05f', 4041, 305, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('p05m', 'p05', 'prueba-235b', 10000, pg_temp.tt(3));
select pg_temp.clasif('p05f', 'otro_local', 'prueba-235b');
select pg_temp.fe('p05n', 4042, 305, 'prueba-235a', pg_temp.tt(4), 1000, 'nota_credito', pg_temp.clave(4041), '02');
select pg_temp.fe('p05s', 4043, 305, 'prueba-235a', pg_temp.tt(4), 800, 'nota_credito');
select pg_temp.es('P05 la FE va al local b (al día)', pg_temp.cta('p05', 'prueba-235b'), 'al_dia:');
select pg_temp.es('P05 local a: las dos NC en duda', pg_temp.cta('p05') || ' ' || pg_temp.num('p05'), 'a_revisar:nc_en_duda 0|1800|0');
-- P06 · servicio por banco y «no emite FE» → sin cuenta; FE de emisor sin proveedor y FE rechazada → fuera
select pg_temp.sup('p06', 306);
insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, nota, por, rol)
select 'prueba-235a', pg_temp.ced(306), true, 'banco', (select id from public.pl_cuentas limit 1), 'servicio de prueba', owner_id, 'owner' from _c235;
select pg_temp.fe('p06f', 4051, 306, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('p06m', 'p06', 'prueba-235a', 12000, pg_temp.tt(3));
select pg_temp.es('P06 servicio por banco: sin cuenta', pg_temp.cta('p06') || ' ' || pg_temp.mov('p06m') || ' ' || pg_temp.mov('p06f'),
                  'AUSENTE false|servicio_banco|- false|servicio_banco|-');
select pg_temp.sup('p06b', 307);
insert into public.proveedor_compras_config (supplier_id, location_id, emite_fe) values (pg_temp.id('p06b'), 'prueba-235a', false);
select pg_temp.pago('p06bm', 'p06b', 'prueba-235a', 3000, pg_temp.tt(3));
select pg_temp.es('P06b no emite FE: sin cuenta', pg_temp.cta('p06b') || ' ' || pg_temp.mov('p06bm'), 'AUSENTE false|no_emite_fe|-');
select pg_temp.fe('p06c', 4052, 399, 'prueba-235a', pg_temp.tt(2), 5000);
select pg_temp.es('P06c emisor sin proveedor: fuera', pg_temp.mov('p06c'), 'false|emisor_sin_proveedor|-');
select pg_temp.sup('p06d', 308);
select pg_temp.fe('p06df', 4053, 308, 'prueba-235a', pg_temp.tt(2), 5000);
select pg_temp.pago('p06dm', 'p06d', 'prueba-235a', 5000, pg_temp.tt(3));
select pg_temp.rechazar('p06df');
select pg_temp.es('P06d FE rechazada por Hacienda: fuera; el pago queda de más', pg_temp.mov('p06df') || ' ' || pg_temp.cta('p06d'),
                  'false|rechazada_hacienda|- a_revisar:pago_de_mas');
select pg_temp.sup('p06e', 309);
update public.suppliers set is_active = false where id = pg_temp.id('p06e');
select pg_temp.pago('p06em', 'p06e', 'prueba-235a', 5000, pg_temp.tt(3));
select pg_temp.es('P06e proveedor inactivo: fuera', pg_temp.mov('p06em'), 'false|proveedor_inactivo|-');
select pg_temp.pago('p06x', null, 'prueba-235a', 5000, pg_temp.tt(3));
select pg_temp.es('P06x egreso sin proveedor: fuera', pg_temp.mov('p06x'), 'false|sin_proveedor|-');
-- P07 · pago en dólares de la Bandeja (₡ = $ × TC): cuenta USD, siempre a revisar
select pg_temp.sup('p07', 310);
select pg_temp.fe('p07f', 4061, 310, 'prueba-235a', pg_temp.tt(2), 20, moneda => 'USD');
select pg_temp.pago('p07m', 'p07', 'prueba-235a', 12500, pg_temp.tt(3));
update public.cash_movements set amount_usd = 25, exchange_rate = 500 where id = pg_temp.id('p07m');
select pg_temp.es('P07 USD: a revisar (5 $ de más) · moneda_usd', pg_temp.cta('p07', 'prueba-235a', 'USD') || ' ' || pg_temp.num('p07', 'prueba-235a', 'USD'),
                  'a_revisar:pago_de_mas+moneda_usd 5|5|0');
select pg_temp.es('P07 no abre cuenta en colones', pg_temp.cta('p07'), 'AUSENTE');
-- P08 · aplicación de un crédito DESDE el corte baja el pago real; revertida, vuelve
select pg_temp.sup('p08', 311);
select pg_temp.fe('p08f', 4071, 311, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('p08m', 'p08', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.cred('p08c', 'p08', 1000, pg_temp.tt(1));
select pg_temp.aplicar('p08a', 'p08c', 'p08m', 1000);
select pg_temp.es('P08 pago real 10 000: al día', pg_temp.cta('p08'), 'al_dia:');
update public.credit_applications set reversed = true where id = pg_temp.id('p08a');
select pg_temp.es('P08 aplicación revertida: a revisar', pg_temp.cta('p08'), 'a_revisar:pago_de_mas');
-- P09 · fecha del pago = última aprobación de la auditoría (052); el mes del estado de cuenta la usa
select pg_temp.sup('p09', 312);
select pg_temp.fe('p09f', 4081, 312, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('p09m', 'p09', 'prueba-235a', 10000, pg_temp.tt(3), 'pendiente');
insert into public.movement_edits (movement_id, edited_at, before, after, changed) values
  (pg_temp.id('p09m'), pg_temp.tt(5), '{}', '{}', '{"status": {"old": "pendiente", "new": "aprobado"}}'),
  (pg_temp.id('p09m'), pg_temp.tt(6), '{}', '{}', '{"status": {"old": "aprobado", "new": "pendiente"}}'),
  (pg_temp.id('p09m'), pg_temp.tt(7), '{}', '{}', '{"status": {"old": "pendiente", "new": "aprobado"}}'),
  (pg_temp.id('p09m'), pg_temp.tt(8), '{}', '{}', '{"amount_crc": {"old": 9000, "new": 10000}}');
update public.cash_movements set status = 'aprobado' where id = pg_temp.id('p09m');
delete from public.movement_edits where movement_id = pg_temp.id('p09m') and edited_at = now();   -- la fila del trigger 052 (hora de la prueba)
select pg_temp.ok('P09 fecha del pago = última aprobación', (select m.fecha = pg_temp.tt(7) and m.registrado = pg_temp.tt(3)
  from public._cc_movimientos() m where m.hecho_id = pg_temp.id('p09m')));
select pg_temp.ok('P09 el estado de cuenta trae los meses y el acumulado cierra con la cuenta',
  (select (x -> 'cuenta' ->> 'exceso')::numeric = (x -> 'meses' -> -1 ->> 'exceso')::numeric
      and (x -> 'cuenta' ->> 'neto')::numeric = (x -> 'meses' -> -1 ->> 'neto')::numeric
      and jsonb_array_length(x -> 'movimientos') = 2
     from (select pg_temp.ver((select owner_id from _c235), format('select public.cc_proveedor_cuenta(%L, %L)', pg_temp.id('p09'), 'prueba-235a'))::jsonb x) z));

-- ══════════ CASOS DEL VERIFICADOR del #474 (ronda 3, X01–X14), portados. Ficticios. ══════════
create function pg_temp.at(n integer, hora text) returns timestamptz language sql stable as
$$ select (pg_temp.d(n) + hora::time) at time zone 'America/Costa_Rica' $$;
grant execute on all functions in schema pg_temp to public;

-- X01 · pago de una factura ANTERIOR al corte sin foto (o con fecha > 60 d) compensa una FE nueva SIN pagar; hay NC firme.
--       Realidad: le debemos B (5 000) − NC (1 000) = 4 000. Spec 1.6: «sin foto… nunca en confiable».
select pg_temp.sup('x01', 901);
select pg_temp.fe('x01a', 9001, 901, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('x01p', 'x01', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('x01n', 9002, 901, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9001), '02');
select pg_temp.fe('x01b', 9003, 901, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('x01z', 'x01', 'prueba-235a', 5000, pg_temp.tt(7), foto => false);     -- paga una factura de octubre, sin foto
select pg_temp.es('X01 pago de factura vieja sin foto + FE nueva sin pagar + NC: NO confiable', pg_temp.cta('x01') || ' ' || pg_temp.num('x01'), 'a_revisar:pago_sin_fecha_factura 0|1000|1000');
-- X01b · igual, con foto de fecha real a 61 días (factura vieja de verdad, no mal leída)
select pg_temp.sup('x01b', 902);
select pg_temp.fe('x01ba', 9011, 902, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('x01bp', 'x01b', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('x01bn', 9012, 902, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9011), '02');
select pg_temp.fe('x01bb', 9013, 902, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('x01bz', 'x01b', 'prueba-235a', 5000, pg_temp.tt(7), foto => false);
select pg_temp.foto('x01bd', 'x01bz', null, to_char(pg_temp.d(13 + 61), 'YYYY-MM-DD'));
select pg_temp.es('X01b factura de 61 días (real) + FE sin pagar + NC: NO confiable', pg_temp.cta('x01b'), 'a_revisar:pago_sin_fecha_factura');

-- X02 · NC de devolución que devuelve MÁS de lo comprado (_fe_notas: devolucion_excede; 212/216: «para revisar»)
select pg_temp.sup('x02', 903);
select pg_temp.fe('x02f', 9021, 903, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('x02p', 'x02', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('x02n', 9022, 903, 'prueba-235a', pg_temp.tt(5), 3000, 'nota_credito', pg_temp.clave(9021), '06');
update public.fe_lineas set cantidad = 5 where comprobante_id = pg_temp.id('x02n');
select pg_temp.ok('X02 precondición: _fe_notas marca devolucion_excede y efecto devolucion',
  (select bool_and(x.devolucion_excede and x.efecto = 'devolucion') from public._fe_notas(null, pg_temp.d(20)) x where x.nota_id = pg_temp.id('x02n')));
select pg_temp.es('X02 NC «devolvieron más de lo comprado»: NO confiable (en duda)', pg_temp.cta('x02') || ' ' || pg_temp.mov('x02n'), 'a_revisar:nc_en_duda true|-|en_duda');

-- X03 · B-1 en la medianoche de CR (registro a las 23:59:59 y a las 00:00:00 hora CR)
select pg_temp.sup('x03', 904);
select pg_temp.fe('x03f', 9031, 904, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('x03a', 'x03', 'prueba-235a', 1000, pg_temp.at(17, '23:59:59')); select pg_temp.foto('x03ad', 'x03a', null, to_char(pg_temp.d(17 + 60), 'YYYY-MM-DD'));
select pg_temp.pago('x03b', 'x03', 'prueba-235a', 1000, pg_temp.at(17, '00:00:00')); select pg_temp.foto('x03bd', 'x03b', null, to_char(pg_temp.d(17 + 60), 'YYYY-MM-DD'));
select pg_temp.pago('x03c', 'x03', 'prueba-235a', 1000, pg_temp.at(17, '00:00:00')); select pg_temp.foto('x03cd', 'x03c', null, to_char(pg_temp.d(17 + 61), 'YYYY-MM-DD'));
select pg_temp.pago('x03d', 'x03', 'prueba-235a', 1000, pg_temp.at(17, '23:59:59')); select pg_temp.foto('x03dd', 'x03d', null, to_char(pg_temp.d(17 + 61), 'YYYY-MM-DD'));
select pg_temp.es('X03a 23:59:59 CR, 60 días CR: sale', pg_temp.mov('x03a'), 'false|factura_anterior_corte|-');
select pg_temp.es('X03b 00:00:00 CR, 60 días: sale', pg_temp.mov('x03b'), 'false|factura_anterior_corte|-');
select pg_temp.es('X03c 00:00:00 CR, 61 días: queda', pg_temp.mov('x03c'), 'true|-|-');
select pg_temp.es('X03d 23:59:59 CR, 61 días: queda', pg_temp.mov('x03d'), 'true|-|-');
-- X03e · borde del corte: foto con fecha = día del corte (no anterior) → queda; foto 1 día antes del corte → sale
select pg_temp.pago('x03e', 'x03', 'prueba-235a', 1000, pg_temp.tt(1)); select pg_temp.foto('x03ed', 'x03e', null, to_char(pg_temp.d(20), 'YYYY-MM-DD'));
select pg_temp.pago('x03g', 'x03', 'prueba-235a', 1000, pg_temp.tt(1)); select pg_temp.foto('x03gd', 'x03g', null, to_char(pg_temp.d(21), 'YYYY-MM-DD'));
select pg_temp.es('X03e fecha = día del corte: queda', pg_temp.mov('x03e'), 'true|-|-');
select pg_temp.es('X03g fecha = día antes del corte: sale', pg_temp.mov('x03g'), 'false|factura_anterior_corte|-');

-- X04 · fecha de foto no ISO: queda (lo ilegible no cuenta)
select pg_temp.sup('x04', 905);
select pg_temp.pago('x04a', 'x04', 'prueba-235a', 1000, pg_temp.tt(3)); select pg_temp.foto('x04ad', 'x04a', null, to_char(pg_temp.d(25), 'DD/MM/YYYY'));
select pg_temp.pago('x04b', 'x04', 'prueba-235a', 1000, pg_temp.tt(3)); select pg_temp.foto('x04bd', 'x04b', null, to_char(pg_temp.d(25), 'YYYY-MM-DD') || 'T00:00:00');
select pg_temp.es('X04a dd/mm/aaaa: queda', pg_temp.mov('x04a'), 'true|-|-');
select pg_temp.es('X04b con hora: queda', pg_temp.mov('x04b'), 'true|-|-');

-- X05 · pago mixto + NC firme: nunca confiable
select pg_temp.sup('x05', 906);
select pg_temp.fe('x05f', 9051, 906, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('x05p', 'x05', 'prueba-235a', 10000, pg_temp.tt(3));
update public.cash_movements set amount_usd = 5, exchange_rate = 500 where id = pg_temp.id('x05p');
select pg_temp.fe('x05n', 9052, 906, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9051), '02');
select pg_temp.es('X05 mixto + NC firme: a revisar con pago_mixto', pg_temp.cta('x05'), 'a_revisar:pago_mixto');

-- X06 · pago con fecha futura + NC firme: nunca confiable
select pg_temp.sup('x06', 907);
select pg_temp.fe('x06f', 9061, 907, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('x06p', 'x06', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('x06n', 9062, 907, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9061), '02');
select pg_temp.pago('x06z', 'x06', 'prueba-235a', 300, now() + interval '3 hours');
select pg_temp.es('X06 fecha futura + NC firme: a revisar con pago_fecha_futura', pg_temp.cta('x06'), 'a_revisar:pago_fecha_futura');

-- X07 · NC en otro local que su factura: en duda, no firme
select pg_temp.sup('x07', 908);
select pg_temp.fe('x07f', 9071, 908, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('x07p', 'x07', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('x07n', 9072, 908, 'prueba-235b', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9071), '02');
select pg_temp.es('X07 NC de otro local: en duda', pg_temp.mov('x07n'), 'true|-|en_duda');
select pg_temp.ok('X07 ninguna cuenta del proveedor es confiable',
  not exists (select 1 from public._cc_cuentas(null) c where c.supplier_id = pg_temp.id('x07') and c.estado = 'confiable'));

-- X08 · fusión: pagos en el proveedor inactivo, FE en el activo con la misma cédula → le debemos (lado seguro), partición
select pg_temp.sup('x08v', 909, 'Prueba 235 fusion vieja zeta SA');
update public.suppliers set is_active = false where id = pg_temp.id('x08v');
select pg_temp.sup('x08', 909, 'Prueba 235 otro nombre nuevo SA');
select pg_temp.fe('x08f', 9081, 909, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('x08n', 9082, 909, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9081), '02');
select pg_temp.pago('x08p', 'x08v', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.es('X08 activo: le debemos (el pago quedó en el viejo)', pg_temp.est('x08'), 'le_debemos');
select pg_temp.es('X08 pago del inactivo: fuera proveedor_inactivo', pg_temp.mov('x08p'), 'false|proveedor_inactivo|-');

-- X09 · USD con NC firme en USD: nunca confiable (D-5)
select pg_temp.sup('x09', 910);
select pg_temp.fe('x09f', 9091, 910, 'prueba-235a', pg_temp.tt(2), 100, 'factura', null, null, 'USD');
select pg_temp.pago('x09p', 'x09', 'prueba-235a', 50000, pg_temp.tt(3));
update public.cash_movements set amount_usd = 100, exchange_rate = 500 where id = pg_temp.id('x09p');
select pg_temp.fe('x09n', 9092, 910, 'prueba-235a', pg_temp.tt(5), 20, 'nota_credito', pg_temp.clave(9091), '02', 'USD');
select pg_temp.es('X09 USD con NC firme: a revisar moneda_usd', pg_temp.cta('x09', 'prueba-235a', 'USD'), 'a_revisar:moneda_usd');
select pg_temp.es('X09 no abre cuenta CRC', pg_temp.cta('x09'), 'AUSENTE');

-- X10 · posible duplicado (nombre contenido, sin cédula) bloquea confiable aunque haya NC firme
select pg_temp.sup('x10', 911, 'Prueba 235 Pescaderia Marina SA');
select pg_temp.sup('x10b', 912, 'Pescaderia Marina', false);
select pg_temp.fe('x10f', 9101, 911, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('x10p', 'x10', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('x10n', 9102, 911, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9101), '02');
select pg_temp.es('X10 duplicado + NC: a revisar posible_duplicado', pg_temp.cta('x10'), 'a_revisar:posible_duplicado');

-- X11 · I-2 propio: mover la foto entre dos pagos (fechas recientes), descartar y elegir, agrupar: nada cambia
create temp table _x11 on commit drop as select pg_temp.foto_cuentas() as f;
select pg_temp.foto('x11d', 'x01p', 9001);
select pg_temp.descartar('x01b'); select pg_temp.agrupar('x01b', 'x01z');
update public.documents set linked_movement_id = pg_temp.id('x02p') where id = pg_temp.id('x11d');
select pg_temp.ok('X11 foto, descarte y grupo nuevos: ninguna cuenta cambia', pg_temp.foto_cuentas() = (select f from _x11));

-- X12 · I-1 propio: cada FE/ND/NC de la ventana y cada egreso de mercadería o ingreso con proveedor desde el corte sale UNA vez
select pg_temp.ok('X12 partición: hechos únicos',
  (select count(*) = count(distinct hecho_id) from public._cc_movimientos()));
select pg_temp.ok('X12 partición: ningún hecho de la ventana se pierde',
  not exists (select c.id from public.fe_comprobantes c where c.tipo in ('factura','tiquete','factura_compra','nota_credito','nota_debito')
                 and coalesce(c.fecha_emision, c.recibido_en) >= public.fe_corte_historico()
               except select hecho_id from public._cc_movimientos())
  and not exists (select m.id from public.cash_movements m where m.created_at >= public.fe_corte_historico()
                    and (m.movement_type = 'egreso_mercaderia' or (m.movement_type = 'ingreso' and m.supplier_id is not null))
                  except select hecho_id from public._cc_movimientos()));
select pg_temp.ok('X12 cada hecho dentro abre cuenta (dentro ⇒ proveedor y local)',
  not exists (select 1 from public._cc_movimientos() m where m.dentro and (m.supplier_id is null or m.location_id is null)));

-- X13 · I-3/I-4 global sobre TODO lo armado: confiable ⇒ NC firme ≥ 500, exceso ≤ 500, sin dudas; firme ≤ nc_firme y ≤ neto
select pg_temp.ok('X13 I-3/I-4 global',
  not exists (select 1 from public._cc_cuentas(null) c
               where c.firme > c.nc_firme or c.firme > c.neto
                  or (c.estado = 'confiable' and (c.nc_firme < 500 or c.exceso > 500 or cardinality(c.dudas) > 0 or c.n_nc_firme = 0))));

-- X14 · I-5 propio: lista del local b = filtro de la cuenta sin local
select pg_temp.ok('X14 I-5 local b',
  not exists ((select * from public._cc_cuentas('prueba-235b')) except (select * from public._cc_cuentas(null) where location_id = 'prueba-235b'))
  and not exists ((select * from public._cc_cuentas(null) where location_id = 'prueba-235b') except (select * from public._cc_cuentas('prueba-235b'))));

-- ══════════ CASOS DEL VERIFICADOR del #474, ronda 4 (Q01–Q13), portados. Ficticios. ══════════
create function pg_temp.doc(k text, mov text, tipo text, fecha text) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-235/q-' || k || '.jpg', md5('q235-' || k), tipo,
          case when fecha is null then jsonb_build_object('tipo', tipo) else jsonb_build_object('tipo', tipo, 'fecha', fecha) end,
          'procesado', pg_temp.id(mov), now()) returning id into i;
  return pg_temp.reg(k, i);
end $$;
grant execute on all functions in schema pg_temp to public;
-- base común: FE 10 000 pagada exacta (con foto de factura), NC firme 1 000, FE nueva 5 000 SIN pagar y un pago de 5 000
-- de una factura VIEJA. Realidad: le debemos 4 000. Nunca puede ser confiable.
-- Q01 · el pago de la factura vieja solo trae una PROFORMA con fecha reciente (no es fecha de factura)
select pg_temp.sup('q01', 951);
select pg_temp.fe('q01a', 9501, 951, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q01p', 'q01', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q01n', 9502, 951, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9501), '02');
select pg_temp.fe('q01b', 9503, 951, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('q01z', 'q01', 'prueba-235a', 5000, pg_temp.tt(7), foto => false);
select pg_temp.doc('q01d', 'q01z', 'proforma', to_char(pg_temp.d(13), 'YYYY-MM-DD'));
select pg_temp.es('Q01 pago con solo una proforma fechada: NO confiable', pg_temp.est('q01'), 'a_revisar');
-- Q02 · el pago trae una foto de factura con fecha FUTURA (año mal leído)
select pg_temp.sup('q02', 952);
select pg_temp.fe('q02a', 9511, 952, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q02p', 'q02', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q02n', 9512, 952, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9511), '02');
select pg_temp.fe('q02b', 9513, 952, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('q02z', 'q02', 'prueba-235a', 5000, pg_temp.tt(7), foto => false);
select pg_temp.foto('q02d', 'q02z', null, to_char(pg_temp.d(-3650), 'YYYY-MM-DD'));
select pg_temp.es('Q02 foto con fecha futura (10 años): NO confiable', pg_temp.est('q02'), 'a_revisar');
-- Q02b · fecha imposible pero con forma ISO (mes 13)
select pg_temp.sup('q02b', 953);
select pg_temp.fe('q02ba', 9521, 953, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q02bp', 'q02b', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q02bn', 9522, 953, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9521), '02');
select pg_temp.fe('q02bb', 9523, 953, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('q02bz', 'q02b', 'prueba-235a', 5000, pg_temp.tt(7), foto => false);
select pg_temp.foto('q02bd', 'q02bz', null, to_char(pg_temp.d(0), 'YYYY') || '-13-45');
select pg_temp.es('Q02b fecha ISO imposible (mes 13): NO confiable', pg_temp.est('q02b'), 'a_revisar');
-- Q03 · foto con dos facturas: una reciente y otra de 61 días antes del corte (la vieja no la saca B-1)
select pg_temp.sup('q03', 954);
select pg_temp.fe('q03a', 9531, 954, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q03p', 'q03', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q03n', 9532, 954, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9531), '02');
select pg_temp.fe('q03b', 9533, 954, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('q03z', 'q03', 'prueba-235a', 5000, pg_temp.tt(7), foto => false);
select pg_temp.foto('q03d', 'q03z', null, to_char(pg_temp.d(13 + 61), 'YYYY-MM-DD'), varias => true);
select pg_temp.es('Q03 foto con fecha nueva + fecha vieja de 61 días: NO confiable', pg_temp.est('q03'), 'a_revisar');
-- Q04 · B-1 lo dispara una PROFORMA anterior al corte (no es fecha de factura): el pago tiene que quedar
select pg_temp.sup('q04', 955);
select pg_temp.fe('q04a', 9541, 955, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q04p', 'q04', 'prueba-235a', 10000, pg_temp.tt(3), foto => false);
select pg_temp.doc('q04d', 'q04p', 'proforma', to_char(pg_temp.d(25), 'YYYY-MM-DD'));
select pg_temp.es('Q04 proforma anterior al corte no saca el pago (B-1 es por fecha de factura)', split_part(pg_temp.mov('q04p'), '|', 1), 'true');
-- Q05 · I-2 del motivo nuevo: desvincular la foto cambia el estado, NO las cifras
select pg_temp.sup('q05', 956);
select pg_temp.fe('q05a', 9551, 956, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q05p', 'q05', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q05n', 9552, 956, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9551), '02');
create temp table _q05 on commit drop as select pg_temp.num('q05') as n, pg_temp.cta('q05') as c;
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('q05p');
select pg_temp.es('Q05 antes confiable', (select c from _q05), 'confiable:');
select pg_temp.es('Q05 sin foto: a revisar por pago_sin_fecha_factura', pg_temp.cta('q05'), 'a_revisar:pago_sin_fecha_factura');
select pg_temp.es('Q05 mismas cifras con y sin foto', pg_temp.num('q05'), (select n from _q05));
-- Q06 · foto de factura sin la clave «fecha»
select pg_temp.sup('q06', 957);
select pg_temp.fe('q06a', 9561, 957, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q06p', 'q06', 'prueba-235a', 10000, pg_temp.tt(3), foto => false);
select pg_temp.doc('q06d', 'q06p', 'factura', null);
select pg_temp.fe('q06n', 9562, 957, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9561), '02');
select pg_temp.es('Q06 foto sin fecha: a revisar pago_sin_fecha_factura, pago dentro', pg_temp.cta('q06') || ' ' || pg_temp.mov('q06p'), 'a_revisar:pago_sin_fecha_factura true|-|-');
-- Q07 · NC de devolución que excede + otra NC firme: confiable SOLO por la firme; la que excede suma en neto, no en firme
select pg_temp.sup('q07', 958);
select pg_temp.fe('q07a', 9571, 958, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q07p', 'q07', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q07n', 9572, 958, 'prueba-235a', pg_temp.tt(5), 3000, 'nota_credito', pg_temp.clave(9571), '06');
update public.fe_lineas set cantidad = 5 where comprobante_id = pg_temp.id('q07n');
select pg_temp.fe('q07m', 9573, 958, 'prueba-235a', pg_temp.tt(6), 1000, 'nota_credito', pg_temp.clave(9571), '02');
select pg_temp.es('Q07 NC que excede en duda, la otra firme', pg_temp.mov('q07n') || ' ' || pg_temp.mov('q07m'), 'true|-|en_duda true|-|firme');
select pg_temp.es('Q07 cifras exceso|neto|firme', pg_temp.num('q07'), '0|4000|1000');
-- Q08 · aplicación de crédito 053 (desde el corte) mayor que el pago: pago real negativo, lado seguro
select pg_temp.sup('q08', 959);
select pg_temp.fe('q08a', 9581, 959, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q08p', 'q08', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q08n', 9582, 959, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9581), '02');
select pg_temp.cred('q08c', 'q08', 3000, pg_temp.tt(4));
select pg_temp.pago('q08z', 'q08', 'prueba-235a', 1000, pg_temp.tt(6));
select pg_temp.aplicar('q08ap', 'q08c', 'q08z', 3000);
select pg_temp.es('Q08 aplicación > pago: le debemos, exceso −2000', pg_temp.est('q08') || ' ' || pg_temp.num('q08'), 'le_debemos -2000|-1000|-1000');
-- Q09 · otro_local en el borde exacto: exceso −500 en B no compensa; −500,01 sí
select pg_temp.sup('q09', 960);
select pg_temp.fe('q09a', 9591, 960, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q09p', 'q09', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q09n', 9592, 960, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9591), '02');
select pg_temp.fe('q09b', 9593, 960, 'prueba-235b', pg_temp.tt(4), 500);
select pg_temp.es('Q09 B con exceso −500 exacto: A confiable', pg_temp.cta('q09'), 'confiable:');
update public.fe_comprobantes set total_comprobante = 500.01 where id = pg_temp.id('q09b');
select pg_temp.es('Q09 B con −500,01: A a revisar otro_local', pg_temp.cta('q09'), 'a_revisar:otro_local');
-- Q10 · un ingreso con proveedor (devolución de plata) no dispara pago_sin_fecha_factura
select pg_temp.sup('q10', 961);
select pg_temp.fe('q10a', 9601, 961, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q10p', 'q10', 'prueba-235a', 11000, pg_temp.tt(3));
select pg_temp.ingreso('q10i', 'q10', 'prueba-235a', 1000, pg_temp.tt(4));
select pg_temp.fe('q10n', 9602, 961, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9601), '02');
select pg_temp.es('Q10 ingreso sin foto + NC: confiable 1000', pg_temp.cta('q10') || ' ' || pg_temp.num('q10'), 'confiable: 0|1000|1000');
-- Q11 · NC con total nulo del emisor en la cuenta: bloquea confiable
select pg_temp.sup('q11', 962);
select pg_temp.fe('q11a', 9611, 962, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q11p', 'q11', 'prueba-235a', 10000, pg_temp.tt(3));
select pg_temp.fe('q11n', 9612, 962, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(9611), '02');
select pg_temp.fe('q11m', 9613, 962, 'prueba-235a', pg_temp.tt(6), 300, 'nota_debito', pg_temp.clave(9611), '02');
update public.fe_comprobantes set total_comprobante = null where id = pg_temp.id('q11m');
select pg_temp.es('Q11 ND sin total: a revisar total_nulo', pg_temp.cta('q11'), 'a_revisar:total_nulo');
-- Q12 · I-5 de la LISTA: los contadores de un local = la cuenta sin filtro, filtrada (owner, local b)
select pg_temp.ok('Q12 I-5 lista local b = cuentas sin filtro',
  (pg_temp.ver((select owner_id from _c235), $q$select (public.cc_proveedores_saldos('prueba-235b')->'contadores'->>'cuentas')$q$))::int
   = (select count(*) from public._cc_cuentas(null) c where c.location_id = 'prueba-235b'));
-- Q13 · el estado de cuenta (detalle) da la MISMA cuenta que la lista (camino p_mo) para cada cuenta propia
select pg_temp.ok('Q13 detalle = lista para q01..q11',
  not exists (select 1 from (values ('q01'),('q02'),('q03'),('q05'),('q06'),('q07'),('q08'),('q10'),('q11')) v(k)
               where pg_temp.ver((select owner_id from _c235), format($q$select public.cc_proveedor_cuenta(%L, 'prueba-235a', 'CRC')->'cuenta'->>'estado'$q$, pg_temp.id(v.k)))
                     is distinct from pg_temp.est(v.k)));

-- ── ronda 4, propios ──
-- Q03b · dos fechas de factura: una en la ventana de B-1 y otra desde el corte → NO sale (B-1 exige todas) y lleva la duda
select pg_temp.sup('q03b', 963);
select pg_temp.fe('q03ba', 9621, 963, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('q03bz', 'q03b', 'prueba-235a', 10000, pg_temp.tt(7), foto => false);
select pg_temp.foto('q03bd', 'q03bz', null, to_char(pg_temp.d(25), 'YYYY-MM-DD'), varias => true);
select pg_temp.es('Q03b una fecha en la ventana de B-1 y otra desde el corte: queda, con la duda', pg_temp.mov('q03bz') || ' ' || pg_temp.cta('q03b'),
                  'true|-|- al_dia:pago_sin_fecha_factura');
-- Q03c · todas las fechas de factura en la ventana de B-1 (dos fotos) → sale
select pg_temp.pago('q03cz', 'q03b', 'prueba-235a', 3000, pg_temp.tt(7), foto => false);
select pg_temp.foto('q03cd', 'q03cz', null, to_char(pg_temp.d(25), 'YYYY-MM-DD'));
select pg_temp.foto('q03ce', 'q03cz', null, to_char(pg_temp.d(30), 'YYYY-MM-DD'));
select pg_temp.es('Q03c todas las fechas en la ventana de B-1: sale', pg_temp.mov('q03cz'), 'false|factura_anterior_corte|-');
-- Q14 · la LISTA ve la duda (camino que pasa los movimientos a _cc_cuentas)
select pg_temp.es('Q14 la lista lleva pago_sin_fecha_factura en la cuenta de X01',
  pg_temp.ver((select owner_id from _c235), format($q$select string_agg(m, '+') from jsonb_array_elements(public.cc_proveedores_saldos('prueba-235a') -> 'cuentas') x,
      jsonb_array_elements_text(x -> 'motivos') m where x ->> 'supplier_id' = %L$q$, pg_temp.id('x01'))), 'pago_sin_fecha_factura');
-- Q15 · pago en dólares con una aplicación de crédito en colones: la aplicación no baja el pago en dólares
select pg_temp.sup('q15', 964);
select pg_temp.fe('q15f', 9631, 964, 'prueba-235a', pg_temp.tt(2), 20, moneda => 'USD');
select pg_temp.pago('q15m', 'q15', 'prueba-235a', 12500, pg_temp.tt(3));
update public.cash_movements set amount_usd = 25, exchange_rate = 500 where id = pg_temp.id('q15m');
select pg_temp.cred('q15c', 'q15', 1000, pg_temp.tt(1));
select pg_temp.aplicar('q15a', 'q15c', 'q15m', 1000);
select pg_temp.es('Q15 USD con aplicación en colones: exceso 5 $', pg_temp.num('q15', 'prueba-235a', 'USD'), '5|5|0');

-- ══════════ CASOS DEL VERIFICADOR del #474, ronda 5 (R00–R13), portados. Ficticios. ══════════
-- base(k, n): FE 10 000 pagada exacta (foto automática), NC firme 1 000 → confiable 1 000. Encima, cada caso agrega lo suyo.
create function pg_temp.base(k text, n integer) returns void language plpgsql as $$
begin
  perform pg_temp.sup(k, n);
  perform pg_temp.fe(k || 'a', n * 10 + 1, n, 'prueba-235a', pg_temp.tt(2), 10000);
  perform pg_temp.pago(k || 'p', k, 'prueba-235a', 10000, pg_temp.tt(3));
  perform pg_temp.fe(k || 'n', n * 10 + 2, n, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(n * 10 + 1), '02');
end $$;
-- documento con raw_json libre unido a un movimiento
create function pg_temp.docj(k text, mov text, tipo text, j jsonb) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-235/r-' || k || '.jpg', md5('r235-' || k), tipo, j, 'procesado', pg_temp.id(mov), now()) returning id into i;
  return pg_temp.reg(k, i);
end $$;
grant execute on all functions in schema pg_temp to public;

-- R00 control: la base es confiable
select pg_temp.base('r00', 1700);
select pg_temp.es('R00 control base confiable', pg_temp.cta('r00') || ' ' || pg_temp.num('r00'), 'confiable: 0|1000|1000');

-- R01 · X01 escondido: pago de 15 000 con DOS facturas en la foto: una con fecha nueva (la FE del sistema) y otra SIN fecha
--       legible (la factura vieja). FE nueva C 5 000 sin pagar. Realidad: le debemos 4 000. No puede ser confiable.
select pg_temp.sup('r01', 1701);
select pg_temp.fe('r01a', 17011, 1701, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('r01n', 17012, 1701, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(17011), '02');
select pg_temp.fe('r01c', 17013, 1701, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('r01p', 'r01', 'prueba-235a', 15000, pg_temp.tt(3), foto => false);
select pg_temp.docj('r01d', 'r01p', 'factura', jsonb_build_object('documentos', jsonb_build_array(
  jsonb_build_object('tipo', 'factura', 'fecha', to_char(pg_temp.d(17), 'YYYY-MM-DD')),
  jsonb_build_object('tipo', 'factura'))));
select pg_temp.es('R01 factura con fecha + factura SIN fecha en el mismo pago: NO confiable', pg_temp.est('r01'), 'a_revisar');
-- R01b · igual, la segunda factura con fecha imposible (mes 13)
select pg_temp.sup('r01b', 1702);
select pg_temp.fe('r01ba', 17021, 1702, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('r01bn', 17022, 1702, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(17021), '02');
select pg_temp.fe('r01bc', 17023, 1702, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('r01bp', 'r01b', 'prueba-235a', 15000, pg_temp.tt(3), foto => false);
select pg_temp.docj('r01bd', 'r01bp', 'factura', jsonb_build_object('documentos', jsonb_build_array(
  jsonb_build_object('tipo', 'factura', 'fecha', to_char(pg_temp.d(17), 'YYYY-MM-DD')),
  jsonb_build_object('tipo', 'factura', 'fecha', '2026-13-01'))));
select pg_temp.es('R01b factura con fecha + factura con fecha imposible: NO confiable', pg_temp.est('r01b'), 'a_revisar');
-- R01c · igual, dos fotos separadas (una con fecha nueva, otra de factura sin fecha)
select pg_temp.sup('r01c', 1703);
select pg_temp.fe('r01ca', 17031, 1703, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.fe('r01cn', 17032, 1703, 'prueba-235a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(17031), '02');
select pg_temp.fe('r01cc', 17033, 1703, 'prueba-235a', pg_temp.tt(6), 5000);
select pg_temp.pago('r01cp', 'r01c', 'prueba-235a', 15000, pg_temp.tt(3));
select pg_temp.doc('r01cd', 'r01cp', 'factura', null);
select pg_temp.es('R01c foto con fecha + otra foto de factura sin fecha: NO confiable', pg_temp.est('r01c'), 'a_revisar');

-- R02 · tipo de documento con MAYÚSCULAS («Factura») y fecha nueva: lado seguro (sin fecha → a revisar), nunca error
select pg_temp.base('r02', 1704);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r02p');
select pg_temp.doc('r02d', 'r02p', 'Factura', to_char(pg_temp.d(17), 'YYYY-MM-DD'));
select pg_temp.es('R02 tipo «Factura» (mayúscula): no da fecha, cifras iguales', pg_temp.cta('r02') || ' ' || pg_temp.num('r02'), 'a_revisar:pago_sin_fecha_factura 0|1000|1000');
-- R03 · tipo NULO en la columna y en el JSON
select pg_temp.base('r03', 1705);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r03p');
select pg_temp.docj('r03d', 'r03p', null, jsonb_build_object('fecha', to_char(pg_temp.d(17), 'YYYY-MM-DD')));
select pg_temp.es('R03 tipo nulo: sin fecha', pg_temp.cta('r03'), 'a_revisar:pago_sin_fecha_factura');

-- R04 · una foto de factura (fecha nueva) + una PROFORMA vieja anterior al corte en el mismo pago: la proforma no cuenta
select pg_temp.base('r04', 1706);
select pg_temp.doc('r04d', 'r04p', 'proforma', to_char(pg_temp.d(25), 'YYYY-MM-DD'));
select pg_temp.es('R04 factura + proforma vieja: confiable y el pago dentro', pg_temp.cta('r04') || ' ' || pg_temp.mov('r04p'), 'confiable: true|-|-');
-- R04b · factura en la ventana de B-1 + proforma de fecha nueva: B-1 saca el pago (la proforma no da fecha)
select pg_temp.sup('r04b', 1707);
select pg_temp.fe('r04ba', 17071, 1707, 'prueba-235a', pg_temp.tt(2), 10000);
select pg_temp.pago('r04bp', 'r04b', 'prueba-235a', 10000, pg_temp.tt(3), foto => false);
select pg_temp.doc('r04bd', 'r04bp', 'factura', to_char(pg_temp.d(25), 'YYYY-MM-DD'));
select pg_temp.doc('r04be', 'r04bp', 'proforma', to_char(pg_temp.d(17), 'YYYY-MM-DD'));
select pg_temp.es('R04b factura B-1 + proforma nueva: el pago sale', pg_temp.mov('r04bp'), 'false|factura_anterior_corte|-');

-- R05 · borde del día del registro en hora CR: pago registrado a las 23:30 CR del día D (ya es D+1 en UTC)
select pg_temp.base('r05', 1708);
update public.cash_movements set created_at = (pg_temp.d(17) + time '23:30') at time zone 'America/Costa_Rica' where id = pg_temp.id('r05p');
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r05p');
select pg_temp.doc('r05d', 'r05p', 'factura', to_char(pg_temp.d(17), 'YYYY-MM-DD'));
select pg_temp.es('R05 fecha = día CR del registro (23:30 CR): vale', pg_temp.cta('r05'), 'confiable:');
update public.documents set raw_json = jsonb_build_object('tipo', 'factura', 'fecha', to_char(pg_temp.d(16), 'YYYY-MM-DD')) where id = pg_temp.id('r05d');
select pg_temp.es('R05b fecha = D+1 (día UTC, futuro en CR): no vale', pg_temp.cta('r05'), 'a_revisar:pago_sin_fecha_factura');
-- R05c · 00:10 CR del día D (todavía D−1 nada; en UTC es D 06:10): fecha D vale, D+1 no
select pg_temp.base('r05c', 1709);
update public.cash_movements set created_at = (pg_temp.d(17) + time '00:10') at time zone 'America/Costa_Rica' where id = pg_temp.id('r05cp');
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r05cp');
select pg_temp.doc('r05cd', 'r05cp', 'factura', to_char(pg_temp.d(17), 'YYYY-MM-DD'));
select pg_temp.es('R05c 00:10 CR, fecha mismo día: vale', pg_temp.cta('r05c'), 'confiable:');

-- R06 · la zona horaria de la SESIÓN no cambia nada
create temp table _r06 on commit drop as select pg_temp.foto_cuentas() as f;
set local timezone = 'Asia/Tokyo';
select pg_temp.ok('R06 sesión en otra zona: mismas cuentas', pg_temp.foto_cuentas() = (select f from _r06));
set local timezone = 'UTC';

-- R07 · raw_json raro: escalar, documentos no-array, array de escalares, nulo: nunca error y sin fecha
select pg_temp.base('r07', 1710);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r07p');
select pg_temp.docj('r07a', 'r07p', 'factura', '"texto suelto"'::jsonb);
select pg_temp.docj('r07b', 'r07p', 'factura', '{"documentos": [1, "x", null, [2]]}'::jsonb);
select pg_temp.docj('r07c', 'r07p', 'factura', '{"documentos": "no es lista", "fecha": 20261120}'::jsonb);
select pg_temp.docj('r07d', 'r07p', 'factura', null);
select pg_temp.es('R07 raw_json raro: sin error, sin fecha', pg_temp.cta('r07'), 'a_revisar:pago_sin_fecha_factura');

-- R08 · 29 de febrero de un año no bisiesto y 31 de abril: no son fechas, sin error
select pg_temp.base('r08', 1711);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r08p');
select pg_temp.doc('r08a', 'r08p', 'factura', '2026-02-29');
select pg_temp.doc('r08b', 'r08p', 'factura', '2026-04-31');
select pg_temp.es('R08 fechas imposibles: sin fecha', pg_temp.cta('r08'), 'a_revisar:pago_sin_fecha_factura');

-- R09 · el pago sin fecha está en el local B: la cuenta del local A del mismo proveedor no se entera (multi-local)
select pg_temp.base('r09', 1712);
select pg_temp.fe('r09ba', 17125, 1712, 'prueba-235b', pg_temp.tt(2), 3000);
select pg_temp.pago('r09bp', 'r09', 'prueba-235b', 3000, pg_temp.tt(3), foto => false);
select pg_temp.es('R09 A confiable, B al día con la duda', pg_temp.cta('r09') || ' ' || pg_temp.cta('r09', 'prueba-235b'), 'confiable: al_dia:pago_sin_fecha_factura');
select pg_temp.ok('R09 I-5 local a = sin filtro',
  not exists ((select * from public._cc_cuentas('prueba-235a')) except (select * from public._cc_cuentas(null) where location_id = 'prueba-235a')));

-- R10 · la duda no cambia cifras: proforma → factura con fecha en el mismo pago
select pg_temp.base('r10', 1713);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r10p');
select pg_temp.doc('r10d', 'r10p', 'proforma', to_char(pg_temp.d(17), 'YYYY-MM-DD'));
create temp table _r10 on commit drop as select pg_temp.num('r10') as n, pg_temp.cta('r10') as c;
update public.documents set tipo = 'factura', raw_json = raw_json || '{"tipo":"factura"}' where id = pg_temp.id('r10d');
select pg_temp.es('R10 con proforma: a revisar; con factura: confiable; cifras iguales',
  (select c from _r10) || ' ' || pg_temp.cta('r10') || ' ' || ((select n from _r10) = pg_temp.num('r10'))::text,
  'a_revisar:pago_sin_fecha_factura confiable: true');

-- R11 · tipo «tiquete» y «factura_compra» dan fecha; «comprobante_pago» y «otro» no
select pg_temp.base('r11', 1714);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r11p');
select pg_temp.doc('r11d', 'r11p', 'tiquete', to_char(pg_temp.d(17), 'YYYY-MM-DD'));
select pg_temp.es('R11 tiquete da fecha', pg_temp.cta('r11'), 'confiable:');
update public.documents set tipo = 'comprobante_pago', raw_json = '{"tipo":"comprobante_pago"}'::jsonb || jsonb_build_object('fecha', to_char(pg_temp.d(17), 'YYYY-MM-DD')) where id = pg_temp.id('r11d');
select pg_temp.es('R11 comprobante de pago no da fecha', pg_temp.cta('r11'), 'a_revisar:pago_sin_fecha_factura');

-- R12 · fecha con espacios alrededor: vale (btrim)
select pg_temp.base('r12', 1715);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r12p');
select pg_temp.doc('r12d', 'r12p', 'factura', '  ' || to_char(pg_temp.d(17), 'YYYY-MM-DD') || ' ');
select pg_temp.es('R12 fecha con espacios: vale', pg_temp.cta('r12'), 'confiable:');

-- R13 · año 0000 con forma ISO: una lectura mala no puede tumbar la cuenta de NADIE
select pg_temp.base('r13', 1716);
create temp table _r13 on commit drop as select pg_temp.foto_cuentas() as f;
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r13p');
select pg_temp.doc('r13d', 'r13p', 'factura', '0000-05-10');
create function pg_temp.r13() returns text language plpgsql as $$
begin return pg_temp.cta('r00'); exception when others then return 'ERR ' || sqlerrm; end $$;
select pg_temp.es('R13 año 0000 en UNA foto: la cuenta de otro proveedor se sigue leyendo', pg_temp.r13(), 'confiable:');
update public.documents set linked_movement_id = null where id = pg_temp.id('r13d');

-- ── ronda 5, propios ──
-- R14 · fecha que no existe (30 de febrero): sin fecha y sin error; R14b · texto basura en OTRA factura del mismo pago (que sí
-- tiene su factura con fecha válida): el pago queda sin fecha (TODAS las facturas tienen que tener fecha válida)
select pg_temp.base('r14', 1717);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r14p');
select pg_temp.doc('r14d', 'r14p', 'factura', '2026-02-30');
select pg_temp.es('R14 «2026-02-30»: sin fecha, sin error, cifras iguales', pg_temp.cta('r14') || ' ' || pg_temp.num('r14'), 'a_revisar:pago_sin_fecha_factura 0|1000|1000');
select pg_temp.base('r14b', 1718);
select pg_temp.doc('r14bd', 'r14bp', 'factura', 'fecha: el 3 de algún mes ##');
select pg_temp.es('R14b una factura con texto basura junto a otra con fecha: sin fecha', pg_temp.cta('r14b'), 'a_revisar:pago_sin_fecha_factura');
-- R15 · (mutación v03) el tipo está SOLO en la columna del documento; el JSON no trae «tipo»: da fecha
select pg_temp.base('r15', 1719);
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('r15p');
select pg_temp.docj('r15d', 'r15p', 'factura', jsonb_build_object('fecha', to_char(pg_temp.d(17), 'YYYY-MM-DD')));
select pg_temp.es('R15 tipo solo en la columna: da fecha', pg_temp.cta('r15'), 'confiable:');
-- R16 · (mutación v04) documento de tipo «factura» que adentro trae una PROFORMA vieja (anterior al corte): la proforma no cuenta
select pg_temp.base('r16', 1720);
select pg_temp.docj('r16d', 'r16p', 'factura', jsonb_build_object('documentos', jsonb_build_array(
  jsonb_build_object('tipo', 'proforma', 'fecha', to_char(pg_temp.d(25), 'YYYY-MM-DD')))));
select pg_temp.es('R16 proforma adentro de un documento «factura»: no cuenta', pg_temp.cta('r16') || ' ' || pg_temp.mov('r16p'), 'confiable: true|-|-');

-- ══════════════════════════════ Invariantes I-1 a I-6 (sobre todo lo cargado) ══════════════════════════════
-- universo de hechos de la ventana, armado aparte (no con la consulta de la migración)
create function pg_temp.universo() returns table (id uuid, monto numeric) language sql as $$
  select c.id, coalesce(c.total_comprobante, 0) from public.fe_comprobantes c
   where c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito')
     and coalesce(c.fecha_emision, c.recibido_en) >= public.fe_corte_historico()
  union all
  select m.id, m.amount_crc from public.cash_movements m
   where m.created_at >= public.fe_corte_historico()
     and (m.movement_type = 'egreso_mercaderia' or (m.movement_type = 'ingreso' and (m.supplier_id is not null or m.description ilike 'Devolución de proveedor%'))) $$;
create function pg_temp.inv() returns text language plpgsql as $$
declare r text := '';
begin
  -- I-1 partición: cada hecho una sola vez, dentro o fuera con motivo; Σ montos = Σ hechos; nada dentro sin cuenta
  if (select count(*) from public._cc_movimientos()) <> (select count(*) from pg_temp.universo())
     or exists (select 1 from public._cc_movimientos() m group by m.hecho_id having count(*) > 1)
     or exists (select 1 from pg_temp.universo() u where not exists (select 1 from public._cc_movimientos() m where m.hecho_id = u.id))
     or (select sum(m.monto_hecho) from public._cc_movimientos() m) is distinct from (select sum(u.monto) from pg_temp.universo() u)
     or exists (select 1 from public._cc_movimientos() m where m.dentro = (m.motivo is not null))
     or exists (select 1 from public._cc_movimientos() m where m.dentro and (m.supplier_id is null or m.location_id is null or m.moneda is null)) then
    r := r || 'I-1 ';
  end if;
  -- I-1 (cuentas): Σ por cuenta = Σ de sus hechos dentro
  if exists (select 1 from public._cc_cuentas(null) c
              where c.debe <> coalesce((select sum(m.monto) from public._cc_movimientos() m where m.dentro and m.lado = 'debe'
                                          and m.supplier_id = c.supplier_id and m.location_id = c.location_id and m.moneda = c.moneda), 0)
                 or c.pagado <> coalesce((select sum(m.monto) from public._cc_movimientos() m where m.dentro and m.clase = 'pago'
                                          and m.supplier_id = c.supplier_id and m.location_id = c.location_id and m.moneda = c.moneda), 0)) then
    r := r || 'I-1c ';
  end if;
  -- I-3 firme ≤ NC firmes y ≤ neto; confiable ⇒ exceso ≤ U y sin dudas
  if exists (select 1 from public._cc_cuentas(null) c
              where c.firme > c.nc_firme or c.firme > c.neto or c.exceso <> c.pagado - c.debe
                 or (c.estado = 'confiable' and (c.exceso > case when c.moneda = 'CRC' then 500 else 1 end or cardinality(c.dudas) > 0))) then
    r := r || 'I-3 ';
  end if;
  -- I-4 sin NC firme no hay confiable
  if exists (select 1 from public._cc_cuentas(null) c where c.estado = 'confiable' and (c.nc_firme <= 0 or c.n_nc_firme = 0)) then
    r := r || 'I-4 ';
  end if;
  -- I-5 la cuenta de un local = la misma sin filtro
  if exists (select l.id from public.locations l where l.id like 'prueba-235%'
              and exists ((select * from public._cc_cuentas(l.id)) except (select * from public._cc_cuentas(null) c where c.location_id = l.id)
                          union all
                          (select * from public._cc_cuentas(null) c where c.location_id = l.id) except (select * from public._cc_cuentas(l.id)))) then
    r := r || 'I-5 ';
  end if;
  return r;
end $$;
select pg_temp.es('I-1..I-5 sobre todos los casos', pg_temp.inv(), '');
select pg_temp.ok('I-4 hay confiables en la batería (el control no es vacío)', (select count(*) from public._cc_cuentas(null) where estado = 'confiable') >= 5);

-- ══════════════════════════════ Permisos, forma y solo lectura (I-6) ══════════════════════════════
select pg_temp.ok('I-6 owner y contador leen lo mismo (lista)',
  pg_temp.ver((select owner_id from _c235), 'select public.cc_proveedores_saldos(null)::text')
  = pg_temp.ver((select cont from _c235), 'select public.cc_proveedores_saldos(null)::text')
  and pg_temp.ver((select owner_id from _c235), 'select public.cc_proveedores_saldos(null)::text') like '{%');
select pg_temp.ok('I-6 owner y contador leen lo mismo (estado de cuenta)',
  pg_temp.ver((select owner_id from _c235), format('select public.cc_proveedor_cuenta(%L, %L)::text', pg_temp.id('w07'), 'prueba-235a'))
  = pg_temp.ver((select cont from _c235), format('select public.cc_proveedor_cuenta(%L, %L)::text', pg_temp.id('w07'), 'prueba-235a'))
  and pg_temp.ver((select cont from _c235), format('select public.cc_proveedor_cuenta(%L, %L)::text', pg_temp.id('w07'), 'prueba-235a')) like '{%');
select pg_temp.ok('I-6 manager 42501 (lista y estado de cuenta)',
  pg_temp.ver((select mgr from _c235), 'select public.cc_proveedores_saldos(null)::text') like 'ERR 42501%'
  and pg_temp.ver((select mgr from _c235), 'select public.cc_proveedores_saldos(''prueba-235a'')::text') like 'ERR 42501%'
  and pg_temp.ver((select mgr from _c235), format('select public.cc_proveedor_cuenta(%L, %L)::text', pg_temp.id('w07'), 'prueba-235a')) like 'ERR 42501%');
select pg_temp.ok('I-6 cajero 42501', pg_temp.ver((select caj from _c235), 'select public.cc_proveedores_saldos(null)::text') like 'ERR 42501%'
  and pg_temp.ver((select caj from _c235), format('select public.cc_proveedor_cuenta(%L, %L)::text', pg_temp.id('w07'), 'prueba-235a')) like 'ERR 42501%');
select pg_temp.ok('I-6 anon 42501', pg_temp.anon('select public.cc_proveedores_saldos(null)::text') = 'ERR 42501'
  and pg_temp.anon(format('select public.cc_proveedor_cuenta(%L, %L)::text', pg_temp.id('w07'), 'prueba-235a')) = 'ERR 42501');
select pg_temp.ok('I-6 internas cerradas (owner autenticado no las llama)',
  pg_temp.ver((select owner_id from _c235), 'select count(*)::text from public._cc_movimientos()') like 'ERR 42501%'
  and pg_temp.ver((select owner_id from _c235), 'select count(*)::text from public._cc_cuentas(null)') like 'ERR 42501%');
select pg_temp.ok('I-6 forma: STABLE, SECURITY DEFINER, search_path fijo (las 4)',
  (select count(*) from pg_proc p where p.oid in ('public._cc_movimientos()'::regprocedure, 'public._cc_cuentas(text,jsonb)'::regprocedure,
                                                  'public.cc_proveedores_saldos(text)'::regprocedure, 'public.cc_proveedor_cuenta(uuid,text,text)'::regprocedure)
     and p.provolatile = 's' and p.prosecdef and p.proconfig = array['search_path=public, pg_temp']) = 4);
select pg_temp.ok('I-6 / I5 nada escribe ni lee el cruce: sin insert/update/delete y sin fe_conciliacion, fe_cruces ni fe_pago_grupos',
  not exists (select 1 from pg_proc p where p.proname in ('_cc_movimientos', '_cc_cuentas', 'cc_proveedores_saldos', 'cc_proveedor_cuenta')
               and (p.prosrc ~* '\m(insert|update|delete|truncate|merge)\M' or p.prosrc ~ '(fe_conciliacion|fe_cruces|fe_pago_grupos|fe_saldos_a_favor)')));

-- @@oraculo@@

-- ══════════════════════════════ Guardas y vuelta atrás (al final: cambian el catálogo dentro de bloques que se deshacen) ══
-- G1 · correr dos veces se para
do $c90$
begin
  begin
    execute @@235_texto@@;
    perform pg_temp.ok('G1 la 235 dos veces se para', false, 'no se paró');
  exception when others then
    perform pg_temp.ok('G1 la 235 dos veces se para', sqlerrm like '235: algo de la 235 ya existe%', sqlerrm);
  end;
end $c90$;
-- G2 · si una función que llama no es la de prod (md5), se para (sin la 235 aplicada: se saca dentro del bloque). El
-- resultado se guarda en una variable: el «deshacer» descarta todo lo de adentro (también un insert en _r235)
do $c91$
declare r text;
begin
  begin
    execute @@235_rollback_texto@@;
    execute 'create or replace function public._cedula_norm(p text) returns text language sql immutable set search_path = pg_catalog, pg_temp as $f$ select upper(p) $f$';
    execute @@235_texto@@;
    r := 'no se paró';
    raise exception 'deshacer';
  exception when others then
    if sqlerrm <> 'deshacer' then r := sqlerrm; end if;
  end;
  perform pg_temp.ok('G2 guarda md5 (_cedula_norm distinta) se para', r like '235: public._cedula_norm(text) no es la de prod%', r);
end $c91$;
-- G3 · vuelta atrás exacta: después del rollback el catálogo de public es el de antes; y se puede volver a aplicar
do $c92$
declare a boolean; b boolean; r text;
begin
  begin
    execute @@235_rollback_texto@@;
    a := not exists ((select f, m, acl from _cat235) except (select p.oid::regprocedure::text, md5(regexp_replace(p.prosrc, '\s', '', 'g')), p.proacl::text
                                                               from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public'))
         and not exists ((select p.oid::regprocedure::text, md5(regexp_replace(p.prosrc, '\s', '', 'g')), p.proacl::text
                            from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public') except (select f, m, acl from _cat235));
    execute @@235_texto@@;
    b := to_regprocedure('public._cc_cuentas(text,jsonb)') is not null;
    raise exception 'deshacer';
  exception when others then
    if sqlerrm <> 'deshacer' then r := sqlerrm; end if;
  end;
  perform pg_temp.ok('G3 vuelta atrás exacta (catálogo de public = antes de la 235)', r is null and a, r);
  perform pg_temp.ok('G3 reaplicar después de la vuelta atrás', r is null and b, r);
end $c92$;

select n, case when ok then 'ok' else 'FALLA' end as r, caso, case when not ok then detalle end as detalle from _r235 order by n;
select count(*) filter (where ok) || '/' || count(*) || ' ok' as total from _r235;
rollback;
