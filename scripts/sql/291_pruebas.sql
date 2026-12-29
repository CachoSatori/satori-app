-- 291_pruebas · Consumo real por producto (inv_consumo_real, ancla por producto, D-RC-5 a).
-- Corre en STAGING con el conector (o en Postgres 16 local con la base de scripts/sql/local_armar_base.sh), en UNA
-- transacción descartada: aplica la 291 (salvo con --aplicada), siembra tres locales ficticios, corre los casos, cada
-- MUTACIÓN (función rota a propósito con pg_get_functiondef + replace, en una subtransacción que se deshace), mide P2
-- (dato del lugar donde corre + el triple sintético), aplica el rollback y termina en un error que descarta todo.
-- Nunca prod. Se arma con scripts/sql/291_pruebas.py. Resultado: «291-OK …» o «291-FALLAN …».
--
-- MARCADORES: «-- @@291@@» → cuerpo de la 291 sin begin/commit; «-- @@291R@@» → rollback sin begin/commit.
--
-- Todo ficticio. Locales p291a (casos), p291b (otro local), p291c (forma del conteo del 14-dic), p291p (P2, el triple).
-- OW owner · CO contador · MA manager de A · MB manager de B · MZ manager sin local · SA salonero de A · anon.
-- Período A = lun 2026-11-02 → B = lun 2026-11-09 (conteo a la apertura: ventana [A, B)).
-- Barra: B1 (frente) y B2 (bodega). Cocina: C1 y C2 (aprobados las dos fechas) · C3 (B a medias) · C4 (B sin aprobar).
-- Productos de A:
--   X  B1+B2  había 4,5+8 · compra 6 el 03-nov a ₡4 800 · quedó 3+8          → se gastó 7,5 · ₡36 000 (a mano)
--   V  B1     había 48 · compra 24 el día A (entra) · 10 el día B (no entra) · 5 «a confirmar» (no suma) · quedó 30
--             → 42 · costo = (24·500 + 10·600)/34 = 529,411765 → ₡22 235,29
--   Y  B2     había 8 · NC −1 · compra 2 con fecha 30-oct pero RECIBIDA el 08-nov 22:00 CR (entra) · quedó 5,5 → 3,5 · ₡10 500
--   R  B1     había 2 · quedó 3 (compra vieja a ₡1 000)                       → −1: negativo, fuera del total
--   K6 B2+C1  había 1+2 · quedó 0,5+1                                          → 1,5 en las dos listas («otras áreas»)
--   K1 C1     había 10 · compra 3 · quedó 4 → 9 · K2 C1+C2 había 5+5 · quedó 3+1 → 6
--   K3 C1+C3  sin total en B (C3 a medias) · K4 C4 sin total en B (sin aprobar) · K5 C2 sin línea en A
--   SB (barra) y SC (cocina) comprados en el período y sin lugar: «comprado sin lugar», cada uno solo en su área
-- Total de Barra (sin el negativo): 36 000 + 22 235,29 + 10 500 = ₡68 735,29.
begin;
-- @@291@@   (aquí va el cuerpo de la 291 sin begin/commit)
create temp table _r291 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r291 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k291 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
grant select on _k291 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k291 where k = p_k $f$;
insert into _k291 (k) values ('OW'), ('CO'), ('MA'), ('MB'), ('MZ'), ('SA'), ('E1');

insert into public.locations (id, name) values ('p291a', 'Local Ficticio 291 A'), ('p291b', 'Local Ficticio 291 B'),
  ('p291c', 'Local Ficticio 291 C'), ('p291p', 'Local Ficticio 291 P') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio 291 ' || k)::jsonb from _k291 where k in ('OW', 'CO', 'MA', 'MB', 'MZ', 'SA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('MZ', 'manager'), ('SA', 'salonero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k291);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p291a', true), (pg_temp.k('MB'), 'p291b', true), (pg_temp.k('SA'), 'p291a', true);
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('E1'), 'Ficticio 291 cuenta', 'barman', true, 'p291a');

-- ayudantes de siembra
create function pg_temp.lugar(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k291 (k) values (p_k) on conflict do nothing;
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
  values (pg_temp.k(p_k), p_local, p_area, 'Lugar ficticio ' || p_k, 0, pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06') $f$;
create function pg_temp.prod(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k291 (k) values (p_k) on conflict do nothing;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
  values (pg_temp.k(p_k), p_local, 'Producto ficticio ' || p_k, 'botella', p_area,
          case p_area when 'barra' then 'licores' else 'alimentos' end, case p_area when 'barra' then 'licores' else 'alimentos' end,
          true, pg_temp.k('OW'), 'owner') $f$;
create function pg_temp.asig(p_prod text, p_lugar text) returns void language sql as $f$
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en)
  select lg.location_id, lg.id, pg_temp.k(p_prod), 0, true, pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06'
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar) $f$;
create function pg_temp.envio(p_lugar text, p_fecha date, p_tipo text, p_aprob boolean) returns void language sql as $f$
  insert into _k291 (k) values (p_lugar || '@' || p_fecha) on conflict do nothing;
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
  select p.location_id, p_tipo, p.id, p_cant, p_costo, 'CRC', 1, p_fecha, p_recibido, 'prov-291', 'foto', 'p291-' || gen_random_uuid(),
         'p291-' || gen_random_uuid(), 1, p_cant, p_estado
    from public.inv_productos p where p.id = pg_temp.k(p_prod) $f$;

-- ── siembra p291a (casos) y p291b ──────────────────────────────────────────────────────────────────────────────────
select pg_temp.lugar('B1', 'p291a', 'barra'), pg_temp.lugar('B2', 'p291a', 'barra'),
       pg_temp.lugar('C1', 'p291a', 'cocina'), pg_temp.lugar('C2', 'p291a', 'cocina'),
       pg_temp.lugar('C3', 'p291a', 'cocina'), pg_temp.lugar('C4', 'p291a', 'cocina'), pg_temp.lugar('ZB', 'p291b', 'barra');
select pg_temp.prod(k, 'p291a', 'barra') from unnest(array['X', 'V', 'Y', 'R', 'K6']) k;
select pg_temp.prod(k, 'p291a', 'cocina') from unnest(array['K1', 'K2', 'K3', 'K4', 'K5']) k;
select pg_temp.prod('Z', 'p291b', 'barra');
select pg_temp.prod('SB', 'p291a', 'barra'), pg_temp.prod('SC', 'p291a', 'cocina');   -- comprados y sin lugar de conteo
select pg_temp.asig(p, l) from (values ('X', 'B1'), ('X', 'B2'), ('V', 'B1'), ('Y', 'B2'), ('R', 'B1'), ('K6', 'B2'), ('K6', 'C1'),
  ('K1', 'C1'), ('K2', 'C1'), ('K2', 'C2'), ('K3', 'C1'), ('K3', 'C3'), ('K4', 'C4'), ('K5', 'C2'), ('Z', 'ZB')) v(p, l);
-- A: todos completos y aprobados
select pg_temp.envio(l, date '2026-11-02', 'completo', true) from unnest(array['B1', 'B2', 'C1', 'C2', 'C3', 'C4', 'ZB']) l;
-- B: C3 a medias, C4 completo sin aprobar, el resto aprobado
select pg_temp.envio(l, date '2026-11-09', 'completo', true) from unnest(array['B1', 'B2', 'C1', 'C2', 'ZB']) l;
select pg_temp.envio('C3', date '2026-11-09', 'parcial', false), pg_temp.envio('C4', date '2026-11-09', 'completo', false);
select pg_temp.lin(l, date '2026-11-02', p, c) from (values ('B1', 'X', 4.5), ('B2', 'X', 8), ('B1', 'V', 48), ('B2', 'Y', 8),
  ('B1', 'R', 2), ('B2', 'K6', 1), ('C1', 'K6', 2), ('C1', 'K1', 10), ('C1', 'K2', 5), ('C2', 'K2', 5), ('C1', 'K3', 7),
  ('C3', 'K3', 3), ('C4', 'K4', 6), ('ZB', 'Z', 9)) v(l, p, c);   -- K5 sin línea en A
select pg_temp.lin(l, date '2026-11-09', p, c) from (values ('B1', 'X', 3), ('B2', 'X', 8), ('B1', 'V', 30), ('B2', 'Y', 5.5),
  ('B1', 'R', 3), ('B2', 'K6', 0.5), ('C1', 'K6', 1), ('C1', 'K1', 4), ('C1', 'K2', 3), ('C2', 'K2', 1), ('C1', 'K3', 5),
  ('C3', 'K3', 2), ('C4', 'K4', 4), ('C2', 'K5', 4), ('ZB', 'Z', 2)) v(l, p, c);
select pg_temp.mov('X', 'compra', 6, 4800, date '2026-11-03', null, 'vigente'),
       pg_temp.mov('V', 'compra', 24, 500, date '2026-11-02', null, 'vigente'),
       pg_temp.mov('V', 'compra', 10, 600, date '2026-11-09', null, 'vigente'),
       pg_temp.mov('V', 'compra', 5, 700, date '2026-11-04', null, 'a_confirmar'),
       pg_temp.mov('Y', 'compra', 2, 3000, date '2026-10-30', timestamptz '2026-11-08 22:00-06', 'vigente'),
       pg_temp.mov('Y', 'nc', -1, 3000, date '2026-11-04', null, 'vigente'),
       pg_temp.mov('R', 'compra', 4, 1000, date '2026-10-20', null, 'vigente'),
       pg_temp.mov('K1', 'compra', 3, 2000, date '2026-11-05', null, 'vigente'),
       pg_temp.mov('SB', 'compra', 2, 1000, date '2026-11-04', null, 'vigente'),
       pg_temp.mov('SC', 'compra', 3, 500, date '2026-11-05', null, 'vigente');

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
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;
create function pg_temp.fila(p jsonb, p_prod text) returns jsonb language sql as $f$
  select e from jsonb_array_elements(p->'productos') e where e->>'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.n(p jsonb, p_prod text, p_campo text) returns numeric language sql as $f$
  select (pg_temp.fila(p, p_prod)->>p_campo)::numeric $f$;
-- «Consumo» de la revisión de un lugar (regla de revisionLogica.armarDetalle, recalculada aparte): vez pasada (último
-- envío completo, vigente y APROBADO del lugar antes de la fecha) + compras y NC vigentes de [vez pasada, fecha) − contado.
create function pg_temp.revision(p_lugar text, p_fecha date, p_prod text) returns numeric language sql as $f$
  with vp as (select e.id, e.fecha_conteo from public.inv_conteo_envios e
               where e.lugar_id = pg_temp.k(p_lugar) and e.fecha_conteo < p_fecha and e.estado = 'vigente'
                 and e.tipo = 'completo' and e.aprobado_en is not null order by e.fecha_conteo desc limit 1),
  ahora as (select l.cantidad from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id
             where e.lugar_id = pg_temp.k(p_lugar) and e.fecha_conteo = p_fecha and e.estado = 'vigente' and e.tipo <> 'prueba'
               and l.producto_id = pg_temp.k(p_prod))
  select (select l.cantidad from public.inv_conteo_lineas l, vp where l.envio_id = vp.id and l.producto_id = pg_temp.k(p_prod))
       + (select coalesce(sum(m.cantidad), 0) from public.inv_movimientos m, vp
           where m.producto_id = pg_temp.k(p_prod) and m.estado = 'vigente' and m.tipo in ('compra', 'nc')
             and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= vp.fecha_conteo
             and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < p_fecha)
       - (select cantidad from ahora) $f$;

-- ── casos: cuentas ──────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _j291 (k text primary key, j jsonb) on commit drop;
insert into _j291 values
  ('barra', pg_temp.cr('OW', 'p291a', 'barra')), ('cocina', pg_temp.cr('OW', 'p291a', 'cocina')),
  ('barra_co', pg_temp.cr('CO', 'p291a', 'barra')), ('barra_ma', pg_temp.cr('MA', 'p291a', 'barra'));
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select j from _j291 where k = p_k $f$;

select pg_temp.r('C01 período por defecto: del conteo anterior al último (02-nov → 09-nov, 7 días)',
  pg_temp.j('barra')->>'desde' = '2026-11-02' and pg_temp.j('barra')->>'hasta' = '2026-11-09' and (pg_temp.j('barra')->>'dias')::int = 7,
  pg_temp.j('barra')::text);
select pg_temp.r('C02 a mano: X (dos lugares) había 12,5 + entró 6 − quedó 11 = 7,5 · ₡36 000',
  pg_temp.n(pg_temp.j('barra'), 'X', 'habia') = 12.5 and pg_temp.n(pg_temp.j('barra'), 'X', 'entro') = 6
  and pg_temp.n(pg_temp.j('barra'), 'X', 'quedo') = 11 and pg_temp.n(pg_temp.j('barra'), 'X', 'se_gasto') = 7.5
  and pg_temp.n(pg_temp.j('barra'), 'X', 'colones') = 36000, pg_temp.fila(pg_temp.j('barra'), 'X')::text);
select pg_temp.r('C03 V: la compra del día A entra, la del día B no, la «a confirmar» no suma y se cuenta → 42',
  pg_temp.n(pg_temp.j('barra'), 'V', 'se_gasto') = 42 and pg_temp.n(pg_temp.j('barra'), 'V', 'entro') = 24
  and pg_temp.n(pg_temp.j('barra'), 'V', 'compras_a_confirmar') = 1, pg_temp.fila(pg_temp.j('barra'), 'V')::text);
select pg_temp.r('C04 V: costo de referencia = promedio de 90 días hasta B (529,411765) → ₡22 235,29',
  pg_temp.n(pg_temp.j('barra'), 'V', 'costo') = 529.411765 and pg_temp.n(pg_temp.j('barra'), 'V', 'colones') = 22235.29
  and pg_temp.fila(pg_temp.j('barra'), 'V')->>'costo_fuente' = 'promedio_90', pg_temp.fila(pg_temp.j('barra'), 'V')::text);
select pg_temp.r('C05 Y: NC resta y la compra RECIBIDA el 08-nov 22:00 CR entra (día CR de recibido_en) → 3,5',
  pg_temp.n(pg_temp.j('barra'), 'Y', 'entro') = 1 and pg_temp.n(pg_temp.j('barra'), 'Y', 'se_gasto') = 3.5
  and pg_temp.n(pg_temp.j('barra'), 'Y', 'colones') = 10500, pg_temp.fila(pg_temp.j('barra'), 'Y')::text);
select pg_temp.r('C06 un solo lugar da lo mismo que «Consumo» de la revisión (V en B1, Y en B2, K1 en C1)',
  pg_temp.n(pg_temp.j('barra'), 'V', 'se_gasto') = pg_temp.revision('B1', date '2026-11-09', 'V')
  and pg_temp.n(pg_temp.j('barra'), 'Y', 'se_gasto') = pg_temp.revision('B2', date '2026-11-09', 'Y')
  and pg_temp.n(pg_temp.j('cocina'), 'K1', 'se_gasto') = pg_temp.revision('C1', date '2026-11-09', 'K1')
  and pg_temp.n(pg_temp.j('cocina'), 'K1', 'se_gasto') = 9,
  format('V %s/%s · Y %s/%s · K1 %s/%s', pg_temp.n(pg_temp.j('barra'), 'V', 'se_gasto'), pg_temp.revision('B1', date '2026-11-09', 'V'),
         pg_temp.n(pg_temp.j('barra'), 'Y', 'se_gasto'), pg_temp.revision('B2', date '2026-11-09', 'Y'),
         pg_temp.n(pg_temp.j('cocina'), 'K1', 'se_gasto'), pg_temp.revision('C1', date '2026-11-09', 'K1')));
select pg_temp.r('C07 negativo: R −1 marcado, motivo «negativo», fuera del total',
  pg_temp.n(pg_temp.j('barra'), 'R', 'se_gasto') = -1 and (pg_temp.fila(pg_temp.j('barra'), 'R')->>'negativo')::boolean
  and pg_temp.fila(pg_temp.j('barra'), 'R')->>'motivo' = 'negativo'
  and (pg_temp.j('barra')->'cobertura'->>'negativos')::int = 1, pg_temp.fila(pg_temp.j('barra'), 'R')::text);
select pg_temp.r('C08 total de Barra = ₡68 735,29 (sin el negativo; K6 sin costo no suma)',
  (pg_temp.j('barra')->>'se_gasto_crc')::numeric = 68735.29, pg_temp.j('barra')->>'se_gasto_crc');
select pg_temp.r('C09 producto en dos áreas: K6 en las dos listas, con todos sus lugares (1,5) y «otras áreas»',
  pg_temp.n(pg_temp.j('barra'), 'K6', 'se_gasto') = 1.5 and pg_temp.n(pg_temp.j('cocina'), 'K6', 'se_gasto') = 1.5
  and pg_temp.fila(pg_temp.j('barra'), 'K6')->'otras_areas' = '["cocina"]'
  and pg_temp.fila(pg_temp.j('cocina'), 'K6')->'otras_areas' = '["barra"]', pg_temp.fila(pg_temp.j('cocina'), 'K6')::text);
select pg_temp.r('C10 D-RC-5: K2 (C1+C2 aprobados) tiene consumo aunque a Cocina le falten C3 y C4 → 6',
  pg_temp.n(pg_temp.j('cocina'), 'K2', 'se_gasto') = 6 and pg_temp.fila(pg_temp.j('cocina'), 'K2')->>'motivo' = 'ok',
  pg_temp.fila(pg_temp.j('cocina'), 'K2')::text);
select pg_temp.r('C11 lugar a medias: K3 sin total en B, motivo «falta_b» y dice qué lugar («a_medias»)',
  pg_temp.fila(pg_temp.j('cocina'), 'K3')->>'motivo' = 'falta_b' and pg_temp.fila(pg_temp.j('cocina'), 'K3')->'quedo' = 'null'
  and pg_temp.fila(pg_temp.j('cocina'), 'K3')->'se_gasto' = 'null'
  and pg_temp.fila(pg_temp.j('cocina'), 'K3')->'faltan_hasta' = jsonb_build_array(jsonb_build_object('lugar', 'Lugar ficticio C3', 'estado', 'a_medias')),
  pg_temp.fila(pg_temp.j('cocina'), 'K3')::text);
select pg_temp.r('C12 lugar sin aprobar: K4 sin total en B, «sin_aprobar»',
  pg_temp.fila(pg_temp.j('cocina'), 'K4')->>'motivo' = 'falta_b'
  and pg_temp.fila(pg_temp.j('cocina'), 'K4')->'faltan_hasta'->0->>'estado' = 'sin_aprobar', pg_temp.fila(pg_temp.j('cocina'), 'K4')::text);
select pg_temp.r('C13 sin línea en un envío completo: K5 sin total en A («sin_linea»), nunca un cero',
  pg_temp.fila(pg_temp.j('cocina'), 'K5')->>'motivo' = 'falta_a' and pg_temp.fila(pg_temp.j('cocina'), 'K5')->'habia' = 'null'
  and pg_temp.fila(pg_temp.j('cocina'), 'K5')->'faltan_desde'->0->>'estado' = 'sin_linea', pg_temp.fila(pg_temp.j('cocina'), 'K5')::text);
select pg_temp.r('C14 cobertura de Cocina: 6 productos · total en A 5 · en B 4 · consumo 3 · parcial',
  pg_temp.j('cocina')->'cobertura' @> '{"productos": 6, "con_total_desde": 5, "con_total_hasta": 4, "con_consumo": 3, "parcial": true}',
  (pg_temp.j('cocina')->'cobertura')::text);
select pg_temp.r('C15 cobertura de Barra: 5 de 5 con consumo, no parcial', pg_temp.j('barra')->'cobertura' @> '{"productos": 5, "con_consumo": 5, "parcial": false}',
  (pg_temp.j('barra')->'cobertura')::text);
select pg_temp.r('C16 «debió gastarse» no existe todavía: null arriba y en cada fila (la pantalla dice «—»)',
  pg_temp.j('barra')->'debio_gastarse' = 'null'
  and not exists (select 1 from jsonb_array_elements(pg_temp.j('barra')->'productos') e where e->'debio' <> 'null'));
select pg_temp.r('C17 orden: por colones (abs), la mayor arriba', pg_temp.j('barra')->'productos'->0->>'producto_id' = pg_temp.k('X')::text);
select pg_temp.r('C18 primer conteo: con hasta = 02-nov no hay anterior → «primer_conteo», sin consumo',
  (select bool_and(e->>'motivo' = 'primer_conteo' and e->'se_gasto' = 'null') from jsonb_array_elements(pg_temp.cr('OW', 'p291a', 'barra', null, date '2026-11-02')->'productos') e)
  and pg_temp.cr('OW', 'p291a', 'barra', null, date '2026-11-02')->'desde' = 'null');
select pg_temp.r('C19 período al revés → 22023', pg_temp.err(pg_temp.cr('OW', 'p291a', 'barra', date '2026-11-09', date '2026-11-02')) = '22023');
select pg_temp.r('C20 área desconocida → 22023', pg_temp.err(pg_temp.cr('OW', 'p291a', 'sushi')) = '22023');
select pg_temp.r('C21 «fechas» trae los conteos del área con cuántos lugares sirven',
  pg_temp.j('cocina')->'fechas' = '[{"fecha": "2026-11-09", "lugares": 4, "sirven": 2}, {"fecha": "2026-11-02", "lugares": 4, "sirven": 4}]',
  (pg_temp.j('cocina')->'fechas')::text);
select pg_temp.r('C23 «comprado sin lugar» por área: Barra ve SB (₡2 000) y Cocina ve SC (₡1 500), no el de la otra área',
  pg_temp.j('barra')->'comprado_sin_lugar' = '{"productos": 1, "comprado_crc": 2000.00}'
  and pg_temp.j('cocina')->'comprado_sin_lugar' = '{"productos": 1, "comprado_crc": 1500.00}',
  (pg_temp.j('barra')->'comprado_sin_lugar')::text || ' · ' || (pg_temp.j('cocina')->'comprado_sin_lugar')::text);
select pg_temp.r('C22 otro local no se mezcla: Z (p291b) no aparece en p291a', pg_temp.fila(pg_temp.j('barra'), 'Z') is null);

-- ── casos: permisos (RC-8, §3.5) y privacidad (RC-13) ──────────────────────────────────────────────────────────────
select pg_temp.r('P01 contador lee lo mismo que el owner', pg_temp.j('barra_co') = pg_temp.j('barra'));
select pg_temp.r('P02 manager de su local lee lo mismo (con colones)', pg_temp.j('barra_ma') = pg_temp.j('barra'));
select pg_temp.r('P03 manager de otro local → 42501', pg_temp.err(pg_temp.cr('MB', 'p291a', 'barra')) = '42501',
  pg_temp.cr('MB', 'p291a', 'barra')::text);
select pg_temp.r('P04 manager sin local asignado → 42501 (locales estrictos)', pg_temp.err(pg_temp.cr('MZ', 'p291a', 'barra')) = '42501');
select pg_temp.r('P05 salonero → 42501', pg_temp.err(pg_temp.cr('SA', 'p291a', 'barra')) = '42501');
select pg_temp.r('P06 anon → 42501', pg_temp.err(pg_temp.como(null, $$public.inv_consumo_real('p291a', 'barra')$$)) = '42501');
select pg_temp.r('P07 local nulo: el owner recibe 22023 y el manager 42501 (ningún local por defecto)',
  pg_temp.err(pg_temp.cr('OW', null, 'barra')) = '22023' and pg_temp.err(pg_temp.cr('MA', null, 'barra')) = '42501');
select pg_temp.r('P08 manager B lee su local', pg_temp.n(pg_temp.cr('MB', 'p291b', 'barra'), 'Z', 'se_gasto') = 7);
select pg_temp.r('P09 RC-13: ni quién contó, ni quién aprobó, ni empleados en la respuesta',
  not exists (select 1 from jsonb_array_elements(pg_temp.j('barra')->'productos') e, jsonb_object_keys(e) k
               where k not in ('producto_id', 'nombre', 'unidad', 'habia', 'entro', 'quedo', 'se_gasto', 'debio', 'colones', 'costo',
                               'costo_fuente', 'negativo', 'motivo', 'faltan_desde', 'faltan_hasta', 'lugares_desde', 'lugares_hasta',
                               'compras_a_confirmar', 'sin_regla', 'otras_areas', 'compartido',   -- compartido: 304
                               'llego_por_foto', 'llego_sin_confirmar', 'duda_desde', 'duda_hasta',
                               'movio_desde', 'movio_hasta'))   -- 336
  and not exists (select 1 from jsonb_object_keys(pg_temp.j('barra')) k
                   where k not in ('local', 'area', 'desde', 'hasta', 'dias', 'regla', 'debio_gastarse', 'cobertura', 'se_gasto_crc',
                                   'comprado_sin_lugar', 'fechas', 'productos', 'compartidos')));   -- compartidos: 304
select pg_temp.r('P10 grants: anon y public sin EXECUTE, authenticated con EXECUTE',
  not has_function_privilege('anon', 'public.inv_consumo_real(text,text,date,date)', 'execute')
  and has_function_privilege('authenticated', 'public.inv_consumo_real(text,text,date,date)', 'execute'));
select pg_temp.r('P11 solo lectura: la función no escribe (ni cash_movements, I5 · RC-9) y es STABLE SECURITY DEFINER con search_path',
  (select p.provolatile = 's' and p.prosecdef and p.proconfig::text like '%search_path=public%'
          and p.prosrc !~* '(insert\s+into|update\s+public|delete\s+from|cash_movements)'
     from pg_proc p where p.oid = 'public.inv_consumo_real(text,text,date,date)'::regprocedure));
select pg_temp.r('P12 inv_stock y _inv_anclas siguen iguales (md5 del cuerpo de la 249: la 291 no los toca)',
  (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'inv_stock') in ('5098d5d382337382448b10fe9eabdec2', 'd8c2319c5a8d862dced41874cc72b3fb')   -- el segundo, la 304
  and (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = '_inv_anclas') = 'ace1a4e02d1e095ef89b78565a4bd070');

-- ── forma del conteo del 14-dic (p291c): Barra 4 lugares completos, 117 productos (97 en más de uno); Cocina 13 lugares,
--    10 completos y 3 a medias, 144 productos (16 en más de uno). Con los completos aprobados: Barra 117, Cocina 87 ──────
select pg_temp.lugar('xb' || i, 'p291c', 'barra') from generate_series(1, 4) i;
select pg_temp.lugar('xc' || i, 'p291c', 'cocina') from generate_series(1, 13) i;
select pg_temp.prod('pb' || i, 'p291c', 'barra') from generate_series(1, 117) i;
select pg_temp.prod('pc' || i, 'p291c', 'cocina') from generate_series(1, 144) i;
-- Barra: todos en xb((i%4)+1); los 97 primeros también en el siguiente lugar
select pg_temp.asig('pb' || i, 'xb' || ((i % 4) + 1)) from generate_series(1, 117) i;
select pg_temp.asig('pb' || i, 'xb' || (((i + 1) % 4) + 1)) from generate_series(1, 97) i;
-- Cocina: 1–87 en xc1–xc10 (1–9 también en otro de xc1–xc10) · 88–137 en xc11–xc13 · 138–144 en uno de xc1–xc10 y uno de xc11–xc13
select pg_temp.asig('pc' || i, 'xc' || ((i % 10) + 1)) from generate_series(1, 87) i;
select pg_temp.asig('pc' || i, 'xc' || (((i + 3) % 10) + 1)) from generate_series(1, 9) i;
select pg_temp.asig('pc' || i, 'xc' || (11 + i % 3)) from generate_series(88, 137) i;
select pg_temp.asig('pc' || i, 'xc' || ((i % 10) + 1)), pg_temp.asig('pc' || i, 'xc' || (11 + i % 3)) from generate_series(138, 144) i;
select pg_temp.envio('xb' || i, date '2026-12-14', 'completo', true) from generate_series(1, 4) i;
select pg_temp.envio('xc' || i, date '2026-12-14', 'completo', true) from generate_series(1, 10) i;
select pg_temp.envio('xc' || i, date '2026-12-14', 'parcial', false) from generate_series(11, 13) i;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
select pg_temp.k(lg.k || '@2026-12-14'), pl.producto_id, 1
  from public.inv_producto_lugar pl join _k291 lg on lg.id = pl.lugar_id
 where pl.location_id = 'p291c' and (lg.k like 'xb%' or lg.k in ('xc1','xc2','xc3','xc4','xc5','xc6','xc7','xc8','xc9','xc10')
                                     or pl.producto_id in (select id from _k291 where k in ('pc88','pc89','pc90')));  -- algo contado en los parciales
select pg_temp.r('D01 forma del 14-dic: Barra 117 de 117 con total ese día',
  (pg_temp.cr('OW', 'p291c', 'barra', null, date '2026-12-14')->'cobertura') @> '{"productos": 117, "con_total_hasta": 117}',
  (pg_temp.cr('OW', 'p291c', 'barra', null, date '2026-12-14')->'cobertura')::text);
select pg_temp.r('D02 forma del 14-dic: Cocina 87 de 144 con total ese día (con la regla del área serían 0)',
  (pg_temp.cr('OW', 'p291c', 'cocina', null, date '2026-12-14')->'cobertura') @> '{"productos": 144, "con_total_hasta": 87}',
  (pg_temp.cr('OW', 'p291c', 'cocina', null, date '2026-12-14')->'cobertura')::text);
select pg_temp.r('D03 control: inv_stock de Cocina (regla del área) no ancla el 14-dic',
  pg_temp.como(pg_temp.k('OW'), $$public.inv_stock('p291c', 'cocina', date '2026-12-14')$$)->'ultima_ancla' = 'null');

-- ── mutaciones (cada una en una subtransacción que se deshace) ─────────────────────────────────────────────────────
create temp table _m291 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    select pg_get_functiondef('public.inv_consumo_real(text,text,date,date)'::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m291 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 80) || ')' end,
                              case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar('M1 lugar a medias tratado como completo',
  $$when e.tipo <> 'completo' then 'a_medias'
                when not e.aprobado then 'sin_aprobar'$$,
  $$when e.tipo = 'completo' and not e.aprobado then 'sin_aprobar'$$,
  $$pg_temp.cr('OW', 'p291a', 'cocina')->'cobertura'->>'con_total_hasta' = '4'
    and (pg_temp.cr('OW', 'p291c', 'cocina', null, date '2026-12-14')->'cobertura'->>'con_total_hasta')::int = 87$$);
select pg_temp.mutar('M2 compra «a confirmar» sumada',
  $$filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto$$,
  $$filter (where m.estado in ('vigente', 'a_confirmar') and m.tipo in ('compra', 'nc')), 0) as neto$$,
  $$pg_temp.n(pg_temp.cr('OW', 'p291a', 'barra'), 'V', 'se_gasto') = 42$$);
select pg_temp.mutar('M3 compra del día B dentro del período',
  $$m.fecha) < v_b$$, $$m.fecha) <= v_b$$,
  $$pg_temp.n(pg_temp.cr('OW', 'p291a', 'barra'), 'V', 'se_gasto') = 42$$);
select pg_temp.mutar('M4 manager de otro local entra',
  $$if not public._inv_conteo_gerencia(p_local) then$$, $$if false then$$,
  $$pg_temp.err(pg_temp.cr('MB', 'p291a', 'barra')) = '42501'$$);
select pg_temp.mutar('M5 el negativo entra al total',
  $$from fil2 where se_gasto >= 0 and colones is not null$$, $$from fil2 where colones is not null$$,
  $$(pg_temp.cr('OW', 'p291a', 'barra')->>'se_gasto_crc')::numeric = 68735.29$$);
select pg_temp.mutar('M6 ventana por día UTC en vez de CR (recibido_en)',
  $$coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b$$,
  $$coalesce((m.recibido_en at time zone 'UTC')::date, m.fecha) < v_b$$,
  $$pg_temp.n(pg_temp.cr('OW', 'p291a', 'barra'), 'Y', 'se_gasto') = 3.5$$);
select pg_temp.mutar('M7 un lugar solo alcanza (sin exigir todos sus lugares)',
  $$case when bool_and(estado = 'ok') then sum(cantidad) end as total$$,
  $$case when bool_or(estado = 'ok') then sum(cantidad) filter (where estado = 'ok') end as total$$,
  $$pg_temp.fila(pg_temp.cr('OW', 'p291a', 'cocina'), 'K3')->>'motivo' = 'falta_b'$$);

select pg_temp.mutar('M8 «comprado sin lugar» sin filtrar por área',
  $$and public._inv_area_admite(p_area, p.area)$$, $$and true$$,
  $$(pg_temp.cr('OW', 'p291a', 'barra')->'comprado_sin_lugar'->>'productos')::int = 1$$);

-- ── P2: dato real del lugar donde corre y el triple sintético ─────────────────────────────────────────────────────
do $p2real$
declare t0 timestamptz; v jsonb; ms numeric; v_loc text;
begin
  select location_id into v_loc from public.inv_lugares where location_id not like 'p291%' group by 1 order by count(*) desc limit 1;
  perform set_config('t291.p2max', '0', true);
  if v_loc is null then perform set_config('t291.p2', 'dato real: no hay lugares · ', true); return; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  t0 := clock_timestamp();
  v := public.inv_consumo_real(v_loc, 'barra');
  v := public.inv_consumo_real(v_loc, 'cocina');
  ms := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('t291.p2', format('dato real (%s, barra+cocina): %s ms · ', v_loc, ms), true);
  perform set_config('t291.p2max', ms::text, true);
end $p2real$;
-- triple sintético (p291p): Barra 12 lugares y 351 productos · Cocina 39 lugares y 432 productos · el 43 % en dos lugares ·
-- 9 conteos semanales completos y aprobados · 30 000 movimientos en el período
insert into _k291 (k) select 'pl' || i from generate_series(1, 51) i;
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
select pg_temp.k('pl' || i), 'p291p', case when i <= 12 then 'barra' else 'cocina' end, 'Lugar P2 ' || i, i, pg_temp.k('OW'),
       timestamptz '2026-07-01 12:00-06' from generate_series(1, 51) i;
insert into _k291 (k) select 'pp' || i from generate_series(1, 783) i;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
select pg_temp.k('pp' || i), 'p291p', 'Producto P2 ' || i, 'botella', case when i <= 351 then 'barra' else 'cocina' end,
       case when i <= 351 then 'licores' else 'alimentos' end, case when i <= 351 then 'licores' else 'alimentos' end, true, pg_temp.k('OW'), 'owner'
  from generate_series(1, 783) i;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en)
select 'p291p', pg_temp.k('pl' || l), pg_temp.k('pp' || i), 0, true, pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06'
  from generate_series(1, 783) i,
       lateral (select case when i <= 351 then 1 + i % 12 else 13 + i % 39 end as l
                union select case when i <= 351 then 1 + (i + 5) % 12 else 13 + (i + 7) % 39 end where i % 7 < 3) x;
insert into _k291 (k) select 'pl' || l || '@' || d from generate_series(1, 51) l, generate_series(0, 8) s,
  lateral (select (date '2026-08-03' + 7 * s)::text as d) dd;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado,
                                      enviado_en, recibido_en, aprobado_por, aprobado_en)
select pg_temp.k('pl' || l || '@' || (date '2026-08-03' + 7 * s)), 'p291p', lg.area, lg.id, date '2026-08-03' + 7 * s,
       pg_temp.k('E1'), pg_temp.k('OW'), 'completo', 'vigente', now(), now(), pg_temp.k('MA'), now()
  from generate_series(1, 51) l cross join generate_series(0, 8) s join public.inv_lugares lg on lg.id = pg_temp.k('pl' || l);
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
select e.id, pl.producto_id, 1 + (abs(hashtext(e.id::text || pl.producto_id::text)) % 40)
  from public.inv_conteo_envios e join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id
 where e.location_id = 'p291p';
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en,
                                    proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
select 'p291p', 'compra', pg_temp.k('pp' || (1 + i % 783)), 1 + i % 5, 100 + i % 900, 'CRC', 1, date '2026-08-01' + (i % 62),
       case when i % 3 = 0 then (date '2026-08-01' + (i % 62)) + time '15:00' end, 'prov-291', 'foto', 'p291p-' || i, 'p291p-' || i, 1, 1 + i % 5,
       case when i % 50 = 0 then 'a_confirmar' else 'vigente' end
  from generate_series(1, 30000) i;
analyze public.inv_conteo_envios; analyze public.inv_conteo_lineas; analyze public.inv_movimientos;
do $p2sint$
declare t0 timestamptz; v jsonb; t1 numeric; t2 numeric; t3 numeric; t4 numeric;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  t0 := clock_timestamp(); v := public.inv_consumo_real('p291p', 'barra'); t1 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); v := public.inv_consumo_real('p291p', 'cocina'); t2 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('t291.p2n', (v->'cobertura'->>'con_consumo'), true);
  t0 := clock_timestamp(); v := public.inv_consumo_real('p291p', 'cocina', date '2026-08-03', date '2026-09-28');
  t3 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); v := public.inv_consumo_real('p291p', 'barra', date '2026-08-03', date '2026-09-28');
  t4 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('t291.p2', current_setting('t291.p2', true) || format(
    'triple (51 lugares, 783 productos, %s líneas de conteo, %s movimientos): barra %s ms · cocina %s ms (%s con consumo) · 8 semanas cocina %s ms · barra %s ms',
    (select count(*) from public.inv_conteo_lineas l join public.inv_conteo_envios e on e.id = l.envio_id where e.location_id = 'p291p'),
    (select count(*) from public.inv_movimientos where location_id = 'p291p'), t1, t2, current_setting('t291.p2n', true), t3, t4), true);
  perform set_config('t291.p2max', greatest(current_setting('t291.p2max', true)::numeric, t1, t2, t3, t4)::text, true);
end $p2sint$;
select pg_temp.r('P2 cada llamada < 2000 ms', current_setting('t291.p2max', true)::numeric < 2000, current_setting('t291.p2max', true) || ' ms');

-- ── vuelta atrás ───────────────────────────────────────────────────────────────────────────────────────────────────
-- @@291R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: inv_consumo_real ya no existe e inv_stock sigue',
  to_regprocedure('public.inv_consumo_real(text,text,date,date)') is null and to_regprocedure('public.inv_stock(text,text,date)') is not null);

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 300) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r291;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m291;
  if v_ok < v_esp or v_esp <> 40 or v_mut_mal > 0 then
    raise exception '291-FALLAN: pasaron % de % (esperados 40) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, current_setting('t291.p2', true);
  end if;
  raise exception '291-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, current_setting('t291.p2', true);
end
$fin$;
