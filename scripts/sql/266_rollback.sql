-- 266 · Vuelta atrás de «posible pago repetido». Saca las tres funciones y la tabla de confirmaciones (se pierden las
-- marcas «es otro pago»: el aviso al cargar sigue andando en la pantalla, que no depende de la 266; Pendientes y
-- /proveedores dejan de mostrar la marca persistente sin error). No toca cash_movements.
-- Con la 266 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
begin;
drop function if exists public.caja_pago_repetido_confirmar(uuid, uuid[], text);
drop function if exists public.caja_pagos_repetidos(text, date);
drop function if exists public._caja_pago_dia(uuid);
drop table if exists public.caja_pago_repetido_ok;
commit;
