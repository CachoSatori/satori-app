-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 310 · «Qué pedir»: pedido sugerido por proveedor (solo lectura) y sus días de pedido   ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Primera pantalla de «mínimos y pedido sugerido». La app NUNCA manda un pedido y este PR no guarda ninguno: la cuenta se
-- lee, la persona copia el texto. Dos funciones nuevas; ninguna tabla, columna ni función existente cambia.
--
--   inv_que_pedir(p_local, p_supplier, p_hay, p_fecha) → jsonb        SOLO LECTURA (stable). La única cuenta.
--     · sin proveedor: la lista. Un proveedor está ACTIVADO cuando tiene `proveedor_compras_config.dias_pedido` en ese
--       local (nada de nombres ni ids fijos). A todos los que facturaron en 91 días les PROPONE los días: los días de la
--       semana en que facturó 6 semanas o más de las últimas 13. Proponer no activa: lo confirma una persona.
--     · con proveedor: su pedido. `p_hay` = {producto_id: cuánto hay, en la unidad del producto}; vive en el aparato y
--       viaja en la llamada: no se guarda.
--   inv_que_pedir_dias(p_local, p_supplier, p_dias, p_demora) → jsonb  Escribe SOLO dias_pedido y demora_dias.
--     Por la API, esa tabla la escribe solo el owner (207). Acá la escriben owner y contador (todos los locales) y el
--     manager en el suyo, con locales estrictos (D-G28-3). El resto de la fila (ventanas, márgenes, emite_fe) no se toca.
--
-- La cuenta, en palabras (t = hoy en Costa Rica; todo lo que promedia mira fechas ANTERIORES a t):
--   · uso por persona = comprado en 28 días (menos notas de crédito) ÷ personas atendidas en esos 28 días.
--   · variación = desvío muestral ÷ promedio del uso semanal por persona en las 8 semanas lunes a domingo anteriores.
--   · «Aproximado» = 8 días con compra o más en 28 Y variación ≤ 0,35 Y ventas del PoS al día. Es la única palabra con
--     número. «A ojo» = lo demás con 3 días de compra o más en 90. «Sin datos» = menos que eso.
--   · personas esperadas = mediana del mismo día de la semana en sus últimas 4 veces.
--   · próximo pedido = primer día de pedido desde hoy (hoy vale); llega = ese día + demora. Se cubre desde hoy (entero)
--     hasta el día antes de que llegue el pedido SIGUIENTE a ese.
--   · antes de que llegue se gasta un tanto (de hoy al día anterior a la llegada): eso sale de lo que hay. Si no alcanza, el
--     faltante NO se suma al pedido (llega tarde para cubrirlo): se avisa, con hasta qué día alcanza y cuánto falta.
--   · lo que hay: no se sabe cuándo llegó. Con vida útil, sirve como mucho esos días contados desde hoy (criterio prudente:
--     más no puede durar); lo que no se gaste en ese plazo no cuenta. Al llegar queda = lo que sirve − lo gastado antes.
--   · ideal = lo que se gasta desde que llega hasta que llega el siguiente + colchón.
--   · tope de la vida útil: los días que dura se cuentan DESDE QUE LLEGA el pedido (dueño, 23-dic), con el día que llega.
--   · sugerido = lo menor entre ideal y tope, menos lo que queda al llegar (nunca negativo) → redondeado hacia arriba a como
--     lo vende el proveedor; si eso pasa el tope de la vida útil, hacia abajo; si no entra ni una, no hay número y se dice.
--   · si con ese pedido (también si es 0) no se llega al siguiente, se avisa: hasta qué día alcanza y cuánto falta.
--   · colchón y vida útil salen de la categoría del proveedor (dato de su ficha) y, si no es fresco, de la del producto.
--
-- Reglas duras: sin «Hay» no hay número · «A ojo» y «Sin datos» nunca traen cantidad · el sugerido nunca es negativo ni
-- más que lo que se gasta en la vida útil desde que llega · sin local no hay datos.
-- Afuera a propósito: vinos y sakes (categoría `vinos`) no salen; se avisa cuántos son.
--
-- Privacidad: solo gerencia del local. No devuelve costos, montos, cédulas ni contactos. Del PoS usa solo cuántas personas.
-- No toca Caja (cash_movements, I5), sagrados, inv_movimientos, inv_stock ni las funciones del conteo. Sin pg_net ni cron.
-- Vuelta atrás: scripts/sql/310_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/310_pruebas.sql (+ .py).

begin;

-- ── 0. Guarda: lo que lee existe y lo nuevo todavía no ───────────────────────────────────────────────────────────────
do $guarda310$
declare v text;
begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('inv_que_pedir', 'inv_que_pedir_dias')) then
    raise exception '310: inv_que_pedir o inv_que_pedir_dias ya existen: se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_conteo_gerencia(text)') is null or to_regprocedure('public._inv_hoy_cr()') is null then
    raise exception '310: faltan _inv_conteo_gerencia o _inv_hoy_cr (244): se para sin tocar nada';
  end if;
  foreach v in array array['proveedor_compras_config.dias_pedido', 'proveedor_compras_config.demora_dias', 'suppliers.cedula',
                           'suppliers.category', 'inv_movimientos.factor_usado', 'inv_movimientos.unidad_original',
                           'fe_lineas.detalle', 'pos_ndf_tickets.pax'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public'
                     and table_name = split_part(v, '.', 1) and column_name = split_part(v, '.', 2)) then
      raise exception '310: falta %: se para sin tocar nada', v;
    end if;
  end loop;
end $guarda310$;

-- ── 1. inv_que_pedir ─────────────────────────────────────────────────────────────────────────────────────────────────
create function public.inv_que_pedir(p_local text, p_supplier uuid default null, p_hay jsonb default '{}'::jsonb, p_fecha date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_hoy    date := coalesce(p_fecha, public._inv_hoy_cr());
  v_hay    jsonb := coalesce(p_hay, '{}'::jsonb);
  v_local  text;
  v_ced    text;
  v_nombre text;
  v_cat    text;
  v_dias   smallint[];
  v_demora integer;
  v_pide1  date;                              -- próximo día de pedido (hoy vale) y el que le sigue
  v_pide2  date;
  v_res    jsonb;
begin
  if public._inv_conteo_gerencia(p_local) is not true then
    raise exception 'sin acceso a los pedidos de este local' using errcode = '42501';
  end if;
  select l.name into v_local from public.locations l where l.id = p_local;
  if v_local is null then                     -- ningún local por defecto: el owner sin local no ve «todos»
    raise exception 'falta el local' using errcode = '22023';
  end if;
  if v_hoy > public._inv_hoy_cr() then
    raise exception 'la fecha no puede ser futura' using errcode = '22023';
  end if;

  -- ── 1a. La lista de proveedores del local ──────────────────────────────────────────────────────────────────────────
  if p_supplier is null then
    with
    com as materialized (select m.proveedor, m.fecha, m.producto_id from public.inv_movimientos m
             where m.location_id = p_local and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha >= v_hoy - 91 and m.fecha < v_hoy
               and m.producto_id = any (array(select p.id from public.inv_productos p
                                               where p.location_id = p_local and p.activo and p.categoria <> 'vinos'))),
    dow as materialized (select proveedor, extract(isodow from fecha)::int as d, count(distinct fecha)::int as n from com group by 1, 2),
    pat as materialized (select proveedor, jsonb_agg(jsonb_build_object('dia', d, 'semanas', n) order by d) as por_dia,
                   coalesce(jsonb_agg(d order by d) filter (where n >= 6), '[]'::jsonb) as propuesta,
                   sum(n)::int as facturas from dow group by 1),
    prod as materialized (select proveedor, count(distinct producto_id)::int as n from com group by 1),
    fil as materialized (
      select s.id, s.name, g.demora_dias, nullif(g.dias_pedido, '{}') as dias, pat.por_dia, pat.propuesta, pat.facturas,
             coalesce(prod.n, 0) as productos
        from public.suppliers s
        left join public.proveedor_compras_config g on g.supplier_id = s.id and g.location_id = p_local
        left join pat on pat.proveedor = s.cedula
        left join prod on prod.proveedor = s.cedula
       where s.is_active and (nullif(g.dias_pedido, '{}') is not null or pat.proveedor is not null)),
    fil2 as (
      select fil.*, (select min(v_hoy + i) from generate_series(0, 6) i where extract(isodow from v_hoy + i) = any (fil.dias)) as pide
        from fil)
    select jsonb_build_object('local', p_local, 'nombre_local', v_local, 'hoy', v_hoy, 'semanas', 13,
             'proveedores', coalesce(jsonb_agg(jsonb_build_object(
                'supplier_id', f.id, 'nombre', f.name, 'activado', f.dias is not null, 'dias', f.dias,
                'demora', case when f.dias is not null then coalesce(f.demora_dias, 0) end,
                'pide', f.pide, 'llega', f.pide + coalesce(f.demora_dias, 0),
                'productos', f.productos, 'facturas', coalesce(f.facturas, 0),
                'propuesta', coalesce(f.propuesta, '[]'::jsonb), 'por_dia', coalesce(f.por_dia, '[]'::jsonb))
                order by f.pide nulls last, coalesce(f.facturas, 0) desc, f.name), '[]'::jsonb))
      into v_res from fil2 f;
    return v_res;
  end if;

  -- ── 1b. El pedido de un proveedor activado ─────────────────────────────────────────────────────────────────────────
  select s.cedula, s.name, s.category, nullif(g.dias_pedido, '{}'), coalesce(g.demora_dias, 0)
    into v_ced, v_nombre, v_cat, v_dias, v_demora
    from public.suppliers s
    join public.proveedor_compras_config g on g.supplier_id = s.id and g.location_id = p_local
   where s.id = p_supplier and s.is_active;
  if v_dias is null then
    raise exception 'ese proveedor no tiene días de pedido en este local' using errcode = '22023';
  end if;
  if jsonb_typeof(v_hay) <> 'object'
     or exists (select 1 from jsonb_each(v_hay) e where jsonb_typeof(e.value) <> 'number') then
    raise exception '«Hay» tiene que ser un número' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each_text(v_hay) e where e.value::numeric < 0) then
    raise exception '«Hay» no puede ser negativo' using errcode = '22023';
  end if;
  select min(v_hoy + i) into v_pide1 from generate_series(0, 6) i where extract(isodow from v_hoy + i) = any (v_dias);
  select min(v_pide1 + i) into v_pide2 from generate_series(1, 7) i where extract(isodow from v_pide1 + i) = any (v_dias);

  -- «materialized» en todos los pasos: sin eso el planificador los repite por producto (P2: 2,6 s → ver PASE-310)
  with
  pax as materialized (      -- personas por día (hora CR), solo días anteriores a hoy
    select (t.fecha_registra at time zone 'America/Costa_Rica')::date as f, sum(t.pax)::numeric as n
      from public.pos_ndf_tickets t
     where t.local = p_local and t.estado = 'C' and t.pax is not null
       and t.fecha_registra >= ((v_hoy - 84)::timestamp at time zone 'America/Costa_Rica')
       and t.fecha_registra < (v_hoy::timestamp at time zone 'America/Costa_Rica')
     group by 1),
  pers as (                  -- los 28 días del uso; «al día» = hay ventas de los últimos 3 días y de 20 o más de los 28
    select coalesce(sum(n), 0) as p28, count(*) >= 20 and max(f) >= v_hoy - 3 as al_dia from pax where f >= v_hoy - 28),
  esp as materialized (      -- personas esperadas: mediana del mismo día de la semana, sus últimas 4 veces
    select d.f, coalesce((select percentile_cont(0.5) within group (order by u.n)::numeric
                            from (select x.n from pax x where x.f = any (array(select d.f - 7 * k from generate_series(1, 11) k))
                                   order by x.f desc limit 4) u), 0) as n
      from (select v_hoy + i as f from generate_series(0, greatest(v_pide2, v_pide1 + 5) + v_demora - v_hoy - 1) i) d),
  mov as materialized (      -- compras y notas de crédito vigentes del local, 90 días y hasta hoy
    select m.id, m.producto_id, m.tipo, m.fecha, m.cantidad, m.proveedor, m.factor_usado, m.unidad_original,
           m.fe_comprobante_id, m.fe_numero_linea, m.creado_en
      from public.inv_movimientos m
     where m.location_id = p_local and m.estado = 'vigente' and m.tipo in ('compra', 'nc')
       and m.fecha >= v_hoy - 90 and m.fecha <= v_hoy),
  siempre as materialized (               -- proveedor de siempre: el de más días con compra en 90; empate, el más reciente
    select distinct on (producto_id) producto_id, proveedor
      from (select producto_id, proveedor, count(distinct fecha) as n, max(fecha) as ult from mov where tipo = 'compra' group by 1, 2) x
     order by producto_id, n desc, ult desc, proveedor),
  prods as materialized (                 -- lo que se le compra a este proveedor
    select p.id, p.nombre, p.unidad, p.categoria, s.proveedor = v_ced as de_siempre
      from (select distinct producto_id from mov where tipo = 'compra' and proveedor = v_ced) x
      join public.inv_productos p on p.id = x.producto_id and p.location_id = p_local and p.activo
      join siempre s on s.producto_id = p.id),
  dia as materialized (      -- neto por producto y día, solo días anteriores a hoy
    select m.producto_id, m.fecha, sum(m.cantidad) as q from mov m
     where m.fecha < v_hoy and m.producto_id = any (array(select id from prods)) group by 1, 2),
  sem as materialized (                   -- las 8 semanas completas (lunes a domingo) anteriores a la de hoy, con personas
    select w.a, sum(x.n) as n from (select date_trunc('week', v_hoy)::date - 7 * k as a from generate_series(1, 8) k) w
      join pax x on x.f >= w.a and x.f < w.a + 7 group by w.a having sum(x.n) > 0),
  dsem as materialized (select producto_id, date_trunc('week', fecha)::date as a, sum(q) as q from dia group by 1, 2),
  semu as materialized (
    select p.id, coalesce(d.q, 0) / s.n as u from prods p cross join sem s left join dsem d on d.producto_id = p.id and d.a = s.a),
  semm as materialized (select id, percentile_cont(0.5) within group (order by u)::numeric as med from semu group by id),
  varia as materialized (                 -- variación y desvío absoluto mediano del uso semanal por persona
    select u.id, case when count(*) > 2 and avg(u.u) > 0 then stddev_samp(u.u) / avg(u.u) end as cv,
           percentile_cont(0.5) within group (order by abs(u.u - m.med))::numeric as mad
      from semu u join semm m on m.id = u.id group by u.id),
  cnt as materialized (
    select producto_id, count(*) filter (where q > 0 and fecha >= v_hoy - 28) as d28,
           count(*) filter (where q > 0) as d90, coalesce(sum(q) filter (where fecha >= v_hoy - 28), 0) as q28
      from dia group by producto_id),
  ult as materialized (                   -- última compra a este proveedor: presentación y nombre de SU factura
    select distinct on (m.producto_id) m.producto_id, m.fecha, m.factor_usado as factor, lower(btrim(m.unidad_original)) as uni,
           nullif(btrim(l.detalle), '') as detalle, sum(m.cantidad) over (partition by m.producto_id, m.fecha) as cantidad
      from mov m left join public.fe_lineas l on l.comprobante_id = m.fe_comprobante_id and l.numero_linea = m.fe_numero_linea
     where m.tipo = 'compra' and m.proveedor = v_ced
     order by m.producto_id, m.fecha desc, m.creado_en desc, m.id desc),
  rec as materialized (                   -- facturado en los últimos 3 días (y hoy), de cualquier proveedor: puede no haber llegado
    select producto_id, jsonb_agg(jsonb_build_object('fecha', fecha, 'cantidad', q) order by fecha desc) as j
      from (select producto_id, fecha, sum(cantidad) as q from mov where tipo = 'compra' and fecha >= v_hoy - 3 group by 1, 2) x
     group by producto_id),
  base as materialized (
    select p.id, p.nombre, p.unidad, u.fecha as ult_fecha, u.cantidad as ult_cantidad, u.factor, u.detalle, r.j as recientes,
           p.unidad = 'g' and u.factor = 1000 and u.uni in ('kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos') as suelto,
           coalesce(c.d28, 0) as d28, coalesce(c.q28, 0) as q28, pe.p28, v.cv, v.mad,
           case when pe.p28 > 0 then coalesce(c.q28, 0) / pe.p28 end as uso,
           case when coalesce(c.d28, 0) < 8 and coalesce(c.d90, 0) < 3 then 'sin_datos'
                when coalesce(c.d28, 0) >= 8 and v.cv <= 0.35 and pe.al_dia then 'aproximado'
                else 'a_ojo' end as palabra,
           case when coalesce(c.d28, 0) < 8 then 'poco_frecuente' when not pe.al_dia then 'faltan_ventas' else 'varia_mucho' end as motivo,
           (v_hay ->> p.id::text)::numeric as hay, k.colchon, k.vida
      from prods p cross join pers pe
      join ult u on u.producto_id = p.id
      left join cnt c on c.producto_id = p.id
      left join varia v on v.id = p.id
      left join rec r on r.producto_id = p.id
      cross join lateral (   -- colchón y vida útil en días (null = sin tope): por la categoría del proveedor; si no, la del producto
        select (case when v_cat = 'Pescados y Mariscos' then 1 when v_cat = 'Verduras y Frutas' then 1 when v_cat = 'Carnes' then 2
                     when p.categoria = 'alimentos' then 2 when p.categoria = 'insumos' then 7 else 3 end)::numeric as colchon,
               case when v_cat = 'Pescados y Mariscos' then 2 when v_cat = 'Verduras y Frutas' then 3 when v_cat = 'Carnes' then 5 end as vida) k
     where p.de_siempre and p.categoria <> 'vinos'),
  cub as (select sum(n) as p, count(*) as d from esp where f < v_pide2 + v_demora),
  ideal as (                 -- solo «Aproximado» con «Hay»: nadie más tiene cuenta
    select b.*, b.uso * c.p as cubre, b.uso * b.colchon * c.p / c.d as mas,
           case when b.vida is not null then b.uso * (select sum(e.n) from esp e where e.f >= v_pide1 + v_demora and e.f < v_pide1 + v_demora + b.vida) end as tope,
           b.uso * coalesce((select sum(e.n) from esp e where e.f < v_pide1 + v_demora), 0) as previo,   -- se gasta antes de que llegue
           case when b.vida is not null then b.uso * (select sum(e.n) from esp e where e.f < v_hoy + b.vida) end as dura_hoy,
           greatest(1 - 1.5 * b.mad / nullif(b.uso, 0), 0) as menos, 1 + 1.5 * b.mad / nullif(b.uso, 0) as mas_uso,   -- para el rango
           case when b.unidad = 'g' then 10 else 0.05 end as minimo   -- un faltante menor que esto no se ve en pantalla: no se avisa
      from base b cross join cub c where b.palabra = 'aproximado' and b.hay is not null),
  queda as (                 -- sirve: lo que hay, sin lo que pasaría su vida útil · queda: al llegar el pedido
    select i.*, i.cubre - i.previo + i.mas as hace_falta, least(i.hay, i.dura_hoy) as sirve,
           greatest(least(i.hay, i.dura_hoy) - i.previo, 0) as queda,
           greatest(least(i.hay, i.dura_hoy * i.menos) - i.previo * i.menos, 0) as queda_menos,
           greatest(least(i.hay, i.dura_hoy * i.mas_uso) - i.previo * i.mas_uso, 0) as queda_mas
      from ideal i),
  sug as (                   -- cabe: null = sin tope
    select c.*, greatest(least(c.hace_falta, c.tope) - c.queda, 0) as sugerido,
           case when c.tope is not null then greatest(c.tope - c.queda, 0) end as cabe,
           greatest(least(c.hace_falta, c.tope) * c.menos - c.queda_menos, 0) as smin,
           greatest(least(c.hace_falta * c.mas_uso - c.queda_mas, c.tope - c.queda), 0) as smax
      from queda c),
  red as (                   -- en presentaciones; el paso del peso suelto: medio kilo, y un kilo desde 10 kg
    select s.*, round(s.sugerido / s.factor, 6) as x, round(s.cabe / s.factor, 6) as xc,
           round(s.smin / s.factor, 6) as xmin, round(s.smax / s.factor, 6) as xmax,
           case when not s.suelto or s.sugerido / s.factor >= 10 then 1 else 0.5 end as paso from sug s),
  red2 as (
    select r.*, ceil(x / paso) * paso as arriba, floor(x / paso) * paso as abajo,
           xc is not null and ceil(x / paso) * paso > xc as baja from red r),
  red3 as (                  -- «pide»: null = sin número (no entra ni una presentación)
    select r.*, case when not baja then arriba when abajo > 0 then abajo end as pide from red2 r),
  acu as materialized (select f, sum(n) over (order by f) as n from esp),   -- personas desde hoy hasta ese día
  fin as materialized (      -- lo que falta: antes de que llegue, y desde que llega hasta el pedido siguiente (con lo pedido, también 0)
    select r.*, greatest(r.previo - r.sirve, 0) as falta_antes,
           (select max(e.f) from acu e where e.f < v_pide1 + v_demora and r.uso * e.n - r.sirve < r.minimo) as hasta_antes,
           greatest(r.cubre - r.previo - least(r.queda + r.pide * r.factor, r.tope), 0) as falta_despues,
           (select max(e.f) from acu e where e.f >= v_pide1 + v_demora and e.f < v_pide2 + v_demora
               and r.uso * e.n - r.previo - least(r.queda + r.pide * r.factor, r.tope) < r.minimo) as hasta_despues
      from red3 r)
  select jsonb_build_object(
           'local', p_local, 'nombre_local', v_local, 'hoy', v_hoy,
           'proveedor', jsonb_build_object('supplier_id', p_supplier, 'nombre', v_nombre, 'dias', v_dias, 'demora', v_demora),
           'pide', v_pide1, 'llega', v_pide1 + v_demora, 'llega_siguiente', v_pide2 + v_demora,
           'dias_cubre', (select d from cub), 'vida_util_dias', (select max(vida) from base),
           'personas', (select jsonb_agg(jsonb_build_object('fecha', f, 'personas', n) order by f) from esp where f < v_pide2 + v_demora),
           'ventas_al_dia', (select coalesce(al_dia, false) from pers),
           'vinos_afuera', (select count(*) from prods where de_siempre and categoria = 'vinos'),
           'de_otro', coalesce((select jsonb_agg(nombre order by nombre) from prods where not de_siempre and categoria <> 'vinos'), '[]'::jsonb),
           'productos', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'producto_id', b.id, 'nombre', b.nombre, 'nombre_proveedor', coalesce(b.detalle, b.nombre), 'unidad', b.unidad,
                       'factor', b.factor, 'suelto', b.suelto, 'palabra', b.palabra,
                       'motivo', case when b.palabra = 'a_ojo' then b.motivo end,
                       'fuente', case when b.palabra <> 'sin_datos' then 'compras' end,
                       'ultima', jsonb_build_object('fecha', b.ult_fecha, 'cantidad', b.ult_cantidad),
                       'recientes', coalesce(b.recientes, '[]'::jsonb),
                       'pedir', f.pide,
                       'aviso', case when f.baja and f.abajo = 0 then 'no_entra'
                                     when f.pide is not null and f.falta_despues >= f.minimo then 'tope_corto' when f.baja then 'hacia_abajo'
                                     when f.pide > 0 and f.tope < f.hace_falta then 'tope' end,
                       'antes', case when f.falta_antes >= f.minimo then jsonb_build_object('hasta', f.hasta_antes, 'falta', round(f.falta_antes, 4)) end,
                       'despues', case when f.pide is not null and f.falta_despues >= f.minimo
                                       then jsonb_build_object('hasta', f.hasta_despues, 'falta', round(f.falta_despues, 4)) end,
                       'rango', case when f.pide is not null then jsonb_build_array(
                                  floor(f.xmin / f.paso) * f.paso,
                                  greatest(f.pide, case when ceil(f.xmax / f.paso) * f.paso > f.xc then floor(f.xc / f.paso) * f.paso
                                                        else ceil(f.xmax / f.paso) * f.paso end)) end,
                       'cuenta', case when f.id is not null then jsonb_build_object(
                                  'comprado_28', b.q28, 'dias_compra_28', b.d28, 'personas_28', b.p28, 'uso', round(b.uso, 6),
                                  'variacion', round(b.cv, 4), 'cubre', round(f.cubre, 4), 'colchon_dias', b.colchon,
                                  'colchon', round(f.mas, 4), 'vida_util_dias', b.vida, 'tope', round(f.tope, 4),
                                  'antes_de_llegar', round(f.previo, 4), 'hay', b.hay, 'sirve', round(f.sirve, 4), 'queda', round(f.queda, 4), 'sugerido', round(f.sugerido, 4)) end)
                       order by (b.palabra = 'aproximado') desc, b.d28 desc, b.nombre)
                from base b left join fin f on f.id = b.id), '[]'::jsonb))
    into v_res;
  return v_res;
end $$;
revoke all on function public.inv_que_pedir(text, uuid, jsonb, date) from public, anon;
grant execute on function public.inv_que_pedir(text, uuid, jsonb, date) to authenticated;
comment on function public.inv_que_pedir(text, uuid, jsonb, date) is
  'Mig 310. «Qué pedir»: lista de proveedores con sus días de pedido y, con proveedor, el pedido sugerido. Solo lectura; gerencia del local. Número solo con palabra «aproximado» y con «Hay». Sin costos ni contactos. No guarda ni manda nada.';

-- ── 2. inv_que_pedir_dias ────────────────────────────────────────────────────────────────────────────────────────────
-- Vacío (null o {}) = se desactiva. Días ISO: 1 = lunes … 7 = domingo. Quién y cuándo los pone el sello de la 207.
create function public.inv_que_pedir_dias(p_local text, p_supplier uuid, p_dias integer[], p_demora integer)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_dias smallint[];
begin
  if public._inv_conteo_gerencia(p_local) is not true then
    raise exception 'sin acceso a los días de pedido de este local' using errcode = '42501';
  end if;
  if not exists (select 1 from public.locations l where l.id = p_local) then
    raise exception 'falta el local' using errcode = '22023';
  end if;
  if not exists (select 1 from public.suppliers s where s.id = p_supplier and s.is_active) then
    raise exception 'ese proveedor no existe o está desactivado' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_dias) d where d is null or d not between 1 and 7) then
    raise exception 'los días van de lunes (1) a domingo (7)' using errcode = '22023';
  end if;
  select array_agg(distinct d::smallint order by d::smallint) into v_dias from unnest(p_dias) d;
  if v_dias is not null and (p_demora is null or p_demora not between 0 and 60) then
    raise exception 'falta cuántos días tarda en llegar (0 a 60)' using errcode = '22023';
  end if;
  if v_dias is null then                      -- desactivar no crea filas
    update public.proveedor_compras_config set dias_pedido = null, demora_dias = null
     where supplier_id = p_supplier and location_id = p_local;
    return jsonb_build_object('supplier_id', p_supplier, 'dias', null, 'demora', null);
  end if;
  insert into public.proveedor_compras_config as g (supplier_id, location_id, dias_pedido, demora_dias)
  values (p_supplier, p_local, v_dias, p_demora)
  on conflict (supplier_id, location_id) do update set dias_pedido = excluded.dias_pedido, demora_dias = excluded.demora_dias;
  return jsonb_build_object('supplier_id', p_supplier, 'dias', v_dias, 'demora', p_demora);
end $$;
revoke all on function public.inv_que_pedir_dias(text, uuid, integer[], integer) from public, anon;
grant execute on function public.inv_que_pedir_dias(text, uuid, integer[], integer) to authenticated;
comment on function public.inv_que_pedir_dias(text, uuid, integer[], integer) is
  'Mig 310. Días de pedido (1 = lunes … 7 = domingo) y demora de un proveedor en un local. Con días, el proveedor queda activado en «Qué pedir»; vacío, se desactiva. Owner, contador y manager de su local. No toca el resto de la fila.';

commit;
