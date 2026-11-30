-- 208 · vuelta atrás (compras F3-mín). ANTES: guardar lo que decidió una persona (no se puede rehacer):
--   select * from public.inv_productos order by location_id, nombre;
--   select * from public.inv_linea_producto order by creado_en, id;
--   select * from public.fe_linea_cuenta order by creado_en, id;
--   select * from public.inv_foto_lineas order by en, id;
--   select * from public.inv_movimientos order by creado_en, id;
--   select * from public.inv_avisos_vistos order by en;
--   select * from public.pl_cuentas order by orden, id;
-- No toca la Bandeja, la Caja, F1 (199/201/203) ni F2 (207): la 208 no los escribe. El inventario viejo tampoco.
-- Con uso real NO se borran las decisiones ni el ledger: se apagan las funciones (revoke execute … from authenticated) y
-- se corrige con una migración nueva. Si la 208 ya está en el ledger de prod, el .sql NO se borra (regla 10).
drop function if exists public.inv_cola(text);
drop function if exists public.inv_avisos_precio(text, numeric);
drop function if exists public.inv_costos(text);
drop function if exists public.inv_aviso_visto(uuid);
drop function if exists public.inv_movimiento_descartar(uuid);
drop function if exists public.inv_movimiento_confirmar(uuid);
drop function if exists public.inv_foto_confirmar(uuid, integer, integer, text, uuid, numeric, numeric, numeric, text, numeric);
drop function if exists public.inv_linea_resolver(text, text, text, text, text, text, text, uuid, numeric, text);
drop function if exists public.inv_compras_sincronizar(text);
drop function if exists public.inv_producto_costo_manual(uuid, numeric);
drop function if exists public.inv_producto_activo(uuid, boolean);
drop function if exists public.inv_producto_crear(text, text, text, text, text, text);
drop table if exists public.inv_avisos_vistos;
drop table if exists public.inv_movimientos;
drop function if exists public._inv_movimientos_solo_estado();
drop table if exists public.inv_foto_lineas;
drop table if exists public.fe_linea_cuenta;
drop table if exists public.inv_linea_producto;
drop table if exists public.inv_productos;
drop table if exists public.pl_cuentas;
drop function if exists public._inv_llave(text, text, text, text);
drop function if exists public._inv_unidad(text, text);
drop function if exists public._inv_norm(text);
