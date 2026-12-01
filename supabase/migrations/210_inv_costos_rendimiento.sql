-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 210 · Costos: rendimiento de inv_compras_sincronizar (y resolver) e inv_avisos_precio ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Problema (prod, 30-nov ~23:37–23:41 CR): en Inventario → «Líneas y costos», al aceptar sugerencias salía «Se frenó en
-- la línea N: No se pudo guardar la asociación». /rpc/inv_linea_resolver y /rpc/inv_compras_sincronizar devolvían 500
-- con «canceling statement due to statement timeout» (rol authenticated: statement_timeout = 8 s).
--
-- Causa (medida en prod, solo lectura, con ~1151 FE y ~5594 líneas después de la carga histórica de la 209): la consulta
-- del bucle de inv_compras_sincronizar cruzaba la regla con la línea por `rg.llave = _inv_llave(línea…)`. El plan arranca
-- por las reglas vigentes y, por cada regla, recorre TODAS las líneas de ese proveedor calculando la llave de nuevo
-- (_inv_llave, _inv_unidad e _inv_norm tienen `set search_path`: no se «inlinean», cada llamada cuesta ~70 µs). Con 33
-- reglas de un mismo proveedor de ~2900 líneas: ~95 000 llamadas ≈ 7,4 s solo en esa consulta; cada regla nueva lo
-- empeora (trabajo reglas × líneas). inv_linea_resolver la llama al final, así que también se pasaba de 8 s.
--
-- Arreglo, SIN cambiar el comportamiento (mismas filas, mismo orden, mismos movimientos y estados):
--   1. La llave se calcula UNA vez por línea (CTE materializada) y solo de proveedores que tienen alguna regla vigente
--      en el local; después se cruza con la regla por igualdad (proveedor, llave). Las funciones ya no se llaman por par
--      regla × línea. Ojo (verificador, EXPLAIN de prod): sin estadísticas de inv_linea_producto el plan usa el índice
--      solo por location_id y compara proveedor y llave como filtro del join (texto contra texto, barato); por eso la
--      210 termina con `analyze public.inv_linea_producto` (§3), para que el planificador vea cuántas reglas hay.
--   2. «Lo que ya no corresponde»: `not (idem_key = any (v_keys))` (recorre el arreglo entero por cada movimiento,
--      movimientos × claves) pasa a un anti-join `not exists (… unnest(v_keys) …)`. v_keys nunca tiene nulos e
--      idem_key es not null, así que el resultado es el mismo.
-- Ronda 2 (verificador, P1): inv_avisos_precio (208) tardaba en prod 2,4 s de promedio y 7,6 s de máximo
-- (pg_stat_statements): llamaba a _fe_puede_local por cada movimiento. Ahora el permiso se evalúa una vez por local
-- (arreglo `v_locs`, calculado una vez; `x.location_id = any (v_locs)`), con la misma semántica: owner y contador todos; manager solo los suyos;
-- el resto 42501 (la primera comprobación no cambia).
-- El resto de los dos cuerpos queda letra por letra (lo cuida src/shared/api/invCompras.contrato210.test.ts). No toca
-- inv_linea_resolver, ni tablas, ni índices, ni permisos (create or replace conserva dueño y grants; igual se repiten).
-- Guarda (R13): si un cuerpo vivo no es el de la 208 (md5 medidos en prod y staging, ledger 209), se para sin tocar nada.
-- Vuelta atrás: scripts/sql/210_rollback.sql (vuelve los dos cuerpos de la 208 tal cual). Pruebas y medición:
-- scripts/sql/210_pruebas.py (arma 210_pruebas.sql: equivalencia antes/después con datos ficticios + tiempos).

-- ── 0. Guarda: los dos cuerpos vivos tienen que ser los de la 208 (y así no corre dos veces) ──────────────
do $guarda210$
begin
  if to_regprocedure('public.inv_compras_sincronizar(text)') is null
     or to_regprocedure('public.inv_linea_resolver(text,text,text,text,text,text,text,uuid,numeric,text)') is null
     or to_regprocedure('public._inv_llave(text,text,text,text)') is null
     or to_regprocedure('public.inv_avisos_precio(text,numeric)') is null then
    raise exception '210: falta la 208 (inv_compras_sincronizar / inv_linea_resolver / _inv_llave / inv_avisos_precio)';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_compras_sincronizar') is distinct from '6ca4ff661d71ce34ab0521a180b20783' then
    raise exception '210: public.inv_compras_sincronizar no es la de la 208 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_avisos_precio') is distinct from '1d804c8448c4d97e3bb69ee4118e5db1' then
    raise exception '210: public.inv_avisos_precio no es la de la 208 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda210$;

-- ── 1. inv_compras_sincronizar: cuerpo de la 208 + los dos cambios marcados «210» ────────────────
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
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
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
           and c.emisor_cedula in (select p.proveedor from public.inv_linea_producto p where p.vigente and p.location_id = v_loc)
           and l.cantidad > 0 and coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) > 0
      )
      select lin.cid, lin.clave, lin.tipo, lin.moneda, lin.tipo_cambio, lin.emisor_cedula, lin.fecha,
             (select x.emisor_nombre from public.fe_comprobantes x where x.id = lin.cid) as emisor_nombre,
             lin.numero_linea, lin.cantidad, lin.unidad, lin.unidad_comercial, lin.sub, lin.imp,
             rg.id as regla_id, rg.producto_id, rg.factor
        from lin
        join public.inv_linea_producto rg
          on rg.vigente and rg.location_id = v_loc and rg.proveedor = lin.emisor_cedula and rg.llave = lin.llave
       order by lin.fecha_emision, lin.clave, lin.numero_linea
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
     -- 210: anti-join con hash en vez de recorrer el arreglo por cada fila (v_keys no tiene nulos e idem_key es not null:
     -- mismo resultado que «not (m.idem_key = any (v_keys))»)
     where m.location_id = v_loc and m.origen = 'fe' and m.estado <> 'reemplazado'
       and not exists (select 1 from unnest(v_keys) k(x) where k.x = m.idem_key);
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

-- ── 2. inv_avisos_precio: cuerpo de la 208 + el permiso por local (marcado «210») ───────────────
create or replace function public.inv_avisos_precio(p_local text default null, p_umbral numeric default 8)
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
  -- 210: los locales que puede ver, calculados UNA vez (arreglo: no depende del plan ni de las estadísticas)
  v_locs text[] := array(select l.id from public.locations l where public._fe_puede_local(l.id));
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
       -- 210: el permiso se evalúa UNA vez por local (v_locs), no por cada movimiento (~0,3 ms c/u). location_id es
       -- NOT NULL con FK a locations: mismo conjunto de filas que «_fe_puede_local(x.location_id)».
       and x.location_id = any (v_locs)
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

-- ── 3. Estadísticas de inv_linea_producto (nunca analizada: el autovacuum no llega con < 50 filas) ──
analyze public.inv_linea_producto;
