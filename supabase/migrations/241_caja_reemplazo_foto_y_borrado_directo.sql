-- ╔════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 241 · Caja: el camino sin la RPC atómica también pasa la foto al pago nuevo (resto 377)  ║
-- ║       y un borrado directo de un movimiento con cosas ligadas se frena (hallazgo 385)    ║
-- ╚════════════════════════════════════════════════════════════════════════════════════════╝
--
-- Cola (9) del ⚡ARRANQUE, «menores del #486: reemplazo offline», y hallazgo 385 (auditoría de Grok del 9-dic, rec. 1).
--
-- (A) terminar_reemplazo_pago(viejo, nuevo, …): el «crear nuevo + borrar viejo» de Caja (cuando reemplazar_pago_caja no
--     corre: sin señal, cola pendiente, respuesta perdida; y «Terminar el cambio» de Caja Diaria y del Cierre del día)
--     borraba el viejo con la cascada sola, sin el F0 de la 238: la foto de la Bandeja quedaba sin pago (FK on delete set
--     null de la 016). Ahora, en UNA transacción: comprueba que el nuevo es el reemplazo de ese viejo (mismo local, pago a
--     proveedor, id = client_op_id, creado después), pasa TODAS las fotos del viejo al nuevo (= F0 de la 238) y borra el
--     viejo con delete_movement_cascade (misma nota, misma autorización, misma FASE 2b: un saldo a favor vivo lo frena y
--     se deshace todo, la foto incluida). No crea pagos ni cambia montos: el nuevo ya está en la base.
-- (B) Borrado directo (DELETE por la API con la política cash_movements_op_write, o desde una función SECURITY INVOKER):
--     un trigger BEFORE DELETE frena, para los roles de la API (authenticated / anon), el borrado de un movimiento que
--     tiene algo que solo la cascada arrastra: saldo a favor por sobrepago con origen en él (SA379, el mismo freno de la
--     FASE 2b) o foto de la Bandeja, libro de inventario, tarea de inventario o crédito aplicado activo (SA385). La
--     cascada y reemplazar_pago_caja (SECURITY DEFINER, corren como su dueño) no pasan por el freno: ellas ya hacen
--     todo eso. Los borrados del cierre (cerrar_dia_completo y deshacer_cierre_dia, 071: ventas del cierre, retiro y
--     ajuste) siguen igual: esas filas nunca tienen nada ligado (prod 9-dic: 306 filas, 0 con algo ligado).
--     Por qué no se quita el permiso DELETE: cerrar_dia_completo y deshacer_cierre_dia son SECURITY INVOKER y borran
--     con ese permiso (lógica de cierres: no se toca).
-- NO toca: reemplazar_pago_caja, delete_movement_cascade, delete_supplier_credit (cuerpos de la 238), la 071, políticas
-- ni permisos de cash_movements, ni datos. No escribe cash_movements por sí misma: el borrado del viejo es la cascada.
-- GUARDA: corre SOLO si reemplazar_pago_caja y delete_movement_cascade son los de la 238 y no existen todavía las piezas
-- nuevas. Si no, se para sin tocar nada.
-- Vuelta atrás: scripts/sql/241_rollback.sql. Pruebas: scripts/sql/241_pruebas.py (+ 241_pruebas.sql).

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────
do $guarda241$
declare
  v_r text;
  v_d text;
begin
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_r
    from pg_proc where oid = to_regprocedure('public.reemplazar_pago_caja(uuid,jsonb,text,text)');
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_d
    from pg_proc where oid = to_regprocedure('public.delete_movement_cascade(uuid,text,text,text)');
  if v_r is distinct from '94a2133de8c3fb79fd2ef7e6a5dc077b' or v_d is distinct from '4a5d9a924962c09a75d71fbed117aea7' then
    raise exception '241: reemplazar_pago_caja / delete_movement_cascade no son los de la 238 (% / %): se para sin tocar nada',
      coalesce(left(v_r, 8), 'no está'), coalesce(left(v_d, 8), 'no está');
  end if;
  if to_regprocedure('public.terminar_reemplazo_pago(uuid,uuid,text,text)') is not null
     or to_regprocedure('public._cash_movement_ligado(uuid)') is not null
     or to_regprocedure('public._cash_movements_borrado_directo()') is not null
     or exists (select 1 from pg_trigger where tgname = 'trg_cash_movements_borrado_directo') then
    raise exception '241: ya aplicada (o a medias): se para sin tocar nada';
  end if;
end
$guarda241$;

-- ── 1. ¿Qué tiene ligado un movimiento que solo la cascada arrastra? ─────────────────────────────
-- SECURITY DEFINER para ver todo (las políticas de quien borra no esconden nada). Solo dice un código, nunca datos:
-- 'SA379' saldo a favor por sobrepago con origen en él · 'SA385' foto, libro, tarea o crédito aplicado activo · null nada.
create function public._cash_movement_ligado(p_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $lig$
  select case
    when exists (select 1 from public.supplier_credits sc where sc.source_movement_id = p_id and sc.origin = 'sobrepago') then 'SA379'
    when exists (select 1 from public.documents d where d.linked_movement_id = p_id)
      or exists (select 1 from public.inventory_movements im where im.cash_movement_id = p_id)
      or exists (select 1 from public.inventory_review_task t where t.cash_movement_id = p_id)
      or exists (select 1 from public.credit_applications ca where ca.applied_to_movement_id = p_id and not ca.reversed) then 'SA385'
  end
$lig$;
revoke all on function public._cash_movement_ligado(uuid) from public, anon;
grant execute on function public._cash_movement_ligado(uuid) to authenticated;   -- lo llama el trigger con el rol de quien borra
comment on function public._cash_movement_ligado(uuid) is
  'Mig 241 (hallazgo 385). Interna del trigger trg_cash_movements_borrado_directo: SA379 / SA385 / null. Sin datos.';

-- ── 2. El freno del borrado directo (SECURITY INVOKER a propósito: current_user es quien borra) ─────
-- Dentro de delete_movement_cascade y reemplazar_pago_caja (SECURITY DEFINER) current_user es su dueño: no se frena.
create function public._cash_movements_borrado_directo()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $bd$
declare
  v_c text;
begin
  if current_user in ('authenticated', 'anon') then
    v_c := public._cash_movement_ligado(old.id);
    if v_c = 'SA379' then
      raise exception 'Este pago generó un saldo a favor del proveedor que sigue vivo. No se puede borrar mientras ese saldo exista. Qué hacer: pedile al dueño que anule el saldo a favor (con una nota) y después borralo con «Borrar» en Caja.'
        using errcode = 'SA379';
    elsif v_c = 'SA385' then
      raise exception 'Este movimiento tiene foto, inventario o saldo a favor ligados y no se borra directo. Qué hacer: borralo con «Borrar» en Caja (pide el motivo), que arrastra todo junto.'
        using errcode = 'SA385';
    end if;
  end if;
  return old;
end
$bd$;
create trigger trg_cash_movements_borrado_directo before delete on public.cash_movements
  for each row execute function public._cash_movements_borrado_directo();
comment on function public._cash_movements_borrado_directo() is
  'Mig 241 (hallazgo 385). Un borrado por la API (o por una función SECURITY INVOKER) de un movimiento con saldo a favor por sobrepago (SA379) o con foto, libro, tarea o crédito aplicado activo (SA385) se frena: va por delete_movement_cascade.';

-- ── 3. Terminar un cambio de pago por el camino sin la RPC atómica (resto del 377) ──────────────────
create function public.terminar_reemplazo_pago(
  p_viejo            uuid,
  p_nuevo            uuid,
  p_manager_email    text default null,
  p_manager_password text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $trp$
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
  if v_viejo.movement_type <> 'egreso_mercaderia' or v_nuevo.movement_type <> 'egreso_mercaderia'
     or v_nuevo.location_id is distinct from v_viejo.location_id
     or v_nuevo.client_op_id is distinct from v_nuevo.id
     or v_nuevo.created_at <= v_viejo.created_at then
    raise exception 'Ese pago nuevo no es el reemplazo de este pago. No se borró nada.' using errcode = '22023';
  end if;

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
$trp$;
revoke all on function public.terminar_reemplazo_pago(uuid, uuid, text, text) from public, anon;
grant execute on function public.terminar_reemplazo_pago(uuid, uuid, text, text) to authenticated;
comment on function public.terminar_reemplazo_pago(uuid, uuid, text, text) is
  'Mig 241 (resto del hallazgo 377). Termina un cambio de pago hecho por el camino sin reemplazar_pago_caja: comprueba que el nuevo es el reemplazo del viejo, pasa las fotos del viejo al nuevo y borra el viejo con delete_movement_cascade, en UNA transacción.';
