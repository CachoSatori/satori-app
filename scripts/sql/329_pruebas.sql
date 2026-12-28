-- 329_pruebas · Ninguna ficha publicada sin lo que lleva: publicar, publicar en lote, deshacer e importar.
-- En UNA transacción descartada (una base local con la 321): aplica la 329, la vuelve atrás (todo queda como antes), la aplica de nuevo,
-- corre los casos, cada MUTACIÓN (función rota a propósito en una subtransacción que se deshace) y P2, y termina en un error que descarta
-- todo. Nunca prod. Se arma con scripts/sql/329_pruebas.py. Dos sesiones a la vez: scripts/sql/329_concurrencia.py.
-- Todo ficticio, local p329a. Fichas: P Q S X preparaciones (rinden 100 g) · A B C platos · R reventa.
begin;
create function pg_temp.foto() returns table (f text, h text) language sql as $f$
  select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') || coalesce(obj_description(p.oid, 'pg_proc'), '')
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and (p.proname like '%recetario%' or p.proname like 'inv_receta%' or p.proname like '%vinculo%')
  union all select tgname::text, pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgrelid::regclass::text like '%inv_receta%' $f$;
create temp table _antes329 on commit drop as select * from pg_temp.foto();
-- @@329@@
create temp table _despues329 on commit drop as select * from pg_temp.foto();
-- @@329R@@
create temp table _r329 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m329 (mut text, cae boolean) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r329 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
select pg_temp.r('V01 vuelta atrás: mismas funciones (cuerpo, permisos, comentario) y disparadores que antes',
  not exists (select 1 from pg_temp.foto() d full join _antes329 a on a.f = d.f where a.h is distinct from d.h));
-- @@329@@
select pg_temp.r('V02 cambian seis funciones y hay siete nuevas; nada más',
  (select count(*) filter (where a.f is null) = 7 and count(*) filter (where a.f is not null and d.h <> a.h) = 6 and count(*) filter (where d.f is null) = 0
     from pg_temp.foto() d full join _antes329 a on a.f = d.f where a.h is distinct from d.h));
select pg_temp.r('V03 las internas no las ejecuta nadie de afuera; las editadas, igual que antes (anon no)',
  not exists (select 1 from unnest(array['public._recetario_sin_publicar(uuid[])', 'public._recetario_contenido_subs(jsonb)', 'public._recetario_escalones(jsonb)',
        'public._recetario_valen(uuid[])', 'public._recetario_quien_lleva(uuid[])', 'public._recetario_sin_rinde(uuid[])', 'public._recetario_deshacer_incompleta(uuid[],uuid[],uuid[])', 'public._inv_vinculos_lote_deshacer(uuid,uuid)']) f
      where has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute'))
  and not exists (select 1 from unnest(array['public.recetario_version_publicar(uuid,timestamptz)', 'public.recetario_importar_lote(jsonb)', 'public.inv_receta_lote_deshacer(uuid)', 'public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)',
        'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)']) f
      where has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute'))
  and not has_table_privilege('authenticated', 'public.inv_receta_versiones', 'insert, update, delete') and not has_table_privilege('authenticated', 'public.inv_receta_retiros', 'insert, update, delete'));

create temp table _k329 (k text primary key, id uuid not null) on commit drop;
insert into _k329 (k, id) select x, ('00000000-0000-4000-8329-' || lpad(n::text, 12, '0'))::uuid
  from unnest(array['OW', 'CO', 'MA', 'JC', 'EJ', 'IG', 'A', 'B', 'C', 'P', 'Q', 'S', 'X', 'R',
                    'L1', 'L2', 'L3', 'L4', 'L5', 'N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8', 'N9', 'PV']) with ordinality u(x, n);
grant select on _k329 to authenticated, anon;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k329 where k = p_k $f$;
insert into public.locations (id, name) values ('p329a', 'Local Ficticio A') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k329 where k in ('OW', 'CO', 'MA', 'JC');
insert into public.profiles (id, full_name, role, is_active) select id, 'Ficticio ' || k, 'runner'::public.user_role, true from _k329 where k in ('OW', 'CO', 'MA', 'JC') on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = true from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('JC', 'cocina')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (pg_temp.k('OW'), pg_temp.k('CO'), pg_temp.k('MA'), pg_temp.k('JC'));
insert into public.profile_locations (profile_id, location_id, principal) select pg_temp.k(x), 'p329a', true from unnest(array['CO', 'MA', 'JC']) x;
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values (pg_temp.k('EJ'), 'Celia Ficticia', 'cocina', true, 'p329a', pg_temp.k('JC'));
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values (pg_temp.k('EJ'), 'p329a', 'cocina', true, pg_temp.k('OW'));
insert into public.inv_receta_insumos (id, nombre, unidad_base) values (pg_temp.k('IG'), 'Ingrediente Ficticio 329', 'g');
insert into public.inv_recetas (id, nombre, area, tipo, id_origen)
select pg_temp.k(k), 'Ficha ' || k, 'cocina', case when k in ('P', 'Q', 'S', 'X') then 'preparacion' when k = 'R' then 'reventa' else 'plato' end, 't329-' || k
  from unnest(array['A', 'B', 'C', 'P', 'Q', 'S', 'X', 'R']) k;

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
create function pg_temp.lineas(p text) returns jsonb language sql stable as $f$      -- 'P 20, IG 5' → la forma de la 246 (un plato va en porciones)
  select coalesce(jsonb_agg(jsonb_build_object(case when split_part(btrim(x), ' ', 1) = 'IG' then 'insumo_id' else 'subreceta_id' end,
           pg_temp.k(split_part(btrim(x), ' ', 1)), 'cantidad', split_part(btrim(x), ' ', 2)::numeric, 'unidad', case when btrim(x) ~ '^[ABC] ' then 'porcion' else 'g' end) order by n), '[]')
    from unnest(string_to_array(p, ',')) with ordinality u(x, n) $f$;
create function pg_temp.rinde(p_ficha text) returns jsonb language sql stable as $f$
  select case when p_ficha in ('P', 'Q', 'S', 'X') then '{"cantidad": 100, "unidad": "g"}'::jsonb else '{"cantidad": 1, "unidad": "porcion"}'::jsonb end $f$;
create function pg_temp.guardar(p_quien text, p_ficha text, p_lineas text, p_local text default null) returns jsonb language sql as $f$
  select pg_temp.como(p_quien, format('public.recetario_version_guardar(%L, %L, null, %L::jsonb, %L::jsonb)', pg_temp.k(p_ficha), p_local,
    jsonb_build_object('rinde_cantidad', pg_temp.rinde(p_ficha)->'cantidad', 'rinde_unidad', pg_temp.rinde(p_ficha)->'unidad'), pg_temp.lineas(p_lineas))) $f$;
create function pg_temp.hacer(p_ficha text, p_lineas text, p_quien text default 'OW', p_local text default null, p_dias int default 0) returns jsonb language plpgsql as $f$
declare v jsonb := pg_temp.guardar(p_quien, p_ficha, p_lineas, p_local);
begin
  if v ? 'error' then return v; end if;
  return pg_temp.como(p_quien, format('public.recetario_version_publicar(%L, %L::timestamptz)', v#>>'{}', case when p_dias > 0 then now() + p_dias * interval '1 day' end));
end $f$;
create function pg_temp.ok(p jsonb) returns boolean language sql as $f$ select coalesce(p->>'resultado' = 'publicada', false) $f$;
create function pg_temp.no(p jsonb, p_texto text) returns boolean language sql as $f$ select coalesce(p->>'error' like '22023:' || p_texto || '%', false) $f$;
-- las que preguntan cómo quedó van en plpgsql: en sql se resolverían dentro de la misma consulta y verían la base de antes
create function pg_temp.pubid(p_id uuid) returns boolean language plpgsql as $f$ begin return public._recetario_publicada_base(p_id); end $f$;
create function pg_temp.pub(p_ficha text) returns boolean language plpgsql as $f$ begin return public._recetario_publicada_base(pg_temp.k(p_ficha)); end $f$;
create function pg_temp.retirar(p_ficha text) returns void language sql as $f$      -- como un script: la última publicada, fuera
  insert into public.inv_receta_retiros (version_id, motivo, hecho_por) select v.id, 'deshacer', pg_temp.k('OW') from public.inv_receta_versiones v
   where v.receta_id = pg_temp.k(p_ficha) and v.estado = 'publicada' order by v.numero desc limit 1 $f$;
-- la revisión del jefe y los lotes: el camino real de «Para publicar» y «Deshacer»
create function pg_temp.empieza(p_ficha text, p_id text, p_lineas text, p_accion text default 'asi_lo_hacemos') returns jsonb language sql as $f$
  select pg_temp.como('JC', format('public.recetario_jefe_guardar(null, ''cocina'', null, %L, %L, %L, %L::jsonb, null, ''p329a'')', pg_temp.k(p_id), pg_temp.k(p_ficha), p_accion,
    jsonb_build_object('lineas', pg_temp.lineas(p_lineas), 'rinde', pg_temp.rinde(p_ficha)))) $f$;
create function pg_temp.jefe(p_ficha text, p_id text, p_lineas text, p_accion text default 'asi_lo_hacemos') returns void language plpgsql as $f$
declare v jsonb := pg_temp.empieza(p_ficha, p_id, p_lineas, p_accion);
begin
  if (v->>'ok')::boolean is distinct from true then raise exception 'jefe % %: %', p_ficha, p_id, v; end if;
  v := pg_temp.como('JC', format('public.recetario_jefe_enviar(null, ''cocina'', null, %L, ''p329a'')', pg_temp.k(p_id)));
  if (v->>'ok')::boolean is distinct from true then raise exception 'jefe envía % %: %', p_ficha, p_id, v; end if;
end $f$;
create function pg_temp.lote(p_lote text, p_ids text[], p_tipo text default 'cambia_desde', p_quien text default 'OW') returns jsonb language sql as $f$
  select pg_temp.como(p_quien, format('public.recetario_propuestas_publicar(%L, ''p329a'', %L::uuid[], %L)', pg_temp.k(p_lote), (select array_agg(pg_temp.k(x)) from unnest(p_ids) x), p_tipo)) $f$;
create function pg_temp.res(p_lote jsonb) returns text language sql as $f$      -- 'P=publicada A=falta_preparacion', en el orden en que se hicieron
  select string_agg((select k from _k329 where id = (f->>'receta')::uuid) || '=' || (f->>'resultado'), ' ' order by n) from jsonb_array_elements(p_lote->'filas') with ordinality u(f, n) $f$;
create function pg_temp.deshacer(p_lote text, p_quien text default 'OW') returns jsonb language sql as $f$ select pg_temp.como(p_quien, format('public.inv_receta_lote_deshacer(%L)', pg_temp.k(p_lote))) $f$;
create function pg_temp.est(p_id text) returns text language plpgsql as $f$ begin return (select estado from public.inv_receta_propuestas where id = pg_temp.k(p_id)); end $f$;
create function pg_temp.intacto(p_lote text) returns boolean language plpgsql as $f$ begin
  return (select deshecho_en is null from public.inv_receta_lotes where id = pg_temp.k(p_lote)) and not exists (select 1 from public.inv_receta_propuestas where version_publicada is null and lote_id = pg_temp.k(p_lote))
     and not exists (select 1 from public.inv_receta_retiros where lote_id = pg_temp.k(p_lote) and motivo = 'deshacer' and anulado_en is null); end $f$;
-- la invariante, con otra cuenta: ninguna versión que vale (hoy o en los próximos 30 días, base o local) lleva algo sin publicar
create function pg_temp.incompletas() returns bigint language plpgsql as $f$ begin
  return (select count(*) from public.inv_recetas r cross join (values (null), ('p329a')) c(l) cross join generate_series(0, 30, 5) d
    join public.inv_receta_lineas x on x.version_id = public._recetario_vigente(r.id, c.l, public._recetario_hoy() + d) and x.subreceta_id is not null
   where r.id in (select id from _k329) and not exists (select 1 from public.inv_receta_versiones v where v.receta_id = x.subreceta_id and v.location_id is null and v.estado = 'publicada'
     and not exists (select 1 from public.inv_receta_retiros t where t.version_id = v.id and t.motivo = 'deshacer' and t.anulado_en is null))); end $f$;
-- el importador (forma de src/modules/recetario/importar/tipos.ts)
create function pg_temp.f(p_ficha text, p_lleva text, p_cant numeric default 10) returns jsonb language sql as $f$
  select jsonb_build_object('id_origen', 't329-' || p_ficha, 'area', 'cocina', 'tipo', case when p_ficha in ('P', 'Q', 'S', 'X') then 'preparacion' else 'plato' end, 'nombre', 'Ficha ' || p_ficha,
    'categoria', null, 'referida', false, 'reemplaza', '[]'::jsonb, 'carpeta', 'completas', 'estado_fuente', 'Completa', 'estado', 'completa', 'alergenos_revisados', true, 'dudas', '[]'::jsonb,
    'cabecera', jsonb_build_object('rinde_cantidad', pg_temp.rinde(p_ficha)->'cantidad', 'rinde_unidad', pg_temp.rinde(p_ficha)->'unidad', 'pasos', '[]'::jsonb, 'pcc', '[]'::jsonb, 'alergenos', null),
    'lineas', jsonb_build_array(jsonb_build_object('orden', 0, 'texto', 'uno', 'insumo', 'Ingrediente Ficticio 329', 'sub', null, 'cantidad', p_cant, 'unidad', 'g', 'valida', true))
      || case when p_lleva is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('orden', 1, 'texto', 'dos', 'insumo', null, 'sub', 't329-' || p_lleva, 'cantidad', 5, 'unidad', 'g', 'valida', true)) end) $f$;
create function pg_temp.importar(variadic p_fichas jsonb[]) returns jsonb language sql as $f$
  select pg_temp.como('OW', format('public.recetario_importar_lote(%L::jsonb)', jsonb_build_object('formato', 'satori-fichas-2027/v1',
    'glosario', '[{"nombre": "Ingrediente Ficticio 329", "unidad_base": "g"}]'::jsonb, 'fichas', to_jsonb(p_fichas)))) $f$;
create function pg_temp.imp(p_ficha text) returns text language plpgsql as $f$ begin return (select resultado || '/' || estado from public.inv_receta_importacion where id_origen = 't329-' || p_ficha); end $f$;

-- ── los chequeos (devuelven true si está bien; no dejan nada) ──
-- 1 · publicar una versión
create function pg_temp.q_publicar() returns boolean language plpgsql as $f$      -- dueño y contador, en la base; el borrador queda
declare q text; v jsonb;
begin
  foreach q in array array['OW', 'CO'] loop
    v := pg_temp.hacer('A', 'P 10, IG 5', q);
    if not pg_temp.no(v, 'lleva «Ficha P», sin publicar. Publicá primero lo que lleva') then return false; end if;
  end loop;
  return not pg_temp.pub('A') and (select count(*) from public.inv_receta_versiones where receta_id = pg_temp.k('A') and estado = 'borrador') = 2
     and pg_temp.ok(pg_temp.hacer('P', 'IG 9')) and pg_temp.ok(pg_temp.hacer('A', 'P 10, IG 5')) and pg_temp.incompletas() = 0;
end $f$;
create function pg_temp.q_variante() returns boolean language plpgsql as $f$      -- el encargado, la variante de su local; en la base sigue sin poder
begin
  if not pg_temp.no(pg_temp.hacer('A', 'P 10', 'MA', 'p329a'), 'lleva «Ficha P», sin publicar') then return false; end if;
  if not pg_temp.no(pg_temp.hacer('B', 'P 10', 'OW', 'p329a'), 'lleva «Ficha P», sin publicar') then return false; end if;
  -- que P tenga una variante del local no alcanza: cuenta la base (la definición de la 292)
  if not pg_temp.ok(pg_temp.hacer('P', 'IG 9', 'MA', 'p329a')) or not pg_temp.no(pg_temp.hacer('A', 'P 10', 'MA', 'p329a'), 'lleva') then return false; end if;
  return pg_temp.ok(pg_temp.hacer('P', 'IG 9')) and pg_temp.ok(pg_temp.hacer('A', 'P 10', 'MA', 'p329a')) and pg_temp.guardar('MA', 'A', 'P 10')->>'error' like '42501%';
end $f$;
create function pg_temp.q_deshecha() returns boolean language plpgsql as $f$      -- una versión deshecha no cuenta, tampoco para volver a publicar lo mismo
declare v jsonb;
begin
  if not pg_temp.ok(pg_temp.hacer('P', 'IG 9')) or not pg_temp.ok(pg_temp.hacer('A', 'P 10')) then return false; end if;
  perform pg_temp.retirar('A'); perform pg_temp.retirar('P');
  if not pg_temp.no(pg_temp.hacer('A', 'P 10'), 'lleva «Ficha P»') then return false; end if;
  return pg_temp.ok(pg_temp.hacer('P', 'IG 8')) and pg_temp.hacer('A', 'P 10')->>'resultado' = 'sin_cambios';
end $f$;
create function pg_temp.q_nombres() returns boolean language sql as $f$      -- dice cuáles faltan, no las que están
  select pg_temp.ok(pg_temp.hacer('Q', 'IG 9')) and pg_temp.no(pg_temp.hacer('A', 'X 1, Q 2, P 3'), 'lleva «Ficha P», «Ficha X», sin publicar')
     and pg_temp.no(pg_temp.hacer('B', 'X 1, S 2, P 3, C 1'), '«Ficha C» todavía no dice') and public._recetario_sin_publicar(array[pg_temp.k('X'), pg_temp.k('S'), pg_temp.k('P'), pg_temp.k('A'), pg_temp.k('B')]) = '«Ficha A», «Ficha B», «Ficha P» y 2 más' $f$;
create function pg_temp.q_igual() returns boolean language sql as $f$      -- reventa, sin preparaciones, preparación con fecha futura (292: la primera vale hacia atrás)
  select pg_temp.ok(pg_temp.hacer('R', 'IG 1')) and pg_temp.ok(pg_temp.hacer('B', 'IG 1')) and pg_temp.ok(pg_temp.hacer('P', 'IG 1', 'OW', null, 5)) and pg_temp.ok(pg_temp.hacer('A', 'P 1')) and pg_temp.incompletas() = 0 $f$;
create function pg_temp.q_combo() returns boolean language plpgsql as $f$      -- un plato dentro de otro: la misma regla (antes, 312, pasaba)
begin
  if pg_temp.guardar('OW', 'B', 'IG 5') ? 'error' then return false; end if;
  return pg_temp.no(pg_temp.hacer('A', 'B 1'), 'lleva «Ficha B», sin publicar') and pg_temp.ok(pg_temp.hacer('B', 'IG 6')) and pg_temp.ok(pg_temp.hacer('A', 'B 1'));
end $f$;
-- 2 · publicar en lote
create function pg_temp.q_lote_cadena() returns boolean language plpgsql as $f$      -- A lleva P, P lleva Q: los ids van al revés y salen en orden, en un solo lote
declare v jsonb;
begin
  perform pg_temp.jefe('A', 'N1', 'P 10'); perform pg_temp.jefe('B', 'N2', 'IG 3'); perform pg_temp.jefe('P', 'N3', 'Q 10'); perform pg_temp.jefe('Q', 'N4', 'IG 5');
  v := pg_temp.lote('L1', array['N1', 'N2', 'N3', 'N4']);
  return pg_temp.res(v) = 'B=publicada Q=publicada P=publicada A=publicada' and (v->>'publicadas')::int = 4 and pg_temp.incompletas() = 0
     and pg_temp.lote('L1', array['N1', 'N2', 'N3', 'N4']) = v || '{"repetido": true}' and (pg_temp.deshacer('L1')->>'deshechos')::int = 4 and not pg_temp.pub('Q');
end $f$;
create function pg_temp.q_lote_falta() returns boolean language plpgsql as $f$      -- la que no puede lo dice y sigue enviada; las demás salen (también con el contador)
declare v jsonb;
begin
  perform pg_temp.jefe('A', 'N1', 'X 10, IG 1'); perform pg_temp.jefe('B', 'N2', 'P 3'); perform pg_temp.jefe('P', 'N3', 'IG 5');
  v := pg_temp.lote('L1', array['N1', 'N2', 'N3'], null, 'CO');
  return pg_temp.res(v) = 'P=publicada A=falta_preparacion B=publicada' and (v->>'publicadas')::int = 2 and pg_temp.est('N1') = 'enviada' and not pg_temp.pub('A')
     and v->'filas'->1->>'detalle' = '22023: lleva «Ficha X», sin publicar. Publicá primero lo que lleva' and (pg_temp.deshacer('L1', 'CO')->>'deshechos')::int = 2;
end $f$;
create function pg_temp.q_lote_en_cadena_falla() returns boolean language plpgsql as $f$      -- la del fondo no entra (borrador propio): las que la llevan, en cadena, tampoco
declare v jsonb;
begin
  perform pg_temp.jefe('A', 'N1', 'P 10'); perform pg_temp.jefe('P', 'N2', 'Q 10'); perform pg_temp.jefe('Q', 'N3', 'IG 5'); perform pg_temp.jefe('B', 'N4', 'IG 3');
  if pg_temp.guardar('OW', 'Q', 'IG 77') ? 'error' then return false; end if;
  v := pg_temp.lote('L1', array['N1', 'N2', 'N3', 'N4']);
  return pg_temp.res(v) = 'Q=borrador_propio B=publicada P=falta_preparacion A=falta_preparacion' and pg_temp.incompletas() = 0;
end $f$;
create function pg_temp.q_lote_vieja() returns boolean language plpgsql as $f$      -- ya publicada: primero dice que le falta la preparación, no pregunta en vano qué cambio es. Y si P no entra pero ya estaba, A sale
declare v jsonb;
begin
  if not pg_temp.ok(pg_temp.hacer('A', 'IG 1')) or not pg_temp.ok(pg_temp.hacer('P', 'IG 1')) then return false; end if;
  perform pg_temp.jefe('A', 'N1', 'X 10'); perform pg_temp.jefe('B', 'N2', 'P 4'); perform pg_temp.jefe('P', 'N3', 'IG 5');
  v := pg_temp.lote('L1', array['N1', 'N2', 'N3'], null);
  return pg_temp.res(v) = 'P=falta_tipo_de_cambio A=falta_preparacion B=publicada';
end $f$;
create function pg_temp.q_lote_circulo() returns boolean language plpgsql as $f$      -- dos preparaciones que se llevan entre sí: ninguna sale, no da vueltas, el resto sí
declare v jsonb;
begin
  perform pg_temp.jefe('P', 'N1', 'Q 10'); perform pg_temp.jefe('Q', 'N2', 'P 10'); perform pg_temp.jefe('B', 'N3', 'IG 3');
  v := pg_temp.lote('L1', array['N1', 'N2', 'N3', 'N9']);
  return pg_temp.res(v) like '%B=publicada%' and pg_temp.res(v) like '%P=falta_preparacion%' and pg_temp.res(v) like '%Q=falta_preparacion%' and jsonb_array_length(v->'filas') = 4
     and v->'filas' @> '[{"resultado": "no_existe"}]';
end $f$;
create function pg_temp.q_lote_compra() returns boolean language plpgsql as $f$      -- «se compra hecha» sale como siempre, y el plato que la lleva también
begin
  perform pg_temp.jefe('A', 'N1', 'P 10'); perform pg_temp.jefe('P', 'N2', 'IG 100', 'se_compra_hecha');
  return pg_temp.res(pg_temp.lote('L1', array['N1', 'N2'])) = 'P=publicada A=publicada';
end $f$;
-- 3 · deshacer
create function pg_temp.q_deshacer_llevada() returns boolean language plpgsql as $f$      -- otra publicada la lleva: no se deshace nada; deshecha esa primero, sí
declare v jsonb;
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.jefe('B', 'N2', 'IG 5'); perform pg_temp.jefe('A', 'N3', 'P 10');
  if (pg_temp.lote('L1', array['N1', 'N2'])->>'publicadas')::int <> 2 or (pg_temp.lote('L2', array['N3'])->>'publicadas')::int <> 1 then return false; end if;
  v := pg_temp.deshacer('L1');
  if not pg_temp.no(v, 'No se deshizo nada: «Ficha A» está publicada y lleva «Ficha P». Deshacé primero «Ficha A», o publicá una versión que no la lleve') or not pg_temp.intacto('L1') or not pg_temp.pub('B') then return false; end if;
  return (pg_temp.deshacer('L2')->>'deshechos')::int = 1 and (pg_temp.deshacer('L1')->>'deshechos')::int = 2 and not pg_temp.pub('P') and pg_temp.est('N1') = 'enviada';
end $f$;
create function pg_temp.q_deshacer_otra_vale() returns boolean language plpgsql as $f$      -- si queda una versión anterior de la preparación, se deshace
begin
  if not pg_temp.ok(pg_temp.hacer('P', 'IG 1')) then return false; end if;
  perform pg_temp.jefe('P', 'N1', 'IG 5');
  return (pg_temp.lote('L1', array['N1'])->>'publicadas')::int = 1 and pg_temp.ok(pg_temp.hacer('A', 'P 1')) and (pg_temp.deshacer('L1')->>'deshechos')::int = 1 and pg_temp.pub('P');
end $f$;
create function pg_temp.q_deshacer_vuelve() returns boolean language plpgsql as $f$      -- volvería a valer una versión que lleva P, que ya no está: no
declare v jsonb;
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.lote('L1', array['N1']);
  if not pg_temp.ok(pg_temp.hacer('A', 'P 10')) then return false; end if;
  perform pg_temp.jefe('A', 'N2', 'IG 7');
  if (pg_temp.lote('L2', array['N2'])->>'publicadas')::int <> 1 or (pg_temp.deshacer('L1')->>'deshechos')::int is distinct from 1 then return false; end if;
  v := pg_temp.deshacer('L2');
  return pg_temp.no(v, 'No se deshizo nada: volvería a valer la «Ficha A» de antes, que lleva «Ficha P», sin publicar') and pg_temp.intacto('L2') and pg_temp.incompletas() = 0;
end $f$;
create function pg_temp.q_deshacer_futura() returns boolean language plpgsql as $f$      -- el plato que la lleva empieza en 10 días: también frena
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.lote('L1', array['N1']);
  return pg_temp.ok(pg_temp.hacer('A', 'IG 1')) and pg_temp.ok(pg_temp.hacer('A', 'P 10', 'OW', null, 10)) and pg_temp.no(pg_temp.deshacer('L1'), 'No se deshizo nada: «Ficha A» está publicada y lleva «Ficha P»') and pg_temp.intacto('L1');
end $f$;
create function pg_temp.q_deshacer_variante() returns boolean language plpgsql as $f$      -- la lleva solo la variante del local
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.lote('L1', array['N1']);
  return pg_temp.ok(pg_temp.hacer('A', 'IG 1')) and pg_temp.ok(pg_temp.hacer('A', 'P 10', 'MA', 'p329a')) and pg_temp.no(pg_temp.deshacer('L1'), 'No se deshizo nada: «Ficha A» está publicada y lleva «Ficha P»');
end $f$;
create function pg_temp.q_deshacer_vieja_no() returns boolean language plpgsql as $f$      -- una versión del plato que ya no vale no frena
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.lote('L1', array['N1']);
  return pg_temp.ok(pg_temp.hacer('A', 'P 10')) and pg_temp.ok(pg_temp.hacer('A', 'IG 1')) and (pg_temp.deshacer('L1')->>'deshechos')::int = 1;
end $f$;
create function pg_temp.q_deshacer_repetida() returns boolean language plpgsql as $f$      -- L1 publica P y B; P se reenvía igual (L3, «sin_cambios»); se deshace L3 y después L1: antes, 23505
declare v jsonb;
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.jefe('B', 'N2', 'IG 5'); perform pg_temp.lote('L1', array['N1', 'N2']);
  perform pg_temp.jefe('P', 'N3', 'IG 5');
  if pg_temp.res(pg_temp.lote('L3', array['N3'])) <> 'P=sin_cambios' or (pg_temp.deshacer('L3')->>'deshechos')::int <> 1 or not pg_temp.pub('P') then return false; end if;
  v := pg_temp.deshacer('L1');
  return (v->>'deshechos')::int = 1 and (v->>'descartadas')::int = 1 and pg_temp.est('N1') = 'descartada' and pg_temp.est('N3') = 'enviada' and pg_temp.est('N2') = 'enviada'
     and not pg_temp.pub('P') and not pg_temp.pub('B') and pg_temp.res(pg_temp.lote('L4', array['N3'])) = 'P=sin_cambios' and pg_temp.pub('P');
end $f$;
create function pg_temp.q_deshacer_repetida_al_reves() returns boolean language plpgsql as $f$      -- lo mismo, primero L1 y después L3
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.lote('L1', array['N1']); perform pg_temp.jefe('P', 'N3', 'IG 5'); perform pg_temp.lote('L3', array['N3']);
  return (pg_temp.deshacer('L1')->>'deshechos')::int = 1 and pg_temp.deshacer('L3') @> '{"deshechos": 0, "descartadas": 1}' and pg_temp.est('N1') = 'enviada' and pg_temp.est('N3') = 'descartada' and not pg_temp.pub('P');
end $f$;
create function pg_temp.q_deshacer_abierta() returns boolean language plpgsql as $f$      -- el jefe ya empezó otra: queda la del jefe, sin tocarla
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.lote('L1', array['N1']);
  if (pg_temp.empieza('P', 'N3', 'IG 6')->>'ok')::boolean is distinct from true then return false; end if;
  return pg_temp.deshacer('L1') @> '{"deshechos": 0, "descartadas": 1}' and pg_temp.est('N3') = 'abierta' and pg_temp.est('N1') = 'descartada';
end $f$;
create function pg_temp.q_deshacer_reactivada() returns boolean language plpgsql as $f$      -- el lote la había hecho volver («sin_cambios» sobre una deshecha): deshacerlo la saca, y A la lleva
begin
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.lote('L1', array['N1']); perform pg_temp.deshacer('L1');
  if pg_temp.res(pg_temp.lote('L2', array['N1'])) <> 'P=sin_cambios' or not pg_temp.ok(pg_temp.hacer('A', 'P 1')) then return false; end if;
  return pg_temp.no(pg_temp.deshacer('L2'), 'No se deshizo nada: «Ficha A»') and pg_temp.incompletas() = 0;
end $f$;
create function pg_temp.q_deshacer_de_antes() returns boolean language plpgsql as $f$      -- C ya estaba incompleta de antes (por un script): no frena un lote que no tiene que ver
begin
  perform pg_temp.jefe('B', 'N2', 'IG 5'); perform pg_temp.jefe('X', 'N3', 'IG 5');
  if not pg_temp.ok(pg_temp.hacer('P', 'IG 5')) or not pg_temp.ok(pg_temp.hacer('C', 'P 1')) or (pg_temp.lote('L1', array['N2', 'N3'])->>'publicadas')::int <> 2 then return false; end if;
  perform pg_temp.retirar('P');
  return pg_temp.incompletas() > 0 and (pg_temp.deshacer('L1')->>'deshechos')::int = 2;
end $f$;
create function pg_temp.q_deshacer_vuelve_despues() returns boolean language plpgsql as $f$      -- A nace con fecha a 10 días; un lote «corrige un error» la cambia por otra que lleva P, que vale desde hoy;
begin      -- después se publica A sin P. La de P no vale hoy ni empieza después, pero en 10 días vuelve a valer
  if not pg_temp.ok(pg_temp.hacer('A', 'IG 1', 'OW', null, 10)) then return false; end if;
  perform pg_temp.jefe('P', 'N1', 'IG 5'); perform pg_temp.lote('L1', array['N1']); perform pg_temp.jefe('A', 'N2', 'P 1');
  if pg_temp.res(pg_temp.lote('L2', array['N2'], 'corrige_error')) <> 'A=publicada' or not pg_temp.ok(pg_temp.hacer('A', 'IG 2')) then return false; end if;
  return pg_temp.no(pg_temp.deshacer('L1'), 'No se deshizo nada: «Ficha A» está publicada y lleva «Ficha P»') and pg_temp.intacto('L1') and pg_temp.incompletas() = 0;
end $f$;
-- 5 · los otros caminos: deshacer un lote de «Ligar lo que se vende» y cambiar el tipo
create function pg_temp.vende() returns uuid language plpgsql as $f$      -- «se vende tal cual»: crea la reventa y la publica. Devuelve la ficha
declare v jsonb;
begin
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, costo_manual, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
  values (pg_temp.k('PV'), 'p329a', 'Producto Ficticio 329', 'paquete', 'cocina', 'alimentos', 'alimentos', true, 5.5, pg_temp.k('OW'), 'owner', 'g', 1000, 'manual');
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) values ('p329a', 'V329', 'VENTA FICTICIA 329', 1, current_date - 60, current_date);
  v := pg_temp.como('OW', format('public.inv_receta_pos_lote(%L, ''p329a'', %L::jsonb)', pg_temp.k('L5'), jsonb_build_array(jsonb_build_object('codigo', 'V329', 'destino', 'tal_cual', 'producto_id', pg_temp.k('PV'), 'cantidad', 100, 'unidad', 'g'))));
  if (v->>'ligados')::int is distinct from 1 then raise exception 'ligar: %', v; end if;
  return (select (f->'creados'->>'receta')::uuid from public.inv_receta_lotes l, jsonb_array_elements(l.filas) f where l.id = pg_temp.k('L5'));
end $f$;
create function pg_temp.q_venta_llevada() returns boolean language plpgsql as $f$      -- la que creó el lote pasó a preparación (por un script) y A la lleva: esa fila queda, con su motivo; sin A, se deshace
declare v uuid := pg_temp.vende(); d jsonb; b jsonb;
begin
  update public.inv_recetas set tipo = 'preparacion' where id = v;
  update _k329 set id = v where k = 'X';
  if not pg_temp.ok(pg_temp.hacer('A', 'X 1')) then return false; end if;
  begin
    d := pg_temp.deshacer('L5');
    b := to_jsonb(d->>'deshechos' = '0' and d::text like '%ficha_en_uso%' and pg_temp.pubid(v));
    raise exception using errcode = 'P0329', message = 'otra';
  exception when sqlstate 'P0329' then null; end;
  if b is distinct from 'true' then return false; end if;
  perform pg_temp.retirar('A');
  return pg_temp.deshacer('L5')->>'deshechos' = '1' and not pg_temp.pubid(v);
end $f$;
create function pg_temp.q_venta_igual() returns boolean language plpgsql as $f$      -- lo de siempre: nadie la lleva, se deshace
declare v uuid := pg_temp.vende();
begin return pg_temp.deshacer('L5')->>'deshechos' = '1' and not pg_temp.pubid(v); end $f$;
create function pg_temp.a_preparacion(p_id uuid) returns jsonb language sql as $f$
  select pg_temp.como('OW', format('public.recetario_receta_guardar(%L, ''Ficha cambiada 329'', ''cocina'', ''preparacion'')', p_id)) $f$;
create function pg_temp.sin_rinde(p_ficha text) returns jsonb language sql as $f$
  select pg_temp.como('OW', format('public.recetario_version_publicar(public.recetario_version_guardar(%L, null, null, ''{}'', %L::jsonb))', pg_temp.k(p_ficha), pg_temp.lineas('IG 3'))) $f$;
create function pg_temp.q_tipo() returns boolean language plpgsql as $f$      -- publicada sin rinde: no pasa a preparación (tampoco la reventa del lote); con rinde, o sin publicar, sí
begin
  if not pg_temp.ok(pg_temp.sin_rinde('B')) or not pg_temp.no(pg_temp.a_preparacion(pg_temp.k('B')), '«Ficha B» está publicada y no dice cuánto rinde') then return false; end if;
  if not pg_temp.no(pg_temp.a_preparacion(pg_temp.vende()), '«VENTA FICTICIA 329» está publicada y no dice') then return false; end if;
  if pg_temp.a_preparacion(pg_temp.k('C')) ? 'error' or not pg_temp.ok(pg_temp.hacer('B', 'IG 4')) or pg_temp.a_preparacion(pg_temp.k('B')) ? 'error' then return false; end if;
  return (select tipo from public.inv_recetas where id = pg_temp.k('B')) = 'preparacion';
end $f$;
create function pg_temp.q_tipo_deshacer() returns boolean language plpgsql as $f$      -- ya es preparación: al deshacer no vuelve la versión que no decía cuánto rinde
begin
  if not pg_temp.ok(pg_temp.sin_rinde('B')) then return false; end if;
  perform pg_temp.jefe('B', 'N1', 'IG 9'); perform pg_temp.lote('L1', array['N1']);
  if pg_temp.a_preparacion(pg_temp.k('B')) ? 'error' then return false; end if;
  return pg_temp.no(pg_temp.deshacer('L1'), 'No se deshizo nada: volvería a valer la «Ficha cambiada 329» de antes, que no dice cuánto rinde') and pg_temp.intacto('L1');
end $f$;
-- 4 · el importador
create function pg_temp.q_importar_deshecha() returns boolean language plpgsql as $f$      -- P viene en el lote, da «sin_cambios» y está deshecha: A no se publica. Cuando P vuelve, sí
declare v jsonb;
begin
  v := pg_temp.importar(pg_temp.f('P', null));
  if (v->>'completas')::int <> 1 then return false; end if;
  perform pg_temp.retirar('P');
  v := pg_temp.importar(pg_temp.f('P', null), pg_temp.f('A', 'P'), pg_temp.f('B', null));
  if pg_temp.pub('A') or not pg_temp.pub('B') or pg_temp.imp('A') <> 'creada/por_completar' or (v->>'por_completar')::int <> 1 or v->'resultados' ? 'error' then return false; end if;
  if not pg_temp.importar(pg_temp.f('P', null), pg_temp.f('A', 'P'), pg_temp.f('B', null))->'resultados' = '{"sin_cambios": 3}' then return false; end if;
  update public.inv_receta_retiros set anulado_por = pg_temp.k('OW'), anulado_en = now() where anulado_en is null and version_id in (select id from public.inv_receta_versiones where receta_id = pg_temp.k('P'));
  perform pg_temp.importar(pg_temp.f('P', null), pg_temp.f('A', 'P'), pg_temp.f('B', null));
  return pg_temp.pub('A') and pg_temp.imp('A') = 'publicada/completa' and pg_temp.incompletas() = 0;
end $f$;
create function pg_temp.q_importar_afuera() returns boolean language plpgsql as $f$      -- P no viene en el lote y está deshecha
begin
  perform pg_temp.importar(pg_temp.f('P', null)); perform pg_temp.retirar('P');
  perform pg_temp.importar(pg_temp.f('A', 'P'));
  return not pg_temp.pub('A') and pg_temp.imp('A') = 'creada/por_completar';
end $f$;
create function pg_temp.q_importar_cadena() returns boolean language plpgsql as $f$      -- P lleva Q y Q lleva S (el orden por id es al revés): salen todas en una corrida
declare v jsonb := pg_temp.importar(pg_temp.f('A', 'P'), pg_temp.f('P', 'Q'), pg_temp.f('Q', 'S'), pg_temp.f('S', null));
begin
  return v->'resultados' = '{"publicada": 4}' and (v->>'completas')::int = 4 and pg_temp.incompletas() = 0
     and pg_temp.importar(pg_temp.f('A', 'P'), pg_temp.f('P', 'Q'), pg_temp.f('Q', 'S'), pg_temp.f('S', null))->'resultados' = '{"sin_cambios": 4}';
end $f$;
create function pg_temp.q_importar_choca() returns boolean language plpgsql as $f$      -- P viene completa pero choca con un borrador a mano: no se publicó, y A tampoco
declare v jsonb;
begin
  if pg_temp.guardar('OW', 'P', 'IG 77') ? 'error' then return false; end if;
  v := pg_temp.importar(pg_temp.f('A', 'P'), pg_temp.f('P', null));
  return pg_temp.imp('P') like 'conflicto_borrador_a_mano%' and not pg_temp.pub('A') and pg_temp.imp('A') = 'creada/por_completar' and (v->>'completas')::int = 0;
end $f$;
create function pg_temp.q_importar_igual() returns boolean language plpgsql as $f$      -- A ya publicada y sin cambios, con P deshecha por un script: no se escribe nada de A
declare n int; h text;
begin
  perform pg_temp.importar(pg_temp.f('A', 'P'), pg_temp.f('P', null)); perform pg_temp.retirar('P');
  select count(*) into n from public.inv_receta_versiones; select md5(i::text) into h from public.inv_receta_importacion i where id_origen = 't329-A';
  return pg_temp.importar(pg_temp.f('A', 'P'), pg_temp.f('P', null))->'resultados' = '{"sin_cambios": 2}' and pg_temp.pub('A')
     and n = (select count(*) from public.inv_receta_versiones) and h = (select md5(i::text) from public.inv_receta_importacion i where id_origen = 't329-A');
end $f$;
-- historias al azar: publicar, deshacer e importar, en cualquier orden; nunca queda una incompleta. Con semilla fija
create function pg_temp.q_azar() returns boolean language plpgsql as $f$
declare h int; p int; i int; n_id int; v jsonb; fs text[] := array['P', 'Q', 'S', 'A', 'B', 'C']; fi text; li text; ids uuid[]; lo uuid; n_si int := 0; n_no int := 0; n_des int := 0; n_nodes int := 0; x int;
begin
  perform setseed(0.329);
  for h in 1 .. 25 loop
    begin
      for p in 1 .. 40 loop
        x := floor(random() * 10);
        i := 1 + floor(random() * 6); fi := fs[i];
        li := 'IG ' || (1 + floor(random() * 3)) || case when i > 1 and random() < 0.7 then ', ' || fs[1 + floor(random() * least(i - 1, 3))] || ' ' || (1 + floor(random() * 2)) else '' end;
        if x < 5 then
          v := pg_temp.como('JC', format('public.recetario_jefe_guardar(null, ''cocina'', null, %L, %L, ''asi_lo_hacemos'', %L::jsonb, null, ''p329a'')', gen_random_uuid(), pg_temp.k(fi),
            jsonb_build_object('lineas', pg_temp.lineas(li), 'rinde', pg_temp.rinde(fi))));
          if (v->>'ok')::boolean then perform pg_temp.como('JC', format('public.recetario_jefe_enviar(null, ''cocina'', null, %L, ''p329a'')', v->>'id')); end if;
        elsif x < 8 then
          select array_agg(id) into ids from public.inv_receta_propuestas where estado = 'enviada' and random() < 0.8;
          if ids is not null then
            v := pg_temp.como('OW', format('public.recetario_propuestas_publicar(%L, ''p329a'', %L::uuid[], %L)', gen_random_uuid(), ids, case when random() < 0.5 then 'corrige_error' else 'cambia_desde' end));
            if v ? 'error' then raise exception 'lote: %', v; end if;
            n_si := n_si + (v->>'publicadas')::int; n_no := n_no + (select count(*) from jsonb_array_elements(v->'filas') f where f->>'resultado' = 'falta_preparacion');
          end if;
        elsif x < 9 then
          select id into lo from public.inv_receta_lotes where location_id = 'p329a' and deshecho_en is null and tipo = 'publicar' order by random() limit 1;
          if lo is not null then
            v := pg_temp.como('OW', format('public.inv_receta_lote_deshacer(%L)', lo));
            if v ? 'error' and v->>'error' not like '22023:No se deshizo nada:%' then raise exception 'deshacer: %', v; end if;
            if v ? 'error' then n_nodes := n_nodes + 1; else n_des := n_des + 1; end if;
          end if;
        else
          if random() < 0.4 then perform pg_temp.hacer(fi, li, 'MA', 'p329a', (array[0, 5, 10])[1 + floor(random() * 3)::int]);
          else
            perform pg_temp.hacer(fi, li, 'OW', null, (array[0, 5, 10])[1 + floor(random() * 3)::int]);
          end if;
          delete from public.inv_receta_versiones where estado = 'borrador' and creado_por in (pg_temp.k('OW'), pg_temp.k('MA'));
        end if;
        if pg_temp.incompletas() > 0 then raise exception 'incompleta en la historia %, paso %', h, p; end if;
      end loop;
      raise exception using errcode = 'P0329', message = 'otra';
    exception when sqlstate 'P0329' then null; end;
  end loop;
  perform set_config('t329.azar', format('publicadas %s, frenadas %s, lotes deshechos %s, no deshechos %s', n_si, n_no, n_des, n_nodes), true);
  return n_si > 80 and n_no > 5 and n_des > 10 and n_nodes > 2;
end $f$;
create function pg_temp.sin_rastro(p_chequeo text) returns boolean language plpgsql as $f$
declare v boolean;
begin
  begin
    execute 'select pg_temp.' || p_chequeo || '()' into v;
    raise exception using errcode = 'P0312', message = case when v then 'si' else 'no' end || '|' || coalesce(current_setting('t329.azar', true), '');
  exception when sqlstate 'P0312' then
    if sqlerrm like '%|p%' then perform set_config('t329.azar', split_part(sqlerrm, '|', 2), true); end if;
    return sqlerrm like 'si|%'; end;
end $f$;

do $casos$
declare c record; v boolean; v_e text;
begin
  for c in select * from (values
    ('q_publicar', 'P01 dueño y contador: publicar una incompleta se rechaza, dice qué falta y el borrador queda; con la preparación, entra'),
    ('q_variante', 'P02 la variante de un local, el encargado y el dueño: igual; la base sigue cerrada para el encargado'),
    ('q_deshecha', 'P03 una preparación deshecha no cuenta, tampoco al volver a publicar lo mismo'),
    ('q_nombres', 'P04 nombra las que faltan (tres y cuántas más), no las que están'),
    ('q_igual', 'P05 reventa, ficha sin preparaciones y preparación con fecha futura, como antes'),
    ('q_combo', 'P06 un plato dentro de otro: la misma regla'),
    ('q_lote_cadena', 'L01 lote en cadena con los ids al revés: salen todas; repetirlo da lo mismo; deshacer, todas'),
    ('q_lote_falta', 'L02 la que no puede dice falta_preparacion y sigue enviada; las demás salen'),
    ('q_lote_en_cadena_falla', 'L03 si la del fondo no entra, las que la llevan tampoco'),
    ('q_lote_vieja', 'L04 falta la preparación antes que el tipo de cambio; con una versión anterior de la preparación, sale'),
    ('q_lote_circulo', 'L05 un círculo no traba el lote'),
    ('q_lote_compra', 'L06 «se compra hecha» sale como siempre'),
    ('q_deshacer_llevada', 'D01 no se deshace la que otra publicada lleva; deshecha esa, sí'),
    ('q_deshacer_otra_vale', 'D02 si queda una versión anterior, se deshace'),
    ('q_deshacer_vuelve', 'D03 no vuelve a valer una anterior incompleta'),
    ('q_deshacer_futura', 'D04 la lleva una versión que empieza después'),
    ('q_deshacer_variante', 'D05 la lleva la variante de un local'),
    ('q_deshacer_vieja_no', 'D06 una versión vieja que ya no vale no frena'),
    ('q_deshacer_repetida', 'D07 reenviada igual: deshacer L3 y después L1 (antes 23505); no se cae el lote'),
    ('q_deshacer_repetida_al_reves', 'D08 lo mismo, L1 y después L3'),
    ('q_deshacer_abierta', 'D09 el jefe ya empezó otra: queda esa'),
    ('q_deshacer_reactivada', 'D10 el lote la había hecho volver: tampoco deja al plato sin ella'),
    ('q_deshacer_de_antes', 'D11 una incompleta de antes no frena otro lote'),
    ('q_deshacer_vuelve_despues', 'D12 una versión que hoy no vale pero vuelve a valer en una fecha futura también frena'),
    ('q_venta_llevada', 'E01 deshacer un lote de venta no retira la ficha que otra publicada lleva; sin esa, sí'),
    ('q_venta_igual', 'E02 deshacer un lote de venta, como siempre'),
    ('q_tipo', 'E03 publicada sin rinde no pasa a preparación; con rinde o sin publicar, sí'),
    ('q_tipo_deshacer', 'E04 al deshacer no vuelve una preparación sin rinde'),
    ('q_importar_deshecha', 'I01 importador: la preparación vino «sin_cambios» pero está deshecha; cuando vuelve, el plato sale'),
    ('q_importar_afuera', 'I02 importador: la preparación no vino y está deshecha'),
    ('q_importar_cadena', 'I03 importador: preparaciones en cadena, en una corrida; repetir no cambia nada'),
    ('q_importar_choca', 'I04 importador: la preparación chocó con un borrador a mano'),
    ('q_importar_igual', 'I05 importador: lo ya publicado y sin cambios no se toca'),
    ('q_azar', 'Z01 25 historias al azar: nunca queda una incompleta')) x(q, caso) loop
    begin v := pg_temp.sin_rastro(c.q); v_e := null; exception when others then v := false; v_e := left(sqlstate || ': ' || sqlerrm, 300); end;
    perform pg_temp.r(c.caso, v, v_e);
  end loop;
end $casos$;

-- ── mutaciones ──
create temp table _mut329 (mut text, fn text, de text, a text, q text) on commit drop;
insert into _mut329
select m.mut, case m.f when 'pub' then 'public.recetario_version_publicar(uuid,timestamptz)' when 'lote' then 'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)'
         when 'des' then 'public.inv_receta_lote_deshacer(uuid)' when 'imp' then 'public.recetario_importar_lote(jsonb)' when 'venta' then 'public._inv_vinculos_lote_deshacer(uuid,uuid)'
         when 'tipo' then 'public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)' when 'valen' then 'public._recetario_valen(uuid[])' when 'inc' then 'public._recetario_deshacer_incompleta(uuid[],uuid[],uuid[])' else m.f end, m.de, m.a, m.q
  from (values
 ('m01 publicar no mira', 'pub', 'raise exception ''lleva %, sin publicar. Publicá primero lo que lleva'', v_motivo using errcode = ''22023'';', 'null;', 'q_publicar'),
 ('m02 ídem, la variante', 'pub', 'if v_motivo is not null then
      raise exception ''lleva', 'if v_motivo is not null and v.location_id is null then
      raise exception ''lleva', 'q_variante'),
 ('m03 ídem, solo si es una versión nueva', 'pub', 'if exists (select 1 from public.inv_receta_lineas where version_id = v.id and subreceta_id is not null) then',
    'if not exists (select 1 from public.inv_receta_versiones z where z.receta_id = v.receta_id and z.estado = ''publicada'') then', 'q_deshecha'),
 ('m04 cuenta las deshechas', 'public._recetario_publicada_base(uuid)', 't.motivo = ''deshacer''', 'false', 'q_deshecha'),
 ('m05 solo mira preparaciones', 'public._recetario_sin_publicar(uuid[])', 'where r.id = any (p_subs)', 'where r.tipo = ''preparacion'' and r.id = any (p_subs)', 'q_combo'),
 ('m06 nombra todas', 'public._recetario_sin_publicar(uuid[])', 'and not public._recetario_publicada_base(r.id)', '', 'q_nombres'),
 ('m07 lote por id', 'lote', 'order by coalesce(e.escalon, 0), l.id', 'order by l.id', 'q_lote_cadena'),
 ('m08 un solo escalón', 'public._recetario_escalones(jsonb)', 'where n.escalon < 6', 'where n.escalon < 1', 'q_lote_cadena'),
 ('m09 el lote no dice por qué', 'lote', 'if v_falta is not null then', 'if false then', 'q_lote_falta'),
 ('m10 la que falta corta el lote', 'lote', 'Publicá primero lo que lleva'')); continue;', 'Publicá primero lo que lleva'')); exit;', 'q_lote_falta'),
 ('m11 deshacer no mira', 'des', 'if v_mal is not null then', 'if false then', 'q_deshacer_llevada'),
 ('m12 ídem, la anterior', 'des', 'if v_mal is not null then', 'if false then', 'q_deshacer_vuelve'),
 ('m13 no mira si vuelve una incompleta', 'public._recetario_deshacer_incompleta(uuid[],uuid[],uuid[])', 'if v_falta is not null then', 'if false then', 'q_deshacer_vuelve'),
 ('m14 no mira quién la lleva', 'public._recetario_deshacer_incompleta(uuid[],uuid[],uuid[])', 'if found then', 'if false then', 'q_deshacer_reactivada'),
 ('m15 solo lo que vale hoy', 'valen', 'public._recetario_dias() d', '(select public._recetario_hoy() as d) d', 'q_deshacer_futura'),
 ('m16 solo la base', 'valen', 'public._recetario_lugares(null) c', '(select null::text as c) c', 'q_deshacer_variante'),
 ('m17 frena por una versión vieja', 'public._recetario_quien_lleva(uuid[])', 'from c join vale on vale.id = c.version_id', 'from c', 'q_deshacer_vieja_no'),
 ('m28 vale hoy o empieza después (la ronda 1)', 'valen', 'select public._recetario_vigente(r, c, d) as v
            from (select distinct unnest(p_recetas) as r) q, public._recetario_dias() d, public._recetario_lugares(null) c',
    'select w.id as v from public.inv_receta_versiones w where w.receta_id = any (p_recetas) and w.estado = ''publicada'' and public._recetario_version_viva(w.id)', 'q_deshacer_vuelve_despues'),
 ('m29 el lote de venta no mira', 'venta', 'or exists (select 1 from public._recetario_quien_lleva(array[v_rec]))', '', 'q_venta_llevada'),
 ('m30 el tipo no se mira', 'tipo', 'if public._recetario_sin_rinde(public._recetario_valen(array[p_id])) then', 'if false then', 'q_tipo'),
 ('m31 al deshacer no se mira el rinde', 'inc', 'if v.tipo = ''preparacion'' and', 'if false and', 'q_tipo_deshacer'),
 ('m32 las descartadas cuentan como devueltas', 'des', 'v_ok - v_desc', 'v_ok', 'q_deshacer_repetida'),
 ('m18 frena por lo de antes', 'des', 'v_mal := public._recetario_deshacer_incompleta(v_recetas, v_estaban, v_valian);',
    'v_mal := public._recetario_deshacer_incompleta((select array_agg(id) from public.inv_recetas), (select array_agg(id) from public.inv_recetas), ''{}'');', 'q_deshacer_de_antes'),
 ('m19 el choque se cae', 'des', 'exception when unique_violation then', 'exception when division_by_zero then', 'q_deshacer_repetida'),
 ('m20 ídem, al revés', 'des', 'exception when unique_violation then', 'exception when division_by_zero then', 'q_deshacer_repetida_al_reves'),
 ('m21 queda sin contar', 'des', 'v_desc := v_desc + 1;', '', 'q_deshacer_abierta'),
 ('m22 importador: alcanza con que haya venido', 'imp', '(not v_ok or public._recetario_sin_publicar(v_subs) is not null)', '(not v_ok)', 'q_importar_deshecha'),
 ('m23 importador: como en la 248 (los dos controles)', 'imp', 'or not public._recetario_publicada_base(s)', 'or not exists (select 1 from public.inv_receta_versiones v where v.receta_id = s and v.estado = ''publicada'')', 'q_importar_afuera'),
 ('m24 importador: por id', 'imp', 'coalesce(e.escalon, 0), i.id_origen', 'i.id_origen', 'q_importar_cadena'),
 ('m25 importador: el choque cuenta', 'imp', '(not v_ok or public._recetario_sin_publicar(v_subs) is not null)', '(not v_ok)', 'q_importar_choca'),
 ('m26 importador: reescribe lo publicado', 'imp', 'or (v_frenada and v_prev.estado = ''completa'')', '', 'q_importar_igual'),
 ('m27 al azar: deshacer no mira', 'des', 'if v_mal is not null then', 'if false then', 'q_azar')) m(mut, f, de, a, q);
do $mut$
declare m record; v_def text; v boolean; v_e text;
begin
  for m in select * from _mut329 order by mut loop
    v := null; v_e := '';
    begin
      v_def := pg_get_functiondef(m.fn::regprocedure);
      if (length(v_def) - length(replace(v_def, m.de, ''))) / length(m.de) <> 1 then raise exception 'el ancla no está una sola vez'; end if;
      v_def := replace(v_def, m.de, m.a);
      -- hay dos controles, al elegir y al escribir: con uno solo el otro la frena
      if m.mut like 'm23%' then v_def := replace(v_def, '(not v_ok or public._recetario_sin_publicar(v_subs) is not null)', '(not v_ok)'); end if;
      execute v_def;
      begin v := pg_temp.sin_rastro(m.q); exception when others then v := false; end;
      raise exception using errcode = 'P0313', message = 'deshacer';
    exception when sqlstate 'P0313' then null; when others then v := true; v_e := ' (' || left(sqlerrm, 80) || ')'; end;
    insert into _m329 values (m.mut || v_e, not v);
  end loop;
end $mut$;

-- ── P2: 199 fichas (91 preparaciones, 82 platos con dos cada uno, 26 más): importarlas, publicarlas en un lote y deshacerlo ──
do $p2$
declare t0 timestamptz; t_i numeric; t_p numeric; t_d numeric; t_u numeric; v jsonb; w jsonb; d jsonb; u jsonb; fichas jsonb; ids uuid[]; v_b jsonb; ow uuid := pg_temp.k('OW');
begin
  insert into public.inv_recetas (id, nombre, area, tipo) select ('00000000-0000-4000-8330-' || lpad(n::text, 12, '0'))::uuid, 'P2 329 ficha ' || n, 'cocina', case when n <= 91 then 'preparacion' else 'plato' end from generate_series(1, 199) n;
  insert into public.inv_receta_propuestas (id, receta_id, location_id, area, contenido, accion, estado, perfil_id, enviado_en)
  select ('00000000-0000-4000-8331-' || lpad((200 - n)::text, 12, '0'))::uuid, ('00000000-0000-4000-8330-' || lpad(n::text, 12, '0'))::uuid, 'p329a', 'cocina',      -- los ids, al revés: los platos primero
    jsonb_build_object('lineas', (select jsonb_agg(jsonb_build_object('insumo_id', pg_temp.k('IG'), 'cantidad', 10 + o, 'unidad', 'g')) from generate_series(1, 6) o)
      || case when n between 92 and 173 then (select jsonb_agg(jsonb_build_object('subreceta_id', '00000000-0000-4000-8330-' || lpad((1 + (n * 7 + o * 13) % 91)::text, 12, '0'), 'cantidad', 5, 'unidad', 'g')) from generate_series(0, 1) o) else '[]'::jsonb end,
      'rinde', case when n <= 91 then '{"cantidad": 1, "unidad": "kg"}'::jsonb else '{"cantidad": 1, "unidad": "porcion"}'::jsonb end), 'asi_lo_hacemos', 'enviada', pg_temp.k('JC'), now() from generate_series(1, 199) n;
  -- como prod: cada ficha ya tiene su borrador importado con sus líneas (sin eso el planificador cree que las tablas están vacías)
  insert into public.inv_receta_versiones (id, receta_id, creado_por, rinde_cantidad, rinde_unidad) select ('00000000-0000-4000-8332-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-8330-' || lpad(n::text, 12, '0'))::uuid, pg_temp.k('CO'), 1, 'kg' from generate_series(1, 199) n;
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad) select ('00000000-0000-4000-8332-' || lpad(n::text, 12, '0'))::uuid, o, pg_temp.k('IG'), o, 'g' from generate_series(1, 199) n cross join generate_series(1, 8) o;
  analyze public.inv_receta_propuestas; analyze public.inv_recetas; analyze public.inv_receta_versiones; analyze public.inv_receta_lineas;
  begin      -- el importador, en su propia subtransacción
    select jsonb_agg(jsonb_build_object('id_origen', 'p2329-' || n, 'area', 'cocina', 'tipo', case when n <= 91 then 'preparacion' else 'plato' end, 'nombre', 'P2 329 importada ' || n,
        'categoria', null, 'referida', false, 'reemplaza', '[]'::jsonb, 'carpeta', 'completas', 'estado_fuente', 'Completa', 'estado', 'completa', 'alergenos_revisados', true, 'dudas', '[]'::jsonb,
        'cabecera', jsonb_build_object('rinde_cantidad', 1, 'rinde_unidad', case when n <= 91 then 'kg' else 'porcion' end, 'pasos', '[]'::jsonb, 'pcc', '[]'::jsonb, 'alergenos', null),
        'lineas', (select jsonb_agg(jsonb_build_object('orden', o, 'texto', 'x', 'insumo', 'Ingrediente Ficticio 329', 'sub', null, 'cantidad', 10 + o, 'unidad', 'g', 'valida', true)) from generate_series(1, 6) o)
          || case when n between 92 and 173 then (select jsonb_agg(jsonb_build_object('orden', 10 + o, 'texto', 'x', 'insumo', null, 'sub', 'p2329-' || (1 + (n * 7 + o * 13) % 91), 'cantidad', 5, 'unidad', 'g', 'valida', true)) from generate_series(0, 1) o) else '[]'::jsonb end))
      into fichas from generate_series(1, 199) n;
    t0 := clock_timestamp();
    v := pg_temp.como('OW', format('public.recetario_importar_lote(%L::jsonb)', jsonb_build_object('formato', 'satori-fichas-2027/v1', 'glosario', '[{"nombre": "Ingrediente Ficticio 329", "unidad_base": "g"}]'::jsonb, 'fichas', fichas)));
    t_i := extract(epoch from clock_timestamp() - t0) * 1000;
    raise exception using errcode = 'P0329', message = 'otra';
  exception when sqlstate 'P0329' then null; end;
  select array_agg(id) into ids from public.inv_receta_propuestas where id::text like '00000000-0000-4000-8331-%';
  t0 := clock_timestamp(); w := pg_temp.como('OW', format('public.recetario_propuestas_publicar(%L, ''p329a'', %L::uuid[])', pg_temp.k('L1'), ids)); t_p := extract(epoch from clock_timestamp() - t0) * 1000;
  v_b := pg_temp.guardar('OW', 'A', 'IG 3');
  update public.inv_receta_lineas l set insumo_id = null, subreceta_id = '00000000-0000-4000-8330-000000000001' where version_id = (v_b#>>'{}')::uuid;
  t0 := clock_timestamp(); u := pg_temp.como('OW', format('public.recetario_version_publicar(%L)', v_b#>>'{}')); t_u := extract(epoch from clock_timestamp() - t0) * 1000;
  perform pg_temp.retirar('A');
  t0 := clock_timestamp(); d := pg_temp.como('OW', format('public.inv_receta_lote_deshacer(%L)', pg_temp.k('L1'))); t_d := extract(epoch from clock_timestamp() - t0) * 1000;
  perform set_config('t329.p2', format('importar 199 fichas %s ms · publicar 199 en un lote %s ms · publicar una %s ms · deshacer el lote de 199 %s ms', round(t_i), round(t_p), round(t_u), round(t_d)), true);
  perform pg_temp.r('T01 con 199 fichas: importar, publicar y deshacer, cada uno en menos de 8 000 ms, y todo completo', greatest(t_i, t_p, t_d) < 8000 and t_u < 1000
    and (v->>'completas')::int = 199 and (w->>'publicadas')::int = 199 and pg_temp.ok(u) and (d->>'deshechos')::int = 199, left(concat_ws(' | ', v, w->>'publicadas', w->>'error', u, d), 600));
end $p2$;

do $fin$
declare v_ok int; v_n int; v_mal text; v_mut int; v_mm text; v_en int := 38; v_em int := 32;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok) into v_ok, v_n, v_mal from _r329;
  select count(*) filter (where cae), string_agg(mut, ' | ') filter (where cae is not true) into v_mut, v_mm from _m329;
  if v_ok < v_n or v_n <> v_en or v_mut <> v_em then
    raise exception '329-FALLAN: % de % (esperados %) · % · mutaciones que muerden % de % · % · P2 % · %', v_ok, v_n, v_en, v_mal, v_mut, v_em, v_mm, current_setting('t329.p2', true), current_setting('t329.azar', true);
  end if;
  raise exception '329-OK: % de % · % mutaciones muerden · P2 % · al azar: %', v_ok, v_n, v_mut, current_setting('t329.p2', true), current_setting('t329.azar', true);
end $fin$;
rollback;
