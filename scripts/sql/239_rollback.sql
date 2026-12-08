-- Vuelta atrás de la 239 (medidor «Cobertura de fotos», solo lectura). Borra las tres funciones y la fila 239 del
-- ledger. No hay datos que deshacer: la 239 no crea tablas ni escribe filas. El bloque «📷 Cobertura de fotos» (solo
-- owner, detrás del interruptor) sin la función muestra el error en la tarjeta y no cambia nada: conviene revertir el
-- código en el mismo momento (regla 10: si ya está en el ledger de prod, el .sql se queda y la vuelta atrás es una
-- migración nueva).
begin;

drop function if exists public.fe_cobertura_fotos(date, date, text);
drop function if exists public._fe_foto_candidatas(date, date, jsonb);
drop function if exists public._fe_fotos_ventana(date, date);
delete from supabase_migrations.schema_migrations where version = '239';

do $$
begin
  if to_regprocedure('public.fe_cobertura_fotos(date,date,text)') is not null
     or to_regprocedure('public._fe_foto_candidatas(date,date,jsonb)') is not null
     or to_regprocedure('public._fe_fotos_ventana(date,date)') is not null then
    raise exception '239 rollback: quedó alguna función';
  end if;
end $$;

commit;
