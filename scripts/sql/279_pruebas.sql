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
create function pg_temp.err(p jsonb) returns text language sql immutable as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.msg(p jsonb) returns text language sql immutable as $f$ select coalesce(substr(p->>'error', 7), 'ACEPTÓ') $f$;
create function pg_temp.aviso(p_loc text) returns text language sql stable as $f$ select aviso_privacidad_version from public.club_config where location_id = p_loc $f$;
-- alta pública con el token tk; extra pisa campos
create function pg_temp.alta(p_tok text, n int, p_extra jsonb default '{}'::jsonb, p_web boolean default true) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.club_referente_autoalta_negocio(%L, %L::jsonb)', p_tok,
    (jsonb_build_object('nombre', 'Empleado Ficticio ' || n, 'whatsapp', pg_temp.tel(n), 'acepto', pg_temp.aviso('p279a'),
                        'email', 'empleado' || n || '@ejemplo.test', 'optin_whatsapp', true, 'optin_email', false, 'mayor_edad', true) || p_extra)::text), p_web) $f$;
-- alta desde la app (club_referente_alta) como el usuario u
create function pg_temp.alta_app(u uuid, n int, p_extra jsonb default '{}'::jsonb, p_neg uuid default null) returns jsonb language sql as $f$
  select pg_temp.como(u, format('public.club_referente_alta(%L::jsonb, %L::uuid, %L)',
    (jsonb_build_object('nombre', 'Referente App ' || n, 'whatsapp', pg_temp.tel(n), 'email', 'app' || n || '@ejemplo.test',
                        'optin_whatsapp', true, 'optin_email', true, 'mayor_edad', true, 'acepto_aviso', true) || p_extra)::text,
    p_neg, 'p279a')) $f$;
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
  and not has_table_privilege('authenticated', 'public.club_negocios_contacto', 'insert')
  and (select relrowsecurity from pg_class where oid = 'public.club_negocio_link_intentos'::regclass)
  and not exists (select 1 from pg_policies where tablename = 'club_negocio_link_intentos')
  and not has_table_privilege('authenticated', 'public.club_negocio_link_intentos', 'select'));
select pg_temp.r('A3 las 10 nuevas con estado: SECURITY DEFINER con search_path fijo; las 3 puras, sin privilegios',
  (select count(*) from pg_proc p where p.proname in ('_club_negocio_gerencia', 'club_negocio_inscripcion_ver', 'club_referente_autoalta_negocio',
     'club_negocio_ficha', 'club_negocio_contacto_guardar', 'club_negocio_link', 'club_ranking_negocios', '_club_referente_crear', 'club_referente_alta',
     'club_negocio_reasignacion_deshacer')
     and p.prosecdef and array_to_string(p.proconfig, ',') like 'search_path=%') = 10
  and not has_function_privilege('anon', 'public.club_negocio_reasignacion_deshacer(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public._club_nombres_coinciden(text,text)', 'execute')
  and not has_function_privilege('authenticated', 'public._club_referente_crear(text,uuid,jsonb,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.club_referente_alta(jsonb,uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'public._club_referente_validar(jsonb,boolean)', 'execute'));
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
  pg_temp.err(pg_temp.kt('B5')::jsonb) = 'ACEPTÓ'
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
select pg_temp.r('C6 rol referente activo, alta autoalta, con el aviso vigente y la edad confirmada',
  (select r.estado = 'activo' and r.alta_por = 'autoalta' and r.aviso_version = pg_temp.aviso('p279a') and r.aviso_aceptado_en is not null
          and r.mayor_edad_en is not null
     from public.club_miembro_roles r where r.miembro_id = pg_temp.k('E1') and r.rol = 'referente')
  and (select count(*) from public.club_miembro_roles where miembro_id = pg_temp.k('E1')) = 1);
select pg_temp.r('C7 contacto: WhatsApp normalizado, correo, permisos tal cual, cumpleaños con permiso',
  (select c.email = 'empleado1@ejemplo.test' and c.optin_whatsapp and not c.optin_email and c.cumple_dia = 29 and c.cumple_mes = 2
          and c.cumple_permiso_en is not null and c.location_id = 'p279a'
     from public.club_miembros_contacto c where c.miembro_id = pg_temp.k('E1')));
insert into _k279 (k, t) values ('C8', pg_temp.alta(pg_temp.kt('T1'), 1,
  jsonb_build_object('nombre', 'Otro Nombre', 'whatsapp', '1 555 010 0001', 'email', 'otro@ejemplo.test'))::text);
select pg_temp.r('C8 mismo WhatsApp (otro formato), ya de este negocio: {ok:true} sin link, no crea otro, no lo toca y queda registrado',
  pg_temp.kt('C8')::jsonb = '{"ok": true}'::jsonb
  and pg_temp.n_tel(1) = 1
  and (select nombre = 'Empleado Ficticio 1' from public.club_miembros where id = pg_temp.k('E1'))
  and (select email = 'empleado1@ejemplo.test' from public.club_miembros_contacto where miembro_id = pg_temp.k('E1'))
  and exists (select 1 from public.club_negocio_link_intentos i where i.negocio_id = pg_temp.k('N1') and i.miembro_id = pg_temp.k('E1')
                and i.resultado = 'ya_era_de_este_negocio' and i.negocio_anterior is null));
select pg_temp.r('C9 validaciones: aviso viejo, nombre corto, correo malo, 31-abr, cumpleaños sin permiso, permiso no booleano, WhatsApp malo, sin mayor de 18',
  pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"acepto": "v0.0"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"nombre": "A"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"email": "no-es-correo"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"cumple_dia": 31, "cumple_mes": 4, "cumple_permiso": true}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"cumple_dia": 3, "cumple_mes": 4}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"optin_email": "si"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"whatsapp": "abc"}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"mayor_edad": false}')) = 'Datos no válidos'
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1'), 3, '{"mayor_edad": "true"}')) = 'Datos no válidos'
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
-- tope: ya hay 3 altas de hoy (1, 4, 8) y 1 intento (C8): 46 altas más llegan a 50
do $t$ begin for i in 100..145 loop perform pg_temp.alta(pg_temp.kt('T1b'), i); end loop; end $t$;
select pg_temp.r('C14 tope: 50 por negocio y día (altas + intentos); el siguiente «Demasiadas altas hoy»',
  (select count(*) from public.club_miembros where negocio_id = pg_temp.k('N1') and origen = 'link_negocio') = 49
  and pg_temp.msg(pg_temp.alta(pg_temp.kt('T1b'), 147)) = 'Demasiadas altas hoy' and pg_temp.n_tel(147) = 0);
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
select pg_temp.r('D2 ranking del mes (manager A): N1 primero con 5 personas y 49 activos; N3 (otro local) no aparece',
  (select (j->0->>'negocio_id') = pg_temp.k('N1')::text and (j->0->>'personas')::int = 5 and (j->0->>'tarjetas')::int = 2
          and (j->0->>'equipo_activos')::int = 49 and not exists (select 1 from jsonb_array_elements(j) e where e->>'negocio_id' = pg_temp.k('N3')::text)
     from (select pg_temp.como(pg_temp.k('MA'), format($q$(select jsonb_agg(to_jsonb(x)) from public.club_ranking_negocios(%L, 'p279a') x)$q$, current_date)) j) y));
select pg_temp.r('D3 ranking: manager B sobre el local A, cajero y contador: 42501',
  pg_temp.err(pg_temp.como(pg_temp.k('MB'), format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a'))$q$, current_date))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a'))$q$, current_date))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a'))$q$, current_date))) = '42501');
select pg_temp.r('D4 ranking: el inactivo sin personas no aparece', (pg_temp.como(pg_temp.k('OW'),
  format($q$(select count(*) from public.club_ranking_negocios(%L, 'p279a') x where x.negocio_id = %L)$q$, current_date, pg_temp.k('N2'))))::int = 0);

-- ── E · alta de referente desde la app (club_referente_alta): los mismos datos y reglas que el link ───
insert into _k279 (k, t) values ('E_ok', pg_temp.alta_app(pg_temp.k('MA'), 200, '{"cumple_dia": 5, "cumple_mes": 6, "cumple_permiso": true}', pg_temp.k('N1'))::text);
select pg_temp.r('E1 manager A da de alta un referente: activo, del negocio, origen app, edad y aviso, cumpleaños y permisos',
  (pg_temp.kt('E_ok')::jsonb ? 'miembro_id')
  and (select m.tipo = 'referente' and m.estado = 'activo' and m.origen = 'app' and m.negocio_id = pg_temp.k('N1') and m.location_id = 'p279a'
              and r.alta_por = 'app' and r.mayor_edad_en is not null and r.aviso_version = pg_temp.aviso('p279a')
              and c.cumple_dia = 5 and c.cumple_mes = 6 and c.cumple_permiso_en is not null and c.optin_email and c.email = 'app200@ejemplo.test'
         from public.club_miembros m join public.club_miembro_roles r on r.miembro_id = m.id and r.rol = 'referente'
         join public.club_miembros_contacto c on c.miembro_id = m.id
        where m.id = (pg_temp.kt('E_ok')::jsonb->>'miembro_id')::uuid), pg_temp.kt('E_ok'));
select pg_temp.r('E2 sin mayor de 18, sin aviso, o cumpleaños sin permiso: error claro y no crea nada',
  pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 201, '{"mayor_edad": false}')) = 'Falta confirmar que es mayor de 18 años'
  and pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 201, '{"acepto_aviso": false}')) = 'Falta que acepte el aviso de privacidad'
  and pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 201, '{"cumple_dia": 5, "cumple_mes": 6}')) like 'Para guardar el cumpleaños%'
  and pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 201, '{"email": "x@"}')) = 'Correo no válido'
  and pg_temp.n_tel(201) = 0);
select pg_temp.r('E3 WhatsApp que ya está en el Club: error con el nombre, no crea otra ficha',
  pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 1)) like 'Ese WhatsApp ya está en el Club (Empleado Ficticio 1)%' and pg_temp.n_tel(1) = 1);
select pg_temp.r('E4 cajero, contador y manager de otro local: 42501',
  pg_temp.err(pg_temp.alta_app(pg_temp.k('CA'), 202)) = '42501' and pg_temp.err(pg_temp.alta_app(pg_temp.k('CO'), 202)) = '42501'
  and pg_temp.err(pg_temp.alta_app(pg_temp.k('MB'), 202)) = '42501' and pg_temp.n_tel(202) = 0);

insert into public.club_miembros (id, location_id, tipo, nombre, estado, origen)
  values ('00000000-0000-4000-8279-00000000bb01', 'p279b', 'referente', 'Persona Otro Local', 'activo', 'app');
insert into public.club_miembros_contacto (miembro_id, location_id, telefono) values ('00000000-0000-4000-8279-00000000bb01', 'p279b', pg_temp.tel(320));
select pg_temp.r('E5 WhatsApp que ya está en OTRO local: error SIN el nombre de esa persona, no crea otra ficha (ronda 3)',
  pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 320)) = 'Ese WhatsApp ya está en el Club: no se creó otra ficha' and pg_temp.n_tel(320) = 1);

-- ── G · cumpleaños: el aviso del Inicio incluye a los referentes ─────────────────────────────
insert into public.club_cumple_config (location_id, activo) values ('p279a', true)
  on conflict (location_id) do update set activo = true;
select pg_temp.r('G1 la lista del Inicio trae al referente con cumpleaños (29-feb, visto el 27-feb de 2028)',
  exists (select 1 from jsonb_array_elements(public.club_cumple_lista('p279a', date '2028-02-27')->'socios') e
           where e->>'miembro_id' = pg_temp.k('E1')::text));
insert into _k279 (k, t) values ('G2', (select coalesce(public.club_cumple_marcar(pg_temp.k('E1'), 'p279a', date '2028-02-27')::text, 'null')));
select pg_temp.r('G2 marcar «enviado» al referente funciona y sale de la lista',
  (pg_temp.kt('G2')::jsonb->>'cumple') = '2028-02-29'
  and not exists (select 1 from jsonb_array_elements(public.club_cumple_lista('p279a', date '2028-02-27')->'socios') e
                   where e->>'miembro_id' = pg_temp.k('E1')::text));
create function pg_temp.err_marcar(u uuid, d date) returns text language plpgsql as $f$
begin
  perform public.club_cumple_marcar(u, 'p279a', d);
  return 'ACEPTÓ';
exception when others then
  return sqlerrm;
end $f$;
select pg_temp.r('G4 el saludo sabe si es socio (referente: es_socio false) y los errores dicen «Ese miembro…» (ronda 3)',
  (pg_temp.kt('G2')::jsonb->'es_socio') = 'false'::jsonb
  and pg_temp.err_marcar((pg_temp.kt('E_ok')::jsonb->>'miembro_id')::uuid, date '2028-02-27') = 'Ese miembro ya no está en la lista: recargá el Inicio');
select pg_temp.r('G3 el referente dado de alta en la app (cumpleaños 5-jun) aparece una sola vez',
  (select count(*) from jsonb_array_elements(public.club_cumple_lista('p279a', date '2026-06-03')->'socios') e
    where e->>'miembro_id' = (pg_temp.kt('E_ok')::jsonb->>'miembro_id')) = 1);

-- ── H · el WhatsApp ya estaba (ronda 2, el dueño): referente que coincide → reasignado y deshacer; no coincide → no se
--        mueve; socio → solo el registro. La página responde igual en los tres.
select pg_temp.r('H0 nombres: sin tildes ni mayúsculas, primer nombre igual y un apellido en común',
  public._club_nombres_coinciden('María José Pérez Ficticia', 'maria perez') and public._club_nombres_coinciden('Ana', 'Ana López')
  and public._club_nombres_coinciden('José de la Cruz', 'jose cruz') and not public._club_nombres_coinciden('Ana Gómez', 'Ana Ruiz')
  and not public._club_nombres_coinciden('Pedro Gómez', 'Ana Gómez') and not public._club_nombres_coinciden('', 'Ana'));
insert into public.club_negocios (id, location_id, nombre, tipo, activo) values
  ('00000000-0000-4000-8279-00000000ee04', 'p279a', 'Negocio Mutaciones 279', 'otro', true),
  ('00000000-0000-4000-8279-00000000ee05', 'p279a', 'Negocio Origen 279', 'tienda', true);
insert into _k279 (k, id) values ('N4', '00000000-0000-4000-8279-00000000ee04'), ('N5', '00000000-0000-4000-8279-00000000ee05');
insert into _k279 (k, t) values ('T3', (pg_temp.como(pg_temp.k('OW'), $q$public.club_negocio_link('00000000-0000-4000-8279-00000000ee04')$q$))#>>'{}');
insert into _k279 (k, t) values ('RAj', pg_temp.alta_app(pg_temp.k('MA'), 300, '{"nombre": "María José Pérez Ficticia"}', pg_temp.k('N5'))::text);
insert into _k279 (k, id) values ('RA', (pg_temp.kt('RAj')::jsonb->>'miembro_id')::uuid);
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen)
values ('p279a', pg_temp.k('RA'), 'tarjeta', 2, 4, 1000, now(), 'app');
create function pg_temp.neg(u uuid) returns uuid language sql stable as $f$ select negocio_id from public.club_miembros where id = u $f$;
create function pg_temp.movs(u uuid) returns int language sql stable as $f$ select count(*)::int from public.club_movimientos where miembro_id = u $f$;
create function pg_temp.alta_neg(p_tok text, n int, p_nombre text) returns uuid language plpgsql as $f$
begin
  perform pg_temp.alta(p_tok, n, jsonb_build_object('nombre', p_nombre));
  return (select m.negocio_id from public.club_miembros m join public.club_miembros_contacto c on c.miembro_id = m.id
           where c.telefono = pg_temp.tel(n) order by m.created_at limit 1);
end $f$;
insert into _k279 (k, t) values ('H1', pg_temp.alta(pg_temp.kt('T3'), 300, '{"nombre": "maria jose perez"}')::text);
select pg_temp.r('H1 referente de otro negocio con el nombre que coincide: se reasigna al negocio del link, con sus créditos; la página responde igual',
  pg_temp.kt('H1')::jsonb = '{"ok": true}'::jsonb and pg_temp.neg(pg_temp.k('RA')) = pg_temp.k('N4') and pg_temp.n_tel(300) = 1
  and pg_temp.movs(pg_temp.k('RA')) = 1
  and exists (select 1 from public.club_negocio_link_intentos i where i.negocio_id = pg_temp.k('N4') and i.miembro_id = pg_temp.k('RA')
                and i.resultado = 'reasignado' and i.negocio_anterior = pg_temp.k('N5') and i.origen = 'link_negocio'));
insert into _k279 (k, t) values ('INT', (select i.id::text from public.club_negocio_link_intentos i
  where i.negocio_id = pg_temp.k('N4') and i.miembro_id = pg_temp.k('RA') and i.resultado = 'reasignado'));
select pg_temp.r('H2 la ficha del negocio nuevo: «viene de Negocio Origen 279» y el intento con «deshacer»',
  (select exists (select 1 from jsonb_array_elements(j->'equipo') e where e->>'id' = pg_temp.k('RA')::text and e->>'viene_de' = 'Negocio Origen 279')
          and exists (select 1 from jsonb_array_elements(j->'intentos') e where e->>'resultado' = 'reasignado' and (e->>'puede_deshacer')::boolean
                        and e->>'negocio_anterior' = 'Negocio Origen 279')
     from (select pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_ficha(%L)', pg_temp.k('N4'))) j) x));
insert into _k279 (k, t) values ('H3c', pg_temp.como(pg_temp.k('CA'), format('public.club_negocio_reasignacion_deshacer(%s)', pg_temp.kt('INT')))::text);
insert into _k279 (k, t) values ('H3b', pg_temp.como(pg_temp.k('MB'), format('public.club_negocio_reasignacion_deshacer(%s)', pg_temp.kt('INT')))::text);
insert into _k279 (k, t) values ('H3', pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_reasignacion_deshacer(%s)', pg_temp.kt('INT')))::text);
insert into _k279 (k, t) values ('H3x', pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_reasignacion_deshacer(%s)', pg_temp.kt('INT')))::text);
select pg_temp.r('H3 deshacer: cajero y manager de otro local 42501; el manager lo devuelve al negocio anterior; no se deshace dos veces',
  pg_temp.err(pg_temp.kt('H3c')::jsonb) = '42501' and pg_temp.err(pg_temp.kt('H3b')::jsonb) = '42501'
  and pg_temp.err(pg_temp.kt('H3')::jsonb) = 'ACEPTÓ' and pg_temp.neg(pg_temp.k('RA')) = pg_temp.k('N5') and pg_temp.movs(pg_temp.k('RA')) = 1
  and pg_temp.msg(pg_temp.kt('H3x')::jsonb) = 'Ese cambio ya se deshizo'
  and (select deshecho_en is not null and deshecho_por = pg_temp.k('MA') from public.club_negocio_link_intentos where id = pg_temp.kt('INT')::bigint));
insert into _k279 (k, t) values ('H4', pg_temp.alta(pg_temp.kt('T3'), 300, '{"nombre": "Pedro Otro Ficticio"}')::text);
select pg_temp.r('H4 referente con un nombre que NO coincide: no se mueve, queda registrado, la página responde igual',
  pg_temp.kt('H4')::jsonb = '{"ok": true}'::jsonb and pg_temp.neg(pg_temp.k('RA')) = pg_temp.k('N5')
  and exists (select 1 from public.club_negocio_link_intentos i where i.negocio_id = pg_temp.k('N4') and i.miembro_id = pg_temp.k('RA')
                and i.resultado = 'nombre_no_coincide' and i.negocio_anterior is null));
insert into _k279 (k, t) values ('S1', pg_temp.como(pg_temp.k('CA'), format('public.club_socio_alta_caja_v3(%L, %L, null, true, true, null, null, false, %L)',
  'Socia Ficticia Uno', pg_temp.tel(310), 'p279a'))::text);
insert into _k279 (k, t) values ('H5', pg_temp.alta(pg_temp.kt('T3'), 310, '{"nombre": "Socia Ficticia Uno"}')::text);
select pg_temp.r('H5 socio del Local Club: no se cambia su tipo ni su negocio; queda «pendiente de doble rol»; la página responde igual',
  pg_temp.err(pg_temp.kt('S1')::jsonb) = 'ACEPTÓ' and pg_temp.kt('H5')::jsonb = '{"ok": true}'::jsonb
  and (select m.tipo = 'socio' and m.negocio_id is null from public.club_miembros m join public.club_miembros_contacto c on c.miembro_id = m.id
        where c.telefono = pg_temp.tel(310))
  and exists (select 1 from public.club_negocio_link_intentos i join public.club_miembros_contacto c on c.miembro_id = i.miembro_id
               where i.negocio_id = pg_temp.k('N4') and c.telefono = pg_temp.tel(310) and i.resultado = 'socio_pendiente_doble_rol'),
  pg_temp.kt('S1'));
select pg_temp.r('H6 dedup entre negocios con un WhatsApp de N1 cuyo nombre no coincide: no crea otro ni lo mueve',
  pg_temp.alta_neg(pg_temp.kt('T3'), 1, 'Otra Persona Distinta') = pg_temp.k('N1') and pg_temp.n_tel(1) = 1);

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
  'if v_hoy >= 50 then', 'if v_hoy >= 5000 then',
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

select pg_temp.mutar('M9 el aviso de cumpleaños vuelve a ser solo de socios', 'public.club_cumple_lista(text,date)',
  $s$r.rol in ('socio', 'referente')$s$, $s$r.rol = 'socio'$s$,
  $c$(exists (select 1 from jsonb_array_elements(public.club_cumple_lista('p279a', date '2026-06-03')->'socios') e
              where e->>'miembro_id' = (pg_temp.kt('E_ok')::jsonb->>'miembro_id')))$c$);
select pg_temp.mutar('M10 la validación común sin «mayor de 18»', 'public._club_referente_validar(jsonb,boolean)',
  $s$if (p_datos->'mayor_edad') is distinct from 'true'::jsonb then$s$, 'if false then',
  $c$(pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 203, '{"mayor_edad": false}')) = 'Falta confirmar que es mayor de 18 años')$c$);
select pg_temp.mutar('M11 el alta de la app sin dedup', 'public.club_referente_alta(jsonb,uuid,text)',
  'if v_id is not null then', 'if false then',
  $c$(pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 1)) like 'Ese WhatsApp ya está en el Club%')$c$);

select pg_temp.mutar('M12 reasigna sin mirar el nombre', 'public.club_referente_autoalta_negocio(text,jsonb)',
  $s$when public._club_nombres_coinciden(v_d->>'nombre', v_ex.nombre) then 'reasignado'$s$, $s$when true then 'reasignado'$s$,
  $c$(pg_temp.alta_neg(pg_temp.kt('T3'), 300, 'Pedro Otro Ficticio') = pg_temp.k('N5'))$c$);
select pg_temp.mutar('M13 el socio también se reasigna', 'public.club_referente_autoalta_negocio(text,jsonb)',
  $s$when v_ex.tipo = 'socio' then 'socio_pendiente_doble_rol'$s$, $s$when v_ex.tipo = 'socio' then 'reasignado'$s$,
  $c$(pg_temp.alta_neg(pg_temp.kt('T3'), 310, 'Socia Ficticia Uno') is null)$c$);
create function pg_temp.reasigna_y_deshace() returns boolean language plpgsql as $f$
declare v_int bigint;
begin
  perform pg_temp.alta(pg_temp.kt('T3'), 300, '{"nombre": "maria jose perez"}');
  select max(i.id) into v_int from public.club_negocio_link_intentos i where i.miembro_id = pg_temp.k('RA') and i.resultado = 'reasignado';
  perform pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_reasignacion_deshacer(%s)', v_int));
  return pg_temp.neg(pg_temp.k('RA')) = pg_temp.k('N5');
end $f$;
select pg_temp.mutar('M14 deshacer no devuelve al negocio anterior', 'public.club_negocio_reasignacion_deshacer(bigint)',
  'set negocio_id = v_i.negocio_anterior,', 'set negocio_id = negocio_id,', 'pg_temp.reasigna_y_deshace()');
select pg_temp.mutar('M15 el nombre se compara con tildes', 'public._club_nombre_palabras(text)',
  $s$translate(lower(coalesce(p, '')), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc')$s$, $s$lower(coalesce(p, ''))$s$,
  $c$(public._club_nombres_coinciden('María José Pérez', 'maria jose perez'))$c$);

select pg_temp.mutar('M16 el alta de la app muestra el nombre de otro local', 'public.club_referente_alta(jsonb,uuid,text)',
  'where m.id = v_id and m.location_id = v_loc;', 'where m.id = v_id;',
  $c$(pg_temp.msg(pg_temp.alta_app(pg_temp.k('MA'), 320)) = 'Ese WhatsApp ya está en el Club: no se creó otra ficha')$c$);

-- ── vuelta atrás ────────────────────────────────────────────────────────────────────────────
create function pg_temp.rb() returns text language plpgsql as $f$
begin
  execute $rb279$
-- @@279R@@   (aquí va el cuerpo del rollback sin begin/commit)
$rb279$;
  return 'sin error';
exception when others then
  return sqlerrm;
end $f$;
insert into _k279 (k, t) values ('RB1', coalesce(pg_temp.rb(), 'sin error'));
select pg_temp.r('R1 con inscriptos por link, el rollback se para sin tocar nada',
  pg_temp.kt('RB1') like '279 rollback: hay miembros inscriptos%' and to_regprocedure('public.club_negocio_link(uuid,boolean)') is not null);
update public.club_miembros set origen = 'app' where origen = 'link_negocio';
set constraints all immediate;   -- sin eventos de trigger pendientes sobre club_miembros (si no, el ALTER TABLE no corre)
insert into _k279 (k, t) values ('RB2', coalesce(pg_temp.rb(), 'sin error'));
select pg_temp.r('R2 sin inscriptos: el rollback saca las 13 funciones, devuelve el cumpleaños de la 173, vuelve el check de la 150 y conserva la tabla con datos',
  pg_temp.kt('RB2') = 'sin error'
  and not exists (select 1 from pg_proc where proname in ('_club_negocio_gerencia', 'club_negocio_inscripcion_ver', 'club_referente_autoalta_negocio',
                    'club_negocio_ficha', 'club_negocio_contacto_guardar', 'club_negocio_link', 'club_ranking_negocios',
                    '_club_referente_validar', '_club_referente_crear', 'club_referente_alta',
                    'club_negocio_reasignacion_deshacer', '_club_nombres_coinciden', '_club_nombre_palabras'))
  and pg_temp.huella('public.club_cumple_lista(text,date)') = 'e72e1c35559cc28eab6015bb55e7a62c'
  and pg_temp.huella('public.club_cumple_marcar(uuid,text,date)') = '12306fe76e60fe7339d2904e1176ec97'
  and (select pg_get_constraintdef(oid) from pg_constraint where conname = 'club_miembros_origen_check')
      = 'CHECK ((origen = ANY (ARRAY[''app''::text, ''migracion''::text])))'
  and to_regclass('public.club_negocios_contacto') is not null and to_regclass('public.club_negocio_link_intentos') is not null, pg_temp.kt('RB2'));
select pg_temp.r('R3 después del rollback, lo que no se tocó sigue igual', not exists (select 1 from _h279 where pg_temp.huella(f) is distinct from h));

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 300) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r279;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m279;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 52 or v_mut_mal > 0 or (select count(*) from _m279) <> 16 then
    raise exception '279-FALLAN: pasaron % de % (esperados 52) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '279-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
