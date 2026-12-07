-- Vuelta atrás de la 236 (club_socio_sumar_rol). Borra la función y la fila 236 del ledger. No hay datos que volver:
-- los roles de socio que se sumaron con ella son roles de socio comunes (provisionales o confirmados) y se quedan; se
-- manejan como cualquier socio (baja desde la ficha, o vencen a pendiente si nadie los confirma).
-- La app («Sumar como socio») ante el error muestra el mensaje de la base: conviene revertir el código en el mismo momento.
-- Regla 10: si la 236 ya está en el ledger de prod, su .sql NO se saca de main aunque se corra esta vuelta atrás.
begin;

drop function if exists public.club_socio_sumar_rol(uuid, boolean, boolean, text);
delete from supabase_migrations.schema_migrations where version = '236';

do $$
begin
  if to_regprocedure('public.club_socio_sumar_rol(uuid,boolean,boolean,text)') is not null then
    raise exception '236 rollback: quedó club_socio_sumar_rol';
  end if;
end $$;

commit;
