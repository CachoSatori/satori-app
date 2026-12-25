-- 261_pruebas · Mi Rendimiento sin la venta total del personal: facturas y ventas_dias cerradas al personal, pos_mi_dias
-- en promedios, «Ver como» = lo mismo que el empleado (días, equipo, competencia), ranking por venta por persona.
-- STAGING (ledger ≥ 257) en UNA transacción descartada: aplica la 261, corre la batería (y las mutaciones, cada una en un
-- SAVEPOINT), mide P2, aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/261_pruebas.py --armar (imprime el SQL para el conector).
--
-- MARCADORES: «-- @@261@@» → cuerpo de la 261 sin begin/commit · «-- @@261MUT@@» → las mutaciones · «-- @@261R@@» →
-- cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Local santa-teresa, días de 2030 (no hay facturas reales). Usuarios (JWT simulado): OW owner (el primero
-- activo) · CO contador · MS manager de santa-teresa (empleado E3) · SA salonero (E1, login 981) · SB salonero (E2) ·
-- SC salonero (E5, debajo de la muestra). Empleados E1..E5 con logins 981..985.
begin;
create temp table _r261 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r261 to anon, authenticated;
grant usage on sequence _r261_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r261 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k261 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k261 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k261 where k = p_k $f$;
create function pg_temp.t(p_k text) returns text language sql stable as $f$ select txt from _k261 where k = p_k $f$;
insert into _k261 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8258-0000000000c0'), ('MS', '00000000-0000-4000-8258-0000000000a1'),
  ('SA', '00000000-0000-4000-8258-00000000005a'), ('SB', '00000000-0000-4000-8258-00000000005b'),
  ('SC', '00000000-0000-4000-8258-00000000005c');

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

-- Huellas de ANTES (vuelta atrás) y P2 de antes.
insert into _k261 (k, txt) values
  ('cash0', (select count(*)::text from public.cash_movements)),
  ('md5tk', (select md5(prosrc) from pg_proc where oid = 'public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)'::regprocedure)),
  ('md5ln', (select md5(prosrc) from pg_proc where oid = 'public.pos_ventas_lineas(uuid[],integer,integer)'::regprocedure)),
  ('md5mre', (select md5(prosrc) from pg_proc where oid = 'public.pos_mi_rendimiento_equipo(text,date,date)'::regprocedure)),
  ('owtk0', md5(pg_temp.como((select id from _k261 where k = 'OW'), $q$(select jsonb_agg(x order by x.id) from public.pos_ventas_tickets_rango('santa-teresa', '2026-11-01', '2026-11-08') x)$q$)::text)),
  ('mre0', (pg_temp.como((select id from _k261 where k = 'OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-11-01', '2026-11-30')$q$) - 'ranking' - 'ranking_motivo' - 'muestra_min')::text);

-- @@261@@   (aquí va el cuerpo de la 261 sin begin/commit)

-- ── 1. Usuarios y empleados ficticios ────────────────────────────────────────────────────────────────────────
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k261 where k in ('CO', 'MS', 'SA', 'SB', 'SC');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MS', 'manager'), ('SA', 'salonero'), ('SB', 'salonero'), ('SC', 'salonero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k261 where k in ('CO', 'MS', 'SA', 'SB', 'SC'));
insert into public.profile_locations (profile_id, location_id) values
  (pg_temp.k('MS'), 'santa-teresa'), (pg_temp.k('SA'), 'santa-teresa'), (pg_temp.k('SB'), 'santa-teresa'), (pg_temp.k('SC'), 'santa-teresa');
insert into _k261 (k, txt) values ('logins_libres', (select (count(*) = 0)::text from public.pos_login_empleado
  where location_id = 'santa-teresa' and login in ('981', '982', '983', '984', '985')));
do $emp$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  insert into public.employees (id, full_name, role, location_id, pos_login, profile_id, is_active)
  select ('00000000-0000-4000-8258-00000000000' || i)::uuid, 'Zzm261 E' || i, 'salonero', 'santa-teresa', '98' || i,
         case i when 1 then pg_temp.k('SA') when 2 then pg_temp.k('SB') when 3 then pg_temp.k('MS') when 5 then pg_temp.k('SC') end, true
    from generate_series(1, 5) i;
  perform set_config('request.jwt.claims', '', true);
end $emp$;
insert into _k261 (k, id) values ('E1', '00000000-0000-4000-8258-000000000001');

-- ── 2. Facturas ficticias. f(nro, instante CR, salonero, canal, pax) y l(nro, código, familia, cantidad, monto) ─
create function pg_temp.f(p_nro text, p_en text, p_sal text, p_canal text, p_pax int) returns void language sql as $f$
  insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, fecha_cierra, estado, canal, salonero_login,
    registrado_por, cajero_login, numero_pedido, con_servicio, pax_articulo, pax, pax_alerta, total_crc)
  values ('santa-teresa', 'Z261-' || p_nro, (p_en || '-06')::timestamptz, (p_en || '-06')::timestamptz + interval '2 hours', 'C',
    p_canal, p_sal, 'salonero', '222', p_nro, true, p_pax, p_pax, 'ok', 1) $f$;
create function pg_temp.l(p_nro text, p_cod text, p_fam int, p_cant numeric, p_monto numeric) returns void language sql as $f$
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia)
  select t.id, p_cod, 'Ficticio ' || p_cod, p_cant, case when p_cant = 0 then 0 else p_monto / p_cant end, p_monto, p_fam
    from public.pos_ndf_tickets t where t.local = 'santa-teresa' and t.numero_factura = 'Z261-' || p_nro $f$;
-- 2030-02-04 (un día: muestra mínima = 10 personas). Por VENTA el orden es E5 > E2 = E3 > E1 > E4; por VENTA POR PERSONA
-- (solo los que llegan a 10 personas) es E2 (30.000) > E1 (20.000) > E3 (15.000) > E4 (10.000); E5 (5 personas) no entra.
select pg_temp.f('A1', '2030-02-04 19:00', '981', 'salon', 12); select pg_temp.l('A1', '121', 2, 12, 240000);
select pg_temp.f('A2', '2030-02-04 19:00', '982', 'salon', 10); select pg_temp.l('A2', '121', 2, 10, 300000);
select pg_temp.f('A3', '2030-02-04 19:00', '983', 'salon', 20); select pg_temp.l('A3', '121', 2, 20, 300000);
select pg_temp.f('A4', '2030-02-04 19:00', '984', 'salon', 10); select pg_temp.l('A4', '121', 2, 10, 100000);
select pg_temp.f('A5', '2030-02-04 19:00', '985', 'salon', 5);  select pg_temp.l('A5', '121', 2, 5, 400000);
-- 2030-02-05, solo E1: un delivery (bebidas) y una mesa sin personas cargadas. Venta 19.050 = 10.000 delivery + 9.050 salón.
select pg_temp.f('B1', '2030-02-05 13:00', '981', 'delivery', 0); select pg_temp.l('B1', '49', 5, 4, 10000);
select pg_temp.f('B2', '2030-02-05 14:00', '981', 'salon', 0);    select pg_temp.l('B2', '121', 2, 2, 9050);
-- Competencia ficticia (en el pasado, para que tenga días): E1 3 uds, E2 5 uds del producto; E3 y E4 0.
select pg_temp.f('C1', '2026-12-01 19:00', '981', 'salon', 2); select pg_temp.l('C1', 'Z261P', 2, 3, 3000);
select pg_temp.f('C2', '2026-12-01 19:00', '982', 'salon', 2); select pg_temp.l('C2', 'Z261P', 2, 5, 5000);
insert into public.ventas_comps (data) values (jsonb_build_object('id', 'z261', 'nombre', 'Ficticia 261', 'inicio', '2026-12-01',
  'fin', '2026-12-02', 'parts', jsonb_build_array('Zzm261 E1', 'Zzm261 E2', 'Zzm261 E3', 'Zzm261 E4'),
  'prods', jsonb_build_array(jsonb_build_object('name', 'FICTICIO Z261P', 'pts', 1))));
-- H1: una fila ficticia de ventas_dias (la tabla vieja del xls) con la venta de cada salonero.
insert into public.ventas_dias (session_date, file_name, data) values ('2030-02-04', 'ficticio-261.xls',
  '{"saloneros": {"ANA": {"total": 100000, "salon": 90000}}}'::jsonb);
insert into _k261 (k, txt) values ('vd_total', (select count(*)::text from public.ventas_dias));

-- ── 3. Casos (una función: las mutaciones la repiten con una función rota) ─────────────────────────────────────
create function pg_temp.n(p jsonb) returns int language sql as $f$
  select case when jsonb_typeof(p) = 'array' then jsonb_array_length(p) else -1 end $f$;
create function pg_temp.dias(p_uid uuid, p_emp text default 'null') returns jsonb language sql as $f$
  select pg_temp.como(p_uid, format($q$(select coalesce(jsonb_agg(to_jsonb(x) order by x.dia), '[]'::jsonb)
    from public.pos_mi_dias('santa-teresa', '2030-02-01', '2030-02-10', %s::uuid) x)$q$, p_emp)) $f$;
create function pg_temp.tk(p_uid uuid) returns int language sql as $f$
  select coalesce(pg_temp.n(pg_temp.como(p_uid, $q$(select coalesce(jsonb_agg(x.id), '[]'::jsonb)
    from public.pos_ventas_tickets_rango('santa-teresa', '2030-02-04 00:00-06', '2030-02-06 00:00-06') x)$q$)), -1) $f$;
-- Los ids se arman como dueño de la base (el personal no lee pos_ndf_tickets por RLS: si se armaran adentro, la prueba
-- daría 0 filas aunque la función dejara pasar al personal).
create function pg_temp.lns(p_uid uuid) returns int language sql as $f$
  select coalesce(pg_temp.n(pg_temp.como(p_uid, format($q$(select coalesce(jsonb_agg(x.ticket_id), '[]'::jsonb)
    from public.pos_ventas_lineas(%L::uuid[]) x)$q$,
    (select array_agg(t.id) from public.pos_ndf_tickets t where t.numero_factura like 'Z261-%')))), -1) $f$;

create function pg_temp.vd(p_uid uuid) returns int language sql as $f$
  select coalesce((pg_temp.como(p_uid, $q$(select count(*) from public.ventas_dias)$q$))::text::int, -1) $f$;
create function pg_temp.casos() returns void language plpgsql as $casos$
declare j jsonb; d1 jsonb; d2 jsonb; e jsonb; v text;
begin
  delete from _r261;

  -- 01 el personal ya no lee facturas ni líneas (cada una traía su venta); owner, contador y manager sí
  perform pg_temp.r('01 facturas y líneas: personal 0 filas; owner, contador y manager las leen',
    pg_temp.tk(pg_temp.k('SA')) = 0 and pg_temp.lns(pg_temp.k('SA')) = 0 and pg_temp.tk(pg_temp.k('SC')) = 0
    and pg_temp.tk(pg_temp.k('OW')) = 7 and pg_temp.tk(pg_temp.k('CO')) = 7 and pg_temp.tk(pg_temp.k('MS')) = 7
    and pg_temp.lns(pg_temp.k('OW')) = 9 and pg_temp.lns(pg_temp.k('MS')) = 9,   -- 7 líneas de 2030 + las 2 de la competencia
    format('SA %s/%s SC %s OW %s/%s CO %s MS %s/%s', pg_temp.tk(pg_temp.k('SA')), pg_temp.lns(pg_temp.k('SA')),
      pg_temp.tk(pg_temp.k('SC')), pg_temp.tk(pg_temp.k('OW')), pg_temp.lns(pg_temp.k('OW')), pg_temp.tk(pg_temp.k('CO')),
      pg_temp.tk(pg_temp.k('MS')), pg_temp.lns(pg_temp.k('MS'))));

  -- 02 pos_mi_dias del salonero: solo promedios redondeados a ₡100, unidades y personas; nunca un monto sin dividir
  j := pg_temp.dias(pg_temp.k('SA'));
  d1 := j->0; d2 := j->1;
  perform pg_temp.r('02 mis días: columnas fijas, sin venta total; día con personas',
    pg_temp.n(j) = 2
    and (select array_agg(k order by k) from jsonb_object_keys(d1) k)
        = array['bebida', 'dia', 'ibeb', 'icom', 'pax', 'plato', 'prods', 'salon_item', 'salon_pax', 'total_item']
    and d1->>'dia' = '2030-02-04' and (d1->>'pax')::numeric = 12 and (d1->>'icom')::numeric = 12
    and (d1->>'salon_pax')::numeric = 20000 and (d1->>'total_item')::numeric = 20000 and (d1->>'plato')::numeric = 20000
    and d1->'bebida' = 'null'::jsonb and d1->'salon_item' = 'null'::jsonb
    and d1->'prods' = '[["FICTICIO 121", 12, 2]]'::jsonb
    and j::text !~ '240000', j::text);

  -- 03 día sin personas: venta de salón por ítem (solo ahí), ticket/ítem, prom/plato (4.525 → 4.500) y prom/bebida; nunca 19.050, 10.000 ni 9.050
  perform pg_temp.r('03 día sin personas: salón por ítem, sin montos crudos',
    d2->>'dia' = '2030-02-05' and (d2->>'pax')::numeric = 0 and d2->'salon_pax' = 'null'::jsonb
    and (d2->>'salon_item')::numeric = 1500 and (d2->>'total_item')::numeric = 3200
    and (d2->>'plato')::numeric = 4500 and (d2->>'bebida')::numeric = 2500
    and d2::text !~ '(19050|10000|9050)', d2::text);

  -- 04 «Ver como»: el owner recibe EXACTAMENTE lo del salonero; nadie más puede pedir otro empleado; anon nada
  e := pg_temp.dias(pg_temp.k('OW'), quote_literal(pg_temp.k('E1')));
  perform pg_temp.r('04 ver como = lo del salonero; salonero, manager y contador no; anon no',
    e = j and pg_temp.err(pg_temp.dias(pg_temp.k('SB'), quote_literal(pg_temp.k('E1')))) = '42501'
    and pg_temp.err(pg_temp.dias(pg_temp.k('MS'), quote_literal(pg_temp.k('E1')))) = '42501'
    and pg_temp.err(pg_temp.dias(pg_temp.k('CO'), quote_literal(pg_temp.k('E1')))) = '42501'
    and pg_temp.err(pg_temp.dias(null)) = '42501',
    left(e::text, 300));

  -- 05 cada uno lo suyo: SB solo sus días; un rango de más de 411 días se rechaza
  j := pg_temp.dias(pg_temp.k('SB'));
  perform pg_temp.r('05 SB solo lo suyo; rango > 411 días rechazado',
    pg_temp.n(j) = 1 and (j->0->>'salon_pax')::numeric = 30000
    and pg_temp.err(pg_temp.como(pg_temp.k('SA'), $q$(select count(*) from public.pos_mi_dias('santa-teresa', '2029-01-01', '2030-02-20'))$q$)) = '22023',
    j::text);

  -- 06 ranking por venta por persona con muestra mínima (10 personas en un día): SA 2.º de 4 (E5 no entra)
  j := pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-02-04', '2030-02-04')$q$);
  perform pg_temp.r('06 ranking: 2.º de 4 en venta por persona (por venta sería 4.º de 5)',
    j->'ranking' = '{"de": 4, "por": "venta_por_persona", "posicion": 2, "muestra_min": 10}'::jsonb
    and j->'ranking_motivo' = 'null'::jsonb and (j->>'muestra_min')::int = 10, j::text);

  -- 07 debajo de la muestra: sin posición y con el motivo; el personal no recibe la posición por ventas, gerencia sí
  e := pg_temp.como(pg_temp.k('SC'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-02-04', '2030-02-04')$q$);
  perform pg_temp.r('07 muestra chica sin posición; mi_posicion.ventas solo gerencia',
    e->'ranking' = 'null'::jsonb and e->>'ranking_motivo' = 'muestra_chica'
    and not (j->'equipo'->'mi_posicion' ? 'ventas') and (j->'equipo'->'mi_posicion' ? 'prom_pax')
    and (pg_temp.como(pg_temp.k('MS'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-02-04', '2030-02-04')$q$)->'equipo'->'mi_posicion' ? 'ventas'),
    e::text);

  -- 11 H1: ventas_dias (venta por día de cada salonero, xls) solo para gerencia; todo el personal 0 filas
  perform pg_temp.r('11 ventas_dias: personal 0 filas; owner, manager y contador todas',
    pg_temp.vd(pg_temp.k('SA')) = 0 and pg_temp.vd(pg_temp.k('SC')) = 0
    and pg_temp.vd(pg_temp.k('OW'))::text = pg_temp.t('vd_total') and pg_temp.vd(pg_temp.k('MS'))::text = pg_temp.t('vd_total')
    and pg_temp.vd(pg_temp.k('CO'))::text = pg_temp.t('vd_total'),
    format('SA %s SC %s OW %s MS %s CO %s de %s', pg_temp.vd(pg_temp.k('SA')), pg_temp.vd(pg_temp.k('SC')), pg_temp.vd(pg_temp.k('OW')),
      pg_temp.vd(pg_temp.k('MS')), pg_temp.vd(pg_temp.k('CO')), pg_temp.t('vd_total')));

  -- 12 H3: «Ver como» del owner = EXACTAMENTE lo del salonero en el equipo y en la competencia; nadie más puede pedirlo
  j := pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-02-04', '2030-02-04')$q$);
  e := pg_temp.como(pg_temp.k('OW'), format($q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-02-04', '2030-02-04', %L::uuid)$q$, pg_temp.k('E1')));
  d1 := pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_competencia('santa-teresa', 'z261')$q$);
  d2 := pg_temp.como(pg_temp.k('OW'), format($q$public.pos_mi_competencia('santa-teresa', 'z261', %L::uuid)$q$, pg_temp.k('E1')));
  perform pg_temp.r('12 ver como: equipo y competencia idénticos a los del salonero; salonero y manager no',
    j ? 'ranking' and e = j and d1->>'participa' = 'true' and (d1->>'posicion')::int = 2 and d2 = d1
    and pg_temp.err(pg_temp.como(pg_temp.k('SB'), format($q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-02-04', '2030-02-04', %L::uuid)$q$, pg_temp.k('E1')))) = '42501'
    and pg_temp.err(pg_temp.como(pg_temp.k('MS'), format($q$public.pos_mi_competencia('santa-teresa', 'z261', %L::uuid)$q$, pg_temp.k('E1')))) = '42501',
    left(e::text, 200) || ' ## ' || left(d2::text, 200));
end $casos$;

select pg_temp.casos();
insert into _k261 (k, txt) select 'base', string_agg(caso || ' ' || ok, ' | ' order by n) from _r261;
select pg_temp.r('00 preparación: logins ficticios libres', pg_temp.t('logins_libres') = 'true');

-- @@261MUT@@   (las mutaciones: cada una en un SAVEPOINT, tiene que hacer caer sus casos)

-- ── 4. Lo que no cambia para gerencia (paridad) y P2 ───────────────────────────────────────────────────────────
select pg_temp.r('08 owner: facturas idénticas; equipo idéntico salvo el ranking; caja sin tocar',
  md5(pg_temp.como(pg_temp.k('OW'), $q$(select jsonb_agg(x order by x.id) from public.pos_ventas_tickets_rango('santa-teresa', '2026-11-01', '2026-11-08') x)$q$)::text) = pg_temp.t('owtk0')
  and (pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-11-01', '2026-11-30')$q$) - 'ranking' - 'ranking_motivo' - 'muestra_min')::text = pg_temp.t('mre0')
  and (select count(*)::text from public.cash_movements) = pg_temp.t('cash0'));
do $p2$ declare t0 timestamptz; v text; n int; m int; emp uuid; begin
  -- P2: el salonero real con más facturas en los últimos 400 días (lo que pide la pantalla), como owner en «Ver como»
  -- (mismo cálculo que para el salonero).
  select v.employee_id into emp from public.pos_login_empleado v
    join public.pos_ndf_tickets t on btrim(t.salonero_login) = v.login and t.local = v.location_id
   where v.location_id = 'santa-teresa' and t.estado = 'C' and t.fecha_registra > now() - interval '400 days'
   group by 1 order by count(*) desc limit 1;
  t0 := clock_timestamp();
  n := (pg_temp.como(pg_temp.k('OW'), format($q$(select count(*) from public.pos_mi_dias('santa-teresa', current_date - 400, current_date, %L::uuid))$q$, emp)))::text::int;
  v := format('pos_mi_dias 400 días: %s días en %s ms', n, round(extract(epoch from clock_timestamp() - t0) * 1000));
  t0 := clock_timestamp();
  perform pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', current_date - 400, current_date)$q$);
  v := v || format(' · equipo 401 días en %s ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
  select count(*) into m from public.pos_ndf_tickets where local = 'santa-teresa' and estado = 'C' and fecha_registra > now() - interval '400 days';
  v := v || format(' · %s facturas del local en 400 días', m);
  perform pg_temp.r('09 P2 (medición)', n > 0, v);
end $p2$;

-- ── 5. Vuelta atrás ────────────────────────────────────────────────────────────────────────────────────────────
-- @@261R@@   (aquí va el cuerpo de scripts/sql/261_rollback.sql sin begin/commit)
select pg_temp.r('10 rollback: las tres funciones con el md5 de antes; sin pos_mi_dias; el personal vuelve a leer sus facturas',
  (select md5(prosrc) from pg_proc where oid = 'public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)'::regprocedure) = pg_temp.t('md5tk')
  and (select md5(prosrc) from pg_proc where oid = 'public.pos_ventas_lineas(uuid[],integer,integer)'::regprocedure) = pg_temp.t('md5ln')
  and (select md5(prosrc) from pg_proc where oid = 'public.pos_mi_rendimiento_equipo(text,date,date)'::regprocedure) = pg_temp.t('md5mre')
  and to_regprocedure('public.pos_mi_dias(text,date,date,uuid)') is null
  and pg_temp.tk(pg_temp.k('SA')) = 3
  and pg_temp.vd(pg_temp.k('SA'))::text = pg_temp.t('vd_total'));

do $$
declare v_esp constant int := 13; v_tot int; v_ok int; v_lista text;
begin
  select count(*), count(*) filter (where ok), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where not ok)
    into v_tot, v_ok, v_lista from _r261;
  if v_tot <> v_esp or v_ok <> v_tot or coalesce(current_setting('t261.mut', true), '') ~ '(NO MUERDE|MAL)' then
    raise exception '261-FALLAN: % · pasaron % de % (esperados %) · % · fallas: %', coalesce(v_lista, '-'), v_ok, v_tot, v_esp,
      coalesce(current_setting('t261.mut', true), 'sin mutaciones'),
      (select string_agg(left(caso, 3) || ': ' || left(coalesce(detalle, '-'), 400), ' ## ') from _r261 where not ok);
  end if;
  raise exception '261-OK: pasaron % de % · P2 % · %', v_ok, v_esp, (select detalle from _r261 where caso like '09 %'),
    coalesce(current_setting('t261.mut', true), 'sin mutaciones');
end $$;
rollback;
