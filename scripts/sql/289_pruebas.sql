-- 289_pruebas · Cuenta corriente fase 3: «⚠ REVISAR» en Pendientes (reclasificación y rechazo de Hacienda), aviso de ND y
-- marca que conserva la cuenta. STAGING (con la 286 viva) en UNA transacción descartada: aplica la 289, corre los casos,
-- cada MUTACIÓN (función rota a propósito en una subtransacción que se deshace), mide P2, aplica el rollback y termina en
-- un error que descarta todo. Nunca prod. Se arma con scripts/sql/289_pruebas.py. Resultado: «289-OK …» o «289-FALLAN …».
--
-- MARCADORES: «-- @@289@@» → cuerpo de la 289 sin begin/commit; «-- @@289R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p289a y p289b. OW owner (el primero activo) · CA cajero A · CB cajero B · CO contador.
-- Proveedores S1 (marcado, ₡, Mensual, cuenta a7760), S2 (sin marca), S3 (marcado sin cuenta nunca), S4 (para la marca:
-- desmarcar y volver a marcar sin cuenta), S5 (marcado, para «ya cargado a mano»), S6 (marcado: cuenta de S12), S7 (marcado y
-- desmarcado: su ND no avisa), S8 (su cuenta anterior deja de ser válida: cuenta ficticia p289cta).

-- foto de cash_movements ANTES de todo
create temp table _cm0 on commit drop as select id, md5(to_jsonb(m)::text) as h from public.cash_movements m;
create temp table _cpf0 on commit drop as select comprobante_id, md5(to_jsonb(p)::text) as h from public.caja_pendiente_fe p;
-- @@289@@   (aquí va el cuerpo de la 289 sin begin/commit)
create temp table _r289 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r289 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
select pg_temp.r('A0 aplicar la 289 no cambia cash_movements ni caja_pendiente_fe',
  (select count(*) from public.cash_movements) = (select count(*) from _cm0)
  and not exists (select 1 from _cm0 o join public.cash_movements m on m.id = o.id where md5(to_jsonb(m)::text) <> o.h)
  and (select count(*) from public.caja_pendiente_fe) = (select count(*) from _cpf0)
  and not exists (select 1 from _cpf0 o join public.caja_pendiente_fe p on p.comprobante_id = o.comprobante_id where md5(to_jsonb(p)::text) <> o.h));
create temp table _k289 (k text primary key, id uuid) on commit drop;
grant select on _k289 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k289 where k = p_k $f$;
create sequence pg_temp.s289 start 100;
insert into _k289 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CA', '00000000-0000-4000-8289-0000000000ca'), ('CB', '00000000-0000-4000-8289-0000000000cb'),
  ('CO', '00000000-0000-4000-8289-0000000000c0');
insert into public.locations (id, name) values ('p289a', 'Local Ficticio A'), ('p289b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k289 where k in ('CA', 'CB', 'CO');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CA', 'cajero'), ('CB', 'cajero'), ('CO', 'contador')) x(k, rol)
 where p.id = pg_temp.k(x.k);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('CA'), 'p289a', true), (pg_temp.k('CB'), 'p289b', true);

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
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000289' || lpad(n::text, 2, '0') $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '191226' || '310100028900' || lpad(n::text, 20, '0') || '1' || lpad(((n * 7919 + 13) % 100000000)::text, 8, '0') $$;
create function pg_temp.prov(k text, n integer, ciclo text) returns void language plpgsql as $$
declare i uuid := ('00000000-0000-4000-8289-0000000c' || lpad(n::text, 4, '0'))::uuid;
begin
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (id, name, cedula, ciclo_pago) values (i, 'Servicio de prueba 289-' || n, pg_temp.ced(n), ciclo);
  perform set_config('satori.proveedor_231', '', true);
  insert into public.fe_emisor_proveedor (cedula, supplier_id, activo, actualizado_en) values (pg_temp.ced(n), i, true, now())
    on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true;
  insert into _k289 values (k, i);
end $$;
-- FE `k` del emisor del proveedor `emisor`, emitida en `fecha`
create function pg_temp.fe(k text, emisor integer, fecha timestamptz, total numeric, tipo text default 'factura',
                           loc text default 'p289a', ref text default null, estado text default 'ok') returns uuid language plpgsql as $$
declare i uuid; n integer := nextval('pg_temp.s289');
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, condicion_venta, plazo_credito, total_venta_neta, total_impuesto,
                                      total_comprobante, ref_clave, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), case when estado = 'ok' then fecha end, pg_temp.ced(emisor),
          'Servicio de prueba 289-' || emisor, 'CRC', 1, '02', '30', total, 0, total, ref, 'prueba-289/' || n || '.xml',
          md5('289-' || n) || md5('289b-' || n), estado, case when estado <> 'ok' then 'fecha ilegible (prueba)' end, 'prueba-289', fecha)
  returning id into i;
  insert into _k289 as t values (k, i) on conflict on constraint _k289_pkey do update set id = excluded.id;
  return i;
end $$;
create function pg_temp.mov(fe text) returns public.cash_movements language sql as $$
  select m.* from public.caja_pendiente_fe p join public.cash_movements m on m.id = p.cash_movement_id where p.comprobante_id = pg_temp.k(fe) $$;
create function pg_temp.pend(fe text) returns public.caja_pendiente_fe language sql as $$
  select p.* from public.caja_pendiente_fe p where p.comprobante_id = pg_temp.k(fe) $$;
-- todo el movimiento menos la descripción y updated_at (lo que NUNCA puede cambiar)
create function pg_temp.resto(m public.cash_movements) returns text language sql as $$
  select md5((to_jsonb(m) - 'description' - 'updated_at')::text) $$;
create function pg_temp.nuevo(p text) returns text language sql as $$ select p || '-' || nextval('pg_temp.s289') $$;
create function pg_temp.reclasificar(fe text, clase text, destino text default null) returns jsonb language sql as $$
  select pg_temp.como(pg_temp.k('OW'), format('public.fe_reclasificar(%L, %L, %L, %L)', pg_temp.k(fe), clase, destino, 'prueba 289')) $$;
create function pg_temp.rechazar(fe text, msj text default 'rechazado') returns jsonb language sql as $$
  select public.fe_respuesta_registrar(jsonb_build_object('fuente', 'prueba-289', 'lote', 'p289',
    'respuesta', jsonb_build_object('clave', (select clave from public.fe_comprobantes where id = pg_temp.k(fe)), 'mensaje', msj,
                                    'detalle', 'prueba 289', 'receptor_cedula', '3101999999'))) $$;
create function pg_temp.veces(hay text, aguja text) returns integer language sql immutable as $$
  select (length(hay) - length(replace(hay, aguja, ''))) / greatest(length(aguja), 1) $$;

-- ── chequeos reutilizables (casos y mutaciones usan los mismos; cada uno crea sus propias FE) ─────────────────────
-- S05: reclasificada a otra empresa / personal → «revisar» y aviso; monto, estado, fecha y cuenta iguales
create function pg_temp.chk_s05() returns boolean language plpgsql as $$
declare a text := pg_temp.nuevo('S05a'); b text := pg_temp.nuevo('S05b'); ra text; rb text; ok boolean;
begin
  perform pg_temp.fe(a, 1, now() + interval '1 minute', 10000); perform pg_temp.fe(b, 1, now() + interval '1 minute', 10001);
  ra := pg_temp.resto(pg_temp.mov(a)); rb := pg_temp.resto(pg_temp.mov(b));
  perform pg_temp.reclasificar(a, 'otra_empresa'); perform pg_temp.reclasificar(b, 'personal');
  ok := (pg_temp.pend(a)).estado = 'revisar' and (pg_temp.pend(b)).estado = 'revisar'
    and (pg_temp.mov(a)).description like '⚠ REVISAR: esta factura se pasó a otra empresa. · Servicio de prueba 289-1 · FE %'
    and (pg_temp.mov(b)).description like '⚠ REVISAR: esta factura se pasó a personal. · %'
    and pg_temp.resto(pg_temp.mov(a)) = ra and pg_temp.resto(pg_temp.mov(b)) = rb
    and (pg_temp.mov(a)).status = 'pendiente' and (pg_temp.mov(a)).amount_crc = 10000;
  return ok;
end $$;
-- S06: otro local → aviso «otro local»; el pendiente sigue en su local (no se mueve plata)
create function pg_temp.chk_s06() returns boolean language plpgsql as $$
declare a text := pg_temp.nuevo('S06'); ra text;
begin
  perform pg_temp.fe(a, 1, now() + interval '2 minutes', 11000);
  ra := pg_temp.resto(pg_temp.mov(a));
  perform pg_temp.reclasificar(a, 'otro_local', 'p289b');
  return (pg_temp.pend(a)).estado = 'revisar' and (pg_temp.mov(a)).description like '⚠ REVISAR: esta factura se pasó a otro local. · %'
    and (pg_temp.mov(a)).location_id = 'p289a' and pg_temp.resto(pg_temp.mov(a)) = ra;
end $$;
-- S07: rechazo de Hacienda → aviso; con el pendiente ya pagado, la fila a «revisar» pero la descripción NO se toca
create function pg_temp.chk_s07() returns boolean language plpgsql as $$
declare a text := pg_temp.nuevo('S07a'); b text := pg_temp.nuevo('S07b'); ra text; db text; rb text;
begin
  perform pg_temp.fe(a, 1, now() + interval '3 minutes', 12000); perform pg_temp.fe(b, 1, now() + interval '3 minutes', 12001);
  ra := pg_temp.resto(pg_temp.mov(a));
  update public.cash_movements set status = 'aprobado' where id = (pg_temp.mov(b)).id;
  db := (pg_temp.mov(b)).description; rb := pg_temp.resto(pg_temp.mov(b));
  perform pg_temp.rechazar(a); perform pg_temp.rechazar(b);
  return (pg_temp.pend(a)).estado = 'revisar' and (pg_temp.pend(a)).motivo like 'Hacienda rechazó esta factura%'
    and (pg_temp.mov(a)).description like '⚠ REVISAR: Hacienda rechazó esta factura. No pagar sin confirmar. · Servicio de prueba 289-1 · FE %'
    and pg_temp.resto(pg_temp.mov(a)) = ra
    and (pg_temp.pend(b)).estado = 'revisar' and (pg_temp.mov(b)).description = db and pg_temp.resto(pg_temp.mov(b)) = rb;
end $$;
-- idempotencia: el mismo aviso dos veces (reclasificar ida y vuelta, volver a llamar, actualizar la respuesta) no duplica
create function pg_temp.chk_idem() returns boolean language plpgsql as $$
declare a text := pg_temp.nuevo('ID'); av text := '⚠ REVISAR: esta factura se pasó a otra empresa.';
begin
  perform pg_temp.fe(a, 1, now() + interval '4 minutes', 13000);
  perform pg_temp.reclasificar(a, 'otra_empresa'); perform pg_temp.reclasificar(a, 'normal'); perform pg_temp.reclasificar(a, 'otra_empresa');
  perform public._fe_pendiente_revisar_aviso(pg_temp.k(a), av, 'x');
  perform pg_temp.rechazar(a);
  update public.fe_respuestas set mensaje = 'rechazado' where clave = (select clave from public.fe_comprobantes where id = pg_temp.k(a));
  return pg_temp.veces((pg_temp.mov(a)).description, av) = 1
    and pg_temp.veces((pg_temp.mov(a)).description, '⚠ REVISAR: Hacienda rechazó') = 1
    and pg_temp.veces((pg_temp.mov(a)).description, '· Servicio de prueba 289-1 · FE ') = 1;
end $$;
-- no toca un movimiento que no creó la 272: (a) «ya_cargado» (pago a mano), (b) una fila que apunta a un movimiento sin
-- grupo y (c) una que apunta a un movimiento unido a la factura por OTRO origen (211) — (b) y (c) forzadas a propósito
create function pg_temp.chk_ajeno() returns boolean language plpgsql as $$
declare a text := pg_temp.nuevo('AJa'); b text := pg_temp.nuevo('AJb'); c text := pg_temp.nuevo('AJc');
        v_m uuid := gen_random_uuid(); v_m2 uuid := gen_random_uuid(); v_m3 uuid := gen_random_uuid(); h1 text; h2 text; h3 text;
begin
  insert into public.cash_movements (id, client_op_id, created_by, movement_type, amount_crc, amount_usd, currency, description, supplier_id,
                                     supplier_name, method, caja_origen, status, location_id, created_at, updated_at, classification)
  values (v_m, v_m, pg_temp.k('OW'), 'egreso_operativo', 14000, 0, 'CRC', 'Cargado a mano 289', pg_temp.k('S5'), 'Servicio de prueba 289-5',
          'Transferencia', 'Banco', 'pendiente', 'p289a', now(), now(), 'operativa'),
         (v_m2, v_m2, pg_temp.k('OW'), 'egreso_operativo', 777, 0, 'CRC', 'Cargado a mano 289 ajeno', null, null,
          'Transferencia', 'Banco', 'pendiente', 'p289a', now(), now(), 'operativa'),
         (v_m3, v_m3, pg_temp.k('OW'), 'egreso_operativo', 778, 0, 'CRC', 'Cargado a mano 289 otro origen', null, null,
          'Transferencia', 'Banco', 'pendiente', 'p289a', now(), now(), 'operativa');
  perform pg_temp.fe(a, 5, now() + interval '5 minutes', 14000);
  perform pg_temp.fe(b, 5, now() + interval '5 minutes', 14001);
  perform pg_temp.fe(c, 5, now() + interval '5 minutes', 14002);
  update public.caja_pendiente_fe set cash_movement_id = v_m2 where comprobante_id = pg_temp.k(b);
  update public.caja_pendiente_fe set cash_movement_id = v_m3 where comprobante_id = pg_temp.k(c);
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota, origen,
                                     vigente, deshecho_por, deshecho_en)
  values (v_m3, pg_temp.k(c), 'p289a', pg_temp.k('OW'), 'owner', 'prueba 289', 'candidato_211', false, pg_temp.k('OW'), now());
  select md5(to_jsonb(m)::text) into h1 from public.cash_movements m where m.id = v_m;
  select md5(to_jsonb(m)::text) into h2 from public.cash_movements m where m.id = v_m2;
  select md5(to_jsonb(m)::text) into h3 from public.cash_movements m where m.id = v_m3;
  perform pg_temp.reclasificar(a, 'otra_empresa'); perform pg_temp.rechazar(b); perform pg_temp.rechazar(c);
  return (pg_temp.pend(a)).estado = 'ya_cargado' and (pg_temp.pend(a)).pago_mano_id = v_m
    and (select md5(to_jsonb(m)::text) from public.cash_movements m where m.id = v_m) = h1
    and (select md5(to_jsonb(m)::text) from public.cash_movements m where m.id = v_m2) = h2
    and (select md5(to_jsonb(m)::text) from public.cash_movements m where m.id = v_m3) = h3
    and (pg_temp.pend(b)).estado = 'revisar' and (pg_temp.pend(c)).estado = 'revisar';
end $$;
-- un error en el aviso NO frena la reclasificación ni la ingesta de la respuesta (la fila queda «revisar» con el motivo)
create function pg_temp.chk_error() returns boolean language plpgsql as $$
declare a text := pg_temp.nuevo('ERa'); b text := pg_temp.nuevo('ERb'); v_def text := pg_get_functiondef('public._fe_pendiente_revisar_aviso(uuid,text,text)'::regprocedure);
        r1 jsonb; r2 jsonb; ok boolean;
begin
  perform pg_temp.fe(a, 1, now() + interval '6 minutes', 15000); perform pg_temp.fe(b, 1, now() + interval '6 minutes', 15001);
  execute replace(v_def, 'if p_comprobante is null', 'raise exception ''falla de prueba 289''; if p_comprobante is null');
  r1 := pg_temp.reclasificar(a, 'personal');
  begin r2 := pg_temp.rechazar(b); exception when others then r2 := jsonb_build_object('error', sqlerrm); end;
  ok := r1 ->> 'resultado' = 'personal' and r2 ->> 'resultado' = 'nuevo'
    and exists (select 1 from public.fe_clasificaciones k where k.comprobante_id = pg_temp.k(a) and k.vigente and k.clase = 'personal')
    and exists (select 1 from public.fe_respuestas x where x.clave = (select clave from public.fe_comprobantes where id = pg_temp.k(b)))
    and (pg_temp.pend(a)).estado = 'revisar' and (pg_temp.pend(a)).motivo like '%el aviso falló%'
    and (pg_temp.pend(b)).estado = 'revisar' and (pg_temp.pend(b)).motivo like '%el aviso falló%'
    and (pg_temp.mov(a)).description not like '⚠%';
  execute v_def;
  return ok;
end $$;
-- S12: ND de un servicio marcado → UNA fila «revisar» sin movimiento; ningún movimiento nuevo; idempotente al releer
create function pg_temp.chk_nd() returns boolean language plpgsql as $$
declare f text := pg_temp.nuevo('NDf'); d text := pg_temp.nuevo('NDd'); n0 integer; v_cons text;
begin
  perform pg_temp.fe(f, 1, now() + interval '7 minutes', 16000);
  select consecutivo into v_cons from public.fe_comprobantes where id = pg_temp.k(f);
  select count(*) into n0 from public.cash_movements;
  perform pg_temp.fe(d, 1, now() + interval '8 minutes', 2500, 'nota_debito', 'p289a', v_cons);
  update public.fe_comprobantes set fecha_emision = fecha_emision + interval '1 second' where id = pg_temp.k(d);
  return (pg_temp.pend(d)).estado = 'revisar' and (pg_temp.pend(d)).cash_movement_id is null and (pg_temp.pend(d)).monto = 2500
    and (pg_temp.pend(d)).supplier_id = pg_temp.k('S1') and (pg_temp.pend(d)).motivo like 'nota de débito de un servicio (de la factura ' || v_cons || ')%'
    and (select count(*) from public.cash_movements) = n0
    and (select count(*) from public.caja_pendiente_fe p where p.comprobante_id = pg_temp.k(d)) = 1;
end $$;
-- ND que NO avisa: sin marca, antes de la marca, otra empresa, rechazada, lectura en revisar
create function pg_temp.chk_nd_no() returns boolean language plpgsql as $$
declare a text := pg_temp.nuevo('NNa'); b text := pg_temp.nuevo('NNb'); c text := pg_temp.nuevo('NNc'); e text := pg_temp.nuevo('NNe');
        g text := pg_temp.nuevo('NNg');
begin
  perform pg_temp.fe(g, 7, now() + interval '9 minutes', 899, 'nota_debito');                       -- S7 marcado y desmarcado
  perform pg_temp.fe(a, 2, now() + interval '9 minutes', 900, 'nota_debito');                       -- S2 sin marca
  perform pg_temp.fe(b, 1, now() - interval '2 days', 901, 'nota_debito');                          -- antes de la marca
  perform pg_temp.fe(c, 1, now() + interval '9 minutes', 902, 'nota_debito', 'p289a', null, 'revisar');
  insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, por, rol) values (pg_temp.k(c), 'otra_empresa', 'p289a', pg_temp.k('OW'), 'owner');
  update public.fe_comprobantes set estado_parseo = 'ok', motivo = null, fecha_emision = now() + interval '9 minutes' where id = pg_temp.k(c);
  perform pg_temp.fe(e, 1, now() + interval '9 minutes', 903, 'nota_debito', 'p289a', null, 'revisar');
  return pg_temp.pend(a) is null and pg_temp.pend(b) is null and pg_temp.pend(c) is null and pg_temp.pend(e) is null
    and pg_temp.pend(g) is null;
end $$;
-- marca: sin cuenta conserva la anterior (también después de desmarcar); con cuenta, la nueva; nunca tuvo, ninguna
create function pg_temp.chk_marca() returns boolean language plpgsql as $$
declare r1 jsonb; r2 jsonb; r3 jsonb; r4 jsonb;
begin
  perform pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true, null, %L)', pg_temp.k('S4'), 'a7760'));
  perform pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, false)', pg_temp.k('S4')));
  r1 := pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S4')));
  r2 := pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S4')));
  r3 := pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true, null, %L)', pg_temp.k('S4'), 'a7750'));
  r4 := pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S3')));
  return r1 ->> 'resultado' = 'marcado' and r1 ->> 'account_id' = 'a7760' and (r1 ->> 'cuenta_conservada')::boolean
    and (select account_id from public.proveedor_fe_pendiente_marca where supplier_id = pg_temp.k('S4') and vigente) is not null
    and r2 ->> 'resultado' = 'sin_cambio'
    and r3 ->> 'resultado' = 'marcado' and r3 ->> 'account_id' = 'a7750'
    and (select account_id from public.proveedor_fe_pendiente_marca where supplier_id = pg_temp.k('S4') and vigente) = 'a7750'
    and (r4 ->> 'resultado' in ('marcado', 'sin_cambio')) and (r4 ->> 'account_id') is null;
end $$;

create function pg_temp.chk_cuenta_vieja() returns boolean language plpgsql as $$
declare r jsonb; ok boolean;
begin
  -- marca con la cuenta ficticia, desmarca, la cuenta deja de ser de gasto válida (ya no es hoja) y se vuelve a marcar sin
  -- cuenta: queda SIN cuenta y sin «cuenta_conservada» (no arrastra una cuenta que ya no sirve)
  update public.finance_accounts set is_leaf = true where id = 'p289cta';
  perform pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true, null, %L)', pg_temp.k('S8'), 'p289cta'));
  perform pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, false)', pg_temp.k('S8')));
  update public.finance_accounts set is_leaf = false where id = 'p289cta';
  r := pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S8')));
  ok := r ->> 'resultado' = 'marcado' and (r ->> 'account_id') is null and (r ->> 'cuenta_conservada')::boolean is false
    and (select account_id from public.proveedor_fe_pendiente_marca where supplier_id = pg_temp.k('S8') and vigente) is null;
  update public.finance_accounts set is_leaf = true where id = 'p289cta';
  return ok;
end $$;

-- ── datos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.prov('S1', 1, 'Mensual'), pg_temp.prov('S2', 2, 'Mensual'), pg_temp.prov('S3', 3, null),
       pg_temp.prov('S4', 4, 'Mensual'), pg_temp.prov('S5', 5, 'Mensual'), pg_temp.prov('S6', 6, 'Mensual'),
       pg_temp.prov('S7', 7, 'Mensual'), pg_temp.prov('S8', 8, 'Mensual');
insert into public.finance_accounts (id, name, parent_id, section, is_leaf) values ('p289cta', 'Cuenta ficticia 289', 'utilities', 'expenses', true);
select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true, null, %L)', pg_temp.k('S1'), 'a7760'));
select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k(x))) from unnest(array['S3', 'S5', 'S6', 'S7']) x;
select pg_temp.como(pg_temp.k('OW'), format('public.proveedor_fe_pendiente_marcar(%L, false)', pg_temp.k('S7')));

-- ── casos ──────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('M01 marcar sin cuenta conserva la anterior (también tras desmarcar); con cuenta, la nueva', pg_temp.chk_marca());
select pg_temp.r('M01b la cuenta anterior ya no es válida (no es hoja de gasto): re-marcar queda sin cuenta', pg_temp.chk_cuenta_vieja());
select pg_temp.r('M02 bitácora con la cuenta conservada', exists (select 1 from public.suppliers_bitacora b where b.supplier_id = pg_temp.k('S4')
  and b.columna = 'fe_genera_pendiente' and b.antes = 'no' and b.despues = 'si · a7760'));
select pg_temp.r('M03 el cajero y el contador siguen sin marcar', pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S2')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.proveedor_fe_pendiente_marcar(%L, true)', pg_temp.k('S2')))) = '42501');
select pg_temp.r('M04 una FE nueva del re-marcado sale con la cuenta conservada', pg_temp.fe('M04', 4, now() + interval '30 minutes', 5000) is not null
  and (pg_temp.mov('M04')).account_id = 'a7750');
select pg_temp.r('S05 reclasificada (otra empresa · personal): revisar + aviso; monto y estado iguales', pg_temp.chk_s05());
select pg_temp.r('S06 otro local: revisar + aviso; el pendiente no se mueve', pg_temp.chk_s06());
select pg_temp.r('S07 rechazo de Hacienda: aviso si sigue pendiente; pagado, solo la fila', pg_temp.chk_s07());
select pg_temp.r('I01 idempotente: ningún aviso se repite', pg_temp.chk_idem());
select pg_temp.r('I02 no toca un movimiento que no creó la 272 (pago a mano · fila forzada)', pg_temp.chk_ajeno());
select pg_temp.r('I03 un error en el disparo no frena la reclasificación ni la respuesta', pg_temp.chk_error());
select pg_temp.r('S12 ND de un servicio marcado: fila revisar sin movimiento, idempotente', pg_temp.chk_nd());
select pg_temp.r('S12b ND que no avisa: sin marca · antes de la marca · otra empresa · sin leer', pg_temp.chk_nd_no());
-- ND con error: queda «error» y al releer avisa
do $e$
declare v_def text := pg_get_functiondef('public._fe_nd_servicio_aviso(uuid)'::regprocedure); v_ok boolean;
begin
  execute replace(v_def, 'select * into c from public.fe_comprobantes k where k.id = p_comprobante;',
                  'raise exception ''falla de prueba 289''; select * into c from public.fe_comprobantes k where k.id = p_comprobante;');
  perform pg_temp.fe('NDE', 1, now() + interval '31 minutes', 3100, 'nota_debito');
  v_ok := (pg_temp.pend('NDE')).estado = 'error' and (pg_temp.pend('NDE')).motivo like '%falla de prueba 289%';
  execute v_def;
  update public.fe_comprobantes set fecha_emision = fecha_emision + interval '1 second' where id = pg_temp.k('NDE');
  v_ok := v_ok and (pg_temp.pend('NDE')).estado = 'revisar' and (pg_temp.pend('NDE')).cash_movement_id is null;
  perform pg_temp.r('S12c ND con error: no frena la ingesta, queda «error» y al releer avisa', v_ok);
end $e$;
-- cuenta corriente (lectura viva de la 286): el par dice «revisar»; S05/S07 fuera del debe; S12 la ND sigue sin pago
select pg_temp.fe('CCf', 1, now() + interval '32 minutes', 20000);
select pg_temp.reclasificar('CCf', 'otra_empresa');
select pg_temp.fe('CCr', 1, now() + interval '32 minutes', 20001);
select pg_temp.rechazar('CCr');
select pg_temp.fe('CC6f', 6, now() + interval '33 minutes', 30000);
select pg_temp.fe('CC6d', 6, now() + interval '33 minutes', 2200, 'nota_debito');
create temp table _mo on commit drop as select * from public._cc_movimientos() where supplier_id in (pg_temp.k('S1'), pg_temp.k('S6'));
select pg_temp.r('CC1 S05/S07 en la cuenta: fuera (reclasificada · rechazada), par revisar', exists (select 1 from _mo where hecho_id = pg_temp.k('CCf') and not dentro and motivo = 'reclasificada')
  and exists (select 1 from _mo where hecho_id = pg_temp.k('CCr') and not dentro and motivo = 'rechazada_hacienda')
  and (select (extra -> 'par' ->> 'revisar')::boolean from _mo where hecho_id = pg_temp.k('CCr')));
select pg_temp.r('CC2 S12 en la cuenta: la ND suma al debe, su par «sin_pago» con revisar', exists (select 1 from _mo where hecho_id = pg_temp.k('CC6d')
  and clase = 'ND' and lado = 'debe' and dentro and extra -> 'par' ->> 'estado' = 'sin_pago' and (extra -> 'par' ->> 'revisar')::boolean));
select pg_temp.r('CC3 S12: la cuenta del servicio queda «factura sin pago»', (select estado_servicio from public._cc_cuentas('p289a')
  where supplier_id = pg_temp.k('S6') and moneda = 'CRC') = 'factura_sin_pago');
-- RLS: el aviso de la ND lo lee el cajero de su local (no el del otro) y nadie escribe
select pg_temp.r('R01 el cajero A lee la ND sin movimiento; el B no', pg_temp.como(pg_temp.k('CA'), format('select count(*) from public.caja_pendiente_fe where comprobante_id = %L and estado = ''revisar'' and cash_movement_id is null', pg_temp.k('CC6d'))) = '1'::jsonb
  and pg_temp.como(pg_temp.k('CB'), format('select count(*) from public.caja_pendiente_fe where comprobante_id = %L', pg_temp.k('CC6d'))) = '0'::jsonb);
select pg_temp.r('R02 la app no llama las internas de la 289', pg_temp.como(pg_temp.k('OW'), format('public._fe_pendiente_revisar_aviso(%L, %L, %L)', pg_temp.k('CCf'), 'x', 'x')) ? 'error'
  and pg_temp.como(pg_temp.k('OW'), format('public._fe_nd_servicio_aviso(%L)', pg_temp.k('CC6d'))) ? 'error'
  and pg_temp.como(null, format('public._fe_pendiente_revisar_aviso(%L, %L, %L)', pg_temp.k('CCf'), 'x', 'x')) ? 'error');
-- cash: lo viejo no cambió; lo nuevo son solo pendientes de la 272 o pagos a mano de la prueba; las únicas descripciones
-- con aviso de la 289 son de pendientes de la 272
select pg_temp.r('C01 cash: nada viejo cambió; nuevo = pendientes 272 o los a mano de la prueba', (
  select count(*) from public.cash_movements m where not exists (select 1 from _cm0 o where o.id = m.id)
     and not exists (select 1 from public.caja_pendiente_fe p where p.cash_movement_id = m.id)
     and not exists (select 1 from public.fe_pago_grupos g where g.cash_movement_id = m.id and g.origen = 'fe_servicio_272')
     and m.description not like 'Cargado a mano 289%') = 0
  and not exists (select 1 from _cm0 o join public.cash_movements m on m.id = o.id where md5(to_jsonb(m)::text) <> o.h)
  and not exists (select 1 from public.cash_movements m where (m.description like '%⚠ REVISAR: esta factura se pasó a%' or m.description like '%⚠ REVISAR: Hacienda rechazó%')
                   and not exists (select 1 from public.fe_pago_grupos g where g.cash_movement_id = m.id and g.origen = 'fe_servicio_272')));

-- ── mutaciones ─────────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _m289 (mut text, cae boolean) on commit drop;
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
    insert into _m289 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar('u1 avisa aunque ya esté pagado', 'public._fe_pendiente_revisar_aviso(uuid,text,text)', 'where m.id = v_mov and m.status = ''pendiente''', 'where m.id = v_mov', 'pg_temp.chk_s07()');
select pg_temp.mutar('u2 sin idempotencia', 'public._fe_pendiente_revisar_aviso(uuid,text,text)', 'and position(p_aviso in coalesce(m.description, '''')) = 0', '', 'pg_temp.chk_idem()');
select pg_temp.mutar('u3 toca un movimiento unido por otro origen', 'public._fe_pendiente_revisar_aviso(uuid,text,text)', 'g.origen = ''fe_servicio_272''', 'true', 'pg_temp.chk_ajeno()');
select pg_temp.mutar('u3b toca un movimiento sin grupo', 'public._fe_pendiente_revisar_aviso(uuid,text,text)', 'where g.cash_movement_id = m.id and g.comprobante_id = p_comprobante and g.origen = ''fe_servicio_272'')', 'where true)', 'pg_temp.chk_ajeno()');
select pg_temp.mutar('u4 cambia el monto', 'public._fe_pendiente_revisar_aviso(uuid,text,text)', 'set description = p_aviso', 'set amount_crc = amount_crc + 1, description = p_aviso', 'pg_temp.chk_s05()');
select pg_temp.mutar('u5 cambia el estado', 'public._fe_pendiente_revisar_aviso(uuid,text,text)', 'set description = p_aviso', 'set status = ''rechazado'', description = p_aviso', 'pg_temp.chk_s06()');
select pg_temp.mutar('u6 sin manejador de error (reclasificación)', 'public._fe_clasificacion_pendiente_revisar()', 'exception when others then', 'exception when division_by_zero then', 'pg_temp.chk_error()');
select pg_temp.mutar('u7 sin manejador de error (respuesta)', 'public._fe_respuesta_pendiente_revisar()', 'exception when others then', 'exception when division_by_zero then', 'pg_temp.chk_error()');
select pg_temp.mutar('u8 la reclasificación no avisa', 'public._fe_clasificacion_pendiente_revisar()', 'if v_que is null or not new.vigente then', 'if true then', 'pg_temp.chk_s05()');
select pg_temp.mutar('u9 el rechazo no avisa', 'public._fe_respuesta_pendiente_revisar()', 'if v_id is not null then', 'if false then', 'pg_temp.chk_s07()');
select pg_temp.mutar('u10 ND sin marca avisa', 'public._fe_nd_servicio_aviso(uuid)', 'and m.vigente and m.activo;', 'and m.vigente;', 'pg_temp.chk_nd_no()');
select pg_temp.mutar('u11 ND sin fecha de corte', 'public._fe_nd_servicio_aviso(uuid)', 'if c.fecha_emision < v_marca.desde or', 'if false or', 'pg_temp.chk_nd_no()');
select pg_temp.mutar('u12 ND no avisa', 'public._fe_nd_servicio_aviso(uuid)', '''revisar'',', '''borrado'',', 'pg_temp.chk_nd()');
select pg_temp.mutar('u13 la marca no conserva la cuenta', 'public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)', 'if p_activo and v_cta is null then', 'if false then', 'pg_temp.chk_marca()');
select pg_temp.mutar('u14 conserva una cuenta que ya no es válida (V6 del verificador)', 'public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)', 'v_cta := null;', 'null;', 'pg_temp.chk_cuenta_vieja()');

-- ── P2: 300 reclasificaciones y 300 rechazos de FE con pendiente, y 600 ND (300 de marcado, 300 sin marca) ──────────
create temp table _p2 (que text, ms numeric) on commit drop;
do $p2$
declare t0 timestamptz; i integer;
begin
  for i in 1..300 loop perform pg_temp.fe('P2f' || i, 1, now() + interval '40 minutes', 5000 + i); end loop;
  for i in 1..300 loop perform pg_temp.fe('P2r' || i, 1, now() + interval '40 minutes', 6000 + i); end loop;
  t0 := clock_timestamp();
  for i in 1..300 loop
    insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, por, rol) values (pg_temp.k('P2f' || i), 'personal', 'p289a', pg_temp.k('OW'), 'owner');
  end loop;
  insert into _p2 values ('reclasificar_300', extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  for i in 1..300 loop perform pg_temp.rechazar('P2r' || i); end loop;
  insert into _p2 values ('rechazar_300', extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  for i in 1..300 loop perform pg_temp.fe('P2d' || i, 1, now() + interval '41 minutes', 100 + i, 'nota_debito'); end loop;
  for i in 1..300 loop perform pg_temp.fe('P2s' || i, 2, now() + interval '41 minutes', 100 + i, 'nota_debito'); end loop;
  insert into _p2 values ('nd_600_con', extract(epoch from clock_timestamp() - t0) * 1000);
  alter table public.fe_comprobantes disable trigger trg_fe_comprobante_nd_servicio;
  t0 := clock_timestamp();
  for i in 1..300 loop perform pg_temp.fe('P2e' || i, 1, now() + interval '42 minutes', 100 + i, 'nota_debito'); end loop;
  for i in 1..300 loop perform pg_temp.fe('P2t' || i, 2, now() + interval '42 minutes', 100 + i, 'nota_debito'); end loop;
  insert into _p2 values ('nd_600_sin', extract(epoch from clock_timestamp() - t0) * 1000);
  alter table public.fe_comprobantes enable trigger trg_fe_comprobante_nd_servicio;
end $p2$;
select pg_temp.r('P2 300 reclasificadas y 300 rechazadas avisaron; 300 ND del marcado avisaron', (select count(*) from _k289 k join public.cash_movements m on m.id = (select cash_movement_id from public.caja_pendiente_fe where comprobante_id = k.id)
  where (k.k like 'P2f%' or k.k like 'P2r%') and m.description like '⚠ REVISAR:%') = 600
  and (select count(*) from _k289 k join public.caja_pendiente_fe p on p.comprobante_id = k.id where k.k like 'P2d%' and p.estado = 'revisar') = 300
  and (select count(*) from _k289 k join public.caja_pendiente_fe p on p.comprobante_id = k.id where k.k like 'P2s%') = 0);

-- ── vuelta atrás ──────────────────────────────────────────────────────────────────────────────────────────────────
-- @@289R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('RB vuelta atrás: sin disparadores ni funciones de la 289, marcar = la 272, datos conservados',
  not exists (select 1 from pg_trigger where tgname in ('trg_fe_clasificacion_pendiente_revisar', 'trg_fe_respuesta_pendiente_revisar', 'trg_fe_comprobante_nd_servicio'))
  and (select md5(prosrc) from pg_proc where oid = 'public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)'::regprocedure) = '9ab5ff91bdc0184f5ef6c097ee077089'
  and (pg_temp.pend('CC6d')).estado = 'revisar');

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r289;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m289;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 23 or v_mut_mal > 0 then
    raise exception '289-FALLAN: pasaron % de % (esperados 23) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '289-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end $fin$;
