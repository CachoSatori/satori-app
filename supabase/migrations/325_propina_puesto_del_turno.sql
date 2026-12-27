-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 325 · Un turno de propinas cerrado conserva el puesto y los puntos con que se cerró    ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ PLATA del personal: lleva la firma del dueño antes del merge, y la excepción I5 (vuelve a definir propina_turno_corregir, de
-- la 318, con sus mismas dos escrituras a cash_movements; ninguna nueva). El disparador nuevo sobre cash_movements no escribe: solo rechaza.
--
-- 1. tip_entries guarda con qué puesto y con cuántos puntos por hora entró cada persona al reparto. Lo escribe la BASE al pasar el
--    turno a cerrado: el cierre de la app no cambia, y una app vieja también deja el puesto. Si algo no cuadra, el dato queda
--    vacío y el turno cierra igual.
-- 2. Los turnos ya cerrados: se cargan solo los que se reproducen al colón con lo guardado. Si el puesto es ambiguo (dos valían lo
--    mismo, aunque uno sea el de hoy), quedan los puntos y el puesto vacío. No cambia puntos, pagos, pozos ni updated_at.
-- 3. propina_turno_corregir suma el pozo y revisa los puntos con el puesto de ESE turno, no con el de hoy; y no acepta plata que nadie cobraría.
-- 4. Un turno cerrado no se escribe por la API: ni el cajero ni nadie. Se corrige con propina_turno_corregir (318) y se elimina con
--    propina_turno_eliminar: con motivo y registro, y nunca si está pagado, si tiene ajustes en Caja o si la caja de ese día cerró. Un pago que llega después no entra.
--    Dos excepciones: repetir lo mismo que ya está (reintento de un cierre sin respuesta) y lo que faltaba subir de la cola del
--    mismo aparato que cerró, solo si completa ese cierre (_propina_completa_cierre).
-- 5. tip_entries respeta el local, como tip_sessions desde la 091.
--
-- NO toca: tipCalculations, cashUtils, cierrePozo, la cuenta del cierre de caja, ni ningún movimiento de Caja. Sin pg_net.
-- Vuelta atrás: scripts/sql/325_rollback.sql. Pruebas: scripts/sql/325_pruebas.py y 325_concurrencia.sh.

begin;
set local lock_timeout = '5s';

do $guarda325$
declare r record;
begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'propina_turno_eliminar')
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tip_entries' and column_name in ('rol_cierre', 'rol_cierre_origen', 'pts_rol_cierre')) then
    raise exception '325: ya está aplicada (o a medias): se para sin tocar nada';
  end if;
  -- Tras una vuelta atrás con turnos eliminados, el registro sigue: se reusa, si es el mismo.
  if to_regclass('public.propina_turnos_eliminados') is not null and (select string_agg(column_name || ' ' || data_type, ', ' order by ordinal_position) from information_schema.columns
       where table_schema = 'public' and table_name = 'propina_turnos_eliminados') is distinct from
     'id uuid, tip_session_id uuid, location_id text, turno_fecha date, turno text, motivo text, antes jsonb, hecho_por uuid, hecho_rol text, hecho_en timestamp with time zone' then
    raise exception '325: ya hay un propina_turnos_eliminados y no es el de esta migración: se para sin tocar nada';
  end if;
  -- R13: las dos funciones que se reemplazan tienen que ser las de la 318
  for r in select * from (values ('public._propina_correccion_estado(uuid)', 'a07b-03499f404f9f8104982fd3a4adde'),
                                 ('public.propina_turno_corregir(uuid,uuid,text,jsonb,uuid[],jsonb,text,text,boolean)', '6b57-22bcd9f733daa9f6ae4177fa38c8')) x(f, h) loop
    if (select md5(prosrc) from pg_proc where oid = to_regprocedure(r.f)) is distinct from replace(r.h, '-', '') then
      raise exception '325: % no es la de la 318: se para sin tocar nada', r.f;
    end if;
  end loop;
  if (select array_agg(policyname::text order by policyname::text collate "C") from pg_policies where schemaname = 'public' and tablename = 'tip_entries')
     is distinct from array['tip_entries_lee_gestion', 'tip_entries_lee_lo_propio', 'tip_entries_op_write'] then
    raise exception '325: las políticas de tip_entries no son las de la 192: se para sin tocar nada';
  end if;
end $guarda325$;

-- ── 1. El puesto y los puntos del turno, en cada fila ──────────────────────────────────────
alter table public.tip_entries
  add column rol_cierre public.user_role,
  add column rol_cierre_origen text,
  add column pts_rol_cierre numeric(8,4),
  add constraint tip_entries_rol_cierre_origen check ((rol_cierre is null) = (rol_cierre_origen is null) and (rol_cierre_origen is null or rol_cierre_origen in ('cierre', 'deducido', 'correccion')));
comment on column public.tip_entries.rol_cierre is 'Mig 325. Puesto con que entró al reparto (el que cubrió o el suyo de ese día). Vacío = no se sabe con certeza: nunca se completa con el de hoy. De quien cubrió, su puesto propio de ese día no consta.';
comment on column public.tip_entries.rol_cierre_origen is 'Mig 325. cierre = lo escribió la base al cerrar · deducido = turno viejo, de lo guardado, con un solo puesto posible · correccion = lo dijo quien corrigió el turno.';
comment on column public.tip_entries.pts_rol_cierre is 'Mig 325. Puntos por hora con que entró al reparto (points / hours_worked).';

-- ── 2. Los turnos ya cerrados ───────────────────────────────────────────────────────────────
-- La misma regla que puestoDelTurno.ts (#691), en su parte más estricta: ante la duda, sin puesto. Los anteriores al 19-may son la carga
-- inicial: ahí `points` no son puntos. updated_at queda como estaba: es lo único que dice cuándo se regrabó un turno.
alter table public.tip_entries disable trigger user;
with t as (
  select s.id, s.pool_total_crc as pozo, s.pool_barra_crc + s.pool_barra_electronico_crc as barra
    from public.tip_sessions s where s.status::text = 'closed' and s.session_date >= date '2026-05-19' and s.pool_total_crc is not null),
f as (
  select t.id as turno, t.pozo, t.barra, e.id, e.hours_worked as h, e.points as pt, e.payout_crc as pago, nullif(e.covered_role, '') as cubre, m.role::text as hoy,
         e.tip_amount_crc > 0 or e.tip_amount_usd > 0 as propia, round(e.points / nullif(e.hours_worked, 0), 4) as pts,
         sum(e.points) over w as puntos, bool_or(e.points is null or e.payout_crc is null or e.hours_worked <= 0) over w as falta
    from t join public.tip_entries e on e.session_id = t.id join public.employees m on m.id = e.employee_id
  window w as (partition by t.id)),
g as (
  select f.*, (f.pozo - f.barra) / nullif(f.puntos, 0) as tasa,
         case when f.barra > 0 then f.pago - f.pt * ((f.pozo - f.barra) / nullif(f.puntos, 0)) > 0.500001 when f.propia then false end as en_barra
    from f where not f.falta and f.puntos > 0),
c as (
  select g.*, coalesce(sum(g.h) filter (where g.en_barra) over (partition by g.turno), 0) as h_barra from g),
bien as (   -- con esto se reparte exactamente lo pagado, persona por persona
  select c.*, bool_and(abs(pt * tasa + case when en_barra then h * barra / nullif(h_barra, 0) else 0 end - pago) <= 0.500001) over (partition by turno) as reproduce   -- lo pagado es entero: es su redondeo
    from c),
vale as (select r.role::text as rol, r.points as pts from public.role_tip_points r),
-- `en_duda`: puestos de hoy de quienes no entraron con lo que hoy valen. A la persona le cambiaron el puesto, o al puesto los puntos: no se sabe.
p as (
  select c.*, array_agg(c.hoy) filter (where c.cubre is null and v.pts is distinct from c.pts) over (partition by c.turno) as en_duda
    from bien c left join vale v on v.rol = c.hoy where c.reproduce),
-- Los puestos que calzan con lo guardado: los que hoy valen esos puntos, y los que están en duda en ese turno.
posible as (
  select p.turno, p.id, p.pts, r.rol, v.pts is not distinct from p.pts as vale, count(*) over (partition by p.id) as cuantos, bool_or(v.pts = p.pts) over (partition by p.id) as alguno_vale
    from p cross join unnest(array['salonero', 'barman', 'barback', 'runner', 'cocina', 'cajero', 'manager']) as r(rol) left join vale v on v.rol = r.rol
   where case when p.cubre is not null then r.rol = p.cubre
              else (p.en_barra is null or p.en_barra = (r.rol in ('barman', 'barback'))) and (v.pts is not distinct from p.pts or r.rol = any (coalesce(p.en_duda, '{}'))) end),
-- Quien solo pudo tener uno fija lo que valía ese puesto ese turno. Si alguien entró con puntos que hoy no vale ninguno de los suyos,
-- cambiaron los puntos de algún puesto y pudo ser cualquiera: de ese turno no se guarda ningún puesto deducido.
queda as (
  select x.id, count(*) filter (where x.cabe) as cuantos, min(x.rol) filter (where x.cabe) as rol, bool_and(x.vale) filter (where x.cabe) as vale, bool_or(x.cambio) as cambio
    from (select q.*, coalesce(min(q.pts) filter (where q.cuantos = 1) over w = q.pts and max(q.pts) filter (where q.cuantos = 1) over w = q.pts, true) as cabe,
                 bool_or(q.alguno_vale is not true) over (partition by q.turno) as cambio
            from posible q window w as (partition by q.turno, q.rol)) x group by x.id),
puesto as (
  select p.id, p.pts, coalesce(p.cubre, case when q.cuantos = 1 and q.vale and not q.cambio and not bool_or(q.id is null) over (partition by p.turno) then q.rol end)::public.user_role as rol
    from p left join queda q using (id))
update public.tip_entries e set pts_rol_cierre = puesto.pts, rol_cierre = puesto.rol, rol_cierre_origen = case when puesto.rol is not null then 'deducido' end
  from puesto where puesto.id = e.id;
alter table public.tip_entries enable trigger user;

-- ── 3. Al cerrar un turno ─────────────────────────────────────────────────────────────────────
-- Se guarda el puesto solo si explica lo que se repartió: sus puntos dan los de la fila y, si hubo barra, cobró barra quien estaba ahí.
-- Si la ficha de la persona se tocó con el turno abierto y otro puesto vale lo mismo, no se sabe con cuál repartió la pantalla: queda vacío.
create function public._propina_foto_cierre() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $f$
begin
  begin
    perform 1 from public.tip_entries where session_id = new.id order by id for update;   -- si alguien está guardando una fila, se espera y se mira cómo quedó
    with f as (
      select e.id, e.points as pt, e.payout_crc as pago, nullif(e.covered_role, '') as cubre, coalesce(nullif(e.covered_role, ''), m.role::text) as rol, r.points as pts,
             e.points = round(e.hours_worked * r.points, 4) as calza, m.updated_at >= new.created_at as tocada, e.tip_amount_crc > 0 or e.tip_amount_usd > 0 as propia,
             new.pool_barra_crc + new.pool_barra_electronico_crc as barra, sum(e.points) over () as puntos, bool_or(e.points is null or e.payout_crc is null) over () as falta
        from public.tip_entries e join public.employees m on m.id = e.employee_id
        left join public.role_tip_points r on r.role::text = coalesce(nullif(e.covered_role, ''), m.role::text)
       where e.session_id = new.id),
    g as (
      select f.*, (f.calza and not f.falta and f.puntos > 0
               and (f.barra <= 0 or (f.pago - f.pt * ((new.pool_total_crc - f.barra) / nullif(f.puntos, 0)) > 0.500001) = (f.rol in ('barman', 'barback')))) is true as consta,
             f.cubre is null and f.tocada and exists (select 1 from public.role_tip_points o where o.points = f.pts and o.role::text <> f.rol
               and (f.barra <= 0 and not f.propia or (o.role::text in ('barman', 'barback')) = (f.rol in ('barman', 'barback')))) as dudoso
        from f)
    update public.tip_entries e set rol_cierre = case when g.consta and not g.dudoso then g.rol::public.user_role end,
           rol_cierre_origen = case when g.consta and not g.dudoso then 'cierre' end, pts_rol_cierre = case when g.consta then g.pts end
      from g where g.id = e.id;
  exception when others then
    raise warning '325: el turno % cerró sin guardar los puestos: %', new.id, sqlerrm;   -- cerrar es más importante que la foto
  end;
  return null;
end $f$;
create trigger trg_tip_sessions_foto_cierre after update of status on public.tip_sessions
  for each row when (old.status::text = 'open' and new.status::text = 'closed') execute function public._propina_foto_cierre();

-- ── 4. Corregir con el puesto de ese turno (reemplaza las dos de la 318) ───────────────────────────
create or replace function public._propina_correccion_estado(p_session uuid) returns jsonb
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
           'tip_amount_usd', e.tip_amount_usd, 'covered_role', e.covered_role, 'points', e.points, 'payout_crc', e.payout_crc,
           'rol_cierre', e.rol_cierre, 'rol_cierre_origen', e.rol_cierre_origen, 'pts_rol_cierre', e.pts_rol_cierre) order by e.employee_id), '[]'::jsonb),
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

create or replace function public.propina_turno_corregir(
  p_id             uuid,      -- id del pedido (del aparato): repetirlo devuelve lo mismo
  p_session        uuid,
  p_huella         text,      -- la de propina_correccion_previa: lo que la persona vio
  p_personas       jsonb,     -- [{employee_id, hours_worked, tip_amount_crc, tip_amount_usd, covered_role, points, payout_crc, rol, rol_confirmado}]
                              -- rol: el puesto con que entró al reparto · rol_confirmado: lo dijo quien corrige, porque no constaba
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
  v_q       jsonb;   -- v_p con el puesto y los puntos de cada persona en ese turno
  v_quien   text;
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
           'puntos', round(coalesce(x.points, 0), 4), 'pago', round(x.payout_crc),
           'rol', nullif(x.rol, '')::public.user_role::text, 'dicho', coalesce(x.rol_confirmado, false))), '[]'::jsonb) into v_p
    from jsonb_to_recordset(p_personas) as x(employee_id uuid, hours_worked numeric, tip_amount_crc numeric, tip_amount_usd numeric, covered_role text, points numeric, payout_crc numeric, rol text, rol_confirmado boolean);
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
  -- El puesto y los puntos son los de ESE turno, no los de hoy (325). Quien sigue como estaba: su puesto guardado y sus puntos de
  -- entonces. Quien se agregó o cambió de cobertura: los puntos que tuvo ese puesto ese turno; si no consta que alguien lo tuviera, valen los de hoy o los de
  -- alguien de ese turno cuyo puesto no consta.
  -- Un puesto que no consta (sin guardar, el propio de quien había cubierto otro, o el de alguien que se agrega) se usa para esta
  -- cuenta y queda sin guardar, salvo que quien corrige lo haya confirmado.
  with de_ese as (   -- lo que valía cada puesto ese turno, según todos los que estaban (también quien ahora se saca o cambia); rol vacío = no consta
    select distinct coalesce(nullif(a.covered_role, ''), a.rol_cierre) as rol, coalesce(a.pts_rol_cierre, round(a.points / nullif(a.hours_worked, 0), 4)) as pts
      from jsonb_to_recordset(v_antes->'entradas') as a(hours_worked numeric, covered_role text, points numeric, rol_cierre text, pts_rol_cierre numeric)),
  p as (
    select x.*, e.full_name, e.role::text as hoy, a.employee_id is not null and x.cubre is not distinct from nullif(a.covered_role, '') as sigue,
           a.rol_cierre as era, a.rol_cierre_origen as era_origen, coalesce(a.pts_rol_cierre, round(a.points / nullif(a.hours_worked, 0), 4)) as era_pts
      from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric, rol text, dicho boolean)
      join public.employees e on e.id = x.employee_id
      left join jsonb_to_recordset(v_antes->'entradas') as a(employee_id uuid, hours_worked numeric, covered_role text, points numeric, rol_cierre text, rol_cierre_origen text, pts_rol_cierre numeric)
        on a.employee_id = x.employee_id),
  q as (
    select p.*, coalesce(p.cubre, case when p.sigue then p.era end, p.rol, p.hoy) as puesto,
           round(p.puntos / p.horas, 4) as por_hora from p)
  select jsonb_agg(jsonb_build_object('employee_id', q.employee_id, 'horas', q.horas, 'crc', q.crc, 'usd', q.usd, 'cubre', q.cubre, 'puntos', q.puntos, 'pago', q.pago,
           'rol', q.puesto, 'pts', q.por_hora,
           'guarda', case when q.cubre is not null or q.sigue and q.era is not null or q.dicho then q.puesto end,
           'origen', case when q.sigue and q.era is not null then q.era_origen when q.cubre is not null or q.dicho then 'correccion' end)),
         string_agg(q.full_name, ', ' order by q.full_name) filter (where (
           (q.rol is null or q.rol = q.puesto)
           and case when q.sigue and q.era_pts is not null then q.puntos = round(q.horas * q.era_pts, 4)
                    when exists (select 1 from de_ese d where d.rol = q.puesto) then exists (select 1 from de_ese d where d.rol = q.puesto and q.puntos = round(q.horas * d.pts, 4))
                    else q.puntos = round(q.horas * coalesce((select r.points from public.role_tip_points r where r.role::text = q.puesto), 0), 4)
                      or exists (select 1 from de_ese d where d.rol is null and q.puntos = round(q.horas * d.pts, 4)) end) is not true)
    into v_q, v_quien from q;
  if v_quien is not null then
    raise exception 'El puesto o los puntos de % no son los de ese turno. No se guardó nada: actualizá la app y volvé a abrirlo.', v_quien using errcode = 'PC012';
  end if;
  if jsonb_array_length(v_q) <> v_n then
    raise exception 'Hay una persona que ya no existe. No se guardó nada: volvé a abrir el turno.' using errcode = '22023';
  end if;
  -- Lo que se carga es lo que paga Caja: si no lo cobra nadie, no se guarda (el mismo freno que la pantalla, repartoCongelado.ts).
  select string_agg(e.full_name, ' y ' order by e.full_name) into v_quien from jsonb_to_recordset(v_q) as t(employee_id uuid, crc numeric, usd numeric, rol text) join public.employees e on e.id = t.employee_id
   where t.rol in ('barman', 'barback') and (t.crc <> 0 or t.usd <> 0);
  if v_quien is not null then
    raise exception 'La propina de barra va en «Barra electrónico ₡», no en la persona (%). Así Caja la pagaría y no la cobraría nadie. No se guardó nada: pasala ahí y borrá la suya.', v_quien using errcode = '22023';
  end if;
  if (p_pozos->>'pool_barra_crc')::numeric + (p_pozos->>'pool_barra_electronico_crc')::numeric > 0 and not exists (select 1 from jsonb_to_recordset(v_q) as t(rol text) where t.rol in ('barman', 'barback')) then
    raise exception 'Hay propina de barra y nadie estaba en barra: no la cobraría nadie. No se guardó nada.' using errcode = '22023';
  end if;
  -- El reparto lo hace la app (tipCalculations.ts); acá se comprueba que cierre: el total es el de sus partes y se reparte entero.
  v_total := (p_pozos->>'pool_efectivo_crc')::numeric + (p_pozos->>'pool_efectivo_usd')::numeric * v_tc
           + (p_pozos->>'pool_barra_crc')::numeric + (p_pozos->>'pool_barra_electronico_crc')::numeric
           + coalesce((select sum(t.crc + t.usd * v_tc) from jsonb_to_recordset(v_q) as t(crc numeric, usd numeric, rol text)
                        where t.rol not in ('barman', 'barback')), 0);
  select sum(pago) into v_pagado from jsonb_to_recordset(v_p) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric);
  if abs(v_total - (p_pozos->>'pool_total_crc')::numeric) > 1 or abs(v_total - v_pagado) > v_n * 0.5 + 0.05 then   -- cada pago es entero: medio colón por persona
    raise exception 'El reparto no suma el total del pozo. No se guardó nada: volvé a abrir el turno.' using errcode = '22023';
  end if;

  v_caso   := v_antes->>'caso';
  v_pago   := nullif(v_antes#>>'{pago,id}', '')::uuid;
  v_elec_a := (v_antes->>'electronico')::numeric;
  v_vig    := (v_antes->>'vigente')::numeric;

  -- ── Propinas ──
  delete from public.tip_entries where session_id = p_session and employee_id = any (coalesce(p_quitar, '{}'));
  insert into public.tip_entries as e (session_id, employee_id, hours_worked, tip_amount_crc, tip_amount_usd, covered_role, points, payout_crc, rol_cierre, rol_cierre_origen, pts_rol_cierre)
    select p_session, employee_id, horas, crc, usd, cubre, puntos, pago, guarda, origen, pts
      from jsonb_to_recordset(v_q) as x(employee_id uuid, horas numeric, crc numeric, usd numeric, cubre text, puntos numeric, pago numeric, guarda public.user_role, origen text, pts numeric)
  on conflict (session_id, employee_id) do update set hours_worked = excluded.hours_worked, tip_amount_crc = excluded.tip_amount_crc,
    tip_amount_usd = excluded.tip_amount_usd, covered_role = excluded.covered_role, points = excluded.points, payout_crc = excluded.payout_crc,
    rol_cierre = excluded.rol_cierre, rol_cierre_origen = excluded.rol_cierre_origen, pts_rol_cierre = excluded.pts_rol_cierre;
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
    jsonb_build_object('turno', v_despues->'turno', 'entradas', v_despues->'entradas',
      'puestos', (select jsonb_object_agg(x.employee_id, x.rol) from jsonb_to_recordset(v_q) as x(employee_id uuid, rol text))),   -- con cuáles se repartió, consten o no
    v_pedido, v_uid, public.get_my_role()::text);
  return jsonb_build_object('estado', 'listo', 'repetido', false, 'caso', v_caso, 'diferencia', v_dif, 'eleccion', p_eleccion, 'movimiento_id', v_mov);
end $f$;

-- ── 5. Eliminar: qué lo frena, con qué queda, quién ─────────────────────────────────────────────────
create table if not exists public.propina_turnos_eliminados (
  id             uuid        primary key,            -- el id del pedido: repetirlo no duplica
  tip_session_id uuid        not null unique,        -- sin FK: el turno ya no está
  location_id    text        not null references public.locations(id),
  turno_fecha    date        not null,
  turno          text        not null,
  motivo         text        not null check (length(motivo) between 1 and 500),
  antes          jsonb       not null,               -- {turno, entradas}: las filas enteras, como estaban
  hecho_por      uuid        not null,
  hecho_rol      text        not null,
  hecho_en       timestamptz not null default now()
);
comment on table public.propina_turnos_eliminados is
  'Mig 325. Cada turno de propinas cerrado que se eliminó: cómo estaba, motivo, quién y cuándo. Solo inserción; la escribe SOLO propina_turno_eliminar. Leen owner, manager y contador del local.';
alter table public.propina_turnos_eliminados enable row level security;
revoke all on table public.propina_turnos_eliminados from public, anon, authenticated;
grant select on table public.propina_turnos_eliminados to authenticated;
drop policy if exists propina_turnos_eliminados_lee on public.propina_turnos_eliminados;
create policy propina_turnos_eliminados_lee on public.propina_turnos_eliminados for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'manager', 'contador') and location_id = any ((select public.mis_locales())::text[]));
create or replace function public._propina_eliminados_inmutable() returns trigger   -- propia: así la vuelta atrás de la 318 no depende de este registro
language plpgsql set search_path = public, pg_temp as $f$
begin
  raise exception 'BITACORA_INMUTABLE: el registro de turnos de propinas eliminados no se edita ni se borra' using errcode = '42501';
end $f$;
drop trigger if exists trg_propina_turnos_eliminados_inmutable on public.propina_turnos_eliminados;
create trigger trg_propina_turnos_eliminados_inmutable before update or delete on public.propina_turnos_eliminados
  for each row execute function public._propina_eliminados_inmutable();
drop trigger if exists trg_propina_turnos_eliminados_sin_truncate on public.propina_turnos_eliminados;
create trigger trg_propina_turnos_eliminados_sin_truncate before truncate on public.propina_turnos_eliminados
  for each statement execute function public._propina_eliminados_inmutable();

-- Por qué un turno ya no se elimina (null = se puede). El pago, los ajustes y el día se miran como en la 318.
create function public._propina_eliminar_freno(p_session uuid) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $f$
declare v jsonb := public._propina_correccion_estado(p_session);
begin
  if v->>'caso' = 'pendiente' then
    return 'Este turno tiene su pago pendiente en Caja: no se elimina, se corrige con «✏ Editar». Si ese pago se cargó por error, rechazalo primero en Caja → Pendientes.';
  elsif v->>'caso' <> 'sin_pago' then
    return 'Este turno ya está pagado en Caja: no se elimina, se corrige con «✏ Editar».';
  elsif (v->>'ajustes')::numeric <> 0 or exists (select 1 from jsonb_array_elements(v->'ajustes_detalle') a where a->>'estado' not in ('anotado', 'borrado', 'rechazado')) then
    -- sin esto, rehacer el turno perdería lo ya ajustado y Caja volvería a pedir la propina entera
    return 'Este turno tiene ajustes de propina de una corrección anterior: no se elimina, se corrige con «✏ Editar».';
  elsif exists (select 1 from public.cash_cierres_dia c where c.session_date = (v#>>'{turno,fecha}')::date and c.location_id = v#>>'{turno,local}' and c.tipo = 'completo') then
    return 'La caja de ese día ya cerró: el turno no se elimina, se corrige con «✏ Editar».';
  end if;
  return null;
end $f$;

create function public.propina_eliminar_previa(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $f$
begin
  perform public._propina_correccion_permiso(p_session);
  return jsonb_build_object('freno', public._propina_eliminar_freno(p_session));
end $f$;

create function public.propina_turno_eliminar(p_id uuid, p_session uuid, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '6s' as $f$
declare
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_ya     public.propina_turnos_eliminados%rowtype;
  t        public.tip_sessions%rowtype;
  v_freno  text;
begin
  -- El mismo pedido otra vez (respuesta perdida): ya está hecho. El turno ya no existe, así que va antes del permiso.
  select * into v_ya from public.propina_turnos_eliminados where id = p_id;
  if found and v_ya.tip_session_id = p_session and v_ya.hecho_por = auth.uid() then
    return jsonb_build_object('estado', 'listo', 'repetido', true);
  end if;
  perform public._propina_correccion_permiso(p_session);
  if p_id is null or v_ya.id is not null then raise exception 'Faltan datos para eliminar el turno.' using errcode = '22023'; end if;
  if v_motivo is null or length(v_motivo) > 500 then
    raise exception 'Escribí el motivo (hasta 500 letras).' using errcode = 'PC004';
  end if;

  -- Nadie sella el día ni registra el pago de este turno mientras se decide (mismo candado que el trigger de la 319).
  lock table public.cash_cierres_dia in share mode;
  select * into t from public.tip_sessions where id = p_session for update;
  if not found then   -- lo eliminaron mientras se esperaba: ¿este mismo pedido?
    if exists (select 1 from public.propina_turnos_eliminados x where x.id = p_id and x.tip_session_id = p_session and x.hecho_por = auth.uid()) then return jsonb_build_object('estado', 'listo', 'repetido', true); end if;
    raise exception 'Ese turno ya no existe.' using errcode = 'PC001';
  end if;
  perform pg_advisory_xact_lock(319, hashtext(t.location_id || '|' || 'Propinas turno ' || to_char(t.session_date, 'YYYY-MM-DD') || ' '
    || case when t.shift_type in ('AM', 'Mediodía', 'Mañana') then 'Mediodía' when t.shift_type in ('PM', 'Noche') then 'Noche' else t.shift_type end));
  if t.status::text <> 'closed' then
    raise exception 'Este turno de propinas está abierto: se descarta en la pestaña del turno.' using errcode = '22023';
  end if;
  v_freno := public._propina_eliminar_freno(p_session);
  if v_freno is not null then raise exception '%', v_freno using errcode = 'PC013'; end if;

  insert into public.propina_turnos_eliminados (id, tip_session_id, location_id, turno_fecha, turno, motivo, antes, hecho_por, hecho_rol)
  values (p_id, t.id, t.location_id, t.session_date, t.shift_type, v_motivo,
    jsonb_build_object('turno', to_jsonb(t), 'entradas', coalesce((select jsonb_agg(to_jsonb(e) order by e.employee_id) from public.tip_entries e where e.session_id = t.id), '[]'::jsonb)),
    auth.uid(), public.get_my_role()::text);
  delete from public.tip_sessions where id = t.id;   -- sus personas se van con él (FK con cascada, 001)
  return jsonb_build_object('estado', 'listo', 'repetido', false);
end $f$;

-- El pago que llega después (la señal se cortó, o esperaba en la cola de un aparato): si ese turno se eliminó, no entra. Si se volvió a
-- cargar, entra solo por lo que vale el nuevo. NO escribe en cash_movements: solo rechaza. Con un código propio y no 23505, que la cola toma por
-- «ya aplicada»: así queda en «rechazadas», con su motivo, y lo que sigue en la cola pasa. Mismo candado que la 319 y que «Eliminar».
create function public._propina_pago_turno_eliminado() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $f$
declare x public.propina_turnos_eliminados%rowtype;
begin
  -- ya era el pago vivo de esa propina: aprobarlo o cambiarle el medio no es un pago nuevo
  if tg_op = 'UPDATE' and old.subcategory = 'Propinas por turno' and old.status <> 'rechazado' and old.description = new.description and old.location_id = new.location_id then return new; end if;
  perform pg_advisory_xact_lock(319, hashtext(new.location_id || '|' || new.description));
  -- el mismo movimiento otra vez: lo resuelve la clave única, como siempre
  if tg_op = 'INSERT' and exists (select 1 from public.cash_movements m where m.id = new.id or m.client_op_id = new.client_op_id) then return new; end if;
  select * into x from public.propina_turnos_eliminados e
   where e.location_id = new.location_id and new.description = 'Propinas turno ' || to_char(e.turno_fecha, 'YYYY-MM-DD') || ' '
     || case when e.turno in ('AM', 'Mediodía', 'Mañana') then 'Mediodía' when e.turno in ('PM', 'Noche') then 'Noche' else e.turno end limit 1;
  if not found then return new; end if;
  if exists (select 1 from public.tip_sessions s cross join lateral public._propina_correccion_estado(s.id) v
              where s.location_id = x.location_id and s.session_date = x.turno_fecha and s.status::text = 'closed'
                and new.description = 'Propinas turno ' || to_char(s.session_date, 'YYYY-MM-DD') || ' '
                  || case when s.shift_type in ('AM', 'Mediodía', 'Mañana') then 'Mediodía' when s.shift_type in ('PM', 'Noche') then 'Noche' else s.shift_type end
                and abs((v->>'electronico')::numeric - (v->>'ajustes')::numeric - new.amount_crc) < 0.02) then return new; end if;
  raise exception 'Ese turno de propinas se eliminó, o se volvió a cargar con otro monto. No se registró el pago. Volvé a abrir Caja y mirá «Propinas por pagar»; si ya entregaste la plata, avisale al encargado.'
    using errcode = 'PC014';
end $f$;
create trigger trg_cash_movements_propina_turno_eliminado before insert or update of subcategory, status, description, location_id on public.cash_movements
  for each row when (new.subcategory = 'Propinas por turno' and new.status <> 'rechazado') execute function public._propina_pago_turno_eliminado();

-- ── 6. Un turno cerrado no se escribe por la API ──────────────────────────────────────────────────────
-- Solo miran lo que llega directo de la app (rol authenticated o anon): las funciones de arriba, la cascada y los scripts con firma
-- corren como el dueño de la base y pasan. Contesta con error y no en silencio: la cola de un aparato viejo lo deja en «rechazadas», a la vista.

-- ¿Esto es lo que faltaba subir del MISMO cierre? Una app vieja reparte con lo que se ve y cierra aunque una fila siga en la cola.
-- Lo repartido (puntos y pago de cada uno, pozo) no se toca nunca. Lo electrónico, que es lo que paga Caja, solo puede ACERCARSE a lo que se
-- repartió (total del pozo − efectivo − barra en efectivo), sume o no en el pozo la propina de esa persona. Las horas y la cobertura cambian solo en una
-- fila sin puntos guardados al cerrar (no daba lo repartido) y si con esto da. Un turno que cuadra no admite nada. Solo quien cerró, y
-- nunca pagado, ajustado o de un día cerrado. `n` vacío = sacar a alguien que no entró al reparto.
create function public._propina_completa_cierre(t public.tip_sessions, o public.tip_entries, n public.tip_entries) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $f$
declare
  v_ficha text; v_o text; v_n text; v_rota boolean; v_meta numeric; v_otros numeric; v_antes numeric; v_despues numeric;
  c_mueve constant text[] := array['hours_worked', 'tip_amount_crc', 'tip_amount_usd', 'covered_role', 'updated_at', 'client_op_id'];
begin
  if t.closed_by is distinct from auth.uid() or t.pool_total_crc is null or public._propina_eliminar_freno(t.id) is not null then return false; end if;
  v_meta := t.pool_total_crc - t.pool_efectivo_crc - t.pool_efectivo_usd * t.exchange_rate - t.pool_barra_crc;
  select t.pool_barra_electronico_crc + coalesce(sum(e.tip_amount_crc + e.tip_amount_usd * t.exchange_rate), 0) into v_otros from public.tip_entries e where e.session_id = t.id and e.id <> o.id;
  v_antes := abs(v_otros + o.tip_amount_crc + o.tip_amount_usd * t.exchange_rate - v_meta);
  if n.id is null then
    return o.points is null and o.payout_crc is null and abs(v_otros - v_meta) <= greatest(v_antes, 1);
  end if;
  if (to_jsonb(n) - c_mueve) is distinct from (to_jsonb(o) - c_mueve) then return false; end if;
  select role::text into v_ficha from public.employees where id = o.employee_id;
  v_o := coalesce(nullif(o.covered_role, ''), o.rol_cierre::text, v_ficha);
  v_n := coalesce(nullif(n.covered_role, ''), case when nullif(o.covered_role, '') is null then o.rol_cierre::text end, v_ficha);
  v_rota := o.pts_rol_cierre is null and o.points is distinct from round(o.hours_worked * (select points from public.role_tip_points where role::text = v_o), 4);
  if not v_rota and (n.hours_worked, v_n) is distinct from (o.hours_worked, v_o) then return false; end if;
  if (n.points = round(n.hours_worked * coalesce(o.pts_rol_cierre, (select points from public.role_tip_points where role::text = v_n)), 4)) is not true then return false; end if;
  -- la propina propia de alguien de barra no entra al reparto: queda como estaba, o en 0
  if v_n in ('barman', 'barback') and (n.tip_amount_crc, n.tip_amount_usd) <> (0, 0) and (n.tip_amount_crc, n.tip_amount_usd) <> (o.tip_amount_crc, o.tip_amount_usd) then return false; end if;
  v_despues := abs(v_otros + n.tip_amount_crc + n.tip_amount_usd * t.exchange_rate - v_meta);
  return (v_antes > 1 and v_despues < v_antes) or (v_rota and v_despues <= greatest(v_antes, 1));
end $f$;

create function public._propina_turno_cerrado_guarda() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $f$
begin
  if tg_op = 'INSERT' then
    if new.status::text = 'open' then return new; end if;
    raise exception 'Un turno de propinas se crea abierto.' using errcode = 'PC011';
  end if;
  if tg_op = 'DELETE' then
    if old.status::text <> 'closed' then return old; end if;
    raise exception 'Un turno de propinas cerrado se elimina desde Propinas → Historial, con un motivo. No se borró nada. Si no te lo pide, actualizá la app.' using errcode = 'PC011';
  end if;
  -- cerrado, solo pasa el mismo cierre otra vez
  if old.status::text <> 'closed' or to_jsonb(new) - 'updated_at' = to_jsonb(old) - 'updated_at' then return new; end if;
  raise exception 'Ese turno de propinas ya está cerrado y no se cambió. Lo corrige el encargado en Propinas → Historial → «Editar». Si no te deja, actualizá la app.' using errcode = 'PC011';
end $f$;

create function public._propina_fila_cerrada_guarda() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $f$
declare t public.tip_sessions%rowtype;
begin
  if tg_op = 'INSERT' then
    -- si justo lo están cerrando, espera: no entra una persona en un turno ya repartido
    select * into t from public.tip_sessions where id = new.session_id for share;
    if t.status::text is distinct from 'closed' then return new; end if;
    -- un upsert sobre alguien que ya está: decide el UPDATE que sigue (o la clave única)
    if exists (select 1 from public.tip_entries e where e.session_id = new.session_id and e.employee_id = new.employee_id) then return new; end if;
  elsif tg_op = 'DELETE' then
    select * into t from public.tip_sessions where id = old.session_id;
    if t.status::text is distinct from 'closed' then return old; end if;
    -- alguien que se desmarcó antes de cerrar y seguía en la cola: no entró al reparto (no tiene pago guardado)
    if public._propina_completa_cierre(t, old, null) then return old; end if;
  else
    select * into t from public.tip_sessions where id = old.session_id;
    if t.status::text is distinct from 'closed' then
      -- pasar a alguien a un turno cerrado es agregarlo ahí
      if new.session_id = old.session_id or not exists (select 1 from public.tip_sessions s where s.id = new.session_id and s.status::text = 'closed') then return new; end if;
    elsif to_jsonb(new) - array['updated_at', 'client_op_id'] = to_jsonb(old) - array['updated_at', 'client_op_id'] or public._propina_completa_cierre(t, old, new) then
      return new;
    end if;
  end if;
  raise exception 'Ese turno de propinas ya está cerrado y no se cambió. Lo corrige el encargado en Propinas → Historial → «Editar». Si no te deja, actualizá la app.' using errcode = 'PC011';
end $f$;

create trigger trg_tip_sessions_cerrado_guarda before insert or update or delete on public.tip_sessions
  for each row when (current_user in ('authenticated', 'anon')) execute function public._propina_turno_cerrado_guarda();
create trigger trg_tip_entries_cerrado_guarda before insert or update or delete on public.tip_entries
  for each row when (current_user in ('authenticated', 'anon')) execute function public._propina_fila_cerrada_guarda();

-- ── 7. tip_entries por local (restrictiva: se suma a las que ya hay, igual que la 091 en tip_sessions) ──────
create policy tip_entries_por_local on public.tip_entries as restrictive for all to authenticated
  using (session_id in (select s.id from public.tip_sessions s where s.location_id = any ((select public.mis_locales())::text[])))
  with check (session_id in (select s.id from public.tip_sessions s where s.location_id = any ((select public.mis_locales())::text[])));

-- ── 8. Permisos ───────────────────────────────────────────────────────────────────────────────────
revoke all on function public._propina_foto_cierre(), public._propina_eliminar_freno(uuid), public._propina_completa_cierre(public.tip_sessions, public.tip_entries, public.tip_entries),
  public._propina_turno_cerrado_guarda(), public._propina_fila_cerrada_guarda(), public._propina_eliminados_inmutable(), public._propina_pago_turno_eliminado() from public, anon, authenticated;
revoke all on function public.propina_eliminar_previa(uuid), public.propina_turno_eliminar(uuid, uuid, text) from public, anon;
grant execute on function public.propina_eliminar_previa(uuid), public.propina_turno_eliminar(uuid, uuid, text) to authenticated;
comment on function public.propina_turno_eliminar(uuid, uuid, text) is
  'Mig 325. Elimina un turno de propinas cerrado, con motivo y registro (propina_turnos_eliminados). No, si está pagado o pendiente en Caja, si tiene ajustes o si la caja de ese día cerró.';

commit;
