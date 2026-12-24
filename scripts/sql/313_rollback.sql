-- 313_rollback · vuelve fe_pago_exacta_confirmar a la 264 y fe_pago_exactas_unir a la 300, letra por letra, y saca lo interno de la 313.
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

-- ── fe_pago_exactas_unir (300) ──
create or replace function public.fe_pago_exactas_unir(p_local text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
set lock_timeout = '1s'
as $function$
declare
  c_candado constant bigint := hashtextextended('fe-exactas-solas', 300);
  v_conc  jsonb;
  v_soltar jsonb;
  v_unir  jsonb;
  v_unidas integer := 0;
  v_soltadas integer := 0;
  v_error text;
  v_n     integer;
  r       record;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Solo owner, contador y manager ven el cruce de compras' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 120);
  begin
    -- lo pesado (qué hacer) se calcula antes de tomar ninguna fila
    select jsonb_agg(x) into v_soltar from (select * from public._fe_exactas_por_soltar(p_local, v_conc) limit 100) x;
    if v_soltar is null then   -- si hay que soltar, las parejas van a cambiar: se unen en la próxima llamada
      select jsonb_agg(x) into v_unir from (select * from public._fe_exactas_por_unir(p_local, v_conc) limit 100) x;
    end if;
    if v_soltar is not null or v_unir is not null then
      -- una corrida a la vez; si hubo que esperar, lo leído ya es viejo: se vuelve a llamar
      if not pg_try_advisory_xact_lock(c_candado) then
        perform pg_advisory_xact_lock(c_candado);
        return jsonb_build_object('releer', true, 'unidas', 0, 'soltadas_ahora', 0);
      end if;
      -- cada fila tomada dura lo que tarda este bucle (no se relee el cruce). Nada espera a Caja: skip locked
      for r in select x.grupo, x.movimiento, x.motivo from jsonb_to_recordset(coalesce(v_soltar, '[]')) x(grupo bigint, movimiento uuid, motivo text) loop
        -- el candado de confirmar y deshacer (207, 264): si alguien está con ese pago, queda para la próxima
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-pago:' || r.movimiento::text, 207));
        perform 1 from public.fe_pago_grupos g where g.id = r.grupo and g.vigente for update skip locked;
        continue when not found;
        update public.fe_pago_grupos g set vigente = false, deshecho_en = now(), motivo_suelta = r.motivo where g.id = r.grupo;
        v_soltadas := v_soltadas + 1;
      end loop;
      for r in select x.* from jsonb_to_recordset(coalesce(v_unir, '[]')) x(movimiento uuid, comprobante uuid, location_id text, moneda text, monto numeric) loop
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-pago:' || r.movimiento::text, 207));
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-comp:' || r.comprobante::text, 264));
        -- lo mismo que toma la FK del insert, pero sin esperar: si Caja lo está borrando o cambiando, se saltea
        perform 1 from public.cash_movements m where m.id = r.movimiento for key share skip locked;
        continue when not found;
        begin
          -- con el candado puesto, todo de nuevo contra lo que hay AHORA (lo leído puede tener un segundo)
          insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota, origen)
          select m.id, c.id, m.location_id, null, 'app', 'La unió la app: pareja exacta 1 a 1 (mig 300)', 'exacta_auto'
            from public.cash_movements m
            join public.fe_comprobantes c on c.id = r.comprobante
            join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo and ep.supplier_id = m.supplier_id
           where m.id = r.movimiento and m.status is distinct from 'rechazado' and m.location_id = r.location_id
             and abs(case when r.moneda = 'USD' then m.amount_usd else m.amount_crc end) = r.monto
             and not exists (select 1 from public.fe_pago_grupos g where g.vigente and (g.cash_movement_id = m.id or g.comprobante_id = c.id))
             and not exists (select 1 from public.fe_exacta_no_sola n where n.comprobante_id = c.id);
          get diagnostics v_n = row_count;
          v_unidas := v_unidas + v_n;
        exception when unique_violation or foreign_key_violation then
          null;   -- otro la unió en este instante: queda como está
        end;
      end loop;
      if v_soltadas + v_unidas > 0 then
        return jsonb_build_object('releer', true, 'unidas', v_unidas, 'soltadas_ahora', v_soltadas);
      end if;
    end if;
  exception when others then
    -- la pantalla no se queda sin cruce ni sin avisos porque no se pudo escribir (se deshace lo de este bloque)
    v_error := sqlstate; v_unidas := 0; v_soltadas := 0;
    v_conc := public.fe_conciliacion(p_local, 120);
  end;
  return public._fe_pago_exactas_json(p_local, v_conc)
         || jsonb_build_object('cruce', v_conc, 'unidas', 0, 'soltadas_ahora', 0, 'error_unir', v_error);
end;
$function$;
comment on function public.fe_pago_exactas_unir(text) is
  'Mig 300. La que llaman Caja → Pendientes y el Cruce al abrir: si no hay nada que hacer, devuelve lo mismo que fe_pago_exactas con el cruce, más error_unir. Si hay, suelta las uniones de la app que dejaron de ser ciertas o une hasta 100 pagos con su factura exacta 1 a 1 (origen exacta_auto, sin persona) y devuelve { releer: true, unidas, soltadas_ahora }: hay que llamarla otra vez. No cambia ningún pago. Idempotente. Owner, contador y manager; escribe solo en locales asignados.';

drop function public._fe_exactas_proveedores_posibles(text);
drop function public._fe_conciliacion_proveedores(text, uuid[]);
drop function public._fe_conciliacion_de(text, integer, uuid[], uuid[]);

do $h$ begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_pago_exacta_confirmar(uuid)'::regprocedure) <> '26fe4cc0fe72043bdc8ac5c673e14ffa'
     or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_pago_exactas_unir(text)'::regprocedure) <> 'c3d34468ef416e652ec619d0a84eea3b' then
    raise exception '313_rollback: no quedaron como antes';
  end if;
end $h$;
commit;
