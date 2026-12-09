-- Vuelta atrás de la 240 (club_socio_visitas). Borra la función y la fila 240 del ledger. No toca datos (la función
-- es de solo lectura y no deja rastro). La sección «Visitas» de la ficha, sin la función, muestra el error en su
-- tarjeta y el resto de la ficha sigue andando: conviene revertir el código en el mismo momento (regla 10: si ya está
-- en el ledger de prod, el .sql se queda y la vuelta atrás es una migración nueva).
begin;

drop function if exists public.club_socio_visitas(uuid, int, timestamptz, uuid);
delete from supabase_migrations.schema_migrations where version = '240';

do $$
begin
  if to_regprocedure('public.club_socio_visitas(uuid,int,timestamptz,uuid)') is not null then
    raise exception '240 rollback: quedó la función';
  end if;
end $$;

commit;
