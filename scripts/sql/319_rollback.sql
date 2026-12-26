-- Rollback de la 319. Vuelve a dejar solo el cuidado de la pantalla. No toca ningún movimiento.
-- Al correrlo, en el mismo momento va un PR que saca el .sql de main (si queda, Branching la reaplica).
begin;
drop trigger if exists trg_cash_movements_propina_unica on public.cash_movements;
drop function if exists public._cash_movements_propina_unica();
drop index if exists public.cash_movements_propina_un_pago_vivo;
commit;
