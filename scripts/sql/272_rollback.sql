-- 272 · Vuelta atrás de «la FE de un servicio marcado genera su transferencia pendiente».
-- Paso 1 (siempre): APAGA la generación (saca el trigger). Desde ahí ninguna FE nueva crea pendientes; los ya creados
-- quedan en Caja → Pendientes como cualquier transferencia pendiente (se pagan o se rechazan a mano). No toca cash_movements.
-- Paso 2 (solo si NUNCA se generó un pendiente real): saca tablas, funciones y vuelve el check de fe_pago_grupos al de la 264.
-- Con pendientes reales se para después del paso 1 (no se borra actividad real; se corrige con una migración nueva).
-- Con la 272 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
begin;
drop trigger if exists trg_fe_comprobante_genera_pendiente on public.fe_comprobantes;
do $rb272$
begin
  if to_regclass('public.caja_pendiente_fe') is not null
     and exists (select 1 from public.caja_pendiente_fe where cash_movement_id is not null) then
    raise notice '272 rollback: hay pendientes generados; queda APAGADA (sin trigger) y se conservan tablas y datos';
    return;
  end if;
  if exists (select 1 from public.fe_pago_grupos where origen = 'fe_servicio_272') then
    raise notice '272 rollback: hay grupos fe_servicio_272; queda APAGADA y se conserva el resto';
    return;
  end if;
  drop function if exists public._fe_comprobante_genera_pendiente();
  drop function if exists public._fe_pendiente_generar(uuid);
  drop function if exists public._fe_pendiente_a_revisar(uuid, text, uuid);
  drop function if exists public._fe_mes_texto(date);
  drop function if exists public._fe_pendiente_vence(date, text, text);
  drop function if exists public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text);
  drop table if exists public.caja_pendiente_fe;
  drop function if exists public._caja_pendiente_fe_borrado();
  drop table if exists public.proveedor_fe_pendiente_marca;
  alter table public.fe_pago_grupos drop constraint fe_pago_grupos_origen_chk;
  alter table public.fe_pago_grupos add constraint fe_pago_grupos_origen_chk
    check (origen is null or origen in ('candidato_211', 'exacta_264'));
end
$rb272$;
commit;
