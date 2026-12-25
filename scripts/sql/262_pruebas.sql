-- 262_pruebas · Compras: regla por proveedor para las líneas de foto (mig 262).
-- Staging en UNA transacción descartada: arma fotos ficticias, mide inv_cola ANTES, aplica la 262, corre cada escenario
-- como una subtransacción que se deshace (cada uno parte de la misma base), mide P2, corre las MUTACIONES adentro de la
-- misma transacción (cada una reemplaza una función por su versión rota, vuelve a correr su escenario, que tiene que
-- caer, y se deshace), aplica la vuelta atrás y comprueba que todo volvió. Termina en ROLLBACK. Nunca prod.
-- Se arma con scripts/sql/262_pruebas.py (--armar imprime el SQL para el conector de staging).
-- MARCADORES: «-- @@262@@» → la 262 sin begin/commit · «-- @@262R@@» → scripts/sql/262_rollback.sql sin begin/commit.
-- Todo ficticio: locales «prueba-262a/b», proveedores «Zzp262 …», usuarios 00000000-0000-4000-8262-…, montos inventados.
begin;
set local check_function_bodies = off;   -- las utilidades citan tablas que crea la 262

create temp table _r262 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _id262 (k text primary key, id uuid) on commit drop;
create temp table _p2262 (fase text primary key, ms numeric, filas int) on commit drop;
grant all on _r262, _id262, _p2262 to public;
grant usage on sequence _r262_n_seq to public;

create temp table _u262 (k text primary key, id uuid) on commit drop;
grant select on _u262 to public;
insert into _u262 values
  ('OW', '00000000-0000-4000-8262-0000000000b1'), ('CO', '00000000-0000-4000-8262-0000000000d1'),
  ('MA', '00000000-0000-4000-8262-0000000000a1'), ('MB', '00000000-0000-4000-8262-0000000000a2'),
  ('CA', '00000000-0000-4000-8262-0000000000e1');
insert into public.locations (id, name, is_active) values ('prueba-262a', 'Local de prueba 262a', false), ('prueba-262b', 'Local de prueba 262b', false)
on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select id, '{"full_name":"Ficticio 262"}'::jsonb from _u262;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from _u262 u, (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('CA', 'cajero')) x(k, rol)
 where u.k = x.k and p.id = u.id;
insert into public.profile_locations (profile_id, location_id)
select id, case k when 'MA' then 'prueba-262a' else 'prueba-262b' end from _u262 where k in ('MA', 'MB');

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.u(p_k text) returns uuid language sql stable as $f$ select id from _u262 where k = p_k $f$;
create function pg_temp.id(p_k text) returns uuid language sql stable as $f$ select id from _id262 where k = p_k $f$;
-- corre q con el JWT del rol (regla 4); devuelve el texto o «ERR <sqlstate>»
create function pg_temp.ver(p_k text, q text) returns text language plpgsql as $f$
declare r text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(p_k), 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $f$;
create function pg_temp.anon(q text) returns text language plpgsql as $f$
declare r text;
begin
  set local role anon;
  begin execute q into r; exception when others then r := 'ERR ' || sqlstate; end;
  reset role;
  return r;
end $f$;
-- la cola como owner del local A; fotos de un proveedor
create function pg_temp.cola() returns jsonb language sql as $f$ select pg_temp.ver('OW', 'select public.inv_cola(''prueba-262a'')::text')::jsonb $f$;
create function pg_temp.fotos_de(c jsonb, p_sup text) returns int language sql as
$f$ select count(*)::int from jsonb_array_elements(c -> 'fotos') x
     where x ->> 'location_id' = 'prueba-262a'
       and coalesce((select dsup from (select m.supplier_id::text as dsup from public.documents d join public.cash_movements m on m.id = d.linked_movement_id
                                         where d.id = (x ->> 'document_id')::uuid) z), '') = pg_temp.id(p_sup)::text $f$;
create function pg_temp.crear(p_k text, p_loc text, p_sup text, p_destino text, p_cuenta text) returns text language sql as
$f$ select pg_temp.ver(p_k, format('select public.inv_foto_regla_crear(%L, %L, %L, %L, %L)::text', p_loc, pg_temp.id(p_sup), p_destino, p_cuenta, 'prueba 262')) $f$;
create function pg_temp.regla(p_sup text) returns uuid language sql as
$f$ select id from public.inv_foto_regla_proveedor where vigente and location_id = 'prueba-262a' and supplier_id = pg_temp.id(p_sup) $f$;
create function pg_temp.lineas_de(p_regla uuid) returns int language sql as $f$ select count(*)::int from public.inv_foto_lineas where regla_id = p_regla $f$;
create function pg_temp.sup(p_k text) returns uuid language plpgsql as $f$
declare i uuid;
begin
  insert into public.suppliers (name) values ('Zzp262 ' || p_k) returning id into i;
  insert into _id262 values (p_k, i);
  insert into public.proveedor_compras_config (supplier_id, location_id, emite_fe) values (i, 'prueba-262a', false), (i, 'prueba-262b', false)
  on conflict (supplier_id, location_id) do update set emite_fe = false;
  return i;
end $f$;
-- un pago con su foto (n ítems), del proveedor p_sup, en el local
create function pg_temp.foto(p_k text, p_sup text, p_loc text, p_items int, p_dias int default 3) returns uuid language plpgsql as $f$
declare m uuid; d uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, supplier_id)
  values (pg_temp.u('OW'), 'egreso_mercaderia', 1000 * p_items, 'Prueba 262 ' || p_k, 'pendiente', p_loc, pg_temp.id(p_sup))
  returning id into m;
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
  values ('prueba-262/' || p_k || '.jpg', md5('foto-262-' || p_k), 'factura',
          jsonb_build_object('tipo', 'factura', 'proveedor', 'Zzp262 ' || p_sup, 'moneda', 'CRC', 'total', 1000 * p_items,
            'items', (select jsonb_agg(jsonb_build_object('descripcion', 'Servicio ficticio ' || g, 'cantidad', 1, 'unidad', 'Sp',
                                                          'precio_unitario', 1000, 'total', 1000)) from generate_series(1, p_items) g)),
          'procesado', m, now() - make_interval(days => p_dias))
  returning id into d;
  insert into _id262 values (p_k, d) on conflict (k) do update set id = excluded.id;
  return d;
end $f$;
-- huella de lo que la 262 NO puede escribir (Caja, Bandeja, ledger de inventario)
create function pg_temp.huella() returns text language sql as $f$
  select md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.cash_movements t), ''))
      || md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.documents t), ''))
      || md5(coalesce((select string_agg(t::text, '|' order by t.id) from public.inv_movimientos t), ''))
$f$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos ficticios ───────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.sup(k) from unnest(array['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'SX', 'SP', 'SF']) k;
-- SF emite FE con ventana de 2 días: su foto de hace 5 días queda «falta FE vencida» y la de ayer «falta FE» (las dos
-- esperan su factura). 5 días y no más: el corte de staging es más nuevo que el de prod y antes del corte no se ofrecen
update public.proveedor_compras_config set emite_fe = true, ventana_antes = 2 where supplier_id = pg_temp.id('SF');
select pg_temp.foto('d1a', 'S1', 'prueba-262a', 2), pg_temp.foto('d1b', 'S1', 'prueba-262a', 2),   -- «músicos»: 4 líneas
       pg_temp.foto('d1z', 'S1', 'prueba-262b', 1),                                                  -- el otro local
       pg_temp.foto('d2a', 'S2', 'prueba-262a', 3),                                                  -- «planilla»: 3
       pg_temp.foto('d3a', 'S3', 'prueba-262a', 2), pg_temp.foto('d5a', 'S5', 'prueba-262a', 1),
       pg_temp.foto('d6a', 'S6', 'prueba-262a', 1), pg_temp.foto('d7a', 'S7', 'prueba-262a', 2),
       pg_temp.foto('d8a', 'S8', 'prueba-262a', 1), pg_temp.foto('dxa', 'SX', 'prueba-262a', 2);    -- SX: sin regla
select pg_temp.foto('dfa', 'SF', 'prueba-262a', 2, 5), pg_temp.foto('dfb', 'SF', 'prueba-262a', 1, 1);   -- SF: 2 líneas vencidas + 1 en plazo
select pg_temp.foto('dp' || g, 'SP', 'prueba-262a', 4) from generate_series(1, 50) g;                -- P2: 200 líneas

-- ── ANTES (sin la 262): la cola y su tiempo ─────────────────────────────────────────────────────────────────────
create temp table _antes262 on commit drop as select pg_temp.cola() as c;
do $p$ declare t0 timestamptz := clock_timestamp(); c jsonb;
begin c := pg_temp.cola();
  insert into _p2262 values ('cola_antes', round(extract(epoch from clock_timestamp() - t0) * 1000), jsonb_array_length(c -> 'fotos'));
end $p$;
create temp table _h262 on commit drop as select pg_temp.huella() as h;

-- ═══ La 262 ═══════════════════════════════════════════════════════════════════════════════════════════════════
-- @@262@@

do $p$ declare t0 timestamptz := clock_timestamp(); c jsonb;
begin c := pg_temp.cola();
  insert into _p2262 values ('cola_despues', round(extract(epoch from clock_timestamp() - t0) * 1000), jsonb_array_length(c -> 'fotos'));
end $p$;

-- ── Escenarios: cada uno devuelve 'ok' o el motivo; pg_temp.esc lo corre y lo DESHACE ────────────────────────
create function pg_temp.esc(p_nombre text) returns text language plpgsql as $f$
declare r text;
begin
  begin
    execute format('select pg_temp.sc_%s()', p_nombre) into r;
    raise exception using errcode = 'P0262', message = coalesce(r, 'null');
  exception
    when sqlstate 'P0262' then r := sqlerrm;
    when others then r := 'error ' || sqlstate || ' ' || left(sqlerrm, 160);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $f$;

-- permisos: cajero no; manager de otro local no (crear ni deshacer); anon no ejecuta
create function pg_temp.sc_permisos() returns text language plpgsql as $f$
declare a text; b text; c text; d text; e text; rid uuid;
begin
  a := pg_temp.crear('CA', 'prueba-262a', 'S1', 'cuenta', 'entretenimiento');
  b := pg_temp.crear('MB', 'prueba-262a', 'S1', 'cuenta', 'entretenimiento');
  perform pg_temp.crear('MA', 'prueba-262a', 'S1', 'cuenta', 'entretenimiento');
  rid := pg_temp.regla('S1');
  c := pg_temp.ver('MB', format('select public.inv_foto_regla_quitar(%L, null)::text', rid));
  d := pg_temp.anon(format('select public.inv_foto_regla_crear(%L, %L, %L, %L, null)::text', 'prueba-262a', pg_temp.id('S2'), 'cuenta', 'envios'));
  e := pg_temp.ver('CA', 'select public.inv_foto_reglas_aplicar(null)::text');
  if a = 'ERR 42501' and b = 'ERR 42501' and c = 'ERR 42501' and d like 'ERR 42%' and e = 'ERR 42501' and rid is not null then return 'ok'; end if;
  return concat_ws(' / ', a, b, c, d, e, rid::text);
end $f$;

-- crear: el manager de SU local resuelve las 4 líneas de S1 con rastro; la cola ya no las trae (las demás siguen);
-- no se duplica; una cuenta de costo de ventas no; el contador crea «no es compra» sin cuenta
create function pg_temp.sc_crear() returns text language plpgsql as $f$
declare a jsonb; c0 jsonb := pg_temp.cola(); c1 jsonb; dup text; cv text; nc jsonb; rid uuid; rid2 uuid;
begin
  a := pg_temp.crear('MA', 'prueba-262a', 'S1', 'cuenta', 'entretenimiento')::jsonb;
  rid := pg_temp.regla('S1');
  c1 := pg_temp.cola();
  dup := pg_temp.crear('OW', 'prueba-262a', 'S1', 'cuenta', 'delivery');
  cv := pg_temp.crear('OW', 'prueba-262a', 'S2', 'cuenta', 'alimentos');
  nc := pg_temp.crear('CO', 'prueba-262a', 'S2', 'no_compra', null)::jsonb;
  rid2 := pg_temp.regla('S2');
  if a ->> 'resultado' = 'creada' and (a ->> 'lineas')::int = 4 and pg_temp.fotos_de(c0, 'S1') = 4 and pg_temp.fotos_de(c1, 'S1') = 0
     and pg_temp.fotos_de(c1, 'SX') = 2
     and jsonb_array_length(c1 -> 'fotos') = jsonb_array_length(c0 -> 'fotos') - 4
     and (select count(*) from public.inv_foto_lineas where regla_id = rid and destino = 'cuenta' and cuenta_pl = 'entretenimiento'
            and por = pg_temp.u('MA') and rol = 'manager' and location_id = 'prueba-262a') = 4
     and (select lineas_al_crear from public.inv_foto_regla_proveedor where id = rid) = 4
     -- el otro local no se toca
     and not exists (select 1 from public.inv_foto_lineas where document_id = pg_temp.id('d1z'))
     and exists (select 1 from jsonb_array_elements(c1 -> 'reglas_foto') x where (x ->> 'id')::uuid = rid and (x ->> 'lineas')::int = 4)
     and dup = 'ERR 22023' and cv = 'ERR 22023'
     and nc ->> 'resultado' = 'creada' and (nc ->> 'lineas')::int = 3
     and (select count(*) from public.inv_foto_lineas where regla_id = rid2 and destino = 'no_compra' and cuenta_pl is null and producto_id is null) = 3 then
    return 'ok';
  end if;
  return concat_ws(' / ', a::text, pg_temp.fotos_de(c1, 'S1'), dup, cv, nc::text);
end $f$;

-- futuras: con la regla puesta, una foto nueva de S1 no entra a la cola; «aplicar» la resuelve (2) y otra vez no suma (0)
create function pg_temp.sc_futuras() returns text language plpgsql as $f$
declare rid uuid; c1 jsonb; a1 jsonb; a2 jsonb;
begin
  perform pg_temp.crear('OW', 'prueba-262a', 'S1', 'cuenta', 'entretenimiento');
  rid := pg_temp.regla('S1');
  perform pg_temp.foto('d1c', 'S1', 'prueba-262a', 2);
  c1 := pg_temp.cola();
  a1 := pg_temp.ver('MA', 'select public.inv_foto_reglas_aplicar(''prueba-262a'')::text')::jsonb;
  a2 := pg_temp.ver('CO', 'select public.inv_foto_reglas_aplicar(null)::text')::jsonb;
  if pg_temp.fotos_de(c1, 'S1') = 0 and (a1 ->> 'lineas')::int = 2 and (a2 ->> 'lineas')::int = 0 and pg_temp.lineas_de(rid) = 6
     and (select count(*) from public.inv_foto_lineas where document_id = pg_temp.id('d1c') and regla_id = rid and por = pg_temp.u('OW')) = 2 then
    return 'ok';
  end if;
  return concat_ws(' / ', pg_temp.fotos_de(c1, 'S1'), a1::text, a2::text, pg_temp.lineas_de(rid));
end $f$;

-- deshacer: las líneas vuelven a la cola; la regla queda en baja con rastro; un segundo toque no hace nada;
-- lo confirmado a mano (sin regla) no se toca
create function pg_temp.sc_quitar() returns text language plpgsql as $f$
declare rid uuid; q1 jsonb; q2 jsonb; c1 jsonb; man text;
begin
  man := pg_temp.ver('OW', format('select public.inv_foto_confirmar(%L, 0, 0, ''cuenta'', null, null, null, null, ''servicios'', null)::text', pg_temp.id('d1a')));
  perform pg_temp.crear('OW', 'prueba-262a', 'S1', 'cuenta', 'entretenimiento');
  rid := pg_temp.regla('S1');
  q1 := pg_temp.ver('MA', format('select public.inv_foto_regla_quitar(%L, %L)::text', rid, 'era otra cosa'))::jsonb;
  q2 := pg_temp.ver('OW', format('select public.inv_foto_regla_quitar(%L, null)::text', rid))::jsonb;
  c1 := pg_temp.cola();
  if man like '{%' and q1 ->> 'resultado' = 'deshecha' and (q1 ->> 'lineas')::int = 3 and q2 ->> 'resultado' = 'ya_estaba'
     and pg_temp.fotos_de(c1, 'S1') = 3 and pg_temp.lineas_de(rid) = 0
     and exists (select 1 from public.inv_foto_lineas where document_id = pg_temp.id('d1a') and item = 0 and regla_id is null)
     and (select (not vigente) and baja_por = pg_temp.u('MA') and motivo_baja = 'deshecha' and lineas_devueltas = 3 and nota_baja = 'era otra cosa'
            from public.inv_foto_regla_proveedor where id = rid)
     and not exists (select 1 from jsonb_array_elements(c1 -> 'reglas_foto') x where (x ->> 'id')::uuid = rid) then
    return 'ok';
  end if;
  return concat_ws(' / ', man, q1::text, q2::text, pg_temp.fotos_de(c1, 'S1'));
end $f$;

-- unión 1: S3 (regla «envíos») se une a S4 (sin regla) → la regla pasa a S4 con sus líneas; deshacer en S4 las devuelve
create function pg_temp.sc_union_mueve() returns text language plpgsql as $f$
declare r3 uuid; r4 uuid; q jsonb; c1 jsonb;
begin
  perform pg_temp.crear('OW', 'prueba-262a', 'S3', 'cuenta', 'envios');
  r3 := pg_temp.regla('S3');
  update public.suppliers set is_active = false, fusionado_en = pg_temp.id('S4') where id = pg_temp.id('S3');
  r4 := pg_temp.regla('S4');
  c1 := pg_temp.cola();
  if r4 is null or pg_temp.lineas_de(r4) <> 2 or pg_temp.lineas_de(r3) <> 0 or pg_temp.fotos_de(c1, 'S3') <> 0
     or (select desde_regla from public.inv_foto_regla_proveedor where id = r4) is distinct from r3
     or (select cuenta_pl from public.inv_foto_regla_proveedor where id = r4) <> 'envios'
     or (select motivo_baja from public.inv_foto_regla_proveedor where id = r3) is distinct from 'union' then
    return concat_ws(' / ', r4::text, pg_temp.lineas_de(r4), pg_temp.lineas_de(r3));
  end if;
  q := pg_temp.ver('OW', format('select public.inv_foto_regla_quitar(%L, null)::text', r4))::jsonb;
  -- crear en el absorbido no: la regla va en el que queda
  if (q ->> 'lineas')::int = 2 and pg_temp.fotos_de(pg_temp.cola(), 'S3') = 2
     and pg_temp.crear('OW', 'prueba-262a', 'S3', 'cuenta', 'envios') = 'ERR 22023' then
    return 'ok';
  end if;
  return 'deshacer tras unir: ' || coalesce(q::text, 'null');
end $f$;

-- unión 2: S5 y S6 con la MISMA regla («delivery») → la de S5 se da de baja y sus líneas pasan a la de S6
create function pg_temp.sc_union_igual() returns text language plpgsql as $f$
declare r5 uuid; r6 uuid;
begin
  perform pg_temp.crear('OW', 'prueba-262a', 'S5', 'cuenta', 'delivery');
  perform pg_temp.crear('OW', 'prueba-262a', 'S6', 'cuenta', 'delivery');
  r5 := pg_temp.regla('S5'); r6 := pg_temp.regla('S6');
  update public.suppliers set is_active = false, fusionado_en = pg_temp.id('S6') where id = pg_temp.id('S5');
  if pg_temp.lineas_de(r6) = 2 and pg_temp.lineas_de(r5) = 0 and pg_temp.regla('S5') is null
     and (select count(*) from public.inv_foto_regla_proveedor where vigente and location_id = 'prueba-262a' and supplier_id = pg_temp.id('S6')) = 1 then
    return 'ok';
  end if;
  return concat_ws(' / ', pg_temp.lineas_de(r6), pg_temp.lineas_de(r5));
end $f$;

-- unión 3: S7 («envíos») se une a S8 («no es compra») → manda S8: aviso, las líneas de S7 vuelven y «aplicar» las
-- resuelve con la regla de S8
create function pg_temp.sc_union_conflicto() returns text language plpgsql as $f$
declare r7 uuid; r8 uuid; c1 jsonb; a jsonb;
begin
  perform pg_temp.crear('OW', 'prueba-262a', 'S7', 'cuenta', 'envios');
  perform pg_temp.crear('OW', 'prueba-262a', 'S8', 'no_compra', null);
  r7 := pg_temp.regla('S7'); r8 := pg_temp.regla('S8');
  update public.suppliers set is_active = false, fusionado_en = pg_temp.id('S8') where id = pg_temp.id('S7');
  c1 := pg_temp.cola();
  a := pg_temp.ver('OW', 'select public.inv_foto_reglas_aplicar(''prueba-262a'')::text')::jsonb;
  if pg_temp.lineas_de(r7) = 0 and (select motivo_baja = 'conflicto_union' and lineas_devueltas = 2 from public.inv_foto_regla_proveedor where id = r7)
     and exists (select 1 from jsonb_array_elements(c1 -> 'reglas_foto_avisos') x where (x ->> 'id')::uuid = r7)
     and pg_temp.fotos_de(c1, 'S7') = 0                -- el que queda tiene regla: no vuelven a la cola de a una
     and (a ->> 'lineas')::int = 2 and pg_temp.lineas_de(r8) = 3
     and (select count(*) from public.inv_foto_lineas where document_id = pg_temp.id('d7a') and destino = 'no_compra' and regla_id = r8) = 2 then
    return 'ok';
  end if;
  return concat_ws(' / ', pg_temp.lineas_de(r7), pg_temp.lineas_de(r8), a::text);
end $f$;

-- regla de la 209 (verificador, ronda 2): una regla sobre un proveedor que emite FE no toca lo que espera su factura
create function pg_temp.sc_falta_fe() returns text language plpgsql as $f$
declare c0 jsonb := pg_temp.cola(); a jsonb; c1 jsonb; ap jsonb; est text;
begin
  est := (select string_agg(distinct x ->> 'estado', ',') from jsonb_array_elements(c0 -> 'fotos') x
           where x ->> 'supplier_id' = pg_temp.id('SF')::text);
  a := pg_temp.crear('OW', 'prueba-262a', 'SF', 'cuenta', 'servicios')::jsonb;
  ap := pg_temp.ver('OW', 'select public.inv_foto_reglas_aplicar(''prueba-262a'')::text')::jsonb;
  c1 := pg_temp.cola();
  -- la cola ofrece la vencida (2 líneas); la «falta FE» en plazo no sale nunca en la cola (como antes)
  if est = 'falta_fe_vencida' and (a ->> 'lineas')::int = 0 and (ap ->> 'lineas')::int = 0 and pg_temp.fotos_de(c0, 'SF') = 2
     and pg_temp.fotos_de(c1, 'SF') = 2 and pg_temp.lineas_de(pg_temp.regla('SF')) = 0
     and not exists (select 1 from public.inv_foto_lineas where document_id in (pg_temp.id('dfa'), pg_temp.id('dfb'))) then
    return 'ok';
  end if;
  return concat_ws(' / ', est, a::text, ap::text, pg_temp.fotos_de(c0, 'SF'), pg_temp.fotos_de(c1, 'SF'));
end $f$;

-- I5 y vecinos: nada de Caja, Bandeja ni ledger de inventario cambió en ningún escenario
create function pg_temp.sc_i5() returns text language plpgsql as $f$
begin
  perform pg_temp.crear('OW', 'prueba-262a', 'S1', 'cuenta', 'entretenimiento');
  perform pg_temp.crear('OW', 'prueba-262a', 'S2', 'no_compra', null);
  perform pg_temp.ver('OW', format('select public.inv_foto_regla_quitar(%L, null)::text', pg_temp.regla('S1')));
  update public.suppliers set is_active = false, fusionado_en = pg_temp.id('S1') where id = pg_temp.id('S2');
  return case when pg_temp.huella() = (select h from _h262) then 'ok' else 'la huella de Caja / Bandeja / inv_movimientos cambió' end;
end $f$;
grant execute on all functions in schema pg_temp to public;

insert into _r262 (caso, ok, detalle)
select 'A1 cuentas nuevas Entretenimiento, Delivery y Envíos (gasto operativo, activas) y salen en inv_cola → cuentas',
       (select count(*) from public.pl_cuentas where id in ('entretenimiento', 'delivery', 'envios') and tipo = 'gasto_operativo' and activo) = 3
       and (select finance_account_id from public.pl_cuentas where id = 'entretenimiento')
           is not distinct from (select id from public.finance_accounts where id = 'a7500')
       and (select count(*) from jsonb_array_elements(pg_temp.cola() -> 'cuentas') x where x ->> 'id' in ('entretenimiento', 'delivery', 'envios')) = 3,
       (select string_agg(id || ':' || coalesce(finance_account_id, '-'), ', ') from public.pl_cuentas where id in ('entretenimiento', 'delivery', 'envios'));
insert into _r262 (caso, ok, detalle)
select 'A2 sin reglas, la cola de fotos es la misma que antes (mismas fotos, mismo orden) y cada foto trae supplier_id',
       (select jsonb_agg(x - 'supplier_id' - 'proveedor_ficha') from jsonb_array_elements(pg_temp.cola() -> 'fotos') x)
         = (select c -> 'fotos' from _antes262)
       and not exists (select 1 from jsonb_array_elements(pg_temp.cola() -> 'fotos') x where x ->> 'supplier_id' is null),
       (select jsonb_array_length(c -> 'fotos') from _antes262)::text;
insert into _r262 (caso, ok, detalle)
select 'A3 funciones SECURITY DEFINER con search_path fijo; anon sin EXECUTE; las internas sin EXECUTE para authenticated',
       (select bool_and(p.prosecdef and coalesce(p.proconfig::text, '') like '%search_path=public, pg_temp%' and not has_function_privilege('anon', p.oid, 'EXECUTE'))
          from pg_proc p where p.pronamespace = 'public'::regnamespace
           and p.proname in ('inv_foto_regla_crear', 'inv_foto_regla_quitar', 'inv_foto_reglas_aplicar', '_inv_foto_regla_aplicar',
                             '_inv_proveedor_final', '_inv_foto_regla_union', 'inv_cola'))
       and not has_function_privilege('authenticated', 'public._inv_foto_regla_aplicar(text,uuid)', 'EXECUTE')
       and not has_function_privilege('authenticated', 'public._inv_proveedor_final(uuid)', 'EXECUTE')
       and has_function_privilege('authenticated', 'public.inv_foto_regla_crear(text,uuid,text,text,text)', 'EXECUTE')
       and not has_table_privilege('authenticated', 'public.inv_foto_regla_proveedor', 'INSERT')
       and not has_table_privilege('authenticated', 'public.inv_foto_regla_proveedor', 'UPDATE'),
       null;
insert into _r262 (caso, ok, detalle)
select 'A4 «no es compra» solo con regla: una fila no_compra sin regla_id la frena el check',
       (select r from (select pg_temp.ver('OW', 'select 1') as r) z) is not null
       and (select count(*) from pg_constraint where conrelid = 'public.inv_foto_lineas'::regclass and conname = 'inv_foto_lineas_destino_chk'
              and pg_get_constraintdef(oid) like '%no_compra%regla_id IS NOT NULL%') = 1,
       null;

insert into _r262 (caso, ok, detalle) select 'B1 permisos: cajero, manager de otro local y anon no; manager de su local sí', pg_temp.esc('permisos') = 'ok', pg_temp.esc('permisos');
insert into _r262 (caso, ok, detalle) select 'B2 crear: resuelve todas las líneas pendientes del proveedor en el local, con rastro; sin duplicar; no a costo de ventas; «no es compra» sin cuenta', pg_temp.esc('crear') = 'ok', pg_temp.esc('crear');
insert into _r262 (caso, ok, detalle) select 'B3 fotos futuras: no entran a la cola y «aplicar» las resuelve una vez (idempotente)', pg_temp.esc('futuras') = 'ok', pg_temp.esc('futuras');
insert into _r262 (caso, ok, detalle) select 'B4 deshacer: las líneas vuelven a la cola, la regla queda en baja con quién y nota; lo confirmado a mano sigue', pg_temp.esc('quitar') = 'ok', pg_temp.esc('quitar');
insert into _r262 (caso, ok, detalle) select 'C1 unir proveedores sin regla en el que queda: la regla pasa con sus líneas (y se puede deshacer allá)', pg_temp.esc('union_mueve') = 'ok', pg_temp.esc('union_mueve');
insert into _r262 (caso, ok, detalle) select 'C2 unir con la misma regla: una sola regla vigente con todas las líneas', pg_temp.esc('union_igual') = 'ok', pg_temp.esc('union_igual');
insert into _r262 (caso, ok, detalle) select 'C3 unir con otra regla: manda la del que queda, aviso en la cola y las líneas se resuelven con esa', pg_temp.esc('union_conflicto') = 'ok', pg_temp.esc('union_conflicto');
insert into _r262 (caso, ok, detalle) select 'B5 regla de la 209: un proveedor que emite FE con fotos vencidas → la regla no las toca y siguen en la cola esperando su FE', pg_temp.esc('falta_fe') = 'ok', pg_temp.esc('falta_fe');
insert into _r262 (caso, ok, detalle) select 'C4 I5: ni Caja, ni Bandeja, ni inv_movimientos cambian', pg_temp.esc('i5') = 'ok', pg_temp.esc('i5');

-- ── P2: 200 líneas de un proveedor de una vez; inv_cola antes y después ──────────────────────────────────────
create function pg_temp.sc_p2() returns text language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); a jsonb; ms numeric;
begin
  a := pg_temp.crear('OW', 'prueba-262a', 'SP', 'cuenta', 'servicios')::jsonb;
  ms := round(extract(epoch from clock_timestamp() - t0) * 1000);
  return case when (a ->> 'lineas')::int = 200 then 'ok ' || ms else 'lineas=' || coalesce(a ->> 'lineas', a::text) end;
end $f$;
grant execute on function pg_temp.sc_p2() to public;
create temp table _p2r262 on commit drop as select pg_temp.esc('p2') as r;
insert into _p2262 select 'crear_200', split_part(r, ' ', 2)::numeric, 200 from _p2r262 where r like 'ok %';
insert into _r262 (caso, ok, detalle)
select 'P2 la regla resuelve 200 líneas en menos de 3 s; inv_cola con la 262 tarda menos de 2× lo de antes (+200 ms)',
       (select ms from _p2262 where fase = 'crear_200') < 3000
       and (select ms from _p2262 where fase = 'cola_despues') < 2 * (select ms from _p2262 where fase = 'cola_antes') + 200
       and (select filas from _p2262 where fase = 'cola_despues') = (select filas from _p2262 where fase = 'cola_antes'),
       (select string_agg(fase || ': ' || ms || ' ms (' || filas || ' líneas)', ' · ' order by fase) from _p2262);

-- ── Mutaciones (R41): cada una rompe UNA función a propósito, su escenario tiene que caer, y se deshace ──────────
create function pg_temp.mutar(p_fn regprocedure, p_viejo text, p_nuevo text, p_esc text) returns text language plpgsql as $f$
declare d text := pg_get_functiondef(p_fn); r text;
begin
  if position(p_viejo in d) = 0 then return 'ANCLA NO ESTÁ'; end if;
  begin
    execute replace(d, p_viejo, p_nuevo);
    r := pg_temp.esc(p_esc);
    raise exception using errcode = 'P0263', message = r;
  exception when sqlstate 'P0263' then r := sqlerrm;
  end;
  return case when r = 'ok' then 'NO MUERDE' else 'muerde' end;
end $f$;
insert into _r262 (caso, ok, detalle)
-- (crear sin mirar el local NO muerde: fe_conciliacion frena igual al manager de otro local, 42501; doble llave)
select 'M1 mutación: deshacer sin mirar el local → cae B1', m = 'muerde', m
  from (select pg_temp.mutar('public.inv_foto_regla_quitar(uuid,text)',
          'if not public._fe_puede_local(v_r.location_id) then', 'if false then', 'permisos') m) z;
insert into _r262 (caso, ok, detalle)
select 'M2 mutación: la cola no saca las fotos del proveedor con regla → cae B3', m = 'muerde', m
  from (select pg_temp.mutar('public.inv_cola(text)', 'where rp.vigente and rp.location_id = r ->> ''location_id''',
          'where false and rp.location_id = r ->> ''location_id''', 'futuras') m) z;
insert into _r262 (caso, ok, detalle)
select 'M3 mutación: deshacer no devuelve las líneas → cae B4', m = 'muerde', m
  from (select pg_temp.mutar('public.inv_foto_regla_quitar(uuid,text)', 'delete from public.inv_foto_lineas f where f.regla_id = p_id',
          'delete from public.inv_foto_lineas f where false and f.regla_id = p_id', 'quitar') m) z;
insert into _r262 (caso, ok, detalle)
select 'M4 mutación: al unir no pasan las líneas a la regla nueva → cae C1', m = 'muerde', m
  from (select pg_temp.mutar('public._inv_foto_regla_union()', 'update public.inv_foto_lineas set regla_id = v_nueva where regla_id = r.id;',
          'null;', 'union_mueve') m) z;
insert into _r262 (caso, ok, detalle)
select 'M5 mutación: aplicar no sigue al proveedor que queda → cae C3', m = 'muerde', m
  from (select pg_temp.mutar('public._inv_foto_regla_aplicar(text,uuid)', 'public._inv_proveedor_final((r ->> ''supplier_id'')::uuid) as sup',
          '(r ->> ''supplier_id'')::uuid as sup', 'union_conflicto') m) z;
insert into _r262 (caso, ok, detalle)
select 'M6 mutación: crear acepta una cuenta de costo de ventas → cae B2', m = 'muerde', m
  from (select pg_temp.mutar('public.inv_foto_regla_crear(text,uuid,text,text,text)', 'and c.tipo = ''gasto_operativo''', '', 'crear') m) z;

insert into _r262 (caso, ok, detalle)
select 'M7 mutación: aplicar también toma las «falta FE vencida» → cae B5', m = 'muerde', m
  from (select pg_temp.mutar('public._inv_foto_regla_aplicar(text,uuid)', 'where r ->> ''estado'' = ''recibo_sin_fe'' and',
          'where r ->> ''estado'' in (''recibo_sin_fe'', ''falta_fe_vencida'') and', 'falta_fe') m) z;
insert into _r262 (caso, ok, detalle)
select 'M8 mutación: la cola saca también lo que espera FE → cae B5', m = 'muerde', m
  from (select pg_temp.mutar('public.inv_cola(text)', 'and not (r ->> ''estado'' = ''recibo_sin_fe''',
          'and not (r ->> ''estado'' is not null', 'falta_fe') m) z;

-- ── Vuelta atrás: con una regla viva y sus líneas, todo vuelve a la 242 ─────────────────────────────────────────
select pg_temp.crear('OW', 'prueba-262a', 'S1', 'cuenta', 'entretenimiento');
-- @@262R@@
insert into _r262 (caso, ok, detalle)
select 'R1 vuelta atrás: inv_cola = la de la 242 (md5), funciones y trigger fuera, regla_id fuera, checks de la 208, las líneas de la regla vuelven a la cola',
       (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.inv_cola(text)'::regprocedure) = '90ba31dc3927a61cc853629a96cc6eae'
       and to_regprocedure('public.inv_foto_regla_crear(text,uuid,text,text,text)') is null
       and to_regprocedure('public._inv_foto_regla_union()') is null and to_regprocedure('public._inv_proveedor_final(uuid)') is null
       and not exists (select 1 from pg_trigger where tgname = 'trg_inv_foto_regla_union')
       and not exists (select 1 from information_schema.columns where table_name = 'inv_foto_lineas' and column_name = 'regla_id')
       and (select count(*) from pg_constraint where conrelid = 'public.inv_foto_lineas'::regclass
              and conname in ('inv_foto_lineas_destino_check', 'inv_foto_lineas_destino_chk') and pg_get_constraintdef(oid) not like '%no_compra%') = 2
       and pg_temp.fotos_de(pg_temp.cola(), 'S1') = 4
       and (select count(*) from public.inv_foto_regla_proveedor where vigente) = 0
       and pg_temp.huella() = (select h from _h262),
       null;

-- Resultado
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) from _r262;

do $$
declare
  r record;
  v_esp constant int := 23;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r262 where ok is not true order by n loop
    raise warning '262 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r262;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '262 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '262 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '262-FALLAN: % · pasaron % / fallaron % · %', v_lista, v_ok, v_mal,
    (select json_agg(json_build_object('c', split_part(caso, ' ', 1), 'd', left(detalle, 300))) from _r262 where ok is not true); end if;
end $$;
rollback;
