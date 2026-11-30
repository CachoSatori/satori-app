-- 207_rendimiento · cuánto tarda fe_conciliacion con volumen. SOLO local (Postgres 16 con la 207 aplicada y
-- 207_preludio_local.sql). Transacción descartada: no deja nada. Datos ficticios.
--   psql -d <base> -v f=1 -v analizar=true -f scripts/sql/207_rendimiento.sql   # 1x = 604 FE y 1200 fotos (lo del verificador)
--   psql -d <base> -v f=3 -v analizar=false -f scripts/sql/207_rendimiento.sql  # 3x, sin estadísticas (peor caso)
-- Devuelve: FE, fotos y la mediana de 5 lecturas (owner, todos los locales, 120 días) en ms.
begin;
insert into public.locations (id, name, is_active) values ('prueba-207r', 'Local de prueba 207r', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8207-0000000000f1', '{"full_name":"Ficticio 207r"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8207-0000000000f1';
insert into public.fe_receptores (cedula, location_id) values ('310202070777', 'prueba-207r');
insert into public.fe_emisores_conocidos (cedula, activo)
select '3101000' || lpad(n::text, 5, '0'), true from generate_series(1, 60 * :f) n;
-- 604·f FE en 110 días: 60·f emisores
create temp table _fe on commit drop as
select n, '3101000' || lpad((1 + n % (60 * :f))::text, 5, '0') as ced, (1000 + (n * 37) % 90000)::numeric as total,
       (n % 110) as dias,
       '506' || '281126' || '310100000777' || lpad(n::text, 20, '0') || '1' || '00000207' as clave
  from generate_series(1, 604 * :f) n;
select count(public.fe_ingestar(jsonb_build_object(
  'fuente', 'prueba-207r', 'lote', 'r', 'estado', 'ok', 'motivos', '[]'::jsonb,
  'xml_path', 'x/' || clave || '/' || md5(clave) || md5(clave || 'b') || '.xml', 'xml_sha256', md5(clave) || md5(clave || 'b'),
  'comprobante', jsonb_build_object('clave', clave, 'tipo', 'factura', 'fecha_emision', ((now() at time zone 'America/Costa_Rica')::date - dias)::text || 'T10:00:00-06:00',
    'emisor_cedula', ced, 'emisor_nombre', 'Proveedor de prueba r', 'receptor_cedula', '310202070777', 'moneda', 'CRC',
    'total_comprobante', total::text), 'lineas', '[]'::jsonb))) from _fe;
-- 1200·f fotos: la mitad con la clave de una FE, la otra mitad sin clave (cédula + total) o de nadie
insert into public.documents (image_path, sha256, clave_fe, tipo, raw_json, estado, created_at)
select 'prueba-207r/' || g.i || '.jpg', md5('r' || g.i), case when g.i % 2 = 0 then f.clave end, 'factura',
       jsonb_build_object('tipo', 'factura', 'proveedor_cedula', f.ced, 'clave_fe', case when g.i % 2 = 0 then f.clave end,
                          'moneda', 'CRC', 'total', case when g.i % 4 = 1 then f.total else f.total + 7 end),
       'nuevo', ((now() at time zone 'America/Costa_Rica')::date - f.dias + 1 + time '10:00') at time zone 'America/Costa_Rica'
  from generate_series(1, 1200 * :f) g(i) join _fe f on f.n = 1 + (g.i % (604 * :f));
-- -v analizar=true → estadísticas al día (una base real con autovacuum); false → recién cargado, sin estadísticas
\if :analizar
analyze public.fe_comprobantes; analyze public.documents; analyze public.cash_movements; analyze public.fe_respuestas;
\endif
create temp table _t (ms numeric) on commit drop;
do $r$
declare t0 timestamptz; i int;
begin
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8207-0000000000f1","role":"authenticated"}', true);
  for i in 1..5 loop
    t0 := clock_timestamp();
    perform public.fe_conciliacion(null, 120);
    insert into _t values (extract(epoch from clock_timestamp() - t0) * 1000);
  end loop;
end $r$;
select :f as factor, (select count(*) from public.fe_comprobantes where fuente = 'prueba-207r') as fe,
       (select count(*) from public.documents where image_path like 'prueba-207r/%') as fotos,
       round((select percentile_cont(0.5) within group (order by ms) from _t)) as mediana_ms;
rollback;
