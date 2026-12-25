-- 246_pruebas · Recetario R2: esquema, permisos por rol/área/local, inmutabilidad, huella, sub-recetas, alérgenos,
-- fotos y P2 (300 recetas, 3000 líneas). Staging (o Postgres local) en UNA transacción descartada: aplica la 246, corre
-- la batería, aplica el rollback, comprueba lo que queda y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/246_pruebas.py (--armar imprime el SQL para el conector de staging; --mutar X rompe la 246
-- a propósito y cada mutación tiene que hacer caer sus casos, R41).
--
-- MARCADORES: «-- @@246@@» → cuerpo de la 246; «-- @@246R@@» → cuerpo del rollback (los dos sin begin/commit).
--
-- Todo ficticio. Locales p246a y p246b. Usuarios (JWT simulado): OW owner (el primero activo) · CO contador ·
-- MA manager de A · MB manager de B · CK cocina de A · BA barman de A · SA salonero de A · K0 cocina SIN local ·
-- PV proveedor de A.
begin;
-- @@246@@   (aquí va el cuerpo de la 246 sin begin/commit)
create temp table _r246 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r246 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k246 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k246 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k246 where k = p_k $f$;
create function pg_temp.g(p_k text, p jsonb) returns void language sql as $f$
  insert into _k246 (k, id, txt) values (p_k, case when jsonb_typeof(p) = 'string' then (p #>> '{}')::uuid
                                                     when p ? 'version_id' then (p->>'version_id')::uuid end, p::text)
  on conflict (k) do update set id = excluded.id, txt = excluded.txt $f$;
create function pg_temp.j(p_k text) returns jsonb language sql stable as $f$ select txt::jsonb from _k246 where k = p_k $f$;
create function pg_temp.exec(p_sql text) returns integer language plpgsql as $f$
declare n integer; begin execute p_sql; get diagnostics n = row_count; return n; end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;

insert into _k246 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8246-0000000000c0'), ('MA', '00000000-0000-4000-8246-0000000000a1'),
  ('MB', '00000000-0000-4000-8246-0000000000b1'), ('CK', '00000000-0000-4000-8246-0000000000c1'),
  ('BA', '00000000-0000-4000-8246-0000000000ba'), ('SA', '00000000-0000-4000-8246-00000000005a'),
  ('K0', '00000000-0000-4000-8246-0000000000c9'), ('PV', '00000000-0000-4000-8246-0000000000f1');

insert into public.locations (id, name) values ('p246a', 'Local Ficticio A'), ('p246b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k246 where k <> 'OW';
-- (el Postgres local de prueba no tiene «proveedor» en el enum: ahí PV es runner, que tampoco lee nada)
update public.profiles p set role = (case when x.rol = 'proveedor' and not exists (select 1 from pg_enum e
         where e.enumtypid = 'public.user_role'::regtype and e.enumlabel = 'proveedor') then 'runner' else x.rol end)::public.user_role,
       is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('CK', 'cocina'), ('BA', 'barman'),
               ('SA', 'salonero'), ('K0', 'cocina'), ('PV', 'proveedor')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k246 where k <> 'OW');
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p246a', true), (pg_temp.k('MB'), 'p246b', true), (pg_temp.k('CK'), 'p246a', true),
  (pg_temp.k('BA'), 'p246a', true), (pg_temp.k('SA'), 'p246a', true), (pg_temp.k('PV'), 'p246a', true);
-- storage: en staging ya están; en el Postgres local de prueba no (se descarta con el ROLLBACK)
grant usage on schema storage to anon, authenticated;
grant select, insert, delete on storage.objects to anon, authenticated;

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
create function pg_temp.c(p_k text, p_sql text) returns jsonb language sql as $f$
  select pg_temp.como(case when p_k is null then null else pg_temp.k(p_k) end, p_sql) $f$;
-- cuántas filas ve X en una tabla (o error)
create function pg_temp.n(p_k text, p_from text) returns jsonb language sql as $f$
  select pg_temp.c(p_k, 'select count(*) from ' || p_from) $f$;
-- líneas: [[k_insumo|null, k_sub|null, cantidad, unidad], …]
create function pg_temp.lin(p jsonb) returns jsonb language sql stable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('insumo_id', pg_temp.k(x->>0), 'subreceta_id', pg_temp.k(x->>1),
                                               'cantidad', x->2, 'unidad', x->>3) order by o), '[]'::jsonb)
    from jsonb_array_elements(p) with ordinality e(x, o) $f$;
create function pg_temp.guardar(p_quien text, p_receta text, p_local text, p_cab jsonb, p_lin jsonb, p_version uuid default null)
returns jsonb language sql as $f$
  select pg_temp.c(p_quien, format('public.recetario_version_guardar(%L::uuid, %L, %L::uuid, %L::jsonb, %L::jsonb)',
                                   pg_temp.k(p_receta), p_local, p_version, p_cab, pg_temp.lin(p_lin))) $f$;
create function pg_temp.publicar(p_quien text, p_version uuid, p_desde timestamptz default null) returns jsonb language sql as $f$
  select pg_temp.c(p_quien, format('public.recetario_version_publicar(%L::uuid, %L::timestamptz)', p_version, p_desde)) $f$;
create function pg_temp.receta(p_quien text, p_nombre text, p_area text, p_tipo text) returns jsonb language sql as $f$
  select pg_temp.c(p_quien, format('public.recetario_receta_guardar(null, %L, %L, %L)', p_nombre, p_area, p_tipo)) $f$;
create function pg_temp.insumo(p_quien text, p_nombre text, p_base text, p_ale text[]) returns jsonb language sql as $f$
  select pg_temp.c(p_quien, format('public.recetario_insumo_guardar(null, %L, %L, %L::text[])', p_nombre, p_base, p_ale)) $f$;

-- ── 1. anon y escritura directa ──────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('01 anon: sin privilegio de select en las seis tablas y cada lectura da 42501',
  bool_and(not has_table_privilege('anon', 'public.' || t, 'select') and pg_temp.err(pg_temp.n(null, 'public.' || t)) = '42501'),
  string_agg(t || '=' || pg_temp.n(null, 'public.' || t)::text, ' ; '))
  from unnest(array['inv_receta_categorias', 'inv_recetas', 'inv_receta_insumos', 'inv_receta_versiones',
                    'inv_receta_lineas', 'inv_receta_local', 'inv_receta_insumo_cambios']) t;
select pg_temp.r('02 anon: no ejecuta ninguna función del recetario',
  pg_temp.err(pg_temp.c(null, 'public.recetario_version_guardar(null, null, null, null, null)')) = '42501'
  and pg_temp.err(pg_temp.c(null, 'public.recetario_version_publicar(gen_random_uuid(), null)')) = '42501'
  and pg_temp.err(pg_temp.c(null, 'public._recetario_mis_locales()')) = '42501');
select pg_temp.r('03 authenticated: ningún privilegio de insert, update, delete ni truncate en las seis tablas',
  bool_and(not has_table_privilege('authenticated', 'public.' || t, 'insert')
           and not has_table_privilege('authenticated', 'public.' || t, 'update')
           and not has_table_privilege('authenticated', 'public.' || t, 'delete')
           and not has_table_privilege('authenticated', 'public.' || t, 'truncate')), string_agg(t, ','))
  from unnest(array['inv_receta_categorias', 'inv_recetas', 'inv_receta_insumos', 'inv_receta_versiones',
                    'inv_receta_lineas', 'inv_receta_local', 'inv_receta_insumo_cambios']) t;
select pg_temp.r('04 personal y owner que escriben directo en la tabla: 42501 (solo por función)',
  pg_temp.err(pg_temp.c('CK', $q$pg_temp.exec($s$insert into public.inv_receta_insumos (nombre, unidad_base) values ('Ficticio 246 directo', 'g')$s$)$q$)) = '42501'
  and pg_temp.err(pg_temp.c('BA', $q$pg_temp.exec($s$insert into public.inv_recetas (nombre, area, tipo) values ('Ficticio 246 directo', 'barra', 'plato')$s$)$q$)) = '42501'
  and pg_temp.err(pg_temp.c('OW', $q$pg_temp.exec($s$insert into public.inv_recetas (nombre, area, tipo) values ('Ficticio 246 directo', 'cocina', 'plato')$s$)$q$)) = '42501');

-- ── 2. Catálogo ficticio (por las funciones) ────────────────────────────────────────────────────────────────────
select pg_temp.g('CAT', pg_temp.c('OW', $q$public.recetario_categoria_guardar(null, 'cocina', 'Ficticia 246 calientes')$q$));
select pg_temp.g('I1', pg_temp.insumo('OW', 'Ficticio 246 pescado', 'g', array['pescado']));
select pg_temp.g('I2', pg_temp.insumo('MA', 'Ficticio 246 arroz', 'g', array[]::text[]));
select pg_temp.g('I3', pg_temp.insumo('OW', 'Ficticio 246 semilla', 'g', array['sesamo']));
select pg_temp.g('I4', pg_temp.insumo('OW', 'Ficticio 246 licor', 'ml', array[]::text[]));
select pg_temp.g('I5', pg_temp.insumo('OW', 'Ficticia 246 botella', 'ud', array[]::text[]));
select pg_temp.g('P', pg_temp.receta('OW', 'Ficticia 246 salsa', 'cocina', 'preparacion'));
select pg_temp.g('R1', pg_temp.receta('OW', 'Ficticio 246 plato', 'cocina', 'plato'));
select pg_temp.g('R2', pg_temp.receta('OW', 'Ficticio 246 coctel', 'barra', 'plato'));
select pg_temp.g('RV', pg_temp.receta('OW', 'Ficticia 246 cerveza', 'barra', 'reventa'));
select pg_temp.g('RX', pg_temp.receta('MA', 'Ficticio 246 sin local', 'cocina', 'plato'));
select pg_temp.c('OW', format('public.recetario_local_activar(%L::uuid, ''p246a'', true)', pg_temp.k(x)))
  from unnest(array['P', 'R1', 'R2', 'RV']) x;
select pg_temp.r('05a catálogo armado por las funciones (owner y manager)',
  (select count(*) from _k246 where k in ('CAT', 'I1', 'I2', 'I3', 'I4', 'P', 'R1', 'R2', 'RV', 'RX') and id is not null) = 10,
  (select string_agg(k || '=' || coalesce(txt, '?'), ' ; ') from _k246 where k in ('CAT', 'I1', 'I2', 'I3', 'I4', 'P', 'R1', 'R2', 'RV', 'RX')));

-- P (preparación base): rinde 500 g, insumo semilla
select pg_temp.g('VP', pg_temp.guardar('OW', 'P', null, '{"rinde_cantidad": 500, "rinde_unidad": "g", "alergenos": ["sesamo"], "pasos": [{"texto": "Mezclar"}]}',
                                       '[["I3", null, 20, "g"], ["I2", null, 480, "g"]]'));
select pg_temp.g('PUBP', pg_temp.publicar('OW', pg_temp.k('VP')));

-- ── 3. Línea: insumo O sub-receta ─────────────────────────────────────────────────────────────────────────────────
select pg_temp.g('VDOBLE', pg_temp.guardar('OW', 'R1', 'p246b', '{}', '[["I1", null, 10, "g"]]'));
create function pg_temp.directo(p_sql text) returns text language plpgsql as $f$
begin execute p_sql; return 'ok'; exception when others then return sqlstate; end $f$;
select pg_temp.r('05 una línea con insumo Y sub-receta a la vez se rechaza (directo en la tabla y por la función)',
  pg_temp.directo(format('insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad) values (%L, 9, %L, %L, 5, ''g'')',
                         pg_temp.k('VDOBLE'), pg_temp.k('I1'), pg_temp.k('P'))) = '23514'
  and pg_temp.directo(format('insert into public.inv_receta_lineas (version_id, orden, cantidad, unidad) values (%L, 8, 5, ''g'')', pg_temp.k('VDOBLE'))) = '23514'
  and pg_temp.err(pg_temp.c('OW', format('public.recetario_version_guardar(%L::uuid, ''p246b'', null, ''{}''::jsonb, %L::jsonb)', pg_temp.k('R1'),
        jsonb_build_array(jsonb_build_object('insumo_id', pg_temp.k('I1'), 'subreceta_id', pg_temp.k('P'), 'cantidad', 5, 'unidad', 'g'))))) = '23514',
  pg_temp.j('VDOBLE')::text);
select pg_temp.c('OW', format('public.recetario_borrador_descartar(%L::uuid)', pg_temp.k('VDOBLE')));

-- ── 4. Publicar, huella e inmutabilidad ───────────────────────────────────────────────────────────────────────────
select pg_temp.g('V1', pg_temp.guardar('OW', 'R1', null, '{"alergenos": ["pescado", "sesamo"], "pasos": [{"texto": "Cortar"}], "pcc": [{"texto": "Frío", "limite": "5 C"}]}',
                                       '[["I1", null, 120, "g"], [null, "P", 30, "g"], ["I2", null, 1, "a_gusto"]]'));
select pg_temp.g('PUB1', pg_temp.publicar('OW', pg_temp.k('V1'), now() + interval '2 days'));
select pg_temp.g('PUB1b', pg_temp.publicar('OW', pg_temp.k('V1')));
select pg_temp.g('V1c', pg_temp.guardar('OW', 'R1', null, '{"alergenos": ["sesamo", "pescado"], "pasos": [{"texto": "Cortar"}], "pcc": [{"texto": "Frío", "limite": "5 C"}]}',
                                        '[["I1", null, 120.0, "g"], [null, "P", 30, "g"], ["I2", null, 1, "a_gusto"]]'));
select pg_temp.g('PUB1c', pg_temp.publicar('OW', pg_temp.k('V1c')));
select pg_temp.r('06 publicar: v1 publicada con vigente_desde futura guardada en la versión',
  pg_temp.j('PUB1')->>'resultado' = 'publicada' and (pg_temp.j('PUB1')->>'numero')::int = 1
  and (select abs(extract(epoch from v.vigente_desde - (now() + interval '2 days'))) < 5 from public.inv_receta_versiones v where v.id = pg_temp.k('V1')),
  pg_temp.j('PUB1')::text);
select pg_temp.r('07 publicar dos veces el mismo contenido = UNA versión (la misma, otra vez «ya_publicada»; un borrador idéntico, «sin_cambios»)',
  pg_temp.j('PUB1b')->>'resultado' = 'ya_publicada' and pg_temp.j('PUB1c')->>'resultado' = 'sin_cambios'
  and (pg_temp.j('PUB1c')->>'version_id')::uuid = pg_temp.k('V1')
  and (select count(*) from public.inv_receta_versiones where receta_id = pg_temp.k('R1') and location_id is null) = 1,
  pg_temp.j('PUB1b')::text || ' ' || pg_temp.j('PUB1c')::text);
select pg_temp.r('08 versión publicada: update, delete, cambio o alta de líneas y truncate se rechazan en la base',
  pg_temp.directo(format('update public.inv_receta_versiones set notas = ''x'' where id = %L', pg_temp.k('V1'))) = '42501'
  and pg_temp.directo(format('delete from public.inv_receta_versiones where id = %L', pg_temp.k('V1'))) = '42501'
  and pg_temp.directo(format('update public.inv_receta_lineas set cantidad = 1 where version_id = %L', pg_temp.k('V1'))) = '42501'
  and pg_temp.directo(format('delete from public.inv_receta_lineas where version_id = %L', pg_temp.k('V1'))) = '42501'
  and pg_temp.directo(format('insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad) values (%L, 50, %L, 1, ''g'')', pg_temp.k('V1'), pg_temp.k('I2'))) = '42501'
  and pg_temp.directo('truncate public.inv_receta_lineas cascade') = '42501'
  and pg_temp.err(pg_temp.guardar('OW', 'R1', null, '{}', '[["I2", null, 1, "g"]]', pg_temp.k('V1'))) = '42501');

-- ── 5. Numeración por ámbito, base solo owner, variante por local ─────────────────────────────────────────────────
select pg_temp.g('V2', pg_temp.guardar('OW', 'R1', null, '{"alergenos": ["pescado", "sesamo"], "pasos": [{"texto": "Cortar fino"}]}',
                                       '[["I1", null, 110, "g"], [null, "P", 30, "g"]]'));
select pg_temp.g('PUB2', pg_temp.publicar('OW', pg_temp.k('V2'), now() + interval '3 days'));
select pg_temp.g('MAbase', pg_temp.guardar('MA', 'R1', null, '{}', '[["I1", null, 1, "g"]]'));
select pg_temp.g('VA', pg_temp.guardar('MA', 'R1', 'p246a', '{"alergenos": ["pescado", "sesamo"], "pasos": [{"texto": "Variante A"}]}',
                                       '[["I1", null, 100, "g"], [null, "P", 30, "g"]]'));
select pg_temp.g('PUBA', pg_temp.publicar('MA', pg_temp.k('VA')));
select pg_temp.g('MAenB', pg_temp.guardar('MA', 'R1', 'p246b', '{}', '[["I1", null, 1, "g"]]'));
select pg_temp.g('VB', pg_temp.guardar('MB', 'R1', 'p246b', '{"alergenos": null}', '[["I1", null, 90, "g"]]'));
select pg_temp.g('MApubB', pg_temp.publicar('MA', pg_temp.k('VB')));
select pg_temp.g('MApubBase', pg_temp.publicar('MA', pg_temp.k('V2')));
select pg_temp.g('PUBB', pg_temp.publicar('MB', pg_temp.k('VB')));
select pg_temp.r('09 numeración por ámbito: base v1 → v2; variante del local A arranca en v1',
  (pg_temp.j('PUB2')->>'numero')::int = 2 and (pg_temp.j('PUBA')->>'numero')::int = 1 and pg_temp.j('PUBA')->>'resultado' = 'publicada',
  pg_temp.j('PUB2')::text || ' ' || pg_temp.j('PUBA')::text);
select pg_temp.r('10 base solo owner (manager: 42501 al guardar borrador de base); manager publica la variante de SU local y no la de otro',
  pg_temp.err(pg_temp.j('MAbase')) = '42501' and pg_temp.err(pg_temp.j('MAenB')) = '42501'
  and pg_temp.err(pg_temp.j('MApubB')) = '42501' and pg_temp.j('VB') ? 'error' is false and pg_temp.j('PUBB')->>'resultado' = 'publicada',
  concat_ws(' ', pg_temp.j('MAbase'), pg_temp.j('MAenB'), pg_temp.j('MApubB')));
select pg_temp.g('VPAS', pg_temp.guardar('OW', 'R2', null, '{}', '[["I4", null, 2, "oz"]]'));
select pg_temp.r('11 vigente_desde pasada: se rechaza (22023); la versión sigue en borrador',
  pg_temp.err(pg_temp.publicar('OW', pg_temp.k('VPAS'), now() - interval '1 day')) = '22023'
  and (select estado from public.inv_receta_versiones where id = pg_temp.k('VPAS')) = 'borrador');
select pg_temp.g('PUBR2', pg_temp.publicar('OW', pg_temp.k('VPAS')));
select pg_temp.g('VBOR', pg_temp.guardar('OW', 'R1', null, '{"notas": "borrador abierto"}', '[["I2", null, 5, "g"]]'));
select pg_temp.g('VBOR2', pg_temp.guardar('OW', 'R1', null, '{"notas": "borrador abierto 2"}', '[["I2", null, 6, "g"]]'));
select pg_temp.r('12a un borrador abierto por persona, receta y ámbito (guardar otra vez actualiza el mismo)',
  pg_temp.k('VBOR') = pg_temp.k('VBOR2')
  and (select count(*) from public.inv_receta_versiones where receta_id = pg_temp.k('R1') and location_id is null and estado = 'borrador') = 1);

-- ── 6. Lectura por rol, área y local ──────────────────────────────────────────────────────────────────────────────
create function pg_temp.ve(p_k text, p_version text) returns boolean language sql as $f$
  select (pg_temp.c(p_k, format('select count(*) from public.inv_receta_versiones where id = %L', pg_temp.k(p_version))) #>> '{}') = '1' $f$;
select pg_temp.r('12 cocina de A: ve la base y la variante de A publicadas de cocina; no ve borradores, ni barra, ni la variante PUBLICADA de B, ni lo no activo en A',
  pg_temp.ve('CK', 'V1') and pg_temp.ve('CK', 'V2') and pg_temp.ve('CK', 'VA') and pg_temp.ve('CK', 'VP')
  and not pg_temp.ve('CK', 'VBOR') and not pg_temp.ve('CK', 'VPAS') and not pg_temp.ve('CK', 'VB')
  and (pg_temp.n('CK', format('public.inv_recetas where id = %L', pg_temp.k('RX'))) #>> '{}') = '0'
  and (pg_temp.n('CK', format('public.inv_recetas where id in (%L, %L)', pg_temp.k('R2'), pg_temp.k('RV'))) #>> '{}') = '0'
  and (pg_temp.n('CK', format('public.inv_receta_lineas where version_id = %L', pg_temp.k('V1'))) #>> '{}') = '3'
  and (pg_temp.n('CK', format('public.inv_receta_lineas where version_id = %L', pg_temp.k('VBOR'))) #>> '{}') = '0',
  concat_ws(' ', pg_temp.ve('CK', 'V1'), pg_temp.ve('CK', 'VA'), pg_temp.ve('CK', 'VBOR'), pg_temp.ve('CK', 'VB')));
select pg_temp.r('13 barman de A: ve barra (R2 publicada) y no cocina',
  pg_temp.ve('BA', 'VPAS') and not pg_temp.ve('BA', 'V1') and not pg_temp.ve('BA', 'VP')
  and (pg_temp.n('BA', 'public.inv_receta_categorias where nombre like ''Ficticia 246%''') #>> '{}') = '0');
-- Con la 292 (D-RC-2, decisión del dueño 20-dic) el contador escribe y publica como el owner y crea recetas: el caso
-- mira qué migración hay (en una base sin la 292, la regla de la 246: el contador no escribe).
select pg_temp.r('14 contador: lee todo (borradores incluidos); escribe solo con la 292 (D-RC-2); manager de A ve el borrador de base del owner',
  pg_temp.ve('CO', 'VBOR') and pg_temp.ve('CO', 'VB') and pg_temp.ve('CO', 'V1') and pg_temp.ve('MA', 'VBOR') and not pg_temp.ve('MA', 'VB')
  and case when to_regclass('public.inv_receta_retiros') is null
           then pg_temp.err(pg_temp.guardar('CO', 'R1', 'p246a', '{}', '[["I1", null, 1, "g"]]')) = '42501'
                and pg_temp.err(pg_temp.receta('CO', 'Ficticio 246 contador', 'cocina', 'plato')) = '42501'
           else pg_temp.err(pg_temp.guardar('CO', 'R1', 'p246b', '{}', '[["I1", null, 1, "g"]]')) = 'ACEPTÓ'
                and pg_temp.err(pg_temp.receta('CO', 'Ficticio 246 contador', 'cocina', 'plato')) = 'ACEPTÓ' end);
select pg_temp.r('15 salonero, cocina SIN local y proveedor: no ven nada en ninguna tabla',
  bool_and((pg_temp.n(u, 'public.' || t) #>> '{}') = '0'), string_agg(u || '.' || t || '=' || pg_temp.n(u, 'public.' || t)::text, ' ; '))
  from unnest(array['SA', 'K0', 'PV']) u,
       unnest(array['inv_receta_categorias', 'inv_recetas', 'inv_receta_insumos', 'inv_receta_versiones', 'inv_receta_lineas', 'inv_receta_local',
                    'inv_receta_insumo_cambios']) t;
select pg_temp.r('15b personal no escribe por las funciones (cocina, barman)',
  pg_temp.err(pg_temp.guardar('CK', 'R1', 'p246a', '{}', '[["I1", null, 1, "g"]]')) = '42501'
  and pg_temp.err(pg_temp.publicar('BA', pg_temp.k('VBOR'))) = '42501'
  and pg_temp.err(pg_temp.insumo('CK', 'Ficticio 246 cocina crea', 'g', array[]::text[])) = '42501'
  and pg_temp.err(pg_temp.c('CK', format('public.recetario_local_activar(%L::uuid, ''p246a'', false)', pg_temp.k('R1')))) = '42501'
  and pg_temp.err(pg_temp.c('MA', format('public.recetario_receta_guardar(%L::uuid, ''x'', ''cocina'', ''plato'')', pg_temp.k('R1')))) = '42501');

-- ── 7. Unidades (R1: oz de receta = 30 ml) ───────────────────────────────────────────────────────────────────────
select pg_temp.r('16 unidades: oz = 30 ml; «taza» se rechaza; «a gusto» sin cantidad sí; ml sin cantidad no',
  (select mult from public._recetario_unidad('oz')) = 30 and (select base from public._recetario_unidad('oz')) = 'ml'
  and (select mult from public._recetario_unidad('dash')) is null
  and pg_temp.err(pg_temp.guardar('OW', 'R2', 'p246a', '{}', '[["I4", null, 1, "taza"]]')) = '23514'
  and pg_temp.err(pg_temp.guardar('OW', 'R2', 'p246a', '{}', '[["I4", null, null, "ml"]]')) = '23514'
  and not (pg_temp.guardar('OW', 'R2', 'p246a', '{}', '[["I4", null, null, "a_gusto"], ["I4", null, 2, "dash"]]') ? 'error'));

-- ── 8. Sub-recetas: ciclo, profundidad y tipo ─────────────────────────────────────────────────────────────────────
select pg_temp.g('P2', pg_temp.receta('OW', 'Ficticia 246 base 2', 'cocina', 'preparacion'));
select pg_temp.g('VP2', pg_temp.guardar('OW', 'P2', null, '{"rinde_cantidad": 1, "rinde_unidad": "kg"}', '[[null, "P", 100, "g"]]'));
select pg_temp.publicar('OW', pg_temp.k('VP2'));
select pg_temp.g('C1', pg_temp.receta('OW', 'Ficticia 246 c1', 'cocina', 'preparacion'));
select pg_temp.g('C2', pg_temp.receta('OW', 'Ficticia 246 c2', 'cocina', 'preparacion'));
select pg_temp.g('C3', pg_temp.receta('OW', 'Ficticia 246 c3', 'cocina', 'preparacion'));
select pg_temp.g('C4', pg_temp.receta('OW', 'Ficticia 246 c4', 'cocina', 'preparacion'));
select pg_temp.g('C5', pg_temp.receta('OW', 'Ficticia 246 c5', 'cocina', 'preparacion'));
select pg_temp.g('C6', pg_temp.receta('OW', 'Ficticia 246 c6', 'cocina', 'preparacion'));
select pg_temp.publicar('OW', (pg_temp.guardar('OW', 'C6', null, '{"rinde_cantidad": 1, "rinde_unidad": "g"}', '[["I2", null, 1, "g"]]') #>> '{}')::uuid);
select pg_temp.publicar('OW', (pg_temp.guardar('OW', 'C5', null, '{"rinde_cantidad": 1, "rinde_unidad": "g"}', '[[null, "C6", 1, "g"]]') #>> '{}')::uuid);
select pg_temp.publicar('OW', (pg_temp.guardar('OW', 'C4', null, '{"rinde_cantidad": 1, "rinde_unidad": "g"}', '[[null, "C5", 1, "g"]]') #>> '{}')::uuid);
select pg_temp.publicar('OW', (pg_temp.guardar('OW', 'C3', null, '{"rinde_cantidad": 1, "rinde_unidad": "g"}', '[[null, "C4", 1, "g"]]') #>> '{}')::uuid);
select pg_temp.publicar('OW', (pg_temp.guardar('OW', 'C2', null, '{"rinde_cantidad": 1, "rinde_unidad": "g"}', '[[null, "C3", 1, "g"]]') #>> '{}')::uuid);
select pg_temp.r('17 sub-recetas: ciclo (P → P2 → P) y a sí misma se rechazan; 4 niveles sí (C3→C4→C5→C6) y 5 no (C2→…→C6); un plato no es sub-receta',
  pg_temp.guardar('OW', 'P', null, '{"rinde_cantidad": 500, "rinde_unidad": "g"}', '[[null, "P2", 10, "g"]]')->>'error' like '22023:%ciclo%'
  and pg_temp.guardar('OW', 'P2', 'p246a', '{"rinde_cantidad": 1, "rinde_unidad": "g"}', '[[null, "P2", 10, "g"]]')->>'error' like '22023:%ciclo%'
  and not (pg_temp.guardar('OW', 'C1', null, '{"rinde_cantidad": 1, "rinde_unidad": "g"}', '[[null, "C3", 1, "g"]]') ? 'error')
  and pg_temp.guardar('OW', 'R1', 'p246b', '{}', '[[null, "C3", 1, "g"]]') ? 'error' is false
  and pg_temp.guardar('OW', 'C1', null, '{"rinde_cantidad": 1, "rinde_unidad": "g"}', '[[null, "C2", 1, "g"]]')->>'error' like '22023:%profundidad%'
  and pg_temp.err(pg_temp.guardar('OW', 'R2', 'p246b', '{}', '[[null, "R1", 1, "ud"]]')) = '22023',
  pg_temp.guardar('OW', 'P', null, '{"rinde_cantidad": 500, "rinde_unidad": "g"}', '[[null, "P2", 10, "g"]]')::text);

-- ── 9. Reventa ───────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('18 reventa: dos líneas o una sub-receta se rechazan; sin líneas no se publica; una línea de insumo sí',
  pg_temp.err(pg_temp.guardar('OW', 'RV', null, '{}', '[["I5", null, 1, "ud"], ["I5", null, 1, "ud"]]')) = '22023'
  and pg_temp.err(pg_temp.guardar('OW', 'RV', null, '{}', '[[null, "P", 1, "g"]]')) = '22023'
  and pg_temp.err(pg_temp.publicar('OW', (pg_temp.guardar('OW', 'RV', null, '{}', '[]') #>> '{}')::uuid)) = '22023'
  and pg_temp.publicar('OW', (pg_temp.guardar('OW', 'RV', null, '{"alergenos": []}', '[["I5", null, 1, "ud"]]') #>> '{}')::uuid)->>'resultado' = 'publicada');

-- ── 10. Alérgenos derivados (R11) ────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('19 alérgeno de un insumo (o de la sub-receta) sin declarar: no se publica; «por confirmar» (null) sí',
  pg_temp.publicar('OW', (pg_temp.guardar('OW', 'R1', 'p246b', '{"alergenos": ["huevo"]}', '[["I1", null, 5, "g"]]') #>> '{}')::uuid)->>'error' like '22023:%pescado%'
  and pg_temp.publicar('OW', (pg_temp.guardar('OW', 'R1', 'p246b', '{"alergenos": ["pescado"]}', '[["I1", null, 5, "g"], [null, "P", 5, "g"]]') #>> '{}')::uuid)->>'error' like '22023:%sesamo%'
  and pg_temp.publicar('OW', (pg_temp.guardar('OW', 'R1', 'p246b', '{"alergenos": null}', '[["I1", null, 5, "g"], [null, "P", 5, "g"]]') #>> '{}')::uuid)->>'resultado' = 'publicada'
  and pg_temp.err(pg_temp.guardar('OW', 'R2', 'p246b', '{"alergenos": ["polen"]}', '[["I4", null, 1, "ml"]]')) = '22023');

-- ── 11. Sin plata ────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('20 sin plata: ninguna columna de precio/costo/monto/merma y las únicas numéricas son cantidad y rinde_cantidad',
  not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name like 'inv_receta%'
               and column_name ~* '(precio|costo|monto|crc|usd|importe|total|merma|margen)')
  and (select array_agg(table_name || '.' || column_name order by table_name, column_name) from information_schema.columns
        where table_schema = 'public' and table_name in ('inv_recetas', 'inv_receta_categorias', 'inv_receta_versiones', 'inv_receta_lineas',
                                                         'inv_receta_insumos', 'inv_receta_local')
          and data_type in ('numeric', 'money', 'double precision', 'real'))
      = array['inv_receta_lineas.cantidad', 'inv_receta_versiones.rinde_cantidad']);

-- ── 12. Fotos ────────────────────────────────────────────────────────────────────────────────────────────────────
-- la foto de V2 (publicada): se pone en el objeto como lo haría el cliente al subirla; V2 ya no cambia, así que se prueba
-- con una versión NUEVA de la base que la lleva
select pg_temp.g('VF', pg_temp.guardar('OW', 'R1', null,
  format('{"alergenos": ["pescado", "sesamo"], "foto_path": "base/%s/f1.webp"}', pg_temp.k('R1'))::jsonb, '[["I1", null, 111, "g"], [null, "P", 30, "g"]]'));
select pg_temp.g('FOTOSUBE', pg_temp.c('OW', format($q$pg_temp.exec($s$insert into storage.objects (bucket_id, name) values ('recetario-fotos', 'base/%s/f1.webp')$s$)$q$, pg_temp.k('R1'))));
select pg_temp.g('PUBF', pg_temp.publicar('OW', pg_temp.k('VF')));
-- cada intento en su sentencia (un AND no fija el orden). El borrado se prueba como lo hace la API de Storage
-- (storage.allow_delete_query, dentro de la transacción descartada): en staging, storage.protect_delete frena el SQL directo.
select pg_temp.g('F_CKSUBE', pg_temp.c('CK', format($q$pg_temp.exec($s$insert into storage.objects (bucket_id, name) values ('recetario-fotos', 'p246a/%s/c.webp')$s$)$q$, pg_temp.k('R1'))));
select pg_temp.g('F_MASUBE', pg_temp.c('MA', format($q$pg_temp.exec($s$insert into storage.objects (bucket_id, name) values ('recetario-fotos', 'p246a/%s/m.webp')$s$)$q$, pg_temp.k('R1'))));
select pg_temp.g('F_MABASE', pg_temp.c('MA', format($q$pg_temp.exec($s$insert into storage.objects (bucket_id, name) values ('recetario-fotos', 'base/%s/m.webp')$s$)$q$, pg_temp.k('R1'))));
select set_config('storage.allow_delete_query', 'true', true);
select pg_temp.g('F_OWBORRA', pg_temp.c('OW', format($q$pg_temp.exec($s$delete from storage.objects where bucket_id = 'recetario-fotos' and name = 'base/%s/f1.webp'$s$)$q$, pg_temp.k('R1'))));
select pg_temp.g('F_MABORRA', pg_temp.c('MA', format($q$pg_temp.exec($s$delete from storage.objects where bucket_id = 'recetario-fotos' and name = 'p246a/%s/m.webp'$s$)$q$, pg_temp.k('R1'))));
select set_config('storage.allow_delete_query', 'false', true);
select pg_temp.r('21 fotos: bucket privado; cocina de A lee la foto de una versión que ve; barman, salonero y anon no; personal no sube; manager sube a su local y no a la base; la foto publicada no se borra (la de un borrador sí)',
  (select not public and file_size_limit = 2097152 from storage.buckets where id = 'recetario-fotos')
  and (pg_temp.j('FOTOSUBE') #>> '{}') = '1'
  and (pg_temp.n('CK', format('storage.objects where bucket_id = ''recetario-fotos'' and name = ''base/%s/f1.webp''', pg_temp.k('R1'))) #>> '{}') = '1'
  and (pg_temp.n('BA', 'storage.objects where bucket_id = ''recetario-fotos''') #>> '{}') = '0'
  and (pg_temp.n('SA', 'storage.objects where bucket_id = ''recetario-fotos''') #>> '{}') = '0'
  and coalesce(pg_temp.n(null, 'storage.objects where bucket_id = ''recetario-fotos''') #>> '{}', '0') in ('0')
  and pg_temp.err(pg_temp.j('F_CKSUBE')) = '42501' and (pg_temp.j('F_MASUBE') #>> '{}') = '1' and pg_temp.err(pg_temp.j('F_MABASE')) = '42501'
  and (pg_temp.j('F_OWBORRA') #>> '{}') = '0' and (pg_temp.j('F_MABORRA') #>> '{}') = '1'
  and pg_temp.j('PUBF')->>'resultado' = 'publicada',
  jsonb_build_object('sube', pg_temp.j('FOTOSUBE'), 'pub', pg_temp.j('PUBF')->>'resultado', 'cksube', pg_temp.j('F_CKSUBE'), 'masube', pg_temp.j('F_MASUBE'),
    'mabase', pg_temp.j('F_MABASE'), 'owborra', pg_temp.j('F_OWBORRA'), 'maborra', pg_temp.j('F_MABORRA'),
    'ck', pg_temp.n('CK', 'storage.objects where bucket_id = ''recetario-fotos'''),
    'ba', pg_temp.n('BA', 'storage.objects where bucket_id = ''recetario-fotos'''),
    'sa', pg_temp.n('SA', 'storage.objects where bucket_id = ''recetario-fotos'''),
    'anon', pg_temp.n(null, 'storage.objects where bucket_id = ''recetario-fotos'''),
    'bucket', (select jsonb_build_object('public', public, 'limite', file_size_limit) from storage.buckets where id = 'recetario-fotos'))::text);

-- ── 12b. Ronda 2: unidad de la línea compatible con el insumo; insumo usado por una ficha publicada ─────────────────
select pg_temp.r('24 unidad de la línea: ml sobre un insumo en g se rechaza con su mensaje; kg sobre g, oz sobre ml y pizca sobre g pasan',
  pg_temp.guardar('OW', 'R2', 'p246b', '{}', '[["I1", null, 5, "ml"]]')->>'error' like '22023:la unidad de la línea no es compatible con el insumo%'
  and pg_temp.err(pg_temp.guardar('OW', 'R2', 'p246b', '{}', '[["I5", null, 5, "g"]]')) = '22023'
  and not (pg_temp.guardar('OW', 'R2', 'p246b', '{}', '[["I1", null, 1, "kg"], ["I4", null, 2, "oz"], ["I1", null, 1, "pizca"], ["I4", null, null, "a_gusto"]]') ? 'error')
  and pg_temp.directo(format('update public.inv_receta_lineas set unidad = ''ml'' where version_id = %L and insumo_id = %L', pg_temp.k('V1'), pg_temp.k('I1'))) = '42501',
  pg_temp.guardar('OW', 'R2', 'p246b', '{}', '[["I1", null, 5, "ml"]]')::text);
select pg_temp.g('I6', pg_temp.insumo('OW', 'Ficticio 246 sin uso', 'g', array[]::text[]));
select pg_temp.g('CAMBIA_BASE', pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''Ficticio 246 pescado'', ''ml'', array[''pescado''])', pg_temp.k('I1'))));
select pg_temp.g('CAMBIA_ALE', pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''Ficticio 246 pescado'', ''g'', array[''pescado'', ''soja''])', pg_temp.k('I1'))));
select pg_temp.g('CAMBIA_LIBRE', pg_temp.c('OW', format('public.recetario_insumo_guardar(%L::uuid, ''Ficticio 246 sin uso'', ''ml'', array[]::text[])', pg_temp.k('I6'))));
select pg_temp.r('25 insumo en una ficha publicada: no cambia de unidad base (42501); sus alérgenos sí y queda registrado (en uso); uno sin uso cambia; el registro solo inserta y lo lee gerencia, no el personal',
  pg_temp.err(pg_temp.j('CAMBIA_BASE')) = '42501' and not (pg_temp.j('CAMBIA_ALE') ? 'error') and not (pg_temp.j('CAMBIA_LIBRE') ? 'error')
  and (select unidad_base from public.inv_receta_insumos where id = pg_temp.k('I1')) = 'g'
  and exists (select 1 from public.inv_receta_insumo_cambios where insumo_id = pg_temp.k('I1') and campo = 'alergenos'
                and antes = 'pescado' and despues = 'pescado,soja' and en_uso and hecho_por = pg_temp.k('OW'))
  and exists (select 1 from public.inv_receta_insumo_cambios where insumo_id = pg_temp.k('I6') and campo = 'unidad_base' and not en_uso)
  and not exists (select 1 from public.inv_receta_insumo_cambios where insumo_id = pg_temp.k('I1') and campo = 'unidad_base')
  and pg_temp.directo(format('delete from public.inv_receta_insumo_cambios where insumo_id = %L', pg_temp.k('I1'))) = '42501'
  and (pg_temp.n('MA', 'public.inv_receta_insumo_cambios') #>> '{}')::int >= 2
  and (pg_temp.n('CK', 'public.inv_receta_insumo_cambios') #>> '{}') = '0',
  concat_ws(' ', pg_temp.j('CAMBIA_BASE'), pg_temp.j('CAMBIA_ALE'), pg_temp.j('CAMBIA_LIBRE'), pg_temp.n('MA', 'public.inv_receta_insumo_cambios')));

-- ── 13. P2: volumen ficticio (300 recetas, 3000 líneas) ──────────────────────────────────────────────────────────
-- Siembra DIRECTA (dueño de la tabla, dentro de la transacción descartada): 200 insumos, 300 recetas de cocina activas
-- en A con su base publicada de 10 líneas. Después se mide la lectura completa del personal y un guardar + publicar.
do $sem$
declare i int; v uuid; r uuid; ins uuid[];
begin
  ins := '{}';
  for i in 1..200 loop
    insert into public.inv_receta_insumos (nombre, unidad_base, alergenos) values ('Ficticio 246 vol ' || i, 'g',
      case when i % 20 = 0 then array['soja'] else '{}' end) returning id into v;
    ins := array_append(ins, v);
  end loop;
  for i in 1..300 loop
    insert into public.inv_recetas (nombre, area, tipo) values ('Ficticia 246 vol ' || i, 'cocina', 'plato') returning id into r;
    insert into public.inv_receta_local (receta_id, location_id) values (r, 'p246a');
    insert into public.inv_receta_versiones (receta_id, location_id, creado_por, pasos, pcc)
    values (r, null, (select id from _k246 where k = 'OW'), '[{"texto": "uno"}, {"texto": "dos"}]', '[{"texto": "frío"}]') returning id into v;
    insert into public.inv_receta_lineas (version_id, orden, insumo_id, cantidad, unidad)
    select v, o, ins[1 + ((i * 7 + o) % 200)], 10 + o, 'g' from generate_series(0, 9) o;
    update public.inv_receta_versiones set estado = 'publicada', numero = 1, vigente_desde = now(), huella = md5(v::text),
           publicado_por = creado_por, publicado_en = now() where id = v;
  end loop;
end $sem$;
analyze public.inv_recetas; analyze public.inv_receta_versiones; analyze public.inv_receta_lineas; analyze public.inv_receta_local;
analyze public.inv_receta_insumos;
create function pg_temp.ms(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r jsonb;
begin
  r := pg_temp.c(p_k, p_sql);
  return jsonb_build_object('r', case when r ? 'error' then r->>'error' else left(r::text, 60) end,
                            'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $f$;
select pg_temp.g('P2LEE', pg_temp.ms('CK', $q$(select count(*) from public.inv_receta_versiones v join public.inv_receta_lineas l on l.version_id = v.id
  join public.inv_recetas r on r.id = v.receta_id join public.inv_receta_insumos i on i.id = l.insumo_id where v.estado = 'publicada')$q$));
select pg_temp.g('P2LEEOW', pg_temp.ms('OW', $q$(select count(*) from public.inv_receta_versiones v join public.inv_receta_lineas l on l.version_id = v.id)$q$));
select pg_temp.g('P2GUARDA', pg_temp.ms('OW', format('public.recetario_version_guardar(%L::uuid, null, null, %L::jsonb, %L::jsonb)',
  (select id from public.inv_recetas where nombre = 'Ficticia 246 vol 150'), '{"alergenos": null}',
  (select jsonb_agg(jsonb_build_object('insumo_id', id, 'cantidad', 5, 'unidad', 'g')) from (select id from public.inv_receta_insumos where nombre like 'Ficticio 246 vol %' limit 10) z))));
select pg_temp.g('P2PUBLICA', pg_temp.ms('OW', format('public.recetario_version_publicar(%L::uuid, null)', (pg_temp.j('P2GUARDA')->>'r')::jsonb #>> '{}')));
select pg_temp.r('22 P2 (300 recetas, 3000 líneas): lectura completa del personal < 1000 ms (≥ 3000 líneas); guardar y publicar < 500 ms',
  (pg_temp.j('P2LEE')->>'ms')::numeric < 1000 and ((pg_temp.j('P2LEE')->>'r')::numeric) >= 3000
  and (pg_temp.j('P2GUARDA')->>'ms')::numeric < 500 and (pg_temp.j('P2PUBLICA')->>'ms')::numeric < 500
  and pg_temp.j('P2PUBLICA')->>'r' like '%publicada%',
  jsonb_build_object('lee_cocina', pg_temp.j('P2LEE'), 'lee_owner', pg_temp.j('P2LEEOW'), 'guardar', pg_temp.j('P2GUARDA'),
                     'publicar', pg_temp.j('P2PUBLICA'))::text);

-- ── 14. Rollback ─────────────────────────────────────────────────────────────────────────────────────────────────
-- @@246R@@   (aquí va el cuerpo de scripts/sql/246_rollback.sql sin begin/commit)
select pg_temp.r('23 rollback: no queda ninguna función ni política de la 246; las tablas con filas de personas y el bucket con archivos se conservan',
  not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
               and p.proname ~ '^_?recetario_' and p.proname not in ('_recetario_alergenos_ok', '_recetario_solo_inserta'))
  and not exists (select 1 from pg_policies where policyname like 'recetario_fotos_%' or policyname like 'inv_receta%')
  and to_regclass('public.inv_receta_versiones') is not null
  and exists (select 1 from storage.buckets where id = 'recetario-fotos'));

-- Resultado (corto: el detalle solo si falla o es la medición P2)
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', case when ok is not true or caso like '22 %' then detalle end) order by n) from _r246;

do $$
declare
  r record;
  v_esp constant int := 28;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r246 where ok is not true order by n loop
    raise warning '246 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r246;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '246 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '246 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '246-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
