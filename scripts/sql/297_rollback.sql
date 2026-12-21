-- 297 · Vuelta atrás: devuelve el EXECUTE a authenticated (el ACL de antes). Reabre el asiento a mano.
-- Con la 297 en el ledger de prod, va como migración nueva (regla 10).
begin;
grant execute on function public.post_accounting_entry(date, text, numeric, text, uuid, text, text, numeric, uuid, text) to authenticated;
commit;
