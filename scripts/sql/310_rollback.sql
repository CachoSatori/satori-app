-- 310 · Vuelta atrás de «Qué pedir». Saca las dos funciones que crea la 310; no hay tablas, columnas ni funciones
-- reemplazadas. Los días que ya se cargaron quedan en proveedor_compras_config (nada más los lee): no se borran.
-- La pantalla «Qué pedir» y la sección «Pedidos» de la ficha dicen que no está en la base; el resto sigue igual.
-- Con la 310 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10).
begin;
drop function if exists public.inv_que_pedir(text, uuid, jsonb, date);
drop function if exists public.inv_que_pedir_dias(text, uuid, integer[], integer);
commit;
