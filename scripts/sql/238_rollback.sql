-- 238 · vuelta atrás: deja reemplazar_pago_caja y delete_movement_cascade EXACTAMENTE como la 206 (mismos cuerpos,
-- byte a byte, que supabase/migrations/206_caja_reemplazo_freno_clave.sql; mismos atributos, grants y comentario),
-- delete_supplier_credit EXACTAMENTE como la 069 (cuerpo byte a byte de supabase/migrations/069_get_my_role_is_active.sql,
-- md5 crudo de prosrc = el de prod y staging al 7-dic; sin comentario, como antes), saca
-- anular_saldo_favor_de_pago y, si está VACÍA, la tabla supplier_credit_anulaciones (con filas se CONSERVA con su
-- trigger de inmutabilidad: es el rastro de quién anuló qué; borrarla es una decisión aparte del dueño). No toca datos.
-- Se corre en UNA transacción. Si la 238 ya está en el ledger de prod, su .sql NO se borra de main (regla 10): esta vuelta
-- atrás se aplica como migración nueva con este mismo cuerpo (con su número del bloque operacion2).
-- OJO: con la 206 vuelve el hallazgo 377 (la foto queda huérfana al editar) y el 379 (se puede borrar el origen de un
-- saldo a favor vivo) y el 380 (un manager borra ese saldo sin rastro con delete_supplier_credit).
-- GUARDA: solo corre si los cuerpos en la base son los de la 238; si no, se para sin tocar nada.
do $vuelta238$
declare
  v_r text;
  v_d text;
  v_s text;
begin
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_r
    from pg_proc where oid = to_regprocedure('public.reemplazar_pago_caja(uuid,jsonb,text,text)');
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_d
    from pg_proc where oid = to_regprocedure('public.delete_movement_cascade(uuid,text,text,text)');
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_s
    from pg_proc where oid = to_regprocedure('public.delete_supplier_credit(uuid,text)');
  if v_r is distinct from '94a2133de8c3fb79fd2ef7e6a5dc077b' or v_d is distinct from '4a5d9a924962c09a75d71fbed117aea7'
     or v_s is distinct from '8f951a445f131284cff7a56c6fd13d36' then
    raise exception '238_rollback: los cuerpos en la base no son los de la 238 (% / % / %): se para sin tocar nada',
      coalesce(left(v_r, 8), 'no está'), coalesce(left(v_d, 8), 'no está'), coalesce(left(v_s, 8), 'no está');
  end if;
end
$vuelta238$;

-- ── 0. Sale la salida del dueño ─────────────────────────────────────────────────────────────────
drop function if exists public.anular_saldo_favor_de_pago(uuid, text);
do $tabla238$
begin
  if to_regclass('public.supplier_credit_anulaciones') is not null then
    if exists (select 1 from public.supplier_credit_anulaciones) then
      raise notice '238 rollback: supplier_credit_anulaciones tiene filas: se conserva (decisión aparte del dueño)';
    else
      drop table public.supplier_credit_anulaciones;
      drop function if exists public._supplier_credit_anulaciones_inmutable();
    end if;
  end if;
end
$tabla238$;

-- ── 1. reemplazar_pago_caja (= 206) ───────────────────────────────────────────────────────────────────────────
create or replace function public.reemplazar_pago_caja(
  p_viejo            uuid,
  p_nuevo            jsonb,
  p_manager_email    text default null,
  p_manager_password text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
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

  -- ── F. Borrado del viejo, el de siempre (misma transacción: si falla, el alta tampoco queda) ──
  perform public.delete_movement_cascade(p_viejo, c_nota, p_manager_email, p_manager_password);
  if exists (select 1 from public.cash_movements where id = p_viejo) then
    raise exception 'No se pudo borrar el pago anterior' using errcode = 'P0001';
  end if;
  return jsonb_build_object('estado', 'listo', 'repetido', false, 'nuevo', to_jsonb(v_ya));
end
$$;

revoke all on function public.reemplazar_pago_caja(uuid, jsonb, text, text) from public, anon;
grant execute on function public.reemplazar_pago_caja(uuid, jsonb, text, text) to authenticated;
comment on function public.reemplazar_pago_caja(uuid, jsonb, text, text) is
  '200 + 202 · Cambiar un pago a proveedor en UNA transacción: alta del nuevo (id del cliente, idempotente) + borrado del viejo por delete_movement_cascade. Hallazgo 252 / R36. 202: id de otro local = 42501 sin datos, búsqueda determinista, método con btrim. 206: clave de gerencia mala = 0,5 s de freno (hallazgo 259).';

-- ── 2. delete_movement_cascade (= 206) ──────────────────────────────────────────────
create or replace function public.delete_movement_cascade(
  p_movement_id uuid, p_note text,
  p_manager_email text default null, p_manager_password text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_movement public.cash_movements%rowtype;
  v_inv      jsonb;
  v_doc_ids  uuid[];
  v_entry    public.accounting_entries%rowtype;
  v_doc      uuid;
  v_authorized_by uuid;
  v_credit_apps jsonb;   -- (053) snapshot de las aplicaciones de crédito repuestas
begin
  -- ── FASE 1 · AUTORIZACIÓN (CAMBIO 1 vs 043) ──────────────────────────────────────────
  if get_my_role() in ('owner','manager') then
    v_authorized_by := auth.uid();
  elsif p_manager_email is not null and p_manager_password is not null then
    select u.id into v_authorized_by
      from auth.users u join public.profiles p on p.id = u.id
     where lower(u.email) = lower(btrim(p_manager_email))
       and u.encrypted_password = extensions.crypt(p_manager_password, u.encrypted_password)
       and p.role in ('owner','manager') and p.is_active;
    if v_authorized_by is null then
      perform pg_sleep(0.5);   -- 206 · hallazgo 259: el mismo freno que verify_manager_password (045) en el fallo
      raise exception 'No autorizado para borrar movimientos';
    end if;
  else
    raise exception 'No autorizado para borrar movimientos';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'La nota de motivo es obligatoria';
  end if;

  -- ── FASE 2 · LOCK + GUARD DE IDEMPOTENCIA ────────────────────────────────────────────
  select * into v_movement from public.cash_movements where id = p_movement_id for update;
  if not found then
    return;
  end if;

  -- ── FASE 3 · SNAPSHOTS (antes de borrar nada) ────────────────────────────────────────
  select coalesce(jsonb_agg(to_jsonb(im.*)), '[]'::jsonb)
    into v_inv
    from public.inventory_movements im
   where im.cash_movement_id = p_movement_id;

  select coalesce(array_agg(distinct im.document_id) filter (where im.document_id is not null), '{}'::uuid[])
    into v_doc_ids
    from public.inventory_movements im
   where im.cash_movement_id = p_movement_id;

  -- (053) snapshot de las aplicaciones de crédito ACTIVAS de esta factura (las que se van a reponer).
  select coalesce(jsonb_agg(to_jsonb(ca.*)), '[]'::jsonb)
    into v_credit_apps
    from public.credit_applications ca
   where ca.applied_to_movement_id = p_movement_id and not ca.reversed;

  -- ── FASE 4 · AUDITORÍA (CAMBIO 2 vs 043; + credit_applications_snapshot de 053) ───────
  insert into public.movement_deletions (deleted_by, authorized_by, note, movement_snapshot, inventory_snapshot, credit_applications_snapshot)
    values (auth.uid(), v_authorized_by, btrim(p_note), to_jsonb(v_movement), v_inv, v_credit_apps);

  -- ── FASE 5 · REVERSA DE ASIENTOS (§11.3) ─────────────────────────────────────────────
  for v_entry in
    select * from public.accounting_entries ae
     where ae.status = 'posted'
       and (
         (ae.source_type = 'cash_movement'      and ae.source_id = p_movement_id)
         or (ae.source_type = 'inventory_movement' and ae.source_id in (
               select t.id from public.inventory_review_task t where t.cash_movement_id = p_movement_id))
       )
  loop
    insert into public.accounting_entries (
      entry_date, year, month, account_id, amount_crc, currency, fx_rate,
      source_type, source_id, kind, status, reverses_entry_id, note, created_by
    ) values (
      v_entry.entry_date, v_entry.year, v_entry.month, v_entry.account_id, -v_entry.amount_crc,
      v_entry.currency, v_entry.fx_rate, 'reversal', v_entry.source_id, v_entry.kind, 'posted',
      v_entry.id, 'reversión por borrado en cascada (unificación Bandeja↔Caja)', auth.uid()
    );
    update public.accounting_entries set status = 'reversed' where id = v_entry.id;
  end loop;

  -- ── FASE 6 · DESCARTE DE TAREA DE INVENTARIO (§7.2) ──────────────────────────────────
  update public.inventory_review_task
     set status = 'DESCARTADA', discarded_by = auth.uid(), discarded_at = now(), discard_reason = 'cascade'
   where cash_movement_id = p_movement_id
     and status in ('PENDIENTE','EN_REVISION','COMPLETADA');

  -- ── FASE 6b · REPOSICIÓN DE CRÉDITOS (053) ───────────────────────────────────────────
  -- Marcar reversed=true las aplicaciones de crédito de esta factura → REPONE el saldo del crédito
  -- (queda disponible para reaplicar). Idempotente (re-run: 0 filas; y FASE 2 corta antes si ya no existe).
  update public.credit_applications
     set reversed = true
   where applied_to_movement_id = p_movement_id and not reversed;

  -- ── FASE 7 · BORRADO (inventario ligado + el movimiento) ─────────────────────────────
  delete from public.inventory_movements where cash_movement_id = p_movement_id;
  delete from public.cash_movements      where id               = p_movement_id;

  -- ── FASE 8 · LIMPIEZA DE DOCUMENTOS HUÉRFANOS (D5) ───────────────────────────────────
  for v_doc in
    select d.id from public.documents d
     where d.linked_movement_id = p_movement_id
        or d.id = any (v_doc_ids)
  loop
    if not exists (select 1 from public.inventory_movements im where im.document_id = v_doc)
       and not exists (select 1 from public.ingredient_prices ip where ip.document_id = v_doc) then
      delete from public.documents where id = v_doc;
    end if;
  end loop;
end $$;

revoke all on function public.delete_movement_cascade(uuid, text, text, text) from public, anon;
grant  execute on function public.delete_movement_cascade(uuid, text, text, text) to authenticated;

-- ── 3. delete_supplier_credit (= 069, tal cual; el CREATE OR REPLACE conserva los grants de la 053) ──────────────
CREATE OR REPLACE FUNCTION public.delete_supplier_credit(p_credit_id uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_activas int;
begin
  if get_my_role() is null or get_my_role() not in ('owner','manager') then
    raise exception 'No autorizado para borrar créditos';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'La nota de motivo es obligatoria';
  end if;
  -- Política firmada: NO se borra un crédito con aplicaciones activas (no-reversed). Reabrir facturas = fase posterior.
  select count(*) into v_activas from public.credit_applications
   where credit_id = p_credit_id and not reversed;
  if v_activas > 0 then
    raise exception 'El crédito tiene % aplicación(es) activa(s); no se puede borrar', v_activas;
  end if;
  delete from public.supplier_credits where id = p_credit_id;  -- arrastra aplicaciones reversadas (ON DELETE CASCADE)
end $function$;
