-- Vuelta atrás de la 237 (club_caja_miembros y club_caja_solicitudes_socio). Borra las dos funciones y la fila 237 del
-- ledger. No borra datos: las filas «caja_miembros_listar» de club_auditoria quedan (son rastro, solo inserción).
-- La pestaña «Miembros» de la Caja, sin las funciones, muestra el error en la tarjeta y no cambia nada: conviene
-- revertir el código en el mismo momento (regla 10: si ya está en el ledger de prod, el .sql se queda y la vuelta
-- atrás es una migración nueva).
begin;

drop function if exists public.club_caja_miembros(text);
drop function if exists public.club_caja_solicitudes_socio(text);
delete from supabase_migrations.schema_migrations where version = '237';

do $$
begin
  if to_regprocedure('public.club_caja_miembros(text)') is not null or to_regprocedure('public.club_caja_solicitudes_socio(text)') is not null then
    raise exception '237 rollback: quedó alguna función';
  end if;
end $$;

commit;
