-- 226_rollback · vuelve fe_cruce_resolver al cuerpo de la 209 e inv_compras_sincronizar al de la 218, tal cual; saca
-- _fe_cruce_aplicar, _fe_gemelas, fe_cruce_gemelas y fe_cruce_gemelas_confirmar; deja el check de fe_cruces.metodo
-- como antes. Una transacción. Las decisiones de personas NO se borran (SPEC-flujo-compras-stock §3.3, regla 2): las
-- filas con método «exacta» o «exacta_lote» pasan a «manual» con una marca en la nota (siguen vigentes, misma pareja).
-- Datos de inventario: no se tocan acá. La foto que la 226 dejó «reemplazado» (fe_llego) por una «exacta por confirmar»
-- vuelve sola a «vigente» (fe_descruzada) en la próxima corrida de inv_compras_sincronizar con el cuerpo de la 218.
-- Junto con esto, un PR que saque supabase/migrations/226_*.sql de main SOLO si la 226 no llegó al ledger (regla 10).
begin;
do $guarda226rb$
begin
  if to_regprocedure('public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)') is null then
    raise exception '226_rollback: la 226 no está (falta _fe_cruce_aplicar): no se toca nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_compras_sincronizar(text)'::regprocedure) is distinct from '11af9493ba403fb82827ecf2b8d15c76'
     or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
          where p.oid = 'public.fe_cruce_resolver(uuid,text,uuid,integer,text)'::regprocedure) is distinct from '5ba72865c1aeffac1b851f3e2b763d0a' then
    raise exception '226_rollback: los cuerpos vivos no son los de la 226 (¿otra migración los cambió después?): no se toca nada';
  end if;
end
$guarda226rb$;

-- 1. decisiones con método nuevo → manual, con la marca (la nota tiene tope de 500)
update public.fe_cruces x
   set metodo = 'manual',
       nota = left(coalesce(nullif(btrim(x.nota), '') || ' · ', '') || '[226: era ' || x.metodo || ']', 500)
 where x.metodo in ('exacta', 'exacta_lote');
alter table public.fe_cruces drop constraint fe_cruces_metodo_check;
alter table public.fe_cruces add constraint fe_cruces_metodo_check check (metodo in ('clave', 'cedula_total_fecha', 'manual'));
comment on column public.fe_cruces.metodo is null;

-- 2. fe_cruce_resolver: cuerpo de la 209, tal cual
create or replace function public.fe_cruce_resolver(p_comprobante_id uuid, p_decision text, p_document_id uuid default null,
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
  -- 209: un histórico (emitido antes del corte) solo cuenta para precios y costos
  if coalesce(v_c.fecha_emision, v_c.recibido_en) < public.fe_corte_historico() then
    raise exception 'Ese comprobante es histórico (anterior al corte): solo cuenta para precios y costos, no se cruza' using errcode = '22023';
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
comment on function public.fe_cruce_resolver(uuid, text, uuid, integer, text) is null;

-- 3. inv_compras_sincronizar: cuerpo de la 218, tal cual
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
comment on function public.inv_compras_sincronizar(text) is null;

-- 4. lo nuevo
drop function public.fe_cruce_gemelas_confirmar(uuid, uuid, integer, uuid, uuid, integer);
drop function public.fe_cruce_gemelas(text);
drop function public._fe_cruce_aplicar(uuid, text, uuid, integer, text, text);
drop function public._fe_gemelas(jsonb);
commit;
