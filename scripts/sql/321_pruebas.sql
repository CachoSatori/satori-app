-- 321_pruebas · Ningún plato se lleva a sí mismo, en ninguna fecha; Salud y Costos, un solo «confiable».
-- En UNA transacción descartada (una base local con la 309 y la 312): aplica la 321, la vuelve atrás (todo queda como antes), la aplica
-- de nuevo, corre los casos, cada MUTACIÓN (función rota a propósito en una subtransacción que se deshace) y P2, y termina en un error
-- que descarta todo. Nunca prod. Se arma con scripts/sql/321_pruebas.py. Dos sesiones a la vez: scripts/sql/321_concurrencia.py.
-- Todo ficticio, locales p321a y p321b. Fichas: A…H platos de un ingrediente · Z plato · X preparación (900 g).
begin;
create function pg_temp.foto() returns table (f text, h text) language sql as $f$
  select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') || coalesce(obj_description(p.oid, 'pg_proc'), '')
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and (p.proname like '%recetario%' or p.proname like 'inv_receta%')
  union all select tgname::text, pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgrelid::regclass::text like '%inv_receta%' $f$;
create temp table _antes321 on commit drop as select * from pg_temp.foto();
-- @@321@@
-- @@321R@@
create temp table _r321 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m321 (mut text, cae boolean) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r321 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
select pg_temp.r('V01 vuelta atrás: mismas funciones (cuerpo, permisos, comentario) y disparadores que antes',
  not exists (select 1 from pg_temp.foto() d full join _antes321 a on a.f = d.f where a.h is distinct from d.h));
-- @@321@@
select pg_temp.r('V02 las editadas conservan permisos; las nuevas no las ejecuta nadie de afuera',
  has_function_privilege('authenticated', 'public.inv_recetas_salud(text,integer)', 'execute') and has_function_privilege('authenticated', 'public.inv_receta_lote_deshacer(uuid)', 'execute')
  and not exists (select 1 from unnest(array['public._recetario_arbol_error(uuid,text,uuid[])', 'public._recetario_arbol_mirar(uuid,text,date,uuid[])', 'public._recetario_dias()', 'public._recetario_lugares(text)',
        'public._recetario_arbol_cuando(date,text)', 'public._recetario_arbol_frase(text,uuid[],date,text)', 'public._recetario_arbol_problema(uuid,text,uuid)', 'public._recetario_publica_arbol()', 'public._recetario_retiro_arbol()']) f
      where has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute'))
  and not has_function_privilege('anon', 'public.inv_recetas_salud(text,integer)', 'execute') and not has_function_privilege('anon', 'public.inv_receta_lote_deshacer(uuid)', 'execute'));

create temp table _k321 (k text primary key, id uuid not null) on commit drop;
insert into _k321 (k, id) select x, ('00000000-0000-4000-8321-' || lpad(n::text, 12, '0'))::uuid
  from unnest(array['OW', 'JC', 'EJ', 'PG', 'IG', 'IX', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Z', 'X', 'L1', 'L2', 'L3', 'T', 'Q1', 'Q2', 'Q3', 'Q4']) with ordinality u(x, n);
grant select on _k321 to authenticated, anon;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k321 where k = p_k $f$;
insert into public.locations (id, name) values ('p321a', 'Local Ficticio A'), ('p321b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k321 where k in ('OW', 'JC');
insert into public.profiles (id, full_name, role, is_active) select id, 'Ficticio ' || k, 'runner'::public.user_role, true from _k321 where k in ('OW', 'JC') on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = true from (values ('OW', 'owner'), ('JC', 'cocina')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (pg_temp.k('OW'), pg_temp.k('JC'));
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('JC'), 'p321a', true);
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values (pg_temp.k('EJ'), 'Celia Ficticia', 'cocina', true, 'p321a', pg_temp.k('JC'));
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values (pg_temp.k('EJ'), 'p321a', 'cocina', true, pg_temp.k('OW'));
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, costo_manual, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
values (pg_temp.k('PG'), 'p321a', 'Producto Ficticio 321', 'paquete', 'cocina', 'alimentos', 'alimentos', true, 5.5, pg_temp.k('OW'), 'owner', 'g', 1000, 'manual');
insert into public.inv_receta_insumos (id, nombre, unidad_base) values (pg_temp.k('IG'), 'Ingrediente Ficticio IG 321', 'g'), (pg_temp.k('IX'), 'Ingrediente Ficticio IX 321', 'g');
insert into public.inv_recetas (id, nombre, area, tipo)
select pg_temp.k(k), 'Ficha ' || k, 'cocina', case k when 'X' then 'preparacion' else 'plato' end from unnest(array['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Z', 'X']) k;

create function pg_temp.como(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.lineas(p text) returns jsonb language sql stable as $f$      -- 'A 1 porcion, IG 20 g' → la forma de la 246
  select coalesce(jsonb_agg(jsonb_build_object(case when split_part(btrim(x), ' ', 1) in ('IG', 'IX') then 'insumo_id' else 'subreceta_id' end,
           pg_temp.k(split_part(btrim(x), ' ', 1)), 'cantidad', nullif(split_part(btrim(x), ' ', 2), '-')::numeric, 'unidad', split_part(btrim(x), ' ', 3)) order by n), '[]')
    from unnest(string_to_array(p, ',')) with ordinality u(x, n) $f$;
create function pg_temp.h() returns date language sql stable as $f$ select (now() at time zone 'America/Costa_Rica')::date $f$;
create function pg_temp.guardar(p_ficha text, p_lineas text, p_rinde text default '1 porcion', p_local text default null) returns jsonb language sql as $f$
  select pg_temp.como('OW', format('public.recetario_version_guardar(%L, %L, null, %L::jsonb, %L::jsonb)', pg_temp.k(p_ficha), p_local,
    jsonb_build_object('rinde_cantidad', nullif(split_part(p_rinde, ' ', 1), '')::numeric, 'rinde_unidad', nullif(split_part(p_rinde, ' ', 2), '')), pg_temp.lineas(p_lineas))) $f$;
-- guarda y publica: hoy, o desde dentro de p_dias días (a la medianoche de Costa Rica, como la app)
create function pg_temp.hacer(p_ficha text, p_lineas text, p_dias int default 0, p_rinde text default '1 porcion', p_local text default null) returns jsonb language plpgsql as $f$
declare v jsonb := pg_temp.guardar(p_ficha, p_lineas, p_rinde, p_local); r jsonb;
begin
  if v ? 'error' then return v; end if;
  r := pg_temp.como('OW', format('public.recetario_version_publicar(%L, %L::timestamptz)', v#>>'{}', case when p_dias > 0 then (pg_temp.h() + p_dias)::timestamp at time zone 'America/Costa_Rica' end));
  if r ? 'error' then delete from public.inv_receta_versiones where id = (v#>>'{}')::uuid; end if;
  return r;
end $f$;
-- lo que las reglas no dejan entrar: con los disparadores apagados (así quedaría una base con un círculo de antes)
create function pg_temp.reglas(p_si boolean) returns void language plpgsql as $f$
begin
  execute format('alter table public.inv_receta_versiones %s trigger trg_inv_receta_versiones_arbol', case when p_si then 'enable' else 'disable' end);
  execute format('alter table public.inv_receta_versiones %s trigger trg_inv_receta_versiones_plato', case when p_si then 'enable' else 'disable' end);
  execute format('alter table public.inv_receta_lineas %s trigger trg_inv_receta_lineas_plato', case when p_si then 'enable' else 'disable' end);
  execute format('alter table public.inv_receta_retiros %s trigger trg_inv_receta_retiros_arbol', case when p_si then 'enable' else 'disable' end);
end $f$;
create function pg_temp.a_la_fuerza(p_ficha text, p_lineas text, p_dias int default 0, p_rinde text default '1 porcion', p_local text default null) returns uuid language plpgsql as $f$
declare v uuid := gen_random_uuid();
begin
  perform pg_temp.reglas(false);
  insert into public.inv_receta_versiones (id, receta_id, location_id, creado_por, rinde_cantidad, rinde_unidad)
  values (v, pg_temp.k(p_ficha), p_local, pg_temp.k('OW'), nullif(split_part(p_rinde, ' ', 1), '')::numeric, nullif(split_part(p_rinde, ' ', 2), ''));
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad)
  select v, n, (x->>'insumo_id')::uuid, (x->>'subreceta_id')::uuid, (x->>'cantidad')::numeric, x->>'unidad' from jsonb_array_elements(pg_temp.lineas(p_lineas)) with ordinality e(x, n);
  update public.inv_receta_versiones w set estado = 'publicada', numero = 1 + coalesce((select max(numero) from public.inv_receta_versiones z where z.receta_id = w.receta_id and z.location_id is not distinct from w.location_id), 0),
    vigente_desde = case when p_dias > 0 then (pg_temp.h() + p_dias)::timestamp at time zone 'America/Costa_Rica' else now() end, huella = v::text, publicado_por = pg_temp.k('OW'), publicado_en = now() where id = v;
  perform pg_temp.reglas(true);
  return v;
end $f$;
create function pg_temp.ok(p jsonb) returns boolean language sql as $f$ select coalesce(p->>'resultado' = 'publicada', false) $f$;
create function pg_temp.no(p jsonb, p_texto text) returns boolean language sql as $f$ select coalesce(p->>'error' like '22023:%' || p_texto || '%', false) $f$;
create function pg_temp.dia(p_dias int) returns text language sql as $f$ select 'desde el ' || to_char(pg_temp.h() + p_dias, 'DD/MM/YYYY') $f$;
create function pg_temp.deshecha(p_version uuid) returns uuid language sql as $f$
  insert into public.inv_receta_retiros (version_id, motivo, hecho_por) values (p_version, 'deshacer', pg_temp.k('OW')) returning id $f$;
create function pg_temp.salud() returns jsonb language sql as $f$ select pg_temp.como('OW', 'public.inv_recetas_salud(''p321a'', 30)') $f$;
create function pg_temp.costos() returns jsonb language sql as $f$ select pg_temp.como('OW', 'public.inv_receta_costos(''p321a'')') $f$;
create function pg_temp.dice(p_salud jsonb, p_tipo text, p_ficha text) returns boolean language sql as $f$
  select exists (select 1 from jsonb_array_elements(p_salud->'grupos'->'datos_que_faltan'->'items') x
                  where x->>'tipo' = p_tipo and x->>'receta_id' = pg_temp.k(p_ficha)::text and x->>'nombre' = 'Ficha ' || p_ficha and x->'producto_id' = 'null') $f$;
-- lo que dice Costos, código por código: la suma de la venta de lo completo es la métrica de Salud. null = coinciden
create function pg_temp.distintos() returns text language plpgsql as $f$
declare s jsonb := pg_temp.salud(); c jsonb := pg_temp.costos(); a numeric; b numeric;
begin
  if s ? 'error' or c ? 'error' then return coalesce(s->>'error', c->>'error'); end if;
  a := (s->'metrica'->>'con_costo_confiable')::numeric; b := (c->'cobertura'->>'con_costo_confiable')::numeric;
  return case when a is distinct from b then format('Salud %s, Costos %s', a, b) end;
end $f$;
create function pg_temp.confiable() returns numeric language sql as $f$ select (pg_temp.salud()->'metrica'->>'con_costo_confiable')::numeric $f$;

-- la siembra: todas publicadas con un ingrediente; ventas en partes 1, 2, 4… de 511 para que cada combinación de confiables dé otra suma
do $siembra$
declare k text;
begin
  foreach k in array array['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Z'] loop
    if not pg_temp.ok(pg_temp.hacer(k, 'IG 50 g')) then raise exception 'siembra: %', k; end if;
  end loop;
  if not pg_temp.ok(pg_temp.hacer('X', 'IG 900 g', 0, '900 g')) then raise exception 'siembra: X'; end if;
end $siembra$;
insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values (pg_temp.k('L1'), 'p321a', 'venta', pg_temp.k('OW')), (pg_temp.k('L2'), 'p321a', 'ingredientes', pg_temp.k('OW'));
insert into public.inv_insumo_producto (location_id, insumo_id, destino, producto_id, insumo_base, producto_base, lote_id, creado_por)
values ('p321a', pg_temp.k('IG'), 'producto', pg_temp.k('PG'), 'g', 'g', pg_temp.k('L2'), pg_temp.k('OW'));
insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) select 'p321a', 'V' || k, 'VENTA FICTICIA ' || k, 1, current_date - 60, current_date from unnest(array['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Z']) k;
insert into public.inv_receta_pos (location_id, pos_codigo, destino, receta_id, lote_id, creado_por) select 'p321a', 'V' || k, 'receta', pg_temp.k(k), pg_temp.k('L1'), pg_temp.k('OW') from unnest(array['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Z']) k;
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta) values (pg_temp.k('T'), 'p321a', 'F321-1', now() - interval '3 days', 'C', 'salon', 'sistema', false, 'ok');
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia)
select pg_temp.k('T'), 'V' || k, 'VENTA FICTICIA ' || k, 1, 100 * 2 ^ (n - 1), 1 from unnest(array['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Z']) with ordinality u(k, n);

-- la revisión del jefe y su lote (el camino real de «Para publicar» y «Deshacer»)
create function pg_temp.jefe(p_ficha text, p_id text, p_lineas text, p_dudas jsonb default '[]') returns jsonb language plpgsql as $f$
declare v jsonb;
begin
  v := pg_temp.como('JC', format('public.recetario_jefe_guardar(null, ''cocina'', null, %L, %L, ''asi_lo_hacemos'', %L::jsonb, null, ''p321a'')', pg_temp.k(p_id), pg_temp.k(p_ficha),
    jsonb_build_object('lineas', pg_temp.lineas(p_lineas), 'rinde', jsonb_build_object('cantidad', 1, 'unidad', 'porcion'), 'dudas', p_dudas)));
  if v ? 'error' then return v; end if;
  return pg_temp.como('JC', format('public.recetario_jefe_enviar(null, ''cocina'', null, %L, ''p321a'')', pg_temp.k(p_id)));
end $f$;
create function pg_temp.lote(p_ids text[], p_dias int default 0) returns jsonb language sql as $f$
  select pg_temp.como('OW', format('public.recetario_propuestas_publicar(%L, ''p321a'', %L::uuid[], ''cambia_desde'', %L::date)', pg_temp.k('L3'), (select array_agg(pg_temp.k(x)) from unnest(p_ids) x), pg_temp.h() + p_dias)) $f$;
create function pg_temp.deshacer() returns jsonb language sql as $f$ select pg_temp.como('OW', format('public.inv_receta_lote_deshacer(%L)', pg_temp.k('L3'))) $f$;

-- ── los chequeos (devuelven true si está bien; no dejan nada) ──
create function pg_temp.q_futura() returns boolean language plpgsql as $f$   -- A lleva a B desde dentro de 10 días: B no puede llevar a A hoy; y al revés
declare v jsonb;
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion', 10)) then return false; end if;
  v := pg_temp.hacer('B', 'A 1 porcion');
  if not pg_temp.no(v, pg_temp.dia(10) || ', la ficha «Ficha B» terminaría adentro de sí misma: «Ficha B» → «Ficha A» → «Ficha B»') then return false; end if;
  if not pg_temp.ok(pg_temp.hacer('C', 'D 1 porcion')) then return false; end if;
  return pg_temp.no(pg_temp.hacer('D', 'E 1 porcion, C 0.5 porcion', 10), '«Ficha D» → «Ficha C» → «Ficha D»');
end $f$;
create function pg_temp.q_entre_fechas() returns boolean language plpgsql as $f$   -- A deja a B dentro de 10 días: B puede llevar a A desde ese día, no antes; el borrador se guarda
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion')) or not pg_temp.ok(pg_temp.hacer('A', 'IG 10 g', 10)) then return false; end if;
  if not pg_temp.no(pg_temp.hacer('B', 'A 1 porcion'), 'la ficha «Ficha B» terminaría adentro de sí misma') then return false; end if;
  if not pg_temp.no(pg_temp.hacer('B', 'A 1 porcion', 5), pg_temp.dia(5) || ', la ficha «Ficha B»') then return false; end if;
  return pg_temp.ok(pg_temp.hacer('B', 'A 1 porcion', 10));
end $f$;
create function pg_temp.q_borrador() returns boolean language sql as $f$   -- el que no se puede publicar en ninguna fecha no se guarda
  select pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion')) and pg_temp.no(pg_temp.guardar('B', 'A 1 porcion'), 'terminaría adentro de sí misma') and pg_temp.no(pg_temp.guardar('B', 'B 1 porcion'), '«Ficha B» → «Ficha B»') $f$;
create function pg_temp.q_directo() returns boolean language plpgsql as $f$   -- la regla vale también para un script que no pasa por las funciones
declare v uuid := gen_random_uuid();
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion')) or not pg_temp.ok(pg_temp.hacer('A', 'IG 10 g', 10)) then return false; end if;
  insert into public.inv_receta_versiones (id, receta_id, creado_por, rinde_cantidad, rinde_unidad) values (v, pg_temp.k('B'), pg_temp.k('OW'), 1, 'porcion');
  insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad) values (v, 0, pg_temp.k('A'), 1, 'porcion');
  update public.inv_receta_versiones set estado = 'publicada', numero = 9, vigente_desde = now(), huella = 'x', publicado_por = pg_temp.k('OW'), publicado_en = now() where id = v;
  return false;
exception when sqlstate '22023' then return sqlerrm like '%terminaría adentro de sí misma%'; end $f$;
create function pg_temp.q_deshacer() returns boolean language plpgsql as $f$   -- deshacer haría volver la versión que lleva a B, que ahora lleva a A: no se deshace nada
declare v jsonb; l public.inv_receta_lotes;
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion')) or pg_temp.jefe('A', 'Q1', 'IG 70 g') ? 'error' or pg_temp.jefe('C', 'Q2', 'IG 71 g') ? 'error' then return false; end if;
  if (pg_temp.lote(array['Q1', 'Q2'])->>'publicadas')::int is distinct from 2 or not pg_temp.ok(pg_temp.hacer('B', 'A 1 porcion')) then return false; end if;
  v := pg_temp.deshacer();
  select * into l from public.inv_receta_lotes where id = pg_temp.k('L3');
  return pg_temp.no(v, 'No se deshizo nada: la ficha «Ficha A» terminaría adentro de sí misma: «Ficha A» → «Ficha B» → «Ficha A». Publicá primero')
     and l.deshecho_en is null and not exists (select 1 from public.inv_receta_retiros where lote_id = pg_temp.k('L3'))
     and (select count(*) from public.inv_receta_propuestas where id in (pg_temp.k('Q1'), pg_temp.k('Q2')) and estado = 'publicada') = 2;
end $f$;
create function pg_temp.q_deshacer_futuro() returns boolean language plpgsql as $f$   -- lo mismo con un lote que empieza después: el círculo sería desde esa fecha
declare v jsonb;
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion')) or pg_temp.jefe('A', 'Q1', 'IG 70 g') ? 'error' or (pg_temp.lote(array['Q1'], 5)->>'publicadas')::int is distinct from 1 then return false; end if;
  if not pg_temp.ok(pg_temp.hacer('B', 'A 1 porcion', 10)) then return false; end if;
  v := pg_temp.deshacer();
  return pg_temp.no(v, 'No se deshizo nada: ' || pg_temp.dia(10) || ', la ficha «Ficha A»');
end $f$;
create function pg_temp.q_deshacer_bien() returns boolean language plpgsql as $f$   -- un lote de dos: a mitad de camino hay un círculo, al final no. Se deshace
declare v jsonb;
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion')) or pg_temp.jefe('B', 'Q1', 'C 1 porcion') ? 'error' or pg_temp.jefe('A', 'Q2', 'IG 70 g') ? 'error' then return false; end if;
  if (pg_temp.lote(array['Q1', 'Q2'])->>'publicadas')::int is distinct from 2 or not pg_temp.ok(pg_temp.hacer('C', 'A 1 porcion')) then return false; end if;
  v := pg_temp.deshacer();
  return (v->>'deshechos')::int = 2;
end $f$;
create function pg_temp.q_anular() returns boolean language plpgsql as $f$   -- anular el retiro hace volver a A→B, con B→A ya publicada
declare v_ver uuid; v_ret uuid;
begin
  v_ver := (pg_temp.hacer('A', 'B 1 porcion')->>'version_id')::uuid;
  v_ret := pg_temp.deshecha(v_ver);
  if not pg_temp.ok(pg_temp.hacer('B', 'A 1 porcion')) then return false; end if;      -- la deshecha no frena (antes, sí)
  update public.inv_receta_retiros set anulado_por = pg_temp.k('OW'), anulado_en = now() where id = v_ret;
  return false;
exception when sqlstate '22023' then return sqlerrm like '%la ficha «Ficha A» terminaría adentro de sí misma%'; end $f$;
create function pg_temp.q_no_de_mas() returns boolean language plpgsql as $f$   -- lo que ya no vale no frena: una deshecha, y una por número más nueva que recién empieza después
begin
  perform pg_temp.deshecha((pg_temp.hacer('A', 'B 1 porcion')->>'version_id')::uuid);
  return pg_temp.ok(pg_temp.hacer('B', 'A 1 porcion'));
end $f$;
create function pg_temp.q_niveles() returns boolean language plpgsql as $f$   -- A→B→C→D→E son 4: el quinto, desde una fecha futura, no entra por abajo, por arriba ni al deshacer
declare v uuid;
begin
  if not (pg_temp.ok(pg_temp.hacer('D', 'E 1 porcion')) and pg_temp.ok(pg_temp.hacer('C', 'D 1 porcion')) and pg_temp.ok(pg_temp.hacer('B', 'C 1 porcion', 10)) and pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion'))) then return false; end if;
  if not pg_temp.no(pg_temp.hacer('E', 'F 1 porcion'), pg_temp.dia(10) || ', quedarían más de 4 niveles de fichas, una adentro de otra: «Ficha A» → «Ficha B» → «Ficha C» → «Ficha D» → «Ficha E» → «Ficha F»') then return false; end if;
  if not pg_temp.no(pg_temp.hacer('G', 'A 1 porcion'), 'más de 4 niveles') then return false; end if;
  v := (pg_temp.hacer('D', 'IG 5 g')->>'version_id')::uuid;
  if not pg_temp.ok(pg_temp.hacer('G', 'A 1 porcion')) then return false; end if;
  begin perform pg_temp.deshecha(v); return false; exception when sqlstate '22023' then return sqlerrm like '%más de 4 niveles%'; end;
end $f$;
create function pg_temp.q_locales() returns boolean language plpgsql as $f$   -- la variante de un local contra la base, dicho en qué local; dos variantes de locales distintos no chocan
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion')) or not pg_temp.no(pg_temp.hacer('B', 'A 1 porcion', 0, '1 porcion', 'p321a'), 'en Local Ficticio A, la ficha «Ficha B»') then return false; end if;
  if not pg_temp.ok(pg_temp.hacer('C', 'D 1 porcion', 0, '1 porcion', 'p321a')) or not pg_temp.ok(pg_temp.hacer('D', 'C 1 porcion', 0, '1 porcion', 'p321b')) then return false; end if;
  if not pg_temp.no(pg_temp.hacer('D', 'C 1 porcion'), 'en Local Ficticio A, la ficha «Ficha D»') then return false; end if;      -- la base manda en el local que no tiene variante
  if not pg_temp.ok(pg_temp.hacer('C', 'IG 9 g', 10, '1 porcion', 'p321a')) then return false; end if;      -- el local lo deja en 10 días: la base puede desde ahí, no hoy
  if not pg_temp.no(pg_temp.hacer('D', 'C 1 porcion'), 'en Local Ficticio A, la ficha «Ficha D»') or not pg_temp.ok(pg_temp.hacer('D', 'C 1 porcion', 10)) then return false; end if;
  return pg_temp.ok(pg_temp.hacer('E', 'IG 9 g', 0, '1 porcion', 'p321a')) and pg_temp.ok(pg_temp.hacer('F', 'E 1 porcion', 0, '1 porcion', 'p321a'))      -- donde el local tiene la suya, la base no manda
     and pg_temp.ok(pg_temp.hacer('E', 'F 1 porcion'));
end $f$;
create function pg_temp.q_rinde_futuro() returns boolean language plpgsql as $f$   -- Z va a rendir 8 unidades dentro de 10 días: no entra hoy a un combo
begin
  if not pg_temp.ok(pg_temp.hacer('Z', 'IG 80 g', 10, '8 ud')) then return false; end if;
  return pg_temp.no(pg_temp.hacer('A', 'Z 1 porcion'), pg_temp.dia(10) || ', «Ficha Z» no dice cuántas porciones rinde');
end $f$;
create function pg_temp.q_tipo() returns boolean language plpgsql as $f$   -- un combo deshecho pasa a ser preparación; anular el retiro dejaría una preparación con un plato adentro
declare v uuid := (pg_temp.hacer('A', 'B 1 porcion')->>'version_id')::uuid; v_ret uuid := pg_temp.deshecha(v);
begin
  if pg_temp.como('OW', format('public.recetario_receta_guardar(%L, ''Ficha A'', ''cocina'', ''preparacion'')', pg_temp.k('A'))) ? 'error' then return false; end if;
  update public.inv_receta_retiros set anulado_por = pg_temp.k('OW'), anulado_en = now() where id = v_ret;
  return false;
exception when sqlstate '22023' then return sqlerrm like '%volvería a llevar «Ficha B»%solo un plato puede llevar otro plato%'; end $f$;
create function pg_temp.q_rinde_deshacer() returns boolean language plpgsql as $f$   -- igual que en la 312: al deshacer vuelve un plato que rinde 8 ud. Se deja, y las dos pantallas lo dan por incompleto
declare v uuid;
begin
  if not pg_temp.ok(pg_temp.hacer('Z', 'IG 80 g', 0, '8 ud')) then return false; end if;
  v := (pg_temp.hacer('Z', 'IG 80 g', 0, '8 porcion')->>'version_id')::uuid;
  if not pg_temp.ok(pg_temp.hacer('A', 'Z 1 porcion')) then return false; end if;
  perform pg_temp.deshecha(v);
  return pg_temp.distintos() is null and pg_temp.confiable() = round(254 / 511.0, 4) and pg_temp.dice(pg_temp.salud(), 'preparacion_sin_rinde', 'Z');
end $f$;
-- el de adentro cambió de tipo mientras estaba fuera del combo y rinde 8 ud: al volver (deshacer el lote, o anular el retiro) nunca cuenta 1/8
create function pg_temp.de_adentro(p_tipo text, p_lote boolean) returns boolean language plpgsql as $f$
declare v uuid; v_ret uuid; c jsonb;
begin
  v := (pg_temp.hacer('A', 'Z 1 porcion')->>'version_id')::uuid;
  if p_lote then
    if pg_temp.jefe('A', 'Q1', 'IG 70 g') ? 'error' or (pg_temp.lote(array['Q1'])->>'publicadas')::int is distinct from 1 then return false; end if;
  else v_ret := pg_temp.deshecha(v); end if;
  if pg_temp.como('OW', format('public.recetario_receta_guardar(%L, ''Ficha Z'', ''cocina'', %L)', pg_temp.k('Z'), p_tipo)) ? 'error' or not pg_temp.ok(pg_temp.hacer('Z', 'IG 80 g', 0, '8 ud')) then return false; end if;
  if p_lote then
    if (pg_temp.deshacer()->>'deshechos')::int is distinct from 1 then return false; end if;
  else update public.inv_receta_retiros set anulado_por = pg_temp.k('OW'), anulado_en = now() where id = v_ret; end if;
  select f into c from jsonb_array_elements(pg_temp.costos()->'filas') f where f->>'codigo' = 'VA';
  return pg_temp.distintos() is null and pg_temp.confiable() = round(254 / 511.0, 4) and pg_temp.dice(pg_temp.salud(), 'preparacion_sin_rinde', 'Z')
     and c->>'estado' = 'incompleto' and c->'costo' = 'null' and coalesce((c->>'al_menos')::numeric, 0) = 0 and exists (select 1 from jsonb_array_elements(c->'faltan') x where x->>'tipo' = 'preparacion_otra_medida' and x->>'id' = pg_temp.k('Z')::text)
     and pg_temp.ok(pg_temp.hacer('Z', 'IG 80 g', 0, '8 porcion')) and (select f->>'estado' from jsonb_array_elements(pg_temp.costos()->'filas') f where f->>'codigo' = 'VA') = 'completo';      -- y si rinde en porciones, cuenta
end $f$;
create function pg_temp.q_adentro_lote() returns boolean language sql as $f$ select pg_temp.de_adentro('preparacion', true) $f$;
create function pg_temp.q_adentro_anular() returns boolean language sql as $f$ select pg_temp.de_adentro('preparacion', false) $f$;
create function pg_temp.q_adentro_reventa() returns boolean language sql as $f$ select pg_temp.de_adentro('reventa', true) $f$;
create function pg_temp.q_rinde_local() returns boolean language plpgsql as $f$   -- la falla está en la variante de un local: lo nombra, hoy y a futuro
begin
  if not pg_temp.ok(pg_temp.hacer('Z', 'IG 80 g', 0, '8 ud', 'p321a')) or not pg_temp.ok(pg_temp.hacer('H', 'IG 80 g', 10, '8 ud', 'p321b')) then return false; end if;
  return coalesce(pg_temp.hacer('A', 'Z 1 porcion')->>'error' like '22023:en Local Ficticio A, «Ficha Z» no dice cuántas porciones rinde%', false)
     and coalesce(pg_temp.hacer('B', 'H 1 porcion')->>'error' like '22023:' || pg_temp.dia(10) || ', en Local Ficticio B, «Ficha H» no dice%', false);
end $f$;
-- Salud y Costos
create function pg_temp.q_salud_ciclo() returns boolean language plpgsql as $f$   -- un círculo que ya estuviera: las dos contestan, lo dicen y no lo cuentan
declare s jsonb; c jsonb;
begin
  perform pg_temp.a_la_fuerza('A', 'B 1 porcion'); perform pg_temp.a_la_fuerza('B', 'C 1 porcion'); perform pg_temp.a_la_fuerza('C', 'A 1 porcion, IG 5 g'); perform pg_temp.a_la_fuerza('D', 'D 1 porcion');
  s := pg_temp.salud(); c := pg_temp.costos();
  return pg_temp.distintos() is null and pg_temp.confiable() = round((511 - 15) / 511.0, 4) and pg_temp.dice(s, 'ciclo', 'A') and pg_temp.dice(s, 'ciclo', 'D')
     and (s->'grupos'->'datos_que_faltan'->>'frena')::numeric = round(15 / 511.0, 4)
     and (select count(*) from jsonb_array_elements(c->'filas') f, jsonb_array_elements(f->'faltan') x where x->>'tipo' = 'ciclo' and f->>'estado' = 'incompleto' and f->'costo' = 'null') = 4;
end $f$;
create function pg_temp.q_salud_hondo() returns boolean language plpgsql as $f$   -- cinco niveles: lo mismo
begin
  perform pg_temp.a_la_fuerza('E', 'F 1 porcion'); perform pg_temp.a_la_fuerza('D', 'E 1 porcion'); perform pg_temp.a_la_fuerza('C', 'D 1 porcion'); perform pg_temp.a_la_fuerza('B', 'C 1 porcion');
  if pg_temp.confiable() <> 1 then return false; end if;
  perform pg_temp.a_la_fuerza('A', 'B 1 porcion');
  return pg_temp.distintos() is null and pg_temp.confiable() = round(510 / 511.0, 4) and pg_temp.dice(pg_temp.salud(), 'muchos_niveles', 'F');
end $f$;
create function pg_temp.q_salud_duda() returns boolean language plpgsql as $f$   -- «no sé» del jefe: las dos incompletas, también el combo que la lleva; al cerrarla, vuelven juntas
declare v text;
begin
  if pg_temp.jefe('B', 'Q1', 'IG 60 g', '[{"texto": "no sé cuánta salsa lleva"}]') ? 'error' or (pg_temp.lote(array['Q1'])->>'publicadas')::int is distinct from 1 or not pg_temp.ok(pg_temp.hacer('A', 'B 1 porcion')) then return false; end if;
  if pg_temp.distintos() is not null or pg_temp.confiable() <> round(508 / 511.0, 4) or not pg_temp.dice(pg_temp.salud(), 'duda_del_jefe', 'B') then return false; end if;
  select d.clave into v from public._recetario_dudas('p321a', array[public._recetario_vigente(pg_temp.k('B'), 'p321a', pg_temp.h())]) d;
  if pg_temp.como('OW', format('public.inv_receta_duda_cerrar(''p321a'', %L, %L, ''no_lleva'')', pg_temp.k('B'), v)) ? 'error' then return false; end if;
  return pg_temp.distintos() is null and pg_temp.confiable() = 1;
end $f$;
create function pg_temp.q_salud_drive() returns boolean language plpgsql as $f$   -- una línea de Drive que no entró
declare v_c bigint;
begin
  insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote) values (pg_temp.k('OW'), 'p321', 'p321') returning id into v_c;
  insert into public.inv_receta_importacion (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente, resultado, corrida_id)
  values (pg_temp.k('C'), 'p321-c', false, 'x', 'por_completar', '[{"tipo": "insumo_fuera_glosario", "linea": 1}]', '{"lineas": [{"orden": 1, "texto": "algo ficticio"}]}', 'creada', v_c);
  return pg_temp.distintos() is null and pg_temp.confiable() = round(507 / 511.0, 4) and pg_temp.dice(pg_temp.salud(), 'linea_sin_cargar', 'C');
end $f$;
create function pg_temp.q_salud_nada() returns boolean language plpgsql as $f$   -- todo «a gusto», y una ficha que no dice cuántas porciones salen
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'IG - a_gusto')) or not pg_temp.ok(pg_temp.hacer('B', 'IG 10 g', 0, '2 ud')) or not pg_temp.ok(pg_temp.hacer('C', 'IG 10 g', 0, '')) then return false; end if;
  return pg_temp.distintos() is null and pg_temp.confiable() = round(508 / 511.0, 4) and pg_temp.dice(pg_temp.salud(), 'nada_se_costea', 'A') and pg_temp.dice(pg_temp.salud(), 'sin_porciones', 'B');
end $f$;
create function pg_temp.q_salud_gusto() returns boolean language plpgsql as $f$   -- una preparación «a gusto» sin producto no frena: no se costea
begin
  if not pg_temp.ok(pg_temp.hacer('X', 'IX 900 g', 0, '900 g')) or not pg_temp.ok(pg_temp.hacer('A', 'IG 10 g, X - a_gusto')) then return false; end if;
  if pg_temp.distintos() is not null or pg_temp.confiable() <> 1 then return false; end if;
  return pg_temp.ok(pg_temp.hacer('A', 'IG 10 g, X 5 g')) and pg_temp.distintos() is null and pg_temp.confiable() = round(510 / 511.0, 4);
end $f$;
-- al azar: 60 bases con círculos, niveles, sin rinde, a gusto, bajas y variantes. Salud y Costos dan lo mismo en todas
create function pg_temp.q_azar_salud() returns boolean language plpgsql as $f$
declare i int; j int; v text; k text[] := array['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Z']; l text; n_mal int := 0; n_bien int := 0; c numeric;
begin
  perform setseed(0.321);
  for i in 1 .. 60 loop
    begin
      for j in 1 .. 1 + floor(random() * 9)::int loop
        l := (array['IG 10 g', 'IG 10 g', 'IG 10 g', 'IX 10 g', 'IG - a_gusto', 'X 20 g', 'X - a_gusto'])[1 + floor(random() * 7)::int];
        if random() < 0.75 then l := l || ', ' || k[1 + floor(random() * 9)::int] || ' 1 porcion'; end if;
        perform pg_temp.a_la_fuerza(k[1 + floor(random() * 9)::int], l, case when random() < 0.2 then 5 else 0 end,
          (array['1 porcion', '1 porcion', '1 porcion', '4 porcion', '2 ud', ''])[1 + floor(random() * 6)::int], case when random() < 0.25 then 'p321a' end);
      end loop;
      if random() < 0.3 then update public.inv_recetas set activa = false where id = pg_temp.k(k[1 + floor(random() * 9)::int]); end if;
      v := pg_temp.distintos(); c := pg_temp.confiable();
      raise exception using errcode = 'P0321', message = case when v is null then 'si' else v end;
    exception when sqlstate 'P0321' then if sqlerrm <> 'si' then raise notice '321 azar %: %', i, sqlerrm; return false; end if; end;
    if c between 0.001 and 0.999 then n_mal := n_mal + 1; end if;
  end loop;
  return n_mal >= 30;      -- y que la prueba mire algo: la mayoría con una parte confiable y otra no
end $f$;
-- otra cuenta, sin las funciones de la 321: ¿hay un círculo o más de 4 niveles, hoy o en los próximos 12 días, en la base o en un local?
create temp table _ar (p uuid, h uuid) on commit drop;
create function pg_temp.mal() returns boolean language plpgsql as $f$
declare d int; l text; v boolean;
begin
  foreach l in array array[null, 'p321a', 'p321b'] loop
    for d in 0 .. 12 loop
      delete from _ar;
      insert into _ar select r.id, n.subreceta_id from public.inv_recetas r join public.inv_receta_lineas n on n.version_id = public._recetario_vigente(r.id, l, pg_temp.h() + d) where n.subreceta_id is not null and r.nombre like 'Ficha _';
      select exists (select 1 from _ar a join _ar b on b.p = a.h join _ar c on c.p = b.h join _ar e on e.p = c.h join _ar f on f.p = e.h) into v;      -- cinco flechas seguidas: círculo o quinto nivel
      if v then return true; end if;
    end loop;
  end loop;
  return false;
end $f$;
-- 25 historias de publicar (hoy o después, base o variante), deshacer y anular. Lo que entra nunca deja mal la base; lo que se rechaza la dejaba mal
create function pg_temp.q_azar_arbol() returns boolean language plpgsql as $f$
declare i int; j int; o numeric; f text; l text; d int; amb text; r jsonb; v_id uuid; e text; n_no int := 0; n_si int := 0; k text[] := array['A', 'B', 'C', 'D', 'E', 'F']; v boolean;
begin
  perform setseed(0.654);
  for i in 1 .. 25 loop
    begin
      for j in 1 .. 14 loop
        o := random(); e := null; v_id := null;
        f := k[1 + floor(random() * 6)::int]; l := 'IG ' || (10 * i + j) || ' g' || case when random() < 0.85 then ', ' || k[1 + floor(random() * 6)::int] || ' 1 porcion' else '' end;
        d := (array[0, 0, 0, 3, 6, 9])[1 + floor(random() * 6)::int]; amb := case when random() < 0.25 then (array['p321a', 'p321b'])[1 + floor(random() * 2)::int] end;
        if o < 0.7 then
          r := pg_temp.hacer(f, l, d, '1 porcion', amb); e := r->>'error';
        elsif o < 0.88 then
          select w.id into v_id from public.inv_receta_versiones w join public.inv_recetas q on q.id = w.receta_id where q.nombre like 'Ficha _' and w.estado = 'publicada'
             and not exists (select 1 from public.inv_receta_retiros t where t.version_id = w.id and t.anulado_en is null) order by md5(w.numero::text || q.nombre || j) limit 1;
          begin perform pg_temp.deshecha(v_id); exception when sqlstate '22023' then e := '22023:' || sqlerrm; end;
        else
          select t.id into v_id from public.inv_receta_retiros t where t.anulado_en is null and t.motivo = 'deshacer' order by md5(t.version_id::text) limit 1;
          begin update public.inv_receta_retiros set anulado_por = pg_temp.k('OW'), anulado_en = now() where id = v_id; exception when sqlstate '22023' then e := '22023:' || sqlerrm; end;
        end if;
        if e is null then
          n_si := n_si + 1;
          if pg_temp.mal() then raise exception 'entró mal (% %): % % día % %', i, j, f, l, d, amb; end if;
        elsif e !~ 'terminaría adentro|más de 4 niveles|llevar a sí mismo' then raise exception 'otro error (% %): %', i, j, e;
        else
          n_no := n_no + 1;
          begin
            if o < 0.7 then perform pg_temp.a_la_fuerza(f, l, d, '1 porcion', amb);
            else
              perform pg_temp.reglas(false);
              if o < 0.88 then perform pg_temp.deshecha(v_id); else update public.inv_receta_retiros set anulado_por = pg_temp.k('OW'), anulado_en = now() where id = v_id; end if;
            end if;
            v := pg_temp.mal();
            raise exception using errcode = 'P0322', message = case when v then 'si' else 'no' end;
          exception when sqlstate 'P0322' then if sqlerrm = 'no' then raise exception 'rechazo de más (% %): % % día % % · %', i, j, f, l, d, amb, e; end if; end;
        end if;
      end loop;
      raise exception using errcode = 'P0321', message = 'listo';
    exception when sqlstate 'P0321' then null; when raise_exception then raise notice '321 azar: %', sqlerrm; return false; end;
  end loop;
  raise notice '321 azar: % entraron, % rechazadas', n_si, n_no;
  return n_no >= 25 and n_si >= 100;
end $f$;
create function pg_temp.sin_rastro(p_chequeo text) returns boolean language plpgsql as $f$
declare v boolean;
begin
  begin
    execute 'select pg_temp.' || p_chequeo || '()' into v;
    raise exception using errcode = 'P0312', message = case when v then 'si' else 'no' end;
  exception when sqlstate 'P0312' then return sqlerrm = 'si'; end;
end $f$;

do $casos$
declare c record; v boolean; v_e text;
begin
  for c in select * from (values
    ('q_futura', 'C01 con una versión de fecha futura no se cierra un círculo, ni publicando hoy ni después; dice desde cuándo y por dónde'),
    ('q_entre_fechas', 'C02 si el otro plato lo deja en 10 días, se puede publicar desde ese día y no antes'),
    ('q_borrador', 'C03 un borrador sin ninguna fecha posible no se guarda'),
    ('q_directo', 'C04 la regla vale también para un script'),
    ('q_deshacer', 'C05 deshacer un lote que dejaría un círculo: no se deshace nada, y dice por qué'),
    ('q_deshacer_futuro', 'C06 ídem si el círculo empieza en una fecha futura'),
    ('q_deshacer_bien', 'C07 se mira el final del lote, no los pasos del medio'),
    ('q_anular', 'C08 anular un retiro que dejaría un círculo'),
    ('q_no_de_mas', 'C09 una versión deshecha no frena'),
    ('q_niveles', 'C10 cuatro niveles como máximo, también desde una fecha futura y al deshacer'),
    ('q_locales', 'C11 variantes: contra la base, en qué local; las de dos locales no chocan'),
    ('q_rinde_futuro', 'C12 un plato que va a dejar de rendir en porciones no entra a un combo'),
    ('q_tipo', 'C13 al anular no vuelve una preparación que lleva un plato'),
    ('q_rinde_deshacer', 'C14 al deshacer vuelve un plato que rinde en unidades: se deja y queda incompleto en las dos'),
    ('q_adentro_lote', 'C15 el de adentro pasó a preparación y rinde 8 ud: al deshacer el lote, incompleto en las dos, nunca 1/8'),
    ('q_adentro_anular', 'C16 ídem al anular el retiro'),
    ('q_adentro_reventa', 'C17 ídem si pasó a reventa'),
    ('q_rinde_local', 'C18 la frase del rinde dice el local cuando la falla está en su variante'),
    ('q_salud_ciclo', 'S01 un círculo ya cargado: Salud y Costos contestan, lo dicen y no lo cuentan'),
    ('q_salud_hondo', 'S02 cinco niveles: ídem; cuatro cuentan'),
    ('q_salud_duda', 'S03 una duda del jefe frena en las dos, también al combo; al cerrarla, vuelven juntas'),
    ('q_salud_drive', 'S04 una línea de Drive sin cargar, ídem'),
    ('q_salud_nada', 'S05 nada se costea y sin porciones, ídem; sin rinde escrito es una porción'),
    ('q_salud_gusto', 'S06 una preparación «a gusto» no frena en ninguna'),
    ('q_azar_salud', 'Z01 60 bases al azar: Salud = Costos'),
    ('q_azar_arbol', 'Z02 25 historias al azar: lo que entra está bien y lo rechazado estaba mal, con otra cuenta')) x(q, caso) loop
    begin v := pg_temp.sin_rastro(c.q); v_e := null; exception when others then v := false; v_e := left(sqlstate || ': ' || sqlerrm, 200); end;
    perform pg_temp.r(c.caso, v, v_e);
  end loop;
end $casos$;

-- ── mutaciones ──
create temp table _mut321 (mut text, fn text, de text, a text, q text) on commit drop;
insert into _mut321 values
 ('m01 mira solo hoy', 'public._recetario_dias()', '> h.d', '< ''1900-01-01''::date', 'q_futura'),
 ('m02 al publicar no se mira cómo quedó', 'public._recetario_publica_arbol()', 'if v_mal is not null then', 'if false then', 'q_entre_fechas'),
 ('m03 ídem, por un script', 'public._recetario_publica_arbol()', 'if v_mal is not null then', 'if false then', 'q_directo'),
 ('m04 el retiro no se mira', 'public._recetario_retiro_arbol()', 'if v_mal is not null then', 'if false then', 'q_deshacer'),
 ('m05 ídem, al anular', 'public._recetario_retiro_arbol()', 'if v_mal is not null then', 'if false then', 'q_anular'),
 ('m06 al deshacer se mira cada paso', 'public.inv_receta_lote_deshacer(uuid)', 'set constraints public.trg_inv_receta_retiros_arbol deferred;', '', 'q_deshacer_bien'),
 ('m07 al deshacer se mira solo hoy', 'public._recetario_dias()', '> h.d', '< ''1900-01-01''::date', 'q_deshacer_futuro'),
 ('m08 el borrador se rechaza por la fecha de hoy', 'public._recetario_arbol_error(uuid,text,uuid[])', 'if not v_mal then return null; end if;', 'if v_mal then return v_primero; end if;', 'q_entre_fechas'),
 ('m09 el borrador entra siempre', 'public._recetario_arbol_error(uuid,text,uuid[])', 'v_mal := true;', 'v_mal := false;', 'q_borrador'),
 ('m10 no baja', 'public._recetario_arbol_mirar(uuid,text,date,uuid[])', 'where not t.ciclo and t.nivel <= 4', 'where false and not t.ciclo and t.nivel <= 4', 'q_futura'),
 ('m11 lo de arriba no cuenta', 'public._recetario_arbol_mirar(uuid,text,date,uuid[])', 'where t.nivel <= 4 and v.receta_id', 'where false and t.nivel <= 4 and v.receta_id', 'q_niveles'),
 ('m12 cinco niveles', 'public._recetario_arbol_mirar(uuid,text,date,uuid[])', 'a.nivel + x.nivel > 4', 'a.nivel + x.nivel > 5', 'q_niveles'),
 ('m13 los locales no se miran', 'public._recetario_lugares(text)', 'where p_ambito is null and', 'where false and', 'q_locales'),
 ('m14 la base pisa la variante', 'public._recetario_arbol_error(uuid,text,uuid[])', 'v.location_id is not null and', 'false and', 'q_locales'),
 ('m15 el rinde futuro no se mira', 'public._recetario_arbol_problema(uuid,text,uuid)', '(w.rinde_unidad is distinct from ''porcion'' or w.rinde_cantidad is null)', 'false', 'q_rinde_futuro'),
 ('m16 el tipo no se mira', 'public._recetario_arbol_problema(uuid,text,uuid)', 'p.tipo <> ''plato''', 'false', 'q_tipo'),
 ('m17 cuentan las deshechas (como antes)', 'public._recetario_vigente(uuid,text,date)', 't.anulado_en is null and t.motivo = ''deshacer'')', 'false)', 'q_no_de_mas'),
 ('m18 Salud calla el círculo', 'public.inv_recetas_salud(text,integer)', 'where a.corte is not null', 'where false', 'q_salud_ciclo'),
 ('m19 Salud calla el quinto nivel', 'public.inv_recetas_salud(text,integer)', 'when a.nivel + 1 > 4 then ''muchos_niveles''', '', 'q_salud_hondo'),
 ('m20 Salud no mira las dudas', 'public.inv_recetas_salud(text,integer)', 'where d.cierre is null', 'where false', 'q_salud_duda'),
 ('m21 Salud cuenta una duda cerrada', 'public.inv_recetas_salud(text,integer)', 'where d.cierre is null', 'where true', 'q_salud_duda'),
 ('m22 Salud no mira lo de Drive', 'public.inv_recetas_salud(text,integer)', 'where d.cierre is null', 'where d.cierre is null and d.tipo <> ''linea_sin_cargar''', 'q_salud_drive'),
 ('m23 Salud da por bueno lo que no se costea', 'public.inv_recetas_salud(text,integer)', '''nada_se_costea'' from nodos n where n.ver is not null', '''nada_se_costea'' from nodos n where false', 'q_salud_nada'),
 ('m24 Salud no mira las porciones', 'public.inv_recetas_salud(text,integer)', 'where a.nivel = 0 and case', 'where false and case', 'q_salud_nada'),
 ('m25 Salud baja por lo que va «a gusto»', 'public.inv_recetas_salud(text,integer)', 'and (select u.base from public._recetario_unidad(l.unidad) u) is not null)', ')', 'q_salud_gusto'),
 ('m26 al azar: mira solo hoy', 'public._recetario_dias()', '> h.d', '< ''1900-01-01''::date', 'q_azar_arbol'),
 ('m27 al azar: Salud sin porciones', 'public.inv_recetas_salud(text,integer)', 'where a.nivel = 0 and case', 'where false and case', 'q_azar_salud'),
 ('m29 Salud: porciones de algo que rinde en ud', 'public.inv_recetas_salud(text,integer)', 'lin.unidad = ''porcion'' or', 'false or', 'q_adentro_lote'),
 ('m30 Costos: porciones de algo que rinde en ud', 'public.inv_receta_costos(text,date,uuid)', '(s.tipo = ''plato'' or l.unidad = ''porcion'')', '(s.tipo = ''plato'')', 'q_adentro_anular'),
 ('m31 Costos: esa tanda se cuenta igual', 'public.inv_receta_costos(text,date,uuid)', 'and (l.unidad <> ''porcion'' or s.rinde_unidad = ''porcion'')', '', 'q_adentro_reventa'),
 ('m32 la frase no dice el local', 'public._recetario_arbol_problema(uuid,text,uuid)', 'public._recetario_arbol_cuando(v_dia, v_local)', 'public._recetario_arbol_cuando(v_dia, null)', 'q_rinde_local'),
 ('m28 deshacer no dice por qué', 'public.inv_receta_lote_deshacer(uuid)', 'No se deshizo nada: %.', 'Error %.', 'q_deshacer');
do $mut$
declare m record; v_def text; v boolean; v_e text;
begin
  for m in select * from _mut321 order by mut loop
    v := null; v_e := '';
    begin
      v_def := pg_get_functiondef(m.fn::regprocedure);
      if (length(v_def) - length(replace(v_def, m.de, ''))) / length(m.de) <> 1 then raise exception 'el ancla no está una sola vez'; end if;
      execute replace(v_def, m.de, m.a);
      begin v := pg_temp.sin_rastro(m.q); exception when others then v := false; end;
      raise exception using errcode = 'P0313', message = 'deshacer';
    exception when sqlstate 'P0313' then null; when others then v := true; v_e := ' (' || left(sqlerrm, 80) || ')'; end;
    insert into _m321 values (m.mut || v_e, not v);
  end loop;
end $mut$;

-- ── P2: 199 fichas (91 preparaciones, 82 platos, 26 reventas) + 30 combos de 3 platos, 5 fechas futuras, 700 códigos y 16 000 líneas de venta ──
do $p2$
declare i int; t0 timestamptz; t_s numeric; t_g numeric; t_p numeric; t_c numeric; t_l numeric; r record; s jsonb; v jsonb; ow uuid := pg_temp.k('OW');
begin
  insert into public.inv_recetas (id, nombre, area, tipo) select ('00000000-0000-4000-8322-' || lpad(n::text, 12, '0'))::uuid, 'P2 321 ficha ' || n, 'cocina',
    case when n <= 91 then 'preparacion' when n <= 173 then 'plato' when n <= 199 then 'reventa' else 'plato' end from generate_series(1, 229) n;
  insert into public.inv_receta_versiones (id, receta_id, creado_por, rinde_cantidad, rinde_unidad)
  select ('00000000-0000-4000-8323-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-8322-' || lpad(n::text, 12, '0'))::uuid, ow, case when n <= 91 then 500 else 1 end, case when n <= 91 then 'g' else 'porcion' end from generate_series(1, 229) n;
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad)
  select ('00000000-0000-4000-8323-' || lpad(n::text, 12, '0'))::uuid, o, pg_temp.k('IG'), 10 + o, 'g' from generate_series(1, 199) n cross join generate_series(0, 3) o where n <= 173 or o = 0;
  insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad)
  select ('00000000-0000-4000-8323-' || lpad(n::text, 12, '0'))::uuid, 10 + o, ('00000000-0000-4000-8322-' || lpad((1 + (n * 7 + o * 13) % 91)::text, 12, '0'))::uuid, 30, 'g' from generate_series(92, 173) n cross join generate_series(0, 1) o;
  insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad)
  select ('00000000-0000-4000-8323-' || lpad(n::text, 12, '0'))::uuid, o, ('00000000-0000-4000-8322-' || lpad((92 + (n * 5 + o * 17) % 82)::text, 12, '0'))::uuid, case o when 0 then 1 else 0.5 end, 'porcion' from generate_series(200, 229) n cross join generate_series(0, 2) o;
  t0 := clock_timestamp();
  for i in 1 .. 229 loop update public.inv_receta_versiones w set estado = 'publicada', numero = 1, vigente_desde = now(), huella = 'x', publicado_por = ow, publicado_en = now() where w.id = ('00000000-0000-4000-8323-' || lpad(i::text, 12, '0'))::uuid; end loop;
  for i in 1 .. 5 loop perform pg_temp.hacer(chr(66 + i), 'IG 77 g', i); end loop;
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) select 'p321a', 'P2C' || n, 'P2 VENTA ' || n, 1, current_date - 60, current_date from generate_series(1, 700) n;
  insert into public.inv_receta_pos (location_id, pos_codigo, destino, receta_id, lote_id, creado_por) select 'p321a', 'P2C' || n, 'receta', ('00000000-0000-4000-8322-' || lpad((92 + n % 138)::text, 12, '0'))::uuid, pg_temp.k('L1'), ow from generate_series(1, 700) n;
  insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
  select ('00000000-0000-4000-8324-' || lpad(n::text, 12, '0'))::uuid, 'p321a', 'P321-' || n, now() - (1 + n % 28) * interval '1 day', 'C', 'salon', 'sistema', false, 'ok' from generate_series(1, 4000) n;
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia)
  select ('00000000-0000-4000-8324-' || lpad(n::text, 12, '0'))::uuid, 'P2C' || (1 + (n * 13 + g * 101) % 700), 'P2 VENTA', 1, 4000 + g * 500, 1 from generate_series(1, 4000) n cross join generate_series(1, 4) g;
  analyze public.inv_receta_lineas; analyze public.inv_receta_versiones; analyze public.inv_recetas; analyze public.pos_ndf_tickets; analyze public.pos_ndf_ticket_lines; analyze public.inv_receta_pos;
  t0 := clock_timestamp(); s := pg_temp.salud(); t_s := extract(epoch from clock_timestamp() - t0) * 1000;
  t0 := clock_timestamp(); v := pg_temp.como('OW', format('public.recetario_version_guardar(%L, null, null, ''{"rinde_cantidad": 1, "rinde_unidad": "porcion"}'', (select jsonb_agg(jsonb_build_object(''subreceta_id'', r.id, ''cantidad'', 0.5, ''unidad'', ''porcion'')) from (select id from public.inv_recetas where nombre like ''P2 321 ficha%%'' and tipo = ''plato'' order by id limit 10) r))', pg_temp.k('A')));
  t_g := extract(epoch from clock_timestamp() - t0) * 1000;
  t0 := clock_timestamp(); v := pg_temp.como('OW', format('public.recetario_version_publicar(%L)', v#>>'{}')); t_p := extract(epoch from clock_timestamp() - t0) * 1000;
  -- un lote grande: las 82 fichas de plato (dos preparaciones cada una) y los 30 combos, una versión nueva de cada una
  t0 := clock_timestamp();
  for r in select q.id, jsonb_agg(jsonb_build_object('subreceta_id', l.subreceta_id, 'insumo_id', l.insumo_id, 'cantidad', l.cantidad * 1.1, 'unidad', l.unidad) order by l.orden) as lin
             from public.inv_recetas q join public.inv_receta_lineas l on l.version_id = public._recetario_vigente(q.id, null, pg_temp.h()) where q.nombre like 'P2 321 ficha%' and q.tipo = 'plato' group by q.id loop
    v := pg_temp.como('OW', format('public.recetario_version_publicar(public.recetario_version_guardar(%L, null, null, ''{"rinde_cantidad": 1, "rinde_unidad": "porcion"}'', %L::jsonb))', r.id, r.lin));
    if not pg_temp.ok(v) then raise exception 'P2 lote: %', v; end if;
  end loop;
  t_l := extract(epoch from clock_timestamp() - t0) * 1000;
  -- lo peor: una preparación del fondo, que va en varios platos y combos
  t0 := clock_timestamp(); perform public._recetario_arbol_problema('00000000-0000-4000-8322-000000000008', null); t_c := extract(epoch from clock_timestamp() - t0) * 1000;
  perform set_config('t321.p2', format('Salud %s ms · guardar un combo de 10 platos %s ms · publicarlo %s ms · mirar una preparación del fondo %s ms · publicar 112 fichas que llevan otras %s ms', round(t_s), round(t_g), round(t_p), round(t_c), round(t_l)), true);
  perform pg_temp.r('P2 menos de 2 000 ms Salud, guardar y publicar, y menos de 8 000 un lote de 112, con todo completo', greatest(t_s, t_g, t_p, t_c) < 2000 and t_l < 8000 and pg_temp.ok(v)
    and (s->'metrica'->>'con_costo_confiable')::numeric > 0.99 and pg_temp.distintos() is null, left(s->>'metrica', 200) || v::text || coalesce(pg_temp.distintos(), ''));
end $p2$;

do $fin$
declare v_ok int; v_n int; v_mal text; v_mut int; v_mm text; v_en int := 29; v_em int := 32;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok) into v_ok, v_n, v_mal from _r321;
  select count(*) filter (where cae), string_agg(mut, ' | ') filter (where cae is not true) into v_mut, v_mm from _m321;
  if v_ok < v_n or v_n <> v_en or v_mut <> v_em then
    raise exception '321-FALLAN: % de % (esperados %) · % · mutaciones que muerden % de % · % · P2 %', v_ok, v_n, v_en, v_mal, v_mut, v_em, v_mm, current_setting('t321.p2', true);
  end if;
  raise exception '321-OK: % de % · % mutaciones muerden · P2 %', v_ok, v_n, v_mut, current_setting('t321.p2', true);
end $fin$;
rollback;
