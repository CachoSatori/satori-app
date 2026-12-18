-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 280 · Recetario: «Recetas · lo que falta» (encuesta al jefe del área en Satori Conteo) ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Caso (18-dic): el importador R3 (246/248) dejó cada ficha «por completar» con sus dudas en inv_receta_importacion
-- (sub-receta sin ficha, insumo fuera del glosario, unidad desconocida o incompatible, cantidad inválida, rinde dudoso,
-- combo que apunta a un plato, sin ingredientes). Ninguna ficha está «Completa»: nada se publica y no hay costo por plato.
-- Las planillas de «lo que falta» no se completan. Decisión del dueño (18-dic): armar lo que le falta a cada ficha como
-- una ENCUESTA de una pregunta por pantalla para el jefe de cada área, ordenada por la venta que destraba, con el mismo
-- estilo que la encuesta de ubicación de la 269 (aparato con código, jefe por la casilla de inv_jefes_area, saltar, volver).
--
-- Las respuestas NO aplican nada: quedan para el owner; aplicarlas a las fichas es otro paso, con firma.
--
-- Esquema (RLS prendida, sin políticas ni grants: todo por funciones; ninguna columna de plata):
--   · inv_receta_preguntas: una fila = una duda concreta de una ficha (receta + clave). Tipo de pregunta, texto,
--     contexto (lo que dice la ficha), opciones, respuestas admitidas, familia de unidad exigida, área del jefe
--     (barra | cocina; sushi la contesta cocina), estado pendiente | salteada | respondida | anulada (la duda ya no está).
--   · inv_receta_respuestas: SOLO INSERCIÓN (disparador). Quién (empleado jefe), aparato, cuándo (servidor), valor.
--     id_cliente único: el mismo envío dos veces (reintento sin señal, doble toque) no duplica. Corregir con «Volver» =
--     una fila nueva que dice a cuál reemplaza; la pregunta apunta a la última.
--   · inv_receta_pregunta_prioridad (local, receta): la parte de la venta neta de los últimos 30 días del PoS que hace
--     cada ficha (fracción 0–1, nunca montos). La calcula el cliente del owner con la similitud de nombres de
--     src/shared/fe/sugerencias.ts y la guarda entera con recetario_preguntas_prioridad. Solo ORDENA: no liga nada.
--   · inv_receta_encuesta_config (local): el interruptor del owner. Sin fila o apagado = el aparato no ve la encuesta.
-- Funciones:
--   · Aparato (anon y authenticated; la credencial es la llave, como la 269): recetario_encuesta(credencial, área),
--     recetario_encuesta_responder(...), recetario_encuesta_saltar(...). Responde SOLO un jefe vigente del área en el
--     local del aparato. Devuelve nombres, textos, unidades, glosario (id, nombre, unidad base) y porcentajes de venta.
--     Nunca costos, precios ni montos.
--   · Owner (authenticated; el resto 42501): recetario_preguntas_generar() (repetible, sin duplicar),
--     recetario_preguntas_prioridad(local, items), recetario_encuesta_activar(local, activa),
--     recetario_encuesta_respuestas(local).
-- Prioridad: la de un plato es su parte de la venta; una sub-receta hereda la suma de la de los platos que la usan
-- (directo o a través de otras, hasta 6 niveles; cada plato cuenta una vez). «Destraba X %» de un área = suma de la parte
-- de los platos que todavía tienen alguna pregunta abierta de esa área en ellos o en sus sub-recetas.
--
-- No toca: inv_recetas, inv_receta_versiones, inv_receta_lineas, inv_receta_insumos, inv_receta_importacion (solo lee),
-- importador 248, conteos, PoS, cash_movements (I5) ni sagrados. No reemplaza ninguna función. Sin pg_net.
-- Vuelta atrás: scripts/sql/280_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/280_pruebas.sql (+ .py).

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda280$
begin
  if to_regclass('public.inv_receta_importacion') is null or to_regclass('public.inv_recetas') is null
     or to_regclass('public.inv_receta_insumos') is null or to_regclass('public.inv_receta_lineas') is null
     or to_regprocedure('public._recetario_unidad(text)') is null or to_regprocedure('public._recetario_solo_inserta()') is null then
    raise exception '280: falta la 246/248 (recetario): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_aparato(text)') is null or to_regprocedure('public._inv_conteo_empleados(text)') is null
     or to_regclass('public.inv_jefes_area') is null or to_regclass('public.inv_dispositivos') is null then
    raise exception '280: falta la 244 (aparatos y jefes de área): se para sin tocar nada';
  end if;
  if to_regclass('public.inv_receta_preguntas') is not null or to_regclass('public.inv_receta_respuestas') is not null
     or to_regclass('public.inv_receta_pregunta_prioridad') is not null or to_regclass('public.inv_receta_encuesta_config') is not null
     or to_regprocedure('public.recetario_encuesta(text,text)') is not null
     or to_regprocedure('public.recetario_preguntas_generar()') is not null then
    raise exception '280: lo de la 280 ya existe: se para sin tocar nada';
  end if;
  if exists (select 1 from supabase_migrations.schema_migrations where version = '280') then
    raise exception '280: la 280 ya está en el ledger: se para sin tocar nada';
  end if;
end $guarda280$;

-- ── 1. Tablas ──────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_receta_preguntas (
  id              uuid        primary key default gen_random_uuid(),
  receta_id       uuid        not null references public.inv_recetas (id),
  clave           text        not null check (length(clave) between 1 and 80),   -- linea:<i>:<tipo> · rinde · ficha · sin_ingredientes
  tipo            text        not null check (tipo in ('insumo', 'cantidad', 'rinde', 'combo', 'sin_ficha', 'sin_ingredientes')),
  duda_tipo       text        not null check (length(duda_tipo) between 1 and 60),  -- la de inv_receta_importacion.dudas
  area            text        not null check (area in ('barra', 'cocina')),
  texto           text        not null check (length(texto) between 1 and 200),
  contexto        text        check (contexto is null or length(contexto) <= 300),
  opciones        jsonb       not null default '[]' check (jsonb_typeof(opciones) = 'array'),
  admite          text[]      not null check (cardinality(admite) between 1 and 5
                                              and admite <@ array['cantidad', 'insumo', 'opcion', 'no_lleva', 'no_se']),
  unidad_familia  text        check (unidad_familia is null or unidad_familia in ('g', 'ml', 'ud')),
  estado          text        not null default 'pendiente' check (estado in ('pendiente', 'salteada', 'respondida', 'anulada')),
  respuesta_id    uuid,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now(),
  unique (receta_id, clave),
  constraint inv_receta_preguntas_respondida_ck check ((estado = 'respondida') = (respuesta_id is not null))
);
create index inv_receta_preguntas_area_idx on public.inv_receta_preguntas (area, estado);

create table public.inv_receta_respuestas (
  id           uuid        primary key default gen_random_uuid(),
  pregunta_id  uuid        not null references public.inv_receta_preguntas (id),
  location_id  text        not null references public.locations (id),
  aparato_id   uuid        not null references public.inv_dispositivos (id),
  empleado_id  uuid        not null references public.employees (id),
  id_cliente   uuid        not null unique,
  tipo         text        not null check (tipo in ('cantidad', 'insumo', 'opcion', 'no_lleva', 'no_se')),
  cantidad     numeric     check (cantidad is null or (cantidad > 0 and cantidad <= 100000)),
  unidad       text        check (unidad is null or unidad in ('g', 'kg', 'ml', 'l', 'gal', 'oz', 'cdta', 'cda', 'ud', 'hoja',
                                                               'porcion', 'dash', 'pizca', 'a_gusto')),
  insumo_id    uuid        references public.inv_receta_insumos (id),
  opcion       text        check (opcion is null or length(opcion) between 1 and 40),
  reemplaza    uuid        references public.inv_receta_respuestas (id),
  creado_en    timestamptz not null default now(),
  constraint inv_receta_respuestas_valor_ck check (
    (tipo = 'cantidad' and unidad is not null and (cantidad is not null or unidad = 'a_gusto') and insumo_id is null and opcion is null)
    or (tipo = 'insumo' and insumo_id is not null and cantidad is null and unidad is null and opcion is null)
    or (tipo = 'opcion' and opcion is not null and cantidad is null and unidad is null and insumo_id is null)
    or (tipo in ('no_lleva', 'no_se') and cantidad is null and unidad is null and insumo_id is null and opcion is null))
);
create index inv_receta_respuestas_pregunta_idx on public.inv_receta_respuestas (pregunta_id, creado_en);
alter table public.inv_receta_preguntas add constraint inv_receta_preguntas_respuesta_fk
  foreign key (respuesta_id) references public.inv_receta_respuestas (id);

-- solo inserción (mismo disparador de la 246)
create trigger trg_inv_receta_respuestas_solo_inserta before update or delete on public.inv_receta_respuestas
  for each row execute function public._recetario_solo_inserta();
create trigger trg_inv_receta_respuestas_sin_truncate before truncate on public.inv_receta_respuestas
  for each statement execute function public._recetario_solo_inserta();

create table public.inv_receta_pregunta_prioridad (
  location_id    text        not null references public.locations (id),
  receta_id      uuid        not null references public.inv_recetas (id),
  venta_pct      numeric     not null check (venta_pct >= 0 and venta_pct <= 1),   -- fracción de la venta neta, no plata
  codigos        integer     not null default 0 check (codigos >= 0),
  calculado_en   timestamptz not null default now(),
  calculado_por  uuid,
  primary key (location_id, receta_id)
);

create table public.inv_receta_encuesta_config (
  location_id     text        primary key references public.locations (id),
  activa          boolean     not null default false,
  actualizado_por uuid,
  actualizado_en  timestamptz not null default now()
);

do $rls280$
declare t text;
begin
  foreach t in array array['inv_receta_preguntas', 'inv_receta_respuestas', 'inv_receta_pregunta_prioridad',
                           'inv_receta_encuesta_config'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $rls280$;
comment on table public.inv_receta_preguntas is
  'Mig 280. «Recetas · lo que falta»: una duda concreta de una ficha (de inv_receta_importacion.dudas), como pregunta para el jefe del área en Satori Conteo. No aplica nada a la ficha.';
comment on table public.inv_receta_respuestas is
  'Mig 280. Respuestas del jefe del área (solo inserción). id_cliente evita duplicar un reintento; corregir = fila nueva con reemplaza.';
comment on table public.inv_receta_pregunta_prioridad is
  'Mig 280. Parte de la venta neta (30 días, PoS) de cada ficha por local, fracción 0–1. Solo ordena la encuesta; no liga ficha y código.';
comment on table public.inv_receta_encuesta_config is
  'Mig 280. Interruptor del owner por local: sin fila o apagado, el aparato no ve la encuesta de recetas.';

-- ── 2. Ayudantes internos ──────────────────────────────────────────────────────────────────────────────────────────
-- Quién usa a quién (padre → sub-receta): las líneas de la ficha importada (sub = id de origen de la sub-receta) y las
-- líneas guardadas de cualquier versión.
create function public._recetario_usos()
returns table (padre uuid, hijo uuid) language sql stable security definer set search_path = public, pg_temp as $$
  select distinct i.receta_id, h.receta_id
    from public.inv_receta_importacion i
    cross join lateral jsonb_array_elements(case when jsonb_typeof(i.fuente->'lineas') = 'array' then i.fuente->'lineas' else '[]'::jsonb end) l
    join public.inv_receta_importacion h on h.id_origen = l->>'sub'
   where l->>'sub' is not null and h.receta_id <> i.receta_id
  union
  select distinct v.receta_id, ln.subreceta_id
    from public.inv_receta_lineas ln join public.inv_receta_versiones v on v.id = ln.version_id
   where ln.subreceta_id is not null and ln.subreceta_id <> v.receta_id
$$;

-- Cierre: (ancestro, descendiente), incluido (r, r), hasta 6 niveles (los ciclos no se repiten por el union).
create function public._recetario_cierre()
returns table (anc uuid, des uuid) language sql stable security definer set search_path = public, pg_temp as $$
  with recursive u as (select * from public._recetario_usos()),
  c(anc, des, n) as (
    select r.id, r.id, 0 from public.inv_recetas r
    union
    select c.anc, u.hijo, c.n + 1 from c join u on u.padre = c.des where c.n < 6
  )
  select distinct anc, des from c
$$;

-- Prioridad efectiva de cada receta en un local: Σ de la parte de la venta de cada plato que la usa (o ella misma).
create function public._recetario_prioridad(p_local text)
returns table (receta_id uuid, venta_pct numeric) language sql stable security definer set search_path = public, pg_temp as $$
  select c.des, least(1, sum(p.venta_pct))
    from public._recetario_cierre() c join public.inv_receta_pregunta_prioridad p on p.receta_id = c.anc and p.location_id = p_local
   where p.venta_pct > 0
   group by c.des
$$;

-- área de la receta → área del jefe que contesta (sushi la contesta cocina)
create function public._recetario_area_jefe(p_area text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case p_area when 'barra' then 'barra' when 'cocina' then 'cocina' when 'sushi' then 'cocina' end
$$;

-- Aparato válido (244), área del aparato, encuesta prendida en su local. Si p_empleado no es null: jefe vigente del área.
create function public._recetario_encuesta_aparato(p_credencial text, p_area text, p_empleado uuid)
returns public.inv_dispositivos language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if p_area is null or not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
  end if;
  if not exists (select 1 from public.inv_receta_encuesta_config k where k.location_id = d.location_id and k.activa) then
    raise exception 'la encuesta de recetas no está prendida en este local' using errcode = '42501';
  end if;
  if p_empleado is not null and not exists (
       select 1 from public.inv_jefes_area j join public.employees e on e.id = j.employee_id
        where j.vigente and j.location_id = d.location_id and j.area = p_area and j.employee_id = p_empleado and e.is_active) then
    raise exception 'solo el jefe de % responde las recetas', case p_area when 'barra' then 'Barra' else 'Cocina' end
      using errcode = '42501';
  end if;
  return d;
end $$;

-- ── 3. Generar las preguntas desde las dudas del importador (owner; repetible) ─────────────────────────────────────
-- Sub-receta sin ficha: UNA pregunta por sub-receta (en la sub-receta), no una por cada línea que la usa. La misma clave
-- dos veces (dos dudas de cantidad de una línea): una sola. Nuevas: on conflict do nothing. Abiertas con otro texto: se
-- actualizan (una respondida no se toca). Anulada cuya duda volvió: pendiente. Abierta cuya duda ya no está: anulada.
create function public.recetario_preguntas_generar()
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_nuevas int; v_cambiadas int; v_anuladas int; v_vuelven int;
begin
  if (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'solo el owner genera las preguntas de recetas' using errcode = '42501';
  end if;
  drop table if exists pg_temp._g280;
  create temp table _g280 on commit drop as
  with d as (
    select i.receta_id, i.fuente, x.duda, x.n,
           case when x.duda ? 'linea' and (x.duda->>'linea') ~ '^\d{1,4}$' then (x.duda->>'linea')::int end as li
      from public.inv_receta_importacion i
      cross join lateral jsonb_array_elements(i.dudas) with ordinality x(duda, n)
  ),
  l as (
    select d.*, d.fuente->'lineas'->d.li as lin, r.nombre as receta_nombre, r.area as receta_area
      from d join public.inv_recetas r on r.id = d.receta_id
  ),
  s as (
    select coalesce(h.receta_id, l.receta_id) as receta_id,
           case when h.receta_id is null then 'linea:' || l.li || ':sin_ficha' else 'ficha' end as clave,
           'sin_ficha'::text as tipo, 'subreceta_sin_ficha'::text as duda_tipo,
           coalesce(hr.area, l.receta_area) as area_receta,
           'Esta preparación no está escrita. ¿Cómo es?'::text as texto,
           left(coalesce(nullif(btrim(l.lin->>'texto'), ''), hr.nombre, ''), 300) as contexto,
           '[{"v":"hay_ficha","t":"Está escrita en otro lado: se la paso al encargado"},{"v":"sin_escribir","t":"Se hace acá, pero no está escrita"},{"v":"se_compra","t":"Se compra hecha (es un insumo)"}]'::jsonb as opciones,
           array['opcion', 'no_lleva', 'no_se'] as admite, null::text as unidad_familia
      from l
      left join public.inv_receta_importacion h on h.id_origen = l.lin->>'sub'
      left join public.inv_recetas hr on hr.id = h.receta_id
     where l.duda->>'tipo' = 'subreceta_sin_ficha'
  ),
  o as (
    select l.receta_id,
           case t.tipo when 'rinde' then 'rinde' when 'sin_ingredientes' then 'sin_ingredientes'
                else 'linea:' || coalesce(l.li::text, 'x' || l.n) || ':' || t.tipo end as clave,
           t.tipo, l.duda->>'tipo' as duda_tipo, l.receta_area as area_receta,
           case t.tipo
             when 'insumo' then '¿Qué insumo es?'
             when 'cantidad' then '¿Cuánto lleva?'
             when 'rinde' then '¿Cuánto rinde esta receta?'
             when 'combo' then 'Esta ficha lleva otro plato. ¿Cómo es?'
             else 'Esta ficha no tiene ingredientes cargados. ¿Qué pasa?' end as texto,
           left(nullif(concat_ws(' · ',
             nullif(btrim(l.lin->>'texto'), ''),
             case when l.lin->>'insumo' is not null and lower(btrim(l.lin->>'insumo')) <> lower(btrim(coalesce(l.lin->>'texto', '')))
                  then 'insumo: ' || (l.lin->>'insumo') end,
             case when t.tipo in ('cantidad', 'rinde', 'combo') then nullif(btrim(l.duda->>'detalle'), '') end), ''), 300) as contexto,
           case t.tipo
             when 'combo' then '[{"v":"combo","t":"Sí, lleva ese plato (es un combo)"},{"v":"otra","t":"No, es otra preparación con el mismo nombre"}]'::jsonb
             when 'sin_ingredientes' then '[{"v":"falta_cargar","t":"Falta cargarlos: se los paso al encargado"},{"v":"tal_cual","t":"Se vende tal cual (no lleva receta)"},{"v":"no_se_hace","t":"Ya no se hace"}]'::jsonb
             else '[]'::jsonb end as opciones,
           case t.tipo
             when 'insumo' then array['insumo', 'no_lleva', 'no_se']
             when 'cantidad' then array['cantidad', 'no_lleva', 'no_se']
             when 'rinde' then array['cantidad', 'no_se']
             when 'combo' then array['opcion', 'no_lleva', 'no_se']
             else array['opcion', 'no_se'] end as admite,
           case when t.tipo = 'cantidad' and l.duda->>'tipo' = 'unidad_incompatible'
                then (select i.unidad_base from public.inv_receta_insumos i
                       where lower(btrim(i.nombre)) = lower(btrim(l.lin->>'insumo')) and i.activo) end as unidad_familia
      from l
      cross join lateral (select case l.duda->>'tipo'
                                   when 'insumo_fuera_glosario' then 'insumo'
                                   when 'unidad_desconocida' then 'cantidad'
                                   when 'unidad_incompatible' then 'cantidad'
                                   when 'cantidad_invalida' then 'cantidad'
                                   when 'rinde_dudoso' then 'rinde'
                                   when 'subreceta_no_preparacion' then 'combo'
                                   when 'sin_ingredientes' then 'sin_ingredientes' end as tipo) t
     where t.tipo is not null
  ),
  u as (select * from s union all select * from o)
  select distinct on (u.receta_id, u.clave) u.receta_id, u.clave, u.tipo, u.duda_tipo,
         public._recetario_area_jefe(u.area_receta) as area, u.texto, nullif(u.contexto, '') as contexto, u.opciones,
         u.admite, u.unidad_familia
    from u
   order by u.receta_id, u.clave, u.duda_tipo, u.contexto nulls last, u.texto;

  insert into public.inv_receta_preguntas (receta_id, clave, tipo, duda_tipo, area, texto, contexto, opciones, admite, unidad_familia)
  select g.receta_id, g.clave, g.tipo, g.duda_tipo, g.area, g.texto, g.contexto, g.opciones, g.admite, g.unidad_familia
    from _g280 g
  on conflict (receta_id, clave) do nothing;
  get diagnostics v_nuevas = row_count;
  update public.inv_receta_preguntas p
     set tipo = g.tipo, duda_tipo = g.duda_tipo, area = g.area, texto = g.texto, contexto = g.contexto, opciones = g.opciones,
         admite = g.admite, unidad_familia = g.unidad_familia, actualizado_en = now()
    from _g280 g
   where p.receta_id = g.receta_id and p.clave = g.clave and p.estado in ('pendiente', 'salteada')
     and (p.tipo, p.duda_tipo, p.area, p.texto, p.contexto, p.opciones, p.admite, p.unidad_familia)
         is distinct from (g.tipo, g.duda_tipo, g.area, g.texto, g.contexto, g.opciones, g.admite, g.unidad_familia);
  get diagnostics v_cambiadas = row_count;
  update public.inv_receta_preguntas p
     set estado = 'pendiente', tipo = g.tipo, duda_tipo = g.duda_tipo, area = g.area, texto = g.texto, contexto = g.contexto,
         opciones = g.opciones, admite = g.admite, unidad_familia = g.unidad_familia, actualizado_en = now()
    from _g280 g
   where p.receta_id = g.receta_id and p.clave = g.clave and p.estado = 'anulada';
  get diagnostics v_vuelven = row_count;
  update public.inv_receta_preguntas p set estado = 'anulada', actualizado_en = now()
   where p.estado in ('pendiente', 'salteada')
     and not exists (select 1 from _g280 g where g.receta_id = p.receta_id and g.clave = p.clave);
  get diagnostics v_anuladas = row_count;
  return jsonb_build_object('nuevas', v_nuevas, 'cambiadas', v_cambiadas, 'vuelven', v_vuelven, 'anuladas', v_anuladas,
    'abiertas', (select count(*) from public.inv_receta_preguntas where estado in ('pendiente', 'salteada')),
    'total', (select count(*) from public.inv_receta_preguntas));
end $$;

-- ── 4. Prioridad por venta (owner): reemplaza la del local entera ──────────────────────────────────────────────────
-- items: [{"receta_id": uuid, "venta_pct": 0–1, "codigos": n}]. Lo calcula el cliente (similitud de nombres).
create function public.recetario_preguntas_prioridad(p_local text, p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_n int; v_suma numeric;
begin
  if (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'solo el owner calcula la prioridad de las recetas' using errcode = '42501';
  end if;
  if p_local is null or not exists (select 1 from public.locations l where l.id = p_local) then
    raise exception 'local desconocido' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'items tiene que ser una lista' using errcode = '22023';
  end if;
  drop table if exists pg_temp._p280;
  create temp table _p280 on commit drop as
    select (x->>'receta_id')::uuid as receta_id, (x->>'venta_pct')::numeric as venta_pct,
           coalesce((x->>'codigos')::int, 0) as codigos
      from jsonb_array_elements(p_items) x;
  if exists (select 1 from _p280 where receta_id is null or venta_pct is null or venta_pct < 0 or venta_pct > 1 or codigos < 0)
     or exists (select 1 from _p280 p where not exists (select 1 from public.inv_recetas r where r.id = p.receta_id))
     or (select count(*) from _p280) <> (select count(distinct receta_id) from _p280) then
    raise exception 'items inválidos (receta desconocida o repetida, o parte fuera de 0–1)' using errcode = '22023';
  end if;
  select coalesce(sum(venta_pct), 0) into v_suma from _p280;
  if v_suma > 1.0001 then
    raise exception 'las partes suman más que la venta entera' using errcode = '22023';
  end if;
  delete from public.inv_receta_pregunta_prioridad where location_id = p_local;
  insert into public.inv_receta_pregunta_prioridad (location_id, receta_id, venta_pct, codigos, calculado_por)
  select p_local, receta_id, venta_pct, codigos, auth.uid() from _p280;
  get diagnostics v_n = row_count;
  return jsonb_build_object('recetas', v_n, 'suma', round(v_suma, 4));
end $$;

-- ── 5. Interruptor del owner por local ─────────────────────────────────────────────────────────────────────────────
create function public.recetario_encuesta_activar(p_local text, p_activa boolean)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'solo el owner prende la encuesta de recetas' using errcode = '42501';
  end if;
  if p_local is null or p_activa is null or not exists (select 1 from public.locations l where l.id = p_local) then
    raise exception 'local desconocido' using errcode = '22023';
  end if;
  insert into public.inv_receta_encuesta_config (location_id, activa, actualizado_por, actualizado_en)
  values (p_local, p_activa, auth.uid(), now())
  on conflict (location_id) do update set activa = excluded.activa, actualizado_por = excluded.actualizado_por, actualizado_en = now();
  return jsonb_build_object('local', p_local, 'activa', p_activa);
end $$;

-- ── 6. La encuesta del aparato ─────────────────────────────────────────────────────────────────────────────────────
-- Abiertas (pendientes y después salteadas) del área, por la venta que destraban (sin pareja al final). Lista blanca:
-- ninguna clave de plata. «Apagada» devuelve activa = false y nada más (no es error: el inicio esconde el botón).
create function public.recetario_encuesta(p_credencial text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if p_area is null or not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
  end if;
  if not exists (select 1 from public.inv_receta_encuesta_config k where k.location_id = d.location_id and k.activa) then
    return jsonb_build_object('local', d.location_id, 'area', p_area, 'activa', false);
  end if;
  return (
    with pr as materialized (select * from public._recetario_prioridad(d.location_id)),
    ab as materialized (
      select q.*, r.nombre as receta, r.tipo as receta_tipo, coalesce(pr.venta_pct, 0) as pct
        from public.inv_receta_preguntas q join public.inv_recetas r on r.id = q.receta_id
        left join pr on pr.receta_id = q.receta_id
       where q.area = p_area and q.estado in ('pendiente', 'salteada')
    ),
    platos as (   -- platos con venta que todavía tienen algo abierto de esta área (en ellos o en sus sub-recetas)
      select distinct p.receta_id, p.venta_pct
        from public.inv_receta_pregunta_prioridad p join public._recetario_cierre() c on c.anc = p.receta_id
       where p.location_id = d.location_id and p.venta_pct > 0 and exists (select 1 from ab where ab.receta_id = c.des)
    )
    select jsonb_build_object(
      'local', d.location_id, 'area', p_area, 'activa', true,
      'faltan', (select count(*) from ab),
      'destraba_pct', (select round(least(1, coalesce(sum(venta_pct), 0)) * 100, 1) from platos),
      'preguntas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', ab.id, 'receta', ab.receta, 'receta_tipo', ab.receta_tipo, 'tipo', ab.tipo, 'texto', ab.texto,
          'contexto', ab.contexto, 'opciones', ab.opciones, 'admite', to_jsonb(ab.admite), 'unidad_familia', ab.unidad_familia,
          'estado', ab.estado, 'venta_pct', round(ab.pct * 100, 1))
          order by (ab.estado = 'salteada'), ab.pct desc, ab.receta, ab.clave, ab.id) from ab), '[]'::jsonb),
      'jefes', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre) order by e.nombre, e.id)
                           from public._inv_conteo_empleados(d.location_id) e
                          where exists (select 1 from public.inv_jefes_area j join public.employees x on x.id = j.employee_id
                                         where j.vigente and j.location_id = d.location_id and j.area = p_area
                                           and j.employee_id = e.id and x.is_active)), '[]'::jsonb),
      'insumos', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'nombre', i.nombre, 'unidad_base', i.unidad_base)
                                            order by lower(i.nombre), i.id)
                             from public.inv_receta_insumos i where i.activo
                              and exists (select 1 from ab where 'insumo' = any (ab.admite))), '[]'::jsonb))
  );
end $$;

-- Responder (aparato, jefe del área). Idempotente por id_cliente (el mismo envío otra vez: reintento, doble toque); con
-- la misma respuesta vigente no escribe otra fila. Dos envíos a la vez con el mismo id: el segundo espera el lock de la
-- pregunta y vuelve a mirar el id; si igual choca la clave única, responde «repetida» (nunca un 23505 al aparato).
create function public.recetario_encuesta_responder(p_credencial text, p_area text, p_pregunta uuid, p_empleado uuid,
                                                    p_id_cliente uuid, p_tipo text, p_cantidad numeric, p_unidad text,
                                                    p_insumo uuid, p_opcion text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos;
  q public.inv_receta_preguntas;
  v_prev public.inv_receta_respuestas;
  v_base text; v_id uuid;
  v_cant numeric := case when p_tipo = 'cantidad' then p_cantidad end;
  v_uni text := case when p_tipo = 'cantidad' then nullif(btrim(coalesce(p_unidad, '')), '') end;
  v_ins uuid := case when p_tipo = 'insumo' then p_insumo end;
  v_op text := case when p_tipo = 'opcion' then nullif(btrim(coalesce(p_opcion, '')), '') end;
begin
  if p_empleado is null then raise exception 'elegí tu nombre' using errcode = '22023'; end if;
  d := public._recetario_encuesta_aparato(p_credencial, p_area, p_empleado);
  if p_id_cliente is null then raise exception 'falta el id del envío' using errcode = '22023'; end if;
  select * into v_prev from public.inv_receta_respuestas r where r.id_cliente = p_id_cliente;
  if found then
    if v_prev.pregunta_id <> p_pregunta or v_prev.aparato_id <> d.id then
      raise exception 'id del envío repetido' using errcode = '22023';
    end if;
    return jsonb_build_object('ok', true, 'id', v_prev.id, 'repetida', true);
  end if;
  select * into q from public.inv_receta_preguntas where id = p_pregunta for update;
  if not found or q.area <> p_area then
    raise exception 'esa pregunta no es de esta área' using errcode = '22023';
  end if;
  select * into v_prev from public.inv_receta_respuestas r where r.id_cliente = p_id_cliente;
  if found then
    if v_prev.pregunta_id <> p_pregunta or v_prev.aparato_id <> d.id then
      raise exception 'id del envío repetido' using errcode = '22023';
    end if;
    return jsonb_build_object('ok', true, 'id', v_prev.id, 'repetida', true);
  end if;
  if q.estado = 'anulada' then
    return jsonb_build_object('ok', false, 'ya_no_esta', true);
  end if;
  if p_tipo is null or not (p_tipo = any (q.admite)) then
    raise exception 'esa respuesta no va para esta pregunta' using errcode = '22023';
  end if;
  if p_tipo = 'cantidad' then
    if v_uni is null then raise exception 'elegí la unidad' using errcode = '22023'; end if;
    if not exists (select 1 from public._recetario_unidad(v_uni)) then
      raise exception 'unidad desconocida' using errcode = '22023';
    end if;
    select u.base into v_base from public._recetario_unidad(v_uni) u;
    if q.tipo = 'rinde' and v_base is null then
      raise exception 'el rinde va en una unidad que se pueda medir' using errcode = '22023';
    end if;
    if q.unidad_familia is not null and v_base is distinct from q.unidad_familia then
      raise exception 'esa unidad no sirve para este insumo (va en %)', case q.unidad_familia when 'g' then 'peso' when 'ml' then 'volumen' else 'unidades' end
        using errcode = '22023';
    end if;
    if v_uni = 'a_gusto' then v_cant := null;
    elsif v_cant is null or v_cant <= 0 or v_cant > 100000 then
      raise exception 'escribí una cantidad mayor que cero' using errcode = '22023';
    end if;
  elsif p_tipo = 'insumo' then
    if v_ins is null or not exists (select 1 from public.inv_receta_insumos i where i.id = v_ins and i.activo) then
      raise exception 'elegí un insumo de la lista' using errcode = '22023';
    end if;
  elsif p_tipo = 'opcion' then
    if v_op is null or not exists (select 1 from jsonb_array_elements(q.opciones) o where o->>'v' = v_op) then
      raise exception 'elegí una de las opciones' using errcode = '22023';
    end if;
  end if;
  if q.respuesta_id is not null then
    select * into v_prev from public.inv_receta_respuestas where id = q.respuesta_id;
    if v_prev.tipo = p_tipo and v_prev.cantidad is not distinct from v_cant and v_prev.unidad is not distinct from v_uni
       and v_prev.insumo_id is not distinct from v_ins and v_prev.opcion is not distinct from v_op
       and v_prev.empleado_id = p_empleado then
      return jsonb_build_object('ok', true, 'id', v_prev.id, 'repetida', true);
    end if;
  end if;
  begin
    insert into public.inv_receta_respuestas (pregunta_id, location_id, aparato_id, empleado_id, id_cliente, tipo, cantidad,
                                              unidad, insumo_id, opcion, reemplaza)
    values (q.id, d.location_id, d.id, p_empleado, p_id_cliente, p_tipo, v_cant, v_uni, v_ins, v_op, q.respuesta_id)
    returning id into v_id;
  exception when unique_violation then
    select * into v_prev from public.inv_receta_respuestas r where r.id_cliente = p_id_cliente;
    if not found or v_prev.pregunta_id <> p_pregunta or v_prev.aparato_id <> d.id then
      raise exception 'id del envío repetido' using errcode = '22023';
    end if;
    return jsonb_build_object('ok', true, 'id', v_prev.id, 'repetida', true);
  end;
  update public.inv_receta_preguntas set estado = 'respondida', respuesta_id = v_id, actualizado_en = now() where id = q.id;
  return jsonb_build_object('ok', true, 'id', v_id, 'repetida', false);
end $$;

-- Saltar (aparato, jefe del área): la pregunta pasa al final de la lista. Una respondida no se salta.
create function public.recetario_encuesta_saltar(p_credencial text, p_area text, p_pregunta uuid, p_empleado uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos; v_n int;
begin
  if p_empleado is null then raise exception 'elegí tu nombre' using errcode = '22023'; end if;
  d := public._recetario_encuesta_aparato(p_credencial, p_area, p_empleado);
  update public.inv_receta_preguntas set estado = 'salteada', actualizado_en = now()
   where id = p_pregunta and area = p_area and estado = 'pendiente';
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', v_n = 1);
end $$;

-- ── 7. Gerencia: lo que respondieron (solo owner) ──────────────────────────────────────────────────────────────────
create function public.recetario_encuesta_respuestas(p_local text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'solo el owner ve las respuestas de recetas' using errcode = '42501';
  end if;
  if p_local is null or not exists (select 1 from public.locations l where l.id = p_local) then
    raise exception 'local desconocido' using errcode = '22023';
  end if;
  return (
    with pr as materialized (select * from public._recetario_prioridad(p_local)),
    q as (
      select q.*, r.nombre as receta, coalesce(pr.venta_pct, 0) as pct,
             a.tipo as r_tipo, a.cantidad, a.unidad, a.opcion, a.creado_en as r_en, a.reemplaza,
             (select i.nombre from public.inv_receta_insumos i where i.id = a.insumo_id) as insumo,
             (select e.nombre from public._inv_conteo_empleados(a.location_id) e where e.id = a.empleado_id) as quien,
             (select dd.nombre from public.inv_dispositivos dd where dd.id = a.aparato_id) as aparato,
             (select count(*) from public.inv_receta_respuestas z where z.pregunta_id = q.id) as respuestas
        from public.inv_receta_preguntas q join public.inv_recetas r on r.id = q.receta_id
        left join pr on pr.receta_id = q.receta_id
        left join public.inv_receta_respuestas a on a.id = q.respuesta_id
    )
    select jsonb_build_object(
      'activa', coalesce((select k.activa from public.inv_receta_encuesta_config k where k.location_id = p_local), false),
      'prioridad_en', (select max(p.calculado_en) from public.inv_receta_pregunta_prioridad p where p.location_id = p_local),
      'resumen', (select jsonb_build_object(
                    'pendientes', count(*) filter (where estado = 'pendiente'),
                    'salteadas', count(*) filter (where estado = 'salteada'),
                    'respondidas', count(*) filter (where estado = 'respondida'),
                    'no_se', count(*) filter (where estado = 'respondida' and r_tipo = 'no_se'),
                    'anuladas', count(*) filter (where estado = 'anulada')) from q),
      'preguntas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', q.id, 'receta', q.receta, 'area', q.area, 'tipo', q.tipo, 'texto', q.texto, 'contexto', q.contexto,
          'opciones', q.opciones, 'estado', q.estado, 'venta_pct', round(q.pct * 100, 1),
          'respuesta', case when q.respuesta_id is null then null else jsonb_build_object(
             'tipo', q.r_tipo, 'cantidad', q.cantidad, 'unidad', q.unidad, 'insumo', q.insumo, 'opcion', q.opcion,
             'quien', q.quien, 'aparato', q.aparato, 'en', q.r_en, 'corregida', q.reemplaza is not null,
             'veces', q.respuestas) end)
          order by (q.estado = 'respondida') desc, q.r_en desc nulls last, q.pct desc, q.receta, q.clave) from q), '[]'::jsonb)));
end $$;

-- ── 8. Permisos ────────────────────────────────────────────────────────────────────────────────────────────────────
do $permisos280$
declare f text;
begin
  foreach f in array array['public._recetario_usos()', 'public._recetario_cierre()', 'public._recetario_prioridad(text)',
                           'public._recetario_area_jefe(text)', 'public._recetario_encuesta_aparato(text,text,uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  -- las del aparato: como la 269 (la credencial es la llave; sin credencial válida, 42501)
  foreach f in array array['public.recetario_encuesta(text,text)',
                           'public.recetario_encuesta_responder(text,text,uuid,uuid,uuid,text,numeric,text,uuid,text)',
                           'public.recetario_encuesta_saltar(text,text,uuid,uuid)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  -- las del owner (adentro miran el rol)
  foreach f in array array['public.recetario_preguntas_generar()', 'public.recetario_preguntas_prioridad(text,jsonb)',
                           'public.recetario_encuesta_activar(text,boolean)', 'public.recetario_encuesta_respuestas(text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $permisos280$;

commit;
