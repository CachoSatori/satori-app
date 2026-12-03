-- 212_rollback · vuelta atrás de la mig 212 (NC por referencia). Una transacción. NO borra el .sql de la 212 del repo
-- (regla 10) ni las tablas `fe_referencias` y `fe_nota_decisiones` (decisiones de personas: quedan sin uso y la 212 las
-- reusa si se reaplica). Restaura, LETRA POR LETRA, los cuerpos de la 211 (`fe_conciliacion`, `inv_cola`,
-- `inv_compras_sincronizar`, `fe_gastos_por_cuenta`) y de la 201 (`fe_ingestar`), y borra las funciones nuevas.
-- Movimientos: las compras que la 212 sacó del costo por factura anulada (`anulada_nc:…`) pasan a «fuera» para que el
-- primer «Actualizar» con el cuerpo viejo las devuelva («volvio»); los `nc` con tope (`…:t<cant>`) salen solos en ese
-- «Actualizar» y vuelve el `nc` de siempre. Solo cambia estado/motivo (lo permite _inv_movimientos_solo_estado). Nada en Caja.
-- Ritual (regla 7): leer el ref antes de correrlo. Con firma del dueño.
begin;
-- ── fe_conciliacion (211) ──
create or replace function public.fe_conciliacion(p_location_id text default null, p_dias integer default 120)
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
  v_corte timestamptz := public.fe_corte_historico();   -- 209: el corte se lee UNA vez (fe_ajustes)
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
       -- 209: lo emitido ANTES del corte es histórico (solo precios y costos): no entra al cruce, a la cola ni a los pagos
       and coalesce(c.fecha_emision, c.recibido_en) >= v_corte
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
  -- 211: ¿TODAS las líneas de la factura son de servicio o gasto (fe_clase_linea)? UNA pasada agregada sobre fe_lineas
  -- de las facturas del período que siguen abiertas (sin base); una factura sin líneas no es de servicio
  srv as (
    select l.comprobante_id as cid, bool_and(public.fe_clase_linea(l.cabys, l.unidad) is not null) as todas
      from public.fe_lineas l
     where l.comprobante_id in (select f.id from f where f.base is null)
     group by l.comprobante_id
  ),
  -- 211: decisión vigente «proveedor de servicios» por local y cédula del emisor (fe_emisor_servicio)
  esv as (
    select e.location_id, e.cedula, e.es_servicio, e.pago from public.fe_emisor_servicio e where e.vigente
  ),
  -- (rendimiento) todo lo que decide el estado de cada factura, en UNA fila por factura con joins por llave (hash);
  -- la lateral de abajo queda solo con expresiones, sin recorrer tablas por fila
  fx0 as (
    select f.id as fid, m.cid as m_cid, m.decision as m_decision, m.d_viva as m_d_viva, m.d_total as m_d_total, m.nota as m_nota,
           m.document_id as m_doc, m.idx as m_idx, kn.n as kn_n, k1.document_id as k1_doc, k1.idx as k1_idx, k1.total as k1_total,
           a.cid as a_cid, a.document_id as a_doc, a.idx as a_idx, a.total as a_total, cn.n as cn_n, rf.hay as rf_hay,
           s.todas as s_todas, ev.es_servicio as es_servicio, ev.pago as es_pago   -- 211
      from f
      left join mm m on m.cid = f.id
      left join mkn kn on kn.cid = f.id
      left join mk1 k1 on k1.cid = f.id and kn.n = 1
      left join auto a on a.cid = f.id
      left join ccn cn on cn.cid = f.id
      left join refact rf on rf.id = f.id   -- solo llega a usarse si no hubo decisión, clave ni candidatos (orden del case)
      left join srv s on s.cid = f.id                                                       -- 211
      left join esv ev on ev.location_id = f.el and ev.cedula = f.emisor_cedula             -- 211
  ),
  -- estado final de cada factura
  fe as (
    select f.*, x.estado, x.motivo, x.metodo, x.document_id, x.idx, x.d_total,
           case when x.d_total is not null then x.d_total - f.esperado end as diferencia,
           coalesce(j.s_todas, false) as servicio   -- 211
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
               -- 211: todas sus líneas son de servicio. Emisor confirmado y pagado por banco → estado final sin recepción;
               -- sin decisión → «por confirmar». Solo reemplaza a espera_recepcion / fe_sin_recepcion (va después de todo
               -- lo demás). Pago por Caja o «no es de servicios» → flujo normal
               when j.s_todas and j.es_servicio and j.es_pago = 'banco' then 'servicio_sin_recepcion'
               when j.s_todas and j.es_servicio is null then 'servicio_por_confirmar'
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
                when hr.hist then c1.tipo   -- 209: nota de una factura histórica: no se manda a revisar
                else 'para_revisar' end as estado,
           case when c1.estado_parseo <> 'ok' then 'lectura de la FE: ' || coalesce(c1.motivo_parseo, 'revisar')
                when c1.tipo = 'otro' then 'tipo de comprobante no previsto'
                when nc.fact_id is null and c1.clase not in ('otra_empresa', 'personal') and c1.hacienda is distinct from 'rechazado' and hr.hist
                  then 'nota de una factura histórica (anterior al corte): no entra al cruce'
                when nc.fact_id is null and c1.clase not in ('otra_empresa', 'personal') and c1.hacienda is distinct from 'rechazado'
                  then 'nota sin su factura en el período (o en otra moneda)' end as motivo
      from c1 left join nc on nc.id = c1.id
      -- 209: ¿la factura a la que apunta la nota es histórica?
      left join lateral (select true as hist from public.fe_comprobantes h
                          where h.clave = c1.ref_clave and coalesce(h.fecha_emision, h.recibido_en) < v_corte) hr on true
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
             'pago_via', case when fe2.g_mov is not null then 'grupo' when fe2.d_mov is not null then 'recepcion'
                              when fe2.estado = 'servicio_sin_recepcion' then 'banco' end,   -- 211: por banco, fuera de Caja
             'servicio', fe2.servicio,   -- 211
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
             'pago_movimiento', null, 'pago_estado', null, 'pago_via', null, 'pagada_con_nc_posterior', false,
             'servicio', false   -- 211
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
  -- 211: fotos sin pareja en el cruce ↔ FE HISTÓRICAS (anteriores al corte). Solo lectura: no escribe nada ni toca
  -- pagos, y la FE histórica sigue fuera del cruce (209). Candidatas: factura, tiquete o factura de compra leída «ok», no
  -- rechazada por Hacienda ni reclasificada a «otra empresa» o «personal»; total esperado = factura − NC (+ ND)
  hc as (
    select h.id, h.clave, regexp_replace(coalesce(h.emisor_cedula, ''), '\D', '', 'g') as ced, h.moneda,
           h.total_comprobante as total, h.consecutivo, coalesce(h.emisor_nombre, h.emisor_nombre_comercial) as emisor_nombre,
           coalesce(case when k.clase = 'otro_local' then k.location_destino end, h.location_id) as el,
           coalesce((h.fecha_emision at time zone 'America/Costa_Rica')::date, (h.recibido_en at time zone 'America/Costa_Rica')::date) as f_em
      from public.fe_comprobantes h
      left join public.fe_clasificaciones k on k.comprobante_id = h.id and k.vigente
     where coalesce(h.fecha_emision, h.recibido_en) < v_corte
       and h.tipo in ('factura', 'tiquete', 'factura_compra') and h.estado_parseo = 'ok'
       and coalesce(k.clase, 'normal') not in ('otra_empresa', 'personal')
       and not exists (select 1 from public.fe_respuestas x where x.clave = h.clave and x.mensaje = 'rechazado')
  ),
  hn as (
    select n.ref_clave, n.moneda,
           sum(case when n.tipo = 'nota_credito' then -coalesce(n.total_comprobante, 0) else coalesce(n.total_comprobante, 0) end) as aj
      from public.fe_comprobantes n
     where n.tipo in ('nota_credito', 'nota_debito') and n.estado_parseo = 'ok' and n.ref_clave in (select hc.clave from hc)
       and not exists (select 1 from public.fe_respuestas x where x.clave = n.clave and x.mensaje = 'rechazado')
     group by n.ref_clave, n.moneda
  ),
  -- regla 1: misma clave · regla 2 (foto sin clave): misma cédula, mismo local (o foto sin local), misma moneda, total
  -- dentro del margen de la 207 (el del proveedor, si tiene) y fecha de la foto a 7 días o menos de la emisión (D10)
  hm0 as (
    select r.document_id, r.idx, h.id as hid, 0 as regla, abs(r.f_rec - h.f_em) as dist,
           abs(coalesce(r.total, 0) - coalesce(h.total, 0)) as dif, r.created_at
      from rec r join hc h on h.clave = r.clave
     where r.cid is null and not r.en_revision
    union all
    select r.document_id, r.idx, h.id, 1, abs(r.f_rec - h.f_em), abs(r.total - (coalesce(h.total, 0) + coalesce(hn.aj, 0))), r.created_at
      from rec r
      join hc h on r.clave is null and h.ced = r.cedula and h.moneda = r.moneda
      left join hn on hn.ref_clave = h.clave and hn.moneda = h.moneda
      left join public.proveedor_compras_config g on g.supplier_id = r.dsup and g.location_id = r.dl
     where r.cid is null and not r.en_revision and r.total is not null
       and (r.dl is null or r.dl = h.el)
       and abs(r.f_rec - h.f_em) <= 7
       and abs(r.total - (coalesce(h.total, 0) + coalesce(hn.aj, 0)))
           <= greatest(abs(coalesce(h.total, 0)) * coalesce(g.margen_pct, 1) / 100,
                       coalesce(g.margen_min, case when h.moneda = 'CRC' then 100 else 1 end))
  ),
  -- 211 (ronda 2): 1 a 1 — cada FE histórica se queda con UNA foto: la de su clave; si no, la más cercana en fecha y
  -- después en monto (desempate: la foto más vieja). Las otras fotos que calzaban con esa FE siguen como estaban
  hm as (
    select distinct on (hm0.hid) hm0.document_id, hm0.idx, hm0.hid
      from hm0
     order by hm0.hid, hm0.regla, hm0.dist, hm0.dif, hm0.created_at, hm0.document_id, hm0.idx
  ),
  hfoto as (select hm.hid, count(*) as n from hm group by hm.hid),
  -- por foto: cuántas históricas posibles y, si es UNA y esa FE tiene UNA sola foto, cuál es (no se elige a mano)
  hres as (
    select x.document_id, x.idx, x.n, case when x.n = 1 and hf.n = 1 then x.hid end as hid
      from (select hm.document_id, hm.idx, count(*) as n, min(hm.hid::text)::uuid as hid from hm group by hm.document_id, hm.idx) x
      left join hfoto hf on hf.hid = x.hid
  ),
  recj as (
    select jsonb_build_object(
             'document_id', r.document_id, 'indice', r.idx, 'movimiento', r.mov, 'location_id', r.dl, 'supplier_id', r.dsup,
             'proveedor', r.proveedor, 'cedula', r.cedula, 'numero', r.numero, 'clave_fin', right(r.clave, 10),
             'fecha', r.f_rec, 'total', r.total, 'moneda', r.moneda, 'pago_estado', r.pstatus,
             'comprobante_id', r.cid,
             'estado', case when r.cid is not null then r.estado_fe
                            when r.en_revision then 'para_revisar'
                            when hr.n > 0 then 'fe_historica'                       -- 211: si la FE existe, manda la FE
                            when r.d_emite_fe is false then 'recibo_sin_fe'
                            when r.created_at < v_corte then 'anterior_al_corte'    -- 211 (D7): sin pareja y anterior al corte
                            when v_hoy - r.f_rec <= r.d_antes then 'falta_fe'
                            else 'falta_fe_vencida' end,
             'dias', v_hoy - r.f_rec, 'dias_limite', r.d_antes,
             -- 211: la FE histórica (solo si es una y tiene una sola foto) y cuántas posibles
             'historicas_posibles', coalesce(hr.n, 0),
             'historica', case when hh.id is not null then jsonb_build_object('id', hh.id, 'emisor_nombre', hh.emisor_nombre,
                                 'fecha', hh.f_em, 'consecutivo', hh.consecutivo, 'clave_fin', right(hh.clave, 10),
                                 'total', hh.total, 'moneda', hh.moneda) end
           ) as j, r.f_rec, r.created_at, r.document_id, r.idx
      from rec r
      left join hres hr on hr.document_id = r.document_id and hr.idx = r.idx and r.cid is null and not r.en_revision   -- 211
      left join hc hh on hh.id = hr.hid                                                                              -- 211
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

-- ── inv_cola (211) ──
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
    select c.location_id as loc, c.emisor_cedula as prov, c.clave, c.tipo, c.moneda, c.tipo_cambio,
           (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
           x.emisor_nombre, l.numero_linea, l.codigo_comercial, l.cabys, l.detalle, l.cantidad,
           public._inv_unidad(l.unidad, l.unidad_comercial) as uni,
           public.fe_clase_linea(l.cabys, l.unidad) as clase, l.unidad as unidad_fe,                                 -- 211: con la unidad cruda
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63,       -- 211: D5, una por una
           coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub
      from public.fe_comprobantes_pl c
      join locs on locs.id = c.location_id
      join public.fe_comprobantes x on x.id = c.id
      join public.fe_lineas l on l.comprobante_id = c.id
     where c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito') and c.emisor_cedula is not null
  ), lk as (
    select lin.*, public._inv_llave(lin.codigo_comercial, lin.cabys, lin.detalle, lin.uni) as llave from lin
  ), es as (
    -- 211: emisores confirmados como proveedor de servicios en el local: sus líneas de servicio toman la cuenta del emisor
    select e.location_id, e.cedula from public.fe_emisor_servicio e where e.vigente and e.es_servicio
  ), sin as (
    select lk.* from lk
     where not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       -- 211: la línea de servicio de un emisor confirmado ya tiene cuenta (la del emisor); la división 63 sigue una por una
       and not (lk.clase is not null and not lk.div63
                and exists (select 1 from es where es.location_id = lk.loc and es.cedula = lk.prov))
  ), grupos as (
    select s.loc, s.prov, s.llave, count(*) as n, max(s.fecha) as ultima_fecha,
           (array_agg(jsonb_build_object('emisor_nombre', s.emisor_nombre, 'codigo', nullif(btrim(coalesce(s.codigo_comercial, '')), ''),
                                         'cabys', s.cabys, 'detalle', s.detalle, 'unidad', s.uni, 'cantidad', s.cantidad,
                                         'moneda', s.moneda, 'costo_linea', case when s.cantidad > 0 and s.sub > 0 then round(s.sub / s.cantidad, 6) end,
                                         'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha,
                                         'clase', s.clase, 'unidad_fe', s.unidad_fe)   -- 211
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
                 'regla_unidad', r.unidad)
                 order by r.location_id, z.emisor_nombre, p.nombre, r.id)
               from (select lk.loc, lk.prov, lk.llave, min(lk.clase) as clase, count(*) as n, max(lk.emisor_nombre) as emisor_nombre
                       from lk where lk.clase is not null group by lk.loc, lk.prov, lk.llave) z
               join public.inv_linea_producto r on r.vigente and r.location_id = z.loc and r.proveedor = z.prov and r.llave = z.llave
               join public.inv_productos p on p.id = r.producto_id), '[]'::jsonb),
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

-- ── inv_compras_sincronizar (211) ──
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
      v_cant := r.cantidad * r.factor;
      v_cost := round(r.sub / v_cant, 6);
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
                            'costo_cero', v_cero);   -- 211
end;
$function$;
revoke all on function public.inv_compras_sincronizar(text) from public, anon, authenticated;
grant execute on function public.inv_compras_sincronizar(text) to authenticated;

-- ── fe_gastos_por_cuenta (211) ──
create or replace function public.fe_gastos_por_cuenta(p_local text, p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_locs text[] := array(select l.id from public.locations l where public._fe211_puede_local(l.id));   -- ronda 4
  v_res  jsonb;
begin
  if v_rol is null or (p_local is not null and not public._fe211_puede_local(p_local)) then   -- ronda 4
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 400 then
    raise exception 'fe_gastos_por_cuenta: período inválido (máximo 400 días)' using errcode = '22023';
  end if;
  with lin as materialized (
    -- la llave y la clase se calculan UNA vez por línea (R39)
    select c.location_id as loc, c.emisor_cedula as ced, c.tipo,
           round(coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0), 0) * c.tipo_cambio
                 * case when c.tipo = 'nota_credito' then -1 else 1 end, 2) as monto,
           public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave,
           public.fe_clase_linea(l.cabys, l.unidad) as clase,
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63
      from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
     where c.location_id = any (v_locs) and (p_local is null or c.location_id = p_local)
       and c.fecha_emision is not null
       and (c.fecha_emision at time zone 'America/Costa_Rica')::date between p_desde and p_hasta
  ), res as (
    select lin.monto,
           case when rp.id is not null then 'producto' when rc.id is not null then 'regla'
                when lin.clase is not null and not lin.div63 and es.id is not null then 'emisor' else 'sin_cuenta' end as origen,
           coalesce(p.cuenta_pl, rc.cuenta_pl, case when lin.clase is not null and not lin.div63 then es.cuenta_pl end) as cuenta
      from lin
      left join public.inv_linea_producto rp on rp.vigente and rp.location_id = lin.loc and rp.proveedor = lin.ced and rp.llave = lin.llave
      left join public.inv_productos p on p.id = rp.producto_id
      left join public.fe_linea_cuenta rc on rp.id is null and rc.vigente and rc.location_id = lin.loc and rc.proveedor = lin.ced and rc.llave = lin.llave
      left join public.fe_emisor_servicio es on es.vigente and es.es_servicio and es.location_id = lin.loc and es.cedula = lin.ced
  ), agg as (
    select res.cuenta, res.origen, sum(res.monto) as monto, count(*) as lineas from res group by res.cuenta, res.origen
  )
  select jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'local', p_local,
           'total_crc', coalesce((select sum(a.monto) from agg a), 0),
           'cuentas', coalesce(jsonb_agg(jsonb_build_object('cuenta', a.cuenta, 'nombre', k.nombre, 'origen', a.origen,
                                                            'monto_crc', a.monto, 'lineas', a.lineas)
                                         order by a.cuenta nulls last, a.origen), '[]'::jsonb))
    into v_res
    from agg a left join public.pl_cuentas k on k.id = a.cuenta;
  return v_res;
end;
$function$;
revoke all on function public.fe_gastos_por_cuenta(text, date, date) from public, anon, authenticated;
grant execute on function public.fe_gastos_por_cuenta(text, date, date) to authenticated;

-- ── fe_ingestar (201) ──
create or replace function public.fe_ingestar(p jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  c         jsonb := p -> 'comprobante';
  v_fuente  text  := p ->> 'fuente';
  v_clave   text  := c ->> 'clave';
  v_sha     text  := p ->> 'xml_sha256';
  v_path    text  := p ->> 'xml_path';
  v_loc     text;
  v_estado  text  := p ->> 'estado';
  v_motivo  text  := nullif(left(array_to_string(array(select jsonb_array_elements_text(coalesce(p -> 'motivos', '[]'::jsonb))), ' · '), 1000), '');
  v_id      uuid;
  v_res     text;
  v_prev    record;
  v_ver     bigint;
  v_n       integer;
  m_version constant text := 'misma clave con otro XML: revisar cuál es el real (quedan todas las versiones)';
  m_resp    constant text := 'respuesta de Hacienda repetida con otro contenido: revisar';
begin
  if v_estado is null or v_estado not in ('ok', 'revisar') then
    raise exception 'fe_ingestar: estado inválido' using errcode = '22023';
  end if;
  if v_fuente is null or v_clave is null then
    raise exception 'fe_ingestar: falta fuente o clave' using errcode = '22023';
  end if;
  if v_sha is null or v_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'fe_ingestar: falta xml_sha256' using errcode = '22023';
  end if;
  -- 258: la fila apunta al archivo de SU sha. P0001 (no 22/23): la Edge responde 500 y el script reintenta.
  if v_path is null or right(v_path, 69) <> '/' || v_sha || '.xml' then
    raise exception 'fe_ingestar: xml_path no termina en /<xml_sha256>.xml (Edge anterior a la 201)';
  end if;

  -- dos llegadas de la misma clave a la vez: la segunda espera a la primera
  perform pg_advisory_xact_lock(hashtextextended('fe:' || v_clave, 201));

  select x.id, x.location_id into v_prev from public.fe_comprobantes x where x.clave = v_clave for update;
  if found then
    insert into public.fe_comprobante_versiones (comprobante_id, xml_sha256, xml_path, fuente, lote)
    values (v_prev.id, v_sha, v_path, v_fuente, p ->> 'lote')
    on conflict (comprobante_id, xml_sha256) do nothing
    returning id into v_ver;
    if v_ver is null then
      -- mismo XML (mismo sha) otra vez: duplicado de verdad
      insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
      values (v_fuente, p ->> 'lote', v_prev.location_id, 'duplicado', v_clave, null);
      return jsonb_build_object('resultado', 'duplicado');
    end if;
    -- 257: otro XML con la misma clave. No se descarta ni se pisa: versión guardada y comprobante a revisar.
    select count(*) into v_n from public.fe_comprobante_versiones v where v.comprobante_id = v_prev.id;
    update public.fe_comprobantes x
       set estado_parseo = case when x.location_id is null then 'receptor_distinto' else 'revisar' end,
           motivo = public.fe_motivo_sumar(x.motivo, m_version)
     where x.id = v_prev.id;
    insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
    values (v_fuente, p ->> 'lote', v_prev.location_id, 'revisar', v_clave, m_version || ' (' || v_n || ' versiones)');
    return jsonb_build_object('resultado', 'revisar', 'id', v_prev.id, 'location_id', v_prev.location_id, 'versiones', v_n);
  end if;

  -- comprobante nuevo
  if not exists (select 1 from public.fe_emisores_conocidos e where e.cedula = c ->> 'emisor_cedula' and e.activo) then
    v_estado := 'revisar';
    v_motivo := public.fe_motivo_sumar(v_motivo, case when c ->> 'emisor_cedula' is null then 'sin cédula del emisor'
                                                      else 'emisor no conocido (cédula sin cargar en emisores conocidos)' end);
  end if;
  if exists (select 1 from public.fe_respuestas r where r.clave = v_clave and r.estado = 'revisar') then
    v_estado := 'revisar';
    v_motivo := public.fe_motivo_sumar(v_motivo, m_resp);
  end if;

  select r.location_id into v_loc
  from public.fe_receptores r
  where r.cedula = c ->> 'receptor_cedula' and r.activo;
  if v_loc is null then
    v_estado := 'receptor_distinto';
    v_motivo := public.fe_motivo_sumar(v_motivo, case when c ->> 'receptor_cedula' is null then 'sin cédula del receptor'
                                                      else 'cédula del receptor no configurada' end);
  end if;

  insert into public.fe_comprobantes (
    location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_tipo_id, emisor_nombre,
    emisor_nombre_comercial, receptor_cedula, moneda, tipo_cambio, condicion_venta, plazo_credito, medio_pago,
    total_venta_neta, total_impuesto, total_descuentos, total_otros_cargos, total_comprobante,
    ref_tipo_doc, ref_clave, ref_codigo, ref_razon, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (
    v_loc, v_clave, c ->> 'tipo', c ->> 'version', c ->> 'consecutivo', (c ->> 'fecha_emision')::timestamptz,
    c ->> 'emisor_cedula', c ->> 'emisor_tipo_id', c ->> 'emisor_nombre', c ->> 'emisor_nombre_comercial',
    c ->> 'receptor_cedula', c ->> 'moneda', coalesce((c ->> 'tipo_cambio')::numeric, 1), c ->> 'condicion_venta',
    c ->> 'plazo_credito', c ->> 'medio_pago', (c ->> 'total_venta_neta')::numeric, (c ->> 'total_impuesto')::numeric,
    (c ->> 'total_descuentos')::numeric, (c ->> 'total_otros_cargos')::numeric, (c ->> 'total_comprobante')::numeric,
    c ->> 'ref_tipo_doc', c ->> 'ref_clave', c ->> 'ref_codigo', c ->> 'ref_razon', v_path, v_sha,
    v_estado, case when v_estado = 'ok' then null else v_motivo end, v_fuente, now())
  returning id into v_id;

  insert into public.fe_comprobante_versiones (comprobante_id, xml_sha256, xml_path, fuente, lote)
  values (v_id, v_sha, v_path, v_fuente, p ->> 'lote');

  insert into public.fe_lineas (
    comprobante_id, numero_linea, cabys, codigo_comercial_tipo, codigo_comercial, detalle, cantidad, unidad,
    unidad_comercial, precio_unitario, monto_total, descuento, subtotal, impuesto_codigo, impuesto_tarifa,
    impuesto_monto, impuesto_neto, total_linea)
  select v_id, (l ->> 'numero_linea')::integer, l ->> 'cabys', l ->> 'codigo_comercial_tipo', l ->> 'codigo_comercial',
         l ->> 'detalle', (l ->> 'cantidad')::numeric, l ->> 'unidad', l ->> 'unidad_comercial',
         (l ->> 'precio_unitario')::numeric, (l ->> 'monto_total')::numeric, (l ->> 'descuento')::numeric,
         (l ->> 'subtotal')::numeric, l ->> 'impuesto_codigo', (l ->> 'impuesto_tarifa')::numeric,
         (l ->> 'impuesto_monto')::numeric, (l ->> 'impuesto_neto')::numeric, (l ->> 'total_linea')::numeric
  from jsonb_array_elements(coalesce(p -> 'lineas', '[]'::jsonb)) l;

  v_res := case when v_estado = 'ok' then 'nuevo' else 'revisar' end;
  insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
  values (v_fuente, p ->> 'lote', v_loc, v_res, v_clave, case when v_res = 'revisar' then v_motivo end);
  return jsonb_build_object('resultado', v_res, 'id', v_id, 'location_id', v_loc);
end;
$function$;
revoke all on function public.fe_ingestar(jsonb) from public, anon, authenticated;
grant execute on function public.fe_ingestar(jsonb) to service_role;

-- ── funciones nuevas de la 212 ──
drop function if exists public.fe_factura_notas_aviso(text);
drop function if exists public.fe_saldos_a_favor(text);
drop function if exists public.fe_nota_deshacer(uuid, text);
drop function if exists public.fe_nota_decidir(uuid, text, uuid, text, text, boolean);
drop function if exists public._fe_notas(text, date);
drop function if exists public.fe_ref_efecto(text, text);
drop function if exists public._fe212_ts(text);

-- ── movimientos: lo anulado por la 212 queda «fuera» para que el «Actualizar» viejo lo devuelva ──
update public.inv_movimientos m set motivo_estado = 'fuera', estado_en = now()
 where m.estado = 'reemplazado' and m.motivo_estado like 'anulada_nc:%';
commit;
