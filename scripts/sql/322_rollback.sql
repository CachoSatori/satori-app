-- 322 · Vuelta atrás de «Debió gastarse» (Recetario PR 10). Saca las tres funciones nuevas; la 322 no reemplazó ninguna, no creó tablas
-- ni guardó nada, así que no hay más que volver. «Consumo» sigue andando con inv_consumo_real (la pantalla cae sola a lo de antes y
-- lo dice). Con la 322 en el ledger de prod va como migración nueva (regla 10). En staging, la fila del ledger se saca aparte (R14).
begin;
drop function if exists public.inv_consumo_producto(text, text, date, date, uuid);
drop function if exists public.inv_consumo_teorico(text, date, date);
drop function if exists public._inv_teorico_nucleo(text, date, date);
commit;
