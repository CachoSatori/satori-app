-- P2 · métricas de la bitácora temporal (SPEC-pos-cuenta-al-pagarse §5: P2, P3, P4). SOLO LECTURA.
-- SOLO STAGING (ref hwiatgicyyqyezqwldia). Jornada = fecha_registra en hora CR con corte a las 07:00.
-- Dos consultas: (A) por jornada y local · (B) cuadre por lote de cierre de caja (= servicio).
-- «preexistente» = la factura ya estaba en la base al crear la bitácora (FOTO) o se vio primero por UPDATE:
-- cuenta para R→C, R→X y cuadre, pero NO para la latencia de primera vista.

begin read only;

do $$
begin
  if (select system_identifier::text from pg_control_system()) <> '7642734024280108049' then
    raise exception 'P2: esta base no es staging (hwiatgic…).';
  end if;
end $$;

-- (A) Por jornada y local
with ev as (
  select b.*, row_number() over (partition by b.local, b.numero_factura order by b.id) as n
    from public.tmp_p2_bitacora b
), fac as (
  select local, numero_factura,
         (array_agg(fecha_registra order by id desc))[1]                          as fecha_registra,
         (array_agg(estado_nuevo order by id desc))[1]                            as estado_final,
         bool_or(op = 'INSERT' and n = 1)                                         as nacio_en_bitacora,
         min(visto_en) filter (where op = 'INSERT' and n = 1)                     as primera_vista,
         bool_or(estado_nuevo = 'R' or estado_viejo = 'R')                        as fue_r,
         bool_or(op = 'INSERT' and n = 1 and estado_nuevo = 'R')                  as nacio_r,
         bool_or(op = 'INSERT' and n = 1 and estado_nuevo = 'C')                  as nacio_c,
         bool_or(estado_viejo = 'R' and estado_nuevo = 'C')                       as r_a_c,
         bool_or(estado_viejo = 'R' and estado_nuevo = 'C'
                 and total_viejo is not distinct from total_nuevo)                as r_a_c_mismo_total,
         bool_or(estado_viejo = 'R' and estado_nuevo = 'X')                       as r_a_x,
         bool_or(estado_viejo = 'R' and estado_nuevo = 'R'
                 and total_viejo is distinct from total_nuevo)                    as r_cambio_monto,
         bool_or(estado_viejo = 'C' and estado_nuevo is distinct from 'C')        as c_sale_de_c
    from ev group by local, numero_factura
), j as (
  select f.*, ((f.fecha_registra at time zone 'America/Costa_Rica') - interval '7 hours')::date as jornada,
         extract(epoch from (f.primera_vista - f.fecha_registra)) as latencia_s
    from fac f
)
select jornada, local,
       count(*) filter (where fue_r)                                        as r_total,
       count(*) filter (where r_a_c)                                        as r_a_c,
       count(*) filter (where r_a_c_mismo_total)                            as r_a_c_mismo_total,
       round(100.0 * count(*) filter (where r_a_c_mismo_total)
             / nullif(count(*) filter (where r_a_c or r_a_x), 0), 2)        as pct_mismo_total,   -- P2: meta ≥ 99
       count(*) filter (where r_a_x)                                        as r_a_x,              -- P2
       count(*) filter (where r_cambio_monto)                               as r_cambio_monto,     -- P2
       count(*) filter (where fue_r and estado_final = 'R')                 as r_pendientes,       -- >0 = servicio sin cerrar
       count(*) filter (where nacio_c)                                      as nacen_c_sin_r,
       count(*) filter (where c_sale_de_c)                                  as c_que_cambia,
       count(*) filter (where nacio_r)                                      as lat_n,
       percentile_cont(0.5)  within group (order by latencia_s) filter (where nacio_r) as lat_p50_s,
       percentile_cont(0.95) within group (order by latencia_s) filter (where nacio_r) as lat_p95_s, -- P3: meta ≤ 150
       max(latencia_s) filter (where nacio_r)                               as lat_max_s,
       count(*) filter (where fue_r and not nacio_en_bitacora)              as r_preexistentes
  from j group by jornada, local order by jornada, local;

-- (B) Cuadre por lote de cierre (P4): total de las R justo antes del cierre vs total de C justo después.
-- dif_cuadre = 0 esperado. Las R→X del día se listan aparte (anuladas: explicar una por una).
select ((b.fecha_cierra at time zone 'America/Costa_Rica') - interval '7 hours')::date as jornada,
       b.local, b.fecha_cierra at time zone 'America/Costa_Rica' as cierre_lote_cr,
       count(*)                                                        as cuentas_r_a_c,
       min(b.visto_en) at time zone 'America/Costa_Rica'               as primera_c_vista_cr,
       max(b.visto_en) at time zone 'America/Costa_Rica'               as ultima_c_vista_cr,
       sum(b.total_nuevo) - sum(b.total_viejo)                         as dif_cuadre,
       count(*) filter (where b.total_viejo is distinct from b.total_nuevo) as cuentas_con_dif
  from public.tmp_p2_bitacora b
 where b.estado_viejo = 'R' and b.estado_nuevo = 'C'
 group by 1, 2, 3 order by 3;

select b.local, b.numero_factura, b.fecha_registra at time zone 'America/Costa_Rica' as registra_cr,
       b.visto_en at time zone 'America/Costa_Rica' as anulada_vista_cr
  from public.tmp_p2_bitacora b
 where b.estado_viejo = 'R' and b.estado_nuevo = 'X' order by b.id;

rollback;
