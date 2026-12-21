-- 289_rollback · vuelta atrás de la mig 289: saca los 3 disparadores y las 4 funciones nuevas y repone
-- proveedor_fe_pendiente_marcar EXACTA de la 272 (md5 en la huella). Una transacción. NO borra datos: las filas de ND en
-- caja_pendiente_fe («revisar», sin movimiento) y los «⚠ REVISAR» ya antepuestos quedan (son avisos; el pendiente se paga
-- o se rechaza en Caja). Si la 289 ya está en el ledger de prod, se aplica como migración nueva y el .sql de la 289 se
-- queda en main (regla 10).

begin;

do $guarda289r$
begin
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)'))
     is distinct from '2c6d9ddae45c65a9cfb334075cb06022' then
    raise exception '289r: proveedor_fe_pendiente_marcar no es la de la 289 (md5): se para sin tocar nada';
  end if;
end
$guarda289r$;

drop trigger if exists trg_fe_clasificacion_pendiente_revisar on public.fe_clasificaciones;
drop trigger if exists trg_fe_respuesta_pendiente_revisar on public.fe_respuestas;
drop trigger if exists trg_fe_comprobante_nd_servicio on public.fe_comprobantes;
drop function if exists public._fe_clasificacion_pendiente_revisar();
drop function if exists public._fe_respuesta_pendiente_revisar();
drop function if exists public._fe_comprobante_nd_servicio();
drop function if exists public._fe_nd_servicio_aviso(uuid);
drop function if exists public._fe_pendiente_revisar_aviso(uuid, text, text);

create or replace function public.proveedor_fe_pendiente_marcar(p_supplier uuid, p_activo boolean, p_nota text default null,
                                                     p_account_id text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := (select public.get_my_role())::text;
  v_s    public.suppliers%rowtype;
  v_ant  public.proveedor_fe_pendiente_marca%rowtype;
  v_id   bigint;
  v_desde timestamptz;
begin
  if v_uid is null or v_rol is distinct from 'owner' then
    raise exception 'SOLO_DUENO: la marca «factura solo electrónica» la pone o la saca el dueño' using errcode = '42501';
  end if;
  if p_supplier is null or p_activo is null then
    raise exception 'proveedor_fe_pendiente_marcar: faltan datos' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-marca:' || p_supplier::text, 272));
  select * into v_s from public.suppliers s where s.id = p_supplier;
  if not found then
    raise exception 'No existe ese proveedor' using errcode = '22023';
  end if;
  if p_activo and (not v_s.is_active or v_s.fusionado_en is not null) then
    raise exception 'PROVEEDOR_INACTIVO: ese proveedor está dado de baja o unido a otro' using errcode = '22023';
  end if;
  -- la cuenta: de gasto, nunca de costo de ventas (agua, internet y alquileres no van a Food Cost)
  if p_account_id is not null and not exists (select 1 from public.finance_accounts f
                                               where f.id = p_account_id and f.is_leaf and f.section = 'expenses') then
    raise exception 'CUENTA_INVALIDA: elegí una cuenta de gasto (no de costo de ventas)' using errcode = '22023';
  end if;
  select * into v_ant from public.proveedor_fe_pendiente_marca m where m.supplier_id = p_supplier and m.vigente;
  if found and v_ant.activo = p_activo and v_ant.account_id is not distinct from p_account_id then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', p_activo, 'desde', v_ant.desde);
  end if;
  if not found and not p_activo then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', false, 'desde', null);
  end if;
  update public.proveedor_fe_pendiente_marca m set vigente = false, reemplazada_en = now()
   where m.supplier_id = p_supplier and m.vigente;
  insert into public.proveedor_fe_pendiente_marca (supplier_id, activo, por, rol, nota, account_id)
  values (p_supplier, p_activo, v_uid, v_rol, nullif(btrim(left(p_nota, 500)), ''), case when p_activo then p_account_id end)
  returning id, desde into v_id, v_desde;
  insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
  values (p_supplier, v_s.name, 'cambio', 'fe_genera_pendiente',
          case when v_ant.id is not null and v_ant.activo then 'si' || coalesce(' · ' || v_ant.account_id, '') else 'no' end,
          case when p_activo then 'si' || coalesce(' · ' || p_account_id, '') else 'no' end, v_uid, v_rol);
  return jsonb_build_object('resultado', case when p_activo then 'marcado' else 'desmarcado' end, 'activo', p_activo,
                            'desde', v_desde, 'id', v_id, 'account_id', case when p_activo then p_account_id end);
end;
$function$;
revoke all on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) to authenticated;
comment on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) is
  'Mig 272. Pone (activo true) o saca la marca «Factura solo electrónica: genera su pendiente» de un proveedor. Solo owner. Deja la fila vieja como no vigente y una línea en suppliers_bitacora (columna fe_genera_pendiente). Las FE emitidas desde ese momento generan su pendiente.';

do $huella289r$
begin
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)'))
     is distinct from '9ab5ff91bdc0184f5ef6c097ee077089'
     or to_regprocedure('public._fe_pendiente_revisar_aviso(uuid,text,text)') is not null
     or exists (select 1 from pg_trigger t where t.tgname in ('trg_fe_clasificacion_pendiente_revisar',
                'trg_fe_respuesta_pendiente_revisar', 'trg_fe_comprobante_nd_servicio')) then
    raise exception '289r: no quedó como la 286';
  end if;
end
$huella289r$;

commit;
