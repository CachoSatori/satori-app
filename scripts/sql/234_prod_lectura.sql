-- 234_prod_lectura · SOLO LECTURA (PASE-234 §3 y §5). La misma cuenta que _fe_saldo_base(null) escrita como consulta, para
-- leer prod ANTES de que exista la función y comparar DESPUÉS con fe_saldos(null). No escribe nada: `set local` y
-- set_config(…, true) duran solo la transacción de la lectura. Toma el JWT de un owner activo para que fe_conciliacion
-- deje leer (como lo haría el owner en la app). Devuelve solo conteos por motivo: ni montos ni nombres.
-- Si cambia la 234, esta consulta se actualiza en el mismo PR (la prueba de que son la misma cuenta es el humo de §5).
set local search_path = public, pg_temp;
set local enable_nestloop = off;
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'owner' and is_active order by id limit 1), 'role', 'authenticated')::text, true);
  with
  conc0 as materialized (select public.fe_conciliacion(null, least(400, greatest(7, ((now() at time zone 'America/Costa_Rica')::date - (public.fe_corte_historico() at time zone 'America/Costa_Rica')::date + 1)))) as v),
  cj as materialized (
    select c from jsonb_array_elements(coalesce((select v from conc0) -> 'comprobantes', '[]'::jsonb)) c
     where c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra')
  ),
  fc as materialized (
    select (c ->> 'id')::uuid as fid, c ->> 'location_id' as el, (c ->> 'supplier_id')::uuid as sup,
           c ->> 'emisor_nombre' as emisor, c ->> 'consecutivo' as consec, c ->> 'clave_fin' as clave_fin,
           c ->> 'moneda' as moneda, coalesce((c ->> 'total')::numeric, 0) as total, coalesce((c ->> 'margen')::numeric, 0) as margen,
           c ->> 'estado' as estado, coalesce(c ->> 'clase', 'normal') as clase,
           (c ->> 'pago_movimiento')::uuid as mov, c ->> 'pago_estado' as pestado,
           coalesce(c -> 'notas', '[]'::jsonb) as notas,
           regexp_replace(coalesce(c ->> 'emisor_cedula', ''), '\D', '', 'g') as ced,
           (c ->> 'total') is null as total_nulo,
           ((c ->> 'fecha_emision')::date)::timestamp at time zone 'America/Costa_Rica' as fem,
           (c ->> 'fecha_emision')::date as fed
      from cj
  ),
  sinp as materialized (
    select fc.fid, fc.ced, fc.el, fc.fed
      from fc left join public.cash_movements m on m.id = fc.mov
     where fc.mov is null or m.amount_crc is null
  ),
  herm as (
    select distinct a.fid
      from fc a join sinp h on h.ced = a.ced and h.el is not distinct from a.el and h.fid <> a.fid
     where h.fed is null or a.fed is null or abs(h.fed - a.fed) <= 7
  ),
  ndsu as materialized (
    select distinct regexp_replace(coalesce(c ->> 'emisor_cedula', ''), '\D', '', 'g') as ced, c ->> 'location_id' as el
      from jsonb_array_elements(coalesce((select v from conc0) -> 'comprobantes', '[]'::jsonb)) c
     where c ->> 'tipo' in ('nota_credito', 'nota_debito') and c ->> 'factura_id' is null
       and coalesce(c ->> 'nc_vinculo', '') <> 'historica'
       and coalesce(c ->> 'estado', '') not in ('excluida', 'rechazada_hacienda')
  ),
  nmov as (
    select fc.mov, count(*) as n from fc where fc.mov is not null group by fc.mov
  ),
  nt as (
    select fc.fid, n ->> 'tipo' as ntipo, coalesce((n ->> 'total')::numeric, 0) as nmonto, n ->> 'efecto' as efecto,
           coalesce((n ->> 'descontado')::boolean, false) as descontado, (n ->> 'recibido_en')::timestamptz as nrec,
           (n ->> 'id')::uuid as nid
      from fc cross join jsonb_array_elements(fc.notas) n
  ),
  ntm as (
    select nt.fid, bool_or(n.moneda is distinct from fc.moneda) as otra_moneda,
           bool_or(regexp_replace(coalesce(n.emisor_cedula, ''), '\D', '', 'g') is distinct from fc.ced) as otro_emisor,
           bool_or(n.total_comprobante is null) as total_nulo
      from nt join public.fe_comprobantes n on n.id = nt.nid join fc on fc.fid = nt.fid
     group by nt.fid
  ),
  rep as (
    select r.comprobante_id as nid
      from public.fe_referencias r where r.comprobante_id in (select nt.nid from nt)
     group by 1 having count(distinct coalesce(r.clave_ref, r.consecutivo_ref, btrim(r.numero))) > 1
    union
    select nt.nid from nt group by 1 having count(distinct nt.fid) > 1
  ),
  ns as (
    select nt.fid,
           bool_or(nt.nid in (select rep.nid from rep)) as repartida,
           bool_or(nt.efecto = 'anula') as anula,
           coalesce(sum(nt.nmonto) filter (where nt.ntipo = 'nota_credito' and not nt.descontado and nt.nrec >= (select fe_corte_historico())
                                             and nt.efecto in ('anula', 'devolucion', 'ajuste_precio')), 0) as nc,
           coalesce(sum(nt.nmonto) filter (where nt.ntipo = 'nota_debito'), 0) as nd,
           bool_or(nt.efecto in ('por_decidir', 'excede', 'sustituye')) as sin_decidir
      from nt group by nt.fid
  ),
  fx as materialized (
    select f.id as fid, f.clave, f.consecutivo, regexp_replace(coalesce(f.emisor_cedula, ''), '\D', '', 'g') as ced
      from public.fe_comprobantes f where f.id in (select fc.fid from fc)
  ),
  apunta as (
    select fx.fid, r.comprobante_id as nid
      from fx join public.fe_referencias r on r.clave_ref = fx.clave
    union
    select fx.fid, r.comprobante_id
      from fx join public.fe_referencias r on r.clave_ref is null and r.consecutivo_ref = fx.consecutivo
      join public.fe_comprobantes n on n.id = r.comprobante_id
     where regexp_replace(coalesce(n.emisor_cedula, ''), '\D', '', 'g') = fx.ced
    union
    select d.factura_id, d.comprobante_id
      from public.fe_nota_decisiones d where d.vigente and d.factura_id in (select fc.fid from fc)
  ),
  sueltas as (
    select distinct a.fid
      from apunta a join public.fe_comprobantes n on n.id = a.nid and n.tipo in ('nota_credito', 'nota_debito')
     where not exists (select 1 from nt where nt.fid = a.fid and nt.nid = a.nid)
  ),
  movs as materialized (select distinct fc.mov from fc where fc.mov is not null),
  ap as (
    select a.applied_to_movement_id as mov, sum(a.amount_applied) as aplicado
      from public.credit_applications a where a.applied_to_movement_id in (select movs.mov from movs) and not a.reversed
     group by 1
  ),
  dc as (
    select d.linked_movement_id as mov,
           sum(greatest(1, case when jsonb_typeof(d.raw_json -> 'documentos') = 'array'
                                then jsonb_array_length(d.raw_json -> 'documentos') else 1 end)) as n
      from public.documents d where d.linked_movement_id in (select movs.mov from movs)
     group by 1
  ),
  gr as (
    select g.cash_movement_id as mov, count(*) as n
      from public.fe_pago_grupos g where g.vigente and g.cash_movement_id in (select movs.mov from movs)
     group by 1
  ),
  fotos as materialized (
    select d.id as did, d.linked_movement_id as mov,
           nullif(btrim(coalesce(x.v ->> 'clave_fe', case when x.i = 1 then d.clave_fe end, '')), '') as clave
      from public.documents d
     cross join lateral jsonb_array_elements(
             case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos'
                  else jsonb_build_array(coalesce(d.raw_json, '{}'::jsonb)) end) with ordinality x(v, i)
     where d.linked_movement_id in (select movs.mov from movs)
  ),
  hf as (
    select z.mov, count(distinct z.fid) as n
      from (select fo.mov, f.id as fid
              from fotos fo join public.fe_comprobantes f on f.clave = fo.clave and f.tipo in ('factura', 'tiquete', 'factura_compra')
            union
            select fo.mov, x.comprobante_id
              from fotos fo join public.fe_cruces x on x.document_id = fo.did and x.vigente and x.decision = 'elegir'
            union
            select g.cash_movement_id, g.comprobante_id
              from public.fe_pago_grupos g where g.vigente and g.cash_movement_id in (select movs.mov from movs)) z
     group by z.mov
  ),
  cp as (
    select distinct s.source_movement_id as mov from public.supplier_credits s where s.source_movement_id in (select movs.mov from movs)
  ),
  fotf as materialized (
    select fx.fid, d.linked_movement_id as mov
      from fx join public.documents d on d.clave_fe = fx.clave
    union
    select fx.fid, d.linked_movement_id
      from public.documents d
     cross join lateral jsonb_array_elements(d.raw_json -> 'documentos') x(v)
      join fx on fx.clave = btrim(x.v ->> 'clave_fe')
     where jsonb_typeof(d.raw_json -> 'documentos') = 'array'
    union
    select x.comprobante_id, d.linked_movement_id
      from public.fe_cruces x join public.documents d on d.id = x.document_id
     where x.vigente and x.decision = 'elegir' and x.comprobante_id in (select fx.fid from fx)
  ),
  fo as (
    select fotf.fid, count(distinct fotf.mov) as movs, min(fotf.mov::text)::uuid as uno
      from fotf where fotf.mov is not null group by 1
  ),
  crd as (
    select s.supplier_id as sup, max(s.created_at) as ultimo
      from public.supplier_credits s where s.supplier_id in (select fc.sup from fc) group by 1
  ),
  ing as (
    select distinct i.supplier_id as sup, i.location_id as el
      from public.cash_movements i
     where i.movement_type = 'ingreso' and i.created_at >= (select fe_corte_historico()) and i.supplier_id in (select fc.sup from fc)
  ),
  pg as (
    select fc.*, m.amount_crc as pmonto, m.currency::text as pmoneda, m.supplier_id as psup, m.location_id as ploc,
           m.movement_type::text as ptipo,
           coalesce(fo.movs > 1 or (fo.movs = 1 and fo.uno is distinct from fc.mov), false) as otra_foto,
           coalesce(crd.ultimo >= (select fe_corte_historico()), false) as credito_desde_pago,
           (fc.fem is null or m.created_at is null or m.created_at > now()) as fecha_dudosa,
           m.created_at < (select fe_corte_historico()) as pago_antes_corte,
           hm.fid is not null as hermana_sin_pago,
           coalesce(ntm.otro_emisor, false) as nota_otro_emisor,
           fc.total_nulo or coalesce(ntm.total_nulo, false) as total_nulo_x,
           ing.sup is not null as ingreso_proveedor,
           coalesce(ap.aplicado, 0) as aplicado,
           greatest(coalesce(nm.n, 0), coalesce(dc.n, 0) + coalesce(gr.n, 0), coalesce(hf.n, 0)) as n_fact,
           cp.mov is not null as credito_previo,
           coalesce(ntm.otra_moneda, false) as nota_otra_moneda,
           exists (select 1 from ndsu where ndsu.ced = fc.ced and ndsu.el is not distinct from fc.el) as nota_emisor_sin_unir,
           coalesce(ns.anula, false) as anula,
           coalesce(ns.nc, 0) as nc, coalesce(ns.nd, 0) as nd, coalesce(ns.sin_decidir, false) as sin_decidir,
           coalesce(ns.repartida, false) as repartida,
           su.fid is not null as suelta
      from fc
      left join public.cash_movements m on m.id = fc.mov
      left join nmov nm on nm.mov = fc.mov
      left join ap on ap.mov = fc.mov
      left join dc on dc.mov = fc.mov
      left join gr on gr.mov = fc.mov
      left join hf on hf.mov = fc.mov
      left join crd on crd.sup = fc.sup
      left join fo on fo.fid = fc.fid
      left join ing on ing.sup = fc.sup and ing.el = fc.el
      left join cp on cp.mov = fc.mov
      left join ntm on ntm.fid = fc.fid
      left join ns on ns.fid = fc.fid
      left join sueltas su on su.fid = fc.fid
      left join herm hm on hm.fid = fc.fid
  ),
  mo as (
    select pg.*,
           case when pg.mov is null or pg.pmonto is null then 'sin_pago'
                when pg.pestado is distinct from 'aprobado' then 'pago_no_aprobado'
                when pg.ptipo is distinct from 'egreso_mercaderia' then 'no_es_pago_mercaderia'
                when pg.estado in ('excluida', 'rechazada_hacienda') then 'excluida'
                when pg.clase <> 'normal' then 'reclasificada'
                when pg.estado not in ('conciliada', 'anulada_nc') then 'cruce_sin_confirmar'
                when pg.total_nulo_x then 'total_nulo'
                when pg.fecha_dudosa then 'fecha_dudosa'
                when pg.pago_antes_corte then 'pago_antes_del_corte'
                when pg.moneda is distinct from 'CRC' or pg.pmoneda is distinct from pg.moneda then 'moneda'
                when pg.sup is null or pg.psup is distinct from pg.sup then 'otro_proveedor'
                when pg.ploc is distinct from pg.el then 'otro_local'
                when pg.n_fact <> 1 then 'pago_compartido'
                when pg.aplicado <> 0 then 'pago_con_credito'
                when pg.credito_previo or pg.credito_desde_pago then 'credito_caja_previo'
                when pg.ingreso_proveedor then 'ingreso_proveedor'
                when pg.otra_foto then 'foto_en_otro_pago'
                when pg.nota_otra_moneda then 'nota_otra_moneda'
                when pg.nota_otro_emisor then 'nota_otro_emisor'
                when pg.sin_decidir then 'nota_por_decidir'
                when pg.suelta then 'nota_sin_unir'
                when pg.repartida then 'nc_repartida'
                when pg.nota_emisor_sin_unir then 'nota_sin_unir_emisor'
                when pg.total - pg.nc + pg.nd < 0 then 'notas_superan_factura'
                when pg.estado = 'anulada_nc' or pg.anula then 'nc_anula'
                when pg.pmonto > (pg.total - pg.nc + pg.nd) * 1.2 then 'pago_desproporcionado'
                when pg.hermana_sin_pago then 'factura_hermana_sin_pago'
           end as motivo
      from pg
  )
  , res as (
    select mo.*, case when mo.motivo is null then least(mo.pmonto - mo.aplicado, greatest(0, (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd))) else 0 end as base,
           (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd) as bruto,
           (select (x.c ->> 'total_recepcion')::numeric from cj x where (x.c ->> 'id')::uuid = mo.fid) as foto_total,
           exists (select 1 from public.supplier_credits s where s.supplier_id = mo.sup and s.created_at >= (select fe_corte_historico())) as cred_desde_corte
      from mo)
select coalesce(motivo, '(medible)') as motivo, count(*) as facturas,
       count(*) filter (where base > 0) as base_pos,
       count(*) filter (where motivo is not null and bruto > 0) as a_mano_lista,
       count(*) filter (where motivo is null and base > 0 and foto_total is not null and abs(pmonto - foto_total) > margen) as pago_distinto_foto,
       count(*) filter (where motivo is null and base > 0 and cred_desde_corte) as base_pos_con_credito_desde_corte,
       count(*) filter (where base > 0 and base <= margen) as base_dentro_margen
  from res group by 1 order by 2 desc;