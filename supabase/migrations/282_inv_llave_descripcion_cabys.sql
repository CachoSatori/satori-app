-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 282 · Llave de la línea de FE: si el código comercial es el CABYS, va por descripción ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-282). Vía: merge → Branching.
--
-- Problema: la regla «línea de FE → artículo» (inv_linea_producto, 208) se aprende por (local, proveedor, llave) y la
-- llave con código comercial es «c|código|unidad». Algunos proveedores mandan como código comercial el MISMO número del
-- CABYS en todas sus líneas: todas comparten llave y caen en UN artículo (en prod, un distribuidor de vinos: 71 líneas
-- de 14 vinos distintos en un solo «surtido»). Decisión del dueño (18-dic): separar por descripción.
--
-- QUÉ HACE
--   1. _inv_norm_llave(texto): la descripción para la llave = _inv_norm (minúsculas, sin acentos, espacios simples) y
--      además sin «lote <código>» (el código con forma de código: «:»/«#», letra+número o número+1–2 letras que no son
--      una unidad —kg, g, gr, ml, l, lt, cl, oz, lb, ud, un—; «lote 6 latas» y «lote 6kg» quedan), «vence/vto/fv/exp … fecha» ni fechas con forma de fecha real (d/m/aaaa con año 19xx/20xx, o
--      dd/mm/aa con ceros; también con «-» y «.»; aaaa-mm-dd). «Caja 12/6/24» o «1-3/16» no son fechas. Gemela exacta en TS: `normalizarLlave` (src/shared/fe/sugerencias.ts), con prueba de contrato.
--   2. _inv_llave (208) se reemplaza (guarda md5, R13), MISMA firma: si el código comercial está vacío O es igual al
--      CABYS de la línea, la llave es «d|cabys|descripción|unidad» (la de siempre para «sin código», ahora con la
--      descripción de 1). Con otro código, igual que antes («c|código|unidad»). Todas las funciones que la llaman
--      (inv_compras_sincronizar, inv_cola, inv_linea_resolver, fe_conciliacion, fe_gastos_por_cuenta, inv_lote_aceptar,
--      y también _fe_gemelas y el cruce de líneas de _fe_notas, que comparan llaves de líneas: medido en prod, sin
--      cambio en sus resultados) la siguen sin cambio de código. Ninguna tabla guarda llaves calculadas fuera de las dos tablas de reglas.
--   3. Las reglas vigentes que hoy apuntan a una llave CABYS («c|<cabys>|unidad» con código = CABYS), en
--      inv_linea_producto y en fe_linea_cuenta, se pasan a la llave nueva SIN perder ningún mapeo: por cada descripción
--      de las líneas que esa regla resolvía (mismo local, proveedor y llave vieja) nace una regla igual (mismo artículo y
--      factor, o misma cuenta; creada por quien creó la vieja) con la llave por descripción, y la vieja queda reemplazada
--      (registro, no edición, como inv_linea_resolver). Si ya hay OTRA regla vigente con esa llave: si va al mismo destino
--      (artículo y factor, o cuenta) se deja («ya_habia»); si va a otro, la migración FRENA. Las líneas de esa regla cuyo
--      código NO es su CABYS (mismo código, otro CABYS) siguen con la llave vieja: la regla vieja se QUEDA vigente para
--      ellas («se_queda»).
--      Cada paso queda en inv_llave_282 (para la vuelta atrás exacta). Las compras de esas líneas mantienen artículo,
--      factor y costo: en la próxima sincronización la compra vieja queda «reemplazado · regla_nueva» y nace la igual con
--      la regla nueva (el mecanismo de siempre de un cambio de regla; ninguna fila de inv_movimientos se edita aquí).
--   4. Las líneas NUEVAS de esos proveedores con una descripción que no estaba generan su propia llave y aparecen en
--      «sin asociar» para que una persona elija el artículo: nada se liga solo. (En el cliente, la sugerencia «mismo
--      código, otra unidad» ya no corre cuando el código es el CABYS: ese código no identifica un producto.)
-- NO toca: _inv_norm ni detalle_norm, las reglas con otro código (su llave no cambia), las de «sin código» (la guarda
-- frena si alguna vigente cambiara de llave), inv_movimientos, inv_factor_compra (la guarda frena si alguna regla que se
-- pasa tiene un «factor solo para esta compra» vigente), costos a mano, sagrados, cash_movements (I5). Sin pg_net.
-- Guarda (R13): _inv_llave es la de la 208 (md5); 279 en el ledger y 282 no; los objetos nuevos no existen.
-- Vuelta atrás: scripts/sql/282_rollback.sql. Pruebas: scripts/sql/282_pruebas.py (+ 282_pruebas.sql). PASE-282.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda282$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '282') then
    raise exception '282: la 282 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '279') then
    raise exception '282: falta la 279 en el ledger: se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = to_regprocedure('public._inv_llave(text,text,text,text)')) is distinct from '847949438b92561cd3292e7e1f3f4151' then
    raise exception '282: public._inv_llave no es la de la 208 (md5 distinto): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_norm(text)') is null or to_regprocedure('public._inv_unidad(text,text)') is null
     or to_regclass('public.inv_linea_producto') is null or to_regclass('public.fe_linea_cuenta') is null
     or to_regclass('public.inv_factor_compra') is null or to_regclass('public.fe_comprobantes_pl') is null then
    raise exception '282: falta algo de la 208/242: se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_norm_llave(text)') is not null or to_regclass('public.inv_llave_282') is not null then
    raise exception '282: ya existen objetos de la 282: se para sin tocar nada';
  end if;
end
$guarda282$;

-- Nadie crea ni cambia reglas mientras se pasan (el resolver y la sincronización esperan)
lock table public.inv_linea_producto, public.fe_linea_cuenta in share row exclusive mode;

-- ── 1. Descripción para la llave ──────────────────────────────────────────────────────────────────────────────────
-- Mismas expresiones, en el mismo orden, que `normalizarLlave` (TS). Lookbehind/lookahead con clases ASCII explícitas
-- (no \m/\M) para que Postgres y JS vean igual los bordes de palabra.
create function public._inv_norm_llave(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $function$
  select nullif(btrim(regexp_replace(
           regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
             coalesce(public._inv_norm(p), ''),
             '(?<![a-z0-9])lote?(?![a-z])\.?\s*(?:[:#]\s*[a-z0-9-]*[0-9][a-z0-9-]*|[a-z]+-?[0-9][a-z0-9-]*|[0-9]+-?(?!(?:kg|gr|g|ml|lt|l|cl|oz|lb|ud|un)(?![a-z0-9]))[a-z]{1,2}[0-9]*(?![a-z0-9]))', ' ', 'g'),
             '(?<![a-z0-9])(vence|venc|vto|vcto|fv|exp|caduca)(?![a-z0-9])\.?\s*:?\s*[0-9]{1,4}([/.-][0-9]{1,4}){1,2}(?![0-9])', ' ', 'g'),
             '(?<![0-9])(?:(0?[1-9]|[12][0-9]|3[01])/(0?[1-9]|1[0-2])/(19|20)[0-9]{2}|(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])/[0-9]{2})(?![0-9])', ' ', 'g'),
             '(?<![0-9])(?:(0?[1-9]|[12][0-9]|3[01])-(0?[1-9]|1[0-2])-(19|20)[0-9]{2}|(0[1-9]|[12][0-9]|3[01])-(0[1-9]|1[0-2])-[0-9]{2})(?![0-9])', ' ', 'g'),
             '(?<![0-9])(?:(0?[1-9]|[12][0-9]|3[01])\.(0?[1-9]|1[0-2])\.(19|20)[0-9]{2}|(0[1-9]|[12][0-9]|3[01])\.(0[1-9]|1[0-2])\.[0-9]{2})(?![0-9])', ' ', 'g'),
             '(?<![0-9])(19|20)[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])(?![0-9])', ' ', 'g'),
           '\s+', ' ', 'g')), '');
$function$;
revoke all on function public._inv_norm_llave(text) from public, anon;
grant execute on function public._inv_norm_llave(text) to authenticated;
comment on function public._inv_norm_llave(text) is
  'Mig 282. Descripción para la llave de la línea de FE: _inv_norm sin lote, vencimiento ni fechas sueltas. Gemela: normalizarLlave (TS).';

-- Antes de cambiar la llave: ninguna regla vigente de «sin código» puede cambiar de llave (si cambiara, se perdería)
do $sincod282$
declare v_n int;
begin
  select count(*) into v_n from (
    select r.llave, r.cabys, r.detalle_norm, r.unidad from public.inv_linea_producto r
     where r.vigente and r.codigo_comercial is null
    union all
    select r.llave, r.cabys, r.detalle_norm, r.unidad from public.fe_linea_cuenta r
     where r.vigente and r.codigo_comercial is null
  ) x
  where x.llave = 'd|' || coalesce(x.cabys, '-') || '|' || coalesce(x.detalle_norm, '-') || '|' || x.unidad
    and x.llave is distinct from 'd|' || coalesce(x.cabys, '-') || '|' || coalesce(public._inv_norm_llave(x.detalle_norm), '-') || '|' || x.unidad;
  if v_n > 0 then
    raise exception '282: % regla(s) vigente(s) sin código cambiarían de llave (lote/fecha en la descripción): se para sin tocar nada', v_n;
  end if;
end
$sincod282$;

-- ── 2. La llave ───────────────────────────────────────────────────────────────────────────────────────────────────
-- 282: con código comercial vacío o IGUAL al CABYS, por descripción («d|cabys|descripción|unidad»); si no, por código
create or replace function public._inv_llave(p_codigo text, p_cabys text, p_detalle text, p_unidad text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $function$
  select case when nullif(btrim(coalesce(p_codigo, '')), '') is not null
                   and btrim(p_codigo) is distinct from nullif(btrim(coalesce(p_cabys, '')), '')
              then 'c|' || btrim(p_codigo) || '|' || coalesce(p_unidad, 's/u')
              else 'd|' || coalesce(nullif(btrim(coalesce(p_cabys, '')), ''), '-') || '|' || coalesce(public._inv_norm_llave(p_detalle), '-')
                   || '|' || coalesce(p_unidad, 's/u') end;
$function$;
revoke all on function public._inv_llave(text, text, text, text) from public, anon;
grant execute on function public._inv_llave(text, text, text, text) to authenticated;
comment on function public._inv_llave(text, text, text, text) is
  'Mig 208 + 282. Llave de la línea de FE: «c|código|unidad»; sin código o con código = CABYS, «d|cabys|descripción (_inv_norm_llave)|unidad». Gemela: llave (TS).';

-- ── 3. Bitácora del pase de reglas ────────────────────────────────────────────────────────────────────────────────
create table public.inv_llave_282 (
  id          bigint generated always as identity primary key,
  tabla       text        not null check (tabla in ('inv_linea_producto', 'fe_linea_cuenta')),
  regla_vieja uuid        not null,
  llave_vieja text        not null,
  regla_nueva uuid,
  llave_nueva text,
  resultado   text        not null check (resultado in ('nueva', 'ya_habia', 'se_queda', 'sin_lineas')),
  lineas      integer     not null default 0,
  en          timestamptz not null default now()
);
alter table public.inv_llave_282 enable row level security;
revoke all on public.inv_llave_282 from public, anon, authenticated;
comment on table public.inv_llave_282 is
  'Mig 282. Bitácora del pase de las reglas con llave CABYS («c|<cabys>|unidad») a una regla por descripción. Solo la escribe la 282; la lee su vuelta atrás.';

-- ── 4. Pasar las reglas vigentes con llave CABYS ──────────────────────────────────────────────────────────────────
do $pase282$
declare
  r     record;
  k     record;
  v_id  uuid;
  v_hay int;
  v_queda boolean;
  v_otra record;
begin
  for r in
    select 'inv_linea_producto'::text as tabla, x.id, x.location_id, x.proveedor, x.llave, x.codigo_comercial, x.cabys,
           x.unidad, x.producto_id, x.factor, null::text as cuenta_pl, x.creado_por, x.creado_rol
      from public.inv_linea_producto x
     where x.vigente and nullif(btrim(coalesce(x.codigo_comercial, '')), '') is not null
       and btrim(x.codigo_comercial) = btrim(coalesce(x.cabys, ''))
       and x.llave = 'c|' || btrim(x.codigo_comercial) || '|' || x.unidad
    union all
    select 'fe_linea_cuenta', x.id, x.location_id, x.proveedor, x.llave, x.codigo_comercial, x.cabys,
           x.unidad, null::uuid, null::numeric, x.cuenta_pl, x.creado_por, x.creado_rol
      from public.fe_linea_cuenta x
     where x.vigente and nullif(btrim(coalesce(x.codigo_comercial, '')), '') is not null
       and btrim(x.codigo_comercial) = btrim(coalesce(x.cabys, ''))
       and x.llave = 'c|' || btrim(x.codigo_comercial) || '|' || x.unidad
    order by 1, 2
  loop
    if r.tabla = 'inv_linea_producto'
       and exists (select 1 from public.inv_factor_compra f where f.vigente and f.regla_id = r.id) then
      raise exception '282: la regla % tiene un «factor solo para esta compra» vigente: se para sin tocar nada', r.id;
    end if;
    v_hay := 0;
    v_queda := false;
    -- las líneas que esa regla resolvía: mismo proveedor, mismo local (el de la FE o el de su clasificación) y la
    -- llave VIEJA (fórmula de la 208), agrupadas por la llave NUEVA
    for k in
      select public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave,
             min(public._inv_norm(l.detalle)) as detalle_norm, count(*)::int as n
        from public.fe_comprobantes c
        join public.fe_lineas l on l.comprobante_id = c.id
        left join public.fe_comprobantes_pl pl on pl.id = c.id
       where c.emisor_cedula = r.proveedor
         and r.location_id in (c.location_id, pl.location_id)
         and nullif(btrim(coalesce(l.codigo_comercial, '')), '') is not null
         and 'c|' || btrim(l.codigo_comercial) || '|' || public._inv_unidad(l.unidad, l.unidad_comercial) = r.llave
       group by 1
       order by 1
    loop
      v_hay := v_hay + k.n;
      -- mismo código con OTRO CABYS: esas líneas siguen con la llave vieja → la regla vieja se queda
      if k.llave = r.llave then
        v_queda := true;
        insert into public.inv_llave_282 (tabla, regla_vieja, llave_vieja, regla_nueva, llave_nueva, resultado, lineas)
        values (r.tabla, r.id, r.llave, null, k.llave, 'se_queda', k.n);
        continue;
      end if;
      -- otra regla vigente con la llave nueva: mismo destino → se deja; otro destino → frena
      select x.producto_id, x.factor, null::text as cuenta_pl into v_otra from public.inv_linea_producto x
       where x.vigente and x.location_id = r.location_id and x.proveedor = r.proveedor and x.llave = k.llave and x.id <> r.id;
      if not found then
        select null::uuid as producto_id, null::numeric as factor, x.cuenta_pl into v_otra from public.fe_linea_cuenta x
         where x.vigente and x.location_id = r.location_id and x.proveedor = r.proveedor and x.llave = k.llave and x.id <> r.id;
      end if;
      if found then
        if v_otra.producto_id is not distinct from r.producto_id and v_otra.factor is not distinct from r.factor
           and v_otra.cuenta_pl is not distinct from r.cuenta_pl then
          insert into public.inv_llave_282 (tabla, regla_vieja, llave_vieja, regla_nueva, llave_nueva, resultado, lineas)
          values (r.tabla, r.id, r.llave, null, k.llave, 'ya_habia', k.n);
          continue;
        end if;
        raise exception '282: la llave % (proveedor %) ya tiene otra regla vigente con otro destino que la regla %: se para sin tocar nada',
          k.llave, r.proveedor, r.id;
      end if;
      if r.tabla = 'inv_linea_producto' then
        insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad,
                                               producto_id, factor, creado_por, creado_rol)
        values (r.location_id, r.proveedor, k.llave, r.codigo_comercial, r.cabys, k.detalle_norm, r.unidad,
                r.producto_id, r.factor, r.creado_por, r.creado_rol)
        returning id into v_id;
      else
        insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad,
                                            cuenta_pl, creado_por, creado_rol)
        values (r.location_id, r.proveedor, k.llave, r.codigo_comercial, r.cabys, k.detalle_norm, r.unidad,
                r.cuenta_pl, r.creado_por, r.creado_rol)
        returning id into v_id;
      end if;
      insert into public.inv_llave_282 (tabla, regla_vieja, llave_vieja, regla_nueva, llave_nueva, resultado, lineas)
      values (r.tabla, r.id, r.llave, v_id, k.llave, 'nueva', k.n);
    end loop;
    if v_hay = 0 then
      insert into public.inv_llave_282 (tabla, regla_vieja, llave_vieja, resultado) values (r.tabla, r.id, r.llave, 'sin_lineas');
    end if;
    -- la vieja ya no resuelve ninguna línea (salvo «se_queda»): queda reemplazada (registro)
    if not v_queda then
      if r.tabla = 'inv_linea_producto' then
        update public.inv_linea_producto x set vigente = false, reemplazado_en = now() where x.id = r.id and x.vigente;
      else
        update public.fe_linea_cuenta x set vigente = false, reemplazado_en = now() where x.id = r.id and x.vigente;
      end if;
    end if;
  end loop;
end
$pase282$;

commit;
