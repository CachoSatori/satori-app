-- 284 (bloque operacion3) · Descuentos del PoS sin registrar en la app + descuento de empleado con QR propio.
--
-- Pedido del dueño (18-dic, medido en prod 16-nov al 17-dic): el cajero aplica descuentos en el PoS sin registrarlos en la
-- app. Decisiones del dueño (18-dic):
--   D1 · Aviso en Caja antes de cerrar el turno: «Hay N descuentos del PoS sin registrar» con mesa, hora, % y tipo
--        probable; desde ahí el cajero los registra. NO bloquea el cierre ni cambia su lógica ni sus números: es un aviso
--        aparte. El invitado del socio que paga aparte cuenta como registrado si hay socio escaneado en la misma mesa y
--        jornada.
--   D2 · Registrar el 30 % de empleado: cada empleado tiene un QR propio en su perfil; el cajero lo escanea al dar el
--        descuento y queda quién lo recibió, quién lo dio, el pedido y el monto. Reporte por mes y persona para owner y
--        manager. Un empleado ve solo lo suyo.
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────
--   · % de descuento de un ticket = descuento_crc / (total_crc − servicio_crc − iva_crc + descuento_crc), es decir sobre el
--     subtotal SIN servicio ni IVA y ANTES del descuento (la fórmula de la medición del 18-dic). Bandas: 8–12 → «10»
--     (tarjeta de referente), 13–17 → «15» (Local Club), 28–32 → «30» (empleado), resto → «otro».
--   · Jornada = día CR de la hora menos 5 h (una factura de las 00:30 es de la jornada anterior). Turno: «manana» antes
--     de club_config.turno_corte del local (16:00 si no hay), «noche» desde ahí.
--   · Tablas NUEVAS:
--       empleado_qr          token propio de cada empleado (128 bits, hex 32, único), revocable; uno vigente por
--                            empleado. NO reutiliza el del Club. RLS encendida, sin políticas ni grants: solo funciones.
--       pos_descuento_usos   SOLO INSERCIÓN (trigger que frena update y delete): descuento registrado contra un pedido
--                            (ticket del PoS o pos_ref del escáner). tipo 'empleado' (quién lo recibió) o 'club' (anotado
--                            desde el aviso: quién del Club fue, SIN créditos). Quién lo dio, cuándo, vía (qr | lista |
--                            gerencia), nota, %, monto. Un pedido, un registro (ronda 2): índice único por ticket y por
--                            pos_clave ('f:<factura>' o 'p:<pedido>@<apertura>'); un pedido escaneado abierto también
--                            frena al ticket que después cruza con él. RLS de lectura: owner todo; manager su local. El
--                            empleado NO lee la tabla: solo pos_descuento_mios. Nadie escribe directo.
--   · Funciones (SECURITY DEFINER, search_path = public, pg_temp):
--       pos_descuentos_cruce(local, desde, hasta, turno)  lectura: cada ticket con descuento ↔ registro del Club
--          (club_movimientos 'tarjeta', club_visitas_socio o anotado) o de empleado. Registrado = el registro cruza
--          EXACTO con ese ticket (club_cruce_facturas o ticket_id) o es de la misma mesa (área+mesa) y la misma jornada.
--          Por tipo: 10 ← tarjeta de referente (o visita de socio con 10 %); 15 ← visita de socio con 15 %; 30 ← empleado
--          SOLO exacto (ronda 2: un QR no cubre la mesa entera); 10/15 ← anotado desde el aviso; «otro» ← cualquiera. owner y contador:
--          cualquier local; manager y cajero: sus locales; cajero solo hoy y ayer. Hasta 62 jornadas.
--       pos_descuentos_resumen(local, desde, hasta)       conteo por banda: total y sin registrar.
--       pos_descuento_empleado_registrar(...)              owner/manager/cajero del local: contra un ticket o un pos_ref
--          (club_pos_ref, el mismo del escáner), por QR (token) o elegido de la lista (nota obligatoria). Idempotente
--          con p_op. Nadie registra su propio descuento.
--       pos_descuento_club_anotar(...)                     owner/manager/cajero: anota quién del Club recibió el 10/15 en
--          un ticket del aviso. NO toca club_movimientos, saldos ni créditos.
--       empleado_qr_mio() / empleado_qr_renovar()          el empleado (cualquier rol, con ficha activa ligada a su
--          usuario) ve o renueva su QR. empleado_qr_gerencia(empleado, estado|renovar|anular) owner/manager del local,
--          SIN devolver el token (ronda 2). Sin QR, gerencia registra «vía gerencia» con nota obligatoria.
--       empleado_qr_leer(token, local)                     caja: de quién es el QR (nombre); revocado o desconocido: error.
--       pos_descuento_empleado_reporte(mes, local) y pos_descuento_empleado_detalle(mes, local, empleado): owner y
--          manager del local. pos_descuento_mios(mes): el empleado, solo lo suyo y sin datos de otros.
--
-- ── LO QUE NO TOCA ─────────────────────────────────────────────────────────────────────────────
--   · No reemplaza ninguna función existente. Lee club_cruce_facturas y club_pos_ref (sin cambiarlas).
--   · No escribe cash_movements (I5), cierres, club_movimientos, club_visitas_socio, saldos ni sagrados. Nada de cómo se
--     calcula o se guarda un cierre cambia: el aviso es una lectura aparte. Sin pg_net.
--
-- Vuelta atrás: scripts/sql/284_rollback.sql. Pruebas: scripts/sql/284_pruebas.sql (+ .py), en transacción descartada.
begin;

-- ── 0. Ayudantes puros ──────────────────────────────────────────────────────────────────────────
create or replace function public._pos_jornada(p_ts timestamptz)
returns date
language sql
immutable
set search_path = public, pg_temp
as $$
  select ((p_ts at time zone 'America/Costa_Rica') - interval '5 hours')::date
$$;
comment on function public._pos_jornada(timestamptz) is '284: jornada = día CR de la hora menos 5 h (las 00:30 son de la jornada anterior).';

create or replace function public._pos_descuento_pct(p_total numeric, p_servicio numeric, p_iva numeric, p_descuento numeric)
returns numeric
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when coalesce(p_descuento, 0) <= 0 then null
              when coalesce(p_total, 0) - coalesce(p_servicio, 0) - coalesce(p_iva, 0) + p_descuento <= 0 then null
              else round(100 * p_descuento / (coalesce(p_total, 0) - coalesce(p_servicio, 0) - coalesce(p_iva, 0) + p_descuento), 1) end
$$;
comment on function public._pos_descuento_pct(numeric, numeric, numeric, numeric) is
  '284: % de descuento sobre el subtotal sin servicio ni IVA y antes del descuento (fórmula de la medición del 18-dic).';

create or replace function public._pos_descuento_banda(p_pct numeric)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when p_pct is null then null
              when round(p_pct) between 8 and 12 then '10'
              when round(p_pct) between 13 and 17 then '15'
              when round(p_pct) between 28 and 32 then '30'
              else 'otro' end
$$;
comment on function public._pos_descuento_banda(numeric) is
  '284: banda del % (8–12 → 10 tarjeta de referente · 13–17 → 15 Local Club · 28–32 → 30 empleado · resto → otro).';

create or replace function public._pos_mesa_norm(p_mesa text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$ select nullif(ltrim(upper(btrim(coalesce(p_mesa, ''))), '0'), '') $$;

create or replace function public._pos_area_norm(p_area text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$ select nullif(upper(btrim(coalesce(p_area, ''))), '') $$;

-- ── 1. Tablas ───────────────────────────────────────────────────────────────────────────────────
create table public.empleado_qr (
  id           uuid primary key default gen_random_uuid(),
  employee_id  uuid not null references public.employees(id),
  token        text not null unique check (token ~ '^[0-9a-f]{32}$'),
  creado_en    timestamptz not null default now(),
  creado_por   uuid,
  revocado_en  timestamptz,
  revocado_por uuid
);
create unique index empleado_qr_vigente on public.empleado_qr (employee_id) where revocado_en is null;
alter table public.empleado_qr enable row level security;
revoke all on public.empleado_qr from public, anon, authenticated;
comment on table public.empleado_qr is
  '284: QR propio del empleado para el descuento de empleado (no es el del Club). Uno vigente por empleado; revocar = revocado_en. Solo por funciones.';

create table public.pos_descuento_usos (
  id             uuid primary key default gen_random_uuid(),
  location_id    text not null references public.locations(id),
  tipo           text not null check (tipo in ('empleado', 'club')),
  employee_id    uuid references public.employees(id),
  miembro_id     uuid references public.club_miembros(id),
  ticket_id      uuid references public.pos_ndf_tickets(id),
  pos_ref        jsonb,
  pos_clave      text,   -- (ronda 2) 'f:<factura>' o 'p:<pedido>@<apertura>': un pedido, un registro
  pos_pedido     text,          -- (ronda 3) pedido escaneado abierto: número y apertura, para cruzar con su factura
  pos_abierto_en timestamptz,   --           aunque siga en «R» (club_cruce_facturas solo mira «C»)
  jornada        date not null,
  pct            numeric,
  descuento_crc  numeric,
  via            text not null check (via in ('qr', 'lista', 'gerencia')),
  qr_id          uuid references public.empleado_qr(id),
  nota           text,
  registrado_por uuid not null,
  registrado_en  timestamptz not null default now(),
  client_op_id   uuid not null unique,
  check ((tipo = 'empleado' and employee_id is not null and miembro_id is null)
      or (tipo = 'club' and miembro_id is not null and employee_id is null)),
  check (ticket_id is not null or pos_ref is not null)
);
create unique index pos_descuento_usos_ticket on public.pos_descuento_usos (ticket_id) where ticket_id is not null;
create unique index pos_descuento_usos_pos_clave on public.pos_descuento_usos (location_id, pos_clave) where pos_clave is not null;
create index pos_descuento_usos_local_jornada on public.pos_descuento_usos (location_id, jornada);
create index pos_descuento_usos_empleado on public.pos_descuento_usos (employee_id, jornada) where employee_id is not null;
alter table public.pos_descuento_usos enable row level security;
revoke all on public.pos_descuento_usos from public, anon, authenticated;
grant select on public.pos_descuento_usos to authenticated;
create policy pos_descuento_usos_leer on public.pos_descuento_usos for select to authenticated using (
  public.get_my_role()::text = 'owner'
  or (public.get_my_role()::text = 'manager' and public.club_puede_ver_local(location_id))
);   -- (ronda 2) el empleado NO lee la tabla (vería quién lo registró y la nota): solo pos_descuento_mios
comment on table public.pos_descuento_usos is
  '284: descuentos del PoS registrados contra un pedido (empleado con QR o lista; Club anotado desde el aviso, sin créditos). Solo inserción.';

create or replace function public._pos_descuento_usos_solo_insercion()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'pos_descuento_usos es solo inserción (auditoría)' using errcode = '42501';
end;
$$;
create trigger pos_descuento_usos_solo_insercion before update or delete on public.pos_descuento_usos
  for each row execute function public._pos_descuento_usos_solo_insercion();

-- ── 2. Permisos comunes ─────────────────────────────────────────────────────────────────────────
-- Rol de caja (owner, manager, cajero) con el local suyo. Devuelve el rol.
create or replace function public._pos_descuento_caja(p_location text)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_rol text := public.get_my_role()::text;
begin
  if v_rol is null or v_rol not in ('owner', 'manager', 'cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_location is null or not exists (select 1 from public.locations l where l.id = p_location) then
    raise exception 'Local no válido' using errcode = '22023';
  end if;
  if not public.club_puede_ver_local(p_location) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  return v_rol;
end;
$$;

-- (ronda 3/4) Las facturas de un pedido escaneado abierto, en «C» o en «R» (cobrada, sin cierre del PoS):
--   · principal: mismo número de pedido y misma apertura (±2 s; si la factura no trae la apertura, cobrada desde la
--     apertura hasta 18 h después);
--   · divididas (ronda 4): la MISMA regla que club_cruce_detalle — sin número de pedido, misma área y mesa que la principal,
--     desde la apertura hasta la principal + 30 min — y sin las ambiguas (las que también caen en la ventana de otro pedido
--     de esa mesa).
-- No usa club_cruce_facturas / club_cruce_detalle a propósito: esas solo miran «C» y las usan las funciones del Club (no se tocan).
create or replace function public._pos_descuento_facturas_del_pedido(p_location text, p_pedido text, p_abierto timestamptz)
returns uuid[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with ped as (
    select t.id, t.fecha_registra fr,
           nullif(ltrim(upper(btrim(coalesce(t.mesa_factura, t.mesa, ''))), '0'), '') me,
           upper(btrim(coalesce(t.area_factura, t.area, ''))) ar
      from public.pos_ndf_tickets t
     where p_pedido is not null and p_abierto is not null
       and t.local = p_location and t.numero_pedido = p_pedido and t.estado in ('C', 'R')
       and t.fecha_registra >= p_abierto - interval '2 minutes' and t.fecha_registra < p_abierto + interval '18 hours'
       and (t.pedido_abierto_en is null or abs(extract(epoch from t.pedido_abierto_en - p_abierto)) < 2)
  ),
  pri as (select * from ped order by fr, id limit 1),
  div as (
    select t.id, t.fecha_registra fr
      from public.pos_ndf_tickets t, pri
     where t.local = p_location and t.estado in ('C', 'R') and t.numero_pedido is null and pri.me is not null
       and nullif(ltrim(upper(btrim(coalesce(t.mesa_factura, ''))), '0'), '') = pri.me
       and upper(btrim(coalesce(t.area_factura, t.area, ''))) = pri.ar
       and t.fecha_registra >= p_abierto - interval '2 minutes' and t.fecha_registra <= pri.fr + interval '30 minutes'
       and not exists (   -- ambigua: también cae en la ventana de otro pedido de esa mesa
         select 1 from public.pos_ndf_tickets o
          where o.local = p_location and o.estado in ('C', 'R') and o.numero_pedido is not null
            and o.id not in (select ped.id from ped)
            and o.fecha_registra >= t.fecha_registra - interval '30 minutes' and o.fecha_registra <= t.fecha_registra + interval '18 hours'
            and nullif(ltrim(upper(btrim(coalesce(o.mesa_factura, o.mesa, ''))), '0'), '') = pri.me
            and upper(btrim(coalesce(o.area_factura, o.area, ''))) = pri.ar
            and t.fecha_registra >= coalesce(o.pedido_abierto_en, o.fecha_registra) - interval '2 minutes'
            and t.fecha_registra <= o.fecha_registra + interval '30 minutes')
  )
  select coalesce(array_agg(x.id order by x.fr, x.id), '{}'::uuid[])
    from (select ped.id, ped.fr from ped union select div.id, div.fr from div) x
$$;

-- (ronda 2/3) ¿El ticket ya tiene un registro? Directo (ticket_id), por un pedido escaneado abierto (número y apertura,
-- también con la factura en «R») o, para cuentas divididas ya cerradas, por el cruce del Club.
create or replace function public._pos_descuento_ya_registrado(p_ticket uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.pos_descuento_usos u where u.ticket_id = p_ticket)
      or exists (select 1 from public.pos_descuento_usos u join public.pos_ndf_tickets t on t.id = p_ticket
                  where u.ticket_id is null and u.pos_pedido is not null and u.location_id = t.local
                    and u.jornada between public._pos_jornada(t.fecha_registra) - 1 and public._pos_jornada(t.fecha_registra)
                    and p_ticket = any (public._pos_descuento_facturas_del_pedido(u.location_id, u.pos_pedido, u.pos_abierto_en)))
      or exists (select 1 from public.pos_descuento_usos u join public.pos_ndf_tickets t on t.id = p_ticket
                  where u.ticket_id is null and u.pos_ref is not null and u.location_id = t.local
                    and u.jornada between public._pos_jornada(t.fecha_registra) - 1 and public._pos_jornada(t.fecha_registra)
                    and p_ticket = any (public.club_cruce_facturas(u.location_id, u.pos_ref, null)))
$$;

-- El ticket del PoS con descuento del local, dentro de la ventana del rol (cajero: hoy y ayer; gerencia: 35 jornadas).
create or replace function public._pos_descuento_ticket(p_location text, p_ticket uuid, p_rol text)
returns public.pos_ndf_tickets
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare t public.pos_ndf_tickets; v_dias int := 35;
begin
  if p_rol = 'cajero' then v_dias := 1; end if;
  select * into t from public.pos_ndf_tickets x
   where x.id = p_ticket and x.local = p_location and x.estado in ('C', 'R') and coalesce(x.descuento_crc, 0) > 0;
  if not found then
    raise exception 'Ese pedido no tiene descuento en el PoS (o es de otro local)' using errcode = 'P0001';
  end if;
  if public._pos_jornada(t.fecha_registra) < public._pos_jornada(now()) - v_dias then
    raise exception 'Ese pedido es muy viejo para registrarlo desde caja: avisale al manager' using errcode = 'P0001';
  end if;
  if public._pos_descuento_ya_registrado(t.id) then
    raise exception 'Ese pedido ya tiene un descuento registrado' using errcode = 'P0001';
  end if;
  return t;
end;
$$;

-- ── 3. Cruce (lectura) ──────────────────────────────────────────────────────────────────────────
create or replace function public.pos_descuentos_cruce(p_location text, p_desde date, p_hasta date, p_turno text default null)
returns table (ticket_id uuid, numero_factura text, jornada date, hora timestamptz, turno text, area text, mesa text,
               total_crc numeric, descuento_crc numeric, pct numeric, banda text, tipo_probable text,
               registrado boolean, registro text, registro_id uuid, registro_exacto boolean)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol   text := public.get_my_role()::text;
  v_corte time;
  v_ini   timestamptz;
  v_fin   timestamptz;
begin
  if v_rol is null or v_rol not in ('owner', 'manager', 'cajero', 'contador') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_location is null or not exists (select 1 from public.locations l where l.id = p_location) then
    raise exception 'Local no válido' using errcode = '22023';
  end if;
  if not public.club_puede_ver_local(p_location) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 62 then
    raise exception 'Rango no válido (hasta 62 días)' using errcode = '22023';
  end if;
  if v_rol = 'cajero' and p_desde < public._pos_jornada(now()) - 1 then
    raise exception 'La caja ve solo hoy y ayer' using errcode = '42501';
  end if;
  if p_turno is not null and p_turno not in ('manana', 'noche') then
    raise exception 'Turno no válido' using errcode = '22023';
  end if;
  select c.turno_corte into v_corte from public.club_config c where c.location_id = p_location;
  v_corte := coalesce(v_corte, time '16:00');
  v_ini := (p_desde::timestamp + interval '5 hours') at time zone 'America/Costa_Rica';
  v_fin := ((p_hasta + 1)::timestamp + interval '5 hours') at time zone 'America/Costa_Rica';

  return query
  with tk as (
    select t.id, t.numero_factura nf, public._pos_jornada(t.fecha_registra) j, t.fecha_registra fr,
           case when ((t.fecha_registra at time zone 'America/Costa_Rica')::time >= time '05:00'
                      and (t.fecha_registra at time zone 'America/Costa_Rica')::time < v_corte) then 'manana' else 'noche' end tu,
           public._pos_area_norm(coalesce(t.area_factura, t.area)) ar,
           public._pos_mesa_norm(coalesce(t.mesa_factura, t.mesa)) me,
           t.total_crc tot, t.descuento_crc d,
           public._pos_descuento_pct(t.total_crc, t.servicio_crc, t.iva_crc, t.descuento_crc) p
      from public.pos_ndf_tickets t
     where t.local = p_location and t.estado in ('C', 'R') and t.descuento_crc > 0
       and t.fecha_registra >= v_ini and t.fecha_registra < v_fin
  ),
  tb as (
    select tk.*, public._pos_descuento_banda(tk.p) b from tk where p_turno is null or tk.tu = p_turno
  ),
  reg as (
    select 'club_tarjeta'::text k, '10'::text rb, m.id, m.pos_ref pr, m.factura_pos fp, null::uuid tid, null::uuid[] pids,
           public._pos_jornada(coalesce((m.pos_ref->>'hora')::timestamptz, m.fecha_visita)) j
      from public.club_movimientos m
     where m.location_id = p_location and m.tipo = 'tarjeta'
       and m.fecha_visita >= v_ini - interval '1 day' and m.fecha_visita < v_fin + interval '1 day'
    union all
    select 'club_socio', case when public._pos_descuento_banda(v.porcentaje) = '10' then '10' else '15' end, v.id, v.pos_ref, null, null, null,
           public._pos_jornada(coalesce((v.pos_ref->>'hora')::timestamptz, v.registrada_en))
      from public.club_visitas_socio v
     where v.location_id = p_location and v.fecha between p_desde - 1 and p_hasta + 1
    union all
    select case u.tipo when 'empleado' then 'empleado' else 'club_anotado' end, case u.tipo when 'empleado' then '30' end,
           u.id, u.pos_ref, null, u.ticket_id,
           case when u.ticket_id is null and u.pos_pedido is not null
                then public._pos_descuento_facturas_del_pedido(u.location_id, u.pos_pedido, u.pos_abierto_en) end, u.jornada
      from public.pos_descuento_usos u
     where u.location_id = p_location and u.jornada between p_desde - 1 and p_hasta + 1
  ),
  regx as materialized (
    select r.k, r.rb, r.id, r.j,
           public._pos_area_norm(r.pr->>'area') ar, public._pos_mesa_norm(r.pr->>'mesa') me,
           case when r.tid is not null then array[r.tid]
                else coalesce(r.pids, '{}'::uuid[])   -- (ronda 3) el pedido escaneado cruza con su factura también en «R»
                     || case when r.pr is not null or r.fp is not null then public.club_cruce_facturas(p_location, r.pr, r.fp)
                             else '{}'::uuid[] end end ids
      from reg r
  )
  select tb.id, tb.nf, tb.j, tb.fr, tb.tu, tb.ar, tb.me, tb.tot, tb.d, tb.p, tb.b,
         case tb.b when '10' then 'Tarjeta de referente' when '15' then 'Local Club' when '30' then 'Empleado' else 'Otro' end,
         x.id is not null, x.k, x.id, x.exacto
    from tb
    left join lateral (
      select rx.k, rx.id, tb.id = any (rx.ids) exacto
        from regx rx
       where (tb.b = 'otro' or rx.rb = tb.b or (rx.rb is null and tb.b in ('10', '15')))
         and (tb.id = any (rx.ids)
              or (rx.k <> 'empleado' and tb.me is not null and rx.me = tb.me and rx.j = tb.j
                  and (tb.ar is null or rx.ar is null or rx.ar = tb.ar)))
       order by (tb.id = any (rx.ids)) desc, rx.k, rx.id
       limit 1
    ) x on true
   order by tb.fr, tb.nf;
end;
$$;
comment on function public.pos_descuentos_cruce(text, date, date, text) is
  '284: tickets con descuento del local ↔ registros del Club o de empleado (exacto o misma mesa y jornada). owner/contador: todo; manager y cajero: sus locales; cajero solo hoy y ayer.';

create or replace function public.pos_descuentos_resumen(p_location text, p_desde date, p_hasta date)
returns table (banda text, tickets bigint, sin_registrar bigint, descuento_crc numeric, descuento_sin_registrar_crc numeric)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.banda, count(*), count(*) filter (where not c.registrado), coalesce(sum(c.descuento_crc), 0),
         coalesce(sum(c.descuento_crc) filter (where not c.registrado), 0)
    from public.pos_descuentos_cruce(p_location, p_desde, p_hasta, null) c
   where public.club_puede_ver_local(p_location)   -- el cruce ya lo corta; la guardia del repo lo pide en el cuerpo
   group by c.banda
   order by case c.banda when '10' then 1 when '15' then 2 when '30' then 3 else 4 end
$$;

-- ── 4. QR del empleado ──────────────────────────────────────────────────────────────────────────
create or replace function public._empleado_qr_nuevo(p_employee uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_tok text;
begin
  update public.empleado_qr set revocado_en = now(), revocado_por = auth.uid()
   where employee_id = p_employee and revocado_en is null;
  v_tok := encode(extensions.gen_random_bytes(16), 'hex');
  insert into public.empleado_qr (employee_id, token, creado_por) values (p_employee, v_tok, auth.uid());
  return v_tok;
end;
$$;

-- Mi QR: el empleado activo ligado a mi usuario (crea el QR si no hay uno vigente). Sin ficha ligada: null.
create or replace function public.empleado_qr_mio()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare e public.employees; v_tok text;
begin
  if public.get_my_role() is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select * into e from public.employees x where x.profile_id = auth.uid() and x.is_active order by x.created_at limit 1;
  if not found then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('empleado_qr:' || e.id::text, 0));
  select q.token into v_tok from public.empleado_qr q where q.employee_id = e.id and q.revocado_en is null;
  if v_tok is null then
    v_tok := public._empleado_qr_nuevo(e.id);
  end if;
  return jsonb_build_object('empleado_id', e.id, 'nombre', e.full_name, 'token', v_tok);
end;
$$;

create or replace function public.empleado_qr_renovar()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare e public.employees;
begin
  if public.get_my_role() is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select * into e from public.employees x where x.profile_id = auth.uid() and x.is_active order by x.created_at limit 1;
  if not found then
    raise exception 'Tu usuario no está ligado a una ficha de empleado: pedile al owner que la ligue' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('empleado_qr:' || e.id::text, 0));
  return jsonb_build_object('empleado_id', e.id, 'nombre', e.full_name, 'token', public._empleado_qr_nuevo(e.id));
end;
$$;

-- Gerencia (ronda 2): estado, renovar o anular el QR de un empleado de su local. NUNCA devuelve el token: el QR lo ve
-- solo el empleado en su app (así nadie registra un descuento «con QR» sin que el empleado esté).
create or replace function public.empleado_qr_gerencia(p_employee uuid, p_accion text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_rol text := public.get_my_role()::text; e public.employees; q public.empleado_qr;
begin
  if v_rol is null or v_rol not in ('owner', 'manager') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_accion is null or p_accion not in ('estado', 'renovar', 'anular') then
    raise exception 'Acción no válida' using errcode = '22023';
  end if;
  select * into e from public.employees x where x.id = p_employee;
  if not found then
    raise exception 'Empleado no encontrado' using errcode = 'P0001';
  end if;
  if v_rol = 'manager' and not public.club_puede_ver_local(e.location_id) then
    raise exception 'Empleado de otro local' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('empleado_qr:' || e.id::text, 0));
  if p_accion = 'anular' then
    update public.empleado_qr set revocado_en = now(), revocado_por = auth.uid()
     where employee_id = e.id and revocado_en is null;
  elsif p_accion = 'renovar' then
    if not e.is_active then
      raise exception 'Empleado inactivo: no tiene QR' using errcode = 'P0001';
    end if;
    perform public._empleado_qr_nuevo(e.id);
  end if;
  select * into q from public.empleado_qr x where x.employee_id = e.id and x.revocado_en is null;
  return jsonb_build_object('empleado_id', e.id, 'nombre', e.full_name, 'vigente', q.id is not null, 'desde', q.creado_en);
end;
$$;

-- Caja: de quién es el QR escaneado. Solo el vigente de un empleado activo del local.
create or replace function public._empleado_qr_resolver(p_token text, p_location text)
returns public.empleado_qr
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare q public.empleado_qr; e public.employees;
begin
  if p_token is null or btrim(p_token) !~ '^[0-9a-fA-F]{32}$' then
    raise exception 'QR no reconocido' using errcode = 'P0001';
  end if;
  select * into q from public.empleado_qr x where x.token = lower(btrim(p_token));
  if not found then
    raise exception 'QR no reconocido' using errcode = 'P0001';
  end if;
  if q.revocado_en is not null then
    raise exception 'Ese QR ya no sirve (se renovó o se anuló): pedile al empleado que abra el suyo en la app' using errcode = 'P0001';
  end if;
  select * into e from public.employees x where x.id = q.employee_id;
  if not e.is_active then
    raise exception 'Empleado inactivo: no tiene descuento' using errcode = 'P0001';
  end if;
  if e.location_id is distinct from p_location then
    raise exception 'Empleado de otro local' using errcode = 'P0001';
  end if;
  return q;
end;
$$;

create or replace function public.empleado_qr_leer(p_token text, p_location text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare q public.empleado_qr; e public.employees;
begin
  perform public._pos_descuento_caja(p_location);
  if not public.club_puede_ver_local(p_location) then   -- (la guardia de supabase/club_local_manager.test.ts lo pide en el cuerpo)
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  q := public._empleado_qr_resolver(p_token, p_location);
  select * into e from public.employees x where x.id = q.employee_id;
  return jsonb_build_object('empleado_id', e.id, 'nombre', e.full_name);
end;
$$;

-- ── 5. Registrar ────────────────────────────────────────────────────────────────────────────────
create or replace function public.pos_descuento_empleado_registrar(
  p_location text, p_ticket uuid, p_pos jsonb, p_token text, p_employee uuid, p_nota text, p_op uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol  text;
  u      public.pos_descuento_usos;
  q      public.empleado_qr;
  e      public.employees;
  t      public.pos_ndf_tickets;
  v_pos  jsonb;
  v_emp  uuid;
  v_via  text;
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_clave text;
  v_pedido text;
  v_abierto timestamptz;
begin
  v_rol := public._pos_descuento_caja(p_location);
  if not public.club_puede_ver_local(p_location) then   -- (la guardia de supabase/club_local_manager.test.ts lo pide en el cuerpo)
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  if p_op is null then
    raise exception 'Falta el identificador de la operación' using errcode = '22023';
  end if;
  select * into u from public.pos_descuento_usos x where x.client_op_id = p_op;
  if found then
    if u.registrado_por is distinct from auth.uid() or u.tipo <> 'empleado' then
      raise exception 'Operación repetida' using errcode = 'P0001';
    end if;
    return jsonb_build_object('id', u.id, 'empleado_id', u.employee_id, 'repetido', true);
  end if;
  if (p_ticket is null) = (p_pos is null) then
    raise exception 'Elegí el pedido' using errcode = '22023';
  end if;
  if (p_token is null) = (p_employee is null) then
    raise exception 'Escaneá el QR del empleado o elegilo de la lista' using errcode = '22023';
  end if;
  if p_token is not null then
    q := public._empleado_qr_resolver(p_token, p_location);
    v_emp := q.employee_id; v_via := 'qr';
  else
    if v_nota is null or char_length(v_nota) < 5 then
      raise exception 'Sin QR: escribí por qué (mínimo 5 letras)' using errcode = 'P0001';
    end if;
    -- (ronda 2) sin QR: de la lista (caja) o «vía gerencia» (owner/manager); nota obligatoria en los dos.
    v_emp := p_employee; v_via := case when v_rol in ('owner', 'manager') then 'gerencia' else 'lista' end;
  end if;
  select * into e from public.employees x where x.id = v_emp;
  if not found or not e.is_active then
    raise exception 'Empleado inactivo o no encontrado' using errcode = 'P0001';
  end if;
  if e.location_id is distinct from p_location then
    raise exception 'Empleado de otro local' using errcode = 'P0001';
  end if;
  if e.profile_id is not null and e.profile_id = auth.uid() then
    raise exception 'No podés registrar tu propio descuento: que lo registre otra persona' using errcode = 'P0001';
  end if;
  -- (ronda 3) un candado por local para todos los caminos (aviso, escáner por pedido y por factura, anotar): dos aparatos
  -- a la vez sobre el mismo pedido se ordenan y el segundo ve el registro del primero.
  perform pg_advisory_xact_lock(hashtextextended('pos_descuento:' || p_location, 0));
  if p_ticket is not null then
    t := public._pos_descuento_ticket(p_location, p_ticket, v_rol);
    v_clave := 'f:' || t.numero_factura;
  else
    v_pos := public.club_pos_ref(p_pos, p_location);
    if v_pos is null then
      raise exception 'Elegí el pedido' using errcode = '22023';
    end if;
    -- (ronda 2) un pedido, un registro: la factura elegida se guarda como ticket; el pedido abierto, por su clave.
    if v_pos->>'modo' = 'factura' then
      select * into t from public.pos_ndf_tickets x
       where x.local = p_location and x.numero_factura = v_pos->>'numero_factura' and x.estado in ('C', 'R');
      if t.id is not null and public._pos_descuento_ya_registrado(t.id) then
        raise exception 'Ese pedido ya tiene un descuento registrado' using errcode = 'P0001';
      end if;
      v_clave := 'f:' || (v_pos->>'numero_factura');
    else
      v_clave := 'p:' || (v_pos->>'pedido') || '@' || coalesce(v_pos->>'abierto_en', v_pos->>'visto', '');
      v_pedido := v_pos->>'pedido';
      v_abierto := coalesce(v_pos->>'abierto_en', v_pos->>'visto')::timestamptz;
    end if;
  end if;
  if exists (select 1 from public.pos_descuento_usos x where x.location_id = p_location and x.pos_clave = v_clave) then
    raise exception 'Ese pedido ya tiene un descuento registrado' using errcode = 'P0001';
  end if;
  insert into public.pos_descuento_usos (location_id, tipo, employee_id, ticket_id, pos_ref, pos_clave, pos_pedido, pos_abierto_en,
                                         jornada, pct, descuento_crc, via, qr_id, nota, registrado_por, client_op_id)
  values (p_location, 'empleado', e.id, t.id, v_pos, v_clave, v_pedido, v_abierto,
          coalesce(public._pos_jornada(t.fecha_registra), public._pos_jornada(now())),
          public._pos_descuento_pct(t.total_crc, t.servicio_crc, t.iva_crc, t.descuento_crc), t.descuento_crc, v_via,
          q.id, v_nota, auth.uid(), p_op)
  returning * into u;
  return jsonb_build_object('id', u.id, 'empleado_id', e.id, 'nombre', e.full_name, 'repetido', false);
exception when unique_violation then   -- dos aparatos a la vez sobre el mismo pedido: gana uno
  raise exception 'Ese pedido ya tiene un descuento registrado' using errcode = 'P0001';
end;
$$;

create or replace function public.pos_descuento_club_anotar(p_location text, p_ticket uuid, p_miembro uuid, p_nota text, p_op uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol  text;
  u      public.pos_descuento_usos;
  m      public.club_miembros;
  t      public.pos_ndf_tickets;
begin
  v_rol := public._pos_descuento_caja(p_location);
  if not public.club_puede_ver_local(p_location) then   -- (la guardia de supabase/club_local_manager.test.ts lo pide en el cuerpo)
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  if p_op is null or p_ticket is null or p_miembro is null then
    raise exception 'Elegí el pedido y la persona del Club' using errcode = '22023';
  end if;
  select * into u from public.pos_descuento_usos x where x.client_op_id = p_op;
  if found then
    if u.registrado_por is distinct from auth.uid() or u.tipo <> 'club' then
      raise exception 'Operación repetida' using errcode = 'P0001';
    end if;
    return jsonb_build_object('id', u.id, 'miembro_id', u.miembro_id, 'repetido', true);
  end if;
  select * into m from public.club_miembros x where x.id = p_miembro;
  if not found or m.estado <> 'activo' then
    raise exception 'Esa persona no está activa en el Club' using errcode = 'P0001';
  end if;
  if m.tipo <> 'socio' and not public.club_ve_ficha(m.location_id) then
    raise exception 'Ficha de otro local' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pos_descuento:' || p_location, 0));
  t := public._pos_descuento_ticket(p_location, p_ticket, v_rol);
  -- (ronda 2) si el cruce ya lo da por registrado (tarjeta o visita de socio), no se anota otra vez.
  if exists (select 1 from public.pos_descuentos_cruce(p_location, public._pos_jornada(t.fecha_registra),
                                                       public._pos_jornada(t.fecha_registra), null) c
              where c.ticket_id = t.id and c.registrado) then
    raise exception 'Ese pedido ya está registrado en el Club' using errcode = 'P0001';
  end if;
  insert into public.pos_descuento_usos (location_id, tipo, miembro_id, ticket_id, pos_clave, jornada, pct, descuento_crc, via, nota,
                                         registrado_por, client_op_id)
  values (p_location, 'club', m.id, t.id, 'f:' || t.numero_factura, public._pos_jornada(t.fecha_registra),
          public._pos_descuento_pct(t.total_crc, t.servicio_crc, t.iva_crc, t.descuento_crc), t.descuento_crc, 'lista',
          nullif(btrim(coalesce(p_nota, '')), ''), auth.uid(), p_op)
  returning * into u;
  return jsonb_build_object('id', u.id, 'miembro_id', m.id, 'nombre', m.nombre, 'repetido', false);
end;
$$;

-- ── 6. Reportes ─────────────────────────────────────────────────────────────────────────────────
-- Ticket del uso: el directo o, si se registró con el pedido abierto, la factura que cruza con su pos_ref.
create or replace function public._pos_descuento_uso_ticket(p_uso public.pos_descuento_usos)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(p_uso.ticket_id,
                  (public._pos_descuento_facturas_del_pedido(p_uso.location_id, p_uso.pos_pedido, p_uso.pos_abierto_en))[1],
                  case when p_uso.pos_ref is not null then (public.club_cruce_facturas(p_uso.location_id, p_uso.pos_ref, null))[1] end)
$$;

create or replace function public._pos_descuento_mes(p_mes date)
returns daterange
language plpgsql
immutable
set search_path = public, pg_temp
as $$
begin
  if p_mes is null then
    raise exception 'Mes no válido' using errcode = '22023';
  end if;
  return daterange(date_trunc('month', p_mes)::date, (date_trunc('month', p_mes) + interval '1 month')::date, '[)');
end;
$$;

create or replace function public._pos_descuento_gerencia(p_location text)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_rol text := public.get_my_role()::text;
begin
  if v_rol is null or v_rol not in ('owner', 'manager') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_location is null or not exists (select 1 from public.locations l where l.id = p_location) then
    raise exception 'Local no válido' using errcode = '22023';
  end if;
  if not public.club_puede_ver_local(p_location) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.pos_descuento_empleado_reporte(p_mes date, p_location text)
returns table (employee_id uuid, nombre text, activo boolean, usos bigint, descuento_crc numeric, por_qr bigint, por_lista bigint,
               sin_factura bigint, por_gerencia bigint)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_r daterange := public._pos_descuento_mes(p_mes);
begin
  perform public._pos_descuento_gerencia(p_location);
  if not public.club_puede_ver_local(p_location) then   -- (la guardia de supabase/club_local_manager.test.ts lo pide en el cuerpo)
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  return query
  with u as (
    select x.*, public._pos_descuento_uso_ticket(x) tid
      from public.pos_descuento_usos x
     where x.location_id = p_location and x.tipo = 'empleado' and x.jornada <@ v_r
  )
  select e.id, e.full_name, e.is_active, count(*), coalesce(sum(coalesce(u.descuento_crc, t.descuento_crc)), 0),
         count(*) filter (where u.via = 'qr'), count(*) filter (where u.via = 'lista'), count(*) filter (where u.tid is null),
         count(*) filter (where u.via = 'gerencia')
    from u
    join public.employees e on e.id = u.employee_id
    left join public.pos_ndf_tickets t on t.id = u.tid
   group by e.id, e.full_name, e.is_active
   order by 5 desc, 2;
end;
$$;

create or replace function public.pos_descuento_empleado_detalle(p_mes date, p_location text, p_employee uuid)
returns table (id uuid, jornada date, hora timestamptz, area text, mesa text, pct numeric, descuento_crc numeric, via text,
               nota text, registrado_por text, registrado_en timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_r daterange := public._pos_descuento_mes(p_mes);
begin
  perform public._pos_descuento_gerencia(p_location);
  if not public.club_puede_ver_local(p_location) then   -- (la guardia de supabase/club_local_manager.test.ts lo pide en el cuerpo)
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  return query
  with u as (
    select x.*, public._pos_descuento_uso_ticket(x) tid
      from public.pos_descuento_usos x
     where x.location_id = p_location and x.tipo = 'empleado' and x.employee_id = p_employee and x.jornada <@ v_r
  )
  select u.id, u.jornada, coalesce(t.fecha_registra, u.registrado_en),
         coalesce(public._pos_area_norm(coalesce(t.area_factura, t.area)), u.pos_ref->>'area'),
         coalesce(public._pos_mesa_norm(coalesce(t.mesa_factura, t.mesa)), u.pos_ref->>'mesa'),
         coalesce(u.pct, public._pos_descuento_pct(t.total_crc, t.servicio_crc, t.iva_crc, t.descuento_crc)),
         coalesce(u.descuento_crc, t.descuento_crc), u.via, u.nota, p.full_name, u.registrado_en
    from u
    left join public.pos_ndf_tickets t on t.id = u.tid
    left join public.profiles p on p.id = u.registrado_por
   order by u.registrado_en;
end;
$$;

-- El empleado: solo lo suyo, sin quién lo registró ni datos de otros.
create or replace function public.pos_descuento_mios(p_mes date)
returns table (jornada date, hora timestamptz, pct numeric, descuento_crc numeric)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_r daterange := public._pos_descuento_mes(p_mes);
begin
  if public.get_my_role() is null then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  return query
  with u as (
    select x.*, public._pos_descuento_uso_ticket(x) tid
      from public.pos_descuento_usos x
     where x.tipo = 'empleado' and x.jornada <@ v_r
       and x.employee_id in (select e.id from public.employees e where e.profile_id = auth.uid())
  )
  select u.jornada, coalesce(t.fecha_registra, u.registrado_en),
         coalesce(u.pct, public._pos_descuento_pct(t.total_crc, t.servicio_crc, t.iva_crc, t.descuento_crc)),
         coalesce(u.descuento_crc, t.descuento_crc)
    from u left join public.pos_ndf_tickets t on t.id = u.tid
   order by u.registrado_en;
end;
$$;

-- ── 7. Grants ───────────────────────────────────────────────────────────────────────────────────
revoke all on function public._pos_jornada(timestamptz) from public, anon;
revoke all on function public._pos_descuento_pct(numeric, numeric, numeric, numeric) from public, anon;
revoke all on function public._pos_descuento_banda(numeric) from public, anon;
revoke all on function public._pos_mesa_norm(text) from public, anon;
revoke all on function public._pos_area_norm(text) from public, anon;
grant execute on function public._pos_jornada(timestamptz), public._pos_descuento_pct(numeric, numeric, numeric, numeric),
  public._pos_descuento_banda(numeric), public._pos_mesa_norm(text), public._pos_area_norm(text) to authenticated, service_role;
revoke all on function public._pos_descuento_usos_solo_insercion() from public, anon, authenticated;
revoke all on function public._pos_descuento_caja(text) from public, anon, authenticated;
revoke all on function public._pos_descuento_ticket(text, uuid, text) from public, anon, authenticated;
revoke all on function public._pos_descuento_ya_registrado(uuid) from public, anon, authenticated;
revoke all on function public._pos_descuento_facturas_del_pedido(text, text, timestamptz) from public, anon, authenticated;
revoke all on function public._empleado_qr_nuevo(uuid) from public, anon, authenticated;
revoke all on function public._empleado_qr_resolver(text, text) from public, anon, authenticated;
revoke all on function public._pos_descuento_uso_ticket(public.pos_descuento_usos) from public, anon, authenticated;
revoke all on function public._pos_descuento_mes(date) from public, anon, authenticated;
revoke all on function public._pos_descuento_gerencia(text) from public, anon, authenticated;
revoke all on function public.pos_descuentos_cruce(text, date, date, text) from public, anon;
revoke all on function public.pos_descuentos_resumen(text, date, date) from public, anon;
revoke all on function public.empleado_qr_mio() from public, anon;
revoke all on function public.empleado_qr_renovar() from public, anon;
revoke all on function public.empleado_qr_gerencia(uuid, text) from public, anon;
revoke all on function public.empleado_qr_leer(text, text) from public, anon;
revoke all on function public.pos_descuento_empleado_registrar(text, uuid, jsonb, text, uuid, text, uuid) from public, anon;
revoke all on function public.pos_descuento_club_anotar(text, uuid, uuid, text, uuid) from public, anon;
revoke all on function public.pos_descuento_empleado_reporte(date, text) from public, anon;
revoke all on function public.pos_descuento_empleado_detalle(date, text, uuid) from public, anon;
revoke all on function public.pos_descuento_mios(date) from public, anon;
grant execute on function public.pos_descuentos_cruce(text, date, date, text), public.pos_descuentos_resumen(text, date, date),
  public.empleado_qr_mio(), public.empleado_qr_renovar(), public.empleado_qr_gerencia(uuid, text), public.empleado_qr_leer(text, text),
  public.pos_descuento_empleado_registrar(text, uuid, jsonb, text, uuid, text, uuid),
  public.pos_descuento_club_anotar(text, uuid, uuid, text, uuid), public.pos_descuento_empleado_reporte(date, text),
  public.pos_descuento_empleado_detalle(date, text, uuid), public.pos_descuento_mios(date) to authenticated;

commit;
