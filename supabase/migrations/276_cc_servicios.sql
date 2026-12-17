-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 276 · Servicios en la cuenta corriente de proveedores (fase 1, SOLO LECTURA)          ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: docs/specs/SPEC-servicios-cuenta-corriente.md (16-dic; decisiones del dueño D1 a, D2 a, D3 a, D4–D8 las
-- recomendadas). Extiende la 235 (docs/specs/SPEC-cuenta-corriente-proveedores.md): sus fórmulas, estados y D-1 a D-11
-- quedan igual. Esta migración es SOLO la fase 1: nada de pantallas, scripts ni el «⚠ REVISAR» en Caja (fases 2–5).
--
-- El hueco: la 235 cuenta como pago solo el egreso_mercaderia y la 272 paga los servicios como egreso_operativo: la FE de
-- un servicio marcado sube el «debe» y su pago nunca lo baja (deuda falsa para siempre).
--
-- QUÉ HACE (nada escribe; sin tablas)
--   1. _cc_movimientos (reemplazo con guarda md5 del cuerpo de la 235; MISMO tipo de salida):
--      · D1: pago = todo egreso APROBADO con proveedor, del local, registrado desde el corte, sea egreso_mercaderia o
--        egreso_operativo (no mira account_id, la marca ni el vínculo con la factura: I-2 de la 235 sigue). El pago a
--        mano que tapa la FE de un servicio («ya_cargado», 272) entra aunque no tenga proveedor: queda fuera
--        «sin_proveedor», a la vista. Las aplicaciones de créditos 053 se restan igual en los dos tipos de egreso.
--      · D2: la cuenta de un servicio (proveedor que tuvo alguna vez la marca de la 272 activa) arranca el día (CR) de su
--        PRIMERA marca activa (min(desde)). FE emitidas y pagos registrados antes: fuera con el motivo nuevo
--        «anterior_a_la_marca» (se ven en el detalle, no suman). Sin saldo inicial. Re-marcar no mueve el arranque;
--        desmarcar no cierra la cuenta.
--      · La marca le gana a «servicio por banco» de la 211: un proveedor marcado tiene cuenta.
--      · USD puro: un pago con amount_usd > 0 y amount_crc = 0 (el pendiente en $ de la 272) va a la cuenta en dólares;
--        no es mixto ni dudoso. Colones y dólares que no calzan siguen siendo «pago_mixto».
--      · Par de Caja de cada FE (spec §2.5) en extra.par: estado (por_pagar · vencida · pagada · pagada_mano · sin_pago),
--        vence, días vencida, cuándo se pagó, monto del pendiente, revisar (llegó una NC) y aviso «pago_sin_proveedor».
--        Solo en FE con pendiente de la 272 o de un proveedor de servicio. Se muestra; NO suma.
--   2. _cc_cuentas (drop + create: suma dos columnas al final): es_servicio y estado_servicio (spec §4; null si no es
--      servicio): confiable / a_revisar (los de la 235) → vencido → factura_sin_pago (exceso + NC firmes < −U, sin
--      contar NC en duda, y alguna FE o ND sin par) → por_pagar → al_dia. El «estado» de la 235 NO cambia. En un servicio, «otro_local» lo dicen las dos cuentas.
--   3. cc_proveedores_saldos y cc_proveedor_cuenta (reemplazo con guarda md5): pasan el par a _cc_cuentas; suman
--      es_servicio / estado_servicio, la sección «servicios», el arranque y el aviso «anterior_a_la_marca». Todo lo que ya
--      devolvían queda igual (solo se agregan claves).
--   4. cc_servicios(local) (nueva): «marcados» (cuentas de servicio) y «por_banco_sin_marca» (servicios por banco de la
--      211 sin la marca: siguen sin cuenta). Owner y contador; manager, cajero y anon 42501 (como la 235).
-- NO toca: fe_conciliacion, _fe_notas, _fe_pendiente_generar, la 272/275, cash_movements (solo lee: I5), sagrados, cierres,
-- turnos, pantallas. Sin pg_net.
-- Guarda (R13): ledger 275 sí, 276 no; md5 de los cuatro cuerpos de la 235 (prod = staging = repo el 17-dic).
-- Vuelta atrás: scripts/sql/276_rollback.sql (cuerpos exactos de la 235). Pruebas: scripts/sql/276_pruebas.py.
-- PASE: docs/pases/PASE-276-cc-servicios.md.

begin;

-- ── 0. Guarda (R13): los cuatro cuerpos son los de la 235 (prod = staging = repo el 17-dic, ledger 275) ──────────────
do $guarda276$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '276') then
    raise exception '276: la 276 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '275') then
    raise exception '276: falta la 275 en el ledger: se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._cc_movimientos()')) is distinct from '0c756f366292d5f5c17a043514891724'
     or (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._cc_cuentas(text,jsonb)')) is distinct from '10a801ecf39e636e4f1e58f8d3fcc510'
     or (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.cc_proveedores_saldos(text)')) is distinct from '1433dd6d603f1b7b7b0f8d276c18653c'
     or (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.cc_proveedor_cuenta(uuid,text,text)')) is distinct from '49ed50b6f4c89a9125d2d689ac3cbee1' then
    raise exception '276: alguna función de la cuenta corriente no es la de la 235 (md5): se para sin tocar nada';
  end if;
  if to_regclass('public.proveedor_fe_pendiente_marca') is null or to_regclass('public.caja_pendiente_fe') is null then
    raise exception '276: falta la 272 (marca y pendientes): se para sin tocar nada';
  end if;
  if to_regprocedure('public.cc_servicios(text)') is not null then
    raise exception '276: cc_servicios ya existe: se para sin tocar nada';
  end if;
end
$guarda276$;

-- ── 1. _cc_movimientos: pagos operativos, arranque por la marca, la marca le gana a la 211, USD puro, par de Caja ────
create or replace function public._cc_movimientos()
returns table (hecho text, hecho_id uuid, clase text, lado text, supplier_id uuid, location_id text, moneda text,
               monto numeric, monto_hecho numeric, fecha timestamptz, registrado timestamptz, nc text, dentro boolean,
               motivo text, duda text, ref text, extra jsonb)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
#variable_conflict use_column
declare
  v_corte   timestamptz := public.fe_corte_historico();
  v_corte_d date;
  v_hoy     date := (now() at time zone 'America/Costa_Rica')::date;
begin
  v_corte_d := (v_corte at time zone 'America/Costa_Rica')::date;
  return query
  with
  -- proveedor con cédula ACTIVO: la cuenta (231: 1 proveedor = 1 cédula, única entre activos)
  ced as materialized (
    select s.cedula, s.id from public.suppliers s where s.is_active and s.cedula is not null
  ),
  -- servicio por banco (211) por local y cédula: sin cuenta (se paga fuera de Caja)
  srv as materialized (
    select distinct x.location_id as loc, public._cedula_norm(x.cedula) as ced
      from public.fe_emisor_servicio x where x.vigente and x.es_servicio and x.pago = 'banco'
  ),
  -- 276: proveedor de SERVICIO = tuvo alguna vez la marca de la 272 activa. Su cuenta arranca el día (CR) de la PRIMERA
  -- marca activa (D2): re-marcar no mueve el arranque; desmarcar no cierra la cuenta. Lo de antes queda fuera.
  mar as materialized (
    select k.supplier_id as sup,
           ((min(k.desde) at time zone 'America/Costa_Rica')::date::timestamp at time zone 'America/Costa_Rica') as arr
      from public.proveedor_fe_pendiente_marca k where k.activo group by k.supplier_id
  ),
  -- «no emite FE» (207) por proveedor y local: sin cuenta
  nofe as materialized (
    select g.supplier_id as sup, g.location_id as loc from public.proveedor_compras_config g where g.emite_fe = false
  ),
  -- ── comprobantes de la ventana (local efectivo con la reclasificación 207, como el cruce) ──
  c0 as materialized (
    select c.id, c.tipo, c.clave, c.consecutivo, c.moneda, c.total_comprobante as total, c.estado_parseo,
           coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) as el,
           coalesce(k.clase, 'normal') as kclase,
           exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado') as rechazada,
           public._cedula_norm(c.emisor_cedula) as ced,
           coalesce(c.fecha_emision, c.recibido_en) as fem, c.recibido_en
      from public.fe_comprobantes c
      left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
     where c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito')
       and coalesce(c.fecha_emision, c.recibido_en) >= v_corte
  ),
  c1 as materialized (
    select c0.*, ced.id as sup,
           case when c0.kclase in ('otra_empresa', 'personal') then 'reclasificada'
                when c0.rechazada then 'rechazada_hacienda'
                when c0.el is null then 'fe_sin_local'
                when ced.id is null then 'emisor_sin_proveedor'
                -- 276 (D2): antes del arranque de la cuenta de un servicio: fuera, sin saldo inicial
                when exists (select 1 from mar where mar.sup = ced.id and c0.fem < mar.arr) then 'anterior_a_la_marca'
                -- 276: la marca de la 272 le gana a «servicio por banco» de la 211
                when not exists (select 1 from mar where mar.sup = ced.id)
                     and exists (select 1 from srv where srv.loc = c0.el and srv.ced = c0.ced) then 'servicio_banco'
                when exists (select 1 from nofe where nofe.sup = ced.id and nofe.loc = c0.el) then 'no_emite_fe'
                when c0.total is null then 'total_nulo'
                -- una NC que no se pudo leer bien: _fe_notas no la cuenta (lado seguro: no suma). FE y ND sí cuentan.
                when c0.tipo = 'nota_credito' and c0.estado_parseo <> 'ok' then 'nc_no_leida'
           end as fuera
      from c0 left join ced on ced.cedula = c0.ced
  ),
  -- FE que entran (debe de su cuenta): las NC firmes tienen que unirse a una de estas, de su misma cuenta
  fin as materialized (
    select c1.id, c1.sup, c1.el, c1.moneda from c1
     where c1.fuera is null and c1.tipo in ('factura', 'tiquete', 'factura_compra')
  ),
  -- ── notas de crédito: efecto y vínculo de _fe_notas (212, una sola verdad) ──
  nx as materialized (
    select x.nota_id, x.factura_id, x.vinculo, x.efecto, x.descontado, x.devolucion_excede
      from public._fe_notas(null, v_corte_d) x
     where x.nota_tipo = 'nota_credito'
  ),
  na as (
    select n.id, n.sup, n.el, n.moneda,
           coalesce(bool_or(x.descontado), false) as descontado,
           coalesce(bool_and(x.efecto in ('sin_efecto', 'sustituye')), false) as sin_efecto,
           -- ronda 3 (X02): una devolución que devuelve más de lo comprado (`devolucion_excede`, 212/216) queda en duda
           coalesce(bool_and(x.vinculo = 'unida' and x.efecto in ('anula', 'devolucion', 'ajuste_precio') and not x.devolucion_excede
                             and exists (select 1 from fin where fin.id = x.factura_id and fin.sup = n.sup
                                                              and fin.el = n.el and fin.moneda = n.moneda)), false) as firme
      from c1 n left join nx x on x.nota_id = n.id
     where n.tipo = 'nota_credito' and n.fuera is null
     group by n.id, n.sup, n.el, n.moneda
  ),
  -- aviso «FE con pago anterior al corte» (borde inverso de 1.6): una foto con la clave de la FE unida a un pago de antes
  pant as materialized (
    select distinct d.clave_fe as clave
      from public.documents d join public.cash_movements m on m.id = d.linked_movement_id
     where m.created_at < v_corte and d.clave_fe in (select fin2.clave from c1 fin2 where fin2.fuera is null)
  ),
  -- 276: par de Caja de cada FE (caja_pendiente_fe de la 272): se muestra al lado, NO suma. «pagada» / «pagada_mano»
  -- con la fecha en que se aprobó; vivo «por_pagar» o «vencida» (vence < hoy CR); borrado, rechazado o error: «sin_pago».
  par as materialized (
    select p.comprobante_id as fe, p.vence, p.monto as pmonto, p.estado as pest,
           case when p.estado = 'ya_cargado' then mm.status when p.estado in ('generada', 'revisar') then m.status end as st,
           case when p.estado = 'ya_cargado' then mm.id else m.id end as pmov,
           (p.estado = 'ya_cargado' and mm.id is not null and mm.supplier_id is null) as mano_sin_prov
      from public.caja_pendiente_fe p
      left join public.cash_movements m on m.id = p.cash_movement_id
      left join public.cash_movements mm on mm.id = p.pago_mano_id
  ),
  par1 as materialized (
    select par.fe, par.pmonto, par.vence, par.pest, par.mano_sin_prov,
           case when par.st = 'aprobado' then case when par.pest = 'ya_cargado' then 'pagada_mano' else 'pagada' end
                when par.st = 'pendiente' then case when par.vence < v_hoy then 'vencida' else 'por_pagar' end
                else 'sin_pago' end as pe,
           case when par.st = 'aprobado' then
                  coalesce((select max(e.edited_at) from public.movement_edits e
                             where e.movement_id = par.pmov and e.changed -> 'status' ->> 'new' = 'aprobado'),
                           (select x.created_at from public.cash_movements x where x.id = par.pmov)) end as pagado_en
      from par
  ),
  fe_rows as (
    select 'fe'::text as hecho, c1.id as hecho_id,
           case when c1.tipo = 'nota_credito' then 'NC' when c1.tipo = 'nota_debito' then 'ND' else 'FE' end as clase,
           case when c1.tipo = 'nota_credito' then 'haber' else 'debe' end as lado,
           c1.sup, c1.el, c1.moneda, coalesce(c1.total, 0) as monto_hecho, c1.fem, c1.recibido_en,
           case when c1.tipo <> 'nota_credito' or c1.fuera is not null then null
                when na.descontado or na.sin_efecto then null
                when na.firme then 'firme' else 'en_duda' end as nc,
           case when c1.fuera is not null then c1.fuera
                when c1.tipo = 'nota_credito' and na.descontado then 'nc_descontada'
                when c1.tipo = 'nota_credito' and na.sin_efecto then 'nc_sin_efecto'
           end as motivo,
           case when c1.fuera in ('total_nulo', 'fe_sin_local') then c1.fuera end as duda,
           '…' || right(c1.clave, 10) as ref,
           jsonb_build_object('tipo', c1.tipo, 'consecutivo', c1.consecutivo, 'estado_parseo', c1.estado_parseo,
                              'pago_anterior_corte', c1.clave in (select pant.clave from pant))
           -- 276: el par de Caja, solo en las FE con pendiente de la 272 o de un proveedor de servicio (las demás, igual que antes)
           || case when par1.fe is not null then
                     jsonb_build_object('par', jsonb_build_object(
                       'estado', par1.pe, 'vence', par1.vence, 'monto', par1.pmonto, 'revisar', par1.pest = 'revisar',
                       'dias_vencida', case when par1.pe = 'vencida' then v_hoy - par1.vence end,
                       'pagado_en', par1.pagado_en,
                       'aviso', case when par1.mano_sin_prov then 'pago_sin_proveedor' end))
                   when c1.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_debito')
                        and exists (select 1 from mar where mar.sup = c1.sup) then
                     jsonb_build_object('par', jsonb_build_object('estado', 'sin_pago'))
                   else '{}'::jsonb end as extra
      from c1 left join na on na.id = c1.id left join par1 on par1.fe = c1.id
  ),
  -- ── Caja: pagos de mercadería e ingresos con proveedor o «Devolución de proveedor», registrados desde el corte ──
  mv as materialized (
    select m.id, m.movement_type, m.status, m.supplier_id as msup, m.location_id as loc, m.amount_crc,
           coalesce(m.amount_usd, 0) as usd, m.currency::text as cur, m.exchange_rate as tc, m.created_at, m.description,
           s.is_active as s_activo, s.cedula as s_ced
      from public.cash_movements m
      left join public.suppliers s on s.id = m.supplier_id
     where m.created_at >= v_corte
       and (m.movement_type = 'egreso_mercaderia'
            -- 276 (D1): un egreso OPERATIVO con proveedor también es un pago (así paga la 272); y el pago a mano que tapa la
            -- FE de un servicio (272, «ya_cargado») aunque no tenga proveedor (queda fuera «sin_proveedor», a la vista)
            or (m.movement_type = 'egreso_operativo'
                and (m.supplier_id is not null
                     or m.id in (select p.pago_mano_id from public.caja_pendiente_fe p where p.pago_mano_id is not null)))
            or (m.movement_type = 'ingreso' and (m.supplier_id is not null or m.description ilike 'Devolución de proveedor%')))
  ),
  -- aplicaciones vivas de créditos 053 CREADOS DESDE EL CORTE (un crédito anterior es saldo inicial: vale como plata)
  -- 276: materializado (P2: inlinado hacía un nested loop por pago)
  apl as materialized (
    select a.applied_to_movement_id as mov, a.currency as cur, sum(a.amount_applied) as monto
      from public.credit_applications a join public.supplier_credits s on s.id = a.credit_id
     where not a.reversed and s.created_at >= v_corte and a.applied_to_movement_id in (select mv.id from mv)
     group by 1, 2
  ),
  -- cuándo se pagó: último cambio a «aprobado» en la auditoría (052); si no hay, el registro
  -- 276: materializado (P2: inlinado hacía un nested loop por pago)
  ed as materialized (
    select e.movement_id as mov, max(e.edited_at) as en
      from public.movement_edits e
     where e.movement_id in (select mv.id from mv) and e.changed -> 'status' ->> 'new' = 'aprobado'
     group by 1
  ),
  -- Fotos de los pagos, UNA pasada (P2): cada FECHA DE FACTURA de un documento de tipo factura, tiquete o factura de
  -- compra (ronda 4: una proforma, un comprobante de pago u «otro» no dicen la fecha de una factura). La fecha tiene que
  -- ser una fecha real (AAAA-MM-DD, mes 01–12, día que existe en ese mes) y no posterior al día del registro del pago (hora
  -- CR): una fecha futura o imposible es una lectura mala y no cuenta (ronda 4, Q02).
  fotf0 as (
    select d.linked_movement_id as mov, btrim(coalesce(x.v ->> 'fecha', '')) as ftxt,
           (mv.created_at at time zone 'America/Costa_Rica')::date as creado
      from public.documents d
      join mv on mv.id = d.linked_movement_id and mv.movement_type = 'egreso_mercaderia'
     cross join lateral jsonb_array_elements(case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos'
                                                  else jsonb_build_array(coalesce(d.raw_json, '{}'::jsonb)) end) x(v)
     where coalesce(nullif(btrim(x.v ->> 'tipo'), ''), d.tipo) in ('factura', 'tiquete', 'factura_compra')
  ),
  -- ronda 5 (decisión del dueño 7-dic): la fecha se valida SIN lanzar errores (una lectura mala no puede romper la
  -- consulta de nadie): año 2000–2099, mes 01–12, día que existe en ese mes; recién ahí make_date. Lo demás, null.
  fotf as materialized (
    select z.mov, z.fecha, z.creado, (z.fecha is not null and z.fecha <= z.creado) as valida
      from (select f.mov, f.creado,
                   case when f.ftxt ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
                        then case when substr(f.ftxt, 9, 2)::integer
                                       <= extract(day from make_date(substr(f.ftxt, 1, 4)::integer, substr(f.ftxt, 6, 2)::integer, 1)
                                                           + interval '1 month' - interval '1 day')
                                  then make_date(substr(f.ftxt, 1, 4)::integer, substr(f.ftxt, 6, 2)::integer, substr(f.ftxt, 9, 2)::integer)
                             end
                   end as fecha
              from fotf0 f) z
  ),
  -- por pago: B-1 y «con fecha de factura» (ronda 4, decisión del dueño 6-dic sobre Q03: con varias fechas de factura,
  -- B-1 saca el pago solo si TODAS caen en su ventana, y el pago tiene fecha solo si TODAS son desde el corte). Ronda 5
  -- (decisión del dueño 7-dic): TODAS las facturas del pago tienen que tener fecha válida (real y no posterior al
  -- registro); con una sola sin fecha válida, el pago no tiene fecha y no sale por B-1.
  fpp as (
    select f.mov,
           -- B-1: fecha de factura anterior al corte Y a 60 días o menos antes del registro del pago (decisión del dueño 6-dic:
           -- una fecha más vieja es una lectura mala y el pago queda en la cuenta)
           bool_and(f.valida and f.fecha < v_corte_d and f.fecha >= f.creado - 60) as b1,
           -- ronda 3 (X01): un pago sin fecha de factura desde el corte puede ser de una factura vieja y tapar una FE nueva:
           -- la cuenta no puede ser confiable (`pago_sin_fecha_factura`). No cambia el saldo.
           bool_and(f.valida and f.fecha >= v_corte_d) as con_fecha
      from fotf f group by f.mov
  ),
  b1 as (select fpp.mov from fpp where fpp.b1),
  cfec as (select fpp.mov from fpp where fpp.con_fecha),
  mv1 as (
    select mv.*,
           -- moneda y monto (1.7): «dudosa» = no se puede saber
           case when mv.cur = 'USD' then case when mv.usd > 0 then 'USD' end
                -- 276: dólares puros (el pendiente en $ de la 272: amount_usd > 0 y amount_crc = 0): ni mixto ni dudoso
                when mv.usd > 0 and coalesce(mv.amount_crc, 0) = 0 then 'USD'
                when mv.usd > 0 then case when coalesce(mv.tc, 0) <= 0 then null
                                          when abs(mv.amount_crc - mv.usd * mv.tc) <= greatest(1, abs(mv.amount_crc) / 100) then 'USD'
                                          else 'CRC' end
                else 'CRC' end as pmon,
           (mv.cur <> 'USD' and mv.usd > 0 and coalesce(mv.amount_crc, 0) <> 0 and coalesce(mv.tc, 0) > 0
            and abs(mv.amount_crc - mv.usd * mv.tc) > greatest(1, abs(mv.amount_crc) / 100)) as mixto
      from mv
  ),
  caja_rows as (
    select case when mv1.movement_type = 'ingreso' then 'ingreso' else 'pago' end as hecho, mv1.id as hecho_id,
           case when mv1.movement_type = 'ingreso' then 'devolucion' else 'pago' end as clase,
           case when mv1.movement_type = 'ingreso' then 'debe' else 'haber' end as lado,
           mv1.msup as sup, mv1.loc as el, coalesce(mv1.pmon, 'CRC') as moneda,
           case when mv1.pmon = 'USD' then mv1.usd else mv1.amount_crc end
             - case when mv1.movement_type in ('egreso_mercaderia', 'egreso_operativo') then coalesce(apl.monto, 0) else 0 end as monto_real,
           mv1.amount_crc as monto_hecho,
           case when mv1.movement_type = 'ingreso' then mv1.created_at else coalesce(ed.en, mv1.created_at) end as fecha,
           mv1.created_at as registrado,
           case when mv1.status is distinct from 'aprobado' then 'no_aprobado'
                when mv1.msup is null then case when mv1.movement_type = 'ingreso' then 'devolucion_sin_asignar' else 'sin_proveedor' end
                when not mv1.s_activo then 'proveedor_inactivo'
                when mv1.s_ced is null then 'sin_cedula'
                -- 276 (D2): pago registrado antes del arranque de la cuenta del servicio
                when exists (select 1 from mar where mar.sup = mv1.msup and mv1.created_at < mar.arr) then 'anterior_a_la_marca'
                -- 276: la marca le gana a «servicio por banco» (211)
                when not exists (select 1 from mar where mar.sup = mv1.msup)
                     and exists (select 1 from srv where srv.loc = mv1.loc and srv.ced = mv1.s_ced) then 'servicio_banco'
                when exists (select 1 from nofe where nofe.sup = mv1.msup and nofe.loc = mv1.loc) then 'no_emite_fe'
                when mv1.id in (select b1.mov from b1) then 'factura_anterior_corte'
                when mv1.created_at > now() then 'pago_fecha_futura'
                when mv1.pmon is null then 'pago_moneda_dudosa'
           end as motivo,
           mv1.mixto, mv1.usd, apl.monto as aplicado, ed.en as aprobado_en, mv1.description, mv1.movement_type as mtipo,
           (mv1.movement_type <> 'egreso_mercaderia' or mv1.id in (select cfec.mov from cfec)) as con_fecha
      from mv1
      left join apl on apl.mov = mv1.id and apl.cur = coalesce(mv1.pmon, 'CRC')
      left join ed on ed.mov = mv1.id
  )
  select f.hecho, f.hecho_id, f.clase, f.lado, f.sup, f.el, f.moneda,
         case when f.motivo is null then f.monto_hecho else 0 end, f.monto_hecho, f.fem, f.recibido_en, f.nc,
         f.motivo is null, f.motivo, f.duda, f.ref, f.extra
    from fe_rows f
  union all
  select r.hecho, r.hecho_id, r.clase, r.lado, r.sup, r.el, r.moneda,
         case when r.motivo is null then r.monto_real else 0 end, r.monto_hecho, r.fecha, r.registrado, null::text,
         r.motivo is null, r.motivo,
         case when r.motivo in ('pago_fecha_futura', 'pago_moneda_dudosa', 'devolucion_sin_asignar') then r.motivo
              when r.motivo is null and r.mixto then 'pago_mixto' end,
         null::text,
         jsonb_build_object('usd_aparte', case when r.mixto then r.usd end, 'aplicado', r.aplicado,
                            'aprobado_en', r.aprobado_en, 'descripcion', left(r.description, 120),
                            'con_fecha_factura', r.con_fecha)
         -- 276: se marca el pago operativo (las demás filas, igual que antes)
         || case when r.mtipo = 'egreso_operativo' then '{"operativo": true}'::jsonb else '{}'::jsonb end
    from caja_rows r;
end;
$function$;
comment on function public._cc_movimientos() is
  'Mig 235 + 276 (servicios: operativo con proveedor = pago, arranque por la primera marca de la 272, la marca le gana a «servicio por banco», USD puro, par de Caja por FE en extra.par). Cuenta corriente por proveedor: una fila por hecho de la ventana (FE, ND, NC, pago, devolución) con su cuenta (proveedor con cédula, local, moneda), lado, monto y fecha; si no entra, el motivo (fuera de cuenta). Interna: la llaman _cc_cuentas y las dos públicas. No usa fe_cruces ni fe_pago_grupos.';

-- ── 2. _cc_cuentas: + es_servicio y estado_servicio (cambia el tipo de salida: se saca y se vuelve a crear) ───────────
drop function public._cc_cuentas(text, jsonb);
create function public._cc_cuentas(p_local text default null, p_mo jsonb default null)
returns table (supplier_id uuid, location_id text, moneda text, debe numeric, pagado numeric, exceso numeric, nc_firme numeric,
               nc_duda numeric, neto numeric, firme numeric, n_nc_firme integer, estado text, motivos text[], dudas text[],
               es_servicio boolean, estado_servicio text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
#variable_conflict use_column
begin
  return query
  with
  -- p_mo: los movimientos ya calculados por quien llama (jsonb_agg de _cc_movimientos()); si no vienen, se calculan
  mo as materialized (
    select m.clase, m.lado, m.supplier_id, m.location_id, m.moneda, m.monto, m.nc, m.dentro, m.motivo, m.duda,
           coalesce((m.extra ->> 'con_fecha_factura')::boolean, true) as con_fecha, m.extra -> 'par' ->> 'estado' as par
      from public._cc_movimientos() m where p_mo is null
    union all
    select * from jsonb_to_recordset(p_mo) as x(clase text, lado text, supplier_id uuid, location_id text, moneda text, monto numeric,
                                                nc text, dentro boolean, motivo text, duda text, con_fecha boolean,
                                                par text)
  ),
  cu as (
    select mo.supplier_id as sup, mo.location_id as loc, mo.moneda as mon,
           coalesce(sum(mo.monto) filter (where mo.dentro and mo.lado = 'debe'), 0) as debe,
           coalesce(sum(mo.monto) filter (where mo.dentro and mo.clase = 'pago'), 0) as pagado,
           coalesce(sum(mo.monto) filter (where mo.dentro and mo.nc = 'firme'), 0) as ncf,
           coalesce(sum(mo.monto) filter (where mo.dentro and mo.nc = 'en_duda'), 0) as ncd,
           count(*) filter (where mo.dentro and mo.nc = 'firme')::integer as nncf,
           -- 276: el par de Caja de las FE y ND que entran (servicios)
           coalesce(bool_or(mo.dentro and mo.clase in ('FE', 'ND') and mo.par = 'sin_pago'), false) as sinpar,
           coalesce(bool_or(mo.dentro and mo.clase in ('FE', 'ND') and mo.par = 'vencida'), false) as venc,
           coalesce(bool_or(mo.dentro and mo.clase in ('FE', 'ND') and mo.par = 'por_pagar'), false) as porp
      from mo
     where mo.supplier_id is not null and mo.location_id is not null and (mo.dentro or mo.duda is not null)
       -- una fila «sin cuenta» (sin cédula, inactivo, servicio, no emite FE) no abre cuenta
       and coalesce(mo.motivo, '') not in ('sin_cedula', 'proveedor_inactivo', 'servicio_banco', 'no_emite_fe', 'emisor_sin_proveedor')
     group by 1, 2, 3
  ),
  c2 as (
    select cu.*, cu.pagado - cu.debe as exceso, (cu.pagado - cu.debe) + cu.ncf + cu.ncd as neto,
           cu.ncf + least(0, cu.pagado - cu.debe) as firme, case when cu.mon = 'CRC' then 500 else 1 end as u
      from cu
  ),
  -- 276: proveedores de servicio (alguna vez con la marca 272 activa)
  srvm as materialized (select distinct k.supplier_id as sup from public.proveedor_fe_pendiente_marca k where k.activo),
  -- posible duplicado: la regla de proveedores_duplicados (231), copiada (md5 en la guarda)
  sn as (select s.id, s.cedula, public._proveedor_norm(s.name) as n from public.suppliers s where s.is_active),
  dup as (
    select distinct a.id from sn a join sn b on a.id <> b.id
     where a.cedula = b.cedula or a.n = b.n
        or (a.n <> b.n and length(a.n) >= 5 and length(b.n) >= 5 and (strpos(a.n, b.n) > 0 or strpos(b.n, a.n) > 0))
  ),
  du as (
    -- dudas que trae un hecho de la misma cuenta
    select mo.supplier_id as sup, mo.location_id as loc, mo.moneda as mon, mo.duda as d
      from mo where mo.duda in ('pago_mixto', 'pago_moneda_dudosa', 'pago_fecha_futura', 'total_nulo')
       and mo.supplier_id is not null and mo.location_id is not null
    union
    -- ronda 3 (X01): un pago de la cuenta sin fecha de factura legible desde el corte
    select mo.supplier_id, mo.location_id, mo.moneda, 'pago_sin_fecha_factura' from mo
     where mo.dentro and mo.clase = 'pago' and not mo.con_fecha
    union
    -- FE del emisor sin local (receptor distinto): todas sus cuentas
    select c2.sup, c2.loc, c2.mon, 'fe_sin_local' from c2
     where exists (select 1 from mo where mo.motivo = 'fe_sin_local' and mo.supplier_id = c2.sup)
    union
    -- ingreso «Devolución de proveedor» sin proveedor en el local: las cuentas de ese local con neto a favor
    select c2.sup, c2.loc, c2.mon, 'devolucion_sin_asignar' from c2
     where c2.neto >= c2.u and exists (select 1 from mo where mo.motivo = 'devolucion_sin_asignar' and mo.location_id = c2.loc)
    union
    select c2.sup, c2.loc, c2.mon, 'moneda_usd' from c2 where c2.mon <> 'CRC'
    union
    select c2.sup, c2.loc, c2.mon, 'posible_duplicado' from c2 where c2.sup in (select dup.id from dup)
    union
    -- el mismo proveedor tiene en OTRO local una cuenta (misma moneda) donde le debemos: se compensa
    select a.sup, a.loc, a.mon, 'otro_local' from c2 a
     where exists (select 1 from c2 b where b.sup = a.sup and b.mon = a.mon and b.loc <> a.loc and b.exceso < -b.u)
    union
    -- 276: servicio cuya FE se movió a otro local y su pago quedó en el de origen: lo dicen las DOS cuentas
    select a.sup, a.loc, a.mon, 'otro_local' from c2 a
     where a.sup in (select srvm.sup from srvm)
       and exists (select 1 from c2 b where b.sup = a.sup and b.mon = a.mon and b.loc <> a.loc and b.exceso > b.u)
  ),
  dd as (
    select du.sup, du.loc, du.mon,
           array_agg(du.d order by array_position(array['posible_duplicado', 'otro_local', 'fe_sin_local', 'devolucion_sin_asignar',
                                                         'pago_mixto', 'pago_moneda_dudosa', 'moneda_usd', 'pago_fecha_futura',
                                                         'total_nulo', 'pago_sin_fecha_factura'], du.d)) as dudas
      from du group by 1, 2, 3
  ),
  fin as (
    select c2.*, coalesce(dd.dudas, array[]::text[]) as dudas,
           case when c2.firme >= c2.u and c2.exceso <= c2.u and dd.dudas is null then 'confiable'
                when c2.neto >= c2.u then 'a_revisar'
                when c2.neto <= -c2.u then 'le_debemos'
                else 'al_dia' end as estado
      from c2 left join dd on dd.sup = c2.sup and dd.loc = c2.loc and dd.mon = c2.mon
  )
  select fin.sup, fin.loc, fin.mon, fin.debe, fin.pagado, fin.exceso, fin.ncf, fin.ncd, fin.neto, fin.firme, fin.nncf, fin.estado,
         case when fin.estado = 'confiable' then array[]::text[]
              else array_remove(array[case when fin.exceso > fin.u then 'pago_de_mas' end,
                                      case when fin.ncd <> 0 then 'nc_en_duda' end], null) || fin.dudas end,
         fin.dudas,
         fin.sup in (select srvm.sup from srvm),
         -- 276 (spec §4, solo servicios; el estado de la 235 no cambia): confiable / a revisar → vencido → factura sin pago
         -- (exceso + NC firmes < −U y alguna FE o ND sin par: una NC firme que anula la factura no la deja «sin pago»;
         -- una NC EN DUDA no tapa una factura impaga) → por pagar → al día
         case when fin.sup not in (select srvm.sup from srvm) then null
              when fin.estado in ('confiable', 'a_revisar') then fin.estado
              when fin.venc then 'vencido'
              when fin.exceso + fin.ncf < -fin.u and fin.sinpar then 'factura_sin_pago'
              when fin.porp then 'por_pagar'
              else 'al_dia' end
    from fin
   where p_local is null or fin.loc = p_local;
end;
$function$;
comment on function public._cc_cuentas(text, jsonb) is
  'Mig 235 + 276 (es_servicio y estado_servicio: vencido · factura_sin_pago · por_pagar · al_dia, o el de la 235 si es confiable o a revisar; otro_local en las dos cuentas de un servicio). La cuenta (spec §2.1): debe, pagado, exceso, neto, firme, estado (confiable · a_revisar · le_debemos · al_dia), motivos y dudas por (proveedor, local, moneda). Calcula sobre todos los locales y filtra al final (I-5). Interna.';

-- ── 3. Lista de saldos: es_servicio / estado_servicio en cada cuenta y la sección «servicios» ──────────────────────────
create or replace function public.cc_proveedores_saldos(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
  v_res jsonb;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'La cuenta corriente de proveedores la ven el dueño y el contador' using errcode = '42501';
  end if;
  with
  mo as materialized (select * from public._cc_movimientos()),
  cu as materialized (select * from public._cc_cuentas(p_local, (select jsonb_agg(jsonb_build_object('clase', m.clase, 'lado', m.lado, 'supplier_id', m.supplier_id, 'location_id', m.location_id,
                                                'moneda', m.moneda, 'monto', m.monto, 'nc', m.nc, 'dentro', m.dentro, 'motivo', m.motivo, 'duda', m.duda,
                                                'con_fecha', coalesce((m.extra ->> 'con_fecha_factura')::boolean, true),
                                                'par', m.extra -> 'par' ->> 'estado')) from mo m))),
  cred as (
    select s.supplier_id as sup,
           sum(greatest(0, s.amount_crc - coalesce((select sum(a.amount_applied) from public.credit_applications a
                                                     where a.credit_id = s.id and not a.reversed and a.currency = 'CRC'), 0))) as vivo
      from public.supplier_credits s where s.supplier_id in (select cu.supplier_id from cu) group by 1
  ),
  sc as (
    select mo.motivo, count(distinct (mo.supplier_id, mo.location_id)) as cuentas, count(*) filter (where mo.hecho = 'pago') as pagos,
           coalesce(sum(mo.monto_hecho) filter (where mo.hecho = 'pago'), 0) as monto
      from mo
     where mo.motivo in ('sin_cedula', 'proveedor_inactivo', 'servicio_banco', 'no_emite_fe') and mo.supplier_id is not null
       and (p_local is null or mo.location_id = p_local)
     group by 1
  ),
  fu as (
    select mo.motivo, count(*) as hechos from mo
     where not mo.dentro and (p_local is null or mo.location_id = p_local or mo.location_id is null) group by 1
  )
  select jsonb_build_object(
    'corte', public.fe_corte_historico(),
    'hoy', (now() at time zone 'America/Costa_Rica')::date,
    'contadores', jsonb_build_object(
       'confiables', (select count(*) from cu where cu.estado = 'confiable'),
       'a_revisar', (select count(*) from cu where cu.estado = 'a_revisar'),
       'al_dia', (select count(*) from cu where cu.estado = 'al_dia'),
       'le_debemos', (select count(*) from cu where cu.estado = 'le_debemos'),
       'sin_cuenta', coalesce((select sum(sc.cuentas) from sc), 0),
       'cuentas', (select count(*) from cu)),
    'cuentas', coalesce((
       select jsonb_agg(jsonb_build_object(
                'supplier_id', cu.supplier_id, 'proveedor', s.name, 'location_id', cu.location_id, 'moneda', cu.moneda,
                'estado', cu.estado, 'saldo', case when cu.estado = 'confiable' then cu.firme else cu.neto end,
                'debe', cu.debe, 'pagado', cu.pagado, 'exceso', cu.exceso, 'nc_firme', cu.nc_firme, 'nc_duda', cu.nc_duda,
                'neto', cu.neto, 'firme', cu.firme, 'n_nc_firme', cu.n_nc_firme, 'motivos', to_jsonb(cu.motivos),
                'caja_anotado', case when cu.moneda = 'CRC' then coalesce(cred.vivo, 0) end,
                'es_servicio', cu.es_servicio, 'estado_servicio', cu.estado_servicio)
              order by cu.estado, case when cu.estado = 'confiable' then cu.firme else cu.neto end desc, s.name, cu.location_id)
         from cu join public.suppliers s on s.id = cu.supplier_id left join cred on cred.sup = cu.supplier_id
        where cu.estado in ('confiable', 'a_revisar')), '[]'::jsonb),
    'sin_cuenta', coalesce((select jsonb_agg(jsonb_build_object('motivo', sc.motivo, 'cuentas', sc.cuentas, 'pagos', sc.pagos,
                                                                'monto', sc.monto) order by sc.motivo) from sc), '[]'::jsonb),
    'fuera', coalesce((select jsonb_object_agg(fu.motivo, fu.hechos) from fu), '{}'::jsonb),
    -- 276: las cuentas de servicio con su estado de §4 (todas, también al día o le debemos)
    'servicios', coalesce((
       select jsonb_agg(jsonb_build_object(
                'supplier_id', cu.supplier_id, 'proveedor', s.name, 'location_id', cu.location_id, 'moneda', cu.moneda,
                'estado_servicio', cu.estado_servicio, 'estado', cu.estado, 'debe', cu.debe, 'pagado', cu.pagado,
                'exceso', cu.exceso, 'neto', cu.neto, 'firme', cu.firme, 'motivos', to_jsonb(cu.motivos))
              order by array_position(array['a_revisar', 'vencido', 'factura_sin_pago', 'por_pagar', 'confiable', 'al_dia'],
                                      cu.estado_servicio), s.name, cu.location_id, cu.moneda)
         from cu join public.suppliers s on s.id = cu.supplier_id where cu.es_servicio), '[]'::jsonb),
    'avisos', jsonb_build_object(
       'credito_desde_corte_sin_cedula', (
          select count(*) from public.credit_applications a join public.supplier_credits s on s.id = a.credit_id
            join public.suppliers p on p.id = s.supplier_id
           where not a.reversed and a.applied_at >= public.fe_corte_historico() and p.cedula is null))
  ) into v_res;
  return v_res;
end;
$function$;
comment on function public.cc_proveedores_saldos(text) is
  'Mig 235. «Proveedores que nos deben»: contadores (confiables, a revisar, al día, le debemos, sin cuenta), cuentas confiables y a revisar con motivos y «Caja ya tiene anotado», sin cuenta por motivo y fuera de cuenta. Owner y contador; el resto 42501. Con la 276 suma «servicios» (cuentas de servicio con estado_servicio) y es_servicio / estado_servicio en cada cuenta. Solo lectura.';

-- ── 4. Estado de cuenta: es_servicio, arranque y el par de Caja de cada FE ──────────────────────────────────────────
create or replace function public.cc_proveedor_cuenta(p_proveedor uuid, p_local text, p_moneda text default 'CRC')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
  v_res jsonb;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'La cuenta corriente de proveedores la ven el dueño y el contador' using errcode = '42501';
  end if;
  if p_proveedor is null or p_local is null then
    raise exception 'Falta el proveedor o el local' using errcode = '22023';
  end if;
  with
  todo as materialized (select * from public._cc_movimientos()),
  mo as materialized (
    select * from todo m
     where m.supplier_id = p_proveedor and m.location_id = p_local and m.moneda = coalesce(p_moneda, 'CRC')
  ),
  cu as (select * from public._cc_cuentas(p_local, (select jsonb_agg(jsonb_build_object('clase', m.clase, 'lado', m.lado, 'supplier_id', m.supplier_id, 'location_id', m.location_id,
                                                'moneda', m.moneda, 'monto', m.monto, 'nc', m.nc, 'dentro', m.dentro, 'motivo', m.motivo, 'duda', m.duda,
                                                'con_fecha', coalesce((m.extra ->> 'con_fecha_factura')::boolean, true),
                                                'par', m.extra -> 'par' ->> 'estado')) from todo m)) c
          where c.supplier_id = p_proveedor and c.moneda = coalesce(p_moneda, 'CRC')),
  me as (
    select date_trunc('month', mo.fecha at time zone 'America/Costa_Rica')::date as mes,
           coalesce(sum(mo.monto) filter (where mo.clase in ('FE', 'ND')), 0) as facturado,
           coalesce(sum(mo.monto) filter (where mo.clase = 'devolucion'), 0) as devoluciones,
           coalesce(sum(mo.monto) filter (where mo.nc = 'firme'), 0) as nc_firme,
           coalesce(sum(mo.monto) filter (where mo.nc = 'en_duda'), 0) as nc_duda,
           coalesce(sum(mo.monto) filter (where mo.clase = 'pago'), 0) as pagado
      from mo where mo.dentro group by 1
  ),
  ac as (
    select me.*, me.pagado - me.facturado - me.devoluciones as exceso_mes,
           sum(me.pagado - me.facturado - me.devoluciones) over w as exceso,
           sum(me.nc_firme) over w as ncf, sum(me.nc_duda) over w as ncd
      from me window w as (order by me.mes)
  )
  select jsonb_build_object(
    'supplier_id', p_proveedor, 'proveedor', (select s.name from public.suppliers s where s.id = p_proveedor),
    'location_id', p_local, 'moneda', coalesce(p_moneda, 'CRC'), 'corte', public.fe_corte_historico(),
    -- 276: servicio y día (CR) en que arranca su cuenta (primera marca activa de la 272)
    'es_servicio', exists (select 1 from public.proveedor_fe_pendiente_marca k where k.supplier_id = p_proveedor and k.activo),
    'arranque', (select (min(k.desde) at time zone 'America/Costa_Rica')::date from public.proveedor_fe_pendiente_marca k
                  where k.supplier_id = p_proveedor and k.activo),
    'cuenta', (select to_jsonb(cu) from cu),
    'caja_anotado', (select coalesce(sum(greatest(0, s.amount_crc - coalesce((select sum(a.amount_applied) from public.credit_applications a
                                                                               where a.credit_id = s.id and not a.reversed and a.currency = 'CRC'), 0))), 0)
                       from public.supplier_credits s where s.supplier_id = p_proveedor),
    'meses', coalesce((select jsonb_agg(jsonb_build_object(
                'mes', ac.mes, 'facturado', ac.facturado, 'devoluciones', ac.devoluciones, 'nc_firme', ac.nc_firme, 'nc_duda', ac.nc_duda,
                'pagado', ac.pagado, 'saldo_mes', ac.exceso_mes, 'exceso', ac.exceso, 'neto', ac.exceso + ac.ncf + ac.ncd,
                'firme', ac.ncf + least(0, ac.exceso)) order by ac.mes) from ac), '[]'::jsonb),
    'movimientos', coalesce((select jsonb_agg(jsonb_build_object(
                'hecho', mo.hecho, 'id', mo.hecho_id, 'clase', mo.clase, 'lado', mo.lado, 'monto', mo.monto, 'monto_hecho', mo.monto_hecho,
                'fecha', mo.fecha, 'registrado', mo.registrado, 'nc', mo.nc, 'dentro', mo.dentro, 'motivo', mo.motivo, 'duda', mo.duda,
                'ref', mo.ref, 'extra', mo.extra) order by mo.fecha, mo.hecho, mo.hecho_id) from mo), '[]'::jsonb),
    'avisos', jsonb_build_object(
       'fe_reclasificadas', (select count(*) from mo where mo.motivo = 'reclasificada'),
       'anterior_a_la_marca', (select count(*) from mo where mo.motivo = 'anterior_a_la_marca'),
       'pago_factura_anterior_corte', (select count(*) from mo where mo.motivo = 'factura_anterior_corte'),
       'fe_con_pago_anterior_corte', (select count(*) from mo where mo.dentro and (mo.extra ->> 'pago_anterior_corte')::boolean),
       'credito_origen_no_aprobado', (select count(*) from public.supplier_credits s join public.cash_movements m on m.id = s.source_movement_id
                                       where s.supplier_id = p_proveedor and m.status is distinct from 'aprobado'))
  ) into v_res;
  return v_res;
end;
$function$;
comment on function public.cc_proveedor_cuenta(uuid, text, text) is
  'Mig 235. Estado de cuenta de un proveedor en un local y moneda: la cuenta, el detalle por mes (facturado, notas, pagado, devoluciones, saldo del mes y acumulado) y cada movimiento con su fecha; avisos y «Caja ya tiene anotado». Owner y contador; el resto 42501. Con la 276: es_servicio, arranque, el par de Caja de cada FE (extra.par) y estado_servicio en la cuenta. Solo lectura.';

-- ── 5. Servicios (nueva) ─────────────────────────────────────────────────────────────────────────────────────────
create function public.cc_servicios(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol   text := public._fe_rol_compras();
  v_corte timestamptz := public.fe_corte_historico();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'La cuenta corriente de proveedores la ven el dueño y el contador' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'corte', v_corte,
    'hoy', (now() at time zone 'America/Costa_Rica')::date,
    -- cuentas de servicio (marca 272 alguna vez activa) con su estado de la spec §4 y el día de arranque
    'marcados', coalesce((
       select jsonb_agg(jsonb_build_object(
                'supplier_id', cu.supplier_id, 'proveedor', s.name, 'location_id', cu.location_id, 'moneda', cu.moneda,
                'estado_servicio', cu.estado_servicio, 'estado', cu.estado, 'debe', cu.debe, 'pagado', cu.pagado,
                'exceso', cu.exceso, 'neto', cu.neto, 'firme', cu.firme, 'motivos', to_jsonb(cu.motivos),
                'marcado_hoy', exists (select 1 from public.proveedor_fe_pendiente_marca k
                                        where k.supplier_id = cu.supplier_id and k.vigente and k.activo),
                'arranque', (select (min(k.desde) at time zone 'America/Costa_Rica')::date from public.proveedor_fe_pendiente_marca k
                              where k.supplier_id = cu.supplier_id and k.activo))
              order by s.name, cu.location_id, cu.moneda)
         from public._cc_cuentas(p_local) cu join public.suppliers s on s.id = cu.supplier_id where cu.es_servicio), '[]'::jsonb),
    -- servicios por banco de la 211 SIN la marca: siguen «sin cuenta» (se pagan fuera de Caja), listados para decidir
    'por_banco_sin_marca', coalesce((
       select jsonb_agg(jsonb_build_object(
                'location_id', x.loc, 'emisor', x.emisor, 'supplier_id', x.sup, 'proveedor', x.proveedor,
                'fe_desde_corte', x.n, 'ultima_fe', x.ultima)
              order by x.loc, coalesce(x.proveedor, x.emisor), x.ced)
         from (select v.location_id as loc, public._cedula_norm(v.cedula) as ced, sp.id as sup, sp.name as proveedor,
                      (select c.emisor_nombre from public.fe_comprobantes c
                        where public._cedula_norm(c.emisor_cedula) = public._cedula_norm(v.cedula)
                        order by c.fecha_emision desc nulls last limit 1) as emisor,
                      (select count(*) from public.fe_comprobantes c
                        where public._cedula_norm(c.emisor_cedula) = public._cedula_norm(v.cedula)
                          and c.location_id = v.location_id and c.fecha_emision >= v_corte) as n,
                      (select max(c.fecha_emision) from public.fe_comprobantes c
                        where public._cedula_norm(c.emisor_cedula) = public._cedula_norm(v.cedula)
                          and c.location_id = v.location_id) as ultima
                 from (select distinct x.location_id, x.cedula from public.fe_emisor_servicio x
                        where x.vigente and x.es_servicio and x.pago = 'banco') v
                 left join public.suppliers sp on sp.is_active and sp.cedula = public._cedula_norm(v.cedula)
                where (p_local is null or v.location_id = p_local)
                  and not exists (select 1 from public.proveedor_fe_pendiente_marca k where k.supplier_id = sp.id and k.activo)) x),
       '[]'::jsonb));
end;
$function$;
comment on function public.cc_servicios(text) is
  'Mig 276. Servicios en la cuenta corriente: «marcados» (cuentas de servicio con estado_servicio y arranque) y «por_banco_sin_marca» (servicios por banco de la 211 sin la marca de la 272: siguen sin cuenta). Owner y contador; el resto 42501. Solo lectura.';

-- ── 6. Permisos (como la 235: internas cerradas; las públicas solo authenticated, el rol se mira adentro) ───────────
revoke all on function public._cc_movimientos() from public, anon, authenticated;
revoke all on function public._cc_cuentas(text, jsonb) from public, anon, authenticated;
revoke all on function public.cc_proveedores_saldos(text) from public, anon;
revoke all on function public.cc_proveedor_cuenta(uuid, text, text) from public, anon;
revoke all on function public.cc_servicios(text) from public, anon;
grant execute on function public.cc_proveedores_saldos(text) to authenticated;
grant execute on function public.cc_proveedor_cuenta(uuid, text, text) to authenticated;
grant execute on function public.cc_servicios(text) to authenticated;

-- ── 7. Huella ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella276$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public._cc_movimientos()'::regprocedure) is distinct from 'f268035abbd41b01364ca4d860175412'
     or (select md5(prosrc) from pg_proc where oid = 'public._cc_cuentas(text,jsonb)'::regprocedure) is distinct from '00120307f62b82c6ea79a60e574dcb81'
     or (select md5(prosrc) from pg_proc where oid = 'public.cc_proveedores_saldos(text)'::regprocedure) is distinct from 'cef790d59a298968fd8a4209818888b0'
     or (select md5(prosrc) from pg_proc where oid = 'public.cc_proveedor_cuenta(uuid,text,text)'::regprocedure) is distinct from 'caf9d8b03f4e2bebdec5f387b4c75d62'
     or (select md5(prosrc) from pg_proc where oid = 'public.cc_servicios(text)'::regprocedure) is distinct from '0439a4c5a9fbd5762e05549804ab0f7c'
     or (select count(*) from pg_proc p where p.oid in ('public._cc_movimientos()'::regprocedure, 'public._cc_cuentas(text,jsonb)'::regprocedure,
                                                        'public.cc_proveedores_saldos(text)'::regprocedure,
                                                        'public.cc_proveedor_cuenta(uuid,text,text)'::regprocedure,
                                                        'public.cc_servicios(text)'::regprocedure)
           and p.provolatile = 's' and p.prosecdef) <> 5
     or has_function_privilege('authenticated', 'public._cc_movimientos()', 'execute')
     or has_function_privilege('authenticated', 'public._cc_cuentas(text,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.cc_servicios(text)', 'execute')
     or has_function_privilege('anon', 'public.cc_proveedores_saldos(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.cc_servicios(text)', 'execute') then
    raise exception '276: no quedó como se esperaba';
  end if;
end
$huella276$;

commit;
