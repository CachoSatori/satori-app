-- 332_pruebas · Qué se cuenta y cada cuánto (la regla, sin que nadie la use). UNA transacción descartada sobre una base con la 307.
-- Siembra locales ficticios con volumen parecido al de prod; guarda el catálogo entero y lo que contestan stock, consumo, catálogo de contar,
-- foto del cierre y un envío; aplica la 332 y exige lo mismo, sin filas y con filas; corre los casos y las mutaciones; aplica el rollback y
-- exige el catálogo de antes; termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/332_pruebas.py.
-- Resultado: «332-OK …» o «332-FALLAN …». Todo ficticio.
begin;
create temp table _r332 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r332 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k332 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
grant select on _k332 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k332 where k = p_k $f$;
insert into _k332 (k) values ('OW'), ('CO'), ('MA'), ('MB'), ('JC'), ('SA'), ('IN'), ('EC');
insert into public.locations (id, name) values ('p332a', 'Local Ficticio 332 A'), ('p332b', 'Local Ficticio 332 B'), ('p332v', 'Local Ficticio 332 V');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 332 ' || k)::jsonb from _k332 where k <> 'EC';
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('JC', 'salonero', true), ('SA', 'salonero', true),
               ('IN', 'owner', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k332);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p332a', true), (pg_temp.k('MB'), 'p332b', true),
  (pg_temp.k('JC'), 'p332a', true), (pg_temp.k('SA'), 'p332a', true);
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values (pg_temp.k('EC'), 'Ficticio 332 jefe', 'cocina', true, 'p332a', pg_temp.k('JC'));
insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (pg_temp.k('EC'), 'p332a', 'cocina', pg_temp.k('OW'));
insert into public.employees (full_name, role, is_active, location_id) values ('Ficticio 332 cuenta', 'cocina', true, 'p332v');
insert into public.inv_conteo_areas (location_id, area, arranque, por) values ('p332v', 'barra', '2026-01-05', pg_temp.k('OW')), ('p332v', 'cocina', '2026-01-05', pg_temp.k('OW'));
create function pg_temp.lugar(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k332 (k) values (p_k) on conflict do nothing;
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
  values (pg_temp.k(p_k), p_local, p_area, 'Lugar ' || p_k, 0, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06') $f$;
create function pg_temp.prod(p_k text, p_local text, p_area text, p_costo numeric default null) returns void language sql as $f$
  insert into _k332 (k) values (p_k) on conflict do nothing;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, costo_manual)
  values (pg_temp.k(p_k), p_local, 'Producto ' || p_k, 'botella', p_area, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner', p_costo) $f$;
create function pg_temp.asig(p_prod text, p_lugar text, p_en timestamptz default '2026-01-01 12:00-06', p_baja timestamptz default null) returns void language sql as $f$
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en, baja_por, baja_en)
  select lg.location_id, lg.id, pg_temp.k(p_prod), 0, p_baja is null, pg_temp.k('OW'), p_en, case when p_baja is not null then pg_temp.k('OW') end, p_baja
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar) $f$;
create function pg_temp.envio(p_lugar text, p_fecha date, p_tipo text, p_aprob boolean) returns void language sql as $f$
  insert into _k332 (k) values (p_lugar || '@' || p_fecha) on conflict do nothing;
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado,
                                        enviado_en, recibido_en, aprobado_por, aprobado_en)
  select pg_temp.k(p_lugar || '@' || p_fecha), lg.location_id, lg.area, lg.id, p_fecha, pg_temp.k('EC'), pg_temp.k('OW'), p_tipo,
         'vigente', p_fecha + time '08:00', p_fecha + time '08:00',
         case when p_aprob then pg_temp.k('CO') end, case when p_aprob then p_fecha + time '09:00' end
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar) $f$;
create function pg_temp.lin(p_lugar text, p_fecha date, p_prod text, p_cant numeric) returns void language sql as $f$
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) values (pg_temp.k(p_lugar || '@' || p_fecha), pg_temp.k(p_prod), p_cant) $f$;
create function pg_temp.mov(p_prod text, p_tipo text, p_cant numeric, p_costo numeric, p_fecha date, p_recibido timestamptz,
                            p_estado text) returns void language sql as $f$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en,
                                      proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  select p.location_id, p_tipo, p.id, p_cant, p_costo, 'CRC', 1, p_fecha, p_recibido, 'prov-332', 'foto', 'p332-' || gen_random_uuid(),
         'p332-' || gen_random_uuid(), 1, p_cant, p_estado
    from public.inv_productos p where p.id = pg_temp.k(p_prod) $f$;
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
  if sqlstate like '42%' and sqlstate <> '42501' then raise; end if;   -- un error de SQL no es una respuesta: que una mutación no «caiga» por eso
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;

-- ── volumen: 480 productos, 17 lugares, 26 semanas (lunes), 12 000 movimientos ──
create function pg_temp.lunes() returns date language sql stable as $f$ select date_trunc('week', public._inv_hoy_cr()::timestamp)::date $f$;
insert into _k332 (k) select 'vl' || i from generate_series(1, 17) i union all select 'vp' || i from generate_series(1, 480) i;
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
select pg_temp.k('vl' || i), 'p332v', case when i <= 4 then 'barra' else 'cocina' end, 'Lugar V ' || i, i, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06' from generate_series(1, 17) i;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, costo_manual)
select pg_temp.k('vp' || i), 'p332v', 'Producto V ' || i, 'botella', case when i <= 40 then 'general' when i <= 217 then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true,
       pg_temp.k('OW'), 'owner', case when i % 9 > 0 then 100 + i end from generate_series(1, 480) i;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en)
select 'p332v', pg_temp.k('vl' || l), pg_temp.k('vp' || i), i, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06'
  from generate_series(1, 480) i, lateral (select case when i <= 217 then 1 + i % 4 else 5 + i % 13 end as l
                                           union select case when i <= 217 then 1 + (i + 1) % 4 else 5 + (i + 6) % 13 end where i % 5 < 2) x;
insert into _k332 (k) select 'vl' || l || '@' || (pg_temp.lunes() - 7 * s) from generate_series(1, 17) l, generate_series(0, 25) s;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
select pg_temp.k('vl' || l || '@' || (pg_temp.lunes() - 7 * s)), 'p332v', case when l <= 4 then 'barra' else 'cocina' end, pg_temp.k('vl' || l), pg_temp.lunes() - 7 * s,
       pg_temp.k('EC'), pg_temp.k('OW'), 'completo', 'vigente', now(), now(), pg_temp.k('CO'), now() from generate_series(1, 17) l, generate_series(0, 25) s;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
select distinct on (e.id, pl.producto_id) e.id, pl.producto_id, 1 + abs(hashtext(e.lugar_id::text || pl.producto_id::text || e.fecha_conteo)) % 40
  from public.inv_conteo_envios e join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id
 where e.location_id = 'p332v' and pl.en < ((e.fecha_conteo + 1)::timestamp at time zone 'America/Costa_Rica')
   and (pl.baja_en is null or pl.baja_en >= (e.fecha_conteo::timestamp at time zone 'America/Costa_Rica'));
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en, proveedor, origen, origen_linea,
                                    idem_key, factor_usado, cantidad_original, estado)
select 'p332v', 'compra', pg_temp.k('vp' || (1 + i % 480)), 1 + i % 5, 100 + i % 900, 'CRC', 1, public._inv_hoy_cr() - i % 181, null, 'prov-332', 'foto', 'p332v-' || i,
       'p332v-' || i, 1, 1 + i % 5, case when i % 50 = 0 then 'a_confirmar' else 'vigente' end from generate_series(1, 12000) i;
analyze public.inv_conteo_envios; analyze public.inv_conteo_lineas; analyze public.inv_movimientos; analyze public.inv_producto_lugar; analyze public.inv_productos;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;
-- el último lunes, a un lugar le falta el envío: ahí entra el de prueba de guardar()
delete from public.inv_conteo_lineas where envio_id = pg_temp.k('vl17@' || pg_temp.lunes());
delete from public.inv_conteo_envios where id = pg_temp.k('vl17@' || pg_temp.lunes());
analyze public.inv_conteo_envios; analyze public.inv_conteo_lineas; analyze public.inv_movimientos; analyze public.inv_producto_lugar; analyze public.inv_productos;

-- ── lo que contesta la base hoy ──
-- un envío de verdad (el lunes, «hoy» = lunes solo adentro), con un producto de menos, y se deshace
create function pg_temp.guardar() returns jsonb language plpgsql as $f$
declare v jsonb; v_e uuid := pg_temp.k('EC');
begin
  begin
    execute format('create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp as $h$ select date %L $h$', pg_temp.lunes());
    v := public._inv_conteo_guardar('p332v', array['cocina'], null, pg_temp.k('OW'), jsonb_build_object('id', v_e,
           'lugar_id', pg_temp.k('vl17'), 'empleado_id', (select id from public.employees where full_name = 'Ficticio 332 cuenta'), 'tipo', 'completo',
           'enviado_en', (pg_temp.lunes() + time '08:00') at time zone 'America/Costa_Rica',
           'lineas', (select jsonb_agg(jsonb_build_object('producto_id', x.producto_id, 'cantidad', 2) order by x.producto_id)
                        from (select producto_id from public.inv_producto_lugar where lugar_id = pg_temp.k('vl17') and activo order by producto_id offset 1) x)));
    v := v || jsonb_build_object('_guardado', (select jsonb_build_object('tipo', e.tipo, 'fecha', e.fecha_conteo) from public.inv_conteo_envios e where e.id = v_e),
                                 '_lineas', (select count(*) from public.inv_conteo_lineas l where l.envio_id = v_e));
    raise exception using errcode = 'ZZ332', message = v::text;
  exception when sqlstate 'ZZ332' then return sqlerrm::jsonb;
            when others then return jsonb_build_object('error', sqlerrm);
  end;
end $f$;
create function pg_temp.foto() returns table (q text, j jsonb, ms numeric) language plpgsql as $f$
declare a text; s int; t timestamptz;
begin
  foreach a in array array['barra', 'cocina'] loop
    for s in 0 .. 5 loop
      t := clock_timestamp();
      j := pg_temp.como(pg_temp.k('OW'), format('public.inv_stock(%L, %L, %L::date)', 'p332v', a, public._inv_hoy_cr() - 3 * s));
      q := 'stock ' || a || s; ms := extract(epoch from clock_timestamp() - t) * 1000; return next;
      t := clock_timestamp();
      j := pg_temp.como(pg_temp.k('OW'), format('public.inv_consumo_real(%L, %L, %L::date, %L::date)', 'p332v', a, pg_temp.lunes() - 7 * (case s when 5 then 25 else s + 1 end), pg_temp.lunes() - 7 * (case s when 5 then 0 else s end)));
      q := 'consumo ' || a || s; ms := extract(epoch from clock_timestamp() - t) * 1000; return next;
      q := 'cierre ' || a || s; j := public._inv_cierre_resumen('p332v', a, pg_temp.lunes() - 7 * s); ms := null; return next;
      q := 'anclas ' || a || s; j := (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from public._inv_anclas('p332v', a, pg_temp.lunes() - 7 * s) x); return next;
    end loop;
    q := 'contar ' || a; j := public._inv_conteo_catalogo('p332v', a); return next;
  end loop;
  q := 'guardar'; j := pg_temp.guardar(); return next;
end $f$;
-- el catálogo entero de public: funciones, tablas, columnas, reglas, índices, políticas, triggers y permisos
create function pg_temp.catalogo() returns table (cosa text, huella text) language sql as $f$
  select 'f ' || p.oid::regprocedure, md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '') || p.proowner) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
  union all select 'r ' || c.oid::regclass, md5(c.relkind::text || c.relrowsecurity || c.relforcerowsecurity || coalesce(c.relacl::text, '') || coalesce(obj_description(c.oid), '')) from pg_class c where c.relnamespace = 'public'::regnamespace
  union all select 'c ' || a.attrelid::regclass || '.' || a.attname, md5(format_type(a.atttypid, a.atttypmod) || a.attnotnull || coalesce(pg_get_expr(d.adbin, d.adrelid), '') || coalesce(a.attacl::text, ''))
    from pg_attribute a join pg_class c on c.oid = a.attrelid and c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p', 'm') left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attnum > 0 and not a.attisdropped
  union all select 'k ' || conrelid::regclass || ' ' || conname, md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace = 'public'::regnamespace and conrelid > 0
  union all select 'i ' || indexrelid::regclass, md5(pg_get_indexdef(indexrelid)) from pg_index join pg_class c on c.oid = indexrelid and c.relnamespace = 'public'::regnamespace
  union all select 'p ' || tablename || ' ' || policyname, md5(concat_ws('|', permissive, roles::text, cmd, qual, with_check)) from pg_policies where schemaname = 'public'
  union all select 't ' || tgrelid::regclass || ' ' || tgname, md5(pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid = tgrelid and c.relnamespace = 'public'::regnamespace where not tgisinternal $f$;
create temp table _cat0 on commit drop as select * from pg_temp.catalogo();
create temp table _antes on commit drop as select * from pg_temp.foto();
-- @@332@@
create temp table _cat1 on commit drop as select * from pg_temp.catalogo();
create temp table _desp on commit drop as select * from pg_temp.foto();
create function pg_temp.distintas(p_con regclass default null) returns text language plpgsql as $f$
declare v text;
begin
  select string_agg(a.q, ', ') into v from _antes a full join pg_temp.foto() d using (q) where a.j is distinct from d.j;
  return v;
end $f$;

-- ── A · nada cambia ──
select pg_temp.r('A01 las 51 lecturas de antes dicen algo (sin error, con productos; el envío entra y baja a parcial)',
  (select count(*) from _antes where j is not null and not coalesce(j ? 'error' and jsonb_typeof(j) = 'object', false)) = 51
  and (select bool_and(jsonb_array_length(j->'productos') > 150) from _antes where q ~ '^(stock|consumo)') and (select j->'_guardado'->>'tipo' from _antes where q = 'guardar') = 'parcial',
  (select string_agg(q || ' ' || left(coalesce(j::text, 'null'), 120), '; ') from _antes where j is null or (jsonb_typeof(j) = 'object' and j ? 'error') or q = 'guardar'));
select pg_temp.r('A02 SIN filas: stock, consumo, anclas, foto del cierre, lista de contar y guardar un envío, idénticos',
  (select count(*) from _antes a join _desp d using (q) where a.j is not distinct from d.j) = 51 and not exists (select 1 from public.inv_conteo_frecuencia),
  (select string_agg(q, ', ') from _antes a join _desp d using (q) where a.j is distinct from d.j));
select pg_temp.r('A03 ningún objeto que ya existía cambió', not exists (select 1 from _cat0 a left join _cat1 b using (cosa) where a.huella is distinct from b.huella));
select pg_temp.r('A04 lo nuevo: una tabla y seis funciones (dos para la app)',
  (select count(*) from _cat1 b left join _cat0 a using (cosa) where a.cosa is null and b.cosa like 'f %') = 6
  and not exists (select 1 from _cat1 b left join _cat0 a using (cosa) where a.cosa is null and b.cosa !~ 'frecuencia|_inv_toca'));

-- ── locales a y b, con fechas fijas de noviembre de 2026 (1 = domingo, 2 y 9 = lunes) ──
select pg_temp.lugar('LB', 'p332a', 'barra'), pg_temp.lugar('LC', 'p332a', 'cocina'), pg_temp.lugar('XB', 'p332b', 'barra'), pg_temp.lugar('XC', 'p332b', 'cocina');
select pg_temp.prod(k, l, a) from (values ('BA', 'p332a', 'barra'), ('BZ', 'p332a', 'barra'), ('CA', 'p332a', 'cocina'), ('CB', 'p332a', 'cocina'), ('SU', 'p332a', 'sushi'), ('GE', 'p332a', 'general'),
  ('GC', 'p332a', 'general'), ('MV', 'p332a', 'cocina'), ('NO', 'p332a', 'cocina'), ('PB', 'p332b', 'cocina')) x(k, l, a);
update public.inv_productos set activo = false where id = pg_temp.k('NO');
select pg_temp.asig(p, l) from (values ('BA', 'LB'), ('BZ', 'LB'), ('CA', 'LC'), ('CB', 'LC'), ('GC', 'LC'), ('MV', 'LC'), ('PB', 'XC')) x(p, l);
select pg_temp.envio('LB', '2026-11-09', 'completo', false), pg_temp.lin('LB', '2026-11-09', 'MV', 1), pg_temp.envio('LC', '2026-11-09', 'prueba', false),
       pg_temp.envio('LC', '2026-11-16', 'parcial', false), pg_temp.envio('XC', '2026-11-09', 'completo', false);
update public.inv_conteo_envios set estado = 'reemplazado' where id = pg_temp.k('LC@2026-11-16');
create function pg_temp.desde(p_prod text, p_ahora timestamptz, p_local text default 'p332a') returns date language sql as $f$
  select public._inv_frecuencia_desde(p_local, pg_temp.k(p_prod), p_ahora) $f$;
create function pg_temp.fijar(p_quien text, p_prods text[], p_frec text, p_motivo text default 'prueba ficticia', p_local text default 'p332a') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_frecuencia_fijar(%L, %L::uuid[], %L, %L)', p_local, (select array_agg(pg_temp.k(x)) from unnest(p_prods) x), p_frec, p_motivo)) $f$;
create function pg_temp.ver(p_quien text, p_area text default null, p_local text default 'p332a') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_conteo_frecuencias(%L, %L)', p_local, p_area)) $f$;
create function pg_temp.vfila(p jsonb, p_prod text) returns jsonb language sql as $f$ select e from jsonb_array_elements(p->'productos') e where e->>'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.frec(p_prod text, p_fecha date, p_local text default 'p332a') returns text language sql as $f$ select public._inv_frecuencia(p_local, pg_temp.k(p_prod), p_fecha) $f$;
create function pg_temp.toca(p_prod text, p_fecha date) returns boolean language sql as $f$ select public._inv_toca('p332a', pg_temp.k(p_prod), p_fecha) $f$;
-- la i-ésima fecha de conteo de hoy en adelante, calculada aparte de la migración
create function pg_temp.prox(p_i int) returns date language sql stable as $f$
  select d from (select ((now() at time zone 'America/Costa_Rica')::date + g) as d from generate_series(0, 80) g) x where to_char(d, 'ID') = '1' or to_char(d, 'DD') = '01' order by d offset p_i - 1 limit 1 $f$;

-- ── B · desde cuándo rige ──
select pg_temp.r('B01 lunes 23:30 CR (ya es martes en UTC): rige ese lunes, no el siguiente', pg_temp.desde('CA', '2026-11-09 23:30-06') = '2026-11-09', pg_temp.desde('CA', '2026-11-09 23:30-06')::text);
select pg_temp.r('B02 día 1 a las 23:30 CR: ese día 1; a las 00:05 del 2 (lunes): el 2', pg_temp.desde('CA', '2026-11-01 23:30-06') = '2026-11-01' and pg_temp.desde('CA', '2026-11-02 00:05-06') = '2026-11-02');
select pg_temp.r('B03 el 31 a las 23:30 CR: el día 1', pg_temp.desde('CA', '2026-10-31 23:30-06') = '2026-11-01');
select pg_temp.r('B04 nunca hacia atrás: el martes, con el lunes sin contar, rige el lunes que viene', pg_temp.desde('CA', '2026-11-03 08:00-06') = '2026-11-09');
select pg_temp.r('B05 con un envío de su área ese día: la fecha siguiente; la otra área no lo mueve', pg_temp.desde('BA', '2026-11-09 08:00-06') = '2026-11-16' and pg_temp.desde('CA', '2026-11-09 08:00-06') = '2026-11-09');
select pg_temp.r('B06 un envío de prueba no cuenta; uno reemplazado sí', pg_temp.desde('CA', '2026-11-08 08:00-06') = '2026-11-09' and pg_temp.desde('CA', '2026-11-10 08:00-06') = '2026-11-23');
select pg_temp.r('B07 sin lugar manda su ficha: sushi es Cocina, general es las dos; general con lugar en Cocina, Cocina',
  pg_temp.desde('SU', '2026-11-09 08:00-06') = '2026-11-09' and pg_temp.desde('GE', '2026-11-09 08:00-06') = '2026-11-23' and pg_temp.desde('GC', '2026-11-09 08:00-06') = '2026-11-09');
select pg_temp.r('B08 si ya vino con número en un envío de ese día (se mudó de área), tampoco rige ese día', pg_temp.desde('MV', '2026-11-09 08:00-06') = '2026-11-23');
select pg_temp.r('B09 un envío del otro local no lo mueve', pg_temp.desde('PB', '2026-11-09 08:00-06', 'p332b') = '2026-11-16' and pg_temp.desde('CA', '2026-11-09 08:00-06') = '2026-11-09');

-- ── C · quién ──
select pg_temp.r('C01 encargado, jefe, salonero, cuenta apagada y anon no fijan', (select bool_and(pg_temp.err(pg_temp.fijar(q, array['CA'], 'nunca')) = '42501') from unnest(array['MA', 'JC', 'SA', 'IN', 'ANON']) q));
select pg_temp.r('C01b y no quedó ninguna fila', not exists (select 1 from public.inv_conteo_frecuencia));
select pg_temp.r('C02 ven: dueño, contador y encargado del local, todo; el jefe, solo su área', (select bool_and(pg_temp.ver(q) ? 'productos') from unnest(array['OW', 'CO', 'MA']) q)
  and pg_temp.ver('JC', 'cocina') ? 'productos' and pg_temp.err(pg_temp.ver('JC', 'barra')) = '42501' and pg_temp.err(pg_temp.ver('JC')) = '42501');
select pg_temp.r('C03 no ven: el encargado de otro local, un salonero, la cuenta apagada ni anon', pg_temp.err(pg_temp.ver('MB')) = '42501' and pg_temp.err(pg_temp.ver('MA', null, 'p332b')) = '42501'
  and pg_temp.err(pg_temp.ver('SA', 'cocina')) = '42501' and pg_temp.err(pg_temp.ver('IN')) = '42501' and pg_temp.err(pg_temp.ver('ANON')) = '42501');
select pg_temp.r('C04 «puede cambiar» solo para dueño y contador', (pg_temp.ver('OW')->>'puede_cambiar')::boolean and (pg_temp.ver('CO')->>'puede_cambiar')::boolean and not (pg_temp.ver('MA')->>'puede_cambiar')::boolean
  and not (pg_temp.ver('JC', 'cocina')->>'puede_cambiar')::boolean);
select pg_temp.r('C05 la tabla: RLS, sin políticas y sin ningún permiso directo', (select relrowsecurity from pg_class where oid = 'public.inv_conteo_frecuencia'::regclass)
  and not exists (select 1 from pg_policies where tablename = 'inv_conteo_frecuencia')
  and not exists (select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p where has_table_privilege(r, 'public.inv_conteo_frecuencia', p))
  and pg_temp.err(pg_temp.como(pg_temp.k('OW'), '(select count(*) from public.inv_conteo_frecuencia)')) = '42501');
select pg_temp.r('C06 anon no ejecuta nada; las internas, nadie de la app', not exists (select 1 from pg_proc p where p.proname ~ '^_?inv_(conteo_)?(frecuencia|toca)' and (has_function_privilege('anon', p.oid, 'execute')
  or (p.proname like '\_%' and has_function_privilege('authenticated', p.oid, 'execute')))) and has_function_privilege('authenticated', 'public.inv_conteo_frecuencia_fijar(text,uuid[],text,text)', 'execute'));

-- ── D · fijar ──
create temp table _u332 (k text primary key, j jsonb) on commit drop;
select pg_temp.envio('LB', pg_temp.prox(1), 'parcial', false);
insert into _u332 values ('lote', pg_temp.fijar('CO', array['BA', 'CA', 'CB', 'CA'], 'mensual', '  secos ficticios  '));
select pg_temp.r('D01 el contador cambia 3 en un lote: Cocina desde la próxima fecha, Barra (con un envío) desde la siguiente; el repetido cuenta una vez',
  (select j->>'cambiados' = '3' and j->'desde' = jsonb_build_array(jsonb_build_object('fecha', pg_temp.prox(1), 'productos', 2), jsonb_build_object('fecha', pg_temp.prox(2), 'productos', 1)) from _u332 where k = 'lote'),
  (select j::text from _u332 where k = 'lote'));
select pg_temp.r('D02 queda quién, cuándo, el motivo sin espacios y el mismo lote', (select count(*) = 3 and bool_and(por = pg_temp.k('CO') and en = now() and motivo = 'secos ficticios') and count(distinct lote) = 1
  and min(lote::text) = (select j->>'lote' from _u332 where k = 'lote') from public.inv_conteo_frecuencia));
select pg_temp.r('D03 nunca hacia atrás: hasta el día antes, semanal; ninguna fila es de antes de hoy', pg_temp.frec('CA', pg_temp.prox(1) - 1) = 'semanal' and pg_temp.frec('CA', pg_temp.prox(1)) = 'mensual'
  and pg_temp.frec('BA', pg_temp.prox(1)) = 'semanal' and pg_temp.frec('BA', pg_temp.prox(2)) = 'mensual' and (select min(desde) from public.inv_conteo_frecuencia) >= (now() at time zone 'America/Costa_Rica')::date);
insert into _u332 values ('D04', pg_temp.fijar('OW', array['CA', 'BA'], 'mensual'));
select pg_temp.r('D04 repetir lo mismo no suma filas', (select j @> '{"cambiados": 0, "ya_estaban": 2, "lote": null, "desde": []}' from _u332 where k = 'D04') and (select count(*) from public.inv_conteo_frecuencia) = 3);
-- (cada cambio en su propia sentencia: la que lo hace no ve su resultado)
insert into _u332 values ('D05', pg_temp.fijar('OW', array['CA'], 'nunca', 'me equivoqué'));
select pg_temp.r('D05 corregir antes de la fecha: suma otra fila con el mismo «desde» y vale la última', (select j @> '{"cambiados": 1}' from _u332 where k = 'D05')
  and pg_temp.frec('CA', pg_temp.prox(1)) = 'nunca' and (select array_agg(n order by n) from public.inv_conteo_frecuencia where producto_id = pg_temp.k('CA')) = '{1,2}');
update public.inv_producto_lugar set activo = false, baja_en = now(), baja_por = pg_temp.k('OW') where producto_id = pg_temp.k('BA');
select pg_temp.asig('BA', 'LC');
insert into _u332 values ('D06', pg_temp.fijar('OW', array['BA'], 'nunca'));
select pg_temp.r('D06 la última decisión manda aunque el producto cambie de área con un cambio por venir', (select j->'desde'->0->>'fecha' = pg_temp.prox(2)::text from _u332 where k = 'D06')
  and pg_temp.frec('BA', pg_temp.prox(3)) = 'nunca', (select j::text from _u332 where k = 'D06'));
insert into _u332 values ('D07', pg_temp.fijar('CO', array['CB'], 'semanal')), ('D07b', pg_temp.fijar('CO', array['SU'], 'semanal'));
select pg_temp.r('D07 volver a semanal es una decisión más; al que ya era semanal no le suma fila', (select j @> '{"cambiados": 1}' from _u332 where k = 'D07') and pg_temp.frec('CB', pg_temp.prox(3)) = 'semanal'
  and (select j @> '{"cambiados": 0}' from _u332 where k = 'D07b'));
insert into _u332 values ('filas', to_jsonb((select count(*) from public.inv_conteo_frecuencia)));
select pg_temp.r('D08 lo inválido no entra: otro local, inactivo, frecuencia, motivo corto, vacío o largo, sin productos, producto que no existe',
  array[pg_temp.err(pg_temp.fijar('OW', array['CB', 'PB'], 'nunca')), pg_temp.err(pg_temp.fijar('OW', array['CB', 'NO'], 'nunca')), pg_temp.err(pg_temp.fijar('OW', array['CB'], 'diaria')),
    pg_temp.err(pg_temp.fijar('OW', array['CB'], null)), pg_temp.err(pg_temp.fijar('OW', array['CB'], 'nunca', ' a ')), pg_temp.err(pg_temp.fijar('OW', array['CB'], 'nunca', null)), pg_temp.err(pg_temp.fijar('OW', array['CB'], 'nunca', repeat('x', 201))),
    pg_temp.err(pg_temp.fijar('OW', array[]::text[], 'nunca')), pg_temp.err(pg_temp.fijar('OW', array['CB', 'nada'], 'nunca'))] = array_fill('22023'::text, array[9]));
select pg_temp.r('D08b y nada queda a medias', (select j::text::int from _u332 where k = 'filas') = (select count(*) from public.inv_conteo_frecuencia));
insert into _u332 values ('D09', pg_temp.fijar('OW', array['PB'], 'nunca', 'el otro local', 'p332b'));
select pg_temp.r('D09 dos locales no se pisan', (select j @> '{"cambiados": 1}' from _u332 where k = 'D09') and pg_temp.err(pg_temp.fijar('OW', array['PB'], 'mensual')) = '22023'
  and pg_temp.vfila(pg_temp.ver('OW'), 'PB') is null and pg_temp.vfila(pg_temp.ver('OW', null, 'p332b'), 'PB') is not null and jsonb_array_length(pg_temp.ver('MB', null, 'p332b')->'productos') = 1
  and pg_temp.frec('PB', '2099-01-01') = 'semanal' and pg_temp.frec('PB', '2099-01-01', 'p332b') = 'nunca' and pg_temp.err(pg_temp.fijar('OW', array['CA'], 'nunca', 'local que no existe', 'p332z')) = '42501');

-- ── E · qué toca, y la carga firmada (como la hará el script: directo, con fecha pasada) ──
insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por) values
  ('p332a', pg_temp.k('SU'), 'mensual', '2026-12-28', 'carga ficticia', gen_random_uuid(), pg_temp.k('OW')), ('p332a', pg_temp.k('GE'), 'nunca', '2026-12-28', 'carga ficticia', gen_random_uuid(), pg_temp.k('OW'));
select pg_temp.r('E01 el esquema permite la carga con fecha 28-dic, y antes de esa fecha sigue semanal', pg_temp.frec('SU', '2026-12-28') = 'mensual' and pg_temp.frec('SU', '2026-12-27') = 'semanal');
select pg_temp.r('E02 mensual: toca el día 1 y ningún lunes que no sea 1', pg_temp.toca('SU', '2027-01-01') and not pg_temp.toca('SU', '2027-01-04') and pg_temp.toca('SU', '2027-02-01') and pg_temp.toca('SU', '2026-12-21'));
select pg_temp.r('E03 nunca no toca; sin fila (semanal) toca siempre', not pg_temp.toca('GE', '2027-01-01') and not pg_temp.toca('GE', '2027-01-04') and pg_temp.toca('GC', '2027-01-01') and pg_temp.toca('GC', '2027-01-04'));
create function pg_temp.dir(p_sql text) returns text language plpgsql as $f$ begin execute p_sql; return 'entró'; exception when others then return sqlstate; end $f$;
select pg_temp.r('E04 la tabla solo suma: ni cambiar, ni borrar, ni vaciar, ni siquiera por SQL directo', pg_temp.dir('update public.inv_conteo_frecuencia set motivo = ''otro motivo''') = '42501'
  and pg_temp.dir('delete from public.inv_conteo_frecuencia') = '42501' and pg_temp.dir('truncate public.inv_conteo_frecuencia') = '42501');
select pg_temp.r('E05 «desde» es una fecha de conteo (lunes o día 1), y no se repite (producto, desde, n)',
  pg_temp.dir(format('insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por) values (''p332a'', %L, ''nunca'', ''2026-12-29'', ''martes'', %1$L, %1$L)', pg_temp.k('GC'))) = '23514'
  and pg_temp.dir(format('insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por) values (''p332a'', %L, ''nunca'', ''2026-12-28'', ''repetida'', %1$L, %1$L)', pg_temp.k('SU'))) = '23505');
select pg_temp.r('E06 se lee lo de ahora y lo que viene, con quién, cuándo y por qué', (select f->'ahora' = 'null'::jsonb and f->'proxima' @> jsonb_build_object('frecuencia', 'nunca', 'desde', pg_temp.prox(2)) and f->'proxima' ?& array['por', 'en', 'motivo']
     from (select pg_temp.vfila(pg_temp.ver('MA'), 'BA') as f) x) and pg_temp.vfila(pg_temp.ver('JC', 'cocina'), 'BA') is null and pg_temp.vfila(pg_temp.ver('OW'), 'GC') is null,
  pg_temp.vfila(pg_temp.ver('MA'), 'BA')::text);

-- ── F · CON filas en el local de volumen, los cálculos siguen igual; y cuánto tarda ──
create temp table _ms332 (q text, ms numeric) on commit drop;
do $v$
declare t timestamptz := clock_timestamp(); v jsonb;
begin
  v := pg_temp.como(pg_temp.k('OW'), format('public.inv_conteo_frecuencia_fijar(%L, %L::uuid[], %L, %L)', 'p332v', (select array_agg(id) from _k332 where k ~ '^vp\d+$'), 'nunca', 'volumen'));
  insert into _ms332 values ('fijar 480', extract(epoch from clock_timestamp() - t) * 1000);
  perform pg_temp.r('F01 480 productos en un solo lote', v->>'cambiados' = '480', v::text);
  insert into public.inv_conteo_frecuencia (location_id, producto_id, frecuencia, desde, motivo, lote, por)   -- y tres años de cambios, uno por mes
    select 'p332v', k.id, case when m % 2 = 0 then 'mensual' else 'nunca' end, (date '2023-12-01' + make_interval(months => m))::date, 'volumen', gen_random_uuid(), pg_temp.k('OW')
      from _k332 k, generate_series(0, 35) m where k.k ~ '^vp\d+$' and (date '2023-12-01' + make_interval(months => m))::date < pg_temp.prox(1);
  t := clock_timestamp(); v := pg_temp.ver('OW', null, 'p332v');
  insert into _ms332 values ('leer 480 con 36 cambios', extract(epoch from clock_timestamp() - t) * 1000);
  perform pg_temp.r('F02 se leen los 480', jsonb_array_length(v->'productos') = 480);
  perform pg_temp.r('F03 con todo en «no se cuenta», ningún cálculo cambió todavía (nadie lee la regla)', pg_temp.distintas() is null, pg_temp.distintas());
end $v$;
select pg_temp.r('F04 fijar y leer, menos de 1 s cada uno', (select max(ms) from _ms332) < 1000, (select string_agg(q || ' ' || round(ms), ' · ') from _ms332));

-- ── M · mutaciones: cada una se deshace sola ──
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean; v_res text;
begin
  begin
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'SANO' else 'sin mutar ya no se cumple' end;
  exception when others then v_res := sqlerrm; end;
  if v_res <> 'SANO' then perform pg_temp.r('MUT ' || p_nombre, false, left(v_res, 120)); return; end if;
  begin
    if p_fn is null then execute p_de;
    else
      v_def := pg_get_functiondef(p_fn::regprocedure);
      if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
      execute replace(v_def, p_de, p_a);
    end if;
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok is true then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then v_res := sqlerrm; end;
  perform pg_temp.r('MUT ' || p_nombre, v_res = 'MUT:cae', left(v_res, 120));
end $f$;
select pg_temp.mutar('M01 «hoy» en UTC', 'public._inv_frecuencia_desde(text,uuid,timestamptz)', 'America/Costa_Rica', 'UTC', $$pg_temp.desde('GC', '2026-11-09 23:30-06') = '2026-11-09'$$);
select pg_temp.mutar('M02 rige sobre el conteo ya pasado', 'public._inv_frecuencia_desde(text,uuid,timestamptz)', 'generate_series(0, 60)', 'generate_series(-6, 60)', $$pg_temp.desde('GC', '2026-11-03 08:00-06') = '2026-11-09'$$);
select pg_temp.mutar('M03 no mira los envíos', 'public._inv_frecuencia_desde(text,uuid,timestamptz)', $$e.tipo <> 'prueba'$$, 'false', $$pg_temp.desde('BZ', '2026-11-09 08:00-06') = '2026-11-16'$$);
select pg_temp.mutar('M04 mira los envíos de otro local', 'public._inv_frecuencia_desde(text,uuid,timestamptz)', 'e.location_id = p_local', 'true', $$pg_temp.desde('GC', '2026-11-09 08:00-06') = '2026-11-09'$$);
select pg_temp.mutar('M05 mira los envíos de la otra área', 'public._inv_frecuencia_desde(text,uuid,timestamptz)', 'e.area in (select area from areas)', 'true', $$pg_temp.desde('GC', '2026-11-09 08:00-06') = '2026-11-09'$$);
select pg_temp.mutar('M06 un envío de prueba frena', 'public._inv_frecuencia_desde(text,uuid,timestamptz)', $$ and e.tipo <> 'prueba'$$, '', $$pg_temp.desde('GC', '2026-11-09 08:00-06') = '2026-11-09'$$);
select pg_temp.mutar('M07 un cambio por venir tapa la última decisión', 'public._inv_frecuencia_desde(text,uuid,timestamptz)', 'greatest(prox.fecha, (select', 'coalesce(prox.fecha, (select',
  $$pg_temp.desde('CA', now() - interval '30 days') >= pg_temp.prox(1)$$);
select pg_temp.mutar('M08 fija cualquiera que ve el local', 'public.inv_conteo_frecuencia_fijar(text,uuid[],text,text)', $$in ('owner', 'contador')$$, $$in ('owner', 'contador', 'manager')$$, $$pg_temp.err(pg_temp.fijar('MA', array['GC'], 'nunca')) = '42501'$$);
select pg_temp.mutar('M09 no mira de qué local es el producto', 'public.inv_conteo_frecuencia_fijar(text,uuid[],text,text)', 'p.id = x and p.location_id = p_local', 'p.id = x', $$pg_temp.err(pg_temp.fijar('OW', array['PB'], 'mensual')) = '22023'$$);
select pg_temp.mutar('M10 sin motivo', 'public.inv_conteo_frecuencia_fijar(text,uuid[],text,text)', 'not between 3 and 200', '> 200', $$pg_temp.err(pg_temp.fijar('OW', array['GC'], 'nunca', ' a ')) = '22023'$$);
select pg_temp.mutar('M11 vale la primera fila y no la última', 'public._inv_frecuencia(text,uuid,date)', 'f.n desc', 'f.n', $$pg_temp.frec('CA', pg_temp.prox(1)) = 'nunca'$$);
select pg_temp.mutar('M12 la regla rige antes de su fecha', 'public._inv_frecuencia(text,uuid,date)', 'and f.desde <= p_fecha', '', $$pg_temp.frec('SU', '2026-12-27') = 'semanal'$$);
select pg_temp.mutar('M13 la regla de un local vale en el otro', 'public._inv_frecuencia(text,uuid,date)', 'f.location_id = p_local and ', '', $$pg_temp.frec('PB', '2099-01-01') = 'semanal'$$);
select pg_temp.mutar('M14 lo mensual toca todos los lunes', 'public._inv_toca(text,uuid,date)', 'extract(day from p_fecha) = 1', 'extract(day from p_fecha) = 1 or extract(isodow from p_fecha) = 1', $$not pg_temp.toca('SU', '2027-01-04')$$);
select pg_temp.mutar('M15 lee cualquiera con sesión', 'public.inv_conteo_frecuencias(text,text)', ') is not true then', ') is null then', $$pg_temp.err(pg_temp.ver('SA', 'cocina')) = '42501' and pg_temp.err(pg_temp.ver('MB')) = '42501'$$);
select pg_temp.mutar('M16 el jefe ve la otra área', 'public.inv_conteo_frecuencias(text,text)', 'public._inv_puede_configurar(p_local, p_area)', $m$public._inv_puede_configurar(p_local, 'cocina')$m$, $$pg_temp.err(pg_temp.ver('JC', 'barra')) = '42501'$$);
select pg_temp.mutar('M17 sin el candado, la tabla se edita', null, 'drop trigger inv_conteo_frecuencia_solo_suma on public.inv_conteo_frecuencia', null, $$pg_temp.dir('delete from public.inv_conteo_frecuencia') = '42501'$$);
select pg_temp.mutar('M18 permiso directo sobre la tabla', null, 'grant select on public.inv_conteo_frecuencia to authenticated', null, $$not has_table_privilege('authenticated', 'public.inv_conteo_frecuencia', 'select')$$);
select pg_temp.mutar('M19 anon ejecuta', null, 'grant execute on function public.inv_conteo_frecuencias(text, text) to anon', null, $$not has_function_privilege('anon', 'public.inv_conteo_frecuencias(text,text)', 'execute')$$);
select pg_temp.mutar('M20 el control de «nada cambió» muerde: alguien lee la regla en el stock', 'public.inv_stock(text,text,date)', 'return v_res;', $$return v_res || jsonb_build_object('regla', public._inv_toca(p_local, null, v_fecha));$$, $$pg_temp.distintas() is null$$);

-- ── R · vuelta atrás ──
do $r$ begin
  begin
    execute $guardaR$
-- @@332RG@@
$guardaR$;
    perform pg_temp.r('R01 con filas, el rollback se para', false);
  exception when others then perform pg_temp.r('R01 con filas, el rollback se para', sqlerrm like '332 rollback: hay % frecuencias guardadas%', sqlerrm); end;
end $r$;
set local satori.r332_borrar = 'si';
-- @@332R@@
select pg_temp.r('R02 después del rollback el catálogo entero es el de antes', not exists (select 1 from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella),
  (select string_agg(cosa, ', ') from _cat0 a full join pg_temp.catalogo() b using (cosa) where a.huella is distinct from b.huella));
select pg_temp.r('R03 y las 51 lecturas, idénticas', pg_temp.distintas() is null, pg_temp.distintas());

do $fin$
declare v_mal text; v_n int; v_m int; v_t text;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 600) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r332;
  select string_agg(q || ' ' || round(ms) || ' ms', ' · ') || format(' · stock y consumo: antes %s ms, después %s ms (máximo)', (select round(max(ms)) from _antes), (select round(max(ms)) from _desp)) into v_t from _ms332;
  if v_mal is null then raise exception E'332-OK % casos (% mutaciones caen)\n%', v_n, v_m, v_t;
  else raise exception E'332-FALLAN de %:\n%\n%', v_n, v_mal, v_t; end if;
end $fin$;
rollback;
