-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 216 · Compras: reglas del cruce (SPEC-bandeja-compras-ia, pieza 3)                   ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: docs/specs/SPEC-bandeja-compras-ia.md §1.4, §3.1, §3.2, §3.3, §6 fila 3, §7, D2 y D12 (firma de diseño del
-- dueño, 2-dic). Reemplaza SOLO `fe_conciliacion` (cuerpo de la 212; R13: guarda de md5 sobre el cuerpo VIVO, leído en
-- PROD en solo lectura el 2-dic con ledger 215, igual al del repo) y suma UNA columna a `fe_ajustes`. Cambios, marcados «216»:
--   · §3.1 «exacta» (D12 a): candidata por la regla 2 con diferencia ≤ ₡1 (≤ 0,01 en otra moneda) y la recepción a 3
--     días o menos de la emisión. Pareja INEQUÍVOCA = la única exacta de la factura y la recepción es exacta solo de esa
--     factura. Si la regla 2 de hoy ya la cruzaba (única de los dos lados), sigue igual: ninguna conciliada cambia.
--     Si no (había rivales «aparentes», por margen o por ventana): con `fe_ajustes.cruce_exacta_auto` APAGADO (por
--     defecto, D2 b) queda `exacta_por_confirmar` con método `exacta` (se confirma con un toque: «Es esta recepción»,
--     `fe_cruce_resolver`); prendido, `conciliada` con método `exacta`. La recepción queda tomada: la rival que se queda
--     sin candidatas vuelve a «en espera» o «FE sin recepción», sin aviso nuevo. Competencia real (dos exactas del mismo
--     lado, o ninguna) sigue «para revisar», sin las recepciones tomadas en sus candidatas.
--   · §3.2 «posible refacturación» solo con evidencia: otra factura del mismo emisor, local y moneda con total idéntico
--     (≤ ₡1 / 0,01), a 7 días o menos y las MISMAS líneas (llave de la 208 y cantidad), o que una de las dos referencie a
--     la otra (fe_referencias, 212: clave o consecutivo). Total «parecido» ya no alcanza.
--   · §3.3 la clave leída de la foto que no es la de ninguna FE (no tiene 50 dígitos o no existe) se ignora para el cruce
--     (queda guardada y se muestra): la recepción juega la regla 2, también contra las FE históricas (211). Si difiere en
--     6 posiciones o menos de UNA sola factura abierta del mismo emisor, esa factura va primera en las candidatas y la
--     recepción la trae en `clave_parecida`.
-- Nada de esto escribe, mueve plata ni marca pagado. No toca Caja, pagos, sagrados ni otra función.
-- Vuelta atrás: scripts/sql/216_rollback.sql. Pruebas y medición: scripts/sql/216_pruebas.py. PASE:
-- docs/pases/PASE-216-reglas-cruce.md.

-- ── 0. Guarda (R13): el cuerpo vivo de fe_conciliacion tiene que ser el de la 212 ─────────────────────────
do $guarda216$
begin
  if to_regprocedure('public.fe_corte_historico()') is null or to_regprocedure('public._fe_notas(text,date)') is null
     or to_regclass('public.fe_referencias') is null or to_regprocedure('public._inv_llave(text,text,text,text)') is null then
    raise exception '216: falta fe_corte_historico (209), _inv_llave (208) o _fe_notas / fe_referencias (212): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fe_conciliacion') is distinct from '39d116d5b3cac91da3db442388fbde0c' then
    raise exception '216: public.fe_conciliacion no es la de la 212 (md5 distinto): se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'fe_ajustes' and column_name = 'cruce_exacta_auto') then
    raise exception '216: fe_ajustes ya tiene cruce_exacta_auto: se para sin tocar nada';
  end if;
end
$guarda216$;

-- ── 1. Interruptor del auto-cruce exacto (D2 b: arranca APAGADO; «un toque» las primeras 4 semanas) ─────────
alter table public.fe_ajustes add column cruce_exacta_auto boolean not null default false;
comment on column public.fe_ajustes.cruce_exacta_auto is
  'Mig 216 (D2). false (por defecto): la pareja exacta e inequívoca del cruce queda «exacta_por_confirmar» y la confirma una persona con un toque. true: se concilia sola con método «exacta» (no se guarda: se recalcula en cada lectura; apagarlo la devuelve a «por confirmar»). Se cambia solo por SQL con la firma del dueño.';

-- ── 2. fe_conciliacion: cuerpo de la 212 + los cambios marcados «216» ───────────────────────────────────────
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
  v_auto  boolean := coalesce((select a.cruce_exacta_auto from public.fe_ajustes a limit 1), false);   -- 216 (D2): apagado por defecto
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
  -- 212: notas de crédito / débito → factura por _fe_notas (fe_referencias: clave o consecutivo, MISMO emisor, misma
  -- moneda y local; o a mano). UNA llamada; la factura puede estar fuera de la ventana de días
  nx as materialized (
    select * from public._fe_notas(null, null)
  ),
  -- notas unidas a una factura desde el corte (las de facturas históricas quedan fuera del cruce, 209)
  nc as (
    select x.nota_id as id, x.nota_tipo as tipo, x.monto as total, x.nota_recibido as recibido_en, x.factura_id as fact_id,
           x.efecto, x.origen, x.descontado, x.nota_clave
      from nx x where x.vinculo = 'unida'
  ),
  aj as (
    select fact_id,
           sum(case when efecto in ('sustituye', 'sin_efecto') then 0 when tipo = 'nota_credito' then -coalesce(total, 0) else coalesce(total, 0) end) as ajuste,
           count(*) filter (where tipo = 'nota_credito') as n_nc,
           max(recibido_en) filter (where tipo = 'nota_credito') as nc_ultima,
           jsonb_agg(jsonb_build_object('id', id, 'tipo', tipo, 'total', total, 'efecto', efecto, 'origen', origen,           -- 212
                                        'descontado', descontado, 'clave_fin', right(nota_clave, 10), 'recibido_en', recibido_en)
                     order by recibido_en, id) as notas,
           bool_or(efecto = 'anula') as anula, bool_or(efecto = 'excede') as excede,                                           -- 212
           (array_agg(efecto order by array_position(array['anula', 'excede', 'sustituye', 'por_decidir', 'devolucion',
                                                           'ajuste_precio', 'sin_efecto', 'debito'], efecto), id))[1] as nc_efecto
      from nc group by fact_id
  ),
  -- 212 (D9): factura que SUSTITUYE a otra (05/07/15/16) o es sustituida, o con una NC «sustituye»: «¿Reemplaza a …?».
  -- El aviso a la nueva se va cuando la vieja queda descartada a mano (fe_cruces)
  sx as (
    select z.fid, string_agg(distinct z.otra, ', ') as otra
      from (select fc.id as fid, '…' || right(g.clave, 10) as otra
              from public.fe_comprobantes fc
              join public.fe_referencias r on r.comprobante_id = fc.id
              join public.fe_comprobantes g on g.clave = r.clave_ref and g.id <> fc.id and g.tipo in ('factura', 'tiquete', 'factura_compra')
             where fc.id in (select c1.id from c1 where c1.tipo in ('factura', 'tiquete', 'factura_compra'))
               and public.fe_ref_efecto(fc.version_xml, r.codigo) = 'sustituye'
               and not exists (select 1 from public.fe_cruces x where x.comprobante_id = g.id and x.vigente and x.decision = 'descartar')
            union all
            select g.id, '…' || right(fc.clave, 10)
              from c1 g
              join public.fe_referencias r on r.clave_ref = g.clave
              join public.fe_comprobantes fc on fc.id = r.comprobante_id and fc.id <> g.id and fc.tipo in ('factura', 'tiquete', 'factura_compra')
             where g.tipo in ('factura', 'tiquete', 'factura_compra') and public.fe_ref_efecto(fc.version_xml, r.codigo) = 'sustituye'
            union all
            select nc.fact_id, 'la nota …' || right(nc.nota_clave, 10) from nc where nc.efecto = 'sustituye') z
     group by z.fid
  ),
  f as (
    select c1.*, coalesce(aj.ajuste, 0) as ajuste, coalesce(aj.n_nc, 0) as n_nc, aj.nc_ultima, aj.notas,
           aj.nc_efecto, coalesce(aj.excede, false) as nc_excede,   -- 212
           coalesce(c1.total, 0) + coalesce(aj.ajuste, 0) as esperado,
           greatest(abs(coalesce(c1.total, 0)) * c1.m_pct / 100, c1.m_min) as margen,
           case when c1.clase in ('otra_empresa', 'personal') then 'excluida'
                when c1.hacienda = 'rechazado' then 'rechazada_hacienda'
                when c1.estado_parseo <> 'ok' then 'para_revisar'
                when coalesce(aj.anula, false) then 'anulada_nc'            -- 212: el efecto lo da _fe_notas (mismo margen)
                when coalesce(aj.excede, false) then 'para_revisar'         -- 212: las notas suman más que la factura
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
           -- 216 (P2): fe_num(d0.v ->> 'total') escrito en línea, letra por letra: fe_num lleva `set search_path` y no se
           -- «inlinea» (R39); llamarla por foto era lo que más pesaba de toda la función. Mismo resultado
           case when btrim(coalesce(d0.v ->> 'total', '')) ~ '^-?[0-9]+(\.[0-9]+)?$' then btrim(d0.v ->> 'total')::numeric end as total,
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
           g.emite_fe as d_emite_fe, coalesce(g.ventana_antes, 15) as d_antes,
           -- 216 (§3.3): la clave de la foto cuenta para el cruce solo si es la de alguna FE; si no (no tiene 50 dígitos o
           -- no existe), se ignora: la recepción juega la regla 2 como si no trajera clave. `clave` queda para mostrar
           case when d1.clave in (select xc.clave from public.fe_comprobantes xc) then d1.clave end as clave_cruce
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
      from f join d2 on d2.clave_cruce = f.clave   -- 216
  ),
  mkn as (select cid, count(*) as n from mk group by cid),
  mk1 as (select distinct on (cid) cid, document_id, idx, total from mk order by cid, document_id, idx),
  tomadas as (
    select document_id, idx from mm where decision = 'elegir' and d_viva
    union
    select mk.document_id, mk.idx from mk
  ),
  -- regla 2: misma cédula, misma moneda, total dentro del margen y fecha dentro de la ventana; sin clave en la foto
  -- (216: o con una clave que no es de ninguna FE)
  cand as (
    select f.id as cid, d2.document_id, d2.idx, d2.total, d2.f_rec, d2.created_at,
           abs(d2.total - f.esperado) as dif, abs(d2.f_rec - f.f_em) as dist,
           -- 216 (§3.1, D12 a): exacta = diferencia ≤ ₡1 (≤ 0,01 en otra moneda) y recepción a 3 días o menos de la emisión
           (abs(d2.total - f.esperado) <= case when f.moneda = 'CRC' then 1 else 0.01 end and abs(d2.f_rec - f.f_em) <= 3) as exacta,
           d2.clave is not null as ign   -- 216 (§3.3): foto con una clave que no es de ninguna FE
      from f
      join d2 on d2.clave_cruce is null and d2.cedula = regexp_replace(coalesce(f.emisor_cedula, ''), '\D', '', 'g')
             and d2.moneda = f.moneda and d2.total is not null
             and abs(d2.total - f.esperado) <= f.margen
             and d2.f_rec between f.f_em - f.v_antes and f.f_em + f.v_despues
             and (d2.dl is null or d2.dl = f.el)
     where f.base is null
       and not exists (select 1 from mm where mm.cid = f.id)
       and not exists (select 1 from mkn where mkn.cid = f.id)
       and not exists (select 1 from tomadas t where t.document_id = d2.document_id and t.idx = d2.idx)
  ),
  -- 216: primero la regla 2 de hoy, SOLO con las fotos sin clave (auto0 = lo que la 212 ya cruzaba): eso no se toca
  -- (ninguna conciliada cambia ni se pierde porque aparezca una foto de clave ignorada que también calza)
  ccn0 as (select cid, count(*) as n from cand where not ign group by cid),
  dcn0 as (select document_id, idx, count(*) as n from cand where not ign group by document_id, idx),
  auto0 as (
    select cand.* from cand
      join ccn0 on ccn0.cid = cand.cid and ccn0.n = 1
      join dcn0 on dcn0.document_id = cand.document_id and dcn0.idx = cand.idx and dcn0.n = 1
     where not cand.ign
  ),
  -- 216: el resto del grafo (sin las facturas ni las fotos de auto0), con las fotos de clave ignorada adentro (§3.3)
  cand1 as (
    select c.* from cand c
     where not exists (select 1 from auto0 a where a.cid = c.cid)
       and not exists (select 1 from auto0 a where a.document_id = c.document_id and a.idx = c.idx)
  ),
  -- ronda 2 (D2): una foto de clave ignorada NUNCA cruza sola por la regla 2: solo como «exacta» (un toque, abajo)
  auto as (select auto0.* from auto0),
  -- 216 (§3.2): posible refacturación SOLO con evidencia: otra factura del mismo emisor, local y moneda con total
  -- idéntico (≤ ₡1 / 0,01) a 7 días o menos y las mismas líneas; o que una de las dos referencie a la otra (212)
  rfr as (
    select r.comprobante_id as a, g.id as b
      from public.fe_referencias r join f g on g.clave = r.clave_ref
     where r.comprobante_id in (select f.id from f)
    union
    select r.comprobante_id, g.id
      from public.fe_referencias r join f g on g.consecutivo = r.consecutivo_ref
     where r.comprobante_id in (select f.id from f)
  ),
  rf0 as (
    select f.id, g.id as gid,
           exists (select 1 from rfr where (rfr.a = f.id and rfr.b = g.id) or (rfr.a = g.id and rfr.b = f.id)) as por_ref
      from f join f g on g.emisor_cedula = f.emisor_cedula and g.id <> f.id
     where f.base is null and g.el is not distinct from f.el and g.moneda = f.moneda
       and g.base is distinct from 'excluida' and g.base is distinct from 'rechazada_hacienda' and g.base is distinct from 'anulada_nc'
       and ((abs(coalesce(g.total, 0) - coalesce(f.total, 0)) <= case when f.moneda = 'CRC' then 1 else 0.01 end
             and abs(g.f_em - f.f_em) <= 7)
            or exists (select 1 from rfr where (rfr.a = f.id and rfr.b = g.id) or (rfr.a = g.id and rfr.b = f.id)))
  ),
  -- «mismas líneas»: el mismo conjunto de (llave de la 208, cantidad), solo de las facturas con un par posible
  rfl as (
    select l.comprobante_id as cid,
           md5(string_agg(public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))
                          || '×' || coalesce(trim_scale(l.cantidad)::text, '-'), '|'
                          order by public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))
                                   || '×' || coalesce(trim_scale(l.cantidad)::text, '-'))) as firma
      from public.fe_lineas l
     where l.comprobante_id in (select rf0.id from rf0 union select rf0.gid from rf0)
     group by l.comprobante_id
  ),
  refact as (
    select distinct rf0.id, true as hay
      from rf0
      left join rfl a on a.cid = rf0.id
      left join rfl b on b.cid = rf0.gid
     where rf0.por_ref or a.firma is not distinct from b.firma
  ),
  -- 216 (§3.1): pareja exacta e INEQUÍVOCA = la única exacta de la factura y la recepción es exacta solo de esa factura.
  -- Lo que ya cruza la regla 2 (única de los dos lados) queda como está (ninguna conciliada cambia); tampoco entra una
  -- factura con aviso «¿Reemplaza a…?» (212, D9: lo decide una persona) ni la gemela de una refacturación (ronda 2: una
  -- rival con el mismo total y las mismas líneas no es «aparente»)
  exf as (select cid, count(*) as n from cand1 where exacta group by cid),
  exd as (select document_id, idx, count(*) as n from cand1 where exacta group by document_id, idx),
  exa as (
    select c.cid, c.document_id, c.idx, c.total from cand1 c
      join exf on exf.cid = c.cid and exf.n = 1
      join exd on exd.document_id = c.document_id and exd.idx = c.idx and exd.n = 1
     where c.exacta
       and not exists (select 1 from auto a where a.cid = c.cid)
       and not exists (select 1 from sx where sx.fid = c.cid)
       and not exists (select 1 from refact rf where rf.id = c.cid)   -- ronda 2
  ),
  -- 216: candidatas que siguen en juego para cada factura = sin las recepciones que tomó la pareja exacta de OTRA factura
  -- (la rival que se queda sin ninguna vuelve a «en espera» o «FE sin recepción», sin aviso nuevo)
  cvi as (
    select c.* from cand1 c
     where not exists (select 1 from exa x where x.document_id = c.document_id and x.idx = c.idx and x.cid <> c.cid)
  ),
  ccv as (select cid, count(*) as n from cvi group by cid),
  -- 216 (§3.3): clave de la foto ignorada (50 dígitos, de ninguna FE) que difiere en 6 posiciones o menos de UNA sola
  -- factura abierta del mismo emisor: esa factura va primera en las candidatas. Solo fotos sin pareja por clave
  cpa0 as (
    select d2.document_id, d2.idx, f.id as cid
      from d2 join f on f.base is null and d2.cedula = regexp_replace(coalesce(f.emisor_cedula, ''), '\D', '', 'g')
     where d2.clave is not null and d2.clave_cruce is null and d2.clave ~ '^[0-9]{50}$'
       and (select count(*) from generate_series(1, 50) i where substr(d2.clave, i, 1) <> substr(f.clave, i, 1)) <= 6
  ),
  cpa as (
    select document_id, idx, min(cid::text)::uuid as cid from cpa0 group by document_id, idx having count(*) = 1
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
           ex.cid as x_cid, ex.document_id as x_doc, ex.idx as x_idx, ex.total as x_total,   -- 216
           s.todas as s_todas, ev.es_servicio as es_servicio, ev.pago as es_pago,   -- 211
           sxx.otra as sx_otra   -- 212
      from f
      left join mm m on m.cid = f.id
      left join mkn kn on kn.cid = f.id
      left join mk1 k1 on k1.cid = f.id and kn.n = 1
      left join auto a on a.cid = f.id
      left join ccv cn on cn.cid = f.id   -- 216: sin las recepciones tomadas por la exacta de otra factura
      left join exa ex on ex.cid = f.id   -- 216
      left join refact rf on rf.id = f.id   -- solo llega a usarse si no hubo decisión, clave ni candidatos (orden del case)
      left join srv s on s.cid = f.id                                                       -- 211
      left join esv ev on ev.location_id = f.el and ev.cedula = f.emisor_cedula             -- 211
      left join sx sxx on sxx.fid = f.id                                                     -- 212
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
               when j.sx_otra is not null then 'para_revisar'   -- 212 (D9)
               when j.kn_n > 1 then 'para_revisar'
               when j.kn_n = 1 then case when j.k1_total is not null and abs(j.k1_total - f.esperado) <= f.margen then 'conciliada' else 'montos_distintos' end
               when j.a_cid is not null then 'conciliada'
               when j.x_cid is not null then case when v_auto then 'conciliada' else 'exacta_por_confirmar' end   -- 216 (D2)
               when j.cn_n > 0 then 'para_revisar'
               when j.rf_hay then 'para_revisar'
               -- 211: todas sus líneas son de servicio. Emisor confirmado y pagado por banco → estado final sin recepción;
               -- sin decisión → «por confirmar». Solo reemplaza a espera_recepcion / fe_sin_recepcion (va después de todo
               -- lo demás). Pago por Caja o «no es de servicios» → flujo normal
               when j.s_todas and j.es_servicio and j.es_pago = 'banco' then 'servicio_sin_recepcion'
               when j.s_todas and j.es_servicio is null then 'servicio_por_confirmar'
               when v_hoy <= f.f_em + f.v_despues then 'espera_recepcion'
               else 'fe_sin_recepcion' end as estado,
          case when f.base = 'para_revisar' and f.estado_parseo <> 'ok' then 'lectura de la FE: ' || coalesce(f.motivo_parseo, 'revisar')
               when f.base = 'para_revisar' and f.nc_excede then 'las notas de crédito suman más que la factura'   -- 212
               when f.base is not null then null
               when j.m_cid is not null and j.m_decision = 'descartar' then j.m_nota
               when j.m_cid is not null and not j.m_d_viva then 'la recepción elegida a mano ya no está vigente (pago borrado o descartada)'
               when j.m_cid is not null then null
               when j.sx_otra is not null then '¿Reemplaza a ' || j.sx_otra || '? Decidí cuál vale (descartá la que se reemplaza)'   -- 212
               when j.kn_n > 1 then 'misma clave en ' || j.kn_n || ' recepciones'
               when j.kn_n = 1 then case when j.k1_total is null then 'la foto no trae total legible' end
               when j.a_cid is not null then null
               when j.x_cid is not null and v_auto then null   -- 216
               when j.x_cid is not null then 'misma plata (diferencia ≤ 1) y a 3 días o menos: confirmá con un toque'   -- 216
               when j.cn_n > 0 then j.cn_n || ' recepciones posibles (o una que calza con otra factura): elegí cuál'
               when j.rf_hay then 'posible refacturación: otra factura del mismo emisor con el mismo total y las mismas líneas, o que la referencia'   -- 216
          end as motivo,
          case when j.m_cid is not null then 'manual' when j.kn_n = 1 then 'clave' when j.a_cid is not null then 'cedula_total_fecha'
               when j.x_cid is not null then 'exacta' end as metodo,   -- 216
          case when j.m_cid is not null and j.m_d_viva and j.m_decision = 'elegir' then j.m_doc
               when j.m_cid is null and j.kn_n = 1 then j.k1_doc
               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_doc
               when j.x_cid is not null then j.x_doc end as document_id,   -- 216
          case when j.m_cid is not null and j.m_d_viva and j.m_decision = 'elegir' then j.m_idx
               when j.m_cid is null and j.kn_n = 1 then j.k1_idx
               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_idx
               when j.x_cid is not null then j.x_idx end as idx,   -- 216
          case when j.m_cid is not null and j.m_d_viva and j.m_decision = 'elegir' then j.m_d_total
               when j.m_cid is null and j.kn_n = 1 then j.k1_total
               when j.m_cid is null and j.kn_n is null and j.a_cid is not null then j.a_total
               when j.x_cid is not null then j.x_total end as d_total   -- 216
      ) x
  ),
  -- 216: sin las recepciones tomadas por la exacta de otra factura; la de clave parecida (§3.3) primero; `exacta` a la vista
  cand_j as (
    select c.cid, jsonb_agg(jsonb_build_object('document_id', c.document_id, 'indice', c.idx, 'total', c.total,
                                               'fecha', c.f_rec, 'diferencia', c.total - f.esperado,
                                               'exacta', c.exacta, 'clave_parecida', cp.cid is not null)   -- 216
                            order by (cp.cid is not null) desc, c.dif, c.dist, c.created_at, c.document_id, c.idx) as j
      from cvi c join f on f.id = c.cid
      left join cpa cp on cp.document_id = c.document_id and cp.idx = c.idx and cp.cid = c.cid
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
    select fe2.*, cj.j as cand_json from fe2 left join cand_j cj on cj.cid = fe2.id and fe2.estado in ('para_revisar', 'exacta_por_confirmar')   -- 216
  ),
  -- 212: una fila por nota con su vínculo y efecto (de _fe_notas), para su propio estado
  nn as (
    select x.nota_id, (array_agg(x.vinculo order by x.factura_id nulls last))[1] as vinculo,
           (array_agg(x.efecto order by array_position(array['anula', 'excede', 'sustituye', 'por_decidir', 'devolucion',
                                                             'ajuste_precio', 'sin_efecto', 'debito'], x.efecto), x.factura_id))[1] as efecto,
           max(x.origen) as origen, coalesce(bool_or(x.devolucion_excede), false) as dev_excede,
           count(x.factura_id) filter (where x.vinculo in ('unida', 'historica')) as n_fact,
           (array_agg(x.factura_id order by x.factura_id))[1] as fid,
           (array_agg(x.factura_clave order by x.factura_id))[1] as f_clave,
           (array_agg(x.factura_consecutivo order by x.factura_id))[1] as f_consec,
           (array_agg(x.factura_emisor order by x.factura_id))[1] as f_emisor
      from nx x group by x.nota_id
  ),
  -- notas sueltas (y comprobantes «otro»): su propio estado
  notas as (
    select c1.*, case when nn.vinculo = 'unida' then nn.fid end as fact_id, nn.vinculo as nc_vinculo, nn.efecto as nc_efecto,
           nn.origen as nc_origen, nn.fid as ref_fid, nn.f_clave, nn.f_consec, nn.f_emisor,   -- 212
           case when c1.clase in ('otra_empresa', 'personal') then 'excluida'
                when c1.hacienda = 'rechazado' then 'rechazada_hacienda'
                when c1.estado_parseo <> 'ok' then 'para_revisar'
                when c1.tipo = 'otro' then 'para_revisar'
                -- 212: unida (o de una factura histórica, 209) → su tipo; si falta decidir qué corrige, a revisar
                when nn.vinculo in ('unida', 'historica') and (nn.efecto in ('por_decidir', 'excede', 'sustituye') or nn.dev_excede)
                  then 'para_revisar'
                when nn.vinculo in ('unida', 'historica') then c1.tipo
                when nn.vinculo = 'sin_factura' and nn.origen = 'manual' then c1.tipo
                when nn.vinculo = 'espera_factura' then 'nota_espera_factura'
                when nn.vinculo = 'sin_factura' then 'nota_sin_factura'
                else 'para_revisar' end as estado,
           case when c1.estado_parseo <> 'ok' then 'lectura de la FE: ' || coalesce(c1.motivo_parseo, 'revisar')
                when c1.tipo = 'otro' then 'tipo de comprobante no previsto'
                when c1.clase in ('otra_empresa', 'personal') or c1.hacienda = 'rechazado' then null
                when nn.vinculo in ('unida', 'historica') and nn.efecto = 'por_decidir' then '¿Qué corrige? Lo decide el dueño o el contador'
                when nn.vinculo in ('unida', 'historica') and nn.efecto = 'excede' then 'las notas de crédito suman más que la factura'
                when nn.vinculo in ('unida', 'historica') and nn.efecto = 'sustituye' then '¿Reemplaza a la factura …' || right(nn.f_clave, 10) || '?'
                when nn.vinculo in ('unida', 'historica') and nn.dev_excede then 'devolvieron más de lo que se compró: cuenta solo lo comprado'
                when nn.vinculo = 'historica' then 'nota de una factura histórica (anterior al corte): no entra al cruce'
                when nn.vinculo = 'unida' then null
                when nn.vinculo = 'sin_factura' and nn.origen = 'manual' then 'No tenemos esa factura (decidido a mano)'
                when nn.vinculo = 'espera_factura' then 'esperando su factura (hasta 15 días desde la emisión)'
                when nn.vinculo = 'sin_factura' then 'nota sin su factura: pasaron 15 días o el número no es clave ni consecutivo'
                when nn.vinculo = 'otro_emisor' then 'la factura a la que apunta es de otro emisor: lo decide el dueño o el contador'
                when nn.vinculo = 'otra_moneda' then 'la factura a la que apunta está en otra moneda: lo decide el dueño o el contador'
                when nn.vinculo = 'otro_local' then 'la factura a la que apunta es de otro local: lo decide el dueño o el contador'
                when nn.vinculo = 'varias_facturas' then 'apunta a varias facturas: unila a mano'
                else 'nota sin referencia a su factura' end as motivo
      from c1 left join nn on nn.nota_id = c1.id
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
             'nc_efecto', fe2.nc_efecto, 'nc_vinculo', null, 'nc_origen', null, 'factura_ref', null,   -- 212
             -- 212 (§4.3): notas de crédito llegadas DESPUÉS de aprobar el pago y no descontadas: «el proveedor te debe»
             -- ronda 2 (decisión del dueño): el manager no ve el saldo a favor (0), solo owner y contador
             'saldo_a_favor', case when v_todos and coalesce(fe2.g_status, fe2.d_pstatus) = 'aprobado' then
                 (select coalesce(sum((n ->> 'total')::numeric), 0) from jsonb_array_elements(coalesce(fe2.notas, '[]'::jsonb)) n
                   where n ->> 'tipo' = 'nota_credito' and not coalesce((n ->> 'descontado')::boolean, false)
                     and n ->> 'efecto' in ('anula', 'devolucion', 'ajuste_precio', 'por_decidir')
                     and (n ->> 'recibido_en')::timestamptz > coalesce(fe2.g_aprobado, fe2.d_aprobado, '-infinity'::timestamptz)) else 0 end,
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
             'servicio', false,   -- 211
             'nc_efecto', n.nc_efecto, 'nc_vinculo', n.nc_vinculo, 'nc_origen', n.nc_origen, 'saldo_a_favor', 0,   -- 212
             'factura_ref', case when n.ref_fid is not null then jsonb_build_object('id', n.ref_fid, 'clave_fin', right(n.f_clave, 10),
                                 'consecutivo', n.f_consec, 'emisor_nombre', n.f_emisor) end
           ), n.f_em, n.clave
      from notas n
  ),
  -- estado de cada recepción
  fe_clave as (select distinct on (clave) clave, id, estado from fe order by clave, id),
  en_rev as (
    select distinct c.document_id, c.idx from cvi c join fe on fe.id = c.cid and fe.estado = 'para_revisar'   -- 216: cvi
  ),
  rec as (
    select d2.*, coalesce(fx.id, kx.id) as cid, coalesce(fx.estado, kx.estado) as estado_fe,
           er.document_id is not null as en_revision
      from d2
      left join fe fx on fx.document_id = d2.document_id and fx.idx = d2.idx
      left join fe_clave kx on kx.clave = d2.clave_cruce and fx.id is null   -- 216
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
  -- 212: las notas de cada FE histórica salen de _fe_notas (fe_referencias, mismo emisor y moneda; o a mano)
  hn as (
    select x.factura_id as fid,
           sum(case when x.efecto in ('sustituye', 'sin_efecto') then 0 when x.nota_tipo = 'nota_credito' then -x.monto else x.monto end) as aj
      from nx x where x.vinculo = 'historica'
     group by x.factura_id
  ),
  -- regla 1: misma clave · regla 2 (foto sin clave): misma cédula, mismo local (o foto sin local), misma moneda, total
  -- dentro del margen de la 207 (el del proveedor, si tiene) y fecha de la foto a 7 días o menos de la emisión (D10)
  hm0 as (
    select r.document_id, r.idx, h.id as hid, 0 as regla, abs(r.f_rec - h.f_em) as dist,
           abs(coalesce(r.total, 0) - coalesce(h.total, 0)) as dif, r.created_at
      from rec r join hc h on h.clave = r.clave_cruce   -- 216
     where r.cid is null and not r.en_revision
    union all
    select r.document_id, r.idx, h.id, 1, abs(r.f_rec - h.f_em), abs(r.total - (coalesce(h.total, 0) + coalesce(hn.aj, 0))), r.created_at
      from rec r
      join hc h on r.clave_cruce is null and h.ced = r.cedula and h.moneda = r.moneda   -- 216 (§3.3): clave_cruce
      left join hn on hn.fid = h.id   -- 212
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
             'comprobante_id', case when r.estado_fe is distinct from 'exacta_por_confirmar' then r.cid end,   -- ronda 2
             'exacta_de', case when r.estado_fe = 'exacta_por_confirmar' then r.cid end,                        -- ronda 2
             -- ronda 2: la foto de una «exacta por confirmar» muestra en Caja lo MISMO que con la 212 hasta el toque: «para
             -- revisar» si competía (foto con clave) o lo de una foto sin pareja (clave ignorada); la factura va en exacta_de
             'estado', case when r.estado_fe = 'exacta_por_confirmar' and r.clave is not null and r.clave_cruce is null then
                              case when r.d_emite_fe is false then 'recibo_sin_fe'
                                   when r.created_at < v_corte then 'anterior_al_corte'
                                   when v_hoy - r.f_rec <= r.d_antes then 'falta_fe'
                                   else 'falta_fe_vencida' end
                            when r.estado_fe = 'exacta_por_confirmar' then 'para_revisar'
                            when r.cid is not null then r.estado_fe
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
                                 'total', hh.total, 'moneda', hh.moneda) end,
             -- 216 (§3.3): la foto trae una clave que no es de ninguna FE (se ignoró para el cruce) y, si difiere en ≤ 6
             -- posiciones de UNA factura abierta del mismo emisor, cuál
             'clave_ignorada', r.clave is not null and r.clave_cruce is null,
             'clave_parecida', case when cp.cid is not null then jsonb_build_object('id', cp.cid, 'clave_fin', right(fp.clave, 10)) end
           ) as j, r.f_rec, r.created_at, r.document_id, r.idx
      from rec r
      left join cpa cp on cp.document_id = r.document_id and cp.idx = r.idx   -- 216
      left join f fp on fp.id = cp.cid                                         -- 216
      left join hres hr on hr.document_id = r.document_id and hr.idx = r.idx and r.cid is null and not r.en_revision   -- 211
      left join hc hh on hh.id = hr.hid                                                                              -- 211
  )
  select jsonb_build_object(
           'hoy', v_hoy,
           'rol', v_rol,
           'cruce_exacta_auto', v_auto,   -- 216 (D2)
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
comment on function public.fe_conciliacion(text, integer) is
  'Mig 216. Cruce factura electrónica ↔ recepción de la Bandeja ↔ pago (207, 209, 211, 212) con las reglas de la 216: exacta e inequívoca (§3.1, D2, D12), refacturación con evidencia (§3.2) y clave de la foto que no es de ninguna FE ignorada para el cruce (§3.3). Solo lectura.';
