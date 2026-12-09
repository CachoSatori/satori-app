-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 242 · Inventario: factor de UNA compra · servicio revisado · FE sin receptor al P&L  ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Pedido del dueño (9-dic). Tres casos reales de «Líneas y costos» y de la ingesta de FE:
--
--   1. «Factor solo para esta compra» (Compras a confirmar). Un bulto distinto al habitual (la regla dice 1 caja = 50 y
--      esta compra trajo 400): se confirma ESA compra con otro factor sin cambiar la regla. Tabla nueva
--      `inv_factor_compra` (rastro: quién, rol, cuándo, factor de la regla y factor nuevo, movimiento viejo y nuevo) y
--      función `inv_movimiento_factor_compra(id, factor, nota)` (owner, contador y el manager de su local, como
--      «El factor está bien»). La compra vieja queda «reemplazado» (factor_compra:<id>) y la sincronización la vuelve a
--      armar con el factor de esa compra: UNA sola fórmula de costo (la de inv_compras_sincronizar), vigente.
--      `inv_compras_sincronizar` (226) cambia SOLO en: el factor de esa línea con esa regla sale de la tabla nueva si
--      hay uno vigente, la llave lleva «:p<id>» y esa compra entra vigente (una persona ya la miró). Si la regla cambia
--      (otra regla, otro id), el factor de esa compra deja de aplicarse y manda la regla nueva.
--   2. «Es producto, está bien» (Servicios asociados a un producto). Hacienda marca como servicio algo que sí es producto
--      (caso real: cerveza). Tabla nueva `inv_servicio_producto_revisado` (regla, quién, rol, cuándo, nota) y función
--      `inv_servicio_producto_revisar(regla, nota)` (owner y contador, como la lista). `inv_cola` (217) cambia SOLO en:
--      cada fila de `servicios_producto` lleva `regla_id` y la regla revisada sale de la lista. No pasa nada a cuenta,
--      no toca reglas, artículos ni movimientos. Si la regla cambia (otro id), vuelve a la lista si sigue siendo servicio.
--   3. FE SIN receptor (receptor_cedula null; caen como «receptor_distinto», sin local) de un emisor que el dueño
--      reconoce (caso real: pólizas de seguro, tiquetes a la cuenta `seguros`). Tabla nueva `fe_emisor_sin_receptor`
--      (UNA decisión vigente por emisor: local y cuenta) y funciones `fe_sin_receptor()` (lista; owner y contador),
--      `fe_sin_receptor_aceptar(local, cédula, cuenta, nota)` y `fe_sin_receptor_quitar(id, nota)` (SOLO owner).
--      La vista `fe_comprobantes_pl` (207) suma esos comprobantes con el local de la decisión, SOLO si: el emisor tiene
--      decisión vigente, receptor_cedula es null, location_id es null y el motivo no tiene NADA más que «sin cédula del
--      receptor» (y, si está, «emisor no conocido…») (`_fe_sin_receptor_motivo_ok`). La regla general no se afloja:
--      un receptor DISTINTO (otra cédula) sigue afuera, y la fila de fe_comprobantes no cambia (estado, motivo, local).
--      La cuenta va por la decisión de gasto por proveedor de la 217 (`fe_emisor_gasto`, que crea la función; precedencia
--      y división 63 como siempre). Entran las ya cargadas y las futuras de ese emisor; «Quitar» las saca (y baja la
--      decisión de gasto que creó, si sigue vigente).
--
-- Reemplaza (R13: guarda de md5 sobre el cuerpo VIVO, leído en PROD en solo lectura el 9-dic con ledger 241, igual al del
-- repo y al de staging): `inv_compras_sincronizar` (226), `inv_cola` (217) y la vista `fe_comprobantes_pl` (207; md5 de
-- pg_get_viewdef). El resto de cada cuerpo queda letra por letra (lo cuida src/shared/api/invCompras.contrato242.test.ts).
-- No toca: Caja (cash_movements, I5), sagrados, Bandeja, pagos, fe_ingestar, fe_comprobantes, fe_conciliacion,
-- fe_gastos_por_cuenta, inv_linea_resolver, pl_cuentas ni la Edge. Ningún dato existente cambia al aplicarla.
-- Vuelta atrás: scripts/sql/242_rollback.sql. Pruebas, mutaciones y medición: scripts/sql/242_pruebas.py.

-- ── 0. Guarda (R13): cuerpos vivos de la 226 / 217 / 207; lo nuevo no existe ──────────────────────────────────
do $guarda242$
declare
  o text;
  h text;
begin
  if to_regprocedure('public._fe_rol_compras()') is null or to_regprocedure('public._fe_puede_local(text)') is null
     or to_regclass('public.fe_emisor_gasto') is null or to_regclass('public.inv_linea_producto') is null then
    raise exception '242: falta la 208 o la 217: se para sin tocar nada';
  end if;
  if to_regprocedure('public.inv_movimiento_factor_compra(uuid,numeric,text)') is not null
     or to_regprocedure('public.inv_servicio_producto_revisar(uuid,text)') is not null
     or to_regprocedure('public.fe_sin_receptor()') is not null
     or to_regprocedure('public.fe_sin_receptor_aceptar(text,text,text,text)') is not null
     or to_regprocedure('public.fe_sin_receptor_quitar(uuid,text)') is not null
     or to_regprocedure('public._fe_sin_receptor_motivo_ok(text)') is not null
     or to_regprocedure('public._inv_factor_compra_regla_baja()') is not null then
    raise exception '242: las funciones de la 242 ya existen: se para sin tocar nada';
  end if;
  -- las TABLAS pueden existir (la vuelta atrás las conserva: decisiones de personas) y se reusan; con otra forma, no
  if to_regclass('public.inv_factor_compra') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_factor_compra'
           and column_name in ('id', 'location_id', 'movimiento_id', 'movimiento_nuevo', 'origen_linea', 'regla_id',
                               'factor_regla', 'factor', 'nota', 'por', 'rol', 'en', 'vigente', 'baja_en', 'motivo_baja')) <> 15 then
    raise exception '242: public.inv_factor_compra existe con otra forma: se para sin tocar nada';
  end if;
  if to_regclass('public.inv_servicio_producto_revisado') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_servicio_producto_revisado'
           and column_name in ('id', 'location_id', 'regla_id', 'producto_id', 'proveedor', 'nota', 'por', 'rol', 'en', 'vigente')) <> 10 then
    raise exception '242: public.inv_servicio_producto_revisado existe con otra forma: se para sin tocar nada';
  end if;
  if to_regclass('public.fe_emisor_sin_receptor') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'fe_emisor_sin_receptor'
           and column_name in ('id', 'location_id', 'cedula', 'cuenta_pl', 'gasto_id', 'nota', 'por', 'rol', 'en', 'vigente',
                               'baja_por', 'baja_en', 'nota_baja')) <> 13 then
    raise exception '242: public.fe_emisor_sin_receptor existe con otra forma: se para sin tocar nada';
  end if;
  for o, h in select x.f, x.h from (values
      ('inv_compras_sincronizar', '11af9493ba403fb82827ecf2b8d15c76'),    -- 226
      ('inv_cola',                '38e6c4317d9a7d788547e7d9f9b48262')) x(f, h) loop   -- 217
    if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = o) is distinct from h then
      raise exception '242: public.% no es la de la 226/217 (md5 distinto): se para sin tocar nada', o;
    end if;
  end loop;
  if md5(pg_get_viewdef('public.fe_comprobantes_pl'::regclass)) is distinct from '73661de5ca35c8d79c9a98eeaeb07f7b' then   -- 207
    raise exception '242: public.fe_comprobantes_pl no es la de la 207 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda242$;

-- ── 1. «Factor solo para esta compra»: el rastro (una por línea de factura y regla) ─────────────────────────────
create table if not exists public.inv_factor_compra (   -- «if not exists»: la vuelta atrás la conserva (decisiones de personas)
  id               uuid        primary key default gen_random_uuid(),
  location_id      text        not null references public.locations (id),
  movimiento_id    uuid        not null references public.inv_movimientos (id),   -- la compra «a confirmar» que se corrigió
  movimiento_nuevo uuid        references public.inv_movimientos (id),            -- la que quedó vigente con este factor
  origen_linea     text        not null check (origen_linea ~ '^fe:'),            -- 'fe:<clave>:<línea>'
  regla_id         uuid        not null references public.inv_linea_producto (id),
  factor_regla     numeric     not null check (factor_regla > 0),                 -- el de la regla (sigue igual)
  factor           numeric     not null check (factor > 0 and factor <= 100000),  -- el de ESTA compra (mismo tope que la regla)
  nota             text        check (nota is null or length(nota) <= 500),
  por              uuid        not null,
  rol              text        not null,
  en               timestamptz not null default now(),
  vigente          boolean     not null default true,
  baja_en          timestamptz,                                                   -- ronda 2: cuándo dejó de aplicarse
  motivo_baja      text,                                                          -- ronda 2: «la regla cambió», otra corrección…
  constraint inv_factor_compra_distinto_chk check (factor <> factor_regla),
  constraint inv_factor_compra_baja_chk check (vigente = (baja_en is null))
);
create unique index if not exists inv_factor_compra_vigente_uq on public.inv_factor_compra (origen_linea, regla_id) where vigente;
comment on table public.inv_factor_compra is
  'Mig 242. «Factor solo para esta compra»: el factor de UNA línea de factura con su regla (un bulto distinto al habitual), sin cambiar la regla. Rastro: quién, rol, cuándo, factor de la regla y el nuevo, movimiento viejo y nuevo. inv_compras_sincronizar lo usa para esa línea mientras la regla sea la misma. La escribe SOLO inv_movimiento_factor_compra.';
alter table public.inv_factor_compra enable row level security;
drop policy if exists inv_factor_compra_leer on public.inv_factor_compra;
create policy inv_factor_compra_leer on public.inv_factor_compra
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public._fe211_puede_local(location_id)));   -- como fe_emisor_gasto (217)
revoke all on table public.inv_factor_compra from public, anon, authenticated;
grant select on table public.inv_factor_compra to authenticated;

-- Ronda 2 (verificador): cuando la regla deja de estar vigente (la cambian o la pasan a cuenta), el factor de una compra
-- atado a ella deja de aplicarse en el mismo momento (la sincronización ya no lo usaba: queda el rastro coherente).
create function public._inv_factor_compra_regla_baja()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  update public.inv_factor_compra f set vigente = false, baja_en = now(), motivo_baja = 'la regla cambió'
   where f.vigente and f.regla_id = new.id;
  return null;
end;
$function$;
revoke all on function public._inv_factor_compra_regla_baja() from public, anon, authenticated;
drop trigger if exists trg_inv_factor_compra_regla_baja on public.inv_linea_producto;
create trigger trg_inv_factor_compra_regla_baja
  after update of vigente on public.inv_linea_producto
  for each row when (old.vigente and not new.vigente)
  execute function public._inv_factor_compra_regla_baja();

-- ── 2. inv_compras_sincronizar: cuerpo de la 226 + los cambios marcados «242» ─────────────────────────────────
create or replace function public.inv_compras_sincronizar(p_local text default null)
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
  v_cero int := 0;   -- 211 (hallazgo 265)
  v_anul jsonb;      -- 212: factura anulada del todo → «…<clave de la nota>»
  v_dev  jsonb;      -- 212: «nota:línea» de una devolución que calza → tope (cantidad de la nota)
  v_tope numeric;    -- 212
  v_anu  int := 0;   -- 212
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  -- 212 (D3, D4, D7): qué facturas quedaron anuladas por sus notas y qué líneas de NC son devolución, de TODAS las notas
  -- cargadas (unidas o de facturas históricas); UNA llamada a _fe_notas para todos los locales
  with n as materialized (
    select * from public._fe_notas(null, null) x where x.vinculo in ('unida', 'historica')
  )
  select coalesce((select jsonb_object_agg(a.factura_id::text, a.clave_fin)
                     from (select distinct on (n.factura_id) n.factura_id, right(n.nota_clave, 10) as clave_fin from n
                            where n.efecto = 'anula' order by n.factura_id, n.nota_recibido desc, n.nota_id) a), '{}'::jsonb),
         coalesce((select jsonb_object_agg(n.nota_id::text || ':' || (l ->> 'linea'), (l ->> 'tope')::numeric)
                     from n cross join lateral jsonb_array_elements(coalesce(n.lineas, '[]'::jsonb)) l
                    where n.efecto = 'devolucion' and n.nota_tipo = 'nota_credito' and (l ->> 'calza')::boolean
                      and (l ->> 'tope')::numeric > 0), '{}'::jsonb)
    into v_anul, v_dev;
  for v_loc in select l.id from public.locations l
                where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id) order by l.id loop
    perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_loc, 208));
    v_keys := '{}';
    for r in
      -- 210: la llave se calcula UNA vez por línea (CTE materializada), solo de los proveedores con alguna regla vigente
      -- en el local, y recién después se cruza con la regla por (proveedor, llave). Antes el plan la calculaba por cada
      -- par (regla × línea del mismo proveedor): con 33 reglas de un proveedor de ~2900 líneas eran ~95 000 llamadas y
      -- pasaba el statement_timeout (8 s) del rol authenticated. Mismas filas, mismas columnas, mismo orden.
      with lin as materialized (
        select c.id as cid, c.clave, c.tipo, c.moneda, c.tipo_cambio, c.emisor_cedula, c.fecha_emision,
               (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
               l.numero_linea, l.cantidad, l.unidad, l.unidad_comercial,
               coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,
               coalesce(l.impuesto_neto, l.impuesto_monto, 0) as imp,
               public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave
          from public.fe_comprobantes_pl c
          join public.fe_lineas l on l.comprobante_id = c.id
         where c.location_id = v_loc and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito')
           and c.emisor_cedula is not null
           and c.fecha_emision is not null   -- 211 (M2): una FE sin fecha no genera movimiento ni tumba el local (inv_cola.sin_fecha)
           and c.emisor_cedula in (select p.proveedor from public.inv_linea_producto p where p.vigente and p.location_id = v_loc)
           and l.cantidad > 0 and coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) > 0
      )
      select lin.cid, lin.clave, lin.tipo, lin.moneda, lin.tipo_cambio, lin.emisor_cedula, lin.fecha,
             (select x.emisor_nombre from public.fe_comprobantes x where x.id = lin.cid) as emisor_nombre,
             lin.numero_linea, lin.cantidad, lin.unidad, lin.unidad_comercial, lin.sub, lin.imp,
             rg.id as regla_id, rg.producto_id,
             coalesce(fc.factor, rg.factor) as factor, fc.id as fc_id   -- 242: «factor solo para esta compra» (si hay) manda
        from lin
        join public.inv_linea_producto rg
          on rg.vigente and rg.location_id = v_loc and rg.proveedor = lin.emisor_cedula and rg.llave = lin.llave
        -- 242: el factor de UNA compra (esa línea, con esa regla); la regla sigue igual para las demás
        left join public.inv_factor_compra fc
          on fc.vigente and fc.regla_id = rg.id and fc.origen_linea = 'fe:' || lin.clave || ':' || lin.numero_linea
       order by lin.fecha_emision, lin.clave, lin.numero_linea
    loop
      v_key := 'fe:' || r.clave || ':' || r.numero_linea || ':r' || r.regla_id || coalesce(':p' || r.fc_id, '');   -- 242
      -- 212 (D3): compra de una factura anulada del todo por sus notas → sale del costo («reemplazado», con la nota) y
      -- no entra; vuelve sola («volvio») cuando deja de estar anulada (nota rechazada, reclasificada o decisión deshecha)
      if r.tipo <> 'nota_credito' and v_anul ? r.cid::text then
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'anulada_nc:' || (v_anul ->> r.cid::text),
               estado_por = v_uid, estado_en = now()
         where m.origen_linea = 'fe:' || r.clave || ':' || r.numero_linea and m.estado <> 'reemplazado';
        get diagnostics v_n = row_count;
        v_anu := v_anu + v_n;
        continue;
      end if;
      v_cant := r.cantidad * r.factor;
      v_cost := round(r.sub / v_cant, 6);
      -- 212 (D4): una línea de NC mueve stock SOLO si es devolución y calza con una línea de su factura; nunca más de lo
      -- comprado (tope). Ajuste de precio, anula, informativa o por decidir: ningún movimiento (el viejo queda «fuera»)
      if r.tipo = 'nota_credito' then
        v_tope := (v_dev ->> (r.cid::text || ':' || r.numero_linea))::numeric;
        if v_tope is null then
          continue;
        end if;
        if v_tope < r.cantidad then
          v_cant := v_tope * r.factor;
          v_key := v_key || ':t' || v_tope::text;
        end if;
      end if;
      -- 211 (hallazgo 265): un costo que redondea a 0 rompía el check de inv_movimientos y abortaba el local entero. Se
      -- salta (no cuenta: su llave no entra a v_keys, así que un movimiento viejo de esa línea queda «fuera») y la lista
      -- inv_cola.costo_cero la muestra para corregir el factor
      if v_cost <= 0 then
        v_cero := v_cero + 1;
        continue;
      end if;
      v_keys := v_keys || v_key;
      if exists (select 1 from public.inv_movimientos m where m.idem_key = v_key) then
        -- ya estaba: si había quedado afuera porque el comprobante salió y volvió, vuelve a contar
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'volvio', estado_por = v_uid, estado_en = now()
         where m.idem_key = v_key and m.estado = 'reemplazado' and (m.motivo_estado = 'fuera' or m.motivo_estado like 'anulada_nc:%')   -- 212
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
      -- 218: la referencia ignora las compras que esta misma corrida va a dejar «reemplazado» (regla cambiada, factura
      -- anulada por sus notas, comprobante fuera del P&L): antes comparaba contra el costo viejo (2-dic: 42 frenadas)
      v_ult := public._inv_costo_referencia(r.producto_id, v_anul);
      -- 242: con «factor solo para esta compra» una persona ya la miró: cuenta (sin la guarda de 3×)
      v_est := case when r.fc_id is not null then 'vigente'
                    when v_ult is not null and (v_crc > v_ult * 3 or v_crc * 3 < v_ult) then 'a_confirmar' else 'vigente' end;
      insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, impuesto_unitario, moneda,
                                          tipo_cambio, fecha, recibido_en, proveedor, proveedor_nombre, origen, origen_linea,
                                          idem_key, fe_comprobante_id, fe_numero_linea, regla_id, factor_usado,
                                          cantidad_original, unidad_original, estado, motivo_estado, creado_por)
      values (v_loc, case when r.tipo = 'nota_credito' then 'nc' else 'compra' end, r.producto_id,
              case when r.tipo = 'nota_credito' then -v_cant else v_cant end, v_cost, round(r.imp / v_cant, 6), r.moneda,
              r.tipo_cambio, r.fecha, null::timestamptz, r.emisor_cedula, r.emisor_nombre, 'fe', 'fe:' || r.clave || ':' || r.numero_linea,
              v_key, r.cid, r.numero_linea, r.regla_id, r.factor, r.cantidad,
              public._inv_unidad(r.unidad, r.unidad_comercial), v_est,
              case when r.fc_id is not null then 'factor solo para esta compra'   -- 242
                   when v_est = 'a_confirmar' then 'factor: el costo se aleja más de 3 veces del último' end, v_uid);
      v_ins := v_ins + 1;
      if v_est = 'a_confirmar' then v_conf := v_conf + 1; end if;
    end loop;
    -- lo de FE que ya no corresponde (regla cambiada a cuenta o desactivada, comprobante reclasificado o rechazado)
    update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fuera', estado_por = v_uid, estado_en = now()
     -- 210: anti-join con hash en vez de recorrer el arreglo por cada fila (v_keys no tiene nulos e idem_key es not null:
     -- mismo resultado que «not (m.idem_key = any (v_keys))»)
     where m.location_id = v_loc and m.origen = 'fe' and m.estado <> 'reemplazado'
       and not exists (select 1 from unnest(v_keys) k(x) where k.x = m.idem_key);
    get diagnostics v_n = row_count;
    v_rem := v_rem + v_n;
    -- foto ↔ FE: solo si hay movimientos de foto en este local
    if exists (select 1 from public.inv_movimientos m where m.location_id = v_loc and m.origen = 'foto') then
      v_conc := public.fe_conciliacion(v_loc, 400);
      with historicas as (
        -- 211: recepciones cuya FE es histórica (anterior al corte): el costo sale de esa FE, no de la foto
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) c
         where c ->> 'estado' = 'fe_historica'
      ), cruzadas as (
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
         -- 226 (318, D-G21-3): «exacta por confirmar» cuenta como cruzada: la foto con líneas se reemplaza YA y cuenta la
         -- FE (un solo movimiento vigente, I3); si después se elige otra recepción, la foto vuelve (fe_descruzada, abajo)
         where c ->> 'document_id' is not null and c ->> 'estado' in ('conciliada', 'montos_distintos', 'exacta_por_confirmar')
           and c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra') and c ->> 'clase' in ('normal', 'otro_local')
      ), fotos as (
        select m.id, m.estado, m.motivo_estado, f.document_id, f.indice,
               exists (select 1 from cruzadas z where z.doc = f.document_id and z.idx = f.indice) as cruzada,
               exists (select 1 from historicas h where h.doc = f.document_id and h.idx = f.indice) as historica   -- 211
          from public.inv_movimientos m join public.inv_foto_lineas f on f.movimiento_id = m.id
         where m.location_id = v_loc and m.origen = 'foto'
      ), a as (
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fe_llego', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and f.cruzada and m.estado <> 'reemplazado' returning 1
      ), a2 as (
        -- 211: foto con FE histórica → «reemplazado» (fe_historica): una sola compra
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fe_historica', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and not f.cruzada and f.historica and m.estado <> 'reemplazado' returning 1
      ), b as (
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'fe_descruzada', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and not f.cruzada and not f.historica   -- 211: «and not f.historica»
                         and m.estado = 'reemplazado' and m.motivo_estado in ('fe_llego', 'fe_historica') returning 1   -- 211: + fe_historica
      )
      select (select count(*) from a) + (select count(*) from a2), (select count(*) from b) into v_n, v_n2;
      v_rem := v_rem + v_n;
      v_rev := v_rev + v_n2;
    end if;
  end loop;
  return jsonb_build_object('resultado', 'ok', 'insertados', v_ins, 'reemplazados', v_rem, 'a_confirmar', v_conf, 'revividos', v_rev,
                            'costo_cero', v_cero, 'anuladas', v_anu);   -- 211 · 212
end;
$function$;
revoke all on function public.inv_compras_sincronizar(text) from public, anon, authenticated;
grant execute on function public.inv_compras_sincronizar(text) to authenticated;
comment on function public.inv_compras_sincronizar(text) is
  'Mig 242 (sobre la 226). Compras de FE al ledger de inventario; la foto con líneas queda reemplazada cuando su FE está conciliada, con montos distintos o «exacta por confirmar» (318); una línea con «factor solo para esta compra» (inv_factor_compra) usa ese factor y entra vigente.';

-- ── 3. «Factor solo para esta compra» (owner, contador y el manager de su local, como «El factor está bien») ──────
-- → { resultado: 'corregido', movimiento, factor, factor_regla, cantidad, costo_crc }
create function public.inv_movimiento_factor_compra(p_id uuid, p_factor numeric, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  v_rol   text := public._fe_rol_compras();
  v_nota  text := nullif(btrim(coalesce(p_nota, '')), '');
  v_m     record;
  v_rg    record;
  v_id    uuid;
  v_nuevo record;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  select m.* into v_m from public.inv_movimientos m where m.id = p_id for update;
  if not found then
    raise exception 'Esa compra no existe' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_m.location_id) then
    raise exception 'Esa compra es de otro local' using errcode = '42501';
  end if;
  if v_m.estado is distinct from 'a_confirmar' or v_m.origen is distinct from 'fe' or v_m.tipo is distinct from 'compra'
     or v_m.regla_id is null then
    raise exception 'Solo una compra de factura electrónica «a confirmar» lleva un factor propio' using errcode = '22023';
  end if;
  select r.* into v_rg from public.inv_linea_producto r where r.id = v_m.regla_id and r.vigente;
  if not found then
    raise exception 'La regla de esta línea cambió: tocá «Actualizar»' using errcode = '22023';
  end if;
  if p_factor is null or p_factor <= 0 or p_factor > 100000 then
    raise exception 'El factor tiene que ser mayor que 0 y hasta 100000' using errcode = '22023';
  end if;
  if p_factor = v_rg.factor then
    raise exception 'Es el mismo factor de la regla: si está bien, tocá «El factor está bien»' using errcode = '22023';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  -- el mismo candado que la sincronización del local (dos toques a la vez: el segundo espera y ve lo que dejó el primero)
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_m.location_id, 208));
  update public.inv_factor_compra f set vigente = false, baja_en = now(), motivo_baja = 'otra corrección de la misma línea'
   where f.vigente and f.origen_linea = v_m.origen_linea;
  insert into public.inv_factor_compra (location_id, movimiento_id, origen_linea, regla_id, factor_regla, factor, nota, por, rol)
  values (v_m.location_id, v_m.id, v_m.origen_linea, v_rg.id, v_rg.factor, p_factor, v_nota, v_uid, v_rol)
  returning id into v_id;
  update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'factor_compra:' || v_id,
         estado_por = v_uid, estado_en = now()
   where m.id = p_id;
  -- la compra se vuelve a armar con la MISMA fórmula de la sincronización (cantidad × factor, costo sin IVA / cantidad)
  perform public.inv_compras_sincronizar(v_m.location_id);
  select m.id, m.cantidad, m.costo_crc, m.factor_usado into v_nuevo
    from public.inv_movimientos m
   where m.origen_linea = v_m.origen_linea and m.estado = 'vigente' and m.idem_key like '%:p' || v_id::text;
  if not found then
    raise exception 'Esa factura ya no cuenta para el costo: no cambió nada' using errcode = '22023';
  end if;
  update public.inv_factor_compra f set movimiento_nuevo = v_nuevo.id where f.id = v_id;
  return jsonb_build_object('resultado', 'corregido', 'id', v_id, 'movimiento', v_nuevo.id, 'factor', v_nuevo.factor_usado,
                            'factor_regla', v_rg.factor, 'cantidad', v_nuevo.cantidad, 'costo_crc', v_nuevo.costo_crc);
end;
$function$;
revoke all on function public.inv_movimiento_factor_compra(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.inv_movimiento_factor_compra(uuid, numeric, text) to authenticated;

-- ── 4. «Es producto, está bien»: la regla revisada sale de «Servicios asociados a un producto» ─────────────────
create table if not exists public.inv_servicio_producto_revisado (
  id          uuid        primary key default gen_random_uuid(),
  location_id text        not null references public.locations (id),
  regla_id    uuid        not null references public.inv_linea_producto (id),
  producto_id uuid        not null references public.inv_productos (id),
  proveedor   text        not null,
  nota        text        check (nota is null or length(nota) <= 500),
  por         uuid        not null,
  rol         text        not null,
  en          timestamptz not null default now(),
  vigente     boolean     not null default true
);
create unique index if not exists inv_servicio_producto_revisado_vigente_uq on public.inv_servicio_producto_revisado (regla_id) where vigente;
comment on table public.inv_servicio_producto_revisado is
  'Mig 242. «Es producto, está bien»: owner o contador revisaron una regla a producto sobre líneas que Hacienda clasifica como servicio y la dejan como está (sale de servicios_producto de inv_cola). No pasa nada a cuenta. Rastro: quién, rol, cuándo, nota. La escribe SOLO inv_servicio_producto_revisar.';
alter table public.inv_servicio_producto_revisado enable row level security;
drop policy if exists inv_servicio_producto_revisado_leer on public.inv_servicio_producto_revisado;
create policy inv_servicio_producto_revisado_leer on public.inv_servicio_producto_revisado
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public._fe211_puede_local(location_id)));   -- como fe_emisor_gasto (217)
revoke all on table public.inv_servicio_producto_revisado from public, anon, authenticated;
grant select on table public.inv_servicio_producto_revisado to authenticated;

-- → { resultado: 'revisado' | 'ya_estaba', id }
create function public.inv_servicio_producto_revisar(p_regla uuid, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_rg   record;
  v_id   uuid;
begin
  -- como la lista de la pantalla (y «Cambiar a cuenta»): owner y contador
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo deciden el owner o el contador' using errcode = '42501';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  select r.* into v_rg from public.inv_linea_producto r where r.id = p_regla and r.vigente;
  if not found then
    raise exception 'Esa asociación ya cambió: tocá «Actualizar»' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('inv-servicio-revisado:' || p_regla::text, 242));
  select v.id into v_id from public.inv_servicio_producto_revisado v where v.vigente and v.regla_id = p_regla;
  if found then
    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_id);
  end if;
  insert into public.inv_servicio_producto_revisado (location_id, regla_id, producto_id, proveedor, nota, por, rol)
  values (v_rg.location_id, v_rg.id, v_rg.producto_id, v_rg.proveedor, v_nota, v_uid, v_rol)
  returning id into v_id;
  return jsonb_build_object('resultado', 'revisado', 'id', v_id);
end;
$function$;
revoke all on function public.inv_servicio_producto_revisar(uuid, text) from public, anon, authenticated;
grant execute on function public.inv_servicio_producto_revisar(uuid, text) to authenticated;

-- ── 5. inv_cola: cuerpo de la 217 + los cambios marcados «242» ────────────────────────────────────────────────
create or replace function public.inv_cola(p_local text default null)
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
  v_corte timestamptz := public.fe_corte_historico();   -- 209
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 400);
  with locs as (
    select l.id from public.locations l where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id)
  ), lin as (
    select c.location_id as loc, c.emisor_cedula as prov, c.clave, c.tipo, c.moneda, c.tipo_cambio, c.id as cid,   -- 212: cid
           (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
           x.emisor_nombre, l.numero_linea, l.codigo_comercial, l.cabys, l.detalle, l.cantidad,
           public._inv_unidad(l.unidad, l.unidad_comercial) as uni,
           public.fe_clase_linea(l.cabys, l.unidad) as clase, l.unidad as unidad_fe,                                 -- 211: con la unidad cruda
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63,       -- 211: D5, una por una
           coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,
           -- 214: desde el corte (firma del dueño, 30-nov) = pendiente; antes = histórico. Sin fecha legible, la de llegada
           coalesce(c.fecha_emision, x.recibido_en) >= v_corte as desde_corte
      from public.fe_comprobantes_pl c
      join locs on locs.id = c.location_id
      join public.fe_comprobantes x on x.id = c.id
      join public.fe_lineas l on l.comprobante_id = c.id
     where c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito') and c.emisor_cedula is not null
  ), lk as (
    select lin.*, public._inv_llave(lin.codigo_comercial, lin.cabys, lin.detalle, lin.uni) as llave from lin
  ), nsx as (
    -- 212: notas de crédito unidas que nunca mueven stock (ajuste de precio, anula —sale la compra—, informativa)
    select distinct x.nota_id from public._fe_notas(null, null) x
     where x.nota_tipo = 'nota_credito' and x.vinculo in ('unida', 'historica') and x.efecto in ('ajuste_precio', 'anula', 'sin_efecto')
  ), es as (
    -- 211: emisores confirmados como proveedor de servicios en el local: sus líneas de servicio toman la cuenta del emisor
    select e.location_id, e.cedula from public.fe_emisor_servicio e where e.vigente and e.es_servicio
  ), eg as (
    -- 217 (§3.4): emisores de gasto en el local: sus líneas sin regla propia van a la cuenta de la decisión
    select g.id, g.location_id, g.cedula, g.cuenta_pl, g.en, g.rol from public.fe_emisor_gasto g
     where g.vigente and g.location_id in (select id from locs)
  ), sin as (
    select lk.* from lk
     where not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       -- 211: la línea de servicio de un emisor confirmado ya tiene cuenta (la del emisor); la división 63 sigue una por una
       and not (lk.clase is not null and not lk.div63
                and exists (select 1 from es where es.location_id = lk.loc and es.cedula = lk.prov))
       -- 212: la línea de una NC que no mueve stock no se ofrece como «producto nuevo»
       and not (lk.tipo = 'nota_credito' and exists (select 1 from nsx where nsx.nota_id = lk.cid))
       -- 217 (§3.4): la línea de un emisor de gasto ya tiene cuenta (la de la decisión); la división 63 sigue una por una
       and not (not lk.div63 and exists (select 1 from eg where eg.location_id = lk.loc and eg.cedula = lk.prov))
  ), grupos as (
    select s.loc, s.prov, s.llave, count(*) as n, max(s.fecha) as ultima_fecha,
           (array_agg(jsonb_build_object('emisor_nombre', s.emisor_nombre, 'codigo', nullif(btrim(coalesce(s.codigo_comercial, '')), ''),
                                         'cabys', s.cabys, 'detalle', s.detalle, 'unidad', s.uni, 'cantidad', s.cantidad,
                                         'moneda', s.moneda, 'costo_linea', case when s.cantidad > 0 and s.sub > 0 then round(s.sub / s.cantidad, 6) end,
                                         'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha,
                                         'clase', s.clase, 'unidad_fe', s.unidad_fe)   -- 211
                      order by (s.tipo = 'nota_credito'), s.fecha desc, s.clave desc, s.numero_linea))[1] as ej
      from sin s
     where s.desde_corte   -- 214: solo las líneas desde el corte son pendientes
     group by s.loc, s.prov, s.llave
  ), hist as (
    -- 214 (D6): líneas anteriores al corte sin asociar, aparte (plegadas en la pantalla). Solo facturas, tiquetes y
    -- facturas de compra: sirven para la serie de precios; una NC no entra al promedio (decisión de la 208)
    select s.loc, s.prov, s.llave, count(*) as n, max(s.fecha) as ultima_fecha,
           (array_agg(jsonb_build_object('emisor_nombre', s.emisor_nombre, 'codigo', nullif(btrim(coalesce(s.codigo_comercial, '')), ''),
                                         'cabys', s.cabys, 'detalle', s.detalle, 'unidad', s.uni, 'cantidad', s.cantidad,
                                         'moneda', s.moneda, 'costo_linea', case when s.cantidad > 0 and s.sub > 0 then round(s.sub / s.cantidad, 6) end,
                                         'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha,
                                         'clase', s.clase, 'unidad_fe', s.unidad_fe)
                      order by s.fecha desc nulls last, s.clave desc, s.numero_linea))[1] as ej
      from sin s
     where not s.desde_corte and s.tipo in ('factura', 'tiquete', 'factura_compra')
     group by s.loc, s.prov, s.llave
  ), fotos as (
    select r ->> 'location_id' as loc, (r ->> 'document_id')::uuid as doc, (r ->> 'indice')::int as idx, r, it.v as item, it.i - 1 as item_i
      from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) r
      join public.documents d on d.id = (r ->> 'document_id')::uuid
      cross join lateral (select case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos' -> (r ->> 'indice')::int
                                      when (r ->> 'indice')::int = 0 then d.raw_json end as el) e
      cross join lateral jsonb_array_elements(case when jsonb_typeof(e.el -> 'items') = 'array' then e.el -> 'items' else '[]'::jsonb end)
           with ordinality it(v, i)
     where r ->> 'estado' in ('recibo_sin_fe', 'falta_fe_vencida') and r ->> 'location_id' is not null
       -- 209: una foto anterior al corte que esperaba una FE («falta FE», con las vencidas) no se ofrece: su FE histórica
       -- nunca se cruza con ella (doble costo). Un «recibo sin FE» (proveedor que no emite FE) sigue entrando (dueño, 30-nov)
       and (r ->> 'estado' = 'recibo_sin_fe' or d.created_at >= v_corte)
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
    -- 214 (D6): histórico, sin antecedentes (no se resuelve desde ahí); la más reciente primero
    'historico', coalesce((select jsonb_agg(h.ej || jsonb_build_object(
                 'location_id', h.loc, 'proveedor', h.prov, 'llave', h.llave, 'lineas', h.n, 'ultima_fecha', h.ultima_fecha)
                 order by h.ultima_fecha desc nulls last, h.n desc, h.loc, h.prov, h.llave) from hist h), '[]'::jsonb),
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
    -- 211 (M2): líneas con regla de una FE sin fecha legible: no entran al costo hasta corregirla
    'sin_fecha', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle)
                 order by lk.clave, lk.numero_linea)
               from lk where lk.fecha is null
                 and exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc
                               and r.proveedor = lk.prov and r.llave = lk.llave)), '[]'::jsonb),
    -- 211 (hallazgo 265): líneas con regla cuyo costo por unidad del producto redondea a 0 (6 decimales): sincronizar
    -- las salta en vez de abortar el local entero; se corrigen cambiando el factor
    'costo_cero', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle,
                 'factor', r.factor, 'producto_id', r.producto_id)
                 order by lk.fecha desc nulls last, lk.clave, lk.numero_linea)
               from lk join public.inv_linea_producto r on r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave
              where lk.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito') and lk.cantidad > 0 and lk.sub > 0
                -- prefiltro exacto: factor ≤ 100000 (check de inv_linea_producto), así que con sub/cantidad ≥ 0,05 el
                -- costo es ≥ 0,0000005 y no redondea a 0; deja pocas líneas para el join con las reglas
                and lk.sub < 0.05 * lk.cantidad
                and round(lk.sub / (lk.cantidad * r.factor), 6) <= 0), '[]'::jsonb),
    -- 211 (D11): reglas vigentes a PRODUCTO sobre líneas que Hacienda clasifica como servicio: nada cambia solo, owner o
    -- contador las pasan a cuenta con «Cambiar» (inv_linea_resolver con la llave de la regla)
    'servicios_producto', coalesce((select jsonb_agg(jsonb_build_object('location_id', r.location_id, 'proveedor', r.proveedor,
                 'emisor_nombre', z.emisor_nombre, 'producto_id', r.producto_id, 'producto', p.nombre, 'clase', z.clase,
                 'lineas', z.n, 'regla_codigo', r.codigo_comercial, 'regla_cabys', r.cabys, 'regla_detalle', r.detalle_norm,
                 'regla_unidad', r.unidad, 'regla_id', r.id)   -- 242: para «Es producto, está bien»
                 order by r.location_id, z.emisor_nombre, p.nombre, r.id)
               from (select lk.loc, lk.prov, lk.llave, min(lk.clase) as clase, count(*) as n, max(lk.emisor_nombre) as emisor_nombre
                       from lk where lk.clase is not null group by lk.loc, lk.prov, lk.llave) z
               join public.inv_linea_producto r on r.vigente and r.location_id = z.loc and r.proveedor = z.prov and r.llave = z.llave
               join public.inv_productos p on p.id = r.producto_id
              -- 242: la regla que owner o contador ya revisaron («Es producto, está bien») sale de la lista
              where not exists (select 1 from public.inv_servicio_producto_revisado v where v.vigente and v.regla_id = r.id)), '[]'::jsonb),
    -- 217 (§3.4, D5): decisiones vigentes de gasto por proveedor; reglas_producto = lo que «pasar también lo anterior» tocaría
    'gastos_emisor', coalesce((select jsonb_agg(jsonb_build_object('decision_id', eg.id, 'location_id', eg.location_id,
                 'proveedor', eg.cedula, 'cuenta', eg.cuenta_pl, 'decidido_en', eg.en, 'rol', eg.rol,
                 'emisor_nombre', (select coalesce(x.emisor_nombre, x.emisor_nombre_comercial) from public.fe_comprobantes x
                                    where x.emisor_cedula = eg.cedula order by x.fecha_emision desc nulls last, x.id limit 1),
                 'reglas_producto', (select count(*) from public.inv_linea_producto r
                                      where r.vigente and r.location_id = eg.location_id and r.proveedor = eg.cedula),
                 'pase_id', (select g.id from public.fe_emisor_gasto_pase g
                              where g.vigente and g.location_id = eg.location_id and g.cedula = eg.cedula))
                 order by eg.location_id, eg.cedula) from eg), '[]'::jsonb),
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
comment on function public.inv_cola(text) is
  'Mig 242 (sobre la 217). Cola de compras: grupos = líneas sin asociar desde el corte FE; historico = anteriores al corte (D6); sin las líneas de un emisor de gasto (§3.4); gastos_emisor = decisiones vigentes; servicios_producto sin las reglas revisadas («Es producto, está bien»). Owner, contador y el manager de su local.';

-- ── 6. FE sin receptor de un emisor que el dueño reconoce → P&L del local ───────────────────────────────────────
create table if not exists public.fe_emisor_sin_receptor (
  id          uuid        primary key default gen_random_uuid(),
  location_id text        not null references public.locations (id),
  cedula      text        not null check (cedula ~ '^[0-9A-Za-z]{9,20}$'),
  cuenta_pl   text        not null references public.pl_cuentas (id),
  gasto_id    uuid        references public.fe_emisor_gasto (id),   -- la decisión de gasto que CREÓ (null si ya estaba)
  nota        text        check (nota is null or length(nota) <= 500),
  por         uuid        not null,
  rol         text        not null,
  en          timestamptz not null default now(),
  vigente     boolean     not null default true,
  baja_por    uuid,
  baja_en     timestamptz,
  nota_baja   text        check (nota_baja is null or length(nota_baja) <= 500),
  constraint fe_emisor_sin_receptor_baja_chk check (vigente = (baja_en is null))
);
-- UNA decisión vigente por emisor (un comprobante sin receptor no se reparte entre locales)
create unique index if not exists fe_emisor_sin_receptor_vigente_uq on public.fe_emisor_sin_receptor (cedula) where vigente;
comment on table public.fe_emisor_sin_receptor is
  'Mig 242. Comprobantes SIN receptor (receptor_cedula null) de un emisor que el owner reconoce: entran a fe_comprobantes_pl con este local (las cargadas y las futuras), a la cuenta de la decisión de gasto (fe_emisor_gasto). Un receptor distinto (otra cédula) sigue afuera. La escriben SOLO fe_sin_receptor_aceptar y fe_sin_receptor_quitar.';
alter table public.fe_emisor_sin_receptor enable row level security;
drop policy if exists fe_emisor_sin_receptor_leer on public.fe_emisor_sin_receptor;
create policy fe_emisor_sin_receptor_leer on public.fe_emisor_sin_receptor
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador'));   -- como fe_comprobantes sin local
revoke all on table public.fe_emisor_sin_receptor from public, anon, authenticated;
grant select on table public.fe_emisor_sin_receptor to authenticated;

-- El motivo de un comprobante sin receptor que se puede aceptar: «sin cédula del receptor» y, a lo sumo, «emisor no
-- conocido…» (los textos EXACTOS de la ingesta). Cualquier otro motivo (otro XML con la misma clave, respuesta de
-- Hacienda distinta, receptor no configurado…) lo deja afuera.
create function public._fe_sin_receptor_motivo_ok(p_motivo text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $function$
  select coalesce(p_motivo, '') <> ''
     and 'sin cédula del receptor' = any (string_to_array(p_motivo, ' · '))
     and not exists (select 1 from unnest(string_to_array(p_motivo, ' · ')) u(x)
                      where u.x not in ('sin cédula del receptor', 'emisor no conocido (cédula sin cargar en emisores conocidos)'));
$function$;
revoke all on function public._fe_sin_receptor_motivo_ok(text) from public, anon, authenticated;
grant execute on function public._fe_sin_receptor_motivo_ok(text) to authenticated;   -- la usa la vista (security_invoker)

-- La vista de la 207 + la rama «sin receptor» (242). security_invoker: cada uno ve lo que su RLS le deja (un comprobante
-- sin local solo lo ven owner y contador; el manager no ve estos).
create or replace view public.fe_comprobantes_pl with (security_invoker = true) as
select c.id, coalesce(k.location_destino, c.location_id, s.location_id) as location_id, c.clave, c.tipo, c.fecha_emision, c.emisor_cedula,
       c.moneda, c.tipo_cambio, c.total_venta_neta, c.total_impuesto, c.total_comprobante,
       case when c.tipo = 'nota_credito' then -1 else 1 end as signo, c.ref_clave
  from public.fe_comprobantes c
  left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
  -- 242: sin receptor, sin local y con decisión vigente del emisor
  left join public.fe_emisor_sin_receptor s
    on s.vigente and s.cedula = c.emisor_cedula
   and c.estado_parseo = 'receptor_distinto' and c.receptor_cedula is null and c.location_id is null
 where (c.estado_parseo = 'ok' or (s.id is not null and public._fe_sin_receptor_motivo_ok(c.motivo)))   -- 242
   and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito')
   and not exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado')
   and coalesce(k.clase, 'normal') in ('normal', 'otro_local');
comment on view public.fe_comprobantes_pl is
  'Mig 242 (sobre la 207). Comprobantes que cuentan para el P&L gerencial (F3 / P&L-mín): sin «otra empresa» ni «personal» (§12.3), sin rechazados por Hacienda, con el local efectivo; más los SIN receptor de un emisor aceptado por el owner (fe_emisor_sin_receptor), con ese local. Solo lectura.';
revoke all on public.fe_comprobantes_pl from public, anon, authenticated;
grant select on public.fe_comprobantes_pl to authenticated;

-- Lista para la pantalla de FE (owner y contador; solo el owner acepta o quita).
-- → { rol, emisores: [{ cedula, nombre, comprobantes, aceptables, otros_motivos, lineas, desde, hasta, monedas, decision }],
--     cuentas: [{ id, nombre }], locales: [{ id, nombre }] }
create function public.fe_sin_receptor()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := (select public.get_my_role())::text;
  v_res jsonb;
begin
  if auth.uid() is null or v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Solo el owner y el contador' using errcode = '42501';
  end if;
  with c as (
    -- ok = entraría al P&L: motivo aceptable, no rechazado por Hacienda, no clasificado «personal» u «otra empresa» (ronda 2)
    select c.id, c.emisor_cedula as ced, c.fecha_emision, c.moneda, c.motivo,
           public._fe_sin_receptor_motivo_ok(c.motivo)
           and not exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado')
           and coalesce((select k.clase from public.fe_clasificaciones k where k.comprobante_id = c.id and k.vigente), 'normal')
               in ('normal', 'otro_local') as ok
      from public.fe_comprobantes c
     where c.estado_parseo = 'receptor_distinto' and c.receptor_cedula is null and c.location_id is null
       and c.emisor_cedula is not null and c.emisor_cedula ~ '^[0-9A-Za-z]{9,20}$'
  ), em as (
    select c.ced, count(*) as n, count(*) filter (where c.ok) as aceptables, count(*) filter (where not c.ok) as otros,
           min(c.fecha_emision) as desde, max(c.fecha_emision) as hasta,
           (select count(*) from public.fe_lineas l where l.comprobante_id = any (array_agg(c.id))) as lineas,
           array_agg(distinct c.moneda order by c.moneda) as monedas
      from c group by c.ced
  ), base as (
    select coalesce(em.ced, d.cedula) as ced, em.n, em.aceptables, em.otros, em.desde, em.hasta, em.lineas, em.monedas, d.*
      from em full join (select * from public.fe_emisor_sin_receptor where vigente) d on d.cedula = em.ced
  )
  select jsonb_build_object(
    'rol', v_rol,
    'emisores', coalesce((select jsonb_agg(jsonb_build_object(
        'cedula', b.ced,
        'nombre', (select coalesce(x.emisor_nombre, x.emisor_nombre_comercial) from public.fe_comprobantes x
                    where x.emisor_cedula = b.ced order by x.fecha_emision desc nulls last, x.id limit 1),
        'comprobantes', coalesce(b.n, 0), 'aceptables', coalesce(b.aceptables, 0), 'otros_motivos', coalesce(b.otros, 0),
        'lineas', coalesce(b.lineas, 0), 'desde', (b.desde at time zone 'America/Costa_Rica')::date,
        'hasta', (b.hasta at time zone 'America/Costa_Rica')::date, 'monedas', coalesce(to_jsonb(b.monedas), '[]'::jsonb),
        'decision', case when b.id is null then null else jsonb_build_object(
                      'id', b.id, 'location_id', b.location_id, 'cuenta', b.cuenta_pl, 'en', b.en, 'rol', b.rol, 'nota', b.nota,
                      'gasto_vigente', exists (select 1 from public.fe_emisor_gasto g where g.vigente and g.location_id = b.location_id
                                                 and g.cedula = b.cedula and g.cuenta_pl = b.cuenta_pl)) end)
        order by (b.id is not null), coalesce(b.n, 0) desc, b.ced) from base b), '[]'::jsonb),
    'cuentas', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'nombre', k.nombre) order by k.orden, k.id)
                           from public.pl_cuentas k where k.activo and k.tipo <> 'costo_ventas'), '[]'::jsonb),
    'locales', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'nombre', l.name) order by l.id)
                           from public.locations l where l.is_active), '[]'::jsonb))
    into v_res;
  return v_res;
end;
$function$;
revoke all on function public.fe_sin_receptor() from public, anon, authenticated;
grant execute on function public.fe_sin_receptor() to authenticated;

-- SOLO owner. → { resultado: 'aceptado' | 'ya_estaba', id, gasto_id, comprobantes, quedan_afuera }
create function public.fe_sin_receptor_aceptar(p_local text, p_cedula text, p_cuenta text, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  v_rol   text := (select public.get_my_role())::text;
  v_ced   text := btrim(coalesce(p_cedula, ''));
  v_cta   text := nullif(btrim(coalesce(p_cuenta, '')), '');
  v_nota  text := nullif(btrim(coalesce(p_nota, '')), '');
  v_prev  public.fe_emisor_sin_receptor%rowtype;
  v_g     public.fe_emisor_gasto%rowtype;
  v_gasto uuid;
  v_creo  uuid;   -- la decisión de gasto que crea esta aceptación (null si ya estaba con esa cuenta)
  v_id    uuid;
  v_ok    integer;
  v_fuera integer;
begin
  if v_uid is null or v_rol is distinct from 'owner' then
    raise exception 'Lo acepta solo el dueño (owner)' using errcode = '42501';
  end if;
  if p_local is null or not exists (select 1 from public.locations l where l.id = p_local) then
    raise exception 'Local inválido' using errcode = '22023';
  end if;
  if v_ced !~ '^[0-9A-Za-z]{9,20}$' then
    raise exception 'Cédula del emisor inválida' using errcode = '22023';
  end if;
  -- una cuenta de GASTO activa (como la 217): lo que es costo de ventas se inventaría
  if v_cta is null or not exists (select 1 from public.pl_cuentas c where c.id = v_cta and c.activo and c.tipo <> 'costo_ventas') then
    raise exception 'Elegí una cuenta de gasto de la lista' using errcode = '22023';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  if not exists (select 1 from public.fe_comprobantes c
                  where c.emisor_cedula = v_ced and c.estado_parseo = 'receptor_distinto'
                    and c.receptor_cedula is null and c.location_id is null) then
    raise exception 'Ese emisor no tiene comprobantes sin receptor' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-sin-receptor:' || v_ced, 242));
  perform pg_advisory_xact_lock(hashtextextended('fe-emisor-gasto:' || p_local || '|' || v_ced, 217));   -- el de la 217
  select * into v_prev from public.fe_emisor_sin_receptor d where d.vigente and d.cedula = v_ced;
  if found and v_prev.location_id = p_local and v_prev.cuenta_pl = v_cta
     and exists (select 1 from public.fe_emisor_gasto g where g.vigente and g.location_id = p_local and g.cedula = v_ced
                   and g.cuenta_pl = v_cta) then
    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_prev.id, 'gasto_id',
      (select g.id from public.fe_emisor_gasto g where g.vigente and g.location_id = p_local and g.cedula = v_ced));
  end if;
  if found then
    -- cambia de local o de cuenta: la anterior queda de baja (y la decisión de gasto que creó, si sigue vigente y es otra)
    update public.fe_emisor_sin_receptor d set vigente = false, baja_por = v_uid, baja_en = now(),
           nota_baja = 'reemplazada por otra decisión (242)'
     where d.id = v_prev.id;
    if v_prev.gasto_id is not null and v_prev.location_id <> p_local then
      update public.fe_emisor_gasto g set vigente = false, reemplazada_por = v_uid, reemplazada_en = now(),
             nota_baja = 'sin receptor: pasó a otro local (242)'
       where g.id = v_prev.gasto_id and g.vigente;
    end if;
  end if;
  -- la cuenta: decisión de gasto por proveedor (217) en ese local; si ya está con esa cuenta, se reusa
  select * into v_g from public.fe_emisor_gasto g where g.vigente and g.location_id = p_local and g.cedula = v_ced;
  -- ronda 2: una decisión de gasto con OTRA cuenta que no creó esta pantalla no se pisa (y «Quitar» no tendría a qué
  -- volver): se niega; se acepta con esa cuenta o se cambia primero en «gasto por proveedor»
  if found and v_g.cuenta_pl <> v_cta and v_g.id is distinct from v_prev.gasto_id then
    raise exception 'Este emisor ya tiene gasto por proveedor en este local a otra cuenta (%): aceptá con esa cuenta o cambiala primero', v_g.cuenta_pl
      using errcode = '22023';
  end if;
  if found and v_g.cuenta_pl = v_cta then
    v_gasto := v_g.id;
  else
    update public.fe_emisor_gasto g set vigente = false, reemplazada_por = v_uid, reemplazada_en = now()
     where g.vigente and g.location_id = p_local and g.cedula = v_ced;
    insert into public.fe_emisor_gasto (location_id, cedula, cuenta_pl, nota, por, rol)
    values (p_local, v_ced, v_cta, left('Sin receptor (242)' || coalesce(' · ' || v_nota, ''), 500), v_uid, v_rol)
    returning id into v_gasto;
    v_creo := v_gasto;
    -- un pase de lo anterior (D5) sigue con la decisión nueva, como en fe_emisor_gasto_confirmar
    update public.fe_emisor_gasto_pase g set decision_id = v_gasto where g.vigente and g.location_id = p_local and g.cedula = v_ced;
  end if;
  insert into public.fe_emisor_sin_receptor (location_id, cedula, cuenta_pl, gasto_id, nota, por, rol)
  values (p_local, v_ced, v_cta, v_creo, v_nota, v_uid, v_rol)
  returning id into v_id;
  -- ronda 2: cuenta lo que de verdad entra (la vista: sin rechazados por Hacienda ni clasificados fuera del P&L)
  select count(v.id), count(*) - count(v.id)
    into v_ok, v_fuera
    from public.fe_comprobantes c
    left join public.fe_comprobantes_pl v on v.id = c.id
   where c.emisor_cedula = v_ced and c.estado_parseo = 'receptor_distinto' and c.receptor_cedula is null and c.location_id is null;
  return jsonb_build_object('resultado', 'aceptado', 'id', v_id, 'gasto_id', v_gasto, 'gasto_nuevo', v_creo is not null,
                            'comprobantes', v_ok, 'quedan_afuera', v_fuera);
end;
$function$;
revoke all on function public.fe_sin_receptor_aceptar(text, text, text, text) from public, anon, authenticated;
grant execute on function public.fe_sin_receptor_aceptar(text, text, text, text) to authenticated;

-- SOLO owner, con nota. Saca del P&L los comprobantes sin receptor de ese emisor (los de la fila no cambian) y baja la
-- decisión de gasto que CREÓ la aceptación (no una que ya estaba), si sigue vigente con esa cuenta. → { resultado: 'quitado', gasto_bajado }
create function public.fe_sin_receptor_quitar(p_id uuid, p_nota text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := (select public.get_my_role())::text;
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_d    public.fe_emisor_sin_receptor%rowtype;
  v_n    integer;
begin
  if v_uid is null or v_rol is distinct from 'owner' then
    raise exception 'Lo quita solo el dueño (owner)' using errcode = '42501';
  end if;
  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then
    raise exception 'Escribí por qué (entre 3 y 500 letras)' using errcode = '22023';
  end if;
  select * into v_d from public.fe_emisor_sin_receptor d where d.id = p_id for update;
  if not found or not v_d.vigente then
    raise exception 'Esa decisión ya no está vigente: tocá «Actualizar»' using errcode = '22023';
  end if;
  update public.fe_emisor_sin_receptor d set vigente = false, baja_por = v_uid, baja_en = now(), nota_baja = v_nota
   where d.id = p_id;
  update public.fe_emisor_gasto g set vigente = false, reemplazada_por = v_uid, reemplazada_en = now(),
         nota_baja = left('Sin receptor quitado (242) · ' || v_nota, 500)
   where g.id = v_d.gasto_id and g.vigente and g.cuenta_pl = v_d.cuenta_pl;
  get diagnostics v_n = row_count;
  return jsonb_build_object('resultado', 'quitado', 'gasto_bajado', v_n > 0);
end;
$function$;
revoke all on function public.fe_sin_receptor_quitar(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_sin_receptor_quitar(uuid, text) to authenticated;
