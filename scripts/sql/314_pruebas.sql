-- 314_pruebas · Dudas del conteo. UNA transacción descartada, sobre una base con la 307: aplica la 314, corre los casos y las
-- mutaciones, aplica el rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/314_pruebas.py.
-- Resultado: «314-OK …» o «314-FALLAN …». Todo ficticio; los conteos del 14 y 21-dic, anonimizados (314_datos.sql).
-- `_inv_conteo_fecha` se reemplaza (solo acá) por «ese mismo día»: hoy es siempre día de conteo.
begin;
create temp table _antes314 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- @@314@@
create temp table _r314 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r314 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create function pg_temp.k(p text) returns uuid language sql immutable as $f$ select md5('p314|' || p)::uuid $f$;
create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable set search_path = public, pg_temp as $x$ select p_dia $x$;
create function pg_temp.hoy() returns date language sql stable as $f$ select public._inv_hoy_cr() $f$;
create function pg_temp.hora(p_dias int, p_h text) returns timestamptz language sql stable as $f$ select (pg_temp.hoy() - p_dias + p_h::time) at time zone 'America/Costa_Rica' $f$;

insert into auth.users (id, raw_user_meta_data) select pg_temp.k(x), json_build_object('full_name', 'Ficticio 314 ' || x)::jsonb from unnest(array['OW', 'CO', 'MA', 'MB', 'SA', 'IN']) x;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
insert into public.locations (id, name) values ('p314z', 'Local Ficticio 314 Z');
delete from public.profile_locations where profile_id in (select pg_temp.k(x) from unnest(array['MA', 'MB', 'SA']) x);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MB'), 'p314z', true);

-- ── Ayudas: un local ficticio con Cocina (A y B) y Barra (C), una tablet de las dos áreas y un jefe por área ──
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
-- una compra: «recibido» (hora cierta), «foto» (tope) o «sin_confirmar» (emisión)
create function pg_temp.compra(p text, q text, p_cant numeric, p_llego timestamptz, p_como text, p_costo numeric default 10, p_estado text default 'vigente', p_de text default null) returns void language plpgsql as $f$
declare n int := (select count(*) + 1 from public.fe_comprobantes where location_id = p); c uuid := pg_temp.k(concat(p, 'fe', n)); v_em timestamptz := case p_como when 'foto' then p_llego - interval '1 day' else p_llego end; begin
  insert into public.fe_comprobantes (id, location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, tipo_cambio, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente)
    values (c, p, left(replace(c::text, '-', '') || repeat('0', 50), 50), 'factura', '4.4', lpad(n::text, 20, '0'), v_em, 'FICTICIO', 'Proveedor Ficticio', 'CRC', 1, 900000 + abs(hashtext(c::text)) % 90000000, 'x', encode(sha256(convert_to(c::text, 'UTF8')), 'hex'), 'ok', 'correo');
  if p_como = 'foto' then insert into public.documents (image_path, sha256, tipo, raw_json, estado, created_at)
    select 'x', c::text, 'factura', jsonb_build_object('total', total_comprobante::text), 'pendiente', p_llego from public.fe_comprobantes where id = c; end if;
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en, proveedor, proveedor_nombre, origen, origen_linea, idem_key, fe_comprobante_id, factor_usado, cantidad_original, estado)
    values (coalesce(p_de, p), 'compra', pg_temp.k(p || q), p_cant, p_costo, 'CRC', 1, (v_em at time zone 'America/Costa_Rica')::date, case p_como when 'recibido' then p_llego end, 'FICTICIO', 'Proveedor Ficticio', 'fe', c::text, c::text, c, 1, p_cant, p_estado);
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
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;
-- contar HOY desde la tablet, por la función de siempre
create function pg_temp.env(p text, p_id text, p_lugar text, p_lin jsonb, p_no text[] default null, p_tipo text default 'parcial', p_conf boolean default true) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.cred(p), jsonb_build_object('id', pg_temp.k(p || p_id), 'empleado_id', pg_temp.k(p || 'NO'), 'lugar_id', pg_temp.k(p || p_lugar), 'tipo', p_tipo,
    'enviado_en', now(), 'reloj_aparato', now(), 'lineas', (select coalesce(jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(p || key), 'cantidad', value, 'fuera_confirmado', p_conf)), '[]') from jsonb_each(p_lin)),
    'no_esta', (select coalesce(jsonb_agg(pg_temp.k(p || x)), '[]') from unnest(p_no) x)))) $f$;
create function pg_temp.calc(p text, p_area text default 'cocina', p_dias int default 0) returns jsonb language sql as $f$ select public._inv_dudas_calcular(p, p_area, pg_temp.hoy() - p_dias) $f$;
-- «a:subio b:lugar_sin_numero» de lo que sale, por nombre
create function pg_temp.sale(p text, p_area text default 'cocina') returns text language sql as $f$
  select coalesce(string_agg(replace(p2.nombre, 'Prod ', '') || ':' || (x->>'clase') || case when x->>'para' = 'gerencia' then '!' || (x->>'para_motivo') else '' end, ' ' order by p2.nombre), '')
    from jsonb_array_elements(pg_temp.calc(p, p_area)->'dudas') x join public.inv_productos p2 on p2.id = (x->>'producto_id')::uuid $f$;
create function pg_temp.dudas(p text, p_quien text default 'JE', p_area text default 'cocina', p_cred text default null, p_fecha date default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_dudas(%L, %L, %L, %L)', coalesce(p_cred, pg_temp.cred(p)), p_area, pg_temp.k(p || p_quien), p_fecha)) $f$;
create function pg_temp.de(p jsonb, q text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'dudas') x where x->>'nombre' = 'Prod ' || q $f$;
create function pg_temp.resp(p text, p_d jsonb, p_causa text, p_cant numeric default null, p_otro uuid default null, p_quien text default 'JE', p_huella text default null, p_area text default 'cocina') returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_duda_responder(%L, %L, %L, %L, %L, %L, %L, %L)', pg_temp.cred(p), p_area, pg_temp.k(p || p_quien), p_d->>'id', coalesce(p_huella, p_d->>'huella'), p_causa, p_cant, p_otro)) $f$;
create function pg_temp.ger(p_quien text, p text, p_area text default 'cocina', p_dias int default 0) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_dudas(%L, %L, %L)', p, p_area, pg_temp.hoy() - p_dias)) $f$;
create function pg_temp.fila(p text, q text) returns public.inv_conteo_dudas language sql as $f$ select d from public.inv_conteo_dudas d where d.location_id = p and d.producto_id = pg_temp.k(p || q) order by d.creada_en limit 1 $f$;
create function pg_temp.claves(p jsonb) returns text language sql as $f$ select string_agg(distinct key, ' ' order by key) from jsonb_array_elements(p) x, jsonb_object_keys(x) key $f$;

-- ── R · los conteos del 14 y del 21-dic (anonimizados): salen las 21 de la spec §1.3 y ninguna otra ──
-- @@314D@@
select pg_temp.arma('r314');
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en, baja_por, baja_en) select gen_random_uuid(), 'r314', 'cocina', 'Vacío', 99, pg_temp.k('OW'), now(), pg_temp.k('OW'), now();
select pg_temp.carga314('r314', pg_temp.k('OW'), pg_temp.k('r314NO'), pg_temp.k('r314D'), pg_temp.hoy());
create function pg_temp.real(p_area text, p_dias int default 0) returns table (n int, clase text, para text, motivo text, puesto int, datos jsonb) language sql as $f$
  select substr(p.nombre, 10)::int, x->>'clase', x->>'para', x->>'para_motivo', (x->>'puesto')::int, x->'datos'
    from jsonb_array_elements(pg_temp.calc('r314', p_area, p_dias)->'dudas') x join public.inv_productos p on p.id = (x->>'producto_id')::uuid $f$;
create temp table _real on commit drop as select 'barra' as area, r.* from pg_temp.real('barra') r union all select 'cocina', r.* from pg_temp.real('cocina') r;
create function pg_temp.las(p_clase text, p_area text default null) returns text language sql as $f$ select string_agg(n::text, ' ' order by n) from _real where clase = p_clase and (p_area is null or area = p_area) $f$;
select pg_temp.r('R01 21 dudas: 10 de Barra y 11 de Cocina', (select count(*) = 21 and count(*) filter (where area = 'barra') = 10 from _real), (select string_agg(area || n || clase, ' ') from _real));
select pg_temp.r('R02 lugar sin número: esas 7', pg_temp.las('lugar_sin_numero') = '19 160 186 208 231 238 241', pg_temp.las('lugar_sin_numero'));
select pg_temp.r('R03 subió y no entró nada: esas 12', pg_temp.las('subio') = '1 6 11 17 18 20 42 104 108 183 190 197', pg_temp.las('subio'));
select pg_temp.r('R04 bajó a menos de un tercio: esas 2', pg_temp.las('bajo') = '166 176', pg_temp.las('bajo'));
select pg_temp.r('R05 la que se explica con una compra del mismo día y las 3 que nunca se compraron van solo a gerencia',
  (select string_agg(n || ':' || motivo, ' ' order by n) from _real where para = 'gerencia') = '6:mismo_dia 17:nunca_comprado 18:nunca_comprado 104:nunca_comprado');
select pg_temp.r('R06 la serie, con los importados que sirven', (select datos->'serie' from _real where n = 42) = jsonb_build_array(jsonb_build_array(pg_temp.hoy() - 20, 57), jsonb_build_array(pg_temp.hoy() - 14, 44), jsonb_build_array(pg_temp.hoy() - 7, 43)));
select pg_temp.r('R07 la compra de antes del conteo pasado se cita y no se suma', (select datos @> jsonb_build_object('entro', 0, 'compra_antes', jsonb_build_object('cantidad', 6, 'fecha', pg_temp.hoy() - 19, 'como', 'sin_confirmar')) from _real where n = 197));
select pg_temp.r('R08 orden: primero los lugares sin número; en cada grupo, por plata', (select bool_and(ok) from (select area, puesto = row_number() over (partition by area order by clase = 'lugar_sin_numero' desc,
     (case when clase = 'lugar_sin_numero' then (datos->>'habia')::numeric else abs((datos->>'quedo')::numeric - (datos->>'habia')::numeric - (datos->>'entro')::numeric) end)
       * case when n in (17, 18, 104, 208, 231, 241) then null else 100 + (n * 37) % 900 end desc nulls last, lpad(n::text, 3, '0')) as ok from _real) z), (select string_agg(area || puesto || ':' || n, ' ' order by area, puesto) from _real));
select pg_temp.r('R09 el salto del 14-dic (3 a 22) se habría visto ese mismo día, contra un importado', (select datos @> '{"habia": 3, "quedo": 22}' and para = 'jefe' from pg_temp.real('barra', 7) where n = 176 and clase = 'subio'));
create temp table _tab on commit drop as select a as area, pg_temp.dudas('r314', case a when 'barra' then 'JB' else 'JE' end, a) as v from unnest(array['barra', 'cocina']) a;
select pg_temp.r('R10 con la credencial de la tablet: 5 por área', (select bool_and(jsonb_array_length(v->'dudas') = 5) from _tab), (select string_agg(coalesce(v->>'error', 'ok'), ' ') from _tab));
select pg_temp.r('R11 lista blanca: solo esas claves', (select bool_and((select string_agg(k, ' ' order by k) from jsonb_object_keys(v) k) = 'anterior ceros disponible dudas fecha'
  and pg_temp.claves(v->'dudas') = 'cantidad causa clase compra_antes contestada_en contesto en_lugar entro habia huella id lugar lugar_id lugares nombre otro_producto producto_id quedo serie unidad') from _tab), (select string_agg(pg_temp.claves(v->'dudas'), ' / ') from _tab));
select pg_temp.r('R12 ni plata, ni costo, ni proveedor, ni cómo se supo la compra', (select bool_and(v::text !~* 'cost|crc|colon|₡|proveed|ficticio|precio|gerencia|foto|confirmar') from _tab));
select pg_temp.r('R13 el renglón de los que estaban en cero', (select (v->>'ceros')::int from _tab where area = 'cocina') = 18 and (select (v->>'ceros')::int from _tab where area = 'barra') = 1, (select string_agg(v->>'ceros', ' ') from _tab));

select pg_temp.r('R14 cada total dice cómo se reparte por lugar: los lugares suman el total, y primero va donde más cambió', (select bool_and(
     (select sum((l->>'cantidad')::numeric) from jsonb_array_elements(datos->'lugares') l) = (datos->>'quedo')::numeric
     and (select bool_and((select string_agg(k, ' ' order by k) from jsonb_object_keys(l) k) = 'cantidad id nombre' and l->>'nombre' ~ '^Lugar ') from jsonb_array_elements(datos->'lugares') l)) from _real where clase <> 'lugar_sin_numero')
  and (select count(*) > 0 from _real where jsonb_array_length(datos->'lugares') > 1));

-- ── M · margen de medida ──
select pg_temp.arma('m1');
select pg_temp.prod('m1', q, u, 'A'), pg_temp.compra('m1', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from (values ('b1', 'botella'), ('b2', 'botella'), ('g1', 'g'), ('g2', 'g'), ('g3', 'g'), ('u1', 'ud'), ('u2', 'ud'), ('u3', 'ud'), ('u4', 'ud')) x(q, u);
select pg_temp.antes('m1', 7, 'A', '{"b1": 10, "b2": 10, "g1": 1000, "g2": 1000, "g3": 10000, "u1": 10, "u2": 30, "u3": 30, "u4": 10}');
select pg_temp.env('m1', 'e1', 'A', '{"b1": 10.25, "b2": 10.5, "g1": 1100, "g2": 1101, "g3": 10500, "u1": 10.5, "u2": 32, "u3": 33, "u4": 11}');
select pg_temp.r('M01 cabe en el margen: no se pregunta; un poco más: sí', pg_temp.sale('m1') = 'b2:subio g2:subio u3:subio u4:subio', pg_temp.sale('m1'));
select pg_temp.r('M02 botellas: 1/8 por cada lugar leído', public._inv_margen_medida('botella', 100, 5) = 0.625 and public._inv_margen_medida('cubeta', 100, 1) = 0.25 and public._inv_margen_medida('paquete', 100, 9) = 5);

-- ── T · el total del producto, no el lugar ──
select pg_temp.arma('t1');
select pg_temp.prod('t1', q, 'botella', l), pg_temp.compra('t1', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from (values ('mueve', 'AB'), ('baja', 'A'), ('cero', 'A'), ('mudado', 'A'), ('perdido', 'A'), ('sinb', 'AB'), ('tercio', 'A'), ('entra', 'A')) x(q, l);
select pg_temp.antes('t1', 7, 'A', '{"mueve": 5, "baja": 10, "cero": 10, "mudado": 4, "perdido": 4, "sinb": 2, "tercio": 9, "entra": 9}'), pg_temp.antes('t1', 7, 'B', '{"mueve": 0}');
update public.inv_producto_lugar set activo = false, baja_en = now() - interval '3 days', baja_por = pg_temp.k('OW') where producto_id in (pg_temp.k('t1mudado'), pg_temp.k('t1perdido'));
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) values ('t1', pg_temp.k('t1B'), pg_temp.k('t1mudado'), 2, true, pg_temp.k('OW'), now() - interval '3 days');
select pg_temp.compra('t1', 'entra', 1, pg_temp.hora(3, '09:00'), 'recibido');
select pg_temp.env('t1', 'e1', 'A', '{"mueve": 0, "baja": 4, "cero": 0, "sinb": 2, "tercio": 3, "entra": 2}'), pg_temp.env('t1', 'e2', 'B', '{"mueve": 5, "mudado": 4, "sinb": 6}');
select pg_temp.r('T01 cambió de lugar: nada · bajó normal o a cero: nada · un tercio: sí · un tercio con compras: nada · el que se cayó del lugar: sí · sin número en B la vez pasada: nada', pg_temp.sale('t1') = 'perdido:lugar_sin_numero tercio:bajo', pg_temp.sale('t1'));

-- ── C · las compras (reglas C1 a C4) ──
select pg_temp.arma('c1');
select pg_temp.prod('c1', q, 'ud', 'A'), pg_temp.compra('c1', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from unnest(array['cubre', 'poco', 'antes', 'dia', 'fotodia', 'recidia', 'fotoantes', 'corregida']) q;
select pg_temp.antes('c1', 7, 'A', '{"cubre": 10, "poco": 10, "antes": 10, "dia": 10, "fotodia": 10, "recidia": 10, "fotoantes": 10, "corregida": 10}');
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, enviado_en, recibido_en) select pg_temp.k('c1hoy'), 'c1', 'cocina', pg_temp.k('c1A'), pg_temp.hoy(), pg_temp.k('c1NO'), pg_temp.k('c1D'), 'parcial', pg_temp.hora(0, '08:00'), pg_temp.hora(0, '08:00');
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select pg_temp.k('c1hoy'), pg_temp.k('c1' || q), 20 from unnest(array['cubre', 'poco', 'antes', 'dia', 'fotodia', 'recidia', 'fotoantes', 'corregida']) q;
select pg_temp.compra('c1', 'cubre', 10, pg_temp.hora(3, '09:00'), 'sin_confirmar'), pg_temp.compra('c1', 'poco', 4, pg_temp.hora(3, '09:00'), 'recibido'), pg_temp.compra('c1', 'antes', 10, pg_temp.hora(7, '08:30'), 'recibido'),
  pg_temp.compra('c1', 'dia', 10, pg_temp.hora(0, '07:00'), 'sin_confirmar'), pg_temp.compra('c1', 'fotodia', 10, pg_temp.hora(0, '17:00'), 'foto'), pg_temp.compra('c1', 'recidia', 10, pg_temp.hora(0, '09:00'), 'recibido'),
  pg_temp.compra('c1', 'fotoantes', 10, pg_temp.hora(0, '07:30'), 'foto'), pg_temp.compra('c1', 'corregida', 10, pg_temp.hora(0, '10:00'), 'recibido');
select pg_temp.r('C01 lo comprado en el período explica; si alcanza a medias, se pregunta; lo de antes del conteo pasado no suma; del mismo día sin hora cierta, a gerencia',
  pg_temp.sale('c1') = 'antes:subio corregida:subio dia:subio!mismo_dia fotodia:subio!mismo_dia poco:subio recidia:subio', pg_temp.sale('c1'));
-- una corrección a la tarde no corre la hora del conteo
update public.inv_conteo_envios set estado = 'reemplazado', reemplazado_por = pg_temp.k('c1hoy2') where id = pg_temp.k('c1hoy');
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, tipo, enviado_en, recibido_en) select pg_temp.k('c1hoy2'), 'c1', 'cocina', pg_temp.k('c1A'), pg_temp.hoy(), pg_temp.k('c1NO'), pg_temp.k('c1D'), 'parcial', pg_temp.hora(0, '18:00'), pg_temp.hora(0, '18:00');
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) select pg_temp.k('c1hoy2'), producto_id, cantidad from public.inv_conteo_lineas where envio_id = pg_temp.k('c1hoy');
select pg_temp.r('C02 vale la hora ORIGINAL del conteo, no la de la corrección', pg_temp.sale('c1') like '%corregida:subio%' and pg_temp.sale('c1') like '%recidia:subio%', pg_temp.sale('c1'));
select pg_temp.r('C03 lo que entró a medias va en los datos', pg_temp.de(pg_temp.dudas('c1'), 'poco') @> '{"habia": 10, "entro": 4, "quedo": 20}');

select pg_temp.arma('c2');
select pg_temp.prod('c2', q, 'ud', 'A'), pg_temp.compra('c2', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from unnest(array['foto', 'reci', 'nose', 'ambas']) q;
select pg_temp.antes('c2', 7, 'A', '{"foto": 10, "reci": 10, "nose": 10, "ambas": 10}'), pg_temp.env('c2', 'e1', 'A', '{"foto": 20, "reci": 20, "nose": 20, "ambas": 20}');
select pg_temp.compra('c2', 'foto', 48, pg_temp.hora(20, '09:00'), 'foto'), pg_temp.compra('c2', 'reci', 8, pg_temp.hora(9, '09:00'), 'recibido'), pg_temp.compra('c2', 'nose', 6, pg_temp.hora(12, '09:00'), 'sin_confirmar'),
  pg_temp.compra('c2', 'ambas', 5, pg_temp.hora(12, '09:00'), 'sin_confirmar'), pg_temp.compra('c2', 'ambas', 7, pg_temp.hora(9, '09:00'), 'foto');
create function pg_temp.citas(p jsonb) returns text language sql as $f$ select string_agg(replace(x->>'nombre', 'Prod ', '') || ':' || coalesce(x->'compra_antes'->>'cantidad', '-'), ' ' order by x->>'nombre') from jsonb_array_elements(p->'dudas') x $f$;
select pg_temp.r('C04 «¿Llegó después?» solo si no se sabe cuándo llegó: con foto de antes del conteo pasado, o con hora cierta, ya estaba y no se pregunta',
  pg_temp.citas(pg_temp.dudas('c2')) = 'ambas:5 foto:- nose:6 reci:-' and pg_temp.citas(pg_temp.ger('CO', 'c2')) = 'ambas:5 foto:- nose:6 reci:-', pg_temp.citas(pg_temp.dudas('c2')));

-- ── W · lo que no entra en la cuenta ──
select pg_temp.arma('w1');
select pg_temp.prod('w1', q, 'ud', 'A'), pg_temp.compra('w1', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from unnest(array['prueba', 'noinv', 'porconf', 'vieja', 'otrolocal', 'otrafoto', 'sufoto']) q;
select pg_temp.antes('w1', 7, 'A', '{"prueba": 10, "noinv": 10, "porconf": 10, "vieja": 10, "otrolocal": 10, "otrafoto": 10, "sufoto": 10}');
update public.inv_productos set inventariable = false where id = pg_temp.k('w1noinv');
select pg_temp.compra('w1', 'porconf', 10, pg_temp.hora(3, '09:00'), 'recibido', 10, 'a_confirmar'), pg_temp.compra('w1', 'vieja', 10, pg_temp.hora(3, '09:00'), 'recibido', 10, 'reemplazado'),
  pg_temp.compra('w1', 'otrolocal', 10, pg_temp.hora(3, '09:00'), 'recibido', 10, 'vigente', 'p314z'),
  pg_temp.compra('w1', 'otrafoto', 10, pg_temp.hora(5, '09:00'), 'sin_confirmar'), pg_temp.compra('w1', 'sufoto', 10, pg_temp.hora(5, '09:00'), 'sin_confirmar');
-- una foto de antes del conteo pasado: a ₡3 no es la de esa factura (la compra entró y explica); a ₡2, sí (ya estaba: no explica)
insert into public.documents (image_path, sha256, tipo, raw_json, estado, created_at)
  select 'x', 'w1' || m.producto_id, 'factura', jsonb_build_object('total', (c.total_comprobante + case when m.producto_id = pg_temp.k('w1sufoto') then 2 when c.total_comprobante::bigint % 2 = 0 then 3 else -3 end)::text), 'pendiente', pg_temp.hora(7, '08:30')
    from public.inv_movimientos m join public.fe_comprobantes c on c.id = m.fe_comprobante_id where m.producto_id in (pg_temp.k('w1otrafoto'), pg_temp.k('w1sufoto')) and m.cantidad = 10;
select pg_temp.env('w1', 'e1', 'A', '{"prueba": 10, "noinv": 20, "porconf": 20, "vieja": 20, "otrolocal": 20, "otrafoto": 20, "sufoto": 20}');
select pg_temp.r('W01 hay un envío de prueba después del bueno', pg_temp.env('w1', 'e2', 'A', '{"prueba": 99}', null, 'prueba')->>'tipo' = 'prueba');
select pg_temp.r('W02 no cuentan: el envío de prueba, el producto que no va en inventario, la compra que no está vigente, la de otro local ni la foto de otra factura',
  pg_temp.sale('w1') = 'otrolocal:subio porconf:subio sufoto:subio vieja:subio', pg_temp.sale('w1'));
-- un lugar dado de baja, con el producto todavía anotado ahí
select pg_temp.arma('w2'); select pg_temp.prod('w2', q, 'ud', 'A'), pg_temp.compra('w2', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from unnest(array['mudado', 'perdido', 'encero']) q;
select pg_temp.antes('w2', 7, 'A', '{"mudado": 5, "perdido": 5, "encero": 0}');
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en) values ('w2', pg_temp.k('w2B'), pg_temp.k('w2mudado'), 1, true, pg_temp.k('OW'), now() - interval '3 days');
update public.inv_lugares set baja_en = now() - interval '3 days', baja_por = pg_temp.k('OW') where id = pg_temp.k('w2A');
select pg_temp.env('w2', 'e1', 'B', '{"mudado": 5}');
select pg_temp.r('W03 en un lugar dado de baja no se cuenta: lo que se mudó no es duda y lo que se perdió pregunta qué pasó', pg_temp.sale('w2') = 'perdido:lugar_sin_numero' and pg_temp.de(pg_temp.dudas('w2'), 'perdido')->'en_lugar' = 'false'
  and pg_temp.calc('w2')->>'ceros' = '0', pg_temp.sale('w2'));
-- importados: dos del mismo lugar y día, y la hora que no es del conteo
select pg_temp.arma('w3'); select pg_temp.prod('w3', q, 'ud', 'A'), pg_temp.compra('w3', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from unnest(array['dosveces', 'eldia']) q;
select pg_temp.antes('w3', 7, 'A', '{"dosveces": 10, "eldia": 1}', 'importado', '12:00');
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, tipo, estado, origen, origen_id, enviado_en, recibido_en)
  select pg_temp.k('w3otro'), 'w3', 'cocina', pg_temp.k('w3A'), pg_temp.hoy() - 7, 'completo', 'reemplazado', 'importado', 'w3otro', pg_temp.hora(7, '13:00'), pg_temp.hora(7, '13:00');
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) values (pg_temp.k('w3otro'), pg_temp.k('w3dosveces'), 20), (pg_temp.k('w3otro'), pg_temp.k('w3eldia'), 10);
update public.inv_producto_lugar set en = now() - interval '4 days' where location_id = 'w3';
select pg_temp.compra('w3', 'eldia', 10, pg_temp.hora(7, '10:00'), 'recibido'), pg_temp.env('w3', 'e1', 'A', '{"dosveces": 20, "eldia": 20}');
select pg_temp.r('W04 de dos importados del mismo día vale el último, y su hora no es la del conteo: lo que llegó ese día suma', pg_temp.sale('w3') = '', pg_temp.sale('w3'));
-- una compra posterior al conteo no hace «comprado» a lo que ese día nunca se había comprado
select pg_temp.arma('w5'); select pg_temp.prod('w5', 'a', 'ud', 'A'), pg_temp.antes('w5', 14, 'A', '{"a": 10}'), pg_temp.antes('w5', 7, 'A', '{"a": 20}'), pg_temp.compra('w5', 'a', 5, pg_temp.hora(2, '09:00'), 'recibido');
select pg_temp.r('W05 comprado por primera vez DESPUÉS del conteo: ese día nunca se había comprado, va a gerencia', pg_temp.calc('w5', 'cocina', 7)->'dudas'->0->>'para_motivo' = 'nunca_comprado', pg_temp.calc('w5', 'cocina', 7)::text);

-- ── I · contra qué conteo ──
select pg_temp.arma('i1');
select pg_temp.prod('i1', q, 'ud', l), pg_temp.compra('i1', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from (values ('entero', 'A'), ('medio', 'AB'), ('nuevo', 'A')) x(q, l);
select pg_temp.antes('i1', 7, 'A', '{"entero": 10, "medio": 10}', 'importado'), pg_temp.antes('i1', 7, 'B', '{}', 'importado');
-- como en la realidad: los lugares se armaron después de los conteos importados
update public.inv_producto_lugar set en = now() - interval '4 days' where location_id = 'i1';
select pg_temp.env('i1', 'e1', 'A', '{"entero": 20, "medio": 10, "nuevo": 5}'), pg_temp.env('i1', 'e2', 'B', '{"medio": 10}');
select pg_temp.r('I01 un importado sirve solo si trae todos los lugares; sin conteo anterior no hay duda', pg_temp.sale('i1') = 'entero:subio', pg_temp.sale('i1'));
select pg_temp.arma('i2'), pg_temp.arma('i3');
select pg_temp.prod(x, 'a', 'ud', 'A'), pg_temp.compra(x, 'a', 1, pg_temp.hora(40, '09:00'), 'recibido'), pg_temp.antes(x, d, 'A', '{"a": 10}'), pg_temp.env(x, 'e1', 'A', '{"a": 20}') from (values ('i2', 22), ('i3', 21)) v(x, d);
select pg_temp.r('I02 más de 21 días: no se compara', pg_temp.sale('i2') = '' and pg_temp.sale('i3') = 'a:subio' and pg_temp.calc('i2') @> '{"anterior": null, "ceros": 0}');
update public.inv_productos set activo = false where id = pg_temp.k('i3a');
select pg_temp.r('I03 un producto dado de baja no se pregunta', pg_temp.sale('i3') = '');

-- ── Q · quien cuenta confirma «Sí, son N»: la duda sale igual ──
select pg_temp.arma('q1'); select pg_temp.prod('q1', 'a', 'botella', 'A'), pg_temp.compra('q1', 'a', 1, pg_temp.hora(40, '09:00'), 'recibido'), pg_temp.antes('q1', 7, 'A', '{"a": 3}');
select pg_temp.env('q1', 'e1', 'A', '{"a": 22}', null, 'completo', true);
select pg_temp.r('Q01 estaba fuera de banda y confirmado por quien contó', (select fuera_banda and fuera_confirmado from public.inv_conteo_lineas where envio_id = pg_temp.k('q1e1')));
select pg_temp.r('Q02 la duda sale igual', pg_temp.sale('q1') = 'a:subio' and pg_temp.de(pg_temp.dudas('q1'), 'a')->>'causa' is null, pg_temp.sale('q1'));

-- ── N · lugar sin número ──
select pg_temp.arma('n1');
select pg_temp.prod('n1', q, 'botella', 'AB') from unnest(array['falta', 'noesta', 'cero', 'encero']) q;
select pg_temp.antes('n1', 7, 'A', '{"falta": 4, "noesta": 4, "cero": 4, "encero": 0}'), pg_temp.antes('n1', 7, 'B', '{"falta": 10, "noesta": 10, "cero": 10, "encero": 0}');
select pg_temp.env('n1', 'e1', 'B', '{"falta": 10, "noesta": 10, "cero": 10}'), pg_temp.env('n1', 'e2', 'A', '{"cero": 0}', array['noesta']);
select pg_temp.r('N01 sin número: sí · «no está acá» o cero: no · el que estaba en cero, solo en el renglón', pg_temp.sale('n1') = 'falta:lugar_sin_numero' and pg_temp.calc('n1')->>'ceros' = '1', pg_temp.sale('n1') || ' ' || (pg_temp.calc('n1')->>'ceros'));
select pg_temp.r('N02 dice el lugar, cuánto había ahí y que se puede contar', pg_temp.de(pg_temp.dudas('n1'), 'falta') @> jsonb_build_object('lugar', 'Lugar A', 'lugar_id', pg_temp.k('n1A'), 'habia', 4, 'en_lugar', true, 'clase', 'lugar_sin_numero'));

-- ── B · áreas ──
select pg_temp.arma('b1');
select pg_temp.prod('b1', 'coc', 'ud', 'A'), pg_temp.prod('b1', 'bar', 'ud', 'C'), pg_temp.prod('b1', 'dos', 'ud', 'AC'), pg_temp.prod('b1', 'dosf', 'ud', 'AC');
select pg_temp.compra('b1', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from unnest(array['coc', 'bar', 'dos', 'dosf']) q;
select pg_temp.antes('b1', 7, 'A', '{"coc": 5, "dos": 5, "dosf": 5}'), pg_temp.antes('b1', 7, 'C', '{"bar": 5, "dos": 5, "dosf": 5}');
select pg_temp.env('b1', 'e1', 'A', '{"coc": 9, "dos": 9, "dosf": 5}'), pg_temp.env('b1', 'e2', 'C', '{"bar": 9, "dos": 9}');
select pg_temp.r('B01 cada área lo suyo; la de dos áreas, una sola vez y a gerencia; el lugar sin número, a su área',
  pg_temp.sale('b1', 'cocina') = 'coc:subio' and pg_temp.sale('b1', 'barra') = 'bar:subio dos:subio!dos_areas dosf:lugar_sin_numero', pg_temp.sale('b1', 'cocina') || ' / ' || pg_temp.sale('b1', 'barra'));
select pg_temp.r('B02 el jefe de Barra no ve la de dos áreas ni las de Cocina', (select string_agg(x->>'nombre', ' ' order by x->>'nombre') from jsonb_array_elements(pg_temp.dudas('b1', 'JB', 'barra')->'dudas') x) = 'Prod bar Prod dosf');

-- ── P · quién puede, desde la tablet ──
select pg_temp.r('P01 solo el jefe de esa área: quien cuenta, el jefe de la otra y nadie elegido, 42501', pg_temp.err(pg_temp.dudas('b1', 'NO')) = '42501' and pg_temp.err(pg_temp.dudas('b1', 'JB')) = '42501' and pg_temp.err(pg_temp.dudas('b1', 'XX')) = '42501' and pg_temp.dudas('b1') ? 'dudas');
select pg_temp.r('P02 aparato desconocido, o de otra área: 42501', pg_temp.err(pg_temp.dudas('b1', 'JE', 'cocina', repeat('q', 40))) = '42501' and pg_temp.err(pg_temp.dudas('b1', 'JE', 'cocina', pg_temp.cred('b1-2'))) = '42501');
select pg_temp.r('P03 contesta solo el jefe de esa área y de ese local', pg_temp.err(pg_temp.resp('b1', pg_temp.de(pg_temp.dudas('b1'), 'coc'), 'no_se', null, null, 'NO')) = '42501'
  and pg_temp.err(pg_temp.resp('b1', pg_temp.de(pg_temp.dudas('b1', 'JB', 'barra'), 'bar'), 'no_se')) = '22023' and pg_temp.err(pg_temp.resp('n1', pg_temp.de(pg_temp.dudas('b1'), 'coc'), 'no_se')) = '22023');
select pg_temp.r('P04 la que va solo a gerencia no se contesta desde la tablet', pg_temp.err(pg_temp.resp('b1', jsonb_build_object('id', (pg_temp.fila('b1', 'dos')).id, 'huella', (pg_temp.fila('b1', 'dos')).huella), 'no_se', null, null, 'JB', null, 'barra')) = '22023');
update public.inv_jefes_area set vigente = false, baja_por = pg_temp.k('OW'), baja_en = now() where employee_id = pg_temp.k('n1JE');
select pg_temp.r('P05 un jefe dado de baja no ve ni contesta', pg_temp.err(pg_temp.dudas('n1')) = '42501');
select pg_temp.r('P06 una fecha que ya no se cierra no se mira', pg_temp.dudas('b1', 'JE', 'cocina', null, pg_temp.hoy() - 7) = '{"disponible": false}');

-- ── S · contestar es una nota ──
create function pg_temp.numeros() returns text language sql as $f$ select md5(concat(
  (select string_agg(l::text, '' order by l.envio_id, l.producto_id) from public.inv_conteo_lineas l), (select string_agg(e::text, '' order by e.id) from public.inv_conteo_envios e),
  (select string_agg(x::text, '' order by x.envio_id, x.producto_id) from public.inv_conteo_no_esta x), (select string_agg(m::text, '' order by m.id) from public.inv_movimientos m),
  (select string_agg(p::text, '' order by p.id) from public.inv_productos p), (select string_agg(pl::text, '' order by pl.id) from public.inv_producto_lugar pl), (select count(*) from public.cash_movements))) $f$;
select pg_temp.arma('s1');
select pg_temp.prod('s1', q, 'ud', 'A', c), pg_temp.compra('s1', q, 1, pg_temp.hora(40, '09:00'), 'recibido', c) from (values ('a', 90), ('b', 80), ('c', 70), ('d', 60), ('e', 50), ('f', 40), ('g', 30)) v(q, c);
select pg_temp.antes('s1', 7, 'A', '{"a": 43, "b": 43, "c": 43, "d": 60, "e": 43, "f": 43, "g": 43}');
select pg_temp.env('s1', 'e1', 'A', '{"a": 65, "b": 65, "c": 65, "d": 3, "e": 65, "f": 65, "g": 65}');
select pg_temp.prod('s1', 'bar', 'ud', 'C');
create temp table _s on commit drop as select pg_temp.numeros() as antes, pg_temp.dudas('s1') as v;
select pg_temp.r('S01 hasta 5, por plata', (select string_agg(x->>'nombre', '' order by o) from _s, jsonb_array_elements(v->'dudas') with ordinality t(x, o)) = 'Prod dProd aProd bProd cProd e', (select v::text from _s));
select pg_temp.r('S02 las que le salieron al jefe quedan marcadas; las demás no', (select string_agg(right(p.nombre, 1), '' order by p.nombre) from public.inv_conteo_dudas d join public.inv_productos p on p.id = d.producto_id where d.location_id = 's1' and d.vista_en is not null) = 'abcde'
  and (select count(*) = 7 from public.inv_conteo_dudas where location_id = 's1'));
select pg_temp.r('S03 contesta: queda quién, con qué aparato y cuándo', pg_temp.resp('s1', pg_temp.de(v, 'a'), 'llego') = '{"ok": true, "repetida": false}' and (pg_temp.fila('s1', 'a')).estado = 'contestada'
  and (pg_temp.fila('s1', 'a')).contesto_empleado = pg_temp.k('s1JE') and (pg_temp.fila('s1', 'a')).contesto_aparato = pg_temp.k('s1D')) from _s;
select pg_temp.r('S04 repetida igual: una sola, sin historia', pg_temp.resp('s1', pg_temp.de(v, 'a'), 'llego') = '{"ok": true, "repetida": true}' and (pg_temp.fila('s1', 'a')).historia = '[]') from _s;
select pg_temp.r('S05 distinta: queda la nueva, y la vieja en la historia', pg_temp.resp('s1', pg_temp.de(v, 'a'), 'antes_mal') @> '{"ok": true}' and (pg_temp.fila('s1', 'a')).causa = 'antes_mal' and (pg_temp.fila('s1', 'a')).historia @> '[{"causa": "llego", "habia": 43, "quedo": 65}]' and jsonb_array_length((pg_temp.fila('s1', 'a')).historia) = 1) from _s;
select pg_temp.r('S06 «se rompió o se tiró» pide cuánto, y solo si bajó', pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'd'), 'se_rompio')) = '22023' and pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'd'), 'se_rompio', 0)) = '22023' and pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'b'), 'se_rompio', 2)) = '22023'
  and pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'd'), 'llego')) = '22023' and pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'b'), 'cualquiera')) = '22023' and pg_temp.resp('s1', pg_temp.de(v, 'd'), 'se_rompio', 12.50) @> '{"ok": true}' and (pg_temp.fila('s1', 'd')).cantidad = 12.5) from _s;
select pg_temp.r('S07 «es otro producto»: de su área y de su local, nunca él mismo', pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'b'), 'otro_producto')) = '22023' and pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'b'), 'otro_producto', null, pg_temp.k('s1b'))) = '22023'
  and pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'b'), 'otro_producto', null, pg_temp.k('b1coc'))) = '22023' and pg_temp.err(pg_temp.resp('s1', pg_temp.de(v, 'b'), 'otro_producto', null, pg_temp.k('s1bar'))) = '22023'
  and pg_temp.resp('s1', pg_temp.de(v, 'b'), 'otro_producto', null, pg_temp.k('s1g')) @> '{"ok": true}' and pg_temp.de(pg_temp.dudas('s1'), 'b')->>'otro_producto' = 'Prod g') from _s;
select pg_temp.r('S08 contestar no cambia ningún número: conteos, «no está», compras, productos, lugares ni caja', pg_temp.numeros() = antes) from _s;
select pg_temp.r('S09 mirar de nuevo no duplica y trae lo contestado', (select count(*) = 7 from public.inv_conteo_dudas where location_id = 's1') and pg_temp.de(pg_temp.dudas('s1'), 'a') @> '{"causa": "antes_mal", "contesto": "Jefa F."}' and pg_temp.de(pg_temp.dudas('s1'), 'd')->'cantidad' = '12.5');

-- ── Z · recontar ──
select pg_temp.env('s1', 'e2', 'A', '{"c": 45}');
select pg_temp.r('Z01 recontar hace desaparecer la duda que cerraba, y entra la siguiente', (select string_agg(right(x->>'nombre', 1), '' order by o) from jsonb_array_elements(pg_temp.dudas('s1')->'dudas') with ordinality t(x, o)) = 'dabef');
select pg_temp.r('Z02 queda «se recontó: de 65 a 45»', (pg_temp.fila('s1', 'c')).estado = 'resuelta' and (pg_temp.fila('s1', 'c')).resuelta_como = 'reconteo' and (pg_temp.fila('s1', 'c')).datos->'quedo' = '65' and (pg_temp.fila('s1', 'c')).resuelta_datos = '{"quedo": 45}', (pg_temp.fila('s1', 'c'))::text);
select pg_temp.r('Z09 contestar una que ya se resolvió: va a la historia y sigue resuelta', pg_temp.resp('s1', pg_temp.de(v, 'c'), 'no_se') = '{"ok": false, "motivo": "cambio"}' and (pg_temp.fila('s1', 'c')).estado = 'resuelta' and (pg_temp.fila('s1', 'c')).causa is null
  and (pg_temp.fila('s1', 'c')).historia @> '[{"causa": "no_se", "tarde": true}]' and (pg_temp.fila('s1', 'c')).huella = pg_temp.de(v, 'c')->>'huella') from _s;
select pg_temp.env('s1', 'e3', 'A', '{"e": 65}'), pg_temp.resp('s1', pg_temp.de(pg_temp.dudas('s1'), 'e'), 'no_se'), pg_temp.env('s1', 'e4', 'A', '{"e": 65}');
select pg_temp.r('Z03 recontar el mismo número conserva la respuesta', pg_temp.de(pg_temp.dudas('s1'), 'e')->>'causa' = 'no_se');
create temp table _z on commit drop as select pg_temp.de(pg_temp.dudas('s1'), 'e') as v;
select pg_temp.env('s1', 'e5', 'A', '{"e": 70}');
select pg_temp.r('Z04 si cambió de número, se vuelve a preguntar y la respuesta vieja queda en la historia', pg_temp.de(pg_temp.dudas('s1'), 'e') @> '{"causa": null, "quedo": 70}' and (pg_temp.fila('s1', 'e')).historia @> '[{"causa": "no_se", "quedo": 65}]' and (pg_temp.fila('s1', 'e')).estado = 'abierta');
select pg_temp.r('Z05 una respuesta que salió tarde, sobre el número viejo, no se aplica y no se pierde', pg_temp.resp('s1', v, 'llego') = '{"ok": false, "motivo": "cambio"}' and pg_temp.resp('s1', v, 'llego') @> '{"ok": false}'
  and (pg_temp.fila('s1', 'e')).causa is null and (select count(*) = 1 from jsonb_array_elements((pg_temp.fila('s1', 'e')).historia) h where h->>'causa' = 'llego' and h->>'tarde' = 'true')) from _z;
select pg_temp.env('s1', 'e6', 'A', '{"c": 65}');
select pg_temp.r('Z06 si vuelve al número de antes, vuelve a salir', pg_temp.dudas('s1') ? 'dudas' and (pg_temp.fila('s1', 'c')).estado = 'abierta' and (pg_temp.fila('s1', 'c')).resuelta_en is null);
update public.inv_conteo_dudas set creada_en = creada_en - interval '1 hour' where location_id = 's1';
select pg_temp.compra('s1', 'f', 30, pg_temp.hora(2, '09:00'), 'recibido'); update public.inv_productos set activo = false where id = pg_temp.k('s1b');
select pg_temp.r('Z07 una compra cargada después la cierra; un producto dado de baja la anula, con su respuesta', pg_temp.dudas('s1') ? 'dudas' and (pg_temp.fila('s1', 'f')).resuelta_como = 'compra' and (pg_temp.fila('s1', 'b')).estado = 'anulada' and (pg_temp.fila('s1', 'b')).causa = 'otro_producto', (pg_temp.fila('s1', 'f'))::text);
select pg_temp.arma('z1'); select pg_temp.prod('z1', x, 'ud', 'A') from unnest(array['a', 'b', 'c', 'd', 'e', 'f', 'g']) x; select pg_temp.antes('z1', 7, 'A', '{"a": 5, "b": 5, "c": 5, "d": 5, "e": 5, "f": 5, "g": 5}'), pg_temp.dudas('z1');
select pg_temp.env('z1', 'e1', 'A', '{"a": 5, "b": 5, "c": 5, "d": 5, "e": 5, "f": 5, "g": 5}'), pg_temp.dudas('z1');
select pg_temp.r('Z08 abrir «Cerrar» antes de terminar de contar no deja basura: solo quedan las que se vieron', (select string_agg(right(p.nombre, 1) || d.estado, ' ' order by p.nombre) from public.inv_conteo_dudas d join public.inv_productos p on p.id = d.producto_id where d.location_id = 'z1') = 'aresuelta bresuelta cresuelta dresuelta eresuelta');

-- contestó sin señal; mientras, entró la factura del mismo día y la duda pasó a gerencia: la respuesta no se pierde ni se aplica, y gerencia la lee
select pg_temp.arma('y1'); select pg_temp.prod('y1', q, 'ud', 'A'), pg_temp.compra('y1', q, 1, pg_temp.hora(40, '09:00'), 'recibido') from unnest(array['a', 'b']) q; select pg_temp.antes('y1', 7, 'A', '{"a": 10}'), pg_temp.env('y1', 'e1', 'A', '{"a": 20}');
create temp table _y on commit drop as select pg_temp.de(pg_temp.dudas('y1'), 'a') as v;
select pg_temp.compra('y1', 'a', 10, pg_temp.hora(0, '07:00'), 'sin_confirmar');
select pg_temp.r('Y01 pasa a gerencia y ya no le sale al jefe', jsonb_array_length(pg_temp.dudas('y1')->'dudas') = 0 and (pg_temp.fila('y1', 'a')).para = 'gerencia' and (pg_temp.fila('y1', 'a')).para_motivo = 'mismo_dia' and (pg_temp.fila('y1', 'a')).vista_en is not null);
select pg_temp.r('Y02 la respuesta que venía en camino queda en la historia, una sola vez, y no se aplica', pg_temp.resp('y1', v, 'otro_producto', null, pg_temp.k('y1b')) = '{"ok": false, "motivo": "cambio"}' and pg_temp.resp('y1', v, 'otro_producto', null, pg_temp.k('y1b')) @> '{"ok": false}'
  and (pg_temp.fila('y1', 'a')).causa is null and (pg_temp.fila('y1', 'a')).estado = 'abierta' and jsonb_array_length((pg_temp.fila('y1', 'a')).historia) = 1, (pg_temp.fila('y1', 'a'))::text) from _y;
select pg_temp.r('Y03 gerencia lee lo que había contestado, con quién y cuándo', (pg_temp.de(pg_temp.ger('CO', 'y1'), 'a')->'previa') @> '{"causa": "otro_producto", "otro_producto": "Prod b", "contesto": "Jefa Ficticia"}' and (pg_temp.de(pg_temp.ger('CO', 'y1'), 'a')->'previa'->>'en') is not null
  and pg_temp.de(pg_temp.ger('CO', 's1'), 'e')->'previa'->>'causa' = 'llego' and pg_temp.de(pg_temp.ger('CO', 's1'), 'a')->'previa' = 'null', pg_temp.ger('CO', 'y1')::text);
-- las dudas nuevas toman los lugares por id, como el cierre (307): acá la que va primero por plata está en el lugar de id más alto
create function pg_temp.orden() returns boolean language plpgsql as $f$ declare v boolean; begin
  delete from public.inv_conteo_dudas where location_id = 'o1'; perform pg_temp.dudas('o1');
  select count(*) = 2 and array_agg(lugar_id order by ctid) = array_agg(lugar_id order by lugar_id) and (array_agg(lugar_id order by puesto))[1] = greatest(pg_temp.k('o1A'), pg_temp.k('o1B')) into v from public.inv_conteo_dudas where location_id = 'o1';
  return v; end $f$;
select pg_temp.arma('o1'); select pg_temp.prod('o1', l, 'ud', l, case when pg_temp.k('o1' || l) = greatest(pg_temp.k('o1A'), pg_temp.k('o1B')) then 100 else 1 end), pg_temp.antes('o1', 7, l, jsonb_build_object(l, 5)) from unnest(array['A', 'B']) l;
select pg_temp.r('Y04 guardar toma los lugares en el orden del cierre, no en el de la lista (si no, se traban)', pg_temp.orden());

-- ── E · el cierre no depende de las dudas ──
create function pg_temp.cerrar(p text, p_id text, p_area text default 'cocina', p_quien text default 'JE') returns jsonb language sql as $f$ select pg_temp.como(null, format('public.inv_aparato_cierre_cerrar(%L, %L, %L, %L, %L, true)', pg_temp.cred(p), p_area, pg_temp.k(p || p_quien), pg_temp.k(p || p_id),
  pg_temp.como(null, format('public.inv_aparato_cierre_ver(%L, %L)', pg_temp.cred(p), p_area))->>'huella')) $f$;
select pg_temp.r('E01 cierra con dudas sin contestar, y las dudas quedan', pg_temp.cerrar('b1', 'z1') ? 'cierre' and (pg_temp.fila('b1', 'coc')).estado = 'abierta');
select pg_temp.r('E02 una respuesta que sale después del cierre se guarda, una sola vez', pg_temp.resp('b1', d, 'llego') @> '{"repetida": false}' and pg_temp.resp('b1', d, 'llego') @> '{"repetida": true}' and (select reabierto_en is null from public.inv_conteo_cierres where id = pg_temp.k('b1z1')))
  from (select jsonb_build_object('id', (pg_temp.fila('b1', 'coc')).id, 'huella', (pg_temp.fila('b1', 'coc')).huella) d) z;
create function pg_temp.rota() returns boolean language plpgsql as $f$ declare v boolean; begin
  begin create or replace function public._inv_dudas_calcular(p_local text, p_area text, p_fecha date) returns jsonb language plpgsql stable as $x$ begin raise exception 'roto'; end $x$;
    v := pg_temp.dudas('s1') ? 'error' and pg_temp.cerrar('s1', 'z1') ? 'cierre'; raise exception 'X';
  exception when others then if sqlerrm <> 'X' then raise; end if; end; return v; end $f$;
select pg_temp.r('E03 si el cálculo falla, el conteo cierra igual', pg_temp.rota());

-- ── G · gerencia ──
select pg_temp.r('G01 dueño, contador y manager de ese local; el resto 42501', (select bool_and(pg_temp.ger(x, 's1') ? 'dudas') from unnest(array['OW', 'CO', 'MA']) x) and (select bool_and(pg_temp.err(pg_temp.ger(x, 's1')) = '42501') from unnest(array['MB', 'SA', 'IN']) x)
  and pg_temp.err(pg_temp.como(null, format('public.inv_conteo_dudas(%L, %L, %L)', 's1', 'cocina', pg_temp.hoy()))) = '42501');
select pg_temp.r('G02 las que ve el jefe y las demás, con la respuesta y quién contestó', pg_temp.de(pg_temp.ger('CO', 's1'), 'a') @> '{"causa": "antes_mal", "contesto": "Jefa Ficticia", "estado": "contestada", "vista": true, "antes_dijo": 1}' and jsonb_array_length(pg_temp.ger('CO', 's1')->'dudas') = 7);
select pg_temp.r('G03 lo resuelto, al final', (select count(*) > 3 and bool_and((x->>'estado' in ('resuelta', 'anulada')) = (o > (select count(*) from public.inv_conteo_dudas where location_id = 's1' and estado in ('abierta', 'contestada')))) from jsonb_array_elements(pg_temp.ger('CO', 's1')->'dudas') with ordinality t(x, o)));
select pg_temp.arma('g1'); select pg_temp.prod('g1', 'a', 'ud', 'A'), pg_temp.compra('g1', 'a', 1, pg_temp.hora(40, '09:00'), 'recibido'), pg_temp.antes('g1', 7, 'A', '{"a": 5}'), pg_temp.env('g1', 'e1', 'A', '{"a": 9}');
delete from public.inv_jefes_area where location_id = 'g1';
select pg_temp.r('G04 área sin jefe: gerencia las ve igual, y leer no guarda nada', pg_temp.de(pg_temp.ger('MA', 'g1'), 'a') @> '{"estado": "abierta", "vista": false}' and not exists (select 1 from public.inv_conteo_dudas where location_id = 'g1'));
select pg_temp.r('G05 sin plata ni proveedor', pg_temp.claves(pg_temp.ger('OW', 'r314', 'barra')->'dudas') = 'ahora antes_dijo cantidad causa clase compra_antes contestada_en contesto entro estado fecha_a habia id lugar nombre otro_producto para para_motivo previa quedo resuelta_como serie unidad vista'
  and pg_temp.ger('OW', 'r314', 'barra')::text !~* 'cost|crc|₡|proveed', pg_temp.claves(pg_temp.ger('OW', 'r314', 'barra')->'dudas'));
update public.inv_conteo_areas set cierre_desde = pg_temp.hoy() + 1 where location_id = 'g1';
select pg_temp.r('G06 un conteo de antes de que cierre el jefe: no aplica', pg_temp.ger('MA', 'g1') = '{"aplica": false, "dudas": []}');
insert into public.inv_conteo_cierres (id, location_id, area, fecha_conteo, n, tipo, tardio, empleado_id, dispositivo_id, resumen) values (pg_temp.k('b1z9'), 'b1', 'barra', pg_temp.hoy() + 7, 1, 'completo', false, pg_temp.k('b1JB'), pg_temp.k('b1D'), '{}');
select pg_temp.r('G07 con el conteo siguiente cerrado, la que quedó abierta es «sin respuesta»', pg_temp.de(pg_temp.ger('CO', 'b1', 'barra'), 'bar')->>'estado' = 'sin_respuesta');

-- ── A · permisos de la base ──
select pg_temp.r('A01 la tabla no se lee ni se escribe directo', (select bool_and(not has_table_privilege(r, 'public.inv_conteo_dudas', p)) from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p) and (select relrowsecurity from pg_class where oid = 'public.inv_conteo_dudas'::regclass));
select pg_temp.r('A02 quién ejecuta qué', (select string_agg(p.proname || ':' || concat(case when has_function_privilege('anon', p.oid, 'execute') then 'a' end, case when has_function_privilege('authenticated', p.oid, 'execute') then 'u' end, case when has_function_privilege('service_role', p.oid, 'execute') then 's' end), ' ' order by p.proname collate "C")
     from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid::regprocedure::text not in (select f from _antes314))
  = '_inv_duda_respuesta: _inv_dudas_calcular: _inv_dudas_guardar: _inv_dudas_jefe: _inv_margen_medida: inv_aparato_duda_responder:au inv_aparato_dudas:au inv_conteo_dudas:u');
select pg_temp.r('A03 todas con search_path fijo; las que leen tablas, security definer', (select bool_and(p.proconfig::text like '%search_path=public, pg_temp%' and (p.prosecdef or p.proname in ('_inv_margen_medida', '_inv_duda_respuesta'))) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.oid::regprocedure::text not in (select f from _antes314)));
select pg_temp.r('A04 la tabla no tiene ninguna columna de plata ni de proveedor', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_conteo_dudas' and column_name ~* 'cost|crc|colon|monto|proveed|precio'));
select pg_temp.r('A05 ninguna función de antes cambió', not exists (select f, h, acl from _antes314 where f !~ '_inv_conteo_fecha' except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace));

-- ── Mutaciones: cada chequeo se cumple con la 314 y deja de cumplirse sin esa línea ──
create temp table _m314 (mut text, cae boolean) on commit drop;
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
  insert into _m314 values (p_nombre || case when v_antes is not true then ' (el chequeo no se cumple sin mutar)' when v_e like 'MUT:%' then '' else ' (' || left(v_e, 120) || ')' end, coalesce(v_antes and v_e = 'MUT:cae', false));
end $f$;
create function pg_temp.fc() returns text language sql as $f$ select '_inv_dudas_calcular(text,text,date)' $f$;
create function pg_temp.fr() returns text language sql as $f$ select 'public.inv_aparato_duda_responder(text,text,uuid,uuid,text,text,numeric,uuid)' $f$;
create function pg_temp.pasa_a_gerencia() returns boolean language plpgsql as $f$ begin
  perform pg_temp.arma('y2'), pg_temp.prod('y2', 'a', 'ud', 'A'), pg_temp.compra('y2', 'a', 1, pg_temp.hora(40, '09:00'), 'recibido'), pg_temp.antes('y2', 7, 'A', '{"a": 10}');
  perform pg_temp.env('y2', 'e1', 'A', '{"a": 20}'); perform pg_temp.dudas('y2'); perform pg_temp.compra('y2', 'a', 10, pg_temp.hora(0, '07:00'), 'sin_confirmar'); perform pg_temp.dudas('y2');
  return (pg_temp.fila('y2', 'a')).para = 'gerencia'; end $f$;
create function pg_temp.cuantas(p_clase text) returns bigint language sql as $f$ select count(*) from unnest(array['barra', 'cocina']) a, lateral pg_temp.real(a) r where r.clase = p_clase $f$;
create function pg_temp.sin_costo() returns boolean language plpgsql as $f$ begin perform pg_temp.dudas('r314', 'JB', 'barra'); return not exists (select 1 from public.inv_conteo_dudas where datos::text ~ 'costo'); end $f$;
select pg_temp.mutar('X01 sin margen: 24 subidas y no 12', pg_temp.fc(), 'cta.habia + cta.entro + cta.margen then', 'cta.habia + cta.entro then', $$pg_temp.cuantas('subio') = 12$$);
select pg_temp.mutar('X02 mira el lugar y no el total: la botella que cambió de lugar da duda', pg_temp.fc(), 'case when cta.quedo > cta.habia + cta.entro + cta.margen', 'case when exists (select 1 from lug where lug.producto_id = cta.id and lug.b > lug.a + cta.margen)', $$pg_temp.sale('t1') !~ 'mueve'$$);
select pg_temp.mutar('X03 suma la compra «sin confirmar» del día del conteo', pg_temp.fc(), $$ and not (com.como = 'sin_confirmar' and com.dia = p_fecha)$$, '', $$pg_temp.sale('c1') ~ ' dia:subio!mismo_dia'$$);
select pg_temp.mutar('X04 acepta un importado sin todos los lugares', pg_temp.fc(), 'not a.importado or coalesce(b.lugares, ''{}'') <@ a.lugares as sirve', 'true as sirve', $$pg_temp.sale('i1') = 'entero:subio'$$);
select pg_temp.mutar('X05 devuelve el costo a la tablet', 'public.inv_aparato_dudas(text,text,uuid,date)', $$'causa', q.causa,$$, $$'causa', q.causa, 'costo', p.costo_manual,$$, $$pg_temp.claves(pg_temp.dudas('b1')->'dudas') !~ 'costo'$$);
select pg_temp.mutar('X06 la foto guardada lleva plata', pg_temp.fc(), $$'entro', trim_scale(cta.entro),$$, $$'entro', trim_scale(cta.entro), 'costo_crc', cta.costo_manual,$$, $$pg_temp.sin_costo()$$);
select pg_temp.mutar('X07 un producto de la otra área', pg_temp.fc(), $$then p_area = 'barra' else cta.del_area end$$, $$then p_area = 'barra' else true end$$, $$pg_temp.sale('b1', 'cocina') = 'coc:subio'$$);
select pg_temp.mutar('X08 una nota cambia un número', pg_temp.fr(), 'return jsonb_build_object(''ok'', true, ''repetida'', false);', 'update public.inv_conteo_lineas l set cantidad = 1 from public.inv_conteo_envios e where e.id = l.envio_id and e.location_id = d.location_id and l.producto_id = q.producto_id; return jsonb_build_object(''ok'', true, ''repetida'', false);',
  $$(select n from (select pg_temp.numeros() n) a) = (select b.n from (select pg_temp.resp('b1', jsonb_build_object('id', (pg_temp.fila('b1', 'coc')).id, 'huella', (pg_temp.fila('b1', 'coc')).huella), 'antes_mal') r) x, lateral (select pg_temp.numeros() n where x.r @> '{"ok": true}') b)$$);
select pg_temp.mutar('X09 más de 5 por área', 'public.inv_aparato_dudas(text,text,uuid,date)', 'limit 5', '', $$jsonb_array_length(pg_temp.dudas('r314', 'JB', 'barra')->'dudas') = 5$$);
select pg_temp.mutar('X10 lo ve quien cuenta', '_inv_dudas_jefe(text,text,uuid)', 'where j.id = p_empleado', 'where true', $$pg_temp.err(pg_temp.dudas('b1', 'NO')) = '42501'$$);
select pg_temp.mutar('X11 vale la hora de la corrección', pg_temp.fc(), 'min(e.enviado_en) as h', 'max(e.enviado_en) as h', $$pg_temp.sale('c1') ~ 'corregida:subio'$$);
select pg_temp.mutar('X12 la foto posterior al cierre del mismo día no se mira', pg_temp.fc(), $$ or com.como = 'foto' and com.llego > pro.hb$$, '', $$pg_temp.sale('c1') ~ 'fotodia:subio!mismo_dia'$$);
select pg_temp.mutar('X13 suma lo comprado antes del conteo pasado', pg_temp.fc(), 'com.llego > pro.ha and com.llego <= pro.hb', 'com.llego <= pro.hb', $$pg_temp.sale('c1') ~ 'antes:subio'$$);
select pg_temp.mutar('X14 un lugar en blanco la vez pasada cuenta como cero', pg_temp.fc(), 'not lug.no_a and lug.era_suyo', 'false', $$pg_temp.sale('t1') !~ 'sinb'$$);
select pg_temp.mutar('X15 el que cambió de lugar da «lugar sin número»', pg_temp.fc(), 'lug.es_suyo or coalesce(cta.quedo, 0) <= cta.habia - lug.a + cta.margen', 'true', $$pg_temp.sale('t1') !~ 'mudado'$$);
select pg_temp.mutar('X16 «no está acá» no cuenta como respuesta', pg_temp.fc(), 'lug.a > 0 and lug.b is null and not lug.no_b', 'lug.a > 0 and lug.b is null', $$pg_temp.sale('n1') = 'falta:lugar_sin_numero'$$);
select pg_temp.mutar('X17 la confirmación de quien cuenta cierra la duda', pg_temp.fc(), 'join public.inv_conteo_lineas l on l.envio_id = env.id
    union all', 'join public.inv_conteo_lineas l on l.envio_id = env.id and not l.fuera_confirmado
    union all', $$pg_temp.sale('q1') = 'a:subio'$$);
select pg_temp.mutar('X18 compara contra un conteo de más de 21 días', pg_temp.fc(), 'f < p_fecha and f >= p_fecha - 21', 'f < p_fecha', $$pg_temp.sale('i2') = ''$$);
select pg_temp.mutar('X19 lo que nunca se compró le llega al jefe', pg_temp.fc(), $$then 'nunca_comprado' end$$, 'then null end', $$(select count(*) = 3 from unnest(array['barra', 'cocina']) a, lateral pg_temp.real(a) r where r.motivo = 'nunca_comprado')$$);
select pg_temp.mutar('X20 la de dos áreas sale dos veces', pg_temp.fc(), $$case when dos.id is not null then p_area = 'barra' else$$, 'case when false then false else', $$pg_temp.sale('b1', 'cocina') !~ 'dos:'$$);
select pg_temp.mutar('X21 recontar no la cierra', '_inv_dudas_guardar(text,text,date,jsonb)', $$d2.estado in ('abierta', 'contestada')$$, 'false', $$pg_temp.env('b1', 'q1', 'C', '{"bar": 5}') ? 'id' and pg_temp.de(pg_temp.dudas('b1', 'JB', 'barra'), 'bar') is null$$);
select pg_temp.mutar('X22 cambió de número y sigue contestada', '_inv_dudas_guardar(text,text,date,jsonb)', $$estado = case when d.huella = excluded.huella and d.causa is not null then 'contestada' else 'abierta' end$$, $$estado = d.estado$$, $$pg_temp.resp('b1', pg_temp.de(pg_temp.dudas('b1', 'JB', 'barra'), 'bar'), 'llego', null, null, 'JB', null, 'barra') @> '{"ok": true}' and pg_temp.env('b1', 'q2', 'C', '{"bar": 12}') ? 'id' and pg_temp.de(pg_temp.dudas('b1', 'JB', 'barra'), 'bar') @> '{"causa": null, "quedo": 12}'$$);
select pg_temp.mutar('X23 una respuesta tardía pisa el número nuevo', pg_temp.fr(), 'or q.huella is distinct from p_huella', '', $$pg_temp.resp('b1', jsonb_build_object('id', (pg_temp.fila('b1', 'coc')).id), 'antes_mal', null, null, 'JE', 'vieja') @> '{"ok": false}'$$);
select pg_temp.mutar('X24 contesta una de otra área', pg_temp.fr(), 'or q.area <> p_area', '', $$pg_temp.err(pg_temp.resp('b1', jsonb_build_object('id', (pg_temp.fila('b1', 'bar')).id, 'huella', (pg_temp.fila('b1', 'bar')).huella), 'no_se')) = '22023'$$);
select pg_temp.mutar('X25 la lee cualquier rol', 'public.inv_conteo_dudas(text,text,date)', 'is not true then', 'is null then', $$pg_temp.err(pg_temp.ger('MB', 's1')) = '42501' and pg_temp.err(pg_temp.ger('SA', 's1')) = '42501'$$);
select pg_temp.mutar('X26 la respuesta vieja se pierde', pg_temp.fr(), 'historia || public._inv_duda_respuesta(q)', 'historia', $$pg_temp.resp('b1', jsonb_build_object('id', (pg_temp.fila('b1', 'coc')).id, 'huella', (pg_temp.fila('b1', 'coc')).huella), 'antes_mal') @> '{"ok": true}' and (pg_temp.fila('b1', 'coc')).historia @> '[{"causa": "llego"}]'$$);
select pg_temp.mutar('X27 lo contado que se cayó del envío no se ve', pg_temp.fc(), 'env.f, false, l.cantidad', 'env.f, false, 0', $$pg_temp.cuantas('lugar_sin_numero') = 7$$);
select pg_temp.mutar('X28 «bajó» aunque haya habido compras', pg_temp.fc(), 'when cta.entro = 0 and cta.quedo', 'when cta.quedo', $$pg_temp.sale('t1') !~ 'entra'$$);
select pg_temp.mutar('X29 toma los lugares en el orden de la lista', '_inv_dudas_guardar(text,text,date,jsonb)', $$order by (x->>'lugar_id')::uuid nulls last$$, '', 'pg_temp.orden()');
select pg_temp.mutar('X30 pregunta «¿Llegó después?» por una compra con foto de antes', pg_temp.fc(), $$ and com.como = 'sin_confirmar'))[1]$$, '))[1]', $$pg_temp.citas(pg_temp.dudas('c2')) = 'ambas:5 foto:- nose:6 reci:-'$$);
select pg_temp.mutar('X31 la respuesta a una que pasó a gerencia se rechaza y se pierde', pg_temp.fr(), $$q.para <> 'jefe' and q.vista_en is null$$, $$q.para <> 'jefe'$$, $$(select pg_temp.resp('y1', v, 'llego') = '{"ok": false, "motivo": "cambio"}' from _y)$$);
select pg_temp.mutar('X32 se aplica a una que ya es de gerencia', pg_temp.fr(), $$if q.para <> 'jefe' or q.estado$$, 'if q.estado', $$(select pg_temp.resp('y1', v, 'llego') @> '{"ok": false}' from _y)$$);
select pg_temp.mutar('X33 se contesta una de gerencia que el jefe nunca vio', pg_temp.fr(), $$ or q.para <> 'jefe' and q.vista_en is null then$$, ' then', $$pg_temp.err(pg_temp.resp('b1', jsonb_build_object('id', (pg_temp.fila('b1', 'dos')).id, 'huella', (pg_temp.fila('b1', 'dos')).huella), 'no_se', null, null, 'JB', null, 'barra')) = '22023'$$);
select pg_temp.mutar('X46 contesta una que ya se resolvió', pg_temp.fr(), $$ or q.estado not in ('abierta', 'contestada')$$, '', $$pg_temp.resp('s1', jsonb_build_object('id', (pg_temp.fila('s1', 'f')).id, 'huella', (pg_temp.fila('s1', 'f')).huella), 'no_se') = '{"ok": false, "motivo": "cambio"}'$$);
select pg_temp.mutar('X34 cambió de destinatario y no se guarda', '_inv_dudas_guardar(text,text,date,jsonb)', ' or d.para <> excluded.para', '', $$pg_temp.pasa_a_gerencia()$$);
select pg_temp.mutar('X35 el reparto por lugar es el de la vez pasada', pg_temp.fc(), $$'cantidad', trim_scale(lug.b)$$, $$'cantidad', trim_scale(lug.a)$$, $$(select bool_and((select sum((l->>'cantidad')::numeric) from jsonb_array_elements(r.datos->'lugares') l) = (r.datos->>'quedo')::numeric) from pg_temp.real('barra') r where r.clase <> 'lugar_sin_numero')$$);
select pg_temp.mutar('X36 el envío de prueba cuenta', pg_temp.fc(), $$e.tipo <> 'prueba' and e.fecha_conteo between$$, 'e.fecha_conteo between', $$pg_temp.sale('w1') !~ 'prueba'$$);
select pg_temp.mutar('X37 pregunta por lo que no va en inventario', pg_temp.fc(), $$where p.activo and coalesce(p.inventariable, true)
     group by$$, $$where p.activo
     group by$$, $$pg_temp.sale('w1') !~ 'noinv'$$);
select pg_temp.mutar('X38 suma compras que no están vigentes', pg_temp.fc(), $$m.estado = 'vigente' and m.fecha between ant.fa - 21$$, 'm.fecha between ant.fa - 21', $$pg_temp.sale('w1') ~ 'porconf:subio' and pg_temp.sale('w1') ~ 'vieja:subio'$$);
select pg_temp.mutar('X39 suma compras de otro local', pg_temp.fc(), $$m.location_id = p_local and m.tipo = 'compra'$$, $$m.tipo = 'compra'$$, $$pg_temp.sale('w1') ~ 'otrolocal:subio'$$);
select pg_temp.mutar('X40 toma la foto de otra factura', pg_temp.fc(), 'abs(k.total - c.total_comprobante) <= 2)', 'abs(k.total - c.total_comprobante) <= 20000)', $$pg_temp.sale('w1') !~ 'otrafoto'$$);
select pg_temp.mutar('X41 un lugar dado de baja sigue siendo suyo', pg_temp.fc(), 'bool_or(pl.activo and lg.baja_en is null) as hoy', 'bool_or(pl.activo) as hoy', $$pg_temp.sale('w2') = 'perdido:lugar_sin_numero'$$);
select pg_temp.mutar('X42 de dos importados vale el primero', pg_temp.fc(), $$e.estado = 'vigente' desc, e.recibido_en desc, e.id),$$, $$e.estado = 'vigente' desc, e.recibido_en, e.id),$$, $$pg_temp.sale('w3') !~ 'dosveces'$$);
select pg_temp.mutar('X43 la hora de un importado cuenta como la del conteo', pg_temp.fc(), $$e.tipo <> 'prueba' and e.origen = 'app' group by$$, $$e.tipo <> 'prueba' group by$$, $$pg_temp.sale('w3') !~ 'eldia'$$);
select pg_temp.mutar('X44 una compra posterior al conteo cuenta como comprado antes', pg_temp.fc(), $$ and m.fecha <= p_fecha) then 'nunca_comprado'$$, $$) then 'nunca_comprado'$$, $$pg_temp.calc('w5', 'cocina', 7)->'dudas'->0->>'para_motivo' = 'nunca_comprado'$$);
select pg_temp.mutar('X45 gerencia no ve lo que contestó sobre lo que cambió', 'public.inv_conteo_dudas(text,text,date)', $$case when q.causa is null then (select jsonb_build_object('causa'$$, $$case when false then (select jsonb_build_object('causa'$$, $$pg_temp.de(pg_temp.ger('CO', 'y1'), 'a')->'previa'->>'causa' = 'otro_producto'$$);
insert into _r314 (caso, ok) select 'MUT ' || mut || ' → cae', cae from _m314;

-- ── vuelta atrás ──
create temp table _con314 on commit drop as select count(*) as n from public.inv_conteo_dudas;
-- @@314R@@
select pg_temp.r('V01 no queda ninguna función de más ni distinta (cuerpo y permisos)', not exists (
  (select f, h, acl from _antes314 where f !~ '_inv_conteo_fecha' except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> '_inv_conteo_fecha' except select f, h, acl from _antes314)));
select pg_temp.r('V02 las respuestas de las personas quedan, sin acceso', (select count(*) = (select n from _con314) and count(*) filter (where causa is not null) > 0 from public.inv_conteo_dudas) and not has_table_privilege('authenticated', 'public.inv_conteo_dudas', 'select'));
select pg_temp.r('V03 después de la vuelta atrás se sigue cerrando', pg_temp.cerrar('t1', 'z1') ? 'cierre');

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r314;
  if v_mal is null then raise exception '314-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'314-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
