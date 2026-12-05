-- 232_pruebas · cerrar el libro viejo de stock (mig 232, C-6, hallazgo 328).
-- Transacción que termina en ROLLBACK: no deja nada. Usuarios, correo (dominio ejemplo.test), clave, ingrediente y montos
-- inventados. Necesita una base SIN la 232 con las policies del libro viejo como en prod (en un Postgres local las dos de
-- lectura «authenticated» no existen: las pone el preludio --local, como estaban en prod el 5-dic). Se arma y se corre con
-- scripts/sql/232_pruebas.py. Nunca contra PROD.
-- MARCADORES (los llena el .py): preludio · la migración (rota a propósito con --mutar) · la migración y la vuelta atrás
-- como texto (casos 90–93).
begin;
-- @@preludio@@
do $esquema232$
begin
  if exists (select 1 from pg_policies where schemaname = 'public' and policyname = 'inv_mov_leer_232') then
    raise exception '232_pruebas: la 232 ya está aplicada en esta base';
  end if;
end
$esquema232$;
create temp table _r232 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r232 to public;
grant usage on sequence _r232_n_seq to public;
create temp table _c232 on commit drop as
select '00000000-0000-4000-8232-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8232-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8232-0000000000c1'::uuid as cont,
       '00000000-0000-4000-8232-0000000000d1'::uuid as caj,
       '00000000-0000-4000-8232-0000000000e1'::uuid as sal,
       '00000000-0000-4000-8232-000000000101'::uuid as ing,
       '00000000-0000-4000-8232-000000000201'::uuid as cm,
       '00000000-0000-4000-8232-000000000301'::uuid as mov_pago,
       '00000000-0000-4000-8232-000000000302'::uuid as mov_suelto,
       '00000000-0000-4000-8232-000000000401'::uuid as tarea;
grant select on _c232 to public;

-- ── escenario (como dueño de la base) ────────────────────────────────────────────────────────────────────────
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 232"}'::jsonb from _c232 c, unnest(array[c.owner_id, c.mgr, c.cont, c.caj, c.sal]) x;
insert into public.profiles (id, full_name) select x, 'Ficticio 232' from _c232 c, unnest(array[c.owner_id, c.mgr, c.cont, c.caj, c.sal]) x
  on conflict (id) do nothing;
update auth.users u set email = 'gerente-232-ficticio',
       encrypted_password = extensions.crypt('clave-ficticia-232', extensions.gen_salt('bf')) from _c232 c where u.id = c.mgr;
update public.profiles p set role = 'owner'::public.user_role,    is_active = true from _c232 c where p.id = c.owner_id;
update public.profiles p set role = 'manager'::public.user_role,  is_active = true from _c232 c where p.id = c.mgr;
update public.profiles p set role = 'contador'::public.user_role, is_active = true from _c232 c where p.id = c.cont;
update public.profiles p set role = 'cajero'::public.user_role,   is_active = true from _c232 c where p.id = c.caj;
update public.profiles p set role = 'salonero'::public.user_role, is_active = true from _c232 c where p.id = c.sal;
insert into public.ingredients (id, name, unit, current_stock, min_stock, cost_per_unit)
select ing, 'Ingrediente de prueba 232', 'kg', 10, 1, 100 from _c232;
insert into public.cash_movements (id, created_by, movement_type, amount_crc, description, status)
select cm, caj, 'egreso_operativo', 1000, 'Pago de prueba 232', 'pendiente' from _c232;
insert into public.inventory_movements (id, ingredient_id, movement_type, qty_delta, unit, unit_cost, notes, cash_movement_id)
select mov_pago, ing, 'purchase', 2, 'kg', 100, 'prueba 232 · con pago', cm from _c232;
insert into public.inventory_movements (id, ingredient_id, movement_type, qty_delta, unit, unit_cost, notes)
select mov_suelto, ing, 'purchase', 3, 'kg', 100, 'prueba 232 · suelto' from _c232;
insert into public.supplier_item_map (descripcion_factura, ingredient_id, es_inventario, factor_conversion)
select 'Línea de prueba 232', ing, true, 1 from _c232;
insert into public.ingredient_prices (ingredient_id, fecha, precio_unitario, unidad) select ing, current_date, 100, 'kg' from _c232;
insert into public.finance_accounts (id, name) values ('a5200', 'Cuenta de prueba 232') on conflict (id) do nothing;
insert into public.inventory_review_task (id, status, amount_crc) select tarea, 'PENDIENTE', 500 from _c232;

-- Foto de los permisos de tabla ANTES de la 232 (para comparar con la vuelta atrás, caso 92).
create temp table _acl232 on commit drop as
select c.relname::text as tabla, r.rol, p.priv, has_table_privilege(r.rol, c.oid, p.priv) as tiene
  from pg_class c, unnest(array['anon', 'authenticated']) r(rol),
       unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p(priv)
 where c.relnamespace = 'public'::regnamespace
   and c.relname in ('ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices');
grant select on _acl232 to public;

-- @@232@@

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.ok(caso text, ok boolean, detalle text) returns void language sql as
$$ insert into _r232 (caso, ok, detalle) values ($1, coalesce($2, false), $3) $$;
create function pg_temp.u(k text) returns uuid language sql stable as $$
  select case k when 'owner' then owner_id when 'mgr' then mgr when 'cont' then cont when 'caj' then caj when 'sal' then sal
                when 'ing' then ing when 'cm' then cm when 'mov_pago' then mov_pago when 'mov_suelto' then mov_suelto
                when 'tarea' then tarea end from _c232 $$;
create function pg_temp.como(k text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(k), 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', pg_temp.u(k)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
end $$;
create function pg_temp.fin() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
end $$;
-- Intenta un SQL como un rol: 'rechazo' (42501), 'filas=N' (lo que tocó / leyó) o 'error:<sqlstate>'. Con deshacer (por
-- defecto) lo que haya hecho se vuelve atrás enseguida (excepción propia P0232): una escritura que NO debía pasar y pasó no
-- rompe el escenario de los casos siguientes.
create function pg_temp.intenta(k text, q text, deshacer boolean default true) returns text language plpgsql as $$
declare n bigint; r text;
begin
  perform pg_temp.como(k);
  begin
    if q ~* '^\s*select' then execute q into n; else execute q; get diagnostics n = row_count; end if;
    r := 'filas=' || n;
    if deshacer then raise exception '%', r using errcode = 'P0232'; end if;
  exception
    when insufficient_privilege then r := 'rechazo';
    when sqlstate 'P0232' then null;
    when others then r := 'error:' || sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.fin();
  return r;
end $$;

-- ── 1–6 · el cajero (y el manager) ya no escriben ──────────────────────────────────────────────────────────────
do $c1$
declare r text; v_ing uuid := pg_temp.u('ing');
begin
  r := pg_temp.intenta('caj', format($q$insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit)
                                         values (%L, 'count_adjustment', 1, 'kg')$q$, v_ing));
  perform pg_temp.ok('1a cajero inserta en inventory_movements → rechazo', r = 'rechazo', r);
  r := pg_temp.intenta('caj', format('update public.inventory_movements set qty_delta = 99 where id = %L', pg_temp.u('mov_suelto')));
  perform pg_temp.ok('1b cajero cambia un movimiento → 0 filas', r = 'filas=0', r);
  r := pg_temp.intenta('caj', format('delete from public.inventory_movements where id = %L', pg_temp.u('mov_suelto')));
  perform pg_temp.ok('1c cajero borra un movimiento → 0 filas', r = 'filas=0', r);
  perform pg_temp.ok('1d el movimiento sigue igual',
    (select qty_delta = 3 from public.inventory_movements where id = pg_temp.u('mov_suelto')), 'cambió o no está');
end
$c1$;
do $c2$
declare r text; v_ing uuid := pg_temp.u('ing');
begin
  r := pg_temp.intenta('caj', $q$insert into public.ingredients (name, unit) values ('Otro de prueba 232', 'kg')$q$);
  perform pg_temp.ok('2a cajero crea un ingrediente → rechazo', r = 'rechazo', r);
  r := pg_temp.intenta('caj', format('update public.ingredients set cost_per_unit = 1 where id = %L', v_ing));
  perform pg_temp.ok('2b cajero cambia el costo de un ingrediente → 0 filas', r = 'filas=0', r);
  r := pg_temp.intenta('caj', format('delete from public.ingredients where id = %L', v_ing));
  perform pg_temp.ok('2c cajero borra un ingrediente → 0 filas', r = 'filas=0', r);
  r := pg_temp.intenta('caj', format($q$insert into public.supplier_item_map (descripcion_factura, ingredient_id, es_inventario, factor_conversion)
                                         values ('Otra de prueba 232', %L, true, 1)$q$, v_ing));
  perform pg_temp.ok('3a cajero escribe supplier_item_map → rechazo', r = 'rechazo', r);
  r := pg_temp.intenta('caj', format($q$insert into public.ingredient_prices (ingredient_id, fecha, precio_unitario, unidad)
                                         values (%L, current_date, 1, 'kg')$q$, v_ing));
  perform pg_temp.ok('3b cajero escribe ingredient_prices → rechazo', r = 'rechazo', r);
  r := pg_temp.intenta('mgr', format($q$insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit)
                                         values (%L, 'count_adjustment', 1, 'kg')$q$, v_ing));
  perform pg_temp.ok('4a manager inserta en inventory_movements → rechazo (escritura solo owner, C-6)', r = 'rechazo', r);
  r := pg_temp.intenta('mgr', format('update public.ingredients set cost_per_unit = 1 where id = %L', v_ing));
  perform pg_temp.ok('4b manager cambia un ingrediente → 0 filas', r = 'filas=0', r);
  r := pg_temp.intenta('cont', format($q$insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit)
                                         values (%L, 'count_adjustment', 1, 'kg')$q$, v_ing));
  perform pg_temp.ok('4c contador inserta en inventory_movements → rechazo', r = 'rechazo', r);
end
$c2$;
do $c5$
declare r text; x record;
begin
  -- Si el TRUNCATE pasa, se deshace enseguida (excepción propia P0232) para no vaciar el escenario.
  for x in select * from (values
      ('5a', 'caj',  'public.inventory_movements',  'authenticated (cajero) hace TRUNCATE de inventory_movements'),
      ('5b', 'caj',  'public.ingredients cascade',  'authenticated (cajero) hace TRUNCATE de ingredients'),
      ('5c', 'anon', 'public.inventory_movements',  'anon hace TRUNCATE de inventory_movements'),
      ('5d', 'caj',  'public.supplier_item_map',    'authenticated (cajero) hace TRUNCATE de supplier_item_map'),
      ('5e', 'caj',  'public.ingredient_prices',    'authenticated (cajero) hace TRUNCATE de ingredient_prices'),
      ('5f', 'anon', 'public.ingredient_prices',    'anon hace TRUNCATE de ingredient_prices')) v(caso, k, t, txt) loop
    if x.k = 'anon' then
      perform set_config('request.jwt.claims', '', true);
      set local role anon;
    else
      perform pg_temp.como(x.k);
    end if;
    begin
      execute 'truncate ' || x.t;
      raise exception 'truncó' using errcode = 'P0232';
    exception
      when insufficient_privilege then r := 'rechazo';
      when sqlstate 'P0232' then r := 'truncó';
    end;
    perform pg_temp.fin();
    perform pg_temp.ok(x.caso || ' ' || x.txt || ' → rechazo', r = 'rechazo', r);
  end loop;
  perform pg_temp.ok('5g ni anon ni authenticated tienen TRUNCATE en ninguna de las 4 tablas',
    not exists (select 1 from pg_class c, unnest(array['anon', 'authenticated']) r(rol)
                 where c.relnamespace = 'public'::regnamespace
                   and c.relname in ('ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices')
                   and has_table_privilege(r.rol, c.oid, 'TRUNCATE')), 'queda TRUNCATE');
end
$c5$;

-- ── 6 · el owner sigue escribiendo, y el trigger de stock anda ─────────────────────────────────────────────────
do $c6$
declare r text; v_ing uuid := pg_temp.u('ing'); v_antes numeric;
begin
  select current_stock into v_antes from public.ingredients where id = v_ing;
  r := pg_temp.intenta('owner', format($q$insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit, notes)
                                           values (%L, 'count_adjustment', 4, 'kg', 'prueba 232 · owner')$q$, v_ing), false);
  perform pg_temp.ok('6a owner inserta en inventory_movements', r = 'filas=1', r);
  perform pg_temp.ok('6b el trigger de stock sumó (corre como el owner)',
    (select current_stock = v_antes + 4 from public.ingredients where id = v_ing), 'stock no cambió');
  r := pg_temp.intenta('owner', format('update public.ingredients set min_stock = 2 where id = %L', v_ing), false);
  perform pg_temp.ok('6c owner cambia un ingrediente', r = 'filas=1', r);
  r := pg_temp.intenta('owner', format($q$insert into public.supplier_item_map (descripcion_factura, ingredient_id, es_inventario, factor_conversion)
                                           values ('Del owner 232', %L, true, 1)$q$, v_ing));
  perform pg_temp.ok('6d owner escribe supplier_item_map', r = 'filas=1', r);
  r := pg_temp.intenta('owner', format($q$insert into public.ingredient_prices (ingredient_id, fecha, precio_unitario, unidad)
                                           values (%L, current_date, 2, 'kg')$q$, v_ing));
  perform pg_temp.ok('6e owner escribe ingredient_prices', r = 'filas=1', r);
end
$c6$;

-- ── 7–8 · quién lee ──────────────────────────────────────────────────────────────────────────────────────────
do $c7$
declare r text; k text;
begin
  foreach k in array array['owner', 'mgr', 'cont'] loop
    r := pg_temp.intenta(k, 'select count(*) from public.inventory_movements');
    perform pg_temp.ok('7a ' || k || ' lee inventory_movements', r <> 'rechazo' and r <> 'filas=0', r);
    r := pg_temp.intenta(k, 'select count(*) from public.ingredients');
    perform pg_temp.ok('7b ' || k || ' lee ingredients', r <> 'rechazo' and r <> 'filas=0', r);
    r := pg_temp.intenta(k, 'select count(*) from public.supplier_item_map');
    perform pg_temp.ok('7c ' || k || ' lee supplier_item_map', r <> 'rechazo' and r <> 'filas=0', r);
    r := pg_temp.intenta(k, 'select count(*) from public.ingredient_prices');
    perform pg_temp.ok('7d ' || k || ' lee ingredient_prices', r <> 'rechazo' and r <> 'filas=0', r);
  end loop;
  -- El único camino vivo de lectura del cajero: la Bandeja pregunta qué documentos ya tienen inventario.
  r := pg_temp.intenta('caj', 'select count(*) from public.inventory_movements');
  perform pg_temp.ok('8a cajero sigue leyendo inventory_movements (Bandeja · listDocsNeedingInventory)', r <> 'rechazo' and r <> 'filas=0', r);
  r := pg_temp.intenta('caj', 'select count(*) from public.ingredients');
  perform pg_temp.ok('8b cajero ya no lee ingredients', r = 'filas=0', r);
  r := pg_temp.intenta('caj', 'select count(*) from public.supplier_item_map');
  perform pg_temp.ok('8c cajero ya no lee supplier_item_map', r = 'filas=0', r);
  r := pg_temp.intenta('caj', 'select count(*) from public.ingredient_prices');
  perform pg_temp.ok('8f cajero ya no lee ingredient_prices', r = 'filas=0', r);
  r := pg_temp.intenta('sal', 'select count(*) from public.inventory_movements');
  perform pg_temp.ok('8d salonero ya no lee inventory_movements', r = 'filas=0', r);
  r := pg_temp.intenta('sal', 'select count(*) from public.ingredients');
  perform pg_temp.ok('8e salonero ya no lee ingredients', r = 'filas=0', r);
end
$c7$;

-- ── 9 · las funciones que escriben ahí siguen andando ──────────────────────────────────────────────────────────
do $c9$
declare v_n int;
begin
  -- complete_inventory_review (SECURITY DEFINER; owner/manager/contador) como MANAGER: crea el movimiento aunque el
  -- manager ya no tenga escritura directa.
  perform pg_temp.como('mgr');
  begin
    perform public.complete_inventory_review(pg_temp.u('tarea'),
      jsonb_build_array(jsonb_build_object('ingredient_id', pg_temp.u('ing'), 'qty_delta', 1, 'unit', 'kg', 'unit_cost', 100)),
      'prueba 232');
    perform pg_temp.fin();
    select count(*) into v_n from public.inventory_movements where reference_id = pg_temp.u('tarea')::text;
    perform pg_temp.ok('9a complete_inventory_review (manager) sigue creando el movimiento', v_n = 1, 'movimientos=' || v_n);
  exception when others then
    perform pg_temp.fin();
    perform pg_temp.ok('9a complete_inventory_review (manager) sigue creando el movimiento', false, sqlstate || ' ' || sqlerrm);
  end;
  -- delete_movement_cascade como CAJERO con la clave de gerencia (el camino vivo de Caja): borra el inventario ligado.
  perform pg_temp.como('caj');
  begin
    perform public.delete_movement_cascade(pg_temp.u('cm'), 'prueba 232', 'gerente-232-ficticio', 'clave-ficticia-232');
    perform pg_temp.fin();
    perform pg_temp.ok('9b delete_movement_cascade (cajero + gerencia) sigue borrando el inventario ligado',
      not exists (select 1 from public.inventory_movements where id = pg_temp.u('mov_pago'))
      and not exists (select 1 from public.cash_movements where id = pg_temp.u('cm')), 'quedó algo');
  exception when others then
    perform pg_temp.fin();
    perform pg_temp.ok('9b delete_movement_cascade (cajero + gerencia) sigue borrando el inventario ligado', false, sqlstate || ' ' || sqlerrm);
  end;
end
$c9$;

-- ── 90–93 · guarda y vuelta atrás ──────────────────────────────────────────────────────────────────────────────
do $g90$
begin
  begin
    execute @@232_texto@@;
    perform pg_temp.ok('90 la guarda frena si la 232 ya está (policies distintas de las de prod)', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('90 la guarda frena si la 232 ya está (policies distintas de las de prod)',
                       sqlerrm like '232: las policies vivas del libro viejo no son%', sqlerrm);
  end;
end
$g90$;
do $g91$
begin
  begin
    execute @@232_rollback_texto@@;
    perform pg_temp.ok('91 la vuelta atrás deja el md5 de prod del 5-dic',
      (select md5(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|'
                             || coalesce(with_check, ''), E'\n' order by tablename, policyname))
         from pg_policies where schemaname = 'public'
          and tablename in ('ingredients', 'inventory_movements', 'supplier_item_map', 'ingredient_prices'))
      = '9f27d04e3b41aa8783a5118cfe81edaf', 'md5 distinto');
    perform pg_temp.ok('92 la vuelta atrás devuelve a anon y authenticated EXACTAMENTE los permisos de antes (4 tablas)',
      not exists (select 1 from _acl232 a join pg_class c on c.relname = a.tabla and c.relnamespace = 'public'::regnamespace
                   where has_table_privilege(a.rol, c.oid, a.priv) is distinct from a.tiene),
      (select string_agg(a.rol || '.' || a.tabla || '.' || a.priv, ', ') from _acl232 a
         join pg_class c on c.relname = a.tabla and c.relnamespace = 'public'::regnamespace
        where has_table_privilege(a.rol, c.oid, a.priv) is distinct from a.tiene));
    perform pg_temp.ok('93 con la vuelta atrás el cajero vuelve a insertar (la prueba 1a depende de la policy)',
      pg_temp.intenta('caj', format($q$insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit)
                                        values (%L, 'count_adjustment', 1, 'kg')$q$, pg_temp.u('ing'))) = 'filas=1', 'no insertó');
    -- y la 232 se puede volver a aplicar encima de la vuelta atrás (la guarda la reconoce)
    execute @@232_texto@@;
    perform pg_temp.ok('93b la 232 se reaplica sobre la vuelta atrás', true, null);
  exception when others then
    perform pg_temp.ok('91 vuelta atrás', false, sqlstate || ' ' || sqlerrm);
  end;
end
$g91$;
do $g94$
begin
  begin
    execute @@232_rollback_texto@@;
    alter policy inv_write_mov on public.inventory_movements using (public.get_my_role() in ('owner', 'manager', 'cajero', 'salonero'));
    execute @@232_texto@@;
    perform pg_temp.ok('94 la guarda frena si una policy viva cambió de definición (mismo nombre)', false, 'corrió igual');
  exception when others then
    perform pg_temp.ok('94 la guarda frena si una policy viva cambió de definición (mismo nombre)',
                       sqlerrm like '232: las policies vivas del libro viejo no son%', sqlerrm);
  end;
end
$g94$;

select n, case when ok then 'ok  ' else 'FALLA' end as r, caso, case when not ok then left(detalle, 400) end as detalle from _r232 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end from _r232;
rollback;
