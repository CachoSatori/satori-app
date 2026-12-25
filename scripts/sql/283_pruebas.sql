-- 283_pruebas · Encargado del negocio, vínculo miembro↔negocio↔rol, meta grupal e invitación grupal, top 3 y portal.
-- UNA transacción descartada (staging con el conector o Postgres 16 local): guarda huellas de lo que NO se toca, aplica
-- la 283, arma datos ficticios, corre los casos, cada MUTACIÓN (función rota a propósito en una subtransacción que se
-- deshace), mide P2, prueba la vuelta atrás y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/283_pruebas.py. Resultado: «283-OK …» o «283-FALLAN …».
--
-- MARCADORES: «-- @@283@@» → cuerpo de la 283 sin begin/commit; «-- @@283R@@» → cuerpo del rollback sin begin/commit;
-- «-- @@283H@@» → nada, o (con --aplicada) las huellas de antes de aplicarla.
--
-- Todo ficticio. Locales p283a y p283b. OW owner (el primero activo; si no hay, uno ficticio: base local) · MA manager A
-- · MB manager B · CA cajero A · CB cajero B · CO contador. Negocios: NC grupo de casas (A), NT tienda nueva (A), NH otro
-- negocio (A), NB negocio del local B. X = la persona del caso real: concierge_pm de NC (su negocio_id), socia del Local
-- Club y encargada de NT y de NH. WhatsApp ficticios (+1 555 02xx).
begin;
create temp table _r283 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r283 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k283 (k text primary key, id uuid, t text) on commit drop;
grant select on _k283 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k283 where k = p_k $f$;
create function pg_temp.kt(p_k text) returns text language sql stable as $f$ select t from _k283 where k = p_k $f$;
create function pg_temp.tel(n int) returns text language sql immutable as $f$ select '+1555020' || lpad(n::text, 4, '0') $f$;
create function pg_temp.huella(p_fn text) returns text language sql stable as $f$
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = p_fn::regprocedure $f$;

-- huellas de lo que la 283 NO toca
create temp table _h283 on commit drop as
select f, pg_temp.huella(f) as h from unnest(array['public.club_portal(text)', 'public.club_portal_datos(text)',
  'public.club_resolver__nucleo(text)', 'public.club_canje_aplicar(uuid,text,numeric,text,uuid,jsonb,text)',
  'public.club_ranking_negocios(date,text)', 'public.club_negocio_ficha(uuid)', 'public._club_negocio_gerencia(uuid)',
  'public.club_roles_desde_miembro()', 'public.club_config_auditar()']) f
 where to_regprocedure(f) is not null;
-- @@283H@@   (con --aplicada: las huellas de ANTES de aplicar la 283)

-- @@283@@   (aquí va el cuerpo de la 283 sin begin/commit)

-- owner: el primero activo; en una base local sin owner, uno ficticio
do $ow$
begin
  if not exists (select 1 from public.profiles p where p.is_active and p.role::text = 'owner') then
    insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8283-0000000000f1', '{"full_name": "Owner Ficticio 283"}');
    update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8283-0000000000f1';
  end if;
end $ow$;
insert into _k283 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8283-0000000000a1'), ('MB', '00000000-0000-4000-8283-0000000000b1'),
  ('CA', '00000000-0000-4000-8283-0000000000c1'), ('CB', '00000000-0000-4000-8283-0000000000c2'),
  ('CO', '00000000-0000-4000-8283-0000000000d1'), ('CC', '00000000-0000-4000-8283-0000000000c3');
insert into public.locations (id, name) values ('p283a', 'Local Ficticio A'), ('p283b', 'Local Ficticio B') on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values ('p283a', 'Local Ficticio A', true), ('p283b', 'Local Ficticio B', true);
-- el corte de la meta en un mes viejo para probar también el mes anterior (C6); C9 prueba el corte
update public.club_config set equipo_meta_desde = date '2020-01-01' where location_id in ('p283a', 'p283b');
update public.club_config_global set club_url = coalesce(club_url, 'https://club.ejemplo.test');
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k283 where k in ('MA', 'MB', 'CA', 'CB', 'CO', 'CC');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('MB', 'manager'), ('CA', 'cajero'), ('CB', 'cajero'), ('CO', 'contador'), ('CC', 'cajero')) x(k, rol) where p.id = pg_temp.k(x.k);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p283a', true), (pg_temp.k('MB'), 'p283b', true), (pg_temp.k('CA'), 'p283a', true), (pg_temp.k('CB'), 'p283b', true), (pg_temp.k('CC'), 'p283a', true);
insert into public.club_negocios (id, location_id, nombre, tipo, activo) values
  ('00000000-0000-4000-8283-00000000ee01', 'p283a', 'Grupo Casas Ficticio 283', 'host', true),
  ('00000000-0000-4000-8283-00000000ee02', 'p283a', 'Tienda Nueva Ficticia 283', 'tienda', true),
  ('00000000-0000-4000-8283-00000000ee03', 'p283a', 'Hotel Ficticio 283', 'hotel', true),
  ('00000000-0000-4000-8283-00000000ee04', 'p283b', 'Negocio B 283', 'hotel', true);
insert into _k283 (k, id) values ('NC', '00000000-0000-4000-8283-00000000ee01'), ('NT', '00000000-0000-4000-8283-00000000ee02'),
  ('NH', '00000000-0000-4000-8283-00000000ee03'), ('NB', '00000000-0000-4000-8283-00000000ee04');
select public.club_web_clave_cargar(encode(extensions.digest('clave-de-prueba-del-club-283-0123456789abcdef', 'sha256'), 'hex'));

-- miembros: X (concierge de NC + socia), Y (referente de NH), equipo de NT (E1..E4), equipo de NH (H1, H2), Z (local B)
insert into public.club_miembros (id, location_id, tipo, nombre, negocio_id, estado) values
  ('00000000-0000-4000-8283-0000000001a1', 'p283a', 'concierge_pm', 'Ana Ficticia Doble', '00000000-0000-4000-8283-00000000ee01', 'activo'),
  ('00000000-0000-4000-8283-0000000001a2', 'p283a', 'referente', 'Bruno Ficticio Otro', '00000000-0000-4000-8283-00000000ee03', 'activo'),
  ('00000000-0000-4000-8283-0000000001e1', 'p283a', 'referente', 'Carla Equipo Uno', '00000000-0000-4000-8283-00000000ee02', 'activo'),
  ('00000000-0000-4000-8283-0000000001e2', 'p283a', 'referente', 'Diego Equipo Dos', '00000000-0000-4000-8283-00000000ee02', 'activo'),
  ('00000000-0000-4000-8283-0000000001e3', 'p283a', 'referente', 'Elena Equipo Tres', '00000000-0000-4000-8283-00000000ee02', 'activo'),
  ('00000000-0000-4000-8283-0000000001e4', 'p283a', 'referente', 'Fabio Equipo Baja', '00000000-0000-4000-8283-00000000ee02', 'baja'),
  ('00000000-0000-4000-8283-0000000001f1', 'p283a', 'referente', 'Gina Hotel Uno', '00000000-0000-4000-8283-00000000ee03', 'activo'),
  ('00000000-0000-4000-8283-0000000001b1', 'p283b', 'referente', 'Zoe Ficticia Local B', '00000000-0000-4000-8283-00000000ee04', 'activo');
insert into _k283 (k, id) values ('X', '00000000-0000-4000-8283-0000000001a1'), ('Y', '00000000-0000-4000-8283-0000000001a2'),
  ('E1', '00000000-0000-4000-8283-0000000001e1'), ('E2', '00000000-0000-4000-8283-0000000001e2'), ('E3', '00000000-0000-4000-8283-0000000001e3'),
  ('E4', '00000000-0000-4000-8283-0000000001e4'), ('H1', '00000000-0000-4000-8283-0000000001f1'), ('Z', '00000000-0000-4000-8283-0000000001b1');
insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por) values (pg_temp.k('X'), 'socio', 'activo', 'gerencia')
  on conflict (miembro_id, rol) do update set estado = 'activo';
insert into public.club_miembros_contacto (miembro_id, location_id, telefono)
select id, case when k = 'Z' then 'p283b' else 'p283a' end, pg_temp.tel(n) from (values ('X', 1), ('Y', 2), ('E1', 11), ('E2', 12), ('E3', 13), ('Z', 90)) v(k, n)
  join _k283 using (k);
create temp table _antes on commit drop as
select m.id, m.negocio_id, m.tipo, (select array_agg(r.rol || ':' || r.estado order by r.rol) from public.club_miembro_roles r where r.miembro_id = m.id) roles
  from public.club_miembros m where m.id = pg_temp.k('X');

-- tarjeta(miembro, minutos atrás, origen)
create function pg_temp.tarjeta(p_m uuid, p_min int, p_origen text default 'app', p_loc text default 'p283a') returns void language sql as $f$
  insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen)
  values (p_loc, p_m, 'tarjeta', 2, 4, 1000, now() - make_interval(mins => p_min), p_origen) $f$;
-- factura del PoS ficticia (cobrada hace 5 min) para la caja
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
values ('p283a', '9283001', now() - interval '5 minutes', 'C', 'salon', 'cajero', true, 'ok'),
       ('p283a', '9283002', now() - interval '5 minutes', 'C', 'salon', 'cajero', true, 'ok'),
       ('p283a', '9283003', now() - interval '5 minutes', 'C', 'salon', 'cajero', true, 'ok'),
       ('p283a', '9283004', now() - interval '5 minutes', 'C', 'salon', 'cajero', true, 'ok');
-- pax de cada factura (ronda 2: integrantes ≤ pax del pedido): 6, 3, sin pax, 2
update public.pos_ndf_tickets set pax = x.pax from (values ('9283001', 6), ('9283002', 3), ('9283003', 0), ('9283004', 2)) x(nf, pax)
 where local = 'p283a' and numero_factura = x.nf;
-- código de canje /k/ vigente del miembro (como lo genera su portal); devuelve el texto
create function pg_temp.nuevo_cod(m uuid, p_vencido boolean default false) returns text language plpgsql as $f$
declare c text := public.club_gen_codigo(6);
begin
  -- un solo código vigente por miembro (índice de la 150): el nuevo reemplaza al anterior, como en el portal
  update public.club_codigos_canje set invalidado_en = now() where miembro_id = m and usado_en is null and invalidado_en is null;
  insert into public.club_codigos_canje (location_id, miembro_id, codigo_hash, creado_en, vence_en)
  select mm.location_id, m, public.club_codigo_hash(c),
         case when p_vencido then now() - interval '20 minutes' else now() end,
         case when p_vencido then now() - interval '15 minutes' else now() + interval '5 minutes' end
    from public.club_miembros mm where mm.id = m;
  return c;
end $f$;
create function pg_temp.hoy() returns date language sql stable as $f$ select (now() at time zone 'America/Costa_Rica')::date $f$;
create function pg_temp.pos(n text) returns jsonb language sql immutable as $f$
  select jsonb_build_object('modo', 'factura', 'local', 'p283a', 'numero_factura', n) $f$;

-- como(usuario, expr): la expresión como ese usuario (null = anon CON el header de club-web); errores como {"error": "SQLSTATE:msg"}
create function pg_temp.como(p_uid uuid, p_sql text, p_web boolean default true) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.headers', case when p_web then '{"x-club-web":"clave-de-prueba-del-club-283-0123456789abcdef"}' else '' end, true);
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
create function pg_temp.ficha(u uuid, n uuid) returns jsonb language sql as $f$
  select pg_temp.como(u, format('public.club_negocio_encargado_ficha(%L)', n)) $f$;
create function pg_temp.asignar(u uuid, n uuid, m uuid) returns jsonb language sql as $f$
  select pg_temp.como(u, format('public.club_negocio_encargado_asignar(%L, %L)', n, m)) $f$;
create function pg_temp.cand(u uuid, n uuid, q text) returns jsonb language sql as $f$
  select pg_temp.como(u, format('(select coalesce(jsonb_agg(to_jsonb(c)), %L::jsonb) from public.club_negocio_encargado_candidatos(%L, %L) c)', '[]', n, q)) $f$;
create function pg_temp.caja(u uuid, m uuid) returns jsonb language sql as $f$
  select pg_temp.como(u, format('public.club_invitacion_grupal_caja(%L)', m)) $f$;
-- cod '' (por defecto) = un código nuevo y vigente del miembro m; null = sin código; otro texto = ese código
create function pg_temp.usar(u uuid, inv uuid, m uuid, n int, p jsonb, op uuid, cod text default '') returns jsonb language plpgsql as $f$
begin
  if cod = '' then cod := pg_temp.nuevo_cod(m); end if;
  return pg_temp.como(u, format('public.club_invitacion_grupal_usar(%L, %L, %s, %L::jsonb, %L, %L)', inv, m, coalesce(n::text, 'null'), p, op, cod));
end $f$;
create function pg_temp.portal(m uuid, p_web boolean default true) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.club_portal_encargado(%L)', (select token_portal from public.club_miembros where id = m)), p_web) $f$;
create function pg_temp.vig(n uuid) returns uuid language sql stable as $f$
  select miembro_id from public.club_miembro_negocios where negocio_id = n and rol = 'encargado' and hasta is null $f$;

-- OJO (instantánea): cada acción que escribe va en una sentencia propia (insert en _k283) y el chequeo, en la siguiente.

-- ── A · permisos y catálogo ─────────────────────────────────────────────────────────────────
select pg_temp.r('A1 anon ejecuta solo club_portal_encargado; las de gerencia, caja y owner solo authenticated; las internas nadie',
  has_function_privilege('anon', 'public.club_portal_encargado(text)', 'execute')
  and has_function_privilege('anon', 'public.club_invitacion_codigo_generar(text)', 'execute')
  and not has_function_privilege('anon', 'public.club_invitacion_grupal_usar(uuid,uuid,integer,jsonb,uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.club_negocio_encargado_ficha(uuid,date)', 'execute')
  and not has_function_privilege('anon', 'public.club_invitacion_grupal_usar(uuid,uuid,integer,jsonb,uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.club_negocios_top3(date,text)', 'execute')
  and has_function_privilege('authenticated', 'public.club_invitacion_grupal_caja(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._club_invitaciones_materializar(uuid)', 'execute')
  and not has_function_privilege('anon', 'public._club_invitaciones_materializar(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public._club_equipo_ranking(uuid,date)', 'execute')
  and not has_function_privilege('authenticated', 'public._club_encargado_de(uuid)', 'execute'));
select pg_temp.r('A2 las 4 tablas nuevas: RLS encendida, sin políticas ni privilegios para anon/authenticated',
  (select bool_and(c.relrowsecurity) and count(*) = 4 from pg_class c where c.oid in ('public.club_miembro_negocios'::regclass,
     'public.club_invitaciones_grupales'::regclass, 'public.club_invitacion_usos'::regclass, 'public.club_negocio_beneficios'::regclass))
  and not exists (select 1 from pg_policies where tablename in ('club_miembro_negocios', 'club_invitaciones_grupales', 'club_invitacion_usos', 'club_negocio_beneficios'))
  and not has_table_privilege('authenticated', 'public.club_miembro_negocios', 'select')
  and not has_table_privilege('authenticated', 'public.club_invitacion_usos', 'insert')
  and not has_table_privilege('anon', 'public.club_invitaciones_grupales', 'select')
  and not has_table_privilege('authenticated', 'public.club_negocio_beneficios', 'select'));
select pg_temp.r('A3 todas las nuevas son SECURITY DEFINER con search_path fijo (salvo la pura del nombre de pila)',
  (select count(*) from pg_proc p where p.proname in ('_club_equipo_tarjetas_mes', '_club_encargado_de', '_club_invitaciones_materializar',
     '_club_invitacion_estado', '_club_invitacion_max', '_club_equipo_ranking', 'club_negocio_encargado_candidatos', 'club_negocio_encargado_asignar',
     'club_negocio_encargado_quitar', 'club_negocio_encargado_ficha', 'club_negocio_aviso_encargado', 'club_negocios_top3',
     'club_negocio_beneficio_registrar', 'club_negocio_beneficio_anular', 'club_invitacion_grupal_caja', 'club_invitacion_grupal_usar',
     'club_invitacion_uso_deshacer', 'club_portal_encargado', 'club_invitacion_codigo_generar')
     and p.prosecdef and array_to_string(p.proconfig, ',') like 'search_path=%') = 19);
select pg_temp.r('A4 config: meta 10, vencimiento 60 días y corte 2026-12-01 por defecto (columna nueva)',
  (select equipo_meta_tarjetas = 10 and invitacion_grupal_vence_dias = 60 from public.club_config where location_id = 'p283a')
  and (select column_default from information_schema.columns where table_name = 'club_config' and column_name = 'equipo_meta_desde') like '%2026-12-01%');

-- ── B · elegir el encargado ─────────────────────────────────────────────────────────────────
select pg_temp.r('B1 manager A busca por nombre: encuentra a la persona con su tipo, su negocio y sus dos roles',
  (select bool_or(e->>'id' = pg_temp.k('X')::text and e->>'tipo' = 'concierge_pm' and e->>'negocio' = 'Grupo Casas Ficticio 283'
                  and e->'roles' @> '["socio","concierge_pm"]'::jsonb)
     from jsonb_array_elements(pg_temp.cand(pg_temp.k('MA'), pg_temp.k('NT'), 'ana ficti')) e), pg_temp.cand(pg_temp.k('MA'), pg_temp.k('NT'), 'ana ficti')::text);
select pg_temp.r('B2 por WhatsApp completo y por los 4 últimos dígitos: solo esa persona',
  jsonb_array_length(pg_temp.cand(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.tel(1))) = 1
  and pg_temp.cand(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.tel(1))->0->>'id' = pg_temp.k('X')::text
  and (select bool_or(e->>'id' = pg_temp.k('X')::text) from jsonb_array_elements(pg_temp.cand(pg_temp.k('MA'), pg_temp.k('NT'), '0001')) e));
select pg_temp.r('B3 no trae miembros de otro local ni de baja',
  jsonb_array_length(pg_temp.cand(pg_temp.k('OW'), pg_temp.k('NT'), 'zoe ficticia')) = 0
  and jsonb_array_length(pg_temp.cand(pg_temp.k('MA'), pg_temp.k('NT'), 'fabio equipo')) = 0);
select pg_temp.r('B4 manager B (otro local), cajero y contador: 42501 al buscar',
  pg_temp.err(pg_temp.cand(pg_temp.k('MB'), pg_temp.k('NT'), 'ana')) = '42501'
  and pg_temp.err(pg_temp.cand(pg_temp.k('CA'), pg_temp.k('NT'), 'ana')) = '42501'
  and pg_temp.err(pg_temp.cand(pg_temp.k('CO'), pg_temp.k('NT'), 'ana')) = '42501');
insert into _k283 (k, t) values ('AS1', pg_temp.asignar(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.k('Y'))::text);
insert into _k283 (k, t) values ('AS2', pg_temp.asignar(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.k('X'))::text);
select pg_temp.r('B5 cambiar el encargado deja historial: uno vigente, el anterior cerrado como «reemplazo»',
  pg_temp.vig(pg_temp.k('NT')) = pg_temp.k('X')
  and (select count(*) from public.club_miembro_negocios where negocio_id = pg_temp.k('NT')) = 2
  and exists (select 1 from public.club_miembro_negocios where negocio_id = pg_temp.k('NT') and miembro_id = pg_temp.k('Y') and motivo_fin = 'reemplazo' and hasta is not null)
  and (pg_temp.kt('AS2')::jsonb->>'anterior') = pg_temp.k('Y')::text, pg_temp.kt('AS2'));
select pg_temp.r('B6 asignar al mismo, a uno de otro local o de baja: error claro; manager B y cajero: 42501',
  pg_temp.msg(pg_temp.asignar(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.k('X'))) = 'Ya es el encargado de este negocio'
  and pg_temp.msg(pg_temp.asignar(pg_temp.k('OW'), pg_temp.k('NT'), pg_temp.k('Z'))) like 'Ese miembro es de otro local%'
  and pg_temp.msg(pg_temp.asignar(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.k('E4'))) like 'Ese miembro no está activo%'
  and pg_temp.err(pg_temp.asignar(pg_temp.k('MB'), pg_temp.k('NT'), pg_temp.k('Y'))) = '42501'
  and pg_temp.err(pg_temp.asignar(pg_temp.k('CA'), pg_temp.k('NT'), pg_temp.k('Y'))) = '42501');
insert into _k283 (k, t) values ('AS3', pg_temp.asignar(pg_temp.k('OW'), pg_temp.k('NH'), pg_temp.k('X'))::text);
select pg_temp.r('B7 la misma persona es encargada de DOS negocios; su negocio_id, su tipo y sus roles no cambian',
  pg_temp.vig(pg_temp.k('NH')) = pg_temp.k('X') and pg_temp.vig(pg_temp.k('NT')) = pg_temp.k('X')
  and (select m.negocio_id = a.negocio_id and m.tipo = a.tipo
              and (select array_agg(r.rol || ':' || r.estado order by r.rol) from public.club_miembro_roles r where r.miembro_id = m.id) = a.roles
         from public.club_miembros m join _antes a on a.id = m.id), pg_temp.kt('AS3'));
create function pg_temp.dos_vigentes() returns boolean language plpgsql as $f$
begin
  insert into public.club_miembro_negocios (miembro_id, negocio_id, rol) values (pg_temp.k('Y'), pg_temp.k('NT'), 'encargado');
  return false;
exception when unique_violation then return true;
end $f$;
select pg_temp.r('B8 la base no deja dos encargados vigentes en un negocio (índice único)', pg_temp.dos_vigentes());
insert into _k283 (k, t) values ('Q1', pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_encargado_quitar(%L)', pg_temp.k('NH')))::text);
select pg_temp.r('B9 quitar el encargado de NH: queda sin vigente y con motivo «quitado»; quitar otra vez da error',
  pg_temp.vig(pg_temp.k('NH')) is null
  and exists (select 1 from public.club_miembro_negocios where negocio_id = pg_temp.k('NH') and motivo_fin = 'quitado')
  and pg_temp.msg(pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_encargado_quitar(%L)', pg_temp.k('NH')))) = 'Este negocio no tiene encargado');
insert into _k283 (k, t) values ('AS4', pg_temp.asignar(pg_temp.k('MA'), pg_temp.k('NH'), pg_temp.k('X'))::text);

-- ── C · meta del mes e invitación ───────────────────────────────────────────────────────────
-- equipo de NT: 9 tarjetas de la app este mes + 4 de la carga inicial (migracion) + 3 del mes anterior
select pg_temp.tarjeta(pg_temp.k(case g % 3 when 0 then 'E1' when 1 then 'E2' else 'E3' end), 10 + g) from generate_series(1, 9) g;
select pg_temp.tarjeta(pg_temp.k('E1'), 5, 'migracion') from generate_series(1, 4);
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen)
select 'p283a', pg_temp.k('E2'), 'tarjeta', 1, 4, 1000, date_trunc('month', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica' - interval '2 days', 'app'
  from generate_series(1, 3);
-- la encargada trae gente con su propio QR: cuenta para SU negocio (NC), no para NT
select pg_temp.tarjeta(pg_temp.k('X'), 3) from generate_series(1, 5);
insert into _k283 (k, t) values ('F1', pg_temp.ficha(pg_temp.k('MA'), pg_temp.k('NT'))::text);
select pg_temp.r('C1 con 9 tarjetas de la app (+4 de migración, +3 del mes anterior, +5 de la encargada en su negocio): 9 de 10 y sin invitación',
  (pg_temp.kt('F1')::jsonb->>'tarjetas')::int = 9 and (pg_temp.kt('F1')::jsonb->>'meta')::int = 10
  and pg_temp.kt('F1')::jsonb->'invitaciones' = '[]'::jsonb
  and not exists (select 1 from public.club_invitaciones_grupales where negocio_id = pg_temp.k('NT')), left(pg_temp.kt('F1'), 400));
select pg_temp.r('C2 el equipo en la ficha: nombre de pila y tarjetas; el de baja sin tarjetas no aparece',
  (select bool_and(e ?& array['nombre', 'tarjetas'] and (select count(*) from jsonb_object_keys(e)) = 2) from jsonb_array_elements(pg_temp.kt('F1')::jsonb->'equipo') e)
  and (select string_agg(e->>'nombre', ',' order by e->>'nombre') from jsonb_array_elements(pg_temp.kt('F1')::jsonb->'equipo') e) = 'Carla,Diego,Elena',
  pg_temp.kt('F1')::jsonb->>'equipo');
select pg_temp.tarjeta(pg_temp.k('E3'), 1);
insert into _k283 (k, t) values ('F2', pg_temp.ficha(pg_temp.k('MA'), pg_temp.k('NT'))::text);
insert into _k283 (k, id) values ('INV', (select id from public.club_invitaciones_grupales where negocio_id = pg_temp.k('NT')));
select pg_temp.r('C3 la tarjeta 10 cumple la meta: invitación del mes con vencimiento a 60 días de esa tarjeta',
  (pg_temp.kt('F2')::jsonb->>'tarjetas')::int = 10
  and (select count(*) = 1 and bool_and(g.meta = 10 and g.tarjetas = 10 and g.vence_en = g.ganada_en + interval '60 days'
         and g.ganada_en = (select max(v.fecha_visita) from public.club_movimientos v where v.miembro_id = pg_temp.k('E3') and v.origen = 'app'))
         from public.club_invitaciones_grupales g where g.negocio_id = pg_temp.k('NT'))
  and pg_temp.kt('F2')::jsonb->'invitaciones'->0->>'estado' = 'disponible', left(pg_temp.kt('F2'), 600));
-- C3b: el portal de la encargada genera el código /k/ de la invitación (sin saldo); sin invitación o sin portón, no
insert into _k283 (k, t) values ('G1', pg_temp.como(null, format('(select to_jsonb(g) from public.club_invitacion_codigo_generar(%L) g)', (select token_portal from public.club_miembros where id = pg_temp.k('X'))))::text);
select pg_temp.r('C3b el portal de la encargada (0 créditos) genera un código /k/ de 6 caracteres que vence en 10 min; sin invitación o sin el portón de club-web: error',
  pg_temp.kt('G1')::jsonb->>'codigo' ~ '^[A-HJ-NP-Z2-9]{6}$' and pg_temp.kt('G1')::jsonb->>'url' like '%/k/%'
  and exists (select 1 from public.club_codigos_canje k where k.miembro_id = pg_temp.k('X') and k.codigo_hash = public.club_codigo_hash(pg_temp.kt('G1')::jsonb->>'codigo')
               and k.vence_en <= now() + interval '10 minutes' and k.usado_en is null and k.invalidado_en is null)
  and pg_temp.msg(pg_temp.como(null, format('(select to_jsonb(g) from public.club_invitacion_codigo_generar(%L) g)', (select token_portal from public.club_miembros where id = pg_temp.k('E1'))))) = 'No tiene invitaciones disponibles'
  and pg_temp.msg(pg_temp.como(null, format('(select to_jsonb(g) from public.club_invitacion_codigo_generar(%L) g)', (select token_portal from public.club_miembros where id = pg_temp.k('X'))), false)) = 'Enlace no válido',
  pg_temp.kt('G1'));
select pg_temp.tarjeta(pg_temp.k('E1'), 0);
insert into _k283 (k, t) values ('F3', pg_temp.ficha(pg_temp.k('OW'), pg_temp.k('NT'))::text);
select pg_temp.r('C4 más tarjetas el mismo mes no crean otra invitación (una por negocio y mes)',
  (select count(*) from public.club_invitaciones_grupales where negocio_id = pg_temp.k('NT')) = 1);
select pg_temp.r('C5 manager B, cajero y contador: 42501 en la ficha del encargado',
  pg_temp.err(pg_temp.ficha(pg_temp.k('MB'), pg_temp.k('NT'))) = '42501' and pg_temp.err(pg_temp.ficha(pg_temp.k('CA'), pg_temp.k('NT'))) = '42501'
  and pg_temp.err(pg_temp.ficha(pg_temp.k('CO'), pg_temp.k('NT'))) = '42501');
-- mes anterior: NH llegó a 10 el mes pasado → se materializa también
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen)
select 'p283a', pg_temp.k('H1'), 'tarjeta', 1, 4, 1000, date_trunc('month', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica' - make_interval(days => 3, mins => g), 'app'
  from generate_series(1, 10) g;
insert into _k283 (k, t) values ('F4', pg_temp.ficha(pg_temp.k('MA'), pg_temp.k('NH'))::text);
select pg_temp.r('C6 la meta del mes anterior también da su invitación (mes anterior, 10 tarjetas)',
  exists (select 1 from public.club_invitaciones_grupales g where g.negocio_id = pg_temp.k('NH')
           and g.mes = (date_trunc('month', now() at time zone 'America/Costa_Rica') - interval '1 month')::date));
-- config: el owner cambia la meta (queda en el historial); el manager no puede
create function pg_temp.upd_cfg(u uuid, p_meta int, p_dias int) returns int language plpgsql as $f$
declare n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.club_config set equipo_meta_tarjetas = p_meta, invitacion_grupal_vence_dias = p_dias where location_id = 'p283a';
  get diagnostics n = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return n;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return -1;
end $f$;
insert into _k283 (k, t) values ('CF1', pg_temp.upd_cfg(pg_temp.k('OW'), 12, 45)::text);
insert into _k283 (k, t) values ('CF2', pg_temp.upd_cfg(pg_temp.k('MA'), 3, 5)::text);
select pg_temp.r('C7 el owner cambia meta y vencimiento (queda en club_config_historial); el manager no (0 filas)',
  pg_temp.kt('CF1') = '1' and pg_temp.kt('CF2') = '0'
  and (select equipo_meta_tarjetas = 12 and invitacion_grupal_vence_dias = 45 from public.club_config where location_id = 'p283a')
  and exists (select 1 from public.club_config_historial where location_id = 'p283a' and campo = 'equipo_meta_tarjetas' and valor_nuevo = '12'),
  pg_temp.kt('CF1') || '/' || pg_temp.kt('CF2'));
select pg_temp.r('C8 la invitación ya ganada no cambia si después sube la meta',
  (select meta = 10 from public.club_invitaciones_grupales where id = pg_temp.k('INV')));
update public.club_config set equipo_meta_tarjetas = 10, invitacion_grupal_vence_dias = 60 where location_id = 'p283a';
-- C9: el corte. Un negocio que llegó a 10 el mes anterior NO gana si el corte es este mes (como prod: noviembre no cuenta)
insert into public.club_negocios (id, location_id, nombre, tipo, activo) values ('00000000-0000-4000-8283-00000000ee05', 'p283a', 'Negocio Corte 283', 'hotel', true);
insert into public.club_miembros (id, location_id, tipo, nombre, negocio_id, estado)
values ('00000000-0000-4000-8283-0000000001c5', 'p283a', 'referente', 'Corte Ficticio', '00000000-0000-4000-8283-00000000ee05', 'activo');
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen)
select 'p283a', '00000000-0000-4000-8283-0000000001c5', 'tarjeta', 1, 4, 1000, date_trunc('month', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica' - make_interval(days => 4, mins => g), 'app'
  from generate_series(1, 12) g;
update public.club_config set equipo_meta_desde = date_trunc('month', now() at time zone 'America/Costa_Rica')::date where location_id = 'p283a';
insert into _k283 (k, t) values ('F9', pg_temp.ficha(pg_temp.k('MA'), '00000000-0000-4000-8283-00000000ee05')::text);
select pg_temp.r('C9 con el corte en este mes, las 12 tarjetas del mes anterior no dan invitación',
  not exists (select 1 from public.club_invitaciones_grupales where negocio_id = '00000000-0000-4000-8283-00000000ee05'), pg_temp.kt('F9'));
update public.club_config set equipo_meta_desde = date '2020-01-01' where location_id = 'p283a';

-- ── D · caja: invitación grupal ─────────────────────────────────────────────────────────────
insert into _k283 (k, t) values ('CJ1', pg_temp.caja(pg_temp.k('CA'), pg_temp.k('X'))::text);
select pg_temp.r('D1 el cajero escanea a la encargada: ve las invitaciones disponibles de sus negocios con el tope (equipo activo + ella)',
  (select count(*) = 2 from jsonb_array_elements(pg_temp.kt('CJ1')::jsonb) e)
  and (select (e->>'max_integrantes')::int = 4 and (e->>'valor_credito_crc')::int > 0 from jsonb_array_elements(pg_temp.kt('CJ1')::jsonb) e
        where e->>'id' = pg_temp.k('INV')::text), pg_temp.kt('CJ1'));
select pg_temp.r('D2 un miembro que no es encargado: lista vacía; cajero de otro local: 42501; contador: 42501',
  pg_temp.caja(pg_temp.k('CA'), pg_temp.k('E1')) = '[]'::jsonb
  and pg_temp.err(pg_temp.caja(pg_temp.k('CB'), pg_temp.k('X'))) = '42501'
  and pg_temp.err(pg_temp.caja(pg_temp.k('CO'), pg_temp.k('X'))) = '42501');
select pg_temp.r('D3 errores de uso: integrantes de más o cero, sin pedido, con el QR de otro, cajero de otro local',
  pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 5, pg_temp.pos('9283001'), gen_random_uuid())) like 'Integrantes no válidos: de 1 a 4%'
  and pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 0, pg_temp.pos('9283001'), gen_random_uuid())) like 'Integrantes no válidos%'
  and pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 3, null, gen_random_uuid())) like 'Falta el pedido%'
  and pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('E1'), 3, pg_temp.pos('9283001'), gen_random_uuid())) like 'La invitación grupal se usa con el código del encargado%'
  and pg_temp.err(pg_temp.usar(pg_temp.k('CB'), pg_temp.k('INV'), pg_temp.k('X'), 3, pg_temp.pos('9283001'), gen_random_uuid())) = '42501'
  and not exists (select 1 from public.club_invitacion_usos));
-- D3b antifraude (verificador, ronda 2): sin código, con el código de otro o vencido → la base rechaza y lo anota
insert into _k283 (k, t) values ('SC', pg_temp.usar(pg_temp.k('CC'), pg_temp.k('INV'), pg_temp.k('X'), 3, pg_temp.pos('9283001'), gen_random_uuid(), null)::text);
insert into _k283 (k, t) values ('OC', pg_temp.usar(pg_temp.k('CC'), pg_temp.k('INV'), pg_temp.k('X'), 3, pg_temp.pos('9283001'), gen_random_uuid(), pg_temp.nuevo_cod(pg_temp.k('E1')))::text);
insert into _k283 (k, t) values ('VC', pg_temp.usar(pg_temp.k('CC'), pg_temp.k('INV'), pg_temp.k('X'), 3, pg_temp.pos('9283001'), gen_random_uuid(), pg_temp.nuevo_cod(pg_temp.k('X'), true))::text);
select pg_temp.r('D3b sin código, con el código de otro miembro o vencido: la BASE rechaza, no hay uso y queda el intento',
  pg_temp.kt('SC')::jsonb->>'error' like 'Falta el código%'
  and pg_temp.kt('OC')::jsonb->>'error' like 'Código no válido%'
  and pg_temp.kt('VC')::jsonb->>'error' like 'El código venció%'
  and not exists (select 1 from public.club_invitacion_usos)
  and (select count(*) from public.club_canje_intentos where actor = pg_temp.k('CC') and miembro_id = pg_temp.k('X')) = 3,
  pg_temp.kt('SC') || ' / ' || pg_temp.kt('OC') || ' / ' || pg_temp.kt('VC'));
select pg_temp.r('D3c integrantes ≤ pax del pedido: sin pax cargado o con más integrantes que pax, error',
  pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 2, pg_temp.pos('9283003'), gen_random_uuid())) like 'El pedido no tiene las personas%'
  and pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 3, pg_temp.pos('9283004'), gen_random_uuid())) like 'Integrantes no válidos: el pedido tiene 2 personas%'
  and not exists (select 1 from public.club_invitacion_usos));
insert into _k283 (k, t) values ('C1', pg_temp.nuevo_cod(pg_temp.k('X')));
insert into _k283 (k, id) values ('OP1', gen_random_uuid());
insert into _k283 (k, t) values ('U1', pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 4, pg_temp.pos('9283001'), pg_temp.k('OP1'), pg_temp.kt('C1'))::text);
select pg_temp.r('D4 usar con 4 integrantes: 4 créditos de una vez, monto = 4 × valor del crédito, con la factura y quién; auditado',
  (pg_temp.kt('U1')::jsonb->>'creditos')::numeric = 4
  and (pg_temp.kt('U1')::jsonb->>'monto_crc')::int = 4 * (select valor_credito_crc from public.club_config where location_id = 'p283a')
  and (select count(*) = 1 and bool_and(u.integrantes = 4 and u.creditos = 4 and u.factura_pos = '9283001' and u.usada_por = pg_temp.k('CA')
              and u.encargado_id = pg_temp.k('X') and u.visita_clave is not null)
         from public.club_invitacion_usos u where u.invitacion_id = pg_temp.k('INV'))
  and exists (select 1 from public.club_auditoria a where a.accion = 'invitacion_grupal_usar' and a.actor = pg_temp.k('CA'))
  and exists (select 1 from public.club_invitacion_usos u join public.club_codigos_canje k on k.id = u.codigo_canje_id
               where k.codigo_hash = public.club_codigo_hash(pg_temp.kt('C1')) and k.invalidado_en is not null and k.miembro_id = pg_temp.k('X')), pg_temp.kt('U1'));
select pg_temp.r('D5 un solo uso: con otra operación, «ya se usó»; el mismo op (reintento por la red) devuelve lo mismo sin otro registro',
  pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 2, pg_temp.pos('9283002'), gen_random_uuid())) like 'Esta invitación grupal ya se usó%'
  and (pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 4, pg_temp.pos('9283001'), pg_temp.k('OP1'))->>'repetido')::boolean
  and (select count(*) from public.club_invitacion_usos) = 1);
select pg_temp.r('D6 la invitación usada ya no se ofrece en caja',
  not exists (select 1 from jsonb_array_elements(pg_temp.caja(pg_temp.k('CA'), pg_temp.k('X'))) e where e->>'id' = pg_temp.k('INV')::text));
select pg_temp.r('D7 no toca club_movimientos ni el saldo: ningún canje ni movimiento nuevo de la encargada',
  not exists (select 1 from public.club_movimientos v where v.miembro_id = pg_temp.k('X') and v.tipo <> 'tarjeta'));
select pg_temp.r('D8 deshacer: manager y cajero 42501; owner sin nota, error',
  pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.club_invitacion_uso_deshacer(%L, %L)', (select id from public.club_invitacion_usos limit 1), 'error de carga'))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.club_invitacion_uso_deshacer(%L, %L)', (select id from public.club_invitacion_usos limit 1), 'error de carga'))) = '42501'
  and pg_temp.msg(pg_temp.como(pg_temp.k('OW'), format('public.club_invitacion_uso_deshacer(%L, %L)', (select id from public.club_invitacion_usos limit 1), 'x'))) like 'Escribí por qué%');
insert into _k283 (k, t) values ('DH', pg_temp.como(pg_temp.k('OW'), format('public.club_invitacion_uso_deshacer(%L, %L)', (select id from public.club_invitacion_usos limit 1), 'se cargó en la mesa equivocada'))::text);
select pg_temp.r('D9 el owner deshace: la invitación vuelve a ofrecerse (el uso queda con nota, quién y cuándo)',
  exists (select 1 from jsonb_array_elements(pg_temp.caja(pg_temp.k('CA'), pg_temp.k('X'))) e where e->>'id' = pg_temp.k('INV')::text)
  and exists (select 1 from public.club_invitacion_usos where deshecho_por = pg_temp.k('OW') and deshecho_nota is not null)
  -- el código gastado no sirve de nuevo, aunque la invitación vuelva a estar disponible
  and pg_temp.usar(pg_temp.k('CC'), pg_temp.k('INV'), pg_temp.k('X'), 2, pg_temp.pos('9283002'), gen_random_uuid(), pg_temp.kt('C1'))->>'error' like 'Ese código ya se usó%', pg_temp.kt('DH'));
update public.club_invitaciones_grupales set ganada_en = now() - interval '70 days', vence_en = now() - interval '10 days' where id = pg_temp.k('INV');
select pg_temp.r('D10 vencida: no se ofrece y usarla da «venció»',
  not exists (select 1 from jsonb_array_elements(pg_temp.caja(pg_temp.k('CA'), pg_temp.k('X'))) e where e->>'id' = pg_temp.k('INV')::text)
  and pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 2, pg_temp.pos('9283002'), gen_random_uuid())) like 'Esta invitación grupal venció%');
update public.club_invitaciones_grupales set ganada_en = now() - interval '1 day', vence_en = now() + interval '59 days' where id = pg_temp.k('INV');
-- cambio de encargado: la invitación es del EQUIPO; la usa el encargado vigente
insert into _k283 (k, t) values ('AS5', pg_temp.asignar(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.k('Y'))::text);
select pg_temp.r('D11 al cambiar el encargado, la invitación pasa al nuevo y la anterior ya no la ve en caja',
  exists (select 1 from jsonb_array_elements(pg_temp.caja(pg_temp.k('CA'), pg_temp.k('Y'))) e where e->>'id' = pg_temp.k('INV')::text)
  and not exists (select 1 from jsonb_array_elements(pg_temp.caja(pg_temp.k('CA'), pg_temp.k('X'))) e where e->>'id' = pg_temp.k('INV')::text));
insert into _k283 (k, t) values ('AS6', pg_temp.asignar(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.k('X'))::text);

-- ── E · top 3 y beneficio sorpresa (owner) ──────────────────────────────────────────────────
insert into _k283 (k, t) values ('T3', pg_temp.como(pg_temp.k('OW'), format('public.club_negocios_top3(%L, %L)', pg_temp.hoy(), 'p283a'))::text);
select pg_temp.r('E1 el owner ve el top 3 del mes con el encargado de cada uno, en el orden del ranking',
  jsonb_array_length(pg_temp.kt('T3')::jsonb) between 1 and 3
  and exists (select 1 from jsonb_array_elements(pg_temp.kt('T3')::jsonb) e where e->>'negocio_id' = pg_temp.k('NT')::text and e->'encargado'->>'id' = pg_temp.k('X')::text),
  pg_temp.kt('T3'));
select pg_temp.r('E2 manager, cajero y contador: 42501 en el top 3',
  pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.club_negocios_top3(%L, %L)', pg_temp.hoy(), 'p283a'))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.club_negocios_top3(%L, %L)', pg_temp.hoy(), 'p283a'))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CO'), format('public.club_negocios_top3(%L, %L)', pg_temp.hoy(), 'p283a'))) = '42501');
select pg_temp.r('E3 registrar: manager 42501; negocio fuera del top 3, sin texto o con fecha futura: error',
  pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_beneficio_registrar(%L, %L, %L, %L)', pg_temp.k('NT'), pg_temp.hoy(), 'Cena para dos', pg_temp.hoy()))) = '42501'
  and pg_temp.msg(pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_beneficio_registrar(%L, %L, %L, %L)', pg_temp.k('NB'), pg_temp.hoy(), 'Cena para dos', pg_temp.hoy()))) like 'Ese negocio no quedó en el top 3%'
  and pg_temp.msg(pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_beneficio_registrar(%L, %L, %L, %L)', pg_temp.k('NT'), pg_temp.hoy(), 'x', pg_temp.hoy()))) like 'Escribí qué se le entregó%'
  and pg_temp.msg(pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_beneficio_registrar(%L, %L, %L, %L)', pg_temp.k('NT'), pg_temp.hoy(), 'Cena para dos', pg_temp.hoy() + 40))) like 'La fecha de entrega%');
insert into _k283 (k, t) values ('B1', pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_beneficio_registrar(%L, %L, %L, %L)', pg_temp.k('NT'), pg_temp.hoy(), 'Cena sorpresa para dos', pg_temp.hoy()))::text);
select pg_temp.r('E4 el owner registra qué se entregó, a quién (el encargado vigente) y cuándo; un segundo registro el mismo mes, error',
  exists (select 1 from public.club_negocio_beneficios b where b.negocio_id = pg_temp.k('NT') and b.miembro_id = pg_temp.k('X')
           and b.beneficio = 'Cena sorpresa para dos' and b.registrado_por = pg_temp.k('OW') and b.puesto between 1 and 3)
  and pg_temp.msg(pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_beneficio_registrar(%L, %L, %L, %L)', pg_temp.k('NT'), pg_temp.hoy(), 'Otra cosa', pg_temp.hoy()))) like 'Ya hay un beneficio registrado%',
  pg_temp.kt('B1'));
select pg_temp.r('E5 anular: manager 42501; owner con nota: queda anulado (con quién)',
  pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_beneficio_anular(%s, %L)', pg_temp.kt('B1'), 'se cargó mal'))) = '42501');
insert into _k283 (k, t) values ('B2', pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_beneficio_anular(%s, %L)', pg_temp.kt('B1'), 'se cargó mal el texto'))::text);
select pg_temp.r('E6 después de anular se puede registrar de nuevo',
  exists (select 1 from public.club_negocio_beneficios where id = pg_temp.kt('B1')::bigint and anulado_por = pg_temp.k('OW'))
  and (pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_beneficio_registrar(%L, %L, %L, %L)', pg_temp.k('NT'), pg_temp.hoy(), 'Cena sorpresa para dos', pg_temp.hoy())) ? 'error') is false);

-- ── F · aviso por WhatsApp ──────────────────────────────────────────────────────────────────
insert into _k283 (k, t) values ('AV', pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_aviso_encargado(%L, %L)', pg_temp.k('NT'), 'meta'))::text);
select pg_temp.r('F1 aviso de meta (manager A): nombre y WhatsApp del encargado, tarjetas, meta y vencimiento; auditado',
  pg_temp.kt('AV')::jsonb->>'whatsapp' = pg_temp.tel(1) and (pg_temp.kt('AV')::jsonb->>'meta')::int = 10
  and pg_temp.kt('AV')::jsonb->>'vence_en' is not null
  and exists (select 1 from public.club_auditoria where accion = 'negocio_aviso_encargado' and actor = pg_temp.k('MA')), pg_temp.kt('AV'));
select pg_temp.r('F2 aviso de top 3 para el que quedó; error para uno que no; manager B y cajero 42501; motivo raro, error',
  (pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_aviso_encargado(%L, %L)', pg_temp.k('NT'), 'top3'))->>'puesto')::int between 1 and 3
  and pg_temp.err(pg_temp.como(pg_temp.k('MB'), format('public.club_negocio_aviso_encargado(%L, %L)', pg_temp.k('NT'), 'meta'))) = '42501'
  and pg_temp.err(pg_temp.como(pg_temp.k('CA'), format('public.club_negocio_aviso_encargado(%L, %L)', pg_temp.k('NT'), 'meta'))) = '42501'
  and pg_temp.msg(pg_temp.como(pg_temp.k('MA'), format('public.club_negocio_aviso_encargado(%L, %L)', pg_temp.k('NT'), 'otro'))) = 'Aviso no válido'
  and pg_temp.msg(pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_aviso_encargado(%L, %L)', pg_temp.k('NC'), 'meta'))) like 'Este negocio no tiene encargado%');

-- ── G · portal del encargado ────────────────────────────────────────────────────────────────
insert into _k283 (k, t) values ('P1', pg_temp.portal(pg_temp.k('X'))::text);
select pg_temp.r('G1 portal de la persona con dos negocios: una sección por cada uno, con meta, tarjetas, equipo e invitaciones',
  jsonb_array_length(pg_temp.kt('P1')::jsonb) = 2
  and (select string_agg(e->>'negocio', '|' order by e->>'negocio') from jsonb_array_elements(pg_temp.kt('P1')::jsonb) e) = 'Hotel Ficticio 283|Tienda Nueva Ficticia 283'
  and (select (e->>'tarjetas')::int >= 10 and (e->>'meta')::int = 10 and jsonb_array_length(e->'invitaciones') = 1 and jsonb_array_length(e->'beneficios') = 1
         from jsonb_array_elements(pg_temp.kt('P1')::jsonb) e where e->>'negocio' = 'Tienda Nueva Ficticia 283'), left(pg_temp.kt('P1'), 600));
select pg_temp.r('G2 el portal NUNCA trae datos de clientes ni teléfonos ni ids: el equipo es solo nombre de pila y tarjetas',
  pg_temp.kt('P1') !~ '\+1555' and pg_temp.kt('P1') !~ '[0-9a-f]{8}-[0-9a-f]{4}-' and pg_temp.kt('P1') !~* 'factura|pos_ref|visita|telefono|whatsapp|email'
  and (select bool_and(m ?& array['nombre', 'tarjetas'] and (select count(*) from jsonb_object_keys(m)) = 2)
         from jsonb_array_elements(pg_temp.kt('P1')::jsonb) e, jsonb_array_elements(e->'equipo') m)
  and pg_temp.kt('P1') !~ 'Equipo Uno', left(pg_temp.kt('P1'), 300));
select pg_temp.r('G3 sin el header de club-web o con token de baja/inventado: «Enlace no válido»; un miembro sin negocios a cargo: lista vacía',
  pg_temp.msg(pg_temp.portal(pg_temp.k('X'), false)) = 'Enlace no válido'
  and pg_temp.msg(pg_temp.como(null, format('public.club_portal_encargado(%L)', repeat('a', 64)))) = 'Enlace no válido'
  and pg_temp.msg(pg_temp.portal(pg_temp.k('E4'))) = 'Enlace no válido'
  and pg_temp.portal(pg_temp.k('E1')) = '[]'::jsonb);
select pg_temp.r('G4 el encargado anterior ya no ve la sección del negocio en su portal',
  jsonb_array_length(pg_temp.portal(pg_temp.k('Y'))) = 0);

-- ── Q · lo que no se toca ───────────────────────────────────────────────────────────────────
select pg_temp.r('Q1 funciones existentes iguales (portal, portal_datos, resolver, canje, ranking, ficha 279, gerencia, roles, auditar config)',
  not exists (select 1 from _h283 where pg_temp.huella(f) is distinct from h) and (select count(*) from _h283) >= 8,
  (select string_agg(f, ', ') from _h283 where pg_temp.huella(f) is distinct from h));
select pg_temp.r('Q2 club_portal sigue respondiendo igual para la encargada (sin claves nuevas)',
  not (pg_temp.como(null, format('public.club_portal(%L)', (select token_portal from public.club_miembros where id = pg_temp.k('X')))) ?| array['encargado', 'error']));

-- ── P2 · volumen: 60 negocios × 5 empleados × 20 tarjetas (6000) + encargado en cada uno ────
create temp table _p2 (que text, ms numeric) on commit drop;
insert into public.club_negocios (id, location_id, nombre, tipo, activo)
select ('00000000-0000-4000-8283-0001' || lpad(g::text, 8, '0'))::uuid, 'p283a', 'Negocio Volumen ' || g, 'hotel', true from generate_series(1, 60) g;
insert into public.club_miembros (id, location_id, tipo, nombre, negocio_id, estado)
select ('00000000-0000-4000-8283-0002' || lpad((g * 10 + e)::text, 8, '0'))::uuid, 'p283a', 'referente', 'Volumen ' || g || '-' || e,
       ('00000000-0000-4000-8283-0001' || lpad(g::text, 8, '0'))::uuid, 'activo'
  from generate_series(1, 60) g, generate_series(1, 5) e;
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, fecha_visita, origen)
select 'p283a', ('00000000-0000-4000-8283-0002' || lpad((g * 10 + e)::text, 8, '0'))::uuid, 'tarjeta', 1 + (t % 4), 4, 1000,
       now() - (t * interval '17 hours'), 'app'
  from generate_series(1, 60) g, generate_series(1, 5) e, generate_series(0, 19) t;
insert into public.club_miembro_negocios (miembro_id, negocio_id, rol)
select ('00000000-0000-4000-8283-0002' || lpad((g * 10 + 1)::text, 8, '0'))::uuid, ('00000000-0000-4000-8283-0001' || lpad(g::text, 8, '0'))::uuid, 'encargado'
  from generate_series(1, 60) g;
-- la persona del caso real, encargada además de 20 negocios de volumen
update public.club_miembro_negocios set miembro_id = pg_temp.k('X')
 where rol = 'encargado' and hasta is null and negocio_id in (select ('00000000-0000-4000-8283-0001' || lpad(g::text, 8, '0'))::uuid from generate_series(1, 20) g);
analyze public.club_movimientos; analyze public.club_miembros; analyze public.club_miembro_negocios; analyze public.club_negocios;
do $p2$
declare t0 timestamptz; j jsonb;
begin
  t0 := clock_timestamp(); j := pg_temp.como(pg_temp.k('OW'), format('public.club_negocios_top3(%L, %L)', pg_temp.hoy(), 'p283a'));
  insert into _p2 values ('top3_' || jsonb_array_length(j), extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); j := pg_temp.como(pg_temp.k('OW'), format('public.club_negocio_encargado_ficha(%L)', '00000000-0000-4000-8283-000100000001'));
  insert into _p2 values ('ficha_' || jsonb_array_length(j->'equipo'), extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); j := pg_temp.caja(pg_temp.k('CA'), pg_temp.k('X'));
  insert into _p2 values ('caja_' || jsonb_array_length(j), extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); j := pg_temp.portal(pg_temp.k('X'));
  insert into _p2 values ('portal_' || jsonb_array_length(j), extract(epoch from clock_timestamp() - t0) * 1000);
end $p2$;
select pg_temp.r('P2 top 3, ficha, caja y portal (encargada de 22 negocios, 6000 tarjetas) en menos de 1,5 s cada uno',
  (select bool_and(ms < 1500) and count(*) = 4 from _p2) and exists (select 1 from _p2 where que = 'portal_22'),
  (select string_agg(que || '=' || round(ms), ' ') from _p2));

-- ── mutaciones ──────────────────────────────────────────────────────────────────────────────
create temp table _m283 (mut text, cae boolean) on commit drop;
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
    insert into _m283 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- casos frescos para las mutaciones: NH sin uso, una invitación nueva disponible de NH (mes anterior)
insert into _k283 (k, id) values ('INVH', (select id from public.club_invitaciones_grupales where negocio_id = pg_temp.k('NH') order by mes limit 1));
-- INV vuelve a quedar usada (M4 y la vuelta atrás); NH tiene además una invitación vencida (M12); NC queda a 10 tarjetas (M9)
insert into _k283 (k, t) values ('U2', pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 2, pg_temp.pos('9283002'), gen_random_uuid())::text);
insert into public.club_invitaciones_grupales (location_id, negocio_id, mes, meta, tarjetas, ganada_en, vence_en)
values ('p283a', pg_temp.k('NH'), (date_trunc('month', now() at time zone 'America/Costa_Rica') - interval '3 months')::date, 10, 10,
        now() - interval '80 days', now() - interval '20 days');
select pg_temp.tarjeta(pg_temp.k('X'), 2) from generate_series(1, 5);
create function pg_temp.m13() returns boolean language plpgsql as $f$
begin
  update public.club_config set equipo_meta_desde = date_trunc('month', now() at time zone 'America/Costa_Rica')::date where location_id = 'p283a';
  perform pg_temp.ficha(pg_temp.k('MA'), '00000000-0000-4000-8283-00000000ee05');
  return not exists (select 1 from public.club_invitaciones_grupales where negocio_id = '00000000-0000-4000-8283-00000000ee05');
end $f$;
create function pg_temp.m9() returns boolean language plpgsql as $f$
begin
  perform pg_temp.ficha(pg_temp.k('MA'), pg_temp.k('NC'));
  return exists (select 1 from public.club_invitaciones_grupales g where g.negocio_id = pg_temp.k('NC') and g.vence_en = g.ganada_en + interval '60 days');
end $f$;
select pg_temp.mutar('M1 la meta cuenta la carga inicial (migracion)', 'public._club_equipo_tarjetas_mes(uuid,date)',
  $s$v.tipo = 'tarjeta' and v.origen = 'app'$s$, $s$v.tipo = 'tarjeta'$s$,
  $c$(public._club_equipo_tarjetas_mes(pg_temp.k('NT'), pg_temp.hoy()) = (select count(*) from public.club_movimientos v join public.club_miembros m on m.id = v.miembro_id where m.negocio_id = pg_temp.k('NT') and v.tipo = 'tarjeta' and v.origen = 'app' and v.fecha_visita >= date_trunc('month', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica'))$c$);
select pg_temp.mutar('M2 la caja deja usar la invitación con el QR de cualquiera', 'public.club_invitacion_grupal_usar(uuid,uuid,integer,jsonb,uuid,text)',
  'if public._club_encargado_de(v_g.negocio_id) is distinct from p_miembro then', 'if false then',
  $c$(pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INVH'), pg_temp.k('E1'), 1, pg_temp.pos('9283002'), gen_random_uuid())) like 'La invitación grupal se usa con el código%')$c$);
select pg_temp.mutar('M3 sin tope de integrantes', 'public.club_invitacion_grupal_usar(uuid,uuid,integer,jsonb,uuid,text)',
  'or p_integrantes > v_max then', 'then',
  $c$(pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INVH'), pg_temp.k('X'), 5, pg_temp.pos('9283001'), gen_random_uuid())) like 'Integrantes no válidos: de 1 a 3%')$c$);
select pg_temp.mutar('M4 la invitación se puede usar dos veces', 'public._club_invitacion_estado(club_invitaciones_grupales)',
  $s$then 'usada'$s$, $s$and false then 'usada'$s$,
  $c$(pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INV'), pg_temp.k('X'), 2, pg_temp.pos('9283002'), gen_random_uuid())) like 'Esta invitación grupal ya se usó%')$c$);
select pg_temp.mutar('M5 la caja sin chequeo de local', 'public.club_invitacion_grupal_caja(uuid)',
  'perform public.club_exigir_local(v_m.location_id);', 'null;',
  $c$(pg_temp.err(pg_temp.caja(pg_temp.k('CB'), pg_temp.k('X'))) = '42501')$c$);
select pg_temp.mutar('M6 el top 3 lo ve el manager', 'public.club_negocios_top3(date,text)',
  $s$public.get_my_role() <> 'owner'$s$, $s$public.get_my_role() not in ('owner', 'manager')$s$,
  $c$(pg_temp.err(pg_temp.como(pg_temp.k('MA'), format('public.club_negocios_top3(%L, %L)', pg_temp.hoy(), 'p283a'))) = '42501')$c$);
select pg_temp.mutar('M7 el portal muestra el nombre completo del equipo', 'public._club_equipo_ranking(uuid,date)',
  'select public._club_nombre_pila(m.nombre) as nombre,', 'select m.nombre as nombre,',
  $c$(pg_temp.portal(pg_temp.k('X'))::text !~ 'Equipo Uno')$c$);
select pg_temp.mutar('M8 asignar no cierra al anterior (dos vigentes → choca el índice)', 'public.club_negocio_encargado_asignar(uuid,uuid)',
  'if v_ant is not null then', 'if false then',
  $c$((pg_temp.asignar(pg_temp.k('MA'), pg_temp.k('NT'), pg_temp.k('Y')) ? 'error') is false)$c$);
select pg_temp.mutar('M9 el vencimiento no sale de la config del local', 'public._club_invitaciones_materializar(uuid)',
  'make_interval(days => v_cfg.invitacion_grupal_vence_dias)', $s$interval '600 days'$s$, 'pg_temp.m9()');
select pg_temp.mutar('M10 buscar candidatos de cualquier local', 'public.club_negocio_encargado_candidatos(uuid,text)',
  'where m.location_id = v_n.location_id and', 'where',
  $c$(jsonb_array_length(pg_temp.cand(pg_temp.k('OW'), pg_temp.k('NT'), 'zoe ficticia')) = 0)$c$);
select pg_temp.mutar('M11 el portal sin el portón de club-web', 'public.club_portal_encargado(text)',
  'if not public.club_web_ok() then', 'if false then',
  $c$(pg_temp.msg(pg_temp.portal(pg_temp.k('X'), false)) = 'Enlace no válido')$c$);
select pg_temp.mutar('M13 sin el corte de equipo_meta_desde', 'public._club_invitaciones_materializar(uuid)',
  'continue when v_mes < v_cfg.equipo_meta_desde;', 'null;', 'pg_temp.m13()');
select pg_temp.mutar('M14 la invitación sin código de canje', 'public.club_invitacion_grupal_usar(uuid,uuid,integer,jsonb,uuid,text)',
  'if v_motivo is not null then', 'if false then',
  $c$(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INVH'), pg_temp.k('X'), 1, pg_temp.pos('9283002'), gen_random_uuid(), null)->>'error' like 'Falta el código%')$c$);
select pg_temp.mutar('M15 sin el tope de pax del pedido', 'public.club_invitacion_grupal_usar(uuid,uuid,integer,jsonb,uuid,text)',
  'if p_integrantes > v_pax then', 'if false then',
  $c$(pg_temp.msg(pg_temp.usar(pg_temp.k('CA'), pg_temp.k('INVH'), pg_temp.k('X'), 3, pg_temp.pos('9283004'), gen_random_uuid())) like 'Integrantes no válidos: el pedido tiene 2%')$c$);
select pg_temp.mutar('M12 la invitación vencida se puede usar', 'public._club_invitacion_estado(club_invitaciones_grupales)',
  $s$when p_inv.vence_en <= now() then 'vencida'$s$, $s$when false then 'vencida'$s$,
  $c$(pg_temp.caja(pg_temp.k('CA'), pg_temp.k('X'))::text not like '%' || (select id from public.club_invitaciones_grupales where vence_en <= now() limit 1)::text || '%')$c$);

-- ── vuelta atrás ────────────────────────────────────────────────────────────────────────────
create function pg_temp.rb() returns text language plpgsql as $f$
begin
  execute $rb283$
-- @@283R@@   (aquí va el cuerpo del rollback sin begin/commit)
$rb283$;
  return 'sin error';
exception when others then
  return sqlerrm;
end $f$;
insert into _k283 (k, t) values ('RB1', coalesce(pg_temp.rb(), 'sin error'));
select pg_temp.r('R1 con invitaciones usadas o beneficios registrados, el rollback se para sin tocar nada',
  pg_temp.kt('RB1') like '283 rollback: hay usos de invitaciones o beneficios registrados%' and to_regprocedure('public.club_portal_encargado(text)') is not null, pg_temp.kt('RB1'));
delete from public.club_invitacion_usos;
delete from public.club_negocio_beneficios;
insert into _k283 (k, t) values ('RB2', coalesce(pg_temp.rb(), 'sin error'));
select pg_temp.r('R2 sin usos ni beneficios: el rollback saca las 20 funciones, las 3 columnas y las tablas',
  pg_temp.kt('RB2') = 'sin error'
  and not exists (select 1 from pg_proc where proname in ('_club_equipo_tarjetas_mes', '_club_encargado_de', '_club_nombre_pila', '_club_invitaciones_materializar',
     '_club_invitacion_estado', '_club_invitacion_max', '_club_equipo_ranking', 'club_negocio_encargado_candidatos', 'club_negocio_encargado_asignar',
     'club_negocio_encargado_quitar', 'club_negocio_encargado_ficha', 'club_negocio_aviso_encargado', 'club_negocios_top3',
     'club_negocio_beneficio_registrar', 'club_negocio_beneficio_anular', 'club_invitacion_grupal_caja', 'club_invitacion_grupal_usar',
     'club_invitacion_uso_deshacer', 'club_portal_encargado', 'club_invitacion_codigo_generar'))
  and not exists (select 1 from information_schema.columns where table_name = 'club_config' and column_name in ('equipo_meta_tarjetas', 'invitacion_grupal_vence_dias', 'equipo_meta_desde'))
  and to_regclass('public.club_invitacion_usos') is null and to_regclass('public.club_negocio_beneficios') is null
  and to_regclass('public.club_invitaciones_grupales') is null, pg_temp.kt('RB2'));
select pg_temp.r('R3 después del rollback, lo que no se tocó sigue igual', not exists (select 1 from _h283 where pg_temp.huella(f) is distinct from h));

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 300) || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r283;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m283;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 54 or v_mut_mal > 0 or (select count(*) from _m283) <> 15 then
    raise exception '283-FALLAN: pasaron % de % (esperados 54) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '283-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
