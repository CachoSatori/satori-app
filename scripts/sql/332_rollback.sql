-- 332 · Vuelta atrás: saca la tabla y las funciones de «Qué se cuenta y cada cuánto». Ninguna función anterior cambió, así que no hay
-- cuerpos que devolver: el esquema queda igual que antes. La app, sin la función, no muestra la columna.
-- Si ya hay frecuencias guardadas, borrar la tabla las pierde: se para, salvo que se diga a propósito (después de copiarlas) con
--   set local satori.r332_borrar = 'si';   -- dentro de la misma transacción
-- Va ANTES de sacar esta la vuelta atrás de las partes que la lean (333 en adelante). Con la 332 en el ledger de prod va como migración
-- nueva (regla 10).
begin;
do $guarda332r$
declare v bigint; v_dep text;
begin
  select count(*) into v from public.inv_conteo_frecuencia;
  if v > 0 and coalesce(current_setting('satori.r332_borrar', true), '') <> 'si' then
    raise exception '332 rollback: hay % frecuencias guardadas: copialas antes. Se para sin tocar nada', v;
  end if;
  select string_agg(p.oid::regprocedure::text, ', ') into v_dep from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosrc ~ '_inv_toca|_inv_frecuencia|inv_conteo_frecuencia'
     and p.proname not in ('_inv_toca', '_inv_frecuencia', '_inv_frecuencia_desde', '_inv_frecuencia_solo_suma', 'inv_conteo_frecuencia_fijar', 'inv_conteo_frecuencias');
  if v_dep is not null then
    raise exception '332 rollback: todavía la usan %: primero la vuelta atrás de esa parte', v_dep;
  end if;
end $guarda332r$;
drop function public.inv_conteo_frecuencias(text, text), public.inv_conteo_frecuencia_fijar(text, uuid[], text, text),
  public._inv_frecuencia_desde(text, uuid, timestamptz), public._inv_toca(text, uuid, date), public._inv_frecuencia(text, uuid, date);
drop table public.inv_conteo_frecuencia;
drop function public._inv_frecuencia_solo_suma();
commit;
