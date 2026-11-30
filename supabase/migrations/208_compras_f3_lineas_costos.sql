-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 208 · Compras F3-mín: línea del proveedor → producto o cuenta, ledger y costo         ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- SPEC docs/inventario/SPEC-compras-stock-costos.md §6 (F3), §6.7 (línea → cuenta del P&L), §11 fila 4 (F3-mín), §2
-- (D-CSC-5: un solo ledger que solo inserta), §12.1 (sin IVA · promedio de 90 días con el último al lado · el manager ve
-- costos de SU local), §12.2 P1 (un solo plan de cuentas: cada cuenta se mapea a `finance_accounts`) y §7.4 (marca «sin
-- precio», 30-nov). Entra a prod por merge → Branching, SOLO con la firma del dueño sobre el SHA del PR
-- (docs/pases/PASE-208-compras-f3.md).
--
-- Principio 1 de la spec: NO escribe `documents`, `cash_movements`, las tablas de F1 (`fe_*` de 199/201/203) ni las de F2
-- (207). Solo las LEE. El módulo de inventario viejo (`ingredients`, `inventory_movements`, `supplier_item_map`) no se
-- toca. Nada de F4 (conteo) ni de F5 (recetas): `inv_movimientos` acepta SOLO `compra` y `nc`.
--
-- Agrega (no reemplaza ninguna función existente, R13):
--   1. `pl_cuentas`          plan chico del P&L gerencial; cada cuenta → una de `finance_accounts` (P1). Owner y contador.
--   2. `inv_productos`       catálogo de lo que se COMPRA, por local (dependencia de §11: se adelanta de F4a). Nombre +
--                            unidad (lista cerrada) + área + categoría + cuenta: sin unidad o sin cuenta no se crea; no
--                            se borra (pasa a inactivo).
--   3. `inv_linea_producto`  lo aprendido: proveedor + llave de §6.1 → producto con factor de conversión.
--   4. `fe_linea_cuenta`     lo aprendido: proveedor + llave → cuenta (servicio o gasto sin producto, §6.7).
--   5. `inv_foto_lineas`     decisión de una persona sobre una línea leída de foto (§6.4: siempre la confirma alguien).
--   6. `inv_movimientos`     el ledger (D-CSC-5): solo inserta, `idem_key` única, una sola línea de origen vigente;
--                            un cambio es «reemplazado», nunca un update de cantidades ni un delete (lo frena un disparador).
--   7. `inv_avisos_vistos`   «Visto» de un aviso de suba o baja de precio.
--   8. Funciones (SECURITY DEFINER, search_path fijo, el rol se mira adentro → 42501; roles de la 207):
--        lectura:   `inv_cola(local)` · `inv_costos(local)` · `inv_avisos_precio(local, umbral)`
--        escritura: `inv_producto_crear` · `inv_producto_activo` · `inv_producto_costo_manual` (owner y contador) ·
--                   `inv_linea_resolver` · `inv_compras_sincronizar` · `inv_foto_confirmar` · `inv_movimiento_confirmar` ·
--                   `inv_aviso_visto` · `inv_movimiento_descartar` (owner y contador)
-- Interacción con `documents` (la única con Caja/Bandeja): `inv_movimientos.document_id` y `inv_foto_lineas.document_id`
-- apuntan a la foto. NO la escriben; si Caja la borra (delete_movement_cascade, fase 8), la línea de foto se va (cascade)
-- y el movimiento queda con document_id null y estado «sin_documento» (el disparador lo permite SOLO hacia null). Borrar en
-- Caja nunca se traba por inventario.
-- Permisos: owner y contador, todos los locales; manager, los suyos (también ve costos de su local, §12.1 respuesta 8).
-- Cajero, salonero, el resto y anon: nada. Vuelta atrás: scripts/sql/208_rollback.sql. Pruebas: scripts/sql/208_pruebas.sql.

-- ── 0. Guarda: necesita la 207 y no puede correr dos veces ───────────────────────────────
do $guarda208$
declare
  o text;
begin
  foreach o in array array['public.fe_comprobantes', 'public.fe_lineas', 'public.fe_comprobantes_pl', 'public.fe_cruces',
                           'public.finance_accounts', 'public.locations', 'public.documents'] loop
    if to_regclass(o) is null then
      raise exception '208: falta % (migraciones 006/091/199/207)', o;
    end if;
  end loop;
  if to_regprocedure('public._fe_rol_compras()') is null or to_regprocedure('public._fe_puede_local(text)') is null
     or to_regprocedure('public.fe_conciliacion(text,integer)') is null or to_regprocedure('public.fe_receptores_sello()') is null then
    raise exception '208: faltan _fe_rol_compras / _fe_puede_local / fe_conciliacion (207) o fe_receptores_sello (199)';
  end if;
  foreach o in array array['public.pl_cuentas', 'public.inv_productos', 'public.inv_linea_producto', 'public.fe_linea_cuenta',
                           'public.inv_foto_lineas', 'public.inv_movimientos', 'public.inv_avisos_vistos'] loop
    if to_regclass(o) is not null then
      raise exception '208: % ya existe: se para sin tocar nada', o;
    end if;
  end loop;
  foreach o in array array['public._inv_norm(text)', 'public._inv_llave(text,text,text,text)',
                           'public._inv_unidad(text,text)', 'public._inv_movimientos_solo_estado()',
                           'public.inv_producto_crear(text,text,text,text,text,text)', 'public.inv_producto_activo(uuid,boolean)',
                           'public.inv_producto_costo_manual(uuid,numeric)',
                           'public.inv_linea_resolver(text,text,text,text,text,text,text,uuid,numeric,text)',
                           'public.inv_compras_sincronizar(text)',
                           'public.inv_foto_confirmar(uuid,integer,integer,text,uuid,numeric,numeric,numeric,text,numeric)',
                           'public.inv_movimiento_confirmar(uuid)', 'public.inv_movimiento_descartar(uuid)', 'public.inv_aviso_visto(uuid)',
                           'public.inv_cola(text)', 'public.inv_costos(text)', 'public.inv_avisos_precio(text,numeric)'] loop
    if to_regprocedure(o) is not null then
      raise exception '208: % ya existe: se para sin tocar nada', o;
    end if;
  end loop;
end
$guarda208$;

-- ── 1. Plan de cuentas del P&L gerencial (§6.6, P1) ──────────────────────────────────────
create table public.pl_cuentas (
  id                 text        primary key check (id ~ '^[a-z][a-z0-9_]{1,39}$'),
  nombre             text        not null check (length(btrim(nombre)) between 2 and 80),
  tipo               text        not null check (tipo in ('costo_ventas', 'gasto_operativo')),
  finance_account_id text        references public.finance_accounts (id),   -- null = mapeo pendiente (lo valida el contador)
  activo             boolean     not null default true,
  orden              integer     not null default 100,
  actualizado_en     timestamptz not null default now(),
  actualizado_por    uuid        default auth.uid()
);
comment on table public.pl_cuentas is
  'Mig 208. Cuentas del P&L gerencial (spec §6.6, P1): cada una se mapea a una de finance_accounts (un solo plan). Arranca con la lista base de P1 (provisoria hasta que el contador valide su catálogo, §12.3). La editan owner y contador; no se borra (activo = false).';
create trigger trg_pl_cuentas_sello before insert or update on public.pl_cuentas
  for each row execute function public.fe_receptores_sello();

-- Lista base de P1 (Alimentos y Bebidas = costo de ventas; Descartables, Limpieza, Mantenimiento y Servicios = gasto
-- operativo). Bebidas se abre como las categorías de §15. El mapeo sale solo si la cuenta existe en finance_accounts.
insert into public.pl_cuentas (id, nombre, tipo, finance_account_id, orden)
select v.id, v.nombre, v.tipo, (select f.id from public.finance_accounts f where f.id = v.fa), v.orden
  from (values ('alimentos', 'Alimentos', 'costo_ventas', 'a5200', 10),
               ('bebidas_sin_alcohol', 'Bebidas sin alcohol', 'costo_ventas', 'a5321', 20),
               ('licores', 'Licores', 'costo_ventas', 'a5330', 30),
               ('cervezas', 'Cervezas', 'costo_ventas', 'a5340', 40),
               ('vinos', 'Vinos', 'costo_ventas', 'a5350', 50),
               ('descartables', 'Descartables', 'gasto_operativo', 'a7121', 60),
               ('limpieza', 'Limpieza', 'gasto_operativo', 'a7130', 70),
               ('mantenimiento', 'Mantenimiento', 'gasto_operativo', 'repairs_and_maintenance', 80),
               ('servicios', 'Servicios', 'gasto_operativo', null, 90)) v(id, nombre, tipo, fa, orden);

-- ── 2. Catálogo de lo que se compra, por local ──────────────────────────────────────────
create table public.inv_productos (
  id               uuid        primary key default gen_random_uuid(),
  location_id      text        not null references public.locations (id),
  nombre           text        not null check (length(btrim(nombre)) between 2 and 120),
  unidad           text        not null check (unidad in ('g', 'ud', 'botella', 'paquete', 'litro', 'galon', 'cubeta', 'orden')),
  area             text        not null check (area in ('barra', 'cocina', 'sushi', 'salon', 'general')),
  categoria        text        not null check (categoria in ('alimentos', 'licores', 'cervezas', 'vinos', 'bebidas_sin_alcohol', 'insumos')),
  cuenta_pl        text        not null references public.pl_cuentas (id),
  activo           boolean     not null default true,
  costo_manual     numeric     check (costo_manual is null or costo_manual > 0),   -- ₡ sin IVA por unidad del producto
  costo_manual_por uuid,
  costo_manual_en  timestamptz,
  id_piloto        text,
  creado_por       uuid        not null,
  creado_rol       text        not null,
  creado_en        timestamptz not null default now(),
  actualizado_en   timestamptz not null default now()
);
create unique index inv_productos_nombre_uq on public.inv_productos (location_id, lower(btrim(nombre)));
comment on table public.inv_productos is
  'Mig 208. Catálogo de lo que se compra, por local (spec §6.7 y §11: la migración del catálogo se adelanta a F3-mín). Sin unidad o sin cuenta no se crea; no se borra: pasa a inactivo. costo_manual: costo cargado a mano (₡ sin IVA por unidad) cuando no hay compra (§7.4). Lo escriben SOLO las funciones inv_producto_*.';

-- ── 3 y 4. Lo aprendido: proveedor + llave → producto (con factor) o → cuenta ────────────
-- proveedor = cédula del emisor de la FE. llave (§6.1) = código comercial + unidad; sin código: CABYS + detalle
-- normalizado + unidad (ver _inv_llave). Una regla nueva deja la anterior vigente = false (registro, no edición).
create table public.inv_linea_producto (
  id               uuid        primary key default gen_random_uuid(),
  location_id      text        not null references public.locations (id),
  proveedor        text        not null check (length(proveedor) between 1 and 60),
  llave            text        not null,
  codigo_comercial text,
  cabys            text,
  detalle_norm     text,
  unidad           text        not null,
  producto_id      uuid        not null references public.inv_productos (id),
  factor           numeric     not null check (factor > 0 and factor <= 100000),
  creado_por       uuid        not null,
  creado_rol       text        not null,
  creado_en        timestamptz not null default now(),
  vigente          boolean     not null default true,
  reemplazado_por  uuid,
  reemplazado_en   timestamptz,
  constraint inv_linea_producto_reemplazo_chk check (vigente = (reemplazado_en is null))
);
create unique index inv_linea_producto_vigente_uq on public.inv_linea_producto (location_id, proveedor, llave) where vigente;
comment on table public.inv_linea_producto is
  'Mig 208. Línea del proveedor → producto del catálogo con factor de conversión (spec §6.1). Aprendida por proveedor + llave; una decisión resuelve todas las líneas iguales, también las pasadas. La escribe SOLO inv_linea_resolver.';

create table public.fe_linea_cuenta (
  id               uuid        primary key default gen_random_uuid(),
  location_id      text        not null references public.locations (id),
  proveedor        text        not null check (length(proveedor) between 1 and 60),
  llave            text        not null,
  codigo_comercial text,
  cabys            text,
  detalle_norm     text,
  unidad           text        not null,
  cuenta_pl        text        not null references public.pl_cuentas (id),
  creado_por       uuid        not null,
  creado_rol       text        not null,
  creado_en        timestamptz not null default now(),
  vigente          boolean     not null default true,
  reemplazado_por  uuid,
  reemplazado_en   timestamptz,
  constraint fe_linea_cuenta_reemplazo_chk check (vigente = (reemplazado_en is null))
);
create unique index fe_linea_cuenta_vigente_uq on public.fe_linea_cuenta (location_id, proveedor, llave) where vigente;
comment on table public.fe_linea_cuenta is
  'Mig 208. Línea de FE sin producto (servicio o gasto) → cuenta del P&L (spec §6.7), aprendida por la misma llave de §6.1. Una llave tiene a lo sumo UNA regla vigente entre esta tabla e inv_linea_producto. La escribe SOLO inv_linea_resolver.';

-- ── 5. Líneas leídas de foto, confirmadas por una persona (§6.4) ─────────────────────────
create table public.inv_foto_lineas (
  id              uuid        primary key default gen_random_uuid(),
  location_id     text        not null references public.locations (id),
  document_id     uuid        not null references public.documents (id) on delete cascade,
  indice          integer     not null check (indice between 0 and 20),
  item            integer     not null check (item between 0 and 500),
  destino         text        not null check (destino in ('producto', 'cuenta')),
  producto_id     uuid        references public.inv_productos (id),
  factor          numeric     check (factor is null or (factor > 0 and factor <= 100000)),
  cantidad        numeric     check (cantidad is null or cantidad > 0),          -- en la unidad de la foto
  costo_unitario  numeric     check (costo_unitario is null or costo_unitario > 0), -- sin IVA, por unidad de la foto
  cuenta_pl       text        references public.pl_cuentas (id),
  movimiento_id   uuid,
  por             uuid        not null,
  rol             text        not null,
  en              timestamptz not null default now(),
  constraint inv_foto_lineas_destino_chk check (
    (destino = 'producto' and producto_id is not null and factor is not null and cantidad is not null and costo_unitario is not null
     and cuenta_pl is null)
    or (destino = 'cuenta' and producto_id is null and cuenta_pl is not null))
);
create unique index inv_foto_lineas_uq on public.inv_foto_lineas (document_id, indice, item);
comment on table public.inv_foto_lineas is
  'Mig 208. Decisión de una persona sobre una línea leída de la foto (proveedor sin FE o FE que nunca llegó, spec §6.4): la lectura de una foto no es exacta, así que nunca cuenta sola. Si después llega la FE de esa compra, el movimiento de foto queda «reemplazado». La escribe SOLO inv_foto_confirmar.';

-- ── 6. El ledger (D-CSC-5) ───────────────────────────────────────────────────────────────
create table public.inv_movimientos (
  id                 uuid        primary key default gen_random_uuid(),
  location_id        text        not null references public.locations (id),
  tipo               text        not null check (tipo in ('compra', 'nc')),   -- F3-mín: solo estos dos (F4/F5 agregan)
  producto_id        uuid        not null references public.inv_productos (id),
  cantidad           numeric     not null check (cantidad <> 0),             -- en la unidad del producto; negativa en NC
  costo_unitario     numeric     not null check (costo_unitario > 0),        -- sin IVA, moneda de la factura, por unidad del producto
  impuesto_unitario  numeric     not null default 0 check (impuesto_unitario >= 0),
  moneda             text        not null check (moneda ~ '^[A-Z]{3}$'),
  tipo_cambio        numeric     not null check (tipo_cambio > 0),
  costo_crc          numeric     generated always as (round(costo_unitario * tipo_cambio, 6)) stored,
  fecha              date        not null,                                   -- emisión (FE) o recepción (foto), hora CR
  recibido_en        timestamptz,                                            -- B1: hora de recepción (F4 la usa)
  proveedor          text        not null,
  proveedor_nombre   text,
  origen             text        not null check (origen in ('fe', 'foto')),
  origen_linea       text        not null,                                   -- 'fe:<clave>:<línea>' o 'foto:<doc>:<i>:<item>'
  idem_key           text        not null unique,
  fe_comprobante_id  uuid        references public.fe_comprobantes (id),
  fe_numero_linea    integer,
  document_id        uuid        references public.documents (id) on delete set null,   -- ver _inv_movimientos_solo_estado
  regla_id           uuid,                                                   -- inv_linea_producto o inv_foto_lineas
  factor_usado       numeric     not null check (factor_usado > 0),
  cantidad_original  numeric     not null,
  unidad_original    text,
  -- sin_documento: la foto de la Bandeja se borró en Caja (delete_movement_cascade); no cuenta hasta que decidan owner o contador
  estado             text        not null default 'vigente' check (estado in ('vigente', 'reemplazado', 'a_confirmar', 'sin_documento')),
  motivo_estado      text,
  estado_por         uuid,
  estado_en          timestamptz,
  creado_por         uuid,
  creado_en          timestamptz not null default now(),
  constraint inv_movimientos_signo_chk check ((tipo = 'compra') = (cantidad > 0)),
  constraint inv_movimientos_origen_chk check ((origen = 'fe') = (fe_comprobante_id is not null))
);
-- una línea de origen nunca suma dos veces: a lo sumo un movimiento no reemplazado por línea
create unique index inv_movimientos_origen_uq on public.inv_movimientos (origen_linea) where estado <> 'reemplazado';
create index inv_movimientos_prod_idx on public.inv_movimientos (producto_id, fecha) where estado = 'vigente';
create index inv_movimientos_local_idx on public.inv_movimientos (location_id, fecha);
comment on table public.inv_movimientos is
  'Mig 208. Ledger único de stock (D-CSC-5): solo inserta, idem_key única, una línea de origen vigente a la vez. Una corrección es «reemplazado» (o un movimiento nuevo), nunca un update de cantidades ni un delete (lo frena _inv_movimientos_solo_estado). F3-mín: solo compra y nc. Lo escriben SOLO las funciones inv_*.';

create function public._inv_movimientos_solo_estado()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'inv_movimientos: solo inserta (un movimiento no se borra; se marca reemplazado)' using errcode = '42501';
  end if;
  -- Borrar en Caja NUNCA se traba por inventario: cuando delete_movement_cascade borra la foto (fase 8), la FK
  -- (on delete set null) deja document_id en null. Es el ÚNICO cambio fuera del estado que se acepta, y solo hacia null;
  -- en el mismo momento el movimiento (si contaba) pasa a «sin_documento»: sale del costo y va a la cola para que
  -- owner o contador decidan (mantener o descartar).
  if old.document_id is not null and new.document_id is null
     and (to_jsonb(new) - array['estado', 'motivo_estado', 'estado_por', 'estado_en', 'costo_crc', 'document_id'])
         = (to_jsonb(old) - array['estado', 'motivo_estado', 'estado_por', 'estado_en', 'costo_crc', 'document_id']) then
    if old.estado <> 'reemplazado' then
      new.estado := 'sin_documento';
      new.motivo_estado := 'la foto de la Bandeja se borró en Caja: decidir si se mantiene';
      new.estado_por := auth.uid();
      new.estado_en := now();
    end if;
    return new;
  end if;
  -- (costo_crc es generada: en un BEFORE viene vacía en NEW; sale de costo_unitario y tipo_cambio, que sí se comparan)
  if (to_jsonb(new) - array['estado', 'motivo_estado', 'estado_por', 'estado_en', 'costo_crc'])
     is distinct from (to_jsonb(old) - array['estado', 'motivo_estado', 'estado_por', 'estado_en', 'costo_crc']) then
    raise exception 'inv_movimientos: solo cambia el estado (cantidades, costos y origen no se editan)' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function public._inv_movimientos_solo_estado() from public, anon, authenticated;
create trigger trg_inv_movimientos_solo_estado before update or delete on public.inv_movimientos
  for each row execute function public._inv_movimientos_solo_estado();
create trigger trg_inv_movimientos_sin_truncate before truncate on public.inv_movimientos
  for each statement execute function public._inv_movimientos_solo_estado();

-- ── 7. «Visto» de un aviso de precio ─────────────────────────────────────────────────────
create table public.inv_avisos_vistos (
  movimiento_id uuid        primary key references public.inv_movimientos (id),
  location_id   text        not null references public.locations (id),
  por           uuid        not null,
  rol           text        not null,
  en            timestamptz not null default now()
);
comment on table public.inv_avisos_vistos is 'Mig 208. «Visto» de un aviso de suba o baja de precio (spec §6.3). La escribe SOLO inv_aviso_visto.';

-- ── RLS ──────────────────────────────────────────────────────────────────────────────────
alter table public.pl_cuentas         enable row level security;
alter table public.inv_productos      enable row level security;
alter table public.inv_linea_producto enable row level security;
alter table public.fe_linea_cuenta    enable row level security;
alter table public.inv_foto_lineas    enable row level security;
alter table public.inv_movimientos    enable row level security;
alter table public.inv_avisos_vistos  enable row level security;

create policy pl_cuentas_leer on public.pl_cuentas
  for select to authenticated using ((select public.get_my_role()) in ('owner', 'contador', 'manager'));
create policy pl_cuentas_alta on public.pl_cuentas
  for insert to authenticated with check ((select public.get_my_role()) in ('owner', 'contador'));
create policy pl_cuentas_cambio on public.pl_cuentas
  for update to authenticated using ((select public.get_my_role()) in ('owner', 'contador'))
  with check ((select public.get_my_role()) in ('owner', 'contador'));

create policy inv_productos_leer on public.inv_productos
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
create policy inv_linea_producto_leer on public.inv_linea_producto
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
create policy fe_linea_cuenta_leer on public.fe_linea_cuenta
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
create policy inv_foto_lineas_leer on public.inv_foto_lineas
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
create policy inv_movimientos_leer on public.inv_movimientos
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
create policy inv_avisos_vistos_leer on public.inv_avisos_vistos
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));

revoke all on table public.pl_cuentas, public.inv_productos, public.inv_linea_producto, public.fe_linea_cuenta,
                    public.inv_foto_lineas, public.inv_movimientos, public.inv_avisos_vistos from public, anon, authenticated;
grant select on table public.pl_cuentas, public.inv_productos, public.inv_linea_producto, public.fe_linea_cuenta,
                      public.inv_foto_lineas, public.inv_movimientos, public.inv_avisos_vistos to authenticated;
-- owner y contador editan el plan de cuentas directo (quién y cuándo lo pone el disparador de sello)
grant insert (id, nombre, tipo, finance_account_id, activo, orden),
      update (nombre, tipo, finance_account_id, activo, orden) on table public.pl_cuentas to authenticated;

-- ── 8. Utilidades ────────────────────────────────────────────────────────────────────────
-- detalle normalizado (§6.1): sin acentos, minúsculas, espacios simples
create function public._inv_norm(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $function$
  select nullif(btrim(regexp_replace(translate(lower(coalesce(p, '')), 'áéíóúüñàèìòùâêîôûäëïö', 'aeiouunaeiouaeiouaeio'), '\s+', ' ', 'g')), '');
$function$;
revoke all on function public._inv_norm(text) from public, anon;
grant execute on function public._inv_norm(text) to authenticated;

-- la unidad de la línea: la comercial (la del proveedor: «caja») y, si no viene, la de medida del XML
create function public._inv_unidad(p_unidad text, p_unidad_comercial text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $function$
  select coalesce(public._inv_norm(p_unidad_comercial), public._inv_norm(p_unidad), 's/u');
$function$;
revoke all on function public._inv_unidad(text, text) from public, anon;
grant execute on function public._inv_unidad(text, text) to authenticated;

-- llave de §6.1: con código comercial, código + unidad; sin código, CABYS + detalle normalizado + unidad
create function public._inv_llave(p_codigo text, p_cabys text, p_detalle text, p_unidad text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $function$
  select case when nullif(btrim(coalesce(p_codigo, '')), '') is not null
              then 'c|' || btrim(p_codigo) || '|' || coalesce(p_unidad, 's/u')
              else 'd|' || coalesce(nullif(btrim(coalesce(p_cabys, '')), ''), '-') || '|' || coalesce(public._inv_norm(p_detalle), '-')
                   || '|' || coalesce(p_unidad, 's/u') end;
$function$;
revoke all on function public._inv_llave(text, text, text, text) from public, anon;
grant execute on function public._inv_llave(text, text, text, text) to authenticated;

-- ── 9. Catálogo: crear, activar/desactivar, costo a mano ─────────────────────────────────
create function public.inv_producto_crear(p_local text, p_nombre text, p_unidad text, p_area text, p_categoria text, p_cuenta text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol    text := public._fe_rol_compras();
  v_nombre text := nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
  v_id     uuid;
begin
  if v_rol is null or not public._fe_puede_local(p_local) then
    raise exception 'Solo owner, contador y el manager de ese local crean productos' using errcode = '42501';
  end if;
  if not exists (select 1 from public.locations l where l.id = p_local) then
    raise exception 'inv_producto_crear: no existe ese local' using errcode = '22023';
  end if;
  if v_nombre is null or length(v_nombre) < 2 then
    raise exception 'Falta el nombre del producto' using errcode = '22023';
  end if;
  if p_unidad is null or p_unidad not in ('g', 'ud', 'botella', 'paquete', 'litro', 'galon', 'cubeta', 'orden') then
    raise exception 'Sin unidad (de la lista) no se crea el producto' using errcode = '22023';
  end if;
  if p_area is null or p_area not in ('barra', 'cocina', 'sushi', 'salon', 'general') then
    raise exception 'Falta el área del producto' using errcode = '22023';
  end if;
  if p_categoria is null or p_categoria not in ('alimentos', 'licores', 'cervezas', 'vinos', 'bebidas_sin_alcohol', 'insumos') then
    raise exception 'Falta la categoría del producto' using errcode = '22023';
  end if;
  if p_cuenta is null or not exists (select 1 from public.pl_cuentas c where c.id = p_cuenta and c.activo) then
    raise exception 'Sin cuenta (de la lista) no se crea el producto' using errcode = '22023';
  end if;
  if exists (select 1 from public.inv_productos p where p.location_id = p_local and lower(btrim(p.nombre)) = lower(v_nombre)) then
    raise exception 'Ya hay un producto con ese nombre en este local' using errcode = '22023';
  end if;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  values (p_local, v_nombre, p_unidad, p_area, p_categoria, p_cuenta, auth.uid(), v_rol)
  returning id into v_id;
  return jsonb_build_object('resultado', 'creado', 'id', v_id);
end;
$function$;
revoke all on function public.inv_producto_crear(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.inv_producto_crear(text, text, text, text, text, text) to authenticated;

create function public.inv_producto_activo(p_id uuid, p_activo boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_loc text;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Solo owner, contador y el manager de ese local cambian el catálogo' using errcode = '42501';
  end if;
  select p.location_id into v_loc from public.inv_productos p where p.id = p_id;
  if v_loc is null then
    raise exception 'inv_producto_activo: no existe ese producto' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_loc) then
    raise exception 'Solo owner, contador y el manager de ese local cambian el catálogo' using errcode = '42501';
  end if;
  if p_activo is null then
    raise exception 'inv_producto_activo: falta activo' using errcode = '22023';
  end if;
  update public.inv_productos p set activo = p_activo, actualizado_en = now() where p.id = p_id;
  return jsonb_build_object('resultado', case when p_activo then 'activo' else 'inactivo' end);
end;
$function$;
revoke all on function public.inv_producto_activo(uuid, boolean) from public, anon, authenticated;
grant execute on function public.inv_producto_activo(uuid, boolean) to authenticated;

-- costo a mano (₡ sin IVA por unidad del producto): owner y contador (§7.8: el manager no carga costos). null lo quita.
create function public.inv_producto_costo_manual(p_id uuid, p_costo numeric)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Solo el owner y el contador cargan costos a mano' using errcode = '42501';
  end if;
  if not exists (select 1 from public.inv_productos p where p.id = p_id) then
    raise exception 'inv_producto_costo_manual: no existe ese producto' using errcode = '22023';
  end if;
  if p_costo is not null and not (p_costo > 0 and p_costo < 100000000) then
    raise exception 'El costo tiene que ser mayor que cero (para quitarlo, dejalo vacío)' using errcode = '22023';
  end if;
  update public.inv_productos p
     set costo_manual = round(p_costo, 6), costo_manual_por = auth.uid(), costo_manual_en = now(), actualizado_en = now()
   where p.id = p_id;
  return jsonb_build_object('resultado', case when p_costo is null then 'quitado' else 'guardado' end);
end;
$function$;
revoke all on function public.inv_producto_costo_manual(uuid, numeric) from public, anon, authenticated;
grant execute on function public.inv_producto_costo_manual(uuid, numeric) to authenticated;

-- ── 10. Aplicar lo aprendido al ledger (idempotente) ─────────────────────────────────────
-- Para cada local visible: toda línea de FE que cuenta (fe_comprobantes_pl: sin «personal» ni «otra empresa», sin
-- rechazadas, con el local efectivo) y tiene regla de producto vigente → UN movimiento compra/nc (idem_key = línea +
-- regla). Lo que ya no corresponde (regla cambiada, comprobante reclasificado o rechazado) queda «reemplazado».
-- Guarda del factor (§6.1): si el costo resultante se aleja más de 3× del último costo del producto → «a_confirmar»
-- (no cuenta hasta que una persona lo confirme). Foto ↔ FE (§6.4): si la recepción de la foto quedó cruzada (F2) con
-- su FE, el movimiento de foto queda «reemplazado» y manda el de la FE.
-- → { insertados, reemplazados, a_confirmar, revividos }
create function public.inv_compras_sincronizar(p_local text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_loc  text;
  r      record;
  v_cant numeric;
  v_cost numeric;
  v_crc  numeric;
  v_ult  numeric;
  v_est  text;
  v_key  text;
  v_keys text[];
  v_conc jsonb;
  v_n    int;
  v_n2   int;
  v_ins  int := 0;
  v_rem  int := 0;
  v_conf int := 0;
  v_rev  int := 0;
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  for v_loc in select l.id from public.locations l
                where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id) order by l.id loop
    perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_loc, 208));
    v_keys := '{}';
    for r in
      select c.id as cid, c.clave, c.tipo, c.moneda, c.tipo_cambio, c.emisor_cedula,
             (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
             (select x.emisor_nombre from public.fe_comprobantes x where x.id = c.id) as emisor_nombre,
             l.numero_linea, l.cantidad, l.unidad, l.unidad_comercial,
             coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,
             coalesce(l.impuesto_neto, l.impuesto_monto, 0) as imp,
             rg.id as regla_id, rg.producto_id, rg.factor
        from public.fe_comprobantes_pl c
        join public.fe_lineas l on l.comprobante_id = c.id
        join public.inv_linea_producto rg
          on rg.vigente and rg.location_id = v_loc and rg.proveedor = c.emisor_cedula
         and rg.llave = public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))
       where c.location_id = v_loc and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito')
         and c.emisor_cedula is not null
         and l.cantidad > 0 and coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) > 0
       order by c.fecha_emision, c.clave, l.numero_linea
    loop
      v_key := 'fe:' || r.clave || ':' || r.numero_linea || ':r' || r.regla_id;
      v_keys := v_keys || v_key;
      v_cant := r.cantidad * r.factor;
      v_cost := round(r.sub / v_cant, 6);
      if exists (select 1 from public.inv_movimientos m where m.idem_key = v_key) then
        -- ya estaba: si había quedado afuera porque el comprobante salió y volvió, vuelve a contar
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'volvio', estado_por = v_uid, estado_en = now()
         where m.idem_key = v_key and m.estado = 'reemplazado' and m.motivo_estado = 'fuera'
           and not exists (select 1 from public.inv_movimientos o where o.origen_linea = m.origen_linea and o.estado <> 'reemplazado');
        get diagnostics v_n = row_count;
        v_rev := v_rev + v_n;
        continue;
      end if;
      -- la línea tenía otro movimiento (otra regla): queda reemplazado antes de insertar el nuevo
      update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'regla_nueva', estado_por = v_uid, estado_en = now()
       where m.origen_linea = 'fe:' || r.clave || ':' || r.numero_linea and m.estado <> 'reemplazado';
      get diagnostics v_n = row_count;
      v_rem := v_rem + v_n;
      v_crc := round(v_cost * r.tipo_cambio, 6);
      select m.costo_crc into v_ult from public.inv_movimientos m
       where m.producto_id = r.producto_id and m.tipo = 'compra' and m.estado = 'vigente'
       order by m.fecha desc, m.creado_en desc, m.id desc limit 1;
      v_est := case when v_ult is not null and (v_crc > v_ult * 3 or v_crc * 3 < v_ult) then 'a_confirmar' else 'vigente' end;
      insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, impuesto_unitario, moneda,
                                          tipo_cambio, fecha, recibido_en, proveedor, proveedor_nombre, origen, origen_linea,
                                          idem_key, fe_comprobante_id, fe_numero_linea, regla_id, factor_usado,
                                          cantidad_original, unidad_original, estado, motivo_estado, creado_por)
      values (v_loc, case when r.tipo = 'nota_credito' then 'nc' else 'compra' end, r.producto_id,
              case when r.tipo = 'nota_credito' then -v_cant else v_cant end, v_cost, round(r.imp / v_cant, 6), r.moneda,
              r.tipo_cambio, r.fecha, null::timestamptz, r.emisor_cedula, r.emisor_nombre, 'fe', 'fe:' || r.clave || ':' || r.numero_linea,
              v_key, r.cid, r.numero_linea, r.regla_id, r.factor, r.cantidad,
              public._inv_unidad(r.unidad, r.unidad_comercial), v_est,
              case when v_est = 'a_confirmar' then 'factor: el costo se aleja más de 3 veces del último' end, v_uid);
      v_ins := v_ins + 1;
      if v_est = 'a_confirmar' then v_conf := v_conf + 1; end if;
    end loop;
    -- lo de FE que ya no corresponde (regla cambiada a cuenta o desactivada, comprobante reclasificado o rechazado)
    update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fuera', estado_por = v_uid, estado_en = now()
     where m.location_id = v_loc and m.origen = 'fe' and m.estado <> 'reemplazado' and not (m.idem_key = any (v_keys));
    get diagnostics v_n = row_count;
    v_rem := v_rem + v_n;
    -- foto ↔ FE: solo si hay movimientos de foto en este local
    if exists (select 1 from public.inv_movimientos m where m.location_id = v_loc and m.origen = 'foto') then
      v_conc := public.fe_conciliacion(v_loc, 400);
      with cruzadas as (
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
         where c ->> 'document_id' is not null and c ->> 'estado' in ('conciliada', 'montos_distintos')
           and c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra') and c ->> 'clase' in ('normal', 'otro_local')
      ), fotos as (
        select m.id, m.estado, m.motivo_estado, f.document_id, f.indice,
               exists (select 1 from cruzadas z where z.doc = f.document_id and z.idx = f.indice) as cruzada
          from public.inv_movimientos m join public.inv_foto_lineas f on f.movimiento_id = m.id
         where m.location_id = v_loc and m.origen = 'foto'
      ), a as (
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fe_llego', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and f.cruzada and m.estado <> 'reemplazado' returning 1
      ), b as (
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'fe_descruzada', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and not f.cruzada and m.estado = 'reemplazado' and m.motivo_estado = 'fe_llego' returning 1
      )
      select (select count(*) from a), (select count(*) from b) into v_n, v_n2;
      v_rem := v_rem + v_n;
      v_rev := v_rev + v_n2;
    end if;
  end loop;
  return jsonb_build_object('resultado', 'ok', 'insertados', v_ins, 'reemplazados', v_rem, 'a_confirmar', v_conf, 'revividos', v_rev);
end;
$function$;
revoke all on function public.inv_compras_sincronizar(text) from public, anon, authenticated;
grant execute on function public.inv_compras_sincronizar(text) to authenticated;

-- ── 11. Resolver una línea de la cola: → producto (con factor) o → cuenta ────────────────
-- p_proveedor = cédula del emisor; código, CABYS, detalle y unidad tal cual los trae la cola (la llave se calcula acá).
-- La regla vigente anterior de esa llave (en cualquiera de las dos tablas) queda reemplazada, con quién y cuándo.
-- Después aplica al ledger del local. → { resultado: 'asociada'|'cuenta'|'ya_estaba', lineas, sincronizado{…} }
create function public.inv_linea_resolver(p_local text, p_proveedor text, p_codigo text, p_cabys text, p_detalle text,
                                          p_unidad text, p_destino text, p_producto uuid default null,
                                          p_factor numeric default null, p_cuenta text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  v_rol   text := public._fe_rol_compras();
  v_uni   text := coalesce(public._inv_norm(p_unidad), 's/u');
  v_llave text;
  v_n     int;
  v_prev  record;
  v_sync  jsonb;
begin
  if v_rol is null or not public._fe_puede_local(p_local) then
    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';
  end if;
  if p_destino is null or p_destino not in ('producto', 'cuenta') then
    raise exception 'inv_linea_resolver: destino inválido' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(p_proveedor, '')), '') is null then
    raise exception 'inv_linea_resolver: falta el proveedor' using errcode = '22023';
  end if;
  v_llave := public._inv_llave(p_codigo, p_cabys, p_detalle, v_uni);
  select count(*) into v_n
    from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
   where c.location_id = p_local and c.emisor_cedula = p_proveedor
     and public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) = v_llave;
  if v_n = 0 then
    raise exception 'No hay líneas de factura de ese proveedor con esa llave en este local' using errcode = '22023';
  end if;
  if p_destino = 'producto' then
    if p_producto is null or not exists (select 1 from public.inv_productos p where p.id = p_producto and p.location_id = p_local and p.activo) then
      raise exception 'Elegí un producto activo de este local' using errcode = '22023';
    end if;
    if p_factor is null or not (p_factor > 0 and p_factor <= 100000) then
      raise exception 'El factor de conversión tiene que ser mayor que cero' using errcode = '22023';
    end if;
  else
    if p_cuenta is null or not exists (select 1 from public.pl_cuentas c where c.id = p_cuenta and c.activo) then
      raise exception 'Elegí una cuenta de la lista' using errcode = '22023';
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('inv-regla:' || p_local || '|' || p_proveedor || '|' || v_llave, 208));

  select 'producto' as d, x.producto_id, x.factor, null::text as cuenta into v_prev
    from public.inv_linea_producto x where x.vigente and x.location_id = p_local and x.proveedor = p_proveedor and x.llave = v_llave;
  if not found then
    select 'cuenta' as d, null::uuid as producto_id, null::numeric as factor, x.cuenta_pl as cuenta into v_prev
      from public.fe_linea_cuenta x where x.vigente and x.location_id = p_local and x.proveedor = p_proveedor and x.llave = v_llave;
  end if;
  if v_prev.d is not null and v_prev.d = p_destino
     and v_prev.producto_id is not distinct from (case when p_destino = 'producto' then p_producto end)
     and v_prev.factor is not distinct from (case when p_destino = 'producto' then p_factor end)
     and v_prev.cuenta is not distinct from (case when p_destino = 'cuenta' then p_cuenta end) then
    return jsonb_build_object('resultado', 'ya_estaba', 'lineas', v_n);
  end if;
  update public.inv_linea_producto x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
   where x.vigente and x.location_id = p_local and x.proveedor = p_proveedor and x.llave = v_llave;
  update public.fe_linea_cuenta x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
   where x.vigente and x.location_id = p_local and x.proveedor = p_proveedor and x.llave = v_llave;
  if p_destino = 'producto' then
    insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad,
                                           producto_id, factor, creado_por, creado_rol)
    values (p_local, p_proveedor, v_llave, nullif(btrim(coalesce(p_codigo, '')), ''), nullif(btrim(coalesce(p_cabys, '')), ''),
            public._inv_norm(p_detalle), v_uni, p_producto, p_factor, v_uid, v_rol);
  else
    insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad,
                                        cuenta_pl, creado_por, creado_rol)
    values (p_local, p_proveedor, v_llave, nullif(btrim(coalesce(p_codigo, '')), ''), nullif(btrim(coalesce(p_cabys, '')), ''),
            public._inv_norm(p_detalle), v_uni, p_cuenta, v_uid, v_rol);
  end if;
  v_sync := public.inv_compras_sincronizar(p_local);
  return jsonb_build_object('resultado', case when p_destino = 'producto' then 'asociada' else 'cuenta' end,
                            'lineas', v_n, 'sincronizado', v_sync);
end;
$function$;
revoke all on function public.inv_linea_resolver(text, text, text, text, text, text, text, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.inv_linea_resolver(text, text, text, text, text, text, text, uuid, numeric, text) to authenticated;

-- ── 12. Confirmar una línea leída de foto (§6.4) ─────────────────────────────────────────
-- Solo recepciones que F2 marca «recibo sin FE» o «falta FE» vencida. La persona confirma cantidad y costo (sin IVA, por
-- unidad de la foto) y elige producto + factor, o cuenta. En otra moneda hace falta el tipo de cambio.
create function public.inv_foto_confirmar(p_document_id uuid, p_indice integer, p_item integer, p_destino text,
                                          p_producto uuid default null, p_factor numeric default null,
                                          p_cantidad numeric default null, p_costo numeric default null,
                                          p_cuenta text default null, p_tipo_cambio numeric default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_rec  jsonb;
  v_loc  text;
  v_doc  record;
  v_el   jsonb;
  v_it   jsonb;
  v_mon  text;
  v_tc   numeric;
  v_cant numeric;
  v_cost numeric;
  v_crc  numeric;
  v_ult  numeric;
  v_est  text;
  v_mov  uuid;
  v_fl   uuid;
  v_prov text;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager confirman compras' using errcode = '42501';
  end if;
  if p_destino is null or p_destino not in ('producto', 'cuenta') then
    raise exception 'inv_foto_confirmar: destino inválido' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('inv-foto:' || coalesce(p_document_id::text, '') || ':' || coalesce(p_indice, 0), 208));
  -- la recepción tiene que estar en la conciliación como «sin FE» (lo que el usuario ve: el manager, solo su local)
  select r into v_rec
    from jsonb_array_elements(coalesce(public.fe_conciliacion(null, 400) -> 'recepciones', '[]'::jsonb)) r
   where (r ->> 'document_id')::uuid = p_document_id and (r ->> 'indice')::int = coalesce(p_indice, 0);
  if v_rec is null then
    -- ¿no la ve porque es de otro local? (el manager solo recibe sus locales en la conciliación)
    if exists (select 1 from public.documents d join public.cash_movements m on m.id = d.linked_movement_id
                where d.id = p_document_id and not public._fe_puede_local(m.location_id)) then
      raise exception 'Esa recepción no es de tu local' using errcode = '42501';
    end if;
    raise exception 'Esa recepción no está en la Bandeja vigente' using errcode = '22023';
  end if;
  v_loc := v_rec ->> 'location_id';
  if v_loc is null or not public._fe_puede_local(v_loc) then
    raise exception 'Esa recepción no es de tu local' using errcode = '42501';
  end if;
  if v_rec ->> 'estado' not in ('recibo_sin_fe', 'falta_fe_vencida') then
    raise exception 'Solo se confirman de foto las compras sin factura electrónica (recibo sin FE o FE que no llegó)' using errcode = '22023';
  end if;
  if exists (select 1 from public.inv_foto_lineas f where f.document_id = p_document_id and f.indice = coalesce(p_indice, 0) and f.item = p_item) then
    return jsonb_build_object('resultado', 'ya_estaba');
  end if;
  select d.* into v_doc from public.documents d where d.id = p_document_id;
  v_el := case when jsonb_typeof(v_doc.raw_json -> 'documentos') = 'array' then v_doc.raw_json -> 'documentos' -> coalesce(p_indice, 0)
               when coalesce(p_indice, 0) = 0 then v_doc.raw_json end;
  v_it := case when jsonb_typeof(v_el -> 'items') = 'array' then v_el -> 'items' -> p_item end;
  if v_it is null or p_item is null or p_item < 0 then
    raise exception 'Esa foto no tiene una línea en esa posición' using errcode = '22023';
  end if;
  v_prov := coalesce(v_rec ->> 'cedula', 'sup:' || (v_rec ->> 'supplier_id'), 'doc:' || p_document_id::text);
  if p_destino = 'cuenta' then
    if p_cuenta is null or not exists (select 1 from public.pl_cuentas c where c.id = p_cuenta and c.activo) then
      raise exception 'Elegí una cuenta de la lista' using errcode = '22023';
    end if;
    insert into public.inv_foto_lineas (location_id, document_id, indice, item, destino, cuenta_pl, por, rol)
    values (v_loc, p_document_id, coalesce(p_indice, 0), p_item, 'cuenta', p_cuenta, v_uid, v_rol);
    return jsonb_build_object('resultado', 'cuenta');
  end if;
  if p_producto is null or not exists (select 1 from public.inv_productos p where p.id = p_producto and p.location_id = v_loc and p.activo) then
    raise exception 'Elegí un producto activo de este local' using errcode = '22023';
  end if;
  if p_factor is null or not (p_factor > 0 and p_factor <= 100000) then
    raise exception 'El factor de conversión tiene que ser mayor que cero' using errcode = '22023';
  end if;
  if p_cantidad is null or not (p_cantidad > 0) or p_costo is null or not (p_costo > 0) then
    raise exception 'Confirmá cantidad y costo (mayores que cero): la lectura de una foto no es exacta' using errcode = '22023';
  end if;
  v_mon := coalesce(nullif(upper(btrim(coalesce(v_rec ->> 'moneda', ''))), ''), 'CRC');
  if v_mon !~ '^[A-Z]{3}$' then
    raise exception 'Moneda de la foto no reconocida' using errcode = '22023';
  end if;
  v_tc := case when v_mon = 'CRC' then 1 else p_tipo_cambio end;
  if v_tc is null or not (v_tc > 0) then
    raise exception 'La foto está en %: hace falta el tipo de cambio', v_mon using errcode = '22023';
  end if;
  v_cant := p_cantidad * p_factor;
  v_cost := round(p_costo / p_factor, 6);
  v_crc := round(v_cost * v_tc, 6);
  select m.costo_crc into v_ult from public.inv_movimientos m
   where m.producto_id = p_producto and m.tipo = 'compra' and m.estado = 'vigente'
   order by m.fecha desc, m.creado_en desc, m.id desc limit 1;
  v_est := case when v_ult is not null and (v_crc > v_ult * 3 or v_crc * 3 < v_ult) then 'a_confirmar' else 'vigente' end;
  v_fl := gen_random_uuid();
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, impuesto_unitario, moneda,
                                      tipo_cambio, fecha, recibido_en, proveedor, proveedor_nombre, origen, origen_linea, idem_key,
                                      document_id, regla_id, factor_usado, cantidad_original, unidad_original, estado,
                                      motivo_estado, creado_por)
  values (v_loc, 'compra', p_producto, v_cant, v_cost, 0, v_mon, v_tc, coalesce((v_rec ->> 'fecha')::date, (now() at time zone 'America/Costa_Rica')::date),
          v_doc.created_at, v_prov, v_rec ->> 'proveedor', 'foto',
          'foto:' || p_document_id || ':' || coalesce(p_indice, 0) || ':' || p_item,
          'foto:' || p_document_id || ':' || coalesce(p_indice, 0) || ':' || p_item, p_document_id, v_fl, p_factor, p_cantidad,
          public._inv_norm(v_it ->> 'unidad'), v_est,
          case when v_est = 'a_confirmar' then 'factor: el costo se aleja más de 3 veces del último' end, v_uid)
  returning id into v_mov;
  insert into public.inv_foto_lineas (id, location_id, document_id, indice, item, destino, producto_id, factor, cantidad,
                                      costo_unitario, movimiento_id, por, rol)
  values (v_fl, v_loc, p_document_id, coalesce(p_indice, 0), p_item, 'producto', p_producto, p_factor, p_cantidad, p_costo,
          v_mov, v_uid, v_rol);
  return jsonb_build_object('resultado', 'confirmada', 'movimiento', v_mov, 'estado', v_est);
end;
$function$;
revoke all on function public.inv_foto_confirmar(uuid, integer, integer, text, uuid, numeric, numeric, numeric, text, numeric) from public, anon, authenticated;
grant execute on function public.inv_foto_confirmar(uuid, integer, integer, text, uuid, numeric, numeric, numeric, text, numeric) to authenticated;

-- ── 13. «Factor a confirmar» → vigente (una persona lo mira) ─────────────────────────────
create function public.inv_movimiento_confirmar(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_m   record;
  v_rol text := public._fe_rol_compras();
begin
  select m.* into v_m from public.inv_movimientos m where m.id = p_id for update;
  if v_rol is null or not public._fe_puede_local(v_m.location_id) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  if v_m.estado = 'sin_documento' and v_rol not in ('owner', 'contador') then
    raise exception 'Una compra cuya foto se borró en Caja la deciden el owner o el contador' using errcode = '42501';
  end if;
  if v_m.estado is distinct from 'a_confirmar' and v_m.estado is distinct from 'sin_documento' then
    raise exception 'Ese movimiento no está «a confirmar»' using errcode = '22023';
  end if;
  update public.inv_movimientos m
     set estado = 'vigente', motivo_estado = case when v_m.estado = 'sin_documento' then 'se mantiene sin foto' else 'factor confirmado' end,
         estado_por = auth.uid(), estado_en = now()
   where m.id = p_id;
  return jsonb_build_object('resultado', 'confirmado');
end;
$function$;
revoke all on function public.inv_movimiento_confirmar(uuid) from public, anon, authenticated;
grant execute on function public.inv_movimiento_confirmar(uuid) to authenticated;

-- Compra cuya foto se borró en Caja: owner o contador la descartan (queda «reemplazado», no se borra).
create function public.inv_movimiento_descartar(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_m   record;
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Solo el owner y el contador descartan una compra' using errcode = '42501';
  end if;
  select m.* into v_m from public.inv_movimientos m where m.id = p_id for update;
  if v_m.estado is distinct from 'sin_documento' then
    raise exception 'Solo se descarta una compra cuya foto se borró en Caja' using errcode = '22023';
  end if;
  update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'descartada: la foto se borró en Caja',
         estado_por = auth.uid(), estado_en = now()
   where m.id = p_id;
  return jsonb_build_object('resultado', 'descartado');
end;
$function$;
revoke all on function public.inv_movimiento_descartar(uuid) from public, anon, authenticated;
grant execute on function public.inv_movimiento_descartar(uuid) to authenticated;

create function public.inv_aviso_visto(p_movimiento uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
  v_loc text;
begin
  select m.location_id into v_loc from public.inv_movimientos m where m.id = p_movimiento;
  if v_rol is null or not public._fe_puede_local(v_loc) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  insert into public.inv_avisos_vistos (movimiento_id, location_id, por, rol) values (p_movimiento, v_loc, auth.uid(), v_rol)
  on conflict (movimiento_id) do nothing;
  return jsonb_build_object('resultado', 'visto');
end;
$function$;
revoke all on function public.inv_aviso_visto(uuid) from public, anon, authenticated;
grant execute on function public.inv_aviso_visto(uuid) to authenticated;

-- ── 14. Costos (§6.3, §12.1: sin IVA, promedio de 90 días con el último al lado; §7.4 «sin precio») ──
-- Por producto del local: último costo (₡ sin IVA por unidad del producto), promedio ponderado por cantidad de las
-- compras vigentes de los últimos 90 días (hora CR) y el costo de REFERENCIA: promedio de 90 días; si no hubo compras en
-- 90 días, el último; si nunca hubo compra, el cargado a mano; si tampoco, null y «sin_precio» = true (NUNCA cero).
create function public.inv_costos(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_res jsonb;
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local ven costos' using errcode = '42501';
  end if;
  with p as (
    select x.* from public.inv_productos x
     where (p_local is null or x.location_id = p_local) and public._fe_puede_local(x.location_id)
  ), ult as (
    select distinct on (m.producto_id) m.producto_id, m.costo_crc, m.fecha, m.proveedor_nombre
      from public.inv_movimientos m join p on p.id = m.producto_id
     where m.tipo = 'compra' and m.estado = 'vigente'
     order by m.producto_id, m.fecha desc, m.creado_en desc, m.id desc
  ), prom as (
    select m.producto_id, round(sum(m.cantidad * m.costo_crc) / sum(m.cantidad), 6) as promedio, count(*) as n
      from public.inv_movimientos m join p on p.id = m.producto_id
     where m.tipo = 'compra' and m.estado = 'vigente' and m.fecha > v_hoy - 90
     group by m.producto_id
  ), c30 as (
    select m.producto_id, sum(m.cantidad) as cantidad
      from public.inv_movimientos m join p on p.id = m.producto_id
     where m.estado = 'vigente' and m.fecha > v_hoy - 30
     group by m.producto_id
  ), filas as (
    select p.*, u.costo_crc as ultimo, u.fecha as ultimo_fecha, u.proveedor_nombre as ultimo_proveedor, pr.promedio, pr.n,
           c30.cantidad as cantidad_30d,
           coalesce(pr.promedio, u.costo_crc, p.costo_manual) as referencia,
           case when pr.promedio is not null then 'promedio_90' when u.costo_crc is not null then 'ultimo'
                when p.costo_manual is not null then 'manual' end as fuente
      from p left join ult u on u.producto_id = p.id left join prom pr on pr.producto_id = p.id left join c30 on c30.producto_id = p.id
  )
  select jsonb_build_object('hoy', v_hoy, 'rol', v_rol, 'productos', coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'location_id', f.location_id, 'nombre', f.nombre, 'unidad', f.unidad, 'area', f.area,
           'categoria', f.categoria, 'cuenta_pl', f.cuenta_pl, 'activo', f.activo, 'costo_manual', f.costo_manual,
           'ultimo', f.ultimo, 'ultimo_fecha', f.ultimo_fecha, 'ultimo_proveedor', f.ultimo_proveedor,
           'promedio_90', f.promedio, 'compras_90', coalesce(f.n, 0), 'cantidad_30d', coalesce(f.cantidad_30d, 0),
           'referencia', f.referencia, 'fuente', f.fuente, 'sin_precio', f.referencia is null)
           order by f.location_id, lower(f.nombre), f.id), '[]'::jsonb))
    into v_res
    from filas f;
  return v_res;
end;
$function$;
revoke all on function public.inv_costos(text) from public, anon, authenticated;
grant execute on function public.inv_costos(text) to authenticated;

-- ── 15. Avisos de suba (y baja) de precio, ordenados por plata (§6.3) ────────────────────
-- La compra más reciente de cada producto + proveedor contra el promedio de sus (hasta) tres compras anteriores del
-- mismo producto y proveedor. Aviso si |Δ| > umbral % (por defecto 8). Sin aviso si el factor de la línea es nuevo (no
-- coincide con el de las anteriores: primero se confirma el factor) ni si ya se marcó «Visto».
-- impacto mensual = Δ costo unitario × cantidad comprada del producto en los últimos 30 días (₡). Orden: |impacto| desc.
create function public.inv_avisos_precio(p_local text default null, p_umbral numeric default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_res jsonb;
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local ven costos' using errcode = '42501';
  end if;
  if p_umbral is null or not (p_umbral > 0 and p_umbral <= 100) then
    raise exception 'inv_avisos_precio: umbral fuera de rango' using errcode = '22023';
  end if;
  with m as (
    select x.* from public.inv_movimientos x
     where x.tipo = 'compra' and x.estado = 'vigente' and (p_local is null or x.location_id = p_local)
       and public._fe_puede_local(x.location_id)
  ), ultima as (
    select distinct on (m.producto_id, m.proveedor) m.*
      from m order by m.producto_id, m.proveedor, m.fecha desc, m.creado_en desc, m.id desc
  ), cmp as (
    select u.*, a.prev, a.n_prev, a.otro_factor
      from ultima u
      cross join lateral (
        select avg(q.costo_crc) as prev, count(*) as n_prev, bool_or(q.factor_usado <> u.factor_usado) as otro_factor
          from (select y.costo_crc, y.factor_usado from m y
                 where y.producto_id = u.producto_id and y.proveedor = u.proveedor and y.id <> u.id
                   and (y.fecha, y.creado_en, y.id) < (u.fecha, u.creado_en, u.id)
                 order by y.fecha desc, y.creado_en desc, y.id desc limit 3) q) a
  ), av as (
    select c.*, p.nombre, p.unidad,
           round((c.costo_crc - c.prev) / c.prev * 100, 1) as pct,
           (select coalesce(sum(z.cantidad), 0) from m z where z.producto_id = c.producto_id and z.fecha > v_hoy - 30) as cant30
      from cmp c join public.inv_productos p on p.id = c.producto_id
     where c.n_prev > 0 and not c.otro_factor and c.prev > 0
       and abs(c.costo_crc - c.prev) / c.prev * 100 > p_umbral
       and not exists (select 1 from public.inv_avisos_vistos v where v.movimiento_id = c.id)
  )
  select jsonb_build_object('hoy', v_hoy, 'umbral', p_umbral, 'avisos', coalesce(jsonb_agg(jsonb_build_object(
           'movimiento_id', a.id, 'location_id', a.location_id, 'producto_id', a.producto_id, 'producto', a.nombre,
           'unidad', a.unidad, 'proveedor', a.proveedor, 'proveedor_nombre', a.proveedor_nombre, 'fecha', a.fecha,
           'antes', round(a.prev, 6), 'despues', a.costo_crc, 'pct', a.pct, 'sentido', case when a.costo_crc > a.prev then 'suba' else 'baja' end,
           'cantidad_30d', a.cant30, 'impacto_mensual', round((a.costo_crc - a.prev) * a.cant30, 2))
           order by abs((a.costo_crc - a.prev) * a.cant30) desc, lower(a.nombre), a.id), '[]'::jsonb))
    into v_res
    from av a;
  return v_res;
end;
$function$;
revoke all on function public.inv_avisos_precio(text, numeric) from public, anon, authenticated;
grant execute on function public.inv_avisos_precio(text, numeric) to authenticated;

-- ── 16. La cola «líneas sin asociar» (§6.2, §6.7) ────────────────────────────────────────
-- → { hoy, rol, grupos[], fotos[], a_confirmar[], sin_cantidad[], productos[], cuentas[] }
--   grupos: líneas de FE que cuentan, sin regla vigente (ni producto ni cuenta), agrupadas por local + proveedor + llave
--           (una decisión resuelve todas, también las pasadas), con el antecedente «antes: caja × 24» si el mismo
--           código del mismo proveedor ya se asoció con otra unidad (§6.1: no se aplica el factor viejo).
--   fotos:  líneas leídas de foto de recepciones «recibo sin FE» / «falta FE» vencida, sin confirmar (§6.4).
--   a_confirmar: movimientos frenados por la guarda del factor (3×) y los «sin_documento» (foto borrada en Caja).
--   sin_cantidad: líneas con regla de producto pero sin cantidad o monto legible (no entran al ledger: se ven acá).
create function public.inv_cola(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_hoy  date := (now() at time zone 'America/Costa_Rica')::date;
  v_conc jsonb;
  v_res  jsonb;
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 400);
  with locs as (
    select l.id from public.locations l where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id)
  ), lin as (
    select c.location_id as loc, c.emisor_cedula as prov, c.clave, c.tipo, c.moneda, c.tipo_cambio,
           (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
           x.emisor_nombre, l.numero_linea, l.codigo_comercial, l.cabys, l.detalle, l.cantidad,
           public._inv_unidad(l.unidad, l.unidad_comercial) as uni,
           coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub
      from public.fe_comprobantes_pl c
      join locs on locs.id = c.location_id
      join public.fe_comprobantes x on x.id = c.id
      join public.fe_lineas l on l.comprobante_id = c.id
     where c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito') and c.emisor_cedula is not null
  ), lk as (
    select lin.*, public._inv_llave(lin.codigo_comercial, lin.cabys, lin.detalle, lin.uni) as llave from lin
  ), sin as (
    select lk.* from lk
     where not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
  ), grupos as (
    select s.loc, s.prov, s.llave, count(*) as n, max(s.fecha) as ultima_fecha,
           (array_agg(jsonb_build_object('emisor_nombre', s.emisor_nombre, 'codigo', nullif(btrim(coalesce(s.codigo_comercial, '')), ''),
                                         'cabys', s.cabys, 'detalle', s.detalle, 'unidad', s.uni, 'cantidad', s.cantidad,
                                         'moneda', s.moneda, 'costo_linea', case when s.cantidad > 0 and s.sub > 0 then round(s.sub / s.cantidad, 6) end,
                                         'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha)
                      order by (s.tipo = 'nota_credito'), s.fecha desc, s.clave desc, s.numero_linea))[1] as ej
      from sin s group by s.loc, s.prov, s.llave
  ), fotos as (
    select r ->> 'location_id' as loc, (r ->> 'document_id')::uuid as doc, (r ->> 'indice')::int as idx, r, it.v as item, it.i - 1 as item_i
      from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) r
      join public.documents d on d.id = (r ->> 'document_id')::uuid
      cross join lateral (select case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos' -> (r ->> 'indice')::int
                                      when (r ->> 'indice')::int = 0 then d.raw_json end as el) e
      cross join lateral jsonb_array_elements(case when jsonb_typeof(e.el -> 'items') = 'array' then e.el -> 'items' else '[]'::jsonb end)
           with ordinality it(v, i)
     where r ->> 'estado' in ('recibo_sin_fe', 'falta_fe_vencida') and r ->> 'location_id' is not null
       and not exists (select 1 from public.inv_foto_lineas f where f.document_id = (r ->> 'document_id')::uuid
                         and f.indice = (r ->> 'indice')::int and f.item = it.i - 1)
  )
  select jsonb_build_object(
    'hoy', v_hoy, 'rol', v_rol,
    'grupos', coalesce((select jsonb_agg(g.ej || jsonb_build_object(
                 'location_id', g.loc, 'proveedor', g.prov, 'llave', g.llave, 'lineas', g.n, 'ultima_fecha', g.ultima_fecha,
                 'antecedentes', coalesce((select jsonb_agg(jsonb_build_object('unidad', a.unidad, 'factor', a.factor,
                                                   'producto_id', a.producto_id, 'producto', p.nombre, 'producto_unidad', p.unidad)
                                                   order by a.unidad, a.id)
                                             from public.inv_linea_producto a join public.inv_productos p on p.id = a.producto_id
                                            where a.vigente and a.location_id = g.loc and a.proveedor = g.prov
                                              and g.ej ->> 'codigo' is not null and a.codigo_comercial = g.ej ->> 'codigo'
                                              and a.unidad <> g.ej ->> 'unidad'), '[]'::jsonb))
                 order by g.n desc, g.ultima_fecha desc, g.loc, g.prov, g.llave) from grupos g), '[]'::jsonb),
    'fotos', coalesce((select jsonb_agg(jsonb_build_object(
                 'location_id', f.loc, 'document_id', f.doc, 'indice', f.idx, 'item', f.item_i, 'estado', f.r ->> 'estado',
                 'proveedor', f.r ->> 'proveedor', 'fecha', f.r ->> 'fecha', 'moneda', f.r ->> 'moneda',
                 'descripcion', f.item ->> 'descripcion', 'codigo', f.item ->> 'codigo', 'unidad', f.item ->> 'unidad',
                 'cantidad', public.fe_num(f.item ->> 'cantidad'), 'precio_unitario', public.fe_num(f.item ->> 'precio_unitario'),
                 'total', public.fe_num(f.item ->> 'total'))
                 order by f.r ->> 'fecha' desc, f.doc, f.idx, f.item_i) from fotos f), '[]'::jsonb),
    'a_confirmar', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', m.id, 'estado', m.estado, 'location_id', m.location_id, 'producto_id', m.producto_id, 'producto', p.nombre, 'unidad', p.unidad,
                 'fecha', m.fecha, 'proveedor_nombre', m.proveedor_nombre, 'origen', m.origen, 'cantidad', m.cantidad,
                 'cantidad_original', m.cantidad_original, 'unidad_original', m.unidad_original, 'factor', m.factor_usado,
                 'costo_crc', m.costo_crc,
                 'ultimo_crc', (select u.costo_crc from public.inv_movimientos u where u.producto_id = m.producto_id and u.tipo = 'compra'
                                  and u.estado = 'vigente' order by u.fecha desc, u.creado_en desc, u.id desc limit 1),
                 'motivo', m.motivo_estado,
                 -- la llave de la regla (solo FE), para corregir el factor desde la misma tarjeta
                 'regla_proveedor', rg.proveedor, 'regla_codigo', rg.codigo_comercial, 'regla_cabys', rg.cabys,
                 'regla_detalle', rg.detalle_norm, 'regla_unidad', rg.unidad) order by m.fecha desc, m.id)
               from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
               left join public.inv_linea_producto rg on m.origen = 'fe' and rg.id = m.regla_id
              where m.estado in ('a_confirmar', 'sin_documento') and m.location_id in (select id from locs)), '[]'::jsonb),
    'sin_cantidad', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle)
                 order by lk.fecha desc, lk.clave, lk.numero_linea)
               from lk where lk.tipo <> 'nota_debito' and not (lk.cantidad > 0 and lk.sub > 0)
                 and exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc
                               and r.proveedor = lk.prov and r.llave = lk.llave)), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'location_id', p.location_id, 'nombre', p.nombre,
                 'unidad', p.unidad, 'area', p.area, 'categoria', p.categoria, 'cuenta_pl', p.cuenta_pl)
                 order by p.location_id, lower(p.nombre), p.id)
               from public.inv_productos p where p.activo and p.location_id in (select id from locs)), '[]'::jsonb),
    'cuentas', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'tipo', c.tipo,
                 'finance_account_id', c.finance_account_id) order by c.orden, c.id)
               from public.pl_cuentas c where c.activo), '[]'::jsonb))
    into v_res;
  return v_res;
end;
$function$;
revoke all on function public.inv_cola(text) from public, anon, authenticated;
grant execute on function public.inv_cola(text) to authenticated;
