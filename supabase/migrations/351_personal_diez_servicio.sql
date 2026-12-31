-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 351 · Personal, PR 6 (primera parte): el reparto del 10 % de servicio, calculado en la base ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Va después de la 324 y la 327.
--
-- La regla (firmada el 17-ago): por jornada (corte 05:00, _pos_jornada) y por local, servicio del día ÷ minutos de ese día de quienes participan ×
-- minutos de la persona. La quincena es la suma de los días.
--   · Fuente única: pos_ndf_tickets.servicio_crc de las facturas cerradas (estado C). Nunca ventas_dias, y el 10 % no se recalcula.
--   · Quien no participa no cobra ni cuenta en el divisor. Quien no está definido, tampoco, y se avisa.
--   · Día con servicio y sin minutos de participantes: no se reparte ni se arrastra; sale en «sin_repartir». Día sin ninguna factura: «falta_venta»,
--     no un cero.
--   · Las cuotas de cada día llevan decimales. El total del período se redondea al colón UNA vez y los colones que sobran van por mayor resto
--     (empate: por ficha, orden fijo). Lo repartido suma exactamente ese total y nadie se mueve ₡1 o más.
-- No es propina, IVA ni costo laboral. Acá no se aprueba, congela ni paga nada.
--
-- Qué crea:
--   · per_reglas_servicio: desde cuándo rige la regla, por local. Solo inserta. Hoy la única forma es 'horas_dia'.
--   · per_servicio_participa: persona (ficha de la 327), sí o no, desde cuándo, por local. Solo inserta; con el mismo «desde» vale la última.
--   · per_servicio_regla (leer), per_servicio_regla_guardar y per_servicio_participa_guardar (solo owner), per_servicio_calcular (recibe las horas) y
--     per_servicio_vista (la vista previa, con las horas de Propinas).
-- Quién: owner, todo. Contador lee y calcula. Los demás roles, anon y la cuenta inactiva: 42501. Tablas con RLS, sin políticas ni permisos.
--
-- DÓNDE SE ENCHUFAN LAS MARCAS (PR 2): _per_servicio_horas(local, desde, hasta) es el único lugar que sabe de dónde salen las horas. Hoy lee
-- Propinas; cuando haya tramos, se reemplaza esa función y el cálculo no cambia.
--
-- No toca caja (I5), propinas (solo lee), sagrados, employees ni las tablas de la 327; no reemplaza ninguna función; no siembra datos. Sin pg_net.
-- Vuelta atrás: scripts/sql/351_rollback.sql (antes que la de la 327). Pruebas: scripts/sql/351_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda351$
begin
  if to_regclass('public.per_fichas') is null or to_regprocedure('public._per_porton(text,uuid,boolean)') is null or to_regprocedure('public._per_acceso(text)') is null
     or to_regprocedure('public._per_solo_inserta()') is null or to_regprocedure('public._pos_jornada(timestamptz)') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'pos_ndf_tickets' and column_name = 'servicio_crc')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tip_sessions' and column_name = 'location_id') then
    raise exception '351: falta algo de la 062, la 091, la 284 o la 327. Se para sin tocar nada';
  end if;
  if to_regclass('public.per_reglas_servicio') is not null or to_regclass('public.per_servicio_participa') is not null
     or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'per\_servicio\_%' or proname like '\_per\_servicio\_%')) then
    raise exception '351: ya hay algo del 10 %% de servicio. Se para sin tocar nada';
  end if;
end $guarda351$;

-- ── 1. Tablas ──
create table public.per_reglas_servicio (
  n            bigint      generated always as identity primary key,
  location_id  text        not null references public.locations (id),
  forma        text        not null default 'horas_dia' check (forma = 'horas_dia'),   -- por horas, cada día: la única firmada
  desde        date        not null,
  por          uuid        not null,
  en           timestamptz not null default clock_timestamp()
);
create index per_reglas_servicio_idx on public.per_reglas_servicio (location_id, desde desc, n desc);

create table public.per_servicio_participa (
  n            bigint      generated always as identity primary key,   -- con el mismo «desde» vale la última cargada
  ficha_id     uuid        not null references public.per_fichas (id),
  location_id  text        not null references public.locations (id),
  participa    boolean     not null,
  desde        date        not null,
  por          uuid        not null,
  en           timestamptz not null default clock_timestamp()
);
create index per_servicio_participa_idx on public.per_servicio_participa (location_id, ficha_id, desde desc, n desc);

do $rls351$ declare t text; begin
  foreach t in array array['per_reglas_servicio', 'per_servicio_participa'] loop
    execute format('create trigger %I before update or delete on public.%I for each row execute function public._per_solo_inserta()', t || '_solo_inserta', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('revoke all on sequence public.%I from public, anon, authenticated', t || '_n_seq');
  end loop;
end $rls351$;

-- ── 2. Ayudantes internos (nadie de la app los ejecuta) ──
-- La ficha que está en uso: si se juntó con otra (per_unir), la otra
create function public._per_servicio_ficha(p_ficha uuid) returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  with recursive r(id, sigue, i) as (
    select f.id, f.unida_a, 0 from public.per_fichas f where f.id = p_ficha
    union all select f.id, f.unida_a, r.i + 1 from r join public.per_fichas f on f.id = r.sigue where r.i < 20)
  select id from r where sigue is null $$;

-- La fila única «COCINA» de Propinas junta a todo el turno de cocina: no son horas de una persona
create function public._per_servicio_es_grupo(p_empleado uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.employees e where e.id = p_empleado and e.role::text = 'cocina' and upper(btrim(e.full_name)) = 'COCINA') $$;

-- ¿Se le puede definir si participa acá? Ficha en uso, con contrato en el local, y que no sea la fila de grupo
create function public._per_servicio_vale(p_ficha uuid, p_local text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.per_fichas f where f.id = p_ficha and f.unida_a is null)
     and exists (select 1 from public.per_contratos c where c.ficha_id = p_ficha and c.location_id = p_local)
     and not exists (select 1 from public.per_ficha_empleados x where x.ficha_id = p_ficha and x.principal and public._per_servicio_es_grupo(x.empleado_id)) $$;

-- Quién mira: owner o contador del local. Los demás, 42501
create function public._per_servicio_leer(p_local text) returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public._per_acceso(p_local) is distinct from 'todo' then raise exception 'el 10 %% lo ve el dueño o el contador' using errcode = '42501'; end if;
end $$;

-- Quién cambia: solo el owner. La versión es lo último cargado en el local: si alguien cambió algo mientras tanto, se frena
create function public._per_servicio_version(p_local text) returns bigint language sql stable security definer set search_path = public, pg_temp as $$
  select (select count(*) from public.per_reglas_servicio where location_id = p_local) + (select count(*) from public.per_servicio_participa where location_id = p_local) $$;

create function public._per_servicio_cambiar(p_local text, p_version bigint, p_desde date) returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._per_porton(p_local, null, true);
  if (select public.get_my_role())::text is distinct from 'owner' then raise exception 'la regla del 10 %% la cambia solo el dueño' using errcode = '42501'; end if;
  if p_version is distinct from public._per_servicio_version(p_local) then raise exception 'otra persona cambió la regla: volvé a abrirla' using errcode = 'P0001', detail = 'cambio'; end if;
  if p_desde is null or p_desde not between date '2024-01-01' and public._per_hoy() + 400 then raise exception 'revisá desde cuándo rige' using errcode = '22023'; end if;
end $$;

-- La lista [{ficha, participa}] de un cambio o de una prueba, revisada
create function public._per_servicio_lista(p_local text, p_lista jsonb) returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_lista is null or jsonb_typeof(p_lista) <> 'array' or jsonb_array_length(p_lista) not between 1 and 500 then raise exception 'falta decir quién participa' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_lista) x where jsonb_typeof(x->'participa') is distinct from 'boolean' or coalesce(x->>'ficha', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') then
    raise exception 'cada persona lleva sí o no' using errcode = '22023'; end if;
  if (select count(*) <> count(distinct lower(x->>'ficha')) from jsonb_array_elements(p_lista) x) then raise exception 'hay una persona repetida' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_lista) x where not public._per_servicio_vale((x->>'ficha')::uuid, p_local)) then raise exception 'hay alguien que no es de este local' using errcode = '22023'; end if;
end $$;

-- ── 3. La cuenta. No mira permisos: la llaman per_servicio_calcular y per_servicio_vista, que ya los miraron ──
-- p_horas: [{persona: <ficha>, jornada: <fecha>, minutos: <entero>}]; las repetidas del mismo día se suman.
-- jit = off: el planificador exagera las filas de los jsonb y compilar costaba 2 s para una cuenta de 0,1 s.
-- p_prueba (opcional, no se guarda): {regla_desde, desde, participan: [{ficha, participa}]}, como si ya estuviera cargado.
create function public._per_servicio_cuenta(p_local text, p_desde date, p_hasta date, p_horas jsonb, p_prueba jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp set jit = off as $$
declare v jsonb; v_mal date; v_hoy date := public._pos_jornada(now()); v_ultima timestamptz;
begin
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 61 then raise exception 'revisá las fechas: hasta 62 días' using errcode = '22023'; end if;
  if p_horas is null or jsonb_typeof(p_horas) <> 'array' or jsonb_array_length(p_horas) > 20000 then raise exception 'faltan las horas' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_horas) x where jsonb_typeof(x) <> 'object' or jsonb_typeof(x->'minutos') is distinct from 'number' or x->>'minutos' !~ '^[0-9]{1,4}$'
               or coalesce(x->>'persona', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or coalesce(x->>'jornada', '') !~ '^\d{4}-\d{2}-\d{2}$') then
    raise exception 'las horas van por persona y jornada, en minutos enteros' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_horas) x where (x->>'jornada')::date not between p_desde and p_hasta) then raise exception 'hay horas de otro período' using errcode = '22023'; end if;
  if exists (select 1 from (select distinct (x->>'persona')::uuid as f from jsonb_array_elements(p_horas) x) q
              where not exists (select 1 from public.per_contratos c where c.ficha_id = public._per_servicio_ficha(q.f) and c.location_id = p_local)) then
    raise exception 'hay horas de alguien que no es de este local' using errcode = '22023'; end if;
  select q.d into v_mal from (select u.en_uso f, y.d, sum(y.m) m from (select (x->>'persona')::uuid p, (x->>'jornada')::date d, sum((x->>'minutos')::int) m from jsonb_array_elements(p_horas) x group by 1, 2) y
      join (select z.p, public._per_servicio_ficha(z.p) en_uso from (select distinct (x->>'persona')::uuid p from jsonb_array_elements(p_horas) x) z) u on u.p = y.p group by 1, 2) q where q.m > 1440 order by q.d limit 1;
  if v_mal is not null then raise exception 'hay alguien con más de 24 horas el %', v_mal using errcode = '22023'; end if;
  -- hasta cuándo se sabe la venta: lo último que leyó el agente del PoS
  select least(now(), c.last_poll_at) into v_ultima from public.pos_ndf_cursor c where c.local = p_local;
  v_ultima := coalesce(v_ultima, now());

  with uso as materialized (   -- cada ficha nombrada, una sola vez, con la que hoy está en uso
    select u.ficha, public._per_servicio_ficha(u.ficha) as en_uso from (select s.ficha_id as ficha from public.per_servicio_participa s where s.location_id = p_local union select (x->>'persona')::uuid from jsonb_array_elements(p_horas) x) u
  ), cal as materialized (
    select p_desde + i as dia, coalesce((p_prueba->>'regla_desde')::date <= p_desde + i, false)
             or exists (select 1 from public.per_reglas_servicio r where r.location_id = p_local and r.desde <= p_desde + i) as rige
      from generate_series(0, p_hasta - p_desde) i
  ), vta as materialized (
    select public._pos_jornada(t.fecha_registra) as dia, count(*) as facturas, count(*) filter (where t.servicio_crc is null) as sin_dato, coalesce(sum(t.servicio_crc), 0) as servicio
      from public.pos_ndf_tickets t
     where t.local = p_local and t.estado = 'C'
       and t.fecha_registra >= (p_desde + time '05:00') at time zone 'America/Costa_Rica' and t.fecha_registra < (p_hasta + 1 + time '05:00') at time zone 'America/Costa_Rica'
     group by 1
  ), sp as materialized (   -- lo cargado y, si hay, la prueba (como si fuera lo último)
    select u.en_uso as ficha, s.ficha_id as cargada_en, s.participa, s.desde, s.n from public.per_servicio_participa s join uso u on u.ficha = s.ficha_id where s.location_id = p_local
    union all
    select (x->>'ficha')::uuid, (x->>'ficha')::uuid, (x->>'participa')::boolean, (p_prueba->>'desde')::date, 9223372036854775807 from jsonb_array_elements(coalesce(p_prueba->'participan', '[]')) x
  ), h as materialized (
    select q.ficha, q.dia, q.minutos, pa.participa
      from (select u.en_uso as ficha, (x->>'jornada')::date as dia, sum((x->>'minutos')::int) as minutos from jsonb_array_elements(p_horas) x join uso u on u.ficha = (x->>'persona')::uuid group by 1, 2) q
      -- lo vigente ese día. Si se juntaron dos fichas, manda lo cargado en la que quedó
      left join lateral (select s.participa from sp s where s.ficha = q.ficha and s.desde <= q.dia order by (s.cargada_en = q.ficha) desc, s.desde desc, s.n desc limit 1) pa on true
     where q.minutos > 0
  ), d as materialized (
    select c.dia, coalesce(v.servicio, 0) as servicio, coalesce(v.facturas, 0) as facturas, coalesce(v.sin_dato, 0) as sin_dato, coalesce(m.minutos, 0) as minutos,
           case when v.dia is null and c.dia >= v_hoy then 'por_venir' when v.dia is null then 'falta_venta' when not c.rige then 'sin_regla'
                when coalesce(m.minutos, 0) = 0 then 'sin_horas' else 'se_reparte' end as estado,
           v.dia is not null and v_ultima < (c.dia + 1 + time '05:00') at time zone 'America/Costa_Rica' as en_curso
      from cal c left join vta v on v.dia = c.dia
      left join (select dia, sum(minutos) as minutos from h where participa group by dia) m on m.dia = c.dia
  ), q as materialized (
    select h.ficha, h.dia, h.minutos, h.participa,
           case when d.estado in ('falta_venta', 'por_venir', 'sin_regla') then null when h.participa is true then d.servicio::numeric(38, 20) * h.minutos / d.minutos else 0 end as cuota
      from h join d on d.dia = h.dia
  ), pe as materialized (
    select ficha, sum(minutos) as minutos, coalesce(sum(minutos) filter (where participa), 0) as minutos_participa, round(coalesce(sum(cuota), 0), 12) as exacto,
           case when bool_or(participa is null) then 'sin_definir' when bool_and(participa) then 'si' when bool_or(participa) then 'cambia' else 'no' end as participa
      from q group by ficha
  ), tot as (
    select coalesce(sum(servicio) filter (where estado = 'se_reparte'), 0) as repartible, coalesce(sum(servicio) filter (where estado in ('sin_horas', 'sin_regla')), 0) as sin_repartir from d
  ), fin as materialized (   -- mayor resto: los colones que faltan para el total, de a uno
    select pe.*, floor(exacto) + case when row_number() over (order by exacto - floor(exacto) desc, ficha) <= round((select repartible from tot)) - sum(floor(exacto)) over () then 1 else 0 end as total from pe
  ), nombres as (select f.ficha, public._per_nombre(f.ficha) as nombre from (select ficha from pe union select ficha from sp) f)
  select jsonb_build_object('local', p_local, 'desde', p_desde, 'hasta', p_hasta,
    'personas', coalesce((select jsonb_agg(jsonb_build_object('ficha', f.ficha, 'nombre', n.nombre, 'participa', f.participa, 'minutos', f.minutos, 'minutos_participa', f.minutos_participa,
         'exacto', round(f.exacto, 4), 'total', f.total,
         'dias', (select jsonb_agg(jsonb_build_object('dia', q.dia, 'minutos', q.minutos, 'participa', q.participa, 'cuota', round(q.cuota, 4)) order by q.dia) from q where q.ficha = f.ficha)) order by n.nombre, f.ficha)
       from fin f join nombres n on n.ficha = f.ficha), '[]'::jsonb),
    'dias', (select jsonb_agg(jsonb_build_object('dia', d.dia, 'estado', d.estado, 'servicio', case when d.estado not in ('falta_venta', 'por_venir') then d.servicio end, 'facturas', d.facturas, 'minutos', d.minutos, 'en_curso', d.en_curso) order by d.dia) from d),
    'sin_repartir', coalesce((select jsonb_agg(jsonb_build_object('dia', d.dia, 'monto', d.servicio, 'motivo', d.estado) order by d.dia) from d where d.estado in ('sin_horas', 'sin_regla') and d.servicio <> 0), '[]'::jsonb),
    'falta_venta', coalesce((select jsonb_agg(d.dia order by d.dia) from d where d.estado = 'falta_venta'), '[]'::jsonb),
    'sin_definir', coalesce((select jsonb_agg(n.nombre order by n.nombre) from pe join nombres n on n.ficha = pe.ficha where pe.participa = 'sin_definir'), '[]'::jsonb),
    -- participa y no tiene ninguna hora en el período: o no trabajó, o sus horas no están
    'sin_horas', coalesce((select jsonb_agg(n.nombre order by n.nombre) from nombres n
         cross join lateral (select s.participa from sp s where s.ficha = n.ficha and s.desde <= p_hasta order by (s.cargada_en = n.ficha) desc, s.desde desc, s.n desc limit 1) u
        where u.participa and not exists (select 1 from pe where pe.ficha = n.ficha)
          and exists (select 1 from public.per_contratos c where c.ficha_id = n.ficha and c.location_id = p_local and c.ingreso <= p_hasta and coalesce(c.salida, 'infinity') >= p_desde)), '[]'::jsonb),
    'control', (select jsonb_build_object('pos', p.total, 'repartible', t.repartible, 'sin_repartir', t.sin_repartir, 'a_repartir', round(t.repartible), 'repartido', r.total, 'facturas_sin_dato', (select sum(sin_dato) from d), 'facturas_anuladas', p.anuladas,
         'cuadra', r.total = round(t.repartible) and p.total = t.repartible + t.sin_repartir and r.mayor < 1)
       from tot t cross join (select coalesce(sum(total), 0) as total, coalesce(max(abs(total - exacto)), 0) as mayor from fin) r
       -- el 10 % del PoS sumado aparte, sin pasar por la cuenta de los días
       cross join (select coalesce(sum(k.servicio_crc) filter (where k.estado = 'C'), 0) as total, count(*) filter (where k.estado = 'X') as anuladas from public.pos_ndf_tickets k
                    where k.local = p_local and k.fecha_registra between (p_desde - 1)::timestamptz and (p_hasta + 3)::timestamptz and public._pos_jornada(k.fecha_registra) between p_desde and p_hasta) p))
    into v;
  return v;
end $$;

-- ── 4. DE DÓNDE SALEN LAS HORAS. Hoy, de los turnos cerrados de Propinas (estimadas). Con las marcas se reemplaza esta función y nada más ──
create function public._per_servicio_horas(p_local text, p_desde date, p_hasta date) returns table (ficha uuid, nombre text, grupo boolean, jornada date, minutos int)
language sql stable security definer set search_path = public, pg_temp as $$
  select case when c.si then x.ficha_id end, e.full_name, public._per_servicio_es_grupo(e.id), s.session_date::date, round(t.hours_worked * 60)::int
    from public.tip_sessions s join public.tip_entries t on t.session_id = s.id join public.employees e on e.id = t.employee_id
    left join public.per_ficha_empleados x on x.empleado_id = e.id
    cross join lateral (select exists (select 1 from public.per_contratos k where k.ficha_id = x.ficha_id and k.location_id = p_local) as si) c
   where s.location_id = p_local and s.status = 'closed' and s.session_date::date between p_desde and p_hasta and t.hours_worked > 0 $$;

-- ── 5. Lo que llama la app ──
create function public.per_servicio_regla(p_local text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_hoy date := public._per_hoy();
begin
  perform public._per_servicio_leer(p_local);
  return (with sp as materialized (
      select s.*, u.en_uso from public.per_servicio_participa s join (select z.ficha_id, public._per_servicio_ficha(z.ficha_id) as en_uso from (select distinct ficha_id from public.per_servicio_participa where location_id = p_local) z) u on u.ficha_id = s.ficha_id
       where s.location_id = p_local)
    select jsonb_build_object('local', p_local, 'hoy', v_hoy, 'puede_cambiar', (select public.get_my_role())::text = 'owner', 'version', public._per_servicio_version(p_local),
    'regla_desde', (select min(r.desde) from public.per_reglas_servicio r where r.location_id = p_local),   -- rige desde la fecha más vieja que se cargó
    'personas', coalesce((select jsonb_agg(jsonb_build_object('ficha', f.ficha_id, 'nombre', e.full_name, 'rol', e.role, 'activa', f.activa, 'participa', hoy.participa, 'desde', hoy.desde,
           -- todos sus tramos, los mismos que usa la cuenta: con la misma fecha, el último; y de una ficha que se juntó, solo lo de antes de lo propio
           'tramos', coalesce((select jsonb_agg(jsonb_build_object('desde', s.desde, 'participa', s.participa) order by s.desde)
                         from (select distinct on (s.desde) s.desde, s.participa from sp s where s.en_uso = f.ficha_id
                                  and (s.ficha_id = f.ficha_id or s.desde < coalesce((select min(o.desde) from sp o where o.ficha_id = f.ficha_id), 'infinity')) order by s.desde, s.n desc) s), '[]'::jsonb)) order by e.full_name, f.ficha_id)
        from (select c.ficha_id, bool_or(c.salida is null) as activa from public.per_contratos c where c.location_id = p_local group by 1 having bool_or(c.salida is null) or max(c.salida) >= v_hoy - 62) f
        join public.per_ficha_empleados x on x.ficha_id = f.ficha_id and x.principal join public.employees e on e.id = x.empleado_id
        left join lateral (select s.participa, s.desde from sp s where s.en_uso = f.ficha_id and s.desde <= v_hoy
                            order by (s.ficha_id = f.ficha_id) desc, s.desde desc, s.n desc limit 1) hoy on true
       where public._per_servicio_vale(f.ficha_id, p_local)), '[]'::jsonb),
    'cambios', coalesce((select jsonb_agg(z.j order by z.en desc, z.n desc) from (
        select y.en, y.n, jsonb_build_object('en', y.en, 'por', (select full_name from public.profiles where id = y.por), 'desde', y.desde, 'nombre', case when y.ficha is not null then public._per_nombre(y.ficha) end, 'participa', y.participa) as j
          from (select r.en, r.n, r.por, r.desde, null::uuid as ficha, null::boolean as participa from public.per_reglas_servicio r where r.location_id = p_local
                union all select s.en, s.n, s.por, s.desde, s.en_uso, s.participa from sp s order by 1 desc, 2 desc limit 60) y) z), '[]'::jsonb)));
end $$;

create function public.per_servicio_regla_guardar(p_local text, p_version bigint, p_desde date) returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._per_servicio_cambiar(p_local, p_version, p_desde);
  if p_desde >= (select min(desde) from public.per_reglas_servicio where location_id = p_local) then raise exception 'la regla ya rige desde antes de esa fecha' using errcode = '22023'; end if;
  insert into public.per_reglas_servicio (location_id, desde, por) values (p_local, p_desde, auth.uid());
  return public.per_servicio_regla(p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

create function public.per_servicio_participa_guardar(p_local text, p_version bigint, p_desde date, p_participan jsonb) returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._per_servicio_cambiar(p_local, p_version, p_desde);
  perform public._per_servicio_lista(p_local, p_participan);
  insert into public.per_servicio_participa (ficha_id, location_id, participa, desde, por)
  select (x->>'ficha')::uuid, p_local, (x->>'participa')::boolean, p_desde, auth.uid() from jsonb_array_elements(p_participan) x order by x->>'ficha';
  return public.per_servicio_regla(p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato mal escrito' using errcode = '22023';
end $$;

create function public.per_servicio_calcular(p_local text, p_desde date, p_hasta date, p_horas jsonb) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public._per_servicio_leer(p_local);
  return public._per_servicio_cuenta(p_local, p_desde, p_hasta, p_horas);
end $$;

-- La vista previa: «ahora» = lo guardado; «nuevo» = con p_prueba encima (sin ella, lo mismo). No guarda nada. «ahora» es null si la regla no rige ningún día.
create function public.per_servicio_vista(p_local text, p_desde date, p_hasta date, p_prueba jsonb default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_horas jsonb; v_aparte jsonb; v_ahora jsonb;
begin
  perform public._per_servicio_leer(p_local);
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 61 then raise exception 'revisá las fechas: hasta 62 días' using errcode = '22023'; end if;
  if p_prueba is not null then
    if jsonb_typeof(p_prueba) <> 'object' or coalesce(p_prueba->>'desde', '2026-01-01') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(p_prueba->>'regla_desde', '2026-01-01') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'revisá desde cuándo rige' using errcode = '22023'; end if;
    if p_prueba ? 'participan' then
      perform public._per_servicio_lista(p_local, p_prueba->'participan');
      if p_prueba->>'desde' is null then raise exception 'revisá desde cuándo rige' using errcode = '22023'; end if;
    end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('persona', h.ficha, 'jornada', h.jornada, 'minutos', h.minutos)) filter (where h.ficha is not null and not h.grupo), '[]'),
         jsonb_build_object('cocina', jsonb_build_object('minutos', coalesce(sum(h.minutos) filter (where h.grupo), 0), 'dias', count(distinct h.jornada) filter (where h.grupo)),
           'sin_ficha', coalesce((select jsonb_agg(jsonb_build_object('nombre', z.nombre, 'minutos', z.m) order by z.nombre) from (select y.nombre, sum(y.minutos) m from public._per_servicio_horas(p_local, p_desde, p_hasta) y where y.ficha is null and not y.grupo group by 1) z), '[]'::jsonb),
           'turnos_abiertos', (select count(*) from public.tip_sessions s where s.location_id = p_local and s.status <> 'closed' and s.session_date::date between p_desde and p_hasta))
    into v_horas, v_aparte from public._per_servicio_horas(p_local, p_desde, p_hasta) h;
  if exists (select 1 from public.per_reglas_servicio r where r.location_id = p_local and r.desde <= p_hasta) then v_ahora := public._per_servicio_cuenta(p_local, p_desde, p_hasta, v_horas); end if;
  return jsonb_build_object('fuente', 'propinas', 'ahora', v_ahora, 'nuevo', case when p_prueba is null and v_ahora is not null then v_ahora else public._per_servicio_cuenta(p_local, p_desde, p_hasta, v_horas, p_prueba) end, 'aparte', v_aparte);
end $$;

-- ── 6. Permisos: anon nada; authenticated, solo las cinco de la app ──
do $perm351$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'per\_servicio\_%' or p.proname like '\_per\_servicio\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname like 'per\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $perm351$;

comment on table public.per_reglas_servicio    is '351: desde cuándo rige el reparto del 10 % por horas de cada día, por local. Solo inserta; la carga el dueño.';
comment on table public.per_servicio_participa is '351: quién participa del 10 %, con fecha y por local. Solo inserta; la carga el dueño.';
comment on function public._per_servicio_horas(text, date, date) is '351: de dónde salen las horas. Hoy Propinas (estimadas); con las marcas se reemplaza solo esta.';

commit;
