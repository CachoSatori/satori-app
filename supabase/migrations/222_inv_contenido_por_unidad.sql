-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 222 · Contenido por unidad: unidad base (g · ml · ud) y contenido de cada artículo, bitácora y      ║
-- ║       costo por unidad base en inv_costos (SPEC-contenido-por-unidad §5, pieza 3; era la «219»)     ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-222).
-- Numeración: la spec la reservó como 219, pero la 220 entró a prod antes (ledger 220, 3-dic). Branching rechaza una versión
-- menor que la última aplicada (R16), así que va con el siguiente libre mayor que 220: 222 (la 221 la usa otro PR).
--
-- Qué hace (spec §2 y §5; decisiones D1–D10, D6-bis del 3-dic):
--   1. inv_productos: unidad_base (g · ml · ud), contenido_base (> 0, ≤ 1 000 000), contenido_origen (medida · factura ·
--      nombre · habitual · manual · no_aplica), contenido_por, contenido_en. Nada cambia de unidad; el stock y los costos
--      siguen en la unidad de stock (inv_movimientos no se toca).
--   2. Relleno SOLO de los artículos de medida (g → g 1 · litro → ml 1 000 · galón → ml 3 785; activos e inactivos), origen
--      «medida». Ningún artículo de conteo (ud, botella, paquete, cubeta, orden) se llena solo.
--   3. inv_producto_contenido_bitacora (solo inserta): cada cambio de contenido (antes → después) y cada «Asociar igual» (D10:
--      la línea y el aviso que se pasó por alto). Filas fechadas, sin vigencia «desde/hasta».
--   4. Funciones nuevas: _inv_base_de_unidad · _inv_costo_base · inv_producto_contenido · inv_contenido_pendientes ·
--      inv_asociar_igual_registrar · inv_producto_crear con contenido (firma nueva; la vieja se conserva y delega).
--   5. inv_costos: el cuerpo de la 208 tal cual + 3 claves por artículo (unidad_base, contenido_base, costo_base). Las dos
--      líneas nuevas llevan la marca «-- 222»: sin ellas, el cuerpo es byte a byte el de la 208 (lo prueba la batería).
-- Permisos (D6-bis del dueño, 3-dic, por encima de la spec): owner y contador, todo · manager, en su local, SOLO completa un
-- artículo sin contenido (desde la factura, el nombre, los botones de sugerencia «750 ml»/«1 kg» u «Otro…»: origen factura ·
-- nombre · habitual · manual) y DESHACE lo que él mismo cargó (lo vuelve a vacío si el último cambio de contenido es suyo y
-- partió de vacío); no corrige un contenido de otro ni marca «no va en recetas» · cajero y resto: nada. Solo artículos ACTIVOS
-- (decisión del dueño, ronda 2). Mezcla de presentaciones (311, D9): nada.
-- No toca: inv_movimientos, inv_linea_producto, inv_linea_resolver, inv_compras_sincronizar, la guarda ×3, inv_cola, fe_*,
-- Caja, pagos, P&L, Edge ni sagrados.
-- Guarda (R13): para sin tocar nada si falta la 208/210/218, si algo nuevo ya existe, si el cuerpo vivo de inv_costos o de
-- inv_producto_crear no es el medido (md5 sin espacios, leído en PROD en solo lectura el 3-dic, ledger 220, = staging y local)
-- o si hay un artículo con unidad fuera de la lista.
-- Vuelta atrás: scripts/sql/222_rollback.sql. Pruebas: scripts/sql/222_pruebas.py (batería con mutaciones, JWT por rol y P2).

-- ── 0. Guarda ────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda222$
begin
  if to_regclass('public.inv_productos') is null or to_regprocedure('public.inv_costos(text)') is null
     or to_regprocedure('public.inv_producto_crear(text,text,text,text,text,text)') is null
     or to_regprocedure('public._fe_puede_local(text)') is null or to_regclass('public.fe_comprobantes_pl') is null then
    raise exception '222: falta la 207/208 (inv_productos / inv_costos / inv_producto_crear / _fe_puede_local): se para sin tocar nada';
  end if;
  if to_regprocedure('public.inv_avisos_precio(text,numeric)') is null
     or (select p.prosrc from pg_proc p where p.oid = 'public.inv_avisos_precio(text,numeric)'::regprocedure) not like '%v_locs%' then
    raise exception '222: falta la 210 (inv_avisos_precio sin v_locs): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is null then
    raise exception '222: falta la 218 (_inv_costo_referencia): se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_productos'
              and column_name in ('unidad_base', 'contenido_base', 'contenido_origen', 'contenido_por', 'contenido_en'))
     or to_regclass('public.inv_producto_contenido_bitacora') is not null
     or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public'
                   and p.proname in ('_inv_base_de_unidad', '_inv_costo_base', 'inv_producto_contenido', 'inv_contenido_pendientes',
                                     'inv_asociar_igual_registrar', '_inv_contenido_bitacora_inmutable'))
     or exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'inv_producto_crear' and p.pronargs <> 6) then
    raise exception '222: alguna columna, tabla o función de la 222 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_costos(text)'::regprocedure) is distinct from 'ae342eb13165ff076b7784154e710575' then
    raise exception '222: public.inv_costos no es la de la 208 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_producto_crear(text,text,text,text,text,text)'::regprocedure) is distinct from 'e5a39a024579a9eb60fdbc300a591c4e' then
    raise exception '222: public.inv_producto_crear no es la de la 208 (md5 distinto): se para sin tocar nada';
  end if;
  if exists (select 1 from public.inv_productos p
              where p.unidad is null or p.unidad not in ('g', 'ud', 'botella', 'paquete', 'litro', 'galon', 'cubeta', 'orden')) then
    raise exception '222: hay artículos con unidad fuera de la lista: se para sin tocar nada';
  end if;
end
$guarda222$;

-- ── 1. Tabla única de la base fija (gemela mínima de src/shared/fe/conversiones.ts; contrato en contenidoBase222.test.ts) ──
-- g → g 1 · litro → ml 1 000 (ML_POR_L) · galón → ml 3 785 (ML_POR_GALON). Cualquier otra unidad (de conteo): nulos.
create function public._inv_base_de_unidad(p_unidad text, out base text, out contenido numeric)
language sql
immutable
parallel safe
set search_path = public, pg_temp
as $function$
  select case p_unidad when 'g' then 'g' when 'litro' then 'ml' when 'galon' then 'ml' end,
         case p_unidad when 'g' then 1::numeric when 'litro' then 1000::numeric when 'galon' then 3785::numeric end
$function$;
comment on function public._inv_base_de_unidad(text) is
  'Mig 222. Base y contenido fijos de un artículo de medida (g → g 1 · litro → ml 1000 · galón → ml 3785); nulos si es de conteo. Gemela de conversiones.ts (contrato en contenidoBase222.test.ts).';
revoke all on function public._inv_base_de_unidad(text) from public, anon;
grant execute on function public._inv_base_de_unidad(text) to authenticated;

-- costo por unidad base (spec §2.3): referencia ÷ contenido. null si falta cualquiera de los dos o no es mayor que cero:
-- NUNCA cero. Sin redondeo (numeric da ≥ 16 cifras: costo_base × contenido_base = referencia ± 1e-6, pieza 5).
create function public._inv_costo_base(p_referencia numeric, p_contenido numeric)
returns numeric
language sql
immutable
parallel safe
set search_path = public, pg_temp
as $function$
  select case when p_referencia > 0 and p_contenido > 0 then p_referencia / p_contenido end
$function$;
comment on function public._inv_costo_base(numeric, numeric) is
  'Mig 222. Costo por unidad base = costo de referencia ÷ contenido_base; null si falta o no es > 0 (nunca cero). Único lugar donde se divide (spec §2.3).';
revoke all on function public._inv_costo_base(numeric, numeric) from public, anon, authenticated;

-- ── 2. Columnas, relleno de los artículos de medida y restricciones ───────────────────────────────────────────
alter table public.inv_productos
  add column unidad_base      text,
  add column contenido_base   numeric,
  add column contenido_origen text,
  add column contenido_por    uuid,
  add column contenido_en     timestamptz;

update public.inv_productos p
   set unidad_base = b.base, contenido_base = b.contenido, contenido_origen = 'medida'
  from (select x.id, (public._inv_base_de_unidad(x.unidad)).* from public.inv_productos x) b
 where b.id = p.id and b.base is not null;

alter table public.inv_productos
  add constraint inv_productos_unidad_base_chk check (unidad_base is null or unidad_base in ('g', 'ml', 'ud')),
  add constraint inv_productos_contenido_rango_chk check (contenido_base is null or (contenido_base > 0 and contenido_base <= 1000000)),
  add constraint inv_productos_contenido_origen_chk
    check (contenido_origen is null or contenido_origen in ('medida', 'factura', 'nombre', 'habitual', 'manual', 'no_aplica')),
  -- base y contenido, los dos o ninguno; con base hay origen (y no es «no_aplica»); «no_aplica» y vacío: los dos nulos
  add constraint inv_productos_contenido_par_chk
    check (coalesce(case when unidad_base is null and contenido_base is null then contenido_origen is null or contenido_origen = 'no_aplica'
                         when unidad_base is not null and contenido_base is not null then contenido_origen is not null and contenido_origen <> 'no_aplica'
                         else false end, false)),
  -- medida ⇔ origen «medida» con la base fija de la tabla única; «no_aplica» y el resto, solo en artículos de conteo
  add constraint inv_productos_contenido_medida_chk
    check (coalesce(case when (public._inv_base_de_unidad(unidad)).base is not null
                         then contenido_origen = 'medida' and unidad_base = (public._inv_base_de_unidad(unidad)).base
                              and contenido_base = (public._inv_base_de_unidad(unidad)).contenido
                         else contenido_origen is distinct from 'medida' end, false)),
  -- un artículo en «ud» que se usa por unidad trae 1; en base «ud» el contenido es entero (un paquete trae N piezas)
  add constraint inv_productos_ud_uno_chk check (not (unidad = 'ud' and unidad_base = 'ud') or contenido_base = 1),
  add constraint inv_productos_ud_entero_chk check (unidad_base is distinct from 'ud' or contenido_base = trunc(contenido_base));

comment on column public.inv_productos.unidad_base is 'Mig 222. En qué se mide el uso en una receta: g, ml o ud (null: falta el contenido o «no va en recetas»).';
comment on column public.inv_productos.contenido_base is 'Mig 222. Cuántas unidades base trae UNA unidad de stock (> 0, ≤ 1 000 000).';
comment on column public.inv_productos.contenido_origen is 'Mig 222. medida (fijo, lo puso la migración) · factura · nombre · habitual · manual · no_aplica (no va en recetas).';

-- ── 3. Bitácora (solo inserta) ────────────────────────────────────────────────────────────────────────────
-- tipo «contenido»: antes → después (base, contenido, origen); la lectura que se mostró. tipo «asociar_igual» (D10): la línea de
-- FE y el aviso que se pasó por alto; antes y después nulos. fe_lineas no tiene id propio: la línea va como la manda la pantalla
-- (fe_linea = 'fe:<clave>:<n.º>', la misma llave que inv_movimientos.origen_linea) y, resuelta, como comprobante + número
-- (FK compuesta a fe_lineas).
create table public.inv_producto_contenido_bitacora (
  id                bigint      generated always as identity primary key,
  tipo              text        not null check (tipo in ('contenido', 'asociar_igual')),
  producto_id       uuid        not null references public.inv_productos (id),
  location_id       text        not null references public.locations (id),
  antes_base        text,
  antes_contenido   numeric,
  antes_origen      text,
  despues_base      text,
  despues_contenido numeric,
  despues_origen    text,
  lectura           text        check (lectura is null or length(lectura) <= 300),
  fe_linea          text        check (fe_linea is null or fe_linea ~ '^fe:[0-9A-Za-z]{50}:[1-9][0-9]{0,5}$'),
  fe_comprobante_id uuid,
  fe_numero_linea   integer,
  aviso             text        check (aviso is null or aviso in ('otro_contenido', 'nombre', 'ambos')),
  por               uuid        not null,
  rol               text        not null check (rol in ('owner', 'contador', 'manager')),
  en                timestamptz not null default now(),
  constraint inv_contenido_bitacora_linea_fk foreign key (fe_comprobante_id, fe_numero_linea)
    references public.fe_lineas (comprobante_id, numero_linea),
  constraint inv_contenido_bitacora_tipo_chk check (
    case tipo
      when 'asociar_igual' then fe_linea is not null and fe_comprobante_id is not null and fe_numero_linea is not null and aviso is not null
                                and antes_base is null and antes_contenido is null and antes_origen is null
                                and despues_base is null and despues_contenido is null and despues_origen is null
      else fe_linea is null and fe_comprobante_id is null and fe_numero_linea is null and aviso is null end)
);
create index inv_contenido_bitacora_producto_en on public.inv_producto_contenido_bitacora (producto_id, en desc, id desc);
comment on table public.inv_producto_contenido_bitacora is
  'Mig 222. Solo inserta: cada cambio de contenido de un artículo (antes → después, quién, rol, cuándo) y cada «Asociar igual» (D10: línea de FE y aviso pasado por alto). Filas fechadas; el contenido vigente es el de inv_productos. La escriben SOLO inv_producto_contenido, inv_producto_crear e inv_asociar_igual_registrar.';
alter table public.inv_producto_contenido_bitacora enable row level security;
revoke all on table public.inv_producto_contenido_bitacora from public, anon, authenticated;
grant select on table public.inv_producto_contenido_bitacora to authenticated;
create policy inv_contenido_bitacora_leer on public.inv_producto_contenido_bitacora
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));

create function public._inv_contenido_bitacora_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  raise exception 'BITACORA_INMUTABLE: la bitácora de contenido no se edita ni se borra' using errcode = '42501';
end
$function$;
revoke all on function public._inv_contenido_bitacora_inmutable() from public, anon, authenticated;
create trigger trg_inv_contenido_bitacora_inmutable before update or delete on public.inv_producto_contenido_bitacora
  for each row execute function public._inv_contenido_bitacora_inmutable();
create trigger trg_inv_contenido_bitacora_sin_truncate before truncate on public.inv_producto_contenido_bitacora
  for each statement execute function public._inv_contenido_bitacora_inmutable();

-- ── 4. Completar, corregir o quitar el contenido de un artículo ───────────────────────────────────────────────
-- p_base y p_contenido null + p_origen null: lo vuelve a vacío. p_origen «no_aplica»: «no va en recetas» (base y contenido
-- nulos). p_lectura: lo que la pantalla mostró como sugerencia (texto corto, opcional). Sin cambio real: no escribe nada.
create function public.inv_producto_contenido(p_id uuid, p_base text, p_contenido numeric, p_origen text, p_lectura text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_p    record;
  v_c    numeric := round(p_contenido, 6);
  v_ult  record;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y el manager de ese local completan el contenido' using errcode = '42501';
  end if;
  select x.* into v_p from public.inv_productos x where x.id = p_id for update;
  if v_p.id is null then
    raise exception 'inv_producto_contenido: no existe ese artículo' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_p.location_id) then
    raise exception 'Solo owner, contador y el manager de ese local completan el contenido' using errcode = '42501';
  end if;
  if not v_p.activo then
    raise exception 'Artículo inactivo: activalo antes de completar o cambiar su contenido' using errcode = '22023';
  end if;
  if (public._inv_base_de_unidad(v_p.unidad)).base is not null then
    raise exception 'Artículo de medida: su base es fija y no se edita' using errcode = '22023';
  end if;
  -- forma del pedido
  if p_base is null and p_contenido is null then
    if p_origen is not null and p_origen <> 'no_aplica' then
      raise exception 'Sin contenido, el origen solo puede ser «no va en recetas» o vacío' using errcode = '22023';
    end if;
  elsif p_base is null or p_contenido is null then
    raise exception 'Falta la base o el contenido (van los dos)' using errcode = '22023';
  else
    if p_base not in ('g', 'ml', 'ud') then
      raise exception 'La base tiene que ser g, ml o ud' using errcode = '22023';
    end if;
    if not (v_c > 0 and v_c <= 1000000) then
      raise exception 'El contenido tiene que ser mayor que cero y hasta 1 000 000' using errcode = '22023';
    end if;
    if p_origen is null or p_origen not in ('factura', 'nombre', 'habitual', 'manual') then
      raise exception 'Origen del contenido inválido' using errcode = '22023';
    end if;
    if p_base = 'ud' and v_c <> trunc(v_c) then
      raise exception 'En unidades, el contenido es un número entero' using errcode = '22023';
    end if;
    if v_p.unidad = 'ud' and p_base = 'ud' and v_c <> 1 then
      raise exception 'Un artículo por unidad que se usa por unidad trae 1' using errcode = '22023';
    end if;
  end if;
  if p_lectura is not null and length(p_lectura) > 300 then
    raise exception 'La lectura mostrada es muy larga (máximo 300)' using errcode = '22023';
  end if;
  -- sin cambio real: nada
  if v_p.unidad_base is not distinct from p_base and v_p.contenido_base is not distinct from v_c
     and v_p.contenido_origen is not distinct from p_origen then
    return jsonb_build_object('resultado', 'sin_cambio', 'unidad_base', v_p.unidad_base, 'contenido_base', v_p.contenido_base,
                              'contenido_origen', v_p.contenido_origen);
  end if;
  -- D6-bis: el manager solo completa un artículo vacío (factura · nombre · sugerencia · «Otro…») o deshace lo que él mismo cargó
  if v_rol = 'manager' then
    if v_p.contenido_origen is null then
      if p_base is null or p_origen not in ('factura', 'nombre', 'habitual', 'manual') then
        raise exception 'El manager solo completa un artículo vacío con un contenido; «no va en recetas», owner o contador'
          using errcode = '42501';
      end if;
    else
      select b.* into v_ult from public.inv_producto_contenido_bitacora b
       where b.producto_id = p_id and b.tipo = 'contenido' order by b.en desc, b.id desc limit 1;
      if not (p_base is null and p_origen is null
              and v_ult.por is not distinct from v_uid and v_ult.antes_origen is null
              and v_ult.despues_base is not distinct from v_p.unidad_base and v_ult.despues_contenido is not distinct from v_p.contenido_base
              and v_ult.despues_origen is not distinct from v_p.contenido_origen) then
        raise exception 'El manager no corrige un contenido ya cargado: solo deshace lo que él mismo cargó; corregir es de owner o contador'
          using errcode = '42501';
      end if;
    end if;
  end if;
  update public.inv_productos x
     set unidad_base = p_base, contenido_base = v_c, contenido_origen = p_origen,
         contenido_por = v_uid, contenido_en = now(), actualizado_en = now()
   where x.id = p_id;
  insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, antes_base, antes_contenido, antes_origen,
                                                      despues_base, despues_contenido, despues_origen, lectura, por, rol)
  values ('contenido', p_id, v_p.location_id, v_p.unidad_base, v_p.contenido_base, v_p.contenido_origen,
          p_base, v_c, p_origen, nullif(btrim(coalesce(p_lectura, '')), ''), v_uid, v_rol);
  return jsonb_build_object('resultado', case when p_origen = 'no_aplica' then 'no_aplica' when p_base is null then 'quitado' else 'guardado' end,
                            'unidad_base', p_base, 'contenido_base', v_c, 'contenido_origen', p_origen);
end;
$function$;
comment on function public.inv_producto_contenido(uuid, text, numeric, text, text) is
  'Mig 222. Completa, corrige o quita el contenido de un artículo de conteo y deja la fila en la bitácora. D6-bis: manager solo completa vacíos (factura, nombre, habitual, manual) y deshace lo suyo; corregir y «no va en recetas», owner y contador. Solo artículos activos.';
revoke all on function public.inv_producto_contenido(uuid, text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.inv_producto_contenido(uuid, text, numeric, text, text) to authenticated;

-- ── 5. La lista «Completar contenido» (spec §4): artículos de conteo activos sin contenido + sus líneas de FE de 90 días ──
-- Por artículo: las líneas de FE con regla VIGENTE que entraron como compra (vigente o «a confirmar») en los últimos 90 días
-- (hora CR), con lo que necesita proponerContenido (pieza 1): fecha, proveedor, llave, factor, detalle, código, unidad,
-- unidad comercial y CABYS. Orden de §4.3: categoría (alimentos → bebidas sin alcohol → licores → vinos → cervezas →
-- insumos), monto comprado en 30 días (mayor primero), nombre. «Con sugerencia primero» lo ordena la pantalla (lee texto).
create function public.inv_contenido_pendientes(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_hoy  date := (now() at time zone 'America/Costa_Rica')::date;
  v_locs text[] := array(select l.id from public.locations l where public._fe_puede_local(l.id));
  v_res  jsonb;
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local ven el contenido pendiente' using errcode = '42501';
  end if;
  with p as (
    select x.id, x.location_id, x.nombre, x.unidad, x.area, x.categoria
      from public.inv_productos x
     where x.activo and x.contenido_origen is null
       and (p_local is null or x.location_id = p_local) and x.location_id = any (v_locs)
  ), lin as (
    select m.producto_id, jsonb_agg(jsonb_build_object(
             'fe_comprobante_id', m.fe_comprobante_id, 'numero_linea', m.fe_numero_linea, 'fecha', m.fecha,
             'proveedor', m.proveedor, 'proveedor_nombre', m.proveedor_nombre, 'llave', r.llave, 'factor', r.factor,
             'regla_id', r.id, 'estado', m.estado, 'detalle', l.detalle, 'codigo', l.codigo_comercial, 'unidad', l.unidad,
             'unidad_comercial', l.unidad_comercial, 'cabys', l.cabys, 'cantidad', l.cantidad)
             order by m.fecha desc, m.creado_en desc, m.id desc) as lineas
      from public.inv_movimientos m
      join p on p.id = m.producto_id
      join public.inv_linea_producto r on r.id = m.regla_id and r.vigente
      join public.fe_lineas l on l.comprobante_id = m.fe_comprobante_id and l.numero_linea = m.fe_numero_linea
     where m.origen = 'fe' and m.tipo = 'compra' and m.estado in ('vigente', 'a_confirmar') and m.fecha > v_hoy - 90
     group by m.producto_id
  ), monto as (
    select m.producto_id, round(sum(m.cantidad * m.costo_crc), 2) as monto_30d
      from public.inv_movimientos m join p on p.id = m.producto_id
     where m.tipo = 'compra' and m.estado = 'vigente' and m.fecha > v_hoy - 30
     group by m.producto_id
  )
  select jsonb_build_object('hoy', v_hoy, 'rol', v_rol, 'dias', 90, 'faltan', count(*),
           'productos', coalesce(jsonb_agg(jsonb_build_object(
             'id', p.id, 'location_id', p.location_id, 'nombre', p.nombre, 'unidad', p.unidad, 'area', p.area,
             'categoria', p.categoria, 'monto_30d', coalesce(mo.monto_30d, 0), 'lineas', coalesce(li.lineas, '[]'::jsonb))
             order by array_position(array['alimentos', 'bebidas_sin_alcohol', 'licores', 'vinos', 'cervezas', 'insumos'], p.categoria),
                      coalesce(mo.monto_30d, 0) desc, lower(p.nombre), p.id), '[]'::jsonb))
    into v_res
    from p left join lin li on li.producto_id = p.id left join monto mo on mo.producto_id = p.id;
  return v_res;
end;
$function$;
comment on function public.inv_contenido_pendientes(text) is
  'Mig 222. Lista «Completar contenido» (spec §4): artículos de conteo activos sin contenido del local (o de los locales visibles) con sus líneas de FE de 90 días con regla vigente. Owner, contador y manager de su local.';
revoke all on function public.inv_contenido_pendientes(text) from public, anon, authenticated;
grant execute on function public.inv_contenido_pendientes(text) to authenticated;

-- ── 6. «Asociar igual» (D10): una fila en la bitácora; no asocia nada ni toca inv_linea_resolver ──────────────
-- p_linea: 'fe:<clave de 50>:<n.º de línea>' (como la arma la pantalla, pieza 2 #450; = inv_movimientos.origen_linea).
-- Quién: quien hoy puede asociar la línea (owner, contador o el manager de ese local, como inv_linea_resolver). La línea tiene
-- que existir y estar en el P&L del mismo local que el artículo (fe_comprobantes_pl, el local efectivo); el artículo, activo.
create function public.inv_asociar_igual_registrar(p_linea text, p_producto uuid, p_aviso text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_loc  text;
  v_m    text[] := regexp_match(coalesce(p_linea, ''), '^fe:([0-9A-Za-z]{50}):([1-9][0-9]{0,5})$');
  v_comp uuid;
  v_id   bigint;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';
  end if;
  if p_aviso is null or p_aviso not in ('otro_contenido', 'nombre', 'ambos') then
    raise exception 'inv_asociar_igual_registrar: aviso inválido' using errcode = '22023';
  end if;
  if v_m is null then
    raise exception 'inv_asociar_igual_registrar: la línea va como fe:<clave>:<n.º de línea>' using errcode = '22023';
  end if;
  select x.location_id into v_loc from public.inv_productos x where x.id = p_producto and x.activo;
  if v_loc is null then
    raise exception 'inv_asociar_igual_registrar: no existe ese artículo (o está inactivo)' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_loc) then
    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';
  end if;
  select c.id into v_comp
    from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
   where c.clave = v_m[1] and l.numero_linea = v_m[2]::integer and c.location_id = v_loc;
  if v_comp is null then
    raise exception 'inv_asociar_igual_registrar: esa línea de factura no existe en este local' using errcode = '22023';
  end if;
  insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, fe_linea, fe_comprobante_id, fe_numero_linea,
                                                      aviso, por, rol)
  values ('asociar_igual', p_producto, v_loc, p_linea, v_comp, v_m[2]::integer, p_aviso, auth.uid(), v_rol)
  returning id into v_id;
  return jsonb_build_object('resultado', 'registrado', 'id', v_id);
end;
$function$;
comment on function public.inv_asociar_igual_registrar(text, uuid, text) is
  'Mig 222 (D10). «Asociar igual» pasado por alto un aviso: una fila asociar_igual en la bitácora de contenido, con la línea como fe:<clave>:<n.º>. No asocia ni toca inv_linea_resolver.';
revoke all on function public.inv_asociar_igual_registrar(text, uuid, text) from public, anon, authenticated;
grant execute on function public.inv_asociar_igual_registrar(text, uuid, text) to authenticated;

-- ── 7. inv_producto_crear con contenido (firma nueva, SIN valores por defecto: PostgREST elige por los nombres que llegan;
--       con defaults las dos firmas calzarían con 6 claves y daría PGRST203). La de 6 se conserva y delega con nulos. ──
create function public.inv_producto_crear(p_local text, p_nombre text, p_unidad text, p_area text, p_categoria text, p_cuenta text,
                                          p_base text, p_contenido numeric, p_origen text)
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
  v_fija   record;
  v_base   text := p_base;
  v_c      numeric := round(p_contenido, 6);
  v_org    text := p_origen;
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
  -- 222: el contenido. De medida: la base fija (si mandan otra, error). De conteo: vacío o lo que mandan, con las reglas de
  -- inv_producto_contenido (D6-bis: el manager completa con cualquier origen menos «no va en recetas»).
  select * into v_fija from public._inv_base_de_unidad(p_unidad);
  if v_fija.base is not null then
    if (v_base is not null and v_base is distinct from v_fija.base) or (v_c is not null and v_c is distinct from v_fija.contenido)
       or (v_org is not null and v_org <> 'medida') then
      raise exception 'Artículo de medida: su base es fija (% %)', v_fija.base, v_fija.contenido using errcode = '22023';
    end if;
    v_base := v_fija.base; v_c := v_fija.contenido; v_org := 'medida';
  elsif v_base is null and v_c is null then
    if v_org is not null and v_org <> 'no_aplica' then
      raise exception 'Sin contenido, el origen solo puede ser «no va en recetas» o vacío' using errcode = '22023';
    end if;
    if v_org = 'no_aplica' and v_rol = 'manager' then
      raise exception 'El manager solo completa un artículo vacío con un contenido; «no va en recetas», owner o contador'
        using errcode = '42501';
    end if;
  elsif v_base is null or v_c is null then
    raise exception 'Falta la base o el contenido (van los dos)' using errcode = '22023';
  else
    if v_base not in ('g', 'ml', 'ud') then
      raise exception 'La base tiene que ser g, ml o ud' using errcode = '22023';
    end if;
    if not (v_c > 0 and v_c <= 1000000) then
      raise exception 'El contenido tiene que ser mayor que cero y hasta 1 000 000' using errcode = '22023';
    end if;
    if v_org is null or v_org not in ('factura', 'nombre', 'habitual', 'manual') then
      raise exception 'Origen del contenido inválido' using errcode = '22023';
    end if;
    if v_base = 'ud' and v_c <> trunc(v_c) then
      raise exception 'En unidades, el contenido es un número entero' using errcode = '22023';
    end if;
    if p_unidad = 'ud' and v_base = 'ud' and v_c <> 1 then
      raise exception 'Un artículo por unidad que se usa por unidad trae 1' using errcode = '22023';
    end if;
  end if;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol,
                                    unidad_base, contenido_base, contenido_origen, contenido_por, contenido_en)
  values (p_local, v_nombre, p_unidad, p_area, p_categoria, p_cuenta, auth.uid(), v_rol,
          v_base, v_c, v_org, case when v_org is not null and v_org <> 'medida' then auth.uid() end,
          case when v_org is not null and v_org <> 'medida' then now() end)
  returning id into v_id;
  if v_org is not null and v_org <> 'medida' then
    insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, despues_base, despues_contenido, despues_origen, por, rol)
    values ('contenido', v_id, p_local, v_base, v_c, v_org, auth.uid(), v_rol);
  end if;
  return jsonb_build_object('resultado', 'creado', 'id', v_id);
end;
$function$;
comment on function public.inv_producto_crear(text, text, text, text, text, text, text, numeric, text) is
  'Mig 222. Crea un artículo con su contenido (opcional en los de conteo; fijo en los de medida). Mismas validaciones y permisos que la de 6 argumentos; el contenido, con las reglas de inv_producto_contenido (D6-bis).';
revoke all on function public.inv_producto_crear(text, text, text, text, text, text, text, numeric, text) from public, anon, authenticated;
grant execute on function public.inv_producto_crear(text, text, text, text, text, text, text, numeric, text) to authenticated;

create or replace function public.inv_producto_crear(p_local text, p_nombre text, p_unidad text, p_area text, p_categoria text, p_cuenta text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
begin
  -- 222: la firma de la 208 se conserva (la usa la app de hoy) y delega en la nueva sin contenido
  return public.inv_producto_crear(p_local, p_nombre, p_unidad, p_area, p_categoria, p_cuenta, null::text, null::numeric, null::text);
end;
$function$;
revoke all on function public.inv_producto_crear(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.inv_producto_crear(text, text, text, text, text, text) to authenticated;

-- ── 8. inv_costos: el cuerpo de la 208 tal cual + 3 claves (líneas «-- 222») ─────────────────────────────────
create or replace function public.inv_costos(p_local text default null)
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
           || jsonb_build_object('unidad_base', f.unidad_base, 'contenido_base', f.contenido_base, -- 222
                                 'costo_base', public._inv_costo_base(f.referencia, f.contenido_base)) -- 222
           order by f.location_id, lower(f.nombre), f.id), '[]'::jsonb))
    into v_res
    from filas f;
  return v_res;
end;
$function$;
revoke all on function public.inv_costos(text) from public, anon, authenticated;
grant execute on function public.inv_costos(text) to authenticated;

-- ── 9. Chequeo final: 0 artículos de conteo tocados y todos los de medida con su base ─────────────────────────
do $fin222$
begin
  if exists (select 1 from public.inv_productos p
              where (public._inv_base_de_unidad(p.unidad)).base is null
                and (p.unidad_base is not null or p.contenido_base is not null or p.contenido_origen is not null
                     or p.contenido_por is not null or p.contenido_en is not null)) then
    raise exception '222: el relleno tocó artículos de conteo: se para';
  end if;
  if exists (select 1 from public.inv_productos p
              where (public._inv_base_de_unidad(p.unidad)).base is not null and p.contenido_origen is distinct from 'medida') then
    raise exception '222: quedó un artículo de medida sin su base: se para';
  end if;
end
$fin222$;
