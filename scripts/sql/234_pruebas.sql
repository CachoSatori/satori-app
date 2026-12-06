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
  -- ronda 6: la foto es de la FACTURA (su total, si ya llegó), no del pago: así «conciliada» = la foto calza
  total := coalesce((select f.total_comprobante from public.fe_comprobantes f where f.clave = pg_temp.clave(n)
                       and f.tipo in ('factura', 'tiquete', 'factura_compra')), total);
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
create function pg_temp.elegir(fact text, doc text) returns void language sql as $$
  insert into public.fe_cruces (comprobante_id, location_id, document_id, indice_documento, decision, estado, nota, resuelto_por, resuelto_rol)
  select pg_temp.id(fact), f.location_id, pg_temp.id(doc), 0, 'elegir', 'conciliada', 'elegida de prueba', c.owner_id, 'owner'
    from _c234 c, public.fe_comprobantes f where f.id = pg_temp.id(fact) $$;
-- ronda 5: borra el crédito de Caja (y su aplicación) creado por pg_temp.credito (k = la aplicación) o credito_previo (k = el crédito)
create function pg_temp.borrar_credito(k text) returns void language sql as $$
  delete from public.supplier_credits where id = pg_temp.id(k) or id = (select a.credit_id from public.credit_applications a where a.id = pg_temp.id(k)) $$;
-- ronda 6: crédito de Caja del proveedor con fecha ANTERIOR a la emisión (tt(1)); con o sin origen
create function pg_temp.credito_viejo(k text, sup text, mov text) returns void language plpgsql as $$
declare i uuid;
begin
  insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, source_movement_id, created_by, created_at)
  select pg_temp.id(sup), 'sobrepago', 300, 0, 'CRC', current_date, 'crédito viejo de prueba 234', pg_temp.id(mov), owner_id, pg_temp.tt(1) from _c234
  returning id into i;
  insert into _id234 values (k, i) on conflict on constraint _id234_pkey do update set id = excluded.id;
end $$;
-- ronda 4 (H3): crédito de Caja «sobrepago» nacido de un pago (source_movement_id), sin aplicar
create function pg_temp.credito_previo(k text, sup text, mov text, monto numeric) returns void language plpgsql as $$
declare i uuid;
begin
  insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, source_movement_id, created_by)
  select pg_temp.id(sup), 'sobrepago', monto, 0, 'CRC', current_date, 'sobrepago de prueba 234', pg_temp.id(mov), owner_id from _c234
  returning id into i;
  insert into _id234 values (k, i) on conflict on constraint _id234_pkey do update set id = excluded.id;
end $$;
-- (verificador ronda 4) base leyendo un local; referencia con número libre
create function pg_temp.bl(f text, loc text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c234), 'role', 'authenticated')::text, true);
  select trim_scale(b.base)::text || '|' || coalesce(b.motivo, '-') into r from public._fe_saldo_base(loc) b where b.factura_id = pg_temp.id(f);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(r, 'AUSENTE');
end $$;
create function pg_temp.base_l(f text, loc text) returns numeric language sql as $$ select nullif(split_part(pg_temp.bl(f, loc), '|', 1), 'AUSENTE')::numeric $$;
grant execute on function pg_temp.bl(text, text) to public;
create function pg_temp.ref(nota text, orden integer, numero text) returns void language sql as $$
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (pg_temp.id(nota), orden, '01', '10', numero) $$;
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
  select coalesce(jsonb_object_agg(b.factura_id::text, trim_scale(b.base)::text || '|' || coalesce(b.motivo, '-')), '{}')
    into r from public._fe_saldo_base(null) b;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
create function pg_temp.b(f text) returns text language sql as $$ select coalesce(pg_temp.bases() ->> pg_temp.id(f)::text, 'AUSENTE') $$;
create function pg_temp.base(f text) returns numeric language sql as $$ select nullif(split_part(pg_temp.b(f), '|', 1), 'AUSENTE')::numeric $$;
create function pg_temp.reg(k text, quien text default 'owner', loc text default null) returns text language plpgsql as $$
declare t text := pg_temp.ver(pg_temp.quien(quien), format('select public.fe_saldos(%L)::text', loc));
begin
  insert into _j234 values (k, t) on conflict on constraint _j234_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select case when v like '{%' then v::jsonb end from _j234 where _j234.k = $1 $$;
-- la factura en la lectura k de fe_saldos: «base|a_mano» o AUSENTE
create function pg_temp.lista(k text, fact text) returns text language sql as $$
  select coalesce(string_agg(trim_scale((x ->> 'base')::numeric)::text || '|' || (x ->> 'a_mano'), ','), 'AUSENTE')
    from jsonb_array_elements(coalesce(pg_temp.j(k) -> 'facturas', '[]')) x where x ->> 'factura_id' = pg_temp.id(fact)::text $$;
-- ronda 8: una factura SIN pago deja a mano a sus hermanas (mismo emisor y local, ±7 días). Para que un caso mida solo lo
-- suyo, las facturas sin pago de los casos ANTERIORES se corren antes del corte (salen del cruce). No toca la cuenta.
create function pg_temp.aislar() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c234), 'role', 'authenticated')::text, true);
  update public.fe_comprobantes f set fecha_emision = pg_temp.t() - interval '60 days', recibido_en = pg_temp.t() - interval '60 days'
   where f.id in (select b.factura_id from public._fe_saldo_base(null) b where b.motivo = 'sin_pago');
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r234 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (ANTES de la 234) ───────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t();
select pg_temp.sup('s1', 1); select pg_temp.sup('s2', 2); select pg_temp.sup('s9', 9, false);
-- ronda 6: solo «conciliada» mide (la foto de la factura calza con lo esperado, factura − NC + ND, dentro del margen). Con
-- el margen por defecto (1 %, mín. ₡100) una NC posterior deja la foto en «montos distintos» → a mano (caso 43). Para
-- probar la CUENTA con notas, s1 y s2 tienen el margen máximo permitido (20 %) en el local a
insert into public.proveedor_compras_config (supplier_id, location_id, margen_pct)
select pg_temp.id(x), 'prueba-234a', 20 from unnest(array['s1', 's2']) x;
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
-- 02 · NC ₡1500 y el pago baja a ₡8500 → 1500 y después 0 (V02; ronda 6: montos dentro del margen de s1 para que mida)
select pg_temp.fe('f02', 2, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m02', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d02', 'm02', 2, 1, 10000);
select pg_temp.fe('n02', 102, 1, 'prueba-234a', pg_temp.tt(8), 1500, 'nota_credito', pg_temp.clave(2), '02');
insert into _j234 select '02a', pg_temp.b('f02');
update public.cash_movements set amount_crc = 8500 where id = pg_temp.id('m02');
select pg_temp.ok('02 NC 1500 y el pago baja de 10000 a 8500: 1500 → 0 en la cuenta siguiente',
  (select v from _j234 where k = '02a') = '1500|-' and pg_temp.b('f02') = '0|-', (select v from _j234 where k = '02a') || ' → ' || pg_temp.b('f02'));
-- 03 · se pagó el neto (₡8500) ANTES de la NC ₡1500 → 0 y no aparece en la lista (V03)
select pg_temp.fe('f03', 3, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.fe('n03', 103, 1, 'prueba-234a', pg_temp.tt(4), 1500, 'nota_credito', pg_temp.clave(3), '02');
select pg_temp.pago('m03', 's1', 'prueba-234a', 8500, pg_temp.tt(2)); select pg_temp.foto('d03', 'm03', 3, 1, 8500);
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
select pg_temp.fe('n05b', 115, 1, 'prueba-234a', pg_temp.tt(8), 1500, 'nota_credito', pg_temp.clave(15), '02');
insert into _j234 select '05b', pg_temp.b('f05b');
update public.cash_movements set currency = 'USD' where id = pg_temp.id('m05b');
select pg_temp.ok('05 factura en USD → 0 (moneda); pago CRC→USD: 2000 → 0 (moneda), sin «sigue valiendo»',
  split_part(pg_temp.b('f05a'), '|', 1) = '0' and (select v from _j234 where k = '05b') = '1500|-' and pg_temp.b('f05b') = '0|moneda',
  pg_temp.b('f05a') || ' / ' || (select v from _j234 where k = '05b') || ' → ' || pg_temp.b('f05b'));
-- 07 · la misma NC no cuenta en dos facturas: se une a mano a otra factura → la primera queda en 0, la segunda la cuenta
select pg_temp.fe('f07a', 7, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m07a', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d07a', 'm07a', 7, 1, 10000);
select pg_temp.fe('f07b', 17, 1, 'prueba-234a', pg_temp.tt(3), 8000);
select pg_temp.pago('m07b', 's1', 'prueba-234a', 8000, pg_temp.tt(4)); select pg_temp.foto('d07b', 'm07b', 17, 1, 8000);
select pg_temp.fe('n07', 107, 1, 'prueba-234a', pg_temp.tt(8), 1000, 'nota_credito', pg_temp.clave(7), '02');
insert into _j234 select '07a', pg_temp.b('f07a') || ' ' || pg_temp.b('f07b');
select pg_temp.nota_dec('n07', 'unir', 'f07b');
insert into _j234 select '07b', pg_temp.b('f07a') || ' ' || pg_temp.b('f07b');
select pg_temp.ok('07 NC movida a otra factura: cuenta en una sola (1500 en la primera → 0 nota_sin_unir; la segunda 1500)',
  (select v from _j234 where k = '07a') = '1000|- 0|-' and (select v from _j234 where k = '07b') = '0|nota_sin_unir 1000|-',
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
select pg_temp.aislar();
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
select pg_temp.aislar();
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
select pg_temp.aislar();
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
select pg_temp.aislar();
select pg_temp.fe('f12', 12, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m12', 's2', 'prueba-234a', 10900, pg_temp.tt(4)); select pg_temp.foto('d12', 'm12', 12, 2, 10900);
select pg_temp.fe('f12g', 112, 2, 'prueba-234a', pg_temp.tt(12), 900);   -- ronda 8: a más de 7 días (si no, es su hermana sin pago)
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
select pg_temp.aislar();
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
select pg_temp.aislar();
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
-- 16 · D-4: pago hecho en parte con un crédito de Caja → 0 «a mano»; revertido → sigue 0 (lista blanca, ronda 5: el
-- crédito del proveedor existe desde el pago); el crédito borrado → vuelve
select pg_temp.aislar();
select pg_temp.fe('f16', 18, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m16', 's2', 'prueba-234a', 11800, pg_temp.tt(4)); select pg_temp.foto('d16', 'm16', 18, 2, 11800);
select pg_temp.credito('c16', 's2', 'm16', 1000);
insert into _j234 select '16a', pg_temp.b('f16');
update public.credit_applications set reversed = true where id = pg_temp.id('c16');
insert into _j234 select '16b', pg_temp.b('f16');
select pg_temp.borrar_credito('c16');
insert into _j234 select '16c', pg_temp.b('f16');
select pg_temp.ok('16 pago con crédito aplicado: 0 (D-4); revertido: 0 credito_caja_previo; sin crédito: 1800',
  (select string_agg(v, ' ' order by k) from _j234 where k like '16_') = '0|pago_con_credito 0|credito_caja_previo 1800|-',
  (select string_agg(v, ' ' order by k) from _j234 where k like '16_'));
-- 17 · NC que anula la factura entera, pagada. Antes (rondas 0–4) daba base = el pago; era una decisión del dueño y se
-- resuelve del lado seguro según D-4 (ronda 5, lista blanca): Hacienda anula y re-emite (Y01), así que va a mano
select pg_temp.fe('f17', 19, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m17', 's2', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d17', 'm17', 19, 2, 10000);
select pg_temp.fe('n17', 129, 2, 'prueba-234a', pg_temp.tt(8), 10000, 'nota_credito', pg_temp.clave(19), '01');
select pg_temp.ok('17 NC que anula, pagada entera: 0 «nc_anula» (a mano, D-4)', pg_temp.b('f17') = '0|nc_anula', pg_temp.b('f17'));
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
select pg_temp.aislar();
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
-- (aislamiento, ronda 4: una ND sin unir deja a mano TODAS las facturas de su emisor y local; se excluye para no contaminar los casos siguientes)
select pg_temp.clasif('xv09', 'personal');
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
select pg_temp.aislar();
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
-- (aislamiento, ronda 4: una ND sin unir deja a mano TODAS las facturas de su emisor y local; se excluye para no contaminar los casos siguientes)
select pg_temp.clasif('xv15', 'personal');
-- V16 · ND unida a mano a la factura y después excluida (personal): la decisión sigue apuntando → 0
select pg_temp.aislar();
select pg_temp.fe('fv16', 342, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv16', 's2', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dv16', 'mv16', 342, 2, 12000);
select pg_temp.fe('fv16b', 343, 2, 'prueba-234a', pg_temp.tt(12), 3000);   -- ronda 8: a más de 7 días de fv16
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
-- (ronda 6: proveedor propio con el margen por defecto; s2 tiene 20 %)
select pg_temp.sup('s72', 72);
select pg_temp.fe('fv18', 352, 72, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mv18', 's72', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dv18', 'mv18', 352, 72, 12000);
select pg_temp.fe('nv18a', 452, 72, 'prueba-234a', pg_temp.tt(8), 2000, 'nota_credito', pg_temp.clave(352), '02');
select pg_temp.nota_dec('nv18a', 'efecto', null, false, 'anula');
select pg_temp.fe('nv18b', 453, 72, 'prueba-234a', pg_temp.tt(9), 9000, 'nota_credito', pg_temp.clave(352), '02');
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

-- ══════════ CASOS DEL VERIFICADOR, ronda 4 (#470, W01–W19). Montos y locales ficticios. ══════════
-- W01 · OTRO LOCAL: una foto la toman dos facturas (fa a mano cuando fb no había llegado; fb por clave al llegar). Con
-- las dos en el local a: pago_compartido. fb se reclasifica a otro local → leyendo el local a, fa queda medible con el
-- pago entero (que es de fb). Real pagado de más: 0.
-- (ronda 6: fa por 10000 para que la foto calce —solo «conciliada» mide— y se vea el pago compartido)
select pg_temp.fe('fw01a', 601, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw01', 's1', 'prueba-234a', 10000, pg_temp.tt(4));
select pg_temp.foto('dw01', 'mw01', 602, 1, 10000);          -- la foto trae la clave de fb (602), que todavía no llegó
select pg_temp.elegir('fw01a', 'dw01');
select pg_temp.fe('fw01b', 602, 1, 'prueba-234a', pg_temp.tt(3), 10000);
insert into _j234 select 'w01a', pg_temp.bl('fw01a', 'prueba-234a') || ' / null:' || pg_temp.bl('fw01a', null);
select pg_temp.ok('W18 foto tomada por dos facturas del mismo local (a mano + clave): fa 0 pago_compartido',
  (select v from _j234 where k = 'w01a') = '0|pago_compartido / null:0|pago_compartido', (select v from _j234 where k = 'w01a'));
select pg_temp.clasif('fw01b', 'otro_local', 'prueba-234b');
select pg_temp.ok('W01 foto tomada por dos facturas, una pasa a otro local: leyendo el local a, fa = 0',
  pg_temp.base_l('fw01a', 'prueba-234a') = 0,
  (select v from _j234 where k = 'w01a') || ' → a:' || pg_temp.bl('fw01a', 'prueba-234a') || ' / null:' || pg_temp.bl('fw01a', null));

-- W02 · ND del mismo emisor con referencia ilegible (consecutivo con guiones): no se une ni «apunta». Pagado 12000 por
-- factura 10000 + ND 2000: real 0.
select pg_temp.fe('fw02', 603, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw02', 's1', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dw02', 'mw02', 603, 1, 12000);
select pg_temp.fe('xw02', 703, 1, 'prueba-234a', pg_temp.tt(5), 2000, 'nota_debito');
select pg_temp.ref('xw02', 1, '001-00001-01-' || lpad('603', 10, '0'));
select pg_temp.ok('W02 ND del mismo emisor sin unir (referencia ilegible): la factura no queda medible > 0',
  pg_temp.base('fw02') = 0, pg_temp.b('fw02'));
insert into _j234 select 'w02m', pg_temp.b('fw02');
-- (aislamiento, ronda 4: una ND sin unir deja a mano TODAS las facturas de su emisor y local; se excluye para no contaminar los casos siguientes)
select pg_temp.clasif('xw02', 'personal');

-- W03 · ND del mismo emisor SIN referencia
select pg_temp.fe('fw03', 604, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw03', 's1', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dw03', 'mw03', 604, 1, 12000);
select pg_temp.fe('xw03', 704, 1, 'prueba-234a', pg_temp.tt(5), 2000, 'nota_debito');
select pg_temp.ok('W03 ND del mismo emisor sin referencia: la factura no queda medible > 0', pg_temp.base('fw03') = 0, pg_temp.b('fw03'));
insert into _j234 select 'w03m', pg_temp.b('fw03');
-- (aislamiento, ronda 4: una ND sin unir deja a mano TODAS las facturas de su emisor y local; se excluye para no contaminar los casos siguientes)
select pg_temp.clasif('xw03', 'personal');

-- W04 · crédito de Caja viejo («sobrepago») NACIDO de este pago y ya aplicado a otro pago: el sobrepago ya se usó
select pg_temp.fe('fw04', 605, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw04', 's1', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dw04', 'mw04', 605, 1, 12000);
select pg_temp.pago('mw04q', 's1', 'prueba-234a', 5000, pg_temp.tt(6));
with c as (insert into public.supplier_credits (supplier_id, origin, amount_crc, currency, fecha_origen, motivo, source_movement_id, created_by)
           select pg_temp.id('s1'), 'sobrepago', 2000, 'CRC', current_date, 'sobrepago de prueba', pg_temp.id('mw04'), owner_id from _c234 returning id)
insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by)
select c.id, pg_temp.id('mw04q'), 2000, (select owner_id from _c234) from c;
select pg_temp.ok('W04 sobrepago ya convertido en crédito de Caja (origen = este pago) y aplicado: base 0',
  pg_temp.base('fw04') = 0, pg_temp.b('fw04'));
insert into _j234 select 'w04m', pg_temp.b('fw04');
-- (aislamiento, ronda 5: un crédito de Caja del proveedor deja a mano sus facturas pagadas antes; se borra)
delete from public.supplier_credits where source_movement_id = pg_temp.id('mw04');

-- W05 · ND REPARTIDA: nombra a dos facturas del mismo emisor (clave): ninguna se une; las dos quedan a mano
select pg_temp.fe('fw05a', 606, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw05a', 's1', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('dw05a', 'mw05a', 606, 1, 11000);
select pg_temp.fe('fw05b', 607, 1, 'prueba-234a', pg_temp.tt(3), 8000);
select pg_temp.pago('mw05b', 's1', 'prueba-234a', 9000, pg_temp.tt(4)); select pg_temp.foto('dw05b', 'mw05b', 607, 1, 9000);
select pg_temp.fe('xw05', 706, 1, 'prueba-234a', pg_temp.tt(5), 2000, 'nota_debito', pg_temp.clave(606), '10');
select pg_temp.ref('xw05', 2, pg_temp.clave(607));
select pg_temp.ok('W05 ND repartida entre dos facturas: suma de bases <= 0 (real: 1000+1000-2000)',
  pg_temp.base('fw05a') + pg_temp.base('fw05b') = 0, pg_temp.b('fw05a') || ' + ' || pg_temp.b('fw05b'));
-- (aislamiento, ronda 4: una ND sin unir deja a mano TODAS las facturas de su emisor y local; se excluye para no contaminar los casos siguientes)
select pg_temp.clasif('xw05', 'personal');

-- W06 · ND unida a mano a la factura A y después deshecha (desunida): A no sube con la ND desunida que todavía la nombra
select pg_temp.aislar();
select pg_temp.fe('fw06', 608, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw06', 's1', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dw06', 'mw06', 608, 1, 12000);
select pg_temp.fe('xw06', 708, 1, 'prueba-234a', pg_temp.tt(5), 2000, 'nota_debito', pg_temp.clave(608), '10');
insert into _j234 select 'w06a', pg_temp.b('fw06');
select pg_temp.clasif('xw06', 'personal');
select pg_temp.ok('W06 ND unida 0 → reclasificada personal: 0 (nota_sin_unir), nunca 2000',
  (select v from _j234 where k = 'w06a') = '0|-' and pg_temp.base('fw06') = 0, (select v from _j234 where k = 'w06a') || ' → ' || pg_temp.b('fw06'));

-- W07 · un pago, dos fotos (cada una con su factura): el pago cubre dos facturas
select pg_temp.fe('fw07a', 609, 1, 'prueba-234a', pg_temp.tt(3), 5000);
select pg_temp.fe('fw07b', 610, 1, 'prueba-234a', pg_temp.tt(3), 5000);
select pg_temp.pago('mw07', 's1', 'prueba-234a', 10000, pg_temp.tt(4));
select pg_temp.foto('dw07a', 'mw07', 609, 1, 5000); select pg_temp.foto('dw07b', 'mw07', 610, 1, 5000);
select pg_temp.ok('W07 un pago con dos fotos: las dos 0 (pago_compartido)',
  pg_temp.b('fw07a') = '0|pago_compartido' and pg_temp.b('fw07b') = '0|pago_compartido', pg_temp.b('fw07a') || ' / ' || pg_temp.b('fw07b'));

-- W08 · un pago, una foto suya + una factura de otro local agrupada al mismo pago (grupo): compartido leyendo el local a
select pg_temp.fe('fw08a', 611, 1, 'prueba-234a', pg_temp.tt(3), 5000);
select pg_temp.fe('fw08b', 612, 1, 'prueba-234b', pg_temp.tt(3), 5000);
select pg_temp.pago('mw08', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dw08', 'mw08', 611, 1, 5000);
select pg_temp.agrupar('fw08b', 'mw08');
select pg_temp.ok('W08 pago con foto (local a) + grupo de otro local: leyendo el local a, 0',
  pg_temp.base_l('fw08a', 'prueba-234a') = 0, pg_temp.bl('fw08a', 'prueba-234a'));

-- W09 · NC unida a mano a OTRA factura del mismo emisor (más chica): la nombrada queda a mano; la unida no supera lo pagado
select pg_temp.fe('fw09a', 613, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw09a', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dw09a', 'mw09a', 613, 1, 10000);
select pg_temp.fe('fw09b', 614, 1, 'prueba-234a', pg_temp.tt(3), 3000);
select pg_temp.pago('mw09b', 's1', 'prueba-234a', 3000, pg_temp.tt(4)); select pg_temp.foto('dw09b', 'mw09b', 614, 1, 3000);
select pg_temp.fe('nw09', 714, 1, 'prueba-234a', pg_temp.tt(8), 5000, 'nota_credito', pg_temp.clave(613), '02');
select pg_temp.nota_dec('nw09', 'unir', 'fw09b');
select pg_temp.ok('W09 NC nombra a A, unida a mano a B (más chica): A 0 a mano, B 0 (notas superan), suma <= 5000',
  pg_temp.base('fw09a') = 0 and pg_temp.base('fw09b') <= 3000 and pg_temp.base('fw09a') + pg_temp.base('fw09b') <= 5000,
  pg_temp.b('fw09a') || ' / ' || pg_temp.b('fw09b'));

-- W10 · ND en OTRA moneda unida a mano (decisión escrita directo: fe_nota_decidir lo frena, la cuenta no lo mira)
select pg_temp.fe('fw10', 615, 2, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw10', 's2', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dw10', 'mw10', 615, 2, 12000);
select pg_temp.fe('xw10', 715, 2, 'prueba-234a', pg_temp.tt(5), 4, 'nota_debito', moneda => 'USD');
insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, descontado, nota, por, rol)
select pg_temp.id('xw10'), 'prueba-234a', 'unir', pg_temp.id('fw10'), null, false, 'unida de prueba', owner_id, 'owner' from _c234;
select pg_temp.ok('W10 ND en USD unida a factura CRC: la base no queda 1996', pg_temp.base('fw10') = 0, pg_temp.b('fw10'));

-- W11 · crédito aplicado y después revertido, y otro aplicado: con uno vivo, 0 (pago_con_credito)
select pg_temp.fe('fw11', 616, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw11', 's1', 'prueba-234a', 13000, pg_temp.tt(4)); select pg_temp.foto('dw11', 'mw11', 616, 1, 13000);
select pg_temp.credito('cw11a', 's1', 'mw11', 1000);
update public.credit_applications set reversed = true where id = pg_temp.id('cw11a');
insert into _j234 select 'w11a', pg_temp.b('fw11');
select pg_temp.credito('cw11b', 's1', 'mw11', 500);
-- (ronda 5, lista blanca: el crédito revertido sigue existiendo → «credito_caja_previo»; el verificador esperaba 3000)
select pg_temp.ok('W11 crédito revertido → 0 credito_caja_previo; otro vivo → 0 pago_con_credito',
  (select v from _j234 where k = 'w11a') = '0|credito_caja_previo' and pg_temp.b('fw11') = '0|pago_con_credito', (select v from _j234 where k = 'w11a') || ' → ' || pg_temp.b('fw11'));
select pg_temp.borrar_credito('cw11a'); select pg_temp.borrar_credito('cw11b');

-- W12 · margen del proveedor alto (50 %): foto y pago muy por encima, conciliada; la base no pasa el pagado ni va negativa
select pg_temp.fe('fw12', 617, 2, 'prueba-234a', pg_temp.tt(3), 10000);
insert into public.proveedor_compras_config (supplier_id, location_id, margen_pct, margen_min) values (pg_temp.id('s2'), 'prueba-234a', 20, 3000)
  on conflict (supplier_id, location_id) do update set margen_pct = 20, margen_min = 3000;
select pg_temp.pago('mw12', 's2', 'prueba-234a', 12500, pg_temp.tt(4)); select pg_temp.foto('dw12', 'mw12', 617, 2, 12500);
select pg_temp.fe('nw12', 717, 2, 'prueba-234a', pg_temp.tt(8), 9800, 'nota_credito', pg_temp.clave(617), '01');
select pg_temp.ok('W12 margen alto + NC «anula» casi total: base <= 12500-(10000-9800)',
  pg_temp.base('fw12') <= 12300, pg_temp.b('fw12'));

-- W13 · pago de otro local (el del pago), factura del local a: 0 en todas las lecturas
select pg_temp.fe('fw13', 618, 1, 'prueba-234a', pg_temp.tt(3), 5000);
select pg_temp.pago('mw13', 's1', 'prueba-234b', 9000, pg_temp.tt(4)); select pg_temp.foto('dw13', 'mw13', 618, 1, 9000);
select pg_temp.ok('W13 pago del local b para factura del local a: 0 otro_local en a y en null',
  pg_temp.base_l('fw13', 'prueba-234a') = 0 and pg_temp.base('fw13') = 0, pg_temp.bl('fw13', 'prueba-234a') || ' / ' || pg_temp.b('fw13'));

-- W14 · NC unida, desunida («sin_factura» a mano) y unida otra vez: nunca cuenta dos veces
select pg_temp.aislar();
select pg_temp.fe('fw14', 619, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw14', 's1', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dw14', 'mw14', 619, 1, 10000);
select pg_temp.fe('nw14', 719, 1, 'prueba-234a', pg_temp.tt(8), 1500, 'nota_credito', pg_temp.clave(619), '02');
insert into _j234 select 'w14a', pg_temp.b('fw14');
insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, nota, por, rol)
select pg_temp.id('nw14'), 'prueba-234a', 'sin_factura', 'desunida de prueba', owner_id, 'owner' from _c234;
insert into _j234 select 'w14b', pg_temp.b('fw14');
select pg_temp.nota_dec_deshacer('nw14');
select pg_temp.ok('W14 NC unida 1500 → desunida a mano (0, nota_sin_unir) → otra vez 1500',
  (select v from _j234 where k = 'w14a') = '1500|-' and split_part((select v from _j234 where k = 'w14b'), '|', 1) = '0'
  and pg_temp.b('fw14') = '1500|-',
  (select v from _j234 where k = 'w14a') || ' → ' || (select v from _j234 where k = 'w14b') || ' → ' || pg_temp.b('fw14'));

-- W15 · I5: la lectura no escribe (contadores de filas de las tablas que lee, antes y después de llamar a fe_saldos)
create temp table _w15 on commit drop as
select relname, n_tup_ins + n_tup_upd + n_tup_del as m from pg_stat_xact_user_tables
 where relname in ('cash_movements', 'supplier_credits', 'credit_applications', 'fe_comprobantes', 'fe_cruces', 'documents',
                   'fe_nota_decisiones', 'fe_pago_grupos', 'fe_clasificaciones', 'fe_referencias');
select pg_temp.reg('w15', 'owner', null);
select pg_temp.ok('W15 fe_saldos no escribe en ninguna tabla que lee',
  not exists (select 1 from pg_stat_xact_user_tables s join _w15 w on w.relname = s.relname
               where s.n_tup_ins + s.n_tup_upd + s.n_tup_del <> w.m), null);

-- W17 · NC «sustituye» (código 05) en una factura cruzada a mano: 0 a mano (nota_por_decidir), no 2000
select pg_temp.fe('fw17', 621, 1, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw17', 's1', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dw17', 'mw17', 621, 1, 12000);
select pg_temp.elegir('fw17', 'dw17');
select pg_temp.fe('nw17', 721, 1, 'prueba-234a', pg_temp.tt(8), 5000, 'nota_credito', pg_temp.clave(621), '05');
select pg_temp.ok('W17 NC sustituye en factura cruzada a mano: 0 nota_por_decidir', pg_temp.b('fw17') = '0|nota_por_decidir', pg_temp.b('fw17'));

-- W19 · (sonda de equivalencia nc_cuenta_excede) NC que excede la factura: nc y bruto que devuelve la lectura
-- (ronda 6: proveedor propio con el margen por defecto; s1 tiene 20 %)
select pg_temp.sup('s73', 73);
select pg_temp.fe('fw19', 622, 73, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mw19', 's73', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dw19', 'mw19', 622, 73, 10000);
select pg_temp.fe('nw19', 722, 73, 'prueba-234a', pg_temp.tt(8), 12000, 'nota_credito', pg_temp.clave(622), '02');
select pg_temp.reg('w19', 'owner', null);
select pg_temp.ok('W19 sonda: NC excede → base 0; lista: ' || pg_temp.lista('w19', 'fw19'),
  pg_temp.base('fw19') = 0,
  (select string_agg((x ->> 'nc') || '/' || (x ->> 'bruto') || '/' || (x ->> 'motivo'), ',') from jsonb_array_elements(pg_temp.j('w19') -> 'facturas') x where x ->> 'factura_id' = pg_temp.id('fw19')::text));
-- 31 · (ronda 4, H5) NC que excede: la lectura no la cuenta en «nc» ni en «bruto» (no aparece como «a mano» inflada)
create function pg_temp.ncb(f text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c234), 'role', 'authenticated')::text, true);
  select trim_scale(b.nc)::text || '/' || trim_scale(b.bruto)::text into r
    from public._fe_saldo_base(null) b where b.factura_id = pg_temp.id(f);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(r, 'AUSENTE');
end $$;
grant execute on function pg_temp.ncb(text) to public;
select pg_temp.ok('31 NC que excede: nc 0 y bruto 0 en la lectura; fe_saldos no la lista',
  pg_temp.lista('w19', 'fw19') = 'AUSENTE' and pg_temp.ncb('fw19') = '0/0',
  pg_temp.lista('w19', 'fw19') || ' · nc/bruto ' || pg_temp.ncb('fw19'));
-- 32 · (ronda 4) motivos propios de H1–H4
select pg_temp.ok('32 motivos: W01 pago_compartido (local a) · W02/W03 nota_sin_unir_emisor · W04 credito_caja_previo · W10 nota_otra_moneda',
  pg_temp.bl('fw01a', 'prueba-234a') = '0|pago_compartido' and (select v from _j234 where k = 'w02m') = '0|nota_sin_unir_emisor' and (select v from _j234 where k = 'w03m') = '0|nota_sin_unir_emisor'
  and (select v from _j234 where k = 'w04m') = '0|credito_caja_previo' and pg_temp.b('fw10') = '0|nota_otra_moneda',
  pg_temp.bl('fw01a', 'prueba-234a') || ' / ' || (select v from _j234 where k = 'w02m') || ' / ' || (select v from _j234 where k = 'w03m') || ' / ' || (select v from _j234 where k = 'w04m') || ' / ' || pg_temp.b('fw10'));

-- 33 · (ronda 4) una ND unida a una factura ANTERIOR al corte (histórica) es de esa factura: no deja a mano las otras
-- facturas del emisor
select pg_temp.sup('s5', 5);
select pg_temp.fe('f33h', 380, 5, 'prueba-234a', pg_temp.tt(-3), 7000);
select pg_temp.fe('x33', 480, 5, 'prueba-234a', pg_temp.tt(6), 500, 'nota_debito', pg_temp.clave(380), '10');
select pg_temp.fe('f33', 381, 5, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m33', 's5', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('d33', 'm33', 381, 5, 11000);
select pg_temp.ok('33 ND unida a una factura histórica: no bloquea al emisor (1000)', pg_temp.b('f33') = '1000|-', pg_temp.b('f33'));

-- ══════════ CASOS DEL VERIFICADOR, ronda 5 (#470, Y01–Y13). Montos y locales ficticios. ══════════
select pg_temp.sup('s41', 41); select pg_temp.sup('s42', 42); select pg_temp.sup('s43', 43); select pg_temp.sup('s44', 44);
select pg_temp.sup('s45', 45); select pg_temp.sup('s46', 46); select pg_temp.sup('s47', 47); select pg_temp.sup('s48', 48);
select pg_temp.sup('s49', 49); select pg_temp.sup('s50', 50); select pg_temp.sup('s51', 51);

-- Y01 · NC que ANULA + la factura RE-EMITIDA (el flujo normal de Hacienda): F 10000 pagada 10000 por su foto; NC anula;
-- el proveedor re-emite F2 por 10000 (sin foto: la mercadería ya se pagó con P). Pagado de más real: 0.
select pg_temp.fe('fy01', 90001, 41, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my01', 's41', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dy01', 'my01', 90001, 41, 10000);
select pg_temp.fe('ny01', 90002, 41, 'prueba-234a', pg_temp.tt(5), 10000, 'nota_credito', pg_temp.clave(90001), '01');
select pg_temp.fe('fy01b', 90003, 41, 'prueba-234a', pg_temp.tt(5), 10000);
select pg_temp.ok('Y01 NC anula + re-emisión sin foto: base de F = 0 (real 0)', pg_temp.base('fy01') = 0,
  pg_temp.b('fy01') || ' / F2 ' || pg_temp.b('fy01b'));

-- Y02 · Crédito de Caja «sobrepago» SIN movimiento origen (en la pantalla es opcional), ya aplicado a otro pago del
-- mismo proveedor: el sobrepago de P ya se usó. Real pendiente: 0.
select pg_temp.fe('fy02', 90011, 42, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my02', 's42', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dy02', 'my02', 90011, 42, 10000);
select pg_temp.pago('my02b', 's42', 'prueba-234a', 5000, pg_temp.tt(6));
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, referencia, created_by)
select pg_temp.id('s42'), 'sobrepago', 2000, 0, 'CRC', current_date, 'pagué de más (ficticio)', 'TRF-0', owner_id from _c234;
insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by)
select (select id from public.supplier_credits where supplier_id = pg_temp.id('s42')), pg_temp.id('my02b'), 2000, owner_id from _c234;
select pg_temp.ok('Y02 sobrepago registrado en Caja sin origen y usado: base 0', pg_temp.base('fy02') = 0, pg_temp.b('fy02'));

-- Y03 · Crédito «sobrepago» CON origen P; P se reemplaza («cambiar pago», 200/206: alta del nuevo + borrado del viejo):
-- source_movement_id queda en NULL (on delete set null) y la foto pasa al pago nuevo. Real pendiente: 0.
select pg_temp.fe('fy03', 90021, 43, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my03', 's43', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dy03', 'my03', 90021, 43, 10000);
select pg_temp.credito_previo('cy03', 's43', 'my03', 2000);
insert into _j234 select 'y03a', pg_temp.b('fy03');
select pg_temp.pago('my03n', 's43', 'prueba-234a', 12000, pg_temp.tt(4));
update public.documents set linked_movement_id = pg_temp.id('my03n') where id = pg_temp.id('dy03');
delete from public.cash_movements where id = pg_temp.id('my03');
select pg_temp.ok('Y03 sobrepago con origen, pago reemplazado: sigue 0', pg_temp.base('fy03') = 0,
  'antes ' || (select v from _j234 where k = 'y03a') || ' / después ' || pg_temp.b('fy03') || ' / source ' ||
  coalesce((select source_movement_id::text from public.supplier_credits where id = pg_temp.id('cy03')), 'NULL'));

-- Y04 · Movimiento que NO es un pago (ingreso con proveedor) unido a la foto de la factura. Real pagado: 0.
select pg_temp.fe('fy04', 90031, 44, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my04', 's44', 'prueba-234a', 15000, pg_temp.tt(4)); select pg_temp.foto('dy04', 'my04', 90031, 44, 10000);
update public.cash_movements set movement_type = 'ingreso' where id = pg_temp.id('my04');
select pg_temp.ok('Y04 ingreso (no es pago) unido a la factura: base 0', pg_temp.base('fy04') = 0, pg_temp.b('fy04'));

-- Y05 · Pago parcial en DOS pagos con foto de la misma clave (6000 + 6000 sobre 10000): para revisar → 0. Real 2000.
select pg_temp.fe('fy05', 90041, 45, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my05a', 's45', 'prueba-234a', 6000, pg_temp.tt(4)); select pg_temp.foto('dy05a', 'my05a', 90041, 45, 6000);
select pg_temp.pago('my05b', 's45', 'prueba-234a', 6000, pg_temp.tt(5)); select pg_temp.foto('dy05b', 'my05b', 90041, 45, 6000);
select pg_temp.ok('Y05 dos pagos parciales por clave: base ≤ 2000', pg_temp.base('fy05') <= 2000, pg_temp.b('fy05'));

-- Y06 · Foto en P1 (3000) y grupo con P2 (13000) sobre la misma factura de 10000: real pagado de más 6000.
select pg_temp.fe('fy06', 90051, 46, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my06a', 's46', 'prueba-234a', 3000, pg_temp.tt(4)); select pg_temp.foto('dy06', 'my06a', 90051, 46, 3000);
select pg_temp.pago('my06b', 's46', 'prueba-234a', 13000, pg_temp.tt(5)); select pg_temp.agrupar('fy06', 'my06b');
select pg_temp.ok('Y06 foto + grupo con pagos distintos: base ≤ 6000', pg_temp.base('fy06') <= 6000, pg_temp.b('fy06'));

-- Y07 · Reclasificar a otro local y deshacer: vuelve a medir con el pago de su local (10000 sobre 9000 → 1000)
select pg_temp.fe('fy07', 90061, 47, 'prueba-234a', pg_temp.tt(3), 9000);
select pg_temp.pago('my07', 's47', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dy07', 'my07', 90061, 47, 9000);
select pg_temp.clasif('fy07', 'otro_local', 'prueba-234b');
insert into _j234 select 'y07a', pg_temp.b('fy07');
select pg_temp.clasif_deshacer('fy07');
select pg_temp.ok('Y07 otro local → 0; deshacer → 1000', (select v from _j234 where k = 'y07a') like '0|%' and pg_temp.base('fy07') = 1000,
  (select v from _j234 where k = 'y07a') || ' / ' || pg_temp.b('fy07'));

-- Y08 · Emisor con el vínculo al proveedor DESACTIVADO (sin proveedor) y pago del proveedor: 0
select pg_temp.fe('fy08', 90071, 48, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my08', 's48', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dy08', 'my08', 90071, 48, 10000);
update public.fe_emisor_proveedor set activo = false where cedula = pg_temp.ced(48);
select pg_temp.ok('Y08 emisor sin proveedor activo: 0', pg_temp.base('fy08') = 0, pg_temp.b('fy08'));

-- Y09 · NC recibida ANTES del corte unida a una factura posterior al corte: no cuenta (la base baja: lado seguro)
select pg_temp.fe('fy09', 90081, 49, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my09', 's49', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dy09', 'my09', 90081, 49, 10000);
select pg_temp.fe('ny09', 90082, 49, 'prueba-234a', pg_temp.tt(5), 2000, 'nota_credito', pg_temp.clave(90081), '02');
update public.fe_comprobantes set recibido_en = pg_temp.t() - interval '2 days' where id = pg_temp.id('ny09');
select pg_temp.ok('Y09 NC anterior al corte: base ≤ 2000', pg_temp.base('fy09') <= 2000, pg_temp.b('fy09'));

-- Y10 · Cruce deshecho y rehecho: elegir la foto (sin clave útil) a mano, descartar, deshacer el descarte y volver a
-- elegir: misma base que con un solo cruce (11000 sobre 10000 → 1000), nunca más
select pg_temp.fe('fy10', 90091, 50, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my10', 's50', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('dy10', 'my10', 90099, 50, 10000);
select pg_temp.elegir('fy10', 'dy10');
insert into _j234 select 'y10a', pg_temp.b('fy10');
update public.fe_cruces set vigente = false, reemplazado_en = now() where comprobante_id = pg_temp.id('fy10') and vigente;
select pg_temp.descartar('fy10');
insert into _j234 select 'y10b', pg_temp.b('fy10');
select pg_temp.descartar_deshacer('fy10'); select pg_temp.elegir('fy10', 'dy10');
select pg_temp.ok('Y10 cruce deshecho y rehecho: 1000 / 0 / 1000', (select v from _j234 where k = 'y10a') like '1000|%'
  and (select v from _j234 where k = 'y10b') like '0|%' and pg_temp.base('fy10') = 1000,
  (select v from _j234 where k = 'y10a') || ' / ' || (select v from _j234 where k = 'y10b') || ' / ' || pg_temp.b('fy10'));

-- Y11 · Crédito de Caja «nota_credito» con origen el pago (no «sobrepago»): también a mano
select pg_temp.fe('fy11', 90101, 51, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('my11', 's51', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dy11', 'my11', 90101, 51, 10000);
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, source_movement_id, created_by)
select pg_temp.id('s51'), 'nota_credito', 2000, 0, 'CRC', current_date, 'nc (ficticio)', pg_temp.id('my11'), owner_id from _c234;
select pg_temp.ok('Y11 crédito «nota_credito» nacido del pago: 0 credito_caja_previo', pg_temp.b('fy11') = '0|credito_caja_previo', pg_temp.b('fy11'));


-- Y13 · Factura SIN local (fe_comprobantes.location_id admite null) y pago del local a: «otro_local», 0
select pg_temp.fe('fy13', 90111, 52, 'prueba-234a', pg_temp.tt(3), 10000);
update public.fe_comprobantes set location_id = null, estado_parseo = 'receptor_distinto', motivo = 'receptor de prueba' where id = pg_temp.id('fy13');
select pg_temp.sup('s52', 52);
select pg_temp.pago('my13', 's52', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dy13', 'my13', 90111, 52, 10000);
select pg_temp.ok('Y13 factura sin local (receptor distinto): 0', pg_temp.base('fy13') = 0, pg_temp.b('fy13'));

-- Y12 · Invariante global de esta ronda: ninguna base supera su pagado neto ni es negativa
create function pg_temp.y12() returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c234), 'role', 'authenticated')::text, true);
  select count(*)::text into r from public._fe_saldo_base(null) b where b.base < 0 or b.base > coalesce(b.pagado_neto, 0);
  perform set_config('request.jwt.claims', '', true);
  return r;
end $$;
select pg_temp.ok('Y12 global: 0 ≤ base ≤ pagado neto', pg_temp.y12() = '0', pg_temp.y12());
-- 38 · (ronda 5, lista blanca) motivos de Y01–Y04 y Y06
select pg_temp.ok('38 motivos: Y01 nc_anula · Y02/Y03 credito_caja_previo · Y04 no_es_pago_mercaderia · Y06 foto_en_otro_pago',
  pg_temp.b('fy01') = '0|nc_anula' and pg_temp.b('fy02') = '0|credito_caja_previo' and pg_temp.b('fy03') = '0|credito_caja_previo'
  and pg_temp.b('fy04') = '0|no_es_pago_mercaderia' and pg_temp.b('fy06') = '0|foto_en_otro_pago',
  pg_temp.b('fy01') || ' / ' || pg_temp.b('fy02') || ' / ' || pg_temp.b('fy03') || ' / ' || pg_temp.b('fy04') || ' / ' || pg_temp.b('fy06'));
-- 34 · (ronda 5) NC con una referencia por clave y otra por un número libre (ilegible): cubre otra factura → «nc_repartida»
select pg_temp.sup('s61', 61);
select pg_temp.fe('f34', 92001, 61, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m34', 's61', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('d34', 'm34', 92001, 61, 10000);
select pg_temp.fe('n34', 92002, 61, 'prueba-234a', pg_temp.tt(5), 50, 'nota_credito', pg_temp.clave(92001), '02');
select pg_temp.ref('n34', 2, 'FAC-0007 (ilegible)');
select pg_temp.ok('34 NC con referencia por clave + número libre: 0 nc_repartida', pg_temp.b('f34') = '0|nc_repartida', pg_temp.b('f34'));
-- 36 · (ronda 5) una nota sin unir del emisor en OTRO local no deja a mano las facturas de este local
select pg_temp.sup('s62', 62);
select pg_temp.fe('f36', 92011, 62, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m36', 's62', 'prueba-234a', 10800, pg_temp.tt(4)); select pg_temp.foto('d36', 'm36', 92011, 62, 10000);
select pg_temp.fe('x36', 92012, 62, 'prueba-234b', pg_temp.tt(5), 300, 'nota_debito');
select pg_temp.ok('36 ND sin unir del emisor en otro local: 800 (este local sigue medible)', pg_temp.b('f36') = '800|-', pg_temp.b('f36'));
-- 37 · (ronda 5) una nota de OTRO emisor con el mismo consecutivo no «apunta» a la factura
select pg_temp.sup('s63', 63); select pg_temp.sup('s64', 64);
select pg_temp.fe('f37', 92021, 63, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m37', 's63', 'prueba-234a', 10700, pg_temp.tt(4)); select pg_temp.foto('d37', 'm37', 92021, 63, 10000);
select pg_temp.fe('f37o', 92022, 64, 'prueba-234a', pg_temp.tt(3), 4000);
select pg_temp.fe('x37', 92023, 64, 'prueba-234a', pg_temp.tt(5), 300, 'nota_debito', lpad('92021', 20, '0'), '10');
select pg_temp.ok('37 nota de otro emisor con el mismo consecutivo: 700 (no la nombra)', pg_temp.b('f37') = '700|-', pg_temp.b('f37'));
-- 39 · (ronda 5) ingreso de Caja con el proveedor y local de la factura en la ventana → «ingreso_proveedor»; en otro local no
select pg_temp.sup('s65', 65);
select pg_temp.fe('f39', 92031, 65, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m39', 's65', 'prueba-234a', 10600, pg_temp.tt(4)); select pg_temp.foto('d39', 'm39', 92031, 65, 10000);
select pg_temp.pago('i39b', 's65', 'prueba-234b', 600, pg_temp.tt(6));
update public.cash_movements set movement_type = 'ingreso' where id = pg_temp.id('i39b');
insert into _j234 select '39a', pg_temp.b('f39');
select pg_temp.pago('i39', 's65', 'prueba-234a', 600, pg_temp.tt(6));
update public.cash_movements set movement_type = 'ingreso' where id = pg_temp.id('i39');
select pg_temp.ok('39 ingreso del proveedor en otro local: 600 · en el mismo local: 0 ingreso_proveedor',
  (select v from _j234 where k = '39a') = '600|-' and pg_temp.b('f39') = '0|ingreso_proveedor',
  (select v from _j234 where k = '39a') || ' → ' || pg_temp.b('f39'));
-- 40 · (ronda 5) crédito de Caja del proveedor creado ANTES del pago y no aplicado a él: no lo deja a mano
select pg_temp.sup('s66', 66);
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, created_by, created_at)
select pg_temp.id('s66'), 'sobrepago', 900, 0, 'CRC', current_date - 40, 'crédito viejo (ficticio)', owner_id, pg_temp.tt(-10) from _c234;
select pg_temp.fe('f40', 92041, 66, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m40', 's66', 'prueba-234a', 10400, pg_temp.tt(4)); select pg_temp.foto('d40', 'm40', 92041, 66, 10000);
select pg_temp.ok('40 crédito del proveedor anterior al pago y sin aplicar: 400', pg_temp.b('f40') = '400|-', pg_temp.b('f40'));

-- 41 · (ronda 5) una NC del emisor sin unir (sin referencia) en el mismo local deja a mano sus facturas (no solo las ND)
select pg_temp.sup('s68', 68);
select pg_temp.fe('f41', 92061, 68, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m41', 's68', 'prueba-234a', 10500, pg_temp.tt(4)); select pg_temp.foto('d41', 'm41', 92061, 68, 10000);
insert into _j234 select '41a', pg_temp.b('f41');
select pg_temp.fe('n41', 92062, 68, 'prueba-234a', pg_temp.tt(5), 700, 'nota_credito');
select pg_temp.ok('41 NC del emisor sin unir: 500 → 0 nota_sin_unir_emisor',
  (select v from _j234 where k = '41a') = '500|-' and pg_temp.b('f41') = '0|nota_sin_unir_emisor',
  (select v from _j234 where k = '41a') || ' → ' || pg_temp.b('f41'));

-- 43 · (ronda 6) con el margen por defecto, una NC posterior al pago deja la foto de la factura en «montos distintos»:
-- no mide (a mano). Es la consecuencia de «solo conciliada»
select pg_temp.sup('s69', 69);
select pg_temp.fe('f43', 92071, 69, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m43', 's69', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('d43', 'm43', 92071, 69, 10000);
insert into _j234 select '43a', pg_temp.b('f43');
select pg_temp.fe('n43', 92072, 69, 'prueba-234a', pg_temp.tt(8), 3000, 'nota_credito', pg_temp.clave(92071), '02');
select pg_temp.ok('43 margen por defecto: sin NC 0 (medible) · NC 3000 posterior → 0 cruce_sin_confirmar (montos distintos)',
  (select v from _j234 where k = '43a') = '0|-' and pg_temp.b('f43') = '0|cruce_sin_confirmar',
  (select v from _j234 where k = '43a') || ' → ' || pg_temp.b('f43'));
-- 42 · (ronda 6–7) crédito de Caja nacido de ESTE pago pero con fecha ANTERIOR AL CORTE (cargado con otra fecha): lo frena el
-- origen (cp), no la fecha
select pg_temp.sup('s70', 70);
select pg_temp.fe('f42', 92081, 70, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m42', 's70', 'prueba-234a', 10600, pg_temp.tt(4)); select pg_temp.foto('d42', 'm42', 92081, 70, 10000);
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, source_movement_id, created_by, created_at)
select pg_temp.id('s70'), 'sobrepago', 600, 0, 'CRC', current_date, 'fecha vieja (ficticio)', pg_temp.id('m42'), owner_id, pg_temp.tt(-1) from _c234;
select pg_temp.ok('42 crédito nacido del pago con fecha anterior: 0 credito_caja_previo', pg_temp.b('f42') = '0|credito_caja_previo', pg_temp.b('f42'));
-- 44 · (ronda 6) pago con fecha FUTURA (reloj del teléfono adelantado) sin crédito: duda de fecha → 0
select pg_temp.sup('s71', 71);
select pg_temp.fe('f44', 92091, 71, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m44', 's71', 'prueba-234a', 10600, now() + interval '1 day'); select pg_temp.foto('d44', 'm44', 92091, 71, 10000);
select pg_temp.ok('44 pago con fecha futura: 0 fecha_dudosa', pg_temp.b('f44') = '0|fecha_dudosa', pg_temp.b('f44'));

-- ══════════ CASOS DEL VERIFICADOR, ronda 6 (#470, Z01–Z21). Montos y locales ficticios. ══════════
select pg_temp.sup('s81', 81); select pg_temp.sup('s82', 82); select pg_temp.sup('s83', 83); select pg_temp.sup('s84', 84);
select pg_temp.sup('s85', 85); select pg_temp.sup('s86', 86); select pg_temp.sup('s87', 87); select pg_temp.sup('s88', 88);
select pg_temp.sup('s89', 89); select pg_temp.sup('s90', 90); select pg_temp.sup('s91', 91); select pg_temp.sup('s92', 92);
select pg_temp.sup('s93', 93); select pg_temp.sup('s94', 94);

-- Z01 · «Cambiar pago» (reemplazar_pago_caja 200/206) DESPUÉS de registrar el sobrepago en Caja: F 10000, P1 12000,
-- crédito «sobrepago» 2000 con origen P1 (ahora). Se reemplaza P1 por P2 12000: el alta nueva lleva created_at = now()
-- del reemplazo (posterior al crédito) y el origen queda NULL. Real pendiente: 0 (el sobrepago ya es crédito en Caja).
select pg_temp.fe('fz01', 95001, 81, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz01', 's81', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz01', 'mz01', 95001, 81, 10000);
select pg_temp.credito_previo('cz01', 's81', 'mz01', 2000);
select pg_temp.pago('mz01n', 's81', 'prueba-234a', 12000, now() + interval '1 minute');
update public.documents set linked_movement_id = pg_temp.id('mz01n') where id = pg_temp.id('dz01');
delete from public.cash_movements where id = pg_temp.id('mz01');
select pg_temp.ok('Z01 sobrepago en Caja y después «cambiar pago»: base 0', pg_temp.base('fz01') = 0,
  pg_temp.b('fz01') || ' / source ' || coalesce((select source_movement_id::text from public.supplier_credits where id = pg_temp.id('cz01')), 'NULL'));

-- Z02 · Igual, crédito SIN origen (la pantalla lo deja opcional) y después «cambiar pago». Real pendiente: 0.
select pg_temp.fe('fz02', 95011, 82, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz02', 's82', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz02', 'mz02', 95011, 82, 10000);
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, created_by)
select pg_temp.id('s82'), 'sobrepago', 2000, 0, 'CRC', current_date, 'pagué de más (ficticio)', owner_id from _c234;
select pg_temp.pago('mz02n', 's82', 'prueba-234a', 12000, now() + interval '1 minute');
update public.documents set linked_movement_id = pg_temp.id('mz02n') where id = pg_temp.id('dz02');
delete from public.cash_movements where id = pg_temp.id('mz02');
select pg_temp.ok('Z02 sobrepago sin origen y después «cambiar pago»: base 0', pg_temp.base('fz02') = 0, pg_temp.b('fz02'));

-- Z03 · Factura con total NULL (la columna lo permite) y foto por clave: no se sabe cuánto se debía → 0.
select pg_temp.fe('fz03', 95021, 83, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz03', 's83', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dz03', 'mz03', 95021, 83, 10000);
update public.fe_comprobantes set total_comprobante = null where id = pg_temp.id('fz03');
select pg_temp.ok('Z03 factura con total NULL: base 0 (o ausente)', coalesce(pg_temp.base('fz03'), 0) = 0, pg_temp.b('fz03'));

-- Z04 · ND unida con total NULL: F 10000 pagada 12000; la ND sube lo debido en un monto desconocido → 0.
select pg_temp.fe('fz04', 95031, 84, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz04', 's84', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz04', 'mz04', 95031, 84, 10000);
select pg_temp.fe('nz04', 95032, 84, 'prueba-234a', pg_temp.tt(5), 1500, 'nota_debito', pg_temp.clave(95031), '10');
update public.fe_comprobantes set total_comprobante = null where id = pg_temp.id('nz04');
select pg_temp.ok('Z04 ND unida con total NULL: base 0', pg_temp.base('fz04') = 0, pg_temp.b('fz04'));

-- Z05 · Estado del pago con mayúscula / espacio («Aprobado», «aprobado »): no es «aprobado» → 0.
select pg_temp.fe('fz05', 95041, 85, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz05', 's85', 'prueba-234a', 12000, pg_temp.tt(4), 'rechazado'); select pg_temp.foto('dz05', 'mz05', 95041, 85, 10000);
select pg_temp.fe('fz05b', 95042, 85, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz05b', 's85', 'prueba-234a', 12000, pg_temp.tt(4), 'pendiente'); select pg_temp.foto('dz05b', 'mz05b', 95042, 85, 10000);
select pg_temp.ok('Z05 pago rechazado / pendiente (el CHECK impide «Aprobado»): base 0', pg_temp.base('fz05') = 0 and pg_temp.base('fz05b') = 0,
  pg_temp.b('fz05') || ' / ' || pg_temp.b('fz05b'));

-- Z06 · Moneda de la factura en minúscula «crc» (pago CRC): no es 'CRC' → 0 (lado seguro).
select pg_temp.fe('fz06', 95051, 86, 'prueba-234a', pg_temp.tt(3), 20, moneda => 'USD');
select pg_temp.pago('mz06', 's86', 'prueba-234a', 30, pg_temp.tt(4)); select pg_temp.foto('dz06', 'mz06', 95051, 86, 20);
update public.cash_movements set currency = 'USD', amount_usd = 30 where id = pg_temp.id('mz06');
select pg_temp.ok('Z06 factura y pago en USD (el CHECK impide «crc»): base 0 (solo colones)', coalesce(pg_temp.base('fz06'), 0) = 0, pg_temp.b('fz06'));

-- Z07 · Ingreso del proveedor en el local creado JUSTO en el corte (límite >=) → 0.
select pg_temp.fe('fz07', 95061, 87, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz07', 's87', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz07', 'mz07', 95061, 87, 10000);
select pg_temp.pago('iz07', 's87', 'prueba-234a', 2000, public.fe_corte_historico());
update public.cash_movements set movement_type = 'ingreso' where id = pg_temp.id('iz07');
select pg_temp.ok('Z07 ingreso del proveedor exactamente en el corte: base 0', pg_temp.base('fz07') = 0, pg_temp.b('fz07'));

-- Z08 · Crédito de Caja del proveedor creado EXACTAMENTE en el instante del pago (límite >=) → 0.
select pg_temp.fe('fz08', 95071, 88, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz08', 's88', 'prueba-234a', 12000, now()); select pg_temp.foto('dz08', 'mz08', 95071, 88, 10000);
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, created_by)
select pg_temp.id('s88'), 'sobrepago', 2000, 0, 'CRC', current_date, 'mismo instante (ficticio)', owner_id from _c234;
select pg_temp.ok('Z08 crédito de Caja en el mismo instante del pago: base 0', pg_temp.base('fz08') = 0, pg_temp.b('fz08'));

-- Z09 · Pago en USD (currency) con amount_crc lleno, factura en CRC → 0.
select pg_temp.fe('fz09', 95081, 89, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz09', 's89', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz09', 'mz09', 95081, 89, 10000);
update public.cash_movements set currency = 'USD', amount_usd = 24 where id = pg_temp.id('mz09');
select pg_temp.ok('Z09 pago en USD sobre factura CRC: base 0', pg_temp.base('fz09') = 0, pg_temp.b('fz09'));

-- Z10 · Crédito de Caja del proveedor creado ANTES del pago y aplicado a OTRO pago: no es de este sobrepago → medible
-- (control de que la lista blanca no es «todo 0»): F 10000 pagada 11000 → 1000.
select pg_temp.fe('fz10', 95091, 90, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz10b', 's90', 'prueba-234a', 5000, pg_temp.tt(2));
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, created_by, created_at)
select pg_temp.id('s90'), 'nota_credito', 500, 0, 'CRC', current_date, 'viejo (ficticio)', owner_id, pg_temp.tt(1) from _c234;
select pg_temp.pago('mz10', 's90', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('dz10', 'mz10', 95091, 90, 10000);
-- (ronda 7: cualquier crédito de Caja del proveedor DESDE EL CORTE manda la factura a mano; el verificador esperaba 1000)
select pg_temp.ok('Z10 crédito del proveedor después del corte (antes del pago): 0 credito_caja_previo', pg_temp.b('fz10') = '0|credito_caja_previo', pg_temp.b('fz10'));

-- Z11 · Aplicación de crédito REVERTIDA sobre el pago + otra viva de 0 colones: 0 ≠ 0 no cuenta; medible = 2000 −…
-- (la viva de 0 no cambia lo pagado). Control: base ≤ pagado − factura.
select pg_temp.fe('fz11', 95101, 91, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz11', 's91', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz11', 'mz11', 95101, 91, 10000);
select pg_temp.credito('az11', 's91', 'mz11', 1500);
update public.credit_applications set reversed = true where id = pg_temp.id('az11');
select pg_temp.ok('Z11 aplicación revertida: base ≤ 2000 y crédito del proveedor lo frena (0)', pg_temp.base('fz11') = 0, pg_temp.b('fz11'));

-- Z12 · Foto de F en un documento de VARIAS facturas unido a OTRO pago, con la clave con espacios dentro del arreglo → 0.
select pg_temp.fe('fz12', 95111, 92, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz12', 's92', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz12', 'mz12', 95111, 92, 10000);
select pg_temp.pago('mz12b', 's92', 'prueba-234a', 4000, pg_temp.tt(5));
insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
select 'prueba-234/dz12b.jpg', md5('foto-234-dz12b'), null, 'factura',
       jsonb_build_object('documentos', jsonb_build_array(
         jsonb_build_object('tipo', 'factura', 'clave_fe', '  ' || pg_temp.clave(95111) || ' ', 'moneda', 'CRC', 'total', 4000),
         jsonb_build_object('tipo', 'factura', 'clave_fe', pg_temp.clave(95119), 'moneda', 'CRC', 'total', 1))),
       'procesado', pg_temp.id('mz12b'), now();
select pg_temp.ok('Z12 clave con espacios en una foto de varias, en otro pago: base 0', pg_temp.base('fz12') = 0, pg_temp.b('fz12'));

-- Z13 · NC «ajuste» decidida a mano como «unir» con efecto y DESPUÉS marcada «ya lo descontaron» en otra decisión:
-- la NC no cuenta → base = pagado − factura (lado seguro). F 10000, NC 2000, pagado 10000 → 0.
select pg_temp.fe('fz13', 95121, 93, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz13', 's93', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dz13', 'mz13', 95121, 93, 10000);
select pg_temp.fe('nz13', 95122, 93, 'prueba-234a', pg_temp.tt(5), 2000, 'nota_credito', pg_temp.clave(95121), '02');
insert into _j234 select 'z13a', pg_temp.b('fz13');
select pg_temp.nota_dec('nz13', 'unir', 'fz13', true);
select pg_temp.ok('Z13 NC unida y «descontada»: base ≤ 2000 antes y 0 después',
  nullif(split_part((select v from _j234 where k = 'z13a'), '|', 1), 'AUSENTE')::numeric <= 2000 and pg_temp.base('fz13') = 0,
  'antes ' || (select v from _j234 where k = 'z13a') || ' / después ' || pg_temp.b('fz13'));

-- Z14 · Pago rechazado y vuelto a aprobar (status) + foto en un SEGUNDO pago pendiente: la foto en otro pago frena → 0.
select pg_temp.fe('fz14', 95131, 94, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz14', 's94', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz14', 'mz14', 95131, 94, 10000);
select pg_temp.pago('mz14b', 's94', 'prueba-234a', 10000, pg_temp.tt(5), 'pendiente'); select pg_temp.foto('dz14b', 'mz14b', 95131, 94, 10000);
select pg_temp.ok('Z14 segunda foto en un pago PENDIENTE: base 0', pg_temp.base('fz14') = 0, pg_temp.b('fz14'));

-- Z15 · Reloj del teléfono ADELANTADO (createCashMovement manda created_at del cliente): pago P con created_at +1 día;
-- el cajero registra el sobrepago con origen P (created_at del servidor, «antes» que P). Real pendiente: 0.
select pg_temp.sup('s95', 95); select pg_temp.sup('s96', 96); select pg_temp.sup('s97', 97);
select pg_temp.fe('fz15', 95141, 95, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz15', 's95', 'prueba-234a', 12000, now() + interval '1 day'); select pg_temp.foto('dz15', 'mz15', 95141, 95, 10000);
select pg_temp.credito_previo('cz15', 's95', 'mz15', 2000);
select pg_temp.ok('Z15 reloj adelantado + sobrepago con origen: base 0', pg_temp.base('fz15') = 0, pg_temp.b('fz15'));

-- Z16 · Igual, sobrepago SIN origen. Real pendiente: 0.
select pg_temp.fe('fz16', 95151, 96, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz16', 's96', 'prueba-234a', 12000, now() + interval '1 day'); select pg_temp.foto('dz16', 'mz16', 95151, 96, 10000);
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, created_by)
select pg_temp.id('s96'), 'sobrepago', 2000, 0, 'CRC', current_date, 'pagué de más (ficticio)', owner_id from _c234;
select pg_temp.ok('Z16 reloj adelantado + sobrepago sin origen: base 0', pg_temp.base('fz16') = 0, pg_temp.b('fz16'));

-- Z17 · Foto SIN clave (regla 2: cédula+total+fecha) en P que el cruce da a F1, y la MISMA foto elegida a mano para F2:
-- P cubre dos facturas → ninguna mide.
select pg_temp.fe('fz17', 95161, 97, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.fe('fz17b', 95162, 97, 'prueba-234a', pg_temp.tt(3), 4000);
select pg_temp.pago('mz17', 's97', 'prueba-234a', 12000, pg_temp.tt(4));
-- (sin \gset: el bloque de staging no tiene psql)
with d as (insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
select 'prueba-234/dz17.jpg', md5('foto-234-dz17'), null, 'factura', jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(97), 'moneda', 'CRC', 'total', 10000, 'fecha', pg_temp.d(17)),
       'procesado', pg_temp.id('mz17'), pg_temp.tt(3) returning id)
insert into _id234 select 'dz17', id from d;
insert into _j234 select 'z17a', pg_temp.b('fz17') || ' / ' || pg_temp.b('fz17b');
select pg_temp.elegir('fz17b', 'dz17');
select pg_temp.ok('Z17 foto sin clave por regla 2 + la misma elegida para otra: ninguna > 0', coalesce(pg_temp.base('fz17'),0) = 0 and coalesce(pg_temp.base('fz17b'),0) = 0,
  'antes ' || (select v from _j234 where k = 'z17a') || ' / después ' || pg_temp.b('fz17') || ' / ' || pg_temp.b('fz17b'));

-- Z18 · NC de OTRO emisor (B) unida a mano a la factura de A (212 lo permite: «el emisor puede ser otro»): F 10000 de A,
-- pagada 10000 a A; NC 3000 de B. Lo pagado de más a A: 0.
select pg_temp.sup('s98', 98); select pg_temp.sup('s99', 99);
select pg_temp.fe('fz18', 95171, 98, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz18', 's98', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dz18', 'mz18', 95171, 98, 10000);
select pg_temp.fe('nz18', 95172, 99, 'prueba-234a', pg_temp.tt(5), 3000, 'nota_credito', null, '02');
insert into _j234 select 'z18a', pg_temp.b('fz18');
select pg_temp.nota_dec('nz18', 'unir', 'fz18');
select pg_temp.ok('Z18 NC de otro emisor unida a mano: base 0', pg_temp.base('fz18') = 0,
  'antes ' || (select v from _j234 where k = 'z18a') || ' / después ' || pg_temp.b('fz18'));

-- Z19 · F con su foto en P1 ELEGIDA a mano (gana sobre la ambigüedad) y además nombrada dentro de una foto de VARIAS
-- facturas unida a P2: una foto de F está en otro pago → 0.
select pg_temp.sup('s76', 76);
select pg_temp.fe('fz19', 95181, 76, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.fe('fz19x', 95189, 76, 'prueba-234a', pg_temp.tt(3), 1);
select pg_temp.pago('mz19', 's76', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dz19', 'mz19', 95181, 76, 10000);
select pg_temp.pago('mz19b', 's76', 'prueba-234a', 3000, pg_temp.tt(5)); select pg_temp.foto('dz19b', 'mz19b', 95189, 76, 1, 95181);
select pg_temp.elegir('fz19', 'dz19');
select pg_temp.ok('Z19 elegida en P1 y nombrada en una foto de varias en P2: base 0', pg_temp.base('fz19') = 0, pg_temp.b('fz19'));

-- Z20 · F agrupada al pago P1 (sin foto en P1) y una foto SIN clave unida a P2 elegida a mano para F → 0.
select pg_temp.sup('s77', 77);
select pg_temp.fe('fz20', 95191, 77, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz20', 's77', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.agrupar('fz20', 'mz20');
select pg_temp.pago('mz20b', 's77', 'prueba-234a', 5000, pg_temp.tt(5));
with d as (insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
select 'prueba-234/dz20.jpg', md5('foto-234-dz20'), null, 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', 5000),
       'procesado', pg_temp.id('mz20b'), pg_temp.tt(5) returning id)
insert into _id234 select 'dz20', id from d;
select pg_temp.elegir('fz20', 'dz20');
select pg_temp.ok('Z20 agrupada a P1 + foto elegida en P2: base 0', pg_temp.base('fz20') = 0, pg_temp.b('fz20'));

-- Z21 · NC parcial (3000, código 02) unida por referencia y decidida a mano con efecto «anula»: la factura no queda
-- «anulada_nc» en el cruce, pero la NC dice anular → a mano (0). F 10000 pagada 10000.
select pg_temp.sup('s78', 78);
select pg_temp.fe('fz21', 95201, 78, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mz21', 's78', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dz21', 'mz21', 95201, 78, 10000);
select pg_temp.fe('nz21', 95202, 78, 'prueba-234a', pg_temp.tt(5), 3000, 'nota_credito', pg_temp.clave(95201), '02');
select pg_temp.nota_dec('nz21', 'efecto', null, false, 'anula');
select pg_temp.ok('Z21 NC parcial con efecto «anula» a mano: base 0', pg_temp.base('fz21') = 0, pg_temp.b('fz21'));
-- 45 · (ronda 6) motivos propios: Z04 total_nulo · Z17 montos distintos → cruce_sin_confirmar · Z15/Z16 pago con fecha
-- futura → fecha_dudosa (Z01/Z02 también: su pago nuevo tiene fecha posterior a now() dentro de la transacción)
select pg_temp.ok('45 motivos ronda 6: Z04 total_nulo · Z17 cruce_sin_confirmar · Z15/Z16 fecha_dudosa',
  pg_temp.b('fz04') = '0|total_nulo' and pg_temp.b('fz17b') = '0|cruce_sin_confirmar'
  and pg_temp.b('fz15') = '0|fecha_dudosa' and pg_temp.b('fz16') = '0|fecha_dudosa',
  pg_temp.b('fz04') || ' / ' || pg_temp.b('fz17b') || ' / ' || pg_temp.b('fz15') || ' / ' || pg_temp.b('fz16'));
-- 46 · (ronda 6) «cambiar pago» después del sobrepago: el crédito (sin origen) es ANTERIOR al pago nuevo pero posterior a
-- la emisión de la factura → se compara desde least(pago, emisión) → 0 credito_caja_previo
select pg_temp.sup('s74', 74);
select pg_temp.fe('f46', 92101, 74, 'prueba-234a', pg_temp.tt(3), 10000);
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, created_by, created_at)
select pg_temp.id('s74'), 'sobrepago', 700, 0, 'CRC', current_date, 'antes del pago nuevo (ficticio)', owner_id, now() - interval '1 hour' from _c234;
select pg_temp.pago('m46', 's74', 'prueba-234a', 10700, now()); select pg_temp.foto('d46', 'm46', 92101, 74, 10000);
select pg_temp.ok('46 crédito entre la emisión y el pago nuevo: 0 credito_caja_previo', pg_temp.b('f46') = '0|credito_caja_previo', pg_temp.b('f46'));
-- 47 · (ronda 6) nota de OTRO emisor unida a mano (dentro del margen, la foto calza): 0 nota_otro_emisor
select pg_temp.sup('s75', 75); select pg_temp.sup('s79', 79);
select pg_temp.fe('f47', 92111, 75, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m47', 's75', 'prueba-234a', 10600, pg_temp.tt(4)); select pg_temp.foto('d47', 'm47', 92111, 75, 10000);
select pg_temp.fe('n47', 92112, 79, 'prueba-234a', pg_temp.tt(5), 50, 'nota_credito', null, '02');
select pg_temp.nota_dec('n47', 'unir', 'f47');
select pg_temp.ok('47 NC de otro emisor unida a mano: 0 nota_otro_emisor', pg_temp.b('f47') = '0|nota_otro_emisor', pg_temp.b('f47'));
-- 48 · (ronda 6) factura con total NULL y foto en 0 (el cruce la da por conciliada): 0 total_nulo
select pg_temp.sup('s80', 80);
select pg_temp.fe('f48', 92121, 80, 'prueba-234a', pg_temp.tt(3), 10000);
update public.fe_comprobantes set total_comprobante = null where id = pg_temp.id('f48');
select pg_temp.pago('m48', 's80', 'prueba-234a', 500, pg_temp.tt(4)); select pg_temp.foto('d48', 'm48', 92121, 80, 0);
select pg_temp.ok('48 factura sin total (foto 0, conciliada): 0 total_nulo', pg_temp.b('f48') = '0|total_nulo', pg_temp.b('f48'));

-- 49 · (ronda 6) crédito de Caja creado EXACTAMENTE en lo primero entre pago y emisión (pago antes de la emisión): cuenta (>=)
select pg_temp.sup('s53', 53);
select pg_temp.fe('f49', 92131, 53, 'prueba-234a', pg_temp.tt(5), 10000);
select pg_temp.pago('m49', 's53', 'prueba-234a', 10600, pg_temp.tt(4)); select pg_temp.foto('d49', 'm49', 92131, 53, 10000);
insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, created_by, created_at)
select pg_temp.id('s53'), 'sobrepago', 600, 0, 'CRC', current_date, 'mismo instante (ficticio)', owner_id, pg_temp.tt(4) from _c234;
select pg_temp.ok('49 crédito en el mismo instante que el pago (anterior a la emisión): 0 credito_caja_previo', pg_temp.b('f49') = '0|credito_caja_previo', pg_temp.b('f49'));
-- 50 · (ronda 6) el pago es un egreso OPERATIVO (no de mercadería): 0 no_es_pago_mercaderia
select pg_temp.sup('s54', 54);
select pg_temp.fe('f50', 92141, 54, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m50', 's54', 'prueba-234a', 10600, pg_temp.tt(4)); select pg_temp.foto('d50', 'm50', 92141, 54, 10000);
update public.cash_movements set movement_type = 'egreso_operativo' where id = pg_temp.id('m50');
select pg_temp.ok('50 egreso operativo como pago: 0 no_es_pago_mercaderia', pg_temp.b('f50') = '0|no_es_pago_mercaderia', pg_temp.b('f50'));
-- 51 · (ronda 6) factura agrupada al pago P1 y una foto SIN clave (que calza) elegida a mano en P2: foto en otro pago
select pg_temp.sup('s55', 55);
select pg_temp.fe('f51', 92151, 55, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m51', 's55', 'prueba-234a', 10600, pg_temp.tt(4)); select pg_temp.agrupar('f51', 'm51');
select pg_temp.pago('m51b', 's55', 'prueba-234a', 10000, pg_temp.tt(5));
with d as (insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
select 'prueba-234/d51.jpg', md5('foto-234-d51'), null, 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', 10000),
       'procesado', pg_temp.id('m51b'), pg_temp.tt(5) returning id)
insert into _id234 select 'd51', id from d;
select pg_temp.elegir('f51', 'd51');
select pg_temp.ok('51 agrupada a P1 + foto que calza elegida en P2: 0 foto_en_otro_pago', pg_temp.b('f51') = '0|foto_en_otro_pago', pg_temp.b('f51'));

-- ══════════ CASOS DEL VERIFICADOR, ronda 7 (#470, R01–R18). Datos ficticios. (emisores 41–44 del verificador → 21–24: los usa Y) ══════════
create function pg_temp.foto_sin_clave(k text, mov text, emisor integer, total numeric, creado timestamptz) returns void language plpgsql as $$
declare i uuid;
begin
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-234/' || k || '.jpg', md5('foto-r6-' || k), null, 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(emisor), 'moneda', 'CRC', 'total', total),
          'procesado', pg_temp.id(mov), creado)
  returning id into i;
  insert into _id234 values (k, i) on conflict on constraint _id234_pkey do update set id = excluded.id;
end $$;
create function pg_temp.cred(sup text, monto numeric, creado timestamptz, mov text default null) returns void language sql as $$
  insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, source_movement_id, created_by, created_at)
  select pg_temp.id(sup), 'sobrepago', monto, 0, 'CRC', current_date, 'r6 ficticio', case when mov is null then null else pg_temp.id(mov) end, owner_id, creado from _c234 $$;
grant execute on all functions in schema pg_temp to public;
select pg_temp.sup('r01', 30); select pg_temp.sup('r02', 31); select pg_temp.sup('r03', 32); select pg_temp.sup('r04', 33);
select pg_temp.sup('r05', 34); select pg_temp.sup('r06', 35); select pg_temp.sup('r07', 36); select pg_temp.sup('r08', 37);
select pg_temp.sup('r09', 38); select pg_temp.sup('r10', 39); select pg_temp.sup('r12', 40); select pg_temp.sup('r14', 21);
select pg_temp.sup('r16', 22); select pg_temp.sup('r17', 23); select pg_temp.sup('r18', 24);

-- R01 · pago P1 12000 (día 4), sobrepago 2000 con origen P1 (día 4), la FE se EMITE el día 6 (foto sin clave, regla 2),
-- y después «cambiar pago» (P2 12000, hoy; la foto vieja se borra con el pago y va una nueva). Real pendiente: 0.
select pg_temp.pago('mr01', 'r01', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto_sin_clave('dr01', 'mr01', 30, 10000, pg_temp.tt(4));
select pg_temp.cred('r01', 2000, pg_temp.tt(4) + interval '5 minutes', 'mr01');
select pg_temp.fe('fr01', 97001, 30, 'prueba-234a', pg_temp.tt(6), 10000);
insert into _j234 select 'r01a', pg_temp.b('fr01');
select pg_temp.pago('mr01n', 'r01', 'prueba-234a', 12000, now() - interval '1 minute');
delete from public.documents where id = pg_temp.id('dr01'); delete from public.cash_movements where id = pg_temp.id('mr01');
select pg_temp.foto_sin_clave('dr01n', 'mr01n', 30, 10000, now() - interval '1 minute');
select pg_temp.ok('R01 emisión después del pago + sobrepago con origen + «cambiar pago»: base 0', pg_temp.base('fr01') = 0,
  (select v from _j234 where k = 'r01a') || ' → ' || pg_temp.b('fr01'));
-- R02 · igual, crédito sin origen
select pg_temp.pago('mr02', 'r02', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto_sin_clave('dr02', 'mr02', 31, 10000, pg_temp.tt(4));
select pg_temp.cred('r02', 2000, pg_temp.tt(4) + interval '5 minutes');
select pg_temp.fe('fr02', 97002, 31, 'prueba-234a', pg_temp.tt(6), 10000);
insert into _j234 select 'r02a', pg_temp.b('fr02');
select pg_temp.pago('mr02n', 'r02', 'prueba-234a', 12000, now() - interval '1 minute');
delete from public.documents where id = pg_temp.id('dr02'); delete from public.cash_movements where id = pg_temp.id('mr02');
select pg_temp.foto_sin_clave('dr02n', 'mr02n', 31, 10000, now() - interval '1 minute');
select pg_temp.ok('R02 emisión después del pago + sobrepago sin origen + «cambiar pago»: base 0', pg_temp.base('fr02') = 0,
  (select v from _j234 where k = 'r02a') || ' → ' || pg_temp.b('fr02'));
-- R03 · el crédito «me deben 2000» (sin origen) se registra 2 minutos ANTES del pago; la FE llega 2 días después
select pg_temp.cred('r03', 2000, pg_temp.tt(4) - interval '2 minutes');
select pg_temp.pago('mr03', 'r03', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto_sin_clave('dr03', 'mr03', 32, 10000, pg_temp.tt(4));
select pg_temp.fe('fr03', 97003, 32, 'prueba-234a', pg_temp.tt(6), 10000);
select pg_temp.ok('R03 crédito sin origen minutos antes del pago, FE posterior: base 0', pg_temp.base('fr03') = 0, pg_temp.b('fr03'));
-- R04 · reloj del teléfono +2 h (ya pasado): pago con created_at día 4 12:00, sobrepago sin origen día 4 10:05; FE día 6
select pg_temp.pago('mr04', 'r04', 'prueba-234a', 12000, pg_temp.tt(4) + interval '2 hours'); select pg_temp.foto_sin_clave('dr04', 'mr04', 33, 10000, pg_temp.tt(4));
select pg_temp.cred('r04', 2000, pg_temp.tt(4) + interval '5 minutes');
select pg_temp.fe('fr04', 97004, 33, 'prueba-234a', pg_temp.tt(6), 10000);
select pg_temp.ok('R04 reloj adelantado 2 h (ya pasado) + sobrepago sin origen, FE posterior: base 0', pg_temp.base('fr04') = 0, pg_temp.b('fr04'));
-- R05 · (observación) pago tecleado 100000; foto y factura 10000
select pg_temp.fe('fr05', 97005, 34, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr05', 'r05', 'prueba-234a', 100000, pg_temp.tt(4)); select pg_temp.foto('dr05', 'mr05', 97005, 34, 10000);
select pg_temp.ok('R05 INFO pago 100000 con foto de 10000: base = pago − factura (la foto no se compara con el pago)', true, pg_temp.b('fr05'));
-- R06 · (observación) el proveedor devuelve el vuelto 2000 como ingreso SIN proveedor
select pg_temp.fe('fr06', 97006, 35, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr06', 'r06', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dr06', 'mr06', 97006, 35, 10000);
insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
select owner_id, 'ingreso', 2000, 'vuelto r6', 'aprobado', 'prueba-234a', null, pg_temp.tt(4) from _c234;
select pg_temp.ok('R06 INFO vuelto como ingreso sin proveedor', true, pg_temp.b('fr06'));
-- R07 · (observación) vuelto como ingreso del proveedor en OTRO local
select pg_temp.fe('fr07', 97007, 36, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr07', 'r07', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dr07', 'mr07', 97007, 36, 10000);
insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
select owner_id, 'ingreso', 2000, 'vuelto r6', 'aprobado', 'prueba-234b', pg_temp.id('r07'), pg_temp.tt(4) from _c234;
select pg_temp.ok('R07 INFO vuelto como ingreso del proveedor en otro local', true, pg_temp.b('fr07'));
-- R08 · pagada dos veces (dos pagos con foto de la misma factura): ninguna base (lado seguro)
select pg_temp.fe('fr08', 97008, 37, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr08', 'r08', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dr08', 'mr08', 97008, 37, 10000);
select pg_temp.pago('mr08b', 'r08', 'prueba-234a', 10000, pg_temp.tt(5)); select pg_temp.foto('dr08b', 'mr08b', 97008, 37, 10000);
select pg_temp.ok('R08 pagada dos veces: 0 (a mano)', pg_temp.base('fr08') = 0, pg_temp.b('fr08'));
-- R09 · foto y grupo de la MISMA factura al mismo pago: n_fact 2 → 0 (lado seguro, sin doble base)
select pg_temp.fe('fr09', 97009, 38, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr09', 'r09', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dr09', 'mr09', 97009, 38, 10000);
select pg_temp.agrupar('fr09', 'mr09');
select pg_temp.ok('R09 foto + grupo al mismo pago: 0', pg_temp.base('fr09') = 0, pg_temp.b('fr09'));
-- R10 · NC 100 dentro del margen por defecto (1 %, mín. 100): conciliada → base 100 (lo real)
select pg_temp.fe('fr10', 97010, 39, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr10', 'r10', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dr10', 'mr10', 97010, 39, 10000);
select pg_temp.fe('nr10', 97110, 39, 'prueba-234a', pg_temp.tt(8), 100, 'nota_credito', pg_temp.clave(97010), '02');
select pg_temp.ok('R10 NC 100 dentro del margen por defecto: 100', pg_temp.base('fr10') = 100, pg_temp.b('fr10'));
-- R12 · NC 101 (fuera del margen por defecto): montos distintos → 0
select pg_temp.fe('fr12', 97012, 40, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr12', 'r12', 'prueba-234a', 10000, pg_temp.tt(4)); select pg_temp.foto('dr12', 'mr12', 97012, 40, 10000);
select pg_temp.fe('nr12', 97112, 40, 'prueba-234a', pg_temp.tt(8), 101, 'nota_credito', pg_temp.clave(97012), '02');
select pg_temp.ok('R12 NC 101 fuera del margen: 0 cruce_sin_confirmar', pg_temp.b('fr12') = '0|cruce_sin_confirmar', pg_temp.b('fr12'));
-- R14 · foto de 12000 sobre FE 10000 (margen por defecto): montos distintos → 0
select pg_temp.fe('fr14', 97014, 21, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr14', 'r14', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto_sin_clave('dr14', 'mr14', 21, 12000, pg_temp.tt(4));
select pg_temp.ok('R14 foto 12000 sobre FE 10000: 0', pg_temp.base('fr14') = 0, pg_temp.b('fr14'));
-- R16 · control: FE emitida después del pago, foto sin clave (regla 2) que calza, pago 12000, sin crédito: 2000
select pg_temp.pago('mr16', 'r16', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto_sin_clave('dr16', 'mr16', 22, 10000, pg_temp.tt(4));
select pg_temp.fe('fr16', 97016, 22, 'prueba-234a', pg_temp.tt(6), 10000);
select pg_temp.ok('R16 control regla 2, FE posterior al pago: 2000', pg_temp.b('fr16') = '2000|-', pg_temp.b('fr16'));
-- R17 · ND que llega y queda «por decidir»/excluida por el contador después: ND excluida unida (V16 ya); acá: ND sin referencia del emisor en OTRO local de la factura
select pg_temp.fe('fr17', 97017, 23, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr17', 'r17', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('dr17', 'mr17', 97017, 23, 10000);
select pg_temp.fe('xr17', 97217, 23, 'prueba-234b', pg_temp.tt(8), 2000, 'nota_debito');
select pg_temp.ok('R17 INFO ND sin referencia del emisor en otro local', true, pg_temp.b('fr17'));
-- R18 · pago con created_at en el futuro lejano y FE vieja: fecha_dudosa
select pg_temp.fe('fr18', 97018, 24, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('mr18', 'r18', 'prueba-234a', 12000, now() + interval '5 minutes'); select pg_temp.foto('dr18', 'mr18', 97018, 24, 10000);
select pg_temp.ok('R18 pago con fecha futura: 0 fecha_dudosa', pg_temp.b('fr18') = '0|fecha_dudosa', pg_temp.b('fr18'));
-- 52 · (ronda 7) crédito de Caja del proveedor creado EXACTAMENTE en el corte: cuenta (>=)
select pg_temp.sup('s25', 25);
select pg_temp.fe('f52', 92161, 25, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m52', 's25', 'prueba-234a', 10600, pg_temp.tt(4)); select pg_temp.foto('d52', 'm52', 92161, 25, 10000);
select pg_temp.cred('s25', 300, public.fe_corte_historico());
select pg_temp.ok('52 crédito del proveedor exactamente en el corte: 0 credito_caja_previo', pg_temp.b('f52') = '0|credito_caja_previo', pg_temp.b('f52'));
-- 53 · (ronda 7) pago mal tecleado: más del 20 % sobre lo esperado → «pago_desproporcionado» (R05: 100000 sobre 10000)
select pg_temp.ok('53 R05 pago 100000 sobre 10000: 0 pago_desproporcionado', pg_temp.b('fr05') = '0|pago_desproporcionado', pg_temp.b('fr05'));
-- 54 · (ronda 7) el límite: pago = 120 % exacto de lo esperado → mide (2000); 1 colón más → a mano
select pg_temp.sup('s26', 26); select pg_temp.sup('s27', 27);
select pg_temp.fe('f54', 92171, 26, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m54', 's26', 'prueba-234a', 12000, pg_temp.tt(4)); select pg_temp.foto('d54', 'm54', 92171, 26, 10000);
select pg_temp.fe('f54b', 92172, 27, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('m54b', 's27', 'prueba-234a', 12001, pg_temp.tt(4)); select pg_temp.foto('d54b', 'm54b', 92172, 27, 10000);
select pg_temp.ok('54 pago 120 % exacto: 2000 · 12001: 0 pago_desproporcionado',
  pg_temp.b('f54') = '2000|-' and pg_temp.b('f54b') = '0|pago_desproporcionado', pg_temp.b('f54') || ' / ' || pg_temp.b('f54b'));

-- ══════════ RONDA 8 (#470): V01, V02, V03, V06 y V18 del verificador de la ronda 7 (portados como V7-NN) y propios P01–P07 ══════════
-- Datos ficticios (emisores 4, 6, 7, 11–19 y 56; comprobantes 981xx).
select pg_temp.aislar();
create function pg_temp.vcred(sup text, monto numeric, creado timestamptz, mov text default null) returns void language sql as $$
  insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, source_movement_id, created_by, created_at)
  select pg_temp.id($1), 'sobrepago', $2, 0, 'CRC', current_date, 'crédito de prueba 234 r8', pg_temp.id($4), owner_id, $3 from _c234 $$;
create function pg_temp.ving(sup text, loc text, monto numeric, creado timestamptz) returns void language sql as $$
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
  select owner_id, 'ingreso', $3, 'vuelto de prueba 234 r8', 'aprobado', $2, pg_temp.id($1), $4 from _c234 $$;
-- V01 · pago ANTES del corte y FE después; crédito de Caja sin origen del mismo día (antes del corte: no se veía)
select pg_temp.sup('v01s', 4);
select pg_temp.fe('v01f', 98101, 4, 'prueba-234a', pg_temp.tt(1), 10000);
select pg_temp.pago('v01m', 'v01s', 'prueba-234a', 11000, pg_temp.t() - interval '2 days');
select pg_temp.foto('v01d', 'v01m', 98101, 4, 10000);
select pg_temp.vcred('v01s', 1000, pg_temp.t() - interval '2 days');
select pg_temp.ok('V7-01 pago antes del corte + crédito sin origen del mismo día: 0 pago_antes_del_corte',
  pg_temp.b('v01f') = '0|pago_antes_del_corte', pg_temp.b('v01f'));
-- V02 · igual, pero el proveedor devolvió el vuelto como INGRESO antes del corte
select pg_temp.sup('v02s', 6);
select pg_temp.fe('v02f', 98102, 6, 'prueba-234a', pg_temp.tt(1), 10000);
select pg_temp.pago('v02m', 'v02s', 'prueba-234a', 11000, pg_temp.t() - interval '2 days');
select pg_temp.foto('v02d', 'v02m', 98102, 6, 10000);
select pg_temp.ving('v02s', 'prueba-234a', 1000, pg_temp.t() - interval '2 days');
select pg_temp.ok('V7-02 pago antes del corte + ingreso del proveedor del mismo día: 0 pago_antes_del_corte',
  pg_temp.b('v02f') = '0|pago_antes_del_corte', pg_temp.b('v02f'));
-- V03 · (era el control de la ronda 7: 1000) pago antes del corte sin crédito ni ingreso: tampoco se puede saber → 0
select pg_temp.sup('v03s', 7);
select pg_temp.fe('v03f', 98103, 7, 'prueba-234a', pg_temp.tt(1), 10000);
select pg_temp.pago('v03m', 'v03s', 'prueba-234a', 11000, pg_temp.t() - interval '2 days');
select pg_temp.foto('v03d', 'v03m', 98103, 7, 10000);
select pg_temp.ok('V7-03 pago antes del corte, sin nada más: 0 pago_antes_del_corte', pg_temp.b('v03f') = '0|pago_antes_del_corte', pg_temp.b('v03f'));
-- V06 · el pago cubrió DOS facturas pero la foto nombra una; la otra (chica), del mismo emisor y local, queda sin pago
select pg_temp.sup('v06s', 11);
select pg_temp.fe('v06f', 98106, 11, 'prueba-234a', pg_temp.tt(2), 10000);
select pg_temp.fe('v06g', 98116, 11, 'prueba-234a', pg_temp.tt(2), 1500);
select pg_temp.pago('v06m', 'v06s', 'prueba-234a', 11500, pg_temp.tt(2));
select pg_temp.foto('v06d', 'v06m', 98106, 11, 10000);
select pg_temp.ok('V7-06 hermana sin pago del mismo emisor y local el mismo día: 0 factura_hermana_sin_pago',
  pg_temp.b('v06f') = '0|factura_hermana_sin_pago' and pg_temp.b('v06g') = '0|sin_pago', pg_temp.b('v06f') || ' hermana=' || pg_temp.b('v06g'));
-- V18 · redondeo: FE 9999,99 y pago 10000,49 → base 0,50 exacta (los ayudantes ya no redondean: valor crudo)
select pg_temp.sup('v18s', 56);
select pg_temp.fe('v18f', 98118, 56, 'prueba-234a', pg_temp.tt(2), 9999.99);
select pg_temp.pago('v18m', 'v18s', 'prueba-234a', 10000.49, pg_temp.tt(3));
select pg_temp.foto('v18d', 'v18m', 98118, 56, 9999.99);
select pg_temp.ok('V7-18 redondeo: 0.50 exacto (valor crudo de la función y de los ayudantes)',
  (select b.base from (select set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c234), 'role', 'authenticated')::text, true)) x,
     public._fe_saldo_base(null) b where b.factura_id = pg_temp.id('v18f')) = 0.50
  and pg_temp.base('v18f') = 0.50 and pg_temp.b('v18f') = '0.5|-', pg_temp.b('v18f'));
-- P01 · hermana sin pago a 7 días justos (borde incluido) → 0
select pg_temp.sup('p01s', 12);
select pg_temp.fe('p01f', 98121, 12, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('p01m', 'p01s', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('p01d', 'p01m', 98121, 12, 10000);
select pg_temp.fe('p01g', 98131, 12, 'prueba-234a', pg_temp.tt(10), 2000);
select pg_temp.ok('P01 hermana sin pago a 7 días: 0 factura_hermana_sin_pago', pg_temp.b('p01f') = '0|factura_hermana_sin_pago', pg_temp.b('p01f'));
-- P02 · hermana sin pago a 8 días → no es hermana: 1000
select pg_temp.sup('p02s', 13);
select pg_temp.fe('p02f', 98122, 13, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('p02m', 'p02s', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('p02d', 'p02m', 98122, 13, 10000);
select pg_temp.fe('p02g', 98132, 13, 'prueba-234a', pg_temp.tt(11), 2000);
select pg_temp.ok('P02 factura sin pago a 8 días: no cuenta, 1000', pg_temp.b('p02f') = '1000|-', pg_temp.b('p02f'));
-- P03 · factura sin pago del mismo emisor en OTRO local, y de OTRO emisor en el mismo local → no son hermanas: 1000
select pg_temp.sup('p03s', 14); select pg_temp.sup('p03t', 15);
select pg_temp.fe('p03f', 98123, 14, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('p03m', 'p03s', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('p03d', 'p03m', 98123, 14, 10000);
select pg_temp.fe('p03g', 98133, 14, 'prueba-234b', pg_temp.tt(3), 2000);
select pg_temp.fe('p03h', 98143, 15, 'prueba-234a', pg_temp.tt(3), 2000);
select pg_temp.ok('P03 sin pago en otro local o de otro emisor: 1000', pg_temp.b('p03f') = '1000|-', pg_temp.b('p03f'));
-- P04 · la hermana tiene su propio pago → 1000; se borra ese pago → la hermana queda sin pago → 0
select pg_temp.sup('p04s', 16);
select pg_temp.fe('p04f', 98124, 16, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('p04m', 'p04s', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('p04d', 'p04m', 98124, 16, 10000);
select pg_temp.fe('p04g', 98134, 16, 'prueba-234a', pg_temp.tt(3), 2000);
select pg_temp.pago('p04n', 'p04s', 'prueba-234a', 2000, pg_temp.tt(4)); select pg_temp.foto('p04e', 'p04n', 98134, 16, 2000);
insert into _j234 select 'P04a', pg_temp.b('p04f');
delete from public.cash_movements where id = pg_temp.id('p04n');
select pg_temp.ok('P04 hermana con pago propio: 1000 → su pago se borra: 0 factura_hermana_sin_pago',
  (select v from _j234 where k = 'P04a') = '1000|-' and pg_temp.b('p04f') = '0|factura_hermana_sin_pago',
  (select v from _j234 where k = 'P04a') || ' → ' || pg_temp.b('p04f'));
-- P05 · pago justo EN el corte (no antes): se mide, 1000
select pg_temp.sup('p05s', 17);
select pg_temp.fe('p05f', 98125, 17, 'prueba-234a', pg_temp.tt(1), 10000);
select pg_temp.pago('p05m', 'p05s', 'prueba-234a', 11000, pg_temp.t()); select pg_temp.foto('p05d', 'p05m', 98125, 17, 10000);
select pg_temp.ok('P05 pago en el corte: 1000', pg_temp.b('p05f') = '1000|-', pg_temp.b('p05f'));
-- P06 · pago un segundo antes del corte → 0
select pg_temp.sup('p06s', 18);
select pg_temp.fe('p06f', 98126, 18, 'prueba-234a', pg_temp.tt(1), 10000);
select pg_temp.pago('p06m', 'p06s', 'prueba-234a', 11000, pg_temp.t() - interval '1 second'); select pg_temp.foto('p06d', 'p06m', 98126, 18, 10000);
select pg_temp.ok('P06 pago 1 s antes del corte: 0 pago_antes_del_corte', pg_temp.b('p06f') = '0|pago_antes_del_corte', pg_temp.b('p06f'));
-- P07 · la hermana sin pago está EXCLUIDA (personal): cuenta igual (del lado seguro) → 0
select pg_temp.sup('p07s', 19);
select pg_temp.fe('p07f', 98127, 19, 'prueba-234a', pg_temp.tt(3), 10000);
select pg_temp.pago('p07m', 'p07s', 'prueba-234a', 11000, pg_temp.tt(4)); select pg_temp.foto('p07d', 'p07m', 98127, 19, 10000);
select pg_temp.fe('p07g', 98137, 19, 'prueba-234a', pg_temp.tt(3), 2000);
select pg_temp.clasif('p07g', 'personal');
select pg_temp.ok('P07 hermana sin pago excluida: 0 factura_hermana_sin_pago', pg_temp.b('p07f') = '0|factura_hermana_sin_pago', pg_temp.b('p07f'));
-- aislamiento para lo que sigue
select pg_temp.aislar();

-- 28 · (ronda 1) las notas superan la factura: no medible con motivo propio, y la base nunca supera el pagado
-- (ronda 6: V03 y V04 quedan antes en «cruce_sin_confirmar»: la foto ya no calza)
select pg_temp.ok('28 notas que superan la factura (V01, V02, V05): 0 «notas_superan_factura»',
  pg_temp.b('fv01') = '0|notas_superan_factura' and pg_temp.b('fv02') = '0|notas_superan_factura'
  and pg_temp.b('fv05') = '0|notas_superan_factura',
  pg_temp.b('fv01') || ' / ' || pg_temp.b('fv02') || ' / ' || pg_temp.b('fv03') || ' / ' || pg_temp.b('fv04') || ' / ' || pg_temp.b('fv05'));

-- 35 · (ronda 5) la ventana del cruce arranca en el CORTE (no 30 días): con el corte hace 60 días, una factura de hace 45
-- días pagada de más sigue en la cuenta. El corte vuelve a T al terminar.
select pg_temp.sup('s67', 67);
update public.fe_ajustes set corte_historico = pg_temp.t() - interval '40 days';
select pg_temp.fe('f35', 92051, 67, 'prueba-234a', pg_temp.tt(-25), 10000);
select pg_temp.pago('m35', 's67', 'prueba-234a', 10500, pg_temp.tt(-24)); select pg_temp.foto('d35', 'm35', 92051, 67, 10000);
update public.documents set created_at = pg_temp.tt(-24) where id = pg_temp.id('d35');
insert into _j234 select '35', pg_temp.b('f35');
update public.fe_ajustes set corte_historico = pg_temp.t();
select pg_temp.ok('35 factura de hace 45 días, después del corte: 500 (la ventana no es de 30 días)',
  (select v from _j234 where k = '35') = '500|-', (select v from _j234 where k = '35'));

-- ══════════════════════════════ Permisos, forma y solo lectura ══════════════════════════════
select pg_temp.aislar();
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
  and pg_temp.lista('P_owner', 'f02') = 'AUSENTE' and pg_temp.lista('P_owner', 'f16') = '1800|false'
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
