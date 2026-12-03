-- 220_pruebas · «Visto» de los avisos del Inicio, por usuario (hallazgo 297). Transacción que termina en ROLLBACK: no deja
-- nada. Dos usuarios FICTICIOS (A y B, uuid con patrón 8220) creados acá adentro; cada caso corre con su JWT
-- (request.jwt.claims + set local role authenticated, regla 4). Necesita una base SIN la 220: staging (ref hwiatgic…) o un
-- Postgres 16 local (`HASTA=219 bash scripts/sql/local_armar_base.sh <base>` + --local). Nunca contra PROD.
-- Se arma y se corre con scripts/sql/220_pruebas.py. MARCADORES: la migración (rota con --mutar) · la vuelta atrás (R1).
begin;
do $esquema220$
begin
  if to_regclass('public.aviso_visto') is not null then
    raise exception '220_pruebas: la 220 ya está aplicada en esta base';
  end if;
end
$esquema220$;
-- @@220@@
create temp table _r220 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r220 to public;
grant usage on sequence _r220_n_seq to public;
create temp table _x220 (k text primary key, v text) on commit drop;
grant all on _x220 to public;

insert into auth.users (id, raw_user_meta_data) values
  ('00000000-0000-4000-8220-00000000000a', '{"full_name":"Ficticio 220 A"}'),
  ('00000000-0000-4000-8220-00000000000b', '{"full_name":"Ficticio 220 B"}');

create function pg_temp.jwt(p text) returns text language sql as $f$
  select case p
    when 'anon' then json_build_object('role', 'anon')::text
    when 'A' then json_build_object('role', 'authenticated', 'sub', '00000000-0000-4000-8220-00000000000a')::text
    else json_build_object('role', 'authenticated', 'sub', '00000000-0000-4000-8220-00000000000b')::text end
$f$;
-- corre p_sql como el usuario, por la API (role authenticated o anon, con RLS) → 'ok:<filas>' o el sqlstate
create function pg_temp.como(p_quien text, p_sql text) returns text language plpgsql as $f$
declare n bigint;
begin
  perform set_config('request.jwt.claims', pg_temp.jwt(p_quien), true);
  if p_quien = 'anon' then set local role anon; else set local role authenticated; end if;
  execute p_sql;
  get diagnostics n = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return 'ok:' || n;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return sqlstate;
end
$f$;
-- valor de una consulta escalar como el usuario (con RLS) → texto, o 'ERR:<sqlstate>'
create function pg_temp.val(p_quien text, p_sql text) returns text language plpgsql as $f$
declare r text;
begin
  perform set_config('request.jwt.claims', pg_temp.jwt(p_quien), true);
  if p_quien = 'anon' then set local role anon; else set local role authenticated; end if;
  execute p_sql into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(r, 'null');
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return 'ERR:' || sqlstate;
end
$f$;
create function pg_temp.ck(p_caso text, p_ok boolean, p_det text) returns void language sql as $f$
  insert into _r220 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det)
$f$;
-- «visto hasta» de A, leído sin RLS (como postgres)
create function pg_temp.visto_a() returns timestamptz language sql as $f$
  select visto_hasta from public.aviso_visto where usuario = '00000000-0000-4000-8220-00000000000a' and aviso = 'cambios_proveedores'
$f$;

-- ── U. cada uno lo suyo ─────────────────────────────────────────────────────────────────────────────
insert into _x220 values ('U1', pg_temp.val('A', $q$select public.aviso_marcar_visto('cambios_proveedores', '2026-11-17T15:00:00Z')$q$));
select pg_temp.ck('U1 A marca «visto» con la función → queda su fila con su uid y ese instante',
  (select v from _x220 where k = 'U1') not like 'ERR:%'
  and pg_temp.visto_a() = '2026-11-17T15:00:00Z'::timestamptz, (select v from _x220 where k = 'U1'));
select pg_temp.ck('U2 A lee su «visto» (1 fila)',
  pg_temp.val('A', $q$select count(*) from public.aviso_visto$q$) = '1', null);
select pg_temp.ck('U3 B NO lee el «visto» de A (0 filas, sin filtro y con filtro por usuario)',
  pg_temp.val('B', $q$select count(*) from public.aviso_visto$q$) = '0'
  and pg_temp.val('B', $q$select count(*) from public.aviso_visto where usuario = '00000000-0000-4000-8220-00000000000a'$q$) = '0', null);
select pg_temp.ck('U4 B NO puede crear una fila a nombre de A (42501, la RLS del insert)',
  pg_temp.como('B', $q$insert into public.aviso_visto (usuario, aviso, visto_hasta) values ('00000000-0000-4000-8220-00000000000a', 'cambios_proveedores', '2099-01-01')$q$) = '42501', null);
insert into _x220 values ('U5', pg_temp.como('B', $q$update public.aviso_visto set visto_hasta = '2099-01-01' where usuario = '00000000-0000-4000-8220-00000000000a'$q$));
select pg_temp.ck('U5 B NO pisa el «visto» de A con un UPDATE (0 filas) y el de A sigue igual',
  (select v from _x220 where k = 'U5') = 'ok:0' and pg_temp.visto_a() = '2026-11-17T15:00:00Z'::timestamptz, (select v from _x220 where k = 'U5'));
insert into _x220 values ('U5b', pg_temp.como('A', $q$update public.aviso_visto set usuario = '00000000-0000-4000-8220-00000000000b'$q$));
select pg_temp.ck('U5b A NO puede pasarle su fila a B (42501, with check del update)',
  (select v from _x220 where k = 'U5b') = '42501', (select v from _x220 where k = 'U5b'));
select pg_temp.ck('U6 nadie borra: ni B la de A ni A la suya (42501, sin grant de DELETE)',
  pg_temp.como('B', $q$delete from public.aviso_visto$q$) = '42501'
  and pg_temp.como('A', $q$delete from public.aviso_visto$q$) = '42501'
  and pg_temp.visto_a() is not null, null);
insert into _x220 values ('U7', pg_temp.val('A', $q$select public.aviso_marcar_visto('cambios_proveedores', '2026-11-10T00:00:00Z')$q$));
select pg_temp.ck('U7 marcar un instante más viejo (otro aparato atrasado) NO retrocede el «visto»',
  pg_temp.visto_a() = '2026-11-17T15:00:00Z'::timestamptz, (select v from _x220 where k = 'U7'));
insert into _x220 values ('U7b', pg_temp.val('A', $q$select public.aviso_marcar_visto('cambios_proveedores', '2026-11-18T09:00:00Z')$q$));
select pg_temp.ck('U7b marcar uno más nuevo SÍ avanza',
  pg_temp.visto_a() = '2026-11-18T09:00:00Z'::timestamptz, (select v from _x220 where k = 'U7b'));
insert into _x220 values ('U8', pg_temp.val('B', $q$select public.aviso_marcar_visto('cambios_proveedores', '2026-11-01T00:00:00Z')$q$));
select pg_temp.ck('U8 B marca el suyo: queda aparte y el de A no cambia (2 filas en total)',
  (select count(*) from public.aviso_visto) = 2 and pg_temp.visto_a() = '2026-11-18T09:00:00Z'::timestamptz
  and pg_temp.val('B', $q$select visto_hasta = '2026-11-01T00:00:00Z' from public.aviso_visto$q$) = 'true', (select v from _x220 where k = 'U8'));
select pg_temp.ck('U9 un aviso que no está en la lista → 23514',
  pg_temp.val('A', $q$select public.aviso_marcar_visto('otro_aviso', now())$q$) = 'ERR:23514', null);
select pg_temp.ck('U10 anon no lee la tabla ni corre la función (42501)',
  pg_temp.val('anon', $q$select count(*) from public.aviso_visto$q$) = 'ERR:42501'
  and pg_temp.val('anon', $q$select public.aviso_marcar_visto('cambios_proveedores', now())$q$) = 'ERR:42501', null);

-- ── G. catálogo ─────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ck('G1 función INVOKER con search_path fijo; 3 políticas, ninguna de borrado',
  not (select prosecdef from pg_proc where oid = 'public.aviso_marcar_visto(text, timestamptz)'::regprocedure)
  and (select proconfig from pg_proc where oid = 'public.aviso_marcar_visto(text, timestamptz)'::regprocedure) = array['search_path=public, pg_temp']
  and (select count(*) from pg_policies where tablename = 'aviso_visto') = 3
  and not exists (select 1 from pg_policies where tablename = 'aviso_visto' and cmd in ('DELETE', 'ALL')), null);
select pg_temp.ck('G2 la 215 sigue igual (si está): bitácora legible solo por owner y contador',
  to_regclass('public.suppliers_bitacora') is null
  or (select qual from pg_policies where tablename = 'suppliers_bitacora' and policyname = 'suppliers_bitacora_lee') like '%owner%contador%', null);

-- ── R. vuelta atrás (al final: deshace la 220 dentro de esta misma transacción) ───────────────────────
-- @@220_rollback@@
select pg_temp.ck('R1 vuelta atrás: no queda ni la tabla ni la función',
  to_regclass('public.aviso_visto') is null and to_regprocedure('public.aviso_marcar_visto(text, timestamptz)') is null, null);

select n, case when ok then 'ok' else 'FALLA' end, caso, coalesce(detalle, '') from _r220 order by n;
select 'TOTAL', case when bool_and(ok) then 'ok' else 'FALLA' end, count(*) filter (where not ok) || ' fallan de ' || count(*), '' from _r220;
rollback;
