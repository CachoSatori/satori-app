-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 207 · Compras F2: cruce factura electrónica ↔ Bandeja ↔ pago (solo lectura de Caja)  ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- SPEC docs/inventario/SPEC-compras-stock-costos.md §5 (F2), con §2, §12.1 (avisos al manager apagados al arrancar),
-- §12.2 (P1–P5) y §12.3 (respuestas del contador: reclasificar «otro local» / «otra empresa» / «personal», que sale del
-- P&L y nunca se borra). Entra a prod por merge → Branching, SOLO con la firma del dueño sobre el SHA del PR
-- (docs/pases/PASE-207-fe-cruce.md).
--
-- Principio 1 de la spec: NO escribe `documents` ni `cash_movements` (ni nada de Caja). Nada de plata se mueve ni se
-- marca pagado: el cruce solo dice el estado; el pago sigue siendo el botón de siempre en Caja → Pendientes.
--
-- Diseño (desvío consciente del borrador §5.5, ver el PASE): el cruce AUTOMÁTICO no se guarda, se CALCULA al leer
-- (`fe_conciliacion`), así siempre está al día —un pago borrado, una foto nueva o una FE que llega se ven en la próxima
-- lectura, sin cron (regla 5 de §5.1 cumplida por construcción)—. Se guarda SOLO lo que decide una persona, con quién y
-- cuándo, y ninguna lectura lo pisa (regla 4).
--
-- Agrega (no reemplaza ninguna función ni toca el .sql de la 199/201/203, regla 10):
--   1. `fe_emisor_proveedor`        cédula del emisor → proveedor de la Bandeja (`suppliers`). La carga el owner.
--   2. `proveedor_compras_config`   por proveedor y local: «no emite FE», ventana antes/después, margen % y mínimo,
--                                   días de pedido y demora (estos dos, para F4). Vacío = lo de siempre. Solo owner.
--   3. `compras_avisos_local`       interruptor por local del aviso al manager (§12.1: arranca APAGADO). Solo owner.
--   4. `fe_cruces`                  decisiones a mano: «es esta recepción» o «descartar» (con nota). Registro: una
--                                   nueva deja la anterior «reemplazada» (vigente = false, con quién y cuándo).
--   5. `fe_clasificaciones`         reclasificación del contador: otro_local (lo mueve de local) · otra_empresa ·
--                                   personal (salen del P&L) · normal (vuelve). Nunca borra el comprobante.
--   6. `fe_pago_grupos`             «este pago cubre N facturas», confirmado por quien paga. No toca el pago.
--   7. `fe_comprobantes_pl`         vista (security_invoker): lo que cuenta para el P&L gerencial (F3/P&L-mín).
--   8. Funciones (SECURITY DEFINER, search_path fijo, el rol se mira adentro → 42501):
--        `fe_conciliacion(local, dias)`            lectura: owner y contador todo; manager sus locales.
--        `fe_cruce_resolver(...)` / `fe_cruce_deshacer(...)`   owner, contador y manager de su local.
--        `fe_reclasificar(...)`                     owner y contador.
--        `fe_pago_grupo_confirmar(...)` / `fe_pago_grupo_deshacer(...)`  owner, contador y manager de su local.
-- Cajero, salonero y el resto (y anon): nada nuevo.
-- Vuelta atrás: scripts/sql/207_rollback.sql. Pruebas: scripts/sql/207_pruebas.sql (terminan en ROLLBACK).

-- ── 0. Guarda: necesita la 199 y la 201, y no puede correr dos veces ─────────────────────
do $guarda207$
declare
  o text;
begin
  foreach o in array array['public.fe_comprobantes', 'public.fe_respuestas', 'public.documents', 'public.cash_movements',
                           'public.suppliers', 'public.locations'] loop
    if to_regclass(o) is null then
      raise exception '207: falta % (migraciones 016/091/199)', o;
    end if;
  end loop;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'fe_respuestas' and column_name = 'estado') then
    raise exception '207: falta la 201 (fe_respuestas.estado)';
  end if;
  if to_regprocedure('public.puede_ver_local(text)') is null or to_regprocedure('public.mis_locales()') is null
     or to_regprocedure('public.get_my_role()') is null or to_regprocedure('public.fe_receptores_sello()') is null then
    raise exception '207: faltan puede_ver_local / mis_locales (091), get_my_role o fe_receptores_sello (199)';
  end if;
  foreach o in array array['public.fe_emisor_proveedor', 'public.proveedor_compras_config', 'public.compras_avisos_local',
                           'public.fe_cruces', 'public.fe_clasificaciones', 'public.fe_pago_grupos',
                           'public.fe_comprobantes_pl'] loop
    if to_regclass(o) is not null then
      raise exception '207: % ya existe: se para sin tocar nada', o;
    end if;
  end loop;
  foreach o in array array['public.fe_num(text)', 'public.fe_conciliacion(text,integer)',
                           'public.fe_cruce_resolver(uuid,text,uuid,integer,text)', 'public.fe_cruce_deshacer(uuid,text)',
                           'public.fe_reclasificar(uuid,text,text,text)',
                           'public.fe_pago_grupo_confirmar(uuid,uuid[])', 'public.fe_pago_grupo_deshacer(uuid,text)',
                           'public._fe_rol_compras()', 'public._fe_puede_local(text)'] loop
    if to_regprocedure(o) is not null then
      raise exception '207: % ya existe: se para sin tocar nada', o;
    end if;
  end loop;
end
$guarda207$;

-- ── 1. Emisor → proveedor de la Bandeja ──────────────────────────────────────────────────
create table public.fe_emisor_proveedor (
  cedula          text        primary key check (cedula ~ '^[0-9A-Za-z]{9,20}$'),
  supplier_id     uuid        not null references public.suppliers (id),
  activo          boolean     not null default true,
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid        default auth.uid()
);
create index fe_emisor_proveedor_sup_idx on public.fe_emisor_proveedor (supplier_id) where activo;
comment on table public.fe_emisor_proveedor is
  'Mig 207. Cédula del emisor de la FE → proveedor de la Bandeja. La carga el owner (la pantalla sugiere el vínculo que salió de los cruces por clave). Sin borrar: activo = false.';
create trigger trg_fe_emisor_proveedor_sello before insert or update on public.fe_emisor_proveedor
  for each row execute function public.fe_receptores_sello();

-- ── 2. Configuración de compras por proveedor y local ────────────────────────────────────
create table public.proveedor_compras_config (
  supplier_id     uuid        not null references public.suppliers (id),
  location_id     text        not null references public.locations (id),
  emite_fe        boolean,                                          -- null = no se sabe (se calcula); false = «no emite FE»
  ventana_antes   integer     check (ventana_antes between 0 and 90),    -- días que la recepción puede ir ANTES de la emisión (default 15)
  ventana_despues integer     check (ventana_despues between 0 and 120), -- días que puede ir DESPUÉS (default 30)
  margen_pct      numeric     check (margen_pct >= 0 and margen_pct <= 20),   -- default 1 %
  margen_min      numeric     check (margen_min >= 0 and margen_min <= 100000), -- default ₡100 / 1 en otra moneda
  dias_pedido     smallint[]  check (dias_pedido is null or dias_pedido <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  demora_dias     integer     check (demora_dias between 0 and 60),
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid        default auth.uid(),
  primary key (supplier_id, location_id)
);
comment on table public.proveedor_compras_config is
  'Mig 207. Lo que el owner corrige de la ficha automática del proveedor (spec §5.4). Vacío = lo de siempre (ventana −15/+30, margen 1 % con mínimo ₡100). dias_pedido y demora_dias son para F4.';
create trigger trg_proveedor_compras_config_sello before insert or update on public.proveedor_compras_config
  for each row execute function public.fe_receptores_sello();

-- ── 3. Interruptor del aviso al manager (§12.1: arranca apagado) ─────────────────────────
create table public.compras_avisos_local (
  location_id     text        primary key references public.locations (id),
  avisos_manager  boolean     not null default false,
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid        default auth.uid()
);
comment on table public.compras_avisos_local is
  'Mig 207. Avisos de compras («FE sin recepción», «Para revisar», «falta FE») al manager del local. Sin fila = apagado (decisión del dueño, 25-nov). El contador y el owner los ven siempre.';
create trigger trg_compras_avisos_local_sello before insert or update on public.compras_avisos_local
  for each row execute function public.fe_receptores_sello();

-- ── 4. Decisiones a mano del cruce ───────────────────────────────────────────────────────
create table public.fe_cruces (
  id               bigint      generated always as identity primary key,
  comprobante_id   uuid        not null references public.fe_comprobantes (id),
  location_id      text        references public.locations (id),  -- local efectivo del comprobante al decidir
  document_id      uuid        references public.documents (id) on delete set null,
  indice_documento integer     not null default 0 check (indice_documento between 0 and 20),
  metodo           text        not null default 'manual' check (metodo in ('clave', 'cedula_total_fecha', 'manual')),
  decision         text        not null check (decision in ('elegir', 'descartar')),
  estado           text        not null check (estado in ('conciliada', 'montos_distintos', 'descartada')),
  diferencia       numeric,
  nota             text        check (nota is null or length(nota) <= 500),
  resuelto_por     uuid        not null,
  resuelto_rol     text        not null,
  resuelto_en      timestamptz not null default now(),
  vigente          boolean     not null default true,
  reemplazado_por  uuid,
  reemplazado_en   timestamptz,
  -- (sin check «elegir ⇒ document_id»: una foto se puede borrar (limpieza a mano, o la fase 8 de delete_movement_cascade
  -- cuando la foto sale por inventario) y la FK la deja en null; un check acá trabaría ese borrado. El cruce queda sin
  -- foto y la FE vuelve a «Para revisar». Al borrar un pago con delete_movement_cascade la foto NO se borra: queda huérfana.)
  constraint fe_cruces_descartar_chk check (decision <> 'descartar' or nullif(btrim(nota), '') is not null),
  constraint fe_cruces_reemplazo_chk check (vigente = (reemplazado_en is null))
);
create unique index fe_cruces_vigente_uq on public.fe_cruces (comprobante_id) where vigente;
create unique index fe_cruces_doc_vigente_uq on public.fe_cruces (document_id, indice_documento) where vigente and decision = 'elegir';
comment on table public.fe_cruces is
  'Mig 207. Cruces resueltos a mano (spec §5.1 regla 4): quién, cuándo y qué. El automático no se guarda (lo calcula fe_conciliacion). Una decisión nueva deja la anterior vigente = false con quién y cuándo. Lo escriben SOLO fe_cruce_resolver y fe_cruce_deshacer.';

-- ── 5. Reclasificación (§12.3: otro local / otra empresa / personal) ─────────────────────
create table public.fe_clasificaciones (
  id               bigint      generated always as identity primary key,
  comprobante_id   uuid        not null references public.fe_comprobantes (id),
  clase            text        not null check (clase in ('otro_local', 'otra_empresa', 'personal', 'normal')),
  location_origen  text        references public.locations (id),
  location_destino text        references public.locations (id),
  nota             text        check (nota is null or length(nota) <= 500),
  por              uuid        not null,
  rol              text        not null,
  en               timestamptz not null default now(),
  vigente          boolean     not null default true,
  reemplazada_por  uuid,
  reemplazada_en   timestamptz,
  constraint fe_clasificaciones_destino_chk check ((clase = 'otro_local') = (location_destino is not null)),
  constraint fe_clasificaciones_reemplazo_chk check (vigente = (reemplazada_en is null))
);
create unique index fe_clasificaciones_vigente_uq on public.fe_clasificaciones (comprobante_id) where vigente;
comment on table public.fe_clasificaciones is
  'Mig 207. Reclasificación de un comprobante (pedido del contador, 27-nov): otro_local (cambia el local efectivo), otra_empresa y personal (salen del P&L y del cruce), normal (vuelve). El comprobante NUNCA se borra ni se edita. La escribe SOLO fe_reclasificar.';

-- ── 6. Pago que agrupa varias facturas (§5.3) ────────────────────────────────────────────
create table public.fe_pago_grupos (
  id               bigint      generated always as identity primary key,
  cash_movement_id uuid        not null references public.cash_movements (id) on delete cascade,
  comprobante_id   uuid        not null references public.fe_comprobantes (id),
  location_id      text        references public.locations (id),
  confirmado_por   uuid        not null,
  confirmado_rol   text        not null,
  confirmado_en    timestamptz not null default now(),
  vigente          boolean     not null default true,
  deshecho_por     uuid,
  deshecho_en      timestamptz,
  nota             text        check (nota is null or length(nota) <= 500),
  constraint fe_pago_grupos_deshecho_chk check (vigente = (deshecho_en is null))
);
create unique index fe_pago_grupos_comp_vigente_uq on public.fe_pago_grupos (comprobante_id) where vigente;
create index fe_pago_grupos_mov_idx on public.fe_pago_grupos (cash_movement_id) where vigente;
comment on table public.fe_pago_grupos is
  'Mig 207. «Este pago cubre N facturas», confirmado por quien paga. Solo une; NO cambia el pago (ni monto, ni estado). Si el pago se borra, el grupo se va con él. La escriben SOLO fe_pago_grupo_confirmar y fe_pago_grupo_deshacer.';

-- ── RLS ──────────────────────────────────────────────────────────────────────────────────
alter table public.fe_emisor_proveedor      enable row level security;
alter table public.proveedor_compras_config enable row level security;
alter table public.compras_avisos_local     enable row level security;
alter table public.fe_cruces                enable row level security;
alter table public.fe_clasificaciones       enable row level security;
alter table public.fe_pago_grupos           enable row level security;

create policy fe_emisor_proveedor_leer on public.fe_emisor_proveedor
  for select to authenticated using ((select public.get_my_role()) in ('owner', 'contador', 'manager'));
create policy fe_emisor_proveedor_alta on public.fe_emisor_proveedor
  for insert to authenticated with check ((select public.get_my_role()) = 'owner');
create policy fe_emisor_proveedor_cambio on public.fe_emisor_proveedor
  for update to authenticated using ((select public.get_my_role()) = 'owner') with check ((select public.get_my_role()) = 'owner');

create policy proveedor_compras_config_leer on public.proveedor_compras_config
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
create policy proveedor_compras_config_alta on public.proveedor_compras_config
  for insert to authenticated with check ((select public.get_my_role()) = 'owner');
create policy proveedor_compras_config_cambio on public.proveedor_compras_config
  for update to authenticated using ((select public.get_my_role()) = 'owner') with check ((select public.get_my_role()) = 'owner');

create policy compras_avisos_local_leer on public.compras_avisos_local
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
create policy compras_avisos_local_alta on public.compras_avisos_local
  for insert to authenticated with check ((select public.get_my_role()) = 'owner');
create policy compras_avisos_local_cambio on public.compras_avisos_local
  for update to authenticated using ((select public.get_my_role()) = 'owner') with check ((select public.get_my_role()) = 'owner');

create policy fe_cruces_leer on public.fe_cruces
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and location_id is not null and public.puede_ver_local(location_id)));
create policy fe_clasificaciones_leer on public.fe_clasificaciones
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager'
             and ((location_origen is not null and public.puede_ver_local(location_origen))
                  or (location_destino is not null and public.puede_ver_local(location_destino)))));
create policy fe_pago_grupos_leer on public.fe_pago_grupos
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and location_id is not null and public.puede_ver_local(location_id)));

revoke all on table public.fe_emisor_proveedor, public.proveedor_compras_config, public.compras_avisos_local,
                    public.fe_cruces, public.fe_clasificaciones, public.fe_pago_grupos from public, anon, authenticated;
grant select on table public.fe_emisor_proveedor, public.proveedor_compras_config, public.compras_avisos_local,
                      public.fe_cruces, public.fe_clasificaciones, public.fe_pago_grupos to authenticated;
-- el owner escribe la configuración directo (como fe_receptores); quién y cuándo lo pone el disparador de sello
grant insert (cedula, supplier_id, activo), update (supplier_id, activo) on table public.fe_emisor_proveedor to authenticated;
grant insert (supplier_id, location_id, emite_fe, ventana_antes, ventana_despues, margen_pct, margen_min, dias_pedido, demora_dias),
      update (emite_fe, ventana_antes, ventana_despues, margen_pct, margen_min, dias_pedido, demora_dias)
  on table public.proveedor_compras_config to authenticated;
grant insert (location_id, avisos_manager), update (avisos_manager) on table public.compras_avisos_local to authenticated;

-- ── 7. Lo que cuenta para el P&L gerencial ───────────────────────────────────────────────
-- Comprobantes leídos «ok», no rechazados por Hacienda y NO reclasificados como otra empresa o personal, con el local
-- EFECTIVO (el destino si se reclasificó a otro local). security_invoker: cada uno ve lo que su RLS le deja.
create view public.fe_comprobantes_pl with (security_invoker = true) as
select c.id, coalesce(k.location_destino, c.location_id) as location_id, c.clave, c.tipo, c.fecha_emision, c.emisor_cedula,
       c.moneda, c.tipo_cambio, c.total_venta_neta, c.total_impuesto, c.total_comprobante,
       case when c.tipo = 'nota_credito' then -1 else 1 end as signo, c.ref_clave
  from public.fe_comprobantes c
  left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
 where c.estado_parseo = 'ok'
   and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito')
   and not exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado')
   and coalesce(k.clase, 'normal') in ('normal', 'otro_local');
comment on view public.fe_comprobantes_pl is
  'Mig 207. Comprobantes que cuentan para el P&L gerencial (F3 / P&L-mín): sin «otra empresa» ni «personal» (§12.3), sin rechazados por Hacienda, con el local efectivo. Solo lectura.';
revoke all on public.fe_comprobantes_pl from public, anon, authenticated;
grant select on public.fe_comprobantes_pl to authenticated;

-- ── 8. Utilidades ────────────────────────────────────────────────────────────────────────
-- número desde el texto de la IA o del XML; lo que no es número = null (nunca 0)
create function public.fe_num(p text)
returns numeric
language sql
immutable
set search_path = public, pg_temp
as $function$
  select case when btrim(coalesce(p, '')) ~ '^-?[0-9]+(\.[0-9]+)?$' then btrim(p)::numeric end;
$function$;
revoke all on function public.fe_num(text) from public, anon;
grant execute on function public.fe_num(text) to authenticated;

create function public._fe_rol_compras()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select case when auth.uid() is not null and (select public.get_my_role())::text in ('owner', 'contador', 'manager')
              then (select public.get_my_role())::text end;
$function$;
revoke all on function public._fe_rol_compras() from public, anon, authenticated;

-- owner y contador: todos los locales; manager: los suyos (mis_locales); un local null solo owner y contador
create function public._fe_puede_local(p_local text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select case public._fe_rol_compras()
           when 'owner' then true when 'contador' then true
           when 'manager' then p_local is not null and public.puede_ver_local(p_local)
           else false end;
$function$;
revoke all on function public._fe_puede_local(text) from public, anon, authenticated;

-- ── 9. La conciliación (lectura) ─────────────────────────────────────────────────────────
-- Devuelve { hoy, rol, avisos_locales[], comprobantes[], recepciones[] }. Contrato de campos: lo cuida
-- src/shared/api/feCruce.contrato207.test.ts. Estados (spec §5.2): conciliada · montos_distintos · espera_recepcion ·
-- fe_sin_recepcion · para_revisar · anulada_nc · nota_credito · nota_debito · descartada · rechazada_hacienda ·
-- excluida (otra empresa / personal); de la recepción: falta_fe · falta_fe_vencida · recibo_sin_fe + los de su FE.
-- (rendimiento, verificador 30-nov) Las CTE se estiman en ~1 fila y el planificador elegía bucles anidados
-- (fotos × facturas: ~1,8 s con 604 FE / 1200 fotos y ~10 s con el triple). `enable_nestloop = off` SOLO dentro de esta
-- función obliga a hash/merge joins: queda casi lineal. No cambia ningún resultado (lo cuida la batería) y no afecta a
-- nada fuera de esta función. `jit = off`: con esa penalización de costo el JIT compilaba la consulta (~8 s). Medición:
-- scripts/sql/207_rendimiento.sql.
create function public.fe_conciliacion(p_location_id text default null, p_dias integer default 120)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
set enable_nestloop = off
set jit = off
as $function$
declare
  v_rol   text := public._fe_rol_compras();
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;
  v_desde date;
  v_res   jsonb;
  v_todos boolean;
  v_locs  text[];
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager ven el cruce de compras' using errcode = '42501';
  end if;
  -- (rendimiento) los locales que ve el usuario se calculan UNA vez, no por fila: owner y contador todos (y lo sin
  -- local); manager, los suyos (mis_locales, como _fe_puede_local)
  v_todos := v_rol in ('owner', 'contador');
  v_locs  := case when v_todos then array[]::text[] else coalesce(public.mis_locales(), array[]::text[]) end;
  if p_location_id is not null and not public._fe_puede_local(p_location_id) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  v_desde := v_hoy - greatest(7, least(coalesce(p_dias, 120), 400));

  with
  -- comprobantes del período con su local EFECTIVO, clase vigente, respuesta de Hacienda y proveedor vinculado
  c0 as (
    select c.id, c.clave, c.tipo, c.consecutivo, c.emisor_cedula, coalesce(c.emisor_nombre, c.emisor_nombre_comercial) as emisor_nombre,
           c.moneda, c.total_comprobante as total, c.ref_clave, c.estado_parseo, c.motivo as motivo_parseo, c.recibido_en,
           c.location_id as location_original,
           coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) as el,
           coalesce(k.clase, 'normal') as clase, k.en as clase_en,
           r.mensaje as hacienda,
           ep.supplier_id as sup,
           coalesce((c.fecha_emision at time zone 'America/Costa_Rica')::date, (c.recibido_en at time zone 'America/Costa_Rica')::date) as f_em
      from public.fe_comprobantes c
      left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
      left join public.fe_respuestas r on r.clave = c.clave
      left join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo
     where coalesce((c.fecha_emision at time zone 'America/Costa_Rica')::date, (c.recibido_en at time zone 'America/Costa_Rica')::date) >= v_desde
  ),
  c1 as (
    select c0.*,
           coalesce(g.ventana_antes, 15) as v_antes, coalesce(g.ventana_despues, 30) as v_despues,
           coalesce(g.margen_pct, 1) as m_pct,
           coalesce(g.margen_min, case when c0.moneda = 'CRC' then 100 else 1 end) as m_min,
           g.emite_fe
      from c0
      left join public.proveedor_compras_config g on g.supplier_id = c0.sup and g.location_id = c0.el
     where (v_todos or c0.el = any (v_locs)) and (p_location_id is null or c0.el = p_location_id)
  ),
  -- notas de crédito / débito unidas a su factura por ref_clave (misma moneda; las rechazadas no cuentan)
  nc as (
    select n.id, n.tipo, n.total, n.recibido_en, f.id as fact_id
      from c1 n
      join c1 f on f.clave = n.ref_clave and f.tipo in ('factura', 'tiquete', 'factura_compra') and f.moneda = n.moneda
     where n.tipo in ('nota_credito', 'nota_debito') and n.estado_parseo = 'ok'
       and n.hacienda is distinct from 'rechazado' and n.clase not in ('otra_empresa', 'personal')
  ),
  aj as (
    select fact_id,
           sum(case when tipo = 'nota_credito' then -coalesce(total, 0) else coalesce(total, 0) end) as ajuste,
           count(*) filter (where tipo = 'nota_credito') as n_nc,
           max(recibido_en) filter (where tipo = 'nota_credito') as nc_ultima,
           jsonb_agg(jsonb_build_object('id', id, 'tipo', tipo, 'total', total) order by recibido_en, id) as notas
      from nc group by fact_id
  ),
  f as (
    select c1.*, coalesce(aj.ajuste, 0) as ajuste, coalesce(aj.n_nc, 0) as n_nc, aj.nc_ultima, aj.notas,
           coalesce(c1.total, 0) + coalesce(aj.ajuste, 0) as esperado,
           greatest(abs(coalesce(c1.total, 0)) * c1.m_pct / 100, c1.m_min) as margen,
           case when c1.clase in ('otra_empresa', 'personal') then 'excluida'
                when c1.hacienda = 'rechazado' then 'rechazada_hacienda'
                when c1.estado_parseo <> 'ok' then 'para_revisar'
                when coalesce(aj.n_nc, 0) > 0
                     and abs(coalesce(c1.total, 0) + coalesce(aj.ajuste, 0)) <= greatest(abs(coalesce(c1.total, 0)) * c1.m_pct / 100, c1.m_min)
                  then 'anulada_nc'
           end as base
      from c1 left join aj on aj.fact_id = c1.id
     where c1.tipo in ('factura', 'tiquete', 'factura_compra')
  ),
  -- recepciones VIGENTES de la Bandeja (documentoVigente), una por factura de la foto (raw_json.documentos si viene)
  d0 as (
    select d.id as document_id, (x.i - 1)::integer as idx, x.v, d.clave_fe as clave_doc, d.tipo as tipo_doc, d.created_at,
           d.linked_movement_id
      from public.documents d
     cross join lateral jsonb_array_elements(
             case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos'
                  else jsonb_build_array(coalesce(d.raw_json, '{}'::jsonb)) end) with ordinality x(v, i)
     where (d.estado = 'nuevo' or (d.estado = 'procesado' and d.linked_movement_id is not null))
       and d.created_at >= (v_desde - 45)::timestamp at time zone 'America/Costa_Rica'
  ),
  d1 as (
    select d0.document_id, d0.idx, d0.created_at,
           nullif(btrim(coalesce(d0.v ->> 'clave_fe', case when d0.idx = 0 then d0.clave_doc end, '')), '') as clave,
           nullif(regexp_replace(coalesce(d0.v ->> 'proveedor_cedula', ''), '\D', '', 'g'), '') as ced_foto,
           public.fe_num(d0.v ->> 'total') as total,
           upper(coalesce(nullif(btrim(d0.v ->> 'moneda'), ''), 'CRC')) as moneda,
           left(d0.v ->> 'proveedor', 120) as proveedor, left(d0.v ->> 'numero_documento', 40) as numero,
           (d0.created_at at time zone 'America/Costa_Rica')::date as f_rec,
           m.id as mov, m.location_id as dl, m.supplier_id as dsup, m.status as pstatus, m.approved_at
      from d0
      left join public.cash_movements m on m.id = d0.linked_movement_id
     where coalesce(nullif(d0.v ->> 'tipo', ''), d0.tipo_doc, 'factura') = 'factura'
  ),
  d2 as (
    select d1.*,
           coalesce(d1.ced_foto,
                    (select min(ep.cedula) from public.fe_emisor_proveedor ep
                      where ep.supplier_id = d1.dsup and ep.activo having count(*) = 1)) as cedula,
           g.emite_fe as d_emite_fe, coalesce(g.ventana_antes, 15) as d_antes
      from d1
      left join public.proveedor_compras_config g on g.supplier_id = d1.dsup and g.location_id = d1.dl
     where d1.dl is null or v_todos or d1.dl = any (v_locs)
  ),
  -- decisiones a mano vigentes y recepciones que tomó cada una (si la recepción sigue vigente)
  mm as (
    select x.comprobante_id as cid, x.decision, x.document_id, x.indice_documento as idx, x.resuelto_en, x.nota,
           dv.total as d_total, dv.document_id is not null as d_viva
      from public.fe_cruces x
      join f on f.id = x.comprobante_id
      left join d2 dv on dv.document_id = x.document_id and dv.idx = x.indice_documento
     where x.vigente
  ),
  -- regla 1: por clave (la clave es exacta: no mira el local)
  mk as (
    select f.id as cid, d2.document_id, d2.idx, d2.total
      from f join d2 on d2.clave = f.clave
  ),
  mkn as (select cid, count(*) as n from mk group by cid),
  mk1 as (select distinct on (cid) cid, document_id, idx, total from mk order by cid, document_id, idx),
  tomadas as (
    select document_id, idx from mm where decision = 'elegir' and d_viva
    union
    select mk.document_id, mk.idx from mk
  ),
  -- regla 2: misma cédula, misma moneda, total dentro del margen y fecha dentro de la ventana; sin clave en la foto
  cand as (
    select f.id as cid, d2.document_id, d2.idx, d2.total, d2.f_rec, d2.created_at,
           abs(d2.total - f.esperado) as dif, abs(d2.f_rec - f.f_em) as dist
      from f
      join d2 on d2.clave is null and d2.cedula = regexp_replace(coalesce(f.emisor_cedula, ''), '\D', '', 'g')
             and d2.moneda = f.moneda and d2.total is not null
             and abs(d2.total - f.esperado) <= f.margen
             and d2.f_rec between f.f_em - f.v_antes and f.f_em + f.v_despues
             and (d2.dl is null or d2.dl = f.el)
     where f.base is null
       and not exists (select 1 from mm where mm.cid = f.id)
       and not exists (select 1 from mkn where mkn.cid = f.id)
       and not exists (select 1 from tomadas t where t.document_id = d2.document_id and t.idx = d2.idx)
  ),
  ccn as (select cid, count(*) as n from cand group by cid),
  dcn as (select document_id, idx, count(*) as n from cand group by document_id, idx),
  auto as (
    select cand.* from cand
      join ccn on ccn.cid = cand.cid and ccn.n = 1
      join dcn on dcn.document_id = cand.document_id and dcn.idx = cand.idx and dcn.n = 1
  ),
  -- posible refacturación: otra factura del mismo emisor, local y moneda, mismo total (margen) y a 7 días o menos
  refact as (
    select distinct f.id, true as hay
      from f join f g on g.emisor_cedula = f.emisor_cedula and g.id <> f.id
     where f.base is null and g.el is not distinct from f.el and g.moneda = f.moneda
       and g.base is distinct from 'excluida' and g.base is distinct from 'rechazada_hacienda' and g.base is distinct from 'anulada_nc'
       and abs(coalesce(g.total, 0) - coalesce(f.total, 0)) <= f.margen and abs(g.f_em - f.f_em) <= 7
  ),
  -- (rendimiento) todo lo que decide el estado de cada factura, en UNA fila por factura con joins por llave (hash);
  -- la lateral de abajo queda solo con expresiones, sin recorrer tablas por fila
  fx0 as (
    select f.id as fid, m.cid as m_cid, m.decision as m_decision, m.d_viva as m_d_viva, m.d_total as m_d_total, m.nota as m_nota,
           m.document_id as m_doc, m.idx as m_idx, kn.n as kn_n, k1.document_id as k1_doc, k1.idx as k1_idx, k1.total as k1_total,
           a.cid as a_cid, a.document_id as a_doc, a.idx as a_idx, a.total as a_total, cn.n as cn_n, rf.hay as rf_hay
      from f
      left join mm m on m.cid = f.id
      left join mkn kn on kn.cid = f.id
      left join mk1 k1 on k1.cid = f.id and kn.n = 1
      left join auto a on a.cid = f.id
      left join ccn cn on cn.cid = f.id
      left join refact rf on rf.id = f.id   -- solo llega a usarse si no hubo decisión, clave ni candidatos (orden del case)
  ),
  -- estado final de cada factura
  fe as (
    select f.*, x.estado, x.motivo, x.metodo, x.document_id, x.idx, x.d_total,
           case when x.d_total is not null then x.d_total - f.esperado end as diferencia
      from f
      join fx0 j on j.fid = f.id
      cross join lateral (
        select
          case when f.base is not null then f.base
               when j.m_cid is not null and j.m_decision = 'descartar' then 'descartada'
               when j.m_cid is not null and not j.m_d_viva then 'para_revisar'
               when j.m_cid is not null then case when abs(j.m_d_total - f.esperado) <= f.margen then 'conciliada' else 'montos_distintos' end
               when j.kn_n > 1 then 'para_revisar'
               when j.kn_n = 1 then case when j.k1_total is not null and abs(j.k1_total - f.esperado) <= f.margen then 'conciliada' else 'montos_distintos' end
               when j.a_cid is not null then 'conciliada'
               when j.cn_n > 0 then 'para_revisar'
               when j.rf_hay then 'para_revisar'
               when v_hoy <= f.f_em + f.v_despues then 'espera_recepcion'
               else 'fe_sin_recepcion' end as estado,
          case when f.base = 'para_revisar' then 'lectura de la FE: ' || coalesce(f.motivo_parseo, 'revisar')
               when f.base is not null then null
               when j.m_cid is not null and j.m_decision = 'descartar' then j.m_nota
               when j.m_cid is not null and not j.m_d_viva then 'la recepción elegida a mano ya no está vigente (pago borrado o descartada)'
               when j.m_cid is not null then null
               when j.kn_n > 1 then 'misma clave en ' || j.kn_n || ' recepciones'
               when j.kn_n = 1 then case when j.k1_total is null then 'la foto no trae total legible' end
               when j.a_cid is not null then null
               when j.cn_n > 0 then j.cn_n || ' recepciones posibles (o una que calza con otra factura): elegí cuál'
               when j.rf_hay then 'posible refacturación: otra factura del mismo emisor, mismo total y fecha cercana'
          end as motivo,
          case when j.m_cid is not null then 'manual' when j.kn_n = 1 then 'clave' when j.a_cid is not null then 'cedula_total_fecha' end as metodo,
          case when j.m_cid is not null and j.m_d_viva and j.m_decision = 'elegir' then j.m_doc
               when j.m_cid is null and j.kn_n = 1 then j.k1_doc
               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_doc end as document_id,
          case when j.m_cid is not null and j.m_d_viva and j.m_decision = 'elegir' then j.m_idx
               when j.m_cid is null and j.kn_n = 1 then j.k1_idx
               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_idx end as idx,
          case when j.m_cid is not null and j.m_d_viva and j.m_decision = 'elegir' then j.m_d_total
               when j.m_cid is null and j.kn_n = 1 then j.k1_total
               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_total end as d_total
      ) x
  ),
  cand_j as (
    select c.cid, jsonb_agg(jsonb_build_object('document_id', c.document_id, 'indice', c.idx, 'total', c.total,
                                               'fecha', c.f_rec, 'diferencia', c.total - f.esperado)
                            order by c.dif, c.dist, c.created_at, c.document_id, c.idx) as j
      from cand c join f on f.id = c.cid
     group by c.cid
  ),
  -- pago de cada factura: por su recepción (el movimiento enlazado) o por un grupo confirmado
  pg as (
    select g.comprobante_id as cid, g.cash_movement_id as mov, m.status, m.approved_at
      from public.fe_pago_grupos g join public.cash_movements m on m.id = g.cash_movement_id
     where g.vigente
  ),
  fe2 as (
    -- (decisión del dueño, 30-nov 07:54, A) una foto unida a un pago RECHAZADO cuenta como sin pago: la factura queda
    -- libre para pagarse o agruparse (pago_via null). La guarda de fe_pago_grupo_confirmar lo toma de acá.
    select fe.*, case when dd.pstatus is distinct from 'rechazado' then dd.mov end as d_mov,
           case when dd.pstatus is distinct from 'rechazado' then dd.pstatus end as d_pstatus, dd.approved_at as d_aprobado,
           pg.mov as g_mov, pg.status as g_status, pg.approved_at as g_aprobado
      from fe
      left join d2 dd on dd.document_id = fe.document_id and dd.idx = fe.idx
      left join pg on pg.cid = fe.id
  ),
  fe3 as (
    select fe2.*, cj.j as cand_json from fe2 left join cand_j cj on cj.cid = fe2.id and fe2.estado = 'para_revisar'
  ),
  -- notas sueltas (y comprobantes «otro»): su propio estado
  notas as (
    select c1.*, nc.fact_id,
           case when c1.clase in ('otra_empresa', 'personal') then 'excluida'
                when c1.hacienda = 'rechazado' then 'rechazada_hacienda'
                when c1.estado_parseo <> 'ok' then 'para_revisar'
                when c1.tipo = 'otro' then 'para_revisar'
                when nc.fact_id is not null then c1.tipo
                else 'para_revisar' end as estado,
           case when c1.estado_parseo <> 'ok' then 'lectura de la FE: ' || coalesce(c1.motivo_parseo, 'revisar')
                when c1.tipo = 'otro' then 'tipo de comprobante no previsto'
                when nc.fact_id is null and c1.clase not in ('otra_empresa', 'personal') and c1.hacienda is distinct from 'rechazado'
                  then 'nota sin su factura en el período (o en otra moneda)' end as motivo
      from c1 left join nc on nc.id = c1.id
     where c1.tipo not in ('factura', 'tiquete', 'factura_compra')
  ),
  comp as (
    select jsonb_build_object(
             'id', fe2.id, 'clave_fin', right(fe2.clave, 10), 'consecutivo', fe2.consecutivo, 'tipo', fe2.tipo,
             'location_id', fe2.el, 'location_original', fe2.location_original, 'clase', fe2.clase,
             'emisor_cedula', fe2.emisor_cedula, 'emisor_nombre', fe2.emisor_nombre, 'supplier_id', fe2.sup,
             'fecha_emision', fe2.f_em, 'recibido_en', fe2.recibido_en, 'moneda', fe2.moneda, 'total', fe2.total,
             'esperado', fe2.esperado, 'margen', fe2.margen, 'estado', fe2.estado, 'motivo', fe2.motivo, 'metodo', fe2.metodo,
             'document_id', fe2.document_id, 'indice', fe2.idx, 'total_recepcion', fe2.d_total, 'diferencia', fe2.diferencia,
             'hacienda', fe2.hacienda, 'notas', coalesce(fe2.notas, '[]'::jsonb), 'factura_id', null,
             'ventana_despues', fe2.v_despues, 'vence', fe2.f_em + fe2.v_despues,
             'candidatos', coalesce(fe2.cand_json, '[]'::jsonb),
             'pago_movimiento', coalesce(fe2.g_mov, fe2.d_mov), 'pago_estado', coalesce(fe2.g_status, fe2.d_pstatus),
             'pago_via', case when fe2.g_mov is not null then 'grupo' when fe2.d_mov is not null then 'recepcion' end,
             'pagada_con_nc_posterior', coalesce(fe2.nc_ultima is not null
                  and coalesce(fe2.g_status, fe2.d_pstatus) = 'aprobado'
                  and fe2.nc_ultima > coalesce(fe2.g_aprobado, fe2.d_aprobado, '-infinity'::timestamptz), false)
           ) as j, fe2.f_em, fe2.clave
      from fe3 fe2
    union all
    select jsonb_build_object(
             'id', n.id, 'clave_fin', right(n.clave, 10), 'consecutivo', n.consecutivo, 'tipo', n.tipo,
             'location_id', n.el, 'location_original', n.location_original, 'clase', n.clase,
             'emisor_cedula', n.emisor_cedula, 'emisor_nombre', n.emisor_nombre, 'supplier_id', n.sup,
             'fecha_emision', n.f_em, 'recibido_en', n.recibido_en, 'moneda', n.moneda, 'total', n.total,
             'esperado', null, 'margen', null, 'estado', n.estado, 'motivo', n.motivo, 'metodo', null,
             'document_id', null, 'indice', null, 'total_recepcion', null, 'diferencia', null,
             'hacienda', n.hacienda, 'notas', '[]'::jsonb, 'factura_id', n.fact_id,
             'ventana_despues', null, 'vence', null, 'candidatos', '[]'::jsonb,
             'pago_movimiento', null, 'pago_estado', null, 'pago_via', null, 'pagada_con_nc_posterior', false
           ), n.f_em, n.clave
      from notas n
  ),
  -- estado de cada recepción
  fe_clave as (select distinct on (clave) clave, id, estado from fe order by clave, id),
  en_rev as (
    select distinct c.document_id, c.idx from cand c join fe on fe.id = c.cid and fe.estado = 'para_revisar'
  ),
  rec as (
    select d2.*, coalesce(fx.id, kx.id) as cid, coalesce(fx.estado, kx.estado) as estado_fe,
           er.document_id is not null as en_revision
      from d2
      left join fe fx on fx.document_id = d2.document_id and fx.idx = d2.idx
      left join fe_clave kx on kx.clave = d2.clave and fx.id is null
      left join en_rev er on er.document_id = d2.document_id and er.idx = d2.idx
     where p_location_id is null or d2.dl = p_location_id
  ),
  recj as (
    select jsonb_build_object(
             'document_id', r.document_id, 'indice', r.idx, 'movimiento', r.mov, 'location_id', r.dl, 'supplier_id', r.dsup,
             'proveedor', r.proveedor, 'cedula', r.cedula, 'numero', r.numero, 'clave_fin', right(r.clave, 10),
             'fecha', r.f_rec, 'total', r.total, 'moneda', r.moneda, 'pago_estado', r.pstatus,
             'comprobante_id', r.cid,
             'estado', case when r.cid is not null then r.estado_fe
                            when r.en_revision then 'para_revisar'
                            when r.d_emite_fe is false then 'recibo_sin_fe'
                            when v_hoy - r.f_rec <= r.d_antes then 'falta_fe'
                            else 'falta_fe_vencida' end,
             'dias', v_hoy - r.f_rec, 'dias_limite', r.d_antes
           ) as j, r.f_rec, r.created_at, r.document_id, r.idx
      from rec r
  )
  select jsonb_build_object(
           'hoy', v_hoy,
           'rol', v_rol,
           'avisos_locales', case when v_todos then to_jsonb(array['*'])
                                  else coalesce((select jsonb_agg(a.location_id order by a.location_id) from public.compras_avisos_local a
                                                  where a.avisos_manager and public.puede_ver_local(a.location_id)), '[]'::jsonb) end,
           'comprobantes', coalesce((select jsonb_agg(j order by f_em desc, clave) from comp), '[]'::jsonb),
           'recepciones', coalesce((select jsonb_agg(j order by f_rec desc, created_at desc, document_id, idx) from recj), '[]'::jsonb))
    into v_res;
  return v_res;
end;
$function$;
revoke all on function public.fe_conciliacion(text, integer) from public, anon;
grant execute on function public.fe_conciliacion(text, integer) to authenticated;

-- ── 10. Resolver a mano «Para revisar» / «FE sin recepción» ──────────────────────────────
-- p_decision 'elegir' (con p_document_id e índice) o 'descartar' (con nota). Reemplaza la decisión vigente (queda con
-- quién y cuándo). → { resultado: 'elegida'|'descartada'|'ya_estaba', estado, diferencia }
create function public.fe_cruce_resolver(p_comprobante_id uuid, p_decision text, p_document_id uuid default null,
                                         p_indice integer default 0, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  v_rol   text := public._fe_rol_compras();
  v_c     record;
  v_el    text;
  v_clase text;
  v_doc   record;
  v_el_d  jsonb;
  v_clave text;
  v_total numeric;
  v_esp   numeric;
  v_marg  numeric;
  v_est   text;
  v_prev  record;
  v_nota  text := nullif(btrim(left(p_nota, 500)), '');
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager resuelven el cruce' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('elegir', 'descartar') then
    raise exception 'fe_cruce_resolver: decisión inválida' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-cruce:' || coalesce(p_comprobante_id::text, ''), 207));

  select c.* into v_c from public.fe_comprobantes c where c.id = p_comprobante_id;
  if not found then
    raise exception 'fe_cruce_resolver: no existe ese comprobante' using errcode = '22023';
  end if;
  select coalesce(case when k.clase = 'otro_local' then k.location_destino end, v_c.location_id), coalesce(k.clase, 'normal')
    into v_el, v_clase
    from (select 1) u left join public.fe_clasificaciones k on k.comprobante_id = v_c.id and k.vigente;
  if not public._fe_puede_local(v_el) or (v_el is null and v_rol = 'manager') then
    raise exception 'Ese comprobante no es de tu local' using errcode = '42501';
  end if;
  if v_c.tipo not in ('factura', 'tiquete', 'factura_compra') then
    raise exception 'fe_cruce_resolver: solo facturas (las notas se unen solas a su factura)' using errcode = '22023';
  end if;
  if v_clase in ('otra_empresa', 'personal') then
    raise exception 'fe_cruce_resolver: el comprobante está reclasificado fuera de este negocio' using errcode = '22023';
  end if;

  if p_decision = 'descartar' then
    if v_nota is null then
      raise exception 'Para descartar hace falta una nota (por qué no hay recepción)' using errcode = '22023';
    end if;
    v_est := 'descartada';
  else
    if p_document_id is null then
      raise exception 'fe_cruce_resolver: falta la recepción elegida' using errcode = '22023';
    end if;
    select d.* into v_doc from public.documents d where d.id = p_document_id;
    if not found or not (v_doc.estado = 'nuevo' or (v_doc.estado = 'procesado' and v_doc.linked_movement_id is not null)) then
      raise exception 'Esa recepción no está vigente en la Bandeja' using errcode = '22023';
    end if;
    v_el_d := case when jsonb_typeof(v_doc.raw_json -> 'documentos') = 'array' then v_doc.raw_json -> 'documentos' -> coalesce(p_indice, 0)
                   when coalesce(p_indice, 0) = 0 then coalesce(v_doc.raw_json, '{}'::jsonb) end;
    if v_el_d is null then
      raise exception 'fe_cruce_resolver: esa foto no tiene una factura en esa posición' using errcode = '22023';
    end if;
    if v_doc.linked_movement_id is not null and v_el is not null
       and (select m.location_id from public.cash_movements m where m.id = v_doc.linked_movement_id) is distinct from v_el then
      raise exception 'Esa recepción es de otro local' using errcode = '22023';
    end if;
    v_clave := nullif(btrim(coalesce(v_el_d ->> 'clave_fe', case when coalesce(p_indice, 0) = 0 then v_doc.clave_fe end, '')), '');
    if v_clave is not null and v_clave <> v_c.clave
       and exists (select 1 from public.fe_comprobantes x where x.clave = v_clave) then
      raise exception 'Esa recepción tiene la clave de otra factura electrónica que ya llegó' using errcode = '22023';
    end if;
    if exists (select 1 from public.fe_cruces x where x.vigente and x.decision = 'elegir' and x.document_id = p_document_id
                 and x.indice_documento = coalesce(p_indice, 0) and x.comprobante_id <> p_comprobante_id) then
      raise exception 'Esa recepción ya la eligieron para otra factura' using errcode = '22023';
    end if;
    v_total := public.fe_num(v_el_d ->> 'total');
    select coalesce(v_c.total_comprobante, 0)
           + coalesce(sum(case when n.tipo = 'nota_credito' then -coalesce(n.total_comprobante, 0) else coalesce(n.total_comprobante, 0) end), 0)
      into v_esp
      from public.fe_comprobantes n
     where n.ref_clave = v_c.clave and n.tipo in ('nota_credito', 'nota_debito') and n.estado_parseo = 'ok' and n.moneda = v_c.moneda
       and not exists (select 1 from public.fe_respuestas r where r.clave = n.clave and r.mensaje = 'rechazado')
       and not exists (select 1 from public.fe_clasificaciones k where k.comprobante_id = n.id and k.vigente and k.clase in ('otra_empresa', 'personal'));
    select greatest(abs(coalesce(v_c.total_comprobante, 0)) * coalesce(g.margen_pct, 1) / 100,
                    coalesce(g.margen_min, case when v_c.moneda = 'CRC' then 100 else 1 end))
      into v_marg
      from (select 1) u
      left join public.fe_emisor_proveedor ep on ep.cedula = v_c.emisor_cedula and ep.activo
      left join public.proveedor_compras_config g on g.supplier_id = ep.supplier_id and g.location_id = v_el;
    v_est := case when v_total is not null and abs(v_total - v_esp) <= v_marg then 'conciliada' else 'montos_distintos' end;
  end if;

  select x.* into v_prev from public.fe_cruces x where x.comprobante_id = p_comprobante_id and x.vigente for update;
  if found and v_prev.decision = p_decision and v_prev.document_id is not distinct from (case when p_decision = 'elegir' then p_document_id end)
     and v_prev.indice_documento = (case when p_decision = 'elegir' then coalesce(p_indice, 0) else 0 end)
     and v_prev.nota is not distinct from v_nota then
    return jsonb_build_object('resultado', 'ya_estaba', 'estado', v_prev.estado, 'diferencia', v_prev.diferencia);
  end if;
  if found then
    update public.fe_cruces x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now() where x.id = v_prev.id;
  end if;
  insert into public.fe_cruces (comprobante_id, location_id, document_id, indice_documento, metodo, decision, estado,
                                diferencia, nota, resuelto_por, resuelto_rol)
  values (p_comprobante_id, v_el, case when p_decision = 'elegir' then p_document_id end,
          case when p_decision = 'elegir' then coalesce(p_indice, 0) else 0 end, 'manual', p_decision, v_est,
          case when p_decision = 'elegir' and v_total is not null then v_total - v_esp end, v_nota, v_uid, v_rol);
  return jsonb_build_object('resultado', case when p_decision = 'elegir' then 'elegida' else 'descartada' end,
                            'estado', v_est, 'diferencia', case when p_decision = 'elegir' and v_total is not null then v_total - v_esp end);
end;
$function$;
revoke all on function public.fe_cruce_resolver(uuid, text, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.fe_cruce_resolver(uuid, text, uuid, integer, text) to authenticated;

-- Deshacer la decisión a mano: vuelve al cruce automático. → { resultado: 'deshecha'|'no_habia' }
create function public.fe_cruce_deshacer(p_comprobante_id uuid, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_prev record;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager resuelven el cruce' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-cruce:' || coalesce(p_comprobante_id::text, ''), 207));
  select x.* into v_prev from public.fe_cruces x where x.comprobante_id = p_comprobante_id and x.vigente for update;
  if not found then
    return jsonb_build_object('resultado', 'no_habia');
  end if;
  if not public._fe_puede_local(v_prev.location_id) or (v_prev.location_id is null and v_rol = 'manager') then
    raise exception 'Ese comprobante no es de tu local' using errcode = '42501';
  end if;
  update public.fe_cruces x
     set vigente = false, reemplazado_por = v_uid, reemplazado_en = now(),
         nota = coalesce(nullif(btrim(left(p_nota, 500)), ''), x.nota)
   where x.id = v_prev.id;
  return jsonb_build_object('resultado', 'deshecha');
end;
$function$;
revoke all on function public.fe_cruce_deshacer(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_cruce_deshacer(uuid, text) to authenticated;

-- ── 11. Reclasificar (owner y contador) ──────────────────────────────────────────────────
-- p_clase: otro_local (con p_destino) · otra_empresa · personal · normal (vuelve). → { resultado, location_id }
create function public.fe_reclasificar(p_comprobante_id uuid, p_clase text, p_destino text default null, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_c    record;
  v_prev record;
  v_dest text := case when p_clase = 'otro_local' then p_destino end;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Solo el owner y el contador reclasifican comprobantes' using errcode = '42501';
  end if;
  if p_clase is null or p_clase not in ('otro_local', 'otra_empresa', 'personal', 'normal') then
    raise exception 'fe_reclasificar: clase inválida' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-clase:' || coalesce(p_comprobante_id::text, ''), 207));
  select c.* into v_c from public.fe_comprobantes c where c.id = p_comprobante_id;
  if not found then
    raise exception 'fe_reclasificar: no existe ese comprobante' using errcode = '22023';
  end if;
  if p_clase = 'otro_local' then
    if v_dest is null or not exists (select 1 from public.locations l where l.id = v_dest) then
      raise exception 'fe_reclasificar: falta el local de destino (o no existe)' using errcode = '22023';
    end if;
    if v_dest is not distinct from v_c.location_id then
      raise exception 'fe_reclasificar: ese ya es su local (para volver, «normal»)' using errcode = '22023';
    end if;
  end if;
  select k.* into v_prev from public.fe_clasificaciones k where k.comprobante_id = p_comprobante_id and k.vigente for update;
  if (not found and p_clase = 'normal')
     or (found and v_prev.clase = p_clase and v_prev.location_destino is not distinct from v_dest) then
    return jsonb_build_object('resultado', 'ya_estaba', 'location_id', coalesce(v_dest, v_prev.location_destino, v_c.location_id));
  end if;
  if found then
    update public.fe_clasificaciones k set vigente = false, reemplazada_por = v_uid, reemplazada_en = now() where k.id = v_prev.id;
  end if;
  insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, location_destino, nota, por, rol)
  values (p_comprobante_id, p_clase, v_c.location_id, v_dest, nullif(btrim(left(p_nota, 500)), ''), v_uid, v_rol);
  return jsonb_build_object('resultado', p_clase, 'location_id', coalesce(v_dest, v_c.location_id));
end;
$function$;
revoke all on function public.fe_reclasificar(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.fe_reclasificar(uuid, text, text, text) to authenticated;

-- ── 12. Pago que agrupa varias facturas: confirmar / deshacer ────────────────────────────
-- Valida en la base: el pago existe, no está rechazado y es de un local tuyo; cada factura es del mismo local, de un
-- emisor vinculado al proveedor del pago, sin otro grupo ni pago por su foto, y la SUMA (factura − NC + ND) calza con
-- el pago dentro del margen. NO toca el pago. → { resultado: 'confirmado', n, suma, diferencia }
create function public.fe_pago_grupo_confirmar(p_movimiento uuid, p_comprobantes uuid[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  v_rol   text := public._fe_rol_compras();
  v_m     record;
  v_ids   uuid[];
  v_n     integer;
  v_ok    integer;
  v_mon   text;
  v_suma  numeric;
  v_pago  numeric;
  v_marg  numeric;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager confirman pagos agrupados' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-pago:' || coalesce(p_movimiento::text, ''), 207));
  select m.* into v_m from public.cash_movements m where m.id = p_movimiento;
  if not found then
    raise exception 'fe_pago_grupo_confirmar: no existe ese pago' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_m.location_id) then
    raise exception 'Ese pago no es de tu local' using errcode = '42501';
  end if;
  if v_m.status = 'rechazado' or v_m.supplier_id is null then
    raise exception 'fe_pago_grupo_confirmar: el pago está rechazado o no tiene proveedor' using errcode = '22023';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_comprobantes) x where x is not null;
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n < 2 or v_n > 20 then
    raise exception 'fe_pago_grupo_confirmar: un pago agrupado son de 2 a 20 facturas' using errcode = '22023';
  end if;
  if exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = p_movimiento) then
    raise exception 'Ese pago ya tiene sus facturas confirmadas (deshacelo primero)' using errcode = '22023';
  end if;

  with x as (
    select c.id, c.moneda,
           coalesce(c.total_comprobante, 0)
           + coalesce((select sum(case when n.tipo = 'nota_credito' then -coalesce(n.total_comprobante, 0) else coalesce(n.total_comprobante, 0) end)
                         from public.fe_comprobantes n
                        where n.ref_clave = c.clave and n.tipo in ('nota_credito', 'nota_debito') and n.estado_parseo = 'ok'
                          and n.moneda = c.moneda
                          and not exists (select 1 from public.fe_respuestas r where r.clave = n.clave and r.mensaje = 'rechazado')
                          and not exists (select 1 from public.fe_clasificaciones k where k.comprobante_id = n.id and k.vigente
                                            and k.clase in ('otra_empresa', 'personal'))), 0) as esperado
      from public.fe_comprobantes c
      left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
      join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo and ep.supplier_id = v_m.supplier_id
     where c.id = any (v_ids)
       and c.tipo in ('factura', 'tiquete', 'factura_compra') and c.estado_parseo = 'ok'
       and coalesce(k.clase, 'normal') in ('normal', 'otro_local')
       and coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) = v_m.location_id
       and not exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado')
       and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = c.id)
  )
  select count(*), min(moneda), sum(esperado), count(distinct moneda) into v_ok, v_mon, v_suma, v_n from x;
  if v_ok <> coalesce(array_length(v_ids, 1), 0) then
    raise exception 'Alguna factura no es de ese proveedor y local, ya está en otro pago, o no cuenta (rechazada, reclasificada o para revisar)'
      using errcode = '22023';
  end if;
  if v_n <> 1 then
    raise exception 'fe_pago_grupo_confirmar: las facturas tienen que ser de una sola moneda' using errcode = '22023';
  end if;
  -- (verificador 30-nov) ninguna de esas facturas puede tener YA su pago por la foto de la Bandeja (pago_via =
  -- 'recepcion'): lo dice el mismo cruce que ve la pantalla (fe_conciliacion, del local del pago), no solo la pantalla
  -- LÍMITE: fe_conciliacion mira solo los últimos 400 días; una factura emitida antes se saltea esta guarda (las de arriba
  -- —proveedor, local, sin otro grupo— y la suma se revisan igual). Documentado en el PASE-207 §1.
  if exists (select 1 from jsonb_array_elements(public.fe_conciliacion(v_m.location_id, 400) -> 'comprobantes') c
              where (c ->> 'id')::uuid = any (v_ids) and c ->> 'pago_via' = 'recepcion') then
    raise exception 'Alguna factura ya tiene su pago (por su foto de la Bandeja): no se puede agrupar en otro' using errcode = '22023';
  end if;
  v_pago := case when v_mon = 'CRC' then v_m.amount_crc when v_mon = 'USD' then v_m.amount_usd end;
  select greatest(abs(v_suma) * coalesce(g.margen_pct, 1) / 100, coalesce(g.margen_min, case when v_mon = 'CRC' then 100 else 1 end))
    into v_marg
    from (select 1) u left join public.proveedor_compras_config g on g.supplier_id = v_m.supplier_id and g.location_id = v_m.location_id;
  if v_pago is null or abs(abs(v_pago) - v_suma) > v_marg then
    raise exception 'La suma de las facturas no calza con el pago (diferencia mayor que el margen)' using errcode = '22023';
  end if;
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol)
  select p_movimiento, x, v_m.location_id, v_uid, v_rol from unnest(v_ids) x;
  return jsonb_build_object('resultado', 'confirmado', 'n', array_length(v_ids, 1), 'suma', v_suma, 'diferencia', abs(v_pago) - v_suma);
end;
$function$;
revoke all on function public.fe_pago_grupo_confirmar(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.fe_pago_grupo_confirmar(uuid, uuid[]) to authenticated;

create function public.fe_pago_grupo_deshacer(p_movimiento uuid, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_loc text;
  v_n   integer;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager deshacen pagos agrupados' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-pago:' || coalesce(p_movimiento::text, ''), 207));
  select min(g.location_id) into v_loc from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = p_movimiento;
  if v_loc is null then
    return jsonb_build_object('resultado', 'no_habia');
  end if;
  if not public._fe_puede_local(v_loc) then
    raise exception 'Ese pago no es de tu local' using errcode = '42501';
  end if;
  update public.fe_pago_grupos g
     set vigente = false, deshecho_por = v_uid, deshecho_en = now(), nota = nullif(btrim(left(p_nota, 500)), '')
   where g.vigente and g.cash_movement_id = p_movimiento;
  get diagnostics v_n = row_count;
  return jsonb_build_object('resultado', 'deshecho', 'n', v_n);
end;
$function$;
revoke all on function public.fe_pago_grupo_deshacer(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_pago_grupo_deshacer(uuid, text) to authenticated;
