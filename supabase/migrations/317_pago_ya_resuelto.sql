-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 317 · La base no reabre ni descuenta un pago que ya se resolvió                        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ PLATA: lleva la firma del dueño antes del merge, y la excepción I5 (redefine funciones que ya escribían cash_movements).
--
-- Causa (verificación del #669): tres funciones bloquean el pago pero no miran cómo está.
--   · apply_supplier_credit: un pago RECHAZADO pasaba a aprobado, y uno ya PAGADO consumía el saldo a favor.
--   · reemplazar_pago_caja: editar en Caja Diaria una transferencia ya PAGADA la dejaba otra vez pendiente, sin el sello del correo.
--   · terminar_reemplazo_pago («Terminar el cambio»): si al viejo lo pagaban en el medio, BORRABA el pagado y dejaba el nuevo pendiente.
-- Qué cambia, sobre la definición viva (la huella se comprueba) y nada más:
--   · las tres rechazan (SA317, con el motivo) si el pago ya no está pendiente. Al editar y al terminar, solo transferencias y
--     rechazados: un pago en efectivo nace pagado y se corrige como siempre;
--   · un saldo a favor PARCIAL también toca la fila del pago (mismo estado), para que cambie su updated_at.
-- Qué NO cambia: roles, permisos, firmas, montos, el reintento de la misma operación ni el borrado. Sin tablas ni datos. Sin pg_net.
-- Vuelta atrás: scripts/sql/317_rollback.sql. Pruebas: scripts/sql/317_pruebas.py y 317_concurrencia.sh.

begin;

do $guarda317$
declare
  v_a text := (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.apply_supplier_credit(uuid,uuid,numeric,uuid)'));
  v_r text := (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.reemplazar_pago_caja(uuid,jsonb,text,text)'));
  v_t text := (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.terminar_reemplazo_pago(uuid,uuid,text,text)'));
begin
  if v_a = '45e7' || 'ffed0a822dbb30fda14ee0807912' and v_r = '253f' || '53893e6caee3d090e4ab8fb0d297' and v_t = '22c3' || '51f63f23ebfaa0528b804144ebc8' then
    raise exception '317: ya está aplicada: se para sin tocar nada';
  end if;
  if v_a is distinct from '4ffd' || '10ab7f8f162ebb219cc10ec8bc88' or v_r is distinct from '605f' || '6ccf4500e8f13370fc22d90577ea'
     or v_t is distinct from '57e2' || '7d0327e385566da787375b7f67e9' then
    raise exception '317: las funciones no son las esperadas (apply_supplier_credit %, reemplazar_pago_caja %, terminar_reemplazo_pago %): se para sin tocar nada', v_a, v_r, v_t;
  end if;
end $guarda317$;

create or replace function public.apply_supplier_credit(p_credit_id uuid, p_movement_id uuid, p_amount numeric, p_client_op_id uuid)
returns uuid language plpgsql security definer set search_path = public as $function$
declare
  v_credit         public.supplier_credits%rowtype;
  v_movement       public.cash_movements%rowtype;
  v_saldo_credito  numeric(12,2);
  v_saldo_residual numeric(12,2);
  v_max            numeric(12,2);
  v_existing       uuid;
  v_app_id         uuid;
begin
  -- Auth: aplicar crédito es acción de PLATA → owner/manager.
  if get_my_role() is null or get_my_role() not in ('owner','manager') then
    raise exception 'No autorizado para aplicar créditos';
  end if;
  if p_client_op_id is null then
    raise exception 'client_op_id es obligatorio (idempotencia)';
  end if;

  -- Idempotencia (fast-path): si ya existe una aplicación con ese client_op_id, devolverla sin re-aplicar.
  select id into v_existing from public.credit_applications where client_op_id = p_client_op_id;
  if v_existing is not null then
    return v_existing;
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'El monto a aplicar debe ser > 0';
  end if;

  -- Lock del crédito y de la factura (evita carreras de doble aplicación sobre el mismo saldo).
  select * into v_credit   from public.supplier_credits where id = p_credit_id   for update;
  if not found then raise exception 'Crédito no encontrado'; end if;
  select * into v_movement from public.cash_movements   where id = p_movement_id for update;
  if not found then raise exception 'Movimiento no encontrado'; end if;
  -- 317: solo a un pago que sigue pendiente (con la fila ya bloqueada). El reintento de la misma operación salió arriba.
  if v_movement.status <> 'pendiente' then
    raise exception 'Ese pago ya figura %: no se aplicó el saldo a favor.', case v_movement.status when 'aprobado' then 'pagado' else v_movement.status end
      using errcode = 'SA317';
  end if;

  -- El movimiento debe ser del MISMO proveedor que el crédito.
  if v_movement.supplier_id is distinct from v_credit.supplier_id then
    raise exception 'El movimiento no pertenece al mismo proveedor que el crédito';
  end if;

  -- Saldos (SOLO aplicaciones NO reversadas). saldo_credito = monto − Σaplicado; residual = factura − Σaplicado.
  v_saldo_credito := v_credit.amount_crc - coalesce((
    select sum(ca.amount_applied) from public.credit_applications ca
     where ca.credit_id = p_credit_id and not ca.reversed), 0);
  v_saldo_residual := v_movement.amount_crc - coalesce((
    select sum(ca.amount_applied) from public.credit_applications ca
     where ca.applied_to_movement_id = p_movement_id and not ca.reversed), 0);
  v_max := least(v_saldo_credito, v_saldo_residual);

  if p_amount > v_max then
    raise exception 'Monto % excede el máximo aplicable % (saldo crédito %, residual factura %)',
      p_amount, v_max, v_saldo_credito, v_saldo_residual;
  end if;

  -- Insertar la aplicación. NO muta amount_crc de la factura.
  insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, currency, applied_by, client_op_id)
    values (p_credit_id, p_movement_id, p_amount, v_credit.currency, auth.uid(), p_client_op_id)
    returning id into v_app_id;

  -- Flippear la factura a 'aprobado' SOLO si el crédito la cubre ENTERA (residual llega a 0). Si queda
  -- residual, sigue 'pendiente' y el resto se salda por el flujo normal de "Pagado" (pago parcial acotado).
  -- 317: también si es parcial se toca la fila (mismo estado): cambia su updated_at, y quien la estaba pagando entera lo nota.
  update public.cash_movements
     set status = case when (v_saldo_residual - p_amount) <= 0 then 'aprobado' else status end
   where id = p_movement_id;

  return v_app_id;
exception when unique_violation then
  -- Carrera con el mismo client_op_id → devolver la existente (idempotente, 1 sola fila).
  select id into v_app_id from public.credit_applications where client_op_id = p_client_op_id;
  return v_app_id;
end $function$;

create or replace function public.reemplazar_pago_caja(p_viejo uuid, p_nuevo jsonb, p_manager_email text default null, p_manager_password text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $function$
declare
  c_nota    constant text := 'Reemplazo por edición de pago a proveedor';   -- = NOTA_REEMPLAZO del aparato
  v_uid     uuid := auth.uid();
  v_rol     public.user_role := public.get_my_role();
  v_aut     uuid;
  v_aut_rol public.user_role;
  v_id      uuid;
  v_ses_id  uuid;
  v_crc     numeric;
  v_usd     numeric;
  v_metodo  text;
  v_caja    text;
  v_fotos   jsonb;
  v_viejo   public.cash_movements%rowtype;
  v_ya      public.cash_movements%rowtype;
  v_ses     public.cash_sessions%rowtype;
begin
  -- ── A. Quién llama y quién autoriza (igual que delete_movement_cascade) ──
  if v_uid is null or v_rol is null or v_rol not in ('owner', 'manager', 'cajero') then
    raise exception 'No autorizado para cambiar pagos' using errcode = '42501';
  end if;
  if v_rol in ('owner', 'manager') then
    v_aut := v_uid; v_aut_rol := v_rol;
  elsif p_manager_email is not null and p_manager_password is not null then
    select u.id, p.role into v_aut, v_aut_rol
      from auth.users u join public.profiles p on p.id = u.id
     where lower(u.email) = lower(btrim(p_manager_email))
       and u.encrypted_password = extensions.crypt(p_manager_password, u.encrypted_password)
       and p.role in ('owner', 'manager') and p.is_active;
    if v_aut is null then
      perform pg_sleep(0.5);   -- 206 · hallazgo 259: el mismo freno que verify_manager_password (045) en el fallo
      raise exception 'No autorizado para cambiar pagos' using errcode = '42501';
    end if;
  else
    raise exception 'No autorizado para cambiar pagos' using errcode = '42501';
  end if;

  -- ── B. Datos del nuevo (antes de bloquear nada) ──
  if p_viejo is null or p_nuevo is null or jsonb_typeof(p_nuevo) <> 'object' then
    raise exception 'Faltan datos del cambio' using errcode = '22023';
  end if;
  v_id := nullif(p_nuevo->>'id', '')::uuid;
  if v_id is null or v_id = p_viejo then
    raise exception 'Falta el id del pago nuevo' using errcode = '22023';
  end if;
  v_crc    := (p_nuevo->>'amount_crc')::numeric;
  v_usd    := coalesce((p_nuevo->>'amount_usd')::numeric, 0);
  v_metodo := btrim(coalesce(p_nuevo->>'method', ''));
  v_caja   := coalesce(p_nuevo->>'caja_origen', '');
  v_fotos  := coalesce(p_nuevo->'attachments', '[]'::jsonb);
  -- (NaN e Infinity son numeric válidos en Postgres: se rechazan explícitamente; 1e12 es un tope de cordura.)
  if v_crc is null or v_crc = 'NaN'::numeric or v_crc <= 0 or v_crc >= 1e12
     or v_usd = 'NaN'::numeric or v_usd < 0 or v_usd >= 1e12 then
    raise exception 'Monto inválido: el pago tiene que ser mayor que 0 (y los dólares, 0 o más)' using errcode = '22023';
  end if;
  if v_metodo = '' or v_caja not in ('Caja Proveedores', 'Banco') or ((v_metodo = 'Efectivo') <> (v_caja = 'Caja Proveedores')) then
    raise exception 'Método o caja inválidos' using errcode = '22023';
  end if;
  if nullif(p_nuevo->>'supplier_id', '') is null then
    raise exception 'Falta el proveedor' using errcode = '22023';
  end if;
  if jsonb_typeof(v_fotos) <> 'array' then
    raise exception 'Fotos inválidas' using errcode = '22023';
  end if;

  -- ── C. Bloqueo del viejo: dos aparatos no lo reemplazan a la vez ──
  select * into v_viejo from public.cash_movements where id = p_viejo for update;
  if not found then
    -- ¿Ya lo reemplazó ESTE mismo cambio (reintento)? Solo si el que está con ese id ES el reemplazo de este viejo se
    -- mira si tiene ESTOS datos: iguales → el mismo resultado; otros → «distinto» (lo guardado manda: nunca «listo» con
    -- otro monto). «Es el reemplazo»: id = client_op_id = el del cliente, pago a proveedor, y el viejo se borró con la
    -- nota de reemplazo, en el mismo local, DESPUÉS de que se creara este (hasta 1 h de reloj del aparato) y este es
    -- más nuevo que el viejo. Un pago anterior al viejo, o creado después del borrado, no es su reemplazo.
    -- 202 · M3: determinista; si hay una fila con ESE id y otra con ese client_op_id, manda la del id.
    select * into v_ya from public.cash_movements where id = v_id or client_op_id = v_id order by (id = v_id) desc limit 1;
    if found and public.puede_ver_local(v_ya.location_id) then
      if v_ya.id = v_id and v_ya.client_op_id = v_id and v_ya.movement_type = 'egreso_mercaderia'
         and exists (select 1 from public.movement_deletions d
                      where d.movement_snapshot->>'id' = p_viejo::text and d.note = c_nota
                        and d.movement_snapshot->>'location_id' = v_ya.location_id
                        and v_ya.created_at > (d.movement_snapshot->>'created_at')::timestamptz
                        and v_ya.created_at <= d.deleted_at + interval '1 hour') then
        if public._reemplazo_pago_coincide(v_ya, p_nuevo) then
          return jsonb_build_object('estado', 'listo', 'repetido', true, 'nuevo', to_jsonb(v_ya));
        end if;
        return jsonb_build_object('estado', 'distinto', 'guardado', to_jsonb(v_ya));
      end if;
      -- Ese id es de OTRO movimiento: no se devuelve como si fuera el reemplazo.
      raise exception 'El pago anterior ya no existe y ese id es de otro movimiento. Recargá la lista.' using errcode = 'P0002';
    end if;
    raise exception 'El pago anterior ya no existe (otro aparato lo cambió o lo borró). Recargá la lista.' using errcode = 'P0002';
  end if;

  -- ── D. Local: el de quien llama y el de quien autoriza ──
  if not public.puede_ver_local(v_viejo.location_id) then
    raise exception 'No autorizado para cambiar pagos de ese local' using errcode = '42501';
  end if;
  if v_aut <> v_uid and v_aut_rol = 'manager'
     and exists (select 1 from public.profile_locations pl where pl.profile_id = v_aut)
     and not exists (select 1 from public.profile_locations pl where pl.profile_id = v_aut and pl.location_id = v_viejo.location_id) then
    raise exception 'No autorizado para cambiar pagos de ese local' using errcode = '42501';
  end if;
  if v_aut <> v_uid and v_aut_rol = 'manager'
     and not exists (select 1 from public.profile_locations pl where pl.profile_id = v_aut)
     and v_viejo.location_id <> 'santa-teresa' then
    raise exception 'No autorizado para cambiar pagos de ese local' using errcode = '42501';   -- = mis_locales sin asignación
  end if;
  if v_viejo.movement_type <> 'egreso_mercaderia' then
    raise exception 'Solo se cambian pagos a proveedor' using errcode = '22023';
  end if;
  -- 317: el pago nuevo de una transferencia nace pendiente. Si el viejo ya se pagó o se rechazó, cambiarlo lo reabría y se podía
  -- pagar dos veces. Un pago en efectivo (nace pagado) se corrige como siempre.
  if v_viejo.status = 'rechazado' or (v_viejo.method = 'Transferencia' and v_viejo.status <> 'pendiente') then
    raise exception 'Ese pago ya figura %: no se cambió nada. Para corregirlo, primero volvelo a «Pendiente» en Caja → Movimientos.',
      case v_viejo.status when 'aprobado' then 'pagado' else v_viejo.status end using errcode = 'SA317';
  end if;

  -- ── E. ¿El nuevo ya está? (un intento anterior entró sin llegar a borrar el viejo) ──
  -- 202 · M3: determinista (manda la fila con ESE id).
  select * into v_ya from public.cash_movements where id = v_id or client_op_id = v_id order by (id = v_id) desc limit 1 for update;
  if found then
    -- 202 · M1: un id que choca con un movimiento de OTRO local (o de uno que quien llama no ve) no se devuelve:
    -- error sin datos. Antes salía entero en «guardado».
    if v_ya.location_id is distinct from v_viejo.location_id or not public.puede_ver_local(v_ya.location_id) then
      raise exception 'Ese id ya lo usa un movimiento de otro local. Recargá la lista.' using errcode = '42501';
    end if;
    if v_ya.id <> v_id or not public._reemplazo_pago_coincide(v_ya, p_nuevo) then
      return jsonb_build_object('estado', 'distinto', 'guardado', to_jsonb(v_ya));   -- el viejo NO se borra
    end if;
  else
    -- Regla 11: el nuevo va al turno del viejo; si el viejo no tenía turno, a un turno de su local y de su día.
    v_ses_id := nullif(p_nuevo->>'session_id', '')::uuid;
    select * into v_ses from public.cash_sessions where id = v_ses_id;
    if not found or v_ses.location_id <> v_viejo.location_id
       or (v_viejo.session_id is not null and v_ses_id <> v_viejo.session_id)
       or (v_viejo.session_id is null and v_ses.session_date <> (v_viejo.created_at at time zone 'America/Costa_Rica')::date) then
      raise exception 'El pago nuevo tiene que quedar en el turno del pago anterior' using errcode = '22023';
    end if;
    insert into public.cash_movements (
      id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency, exchange_rate,
      description, supplier_id, supplier_name, employee_name, method, shift, caja_origen, subcategory, attachments,
      classification, suggested_classification, suggested_confidence, status, location_id
    ) values (
      v_id, v_id, v_ses_id, v_uid, 'egreso_mercaderia', v_crc, v_usd, 'CRC', nullif(p_nuevo->>'exchange_rate', '')::numeric,
      coalesce(p_nuevo->>'description', ''), (p_nuevo->>'supplier_id')::uuid, coalesce(p_nuevo->>'supplier_name', ''), '',
      v_metodo, coalesce(p_nuevo->>'shift', ''), v_caja, coalesce(p_nuevo->>'subcategory', ''), v_fotos,
      nullif(p_nuevo->>'classification', ''), nullif(p_nuevo->>'suggested_classification', ''),
      nullif(p_nuevo->>'suggested_confidence', '')::numeric,
      case when v_metodo = 'Transferencia' then 'pendiente' else 'aprobado' end,   -- = createCashMovement
      v_viejo.location_id
    )
    returning * into v_ya;
  end if;

  -- ── F0. 238 · hallazgo 377: la foto de la Bandeja pasa al pago nuevo ANTES de borrar el viejo ──
  -- Todas las filas de documents enlazadas al viejo quedan enlazadas al nuevo (mismo local: el nuevo nace en el local
  -- del viejo). Sin esto, el FK on delete set null (016) las dejaba huérfanas y, si las citaba el libro viejo, la fase 8
  -- de la cascada las borraba con sus inv_foto_lineas. Si la cascada falla (p. ej. saldo a favor vivo), esto también se
  -- deshace: misma transacción.
  update public.documents set linked_movement_id = v_ya.id where linked_movement_id = p_viejo;

  -- ── F. Borrado del viejo, el de siempre (misma transacción: si falla, el alta tampoco queda) ──
  perform public.delete_movement_cascade(p_viejo, c_nota, p_manager_email, p_manager_password);
  if exists (select 1 from public.cash_movements where id = p_viejo) then
    raise exception 'No se pudo borrar el pago anterior' using errcode = 'P0001';
  end if;
  return jsonb_build_object('estado', 'listo', 'repetido', false, 'nuevo', to_jsonb(v_ya));
end
$function$;

create or replace function public.terminar_reemplazo_pago(p_viejo uuid, p_nuevo uuid, p_manager_email text default null, p_manager_password text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $function$
declare
  c_nota  constant text := 'Reemplazo por edición de pago a proveedor';   -- = NOTA_REEMPLAZO del aparato (y de la 238)
  v_rol   public.user_role := public.get_my_role();
  v_viejo public.cash_movements%rowtype;
  v_nuevo public.cash_movements%rowtype;
  v_fotos integer;
begin
  if auth.uid() is null or v_rol is null or v_rol not in ('owner', 'manager', 'cajero') then
    raise exception 'No autorizado para cambiar pagos' using errcode = '42501';
  end if;
  if p_viejo is null or p_nuevo is null or p_viejo = p_nuevo then
    raise exception 'Faltan datos del cambio' using errcode = '22023';
  end if;

  -- El viejo, bloqueado (dos aparatos no terminan el mismo cambio a la vez). Si ya no está, no hay nada que hacer
  -- (= la cascada: idempotente); se dice si el nuevo está, para que el aparato suelte el aviso.
  select * into v_viejo from public.cash_movements where id = p_viejo for update;
  if not found then
    return jsonb_build_object('estado', 'sin_viejo',
      'nuevo_esta', exists (select 1 from public.cash_movements m where m.id = p_nuevo and public.puede_ver_local(m.location_id)));
  end if;
  if not public.puede_ver_local(v_viejo.location_id) then
    raise exception 'No autorizado para cambiar pagos de ese local' using errcode = '42501';
  end if;

  -- El nuevo tiene que ser EL reemplazo de este viejo: si no está, el viejo NO se borra (el pago no puede desaparecer).
  select * into v_nuevo from public.cash_movements where id = p_nuevo for share;
  if not found then
    raise exception 'El pago nuevo no está en la base. No se borró el anterior.' using errcode = 'P0002';
  end if;
  -- Par legítimo (ver arriba). Sin hora de created_at: es del reloj del aparato.
  if v_viejo.movement_type <> 'egreso_mercaderia' or v_nuevo.movement_type <> 'egreso_mercaderia'
     or v_nuevo.location_id is distinct from v_viejo.location_id
     or v_nuevo.supplier_id is distinct from v_viejo.supplier_id
     or v_nuevo.client_op_id is distinct from v_nuevo.id
     or (v_viejo.session_id is not null and v_nuevo.session_id is distinct from v_viejo.session_id)
     or (v_viejo.session_id is null and not exists (
           select 1 from public.cash_sessions s
            where s.id = v_nuevo.session_id and s.location_id = v_viejo.location_id
              and s.session_date = (v_viejo.created_at at time zone 'America/Costa_Rica')::date)) then
    raise exception 'Ese pago nuevo no es el reemplazo de este pago (otro proveedor, otro local u otro turno). No se borró nada.'
      using errcode = '22023';
  end if;
  -- El nuevo ya reemplazó a otro pago: por esta función (par anotado) o por reemplazar_pago_caja en la transacción en que
  -- nació (el rastro del borrado por reemplazo lleva la misma hora de transacción que su alta).
  if exists (select 1 from public.cash_reemplazo_pares rp where rp.nuevo_id = p_nuevo)
     or exists (select 1 from public.movement_deletions d
                 where d.note = c_nota and d.deleted_at = v_nuevo.created_at
                   and d.movement_snapshot->>'location_id' = v_nuevo.location_id) then
    raise exception 'Ese pago nuevo ya reemplazó a otro pago. No se borró nada.' using errcode = '22023';
  end if;
  -- 317: si al viejo ya lo pagaron o lo rechazaron, borrarlo perdía un pago hecho y dejaba el nuevo para pagar otra vez. Un pago en
  -- efectivo nace pagado: se termina como siempre. Va con 22023 (y SA317 en el detalle): la app anterior ya suelta el cambio con 22023.
  if v_viejo.status = 'rechazado' or (v_viejo.method = 'Transferencia' and v_viejo.status <> 'pendiente') then
    raise exception 'El pago anterior ya figura %: no se terminó el cambio y no se borró nada.',
      case v_viejo.status when 'aprobado' then 'pagado' else v_viejo.status end using errcode = '22023', detail = 'SA317';
  end if;
  insert into public.cash_reemplazo_pares (nuevo_id, viejo_id, location_id, por) values (p_nuevo, p_viejo, v_viejo.location_id, auth.uid());

  -- = F0 de la 238: todas las fotos del viejo pasan al nuevo ANTES de borrar (si la cascada falla, se deshace junto).
  update public.documents set linked_movement_id = v_nuevo.id where linked_movement_id = p_viejo;
  get diagnostics v_fotos = row_count;

  -- El borrado de siempre: misma nota, misma autorización (cajero con clave de gerencia), FASE 2b (saldo a favor vivo).
  perform public.delete_movement_cascade(p_viejo, c_nota, p_manager_email, p_manager_password);
  if exists (select 1 from public.cash_movements where id = p_viejo) then
    raise exception 'No se pudo borrar el pago anterior' using errcode = 'P0001';
  end if;
  return jsonb_build_object('estado', 'listo', 'fotos', v_fotos);
end
$function$;

commit;
