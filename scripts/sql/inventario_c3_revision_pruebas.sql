-- Inventario C3 · batería de la revisión del encargado y la aprobación del conteo (funciones de la 244, sin migración).
-- Staging, UNA transacción descartada (termina en una excepción con el resumen + ROLLBACK: no queda nada): arma datos ficticios, corre como cada rol con su JWT simulado las
-- MISMAS lecturas y llamadas que hace la pantalla (src/shared/api/invConteo.ts) y devuelve una fila por caso. Nunca prod.
--
-- Todo ficticio. Locales pc3a y pc3b. Usuarios: OW owner (el primero activo) · CO contador · MA manager de A (contó
-- LA1 con su sesión) · MA2 otro manager de A · MB manager de B · BA barman de A (contó LA2, parcial).
-- Productos de A (barra): P1 y P3/P4 (botella), P2 (g). Lugares: LA1 (P1, P2) y LA2 (P3, P4).
-- D1 = lun 2-nov-2026: LA1 (P1 = 6, P2 = 100) y LA2 (P3 = 1, P4 = 2), completos y aprobados → barra anclada el D1.
-- D2 = lun 9-nov: LA1 completo por MA (P1 = 4 ⚑ confirmado fuera de banda, P2 = 20 «son gramos» confirmado);
--                 LA2 PARCIAL por BA (P3 = 0).
-- Flujos P1: +2 compra (3-nov) · +10 compra (9-nov = D2: va DESPUÉS del conteo D2) · 1 a confirmar (4-nov).
--        P2: −150 NC (5-nov).
-- A mano: consumo P1 en LA1 = 6 + 2 − 4 = 4. Stock al cierre del 8-nov: P1 = 6 + 2 = 8 · P2 = 100 − 150 = −50 (negativo).
begin;
create temp table _rc3 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _rc3 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _kc3 (k text primary key, id uuid) on commit drop;
grant select on _kc3 to authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _kc3 where k = p_k $f$;
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;

insert into _kc3 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8c03-0000000000c0'), ('MA', '00000000-0000-4000-8c03-0000000000a1'),
  ('MA2', '00000000-0000-4000-8c03-0000000000a2'), ('MB', '00000000-0000-4000-8c03-0000000000b1'),
  ('BA', '00000000-0000-4000-8c03-0000000000ba'),
  ('EM', '00000000-0000-4000-8c03-0000000000e1'), ('EBA', '00000000-0000-4000-8c03-0000000000e2');
insert into public.locations (id, name) values ('pc3a', 'Local Ficticio C3 A'), ('pc3b', 'Local Ficticio C3 B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _kc3 where k in ('CO', 'MA', 'MA2', 'MB', 'BA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MA2', 'manager'), ('MB', 'manager'), ('BA', 'barman')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _kc3 where k in ('CO', 'MA', 'MA2', 'MB', 'BA'));
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'pc3a', true), (pg_temp.k('MA2'), 'pc3a', true), (pg_temp.k('MB'), 'pc3b', true), (pg_temp.k('BA'), 'pc3a', true);
insert into public.employees (id, full_name, role, profile_id, is_active, location_id) values
  (pg_temp.k('EM'), 'Mana Ficticia', 'manager', pg_temp.k('MA'), true, null),
  (pg_temp.k('EBA'), 'Bara Ficticio', 'barman', pg_temp.k('BA'), true, null);

insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
select 'pc3a', n, u, 'barra', 'licores', (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1),
       pg_temp.k('OW'), 'owner', case when u = 'g' then 'g' end, case when u = 'g' then 1 end, case when u = 'g' then 'medida' end
  from (values ('Ficticio C3 P1', 'botella'), ('Ficticio C3 P2', 'g'), ('Ficticio C3 P3', 'botella'), ('Ficticio C3 P4', 'botella')) v(n, u);
insert into _kc3 (k, id) select 'P' || right(nombre, 1), id from public.inv_productos where nombre like 'Ficticio C3 P_';
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en) values
  ('00000000-0000-4000-8c03-00000000011a', 'pc3a', 'barra', 'Estante ficticio', 1, pg_temp.k('OW'), '2026-10-01 08:00-06'),
  ('00000000-0000-4000-8c03-00000000022a', 'pc3a', 'barra', 'Heladera ficticia', 2, pg_temp.k('OW'), '2026-10-01 08:00-06');
insert into _kc3 values ('LA1', '00000000-0000-4000-8c03-00000000011a'), ('LA2', '00000000-0000-4000-8c03-00000000022a');
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por) values
  ('pc3a', pg_temp.k('LA1'), pg_temp.k('P1'), 1, pg_temp.k('OW')), ('pc3a', pg_temp.k('LA1'), pg_temp.k('P2'), 2, pg_temp.k('OW')),
  ('pc3a', pg_temp.k('LA2'), pg_temp.k('P3'), 1, pg_temp.k('OW')), ('pc3a', pg_temp.k('LA2'), pg_temp.k('P4'), 2, pg_temp.k('OW'));

insert into _kc3 values ('V11', gen_random_uuid()), ('V12', gen_random_uuid()), ('V21', gen_random_uuid()), ('V22', gen_random_uuid());
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en, aprobado_por, aprobado_en) values
  (pg_temp.k('V11'), 'pc3a', 'barra', pg_temp.k('LA1'), '2026-11-02', pg_temp.k('EBA'), pg_temp.k('BA'), 'completo', '2026-11-02 08:00-06', pg_temp.k('MA'), '2026-11-02 12:00-06'),
  (pg_temp.k('V12'), 'pc3a', 'barra', pg_temp.k('LA2'), '2026-11-02', pg_temp.k('EBA'), pg_temp.k('BA'), 'completo', '2026-11-02 08:10-06', pg_temp.k('MA'), '2026-11-02 12:00-06'),
  (pg_temp.k('V21'), 'pc3a', 'barra', pg_temp.k('LA1'), '2026-11-09', pg_temp.k('EM'), pg_temp.k('MA'), 'completo', '2026-11-09 08:00-06', null, null),
  (pg_temp.k('V22'), 'pc3a', 'barra', pg_temp.k('LA2'), '2026-11-09', pg_temp.k('EBA'), pg_temp.k('BA'), 'parcial', '2026-11-09 08:20-06', null, null);
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, gramos_confirmado, fuera_banda, fuera_confirmado) values
  (pg_temp.k('V11'), pg_temp.k('P1'), 6, false, false, false), (pg_temp.k('V11'), pg_temp.k('P2'), 100, false, false, false),
  (pg_temp.k('V12'), pg_temp.k('P3'), 1, false, false, false), (pg_temp.k('V12'), pg_temp.k('P4'), 2, false, false, false),
  (pg_temp.k('V21'), pg_temp.k('P1'), 4, false, true, true), (pg_temp.k('V21'), pg_temp.k('P2'), 20, true, false, false),
  (pg_temp.k('V22'), pg_temp.k('P3'), 0, false, false, false);
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha,
                                    proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
select 'pc3a', t, pg_temp.k(p), c, 1000, 'CRC', 1, f::date, '0000000c3', 'foto', 'foto:tc3:' || n, 'foto:tc3:' || n, 1, c, e
  from (values (1, 'compra', 'P1', 2, '2026-11-03', 'vigente'), (2, 'compra', 'P1', 10, '2026-11-09', 'vigente'),
               (3, 'compra', 'P1', 5, '2026-11-04', 'a_confirmar'), (4, 'nc', 'P2', -150, '2026-11-05', 'vigente')) v(n, t, p, c, f, e);

-- ── Casos ─────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('C1 manager A: revisión D2 trae los 2 lugares, origen sesión, ⚑ 1',
  (select jsonb_array_length(x) = 2 and x->0->>'origen' = 'sesion' and (x->0->>'fuera_banda')::int = 1
          and x->1->>'tipo' = 'parcial' and x->0->'sesion'->>'id' = pg_temp.k('MA')::text
     from (select pg_temp.como(pg_temp.k('MA'), $q$public.inv_conteo_revision('pc3a', 'barra', '2026-11-09')$q$) x) s));
select pg_temp.r('C2 I16: quien contó (MA) no aprueba → 42501 con «I16»',
  (select pg_temp.err(x) = '42501' and x->>'error' like '%I16%'
     from (select pg_temp.como(pg_temp.k('MA'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('V21'))) x) s));
select pg_temp.r('C3 un parcial no se aprueba → P0001',
  (select pg_temp.err(x) = 'P0001' and x->>'error' like '%no se aprueba%'
     from (select pg_temp.como(pg_temp.k('MA2'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('V22'))) x) s));
select pg_temp.r('C4 manager de OTRO local: revisión, stock y aprobar → 42501',
  pg_temp.err(pg_temp.como(pg_temp.k('MB'), $q$public.inv_conteo_revision('pc3a', 'barra', '2026-11-09')$q$)) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), $q$public.inv_stock('pc3a', 'barra', '2026-11-08')$q$)) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('V21')))) = '42501');
select pg_temp.r('C5 manager de otro local: lecturas directas vacías (envíos, líneas, movimientos)',
  coalesce((pg_temp.como(pg_temp.k('MB'), $q$select count(*) from public.inv_conteo_envios where location_id = 'pc3a'$q$))::int, -1) = 0
  and coalesce((pg_temp.como(pg_temp.k('MB'), format('select count(*) from public.inv_conteo_lineas where envio_id = %L', pg_temp.k('V21'))))::int, -1) = 0
  and coalesce((pg_temp.como(pg_temp.k('MB'), $q$select count(*) from public.inv_movimientos where location_id = 'pc3a'$q$))::int, -1) = 0);
select pg_temp.r('C6 contador: lee revisión y stock; aprobar → 42501',
  jsonb_array_length(pg_temp.como(pg_temp.k('CO'), $q$public.inv_conteo_revision('pc3a', 'barra', '2026-11-09')$q$)) = 2
  and pg_temp.como(pg_temp.k('CO'), $q$public.inv_stock('pc3a', 'barra', '2026-11-08')$q$) ? 'productos'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('V21')))) = '42501');
select pg_temp.r('C7 barman: sin revisión ni stock (42501)',
  pg_temp.err(pg_temp.como(pg_temp.k('BA'), $q$public.inv_conteo_revision('pc3a', 'barra', '2026-11-09')$q$)) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('BA'), $q$public.inv_stock('pc3a', 'barra', '2026-11-08')$q$)) = '42501');
-- Las lecturas del detalle, como las hace la pantalla (manager A)
select pg_temp.r('C8 detalle: líneas con marcas ⚑ y gramos',
  (select (x->>'n')::int = 2 and (x->>'fb')::int = 1 and (x->>'gr')::int = 1
     from (select pg_temp.como(pg_temp.k('MA'), format($q$select jsonb_build_object('n', count(*), 'fb', count(*) filter (where fuera_banda and fuera_confirmado), 'gr', count(*) filter (where gramos_confirmado))
       from public.inv_conteo_lineas where envio_id = %L$q$, pg_temp.k('V21'))) x) s));
select pg_temp.r('C9 vez pasada = último completo vigente aprobado anterior (V11, 2-nov)',
  (select x->>'id' = pg_temp.k('V11')::text and x->>'fecha_conteo' = '2026-11-02'
     from (select pg_temp.como(pg_temp.k('MA'), format($q$select to_jsonb(e) from (select id, fecha_conteo from public.inv_conteo_envios
       where lugar_id = %L and fecha_conteo < '2026-11-09' and estado = 'vigente' and tipo = 'completo' and aprobado_en is not null
       order by fecha_conteo desc limit 1) e$q$, pg_temp.k('LA1'))) x) s));
select pg_temp.r('C10 consumo P1 en LA1 = 6 + 2 − 4 = 4 (compra del día D2 afuera, a confirmar aparte)',
  (select (x->>'compras')::numeric = 2 and (x->>'a_conf')::int = 1 and 6 + (x->>'compras')::numeric - 4 = 4
     from (select pg_temp.como(pg_temp.k('MA'), format($q$select jsonb_build_object(
       'compras', coalesce(sum(cantidad) filter (where estado = 'vigente' and tipo in ('compra', 'nc')), 0),
       'a_conf', count(*) filter (where estado = 'a_confirmar'))
       from public.inv_movimientos where location_id = 'pc3a' and producto_id = %L
        and coalesce((recibido_en at time zone 'America/Costa_Rica')::date, fecha) >= '2026-11-02'
        and coalesce((recibido_en at time zone 'America/Costa_Rica')::date, fecha) < '2026-11-09'$q$, pg_temp.k('P1'))) x) s));
select pg_temp.r('C11 stock 8-nov: P1 = 8 · P2 = −50 negativo · P1 con 1 compra a confirmar',
  (select (p1->>'stock')::numeric = 8 and (p1->>'compras_a_confirmar')::int = 1 and (p2->>'stock')::numeric = -50
          and (p2->>'negativo')::boolean and (p1->>'negativo')::boolean = false
     from (select (select e from jsonb_array_elements(x->'productos') e where e->>'producto_id' = pg_temp.k('P1')::text) p1,
                  (select e from jsonb_array_elements(x->'productos') e where e->>'producto_id' = pg_temp.k('P2')::text) p2
             from (select pg_temp.como(pg_temp.k('OW'), $q$public.inv_stock('pc3a', 'barra', '2026-11-08')$q$) x) s0) s));
select pg_temp.r('C12 otro manager del local aprueba LA1 D2; no ancla (LA2 parcial)',
  (select (x->>'aprobado')::boolean and (x->>'area_anclada')::boolean = false
     from (select pg_temp.como(pg_temp.k('MA2'), format('public.inv_conteo_aprobar(%L)', pg_temp.k('V21'))) x) s));
select pg_temp.r('C13 tras aprobar: la revisión muestra quién aprobó',
  (select x->0->'aprobado_por'->>'id' = pg_temp.k('MA2')::text
     from (select pg_temp.como(pg_temp.k('OW'), $q$public.inv_conteo_revision('pc3a', 'barra', '2026-11-09')$q$) x) s));
select pg_temp.r('C14 empleados del usuario (para I16 del aparato): MA ve su ficha',
  (pg_temp.como(pg_temp.k('MA'), format($q$select count(*) from public.employees where profile_id = %L$q$, pg_temp.k('MA'))))::int = 1);

-- Resultado como excepción: corta la transacción (nada queda) y se lee igual por el conector. 14 casos esperados.
do $fin$
declare v text; v_mal int; v_tot int;
begin
  select string_agg(n || ' ' || case when ok then 'OK   ' else 'FALLA' end || ' ' || caso, E'\n' order by n),
         count(*) filter (where not ok), count(*) into v, v_mal, v_tot from _rc3;
  raise exception 'C3 RESUMEN: % de % fallan (esperados 14)%', v_mal, v_tot, E'\n' || v;
end $fin$;
rollback;
