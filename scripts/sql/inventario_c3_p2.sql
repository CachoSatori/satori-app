-- Inventario C3 · P2: la revisión y el stock con volumen de prod. STAGING (con la 244 y la 247), UNA transacción
-- descartada: arma datos ficticios, mide como manager del local (JWT simulado) las MISMAS lecturas que hace la pantalla
-- (src/shared/api/invConteo.ts) y termina con una excepción con los tiempos + ROLLBACK (no queda nada). Nunca prod.
--
-- Volumen: 347 productos activos con la mezcla de prod (76 barra · 151 cocina · 118 general · 2 sushi), 6 lugares
-- (3 de barra, 3 de cocina), 3 fechas de conteo (lun 2, 9 y 16-nov-2026) con TODOS los lugares contados completos
-- (las dos primeras aprobadas; la tercera sin aprobar, con 40 líneas «a confirmar»), y 6000 movimientos de compra
-- (≈ 17 por producto) entre el 1 y el 20-nov. Meta: < 2000 ms cada lectura (la pantalla hace varias en paralelo).
begin;
create temp table _kp2 (k text primary key, id uuid) on commit drop;
grant select on _kp2 to authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _kp2 where k = p_k $f$;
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
-- como MA, con el tiempo: {n: filas (array) o -1, ms, err}
create function pg_temp.ms(p_sql text) returns jsonb language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r jsonb;
begin
  r := pg_temp.como(pg_temp.k('MA'), p_sql);
  return jsonb_build_object('n', case jsonb_typeof(r) when 'array' then jsonb_array_length(r)
                                   when 'object' then coalesce(jsonb_array_length(r->'productos'), -1) else -1 end,
                            'err', r->>'error', 'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $f$;

insert into _kp2 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8c32-0000000000a1'), ('EX', '00000000-0000-4000-8c32-0000000000e1');
insert into public.locations (id, name) values ('pc3p', 'Local Ficticio C3 P2') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) values (pg_temp.k('MA'), '{"full_name": "Ficticio MA"}'::jsonb);
update public.profiles set role = 'manager', is_active = true where id = pg_temp.k('MA');
delete from public.profile_locations where profile_id = pg_temp.k('MA');
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'pc3p', true);
insert into public.employees (id, full_name, role, profile_id, is_active, location_id)
values (pg_temp.k('EX'), 'Equis Ficticio', 'barback', null, true, 'pc3p');

do $datos$
declare l uuid; j int; a text; e uuid; f date; n int;
begin
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select 'pc3p', 'P2C3 ficticio ' || lpad(i::text, 3, '0'), 'ud',
         case when i <= 76 then 'barra' when i <= 227 then 'cocina' when i <= 345 then 'general' else 'sushi' end, 'alimentos',
         (select x.id from public.pl_cuentas x where x.tipo = 'costo_ventas' and x.activo order by x.orden limit 1), pg_temp.k('OW'), 'owner'
    from generate_series(1, 347) i;
  -- 6 lugares: barra recibe barra + 60 general; cocina recibe cocina, sushi + 58 general; repartidos en 3 por área
  for j in 1..6 loop
    a := case when j <= 3 then 'barra' else 'cocina' end;
    insert into public.inv_lugares (location_id, area, nombre, orden, creado_por, creado_en)
    values ('pc3p', a, 'Lugar ficticio ' || j, j, pg_temp.k('OW'), '2026-10-01 08:00-06') returning id into l;
    insert into _kp2 values ('L' || j, l);
  end loop;
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  select 'pc3p', pg_temp.k('L' || (case when x.barra then 1 else 4 end + (x.rn % 3))), x.id, x.rn, pg_temp.k('OW')
    from (select p.id, row_number() over (order by p.nombre) rn,
                 (p.area = 'barra' or (p.area = 'general' and p.nombre <= 'P2C3 ficticio 287')) barra
            from public.inv_productos p where p.location_id = 'pc3p') x;
  -- 3 fechas × 6 lugares, completos con todas sus líneas
  foreach f in array array['2026-11-02', '2026-11-09', '2026-11-16']::date[] loop
    for j in 1..6 loop
      insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, perfil_id, tipo, enviado_en,
                                            aprobado_por, aprobado_en)
      values (gen_random_uuid(), 'pc3p', case when j <= 3 then 'barra' else 'cocina' end, pg_temp.k('L' || j), f, pg_temp.k('EX'),
              pg_temp.k('OW'), 'completo', f + time '08:00',
              case when f < '2026-11-16' then pg_temp.k('OW') end, case when f < '2026-11-16' then f + time '12:00' end)
      returning id into e;
      insert into _kp2 values ('E' || j || '_' || to_char(f, 'DD'), e);
      insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, fuera_banda, fuera_confirmado)
      select e, pl.producto_id, 10 + (pl.orden % 7), f = '2026-11-16' and pl.orden <= 7, false
        from public.inv_producto_lugar pl where pl.lugar_id = pg_temp.k('L' || j) and pl.activo;
    end loop;
  end loop;
  -- 6000 compras entre el 1 y el 20-nov
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha,
                                      proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  select 'pc3p', 'compra', p.id, 1 + (g % 5), 1000, 'CRC', 1, date '2026-11-01' + (g % 20), '0000000c3', 'foto',
         'foto:p2c3:' || g, 'foto:p2c3:' || g, 1, 1 + (g % 5), case when g % 50 = 0 then 'a_confirmar' else 'vigente' end
    from generate_series(1, 6000) g
    join (select id, row_number() over (order by nombre) rn from public.inv_productos where location_id = 'pc3p') p on p.rn = 1 + (g % 347);
  select count(*) into n from public.inv_conteo_lineas l join public.inv_conteo_envios e2 on e2.id = l.envio_id where e2.location_id = 'pc3p';
  insert into _kp2 values ('lineas:' || n, null);
end $datos$;
analyze public.inv_productos; analyze public.inv_producto_lugar; analyze public.inv_conteo_envios;
analyze public.inv_conteo_lineas; analyze public.inv_movimientos;

-- El lugar más grande de cocina en la 3.ª fecha: lo que abre el encargado
insert into _kp2 select 'LG', lugar_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
 where lg.location_id = 'pc3p' and lg.area = 'cocina' and pl.activo group by lugar_id order by count(*) desc limit 1;
insert into _kp2 select 'EG', id from public.inv_conteo_envios where lugar_id = pg_temp.k('LG') and fecha_conteo = '2026-11-16';
insert into _kp2 select 'EP', id from public.inv_conteo_envios where lugar_id = pg_temp.k('LG') and fecha_conteo = '2026-11-09';

do $fin$
declare r jsonb;
begin
  r := jsonb_build_object(
    'productos', (select count(*) from public.inv_productos where location_id = 'pc3p' and activo),
    'lineas_total', (select split_part(k, ':', 2)::int from _kp2 where k like 'lineas:%'),
    'movimientos', (select count(*) from public.inv_movimientos where location_id = 'pc3p'),
    -- lista (ConteosArea): fechas + lugares + revisión, por área
    'fechas_cocina', pg_temp.ms($q$(select coalesce(jsonb_agg(distinct fecha_conteo), '[]') from (select fecha_conteo from public.inv_conteo_envios
                                     where location_id = 'pc3p' and area = 'cocina' order by fecha_conteo desc limit 500) x)$q$),
    'lugares_cocina', pg_temp.ms($q$public.inv_lugares('pc3p', 'cocina')$q$),
    'revision_cocina', pg_temp.ms($q$public.inv_conteo_revision('pc3p', 'cocina', '2026-11-16')$q$),
    'revision_barra', pg_temp.ms($q$public.inv_conteo_revision('pc3p', 'barra', '2026-11-16')$q$),
    -- detalle (DetalleLugar) del lugar más grande
    'lineas_envio', pg_temp.ms(format($q$(select coalesce(jsonb_agg(x), '[]') from (select producto_id, cantidad, gramos_confirmado, fuera_banda,
                                     fuera_confirmado from public.inv_conteo_lineas where envio_id = %L limit 2000) x)$q$, pg_temp.k('EG'))),
    'vez_pasada', pg_temp.ms(format($q$(select coalesce(jsonb_agg(x), '[]') from (select id, fecha_conteo from public.inv_conteo_envios
                                     where lugar_id = %L and fecha_conteo < '2026-11-16' and estado = 'vigente' and tipo = 'completo'
                                       and aprobado_en is not null order by fecha_conteo desc limit 1) x)$q$, pg_temp.k('LG'))),
    'lineas_previas', pg_temp.ms(format($q$(select coalesce(jsonb_agg(x), '[]') from (select producto_id, cantidad from public.inv_conteo_lineas
                                     where envio_id = %L limit 2000) x)$q$, pg_temp.k('EP'))),
    -- como la pantalla (movimientosFlujo): la lista de ids literal (.in) y el .or de recibido_en / fecha
    'compras_del_lugar', pg_temp.ms(format($q$(select coalesce(jsonb_agg(x), '[]') from (select producto_id, cantidad, tipo, estado, fecha, recibido_en
                                     from public.inv_movimientos where location_id = 'pc3p' and producto_id = any (%L::uuid[])
                                      and (recibido_en >= '2026-11-09T06:00:00Z' or (recibido_en is null and fecha >= '2026-11-09')) limit 5000) x)$q$,
                                     (select array_agg(producto_id) from public.inv_producto_lugar where lugar_id = pg_temp.k('LG') and activo))),
    -- referencia: las mismas compras sin filtrar por producto (¿el costo es la RLS por fila o el filtro?)
    'compras_local_sin_filtro', pg_temp.ms($q$(select coalesce(jsonb_agg(x), '[]') from (select producto_id, cantidad from public.inv_movimientos
                                     where location_id = 'pc3p' and fecha >= '2026-11-09' limit 5000) x)$q$),
    -- stock (StockArea), hoy y a una fecha pasada, por área
    'stock_cocina_hoy', pg_temp.ms($q$public.inv_stock('pc3p', 'cocina', '2026-11-20')$q$),
    'stock_barra_hoy', pg_temp.ms($q$public.inv_stock('pc3p', 'barra', '2026-11-20')$q$),
    'stock_cocina_10nov', pg_temp.ms($q$public.inv_stock('pc3p', 'cocina', '2026-11-10')$q$));
  raise exception 'C3-P2 %: %', case when (select bool_and((v->>'ms')::numeric < 2000 and v->>'err' is null)
                                              from jsonb_each(r) x(k, v) where jsonb_typeof(v) = 'object') then 'OK' else 'FALLA' end, r;
end $fin$;
rollback;
