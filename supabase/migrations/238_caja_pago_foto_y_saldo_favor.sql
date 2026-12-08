-- ╔════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 238 · Caja: editar un pago no deja huérfana su foto (hallazgo 377) y no se borra el pago  ║
-- ║       que originó un saldo a favor vivo (hallazgo 379) · G-027                             ║
-- ╚════════════════════════════════════════════════════════════════════════════════════════╝
--
-- Reescribe con `create or replace` (misma firma, SECURITY DEFINER, search_path y grants) las dos funciones de la 206:
--   · reemplazar_pago_caja: antes de llamar a la cascada, TODAS las filas de documents enlazadas al pago viejo pasan al
--     pago nuevo (377). Lo demás, byte a byte el de la 206.
--   · delete_movement_cascade: (a) FASE 2b: si existe un saldo a favor por sobrepago con origen en este pago, no se borra
--     (errcode SA379, mensaje para el personal); como reemplazar_pago_caja borra por la cascada, tampoco se cambia (379).
--     (b) FASE 8: nunca borra una foto que está enlazada a otro pago vivo (la que el reemplazo pasó al nuevo; 377).
--     Lo demás, byte a byte el de la 206 (la fase 8 general, 384, NO se toca acá).
-- Agrega la salida del dueño (379): anular_saldo_favor_de_pago(saldo, nota), SOLO owner, para un saldo a favor por
-- sobrepago con origen en un pago y SIN aplicaciones activas (con aplicaciones se niega igual). Deja el rastro en la
-- tabla nueva supplier_credit_anulaciones (solo inserción: saldo y aplicaciones tal cual, nota, quién, rol y cuándo) y
-- recién ahí saca el saldo a favor: lo que lo lee (Caja, 235, apply_supplier_credit) queda bien sin tocarlo.
-- Cierra el hallazgo 380 (decisión del dueño, 8-dic): delete_supplier_credit (069) rechaza, con errcode SA380, un saldo
-- a favor por sobrepago cuyo pago de origen sigue vivo y manda a la salida del dueño (anular_saldo_favor_de_pago, con
-- rastro). Sin eso, un manager lo borraba sin traza y después borraba el pago (la salida solo-owner se salteaba). Lo
-- demás de delete_supplier_credit (rol, nota, aplicaciones activas, saldos sin origen vivo, notas de crédito, borrado
-- físico) queda byte a byte el de la 069; no escribe cash_movements.
-- NO toca _reemplazo_pago_coincide, apply_supplier_credit, fe_pago_grupos (378), políticas de documents ni de
-- cash_movements (383, 385), ni datos existentes.
-- GUARDA: corre SOLO si los cuerpos vivos son los de la 206 y delete_supplier_credit el de la 069 (md5 de prosrc sin
-- espacios; = prod y staging al 7-dic) y no existen todavía la tabla ni la función nuevas. Si ya son los de la 238, o
-- cualquier otra cosa, se para sin tocar nada.
-- Vuelta atrás: scripts/sql/238_rollback.sql (deja las dos funciones EXACTAMENTE como la 206, delete_supplier_credit
-- EXACTAMENTE como la 069 y saca lo nuevo).
-- Pruebas: scripts/sql/238_pruebas.py (+ 238_pruebas.sql). PASE: docs/pases/PASE-238-g027-reemplazo-credito.md.

-- ── 0. Guarda por huella ──────────────────────────────────────────────────────────────────────
do $guarda238$
declare
  v_r text;
  v_c text;
  v_d text;
  v_s text;
begin
  if to_regprocedure('public.reemplazar_pago_caja(uuid,jsonb,text,text)') is null
     or to_regprocedure('public._reemplazo_pago_coincide(public.cash_movements,jsonb)') is null
     or to_regprocedure('public.delete_movement_cascade(uuid,text,text,text)') is null then
    raise exception '238: falta la 206 (reemplazar_pago_caja / _reemplazo_pago_coincide / delete_movement_cascade): se para sin tocar nada';
  end if;
  if to_regprocedure('public.delete_supplier_credit(uuid,text)') is null then
    raise exception '238: falta delete_supplier_credit (053/069): se para sin tocar nada';
  end if;
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_r
    from pg_proc where oid = 'public.reemplazar_pago_caja(uuid,jsonb,text,text)'::regprocedure;
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_c
    from pg_proc where oid = 'public._reemplazo_pago_coincide(public.cash_movements,jsonb)'::regprocedure;
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_d
    from pg_proc where oid = 'public.delete_movement_cascade(uuid,text,text,text)'::regprocedure;
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_s
    from pg_proc where oid = 'public.delete_supplier_credit(uuid,text)'::regprocedure;
  if v_r = '94a2133de8c3fb79fd2ef7e6a5dc077b' and v_d = '4a5d9a924962c09a75d71fbed117aea7' and v_s = '8f951a445f131284cff7a56c6fd13d36' then
    raise exception '238: ya aplicada (los cuerpos ya son los de la 238): se para sin tocar nada';
  end if;
  if v_r <> '8545' || '6458e90e0f14c1fe3025a5ea8d1b' or v_c <> 'ec56e5b77dad0552543a037e0ccf34c3' or v_d <> 'bf0b1edac1b16784df9a30ccb752384d' then
    raise exception '238: los cuerpos en la base no son los de la 206 (reemplazar_pago_caja %, _reemplazo_pago_coincide %, delete_movement_cascade %): se para sin tocar nada',
      left(v_r, 8), left(v_c, 8), left(v_d, 8);
  end if;
  if v_s <> 'b779d12b668250c12a1ea2ff3cd808a7' then   -- = la 069 (prod y staging al 7-dic)
    raise exception '238: delete_supplier_credit en la base no es el de la 069 (%): se para sin tocar nada', left(v_s, 8);
  end if;
  if to_regclass('public.supplier_credit_anulaciones') is not null
     or to_regprocedure('public.anular_saldo_favor_de_pago(uuid,text)') is not null then
    raise exception '238: supplier_credit_anulaciones o anular_saldo_favor_de_pago ya existen: se para sin tocar nada';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public'
         and ((table_name = 'supplier_credits' and column_name in ('origin', 'source_movement_id', 'amount_crc', 'supplier_id'))
           or (table_name = 'credit_applications' and column_name in ('credit_id', 'reversed', 'amount_applied'))
           or (table_name = 'documents' and column_name = 'linked_movement_id'))) <> 8 then
    raise exception '238: a supplier_credits, credit_applications o documents les falta alguna columna: se para sin tocar nada';
  end if;
end
$guarda238$;

-- ── 1. Rastro de las anulaciones del dueño (solo inserción) ─────────────────────────────────────
create table public.supplier_credit_anulaciones (
  id                    bigint      generated always as identity primary key,
  credit_id             uuid        not null,   -- sin FK: el saldo a favor sale, el rastro queda
  supplier_id           uuid        not null,
  source_movement_id    uuid        not null,   -- sin FK: el pago de origen se borra después
  credit_snapshot       jsonb       not null,   -- la fila de supplier_credits tal cual
  applications_snapshot jsonb       not null default '[]'::jsonb,   -- sus aplicaciones (todas reversadas) tal cual
  nota                  text        not null check (length(btrim(nota)) between 1 and 500),
  anulado_por           uuid        not null,
  anulado_rol           text        not null,
  anulado_en            timestamptz not null default now()
);
comment on table public.supplier_credit_anulaciones is
  'Mig 238 (hallazgo 379). Saldo a favor por sobrepago anulado por el dueño para poder borrar o cambiar el pago que lo originó: fila y aplicaciones tal cual, nota, quién y cuándo. Solo inserción; la escribe SOLO anular_saldo_favor_de_pago. Leen owner, manager y contador.';
create index supplier_credit_anulaciones_mov on public.supplier_credit_anulaciones (source_movement_id);

alter table public.supplier_credit_anulaciones enable row level security;
revoke all on table public.supplier_credit_anulaciones from public, anon, authenticated;
grant select on table public.supplier_credit_anulaciones to authenticated;
create policy supplier_credit_anulaciones_lee on public.supplier_credit_anulaciones for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'manager', 'contador'));

create function public._supplier_credit_anulaciones_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $inm$
begin
  raise exception 'BITACORA_INMUTABLE: el rastro de saldos a favor anulados no se edita ni se borra' using errcode = '42501';
end
$inm$;
create trigger trg_supplier_credit_anulaciones_inmutable before update or delete on public.supplier_credit_anulaciones
  for each row execute function public._supplier_credit_anulaciones_inmutable();
create trigger trg_supplier_credit_anulaciones_sin_truncate before truncate on public.supplier_credit_anulaciones
  for each statement execute function public._supplier_credit_anulaciones_inmutable();

-- ── 2. reemplazar_pago_caja (206 + la foto pasa al nuevo, 377) ──────────────────────────────────────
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
$$;

revoke all on function public.reemplazar_pago_caja(uuid, jsonb, text, text) from public, anon;
grant execute on function public.reemplazar_pago_caja(uuid, jsonb, text, text) to authenticated;
comment on function public.reemplazar_pago_caja(uuid, jsonb, text, text) is
  '200 + 202 · Cambiar un pago a proveedor en UNA transacción: alta del nuevo (id del cliente, idempotente) + borrado del viejo por delete_movement_cascade. Hallazgo 252 / R36. 202: id de otro local = 42501 sin datos, búsqueda determinista, método con btrim. 206: clave de gerencia mala = 0,5 s de freno (hallazgo 259). 238: la foto de la Bandeja pasa al pago nuevo antes de borrar el viejo (hallazgo 377); un pago que originó un saldo a favor vivo no se cambia (379, lo frena la cascada).';

-- ── 3. delete_movement_cascade (206 + saldo a favor vivo + la fase 8 no borra una foto enlazada, 379 / 377) ──────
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
  v_sf_n     integer;    -- (238) saldos a favor por sobrepago que nacieron de este pago
  v_sf_saldo numeric;
  v_sf_apps  integer;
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

  -- ── FASE 2b · SALDO A FAVOR QUE NACIÓ DE ESTE PAGO (238 · hallazgo 379) ─────────────────
  -- supplier_credits.source_movement_id es on delete set null (053): borrar (o cambiar, que borra) el pago dejaba el
  -- saldo a favor vivo y aplicable sin su origen. Mientras exista un saldo por sobrepago con origen en este pago, el
  -- pago no se borra. Salida: el dueño lo anula con anular_saldo_favor_de_pago (nota, quién y cuándo) y recién ahí.
  -- El FOR UPDATE de la fase 2 frena un alta de saldo a favor concurrente sobre este pago (el FK pide KEY SHARE).
  select count(*), coalesce(sum(sc.amount_crc - coalesce(ap.aplicado, 0)), 0), coalesce(sum(ap.activas), 0)
    into v_sf_n, v_sf_saldo, v_sf_apps
    from public.supplier_credits sc
    left join lateral (select sum(ca.amount_applied) as aplicado, count(*) as activas
                         from public.credit_applications ca
                        where ca.credit_id = sc.id and not ca.reversed) ap on true
   where sc.source_movement_id = p_movement_id and sc.origin = 'sobrepago';
  if v_sf_n > 0 then
    if v_sf_apps > 0 then
      raise exception 'Este pago generó un saldo a favor del proveedor que ya se usó en otra factura. No se puede borrar ni cambiar este pago. Qué hacer: pedile al dueño que lo revise (primero hay que deshacer dónde se usó ese saldo y después anularlo).'
        using errcode = 'SA379';
    end if;
    raise exception 'Este pago generó un saldo a favor del proveedor%que sigue vivo. No se puede borrar ni cambiar este pago mientras ese saldo exista. Qué hacer: pedile al dueño que anule el saldo a favor (con una nota) y después volvé a intentar.',
      case when v_sf_saldo > 0 then ' (₡' || replace(to_char(round(v_sf_saldo), 'FM999,999,999,990'), ',', '.') || ') ' else ' ' end
      using errcode = 'SA379';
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
       and not exists (select 1 from public.ingredient_prices ip where ip.document_id = v_doc)
       -- 238 · hallazgo 377: nunca se borra una foto enlazada a otro pago vivo (la que el reemplazo pasó al nuevo)
       and not exists (select 1 from public.documents d2 where d2.id = v_doc and d2.linked_movement_id is not null) then
      delete from public.documents where id = v_doc;
    end if;
  end loop;
end $$;

revoke all on function public.delete_movement_cascade(uuid, text, text, text) from public, anon;
grant  execute on function public.delete_movement_cascade(uuid, text, text, text) to authenticated;

-- ── 4. Salida del dueño: anular el saldo a favor que nació de un pago (379) ──────────────────────────
create function public.anular_saldo_favor_de_pago(p_credit_id uuid, p_nota text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $anular$
declare
  v_uid  uuid := auth.uid();
  v_rol  public.user_role := public.get_my_role();
  v_nota text := btrim(coalesce(p_nota, ''));
  v_c    public.supplier_credits%rowtype;
  v_act  integer;
  v_apps jsonb;
begin
  if v_uid is null or v_rol is distinct from 'owner' then
    raise exception 'Solo el dueño anula un saldo a favor que nació de un pago' using errcode = '42501';
  end if;
  if v_nota = '' or length(v_nota) > 500 then
    raise exception 'La nota es obligatoria (hasta 500 letras): por qué se anula este saldo a favor' using errcode = '22023';
  end if;
  -- Mismo candado que apply_supplier_credit (FOR UPDATE del saldo): una aplicación y una anulación no se cruzan.
  select * into v_c from public.supplier_credits where id = p_credit_id for update;
  if not found then
    raise exception 'Ese saldo a favor ya no existe (otro aparato lo anuló o lo borró). Recargá la lista.' using errcode = 'P0002';
  end if;
  if v_c.origin is distinct from 'sobrepago' or v_c.source_movement_id is null then
    raise exception 'Esta salida es solo para un saldo a favor por sobrepago que nació de un pago' using errcode = '22023';
  end if;
  select count(*) into v_act from public.credit_applications where credit_id = p_credit_id and not reversed;
  if v_act > 0 then
    raise exception 'Este saldo a favor ya se usó en % factura(s): no se anula. Primero hay que deshacer esas aplicaciones (borrando o cambiando esas facturas).', v_act
      using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(ca.*) order by ca.applied_at), '[]'::jsonb) into v_apps
    from public.credit_applications ca where ca.credit_id = p_credit_id;
  insert into public.supplier_credit_anulaciones (credit_id, supplier_id, source_movement_id, credit_snapshot, applications_snapshot,
                                                  nota, anulado_por, anulado_rol)
    values (v_c.id, v_c.supplier_id, v_c.source_movement_id, to_jsonb(v_c), v_apps, v_nota, v_uid, v_rol::text);
  delete from public.supplier_credits where id = p_credit_id;   -- arrastra sus aplicaciones REVERSADAS (053): quedan en el rastro
  return jsonb_build_object('resultado', 'anulado', 'credit_id', v_c.id, 'source_movement_id', v_c.source_movement_id);
end
$anular$;
revoke all on function public.anular_saldo_favor_de_pago(uuid, text) from public, anon;
grant execute on function public.anular_saldo_favor_de_pago(uuid, text) to authenticated;
comment on function public.anular_saldo_favor_de_pago(uuid, text) is
  'Mig 238 (hallazgo 379). SOLO owner. Anula un saldo a favor por sobrepago con origen en un pago y sin aplicaciones activas (con aplicaciones se niega), con nota: deja el rastro en supplier_credit_anulaciones y saca el saldo a favor. Recién ahí delete_movement_cascade / reemplazar_pago_caja dejan borrar o cambiar ese pago.';

-- ── 5. delete_supplier_credit (069 + no se borra un saldo por sobrepago con origen vivo, 380) ───────────────────────────
-- Lo demás, byte a byte el de la 069 (mismos chequeos y en el mismo orden, mismo borrado físico, mismo search_path,
-- SECURITY DEFINER y grants). El freno va después del de aplicaciones activas: un saldo con aplicaciones sigue dando
-- el mensaje de siempre.
create or replace function public.delete_supplier_credit(p_credit_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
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
  -- 238 · hallazgo 380: un saldo a favor por sobrepago cuyo pago de origen sigue vivo no se borra por acá (sin rastro):
  -- lo anula el dueño con anular_saldo_favor_de_pago (nota, quién y cuándo). Sin origen vivo, o nota de crédito: igual.
  if exists (select 1 from public.supplier_credits sc
              where sc.id = p_credit_id and sc.origin = 'sobrepago'
                and exists (select 1 from public.cash_movements m where m.id = sc.source_movement_id)) then
    raise exception 'Este saldo a favor nació de un pago que sigue registrado: no se borra por acá. Qué hacer: pedile al dueño que lo anule con su nota (salida anular_saldo_favor_de_pago, deja el rastro).'
      using errcode = 'SA380';
  end if;
  delete from public.supplier_credits where id = p_credit_id;  -- arrastra aplicaciones reversadas (ON DELETE CASCADE)
end $$;

revoke all on function public.delete_supplier_credit(uuid, text) from public, anon;
grant  execute on function public.delete_supplier_credit(uuid, text) to authenticated;
