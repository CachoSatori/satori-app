-- 207 · vuelta atrás. ANTES: guardar lo que decidió una persona (no se puede rehacer):
--   select * from public.fe_cruces order by id;
--   select * from public.fe_clasificaciones order by id;
--   select * from public.fe_pago_grupos order by id;
--   select * from public.fe_emisor_proveedor order by cedula;
--   select * from public.proveedor_compras_config order by supplier_id, location_id;
--   select * from public.compras_avisos_local order by location_id;
-- No toca la Bandeja, la Caja ni las tablas de F1 (199/201/203): la 207 no las escribe.
-- Con uso real NO se borran las decisiones: se apagan las funciones (revoke execute … from authenticated) y se corrige
-- con una migración nueva. Si la 207 ya está en el ledger de prod, el .sql NO se borra (regla 10).
drop function if exists public.fe_pago_grupo_deshacer(uuid, text);
drop function if exists public.fe_pago_grupo_confirmar(uuid, uuid[]);
drop function if exists public.fe_reclasificar(uuid, text, text, text);
drop function if exists public.fe_cruce_deshacer(uuid, text);
drop function if exists public.fe_cruce_resolver(uuid, text, uuid, integer, text);
drop function if exists public.fe_conciliacion(text, integer);
drop function if exists public._fe_puede_local(text);
drop function if exists public._fe_rol_compras();
drop view if exists public.fe_comprobantes_pl;
drop function if exists public.fe_num(text);
drop table if exists public.fe_pago_grupos;
drop table if exists public.fe_clasificaciones;
drop table if exists public.fe_cruces;
drop table if exists public.compras_avisos_local;
drop table if exists public.proveedor_compras_config;
drop table if exists public.fe_emisor_proveedor;
