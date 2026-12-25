-- 304_pruebas · Un producto que se cuenta en Barra y en Cocina. UNA transacción descartada, sobre una base con la 302: siembra un local con
-- volumen parecido al de prod SIN compartidos y guarda lo que dan la 302 y el stock de la 249; aplica la 304 y exige lo mismo; corre los
-- casos y las mutaciones; aplica el rollback; termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/304_pruebas.py.
-- Resultado: «304-OK …» o «304-FALLAN …». Todo ficticio.
-- p304a (caminos, con now()): BA BB en Barra, CA en Cocina · p304c (cuentas): BA en Barra, CA CB en Cocina; conteos A (hace 14 días), M (hace
-- 7) y B (hoy) · p304v (volumen).
begin;
create temp table _r304 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r304 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k304 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
grant select on _k304 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k304 where k = p_k $f$;
insert into _k304 (k) values ('OW'), ('CO'), ('MA'), ('JC'), ('JB'), ('IN'), ('E1'), ('EC'), ('EB'), ('DC');
create function pg_temp.d(p text) returns date language sql stable as $f$ select public._inv_hoy_cr() - case p when 'A' then 14 when 'M' then 7 else 0 end $f$;
insert into public.locations (id, name) values ('p304a', 'Local Ficticio 304 A'), ('p304b', 'Local Ficticio 304 B'), ('p304c', 'Local Ficticio 304 C'), ('p304v', 'Local Ficticio 304 V');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 304 ' || k)::jsonb from _k304 where k in ('OW', 'CO', 'MA', 'JC', 'JB', 'IN');
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('JC', 'salonero', true), ('JB', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k304);
insert into public.profile_locations (profile_id, location_id, principal) select pg_temp.k(k), l, l = 'p304a' from unnest(array['MA', 'JC', 'JB']) k, unnest(array['p304a', 'p304c']) l;
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values
  (pg_temp.k('E1'), 'Ficticio 304 cuenta', 'barman', true, 'p304a', null), (pg_temp.k('EC'), 'Ficticio 304 jefe cocina', 'cocina', true, 'p304a', pg_temp.k('JC')),
  (pg_temp.k('EB'), 'Ficticio 304 jefe barra', 'barman', true, 'p304a', pg_temp.k('JB'));
insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) select pg_temp.k(e), l, a, pg_temp.k('OW')
  from (values ('EC', 'cocina'), ('EB', 'barra')) v(e, a), unnest(array['p304a', 'p304c']) l;
create function pg_temp.lugar(p_k text, p_local text, p_area text) returns void language sql as $f$
  insert into _k304 (k) values (p_k) on conflict do nothing;
  insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
  values (pg_temp.k(p_k), p_local, p_area, 'Lugar ' || p_k, 0, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06') $f$;
create function pg_temp.prod(p_k text, p_local text, p_area text, p_costo numeric default null) returns void language sql as $f$
  insert into _k304 (k) values (p_k) on conflict do nothing;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, costo_manual)
  values (pg_temp.k(p_k), p_local, 'Producto ' || p_k, 'botella', p_area, 'alimentos', 'alimentos', true, pg_temp.k('OW'), 'owner', p_costo) $f$;
create function pg_temp.asig(p_prod text, p_lugar text, p_en timestamptz default '2026-01-01 12:00-06', p_baja timestamptz default null) returns void language sql as $f$
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, activo, por, en, baja_por, baja_en)
  select lg.location_id, lg.id, pg_temp.k(p_prod), 0, p_baja is null, pg_temp.k('OW'), p_en, case when p_baja is not null then pg_temp.k('OW') end, p_baja
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar) $f$;
create function pg_temp.envio(p_lugar text, p_fecha date, p_tipo text, p_aprob boolean) returns void language sql as $f$
  insert into _k304 (k) values (p_lugar || '@' || p_fecha) on conflict do nothing;
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado,
                                        enviado_en, recibido_en, aprobado_por, aprobado_en)
  select pg_temp.k(p_lugar || '@' || p_fecha), lg.location_id, lg.area, lg.id, p_fecha, pg_temp.k('E1'), pg_temp.k('OW'), p_tipo,
         'vigente', p_fecha + time '08:00', p_fecha + time '08:00',
         case when p_aprob then pg_temp.k('CO') end, case when p_aprob then p_fecha + time '09:00' end
    from public.inv_lugares lg where lg.id = pg_temp.k(p_lugar) $f$;
create function pg_temp.lin(p_lugar text, p_fecha date, p_prod text, p_cant numeric) returns void language sql as $f$
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad) values (pg_temp.k(p_lugar || '@' || p_fecha), pg_temp.k(p_prod), p_cant) $f$;
create function pg_temp.mov(p_prod text, p_tipo text, p_cant numeric, p_costo numeric, p_fecha date, p_recibido timestamptz,
                            p_estado text) returns void language sql as $f$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en,
                                      proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  select p.location_id, p_tipo, p.id, p_cant, p_costo, 'CRC', 1, p_fecha, p_recibido, 'prov-304', 'foto', 'p304-' || gen_random_uuid(),
         'p304-' || gen_random_uuid(), 1, p_cant, p_estado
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
create function pg_temp.cr(p_quien text, p_local text, p_area text, p_desde date default null, p_hasta date default null)
returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_consumo_real(%L, %L, %L::date, %L::date)', p_local, p_area, p_desde, p_hasta)) $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.fila(p jsonb, p_prod text) returns jsonb language sql as $f$
  select e from jsonb_array_elements(p->'productos') e where e->>'producto_id' = pg_temp.k(p_prod)::text $f$;
create function pg_temp.n(p jsonb, p_prod text, p_campo text) returns numeric language sql as $f$
  select (pg_temp.fila(p, p_prod)->>p_campo)::numeric $f$;
create function pg_temp.stk(p_quien text, p_local text, p_area text, p_fecha date) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_stock(%L, %L, %L::date)', p_local, p_area, p_fecha)) $f$;

-- ── volumen parecido a prod, SIN compartidos: 480 productos, 4 + 13 lugares, 26 semanas, 12 000 movimientos. 24 productos se mudaron de
-- área (algunos el mismo día de un conteo, y con número en las dos) y 60 se reordenaron ──
insert into _k304 (k) select 'vl' || i from generate_series(1, 17) i union all select 'vp' || i from generate_series(1, 480) i;
insert into public.inv_lugares (id, location_id, area, nombre, orden, creado_por, creado_en)
select pg_temp.k('vl' || i), 'p304v', case when i <= 4 then 'barra' else 'cocina' end, 'Lugar V ' || i, i, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06' from generate_series(1, 17) i;
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, costo_manual)
select pg_temp.k('vp' || i), 'p304v', 'Producto V ' || i, 'botella', case when i <= 40 then 'general' when i <= 217 then 'barra' else 'cocina' end, 'alimentos', 'alimentos', true,
       pg_temp.k('OW'), 'owner', case when i % 9 > 0 then 100 + i end from generate_series(1, 480) i;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en)
select 'p304v', pg_temp.k('vl' || l), pg_temp.k('vp' || i), i, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06'
  from generate_series(1, 480) i, lateral (select case when i <= 217 then 1 + i % 4 else 5 + i % 13 end as l
                                           union select case when i <= 217 then 1 + (i + 1) % 4 else 5 + (i + 6) % 13 end where i % 5 < 2) x;
-- se mudan de Barra a Cocina: sale y entra en el mismo instante; i % 3 = 0, el mismo día del conteo de hace 7 días
create function pg_temp.cuando(i int) returns timestamptz language sql as $f$
  select ((public._inv_hoy_cr() - case i % 3 when 0 then 7 when 1 then 10 else 3 end) + time '10:00') at time zone 'America/Costa_Rica' $f$;
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en)
select 'p304v', pg_temp.k('vl' || (5 + i % 13)), pg_temp.k('vp' || i), i, pg_temp.k('OW'), pg_temp.cuando(i) from generate_series(1, 24) i;
update public.inv_producto_lugar pl set activo = false, baja_por = pg_temp.k('OW'), baja_en = pg_temp.cuando(i)
  from generate_series(1, 24) i, public.inv_lugares lg where pl.producto_id = pg_temp.k('vp' || i) and lg.id = pl.lugar_id and lg.area = 'barra';
-- reordenar: sale y entra en el mismo lugar
with x as (update public.inv_producto_lugar pl set activo = false, baja_por = pg_temp.k('OW'), baja_en = now() - interval '20 days'
             from generate_series(300, 359) i where pl.producto_id = pg_temp.k('vp' || i) returning pl.*)
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en) select location_id, lugar_id, producto_id, orden + 1, por, baja_en from x;
insert into _k304 (k) select 'vl' || l || '@' || (public._inv_hoy_cr() - 7 * s) from generate_series(1, 17) l, generate_series(0, 25) s;
insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, estado, enviado_en, recibido_en, aprobado_por, aprobado_en)
select pg_temp.k('vl' || l || '@' || (public._inv_hoy_cr() - 7 * s)), 'p304v', case when l <= 4 then 'barra' else 'cocina' end, pg_temp.k('vl' || l), public._inv_hoy_cr() - 7 * s,
       pg_temp.k('E1'), pg_temp.k('OW'), 'completo', 'vigente', now(), now(), pg_temp.k('CO'), now() from generate_series(1, 17) l, generate_series(0, 25) s;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
select distinct on (e.id, pl.producto_id) e.id, pl.producto_id, 1 + abs(hashtext(e.lugar_id::text || pl.producto_id::text || e.fecha_conteo)) % 40
  from public.inv_conteo_envios e join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id
 where e.location_id = 'p304v' and pl.en < ((e.fecha_conteo + 1)::timestamp at time zone 'America/Costa_Rica')
   and (pl.baja_en is null or pl.baja_en >= (e.fecha_conteo::timestamp at time zone 'America/Costa_Rica'));
insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, recibido_en, proveedor, origen, origen_linea,
                                    idem_key, factor_usado, cantidad_original, estado)
select 'p304v', 'compra', pg_temp.k('vp' || (1 + i % 480)), 1 + i % 5, 100 + i % 900, 'CRC', 1, public._inv_hoy_cr() - i % 181, null, 'prov-304', 'foto', 'p304v-' || i,
       'p304v-' || i, 1, 1 + i % 5, case when i % 50 = 0 then 'a_confirmar' else 'vigente' end from generate_series(1, 12000) i;
analyze public.inv_conteo_envios; analyze public.inv_conteo_lineas; analyze public.inv_movimientos; analyze public.inv_producto_lugar; analyze public.inv_productos;
-- lo que contestan el consumo (6 períodos × 2 áreas) y el stock (6 fechas × 2 áreas)
create function pg_temp.foto() returns table (q text, j jsonb, ms numeric) language plpgsql as $f$
declare a text; s int; t timestamptz;
begin
  foreach a in array array['barra', 'cocina'] loop
    for s in 0 .. 5 loop
      t := clock_timestamp();
      j := case when s < 5 then pg_temp.cr('OW', 'p304v', a, public._inv_hoy_cr() - 7 * (s + 1), public._inv_hoy_cr() - 7 * s)
                else pg_temp.cr('OW', 'p304v', a, public._inv_hoy_cr() - 175, public._inv_hoy_cr()) end;
      q := 'consumo ' || a || ' ' || s; ms := extract(epoch from clock_timestamp() - t) * 1000; return next;
      t := clock_timestamp(); j := pg_temp.stk('OW', 'p304v', a, public._inv_hoy_cr() - 3 * s);
      q := 'stock ' || a || ' ' || s; ms := extract(epoch from clock_timestamp() - t) * 1000; return next;
    end loop;
  end loop;
end $f$;
create temp table _antes on commit drop as select * from pg_temp.foto();
-- @@304@@
create temp table _desp on commit drop as select * from pg_temp.foto();
-- sin las claves nuevas (compartidos · compartido · contado_aca), que tienen que venir vacías
create function pg_temp.sin(p jsonb) returns jsonb language sql as $f$
  select (p - 'compartidos') || jsonb_build_object('productos', (select jsonb_agg(e - 'compartido' - 'contado_aca' order by o) from jsonb_array_elements(p->'productos') with ordinality t(e, o))) $f$;
create function pg_temp.distintas() returns bigint language sql as $f$ select count(*) from _antes a join pg_temp.foto() d using (q) where a.j is distinct from pg_temp.sin(d.j) $f$;
select pg_temp.r('V01 SIN compartidos (con 24 que se mudaron de área y 60 reordenados), consumo y stock dan idéntico a la 302: 24 lecturas',
  (select count(*) from _antes a join _desp d using (q) where a.j = pg_temp.sin(d.j) and not a.j ? 'error' and jsonb_array_length(a.j->'productos') > 150) = 24,
  (select string_agg(q, ', ') from _antes a join _desp d using (q) where a.j is distinct from pg_temp.sin(d.j)));
select pg_temp.r('V02 y lo nuevo viene vacío: nadie compartido, «Compartidos» sin monto (null, no 0)',
  (select bool_and(case when q like 'consumo%' then j->'compartidos' = '{"productos": 0, "con_consumo": 0, "negativos": 0, "sin_costo": 0, "se_gasto_crc": null}' else true end)
      and not bool_or(j @> '{"productos": [{"compartido": true}]}') from _desp));
select pg_temp.r('V03 la siembra muerde: hay mudados con número en las dos áreas el mismo día',
  (select count(*) from generate_series(1, 24) i where pg_temp.fila((select j from _antes where q = 'consumo barra 1'), 'vp' || i)->'otras_areas' = '["cocina"]') >= 8);

-- ── candado y marca (p304a) ──
select pg_temp.lugar('BA', 'p304a', 'barra'), pg_temp.lugar('BB', 'p304a', 'barra'), pg_temp.lugar('CA', 'p304a', 'cocina'), pg_temp.lugar('XB', 'p304b', 'cocina');
select pg_temp.prod(k, 'p304a', 'general') from unnest(array['G0', 'G1', 'G2', 'G3']) k;
select pg_temp.prod('KC', 'p304a', 'cocina'), pg_temp.prod('XG', 'p304b', 'general');
select pg_temp.asig(k, 'BA') from unnest(array['G0', 'G1', 'G2', 'G3']) k;
insert into public.inv_conteo_areas (location_id, area, arranque, activo, por) select 'p304a', a, date '2026-01-01', true, pg_temp.k('OW') from unnest(array['barra', 'cocina']) a;
insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por, ultimo_uso)
values (pg_temp.k('DC'), 'p304a', 'Tablet 304 cocina', array['cocina'], encode(sha256(convert_to(repeat('7', 40), 'UTF8')), 'hex'), pg_temp.k('OW'), now());
create function pg_temp.marcar(p_quien text, p_prod text, p_si boolean, p_local text default 'p304a') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_producto_compartir(%L, %L, %L)', p_local, pg_temp.k(p_prod), p_si)) $f$;
create function pg_temp.fijar(p_quien text, p_lugar text, p_prods text[]) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_lugar_productos(%L, %L::uuid[])', pg_temp.k(p_lugar), (select array_agg(pg_temp.k(x)) from unnest(p_prods) x))) $f$;
create function pg_temp.ubi(p_quien text, p_area text, p_prod text, p_acc text, p_de text, p_a text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(p_quien), format('public.inv_ubicar(''p304a'', %L, %L, %L, %L::uuid, %L::uuid)', p_area, pg_temp.k(p_prod), p_acc, pg_temp.k(p_de), pg_temp.k(p_a))) $f$;
create function pg_temp.tablet(p_prod text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.inv_aparato_agregar(%L, %L, %L, %L)', repeat('7', 40), pg_temp.k('CA'), pg_temp.k(p_prod), pg_temp.k('E1'))) $f$;
create function pg_temp.ofrece(p_prod text) returns boolean language sql as $f$
  select exists (select 1 from jsonb_array_elements(pg_temp.como(null, format('public.inv_aparato_productos(%L, ''cocina'')', repeat('7', 40)))) e where e->>'id' = pg_temp.k(p_prod)::text) $f$;
create function pg_temp.en(p_prod text, p_lugar text) returns boolean language sql as $f$
  select exists (select 1 from public.inv_producto_lugar where producto_id = pg_temp.k(p_prod) and lugar_id = pg_temp.k(p_lugar) and activo) $f$;

select pg_temp.r('L01 sin marca, en la otra área: 23505 por los tres caminos (fijar, ubicar, tablet) y la tablet no lo ofrece',
  pg_temp.err(pg_temp.fijar('JC', 'CA', array['G0'])) = '23505' and pg_temp.err(pg_temp.ubi('JC', 'cocina', 'G0', 'aca', null, 'CA')) = '23505'
  and pg_temp.err(pg_temp.tablet('G0')) = '23505' and not pg_temp.ofrece('G0') and not pg_temp.en('G0', 'CA'), pg_temp.tablet('G0')::text);
select pg_temp.r('L02 marca solo el owner: manager, contador, jefes, cuenta inactiva y anon, 42501',
  (select bool_and(pg_temp.err(pg_temp.marcar(q, 'G1', true)) = '42501') from unnest(array['MA', 'CO', 'JC', 'JB', 'IN']) q)
  and pg_temp.err(pg_temp.como(null, format('public.inv_producto_compartir(''p304a'', %L, true)', pg_temp.k('G1')))) = '42501' and not exists (select 1 from public.inv_producto_compartido));
select pg_temp.r('L03 el que no es «general» no se marca (22023, lo nombra)', pg_temp.marcar('OW', 'KC', true)->>'error' like '22023:%Producto KC%general%', pg_temp.marcar('OW', 'KC', true)::text);
create temp table _j304 (k text primary key, j jsonb) on commit drop;   -- lo que escribe va en su propia sentencia; se mira en la siguiente
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select j from _j304 where k = p_k $f$;
insert into _j304 select 'm' || k, pg_temp.marcar('OW', k, true) from unnest(array['G1', 'G2', 'G3']) k;
select pg_temp.r('L04 marcar deja quién y cuándo; repetir no duplica',
  (select bool_and(j @> '{"compartido": true, "ya_estaba": false}') from _j304) and pg_temp.marcar('OW', 'G1', true) @> '{"ya_estaba": true}'
  and (select count(*) from public.inv_producto_compartido where por = pg_temp.k('OW') and baja_en is null) = 3);
select pg_temp.r('L05 otro local: no se marca un producto con el local equivocado, ni sin local, y la marca no viaja',
  pg_temp.err(pg_temp.marcar('OW', 'XG', true)) = '22023' and pg_temp.err(pg_temp.marcar('OW', 'G1', true, 'p304b')) = '22023' and pg_temp.err(pg_temp.marcar('OW', 'G1', true, null)) = '22023'
  and public._inv_compartidos_marcados('p304b', array[pg_temp.k('G1'), pg_temp.k('XG')]) = '{}' and public._inv_compartidos_marcados('p304a', array[pg_temp.k('G1'), pg_temp.k('G0')]) = array[pg_temp.k('G1')]);
select pg_temp.r('L06 marcado entra: el jefe de Cocina lo fija y lo ubica', pg_temp.fijar('JC', 'CA', array['G1']) = '1' and pg_temp.ubi('JC', 'cocina', 'G2', 'aca', null, 'CA') ? 'accion'
  and pg_temp.en('G1', 'CA') and pg_temp.en('G2', 'CA') and pg_temp.en('G1', 'BA'));
insert into _j304 values ('ofrece', to_jsonb(pg_temp.ofrece('G3')));
insert into _j304 values ('tablet', pg_temp.tablet('G3'));
select pg_temp.r('L07 la tablet lo ofrece y lo agrega: queda una propuesta por confirmar para el jefe de Cocina, que ve dónde más está',
  pg_temp.j('ofrece') = 'true' and pg_temp.j('tablet') @> '{"ya_estaba": false}' and pg_temp.en('G3', 'CA')
  and exists (select 1 from public.inv_ubicar_propuestas where producto_id = pg_temp.k('G3') and area = 'cocina' and fuente = 'aparato' and estado = 'pendiente')
  and pg_temp.como(pg_temp.k('JC'), $$public.inv_ubicar_pendientes('p304a', 'cocina')$$) @> jsonb_build_object('por_confirmar', jsonb_build_array(jsonb_build_object('producto_id', pg_temp.k('G3'),
        'fuente', 'aparato', 'ya_en', jsonb_build_array(jsonb_build_object('area', 'barra'))))));
select pg_temp.r('L08 una lista con uno sin marcar no entra, aunque los otros estén marcados', pg_temp.err(pg_temp.fijar('JC', 'CA', array['G1', 'G2', 'G3', 'G0'])) = '23505');
select pg_temp.r('L09 cada jefe configura solo su área: el de Cocina no toca Barra ni al revés',
  pg_temp.err(pg_temp.ubi('JC', 'barra', 'G1', 'sacar', 'BA', null)) = '42501' and pg_temp.err(pg_temp.fijar('JC', 'BA', array['G1'])) = '42501' and pg_temp.err(pg_temp.fijar('JB', 'CA', array['G1'])) = '42501');
select pg_temp.r('L10 no se desmarca mientras esté en las dos: P0001 con los dos lugares', pg_temp.marcar('OW', 'G1', false)->>'error' like 'P0001:%Lugar BA (barra), Lugar CA (cocina)%', pg_temp.marcar('OW', 'G1', false)::text);
select pg_temp.ubi('JC', 'cocina', 'G2', 'fuera', null, null);
insert into _j304 values ('des', pg_temp.marcar('OW', 'G2', false));
insert into _j304 values ('cand', pg_temp.ubi('JC', 'cocina', 'G2', 'aca', null, 'CA'));
insert into _j304 values ('otra', pg_temp.marcar('OW', 'G2', true));
select pg_temp.r('L11 sacado de Cocina se desmarca (queda la baja) y vuelve el candado; se puede marcar de nuevo',
  pg_temp.j('des') @> '{"compartido": false, "ya_estaba": false}' and pg_temp.err(pg_temp.j('cand')) = '23505' and pg_temp.en('G2', 'BA')
  and pg_temp.j('otra') @> '{"ya_estaba": false}' and (select count(*) from public.inv_producto_compartido where producto_id = pg_temp.k('G2')) = 2);
select pg_temp.r('L12 la tabla y los ayudantes no se leen ni se corren: owner, jefe y anon, 42501',
  (select bool_and(pg_temp.err(pg_temp.como(u, '(select count(*) from public.inv_producto_compartido)')) = '42501' and pg_temp.err(pg_temp.como(u, $$(select count(*) from public._inv_compartidos('p304a'))$$)) = '42501'
      and pg_temp.err(pg_temp.como(u, $$public._inv_compartidos_marcados('p304a', '{}')$$)) = '42501') from unnest(array[pg_temp.k('OW'), pg_temp.k('JC'), null]) u)
  and (select relrowsecurity from pg_class where oid = 'public.inv_producto_compartido'::regclass) and not exists (select 1 from pg_policies where tablename = 'inv_producto_compartido')
  and has_function_privilege('authenticated', 'public.inv_producto_compartir(text,uuid,boolean)', 'execute') and not has_function_privilege('anon', 'public.inv_producto_compartir(text,uuid,boolean)', 'execute'));
select pg_temp.r('L13 los permisos de las reemplazadas siguen igual (anon: solo las dos del aparato)',
  (select string_agg(p.proname, ',' order by p.proname collate "C") from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
     and p.proname in ('_inv_lugar_productos_hacer', 'inv_ubicar', 'inv_aparato_agregar', 'inv_aparato_productos', 'inv_stock', 'inv_consumo_real')) = 'inv_aparato_agregar,inv_aparato_productos'
  and not has_function_privilege('authenticated', 'public._inv_lugar_productos_hacer(uuid,uuid[],uuid)', 'execute'));
select pg_temp.r('L14 el jefe de Cocina no lee números de Barra: stock, consumo, revisión y catálogo de Barra, 42501; su catálogo no trae lugares de Barra',
  pg_temp.err(pg_temp.stk('JC', 'p304a', 'barra', null)) = '42501' and pg_temp.err(pg_temp.stk('JC', 'p304a', 'cocina', null)) = '42501' and pg_temp.err(pg_temp.cr('JC', 'p304a', 'cocina')) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('JC'), $$public.inv_conteo_catalogo('p304a', 'barra')$$)) = '42501' and pg_temp.err(pg_temp.como(pg_temp.k('JC'), $$public.inv_conteo_revision('p304a', 'barra', current_date)$$)) = '42501'
  and pg_temp.como(pg_temp.k('JC'), $$public.inv_conteo_catalogo('p304a', 'cocina')$$)::text like '%Producto G1%' and pg_temp.como(pg_temp.k('JC'), $$public.inv_conteo_catalogo('p304a', 'cocina')$$)::text not like '%Lugar BA%');
create function pg_temp.lista(p_quien text, p_local text) returns jsonb language sql as $f$ select pg_temp.como(pg_temp.k(p_quien), format('public.inv_compartidos_lista(%L)', p_local)) $f$;
select pg_temp.r('L16 la lista: owner, contador y manager del local leen los marcados con sus lugares de las dos áreas; el que no está marcado no sale',
  pg_temp.lista('OW', 'p304a') @> jsonb_build_array(jsonb_build_object('producto_id', pg_temp.k('G1'), 'marcado', true, 'juntos_desde', public._inv_hoy_cr(), 'juntos_hasta', null,
    'lugares', jsonb_build_array(jsonb_build_object('area', 'barra', 'nombre', 'Lugar BA'), jsonb_build_object('area', 'cocina', 'nombre', 'Lugar CA'))))
  and pg_temp.fila(jsonb_build_object('productos', pg_temp.lista('OW', 'p304a')), 'G0') is null and jsonb_array_length(pg_temp.lista('OW', 'p304a')) = 3
  and pg_temp.lista('CO', 'p304a') = pg_temp.lista('OW', 'p304a') and pg_temp.lista('MA', 'p304a') = pg_temp.lista('OW', 'p304a'), pg_temp.lista('OW', 'p304a')::text);
select pg_temp.r('L17 la lista no la leen los jefes, la cuenta inactiva, anon ni el manager de otro local; sin local, 22023; no trae cantidades ni costos',
  (select bool_and(pg_temp.err(pg_temp.lista(q, 'p304a')) = '42501') from unnest(array['JC', 'JB', 'IN']) q) and pg_temp.err(pg_temp.lista('MA', 'p304b')) = '42501'
  and pg_temp.err(pg_temp.como(null, $$public.inv_compartidos_lista('p304a')$$)) = '42501' and pg_temp.err(pg_temp.lista('OW', null)) = '22023'
  and not exists (select 1 from jsonb_array_elements(pg_temp.lista('OW', 'p304a')) e, jsonb_object_keys(e) c where c not in ('producto_id', 'nombre', 'marcado', 'marcado_en', 'juntos_desde', 'juntos_hasta', 'lugares')));
-- primer conteo en el área nueva
create or replace function public._inv_conteo_fecha(p_dia date) returns date language sql immutable set search_path = public, pg_temp as $$ select p_dia $$;
select pg_temp.envio('BA', pg_temp.d('M'), 'completo', true);
select pg_temp.lin('BA', pg_temp.d('M'), k, 2) from unnest(array['G0', 'G1', 'G2', 'G3']) k;
select pg_temp.r('L15 primer conteo en Cocina: 500 contra 2 de Barra no avisa ni revela la vez pasada (la banda es por lugar)',
  pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L)', repeat('7', 40), jsonb_build_object('id', gen_random_uuid(), 'empleado_id', pg_temp.k('E1'), 'lugar_id', pg_temp.k('CA'), 'tipo', 'completo',
    'lineas', jsonb_build_array(jsonb_build_object('producto_id', pg_temp.k('G1'), 'cantidad', 500), jsonb_build_object('producto_id', pg_temp.k('G3'), 'cantidad', 1))))) @> '{"tipo": "completo", "a_confirmar": []}'
  and not exists (select 1 from public._inv_banda(pg_temp.k('CA'), pg_temp.k('G1'))));

-- ── cuentas (p304c) ──
select pg_temp.lugar('cBA', 'p304c', 'barra'), pg_temp.lugar('cCA', 'p304c', 'cocina'), pg_temp.lugar('cCB', 'p304c', 'cocina');
create function pg_temp.dia(p text, p_mas int default 0) returns timestamptz language sql as $f$ select ((pg_temp.d(p) + p_mas) + time '10:00') at time zone 'America/Costa_Rica' $f$;
-- MG en las dos · S1 solo Barra · S2 solo Cocina · FR entra a Cocina 3 días antes de M · SA sale de Cocina 3 días antes de M · TA entra a Cocina 3 días después de M
-- (A→M era solo de Barra) · NE en M dijeron que no está en CA · NG negativo · SC sin costo
select pg_temp.prod(k, 'p304c', 'general', c) from (values ('MG', 100), ('FR', 10), ('SA', 20), ('TA', 5), ('NE', 7), ('NG', 3), ('SC', null)) v(k, c);
select pg_temp.prod('S1', 'p304c', 'barra', 50), pg_temp.prod('S2', 'p304c', 'cocina', 10);
select pg_temp.asig(k, 'cBA') from unnest(array['MG', 'S1', 'FR', 'SA', 'TA', 'NE', 'NG', 'SC']) k;
select pg_temp.asig(k, 'cCA') from unnest(array['MG', 'S2', 'NG', 'SC']) k;
select pg_temp.asig('MG', 'cCB'), pg_temp.asig('FR', 'cCA', pg_temp.dia('M', -3)), pg_temp.asig('SA', 'cCA', '2026-01-01 12:00-06', pg_temp.dia('M', -3)), pg_temp.asig('TA', 'cCA', pg_temp.dia('M', 3)),
       pg_temp.asig('NE', 'cCA', '2026-01-01 12:00-06', pg_temp.dia('M', 1));
select pg_temp.envio(l, pg_temp.d(f), 'completo', true) from unnest(array['cBA', 'cCA', 'cCB']) l, unnest(array['A', 'M', 'B']) f where not (l = 'cCB' and f = 'B');
select pg_temp.lin('cBA', pg_temp.d(f), p, c) from (values ('A', 'MG', 10), ('A', 'S1', 10), ('A', 'FR', 8), ('A', 'SA', 6), ('A', 'TA', 9), ('A', 'NE', 5), ('A', 'NG', 1), ('A', 'SC', 4),
  ('M', 'MG', 7), ('M', 'S1', 6), ('M', 'FR', 5), ('M', 'SA', 4), ('M', 'TA', 7), ('M', 'NE', 3), ('M', 'NG', 2), ('M', 'SC', 3),
  ('B', 'MG', 5), ('B', 'S1', 5), ('B', 'FR', 4), ('B', 'SA', 1), ('B', 'TA', 6), ('B', 'NE', 1), ('B', 'NG', 2), ('B', 'SC', 1)) v(f, p, c);
select pg_temp.lin('cCA', pg_temp.d(f), p, c) from (values ('A', 'MG', 4), ('A', 'S2', 9), ('A', 'SA', 5), ('A', 'NE', 2), ('A', 'NG', 1), ('A', 'SC', 2),
  ('M', 'MG', 3), ('M', 'S2', 4), ('M', 'FR', 6), ('M', 'NG', 3), ('M', 'SC', 1), ('B', 'MG', 2), ('B', 'S2', 1), ('B', 'FR', 2), ('B', 'TA', 3), ('B', 'NG', 1), ('B', 'SC', 1)) v(f, p, c);
select pg_temp.lin('cCB', pg_temp.d(f), 'MG', c) from (values ('A', 2), ('M', 1)) v(f, c);
insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id, estado, resuelto_por, resuelto_en)
values (pg_temp.k('cCA@' || pg_temp.d('M')), pg_temp.k('NE'), pg_temp.dia('M'), pg_temp.k('E1'), 'sacado', pg_temp.k('OW'), pg_temp.dia('M', 1));
select pg_temp.mov('MG', 'compra', 8, 100, pg_temp.d('A') + 2, null, 'vigente'), pg_temp.mov('MG', 'compra', 5, 100, pg_temp.d('M') + 2, null, 'vigente'),
       pg_temp.mov('S1', 'compra', 3, 50, pg_temp.d('M') + 2, null, 'vigente'), pg_temp.mov('SA', 'compra', 2, 20, pg_temp.d('M') + 2, null, 'vigente');
create function pg_temp.c(p_area text, p_d text, p_h text) returns jsonb language sql as $f$ select pg_temp.cr('OW', 'p304c', p_area, pg_temp.d(p_d), pg_temp.d(p_h)) $f$;
create function pg_temp.igual(p_prod text, p_d text, p_h text) returns boolean language sql as $f$   -- la misma línea en las dos listas (menos otras_areas, que dice «la otra»)
  select coalesce(pg_temp.fila(pg_temp.c('barra', p_d, p_h), p_prod) - 'otras_areas' = pg_temp.fila(pg_temp.c('cocina', p_d, p_h), p_prod) - 'otras_areas', false) $f$;

select pg_temp.r('C01 MG, A→M: había 16 (10 + 4 + 2) + entró 8 − quedó 11 (7 + 3 + 1) = 13, un solo número, igual en las dos listas',
  pg_temp.fila(pg_temp.c('barra', 'A', 'M'), 'MG') @> '{"habia": 16, "entro": 8, "quedo": 11, "se_gasto": 13, "colones": 1300, "motivo": "ok", "compartido": true}' and pg_temp.igual('MG', 'A', 'M'),
  pg_temp.fila(pg_temp.c('barra', 'A', 'M'), 'MG')::text);
-- Barra: S1 200 + TA 10 = 210 · Cocina: S2 50 · Compartidos: MG 1300 + SA (6 + 5 − 4) 140 + NE (5 + 2 − 3) 28 = 1468; NG negativo y SC sin costo, afuera; FR sin consumo
create function pg_temp.suma() returns boolean language sql as $f$
  select (b->>'se_gasto_crc')::numeric = 210 and (c->>'se_gasto_crc')::numeric = 50 and b->'compartidos' = c->'compartidos'
     and b->'compartidos' @> '{"productos": 6, "con_consumo": 5, "negativos": 1, "sin_costo": 1, "se_gasto_crc": 1468}'
     and (b->>'se_gasto_crc')::numeric + (c->>'se_gasto_crc')::numeric + (b->'compartidos'->>'se_gasto_crc')::numeric
         = (select sum(x.col) from (select distinct e->>'producto_id', (e->>'colones')::numeric as col from (select b union all select c) t(j), jsonb_array_elements(t.j->'productos') e
                                     where (e->>'se_gasto')::numeric >= 0) x)
    from (select pg_temp.c('barra', 'A', 'M') as b, pg_temp.c('cocina', 'A', 'M') as c) y $f$;
select pg_temp.r('C02 Barra 210 + Cocina 50 + Compartidos 1468 = la suma de cada producto UNA vez', pg_temp.suma(),
  (pg_temp.c('barra', 'A', 'M') - 'productos' - 'fechas')::text || (pg_temp.c('cocina', 'A', 'M') - 'productos' - 'fechas')::text);
select pg_temp.r('C03 M→B: Cocina no contó CB: MG «—» en las dos listas, con su nombre y su área; ni quedó ni gasto inventados',
  pg_temp.fila(pg_temp.c('barra', 'M', 'B'), 'MG') @> '{"habia": 11, "quedo": null, "se_gasto": null, "colones": null, "motivo": "falta_b", "faltan_hasta": [{"lugar": "Lugar cCB", "estado": "sin_contar", "area": "cocina"}]}'
  and pg_temp.igual('MG', 'M', 'B'), pg_temp.fila(pg_temp.c('barra', 'M', 'B'), 'MG')::text);
select pg_temp.r('C04 y el resto del área no se frena: S1 6 + 3 − 5 = 4 · S2 4 − 1 = 3', pg_temp.n(pg_temp.c('barra', 'M', 'B'), 'S1', 'se_gasto') = 4 and pg_temp.n(pg_temp.c('cocina', 'M', 'B'), 'S2', 'se_gasto') = 3);
select pg_temp.r('C05 FR entró a Cocina en el medio: en A «todavía no» se contaba en Cocina (falta_a, la nombra; no «sin contar»), no se toma como 0; el período siguiente ya da número',
  pg_temp.fila(pg_temp.c('barra', 'A', 'M'), 'FR') @> '{"habia": null, "se_gasto": null, "motivo": "falta_a", "faltan_desde": [{"lugar": "Lugar cCA", "estado": "todavia_no", "area": "cocina"}]}' and pg_temp.igual('FR', 'A', 'M')
  and pg_temp.n(pg_temp.c('barra', 'M', 'B'), 'FR', 'se_gasto') = 5 and pg_temp.igual('FR', 'M', 'B'), pg_temp.fila(pg_temp.c('barra', 'A', 'M'), 'FR')::text);
select pg_temp.r('C06 SA salió de Cocina: ese período todavía es de las dos (11 − 4 = 7); el siguiente es solo de Barra (4 + 2 − 1 = 5) y entra en su total',
  pg_temp.fila(pg_temp.c('barra', 'A', 'M'), 'SA') @> '{"se_gasto": 7, "compartido": true}' and pg_temp.igual('SA', 'A', 'M')
  and pg_temp.fila(pg_temp.c('barra', 'M', 'B'), 'SA') @> '{"se_gasto": 5, "compartido": false, "otras_areas": []}' and pg_temp.fila(pg_temp.c('cocina', 'M', 'B'), 'SA') is null,
  pg_temp.fila(pg_temp.c('barra', 'M', 'B'), 'SA')::text);
select pg_temp.r('C07 TA entró a Cocina después de M: en A→M es solo de Barra y no sale en la lista de Cocina (con su gasto repetido)',
  pg_temp.fila(pg_temp.c('barra', 'A', 'M'), 'TA') @> '{"se_gasto": 2, "compartido": false}' and pg_temp.fila(pg_temp.c('cocina', 'A', 'M'), 'TA') is null);
select pg_temp.r('C08 «no está» aprobado en Cocina (302): ese lugar no pide número; quedó lo de Barra', pg_temp.fila(pg_temp.c('cocina', 'A', 'M'), 'NE') @> '{"quedo": 3, "se_gasto": 4, "motivo": "ok"}' and pg_temp.igual('NE', 'A', 'M'));
select pg_temp.r('C09 manager y contador leen lo mismo que el owner', pg_temp.cr('MA', 'p304c', 'barra', pg_temp.d('A'), pg_temp.d('M')) = pg_temp.c('barra', 'A', 'M') and pg_temp.cr('CO', 'p304c', 'barra', pg_temp.d('A'), pg_temp.d('M')) = pg_temp.c('barra', 'A', 'M'));
select pg_temp.r('C10 los cálculos no miran la marca: en p304c nadie está marcado y MG es compartido igual', not exists (select 1 from public.inv_producto_compartido where location_id = 'p304c'));

select pg_temp.r('C11 la lista trae también al que ya no está en las dos, con las fechas en que sí (SA hasta 3 días antes de M); el que se mudó sin pisarse, no',
  pg_temp.fila(jsonb_build_object('productos', pg_temp.lista('OW', 'p304c')), 'SA') @> jsonb_build_object('marcado', false, 'juntos_desde', '2026-01-01', 'juntos_hasta', pg_temp.d('M') - 3)
  and pg_temp.fila(jsonb_build_object('productos', pg_temp.lista('OW', 'p304c')), 'S1') is null and pg_temp.lista('OW', 'p304v') = '[]', pg_temp.lista('OW', 'p304c')::text);

-- juntos_hasta: VO salió de Cocina y volvió (sigue) · DT dos tramos cerrados: vale el último · LB el vínculo sigue activo y se dio de baja el lugar
select pg_temp.lugar('bBA', 'p304b', 'barra'), pg_temp.lugar('bCA', 'p304b', 'cocina'), pg_temp.lugar('bCX', 'p304b', 'cocina');
select pg_temp.prod('VO', 'p304a', 'general'), pg_temp.prod('DT', 'p304b', 'general'), pg_temp.prod('LB', 'p304b', 'general');
select pg_temp.asig('VO', 'BA'), pg_temp.asig('VO', 'CA', '2026-01-01 12:00-06', pg_temp.dia('A')), pg_temp.asig('VO', 'CA', pg_temp.dia('M'));
select pg_temp.asig('DT', 'bBA'), pg_temp.asig('DT', 'bCA', '2026-01-01 12:00-06', pg_temp.dia('A')), pg_temp.asig('DT', 'bCA', pg_temp.dia('A', 2), pg_temp.dia('M')), pg_temp.asig('LB', 'bBA'), pg_temp.asig('LB', 'bCX');
update public.inv_lugares set baja_en = pg_temp.dia('M', 2), baja_por = pg_temp.k('OW') where id = pg_temp.k('bCX');
create function pg_temp.juntos(p_local text, p_prod text) returns text language sql as $f$
  select concat_ws(' a ', e->>'juntos_desde', coalesce(e->>'juntos_hasta', 'sigue')) from pg_temp.fila(jsonb_build_object('productos', pg_temp.lista('OW', p_local)), p_prod) e $f$;
select pg_temp.r('C12 juntos_hasta con dos tramos: el que volvió sigue; con los dos cerrados, el fin del último', pg_temp.juntos('p304a', 'VO') = '2026-01-01 a sigue'
  and pg_temp.juntos('p304b', 'DT') = '2026-01-01 a ' || pg_temp.d('M'), pg_temp.juntos('p304a', 'VO') || ' · ' || pg_temp.juntos('p304b', 'DT'));
select pg_temp.r('C13 juntos_hasta con el lugar dado de baja y el vínculo todavía activo: el día de la baja del lugar',
  pg_temp.juntos('p304b', 'LB') = '2026-01-01 a ' || (pg_temp.d('M') + 2) and pg_temp.en('LB', 'bCX'), pg_temp.juntos('p304b', 'LB'));

create function pg_temp.s(p_area text, p_f text, p_mas int, p_prod text) returns jsonb language sql as $f$ select pg_temp.fila(pg_temp.stk('OW', 'p304c', p_area, pg_temp.d(p_f) + p_mas), p_prod) $f$;
select pg_temp.r('S01 stock 4 días después de M: MG sin número en las dos, con lo que contó cada una (7 y 3 + 1); la app de hoy lo lee «sin regla»',
  pg_temp.s('barra', 'M', 4, 'MG') @> '{"stock": null, "negativo": false, "compartido": true, "contado_aca": 7, "sin_total": false}' and pg_temp.s('cocina', 'M', 4, 'MG') @> '{"stock": null, "compartido": true, "contado_aca": 4}',
  pg_temp.s('barra', 'M', 4, 'MG')::text);
select pg_temp.r('S02 los demás igual: S1 6 + 3 = 9, sin compartido ni contado_aca', pg_temp.s('barra', 'M', 4, 'S1') @> '{"stock": 9, "compartido": false, "contado_aca": null}');
-- ningún producto con compras suma la compra en las dos áreas
create function pg_temp.doble() returns bigint language sql as $f$
  select count(*) from unnest(array['A', 'M', 'B']) f, generate_series(0, 6) m, public.inv_productos p join _k304 k on k.id = p.id
   where p.location_id = 'p304c' and pg_temp.d(f) + m <= public._inv_hoy_cr()
     and pg_temp.s('barra', f, m, k.k)->>'stock' is not null and pg_temp.s('cocina', f, m, k.k)->>'stock' is not null $f$;
select pg_temp.r('S03 en ninguna fecha un producto tiene stock en las dos áreas (la compra nunca se suma dos veces)', pg_temp.doble() = 0, pg_temp.doble()::text);
select pg_temp.r('S04 SA: recién sacado de Cocina, sin número (la compra pudo ir a las dos); desde el conteo siguiente, solo Barra: 4 + 2 = 6; Cocina no lo sigue sumando',
  pg_temp.s('barra', 'M', -1, 'SA') @> '{"stock": null, "compartido": true}' and pg_temp.s('barra', 'M', 4, 'SA') @> '{"stock": 6, "compartido": false}' and pg_temp.s('cocina', 'M', 4, 'SA') @> '{"stock": null, "compartido": true}',
  pg_temp.s('barra', 'M', -1, 'SA')::text || pg_temp.s('barra', 'M', 4, 'SA')::text || pg_temp.s('cocina', 'M', 4, 'SA')::text);
select pg_temp.r('S05 FR antes de entrar a Cocina: stock de Barra con número (8)', pg_temp.s('barra', 'A', 1, 'FR') @> '{"stock": 8, "compartido": false}', pg_temp.s('barra', 'A', 1, 'FR')::text);
select pg_temp.r('S06 md5 de lo que no se toca: _inv_anclas, _inv_banda e inv_conteo_importar',
  (select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname collate "C") from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('_inv_anclas', '_inv_banda', 'inv_conteo_importar'))
  = 'ace1a4e02d1e095ef89b78565a4bd070,416e50ac795d67b17105c03c07844bcc,b0cb59f521376b35f3fb62c43ef2f393');

-- ── P2: con 10 compartidos en el local de volumen ──
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por, en)
select 'p304v', pg_temp.k('vl' || (5 + i % 13)), pg_temp.k('vp' || i), i, pg_temp.k('OW'), timestamptz '2026-01-01 12:00-06' from generate_series(31, 40) i;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad)
select e.id, pg_temp.k('vp' || i), 1 + i % 7 from generate_series(31, 40) i join public.inv_conteo_envios e on e.lugar_id = pg_temp.k('vl' || (5 + i % 13));
create temp table _con10 on commit drop as select * from pg_temp.foto();
select pg_temp.r('P01 volumen con 10 compartidos: salen los 10 en las dos listas con el mismo total, y cada lectura < 2 s',
  (select a.j->'compartidos' = b.j->'compartidos' and a.j->'compartidos' @> '{"productos": 10, "con_consumo": 10}' from _con10 a, _con10 b where a.q = 'consumo barra 0' and b.q = 'consumo cocina 0')
  and (select max(ms) from _con10) < 2000);

-- ── mutaciones: cada una se deshace sola ──
create temp table _m304 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin   -- sin mutar, lo que se mira tiene que cumplirse (si no, «cae» no diría nada)
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'SANO' else 'sin mutar ya no se cumple' end;
  exception when others then
    if sqlerrm <> 'SANO' then insert into _m304 values (p_nombre || ' (' || left(sqlerrm, 90) || ')', false); return; end if;
  end;
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m304 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 90) || ')' end,
                              coalesce(sqlerrm = 'MUT:cae', false));
  end;
end $f$;
select pg_temp.mutar('M01 el candado se abre para todos (fijar)', 'public._inv_lugar_productos_hacer(uuid,uuid[],uuid)', 'and not (x = any (v_comp))', 'and false', $$pg_temp.err(pg_temp.fijar('JC', 'CA', array['G0'])) = '23505'$$);
select pg_temp.mutar('M02 fijar ignora la marca', 'public._inv_lugar_productos_hacer(uuid,uuid[],uuid)', 'and not (x = any (v_comp))', '', $$pg_temp.fijar('JC', 'CA', array['G1', 'G3']) = '2'$$);
select pg_temp.mutar('M03 el candado se abre para todos (ubicar)', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)', 'array[p_producto])) = 0', 'array[p_producto])) < 0', $$pg_temp.err(pg_temp.ubi('JC', 'cocina', 'G0', 'aca', null, 'CA')) = '23505'$$);
select pg_temp.mutar('M04 ubicar ignora la marca', 'public.inv_ubicar(text,text,uuid,text,uuid,uuid)', 'array[p_producto])) = 0', 'array[p_producto])) >= 0', $$pg_temp.ubi('JC', 'cocina', 'G2', 'aca', null, 'CA') ? 'accion'$$);
select pg_temp.mutar('M05 el candado se abre para todos (tablet)', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)', 'array[p_producto])) = 0', 'array[p_producto])) < 0', $$pg_temp.err(pg_temp.tablet('G0')) = '23505'$$);
select pg_temp.mutar('M06 la tablet ignora la marca', 'public.inv_aparato_agregar(text,uuid,uuid,uuid)', 'array[p_producto])) = 0', 'array[p_producto])) >= 0', $$pg_temp.tablet('G2') @> '{"ya_estaba": false}'$$);
select pg_temp.mutar('M07 la tablet no ofrece el marcado', 'public.inv_aparato_productos(text,text)', 'c.baja_en is null', 'false', $$pg_temp.ofrece('G2')$$);
select pg_temp.mutar('M08 una marca dada de baja sigue abriendo', 'public._inv_compartidos_marcados(text,uuid[])', 'and c.baja_en is null', '',
  $$pg_temp.marcar('OW', 'G2', false) ? 'ya_estaba' and pg_temp.err(pg_temp.ubi('JC', 'cocina', 'G2', 'aca', null, 'CA')) = '23505'$$);
select pg_temp.mutar('M09 marca cualquiera', 'public.inv_producto_compartir(text,uuid,boolean)', $$is distinct from 'owner'$$, 'is null', $$pg_temp.err(pg_temp.marcar('MA', 'G0', true)) = '42501'$$);
select pg_temp.mutar('M10 se marca uno que no es general', 'public.inv_producto_compartir(text,uuid,boolean)', $$is distinct from 'general'$$, 'is null', $$pg_temp.err(pg_temp.marcar('OW', 'KC', true)) = '22023'$$);
select pg_temp.mutar('M11 se desmarca con lugares en las dos', 'public.inv_producto_compartir(text,uuid,boolean)', 'v_lugares is not null', 'false', $$pg_temp.err(pg_temp.marcar('OW', 'G1', false)) = 'P0001'$$);
select pg_temp.mutar('M12 lo compartido entra al total del área', 'public.inv_consumo_real(text,text,date,date)', 'colones is not null and not compartido', 'colones is not null', $$pg_temp.suma()$$);
select pg_temp.mutar('M13 el área nueva en A se toma como 0', 'public.inv_consumo_real(text,text,date,date)', $$where b.k = 'b' and b.estado <> 'no_esta'$$, 'where false', $$pg_temp.fila(pg_temp.c('barra', 'A', 'M'), 'FR')->>'motivo' = 'falta_a'$$);
select pg_temp.mutar('M14 el período de la otra área sale también acá', 'public.inv_consumo_real(text,text,date,date)', 'and not (p_area = any (per.areas))', 'and false', $$pg_temp.fila(pg_temp.c('cocina', 'A', 'M'), 'TA') is null$$);
select pg_temp.mutar('M15 solo cuenta los lugares del área', 'public.inv_consumo_real(text,text,date,date)', $$where lg.location_id = p_local
       and coalesce(lg.vigente_desde$$, $$where lg.location_id = p_local and lg.area = p_area
       and coalesce(lg.vigente_desde$$, $$pg_temp.igual('MG', 'A', 'M') and pg_temp.fila(pg_temp.c('barra', 'M', 'B'), 'MG')->>'motivo' = 'falta_b'$$);
select pg_temp.mutar('M16 lo que falta sale sin el área', 'public.inv_consumo_real(text,text,date,date)', $$then jsonb_build_object('area', area)$$, $$then '{}'::jsonb$$, $$pg_temp.fila(pg_temp.c('barra', 'M', 'B'), 'MG') @> '{"faltan_hasta": [{"area": "cocina"}]}'$$);
select pg_temp.mutar('M17 el stock suma la compra en las dos', 'public.inv_stock(text,text,date)', '> 0 or o.producto_id is not null then null', '> 0 then null', $$pg_temp.doble() = 0$$);
select pg_temp.mutar('M18 el stock mira solo los lugares de hoy', 'public.inv_stock(text,text,date)', $$coalesce(least(pl.baja_en, lg.baja_en), 'infinity')$$, $$case when pl.activo then 'infinity'::timestamptz end$$, $$pg_temp.s('barra', 'M', -1, 'SA')->>'stock' is null$$);
select pg_temp.mutar('M19 el stock ignora desde cuándo está en la otra área', 'public.inv_stock(text,text,date)', $$< ((v_fecha + 1)::timestamp at time zone 'America/Costa_Rica')$$, $$< 'infinity'$$, $$pg_temp.s('barra', 'A', 1, 'FR') @> '{"stock": 8}'$$);
select pg_temp.mutar('M21 la lista la lee cualquiera', 'public.inv_compartidos_lista(text)', 'if not public._inv_conteo_gerencia(p_local)', 'if false', $$pg_temp.err(pg_temp.lista('JC', 'p304a')) = '42501'$$);
select pg_temp.mutar('M22 la lista olvida al que ya salió de un área', 'public.inv_compartidos_lista(text)', 'm.producto_id is not null or j.producto_id is not null', 'm.producto_id is not null', $$pg_temp.fila(jsonb_build_object('productos', pg_temp.lista('OW', 'p304c')), 'SA') is not null$$);
select pg_temp.mutar('M23 juntos_hasta toma el primer tramo', 'public.inv_compartidos_lista(text)', 'max(least(b.hasta, c.hasta))', 'min(least(b.hasta, c.hasta))', $$pg_temp.juntos('p304a', 'VO') = '2026-01-01 a sigue'$$);
select pg_temp.mutar('M24 juntos_hasta ignora la baja del lugar', 'public.inv_compartidos_lista(text)', 'least(pl.baja_en, lg.baja_en)', 'pl.baja_en', $$pg_temp.juntos('p304b', 'LB') = '2026-01-01 a ' || (pg_temp.d('M') + 2)$$);
select pg_temp.mutar('M25 el área nueva sale como «sin contar»', 'public.inv_consumo_real(text,text,date,date)', $$'todavia_no'$$, $$'sin_contar'$$, $$pg_temp.fila(pg_temp.c('barra', 'A', 'M'), 'FR') @> '{"faltan_desde": [{"estado": "todavia_no"}]}'$$);
delete from public.inv_conteo_lineas l using public.inv_conteo_envios e where e.id = l.envio_id and e.area = 'cocina' and l.producto_id in (select pg_temp.k('vp' || i) from generate_series(31, 40) i);
delete from public.inv_producto_lugar pl using public.inv_lugares lg where lg.id = pl.lugar_id and lg.area = 'cocina' and pl.producto_id in (select pg_temp.k('vp' || i) from generate_series(31, 40) i);
select pg_temp.r('V04 sin esos 10, otra vez idéntico a la 302 (control de la mutación que sigue)', pg_temp.distintas() = 0);
select pg_temp.mutar('M20 el que se mudó de área pasa por compartido', 'public._inv_compartidos(text)', 'and greatest(b.desde, c.desde) < least(b.hasta, c.hasta)', '', $$pg_temp.distintas() = 0$$);
insert into _r304 (caso, ok, detalle) select 'MUT ' || mut || ' → cae', cae, null from _m304;

-- ── rollback ──
-- @@304G@@
create function pg_temp.guarda() returns text language plpgsql as $f$ begin perform pg_temp.guarda_rb(); return 'pasa'; exception when others then return sqlerrm; end $f$;
select pg_temp.r('R1 con productos en las dos áreas el rollback se para y los nombra', pg_temp.guarda() like '304 rollback: todavía se cuentan en las dos áreas:%Producto G1%Producto MG%', pg_temp.guarda());
update public.inv_producto_lugar pl set activo = false, baja_por = pg_temp.k('OW'), baja_en = now() from public.inv_lugares lg
 where lg.id = pl.lugar_id and lg.area = 'cocina' and pl.activo and lg.location_id in ('p304a', 'p304c') and exists (select 1 from public.inv_productos p where p.id = pl.producto_id and p.area = 'general');
-- @@304R@@
select pg_temp.r('R2 los 6 cuerpos vuelven a ser los de antes (md5), sin las funciones nuevas; la tabla queda como rastro, sin acceso',
  (select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',' order by p.proname collate "C") from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('_inv_lugar_productos_hacer', 'inv_ubicar', 'inv_aparato_agregar', 'inv_aparato_productos', 'inv_stock', 'inv_consumo_real'))
  = 'a5058392f6bf8f6f8b95f63eb08c04ab,8d0690ab34933023d5a6e7f95992754c,9b22a6fd630e01dae32bbe4837adcdde,c91c89992a9e9d8b4c5998ad222b2d9c,5098d5d382337382448b10fe9eabdec2,eb9efe1a1d2f3a5bedd01c01315a38e2'
  and to_regprocedure('public.inv_producto_compartir(text,uuid,boolean)') is null and to_regprocedure('public.inv_compartidos_lista(text)') is null and to_regprocedure('public._inv_compartidos(text)') is null and to_regprocedure('public._inv_compartidos_marcados(text,uuid[])') is null
  and (select count(*) from public.inv_producto_compartido) = 4 and not has_table_privilege('authenticated', 'public.inv_producto_compartido', 'select'));
select pg_temp.r('R3 y las 24 lecturas de volumen dan byte a byte lo de la 302', (select count(*) from _antes a join pg_temp.foto() d using (q) where a.j = d.j) = 24);

do $fin$
declare v_mal text; v_n int; v_m int; v_t text;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 900) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r304;
  select string_agg(format('%s %s: antes %s · después %s · con 10 compartidos %s ms', t, x, a, d, c), E'\n') into v_t from (
    select t, x, (select round(max(ms)) from _antes where q like t || '%' and (q like '% 5') = (x = 'largo')) as a, (select round(max(ms)) from _desp where q like t || '%' and (q like '% 5') = (x = 'largo')) as d,
           (select round(max(ms)) from _con10 where q like t || '%' and (q like '% 5') = (x = 'largo')) as c from unnest(array['consumo', 'stock']) t, unnest(array['corto', 'largo']) x) y;
  if v_mal is null then raise exception E'304-OK % casos (% mutaciones caen)\n%', v_n, v_m, v_t;
  else raise exception E'304-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
