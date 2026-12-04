-- Vuelta atrás de la mig 224 (inv_producto_reasignar). Orden inverso. NO deshace las reasignaciones hechas: las reglas
-- que se pasaron siguen apuntando al destino (son reglas comunes de la 208, consistentes sin la 224). Para devolver
-- una, ANTES de esto: inv_producto_reasignacion_deshacer(id, nota) como owner o contador.
-- La bitácora son decisiones de una persona: si tiene filas, se exporta antes (select * … to csv) y se marca
-- `set local satori.rollback_224_exportado = 'si';` en la misma transacción; si no, frena sin tocar nada.
-- Acompaña un PR que saca supabase/migrations/224_inv_producto_reasignar.sql de main (si no, Branching la reaplica);
-- si la 224 ya está en el ledger de prod, el .sql NO se borra (regla 10): se corrige con migración nueva.
begin;
do $rb224$
begin
  if to_regclass('public.inv_producto_reasignacion') is null then
    raise exception '224_rollback: la 224 no está en esta base: no hay nada que deshacer';
  end if;
  if exists (select 1 from public.inv_producto_reasignacion)
     and coalesce(current_setting('satori.rollback_224_exportado', true), '') <> 'si' then
    raise exception '224_rollback: la bitácora tiene filas: exportala y marcá satori.rollback_224_exportado = si';
  end if;
end
$rb224$;
drop trigger trg_inv_regla_a_activo_upd on public.inv_linea_producto;
drop trigger trg_inv_regla_a_activo_ins on public.inv_linea_producto;
drop function public._inv_regla_a_activo();
drop function public.inv_producto_reasignacion_deshacer(uuid, text);
drop function public.inv_producto_reasignar(uuid, uuid, boolean, text, boolean);
drop function public._inv_reasignar_contenido(public.inv_productos);
drop table public.inv_producto_reasignacion;
drop function public._inv_producto_reasignacion_inmutable();
commit;
