-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 289 · Cuenta corriente fase 3: «⚠ REVISAR» en Pendientes cuando la factura de un      ║
-- ║       servicio se reclasifica o Hacienda la rechaza, y aviso de nota de débito         ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: docs/specs/SPEC-servicios-cuenta-corriente.md (fase 3: §2.5, §3.3, S05–S07, S12) y el «Backlog» del PASE-272.
-- El hueco: la 272 genera el pendiente de Caja de la FE de un servicio marcado. Si DESPUÉS la factura se reclasifica
-- (otra empresa, personal, otro local) o Hacienda la rechaza, el pendiente quedaba igual y quien paga no se enteraba.
-- Una nota de débito (ND) de un servicio marcado no generaba ni avisaba. Y re-marcar el proveedor desde la ficha (sin
-- elegir cuenta) perdía la cuenta de la marca anterior.
--
-- QUÉ HACE
--   1. proveedor_fe_pendiente_marcar (guarda md5 = la 272): marcar SIN cuenta conserva la cuenta de la marca anterior
--      (la última fila de ese proveedor con cuenta; si ya no es una cuenta de gasto hoja, queda sin cuenta como antes).
--      Lo demás, igual: solo owner, bitácora, «sin_cambio» si no cambia nada (con la cuenta efectiva).
--   2. _fe_pendiente_revisar_aviso(comprobante, aviso, motivo): la fila de caja_pendiente_fe de esa factura, si está
--      «generada» o «revisar», pasa a «revisar» con el motivo; y SU pendiente (el que creó la 272: cash_movement_id de
--      esa fila con su grupo fe_pago_grupos origen 'fe_servicio_272'), SOLO si sigue «pendiente», lleva el aviso
--      delante de la descripción, una sola vez. ÚNICA escritura a cash_movements de esta migración (excepción I5):
--      nunca monto, estado, fecha, cuenta ni otro movimiento (un pago cargado a mano, «ya_cargado», no se toca).
--   3. Disparador en fe_clasificaciones (AFTER INSERT: otra_empresa / personal / otro_local) → aviso «⚠ REVISAR: esta
--      factura se pasó a {otra empresa / personal / otro local}.».
--   4. Disparador en fe_respuestas (AFTER INSERT OR UPDATE OF mensaje, mensaje = 'rechazado') → aviso «⚠ REVISAR:
--      Hacienda rechazó esta factura. No pagar sin confirmar.».
--      3 y 4: un error NUNCA frena la reclasificación ni la ingesta de la respuesta (raise warning y, si se puede, la
--      fila queda «revisar» con el motivo del error).
--   5. ND de un servicio marcado (tipo nota_debito, lectura ok, emitida desde la marca y el corte, no excluida, cuenta
--      del receptor «pendiente» o sin reglas de la 275): UNA fila en caja_pendiente_fe en «revisar», SIN movimiento
--      (cash_movement_id null): sale en el aviso «⚠ Facturas de servicios sin pago» de Caja → Pendientes. Disparador
--      propio en fe_comprobantes solo para ND; un error queda «error» y se reintenta al releer (como la 272).
-- NO toca: _fe_pendiente_generar, _fe_pendiente_a_revisar, _caja_pendiente_fe_borrado, los disparadores de la 272/275,
-- fe_conciliacion, _fe_notas, _cc_* (235/276/277/286), cierres, turnos, sagrados. Sin tablas nuevas. Sin pg_net. No
-- crea movimientos. Al aplicarse no cambia ninguna fila (los disparadores actúan desde ahí).
-- I5: va en la lista blanca de supabase/i5_cash_movements.test.ts con la firma del PR.
-- Guarda (R13): 286 en el ledger y 289 no; md5 de proveedor_fe_pendiente_marcar (272), _fe_pendiente_generar (272) y
-- _fe_comprobante_genera_pendiente (275); el check de estados de caja_pendiente_fe; nada de la 289 existe.
-- Vuelta atrás: scripts/sql/289_rollback.sql. Pruebas: scripts/sql/289_pruebas.py. PASE: docs/pases/PASE-289-cc-revisar-pendientes.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda289$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '289') then
    raise exception '289: la 289 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '286') then
    raise exception '289: falta la 286 en el ledger: se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)'))
     is distinct from '9ab5ff91bdc0184f5ef6c097ee077089' then
    raise exception '289: proveedor_fe_pendiente_marcar no es la de la 272 (md5): se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._fe_pendiente_generar(uuid)'))
     is distinct from 'aca1c86ca72af98c2069471e446bf9c9' then
    raise exception '289: _fe_pendiente_generar no es la de la 272 (md5): se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._fe_comprobante_genera_pendiente()'))
     is distinct from '5434675660a0efedea724e6b5526814b' then
    raise exception '289: _fe_comprobante_genera_pendiente no es la de la 275 (md5): se para sin tocar nada';
  end if;
  if (select pg_get_constraintdef(c.oid) from pg_constraint c
       where c.conrelid = 'public.caja_pendiente_fe'::regclass and c.conname = 'caja_pendiente_fe_estado_check')
     is distinct from 'CHECK ((estado = ANY (ARRAY[''generada''::text, ''revisar''::text, ''ya_cargado''::text, ''error''::text, ''borrado''::text])))' then
    raise exception '289: caja_pendiente_fe_estado_check no es el de la 272: se para sin tocar nada';
  end if;
  if to_regprocedure('public._fe_cuenta_destino(uuid)') is null or to_regclass('public.fe_respuestas') is null then
    raise exception '289: falta algo de la 199/275: se para sin tocar nada';
  end if;
  if to_regprocedure('public._fe_pendiente_revisar_aviso(uuid,text,text)') is not null
     or to_regprocedure('public._fe_clasificacion_pendiente_revisar()') is not null
     or to_regprocedure('public._fe_respuesta_pendiente_revisar()') is not null
     or to_regprocedure('public._fe_nd_servicio_aviso(uuid)') is not null
     or to_regprocedure('public._fe_comprobante_nd_servicio()') is not null then
    raise exception '289: ya existen funciones de la 289: se para sin tocar nada';
  end if;
end
$guarda289$;

-- ── 1. Marcar sin cuenta conserva la de la marca anterior ─────────────────────────────────────────────────────────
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
  v_cta  text;
  v_cons boolean := false;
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
  v_cta := p_account_id;
  -- 289: marcar SIN cuenta (la ficha no la pide) conserva la de la marca anterior; si ya no es válida, queda sin cuenta
  if p_activo and v_cta is null then
    select m.account_id into v_cta from public.proveedor_fe_pendiente_marca m
     where m.supplier_id = p_supplier and m.account_id is not null
     order by m.id desc limit 1;
    if v_cta is not null and not exists (select 1 from public.finance_accounts f
                                          where f.id = v_cta and f.is_leaf and f.section = 'expenses') then
      v_cta := null;
    end if;
    v_cons := v_cta is not null;
  end if;
  select * into v_ant from public.proveedor_fe_pendiente_marca m where m.supplier_id = p_supplier and m.vigente;
  if found and v_ant.activo = p_activo and (not p_activo or v_ant.account_id is not distinct from v_cta) then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', p_activo, 'desde', v_ant.desde, 'account_id', v_ant.account_id);
  end if;
  if not found and not p_activo then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', false, 'desde', null);
  end if;
  update public.proveedor_fe_pendiente_marca m set vigente = false, reemplazada_en = now()
   where m.supplier_id = p_supplier and m.vigente;
  insert into public.proveedor_fe_pendiente_marca (supplier_id, activo, por, rol, nota, account_id)
  values (p_supplier, p_activo, v_uid, v_rol, nullif(btrim(left(p_nota, 500)), ''), case when p_activo then v_cta end)
  returning id, desde into v_id, v_desde;
  insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
  values (p_supplier, v_s.name, 'cambio', 'fe_genera_pendiente',
          case when v_ant.id is not null and v_ant.activo then 'si' || coalesce(' · ' || v_ant.account_id, '') else 'no' end,
          case when p_activo then 'si' || coalesce(' · ' || v_cta, '') else 'no' end, v_uid, v_rol);
  return jsonb_build_object('resultado', case when p_activo then 'marcado' else 'desmarcado' end, 'activo', p_activo,
                            'desde', v_desde, 'id', v_id, 'account_id', case when p_activo then v_cta end,
                            'cuenta_conservada', v_cons);
end;
$function$;
revoke all on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) to authenticated;
comment on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) is
  'Mig 272 + 289. Pone (activo true) o saca la marca «Factura solo electrónica: genera su pendiente» de un proveedor. Solo owner. Sin cuenta, conserva la de la marca anterior (289). Deja la fila vieja como no vigente y una línea en suppliers_bitacora (columna fe_genera_pendiente).';

-- ── 2. El aviso en SU pendiente (única escritura a cash_movements: excepción I5) ──────────────────────────────────
create function public._fe_pendiente_revisar_aviso(p_comprobante uuid, p_aviso text, p_motivo text)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_mov uuid;
  v_n   integer;
begin
  if p_comprobante is null or nullif(btrim(p_aviso), '') is null then
    return 'sin_datos';
  end if;
  update public.caja_pendiente_fe p
     set estado = 'revisar', motivo = left(coalesce(p_motivo, p_aviso), 500), actualizado_en = now()
   where p.comprobante_id = p_comprobante and p.estado in ('generada', 'revisar')
  returning p.cash_movement_id into v_mov;
  if not found then
    return 'sin_pendiente';
  end if;
  if v_mov is null then
    return 'fila_sin_movimiento';
  end if;
  -- solo el pendiente que creó la 272 para ESTA factura, solo si sigue pendiente, una sola vez; nada más que la descripción
  update public.cash_movements m
     set description = p_aviso || ' · ' || coalesce(m.description, '')
   where m.id = v_mov and m.status = 'pendiente'
     and position(p_aviso in coalesce(m.description, '')) = 0
     and exists (select 1 from public.fe_pago_grupos g
                  where g.cash_movement_id = m.id and g.comprobante_id = p_comprobante and g.origen = 'fe_servicio_272');
  get diagnostics v_n = row_count;
  return case when v_n = 1 then 'avisado' else 'fila_revisar' end;
end;
$function$;
revoke all on function public._fe_pendiente_revisar_aviso(uuid, text, text) from public, anon, authenticated;
comment on function public._fe_pendiente_revisar_aviso(uuid, text, text) is
  'Mig 289. Interna. La fila de caja_pendiente_fe de la factura (generada o revisar) pasa a revisar con el motivo; el pendiente que creó la 272 (grupo fe_servicio_272), solo si sigue pendiente, lleva el aviso delante de la descripción una sola vez. Nunca cambia monto, estado, fecha ni cuenta, ni otro movimiento (excepción I5 firmada).';

-- ── 3. Reclasificación (otra empresa / personal / otro local) ─────────────────────────────────────────────────────
create function public._fe_clasificacion_pendiente_revisar()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_que text := case new.clase when 'otra_empresa' then 'otra empresa' when 'personal' then 'personal'
                               when 'otro_local' then 'otro local' end;
begin
  if v_que is null or not new.vigente then
    return null;
  end if;
  begin
    perform public._fe_pendiente_revisar_aviso(new.comprobante_id,
      '⚠ REVISAR: esta factura se pasó a ' || v_que || '.',
      'la factura se pasó a ' || v_que || ' (' || to_char(now() at time zone 'America/Costa_Rica', 'YYYY-MM-DD HH24:MI')
      || '): no pagar sin revisar');
  exception when others then
    raise warning '289: la reclasificación de la FE % no pudo avisar en su pendiente (%: %)', new.comprobante_id, sqlstate, sqlerrm;
    begin
      update public.caja_pendiente_fe p
         set estado = 'revisar', motivo = left('la factura se pasó a ' || v_que || '; el aviso falló (' || sqlstate || ')', 500),
             actualizado_en = now()
       where p.comprobante_id = new.comprobante_id and p.estado in ('generada', 'revisar');
    exception when others then
      raise warning '289: tampoco se pudo anotar el error de la FE %', new.comprobante_id;
    end;
  end;
  return null;
end;
$function$;
revoke all on function public._fe_clasificacion_pendiente_revisar() from public, anon, authenticated;
create trigger trg_fe_clasificacion_pendiente_revisar
  after insert on public.fe_clasificaciones
  for each row when (new.vigente and new.clase in ('otra_empresa', 'personal', 'otro_local'))
  execute function public._fe_clasificacion_pendiente_revisar();

-- ── 4. Rechazo de Hacienda ────────────────────────────────────────────────────────────────────────────────────────
create function public._fe_respuesta_pendiente_revisar()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_id uuid;
begin
  begin
    select k.id into v_id from public.fe_comprobantes k where k.clave = new.clave;
    if v_id is not null then
      perform public._fe_pendiente_revisar_aviso(v_id,
        '⚠ REVISAR: Hacienda rechazó esta factura. No pagar sin confirmar.',
        'Hacienda rechazó esta factura (' || to_char(now() at time zone 'America/Costa_Rica', 'YYYY-MM-DD HH24:MI')
        || '): no pagar sin confirmar');
    end if;
  exception when others then
    raise warning '289: el rechazo de Hacienda de % no pudo avisar en su pendiente (%: %)', new.clave, sqlstate, sqlerrm;
    begin
      update public.caja_pendiente_fe p
         set estado = 'revisar', motivo = left('Hacienda rechazó esta factura; el aviso falló (' || sqlstate || ')', 500),
             actualizado_en = now()
       where p.clave = new.clave and p.estado in ('generada', 'revisar');
    exception when others then
      raise warning '289: tampoco se pudo anotar el error de %', new.clave;
    end;
  end;
  return null;
end;
$function$;
revoke all on function public._fe_respuesta_pendiente_revisar() from public, anon, authenticated;
create trigger trg_fe_respuesta_pendiente_revisar
  after insert or update of mensaje on public.fe_respuestas
  for each row when (new.mensaje = 'rechazado')
  execute function public._fe_respuesta_pendiente_revisar();

-- ── 5. Nota de débito de un servicio marcado: aviso sin movimiento ────────────────────────────────────────────────
create function public._fe_nd_servicio_aviso(p_comprobante uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  c       public.fe_comprobantes%rowtype;
  v_sup   public.suppliers%rowtype;
  v_marca public.proveedor_fe_pendiente_marca%rowtype;
  v_clase text;
  v_loc   text;
  v_emi   date;
  v_ref   text;
begin
  select * into c from public.fe_comprobantes k where k.id = p_comprobante;
  if not found or c.tipo is distinct from 'nota_debito' then
    return jsonb_build_object('resultado', 'no_aplica');
  end if;
  if c.estado_parseo <> 'ok' or c.fecha_emision is null or c.location_id is null or coalesce(c.total_comprobante, 0) <= 0 then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', 'lectura');
  end if;
  select s.* into v_sup from public.fe_emisor_proveedor ep join public.suppliers s on s.id = ep.supplier_id
   where ep.cedula = c.emisor_cedula and ep.activo;
  if not found then
    return jsonb_build_object('resultado', 'sin_proveedor');
  end if;
  select * into v_marca from public.proveedor_fe_pendiente_marca m where m.supplier_id = v_sup.id and m.vigente and m.activo;
  if not found then
    return jsonb_build_object('resultado', 'sin_marca');
  end if;
  if c.fecha_emision < v_marca.desde or c.fecha_emision < public.fe_corte_historico() then
    return jsonb_build_object('resultado', 'antes_de_la_marca');
  end if;
  -- 275: con reglas por cuenta del receptor, solo la cuenta «pendiente» avisa
  if coalesce(public._fe_cuenta_destino(c.id) ->> 'destino', 'pendiente') <> 'pendiente' then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', 'cuenta_receptor');
  end if;
  select k.clase, case when k.clase = 'otro_local' then k.location_destino end into v_clase, v_loc
    from public.fe_clasificaciones k where k.comprobante_id = c.id and k.vigente;
  if v_clase in ('otra_empresa', 'personal')
     or exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado') then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', coalesce(v_clase, 'rechazada_hacienda'));
  end if;
  if c.moneda not in ('CRC', 'USD') then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', 'moneda ' || c.moneda);
  end if;
  v_loc := coalesce(v_loc, c.location_id);
  v_emi := (c.fecha_emision at time zone 'America/Costa_Rica')::date;
  select coalesce(nullif(btrim(f.consecutivo), ''), right(f.clave, 10)) into v_ref
    from public.fe_comprobantes f
   where f.emisor_cedula = c.emisor_cedula and nullif(btrim(c.ref_clave), '') is not null
     and (f.clave = btrim(c.ref_clave) or f.consecutivo = btrim(c.ref_clave))
   order by f.recibido_en desc nulls last, f.id limit 1;
  perform pg_advisory_xact_lock(hashtextextended('fe-pend:' || c.clave, 272));
  insert into public.caja_pendiente_fe as p (comprobante_id, clave, cash_movement_id, supplier_id, location_id, moneda, monto,
                                             vence, vence_origen, mes_facturado, estado, motivo, marca_id, consecutivo, account_id)
  values (c.id, c.clave, null, v_sup.id, v_loc, c.moneda, c.total_comprobante, null, null, public._fe_mes_texto(v_emi), 'revisar',
          left('nota de débito de un servicio' || coalesce(' (de la factura ' || v_ref || ')', '') || ', ' || c.moneda || ' '
               || c.total_comprobante::text || ': no tiene pendiente en Caja; si hay que pagarla, cargala a mano', 500),
          v_marca.id, c.consecutivo, v_marca.account_id)
  on conflict (clave) do update set estado = excluded.estado, motivo = excluded.motivo, supplier_id = excluded.supplier_id,
       location_id = excluded.location_id, moneda = excluded.moneda, monto = excluded.monto,
       mes_facturado = excluded.mes_facturado, marca_id = excluded.marca_id, consecutivo = excluded.consecutivo,
       account_id = excluded.account_id, actualizado_en = now()
    where p.estado = 'error';
  return jsonb_build_object('resultado', 'aviso_nd', 'local', v_loc);
end;
$function$;
revoke all on function public._fe_nd_servicio_aviso(uuid) from public, anon, authenticated;
comment on function public._fe_nd_servicio_aviso(uuid) is
  'Mig 289. Interna (disparador de fe_comprobantes, solo ND). ND leída de un servicio marcado, emitida desde la marca y el corte, no excluida: UNA fila en caja_pendiente_fe en revisar SIN movimiento (aviso «Facturas de servicios sin pago» de Pendientes). Idempotente por clave; no escribe cash_movements.';

create function public._fe_comprobante_nd_servicio()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  begin
    perform public._fe_nd_servicio_aviso(new.id);
  exception when others then
    raise warning '289: la ND % no pudo avisar (%: %): queda «error» y se reintenta al releerla', new.id, sqlstate, sqlerrm;
    begin
      insert into public.caja_pendiente_fe as p (comprobante_id, clave, estado, motivo)
      values (new.id, new.clave, 'error', left(sqlstate || ': ' || sqlerrm, 500))
      on conflict (clave) do update set estado = 'error', motivo = excluded.motivo, actualizado_en = now()
        where p.estado = 'error';
    exception when others then
      raise warning '289: tampoco se pudo anotar el error de la ND %', new.id;
    end;
  end;
  return null;
end;
$function$;
revoke all on function public._fe_comprobante_nd_servicio() from public, anon, authenticated;
create trigger trg_fe_comprobante_nd_servicio
  after insert or update of estado_parseo, fecha_emision, tipo, location_id, total_comprobante on public.fe_comprobantes
  for each row when (new.tipo = 'nota_debito')
  execute function public._fe_comprobante_nd_servicio();

-- ── 6. Huella ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella289$
begin
  if to_regprocedure('public._fe_pendiente_revisar_aviso(uuid,text,text)') is null
     or to_regprocedure('public._fe_nd_servicio_aviso(uuid)') is null
     or (select count(*) from pg_trigger t where not t.tgisinternal and t.tgname in
          ('trg_fe_clasificacion_pendiente_revisar', 'trg_fe_respuesta_pendiente_revisar', 'trg_fe_comprobante_nd_servicio')) <> 3
     or has_function_privilege('authenticated', 'public._fe_pendiente_revisar_aviso(uuid,text,text)', 'execute')
     or has_function_privilege('anon', 'public._fe_pendiente_revisar_aviso(uuid,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public._fe_nd_servicio_aviso(uuid)', 'execute')
     or has_function_privilege('anon', 'public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)', 'execute') then
    raise exception '289: no quedó como se esperaba';
  end if;
end
$huella289$;

commit;
