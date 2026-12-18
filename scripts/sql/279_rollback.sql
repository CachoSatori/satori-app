-- 279 · Vuelta atrás del link de inscripción de empleados por negocio y el contacto del negocio.
-- Saca las 6 funciones nuevas. La tabla club_negocios_contacto se borra solo si está vacía; con datos se conserva (sin
-- funciones que la lean o escriban: nadie llega a ella) y se corrige con una migración nueva.
-- El check de club_miembros.origen vuelve al de la 150 (app | migracion) SOLO si no hay miembros con origen
-- 'link_negocio'; si los hay, se para sin tocar nada: son referentes reales (activos, con saldo posible) y no se borran.
-- Con la 279 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10); este archivo no toca el ledger.
-- En STAGING, después de correrlo, la fila del ledger se saca a mano (solo staging):
--   delete from supabase_migrations.schema_migrations where version = '279';
begin;
do $guarda279r$
begin
  if exists (select 1 from public.club_miembros where origen = 'link_negocio') then
    raise exception '279 rollback: hay miembros inscriptos por el link de un negocio: se para sin tocar nada';
  end if;
end
$guarda279r$;
drop function if exists public.club_ranking_negocios(date, text);
drop function if exists public.club_negocio_link(uuid, boolean);
drop function if exists public.club_negocio_contacto_guardar(uuid, text, text);
drop function if exists public.club_negocio_ficha(uuid);
drop function if exists public.club_referente_autoalta_negocio(text, jsonb);
drop function if exists public.club_negocio_inscripcion_ver(text);
drop function if exists public._club_negocio_gerencia(uuid);
do $tabla279r$
begin
  if not exists (select 1 from public.club_negocios_contacto) then
    drop table public.club_negocios_contacto;
  end if;
end
$tabla279r$;
alter table public.club_miembros drop constraint club_miembros_origen_check;
alter table public.club_miembros add constraint club_miembros_origen_check
  check (origen = any (array['app'::text, 'migracion'::text]));
commit;
