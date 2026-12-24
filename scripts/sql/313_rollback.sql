-- 313_rollback · vuelve fe_pago_exacta_confirmar a la 264, letra por letra, y saca lo interno de la 313.
-- No hay datos que deshacer: las uniones hechas con la 313 son iguales a las de antes. En prod entra como migración nueva (regla 10).
begin;
do $g$ begin
  if to_regprocedure('public._fe_conciliacion_proveedores(text,uuid[])') is null then
    raise exception '313_rollback: la 313 no está: se para sin tocar nada';
  end if;
end $g$;

-- ── fe_pago_exacta_confirmar (264) ──
create or replace function public.fe_pago_exacta_confirmar(p_movimiento uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_m   public.cash_movements%rowtype;
  v_par record;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager confirman el cruce de un pago' using errcode = '42501';
  end if;
  if p_movimiento is null then
    raise exception 'fe_pago_exacta_confirmar: falta el pago' using errcode = '22023';
  end if;
  -- mismo candado que fe_pago_grupo_confirmar (207) y fe_servicio_pago_decidir (211)
  perform pg_advisory_xact_lock(hashtextextended('fe-pago:' || p_movimiento::text, 207));
  select m.* into v_m from public.cash_movements m where m.id = p_movimiento;
  if not found then
    raise exception 'fe_pago_exacta_confirmar: no existe ese pago' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_m.location_id) then
    raise exception 'Ese pago no es de tu local' using errcode = '42501';
  end if;
  select * into v_par from public._fe_pago_exactas(v_m.location_id) x where x.movimiento = p_movimiento and x.tipo = 'exacta';
  if not found then
    raise exception 'Ese pago ya no tiene una factura electrónica exacta (ya se unió, cambió, hay otro pago igual o hay que revisarlo a mano)' using errcode = '22023';
  end if;
  -- la FE no puede quedar en dos pagos (dos confirmaciones a la vez de pagos distintos)
  perform pg_advisory_xact_lock(hashtextextended('fe-comp:' || v_par.comprobante::text, 264));
  if exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = v_par.comprobante) then
    raise exception 'Esa factura ya está en otro pago' using errcode = '22023';
  end if;
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota, origen)
  values (p_movimiento, v_par.comprobante, v_m.location_id, v_uid, v_rol, 'Pareja exacta 1 a 1 (mig 264)', 'exacta_264');
  return jsonb_build_object('resultado', 'confirmado', 'n', 1, 'comprobante', v_par.comprobante,
                            'suma', v_par.esperado, 'diferencia', v_par.monto - v_par.esperado);
end;
$function$;
comment on function public.fe_pago_exacta_confirmar(uuid) is
  'Mig 264. Une el pago con SU pareja exacta 1 a 1 (la de _fe_pago_exactas, recalculada adentro): una fila de fe_pago_grupos con origen exacta_264. No cambia el pago (ni monto ni estado). Se deshace con fe_pago_grupo_deshacer. Owner, contador y manager de su local.';

drop function public._fe_conciliacion_proveedores(text, uuid[]);
drop function public._fe_conciliacion_de(text, integer, uuid[], uuid[]);

do $h$ begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_pago_exacta_confirmar(uuid)'::regprocedure) <> '26fe4cc0fe72043bdc8ac5c673e14ffa' then
    raise exception '313_rollback: no quedó como antes';
  end if;
end $h$;
commit;
