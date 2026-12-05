-- M8 · Policies reales (pg_policies) y RLS de las tablas del modelo viejo de stock.
-- Mide: quién puede leer o escribir hoy en ingredients, inventory_movements e inventory_review_task.
-- Decide: PR 13 (retiro del modelo viejo) y PR 9 (spec §7.2, M8).
-- Solo lectura; metadatos del catálogo, no datos de negocio. Más filas y rol de cada tabla (conteos).
select p.tablename, p.policyname, p.cmd, p.permissive, p.roles::text as roles,
       left(coalesce(p.qual,''), 220) as using_expr, left(coalesce(p.with_check,''), 220) as with_check_expr,
       c.relrowsecurity as rls_activo,
       case p.tablename
         when 'ingredients' then (select count(*) from ingredients)
         when 'inventory_movements' then (select count(*) from inventory_movements)
         when 'inventory_review_task' then (select count(*) from inventory_review_task) end as filas_tabla
from pg_policies p
join pg_class c on c.relname = p.tablename and c.relnamespace = 'public'::regnamespace
where p.schemaname = 'public' and p.tablename in ('ingredients','inventory_movements','inventory_review_task')
order by p.tablename, p.cmd, p.policyname
limit 40;
