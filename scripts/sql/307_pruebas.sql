-- 307_pruebas · El jefe cierra el conteo. UNA transacción descartada, sobre una base con la 304: aplica la 307, corre los casos y
-- las mutaciones, aplica el rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/307_pruebas.py.
-- Resultado: «307-OK …» o «307-FALLAN …». Todo ficticio. `_inv_conteo_fecha` se reemplaza (solo acá) por «hoy menos N días».
-- Cada local ficticio (arma) tiene Cocina con dos lugares: A (a1 a2) y B (b1 b2 b3), un aparato y el jefe JE.
begin;
create temp table _antes307 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- @@307@@
create temp table _r307 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r307 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k307 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
grant select on _k307 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language plpgsql as $f$
declare v uuid; begin
  select id into v from _k307 where k = p_k;
  if v is null then insert into _k307 (k) values (p_k) returning id into v; end if; return v; end $f$;
create function pg_temp.atraso(p_dias int) returns void language plpgsql as $f$ begin
  execute format('create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable set search_path = public, pg_temp as $x$ select p_dia - %s $x$', p_dias); end $f$;
select pg_temp.atraso(0);

select pg_temp.k(x) from unnest(array['OW', 'CO', 'MA', 'MB', 'SA', 'IN', 'JP', 'JE', 'JB', 'NO']) x;
insert into public.locations (id, name) values ('p307z', 'Local Ficticio 307 Z');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 307 ' || k)::jsonb from _k307 where k not in ('JE', 'JB', 'NO');
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('SA', 'salonero', true),
               ('IN', 'owner', false), ('JP', 'cocina', true)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k307);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MB'), 'p307z', true);

create function pg_temp.arma(p text) returns void language plpgsql as $f$
declare l text; q text; begin
  insert into public.locations (id, name) values (p, 'Local Ficticio ' || p);
  insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), p, false), (pg_temp.k('SA'), p, false);
  insert into public.employees (id, full_name, role, is_active, location_id) values
    (pg_temp.k(p || 'JE'), 'Jefa Ficticia', 'cocina', true, p), (pg_temp.k(p || 'NO'), 'Nadie Ficticio', 'cocina', true, p), (pg_temp.k(p || 'JB'), 'Jefe Barra', 'barman', true, p);
  insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values
    (pg_temp.k(p || 'JE'), p, 'cocina', pg_temp.k('OW')), (pg_temp.k(p || 'JB'), p, 'barra', pg_temp.k('OW'));
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por, cierre_desde) values (p, 'cocina', date '2026-01-01', true, pg_temp.k('OW'), date '2026-01-01');
  insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por)
    values (pg_temp.k(p || 'D'), p, 'Tablet ficticia', array['cocina'], encode(sha256(convert_to(rpad('cred-' || p, 40, 'x'), 'UTF8')), 'hex'), pg_temp.k('OW'));
  foreach l in array array['A', 'B'] loop
    insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
      values (pg_temp.k(p || l), p, 'cocina', 'Lugar ' || l, ascii(l), pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06');
  end loop;
  foreach q in array array['a1', 'a2', 'b1', 'b2', 'b3'] loop
    insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
      values (pg_temp.k(p || q), p, 'Prod ' || q, 'botella', 'cocina', 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner');
    insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en)
      values (p, pg_temp.k(p || upper(left(q, 1))), pg_temp.k(p || q), right(q, 1)::int, true, pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06');
  end loop;
end $f$;
create function pg_temp.cred(p text) returns text language sql as $f$ select rpad('cred-' || p, 40, 'x') $f$;
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; v_det text; begin
  if p_uid is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  get stacked diagnostics v_det = pg_exception_detail;
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm, 'detalle', v_det);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;
-- un envío desde el aparato: lugar, {producto: cantidad}, «no está», ¿confirma los raros?
create function pg_temp.env(p text, p_id text, p_lugar text, p_tipo text, p_lin jsonb, p_no text[] default null, p_conf boolean default true) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.cred(p), jsonb_build_object('id', pg_temp.k(p || p_id), 'empleado_id', pg_temp.k(p || 'NO'),
    'lugar_id', pg_temp.k(p || p_lugar), 'tipo', p_tipo, 'enviado_en', now(), 'reloj_aparato', now(),
    'lineas', (select coalesce(jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(p || key), 'cantidad', value, 'fuera_confirmado', p_conf)), '[]') from jsonb_each(p_lin)),
    'no_esta', (select coalesce(jsonb_agg(pg_temp.k(p || x)), '[]') from unnest(p_no) x)))) $f$;
create function pg_temp.ver(p text) returns jsonb language sql as $f$ select pg_temp.como(null, format('public.inv_aparato_cierre_ver(%L, %L)', pg_temp.cred(p), 'cocina')) $f$;
create function pg_temp.cerrar(p text, p_id text, p_medias boolean default false, p_conf text[] default '{}', p_quien text default 'JE', p_huella text default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_cierre_cerrar(%L, %L, %L, %L, %L, %L, %L::jsonb)', pg_temp.cred(p), 'cocina', pg_temp.k(p || p_quien), pg_temp.k(p || p_id),
    coalesce(p_huella, pg_temp.ver(p)->>'huella'), p_medias,
    (select coalesce(jsonb_agg(jsonb_build_object('lugar_id', pg_temp.k(p || upper(left(x, 1))), 'producto_id', pg_temp.k(p || x))), '[]') from unnest(p_conf) x))) $f$;
create function pg_temp.reabrir(p_quien text, p_c uuid, p_motivo text) returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_cierre_reabrir(%L, %L)', p_c, p_motivo)) $f$;
create function pg_temp.reconteo(p_quien text, p_e uuid, p_motivo text) returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_pedir_reconteo(%L, %L)', p_e, p_motivo)) $f$;
create function pg_temp.vig(p text, p_l text) returns public.inv_conteo_envios language sql as $f$
  select e from public.inv_conteo_envios e where e.lugar_id = pg_temp.k(p || p_l) and e.estado = 'vigente' and e.tipo <> 'prueba' order by e.fecha_conteo desc limit 1 $f$;
create function pg_temp.lug(p jsonb, p_l text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'lugares') x where x->>'nombre' = 'Lugar ' || p_l $f$;
create function pg_temp.foto(p_c uuid) returns jsonb language sql as $f$ select resumen from public.inv_conteo_cierres where id = p_c $f$;
create function pg_temp.en_lugar(p text, p_q text) returns boolean language sql as $f$ select exists (select 1 from public.inv_producto_lugar where producto_id = pg_temp.k(p || p_q) and activo) $f$;
create function pg_temp.anclada(p text) returns boolean language sql as $f$ select exists (select 1 from public._inv_anclas(p, 'cocina', current_date + 1)) $f$;
create function pg_temp.ult(p text) returns public.inv_conteo_cierres language sql as $f$ select c from public.inv_conteo_cierres c where location_id = p order by n desc limit 1 $f$;

-- ── C · cerrar completo ──
select pg_temp.arma('c1');
select pg_temp.r('C01 sin nada contado no se cierra', pg_temp.err(pg_temp.cerrar('c1', 'x0', true)) = 'P0001');
select pg_temp.env('c1', 'e1', 'A', 'completo', '{"a1": 5, "a2": 0}'), pg_temp.env('c1', 'e2', 'B', 'completo', '{"b1": 1, "b2": 2, "b3": 3}');
select pg_temp.r('C02 ver: 5 de 5, 2 de 2 lugares, todo listo, y quién es el jefe', v->'resumen' @> '{"total": 5, "contados": 5, "lugares_total": 2, "lugares_contados": 2}'
  and pg_temp.lug(v->'resumen', 'A')->>'estado' = 'listo' and jsonb_array_length(v->'jefes') = 1 and v->'cierre' = 'null', v::text) from (select pg_temp.ver('c1') v) q;
select pg_temp.r('C03 no es jefe de esa área: 42501', pg_temp.err(pg_temp.cerrar('c1', 'x1', false, '{}', 'NO')) = '42501' and pg_temp.err(pg_temp.cerrar('c1', 'x1', false, '{}', 'JB')) = '42501');
select pg_temp.r('C04 lo que vio cambió: no se cierra a ciegas', v->>'detalle' = 'cambio' and (pg_temp.vig('c1', 'A')).aprobado_en is null, v::text) from (select pg_temp.cerrar('c1', 'x2', false, '{}', 'JE', 'otra') v) q;
create temp table _v on commit drop as select pg_temp.cerrar('c1', 'z1') v;
select pg_temp.r('C05 cierra completo y los dos lugares valen y anclan', v @> '{"repetido": false, "cierre": {"tipo": "completo", "n": 1, "tardio": false, "quien": "Jefa F.", "correo": {"estado": "pendiente"}}}'
  and (pg_temp.vig('c1', 'A')).aprobado_en is not null and (pg_temp.vig('c1', 'B')).cierre_id = pg_temp.k('c1z1') and pg_temp.anclada('c1')
  and pg_temp.foto(pg_temp.k('c1z1')) @> '{"area_anclada": true, "quien": "Jefa F."}', v::text) from _v;
select pg_temp.r('C06 mismo id: repetido, un solo cierre', pg_temp.cerrar('c1', 'z1') @> '{"repetido": true}' and (select count(*) = 1 from public.inv_conteo_cierres where location_id = 'c1'));
select pg_temp.r('C07 otro id con el área cerrada: devuelve el que está', v @> '{"repetido": true}' and v->'cierre'->>'id' = pg_temp.k('c1z1')::text and (select count(*) = 1 from public.inv_conteo_cierres where location_id = 'c1')) from (select pg_temp.cerrar('c1', 'z2') v) q;
select pg_temp.r('C08 stock y consumo real usan lo cerrado', (select (x->>'stock')::numeric from jsonb_array_elements(pg_temp.como(pg_temp.k('CO'), $$public.inv_stock('c1', 'cocina')$$)->'productos') x where x->>'nombre' = 'Prod b3') = 3
  and (select (x->>'quedo')::numeric from jsonb_array_elements(pg_temp.como(pg_temp.k('CO'), $$public.inv_consumo_real('c1', 'cocina')$$)->'productos') x where x->>'nombre' = 'Prod b3') = 3);

-- ── P · paridad: lo mismo aprobado lugar por lugar por el owner y cerrado por el jefe dejan la base igual ──
select pg_temp.arma('p1'), pg_temp.arma('p2');
select pg_temp.env(x, 'e1', 'A', 'completo', '{"a1": 5}', array['a2']), pg_temp.env(x, 'e2', 'B', 'parcial', '{"b1": 1, "b2": 4}') from unnest(array['p1', 'p2']) x;
select pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L, %L::uuid[])', pg_temp.k('p1e1'), array[pg_temp.k('p1a2')])), pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('p1e2')));
select pg_temp.cerrar('p2', 'z1', true);
create function pg_temp.huella(p text) returns jsonb language sql as $f$ select jsonb_build_object(
  'env', (select jsonb_agg(jsonb_build_array(lg.nombre, e.tipo, e.estado, e.aprobado_en is not null) order by lg.nombre) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id where e.location_id = p),
  'no', (select jsonb_agg(jsonb_build_array(q.nombre, x.estado) order by q.nombre) from public.inv_conteo_no_esta x join public.inv_productos q on q.id = x.producto_id where q.location_id = p),
  'pl', (select jsonb_agg(jsonb_build_array(q.nombre, pl.activo) order by q.nombre) from public.inv_producto_lugar pl join public.inv_productos q on q.id = pl.producto_id where pl.location_id = p),
  'consumo', (select jsonb_agg((x - 'producto_id') order by x->>'nombre') from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), format('public.inv_consumo_real(%L, %L)', p, 'cocina'))->'productos') x),
  'stock', (select jsonb_agg((x - 'producto_id') order by x->>'nombre') from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(%L, %L)', p, 'cocina'))->'productos') x)) $f$;
select pg_temp.r('P01 cerrar = aprobar lugar por lugar (envíos, «no está», lugares, consumo y stock)', pg_temp.huella('p1') = pg_temp.huella('p2') and pg_temp.huella('p1')->'env' <> 'null', pg_temp.huella('p1')::text || ' / ' || pg_temp.huella('p2')::text);

-- ── M · a medias ──
select pg_temp.arma('m1');
select pg_temp.env('m1', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'), pg_temp.env('m1', 'e2', 'B', 'parcial', '{"b1": 1}');
select pg_temp.r('M01 sin decir «a medias» no se cierra, y nada queda aprobado', v->>'detalle' = 'a_medias' and (pg_temp.vig('m1', 'A')).aprobado_en is null, v::text) from (select pg_temp.cerrar('m1', 'z0') v) q;
select pg_temp.r('M02 a medias: vale lo contado, no ancla', pg_temp.cerrar('m1', 'z1', true) @> '{"cierre": {"tipo": "a_medias"}}' and (pg_temp.vig('m1', 'B')).aprobado_en is not null and (pg_temp.vig('m1', 'B')).tipo = 'parcial' and not pg_temp.anclada('m1'));
select pg_temp.r('M03 el resumen guarda los nombres de lo que faltó', pg_temp.lug(pg_temp.foto(pg_temp.k('m1z1')), 'B')->'faltan' = '["Prod b2", "Prod b3"]' and pg_temp.foto(pg_temp.k('m1z1')) @> '{"total": 5, "contados": 3, "area_anclada": false}');
select pg_temp.arma('m2'); select pg_temp.env('m2', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'), pg_temp.cerrar('m2', 'z1', true);
select pg_temp.r('M04 un lugar que nadie contó queda anotado entero', pg_temp.lug(pg_temp.foto(pg_temp.k('m2z1')), 'B') @> '{"estado": "sin_contar", "total": 3, "contados": 0}' and jsonb_array_length(pg_temp.lug(pg_temp.foto(pg_temp.k('m2z1')), 'B')->'faltan') = 3);

-- ── N · «no está acá» ──
select pg_temp.arma('n1');
select pg_temp.env('n1', 'e1', 'A', 'completo', '{"a1": 5, "a2": 7}'), pg_temp.env('n1', 'e2', 'A', 'completo', '{}', array['a2']), pg_temp.env('n1', 'e3', 'B', 'completo', '{"b1": 1, "b2": 2}', array['b3']);
select pg_temp.r('N01 ver: b3 sale; a2 (le habían puesto 7) se queda y falta', pg_temp.lug(v, 'B') @> '{"salen": [{"nombre": "Prod b3"}], "estado": "listo", "total": 2}'
  and pg_temp.lug(v, 'A') @> '{"quedan": [{"nombre": "Prod a2", "antes": 7}], "faltan": ["Prod a2"], "estado": "a_medias"}', v::text) from (select pg_temp.ver('n1')->'resumen' v) q;
select pg_temp.cerrar('n1', 'z1', true);
select pg_temp.r('N02 al cerrar sale b3 y queda a2, con el lugar a medias', not pg_temp.en_lugar('n1', 'b3') and pg_temp.en_lugar('n1', 'a2') and (pg_temp.vig('n1', 'A')).tipo = 'parcial'
  and (select string_agg(estado, ',' order by estado) from public.inv_conteo_no_esta where envio_id in (pg_temp.k('n1e2'), pg_temp.k('n1e3'))) = 'sacado,se_queda');
select pg_temp.arma('n2'); select pg_temp.env('n2', 'e1', 'A', 'completo', '{}', array['a1', 'a2']), pg_temp.env('n2', 'e2', 'B', 'completo', '{"b1": 1, "b2": 2, "b3": 3}');
select pg_temp.r('N03 lugar donde todo «no está»: vale y queda vacío', pg_temp.cerrar('n2', 'z1') @> '{"cierre": {"tipo": "completo"}}' and not pg_temp.en_lugar('n2', 'a1') and (pg_temp.vig('n2', 'A')).aprobado_en is not null);
select pg_temp.arma('n3'); select pg_temp.env('n3', 'e1', 'A', 'completo', '{"a1": 2}', array['a2']), pg_temp.env('n3', 'e2', 'B', 'completo', '{"b1": 1, "b2": 2, "b3": 3}');
update public.inv_producto_lugar set activo = false, baja_en = now() + interval '1 minute', baja_por = pg_temp.k('OW') where producto_id = pg_temp.k('n3a2');
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) values ('n3', pg_temp.k('n3A'), pg_temp.k('n3a2'), 9, true, pg_temp.k('OW'), now() + interval '2 minutes');
create function pg_temp.vuelto() returns boolean language sql as $f$ select pg_temp.cerrar('n3', 'z1', true) ? 'cierre' and pg_temp.en_lugar('n3', 'a2') and (pg_temp.vig('n3', 'A')).tipo = 'parcial' $f$;

-- ── F · número muy distinto a la vez pasada ──
create function pg_temp.siembra_vez(p text) returns void language plpgsql as $f$ begin   -- hace 7 días, A completo y aprobado: a1 = 10
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en, aprobado_por, aprobado_en)
    values (pg_temp.k(p || 'v'), p, 'cocina', pg_temp.k(p || 'A'), public._inv_hoy_cr() - 7, pg_temp.k(p || 'NO'), pg_temp.k('OW'), 'completo', now() - interval '7 days', pg_temp.k('OW'), now() - interval '7 days');
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) values (pg_temp.k(p || 'v'), pg_temp.k(p || 'a1'), 10), (pg_temp.k(p || 'v'), pg_temp.k(p || 'a2'), 1); end $f$;
select pg_temp.arma(x), pg_temp.siembra_vez(x), pg_temp.env(x, 'e1', 'A', 'completo', '{"a1": 100, "a2": 1}', null, false), pg_temp.env(x, 'e2', 'B', 'completo', '{"b1": 1, "b2": 2, "b3": 3}') from unnest(array['f1', 'f2', 'f3']) x;
select pg_temp.r('F01 ver: a_confirmar, con la vez pasada', pg_temp.lug(v, 'A') @> '{"estado": "a_confirmar", "distintos": [{"nombre": "Prod a1", "cantidad": 100, "vez_pasada": 10, "confirmado": false}]}', v::text) from (select pg_temp.ver('f1')->'resumen' v) q;
select pg_temp.r('F02 sin confirmar: se cierra a medias y ESE lugar no vale', pg_temp.cerrar('f1', 'z1', true) @> '{"cierre": {"tipo": "a_medias"}}' and (pg_temp.vig('f1', 'A')).aprobado_en is null and (pg_temp.vig('f1', 'B')).aprobado_en is not null
  and pg_temp.lug(pg_temp.foto(pg_temp.k('f1z1')), 'A')->>'estado' = 'a_confirmar');
select pg_temp.cerrar('f2', 'z1', false, array['a1']);
select pg_temp.r('F03 el jefe lo confirma al cerrar: completo, con quién confirmó', (pg_temp.ult('f2')).tipo = 'completo' and (pg_temp.vig('f2', 'A')).aprobado_en is not null
  and (select fuera_confirmado_por = pg_temp.k('f2JE') from public.inv_conteo_lineas where envio_id = pg_temp.k('f2e1') and producto_id = pg_temp.k('f2a1'))
  and pg_temp.lug(pg_temp.foto(pg_temp.k('f2z1')), 'A') @> '{"distintos": [{"confirmado": true, "vez_pasada": 10}]}');
select pg_temp.r('F04 gerencia lo confirma y lo aprueba después, como hoy', pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_confirmar_fuera(%L, %L::uuid[])', pg_temp.k('f1e1'), array[pg_temp.k('f1a1')])) @> '{"confirmadas": 1}'
  and pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('f1e1'))) @> '{"aprobado": true, "area_anclada": true}');

-- ── R · reabrir y pedir reconteo ──
select pg_temp.r('R01 reabrir: salonero, manager de otro local, cuenta inactiva, sin sesión y jefe: no', (select bool_and(pg_temp.err(pg_temp.reabrir(x, pg_temp.k('m1z1'), 'falta B')) = '42501') from unnest(array['SA', 'MB', 'IN', 'JP']) x)
  and pg_temp.err(pg_temp.como(null, format('public.inv_conteo_cierre_reabrir(%L, %L)', pg_temp.k('m1z1'), 'falta B'))) = '42501');
select pg_temp.r('R02 sin motivo no', pg_temp.err(pg_temp.reabrir('CO', pg_temp.k('m1z1'), ' x ')) = '22023');
select pg_temp.r('R03 el contador reabre con motivo; lo contado sigue valiendo', pg_temp.reabrir('CO', pg_temp.k('m1z1'), 'Falta contar B') @> '{"repetido": false, "cierre": {"reabierto": {"motivo": "Falta contar B", "solo": false}}}' and (pg_temp.vig('m1', 'B')).aprobado_en is not null);
select pg_temp.r('R04 repetir: queda el primero', pg_temp.reabrir('OW', pg_temp.k('m1z1'), 'otro motivo') @> '{"repetido": true, "cierre": {"reabierto": {"motivo": "Falta contar B"}}}');
select pg_temp.r('R05 reabierto: se completa y se cierra de nuevo (n = 2, con el motivo)', pg_temp.env('m1', 'e3', 'B', 'completo', '{"b2": 2, "b3": 3}') @> '{"tipo": "completo"}' and pg_temp.cerrar('m1', 'z2') @> '{"repetido": false, "cierre": {"n": 2, "tipo": "completo"}}'
  and pg_temp.foto(pg_temp.k('m1z2')) @> '{"motivo_reabierto": "Falta contar B", "contados": 5}' and pg_temp.anclada('m1'));
select pg_temp.r('R06 reabrir un cierre reemplazado: no', pg_temp.err(pg_temp.reabrir('CO', pg_temp.k('m1z1'), 'otra vez')) = 'P0001');
select pg_temp.r('R07 reconteo: el contador puede; salonero, otro local e inactiva no', (select bool_and(pg_temp.err(pg_temp.reconteo(x, pg_temp.k('c1e1'), 'mirar a1')) = '42501') from unnest(array['SA', 'MB', 'IN', 'JP']) x)
  and pg_temp.reconteo('CO', pg_temp.k('c1e1'), 'mirar a1') @> '{"reconteo": true, "aprobado": true}');
select pg_temp.r('R08 pedir reconteo reabre el área; lo aprobado sigue valiendo', (pg_temp.ult('c1')).reabierto_motivo = 'mirar a1' and (pg_temp.ult('c1')).reabierto_por = pg_temp.k('CO') and pg_temp.anclada('c1'));
select pg_temp.r('R09 cerrar sin el reconteo: a medias y anotado', pg_temp.lug(pg_temp.ver('c1')->'resumen', 'A') @> '{"estado": "vale_reconteo", "reconteo_motivo": "mirar a1"}' and pg_temp.cerrar('c1', 'z3')->>'detalle' = 'a_medias');
select pg_temp.r('R10 llega el reconteo y se cierra completo', pg_temp.env('c1', 'e4', 'A', 'completo', '{"a1": 6, "a2": 0}') @> '{"tipo": "completo"}' and pg_temp.cerrar('c1', 'z4') @> '{"cierre": {"n": 2, "tipo": "completo"}}' and (pg_temp.vig('c1', 'A')).aprobado_en is not null);
select pg_temp.r('R11 el contador NO cuenta, NO confirma y NO aprueba', pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('m2e1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_confirmar_fuera(%L, %L::uuid[])', pg_temp.k('f3e1'), array[pg_temp.k('f3a1')]))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_enviar(%L, %L::jsonb)', 'm2', jsonb_build_object('id', gen_random_uuid(), 'lugar_id', pg_temp.k('m2B'))))) = '42501');
select pg_temp.arma('r2'); select pg_temp.env('r2', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'), pg_temp.env('r2', 'e2', 'B', 'completo', '{"b1": 1, "b2": 1, "b3": 1}'), pg_temp.reconteo('MA', pg_temp.k('r2e1'), 'contar de nuevo');
select pg_temp.r('R12 reconteo pedido sin aprobar: ese lugar no vale al cerrar', pg_temp.cerrar('r2', 'z1', true) @> '{"cierre": {"tipo": "a_medias"}}' and (pg_temp.vig('r2', 'A')).aprobado_en is null and (pg_temp.vig('r2', 'B')).aprobado_en is not null);

-- ── T · llega algo después del cierre (otra tablet sin señal, app vieja) ──
select pg_temp.r('T01 un envío tardío entra y reabre solo', pg_temp.env('m2', 'e2', 'B', 'parcial', '{"b1": 9}') @> '{"estado": "vigente"}' and (pg_temp.ult('m2')).reabierto_en is not null and (pg_temp.ult('m2')).reabierto_por is null);
select pg_temp.r('T02 el jefe lo ve y vuelve a cerrar', pg_temp.ver('m2')->'cierre' @> '{"reabierto": {"solo": true}}' and pg_temp.cerrar('m2', 'z2', true) @> '{"cierre": {"n": 2}}' and (pg_temp.vig('m2', 'B')).aprobado_en is not null);
select pg_temp.r('T03 el mismo envío repetido no reabre', pg_temp.env('m2', 'e2', 'B', 'parcial', '{"b1": 9}') @> '{"repetido": true}' and (pg_temp.ult('m2')).reabierto_en is null);
select pg_temp.r('T04 un envío de prueba no reabre', pg_temp.env('m2', 'e9', 'B', 'prueba', '{"b1": 9}') ? 'id' and (pg_temp.ult('m2')).reabierto_en is null);
-- día siguiente y después
select pg_temp.arma('t1'); select pg_temp.atraso(1);
select pg_temp.env('t1', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'), pg_temp.cerrar('t1', 'z1', true);
select pg_temp.r('T05 cerrado al día siguiente: tardío', (pg_temp.ult('t1')).tardio and (pg_temp.ult('t1')).fecha_conteo = public._inv_hoy_cr() - 1);
select pg_temp.arma('t2'); select pg_temp.env('t2', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'); select pg_temp.atraso(0);
update public.inv_conteo_envios set fecha_conteo = fecha_conteo - 1 where id = pg_temp.k('t2e1');
update public.inv_conteo_cierres set fecha_conteo = fecha_conteo - 1 where id = pg_temp.k('t1z1'); select pg_temp.atraso(2);
select pg_temp.r('T06 dos días después ya no se cuenta, pero lo contado se puede cerrar', pg_temp.ver('t2') @> '{"se_puede_contar": false}' and pg_temp.cerrar('t2', 'z1', true) @> '{"cierre": {"tardio": true}}');
select pg_temp.r('T07 y no se reabre (nadie podría contar)', pg_temp.err(pg_temp.reabrir('OW', pg_temp.k('t1z1'), 'falta B')) = 'P0001'); select pg_temp.atraso(0);

-- ── D · desde cuándo, y los conteos viejos ──
select pg_temp.arma('d1'); select pg_temp.env('d1', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'); update public.inv_conteo_areas set cierre_desde = public._inv_hoy_cr() + 1 where location_id = 'd1';
select pg_temp.r('D01 antes de cierre_desde no hay cierre', pg_temp.ver('d1') = '{"disponible": false}' and pg_temp.err(pg_temp.cerrar('d1', 'z1', true, '{}', 'JE', 'x')) = 'P0001');
select pg_temp.r('D02 por defecto arranca el 28-dic-2026', (select column_default like '%2026-12-28%' from information_schema.columns where table_name = 'inv_conteo_areas' and column_name = 'cierre_desde'));
select pg_temp.arma('d2'); select pg_temp.env('d2', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'), pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('d2e1')));
create temp table _d2 on commit drop as select e::text as f from public.inv_conteo_envios e where id = pg_temp.k('d2e1');
select pg_temp.r('D03 lo que ya aprobó gerencia no se toca al cerrar', pg_temp.cerrar('d2', 'z1', true) ? 'cierre' and (select f from _d2) = (select e::text from public.inv_conteo_envios e where id = pg_temp.k('d2e1')));

-- ── I · Inicio ──
create function pg_temp.pend(p_quien text, p text) returns jsonb language sql as $f$ select coalesce((select x from jsonb_array_elements(pg_temp.como(pg_temp.k(p_quien), 'public.inv_conteo_cierres_pendientes()')) x where x->>'local' = p), 'null') $f$;
select pg_temp.r('I01 la noche empieza a las 20:00 de CR', not public._inv_cierre_vencido('2026-12-28', '2026-12-29 01:59Z') and public._inv_cierre_vencido('2026-12-28', '2026-12-29 02:00Z'));
select pg_temp.arma('i1'); select pg_temp.atraso(1);
select pg_temp.r('I02 sin cerrar: lo ven owner, contador y manager del local; salonero, otro local e inactiva no', (select bool_and(pg_temp.pend(x, 'i1') @> '{"que": "sin_cerrar", "area": "cocina", "reabierto": false}') from unnest(array['OW', 'CO', 'MA']) x)
  and (select bool_and(pg_temp.pend(x, 'i1') = 'null') from unnest(array['SA', 'MB', 'IN']) x));
select pg_temp.env('i1', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'), pg_temp.cerrar('i1', 'z1', true);
select pg_temp.r('I03 cerrado a medias: deja de avisar', pg_temp.pend('OW', 'i1') = 'null');
update public.inv_conteo_cierres set cerrado_en = now() - interval '11 minutes' where id = pg_temp.k('i1z1');
select pg_temp.r('I04 el correo no salió: avisa eso', pg_temp.pend('OW', 'i1') @> '{"que": "correo"}');
select pg_temp.reabrir('OW', pg_temp.k('i1z1'), 'falta B'); select pg_temp.r('I05 reabierto y sin volver a cerrar: avisa', pg_temp.pend('OW', 'i1') @> '{"que": "sin_cerrar", "reabierto": true}'); select pg_temp.atraso(0);

-- ── E · correo ──
select pg_temp.r('E01 permiso: el aparato del local, y la gerencia; nadie más', pg_temp.como(null, format('public.inv_cierre_correo_permiso(%L, %L)', pg_temp.k('m1z2'), pg_temp.cred('m1'))) = 'true'
  and pg_temp.como(null, format('public.inv_cierre_correo_permiso(%L, %L)', pg_temp.k('m1z2'), pg_temp.cred('m2'))) = 'false' and pg_temp.como(null, format('public.inv_cierre_correo_permiso(%L)', pg_temp.k('m1z2'))) = 'false'
  and pg_temp.err(pg_temp.como(null, format('public.inv_cierre_correo_permiso(%L, %L)', pg_temp.k('m1z2'), repeat('z', 40)))) = '42501'
  and (select bool_and(pg_temp.como(pg_temp.k(x), format('public.inv_cierre_correo_permiso(%L)', pg_temp.k('m1z2'))) = 'true') from unnest(array['OW', 'CO', 'MA']) x)
  and (select bool_and(pg_temp.como(pg_temp.k(x), format('public.inv_cierre_correo_permiso(%L)', pg_temp.k('m1z2'))) = 'false') from unnest(array['SA', 'MB', 'IN']) x));
select pg_temp.r('E02 tomar: uno solo', public.inv_cierre_correo_tomar(pg_temp.k('m1z2')) @> '{"tomar": true, "intento": 1, "cierre": {"n": 2, "area": "cocina"}}' and public.inv_cierre_correo_tomar(pg_temp.k('m1z2')) @> '{"tomar": false, "motivo": "en_curso"}');
select public.inv_cierre_correo_resultado(pg_temp.k('m1z2'), 1, false, 'resend_500');
select pg_temp.r('E03 falla: se ve, el cierre sigue y se puede reenviar', pg_temp.ver('m1')->'cierre' @> '{"reabierto": null, "correo": {"estado": "fallo", "error": "resend_500"}}' and public.inv_cierre_correo_tomar(pg_temp.k('m1z2')) @> '{"tomar": true, "intento": 2}');
select public.inv_cierre_correo_resultado(pg_temp.k('m1z2'), 1, false, 'viejo');
select pg_temp.r('E04 el resultado de un intento viejo no pisa', (pg_temp.ult('m1')).correo_estado = 'enviando');
select public.inv_cierre_correo_resultado(pg_temp.k('m1z2'), 2, true, null, true);
select pg_temp.r('E05 enviado: no sale otro', public.inv_cierre_correo_tomar(pg_temp.k('m1z2')) @> '{"tomar": false, "motivo": "enviado", "contador": true}' and (pg_temp.ult('m1')).correo_en is not null);
select pg_temp.r('E06 el correo de un cierre reemplazado no sale', public.inv_cierre_correo_tomar(pg_temp.k('m1z1')) @> '{"tomar": false, "motivo": "reemplazado"}');
update public.inv_conteo_cierres set correo_estado = 'enviando', correo_tomado_en = now() - interval '3 minutes', correo_intentos = 1 where id = pg_temp.k('m2z2');
select pg_temp.r('E07 un intento colgado se ve como «no salió» y se retoma', pg_temp.ver('m2')->'cierre' @> '{"correo": {"estado": "fallo"}}' and public.inv_cierre_correo_tomar(pg_temp.k('m2z2')) @> '{"tomar": true, "intento": 2}');

-- ── A · permisos y alcance ──
select pg_temp.r('A01 estado: gerencia del local sí; el resto 42501', (select bool_and(pg_temp.como(pg_temp.k(x), $$public.inv_conteo_cierre_estado('m1', 'cocina', (select max(fecha_conteo) from public.inv_conteo_envios))$$) ? 'cierres') from unnest(array['OW', 'CO', 'MA']) x)
  and (select bool_and(pg_temp.err(pg_temp.como(pg_temp.k(x), $$public.inv_conteo_cierre_estado('m1', 'cocina', current_date)$$)) = '42501') from unnest(array['SA', 'MB', 'IN']) x));
select pg_temp.r('C09 estado: historial (nuevo primero) y quién hizo valer cada lugar', jsonb_array_length(v->'cierres') = 2 and v->'cierres'->0->>'n' = '2' and v->'envios'->>(pg_temp.vig('m1', 'A')).id::text = 'Jefa F.' and v->'aplica' = 'true', v::text)
  from (select pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_cierre_estado(%L, %L, %L)', 'm1', 'cocina', public._inv_hoy_cr())) v) q;
select pg_temp.r('A02 la tabla no se lee ni se escribe directo', (select bool_and(not has_table_privilege(r, 'public.inv_conteo_cierres', p)) from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p)
  and (select relrowsecurity from pg_class where oid = 'public.inv_conteo_cierres'::regclass));
select pg_temp.r('A03 quién ejecuta qué (anon: solo lo del aparato y el permiso del correo)', (select string_agg(p.proname || ':' || concat(case when has_function_privilege('anon', p.oid, 'execute') then 'a' end, case when has_function_privilege('authenticated', p.oid, 'execute') then 'u' end,
     case when has_function_privilege('service_role', p.oid, 'execute') then 's' end), ' ' order by p.proname collate "C") from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ 'cierre' and p.proname ~ '^_?inv_')
  = '_inv_cierre_aparato: _inv_cierre_envio_nuevo: _inv_cierre_fecha: _inv_cierre_jefes: _inv_cierre_json: _inv_cierre_resumen: _inv_cierre_ultimo: _inv_cierre_vencido: inv_aparato_cierre_cerrar:au inv_aparato_cierre_ver:au inv_cierre_correo_permiso:au inv_cierre_correo_resultado:s inv_cierre_correo_tomar:s inv_conteo_cierre_estado:u inv_conteo_cierre_reabrir:u inv_conteo_cierres_pendientes:u');
select pg_temp.r('A04 security definer con search_path, todas', (select bool_and(p.proconfig::text like '%search_path=public, pg_temp%' and (p.prosecdef or p.proname = '_inv_cierre_vencido')) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ 'cierre' and p.proname ~ '^_?inv_'));
select pg_temp.r('A05 aparato revocado o de otra área: 42501', pg_temp.err(pg_temp.como(null, format('public.inv_aparato_cierre_ver(%L, %L)', repeat('q', 40), 'cocina'))) = '42501' and pg_temp.err(pg_temp.como(null, format('public.inv_aparato_cierre_ver(%L, %L)', pg_temp.cred('m1'), 'barra'))) = '42501');
select pg_temp.r('A06 el resumen no trae costo, proveedor ni stock', pg_temp.ver('m1')::text !~* 'costo|proveedor|stock');
update public.inv_jefes_area set vigente = false, baja_por = pg_temp.k('OW'), baja_en = now() where employee_id = pg_temp.k('f3JE');
select pg_temp.r('A07 un jefe dado de baja no cierra', pg_temp.err(pg_temp.cerrar('f3', 'z1', true)) = '42501');
update public.inv_jefes_area set vigente = true, baja_por = null, baja_en = null where employee_id = pg_temp.k('f3JE');

-- ── Mutaciones: cada chequeo se cumple con la 307 y deja de cumplirse sin esa línea ──
create temp table _m307 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_antes boolean; v_ok boolean; v_e text; begin
  begin execute 'select (' || p_chequeo || ')' into v_antes; raise exception 'X'; exception when others then if sqlerrm <> 'X' then v_antes := null; end if; end;
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then v_e := sqlerrm; end;
  insert into _m307 values (p_nombre || case when v_antes is not true then ' (el chequeo no se cumple sin mutar)' when v_e like 'MUT:%' then '' else ' (' || left(v_e, 90) || ')' end, coalesce(v_antes and v_e = 'MUT:cae', false));
end $f$;
select pg_temp.arma('x1'); select pg_temp.env('x1', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'), pg_temp.env('x1', 'e2', 'B', 'parcial', '{"b1": 1}');
select pg_temp.arma('x2'); select pg_temp.env('x2', 'e1', 'A', 'completo', '{"a1": 5, "a2": 1}'), pg_temp.env('x2', 'e2', 'A', 'completo', '{}', array['a2']), pg_temp.env('x2', 'e3', 'B', 'completo', '{"b1": 1, "b2": 1}', array['b3']);
create function pg_temp.fc() returns text language sql as $f$ select 'public.inv_aparato_cierre_cerrar(text,text,uuid,uuid,text,boolean,jsonb)' $f$;
select pg_temp.mutar('X01 cierra cualquiera, no solo el jefe', '_inv_cierre_jefes(text,text)', 'where exists', 'where true or exists', $$pg_temp.err(pg_temp.cerrar('x1', 'q', true, '{}', 'NO')) = '42501'$$);
select pg_temp.mutar('X02 no mira si cambió lo que vio', pg_temp.fc(), 'is distinct from p_huella', 'is null', $$pg_temp.cerrar('x1', 'q', true, '{}', 'JE', 'otra')->>'detalle' = 'cambio'$$);
select pg_temp.mutar('X03 a medias sin decirlo', pg_temp.fc(), 'if not v_completo and p_a_medias is not true', 'if false', $$pg_temp.cerrar('x1', 'q')->>'detalle' = 'a_medias'$$);
select pg_temp.mutar('X04 dice completo faltando productos', pg_temp.fc(), 'select bool_and(x->>''estado''', 'select true or bool_and(x->>''estado''', $$pg_temp.cerrar('x1', 'q', true) @> '{"cierre": {"tipo": "a_medias"}}'$$);
select pg_temp.mutar('X05 un número raro sin confirmar vale', '_inv_cierre_resumen(text,text,date)', 'when sin_confirmar > 0 then', 'when false then', $$pg_temp.cerrar('f3', 'q', true) ? 'cierre' and (pg_temp.vig('f3', 'A')).aprobado_en is null$$);
select pg_temp.mutar('X06 un conteo con reconteo pedido vale', '_inv_cierre_resumen(text,text,date)', 'when reconteo then ''reconteo''', 'when false then ''reconteo''', $$pg_temp.reconteo('OW', pg_temp.k('x1e1'), 'de nuevo') ? 'id' and pg_temp.cerrar('x1', 'q', true) ? 'cierre' and (pg_temp.vig('x1', 'A')).aprobado_en is null$$);
select pg_temp.mutar('X07 saca un producto que otro contó', '_inv_cierre_resumen(text,text,date)', 'coalesce(ne.antes, 0) <= 0', 'true', $$pg_temp.cerrar('x2', 'q', true) ? 'cierre' and pg_temp.en_lugar('x2', 'a2')$$);
select pg_temp.mutar('X08 el que se queda deja el lugar «completo»', pg_temp.fc(), $$then 'parcial' else tipo end$$, $$then tipo else tipo end$$, $$pg_temp.cerrar('x2', 'q', true) ? 'cierre' and (pg_temp.vig('x2', 'A')).tipo = 'parcial'$$);
select pg_temp.mutar('X09 «no está» no sale del lugar', pg_temp.fc(), 'set activo = false', 'set activo = true', $$pg_temp.cerrar('x2', 'q', true) ? 'cierre' and not pg_temp.en_lugar('x2', 'b3')$$);
select pg_temp.mutar('X10 saca lo que volvieron a poner', '_inv_cierre_resumen(text,text,date)', 'r.baja_en > ne.contado_en', 'false', $$pg_temp.vuelto()$$);
select pg_temp.mutar('X11 el envío tardío no reabre', '_inv_cierre_envio_nuevo()', 'and c.reabierto_en is null', 'and false', $$pg_temp.cerrar('x1', 'q', true) ? 'cierre' and pg_temp.env('x1', 'q2', 'B', 'parcial', '{"b2": 3}') ? 'id' and (pg_temp.ult('x1')).reabierto_en is not null$$);
select pg_temp.mutar('X12 reabre cualquiera', 'public.inv_conteo_cierre_reabrir(uuid,text)', 'is not true then', 'is null then', $$pg_temp.err(pg_temp.reabrir('SA', pg_temp.k('m1z2'), 'motivo')) = '42501'$$);
select pg_temp.mutar('X13 pide reconteo cualquiera', 'public.inv_conteo_pedir_reconteo(uuid,text)', '_inv_conteo_gerencia(e.location_id) is not true', '_inv_conteo_gerencia(e.location_id) is null', $$pg_temp.err(pg_temp.reconteo('MB', pg_temp.k('x1e1'), 'motivo')) = '42501'$$);
select pg_temp.mutar('X14 el reconteo no reabre el área', 'public.inv_conteo_pedir_reconteo(uuid,text)', 'and c.reabierto_en is null', 'and false', $$pg_temp.reconteo('CO', pg_temp.k('m1e3'), 'motivo') ? 'id' and (pg_temp.ult('m1')).reabierto_en is not null$$);
select pg_temp.mutar('X15 dos correos a la vez', 'public.inv_cierre_correo_tomar(uuid)', 'c.correo_estado = ''enviando'' and', 'false and', $$public.inv_cierre_correo_tomar(pg_temp.k('d2z1')) @> '{"tomar": true}' and public.inv_cierre_correo_tomar(pg_temp.k('d2z1')) @> '{"tomar": false}'$$);
select pg_temp.mutar('X16 reenvía lo ya enviado', 'public.inv_cierre_correo_tomar(uuid)', 'if c.correo_estado = ''enviado''', 'if false', $$public.inv_cierre_correo_tomar(pg_temp.k('m1z2')) @> '{"motivo": "enviado"}'$$);
select pg_temp.mutar('X17 cierra antes de cierre_desde', '_inv_cierre_fecha(text,text)', 'and f.fecha >= a.cierre_desde', '', $$pg_temp.ver('d1') = '{"disponible": false}'$$);
select pg_temp.mutar('X18 un aparato manda el correo de otro local', 'public.inv_cierre_correo_permiso(uuid,text)', 'd.location_id = c.location_id and', '', $$pg_temp.como(null, format('public.inv_cierre_correo_permiso(%L, %L)', pg_temp.k('m1z2'), pg_temp.cred('m2'))) = 'false'$$);
update public.inv_conteo_cierres set correo_estado = 'fallo' where id = pg_temp.k('d2z1');
select pg_temp.mutar('X19 el Inicio avisa a quien no es gerencia', 'public.inv_conteo_cierres_pendientes()', 'public._inv_conteo_gerencia(a.location_id) and', '', $$pg_temp.pend('OW', 'd2') @> '{"que": "correo"}' and pg_temp.pend('SA', 'd2') = 'null'$$);
select pg_temp.mutar('X20 otro toque hace otro cierre', pg_temp.fc(), 'if v_prev.id is not null and v_prev.reabierto_en is null', 'if false', $$pg_temp.cerrar('m1', 'q', true)->'cierre'->>'id' = pg_temp.k('m1z2')::text$$);
select pg_temp.mutar('X21 la vez pasada es la de hoy al volver a cerrar', '_inv_cierre_resumen(text,text,date)', 'pe.fecha_conteo < p_fecha', 'true', $$pg_temp.lug(pg_temp.ver('f2')->'resumen', 'A') @> '{"distintos": [{"vez_pasada": 10}]}'$$);
insert into _r307 (caso, ok) select 'MUT ' || mut || ' → cae', cae from _m307;

-- ── vuelta atrás ──
create temp table _val307 on commit drop as select count(*) as n from public.inv_conteo_envios where aprobado_en is not null;
-- @@307R@@
select pg_temp.r('V01 no queda ninguna función de más ni distinta (cuerpo y permisos)', not exists (
  (select f, h, acl from _antes307 where f !~ '_inv_conteo_fecha' except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> '_inv_conteo_fecha' except select f, h, acl from _antes307)));
select pg_temp.r('V02 lo que hizo valer un cierre sigue valiendo, y el rastro queda sin acceso', (select n from _val307) = (select count(*) from public.inv_conteo_envios where aprobado_en is not null)
  and exists (select 1 from public.inv_conteo_cierres) and not has_table_privilege('authenticated', 'public.inv_conteo_cierres', 'select'));
select pg_temp.r('V03 después de la vuelta atrás se sigue contando y aprobando', pg_temp.env('x1', 'y1', 'B', 'completo', '{"b1": 1, "b2": 1, "b3": 1}') @> '{"tipo": "completo"}'
  and pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('x1y1'))) @> '{"aprobado": true}' and pg_temp.err(pg_temp.reconteo('CO', pg_temp.k('x1y1'), 'motivo')) = '42501');

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r307;
  if v_mal is null then raise exception '307-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'307-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
