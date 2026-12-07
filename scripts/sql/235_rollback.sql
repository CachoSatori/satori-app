-- 235_rollback · vuelta atrás exacta de la mig 235 (cuenta corriente por proveedor, solo lectura). Sin tablas ni datos:
-- solo se sacan las cuatro funciones. Ninguna otra migración las usa. Correr en UNA transacción. Si el .sql de la 235 ya
-- está en el ledger de prod, el archivo se queda en main (regla 10) y se saca con un PR aparte.
begin;
drop function if exists public.cc_proveedor_cuenta(uuid, text, text);
drop function if exists public.cc_proveedores_saldos(text);
drop function if exists public._cc_cuentas(text, jsonb);
drop function if exists public._cc_movimientos();
commit;
