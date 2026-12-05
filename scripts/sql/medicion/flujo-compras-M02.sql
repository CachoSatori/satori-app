-- M2 · Pares de fotos repetidas: mismo sha256, o mismo proveedor + número de documento + total.
-- Mide: cuánta foto duplicada hay hoy. Decide: la regla de foto repetida del PR 7 (spec §7.2, M2).
-- Solo lectura. Devuelve conteos; no muestra proveedor, número ni total.
with d as (
  select id, sha256,
         lower(btrim(raw_json->>'proveedor_cedula')) as ced,
         lower(btrim(raw_json->>'proveedor')) as prov,
         lower(btrim(raw_json->>'numero_documento')) as num,
         (raw_json->>'total')::numeric as total,
         created_at
  from documents
  where tipo = 'factura' and estado <> 'descartado'
),
g_sha as (
  select sha256 from d where sha256 is not null group by sha256 having count(*) > 1
),
g_ref as (
  select coalesce(ced, prov) k, num, total from d
  where coalesce(ced, prov) is not null and num is not null and total is not null
  group by 1,2,3 having count(*) > 1
)
select (select count(*) from d) as fotos_factura_vigentes,
       (select count(*) from g_sha) as grupos_mismo_sha256,
       (select count(*) from d where sha256 in (select sha256 from g_sha)) as fotos_en_grupos_sha256,
       (select count(*) from g_ref) as grupos_mismo_prov_num_total,
       (select count(*) from d join g_ref r on coalesce(d.ced, d.prov) = r.k and d.num = r.num and d.total = r.total) as fotos_en_grupos_prov_num_total,
       (select count(*) from d where num is null) as fotos_sin_numero_leido,
       (select count(*) from d where sha256 is null) as fotos_sin_sha256
limit 1;
