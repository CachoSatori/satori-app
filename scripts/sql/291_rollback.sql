-- 291 · Vuelta atrás de «Consumo real por producto». Saca inv_consumo_real (la única cosa que crea la 291).
-- No toca tablas ni datos (la 291 no tiene), ni inv_stock, _inv_anclas ni ninguna función anterior (la 291 no reemplaza
-- ninguna). «Ver conteos → Consumo» deja de cargar y lo dice («todavía no está en la base»); Conteos y Stock siguen igual.
-- Con la 291 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10).
begin;
drop function if exists public.inv_consumo_real(text, text, date, date);
commit;
