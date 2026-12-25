-- 278_pruebas · El portal del anfitrión trae `negocio` (nombre de su negocio, para la tarjeta QR; IDEA A-008). Arma datos
-- ficticios, mide ANTES, aplica la 278 dentro de la transacción, prueba, corre el rollback y termina en ROLLBACK: no deja
-- nada. Al final un ASSERT: cada caso caído sale como WARNING («278 FALLA <caso> — <detalle>»), después el resumen
-- («278 RESUMEN: pasaron X / fallaron Y de N») y, si Y > 0 o faltan casos, ABORTA con «278-FALLAN: <casos> · pasaron X /
-- fallaron Y». Se corre con scripts/sql/278_pruebas.py (--local, o --armar para staging). Necesita la 182 (y la 277 en el
-- ledger, por la guarda) y NO la 278.
--
-- MARCADORES que llena el runner: «-- @@278@@» → cuerpo de supabase/migrations/278_… sin begin/commit (con --mutar, con
-- el arreglo deshecho a propósito); «-- @@278R@@» → cuerpo de scripts/sql/278_rollback.sql sin begin/commit ni el delete
-- del ledger.
--
-- Todo ficticio: local prueba278st con dos negocios (uno activo, otro inactivo). Miembros: anfitrión con negocio, otro
-- anfitrión con el otro negocio, anfitrión sin negocio, anfitrión + socio con negocio, cuenta del equipo con negocio, socio
-- puro con negocio y anfitrión con el rol de baja con negocio.
begin;
create temp table _r278 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r278 to anon, authenticated;
grant usage on sequence _r278_n_seq to anon, authenticated;

insert into public.locations (id, name) values ('prueba278st', 'Local Ficticio 278') on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values ('prueba278st', 'Local Ficticio 278', true)
on conflict (location_id) do nothing;
update public.club_config_global set club_url = 'https://club.ejemplo.test' where club_url is null;

create temp table _n278 (clave text primary key, id uuid, nombre text) on commit drop;
grant select on _n278 to anon, authenticated;
with i as (
  insert into public.club_negocios (location_id, nombre, tipo, activo) values
    ('prueba278st', 'Posada Ficticia 278 A', 'hotel', true),
    ('prueba278st', 'Tienda Ficticia 278 B', 'tienda', false)
  returning id, nombre)
insert into _n278 select case when nombre like 'Posada%' then 'a' else 'b' end, id, nombre from i;

create temp table _m278 (clave text primary key, id uuid) on commit drop;
grant select on _m278 to anon, authenticated;
do $$
declare v uuid; na uuid := (select id from _n278 where clave = 'a'); nb uuid := (select id from _n278 where clave = 'b');
begin
  -- anfitrión con el negocio A
  insert into public.club_miembros (location_id, tipo, nombre, negocio_id) values ('prueba278st', 'referente', 'Anfitrion Ficticio A', na) returning id into v;
  insert into public.club_miembro_roles (miembro_id, rol, estado) values (v, 'referente', 'activo') on conflict (miembro_id, rol) do update set estado = 'activo';
  insert into _m278 values ('anf_a', v);
  -- anfitrión con el negocio B (inactivo)
  insert into public.club_miembros (location_id, tipo, nombre, negocio_id) values ('prueba278st', 'referente', 'Anfitrion Ficticio B', nb) returning id into v;
  insert into public.club_miembro_roles (miembro_id, rol, estado) values (v, 'referente', 'activo') on conflict (miembro_id, rol) do update set estado = 'activo';
  insert into _m278 values ('anf_b', v);
  -- anfitrión sin negocio
  insert into public.club_miembros (location_id, tipo, nombre) values ('prueba278st', 'referente', 'Anfitrion Ficticio Sin') returning id into v;
  insert into public.club_miembro_roles (miembro_id, rol, estado) values (v, 'referente', 'activo') on conflict (miembro_id, rol) do update set estado = 'activo';
  insert into _m278 values ('anf_sin', v);
  -- anfitrión que además es socio, con el negocio A
  insert into public.club_miembros (location_id, tipo, nombre, negocio_id) values ('prueba278st', 'referente', 'Anfitrion Socio Ficticio', na) returning id into v;
  insert into public.club_miembro_roles (miembro_id, rol, estado) values (v, 'referente', 'activo') on conflict (miembro_id, rol) do update set estado = 'activo';
  insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por) values (v, 'socio', 'activo', 'caja') on conflict (miembro_id, rol) do update set estado = 'activo';
  insert into _m278 values ('anfsoc_a', v);
  -- cuenta del equipo con el negocio A
  insert into public.club_miembros (location_id, tipo, nombre, negocio_id) values ('prueba278st', 'equipo', 'Equipo Ficticio', na) returning id into v;
  insert into public.club_miembro_roles (miembro_id, rol, estado) values (v, 'equipo', 'activo') on conflict (miembro_id, rol) do update set estado = 'activo';
  insert into _m278 values ('equipo_a', v);
  -- socio puro con el negocio A
  insert into public.club_miembros (location_id, tipo, nombre, negocio_id) values ('prueba278st', 'socio', 'Socio Ficticio', na) returning id into v;
  insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por) values (v, 'socio', 'activo', 'caja') on conflict (miembro_id, rol) do update set estado = 'activo';
  insert into _m278 values ('socio_a', v);
  -- anfitrión con el rol de baja (sigue de socio), con el negocio A
  insert into public.club_miembros (location_id, tipo, nombre, negocio_id) values ('prueba278st', 'referente', 'Anfitrion Baja Ficticio', na) returning id into v;
  insert into public.club_miembro_roles (miembro_id, rol, estado) values (v, 'referente', 'activo') on conflict (miembro_id, rol) do update set estado = 'activo';
  insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por) values (v, 'socio', 'activo', 'caja') on conflict (miembro_id, rol) do update set estado = 'activo';
  update public.club_miembro_roles set estado = 'baja' where miembro_id = v and rol = 'referente';
  insert into _m278 values ('anfbaja_a', v);
end $$;

select public.club_web_clave_cargar(encode(extensions.digest('clave-de-prueba-del-club-278-0123456789abcdef', 'sha256'), 'hex'));
create function pg_temp.web(p_on boolean) returns void language sql as $f$
  select set_config('request.headers', case when p_on then '{"x-club-web":"clave-de-prueba-del-club-278-0123456789abcdef"}' else '' end, true) $f$;
create function pg_temp.tok(p text) returns text language sql stable as $f$
  select m.token_portal from public.club_miembros m join _m278 x on x.id = m.id where x.clave = p $f$;
-- el portal como lo llama club-web: rol anon, con el portón x-club-web (o sin él)
create function pg_temp.portal(p_tok text, p_web boolean default true) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform pg_temp.web(p_web);
  set local role anon;
  r := public.club_portal(p_tok);
  reset role;
  perform pg_temp.web(false);
  return r;
exception when others then
  reset role;
  perform pg_temp.web(false);
  raise;
end $f$;
create function pg_temp.error_de(p_sql text) returns text language plpgsql as $f$
begin
  execute p_sql;
  return 'ACEPTÓ';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $f$;
create function pg_temp.api() returns table (rolname text, fn text) language sql stable as $f$
  select r.rolname, p.oid::regprocedure::text from pg_proc p cross join (values ('anon'), ('authenticated')) r(rolname)
   where p.pronamespace = 'public'::regnamespace and has_function_privilege(r.rolname, p.oid, 'EXECUTE') $f$;

-- ── ANTES de la 278 ────────────────────────────────────────────────────────────────────────────────────────────────
create temp table _antes278 on commit drop as
select x.clave, pg_temp.portal(pg_temp.tok(x.clave)) as j from _m278 x;
create temp table _api_antes278 on commit drop as select * from pg_temp.api();
create temp table _src_antes278 on commit drop as
select p.oid::regprocedure::text as fn, p.prosrc, p.provolatile, p.prosecdef, p.proconfig, p.proacl::text as acl,
       obj_description(p.oid, 'pg_proc') as comentario
  from pg_proc p where p.oid = 'public.club_portal(text)'::regprocedure;
grant select on _antes278, _api_antes278, _src_antes278 to anon, authenticated;

-- 00. el antes es el de hoy (182): nadie recibe `negocio`; anfitriones y no anfitriones como se espera
insert into _r278 (caso, ok, detalle)
select '00 antes: nadie recibe negocio; anf_a/equipo anfitrión; socio puro y anfitrión de baja no',
       (select count(*) from _antes278 where j ? 'negocio') = 0
       and (select j->>'anfitrion' from _antes278 where clave = 'anf_a') = 'true'
       and (select j->>'anfitrion' from _antes278 where clave = 'equipo_a') = 'true'
       and (select j->>'anfitrion' from _antes278 where clave = 'socio_a') = 'false'
       and (select j->>'anfitrion' from _antes278 where clave = 'anfbaja_a') = 'false',
       (select j::text from _antes278 where clave = 'anf_a');

-- @@278@@   (aquí va el cuerpo de la 278 sin begin/commit)

-- 01. anfitrión con negocio: `negocio` = el nombre de SU negocio, tal cual; el resto del portal idéntico al de antes
insert into _r278 (caso, ok, detalle)
select '01 anfitrión A: negocio = el nombre de su negocio; el resto idéntico',
       (d->>'negocio') = (select nombre from _n278 where clave = 'a')
       and (d - 'negocio') = (select j from _antes278 where clave = 'anf_a'),
       d->>'negocio'
  from (select pg_temp.portal(pg_temp.tok('anf_a')) d) z;

-- 02. otro anfitrión, con otro negocio (inactivo, como lo muestra la ficha del manager): el suyo, nunca el de otro
insert into _r278 (caso, ok, detalle)
select '02 anfitrión B (negocio inactivo): negocio = el suyo, no el de A; el resto idéntico',
       (d->>'negocio') = (select nombre from _n278 where clave = 'b')
       and (d - 'negocio') = (select j from _antes278 where clave = 'anf_b'),
       d->>'negocio'
  from (select pg_temp.portal(pg_temp.tok('anf_b')) d) z;

-- 03. anfitrión sin negocio: la clave viene en null (la tarjeta cae al nombre de la persona)
insert into _r278 (caso, ok, detalle)
select '03 anfitrión sin negocio: negocio null (clave presente); el resto idéntico',
       (d ? 'negocio') and jsonb_typeof(d->'negocio') = 'null'
       and (d - 'negocio') = (select j from _antes278 where clave = 'anf_sin'),
       d::text
  from (select pg_temp.portal(pg_temp.tok('anf_sin')) d) z;

-- 04. a quien no es anfitrión no le llega nada nuevo: socio puro y anfitrión con el rol de baja, idénticos a antes
insert into _r278 (caso, ok, detalle)
select '04 socio puro y anfitrión de baja (con negocio): portal idéntico a antes, sin negocio',
       bool_and(pg_temp.portal(pg_temp.tok(a.clave)) = a.j and not pg_temp.portal(pg_temp.tok(a.clave)) ? 'negocio'),
       string_agg(a.clave, ',') filter (where pg_temp.portal(pg_temp.tok(a.clave)) <> a.j)
  from _antes278 a where a.clave in ('socio_a', 'anfbaja_a');

-- 05. anfitrión que además es socio y la cuenta del equipo: también reciben su negocio; `socio` intacto
insert into _r278 (caso, ok, detalle)
select '05 anfitrión+socio y equipo: negocio = el suyo; el resto (socio incluido) idéntico',
       bool_and((d->>'negocio') = (select nombre from _n278 where clave = 'a')
                and (d - 'negocio') = (select j from _antes278 a where a.clave = z.clave)),
       string_agg(z.clave || '=' || coalesce(d->>'negocio', 'null'), ' | ')
  from (select x.clave, pg_temp.portal(pg_temp.tok(x.clave)) d from _m278 x where x.clave in ('anfsoc_a', 'equipo_a')) z;

-- 06. el nombre sale del negocio al momento: renombrarlo cambia el portal; sacarle el negocio al miembro → null
do $$ declare a text; b jsonb;
begin
  update public.club_negocios set nombre = 'Posada Ficticia 278 A2' where id = (select id from _n278 where clave = 'a');
  a := pg_temp.portal(pg_temp.tok('anf_a'))->>'negocio';
  update public.club_miembros set negocio_id = null where id = (select id from _m278 where clave = 'anf_b');
  b := pg_temp.portal(pg_temp.tok('anf_b'))->'negocio';
  update public.club_negocios set nombre = (select nombre from _n278 where clave = 'a') where id = (select id from _n278 where clave = 'a');
  update public.club_miembros set negocio_id = (select id from _n278 where clave = 'b') where id = (select id from _m278 where clave = 'anf_b');
  insert into _r278 (caso, ok, detalle) values ('06 el nombre sale del negocio al momento (renombre → nuevo; sin negocio → null)',
    a = 'Posada Ficticia 278 A2' and jsonb_typeof(b) = 'null', concat_ws(' | ', a, b::text));
exception when others then
  insert into _r278 (caso, ok, detalle) values ('06 (error sin atrapar)', false, sqlerrm);
end $$;

-- 07. permisos iguales: la API ejecuta lo mismo; club_portal mismo ACL, SECURITY DEFINER y search_path; sin portón → error
insert into _r278 (caso, ok, detalle)
select '07 la API ejecuta lo mismo que antes; club_portal mismo ACL/definer/config; sin x-club-web → «Enlace no válido»',
       not exists (select * from pg_temp.api() except select * from _api_antes278)
       and not exists (select * from _api_antes278 except select * from pg_temp.api())
       and (select p.proacl::text = a.acl and p.prosecdef = a.prosecdef and p.provolatile = a.provolatile
                   and p.proconfig is not distinct from a.proconfig
                   and p.proconfig = array['search_path=public, pg_temp']
              from pg_proc p join _src_antes278 a on a.fn = p.oid::regprocedure::text)
       and pg_temp.error_de(format('select pg_temp.portal(%L, false)', pg_temp.tok('anf_a'))) like '%Enlace no válido%'
       and pg_temp.error_de('select pg_temp.portal(''no-es-un-token'')') like '%Enlace no válido%',
       (select string_agg(rolname || ':' || fn, ',') from (select * from pg_temp.api() except select * from _api_antes278) z);

-- 08. vuelta atrás (en esta misma transacción descartada)
-- @@278R@@   (aquí va el cuerpo de scripts/sql/278_rollback.sql sin begin/commit)
insert into _r278 (caso, ok, detalle)
select '08 rollback: club_portal byte a byte la de la 182 (cuerpo, ACL, comentario) y todos los portales = antes',
       (select count(*) from pg_proc p join _src_antes278 a on a.fn = p.oid::regprocedure::text
         where p.prosrc = a.prosrc and p.prosecdef = a.prosecdef and p.provolatile = a.provolatile
           and p.proconfig is not distinct from a.proconfig and p.proacl::text is not distinct from a.acl
           and obj_description(p.oid, 'pg_proc') is not distinct from a.comentario) = 1
       and not exists (select * from pg_temp.api() except select * from _api_antes278)
       and (select bool_and(pg_temp.portal(pg_temp.tok(a.clave)) = a.j) from _antes278 a),
       (select string_agg(a.clave, ',') from _antes278 a where pg_temp.portal(pg_temp.tok(a.clave)) <> a.j);

-- Resultado
select jsonb_agg(jsonb_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) as resultado from _r278;
-- ASSERT (sin «exception when others»: si lo tuviera se tragaría su propio raise; scripts/sql/baterias_assert.test.ts)
do $$
declare
  r record;
  v_esp constant int := 9;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r278 where ok is not true order by n loop   -- null = falla
    raise warning '278 FALLA % — %', r.caso, coalesce(r.detalle, '(sin detalle)');
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r278;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '278 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '278 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '278-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;

rollback;
