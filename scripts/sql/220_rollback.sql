-- Rollback de la 220 («Visto» de los avisos del Inicio, por usuario; hallazgo 297).
-- Saca la función y la tabla, y la fila 220 del ledger. La tabla solo guarda marcas de «visto» (no es rastro ni plata):
-- se borra aunque tenga filas. Efecto: la tarjeta «Cambios en proveedores» vuelve a usar solo el «Visto» de cada aparato
-- (el front ya cae solo a eso si la base no responde).
-- Si se corre en prod, en el mismo momento sale el .sql de main (regla 10 / satori-migraciones-y-prod §6).
begin;
drop function if exists public.aviso_marcar_visto(text, timestamptz);
drop table if exists public.aviso_visto;
delete from supabase_migrations.schema_migrations where version = '220';
do $$
begin
  if to_regclass('public.aviso_visto') is not null
     or to_regprocedure('public.aviso_marcar_visto(text, timestamptz)') is not null then
    raise exception '220 rollback: quedó algo de la 220';
  end if;
end
$$;
commit;
