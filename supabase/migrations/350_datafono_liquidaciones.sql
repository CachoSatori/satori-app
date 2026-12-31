-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 350 · Liquidaciones de datáfono: ingesta del correo del banco y pantalla de control     ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge (docs/pases/PASE-350-datafono-liquidaciones.md). Fase 1 de
-- docs/specs/SPEC-liquidaciones-datafono.md, con D1 a D9 firmadas. El cruce con el PoS (fase 3) NO va acá: ninguna función de
-- la 067 se toca y nada de esto lee pos_ndf_*.
--
-- Agrega (no reemplaza nada vivo; no toca Caja, Propinas, Ventas ni cash_movements):
--   1. datafono_terminales           terminal → local. La carga el owner con datafono_terminal_guardar (sin borrar: activo).
--   2. datafono_liquidaciones        una fila por lote del banco. Montos SOLO si se leyó bien.
--   3. datafono_liquidacion_lineas   filas del «Detalle de compras».
--   4. datafono_versiones            otro PDF con el mismo lote. Entre dos leídas bien queda la primera y se avisa; una leída bien
--                                    reemplaza a una sin leer, que queda acá como rastro.
--   5. datafono_tasas                tasas esperadas con vigencia (D6). Las usa la fase 2, que no lleva migración.
--   6. datafono_ingesta_bitacora / datafono_ingesta_latido   qué pasó con cada PDF y última corrida del script.
--   7. Bucket privado liq-pdf (sin políticas: solo service_role).
--   8. Funciones de la Edge (solo service_role): datafono_ingestar, datafono_resumen_anotar, datafono_bitacora_error,
--      datafono_latido, datafono_por_releer.
--   9. datafono_terminal_guardar (owner), datafono_dar_por_vista (owner y contador) y datafono_control (owner y contador, solo lectura).
--
-- Reglas que sostiene la base, no solo el parser:
--   · «revisar» NO guarda montos: aunque una consulta se olvide del estado, no hay qué sumar.
--   · Lo leído bien cumple neto = monto − comisión − ret. IVA − ret. ISR EXACTO, y las líneas suman la cabecera al céntimo.
--   · Un lote y un PDF entran una sola vez (dos únicos): diez envíos, una fila.
-- Permisos: owner y contador leen todo; el manager, solo liquidaciones, líneas y tasas de SU local (D9; sin local asignado,
-- ninguno); el resto, cero filas. Nadie escribe por la API.
-- Vuelta atrás: scripts/sql/350_rollback.sql. Pruebas y mutaciones: scripts/sql/350_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda350$
declare o text;
begin
  if to_regprocedure('public.puede_ver_local_estricto(text)') is null or to_regprocedure('public.get_my_role()') is null then
    raise exception '350: falta puede_ver_local_estricto (244) o get_my_role: se para sin tocar nada';
  end if;
  select string_agg(c.relname, ', ') into o from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'datafono\_%';
  if o is not null then raise exception '350: ya existe %: se para sin tocar nada', o; end if;
  select string_agg(p.proname, ', ') into o from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname like 'datafono\_%';
  if o is not null then raise exception '350: ya existe la función %: se para sin tocar nada', o; end if;
end $guarda350$;

-- ── 1. Terminal → local ──
create table public.datafono_terminales (
  terminal        text        primary key check (terminal ~ '^[0-9]{8}$'),
  location_id     text        not null references public.locations (id),
  alias           text        not null check (alias = btrim(alias) and length(alias) between 1 and 40),
  activo          boolean     not null default true,
  creado_en       timestamptz not null default now(),
  creado_por      uuid        not null,
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid        not null
);
comment on table public.datafono_terminales is
  '350: número de terminal del banco → local. Solo la escribe datafono_terminal_guardar (owner). No se borra: activo = false.';

-- ── 2. Liquidaciones ──
create table public.datafono_liquidaciones (
  id             uuid        primary key default gen_random_uuid(),
  lote           text        unique check (lote ~ '^[0-9]{24}$'),   -- null = no se pudo leer un lote confiable
  location_id    text        references public.locations (id),
  terminal       text        check (terminal ~ '^[0-9]{8}$'),
  batch          text        check (batch ~ '^[0-9]{9}$'),
  moneda         text        check (moneda in ('CRC', 'USD')),
  corte_en       timestamptz,
  -- D4: un corte de antes de las 05:00 de Costa Rica es de la jornada anterior.
  jornada        date        generated always as (((corte_en at time zone 'America/Costa_Rica') - interval '5 hours')::date) stored,
  fecha_cierre   date,
  fecha_deposito date,                                              -- D3: define el mes del contador
  cuenta_ult4    text        check (cuenta_ult4 ~ '^[0-9]{4}$'),    -- nunca el número completo
  remisiones     integer     check (remisiones >= 0),
  monto          numeric(14, 2) check (monto >= 0),
  vouchers       integer     check (vouchers >= 0),
  comision       numeric(14, 2) check (comision >= 0),
  ret_iva        numeric(14, 2) check (ret_iva >= 0),
  ret_isr        numeric(14, 2) check (ret_isr >= 0),
  neto           numeric(14, 2) check (neto >= 0),
  -- false = el banco dejó VACÍA la columna Retención ISR en todo el documento: ret_isr va en 0, pero es «no informado».
  ret_isr_informada boolean,
  pdf_path       text        not null,
  pdf_sha256     text        not null unique check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  estado         text        not null check (estado in ('ok', 'revisar', 'terminal_desconocido')),
  motivo         text,
  parser_version integer     not null check (parser_version >= 0),   -- 0 = no se llegó a abrir: se relee siempre
  vista_en       timestamptz,                                       -- «sin leer» que una persona dio por vista: no suma igual
  vista_por      uuid,
  vista_motivo   text        check (length(btrim(vista_motivo)) between 3 and 200),
  fuente         text        not null,
  recibido_en    timestamptz not null default now(),
  leido_en       timestamptz not null default now(),
  constraint datafono_liq_path_chk check (pdf_path = pdf_sha256 || '.pdf'),
  constraint datafono_liq_motivo_chk check ((estado = 'ok') = (nullif(btrim(motivo), '') is null)),
  constraint datafono_liq_local_chk check (case estado when 'ok' then location_id is not null
                                                       when 'terminal_desconocido' then location_id is null else true end),
  -- «revisar» no tiene montos; lo demás los tiene todos.
  constraint datafono_liq_montos_chk check (case when estado = 'revisar'
    then num_nonnulls(remisiones, monto, vouchers, comision, ret_iva, ret_isr, neto, ret_isr_informada) = 0
    else num_nulls(lote, terminal, batch, moneda, corte_en, fecha_cierre, fecha_deposito,
                   remisiones, monto, vouchers, comision, ret_iva, ret_isr, neto, ret_isr_informada) = 0 end),
  constraint datafono_liq_isr_chk check (ret_isr_informada or ret_isr = 0),
  constraint datafono_liq_vista_chk check (num_nonnulls(vista_en, vista_por, vista_motivo) in (0, 3) and (vista_en is null or estado = 'revisar')),
  -- Cierre y depósito, de 0 a 10 días después del corte: el depósito define el mes y una fecha de otro año movería la plata.
  constraint datafono_liq_fechas_chk check (estado = 'revisar' or (
    fecha_cierre - (corte_en at time zone 'America/Costa_Rica')::date between 0 and 10
    and fecha_deposito - (corte_en at time zone 'America/Costa_Rica')::date between 0 and 10)),
  constraint datafono_liq_neto_chk check (neto = monto - comision - ret_iva - ret_isr),
  constraint datafono_liq_lote_chk check (lote is null or (batch is not null and terminal is not null and moneda is not null
    and left(lote, 20) = batch || terminal || case moneda when 'CRC' then '188' else '840' end))
);
create index datafono_liq_local_deposito_idx on public.datafono_liquidaciones (location_id, fecha_deposito);
create index datafono_liq_terminal_idx on public.datafono_liquidaciones (terminal);
create index datafono_liq_pendientes_idx on public.datafono_liquidaciones (recibido_en) where estado <> 'ok';
comment on table public.datafono_liquidaciones is
  '350: una fila por lote liquidado por el banco. Para sumar plata: estado = ''ok''. «revisar» no tiene montos y deja el mes incompleto. La escribe solo datafono_ingestar (Edge liq-ingesta).';

create table public.datafono_liquidacion_lineas (
  liquidacion_id uuid           not null references public.datafono_liquidaciones (id) on delete cascade,
  n              integer        not null check (n > 0),
  detalle        text           not null check (length(detalle) between 1 and 80),
  monto          numeric(14, 2) not null check (monto >= 0),
  vouchers       integer        not null check (vouchers >= 0),
  comision       numeric(14, 2) not null check (comision >= 0),
  ret_iva        numeric(14, 2) not null check (ret_iva >= 0),
  ret_isr        numeric(14, 2) not null check (ret_isr >= 0),
  neto           numeric(14, 2) not null check (neto >= 0),
  primary key (liquidacion_id, n),
  constraint datafono_lin_neto_chk check (neto = monto - comision - ret_iva - ret_isr),
  constraint datafono_lin_vouchers_chk check (vouchers > 0 or monto = 0)
);
comment on table public.datafono_liquidacion_lineas is '350: filas del «Detalle de compras» tal cual el PDF. Solo de lo leído bien.';

create table public.datafono_versiones (
  id           uuid        primary key default gen_random_uuid(),
  lote         text        not null check (lote ~ '^[0-9]{24}$'),
  pdf_sha256   text        not null unique check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  pdf_path     text        not null,
  recibido_en  timestamptz not null default now(),
  parser_version integer   not null,
  resuelta_en  timestamptz,                                         -- null = hay que mirarla
  resuelta_por uuid,                                                -- null con resuelta_en = la resolvió la app
  resolucion   text,
  check ((resuelta_en is null) = (resolucion is null) and (resuelta_por is null or resuelta_en is not null)),
  check (pdf_path = pdf_sha256 || '.pdf')
);
comment on table public.datafono_versiones is
  '350: otro PDF con un lote que ya estaba. Entre dos leídas bien queda la primera y nunca se pisa sola (elegir es de la fase 2). Una leída bien reemplaza a una sin leer: el PDF viejo queda acá, resuelto.';

create table public.datafono_tasas (
  location_id       text          not null references public.locations (id),
  vigente_desde     date          not null,
  tasa_ret_iva      numeric(7, 5) not null check (tasa_ret_iva between 0 and 1),
  tasa_ret_isr      numeric(7, 5) not null check (tasa_ret_isr between 0 and 1),
  tasa_comision_crc numeric(7, 5) not null check (tasa_comision_crc between 0 and 1),
  tasa_comision_usd numeric(7, 5) not null check (tasa_comision_usd between 0 and 1),
  primary key (location_id, vigente_desde)
);
comment on table public.datafono_tasas is
  '350: tasas que se esperan del banco (D6: IVA 5,31 % del bruto; renta 1,76 %; comisión 1,8 %). Solo para AVISAR: los totales son siempre los del PDF.';
insert into public.datafono_tasas
select l.id, date '2026-01-01', 0.0531, 0.0176, 0.018, 0.018 from public.locations l where l.id = 'santa-teresa';

create table public.datafono_ingesta_bitacora (
  id          bigint      generated always as identity primary key,
  ts          timestamptz not null default now(),
  fuente      text        not null,
  envio       text,
  resultado   text        not null check (resultado in ('nuevo', 'duplicado', 'revisar', 'sin_local', 'version', 'reemplaza', 'releida', 'resumen', 'error')),
  pdf_sha256  text,
  motivo      text
);
create unique index datafono_bitacora_resumen_uq on public.datafono_ingesta_bitacora (pdf_sha256) where resultado = 'resumen';
create index datafono_bitacora_ts_idx on public.datafono_ingesta_bitacora (ts desc);
comment on table public.datafono_ingesta_bitacora is
  '350: qué pasó con cada PDF recibido. Sin remitente, asunto, nombre del adjunto ni montos.';

create table public.datafono_ingesta_latido (
  fuente    text        primary key check (fuente ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  ultimo_en timestamptz not null default now()
);
comment on table public.datafono_ingesta_latido is '350: última corrida del script de cada cuenta de correo.';

-- ── 3. RLS: lectura por rol; nadie escribe por la API ──
do $rls350$
declare t text;
begin
  foreach t in array array['datafono_terminales', 'datafono_liquidaciones', 'datafono_liquidacion_lineas', 'datafono_versiones',
                           'datafono_tasas', 'datafono_ingesta_bitacora', 'datafono_ingesta_latido'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.get_my_role()) in (''owner'', ''contador''))',
                   t || '_leer', t);
  end loop;
end $rls350$;
-- El manager, solo lo de su local (D9). Lo que no tiene local (sin leer, terminal sin cargar) lo ven owner y contador.
create policy datafono_liquidaciones_manager on public.datafono_liquidaciones for select to authenticated
  using ((select public.get_my_role()) = 'manager' and public.puede_ver_local_estricto(location_id));
create policy datafono_liquidacion_lineas_manager on public.datafono_liquidacion_lineas for select to authenticated
  using ((select public.get_my_role()) = 'manager' and exists (
    select 1 from public.datafono_liquidaciones l where l.id = liquidacion_id and public.puede_ver_local_estricto(l.location_id)));
create policy datafono_tasas_manager on public.datafono_tasas for select to authenticated
  using ((select public.get_my_role()) = 'manager' and public.puede_ver_local_estricto(location_id));

-- ── 4. Bucket privado del PDF original ──
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('liq-pdf', 'liq-pdf', false, 512000, array['application/pdf'])
on conflict (id) do nothing;

-- ── 5. Funciones de la Edge (service_role) ──
-- Candado por terminal: que un alta y una liquidación que entran a la vez no dejen una fila «sin local» con el terminal ya cargado.
create function public._datafono_candado(p_terminal text)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  select pg_advisory_xact_lock(hashtext('datafono_terminal'), hashtext(p_terminal))
$$;

-- Un PDF = una llamada = una transacción.
-- p = { fuente, envio, estado ('ok'|'revisar'), motivos[], parser_version, pdf_path, pdf_sha256, cabecera{…}, lineas[{…}] }
-- Devuelve { resultado: nuevo | sin_local | revisar | duplicado | version | reemplaza | releida, id? }.
-- Mismo lote con otro PDF: si el guardado está sin leer y el que llega se leyó bien, el que llega lo REEMPLAZA (reemplaza); en
-- cualquier otro caso el guardado queda y el que llega se avisa (version). Una leída bien nunca se pisa sola.
create function public.datafono_ingestar(p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  c        jsonb   := p -> 'cabecera';
  v_fuente text    := p ->> 'fuente';
  v_sha    text    := p ->> 'pdf_sha256';
  v_ver    integer := (p ->> 'parser_version')::integer;
  v_estado text    := p ->> 'estado';
  v_motivo text    := nullif(left(array_to_string(array(select jsonb_array_elements_text(coalesce(p -> 'motivos', '[]'::jsonb))), ' · '), 500), '');
  r        public.datafono_liquidaciones;     -- lo que se va a guardar
  v        public.datafono_liquidaciones;     -- lo que ya estaba
  o        public.datafono_liquidaciones;     -- la que ya tiene ese lote, con otro PDF
  v_res    text;
  v_nueva  boolean;
begin
  if v_estado is null or v_estado not in ('ok', 'revisar') or v_fuente is null or v_sha is null or v_ver is null or c is null then
    raise exception 'datafono_ingestar: pedido incompleto' using errcode = '22023';
  end if;
  if v_estado = 'ok' and v_motivo is not null then
    raise exception 'datafono_ingestar: «ok» con motivos' using errcode = '22023';
  end if;

  r.lote := c ->> 'lote'; r.terminal := c ->> 'terminal'; r.batch := c ->> 'batch'; r.moneda := c ->> 'moneda';
  r.corte_en := (c ->> 'corte_en')::timestamptz; r.fecha_cierre := (c ->> 'fecha_cierre')::date;
  r.fecha_deposito := (c ->> 'fecha_deposito')::date; r.cuenta_ult4 := c ->> 'cuenta_ult4';
  if v_estado = 'ok' then
    r.remisiones := (c ->> 'remisiones')::integer; r.monto := (c ->> 'monto')::numeric; r.vouchers := (c ->> 'vouchers')::integer;
    r.comision := (c ->> 'comision')::numeric; r.ret_iva := (c ->> 'ret_iva')::numeric; r.ret_isr := (c ->> 'ret_isr')::numeric;
    r.neto := (c ->> 'neto')::numeric; r.ret_isr_informada := (c ->> 'ret_isr_informada')::boolean;
  end if;
  if r.terminal is not null then
    perform public._datafono_candado(r.terminal);
    select t.location_id into r.location_id from public.datafono_terminales t where t.terminal = r.terminal and t.activo;
  end if;
  r.estado := case when v_estado = 'ok' and r.location_id is null then 'terminal_desconocido' else v_estado end;
  r.motivo := case r.estado when 'ok' then null when 'terminal_desconocido' then 'el datáfono no está cargado o está de baja'
                            else coalesce(v_motivo, 'no se pudo leer') end;

  select * into v from public.datafono_liquidaciones where pdf_sha256 = v_sha for update;
  if v.id is not null and (v.estado <> 'revisar' or v_ver <= v.parser_version) then
    -- Mismo PDF: solo se relee lo que quedó sin leer, y con un lector más nuevo. Lo leído bien no se toca.
    v_res := 'duplicado';
  else
    select * into o from public.datafono_liquidaciones x where x.lote = r.lote and x.id is distinct from v.id for update;
    if o.id is not null then
      delete from public.datafono_liquidaciones where id = v.id;      -- estaba sin leer y sin lote: ahora se sabe de cuál es
      if o.estado = 'revisar' and v_estado = 'ok' then
        delete from public.datafono_versiones where pdf_sha256 = v_sha;
        insert into public.datafono_versiones (lote, pdf_sha256, pdf_path, recibido_en, parser_version, resuelta_en, resolucion)
        values (o.lote, o.pdf_sha256, o.pdf_path, o.recibido_en, o.parser_version, now(), 'estaba sin leer (' || o.motivo || '); la reemplazó una leída bien');
        v := o; v_res := 'reemplaza';
      else
        insert into public.datafono_versiones as x (lote, pdf_sha256, pdf_path, recibido_en, parser_version)
        values (r.lote, v_sha, p ->> 'pdf_path', coalesce(v.recibido_en, now()), v_ver)
        on conflict (pdf_sha256) do update set parser_version = greatest(x.parser_version, excluded.parser_version)
        returning xmax = 0 into v_nueva;
        v.id := null; v_res := case when v_nueva then 'version' else 'duplicado' end;
      end if;
    elsif v.id is not null then
      v_res := 'releida';
    else
      -- una versión que esta vez no dio su lote: no se guarda dos veces
      update public.datafono_versiones x set parser_version = greatest(x.parser_version, v_ver) where x.pdf_sha256 = v_sha;
      if found then v_res := 'duplicado'; end if;
    end if;
    if v_res is null then
      insert into public.datafono_liquidaciones (lote, location_id, terminal, batch, moneda, corte_en, fecha_cierre, fecha_deposito,
        cuenta_ult4, remisiones, monto, vouchers, comision, ret_iva, ret_isr, neto, ret_isr_informada, pdf_path, pdf_sha256, estado, motivo, parser_version, fuente)
      values (r.lote, r.location_id, r.terminal, r.batch, r.moneda, r.corte_en, r.fecha_cierre, r.fecha_deposito,
        r.cuenta_ult4, r.remisiones, r.monto, r.vouchers, r.comision, r.ret_iva, r.ret_isr, r.neto, r.ret_isr_informada, p ->> 'pdf_path', v_sha, r.estado, r.motivo, v_ver, v_fuente)
      on conflict (pdf_sha256) do nothing      -- el mismo PDF por dos pedidos a la vez (el lote ya lo cuida el candado)
      returning id into v.id;
      v_res := case when v.id is null then 'duplicado' when r.estado = 'ok' then 'nuevo' when r.estado = 'terminal_desconocido' then 'sin_local' else 'revisar' end;
    end if;
  end if;

  if v_res in ('releida', 'reemplaza') then
    update public.datafono_liquidaciones l set
      lote = r.lote, location_id = r.location_id, terminal = r.terminal, batch = r.batch, moneda = r.moneda, corte_en = r.corte_en,
      fecha_cierre = r.fecha_cierre, fecha_deposito = r.fecha_deposito, cuenta_ult4 = r.cuenta_ult4, remisiones = r.remisiones,
      monto = r.monto, vouchers = r.vouchers, comision = r.comision, ret_iva = r.ret_iva, ret_isr = r.ret_isr, neto = r.neto, ret_isr_informada = r.ret_isr_informada,
      pdf_path = p ->> 'pdf_path', pdf_sha256 = v_sha, fuente = v_fuente, recibido_en = case v_res when 'reemplaza' then now() else l.recibido_en end,
      estado = r.estado, motivo = r.motivo, parser_version = v_ver, leido_en = now(),
      vista_en = case r.estado when 'revisar' then l.vista_en end, vista_por = case r.estado when 'revisar' then l.vista_por end,
      vista_motivo = case r.estado when 'revisar' then l.vista_motivo end
    where l.id = v.id;
  elsif v_res = 'duplicado' and v.estado = 'revisar' then
    update public.datafono_liquidaciones set leido_en = now() where id = v.id;   -- al final de la cola para releer
  end if;

  if v_estado = 'ok' and v_res in ('nuevo', 'sin_local', 'releida', 'reemplaza') then
    insert into public.datafono_liquidacion_lineas (liquidacion_id, n, detalle, monto, vouchers, comision, ret_iva, ret_isr, neto)
    select v.id, (l ->> 'n')::integer, l ->> 'detalle', (l ->> 'monto')::numeric, (l ->> 'vouchers')::integer, (l ->> 'comision')::numeric,
           (l ->> 'ret_iva')::numeric, (l ->> 'ret_isr')::numeric, (l ->> 'neto')::numeric
      from jsonb_array_elements(p -> 'lineas') l;
    if (select row(sum(l.monto), sum(l.vouchers), sum(l.comision), sum(l.ret_iva), sum(l.ret_isr), sum(l.neto))
          from public.datafono_liquidacion_lineas l where l.liquidacion_id = v.id)
       is distinct from row(r.monto, r.vouchers::bigint, r.comision, r.ret_iva, r.ret_isr, r.neto) then
      raise exception 'datafono_ingestar: las líneas no suman la cabecera' using errcode = '23514';
    end if;
  end if;

  insert into public.datafono_ingesta_bitacora (fuente, envio, resultado, pdf_sha256, motivo)
  values (v_fuente, p ->> 'envio', v_res, v_sha,
          case v_res when 'version' then 'mismo lote con otro PDF: queda el guardado' when 'reemplaza' then 'reemplaza a la del mismo lote que estaba sin leer' when 'duplicado' then null else r.motivo end);
  return jsonb_strip_nulls(jsonb_build_object('resultado', v_res, 'id', v.id));
end $$;

-- PDF que ni se pudo guardar como tal (no es un PDF, o la base lo rechazó).
create function public.datafono_bitacora_error(p_fuente text, p_envio text, p_sha text, p_motivo text)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  insert into public.datafono_ingesta_bitacora (fuente, envio, resultado, pdf_sha256, motivo)
  values (p_fuente, p_envio, 'error', p_sha, left(p_motivo, 300))
$$;

-- El resumen del mes anterior que el banco manda el día 1: queda el PDF y esta fila de bitácora, NINGUNA liquidación (sus lotes ya
-- llegaron uno por uno). Si antes no se había podido abrir y estaba «sin leer», sale de ahí. Devuelve 'resumen' o 'duplicado'.
create function public.datafono_resumen_anotar(p_fuente text, p_envio text, p_sha text, p_desde date, p_hasta date)
returns text language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  delete from public.datafono_liquidaciones where pdf_sha256 = p_sha and estado = 'revisar';
  insert into public.datafono_ingesta_bitacora (fuente, envio, resultado, pdf_sha256, motivo)
  values (p_fuente, p_envio, 'resumen', p_sha, 'resumen del banco del ' || p_desde || ' al ' || p_hasta)
  on conflict (pdf_sha256) where resultado = 'resumen' do nothing;
  if found then return 'resumen'; end if;
  insert into public.datafono_ingesta_bitacora (fuente, envio, resultado, pdf_sha256) values (p_fuente, p_envio, 'duplicado', p_sha);
  return 'duplicado';
end $$;

create function public.datafono_latido(p_fuente text)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  insert into public.datafono_ingesta_latido (fuente, ultimo_en) values (p_fuente, now())
  on conflict (fuente) do update set ultimo_en = now()
$$;

-- Lo que quedó sin leer con un lector más viejo que p_version (o que no se llegó a abrir): la Edge lo relee desde el bucket.
-- Devuelve [ruta, …].
-- Entran también las versiones pendientes de un lote que sigue sin leer. Primero lo que hace más que no se intenta.
create function public.datafono_por_releer(p_version integer, p_max integer)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(z.pdf_path order by z.cuando, z.pdf_path), '[]') from (select q.pdf_path, q.cuando from (
    select l.pdf_path, l.leido_en as cuando from public.datafono_liquidaciones l
     where l.estado = 'revisar' and l.parser_version < p_version
    union all
    select x.pdf_path, x.recibido_en from public.datafono_versiones x join public.datafono_liquidaciones l on l.lote = x.lote and l.estado = 'revisar'
     where x.resuelta_en is null and x.parser_version < p_version) q
   order by q.cuando, q.pdf_path limit greatest(1, least(coalesce(p_max, 10), 20))) z
$$;

-- ── 6. Alta y baja de un datáfono (owner) ──
-- Al cargarlo, sus liquidaciones «terminal_desconocido» pasan a «ok» con ese local. Cambiar de local uno ya cargado NO se
-- permite acá: movería (o partiría) plata ya asignada; va con un script firmado.
create function public.datafono_terminal_guardar(p_terminal text, p_local text, p_alias text, p_activo boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_alias text := btrim(coalesce(p_alias, ''));
  v_local text;
  v_n     integer := 0;
begin
  if (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'Solo el owner carga datáfonos' using errcode = '42501';
  end if;
  if p_terminal is null or p_terminal !~ '^[0-9]{8}$' then
    raise exception 'El número de terminal son 8 dígitos' using errcode = '22023';
  end if;
  if length(v_alias) not between 1 and 40 then
    raise exception 'Poné un nombre para el datáfono (hasta 40 letras)' using errcode = '22023';
  end if;
  if p_activo is null or not public.puede_ver_local_estricto(p_local) then
    raise exception 'Elegí un local' using errcode = '22023';
  end if;
  perform public._datafono_candado(p_terminal);
  select t.location_id into v_local from public.datafono_terminales t where t.terminal = p_terminal;
  if v_local <> p_local then
    raise exception 'Ese datáfono ya está cargado en otro local' using errcode = 'P0001';
  end if;
  insert into public.datafono_terminales as t (terminal, location_id, alias, activo, creado_por, actualizado_por)
  values (p_terminal, p_local, v_alias, p_activo, auth.uid(), auth.uid())
  on conflict (terminal) do update set alias = excluded.alias, activo = excluded.activo, actualizado_en = now(), actualizado_por = auth.uid();
  if p_activo then
    update public.datafono_liquidaciones l set location_id = p_local, estado = 'ok', motivo = null
     where l.terminal = p_terminal and l.estado = 'terminal_desconocido';
    get diagnostics v_n = row_count;
    update public.datafono_liquidaciones l set location_id = p_local
     where l.terminal = p_terminal and l.estado = 'revisar' and l.location_id is null;
  end if;
  return jsonb_build_object('terminal', p_terminal, 'pasaron', v_n);
end $$;

-- Lo que una persona ya miró, con motivo (vacío = deshacer): una «sin leer» (no era una liquidación, o se anotó aparte) o una
-- versión pendiente de un lote. NO hace sumar nada: la «sin leer» sigue «revisar» y sin montos, y su mes la cuenta como
-- descartada. Si después se lee bien, cuenta y la marca se va.
create function public.datafono_dar_por_vista(p_id uuid, p_motivo text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if ((select public.get_my_role())::text in ('owner', 'contador')) is not true then
    raise exception 'Solo owner y contador' using errcode = '42501';
  end if;
  if length(v_motivo) not between 3 and 200 then
    raise exception 'Escribí el motivo (de 3 a 200 letras)' using errcode = '22023';
  end if;
  update public.datafono_liquidaciones set vista_motivo = v_motivo, vista_en = case when v_motivo is not null then now() end,
         vista_por = case when v_motivo is not null then auth.uid() end
   where id = p_id and estado = 'revisar';
  if found then return; end if;
  update public.datafono_versiones set resolucion = v_motivo, resuelta_en = case when v_motivo is not null then now() end,
         resuelta_por = case when v_motivo is not null then auth.uid() end
   where id = p_id and (resuelta_en is null or resuelta_por is not null);   -- la que resolvió la app es rastro: no se toca
  if not found then raise exception 'Eso ya no está para mirar' using errcode = 'P0001'; end if;
end $$;

-- ── 7. Pantalla de control (owner y contador; solo lectura, sin montos) ──
-- «mes» es el de la fecha de depósito (D3); si no se pudo leer, el de llegada en hora de Costa Rica.
create function public.datafono_control()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if ((select public.get_my_role())::text in ('owner', 'contador')) is not true then
    raise exception 'Solo owner y contador' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'latidos', coalesce((select jsonb_agg(jsonb_build_object('fuente', l.fuente, 'ultimo_en', l.ultimo_en) order by l.fuente)
                         from public.datafono_ingesta_latido l), '[]'),
    'ultima_liquidacion', (select max(l.recibido_en) from public.datafono_liquidaciones l),
    'sin_leer_total', (select count(*) from public.datafono_liquidaciones l where l.estado = 'revisar' and l.vista_en is null),
    'sin_leer', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'recibido_en', x.recibido_en, 'motivo', x.motivo,
                                    'terminal', x.terminal, 'fecha_deposito', x.fecha_deposito) order by x.recibido_en desc, x.id)
                          from (select * from public.datafono_liquidaciones l where l.estado = 'revisar' and l.vista_en is null
                                order by l.recibido_en desc, l.id limit 50) x), '[]'),
    -- lo descartado con su motivo: «mes» es el de la liquidación que no suma; null = una versión (no le falta a ningún mes)
    'vistas', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'mes', x.mes, 'recibido_en', x.recibido_en, 'terminal', x.terminal,
                                  'vista_motivo', x.motivo) order by x.vista_en desc, x.id)
                        from (select l.id, to_char(coalesce(l.fecha_deposito, (l.recibido_en at time zone 'America/Costa_Rica')::date), 'YYYY-MM') as mes,
                                     l.recibido_en, l.terminal, l.vista_en, l.vista_motivo as motivo
                                from public.datafono_liquidaciones l where l.vista_en is not null
                              union all
                              select v.id, null, v.recibido_en, substr(v.lote, 10, 8), v.resuelta_en, v.resolucion
                                from public.datafono_versiones v where v.resuelta_por is not null
                              order by 5 desc, 1 limit 100) x), '[]'),
    'sin_local', coalesce((select jsonb_agg(jsonb_build_object('terminal', x.terminal, 'lotes', x.n, 'desde', x.desde, 'hasta', x.hasta) order by x.terminal)
                           from (select l.terminal, count(*) as n, min(l.jornada) as desde, max(l.jornada) as hasta
                                   from public.datafono_liquidaciones l where l.estado = 'terminal_desconocido' group by l.terminal) x), '[]'),
    'versiones', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'lote_fin', right(x.lote, 7), 'terminal', substr(x.lote, 10, 8), 'recibido_en', x.recibido_en) order by x.recibido_en desc, x.id)
                           from public.datafono_versiones x where x.resuelta_en is null), '[]'),
    'terminales', coalesce((select jsonb_agg(jsonb_build_object('terminal', t.terminal, 'location_id', t.location_id, 'alias', t.alias, 'activo', t.activo,
                                      'ultima_jornada', (select max(l.jornada) from public.datafono_liquidaciones l where l.terminal = t.terminal and l.estado = 'ok'))
                                      order by t.location_id, t.alias, t.terminal)
                            from public.datafono_terminales t), '[]'),
    'meses', coalesce((select jsonb_agg(jsonb_build_object('mes', x.mes, 'leidas', x.leidas, 'sin_leer', x.sin_leer, 'sin_local', x.sin_local, 'vistas', x.vistas) order by x.mes desc)
                       from (select to_char(coalesce(l.fecha_deposito, (l.recibido_en at time zone 'America/Costa_Rica')::date), 'YYYY-MM') as mes,
                                    count(*) filter (where l.estado = 'ok') as leidas, count(*) filter (where l.estado = 'revisar' and l.vista_en is null) as sin_leer,
                                    count(*) filter (where l.vista_en is not null) as vistas,
                                    count(*) filter (where l.estado = 'terminal_desconocido') as sin_local
                               from public.datafono_liquidaciones l group by 1 order by 1 desc limit 12) x), '[]'),
    'errores', coalesce((select jsonb_agg(jsonb_build_object('ts', x.ts, 'motivo', x.motivo) order by x.id desc)
                         from (select * from public.datafono_ingesta_bitacora b
                                where b.resultado = 'error' and b.ts > now() - interval '14 days' order by b.id desc limit 20) x), '[]'));
end $$;

-- ── 8. Quién ejecuta qué ──
revoke all on function public._datafono_candado(text), public.datafono_ingestar(jsonb), public.datafono_resumen_anotar(text, text, text, date, date), public.datafono_bitacora_error(text, text, text, text),
  public.datafono_latido(text), public.datafono_por_releer(integer, integer), public.datafono_terminal_guardar(text, text, text, boolean),
  public.datafono_dar_por_vista(uuid, text), public.datafono_control() from public, anon, authenticated;
grant execute on function public.datafono_ingestar(jsonb), public.datafono_resumen_anotar(text, text, text, date, date), public.datafono_bitacora_error(text, text, text, text),
  public.datafono_latido(text), public.datafono_por_releer(integer, integer) to service_role;
grant execute on function public.datafono_terminal_guardar(text, text, text, boolean), public.datafono_dar_por_vista(uuid, text),
  public.datafono_control() to authenticated;

commit;
