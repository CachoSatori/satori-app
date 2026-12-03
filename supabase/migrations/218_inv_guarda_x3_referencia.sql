-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 218 · Guarda ×3 del costo: la referencia ignora las compras que ya no cuentan          ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Problema (prod, 2-dic, cola P0 ítem 5): después de corregir 17 reglas del catálogo, 42 compras quedaron «a confirmar»
-- («factor: el costo se aleja más de 3 veces del último») aunque el factor nuevo estaba bien.
--
-- Causa: inv_compras_sincronizar recorre las líneas por fecha de emisión y, para cada compra nueva, toma como referencia
-- la última compra «vigente» del artículo. Cuando una regla cambia (inv_linea_resolver deja la vieja vigente = false y
-- llama a sincronizar en la misma transacción), las compras hechas con la regla VIEJA siguen «vigente» hasta que el bucle
-- llega a SU línea (regla_nueva) o al final («fuera»). Entonces las líneas más viejas se comparan contra la compra más
-- nueva de la regla vieja, con el costo equivocado, y quedan frenadas. Lo mismo con una factura anulada por sus notas
-- (anulada_nc, se marca al llegar a su línea) o un comprobante que salió del P&L (rechazado, reclasificado: «fuera»).
-- Reconstrucción en prod (solo lectura, 3-dic): 42 compras frenadas por esa referencia vieja; con la de abajo, ninguna.
--
-- Arreglo: la referencia sale de UNA función, public._inv_costo_referencia(producto, anuladas), que es la consulta de
-- siempre (última compra «vigente» del artículo por fecha, creado_en, id) + una condición para las compras de FE: cuenta
-- solo si (a) su regla sigue vigente, (b) su factura no está anulada por sus notas en esta corrida (v_anul, 212) y
-- (c) su comprobante sigue en fe_comprobantes_pl en el mismo local. Son exactamente las compras que la corrida va a dejar
-- «reemplazado» (regla_nueva, anulada_nc, fuera). Las de foto no cambian. inv_foto_confirmar usa la misma función (sin
-- anuladas: fuera de una corrida, una anulada ya está «reemplazado»).
-- En régimen (fuera de una corrida) no hay ninguna compra vigente de FE con la regla reemplazada o fuera del P&L (prod,
-- 3-dic: 0 y 0), así que la referencia es la misma que antes; cambia solo a mitad de una corrida.
-- Límite consciente: si la regla se corrige a un factor EQUIVOCADO y el artículo no tiene otra compra que cuente, la base
-- ya no frena (no hay referencia). Lo avisa la pantalla antes de guardar («se aleja más de 3 veces del último»).
-- No toca tablas, índices, permisos, inv_linea_resolver ni las compras ya «a confirmar» (no se reevalúan).
-- Guarda (R13): si un cuerpo vivo no es el medido (md5 sin espacios, leído en PROD en solo lectura el 3-dic, ledger 217,
-- y en la base local con HASTA=217) o la función nueva ya existe, se para sin tocar nada.
-- Vuelta atrás: scripts/sql/218_rollback.sql. Pruebas: scripts/sql/218_pruebas.py (batería con mutaciones y P2).

-- ── 0. Guarda: los dos cuerpos vivos tienen que ser los de la 212 y la 209, y lo nuevo no puede existir ───────────
do $guarda218$
begin
  if to_regprocedure('public.inv_compras_sincronizar(text)') is null
     or to_regprocedure('public.inv_foto_confirmar(uuid,integer,integer,text,uuid,numeric,numeric,numeric,text,numeric)') is null
     or to_regclass('public.fe_comprobantes_pl') is null or to_regclass('public.inv_linea_producto') is null then
    raise exception '218: falta la 208/209/212 (inv_compras_sincronizar / inv_foto_confirmar / fe_comprobantes_pl): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is not null then
    raise exception '218: public._inv_costo_referencia ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_compras_sincronizar') is distinct from '4a3afc496874782d19c5d8d9b095d0be' then
    raise exception '218: public.inv_compras_sincronizar no es la de la 212 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_foto_confirmar') is distinct from 'ed8ecefa53818cf39125ba87694443d2' then
    raise exception '218: public.inv_foto_confirmar no es la de la 209 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda218$;

-- ── 1. La referencia de la guarda ×3 ──────────────────────────────────────────────────────────────────────────
-- p_anul: { "<id de factura>": … } de las facturas anuladas del todo por sus notas (el v_anul de la 212); '{}' fuera de
-- una corrida. Sin security definer: la llaman solo funciones security definer (corre con su dueño); nadie más la ejecuta.
create function public._inv_costo_referencia(p_producto uuid, p_anul jsonb default '{}'::jsonb)
returns numeric
language sql
stable
set search_path = public, pg_temp
as $function$
  select m.costo_crc
    from public.inv_movimientos m
   where m.producto_id = p_producto and m.tipo = 'compra' and m.estado = 'vigente'
     and (m.origen <> 'fe'
          or (exists (select 1 from public.inv_linea_producto rg where rg.id = m.regla_id and rg.vigente)
              and not (coalesce(p_anul, '{}'::jsonb) ? m.fe_comprobante_id::text)
              and exists (select 1 from public.fe_comprobantes_pl c
                           where c.id = m.fe_comprobante_id and c.location_id = m.location_id)))
   order by m.fecha desc, m.creado_en desc, m.id desc
   limit 1
$function$;
comment on function public._inv_costo_referencia(uuid, jsonb) is
  'Mig 218. Costo de referencia de la guarda ×3: última compra vigente del artículo que sigue contando (de FE: regla vigente, factura no anulada por sus notas, comprobante en el P&L del mismo local). La usan inv_compras_sincronizar e inv_foto_confirmar.';
revoke all on function public._inv_costo_referencia(uuid, jsonb) from public, anon, authenticated;

-- ── 2. inv_compras_sincronizar: cuerpo de la 212 + el cambio marcado «218» ───────────────────────────────────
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
             rg.id as regla_id, rg.producto_id, rg.factor
        from lin
        join public.inv_linea_producto rg
          on rg.vigente and rg.location_id = v_loc and rg.proveedor = lin.emisor_cedula and rg.llave = lin.llave
       order by lin.fecha_emision, lin.clave, lin.numero_linea
    loop
      v_key := 'fe:' || r.clave || ':' || r.numero_linea || ':r' || r.regla_id;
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
      with historicas as (
        -- 211: recepciones cuya FE es histórica (anterior al corte): el costo sale de esa FE, no de la foto
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) c
         where c ->> 'estado' = 'fe_historica'
      ), cruzadas as (
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
         where c ->> 'document_id' is not null and c ->> 'estado' in ('conciliada', 'montos_distintos')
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

-- ── 3. inv_foto_confirmar: cuerpo de la 209 + el cambio marcado «218» ─────────────────────────────────────────
create or replace function public.inv_foto_confirmar(p_document_id uuid, p_indice integer, p_item integer, p_destino text,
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
  -- 209: una foto anterior al corte que esperaba una FE no se confirma (su FE histórica nunca se cruza con ella: el costo
  -- entraría dos veces). Un «recibo sin FE» sí (el estado es el de la conciliación, como arriba)
  if v_rec ->> 'estado' <> 'recibo_sin_fe'
     and (select d.created_at from public.documents d where d.id = p_document_id) < public.fe_corte_historico() then
    raise exception 'Esa foto es anterior al corte de facturas históricas: su costo sale de la factura electrónica, no de la foto' using errcode = '22023';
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
  v_ult := public._inv_costo_referencia(p_producto, '{}'::jsonb);   -- 218: la misma referencia que inv_compras_sincronizar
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
