-- 221 · Lecturas de PROD (SOLO LECTURA; correr con el ref de prod en pantalla, regla 7). Devuelve solo conteos y montos
-- agregados por mes: NUNCA números de factura ni nombres. Los montos en colones no van al repo (PASE-221 los da en
-- proporciones); se los lleva el dueño en el chat.
-- Antes (regla de la 184, reproducida: líneas bajo la moda + «cambio de lista») vs después (descuento_crc del PoS sin
-- respaldo, como la 221), con y sin el corte lc_excepciones_desde (12-nov en Santa Teresa), y el caso «precio bajado a mano
-- sin descuento registrado» (línea bajo la moda en factura con descuento_crc = 0). Tarda ~10 s.
with par as (select 'santa-teresa'::text loc, date '2026-09-01' d0, date '2026-12-02' d1,
                    ('2026-09-01'::timestamp at time zone 'America/Costa_Rica') vi, ('2026-12-03'::timestamp at time zone 'America/Costa_Rica') vf),
dmk as materialized (
  select t.id tid, bool_or(mk.pct_esperado is null) total, array_agg(mk.pct_esperado) filter (where mk.pct_esperado is not null) pcts
    from par, public.pos_ndf_ticket_lines z join public.pos_ndf_tickets t on t.id = z.ticket_id
    join public.club_marcadores_descuento mk on mk.activo and mk.codigo_producto = z.codigo_producto
   where mk.location_id = par.loc and t.local = par.loc and t.estado = 'C' and t.fecha_registra >= par.vi - interval '30 days' and t.fecha_registra < par.vf
   group by t.id),
dpr as materialized (
  select l.ticket_id tid, l.codigo_producto cod, round(l.monto / l.cantidad, 2) u, l.cantidad q,
         (t.fecha_registra at time zone 'America/Costa_Rica')::date dia, (k.tid is not null) mk, coalesce(k.total,false) mk_total, k.pcts mk_pcts
    from par, public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id left join dmk k on k.tid = t.id
   where t.local = par.loc and t.estado = 'C' and t.fecha_registra >= par.vi - interval '30 days' and t.fecha_registra < par.vf
     and l.cantidad > 0 and l.monto > 0 and not l.es_cortesia and not l.es_pax and l.codigo_producto is not null),
cup as materialized (
  select distinct unnest(case when cm_t.id is not null then array[cm_t.id] else public.club_cruce_facturas(par.loc, m.pos_ref, m.factura_pos) end) tid
    from par, public.club_movimientos m
    left join public.club_cruces_manuales cm on cm.movimiento_id = m.id
    left join public.pos_ndf_tickets cm_t on cm_t.local = m.location_id and cm_t.numero_factura = cm.numero_factura
   where m.location_id = par.loc and m.origen = 'app' and m.tipo in ('tarjeta','canje') and m.cupon_id is not null
     and (m.factura_pos is not null or m.pos_ref is not null) and m.fecha_visita >= par.vi - interval '1 day' and m.fecha_visita < par.vf + interval '1 day'),
tks as materialized (
  select t.id tid, (t.fecha_registra at time zone 'America/Costa_Rica')::date dia, coalesce(t.descuento_crc,0) d,
         (select coalesce(sum(l.monto),0) from public.pos_ndf_ticket_lines l where l.ticket_id = t.id) neto,
         (c.tid is not null) cup, coalesce(k.total,false) mkt, k.pcts
    from par, public.pos_ndf_tickets t left join cup c on c.tid = t.id left join dmk k on k.tid = t.id
   where t.local = par.loc and t.estado = 'C' and t.fecha_registra >= par.vi and t.fecha_registra < par.vf),
dcand as materialized (
  select p.* from par, dpr p join (select cod, max(u) umax from dpr where not mk group by cod) mx on mx.cod = p.cod
   where p.dia >= par.d0 and p.dia <= par.d1 and p.u < mx.umax * 0.99 and not p.mk_total and p.tid not in (select tid from cup where tid is not null)),
dday as materialized (select cod, dia, u, count(*) n from dpr where not mk group by cod, dia, u),
dref as materialized (
  select distinct on (z.cod, z.dia) z.cod, z.dia, z.u ref from (select d.cod, d.dia, x.u, sum(x.n) n from (select distinct cod, dia from dcand) d
    join dday x on x.cod = d.cod and x.dia >= d.dia - 30 and x.dia < d.dia group by 1,2,3) z order by z.cod, z.dia, z.n desc, z.u desc),
ddia as materialized (select cod, dia, array_agg(u) us, array_agg(n) ns from (select cod, dia, u, count(*) n from dpr where not mk_total group by 1,2,3) z group by 1,2),
lin as materialized (
  select k.tid, k.dia, round((r.ref - k.u) * k.q) est,
     ((select sum(x.n) filter (where x.u <= k.u * 1.001)::numeric / nullif(sum(x.n), 0) from unnest(q.us, q.ns) x(u, n)) < 0.6) pasa_old
    from dcand k join dref r on r.cod = k.cod and r.dia = k.dia left join ddia q on q.cod=k.cod and q.dia=k.dia
   where k.u < r.ref * 0.99 and (k.mk_pcts is null or not exists (select 1 from unnest(k.mk_pcts) x(p) where abs(100 * (1 - k.u / r.ref) - x.p) <= 1.5))),
tt as (
  select t.*, (t.d > 0 and t.pcts is not null and exists (select 1 from unnest(t.pcts) x(p) where abs(100 * t.d / (t.neto + t.d) - x.p) <= 1.5)) mkpct,
     (select count(*) from lin where lin.tid = t.tid and lin.pasa_old) old_n, (select sum(est) from lin where lin.tid = t.tid and lin.pasa_old) old_m,
     (select count(*) from lin where lin.tid = t.tid) est_n
    from tks t)
select to_char(dia,'YYYY-MM') mes, dia >= date '2026-11-12' desde_corte,
  count(*) filter (where d > 0) facturas_con_descuento_pos, round(sum(d)) descuento_pos_total,
  count(*) filter (where old_n > 0) antes_facturas, sum(old_n) antes_lineas, sum(old_m) antes_monto,
  count(*) filter (where d > 0 and not cup and not mkt and not mkpct) despues_facturas,
  round(sum(d) filter (where d > 0 and not cup and not mkt and not mkpct)) despues_monto,
  count(*) filter (where d > 0 and cup) resp_cupon, count(*) filter (where d > 0 and not cup and mkt) resp_marcador_total,
  count(*) filter (where d > 0 and not cup and not mkt and mkpct) resp_marcador_pct,
  count(*) filter (where old_n > 0 and d = 0) antes_sin_descuento_pos,
  count(*) filter (where d = 0 and est_n > 0 and not cup and not mkt) precio_bajado_sin_descuento
from tt group by 1,2 order by 1,2;

-- ── Lectura 2 (ronda 2, 3-dic): pax fuera del neto. SOLO LECTURA, solo conteos. Mismas reglas de respaldo que la 221,
-- con el % de la factura calculado con y sin las líneas de pax; cuántas cambian de «sale» y de clasificación.
with par as (select 'santa-teresa'::text loc,
                    ('2026-11-12'::timestamp at time zone 'America/Costa_Rica') vi, ('2026-12-03'::timestamp at time zone 'America/Costa_Rica') vf),
dmk as materialized (
  select t.id tid, bool_or(mk.pct_esperado is null) total, array_agg(mk.pct_esperado) filter (where mk.pct_esperado is not null) pcts
    from par, public.pos_ndf_ticket_lines z join public.pos_ndf_tickets t on t.id = z.ticket_id
    join public.club_marcadores_descuento mk on mk.activo and mk.codigo_producto = z.codigo_producto
   where mk.location_id = par.loc and t.local = par.loc and t.estado = 'C' and t.fecha_registra >= par.vi and t.fecha_registra < par.vf
   group by t.id),
cup as materialized (
  select distinct unnest(case when cm_t.id is not null then array[cm_t.id] else public.club_cruce_facturas(par.loc, m.pos_ref, m.factura_pos) end) tid
    from par, public.club_movimientos m
    left join public.club_cruces_manuales cm on cm.movimiento_id = m.id
    left join public.pos_ndf_tickets cm_t on cm_t.local = m.location_id and cm_t.numero_factura = cm.numero_factura
   where m.location_id = par.loc and m.origen = 'app' and m.tipo in ('tarjeta','canje') and m.cupon_id is not null
     and (m.factura_pos is not null or m.pos_ref is not null) and m.fecha_visita >= par.vi - interval '1 day' and m.fecha_visita < par.vf + interval '1 day'),
tks as (
  select t.id tid, (t.fecha_registra at time zone 'America/Costa_Rica')::date dia, coalesce(t.descuento_crc,0) d,
         (select coalesce(sum(l.monto),0) from public.pos_ndf_ticket_lines l where l.ticket_id = t.id) neto_con,
         (select coalesce(sum(l.monto),0) from public.pos_ndf_ticket_lines l where l.ticket_id = t.id and not coalesce(l.es_pax,false)) neto_sin,
         (select count(*) from public.pos_ndf_ticket_lines l where l.ticket_id = t.id and l.es_pax and l.monto > 0) pax_n,
         (c.tid is not null) cup, coalesce(k.total,false) mkt, k.pcts
    from par, public.pos_ndf_tickets t left join cup c on c.tid = t.id left join dmk k on k.tid = t.id
   where t.local = par.loc and t.estado = 'C' and t.fecha_registra >= par.vi and t.fecha_registra < par.vf),
tt as (
  select t.*, case when neto_con + d > 0 then 100 * d / (neto_con + d) end pct_con,
              case when neto_sin + d > 0 then 100 * d / (neto_sin + d) end pct_sin
    from tks t where d > 0),
uu as (
  select tt.*,
    (neto_con + d > 0 and not cup and not mkt and (pcts is null or not exists (select 1 from unnest(pcts) z(p) where abs(pct_con - z.p) <= 1.5))) sale_con,
    (neto_sin + d > 0 and not cup and not mkt and (pcts is null or not exists (select 1 from unnest(pcts) z(p) where abs(pct_sin - z.p) <= 1.5))) sale_sin,
    (select dt.nombre from public.club_descuentos_tipo dt where dt.location_id = 'santa-teresa' and dt.activo and abs(pct_con - dt.pct) <= 1.5 order by abs(pct_con - dt.pct), dt.pct limit 1) clas_con,
    (select dt.nombre from public.club_descuentos_tipo dt where dt.location_id = 'santa-teresa' and dt.activo and abs(pct_sin - dt.pct) <= 1.5 order by abs(pct_sin - dt.pct), dt.pct limit 1) clas_sin
    from tt)
select case when dia <= date '2026-11-30' then 'nov 12-30' else 'dic 1-2' end tramo,
  count(*) filter (where sale_con) sale_con_pax, count(*) filter (where sale_sin) sale_sin_pax,
  count(*) filter (where sale_con <> sale_sin) cambian_si_sale,
  count(*) filter (where sale_sin and pax_n > 0) sin_respaldo_con_linea_pax,
  count(*) filter (where sale_sin and clas_con is distinct from clas_sin) cambian_clasificacion,
  (select count(*) from public.club_descuentos_tipo where location_id = 'santa-teresa' and activo) tipos_activos
from uu group by 1 order by 1 desc;
