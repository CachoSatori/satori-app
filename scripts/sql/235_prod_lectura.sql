-- 235_prod_lectura · SOLO LECTURA (PASE-235 §3 y §5). GENERADA por `235_pruebas.py --prod-lectura` desde el texto de la
-- migración (los cuerpos de _cc_movimientos y _cc_cuentas, con el corte leído de fe_corte_historico()): es la MISMA cuenta,
-- escrita como consulta, para leer prod ANTES de que existan las funciones y comparar DESPUÉS con cc_proveedores_saldos(null).
-- La batería corre esta misma consulta en la base de prueba y exige que dé lo mismo que _cc_cuentas (caso L1).
-- No escribe nada; no necesita JWT (no llama a fe_conciliacion). Devuelve solo conteos: ni montos ni nombres.
-- Correr dentro de `begin read only; … rollback;`.
with
_mo (hecho, hecho_id, clase, lado, supplier_id, location_id, moneda, monto, monto_hecho, fecha, registrado, nc, dentro, motivo, duda, ref, extra) as materialized (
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
       and coalesce(c.fecha_emision, c.recibido_en) >= public.fe_corte_historico()
  ),
  c1 as materialized (
    select c0.*, ced.id as sup,
           case when c0.kclase in ('otra_empresa', 'personal') then 'reclasificada'
                when c0.rechazada then 'rechazada_hacienda'
                when c0.el is null then 'fe_sin_local'
                when ced.id is null then 'emisor_sin_proveedor'
                when exists (select 1 from srv where srv.loc = c0.el and srv.ced = c0.ced) then 'servicio_banco'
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
      from public._fe_notas(null, (public.fe_corte_historico() at time zone 'America/Costa_Rica')::date) x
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
     where m.created_at < public.fe_corte_historico() and d.clave_fe in (select fin2.clave from c1 fin2 where fin2.fuera is null)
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
                              'pago_anterior_corte', c1.clave in (select pant.clave from pant)) as extra
      from c1 left join na on na.id = c1.id
  ),
  -- ── Caja: pagos de mercadería e ingresos con proveedor o «Devolución de proveedor», registrados desde el corte ──
  mv as materialized (
    select m.id, m.movement_type, m.status, m.supplier_id as msup, m.location_id as loc, m.amount_crc,
           coalesce(m.amount_usd, 0) as usd, m.currency::text as cur, m.exchange_rate as tc, m.created_at, m.description,
           s.is_active as s_activo, s.cedula as s_ced
      from public.cash_movements m
      left join public.suppliers s on s.id = m.supplier_id
     where m.created_at >= public.fe_corte_historico()
       and (m.movement_type = 'egreso_mercaderia'
            or (m.movement_type = 'ingreso' and (m.supplier_id is not null or m.description ilike 'Devolución de proveedor%')))
  ),
  -- aplicaciones vivas de créditos 053 CREADOS DESDE EL CORTE (un crédito anterior es saldo inicial: vale como plata)
  apl as (
    select a.applied_to_movement_id as mov, a.currency as cur, sum(a.amount_applied) as monto
      from public.credit_applications a join public.supplier_credits s on s.id = a.credit_id
     where not a.reversed and s.created_at >= public.fe_corte_historico() and a.applied_to_movement_id in (select mv.id from mv)
     group by 1, 2
  ),
  -- cuándo se pagó: último cambio a «aprobado» en la auditoría (052); si no hay, el registro
  ed as (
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
           bool_and(f.valida and f.fecha < (public.fe_corte_historico() at time zone 'America/Costa_Rica')::date and f.fecha >= f.creado - 60) as b1,
           -- ronda 3 (X01): un pago sin fecha de factura desde el corte puede ser de una factura vieja y tapar una FE nueva:
           -- la cuenta no puede ser confiable (`pago_sin_fecha_factura`). No cambia el saldo.
           bool_and(f.valida and f.fecha >= (public.fe_corte_historico() at time zone 'America/Costa_Rica')::date) as con_fecha
      from fotf f group by f.mov
  ),
  b1 as (select fpp.mov from fpp where fpp.b1),
  cfec as (select fpp.mov from fpp where fpp.con_fecha),
  mv1 as (
    select mv.*,
           -- moneda y monto (1.7): «dudosa» = no se puede saber
           case when mv.cur = 'USD' then case when mv.usd > 0 then 'USD' end
                when mv.usd > 0 then case when coalesce(mv.tc, 0) <= 0 then null
                                          when abs(mv.amount_crc - mv.usd * mv.tc) <= greatest(1, abs(mv.amount_crc) / 100) then 'USD'
                                          else 'CRC' end
                else 'CRC' end as pmon,
           (mv.cur <> 'USD' and mv.usd > 0 and coalesce(mv.tc, 0) > 0
            and abs(mv.amount_crc - mv.usd * mv.tc) > greatest(1, abs(mv.amount_crc) / 100)) as mixto
      from mv
  ),
  caja_rows as (
    select case when mv1.movement_type = 'ingreso' then 'ingreso' else 'pago' end as hecho, mv1.id as hecho_id,
           case when mv1.movement_type = 'ingreso' then 'devolucion' else 'pago' end as clase,
           case when mv1.movement_type = 'ingreso' then 'debe' else 'haber' end as lado,
           mv1.msup as sup, mv1.loc as el, coalesce(mv1.pmon, 'CRC') as moneda,
           case when mv1.pmon = 'USD' then mv1.usd else mv1.amount_crc end
             - case when mv1.movement_type = 'egreso_mercaderia' then coalesce(apl.monto, 0) else 0 end as monto_real,
           mv1.amount_crc as monto_hecho,
           case when mv1.movement_type = 'ingreso' then mv1.created_at else coalesce(ed.en, mv1.created_at) end as fecha,
           mv1.created_at as registrado,
           case when mv1.status is distinct from 'aprobado' then 'no_aprobado'
                when mv1.msup is null then case when mv1.movement_type = 'ingreso' then 'devolucion_sin_asignar' else 'sin_proveedor' end
                when not mv1.s_activo then 'proveedor_inactivo'
                when mv1.s_ced is null then 'sin_cedula'
                when exists (select 1 from srv where srv.loc = mv1.loc and srv.ced = mv1.s_ced) then 'servicio_banco'
                when exists (select 1 from nofe where nofe.sup = mv1.msup and nofe.loc = mv1.loc) then 'no_emite_fe'
                when mv1.id in (select b1.mov from b1) then 'factura_anterior_corte'
                when mv1.created_at > now() then 'pago_fecha_futura'
                when mv1.pmon is null then 'pago_moneda_dudosa'
           end as motivo,
           mv1.mixto, mv1.usd, apl.monto as aplicado, ed.en as aprobado_en, mv1.description,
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
    from caja_rows r
),
_cu (supplier_id, location_id, moneda, debe, pagado, exceso, nc_firme, nc_duda, neto, firme, n_nc_firme, estado, motivos, dudas) as materialized (
  with
  mo as materialized (select _mo.*, coalesce((_mo.extra ->> 'con_fecha_factura')::boolean, true) as con_fecha from _mo),
  cu as (
    select mo.supplier_id as sup, mo.location_id as loc, mo.moneda as mon,
           coalesce(sum(mo.monto) filter (where mo.dentro and mo.lado = 'debe'), 0) as debe,
           coalesce(sum(mo.monto) filter (where mo.dentro and mo.clase = 'pago'), 0) as pagado,
           coalesce(sum(mo.monto) filter (where mo.dentro and mo.nc = 'firme'), 0) as ncf,
           coalesce(sum(mo.monto) filter (where mo.dentro and mo.nc = 'en_duda'), 0) as ncd,
           count(*) filter (where mo.dentro and mo.nc = 'firme')::integer as nncf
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
         fin.dudas
    from fin
   where true
)
select 'cuentas' as que, count(*)::text as n from _cu where moneda = 'CRC'
union all select 'neto_a_favor', count(*)::text from _cu where moneda = 'CRC' and neto >= 500
union all select 'estado:' || estado, count(*)::text from _cu where moneda = 'CRC' group by estado
union all select 'usd:' || estado, count(*)::text from _cu where moneda <> 'CRC' group by estado
union all select 'motivo:' || m, count(*)::text from _cu, unnest(motivos) m where estado = 'a_revisar' group by m
union all select 'con_nc_firme', count(*)::text from _cu where nc_firme > 0
union all select 'sin_cuenta:' || motivo, count(distinct (supplier_id, location_id))::text from _mo
   where motivo in ('sin_cedula', 'proveedor_inactivo', 'servicio_banco', 'no_emite_fe') group by motivo
union all select 'fuera:' || motivo, count(*)::text from _mo where not dentro group by motivo
union all select 'pagos_en_cuenta', count(*)::text from _mo where dentro and clase = 'pago'
union all select 'hechos', count(*)::text from _mo
order by 1;
