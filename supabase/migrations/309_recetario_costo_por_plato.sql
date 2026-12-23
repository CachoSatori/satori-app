-- ╔═══════════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 309 · Recetario PR 9 — costo por plato (inv_receta_costos)                                          ║
-- ╚═══════════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: docs/specs/SPEC-recetario-consumo-por-producto.md §2.6, §3.3 (puntos 1 a 5), §3.4 a §3.7, §4 y §5 fila 9.
-- Tres funciones de SOLO LECTURA; y para cerrar una duda, una tabla chica y dos funciones que escriben SOLO ahí. No reemplaza
-- ninguna función ni toca otra tabla, y no guarda plata (RC-1).
--
--   _inv_costos_a_fecha(local, fecha, productos)  interna. El costo de referencia de un producto con lo comprado HASTA un
--     día: promedio de 90 días → última compra → costo a mano. Es la regla de `inv_costos` (222) con fecha, la misma que
--     `inv_consumo_real` (291/304) tiene escrita adentro. Ninguna de las dos se toca: la batería compara y cae si alguna
--     deja de dar igual. La usa también el PR 10.
--     `_inv_costo_referencia` (218) NO sirve para esto: es la ÚLTIMA compra de hoy (la guarda ×3), sin fecha ni promedio.
--
--   _recetario_dudas(local, versiones)  interna. Lo que quedó sin responder en una ficha publicada, y si ya se cerró. «No sé» no
--     entra en la versión: el jefe la manda en `dudas` de su revisión y se publica igual (D-RC-3), y esa línea falta sin que nada
--     lo diga. UNA DUDA NO SE ADIVINA, SE CIERRA: que una versión nueva traiga otra cosa no prueba que sea lo que faltaba. Así que:
--       · la duda sigue en todas las versiones siguientes de esa ficha en ese local, la guarde quien la guarde, hasta que el
--         dueño o el contador dicen «Ya se agregó» o «No lleva»;
--       · son dudas las de las revisiones publicadas de ese local, y las de otro local que quedaron en la receta base;
--       · una línea de Drive que quedó afuera (248) también, una por una, salvo que lo primero que se publicó haya sido la
--         revisión de un jefe: sobre el borrador, su pantalla (292) le hace contestar cada línea, y lo que no sabe queda como
--         duda suya. Cuentan solo las dudas que dejan UNA LÍNEA afuera: «rinde dudoso», «profundidad», alérgenos o una sub-receta
--         que entró vacía no (el rinde y los niveles tienen su propio motivo);
--       · la clave es la revisión + su posición + el texto (o la ficha + la línea + el texto de Drive): si el texto cambia es otra
--         duda, y la misma duda en una revisión nueva también;
--       · «Ya se agregó» vale desde la versión que había al decirlo: si esa versión se deshace, o se mira un día anterior, la duda
--         vuelve. «No lleva» vale para todas.
--
--   inv_receta_duda_cierres (tabla) · inv_receta_duda_cerrar · inv_receta_duda_reabrir  dueño y contador de ese local. Queda quién y
--     cuándo; reabrir no borra. Repetir no cambia nada, y el segundo de dos a la vez no pisa al primero: recibe lo que ya se dijo.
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
-- del jefe sin cerrar · una línea de Drive sin cargar, sin cerrar · una ficha donde NADA se costea (todo «a gusto») · no se
-- sabe cuántas porciones salen · preparaciones en círculo · más de 4 niveles. Un ingrediente que «no se compra» sí es ₡0.
--
-- Permisos (§3.5, §3.6): dueño y contador; manager solo de SU local (locales estrictos). Cualquier otro: 42501 antes de leer
-- nada. Sin grant a anon. El manager ve las dudas y no las cierra; de una línea de Drive ve el número, no el texto (como en
-- «Fichas»). No devuelve proveedor; de personas, solo el nombre de quien cerró una duda.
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
     or to_regprocedure('public._inv_vinculos_rol(text)') is null or to_regprocedure('public._inv_vinculo_llave(text,text,text)') is null
     or to_regprocedure('public._recetario_sin_truncate()') is null
     or to_regclass('public.inv_receta_pos') is null or to_regclass('public.inv_receta_propuestas') is null
     or to_regclass('public.inv_receta_importacion') is null then
    raise exception '309: falta la 292 o la 298 (versión que vale, vínculos): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_costo_base(numeric,numeric)') is null
     or to_regprocedure('public._fe_puede_local(text)') is null then
    raise exception '309: falta la 207 o la 222 (_fe_puede_local, _inv_costo_base): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_costos_a_fecha(text,date,uuid[])') is not null
     or to_regprocedure('public._recetario_dudas(text,uuid[])') is not null or to_regclass('public.inv_receta_duda_cierres') is not null
     or to_regprocedure('public.inv_receta_duda_cerrar(text,uuid,text,text)') is not null or to_regprocedure('public.inv_receta_duda_reabrir(text,uuid)') is not null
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

-- ── 2. Las dudas de una ficha publicada y quién las cerró ──────────────────────────────────────────────────────────
create table public.inv_receta_duda_cierres (
  id            uuid        primary key default gen_random_uuid(),
  location_id   text        not null references public.locations (id),
  receta_id     uuid        not null references public.inv_recetas (id),
  clave         text        not null check (length(clave) between 1 and 200),      -- la de _recetario_dudas
  texto         text        not null,                                              -- lo que decía la duda al cerrarla
  respuesta     text        not null check (respuesta in ('ya_se_agrego', 'no_lleva')),
  version_id    uuid        not null references public.inv_receta_versiones (id),  -- la que valía: «Ya se agregó» vale desde esa
  cerrada_por   uuid        not null references auth.users (id),
  cerrada_en    timestamptz not null default now(),
  reabierta_por uuid        references auth.users (id),
  reabierta_en  timestamptz,
  check ((reabierta_por is null) = (reabierta_en is null))
);
comment on table public.inv_receta_duda_cierres is
  'Mig 309. Quién cerró cada duda de una ficha publicada («Ya se agregó» o «No lleva») y quién la reabrió. Sin plata. Se escribe solo con inv_receta_duda_cerrar e inv_receta_duda_reabrir.';
create unique index inv_receta_duda_cierres_viva_uq on public.inv_receta_duda_cierres (location_id, clave) where reabierta_en is null;
create function public._recetario_duda_cierre_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' or old.reabierta_en is not null or new.reabierta_en is null
     or (to_jsonb(new) - 'reabierta_por' - 'reabierta_en') is distinct from (to_jsonb(old) - 'reabierta_por' - 'reabierta_en') then
    raise exception 'inv_receta_duda_cierres: lo que se contestó no se borra ni se cambia (solo se reabre, una vez)' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger trg_inv_receta_duda_cierres_candado before update or delete on public.inv_receta_duda_cierres
  for each row execute function public._recetario_duda_cierre_candado();
create trigger trg_inv_receta_duda_cierres_sin_truncate before truncate on public.inv_receta_duda_cierres
  for each statement execute function public._recetario_sin_truncate();
alter table public.inv_receta_duda_cierres enable row level security;      -- sin políticas ni grants: solo por función
revoke all on table public.inv_receta_duda_cierres from public, anon, authenticated;
grant all on table public.inv_receta_duda_cierres to service_role;

-- Una fila por duda de cada versión pedida (una por ficha). `cierre` = el cierre que vale para ESA versión; null = sigue abierta.
create function public._recetario_dudas(p_local text, p_versiones uuid[])
returns table (receta_id uuid, clave text, tipo text, texto text, linea int, cierre uuid, respuesta text, cerrada_por uuid, cerrada_en timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with w as materialized (
    select v.id, v.receta_id, v.publicado_en, v.numero from public.inv_receta_versiones v where v.id = any (p_versiones)
  ), rev as materialized (   -- versiones que escribió una revisión («sin cambios» no: esa ya estaba)
    select distinct x->>'version' as version from public.inv_receta_lotes t
     cross join lateral jsonb_array_elements(case when jsonb_typeof(t.filas) = 'array' then t.filas else '[]'::jsonb end) x
     where x ? 'propuesta' and x->>'resultado' = 'publicada'
  ), d as (
    -- «No sé» del jefe: de las revisiones publicadas en esta versión o en una anterior
    select w.receta_id, 'jefe:' || p.id || ':' || e.n || ':' || md5(e.x->>'texto') as clave, 'duda_del_jefe' as tipo, e.x->>'texto' as texto, null::int as linea
      from w join public.inv_receta_propuestas p on p.receta_id = w.receta_id and p.estado = 'publicada'
      join public.inv_receta_versiones o on o.id = p.version_publicada
       and (p.location_id = p_local or o.location_id is null) and (o.publicado_en, o.numero) <= (w.publicado_en, w.numero)
     cross join lateral jsonb_array_elements(coalesce(p.contenido->'dudas', '[]'::jsonb)) with ordinality e(x, n)
     where coalesce(e.x->>'texto', '') <> ''
    union all
    -- líneas de Drive que quedaron afuera: las que el lector o la base no dejaron entrar al borrador
    select w.receta_id, 'drive:' || i.receta_id || ':' || l.linea || ':' || md5(coalesce(f.texto, '')), 'linea_sin_cargar', coalesce(f.texto, 'sin texto'), l.linea + 1
      from w join public.inv_receta_importacion i on i.receta_id = w.receta_id
     cross join lateral (select distinct (x->>'linea')::int as linea from jsonb_array_elements(i.dudas) x
                          where x->>'linea' is not null and not (x->>'tipo' = 'subreceta_sin_ficha' and coalesce(x->>'detalle', '') not like 'base:%')) l
      left join lateral (select left(coalesce(nullif(btrim(y->>'texto'), ''), y->>'insumo'), 200) as texto
                           from jsonb_array_elements(case when jsonb_typeof(i.fuente->'lineas') = 'array' then i.fuente->'lineas' else '[]'::jsonb end) y
                          where y->>'orden' = l.linea::text limit 1) f on true
     -- salvo que lo primero que se publicó lo haya escrito la revisión de un jefe: ahí las vio y contestó una por una
     where not exists (select 1 from rev where rev.version = (
             select o.id::text from public.inv_receta_versiones o
              where o.receta_id = w.receta_id and o.estado = 'publicada' and (o.location_id is null or o.location_id = p_local)
                and not exists (select 1 from public.inv_receta_retiros t where t.version_id = o.id and t.motivo = 'deshacer' and t.anulado_en is null)
              order by o.publicado_en, o.numero limit 1))
  )
  select d.receta_id, d.clave, d.tipo, d.texto, d.linea, c.id, c.respuesta, c.cerrada_por, c.cerrada_en
    from d join w on w.receta_id = d.receta_id
    left join (public.inv_receta_duda_cierres c join public.inv_receta_versiones cv on cv.id = c.version_id)
      on c.location_id = p_local and c.clave = d.clave and c.reabierta_en is null
     and (c.respuesta = 'no_lleva' or ((cv.publicado_en, cv.numero) <= (w.publicado_en, w.numero)
          and not exists (select 1 from public.inv_receta_retiros r where r.version_id = c.version_id and r.motivo = 'deshacer' and r.anulado_en is null)))
$$;
comment on function public._recetario_dudas(text, uuid[]) is
  'Mig 309. Las dudas de cada ficha publicada («No sé» del jefe y líneas de Drive sin cargar), también las heredadas de versiones anteriores, con el cierre que vale. Interna: no mira permisos.';

-- Cierra una duda abierta. → { resultado: cerrada | ya_estaba | ya_contestada, cierre, respuesta, por, en }
create function public.inv_receta_duda_cerrar(p_local text, p_receta uuid, p_clave text, p_respuesta text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_ver uuid; d record; c public.inv_receta_duda_cierres; v_res text;
begin
  if public._inv_vinculos_rol(p_local) not in ('owner', 'contador') then
    raise exception 'Las dudas de una ficha las cierran el dueño y el contador' using errcode = '42501';
  end if;
  if p_receta is null or p_clave is null or p_respuesta is null or p_respuesta not in ('ya_se_agrego', 'no_lleva') then
    raise exception 'falta qué duda o qué se contesta' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(public._inv_vinculo_llave(p_local, 'duda', p_clave));      -- dos a la vez: el segundo espera
  v_ver := public._recetario_vigente(p_receta, p_local, public._recetario_hoy());
  select * into d from public._recetario_dudas(p_local, array[v_ver]) x where x.clave = p_clave;
  if not found then
    raise exception 'esa duda ya no está en la ficha: volvé a abrir el detalle' using errcode = '22023';
  end if;
  if d.cierre is not null then      -- ya la contestaron: no se pisa
    v_res := case when d.respuesta = p_respuesta then 'ya_estaba' else 'ya_contestada' end;
    select * into c from public.inv_receta_duda_cierres x where x.id = d.cierre;
  else
    -- un «Ya se agregó» de una versión que después se deshizo ya no vale: queda en el historial y se contesta de nuevo
    update public.inv_receta_duda_cierres set reabierta_por = auth.uid(), reabierta_en = now()
     where location_id = p_local and clave = p_clave and reabierta_en is null;
    insert into public.inv_receta_duda_cierres (location_id, receta_id, clave, texto, respuesta, version_id, cerrada_por)
    values (p_local, p_receta, p_clave, d.texto, p_respuesta, v_ver, auth.uid()) returning * into c;
    v_res := 'cerrada';
  end if;
  return jsonb_build_object('resultado', v_res, 'cierre', c.id, 'respuesta', c.respuesta, 'en', (c.cerrada_en at time zone 'America/Costa_Rica')::date,
                            'por', (select pf.full_name from public.profiles pf where pf.id = c.cerrada_por));
end $$;
comment on function public.inv_receta_duda_cerrar(text, uuid, text, text) is
  'Mig 309. El dueño o el contador de ese local contesta una duda de una ficha: ya_se_agrego | no_lleva. Repetir no cambia nada; si otro ya contestó, devuelve lo que dijo.';

-- Reabre un cierre puntual (no «la duda»): un toque atrasado no reabre lo que otro volvió a cerrar. → { resultado: reabierta | ya_estaba }
create function public.inv_receta_duda_reabrir(p_local text, p_cierre uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_clave text;
begin
  if public._inv_vinculos_rol(p_local) not in ('owner', 'contador') then
    raise exception 'Las dudas de una ficha las reabren el dueño y el contador' using errcode = '42501';
  end if;
  select c.clave into v_clave from public.inv_receta_duda_cierres c where c.id = p_cierre and c.location_id = p_local;
  if not found then
    raise exception 'No existe esa respuesta en este local' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(public._inv_vinculo_llave(p_local, 'duda', v_clave));
  update public.inv_receta_duda_cierres set reabierta_por = auth.uid(), reabierta_en = now() where id = p_cierre and reabierta_en is null;
  return jsonb_build_object('resultado', case when found then 'reabierta' else 'ya_estaba' end);
end $$;
comment on function public.inv_receta_duda_reabrir(text, uuid) is
  'Mig 309. El dueño o el contador de ese local reabre una duda cerrada. No borra: queda quién la cerró y quién la reabrió.';

-- ── 3. Costo por plato ─────────────────────────────────────────────────────────────────────────────────────────────
create function public.inv_receta_costos(p_local text, p_fecha date default null, p_receta uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp set jit = off as $$
declare
  v_hoy date := public._recetario_hoy();
  v_f date := coalesce(p_fecha, public._recetario_hoy());
  v_antes date;
  v_prods uuid[];
  v_rol text;
  v_res jsonb;
begin
  if not coalesce(public._fe_puede_local(p_local), false) then
    raise exception 'Solo el dueño, el contador y el manager de ese local ven el costo de los platos' using errcode = '42501';
  end if;
  v_rol := public._inv_vinculos_rol(p_local);        -- cuenta activa y locales estrictos (D-G28-3)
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
  quedo as materialized (    -- lo que una ficha publicada tiene sin decir, aunque todas sus líneas tengan costo
    select d.receta_id, d.tipo, case when d.linea is null then d.texto when v_rol = 'manager' then 'línea ' || d.linea else 'línea ' || d.linea || ': «' || d.texto || '»' end as detalle, d.clave
      from public._recetario_dudas(p_local, (select array_agg(fic.ver) from fic where fic.ver is not null)) d where d.cierre is null
    union all
    select f.id, 'nada_se_costea', null, null from fic f where f.ver is not null and not exists (select 1 from lin where lin.receta_id = f.id and lin.base is not null)),
  falta as materialized (    -- lo que falta en cada ficha y en todo lo que lleva
    select f.id as raiz, 'sin_publicar'::text as tipo, f.id as id, null::uuid as insumo_id, null::text as detalle, null::text as clave from fic f where f.ver is null
    union
    select e.raiz, q.tipo, q.receta_id, null, q.detalle, q.clave from exp e join quedo q on q.receta_id = e.receta_id where e.corte is null
    union
    select e.raiz, l.falta_sub, l.subreceta_id, null, null, null from exp e join lin l on l.receta_id = e.receta_id
     where e.corte is null and l.falta_sub is not null
    union
    select e.raiz, e.corte, e.receta_id, null, null, null from exp e where e.corte is not null
    union
    select u.raiz, 'ingrediente_sin_producto', u.insumo_id, u.insumo_id, null, null from usa u where not exists (select 1 from ic where ic.insumo_id = u.insumo_id)
    union
    select u.raiz, ip.falta, ip.producto_id, u.insumo_id, null, null from usa u join ip on ip.insumo_id = u.insumo_id where ip.falta is not null),
  fj as materialized (
    select x.raiz,
           jsonb_agg(jsonb_build_object('tipo', x.tipo, 'id', x.id, 'nombre', coalesce(r.nombre, p.nombre, i.nombre), 'ingrediente', i.nombre, 'detalle', x.detalle, 'clave', x.clave)
                     order by x.tipo, coalesce(r.nombre, p.nombre, i.nombre), x.id, x.detalle, x.clave) as j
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
    'cierra_dudas', v_rol in ('owner', 'contador'),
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
        'cerradas', (select coalesce(jsonb_agg(jsonb_build_object('cierre', d.cierre, 'tipo', d.tipo, 'respuesta', d.respuesta, 'en', (d.cerrada_en at time zone 'America/Costa_Rica')::date, 'por', pf.full_name,
            'detalle', case when d.linea is null then d.texto when v_rol = 'manager' then 'línea ' || d.linea else 'línea ' || d.linea || ': «' || d.texto || '»' end) order by d.cerrada_en, d.clave), '[]'::jsonb)
          from public._recetario_dudas(p_local, array[f.ver]) d left join public.profiles pf on pf.id = d.cerrada_por where d.cierre is not null),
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
revoke all on function public._recetario_dudas(text, uuid[]) from public, anon, authenticated;
grant execute on function public._recetario_dudas(text, uuid[]) to service_role;
revoke all on function public._recetario_duda_cierre_candado() from public, anon, authenticated;
revoke all on function public.inv_receta_duda_cerrar(text, uuid, text, text) from public, anon;
grant execute on function public.inv_receta_duda_cerrar(text, uuid, text, text) to authenticated, service_role;
revoke all on function public.inv_receta_duda_reabrir(text, uuid) from public, anon;
grant execute on function public.inv_receta_duda_reabrir(text, uuid) to authenticated, service_role;
revoke all on function public.inv_receta_costos(text, date, uuid) from public, anon;
grant execute on function public.inv_receta_costos(text, date, uuid) to authenticated, service_role;

commit;
