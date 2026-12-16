-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 272 · Servicios con factura solo electrónica: la FE genera su transferencia          ║
-- ║       pendiente en Caja (agua, internet, alquiler de purificadores y de hielo)        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Pedido del dueño (16-dic): los servicios que no traen factura física (solo llega la FE al correo) nadie los ve hasta
-- que se cortan. Decisiones del dueño (16-dic, pop-up):
--   D1 se genera una TRANSFERENCIA PENDIENTE en Caja, igual que cualquier proveedor: sale en Caja → Pendientes y se paga
--      con el mismo «✓ Pagado» (no hay otro camino de pago). Queda unida a su factura desde el inicio (fe_pago_grupos),
--      así el cruce la da por conciliada.
--   D2 solo para proveedores MARCADOS por el dueño («Factura solo electrónica: genera su pendiente»). La pone o la saca
--      solo el owner; cada cambio queda en la bitácora (esta tabla y suppliers_bitacora).
--   D3 en la MONEDA de la factura; el vencimiento sale de la condición y el plazo de la FE; si no lo trae, del ciclo de
--      pago del proveedor; si no tiene ciclo, 30 días.
--   D4 (ronda del verificador) va en la CUENTA DE SERVICIOS del proveedor, nunca como mercadería ni Food Cost: egreso
--      OPERATIVO (classification 'operativa', como AgregarAsistente para un gasto operativo) con account_id = la cuenta de
--      la marca o, si no tiene, la del «proveedor de servicios» de la 211 (pl_cuentas.finance_account_id); nunca una de
--      costo de ventas. Finanzas (getLiveActuals) toma el account_id explícito antes que cualquier mapeo.
--
-- QUÉ HACE
--   1. proveedor_fe_pendiente_marca: bitácora de la marca (una fila por cambio; la vigente manda). RLS: leen owner,
--      manager, cajero y contador; nadie escribe directo.
--   2. proveedor_fe_pendiente_marcar(proveedor, activo, nota, cuenta): SOLO owner; la cuenta (finance_accounts) es opcional
--      y no puede ser de costo de ventas. «desde» = ahora: solo facturas emitidas desde
--      ese momento generan pendiente (las viejas ya se pagaron: decisión del dueño 16-dic, sin script de diciembre).
--   3. caja_pendiente_fe: una fila por FACTURA (clave única = idempotencia): el pago creado, vencimiento, mes facturado,
--      estado (generada · revisar · ya_cargado · error · borrado). Si se borra el pendiente en Caja, la fila queda
--      «borrado» (aviso, no se vuelve a generar: borrarlo fue una decisión). Igual si se borra el pago a mano que tapaba la
--      factura («ya_cargado» → «borrado»): Pendientes avisa «Facturas de servicios sin pago». Leen owner, contador, manager y cajero de su local.
--   4. _fe_pendiente_generar(comprobante): interna. Factura o tiquete con lectura ok, fecha, emisor
--      vinculado a un proveedor MARCADO, emitida desde la marca (y desde el corte FE), no excluida (otra empresa,
--      personal, rechazada por Hacienda), sin pago ya unido (grupo o foto) y sin un pago igual ya cargado a mano (mismo
--      monto, pendiente cargado entre 3 días antes y 15 después de la emisión, o aprobado cargado de la emisión a 15 días después, libre: sin otra factura unida por grupo, foto o
--      cruce y sin tapar ya otra FE; UN pago a mano tapa UNA factura: queda «ya_cargado» con pago_mano_id, visible en
--      Pendientes). Crea UN cash_movements con lo mismo que la app usa para una transferencia pendiente de un gasto
--      operativo (AgregarAsistente con clase operativa + PAGO_META.pendiente): egreso_operativo, 'operativa', su cuenta,
--      method 'Transferencia', caja_origen 'Banco', status 'pendiente', currency 'CRC' con el monto en amount_crc o
--      amount_usd según la moneda de la FE (como la app), SIN turno (session_id null: no entra en ningún turno ni cuadre
--      de efectivo), local = el de la factura (o su destino si la clasificaron «otro local»), created_by = el owner que
--      marcó el proveedor, fecha = hoy (regla 11). Descripción: «proveedor · FE consecutivo · mes · vence AAAA-MM-DD ·
--      fact AAAA-MM-DD» (lo ve quien paga). Une el pago a la factura en fe_pago_grupos (origen 'fe_servicio_272') y, si
--      dos FE del mismo proveedor generan el mismo monto el mismo día, deja el par como «es otro pago» (266).
--   5. Nota de crédito: nunca genera pendiente. Si apunta a una factura que ya tiene su pendiente, NO la borra ni la cambia
--      de monto: la fila pasa a «revisar» y la descripción del pendiente empieza con «⚠ REVISAR: llegó una nota de
--      crédito» (lo ve quien paga). Si al releer la factura cambia el total, igual.
--   6. Trigger AFTER INSERT OR UPDATE OF estado_parseo, fecha_emision, tipo, ref_clave, location_id, total_comprobante en
--      fe_comprobantes: llama a 4/5. Un error NUNCA frena la ingesta: queda «error» en caja_pendiente_fe con el motivo y
--      se reintenta en la próxima relectura.
-- NO toca: el parser ni la Edge fe-ingesta, fe_conciliacion, la 264, la 266 (solo inserta un «es otro pago» entre dos FE
-- distintas), la 235 (lee el pago cuando se aprueba, como cualquiera), sagrados, cierres, turnos, ni ningún movimiento
-- que no haya creado ella (la única escritura a cash_movements fuera del insert es la descripción de SU pendiente).
-- I5: esta migración escribe cash_movements a propósito (decisión del dueño 16-dic): va en la lista blanca de
-- supabase/i5_cash_movements.test.ts con la firma del PR. Sin pg_net.
-- Guarda (R13): fe_pago_grupos_origen_chk = el de la 264; las tablas y funciones nuevas no existen; la 272 no está en el
-- ledger. Vuelta atrás: scripts/sql/272_rollback.sql. Pruebas: scripts/sql/272_pruebas.py.
-- PASE: docs/pases/PASE-272-fe-servicio-genera-pendiente.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda272$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '272') then
    raise exception '272: la 272 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '271') then
    raise exception '272: falta la 271 en el ledger (prod quedó en 271 el 16-dic): se para sin tocar nada';
  end if;
  if (select pg_get_constraintdef(c.oid) from pg_constraint c
       where c.conrelid = 'public.fe_pago_grupos'::regclass and c.conname = 'fe_pago_grupos_origen_chk')
     is distinct from 'CHECK (((origen IS NULL) OR (origen = ANY (ARRAY[''candidato_211''::text, ''exacta_264''::text]))))' then
    raise exception '272: fe_pago_grupos_origen_chk no es el de la 264: se para sin tocar nada';
  end if;
  if to_regclass('public.caja_pago_repetido_ok') is null or to_regprocedure('public.fe_corte_historico()') is null
     or to_regclass('public.fe_emisor_proveedor') is null or to_regclass('public.fe_clasificaciones') is null
     or to_regclass('public.suppliers_bitacora') is null then
    raise exception '272: falta algo de la 199/207/231/266: se para sin tocar nada';
  end if;
  if to_regclass('public.proveedor_fe_pendiente_marca') is not null or to_regclass('public.caja_pendiente_fe') is not null
     or to_regprocedure('public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)') is not null
     or to_regprocedure('public._fe_pendiente_generar(uuid)') is not null then
    raise exception '272: ya existen tablas o funciones de la 272: se para sin tocar nada';
  end if;
end
$guarda272$;

-- ── 1. origen 'fe_servicio_272' ─────────────────────────────────────────────────────────────────────────────────────
alter table public.fe_pago_grupos drop constraint fe_pago_grupos_origen_chk;
alter table public.fe_pago_grupos add constraint fe_pago_grupos_origen_chk
  check (origen is null or origen in ('candidato_211', 'exacta_264', 'fe_servicio_272'));

-- ── 2. La marca del proveedor (bitácora: una fila por cambio) ───────────────────────────────────────────────────────
create table public.proveedor_fe_pendiente_marca (
  id          bigint generated always as identity primary key,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  activo      boolean not null,
  desde       timestamptz not null default now(),
  por         uuid not null references public.profiles (id),
  rol         text not null,
  nota        text check (nota is null or length(nota) <= 500),
  account_id  text references public.finance_accounts (id),
  vigente     boolean not null default true,
  reemplazada_en timestamptz,
  constraint proveedor_fe_pendiente_marca_vigente_chk check (vigente = (reemplazada_en is null))
);
create unique index proveedor_fe_pendiente_marca_vigente_uq on public.proveedor_fe_pendiente_marca (supplier_id) where vigente;
alter table public.proveedor_fe_pendiente_marca enable row level security;
revoke all on public.proveedor_fe_pendiente_marca from public, anon, authenticated;
grant select on public.proveedor_fe_pendiente_marca to authenticated;
create policy proveedor_fe_pendiente_marca_leer on public.proveedor_fe_pendiente_marca for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'manager', 'cajero', 'contador'));
comment on table public.proveedor_fe_pendiente_marca is
  'Mig 272. Marca «Factura solo electrónica: genera su pendiente» por proveedor: una fila por cambio (la vigente manda; activo = puesta). Solo la escribe proveedor_fe_pendiente_marcar (owner). desde = desde cuándo sus FE generan pendiente.';

-- ── 3. Pendientes generados (uno por factura: la clave es la idempotencia) ─────────────────────────────────────────
create table public.caja_pendiente_fe (
  comprobante_id   uuid primary key references public.fe_comprobantes (id),
  clave            text not null unique,
  cash_movement_id uuid unique references public.cash_movements (id) on delete set null,
  supplier_id      uuid references public.suppliers (id) on delete set null,
  location_id      text references public.locations (id),
  moneda           text,
  monto            numeric,
  vence            date,
  vence_origen     text check (vence_origen is null or vence_origen in ('factura', 'ciclo', 'defecto_30')),
  mes_facturado    text,
  estado           text not null check (estado in ('generada', 'revisar', 'ya_cargado', 'error', 'borrado')),
  motivo           text,
  nota_credito_id  uuid references public.fe_comprobantes (id),
  pago_mano_id     uuid references public.cash_movements (id) on delete set null,
  consecutivo      text,
  account_id       text references public.finance_accounts (id),
  marca_id         bigint references public.proveedor_fe_pendiente_marca (id),
  creado_en        timestamptz not null default now(),
  actualizado_en   timestamptz not null default now()
);
create index caja_pendiente_fe_mov_idx on public.caja_pendiente_fe (cash_movement_id);
-- un pago cargado a mano tapa UNA sola factura
create unique index caja_pendiente_fe_pago_mano_uq on public.caja_pendiente_fe (pago_mano_id) where pago_mano_id is not null;
alter table public.caja_pendiente_fe enable row level security;
revoke all on public.caja_pendiente_fe from public, anon, authenticated;
grant select on public.caja_pendiente_fe to authenticated;
create policy caja_pendiente_fe_leer on public.caja_pendiente_fe for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'contador')
         or ((select public.get_my_role())::text in ('manager', 'cajero') and location_id = any ((select public.mis_locales())::text[])));
comment on table public.caja_pendiente_fe is
  'Mig 272. Una fila por factura electrónica de un proveedor marcado: el pendiente de Caja que generó (cash_movement_id), vencimiento, mes facturado y estado (generada · revisar —llegó una NC o cambió el total— · ya_cargado —ya había un pago igual a mano— · error —se reintenta al releer—). La escribe solo _fe_pendiente_generar.';

-- ── 4. Marcar / desmarcar (solo owner) ─────────────────────────────────────────────────────────────────────────────
create function public.proveedor_fe_pendiente_marcar(p_supplier uuid, p_activo boolean, p_nota text default null,
                                                     p_account_id text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := (select public.get_my_role())::text;
  v_s    public.suppliers%rowtype;
  v_ant  public.proveedor_fe_pendiente_marca%rowtype;
  v_id   bigint;
  v_desde timestamptz;
begin
  if v_uid is null or v_rol is distinct from 'owner' then
    raise exception 'SOLO_DUENO: la marca «factura solo electrónica» la pone o la saca el dueño' using errcode = '42501';
  end if;
  if p_supplier is null or p_activo is null then
    raise exception 'proveedor_fe_pendiente_marcar: faltan datos' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-marca:' || p_supplier::text, 272));
  select * into v_s from public.suppliers s where s.id = p_supplier;
  if not found then
    raise exception 'No existe ese proveedor' using errcode = '22023';
  end if;
  if p_activo and (not v_s.is_active or v_s.fusionado_en is not null) then
    raise exception 'PROVEEDOR_INACTIVO: ese proveedor está dado de baja o unido a otro' using errcode = '22023';
  end if;
  -- la cuenta: de gasto, nunca de costo de ventas (agua, internet y alquileres no van a Food Cost)
  if p_account_id is not null and not exists (select 1 from public.finance_accounts f
                                               where f.id = p_account_id and f.is_leaf and f.section = 'expenses') then
    raise exception 'CUENTA_INVALIDA: elegí una cuenta de gasto (no de costo de ventas)' using errcode = '22023';
  end if;
  select * into v_ant from public.proveedor_fe_pendiente_marca m where m.supplier_id = p_supplier and m.vigente;
  if found and v_ant.activo = p_activo and v_ant.account_id is not distinct from p_account_id then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', p_activo, 'desde', v_ant.desde);
  end if;
  if not found and not p_activo then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', false, 'desde', null);
  end if;
  update public.proveedor_fe_pendiente_marca m set vigente = false, reemplazada_en = now()
   where m.supplier_id = p_supplier and m.vigente;
  insert into public.proveedor_fe_pendiente_marca (supplier_id, activo, por, rol, nota, account_id)
  values (p_supplier, p_activo, v_uid, v_rol, nullif(btrim(left(p_nota, 500)), ''), case when p_activo then p_account_id end)
  returning id, desde into v_id, v_desde;
  insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
  values (p_supplier, v_s.name, 'cambio', 'fe_genera_pendiente',
          case when v_ant.id is not null and v_ant.activo then 'si' || coalesce(' · ' || v_ant.account_id, '') else 'no' end,
          case when p_activo then 'si' || coalesce(' · ' || p_account_id, '') else 'no' end, v_uid, v_rol);
  return jsonb_build_object('resultado', case when p_activo then 'marcado' else 'desmarcado' end, 'activo', p_activo,
                            'desde', v_desde, 'id', v_id, 'account_id', case when p_activo then p_account_id end);
end;
$function$;
revoke all on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) to authenticated;
comment on function public.proveedor_fe_pendiente_marcar(uuid, boolean, text, text) is
  'Mig 272. Pone (activo true) o saca la marca «Factura solo electrónica: genera su pendiente» de un proveedor. Solo owner. Deja la fila vieja como no vigente y una línea en suppliers_bitacora (columna fe_genera_pendiente). Las FE emitidas desde ese momento generan su pendiente.';

-- ── 5. Vencimiento y mes (puras) ───────────────────────────────────────────────────────────────────────────────────
-- Plazo de la FE (PlazoCredito: días) si trae un número > 0; si no, el ciclo de pago del proveedor (Diario 1, Semanal 7,
-- Quincenal 15, Mensual 30); si tampoco (sin ciclo o «Puntual»), 30 días (decisión del dueño 16-dic).
create function public._fe_pendiente_vence(p_emision date, p_plazo text, p_ciclo text, out vence date, out origen text)
language sql
immutable
as $function$
  select case when n.d > 0 then p_emision + n.d
              when c.d is not null then p_emision + c.d
              else p_emision + 30 end,
         case when n.d > 0 then 'factura' when c.d is not null then 'ciclo' else 'defecto_30' end
    from (select case when btrim(coalesce(p_plazo, '')) ~ '^[0-9]{1,4}' then substring(btrim(p_plazo) from '^[0-9]{1,4}')::integer
                      else 0 end as d) n,
         (select case lower(btrim(coalesce(p_ciclo, ''))) when 'diario' then 1 when 'semanal' then 7 when 'quincenal' then 15
                                                         when 'mensual' then 30 end as d) c;
$function$;

create function public._fe_mes_texto(p_fecha date)
returns text
language sql
immutable
as $function$
  select (array['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'])[extract(month from p_fecha)::integer]
         || ' ' || extract(year from p_fecha)::integer::text;
$function$;

-- ── 6. Marca a revisar (NC o total cambiado): no borra, no cambia el monto; avisa en la descripción ─────────────────
revoke all on function public._fe_pendiente_vence(date, text, text) from public, anon, authenticated;
revoke all on function public._fe_mes_texto(date) from public, anon, authenticated;

-- ── 5b. Pendiente borrado en Caja: la fila queda «borrado» (aviso), no se vuelve a generar ─────────────────────────
-- El FK cash_movement_id … on delete set null hace un UPDATE acá: lo convertimos en estado visible.
create function public._caja_pendiente_fe_borrado()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  -- se borró el pago cargado a mano que tapaba esta factura: queda sin pago → «borrado» con aviso en Pendientes (no se
  -- regenera acá: este UPDATE corre dentro del borrado de un movimiento de Caja y crear otro ahí sería sorpresivo)
  if old.pago_mano_id is not null and new.pago_mano_id is null and new.estado = 'ya_cargado' then
    new.estado := 'borrado';
    new.motivo := left('se borró en Caja el pago cargado a mano que cubría esta factura (' || to_char(now() at time zone
                  'America/Costa_Rica', 'YYYY-MM-DD HH24:MI') || '): no tiene pendiente; si hay que pagarla, cargala a mano', 500);
    new.actualizado_en := now();
  end if;
  if old.cash_movement_id is not null and new.cash_movement_id is null and new.estado in ('generada', 'revisar') then
    new.estado := 'borrado';
    new.motivo := left('se borró en Caja el pendiente ' || old.cash_movement_id::text || ' (' || to_char(now() at time zone
                  'America/Costa_Rica', 'YYYY-MM-DD HH24:MI') || '): no se vuelve a generar; si hay que pagar la factura, '
                  || 'cargala a mano', 500);
    new.actualizado_en := now();
  end if;
  return new;
end;
$function$;
revoke all on function public._caja_pendiente_fe_borrado() from public, anon, authenticated;
create trigger trg_caja_pendiente_fe_borrado before update of cash_movement_id, pago_mano_id on public.caja_pendiente_fe
  for each row execute function public._caja_pendiente_fe_borrado();

create function public._fe_pendiente_a_revisar(p_comprobante uuid, p_motivo text, p_nc uuid default null)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_mov uuid;
begin
  update public.caja_pendiente_fe p
     set estado = 'revisar', motivo = left(p_motivo, 500), nota_credito_id = coalesce(p_nc, p.nota_credito_id), actualizado_en = now()
   where p.comprobante_id = p_comprobante and p.estado in ('generada', 'revisar')
  returning p.cash_movement_id into v_mov;
  if v_mov is not null then
    -- solo SU pendiente, solo si sigue pendiente, una sola vez: el aviso lo ve quien paga en Caja → Pendientes
    update public.cash_movements m
       set description = '⚠ REVISAR: ' || left(p_motivo, 120) || ' · ' || m.description
     where m.id = v_mov and m.status = 'pendiente' and m.description not like '⚠ REVISAR:%';
  end if;
end;
$function$;
revoke all on function public._fe_pendiente_a_revisar(uuid, text, uuid) from public, anon, authenticated;

-- ── 7. Generar (interna) ───────────────────────────────────────────────────────────────────────────────────────────
create function public._fe_pendiente_generar(p_comprobante uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  c        public.fe_comprobantes%rowtype;
  v_sup    public.suppliers%rowtype;
  v_marca  public.proveedor_fe_pendiente_marca%rowtype;
  v_prev   public.caja_pendiente_fe%rowtype;
  v_loc    text;
  v_clase  text;
  v_emi    date;
  v_vence  date;
  v_vorig  text;
  v_mes    text;
  v_mov    uuid;
  v_crc    numeric;
  v_usd    numeric;
  v_igual  uuid;
  v_cta    text;
  v_nc     record;
  v_desc   text;
  v_hoy    date := (now() at time zone 'America/Costa_Rica')::date;
begin
  select * into c from public.fe_comprobantes k where k.id = p_comprobante;
  if not found then
    return jsonb_build_object('resultado', 'no_existe');
  end if;
  -- las notas de crédito nunca generan; si apuntan a una factura con pendiente, la pasan a «revisar»
  if c.tipo = 'nota_credito' then
    if c.estado_parseo = 'ok' then
      for v_nc in
        select p.comprobante_id from public.caja_pendiente_fe p join public.fe_comprobantes f on f.id = p.comprobante_id
         where p.estado in ('generada', 'revisar') and f.emisor_cedula = c.emisor_cedula
           and nullif(btrim(c.ref_clave), '') is not null and (f.clave = btrim(c.ref_clave) or f.consecutivo = btrim(c.ref_clave))
      loop
        perform public._fe_pendiente_a_revisar(v_nc.comprobante_id,
          'llegó una nota de crédito (' || coalesce(c.consecutivo, right(c.clave, 10)) || ', ' || c.moneda || ' '
          || coalesce(c.total_comprobante::text, '?') || '): no pagar sin revisar', c.id);
      end loop;
    end if;
    return jsonb_build_object('resultado', 'nota_credito');
  end if;
  if c.tipo not in ('factura', 'tiquete') then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', 'tipo ' || c.tipo);
  end if;
  if c.estado_parseo <> 'ok' or c.fecha_emision is null or c.location_id is null or coalesce(c.total_comprobante, 0) <= 0 then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', 'lectura');
  end if;

  -- emisor → proveedor vinculado (el mismo que usa el cruce) y su marca vigente
  select s.* into v_sup from public.fe_emisor_proveedor ep join public.suppliers s on s.id = ep.supplier_id
   where ep.cedula = c.emisor_cedula and ep.activo;
  if not found then
    return jsonb_build_object('resultado', 'sin_proveedor');
  end if;
  select * into v_marca from public.proveedor_fe_pendiente_marca m where m.supplier_id = v_sup.id and m.vigente and m.activo;
  if not found then
    return jsonb_build_object('resultado', 'sin_marca');
  end if;
  -- guarda (dueño 16-dic): nunca una factura emitida ANTES de la marca (las viejas ya se pagaron); no hay forma de saltarla
  if c.fecha_emision < v_marca.desde or c.fecha_emision < public.fe_corte_historico() then
    return jsonb_build_object('resultado', 'antes_de_la_marca');
  end if;

  -- idempotencia: una factura, un pendiente (aunque se relea o llegue duplicada)
  perform pg_advisory_xact_lock(hashtextextended('fe-pend:' || c.clave, 272));
  select * into v_prev from public.caja_pendiente_fe p where p.clave = c.clave;
  if found and v_prev.estado <> 'error' then
    if v_prev.estado = 'generada' and v_prev.monto is distinct from c.total_comprobante then
      perform public._fe_pendiente_a_revisar(v_prev.comprobante_id,
        'la factura cambió de total al releerla (' || coalesce(v_prev.monto::text, '?') || ' → ' || c.total_comprobante::text || ')');
    end if;
    return jsonb_build_object('resultado', 'ya_estaba', 'estado', v_prev.estado, 'movimiento', v_prev.cash_movement_id);
  end if;

  -- excluidas: otra empresa / personal / rechazada por Hacienda; «otro local» va a su destino
  select k.clase, case when k.clase = 'otro_local' then k.location_destino end into v_clase, v_loc
    from public.fe_clasificaciones k where k.comprobante_id = c.id and k.vigente;
  if v_clase in ('otra_empresa', 'personal')
     or exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado') then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', coalesce(v_clase, 'rechazada_hacienda'));
  end if;
  v_loc := coalesce(v_loc, c.location_id);

  -- ya tiene pago unido (grupo vigente o foto enlazada a un movimiento): no se crea otro
  if exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = c.id)
     or exists (select 1 from public.documents d join public.cash_movements m on m.id = d.linked_movement_id
                 where d.clave_fe = c.clave and m.status is distinct from 'rechazado') then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', 'ya_tiene_pago');
  end if;

  v_emi := (c.fecha_emision at time zone 'America/Costa_Rica')::date;
  v_crc := case when c.moneda = 'USD' then 0 else c.total_comprobante end;
  v_usd := case when c.moneda = 'USD' then c.total_comprobante else 0 end;
  if c.moneda not in ('CRC', 'USD') then
    return jsonb_build_object('resultado', 'no_aplica', 'motivo', 'moneda ' || c.moneda);
  end if;

  -- pago igual ya cargado a mano: mismo proveedor y local, mismo monto (±₡1 / $0,01), registrado entre 3 días ANTES y 15
  -- DESPUÉS de la emisión (ventana corta: un pago de otro mes no tapa esta factura) y LIBRE: sin otra factura unida por
  -- grupo (207/211/264), por foto con clave FE o por cruce (fe_cruces vigente) y sin tapar ya otra FE (pago_mano_id único:
  -- UN pago a mano tapa UNA factura). Si se tapa, queda «ya_cargado» con el enlace al pago (visible en Pendientes).
  select m.id into v_igual
    from public.cash_movements m
   where m.supplier_id = v_sup.id and m.location_id = v_loc and m.status is distinct from 'rechazado'
     and m.movement_type in ('egreso_mercaderia', 'egreso_operativo')
     -- pendiente: de 3 días antes a 15 después; APROBADO: solo cargado desde la emisión (un pago viejo ya aprobado, p. ej. el
     -- del mes anterior pagado tarde, no tapa la factura nueva: no saldría en Pendientes y la deuda quedaría escondida)
     and case when m.status = 'pendiente' then (m.created_at at time zone 'America/Costa_Rica')::date between v_emi - 3 and v_emi + 15
              else (m.created_at at time zone 'America/Costa_Rica')::date between v_emi and v_emi + 15 end
     and case when c.moneda = 'USD' then abs(coalesce(m.amount_usd, 0) - v_usd) <= 0.01
              else abs(coalesce(m.amount_crc, 0) - v_crc) <= 1 and coalesce(m.amount_usd, 0) = 0 end
     and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = m.id)
     and not exists (select 1 from public.caja_pendiente_fe p where p.cash_movement_id = m.id or p.pago_mano_id = m.id)
     and not exists (select 1 from public.documents d where d.linked_movement_id = m.id
                      and (nullif(btrim(d.clave_fe), '') is not null
                           or exists (select 1 from public.fe_cruces x where x.document_id = d.id and x.vigente)))
   order by abs((m.created_at at time zone 'America/Costa_Rica')::date - v_emi), m.created_at, m.id
   limit 1
   for update of m;
  select x.vence, x.origen into v_vence, v_vorig from public._fe_pendiente_vence(v_emi, c.plazo_credito, v_sup.ciclo_pago) x;
  -- cuenta de servicios (D4): la de la marca; si no, la del «proveedor de servicios» de la 211; nunca costo de ventas
  v_cta := coalesce(v_marca.account_id,
                    (select p.finance_account_id from public.fe_emisor_servicio x join public.pl_cuentas p on p.id = x.cuenta_pl
                      where x.vigente and x.es_servicio and x.cedula = c.emisor_cedula and x.location_id = v_loc
                      order by x.en desc limit 1));
  if v_cta is not null and not exists (select 1 from public.finance_accounts f where f.id = v_cta and f.section = 'expenses') then
    v_cta := null;   -- sin cuenta válida: Finanzas lo manda a gastos operativos (egreso_operativo), nunca a Food Cost
  end if;
  v_mes := public._fe_mes_texto(v_emi);
  if v_igual is not null then
    insert into public.caja_pendiente_fe (comprobante_id, clave, cash_movement_id, supplier_id, location_id, moneda, monto, vence,
                                          vence_origen, mes_facturado, estado, motivo, marca_id, pago_mano_id, consecutivo, account_id)
    values (c.id, c.clave, null, v_sup.id, v_loc, c.moneda, c.total_comprobante, v_vence, v_vorig, v_mes, 'ya_cargado',
            'ya había un pago igual cargado a mano', v_marca.id, v_igual, c.consecutivo, v_cta)
    on conflict (clave) do update set estado = excluded.estado, motivo = excluded.motivo, pago_mano_id = excluded.pago_mano_id,
         consecutivo = excluded.consecutivo, actualizado_en = now();
    return jsonb_build_object('resultado', 'ya_cargado', 'movimiento', v_igual);
  end if;

  v_desc := left(btrim(v_sup.name), 80) || ' · FE ' || coalesce(nullif(btrim(c.consecutivo), ''), right(c.clave, 10)) || ' · '
            || v_mes || ' · vence ' || to_char(v_vence, 'YYYY-MM-DD') || ' · fact ' || to_char(v_emi, 'YYYY-MM-DD');
  v_mov := gen_random_uuid();
  -- lo mismo que AgregarAsistente para un gasto OPERATIVO con PAGO_META.pendiente (Transferencia · Banco · pendiente), sin turno
  insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency,
                                     exchange_rate, description, subcategory, supplier_id, supplier_name, employee_name, method,
                                     shift, caja_origen, account_id, status, attachments, location_id, created_at, updated_at,
                                     classification)
  values (v_mov, v_mov, null, v_marca.por, 'egreso_operativo', v_crc, v_usd, 'CRC',
          case when c.moneda = 'USD' then c.tipo_cambio end, v_desc, 'Operativo', v_sup.id, v_sup.name, '', 'Transferencia',
          '', 'Banco', v_cta, 'pendiente', '[]'::jsonb, v_loc, now(), now(), 'operativa');
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota, origen)
  values (v_mov, c.id, v_loc, v_marca.por, 'sistema', 'Pendiente generado por la FE de un servicio (mig 272)', 'fe_servicio_272');
  insert into public.caja_pendiente_fe (comprobante_id, clave, cash_movement_id, supplier_id, location_id, moneda, monto, vence,
                                        vence_origen, mes_facturado, estado, motivo, marca_id, consecutivo, account_id)
  values (c.id, c.clave, v_mov, v_sup.id, v_loc, c.moneda, c.total_comprobante, v_vence, v_vorig, v_mes, 'generada', null, v_marca.id,
          c.consecutivo, v_cta)
  on conflict (clave) do update set cash_movement_id = excluded.cash_movement_id, estado = 'generada', motivo = null,
       supplier_id = excluded.supplier_id, location_id = excluded.location_id, moneda = excluded.moneda, monto = excluded.monto,
       vence = excluded.vence, vence_origen = excluded.vence_origen, mes_facturado = excluded.mes_facturado,
       marca_id = excluded.marca_id, consecutivo = excluded.consecutivo, account_id = excluded.account_id, pago_mano_id = null,
       actualizado_en = now();

  -- dos FE distintas del mismo proveedor, mismo monto y mismo día: no son un pago repetido (266)
  insert into public.caja_pago_repetido_ok (mov_a, mov_b, location_id, confirmado_por, confirmado_rol, nota)
  select least(v_mov, p.cash_movement_id), greatest(v_mov, p.cash_movement_id), v_loc, v_marca.por, 'sistema',
         'Dos facturas electrónicas distintas (mig 272)'
    from public.caja_pendiente_fe p join public.cash_movements m on m.id = p.cash_movement_id
   where p.cash_movement_id is not null and p.cash_movement_id <> v_mov and p.supplier_id = v_sup.id and m.location_id = v_loc
     and m.session_id is null and (m.created_at at time zone 'America/Costa_Rica')::date = v_hoy
     and abs(coalesce(m.amount_crc, 0) - v_crc) <= 1 and coalesce(m.amount_usd, 0) = v_usd
  on conflict (mov_a, mov_b) do nothing;

  -- una NC que ya había llegado apuntando a esta factura
  select k.id, k.consecutivo, k.clave, k.moneda, k.total_comprobante into v_nc
    from public.fe_comprobantes k
   where k.tipo = 'nota_credito' and k.estado_parseo = 'ok' and k.emisor_cedula = c.emisor_cedula
     and nullif(btrim(k.ref_clave), '') is not null and (btrim(k.ref_clave) = c.clave or btrim(k.ref_clave) = c.consecutivo)
   order by k.recibido_en desc nulls last, k.id limit 1;
  if found then
    perform public._fe_pendiente_a_revisar(c.id,
      'llegó una nota de crédito (' || coalesce(v_nc.consecutivo, right(v_nc.clave, 10)) || ', ' || v_nc.moneda || ' '
      || coalesce(v_nc.total_comprobante::text, '?') || '): no pagar sin revisar', v_nc.id);
  end if;
  return jsonb_build_object('resultado', 'generada', 'movimiento', v_mov, 'vence', v_vence, 'local', v_loc);
end;
$function$;
revoke all on function public._fe_pendiente_generar(uuid) from public, anon, authenticated;
comment on function public._fe_pendiente_generar(uuid) is
  'Mig 272. Interna (la llama el trigger de fe_comprobantes). Si la FE es factura/tiquete leída, de un proveedor marcado y emitida desde la marca (nunca antes: no hay forma de saltar el corte), crea UNA transferencia pendiente en Caja (sin turno, en la moneda de la FE) unida a la factura (fe_pago_grupos fe_servicio_272). Idempotente por clave. NC: pasa la factura a revisar, nunca genera.';

-- ── 8. Trigger en fe_comprobantes: nunca frena la ingesta ──────────────────────────────────────────────────────────
create function public._fe_comprobante_genera_pendiente()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  begin
    perform public._fe_pendiente_generar(new.id);
  exception when others then
    raise warning '272: la FE % no generó su pendiente (%: %): queda «error» y se reintenta al releerla', new.id, sqlstate, sqlerrm;
    begin
      insert into public.caja_pendiente_fe as p (comprobante_id, clave, estado, motivo)
      values (new.id, new.clave, 'error', left(sqlstate || ': ' || sqlerrm, 500))
      on conflict (clave) do update set estado = 'error', motivo = excluded.motivo, actualizado_en = now()
        where p.estado = 'error';
    exception when others then
      raise warning '272: tampoco se pudo anotar el error de la FE %', new.id;
    end;
  end;
  return null;
end;
$function$;
revoke all on function public._fe_comprobante_genera_pendiente() from public, anon, authenticated;
create trigger trg_fe_comprobante_genera_pendiente
  after insert or update of estado_parseo, fecha_emision, tipo, ref_clave, location_id, total_comprobante
  on public.fe_comprobantes
  for each row execute function public._fe_comprobante_genera_pendiente();

-- ── 9. Huella ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella272$
begin
  if to_regclass('public.proveedor_fe_pendiente_marca') is null or to_regclass('public.caja_pendiente_fe') is null
     or to_regprocedure('public._fe_pendiente_generar(uuid)') is null
     or not exists (select 1 from pg_trigger t where t.tgname = 'trg_fe_comprobante_genera_pendiente'
                     and t.tgrelid = 'public.fe_comprobantes'::regclass)
     or has_function_privilege('authenticated', 'public._fe_pendiente_generar(uuid)', 'execute')
     or has_function_privilege('anon', 'public.proveedor_fe_pendiente_marcar(uuid,boolean,text,text)', 'execute')
     or has_table_privilege('authenticated', 'public.caja_pendiente_fe', 'insert')
     or has_table_privilege('authenticated', 'public.proveedor_fe_pendiente_marca', 'update')
     or has_table_privilege('anon', 'public.caja_pendiente_fe', 'select')
     or has_function_privilege('anon', 'public._fe_pendiente_vence(date,text,text)', 'execute')
     or has_function_privilege('anon', 'public._fe_mes_texto(date)', 'execute') then
    raise exception '272: no quedó como se esperaba';
  end if;
end
$huella272$;

commit;
