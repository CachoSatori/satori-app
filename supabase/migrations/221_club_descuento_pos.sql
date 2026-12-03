-- 221 · Club → Excepciones, DESCUENTO_SIN_RESPALDO: el monto y la decisión salen del descuento que registra el PoS.
-- Decisión del dueño (3-dic-2026: «las dos» y, 13:13, el PoS como fuente del descuento). Firma de la migración:
-- PENDIENTE (PR en borrador).
--
-- Problema (prod, 3-dic, solo lectura; PASE-221 §2): la excepción salía de comparar cada línea con su precio habitual
-- (moda de 30 días) y una regla de «cambio de lista» (≥ 60 % de las ventas del día a ese precio = precio nuevo) que, con
-- pocas ventas y con los descuentos de otras mesas contando como precio nuevo, escondía descuentos reales. Del 12 al
-- 30-nov: 103 facturas. Pero el PoS YA guarda el descuento exacto por factura (pos_ndf_tickets.descuento_crc
-- = lista − neto, lleno en el 100 % de las facturas C desde ago-2026): con él, 130 facturas sin respaldo; la regla vieja
-- mostraba ≈ 54 % del monto que registra el PoS (montos en colones: fuera del repo, PASE-221 §2).
--
-- Qué cambia (y nada más):
--   1. Núcleo de excepciones (club_excepciones__nucleo), 2 fragmentos exactos con guarda de md5 antes (el de la 184,
--      0b7b956e…, el vivo en prod el 3-dic) y después:
--      · Sale UNA excepción por factura C con descuento_crc > 0 sin respaldo. Respaldos (los mismos de hoy): cupón, marcador
--        sin % y marcador con % que coincide (±1,5 puntos) con el % de la factura = descuento / (neto + descuento).
--        Neto = suma de las líneas SIN las de pax (decisión del dueño 3-dic: el PoS no descuenta el pax).
--      · El monto (detalle.descuento_crc) es el del PoS, exacto. certeza = 'exacta'.
--      · La moda por línea queda solo para repartir y clasificar: lineas_sin_respaldo (cada línea por debajo de su
--        referencia, con su % y su clasificación), descuento_a_la_cuenta (todas las líneas al mismo % que la factura,
--        ±1 punto) y reparto (por clasificación; suma exactamente el descuento_crc de la factura).
--      · La regla del cambio de lista desaparece del núcleo: ya no puede esconder un descuento que registró el PoS.
--      · Misma ref ('desc:' + factura): las resoluciones ya cargadas siguen valiendo.
--   2. club_reporte_descuentos__nucleo suma detalle.reparto (el descuento del PoS) en vez de la estimación por línea.
--
-- Qué NO cambia: el envoltorio club_reporte_descuentos (a821af24…), club_excepciones y _abiertas, las otras
-- verificaciones, permisos (EXECUTE, SECURITY DEFINER, search_path), textos de las otras excepciones, índices y datos.
-- Mes y turno: los de la factura en hora de Costa Rica, como antes. Corte lc_excepciones_desde: igual.
--
-- Orden: después de la 184 (exige sus núcleos). Vuelta atrás: scripts/sql/221_rollback.sql.
begin;

-- 1. Núcleo de excepciones: 2 fragmentos (la cadena de CTE del descuento y su rama del union)
do $$
declare
  v_fn  constant regprocedure := 'public.club_excepciones__nucleo(date,date,text,text)'::regprocedure;
  v_def text := pg_get_functiondef('public.club_excepciones__nucleo(date,date,text,text)'::regprocedure);
  r     record;
begin
  if md5(v_def) <> '0b7b956e5670f617ace9ff9e6637f222' then
    raise exception '221: club_excepciones__nucleo no es la esperada (la de la 184, viva en prod el 3-dic) (md5 %): se para sin tocar nada', md5(v_def);
  end if;
  for r in select * from (values
    (0, $v0$  -- DESCUENTO_SIN_RESPALDO: precios unitarios de las facturas C, desde 30 días antes del rango (una pasada)
  dpr as materialized (
    select l.ticket_id as tid, l.codigo_producto as cod, l.nombre, round(l.monto / l.cantidad, 2) as u, l.cantidad as q,
           (t.fecha_registra at time zone 'America/Costa_Rica')::date as dia,
           (k.tid is not null) as mk, coalesce(k.total, false) as mk_total, k.pcts as mk_pcts
      from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
      left join dmk k on k.tid = t.id
     where t.local = p_location and t.estado = 'C'
       and t.fecha_registra >= v_ini - interval '30 days' and t.fecha_registra < v_fin
       and l.cantidad > 0 and l.monto > 0 and not l.es_cortesia and not l.es_pax and l.codigo_producto is not null
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')),
  -- candidatas: del rango, en facturas sin cupón ni marcador sin %, por debajo del precio más alto del artículo
  -- (el precio de referencia sale solo de las facturas SIN marcador)
  dcand as materialized (
    select p.* from dpr p
      join (select cod, max(u) as umax from dpr where not mk group by cod) mx on mx.cod = p.cod
     where p.dia >= p_desde and p.dia <= p_hasta and p.u < mx.umax * 0.99 and not p.mk_total
       and (v_cfg.lc_excepciones_desde is null or p.dia >= v_cfg.lc_excepciones_desde)
       and not exists (select 1 from mv m where m.cupon_id is not null and p.tid = any(m.ticket_ids))),
  -- referencia: la moda de los 30 días anteriores, solo para los (artículo, día) candidatos. Con conteos por
  -- (artículo, día, precio) y un join (no una subconsulta por candidato); empate → el precio más alto.
  dday as materialized (select cod, dia, u, count(*) as n from dpr where not mk group by cod, dia, u),
  -- para la regla del cambio de lista: todas las ventas del día salvo las respaldadas del todo (marcador sin %)
  -- 183: una fila por (artículo, día) con sus precios y conteos (mismos datos que antes), para cruzarla con un join
  ddia as materialized (select z.cod, z.dia, array_agg(z.u) as us, array_agg(z.n) as ns
                          from (select cod, dia, u, count(*) as n from dpr where not mk_total group by cod, dia, u) z
                         group by z.cod, z.dia),
  dref as (
    select distinct on (z.cod, z.dia) z.cod, z.dia, z.u as ref
      from (select d.cod, d.dia, x.u, sum(x.n) as n
              from (select distinct cod, dia from dcand) d
              join dday x on x.cod = d.cod and x.dia >= d.dia - 30 and x.dia < d.dia
             group by d.cod, d.dia, x.u) z
     order by z.cod, z.dia, z.n desc, z.u desc),
$v0$, $n0$  -- DESCUENTO_SIN_RESPALDO: precios unitarios de las facturas C, desde 30 días antes del rango (una pasada). 221: solo
  -- para el precio habitual (referencia) de cada artículo, con el que se reparte y clasifica el descuento de la factura
  dpr as materialized (
    select l.ticket_id as tid, l.codigo_producto as cod, l.nombre, round(l.monto / l.cantidad, 2) as u, l.cantidad as q,
           (t.fecha_registra at time zone 'America/Costa_Rica')::date as dia,
           (k.tid is not null) as mk, coalesce(k.total, false) as mk_total, k.pcts as mk_pcts
      from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
      left join dmk k on k.tid = t.id
     where t.local = p_location and t.estado = 'C'
       and t.fecha_registra >= v_ini - interval '30 days' and t.fecha_registra < v_fin
       and l.cantidad > 0 and l.monto > 0 and not l.es_cortesia and not l.es_pax and l.codigo_producto is not null
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')),
  -- 221 (decisión del dueño 3-dic): la fuente del descuento es el PoS. Facturas C del rango con descuento_crc > 0 (el PoS
  -- lo guarda exacto: lista − neto) SIN respaldo: ni cupón, ni marcador sin %, ni marcador con % que coincida (±1,5
  -- puntos) con el % de la factura = descuento / (neto + descuento). Neto = suma de sus líneas (monto, sin IVA ni 10 %)
  -- SIN las de pax (decisión del dueño 3-dic: el PoS no descuenta el pax; con su monto adentro el % baja y clasifica mal).
  -- La regla del «cambio de lista» ya no decide qué factura sale: un descuento que registró el PoS no se esconde.
  dtk as materialized (
    select t.id as tid, x.descuento_crc as d, n.neto, 100 * x.descuento_crc / (n.neto + x.descuento_crc) as pct,
           k.pcts as mk_pcts, (t.f at time zone 'America/Costa_Rica')::date as dia
      from tk t
      join public.pos_ndf_tickets x on x.id = t.id
      left join dmk k on k.tid = t.id
      cross join lateral (select coalesce(sum(l.monto), 0) as neto from public.pos_ndf_ticket_lines l
                           where l.ticket_id = t.id and not coalesce(l.es_pax, false)) n   -- el pax no entra en el neto
     where t.estado = 'C' and x.descuento_crc > 0 and n.neto + x.descuento_crc > 0
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')
       and (v_cfg.lc_excepciones_desde is null or t.f >= v_cfg.lc_excepciones_desde::timestamp at time zone 'America/Costa_Rica')
       and not coalesce(k.total, false)                                                                -- marcador sin %
       and not exists (select 1 from mv m where m.cupon_id is not null and t.id = any(m.ticket_ids))    -- cupón
       and (k.pcts is null or not exists (select 1 from unnest(k.pcts) z(p)                            -- marcador con %
                                            where abs(100 * x.descuento_crc / (n.neto + x.descuento_crc) - z.p) <= 1.5))),
  -- 221: líneas con producto de esas facturas (también las que quedaron en ₡0: un 100 % en la línea)
  dln as materialized (
    select l.ticket_id as tid, l.codigo_producto as cod, l.nombre, round(l.monto / l.cantidad, 2) as u, l.cantidad as q, k.dia
      from dtk k join public.pos_ndf_ticket_lines l on l.ticket_id = k.tid
     where l.cantidad > 0 and l.monto >= 0 and not l.es_cortesia and not l.es_pax and l.codigo_producto is not null),
  -- referencia: la moda de los 30 días anteriores (facturas SIN marcador), solo para los (artículo, día) de esas líneas.
  -- Con conteos por (artículo, día, precio) y un join; empate → el precio más alto.
  dday as materialized (select cod, dia, u, count(*) as n from dpr where not mk group by cod, dia, u),
  dref as (
    select distinct on (z.cod, z.dia) z.cod, z.dia, z.u as ref
      from (select d.cod, d.dia, x.u, sum(x.n) as n
              from (select distinct cod, dia from dln) d
              join dday x on x.cod = d.cod and x.dia >= d.dia - 30 and x.dia < d.dia
             group by d.cod, d.dia, x.u) z
     order by z.cod, z.dia, z.n desc, z.u desc),
  -- 221: las líneas por debajo de su referencia (estimación por línea: con qué % y cuánto), cada una con su clasificación
  -- (tipo del local por % ±1,5 puntos)
  dlin as materialized (
    select l.*, r.ref, 100 * (1 - l.u / r.ref) as lpct, round((r.ref - l.u) * l.q) as est,
           (select dt.nombre from public.club_descuentos_tipo dt
             where dt.location_id = p_location and dt.activo and abs(100 * (1 - l.u / r.ref) - dt.pct) <= 1.5
             order by abs(100 * (1 - l.u / r.ref) - dt.pct), dt.pct limit 1) as clas
      from dln l join dref r on r.cod = l.cod and r.dia = l.dia
     where l.u < r.ref * 0.99),
$n0$),
    (1, $v1$    -- DESCUENTO_SIN_RESPALDO (ver el encabezado): una por factura, la línea con más descuento
    (select distinct on (c.tid) 'DESCUENTO_SIN_RESPALDO', 'desc:' || t.clave, t.f, t.numero_factura, 'probable',
           jsonb_build_object('articulo', c.cod, 'nombre', c.nombre, 'precio', c.u, 'referencia', c.ref,
                              'descuento_pct', round(100 * (1 - c.u / c.ref), 1), 'pos_logins', to_jsonb(t.pos_logins), 'turno', t.turno, 'logins_fijos', to_jsonb(t.logins_fijos),
                              'marcador_pct', to_jsonb(c.mk_pcts),
                              -- (08-nov) monto estimado de la línea y su CLASIFICACIÓN: el tipo por porcentaje más cercano del local
                              -- (±1,5 puntos). Sin tipo = «sin clasificar», la alarma real.
                              'descuento_crc', round((c.ref - c.u) * c.q),
                              'clasificacion', c.clas,
                              -- 184 (firma del dueño 17-nov 02:13, opción A): TODAS las líneas sin respaldo de la factura,
                              -- cada una con su clasificación; club_reporte_descuentos suma estas, no la ejemplo
                              'lineas_sin_respaldo', jsonb_agg(jsonb_build_object(
                                  'articulo', c.cod, 'nombre', c.nombre, 'precio', c.u, 'referencia', c.ref, 'cantidad', c.q,
                                  'descuento_pct', round(100 * (1 - c.u / c.ref), 1),
                                  'descuento_crc', round((c.ref - c.u) * c.q), 'clasificacion', c.clas)) over w,
                              'descuento_crc_lineas', sum(round((c.ref - c.u) * c.q)) over w)
      from (select k.*, r.ref,
                   -- 184: la clasificación de CADA línea (antes solo la de la línea ejemplo; misma expresión)
                   (select dt.nombre from public.club_descuentos_tipo dt
                     where dt.location_id = p_location and dt.activo
                       and abs(100 * (1 - k.u / r.ref) - dt.pct) <= 1.5
                     order by abs(100 * (1 - k.u / r.ref) - dt.pct), dt.pct limit 1) as clas
              from dcand k
              join dref r on r.cod = k.cod and r.dia = k.dia
              left join ddia q on q.cod = k.cod and q.dia = k.dia   -- 183: un join, no una pasada por candidata
             where k.u < r.ref * 0.99
               -- cambio de lista: si ese día ≥ 60 % de las ventas del artículo van a ese precio (o menos), es el precio nuevo
               and (select sum(x.n) filter (where x.u <= k.u * 1.001)::numeric / nullif(sum(x.n), 0)
                      from unnest(q.us, q.ns) x(u, n)) < 0.6
               -- LC-MD: con un marcador de % esperado, el descuento que coincide (±1,5 puntos) está respaldado
               and (k.mk_pcts is null or not exists (select 1 from unnest(k.mk_pcts) x(p)
                                                       where abs(100 * (1 - k.u / r.ref) - x.p) <= 1.5))) c
      join tk t on t.id = c.tid
    -- 184: la ventana es toda la factura (todas sus líneas sin respaldo), en el mismo orden que elige la ejemplo
    window w as (partition by c.tid order by c.u / c.ref, round((c.ref - c.u) * c.q) desc, c.cod, c.nombre, c.u, c.q
                 rows between unbounded preceding and unbounded following)
     -- 183: a igual %, la línea de mayor monto (y después artículo, nombre, precio, cantidad): el ejemplo ya no depende
     -- del plan y club_reporte_descuentos suma siempre lo mismo
     order by c.tid, c.u / c.ref, round((c.ref - c.u) * c.q) desc, c.cod, c.nombre, c.u, c.q)
$v1$, $n1$    -- DESCUENTO_SIN_RESPALDO (ver el encabezado). 221: una por factura con descuento del PoS sin respaldo; el monto es el
    -- descuento_crc de la factura (exacto). Las líneas (moda) solo reparten y clasifican: si todas bajan el mismo % que la
    -- factura (±1 punto) es un DESCUENTO A LA CUENTA y va entero a la clasificación de la factura; si no, se reparte en
    -- proporción a lo estimado de cada línea, cada parte en la clasificación de su línea; sin líneas estimables, entero a la
    -- de la factura. club_reporte_descuentos suma «reparto». La línea ejemplo es la de mayor % (mismo desempate que la 183).
    select 'DESCUENTO_SIN_RESPALDO', 'desc:' || t.clave, t.f, t.numero_factura, 'exacta',
           jsonb_build_object('articulo', e.ej->>'articulo', 'nombre', e.ej->>'nombre', 'precio', e.ej->'precio',
                              'referencia', e.ej->'referencia', 'linea_pct', e.ej->'descuento_pct',
                              'descuento_pct', round(k.pct, 1), 'pos_logins', to_jsonb(t.pos_logins), 'turno', t.turno,
                              'logins_fijos', to_jsonb(t.logins_fijos), 'marcador_pct', to_jsonb(k.mk_pcts),
                              'descuento_crc', round(k.d, 2), 'descuento_fuente', 'pos', 'neto_crc', round(k.neto, 2),
                              'clasificacion', k.clas,
                              'descuento_a_la_cuenta', coalesce(e.parejo, false),
                              'lineas_sin_respaldo', coalesce(e.lineas, '[]'::jsonb),
                              'descuento_crc_lineas', coalesce(e.est, 0),
                              'reparto', case when coalesce(e.parejo, false) or coalesce(e.est, 0) = 0
                                              then jsonb_build_array(jsonb_build_object('clasificacion', k.clas, 'descuento_crc', round(k.d, 2)))
                                              else rp.reparto end)
      from (select d.*,
                   (select dt.nombre from public.club_descuentos_tipo dt
                     where dt.location_id = p_location and dt.activo and abs(d.pct - dt.pct) <= 1.5
                     order by abs(d.pct - dt.pct), dt.pct limit 1) as clas
              from dtk d) k
      join tk t on t.id = k.tid
      -- 221: agregados por factura con group by y hash join (no una pasada por factura sobre dlin)
      left join (select c.tid,
                        jsonb_agg(jsonb_build_object('articulo', c.cod, 'nombre', c.nombre, 'precio', c.u, 'referencia', c.ref,
                                                     'cantidad', c.q, 'descuento_pct', round(c.lpct, 1), 'descuento_crc', c.est,
                                                     'clasificacion', c.clas)
                                  order by c.u / c.ref, c.est desc, c.cod, c.nombre, c.u, c.q) as lineas,
                        (array_agg(jsonb_build_object('articulo', c.cod, 'nombre', c.nombre, 'precio', c.u, 'referencia', c.ref,
                                                      'descuento_pct', round(c.lpct, 1))
                                   order by c.u / c.ref, c.est desc, c.cod, c.nombre, c.u, c.q))[1] as ej,
                        sum(c.est) as est,
                        bool_and(abs(c.lpct - d.pct) <= 1) as parejo
                   from dlin c join dtk d on d.tid = c.tid
                  group by c.tid) e on e.tid = k.tid
      left join (select g.tid, jsonb_agg(jsonb_build_object('clasificacion', g.clas, 'descuento_crc', g.m) order by g.clas nulls first) as reparto
                   from (select c.tid, c.clas, round(d.d * sum(c.est) / nullif(sum(sum(c.est)) over (partition by c.tid), 0), 2) as m
                           from dlin c join dtk d on d.tid = c.tid
                          group by c.tid, c.clas, d.d) g
                  group by g.tid) rp on rp.tid = k.tid
$n1$)
  ) f(i, viejo, nuevo) order by f.i loop
    if position(r.viejo in v_def) = 0 or position(r.viejo in substr(v_def, position(r.viejo in v_def) + 1)) > 0 then
      raise exception '221: el fragmento % no está exactamente una vez', r.i;
    end if;
    v_def := replace(v_def, r.viejo, r.nuevo);
  end loop;
  execute v_def;
  if md5(pg_get_functiondef(v_fn)) <> 'd0ba453f07456802acfb77ab77f1d806' then
    raise exception '221: club_excepciones__nucleo quedó con md5 % (se esperaba d0ba453f07456802acfb77ab77f1d806)', md5(pg_get_functiondef(v_fn));
  end if;
end
$$;
revoke all on function public.club_excepciones__nucleo(date, date, text, text) from public, anon, authenticated;

-- 2. Reporte de descuentos: suma el reparto del descuento del PoS
do $$
begin
  if md5(pg_get_functiondef('public.club_reporte_descuentos__nucleo(date,date,text)'::regprocedure)) <> '7a5e33e2565a1dc493965c007fa76058' then
    raise exception '221: club_reporte_descuentos__nucleo no es la esperada (la de la 184) (md5 %): se para sin tocar nada',
      md5(pg_get_functiondef('public.club_reporte_descuentos__nucleo(date,date,text)'::regprocedure));
  end if;
end
$$;

create or replace function public.club_reporte_descuentos__nucleo(p_desde date, p_hasta date, p_location text default null)
returns table (mes text, tipo text, turno text, facturas int, descuento_crc numeric)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_rol public.user_role := public.get_my_role();
begin
  if v_rol is null or v_rol not in ('owner','manager') then raise exception 'Sin permiso' using errcode = '42501'; end if;
  p_location := public.club_local(p_location, false);
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 400 then
    raise exception 'Rango de fechas no válido (máximo 400 días)' using errcode = 'P0001';
  end if;
  -- 221: suma el descuento que registró el PoS (descuento_crc de la factura), repartido por clasificación
  -- (detalle.reparto: entero a la de la factura si es a la cuenta; si no, en proporción a sus líneas). Cuadra con la suma de
  -- descuento_crc de las facturas sin respaldo (±1 colón por fila por el redondeo). Facturas = facturas con al menos una
  -- parte de esa clasificación (n: una por fila de la excepción = una por factura).
  return query
    select to_char(e.fecha at time zone 'America/Costa_Rica', 'YYYY-MM'),
           coalesce(l.v->>'clasificacion', 'sin clasificar'), coalesce(e.detalle->>'turno', '—'),
           count(distinct e.n)::int, round(coalesce(sum((l.v->>'descuento_crc')::numeric), 0))
      from public.club_excepciones(p_desde, p_hasta, p_location, 'DESCUENTO_SIN_RESPALDO')
             with ordinality e(tipo, ref, fecha, factura, certeza, detalle, resuelta, nota, resuelta_en, n)
     cross join lateral jsonb_array_elements(e.detalle->'reparto') l(v)
     group by 1, 2, 3
     order by 1, (coalesce(l.v->>'clasificacion', 'sin clasificar') = 'sin clasificar') desc, 2, 3;
end;
$$;
revoke all on function public.club_reporte_descuentos__nucleo(date, date, text) from public, anon, authenticated;

-- Verificación (si algo no quedó como se espera, la transacción entera se deshace)
do $$
begin
  if md5(pg_get_functiondef('public.club_excepciones__nucleo(date,date,text,text)'::regprocedure)) <> 'd0ba453f07456802acfb77ab77f1d806'
     or md5(pg_get_functiondef('public.club_reporte_descuentos__nucleo(date,date,text)'::regprocedure)) <> '6e7a0f244c9d6d7ea6aed4247073c540' then
    raise exception '221: los núcleos no quedaron con el md5 esperado';
  end if;
  if has_function_privilege('authenticated', 'public.club_excepciones__nucleo(date,date,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.club_reporte_descuentos__nucleo(date,date,text)', 'execute')
     or has_function_privilege('anon', 'public.club_reporte_descuentos(date,date,text)', 'execute')
     or has_function_privilege('anon', 'public.club_excepciones(date,date,text,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.club_reporte_descuentos(date,date,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.club_excepciones(date,date,text,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.club_excepciones_abiertas(integer,text)', 'execute') then
    raise exception '221: los permisos no quedaron como antes';
  end if;
  if exists (select 1 from pg_proc p
              where p.oid in ('public.club_excepciones__nucleo(date,date,text,text)'::regprocedure,
                              'public.club_reporte_descuentos__nucleo(date,date,text)'::regprocedure)
                and not (p.prosecdef and p.proconfig = array['search_path=public, pg_temp'])) then
    raise exception '221: un núcleo perdió SECURITY DEFINER o su search_path';
  end if;
end
$$;

commit;
