-- Vuelta atrás de la 236 (club_socio_sumar_rol). Borra la función y la fila 236 del ledger.
-- No borra datos: los socios que ya se sumaron con ella quedan como cualquier alta en caja (rol 'socio' con su
-- auditoría «socio_sumar_rol»); si hay que deshacer alguno, es una baja normal desde la app.
-- La app ante el error («función no encontrada») muestra el aviso en la tarjeta y no cambia nada: conviene revertir el
-- código en el mismo momento. EN EL MISMO MOMENTO: un PR que saca supabase/migrations/236_club_socio_sumar_rol.sql de
-- main (regla 10: si ya está en el ledger de prod, el .sql se queda y la vuelta atrás es una migración nueva).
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
