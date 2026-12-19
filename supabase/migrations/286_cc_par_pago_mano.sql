-- 286 · Cuenta corriente: menores de #570 (PASE-277 «Cola», del verificador de la ronda 3).
--   (a) Una factura de servicio pagada a mano SIN vínculo con su pendiente de la 272 (el pendiente se borró o la 272 no
--       lo enlazó: sin pago_mano_id) contaba como «factura sin pago» aunque el pago estuviera en la cuenta: el par de Caja
--       miraba solo caja_pendiente_fe. Con otra factura por pagar, la cuenta decía «Factura sin pago» en vez de «Por
--       pagar», y la columna «En Caja» decía «Sin pago en la app» en rojo.
--       Arreglo en _cc_movimientos (guarda md5 = la 277): una FE de servicio «sin_pago» busca su pago en la cuenta
--       (unido a ESA factura por grupo, foto o cruce; si no, un pago libre del mismo monto, uno a uno, registrado entre 3
--       días antes y 60 después de la emisión, con la factura más cercana al pago) → «pagada_mano» (con el aviso
--       «pago_sin_vinculo» si es solo por monto).
--   (b) La sección «Servicios» y la línea de la ficha leían el estado de cuenta de CADA servicio (una consulta por fila).
--       cc_servicios (guarda md5 = la 276) trae ahora en cada cuenta sus «facturas» con el par de Caja y calcula los
--       movimientos una sola vez (se los pasa a _cc_cuentas, como cc_proveedor_cuenta).
-- No cambia ningún debe, pagado, neto ni estado de la 235 (el par se muestra, NO suma): solo el estado de servicio de una
-- cuenta cuya única «factura sin pago» estaba pagada. Mismo tipo de salida; no toca _cc_cuentas (md5 en la guarda), las
-- públicas de la 235, tablas ni datos; no escribe cash_movements (I5). Sin pg_net. Vuelta atrás: scripts/sql/286_rollback.sql.

begin;

do $guarda286$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '286') then
    raise exception '286: la 286 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '277') then
    raise exception '286: falta la 277 en el ledger: se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._cc_movimientos()')) is distinct from '6532852d057b426e154e1dd0a82d54db' then
    raise exception '286: _cc_movimientos no es la esperada (md5): se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.cc_servicios(text)')) is distinct from '0439a4c5a9fbd5762e05549804ab0f7c' then
    raise exception '286: cc_servicios no es la esperada (md5): se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._cc_cuentas(text,jsonb)')) is distinct from '00120307f62b82c6ea79a60e574dcb81' then
    raise exception '286: _cc_cuentas no es la esperada (md5): se para sin tocar nada';
  end if;
end
$guarda286$;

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
  -- 286: «recursive» solo por el emparejamiento uno a uno de los pagos libres (pemp); lo demás no cambia
  with recursive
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
      -- 277: también las fotos de un pago OPERATIVO (un pago es un pago: X01 y B-1 lo miran igual que a la mercadería)
      join mv on mv.id = d.linked_movement_id and mv.movement_type in ('egreso_mercaderia', 'egreso_operativo')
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
  -- 277: pagos que son el pendiente de una FE de la 272 (o el pago a mano que la tapa): su factura y su fecha se conocen
  pfe as materialized (
    select p.cash_movement_id as mov from public.caja_pendiente_fe p where p.cash_movement_id is not null
    union
    select p.pago_mano_id from public.caja_pendiente_fe p where p.pago_mano_id is not null
  ),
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
                -- 277 (ronda 3 del verificador): el pendiente de una FE de la 272 (o el pago a mano que la tapa) conoce su
                -- factura: una foto vieja no lo saca por B-1
                when mv1.id in (select b1.mov from b1) and mv1.id not in (select pfe.mov from pfe) then 'factura_anterior_corte'
                when mv1.created_at > now() then 'pago_fecha_futura'
                when mv1.pmon is null then 'pago_moneda_dudosa'
           end as motivo,
           mv1.mixto, mv1.usd, apl.monto as aplicado, ed.en as aprobado_en, mv1.description, mv1.movement_type as mtipo,
           -- 277 (hallazgo 4 del verificador de la 276): X01 también para el pago OPERATIVO: tiene fecha si su foto la
           -- tiene (como la mercadería) o si es el pendiente de una FE de la 272 (o el pago a mano que la tapa)
           case when mv1.movement_type = 'egreso_mercaderia' then mv1.id in (select cfec.mov from cfec)
                when mv1.movement_type = 'egreso_operativo' then mv1.id in (select cfec.mov from cfec) or mv1.id in (select pfe.mov from pfe)
                else true end as con_fecha
      from mv1
      left join apl on apl.mov = mv1.id and apl.cur = coalesce(mv1.pmon, 'CRC')
      left join ed on ed.mov = mv1.id
  ),
  -- ── 286 (menor de #570; hallazgo 4 del verificador de la 276, PASE-277 «Cola») ─────────────────────────────────────
  -- El par de Caja de una FE de servicio sin pendiente vivo ni pago a mano enlazado de la 272 («sin_pago») busca su
  -- pago EN LA CUENTA. Solo cambia el par (se muestra; NO suma): ningún debe, pagado, neto ni estado de la 235 cambia;
  -- cambia el estado de servicio cuando la única «factura sin pago» estaba pagada (deja de decir «factura sin pago»).
  --   (1) vínculo directo: un pago que cuenta, unido a ESA factura por grupo (207/211/264), por foto con su clave o por
  --       cruce vigente → «pagada_mano».
  --   (2) si no: un pago LIBRE de la misma cuenta y el mismo monto (₡ al colón, $ al centavo; bruto, antes de créditos),
  --       registrado entre 3 días ANTES y 60 días DESPUÉS de la emisión (día CR). Libre = como la 272: sin pendiente ni
  --       pago a mano de la 272, sin grupo vigente, sin foto con clave FE ni cruce vigente. UN pago tapa UNA factura: los
  --       pagos, del más viejo al más nuevo, toman cada uno la factura libre MÁS CERCANA a su registro (en días; empate →
  --       la más nueva). Sin factura en su ventana, el pago no tapa nada y la factura queda «sin_pago» (lado seguro).
  --       Queda «pagada_mano» con el aviso «pago_sin_vinculo», a la vista.
  psp as materialized (
    select c1.id as fe, c1.clave, c1.sup, c1.el, c1.moneda, c1.total, c1.fem
      from c1 left join par1 on par1.fe = c1.id
     where c1.fuera is null and c1.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_debito')
       and exists (select 1 from mar where mar.sup = c1.sup)
       and (par1.fe is null or par1.pe = 'sin_pago')
  ),
  pdi as materialized (
    select r.hecho_id as mov, r.sup, r.el, r.moneda, r.fecha, r.registrado, r.monto_real + coalesce(r.aplicado, 0) as bruto
      from caja_rows r
     where r.clase = 'pago' and r.motivo is null and r.sup in (select psp.sup from psp)
  ),
  vdir as materialized (
    select distinct on (s.fe) s.fe, p.mov, p.fecha
      from psp s join pdi p on p.sup = s.sup and p.el = s.el and p.moneda = s.moneda
     where exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = s.fe and g.cash_movement_id = p.mov)
        or exists (select 1 from public.documents d where d.linked_movement_id = p.mov and d.clave_fe = s.clave)
        or exists (select 1 from public.fe_cruces x join public.documents d on d.id = x.document_id
                    where x.vigente and x.comprobante_id = s.fe and d.linked_movement_id = p.mov)
     order by s.fe, p.fecha desc, p.mov
  ),
  slib as (
    select s.fe, s.sup, s.el, s.moneda, s.fem, round(s.total, case when s.moneda = 'USD' then 2 else 0 end) as mk
      from psp s where s.total is not null and s.fe not in (select vdir.fe from vdir)
  ),
  plib as (
    select p.mov, p.sup, p.el, p.moneda, p.fecha, p.registrado, round(p.bruto, case when p.moneda = 'USD' then 2 else 0 end) as mk
      from pdi p
     where p.mov not in (select pfe.mov from pfe where pfe.mov is not null)
       and p.mov not in (select vdir.mov from vdir)
       and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = p.mov)
       and not exists (select 1 from public.documents d where d.linked_movement_id = p.mov
                        and (nullif(btrim(d.clave_fe), '') is not null
                             or exists (select 1 from public.fe_cruces x where x.document_id = d.id and x.vigente)))
  ),
  -- candidatos de cada pago libre: misma cuenta y mismo monto, registrado entre 3 días antes y 60 días después de la
  -- emisión (día CR; tope: un servicio factura por mes, y a más de 60 días un pago del mismo monto es de otra factura,
  -- como el tope de B-1). r = 1 la más cercana al registro del pago; en empate, la más nueva.
  pcan as materialized (
    select p.mov, p.sup, p.el, p.moneda, p.mk, p.fecha, p.registrado, s.fe,
           row_number() over (partition by p.mov
                              order by abs((p.registrado at time zone 'America/Costa_Rica')::date - (s.fem at time zone 'America/Costa_Rica')::date),
                                       s.fem desc, s.fe desc) as r
      from plib p join slib s on s.sup = p.sup and s.el = p.el and s.moneda = p.moneda and s.mk = p.mk
     where (p.registrado at time zone 'America/Costa_Rica')::date - (s.fem at time zone 'America/Costa_Rica')::date between -3 and 60
  ),
  pord as materialized (
    select q.mov, q.sup, q.el, q.moneda, q.mk, q.fecha,
           row_number() over (partition by q.sup, q.el, q.moneda, q.mk order by q.registrado, q.mov) as n
      from (select distinct c.mov, c.sup, c.el, c.moneda, c.mk, c.fecha, c.registrado from pcan c) q
  ),
  -- uno a uno: los pagos de cada cuenta y monto, en orden de registro, toman su candidata más cercana que siga libre
  pemp (sup, el, moneda, mk, n, mov, fecha, fe, usadas) as (
    select distinct o.sup, o.el, o.moneda, o.mk, 0::bigint, null::uuid, null::timestamptz, null::uuid, '{}'::uuid[] from pord o
    union all
    select o.sup, o.el, o.moneda, o.mk, o.n, o.mov, o.fecha, e.fe,
           case when e.fe is null then w.usadas else w.usadas || e.fe end
      from pemp w
      join pord o on o.sup = w.sup and o.el = w.el and o.moneda = w.moneda and o.mk = w.mk and o.n = w.n + 1
      left join lateral (select c.fe from pcan c where c.mov = o.mov and c.fe <> all (w.usadas) order by c.r limit 1) e on true
  ),
  vmon as materialized (
    select pemp.fe, pemp.mov, pemp.fecha from pemp where pemp.fe is not null
  ),
  pmano as (
    select vdir.fe, vdir.fecha, null::text as aviso from vdir
    union all
    select vmon.fe, vmon.fecha, 'pago_sin_vinculo' from vmon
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
                       'estado', case when pm.fe is not null then 'pagada_mano' else par1.pe end, 'vence', par1.vence,
                       'monto', par1.pmonto, 'revisar', par1.pest = 'revisar',
                       'dias_vencida', case when par1.pe = 'vencida' then v_hoy - par1.vence end,
                       'pagado_en', case when pm.fe is not null then pm.fecha else par1.pagado_en end,
                       'aviso', case when pm.fe is not null then pm.aviso when par1.mano_sin_prov then 'pago_sin_proveedor' end))
                   when c1.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_debito')
                        and exists (select 1 from mar where mar.sup = c1.sup) then
                     -- 286: su pago en la cuenta (pmano), si lo tiene
                     jsonb_build_object('par', case when pm.fe is not null
                                                    then jsonb_build_object('estado', 'pagada_mano', 'pagado_en', pm.fecha, 'aviso', pm.aviso)
                                                    else jsonb_build_object('estado', 'sin_pago') end)
                   else '{}'::jsonb end as extra
      from c1 left join na on na.id = c1.id left join par1 on par1.fe = c1.id left join pmano pm on pm.fe = c1.id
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
  'Mig 235 + 276 + 277 + 286 (servicios: operativo con proveedor = pago, arranque por la primera marca de la 272, la marca le gana a «servicio por banco», USD puro, par de Caja por FE en extra.par; 277: X01 y B-1 también miran las fotos del pago operativo, y el pendiente de una FE de la 272 tiene fecha; 286: una FE de servicio «sin_pago» busca su pago en la cuenta —unido a ella por grupo, foto o cruce, o un pago libre del mismo monto registrado entre 3 días antes y 60 después de la emisión, uno a uno con la factura más cercana, con el aviso pago_sin_vinculo—: solo cambia el par, no suma). Cuenta corriente por proveedor: una fila por hecho de la ventana (FE, ND, NC, pago, devolución) con su cuenta (proveedor con cédula, local, moneda), lado, monto y fecha; si no entra, el motivo (fuera de cuenta). Interna: la llaman _cc_cuentas, las dos públicas y cc_servicios.';

create or replace function public.cc_servicios(p_local text default null)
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
    -- 286 (consulta por fila, PASE-277 «Cola»): los movimientos se calculan UNA vez y cada cuenta trae sus facturas con su
    -- par de Caja («facturas»): la pantalla arma los textos de §3.1 y §3.2 sin leer el estado de cuenta de cada servicio
    'marcados', coalesce((
       with todo as materialized (select * from public._cc_movimientos()),
       cu as materialized (
         select c.* from public._cc_cuentas(p_local, (select jsonb_agg(jsonb_build_object('clase', m.clase, 'lado', m.lado, 'supplier_id', m.supplier_id, 'location_id', m.location_id,
                                                'moneda', m.moneda, 'monto', m.monto, 'nc', m.nc, 'dentro', m.dentro, 'motivo', m.motivo, 'duda', m.duda,
                                                'con_fecha', coalesce((m.extra ->> 'con_fecha_factura')::boolean, true),
                                                'par', m.extra -> 'par' ->> 'estado')) from todo m)) c
          where c.es_servicio)
       select jsonb_agg(jsonb_build_object(
                'supplier_id', cu.supplier_id, 'proveedor', s.name, 'location_id', cu.location_id, 'moneda', cu.moneda,
                'estado_servicio', cu.estado_servicio, 'estado', cu.estado, 'debe', cu.debe, 'pagado', cu.pagado,
                'exceso', cu.exceso, 'neto', cu.neto, 'firme', cu.firme, 'motivos', to_jsonb(cu.motivos),
                'marcado_hoy', exists (select 1 from public.proveedor_fe_pendiente_marca k
                                        where k.supplier_id = cu.supplier_id and k.vigente and k.activo),
                'arranque', (select (min(k.desde) at time zone 'America/Costa_Rica')::date from public.proveedor_fe_pendiente_marca k
                              where k.supplier_id = cu.supplier_id and k.activo),
                'facturas', coalesce((select jsonb_agg(jsonb_build_object('clase', t.clase, 'monto', t.monto, 'par', t.extra -> 'par')
                                                       order by t.fecha, t.hecho_id)
                                        from todo t
                                       where t.dentro and t.clase in ('FE', 'ND') and t.extra ? 'par' and t.supplier_id = cu.supplier_id
                                         and t.location_id = cu.location_id and t.moneda = cu.moneda), '[]'::jsonb))
              order by s.name, cu.location_id, cu.moneda)
         from cu join public.suppliers s on s.id = cu.supplier_id), '[]'::jsonb),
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
  'Mig 276 + 286. Servicios en la cuenta corriente: «marcados» (cuentas de servicio con estado_servicio, arranque y —286— «facturas»: cada FE y ND que cuenta con su par de Caja, para los textos de la pantalla sin leer cada estado de cuenta) y «por_banco_sin_marca» (servicios por banco de la 211 sin la marca de la 272: siguen sin cuenta). Owner y contador; el resto 42501. Solo lectura; calcula los movimientos una sola vez.';

revoke all on function public._cc_movimientos() from public, anon, authenticated;
revoke all on function public.cc_servicios(text) from public, anon;
grant execute on function public.cc_servicios(text) to authenticated;

do $huella286$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public._cc_movimientos()'::regprocedure) is distinct from 'fae3e6ce587160f265b3d7df3957f578'
     or (select md5(prosrc) from pg_proc where oid = 'public.cc_servicios(text)'::regprocedure) is distinct from 'a9cd9af582bdb20ca921663d3a44c513'
     or (select md5(prosrc) from pg_proc where oid = 'public._cc_cuentas(text,jsonb)'::regprocedure) is distinct from '00120307f62b82c6ea79a60e574dcb81'
     or (select count(*) from pg_proc p where p.oid in ('public._cc_movimientos()'::regprocedure, 'public.cc_servicios(text)'::regprocedure)
           and p.provolatile = 's' and p.prosecdef) <> 2
     or has_function_privilege('authenticated', 'public._cc_movimientos()', 'execute')
     or has_function_privilege('anon', 'public._cc_movimientos()', 'execute')
     or has_function_privilege('anon', 'public.cc_servicios(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.cc_servicios(text)', 'execute') then
    raise exception '286: no quedó como se esperaba';
  end if;
end
$huella286$;

commit;
