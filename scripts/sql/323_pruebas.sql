-- 323_pruebas · Reconteo a ciegas. UNA transacción descartada, sobre una base con la 316: siembra un pedido de antes, aplica la 323, corre los
-- casos y las mutaciones, aplica el rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/323_pruebas.py.
-- Resultado: «323-OK …» o «323-FALLAN …». Todo ficticio. `_inv_conteo_fecha` se reemplaza (solo acá) por «ese mismo día».
-- Cada escenario es una función que arma su propio local y se descarta al terminar; las mutaciones corren el mismo escenario.
-- Los números de antes llevan decimales (47.25, 83.5, 61.75) para poder buscarlos en la respuesta ENTERA de la base, no en un campo.
begin;
create temp table _antes323 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl, p.provolatile as v from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- los permisos por defecto de Supabase, que una base local no trae: sin ellos, olvidarse un revoke no se nota
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create temp table _r323 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r323 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create function pg_temp.k(p text) returns uuid language sql immutable as $f$ select md5('p323|' || p)::uuid $f$;
create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable set search_path = public, pg_temp as $x$ select p_dia $x$;
create function pg_temp.hoy() returns date language sql stable as $f$ select public._inv_hoy_cr() $f$;
create function pg_temp.hora(p_dias int, p_h text) returns timestamptz language sql stable as $f$ select (pg_temp.hoy() - p_dias + p_h::time) at time zone 'America/Costa_Rica' $f$;
insert into auth.users (id, raw_user_meta_data) select pg_temp.k(x), json_build_object('full_name', 'Ficticio 323 ' || x)::jsonb from unnest(array['OW', 'CO', 'MA', 'MB', 'SA', 'IN']) x;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
insert into public.locations (id, name) values ('p323z', 'Local Ficticio 323 Z');
delete from public.profile_locations where profile_id in (select pg_temp.k(x) from unnest(array['MA', 'MB', 'SA']) x);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MB'), 'p323z', true);

create function pg_temp.cred(p text) returns text language sql as $f$ select rpad('cred-' || p, 40, 'x') $f$;
create function pg_temp.arma(p text) returns void language plpgsql as $f$ begin
  insert into public.locations (id, name) values (p, 'Local Ficticio ' || p);
  insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), p, false), (pg_temp.k('SA'), p, false);
  insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k(p || 'JE'), 'Jefa Ficticia', 'cocina', true, p),
    (pg_temp.k(p || 'JB'), 'Jefe Barra', 'barman', true, p), (pg_temp.k(p || 'NO'), 'Nadie Ficticio', 'cocina', true, p);
  insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (pg_temp.k(p || 'JE'), p, 'cocina', pg_temp.k('OW')), (pg_temp.k(p || 'JB'), p, 'barra', pg_temp.k('OW'));
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) select p, a, pg_temp.hoy() - 90, true, pg_temp.k('OW'), pg_temp.hoy() - 90 from unnest(array['cocina', 'barra']) a;
  insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values
    (pg_temp.k(p || 'D'), p, 'Tablet ficticia', array['cocina', 'barra'], encode(sha256(convert_to(pg_temp.cred(p), 'UTF8')), 'hex'), pg_temp.k('OW')),
    (pg_temp.k(p || 'D2'), p, 'Tablet de barra', array['barra'], encode(sha256(convert_to(pg_temp.cred(p || '-2'), 'UTF8')), 'hex'), pg_temp.k('OW'));
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) select pg_temp.k(p || l), p, case l when 'C' then 'barra' else 'cocina' end, 'Lugar ' || l, ascii(l), pg_temp.k('OW'), pg_temp.hora(90, '07:00')
    from unnest(array['A', 'B', 'C']) l;
end $f$;
-- un producto en sus lugares; con costo a mano para el orden
create function pg_temp.prod(p text, q text, p_unidad text, p_lug text, p_costo numeric default 10) returns void language plpgsql as $f$ begin
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen, costo_manual, costo_manual_por, costo_manual_en)
    values (pg_temp.k(p || q), p, 'Prod ' || q, p_unidad, case when p_lug like '%C%' and p_lug ~ '[AB]' then 'general' when p_lug = 'C' then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner',
      case when p_unidad = 'g' then 'g' end, case when p_unidad = 'g' then 1 end, case when p_unidad = 'g' then 'medida' end, p_costo, pg_temp.k('OW'), now());
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) select p, pg_temp.k(p || l), pg_temp.k(p || q), 1, true, pg_temp.k('OW'), pg_temp.hora(90, '08:00') from regexp_split_to_table(p_lug, '') l;
end $f$;
-- un conteo de otro día, puesto directo en la base
create function pg_temp.antes(p text, p_dias int, p_lugar text, p_lin jsonb, p_origen text default 'app', p_h text default '09:00') returns void language plpgsql as $f$
declare e uuid := pg_temp.k(concat(p, p_dias, p_lugar, p_origen)); begin
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, estado, origen, origen_id, enviado_en, recibido_en, aprobado_por, aprobado_en)
    select e, p, lg.area, lg.id, pg_temp.hoy() - p_dias, case when p_origen = 'app' then pg_temp.k(p || 'NO') end, case when p_origen = 'app' then pg_temp.k(p || 'D') end, 'completo', case p_origen when 'app' then 'vigente' else 'reemplazado' end,
           p_origen, case when p_origen <> 'app' then e::text end, pg_temp.hora(p_dias, p_h), pg_temp.hora(p_dias, p_h), case when p_origen = 'app' then pg_temp.k('OW') end, case when p_origen = 'app' then now() end
      from public.inv_lugares lg where lg.id = pg_temp.k(p || p_lugar);
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select e, pg_temp.k(p || key), value::text::numeric from jsonb_each(p_lin);
end $f$;
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; begin
  if p_uid is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true); return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- lo que la base ACEPTA devuelve «paso», nunca null: un null se perdía en `and` y en bool_and (las otras baterías siguen con la de antes)
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'paso') $f$;

-- un pedido como los de antes de la 323: uno que todavía se puede contar y otro de una fecha cerrada
do $viejo$ declare l text; begin foreach l in array array['v', 'w'] loop
  perform pg_temp.arma(l); perform pg_temp.prod(l, 'P', 'botella', 'A'), pg_temp.prod(l, 'Q', 'botella', 'A'), pg_temp.prod(l, 'R', 'botella', 'A'); perform pg_temp.antes(l, case l when 'v' then 0 else 7 end, 'A', '{"P": 1, "Q": 2}');
  update public.inv_conteo_envios set reconteo_motivo = 'de antes', reconteo_por = pg_temp.k('OW'), reconteo_en = now() - interval '1 hour' where location_id = l; end loop; end $viejo$;
-- @@323@@

-- ── Ayudas del reconteo ──
create function pg_temp.lineas(p text, p_lin jsonb) returns jsonb language sql as $f$
  select coalesce(jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(p || key), 'cantidad', value)), '[]') from jsonb_each(p_lin) $f$;
-- un envío desde una tablet. p_rec null = como lo manda la app vieja. p_hace: cuánto esperó en el aparato
create function pg_temp.env(p text, p_id text, p_lugar text, p_lin jsonb, p_no text[] default null, p_rec jsonb default null, p_quien text default 'NO', p_tipo text default 'parcial', p_hace interval default '0', p_cred text default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.cred(coalesce(p_cred, p)), jsonb_build_object('id', pg_temp.k(p || p_id), 'empleado_id', pg_temp.k(p || p_quien), 'lugar_id', pg_temp.k(p || p_lugar), 'tipo', p_tipo,
    'enviado_en', now() - p_hace, 'reloj_aparato', now(), 'lineas', pg_temp.lineas(p, p_lin), 'no_esta', (select coalesce(jsonb_agg(pg_temp.k(p || x)), '[]') from unnest(p_no) x))
    || case when p_rec is null then '{}'::jsonb else jsonb_build_object('reconteo', p_rec) end)) $f$;
create function pg_temp.vig(p text, l text) returns public.inv_conteo_envios language sql as $f$
  select e from public.inv_conteo_envios e where e.lugar_id = pg_temp.k(p || l) and e.fecha_conteo = pg_temp.hoy() and e.estado = 'vigente' and e.tipo <> 'prueba' $f$;
create function pg_temp.num(p text, l text, q text) returns numeric language sql as $f$
  select x.cantidad from public.inv_conteo_lineas x where x.envio_id = (pg_temp.vig(p, l)).id and x.producto_id = pg_temp.k(p || q) $f$;
create function pg_temp.pedir(p_quien text, p text, l text, p_prods text[], p_motivo text default 'no me cierra') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_pedir_reconteo(%L, %L, %L::uuid[])', (pg_temp.vig(p, l)).id, p_motivo, (select array_agg(pg_temp.k(p || x)) from unnest(p_prods) x))) $f$;
create function pg_temp.ped(p text, l text) returns jsonb language sql as $f$   -- lo que la app nueva pone en `reconteo`
  select jsonb_build_object('pedido', rp.pedido) from public._inv_reconteo_abierto(pg_temp.k(p || l), pg_temp.hoy()) rp where rp.pedido is not null $f$;
create function pg_temp.cat(p text, p_area text default 'cocina') returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_catalogo(%L, %L)', pg_temp.cred(p), p_area)) $f$;
create function pg_temp.lug(p_cat jsonb, p text, l text) returns jsonb language sql as $f$
  select x->'envio' from jsonb_array_elements(p_cat->'lugares') x where x->>'id' = pg_temp.k(p || l)::text $f$;
create function pg_temp.verc(p text, p_area text default 'cocina') returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_cierre_ver(%L, %L)', pg_temp.cred(p), p_area)) $f$;
create function pg_temp.cerrar(p text, p_id text, p_huella text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_cierre_cerrar(%L, %L, %L, %L, %L, true)', pg_temp.cred(p), 'cocina', pg_temp.k(p || 'JE'), pg_temp.k(p || p_id), p_huella)) $f$;
create function pg_temp.estl(p_ver jsonb, p text, l text) returns text language sql as $f$
  select x->>'estado' from jsonb_array_elements(p_ver->'resumen'->'lugares') x where x->>'id' = pg_temp.k(p || l)::text $f$;
create function pg_temp.vez(p text, l text, q text, n numeric) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_vez_pasada(%L, %L, %L, %s)', pg_temp.cred(p), pg_temp.k(p || l), pg_temp.k(p || q), n)) $f$;
create function pg_temp.dudas(p text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_dudas(%L, %L, %L)', pg_temp.cred(p), 'cocina', pg_temp.k(p || 'JE'))) $f$;
create function pg_temp.rec(p_quien text, p text, p_area text default 'cocina') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_reconteos(%L, %L, %L)', p, p_area, pg_temp.hoy())) $f$;
create function pg_temp.fila(p text, q text) returns public.inv_conteo_reconteos language sql as $f$
  select r from public.inv_conteo_reconteos r where r.producto_id = pg_temp.k(p || q) order by r.pedido_en desc, (r.estado in ('pendiente', 'contado')) desc, r.resuelto_en desc limit 1 $f$;
create function pg_temp.trae(p jsonb, n text) returns boolean language sql as $f$ select p::text ~ ('(^|[^0-9.])' || replace(n, '.', '\.') || '0*([^0-9]|$)') $f$;
create function pg_temp.a(p_ok boolean, p_que text) returns void language plpgsql as $f$ begin if p_ok is not true then raise exception 'NO: %', p_que; end if; end $f$;
-- el lugar A con P, Q y R (47.25, 83.5 y 61.75), sin aprobar o ya aprobado
create function pg_temp.base(p text, p_aprobado boolean default false) returns void language plpgsql as $f$ begin
  perform pg_temp.arma(p); perform pg_temp.prod(p, 'P', 'botella', 'A'), pg_temp.prod(p, 'Q', 'botella', 'A'), pg_temp.prod(p, 'R', 'botella', 'A'), pg_temp.prod(p, 'S', 'botella', 'B');
  perform pg_temp.a(pg_temp.err(pg_temp.env(p, 'e1', 'A', '{"P": 47.25, "Q": 83.5, "R": 61.75}', null, null, 'NO', 'completo', '1 hour')) = 'paso', 'el primer conteo entra');
  if p_aprobado then perform pg_temp.a((pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k(p || 'e1'))))->>'tipo' = 'completo', 'se aprueba'); end if;
end $f$;

-- ── Escenarios ──
create function pg_temp.s01() returns void language plpgsql as $f$ declare v jsonb; w uuid; begin
  perform pg_temp.base('z'); v := pg_temp.pedir('MA', 'z', 'A', array['P']);
  perform pg_temp.a((v->>'agregados')::int = 1 and v->>'repetido' = 'false', 'se pide un solo producto');
  perform pg_temp.a((pg_temp.fila('z', 'P')).antes = 47.25 and (pg_temp.fila('z', 'P')).pedido_por = pg_temp.k('MA') and (pg_temp.vig('z', 'A')).reconteo_por = pg_temp.k('MA'), 'queda el de antes y quién lo pidió');
  v := pg_temp.cat('z');
  perform pg_temp.a(not pg_temp.trae(v, '47.25'), 'la lista no trae el número de lo pedido');
  perform pg_temp.a(pg_temp.trae(v, '83.5') and pg_temp.trae(v, '61.75'), 'lo no pedido sigue');
  perform pg_temp.a(pg_temp.lug(v, 'z', 'A')->'pedido'->'productos' = jsonb_build_array(pg_temp.k('zP')) and pg_temp.lug(v, 'z', 'A')->'pedido'->>'motivo' = 'no me cierra', 'dice qué recontar');
  perform pg_temp.a(pg_temp.lug(v, 'z', 'A')->>'reconteo_motivo' like 'no me cierra · %actualizá la app', 'a la app vieja le dice que se actualice');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 52}', null, pg_temp.ped('z', 'A'), 'JE');
  perform pg_temp.a(v->>'cumplido' = 'true' and v->>'tipo' = 'completo', 'cumplido y completo'); perform pg_temp.a(not pg_temp.trae(v, '47.25'), 'la respuesta del envío no trae el de antes');
  perform pg_temp.a(pg_temp.num('z', 'A', 'P') = 52 and pg_temp.num('z', 'A', 'Q') = 83.5 and pg_temp.num('z', 'A', 'R') = 61.75, 'lo no pedido conserva su número');
  perform pg_temp.a((select x.contado_en from public.inv_conteo_lineas x where x.envio_id = pg_temp.k('zr1') and x.producto_id = pg_temp.k('zQ')) = now() - interval '1 hour', 'y su hora');
  perform pg_temp.a((pg_temp.fila('z', 'P')).cantidad = 52 and (pg_temp.fila('z', 'P')).empleado_id = pg_temp.k('zJE') and (pg_temp.fila('z', 'P')).dispositivo_id = pg_temp.k('zD') and (pg_temp.fila('z', 'P')).envio_id = pg_temp.k('zr1'), 'queda el de después y quién lo contó');
  perform pg_temp.a((pg_temp.vig('z', 'A')).reconteo_en is null and (pg_temp.vig('z', 'A')).aprobado_en is null and pg_temp.lug(pg_temp.cat('z'), 'z', 'A')->'pedido' = 'null', 'ya no hay pedido');
  perform pg_temp.a((select count(*) from public.inv_conteo_envios e where e.lugar_id = pg_temp.k('zA')) = 2, 'un conteo nuevo, no más');
  v := pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('zr1'))); perform pg_temp.a(v->>'aprobado' = 'true', 'se puede aprobar el nuevo');
  v := pg_temp.rec('CO', 'z');
  perform pg_temp.a((v->0->>'antes')::numeric = 47.25 and (v->0->>'despues')::numeric = 52 and v->0->>'pidio' = 'Ficticio 323 MA' and v->0->>'conto' = 'Jefa Ficticia' and v->0->>'aparato' = 'Tablet ficticia' and v->0->>'estado' = 'cumplido', 'gerencia ve antes y después');
end $f$;
-- la app vieja: manda sin decir que es un reconteo
create function pg_temp.s02() returns void language plpgsql as $f$ declare v jsonb; w public.inv_conteo_envios; begin
  perform pg_temp.base('z'); perform pg_temp.pedir('MA', 'z', 'A', array['P']);
  v := pg_temp.env('z', 'v1', 'A', '{"P": 47.25}'); perform pg_temp.a(pg_temp.err(v) = 'paso', 'no se rompe');
  perform pg_temp.a((pg_temp.fila('z', 'P')).estado = 'pendiente' and (pg_temp.vig('z', 'A')).reconteo_en is not null, 'un parcial viejo no lo cumple');
  v := pg_temp.env('z', 'v2', 'A', '{"P": 47.25, "Q": 83.5, "R": 61.75}', null, null, 'NO', 'completo');
  w := pg_temp.vig('z', 'A'); perform pg_temp.a(w.id = pg_temp.k('zv2') and w.reconteo_en is not null and w.reconteo_motivo = 'no me cierra' and w.reconteo_por = pg_temp.k('MA') and (pg_temp.fila('z', 'P')).estado = 'pendiente', 'un completo viejo tampoco');
  perform pg_temp.a(pg_temp.lug(pg_temp.cat('z'), 'z', 'A')->'pedido'->'productos' = jsonb_build_array(pg_temp.k('zP')), 'la app nueva lo sigue viendo');
  perform pg_temp.a(pg_temp.estl(pg_temp.verc('z'), 'z', 'A') = 'reconteo', 'el cierre lo sigue contando como pedido');
  perform pg_temp.a(pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', w.id))->>'error' like '%se pidió reconteo%', 'no se puede aprobar');
  v := pg_temp.env('z', 'v3', 'A', '{}', null, null, 'NO', 'completo'); perform pg_temp.a((pg_temp.vig('z', 'A')).reconteo_en is not null, '«Terminar conteo» sin nada tampoco');
  v := pg_temp.env('z', 'v4', 'A', '{"Q": 90}'); perform pg_temp.a(pg_temp.num('z', 'A', 'Q') = 90 and (pg_temp.vig('z', 'A')).reconteo_en is not null, 'corregir lo no pedido sí entra');
  v := pg_temp.env('z', 'v5', 'A', '{"P": 40}', null, '{"otra": 1}'); perform pg_temp.a((pg_temp.fila('z', 'P')).estado = 'pendiente', 'una marca que no es un pedido no lo cumple');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 47.25}', null, pg_temp.ped('z', 'A')); perform pg_temp.a(v->>'cumplido' = 'true' and pg_temp.num('z', 'A', 'P') = 47.25 and pg_temp.num('z', 'A', 'Q') = 90, 'contado de nuevo con el mismo número, sí');
end $f$;
-- un lugar ya aprobado: sigue valiendo hasta que esté TODO lo pedido
create function pg_temp.s03() returns void language plpgsql as $f$ declare v jsonb; begin
  perform pg_temp.base('z', true); perform pg_temp.a(pg_temp.vez('z', 'A', 'P', 1)->>'cantidad' = '47.25', 'sin pedido, «la vez pasada» de un aprobado es el de hoy');
  perform pg_temp.pedir('OW', 'z', 'A', array['P', 'Q']);
  perform pg_temp.a(pg_temp.vez('z', 'A', 'P', 1) = '{"fuera": false}', 'con pedido, «la vez pasada» no lo dice');
  perform pg_temp.a(pg_temp.vez('z', 'A', 'R', 1)->>'fuera' = 'true', 'de lo no pedido, sí');
  v := pg_temp.env('z', 'v1', 'A', '{"P": 1, "Q": 2, "R": 3}', null, null, 'NO', 'completo');
  perform pg_temp.a(v->>'error' like 'P0001%actualizá la app%' and (pg_temp.vig('z', 'A')).id = pg_temp.k('ze1') and pg_temp.num('z', 'A', 'P') = 47.25, 'la app vieja no pisa un aprobado');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 50}', null, pg_temp.ped('z', 'A'));
  perform pg_temp.a(v->>'cumplido' = 'false' and (v->>'faltan')::int = 1 and (pg_temp.vig('z', 'A')).id = pg_temp.k('ze1') and (pg_temp.vig('z', 'A')).aprobado_en is not null, 'con uno de dos no se cumple y sigue valiendo el aprobado');
  v := pg_temp.cat('z'); perform pg_temp.a(pg_temp.lug(v, 'z', 'A')->'pedido'->'productos' = jsonb_build_array(pg_temp.k('zQ')) and pg_temp.lug(v, 'z', 'A')->'pedido'->>'contados' = '1', 'falta uno');
  perform pg_temp.a(not pg_temp.trae(v, '47.25') and not pg_temp.trae(v, '83.5') and not pg_temp.trae(v, '50'), 'ni los de antes ni el que ya se recontó');
  perform pg_temp.a(pg_temp.estl(pg_temp.verc('z'), 'z', 'A') = 'vale_reconteo', 'el cierre: sigue valiendo');
  v := pg_temp.env('z', 'r2', 'A', '{}', array['Q'], pg_temp.ped('z', 'A'), 'JE');
  perform pg_temp.a(v->>'cumplido' = 'true' and (pg_temp.vig('z', 'A')).id = pg_temp.k('zr2') and (pg_temp.vig('z', 'A')).tipo = 'completo' and (pg_temp.vig('z', 'A')).aprobado_en is null, 'con los dos entra el nuevo, sin aprobar');
  perform pg_temp.a(pg_temp.num('z', 'A', 'P') = 50 and pg_temp.num('z', 'A', 'Q') is null and pg_temp.num('z', 'A', 'R') = 61.75, 'los números');
  perform pg_temp.a((select x.antes = 83.5 and x.estado = 'propuesto' and x.empleado_id = pg_temp.k('zJE') from public.inv_conteo_no_esta x where x.envio_id = pg_temp.k('zr2') and x.producto_id = pg_temp.k('zQ')), '«no está» queda con el número de antes, para quien aprueba');
  perform pg_temp.a((pg_temp.fila('z', 'P')).empleado_id = pg_temp.k('zNO') and (pg_temp.fila('z', 'Q')).empleado_id = pg_temp.k('zJE') and (pg_temp.fila('z', 'Q')).no_esta, 'cada uno con quien lo contó');
end $f$;
-- dado de baja o movido entre el pedido y el reconteo
create function pg_temp.s04() returns void language plpgsql as $f$ declare v jsonb; begin
  perform pg_temp.base('z'); perform pg_temp.pedir('MA', 'z', 'A', array['P', 'Q']); update public.inv_productos set activo = false where id = pg_temp.k('zP');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 40, "Q": 80}', null, pg_temp.ped('z', 'A'));
  perform pg_temp.a(v->>'cumplido' = 'true' and v->'descartadas'->0->>'motivo' = 'ya_no_esta' and jsonb_array_length(v->'descartadas') = 1, 'el de baja no traba, y se avisa');
  perform pg_temp.a((pg_temp.fila('z', 'P')).estado = 'anulado' and pg_temp.num('z', 'A', 'P') is null and pg_temp.num('z', 'A', 'Q') = 80 and pg_temp.num('z', 'A', 'R') = 61.75, 'queda anulado y lo demás entra');
end $f$;
create function pg_temp.s05() returns void language plpgsql as $f$ declare v jsonb; begin
  perform pg_temp.base('z'); perform pg_temp.pedir('MA', 'z', 'A', array['P']); update public.inv_producto_lugar set activo = false, baja_por = pg_temp.k('OW'), baja_en = now() where producto_id = pg_temp.k('zP');
  v := pg_temp.cat('z');
  perform pg_temp.a(pg_temp.lug(v, 'z', 'A')->'pedido' = 'null' and pg_temp.lug(v, 'z', 'A')->>'reconteo' = 'false' and (pg_temp.vig('z', 'A')).id = pg_temp.k('ze1') and pg_temp.num('z', 'A', 'Q') = 83.5, 'si salió lo único pedido, el lugar deja de estar trabado y vale lo que había');
  perform pg_temp.a((pg_temp.fila('z', 'P')).estado = 'anulado', 'y queda dicho');
end $f$;
create function pg_temp.s06() returns void language plpgsql as $f$ declare v jsonb; e jsonb; begin
  perform pg_temp.base('z'); perform pg_temp.pedir('MA', 'z', 'A', array['P', 'Q']); e := pg_temp.ped('z', 'A'); perform pg_temp.env('z', 'r1', 'A', '{"Q": 80}', null, e, 'JE');
  perform pg_temp.a((pg_temp.vig('z', 'A')).id = pg_temp.k('ze1'), 'falta P'); update public.inv_producto_lugar set activo = false, baja_por = pg_temp.k('OW'), baja_en = now() where producto_id = pg_temp.k('zP');
  v := pg_temp.cat('z');
  perform pg_temp.a(pg_temp.num('z', 'A', 'Q') = 80 and (pg_temp.vig('z', 'A')).empleado_id = pg_temp.k('zJE') and (pg_temp.vig('z', 'A')).reconteo_en is null, 'lo ya recontado entra solo al salir lo que faltaba');
  v := pg_temp.env('z', 'r1', 'A', '{"Q": 80}', null, e, 'JE'); perform pg_temp.a(v->>'repetido' = 'true' and v->>'cumplido' = 'true', 'y el reintento de ese envío no duplica');
end $f$;
-- pedir de nuevo antes de que se cumpla
create function pg_temp.s07() returns void language plpgsql as $f$ declare v jsonb; e jsonb; begin
  perform pg_temp.base('z'); perform pg_temp.pedir('MA', 'z', 'A', array['P']); e := pg_temp.ped('z', 'A');
  v := pg_temp.pedir('OW', 'z', 'A', array['P'], 'otra vez'); perform pg_temp.a(v->>'repetido' = 'true' and v->>'motivo' = 'no me cierra' and (pg_temp.fila('z', 'P')).pedido_por = pg_temp.k('MA'), 'lo mismo: repetido');
  v := pg_temp.pedir('OW', 'z', 'A', array['P', 'Q'], 'este también');
  perform pg_temp.a((v->>'agregados')::int = 1 and v->>'motivo' = 'no me cierra · este también' and pg_temp.ped('z', 'A') = e and (pg_temp.fila('z', 'Q')).pedido_por = pg_temp.k('OW') and (pg_temp.vig('z', 'A')).reconteo_por = pg_temp.k('MA'), 'otro: se suma al mismo pedido, con quién lo pidió');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 50}', null, e); perform pg_temp.a(v->>'cumplido' = 'false', 'el que salió sabiendo solo el primero no cumple todo');
  v := pg_temp.pedir('OW', 'z', 'A', null, 'todo'); perform pg_temp.a((v->>'agregados')::int = 1 and (pg_temp.fila('z', 'P')).estado = 'contado', 'todo el lugar: suma lo que falta y no pierde lo recontado');
  v := pg_temp.env('z', 'r2', 'A', '{"Q": 80, "R": 60}', null, e); perform pg_temp.a(v->>'cumplido' = 'true' and pg_temp.num('z', 'A', 'P') = 50 and pg_temp.num('z', 'A', 'R') = 60, 'y se cumple con todo');
  perform pg_temp.a((select count(*) from public.inv_conteo_envios where lugar_id = pg_temp.k('zA')) = 2, 'un solo conteo nuevo');
  v := pg_temp.pedir('MA', 'z', 'A', array['P']); perform pg_temp.a((v->>'agregados')::int = 1 and pg_temp.ped('z', 'A') <> e and (pg_temp.fila('z', 'P')).antes = 50, 'cumplido, se puede pedir otro');
  v := pg_temp.env('z', 'r3', 'A', '{"P": 99}', null, e); perform pg_temp.a((pg_temp.fila('z', 'P')).estado = 'pendiente' and v->'descartadas'->0->>'motivo' = 'ya_recontado', 'una respuesta al pedido viejo no cumple el nuevo');
end $f$;
-- sin señal, reintentos y dos tablets
create function pg_temp.s08() returns void language plpgsql as $f$ declare v jsonb; e jsonb; begin
  perform pg_temp.base('z'); perform pg_temp.pedir('MA', 'z', 'A', array['P', 'Q']); e := pg_temp.ped('z', 'A');
  update public.inv_conteo_reconteos set pedido_en = now() - interval '3 hours' where location_id = 'z';
  v := pg_temp.env('z', 'r1', 'A', '{"P": 50}', null, e, 'NO', 'parcial', '30 minutes'); perform pg_temp.a((pg_temp.fila('z', 'P')).contado_en = now() - interval '30 minutes', 'la hora es la de cuando se contó');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 50}', null, e, 'NO', 'parcial', '30 minutes'); perform pg_temp.a(v->>'repetido' = 'true' and v->>'cumplido' = 'false' and v->'descartadas' = '[]', 'reintento: repetido y sin avisos');
  v := pg_temp.env('z', 'r2', 'A', '{"P": 44}', null, e, 'JE', 'parcial', '2 hours'); perform pg_temp.a((pg_temp.fila('z', 'P')).cantidad = 50 and v->'descartadas'->0->>'motivo' = 'ya_recontado' and not pg_temp.trae(v, '47.25') and not pg_temp.trae(v, '50'), 'uno más viejo no pisa, se avisa y no dice el número');
  v := pg_temp.env('z', 'r3', 'A', '{"P": 51}', null, e, 'JE'); perform pg_temp.a((pg_temp.fila('z', 'P')).cantidad = 51 and (pg_temp.fila('z', 'P')).empleado_id = pg_temp.k('zJE'), 'uno más nuevo, sí');
  v := pg_temp.env('z', 'r4', 'A', '{"Q": 80}', null, e); perform pg_temp.a(v->>'cumplido' = 'true', 'cumplido');
  v := pg_temp.env('z', 'r4', 'A', '{"Q": 80}', null, e); perform pg_temp.a(v->>'repetido' = 'true' and v->>'cumplido' = 'true' and v->'a_confirmar' = '[]', 'el que cumplió, reintentado');
  v := pg_temp.env('z', 'r5', 'A', '{"Q": 80}', null, e, 'JE'); perform pg_temp.a(v->'descartadas' = '[]' and v->>'cumplido' = 'true', 'la otra tablet con el mismo número: nada que avisar');
  v := pg_temp.env('z', 'r6', 'A', '{"Q": 70}', null, e, 'JE'); perform pg_temp.a(v->'descartadas'->0->>'motivo' = 'ya_recontado' and pg_temp.num('z', 'A', 'Q') = 80 and (pg_temp.vig('z', 'A')).id = pg_temp.k('zr4'), 'con otro número: se avisa y no cambia nada');
end $f$;
create function pg_temp.s09() returns void language plpgsql as $f$ declare v jsonb; e jsonb; begin
  perform pg_temp.base('z'); perform pg_temp.prod('z', 'X', 'botella', 'B'); perform pg_temp.pedir('MA', 'z', 'A', array['P']); e := pg_temp.ped('z', 'A');
  perform pg_temp.a(pg_temp.err(pg_temp.env('z', 'x1', 'A', '{"Q": 1}', null, e)) = '22023', 'uno que no pidieron');
  perform pg_temp.a(pg_temp.err(pg_temp.env('z', 'x2', 'B', '{"P": 1}', null, e)) = '22023', 'el pedido de otro lugar');
  perform pg_temp.a(pg_temp.err(pg_temp.env('z', 'x3', 'A', '{"P": null}', null, e)) = '22023' and pg_temp.err(pg_temp.env('z', 'x4', 'A', '{"P": -1}', null, e)) = '22023' and pg_temp.err(pg_temp.env('z', 'x5', 'A', '{"P": "mucho"}', null, e)) = '22023', 'vacío, negativo o ilegible no es cero');
  perform pg_temp.a(pg_temp.err(pg_temp.env('z', 'x6', 'A', '{"P": 5}', array['P'], e)) = '22023', 'número y «no está» a la vez');
  perform pg_temp.a(pg_temp.err(pg_temp.env('z', 'x7', 'A', '{"P": 5}', null, e, 'nadie')) = '42501', 'un nombre que no es de acá');
  perform pg_temp.a(pg_temp.err(pg_temp.env('z', 'x8', 'A', '{"P": 5}', null, e, 'NO', 'parcial', '0', 'z-2')) = '42501', 'una tablet de la otra área');
  perform pg_temp.a((pg_temp.fila('z', 'P')).estado = 'pendiente', 'nada de eso lo cumple');
  v := pg_temp.env('z', 'x9', 'A', '{}', null, e); perform pg_temp.a(v->>'cumplido' = 'false', 'un envío vacío tampoco');
  update public.inv_conteo_reconteos set fecha_conteo = pg_temp.hoy() - 2 where location_id = 'z'; perform pg_temp.a(pg_temp.env('z', 'xa', 'A', '{"P": 5}', null, e)->>'error' like 'P0001:la fecha%ya cerró%', 'la fecha ya cerró');
  update public.inv_conteo_reconteos set fecha_conteo = pg_temp.hoy() where location_id = 'z'; v := pg_temp.env('z', 'xb', 'A', '{"P": 0}', null, e); perform pg_temp.a(v->>'cumplido' = 'true' and pg_temp.num('z', 'A', 'P') = 0, 'cero sí es una respuesta');
end $f$;
-- «Contarlo de nuevo» desde una duda (314)
create function pg_temp.s10() returns void language plpgsql as $f$ declare v jsonb; begin
  perform pg_temp.base('z'); v := pg_temp.env('z', 'd1', 'A', '{"P": 52}', null, '{"propio": true}', 'JE');
  perform pg_temp.a(pg_temp.err(v) = 'paso' and pg_temp.num('z', 'A', 'P') = 52 and pg_temp.num('z', 'A', 'Q') = 83.5 and not pg_temp.trae(v, '47.25'), 'entra y no dice el de antes');
  perform pg_temp.a((pg_temp.fila('z', 'P')).origen = 'tablet' and (pg_temp.fila('z', 'P')).antes = 47.25 and (pg_temp.fila('z', 'P')).cantidad = 52 and (pg_temp.fila('z', 'P')).pedido_empleado = pg_temp.k('zJE') and (pg_temp.fila('z', 'P')).empleado_id = pg_temp.k('zJE') and (pg_temp.fila('z', 'P')).envio_id = pg_temp.k('zd1'), 'queda anotado');
  v := pg_temp.env('z', 'd1', 'A', '{"P": 52}', null, '{"propio": true}', 'JE'); perform pg_temp.a(v->>'repetido' = 'true' and (select count(*) from public.inv_conteo_reconteos where location_id = 'z') = 1, 'reintento');
  perform pg_temp.pedir('MA', 'z', 'A', array['P', 'Q']); v := pg_temp.env('z', 'd2', 'A', '{"P": 53, "R": 60}', null, '{"propio": true}', 'JE');
  perform pg_temp.a((select count(*) from public.inv_conteo_reconteos r where r.producto_id = pg_temp.k('zP') and r.estado = 'pendiente') = 1 and (pg_temp.vig('z', 'A')).reconteo_en is not null, 'no cumple lo que pidió gerencia');
  perform pg_temp.a((select count(*) from public.inv_conteo_reconteos r where r.pedido = pg_temp.k('zd2')) = 1, 'de lo no pedido, queda anotado');
end $f$;
create function pg_temp.s11() returns void language plpgsql as $f$ declare v jsonb; begin   -- la duda no sale mientras se recuenta
  perform pg_temp.base('z'); perform pg_temp.antes('z', 7, 'A', '{"P": 200, "Q": 80, "R": 60}'); v := pg_temp.dudas('z');
  perform pg_temp.a(jsonb_array_length(v->'dudas') = 1 and pg_temp.trae(v, '47.25'), 'sin pedido, la duda dice el número');
  perform pg_temp.pedir('MA', 'z', 'A', array['P']); v := pg_temp.dudas('z'); perform pg_temp.a(v->'dudas' = '[]' and not pg_temp.trae(v, '47.25'), 'con pedido, no sale ni lo dice');
  perform pg_temp.env('z', 'r1', 'A', '{"P": 48}', null, pg_temp.ped('z', 'A')); v := pg_temp.dudas('z'); perform pg_temp.a(jsonb_array_length(v->'dudas') = 1 and pg_temp.trae(v, '48'), 'recontado, vuelve a salir con el nuevo');
end $f$;
-- muy distinto a la vez pasada: se cuenta sin decirlo, y lo confirma el jefe al cerrar (247)
create function pg_temp.s12() returns void language plpgsql as $f$ declare v jsonb; h text; begin
  perform pg_temp.arma('z'); perform pg_temp.prod('z', 'P', 'botella', 'A'), pg_temp.prod('z', 'Q', 'botella', 'A'); perform pg_temp.antes('z', 7, 'A', '{"P": 10, "Q": 80}'); perform pg_temp.env('z', 'e1', 'A', '{"P": 47.25, "Q": 80}', null, null, 'NO', 'completo');
  v := pg_temp.verc('z'); perform pg_temp.a(pg_temp.trae(v, '47.25'), 'sin pedido, el cierre lo muestra para confirmar'); h := v->>'huella';
  perform pg_temp.pedir('MA', 'z', 'A', array['P']); v := pg_temp.verc('z'); perform pg_temp.a(not pg_temp.trae(v, '47.25') and pg_temp.estl(v, 'z', 'A') = 'reconteo', 'con pedido, el resumen del cierre no lo trae');
  perform pg_temp.a(v->>'huella' = md5(public._inv_cierre_resumen('z', 'cocina', pg_temp.hoy())::text), 'la huella es la de siempre');
  v := pg_temp.env('z', 'v1', 'A', '{"P": 47.25}'); perform pg_temp.a(v->'a_confirmar' = '[]', 'la app vieja tampoco lo recibe en la respuesta');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 46}', null, pg_temp.ped('z', 'A')); perform pg_temp.a(v->'a_confirmar' = '[]' and v->>'cumplido' = 'true', 'no dice que es muy distinto');
  perform pg_temp.a((select l.fuera_banda and not l.fuera_confirmado from public.inv_conteo_lineas l where l.envio_id = pg_temp.k('zr1') and l.producto_id = pg_temp.k('zP')), 'pero queda marcado');
  v := pg_temp.verc('z'); perform pg_temp.a(pg_temp.estl(v, 'z', 'A') = 'a_confirmar' and pg_temp.trae(v, '46'), 'y el jefe lo ve al cerrar');
end $f$;
-- el cierre del jefe (307) no cambia
create function pg_temp.s13() returns void language plpgsql as $f$ declare v jsonb; begin
  perform pg_temp.base('z'); perform pg_temp.env('z', 'b1', 'B', '{"S": 4}', null, null, 'NO', 'completo'); perform pg_temp.pedir('MA', 'z', 'A', array['P']);
  perform pg_temp.env('z', 'r0', 'A', '{}', null, pg_temp.ped('z', 'A')); v := pg_temp.cerrar('z', 'c1', pg_temp.verc('z')->>'huella');
  perform pg_temp.a(v->'cierre'->>'tipo' = 'a_medias' and (pg_temp.vig('z', 'A')).aprobado_en is null and (pg_temp.vig('z', 'B')).aprobado_en is not null, 'con un pedido sin cumplir, ese lugar no vale y lo demás sí');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 50}', null, pg_temp.ped('z', 'A')); perform pg_temp.a(v->>'cumplido' = 'true' and (select reabierto_en is not null from public.inv_conteo_cierres where id = pg_temp.k('zc1')), 'al llegar el reconteo, el área se reabre');
  v := pg_temp.cerrar('z', 'c2', pg_temp.verc('z')->>'huella'); perform pg_temp.a(v->'cierre'->>'tipo' = 'completo' and (pg_temp.vig('z', 'A')).aprobado_en is not null, 'y se cierra completo');
  v := pg_temp.pedir('CO', 'z', 'A', array['Q']); perform pg_temp.a(pg_temp.err(v) = 'paso' and (select reabierto_por = pg_temp.k('CO') from public.inv_conteo_cierres where id = pg_temp.k('zc2')), 'pedir reconteo reabre el cierre');
end $f$;
create function pg_temp.s14() returns void language plpgsql as $f$ declare v jsonb; begin   -- producto en dos áreas (304)
  perform pg_temp.arma('z'); perform pg_temp.prod('z', 'P', 'botella', 'AC'); perform pg_temp.env('z', 'e1', 'A', '{"P": 47.25}', null, null, 'NO', 'completo'); perform pg_temp.env('z', 'e2', 'C', '{"P": 83.5}', null, null, 'NO', 'completo');
  perform pg_temp.pedir('MA', 'z', 'A', array['P']); perform pg_temp.a(not pg_temp.trae(pg_temp.cat('z'), '47.25') and pg_temp.trae(pg_temp.cat('z', 'barra'), '83.5'), 'se tapa el de Cocina; Barra sigue como estaba');
  v := pg_temp.env('z', 'b1', 'C', '{"P": 80}'); perform pg_temp.a((pg_temp.fila('z', 'P')).estado = 'pendiente' and (pg_temp.vig('z', 'C')).reconteo_en is null, 'contarlo en Barra no cumple lo pedido en Cocina');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 40}', null, pg_temp.ped('z', 'A')); perform pg_temp.a(pg_temp.num('z', 'A', 'P') = 40 and pg_temp.num('z', 'C', 'P') = 80, 'cada área con lo suyo');
end $f$;
create function pg_temp.s15() returns void language plpgsql as $f$ declare v jsonb; begin   -- completo o a medias
  perform pg_temp.base('z', true); perform pg_temp.pedir('OW', 'z', 'A', array['P']); perform pg_temp.prod('z', 'N', 'botella', 'A');
  v := pg_temp.env('z', 'r1', 'A', '{"P": 50}', null, pg_temp.ped('z', 'A')); perform pg_temp.a(v->>'tipo' = 'completo', 'un completo sigue completo aunque hayan sumado un producto al lugar');
  perform pg_temp.arma('y'); perform pg_temp.prod('y', 'P', 'botella', 'A'), pg_temp.prod('y', 'Q', 'botella', 'A'), pg_temp.prod('y', 'R', 'botella', 'A'); perform pg_temp.env('y', 'e1', 'A', '{"P": 3}');
  perform pg_temp.pedir('OW', 'y', 'A', array['P']); v := pg_temp.env('y', 'r1', 'A', '{"P": 4}', null, pg_temp.ped('y', 'A')); perform pg_temp.a(v->>'cumplido' = 'true' and v->>'tipo' = 'parcial' and (pg_temp.vig('y', 'A')).reconteo_en is null, 'a medias: el pedido se cumple y el lugar sigue a medias');
  perform pg_temp.pedir('OW', 'y', 'A', array['Q', 'R']); perform pg_temp.a((pg_temp.fila('y', 'Q')).antes is null, 'se puede pedir uno que no tenía número');
  v := pg_temp.env('y', 'r2', 'A', '{"Q": 1, "R": 2}', null, pg_temp.ped('y', 'A')); perform pg_temp.a(v->>'tipo' = 'completo' and pg_temp.num('y', 'A', 'P') = 4, 'sin faltantes queda completo');
end $f$;
create function pg_temp.s16() returns void language plpgsql as $f$ declare v jsonb; begin   -- quién pide y quién ve; con sesión
  perform pg_temp.base('z', true);
  perform pg_temp.a((select bool_and(pg_temp.err(pg_temp.pedir(q, 'z', 'A', array['P'])) = '42501' and pg_temp.err(pg_temp.rec(q, 'z')) = '42501') from unnest(array['MB', 'SA', 'IN']) q), 'ni otro manager, ni salón, ni una cuenta apagada');
  perform pg_temp.a(pg_temp.err(pg_temp.pedir('OW', 'z', 'A', array['S'])) = '22023' and pg_temp.err(pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_pedir_reconteo(%L, %L, ''{}'')', pg_temp.k('ze1'), 'motivo'))) = '22023', 'ni uno de otro lugar, ni ninguno');
  v := pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_pedir_reconteo(p_envio => %L, p_motivo => %L)', pg_temp.k('ze1'), 'todo de nuevo')); perform pg_temp.a((v->>'agregados')::int = 3, 'la app vieja de gerencia pide todo el lugar');
  v := pg_temp.como(pg_temp.k('MA'), 'public.inv_conteo_catalogo(''z'', ''cocina'')'); perform pg_temp.a(jsonb_array_length(pg_temp.lug(v, 'z', 'A')->'pedido'->'productos') = 3 and not pg_temp.trae(v, '47.25') and not pg_temp.trae(v, '61.75'), 'con sesión, también a ciegas');
  perform pg_temp.a(pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_vez_pasada(''z'', %L, %L, 1)', pg_temp.k('zA'), pg_temp.k('zP'))) = '{"fuera": false}', 'ni la vez pasada');
  v := pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_enviar(''z'', %L::jsonb)', jsonb_build_object('id', pg_temp.k('zr1'), 'empleado_id', pg_temp.k('zNO'), 'lugar_id', pg_temp.k('zA'), 'tipo', 'parcial', 'reconteo', pg_temp.ped('z', 'A'), 'lineas', pg_temp.lineas('z', '{"P": 1, "Q": 2, "R": 3}'))));
  perform pg_temp.a(v->>'cumplido' = 'true' and (pg_temp.fila('z', 'P')).perfil_id = pg_temp.k('MA'), 'y se cumple con sesión');
end $f$;
create function pg_temp.s17() returns void language plpgsql as $f$ declare v jsonb; begin   -- salió del lugar y volvió, con el pedido abierto
  perform pg_temp.base('z'); perform pg_temp.pedir('MA', 'z', 'A', array['P', 'Q']); update public.inv_productos set activo = false where id = pg_temp.k('zP'); perform pg_temp.cat('z'); perform pg_temp.a((pg_temp.fila('z', 'P')).estado = 'anulado', 'anulado');
  update public.inv_productos set activo = true where id = pg_temp.k('zP'); v := pg_temp.pedir('OW', 'z', 'A', array['P']); perform pg_temp.a((v->>'agregados')::int = 1 and (pg_temp.fila('z', 'P')).estado = 'pendiente' and (pg_temp.fila('z', 'P')).pedido_por = pg_temp.k('OW'), 'se puede volver a pedir');
end $f$;
create function pg_temp.quieto() returns text language sql as $f$ select md5(concat((select count(*) from public.inv_movimientos), (select count(*) from public.cash_movements),
  (select string_agg(e.id::text || e.estado || coalesce(e.aprobado_en::text, ''), '' order by e.id) from public.inv_conteo_envios e where e.location_id = 'y'), public.inv_stock('y', 'cocina', pg_temp.hoy())::text, public.inv_consumo_real('y', 'cocina')::text)) $f$;
create function pg_temp.s18() returns void language plpgsql as $f$ declare a text; begin   -- lo de los demás locales, stock, consumo, compras y caja
  perform pg_temp.base('y', true); perform pg_temp.base('z'); perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true); a := pg_temp.quieto();
  perform pg_temp.pedir('MA', 'z', 'A', array['P']); perform pg_temp.env('z', 'r1', 'A', '{"P": 50}', null, pg_temp.ped('z', 'A'));
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true); perform pg_temp.a(a = pg_temp.quieto(), 'quedan iguales');
end $f$;

create function pg_temp.corre(p_esc text) returns text language plpgsql as $f$ begin   -- null = pasó; se descarta todo lo que hizo
  execute format('select pg_temp.%I()', p_esc); raise exception 'BIEN';
exception when others then reset role; return nullif(sqlerrm, 'BIEN'); end $f$;
do $c$ declare s text; e text; begin for s in select p.proname from pg_proc p where p.pronamespace = pg_my_temp_schema() and p.proname ~ '^s[0-9]{2}$' order by 1 loop
  e := pg_temp.corre(s); perform pg_temp.r(s || ' ' || (select count(*) from regexp_matches((select prosrc from pg_proc where pronamespace = pg_my_temp_schema() and proname = s), 'pg_temp\.a\(', 'g')) || ' chequeos', e is null, e); end loop; end $c$;

-- ── Catálogo ──
select pg_temp.r('F01 solo cambiaron las funciones de la lista', (select array_agg(split_part(a.f, '(', 1) order by a.f) from _antes323 a left join pg_proc p on p.oid = to_regprocedure(a.f) where a.f !~ '_inv_conteo_fecha' and (md5(p.prosrc), p.proacl::text) is distinct from (a.h, a.acl))
  = array['_inv_conteo_catalogo', 'inv_aparato_catalogo', 'inv_aparato_cierre_ver', 'inv_aparato_dudas', 'inv_aparato_enviar', 'inv_aparato_vez_pasada', 'inv_conteo_catalogo', 'inv_conteo_enviar', 'inv_conteo_pedir_reconteo', 'inv_conteo_vez_pasada']);
select pg_temp.r('F02 lo nuevo no se abre de más', (select count(*) = 8 and bool_and(not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('service_role', p.oid, 'execute')
    and has_function_privilege('authenticated', p.oid, 'execute') = (p.proname !~ '^_') and p.prosecdef and p.proconfig::text like '%search_path=public, pg_temp%')
  from pg_proc p where p.pronamespace = 'public'::regnamespace and not exists (select 1 from _antes323 a where a.f = p.oid::regprocedure::text)));
select pg_temp.r('F03 la tabla no se lee ni se escribe directo', (select relrowsecurity from pg_class where oid = 'public.inv_conteo_reconteos'::regclass) and not exists (select 1 from pg_policies where tablename = 'inv_conteo_reconteos')
  and not has_table_privilege('anon', 'public.inv_conteo_reconteos', 'select') and not has_table_privilege('authenticated', 'public.inv_conteo_reconteos', 'select, insert, update, delete'));
select pg_temp.r('F04 un pedido de antes de la 323 quedó como pedido de todo el lugar, con su autor; el de una fecha cerrada, no', (select count(*) = 3 and bool_and(r.estado = 'pendiente' and r.pedido_por = pg_temp.k('OW') and r.motivo = 'de antes') and count(distinct r.pedido) = 1 from public.inv_conteo_reconteos r where r.location_id = 'v')
  and not exists (select 1 from public.inv_conteo_reconteos where location_id = 'w'));

-- ── Mutaciones: el escenario pasa con la 323 y deja de pasar sin esa línea ──
create temp table _m323 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_esc text) returns void language plpgsql as $f$
declare v_def text; v_e text; begin
  begin
    select pg_get_functiondef(to_regproc('public.' || p_fn)) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a); v_e := pg_temp.corre(p_esc);
    raise exception '%', case when v_e like 'NO: %' then 'MUT:cae' else 'no cae: ' || coalesce(v_e, 'pasa igual') end;
  exception when others then v_e := sqlerrm; end;
  insert into _m323 values (p_nombre || case when v_e = 'MUT:cae' then '' else ' (' || left(v_e, 160) || ')' end, v_e = 'MUT:cae');
end $f$;
select pg_temp.mutar('M01 la lista trae el número de lo pedido', '_inv_conteo_catalogo', 'l.envio_id = e.id and l.producto_id <> all (rp.tapados)', 'l.envio_id = e.id', 's01');
select pg_temp.mutar('M02 «la vez pasada» lo dice (aparato)', 'inv_aparato_vez_pasada', $$r.estado in ('pendiente', 'contado')$$, 'false', 's03');
select pg_temp.mutar('M03 «la vez pasada» lo dice (sesión)', 'inv_conteo_vez_pasada', $$r.estado in ('pendiente', 'contado')$$, 'false', 's16');
select pg_temp.mutar('M04 el resumen del cierre lo trae', 'inv_aparato_cierre_ver', 'public._inv_reconteo_tapar(v_res, v_fecha)', 'v_res', 's12');
select pg_temp.mutar('M05 la duda lo dice', 'inv_aparato_dudas', $$and r.estado in ('pendiente', 'contado')$$, 'and false', 's11');
select pg_temp.mutar('M06 la respuesta a la app vieja lo dice', '_inv_conteo_recibir', 'case when cardinality(v_tapar) = 0 then v_res else', 'case when true then v_res else', 's12');
select pg_temp.mutar('M07 cualquier envío cumple el pedido', '_inv_conteo_recibir', 'if v_prev.reconteo_en is not null and exists', 'if false and exists', 's02');
select pg_temp.mutar('M08 la app vieja pisa un aprobado', '_inv_conteo_recibir', 'if v_prev.aprobado_en is not null then', 'if false then', 's03');
select pg_temp.mutar('M09 se cumple con uno solo', '_inv_reconteo_resolver', $$where r.pedido = p_pedido and r.estado = 'pendiente') then return false$$, $$where false) then return false$$, 's03');
select pg_temp.mutar('M10 lo no pedido se pierde', '_inv_reconteo_resolver', 'where l.envio_id = v.id and public._inv_en_lugar', 'where false and public._inv_en_lugar', 's01');
select pg_temp.mutar('M11 lo no pedido pierde su hora', '_inv_reconteo_resolver', 'coalesce(l.contado_en, v.recibido_en)', 'now()', 's01');
select pg_temp.mutar('M12 el que salió del lugar traba el pedido', '_inv_reconteo_resolver', $$and not public._inv_en_lugar(r.lugar_id, r.producto_id);$$, 'and false;', 's04');
select pg_temp.mutar('M13 si salió todo lo pedido, el lugar queda trabado', '_inv_reconteo_resolver', 'set reconteo_motivo = null, reconteo_por = null, reconteo_en = null', 'set tipo = tipo', 's05');
select pg_temp.mutar('M14 nadie pone al día los pedidos', 'inv_aparato_catalogo', 'perform public._inv_reconteo_ajustar(d.location_id, p_area);', '', 's06');
select pg_temp.mutar('M15 pedir de nuevo borra lo recontado', 'inv_conteo_pedir_reconteo', $$where inv_conteo_reconteos.estado = 'anulado'$$, 'where true', 's07');
select pg_temp.mutar('M16 pedir de nuevo abre otro pedido', 'inv_conteo_pedir_reconteo', 'coalesce(v_pedido, v_nuevo)', 'v_nuevo', 's07');
select pg_temp.mutar('M17 el que pidió después se queda con lo del primero', 'inv_conteo_pedir_reconteo', 'reconteo_por = case when v_pedido is null then auth.uid() else reconteo_por end', 'reconteo_por = auth.uid()', 's07');
select pg_temp.mutar('M18 un reintento es un envío nuevo', '_inv_conteo_recibir', 'q.pedido = v_pedido and q.envio_aparato = v_id) then', 'false) then', 's08');
select pg_temp.mutar('M19 uno más viejo pisa', '_inv_conteo_recibir', $$r.estado = 'contado' and r.contado_en > v_hora$$, 'false', 's08');
select pg_temp.mutar('M20 el segundo se descarta callado', '_inv_conteo_recibir', 'if (r.cantidad, r.no_esta) is distinct from (x.cantidad, x.no_esta) then', 'if false then', 's08');
select pg_temp.mutar('M21 acepta uno que no pidieron', '_inv_conteo_recibir', $$if not found then raise exception 'un producto no es de los que pidieron$$, $$if false then raise exception 'un producto no es de los que pidieron$$, 's09');
select pg_temp.mutar('M22 vacío vale', '_inv_conteo_recibir', '(x.no_esta or x.cantidad >= 0 and x.cantidad < 1000000) is not true', '(x.no_esta or x.cantidad >= 0 and x.cantidad < 1000000) is false', 's09');
select pg_temp.mutar('M23 no mira el área de la tablet', '_inv_conteo_recibir', '(v_lugar.area = any (p_areas)) is not true', 'false', 's09');
select pg_temp.mutar('M24 no mira quién cuenta', '_inv_conteo_recibir', 'where z.id = v_emp) then', 'where true) then', 's09');
select pg_temp.mutar('M25 entra con la fecha cerrada', '_inv_conteo_recibir', 'if public._inv_hoy_cr() > v_fecha + 1 then', 'if false then', 's09');
select pg_temp.mutar('M26 el pedido de otro lugar vale', '_inv_conteo_recibir', 'q.pedido = v_pedido and q.lugar_id = v_lugar.id limit 1', 'q.pedido = v_pedido limit 1', 's09');
select pg_temp.mutar('M27 «Contarlo de nuevo» no queda anotado', '_inv_conteo_recibir', $$if v_propio and v_res->>'repetido' = 'false' then$$, 'if false then', 's10');
select pg_temp.mutar('M28 «Contarlo de nuevo» cumple lo de gerencia', '_inv_conteo_recibir', 'update public.inv_conteo_envios set reconteo_motivo = v_prev.reconteo_motivo, reconteo_por = v_prev.reconteo_por, reconteo_en = v_prev.reconteo_en where id = v_id;', '', 's10');
select pg_temp.mutar('M29 un número muy distinto entra sin marca', '_inv_reconteo_resolver', 'coalesce(b.minimo is not null and (r.cantidad < b.minimo or r.cantidad > b.maximo), false)', 'false', 's12');
select pg_temp.mutar('M30 la huella cambia', 'inv_aparato_cierre_ver', $$md5(v_res::text)$$, $$md5(public._inv_reconteo_tapar(v_res, v_fecha)::text)$$, 's12');
select pg_temp.mutar('M31 pedir reconteo no reabre el cierre', 'inv_conteo_pedir_reconteo', 'and c.reabierto_en is null;', 'and false;', 's13');
select pg_temp.mutar('M32 contarlo en la otra área lo cumple', '_inv_reconteo_abierto', 'r.lugar_id = p_lugar and', 'true and', 's14');
select pg_temp.mutar('M33 un completo pasa a medias', '_inv_reconteo_resolver', $$when v.tipo = 'completo' or not exists$$, $$when not exists$$, 's15');
select pg_temp.mutar('M34 siempre completo', '_inv_reconteo_resolver', $$then 'completo' else 'parcial' end into$$, $$then 'completo' else 'completo' end into$$, 's15');
select pg_temp.mutar('M35 pide cualquiera', 'inv_conteo_pedir_reconteo', 'if public._inv_conteo_gerencia(e.location_id) is not true then', 'if false then', 's16');
select pg_temp.mutar('M36 lo lee cualquiera', 'inv_conteo_reconteos', 'if public._inv_conteo_gerencia(p_local) is not true then', 'if false then', 's16');
select pg_temp.mutar('M37 el reconteo no dice quién contó', 'inv_conteo_reconteos', 'where x.id = r.empleado_id), ''conto_en''', 'where false), ''conto_en''', 's01');
select pg_temp.mutar('M38 «no está» pierde el número de antes', '_inv_reconteo_resolver', 'select l.cantidad from public.inv_conteo_lineas l where l.envio_id = v.id and l.producto_id = r.producto_id', 'select null::numeric', 's03');
select pg_temp.mutar('M39 vale el reloj de la tablet', '_inv_conteo_recibir', 'now() - greatest(v_reloj - v_enviado, interval ''0'') end;', 'now() end;', 's08');
insert into _r323 (caso, ok) select 'MUT ' || mut || ' → cae', cae from _m323;

-- ── vuelta atrás: con un pedido a medio contar ──
select pg_temp.base('u'); select pg_temp.pedir('OW', 'u', 'A', array['P', 'Q']); select pg_temp.env('u', 'r1', 'A', '{"P": 50}', null, pg_temp.ped('u', 'A'));
-- @@323R@@
select pg_temp.r('V01 las funciones vuelven a ser las de antes', not exists (
  (select f, h, acl, v from _antes323 where f !~ '_inv_conteo_fecha' except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text, p.provolatile from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text, p.provolatile from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> '_inv_conteo_fecha' except select f, h, acl, v from _antes323)));
select pg_temp.r('V02 lo hecho queda como rastro, sin acceso', (select count(*) > 0 from public.inv_conteo_reconteos) and not has_table_privilege('authenticated', 'public.inv_conteo_reconteos', 'select'));
select pg_temp.r('V03 el pedido abierto sigue pedido y se puede cumplir como antes', (pg_temp.vig('u', 'A')).reconteo_en is not null and pg_temp.err(pg_temp.env('u', 'v1', 'A', '{"P": 1, "Q": 2, "R": 3}', null, null, 'NO', 'completo')) = 'paso' and (pg_temp.vig('u', 'A')).reconteo_en is null);

do $fin$
declare v_mal text; v_n int; v_m int; v_c int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), sum(substring(caso from '^s\d\d (\d+) chequeos')::int), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_c, v_mal from _r323;
  if v_mal is null then raise exception '323-OK % casos con % chequeos (% mutaciones caen)', v_n, v_c, v_m;
  else raise exception E'323-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
