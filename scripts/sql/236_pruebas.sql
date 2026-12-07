-- 236_pruebas · club_socio_sumar_rol: sumar el rol de socio a un miembro que ya está en el Club con otro rol, con las
-- mismas garantías que el alta en caja. Postgres local (nunca prod) o staging en UNA transacción descartada.
-- Aplica la 236 dentro de una transacción, corre la batería y el rollback y termina en ROLLBACK.
-- Corre ANTES de aplicar (R15): base local armada con scripts/sql/local_armar_base.sh (sin la 236).
-- Se corre con scripts/sql/236_pruebas.py (--local … --semilla-local; --mutar todas).
--
-- MARCADORES que llena el runner: «-- @@236@@» → cuerpo de supabase/migrations/236_… sin begin/commit (con --mutar, con
-- el arreglo roto a propósito); «-- @@236R@@» → cuerpo de scripts/sql/236_rollback.sql sin begin/commit.
-- Locales FICTICIOS prueba236a y prueba236b; un owner activo de la base (en local lo crea --semilla-local) y, ficticios,
-- dos managers de prueba236a, un cajero, un contador y un salonero. Personas «Ficticio N» (+1 555 02xx, ficción).
-- El trigger de edad (159) es DIFERIDO: los casos que lo miran fuerzan «set constraints … immediate».
begin;
-- @@236@@   (aquí va el cuerpo de la 236 sin begin/commit)
create temp table _r236 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r236 to anon, authenticated;
grant usage on sequence _r236_n_seq to anon, authenticated;

create temp table _c236 on commit drop as
select (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1) as owner_id,
       '00000000-0000-4000-8236-0000000000a1'::uuid as manager_a,
       '00000000-0000-4000-8236-0000000000a2'::uuid as manager_a2,
       '00000000-0000-4000-8236-0000000000c1'::uuid as cajero,
       '00000000-0000-4000-8236-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8236-0000000000e1'::uuid as salonero;
grant select on _c236 to anon, authenticated;

insert into public.locations (id, name) values ('prueba236a', 'Local Ficticio A'), ('prueba236b', 'Local Ficticio B')
on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo, socio_provisional_dias) values
  ('prueba236a', 'Local Ficticio A', true, 7), ('prueba236b', 'Local Ficticio B', true, 7);
update public.club_config_global set club_url = coalesce(club_url, 'https://club.ejemplo.test');

insert into auth.users (id, raw_user_meta_data) values
  ((select manager_a from _c236), '{"full_name":"Manager Ficticio A"}'),
  ((select manager_a2 from _c236), '{"full_name":"Manager Ficticio A2"}'),
  ((select cajero from _c236), '{"full_name":"Cajero Ficticio"}'),
  ((select contador from _c236), '{"full_name":"Contador Ficticio"}'),
  ((select salonero from _c236), '{"full_name":"Salonero Ficticio"}');
select set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c236), 'role', 'authenticated')::text, true);
update public.profiles set role = 'manager', is_active = true where id in ((select manager_a from _c236), (select manager_a2 from _c236));
update public.profiles set role = 'cajero', is_active = true where id = (select cajero from _c236);
update public.profiles set role = 'contador', is_active = true where id = (select contador from _c236);
update public.profiles set role = 'salonero', is_active = true where id = (select salonero from _c236);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal) values
  ((select manager_a from _c236), 'prueba236a', true), ((select manager_a2 from _c236), 'prueba236a', true);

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
  return null;
exception when others then
  return sqlstate || ':' || sqlerrm;
end $f$;
create function pg_temp.err_como(p_uid uuid, p_sql text) returns text language sql as $f$
  select pg_temp.error_de(format('select pg_temp.como(%L::uuid, %L)', p_uid, p_sql)) $f$;
create function pg_temp.tel(n int) returns text language sql immutable as $f$ select '+1555023' || lpad(n::text, 3, '0') $f$;
create function pg_temp.mid(n int) returns uuid language sql stable as $f$
  select c.miembro_id from public.club_miembros_contacto c where c.telefono = pg_temp.tel(n) $f$;
-- sumar como X (miembro n, casillas, local de la caja)
-- (un error vuelve como {"error": …}: el caso que lo mira cae, y la batería sigue hasta el ASSERT; con --mutar no aborta)
create function pg_temp.sumar(p_uid uuid, n int, p_res boolean, p_edad boolean, p_loc text) returns jsonb language plpgsql as $f$
begin
  return pg_temp.como(p_uid, format('public.club_socio_sumar_rol(%L::uuid, %L, %L, %L)', pg_temp.mid(n), p_res, p_edad, p_loc));
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err_sumar(p_uid uuid, n int, p_res boolean, p_edad boolean, p_loc text) returns text language sql as $f$
  select pg_temp.err_como(p_uid, format('public.club_socio_sumar_rol(%L::uuid, %L, %L, %L)', pg_temp.mid(n), p_res, p_edad, p_loc)) $f$;
create function pg_temp.socio(n int) returns public.club_miembro_roles language sql stable as $f$
  select r from public.club_miembro_roles r where r.miembro_id = pg_temp.mid(n) and r.rol = 'socio' $f$;
-- todo lo que NO tiene que cambiar: otros roles (filas enteras), movimientos, saldo, ficha (token, código, tipo, estado)
create function pg_temp.foto(n int) returns jsonb language sql stable as $f$
  select jsonb_build_object(
    'otros_roles', (select coalesce(jsonb_agg(to_jsonb(r) order by r.rol), '[]') from public.club_miembro_roles r
                     where r.miembro_id = pg_temp.mid(n) and r.rol <> 'socio'),
    'movimientos', (select coalesce(jsonb_agg(to_jsonb(v) order by v.id), '[]') from public.club_movimientos v where v.miembro_id = pg_temp.mid(n)),
    'saldo', public.club_saldo_personas(pg_temp.mid(n)),
    'ficha', (select jsonb_build_object('token', m.token_portal, 'codigo', m.codigo, 'tipo', m.tipo, 'estado', m.estado,
                                        'nombre', m.nombre, 'location', m.location_id)
                from public.club_miembros m where m.id = pg_temp.mid(n))) $f$;
create function pg_temp.nueva(n int, p_loc text, p_tipo text, p_nombre text) returns uuid language plpgsql as $f$
declare v uuid;
begin
  insert into public.club_miembros (location_id, tipo, nombre) values (p_loc, p_tipo, p_nombre) returning id into v;
  insert into public.club_miembros_contacto (miembro_id, location_id, telefono) values (v, p_loc, pg_temp.tel(n));
  return v;
end $f$;

-- Datos (como dueño de las tablas):
--   R1 referente de A, con saldo (ajuste del owner) y una solicitud abierta de la autoalta · R2 referente de B
--   C3 concierge de A con un rol de socio que él mismo dio de baja · S4 solo socio de A (sin otro rol)
--   R5 referente de A con el socio pendiente (autoalta) · R6 referente de A dado de baja · R7 referente de A
--   E8 equipo de A (sin créditos) · R9 referente de A sin solicitud
do $$ declare v uuid;
begin
  perform pg_temp.nueva(1, 'prueba236a', 'referente', 'Referente Ficticio 1');
  perform pg_temp.nueva(2, 'prueba236b', 'referente', 'Referente Ficticio 2');
  v := pg_temp.nueva(3, 'prueba236a', 'concierge_pm', 'Concierge Ficticio 3');
  insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por, validado_en, mayor_edad_en)
  values (v, 'socio', 'baja', 'caja', now() - interval '40 days', now() - interval '40 days');
  update public.club_miembro_roles set baja_por = 'socio' where miembro_id = v and rol = 'socio';
  perform pg_temp.nueva(4, 'prueba236a', 'socio', 'Socio Ficticio 4');
  v := pg_temp.nueva(5, 'prueba236a', 'referente', 'Referente Ficticio 5');
  insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por, mayor_edad_en) values (v, 'socio', 'pendiente', 'autoalta', now());
  v := pg_temp.nueva(6, 'prueba236a', 'referente', 'Referente Ficticio 6');
  update public.club_miembros set estado = 'baja' where id = v;
  perform pg_temp.nueva(7, 'prueba236a', 'referente', 'Referente Ficticio 7');
  perform pg_temp.nueva(8, 'prueba236a', 'equipo', 'Equipo Ficticio 8');
  perform pg_temp.nueva(9, 'prueba236a', 'referente', 'Referente Ficticio 9');
  insert into public.club_socio_solicitudes (location_id, miembro_id, aviso_version) values ('prueba236a', pg_temp.mid(1), 'v1.2');
end $$;
select pg_temp.como((select owner_id from _c236),
       format('public.club_ajuste(%L::uuid, 7, %L, %L, %L::uuid)', pg_temp.mid(1), 'ajuste', 'Ajuste ficticio de prueba', gen_random_uuid()));
set constraints all immediate;   -- el armado cumple el trigger de edad
set constraints all deferred;

create temp table _f236 on commit drop as select n, pg_temp.foto(n) f from generate_series(1, 9) n;
grant select on _f236 to anon, authenticated;

-- 00. armado
insert into _r236 (caso, ok, detalle)
select '00 armado: personal ficticio con su rol; R1 con saldo y solicitud; C3 socio de baja; R5 pendiente; R6 de baja',
       c.owner_id is not null
       and (select count(*) from public.profiles p where p.id in (c.manager_a, c.manager_a2, c.cajero, c.contador, c.salonero) and p.is_active) = 5
       and public.club_saldo_personas(pg_temp.mid(1)) = 7
       and exists (select 1 from public.club_socio_solicitudes q where q.miembro_id = pg_temp.mid(1) and q.atendida_en is null)
       and pg_temp.socio(1) is null and (pg_temp.socio(3)).estado = 'baja' and (pg_temp.socio(5)).estado = 'pendiente'
       and (select estado from public.club_miembros where id = pg_temp.mid(6)) = 'baja'
       and (select count(*) from public.club_miembro_roles r where r.miembro_id = pg_temp.mid(8) and r.rol = 'equipo') = 1,
       null
  from _c236 c;

-- 01. sin casillas no se suma (cajero): ni sin «verifiqué residencia» ni sin «mayor de 18»; no queda nada
insert into _r236 (caso, ok, detalle)
select '01 sin «verifiqué residencia» o sin «mayor de 18» → P0001 con el motivo; R1 sigue sin rol de socio',
       a like 'P0001:Falta «verifiqué residencia»%' and b like 'P0001:Falta «es mayor de 18»%' and d like 'P0001:Falta «verifiqué%'
       and pg_temp.socio(1) is null
       and exists (select 1 from public.club_socio_solicitudes q where q.miembro_id = pg_temp.mid(1) and q.atendida_en is null),
       concat_ws(' | ', a, b, d)
  from (select pg_temp.err_sumar(c.cajero, 1, false, true, 'prueba236a') a, pg_temp.err_sumar(c.cajero, 1, true, false, 'prueba236a') b,
               pg_temp.err_sumar(c.cajero, 1, null, null, 'prueba236a') d from _c236 c) x;

-- 02. roles sin permiso: salonero y contador → 42501; anon sin EXECUTE
insert into _r236 (caso, ok, detalle)
select '02 salonero y contador → 42501 «Sin permiso»; anon sin EXECUTE; R1 sigue sin rol de socio',
       a like '42501:Sin permiso%' and b like '42501:Sin permiso%'
       and not has_function_privilege('anon', 'public.club_socio_sumar_rol(uuid,boolean,boolean,text)', 'execute')
       and pg_temp.socio(1) is null,
       concat_ws(' | ', a, b)
  from (select pg_temp.err_sumar(c.salonero, 1, true, true, 'prueba236a') a, pg_temp.err_sumar(c.contador, 1, true, true, 'prueba236a') b
          from _c236 c) x;

-- 03. multi-local: el manager de A no suma a alguien de B, ni desde una caja de B
insert into _r236 (caso, ok, detalle)
select '03 manager de A: R2 (de B) → 42501 «Ficha de otro local»; R1 desde la caja de B → 42501 «Sin permiso en ese local»',
       a = '42501:Ficha de otro local' and b = '42501:Sin permiso en ese local' and pg_temp.socio(2) is null and pg_temp.socio(1) is null,
       concat_ws(' | ', a, b)
  from (select pg_temp.err_sumar(c.manager_a, 2, true, true, 'prueba236a') a, pg_temp.err_sumar(c.manager_a, 1, true, true, 'prueba236b') b
          from _c236 c) x;

-- 04. el cajero suma a R1: activo provisional, quién lo cargó, residencia, edad, alta en caja, aviso del local
create temp table _s236 on commit drop as
select pg_temp.sumar(c.cajero, 1, true, true, 'prueba236a') r from _c236 c;
set constraints all immediate;   -- el trigger de edad mira la fila como quedó
set constraints all deferred;
insert into _r236 (caso, ok, detalle)
select '04 cajero suma a R1: activo provisional (7 días), registrado por el cajero, residencia y edad, alta en caja, aviso del local',
       s.estado = 'activo' and s.alta_por = 'caja' and s.registrado_por = c.cajero and s.validado_por = c.cajero
       and s.verifico_residencia and s.mayor_edad_en is not null and s.confirmado_en is null
       and s.provisional_hasta between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days' + interval '1 minute'
       and s.aviso_version = (select aviso_privacidad_version from public.club_config where location_id = 'prueba236a')
       and (x.r->>'estado') = 'activo' and (x.r->>'portal_cambia')::boolean = false and not (x.r ? 'token_portal'),
       concat_ws(' | ', x.r, to_jsonb(s))
  from _s236 x, _c236 c, lateral (select (pg_temp.socio(1)).*) s;

-- 05. la solicitud queda atendida (por quien sumó) y sale de la lista de la caja
insert into _r236 (caso, ok, detalle)
select '05 la solicitud de R1 queda atendida por el cajero y ya no sale en «Solicitudes para atender en caja»',
       q.atendida_en is not null and q.atendida_por = c.cajero and (x.r->>'solicitud_atendida')::boolean
       and not exists (select 1 from jsonb_array_elements(pg_temp.como(c.owner_id, 'array(select to_jsonb(s) from public.club_socio_solicitudes_abiertas() s)')) e
                        where (e->>'miembro_id')::uuid = pg_temp.mid(1)),
       to_jsonb(q)::text
  from public.club_socio_solicitudes q, _s236 x, _c236 c where q.miembro_id = pg_temp.mid(1);

-- 06. los otros roles y sus créditos, movimientos, saldo y portal quedan iguales
insert into _r236 (caso, ok, detalle)
select '06 R1: otros roles, movimientos, saldo y ficha (token del portal, código, tipo) IGUALES a antes',
       f.f = pg_temp.foto(1) and (f.f->>'saldo')::int = 7, case when f.f <> pg_temp.foto(1) then concat_ws(' | ', f.f, pg_temp.foto(1)) end
  from _f236 f where f.n = 1;

-- 07. auditoría
insert into _r236 (caso, ok, detalle)
select '07 auditoría: «socio_sumar_rol» (actor cajero, otros roles, solicitud atendida) y «socio_mayor_edad» vía sumar_rol',
       (select count(*) from public.club_auditoria a where a.objeto_id = pg_temp.mid(1) and a.accion = 'socio_sumar_rol'
           and a.actor = c.cajero and a.despues->'otros_roles' = '["referente"]'::jsonb
           and (a.despues->>'solicitud_atendida')::boolean and not (a.despues->>'rehace_baja')::boolean
           and (a.despues->>'verifico_residencia')::boolean) = 1
       and (select count(*) from public.club_auditoria a where a.objeto_id = pg_temp.mid(1) and a.accion = 'socio_mayor_edad'
              and a.despues->>'via' = 'sumar_rol') = 1,
       (select string_agg(a.accion || ' ' || coalesce(a.despues::text, ''), ' | ') from public.club_auditoria a where a.objeto_id = pg_temp.mid(1))
  from _c236 c;

-- 08. la confirma alguien distinto de quien la cargó: el manager que sumó a R7 no puede; el cajero tampoco; otro manager sí
create temp table _k236 on commit drop as
select pg_temp.sumar(c.manager_a, 7, true, true, 'prueba236a') r,
       pg_temp.err_como(c.manager_a, format('public.club_socio_confirmar(%L::uuid, %L)', pg_temp.mid(7), 'nota ficticia')) mismo,
       pg_temp.err_como(c.cajero, format('public.club_socio_confirmar(%L::uuid, %L)', pg_temp.mid(7), 'nota ficticia')) cajero
  from _c236 c;
grant select on _k236 to anon, authenticated;
create temp table _k236b on commit drop as
select (pg_temp.socio(7)).provisional_hasta is not null as provisional_antes,
       coalesce(to_jsonb(pg_temp.err_como(c.manager_a2, format('public.club_socio_confirmar(%L::uuid, %L)', pg_temp.mid(7), 'nota ficticia'))),
                'true'::jsonb) otro
  from _c236 c;
insert into _r236 (caso, ok, detalle)
select '08 quien la cargó no la confirma («La cargaste vos»), el cajero tampoco (42501); otro manager sí',
       (k.r->>'estado') = 'activo' and k.mismo like 'P0001:La cargaste vos%' and k.cajero like '42501:Sin permiso%' and b.provisional_antes
       and b.otro = 'true'::jsonb and (pg_temp.socio(7)).provisional_hasta is null and (pg_temp.socio(7)).confirmado_por = c.manager_a2,
       concat_ws(' | ', k.mismo, k.cajero, b.otro)
  from _k236 k, _k236b b, _c236 c;

-- 09. lo que no corresponde: ya socio (recién sumado o pendiente), solo socio, persona de baja, id inexistente
insert into _r236 (caso, ok, detalle)
select '09 R1 otra vez y R5 (pendiente) → «Ya es socio»; S4 → «No tiene otro rol activo»; R6 (baja) e inexistente → «cuenta activa»',
       a like 'P0001:Ya es socio%' and b like 'P0001:Ya es socio%' and d like 'P0001:No tiene otro rol activo%'
       and e like 'P0001:No se encontró la cuenta activa%' and g like 'P0001:No se encontró la cuenta activa%'
       and (pg_temp.socio(5)).estado = 'pendiente' and pg_temp.socio(6) is null,
       concat_ws(' | ', a, b, d, e, g)
  from (select pg_temp.err_sumar(c.cajero, 1, true, true, 'prueba236a') a, pg_temp.err_sumar(c.cajero, 5, true, true, 'prueba236a') b,
               pg_temp.err_sumar(c.cajero, 4, true, true, 'prueba236a') d, pg_temp.err_sumar(c.cajero, 6, true, true, 'prueba236a') e,
               pg_temp.err_como(c.cajero, format('public.club_socio_sumar_rol(%L::uuid, true, true, %L)',
                                                 '00000000-0000-4000-8236-00000000ffff', 'prueba236a')) g
          from _c236 c) x;

-- 10. socio que se había dado de baja él mismo (C3): el alta en caja lo rehace; el rol de concierge, igual
-- (cada acción en su sentencia: las funciones STABLE de la prueba ven la foto de la sentencia que las llama)
create temp table _x10 on commit drop as select pg_temp.sumar(c.cajero, 3, true, true, 'prueba236a') r from _c236 c;
insert into _r236 (caso, ok, detalle)
select '10 C3 (socio de baja por él mismo): vuelve activo provisional, alta en caja, rastro «rehace_baja»; su concierge igual',
       (x.r->>'estado') = 'activo' and (pg_temp.socio(3)).estado = 'activo' and (pg_temp.socio(3)).baja_por is null
       and (pg_temp.socio(3)).alta_por = 'caja' and (pg_temp.socio(3)).provisional_hasta is not null and (pg_temp.socio(3)).validado_en > now() - interval '1 minute'
       and (f.f->'otros_roles') = (pg_temp.foto(3)->'otros_roles') and (f.f->'ficha') = (pg_temp.foto(3)->'ficha')
       and exists (select 1 from public.club_auditoria a where a.objeto_id = pg_temp.mid(3) and a.accion = 'socio_sumar_rol'
                     and (a.despues->>'rehace_baja')::boolean and a.antes->>'baja_por' = 'socio'),
       x.r::text
  from _x10 x, _f236 f where f.n = 3;

-- 11. owner sin filtro de local (R2 de B desde la caja de A); manager de su local con el equipo (E8, sin créditos)
create temp table _x11 on commit drop as
select pg_temp.sumar(c.owner_id, 2, true, true, 'prueba236a') a, pg_temp.sumar(c.manager_a, 8, true, true, 'prueba236a') b from _c236 c;
insert into _r236 (caso, ok, detalle)
select '11 owner suma a R2 (de B) y el manager de A a E8 (equipo); otros roles y ficha iguales; set constraints sin error',
       (a->>'estado') = 'activo' and (b->>'estado') = 'activo' and (pg_temp.socio(2)).estado = 'activo' and (pg_temp.socio(8)).estado = 'activo'
       and (f2.f->'otros_roles') = (pg_temp.foto(2)->'otros_roles') and (f8.f - 'saldo') = (pg_temp.foto(8) - 'saldo')
       and pg_temp.error_de('set constraints all immediate') is null,
       concat_ws(' | ', a, b)
  from _x11 x,
       _f236 f2, _f236 f8 where f2.n = 2 and f8.n = 8;
set constraints all deferred;

-- 12. sin solicitud: suma igual y lo dice
create temp table _x12 on commit drop as select pg_temp.sumar(c.cajero, 9, true, true, 'prueba236a') r from _c236 c;
insert into _r236 (caso, ok, detalle)
select '12 R9 sin solicitud: suma y devuelve solicitud_atendida = false (la auditoría también)',
       (x.r->>'solicitud_atendida')::boolean = false
       and exists (select 1 from public.club_auditoria a where a.objeto_id = pg_temp.mid(9) and a.accion = 'socio_sumar_rol'
                     and not (a.despues->>'solicitud_atendida')::boolean),
       x.r::text
  from _x12 x;

-- 13. forma
insert into _r236 (caso, ok, detalle)
select '13 SECURITY DEFINER, search_path fijo, VOLATILE; EXECUTE solo authenticated',
       p.prosecdef and p.proconfig = array['search_path=public, pg_temp'] and p.provolatile = 'v'
       and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute'),
       null
  from pg_proc p where p.oid = 'public.club_socio_sumar_rol(uuid,boolean,boolean,text)'::regprocedure;

-- 14. rollback
-- @@236R@@   (aquí va el cuerpo de scripts/sql/236_rollback.sql sin begin/commit)
insert into _r236 (caso, ok, detalle)
select '14 rollback: sin club_socio_sumar_rol; los roles sumados siguen', to_regprocedure('public.club_socio_sumar_rol(uuid,boolean,boolean,text)') is null
       and (pg_temp.socio(1)).estado = 'activo', null;

-- Resultado
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) from _r236;

-- ASSERT: cada caso que falla sale como WARNING («236 FALLA <caso> — <detalle>»), después el resumen
-- («236 RESUMEN: pasaron X / fallaron Y de 15») y, si Y > 0 o faltan casos, la transacción ABORTA con
-- «236-FALLAN: <casos> · pasaron X / fallaron Y». Este bloque NO lleva «exception when others».
do $$
declare
  r record;
  v_esp constant int := 15;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r236 where ok is not true order by n loop   -- null = falla
    raise warning '236 FALLA % — %', r.caso, coalesce(r.detalle, '(sin detalle)');
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r236;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '236 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '236 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '236-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
