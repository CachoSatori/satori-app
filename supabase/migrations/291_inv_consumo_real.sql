-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 291 · Consumo real por producto (Recetario PR 2): inv_consumo_real                     ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: docs/specs/SPEC-recetario-consumo-por-producto.md (§2.7, §3.3 punto 7, §3.4, §3.5, §4 casos 21–23 y 30, §5 PR 2).
-- Decisión del dueño D-RC-5 (a), 20-dic: un producto tiene consumo cuando TODOS SUS lugares están completos y aprobados en
-- las dos fechas, aunque al área le falte otro lugar; el informe dice «parcial». `inv_stock` (244/249) NO cambia: el
-- stock sigue anclando el área entera.
--
-- Una sola función nueva, de solo lectura (no escribe nada: ni inv_movimientos ni cash_movements, I5 y RC-9):
--   inv_consumo_real(p_local, p_area, p_desde, p_hasta) → jsonb
--     Por producto del área: había (total contado en A) · entró (compras y NC del período) · quedó (total contado en B)
--     · se gastó = había + entró − quedó · colones = se gastó × costo de referencia por unidad de stock. O, si no se puede,
--     «—» con su motivo (nunca un cero inventado, RC-5). «Debió gastarse» no existe todavía (PR 10): va null.
--
-- Las reglas, en palabras (las mismas de «Ver conteos», para que las dos pantallas den igual):
--   · Lugar vigente en F: como `_inv_anclas` (creado o vigente desde antes del cierre de F+1 CR, sin baja antes de F 00:00).
--   · Lugares de un producto en F: los vigentes en F donde estaba asignado en F (asignación creada antes del cierre de F+1,
--     o importada de la planilla; sin baja antes de F) MÁS los vigentes donde el envío de F trae una línea suya. De
--     cualquier área (caso 30: un producto contado en Barra y en Cocina suma todos sus lugares).
--   · Envío que vale de un lugar en F: el vigente que no es de prueba («vale el último»). Sirve si es completo y aprobado
--     (o importado de la planilla, como en `inv_stock`). Un parcial («a medias»), uno sin aprobar o un lugar sin contar
--     dejan al producto SIN total en F; también un envío completo que no trae su línea («sin línea»).
--   · Total contado en F = suma de sus líneas en todos sus lugares; existe solo si todos sus lugares sirven (caso 21).
--   · Ventana del período, a la APERTURA (D-G22-2, como la revisión y el stock): [A, B). Una compra del día A entra; una
--     del día B va al período siguiente. Día del movimiento: el CR de `recibido_en` si existe; si no, `fecha`.
--   · Entró = compras y NC VIGENTES (la NC ya trae cantidad negativa). «A confirmar» no suma y se cuenta aparte (caso 23).
--     Un movimiento vigente de otro tipo (merma o traspaso, cuando lleguen) deja el producto sin consumo («sin regla»).
--   · Negativo (caso 22): se muestra marcado y NO entra a los totales.
--   · Costo de referencia (por unidad de stock, sin IVA), a la fecha B: promedio ponderado de las compras vigentes de los
--     90 días que terminan en B; si no hay, la última compra hasta B; si no, el costo manual. Es la regla de `inv_costos`
--     (222) con B en vez de hoy, para que un período viejo no cambie de precio al abrirlo otro día.
--   · Período por defecto: B = la última fecha del área (hasta hoy CR) con algún envío que sirve; A = la anterior.
--   · «Comprado sin lugar»: compras del período de productos del área (regla de `_inv_area_admite`, 247) sin ningún lugar
--     de conteo activo. Un producto «general» puede contarse en las dos áreas: aparece en las dos.
--
-- Permisos (§3.5, RC-8): owner y contador, cualquier local; manager, solo su local con locales ESTRICTOS (D-G28-3, la
-- misma `_inv_conteo_gerencia` de inv_stock). Cualquier otro rol, el aparato o anon: 42501. Los colones los ven los tres
-- (gerencia). Sin quién contó, quién vendió ni quién aprobó (RC-13).
-- No reemplaza ninguna función. No toca tablas, datos, Caja (cash_movements, I5), sagrados ni inv_stock. Sin pg_net.
-- Vuelta atrás: scripts/sql/291_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/291_pruebas.sql (+ .py).

begin;

-- ── 0. Guarda: lo que lee existe y la función todavía no ─────────────────────────────────────────────────────────────
do $guarda291$
begin
  if to_regprocedure('public.inv_consumo_real(text,text,date,date)') is not null then
    raise exception '291: public.inv_consumo_real ya existe: se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_conteo_gerencia(text)') is null or to_regprocedure('public._inv_hoy_cr()') is null
     or to_regprocedure('public._inv_area_admite(text,text)') is null then
    raise exception '291: faltan _inv_conteo_gerencia, _inv_hoy_cr (244) o _inv_area_admite (247): se para sin tocar nada';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_conteo_envios'
                    and column_name = 'origen')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_lugares'
                       and column_name = 'vigente_desde') then
    raise exception '291: faltan las columnas de la 249 (origen, vigente_desde): se para sin tocar nada';
  end if;
end $guarda291$;

-- ── 1. inv_consumo_real ──────────────────────────────────────────────────────────────────────────────────────────────
create function public.inv_consumo_real(p_local text, p_area text, p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_hoy date := public._inv_hoy_cr();
  v_a date;
  v_b date;
  v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al consumo de este local' using errcode = '42501';
  end if;
  if p_local is null then                     -- RC-8: ningún local por defecto (el owner sin local no ve «todos»)
    raise exception 'falta el local' using errcode = '22023';
  end if;
  if p_area is null or p_area not in ('barra', 'cocina') then
    raise exception 'área desconocida' using errcode = '22023';
  end if;

  -- B: la pedida o la última fecha del área con algún envío que sirve (completo, vigente y aprobado o importado)
  v_b := coalesce(p_hasta, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')));
  -- A: la pedida o la anterior a B con algún envío que sirve
  v_a := coalesce(p_desde, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')));
  if v_a is not null and v_b is not null and v_a >= v_b then
    raise exception 'el período va de un conteo a otro POSTERIOR' using errcode = '22023';
  end if;

  with
  fx as (                    -- las dos fechas del período (A puede faltar: primer conteo)
    select 'a'::text as k, v_a as f where v_a is not null
    union all select 'b', v_b where v_b is not null),
  lug as (                   -- lugares vigentes del local en cada fecha (regla de _inv_anclas), de cualquier área
    select lg.id, lg.area, lg.nombre, fx.k, fx.f
      from public.inv_lugares lg cross join fx
     where lg.location_id = p_local
       and coalesce(lg.vigente_desde, lg.creado_en) < ((fx.f + 2)::timestamp at time zone 'America/Costa_Rica')
       and (lg.baja_en is null or lg.baja_en >= (fx.f::timestamp at time zone 'America/Costa_Rica'))),
  env as (                   -- el envío que vale de cada lugar en cada fecha: el vigente que no es de prueba
    select distinct on (e.lugar_id, fx.k) e.id, e.lugar_id, fx.k, e.tipo,
           (e.aprobado_en is not null or e.origen = 'importado') as aprobado
      from public.inv_conteo_envios e join fx on e.fecha_conteo = fx.f
     where e.location_id = p_local and e.estado = 'vigente' and e.tipo <> 'prueba'
     order by e.lugar_id, fx.k, e.recibido_en desc),
  lin as (
    select env.k, env.lugar_id, l.producto_id, l.cantidad
      from env join public.inv_conteo_lineas l on l.envio_id = env.id),
  asig as (                  -- lugares de cada producto en cada fecha: asignado ese día, o con línea en el envío de ese día
    select pl.producto_id, lug.id as lugar_id, lug.k
      from public.inv_producto_lugar pl join lug on lug.id = pl.lugar_id
     where pl.location_id = p_local
       and (pl.en < ((lug.f + 2)::timestamp at time zone 'America/Costa_Rica') or pl.origen_id is not null)
       and ((pl.baja_en is null and pl.activo) or pl.baja_en >= (lug.f::timestamp at time zone 'America/Costa_Rica'))
    union
    select lin.producto_id, lin.lugar_id, lin.k from lin join lug on lug.id = lin.lugar_id and lug.k = lin.k),
  est as (                   -- estado de cada lugar de cada producto en cada fecha
    select a.producto_id, a.k, lug.nombre, lug.area, li.cantidad,
           case when e.id is null then 'sin_contar'
                when e.tipo <> 'completo' then 'a_medias'
                when not e.aprobado then 'sin_aprobar'
                when li.producto_id is null then 'sin_linea'
                else 'ok' end as estado
      from asig a
      join lug on lug.id = a.lugar_id and lug.k = a.k
      left join env e on e.lugar_id = a.lugar_id and e.k = a.k
      left join lin li on li.lugar_id = a.lugar_id and li.k = a.k and li.producto_id = a.producto_id),
  tot as (                   -- total contado por producto y fecha: solo con TODOS sus lugares «ok» (D-RC-5 a)
    select producto_id, k,
           case when bool_and(estado = 'ok') then sum(cantidad) end as total,
           count(*) as lugares,
           array_agg(distinct area) as areas,
           coalesce(jsonb_agg(jsonb_build_object('lugar', nombre, 'estado', estado) order by nombre)
                      filter (where estado <> 'ok'), '[]'::jsonb) as faltan
      from est group by producto_id, k),
  prods as (                 -- productos del área: con lugar activo del área hoy, o con un lugar del área en A o en B
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
    union
    select producto_id from est where area = p_area),
  flu as (                   -- [A, B): compras y NC vigentes suman; «a confirmar» aparte; otro tipo vigente = sin regla
    select m.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from public.inv_movimientos m join prods pr on pr.producto_id = m.producto_id
     where v_a is not null and m.location_id = p_local
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
     group by m.producto_id),
  fil as (
    select p.id, p.nombre, p.unidad,
           ta.total as habia, tb.total as quedo,
           case when v_a is not null then round(coalesce(f.neto, 0), 4) end as entro,
           coalesce(f.sin_regla, 0) as sin_regla, coalesce(f.a_confirmar, 0) as a_confirmar,
           ta.faltan as faltan_a, tb.faltan as faltan_b, ta.lugares as lugares_a, tb.lugares as lugares_b,
           (select array_agg(distinct x order by x) from unnest(coalesce(ta.areas, '{}') || coalesce(tb.areas, '{}')) x
             where x <> p_area) as otras_areas,
           case when ta.total is not null and tb.total is not null and coalesce(f.sin_regla, 0) = 0
                then round(ta.total + coalesce(f.neto, 0) - tb.total, 4) end as se_gasto,
           c.costo, c.fuente
      from prods pr
      join public.inv_productos p on p.id = pr.producto_id and p.location_id = p_local
      left join tot ta on ta.producto_id = p.id and ta.k = 'a'
      left join tot tb on tb.producto_id = p.id and tb.k = 'b'
      left join flu f on f.producto_id = p.id
      left join lateral (    -- costo de referencia a la fecha B (regla de inv_costos con B en vez de hoy)
        select coalesce(pm.prom, ul.ult, p.costo_manual) as costo,
               case when pm.prom is not null then 'promedio_90' when ul.ult is not null then 'ultimo'
                    when p.costo_manual is not null then 'manual' end as fuente
          from (select round(sum(m.cantidad * m.costo_crc) / nullif(sum(m.cantidad), 0), 6) as prom
                  from public.inv_movimientos m
                 where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente'
                   and m.fecha > v_b - 90 and m.fecha <= v_b) pm
          left join lateral (select m.costo_crc as ult from public.inv_movimientos m
                              where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha <= v_b
                              order by m.fecha desc, m.creado_en desc, m.id desc limit 1) ul on true) c on v_b is not null),
  fil2 as (
    select fil.*,
           case when se_gasto is not null and costo is not null then round(se_gasto * costo, 2) end as colones,
           case when v_a is null then 'primer_conteo'
                when habia is null then 'falta_a'
                when quedo is null then 'falta_b'
                when sin_regla > 0 then 'sin_regla'
                when se_gasto < 0 then 'negativo'
                else 'ok' end as motivo
      from fil),
  sin_lugar as (             -- comprado en el período y sin ningún lugar de conteo activo (de eso no hay consumo real)
    select count(distinct p.id) as productos, round(coalesce(sum(m.cantidad * m.costo_crc), 0), 2) as comprado
      from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
     where v_a is not null and m.location_id = p_local and p.location_id = p_local
       and m.tipo = 'compra' and m.estado = 'vigente' and coalesce(p.inventariable, true)
       and public._inv_area_admite(p_area, p.area)   -- del área (regla de la 247: barra ← barra · cocina ← cocina, sushi · general → las dos)
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and lg.baja_en is null))
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'desde', v_a, 'hasta', v_b,
           'dias', case when v_a is not null and v_b is not null then v_b - v_a end,
           'regla', 'ancla por producto (D-RC-5): todos sus lugares completos y aprobados en las dos fechas',
           'debio_gastarse', null,
           'cobertura', jsonb_build_object(
              'productos', (select count(*) from fil2),
              'con_total_desde', (select count(*) from fil2 where habia is not null),
              'con_total_hasta', (select count(*) from fil2 where quedo is not null),
              'con_consumo', (select count(*) from fil2 where se_gasto is not null),
              'negativos', (select count(*) from fil2 where se_gasto < 0),
              'sin_costo', (select count(*) from fil2 where se_gasto >= 0 and costo is null),
              'parcial', (select count(*) from fil2 where se_gasto is null) > 0),
           'se_gasto_crc', (select round(coalesce(sum(colones), 0), 2) from fil2 where se_gasto >= 0 and colones is not null),
           'comprado_sin_lugar', (select jsonb_build_object('productos', s.productos, 'comprado_crc', s.comprado) from sin_lugar s),
           'fechas', coalesce((   -- fechas de conteo del área (para elegir otro período): lugares que sirven de cuántos
              select jsonb_agg(jsonb_build_object('fecha', x.fecha_conteo, 'lugares', x.n, 'sirven', x.ok) order by x.fecha_conteo desc)
                from (select e.fecha_conteo, count(distinct e.lugar_id) as n,
                             count(distinct e.lugar_id) filter (where e.tipo = 'completo'
                                    and (e.aprobado_en is not null or e.origen = 'importado')) as ok
                        from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
                       where e.location_id = p_local and lg.area = p_area and e.estado = 'vigente' and e.tipo <> 'prueba'
                         and e.fecha_conteo <= v_hoy
                       group by e.fecha_conteo order by e.fecha_conteo desc limit 26) x), '[]'::jsonb),
           'productos', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'producto_id', f.id, 'nombre', f.nombre, 'unidad', f.unidad,
                       'habia', f.habia, 'entro', f.entro, 'quedo', f.quedo, 'se_gasto', f.se_gasto,
                       'debio', null, 'colones', f.colones, 'costo', f.costo, 'costo_fuente', f.fuente,
                       'negativo', coalesce(f.se_gasto < 0, false), 'motivo', f.motivo,
                       'faltan_desde', coalesce(f.faltan_a, '[]'::jsonb), 'faltan_hasta', coalesce(f.faltan_b, '[]'::jsonb),
                       'lugares_desde', coalesce(f.lugares_a, 0), 'lugares_hasta', coalesce(f.lugares_b, 0),
                       'compras_a_confirmar', f.a_confirmar, 'sin_regla', f.sin_regla,
                       'otras_areas', to_jsonb(coalesce(f.otras_areas, '{}'::text[])))
                     order by abs(f.colones) desc nulls last, f.motivo = 'ok' desc, lower(f.nombre), f.id)
                from fil2 f), '[]'::jsonb))
    into v_res;
  return v_res;
end $$;

revoke all on function public.inv_consumo_real(text, text, date, date) from public, anon;
grant execute on function public.inv_consumo_real(text, text, date, date) to authenticated;

comment on function public.inv_consumo_real(text, text, date, date) is
  '291 · Consumo real por producto entre dos conteos (ancla por producto, D-RC-5 a). Solo lectura; gerencia (owner, contador, manager de su local).';

commit;
