-- Vuelta atrás de la 318. Las correcciones ya hechas (propinas, montos y ajustes en Caja) QUEDAN: son plata que se movió.
-- El rastro no se borra si tiene filas: queda la tabla, sin acceso desde la app. Sin filas, sale todo.
-- OJO: sin estas funciones, un turno que quede sin pago vuelve entero a «Propinas por pagar», aunque ya tenga ajustes.
-- En prod va como migración NUEVA (regla 10). En el mismo momento va el PR que vuelve la app al commit anterior (la pantalla nueva llama a estas funciones).
begin;
drop function if exists public.propina_turno_corregir(uuid, uuid, text, jsonb, uuid[], jsonb, text, text, boolean);
drop function if exists public.propina_correccion_previa(uuid);
drop function if exists public.propina_correcciones_por_ver();
drop function if exists public.propina_correccion_vista(uuid);
drop function if exists public._propina_correccion_permiso(uuid);
drop function if exists public._propina_correccion_caja(text);
drop function if exists public.propina_ajustes_desde(date);
drop function if exists public._propina_correccion_estado(uuid);
drop function if exists public._propina_ajustes(uuid);
do $r318$
begin
  if to_regclass('public.propina_correcciones') is null then return; end if;
  if exists (select 1 from public.propina_correcciones) then
    revoke all on table public.propina_correcciones, public.propina_correcciones_vistas from public, anon, authenticated;
    drop policy if exists propina_correcciones_lee on public.propina_correcciones;
    raise notice '318: el rastro tiene filas: queda guardado, sin acceso desde la app';
  else
    drop table public.propina_correcciones_vistas;
    drop table public.propina_correcciones;
    drop function public._propina_correcciones_inmutable();
  end if;
end $r318$;
commit;
