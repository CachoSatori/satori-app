-- 225_rollback · vuelta atrás de la mig 225 (registro de saldos a favor de NC electrónicas). UNA transacción.
-- Saca las funciones, los triggers, la bitácora y las columnas nuevas de supplier_credits. Los créditos que se abrieron
-- desde el cruce QUEDAN como créditos comunes de Caja (origin «nota_credito», con su motivo y referencia «NC …»): su
-- saldo y lo aplicado siguen igual (053). Lo que se pierde es el vínculo con la nota, el local y el cierre: por eso,
-- si hay datos, primero se exportan (fuera del repo) y se marca `set satori.rollback_225_exportado = 'si'`:
--   begin read only;
--   select jsonb_build_object('creditos', (select coalesce(jsonb_agg(s order by s.created_at), '[]') from public.supplier_credits s where s.fe_nota_id is not null),
--                             'bitacora', (select coalesce(jsonb_agg(b order by b.en), '[]') from public.fe_saldo_bitacora b))::text;
--   rollback;
-- Un crédito CERRADO (descontado / devolvió / deshecho) sin columnas de cierre volvería a valer su saldo: antes de sacar
-- las columnas, su monto se baja a lo que ya se aplicó (saldo 0, como estaba). Queda en la exportación.
-- El .sql de la 225 no se borra del repo si ya está en el ledger (regla 10).
begin;
do $rb225$
begin
  if to_regclass('public.fe_saldo_bitacora') is null then
    raise exception '225 rollback: la 225 no está aplicada: no hay nada que deshacer';
  end if;
  if (exists (select 1 from public.fe_saldo_bitacora) or exists (select 1 from public.supplier_credits where fe_nota_id is not null))
     and coalesce(current_setting('satori.rollback_225_exportado', true), '') <> 'si' then
    raise exception '225 rollback: hay saldos o bitácora: exportalos primero (ver el encabezado) y marcá satori.rollback_225_exportado';
  end if;
end
$rb225$;
drop function public.fe_saldo_reabrir(uuid, text);
drop function public.fe_saldo_cerrar(uuid, text, text);
drop function public.fe_saldo_abrir(uuid, uuid, text);
drop function public.fe_saldos_registro(text);
drop function public._fe_saldos_detectar(text);
drop function public._caja_fecha_pago(uuid);
drop trigger trg_credito_fe_no_borrar on public.supplier_credits;
drop function public._credito_fe_no_borrar();
drop trigger trg_credito_aplicar_guarda on public.credit_applications;
drop function public._credito_aplicar_guarda();
drop table public.fe_saldo_bitacora;
drop function public._fe_saldo_bitacora_inmutable();
drop index public.supplier_credits_location_idx;
drop index public.supplier_credits_fe_nota_un;
alter table public.supplier_credits
  drop constraint supplier_credits_cerrado_chk,
  drop constraint supplier_credits_fe_chk;
-- los cerrados quedan con saldo 0 como créditos comunes (monto = lo aplicado)
update public.supplier_credits s
   set amount_crc = coalesce((select sum(a.amount_applied) from public.credit_applications a where a.credit_id = s.id and not a.reversed), 0)
 where s.cerrado_en is not null;
alter table public.supplier_credits
  drop column cerrado_nota,
  drop column cerrado_motivo,
  drop column cerrado_por,
  drop column cerrado_en,
  drop column fe_rol,
  drop column fe_pago_en,
  drop column fe_pago_movimiento_id,
  drop column fe_origen,
  drop column fe_factura_id,
  drop column fe_nota_id,
  drop column location_id;
commit;
