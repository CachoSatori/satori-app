-- 301_pruebas · Aprobar un conteo a medias. UNA transacción descartada: aplica la 301, siembra locales ficticios, corre los
-- casos y las mutaciones (función rota a propósito en una subtransacción que se deshace), aplica el rollback CON parciales
-- aprobados y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/301_pruebas.py.
-- Resultado: «301-OK …» o «301-FALLAN …». Todo ficticio. `_inv_conteo_fecha` se reemplaza (solo acá) por «el mismo día», para
-- que guardar un conteo funcione cualquier día de la semana.
--
-- p301a · Cocina. A = 2026-11-02, B = 2026-11-09. C1 (completo) · C2 (a medias en B).
--   P1 C1+C2 con número en los dos  · P2 C2 con número · P3 C2 SIN número · P4 C1+C2, sin número en C2 · P5 C1
-- p301c · forma de Cocina del 14-dic: 146 productos, 10 lugares completos (87 productos) y 3 a medias (39 con número, 20 sin).
-- p301t · «hoy»: guardar, aprobar a medias y seguir contando.   p301d · fechas por defecto.
begin;
-- @@301@@
create temp table _r301 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r301 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k301 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
grant select on _k301 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k301 where k = p_k $f$;
insert into _k301 (k) values ('OW'), ('CO'), ('MA'), ('MB'), ('SA'), ('IN'), ('E1'), ('E2');
create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable set search_path = public, pg_temp as $$ select p_dia $$;

insert into public.locations (id, name) values ('p301a', 'Local Ficticio 301 A'), ('p301c', 'Local Ficticio 301 C'),
  ('p301t', 'Local Ficticio 301 T'), ('p301d', 'Local Ficticio 301 D');
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio 301 ' || k)::jsonb from _k301 where k not in ('E1', 'E2');
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true),
               ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k301);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p301a', true), (pg_temp.k('MA'), 'p301t', false), (pg_temp.k('MB'), 'p301c', true);
insert into public.employees (id, full_name, role, is_active, location_id) values
  (pg_temp.k('E1'), 'Ficticio 301 cuenta', 'barman', true, 'p301a'), (pg_temp.k('E2'), 'Ficticio 301 cuenta hoy', 'barman', true, 'p301t');

-- ayudantes de siembra
create function pg_temp.lugar(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k301 (k) values (p_k) on conflict do nothing;
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
  values (pg_temp.k(p_k), p_local, p_area, 'Lugar ficticio ' || p_k, 0, pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06') $f$;
create function pg_temp.prod(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k301 (k) values (p_k) on conflict do nothing;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol)
  values (pg_temp.k(p_k), p_local, 'Producto ficticio ' || p_k, 'botella', p_area,
          case p_area when 'barra' then 'licores' else 'alimentos' end, case p_area when 'barra' then 'licores' else 'alimentos' end,
          true, pg_temp.k('OW'), 'owner') $f$;
create function pg_temp.asig(p_prod text, p_lugar text) returns void language sql as $f$
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en)
  select lg.location_id, lg.id, pg_temp.k(p_prod), 0, true, pg_temp.k('OW'), timestamptz '2026-07-01 12:00-06'
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar) $f$;
create function pg_temp.envio(p_lugar text, p_fecha date, p_tipo text, p_aprob boolean) returns void language sql as $f$
  insert into _k301 (k) values (p_lugar || '@' || p_fecha) on conflict do nothing;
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
  select p.location_id, p_tipo, p.id, p_cant, p_costo, 'CRC', 1, p_fecha, p_recibido, 'prov-301', 'foto', 'p301-' || gen_random_uuid(),
         'p301-' || gen_random_uuid(), 1, p_cant, p_estado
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

create function pg_temp.aprobar(p_quien text, p_envio uuid) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_aprobar(%L)', p_envio)) $f$;
create function pg_temp.vig(p_lugar text) returns public.inv_conteo_envios language sql as $f$
  select e from public.inv_conteo_envios e where e.lugar_id = pg_temp.k(p_lugar) and e.estado = 'vigente' and e.tipo <> 'prueba'
   order by e.fecha_conteo desc limit 1 $f$;
create function pg_temp.falta(p jsonb, p_prod text) returns jsonb language sql as $f$ select pg_temp.fila(p, p_prod)->'faltan_hasta' $f$;

-- ── p301a: consumo ──
select pg_temp.lugar('C1', 'p301a', 'cocina'), pg_temp.lugar('C2', 'p301a', 'cocina');
select pg_temp.prod('P' || i, 'p301a', 'cocina') from generate_series(1, 5) i;
select pg_temp.asig(p, l) from (values ('P1', 'C1'), ('P1', 'C2'), ('P2', 'C2'), ('P3', 'C2'), ('P4', 'C1'), ('P4', 'C2'), ('P5', 'C1')) v(p, l);
select pg_temp.envio('C1', date '2026-11-02', 'completo', true), pg_temp.envio('C2', date '2026-11-02', 'completo', true),
       pg_temp.envio('C1', date '2026-11-09', 'completo', true), pg_temp.envio('C2', date '2026-11-09', 'parcial', false);
select pg_temp.lin(l, date '2026-11-02', p, c) from (values ('C1', 'P1', 5), ('C2', 'P1', 5), ('C2', 'P2', 6), ('C2', 'P3', 7),
  ('C1', 'P4', 8), ('C2', 'P4', 8), ('C1', 'P5', 9)) v(l, p, c);
select pg_temp.lin(l, date '2026-11-09', p, c) from (values ('C1', 'P1', 1), ('C2', 'P1', 2), ('C2', 'P2', 0), ('C1', 'P4', 3), ('C1', 'P5', 4)) v(l, p, c);
create temp table _j301 (k text primary key, j jsonb) on commit drop;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select j from _j301 where k = p_k $f$;
insert into _j301 values ('antes', pg_temp.cr('OW', 'p301a', 'cocina')),
  ('stock_antes', pg_temp.como(pg_temp.k('OW'), $$public.inv_stock('p301a', 'cocina', date '2026-11-10')$$)),
  ('anclas_antes', (select jsonb_agg(fecha) from public._inv_anclas('p301a', 'cocina', date '2026-11-10')));

select pg_temp.r('C01 parcial SIN aprobar: sus productos siguen «a_medias», sin total',
  pg_temp.falta(pg_temp.j('antes'), 'P2') = '[{"lugar": "Lugar ficticio C2", "estado": "a_medias"}]' and pg_temp.fila(pg_temp.j('antes'), 'P2')->'quedo' = 'null'
  and pg_temp.falta(pg_temp.j('antes'), 'P3')->0->>'estado' = 'a_medias', pg_temp.falta(pg_temp.j('antes'), 'P2')::text);

-- permisos y frenos ANTES de aprobar
create temp table _x301 on commit drop as select pg_temp.k('C2@2026-11-09') as id;
select pg_temp.r('A01 manager del local → 42501 (a medias, solo el owner)', pg_temp.err(pg_temp.aprobar('MA', id)) = '42501'
  and pg_temp.aprobar('MA', id)->>'error' like '%a medias%', pg_temp.aprobar('MA', id)::text) from _x301;
select pg_temp.r('A02 contador, salonero, manager de otro local, cuenta inactiva (rol NULL) y anon → 42501',
  (select bool_and(pg_temp.err(pg_temp.aprobar(q, id)) = '42501') from unnest(array['CO', 'SA', 'MB', 'IN']) q)
  and pg_temp.err(pg_temp.como(null, format('public.inv_conteo_aprobar(%L)', id))) = '42501') from _x301;
select pg_temp.r('A03 nada quedó aprobado con esos intentos', (pg_temp.vig('C2')).aprobado_en is null);
update public.inv_conteo_lineas set fuera_banda = true where envio_id = pg_temp.k('C2@2026-11-09') and producto_id = pg_temp.k('P1');
select pg_temp.r('A04 con un número «a confirmar» → P0001', pg_temp.aprobar('OW', id)->>'error' like 'P0001:%sin confirmar%') from _x301;
update public.inv_conteo_lineas set fuera_banda = false where envio_id = pg_temp.k('C2@2026-11-09');
update public.inv_conteo_envios set reconteo_motivo = 'ficticio', reconteo_por = pg_temp.k('MA'), reconteo_en = now() where id = pg_temp.k('C2@2026-11-09');
select pg_temp.r('A05 con reconteo pedido → P0001', pg_temp.aprobar('OW', id)->>'error' like 'P0001:%reconteo%') from _x301;
update public.inv_conteo_envios set reconteo_motivo = null, reconteo_por = null, reconteo_en = null where id = pg_temp.k('C2@2026-11-09');
update public.inv_conteo_envios set estado = 'reemplazado' where id = pg_temp.k('C2@2026-11-09');
select pg_temp.r('A06 reemplazado → P0001', pg_temp.aprobar('OW', id)->>'error' like 'P0001:%reemplazado%') from _x301;
update public.inv_conteo_envios set estado = 'vigente', tipo = 'prueba' where id = pg_temp.k('C2@2026-11-09');
select pg_temp.r('A07 prueba → P0001, y la regla de la tabla tampoco lo deja', pg_temp.aprobar('OW', id)->>'error' like 'P0001:%no se aprueba%') from _x301;
do $a07$ begin
  update public.inv_conteo_envios set aprobado_por = pg_temp.k('OW'), aprobado_en = now() where id = pg_temp.k('C2@2026-11-09');
  perform pg_temp.r('A08 CHECK: una prueba aprobada no entra ni a mano', false);
exception when check_violation then perform pg_temp.r('A08 CHECK: una prueba aprobada no entra ni a mano', true);
end $a07$;
update public.inv_conteo_envios set tipo = 'parcial' where id = pg_temp.k('C2@2026-11-09');

-- el owner aprueba (el envío salió de su propia sesión: la excepción I16 de la 295 sigue)
insert into _j301 select 'ap', pg_temp.aprobar('OW', id) from _x301;
select pg_temp.r('A09 el owner aprueba el parcial (aunque salió de su sesión) y vuelve tipo, contados 2 y sin contar 2, sin anclar',
  pg_temp.j('ap') @> '{"aprobado": true, "tipo": "parcial", "contados": 2, "sin_contar": 2, "area_anclada": false}'
  and (pg_temp.vig('C2')).aprobado_por = pg_temp.k('OW') and (pg_temp.vig('C2')).tipo = 'parcial', pg_temp.j('ap')::text);
select pg_temp.r('A10 aprobar otra vez no cambia quién ni cuándo', (select pg_temp.aprobar('OW', x.id)->>'aprobado' = 'true' from _x301 x)
  and (pg_temp.vig('C2')).aprobado_por = pg_temp.k('OW'));
insert into _j301 values ('desp', pg_temp.cr('OW', 'p301a', 'cocina'));
select pg_temp.r('C02 aprobado a medias: P2 (contado en 0) vale: había 6, quedó 0, se gastó 6',
  pg_temp.n(pg_temp.j('desp'), 'P2', 'quedo') = 0 and pg_temp.n(pg_temp.j('desp'), 'P2', 'se_gasto') = 6, pg_temp.fila(pg_temp.j('desp'), 'P2')::text);
select pg_temp.r('C03 P1 (dos lugares con número) suma los dos: 10 − 3 = 7', pg_temp.n(pg_temp.j('desp'), 'P1', 'se_gasto') = 7);
select pg_temp.r('C04 P3 (sin contar): «—», nunca cero, estado sin_contar con la marca a_medias',
  pg_temp.fila(pg_temp.j('desp'), 'P3')->'quedo' = 'null' and pg_temp.fila(pg_temp.j('desp'), 'P3')->'se_gasto' = 'null'
  and pg_temp.fila(pg_temp.j('desp'), 'P3')->>'motivo' = 'falta_b'
  and pg_temp.falta(pg_temp.j('desp'), 'P3') = '[{"lugar": "Lugar ficticio C2", "estado": "sin_contar", "a_medias": true}]', pg_temp.fila(pg_temp.j('desp'), 'P3')::text);
select pg_temp.r('C05 P4 (número en C1, sin número en C2): sigue sin total (D-RC-5 a)',
  pg_temp.fila(pg_temp.j('desp'), 'P4')->'quedo' = 'null' and pg_temp.falta(pg_temp.j('desp'), 'P4')->0->>'estado' = 'sin_contar');
select pg_temp.r('C06 P5 (lugar completo) no cambia', pg_temp.fila(pg_temp.j('desp'), 'P5') = pg_temp.fila(pg_temp.j('antes'), 'P5'));
select pg_temp.r('C07 un lugar que no contó nadie sigue «sin_contar» SIN la marca',
  (select jsonb_agg(distinct f) from jsonb_array_elements(pg_temp.cr('OW', 'p301a', 'cocina', date '2026-11-02', date '2026-11-05')->'productos') e,
     jsonb_array_elements(e->'faltan_hasta') f where f ? 'a_medias') is null);
select pg_temp.r('N01 NO ancla: _inv_anclas igual que antes de aprobar (solo el 02-nov)',
  (select jsonb_agg(fecha) from public._inv_anclas('p301a', 'cocina', date '2026-11-10')) = pg_temp.j('anclas_antes')
  and pg_temp.j('anclas_antes') = '["2026-11-02"]');
select pg_temp.r('N02 inv_stock da EXACTO lo mismo que antes de aprobar',
  pg_temp.como(pg_temp.k('OW'), $$public.inv_stock('p301a', 'cocina', date '2026-11-10')$$) = pg_temp.j('stock_antes')
  and pg_temp.j('stock_antes')->>'ultima_ancla' = '2026-11-02');
select pg_temp.r('N03 la banda sale del completo, no del parcial aprobado', (select fecha from public._inv_banda(pg_temp.k('C2'), pg_temp.k('P1'))) = date '2026-11-02');
select pg_temp.r('N04 md5 de _inv_anclas, inv_stock y _inv_banda: los de prod, sin tocar',
  (select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname collate "C") from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('_inv_anclas', '_inv_banda', 'inv_stock'))
  = 'ace1a4e02d1e095ef89b78565a4bd070,416e50ac795d67b17105c03c07844bcc,5098d5d382337382448b10fe9eabdec2');
select pg_temp.r('N05 permisos de ejecución: anon sin nada; las internas, ni authenticated',
  not has_function_privilege('anon', 'public.inv_conteo_aprobar(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.inv_consumo_real(text,text,date,date)', 'execute')
  and has_function_privilege('authenticated', 'public.inv_conteo_aprobar(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public._inv_conteo_catalogo(text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public._inv_lugar_envio_abierto(uuid)', 'execute'));

-- ── p301d: fechas por defecto ──
select pg_temp.lugar('D1', 'p301d', 'cocina'), pg_temp.lugar('D2', 'p301d', 'cocina'), pg_temp.lugar('DB', 'p301d', 'barra');
select pg_temp.prod('Q1', 'p301d', 'cocina'), pg_temp.prod('Q2', 'p301d', 'barra');
select pg_temp.asig('Q1', 'D1'), pg_temp.asig('Q2', 'DB');
select pg_temp.envio('D1', date '2026-11-02', 'completo', true), pg_temp.envio('D1', date '2026-11-09', 'completo', true),
       pg_temp.envio('D1', date '2026-11-16', 'parcial', true), pg_temp.envio('DB', date '2026-11-09', 'parcial', true),
       pg_temp.envio('DB', date '2026-11-16', 'parcial', false);
select pg_temp.lin('D1', f, 'Q1', c) from (values (date '2026-11-02', 9), (date '2026-11-09', 5), (date '2026-11-16', 2)) v(f, c);
select pg_temp.lin('DB', date '2026-11-09', 'Q2', 3);
insert into _j301 values ('def', pg_temp.cr('OW', 'p301d', 'cocina')), ('defb', pg_temp.cr('OW', 'p301d', 'barra'));
select pg_temp.r('F01 un parcial aprobado más nuevo NO corre el período por defecto (02 → 09-nov)',
  pg_temp.j('def')->>'desde' = '2026-11-02' and pg_temp.j('def')->>'hasta' = '2026-11-09', pg_temp.j('def')->>'hasta');
select pg_temp.r('F02 pero se puede elegir a mano: aparece en «fechas» con 1 lugar que sirve y da consumo (5 − 2 = 3)',
  pg_temp.j('def')->'fechas'->0 = '{"fecha": "2026-11-16", "lugares": 1, "sirven": 1}'
  and pg_temp.cr('OW', 'p301d', 'cocina', null, date '2026-11-16')->>'desde' = '2026-11-09'
  and pg_temp.n(pg_temp.cr('OW', 'p301d', 'cocina', null, date '2026-11-16'), 'Q1', 'se_gasto') = 3, (pg_temp.j('def')->'fechas')::text);
select pg_temp.r('F03 área con solo parciales: usa la fecha del APROBADO, no la del que está sin aprobar',
  pg_temp.j('defb')->>'hasta' = '2026-11-09' and pg_temp.n(pg_temp.j('defb'), 'Q2', 'quedo') = 3
  and pg_temp.j('defb')->'fechas'->0->>'sirven' = '0', pg_temp.j('defb')::text);

-- ── p301c: la forma del 14-dic (146 productos; 87 antes, 126 después) ──
select pg_temp.lugar('xc' || i, 'p301c', 'cocina') from generate_series(1, 13) i;
select pg_temp.prod('pc' || i, 'p301c', 'cocina') from generate_series(1, 146) i;
select pg_temp.asig('pc' || i, 'xc' || ((i % 10) + 1)) from generate_series(1, 87) i;
select pg_temp.asig('pc' || i, 'xc' || (11 + i % 3)) from generate_series(88, 146) i;
select pg_temp.asig('pc' || i, 'xc' || ((i % 10) + 1)) from generate_series(120, 146) i;      -- en un completo Y en uno a medias
select pg_temp.envio('xc' || i, date '2026-12-14', case when i <= 10 then 'completo' else 'parcial' end, i <= 10) from generate_series(1, 13) i;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
select pg_temp.k(lg.k || '@2026-12-14'), pl.producto_id, 1
  from public.inv_producto_lugar pl join _k301 lg on lg.id = pl.lugar_id join _k301 pr on pr.id = pl.producto_id
 where pl.location_id = 'p301c' and (substr(lg.k, 3)::int <= 10 or substr(pr.k, 3)::int between 88 and 126);
create function pg_temp.d14() returns int language sql as $f$
  select (pg_temp.cr('OW', 'p301c', 'cocina', null, date '2026-12-14')->'cobertura'->>'con_total_hasta')::int $f$;
select pg_temp.r('D01 forma del 14-dic: 87 de 146 antes de aprobar los 3 parciales', pg_temp.d14() = 87, pg_temp.d14()::text);
select pg_temp.aprobar('OW', pg_temp.k('xc' || i || '@2026-12-14')) from generate_series(11, 13) i;
select pg_temp.r('D02 aprobados los 3: 126 de 146; los otros 20 sin número y con su motivo',
  pg_temp.d14() = 126 and (select count(*) from jsonb_array_elements(pg_temp.cr('OW', 'p301c', 'cocina', null, date '2026-12-14')->'productos') e
    where e->'quedo' = 'null' and e->'faltan_hasta'->0->>'estado' = 'sin_contar' and e->'faltan_hasta'->0->'a_medias' = 'true') = 20, pg_temp.d14()::text);
select pg_temp.r('D03 y Cocina sigue sin anclar el 14-dic', not exists (select 1 from public._inv_anclas('p301c', 'cocina', date '2026-12-20')));

-- ── p301t: aprobar a medias y seguir contando HOY ──
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por) values ('p301t', 'cocina', date '2026-01-01', true, pg_temp.k('OW'));
select pg_temp.lugar('T1', 'p301t', 'cocina'), pg_temp.lugar('T2', 'p301t', 'cocina');
select pg_temp.prod('W' || i, 'p301t', 'cocina') from generate_series(1, 4) i;
select pg_temp.asig('W1', 'T1'), pg_temp.asig('W2', 'T1'), pg_temp.asig('W3', 'T1'), pg_temp.asig('W4', 'T2');
create function pg_temp.guardar(p_id text, p_lugar text, p_tipo text, p_lineas jsonb) returns jsonb language plpgsql as $f$
begin
  insert into _k301 (k) values (p_id) on conflict do nothing;
  return public._inv_conteo_guardar('p301t', array['cocina'], null, pg_temp.k('MA'), jsonb_build_object('id', pg_temp.k(p_id),
    'empleado_id', pg_temp.k('E2'), 'lugar_id', pg_temp.k(p_lugar), 'tipo', p_tipo,
    'lineas', (select jsonb_agg(jsonb_build_object('producto_id', pg_temp.k(x.key), 'cantidad', x.value)) from jsonb_each(p_lineas) x)));
exception when others then return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.cat(p_lugar text) returns jsonb language sql as $f$
  select l->'envio' from jsonb_array_elements(public._inv_conteo_catalogo('p301t', 'cocina')->'lugares') l where l->>'id' = pg_temp.k(p_lugar)::text $f$;
select pg_temp.guardar('t1', 'T1', 'parcial', '{"W1": 5}');
select pg_temp.aprobar('OW', pg_temp.k('t1'));
select pg_temp.r('S01 aprobado a medias: la tablet lo ve abierto (aprobado false) y con lo contado',
  (pg_temp.vig('T1')).aprobado_en is not null and pg_temp.cat('T1')->'aprobado' = 'false' and pg_temp.cat('T1')->>'tipo' = 'parcial'
  and jsonb_array_length(pg_temp.cat('T1')->'lineas') = 1, pg_temp.cat('T1')::text);
select pg_temp.r('S02 y «Lugares» de la tablet lo sigue tomando como conteo abierto', public._inv_lugar_envio_abierto(pg_temp.k('T1')) = pg_temp.k('t1'));
insert into _j301 values ('t1r', pg_temp.guardar('t1', 'T1', 'parcial', '{"W1": 5}'));
select pg_temp.r('S03 un reintento del mismo envío no le saca la aprobación',
  pg_temp.j('t1r')->'repetido' = 'true' and (pg_temp.vig('T1')).id = pg_temp.k('t1') and (pg_temp.vig('T1')).aprobado_en is not null);
insert into _j301 values ('t2', pg_temp.guardar('t2', 'T1', 'parcial', '{"W2": 7}'));
select pg_temp.r('S04 seguir contando: el nuevo reemplaza, conserva lo contado y queda SIN aprobar',
  pg_temp.j('t2') @> '{"tipo": "parcial", "fusionadas": 1}' and (pg_temp.vig('T1')).id = pg_temp.k('t2') and (pg_temp.vig('T1')).aprobado_en is null
  and (pg_temp.vig('T1')).aprobado_por is null and (select count(*) from public.inv_conteo_lineas where envio_id = pg_temp.k('t2')) = 2, pg_temp.j('t2')::text);
select pg_temp.r('S05 el reemplazado guarda quién lo había aprobado (rastro)',
  (select estado = 'reemplazado' and aprobado_por = pg_temp.k('OW') from public.inv_conteo_envios where id = pg_temp.k('t1')));
select pg_temp.r('S06 el consumo de lo aprobado antes vuelve a «a medias» hasta aprobar de nuevo',
  pg_temp.falta(pg_temp.cr('OW', 'p301t', 'cocina', null, public._inv_hoy_cr()), 'W1')->0->>'estado' = 'a_medias');
select pg_temp.aprobar('OW', pg_temp.k('t2'));
insert into _j301 values ('t3', pg_temp.guardar('t3', 'T1', 'completo', '{"W3": 1}'));
select pg_temp.r('S07 «Terminar conteo» con lo que falta: queda completo, sin aprobar, con las 3 líneas',
  pg_temp.j('t3') @> '{"tipo": "completo", "fusionadas": 2}' and (pg_temp.vig('T1')).aprobado_en is null
  and (select count(*) from public.inv_conteo_lineas where envio_id = pg_temp.k('t3')) = 3, pg_temp.j('t3')::text);
select pg_temp.r('S08 el completo lo aprueba el owner como siempre', pg_temp.aprobar('OW', pg_temp.k('t3')) @> '{"tipo": "completo", "sin_contar": 0}');
select pg_temp.r('S09 un COMPLETO aprobado sigue cerrado: la tablet lo ve aprobado y sin líneas, y otro envío no entra',
  pg_temp.cat('T1')->'aprobado' = 'true' and pg_temp.cat('T1')->'lineas' = '[]'
  and pg_temp.guardar('t4', 'T1', 'parcial', '{"W1": 1}')->>'error' like 'P0001:%ya tiene un conteo aprobado%'
  and public._inv_lugar_envio_abierto(pg_temp.k('T1')) is null);
select pg_temp.guardar('u1', 'T2', 'completo', '{"W4": 2}');
select pg_temp.r('S10 I16: un manager que contó no aprueba su completo; el control sigue', pg_temp.aprobar('MA', pg_temp.k('u1'))->>'error' like '42501:%I16%');
select pg_temp.r('S11 con todos los lugares completos y aprobados, el área SÍ ancla (nada se rompió)',
  pg_temp.aprobar('OW', pg_temp.k('u1'))->'area_anclada' = 'true');
-- reconteo pedido sobre un aprobado a medias: entra también un parcial
select pg_temp.lugar('T3', 'p301t', 'cocina'), pg_temp.prod('W5', 'p301t', 'cocina'), pg_temp.prod('W6', 'p301t', 'cocina');
select pg_temp.asig('W5', 'T3'), pg_temp.asig('W6', 'T3');
select pg_temp.guardar('v1', 'T3', 'parcial', '{"W5": 1}');
select pg_temp.aprobar('OW', pg_temp.k('v1'));
select pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_pedir_reconteo(%L, %L)', pg_temp.k('v1'), 'ficticio'));
select pg_temp.r('S12 reconteo de un aprobado a medias: acepta un parcial, que queda sin aprobar',
  pg_temp.guardar('v2', 'T3', 'parcial', '{"W5": 9}') @> '{"tipo": "parcial", "reconteo": true}' and (pg_temp.vig('T3')).aprobado_en is null);
select pg_temp.guardar('v3', 'T3', 'parcial', '{"W5": 3}');
insert into _k301 (k) values ('vacio');
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en)
select pg_temp.k('vacio'), 'p301t', 'cocina', pg_temp.k('T3'), date '2026-11-09', pg_temp.k('E2'), pg_temp.k('MA'), 'parcial', now();
select pg_temp.r('A11 un parcial sin ningún número no se aprueba', pg_temp.aprobar('OW', pg_temp.k('vacio'))->>'error' like 'P0001:%ningún número%');

-- ── mutaciones ──
create temp table _m301 (mut text, cae boolean) on commit drop;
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
    insert into _m301 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 90) || ')' end,
                              coalesce(sqlerrm = 'MUT:cae', false));
  end;
end $f$;
select pg_temp.guardar('m1', 'T3', 'parcial', '{"W5": 3}');
select pg_temp.guardar('pru', 'T3', 'prueba', '{"W5": 3}');
select pg_temp.mutar('M01 cualquiera de gerencia aprueba a medias', 'public.inv_conteo_aprobar(uuid)',
  $$is distinct from 'owner' then
    raise exception 'un conteo a medias$$, $$= 'nadie' then
    raise exception 'un conteo a medias$$, $$pg_temp.aprobar('MB', pg_temp.k('xc11@2026-12-14')) ? 'error'$$);
select pg_temp.mutar('M02 se aprueba una prueba', 'public.inv_conteo_aprobar(uuid)', $$not in ('completo', 'parcial')$$, $$= 'x'$$,
  $$pg_temp.aprobar('OW', pg_temp.k('pru'))->>'error' like 'P0001:%no se aprueba%'$$);
select pg_temp.mutar('M03 rol NULL pasa', 'public.inv_conteo_aprobar(uuid)', 'is not true then', '= false then', $$pg_temp.aprobar('IN', pg_temp.k('m1'))->>'error' like '%owner o manager%'$$);
select pg_temp.mutar('M04 parcial sin aprobar vale', 'public.inv_consumo_real(text,text,date,date)', $$when e.tipo <> 'completo' and not e.aprobado then 'a_medias'
                when not e.aprobado then 'sin_aprobar'$$, $$when false then ''$$,
  $$pg_temp.falta(pg_temp.cr('OW', 'p301t', 'cocina', null, public._inv_hoy_cr()), 'W5')->0->>'estado' = 'a_medias'$$);
select pg_temp.mutar('M05 el parcial aprobado no vale (291)', 'public.inv_consumo_real(text,text,date,date)', $$e.tipo <> 'completo' and not e.aprobado then 'a_medias'$$,
  $$e.tipo <> 'completo' then 'a_medias'$$, 'pg_temp.d14() = 126');
select pg_temp.mutar('M06 sin línea pasa por ok (cero callado)', 'public.inv_consumo_real(text,text,date,date)', $$when li.producto_id is null and e.tipo <> 'completo' then 'sin_contar'$$,
  $$when li.producto_id is null and e.tipo <> 'completo' then 'ok'$$, $$pg_temp.fila(pg_temp.cr('OW', 'p301a', 'cocina'), 'P4')->'quedo' = 'null'$$);
select pg_temp.mutar('M07 el parcial corre la fecha por defecto', 'public.inv_consumo_real(text,text,date,date)', $$and e.tipo = 'completo' and (e.aprobado_en$$, $$and (e.aprobado_en$$,
  $$pg_temp.cr('OW', 'p301d', 'cocina')->>'hasta' = '2026-11-09'$$);
select pg_temp.mutar('M08 aprobado a medias cierra el lugar (guardar)', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)',
  $$v_vig.tipo <> 'parcial' and v_vig.reconteo_en is null$$, $$v_vig.reconteo_en is null$$, $$pg_temp.aprobar('OW', pg_temp.k('m1')) ? 'aprobado' and pg_temp.guardar('m2', 'T3', 'parcial', '{"W6": 3}') ? 'fusionadas'$$);
select pg_temp.mutar('M09 aprobado a medias cierra el lugar (catálogo)', 'public._inv_conteo_catalogo(text,text)',
  $$e.aprobado_en is not null and e.tipo <> 'parcial'$$, $$e.aprobado_en is not null$$, $$pg_temp.aprobar('OW', pg_temp.k('m1')) ? 'aprobado' and pg_temp.cat('T3')->'aprobado' = 'false'$$);
select pg_temp.mutar('M10 un completo aprobado se puede pisar', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)',
  $$v_vig.tipo <> 'parcial' and v_vig.reconteo_en is null$$, $$false$$, $$pg_temp.guardar('m3', 'T1', 'parcial', '{"W1": 1}') ? 'error'$$);
select pg_temp.mutar('M11 el parcial aprobado ancla el área', 'public._inv_anclas(text,text,date)', $$e.tipo = 'completo'$$, $$e.tipo <> 'prueba'$$,
  $$(select jsonb_agg(fecha) from public._inv_anclas('p301a', 'cocina', date '2026-11-10')) = '["2026-11-02"]'$$);
select pg_temp.mutar('M14 la aprobación se pega sola al envío nuevo', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)',
  $$p_perfil, v_tipo, v_enviado);$$, $$p_perfil, v_tipo, v_enviado); update public.inv_conteo_envios set aprobado_por = v_vig.aprobado_por, aprobado_en = v_vig.aprobado_en where id = v_id;$$,
  $$pg_temp.aprobar('OW', pg_temp.k('m1')) ? 'aprobado' and pg_temp.guardar('m4', 'T3', 'parcial', '{"W6": 3}') ? 'fusionadas' and (pg_temp.vig('T3')).aprobado_en is null$$);
select pg_temp.aprobar('OW', pg_temp.k('m1'));
select pg_temp.mutar('M12 «Lugares» deja de verlo abierto', 'public._inv_lugar_envio_abierto(uuid)', $$(e.aprobado_en is null or e.tipo = 'parcial')$$, $$e.aprobado_en is null$$,
  $$public._inv_lugar_envio_abierto(pg_temp.k('T3')) is not null$$);
select pg_temp.mutar('M13 un parcial vacío se aprueba', 'public.inv_conteo_aprobar(uuid)', $$v_contados = 0$$, $$false$$, $$pg_temp.aprobar('OW', pg_temp.k('vacio')) ? 'error'$$);
insert into _r301 (caso, ok, detalle) select 'MUT ' || mut || ' → cae', cae, null from _m301;

-- ── rollback con parciales aprobados (p301a 1 · p301c 3 · p301d 2 · p301t 4, tres de ellos ya reemplazados) ──
create temp table _antes301 on commit drop as select id, aprobado_por, aprobado_en from public.inv_conteo_envios where tipo = 'parcial' and aprobado_en is not null;
create temp table _lin301 on commit drop as select count(*) n, sum(cantidad) s from public.inv_conteo_lineas;
-- @@301R@@
select pg_temp.r('R1 rollback con ' || (select count(*) from _antes301) || ' parciales aprobados: quedan sin aprobar y guardados con quién y cuándo',
  (select count(*) from _antes301) = 10 and not exists (select 1 from public.inv_conteo_envios where tipo = 'parcial' and (aprobado_en is not null or aprobado_por is not null))
  and not exists (select 1 from _antes301 a left join public.inv_conteo_parciales_301 g on g.envio_id = a.id
                   where g.aprobado_por is distinct from a.aprobado_por or g.aprobado_en is distinct from a.aprobado_en),
  (select count(*)::text from _antes301));
select pg_temp.r('R2 ningún número se tocó y los completos siguen aprobados', (select n = (select count(*) from public.inv_conteo_lineas) and s = (select sum(cantidad) from public.inv_conteo_lineas) from _lin301)
  and (select aprobado_en is not null from public.inv_conteo_envios where id = pg_temp.k('t3')));
select pg_temp.r('R3 los 5 cuerpos y la regla vuelven a ser los de antes (md5)',
  (select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname collate "C") from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('inv_conteo_aprobar', 'inv_consumo_real', '_inv_conteo_guardar', '_inv_conteo_catalogo', '_inv_lugar_envio_abierto'))
  = 'be7791630f4e8005443447f0ed800234,025964906884086ee0e3b2d8f27379b2,74c77a4667ab6edc0b7205d7ca18127a,610f226aed183451743a66f1e3fb1e69,45b0d3c7a2d59c77c177074c5bb84a39'
  and exists (select 1 from pg_constraint where conrelid = 'public.inv_conteo_envios'::regclass and conname = 'inv_conteo_envios_check1'));
select pg_temp.r('R4 el consumo vuelve a 87 y el parcial no se aprueba', pg_temp.d14() = 87 and pg_temp.aprobar('OW', pg_temp.k('xc11@2026-12-14'))->>'error' like 'P0001:%no se aprueba%');
select pg_temp.r('R5 la tabla de respaldo no la lee nadie por la API', not has_table_privilege('authenticated', 'public.inv_conteo_parciales_301', 'select')
  and not has_table_privilege('anon', 'public.inv_conteo_parciales_301', 'select'));

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 400) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r301;
  if v_mal is null then raise exception '301-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'301-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
