-- 285_pruebas · Conteo: el catálogo del aparato manda unidad_base y contenido_base.
-- STAGING (ledger ≥ 284, con la 267) en UNA transacción descartada: aplica la 285, corre los casos sobre el área
-- habilitada que haya (no escribe datos), una MUTACIÓN (catálogo sin las claves) y la vuelta atrás en subtransacciones
-- que se deshacen, mide P2 y termina en ROLLBACK. Nunca prod.
-- Se arma con scripts/sql/285_pruebas.py (pega la 285 y su rollback en los marcadores) y se corre con el conector.
-- Resultado: el error final «285-OK …» o «285-FALLAN …» (la transacción se descarta igual).
begin;
create temp table _orig285 on commit drop as
select pg_get_functiondef(p.oid) as def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = '_inv_conteo_catalogo';
create function pg_temp.md5f() returns text language sql as $f$
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_inv_conteo_catalogo' $f$;
create temp table _k285 on commit drop as
select (select location_id from public.inv_conteo_areas where activo order by location_id, area limit 1) as loc,
       (select area from public.inv_conteo_areas where activo order by location_id, area limit 1) as area,
       pg_temp.md5f() as md5_antes,
       (select count(*) from pg_proc p where p.proname = '_inv_conteo_catalogo' and has_function_privilege('anon', p.oid, 'execute')) as anon_antes;

-- @@285@@   (aquí va el cuerpo de la 285 sin begin/commit)

-- Casos: cada producto del catálogo trae las dos claves y son las de inv_productos; nada de stock/costo/proveedor.
create function pg_temp.casos() returns text[] language plpgsql as $f$
declare k record; c jsonb; f text[] := '{}'; n int; malos int; conpaq int;
begin
  select * into k from _k285;
  c := public._inv_conteo_catalogo(k.loc, k.area);
  select count(*), count(*) filter (where not (x ? 'unidad_base' and x ? 'contenido_base')
           or (x->>'unidad_base') is distinct from p.unidad_base or (x->>'contenido_base')::numeric is distinct from p.contenido_base),
         count(*) filter (where (x->>'contenido_base')::numeric > 1)
    into n, malos, conpaq
    from jsonb_array_elements(c->'lugares') lg, jsonb_array_elements(lg->'productos') x
    left join public.inv_productos p on p.id = (x->>'id')::uuid;
  if n = 0 then f := f || 'sin productos para probar'::text; end if;
  if malos > 0 then f := f || format('%s productos sin las claves o distintas de inv_productos', malos); end if;
  if conpaq = 0 then f := f || 'ningún producto con contenido > 1 (no prueba nada)'::text; end if;
  if c::text ~ '"(stock|costo[a-z_]*|proveedor[a-z_]*|precio[a-z_]*|banda[a-z_]*)"' then f := f || 'manda stock/costo/proveedor'::text; end if;
  if (select count(*) from pg_proc p where p.proname = '_inv_conteo_catalogo' and has_function_privilege('anon', p.oid, 'execute')) <> k.anon_antes
    then f := f || 'cambió el permiso de anon'::text; end if;
  return f;
end $f$;
create temp table _res285 (corrida text, fallan text[]) on commit drop;
insert into _res285 values ('normal', pg_temp.casos());

-- Mutación: el catálogo de antes (sin las claves) → los casos tienen que caer.
create function pg_temp.mutar() returns text[] language plpgsql as $f$
declare d text; r text[];
begin
  begin
    for d in select def from _orig285 loop execute d; end loop;
    r := pg_temp.casos();
    raise exception using errcode = 'XX285';
  exception when sqlstate 'XX285' then null;
  end;
  return r;
end $f$;
insert into _res285 values ('mut: catálogo sin contenido', pg_temp.mutar());

-- P2: el catálogo del área real, 20 veces.
create function pg_temp.p2() returns text language plpgsql as $f$
declare k record; t0 timestamptz := clock_timestamp(); i int; n int;
begin
  select * into k from _k285;
  for i in 1..20 loop perform public._inv_conteo_catalogo(k.loc, k.area); end loop;
  select count(*) into n from jsonb_array_elements(public._inv_conteo_catalogo(k.loc, k.area)->'lugares') lg, jsonb_array_elements(lg->'productos');
  return format('%s productos · %s ms por catálogo', n, round(extract(epoch from clock_timestamp() - t0) * 1000 / 20, 1));
end $f$;

-- Vuelta atrás: el rollback (guarda + cuerpo de la 267) deja el md5 de antes.
create function pg_temp.vuelta() returns text language plpgsql as $f$
declare m text;
begin
  begin
-- @@285R@@   (aquí va el cuerpo del rollback sin begin/commit)
    m := pg_temp.md5f();
    raise exception using errcode = 'XX285';
  exception when sqlstate 'XX285' then null;
  end;
  return case when m = (select md5_antes from _k285) then 'ok' else 'md5 ' || coalesce(m, '?') end;
end $f$;

do $fin$
declare
  normal text[] := (select fallan from _res285 where corrida = 'normal');
  mut text[] := (select fallan from _res285 where corrida <> 'normal');
  vta text := pg_temp.vuelta();
  hdr text := format('md5 antes %s · después %s · P2 %s', (select md5_antes from _k285), pg_temp.md5f(), pg_temp.p2());
begin
  if cardinality(normal) = 0 and cardinality(mut) > 0 and vta = 'ok' then
    raise exception '285-OK · casos ok · mutación → caen % · vuelta atrás ok · %', cardinality(mut), hdr;
  end if;
  raise exception '285-FALLAN · normal: % · mutación: % · vuelta atrás: % · %', array_to_string(normal, ' | '), array_to_string(mut, ' | '), vta, hdr;
end $fin$;
rollback;
