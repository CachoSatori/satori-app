-- 309 · Vuelta atrás del costo por plato (Recetario PR 9). Saca las tres funciones nuevas: no hay tablas ni datos, y la 309 no
-- reemplazó ninguna función, así que no hay nada más que volver. La pestaña «Costos» dice que no se pudo leer hasta que la app
-- vuelva a la versión anterior. Si el PR 10 ya usa _inv_costos_a_fecha, primero va su vuelta atrás.
-- Con la 309 en el ledger de prod va como migración nueva (regla 10). En staging, la fila del ledger se saca aparte (R14).
begin;
drop function if exists public.inv_receta_costos(text, date, uuid);
drop function if exists public._recetario_dudas(uuid);
drop function if exists public._inv_costos_a_fecha(text, date, uuid[]);
commit;
