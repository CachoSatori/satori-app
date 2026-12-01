-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 209 · Compras: facturas electrónicas HISTÓRICAS (antes del corte) solo para costos   ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Decisión del dueño (30-nov): «Historial solo para costos». La ingesta (199/201/203) arrancó el 30-nov; el correo de
-- proveedores tiene ~6 meses de XML que se quieren cargar SOLO para precios y costos (F3), sin ensuciar el cruce con la
-- Bandeja ni los pagos (F2, 207).
--
-- Regla: un comprobante con fecha de emisión (o, si no la trae, la de recepción) ANTERIOR al corte es «histórico». Se
-- guarda igual (fe_comprobantes, fe_lineas, XML en el bucket: la ingesta NO cambia), pero:
--   · no entra a `fe_conciliacion` → no sale en el cruce, ni en «Para revisar», ni en «FE sin recepción», ni en los
--     avisos, ni como candidata de un pago agrupado (todo eso sale de esa función);
--   · `fe_cruce_resolver` no lo deja cruzar a mano y `fe_pago_grupo_confirmar` no lo deja agrupar en un pago (22023);
--   · SÍ sigue en `fe_comprobantes_pl` y en `fe_lineas` (lo que lee F3 para precio y costo) y en la pestaña de
--     «Facturas electrónicas» (emisores por recordar), igual que cualquier otro.
-- Y para F3 (208, verificador 30-nov, doble costo): una FOTO de la Bandeja cargada antes del corte que esperaba una FE
-- (estado «falta FE» de la conciliación, vencidas incluidas) no se ofrece en la cola (`inv_cola`) ni se confirma
-- (`inv_foto_confirmar`, 22023): su FE histórica nunca se cruza con ella, así que la 208 no podría reemplazar el movimiento
-- de foto y el costo entraría dos veces. El costo de esa compra sale de la FE. Un «recibo sin FE» (proveedor que no emite
-- FE) sigue entrando al costo aunque sea viejo (decisión del dueño, 30-nov).
-- Una nota de crédito/débito NUEVA de una factura histórica no se manda a «Para revisar»: sale con su tipo y el motivo.
--
-- Mecanismo (el más simple que deja el corte en UN lugar): la fila única `fe_ajustes.corte_historico` y la función
-- `fe_corte_historico()`. Se descartó una columna generada en fe_comprobantes: tendría el corte escrito en su expresión
-- (inmutable), moverlo obligaría a reescribir la tabla, y no se puede generar con una consulta a otra tabla. Una vista
-- filtrada tampoco alcanza: las tres funciones de la 207 leen fe_comprobantes directo. El corte se cambia con UNA
-- sentencia (update de fe_ajustes), por SQL con la firma del dueño; nadie lo escribe por la API.
--
-- Reemplaza (R13: guarda de md5 contra los cuerpos medidos en prod el 30-nov, solo lectura, ledger 208) 3 funciones de
-- la 207 (cruce y pago) y 2 de la 208 (cola y confirmación de fotos), con su cuerpo + los cambios marcados «209». No toca
-- el .sql de la 207 ni de la 208 (regla 10), ni la Caja, la Bandeja ni las tablas de F1. Lo cuida
-- src/shared/api/feHistorico.contrato209.test.ts. Vuelta atrás: scripts/sql/209_rollback.sql (vuelve los 5 cuerpos tal
-- cual). Pruebas: scripts/sql/209_pruebas.sql. Necesita la 208 (en prod desde el 30-nov). PASE:
-- docs/pases/PASE-209-fe-historico-costos.md. El corte SOLO se mueve hacia atrás (ver el PASE).

-- ── 0. Guarda: necesita la 207 y la 208 tal cual y no puede correr dos veces ──────────────────────
do $guarda209$
declare
  o text;
  h text;
begin
  foreach o in array array['public.fe_comprobantes', 'public.fe_lineas', 'public.fe_cruces', 'public.fe_pago_grupos'] loop
    if to_regclass(o) is null then
      raise exception '209: falta % (migraciones 199/207)', o;
    end if;
  end loop;
  if to_regprocedure('public.fe_receptores_sello()') is null or to_regprocedure('public.get_my_role()') is null then
    raise exception '209: faltan fe_receptores_sello (199) o get_my_role';
  end if;
  if to_regprocedure('public.inv_cola(text)') is null
     or to_regprocedure('public.inv_foto_confirmar(uuid,integer,integer,text,uuid,numeric,numeric,numeric,text,numeric)') is null then
    raise exception '209: falta la 208 (inv_cola / inv_foto_confirmar)';
  end if;
  if to_regclass('public.fe_ajustes') is not null or to_regprocedure('public.fe_corte_historico()') is not null
     or to_regprocedure('public.fe_es_historico(timestamptz,timestamptz)') is not null then
    raise exception '209: fe_ajustes / fe_corte_historico / fe_es_historico ya existen: se para sin tocar nada';
  end if;
  -- R13: reemplaza estas cinco; si su cuerpo no es el de la 207 / 208, se para sin tocar nada
  for o, h in select x.f, x.h from (values
      ('fe_conciliacion',         '4e19c4cd22864d8a0fcd2bce43747966'),
      ('fe_cruce_resolver',       'e898a05e80bbb03e06e17e688541c049'),
      ('fe_pago_grupo_confirmar', 'bf908883f33fa449e80ff60dfd5e2b77'),
      ('inv_cola',                '977d746f2e11fd2c84ef336904378f0f'),
      ('inv_foto_confirmar',      '440eeaae5ae5eb44b4eee68ccfa418f2')) x(f, h) loop
    if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = o) is distinct from h then
      raise exception '209: public.% no es la de la 207/208 (md5 distinto): se para sin tocar nada', o;
    end if;
  end loop;
end
$guarda209$;

-- ── 1. El corte, en UN lugar ─────────────────────────────────────────────────────────────
create table public.fe_ajustes (
  id               boolean     primary key default true check (id),   -- una sola fila
  corte_historico  timestamptz not null,
  actualizado_en   timestamptz not null default now(),
  actualizado_por  uuid        default auth.uid()
);
comment on table public.fe_ajustes is
  'Mig 209. Ajustes de compras (una sola fila). corte_historico: un comprobante emitido ANTES de este instante es histórico (solo precios y costos; no entra al cruce ni a los pagos). Se cambia solo por SQL con la firma del dueño.';
comment on column public.fe_ajustes.corte_historico is
  'Mig 209. Instante del corte (decisión del dueño 30-nov: 2026-11-29 00:00 hora de Costa Rica). Emisión < corte = histórico. Solo se mueve hacia atrás.';
create trigger trg_fe_ajustes_sello before insert or update on public.fe_ajustes
  for each row execute function public.fe_receptores_sello();
insert into public.fe_ajustes (id, corte_historico) values (true, timestamptz '2026-11-29 00:00:00-06');

alter table public.fe_ajustes enable row level security;
create policy fe_ajustes_leer on public.fe_ajustes
  for select to authenticated using ((select public.get_my_role()) in ('owner', 'contador', 'manager'));
revoke all on table public.fe_ajustes from public, anon, authenticated;
grant select on table public.fe_ajustes to authenticated;

-- ── 2. fe_corte_historico(): lo leen las funciones (y F3 si quiere) ──────────────────────
-- Sin fila (no debería pasar: la clave es «true» y no hay delete por la API) = -infinity = nada es histórico (lo de la 207).
create function public.fe_corte_historico()
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select coalesce((select a.corte_historico from public.fe_ajustes a where a.id), '-infinity'::timestamptz);
$function$;
revoke all on function public.fe_corte_historico() from public, anon;
grant execute on function public.fe_corte_historico() to authenticated;

-- ── 3. fe_es_historico(emisión, recepción): la MISMA regla para quien la necesite (F3, pantallas) ─────────
create function public.fe_es_historico(p_fecha_emision timestamptz, p_recibido_en timestamptz)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $function$
  select coalesce(p_fecha_emision, p_recibido_en) < public.fe_corte_historico();
$function$;
revoke all on function public.fe_es_historico(timestamptz, timestamptz) from public, anon;
grant execute on function public.fe_es_historico(timestamptz, timestamptz) to authenticated;

-- ── 4. fe_conciliacion: lo histórico no entra (cuerpo = el de la 207 + 4 cambios marcados «209») ─────────────────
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

-- ── 5. fe_cruce_resolver: un histórico no se cruza a mano ───────────────────────────────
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

-- ── 6. fe_pago_grupo_confirmar: un histórico no se agrupa en un pago ────────────────────
create or replace function public.fe_pago_grupo_confirmar(p_movimiento uuid, p_comprobantes uuid[])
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
       and coalesce(c.fecha_emision, c.recibido_en) >= public.fe_corte_historico()   -- 209: un histórico no se agrupa en un pago
  )
  select count(*), min(moneda), sum(esperado), count(distinct moneda) into v_ok, v_mon, v_suma, v_n from x;
  if v_ok <> coalesce(array_length(v_ids, 1), 0) then
    raise exception 'Alguna factura no es de ese proveedor y local, ya está en otro pago, o no cuenta (rechazada, reclasificada, para revisar o histórica)'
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

-- ── 7. inv_cola (208): una foto anterior al corte no se ofrece en la cola de F3 (cuerpo = el de la 208 + 2 cambios «209») ──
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

-- ── 8. inv_foto_confirmar (208): una foto anterior al corte no se confirma (22023) ─────────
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
