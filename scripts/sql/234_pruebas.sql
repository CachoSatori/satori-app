-- 234_pruebas · saldos a favor v2, PR 1: la base se deriva de los hechos (mig 234, solo lectura).
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS 'prueba-234a' / 'prueba-234b', cédulas con patrón
-- obvio (3101000234NN), «Proveedor de prueba 234-N», usuarios, sha y montos inventados. Necesita una base CON la 212, la 216
-- y la 230, y SIN la 234: staging o un Postgres 16 local (`local_armar_base.sh` + preludios con --local: R38). Se arma y se
-- corre con scripts/sql/234_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · la migración (rota a propósito con --mutar) · la migración y la vuelta atrás
-- como texto (casos 90–93) · las secuencias del oráculo (casos O*).
-- Corte RELATIVO a hoy (T = hace 20 días, 00:00 CR), moviendo fe_ajustes (como la 212, la 216 y la 225).
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema234$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null or not exists (select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'fe_ajustes' and column_name = 'cruce_exacta_auto') then
    raise exception '234_pruebas: falta la 212 o la 216';
  end if;
  if to_regprocedure('public._fe_saldo_base(text)') is not null then
    raise exception '234_pruebas: la 234 ya está aplicada en esta base';
  end if;
end
$esquema234$;
create temp table _r234 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r234 to public;
grant usage on sequence _r234_n_seq to public;
create temp table _id234 (k text primary key, id uuid) on commit drop;
grant all on _id234 to public;
create temp table _j234 (k text primary key, v text) on commit drop;
grant all on _j234 to public;
create temp table _o234 (paso integer, evento text, fact text, esperado text, real text) on commit drop;
grant all on _o234 to public;
create temp table _c234 on commit drop as
select '00000000-0000-4000-8234-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8234-0000000000c1'::uuid as cont,
       '00000000-0000-4000-8234-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8234-0000000000d1'::uuid as caj;
grant select on _c234 to public;
insert into public.locations (id, name, is_active) values ('prueba-234a', 'Local de prueba 234a', false),
  ('prueba-234b', 'Local de prueba 234b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 234"}'::jsonb from _c234 c, unnest(array[c.owner_id, c.cont, c.mgr, c.caj]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c234 c where p.id = c.owner_id;
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c234 c where p.id = c.cont;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c234 c where p.id = c.mgr;
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c234 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-234a' from _c234 union all select caj, 'prueba-234a' from _c234;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id234 where _id234.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '051226' || '310100023400' || lpad(n::text, 20, '0') || '1' || '00000234' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000234' || lpad(n::text, 2, '0') $$;
-- proveedor con su cédula vinculada (sin vínculo: «sin proveedor»)
create function pg_temp.sup(k text, n integer, vincular boolean default true) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.suppliers (name) values ('Proveedor de prueba 234-' || n) returning id into i;
  if vincular then
    insert into public.fe_emisor_proveedor (cedula, supplier_id) values (pg_temp.ced(n), i);
  end if;
  insert into _id234 values (k, i);
  return i;
end $$;
-- comprobante leído «ok»; ref: clave de la factura a la que apunta (va a fe_referencias, como fe_ingestar)
create function pg_temp.fe(k text, n integer, emisor integer, loc text, emision timestamptz, total numeric,
                           tipo text default 'factura', ref text default null, codigo text default null, moneda text default 'CRC')
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, ref_clave, ref_codigo,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 234-' || emisor, moneda, case when moneda = 'CRC' then 1 else 500 end, total, 0, total, ref, codigo,
          'prueba-234/' || n || '.xml', md5('234-' || n) || md5('234b-' || n), 'ok', 'prueba-234', emision)
  returning id into i;
  if ref is not null then
    insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (i, 1, '01', codigo, ref);
  end if;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', 'CAJA', 'Renglón de prueba 234', 1, 'Unid', null, total, total, total, 0, total);
  insert into _id234 values (k, i) on conflict on constraint _id234_pkey do update set id = excluded.id;
  return i;
end $$;
-- pago de Caja (approved_at vacío, como en prod)
create function pg_temp.pago(k text, sup text, loc text, monto numeric, creado timestamptz, estado text default 'aprobado')
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
  select c.owner_id, 'egreso_mercaderia', monto, 'Prueba 234 ' || k, estado, loc, pg_temp.id(sup), creado from _c234 c
  returning id into i;
  insert into _id234 values (k, i) on conflict on constraint _id234_pkey do update set id = excluded.id;
  return i;
end $$;
-- la foto de la Bandeja con la clave de la factura, unida al pago (extra: otra factura más en la misma foto)
create function pg_temp.foto(k text, mov text, n integer, emisor integer, total numeric, extra integer default null)
returns void language plpgsql as $$
declare i uuid;
begin
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-234/' || k || '.jpg', md5('foto-234-' || k), pg_temp.clave(n), 'factura',
          case when extra is null then
            jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(emisor), 'clave_fe', pg_temp.clave(n), 'moneda', 'CRC', 'total', total)
          else jsonb_build_object('documentos', jsonb_build_array(
            jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(emisor), 'clave_fe', pg_temp.clave(n), 'moneda', 'CRC', 'total', total),
            jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(emisor), 'clave_fe', pg_temp.clave(extra), 'moneda', 'CRC', 'total', 1)))
          end,
          'procesado', pg_temp.id(mov), now())
  returning id into i;
  insert into _id234 values (k, i) on conflict on constraint _id234_pkey do update set id = excluded.id;
end $$;
-- decisión de nota (unir a otra factura / ya descontada); deshacer = reemplazada
create function pg_temp.nota_dec(nota text, decision text, fact text default null, descontado boolean default false,
                                 efecto text default null) returns void language sql as $$
  insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, descontado, nota, por, rol)
  select pg_temp.id($1), f.location_id, $2, pg_temp.id($3), case when $2 = 'unir' then 'ajuste_precio' else $5 end, $4,
         'decisión de prueba 234', c.owner_id, 'owner'
    from _c234 c, public.fe_comprobantes f where f.id = pg_temp.id($1) $$;
create function pg_temp.nota_dec_deshacer(nota text) returns void language sql as $$
  -- $1 y no «nota»: fe_nota_decisiones tiene una columna «nota» que le ganaría al parámetro
  update public.fe_nota_decisiones set vigente = false, reemplazada_en = now() where comprobante_id = pg_temp.id($1) and vigente $$;
create function pg_temp.clasif(comp text, clase text, destino text default null) returns void language sql as $$
  update public.fe_clasificaciones set vigente = false, reemplazada_en = now() where comprobante_id = pg_temp.id(comp) and vigente;
  insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, location_destino, nota, por, rol)
  select pg_temp.id(comp), clase, f.location_id, destino, 'clasificación de prueba 234', c.owner_id, 'owner'
    from _c234 c, public.fe_comprobantes f where f.id = pg_temp.id(comp) $$;
create function pg_temp.clasif_deshacer(comp text) returns void language sql as $$
  update public.fe_clasificaciones set vigente = false, reemplazada_en = now() where comprobante_id = pg_temp.id(comp) and vigente $$;
create function pg_temp.descartar(fact text) returns void language sql as $$
  insert into public.fe_cruces (comprobante_id, location_id, decision, estado, nota, resuelto_por, resuelto_rol)
  select pg_temp.id(fact), f.location_id, 'descartar', 'descartada', 'descarte de prueba 234', c.owner_id, 'owner'
    from _c234 c, public.fe_comprobantes f where f.id = pg_temp.id(fact) $$;
create function pg_temp.descartar_deshacer(fact text) returns void language sql as $$
  update public.fe_cruces set vigente = false, reemplazado_en = now() where comprobante_id = pg_temp.id(fact) and vigente $$;
create function pg_temp.agrupar(fact text, mov text) returns void language sql as $$
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota)
  select pg_temp.id(mov), pg_temp.id(fact), f.location_id, c.owner_id, 'owner', 'grupo de prueba 234'
    from _c234 c, public.fe_comprobantes f where f.id = pg_temp.id(fact) $$;
create function pg_temp.desagrupar(fact text) returns void language sql as $$
  update public.fe_pago_grupos set vigente = false, deshecho_en = now(), deshecho_por = (select owner_id from _c234)
   where comprobante_id = pg_temp.id(fact) and vigente $$;
-- un crédito de Caja (de antes, sin factura) aplicado al pago
create function pg_temp.credito(k text, sup text, mov text, monto numeric) returns void language plpgsql as $$
declare i uuid;
begin
  insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, created_by)
  select pg_temp.id(sup), 'nota_credito', monto, 0, 'CRC', current_date, 'crédito de prueba 234', owner_id from _c234 returning id into i;
  insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by)
  select i, pg_temp.id(mov), monto, owner_id from _c234 returning id into i;
  insert into _id234 values (k, i) on conflict on constraint _id234_pkey do update set id = excluded.id;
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
create function pg_temp.anon(q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  return r;
end $$;
create function pg_temp.quien(q text) returns uuid language sql as $$
  select case q when 'owner' then owner_id when 'contador' then cont when 'manager' then mgr else caj end from _c234 $$;
-- foto de la base de TODAS las facturas (como owner): factura → «base|motivo»
create function pg_temp.bases() returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c234), 'role', 'authenticated')::text, true);
  select coalesce(jsonb_object_agg(b.factura_id::text, trim(to_char(b.base, 'FM99999990.##')) || '|' || coalesce(b.motivo, '-')), '{}')
    into r from public._fe_saldo_base(null) b;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function pg_temp.b(f text) returns text language sql as $$ select coalesce(pg_temp.bases() ->> pg_temp.id(f)::text, 'AUSENTE') $$;
create function pg_temp.base(f text) returns numeric language sql as $$ select split_part(pg_temp.b(f), '|', 1)::numeric $$;
create function pg_temp.reg(k text, quien text default 'owner', loc text default null) returns text language plpgsql as $$
declare t text := pg_temp.ver(pg_temp.quien(quien), format('select public.fe_saldos(%L)::text', loc));
begin
  insert into _j234 values (k, t) on conflict on constraint _j234_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select case when v like '{%' then v::jsonb end from _j234 where _j234.k = $1 $$;
-- la factura en la lectura k de fe_saldos: «base|a_mano» o AUSENTE
create function pg_temp.lista(k text, fact text) returns text language sql as $$
  select coalesce(string_agg(trim(to_char((x ->> 'base')::numeric, 'FM99999990.##')) || '|' || (x ->> 'a_mano'), ','), 'AUSENTE')
    from jsonb_array_elements(coalesce(pg_temp.j(k) -> 'facturas', '[]')) x where x ->> 'factura_id' = pg_temp.id(fact)::text $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r234 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (ANTES de la 234) ───────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t();
select pg_temp.sup('s1', 1); select pg_temp.sup('s2', 2); select pg_temp.sup('s9', 9, false);
-- catálogo de public antes de la 234 (vuelta atrás exacta, caso 92)
create temp table _cat234 on commit drop as
select p.oid::regprocedure::text as f, md5(regexp_replace(p.prosrc, '\s', '', 'g')) as m, p.proacl::text as acl
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public';

-- @@234@@

-- ══════════════════════════════ CASOS FIJOS (tabla §6 del diseño, una fila cada uno) ══════════════════════════════
-- 01 · NC ₡3000 + ND ₡3000, pagada ₡10 000 → base 0, medible (V01)
select pg_temp.fe('f01', 1, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m01', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d01', 'm01', 1, 1, 10000);
select pg_temp.fe('n01', 101, 1, 'prueba-234a', pg_temp.tt(8), 3000, 'nota_credito', pg_temp.clave(1), '02');
select pg_temp.fe('x01', 201, 1, 'prueba-234a', pg_temp.tt(9), 3000, 'nota_debito', pg_temp.clave(1), '10');
select pg_temp.ok('01 NC 3000 + ND 3000, pagada 10000: base 0 (medible)', pg_temp.b('f01') = '0|-', pg_temp.b('f01'));
-- 02 · NC ₡3000 y el pago baja a ₡7000 → 3000 y después 0 (V02)
select pg_temp.fe('f02', 2, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m02', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d02', 'm02', 2, 1, 10000);
select pg_temp.fe('n02', 102, 1, 'prueba-234a', pg_temp.tt(8), 3000, 'nota_credito', pg_temp.clave(2), '02');
insert into _j234 select '02a', pg_temp.b('f02');
update public.cash_movements set amount_crc = 7000 where id = pg_temp.id('m02');
select pg_temp.ok('02 NC 3000 y el pago baja de 10000 a 7000: 3000 → 0 en la cuenta siguiente',
  (select v from _j234 where k = '02a') = '3000|-' and pg_temp.b('f02') = '0|-', (select v from _j234 where k = '02a') || ' → ' || pg_temp.b('f02'));
-- 03 · se pagó el neto (₡7000) ANTES de la NC ₡3000 → 0 y no aparece en la lista (V03)
select pg_temp.fe('f03', 3, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.fe('n03', 103, 1, 'prueba-234a', pg_temp.tt(4), 3000, 'nota_credito', pg_temp.clave(3), '02');
select pg_temp.pago('m03', 's1', 'prueba-234a', 7000, pg_temp.tt(2)); select pg_temp.foto('d03', 'm03', 3, 1, 7000);
-- y una factura pagada de MENOS (pago 6000 de 10000): base 0, nunca negativa
select pg_temp.fe('f03b', 33, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m03b', 's1', 'prueba-234a', 6000, pg_temp.tt(4)); select pg_temp.foto('d03b', 'm03b', 33, 1, 6000);
select pg_temp.reg('L03');
select pg_temp.ok('03 neto pagado antes de la NC: base 0, no se lista; pagada de menos: 0 (no negativa), no se lista',
  pg_temp.b('f03') = '0|-' and pg_temp.lista('L03', 'f03') = 'AUSENTE' and pg_temp.b('f03b') = '0|-' and pg_temp.lista('L03', 'f03b') = 'AUSENTE',
  pg_temp.b('f03') || ' / lista ' || pg_temp.lista('L03', 'f03') || ' / ' || pg_temp.b('f03b'));
-- 04 · diferencia ₡2000 + NC ₡1000 + ND ₡2500 → 500 (V04): NC antes del pago 2000, NC después 1000, ND 2500
select pg_temp.fe('f04', 4, 1, 'prueba-234a', pg_temp.tt(2), 10000);
select pg_temp.fe('n04a', 104, 1, 'prueba-234a', pg_temp.tt(3), 2000, 'nota_credito', pg_temp.clave(4), '02');
select pg_temp.pago('m04', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d04', 'm04', 4, 1, 10000);
select pg_temp.fe('n04b', 114, 1, 'prueba-234a', pg_temp.tt(8), 1000, 'nota_credito', pg_temp.clave(4), '06');
select pg_temp.fe('x04', 204, 1, 'prueba-234a', pg_temp.tt(9), 2500, 'nota_debito', pg_temp.clave(4), '10');
select pg_temp.reg('L04');
select pg_temp.ok('04 dif 2000 + NC 1000 + ND 2500: una sola cuenta por factura = 500, en la lista',
  pg_temp.b('f04') = '500|-' and pg_temp.lista('L04', 'f04') = '500|false', pg_temp.b('f04') || ' / lista ' || pg_temp.lista('L04', 'f04'));
-- 05 · moneda: (a) factura en dólares pagada; (b) el pago pasa a dólares (V07)
select pg_temp.fe('f05a', 5, 1, 'prueba-234a', pg_temp.tt(3), 20, moneda => 'USD');
select pg_temp.pago('m05a', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d05a', 'm05a', 5, 1, 20);
update public.cash_movements set currency = 'USD' where id = pg_temp.id('m05a');
select pg_temp.fe('n05a', 105, 1, 'prueba-234a', pg_temp.tt(8), 5, 'nota_credito', pg_temp.clave(5), '02', 'USD');
select pg_temp.fe('f05b', 15, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m05b', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d05b', 'm05b', 15, 1, 10000);
select pg_temp.fe('n05b', 115, 1, 'prueba-234a', pg_temp.tt(8), 2000, 'nota_credito', pg_temp.clave(15), '02');
insert into _j234 select '05b', pg_temp.b('f05b');
update public.cash_movements set currency = 'USD' where id = pg_temp.id('m05b');
select pg_temp.ok('05 factura en USD → 0 (moneda); pago CRC→USD: 2000 → 0 (moneda), sin «sigue valiendo»',
  pg_temp.b('f05a') = '0|moneda' and (select v from _j234 where k = '05b') = '2000|-' and pg_temp.b('f05b') = '0|moneda',
  pg_temp.b('f05a') || ' / ' || (select v from _j234 where k = '05b') || ' → ' || pg_temp.b('f05b'));
-- 07 · la misma NC no cuenta en dos facturas: se une a mano a otra factura → la primera queda en 0, la segunda la cuenta
select pg_temp.fe('f07a', 7, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m07a', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d07a', 'm07a', 7, 1, 10000);
select pg_temp.fe('f07b', 17, 1, 'prueba-234a', pg_temp.tt(3), 8000);
select pg_temp.pago('m07b', 's1', 'prueba-234a', 8000, pg_temp.tt(4)); select pg_temp.foto('d07b', 'm07b', 17, 1, 8000);
select pg_temp.fe('n07', 107, 1, 'prueba-234a', pg_temp.tt(8), 1500, 'nota_credito', pg_temp.clave(7), '02');
insert into _j234 select '07a', pg_temp.b('f07a') || ' ' || pg_temp.b('f07b');
select pg_temp.nota_dec('n07', 'unir', 'f07b');
insert into _j234 select '07b', pg_temp.b('f07a') || ' ' || pg_temp.b('f07b');
select pg_temp.ok('07 NC movida a otra factura: cuenta en una sola (1500 en la primera → 0 nota_sin_unir; la segunda 1500)',
  (select v from _j234 where k = '07a') = '1500|- 0|-' and (select v from _j234 where k = '07b') = '0|nota_sin_unir 1500|-',
  (select v from _j234 where k = '07a') || ' → ' || (select v from _j234 where k = '07b'));
-- 08 · pago borrado o cambiado: monto, estado, proveedor; borrado (la foto queda sin pago, FK set null)
select pg_temp.fe('f08', 8, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m08', 's1', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('d08', 'm08', 8, 1, 12000);
insert into _j234 select '08a', pg_temp.b('f08');
update public.cash_movements set status = 'pendiente' where id = pg_temp.id('m08');
insert into _j234 select '08b', pg_temp.b('f08');
update public.cash_movements set status = 'rechazado' where id = pg_temp.id('m08');
insert into _j234 select '08c', pg_temp.b('f08');
update public.cash_movements set status = 'aprobado', supplier_id = pg_temp.id('s2') where id = pg_temp.id('m08');
insert into _j234 select '08d', pg_temp.b('f08');
update public.cash_movements set supplier_id = pg_temp.id('s1') where id = pg_temp.id('m08');
insert into _j234 select '08e', pg_temp.b('f08');
delete from public.cash_movements where id = pg_temp.id('m08');
insert into _j234 select '08f', pg_temp.b('f08');
select pg_temp.ok('08 pago: 2000 · pendiente 0 · rechazado 0 · otro proveedor 0 · vuelve 2000 · borrado 0',
  (select string_agg(v, ' ' order by k) from _j234 where k like '08_')
    = '2000|- 0|pago_no_aprobado 0|sin_pago 0|otro_proveedor 2000|- 0|sin_pago',
  (select string_agg(v, ' ' order by k) from _j234 where k like '08_'));
-- 09 · reclasificar: la factura (personal / otro local) y una ND excluida (la base subiría: no medible)
select pg_temp.fe('f09', 9, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m09', 's1', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('d09', 'm09', 9, 1, 11000);
select pg_temp.fe('x09', 209, 1, 'prueba-234a', pg_temp.tt(8), 400, 'nota_debito', pg_temp.clave(9), '10');
insert into _j234 select '09a', pg_temp.b('f09');
select pg_temp.clasif('f09', 'personal');
insert into _j234 select '09b', pg_temp.b('f09');
select pg_temp.clasif('f09', 'otro_local', 'prueba-234b');
insert into _j234 select '09c', pg_temp.b('f09');
select pg_temp.clasif_deshacer('f09');
select pg_temp.clasif('x09', 'personal');
insert into _j234 select '09d', pg_temp.b('f09');
select pg_temp.clasif_deshacer('x09');
insert into _j234 select '09e', pg_temp.b('f09');
select pg_temp.ok('09 reclasificar: 600 · personal 0 · otro local 0 · ND excluida 0 (no 1000) · deshecho 600',
  (select string_agg(v, ' ' order by k) from _j234 where k like '09_') = '600|- 0|excluida 0|reclasificada 0|nota_sin_unir 600|-',
  (select string_agg(v, ' ' order by k) from _j234 where k like '09_'));
-- 10 · otro local: el pago es del local b, la factura del a → 0 y se lista «a mano»; y el local de la lectura
select pg_temp.fe('f10', 10, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m10', 's1', 'prueba-234b', 11000, pg_temp.tt(4)); select pg_temp.foto('d10', 'm10', 10, 1, 11000);
select pg_temp.fe('f10b', 110, 1, 'prueba-234b', pg_temp.tt(3), 5000);
select pg_temp.pago('m10b', 's1', 'prueba-234b', 5500, pg_temp.tt(4)); select pg_temp.foto('d10b', 'm10b', 110, 1, 5500);
select pg_temp.reg('L10'); select pg_temp.reg('L10a', 'owner', 'prueba-234a'); select pg_temp.reg('L10b', 'owner', 'prueba-234b');
select pg_temp.ok('10 pago de otro local: 0 «a mano» (1000); fe_saldos(local) solo trae su local',
  pg_temp.b('f10') = '0|otro_local' and pg_temp.lista('L10', 'f10') = '0|true' and pg_temp.lista('L10', 'f10b') = '500|false'
  and pg_temp.lista('L10a', 'f10b') = 'AUSENTE' and pg_temp.lista('L10b', 'f10b') = '500|false' and pg_temp.lista('L10b', 'f04') = 'AUSENTE'
  and pg_temp.lista('L10a', 'f04') = '500|false',
  pg_temp.b('f10') || ' / ' || pg_temp.lista('L10', 'f10') || ' / a:' || pg_temp.lista('L10a', 'f10b') || ' b:' || pg_temp.lista('L10b', 'f10b'));
-- 11 · foto desvinculada y deshacer el cruce (descartar a mano) → 0; vuelta → base
select pg_temp.fe('f11', 11, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m11', 's1', 'prueba-234a', 10800, pg_temp.tt(4)); select pg_temp.foto('d11', 'm11', 11, 1, 10800);
insert into _j234 select '11a', pg_temp.b('f11');
update public.documents set linked_movement_id = null where id = pg_temp.id('d11');
insert into _j234 select '11b', pg_temp.b('f11');
update public.documents set linked_movement_id = pg_temp.id('m11') where id = pg_temp.id('d11');
select pg_temp.descartar('f11');
insert into _j234 select '11c', pg_temp.b('f11');
select pg_temp.descartar_deshacer('f11');
insert into _j234 select '11d', pg_temp.b('f11');
-- la FE queda «a revisar» por la lectura (el cruce le sigue dando el pago por la clave, pero no está confirmado)
update public.fe_comprobantes set estado_parseo = 'revisar', motivo = 'lectura de prueba 234' where id = pg_temp.id('f11');
insert into _j234 select '11e', pg_temp.b('f11');
select pg_temp.ok('11 foto desvinculada 0 · cruce descartado 0 · vuelve 800 · FE a revisar (con pago) 0',
  (select string_agg(v, ' ' order by k) from _j234 where k like '11_') = '800|- 0|sin_pago 0|sin_pago 800|- 0|cruce_sin_confirmar',
  (select string_agg(v, ' ' order by k) from _j234 where k like '11_'));
-- 12 · agrupar: otra factura se agrupa al mismo pago → las dos 0; foto con dos facturas → 0
select pg_temp.fe('f12', 12, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m12', 's2', 'prueba-234a', 10900, pg_temp.tt(4)); select pg_temp.foto('d12', 'm12', 12, 2, 10900);
select pg_temp.fe('f12g', 112, 2, 'prueba-234a', pg_temp.tt(3), 900);
insert into _j234 select '12a', pg_temp.b('f12');
select pg_temp.agrupar('f12g', 'm12');
insert into _j234 select '12b', pg_temp.b('f12') || ' ' || pg_temp.b('f12g');
select pg_temp.desagrupar('f12g');
insert into _j234 select '12c', pg_temp.b('f12');
select pg_temp.fe('f12d', 122, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m12d', 's2', 'prueba-234a', 10900, pg_temp.tt(4)); select pg_temp.foto('d12d', 'm12d', 122, 2, 10900, 999);
select pg_temp.ok('12 agrupar: 900 → 0 y 0 (pago_compartido) → 900; foto con dos facturas → 0',
  (select v from _j234 where k = '12a') = '900|-' and (select v from _j234 where k = '12b') like '0|pago_compartido 0|%'
  and (select v from _j234 where k = '12c') = '900|-' and pg_temp.b('f12d') = '0|pago_compartido',
  (select string_agg(v, ' ' order by k) from _j234 where k like '12_') || ' / ' || pg_temp.b('f12d'));
-- 13 · carrera de notas (la parte de la cuenta): una nota que llega o cambia entra en la cuenta siguiente
select pg_temp.fe('f13', 13, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m13', 's2', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d13', 'm13', 13, 2, 10000);
select pg_temp.fe('n13a', 113, 2, 'prueba-234a', pg_temp.tt(8), 1200, 'nota_credito', pg_temp.clave(13), '02');
insert into _j234 select '13a', pg_temp.b('f13');
select pg_temp.fe('n13b', 123, 2, 'prueba-234a', pg_temp.tt(9), 300, 'nota_credito', pg_temp.clave(13), '04');
insert into _j234 select '13b', pg_temp.b('f13');
select pg_temp.nota_dec('n13b', 'efecto', null, true);   -- «ya lo descontaron» (sin efecto manual: sigue por decidir)
insert into _j234 select '13c', pg_temp.b('f13');
select pg_temp.nota_dec_deshacer('n13b'); select pg_temp.clasif('n13b', 'personal');
insert into _j234 select '13d', pg_temp.b('f13');
select pg_temp.nota_dec('n13a', 'efecto', null, true);
insert into _j234 select '13e', pg_temp.b('f13');
select pg_temp.ok('13 notas que cambian: 1200 · llega una por decidir 0 · sigue 0 · se excluye (apunta y no está unida) 0 · NC descontada 0',
  (select string_agg(v, ' ' order by k) from _j234 where k like '13_')
    = '1200|- 0|nota_por_decidir 0|nota_por_decidir 0|nota_sin_unir 0|nota_sin_unir',
  (select string_agg(v, ' ' order by k) from _j234 where k like '13_'));
-- 14 · NC descontada y NC «sin efecto» (08) no cuentan; NC recibida antes del corte no cuenta
select pg_temp.fe('f14', 14, 2, 'prueba-234a', pg_temp.tt(1), 10000);
select pg_temp.pago('m14', 's2', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d14', 'm14', 14, 2, 10000);
select pg_temp.fe('n14a', 124, 2, 'prueba-234a', pg_temp.tt(8), 700, 'nota_credito', pg_temp.clave(14), '02');
select pg_temp.fe('n14b', 134, 2, 'prueba-234a', pg_temp.tt(8), 500, 'nota_credito', pg_temp.clave(14), '08');
select pg_temp.fe('n14c', 144, 2, 'prueba-234a', pg_temp.tt(-1), 900, 'nota_credito', pg_temp.clave(14), '02');
insert into _j234 select '14a', pg_temp.b('f14');
select pg_temp.nota_dec('n14a', 'efecto', null, true);
insert into _j234 select '14b', pg_temp.b('f14');
select pg_temp.ok('14 cuentan solo las NC vivas desde el corte: 700 (no 2100 ni 1600) → descontada 0',
  (select string_agg(v, ' ' order by k) from _j234 where k like '14_') = '700|- 0|-',
  (select string_agg(v, ' ' order by k) from _j234 where k like '14_'));
-- 15 · factura anterior al corte (D-40-1): no aparece (vale 0)
select pg_temp.fe('f15', 16, 2, 'prueba-234a', pg_temp.tt(-3), 6000);
select pg_temp.pago('m15', 's2', 'prueba-234a', 6000, pg_temp.tt(-2)); select pg_temp.foto('d15', 'm15', 16, 2, 6000);
select pg_temp.fe('n15', 126, 2, 'prueba-234a', pg_temp.tt(6), 600, 'nota_credito', pg_temp.clave(16), '02');
select pg_temp.ok('15 factura anterior al corte: AUSENTE', pg_temp.b('f15') = 'AUSENTE', pg_temp.b('f15'));
-- 16 · D-4: pago hecho en parte con un crédito de Caja → 0 «a mano»; revertido → vuelve
select pg_temp.fe('f16', 18, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m16', 's2', 'prueba-234a', 13000, pg_temp.tt(4)); select pg_temp.foto('d16', 'm16', 18, 2, 13000);
select pg_temp.credito('c16', 's2', 'm16', 1000);
insert into _j234 select '16a', pg_temp.b('f16');
update public.credit_applications set reversed = true where id = pg_temp.id('c16');
insert into _j234 select '16b', pg_temp.b('f16');
select pg_temp.ok('16 pago con crédito aplicado: 0 (D-4), no 2000; revertido: 3000',
  (select string_agg(v, ' ' order by k) from _j234 where k like '16_') = '0|pago_con_credito 3000|-',
  (select string_agg(v, ' ' order by k) from _j234 where k like '16_'));
-- 17 · NC que anula la factura entera, pagada: base = el pago (estado anulada_nc, medible)
select pg_temp.fe('f17', 19, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m17', 's2', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d17', 'm17', 19, 2, 10000);
select pg_temp.fe('n17', 129, 2, 'prueba-234a', pg_temp.tt(8), 10000, 'nota_credito', pg_temp.clave(19), '01');
select pg_temp.ok('17 NC que anula, pagada entera: 10000', pg_temp.b('f17') = '10000|-', pg_temp.b('f17'));
-- 18 · NC que excede la factura → 0; dos fotos con la misma clave (el cruce no da pago) → 0; sin proveedor → 0
select pg_temp.fe('f18', 20, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m18', 's2', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d18', 'm18', 20, 2, 10000);
select pg_temp.fe('n18', 130, 2, 'prueba-234a', pg_temp.tt(8), 15000, 'nota_credito', pg_temp.clave(20), '02');
select pg_temp.fe('f18b', 21, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m18b', 's2', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('d18b', 'm18b', 21, 2, 11000);
select pg_temp.pago('m18c', 's2', 'prueba-234a', 11000, pg_temp.tt(5)); select pg_temp.foto('d18c', 'm18c', 21, 2, 11000);
select pg_temp.fe('f18s', 22, 9, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m18s', 's9', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('d18s', 'm18s', 22, 9, 11000);
select pg_temp.ok('18 NC excede 0 · misma clave en dos fotos 0 · factura sin proveedor 0',
  split_part(pg_temp.b('f18'), '|', 1) = '0' and split_part(pg_temp.b('f18'), '|', 2) <> '-'
  and pg_temp.b('f18b') = '0|sin_pago' and pg_temp.b('f18s') = '0|otro_proveedor',
  pg_temp.b('f18') || ' / ' || pg_temp.b('f18b') || ' / ' || pg_temp.b('f18s'));
-- 19 · ND sola: sube lo esperado (pagado 10000, factura 9000, ND 400 → 600)
select pg_temp.fe('f19', 23, 2, 'prueba-234a', pg_temp.tt(3), 9000);
select pg_temp.pago('m19', 's2', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d19', 'm19', 23, 2, 10000);
select pg_temp.fe('x19', 233, 2, 'prueba-234a', pg_temp.tt(8), 400, 'nota_debito', pg_temp.clave(23), '10');
select pg_temp.ok('19 ND sola: 600', pg_temp.b('f19') = '600|-', pg_temp.b('f19'));

-- ══════════ CASOS DEL VERIFICADOR (#470 ronda 1, V01–V16) · la base nunca supera lo que de verdad se pagó de más ══════════
create function pg_temp.saldos_todas(loc text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c234), 'role', 'authenticated')::text, true);
  select coalesce(jsonb_object_agg(b.factura_id::text, jsonb_build_object('base', b.base, 'neto', b.pagado_neto, 'motivo', b.motivo)), '{}')
    into r from public._fe_saldo_base(loc) b;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
grant execute on all functions in schema pg_temp to public;
select pg_temp.sup('s3', 3);
-- V01 · NC «anula» que supera la factura dentro del margen (₡100): pagado 10000 → lo pagado de más no puede pasar 10000
select pg_temp.fe('fv01', 301, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv01', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dv01', 'mv01', 301, 1, 10000);
select pg_temp.fe('nv01', 401, 1, 'prueba-234a', pg_temp.tt(8), 10100, 'nota_credito', pg_temp.clave(301), '01');
select pg_temp.ok('V01 NC anula 10100 sobre factura 10000 pagada 10000: base <= 10000', pg_temp.base('fv01') <= 10000, pg_temp.b('fv01'));
-- V02 · margen del proveedor configurado en 20 % (máximo permitido): NC 01 de 12000 sobre 10000 → «anula»
insert into public.proveedor_compras_config (supplier_id, location_id, margen_pct) values (pg_temp.id('s3'), 'prueba-234a', 20);
select pg_temp.fe('fv02', 302, 3, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv02', 's3', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dv02', 'mv02', 302, 3, 10000);
select pg_temp.fe('nv02', 402, 3, 'prueba-234a', pg_temp.tt(8), 12000, 'nota_credito', pg_temp.clave(302), '01');
select pg_temp.ok('V02 margen 20 %: NC 12000 sobre 10000 pagada 10000: base <= 10000', pg_temp.base('fv02') <= 10000, pg_temp.b('fv02'));
-- V03 · NC que excede (auto → 0) y una persona le pone efecto «devolución» a mano (fe_nota_decidir lo permite)
select pg_temp.fe('fv03', 303, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv03', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dv03', 'mv03', 303, 1, 10000);
select pg_temp.fe('nv03', 403, 1, 'prueba-234a', pg_temp.tt(8), 15000, 'nota_credito', pg_temp.clave(303), '02');
insert into _j234 select 'V03a', pg_temp.b('fv03');
select pg_temp.nota_dec('nv03', 'efecto', null, false, 'devolucion');
select pg_temp.ok('V03 NC 15000 excede; efecto manual «devolución»: base <= 10000 (pagado)', pg_temp.base('fv03') <= 10000,
  (select v from _j234 where k = 'V03a') || ' → ' || pg_temp.b('fv03'));
-- V04 · NC de 8000 (de otra factura del mismo emisor) unida a mano a una factura de 5000 pagada 5000
select pg_temp.fe('fv04', 304, 1, 'prueba-234a', pg_temp.tt(3), 5000);
select pg_temp.pago('mv04', 's1', 'prueba-234a', 5000, pg_temp.tt(4)); select pg_temp.foto('dv04', 'mv04', 304, 1, 5000);
select pg_temp.fe('fv04b', 314, 1, 'prueba-234a', pg_temp.tt(3), 8000);
select pg_temp.fe('nv04', 404, 1, 'prueba-234a', pg_temp.tt(8), 8000, 'nota_credito', pg_temp.clave(314), '02');
select pg_temp.nota_dec('nv04', 'unir', 'fv04');
select pg_temp.ok('V04 NC 8000 unida a mano a factura 5000 pagada 5000: base <= 5000', pg_temp.base('fv04') <= 5000, pg_temp.b('fv04'));
-- V05 · dos NC (ajuste 6000 + devolución 4100) que juntas pasan la factura dentro del margen → «anula»
select pg_temp.fe('fv05', 305, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv05', 's2', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dv05', 'mv05', 305, 2, 10000);
select pg_temp.fe('nv05a', 405, 2, 'prueba-234a', pg_temp.tt(8), 6000, 'nota_credito', pg_temp.clave(305), '02');
select pg_temp.fe('nv05b', 415, 2, 'prueba-234a', pg_temp.tt(9), 4100, 'nota_credito', pg_temp.clave(305), '06');
select pg_temp.ok('V05 NC 6000 + 4100 sobre 10000 pagada 10000: base <= 10000', pg_temp.base('fv05') <= 10000, pg_temp.b('fv05'));
-- V06 · ND 3000, pagada 13000, y NC 13000 → excede: 0 (control)
select pg_temp.fe('fv06', 306, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.fe('xv06', 506, 2, 'prueba-234a', pg_temp.tt(3), 3000, 'nota_debito', pg_temp.clave(306), '10');
select pg_temp.pago('mv06', 's2', 'prueba-234a', 13000, pg_temp.tt(4)); select pg_temp.foto('dv06', 'mv06', 306, 2, 13000);
select pg_temp.fe('nv06', 406, 2, 'prueba-234a', pg_temp.tt(8), 13000, 'nota_credito', pg_temp.clave(306), '02');
select pg_temp.ok('V06 ND 3000 + NC 13000 (excede la factura): base <= 13000', pg_temp.base('fv06') <= 13000, pg_temp.b('fv06'));
-- V07 · factura con foto a M1 y agrupada a M2: se mide solo M2 (lo pagado de verdad es más) → nunca más que M2 − total
select pg_temp.fe('fv07', 307, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv07a', 's2', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dv07', 'mv07a', 307, 2, 12000);
select pg_temp.pago('mv07b', 's2', 'prueba-234a', 10500, pg_temp.tt(5)); select pg_temp.agrupar('fv07', 'mv07b');
select pg_temp.ok('V07 foto a M1 (12000) + grupo a M2 (10500): base <= 500', pg_temp.base('fv07') <= 500, pg_temp.b('fv07'));
-- V08 · el pago tiene además otra foto (recibo, no factura) unida: no se puede saber qué cubre → 0
select pg_temp.fe('fv08', 308, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv08', 's2', 'prueba-234a', 15000, pg_temp.tt(4)); select pg_temp.foto('dv08', 'mv08', 308, 2, 15000);
insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
values ('prueba-234/dv08b.jpg', md5('foto-234-dv08b'), 'recibo', '{"tipo":"recibo","total":5000}', 'procesado', pg_temp.id('mv08'), now());
select pg_temp.ok('V08 pago con una segunda foto (recibo): 0', pg_temp.base('fv08') = 0, pg_temp.b('fv08'));
-- V09 · NC en dólares que apunta a una factura en colones (no se une): 0 (no se suma 10 como colones)
select pg_temp.fe('fv09', 309, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv09', 's2', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dv09', 'mv09', 309, 2, 12000);
select pg_temp.fe('xv09', 509, 2, 'prueba-234a', pg_temp.tt(8), 10, 'nota_debito', pg_temp.clave(309), '10', 'USD');
select pg_temp.ok('V09 ND en USD que apunta a factura CRC: 0 (nota_sin_unir)', pg_temp.b('fv09') = '0|nota_sin_unir', pg_temp.b('fv09'));
-- V10 · NC «anula» repartida entre dos facturas (dos referencias), cada una pagada con su pago: cada base <= su pago
select pg_temp.fe('fv10a', 310, 2, 'prueba-234a', pg_temp.tt(3), 4000);
select pg_temp.pago('mv10a', 's2', 'prueba-234a', 4000, pg_temp.tt(4)); select pg_temp.foto('dv10a', 'mv10a', 310, 2, 4000);
select pg_temp.fe('fv10b', 320, 2, 'prueba-234a', pg_temp.tt(3), 6000);
select pg_temp.pago('mv10b', 's2', 'prueba-234a', 6000, pg_temp.tt(4)); select pg_temp.foto('dv10b', 'mv10b', 320, 2, 6000);
select pg_temp.fe('nv10', 410, 2, 'prueba-234a', pg_temp.tt(8), 10000, 'nota_credito', pg_temp.clave(310), '01');
insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id('nv10'), 2, '01', '01', pg_temp.clave(320));
select pg_temp.ok('V10 NC anula repartida 4000+6000: bases <= 4000 y <= 6000',
  pg_temp.base('fv10a') <= 4000 and pg_temp.base('fv10b') <= 6000, pg_temp.b('fv10a') || ' / ' || pg_temp.b('fv10b'));
-- V11 · pago parcial: dos pagos para la misma factura (foto a uno, el otro sin foto): nunca más que lo medido
select pg_temp.fe('fv11', 311, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv11', 's2', 'prueba-234a', 6000, pg_temp.tt(4)); select pg_temp.foto('dv11', 'mv11', 311, 2, 6000);
select pg_temp.pago('mv11b', 's2', 'prueba-234a', 6000, pg_temp.tt(5));
select pg_temp.ok('V11 pago parcial 6000 de 10000 (+6000 sin foto): base 0', pg_temp.base('fv11') = 0, pg_temp.b('fv11'));
-- V12 · invariantes sobre TODAS las facturas de la batería: base <= pagado neto; base(local) = base(null)
select pg_temp.ok('V12 invariante: ninguna base supera el pagado neto (todas las facturas)',
  not exists (select 1 from jsonb_each(pg_temp.saldos_todas(null)) e
               where (e.value ->> 'base')::numeric > coalesce((e.value ->> 'neto')::numeric, 0)),
  (select string_agg(e.key || '=' || (e.value ->> 'base') || '>' || (e.value ->> 'neto'), ', ') from jsonb_each(pg_temp.saldos_todas(null)) e
    where (e.value ->> 'base')::numeric > coalesce((e.value ->> 'neto')::numeric, 0)));
select pg_temp.ok('V13 invariante: la base por local = la base sin local (locales a y b)',
  not exists (select 1 from jsonb_each(pg_temp.saldos_todas('prueba-234a') || pg_temp.saldos_todas('prueba-234b')) e
               where e.value -> 'base' is distinct from pg_temp.saldos_todas(null) -> e.key -> 'base'));
-- V14 · ND marcada «ya lo descontaron»: la ND sigue sumando (pagado 11000, factura 10000, ND 400 → 600)
select pg_temp.fe('fv14', 340, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv14', 's2', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('dv14', 'mv14', 340, 2, 11000);
select pg_temp.fe('xv14', 540, 2, 'prueba-234a', pg_temp.tt(8), 400, 'nota_debito', pg_temp.clave(340), '10');
select pg_temp.nota_dec('xv14', 'efecto', null, true);
select pg_temp.ok('V14 ND descontada sigue contando: 600', pg_temp.b('fv14') = '600|-', pg_temp.b('fv14'));
-- V15 · ND de OTRO local que nombra la factura por consecutivo (no se une): no medible → 0
select pg_temp.fe('fv15', 341, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv15', 's2', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dv15', 'mv15', 341, 2, 12000);
select pg_temp.fe('xv15', 541, 2, 'prueba-234b', pg_temp.tt(8), 400, 'nota_debito', lpad('341', 20, '0'), '10');
select pg_temp.ok('V15 ND de otro local por consecutivo, sin unir: 0', pg_temp.base('fv15') = 0, pg_temp.b('fv15'));
-- V16 · ND unida a mano a la factura y después excluida (personal): la decisión sigue apuntando → 0
select pg_temp.fe('fv16', 342, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv16', 's2', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dv16', 'mv16', 342, 2, 12000);
select pg_temp.fe('fv16b', 343, 2, 'prueba-234a', pg_temp.tt(3), 3000);
select pg_temp.fe('xv16', 542, 2, 'prueba-234a', pg_temp.tt(8), 700, 'nota_debito', pg_temp.clave(343), '10');
select pg_temp.nota_dec('xv16', 'unir', 'fv16');
insert into _j234 select 'V16a', pg_temp.b('fv16');
select pg_temp.clasif('xv16', 'personal');
select pg_temp.ok('V16 ND unida a mano 1300 → excluida: 0 (no 2000)', (select v from _j234 where k = 'V16a') = '1300|-' and pg_temp.base('fv16') = 0,
  (select v from _j234 where k = 'V16a') || ' → ' || pg_temp.b('fv16'));

-- ══════════ CASOS DEL VERIFICADOR, ronda 2 (V17–V18) ══════════
-- V17 · NC «anula» REPARTIDA por 9950 entre facturas de 4000 y 6000 (diferencia dentro del 1 %), pagadas enteras:
-- lo pagado de más real, sumado, es 9950
select pg_temp.fe('fv17a', 350, 2, 'prueba-234a', pg_temp.tt(3), 4000);
select pg_temp.pago('mv17a', 's2', 'prueba-234a', 4000, pg_temp.tt(4)); select pg_temp.foto('dv17a', 'mv17a', 350, 2, 4000);
select pg_temp.fe('fv17b', 351, 2, 'prueba-234a', pg_temp.tt(3), 6000);
select pg_temp.pago('mv17b', 's2', 'prueba-234a', 6000, pg_temp.tt(4)); select pg_temp.foto('dv17b', 'mv17b', 351, 2, 6000);
select pg_temp.fe('nv17', 450, 2, 'prueba-234a', pg_temp.tt(8), 9950, 'nota_credito', pg_temp.clave(350), '01');
insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id('nv17'), 2, '01', '01', pg_temp.clave(351));
select pg_temp.ok('V17 NC repartida 9950 sobre 4000+6000: suma de bases <= 9950', pg_temp.base('fv17a') + pg_temp.base('fv17b') <= 9950,
  pg_temp.b('fv17a') || ' + ' || pg_temp.b('fv17b'));
-- V18 · una NC con efecto «anula» puesto a mano + otra automática que queda «excede»: la factura sale «anulada_nc»
select pg_temp.fe('fv18', 352, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv18', 's2', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dv18', 'mv18', 352, 2, 12000);
select pg_temp.fe('nv18a', 452, 2, 'prueba-234a', pg_temp.tt(8), 2000, 'nota_credito', pg_temp.clave(352), '02');
select pg_temp.nota_dec('nv18a', 'efecto', null, false, 'anula');
select pg_temp.fe('nv18b', 453, 2, 'prueba-234a', pg_temp.tt(9), 9000, 'nota_credito', pg_temp.clave(352), '02');
select pg_temp.ok('V18 manual anula + otra que excede: 0 «a mano» (nota_por_decidir)', pg_temp.b('fv18') = '0|nota_por_decidir', pg_temp.b('fv18'));
-- 29 · (ronda 2) una NC que cubre más de una factura: las dos a mano («nc_repartida»), no se prorratea
select pg_temp.ok('29 NC repartida (V17): las dos facturas 0 «nc_repartida»',
  pg_temp.b('fv17a') = '0|nc_repartida' and pg_temp.b('fv17b') = '0|nc_repartida' and pg_temp.b('fv10a') = '0|nc_repartida'
  and pg_temp.b('fv10b') = '0|nc_repartida', pg_temp.b('fv17a') || ' / ' || pg_temp.b('fv17b') || ' / ' || pg_temp.b('fv10a') || ' / ' || pg_temp.b('fv10b'));

-- 30 · (ronda 2) NC que nombra DOS facturas (no calza con la suma: no se reparte) y se une a mano a una tercera: la
-- tercera también queda «nc_repartida» (cubre otras facturas por sus referencias); las nombradas, «nota_sin_unir»
select pg_temp.fe('f30a', 360, 2, 'prueba-234a', pg_temp.tt(3), 4000);
select pg_temp.pago('m30a', 's2', 'prueba-234a', 4000, pg_temp.tt(4)); select pg_temp.foto('d30a', 'm30a', 360, 2, 4000);
select pg_temp.fe('f30b', 361, 2, 'prueba-234a', pg_temp.tt(3), 6000);
select pg_temp.pago('m30b', 's2', 'prueba-234a', 6000, pg_temp.tt(4)); select pg_temp.foto('d30b', 'm30b', 361, 2, 6000);
select pg_temp.fe('f30t', 362, 2, 'prueba-234a', pg_temp.tt(3), 8000);
select pg_temp.pago('m30t', 's2', 'prueba-234a', 8000, pg_temp.tt(4)); select pg_temp.foto('d30t', 'm30t', 362, 2, 8000);
select pg_temp.fe('n30', 460, 2, 'prueba-234a', pg_temp.tt(8), 1500, 'nota_credito', pg_temp.clave(360), '02');
insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id('n30'), 2, '01', '02', pg_temp.clave(361));
select pg_temp.nota_dec('n30', 'unir', 'f30t');
select pg_temp.ok('30 NC con dos referencias unida a mano a otra factura: la unida 0 «nc_repartida», las nombradas 0',
  pg_temp.b('f30t') = '0|nc_repartida' and pg_temp.base('f30a') = 0 and pg_temp.base('f30b') = 0,
  pg_temp.b('f30t') || ' / ' || pg_temp.b('f30a') || ' / ' || pg_temp.b('f30b'));

-- 28 · (ronda 1) las notas superan la factura: no medible con motivo propio, y la base nunca supera el pagado
select pg_temp.ok('28 notas que superan la factura (V01–V05): 0 «notas_superan_factura», a mano si el pago supera lo esperado',
  pg_temp.b('fv01') = '0|notas_superan_factura' and pg_temp.b('fv02') = '0|notas_superan_factura'
  and pg_temp.b('fv03') = '0|notas_superan_factura' and pg_temp.b('fv04') = '0|notas_superan_factura'
  and pg_temp.b('fv05') = '0|notas_superan_factura',
  pg_temp.b('fv01') || ' / ' || pg_temp.b('fv02') || ' / ' || pg_temp.b('fv03') || ' / ' || pg_temp.b('fv04') || ' / ' || pg_temp.b('fv05'));

-- ══════════════════════════════ Permisos, forma y solo lectura ══════════════════════════════
select pg_temp.reg('P_owner'); select pg_temp.reg('P_cont', 'contador'); select pg_temp.reg('P_mgr', 'manager');
select pg_temp.reg('P_caj', 'cajero');
select pg_temp.ok('20 owner y contador leen fe_saldos; manager y cajero 42501',
  pg_temp.j('P_owner') ->> 'rol' = 'owner' and pg_temp.j('P_cont') ->> 'rol' = 'contador'
  and (select v from _j234 where k = 'P_mgr') like 'ERR 42501%' and (select v from _j234 where k = 'P_caj') like 'ERR 42501%',
  (select string_agg(k || '=' || left(v, 60), ' | ' order by k) from _j234 where k like 'P\_%'));
select pg_temp.ok('21 anon no ejecuta fe_saldos ni _fe_saldo_base',
  pg_temp.anon('select public.fe_saldos(null)::text') like 'ERR 42501%' and pg_temp.anon('select count(*)::text from public._fe_saldo_base(null)') like 'ERR 42501%',
  pg_temp.anon('select public.fe_saldos(null)::text') || ' / ' || pg_temp.anon('select count(*)::text from public._fe_saldo_base(null)'));
select pg_temp.ok('22 _fe_saldo_base es interna: owner autenticado tampoco la llama',
  pg_temp.ver(pg_temp.quien('owner'), 'select count(*)::text from public._fe_saldo_base(null)') like 'ERR 42501%',
  pg_temp.ver(pg_temp.quien('owner'), 'select count(*)::text from public._fe_saldo_base(null)'));
select pg_temp.ok('23 solo lectura: las dos funciones son STABLE (Postgres no deja escribir), SECURITY DEFINER y con search_path',
  (select bool_and(p.provolatile = 's' and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=public, pg_temp%') and count(*) = 2
     from pg_proc p where p.oid in ('public._fe_saldo_base(text)'::regprocedure, 'public.fe_saldos(text)'::regprocedure)),
  (select string_agg(p.proname || ':' || p.provolatile::text || ':' || p.prosecdef::text, ' ') from pg_proc p where p.proname in ('_fe_saldo_base', 'fe_saldos')));
select pg_temp.ok('24 I5 y nada escrito: ningún cuerpo de la 234 escribe tablas',
  not exists (select 1 from pg_proc p where p.proname in ('_fe_saldo_base', 'fe_saldos')
               and p.prosrc ~* '\m(insert\s+into|update\s+public|delete\s+from|for\s+(update|share))\M'));
select pg_temp.ok('25 lista: solo base > 0 o «a mano» con el pago por encima (nada en 0 medible ni sin pago)',
  not exists (select 1 from jsonb_array_elements(pg_temp.j('P_owner') -> 'facturas') x
               where not (((x ->> 'base')::numeric > 0 and x ->> 'motivo' is null) or (x ->> 'motivo' is not null and (x ->> 'bruto')::numeric > 0)))
  and pg_temp.lista('P_owner', 'f02') = 'AUSENTE' and pg_temp.lista('P_owner', 'f16') = '3000|false'
  and pg_temp.lista('P_owner', 'f12d') = '0|true',
  (select count(*)::text from jsonb_array_elements(pg_temp.j('P_owner') -> 'facturas')));
select pg_temp.ok('26 contador ve lo mismo que el owner', pg_temp.j('P_cont') -> 'facturas' = pg_temp.j('P_owner') -> 'facturas');
select pg_temp.ok('27 base nunca negativa y 0 cuando no es medible (todas las facturas)',
  not exists (select 1 from jsonb_each_text(pg_temp.bases()) e
               where split_part(e.value, '|', 1)::numeric < 0 or (split_part(e.value, '|', 2) <> '-' and split_part(e.value, '|', 1)::numeric <> 0)));

-- @@oraculo@@

-- ══════════════════════════════ Guardas y vuelta atrás (al final: cambian el catálogo dentro de bloques que se deshacen) ══
do $c90$
begin
  begin
    execute @@234_texto@@;
    perform pg_temp.ok('90 correr dos veces se para', false, 'corrió dos veces sin error');
  exception when others then
    perform pg_temp.ok('90 correr dos veces se para', sqlerrm like '234: algo de la 234 ya existe%', sqlerrm);
  end;
end
$c90$;
do $c91$
declare d text; v_ok boolean; v_det text;
begin
  begin
    execute 'drop function public.fe_saldos(text); drop function public._fe_saldo_base(text)';
    d := pg_get_functiondef('public.fe_conciliacion(text,integer)'::regprocedure);
    d := regexp_replace(d, E'\nbegin\n', E'\nbegin\n  perform 1;\n');
    execute d;
    begin
      execute @@234_texto@@;
      v_ok := false; v_det := 'aplicó con otro cuerpo';
    exception when others then
      v_ok := sqlerrm like '234: public.fe_conciliacion no es la de la 216%'; v_det := sqlerrm;
    end;
    raise exception using errcode = 'P0234';
  exception when sqlstate 'P0234' then null;
  end;
  perform pg_temp.ok('91 guarda md5: fe_conciliacion distinta → se para', v_ok, v_det);
end
$c91$;
do $c92$
declare v_dif text; v_ok boolean;
begin
  begin
    execute @@234_rollback_texto@@;
    select string_agg(coalesce(a.f, b.f), ', ') into v_dif
      from (select p.oid::regprocedure::text as f, md5(regexp_replace(p.prosrc, '\s', '', 'g')) as m, p.proacl::text as acl
              from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public') a
      full join _cat234 b on b.f = a.f
     where a.f is null or b.f is null or a.m is distinct from b.m or a.acl is distinct from b.acl;
    v_ok := v_dif is null and to_regprocedure('public._fe_saldo_base(text)') is null;
    raise exception using errcode = 'P0234';
  exception when sqlstate 'P0234' then null;
  end;
  perform pg_temp.ok('92 vuelta atrás exacta: el catálogo de public vuelve a ser el de antes', v_ok, coalesce(v_dif, 'igual'));
end
$c92$;
select pg_temp.ok('93 después de los bloques la 234 sigue (los bloques se deshicieron)',
  to_regprocedure('public._fe_saldo_base(text)') is not null and to_regprocedure('public.fe_saldos(text)') is not null);

select n, case when ok then 'ok' else 'FALLA' end, caso, coalesce(detalle, '') from _r234 order by n;
rollback;
