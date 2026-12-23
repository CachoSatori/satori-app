-- ╔═══════════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 309 · Recetario PR 9 — costo por plato (inv_receta_costos)                                          ║
-- ╚═══════════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: docs/specs/SPEC-recetario-consumo-por-producto.md §2.6, §3.3 (puntos 1 a 5), §3.4 a §3.7, §4 y §5 fila 9.
-- Tres funciones nuevas, de SOLO LECTURA. No reemplaza ninguna, no crea tablas y no guarda plata (RC-1).
--
--   _inv_costos_a_fecha(local, fecha, productos)  interna. El costo de referencia de un producto con lo comprado HASTA un
--     día: promedio de 90 días → última compra → costo a mano. Es la regla de `inv_costos` (222) con fecha, la misma que
--     `inv_consumo_real` (291/304) tiene escrita adentro. Ninguna de las dos se toca: la batería compara y cae si alguna
--     deja de dar igual. La usa también el PR 10.
--     `_inv_costo_referencia` (218) NO sirve para esto: es la ÚLTIMA compra de hoy (la guarda ×3), sin fecha ni promedio.
--
--   _recetario_dudas(versión)  interna. Lo que quedó sin responder en una ficha publicada. «No sé» no entra en la versión: el
--     jefe la manda en `dudas` de su revisión y se publica igual (D-RC-3), y esa línea falta sin que nada lo diga. Mira:
--       · la revisión que publicó ESA versión (`version_publicada`). Si hubo varias sobre la misma, alcanza con una duda:
--         sobre una ficha ya publicada la pantalla del jefe NO le muestra la duda anterior (292: sin «huecos»), así que un
--         segundo «así lo hacemos» no la contesta;
--       · la versión sobre la que se revisó (`sobre_version`): su duda pasa a la nueva, salvo que la nueva lleve al menos un
--         ingrediente o preparación más por cada duda (ahí se da por contestada). Si se deshace, se devuelve y el jefe la
--         contesta, la misma revisión vuelve sin la duda;
--       · si se publicó tal cual la dejó el importador, las líneas de Drive que quedaron afuera (248): solo cuántas (el texto lo
--         ven dueño y contador en «Fichas»). Si el jefe la revisa cuando es borrador, sí las ve y las contesta una por una. Una versión escrita a mano por gerencia o por «se vende tal cual» no tiene dudas.
--
--   inv_receta_costos(local, fecha = hoy, receta = null)  gerencia de ese local.
--     Sin receta: una fila por cada cosa que se vende y está ligada a una ficha (y las fichas publicadas sin ligar), con
--     vendidos, precio cobrado, costo, % y margen; qué falta; qué subió; y la cobertura (RC-12).
--     Con receta: además `fichas`: esa ficha y todas las preparaciones que lleva, línea por línea, con de dónde sale.
--
-- Las cuentas:
--   · Versión: _recetario_vigente (292). Vínculos: el que vale ese día (298). Una fecha pasada usa la versión, los vínculos
--     y las compras de ESE día: una versión vieja conserva su costo.
--   · Ingrediente, por unidad base ya limpia: costo ÷ lo que da una unidad de stock (_inv_vinculo_factor: contenido ×
--     conversión × aprovechamiento). Con varios productos, pesado por lo comprado en 90 días: Σ(comprado × costo) ÷
--     Σ(comprado × lo que da). Si ninguno tiene compras en 90 días: promedio simple y «estimado».
--     La división se hace SOLO en _inv_costo_base (222).
--   · Preparación: costo de su tanda ÷ su rinde × cantidad, hasta 4 niveles. Onza de receta = 30 ml (_recetario_unidad).
--   · Lo que se vende: porciones del vínculo × costo de UNA porción. Se divide SOLO si la ficha rinde en «porción» (rinde 8
--     porciones: la tanda ÷ 8). Un plato sin rinde escrito es una porción entera. Si rinde en otra unidad («2 unidades»,
--     «900 g»), no se adivina: incompleto, «¿cuántas porciones salen?».
--   · Costo a mano: la base guarda solo el último y cuándo se cargó. Para un día anterior a esa carga NO se sabe cuánto era:
--     no se usa el de hoy (inv_consumo_real sí lo hace; está anotado para el PR 10).
--   · Precio: lo cobrado de verdad en los 30 días cerrados antes de la fecha ÷ unidades cobradas (regla de la 198). Lo que
--     salió en ₡0 no baja el precio: es cortesía (D-RC-7).
--   · Subió: el costo es al menos 5 % y ₡50 mayor que con los costos de hace 30 días, con la MISMA ficha y los mismos
--     vínculos. Así toda la suba es de precio y se puede decir de qué producto viene. Si la ficha cambió, se avisa aparte.
--
-- Nunca un cero inventado (RC-5, RC-6): si falta un dato la fila es «incompleto», `costo`, `pct_costo` y `margen` van null y
-- lo que sí se sabe va en `al_menos`. Falta cuando: ficha sin publicar o retirada · preparación sin rinde o en otra
-- medida · ingrediente sin producto · producto sin contenido, inactivo, sin conversión, que cambió de medida o sin costo. Hasta
-- ahí, los mismos motivos que `inv_recetas_salud` (298). Y seis que Salud no mira, donde esta función es más estricta: una duda
-- del jefe sin contestar · líneas de Drive sin cargar que nadie revisó · una ficha donde NADA se costea (todo «a gusto») · no se
-- sabe cuántas porciones salen · preparaciones en círculo · más de 4 niveles. Un ingrediente que «no se compra» sí es ₡0.
--
-- Permisos (§3.5, §3.6): dueño y contador; manager solo de SU local (locales estrictos). Cualquier otro: 42501 antes de leer
-- nada. Sin grant a anon. No devuelve proveedor ni persona.
-- No toca Caja ni cash_movements (I5), sagrados, inv_costos, inv_movimientos ni inv_stock. Sin pg_net. No depende de la 308.
-- Vuelta atrás: scripts/sql/309_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/309_pruebas.sql (+ .py).

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda309$
begin
  if to_regprocedure('public._recetario_vigente(uuid,text,date)') is null
     or to_regprocedure('public._recetario_unidad(text)') is null
     or to_regprocedure('public._recetario_hoy()') is null
     or to_regprocedure('public._inv_insumo_vinculos(text,uuid,date)') is null
     or to_regprocedure('public._inv_vinculo_factor(text,text,numeric,numeric,numeric,text,text,numeric)') is null
     or to_regprocedure('public._inv_vinculo_cambio_medida(text,text,numeric,numeric,text,text,numeric)') is null
     or to_regprocedure('public._inv_vinculos_rol(text)') is null
     or to_regclass('public.inv_receta_pos') is null or to_regclass('public.inv_receta_propuestas') is null
     or to_regclass('public.inv_receta_importacion') is null then
    raise exception '309: falta la 292 o la 298 (versión que vale, vínculos): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_costo_base(numeric,numeric)') is null
     or to_regprocedure('public._fe_puede_local(text)') is null then
    raise exception '309: falta la 207 o la 222 (_fe_puede_local, _inv_costo_base): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_costos_a_fecha(text,date,uuid[])') is not null
     or to_regprocedure('public._recetario_dudas(uuid)') is not null
     or to_regprocedure('public.inv_receta_costos(text,date,uuid)') is not null then
    raise exception '309: lo de la 309 ya existe: se para sin tocar nada';
  end if;
end $guarda309$;

-- ── 1. El costo de un producto con lo comprado hasta un día ────────────────────────────────────────────────────────
create function public._inv_costos_a_fecha(p_local text, p_fecha date, p_productos uuid[])
returns table (producto_id uuid, referencia numeric, fuente text, compras bigint, comprado numeric, ultima date, manual_posterior boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with m as materialized (   -- una sola lectura de las compras (una por producto costaba 0,9 s con 400 productos, P2)
    select x.producto_id, x.cantidad, x.costo_crc, x.fecha, x.creado_en, x.id
      from public.inv_movimientos x
     where x.producto_id = any (p_productos) and x.tipo = 'compra' and x.estado = 'vigente' and x.fecha <= p_fecha
  ), prom as (
    select m.producto_id, round(sum(m.cantidad * m.costo_crc) / sum(m.cantidad), 6) as promedio, count(*) as n, sum(m.cantidad) as comprado
      from m where m.fecha > p_fecha - 90 group by m.producto_id
  ), ult as (
    select distinct on (m.producto_id) m.producto_id, m.costo_crc, m.fecha from m order by m.producto_id, m.fecha desc, m.creado_en desc, m.id desc
  )
  select p.id, coalesce(pr.promedio, u.costo_crc, a.costo),
         case when pr.promedio is not null then 'promedio_90' when u.costo_crc is not null then 'ultimo' when a.costo is not null then 'manual' end,
         coalesce(pr.n, 0), coalesce(pr.comprado, 0), u.fecha,
         p.costo_manual is not null and a.costo is null and u.costo_crc is null
    from public.inv_productos p left join prom pr on pr.producto_id = p.id left join ult u on u.producto_id = p.id
    -- el costo a mano no tiene historial: vale desde el día en que se cargó; antes, no se sabe
    cross join lateral (select case when p_fecha >= public._recetario_hoy() or (p.costo_manual_en at time zone 'America/Costa_Rica')::date <= p_fecha
                                    then p.costo_manual end as costo) a
   where p.location_id = p_local and p.id = any (p_productos)
$$;
comment on function public._inv_costos_a_fecha(text, date, uuid[]) is
  'Mig 309. Costo de referencia de un producto (₡ sin IVA por unidad de stock) con lo comprado hasta un día: promedio de 90 días, última compra o costo a mano (solo desde el día en que se cargó: no hay historial). La regla de inv_costos (222), con fecha. Interna: no mira permisos.';

-- ── 2. Lo que quedó sin responder en una versión publicada ─────────────────────────────────────────────────────────
-- → { jefe: [textos], drive: cuántas líneas }
create function public._recetario_dudas(p_version uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v uuid := p_version; v_vistas uuid[] := '{}'; v_jefe text[] := '{}'; v_drive int := 0; v_propias text[]; v_n int; v_nuevas int;
        v_revisada boolean; v_sobre uuid; v_ver public.inv_receta_versiones;
begin
  while v is not null and not (v = any (v_vistas)) and cardinality(v_vistas) < 20 loop
    v_vistas := v_vistas || v;
    select * into v_ver from public.inv_receta_versiones where id = v;
    -- una sola lectura de las revisiones que publicaron esta versión: sobre cuál se revisó y qué dudas dejaron
    select count(*) > 0,
           (array_agg(p.sobre_version order by p.resuelto_en desc) filter (where p.sobre_version <> v
              and exists (select 1 from public.inv_receta_versiones s where s.id = p.sobre_version and s.estado = 'publicada')))[1],
           array(select distinct d->>'texto' from jsonb_array_elements(coalesce(jsonb_path_query_array(jsonb_agg(p.contenido->'dudas'), '$[*][*]'), '[]')) d where coalesce(d->>'texto', '') <> '')
      into v_revisada, v_sobre, v_propias
      from public.inv_receta_propuestas p where p.version_publicada = v and p.estado = 'publicada';
    -- lo que la versión pedida lleva y esta no: una duda de esta se da por contestada si hay al menos una cosa nueva por duda
    select count(*) into v_nuevas from (
      select l.insumo_id, l.subreceta_id from public.inv_receta_lineas l where l.version_id = p_version
      except select l.insumo_id, l.subreceta_id from public.inv_receta_lineas l where l.version_id = v) x;
    if v_nuevas < cardinality(v_propias) then v_jefe := v_jefe || v_propias; end if;
    -- la que publicó el importador (o alguien tal cual la dejó): aunque el jefe la haya revisado después, no vio lo de afuera
    if v_ver.nota_cambio like 'Importada de Drive (corrida %' or exists (select 1 from public.inv_receta_importacion i where i.version_id = v) then
      select count(distinct coalesce(d->>'linea', d->>'tipo')) into v_n
        from public.inv_receta_importacion i cross join lateral jsonb_array_elements(i.dudas) d
       where i.receta_id = v_ver.receta_id
         and d->>'tipo' not in ('adoptada', 'identidad_editada_a_mano', 'identidad_no_actualizada', 'alergeno_desconocido');
      if v_nuevas < v_n then v_drive := v_n; end if;
    end if;
    v := case when v_revisada then coalesce(v_sobre, (select w.id from public.inv_receta_versiones w where w.receta_id = v_ver.receta_id
           and w.location_id is not distinct from v_ver.location_id and w.estado = 'publicada' and w.numero = v_ver.numero - 1)) end;
  end loop;
  return jsonb_build_object('jefe', to_jsonb(array(select distinct x from unnest(v_jefe) x order by x)), 'drive', v_drive);
end $$;
comment on function public._recetario_dudas(uuid) is
  'Mig 309. Lo que quedó sin responder en una ficha publicada: dudas del jefe (también las de la versión anterior que la nueva no contestó) y líneas de Drive sin cargar que nadie revisó. Interna.';

-- ── 3. Costo por plato ─────────────────────────────────────────────────────────────────────────────────────────────
create function public.inv_receta_costos(p_local text, p_fecha date default null, p_receta uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp set jit = off as $$
declare
  v_hoy date := public._recetario_hoy();
  v_f date := coalesce(p_fecha, public._recetario_hoy());
  v_antes date;
  v_prods uuid[];
  v_res jsonb;
begin
  if not coalesce(public._fe_puede_local(p_local), false) then
    raise exception 'Solo el dueño, el contador y el manager de ese local ven el costo de los platos' using errcode = '42501';
  end if;
  perform public._inv_vinculos_rol(p_local);         -- cuenta activa y locales estrictos (D-G28-3)
  if v_f > v_hoy then
    raise exception 'el costo es de hoy o de un día pasado' using errcode = '22023';
  end if;
  if p_receta is not null and not exists (select 1 from public.inv_recetas r where r.id = p_receta) then
    raise exception 'No existe esa ficha' using errcode = '22023';
  end if;
  v_antes := v_f - 30;
  select coalesce(array_agg(distinct x.producto_id), '{}') into v_prods
    from public.inv_insumo_producto x where x.location_id = p_local and x.vigente and x.producto_id is not null;

  with recursive
  -- ── lo que se vende, en los 30 días cerrados antes de la fecha (misma regla que la 198 y Salud) ──
  t as materialized (
    select tk.id from public.pos_ndf_tickets tk
     where tk.local = p_local and tk.estado = 'C'
       and tk.fecha_registra >= ((v_f - 30)::timestamp at time zone 'America/Costa_Rica')
       and tk.fecha_registra <  (v_f::timestamp at time zone 'America/Costa_Rica')),
  vl as materialized (
    select btrim(ln.codigo_producto) as codigo, floor(coalesce(ln.monto, 0) * 100 + 0.5) as cts, floor(coalesce(ln.cantidad, 0) + 0.5) as uds
      from t join public.pos_ndf_ticket_lines ln on ln.ticket_id = t.id
     where (ln.familia is null or ln.familia not in (6, 17, 20)) and nullif(btrim(ln.codigo_producto), '') is not null),
  v as materialized (
    select codigo, sum(cts) as cts, coalesce(sum(uds) filter (where cts <> 0), 0) as uds,
           coalesce(sum(uds) filter (where cts = 0), 0) as uds_cero
      from vl group by codigo),
  tot as (select coalesce(sum(cts) filter (where cts > 0), 0) as cts from v),
  lk as materialized (       -- el vínculo que vale ese día (la regla de _inv_receta_pos_vigente)
    select distinct on (p.pos_codigo) p.pos_codigo, p.destino, p.receta_id, p.porciones, p.nombre_pos
      from public.inv_receta_pos p
     where p.location_id = p_local and p.vigente
     order by p.pos_codigo, (coalesce(p.vigente_desde, '-infinity'::date) <= v_f) desc,
              case when coalesce(p.vigente_desde, '-infinity'::date) <= v_f then p.vigente_desde end desc nulls last,
              p.vigente_desde asc nulls first),
  -- ── las fichas: la versión que vale ese día, sus líneas en unidad base y su rinde ──
  vig0 as materialized (     -- la función se llama solo si hay algo publicado, y para hace 30 días solo si hay más de una versión (P2)
    select r.id, r.nombre, r.area, r.tipo, r.activa, c.n, case when c.n > 0 then public._recetario_vigente(r.id, p_local, v_f) end as ver
      from public.inv_recetas r
      left join (select w.receta_id, count(*) as n from public.inv_receta_versiones w where w.estado = 'publicada' group by w.receta_id) c on c.receta_id = r.id),
  vig as materialized (
    select g.*, case when g.n > 1 then public._recetario_vigente(g.id, p_local, v_antes) else g.ver end as ver_antes from vig0 g),
  un as materialized (
    select q.unidad, u.base, u.mult
      from (select unnest(array['g', 'kg', 'ml', 'l', 'gal', 'oz', 'cdta', 'cda', 'ud', 'hoja', 'porcion', 'dash', 'pizca', 'a_gusto']) as unidad) q
      left join lateral public._recetario_unidad(q.unidad) u on true),
  fic as materialized (
    select g.*, w.numero, w.vigente_desde, w.location_id as variante, w.rinde_cantidad, w.rinde_unidad, w.porcion_texto,
           un.base as rinde_base, w.rinde_cantidad * un.mult as rinde_en_base
      from vig g left join public.inv_receta_versiones w on w.id = g.ver left join un on un.unidad = w.rinde_unidad),
  lin as materialized (
    select f.id as receta_id, l.id as linea_id, l.orden, l.insumo_id, l.subreceta_id, l.cantidad, l.unidad, un.base,
           l.cantidad * un.mult as en_base,
           case when l.subreceta_id is null or un.base is null then null
                when s.ver is null then 'sin_publicar'
                when s.rinde_en_base is null then 'preparacion_sin_rinde'
                when s.rinde_base <> un.base then 'preparacion_otra_medida' end as falta_sub,
           case when l.subreceta_id is not null and un.base is not null and s.rinde_base = un.base
                then l.cantidad * un.mult / s.rinde_en_base end as tandas
      from fic f join public.inv_receta_lineas l on l.version_id = f.ver
      left join un on un.unidad = l.unidad
      left join fic s on s.id = l.subreceta_id),
  -- ── cuánto cuesta cada ingrediente, ya limpio, ese día y 30 días antes ──
  n4 as materialized (
    select w.id, w.insumo_id, w.destino, w.producto_id, w.rendimiento, w.rendimiento_revisado, w.conversion, p.nombre, p.unidad,
           p.unidad_base, p.contenido_base, i.unidad_base as ins_base, i.nombre as ingrediente,
           public._inv_vinculo_factor(i.unidad_base, p.unidad_base, p.contenido_base, w.conversion, w.rendimiento,
                                      w.insumo_base, w.producto_base, w.producto_contenido) as da,
           p.activo, w.insumo_base, w.producto_base, w.producto_contenido
      from (select distinct insumo_id from lin where insumo_id is not null and base is not null) q
      join public.inv_receta_insumos i on i.id = q.insumo_id
      cross join lateral public._inv_insumo_vinculos(p_local, q.insumo_id, v_f) w
      left join public.inv_productos p on p.id = w.producto_id),
  pc as materialized (select * from public._inv_costos_a_fecha(p_local, v_f, v_prods)),
  pa as materialized (select * from public._inv_costos_a_fecha(p_local, v_antes, v_prods)),
  ip as materialized (
    select n4.*, pc.referencia, pc.fuente, pc.compras, pc.comprado, pc.ultima, pa.referencia as ref_antes, coalesce(pa.comprado, 0) as comprado_antes,
           case when n4.destino <> 'producto' then null
                when n4.unidad_base is null or n4.contenido_base is null then 'producto_sin_contenido'
                when not n4.activo then 'producto_inactivo'
                when n4.da is null and public._inv_vinculo_cambio_medida(n4.ins_base, n4.unidad_base, n4.contenido_base, n4.conversion,
                                                                         n4.insumo_base, n4.producto_base, n4.producto_contenido) then 'cambio_de_medida'
                when n4.da is null then 'falta_conversion'
                when pc.referencia is null and pc.manual_posterior then 'costo_a_mano_posterior'
                when pc.referencia is null then 'producto_sin_costo' end as falta
      from n4 left join pc on pc.producto_id = n4.producto_id left join pa on pa.producto_id = n4.producto_id),
  ic as materialized (       -- un producto con algo que falta deja sin costo al ingrediente: no se promedia con los otros
    select insumo_id, max(ingrediente) as nombre, bool_or(destino = 'no_se_compra') as no_se_compra,
           bool_and(destino = 'producto') and sum(comprado) = 0 as estimado,
           case when bool_or(destino = 'no_se_compra') then 0
                when bool_or(falta is not null) then null
                when sum(comprado) > 0 then public._inv_costo_base(sum(comprado * referencia), sum(comprado * da))
                else avg(public._inv_costo_base(referencia, da)) filter (where comprado = 0) end as costo,
           case when bool_or(destino = 'no_se_compra') then 0
                when bool_or(falta is not null or ref_antes is null) then null
                when sum(comprado_antes) > 0 then public._inv_costo_base(sum(comprado_antes * ref_antes), sum(comprado_antes * da))
                else avg(public._inv_costo_base(ref_antes, da)) filter (where comprado_antes = 0) end as costo_antes
      from ip group by insumo_id),
  -- ── cada ficha abierta hasta ingredientes: cuántas tandas de cada preparación entran en una tanda de la de arriba ──
  exp (raiz, receta_id, tandas, nivel, camino, corte) as (
    select f.id, f.id, 1::numeric, 0, array[f.id], null::text from fic f where f.ver is not null
    union all
    select e.raiz, l.subreceta_id, e.tandas * l.tandas, e.nivel + 1, e.camino || l.subreceta_id,
           case when l.subreceta_id = any (e.camino) then 'ciclo' when e.nivel + 1 > 4 then 'muchos_niveles' end
      from exp e join lin l on l.receta_id = e.receta_id
     where l.tandas is not null and e.corte is null),
  usa as materialized (      -- ingredientes de una tanda de cada ficha
    select e.raiz, l.insumo_id, sum(e.tandas * l.en_base) as cantidad
      from exp e join lin l on l.receta_id = e.receta_id
     where e.corte is null and l.insumo_id is not null and l.base is not null
     group by e.raiz, l.insumo_id),
  dud as materialized (
    select f.id, public._recetario_dudas(f.ver) as d from fic f
     where f.ver is not null and f.id in (      -- solo las que alguna vez tuvieron una duda (P2)
       select p.receta_id from public.inv_receta_propuestas p where p.estado = 'publicada' and jsonb_array_length(coalesce(p.contenido->'dudas', '[]')) > 0
       union select i.receta_id from public.inv_receta_importacion i where jsonb_array_length(i.dudas) > 0)),
  quedo as materialized (    -- lo que una ficha publicada tiene sin decir, aunque todas sus líneas tengan costo
    select dud.id as receta_id, 'duda_del_jefe'::text as tipo, t.texto as detalle from dud cross join lateral jsonb_array_elements_text(dud.d->'jefe') t(texto)
    union all
    select dud.id, 'lineas_sin_cargar', dud.d->>'drive' from dud where (dud.d->>'drive')::int > 0
    union all
    select f.id, 'nada_se_costea', null from fic f where f.ver is not null and not exists (select 1 from lin where lin.receta_id = f.id and lin.base is not null)),
  falta as materialized (    -- lo que falta en cada ficha y en todo lo que lleva
    select f.id as raiz, 'sin_publicar'::text as tipo, f.id as id, null::uuid as insumo_id, null::text as detalle from fic f where f.ver is null
    union
    select e.raiz, q.tipo, q.receta_id, null, q.detalle from exp e join quedo q on q.receta_id = e.receta_id where e.corte is null
    union
    select e.raiz, l.falta_sub, l.subreceta_id, null, null from exp e join lin l on l.receta_id = e.receta_id
     where e.corte is null and l.falta_sub is not null
    union
    select e.raiz, e.corte, e.receta_id, null, null from exp e where e.corte is not null
    union
    select u.raiz, 'ingrediente_sin_producto', u.insumo_id, u.insumo_id, null from usa u where not exists (select 1 from ic where ic.insumo_id = u.insumo_id)
    union
    select u.raiz, ip.falta, ip.producto_id, u.insumo_id, null from usa u join ip on ip.insumo_id = u.insumo_id where ip.falta is not null),
  fj as materialized (
    select x.raiz,
           jsonb_agg(jsonb_build_object('tipo', x.tipo, 'id', x.id, 'nombre', coalesce(r.nombre, p.nombre, i.nombre), 'ingrediente', i.nombre, 'detalle', x.detalle)
                     order by x.tipo, coalesce(r.nombre, p.nombre, i.nombre), x.id, x.detalle) as j
      from falta x
      left join fic r on r.id = x.id and x.insumo_id is null
      left join public.inv_productos p on p.id = x.id and x.insumo_id is not null and x.tipo <> 'ingrediente_sin_producto'
      left join public.inv_receta_insumos i on i.id = x.insumo_id
     group by x.raiz),
  su as materialized (       -- cuánto cambió una tanda por cada ingrediente (misma ficha, otro costo): lo que subió, de mayor a menor, y lo que bajó
    select u.raiz, u.insumo_id, ic.nombre, u.cantidad * (ic.costo - ic.costo_antes) as sube,
           row_number() over (partition by u.raiz order by u.cantidad * (ic.costo - ic.costo_antes) desc, u.insumo_id) as n
      from usa u join ic on ic.insumo_id = u.insumo_id where ic.costo <> ic.costo_antes),
  suma as materialized (
    select u.raiz, sum(u.cantidad * ic.costo) as parcial, sum(u.cantidad * ic.costo_antes) as antes, bool_and(ic.costo_antes is not null) as antes_ok,
           jsonb_agg(ic.nombre order by ic.nombre) filter (where ic.estimado and ic.costo is not null) as estimados,
           jsonb_agg(ic.nombre order by ic.nombre) filter (where ic.costo is not null and ic.costo_antes is null) as sin_antes
      from usa u left join ic on ic.insumo_id = u.insumo_id group by u.raiz),
  cambio as materialized (   -- la ficha o alguna de sus preparaciones tiene otra versión que hace 30 días
    select e.raiz, bool_or(s.ver_antes is distinct from s.ver) as si from exp e join fic s on s.id = e.receta_id group by e.raiz),
  tanda as materialized (    -- una tanda de cada ficha
    select f.id, coalesce(c.parcial, 0) as parcial, fj.raiz is null as completa, coalesce(fj.j, '[]'::jsonb) as faltan,
           case when c.antes_ok then c.antes end as antes, coalesce(c.estimados, '[]'::jsonb) as estimados, coalesce(c.sin_antes, '[]'::jsonb) as sin_antes, coalesce(k.si, false) as cambio_ficha
      from fic f left join fj on fj.raiz = f.id left join suma c on c.raiz = f.id left join cambio k on k.raiz = f.id),
  -- ── una fila por cosa que se vende; y las fichas publicadas que nadie ligó todavía ──
  porcion as (               -- cuántas porciones da una tanda. Solo «porción» divide; un plato sin rinde escrito es una; otra unidad, no se sabe
    select f.id, case when f.rinde_unidad = 'porcion' then f.rinde_cantidad when f.rinde_unidad is null and f.tipo <> 'preparacion' then 1 end as porciones from fic f),
  cod as materialized (      -- por código: su vínculo, lo que se vendió y su nombre. Agrupando y no con joins: el planificador cree que hay 1 fila (P2)
    select z.codigo, coalesce(max(z.nombre), max(z.nombre_pos)) as nombre, max(z.destino) as destino, max(z.porciones) as porciones,
           (array_agg(z.receta_id) filter (where z.receta_id is not null))[1] as receta_id,
           coalesce(sum(z.uds), 0) as uds, coalesce(sum(z.uds_cero), 0) as uds_cero, coalesce(sum(z.cts), 0) as cts
      from (select lk.pos_codigo as codigo, null::text as nombre, lk.nombre_pos, lk.destino, lk.porciones, lk.receta_id, null::numeric as uds, null::numeric as uds_cero, null::numeric as cts from lk
            union all select v.codigo, null, null, null, null, null, v.uds, v.uds_cero, v.cts from v
            union all select pp.codigo, pp.nombre, null, null, null, null, null, null, null from public.pos_productos pp where pp.local = p_local) z
     group by z.codigo),
  base as (
    select cod.codigo, cod.nombre, cod.receta_id, cod.porciones, cod.uds, cod.uds_cero, cod.cts from cod where cod.destino = 'receta'
    union all
    select null, f.nombre, f.id, 1, 0, 0, 0 from fic f
     where f.ver is not null and f.tipo <> 'preparacion' and f.activa
       and not exists (select 1 from lk where lk.receta_id = f.id)),
  fila as materialized (
    select b.*, f.nombre as ficha, f.area, f.tipo, k.cambio_ficha, k.estimados, k.sin_antes, k.antes,
           k.completa and q.porciones is not null as completo,
           k.faltan || case when q.porciones is null and f.ver is not null
                            then jsonb_build_array(jsonb_build_object('tipo', 'sin_porciones', 'id', f.id, 'nombre', f.nombre, 'ingrediente', null,
                                                                        'detalle', trim_scale(f.rinde_cantidad) || ' ' || f.rinde_unidad))
                            else '[]'::jsonb end as faltan,
           b.porciones / q.porciones as por_tanda, b.porciones / q.porciones * k.parcial as costo,
           b.porciones / q.porciones * k.antes as costo_antes,
           case when b.uds > 0 and b.cts > 0 then b.cts / 100 / b.uds end as precio,
           case when tot.cts > 0 then greatest(b.cts, 0) / tot.cts else 0 end as pct
      from base b join fic f on f.id = b.receta_id join tanda k on k.id = f.id join porcion q on q.id = f.id cross join tot),
  fila2 as materialized (
    select fila.*, coalesce(completo and costo_antes > 0 and costo >= costo_antes * 1.05 and costo - costo_antes >= 50, false) as subio from fila),
  sub3 as materialized (     -- en cada plato que subió, los 3 ingredientes que más pesan en la suba
    select x.receta_id, x.codigo, su.insumo_id, su.sube * x.por_tanda as colones from fila2 x join su on su.raiz = x.receta_id and su.n <= 3 and su.sube > 0 where x.subio),
  resto as materialized (    -- lo demás que cambió en un plato que subió: así los renglones suman el «+₡ por plato»
    select x.receta_id, x.codigo, coalesce(sum(su.sube * x.por_tanda) filter (where su.sube > 0 and su.n > 3), 0) as otras,
           -sum(su.sube * x.por_tanda) filter (where su.sube < 0) as bajo, jsonb_agg(su.nombre order by su.sube, su.nombre) filter (where su.sube < 0) as bajaron
      from fila2 x join su on su.raiz = x.receta_id where x.subio group by x.receta_id, x.codigo),
  sub3j as materialized (
    select receta_id, codigo, jsonb_agg(jsonb_build_object('ingrediente_id', insumo_id, 'colones', round(colones, 2)) order by colones desc, insumo_id) as j
      from sub3 group by receta_id, codigo),
  cob as (                   -- la cobertura: qué parte de la venta tiene costo confiable (E3 de §1.1), y qué falta decidir
    select count(*) as codigos, count(*) filter (where cod.destino is null) as sin_decidir, count(*) filter (where cod.destino = 'no_gasta') as no_gasta,
           coalesce(sum(greatest(cod.cts, 0)) filter (where cod.destino is null), 0) / nullif(max(tot.cts), 0) as sin_decidir_pct,
           coalesce(sum(greatest(cod.cts, 0)) filter (where cod.destino = 'no_gasta'), 0) / nullif(max(tot.cts), 0) as no_gasta_pct
      from cod cross join tot where cod.cts > 0 or cod.uds > 0 or cod.uds_cero > 0),
  arbol as (select distinct e.receta_id as id from exp e where e.raiz = p_receta union select p_receta where p_receta is not null)
  select jsonb_build_object(
    'local', p_local, 'fecha', v_f, 'desde', v_f - 30, 'hasta', v_f - 1, 'compara_con', v_antes,
    'topes', null, 'topes_motivo', 'el dueño los fija con 4 semanas de dato (D-RI-8)',
    'cobertura', (select jsonb_build_object(
        'con_costo_confiable', round(coalesce(cob.no_gasta_pct, 0) + coalesce((select sum(fila.pct) from fila where fila.completo and fila.codigo is not null), 0), 4),
        'codigos_vendidos', cob.codigos, 'sin_decidir', cob.sin_decidir, 'sin_decidir_pct', round(coalesce(cob.sin_decidir_pct, 0), 4), 'no_gasta', cob.no_gasta) from cob),
    'filas', coalesce((select jsonb_agg(jsonb_build_object(
        'codigo', x.codigo, 'nombre', x.nombre, 'receta_id', x.receta_id, 'ficha', x.ficha, 'area', x.area, 'tipo', x.tipo,
        'porciones', trim_scale(x.porciones), 'vendidos', x.uds, 'cortesias', x.uds_cero, 'pct_venta', round(x.pct, 4),
        'precio', round(x.precio, 2), 'estado', case when x.completo then 'completo' else 'incompleto' end,
        'costo', case when x.completo then round(x.costo, 2) end,
        'al_menos', case when not x.completo and x.costo > 0 then round(x.costo, 2) end,
        'pct_costo', case when x.completo then round(x.costo / x.precio, 4) end,
        'margen', case when x.completo then round(x.precio - x.costo, 2) end,
        'faltan', x.faltan, 'estimados', x.estimados, 'ficha_cambio', x.cambio_ficha,
        'costo_antes', case when x.completo then round(x.costo_antes, 2) end, 'subio', x.subio, 'subas', coalesce(z.j, '[]'::jsonb),
        'otras_subas', round(coalesce(o.otras, 0), 2), 'bajo', round(coalesce(o.bajo, 0), 2), 'bajaron', coalesce(o.bajaron, '[]'::jsonb),
        'sin_antes', case when x.completo then x.sin_antes else '[]'::jsonb end)
        order by x.pct desc, x.uds desc, lower(x.nombre), x.codigo)
      from fila2 x left join sub3j z on z.receta_id = x.receta_id and z.codigo is not distinct from x.codigo
                   left join resto o on o.receta_id = x.receta_id and o.codigo is not distinct from x.codigo
     where p_receta is null or x.receta_id = p_receta), '[]'::jsonb),
    -- qué ingredientes subieron, de cuánto a cuánto sus productos, y en qué fichas entran («Esa suba toca 3 platos · Verlos»)
    'subas', coalesce((select jsonb_agg(jsonb_build_object('ingrediente_id', i.id, 'ingrediente', i.nombre,
        'productos', (select coalesce(jsonb_agg(jsonb_build_object('nombre', ip.nombre, 'unidad', ip.unidad, 'antes', trim_scale(round(ip.ref_antes, 6)), 'ahora', trim_scale(round(ip.referencia, 6))) order by ip.nombre), '[]'::jsonb)
                        from ip where ip.insumo_id = i.id and ip.referencia > ip.ref_antes),
        'fichas', (select jsonb_agg(distinct x.receta_id) from usa u join fila2 x on x.receta_id = u.raiz where u.insumo_id = i.id)) order by i.nombre, i.id)
      from public.inv_receta_insumos i where i.id in (select insumo_id from sub3)), '[]'::jsonb),
    'fichas', case when p_receta is not null then (select jsonb_agg(jsonb_build_object(
        'id', f.id, 'nombre', f.nombre, 'area', f.area, 'tipo', f.tipo, 'version', f.numero, 'vigente_desde', (f.vigente_desde at time zone 'America/Costa_Rica')::date,
        'de_este_local', f.variante is not null, 'rinde', trim_scale(f.rinde_cantidad), 'rinde_unidad', f.rinde_unidad, 'porcion_texto', f.porcion_texto,
        'estado', case when k.completa then 'completo' else 'incompleto' end,
        'tanda', case when k.completa then round(k.parcial, 2) end, 'tanda_al_menos', case when not k.completa and k.parcial > 0 then round(k.parcial, 2) end,
        'faltan', k.faltan,
        'lineas', coalesce((select jsonb_agg(jsonb_build_object(
            'orden', l.orden, 'nombre', coalesce(i.nombre, s.nombre), 'preparacion_id', l.subreceta_id, 'cantidad', trim_scale(l.cantidad), 'unidad', l.unidad,
            'estado', z.estado, 'costo', case when z.estado = 'ok' then round(z.c, 2) when z.estado = 'no_se_compra' then 0 end,
            'al_menos', case when z.estado = 'incompleto' and z.c > 0 then round(z.c, 2) end,
            'falta', l.falta_sub, 'estimado', coalesce(ic.estimado and ic.costo is not null, false),
            'por_base', trim_scale(round(ic.costo, 6)), 'base', l.base,
            'productos', case when l.insumo_id is not null and l.base is not null then coalesce((
                select jsonb_agg(jsonb_build_object('nombre', ip.nombre, 'unidad', ip.unidad, 'unidad_base', ip.unidad_base, 'contenido', trim_scale(ip.contenido_base),
                         'referencia', trim_scale(round(ip.referencia, 6)), 'fuente', ip.fuente, 'compras', ip.compras, 'comprado', trim_scale(ip.comprado), 'ultima', ip.ultima,
                         'aprovecha', trim_scale(ip.rendimiento), 'revisado', ip.rendimiento_revisado, 'conversion', trim_scale(ip.conversion), 'falta', ip.falta) order by ip.comprado desc nulls last, ip.nombre)
                  from ip where ip.insumo_id = l.insumo_id and ip.destino = 'producto'), '[]'::jsonb) else '[]'::jsonb end) order by l.orden)
          from lin l
          left join public.inv_receta_insumos i on i.id = l.insumo_id
          left join fic s on s.id = l.subreceta_id left join tanda ks on ks.id = l.subreceta_id
          left join ic on ic.insumo_id = l.insumo_id
          cross join lateral (select case when l.base is null then 'no_costea'
                                          when l.insumo_id is not null and ic.no_se_compra then 'no_se_compra'
                                          when l.insumo_id is not null and ic.costo is not null then 'ok'
                                          when l.tandas is not null and ks.completa then 'ok' else 'incompleto' end as estado,
                                     case when l.insumo_id is not null then l.en_base * ic.costo else l.tandas * ks.parcial end as c) z
         where l.receta_id = f.id), '[]'::jsonb)) order by (f.id = p_receta) desc, f.nombre)
      from arbol a join fic f on f.id = a.id join tanda k on k.id = f.id) end)
    into v_res;
  return v_res;
end $$;
comment on function public.inv_receta_costos(text, date, uuid) is
  'Mig 309. Costo por plato: precio cobrado, costo, % y margen de lo que se vende; de dónde sale, qué subió y qué falta. Incompleto: costo null y «al_menos». Solo lectura. Dueño, contador y manager de ese local.';

-- ── 4. Permisos ────────────────────────────────────────────────────────────────────────────────────────────────────
revoke all on function public._inv_costos_a_fecha(text, date, uuid[]) from public, anon, authenticated;
grant execute on function public._inv_costos_a_fecha(text, date, uuid[]) to service_role;
revoke all on function public._recetario_dudas(uuid) from public, anon, authenticated;
grant execute on function public._recetario_dudas(uuid) to service_role;
revoke all on function public.inv_receta_costos(text, date, uuid) from public, anon;
grant execute on function public.inv_receta_costos(text, date, uuid) to authenticated, service_role;

commit;
