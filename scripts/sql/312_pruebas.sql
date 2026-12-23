-- 312_pruebas · Un plato que lleva otros platos (combos).
-- En UNA transacción descartada (una base local con la 307, o staging con el conector): aplica la 312, la vuelve atrás sin
-- combos (los cuerpos quedan como antes), la aplica de nuevo, corre los casos, cada MUTACIÓN (función rota a propósito en una
-- subtransacción que se deshace), mide P2 con el volumen de prod, comprueba que la vuelta atrás se frena con combos cargados
-- y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/312_pruebas.py.
-- Resultado: «312-OK …» o «312-FALLAN …». Todo ficticio, local p312a.
--
-- Fichas: R rollo (1 porción, publicado, alérgeno pescado) · B bandeja (rinde 4 porciones, publicada, alérgenos por confirmar) ·
-- D plato en borrador (1 porción) · S plato en borrador sin rinde · U plato en borrador que rinde 8 unidades · V reventa ·
-- X preparación (900 g) · N plato publicado con un ingrediente sin producto · C, C2… combos.
begin;
create temp table _antes312 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl, p.prosecdef as sd from pg_proc p
   where p.pronamespace = 'public'::regnamespace and (p.proname like '%recetario%' or p.proname like 'inv_receta%');
create temp table _tr312 on commit drop as
  select tgrelid::regclass::text as t, tgname::text as n from pg_trigger where not tgisinternal and tgrelid::regclass::text like '%inv_receta%';
-- @@312@@
-- @@312R@@
create temp table _r312 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m312 (mut text, cae boolean) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r312 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
select pg_temp.r('V01 vuelta atrás sin combos: mismas funciones (cuerpo, permisos) y disparadores que antes',
  not exists (select 1 from (select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl, p.prosecdef as sd from pg_proc p
                              where p.pronamespace = 'public'::regnamespace and (p.proname like '%recetario%' or p.proname like 'inv_receta%')) d
                full join _antes312 a on a.f = d.f where (a.h, a.sd) is distinct from (d.h, d.sd) or a.acl is distinct from d.acl)
  and (select count(*) from _tr312) = (select count(*) from pg_trigger where not tgisinternal and tgrelid::regclass::text like '%inv_receta%'));
-- @@312@@
select pg_temp.r('V02 las siete editadas conservan permisos y «security definer»; las nuevas no las ejecuta nadie de afuera',
  not exists (select 1 from _antes312 a join pg_proc p on p.oid = to_regprocedure(a.f) where p.proacl::text is distinct from a.acl or p.prosecdef <> a.sd)
  and not exists (select 1 from unnest(array['public._recetario_plato_porciones(uuid,text)', 'public._recetario_plato_error(uuid,uuid,text,numeric,text)',
        'public._recetario_linea_plato()', 'public._recetario_publica_plato()', 'public._recetario_tipo_plato()']) f
      where has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute')));

create temp table _k312 (k text primary key, id uuid not null) on commit drop;
insert into _k312 (k, id) select x, ('00000000-0000-4000-8312-' || lpad(n::text, 12, '0'))::uuid
  from unnest(array['OW', 'MA', 'JC', 'EJ', 'PG', 'IG', 'IS', 'IX', 'R', 'B', 'D', 'S', 'U', 'V', 'X', 'N', 'C', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'Z',
    'K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'Y', 'T', 'W', 'Q1', 'Q2', 'Q3', 'L1', 'L2', 'E1']) with ordinality u(x, n);
grant select on _k312 to authenticated, anon;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k312 where k = p_k $f$;
insert into public.locations (id, name) values ('p312a', 'Local Ficticio A') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k312 where k in ('OW', 'MA', 'JC');
insert into public.profiles (id, full_name, role, is_active) select id, 'Ficticio ' || k, 'runner'::public.user_role, true from _k312 where k in ('OW', 'MA', 'JC')
on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('MA', 'manager'), ('JC', 'cocina')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k312 where k in ('OW', 'MA', 'JC'));
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p312a', true), (pg_temp.k('JC'), 'p312a', true);
insert into public.employees (id, full_name, role, is_active, location_id, profile_id)
values (pg_temp.k('EJ'), 'Celia Ficticia', 'cocina', true, 'p312a', pg_temp.k('JC'));
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values (pg_temp.k('EJ'), 'p312a', 'cocina', true, pg_temp.k('OW'));
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, costo_manual, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
values (pg_temp.k('PG'), 'p312a', 'Producto Ficticio 312', 'paquete', 'cocina', 'alimentos', 'alimentos', true, 5.5, pg_temp.k('OW'), 'owner', 'g', 1000, 'manual');
insert into public.inv_receta_insumos (id, nombre, unidad_base, alergenos) values
  (pg_temp.k('IG'), 'Ingrediente Ficticio IG 312', 'g', '{}'), (pg_temp.k('IS'), 'Ingrediente Ficticio IS 312', 'g', '{pescado}'),
  (pg_temp.k('IX'), 'Ingrediente Ficticio IX 312', 'g', '{}');
insert into public.inv_recetas (id, nombre, area, tipo)
select pg_temp.k(k), 'Ficha Ficticia ' || k || ' 312', 'cocina', case k when 'V' then 'reventa' when 'X' then 'preparacion' else 'plato' end
  from unnest(array['R', 'B', 'D', 'S', 'U', 'V', 'X', 'N', 'C', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'Z', 'K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'Y', 'T', 'W']) k;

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
-- líneas: 'R 1 porcion, IG 20 g' → la forma de la 246
create function pg_temp.lineas(p text) returns jsonb language sql stable as $f$
  select coalesce(jsonb_agg(jsonb_build_object(case when split_part(btrim(x), ' ', 1) in ('IG', 'IS', 'IX') then 'insumo_id' else 'subreceta_id' end,
           pg_temp.k(split_part(btrim(x), ' ', 1)), 'cantidad', nullif(split_part(btrim(x), ' ', 2), '-')::numeric, 'unidad', split_part(btrim(x), ' ', 3)) order by n), '[]')
    from unnest(string_to_array(p, ',')) with ordinality u(x, n) $f$;
create function pg_temp.guardar(p_ficha text, p_lineas text, p_rinde text default '1 porcion', p_ale text default null) returns jsonb language sql as $f$
  select pg_temp.como('OW', format('public.recetario_version_guardar(%L, null, null, %L::jsonb, %L::jsonb)', pg_temp.k(p_ficha),
    jsonb_build_object('rinde_cantidad', split_part(p_rinde, ' ', 1), 'rinde_unidad', split_part(p_rinde, ' ', 2),
                       'alergenos', case when p_ale is not null then to_jsonb(string_to_array(nullif(p_ale, '-'), ',')) end)
      || case when p_ale = '-' then '{"alergenos": []}'::jsonb else '{}'::jsonb end || case when p_rinde = '' then '{"rinde_cantidad": null, "rinde_unidad": null}'::jsonb else '{}'::jsonb end,
    pg_temp.lineas(p_lineas))) $f$;
create function pg_temp.publicar(p_ficha text) returns jsonb language sql as $f$
  select pg_temp.como('OW', format('public.recetario_version_publicar(%L, null)', (select v.id from public.inv_receta_versiones v
    where v.receta_id = pg_temp.k(p_ficha) and v.estado = 'borrador' and v.creado_por = pg_temp.k('OW')))) $f$;
create function pg_temp.hacer(p_ficha text, p_lineas text, p_rinde text default '1 porcion', p_ale text default null) returns jsonb language plpgsql as $f$
declare v jsonb := pg_temp.guardar(p_ficha, p_lineas, p_rinde, p_ale);
begin if v ? 'error' then return v; end if; return pg_temp.publicar(p_ficha); end $f$;
create function pg_temp.no(p jsonb, p_texto text) returns boolean language sql as $f$ select coalesce(p->>'error' like '22023:%' || p_texto || '%', false) $f$;
create function pg_temp.salud() returns jsonb language sql as $f$ select pg_temp.como('MA', 'public.inv_recetas_salud(''p312a'', 30)') $f$;
create function pg_temp.confiable() returns numeric language sql as $f$ select (pg_temp.salud()->'metrica'->>'con_costo_confiable')::numeric $f$;

-- ── la siembra: componentes, vínculos y ventas (CC 50 %, CD 20 %, CN 20 %, CZ 10 %) ──
do $siembra$
declare v jsonb;
begin
  foreach v in array array[pg_temp.hacer('X', 'IG 900 g', '900 g'), pg_temp.hacer('R', 'IS 100 g, X 90 g', '1 porcion', 'pescado'), pg_temp.hacer('B', 'IG 400 g', '4 porcion'),
      pg_temp.hacer('N', 'IX 10 g'), pg_temp.guardar('D', 'IG 50 g'), pg_temp.guardar('S', 'IG 50 g', ''), pg_temp.guardar('U', 'IG 50 g', '8 ud'), pg_temp.hacer('V', 'IG 1 g', '')] loop
    if v ? 'error' then raise exception 'siembra: %', v; end if;
  end loop;
end $siembra$;
insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values (pg_temp.k('L1'), 'p312a', 'venta', pg_temp.k('OW')), (pg_temp.k('L2'), 'p312a', 'ingredientes', pg_temp.k('OW'));
insert into public.inv_insumo_producto (location_id, insumo_id, destino, producto_id, insumo_base, producto_base, lote_id, creado_por)
select 'p312a', pg_temp.k(k), 'producto', pg_temp.k('PG'), 'g', 'g', pg_temp.k('L2'), pg_temp.k('OW') from unnest(array['IG', 'IS']) k;
insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta)
select 'p312a', c, 'VENTA FICTICIA ' || c, 1, current_date - 60, current_date from unnest(array['CC', 'CD', 'CN', 'CZ']) c;
insert into public.inv_receta_pos (location_id, pos_codigo, destino, receta_id, lote_id, creado_por)
select 'p312a', c, 'receta', pg_temp.k(f), pg_temp.k('L1'), pg_temp.k('OW') from (values ('CC', 'C'), ('CD', 'C2'), ('CN', 'C3'), ('CZ', 'C4')) v(c, f);
insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
values (pg_temp.k('T'), 'p312a', 'F312-1', now() - interval '3 days', 'C', 'salon', 'sistema', false, 'ok');
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia)
select pg_temp.k('T'), c, 'VENTA FICTICIA ' || c, 1, m, 1 from (values ('CC', 500), ('CD', 200), ('CN', 200), ('CZ', 100)) v(c, m);

-- ── los chequeos que usan los casos y las mutaciones (devuelven true si está bien; no dejan nada: corren en subtransacción) ──
create function pg_temp.q_combo() returns boolean language plpgsql as $f$   -- una porción y media se guardan tal cual y el combo cuenta como completo
begin
  if pg_temp.hacer('C', 'R 1 porcion, B 0.5 porcion, IG 20 g')->>'resultado' is distinct from 'publicada' then return false; end if;
  return (select array_agg(l.cantidad || ' ' || l.unidad order by l.orden) from public.inv_receta_lineas l join public.inv_receta_versiones v on v.id = l.version_id
           where v.receta_id = pg_temp.k('C') and v.estado = 'publicada') = array['1 porcion', '0.5 porcion', '20 g']
     and pg_temp.confiable() = 0.5;
end $f$;
create function pg_temp.q_sin_publicar() returns boolean language plpgsql as $f$   -- componente en borrador: se publica y queda incompleto, y Salud dice cuál falta
declare s jsonb;
begin
  if pg_temp.hacer('C2', 'R 1 porcion, D 1 porcion')->>'resultado' is distinct from 'publicada' then return false; end if;
  s := pg_temp.salud();
  return (s->'metrica'->>'con_ficha_publicada')::numeric = 0.2 and (s->'metrica'->>'con_costo_confiable')::numeric = 0
     and exists (select 1 from jsonb_array_elements(s->'grupos'->'fichas_con_el_jefe'->'items') x where x->>'receta_id' = pg_temp.k('D')::text and (x->>'frena')::numeric = 0.2);
end $f$;
create function pg_temp.q_incompleto() returns boolean language plpgsql as $f$   -- componente publicado al que le falta un producto
declare s jsonb;
begin
  if pg_temp.hacer('C3', 'R 1 porcion, N 2 porcion')->>'resultado' is distinct from 'publicada' then return false; end if;
  s := pg_temp.salud();
  return (s->'metrica'->>'con_costo_confiable')::numeric = 0
     and exists (select 1 from jsonb_array_elements(s->'grupos'->'ingredientes_sin_producto'->'items') x where x->>'insumo_id' = pg_temp.k('IX')::text and (x->>'frena')::numeric = 0.2);
end $f$;
create function pg_temp.q_unidades() returns boolean language plpgsql as $f$   -- al deshacer una versión vuelve a valer una que rinde 8 unidades: incompleto
declare v jsonb; s jsonb;
begin
  v := pg_temp.hacer('Z', 'IG 80 g', '8 ud'); if v ? 'error' then return false; end if;
  v := pg_temp.hacer('Z', 'IG 80 g', '8 porcion'); if v ? 'error' then return false; end if;
  if pg_temp.hacer('C4', 'Z 1 porcion')->>'resultado' is distinct from 'publicada' or pg_temp.confiable() <> 0.1 then return false; end if;
  insert into public.inv_receta_retiros (version_id, motivo, lote_id, hecho_por) values ((v->>'version_id')::uuid, 'deshacer', pg_temp.k('L1'), pg_temp.k('OW'));
  s := pg_temp.salud();
  return (s->'metrica'->>'con_costo_confiable')::numeric = 0
     and exists (select 1 from jsonb_array_elements(s->'grupos'->'datos_que_faltan'->'items') x where x->>'tipo' = 'preparacion_sin_rinde' and x->>'receta_id' = pg_temp.k('Z')::text);
end $f$;
create function pg_temp.q_ciclo() returns boolean language plpgsql as $f$
begin
  return pg_temp.hacer('C5', 'R 1 porcion')->>'resultado' = 'publicada' and pg_temp.hacer('C6', 'C5 1 porcion')->>'resultado' = 'publicada'
     and pg_temp.no(pg_temp.guardar('C5', 'C6 1 porcion'), 'ciclo') and pg_temp.no(pg_temp.guardar('C5', 'C5 1 porcion'), 'ciclo');
end $f$;
create function pg_temp.q_ciclo_borradores() returns boolean language plpgsql as $f$   -- dos borradores que se llevan entre sí: el segundo no se publica
begin
  if pg_temp.guardar('C7', 'IG 1 g') ? 'error' or pg_temp.guardar('C8', 'C7 1 porcion') ? 'error' or pg_temp.guardar('C7', 'C8 1 porcion') ? 'error' then return false; end if;
  return pg_temp.publicar('C7')->>'resultado' = 'publicada' and pg_temp.no(pg_temp.publicar('C8'), 'ciclo');
end $f$;
create function pg_temp.q_fondo() returns boolean language plpgsql as $f$   -- K1→K2→K3→K4→K5 son 4 niveles: ni uno más arriba, ni uno más abajo
begin
  if pg_temp.hacer('K5', 'IG 1 g') ? 'error' or pg_temp.hacer('K4', 'K5 1 porcion') ? 'error' or pg_temp.hacer('K3', 'K4 1 porcion') ? 'error'
     or pg_temp.hacer('K2', 'K3 1 porcion') ? 'error' or pg_temp.hacer('K1', 'K2 1 porcion') ? 'error' then return false; end if;
  return pg_temp.no(pg_temp.guardar('K6', 'K1 1 porcion'), 'profundidad') and pg_temp.no(pg_temp.guardar('K5', 'D 1 porcion'), 'profundidad')
     and not (pg_temp.guardar('K5', 'IG 2 g') ? 'error') and not (pg_temp.guardar('K4', 'D 1 porcion') ? 'error');
end $f$;
create function pg_temp.q_linea() returns boolean language sql as $f$   -- qué no se acepta en la línea
  select pg_temp.no(pg_temp.guardar('Y', 'S 1 porcion'), 'cuántas porciones rinde') and pg_temp.no(pg_temp.guardar('Y', 'U 1 porcion'), 'cuántas porciones rinde')
     and pg_temp.no(pg_temp.guardar('Y', 'W 1 porcion'), 'cuántas porciones rinde') $f$;
create function pg_temp.q_unidad_linea() returns boolean language sql as $f$
  select pg_temp.no(pg_temp.guardar('Y', 'R 1 ud'), 'en porciones') and pg_temp.no(pg_temp.guardar('Y', 'R 100 g'), 'en porciones') and pg_temp.no(pg_temp.guardar('Y', 'R - a_gusto'), 'en porciones') $f$;
create function pg_temp.q_tope() returns boolean language sql as $f$
  select pg_temp.no(pg_temp.guardar('Y', 'R 101 porcion'), 'de más de 0 a 100') and not (pg_temp.guardar('Y', 'R 100 porcion') ? 'error') $f$;
create function pg_temp.q_tipos() returns boolean language sql as $f$
  select pg_temp.guardar('Y', 'V 1 porcion') ? 'error' and pg_temp.no(pg_temp.guardar('X', 'B 1 porcion', '900 g'), 'solo lo puede llevar otro plato') $f$;
create function pg_temp.q_directo() returns boolean language plpgsql as $f$   -- la regla vale también sin pasar por las funciones (un script)
declare v uuid := (pg_temp.guardar('Y', 'IG 1 g')#>>'{}')::uuid;
begin
  begin
    insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad) values (v, 9, pg_temp.k('S'), 1, 'porcion');
    return false;
  exception when sqlstate '22023' then null; end;
  insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad) values (v, 9, pg_temp.k('R'), 0.25, 'porcion');
  return true;
end $f$;
create function pg_temp.q_rinde_despues() returns boolean language plpgsql as $f$   -- el componente deja de rendir en porciones: antes y después de publicar el combo
begin
  if pg_temp.guardar('Y', 'D 1 porcion') ? 'error' or pg_temp.guardar('D', 'IG 50 g', '8 ud') ? 'error' then return false; end if;
  if not pg_temp.no(pg_temp.publicar('Y'), 'no dice cuántas porciones rinde') then return false; end if;
  if pg_temp.guardar('D', 'IG 50 g', '2 porcion') ? 'error' or pg_temp.publicar('Y') ? 'error' then return false; end if;
  if pg_temp.guardar('D', 'IG 50 g', '8 ud') ? 'error' or not pg_temp.no(pg_temp.publicar('D'), 'tiene que rendir en porciones') then return false; end if;
  if pg_temp.guardar('D', 'IG 50 g', '') ? 'error' or not pg_temp.no(pg_temp.publicar('D'), 'tiene que rendir en porciones') then return false; end if;
  return not (pg_temp.guardar('D', 'IG 50 g', '3 porcion') ? 'error') and pg_temp.publicar('D')->>'resultado' = 'publicada';
end $f$;
create function pg_temp.q_alergenos() returns boolean language plpgsql as $f$   -- los del componente se derivan; sin publicar o sin confirmar, no se declara
begin
  return pg_temp.no(pg_temp.hacer('Y', 'R 0.5 porcion', '1 porcion', '-'), 'pescado')
     and pg_temp.hacer('Y', 'R 0.5 porcion', '1 porcion', 'pescado')->>'resultado' = 'publicada'
     and pg_temp.no(pg_temp.hacer('W', 'Y 1 porcion', '1 porcion', '-'), 'pescado');
end $f$;
create function pg_temp.q_alergenos_sin_confirmar() returns boolean language sql as $f$
  select pg_temp.no(pg_temp.hacer('Y', 'B 1 porcion', '1 porcion', '-'), 'falta publicar y confirmar') and pg_temp.no(pg_temp.hacer('W', 'D 1 porcion', '1 porcion', '-'), 'falta publicar y confirmar')
     and pg_temp.hacer('C5', 'B 1 porcion')->>'resultado' = 'publicada' $f$;
create function pg_temp.tipo(p_ficha text, p_tipo text) returns jsonb language sql as $f$
  select pg_temp.como('OW', format('public.recetario_receta_guardar(%L, %L, ''cocina'', %L)', pg_temp.k(p_ficha), 'Ficha Ficticia ' || p_ficha || ' 312', p_tipo)) $f$;
create function pg_temp.q_tipo_cambia() returns boolean language plpgsql as $f$
begin
  if pg_temp.guardar('Y', 'D 1 porcion') ? 'error' then return false; end if;
  return pg_temp.no(pg_temp.tipo('D', 'preparacion'), 'no cambia de tipo') and pg_temp.no(pg_temp.tipo('Y', 'preparacion'), 'no cambia de tipo') and not (pg_temp.tipo('W', 'preparacion') ? 'error');
end $f$;
-- la revisión del jefe
create function pg_temp.jefe(p_ficha text, p_id text, p_lineas text) returns jsonb language sql as $f$
  select pg_temp.como('JC', format('public.recetario_jefe_guardar(null, ''cocina'', null, %L, %L, ''asi_lo_hacemos'', %L::jsonb, null, ''p312a'')', pg_temp.k(p_id), pg_temp.k(p_ficha),
    jsonb_build_object('lineas', pg_temp.lineas(p_lineas), 'rinde', jsonb_build_object('cantidad', 1, 'unidad', 'porcion'), 'dudas', '[]'::jsonb))) $f$;
create function pg_temp.fichas() returns jsonb language sql as $f$ select pg_temp.como('JC', 'public.recetario_jefe_fichas(null, ''cocina'', null, ''p312a'')') $f$;
create function pg_temp.q_jefe() returns boolean language plpgsql as $f$   -- la elige, la envía y el dueño la publica: la media porción llega entera
declare v jsonb; l jsonb;
begin
  if (pg_temp.jefe('Y', 'Q1', 'R 1 porcion, D 0.5 porcion')->>'ok')::boolean is not true then return false; end if;
  select x->'revision'->'contenido'->'lineas' into l from jsonb_array_elements(pg_temp.fichas()->'fichas') x where x->>'id' = pg_temp.k('Y')::text;
  if l->1->>'subreceta_tipo' is distinct from 'plato' or (l->1->>'cantidad')::numeric <> 0.5 or (l->1->>'sub_publicada')::boolean then return false; end if;
  if (pg_temp.como('JC', format('public.recetario_jefe_enviar(null, ''cocina'', null, %L, ''p312a'')', pg_temp.k('Q1')))->>'ok')::boolean is not true then return false; end if;
  v := pg_temp.como('OW', 'public.recetario_propuestas(''p312a'')');
  if not exists (select 1 from jsonb_array_elements(v->'propuestas') p, jsonb_array_elements(p->'avisos') a where p->>'id' = pg_temp.k('Q1')::text and a->>'tipo' = 'sub_sin_publicar') then return false; end if;
  v := pg_temp.como('OW', format('public.recetario_propuestas_publicar(%L, ''p312a'', array[%L]::uuid[])', gen_random_uuid(), pg_temp.k('Q1')));
  return v->'filas'->0->>'resultado' = 'publicada'
     and (select array_agg(n.cantidad || ' ' || n.unidad order by n.orden) from public.inv_receta_lineas n where n.version_id = (v->'filas'->0->>'version')::uuid) = array['1 porcion', '0.5 porcion'];
end $f$;
create function pg_temp.q_jefe_no() returns boolean language sql as $f$
  select pg_temp.no(pg_temp.jefe('Y', 'Q2', 'R 1 ud'), 'en porciones') and pg_temp.no(pg_temp.jefe('Y', 'Q2', 'S 1 porcion'), 'cuántas porciones rinde')
     and pg_temp.no(pg_temp.jefe('Y', 'Q2', 'Y 1 porcion'), '') and pg_temp.no(pg_temp.jefe('X', 'Q3', 'B 1 porcion'), 'solo lo puede llevar otro plato') $f$;
create function pg_temp.q_platos() returns boolean language plpgsql as $f$   -- la lista para elegir: solo platos, con sus porciones; sin plata
declare p jsonb := pg_temp.fichas()->'platos';
begin
  return (select count(*) from jsonb_array_elements(p) x where x->>'id' in (pg_temp.k('X')::text, pg_temp.k('V')::text)) = 0
     and (select x from jsonb_array_elements(p) x where x->>'id' = pg_temp.k('B')::text) @> '{"porciones": 4, "publicada": true}'
     and (select x from jsonb_array_elements(p) x where x->>'id' = pg_temp.k('S')::text) @> '{"porciones": null, "publicada": false}'
     and (select x from jsonb_array_elements(p) x where x->>'id' = pg_temp.k('U')::text)->'porciones' = 'null'
     and not exists (select 1 from jsonb_array_elements(p) x, jsonb_object_keys(x) c where c not in ('id', 'nombre', 'area', 'publicada', 'porciones'));
end $f$;
create function pg_temp.q_prep() returns boolean language sql as $f$   -- lo de siempre: una preparación en otra medida se guarda igual, y la usa cualquiera
  select not (pg_temp.guardar('Y', 'X 2 ud, X - a_gusto, IG 5 g') ? 'error') and pg_temp.hacer('W', 'X 50 g')->>'resultado' = 'publicada' $f$;
create function pg_temp.q_importador() returns boolean language plpgsql as $f$   -- una ficha de Drive que nombra otro plato: la línea queda afuera, con su duda, y no rompe
declare v jsonb; f jsonb := '{"area":"cocina","carpeta":"completas","estado":"completa","estado_fuente":"completa","alergenos_revisados":false,"dudas":[],"cabecera":{"rinde_cantidad":1,"rinde_unidad":"porcion"}}';
begin
  v := pg_temp.como('OW', format('public.recetario_importar_lote(%L::jsonb)', jsonb_build_object('formato', 'satori-fichas-2027/v1', 'glosario', jsonb_build_array(jsonb_build_object('nombre', 'Ingrediente Ficticio IG 312', 'unidad_base', 'g')),
    'fichas', jsonb_build_array(
      f || jsonb_build_object('id_origen', 'p312-a', 'nombre', 'Importada Ficticia A 312', 'tipo', 'plato', 'lineas', jsonb_build_array(jsonb_build_object('orden', 0, 'valida', true, 'insumo', 'Ingrediente Ficticio IG 312', 'cantidad', 5, 'unidad', 'g'))),
      f || jsonb_build_object('id_origen', 'p312-b', 'nombre', 'Importada Ficticia B 312', 'tipo', 'plato', 'lineas', jsonb_build_array(jsonb_build_object('orden', 0, 'valida', true, 'sub', 'p312-a', 'cantidad', 1, 'unidad', 'porcion')))))));
  return not (v ? 'error') and exists (select 1 from public.inv_receta_importacion i, jsonb_array_elements(i.dudas) d where i.id_origen = 'p312-b' and d->>'tipo' = 'subreceta_sin_ficha' and i.estado = 'por_completar')
     and not exists (select 1 from public.inv_receta_importacion where id_origen like 'p312-%' and resultado = 'error');
end $f$;
create function pg_temp.q_freno() returns boolean language plpgsql as $f$   -- la vuelta atrás se frena con un combo en borrador y con una revisión sin resolver
declare v_a boolean := false; v_b boolean := false; v_sql text := $freno$@@FRENO@@$freno$;
begin
  begin
    if pg_temp.guardar('Y', 'R 1 porcion') ? 'error' then return false; end if;
    begin execute v_sql; exception when others then v_a := sqlerrm like '312: ya hay combos cargados (1 versiones y 0%'; end;
    raise exception 'deshacer';
  exception when others then if sqlerrm <> 'deshacer' then raise; end if; end;
  begin
    if pg_temp.jefe('Y', 'Q1', 'R 1 porcion') ? 'error' then return false; end if;
    begin execute v_sql; exception when others then v_b := sqlerrm like '312: ya hay combos cargados (0 versiones y 1%'; end;
    raise exception 'deshacer';
  exception when others then if sqlerrm <> 'deshacer' then raise; end if; end;
  execute v_sql;      -- sin combos no se frena
  return v_a and v_b;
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
    ('q_combo', 'C01 combo: porción entera, media y lo propio se guardan tal cual, se publica y cuenta como completo'),
    ('q_sin_publicar', 'C02 componente sin publicar: el combo se publica y queda incompleto; Salud dice cuál frena'),
    ('q_incompleto', 'C03 componente con un ingrediente sin producto: el combo queda incompleto'),
    ('q_unidades', 'C04 si vuelve a valer un componente que rinde 8 «unidades», el combo queda incompleto (no 1 de 8)'),
    ('q_ciclo', 'C05 ciclo entre platos y un plato que se lleva a sí mismo: rechazados'),
    ('q_ciclo_borradores', 'C06 dos borradores que se llevan entre sí: el segundo no se publica'),
    ('q_fondo', 'C07 cuatro niveles como máximo, agregando por arriba o por abajo'),
    ('q_linea', 'C08 un plato sin rinde, que rinde en unidades o sin escribir no se puede usar'),
    ('q_unidad_linea', 'C09 la cantidad de un plato va solo en porciones'),
    ('q_tope', 'C10 hasta 100 porciones'),
    ('q_tipos', 'C11 ni una reventa como componente, ni un plato dentro de una preparación'),
    ('q_directo', 'C12 la regla vale también para un insert directo'),
    ('q_rinde_despues', 'C13 si el componente deja de rendir en porciones, no se publica (ni el combo, ni el componente)'),
    ('q_alergenos', 'C14 los alérgenos del componente suben al combo, también a dos niveles'),
    ('q_alergenos_sin_confirmar', 'C15 no se declaran alérgenos con un componente sin publicar o sin confirmar; por confirmar, sí se publica'),
    ('q_tipo_cambia', 'C16 un plato que está en otro o lleva otro no cambia de tipo'),
    ('q_jefe', 'C17 el jefe lo elige y lo envía; el dueño ve el aviso y lo publica con la media porción'),
    ('q_jefe_no', 'C18 el jefe no puede mandar otra unidad, un plato sin rinde, a sí mismo ni un plato en una preparación'),
    ('q_platos', 'C19 la lista de platos para elegir: porciones o vacío, sin plata'),
    ('q_prep', 'C20 las preparaciones siguen igual'),
    ('q_importador', 'C21 el importador deja afuera la línea que nombra otro plato y no falla'),
    ('q_freno', 'C22 la vuelta atrás se frena con un combo cargado o una revisión sin resolver')) x(q, caso) loop
    begin v := pg_temp.sin_rastro(c.q); v_e := null; exception when others then v := false; v_e := left(sqlstate || ': ' || sqlerrm, 200); end;
    perform pg_temp.r(c.caso, v, v_e);
  end loop;
end $casos$;

-- ── mutaciones: cada regla, sacada a propósito, tiene que hacer caer su caso ──
create temp table _mut312 (mut text, fn text, de text, a text, q text) on commit drop;
insert into _mut312 values
 ('m01 ciclo sin mirar', 'public._recetario_arbol_error(uuid,text,uuid[])', 'when bool_or(ciclo) then ''ciclo''', 'when false then ''ciclo''', 'q_ciclo'),
 ('m02 ciclo sin mirar al publicar', 'public._recetario_arbol_error(uuid,text,uuid[])', 'when bool_or(ciclo) then ''ciclo''', 'when false then ''ciclo''', 'q_ciclo_borradores'),
 ('m03 la profundidad de arriba no cuenta', 'public._recetario_arbol_error(uuid,text,uuid[])', 'select a.padre, 1, array[p_receta, a.padre] from aristas a where a.hijo = p_receta', 'select a.padre, 1, array[p_receta, a.padre] from aristas a where false and a.hijo = p_receta', 'q_fondo'),
 ('m04 media porción se redondea', 'public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)', '(x->>''cantidad'')::numeric,', 'ceil((x->>''cantidad'')::numeric),', 'q_combo'),
 ('m05 el jefe pierde la media porción', 'public._recetario_contenido_normalizar(uuid,jsonb)', 'then (x->>''cantidad'')::numeric end;', 'then ceil((x->>''cantidad'')::numeric) end;', 'q_jefe'),
 ('m06 un plato no se puede llevar (como antes)', 'public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)', 'r.tipo not in (''preparacion'', ''plato'')', 'r.tipo not in (''preparacion'')', 'q_combo'),
 ('m07 Salud no mira el componente sin publicar', 'public.inv_recetas_salud(text,integer)', 'from nodos n where n.ver is null', 'from nodos n where false', 'q_sin_publicar'),
 ('m08 Salud no baja a los componentes', 'public.inv_recetas_salud(text,integer)', 'where l.subreceta_id is not null and a.nivel < 4', 'where false and l.subreceta_id is not null and a.nivel < 4', 'q_incompleto'),
 ('m09 Salud: 8 unidades como 8 porciones', 'public.inv_recetas_salud(text,integer)', 'sv.rinde_unidad <> ''porcion''', 'false', 'q_unidades'),
 ('m10 sin mirar el rinde del componente', 'public._recetario_plato_error(uuid,uuid,text,numeric,text)', 'when public._recetario_plato_porciones(p_sub, p_local) is null', 'when false', 'q_linea'),
 ('m11 rinde en cualquier unidad', 'public._recetario_plato_porciones(uuid,text)', 'case when v.rinde_unidad = ''porcion'' then v.rinde_cantidad end', 'v.rinde_cantidad', 'q_linea'),
 ('m12 la línea en cualquier unidad', 'public._recetario_plato_error(uuid,uuid,text,numeric,text)', 'when p_unidad is distinct from ''porcion''', 'when false', 'q_unidad_linea'),
 ('m13 sin tope de porciones', 'public._recetario_plato_error(uuid,uuid,text,numeric,text)', 'or p_cantidad > 100', '', 'q_tope'),
 ('m14 un plato dentro de una preparación', 'public._recetario_plato_error(uuid,uuid,text,numeric,text)', 'when v_padre is distinct from ''plato''', 'when false', 'q_tipos'),
 ('m15 sin disparador de línea', 'public._recetario_linea_plato()', 'if new.subreceta_id is null then', 'if true then', 'q_directo'),
 ('m16 el combo se publica con un componente sin porciones', 'public._recetario_publica_plato()', 'and public._recetario_plato_porciones(r.id, new.location_id) is null', 'and false', 'q_rinde_despues'),
 ('m17 el componente cambia de rinde estando en un combo', 'public._recetario_publica_plato()', 'if new.rinde_unidad is distinct from ''porcion'' or new.rinde_cantidad is null then', 'if false then', 'q_rinde_despues'),
 ('m18 alérgenos: solo los propios', 'public._recetario_alergenos_derivados(uuid)', 'where l.subreceta_id is not null and vs.nivel < 5', 'where false and l.subreceta_id is not null and vs.nivel < 5', 'q_alergenos'),
 ('m19 alérgenos declarados sin confirmar los del componente', 'public._recetario_publica_plato()', 'if new.alergenos is not null then', 'if false then', 'q_alergenos_sin_confirmar'),
 ('m20 cambia de tipo estando en otro', 'public._recetario_tipo_plato()', 'old.tipo = ''plato'' and new.tipo <> ''plato''', 'false', 'q_tipo_cambia'),
 ('m21 el jefe manda cualquier cosa', 'public._recetario_contenido_normalizar(uuid,jsonb)', 'v_nom := public._recetario_plato_error(p_receta, (x->>''subreceta_id'')::uuid, v_u, v_cant, null);', 'v_nom := null;', 'q_jefe_no'),
 ('m22 la revisión no dice que es un plato', 'public._recetario_contenido_json(jsonb)', '''subreceta_tipo'', s.tipo,', '', 'q_jefe'),
 ('m23 la lista trae también preparaciones', 'public.recetario_jefe_fichas(text,text,uuid,text)', 'where p.tipo = ''plato'' and p.activa', 'where p.activa', 'q_platos');
do $mut$
declare m record; v_def text; v boolean; v_e text;
begin
  for m in select * from _mut312 order by mut loop
    v := null; v_e := '';
    begin
      v_def := pg_get_functiondef(m.fn::regprocedure);
      if (length(v_def) - length(replace(v_def, m.de, ''))) / length(m.de) <> 1 then raise exception 'el ancla no está una sola vez'; end if;
      execute replace(v_def, m.de, m.a);
      begin v := pg_temp.sin_rastro(m.q); exception when others then v := false; end;
      raise exception using errcode = 'P0313', message = 'deshacer';
    exception when sqlstate 'P0313' then null; when others then v := true; v_e := ' (' || left(sqlerrm, 80) || ')'; end;
    insert into _m312 values (m.mut || v_e, not v);
  end loop;
end $mut$;

-- ── P2: volumen de prod (199 recetas: 82 platos, 91 preparaciones, 26 reventas; 833 líneas; 700 códigos) + 30 combos, todo publicado ──
do $p2$
declare i int; t0 timestamptz; t_f numeric; t_s numeric; t_g numeric; v jsonb; s jsonb; v_ver uuid; ow uuid := pg_temp.k('OW');
begin
  insert into public.inv_recetas (id, nombre, area, tipo) select ('00000000-0000-4000-8313-' || lpad(n::text, 12, '0'))::uuid, 'P2 312 ficha ' || n, 'cocina',
    case when n <= 91 then 'preparacion' when n <= 173 then 'plato' when n <= 199 then 'reventa' else 'plato' end from generate_series(1, 229) n;
  insert into public.inv_receta_versiones (id, receta_id, creado_por, rinde_cantidad, rinde_unidad)
  select ('00000000-0000-4000-8314-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-8313-' || lpad(n::text, 12, '0'))::uuid, ow, case when n <= 91 then 500 else 1 end, case when n <= 91 then 'g' else 'porcion' end from generate_series(1, 229) n;
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad)
  select ('00000000-0000-4000-8314-' || lpad(n::text, 12, '0'))::uuid, o, pg_temp.k(case when o % 2 = 0 then 'IG' else 'IS' end), 10 + o, 'g' from generate_series(1, 199) n cross join generate_series(0, 3) o where n <= 173 or o = 0;
  insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad)      -- cada plato lleva 2 preparaciones
  select ('00000000-0000-4000-8314-' || lpad(n::text, 12, '0'))::uuid, 10 + o, ('00000000-0000-4000-8313-' || lpad((1 + (n * 7 + o * 13) % 91)::text, 12, '0'))::uuid, 30, 'g' from generate_series(92, 173) n cross join generate_series(0, 1) o;
  insert into public.inv_receta_lineas (version_id, orden, subreceta_id, cantidad, unidad)      -- cada combo, 3 platos (uno, media)
  select ('00000000-0000-4000-8314-' || lpad(n::text, 12, '0'))::uuid, o, ('00000000-0000-4000-8313-' || lpad((92 + (n * 5 + o * 17) % 82)::text, 12, '0'))::uuid, case o when 0 then 1 else 0.5 end, 'porcion' from generate_series(200, 229) n cross join generate_series(0, 2) o;
  for i in 1 .. 229 loop update public.inv_receta_versiones w set estado = 'publicada', numero = 1, vigente_desde = now(), huella = 'x', publicado_por = ow, publicado_en = now() where w.id = ('00000000-0000-4000-8314-' || lpad(i::text, 12, '0'))::uuid; end loop;
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) select 'p312a', 'P2C' || n, 'P2 VENTA ' || n, 1, current_date - 60, current_date from generate_series(1, 700) n;
  insert into public.inv_receta_pos (location_id, pos_codigo, destino, receta_id, lote_id, creado_por) select 'p312a', 'P2C' || n, 'receta', ('00000000-0000-4000-8313-' || lpad((92 + n % 138)::text, 12, '0'))::uuid, pg_temp.k('L1'), ow from generate_series(1, 700) n;
  insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
  select ('00000000-0000-4000-8315-' || lpad(n::text, 12, '0'))::uuid, 'p312a', 'P312-' || n, now() - (1 + n % 28) * interval '1 day', 'C', 'salon', 'sistema', false, 'ok' from generate_series(1, 4000) n;
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia)
  select ('00000000-0000-4000-8315-' || lpad(n::text, 12, '0'))::uuid, 'P2C' || (1 + (n * 13 + g * 101) % 700), 'P2 VENTA', 1, 4000 + g * 500, 1 from generate_series(1, 4000) n cross join generate_series(1, 4) g;
  analyze public.inv_receta_lineas; analyze public.inv_receta_versiones; analyze public.inv_recetas; analyze public.pos_ndf_tickets; analyze public.pos_ndf_ticket_lines; analyze public.inv_receta_pos;
  t0 := clock_timestamp(); v := pg_temp.fichas(); t_f := extract(epoch from clock_timestamp() - t0) * 1000;
  t0 := clock_timestamp(); s := pg_temp.salud(); t_s := extract(epoch from clock_timestamp() - t0) * 1000;
  t0 := clock_timestamp();
  v_ver := (pg_temp.como('OW', format('public.recetario_version_guardar(%L, null, null, ''{"rinde_cantidad": 1, "rinde_unidad": "porcion"}'', (select jsonb_agg(jsonb_build_object(''subreceta_id'', r.id, ''cantidad'', 0.5, ''unidad'', ''porcion'')) from (select id from public.inv_recetas where nombre like ''P2 312 ficha%%'' and tipo = ''plato'' and id <> %L order by id limit 10) r))', pg_temp.k('Y'), pg_temp.k('Y')))#>>'{}')::uuid;
  t_g := extract(epoch from clock_timestamp() - t0) * 1000;
  perform set_config('t312.p2', format('fichas %s ms · salud %s ms · guardar un combo de 10 platos %s ms', round(t_f), round(t_s), round(t_g)), true);
  perform pg_temp.r('P2 menos de 2 000 ms la lista del jefe, Salud y guardar, con todo completo', greatest(t_f, t_s, t_g) < 2000 and v_ver is not null
    and jsonb_array_length(v->'platos') >= 112 and (s->'metrica'->>'con_costo_confiable')::numeric > 0.99, left(s->>'metrica', 200) || coalesce(v_ver::text, 'no guardó'));
end $p2$;

do $fin$
declare v_ok int; v_n int; v_mal text; v_mut int; v_mm text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok) into v_ok, v_n, v_mal from _r312;
  select count(*) filter (where cae), string_agg(mut, ' | ') filter (where cae is not true) into v_mut, v_mm from _m312;
  if v_ok < v_n or v_n <> 25 or v_mut <> 23 then
    raise exception '312-FALLAN: % de % (esperados 25) · % · mutaciones que muerden % de 23 · % · P2 %', v_ok, v_n, v_mal, v_mut, v_mm, current_setting('t312.p2', true);
  end if;
  raise exception '312-OK: % de % · % mutaciones muerden · P2 %', v_ok, v_n, v_mut, current_setting('t312.p2', true);
end $fin$;
rollback;
