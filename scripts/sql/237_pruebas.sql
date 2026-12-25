-- 237_pruebas · club_caja_miembros y club_caja_solicitudes_socio: el Club en la pestaña «Miembros» de la Caja, solo
-- lectura y filtrado por local EN LA BASE. Postgres local (nunca prod) o staging en UNA transacción descartada.
-- Aplica la 237 dentro de una transacción, corre la batería y el rollback y termina en ROLLBACK.
-- Corre ANTES de aplicar (R15): base local armada con scripts/sql/local_armar_base.sh (sin la 237).
-- Se corre con scripts/sql/237_pruebas.py (--local … --semilla-local; --mutar todas).
--
-- MARCADORES que llena el runner: «-- @@237@@» → cuerpo de supabase/migrations/237_… sin begin/commit (con --mutar, con
-- el arreglo roto a propósito); «-- @@237R@@» → cuerpo de scripts/sql/237_rollback.sql sin begin/commit.
-- Locales FICTICIOS prueba237a y prueba237b; un owner activo de la base (en local lo crea --semilla-local) y, ficticios,
-- un manager y un cajero de prueba237a, un cajero de prueba237b, un contador y un salonero. Personas «Ficticio N»
-- (+1 555 02xx, ficción).
begin;
-- @@237@@   (aquí va el cuerpo de la 237 sin begin/commit)
create temp table _r237 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r237 to anon, authenticated;
grant usage on sequence _r237_n_seq to anon, authenticated;

create temp table _c237 on commit drop as
select (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1) as owner_id,
       '00000000-0000-4000-8237-0000000000a1'::uuid as manager_a,
       '00000000-0000-4000-8237-0000000000c1'::uuid as cajero,
       '00000000-0000-4000-8237-0000000000c2'::uuid as cajero_b,
       '00000000-0000-4000-8237-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8237-0000000000e1'::uuid as salonero;
grant select on _c237 to anon, authenticated;

insert into public.locations (id, name) values ('prueba237a', 'Local Ficticio A'), ('prueba237b', 'Local Ficticio B')
on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo, socio_provisional_dias) values
  ('prueba237a', 'Local Ficticio A', true, 7), ('prueba237b', 'Local Ficticio B', true, 7);

insert into auth.users (id, raw_user_meta_data) values
  ((select manager_a from _c237), '{"full_name":"Manager Ficticio A"}'),
  ((select cajero from _c237), '{"full_name":"Cajero Ficticio A"}'),
  ((select cajero_b from _c237), '{"full_name":"Cajero Ficticio B"}'),
  ((select contador from _c237), '{"full_name":"Contador Ficticio"}'),
  ((select salonero from _c237), '{"full_name":"Salonero Ficticio"}');
select set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c237), 'role', 'authenticated')::text, true);
update public.profiles set role = 'manager', is_active = true where id = (select manager_a from _c237);
update public.profiles set role = 'cajero', is_active = true where id in ((select cajero from _c237), (select cajero_b from _c237));
update public.profiles set role = 'contador', is_active = true where id = (select contador from _c237);
update public.profiles set role = 'salonero', is_active = true where id = (select salonero from _c237);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal) values
  ((select manager_a from _c237), 'prueba237a', true), ((select cajero from _c237), 'prueba237a', true),
  ((select cajero_b from _c237), 'prueba237b', true), ((select salonero from _c237), 'prueba237a', true);

create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  raise;
end $f$;
create function pg_temp.error_de(p_sql text) returns text language plpgsql as $f$
begin
  execute p_sql;
  return 'ACEPTÓ';
exception when others then
  return sqlstate || ':' || sqlerrm;
end $f$;
create function pg_temp.err_como(p_uid uuid, p_sql text) returns text language sql as $f$
  select pg_temp.error_de(format('select pg_temp.como(%L::uuid, %L)', p_uid, p_sql)) $f$;
create function pg_temp.tel(n int) returns text language sql immutable as $f$ select '+1555023' || lpad(n::text, 3, '0') $f$;
create function pg_temp.mid(n int) returns uuid language sql stable as $f$
  select c.miembro_id from public.club_miembros_contacto c where c.telefono = pg_temp.tel(n) $f$;
-- la lista como X (un error vuelve como {"error": …}: el caso que lo mira cae y la batería sigue hasta el ASSERT)
create function pg_temp.lista(p_uid uuid, p_loc text) returns jsonb language plpgsql as $f$
begin
  return coalesce(pg_temp.como(p_uid, format('array(select to_jsonb(x) from public.club_caja_miembros(%L) x)', p_loc)), '[]'::jsonb);
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.solic(p_uid uuid, p_loc text) returns jsonb language plpgsql as $f$
begin
  return coalesce(pg_temp.como(p_uid, format('array(select to_jsonb(x) from public.club_caja_solicitudes_socio(%L) x)', p_loc)), '[]'::jsonb);
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- un error de la función vuelve como objeto {"error": …}: arr() lo vuelve lista vacía para que el caso CAIGA y la
-- batería siga (nunca jsonb_array_elements / jsonb_array_length sobre el objeto: eso abortaba todo).
create function pg_temp.arr(j jsonb) returns jsonb language sql immutable as $f$
  select case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end $f$;
create function pg_temp.ids(j jsonb) returns uuid[] language sql immutable as $f$
  select coalesce(array_agg((e->>'id')::uuid order by e->>'id'), '{}') from jsonb_array_elements(case when jsonb_typeof(j) = 'array' then j else '[]' end) e $f$;
create function pg_temp.nueva(n int, p_loc text, p_tipo text, p_nombre text) returns uuid language plpgsql as $f$
declare v uuid;
begin
  insert into public.club_miembros (location_id, tipo, nombre) values (p_loc, p_tipo, p_nombre) returning id into v;
  insert into public.club_miembros_contacto (miembro_id, location_id, telefono) values (v, p_loc, pg_temp.tel(n));
  return v;
end $f$;

-- Datos (como dueño de las tablas):
--   R1 referente de A, con saldo (ajuste del owner) y una solicitud abierta · R2 referente de B con una solicitud abierta
--   S3 socio de A (rol socio activo) · R4 referente de A dado de baja
do $$ declare v uuid;
begin
  perform pg_temp.nueva(1, 'prueba237a', 'referente', 'Referente Ficticio 1');
  perform pg_temp.nueva(2, 'prueba237b', 'referente', 'Referente Ficticio 2');
  v := pg_temp.nueva(3, 'prueba237a', 'socio', 'Socio Ficticio 3');
  -- el trigger de roles (150) ya le puso el rol de socio por su tipo: queda activo, validado y con la edad
  update public.club_miembro_roles set estado = 'activo', alta_por = 'caja', validado_en = now(), mayor_edad_en = now()
   where miembro_id = v and rol = 'socio';
  v := pg_temp.nueva(4, 'prueba237a', 'referente', 'Referente Ficticio 4');
  update public.club_miembros set estado = 'baja' where id = v;
  insert into public.club_socio_solicitudes (location_id, miembro_id, aviso_version) values
    ('prueba237a', pg_temp.mid(1), 'v1.2'), ('prueba237b', pg_temp.mid(2), 'v1.2');
end $$;
select pg_temp.como((select owner_id from _c237),
       format('public.club_ajuste(%L::uuid, 7, %L, %L, %L::uuid)', pg_temp.mid(1), 'ajuste', 'Ajuste ficticio de prueba', gen_random_uuid()));
set constraints all immediate;
set constraints all deferred;

-- Rastro previo para la ventana de 12 h (filas ficticias, insertadas como dueño de la tabla):
--   cajero de B en B hace 11 h (dentro: no tiene que dejar otra) · manager de A en A hace 13 h (fuera: deja otra)
insert into public.club_auditoria (en, actor, rol, accion, tabla, despues)
select now() - interval '11 hours', c.cajero_b, 'cajero', 'caja_miembros_listar', 'club_miembros', '{"location":"prueba237b","filas":99}'::jsonb from _c237 c
union all
select now() - interval '13 hours', c.manager_a, 'manager', 'caja_miembros_listar', 'club_miembros', '{"location":"prueba237a","filas":98}'::jsonb from _c237 c;

create temp table _l237 on commit drop as
select pg_temp.lista(c.cajero, 'prueba237a') caj_a, pg_temp.lista(c.owner_id, 'prueba237a') own_a,
       pg_temp.lista(c.manager_a, 'prueba237a') man_a, pg_temp.lista(c.cajero_b, 'prueba237b') caj_b
  from _c237 c;
grant select on _l237 to anon, authenticated;

-- 00. armado
insert into _r237 (caso, ok, detalle)
select '00 armado: personal ficticio con su rol; R1 con saldo 7 y solicitud; R2 de B con solicitud; S3 socio; R4 de baja',
       c.owner_id is not null
       and (select count(*) from public.profiles p where p.id in (c.manager_a, c.cajero, c.cajero_b, c.contador, c.salonero) and p.is_active) = 5
       and public.club_saldo_personas(pg_temp.mid(1)) = 7
       and (select count(*) from public.club_socio_solicitudes q where q.atendida_en is null and q.miembro_id in (pg_temp.mid(1), pg_temp.mid(2))) = 2,
       null
  from _c237 c;

-- 01. cada uno ve SOLO las fichas del local pedido (las de baja también: la pantalla filtra por estado)
insert into _r237 (caso, ok, detalle)
select '01 cajero/manager/owner con A → R1, S3, R4 (no R2 de B); cajero de B con B → solo R2',
       pg_temp.ids(l.caj_a) = (select array_agg(x order by x::text) from unnest(array[pg_temp.mid(1), pg_temp.mid(3), pg_temp.mid(4)]) x)
       and pg_temp.ids(l.own_a) = pg_temp.ids(l.caj_a) and pg_temp.ids(l.man_a) = pg_temp.ids(l.caj_a)
       and pg_temp.ids(l.caj_b) = array[pg_temp.mid(2)],
       concat_ws(' | ', l.caj_a, l.caj_b)
  from _l237 l;

-- 02. roles sin permiso: contador y salonero → 42501; anon sin EXECUTE
insert into _r237 (caso, ok, detalle)
select '02 contador y salonero → 42501 «Sin permiso» en la lista; anon sin EXECUTE',
       a like '42501:Sin permiso%' and b like '42501:Sin permiso%'
       and not has_function_privilege('anon', to_regprocedure('public.club_caja_miembros(text)'), 'execute'),
       concat_ws(' | ', a, b)
  from (select pg_temp.err_como(c.contador, 'array(select x from public.club_caja_miembros(''prueba237a'') x)') a,
               pg_temp.err_como(c.salonero, 'array(select x from public.club_caja_miembros(''prueba237a'') x)') b
          from _c237 c) x;

-- 03. otro local o sin local: 42501 (nunca «todos»)
insert into _r237 (caso, ok, detalle)
select '03 cajero de A pide B, manager de A pide B, cajero sin local → 42501 «Sin permiso en ese local»',
       a = '42501:Sin permiso en ese local' and b = '42501:Sin permiso en ese local' and d = '42501:Sin permiso en ese local',
       concat_ws(' | ', a, b, d)
  from (select pg_temp.err_como(c.cajero, 'array(select x from public.club_caja_miembros(''prueba237b'') x)') a,
               pg_temp.err_como(c.manager_a, 'array(select x from public.club_caja_miembros(''prueba237b'') x)') b,
               pg_temp.err_como(c.cajero, 'array(select x from public.club_caja_miembros(null) x)') d
          from _c237 c) x;

-- 04. WhatsApp enmascarado; ni token, ni código, ni correo
insert into _r237 (caso, ok, detalle)
select '04 wa_ultimos4 = los últimos 4; la respuesta no trae el WhatsApp completo, el token del portal ni el código',
       (select e->>'wa_ultimos4' from jsonb_array_elements(pg_temp.arr(l.caj_a)) e where (e->>'id')::uuid = pg_temp.mid(1)) = right(pg_temp.tel(1), 4)
       and position('5550230' in l.caj_a::text) = 0
       and not exists (select 1 from public.club_miembros m where m.location_id = 'prueba237a'
                         and (position(m.token_portal in l.caj_a::text) > 0 or position(m.codigo in l.caj_a::text) > 0))
       and jsonb_typeof(l.caj_a) = 'array'
       and not exists (select 1 from jsonb_array_elements(pg_temp.arr(l.caj_a)) e
                        where e ?| array['telefono','email','token_portal','codigo','token_pase','codigo_socio']),
       l.caj_a::text
  from _l237 l;

-- 05. solicitudes: solo las del local
insert into _r237 (caso, ok, detalle)
select '05 solicitudes: cajero de A → solo R1 («sin rol de socio»); cajero de B → solo R2',
       jsonb_array_length(pg_temp.arr(a)) = 1 and (a->0->>'miembro_id')::uuid = pg_temp.mid(1) and a->0->>'estado_socio' = 'sin rol de socio'
       and jsonb_array_length(pg_temp.arr(b)) = 1 and (b->0->>'miembro_id')::uuid = pg_temp.mid(2),
       concat_ws(' | ', a, b)
  from (select pg_temp.solic(c.cajero, 'prueba237a') a, pg_temp.solic(c.cajero_b, 'prueba237b') b from _c237 c) x;

-- 06. solicitudes: roles y local
insert into _r237 (caso, ok, detalle)
select '06 solicitudes: salonero y contador → 42501; cajero de A pide B → 42501 «Sin permiso en ese local»; anon sin EXECUTE',
       a like '42501:Sin permiso%' and b like '42501:Sin permiso%' and d = '42501:Sin permiso en ese local'
       and not has_function_privilege('anon', to_regprocedure('public.club_caja_solicitudes_socio(text)'), 'execute'),
       concat_ws(' | ', a, b, d)
  from (select pg_temp.err_como(c.salonero, 'array(select x from public.club_caja_solicitudes_socio(''prueba237a'') x)') a,
               pg_temp.err_como(c.contador, 'array(select x from public.club_caja_solicitudes_socio(''prueba237a'') x)') b,
               pg_temp.err_como(c.cajero, 'array(select x from public.club_caja_solicitudes_socio(''prueba237b'') x)') d
          from _c237 c) x;

-- 07. rastro de la lectura
insert into _r237 (caso, ok, detalle)
select '07 auditoría «caja_miembros_listar»: actor cajero, local A, 3 filas, sin nombres ni dígitos',
       (select count(*) from public.club_auditoria a where a.accion = 'caja_miembros_listar' and a.actor = c.cajero
           and a.despues = jsonb_build_object('location', 'prueba237a', 'filas', 3)) = 1,
       (select string_agg(coalesce(a.despues::text, ''), ' | ') from public.club_auditoria a where a.accion = 'caja_miembros_listar')
  from _c237 c;

-- 08. roles y saldo
insert into _r237 (caso, ok, detalle)
select '08 R1: 7 personas, rol referente activo, negocio null; S3: rol socio activo; R4: estado baja',
       (r1->>'personas')::int = 7 and r1->'roles' @> '[{"rol":"referente","estado":"activo"}]'::jsonb
       and s3->'roles' @> '[{"rol":"socio","estado":"activo"}]'::jsonb and r4->>'estado' = 'baja',
       concat_ws(' | ', r1, s3, r4)
  from (select (select e from jsonb_array_elements(pg_temp.arr(l.caj_a)) e where (e->>'id')::uuid = pg_temp.mid(1)) r1,
               (select e from jsonb_array_elements(pg_temp.arr(l.caj_a)) e where (e->>'id')::uuid = pg_temp.mid(3)) s3,
               (select e from jsonb_array_elements(pg_temp.arr(l.caj_a)) e where (e->>'id')::uuid = pg_temp.mid(4)) r4 from _l237 l) x;

-- 09. forma
insert into _r237 (caso, ok, detalle)
select '09 las dos: SECURITY DEFINER, search_path fijo; lista VOLATILE (rastro), solicitudes STABLE; EXECUTE solo authenticated',
       bool_and(p.prosecdef and p.proconfig is not distinct from array['search_path=public, pg_temp']
                and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
                and not has_function_privilege('public', p.oid, 'execute'))
       and bool_and(p.provolatile = case when p.proname = 'club_caja_miembros' then 'v' else 's' end) and count(*) = 2,
       null
  from pg_proc p where p.oid in (to_regprocedure('public.club_caja_miembros(text)'), to_regprocedure('public.club_caja_solicitudes_socio(text)'));

-- 11-13. rastro con tope: una fila por persona y local cada 12 h (patrón 161)
do $$ begin
  perform pg_temp.lista(c.cajero, 'prueba237a'), pg_temp.lista(c.cajero, 'prueba237a'), pg_temp.lista(c.cajero_b, 'prueba237b'),
          pg_temp.lista(c.owner_id, 'prueba237b')
     from _c237 c;
end $$;
create temp table _a237 on commit drop as
select a.actor, a.despues->>'location' loc, count(*) n, array_agg((a.despues->>'filas')::int order by a.en) filas
  from public.club_auditoria a where a.accion = 'caja_miembros_listar' group by 1, 2;

insert into _r237 (caso, ok, detalle)
select '11 tope: el cajero abre la lista de A 3 veces → UNA fila (la primera, 3 filas)',
       coalesce((select n = 1 and filas = array[3] from _a237 a where a.actor = c.cajero and a.loc = 'prueba237a'), false),
       (select string_agg(concat_ws(':', a.loc, a.n, a.filas), ' | ') from _a237 a where a.actor = c.cajero)
  from _c237 c;

insert into _r237 (caso, ok, detalle)
select '12 ventana de 12 h: cajero de B con fila de hace 11 h abre 2 veces → no deja otra; manager de A con fila de hace 13 h → deja una nueva',
       coalesce((select n = 1 and filas = array[99] from _a237 a where a.actor = c.cajero_b and a.loc = 'prueba237b'), false)
       and coalesce((select n = 2 and filas = array[98, 3] from _a237 a where a.actor = c.manager_a and a.loc = 'prueba237a'), false),
       (select string_agg(concat_ws(':', a.loc, a.n, a.filas), ' | ') from _a237 a where a.actor in (c.cajero_b, c.manager_a))
  from _c237 c;

insert into _r237 (caso, ok, detalle)
select '13 por local: el owner abre A y después B → una fila de cada local',
       coalesce((select n = 1 from _a237 a where a.actor = c.owner_id and a.loc = 'prueba237a'), false)
       and coalesce((select n = 1 from _a237 a where a.actor = c.owner_id and a.loc = 'prueba237b'), false),
       (select string_agg(concat_ws(':', a.loc, a.n, a.filas), ' | ') from _a237 a where a.actor = c.owner_id)
  from _c237 c;

-- 10. rollback
-- @@237R@@   (aquí va el cuerpo de scripts/sql/237_rollback.sql sin begin/commit)
insert into _r237 (caso, ok, detalle)
select '10 rollback: sin las dos funciones; la auditoría queda',
       to_regprocedure('public.club_caja_miembros(text)') is null and to_regprocedure('public.club_caja_solicitudes_socio(text)') is null
       and exists (select 1 from public.club_auditoria a where a.accion = 'caja_miembros_listar'), null;

-- Resultado
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) from _r237;

-- ASSERT: cada caso que falla sale como WARNING («237 FALLA <caso> — <detalle>»), después el resumen
-- («237 RESUMEN: pasaron X / fallaron Y de 14») y, si Y > 0 o faltan casos, la transacción ABORTA con
-- «237-FALLAN: <casos> · pasaron X / fallaron Y». Este bloque NO lleva «exception when others».
do $$
declare
  r record;
  v_esp constant int := 14;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r237 where ok is not true order by n loop   -- null = falla
    raise warning '237 FALLA % — %', r.caso, coalesce(r.detalle, '(sin detalle)');
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r237;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '237 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '237 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '237-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
