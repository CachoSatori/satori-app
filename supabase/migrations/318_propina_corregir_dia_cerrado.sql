-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 318 · Corregir un turno de propinas sin pisar lo que ya se pagó en un día cerrado      ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ PLATA: lleva la firma del dueño antes del merge, y la excepción I5 (escribe cash_movements).
--
-- Causa: Propinas → Historial → «✏ Editar» guardaba en pasos sueltos y al final pisaba el monto del egreso ya pagado, con
-- su fecha vieja y sin mirar los errores. Con el día cerrado, la caja sellada y el libro quedaban distintos.
-- Qué hace: toda corrección entra por propina_turno_corregir, en UNA transacción (horas, propinas, pozos, pago por
-- persona, total, Caja y rastro: todo o nada):
--   · sin pago en Caja (o rechazado): Caja no cambia;
--   · pago pendiente, o pagado en un día sin cerrar: cambia el monto de ESE movimiento, como hasta hoy;
--   · pagado en un día con cierre completo: el pago viejo NO se toca. Con motivo y elección: si la plata se movió, UN
--     movimiento nuevo con la fecha en que se movió; si no se movió, solo el rastro.
-- El monto de Caja lo calcula la base desde lo que queda guardado. La diferencia se mide contra lo pagado VIGENTE.
-- El movimiento nuevo usa subcategoría y descripción propias («Ajuste de propinas»): no es «Propinas por turno», así que
-- no cuenta como pago de otro turno ni en «propinas pagadas del día»; el P&L lo excluye.
-- Escrituras en cash_movements (I5): un update (solo amount_crc de ese pago) y un insert (el ajuste). Nada más.
-- Los ajustes se cuentan por TURNO (no por pago): si borran el pago viejo, al volver a pagarlo se descuenta lo ya ajustado.
-- Con un ajuste todavía pendiente no se guarda otra diferencia: primero se aprueba o se rechaza.
-- Con el día sin cerrar y una diferencia anotada sin plata («ya estaba pagado», «no se recupera») tampoco: se cierra el día y se corrige ahí.
-- NO toca: la cuenta del cierre, cierres sellados, sagrados, datos viejos ni funciones que ya existen. Sin pg_net.
-- Vuelta atrás: scripts/sql/318_rollback.sql. Pruebas: scripts/sql/318_pruebas.py y 318_concurrencia.sh.

begin;

do $guarda318$
begin
  if to_regclass('public.propina_correcciones') is not null or to_regprocedure('public.propina_correccion_previa(uuid)') is not null then
    raise exception '318: ya está aplicada (o a medias): se para sin tocar nada';
  end if;
  if to_regprocedure('public.get_my_role()') is null or to_regprocedure('public.mis_locales()') is null
     or to_regprocedure('public.puede_ver_local(text)') is null then
    raise exception '318: falta get_my_role, mis_locales o puede_ver_local: se para sin tocar nada';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public'
       and ((table_name = 'tip_sessions' and column_name in ('location_id', 'pool_total_crc', 'pool_barra_electronico_crc', 'exchange_rate'))
         or (table_name = 'tip_entries' and column_name in ('covered_role', 'points', 'payout_crc'))
         or (table_name = 'cash_cierres_dia' and column_name in ('location_id', 'tipo', 'session_date'))
         or (table_name = 'cash_movements' and column_name in ('location_id', 'client_op_id', 'session_id', 'subcategory')))) <> 14 then
    raise exception '318: a tip_sessions, tip_entries, cash_cierres_dia o cash_movements les falta alguna columna: se para sin tocar nada';
  end if;
end $guarda318$;

-- ── 1. Rastro: solo se agrega ──────────────────────────────────────────────────────────────
create table public.propina_correcciones (
  id                  uuid          primary key,                 -- el id del pedido: repetirlo no duplica
  tip_session_id      uuid          not null,                    -- sin FK: si se borra el turno, el rastro queda
  location_id         text          not null references public.locations(id),
  turno_fecha         date          not null,
  turno               text          not null,
  caso                text          not null check (caso in ('sin_pago', 'pendiente', 'dia_abierto', 'dia_cerrado')),
  dia_caja            date,                                      -- el día en que contó el pago
  pago_id             uuid,                                      -- sin FK, ídem
  electronico_antes   numeric(12,2) not null,
  electronico_despues numeric(12,2) not null,
  pagado_antes        numeric(12,2),                             -- lo pagado vigente antes de esta corrección
  diferencia          numeric(12,2) not null default 0,          -- + sube, − baja
  eleccion            text          check (eleccion in ('efectivo_hoy', 'transferencia', 'ya_pagado', 'devuelto_efectivo', 'no_se_recupera')),
  movimiento_id       uuid,                                      -- el ajuste en Caja, si hubo plata
  motivo              text          check (motivo is null or length(motivo) between 1 and 500),
  antes               jsonb         not null,
  despues             jsonb         not null,
  pedido              text          not null,                    -- huella del pedido
  hecho_por           uuid          not null,
  hecho_rol           text          not null,
  hecho_en            timestamptz   not null default now(),
  check (caso <> 'dia_cerrado' or motivo is not null),
  check ((eleccion in ('efectivo_hoy', 'transferencia', 'devuelto_efectivo')) is not true or movimiento_id is not null),
  check (movimiento_id is null or eleccion in ('efectivo_hoy', 'transferencia', 'devuelto_efectivo'))
);
comment on table public.propina_correcciones is
  'Mig 318. Cada corrección de un turno de propinas ya cerrado: antes, después, motivo, qué pasó con la plata, quién y cuándo. Solo inserción; la escribe SOLO propina_turno_corregir. Leen owner, manager y contador del local.';
create index propina_correcciones_turno on public.propina_correcciones (tip_session_id);
create index propina_correcciones_dia on public.propina_correcciones (location_id, dia_caja);

create table public.propina_correcciones_vistas (
  correccion_id uuid        not null references public.propina_correcciones(id),
  visto_por     uuid        not null,
  visto_en      timestamptz not null default now(),
  primary key (correccion_id, visto_por)
);
comment on table public.propina_correcciones_vistas is 'Mig 318. Qué dueño ya vio cada corrección (aviso del Inicio). La escribe SOLO propina_correccion_vista.';

alter table public.propina_correcciones enable row level security;
alter table public.propina_correcciones_vistas enable row level security;
revoke all on table public.propina_correcciones, public.propina_correcciones_vistas from public, anon, authenticated;
grant select on table public.propina_correcciones to authenticated;
create policy propina_correcciones_lee on public.propina_correcciones for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'manager', 'contador')
         and location_id = any ((select public.mis_locales())::text[]));

create function public._propina_correcciones_inmutable() returns trigger
language plpgsql set search_path = public, pg_temp as $f$
begin
  raise exception 'BITACORA_INMUTABLE: el rastro de propinas corregidas no se edita ni se borra' using errcode = '42501';
end $f$;
create trigger trg_propina_correcciones_inmutable before update or delete on public.propina_correcciones
  for each row execute function public._propina_correcciones_inmutable();
create trigger trg_propina_correcciones_sin_truncate before truncate on public.propina_correcciones
  for each statement execute function public._propina_correcciones_inmutable();
create trigger trg_propina_correcciones_vistas_inmutable before update or delete on public.propina_correcciones_vistas
  for each row execute function public._propina_correcciones_inmutable();
create trigger trg_propina_correcciones_vistas_sin_truncate before truncate on public.propina_correcciones_vistas
  for each statement execute function public._propina_correcciones_inmutable();

-- ── 2a. Lo ya ajustado de un turno ─────────────────────────────────────────────────────────────
-- Cuenta el movimiento VIVO, como está ahora: borrado o rechazado = 0; si le cambian el monto o el tipo a mano, vale lo nuevo.
-- Lo registrado sin plata («ya estaba pagado», «no se recupera») cuenta por la diferencia anotada.
-- Si el pago al que se le anotó ya no está (borrado o rechazado), lo que no se recuperaba se va con él: se vuelve a pagar la propina
-- corregida. Se mira el neto de ESE pago: bajar con «no se recupera» y volver con «ya estaba pagado» queda en nada, no en +.
create function public._propina_ajustes(p_session uuid)
returns table (cuantos integer, suma numeric, pendientes integer, suma_pendiente numeric, detalle jsonb)
language sql stable security definer set search_path = public, pg_temp as $f$
  select count(*)::integer, coalesce(sum(x.monto), 0), (count(*) filter (where x.estado = 'pendiente'))::integer,
         coalesce(sum(x.monto) filter (where x.estado = 'pendiente'), 0),
         coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'estado', x.estado, 'monto', x.monto) order by x.id), '[]'::jsonb)
    from (select c.id,
                 case when c.movimiento_id is null then 'anotado' else coalesce(m.status, 'borrado') end as estado,
                 case when c.movimiento_id is null then
                           case when v.id is not null or sum(c.diferencia) filter (where c.movimiento_id is null) over (partition by c.pago_id) >= 0 then c.diferencia else 0 end
                      when m.id is null or m.status = 'rechazado' then 0
                      when m.movement_type = 'ingreso' then -m.amount_crc
                      when m.movement_type like 'egreso%' then m.amount_crc
                      else 0 end as monto
            from public.propina_correcciones c left join public.cash_movements m on m.id = c.movimiento_id
            left join public.cash_movements v on v.id = c.pago_id and v.status <> 'rechazado'
           where c.tip_session_id = p_session and c.eleccion is not null) x $f$;

-- ── 2. Cómo está el turno y su pago (una sola fuente para la pantalla y para guardar) ───────────
-- Lo que devuelve es también lo que se compara (huella): si algo de acá cambió desde que la persona lo vio, no se guarda.
create function public._propina_correccion_estado(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $f$
declare
  t         public.tip_sessions%rowtype;
  p         public.cash_movements%rowtype;
  v_clave   text;
  v_ent     jsonb;
  v_elec    numeric;
  v_pagos   integer;
  v_iguales integer;
  v_dia     date;
  v_cerrado boolean := false;
  v_aj      record;
begin
  select * into t from public.tip_sessions where id = p_session;
  if not found then return null; end if;
  -- = propKey de la app (propinaPago.ts): «Propinas turno <fecha> <Mediodía|Noche>»
  v_clave := 'Propinas turno ' || to_char(t.session_date, 'YYYY-MM-DD') || ' '
    || case when t.shift_type in ('AM', 'Mediodía', 'Mañana') then 'Mediodía' when t.shift_type in ('PM', 'Noche') then 'Noche' else t.shift_type end;

  select coalesce(jsonb_agg(jsonb_build_object('employee_id', e.employee_id, 'hours_worked', e.hours_worked, 'tip_amount_crc', e.tip_amount_crc,
           'tip_amount_usd', e.tip_amount_usd, 'covered_role', e.covered_role, 'points', e.points, 'payout_crc', e.payout_crc) order by e.employee_id), '[]'::jsonb),
         round(coalesce(sum(e.tip_amount_crc + e.tip_amount_usd * t.exchange_rate), 0) + t.pool_barra_electronico_crc, 2)
    into v_ent, v_elec
    from public.tip_entries e where e.session_id = t.id;

  select count(*) into v_iguales from public.tip_sessions o
   where o.id <> t.id and o.location_id = t.location_id and o.session_date = t.session_date and o.status = 'closed'
     and (case when o.shift_type in ('AM', 'Mediodía', 'Mañana') then 'AM' when o.shift_type in ('PM', 'Noche') then 'PM' else o.shift_type end)
       = (case when t.shift_type in ('AM', 'Mediodía', 'Mañana') then 'AM' when t.shift_type in ('PM', 'Noche') then 'PM' else t.shift_type end);

  select count(*) into v_pagos from public.cash_movements m
   where m.subcategory = 'Propinas por turno' and m.description = v_clave and m.location_id = t.location_id and m.status <> 'rechazado';
  select * into p from public.cash_movements m
   where m.subcategory = 'Propinas por turno' and m.description = v_clave and m.location_id = t.location_id and m.status <> 'rechazado'
   order by m.created_at desc, m.id desc limit 1;

  if p.id is not null then
    -- el día en que contó: el de su sesión de caja; si no tiene, el día de Costa Rica en que se creó (= propinasPagadasEnFecha)
    v_dia := coalesce((select s.session_date from public.cash_sessions s where s.id = p.session_id),
                      (p.created_at at time zone 'America/Costa_Rica')::date);
    v_cerrado := exists (select 1 from public.cash_cierres_dia c
                          where c.session_date = v_dia and c.location_id = p.location_id and c.tipo = 'completo');
  end if;
  select * into v_aj from public._propina_ajustes(t.id);

  return jsonb_build_object(
    'turno', jsonb_build_object('id', t.id, 'fecha', t.session_date, 'turno', t.shift_type, 'local', t.location_id, 'estado', t.status,
      'exchange_rate', t.exchange_rate, 'pool_efectivo_crc', t.pool_efectivo_crc, 'pool_efectivo_usd', t.pool_efectivo_usd,
      'pool_barra_crc', t.pool_barra_crc, 'pool_barra_electronico_crc', t.pool_barra_electronico_crc, 'pool_total_crc', t.pool_total_crc),
    'entradas', v_ent,
    'electronico', v_elec,
    'pagos', v_pagos,
    'turnos_iguales', v_iguales,
    'caso', case when p.id is null then 'sin_pago' when p.status = 'pendiente' then 'pendiente'
                 when v_cerrado then 'dia_cerrado' else 'dia_abierto' end,
    'pago', case when p.id is null then null else jsonb_build_object('id', p.id, 'monto', p.amount_crc, 'estado', p.status,
      'metodo', p.method, 'caja', p.caja_origen, 'dia', v_dia) end,
    'ajustes', v_aj.suma,
    'correcciones', v_aj.cuantos,
    'ajustes_pendientes', v_aj.pendientes,
    'monto_pendiente', v_aj.suma_pendiente,
    'ajustes_detalle', v_aj.detalle,
    'vigente', case when p.id is null then null else p.amount_crc + v_aj.suma end);
end $f$;

-- ── 3. A qué día va la plata que se mueve ahora ───────────────────────────────────────────────
-- Con una Caja Diaria abierta en el local, a esa (es la caja de donde sale, igual que «Pagar ahora»); si no, a hoy en CR.
-- `sin_cerrar`: un día ANTERIOR con caja cerrada y sin cierre completo. Ese conteo todavía no se hizo y ya encontraría
-- la plata movida: en efectivo no se deja hasta cerrarlo.
create function public._propina_correccion_caja(p_local text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $f$
  with abierta as (
    select s.id, s.session_date, s.shift_type from public.cash_sessions s
     where s.location_id = p_local and s.status = 'open'
       and not exists (select 1 from public.cash_cierres_dia c where c.session_date = s.session_date and c.location_id = p_local and c.tipo = 'completo')
     order by s.created_at desc limit 1),
  dia as (select coalesce((select session_date from abierta), (now() at time zone 'America/Costa_Rica')::date) as d)
  select jsonb_build_object('session_id', (select id from abierta), 'turno', (select shift_type from abierta), 'dia', dia.d,
    'sin_cerrar', (select max(s.session_date) from public.cash_sessions s
                    where s.location_id = p_local and s.status = 'closed' and s.session_date < dia.d and s.session_date >= dia.d - 30
                      and not exists (select 1 from public.cash_cierres_dia c where c.session_date = s.session_date and c.location_id = p_local and c.tipo = 'completo')))
    from dia $f$;

-- ── 4. Quién puede ───────────────────────────────────────────────────────────────────────────
create function public._propina_correccion_permiso(p_session uuid) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $f$
declare v_local text;
begin
  if auth.uid() is null or public.get_my_role() is null or public.get_my_role()::text not in ('owner', 'manager') then
    raise exception 'Solo el encargado o el dueño corrige un turno de propinas cerrado.' using errcode = '42501';
  end if;
  select location_id into v_local from public.tip_sessions where id = p_session;
  if v_local is null or not public.puede_ver_local(v_local) then
    raise exception 'Ese turno no existe o es de otro local.' using errcode = '42501';
  end if;
end $f$;

create function public.propina_correccion_previa(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $f$
declare v jsonb;
begin
  perform public._propina_correccion_permiso(p_session);
  v := public._propina_correccion_estado(p_session);
  return v || jsonb_build_object('huella', md5(v::text), 'caja', public._propina_correccion_caja(v#>>'{turno,local}'));
end $f$;

-- ── 5. Corregir: todo o nada ───────────────────────────────────────────────────────────────────
create function public.propina_turno_corregir(
  p_id             uuid,      -- id del pedido (del aparato): repetirlo devuelve lo mismo
  p_session        uuid,
  p_huella         text,      -- la de propina_correccion_previa: lo que la persona vio
  p_personas       jsonb,     -- [{employee_id, hours_worked, tip_amount_crc, tip_amount_usd, covered_role, points, payout_crc}]
  p_quitar         uuid[],    -- las que estaban y ya no
  p_pozos          jsonb,     -- {pool_efectivo_crc, pool_efectivo_usd, pool_barra_crc, pool_barra_electronico_crc, pool_total_crc}
  p_motivo         text default null,
  p_eleccion       text default null,
  p_confirma_monto boolean default false
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '6s' as $f$
declare
  v_uid     uuid := auth.uid();
  v_motivo  text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_pedido  text;
  v_ya      public.propina_correcciones%rowtype;
  v_antes   jsonb;
  v_despues jsonb;
  v_caja    jsonb;
  v_caso    text;
  v_pago    uuid;
  v_elec_a  numeric;
  v_elec    numeric;
  v_vig     numeric;
  v_dif     numeric := 0;
  v_mov     uuid;
  v_tc      numeric;
  v_total   numeric;
  v_p       jsonb;
  v_n       integer;
  v_pagado  numeric;
  v_monto   numeric;
begin
  perform public._propina_correccion_permiso(p_session);
  if p_id is null or p_huella is null or p_personas is null or p_pozos is null
     or jsonb_typeof(p_personas) <> 'array' or jsonb_typeof(p_pozos) <> 'object' then
    raise exception 'Faltan datos de la corrección.' using errcode = '22023';
  end if;
  v_pedido := md5(jsonb_build_array(p_session, p_huella, p_personas, to_jsonb(p_quitar), p_pozos, v_motivo, p_eleccion)::text);

  -- Nadie sella ni deshace un cierre mientras se decide si el día está cerrado (dura lo que dura esta transacción).
  lock table public.cash_cierres_dia in share mode;
  perform 1 from public.tip_sessions where id = p_session for update;

  -- El mismo pedido otra vez (doble toque, respuesta perdida): lo que ya quedó. Con otros datos, no se confunde.
  select * into v_ya from public.propina_correcciones where id = p_id;
  if found then
    if v_ya.pedido <> v_pedido or v_ya.hecho_por <> v_uid then
      raise exception 'Este cambio ya se había guardado con otros datos. Volvé a abrir el turno y revisalo.' using errcode = 'PC007';
    end if;
    return jsonb_build_object('estado', 'listo', 'repetido', true, 'caso', v_ya.caso, 'diferencia', v_ya.diferencia, 'eleccion', v_ya.eleccion, 'movimiento_id', v_ya.movimiento_id);
  end if;

  -- El pago del turno, los pagos y los ajustes anteriores, bloqueados ANTES de leer cómo está todo.
  v_antes := public._propina_correccion_estado(p_session);
  perform 1 from public.cash_movements m
    where m.id = nullif(v_antes#>>'{pago,id}', '')::uuid
       or m.id in (select unnest(array[c.movimiento_id, c.pago_id]) from public.propina_correcciones c where c.tip_session_id = p_session)
    order by m.id for update;
  v_antes := public._propina_correccion_estado(p_session);
  if md5(v_antes::text) <> p_huella then
    raise exception 'Este turno, su pago o el cierre cambiaron en otro aparato. No se guardó nada: volvé a abrirlo.' using errcode = 'PC001';
  end if;
  if v_antes#>>'{turno,estado}' <> 'closed' then
    raise exception 'Este turno de propinas está abierto: se corrige en la pestaña del turno.' using errcode = '22023';
  end if;

  -- ── Lo que se va a guardar, revisado antes de escribir ──
  select coalesce(jsonb_agg(jsonb_build_object('employee_id', x.employee_id, 'horas', round(x.hours_worked, 2), 'crc', round(coalesce(x.tip_amount_crc, 0), 2),
           'usd', round(coalesce(x.tip_amount_usd, 0), 2), 'cubre', nullif(x.covered_role, '')::public.user_role::text,
           'puntos', round(coalesce(x.points, 0), 4), 'pago', round(x.payout_crc))), '[]'::jsonb) into v_p
    from jsonb_to_recordset(p_personas) as x(employee_id uuid, hours_worked numeric, tip_amount_crc numeric, tip_amount_usd numeric, covered_role text, points numeric, payout_crc numeric);
  select count(*) into v_n from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric);
  if v_n = 0 or v_n <> (select count(distinct employee_id) from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric))
     or exists (select 1 from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric) where (horas > 0 and horas < 100 and crc >= 0 and crc < 1e10 and usd >= 0 and usd < 1e8 and puntos >= 0 and puntos < 1e6 and pago >= 0 and pago < 1e10) is not true) then
    raise exception 'Revisá las horas y los montos: hay alguno vacío, repetido o negativo.' using errcode = '22023';
  end if;
  -- Todas las personas que estaban tienen que venir: o siguen, o se sacan a propósito. Ninguna se pierde sin querer.
  if exists (select 1 from public.tip_entries e where e.session_id = p_session
               and e.employee_id not in (select employee_id from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric)) and not (e.employee_id = any (coalesce(p_quitar, '{}'))))
     or exists (select 1 from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric) where employee_id = any (coalesce(p_quitar, '{}'))) then
    raise exception 'Falta alguna persona que estaba en el turno. No se guardó nada: volvé a abrirlo.' using errcode = '22023';
  end if;
  select (v_antes#>>'{turno,exchange_rate}')::numeric into v_tc;
  if (select bool_and((k.v >= 0 and k.v < 1e10) is true) from (values ((p_pozos->>'pool_efectivo_crc')::numeric), ((p_pozos->>'pool_efectivo_usd')::numeric),
        ((p_pozos->>'pool_barra_crc')::numeric), ((p_pozos->>'pool_barra_electronico_crc')::numeric), ((p_pozos->>'pool_total_crc')::numeric)) k(v)) is not true then
    raise exception 'Revisá los pozos: hay alguno vacío o negativo.' using errcode = '22023';
  end if;
  -- El reparto lo hace la app (tipCalculations.ts); acá se comprueba que cierre: el total es el de sus partes y se reparte entero.
  v_total := (p_pozos->>'pool_efectivo_crc')::numeric + (p_pozos->>'pool_efectivo_usd')::numeric * v_tc
           + (p_pozos->>'pool_barra_crc')::numeric + (p_pozos->>'pool_barra_electronico_crc')::numeric
           + coalesce((select sum(t.crc + t.usd * v_tc) from jsonb_to_recordset(v_p) as t(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric) join public.employees e on e.id = t.employee_id
                        where coalesce(t.cubre, e.role::text) not in ('barman', 'barback')), 0);
  select sum(pago) into v_pagado from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric);
  if abs(v_total - (p_pozos->>'pool_total_crc')::numeric) > 1 or abs(v_total - v_pagado) > v_n + 1 then
    raise exception 'El reparto no suma el total del pozo. No se guardó nada: volvé a abrir el turno.' using errcode = '22023';
  end if;

  v_caso   := v_antes->>'caso';
  v_pago   := nullif(v_antes#>>'{pago,id}', '')::uuid;
  v_elec_a := (v_antes->>'electronico')::numeric;
  v_vig    := (v_antes->>'vigente')::numeric;

  -- ── Propinas ──
  delete from public.tip_entries where session_id = p_session and employee_id = any (coalesce(p_quitar, '{}'));
  insert into public.tip_entries as e (session_id, employee_id, hours_worked, tip_amount_crc, tip_amount_usd, covered_role, points, payout_crc)
    select p_session, employee_id, horas, crc, usd, cubre, puntos, pago from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric)
  on conflict (session_id, employee_id) do update set hours_worked = excluded.hours_worked, tip_amount_crc = excluded.tip_amount_crc,
    tip_amount_usd = excluded.tip_amount_usd, covered_role = excluded.covered_role, points = excluded.points, payout_crc = excluded.payout_crc;
  update public.tip_sessions set
    pool_efectivo_crc = (p_pozos->>'pool_efectivo_crc')::numeric, pool_efectivo_usd = (p_pozos->>'pool_efectivo_usd')::numeric,
    pool_barra_crc = (p_pozos->>'pool_barra_crc')::numeric, pool_barra_electronico_crc = round((p_pozos->>'pool_barra_electronico_crc')::numeric, 2),
    pool_total_crc = (p_pozos->>'pool_total_crc')::numeric
   where id = p_session;

  -- ── Caja: el monto sale de lo que QUEDÓ guardado, nunca del aparato ──
  v_despues := public._propina_correccion_estado(p_session);
  v_elec := (v_despues->>'electronico')::numeric;
  -- Hay algo que resolver en Caja si cambió el electrónico, o si una corrección anterior quedó sin su plata (la rechazaron o borraron).
  if v_pago is not null and (v_elec <> v_elec_a or (v_antes->>'correcciones')::int > 0) then
    v_dif := v_elec - v_vig;
  end if;
  -- Un ajuste pendiente puede terminar pagado o rechazado: mientras tanto no se sabe cuánto se pagó, y no se mide otra diferencia.
  if (v_antes->>'ajustes_pendientes')::int > 0 and (v_elec <> v_elec_a or v_dif <> 0) then
    raise exception 'Hay una transferencia de ajuste pendiente: aprobala o rechazala primero.' using errcode = 'PC008';
  end if;
  if v_dif <> 0 and ((v_antes->>'pagos')::int > 1 or (v_antes->>'turnos_iguales')::int > 0) then
    raise exception 'Ese día y turno está repetido en Caja o en Propinas, y no se sabe qué pago corregir. Dejá uno solo y volvé a intentar.' using errcode = 'PC005';
  end if;

  -- Lo anotado sin movimiento no es plata que salió o entró por Caja: restarlo del pago lo dejaría en un monto que nadie pagó.
  -- Con el día cerrado sí se resuelve (se elige qué pasó, y el pago no se toca). Va antes que el freno de abajo: acá no hay ajuste que borrar.
  if v_caso in ('pendiente', 'dia_abierto') and v_dif <> 0 and (select coalesce(sum((a->>'monto')::numeric), 0) from jsonb_array_elements(v_antes->'ajustes_detalle') a where a->>'estado' = 'anotado') <> 0 then
    if v_caso = 'pendiente' then
      raise exception 'Este turno tiene una diferencia anotada que no pasó por Caja, y su pago está pendiente. Si ya se pagó, marcalo pagado en Caja, cerrá el día si falta y corregí ahí. Si nunca se pagó, rechazalo en Caja y corregí de nuevo.' using errcode = 'PC009';
    end if;
    raise exception 'Cerrá primero el día y corregí ahí. Este turno tiene una diferencia anotada que no pasó por Caja (su pago es del %).', v_antes#>>'{pago,dia}' using errcode = 'PC009';
  end if;

  -- Lo que queda por pagar (o el pago que se cambia) es el electrónico menos lo ya ajustado: nunca menos que cero.
  if v_caso <> 'dia_cerrado' and (v_elec <> v_elec_a or v_dif <> 0) and v_elec < (v_antes->>'ajustes')::numeric then
    raise exception 'Los ajustes que ya se pagaron en Caja son más que esta propina. Revisalos primero en Movimientos.' using errcode = 'PC005';
  end if;
  if v_caso in ('pendiente', 'dia_abierto') then
    if p_eleccion is not null then
      raise exception 'La caja de ese día no está cerrada: no hace falta elegir qué pasó con la plata.' using errcode = 'PC001';
    end if;
    if v_dif <> 0 then
      v_monto := v_elec - (v_antes->>'ajustes')::numeric;
      update public.cash_movements set amount_crc = v_monto where id = v_pago;
    end if;
  elsif v_caso = 'dia_cerrado' then
    if v_motivo is null then
      raise exception 'Escribí el motivo de la corrección.' using errcode = 'PC004';
    end if;
    if v_dif = 0 and p_eleccion is not null then
      raise exception 'No hay diferencia de plata: no hace falta elegir.' using errcode = 'PC001';
    end if;
    if (v_dif > 0 and (p_eleccion in ('efectivo_hoy', 'transferencia', 'ya_pagado')) is not true)
       or (v_dif < 0 and (p_eleccion in ('devuelto_efectivo', 'no_se_recupera')) is not true) then
      raise exception 'Elegí qué pasó con la diferencia.' using errcode = 'PC002';
    end if;
    if v_dif > v_vig and p_confirma_monto is not true then
      raise exception 'La diferencia es más grande que todo lo que se pagó. Confirmá el monto.' using errcode = 'PC003';
    end if;
    if v_dif <> 0 and p_eleccion in ('efectivo_hoy', 'transferencia', 'devuelto_efectivo') then
      v_caja := public._propina_correccion_caja(v_antes#>>'{turno,local}');
      if p_eleccion <> 'transferencia' and v_caja->>'sin_cerrar' is not null then
        raise exception 'Falta el cierre del día %. Cerralo primero: si no, ese conteo no va a cuadrar por esta plata.', v_caja->>'sin_cerrar' using errcode = 'PC006';
      end if;
      v_mov := gen_random_uuid();
      insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency,
        description, subcategory, method, caja_origen, shift, status, location_id)
      values (v_mov, p_id, (v_caja->>'session_id')::uuid, v_uid,
        case when v_dif > 0 then 'egreso_personal' else 'ingreso' end, abs(v_dif), 0, 'CRC',
        'Ajuste de propina del ' || (v_antes#>>'{turno,fecha}') || ' ' || case when v_antes#>>'{turno,turno}' in ('AM', 'Mediodía', 'Mañana') then 'Mediodía' else 'Noche' end
          || case when v_dif > 0 then ' (se paga la diferencia)' else ' (devuelto en efectivo)' end,
        'Ajuste de propinas',
        case when p_eleccion = 'transferencia' then 'Transferencia' else 'Efectivo' end,
        case when p_eleccion = 'transferencia' then 'Banco' else 'Registradora' end,
        coalesce(v_caja->>'turno', ''),
        case when p_eleccion = 'transferencia' then 'pendiente' else 'aprobado' end,   -- toda transferencia nace pendiente
        v_antes#>>'{turno,local}');
    end if;
  elsif p_eleccion is not null then
    raise exception 'Ese turno no tiene pago en Caja: no hace falta elegir qué pasó con la plata.' using errcode = 'PC001';
  end if;

  insert into public.propina_correcciones (id, tip_session_id, location_id, turno_fecha, turno, caso, dia_caja, pago_id, electronico_antes, electronico_despues,
    pagado_antes, diferencia, eleccion, movimiento_id, motivo, antes, despues, pedido, hecho_por, hecho_rol)
  values (p_id, p_session, v_antes#>>'{turno,local}', (v_antes#>>'{turno,fecha}')::date, v_antes#>>'{turno,turno}', v_caso, (v_antes#>>'{pago,dia}')::date, v_pago,
    v_elec_a, v_elec, v_vig, v_dif, p_eleccion, v_mov, v_motivo,
    jsonb_build_object('turno', v_antes->'turno', 'entradas', v_antes->'entradas', 'pago', v_antes->'pago'),
    jsonb_build_object('turno', v_despues->'turno', 'entradas', v_despues->'entradas'),
    v_pedido, v_uid, public.get_my_role()::text);
  return jsonb_build_object('estado', 'listo', 'repetido', false, 'caso', v_caso, 'diferencia', v_dif, 'eleccion', p_eleccion, 'movimiento_id', v_mov);
end $f$;

-- ── 6. Aviso al dueño (Inicio) ─────────────────────────────────────────────────────────────────
create function public.propina_correcciones_por_ver() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $f$
begin
  if public.get_my_role() is distinct from 'owner'::public.user_role then
    raise exception 'Este aviso es del dueño.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'local', c.location_id, 'fecha', c.turno_fecha, 'turno', c.turno, 'pagado_antes', c.pagado_antes,
             'electronico_despues', c.electronico_despues, 'diferencia', c.diferencia, 'eleccion', c.eleccion, 'motivo', c.motivo, 'quien', p.full_name, 'en', c.hecho_en) order by c.hecho_en desc)
    from public.propina_correcciones c left join public.profiles p on p.id = c.hecho_por
   where c.caso = 'dia_cerrado' and c.hecho_por <> auth.uid() and public.puede_ver_local(c.location_id)
     and not exists (select 1 from public.propina_correcciones_vistas v where v.correccion_id = c.id and v.visto_por = auth.uid())), '[]'::jsonb);
end $f$;

create function public.propina_correccion_vista(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $f$
begin
  if public.get_my_role() is distinct from 'owner'::public.user_role
     or not exists (select 1 from public.propina_correcciones c where c.id = p_id and public.puede_ver_local(c.location_id)) then
    raise exception 'Este aviso es del dueño.' using errcode = '42501';
  end if;
  insert into public.propina_correcciones_vistas (correccion_id, visto_por) values (p_id, auth.uid()) on conflict do nothing;
end $f$;

-- ── 6b. Lo ya ajustado, para «Propinas por pagar» ───────────────────────────────────────────────
-- Un turno que vuelve a quedar sin pago (borraron o rechazaron el viejo) se paga por el electrónico MENOS esto.
create function public.propina_ajustes_desde(p_desde date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $f$
begin
  if public.get_my_role() is null or public.get_my_role()::text not in ('owner', 'manager', 'cajero', 'contador') then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_object_agg(t.id, a.suma)
    from (select distinct c.tip_session_id as id from public.propina_correcciones c
           where c.turno_fecha >= p_desde and public.puede_ver_local(c.location_id)) t
    cross join lateral public._propina_ajustes(t.id) a where a.suma <> 0), '{}'::jsonb);
end $f$;

-- ── 7. Permisos ────────────────────────────────────────────────────────────────────────────────
revoke all on function public._propina_correcciones_inmutable(), public._propina_correccion_estado(uuid), public._propina_correccion_caja(text),
  public._propina_correccion_permiso(uuid), public._propina_ajustes(uuid) from public, anon, authenticated;
revoke all on function public.propina_correccion_previa(uuid), public.propina_correcciones_por_ver(), public.propina_correccion_vista(uuid), public.propina_ajustes_desde(date),
  public.propina_turno_corregir(uuid, uuid, text, jsonb, uuid[], jsonb, text, text, boolean) from public, anon;
grant execute on function public.propina_correccion_previa(uuid), public.propina_correcciones_por_ver(), public.propina_correccion_vista(uuid), public.propina_ajustes_desde(date),
  public.propina_turno_corregir(uuid, uuid, text, jsonb, uuid[], jsonb, text, text, boolean) to authenticated;
comment on function public.propina_turno_corregir(uuid, uuid, text, jsonb, uuid[], jsonb, text, text, boolean) is
  'Mig 318. Corrige un turno de propinas cerrado en una sola transacción. Si su pago contó en un día con cierre completo, no lo toca: pide motivo y elección, y si hubo plata crea un movimiento aparte.';

commit;
