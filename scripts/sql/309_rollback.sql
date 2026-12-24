-- 309 · Vuelta atrás del costo por plato (Recetario PR 9). Saca las funciones nuevas; la 309 no reemplazó ninguna, así que no hay
-- nada más que volver. La tabla de las dudas cerradas se va solo si está VACÍA: si alguien ya cerró una, se queda sin funciones ni
-- acceso, como rastro (quién dijo qué), y para volver a poner la 309 hay que decidir antes qué se hace con ella (la guarda se para).
-- La pestaña «Costos» dice que no se pudo leer hasta que la app vuelva a la versión anterior. Si el PR 10 ya usa
-- _inv_costos_a_fecha, primero va su vuelta atrás.
-- Con la 309 en el ledger de prod va como migración nueva (regla 10). En staging, la fila del ledger se saca aparte (R14).
begin;
drop function if exists public.inv_receta_costos(text, date, uuid);
drop function if exists public.inv_receta_duda_cerrar(text, uuid, text, text);
drop function if exists public.inv_receta_duda_reabrir(text, uuid);
drop function if exists public._recetario_dudas(text, uuid[]);
drop function if exists public._inv_costos_a_fecha(text, date, uuid[]);
do $rastro309$
begin
  if to_regclass('public.inv_receta_duda_cierres') is null then return; end if;
  if exists (select 1 from public.inv_receta_duda_cierres) then
    raise notice '309 rollback: hay dudas cerradas: la tabla inv_receta_duda_cierres se queda como rastro, sin acceso';
  else
    drop table public.inv_receta_duda_cierres;
    drop function public._recetario_duda_cierre_candado();
  end if;
end $rastro309$;
commit;
