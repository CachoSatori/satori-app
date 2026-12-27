-- ╔═══════════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 322 · Recetario PR 10 — debió gastarse y diferencia                                                 ║
-- ╚═══════════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge (lee costos y ventas). Va DESPUÉS de la 309 y la 312 (la guarda lo exige).
-- Spec: docs/specs/SPEC-recetario-consumo-por-producto.md §2.7, §3.2 a §3.7, §4 y §5 fila 10.
-- Tres funciones de SOLO LECTURA. No reemplaza ninguna función, no crea tablas, no guarda ni escribe nada.
--
--   _inv_teorico_nucleo(local, A, B)  interna. Lo vendido en [A, B) abierto hasta ingredientes: por código y por ingrediente,
--     con la ficha, el vínculo y el producto que valían CADA día; qué parte de la venta está cubierta; y lo que no se pudo.
--   inv_consumo_teorico(local, A, B)  gerencia. Por ingrediente: lo que pide lo vendido y lo que se fue en cortesías; y las tres
--     listas de lo que no se pudo calcular (sin decidir · con la ficha incompleta · cortesías sin detalle).
--   inv_consumo_producto(local, área, A, B, producto)  gerencia. Junta `inv_consumo_real` (304) con el teórico, por grupo de
--     consumo, con las dos coberturas. Con `producto`: además `detalle` (conteos, compras, lo vendido, sin ligar).
--
-- Las cuentas:
--   · Se cuenta a la apertura: entra lo vendido de A inclusive a B exclusive, igual que las compras. Día de Costa Rica; facturas
--     cerradas; redondeo por línea; sin las familias 6, 17 y 20 (la regla de la 198, la misma que Salud y Costos).
--   · Tramos: la ventana se parte SOLO en los días en que cambió algo (una versión, un vínculo o un producto con fecha, un plato
--     sacado de uso). Dentro de un tramo todo vale igual, así que cada venta usa lo de su día (RC-10) sin abrir la ficha día por día.
--     Qué versión vale lo dice _recetario_vigente (292: retiros y correcciones incluidos); los productos, _inv_insumo_vinculos (298).
--   · Un código = unidades × porciones del vínculo ÷ porciones de la ficha × lo que lleva una tanda, hasta 4 niveles. Un combo
--     (312) abre los platos que lleva, por el mismo camino y una sola vez: el plato vendido suelto cuenta aparte, por su código.
--   · Una línea en ₡0 de algo con ficha es cortesía (D-RC-7): suma a «debió gastarse» en cantidad (salió con permiso, no es
--     diferencia) y va aparte, de comida o de bebida según el área de la ficha que se marcó.
--   · Sin decidir, sin publicar o sin porciones: no descuenta nada y baja la cobertura. Incompleta: descuenta lo que sabe, y baja la
--     cobertura. «Incompleta» son los motivos de Costos (309 + 312) menos los de plata: que falte un costo no cambia la cantidad.
--   · Cobertura de fichas = venta del rubro cubierta ÷ venta del rubro. Rubro = la categoría de Ventas (198): bebida → Barra; comida,
--     menú especial y extras → Cocina; merch, otros y personas no son de ninguna. «No gasta producto» está cubierto. Menos de 95 %
--     (o ninguna venta), o algún día del período sin ninguna factura cargada: `parcial`, y entonces «debió» es un piso y la diferencia
--     un techo. Un producto que también usa una ficha de la otra área mira las dos coberturas.
--   · Una línea en PORCIONES cuenta solo si la ficha de adentro rinde en porciones, sea del tipo que sea (la regla de la 321).
--   · Grupo de consumo: ingredientes y productos unidos por vínculos que valieron en la ventana. Un producto: en su unidad. Un
--     ingrediente con varios productos: en la unidad del ingrediente, ya limpio. Varios de los dos lados: en colones.
--   · Diferencia = se gastó − (lo vendido + cortesías). En colones, al costo de _inv_costos_a_fecha (309) en B, el mismo para los dos
--     lados. Un costo a mano cargado DESPUÉS de B no se usa (inv_consumo_real sí lo hace): sale «sin costo» con `costo_posterior`.
--   · Margen = lo mayor entre medio paso de conteo por lectura (lugares en A + lugares en B) y el 3 % de «debió». Paso: un cuarto en
--     lo que puede quedar abierto (la regla de `admiteFraccion` de la tablet); si no, 1.
--   · Esperado = había + entró − debió, del producto entero. Sirve ANTES de aprobar: no pide el conteo de B.
--   · `en_borrador`: si algún borrador de ficha (de la marca o de este local), solo o por una ficha que lleva adentro, usa un ingrediente
--     ligado a un producto del grupo. Es para ordenar lo que «todavía no se sabe»: no cambia ninguna cuenta. Un ingrediente de borrador
--     sin ligar no se puede atribuir a ningún producto: `borradores_sin_ligar` dice cuántos hay.
--   · Los totales comparan LO MISMO de los dos lados: solo los grupos con conteo, ficha y costo. Lo que se gastó y ninguna ficha
--     lleva va aparte, sin diferencia. Lo compartido entre las dos áreas (304), también aparte. `reparto` dice a dónde va cada colón de
--     lo gastado (comparado · con ficha y sin poder comparar · sin ficha · no va en recetas · entre las dos áreas) y suma justo el total.
--   · Nunca un cero inventado (RC-5): lo que no se sabe va null con su motivo. Nunca un total sin su cobertura (RC-12).
--
-- Fuera de acá: las causas y lo que ve el jefe (PR 11), anotar cortesías y comida del personal (PR 12: `personal_anotado` va null y
-- la pantalla lo dice) y las preparaciones contadas (N7).
-- Permisos (§3.5): dueño y contador; manager solo de SU local (locales estrictos), con la cuenta activa. Cualquier otro: 42501
-- antes de leer nada. Sin grant a anon ni al aparato. Ni quién vendió, ni quién contó, ni proveedor (RC-13).
-- No toca Caja ni cash_movements (I5), sagrados, inv_movimientos, inv_stock ni inv_consumo_real. Sin pg_net.
-- Vuelta atrás: scripts/sql/322_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/322_pruebas.sql (+ .py).

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda322$
begin
  if to_regprocedure('public.inv_consumo_real(text,text,date,date)') is null or to_regprocedure('public._inv_compartidos(text)') is null then
    raise exception '322: falta la 304 (consumo real): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_costos_a_fecha(text,date,uuid[])') is null or to_regprocedure('public._recetario_dudas(text,uuid[])') is null then
    raise exception '322: falta la 309 (costo a una fecha, dudas): se para sin tocar nada';
  end if;
  if to_regprocedure('public._recetario_plato_de_baja(uuid,text,date)') is null then
    raise exception '322: falta la 312 (platos que llevan platos): se para sin tocar nada';
  end if;
  if to_regprocedure('public._recetario_vigente(uuid,text,date)') is null or to_regprocedure('public._inv_insumo_vinculos(text,uuid,date)') is null
     or to_regprocedure('public._inv_vinculos_rol(text)') is null or to_regprocedure('public._fe_puede_local(text)') is null
     or to_regprocedure('public._inv_costo_base(numeric,numeric)') is null or to_regprocedure('public.pos_categoria_efectiva(integer,text,text)') is null then
    raise exception '322: falta la 198, la 207, la 222, la 292 o la 298: se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_teorico_nucleo(text,date,date)') is not null
     or to_regprocedure('public.inv_consumo_teorico(text,date,date)') is not null
     or to_regprocedure('public.inv_consumo_producto(text,text,date,date,uuid)') is not null then
    raise exception '322: lo de la 322 ya existe: se para sin tocar nada';
  end if;
end $guarda322$;

-- ── 1. Lo vendido, abierto hasta ingredientes ──────────────────────────────────────────────────────────────────────
create function public._inv_teorico_nucleo(p_local text, p_desde date, p_hasta date)
returns jsonb language sql stable security definer set search_path = public, pg_temp set jit = off set enable_nestloop = off set enable_mergejoin = off as $$
  -- Solo uniones por hash (como la 207 con los bucles): el planificador no sabe cuántas filas tienen estas CTE y, según la muestra de
  -- ANALYZE, elegía bucles anidados (120 s) o una unión por mezcla que cruzaba por tramo sin mirar la ficha (7 s) en vez de 1 s, con los
  -- mismos datos. No cambia ningún resultado; vale solo adentro de esta función.
  with recursive
  -- ── lo que cambió con fecha adentro de la ventana ──
  pub as materialized (      -- las publicadas que pueden valer en este local
    select v.receta_id, v.id, (v.vigente_desde at time zone 'America/Costa_Rica')::date as dia, count(*) over (partition by v.receta_id) as n
      from public.inv_receta_versiones v where v.estado = 'publicada' and (v.location_id is null or v.location_id = p_local)),
  dr as materialized (       -- por ficha: los días en que puede cambiar su versión (con una sola, ninguno: vale desde siempre)
    select r.id as receta_id, p_desde as dia from public.inv_recetas r
    union select pub.receta_id, pub.dia from pub where pub.n > 1 and pub.dia > p_desde and pub.dia < p_hasta),
  di as materialized (       -- por ingrediente: los días en que puede cambiar su juego de productos
    select distinct x.insumo_id, p_desde as dia from public.inv_insumo_producto x where x.location_id = p_local and x.vigente
    union select x.insumo_id, x.vigente_desde from public.inv_insumo_producto x
           where x.location_id = p_local and x.vigente and x.vigente_desde > p_desde and x.vigente_desde < p_hasta),
  sg as materialized (       -- los tramos: [ini, fin)
    select c.dia as ini, lead(c.dia, 1, p_hasta) over (order by c.dia) as fin
      from (select dr.dia from dr union select di.dia from di union select p_desde
            union select p.vigente_desde from public.inv_receta_pos p
                   where p.location_id = p_local and p.vigente and p.vigente_desde > p_desde and p.vigente_desde < p_hasta
            union select (l.actualizado_en at time zone 'America/Costa_Rica')::date from public.inv_receta_local l
                   where l.location_id = p_local and not l.activa and (l.actualizado_en at time zone 'America/Costa_Rica')::date > p_desde
                     and (l.actualizado_en at time zone 'America/Costa_Rica')::date < p_hasta) c),
  -- ── lo que se vendió, por código y tramo ──
  t as materialized (
    select tk.id, (tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia from public.pos_ndf_tickets tk
     where tk.local = p_local and tk.estado = 'C'
       and tk.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica')
       and tk.fecha_registra <  (p_hasta::timestamp at time zone 'America/Costa_Rica')),
  dx as materialized (       -- a qué tramo va cada día
    select d.dia, max(sg.ini) as ini from (select distinct t.dia from t) d join sg on sg.ini <= d.dia group by d.dia),
  vl as materialized (
    select dx.ini, btrim(ln.codigo_producto) as codigo, ln.familia, floor(coalesce(ln.monto, 0) * 100 + 0.5) as cts, floor(coalesce(ln.cantidad, 0) + 0.5) as uds
      from t join dx on dx.dia = t.dia join public.pos_ndf_ticket_lines ln on ln.ticket_id = t.id
     where nullif(btrim(ln.codigo_producto), '') is not null),
  v as materialized (
    select vl.codigo, vl.ini, sum(vl.cts) as cts, coalesce(sum(vl.uds) filter (where vl.cts <> 0), 0) as uds,
           coalesce(sum(vl.uds) filter (where vl.cts = 0), 0) as uds_cero, max(vl.familia) as familia
      from vl where vl.familia is null or vl.familia not in (6, 17, 20) group by vl.codigo, vl.ini),
  lk as materialized (       -- el vínculo de cada código que vale en cada tramo (la regla de _inv_receta_pos_vigente)
    select distinct on (sg.ini, p.pos_codigo) sg.ini, p.pos_codigo, p.destino, p.receta_id, p.porciones, p.nombre_pos
      from sg cross join public.inv_receta_pos p
     where p.location_id = p_local and p.vigente
     order by sg.ini, p.pos_codigo, (coalesce(p.vigente_desde, '-infinity'::date) <= sg.ini) desc,
              case when coalesce(p.vigente_desde, '-infinity'::date) <= sg.ini then p.vigente_desde end desc nulls last,
              p.vigente_desde asc nulls first),
  -- ── las fichas: la versión que vale en cada tramo ──
  vp as materialized (select dr.receta_id, dr.dia, lead(dr.dia, 1, p_hasta) over (partition by dr.receta_id order by dr.dia) as fin,
                             case when exists (select 1 from pub where pub.receta_id = dr.receta_id) then public._recetario_vigente(dr.receta_id, p_local, dr.dia) end as ver from dr),
  vig as materialized (select sg.ini, vp.receta_id, vp.ver from sg join vp on sg.ini >= vp.dia and sg.ini < vp.fin),
  un as materialized (
    select q.unidad, u.base, u.mult
      from (select unnest(array['g', 'kg', 'ml', 'l', 'gal', 'oz', 'cdta', 'cda', 'ud', 'hoja', 'porcion', 'dash', 'pizca', 'a_gusto']) as unidad) q
      left join lateral public._recetario_unidad(q.unidad) u on true),
  fic as materialized (      -- por versión usada: su ficha y su rinde
    select w.id as ver, r.id as receta_id, r.tipo, w.rinde_unidad, un.base as rinde_base, w.rinde_cantidad * un.mult as rinde_en_base,
           case when w.rinde_unidad = 'porcion' then w.rinde_cantidad when w.rinde_unidad is null and r.tipo <> 'preparacion' then 1 end as porciones
      from (select distinct vp.ver from vp where vp.ver is not null) x join public.inv_receta_versiones w on w.id = x.ver
      join public.inv_recetas r on r.id = w.receta_id left join un on un.unidad = w.rinde_unidad),
  lin as materialized (
    select l.version_id as ver, l.insumo_id, l.subreceta_id, l.unidad, un.base, l.cantidad * un.mult as en_base, coalesce(s.tipo = 'plato', false) as es_plato
      from fic join public.inv_receta_lineas l on l.version_id = fic.ver
      left join un on un.unidad = l.unidad left join public.inv_recetas s on s.id = l.subreceta_id),
  baja as materialized (     -- un plato de adentro sacado de uso en este local
    select sg.ini, q.subreceta_id from sg cross join (select distinct lin.subreceta_id from lin where lin.es_plato) q
     where public._recetario_plato_de_baja(q.subreceta_id, p_local, sg.ini)),
  sub as materialized (      -- cada línea que lleva otra ficha, en cada tramo: cuántas tandas son, o por qué no se sabe
    select x.*, case when x.falta is null then x.en_base / x.rinde_en_base end as tandas
      from (select g.ini, g.ver, l.subreceta_id, l.en_base, s.ver as sub_ver, f.rinde_en_base,
                   case when s.ver is null then 'sin_publicar'
                        when f.rinde_en_base is null then 'preparacion_sin_rinde'
                        when f.rinde_base <> l.base or ((l.es_plato or l.unidad = 'porcion') and f.rinde_unidad <> 'porcion') then 'preparacion_otra_medida'
                        when b.subreceta_id is not null then 'plato_de_baja' end as falta
              from (select distinct vig.ini, vig.ver from vig where vig.ver is not null) g
              join lin l on l.ver = g.ver and l.subreceta_id is not null and l.base is not null
              join vig s on s.ini = g.ini and s.receta_id = l.subreceta_id
              left join fic f on f.ver = s.ver left join baja b on b.ini = g.ini and b.subreceta_id = l.subreceta_id) x),
  exp (ini, raiz, receta_id, ver, tandas, nivel, camino, corte) as (   -- cada ficha ligada, abierta
    select q.ini, q.receta_id, q.receta_id, vig.ver, 1::numeric, 0, array[q.receta_id], null::text
      from (select distinct lk.ini, lk.receta_id from lk where lk.receta_id is not null) q join vig on vig.ini = q.ini and vig.receta_id = q.receta_id
     where vig.ver is not null
    union all
    select e.ini, e.raiz, s.subreceta_id, s.sub_ver, e.tandas * s.tandas, e.nivel + 1, e.camino || s.subreceta_id,
           case when s.subreceta_id = any (e.camino) then 'ciclo' when e.nivel + 1 > 4 then 'muchos_niveles' end
      from exp e join sub s on s.ini = e.ini and s.ver = e.ver
     where e.corte is null and s.tandas is not null),
  sj as materialized (select sg.ini, coalesce(max(di.dia), p_desde) as jini from sg left join (select distinct di.dia from di) di on di.dia <= sg.ini group by sg.ini),
  mp as materialized (       -- casi ninguna ficha cambia de un tramo a otro: se abre una vez por contenido (`rep`, el primer tramo igual) (P2)
    select x.ini, x.raiz, sj.jini, min(x.ini) over (partition by x.raiz, x.firma) as rep
      from (select e.ini, e.raiz, md5(string_agg(e.ver || ':' || e.tandas || ':' || coalesce(e.corte, ''), '|' order by e.camino, e.tandas)) as firma from exp e group by e.ini, e.raiz) x
      join sj on sj.ini = x.ini),
  usa as materialized (      -- ingredientes de una tanda
    select e.ini as rep, e.raiz, l.insumo_id, sum(e.tandas * l.en_base) as cantidad
      from exp e join (select distinct mp.raiz, mp.rep from mp) q on q.raiz = e.raiz and q.rep = e.ini join lin l on l.ver = e.ver
     where e.corte is null and l.insumo_id is not null and l.base is not null group by e.ini, e.raiz, l.insumo_id),
  -- ── de qué producto sale cada ingrediente, en cada juego ──
  jg as materialized (
    select di.insumo_id, di.dia, lead(di.dia, 1, p_hasta) over (partition by di.insumo_id order by di.dia) as fin
      from di where di.insumo_id in (select l.insumo_id from (select distinct e.ver from exp e where e.corte is null) x join lin l on l.ver = x.ver where l.base is not null)),
  vin as materialized (
    select jg.insumo_id, jg.dia, jg.fin, w.destino, w.producto_id,
           public._inv_vinculo_factor(i.unidad_base, p.unidad_base, p.contenido_base, w.conversion, w.rendimiento, w.insumo_base, w.producto_base, w.producto_contenido) as da,
           case when w.destino <> 'producto' then null
                when p.unidad_base is null or p.contenido_base is null then 'producto_sin_contenido'
                when not p.activo then 'producto_inactivo'
                when public._inv_vinculo_cambio_medida(i.unidad_base, p.unidad_base, p.contenido_base, w.conversion, w.insumo_base, w.producto_base, w.producto_contenido) then 'cambio_de_medida'
                when public._inv_vinculo_factor(i.unidad_base, p.unidad_base, p.contenido_base, w.conversion, w.rendimiento, w.insumo_base, w.producto_base, w.producto_contenido) is null then 'falta_conversion' end as falta
      from jg join public.inv_receta_insumos i on i.id = jg.insumo_id
      cross join lateral public._inv_insumo_vinculos(p_local, jg.insumo_id, jg.dia) w
      left join public.inv_productos p on p.id = w.producto_id),
  -- grupos de consumo: todo lo que se toca por un vínculo; el nombre del grupo es el menor id del componente
  ar as materialized (select distinct vin.insumo_id as a, vin.producto_id as b from vin where vin.producto_id is not null
                      union select distinct vin.producto_id, vin.insumo_id from vin where vin.producto_id is not null),
  cc (raiz, nodo) as (select ar.a, ar.a from ar union select cc.raiz, ar.b from cc join ar on ar.a = cc.nodo),
  gn as materialized (select cc.nodo, min(cc.raiz::text) as g from cc group by cc.nodo),
  usaj as materialized (     -- cada uso con el juego que vale en su tramo (null = ese ingrediente no está ligado)
    select usa.*, q.jini, jg.dia as juego from usa join (select distinct mp.raiz, mp.rep, mp.jini from mp) q on q.raiz = usa.raiz and q.rep = usa.rep
      left join jg on jg.insumo_id = usa.insumo_id and q.jini >= jg.dia and q.jini < jg.fin),
  -- ── qué le falta a cada ficha para que su cantidad sea completa ──
  vn as materialized (       -- _recetario_dudas contesta una versión por ficha: se pregunta por tandas
    select fic.ver, fic.receta_id, row_number() over (partition by fic.receta_id order by fic.ver) as k from fic),
  quedo as materialized (
    select vn.ver, d.tipo from (select vn.k, array_agg(vn.ver) as vers from vn group by vn.k) q
     cross join lateral public._recetario_dudas(p_local, q.vers) d join vn on vn.k = q.k and vn.receta_id = d.receta_id where d.cierre is null
    union
    select fic.ver, 'nada_se_costea' from fic where not exists (select 1 from lin where lin.ver = fic.ver and lin.base is not null)),
  falta as materialized (
    select lk.ini, lk.receta_id as raiz, 'sin_publicar'::text as tipo, lk.receta_id as id from lk
      join vig on vig.ini = lk.ini and vig.receta_id = lk.receta_id where vig.ver is null
    union select vig.ini, vig.receta_id, 'sin_porciones', vig.receta_id from vig join fic on fic.ver = vig.ver where fic.porciones is null
    union select e.ini, e.raiz, q.tipo, e.receta_id from exp e join quedo q on q.ver = e.ver where e.corte is null
    union select e.ini, e.raiz, s.falta, s.subreceta_id from exp e join sub s on s.ini = e.ini and s.ver = e.ver where e.corte is null and s.falta is not null
    union select e.ini, e.raiz, e.corte, e.receta_id from exp e where e.corte is not null
    union select mp.ini, mp.raiz, f.tipo, f.id
            from (select u.raiz, u.rep, u.jini, 'ingrediente_sin_producto' as tipo, u.insumo_id as id from usaj u where u.juego is null
                  union all select u.raiz, u.rep, u.jini, vin.falta, vin.producto_id from usaj u join vin on vin.insumo_id = u.insumo_id and vin.dia = u.juego where vin.falta is not null) f
            join mp on mp.raiz = f.raiz and mp.rep = f.rep and mp.jini = f.jini),
  mal as materialized (select distinct falta.ini, falta.raiz from falta),
  -- ── por código ──
  cs as materialized (       -- cada código ligado en cada tramo, haya vendido o no (así se sabe qué productos lleva alguna ficha)
    select coalesce(v.codigo, lk.pos_codigo) as codigo, coalesce(v.ini, lk.ini) as ini, coalesce(v.cts, 0) as cts, coalesce(v.uds, 0) as uds,
           coalesce(v.uds_cero, 0) as uds_cero, v.familia, lk.destino, lk.receta_id, lk.porciones, lk.nombre_pos,
           lk.destino = 'no_gasta' or (lk.destino = 'receta' and mal.raiz is null) as cubierto
      from v full join lk on lk.ini = v.ini and lk.pos_codigo = v.codigo left join mal on mal.ini = lk.ini and mal.raiz = lk.receta_id),
  uso as materialized (      -- por código, ficha, ingrediente y juego
    select q.codigo, q.receta_id, u.insumo_id, u.juego, sum(q.uds * u.cantidad) as vendido, sum(q.uds_cero * u.cantidad) as cortesia
      from (select cs.codigo, cs.receta_id, mp.rep, mp.jini, sum(cs.uds * cs.porciones / f.porciones) as uds, sum(cs.uds_cero * cs.porciones / f.porciones) as uds_cero   -- en tandas
              from cs join vig on vig.ini = cs.ini and vig.receta_id = cs.receta_id join fic f on f.ver = vig.ver and f.porciones is not null
              join mp on mp.ini = cs.ini and mp.raiz = cs.receta_id group by cs.codigo, cs.receta_id, mp.rep, mp.jini) q
      join usaj u on u.raiz = q.receta_id and u.rep = q.rep and u.jini = q.jini group by q.codigo, q.receta_id, u.insumo_id, u.juego),
  cod as materialized (
    select cs.codigo, sum(cs.cts) as cts, sum(cs.uds) as uds, sum(cs.uds_cero) as uds_cero, max(cs.familia) as familia,
           coalesce(sum(cs.cts) filter (where cs.cubierto), 0) as cts_cubierto,
           coalesce(bool_or(cs.destino is null), true) as sin_decidir, coalesce(bool_or(cs.destino = 'receta'), false) as con_ficha, max(cs.nombre_pos) as nombre_pos,
           bool_and(coalesce(cs.cubierto, false)) as completo
      from cs group by cs.codigo),
  codr as materialized (
    select cod.*, coalesce(pp.nombre, cod.nombre_pos, cod.codigo) as nombre,
           case public.pos_categoria_efectiva(coalesce(cod.familia, pp.familia), pf.categoria, pa.categoria)
                when 'bebida' then 'bebida' when 'comida' then 'comida' when 'menu_especial' then 'comida' when 'extras' then 'comida' end as rubro
      from cod left join public.pos_productos pp on pp.local = p_local and pp.codigo = cod.codigo
      left join public.pos_familias pf on pf.local = p_local and pf.familia = coalesce(cod.familia, pp.familia)
      left join public.pos_producto_ajustes pa on pa.local = p_local and pa.codigo = cod.codigo),
  fc as materialized (       -- lo que le falta a cada código, en palabras de la pantalla
    select x.codigo, jsonb_agg(jsonb_build_object('tipo', x.tipo, 'nombre', x.nombre) order by x.tipo, x.nombre) as j
      from (select distinct cs.codigo, f.tipo, coalesce(r.nombre, i.nombre, p.nombre) as nombre
              from cs join falta f on f.ini = cs.ini and f.raiz = cs.receta_id left join public.inv_recetas r on r.id = f.id
              left join public.inv_receta_insumos i on i.id = f.id left join public.inv_productos p on p.id = f.id) x group by x.codigo)
  select jsonb_build_object(
    'tramos', (select count(*) from sg), 'dias_con_venta', (select count(distinct t.dia) from t),
    'coberturas', (select jsonb_object_agg(q.rubro, jsonb_build_object('pct', round(z.cub / nullif(z.tot, 0), 4), 'codigos', z.codigos, 'cubiertos', z.cubiertos, 'sin_decidir', z.sin_decidir))
                     from (values ('comida'), ('bebida')) q(rubro) cross join lateral (
                       select coalesce(sum(greatest(least(c.cts_cubierto, c.cts), 0)), 0) as cub, coalesce(sum(greatest(c.cts, 0)), 0) as tot, count(*) as codigos,
                              count(*) filter (where c.completo) as cubiertos, count(*) filter (where c.sin_decidir) as sin_decidir
                         from codr c where c.rubro = q.rubro and (c.uds > 0 or c.uds_cero > 0)) z),
    'usos', coalesce((select jsonb_agg(jsonb_build_object('c', uso.codigo, 'r', uso.receta_id, 'i', uso.insumo_id, 'j', uso.juego, 'v', uso.vendido, 'k', uso.cortesia)) from uso), '[]'::jsonb),
    'vinculos', coalesce((select jsonb_agg(jsonb_build_object('g', gn.g, 'i', vin.insumo_id, 'j', vin.dia, 'p', vin.producto_id, 'da', vin.da)) from vin join gn on gn.nodo = vin.producto_id), '[]'::jsonb),
    -- un código que cambió de ficha en la ventana: las unidades de cada una
    'fichas', coalesce((select jsonb_agg(jsonb_build_object('c', x.codigo, 'r', x.receta_id, 'uds', x.uds, 'uds_cero', x.uds_cero, 'completa', x.completa))
                          from (select cs.codigo, cs.receta_id, sum(cs.uds) as uds, sum(cs.uds_cero) as uds_cero, bool_and(coalesce(cs.cubierto, false)) as completa
                                  from cs where cs.receta_id is not null and (cs.uds <> 0 or cs.uds_cero <> 0) group by cs.codigo, cs.receta_id) x), '[]'::jsonb),
    'codigos', coalesce((select jsonb_agg(jsonb_build_object('codigo', c.codigo, 'nombre', c.nombre, 'rubro', c.rubro, 'uds', c.uds, 'uds_cero', c.uds_cero, 'cts', c.cts,
                                  'estado', case when c.sin_decidir then 'sin_decidir' when not c.con_ficha then 'no_gasta' when c.completo then 'completo' else 'incompleto' end,
                                  'faltan', coalesce(fc.j, '[]'::jsonb)))
                           from codr c left join fc on fc.codigo = c.codigo where c.uds <> 0 or c.uds_cero <> 0 or c.cts <> 0), '[]'::jsonb),
    -- lo que el PoS marca con un código genérico no dice qué fue: se cuenta y no se le pone un promedio (§2.10)
    'cortesias_sin_detalle', (select coalesce(sum(vl.uds), 0) from vl where vl.familia = 17),
    'personal_en_pos', (select coalesce(sum(vl.uds), 0) from vl where vl.familia = 6))
$$;
comment on function public._inv_teorico_nucleo(text, date, date) is
  'Mig 322. Lo vendido en [A, B) abierto hasta ingredientes, con la ficha, el vínculo y el producto que valían cada día; cobertura por rubro y lo que no se pudo. Interna: no mira permisos.';

-- ── 2. Por ingrediente ─────────────────────────────────────────────────────────────────────────────────────────────
create function public.inv_consumo_teorico(p_local text, p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare n jsonb;
begin
  if not coalesce(public._fe_puede_local(p_local), false) then
    raise exception 'Solo el dueño, el contador y el manager de ese local ven el consumo' using errcode = '42501';
  end if;
  perform public._inv_vinculos_rol(p_local);         -- cuenta activa y locales estrictos (D-G28-3)
  if p_desde is null or p_hasta is null or p_desde >= p_hasta or p_hasta > public._recetario_hoy() or p_hasta - p_desde > 400 then
    raise exception 'el período va de un día a otro posterior, hasta hoy y de no más de 400 días' using errcode = '22023';
  end if;
  n := public._inv_teorico_nucleo(p_local, p_desde, p_hasta);
  return jsonb_build_object(
    'local', p_local, 'desde', p_desde, 'hasta', p_hasta, 'dias', p_hasta - p_desde, 'dias_con_venta', n->'dias_con_venta', 'tramos', n->'tramos',
    'coberturas', n->'coberturas',
    'ingredientes', coalesce((select jsonb_agg(jsonb_build_object('ingrediente_id', i.id, 'nombre', i.nombre, 'unidad', i.unidad_base,
                                'vendido', round(x.v, 4), 'cortesia', round(x.k, 4), 'total', round(x.v + x.k, 4)) order by lower(i.nombre), i.id)
                       from (select u.i, sum(u.v) as v, sum(u.k) as k from jsonb_to_recordset(n->'usos') u(i uuid, v numeric, k numeric) group by u.i) x
                       join public.inv_receta_insumos i on i.id = x.i), '[]'::jsonb),
    'sin_decidir', coalesce((select jsonb_agg(c - 'faltan' - 'cts' order by (c->>'cts')::numeric desc, c->>'codigo') from jsonb_array_elements(n->'codigos') c where c->>'estado' = 'sin_decidir'), '[]'::jsonb),
    'incompletos', coalesce((select jsonb_agg(c - 'cts' order by (c->>'cts')::numeric desc, c->>'codigo') from jsonb_array_elements(n->'codigos') c where c->>'estado' = 'incompleto'), '[]'::jsonb),
    'cortesias_sin_detalle', n->'cortesias_sin_detalle', 'personal_en_pos', n->'personal_en_pos');
end $$;
comment on function public.inv_consumo_teorico(text, date, date) is
  'Mig 322. Por ingrediente: lo que pide lo vendido entre dos días (el segundo no entra) y lo que se fue en cortesías, con la cobertura por rubro y lo que no se pudo calcular. Solo lectura. Dueño, contador y manager de ese local.';

-- ── 3. Por producto: se gastó, debió gastarse y la diferencia ──────────────────────────────────────────────────────
create function public.inv_consumo_producto(p_local text, p_area text, p_desde date default null, p_hasta date default null, p_producto uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp set jit = off as $$
declare
  r jsonb; o jsonb; n jsonb; v_a date; v_b date; v_rubro text; v_pct numeric; v_otra numeric; v_sin_dias int; v_ids uuid[]; v_res jsonb;
begin
  if not coalesce(public._fe_puede_local(p_local), false) then
    raise exception 'Solo el dueño, el contador y el manager de ese local ven el consumo' using errcode = '42501';
  end if;
  perform public._inv_vinculos_rol(p_local);         -- cuenta activa y locales estrictos (D-G28-3)
  r := public.inv_consumo_real(p_local, p_area, p_desde, p_hasta);      -- la ÚNICA definición de «se gastó»; mira el permiso otra vez
  v_a := (r->>'desde')::date; v_b := (r->>'hasta')::date;
  if v_b > public._recetario_hoy() then
    raise exception 'el período termina en un conteo de hoy o de antes' using errcode = '22023';
  end if;
  if v_a is null or v_b is null then                 -- primer conteo: no hay período, y entonces no hay nada que comparar
    return r || jsonb_build_object('teorico', null);
  end if;
  n := public._inv_teorico_nucleo(p_local, v_a, v_b);
  v_rubro := case p_area when 'barra' then 'bebida' else 'comida' end;
  v_pct := (n->'coberturas'->v_rubro->>'pct')::numeric;
  v_otra := (n->'coberturas'->case p_area when 'barra' then 'comida' else 'bebida' end->>'pct')::numeric;
  v_sin_dias := greatest((v_b - v_a) - (n->>'dias_con_venta')::int, 0);      -- días del período sin ninguna factura cargada: falta venta, así que «debió» es un piso
  -- un ingrediente puede salir de un producto que cuenta la otra área: solo entonces se lee la otra, con las mismas fechas
  if exists (select 1 from (select w.g, w.p = any (array(select (x->>'producto_id')::uuid from jsonb_array_elements(r->'productos') x)) as aca
                              from jsonb_to_recordset(n->'vinculos') w(g text, p uuid)) z group by z.g having bool_or(z.aca) and not bool_and(z.aca)) then
    o := public.inv_consumo_real(p_local, case p_area when 'barra' then 'cocina' else 'barra' end, v_a, v_b);
  end if;

  if p_producto is not null then      -- los productos del grupo que se abre (él solo, si no tiene grupo)
    select coalesce(array_agg(distinct w.p), array[p_producto]) into v_ids from jsonb_to_recordset(n->'vinculos') w(g text, p uuid)
     where w.g = (select z.g from jsonb_to_recordset(n->'vinculos') z(g text, p uuid) where z.p = p_producto limit 1);
  end if;

  with recursive fr as materialized (       -- lo real, de esta área y, si hizo falta, de la otra
    select distinct on (x.producto_id) x.* from (
      select 1 as orden, x.* from jsonb_to_recordset(r->'productos') x(producto_id uuid, habia numeric, entro numeric, se_gasto numeric, colones numeric, sin_regla int, compartido boolean, lugares_desde int, lugares_hasta int, motivo text)
      union all
      select 2, x.* from jsonb_to_recordset(coalesce(o->'productos', '[]'::jsonb)) x(producto_id uuid, habia numeric, entro numeric, se_gasto numeric, colones numeric, sin_regla int, compartido boolean, lugares_desde int, lugares_hasta int, motivo text)) x
     order by x.producto_id, x.orden),
  us as materialized (select u.* from jsonb_to_recordset(n->'usos') u(c text, r uuid, i uuid, j date, v numeric, k numeric)),
  w as materialized (select w.* from jsonb_to_recordset(n->'vinculos') w(g text, i uuid, j date, p uuid, da numeric)),
  ult as materialized (select distinct on (w.i, w.p) w.i, w.p, w.da from w order by w.i, w.p, w.j desc),   -- lo que da hoy cada producto, para lo real
  gn as materialized (select w.i as nodo, w.g from w union select w.p, w.g from w),      -- a qué grupo va cada ingrediente y cada producto
  gt as materialized (
    select gn.g, count(distinct ult.p) as np, count(distinct ult.i) as ni,
           case when count(distinct ult.p) = 1 then 'producto' when count(distinct ult.i) = 1 then 'ingrediente' else 'colones' end as tipo,
           (array_agg(ult.p order by ult.p))[1] as p1, (array_agg(ult.i order by ult.i))[1] as i1
      from ult join gn on gn.nodo = ult.p group by gn.g),
  pr as materialized (       -- cada producto que está en esta lista o en un grupo
    select p.id, p.nombre, p.unidad, p.contenido_origen = 'no_aplica' as no_va, gn.g, c.referencia, coalesce(c.comprado, 0) as comprado, coalesce(c.manual_posterior, false) as posterior,
           case when lower(btrim(p.unidad)) in ('botella', 'paquete', 'litro', 'galon', 'galón', 'cubeta')
                  or (lower(btrim(p.unidad)) = 'ud' and not (coalesce(p.unidad_base, '') = 'ud' and coalesce(p.contenido_base, 2) <= 1)) then 0.25 else 1 end as paso
      from public.inv_productos p
      join (select fr.producto_id as id from fr where fr.orden = 1 union select w.p from w) q on q.id = p.id
      left join gn on gn.nodo = p.id
      left join public._inv_costos_a_fecha(p_local, v_b, array(select fr.producto_id from fr union select w.p from w)) c on c.producto_id = p.id
     where p.location_id = p_local),
  ci as materialized (       -- costo de cada ingrediente ya limpio, en B (la regla de la 309)
    select ult.i, case when bool_or(ult.da is null or pr.referencia is null) then null
                       when sum(pr.comprado) > 0 then public._inv_costo_base(sum(pr.comprado * pr.referencia), sum(pr.comprado * ult.da))
                       else avg(public._inv_costo_base(pr.referencia, ult.da)) end as costo
      from ult join pr on pr.id = ult.p group by ult.i),
  ds as materialized (       -- de qué se arma «debió»: por ingrediente y juego; y por código solo en el grupo que se abre (P2)
    select null::text as c, null::uuid as r, us.i, us.j, sum(us.v) as v, sum(us.k) as k from us group by us.i, us.j
    union all
    select us.c, us.r, us.i, us.j, us.v, us.k from us where us.i in (select gn.nodo from gn where gn.g = (select z.g from gn z where z.nodo = p_producto))),
  uj as materialized (       -- cada uso, en la unidad de su grupo
    select us.c, us.r, us.i, gt.g, case gt.tipo when 'producto' then us.v / q.da when 'ingrediente' then us.v else us.v * ci.costo end as v,
           case gt.tipo when 'producto' then us.k / q.da when 'ingrediente' then us.k else us.k * ci.costo end as k
      from ds us join (select w.i, w.j, max(w.da) as da from w group by w.i, w.j) q on q.i = us.i and q.j = us.j
      join gn on gn.nodo = us.i join gt on gt.g = gn.g left join ci on ci.i = us.i),
  te as materialized (
    select uj.g, sum(uj.v) as v, sum(uj.k) as k, bool_or(uj.v is null) as parte from uj where uj.c is null group by uj.g),
  re as materialized (       -- lo real del grupo: solo si TODOS sus productos tienen número, y ninguno es negativo
    select pr.g, case when bool_and(fr.se_gasto is not null and fr.se_gasto >= 0) then
                   case when gt.tipo = 'producto' then sum(fr.se_gasto) when bool_or(case gt.tipo when 'ingrediente' then ult.da else pr.referencia end is null) then null
                        when gt.tipo = 'ingrediente' then sum(fr.se_gasto * ult.da) else sum(fr.se_gasto * pr.referencia) end end as gasto,
           sum(pr.paso / 2 * (coalesce(fr.lugares_desde, 0) + coalesce(fr.lugares_hasta, 0)) * case gt.tipo when 'producto' then 1 when 'ingrediente' then ult.da else pr.referencia end) as lectura,
           coalesce(bool_or(fr.se_gasto < 0), false) as negativo, bool_or(coalesce(fr.compartido, false)) or (bool_or(fr.orden = 1) and bool_or(fr.orden = 2)) as compartido,
           coalesce(bool_or(fr.orden = 1), false) as de_aca, bool_or(pr.posterior) as posterior,
           jsonb_agg(jsonb_build_object('nombre', pr.nombre, 'motivo', coalesce(fr.motivo, 'sin_lugar_de_conteo')) order by pr.nombre) filter (where fr.se_gasto is null) as sin_numero,
           jsonb_agg(pr.id order by pr.nombre, pr.id) as productos
      from pr join gt on gt.g = pr.g left join fr on fr.producto_id = pr.id
      left join ult on ult.p = pr.id and ult.i = gt.i1 and gt.tipo = 'ingrediente' group by pr.g, gt.tipo),
  ot as materialized (       -- grupos que también usa una ficha de la otra área (la última publicada o un borrador): les importan las dos coberturas
    select distinct gn.g from public.inv_receta_lineas l join gn on gn.nodo = l.insumo_id join public.inv_receta_versiones rv on rv.id = l.version_id join public.inv_recetas rr on rr.id = rv.receta_id
     where (rr.area = 'barra') <> (p_area = 'barra') and (rv.location_id is null or rv.location_id = p_local)
       and (rv.estado = 'borrador' or (rv.estado = 'publicada' and not exists (select 1 from public.inv_receta_versiones z where z.receta_id = rv.receta_id and z.location_id is not distinct from rv.location_id and z.estado = 'publicada' and z.numero > rv.numero)))),
  bv (ver) as (              -- los borradores de hoy y las fichas publicadas que llevan adentro (UNION: un ciclo no la cuelga)
    select b.id from public.inv_receta_versiones b where b.estado = 'borrador' and (b.location_id is null or b.location_id = p_local)
    union
    select public._recetario_vigente(l.subreceta_id, p_local, public._recetario_hoy()) from bv join public.inv_receta_lineas l on l.version_id = bv.ver where l.subreceta_id is not null),
  bi as materialized (       -- sus ingredientes, con lo que tienen ligado hoy: también los que ninguna ficha vendida usa (no están en `w`)
    select q.insumo_id, x.destino, x.producto_id from (select distinct l.insumo_id from bv join public.inv_receta_lineas l on l.version_id = bv.ver where l.insumo_id is not null) q
      left join public.inv_insumo_producto x on x.location_id = p_local and x.insumo_id = q.insumo_id and x.vigente),
  gb as materialized (select distinct pr.g from bi join pr on pr.id = bi.producto_id where pr.g is not null),
  gr as materialized (
    select gt.*, v_sin_dias > 0 or coalesce(v_pct, 0) < 0.95 or ((re.compartido or ot.g is not null) and coalesce(v_otra, 0) < 0.95) as parcial, re.gasto, re.productos, re.compartido, re.sin_numero, re.posterior, te.v as vendido, te.k as cortesia, te.v + te.k as debio, coalesce(te.parte, false) as parte,
           greatest(re.lectura, 0.03 * (te.v + te.k)) as margen, re.gasto - te.v - te.k as dif,
           case gt.tipo when 'producto' then (select pr.referencia from pr where pr.id = gt.p1) when 'ingrediente' then (select ci.costo from ci where ci.i = gt.i1) else 1 end as costo,
           case when re.negativo then 'negativo' when te.v is null then 'falta_dato' when re.gasto is null then 'sin_dato'
                when abs(re.gasto - te.v - te.k) <= greatest(re.lectura, 0.03 * (te.v + te.k)) then 'medible' else 'mirar' end as estado
      from gt join re on re.g = gt.g left join te on te.g = gt.g left join ot on ot.g = gt.g where re.de_aca),
  nom as materialized (select gn.g, jsonb_agg(i.nombre order by i.nombre) as j from gn join public.inv_receta_insumos i on i.id = gn.nodo group by gn.g),
  cmp as materialized (select gr.* from gr where gr.dif is not null and gr.costo is not null),
  rp as materialized (       -- a dónde va cada colón de lo gastado en el área: suma justo el total de inv_consumo_real (los negativos y lo compartido no están en él)
    select q.clase, count(z.producto_id) as productos, coalesce(sum(z.colones) filter (where z.se_gasto > 0), 0) as crc, count(*) filter (where z.se_gasto > 0 and z.colones is null) as sin_costo
      from unnest(array['comparado', 'sin_comparar', 'sin_ficha', 'no_van', 'dos_areas']) q(clase)
      left join (select fr.producto_id, fr.se_gasto, fr.colones,
                        case when pr.g is null then case when pr.no_va then 'no_van' else 'sin_ficha' end when gr.compartido then 'dos_areas' when cmp.g is not null then 'comparado' else 'sin_comparar' end as clase
                   from fr join pr on pr.id = fr.producto_id left join gr on gr.g = pr.g left join cmp on cmp.g = pr.g where fr.orden = 1 and not coalesce(fr.compartido, false)) z on z.clase = q.clase
     group by q.clase)
  select r || jsonb_build_object(
    'teorico', jsonb_build_object(
      'rubro', v_rubro, 'cobertura', n->'coberturas'->v_rubro, 'parcial', v_sin_dias > 0 or coalesce(v_pct, 0) < 0.95, 'tope_parcial', 0.95,
      'dias_con_venta', n->'dias_con_venta', 'dias_sin_venta', v_sin_dias, 'cortesias_sin_detalle', n->'cortesias_sin_detalle', 'personal_en_pos', n->'personal_en_pos', 'personal_anotado', null,
      'borradores_sin_ligar', (select count(distinct bi.insumo_id) from bi where bi.destino is null),
      -- lo mismo de los dos lados: grupos de esta área con conteo, ficha y costo
      'comparados', (select jsonb_build_object('grupos', count(*), 'productos', coalesce(sum(cmp.np), 0), 'mirar', count(*) filter (where cmp.estado = 'mirar'),
                              'se_gasto_crc', round(sum(cmp.gasto * cmp.costo), 2), 'vendido_crc', round(sum(cmp.vendido * cmp.costo), 2), 'cortesia_crc', round(sum(cmp.cortesia * cmp.costo), 2),
                              'debio_crc', round(sum(cmp.debio * cmp.costo), 2), 'diferencia_crc', round(sum(cmp.dif * cmp.costo), 2),
                              -- por separado: tres problemas grandes de signo distinto pueden dar un total casi nulo
                              'de_mas_crc', round(coalesce(sum(cmp.dif * cmp.costo) filter (where cmp.dif > 0), 0), 2), 'de_menos_crc', round(coalesce(sum(cmp.dif * cmp.costo) filter (where cmp.dif < 0), 0), 2),
                              'parcial', coalesce(bool_or(cmp.parcial), false)) from cmp where not cmp.compartido),
      'compartidos', (select jsonb_build_object('grupos', count(*), 'diferencia_crc', round(sum(cmp.dif * cmp.costo), 2), 'parcial', coalesce(bool_or(cmp.parcial), false)) from cmp where cmp.compartido),
      'reparto', (select jsonb_object_agg(rp.clase, jsonb_build_object('productos', rp.productos, 'crc', round(rp.crc, 2), 'sin_costo', rp.sin_costo)) from rp),
      -- lo regalado con su plato, de todo el local, según el área de la ficha que se marcó
      'cortesias', (select jsonb_object_agg(q.rubro, jsonb_build_object('crc', z.crc, 'incompleto', z.falta)) from (values ('comida'), ('bebida')) q(rubro) cross join lateral (
                      select round(sum(us.k * ci.costo), 2) as crc, coalesce(bool_or(ci.costo is null and not exists (select 1 from public.inv_insumo_producto x where x.location_id = p_local and x.insumo_id = us.i and x.vigente and x.destino = 'no_se_compra')), false) as falta
                        from (select u.i, case rr.area when 'barra' then 'bebida' else 'comida' end as rubro, sum(u.k) as k from us u join public.inv_recetas rr on rr.id = u.r where u.k <> 0 group by 1, 2) us
                        left join ci on ci.i = us.i where us.rubro = q.rubro) z)),
    'grupos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', gr.g, 'tipo', gr.tipo, 'productos', gr.productos, 'ingredientes', (select nom.j from nom where nom.g = gr.g),
        'unidad', case gr.tipo when 'producto' then (select pr.unidad from pr where pr.id = gr.p1) when 'ingrediente' then (select i.unidad_base from public.inv_receta_insumos i where i.id = gr.i1) end,
        'estado', gr.estado, 'parte', gr.parte, 'compartido', gr.compartido, 'parcial', gr.parcial, 'en_borrador', exists (select 1 from gb where gb.g = gr.g),
        'se_gasto', round(gr.gasto, 4), 'vendido', round(gr.vendido, 4), 'cortesia', round(gr.cortesia, 4), 'debio', round(gr.debio, 4), 'diferencia', round(gr.dif, 4), 'margen', round(gr.margen, 4),
        'se_gasto_crc', round(gr.gasto * gr.costo, 2), 'debio_crc', round(gr.debio * gr.costo, 2), 'diferencia_crc', round(gr.dif * gr.costo, 2),
        'costo_posterior', gr.costo is null and gr.posterior, 'sin_numero', coalesce(gr.sin_numero, '[]'::jsonb),
        'esperado', (select round(fr.habia + fr.entro - gr.debio, 4) from fr where fr.producto_id = gr.p1 and gr.tipo = 'producto' and coalesce(fr.sin_regla, 0) = 0))
        order by abs(gr.dif * gr.costo) desc nulls last, gr.g) from gr), '[]'::jsonb),
    'no_van_en_recetas', coalesce((select jsonb_agg(pr.id order by pr.id) from pr where pr.no_va and pr.g is null), '[]'::jsonb),
    'detalle', case when p_producto is not null then (
      select jsonb_build_object('producto_id', p_producto, 'grupo', d.g,
        'conteos', coalesce((select jsonb_agg(jsonb_build_object('fecha', e.fecha_conteo, 'producto', p.nombre, 'lugar', lg.nombre, 'area', lg.area, 'cantidad', l.cantidad,
                                     'muy_distinto', coalesce(l.fuera_banda, false), 'confirmado', coalesce(l.fuera_confirmado, false), 'aprobado', e.aprobado_en is not null or e.origen = 'importado') order by e.fecha_conteo, p.nombre, lg.nombre)
                       from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id join public.inv_lugares lg on lg.id = e.lugar_id join public.inv_productos p on p.id = l.producto_id
                      where e.location_id = p_local and e.estado = 'vigente' and e.tipo <> 'prueba' and e.fecha_conteo in (v_a, v_b) and l.producto_id = any (v_ids)), '[]'::jsonb),
        'compras', coalesce((select jsonb_agg(jsonb_build_object('producto', p.nombre, 'tipo', m.tipo, 'factura', m.fecha, 'recibido', (m.recibido_en at time zone 'America/Costa_Rica')::date, 'cantidad', m.cantidad,
                                     'a_confirmar', m.estado = 'a_confirmar') order by coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha), p.nombre, m.id)
                       from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
                      where m.location_id = p_local and m.producto_id = any (v_ids) and m.estado in ('vigente', 'a_confirmar')
                        and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b), '[]'::jsonb),
        'vendido', coalesce((select jsonb_agg(jsonb_build_object('codigo', x.c, 'nombre', c.nombre, 'ficha_id', x.r, 'ficha', rr.nombre, 'uds', fi.uds, 'uds_cero', fi.uds_cero, 'vendido', round(x.v, 4), 'cortesia', round(x.k, 4), 'incompleta', not fi.completa,
                                     -- caso 13: la primera versión vale también para lo vendido antes de publicarla, y se dice
                                     'publicada', (select min((pv.vigente_desde at time zone 'America/Costa_Rica')::date) from public.inv_receta_versiones pv where pv.receta_id = x.r and pv.estado = 'publicada' having min((pv.vigente_desde at time zone 'America/Costa_Rica')::date) > v_a))
                                     order by x.v + x.k desc nulls last, x.c, x.r)
                       from (select uj.c, uj.r, sum(uj.v) as v, sum(uj.k) as k from uj where uj.g = d.g and uj.c is not null group by uj.c, uj.r) x
                       join jsonb_to_recordset(n->'codigos') c(codigo text, nombre text) on c.codigo = x.c
                       join jsonb_to_recordset(n->'fichas') fi(c text, r uuid, uds numeric, uds_cero numeric, completa boolean) on fi.c = x.c and fi.r = x.r join public.inv_recetas rr on rr.id = x.r), '[]'::jsonb),
        'sin_ligar', (select jsonb_build_object('codigos', count(*), 'uds', coalesce(sum(z.uds), 0), 'primeros', coalesce(jsonb_agg(jsonb_build_object('nombre', z.nombre, 'uds', z.uds) order by z.uds desc, z.codigo) filter (where z.f <= 5), '[]'::jsonb))
                        from (select c.*, row_number() over (order by c.uds desc, c.codigo) as f from jsonb_to_recordset(n->'codigos') c(codigo text, nombre text, rubro text, uds numeric, estado text)
                               where c.estado = 'sin_decidir' and c.rubro = v_rubro and c.uds > 0) z))
        from pr d where d.id = p_producto) end)
    into v_res;
  return v_res;
end $$;
comment on function public.inv_consumo_producto(text, text, date, date, uuid) is
  'Mig 322. Por producto y entre dos conteos: lo que se gastó (inv_consumo_real), lo que debió gastarse según lo vendido y las fichas, la diferencia en cantidad y en colones, el margen de medida y las dos coberturas. Con producto: de dónde sale. Solo lectura. Dueño, contador y manager de ese local.';

-- ── 4. Permisos ────────────────────────────────────────────────────────────────────────────────────────────────────
revoke all on function public._inv_teorico_nucleo(text, date, date) from public, anon, authenticated;
grant execute on function public._inv_teorico_nucleo(text, date, date) to service_role;
revoke all on function public.inv_consumo_teorico(text, date, date) from public, anon;
grant execute on function public.inv_consumo_teorico(text, date, date) to authenticated, service_role;
revoke all on function public.inv_consumo_producto(text, text, date, date, uuid) from public, anon;
grant execute on function public.inv_consumo_producto(text, text, date, date, uuid) to authenticated, service_role;

commit;
