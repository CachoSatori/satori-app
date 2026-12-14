-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 266 · Caja: posible pago repetido (mismo proveedor, monto y día CR)                  ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Caso (14-dic): un pago a un proveedor se cargó dos veces el mismo día, con la misma referencia y el mismo monto; los
-- dos quedaron aprobados y se pagó una sola vez. Decisión del dueño (pop-up): «Aviso al cargar el pago y en Pendientes».
-- No bloquea nada.
--   · El aviso al cargar vive en la pantalla (lee los movimientos que ya tiene; no necesita esta migración).
--   · Esta migración da la MARCA PERSISTENTE, calculada en la base (no depende del cliente):
--       caja_pagos_repetidos(local, desde): pares de egresos no rechazados del MISMO proveedor, MISMO local, MISMO día
--         CR (el del turno; sin turno, el día CR del registro: regla 11) y MISMO monto (₡ a ±1 y $ exacto), que nadie
--         confirmó como «es otro pago». Owner, contador, manager y cajero, solo de sus locales (mis_locales()).
--       caja_pago_repetido_confirmar(pago, otros, nota): «Sí, es otro pago» → una fila por par en
--         caja_pago_repetido_ok con quién, rol y cuándo. Solo pares que de verdad son iguales, visibles y sin rechazados.
--   · Si se borra (o se rechaza) uno de los dos pagos, el par deja de salir solo. La FK borra la confirmación con el pago.
-- NO cambia: cash_movements (I5: nada de acá los escribe), montos, estados, sagrados ni ninguna función existente.
-- Sin pg_net. Guarda: que nada de la 266 exista y que la 266 no esté en el ledger.
-- Vuelta atrás: scripts/sql/266_rollback.sql. Pruebas: scripts/sql/266_pruebas.sql. PASE: docs/pases/PASE-266-pago-repetido.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda266$
begin
  if to_regclass('public.caja_pago_repetido_ok') is not null
     or to_regprocedure('public.caja_pagos_repetidos(text,date)') is not null
     or to_regprocedure('public.caja_pago_repetido_confirmar(uuid,uuid[],text)') is not null
     or to_regprocedure('public._caja_pago_dia(uuid)') is not null then
    raise exception '266: ya existen objetos de la 266: se para sin tocar nada';
  end if;
  if exists (select 1 from supabase_migrations.schema_migrations where version = '266') then
    raise exception '266: la 266 ya está en el ledger: se para sin tocar nada';
  end if;
end
$guarda266$;

-- ── 1. Confirmaciones «es otro pago» ───────────────────────────────────────────────────────────────────────────────
create table public.caja_pago_repetido_ok (
  id             uuid primary key default gen_random_uuid(),
  mov_a          uuid not null references public.cash_movements(id) on delete cascade,
  mov_b          uuid not null references public.cash_movements(id) on delete cascade,
  location_id    text not null,
  confirmado_por uuid not null default auth.uid(),
  confirmado_rol text not null,
  nota           text,
  created_at     timestamptz not null default now(),
  constraint caja_pago_repetido_ok_orden check (mov_a < mov_b),
  constraint caja_pago_repetido_ok_par unique (mov_a, mov_b)
);
create index caja_pago_repetido_ok_b on public.caja_pago_repetido_ok (mov_b);
alter table public.caja_pago_repetido_ok enable row level security;
-- Lectura: los cuatro roles que ven Caja, solo de sus locales. Escritura: solo por caja_pago_repetido_confirmar.
create policy caja_pago_repetido_ok_select on public.caja_pago_repetido_ok for select to authenticated
  using (public.get_my_role()::text in ('owner', 'manager', 'contador', 'cajero')
         and location_id = any (public.mis_locales()));
revoke all on table public.caja_pago_repetido_ok from public, anon, authenticated;
grant select on table public.caja_pago_repetido_ok to authenticated;
comment on table public.caja_pago_repetido_ok is
  'Mig 266. «Sí, es otro pago»: el par (mov_a < mov_b) de pagos iguales (mismo proveedor, local, día CR y monto) que alguien confirmó como dos pagos distintos. Quién, rol y cuándo. Se escribe solo con caja_pago_repetido_confirmar.';

-- ── 2. Día CR de un movimiento (regla 11: el del turno; sin turno, el del registro) ──────────────────────────────────
create function public._caja_pago_dia(p_mov uuid)
returns date
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select coalesce(s.session_date, (m.created_at at time zone 'America/Costa_Rica')::date)
    from public.cash_movements m left join public.cash_sessions s on s.id = m.session_id
   where m.id = p_mov;
$function$;
revoke all on function public._caja_pago_dia(uuid) from public, anon, authenticated;

-- ── 3. caja_pagos_repetidos: los pares sin confirmar ─────────────────────────────────────────────────────────────────
create function public.caja_pagos_repetidos(p_local text default null, p_desde date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol   text := public.get_my_role()::text;
  v_locs  text[] := public.mis_locales();
  v_desde date := coalesce(p_desde, (now() at time zone 'America/Costa_Rica')::date - 45);
begin
  if v_rol is null or v_rol not in ('owner', 'manager', 'contador', 'cajero') then
    raise exception 'Solo owner, manager, contador y cajero ven los pagos repetidos' using errcode = '42501';
  end if;
  if p_local is not null and not (p_local = any (v_locs)) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  return coalesce((
    with m as (
      select cm.id, cm.supplier_id, cm.supplier_name, cm.location_id, cm.amount_crc, cm.amount_usd, cm.method,
             cm.description, cm.created_at, cm.created_by, cm.status,
             coalesce(s.session_date, (cm.created_at at time zone 'America/Costa_Rica')::date) as dia
        from public.cash_movements cm left join public.cash_sessions s on s.id = cm.session_id
       where cm.supplier_id is not null
         and cm.movement_type::text like 'egreso%'
         and cm.status::text <> 'rechazado'
         and (coalesce(cm.amount_crc, 0) > 0 or coalesce(cm.amount_usd, 0) > 0)
         and cm.location_id = any (v_locs)
         and (p_local is null or cm.location_id = p_local)
         and coalesce(s.session_date, (cm.created_at at time zone 'America/Costa_Rica')::date) >= v_desde
    )
    select jsonb_agg(jsonb_build_object(
             'mov_a', a.id, 'mov_b', b.id, 'supplier_id', a.supplier_id, 'proveedor', coalesce(sp.name, a.supplier_name),
             'location_id', a.location_id, 'dia', a.dia, 'amount_crc', a.amount_crc, 'amount_usd', a.amount_usd,
             'a', jsonb_build_object('hora', a.created_at, 'referencia', a.description, 'metodo', a.method,
                                     'estado', a.status, 'quien', pa.full_name),
             'b', jsonb_build_object('hora', b.created_at, 'referencia', b.description, 'metodo', b.method,
                                     'estado', b.status, 'quien', pb.full_name))
           order by a.dia desc, a.id, b.id)
      from m a
      join m b on b.supplier_id = a.supplier_id and b.location_id = a.location_id and b.dia = a.dia and a.id < b.id
              and abs(coalesce(a.amount_crc, 0) - coalesce(b.amount_crc, 0)) <= 1
              and coalesce(a.amount_usd, 0) = coalesce(b.amount_usd, 0)
      left join public.suppliers sp on sp.id = a.supplier_id
      left join public.profiles pa on pa.id = a.created_by
      left join public.profiles pb on pb.id = b.created_by
     where not exists (select 1 from public.caja_pago_repetido_ok k where k.mov_a = a.id and k.mov_b = b.id)
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.caja_pagos_repetidos(text, date) from public, anon, authenticated;
grant execute on function public.caja_pagos_repetidos(text, date) to authenticated;
comment on function public.caja_pagos_repetidos(text, date) is
  'Mig 266. Pares de egresos no rechazados con proveedor: mismo proveedor, local, día CR (turno; sin turno, registro) y monto (₡ ±1, $ exacto), sin confirmar como «es otro pago». Desde p_desde (por defecto hoy CR − 45). Owner, manager, contador y cajero de sus locales. Solo lectura.';

-- ── 4. caja_pago_repetido_confirmar: «Sí, es otro pago» ─────────────────────────────────────────────────────────────
create function public.caja_pago_repetido_confirmar(p_mov uuid, p_otros uuid[], p_nota text default null)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public.get_my_role()::text;
  v_locs text[] := public.mis_locales();
  v_m    public.cash_movements%rowtype;
  v_o    public.cash_movements%rowtype;
  v_otro uuid;
  v_n    integer := 0;
begin
  if v_rol is null or v_rol not in ('owner', 'manager', 'contador', 'cajero') then
    raise exception 'Solo owner, manager, contador y cajero confirman un pago' using errcode = '42501';
  end if;
  if p_mov is null or p_otros is null or cardinality(p_otros) = 0 or cardinality(p_otros) > 20 then
    raise exception 'caja_pago_repetido_confirmar: faltan los pagos' using errcode = '22023';
  end if;
  select * into v_m from public.cash_movements where id = p_mov;
  if not found or not (v_m.location_id = any (v_locs)) then
    raise exception 'Ese pago no existe o no es de tu local' using errcode = '42501';
  end if;
  if v_m.status::text = 'rechazado' then
    raise exception 'Ese pago está rechazado: no cuenta como pago, no hay nada que confirmar' using errcode = '22023';
  end if;
  foreach v_otro in array p_otros loop
    continue when v_otro = p_mov;
    select * into v_o from public.cash_movements where id = v_otro;
    if not found or v_o.status::text = 'rechazado' or v_o.location_id is distinct from v_m.location_id
       or v_o.supplier_id is distinct from v_m.supplier_id or v_m.supplier_id is null
       or abs(coalesce(v_o.amount_crc, 0) - coalesce(v_m.amount_crc, 0)) > 1
       or coalesce(v_o.amount_usd, 0) <> coalesce(v_m.amount_usd, 0)
       or public._caja_pago_dia(v_otro) is distinct from public._caja_pago_dia(p_mov) then
      raise exception 'Esos pagos no son iguales (proveedor, local, día o monto): no hay nada que confirmar' using errcode = '22023';
    end if;
    insert into public.caja_pago_repetido_ok (mov_a, mov_b, location_id, confirmado_por, confirmado_rol, nota)
    values (least(p_mov, v_otro), greatest(p_mov, v_otro), v_m.location_id, auth.uid(), v_rol, nullif(btrim(p_nota), ''))
    on conflict (mov_a, mov_b) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end;
$function$;
revoke all on function public.caja_pago_repetido_confirmar(uuid, uuid[], text) from public, anon, authenticated;
grant execute on function public.caja_pago_repetido_confirmar(uuid, uuid[], text) to authenticated;
comment on function public.caja_pago_repetido_confirmar(uuid, uuid[], text) is
  'Mig 266. «Sí, es otro pago»: guarda el par (pago, cada otro) en caja_pago_repetido_ok con quién, rol y cuándo, si de verdad son iguales (proveedor, local, día CR, monto), ninguno rechazado y del local del usuario. Devuelve cuántos pares nuevos. No toca cash_movements.';

commit;
