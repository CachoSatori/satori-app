-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 234 · Compras: saldos a favor v2, PR 1 — la base se DERIVA de los hechos (solo lectura) ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Diseño: claude/DISENO-saldos-v2-2026-12-05.md (proyecto de Claude), §1, §2, §4, §6 y §7 fila «PR 1». Reemplaza a la
-- 225 / PR #457 (cerrado sin mergear). Decisiones del dueño (5-dic), tal cual las recomienda el diseño:
--   D-1 (a) el saldo se DERIVA por factura desde los hechos; el crédito (PR 2) guardará solo la decisión y un tope.
--   D-2 (a) un exceso ya aplicado queda «a revisar» y resta de los otros saldos del proveedor y local (PR 2).
--   D-3 (a) si la base sube, la amplía una persona (PR 2).
--   D-4 (a) lo no medible vale 0 y se trata a mano.
--
-- QUÉ HACE (solo lectura; nada escribe):
--   1. `_fe_saldo_base(local)` (interna): LA ÚNICA que hace la cuenta. Una fila por factura del cruce (las que
--      `fe_conciliacion` devuelve con la ventana desde el corte; el vínculo factura ↔ pago lo da el cruce, una sola verdad):
--        base = max(0, pagado_neto − (total − NC + ND))   si es medible;   0 si no (con el motivo).
--      · pagado_neto: el pago aprobado que el cruce le da a la factura (`amount_crc`), menos los créditos aplicados a ese
--        pago (que hoy siempre vale lo mismo: un pago con crédito aplicado es «no medible», D-4).
--      · NC: notas de crédito unidas a la factura con efecto anula, devolución o ajuste de precio, recibidas desde el
--        corte y no marcadas «ya lo descontaron». ND: TODAS las notas de débito unidas a la factura.
--      · LISTA BLANCA (ronda 5, D-4 «ante la duda vale 0»): la base solo puede ser > 0 si la factura es un CASO LIMPIO;
--        si falla cualquier condición, base 0 con el motivo de la primera que falla:
--         1. pago: el cruce le da UN pago (`sin_pago`), aprobado (`pago_no_aprobado`), egreso de MERCADERÍA
--            (`no_es_pago_mercaderia`), en la moneda de la factura y en colones (`moneda`), del proveedor del emisor
--            (`otro_proveedor`) y del local de la factura (`otro_local`);
--         2. factura no excluida ni rechazada (`excluida`), no reclasificada (`reclasificada`), con el cruce CONCILIADO
--            —la foto calza con lo esperado; «montos distintos» y todo lo demás, a mano— (`cruce_sin_confirmar`); con
--            total en la factura y en cada nota (`total_nulo`); con fecha de emisión y de pago, y el pago no en el futuro
--            (`fecha_dudosa`); el pago no es anterior al corte —desde ahí se miran créditos e ingresos— (`pago_antes_del_corte`);
--         3. el pago cubre SOLO esa factura —cruce, fotos con todos sus documentos, elegidas a mano y grupos, contadas
--            desde los hechos sin filtrar por local— (`pago_compartido`) y ninguna foto de la factura está unida a OTRO
--            pago (`foto_en_otro_pago`); ninguna otra factura del mismo emisor y local, emitida a ±7 días, queda sin pago
--            propio —el pago pudo cubrirla y la foto nombrar solo una— (`factura_hermana_sin_pago`);
--         4. sin crédito de Caja aplicado al pago (`pago_con_credito`), ni crédito de Caja del proveedor creado desde el
--            corte (no desde el pago: la FE puede llegar después), o de ese pago, con o sin origen, vivo o aplicado
--            (`credito_caja_previo`), ni ingreso de Caja con ese proveedor y local desde el corte (`ingreso_proveedor`);
--            el pago no supera en más del 20 % lo esperado de la factura (`pago_desproporcionado`);
--         5. notas: todas en la moneda de la factura (`nota_otra_moneda`) y del mismo emisor (`nota_otro_emisor`), decididas —ninguna por decidir, excede o
--            sustituye— (`nota_por_decidir`), toda nota que nombra a la factura está unida a ella (`nota_sin_unir`),
--            ninguna cubre otra factura (`nc_repartida`), ninguna nota sin unir del emisor y local en la ventana
--            (`nota_sin_unir_emisor`), las notas no superan la factura (`notas_superan_factura`) y ninguna NC la anula
--            (`nc_anula`: Hacienda anula y re-emite; era decisión del dueño, resuelta del lado seguro según D-4).
--        Además la base nunca supera el pagado neto.
--      · Lo que el cruce no trae (anterior al corte o fuera de la ventana) no aparece: vale 0 (deuda del ítem 54, hacia el
--        lado seguro).
--   2. `fe_saldos(local)` (owner y contador; el resto 42501): las facturas con base > 0 y las «a tratar a mano» (no
--      medibles en las que el pago supera lo esperado), con los números de hoy.
-- NO toca: `supplier_credits`, `credit_applications`, `apply_supplier_credit`, `cash_movements` (ni lee con candado: los
-- candados van en el PR 2), `fe_conciliacion`, `_fe_notas`, `fe_saldos_a_favor`, `fe_nota_decidir`, `fe_nota_deshacer`,
-- pantallas ni sagrados. Nada se puede aplicar todavía.
-- Vuelta atrás: scripts/sql/234_rollback.sql. Pruebas, oráculo y medición: scripts/sql/234_pruebas.py.
-- PASE: docs/pases/PASE-234-saldo-base.md.

-- ── 0. Guarda: lo que se lee tiene que ser lo de prod (md5 leído en PROD en solo lectura el 5-dic, ledger 228) ──────
do $guarda234$
begin
  if to_regprocedure('public.fe_corte_historico()') is null or to_regprocedure('public._fe211_puede_local(text)') is null
     or to_regprocedure('public._fe_rol_compras()') is null or to_regclass('public.credit_applications') is null
     or to_regclass('public.fe_pago_grupos') is null or to_regclass('public.fe_nota_decisiones') is null
     or to_regclass('public.fe_referencias') is null then
    raise exception '234: falta la 053, la 207, la 209, la 211 o la 212: se para sin tocar nada';
  end if;
  if to_regprocedure('public._fe_saldo_base(text)') is not null or to_regprocedure('public.fe_saldos(text)') is not null then
    raise exception '234: algo de la 234 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  -- se lee el JSON de fe_conciliacion (claves de la 212/216: comprobantes[].id, tipo, estado, clase, location_id,
  -- supplier_id, moneda, total, margen, pago_movimiento, pago_estado, notas[].id/tipo/total/efecto/descontado/recibido_en).
  -- La 226 y la 228 no la tocan. Si otra migración la reemplaza, se suma su md5 acá y se corre otra vez la batería.
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure)
     is distinct from '1d361f8a4ca16ba4135749c265276678' /* 216 */ then
    raise exception '234: public.fe_conciliacion no es la de la 216 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_corte_historico()'::regprocedure) is distinct from 'bd52bfbba0ab3fdd72dbfe9be337ae98' /* 209 */ then
    raise exception '234: public.fe_corte_historico no es la de la 209 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public._fe_rol_compras()'::regprocedure) is distinct from '88a1994ee678b4e3640426fb3e88260e' /* 207 */ then
    raise exception '234: public._fe_rol_compras no es la de la 207 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public._fe211_puede_local(text)'::regprocedure) is distinct from '687c670838af5a67b5b77c014c4058fa' /* 211 */ then
    raise exception '234: public._fe211_puede_local no es la de la 211 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda234$;

-- ── 1. _fe_saldo_base: la única cuenta ──────────────────────────────────────────────────────────────────────────────
create function public._fe_saldo_base(p_local text default null)
returns table (factura_id uuid, location_id text, supplier_id uuid, emisor_nombre text, consecutivo text, clave_fin text,
               moneda text, total numeric, nc numeric, nd numeric, margen numeric, pago_movimiento uuid, pago_monto numeric,
               aplicado_al_pago numeric, pagado_neto numeric, bruto numeric, base numeric, motivo text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
#variable_conflict use_column
declare
  v_corte timestamptz := public.fe_corte_historico();
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;
  v_dias  integer;
  v_conc  jsonb;
begin
  -- la ventana del cruce arranca en el corte (D-40-1); lo que queda afuera no aparece = 0
  v_dias := least(400, greatest(7, v_hoy - (v_corte at time zone 'America/Costa_Rica')::date + 1));
  v_conc := public.fe_conciliacion(p_local, v_dias);
  return query
  with
  cj as materialized (
    select c from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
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
           -- ronda 6: el día de emisión (CR) desde su inicio: más temprano que la hora real → del lado seguro
           ((c ->> 'fecha_emision')::date)::timestamp at time zone 'America/Costa_Rica' as fem,
           (c ->> 'fecha_emision')::date as fed
      from cj
  ),
  -- ronda 8 (hallazgo 1): facturas del cruce SIN pago propio (el cruce no les da pago, o el pago ya no existe). Si una
  -- factura con pago tiene una «hermana» así —mismo emisor y local, emitida a ±7 días—, el pago pudo cubrir las dos (la
  -- foto nombra solo una): no se sabe cuánto se pagó de más → a mano (D-4). Cuentan todas, también excluidas o
  -- reclasificadas (del lado seguro); una sin fecha de emisión cuenta siempre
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
  -- ronda 4 (H2) y lista blanca (ronda 5): notas de crédito o de débito del cruce (desde el corte, dentro de la ventana)
  -- que no quedaron unidas a ninguna factura (sin referencia, ilegible, de otro local, a varias, «no tenemos esa
  -- factura»…) y no están excluidas ni rechazadas: cambian lo que se debe al emisor y no se sabe a qué factura → las
  -- facturas de ese emisor en ese local, a mano (D-4)
  ndsu as materialized (
    select distinct regexp_replace(coalesce(c ->> 'emisor_cedula', ''), '\D', '', 'g') as ced, c ->> 'location_id' as el
      from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
     where c ->> 'tipo' in ('nota_credito', 'nota_debito') and c ->> 'factura_id' is null
       and coalesce(c ->> 'nc_vinculo', '') <> 'historica'   -- unida a una factura anterior al corte: es de esa
       and coalesce(c ->> 'estado', '') not in ('excluida', 'rechazada_hacienda')
  ),
  -- facturas que el cruce le da a cada pago
  nmov as (
    select fc.mov, count(*) as n from fc where fc.mov is not null group by fc.mov
  ),
  nt as (
    select fc.fid, n ->> 'tipo' as ntipo, coalesce((n ->> 'total')::numeric, 0) as nmonto, n ->> 'efecto' as efecto,
           coalesce((n ->> 'descontado')::boolean, false) as descontado, (n ->> 'recibido_en')::timestamptz as nrec,
           (n ->> 'id')::uuid as nid
      from fc cross join jsonb_array_elements(fc.notas) n
  ),
  -- ronda 4 (H4): la moneda de cada nota unida (el cruce no la trae en el JSON de la factura)
  ntm as (
    select nt.fid, bool_or(n.moneda is distinct from fc.moneda) as otra_moneda,
           -- ronda 6: nota de OTRO emisor unida (a mano) · nota sin total
           bool_or(regexp_replace(coalesce(n.emisor_cedula, ''), '\D', '', 'g') is distinct from fc.ced) as otro_emisor,
           bool_or(n.total_comprobante is null) as total_nulo
      from nt join public.fe_comprobantes n on n.id = nt.nid join fc on fc.fid = nt.fid
     group by nt.fid
  ),
  -- ronda 2 del verificador: una nota que cubre MÁS de una factura (referencias a varias, o unida a varias: la «anula»
  -- repartida de _fe_notas cuenta en cada factura su total, no el monto de la nota) → las facturas que cubre, a mano (D-4)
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
           coalesce(sum(nt.nmonto) filter (where nt.ntipo = 'nota_credito' and not nt.descontado and nt.nrec >= v_corte
                                             and nt.efecto in ('anula', 'devolucion', 'ajuste_precio')), 0) as nc,
           coalesce(sum(nt.nmonto) filter (where nt.ntipo = 'nota_debito'), 0) as nd,
           bool_or(nt.efecto in ('por_decidir', 'excede', 'sustituye')) as sin_decidir
      from nt group by nt.fid
  ),
  -- notas que apuntan a la factura (referencia por clave, por consecutivo del mismo emisor, o decisión a mano) y NO
  -- están unidas a ella: la cuenta no se puede hacer (una ND reclasificada o de otra moneda dejaría la base arriba)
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
  -- por pago (una pasada agregada cada uno, joins por llave): créditos aplicados, fotos unidas (con todas sus facturas)
  -- y grupos vigentes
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
  -- ronda 4 (H1): facturas que toma cada pago DESDE LOS HECHOS, sin filtrar por local ni por rol: las que nombran sus
  -- fotos por clave (también las de varias facturas), las elegidas a mano sobre esas fotos y las agrupadas al pago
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
  -- ronda 4 (H3): un crédito de Caja («sobrepago» u otro) que nació de ESTE pago: lo pagado de más ya se convirtió en
  -- crédito (y quizá ya se usó) → a mano
  cp as (
    select distinct s.source_movement_id as mov from public.supplier_credits s where s.source_movement_id in (select movs.mov from movs)
  ),
  -- ronda 5 (lista blanca): las fotos que nombran a la factura (por clave, también dentro de una foto de varias, o
  -- elegidas a mano), con el pago al que están unidas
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
  -- (P2) por factura: cuántos pagos distintos tienen sus fotos (y cuál, si es uno)
  fo as (
    select fotf.fid, count(distinct fotf.mov) as movs, min(fotf.mov::text)::uuid as uno
      from fotf where fotf.mov is not null group by 1
  ),
  -- (P2) una pasada agregada por proveedor: el último crédito de Caja y los ingresos de la ventana
  crd as (
    select s.supplier_id as sup, max(s.created_at) as ultimo
      from public.supplier_credits s where s.supplier_id in (select fc.sup from fc) group by 1
  ),
  ing as (
    select distinct i.supplier_id as sup, i.location_id as el
      from public.cash_movements i
     where i.movement_type = 'ingreso' and i.created_at >= v_corte and i.supplier_id in (select fc.sup from fc)
  ),
  pg as (
    select fc.*, m.amount_crc as pmonto, m.currency::text as pmoneda, m.supplier_id as psup, m.location_id as ploc,
           m.movement_type::text as ptipo,
           -- ronda 5: una foto de la factura unida a OTRO pago (pago parcial, cambiar pago, foto + grupo…)
           coalesce(fo.movs > 1 or (fo.movs = 1 and fo.uno is distinct from fc.mov), false) as otra_foto,
           -- ronda 5: cualquier crédito de Caja del proveedor nacido desde el pago (con o sin origen, vivo, aplicado o
           -- revertido): no se sabe si es este sobrepago → a mano. supplier_credits no tiene local: se mira el proveedor
           -- ronda 7: cualquier crédito de Caja del proveedor DESDE EL CORTE (no desde el pago: la FE puede emitirse después
           -- del pago, «cambiar pago» deja un pago más nuevo, el reloj del teléfono adelanta el pago, el crédito se carga
           -- minutos antes): no se sabe si es este sobrepago → a mano
           coalesce(crd.ultimo >= v_corte, false) as credito_desde_pago,
           -- ronda 6: duda de fecha (sin fecha de emisión o de pago, o pago con fecha futura) → a mano
           (fc.fem is null or m.created_at is null or m.created_at > now()) as fecha_dudosa,
           -- ronda 8 (hallazgo 2): un pago ANTERIOR al corte: los créditos de Caja y los ingresos del proveedor se miran
           -- desde el corte, así que el crédito o el vuelto de ese día no se verían → a mano
           m.created_at < v_corte as pago_antes_corte,
           hm.fid is not null as hermana_sin_pago,
           coalesce(ntm.otro_emisor, false) as nota_otro_emisor,
           fc.total_nulo or coalesce(ntm.total_nulo, false) as total_nulo_x,
           -- ronda 5: un ingreso de Caja con ese proveedor y local en la ventana (devolución de plata, cambio mal cargado…)
           ing.sup is not null as ingreso_proveedor,
           coalesce(ap.aplicado, 0) as aplicado,
           -- facturas que cubre el pago, también fuera del cruce: cada foto unida (con todas sus facturas) y cada grupo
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
                -- ronda 6: solo «conciliada» (la foto calza con lo esperado); «montos distintos» y todo lo demás, a mano. La
                -- «anulada por NC» sigue a su motivo propio más abajo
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
                -- ronda 1 del verificador: las notas no pueden dejar la factura por debajo de 0 (una «anula» dentro del margen,
                -- un margen alto del proveedor, un efecto puesto a mano, una NC unida a mano a una factura más chica, varias
                -- NC que juntas pasan el total): no se sabe cuánto se pagó de más → a mano (D-4)
                when pg.total - pg.nc + pg.nd < 0 then 'notas_superan_factura'
                -- ronda 5: una NC que anula la factura (el flujo de Hacienda es anular y re-emitir; la re-emitida puede no
                -- tener foto) → a mano. Era una decisión del dueño; se resuelve del lado seguro según D-4
                when pg.estado = 'anulada_nc' or pg.anula then 'nc_anula'
                -- ronda 7: el pago supera en más del 20 % lo esperado de la factura (factura − NC + ND): pago mal tecleado,
                -- pago de otra cosa… → a mano
                when pg.pmonto > (pg.total - pg.nc + pg.nd) * 1.2 then 'pago_desproporcionado'
                -- ronda 8: otra factura del mismo emisor y local, a ±7 días, sin pago propio: el pago pudo cubrirla (la
                -- foto nombra solo una) → a mano
                when pg.hermana_sin_pago then 'factura_hermana_sin_pago'
           end as motivo
      from pg
  )
  select mo.fid, mo.el, mo.sup, mo.emisor, mo.consec, mo.clave_fin, mo.moneda, mo.total, mo.nc, mo.nd, mo.margen, mo.mov,
         mo.pmonto, mo.aplicado, mo.pmonto - mo.aplicado,
         (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd),
         -- red de seguridad: la base nunca supera lo que de verdad se pagó (pagado neto)
         case when mo.motivo is null
              then least(mo.pmonto - mo.aplicado, greatest(0, (mo.pmonto - mo.aplicado) - (mo.total - mo.nc + mo.nd))) else 0 end,
         mo.motivo
    from mo;
end;
$function$;
revoke all on function public._fe_saldo_base(text) from public, anon, authenticated;
comment on function public._fe_saldo_base(text) is
  'Mig 234 (saldos v2, D-1). LA ÚNICA cuenta del saldo a favor: por factura del cruce, base = max(0, pagado neto − (factura − NC + ND)); no medible ⇒ 0 con su motivo (D-4). Solo lectura. Interna: la llaman fe_saldos y (PR 2) el control al aplicar.';

-- ── 2. fe_saldos: lectura para owner y contador ─────────────────────────────────────────────────────────────────────
create function public.fe_saldos(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Los saldos a favor los ven el dueño y el contador' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe211_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  return jsonb_build_object('rol', v_rol, 'corte', public.fe_corte_historico(),
    'facturas', coalesce((select jsonb_agg(jsonb_build_object(
        'factura_id', b.factura_id, 'location_id', b.location_id, 'supplier_id', b.supplier_id, 'proveedor', sp.name,
        'emisor_nombre', b.emisor_nombre, 'consecutivo', b.consecutivo, 'clave_fin', b.clave_fin, 'moneda', b.moneda,
        'total', b.total, 'nc', b.nc, 'nd', b.nd, 'margen', b.margen, 'pago_movimiento', b.pago_movimiento,
        'pago_monto', b.pago_monto, 'aplicado_al_pago', b.aplicado_al_pago, 'pagado_neto', b.pagado_neto,
        'bruto', b.bruto, 'base', b.base, 'motivo', b.motivo, 'a_mano', b.motivo is not null)
        order by (b.motivo is not null), b.emisor_nombre, b.consecutivo, b.factura_id)
      from public._fe_saldo_base(p_local) b
      left join public.suppliers sp on sp.id = b.supplier_id
     where b.base > 0 or (b.motivo is not null and b.bruto > 0)), '[]'::jsonb));
end;
$function$;
revoke all on function public.fe_saldos(text) from public, anon, authenticated;
grant execute on function public.fe_saldos(text) to authenticated;
comment on function public.fe_saldos(text) is
  'Mig 234 (saldos v2). Owner y contador: facturas con saldo a favor derivado (base > 0) y las no medibles que hay que tratar a mano (el pago supera lo esperado). Solo lectura; nada se aplica todavía (PR 2).';
