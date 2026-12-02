-- 214_pruebas · cola de compras desde el corte (mig 214). Transacción que termina en ROLLBACK: no deja nada.
-- LOCALES FICTICIOS 'prueba-214a' y 'prueba-214b', cédulas con patrón obvio (3101000214NN), «Proveedor de prueba 214-N»,
-- usuarios, sha y montos inventados. Necesita una base CON la 212 y SIN la 214: staging o un Postgres 16 local armado con
-- `HASTA=211 bash scripts/sql/local_armar_base.sh <base>` (+ preludios con --local: R38). Si la base no tiene la 212
-- (staging hoy está en 211), la aplica ADENTRO de esta transacción descartada (marcador «212 si falta»).
-- Se arma y se corre con scripts/sql/214_pruebas.py (--armar [--local] | --psql "<conexión>" [--local] [--mutar todas | X]).
-- Nunca contra PROD.
-- Corte de los escenarios RELATIVO a hoy (T = hace 20 días, 00:00 CR), moviendo fe_ajustes (como la 209, 211 y 212).
begin;
-- @@preludio@@
set local check_function_bodies = off;
-- @@212_si_falta@@
do $esquema214$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null then
    raise exception '214_pruebas: falta la 212';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_cola') is distinct from '7500926e6e3c99f26d02fa2c6e4a12dd' then
    raise exception '214_pruebas: inv_cola no es la de la 212 (¿la 214 ya está aplicada?)';
  end if;
end
$esquema214$;
create temp table _r214 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r214 to public;
grant usage on sequence _r214_n_seq to public;
create temp table _j214 (k text primary key, v jsonb) on commit drop;
grant all on _j214 to public;
create temp table _id214 (k text primary key, id uuid) on commit drop;
grant all on _id214 to public;

create temp table _c214 on commit drop as
select '00000000-0000-4000-8214-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8214-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8214-0000000000a1'::uuid as mgr,      -- manager del local a
       '00000000-0000-4000-8214-0000000000e2'::uuid as cajero,   -- cajero del local a
       '00000000-0000-4000-8214-0000000000a3'::uuid as mgrb;     -- manager del local b
grant select on _c214 to public;
insert into public.locations (id, name, is_active) values ('prueba-214a', 'Local de prueba 214a', false),
  ('prueba-214b', 'Local de prueba 214b', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 214"}'::jsonb from _c214 c, unnest(array[c.owner_id, c.contador, c.mgr, c.cajero, c.mgrb]) x;
update public.profiles p set role = r.rol::public.user_role, is_active = true
  from _c214 c, (values (1, 'owner'), (2, 'contador'), (3, 'manager'), (4, 'cajero'), (5, 'manager')) r(i, rol)
 where p.id = (array[c.owner_id, c.contador, c.mgr, c.cajero, c.mgrb])[r.i];
insert into public.profile_locations (profile_id, location_id) select mgr, 'prueba-214a' from _c214;
insert into public.profile_locations (profile_id, location_id) select cajero, 'prueba-214a' from _c214;
insert into public.profile_locations (profile_id, location_id) select mgrb, 'prueba-214b' from _c214;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.id(k text) returns uuid language sql as $$ select id from _id214 where _id214.k = $1 $$;
create function pg_temp.d(n integer) returns date language sql stable as $$ select (now() at time zone 'America/Costa_Rica')::date - n $$;
create function pg_temp.t() returns timestamptz language sql stable as $$ select (pg_temp.d(20) + time '00:00') at time zone 'America/Costa_Rica' $$;
-- 10:00 CR del día T + n (n negativo: antes del corte)
create function pg_temp.tt(n integer) returns timestamptz language sql stable as
$$ select (pg_temp.d(20) + n + time '10:00') at time zone 'America/Costa_Rica' $$;
create function pg_temp.clave(n integer) returns text language sql immutable as
$$ select '506' || '011226' || '310100021400' || lpad(n::text, 20, '0') || '1' || '00000214' $$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000214' || lpad(n::text, 2, '0') $$;
create function pg_temp.fe(k text, n integer, emisor integer, loc text, emision timestamptz, recibido timestamptz,
                           tipo text default 'factura') returns uuid language plpgsql as $$
declare i uuid;
begin
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre,
                                      moneda, tipo_cambio, total_venta_neta, total_impuesto, total_comprobante,
                                      xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
  values (loc, pg_temp.clave(n), tipo, '4.4', lpad(n::text, 20, '0'), emision, pg_temp.ced(emisor),
          'Proveedor de prueba 214-' || emisor, 'CRC', 1, 1000, 0, 1000,
          'prueba-214/' || n || '.xml', md5('214-' || n) || md5('214b-' || n), 'ok', 'prueba-214', recibido)
  returning id into i;
  insert into _id214 values (k, i);
  return i;
end $$;
create function pg_temp.lin(k text, num integer, codigo text, cabys text default '2300000000000', unidad text default 'Unid')
returns void language sql as $$
  insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, unidad_comercial,
                                precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
  values (pg_temp.id(k), num, cabys, codigo, 'Renglón de prueba 214 ' || codigo, 2, unidad, null, 500, 1000, 1000, 0, 1000)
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
-- inv_cola(loc) leída como el usuario u, guardada con la clave k
create function pg_temp.cola(k text, u uuid, loc text default null) returns int language plpgsql as $$
declare t text := pg_temp.ver(u, format('select public.inv_cola(%L)::text', loc));
begin
  insert into _j214 values (k, case when t like '{%' then t::jsonb end) on conflict on constraint _j214_pkey do update set v = excluded.v;
  return length(t);
end $$;
create function pg_temp.j(k text) returns jsonb language sql as $$ select v from _j214 where _j214.k = $1 $$;
-- códigos (ordenados) de una lista de la cola k, solo de los locales de prueba
create function pg_temp.cods(k text, lista text) returns text language sql as (collate "C": el orden no depende de la base; en staging en_US daba otro orden, 2-dic)
$$ select coalesce(string_agg(x ->> 'codigo', ',' order by x ->> 'codigo' collate "C"), '')
     from jsonb_array_elements(coalesce(pg_temp.j(k) -> lista, '[]')) x where x ->> 'location_id' like 'prueba-214%' $$;
-- el elemento de una lista con ese código
create function pg_temp.el(k text, lista text, cod text) returns jsonb language sql as
$$ select x from jsonb_array_elements(coalesce(pg_temp.j(k) -> lista, '[]')) x where x ->> 'codigo' = cod and x ->> 'location_id' like 'prueba-214%' limit 1 $$;
create function pg_temp.ok(caso text, cond boolean, detalle text default null) returns void language sql as
$$ insert into _r214 (caso, ok, detalle) values (caso, coalesce(cond, false), detalle) $$;
-- el SQL del anexo de la spec (SPEC-bandeja-compras-ia), solo locales de prueba: desde_corte → grupos
create function pg_temp.anexo(desde boolean) returns bigint language sql as $$
with lin as (
  select c.id cid, c.location_id loc, c.emisor_cedula prov,
         public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) llave,
         public.fe_clase_linea(l.cabys, l.unidad) clase,
         coalesce(c.fecha_emision, fc.recibido_en) >= public.fe_corte_historico() as desde_corte
    from public.fe_comprobantes_pl c
    join public.fe_comprobantes fc on fc.id = c.id
    join public.fe_lineas l on l.comprobante_id = c.id
   where c.tipo in ('factura', 'tiquete', 'factura_compra') and c.emisor_cedula is not null and c.location_id like 'prueba-214%'
)
select count(distinct (loc, prov, llave)) from lin
 where lin.desde_corte = desde
   and not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lin.loc and r.proveedor = lin.prov and r.llave = lin.llave)
   and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = lin.loc and r.proveedor = lin.prov and r.llave = lin.llave)
   and not (lin.clase is not null and exists (select 1 from public.fe_emisor_servicio e
                                               where e.vigente and e.es_servicio and e.location_id = lin.loc and e.cedula = lin.prov))
$$;
grant execute on all functions in schema pg_temp to public;

-- ── Datos (con la 212, ANTES de la 214) ────────────────────────────────────────────────────────────────────────────
update public.fe_ajustes set corte_historico = pg_temp.t();
insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
select 'prueba-214a', 'Producto de prueba 214', 'ud', 'cocina', 'alimentos', 'alimentos', c.owner_id, 'owner' from _c214 c;
insert into _id214 select 'p1', p.id from public.inv_productos p where p.location_id = 'prueba-214a' and p.nombre = 'Producto de prueba 214';
-- regla CAJA → producto para el emisor 1 (lo que tiene regla no es pendiente ni histórico)
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-214a', pg_temp.ced(1), public._inv_llave('CAJA', '2300000000000', 'x', 'unid'), 'CAJA', '2300000000000', null, 'unid',
       pg_temp.id('p1'), 1, c.owner_id, 'owner' from _c214 c;

-- C1 · después del corte, sin regla → pendiente · antes, sin regla → histórico
select pg_temp.fe('f1', 1, 1, 'prueba-214a', pg_temp.tt(3), pg_temp.tt(3));    select pg_temp.lin('f1', 1, 'NUEVO');
select pg_temp.fe('f2', 2, 1, 'prueba-214a', pg_temp.tt(-3), pg_temp.tt(-3));  select pg_temp.lin('f2', 1, 'VIEJO');
-- C2 · la misma llave a los dos lados del corte → en las dos listas, cada una con SU línea
select pg_temp.fe('f3', 3, 1, 'prueba-214a', pg_temp.tt(-5), pg_temp.tt(-5));  select pg_temp.lin('f3', 1, 'AMBOS');
select pg_temp.fe('f4', 4, 1, 'prueba-214a', pg_temp.tt(2), pg_temp.tt(2));    select pg_temp.lin('f4', 1, 'AMBOS');
select pg_temp.fe('f4b', 41, 1, 'prueba-214a', pg_temp.tt(4), pg_temp.tt(4));  select pg_temp.lin('f4b', 1, 'AMBOS');
-- C3 · con regla: en ninguna
select pg_temp.lin('f1', 2, 'CAJA');  select pg_temp.lin('f2', 2, 'CAJA');
-- C4 · borde del corte: exacto → pendiente; un segundo antes → histórico
select pg_temp.fe('f5', 5, 2, 'prueba-214a', pg_temp.t(), pg_temp.t());                                         select pg_temp.lin('f5', 1, 'BORDE0');
select pg_temp.fe('f6', 6, 2, 'prueba-214a', pg_temp.t() - interval '1 second', pg_temp.t() - interval '1 second'); select pg_temp.lin('f6', 1, 'BORDE1');
-- C5 · sin fecha de emisión legible: manda la de llegada
select pg_temp.fe('f7', 7, 3, 'prueba-214a', null, pg_temp.tt(1));   select pg_temp.lin('f7', 1, 'SINFECHA_NUEVA');
select pg_temp.fe('f8', 8, 3, 'prueba-214a', null, pg_temp.tt(-1));  select pg_temp.lin('f8', 1, 'SINFECHA_VIEJA');
-- C6 · nota de crédito sin referencia (no se une → no sale por la 212): antes del corte NO va al histórico; después sigue pendiente
select pg_temp.fe('n1', 9, 4, 'prueba-214a', pg_temp.tt(-2), pg_temp.tt(-2), 'nota_credito');  select pg_temp.lin('n1', 1, 'NCVIEJA');
select pg_temp.fe('n2', 10, 4, 'prueba-214a', pg_temp.tt(2), pg_temp.tt(2), 'nota_credito');   select pg_temp.lin('n2', 1, 'NCNUEVA');
-- C7 · tiquete y factura de compra cuentan como factura
select pg_temp.fe('t1', 11, 5, 'prueba-214a', pg_temp.tt(-4), pg_temp.tt(-4), 'tiquete');         select pg_temp.lin('t1', 1, 'TIQ_VIEJO');
select pg_temp.fe('t2', 12, 5, 'prueba-214a', pg_temp.tt(-6), pg_temp.tt(-6), 'factura_compra');  select pg_temp.lin('t2', 1, 'FC_VIEJA');
-- C8 · proveedor de servicios confirmado: su línea de servicio no está en ninguna lista (antes y después)
insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol)
select 'prueba-214a', pg_temp.ced(6), true, 'banco', 'servicios', c.owner_id, 'owner' from _c214 c;
select pg_temp.fe('s1', 13, 6, 'prueba-214a', pg_temp.tt(2), pg_temp.tt(2));    select pg_temp.lin('s1', 1, 'SERV_NUEVO', '8410000000000', 'Sp');
select pg_temp.fe('s2', 14, 6, 'prueba-214a', pg_temp.tt(-2), pg_temp.tt(-2));  select pg_temp.lin('s2', 1, 'SERV_VIEJO', '8410000000000', 'Sp');
-- C9 · local b
select pg_temp.fe('b1', 15, 7, 'prueba-214b', pg_temp.tt(2), pg_temp.tt(2));    select pg_temp.lin('b1', 1, 'B_NUEVO');
select pg_temp.fe('b2', 16, 7, 'prueba-214b', pg_temp.tt(-2), pg_temp.tt(-2));  select pg_temp.lin('b2', 1, 'B_VIEJO');
-- C10 · orden del histórico: la más reciente primero (VIEJO −3 · NCVIEJA no · AMBOS −5 · TIQ −4 · FC −6 · BORDE1 −1 s · SINFECHA −1)

-- ── ANTES (cuerpo de la 212) ───────────────────────────────────────────────────────────────────────────────────────
select pg_temp.cola('antes', owner_id, null) from _c214;
select pg_temp.cola('antes_a', owner_id, 'prueba-214a') from _c214;

-- ── la 214 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@214@@

select pg_temp.cola('d', owner_id, null) from _c214;
select pg_temp.cola('d_a', owner_id, 'prueba-214a') from _c214;
select pg_temp.cola('d_cont', contador, null) from _c214;
select pg_temp.cola('d_mgr', mgr, null) from _c214;
select pg_temp.cola('d_mgrb', mgrb, null) from _c214;

-- 1 · qué va a cada lista
select pg_temp.ok('1a grupos = solo lo de desde el corte (sin regla, sin servicio confirmado)',
  pg_temp.cods('d', 'grupos') = 'AMBOS,BORDE0,B_NUEVO,NCNUEVA,NUEVO,SINFECHA_NUEVA', pg_temp.cods('d', 'grupos'));
select pg_temp.ok('1b historico = lo anterior al corte (facturas, tiquetes, facturas de compra)',
  pg_temp.cods('d', 'historico') = 'AMBOS,BORDE1,B_VIEJO,FC_VIEJA,SINFECHA_VIEJA,TIQ_VIEJO,VIEJO', pg_temp.cods('d', 'historico'));
select pg_temp.ok('1c antes de la 214 todo iba junto en grupos (incluida la NC vieja)',
  pg_temp.cods('antes', 'grupos') = 'AMBOS,BORDE0,BORDE1,B_NUEVO,B_VIEJO,FC_VIEJA,NCNUEVA,NCVIEJA,NUEVO,SINFECHA_NUEVA,SINFECHA_VIEJA,TIQ_VIEJO,VIEJO'
  and pg_temp.j('antes') -> 'historico' is null, pg_temp.cods('antes', 'grupos'));
-- 2 · bordes
select pg_temp.ok('2a corte exacto → pendiente; un segundo antes → histórico',
  pg_temp.el('d', 'grupos', 'BORDE0') is not null and pg_temp.el('d', 'historico', 'BORDE0') is null
  and pg_temp.el('d', 'historico', 'BORDE1') is not null and pg_temp.el('d', 'grupos', 'BORDE1') is null);
select pg_temp.ok('2b sin fecha de emisión: manda la de llegada',
  pg_temp.el('d', 'grupos', 'SINFECHA_NUEVA') is not null and pg_temp.el('d', 'historico', 'SINFECHA_VIEJA') is not null);
-- 3 · la llave a los dos lados
select pg_temp.ok('3a llave a los dos lados: grupos cuenta SOLO sus líneas desde el corte (2) e histórico las de antes (1)',
  (pg_temp.el('d', 'grupos', 'AMBOS') ->> 'lineas')::int = 2 and (pg_temp.el('d', 'historico', 'AMBOS') ->> 'lineas')::int = 1
  and (pg_temp.el('antes', 'grupos', 'AMBOS') ->> 'lineas')::int = 3,
  pg_temp.el('d', 'grupos', 'AMBOS')::text || ' | ' || pg_temp.el('d', 'historico', 'AMBOS')::text);
select pg_temp.ok('3b ultima_fecha de cada lista es la de su lado',
  pg_temp.el('d', 'grupos', 'AMBOS') ->> 'ultima_fecha' = (pg_temp.d(20) + 4)::text
  and pg_temp.el('d', 'historico', 'AMBOS') ->> 'ultima_fecha' = (pg_temp.d(20) - 5)::text);
-- 4 · forma
select pg_temp.ok('4a historico trae los campos del grupo que lee la pantalla y NO antecedentes',
  (select bool_and(x ? 'location_id' and x ? 'proveedor' and x ? 'llave' and x ? 'lineas' and x ? 'ultima_fecha' and x ? 'detalle'
                   and x ? 'emisor_nombre' and x ? 'unidad' and x ? 'costo_linea' and x ? 'moneda' and x ? 'fecha' and not x ? 'antecedentes')
     from jsonb_array_elements(pg_temp.j('d') -> 'historico') x));
select pg_temp.ok('4b grupos conserva su forma (antecedentes incluido)',
  (select bool_and(x ? 'antecedentes' and x ? 'llave' and x ? 'lineas' and x ? 'clase' and x ? 'unidad_fe') from jsonb_array_elements(pg_temp.j('d') -> 'grupos') x));
select pg_temp.ok('4c historico: la más reciente primero; sin fecha de emisión, al final',
  (select string_agg(x ->> 'codigo', ',' order by o) from jsonb_array_elements(pg_temp.j('d_a') -> 'historico') with ordinality y(x, o))
    = 'BORDE1,VIEJO,TIQ_VIEJO,AMBOS,FC_VIEJA,SINFECHA_VIEJA',
  (select string_agg(x ->> 'codigo', ',' order by o) from jsonb_array_elements(pg_temp.j('d_a') -> 'historico') with ordinality y(x, o)));
-- 5 · nada más cambia
select pg_temp.ok('5a el resto de las listas queda igual (fotos, a confirmar, sin cantidad, sin fecha, costo cero, servicios, productos, cuentas)',
  (pg_temp.j('antes') - 'grupos') = (pg_temp.j('d') - 'grupos' - 'historico')
  and (pg_temp.j('antes_a') - 'grupos') = (pg_temp.j('d_a') - 'grupos' - 'historico'));
select pg_temp.ok('5b conservación: antes = grupos ∪ histórico ∪ {NC anteriores al corte}; ningún grupo inventado',
  (select array_agg(distinct x ->> 'llave' order by x ->> 'llave') from jsonb_array_elements(pg_temp.j('antes') -> 'grupos') x
    where x ->> 'location_id' like 'prueba-214%' and x ->> 'codigo' <> 'NCVIEJA')
  = (select array_agg(distinct x ->> 'llave' order by x ->> 'llave') from (
       select x from jsonb_array_elements(pg_temp.j('d') -> 'grupos') x union all select x from jsonb_array_elements(pg_temp.j('d') -> 'historico') x) z
    where x ->> 'location_id' like 'prueba-214%'));
select pg_temp.ok('5c un grupo desde el corte conserva su ejemplo (detalle, unidad, costo, clase) y sus antecedentes',
  (select bool_and((pg_temp.el('d', 'grupos', c) - 'lineas' - 'ultima_fecha') = (pg_temp.el('antes', 'grupos', c) - 'lineas' - 'ultima_fecha'))
     from unnest(array['NUEVO', 'BORDE0', 'SINFECHA_NUEVA', 'NCNUEVA', 'B_NUEVO', 'AMBOS']) c));
-- 6 · el anexo de la spec (la aceptación) da lo mismo
select pg_temp.ok('6a grupos desde el corte = SQL del anexo (sin la NC posterior, que el anexo no mira)',
  pg_temp.anexo(true) = (select count(*) from jsonb_array_elements(pg_temp.j('d') -> 'grupos') x
                          where x ->> 'location_id' like 'prueba-214%' and x ->> 'codigo' <> 'NCNUEVA'),
  pg_temp.anexo(true)::text);
select pg_temp.ok('6b histórico = SQL del anexo (antes del corte)',
  pg_temp.anexo(false) = (select count(*) from jsonb_array_elements(pg_temp.j('d') -> 'historico') x where x ->> 'location_id' like 'prueba-214%'),
  pg_temp.anexo(false)::text);
-- 7 · permisos y locales
select pg_temp.ok('7a manager del local a: solo su local en las dos listas',
  pg_temp.cods('d_mgr', 'grupos') = 'AMBOS,BORDE0,NCNUEVA,NUEVO,SINFECHA_NUEVA'
  and pg_temp.cods('d_mgr', 'historico') = 'AMBOS,BORDE1,FC_VIEJA,SINFECHA_VIEJA,TIQ_VIEJO,VIEJO',
  pg_temp.cods('d_mgr', 'grupos') || ' | ' || pg_temp.cods('d_mgr', 'historico'));
select pg_temp.ok('7b manager del local b: solo el b', pg_temp.cods('d_mgrb', 'grupos') = 'B_NUEVO' and pg_temp.cods('d_mgrb', 'historico') = 'B_VIEJO');
select pg_temp.ok('7c contador = owner', pg_temp.j('d_cont') - 'rol' = pg_temp.j('d') - 'rol');
select pg_temp.ok('7d cajero: 42501; manager con local ajeno: 42501; anon: sin permiso',
  pg_temp.ver(c.cajero, 'select public.inv_cola(null)::text') like 'ERR 42501%'
  and pg_temp.ver(c.mgr, 'select public.inv_cola(''prueba-214b'')::text') like 'ERR 42501%'
  and pg_temp.anon('select public.inv_cola(null)::text') like 'ERR 42501%') from _c214 c;
select pg_temp.ok('7e permisos de la función: authenticated sí, anon y public no; security definer con search_path',
  has_function_privilege('authenticated', 'public.inv_cola(text)', 'execute')
  and not has_function_privilege('anon', 'public.inv_cola(text)', 'execute')
  and (select p.prosecdef and p.proconfig::text like '%search_path=public, pg_temp%' from pg_proc p where p.oid = 'public.inv_cola(text)'::regprocedure));
-- 8 · al asociar, la llave sale de las dos listas
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
select 'prueba-214a', pg_temp.ced(1), public._inv_llave('AMBOS', '2300000000000', 'x', 'unid'), 'AMBOS', '2300000000000', null, 'unid',
       pg_temp.id('p1'), 1, c.owner_id, 'owner' from _c214 c;
select pg_temp.cola('d2', owner_id, null) from _c214;
select pg_temp.ok('8 asociar la llave la saca de grupos y de histórico',
  pg_temp.el('d2', 'grupos', 'AMBOS') is null and pg_temp.el('d2', 'historico', 'AMBOS') is null);

-- 90 · vuelta atrás (letra por letra, la guarda propia) y reaplicar
do $g90$
begin
  execute @@214_rollback_texto@@;
  insert into _r214 (caso, ok, detalle) values ('90 la vuelta atrás deja el cuerpo de la 212 (md5) y sin historico',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) = '7500926e6e3c99f26d02fa2c6e4a12dd'
    and obj_description('public.inv_cola(text)'::regprocedure, 'pg_proc') is null, null);
exception when others then
  insert into _r214 (caso, ok, detalle) values ('90 la vuelta atrás deja el cuerpo de la 212 (md5) y sin historico', false, sqlerrm);
end
$g90$;
select pg_temp.cola('rb', owner_id, null) from _c214;
select pg_temp.ok('90b después de la vuelta atrás la cola es la de antes (salvo AMBOS, ya asociada)',
  pg_temp.j('rb') -> 'historico' is null
  and pg_temp.cods('rb', 'grupos') = 'BORDE0,BORDE1,B_NUEVO,B_VIEJO,FC_VIEJA,NCNUEVA,NCVIEJA,NUEVO,SINFECHA_NUEVA,SINFECHA_VIEJA,TIQ_VIEJO,VIEJO',
  pg_temp.cods('rb', 'grupos'));
do $g91$
begin
  begin
    execute replace(pg_get_functiondef('public.inv_cola(text)'::regprocedure), 'v_conc jsonb;', 'v_conc jsonb; -- otra versión');
    execute @@214_texto@@;
    insert into _r214 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo es otra versión', false, 'corrió igual');
  exception when others then
    insert into _r214 (caso, ok, detalle) values ('91 la guarda md5 frena si el cuerpo vivo es otra versión',
                                                  sqlerrm like '214: public.inv_cola no es la de la 212%', sqlerrm);
  end;
end
$g91$;
do $g92$
begin
  begin
    execute @@214_rollback_texto@@;
    insert into _r214 (caso, ok, detalle) values ('92 la vuelta atrás frena si el cuerpo vivo no es el de la 214', false, 'corrió igual');
  exception when others then
    insert into _r214 (caso, ok, detalle) values ('92 la vuelta atrás frena si el cuerpo vivo no es el de la 214',
                                                  sqlerrm like '214_rollback: public.inv_cola no es la de la 214%', sqlerrm);
  end;
end
$g92$;
do $g93$
begin
  execute @@214_texto@@;
  insert into _r214 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y deja el cuerpo de la 214',
    (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) = '@@md5_214@@', null);
exception when others then
  insert into _r214 (caso, ok, detalle) values ('93 reaplicar después de la vuelta atrás corre y deja el cuerpo de la 214', false, sqlerrm);
end
$g93$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 400) end as detalle from _r214 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r214;
rollback;
