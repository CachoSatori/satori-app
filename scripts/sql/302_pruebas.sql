-- 302_pruebas · «No está en este lugar». UNA transacción descartada, sobre una base con la 301: aplica la 302, corre los casos y
-- las mutaciones, aplica el rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/302_pruebas.py.
-- Resultado: «302-OK …» o «302-FALLAN …». Todo ficticio. `_inv_conteo_fecha` se reemplaza (solo acá) por «el mismo día».
-- p302t, Cocina, hoy: T1 (W1 W2 W3) · T2 (W3 W4) · T3 (W5 W6). MA cuenta con sesión (E2); OT es otra persona (E3).
-- Hace 7 días: T1 y T2 completos y aprobados.
begin;
-- @@302@@
create temp table _r302 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r302 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k302 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
grant select on _k302 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k302 where k = p_k $f$;
insert into _k302 (k) values ('OW'), ('CO'), ('MA'), ('MB'), ('SA'), ('IN'), ('E1'), ('E2');
create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable set search_path = public, pg_temp as $$ select p_dia $$;

insert into public.locations (id, name) values ('p302a', 'Local Ficticio 302 A'), ('p302c', 'Local Ficticio 302 C'),
  ('p302t', 'Local Ficticio 302 T'), ('p302d', 'Local Ficticio 302 D');
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio 302 ' || k)::jsonb from _k302 where k not in ('E1', 'E2');
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true),
               ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k302);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p302a', true), (pg_temp.k('MA'), 'p302t', false), (pg_temp.k('MB'), 'p302c', true);
insert into public.employees (id, full_name, role, is_active, location_id) values
  (pg_temp.k('E1'), 'Ficticio 302 cuenta', 'barman', true, 'p302a'), (pg_temp.k('E2'), 'Ficticio 302 cuenta hoy', 'barman', true, 'p302t');

-- ayudantes de siembra
create function pg_temp.lugar(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k302 (k) values (p_k) on conflict do nothing;
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
  values (pg_temp.k(p_k), p_local, p_area, 'Lugar ficticio ' || p_k, 0, pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06') $f$;
create function pg_temp.prod(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k302 (k) values (p_k) on conflict do nothing;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
  values (pg_temp.k(p_k), p_local, 'Producto ficticio ' || p_k, 'botella', p_area,
          case p_area when 'barra' then 'licores' else 'alimentos' end, case p_area when 'barra' then 'licores' else 'alimentos' end,
          true, pg_temp.k('OW'), 'owner') $f$;
create function pg_temp.asig(p_prod text, p_lugar text) returns void language sql as $f$
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en)
  select lg.location_id, lg.id, pg_temp.k(p_prod), 0, true, pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06'
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar) $f$;
create function pg_temp.envio(p_lugar text, p_fecha date, p_tipo text, p_aprob boolean) returns void language sql as $f$
  insert into _k302 (k) values (p_lugar || '@' || p_fecha) on conflict do nothing;
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado,
                                        enviado_en, recibido_en, aprobado_por, aprobado_en)
  select pg_temp.k(p_lugar || '@' || p_fecha), lg.location_id, lg.area, lg.id, p_fecha, pg_temp.k('E1'), pg_temp.k('OW'), p_tipo,
         'vigente', p_fecha + time '08:00', p_fecha + time '08:00',
         case when p_aprob then pg_temp.k('MA') end, case when p_aprob then p_fecha + time '09:00' end
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar) $f$;
create function pg_temp.lin(p_lugar text, p_fecha date, p_prod text, p_cant numeric) returns void language sql as $f$
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) values (pg_temp.k(p_lugar || '@' || p_fecha), pg_temp.k(p_prod), p_cant) $f$;
create function pg_temp.mov(p_prod text, p_tipo text, p_cant numeric, p_costo numeric, p_fecha date, p_recibido timestamptz,
                            p_estado text) returns void language sql as $f$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en,
                                      proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  select p.location_id, p_tipo, p.id, p_cant, p_costo, 'CRC', 1, p_fecha, p_recibido, 'prov-302', 'foto', 'p302-' || gen_random_uuid(),
         'p302-' || gen_random_uuid(), 1, p_cant, p_estado
    from public.inv_productos p where p.id = pg_temp.k(p_prod) $f$;

-- ── ayudantes de lectura ────────────────────────────────────────────────────────────────────────────────────────────
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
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
create function pg_temp.cr(p_quien text, p_local text, p_area text, p_desde date default null, p_hasta date default null)
returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_consumo_real(%L, %L, %L::date, %L::date)', p_local, p_area, p_desde, p_hasta)) $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.fila(p jsonb, p_prod text) returns jsonb language sql as $f$
  select e from jsonb_array_elements(p->'productos') e where e->>'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.n(p jsonb, p_prod text, p_campo text) returns numeric language sql as $f$
  select (pg_temp.fila(p, p_prod)->>p_campo)::numeric $f$;

create function pg_temp.aprobar(p_quien text, p_envio uuid) returns jsonb language sql as $f$   -- app vieja: sin p_sacar
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_aprobar(%L)', p_envio)) $f$;
create function pg_temp.ids(p_ks text[]) returns uuid[] language sql as $f$ select coalesce(array_agg(pg_temp.k(x)), '{}') from unnest(p_ks) x $f$;
create function pg_temp.aprobar(p_quien text, p_envio uuid, p_sacar text[]) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_aprobar(%L, %L::uuid[])', p_envio, pg_temp.ids(p_sacar))) $f$;
create function pg_temp.vig(p_lugar text) returns public.inv_conteo_envios language sql as $f$
  select e from public.inv_conteo_envios e where e.lugar_id = pg_temp.k(p_lugar) and e.estado = 'vigente' and e.tipo <> 'prueba'
   order by e.fecha_conteo desc limit 1 $f$;
create function pg_temp.falta(p jsonb, p_prod text) returns jsonb language sql as $f$ select pg_temp.fila(p, p_prod)->'faltan_hasta' $f$;

create function pg_temp.guardar(p_id text, p_lugar text, p_tipo text, p_lineas jsonb, p_no text[] default null, p_otro boolean default false, p_hace interval default '0') returns jsonb language plpgsql as $f$
begin
  insert into _k302 (k) values (p_id) on conflict do nothing;
  return public._inv_conteo_guardar('p302t', array['cocina'], null, pg_temp.k(case when p_otro then 'OW' else 'MA' end), jsonb_build_object('id', pg_temp.k(p_id),
    'empleado_id', pg_temp.k(case when p_otro then 'E3' else 'E2' end), 'lugar_id', pg_temp.k(p_lugar), 'tipo', p_tipo,
    'enviado_en', now() - p_hace, 'reloj_aparato', now(),
    'lineas', (select coalesce(jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(x.key), 'cantidad', x.value, 'fuera_confirmado', true)), '[]') from jsonb_each(p_lineas) x))
    || case when p_no is null then '{}'::jsonb else jsonb_build_object('no_esta', to_jsonb(pg_temp.ids(p_no))) end);
exception when others then return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.cat(p_lugar text) returns jsonb language sql as $f$
  select l->'envio' from jsonb_array_elements(public._inv_conteo_catalogo('p302t', 'cocina')->'lugares') l where l->>'id' = pg_temp.k(p_lugar)::text $f$;

create function pg_temp.crudo(p_no text) returns text language plpgsql as $f$
begin
  perform public._inv_conteo_guardar('p302t', array['cocina'], null, pg_temp.k('MA'), jsonb_build_object('id', gen_random_uuid(), 'empleado_id', pg_temp.k('E2'),
    'lugar_id', pg_temp.k('T1'), 'tipo', 'parcial', 'lineas', '[]'::jsonb, 'no_esta', p_no::jsonb));
  return 'entró';
exception when others then return sqlstate || ':' || sqlerrm;
end $f$;
create function pg_temp.tarde() returns boolean language plpgsql as $f$   -- D09 de nuevo: el envío viejo vuelve a «sin aprobar»
declare v uuid := pg_temp.k('T5@' || (public._inv_hoy_cr() - 7));
begin
  update public.inv_conteo_envios set aprobado_por = null, aprobado_en = null where id = v;
  update public.inv_conteo_no_esta set estado = 'propuesto', resuelto_por = null, resuelto_en = null where envio_id = v;
  perform pg_temp.aprobar('OW', v, array['W9']);
  return pg_temp.en_lugar('W9', 'T5');
end $f$;
create function pg_temp.medio() returns boolean language plpgsql as $f$   -- E01 en un lugar nuevo
begin
  perform pg_temp.lugar('TM', 'p302t', 'cocina'), pg_temp.prod('XM', 'p302t', 'cocina'), pg_temp.prod('XN', 'p302t', 'cocina');
  perform pg_temp.asig('XM', 'TM'), pg_temp.asig('XN', 'TM');
  perform pg_temp.guardar('w1', 'TM', 'parcial', '{"XM": 5}', null, true, interval '3 hours');
  perform pg_temp.guardar('w2', 'TM', 'parcial', '{"XN": 5}', null, false, interval '2 hours');
  return pg_temp.guardar('w3', 'TM', 'parcial', '{}', array['XM'])->'cambiadas' <> '[]';
end $f$;
create function pg_temp.vuelto() returns boolean language plpgsql as $f$   -- E06 de nuevo
declare v uuid := pg_temp.k('o1');
begin
  update public.inv_conteo_envios set aprobado_por = null, aprobado_en = null where id = v;
  update public.inv_conteo_no_esta set estado = 'propuesto', resuelto_por = null, resuelto_en = null where envio_id = v;
  perform pg_temp.aprobar('OW', v, array['Y2']);
  return pg_temp.en_lugar('Y2', 'T8');
end $f$;
create function pg_temp.jefe() returns boolean language plpgsql as $f$   -- E04 en un lugar nuevo
begin
  perform pg_temp.lugar('TJ', 'p302t', 'cocina'), pg_temp.prod('XJ', 'p302t', 'cocina'), pg_temp.prod('XK', 'p302t', 'cocina');
  perform pg_temp.asig('XJ', 'TJ'), pg_temp.asig('XK', 'TJ');
  perform pg_temp.guardar('w1', 'TJ', 'parcial', '{}', array['XJ']);
  update public.inv_producto_lugar set activo = false, baja_en = now(), baja_por = pg_temp.k('MA') where producto_id = pg_temp.k('XJ');
  perform pg_temp.guardar('w2', 'TJ', 'parcial', '{"XK": 2}');
  return (pg_temp.no('w2', 'XJ')).estado is not null;
end $f$;
create function pg_temp.no(p_envio text, p_prod text) returns public.inv_conteo_no_esta language sql as $f$
  select x from public.inv_conteo_no_esta x where x.envio_id = pg_temp.k(p_envio) and x.producto_id = pg_temp.k(p_prod) $f$;
create function pg_temp.nl(p_envio text) returns int language sql as $f$ select count(*)::int from public.inv_conteo_lineas where envio_id = pg_temp.k(p_envio) $f$;
create function pg_temp.en_lugar(p_prod text, p_lugar text) returns boolean language sql as $f$
  select exists (select 1 from public.inv_producto_lugar where producto_id = pg_temp.k(p_prod) and lugar_id = pg_temp.k(p_lugar) and activo) $f$;
create function pg_temp.con() returns jsonb language sql as $f$ select pg_temp.cr('OW', 'p302t', 'cocina', public._inv_hoy_cr() - 7, public._inv_hoy_cr()) $f$;
create temp table _j302 (k text primary key, j jsonb) on commit drop;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select j from _j302 where k = p_k $f$;

insert into _k302 (k) values ('E3');
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('E3'), 'Ficticio 302 otra persona', 'barman', true, 'p302t');
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por) values ('p302t', 'cocina', date '2026-01-01', true, pg_temp.k('OW'));
select pg_temp.lugar('T1', 'p302t', 'cocina'), pg_temp.lugar('T2', 'p302t', 'cocina');
select pg_temp.prod('W' || i, 'p302t', 'cocina') from generate_series(1, 8) i;
select pg_temp.asig(p, l) from (values ('W1', 'T1'), ('W2', 'T1'), ('W3', 'T1'), ('W3', 'T2'), ('W4', 'T2')) v(p, l);
select pg_temp.envio(l, public._inv_hoy_cr() - 7, 'completo', true) from unnest(array['T1', 'T2']) l;
select pg_temp.lin(l, public._inv_hoy_cr() - 7, p, c) from (values ('T1', 'W1', 10), ('T1', 'W2', 10), ('T1', 'W3', 4), ('T2', 'W3', 6), ('T2', 'W4', 9)) v(l, p, c);

-- ── guardar ──
select pg_temp.r('G01 el catálogo avisa que esta base acepta «no está»', public._inv_conteo_catalogo('p302t', 'cocina')->'acepta_no_esta' = 'true');
insert into _j302 values ('g1', pg_temp.guardar('g1', 'T1', 'completo', '{"W1": 3}', array['W2']));
select pg_temp.r('G02 falta W3: queda a medias aunque pida completo; «no está» NO es una línea ni un 0 y guarda quién y cuándo',
  pg_temp.j('g1') @> '{"tipo": "parcial", "faltan": 1}' and pg_temp.nl('g1') = 1 and (pg_temp.no('g1', 'W2')).estado = 'propuesto'
  and (pg_temp.no('g1', 'W2')).empleado_id = pg_temp.k('E2') and (pg_temp.no('g1', 'W2')).contado_en is not null, pg_temp.j('g1')::text);
select pg_temp.r('G03 al reabrir, el catálogo trae la respuesta', pg_temp.cat('T1')->'no_esta' = to_jsonb(pg_temp.ids(array['W2'])), pg_temp.cat('T1')::text);
insert into _j302 values ('g2', pg_temp.guardar('g2', 'T1', 'completo', '{"W3": 0}'));
select pg_temp.r('G04 fusión: con W3 en 0, todo resuelto (número, 0 y «no está») → COMPLETO; el autor de «no está» se conserva',
  pg_temp.j('g2') @> '{"tipo": "completo", "faltan": 0}' and pg_temp.nl('g2') = 2 and (pg_temp.no('g2', 'W2')).empleado_id = pg_temp.k('E2')
  and (pg_temp.no('g2', 'W2')).contado_en = (pg_temp.no('g1', 'W2')).contado_en, pg_temp.j('g2')::text);
select pg_temp.r('G05 el mismo producto con número y como «no está» → 22023; ids ilegibles → 22023; no_esta que no es lista → 22023',
  pg_temp.guardar('gx', 'T1', 'parcial', '{"W1": 3}', array['W1'])->>'error' like '22023:%una sola%'
  and (select bool_and(e like '22023:%') from (select pg_temp.crudo(x) as e from unnest(array['["no-es-uuid"]', '{"a": 1}', '"x"']) x) z));
select pg_temp.r('G06 un «no está» de un producto que no es del lugar se ignora (no frena el envío)',
  pg_temp.guardar('g3', 'T1', 'parcial', '{"W1": 3}', array['W7']) @> '{"tipo": "completo"}' and pg_temp.no('g3', 'W7') is null);

-- dos tablets
insert into _j302 values ('g4', pg_temp.guardar('g4', 'T1', 'parcial', '{}', array['W1'], true));
select pg_temp.r('T01 otra persona dice «no está» sobre un número (3): vale lo último, avisa en «cambiadas» y anota el número en «antes»',
  pg_temp.j('g4')->'cambiadas'->0 @> '{"antes": 3}' and (pg_temp.no('g4', 'W1')).antes = 3
  and not exists (select 1 from public.inv_conteo_lineas where envio_id = pg_temp.k('g4') and producto_id = pg_temp.k('W1')), pg_temp.j('g4')::text);
insert into _j302 values ('g4r', pg_temp.guardar('g4', 'T1', 'parcial', '{}', array['W1'], true));
select pg_temp.r('T02 el reintento con el mismo id devuelve otra vez «cambiadas»', pg_temp.j('g4r') @> '{"repetido": true}' and pg_temp.j('g4r')->'cambiadas' = pg_temp.j('g4')->'cambiadas');
select pg_temp.guardar('g4b', 'T1', 'parcial', '{}', array['W1'], true);
select pg_temp.r('T02b repetir «no está» no borra el número que otro había contado', (pg_temp.no('g4b', 'W1')).antes = 3);
insert into _j302 values ('g5', pg_temp.guardar('g5', 'T1', 'parcial', '{"W1": 8}'));
select pg_temp.r('T03 y al revés: un número sobre el «no está» de otro vale, y también avisa',
  jsonb_array_length(pg_temp.j('g5')->'cambiadas') = 1 and pg_temp.no('g5', 'W1') is null and pg_temp.nl('g5') = 2, pg_temp.j('g5')::text);
insert into _j302 values ('g6', pg_temp.guardar('g6', 'T1', 'parcial', '{}', array['W1'], true, interval '2 hours'));
select pg_temp.r('T04 sin señal: un «no está» de hace 2 horas NO pisa el número de ahora; vuelve en «descartadas»',
  jsonb_array_length(pg_temp.j('g6')->'descartadas') = 1 and pg_temp.no('g6', 'W1') is null and pg_temp.nl('g6') = 2, pg_temp.j('g6')::text);
insert into _j302 values ('g7', pg_temp.guardar('g7', 'T1', 'parcial', '{"W2": 5}', null, true, interval '2 hours'));
select pg_temp.r('T05 y un número viejo no pisa un «no está» más nuevo',
  jsonb_array_length(pg_temp.j('g7')->'descartadas') = 1 and (pg_temp.no('g7', 'W2')).estado = 'propuesto', pg_temp.j('g7')::text);
select pg_temp.r('T06 la app vieja (sin no_esta) fusiona y no borra la respuesta',
  pg_temp.guardar('g8', 'T1', 'completo', '{"W1": 8}') @> '{"tipo": "completo"}' and (pg_temp.no('g8', 'W2')).estado = 'propuesto');

-- ── aprobar ──
select pg_temp.guardar('h1', 'T2', 'completo', '{"W4": 2}', array['W3']);
select pg_temp.r('A01 antes de aprobar el producto SIGUE en el lugar', pg_temp.en_lugar('W2', 'T1') and pg_temp.en_lugar('W3', 'T2'));
select pg_temp.r('A02 app vieja (sin p_sacar): no se aprueba sin haber visto la lista, y el texto cae en la regla «desconocido» de la app vieja (pide actualizar)',
  pg_temp.aprobar('OW', pg_temp.k('g8'))->>'error' ~ '^P0001:.*desconocido.*actualizá la app'
  and pg_temp.aprobar('OW', pg_temp.k('g8'))->>'error' !~ '(I16|reconteo|sin confirmar|a medias|no se aprueba|ningún número|reemplazado)');
select pg_temp.r('A03 p_sacar con algo que no está en la lista → 22023', pg_temp.aprobar('OW', pg_temp.k('g8'), array['W1'])->>'error' like '22023:%cambió%');
select pg_temp.r('A04 permisos: contador, salonero, manager de otro local, inactiva y anon → 42501',
  (select bool_and(pg_temp.err(pg_temp.aprobar(q, pg_temp.k('g8'), array['W2'])) = '42501') from unnest(array['CO', 'SA', 'MB', 'IN']) q)
  and pg_temp.err(pg_temp.como(null, format('public.inv_conteo_aprobar(%L, null)', pg_temp.k('g8')))) = '42501' and pg_temp.en_lugar('W2', 'T1'));
select pg_temp.r('A05 la revisión lista «dicen que no está acá»: nombre, quién, sin otros lugares',
  (select e->'no_esta'->0 @> '{"estado": "propuesto", "otros_lugares": 0, "nombre": "Producto ficticio W2"}' and e->'no_esta'->0->>'quien' is not null
     from jsonb_array_elements(pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_revision(%L, %L, %L)', 'p302t', 'cocina', public._inv_hoy_cr()))) e
    where e->>'id' = pg_temp.k('g8')::text));
insert into _j302 values ('a1', pg_temp.aprobar('OW', pg_temp.k('g8'), array['W2']));
select pg_temp.r('A06 al aprobar, W2 sale de T1 con quién y cuándo, y avisa que quedó sin ningún lugar',
  pg_temp.j('a1') @> '{"tipo": "completo", "sacados": 1, "sin_lugar": ["Producto ficticio W2"], "sin_contar": 0}' and not pg_temp.en_lugar('W2', 'T1')
  and (select baja_por = pg_temp.k('OW') and baja_en is not null from public.inv_producto_lugar where producto_id = pg_temp.k('W2') and lugar_id = pg_temp.k('T1'))
  and (pg_temp.no('g8', 'W2')).estado = 'sacado' and (pg_temp.no('g8', 'W2')).resuelto_por = pg_temp.k('OW'), pg_temp.j('a1')::text);
select pg_temp.r('A07 W2 aparece en «Sin ubicar» de Ubicar productos',
  (select count(*) from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), $$public.inv_ubicar_pendientes('p302t', 'cocina')$$)->'sin_ubicar') e where e->>'producto_id' = pg_temp.k('W2')::text) = 1);
select pg_temp.r('A08 aprobar otra vez no hace nada', pg_temp.aprobar('OW', pg_temp.k('g8'), array[]::text[]) @> '{"aprobado": true, "sacados": 0}');
insert into _j302 values ('a2', pg_temp.aprobar('OW', pg_temp.k('h1'), array['W3']));
select pg_temp.r('A09 W3 sale de T2, sigue en T1, y NO sale en el aviso de «sin ningún lugar»; el área ancla (los dos lugares completos)',
  pg_temp.j('a2') @> '{"sacados": 1, "sin_lugar": [], "area_anclada": true}' and not pg_temp.en_lugar('W3', 'T2') and pg_temp.en_lugar('W3', 'T1'), pg_temp.j('a2')::text);

-- ── consumo ──
select pg_temp.r('C01 W2: «sin lugar», nunca cero', pg_temp.fila(pg_temp.con(), 'W2') @> '{"motivo": "sin_lugar", "quedo": null, "se_gasto": null, "lugares_hasta": 0, "faltan_hasta": []}',
  pg_temp.fila(pg_temp.con(), 'W2')::text);
select pg_temp.r('C02 W3 no necesita número de T2: había 10 (4 + 6), quedó 0 (solo T1) → 10', pg_temp.n(pg_temp.con(), 'W3', 'se_gasto') = 10
  and pg_temp.fila(pg_temp.con(), 'W3') @> '{"motivo": "ok", "lugares_hasta": 1}', pg_temp.fila(pg_temp.con(), 'W3')::text);
select pg_temp.r('C03 los demás, igual: W1 10 − 8 = 2 · W4 9 − 2 = 7', pg_temp.n(pg_temp.con(), 'W1', 'se_gasto') = 2 and pg_temp.n(pg_temp.con(), 'W4', 'se_gasto') = 7);
select pg_temp.r('C04 inv_stock: ancla de hoy con lo contado; W3 cuenta solo T1 (0) y W2 conserva su última ancla (hace 7 días), como cualquier «Sacar»',
  (select jsonb_object_agg(e->>'nombre', e->'conteo') from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), $$public.inv_stock('p302t', 'cocina')$$)->'productos') e)
  = '{"Producto ficticio W1": 8, "Producto ficticio W2": 10, "Producto ficticio W3": 0, "Producto ficticio W4": 2}',
  pg_temp.como(pg_temp.k('OW'), $$public.inv_stock('p302t', 'cocina')$$)::text);
select pg_temp.r('C05 md5 de _inv_anclas, inv_stock y _inv_banda: los de prod, sin tocar',
  (select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname collate "C") from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('_inv_anclas', '_inv_banda', 'inv_stock'))
  in ('ace1a4e02d1e095ef89b78565a4bd070,416e50ac795d67b17105c03c07844bcc,5098d5d382337382448b10fe9eabdec2',
      'ace1a4e02d1e095ef89b78565a4bd070,416e50ac795d67b17105c03c07844bcc,d8c2319c5a8d862dced41874cc72b3fb'));   -- el segundo, con la 304 (inv_stock)

-- ── dejar en el lugar · manager · a medias · reconteo · fecha posterior ──
select pg_temp.lugar('T3', 'p302t', 'cocina'), pg_temp.lugar('T4', 'p302t', 'cocina');
select pg_temp.asig(p, l) from (values ('W5', 'T3'), ('W6', 'T3'), ('W7', 'T4'), ('W8', 'T4')) v(p, l);
select pg_temp.guardar('i1', 'T3', 'completo', '{"W5": 1}', array['W6'], true);
select pg_temp.r('D00 dejar W6 en el lugar lo deja a medias: al manager, 42501 y nada cambia (decisión del dueño)',
  pg_temp.aprobar('MA', pg_temp.k('i1'), array[]::text[])->>'error' like '42501:%solo el owner%' and (pg_temp.vig('T3')).aprobado_en is null
  and (pg_temp.vig('T3')).tipo = 'completo' and (pg_temp.no('i1', 'W6')).estado = 'propuesto');
insert into _j302 values ('i1', pg_temp.aprobar('OW', pg_temp.k('i1'), array[]::text[]));
select pg_temp.r('D01 el owner deja W6 en el lugar: queda aprobado A MEDIAS (le falta número), no ancla y W6 sigue en T3',
  pg_temp.j('i1') @> '{"tipo": "parcial", "sacados": 0, "sin_contar": 1, "area_anclada": false}' and pg_temp.en_lugar('W6', 'T3')
  and (pg_temp.no('i1', 'W6')).estado = 'se_queda' and (pg_temp.vig('T3')).tipo = 'parcial', pg_temp.j('i1')::text);
select pg_temp.r('D02 en consumo W6 sale «sin contar», no «sin lugar»', pg_temp.falta(pg_temp.con(), 'W6')->0->>'estado' = 'sin_contar');
select pg_temp.r('D03 la tablet lo vuelve a preguntar: el lugar está abierto y W6 no figura como respondido', pg_temp.cat('T3') @> '{"aprobado": false, "no_esta": []}');
select pg_temp.r('D04 con el número de W6 queda completo y sin aprobar', pg_temp.guardar('i2', 'T3', 'completo', '{"W6": 4}') @> '{"tipo": "completo"}' and (pg_temp.vig('T3')).aprobado_en is null);
select pg_temp.prod('WB', 'p302t', 'cocina');
select pg_temp.asig('WB', 'T4');
select pg_temp.guardar('j1', 'T4', 'parcial', '{"W8": 1}', array['W7'], true);   -- contó otra persona: que no lo frene I16
select pg_temp.r('D05 regla de la 301: un parcial CON números, sin dejar nada, no lo aprueba el manager; el owner sí, y W7 sale',
  pg_temp.aprobar('MA', pg_temp.k('j1'), array['W7'])->>'error' like '42501:un conteo a medias%' and pg_temp.en_lugar('W7', 'T4')
  and pg_temp.aprobar('OW', pg_temp.k('j1'), array['W7']) @> '{"tipo": "parcial", "sacados": 1}');
select pg_temp.r('D06 si después siguen contando T4, el rastro de W7 viaja (sacado) y el lugar se completa sin él',
  pg_temp.guardar('j2', 'T4', 'completo', '{"WB": 1}') @> '{"tipo": "completo"}' and (pg_temp.no('j2', 'W7')).estado = 'sacado');
select pg_temp.aprobar('OW', pg_temp.k('j2'));
select pg_temp.r('D07 y con ese envío aprobado W7 sigue «sin lugar»', pg_temp.fila(pg_temp.con(), 'W7')->>'motivo' = 'sin_lugar', pg_temp.fila(pg_temp.con(), 'W7')::text);
select pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_pedir_reconteo(%L, %L)', pg_temp.k('j2'), 'ficticio'));
select pg_temp.r('D08 reconteo de un aprobado: con «no está» en todo cuenta como completo y entra', pg_temp.guardar('j3', 'T4', 'completo', '{}', array['W8', 'WB']) @> '{"tipo": "completo", "reconteo": true}');
select pg_temp.r('D10 un conteo con 0 números no se aprueba si algo queda en el lugar (aunque lo deje el owner), y no saca nada',
  pg_temp.aprobar('OW', pg_temp.k('j3'), array['W8'])->>'error' like 'P0001:%ningún número%' and pg_temp.en_lugar('W8', 'T4') and pg_temp.en_lugar('WB', 'T4')
  and (pg_temp.vig('T4')).aprobado_en is null and (pg_temp.no('j3', 'W8')).estado = 'propuesto');
insert into _j302 values ('d10b', pg_temp.aprobar('OW', pg_temp.k('j3'), array['W8', 'WB']));
select pg_temp.r('D10b ronda 3: lugar completo donde todo «no está» se aprueba y salen todos: el lugar queda vacío, sin números',
  pg_temp.j('d10b') @> '{"tipo": "completo", "sacados": 2, "contados": 0, "sin_contar": 0}' and not pg_temp.en_lugar('W8', 'T4') and not pg_temp.en_lugar('WB', 'T4')
  and pg_temp.nl('j3') = 0 and (pg_temp.vig('T4')).aprobado_en is not null
  and not exists (select 1 from public.inv_producto_lugar where lugar_id = pg_temp.k('T4') and activo), pg_temp.j('d10b')::text);
-- una fecha vieja aprobada tarde: hoy lo contaron ahí → no se saca
select pg_temp.lugar('T5', 'p302t', 'cocina'), pg_temp.prod('W9', 'p302t', 'cocina');
select pg_temp.asig('W9', 'T5');
select pg_temp.envio('T5', public._inv_hoy_cr() - 7, 'completo', false);
insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id) values (pg_temp.k('T5@' || (public._inv_hoy_cr() - 7)), pg_temp.k('W9'), now() - interval '7 days', pg_temp.k('E2'));
select pg_temp.prod('WC', 'p302t', 'cocina');
select pg_temp.asig('WC', 'T5');
select pg_temp.lin('T5', public._inv_hoy_cr() - 7, 'WC', 1);
select pg_temp.guardar('l1', 'T5', 'completo', '{"W9": 6, "WC": 1}');
select pg_temp.r('D09 aprobar tarde un «no está» viejo no saca un producto que HOY contaron en ese lugar',
  pg_temp.aprobar('OW', pg_temp.k('T5@' || (public._inv_hoy_cr() - 7)), array['W9']) @> '{"tipo": "completo", "sacados": 0, "siguen": ["Producto ficticio W9"]}' and pg_temp.en_lugar('W9', 'T5'));
-- la respuesta de otro, con un envío en el medio
select pg_temp.lugar('T7', 'p302t', 'cocina');
select pg_temp.prod(k, 'p302t', 'cocina'), pg_temp.asig(k, 'T7') from unnest(array['X1', 'X2', 'X3']) k;
select pg_temp.guardar('n1', 'T7', 'parcial', '{"X1": 5}', array['X3'], true, interval '3 hours');
select pg_temp.guardar('n2', 'T7', 'parcial', '{"X2": 2}', null, false, interval '2 hours');
insert into _j302 values ('n3', pg_temp.guardar('n3', 'T7', 'parcial', '{"X3": 4}', array['X1'], false, interval '1 hour'));
select pg_temp.r('E01 con un envío propio en el medio, igual avisa que cambió lo de otra persona, en los dos sentidos',
  (select count(*) from jsonb_array_elements(pg_temp.j('n3')->'cambiadas') c where c @> '{"antes": 5, "ahora": null}' or c @> '{"antes": null, "ahora": 4}') = 2, pg_temp.j('n3')::text);
select pg_temp.r('E02 cambiar lo PROPIO no avisa', pg_temp.guardar('n4', 'T7', 'parcial', '{"X1": 6}', array['X2'])->'cambiadas' = '[]');
insert into _j302 select 'rev', e from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_revision(%L, %L, %L)', 'p302t', 'cocina', public._inv_hoy_cr()))) e where e->>'id' = pg_temp.k('n4')::text;
select pg_temp.r('E03 y gerencia lo ve en el envío vigente aunque después haya entrado otro, con quién lo cambió',
  jsonb_array_length(pg_temp.j('rev')->'cambios') = 2 and pg_temp.j('rev')->'cambios'->0->>'quien' is not null, (pg_temp.j('rev')->'cambios')::text);
-- el jefe saca el producto y entra otro envío
update public.inv_producto_lugar set activo = false, baja_en = now(), baja_por = pg_temp.k('MA') where producto_id = pg_temp.k('X2') and lugar_id = pg_temp.k('T7') and activo;
select pg_temp.r('E04 el jefe sacó X2 y entra otro envío: el «no está» no se pierde y el lugar queda completo',
  pg_temp.guardar('n5', 'T7', 'completo', '{"X1": 7}') @> '{"tipo": "completo"}' and (pg_temp.no('n5', 'X2')).estado = 'propuesto');
select pg_temp.r('E05 no hay nada que decidir: se aprueba sin p_sacar, y en consumo X2 sale «sin lugar»',
  pg_temp.aprobar('OW', pg_temp.k('n5')) @> '{"tipo": "completo", "sacados": 0}' and (pg_temp.no('n5', 'X2')).estado = 'sacado'
  and pg_temp.fila(pg_temp.con(), 'X2')->>'motivo' = 'sin_lugar', pg_temp.fila(pg_temp.con(), 'X2')::text);
-- vuelto a poner en el lugar después del conteo · reordenar
select pg_temp.lugar('T8', 'p302t', 'cocina');
select pg_temp.prod(k, 'p302t', 'cocina'), pg_temp.asig(k, 'T8') from unnest(array['Y1', 'Y2', 'Y3']) k;
select pg_temp.guardar('o1', 'T8', 'completo', '{"Y1": 5}', array['Y2', 'Y3'], false, interval '3 hours');
create function pg_temp.mover(p_prod text, p_sale interval, p_entra interval) returns void language sql as $f$
  update public.inv_producto_lugar set activo = false, baja_en = now() - p_sale, baja_por = pg_temp.k('MA') where producto_id = pg_temp.k(p_prod) and lugar_id = pg_temp.k('T8') and activo;
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en) values ('p302t', pg_temp.k('T8'), pg_temp.k(p_prod), 9, pg_temp.k('MA'), now() - p_entra) $f$;
select pg_temp.mover('Y2', '2 hours', '1 hour'), pg_temp.mover('Y3', '1 hour', '1 hour');
insert into _j302 values ('o1', pg_temp.aprobar('OW', pg_temp.k('o1'), array['Y2', 'Y3']));
select pg_temp.r('E06 a Y2 lo volvieron a poner después del conteo: no se saca y lo dice; Y3 solo cambió de orden: sale',
  pg_temp.j('o1') @> '{"sacados": 1, "siguen": ["Producto ficticio Y2"], "tipo": "completo"}' and pg_temp.en_lugar('Y2', 'T8') and not pg_temp.en_lugar('Y3', 'T8'), pg_temp.j('o1')::text);
-- un envío que no cambia nada no quita la aprobación a medias
select pg_temp.lugar('T9', 'p302t', 'cocina');
select pg_temp.prod(k, 'p302t', 'cocina'), pg_temp.asig(k, 'T9') from unnest(array['Z1', 'Z2', 'Z3']) k;
select pg_temp.guardar('q1', 'T9', 'parcial', '{"Z1": 5}', array['Z2'], false, interval '2 hours');
select pg_temp.aprobar('OW', pg_temp.k('q1'), array['Z2']);
create function pg_temp.sigue() returns boolean language sql as $f$ select (pg_temp.vig('T9')).id = pg_temp.k('q1') and (pg_temp.vig('T9')).aprobado_en is not null $f$;
select pg_temp.r('E07 «Terminar conteo» sin nada nuevo (también la app vieja) no quita la aprobación a medias, y repetirlo tampoco',
  pg_temp.guardar('q2', 'T9', 'completo', '{}') @> '{"sin_cambios": true, "tipo": "parcial", "a_confirmar": [], "descartadas": []}'
  and pg_temp.guardar('q2', 'T9', 'completo', '{}') ? 'sin_cambios' and pg_temp.sigue());
select pg_temp.r('E08 el mismo número y la misma respuesta, tampoco', pg_temp.guardar('q3', 'T9', 'parcial', '{"Z1": 5}', array['Z2']) ? 'sin_cambios' and pg_temp.sigue());
select pg_temp.r('E09 un número viejo que llega tarde, tampoco, y vuelve en «descartadas»',
  jsonb_array_length(pg_temp.guardar('q4', 'T9', 'parcial', '{"Z1": 9}', null, true, interval '4 hours')->'descartadas') = 1 and pg_temp.sigue());
select pg_temp.r('E10 un número distinto SÍ: entra y queda sin aprobar', pg_temp.guardar('q5', 'T9', 'parcial', '{"Z1": 6}') @> '{"tipo": "parcial"}' and (pg_temp.vig('T9')).aprobado_en is null);
select pg_temp.aprobar('OW', pg_temp.k('q5'));
insert into _k302 (k) values ('q6');
select pg_temp.r('E11 un «no está» nuevo también', pg_temp.guardar('q6', 'T9', 'parcial', '{}', array['Z3']) ? 'fusionadas' and (pg_temp.vig('T9')).id = pg_temp.k('q6') and (pg_temp.vig('T9')).aprobado_en is null);
select pg_temp.guardar('q7', 'T9', 'parcial', '{"Z3": 1, "Z1": 2}');

-- ── ronda 3 ──
-- un lugar nuevo de cocina con sus productos (p_k: prefijo; n: cuántos)
create function pg_temp.lugar_con(p_k text, n int) returns void language plpgsql as $f$
begin
  perform pg_temp.lugar(p_k, 'p302t', 'cocina');
  perform pg_temp.prod(p_k || i, 'p302t', 'cocina'), pg_temp.asig(p_k || i, p_k) from generate_series(1, n) i;
end $f$;
-- H2a: a medias aprobado, después todo contado con «Guardar y seguir» (y aprobado otra vez a medias), y «Sí, terminé» vacío
create function pg_temp.h2a(p_s text) returns jsonb language plpgsql as $f$
begin
  perform pg_temp.lugar_con('HA' || p_s, 2);
  perform pg_temp.guardar('ha1' || p_s, 'HA' || p_s, 'parcial', jsonb_build_object('HA' || p_s || '1', 5), null, false, interval '2 hours');
  perform pg_temp.aprobar('OW', pg_temp.k('ha1' || p_s), array[]::text[]);
  perform pg_temp.guardar('ha2' || p_s, 'HA' || p_s, 'parcial', jsonb_build_object('HA' || p_s || '2', 3), null, false, interval '1 hour');
  perform pg_temp.aprobar('OW', pg_temp.k('ha2' || p_s), array[]::text[]);
  return pg_temp.guardar('ha3' || p_s, 'HA' || p_s, 'completo', '{}');
end $f$;
insert into _j302 values ('h2a', pg_temp.h2a(''));
select pg_temp.r('H2a ronda 3: a medias aprobado y después contado todo: «Sí, terminé» sin nada nuevo entra COMPLETO (sin aprobar, como en la 301)',
  not pg_temp.j('h2a') ? 'sin_cambios' and pg_temp.j('h2a') @> '{"tipo": "completo", "faltan": 0}' and (pg_temp.vig('HA')).id = pg_temp.k('ha3')
  and (pg_temp.vig('HA')).tipo = 'completo' and (pg_temp.vig('HA')).aprobado_en is null and pg_temp.nl('ha3') = 2, pg_temp.j('h2a')::text);
-- H2b: a medias aprobado y el jefe saca el único que faltaba
create function pg_temp.h2b(p_s text) returns jsonb language plpgsql as $f$
begin
  perform pg_temp.lugar_con('HB' || p_s, 2);
  perform pg_temp.guardar('hb1' || p_s, 'HB' || p_s, 'parcial', jsonb_build_object('HB' || p_s || '1', 5));
  perform pg_temp.aprobar('OW', pg_temp.k('hb1' || p_s), array[]::text[]);
  update public.inv_producto_lugar set activo = false, baja_en = now(), baja_por = pg_temp.k('MA') where lugar_id = pg_temp.k('HB' || p_s) and producto_id = pg_temp.k('HB' || p_s || '2');
  return pg_temp.guardar('hb2' || p_s, 'HB' || p_s, 'completo', '{}');
end $f$;
insert into _j302 values ('h2b', pg_temp.h2b(''));
select pg_temp.r('H2b ronda 3: el jefe sacó el único que faltaba: el envío completo vacío entra completo',
  not pg_temp.j('h2b') ? 'sin_cambios' and pg_temp.j('h2b') @> '{"tipo": "completo"}' and (pg_temp.vig('HB')).id = pg_temp.k('hb2') and (pg_temp.vig('HB')).aprobado_en is null, pg_temp.j('h2b')::text);
select pg_temp.lugar_con('HC', 2);
select pg_temp.guardar('hc1', 'HC', 'parcial', '{"HC1": 5, "HC2": 3}');
select pg_temp.aprobar('OW', pg_temp.k('hc1'), array[]::text[]);
select pg_temp.r('H2c un PARCIAL sin cambios sobre un a medias sin faltantes no quita la aprobación (solo el completo entra)',
  pg_temp.guardar('hc2', 'HC', 'parcial', '{"HC1": 5}') ? 'sin_cambios' and (pg_temp.vig('HC')).id = pg_temp.k('hc1') and (pg_temp.vig('HC')).aprobado_en is not null);
-- H4: reconteo pedido de un lugar aprobado a medias: cuentan lo que faltaba (a medias) y queda completo
create function pg_temp.h4(p_s text) returns jsonb language plpgsql as $f$
begin
  perform pg_temp.lugar_con('HR' || p_s, 3);
  perform pg_temp.guardar('hr1' || p_s, 'HR' || p_s, 'parcial', jsonb_build_object('HR' || p_s || '1', 1, 'HR' || p_s || '2', 2));
  perform pg_temp.aprobar('OW', pg_temp.k('hr1' || p_s), array[]::text[]);
  perform pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_pedir_reconteo(%L, %L)', pg_temp.k('hr1' || p_s), 'ficticio'));
  return pg_temp.guardar('hr2' || p_s, 'HR' || p_s, 'parcial', jsonb_build_object('HR' || p_s || '3', 3));
end $f$;
insert into _j302 values ('h4', pg_temp.h4(''));
select pg_temp.r('H4 ronda 3: reconteo de un lugar a medias: con lo que faltaba (enviado a medias) el lugar queda COMPLETO, sin aprobar',
  pg_temp.j('h4') @> '{"tipo": "completo", "reconteo": true, "faltan": 0}' and (pg_temp.vig('HR')).tipo = 'completo' and (pg_temp.vig('HR')).aprobado_en is null
  and pg_temp.nl('hr2') = 3, pg_temp.j('h4')::text);
select pg_temp.lugar_con('HS', 3);
select pg_temp.guardar('hs1', 'HS', 'parcial', '{"HS1": 1, "HS2": 2}');
select pg_temp.aprobar('OW', pg_temp.k('hs1'), array[]::text[]);
select pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_pedir_reconteo(%L, %L)', pg_temp.k('hs1'), 'ficticio'));
select pg_temp.r('H4b y si con el reconteo todavía falta alguno, sigue a medias (sin aprobar)',
  pg_temp.guardar('hs2', 'HS', 'parcial', '{"HS1": 9}') @> '{"tipo": "parcial", "reconteo": true}' and (pg_temp.vig('HS')).aprobado_en is null);
-- H6: recontar el mismo número renueva su hora (sin quitar la aprobación) y un envío atrasado de otra tablet no lo pisa
create function pg_temp.h6(p_s text) returns jsonb language plpgsql as $f$
begin
  perform pg_temp.lugar_con('HH' || p_s, 2);
  perform pg_temp.guardar('hh1' || p_s, 'HH' || p_s, 'parcial', jsonb_build_object('HH' || p_s || '1', 5), null, false, interval '3 hours');
  perform pg_temp.aprobar('OW', pg_temp.k('hh1' || p_s), array[]::text[]);
  perform pg_temp.guardar('hh2' || p_s, 'HH' || p_s, 'parcial', jsonb_build_object('HH' || p_s || '1', 5));
  return pg_temp.guardar('hh3' || p_s, 'HH' || p_s, 'parcial', jsonb_build_object('HH' || p_s || '1', 7), null, true, interval '1 hour');
end $f$;
insert into _j302 values ('h6', pg_temp.h6(''));
select pg_temp.r('H6 ronda 3: recontar el mismo 5 renueva la hora: el 7 de otra tablet de hace 1 hora llega tarde, no pisa y vuelve en «descartadas»; la aprobación sigue',
  jsonb_array_length(pg_temp.j('h6')->'descartadas') = 1 and (pg_temp.vig('HH')).id = pg_temp.k('hh1') and (pg_temp.vig('HH')).aprobado_en is not null
  and (select cantidad from public.inv_conteo_lineas where envio_id = pg_temp.k('hh1') and producto_id = pg_temp.k('HH1')) = 5
  and (select contado_en > now() - interval '1 minute' from public.inv_conteo_lineas where envio_id = pg_temp.k('hh1') and producto_id = pg_temp.k('HH1')), pg_temp.j('h6')::text);
-- H7: con reconteo pedido, el mismo número SÍ entra (es la confirmación del reconteo)
create function pg_temp.h7(p_s text) returns jsonb language plpgsql as $f$
begin
  perform pg_temp.lugar_con('HQ' || p_s, 2);
  perform pg_temp.guardar('hq1' || p_s, 'HQ' || p_s, 'parcial', jsonb_build_object('HQ' || p_s || '1', 5));
  perform pg_temp.aprobar('OW', pg_temp.k('hq1' || p_s), array[]::text[]);
  perform pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_pedir_reconteo(%L, %L)', pg_temp.k('hq1' || p_s), 'ficticio'));
  return pg_temp.guardar('hq2' || p_s, 'HQ' || p_s, 'parcial', jsonb_build_object('HQ' || p_s || '1', 5));
end $f$;
insert into _j302 values ('h7', pg_temp.h7(''));
select pg_temp.r('H7 ronda 3: con reconteo pedido, el mismo número entra: reemplaza, queda sin aprobar y avisa «reconteo»',
  not pg_temp.j('h7') ? 'sin_cambios' and pg_temp.j('h7') @> '{"reconteo": true}' and (pg_temp.vig('HQ')).id = pg_temp.k('hq2') and (pg_temp.vig('HQ')).aprobado_en is null, pg_temp.j('h7')::text);
-- H5: «Sí, están bien» de un número que vino de un envío anterior (fusionado): el reintento con esa línea lo confirma
create function pg_temp.crudo2(p_id text, p_lineas jsonb) returns jsonb language plpgsql as $f$
begin
  insert into _k302 (k) values (p_id) on conflict do nothing;
  return public._inv_conteo_guardar('p302t', array['cocina'], null, pg_temp.k('MA'), jsonb_build_object('id', pg_temp.k(p_id), 'empleado_id', pg_temp.k('E2'),
    'lugar_id', pg_temp.k('HF'), 'tipo', 'parcial', 'enviado_en', now(), 'reloj_aparato', now(),
    'lineas', (select jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(x->>0), 'cantidad', (x->>1)::numeric, 'fuera_confirmado', (x->>2)::boolean)) from jsonb_array_elements(p_lineas) x)));
end $f$;
select pg_temp.lugar_con('HF', 2);
select pg_temp.envio('HF', public._inv_hoy_cr() - 7, 'completo', true);
select pg_temp.lin('HF', public._inv_hoy_cr() - 7, 'HF' || i, 10) from generate_series(1, 2) i;
select pg_temp.crudo2('hf1', '[["HF1", 40, false]]');
insert into _j302 values ('hf2', pg_temp.crudo2('hf2', '[["HF2", 10, false]]'));
insert into _j302 values ('hf2r', pg_temp.crudo2('hf2', '[["HF2", 10, false]]'));
insert into _j302 values ('hf2c', pg_temp.crudo2('hf2', '[["HF2", 10, false], ["HF1", 40, true]]'));
select pg_temp.r('H5 ronda 3: un 40 «muy distinto» que vino del envío anterior: el reintento igual lo vuelve a pedir; con esa línea confirmada (lo que manda la app) queda confirmado',
  jsonb_array_length(pg_temp.j('hf2')->'a_confirmar') = 1 and jsonb_array_length(pg_temp.j('hf2r')->'a_confirmar') = 1
  and pg_temp.j('hf2c')->'a_confirmar' = '[]' and pg_temp.j('hf2c') @> '{"repetido": true}'
  and (select fuera_confirmado from public.inv_conteo_lineas where envio_id = pg_temp.k('hf2') and producto_id = pg_temp.k('HF1')), pg_temp.j('hf2c')::text);
-- H3: todo «no está»: dejar uno no se aprueba; sacar todos sí
create function pg_temp.h3(p_sacar int) returns jsonb language plpgsql as $f$
begin
  perform pg_temp.lugar_con('HZ' || p_sacar, 2);
  perform pg_temp.guardar('hz' || p_sacar, 'HZ' || p_sacar, 'completo', '{}', array['HZ' || p_sacar || '1', 'HZ' || p_sacar || '2']);
  return pg_temp.aprobar('OW', pg_temp.k('hz' || p_sacar), (select array_agg('HZ' || p_sacar || i) from generate_series(1, p_sacar) i));
end $f$;

select pg_temp.r('P01 la tabla no se lee por la API; las internas sin permiso; anon no aprueba',
  not has_table_privilege('authenticated', 'public.inv_conteo_no_esta', 'select') and not has_table_privilege('anon', 'public.inv_conteo_no_esta', 'select')
  and not has_function_privilege('anon', 'public.inv_conteo_aprobar(uuid,uuid[])', 'execute') and has_function_privilege('authenticated', 'public.inv_conteo_aprobar(uuid,uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'execute')
  and to_regprocedure('public.inv_conteo_aprobar(uuid)') is null);

-- ── mutaciones ──
create temp table _m302 (mut text, cae boolean) on commit drop;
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
    insert into _m302 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 90) || ')' end,
                              coalesce(sqlerrm = 'MUT:cae', false));
  end;
end $f$;

select pg_temp.lugar('T6', 'p302t', 'cocina'), pg_temp.prod('WA', 'p302t', 'cocina');
select pg_temp.asig('WA', 'T6');
select pg_temp.prod('WD', 'p302t', 'cocina');
select pg_temp.asig('WD', 'T9');
select pg_temp.guardar('m16', 'T9', 'parcial', '{"Z1": 3}', null, true);
select pg_temp.guardar('m0', 'T3', 'completo', '{"W5": 2}', array['W6'], true);
select pg_temp.mutar('M01 «no está» no cuenta como respondido', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'and not (pl.producto_id = any (v_no))   -- 302', '',
  $$pg_temp.guardar('m1', 'T6', 'completo', '{}', array['WA']) @> '{"tipo": "completo"}'$$);
select pg_temp.mutar('M02 el producto sale sin aprobar la lista (app vieja)', 'public.inv_conteo_aprobar(uuid,uuid[])', 'and p_sacar is null then', 'and false then',
  $$pg_temp.aprobar('OW', pg_temp.k('m0')) ? 'error'$$);
select pg_temp.mutar('M03 dejarlo en el lugar igual ancla', 'public.inv_conteo_aprobar(uuid,uuid[])', $$then e.tipo := 'parcial'$$, $$then null$$,
  $$pg_temp.aprobar('OW', pg_temp.k('m0'), array[]::text[]) @> '{"tipo": "parcial"}'$$);
select pg_temp.mutar('M04 no sale del lugar al aprobar', 'public.inv_conteo_aprobar(uuid,uuid[])', 'set activo = false', 'set activo = true',
  $$pg_temp.aprobar('OW', pg_temp.k('m0'), array['W6']) @> '{"sacados": 1}' and not pg_temp.en_lugar('W6', 'T3')$$);
select pg_temp.mutar('M05 pisa un número más nuevo', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', $$l.producto_id = v_prod and coalesce(l.contado_en, v_prev_rec) > v_hora) then
      v_viejas$$, $$l.producto_id = v_prod and false) then
      v_viejas$$, $$pg_temp.guardar('m5', 'T3', 'parcial', '{}', array['W5'], false, interval '2 hours')->'descartadas' <> '[]'$$);
select pg_temp.mutar('M06 cambia lo de otro sin avisar', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'if v_otro then', 'if false then',
  $$pg_temp.guardar('m6', 'T3', 'parcial', '{}', array['W5'])->'cambiadas' <> '[]'$$);
select pg_temp.mutar('M13 mira solo el último envío', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'where o.n < 200)', 'where false)', $$pg_temp.medio()$$);
select pg_temp.mutar('M14 el manager deja a medias', 'public.inv_conteo_aprobar(uuid,uuid[])', 'cardinality(v_quedan) > 0 and (select', 'false and (select',
  $$pg_temp.aprobar('MA', pg_temp.k('m0'), array[]::text[]) ? 'error'$$);
select pg_temp.mutar('M15 0 números se aprueba aunque algo quede en el lugar', 'public.inv_conteo_aprobar(uuid,uuid[])', 'if v_contados = 0 and exists', 'if false and exists', $$pg_temp.h3(1) ? 'error'$$);
select pg_temp.mutar('M21 todo «no está» y todo sale igual se rechaza (regla vieja)', 'public.inv_conteo_aprobar(uuid,uuid[])', 'if v_contados = 0 and exists', 'if v_contados = 0 or exists',
  $$pg_temp.h3(2) @> '{"aprobado": true, "sacados": 2}'$$);
select pg_temp.mutar('M22 completo sin faltantes queda trabado por «sin cambios»', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'if not v_cambia and not v_completa then', 'if not v_cambia then',
  $$not pg_temp.h2a('m') ? 'sin_cambios' and not pg_temp.h2b('m') ? 'sin_cambios'$$);
select pg_temp.mutar('M23 reconteo a medias completo queda a medias', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', ' or v_vig.reconteo_en is not null)', ')',
  $$pg_temp.h4('m') @> '{"tipo": "completo"}'$$);
select pg_temp.mutar('M24 recontar igual no renueva la hora', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'update public.inv_conteo_lineas l set contado_en = v_hora', 'update public.inv_conteo_lineas l set contado_en = l.contado_en',
  $$jsonb_array_length(pg_temp.h6('m')->'descartadas') = 1 and (pg_temp.vig('HHm')).id = pg_temp.k('hh1m')$$);
select pg_temp.mutar('M25 con reconteo pedido el mismo número no entra', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)',
  $$v_vig.tipo = 'parcial' and v_vig.aprobado_en is not null and v_vig.reconteo_en is null then$$, $$v_vig.tipo = 'parcial' and v_vig.aprobado_en is not null then$$,
  $$not pg_temp.h7('m') ? 'sin_cambios' and (pg_temp.vig('HQm')).id = pg_temp.k('hq2m')$$);
select pg_temp.mutar('M16 sin la regla de la 301', 'public.inv_conteo_aprobar(uuid,uuid[])', $$e.tipo = 'parcial' and (select public.get_my_role())$$, $$false and (select public.get_my_role())$$,
  $$pg_temp.aprobar('MA', pg_temp.k('m16'), array[]::text[]) ? 'error'$$);
select pg_temp.mutar('M17 sin cambios igual quita la aprobación', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'if not v_cambia and not v_completa then', 'if false then',
  $$pg_temp.aprobar('OW', pg_temp.k('m16')) ? 'aprobado' and pg_temp.guardar('m17', 'T9', 'completo', '{}') ? 'id' and (pg_temp.vig('T9')).aprobado_en is not null$$);
select pg_temp.mutar('M18 un cambio de verdad se traga', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'if not v_cambia and not v_completa then', 'if true then',
  $$pg_temp.aprobar('OW', pg_temp.k('m16')) ? 'aprobado' and pg_temp.guardar('m18', 'T9', 'parcial', '{"Z1": 77}') ? 'id' and (pg_temp.vig('T9')).aprobado_en is null$$);
select pg_temp.mutar('M19 saca lo que volvieron a poner', 'public.inv_conteo_aprobar(uuid,uuid[])', 'r.baja_en > x.contado_en', 'false', $$pg_temp.vuelto()$$);
select pg_temp.mutar('M20 pierde el «no está» si el jefe lo sacó', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', $$(x.estado = 'propuesto'
            or x$$, $$(x.estado = 'propuesto' and exists (select 1 from public.inv_producto_lugar pl where pl.lugar_id = v_lugar.id and pl.producto_id = x.producto_id and pl.activo)
            or x$$, $$pg_temp.jefe()$$);
select pg_temp.mutar('M07 quedan línea y «no está» a la vez', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_id and x.producto_id = l.producto_id)   -- 302', '',
  $$pg_temp.guardar('m7', 'T3', 'parcial', '{}', array['W5']) ? 'id' and pg_temp.nl('m7') = 0$$);
select pg_temp.mutar('M08 consumo: pide número igual', 'public.inv_consumo_real(text,text,date,date)', $$x.estado = 'sacado'$$, 'false', $$pg_temp.fila(pg_temp.con(), 'W3')->>'motivo' = 'ok'$$);
select pg_temp.mutar('M09 consumo: «no está» sin aprobar ya vale', 'public.inv_consumo_real(text,text,date,date)', $$where env.aprobado and x.estado = 'sacado'$$, '',
  $$pg_temp.falta(pg_temp.con(), 'W6')->0->>'estado' = 'sin_aprobar'$$);
select pg_temp.mutar('M10 sin lugar sale cero', 'public.inv_consumo_real(text,text,date,date)', $$filter (where estado <> 'no_esta') then sum(cantidad) end$$, $$filter (where estado <> 'no_esta') is not false then coalesce(sum(cantidad), 0) end$$,
  $$pg_temp.fila(pg_temp.con(), 'W2')->'quedo' = 'null'$$);
select pg_temp.mutar('M12 saca lo que hoy contaron', 'public.inv_conteo_aprobar(uuid,uuid[])', 'd.fecha_conteo > e.fecha_conteo', 'false', $$pg_temp.tarde()$$);
insert into _r302 (caso, ok, detalle) select 'MUT ' || mut || ' → cae', cae, null from _m302;

-- ── rollback con respuestas sin aprobar, sacadas y dejadas ──
create temp table _antes302 on commit drop as select count(*) as n from public.inv_conteo_no_esta;
-- @@302R@@
select pg_temp.r('R1 los 5 cuerpos vuelven a ser los de antes (md5) y la firma vieja de aprobar, con su permiso',
  (select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname collate "C") from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('inv_conteo_aprobar', 'inv_consumo_real', '_inv_conteo_guardar', '_inv_conteo_catalogo', 'inv_conteo_revision'))
  = 'f9ceb5458131d325c8bd076b3ebafff4,81cee1ac9010b902315bc5f00aaa8cbf,1c7d24bf6e25f3c6355f51fdec713bb9,ab5d5d0d5ea4d8ae672894fb69a3db50,0b650949308faec3c6d8a74ede16571a'
  and has_function_privilege('authenticated', 'public.inv_conteo_aprobar(uuid)', 'execute') and not has_function_privilege('anon', 'public.inv_conteo_aprobar(uuid)', 'execute')
  and to_regprocedure('public.inv_conteo_aprobar(uuid,uuid[])') is null);
select pg_temp.r('R2 ningún completo sin aprobar queda con productos sin número (pasa a «a medias»), y el rastro sigue',
  (pg_temp.vig('T3')).tipo = 'parcial' and (select n from _antes302) = (select count(*) from public.inv_conteo_no_esta) and (select n from _antes302) >= 8);
select pg_temp.r('R3 lo que ya salió de un lugar queda afuera', not pg_temp.en_lugar('W2', 'T1'));

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 400) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r302;
  if v_mal is null then raise exception '302-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'302-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
