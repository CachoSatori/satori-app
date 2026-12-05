-- 225_pruebas · registro de saldos a favor de notas de crédito electrónicas (mig 225, ítem 40 PR-A).
-- Transacción que termina en ROLLBACK: no deja nada. LOCALES FICTICIOS 'prueba-225a' / 'prueba-225b', cédulas con patrón
-- obvio (3101000225NN), «Proveedor de prueba 225-N», usuarios, sha y montos inventados. Necesita una base CON la 212 y la 216
-- y SIN la 225: staging o un Postgres 16 local armado con `HASTA=224 bash scripts/sql/local_armar_base.sh <base>`
-- (+ preludios con --local: R38). Se arma y se corre con scripts/sql/225_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · la migración (rota a propósito con --mutar) · la migración y la vuelta atrás
-- como texto (casos 90–93).
-- Corte RELATIVO a hoy (T = hace 20 días, 00:00 CR), moviendo fe_ajustes (como la 212 y la 216).
begin;
-- @@preludio@@
set local check_function_bodies = off;
do $esquema225$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null or not exists (select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'fe_ajustes' and column_name = 'cruce_exacta_auto') then
    raise exception '225_pruebas: falta la 212 o la 216';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'supplier_credits'
              and column_name = 'fe_nota_id') then
    raise exception '225_pruebas: la 225 ya está aplicada en esta base';
  end if;
end
$esquema225$;
create temp table _r225 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r225 to public;
grant usage on sequence _r225_n_seq to public;
create temp table _id225 (k text primary key, id uuid) on commit drop;
grant all on _id225 to public;
create temp table _j225 (k text primary key, v text) on commit drop;
grant all on _j225 to public;
create temp table _c225 on commit drop as
select '00000000-0000-4000-8225-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8225-0000000000c1'::uuid as cont,
       '00000000-0000-4000-8225-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8225-0000000000a2'::uuid as mgr_b,
       '00000000-0000-4000-8225-0000000000d1'::uuid as caj;
grant select on _c225 to public;
insert into public.locations (id, name, is_active) values ('prueba-225a', 'Local de prueba 225a', false),
  ('prueba-225b', 'Local de prueba 225b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 225"}'::jsonb from _c225 c, unnest(array[c.owner_id, c.cont, c.mgr, c.mgr_b, c.caj]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c225 c where p.id = c.owner_id;
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c225 c where p.id = c.cont;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c225 c where p.id in (c.mgr, c.mgr_b);
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c225 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-225a' from _c225 union all select mgr_b, 'prueba-225b' from _c225
  union all select caj, 'prueba-225a' from _c225;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id225 where _id225.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '051226' || '310100022500' || lpad(n::text, 20, '0') || '1' || '00000225' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000225' || lpad(n::text, 2, '0') $$;
create function pg_temp.sup(k text, n integer) returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.suppliers (name) values ('Proveedor de prueba 225-' || n) returning id into i;
  insert into public.fe_emisor_proveedor (cedula, supplier_id) values (pg_temp.ced(n), i);
  insert into _id225 values (k, i);
  return i;
end $$;
-- comprobante leído «ok»; ref: clave de la factura a la que apunta (va a fe_referencias, como fe_ingestar)
create function pg_temp.fe(k text, n integer, emisor integer, loc text, emision timestamptz, total numeric,
                           tipo text default 'factura', ref text default null, codigo text default null)
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante, ref_clave, ref_codigo,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 225-' || emisor, 'CRC', 1, total, 0, total, ref, codigo,
          'prueba-225/' || n || '.xml', md5('225-' || n) || md5('225b-' || n), 'ok', 'prueba-225', emision)
  returning id into i;
  if ref is not null then
    insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero) values (i, 1, '01', codigo, ref);
  end if;
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (i, 1, '2300000000000', 'CAJA', 'Renglón de prueba 225', 1, 'Unid', null, total, total, total, 0, total);
  insert into _id225 values (k, i);
  return i;
end $$;
-- pago de Caja (approved_at SIEMPRE vacío, como en prod) + la foto con la clave de la factura
create function pg_temp.pago(k text, sup text, loc text, monto numeric, creado timestamptz, estado text default 'aprobado')
returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id, created_at)
  select c.owner_id, 'egreso_mercaderia', monto, 'Prueba 225 ' || k, estado, loc, pg_temp.id(sup), creado from _c225 c
  returning id into i;
  insert into _id225 values (k, i);
  return i;
end $$;
create function pg_temp.foto(fact text, mov text, n integer, emisor integer, total numeric) returns void language sql as $$
  insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-225/' || fact || '.jpg', md5('foto-225-' || fact), pg_temp.clave(n), 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(emisor), 'clave_fe', pg_temp.clave(n), 'moneda', 'CRC', 'total', total),
          'procesado', pg_temp.id(mov), (select created_at from public.cash_movements where id = pg_temp.id(mov)))
$$;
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
  select case q when 'owner' then owner_id when 'contador' then cont when 'manager' then mgr when 'manager_b' then mgr_b else caj end from _c225 $$;
create function pg_temp.reg(k text, quien text default 'owner', loc text default null) returns text language plpgsql as $$
declare t text := pg_temp.ver(pg_temp.quien(quien), format('select public.fe_saldos_registro(%L)::text', loc));
begin
  insert into _j225 values (k, t) on conflict on constraint _j225_pkey do update set v = excluded.v;
  return t;
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select case when v like '{%' then v::jsonb end from _j225 where _j225.k = $1 $$;
-- la fila detectada de la nota (y factura) en la lectura k: «origen/estado/monto»
create function pg_temp.det(k text, nota text, fact text default null) returns text language sql as $$
  select coalesce(string_agg(x ->> 'origen' || '/' || (x ->> 'estado') || '/' || trim(to_char((x ->> 'monto')::numeric, 'FM9999990.##')), ','), 'AUSENTE')
    from jsonb_array_elements(coalesce(pg_temp.j(k) -> 'detectados', '[]')) x
   where x ->> 'nota_id' = pg_temp.id(nota)::text and (fact is null or x ->> 'factura_id' = pg_temp.id(fact)::text) $$;
create function pg_temp.caja(k text, nota text) returns jsonb language sql as $$
  select x from jsonb_array_elements(coalesce(pg_temp.j(k) -> 'en_caja', '[]')) x where x ->> 'nota_id' = pg_temp.id(nota)::text $$;
create function pg_temp.abrir(nota text, fact text, texto text default null, quien text default 'owner') returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.fe_saldo_abrir(%L, %L, %L)::text', pg_temp.id(nota), pg_temp.id(fact), texto)) $$;
create function pg_temp.cred(nota text) returns uuid language sql as $$
  select s.id from public.supplier_credits s where s.fe_nota_id = pg_temp.id(nota) and s.cerrado_motivo is distinct from 'revertir' $$;
create function pg_temp.cerrar(nota text, motivo text, texto text default 'prueba de cierre', quien text default 'owner') returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.fe_saldo_cerrar(%L, %L, %L)::text', pg_temp.cred(nota), motivo, texto)) $$;
create function pg_temp.aplicar(nota text, mov text, monto numeric, quien text default 'owner') returns text language sql as $$
  select pg_temp.ver(pg_temp.quien(quien), format('select public.apply_supplier_credit(%L, %L, %s, %L)::text', pg_temp.cred(nota), pg_temp.id(mov),
                                                  monto, gen_random_uuid())) $$;
create function pg_temp.saldo(nota text) returns numeric language sql as $$
  select case when s.cerrado_en is null then s.amount_crc - coalesce((select sum(a.amount_applied) from public.credit_applications a
                                                                       where a.credit_id = s.id and not a.reversed), 0) else 0 end
    from public.supplier_credits s where s.id = pg_temp.cred(nota) $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r225 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (ANTES de la 225) ───────────────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t();
select pg_temp.sup('s1', 1); select pg_temp.sup('s2', 2); select pg_temp.sup('s3', 3);
-- S1 · factura pagada (nació aprobada el día 4) y una NC de devolución recibida el día 8 → «nc_posterior» 4000
select pg_temp.fe('f1', 1, 1, 'prueba-225a', pg_temp.tt(3), 12000);
select pg_temp.pago('m1', 's1', 'prueba-225a', 12000, pg_temp.tt(4)); select pg_temp.foto('f1', 'm1', 1, 1, 12000);
select pg_temp.fe('n1', 101, 1, 'prueba-225a', pg_temp.tt(8), 4000, 'nota_credito', pg_temp.clave(1), '06');
-- S2 · NC de precio (02) recibida ANTES del pago y el pago fue el total → «dif_pago» 1000 (308)
select pg_temp.fe('f2', 2, 1, 'prueba-225a', pg_temp.tt(2), 10000);
select pg_temp.fe('n2', 102, 1, 'prueba-225a', pg_temp.tt(3), 1000, 'nota_credito', pg_temp.clave(2), '02');
select pg_temp.pago('m2', 's1', 'prueba-225a', 10000, pg_temp.tt(5)); select pg_temp.foto('f2', 'm2', 2, 1, 10000);
-- S3 · NC anterior y se pagó el neto → nada
select pg_temp.fe('f3', 3, 1, 'prueba-225a', pg_temp.tt(2), 10000);
select pg_temp.fe('n3', 103, 1, 'prueba-225a', pg_temp.tt(3), 1000, 'nota_credito', pg_temp.clave(3), '02');
select pg_temp.pago('m3', 's1', 'prueba-225a', 9000, pg_temp.tt(5)); select pg_temp.foto('f3', 'm3', 3, 1, 9000);
-- S4 · NC posterior con «¿Qué corrige?» sin decidir (04) → «falta_decidir»
select pg_temp.fe('f4', 4, 1, 'prueba-225a', pg_temp.tt(3), 8000);
select pg_temp.pago('m4', 's1', 'prueba-225a', 8000, pg_temp.tt(4)); select pg_temp.foto('f4', 'm4', 4, 1, 8000);
select pg_temp.fe('n4', 104, 1, 'prueba-225a', pg_temp.tt(8), 500, 'nota_credito', pg_temp.clave(4), '04');
-- S5 · factura ANTERIOR al corte (D-40-1) pagada y una NC después → nada
select pg_temp.fe('f5', 5, 1, 'prueba-225a', pg_temp.tt(-3), 6000);
select pg_temp.pago('m5', 's1', 'prueba-225a', 6000, pg_temp.tt(-2)); select pg_temp.foto('f5', 'm5', 5, 1, 6000);
select pg_temp.fe('n5', 105, 1, 'prueba-225a', pg_temp.tt(6), 600, 'nota_credito', pg_temp.clave(5), '02');
-- S6 · DOS NC posteriores (307): una fila por nota
select pg_temp.fe('f6', 6, 2, 'prueba-225a', pg_temp.tt(3), 9000);
select pg_temp.pago('m6', 's2', 'prueba-225a', 9000, pg_temp.tt(4)); select pg_temp.foto('f6', 'm6', 6, 2, 9000);
select pg_temp.fe('n6a', 106, 2, 'prueba-225a', pg_temp.tt(8), 300, 'nota_credito', pg_temp.clave(6), '02');
select pg_temp.fe('n6b', 116, 2, 'prueba-225a', pg_temp.tt(9), 200, 'nota_credito', pg_temp.clave(6), '02');
-- S7 · local b: NC posterior → saldo del local b (D-B4)
select pg_temp.fe('f7', 7, 1, 'prueba-225b', pg_temp.tt(3), 7000);
select pg_temp.pago('m7', 's1', 'prueba-225b', 7000, pg_temp.tt(4)); select pg_temp.foto('f7', 'm7', 7, 1, 7000);
select pg_temp.fe('n7', 107, 1, 'prueba-225b', pg_temp.tt(8), 700, 'nota_credito', pg_temp.clave(7), '02');
-- S8 · pago que nació pendiente y se aprobó el día 9 (movement_edits); la NC llegó el día 6: ANTES del pago real
select pg_temp.fe('f8', 8, 3, 'prueba-225a', pg_temp.tt(2), 5000);
select pg_temp.pago('m8', 's3', 'prueba-225a', 5000, pg_temp.tt(2), 'pendiente'); select pg_temp.foto('f8', 'm8', 8, 3, 5000);
select pg_temp.fe('n8', 108, 3, 'prueba-225a', pg_temp.tt(6), 500, 'nota_credito', pg_temp.clave(8), '02');
update public.cash_movements set status = 'aprobado' where id = pg_temp.id('m8');
update public.movement_edits set edited_at = pg_temp.tt(9) where movement_id = pg_temp.id('m8');
-- S9 · NC anterior de 1000 y pago de 12000 sobre 10000: la diferencia (3000) se topa en la nota (1000)
select pg_temp.fe('f9', 9, 3, 'prueba-225a', pg_temp.tt(2), 10000);
select pg_temp.fe('n9', 109, 3, 'prueba-225a', pg_temp.tt(3), 1000, 'nota_credito', pg_temp.clave(9), '02');
select pg_temp.pago('m9', 's3', 'prueba-225a', 12000, pg_temp.tt(5)); select pg_temp.foto('f9', 'm9', 9, 3, 12000);
-- S10 · un pago con DOS facturas (dos fotos) y una NC anterior en una: la diferencia no se mide sola → «pago_compartido»
select pg_temp.fe('f10a', 10, 3, 'prueba-225a', pg_temp.tt(2), 5000);
select pg_temp.fe('f10b', 11, 3, 'prueba-225a', pg_temp.tt(2), 5000);
select pg_temp.fe('n10', 110, 3, 'prueba-225a', pg_temp.tt(3), 500, 'nota_credito', pg_temp.clave(10), '02');
select pg_temp.pago('m10', 's3', 'prueba-225a', 10000, pg_temp.tt(5));
select pg_temp.foto('f10a', 'm10', 10, 3, 5000); select pg_temp.foto('f10b', 'm10', 11, 3, 5000);
-- S11 · nota cuya factura no tenemos (para unir a mano: hallazgo 276)
select pg_temp.fe('n11', 111, 1, 'prueba-225a', pg_temp.tt(10), 100, 'nota_credito', pg_temp.clave(99), '06');
-- ── Ronda 2 (verificador) ──
-- S13 · NC posterior por ₡0 → nada
select pg_temp.fe('f13', 13, 1, 'prueba-225a', pg_temp.tt(3), 4000);
select pg_temp.pago('m13', 's1', 'prueba-225a', 4000, pg_temp.tt(4)); select pg_temp.foto('f13', 'm13', 13, 1, 4000);
select pg_temp.fe('n13', 113, 1, 'prueba-225a', pg_temp.tt(8), 0, 'nota_credito', pg_temp.clave(13), '02');
-- S14 · NC recibida ANTES del corte de una factura posterior (sin camino real: se prueba igual, D-40-1) y pago del total
select pg_temp.fe('f14', 14, 1, 'prueba-225a', pg_temp.tt(0), 10000);
select pg_temp.fe('n14', 114, 1, 'prueba-225a', pg_temp.tt(-1), 1000, 'nota_credito', pg_temp.clave(14), '02');
select pg_temp.pago('m14', 's1', 'prueba-225a', 10000, pg_temp.tt(1)); select pg_temp.foto('f14', 'm14', 14, 1, 10000);
-- S15 · factura del local a pagada desde un pago del local b → otro_local
select pg_temp.fe('f15', 15, 1, 'prueba-225a', pg_temp.tt(3), 5000);
select pg_temp.pago('m15', 's1', 'prueba-225b', 5000, pg_temp.tt(4)); select pg_temp.foto('f15', 'm15', 15, 1, 5000);
select pg_temp.fe('n15', 115, 1, 'prueba-225a', pg_temp.tt(8), 500, 'nota_credito', pg_temp.clave(15), '02');
-- S16 · factura sin local (receptor distinto) para «Pasar a Caja»
select pg_temp.fe('f16', 16, 1, 'prueba-225a', pg_temp.tt(3), 5000);
update public.fe_comprobantes set location_id = null, estado_parseo = 'receptor_distinto', motivo = 'prueba 225' where id = pg_temp.id('f16');
-- S17 · nota y factura SIN cédula (unir a mano no las une por «las dos vacías»)
select pg_temp.fe('f17', 17, 1, 'prueba-225a', pg_temp.tt(3), 5000);
select pg_temp.fe('n17', 117, 1, 'prueba-225a', pg_temp.tt(8), 500, 'nota_credito', pg_temp.clave(98), '06');
update public.fe_comprobantes set emisor_cedula = null where id in (pg_temp.id('f17'), pg_temp.id('n17'));
-- S18 · un pago con una factura ANTERIOR al corte y otra posterior con una NC anterior: no es «una sola factura»
select pg_temp.fe('f18v', 18, 3, 'prueba-225a', pg_temp.tt(-3), 5000);
select pg_temp.fe('f18', 19, 3, 'prueba-225a', pg_temp.tt(2), 5000);
select pg_temp.fe('n18', 119, 3, 'prueba-225a', pg_temp.tt(3), 500, 'nota_credito', pg_temp.clave(19), '02');
select pg_temp.pago('m18', 's3', 'prueba-225a', 10000, pg_temp.tt(5));
select pg_temp.foto('f18v', 'm18', 18, 3, 5000); select pg_temp.foto('f18', 'm18', 19, 3, 5000);
-- V2 (I7) · dos NC anteriores (600 + 400) y pago del total → UNA diferencia por factura
select pg_temp.fe('fX', 150, 1, 'prueba-225a', pg_temp.tt(2), 10000);
select pg_temp.fe('nXa', 151, 1, 'prueba-225a', pg_temp.tt(3), 600, 'nota_credito', pg_temp.clave(150), '02');
select pg_temp.fe('nXb', 152, 1, 'prueba-225a', pg_temp.tt(4), 400, 'nota_credito', pg_temp.clave(150), '02');
select pg_temp.pago('mX', 's1', 'prueba-225a', 10000, pg_temp.tt(5)); select pg_temp.foto('fX', 'mX', 150, 1, 10000);
-- V3 · aprobado (día 3), vuelto a pendiente (4), la NC llega el 5 y se re-aprueba el 6 pagando el NETO → nada
select pg_temp.fe('fY', 160, 1, 'prueba-225a', pg_temp.tt(2), 10000);
select pg_temp.fe('nY', 161, 1, 'prueba-225a', pg_temp.tt(5), 1000, 'nota_credito', pg_temp.clave(160), '02');
select pg_temp.pago('mY', 's1', 'prueba-225a', 9000, pg_temp.tt(2)); select pg_temp.foto('fY', 'mY', 160, 1, 9000);
insert into public.movement_edits (movement_id, edited_at, before, after, changed) values
 (pg_temp.id('mY'), pg_temp.tt(3), '{"status":"pendiente"}', '{"status":"aprobado"}', '{}'),
 (pg_temp.id('mY'), pg_temp.tt(4), '{"status":"aprobado"}', '{"status":"pendiente"}', '{}'),
 (pg_temp.id('mY'), pg_temp.tt(6), '{"status":"pendiente"}', '{"status":"aprobado"}', '{}');
-- V3b · aprobado el día 4 y el 9 se le cambió el monto estando aprobado (no es una aprobación nueva); NC del día 6 → posterior
select pg_temp.fe('fZ', 170, 1, 'prueba-225a', pg_temp.tt(2), 6000);
select pg_temp.fe('nZ', 171, 1, 'prueba-225a', pg_temp.tt(6), 300, 'nota_credito', pg_temp.clave(170), '02');
select pg_temp.pago('mZ', 's1', 'prueba-225a', 6000, pg_temp.tt(2)); select pg_temp.foto('fZ', 'mZ', 170, 1, 6000);
insert into public.movement_edits (movement_id, edited_at, before, after, changed) values
 (pg_temp.id('mZ'), pg_temp.tt(4), '{"status":"pendiente"}', '{"status":"aprobado"}', '{}'),
 (pg_temp.id('mZ'), pg_temp.tt(9), '{"status":"aprobado","amount_crc":5900}', '{"status":"aprobado","amount_crc":6000}', '{}');
-- ── Ronda 3 (auditor: hallazgos 344 y 345) ──
-- S20 (344) · NC posterior de f20 (800) y OTRA factura pagada del mismo emisor y local (f21): re-unir la nota a f21
select pg_temp.fe('f20', 20, 1, 'prueba-225a', pg_temp.tt(3), 7000);
select pg_temp.pago('m20', 's1', 'prueba-225a', 7000, pg_temp.tt(4)); select pg_temp.foto('f20', 'm20', 20, 1, 7000);
select pg_temp.fe('f21', 21, 1, 'prueba-225a', pg_temp.tt(3), 7000);
select pg_temp.pago('m21', 's1', 'prueba-225a', 7000, pg_temp.tt(4)); select pg_temp.foto('f21', 'm21', 21, 1, 7000);
select pg_temp.fe('n20', 120, 1, 'prueba-225a', pg_temp.tt(8), 800, 'nota_credito', pg_temp.clave(20), '02');
-- S21 (344) · NC posterior (600) que después se quiere marcar descontada o sin efecto con el crédito vivo
select pg_temp.fe('f22', 22, 1, 'prueba-225a', pg_temp.tt(3), 6000);
select pg_temp.pago('m22', 's1', 'prueba-225a', 6000, pg_temp.tt(4)); select pg_temp.foto('f22', 'm22', 22, 1, 6000);
select pg_temp.fe('n21', 121, 1, 'prueba-225a', pg_temp.tt(8), 600, 'nota_credito', pg_temp.clave(22), '02');
-- S22 (344) · NC que apunta a una factura que no está (se une a mano a f23) y después se quiere deshacer lo decidido
select pg_temp.fe('f23', 23, 1, 'prueba-225a', pg_temp.tt(3), 5000);
select pg_temp.pago('m23', 's1', 'prueba-225a', 5000, pg_temp.tt(4)); select pg_temp.foto('f23', 'm23', 23, 1, 5000);
select pg_temp.fe('n22', 122, 1, 'prueba-225a', pg_temp.tt(8), 400, 'nota_credito', pg_temp.clave(97), '02');
-- S23–S25 (345) · tres NC posteriores (500, 300, 200) cuyos pagos después vuelven a pendiente, cambian de monto o se borran
select pg_temp.fe('f24', 24, 1, 'prueba-225a', pg_temp.tt(3), 5000);
select pg_temp.pago('m24', 's1', 'prueba-225a', 5000, pg_temp.tt(4)); select pg_temp.foto('f24', 'm24', 24, 1, 5000);
select pg_temp.fe('n24', 124, 1, 'prueba-225a', pg_temp.tt(8), 500, 'nota_credito', pg_temp.clave(24), '02');
select pg_temp.fe('f25', 25, 1, 'prueba-225a', pg_temp.tt(3), 5000);
select pg_temp.pago('m25', 's1', 'prueba-225a', 5000, pg_temp.tt(4)); select pg_temp.foto('f25', 'm25', 25, 1, 5000);
select pg_temp.fe('n25', 125, 1, 'prueba-225a', pg_temp.tt(8), 300, 'nota_credito', pg_temp.clave(25), '02');
select pg_temp.fe('f26', 26, 1, 'prueba-225a', pg_temp.tt(3), 5000);
select pg_temp.pago('m26', 's1', 'prueba-225a', 5000, pg_temp.tt(4)); select pg_temp.foto('f26', 'm26', 26, 1, 5000);
select pg_temp.fe('n26', 126, 1, 'prueba-225a', pg_temp.tt(8), 200, 'nota_credito', pg_temp.clave(26), '02');
select pg_temp.pago('p20', 's1', 'prueba-225a', 3000, pg_temp.tt(16), 'pendiente');
-- ── Ronda 4 (verificador independiente: H1–H5) ──
-- S28–S31, S35, S36 (H1, H3) · NC posteriores de ₡300 con su factura pagada por foto (emisor 1, local a)
do $s4$ declare i int; begin
  foreach i in array array[28, 29, 30, 31, 35, 36] loop
    perform pg_temp.fe('f' || i, i, 1, 'prueba-225a', pg_temp.tt(3), 5000);
    perform pg_temp.pago('m' || i, 's1', 'prueba-225a', 5000, pg_temp.tt(4)); perform pg_temp.foto('f' || i, 'm' || i, i, 1, 5000);
    perform pg_temp.fe('n' || i, 100 + i, 1, 'prueba-225a', pg_temp.tt(8), 300, 'nota_credito', pg_temp.clave(i), '02');
  end loop; end $s4$;
-- S32 (H1, fe_cruce_deshacer) · la foto NO calza sola (sin clave y otro total): se elige a mano en el cruce
select pg_temp.fe('f32', 32, 1, 'prueba-225a', pg_temp.tt(3), 5000);
select pg_temp.pago('m32', 's1', 'prueba-225a', 4000, pg_temp.tt(4));
insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
values ('prueba-225/f32.jpg', md5('foto-225-f32'), null, 'factura',
        jsonb_build_object('tipo', 'factura', 'proveedor_cedula', pg_temp.ced(1), 'moneda', 'CRC', 'total', 4000),
        'procesado', pg_temp.id('m32'), pg_temp.tt(4)) returning id;
insert into _id225 select 'd32', id from public.documents where image_path = 'prueba-225/f32.jpg';
select pg_temp.fe('n32', 132, 1, 'prueba-225a', pg_temp.tt(8), 300, 'nota_credito', pg_temp.clave(32), '02');
-- S33 (H1, agrupado) · dos facturas SIN foto pagadas por UN pago agrupado; NC posterior de la primera
select pg_temp.fe('f33', 33, 1, 'prueba-225a', pg_temp.tt(3), 3000);
select pg_temp.fe('f34', 34, 1, 'prueba-225a', pg_temp.tt(3), 2000);
select pg_temp.pago('m33', 's1', 'prueba-225a', 4700, pg_temp.tt(4));   -- 3000 − 300 (la NC) + 2000
select pg_temp.fe('n33', 133, 1, 'prueba-225a', pg_temp.tt(8), 300, 'nota_credito', pg_temp.clave(33), '02');
select pg_temp.pago('p21', 's1', 'prueba-225a', 4000, pg_temp.tt(16), 'pendiente');
-- ── Ronda 5 (V22/V20 y huecos de la revalidación) ──
-- S40 (V22) · diferencia de ₡1000 (NC 600 + 400 antes del pago, pago del total); DESPUÉS llega una ND de ₡300
select pg_temp.fe('f40', 40, 1, 'prueba-225a', pg_temp.tt(2), 10000);
select pg_temp.fe('n40a', 140, 1, 'prueba-225a', pg_temp.tt(3), 600, 'nota_credito', pg_temp.clave(40), '02');
select pg_temp.fe('n40b', 141, 1, 'prueba-225a', pg_temp.tt(3) + interval '1 hour', 400, 'nota_credito', pg_temp.clave(40), '02');
select pg_temp.pago('m40', 's1', 'prueba-225a', 10000, pg_temp.tt(5)); select pg_temp.foto('f40', 'm40', 40, 1, 10000);
-- S41 (V20) · diferencia de ₡1000; después el pago baja a ₡9700
select pg_temp.fe('f41', 41, 1, 'prueba-225a', pg_temp.tt(2), 10000);
select pg_temp.fe('n41', 142, 1, 'prueba-225a', pg_temp.tt(3), 1000, 'nota_credito', pg_temp.clave(41), '02');
select pg_temp.pago('m41', 's1', 'prueba-225a', 10000, pg_temp.tt(5)); select pg_temp.foto('f41', 'm41', 41, 1, 10000);
-- S42 · diferencia de ₡500 (pago 9500 con NC de 1000 antes); después el pago SUBE a 10 000 (la real pasa a 1000)
select pg_temp.fe('f42', 42, 1, 'prueba-225a', pg_temp.tt(2), 10000);
select pg_temp.fe('n42', 143, 1, 'prueba-225a', pg_temp.tt(3), 1000, 'nota_credito', pg_temp.clave(42), '02');
select pg_temp.pago('m42', 's1', 'prueba-225a', 9500, pg_temp.tt(5)); select pg_temp.foto('f42', 'm42', 42, 1, 9500);
-- S43–S45 · NC posteriores de ₡300 para los huecos de la revalidación (estado, local, pago borrado)
do $s5$ declare i int; begin
  foreach i in array array[43, 44, 45] loop
    perform pg_temp.fe('f' || i, i, 1, 'prueba-225a', pg_temp.tt(3), 5000);
    perform pg_temp.pago('m' || i, 's1', 'prueba-225a', 5000, pg_temp.tt(4)); perform pg_temp.foto('f' || i, 'm' || i, i, 1, 5000);
    perform pg_temp.fe('n' || i, 200 + i, 1, 'prueba-225a', pg_temp.tt(8), 300, 'nota_credito', pg_temp.clave(i), '02');
  end loop; end $s5$;
select pg_temp.pago('p22', 's1', 'prueba-225a', 5000, pg_temp.tt(16), 'pendiente');

-- pendientes de Caja del proveedor 1 (locales a y b) para aplicar
select pg_temp.pago('p1', 's1', 'prueba-225a', 6000, pg_temp.tt(15), 'pendiente');
select pg_temp.pago('p7', 's1', 'prueba-225b', 3000, pg_temp.tt(15), 'pendiente');
select pg_temp.pago('p2', 's1', 'prueba-225a', 2000, pg_temp.tt(16), 'pendiente');

create temp table _antes225 on commit drop as
select (select md5(coalesce(string_agg(m.id || '|' || m.status || '|' || m.amount_crc, ',' order by m.id), '')) from public.cash_movements m) as caja,
       (select md5(coalesce(string_agg(g::text, '|' order by g.id), '')) from public.fe_pago_grupos g) as pg,
       (select md5(coalesce(string_agg(d::text, '|' order by d.id), '')) from public.fe_nota_decisiones d) as dec;

-- @@225@@

-- ── 1. Detección ───────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.reg('R1');
select pg_temp.ok('01 NC de devolución recibida después del pago → nc_posterior por_abrir 4000', pg_temp.det('R1', 'n1') = 'nc_posterior/por_abrir/4000', pg_temp.det('R1', 'n1') || ' ' || left(coalesce(pg_temp.j('R1')::text, (select v from _j225 where k = 'R1')), 300));
select pg_temp.ok('02 NC anterior al pago y se pagó el total → dif_pago por_abrir 1000 (308)', pg_temp.det('R1', 'n2') = 'dif_pago/por_abrir/1000', pg_temp.det('R1', 'n2'));
select pg_temp.ok('03 NC anterior y se pagó el neto → nada', pg_temp.det('R1', 'n3') = 'AUSENTE', pg_temp.det('R1', 'n3'));
select pg_temp.ok('04 NC posterior sin decidir qué corrige → falta_decidir (no se abre)', pg_temp.det('R1', 'n4') = 'nc_posterior/falta_decidir/500', pg_temp.det('R1', 'n4'));
select pg_temp.ok('05 factura anterior al corte → nada (D-40-1)', pg_temp.det('R1', 'n5') = 'AUSENTE', pg_temp.det('R1', 'n5'));
select pg_temp.ok('06 dos NC posteriores → una fila por nota (300 y 200)',
       pg_temp.det('R1', 'n6a') = 'nc_posterior/por_abrir/300' and pg_temp.det('R1', 'n6b') = 'nc_posterior/por_abrir/200',
       pg_temp.det('R1', 'n6a') || ' | ' || pg_temp.det('R1', 'n6b'));
select pg_temp.ok('07 local b: su NC posterior con location_id del local b',
       pg_temp.det('R1', 'n7') = 'nc_posterior/por_abrir/700'
       and exists (select 1 from jsonb_array_elements(pg_temp.j('R1') -> 'detectados') x where x ->> 'nota_id' = pg_temp.id('n7')::text and x ->> 'location_id' = 'prueba-225b'),
       pg_temp.det('R1', 'n7'));
select pg_temp.ok('08 fecha real del pago: aprobado el día 9 (movement_edits) y NC del día 6 → anterior (dif_pago), no posterior',
       pg_temp.det('R1', 'n8') = 'dif_pago/por_abrir/500', pg_temp.det('R1', 'n8'));
select pg_temp.ok('09 pago de más: la diferencia se topa en lo que suman las notas (1000, no 3000)', pg_temp.det('R1', 'n9') = 'dif_pago/por_abrir/1000', pg_temp.det('R1', 'n9'));
select pg_temp.ok('10 un pago con dos facturas → pago_compartido (no se abre)', pg_temp.det('R1', 'n10') = 'dif_pago/pago_compartido/500', pg_temp.det('R1', 'n10'));
select pg_temp.reg('R1b', 'owner', 'prueba-225b');
select pg_temp.ok('11 con local: solo lo de ese local',
       pg_temp.det('R1b', 'n7') = 'nc_posterior/por_abrir/700' and pg_temp.det('R1b', 'n1') = 'AUSENTE', pg_temp.det('R1b', 'n1'));
select pg_temp.ok('12 el supplier_id detectado es el del pago de Caja', exists (select 1 from jsonb_array_elements(pg_temp.j('R1') -> 'detectados') x
       where x ->> 'nota_id' = pg_temp.id('n1')::text and x ->> 'supplier_id' = pg_temp.id('s1')::text), null);

select pg_temp.ok('13 NC posterior por ₡0 → nada', pg_temp.det('R1', 'n13') = 'AUSENTE', pg_temp.det('R1', 'n13'));
select pg_temp.ok('14 NC recibida antes del corte → nada aunque se pagó el total (D-40-1)', pg_temp.det('R1', 'n14') = 'AUSENTE', pg_temp.det('R1', 'n14'));
select pg_temp.ok('15 factura de un local pagada desde otro → otro_local (no se abre)', pg_temp.det('R1', 'n15') = 'nc_posterior/otro_local/500', pg_temp.det('R1', 'n15'));
select pg_temp.ok('18 pago con una factura anterior al corte y otra posterior → pago_compartido (la de antes del corte cuenta)',
       pg_temp.det('R1', 'n18') = 'dif_pago/pago_compartido/500', pg_temp.det('R1', 'n18'));
select pg_temp.ok('19b V3: re-aprobado pagando el neto → la NC no es posterior ni hay diferencia', pg_temp.det('R1', 'nY') = 'AUSENTE', pg_temp.det('R1', 'nY'));
select pg_temp.ok('19c un cambio estando aprobado no es una aprobación nueva → la NC del día 6 es posterior', pg_temp.det('R1', 'nZ') = 'nc_posterior/por_abrir/300', pg_temp.det('R1', 'nZ'));
select pg_temp.ok('19e V2 antes: las dos notas anteriores forman UNA diferencia de 1000 colgada de la última', pg_temp.det('R1', 'nXb') = 'dif_pago/por_abrir/1000'
       and pg_temp.det('R1', 'nXa') = 'AUSENTE', pg_temp.det('R1', 'nXb') || ' | ' || pg_temp.det('R1', 'nXa'));

-- ── 2. Permisos ────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('20 registro: manager, manager de otro local y cajero → 42501; contador sí',
       pg_temp.reg('Pm', 'manager') like 'ERR 42501%' and pg_temp.reg('Pmb', 'manager_b') like 'ERR 42501%'
       and pg_temp.reg('Pc', 'cajero') like 'ERR 42501%' and pg_temp.reg('Pk', 'contador') like '{%',
       (select v from _j225 where k = 'Pm'));
select pg_temp.ok('21 abrir: manager y cajero → 42501', pg_temp.abrir('n1', 'f1', null, 'manager') like 'ERR 42501%'
       and pg_temp.abrir('n1', 'f1', null, 'cajero') like 'ERR 42501%', pg_temp.abrir('n1', 'f1', null, 'manager'));
select pg_temp.ok('22 anon: ni leer ni abrir ni cerrar',
       pg_temp.anon('select public.fe_saldos_registro(null)::text') like 'ERR%'
       and pg_temp.anon(format('select public.fe_saldo_abrir(%L, %L, null)::text', pg_temp.id('n1'), pg_temp.id('f1'))) like 'ERR%'
       and pg_temp.anon(format('select public.fe_saldo_cerrar(%L, %L, %L)::text', gen_random_uuid(), 'descontado', 'xxx')) like 'ERR%', null);
select pg_temp.ok('23 las internas no las llama authenticated',
       pg_temp.ver(pg_temp.quien('owner'), 'select count(*)::text from public._fe_saldos_detectar(null)') like 'ERR 42501%'
       and pg_temp.ver(pg_temp.quien('owner'), format('select public._caja_fecha_pago(%L)::text', pg_temp.id('m1'))) like 'ERR 42501%', null);
-- ── 3. Pasar a Caja ────────────────────────────────────────────────────────────────────────────────────────────────
insert into _j225 select 'A30', pg_temp.abrir('n1', 'f1');
select pg_temp.ok('30 abrir n1 (owner) → abierto 4000', (select v from _j225 where k = 'A30') like '{%"resultado": "abierto"%', (select v from _j225 where k = 'A30'));
select pg_temp.ok('31 el crédito queda con local, nota, factura, origen, pago y fecha real del pago',
       exists (select 1 from public.supplier_credits s where s.id = pg_temp.cred('n1') and s.location_id = 'prueba-225a'
               and s.fe_factura_id = pg_temp.id('f1') and s.fe_origen = 'nc_posterior' and s.amount_crc = 4000 and s.supplier_id = pg_temp.id('s1')
               and s.fe_pago_movimiento_id = pg_temp.id('m1') and s.fe_pago_en = pg_temp.tt(4) and s.origin = 'nota_credito' and s.currency = 'CRC'
               and s.created_by = pg_temp.quien('owner') and s.fe_rol = 'owner' and s.referencia like 'NC …%'),
       (select row_to_json(s)::text from public.supplier_credits s where s.id = pg_temp.cred('n1')));
select pg_temp.ok('32 abrir otra vez → ya_estaba y sigue UNA fila (idempotente)',
       pg_temp.abrir('n1', 'f1') like '%ya_estaba%' and (select count(*) from public.supplier_credits where fe_nota_id = pg_temp.id('n1')) = 1,
       pg_temp.abrir('n1', 'f1'));
select pg_temp.ok('33 bitácora: una fila «abrir» nc_posterior 4000 con quién y rol',
       (select count(*) from public.fe_saldo_bitacora b where b.credito_id = pg_temp.cred('n1') and b.accion = 'abrir' and b.motivo = 'nc_posterior'
         and b.monto = 4000 and b.por = pg_temp.quien('owner') and b.rol = 'owner') = 1, null);
select pg_temp.ok('24 nadie escribe directo: insert a supplier_credits y a la bitácora frenan',
       pg_temp.ver(pg_temp.quien('owner'), format('insert into public.supplier_credits (supplier_id, origin, amount_crc) values (%L, ''sobrepago'', 1) returning id::text', pg_temp.id('s1'))) like 'ERR%'
       and pg_temp.ver(pg_temp.quien('owner'), format('insert into public.fe_saldo_bitacora (credito_id, accion, por, rol) values (%L, ''abrir'', %L, ''owner'') returning id::text', pg_temp.cred('n1'), pg_temp.quien('owner'))) like 'ERR%',
       null);

select pg_temp.reg('R2');
select pg_temp.ok('34 ya no está en detectados; está en en_caja con saldo 4000',
       pg_temp.det('R2', 'n1') = 'AUSENTE' and (pg_temp.caja('R2', 'n1') ->> 'saldo')::numeric = 4000
       and (pg_temp.caja('R2', 'n1') ->> 'aplicado')::numeric = 0, coalesce(pg_temp.caja('R2', 'n1')::text, 'sin en_caja'));
select pg_temp.ok('35 sin decidir qué corrige no se abre (22023)', pg_temp.abrir('n4', 'f4') like 'ERR 22023%Primero decidí%', pg_temp.abrir('n4', 'f4'));
select pg_temp.ok('36 dif_pago sin «por qué» no se abre (D-B2: confirmación)', pg_temp.abrir('n2', 'f2') like 'ERR 22023%Confirmá%', pg_temp.abrir('n2', 'f2'));
insert into _j225 select 'A37', pg_temp.abrir('n2', 'f2', 'se pagó el total sin descontar', 'contador');
select pg_temp.ok('37 dif_pago con «por qué» (contador) → abierto 1000', (select v from _j225 where k = 'A37') like '%"monto": 1000%abierto%', (select v from _j225 where k = 'A37'));
select pg_temp.ok('38 pago compartido no se abre', pg_temp.abrir('n10', 'f10a', 'prueba') like 'ERR 22023%varias facturas%', pg_temp.abrir('n10', 'f10a', 'prueba'));
select pg_temp.ok('39 una nota que no está para abrir (anterior al corte) → 22023', pg_temp.abrir('n5', 'f5') like 'ERR 22023%', pg_temp.abrir('n5', 'f5'));
-- (ronda 3: con una nota SIN crédito; la de n1 ya frena antes por la guarda de una nota, un crédito)
select pg_temp.ok('39b nota de una factura de otro par → 22023 (no confía en la pantalla)', pg_temp.abrir('n6b', 'f2') like 'ERR 22023%', pg_temp.abrir('n6b', 'f2'));
select pg_temp.ok('39c abrir y leer no tocan Caja, pagos agrupados ni decisiones de notas',
       (select md5(coalesce(string_agg(m.id || '|' || m.status || '|' || m.amount_crc, ',' order by m.id), '')) from public.cash_movements m) = (select caja from _antes225)
       and (select md5(coalesce(string_agg(g::text, '|' order by g.id), '')) from public.fe_pago_grupos g) = (select pg from _antes225)
       and (select md5(coalesce(string_agg(d::text, '|' order by d.id), '')) from public.fe_nota_decisiones d) = (select dec from _antes225), null);

-- ── 4. Aplicar en Caja (053 de siempre) con las guardas de la 225 ───────────────────────────────────────────────────
insert into _j225 select 'A40', pg_temp.aplicar('n1', 'p1', 4000);
select pg_temp.ok('40 aplicar 4000 del saldo n1 a un pendiente del MISMO local → ok; saldo 0',
       (select v from _j225 where k = 'A40') not like 'ERR%' and pg_temp.saldo('n1') = 0, (select v from _j225 where k = 'A40'));
select pg_temp.ok('41 aplicar más de lo disponible → error (tope de la 053)', pg_temp.aplicar('n1', 'p2', 1) like 'ERR%', null);
select pg_temp.abrir('n7', 'f7');
insert into _j225 select 'A42', pg_temp.aplicar('n7', 'p2', 100);
select pg_temp.ok('42 D-B4: el saldo del local b NO se aplica a un pendiente del local a',
       (select v from _j225 where k = 'A42') like 'ERR 22023%otro local%' and pg_temp.saldo('n7') = 700, (select v from _j225 where k = 'A42'));
insert into _j225 select 'A43', pg_temp.aplicar('n7', 'p7', 700);
select pg_temp.ok('43 el saldo del local b sí se aplica en el local b', (select v from _j225 where k = 'A43') not like 'ERR%' and pg_temp.saldo('n7') = 0,
       (select v from _j225 where k = 'A43'));
-- un crédito cargado a mano antes de la 225 (sin local) se sigue aplicando como siempre
insert into public.supplier_credits (supplier_id, origin, amount_crc, motivo, referencia, created_by)
select pg_temp.id('s1'), 'sobrepago', 500, 'prueba 225 sin local', 'TRF-PRUEBA-225', owner_id from _c225;
select pg_temp.ok('44 crédito viejo sin local se aplica igual (nada cambia para lo de antes)',
       pg_temp.ver(pg_temp.quien('owner'), format('select public.apply_supplier_credit(%L, %L, 100, %L)::text',
         (select id from public.supplier_credits where referencia = 'TRF-PRUEBA-225'), pg_temp.id('p2'), gen_random_uuid())) not like 'ERR%', null);

-- V2 (I7): se abre la diferencia (1000), después la nota de 400 se marca descontada: NO aparece ni se abre otra de 600
insert into _j225 select 'AV1', pg_temp.abrir('nXb', 'fX', 'se pagó el total');
insert into _j225 select 'DV1', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_decidir(%L, ''efecto'', null, null, %L, true)::text', pg_temp.id('nXb'), 'lo descontó'));
insert into _j225 select 'DV2', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_decidir(%L, ''efecto'', null, null, %L, true)::text', pg_temp.id('nXa'), 'lo descontó'));
-- ronda 3: fe_nota_decidir ya no deja marcarla (19f); para seguir probando la guarda por factura, la decisión se carga
-- directo (como si viniera de antes): las notas de la factura cambian y nXa sola daría otra diferencia de 600
update public.fe_nota_decisiones set vigente = false, reemplazada_por = (select owner_id from _c225), reemplazada_en = now() where comprobante_id = pg_temp.id('nXb') and vigente;
insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, descontado, nota, por, rol)
select pg_temp.id('nXb'), 'prueba-225a', 'efecto', null, null, true, 'cargada directo (prueba 19a)', owner_id, 'owner' from _c225;
select pg_temp.reg('RV2');
insert into _j225 select 'AV2', pg_temp.abrir('nXa', 'fX', 'otra vez');
select pg_temp.ok('19a V2: una factura no abre una segunda diferencia (no se lista ni se abre; total en Caja 1000)',
       (select v from _j225 where k = 'AV1') like '%abierto%' and pg_temp.det('RV2', 'nXa') = 'AUSENTE'
       and (select v from _j225 where k = 'AV2') like 'ERR 22023%'
       and (select sum(amount_crc) from public.supplier_credits where fe_factura_id = pg_temp.id('fX') and cerrado_motivo is distinct from 'revertir') = 1000,
       pg_temp.det('RV2', 'nXa') || ' || ' || (select v from _j225 where k = 'AV2'));
select pg_temp.ok('19f (344) la diferencia guarda TODAS sus notas y ninguna de las dos se marca descontada con el crédito vivo',
       (select fe_notas from public.supplier_credits where fe_nota_id = pg_temp.id('nXb') and cerrado_motivo is distinct from 'revertir')
         = (select array_agg(x order by x) from unnest(array[pg_temp.id('nXa'), pg_temp.id('nXb')]) x)
       and (select v from _j225 where k = 'DV1') like 'ERR 22023%saldo a favor en Caja%'
       and (select v from _j225 where k = 'DV2') like 'ERR 22023%saldo a favor en Caja%',
       (select v from _j225 where k = 'DV1') || ' || ' || (select v from _j225 where k = 'DV2'));
do $c19g$
begin
  insert into public.supplier_credits (supplier_id, origin, amount_crc, currency, location_id, fe_nota_id, fe_factura_id, fe_notas, fe_origen)
  values (pg_temp.id('s1'), 'nota_credito', 600, 'CRC', 'prueba-225a', pg_temp.id('nXa'), pg_temp.id('fX'), array[pg_temp.id('nXa')], 'nc_posterior');
  perform pg_temp.ok('19g (344) la base no deja otro crédito vivo de una nota que ya está dentro de una diferencia', false, 'entró');
exception when unique_violation then
  perform pg_temp.ok('19g (344) la base no deja otro crédito vivo de una nota que ya está dentro de una diferencia', true, null);
end
$c19g$;
do $c19d$
begin
  -- (ronda 3: con otra nota sin crédito, para que muerda el índice por factura y no el de la nota)
  insert into public.supplier_credits (supplier_id, origin, amount_crc, currency, location_id, fe_nota_id, fe_factura_id, fe_notas, fe_origen)
  values (pg_temp.id('s1'), 'nota_credito', 600, 'CRC', 'prueba-225a', pg_temp.id('n13'), pg_temp.id('fX'), array[pg_temp.id('n13')], 'dif_pago');
  perform pg_temp.ok('19d la base tampoco deja dos diferencias vivas de la misma factura (índice único)', false, 'entró');
exception when unique_violation then
  perform pg_temp.ok('19d la base tampoco deja dos diferencias vivas de la misma factura (índice único)', true, null);
end
$c19d$;
insert into _j225 select 'A45', pg_temp.abrir('n1', 'f16');
select pg_temp.ok('45 «Pasar a Caja» con una factura sin local → 42501', (select v from _j225 where k = 'A45') like 'ERR 42501%', (select v from _j225 where k = 'A45'));

-- ── 5. Cerrar, reabrir, deshacer ───────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('50 cerrar: manager → 42501; sin nota → 22023',
       pg_temp.cerrar('n2', 'descontado', 'prueba', 'manager') like 'ERR 42501%' and pg_temp.cerrar('n2', 'descontado', 'x') like 'ERR 22023%', null);
insert into _j225 select 'A51', pg_temp.cerrar('n2', 'descontado', 'lo rebajó en la factura siguiente');
select pg_temp.ok('51 «Ya lo descontaron» → saldo 0', (select v from _j225 where k = 'A51') like '%cerrado%' and pg_temp.saldo('n2') = 0,
       (select v from _j225 where k = 'A51'));
insert into _j225 select 'A52', pg_temp.aplicar('n2', 'p2', 100);
select pg_temp.ok('52 un saldo cerrado no se aplica', (select v from _j225 where k = 'A52') like 'ERR 22023%cerrado%', (select v from _j225 where k = 'A52'));
select pg_temp.ok('53 un saldo cerrado tampoco vuelve a la lista del cruce', pg_temp.reg('R3') like '{%' and pg_temp.det('R3', 'n2') = 'AUSENTE'
       and pg_temp.caja('R3', 'n2') ->> 'cerrado_motivo' = 'descontado', pg_temp.det('R3', 'n2'));
insert into _j225 select 'A54', pg_temp.ver(pg_temp.quien('contador'), format('select public.fe_saldo_reabrir(%L, %L)::text', pg_temp.cred('n2'), 'me equivoqué de nota'));
select pg_temp.ok('54 reabrir → saldo 1000 de nuevo; bitácora abrir + cerrar + reabrir',
       (select v from _j225 where k = 'A54') like '%reabierto%' and pg_temp.saldo('n2') = 1000
       and (select count(*) from public.fe_saldo_bitacora b where b.credito_id = pg_temp.cred('n2')) = 3
       and (select count(*) from public.fe_saldo_bitacora b where b.credito_id = pg_temp.cred('n2') and b.accion = 'reabrir' and b.motivo = 'descontado'
            and b.rol = 'contador') = 1,
       (select v from _j225 where k = 'A54') || ' ' || pg_temp.saldo('n2'));
select pg_temp.ok('55 deshacer (revertir) con algo aplicado → 22023; queda igual',
       pg_temp.cerrar('n1', 'revertir', 'no correspondía') like 'ERR 22023%Ya se aplicó%' and pg_temp.cred('n1') is not null, pg_temp.cerrar('n1', 'revertir', 'no correspondía'));
select pg_temp.abrir('n6a', 'f6');
insert into _j225 select 'A56a', pg_temp.cerrar('n6a', 'revertir', 'no correspondía');
select pg_temp.reg('R4');
insert into _j225 select 'A56b', pg_temp.abrir('n6a', 'f6');
select pg_temp.ok('56 deshacer sin aplicado → la nota vuelve a la lista y se puede abrir de nuevo (una revertida + una viva)',
       (select v from _j225 where k = 'A56a') like '%cerrado%' and pg_temp.det('R4', 'n6a') = 'nc_posterior/por_abrir/300'
       and (select v from _j225 where k = 'A56b') like '%abierto%'
       and (select count(*) from public.supplier_credits where fe_nota_id = pg_temp.id('n6a')) = 2
       and (select count(*) from public.supplier_credits where fe_nota_id = pg_temp.id('n6a') and cerrado_motivo is distinct from 'revertir') = 1,
       (select v from _j225 where k = 'A56a') || ' ' || pg_temp.det('R4', 'n6a'));
select pg_temp.ok('57 un revertido no se reabre', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_saldo_reabrir(%L, %L)::text',
       (select id from public.supplier_credits where fe_nota_id = pg_temp.id('n6a') and cerrado_motivo = 'revertir'), 'prueba')) like 'ERR 22023%', null);

-- ── 6. B1: «Ya lo descontaron» por nota (307) ──────────────────────────────────────────────────────────────────────
select pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_decidir(%L, ''efecto'', null, null, %L, true)::text', pg_temp.id('n6b'), 'lo descontó'));
select pg_temp.reg('R5');
select pg_temp.ok('60 marcar descontada UNA nota saca solo esa (la otra sigue)', pg_temp.det('R5', 'n6b') = 'AUSENTE' and pg_temp.caja('R5', 'n6a') is not null,
       pg_temp.det('R5', 'n6b'));

-- ── 7. Lo que no se borra ni se cambia ─────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('70 delete_supplier_credit sobre un saldo de NC electrónica → frena',
       pg_temp.ver(pg_temp.quien('owner'), format('select public.delete_supplier_credit(%L, %L)::text', pg_temp.cred('n6a'), 'borrar')) like 'ERR%no se borra%',
       pg_temp.ver(pg_temp.quien('owner'), format('select public.delete_supplier_credit(%L, %L)::text', pg_temp.cred('n6a'), 'borrar')));
do $c71$
begin
  begin
    delete from public.supplier_credits where id = pg_temp.cred('n6a');
    perform pg_temp.ok('71 ni como dueño de la tabla se borra', false, 'se borró');
  exception when others then perform pg_temp.ok('71 ni como dueño de la tabla se borra', sqlerrm like '%no se borra%', sqlerrm);
  end;
  begin
    update public.fe_saldo_bitacora set texto = 'cambiado' where true;
    perform pg_temp.ok('72 la bitácora no se edita', false, 'se editó');
  exception when others then perform pg_temp.ok('72 la bitácora no se edita', sqlerrm like '%bitácora no se cambia%', sqlerrm);
  end;
end
$c71$;
select pg_temp.ok('73 un crédito cargado a mano sigue la regla de la 053 (con aplicaciones no se borra)',
       pg_temp.ver(pg_temp.quien('owner'), format('select public.delete_supplier_credit(%L, %L)::text',
         (select s.id from public.supplier_credits s where s.referencia = 'TRF-PRUEBA-225'), 'borrar')) like 'ERR%aplicación%', null);
select pg_temp.ok('74 saldo ≥ 0 y aplicado ≤ monto en todos los créditos de NC electrónica',
       not exists (select 1 from public.supplier_credits s where s.fe_nota_id is not null
                   and s.amount_crc < coalesce((select sum(a.amount_applied) from public.credit_applications a where a.credit_id = s.id and not a.reversed), 0)), null);
insert into _j225 select 'A75', pg_temp.ver(pg_temp.quien('owner'), format('select public.delete_movement_cascade(%L, %L)::text', pg_temp.id('p1'), 'prueba 225'));
select pg_temp.ok('75 el borrado de un pago (cascada) repone el saldo: la 053 sigue igual',
       (select v from _j225 where k = 'A75') is distinct from 'ERR' and coalesce((select v from _j225 where k = 'A75'), '') not like 'ERR%'
       and pg_temp.saldo('n1') = 4000, (select v from _j225 where k = 'A75') || ' ' || pg_temp.saldo('n1'));

-- ── 8. Hallazgo 276 (I9): unir a mano exige mismo emisor y mismo local ──────────────────────────────────────────────
create function pg_temp.unir(nota text, fact text) returns text language sql as $$
  select pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_decidir(%L, ''unir'', %L, null, %L, false)::text', pg_temp.id(nota), pg_temp.id(fact), 'prueba de unir')) $$;
grant execute on function pg_temp.unir(text, text) to public;
insert into _j225 select 'A80a', pg_temp.unir('n11', 'f6');
insert into _j225 select 'A80b', pg_temp.unir('n11', 'f7');
select pg_temp.ok('80a unir a mano a una factura de OTRO emisor → 22023', (select v from _j225 where k = 'A80a') like 'ERR 22023%otro emisor%', (select v from _j225 where k = 'A80a'));
select pg_temp.ok('80b unir a mano a una factura de OTRO local → 22023', (select v from _j225 where k = 'A80b') like 'ERR 22023%otro local%', (select v from _j225 where k = 'A80b'));
insert into _j225 select 'A80c', pg_temp.unir('n11', 'f1');
select pg_temp.ok('80c mismo emisor y local → se une como siempre', (select v from _j225 where k = 'A80c') like '%"resultado": "ok"%', (select v from _j225 where k = 'A80c'));
insert into _j225 select 'A80d', pg_temp.unir('n17', 'f17');
select pg_temp.ok('80d nota y factura SIN cédula no se unen a mano (las dos vacías no son el mismo emisor)', (select v from _j225 where k = 'A80d') like 'ERR 22023%otro emisor%', (select v from _j225 where k = 'A80d'));

-- ── 8b. Hallazgo 344: una nota abre como mucho UN crédito vivo ─────────────────────────────────────────────────────
create function pg_temp.decidir(nota text, decision text, fact text, efecto text, desc_ boolean default false) returns text language sql as $$
  select pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_decidir(%L, %L, %L, %L, %L, %L)::text', pg_temp.id(nota), decision,
                     pg_temp.id(fact), efecto, 'prueba 344', desc_)) $$;
grant execute on function pg_temp.decidir(text, text, text, text, boolean) to public;
insert into _j225 select 'B1', pg_temp.abrir('n20', 'f20');
insert into _j225 select 'B2', pg_temp.decidir('n20', 'unir', 'f21', 'ajuste_precio');
select pg_temp.reg('RB');
insert into _j225 select 'B3', pg_temp.abrir('n20', 'f21');
select pg_temp.ok('100 (344) re-unir una nota con crédito vivo a otra factura pagada → 22023; no aparece ni se abre otro crédito',
       (select v from _j225 where k = 'B1') like '%abierto%'
       and (select v from _j225 where k = 'B2') like 'ERR 22023%saldo a favor en Caja%'
       and pg_temp.det('RB', 'n20') = 'AUSENTE' and (select v from _j225 where k = 'B3') like 'ERR 22023%'
       and (select count(*) from public.supplier_credits where fe_nota_id = pg_temp.id('n20')) = 1,
       (select v from _j225 where k = 'B2') || ' || ' || pg_temp.det('RB', 'n20') || ' || ' || (select v from _j225 where k = 'B3'));
-- aunque la decisión ya estuviera (vieja, cargada antes): ni la lista ni «Pasar a Caja» abren un segundo crédito de la nota
update public.fe_nota_decisiones set vigente = false, reemplazada_por = (select owner_id from _c225), reemplazada_en = now() where comprobante_id = pg_temp.id('n20') and vigente;
insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, descontado, nota, por, rol)
select pg_temp.id('n20'), 'prueba-225a', 'unir', pg_temp.id('f21'), 'ajuste_precio', false, 'decisión vieja', owner_id, 'owner' from _c225;
select pg_temp.reg('RB2');
insert into _j225 select 'B4', pg_temp.abrir('n20', 'f21');
select pg_temp.ok('101 (344) con la nota ya unida a otra factura pagada: no se lista y «Pasar a Caja» frena (una nota, un crédito)',
       pg_temp.det('RB2', 'n20') = 'AUSENTE' and (select v from _j225 where k = 'B4') like 'ERR 22023%ya tiene un saldo%'
       and (select count(*) from public.supplier_credits where fe_nota_id = pg_temp.id('n20')) = 1,
       pg_temp.det('RB2', 'n20') || ' || ' || (select v from _j225 where k = 'B4'));
do $c102$
begin
  insert into public.supplier_credits (supplier_id, origin, amount_crc, currency, location_id, fe_nota_id, fe_factura_id, fe_notas, fe_origen)
  values (pg_temp.id('s1'), 'nota_credito', 800, 'CRC', 'prueba-225a', pg_temp.id('n20'), pg_temp.id('f21'), array[pg_temp.id('n20')], 'nc_posterior');
  perform pg_temp.ok('102 (344) la base no deja dos créditos vivos de la misma nota con facturas distintas (índice único)', false, 'entró');
exception when unique_violation then
  perform pg_temp.ok('102 (344) la base no deja dos créditos vivos de la misma nota con facturas distintas (índice único)', true, null);
end
$c102$;
insert into _j225 select 'B5', pg_temp.abrir('n21', 'f22');
insert into _j225 select 'B6', pg_temp.decidir('n21', 'efecto', null, null, true);
insert into _j225 select 'B7', pg_temp.decidir('n21', 'efecto', null, 'sin_efecto');
insert into _j225 select 'B8', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_decidir(%L, ''sin_factura'', null, null, %L, false)::text', pg_temp.id('n21'), 'prueba 344'));
select pg_temp.ok('103 (344) marcar descontada, sin efecto o «no tenemos la factura» con el crédito vivo → 22023; el crédito sigue',
       (select v from _j225 where k = 'B5') like '%abierto%'
       and (select v from _j225 where k = 'B6') like 'ERR 22023%saldo a favor en Caja%' and (select v from _j225 where k = 'B7') like 'ERR 22023%saldo a favor en Caja%'
       and (select v from _j225 where k = 'B8') like 'ERR 22023%saldo a favor en Caja%' and pg_temp.saldo('n21') = 600
       and not exists (select 1 from public.fe_nota_decisiones where comprobante_id = pg_temp.id('n21')),
       (select v from _j225 where k = 'B6') || ' || ' || (select v from _j225 where k = 'B7'));
select pg_temp.cerrar('n21', 'descontado', 'lo rebajó en la siguiente');
insert into _j225 select 'B9', pg_temp.decidir('n21', 'efecto', null, null, true);
select pg_temp.ok('104 (344) un crédito CERRADO (descontado) sigue cuidando la nota: reabrirlo no puede quedar con otra decisión',
       (select v from _j225 where k = 'B9') like 'ERR 22023%reabrilo y deshacelo%', (select v from _j225 where k = 'B9'));
insert into _j225 select 'B10', pg_temp.decidir('n22', 'unir', 'f23', 'ajuste_precio');
insert into _j225 select 'B11', pg_temp.abrir('n22', 'f23');
insert into _j225 select 'B12', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_deshacer(%L, %L)::text', pg_temp.id('n22'), 'prueba 344'));
select pg_temp.ok('105 (344) deshacer lo decidido de una nota con crédito vivo → 22023; la decisión sigue vigente',
       (select v from _j225 where k = 'B10') like '%"resultado": "ok"%' and (select v from _j225 where k = 'B11') like '%abierto%'
       and (select v from _j225 where k = 'B12') like 'ERR 22023%saldo a favor en Caja%'
       and exists (select 1 from public.fe_nota_decisiones where comprobante_id = pg_temp.id('n22') and vigente),
       (select v from _j225 where k = 'B10') || ' || ' || (select v from _j225 where k = 'B11') || ' || ' || (select v from _j225 where k = 'B12'));
select pg_temp.cerrar('n22', 'revertir', 'no correspondía');
insert into _j225 select 'B13', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_deshacer(%L, %L)::text', pg_temp.id('n22'), 'prueba 344'));
select pg_temp.ok('106 (344) deshecho el saldo, la nota se puede deshacer como siempre', (select v from _j225 where k = 'B13') like '%deshecho%',
       (select v from _j225 where k = 'B13'));

-- ── 8c. Hallazgo 345: el pago enlazado se borra o cambia → el crédito queda «a revisar» ─────────────────────────────
select pg_temp.abrir('n24', 'f24'); select pg_temp.abrir('n25', 'f25'); select pg_temp.abrir('n26', 'f26');
update public.cash_movements set description = 'Prueba 225 m24 (otra descripción)' where id = pg_temp.id('m24');
select pg_temp.ok('110 (345) cambiar algo que no es plata (descripción) no deja el crédito a revisar',
       (select revisar_en is null from public.supplier_credits where id = pg_temp.cred('n24')), null);
update public.cash_movements set status = 'pendiente' where id = pg_temp.id('m24');
insert into _j225 select 'C1', pg_temp.aplicar('n24', 'p20', 100);
select pg_temp.ok('111 (345) el pago vuelve a pendiente → crédito «a revisar» (pago_cambio) y apply_supplier_credit lo rechaza',
       (select revisar_motivo from public.supplier_credits where id = pg_temp.cred('n24')) = 'pago_cambio'
       and (select v from _j225 where k = 'C1') like 'ERR 22023%a revisar%' and pg_temp.saldo('n24') = 500,
       (select v from _j225 where k = 'C1'));
update public.cash_movements set amount_crc = 4800 where id = pg_temp.id('m25');
insert into _j225 select 'C2', pg_temp.aplicar('n25', 'p20', 100);
select pg_temp.ok('112 (345) el pago cambia de monto → «a revisar» y no se aplica',
       (select revisar_motivo from public.supplier_credits where id = pg_temp.cred('n25')) = 'pago_cambio'
       and (select v from _j225 where k = 'C2') like 'ERR 22023%a revisar%', (select v from _j225 where k = 'C2'));
insert into _j225 select 'C3', pg_temp.ver(pg_temp.quien('owner'), format('select public.delete_movement_cascade(%L, %L)::text', pg_temp.id('m26'), 'prueba 345'));
insert into _j225 select 'C4', pg_temp.aplicar('n26', 'p20', 100);
select pg_temp.ok('113 (345) el pago se borra → fe_pago_movimiento_id vacío, «a revisar» (pago_borrado) y no se aplica',
       (select v from _j225 where k = 'C3') not like 'ERR%'
       and (select fe_pago_movimiento_id is null and revisar_motivo = 'pago_borrado' from public.supplier_credits where id = pg_temp.cred('n26'))
       and (select v from _j225 where k = 'C4') like 'ERR 22023%a revisar%',
       (select v from _j225 where k = 'C3') || ' || ' || (select v from _j225 where k = 'C4'));
select pg_temp.ok('114 (345) la lectura del cruce dice «a revisar» con su motivo',
       pg_temp.reg('RC') like '{%' and pg_temp.caja('RC', 'n26') ->> 'revisar_motivo' = 'pago_borrado'
       and pg_temp.caja('RC', 'n24') ->> 'revisar_motivo' = 'pago_cambio' and pg_temp.caja('RC', 'n7') ->> 'revisar_motivo' is null, null);
insert into _j225 select 'C5', pg_temp.ver(pg_temp.quien('manager'), format('select public.fe_saldo_confirmar(%L, %L)::text', pg_temp.cred('n25'), 'sigue valiendo'));
insert into _j225 select 'C6', pg_temp.ver(pg_temp.quien('contador'), format('select public.fe_saldo_confirmar(%L, %L)::text', pg_temp.cred('n25'), 'x'));
insert into _j225 select 'C7', pg_temp.ver(pg_temp.quien('contador'), format('select public.fe_saldo_confirmar(%L, %L)::text', pg_temp.cred('n25'), 'el monto se corrigió, la nota sigue'));
insert into _j225 select 'C8', pg_temp.aplicar('n25', 'p20', 100);
select pg_temp.ok('115 (345) confirmar: manager 42501, sin por qué 22023; el contador confirma (bitácora) y recién ahí se aplica',
       (select v from _j225 where k = 'C5') like 'ERR 42501%' and (select v from _j225 where k = 'C6') like 'ERR 22023%'
       and (select v from _j225 where k = 'C7') like '%confirmado%' and (select v from _j225 where k = 'C8') not like 'ERR%'
       and pg_temp.saldo('n25') = 200
       and exists (select 1 from public.fe_saldo_bitacora b where b.credito_id = pg_temp.cred('n25') and b.accion = 'confirmar'
                   and b.motivo = 'pago_cambio' and b.rol = 'contador'),
       (select v from _j225 where k = 'C5') || ' || ' || (select v from _j225 where k = 'C7') || ' || ' || (select v from _j225 where k = 'C8'));
-- ronda 4 (H1): «Sigue valiendo» vuelve a armar el saldo: con el pago en pendiente o borrado NO se confirma
insert into _j225 select 'C9', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_saldo_confirmar(%L, %L)::text', pg_temp.cred('n24'), 'sigue valiendo'));
insert into _j225 select 'C10', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_saldo_confirmar(%L, %L)::text', pg_temp.cred('n26'), 'sigue valiendo'));
select pg_temp.ok('117 (H1) confirmar con el pago en pendiente o borrado → 22023 «No se puede confirmar»; sigue a revisar',
       (select v from _j225 where k = 'C9') like 'ERR 22023%No se puede confirmar%' and (select v from _j225 where k = 'C10') like 'ERR 22023%se borró%'
       and (select revisar_en is not null from public.supplier_credits where id = pg_temp.cred('n24')),
       (select v from _j225 where k = 'C9') || ' || ' || (select v from _j225 where k = 'C10'));
select pg_temp.ok('116 (345) un crédito a revisar se puede deshacer (sin nada aplicado)', pg_temp.cerrar('n24', 'revertir', 'el pago cambió: no correspondía') like '%cerrado%', null);

-- ── 8d. Ronda 4 (verificador): H1 el vínculo se cae por fuera de Caja · H3 approved_at · H4 texto · H5 deshacer ───
create function pg_temp.rev(nota text) returns text language sql as
$$ select coalesce(revisar_motivo, 'NULL') from public.supplier_credits where id = pg_temp.cred(nota) $$;
grant execute on function pg_temp.rev(text) to public;
select pg_temp.abrir('n28', 'f28'); select pg_temp.abrir('n29', 'f29'); select pg_temp.abrir('n30', 'f30');
select pg_temp.abrir('n31', 'f31'); select pg_temp.abrir('n36', 'f36');
-- (a) la NOTA se reclasifica «otra empresa»
insert into _j225 select 'H1a', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_reclasificar(%L, %L, null, %L)::text', pg_temp.id('n28'), 'otra_empresa', 'no es nuestra'));
insert into _j225 select 'H1a2', pg_temp.aplicar('n28', 'p21', 100);
select pg_temp.ok('120 (H1a) la nota pasa a «otra empresa» → crédito a revisar (vinculo_cambio) y no se aplica',
       (select v from _j225 where k = 'H1a') not like 'ERR%' and pg_temp.rev('n28') = 'vinculo_cambio'
       and (select v from _j225 where k = 'H1a2') like 'ERR 22023%a revisar%' and pg_temp.saldo('n28') = 300,
       (select v from _j225 where k = 'H1a') || ' || ' || pg_temp.rev('n28') || ' || ' || (select v from _j225 where k = 'H1a2'));
-- (b) la FACTURA se pasa a otro local
insert into _j225 select 'H1b', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_reclasificar(%L, %L, %L, %L)::text', pg_temp.id('f29'), 'otro_local', 'prueba-225b', 'era de b'));
insert into _j225 select 'H1b2', pg_temp.aplicar('n29', 'p21', 100);
select pg_temp.ok('121 (H1b) la factura pasa a otro local → a revisar y no se aplica',
       (select v from _j225 where k = 'H1b') not like 'ERR%' and pg_temp.rev('n29') = 'vinculo_cambio' and (select v from _j225 where k = 'H1b2') like 'ERR 22023%a revisar%',
       (select v from _j225 where k = 'H1b') || ' || ' || pg_temp.rev('n29') || ' || ' || (select v from _j225 where k = 'H1b2'));
-- (c) un CAJERO desvincula la foto del pago (la factura queda sin pago)
grant select, update on public.documents to authenticated;   -- (lo que tiene authenticated en prod: role_table_grants)
insert into _j225 select 'H1c', pg_temp.ver(pg_temp.quien('cajero'), format('update public.documents set linked_movement_id = null where linked_movement_id = %L returning ''ok''', pg_temp.id('m30')));
insert into _j225 select 'H1c2', pg_temp.aplicar('n30', 'p21', 100);
select pg_temp.ok('122 (H1c) la foto se desvincula del pago → a revisar y no se aplica',
       pg_temp.rev('n30') = 'vinculo_cambio' and (select v from _j225 where k = 'H1c2') like 'ERR 22023%a revisar%',
       coalesce((select v from _j225 where k = 'H1c'), 'NULL') || ' || ' || pg_temp.rev('n30') || ' || ' || (select v from _j225 where k = 'H1c2'));
-- (d) fe_cruce_deshacer: la recepción elegida a mano deja de valer
insert into _j225 select 'H1d0', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_cruce_resolver(%L, %L, %L, 0, %L)::text', pg_temp.id('f32'), 'elegir', pg_temp.id('d32'), 'pagó con descuento'));
insert into _j225 select 'H1d1', pg_temp.abrir('n32', 'f32');
insert into _j225 select 'H1d', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_cruce_deshacer(%L, %L)::text', pg_temp.id('f32'), 'no era esa'));
insert into _j225 select 'H1d2', pg_temp.aplicar('n32', 'p21', 100);
select pg_temp.ok('123 (H1d) fe_cruce_deshacer (la factura se queda sin pago) → a revisar y no se aplica',
       (select v from _j225 where k = 'H1d1') like '%abierto%' and (select v from _j225 where k = 'H1d') like '%deshecha%'
       and pg_temp.rev('n32') = 'vinculo_cambio' and (select v from _j225 where k = 'H1d2') like 'ERR 22023%a revisar%',
       (select string_agg(k || '=' || left(v, 90), ' | ' order by k) from _j225 where k like 'H1d%'));
-- (e) pago agrupado: se deshace el grupo (las facturas quedan sin pago)
insert into _j225 select 'H1e0', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_pago_grupo_confirmar(%L, %L)::text', pg_temp.id('m33'), array[pg_temp.id('f33'), pg_temp.id('f34')]));
insert into _j225 select 'H1e1', pg_temp.abrir('n33', 'f33');
insert into _j225 select 'H1e', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_pago_grupo_deshacer(%L, %L)::text', pg_temp.id('m33'), 'no era ese pago'));
insert into _j225 select 'H1e2', pg_temp.aplicar('n33', 'p21', 100);
select pg_temp.ok('124 (H1e) se deshace el pago agrupado → a revisar y no se aplica',
       (select v from _j225 where k = 'H1e1') like '%abierto%' and (select v from _j225 where k = 'H1e') not like 'ERR%'
       and pg_temp.rev('n33') = 'vinculo_cambio' and (select v from _j225 where k = 'H1e2') like 'ERR 22023%a revisar%',
       (select string_agg(k || '=' || left(v, 90), ' | ' order by k) from _j225 where k like 'H1e%'));
-- (f) la foto se desvincula y la factura se AGRUPA en otro pago: está pagada, pero por OTRO pago
update public.documents set linked_movement_id = null where linked_movement_id = pg_temp.id('m31');
update public.supplier_credits set revisar_en = null, revisar_motivo = null where id = pg_temp.cred('n31');   -- (como si nadie lo hubiera marcado)
select pg_temp.fe('f37', 37, 1, 'prueba-225a', pg_temp.tt(3), 1000);
select pg_temp.pago('m37', 's1', 'prueba-225a', 5700, pg_temp.tt(5));   -- 5000 − 300 + 1000
insert into _j225 select 'H1f0', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_pago_grupo_confirmar(%L, %L)::text', pg_temp.id('m37'), array[pg_temp.id('f31'), pg_temp.id('f37')]));
insert into _j225 select 'H1fr', pg_temp.rev('n31');
update public.supplier_credits set revisar_en = null, revisar_motivo = null where id = pg_temp.cred('n31');   -- solo queda la revalidación
insert into _j225 select 'H1f', pg_temp.aplicar('n31', 'p21', 100);
select pg_temp.ok('125 (H1f) la factura queda pagada por OTRO pago (agrupado) → marcado y, aunque no lo estuviera, al aplicar no pasa',
       (select v from _j225 where k = 'H1f0') like '%confirmado%' and (select v from _j225 where k = 'H1fr') = 'vinculo_cambio'
       and (select v from _j225 where k = 'H1f') like 'ERR 22023%a revisar (la nota, la factura o su pago cambiaron)%',
       (select string_agg(k || '=' || left(v, 90), ' | ' order by k) from _j225 where k like 'H1f%'));
-- (g) lo que NINGÚN trigger marca: Hacienda rechaza la nota → solo la revalidación al aplicar lo frena
insert into public.fe_respuestas (clave, mensaje, fuente, huella) values (pg_temp.clave(136), 'rechazado', 'prueba-225', md5('r225') || md5('r225b'));
insert into _j225 select 'H1g', pg_temp.aplicar('n36', 'p21', 100);
select pg_temp.ok('126 (H1g) Hacienda rechaza la nota (sin trigger): la revalidación al aplicar la frena',
       pg_temp.rev('n36') = 'NULL' and (select v from _j225 where k = 'H1g') like 'ERR 22023%a revisar (la nota, la factura o su pago cambiaron)%',
       pg_temp.rev('n36') || ' || ' || (select v from _j225 where k = 'H1g'));
select pg_temp.ok('127 (H1) «Sigue valiendo» no confirma un saldo cuyo vínculo se cayó',
       pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_saldo_confirmar(%L, %L)::text', pg_temp.cred('n30'), 'sigue valiendo')) like 'ERR 22023%No se puede confirmar%', null);
-- H3 · approved_at cambia
select pg_temp.abrir('n35', 'f35');
update public.cash_movements set approved_at = pg_temp.tt(10) where id = pg_temp.id('m35');
select pg_temp.ok('128 (H3) approved_at del pago cambia → a revisar (pago_cambio)', pg_temp.rev('n35') = 'pago_cambio', pg_temp.rev('n35'));
-- H4 · un crédito con algo aplicado y cerrado: el aviso dice qué hacer de verdad
select pg_temp.cerrar('n7', 'descontado', 'ya se usó todo');
insert into _j225 select 'H4', pg_temp.decidir('n7', 'efecto', null, null, true);
select pg_temp.ok('129 (H4) nota con saldo ya usado en Caja: «hablalo con el contador», no «reabrilo y deshacelo»',
       (select v from _j225 where k = 'H4') like 'ERR 22023%ya se usó en Caja%contador%' and (select v from _j225 where k = 'H4') not like '%reabrilo%',
       (select v from _j225 where k = 'H4'));
-- H5 · deshacer lo decidido de la nota NO principal de una diferencia con saldo vivo
update public.fe_nota_decisiones set vigente = false, reemplazada_por = (select owner_id from _c225), reemplazada_en = now() where comprobante_id = pg_temp.id('nXa') and vigente;
insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, descontado, nota, por, rol)
select pg_temp.id('nXa'), 'prueba-225a', 'efecto', null, 'ajuste_precio', false, 'cargada directo (prueba H5)', owner_id, 'owner' from _c225;
insert into _j225 select 'H5', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_nota_deshacer(%L, %L)::text', pg_temp.id('nXa'), 'prueba H5'));
select pg_temp.ok('130 (H5) deshacer una nota que está DENTRO de una diferencia (no es la principal) → 22023',
       (select v from _j225 where k = 'H5') like 'ERR 22023%saldo a favor%' and exists (select 1 from public.fe_nota_decisiones where comprobante_id = pg_temp.id('nXa') and vigente),
       (select v from _j225 where k = 'H5'));
-- la lista tampoco ofrece la nota NO principal si después queda sola (el pago pasa a ser anterior a las dos notas)
update public.cash_movements set created_at = pg_temp.tt(2) where id = pg_temp.id('mX');
select pg_temp.reg('RH5');
select pg_temp.ok('131 (344) una nota que está dentro de una diferencia viva no se ofrece sola aunque ahora sea posterior',
       pg_temp.det('RH5', 'nXa') = 'AUSENTE', pg_temp.det('RH5', 'nXa'));

-- ── 8e. Ronda 5: el saldo nunca supera la diferencia real de hoy (V22, V20) y huecos de la revalidación ────────────
create function pg_temp.sinmarca(nota text) returns void language sql as
$$ update public.supplier_credits set revisar_en = null, revisar_motivo = null where id = pg_temp.cred(nota) $$;
grant execute on function pg_temp.sinmarca(text) to public;
-- V22 · ND posterior
insert into _j225 select 'R5a', pg_temp.abrir('n40b', 'f40', 'se pagó el total');
select pg_temp.fe('nd40', 146, 1, 'prueba-225a', pg_temp.tt(9), 300, 'nota_debito', pg_temp.clave(40), '01');
insert into _j225 select 'R5b', pg_temp.rev('n40b');
insert into _j225 select 'R5c', pg_temp.aplicar('n40b', 'p22', 100);
select pg_temp.sinmarca('n40b');
insert into _j225 select 'R5d', pg_temp.aplicar('n40b', 'p22', 100);
select pg_temp.ok('140 (V22) ND de ₡300 después de abrir una diferencia de ₡1000 → a revisar y no se aplica; la real (₡700) a la vista',
       (select v from _j225 where k = 'R5a') like '%"monto": 1000%abierto%' and (select v from _j225 where k = 'R5b') = 'vinculo_cambio'
       and (select v from _j225 where k = 'R5c') like 'ERR 22023%a revisar%'
       and (select v from _j225 where k = 'R5d') like 'ERR 22023%diferencia real hoy es ₡700, menos que el saldo de ₡1000%'
       and pg_temp.saldo('n40b') = 1000,
       (select string_agg(k || '=' || left(v, 140), ' | ' order by k) from _j225 where k like 'R5%'));
-- V20 · el pago baja y el contador confirma
insert into _j225 select 'R6a', pg_temp.abrir('n41', 'f41', 'se pagó el total');
update public.cash_movements set amount_crc = 9700 where id = pg_temp.id('m41');
insert into _j225 select 'R6b', pg_temp.ver(pg_temp.quien('contador'), format('select public.fe_saldo_confirmar(%L, %L)::text', pg_temp.cred('n41'), 'sigue valiendo'));
select pg_temp.sinmarca('n41');
insert into _j225 select 'R6c', pg_temp.aplicar('n41', 'p22', 1000);
select pg_temp.ok('141 (V20) el pago baja a ₡9700: el contador NO puede confirmar ₡1000 y al aplicar tampoco pasa (real ₡700)',
       (select v from _j225 where k = 'R6a') like '%"monto": 1000%abierto%'
       and (select v from _j225 where k = 'R6b') like 'ERR 22023%No se puede confirmar: la diferencia real hoy es ₡700%'
       and (select v from _j225 where k = 'R6c') like 'ERR 22023%diferencia real hoy es ₡700%' and pg_temp.saldo('n41') = 1000,
       (select string_agg(k || '=' || left(v, 140), ' | ' order by k) from _j225 where k like 'R6%'));
-- si la diferencia SUBE, el crédito no se agranda solo
insert into _j225 select 'R7a', pg_temp.abrir('n42', 'f42', 'se pagó de más');
update public.cash_movements set amount_crc = 10000 where id = pg_temp.id('m42');
insert into _j225 select 'R7b', pg_temp.ver(pg_temp.quien('contador'), format('select public.fe_saldo_confirmar(%L, %L)::text', pg_temp.cred('n42'), 'el pago se corrigió'));
insert into _j225 select 'R7c', pg_temp.aplicar('n42', 'p22', 500);
select pg_temp.ok('142 la diferencia sube a ₡1000: se confirma, el crédito sigue en ₡500 y se aplican ₡500',
       (select v from _j225 where k = 'R7a') like '%"monto": 500%abierto%' and (select v from _j225 where k = 'R7b') like '%confirmado%'
       and (select v from _j225 where k = 'R7c') not like 'ERR%'
       and (select amount_crc from public.supplier_credits where id = pg_temp.cred('n42')) = 500 and pg_temp.saldo('n42') = 0,
       (select string_agg(k || '=' || left(v, 140), ' | ' order by k) from _j225 where k like 'R7%'));
-- huecos de la revalidación (verificador): estado, local y la prioridad de «el pago se borró»
select pg_temp.abrir('n43', 'f43'); select pg_temp.abrir('n44', 'f44'); select pg_temp.abrir('n45', 'f45');
update public.cash_movements set location_id = 'prueba-225b' where id = pg_temp.id('m43');   -- factura en a, pago en b → «otro_local»
select pg_temp.sinmarca('n43');
insert into _j225 select 'R8', pg_temp.aplicar('n43', 'p22', 100);
select pg_temp.ok('143 revalidación por ESTADO: el pago pasó a otro local (la fila del cruce ya no está «por_abrir») → no se aplica',
       (select v from _j225 where k = 'R8') like 'ERR 22023%cambiaron%', (select v from _j225 where k = 'R8'));
insert into _j225 select 'R9a', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_reclasificar(%L, %L, %L, %L)::text', pg_temp.id('f44'), 'otro_local', 'prueba-225b', 'era de b'));
insert into _j225 select 'R9b', pg_temp.ver(pg_temp.quien('owner'), format('select public.fe_reclasificar(%L, %L, %L, %L)::text', pg_temp.id('n44'), 'otro_local', 'prueba-225b', 'era de b'));
update public.cash_movements set location_id = 'prueba-225b' where id = pg_temp.id('m44');   -- nota, factura y pago en b: «por_abrir» en b
select pg_temp.sinmarca('n44');
insert into _j225 select 'R9', pg_temp.aplicar('n44', 'p22', 100);
select pg_temp.ok('144 revalidación por LOCAL: nota, factura y pago pasaron a otro local → el saldo del local a no se aplica',
       (select v from _j225 where k = 'R9a') not like 'ERR%' and (select v from _j225 where k = 'R9b') not like 'ERR%'
       and (select v from _j225 where k = 'R9') like 'ERR 22023%cambiaron%',
       (select v from _j225 where k = 'R9a') || ' || ' || (select v from _j225 where k = 'R9'));
insert into _j225 select 'R10a', pg_temp.ver(pg_temp.quien('owner'), format('select public.delete_movement_cascade(%L, %L)::text', pg_temp.id('m45'), 'prueba ronda 5'));
select pg_temp.sinmarca('n45');
insert into _j225 select 'R10', pg_temp.aplicar('n45', 'p22', 100);
select pg_temp.ok('145 revalidación: con el pago borrado el aviso dice «el pago de la factura se borró» (antes que el cruce)',
       (select v from _j225 where k = 'R10') like 'ERR 22023%a revisar (el pago de la factura se borró)%', (select v from _j225 where k = 'R10'));

select pg_temp.ok('81 ninguna función nueva escribe cash_movements (I5: insert, update ni delete)',
       not exists (select 1 from pg_proc p where p.proname in ('_fe_saldos_detectar', 'fe_saldos_registro', 'fe_saldo_abrir', 'fe_saldo_cerrar',
                   'fe_saldo_reabrir', '_caja_fecha_pago', '_credito_aplicar_guarda', '_credito_fe_no_borrar', 'fe_nota_decidir',
                   'fe_nota_deshacer', 'fe_saldo_confirmar', '_credito_fe_una_por_nota', '_caja_pago_fe_revisar',
                   '_fe_saldo_vigente', '_fe_saldo_marcar', '_fe_saldo_vinculo_cambio', '_fe_nota_bloqueo_texto')
                   and p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+(public\.)?cash_movements'),
       (select string_agg(p.proname, ',') from pg_proc p where p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+(public\.)?cash_movements'
          and p.proname like any (array['%saldo%', '_caja_fecha_pago', '_credito%'])));

-- ── 9. Guarda, vuelta atrás y reaplicar ────────────────────────────────────────────────────────────────────────────
do $g90$
begin
  begin
    execute @@225_texto@@;
    perform pg_temp.ok('90 la guarda frena si se corre dos veces', false, 'corrió igual');
  exception when others then perform pg_temp.ok('90 la guarda frena si se corre dos veces', sqlerrm like '225: algo de la 225 ya existe%', sqlerrm);
  end;
end
$g90$;
do $g91$
begin
  -- con datos en el registro, la vuelta atrás frena sin la marca de exportado
  begin
    execute @@225_rollback_texto@@;
    perform pg_temp.ok('91 la vuelta atrás frena con datos y sin exportar', false, 'corrió igual');
  exception when others then perform pg_temp.ok('91 la vuelta atrás frena con datos y sin exportar', sqlerrm like '225 rollback:%', sqlerrm);
  end;
end
$g91$;
do $g92$
begin
  perform set_config('satori.rollback_225_exportado', 'si', true);
  execute @@225_rollback_texto@@;
  perform pg_temp.ok('92 vuelta atrás: sin columnas, funciones, triggers ni bitácora; los créditos de NC quedan con saldo 0 (no se aplican en otro local)',
    not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'supplier_credits' and column_name = 'fe_nota_id')
    and to_regprocedure('public.fe_saldos_registro(text)') is null and to_regclass('public.fe_saldo_bitacora') is null
    and not exists (select 1 from pg_trigger where tgname in ('trg_credito_aplicar_guarda', 'trg_credito_fe_no_borrar',
                                                              'trg_credito_fe_una_por_nota', 'trg_caja_pago_fe_revisar',
                                                              'trg_fe_saldo_vinculo_clasif', 'trg_fe_saldo_vinculo_cruce', 'trg_fe_saldo_vinculo_grupo',
                                                              'trg_fe_saldo_vinculo_foto', 'trg_fe_saldo_vinculo_foto_upd',
                                                              'trg_fe_saldo_vinculo_ref', 'trg_fe_saldo_vinculo_dec'))
    and to_regprocedure('public.fe_saldo_confirmar(uuid,text)') is null and to_regprocedure('public._fe_saldo_vigente(uuid)') is null
    and to_regprocedure('public._fe_nota_bloqueo_texto(uuid)') is null
    and (select count(*) from public.supplier_credits where referencia like 'NC …%') = 26
    and not exists (select 1 from public.supplier_credits s where s.referencia like 'NC …%'
                    and s.amount_crc > coalesce((select sum(a.amount_applied) from public.credit_applications a where a.credit_id = s.id and not a.reversed), 0))
    and (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
          where p.oid = 'public.fe_nota_decidir(uuid,text,uuid,text,text,boolean)'::regprocedure) = '14b46630b6e197f18fe600d14cc71028'
    and (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
          where p.oid = 'public.fe_nota_deshacer(uuid,text)'::regprocedure) = 'b94096cd04f9db5faa897214e405f8f8',
    (select count(*)::text from public.supplier_credits where referencia like 'NC …%'));
  execute @@225_texto@@;
  perform pg_temp.ok('93 reaplicar después de la vuelta atrás', to_regprocedure('public.fe_saldos_registro(text)') is not null, null);
exception when others then
  perform pg_temp.ok('92 vuelta atrás y reaplicar', false, sqlerrm);
end
$g92$;
do $g94$
begin
  begin
    execute @@225_rollback_texto@@;
    create or replace function public.fe_conciliacion(p_location_id text default null, p_dias integer default 120) returns jsonb
      language sql stable as $x$ select '{}'::jsonb $x$;
    execute @@225_texto@@;
    perform pg_temp.ok('94 la guarda frena si fe_conciliacion no es la de la 216', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('94 la guarda frena si fe_conciliacion no es la de la 216', sqlerrm like '225: public.fe_conciliacion no es%', sqlerrm);
  end;
end
$g94$;

do $g96$
begin
  begin
    execute @@225_rollback_texto@@;
    create or replace function public.fe_nota_decidir(p_nota uuid, p_decision text, p_factura uuid default null, p_efecto text default null,
                                                      p_texto text default null, p_descontado boolean default false) returns jsonb
      language sql as $x$ select '{}'::jsonb $x$;
    execute @@225_texto@@;
    perform pg_temp.ok('96 la guarda frena si fe_nota_decidir no es la de la 212', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('96 la guarda frena si fe_nota_decidir no es la de la 212', sqlerrm like '225: public.fe_nota_decidir no es%', sqlerrm);
  end;
end
$g96$;

do $g97$
begin
  begin
    execute @@225_rollback_texto@@;
    create or replace function public.fe_nota_deshacer(p_nota uuid, p_texto text) returns jsonb
      language sql as $x$ select '{}'::jsonb $x$;
    execute @@225_texto@@;
    perform pg_temp.ok('97 la guarda frena si fe_nota_deshacer no es la de la 212 (ronda 3)', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('97 la guarda frena si fe_nota_deshacer no es la de la 212 (ronda 3)', sqlerrm like '225: public.fe_nota_deshacer no es%', sqlerrm);
  end;
end
$g97$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 600) end as detalle from _r225 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r225;
rollback;
