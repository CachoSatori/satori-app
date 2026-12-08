-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 239 · Medidor «Cobertura de fotos» (fotos sin confirmar, pieza 1) — SOLO LECTURA        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Plan de fotos sin confirmar (diagnóstico del 8-dic, decisiones D1–D4 del dueño; ESTADO ⚡ARRANQUE, cola 1). Mide,
-- por semana CR, cuántas fotos de la Bandeja (documents de tipo factura o proforma, con o sin pago enlazado) ya tienen
-- su factura electrónica (FE) y cuántas no, para decidir con datos cuándo salen de «esconder» (D1: tras las piezas 1–3 +
-- 2 semanas de medidor). Baldes (cada foto cae en UNO):
--   A · cruzada: la foto ya está unida a una FE según fe_conciliacion (comprobante_id en su recepción: clave, regla 2,
--       elegida a mano o exacta confirmada) o su recepción tiene estado «fe_historica» (211: calza con al menos una FE
--       anterior al corte; con más de una, la Bandeja muestra «historicas_posibles» > 1 y aun así cuenta como A).
--       Ojo al leer D1: con el corte FE en el 1-nov, toda A de antes del corte sale de un calce automático.
--   B · hay FE candidata en la base, no unida a ESTA foto ni ya tomada por OTRA (regla de _fe_foto_candidatas, abajo,
--       con las recepciones de fe_conciliacion: una FE ya unida a otra foto no cuenta). Subdivisión, en este
--       orden: proforma · factura sin pago enlazado · factura con pago que el cruce tiene «para revisar» o «exacta por
--       confirmar» · factura con pago y FE del MISMO emisor sin unir («vencida»: fuera de la ventana o del margen del
--       cruce) · factura con pago y FE candidata solo de OTRA cédula (la cédula de la foto no es la del emisor).
--   C · solo foto (sin FE candidata). Subdivisión: sin pago enlazado · con pago y el emisor sí manda FE (hay alguna FE
--       con esa cédula) · con pago y el emisor nunca mandó FE (o la foto no trae cédula legible).
-- Lectura de la IA, por semana: % de ítems con cantidad y precio numéricos, % de fotos con requiere_revision y % con
-- confianza baja (< 0,5 o sin confianza: el mismo umbral que la app, UMBRAL_CONFIANZA_BAJA de lecturaFactura.ts).
--
-- Funciones (todas nuevas; ninguna reemplaza otra):
--   · _fe_fotos_ventana(desde, hasta)   interna: fotos de la ventana, normalizadas como las lee fe_conciliacion.
--   · _fe_foto_candidatas(desde, hasta, recepciones) interna: LA regla «hay FE candidata» (la reutiliza la pieza 2). Una
--     fila por par foto ↔ FE candidata. Con `recepciones` (la lista homónima de fe_conciliacion) saca las FE que ya
--     tomó OTRA foto (comprobante_id, exacta_de o historica.id de otra recepción).
--   · fe_cobertura_fotos(desde, hasta, local) la que llama la pantalla: security definer, SOLO owner (resto 42501).
-- NO escribe ninguna tabla (I5 intacto: nada en cash_movements, documents, inv_*, fe_*). No toca fe_conciliacion (la
-- LLAMA; guarda md5 de su cuerpo vivo = 216), sagrados, Caja ni el corte FE.
-- Guarda (R13): md5 sin espacios de fe_conciliacion leído en PROD y en staging (solo lectura) el 8-dic, ledger 238.
-- Vuelta atrás: scripts/sql/239_rollback.sql. Pruebas: scripts/sql/239_pruebas.py. PASE: docs/pases/PASE-239-cobertura-fotos.md.

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda239$
begin
  if to_regprocedure('public._fe_rol_compras()') is null or to_regprocedure('public._fe_puede_local(text)') is null then
    raise exception '239: falta _fe_rol_compras o _fe_puede_local (207): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '1d361f8a4ca16ba4135749c265276678' then
    raise exception '239: public.fe_conciliacion no es la de la 216 (md5 distinto): se para sin tocar nada';
  end if;
  if to_regprocedure('public._fe_fotos_ventana(date,date)') is not null
     or to_regprocedure('public._fe_foto_candidatas(date,date,jsonb)') is not null
     or to_regprocedure('public.fe_cobertura_fotos(date,date,text)') is not null then
    raise exception '239: algo de la 239 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
end
$guarda239$;

-- ── 1. Fotos de la ventana ─────────────────────────────────────────────────────────────────────────────────────────
-- Fotos (documents) creadas en [desde, hasta) en hora CR, de tipo factura o proforma (el de la IA en raw_json.tipo; si
-- no, documents.tipo), no descartadas. Se leen como fe_conciliacion: cédula de la foto o, si no trae, la ÚNICA cédula
-- activa del proveedor del pago (fe_emisor_proveedor); moneda CRC si no dice; total solo si es numérico; fecha = día CR
-- en que se subió. Si raw_json trae «documentos» (varias facturas en una foto) se lee la primera. El local es el del
-- pago enlazado (una foto sin pago no tiene local: null). Interna: la llaman solo funciones security definer.
create function public._fe_fotos_ventana(p_desde date, p_hasta date)
returns table (document_id uuid, f_rec date, tipo text, movimiento uuid, location_id text, cedula text, moneda text,
               total numeric, items integer, items_numericos integer, requiere_revision boolean, confianza_baja boolean)
language sql
stable
set search_path = public, pg_temp
as $function$
  with d0 as (
    select d.id, d.created_at, d.linked_movement_id, d.tipo as tipo_doc,
           case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos' -> 0
                else coalesce(d.raw_json, '{}'::jsonb) end as v,
           coalesce(d.raw_json, '{}'::jsonb) as raw
      from public.documents d
     where d.estado is distinct from 'descartado'
       and d.created_at >= p_desde::timestamp at time zone 'America/Costa_Rica'
       and d.created_at <  p_hasta::timestamp at time zone 'America/Costa_Rica'
  )
  select d0.id, (d0.created_at at time zone 'America/Costa_Rica')::date,
         coalesce(nullif(btrim(d0.v ->> 'tipo'), ''), d0.tipo_doc),
         m.id, m.location_id,
         coalesce(nullif(regexp_replace(coalesce(d0.v ->> 'proveedor_cedula', ''), '\D', '', 'g'), ''),
                  (select min(ep.cedula) from public.fe_emisor_proveedor ep
                    where ep.supplier_id = m.supplier_id and ep.activo having count(*) = 1)),
         upper(coalesce(nullif(btrim(d0.v ->> 'moneda'), ''), 'CRC')),
         case when btrim(coalesce(d0.v ->> 'total', '')) ~ '^-?[0-9]+(\.[0-9]+)?$' then btrim(d0.v ->> 'total')::numeric end,
         it.n, it.num,
         coalesce(d0.raw ->> 'requiere_revision', '') = 'true',
         -- confianza baja: < 0,5 o sin confianza numérica (la app hace `(confianza ?? 0) < 0.5`)
         coalesce(case when btrim(coalesce(d0.raw ->> 'confianza', '')) ~ '^[0-9]+(\.[0-9]+)?$'
                       then btrim(d0.raw ->> 'confianza')::numeric end, 0) < 0.5
    from d0
    left join public.cash_movements m on m.id = d0.linked_movement_id
    cross join lateral (
      select count(*)::integer as n,
             (count(*) filter (where jsonb_typeof(e -> 'cantidad') = 'number' and jsonb_typeof(e -> 'precio_unitario') = 'number'))::integer as num
        from jsonb_array_elements(case when jsonb_typeof(d0.v -> 'items') = 'array' then d0.v -> 'items' else '[]'::jsonb end) e
    ) it
   where coalesce(nullif(btrim(d0.v ->> 'tipo'), ''), d0.tipo_doc) in ('factura', 'proforma')
$function$;
revoke all on function public._fe_fotos_ventana(date, date) from public, anon, authenticated;
comment on function public._fe_fotos_ventana(date, date) is
  'Mig 239. Fotos (documents) factura o proforma no descartadas creadas en [desde, hasta) hora CR, normalizadas como las lee fe_conciliacion (cédula de la foto o la única del proveedor del pago, moneda, total numérico, local del pago) con la lectura de la IA (ítems, ítems con cantidad y precio numéricos, requiere_revision, confianza < 0,5). Interna, solo lectura.';

-- ── 2. LA regla «hay FE candidata» (la reutiliza la pieza 2) ─────────────────────────────────────────────────────
-- Una FE (factura, tiquete o factura de compra; ni reclasificada a «otra empresa» / «personal» ni rechazada por
-- Hacienda; con o sin corte: también las históricas) es CANDIDATA de una foto si tienen la MISMA moneda y:
--   regla «mismo emisor»:   misma cédula, total a ±1 % del de la FE y fecha de la foto a ±30 días de la emisión; o
--   regla «total idéntico»: cualquier emisor, total a ±₡1 (±0,01 en otra moneda) y fecha a ±7 días.
-- Sin total numérico en la foto no hay candidata. NO es candidata una nota de crédito o débito (solo facturas).
-- p_recepciones (opcional, la lista «recepciones» que devuelve fe_conciliacion): si viene, una FE que ya tomó OTRA foto
-- (su comprobante_id, exacta_de o historica.id en la recepción de otro documento) deja de ser candidata; la de la MISMA
-- foto sigue. Sin p_recepciones (null) la regla es pura. NO mira el local: la pieza 2 tiene que sumarlo antes de cruzar
-- (con Nosara, una FE de un local no puede ser de una foto del otro). Una fila por par (foto, FE), con qué regla calzó.
create function public._fe_foto_candidatas(p_desde date, p_hasta date, p_recepciones jsonb default null)
returns table (document_id uuid, comprobante_id uuid, mismo_emisor boolean, total_identico boolean)
language sql
stable
set search_path = public, pg_temp
as $function$
  with fo as (
    select f.document_id, f.f_rec, f.cedula, f.moneda, f.total
      from public._fe_fotos_ventana(p_desde, p_hasta) f
     where f.total is not null
  ),
  fe as (
    select c.id, nullif(regexp_replace(coalesce(c.emisor_cedula, ''), '\D', '', 'g'), '') as ced, c.moneda,
           c.total_comprobante as total,
           coalesce((c.fecha_emision at time zone 'America/Costa_Rica')::date,
                    (c.recibido_en at time zone 'America/Costa_Rica')::date) as f_em
      from public.fe_comprobantes c
      left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
     where c.tipo in ('factura', 'tiquete', 'factura_compra') and c.total_comprobante is not null
       and coalesce(k.clase, 'normal') not in ('otra_empresa', 'personal')
       and not exists (select 1 from public.fe_respuestas x where x.clave = c.clave and x.mensaje = 'rechazado')
       -- solo las que pueden calzar con alguna foto de la ventana (±30 días): el resto ni se mira
       and coalesce((c.fecha_emision at time zone 'America/Costa_Rica')::date,
                    (c.recibido_en at time zone 'America/Costa_Rica')::date) between p_desde - 31 and p_hasta + 30
  ),
  -- FE ya tomadas por una foto, según el cruce: (foto, FE)
  tom as (
    select distinct (r ->> 'document_id')::uuid as document_id, x.v::uuid as cid
      from jsonb_array_elements(case when jsonb_typeof(p_recepciones) = 'array' then p_recepciones else '[]'::jsonb end) r
     cross join lateral (values (r ->> 'comprobante_id'), (r ->> 'exacta_de'), (r -> 'historica' ->> 'id')) x(v)
     where x.v is not null
  ),
  par as (
    select fo.document_id, fe.id as comprobante_id,
           (fe.ced = fo.cedula and abs(fo.total - fe.total) <= abs(fe.total) * 0.01 and abs(fo.f_rec - fe.f_em) <= 30) as mismo,
           (abs(fo.total - fe.total) <= case when fo.moneda = 'CRC' then 1 else 0.01 end and abs(fo.f_rec - fe.f_em) <= 7) as identico
      from fo join fe on fe.moneda = fo.moneda and abs(fo.f_rec - fe.f_em) <= 30
  )
  select par.document_id, par.comprobante_id, par.mismo, par.identico from par
   where (par.mismo or par.identico)
     and not exists (select 1 from tom where tom.cid = par.comprobante_id and tom.document_id is distinct from par.document_id)
$function$;
revoke all on function public._fe_foto_candidatas(date, date, jsonb) from public, anon, authenticated;
comment on function public._fe_foto_candidatas(date, date, jsonb) is
  'Mig 239. LA regla «hay FE candidata» de una foto (reutilizable, pieza 2): FE factura/tiquete/factura de compra no excluida ni rechazada, MISMA moneda y (misma cédula, total ±1 %, ±30 días) o (cualquier emisor, total ±₡1 / ±0,01, ±7 días). Con p_recepciones (las de fe_conciliacion) saca las FE ya tomadas por OTRA foto. No mira el local. Interna, solo lectura.';

-- ── 3. El medidor (lo que llama la pantalla) ──────────────────────────────────────────────────────────────────────
-- Solo owner (resto 42501). p_local null = todos los locales que ve el rol (owner: todos, también las fotos sin pago,
-- que no tienen local); con un local, solo las fotos cuyo pago es de ese local. Ventana [desde, hasta) de hasta 92 días
-- y que arranque como mucho 365 días atrás (fe_conciliacion mira hasta 400). Una fila por semana CR (lunes).
create function public.fe_cobertura_fotos(p_desde date, p_hasta date, p_local text default null)
returns table (semana date, docs integer, items integer,
               a_docs integer, a_items integer, b_docs integer, b_items integer, c_docs integer, c_items integer,
               b_proforma integer, b_sin_pago integer, b_por_revisar integer, b_mismo_emisor integer, b_otra_cedula integer,
               c_sin_pago integer, c_emite_fe integer, c_nunca_fe integer,
               items_numericos integer, docs_requiere_revision integer, docs_confianza_baja integer,
               pct_items_numericos numeric, pct_requiere_revision numeric, pct_confianza_baja numeric)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_hoy  date := (now() at time zone 'America/Costa_Rica')::date;
  v_conc jsonb;
begin
  if auth.uid() is null or public._fe_rol_compras() is distinct from 'owner' then
    raise exception 'Solo el dueño ve la cobertura de fotos' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta <= p_desde or p_hasta - p_desde > 92 or p_desde < v_hoy - 365 then
    raise exception 'Ventana inválida: desde < hasta, hasta 92 días y desde no más de 365 días atrás' using errcode = '22023';
  end if;
  -- el cruce tal cual lo ve la Bandeja (las FE hasta 31 días antes de la ventana: ventana_antes es 15 por defecto)
  v_conc := public.fe_conciliacion(p_local, least(400, greatest(7, v_hoy - p_desde + 31)));

  return query
  with
  rec as (
    select (r ->> 'document_id')::uuid as document_id,
           bool_or(r ->> 'comprobante_id' is not null or r ->> 'estado' = 'fe_historica') as cruzada,
           bool_or(r ->> 'exacta_de' is not null or r ->> 'estado' = 'para_revisar') as por_revisar
      from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) r
     group by 1
  ),
  fo as (
    select f.* from public._fe_fotos_ventana(p_desde, p_hasta) f
     where (p_local is null and (f.location_id is null or public._fe_puede_local(f.location_id)))
        or f.location_id = p_local
  ),
  ca as (
    select c.document_id, bool_or(c.mismo_emisor) as mismo
      from public._fe_foto_candidatas(p_desde, p_hasta, v_conc -> 'recepciones') c   -- sin las FE ya tomadas por otra foto
     where c.document_id in (select fo.document_id from fo)
     group by c.document_id
  ),
  emisores as (
    select distinct nullif(regexp_replace(coalesce(c.emisor_cedula, ''), '\D', '', 'g'), '') as ced
      from public.fe_comprobantes c where c.tipo in ('factura', 'tiquete', 'factura_compra')
  ),
  k as (
    select fo.*, date_trunc('week', fo.f_rec)::date as sem,
           case when coalesce(r.cruzada, false) then 'A' when ca.document_id is not null then 'B' else 'C' end as balde,
           case when coalesce(r.cruzada, false) then null
                when ca.document_id is not null then
                  case when fo.tipo = 'proforma' then 'b_proforma'
                       when fo.movimiento is null then 'b_sin_pago'
                       when coalesce(r.por_revisar, false) then 'b_por_revisar'
                       when ca.mismo then 'b_mismo_emisor'
                       else 'b_otra_cedula' end
                when fo.movimiento is null then 'c_sin_pago'
                when fo.cedula is not null and exists (select 1 from emisores e where e.ced = fo.cedula) then 'c_emite_fe'
                else 'c_nunca_fe' end as sub
      from fo
      left join rec r on r.document_id = fo.document_id
      left join ca on ca.document_id = fo.document_id
  )
  select k.sem, count(*)::integer, sum(k.items)::integer,
         (count(*) filter (where k.balde = 'A'))::integer, coalesce(sum(k.items) filter (where k.balde = 'A'), 0)::integer,
         (count(*) filter (where k.balde = 'B'))::integer, coalesce(sum(k.items) filter (where k.balde = 'B'), 0)::integer,
         (count(*) filter (where k.balde = 'C'))::integer, coalesce(sum(k.items) filter (where k.balde = 'C'), 0)::integer,
         (count(*) filter (where k.sub = 'b_proforma'))::integer, (count(*) filter (where k.sub = 'b_sin_pago'))::integer,
         (count(*) filter (where k.sub = 'b_por_revisar'))::integer, (count(*) filter (where k.sub = 'b_mismo_emisor'))::integer,
         (count(*) filter (where k.sub = 'b_otra_cedula'))::integer,
         (count(*) filter (where k.sub = 'c_sin_pago'))::integer, (count(*) filter (where k.sub = 'c_emite_fe'))::integer,
         (count(*) filter (where k.sub = 'c_nunca_fe'))::integer,
         sum(k.items_numericos)::integer, (count(*) filter (where k.requiere_revision))::integer,
         (count(*) filter (where k.confianza_baja))::integer,
         round(100.0 * sum(k.items_numericos) / nullif(sum(k.items), 0), 1),
         round(100.0 * count(*) filter (where k.requiere_revision) / count(*), 1),
         round(100.0 * count(*) filter (where k.confianza_baja) / count(*), 1)
    from k
   group by k.sem
   order by k.sem;
end;
$function$;
revoke all on function public.fe_cobertura_fotos(date, date, text) from public, anon;
grant execute on function public.fe_cobertura_fotos(date, date, text) to authenticated;
comment on function public.fe_cobertura_fotos(date, date, text) is
  'Mig 239. Medidor «Cobertura de fotos» (fotos sin confirmar, pieza 1): por semana CR, fotos factura/proforma y sus ítems en A (cruzada con su FE según fe_conciliacion), B (FE candidata sin unir, _fe_foto_candidatas: proforma · sin pago · por revisar · mismo emisor · otra cédula) y C (solo foto: sin pago · emisor que manda FE · nunca mandó), y la lectura de la IA. Solo owner. Solo lectura.';
