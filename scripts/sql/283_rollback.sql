-- 283 · Vuelta atrás del encargado del negocio, la meta grupal, la invitación grupal, el top 3 y el portal del encargado.
-- Saca las 20 funciones nuevas, las 4 tablas y las 3 columnas de club_config. No reemplaza nada de antes (la 283 no
-- reemplazó funciones), así que no hay cuerpos que devolver.
-- Guarda: si hay USOS de invitaciones en caja o BENEFICIOS registrados (plata y registros reales), se para sin tocar
-- nada: se corrige con una migración nueva. Los vínculos de encargado y las invitaciones ganadas sin usar se borran con
-- sus tablas (se pueden rearmar: el historial de quién fue encargado queda en club_auditoria).
-- Con la 283 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10); este archivo no toca el ledger.
-- En STAGING, después de correrlo, la fila del ledger se saca a mano (solo staging):
--   delete from supabase_migrations.schema_migrations where version = '283';
begin;
do $guarda283r$
begin
  if to_regclass('public.club_invitacion_usos') is not null
     and (exists (select 1 from public.club_invitacion_usos) or exists (select 1 from public.club_negocio_beneficios)) then
    raise exception '283 rollback: hay usos de invitaciones o beneficios registrados: se para sin tocar nada';
  end if;
end
$guarda283r$;
drop function if exists public.club_portal_encargado(text);
drop function if exists public.club_invitacion_uso_deshacer(uuid, text);
drop function if exists public.club_invitacion_grupal_usar(uuid, uuid, integer, jsonb, uuid, text);
drop function if exists public.club_invitacion_codigo_generar(text);
drop function if exists public.club_invitacion_grupal_caja(uuid);
drop function if exists public.club_negocio_beneficio_anular(bigint, text);
drop function if exists public.club_negocio_beneficio_registrar(uuid, date, text, date);
drop function if exists public.club_negocios_top3(date, text);
drop function if exists public.club_negocio_aviso_encargado(uuid, text, date);
drop function if exists public.club_negocio_encargado_ficha(uuid, date);
drop function if exists public.club_negocio_encargado_quitar(uuid);
drop function if exists public.club_negocio_encargado_asignar(uuid, uuid);
drop function if exists public.club_negocio_encargado_candidatos(uuid, text);
drop function if exists public._club_equipo_ranking(uuid, date);
drop function if exists public._club_invitacion_max(uuid);
drop function if exists public._club_invitacion_estado(public.club_invitaciones_grupales);
drop function if exists public._club_invitaciones_materializar(uuid);
drop function if exists public._club_nombre_pila(text);
drop function if exists public._club_encargado_de(uuid);
drop function if exists public._club_equipo_tarjetas_mes(uuid, date);
drop table if exists public.club_negocio_beneficios;
drop table if exists public.club_invitacion_usos;
drop table if exists public.club_invitaciones_grupales;
drop table if exists public.club_miembro_negocios;
alter table public.club_config drop column if exists equipo_meta_tarjetas, drop column if exists invitacion_grupal_vence_dias,
  drop column if exists equipo_meta_desde;
commit;
