-- 279_pruebas · Link de inscripción de empleados por negocio y contacto del negocio.
-- STAGING en UNA transacción descartada: guarda huellas de funciones que NO se tocan, aplica la 279, arma datos
-- ficticios, corre los casos, cada MUTACIÓN (función rota a propósito en una subtransacción que se deshace), mide P2,
-- prueba la vuelta atrás y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/279_pruebas.py y se corre con el conector. Resultado: «279-OK …» o «279-FALLAN …».
--
-- MARCADORES: «-- @@279@@» → cuerpo de la 279 sin begin/commit; «-- @@279R@@» → cuerpo del rollback sin begin/commit;
-- «-- @@279H@@» → nada, o (con --aplicada, sobre una base que YA tiene la 279) las huellas de antes de aplicarla.
--
-- Todo ficticio. Locales p279a y p279b (Club encendido). OW owner (el primero activo) · MA manager A · MB manager B ·
-- CA cajero A · CO contador. Negocios N1 (A), N2 (A, inactivo), N3 (B). WhatsApp ficticios (+1 555 01xx).
begin;
create temp table _r279 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r279 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k279 (k text primary key, id uuid, t text) on commit drop;
grant select on _k279 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k279 where k = p_k $f$;
create function pg_temp.kt(p_k text) returns text language sql stable as $f$ select t from _k279 where k = p_k $f$;
create function pg_temp.tel(n int) returns text language sql immutable as $f$ select '+1555010' || lpad(n::text, 4, '0') $f$;
create function pg_temp.huella(p_fn text) returns text language sql stable as $f$
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = p_fn::regprocedure $f$;

-- huellas de lo que la 279 NO toca
create temp table _h279 on commit drop as
select f, pg_temp.huella(f) as h from unnest(array['public.club_socio_autoalta(jsonb)', 'public.club_negocio_guardar(uuid,text,text,boolean,text)',
  'public.club_negocio_guardar__nucleo(uuid,text,text,boolean,text)', 'public.club_miembro_guardar__nucleo(uuid,text,text,uuid,text,jsonb,text)',
  'public.club_portal(text)', 'public.club_resolver__nucleo(text)', 'public.club_roles_desde_miembro()']) f
 where to_regprocedure(f) is not null;
-- @@279H@@   (con --aplicada: las huellas de ANTES de aplicar la 279, leídas en la base y pasadas al runner)

-- @@279@@   (aquí va el cuerpo de la 279 sin begin/commit)

insert into _k279 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8279-0000000000a1'), ('MB', '00000000-0000-4000-8279-0000000000b1'),
  ('CA', '00000000-0000-4000-8279-0000000000c1'), ('CO', '00000000-0000-4000-8279-0000000000d1');
insert into public.locations (id, name) values ('p279a', 'Local Ficticio A'), ('p279b', 'Local Ficticio B') on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values ('p279a', 'Local Ficticio A', true), ('p279b', 'Local Ficticio B', true);
update public.club_config_global set club_url = coalesce(club_url, 'https://club.ejemplo.test');
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k279 where k in ('MA', 'MB', 'CA', 'CO');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('MB', 'manager'), ('CA', 'cajero'), ('CO', 'contador')) x(k, rol) where p.id = pg_temp.k(x.k);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p279a', true), (pg_temp.k('MB'), 'p279b', true), (pg_temp.k('CA'), 'p279a', true);
insert into public.club_negocios (id, location_id, nombre, tipo, activo) values
  ('00000000-0000-4000-8279-00000000ee01', 'p279a', 'Negocio Prueba Equipo 279', 'hotel', true),
  ('00000000-0000-4000-8279-00000000ee02', 'p279a', 'Negocio Inactivo 279', 'tienda', false),
  ('00000000-0000-4000-8279-00000000ee03', 'p279b', 'Negocio B 279', 'host', true);
insert into _k279 (k, id) values ('N1', '00000000-0000-4000-8279-00000000ee01'), ('N2', '00000000-0000-4000-8279-00000000ee02'),
  ('N3', '00000000-0000-4000-8279-00000000ee03');
select public.club_web_clave_cargar(encode(extensions.digest('clave-de-prueba-del-club-279-0123456789abcdef', 'sha256'), 'hex'));

-- como(usuario, expr): la expresión como ese usuario (null = anon CON el header de club-web); errores como {"error": "SQLSTATE:msg"}
create function pg_temp.como(p_uid uuid, p_sql text, p_web boolean default true) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.headers', case when p_web then '{"x-club-web":"clave-de-prueba-del-club-279-0123456789abcdef"}' else '' end, true);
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
  perform set_config('request.headers', '', true);
  return coalesce(r, 'null'::jsonb);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.headers', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql immutable as $f$ select left(p->>'error', 5) $f$;
create function pg_temp.msg(p jsonb) returns text language sql immutable as $f$ select substr(p->>'error', 7) $f$;
create function pg_temp.aviso(p_loc text) returns text language sql stable as $f$ select aviso_privacidad_version from public.club_config where location_id = p_loc $f$;
-- alta pública con el token tk; extra pisa campos
create function pg_temp.alta(p_tok text, n int, p_extra jsonb default '{}'::jsonb, p_web boolean default true) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.club_referente_autoalta_negocio(%L, %L::jsonb)', p_tok,
    (jsonb_build_object('nombre', 'Empleado Ficticio ' || n, 'whatsapp', pg_temp.tel(n), 'acepto', pg_temp.aviso('p279a'),
                        'email', 'empleado' || n || '@ejemplo.test', 'optin_whatsapp', true, 'optin_email', false) || p_extra)::text), p_web) $f$;
create function pg_temp.n_tel(n int) returns int language sql stable as $f$
  select count(*)::int from public.club_miembros_contacto where telefono = pg_temp.tel(n) $f$;

-- OJO (instantánea): un SELECT no ve lo que escribe una función volátil llamada en ESA misma sentencia. Por eso cada
-- acción que escribe va en una sentencia propia (insert en _k279) y el chequeo, en la siguiente.

-- ── A · permisos y catálogo ─────────────────────────────────────────────────────────────────
select pg_temp.r('A1 anon ejecuta solo las 2 públicas nuevas; ni la interna ni las de gerencia',
  has_function_privilege('anon', 'public.club_negocio_inscripcion_ver(text)', 'execute')
  and has_function_privilege('anon', 'public.club_referente_autoalta_negocio(text,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.club_negocio_ficha(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.club_negocio_link(uuid,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.club_negocio_contacto_guardar(uuid,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.club_ranking_negocios(date,text)', 'execute')
  and not has_function_privilege('anon', 'public._club_negocio_gerencia(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._club_negocio_gerencia(uuid)', 'execute'));
select pg_temp.r('A2 club_negocios_contacto: RLS encendida, sin políticas ni privilegios para anon/authenticated',
  (select relrowsecurity from pg_class where oid = 'public.club_negocios_contacto'::regclass)
  and not exists (select 1 from pg_policies where tablename = 'club_negocios_contacto')
  and not has_table_privilege('anon', 'public.club_negocios_contacto', 'select')
  and not has_table_privilege('authenticated', 'public.club_negocios_contacto', 'select')
  and not has_table_privilege('authenticated', 'public.club_negocios_contacto', 'insert'));
select pg_temp.r('A3 las 7 nuevas son SECURITY DEFINER con search_path fijo',
  (select count(*) from pg_proc p where p.proname in ('_club_negocio_gerencia', 'club_negocio_inscripcion_ver', 'club_referente_autoalta_negocio',
     'club_negocio_ficha', 'club_negocio_contacto_guardar', 'club_negocio_link', 'club_ranking_negocios')
     and p.prosecdef and array_to_string(p.proconfig, ',') like 'search_path=%') = 7);
select pg_temp.r('A4 el check de origen admite link_negocio',
  (select pg_get_constraintdef(oid) from pg_constraint where conname = 'club_miembros_origen_check') like '%link_negocio%');

-- ── B · gerencia: link, contacto, ficha ─────────────────────────────────────────────────────
insert into _k279 (k, t) values ('T1', (pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_link(%L)', pg_temp.k('N1'))))#>>'{}');
select pg_temp.r('B1 owner crea el link de N1: 32 hex', pg_temp.kt('T1') ~ '^[0-9a-f]{32}$', pg_temp.kt('T1'));
select pg_temp.r('B2 manager A pide el link de N1: el mismo (no lo regenera)',
  (pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_link(%L)', pg_temp.k('N1'))))#>>'{}' = pg_temp.kt('T1'));
select pg_temp.r('B3 manager B (otro local), cajero y contador: 42501 en link, ficha y contacto',
  pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.club_negocio_link(%L)', pg_temp.k('N1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.club_negocio_link(%L)', pg_temp.k('N1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.club_negocio_link(%L)', pg_temp.k('N1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.club_negocio_ficha(%L)', pg_temp.k('N1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.club_negocio_ficha(%L)', pg_temp.k('N1')))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.club_negocio_contacto_guardar(%L, %L, %L)', pg_temp.k('N1'), 'X', pg_temp.tel(90)))) = '42501');
select pg_temp.r('B4 anon no llega a la ficha ni al link (sin privilegio)',
  pg_temp.err(pg_temp.como(null, format('public.club_negocio_ficha(%L)', pg_temp.k('N1')))) = '42501'
  and pg_temp.err(pg_temp.como(null, format('public.club_negocio_link(%L)', pg_temp.k('N1')))) = '42501');
insert into _k279 (k, t) values ('B5', pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_contacto_guardar(%L, %L, %L)', pg_temp.k('N1'), '  Encargada   Ficticia ', '1 555 010 0099'))::text);
select pg_temp.r('B5 manager A guarda el contacto: teléfono normalizado, nombre limpio',
  pg_temp.err(pg_temp.kt('B5')::jsonb) is null
  and (select contacto_telefono = pg_temp.tel(99) and contacto_nombre = 'Encargada Ficticia' and token_inscripcion = pg_temp.kt('T1')
         from public.club_negocios_contacto where negocio_id = pg_temp.k('N1')));
select pg_temp.r('B6 teléfono inválido: error claro y no cambia nada',
  pg_temp.msg(pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_contacto_guardar(%L, %L, %L)', pg_temp.k('N1'), 'Otro', 'abc'))) = 'Teléfono no válido'
  and (select contacto_nombre from public.club_negocios_contacto where negocio_id = pg_temp.k('N1')) = 'Encargada Ficticia');
select pg_temp.r('B7 ficha (manager A): contacto, link sí, 12 meses, equipo vacío',
  (select (j->>'contacto_telefono') = pg_temp.tel(99) and (j->>'tiene_link')::boolean and jsonb_array_length(j->'meses') = 12
          and jsonb_array_length(j->'equipo') = 0 and not (j ? 'token_inscripcion')
     from (select pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_ficha(%L)', pg_temp.k('N1'))) j) x));
select pg_temp.r('B8 negocio inactivo: no da link', pg_temp.msg(pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_link(%L)', pg_temp.k('N2'))))
  like 'El negocio está inactivo%');
-- N2 tiene token de cuando estaba activo (para C10)
update public.club_negocios set activo = true where id = pg_temp.k('N2');
insert into _k279 (k, t) values ('T2', (pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_link(%L)', pg_temp.k('N2'))))#>>'{}');
update public.club_negocios set activo = false where id = pg_temp.k('N2');

-- ── C · la página pública ───────────────────────────────────────────────────────────────────
select pg_temp.r('C1 sin el header de club-web: «Datos no válidos» (ver y alta)',
  pg_temp.msg(pg_temp.como(null, format('public.club_negocio_inscripcion_ver(%L)', pg_temp.kt('T1')), false)) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 1, '{}', false)) = 'Datos no válidos' and pg_temp.n_tel(1) = 0);
select pg_temp.r('C2 ver: nombre del negocio y del local', (select j->>'negocio' = 'Negocio Prueba Equipo 279' and j->>'local' = 'Local Ficticio A'
  from (select pg_temp.como(null, format('public.club_negocio_inscripcion_ver(%L)', pg_temp.kt('T1'))) j) x));
select pg_temp.r('C3 token que no existe / mal formado: «Enlace no válido»',
  pg_temp.msg(pg_temp.como(null, format('public.club_negocio_inscripcion_ver(%L)', repeat('0', 32)))) = 'Enlace no válido'
  and pg_temp.msg(pg_temp.como(null, $q$public.club_negocio_inscripcion_ver(null)$q$)) = 'Enlace no válido'
  and pg_temp.msg(pg_temp.alta(repeat('a', 32), 2)) = 'Enlace no válido' and pg_temp.n_tel(2) = 0);
insert into _k279 (k, t) values ('A1', pg_temp.alta(pg_temp.kt('T1'), 1, '{"cumple_dia": 29, "cumple_mes": 2, "cumple_permiso": true}')::text);
insert into _k279 (k, id) values ('E1', (select miembro_id from public.club_miembros_contacto where telefono = pg_temp.tel(1)));
select pg_temp.r('C4 alta nueva: devuelve el link del portal', (pg_temp.kt('A1')::jsonb->>'portal') like '%/p/' || (select token_portal from public.club_miembros where id = pg_temp.k('E1')), pg_temp.kt('A1'));
select pg_temp.r('C5 el referente queda ACTIVO, del negocio y del local, origen link_negocio (D1)',
  (select m.tipo = 'referente' and m.estado = 'activo' and m.negocio_id = pg_temp.k('N1') and m.location_id = 'p279a'
          and m.origen = 'link_negocio' and m.nombre = 'Empleado Ficticio 1' from public.club_miembros m where m.id = pg_temp.k('E1')));
select pg_temp.r('C6 rol referente activo, alta autoalta, con el aviso vigente',
  (select r.estado = 'activo' and r.alta_por = 'autoalta' and r.aviso_version = pg_temp.aviso('p279a') and r.aviso_aceptado_en is not null
     from public.club_miembro_roles r where r.miembro_id = pg_temp.k('E1') and r.rol = 'referente')
  and (select count(*) from public.club_miembro_roles where miembro_id = pg_temp.k('E1')) = 1);
select pg_temp.r('C7 contacto: WhatsApp normalizado, correo, permisos tal cual, cumpleaños con permiso',
  (select c.email = 'empleado1@ejemplo.test' and c.optin_whatsapp and not c.optin_email and c.cumple_dia = 29 and c.cumple_mes = 2
          and c.cumple_permiso_en is not null and c.location_id = 'p279a'
     from public.club_miembros_contacto c where c.miembro_id = pg_temp.k('E1')));
insert into _k279 (k, t) values ('C8', pg_temp.alta(pg_temp.kt('T1'), 1,
  jsonb_build_object('nombre', 'Otro Nombre', 'whatsapp', '1 555 010 0001', 'email', 'otro@ejemplo.test'))::text);
select pg_temp.r('C8 mismo WhatsApp (otro formato): {ok:true} sin link, no crea otro y no toca al que estaba',
  pg_temp.kt('C8')::jsonb = '{"ok": true}'::jsonb
  and pg_temp.n_tel(1) = 1
  and (select nombre = 'Empleado Ficticio 1' from public.club_miembros where id = pg_temp.k('E1'))
  and (select email = 'empleado1@ejemplo.test' from public.club_miembros_contacto where miembro_id = pg_temp.k('E1'))
  and exists (select 1 from public.club_auditoria a where a.accion = 'autoalta_negocio_repetida' and a.objeto_id = pg_temp.k('N1')
                and a.despues->>'miembro_id' = pg_temp.k('E1')::text));
select pg_temp.r('C9 validaciones: aviso viejo, nombre corto, correo malo, 31-abr, cumpleaños sin permiso, permiso no booleano, WhatsApp malo',
  pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"acepto": "v0.0"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"nombre": "A"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"email": "no-es-correo"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"cumple_dia": 31, "cumple_mes": 4, "cumple_permiso": true}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"cumple_dia": 3, "cumple_mes": 4}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"optin_email": "si"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"whatsapp": "abc"}')) = 'Datos no válidos'
  and pg_temp.n_tel(3) = 0);
insert into _k279 (k, t) values ('C10', pg_temp.alta(pg_temp.kt('T1'), 4, '{"email": "", "optin_email": true}')::text);
select pg_temp.r('C10 sin correo ni cumpleaños también entra; optin_email sin correo queda en false',
  (pg_temp.kt('C10')::jsonb->>'portal') is not null
  and (select c.email is null and not c.optin_email and c.cumple_dia is null from public.club_miembros_contacto c where c.telefono = pg_temp.tel(4)));
select pg_temp.r('C11 negocio inactivo: su link viejo no sirve (ver y alta)',
  pg_temp.msg(pg_temp.como(null, format('public.club_negocio_inscripcion_ver(%L)', pg_temp.kt('T2')))) = 'Enlace no válido'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T2'), 5)) = 'Enlace no válido' and pg_temp.n_tel(5) = 0);
update public.club_config set club_activo = false where location_id = 'p279a';
select pg_temp.r('C12 Club apagado en el local: «El Club no está activo…»',
  pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 6)) like 'El Club no está activo%' and pg_temp.n_tel(6) = 0);
update public.club_config set club_activo = true where location_id = 'p279a';
-- regenerar
insert into _k279 (k, t) values ('T1b', (pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_link(%L, true)', pg_temp.k('N1'))))#>>'{}');
insert into _k279 (k, t) values ('C13', pg_temp.alta(pg_temp.kt('T1b'), 8)::text);
select pg_temp.r('C13 regenerar: token nuevo; el viejo deja de servir y el nuevo sí',
  pg_temp.kt('T1b') ~ '^[0-9a-f]{32}$' and pg_temp.kt('T1b') <> pg_temp.kt('T1')
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 7)) = 'Enlace no válido' and pg_temp.n_tel(7) = 0
  and (pg_temp.kt('C13')::jsonb->>'portal') is not null and pg_temp.n_tel(8) = 1
  and exists (select 1 from public.club_auditoria where accion = 'negocio_link_regenerado' and objeto_id = pg_temp.k('N1'))
  and not exists (select 1 from public.club_auditoria where tabla = 'club_negocios' and (coalesce(antes::text, '') || coalesce(despues::text, '')) like '%' || pg_temp.kt('T1b') || '%'));
-- tope: ya hay 3 de hoy (1, 4, 8); 17 más llegan a 20
do $t$ begin for i in 100..116 loop perform pg_temp.alta(pg_temp.kt('T1b'), i); end loop; end $t$;
select pg_temp.r('C14 tope: 20 por negocio y día; la 21 «Demasiadas altas hoy»',
  (select count(*) from public.club_miembros where negocio_id = pg_temp.k('N1') and origen = 'link_negocio') = 20
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1b'), 117)) = 'Demasiadas altas hoy' and pg_temp.n_tel(117) = 0);
select pg_temp.r('C15 sin el header, ni el owner autenticado da de alta', pg_temp.msg(pg_temp.como(pg_temp.k('OW'),
  format('public.club_referente_autoalta_negocio(%L, %L::jsonb)', pg_temp.kt('T1b'), '{}'), false)) = 'Datos no válidos');

-- ── D · personas traídas: ficha y ranking ───────────────────────────────────────────────────
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen)
values ('p279a', pg_temp.k('E1'), 'tarjeta', 3, 4, 1000, now(), 'app'),
       ('p279a', pg_temp.k('E1'), 'tarjeta', 2, 4, 1000, now(), 'app'),
       ('p279a', pg_temp.k('E1'), 'tarjeta', 9, 4, 1000, now(), 'papel'),                                  -- carga inicial: no cuenta
       ('p279a', pg_temp.k('E1'), 'tarjeta', 4, 4, 1000, now() - interval '40 days', 'app');            -- otro mes
select pg_temp.r('D1 ficha: el mes en curso suma 5 personas en 2 tarjetas; el equipo trae al empleado con su origen',
  (select (j->'meses'->0->>'personas')::int = 5 and (j->'meses'->0->>'tarjetas')::int = 2
          and (j->'meses'->0->>'mes') = to_char(now() at time zone 'America/Costa_Rica', 'YYYY-MM')
          and exists (select 1 from jsonb_array_elements(j->'equipo') e where e->>'id' = pg_temp.k('E1')::text and e->>'origen' = 'link_negocio' and e ? 'alta')
     from (select pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_ficha(%L)', pg_temp.k('N1'))) j) x));
select pg_temp.r('D2 ranking del mes (manager A): N1 primero con 5 personas y 20 activos; N3 (otro local) no aparece',
  (select (j->0->>'negocio_id') = pg_temp.k('N1')::text and (j->0->>'personas')::int = 5 and (j->0->>'tarjetas')::int = 2
          and (j->0->>'equipo_activos')::int = 20 and not exists (select 1 from jsonb_array_elements(j) e where e->>'negocio_id' = pg_temp.k('N3')::text)
     from (select pg_temp.como(pg_temp.k('MA'), format($q$(select jsonb_agg(to_jsonb(x)) from public.club_ranking_negocios(%L, 'p279a') x)$q$, current_date)) j) y));
select pg_temp.r('D3 ranking: manager B sobre el local A, cajero y contador: 42501',
  pg_temp.err(pg_temp.como(pg_temp.k('MB'), format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a'))$q$, current_date))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a'))$q$, current_date))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a'))$q$, current_date))) = '42501');
select pg_temp.r('D4 ranking: el inactivo sin personas no aparece', (pg_temp.como(pg_temp.k('OW'),
  format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a') x where x.negocio_id = %L)$q$, current_date, pg_temp.k('N2'))))::int = 0);

-- ── Q · lo que no se toca ───────────────────────────────────────────────────────────────────
select pg_temp.r('Q1 funciones existentes iguales (autoalta de socios, negocio_guardar, miembro_guardar, portal, resolver, roles)',
  not exists (select 1 from _h279 where pg_temp.huella(f) is distinct from h) and (select count(*) from _h279) = 7,
  (select string_agg(f, ', ') from _h279 where pg_temp.huella(f) is distinct from h));

-- ── P2 · volumen: 60 negocios × 5 empleados × 20 tarjetas (6000) ────────────────────────────
create temp table _p2 (que text, ms numeric) on commit drop;
insert into public.club_negocios (id, location_id, nombre, tipo, activo)
select ('00000000-0000-4000-8279-0001' || lpad(g::text, 8, '0'))::uuid, 'p279a', 'Negocio Volumen ' || g, 'hotel', true from generate_series(1, 60) g;
insert into public.club_miembros (id, location_id, tipo, nombre, negocio_id, estado)
select ('00000000-0000-4000-8279-0002' || lpad((g * 10 + e)::text, 8, '0'))::uuid, 'p279a', 'referente', 'Volumen ' || g || '-' || e,
       ('00000000-0000-4000-8279-0001' || lpad(g::text, 8, '0'))::uuid, 'activo'
  from generate_series(1, 60) g, generate_series(1, 5) e;
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen)
select 'p279a', ('00000000-0000-4000-8279-0002' || lpad((g * 10 + e)::text, 8, '0'))::uuid, 'tarjeta', 1 + (t % 4), 4, 1000,
       now() - (t * interval '17 days'), 'app'
  from generate_series(1, 60) g, generate_series(1, 5) e, generate_series(0, 19) t;
do $p2$
declare t0 timestamptz; j jsonb;
begin
  t0 := clock_timestamp(); j := pg_temp.como(pg_temp.k('OW'), format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a'))$q$, current_date));
  insert into _p2 values ('ranking_' || j::text, extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); j := pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_ficha(%L)', '00000000-0000-4000-8279-000100000001'));
  insert into _p2 values ('ficha_' || jsonb_array_length(j->'equipo'), extract(epoch from clock_timestamp() - t0) * 1000);
end $p2$;
select pg_temp.r('P2 ranking y ficha con 6000 tarjetas en menos de 1,5 s', (select bool_and(ms < 1500) from _p2), (select string_agg(que || '=' || round(ms), ' ') from _p2));

-- negocio N4 (local A, sin altas) para las mutaciones que necesitan el tope libre
insert into public.club_negocios (id, location_id, nombre, tipo, activo) values ('00000000-0000-4000-8279-00000000ee04', 'p279a', 'Negocio Mutaciones 279', 'otro', true);
insert into _k279 (k, t) values ('T3', (pg_temp.como(pg_temp.k('OW'), $q$public.club_negocio_link('00000000-0000-4000-8279-00000000ee04')$q$))#>>'{}');
insert into _k279 (k, t) values ('C16', pg_temp.alta(pg_temp.kt('T3'), 1)::text);
select pg_temp.r('C16 dedup también entre negocios: el WhatsApp de N1 en el link de N4 no crea otro',
  pg_temp.kt('C16')::jsonb = '{"ok": true}'::jsonb and pg_temp.n_tel(1) = 1);

-- ── mutaciones ──────────────────────────────────────────────────────────────────────────────
create temp table _m279 (mut text, cae boolean) on commit drop;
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
    insert into _m279 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar('M1 sin dedup por WhatsApp', 'public.club_referente_autoalta_negocio(text,jsonb)',
  'if v_id is not null then', 'if false then',
  $c$(pg_temp.alta(pg_temp.kt('T3'), 1) = '{"ok": true}'::jsonb and pg_temp.n_tel(1) = 1)$c$);
select pg_temp.mutar('M2 negocio inactivo no se frena', 'public.club_referente_autoalta_negocio(text,jsonb)',
  'if v_neg.id is null or not v_neg.activo then', 'if v_neg.id is null then',
  $c$(pg_temp.msg(pg_temp.alta(pg_temp.kt('T2'), 30)) = 'Enlace no válido')$c$);
select pg_temp.mutar('M3 la ficha sin chequeo de rol', 'public._club_negocio_gerencia(uuid)',
  $s$not in ('owner', 'manager')$s$, $s$not in ('owner', 'manager', 'cajero', 'contador')$s$,
  $c$(pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.club_negocio_ficha(%L)', pg_temp.k('N1')))) = '42501')$c$);
select pg_temp.mutar('M4 la ficha sin chequeo de local', 'public._club_negocio_gerencia(uuid)',
  'perform public.club_exigir_local(v_n.location_id);', 'null;',
  $c$(pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.club_negocio_ficha(%L)', pg_temp.k('N1')))) = '42501')$c$);
select pg_temp.mutar('M5 sin tope por negocio', 'public.club_referente_autoalta_negocio(text,jsonb)',
  'if v_hoy >= 20 then', 'if v_hoy >= 2000 then',
  $c$(pg_temp.msg(pg_temp.alta(pg_temp.kt('T1b'), 31)) = 'Demasiadas altas hoy')$c$);
select pg_temp.mutar('M6 alta sin el header de club-web', 'public.club_referente_autoalta_negocio(text,jsonb)',
  'if not public.club_web_ok() then', 'if false then',
  $c$(pg_temp.msg(pg_temp.alta(pg_temp.kt('T3'), 32, '{}', false)) = 'Datos no válidos')$c$);
select pg_temp.mutar('M7 ranking cuenta la carga inicial (papel)', 'public.club_ranking_negocios(date,text)',
  $s$v.tipo = 'tarjeta' and v.origen = 'app'$s$, $s$v.tipo = 'tarjeta'$s$,
  $c$((pg_temp.como(pg_temp.k('MA'), format($q$(select personas from public.club_ranking_negocios(%L, 'p279a') x where x.negocio_id = %L)$q$, current_date, pg_temp.k('N1'))))::int = 5)$c$);
select pg_temp.mutar('M8 regenerar no cambia el token', 'public.club_negocio_link(uuid,boolean)',
  'v_nuevo := v_tok is null or coalesce(p_regenerar, false);', 'v_nuevo := v_tok is null;',
  $c$((pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_link(%L, true)', pg_temp.k('N1'))))#>>'{}' <> pg_temp.kt('T1b'))$c$);

-- ── vuelta atrás ────────────────────────────────────────────────────────────────────────────
create function pg_temp.rb() returns text language plpgsql as $f$
begin
  execute $rb279$
-- @@279R@@   (aquí va el cuerpo del rollback sin begin/commit)
$rb279$;
  return null;
exception when others then
  return sqlerrm;
end $f$;
insert into _k279 (k, t) values ('RB1', coalesce(pg_temp.rb(), 'sin error'));
select pg_temp.r('R1 con inscriptos por link, el rollback se para sin tocar nada',
  pg_temp.kt('RB1') like '279 rollback: hay miembros inscriptos%' and to_regprocedure('public.club_negocio_link(uuid,boolean)') is not null);
update public.club_miembros set origen = 'app' where origen = 'link_negocio';
set constraints all immediate;   -- sin eventos de trigger pendientes sobre club_miembros (si no, el ALTER TABLE no corre)
insert into _k279 (k, t) values ('RB2', coalesce(pg_temp.rb(), 'sin error'));
select pg_temp.r('R2 sin inscriptos: el rollback saca las 7 funciones, vuelve el check de la 150 y conserva la tabla con datos',
  pg_temp.kt('RB2') = 'sin error'
  and not exists (select 1 from pg_proc where proname in ('_club_negocio_gerencia', 'club_negocio_inscripcion_ver', 'club_referente_autoalta_negocio',
                    'club_negocio_ficha', 'club_negocio_contacto_guardar', 'club_negocio_link', 'club_ranking_negocios'))
  and (select pg_get_constraintdef(oid) from pg_constraint where conname = 'club_miembros_origen_check')
      = 'CHECK ((origen = ANY (ARRAY[''app''::text, ''migracion''::text])))'
  and to_regclass('public.club_negocios_contacto') is not null, pg_temp.kt('RB2'));
select pg_temp.r('R3 después del rollback, lo que no se tocó sigue igual', not exists (select 1 from _h279 where pg_temp.huella(f) is distinct from h));

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 300) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r279;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m279;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 37 or v_mut_mal > 0 or (select count(*) from _m279) <> 8 then
    raise exception '279-FALLAN: pasaron % de % (esperados 37) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '279-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
