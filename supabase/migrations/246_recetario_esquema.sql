-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 246 · Recetario R2 — esquema (seis tablas, RLS por local y área, RPC, bucket de fotos) ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec que manda: SPEC-recetas-inventario-2026-12-10 (carril R, fila R2) y docs/specs/SPEC-recetario-interactivo.md
-- §2.1 (tablas), §2.3 (versiones), §2.4 (base y variante por local), §2.5 (sub-recetas), §2.6 (alérgenos), §2.7 (foto),
-- §2.8 (unidades) y §3 (quién ve y quién edita), con D1–D11 del 30-nov. Lógica pura gemela: src/modules/recetario/logica/
-- (R1, #506).
--
-- Lo que esta migración fija:
--   · Seis tablas `inv_receta*` (más el registro de cambios del glosario, ronda 2) SIN NINGUNA COLUMNA DE PLATA (el costo
--     es una lectura aparte, Fase 2). Glosario de
--     insumos común a la marca (D-XML-1): nombre, unidad base y alérgenos.
--   · `inv_recetas.tipo` ∈ plato · preparacion · reventa (cambio del 10-dic: «reventa» = receta de UNA línea de insumo,
--     se vende tal cual).
--   · Línea = insumo O sub-receta, nunca las dos (check `num_nonnulls = 1`). Sin «merma %». Unidades = las de R1; la oz
--     de RECETA vale 30 ml (D-G23-7), no 29,57: tabla gemela `_recetario_unidad` con prueba de contrato en TS.
--   · Versión publicada INMUTABLE: disparador que rechaza update y delete de una versión publicada y cualquier cambio de
--     sus líneas. Publicar el mismo contenido dos veces = una sola versión (huella). `vigente_desde` en la versión.
--   · Base de la marca (`location_id` null; la publica solo el owner, D4) y variante por local (owner o manager de ese
--     local). Qué recetas se hacen en qué local: `inv_receta_local`.
--   · Escritura SOLO por funciones SECURITY DEFINER (nadie tiene insert/update/delete en las tablas, ni el owner).
--   · Lectura por RLS: owner y contador todo; manager su local (y la base); cocina = áreas cocina y sushi, barman y
--     barback = barra, solo versiones PUBLICADAS de recetas activas en su local. cajero, salonero, runner, proveedor:
--     nada (la ficha de salón es Fase 3, D8). anon: ni siquiera el privilegio de select.
--   · Bucket privado `recetario-fotos` (2 MB, solo imágenes): se lee el objeto SOLO si su ruta es la foto de una versión
--     que el usuario ve por RLS (misma regla de lectura); suben owner y manager según el ámbito de la ruta.
--
-- Decisiones propias (van al PR):
--   · Locales ESTRICTOS (D-G28-3) con un ayudante propio `_recetario_mis_locales()` (misma regla que club_mis_locales de
--     la 243 y mis_locales_estricto de la 244), para NO depender de la 244 ni de la 245 (staging no las tiene).
--   · Fase 0 sin jefes de área: escriben owner y manager. El «jefe de cocina/barra» con nivel propone/aprueba llega con
--     `inv_receta_permisos` (Fase 1) o con `inv_jefes_area` de la 244; acá no se lee.
--   · Borrador de la BASE: solo owner (la base es de la marca). Manager: borradores y publicación de variantes de su local.
--   · Identidad de la receta (nombre, área, tipo, categoría), categorías y cambios a un insumo del glosario: solo owner
--     (son comunes a los dos locales). Crear un insumo: owner y manager (el editor lo pide al vuelo, §5.1).
--   · Alérgenos: `null` = «por confirmar» (D7) y se puede publicar así; si se declaran, tienen que incluir los derivados
--     de los insumos y sub-recetas (R11). Lista cerrada de 14 (norma europea); «ninguno» = lista vacía.
--   · `vigente_desde`: por defecto ahora; puede ser futura; no puede ser pasada (no se reescribe lo que ya rigió).
--   · Ciclos y profundidad (≤ 4 niveles de sub-receta, como R1): se miran al guardar contra la última versión publicada
--     de cada ámbito y al publicar.
--   · (ronda 2) Una línea de insumo en una unidad que costea tiene que ser de la familia de la base del insumo; dash,
--     pizca y a gusto pasan. La línea de SUB-RECETA no se compara con el rinde (el rinde es por versión y puede cambiar).
--   · (ronda 2) Un insumo usado por una versión publicada no cambia de unidad base. Sus alérgenos SÍ pueden cambiar
--     (corregir una omisión es seguridad alimentaria) y todo cambio del glosario queda en `inv_receta_insumo_cambios`
--     (solo inserta, lo lee gerencia), con la marca de si estaba en uso.
--   · Un borrador abierto por persona, receta y ámbito. Al publicar con contenido idéntico a la última publicada del
--     mismo ámbito, el borrador se descarta y se devuelve la existente («sin_cambios»).
--
-- No toca: Caja (cash_movements, I5), sagrados, recipes / recipe_ingredients / ingredients (tablas viejas), inv_productos,
-- inv_movimientos, mis_locales/puede_ver_local (091), funciones o políticas existentes. No usa pg_net.
-- Vuelta atrás: scripts/sql/246_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/246_pruebas.sql (+ .py).

-- ── 0. Guarda: lo que se lee existe; lo nuevo no existe ─────────────────────────────────────────────────────────────
do $guarda246$
begin
  if to_regprocedure('public.get_my_role()') is null or to_regclass('public.profile_locations') is null
     or to_regclass('public.locations') is null or to_regprocedure('auth.uid()') is null then
    raise exception '246: faltan get_my_role / profile_locations / locations / auth.uid: se para sin tocar nada';
  end if;
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception '246: falta storage.buckets / storage.objects: se para sin tocar nada';
  end if;
  if to_regprocedure('public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)') is not null
     or to_regprocedure('public._recetario_mis_locales()') is not null then
    raise exception '246: las funciones de la 246 ya existen: se para sin tocar nada';
  end if;
  -- las tablas pueden existir SOLO si las dejó la vuelta atrás (tenían datos de personas) y con la misma forma
  if to_regclass('public.inv_receta_versiones') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_receta_versiones') <> 26 then
    raise exception '246: public.inv_receta_versiones existe con otra forma: se para sin tocar nada';
  end if;
  if to_regclass('public.inv_recetas') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_recetas') <> 10 then
    raise exception '246: public.inv_recetas existe con otra forma: se para sin tocar nada';
  end if;
end $guarda246$;

-- ── 1. Ayudantes puros (unidades y alérgenos) ───────────────────────────────────────────────────────────────────────
-- Gemela SQL de UNIDAD_RECETA (src/modules/recetario/logica/unidades.ts). Prueba de contrato: src/modules/recetario/
-- esquema246.test.ts. mult null = no costea (dash, pizca, a_gusto). La oz de RECETA = 30 ml (D-G23-7).
create or replace function public._recetario_unidad(p_unidad text)
returns table (base text, mult numeric) language sql immutable set search_path = public, pg_temp as $$
  select u.base, u.mult from (values
    ('g', 'g', 1::numeric), ('kg', 'g', 1000), ('ml', 'ml', 1), ('l', 'ml', 1000), ('gal', 'ml', 3785),
    ('oz', 'ml', 30), ('cdta', 'ml', 5), ('cda', 'ml', 15),
    ('ud', 'ud', 1), ('hoja', 'ud', 1), ('porcion', 'ud', 1),
    ('dash', null, null), ('pizca', null, null), ('a_gusto', null, null)
  ) u(unidad, base, mult) where u.unidad = p_unidad
$$;

-- Los 14 alérgenos de declaración obligatoria (lista cerrada, §2.6). Vacío = «ninguno»; null (en la versión) = por confirmar.
create or replace function public._recetario_alergenos_ok(p text[])
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select p is null or p <@ array['gluten', 'crustaceos', 'huevo', 'pescado', 'mani', 'soja', 'lacteos', 'frutos_de_cascara',
                                 'apio', 'mostaza', 'sesamo', 'sulfitos', 'altramuces', 'moluscos']::text[]
$$;

-- ── 2. Tablas ───────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.inv_receta_categorias (
  id          uuid        primary key default gen_random_uuid(),
  area        text        not null check (area in ('cocina', 'sushi', 'barra')),
  nombre      text        not null check (length(btrim(nombre)) between 1 and 80),
  orden       integer     not null default 0,
  activa      boolean     not null default true,
  creado_por  uuid        references auth.users (id),
  creado_en   timestamptz not null default now()
);
create unique index if not exists inv_receta_categorias_nombre_uq on public.inv_receta_categorias (area, lower(btrim(nombre)));

create table if not exists public.inv_recetas (
  id            uuid        primary key default gen_random_uuid(),
  nombre        text        not null check (length(btrim(nombre)) between 1 and 120),
  area          text        not null check (area in ('cocina', 'sushi', 'barra')),
  tipo          text        not null check (tipo in ('plato', 'preparacion', 'reventa')),
  categoria_id  uuid        references public.inv_receta_categorias (id),
  activa        boolean     not null default true,
  id_origen     text        check (id_origen is null or length(id_origen) between 1 and 200),
  creado_por    uuid        references auth.users (id),
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index if not exists inv_recetas_id_origen_uq on public.inv_recetas (id_origen) where id_origen is not null;
create index if not exists inv_recetas_area_idx on public.inv_recetas (area);

create table if not exists public.inv_receta_insumos (
  id           uuid        primary key default gen_random_uuid(),
  nombre       text        not null check (length(btrim(nombre)) between 1 and 120),
  unidad_base  text        not null check (unidad_base in ('g', 'ml', 'ud')),
  alergenos    text[]      not null default '{}' check (public._recetario_alergenos_ok(alergenos)),
  activo       boolean     not null default true,
  creado_por   uuid        references auth.users (id),
  creado_en    timestamptz not null default now()
);
create unique index if not exists inv_receta_insumos_nombre_uq on public.inv_receta_insumos (lower(btrim(nombre)));

create table if not exists public.inv_receta_versiones (
  id             uuid        primary key default gen_random_uuid(),
  receta_id      uuid        not null references public.inv_recetas (id),
  location_id    text        references public.locations (id),            -- null = base de la marca
  numero         integer     check (numero is null or numero > 0),        -- se asigna al publicar
  estado         text        not null default 'borrador' check (estado in ('borrador', 'propuesta', 'publicada', 'rechazada')),
  vigente_desde  timestamptz,
  metodo         text        check (metodo is null or length(metodo) <= 80),
  prep_min       integer     check (prep_min is null or prep_min >= 0),
  coccion_min    integer     check (coccion_min is null or coccion_min >= 0),
  rinde_cantidad numeric     check (rinde_cantidad is null or rinde_cantidad > 0),
  rinde_unidad   text        check (rinde_unidad is null or rinde_unidad in ('g', 'kg', 'ml', 'l', 'gal', 'oz', 'cdta', 'cda', 'ud', 'hoja', 'porcion')),
  porcion_texto  text        check (porcion_texto is null or length(porcion_texto) <= 200),
  presentacion   text        check (presentacion is null or length(presentacion) <= 500),
  decoracion     text        check (decoracion is null or length(decoracion) <= 1000),
  notas          text        check (notas is null or length(notas) <= 4000),
  pasos          jsonb       not null default '[]' check (jsonb_typeof(pasos) = 'array'),
  pcc            jsonb       not null default '[]' check (jsonb_typeof(pcc) = 'array'),
  alergenos      text[]      check (public._recetario_alergenos_ok(alergenos)),   -- null = por confirmar (D7)
  foto_path      text        check (foto_path is null or length(foto_path) <= 300),
  nota_cambio    text        check (nota_cambio is null or length(nota_cambio) <= 500),
  huella         text,                                                    -- md5 del contenido, al publicar
  creado_por     uuid        not null references auth.users (id),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  publicado_por  uuid        references auth.users (id),
  publicado_en   timestamptz,
  check ((estado = 'publicada') = (numero is not null and vigente_desde is not null and huella is not null
                                   and publicado_por is not null and publicado_en is not null))
);
create unique index if not exists inv_receta_versiones_numero_uq
  on public.inv_receta_versiones (receta_id, coalesce(location_id, ''), numero) where numero is not null;
create unique index if not exists inv_receta_versiones_borrador_uq
  on public.inv_receta_versiones (receta_id, coalesce(location_id, ''), creado_por) where estado = 'borrador';
create index if not exists inv_receta_versiones_receta_idx on public.inv_receta_versiones (receta_id, location_id, estado);
create index if not exists inv_receta_versiones_foto_idx on public.inv_receta_versiones (foto_path) where foto_path is not null;

create table if not exists public.inv_receta_lineas (
  id            uuid    primary key default gen_random_uuid(),
  version_id    uuid    not null references public.inv_receta_versiones (id) on delete cascade,
  orden         integer not null check (orden >= 0),
  insumo_id     uuid    references public.inv_receta_insumos (id),
  subreceta_id  uuid    references public.inv_recetas (id),
  cantidad      numeric check (cantidad is null or cantidad > 0),
  unidad        text    not null check (unidad in ('g', 'kg', 'ml', 'l', 'gal', 'oz', 'cdta', 'cda', 'ud', 'hoja', 'porcion',
                                                   'dash', 'pizca', 'a_gusto')),
  escala        boolean not null default true,
  nota          text    check (nota is null or length(nota) <= 200),
  constraint inv_receta_lineas_insumo_o_sub check (num_nonnulls(insumo_id, subreceta_id) = 1),
  constraint inv_receta_lineas_cantidad check (cantidad is not null or unidad = 'a_gusto'),
  unique (version_id, orden)
);
create index if not exists inv_receta_lineas_insumo_idx on public.inv_receta_lineas (insumo_id) where insumo_id is not null;
create index if not exists inv_receta_lineas_sub_idx on public.inv_receta_lineas (subreceta_id) where subreceta_id is not null;

create table if not exists public.inv_receta_local (
  receta_id       uuid        not null references public.inv_recetas (id),
  location_id     text        not null references public.locations (id),
  activa          boolean     not null default true,
  actualizado_por uuid        references auth.users (id),
  actualizado_en  timestamptz not null default now(),
  primary key (receta_id, location_id)
);
create index if not exists inv_receta_local_local_idx on public.inv_receta_local (location_id) where activa;

-- ── 3. Versión publicada inmutable (y sus líneas) ───────────────────────────────────────────────────────────────────
create or replace function public._recetario_version_inmutable()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if old.estado = 'publicada' then
    raise exception 'inv_receta_versiones: una versión publicada no se edita ni se borra (se publica otra)' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create or replace function public._recetario_linea_inmutable()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.inv_receta_versiones v
              where v.estado = 'publicada'
                and v.id in (case when tg_op <> 'INSERT' then old.version_id end, case when tg_op <> 'DELETE' then new.version_id end)) then
    raise exception 'inv_receta_lineas: las líneas de una versión publicada no cambian' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create or replace function public._recetario_sin_truncate()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception '%: no se vacía (las versiones publicadas son historia)', tg_table_name using errcode = '42501';
end $$;
revoke all on function public._recetario_version_inmutable() from public, anon, authenticated;
revoke all on function public._recetario_linea_inmutable() from public, anon, authenticated;
revoke all on function public._recetario_sin_truncate() from public, anon, authenticated;
drop trigger if exists trg_inv_receta_versiones_inmutable on public.inv_receta_versiones;
create trigger trg_inv_receta_versiones_inmutable before update or delete on public.inv_receta_versiones
  for each row execute function public._recetario_version_inmutable();
drop trigger if exists trg_inv_receta_lineas_inmutable on public.inv_receta_lineas;
create trigger trg_inv_receta_lineas_inmutable before insert or update or delete on public.inv_receta_lineas
  for each row execute function public._recetario_linea_inmutable();
drop trigger if exists trg_inv_receta_versiones_sin_truncate on public.inv_receta_versiones;
create trigger trg_inv_receta_versiones_sin_truncate before truncate on public.inv_receta_versiones
  for each statement execute function public._recetario_sin_truncate();
drop trigger if exists trg_inv_receta_lineas_sin_truncate on public.inv_receta_lineas;
create trigger trg_inv_receta_lineas_sin_truncate before truncate on public.inv_receta_lineas
  for each statement execute function public._recetario_sin_truncate();

-- ── 3b. Unidad de la línea compatible con el insumo; insumo usado en una ficha publicada (ronda 2) ─────────────────
-- Una línea de insumo en una unidad que costea tiene que ser de la MISMA familia que la base del insumo (g/kg con g;
-- ml/l/gal/oz/cdta/cda con ml; ud/hoja/porcion con ud). dash, pizca y a gusto no costean: pasan. El glosario no guarda
-- conversiones entre familias (R1 las pide explícitas): sin conversión, una línea en ml de un insumo en g no se acepta.
create or replace function public._recetario_linea_unidad()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare v_base text; v_ins text;
begin
  if new.insumo_id is null then return new; end if;
  select u.base into v_base from public._recetario_unidad(new.unidad) u;
  if v_base is null then return new; end if;                       -- no costea (dash, pizca, a gusto)
  select i.unidad_base into v_ins from public.inv_receta_insumos i where i.id = new.insumo_id;
  if v_ins is not null and v_ins <> v_base then
    raise exception 'la unidad de la línea no es compatible con el insumo (línea en %, insumo en %)', new.unidad, v_ins
      using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function public._recetario_linea_unidad() from public, anon, authenticated;
drop trigger if exists trg_inv_receta_lineas_unidad on public.inv_receta_lineas;
create trigger trg_inv_receta_lineas_unidad before insert or update on public.inv_receta_lineas
  for each row execute function public._recetario_linea_unidad();

-- Un insumo que usa alguna versión PUBLICADA no cambia de unidad base (la ficha publicada cambiaría de sentido). Los
-- alérgenos sí pueden cambiar (corregir una omisión es seguridad alimentaria: bloquearlo sería peor), pero cada cambio de
-- alérgenos, unidad, nombre o estado queda en `inv_receta_insumo_cambios` (solo inserta), que lee gerencia.
create table if not exists public.inv_receta_insumo_cambios (
  id          bigint      generated always as identity primary key,
  insumo_id   uuid        not null references public.inv_receta_insumos (id),
  campo       text        not null check (campo in ('nombre', 'unidad_base', 'alergenos', 'activo')),
  antes       text,
  despues     text,
  en_uso      boolean     not null,          -- alguna versión publicada lo usaba al cambiar
  hecho_por   uuid,
  hecho_en    timestamptz not null default now()
);
create index if not exists inv_receta_insumo_cambios_insumo_idx on public.inv_receta_insumo_cambios (insumo_id, hecho_en desc);

create or replace function public._recetario_insumo_cambio()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uso boolean;
begin
  select exists (select 1 from public.inv_receta_lineas l join public.inv_receta_versiones v on v.id = l.version_id
                  where l.insumo_id = old.id and v.estado = 'publicada') into v_uso;
  if new.unidad_base is distinct from old.unidad_base and v_uso then
    raise exception 'El insumo lo usa una ficha publicada: no cambia de unidad base (crear otro insumo y publicar versiones nuevas)'
      using errcode = '42501';
  end if;
  insert into public.inv_receta_insumo_cambios (insumo_id, campo, antes, despues, en_uso, hecho_por)
  select old.id, c.campo, c.antes, c.despues, v_uso, auth.uid()
    from (values ('nombre', old.nombre, new.nombre),
                 ('unidad_base', old.unidad_base, new.unidad_base),
                 ('alergenos', array_to_string(old.alergenos, ','), array_to_string(new.alergenos, ',')),
                 ('activo', old.activo::text, new.activo::text)) c(campo, antes, despues)
   where c.antes is distinct from c.despues;
  return new;
end $$;
revoke all on function public._recetario_insumo_cambio() from public, anon, authenticated;
drop trigger if exists trg_inv_receta_insumos_cambio on public.inv_receta_insumos;
create trigger trg_inv_receta_insumos_cambio before update on public.inv_receta_insumos
  for each row execute function public._recetario_insumo_cambio();

create or replace function public._recetario_solo_inserta()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception '%: solo inserta (es el registro de cambios)', tg_table_name using errcode = '42501';
end $$;
revoke all on function public._recetario_solo_inserta() from public, anon, authenticated;
drop trigger if exists trg_inv_receta_insumo_cambios_solo_inserta on public.inv_receta_insumo_cambios;
create trigger trg_inv_receta_insumo_cambios_solo_inserta before update or delete on public.inv_receta_insumo_cambios
  for each row execute function public._recetario_solo_inserta();
drop trigger if exists trg_inv_receta_insumo_cambios_sin_truncate on public.inv_receta_insumo_cambios;
create trigger trg_inv_receta_insumo_cambios_sin_truncate before truncate on public.inv_receta_insumo_cambios
  for each statement execute function public._recetario_solo_inserta();

-- ── 4. Permisos: rol, locales estrictos, áreas ──────────────────────────────────────────────────────────────────────
create or replace function public._recetario_rol()
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select public.get_my_role()::text
$$;

-- D-G28-3: owner/contador activos, todos los locales; otro rol activo, solo sus filas de profile_locations; si no, ninguno.
create or replace function public._recetario_mis_locales()
returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when public.get_my_role() is null then array[]::text[]
    when public.get_my_role()::text in ('owner', 'contador')
      then coalesce((select array_agg(l.id order by l.id) from public.locations l), array[]::text[])
    else coalesce((select array_agg(pl.location_id order by pl.location_id) from public.profile_locations pl
                    where pl.profile_id = auth.uid()), array[]::text[])
  end
$$;

-- Áreas del recetario que lee cada rol (§3). Gerencia: todas. cajero, salonero, runner, proveedor: ninguna (Fase 3, D8).
-- Sin ningún local (D-G28-3): ninguna, tampoco el glosario ni las categorías.
create or replace function public._recetario_mis_areas()
returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select case when cardinality(public._recetario_mis_locales()) = 0 then array[]::text[] else case public.get_my_role()::text
    when 'owner' then array['cocina', 'sushi', 'barra']
    when 'contador' then array['cocina', 'sushi', 'barra']
    when 'manager' then array['cocina', 'sushi', 'barra']
    when 'cocina' then array['cocina', 'sushi']
    when 'barman' then array['barra']
    when 'barback' then array['barra']
    else array[]::text[]
  end end
$$;

-- ¿Puede escribir (borrador, publicar, foto) en ese ámbito? Base (null): solo owner (D4). Local: owner o su manager.
create or replace function public._recetario_puede_escribir(p_local text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(case public.get_my_role()::text
    when 'owner' then p_local is null or exists (select 1 from public.locations l where l.id = p_local)
    when 'manager' then p_local is not null and p_local = any (public._recetario_mis_locales())
    else false
  end, false)
$$;

-- ¿La receta se hace en alguno de estos locales? (personal: solo lo activo de su local). Los locales entran por
-- parámetro para que la política los calcule UNA vez por consulta (initplan) y no por fila (P2).
create or replace function public._recetario_activa_en(p_receta uuid, p_locales text[])
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.inv_receta_local rl
                  where rl.receta_id = p_receta and rl.activa and rl.location_id = any (p_locales))
$$;

do $grants_ayudantes$
declare f text;
begin
  foreach f in array array['public._recetario_rol()', 'public._recetario_mis_locales()', 'public._recetario_mis_areas()',
                           'public._recetario_puede_escribir(text)',
                           'public._recetario_activa_en(uuid,text[])', 'public._recetario_unidad(text)',
                           'public._recetario_alergenos_ok(text[])'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $grants_ayudantes$;

-- ── 5. Privilegios y RLS: nadie escribe directo; anon, nada ─────────────────────────────────────────────────────────
do $rls246$
declare t text;
begin
  foreach t in array array['inv_receta_categorias', 'inv_recetas', 'inv_receta_insumos', 'inv_receta_versiones',
                           'inv_receta_lineas', 'inv_receta_local', 'inv_receta_insumo_cambios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_leer', t);
  end loop;
end $rls246$;

-- Categorías: las de mis áreas.
create policy inv_receta_categorias_leer on public.inv_receta_categorias for select to authenticated
  using (array[area] <@ (select public._recetario_mis_areas()));

-- Glosario: lo lee quien lee alguna área (no tiene plata ni local).
create policy inv_receta_insumos_leer on public.inv_receta_insumos for select to authenticated
  using (cardinality((select public._recetario_mis_areas())) > 0);

-- Recetas: mis áreas; gerencia todas las de la marca; personal solo las activas en su local.
create policy inv_recetas_leer on public.inv_recetas for select to authenticated
  using (array[area] <@ (select public._recetario_mis_areas())
         and ((select public._recetario_rol()) in ('owner', 'contador', 'manager')
              or public._recetario_activa_en(id, (select public._recetario_mis_locales()))));

-- Versiones: gerencia su ámbito (borradores incluidos); personal solo PUBLICADAS, de su área, base o su local, y de
-- recetas activas en su local.
create policy inv_receta_versiones_leer on public.inv_receta_versiones for select to authenticated
  using (exists (select 1 from public.inv_recetas r where r.id = receta_id)          -- RLS de inv_recetas: área y local
         and ((select public._recetario_rol()) in ('owner', 'contador')
              or ((select public._recetario_rol()) = 'manager'
                  and (location_id is null or array[location_id] <@ (select public._recetario_mis_locales())))
              or (estado = 'publicada'
                  and (location_id is null or array[location_id] <@ (select public._recetario_mis_locales())))));

-- Líneas: las de una versión que veo (la RLS de inv_receta_versiones decide).
create policy inv_receta_lineas_leer on public.inv_receta_lineas for select to authenticated
  using (exists (select 1 from public.inv_receta_versiones v where v.id = version_id));

-- Recetas por local: mis locales (y mis áreas).
create policy inv_receta_local_leer on public.inv_receta_local for select to authenticated
  using (array[location_id] <@ (select public._recetario_mis_locales())
         and exists (select 1 from public.inv_recetas r where r.id = receta_id));

-- Registro de cambios del glosario: solo gerencia (owner, contador, manager con algún local).
create policy inv_receta_insumo_cambios_leer on public.inv_receta_insumo_cambios for select to authenticated
  using ((select public._recetario_rol()) in ('owner', 'contador', 'manager')
         and cardinality((select public._recetario_mis_locales())) > 0);

-- ── 6. Bucket de fotos (privado) ────────────────────────────────────────────────────────────────────────────────────
-- Ruta: <base|local>/<receta_id>/<archivo>. Leer: si la ruta es la foto de una versión que veo (misma regla), o si
-- puedo subir a ese ámbito (owner; manager de su local), para ver y limpiar lo subido que no quedó en ninguna versión.
-- Subir: owner (base o cualquier local) y manager (su local), con una receta que existe. Borrar: igual, y nunca la foto
-- de una versión publicada. Cambiar (update): nadie (una foto nueva es un archivo nuevo).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recetario-fotos', 'recetario-fotos', false, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create or replace function public._recetario_foto_ambito(p_name text)
returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(split_part(p_name, '/', 1), 'base')
$$;
create or replace function public._recetario_foto_puede_subir(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_seg text := split_part(p_name, '/', 2);
begin
  if split_part(p_name, '/', 1) = '' or split_part(p_name, '/', 3) = '' or split_part(p_name, '/', 4) <> ''
     or v_seg !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public._recetario_puede_escribir(public._recetario_foto_ambito(p_name))
     and exists (select 1 from public.inv_recetas r where r.id = v_seg::uuid);
end $$;
create or replace function public._recetario_foto_publicada(p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.inv_receta_versiones v where v.foto_path = p_name and v.estado = 'publicada')
$$;
revoke all on function public._recetario_foto_ambito(text) from public, anon;
revoke all on function public._recetario_foto_puede_subir(text) from public, anon;
revoke all on function public._recetario_foto_publicada(text) from public, anon;
grant execute on function public._recetario_foto_ambito(text) to authenticated, service_role;
grant execute on function public._recetario_foto_puede_subir(text) to authenticated, service_role;
grant execute on function public._recetario_foto_publicada(text) to authenticated, service_role;

drop policy if exists recetario_fotos_leer on storage.objects;
create policy recetario_fotos_leer on storage.objects for select to authenticated
  using (bucket_id = 'recetario-fotos'
         and (exists (select 1 from public.inv_receta_versiones v where v.foto_path = name)   -- RLS de las versiones
              or public._recetario_foto_puede_subir(name)));                                 -- quien sube a ese ámbito
drop policy if exists recetario_fotos_subir on storage.objects;
create policy recetario_fotos_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'recetario-fotos' and public._recetario_foto_puede_subir(name));
drop policy if exists recetario_fotos_borrar on storage.objects;
create policy recetario_fotos_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'recetario-fotos' and public._recetario_foto_puede_subir(name)
         and not public._recetario_foto_publicada(name));

-- ── 7. Funciones de escritura (SECURITY DEFINER) ────────────────────────────────────────────────────────────────────
-- 7.1 Categoría (solo owner: es de la marca).
create or replace function public.recetario_categoria_guardar(p_id uuid, p_area text, p_nombre text, p_orden integer default 0,
                                                              p_activa boolean default true)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  if coalesce(public._recetario_rol(), '') <> 'owner' then
    raise exception 'Solo el owner cambia las categorías del recetario' using errcode = '42501';
  end if;
  if p_id is null then
    insert into public.inv_receta_categorias (area, nombre, orden, activa, creado_por)
    values (p_area, btrim(p_nombre), coalesce(p_orden, 0), coalesce(p_activa, true), auth.uid()) returning id into v_id;
  else
    update public.inv_receta_categorias set nombre = btrim(p_nombre), orden = coalesce(p_orden, orden),
           activa = coalesce(p_activa, activa)
     where id = p_id and area = p_area returning id into v_id;
    if v_id is null then raise exception 'No existe esa categoría en esa área' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;

-- 7.2 Insumo del glosario: crea owner o manager; cambia solo owner (afecta a todas las recetas de los dos locales).
create or replace function public.recetario_insumo_guardar(p_id uuid, p_nombre text, p_unidad_base text,
                                                           p_alergenos text[] default '{}', p_activo boolean default true)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), ''); v_id uuid;
begin
  if v_rol not in ('owner', 'manager') or (p_id is not null and v_rol <> 'owner') then
    raise exception 'Crean insumos owner y manager; los cambia solo el owner' using errcode = '42501';
  end if;
  if not public._recetario_alergenos_ok(coalesce(p_alergenos, '{}')) then
    raise exception 'Alérgeno fuera de la lista' using errcode = '22023';
  end if;
  if p_id is null then
    select id into v_id from public.inv_receta_insumos where lower(btrim(nombre)) = lower(btrim(p_nombre));
    if v_id is not null then return v_id; end if;   -- ya existe con ese nombre: no se duplica
    insert into public.inv_receta_insumos (nombre, unidad_base, alergenos, activo, creado_por)
    values (btrim(p_nombre), p_unidad_base, coalesce(p_alergenos, '{}'), coalesce(p_activo, true), auth.uid())
    returning id into v_id;
  else
    update public.inv_receta_insumos set nombre = btrim(p_nombre), unidad_base = p_unidad_base,
           alergenos = coalesce(p_alergenos, '{}'), activo = coalesce(p_activo, activo)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'No existe ese insumo' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;

-- 7.3 Identidad de la receta: crean owner y manager; cambia solo owner.
create or replace function public.recetario_receta_guardar(p_id uuid, p_nombre text, p_area text, p_tipo text,
                                                           p_categoria_id uuid default null, p_activa boolean default true,
                                                           p_id_origen text default null)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), ''); v_id uuid; v_viejo public.inv_recetas;
begin
  if v_rol not in ('owner', 'manager') or (p_id is not null and v_rol <> 'owner') then
    raise exception 'Crean recetas owner y manager; las cambia solo el owner' using errcode = '42501';
  end if;
  if p_categoria_id is not null
     and not exists (select 1 from public.inv_receta_categorias c where c.id = p_categoria_id and c.area = p_area) then
    raise exception 'La categoría no es de esa área' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.inv_recetas (nombre, area, tipo, categoria_id, activa, id_origen, creado_por)
    values (btrim(p_nombre), p_area, p_tipo, p_categoria_id, coalesce(p_activa, true), p_id_origen, auth.uid())
    returning id into v_id;
  else
    select * into v_viejo from public.inv_recetas where id = p_id for update;
    if not found then raise exception 'No existe esa receta' using errcode = '22023'; end if;
    if v_viejo.tipo = 'preparacion' and p_tipo <> 'preparacion'
       and exists (select 1 from public.inv_receta_lineas l where l.subreceta_id = p_id) then
      raise exception 'Esta preparación se usa como sub-receta: no cambia de tipo' using errcode = '22023';
    end if;
    update public.inv_recetas set nombre = btrim(p_nombre), area = p_area, tipo = p_tipo, categoria_id = p_categoria_id,
           activa = coalesce(p_activa, activa), id_origen = coalesce(p_id_origen, id_origen), actualizado_en = now()
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

-- 7.4 Receta activa o no en un local (owner o manager de ese local).
create or replace function public.recetario_local_activar(p_receta uuid, p_local text, p_activa boolean)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if p_local is null or not public._recetario_puede_escribir(p_local) then
    raise exception 'Solo el owner o el manager de ese local' using errcode = '42501';
  end if;
  if not exists (select 1 from public.inv_recetas where id = p_receta) then
    raise exception 'No existe esa receta' using errcode = '22023';
  end if;
  insert into public.inv_receta_local (receta_id, location_id, activa, actualizado_por, actualizado_en)
  values (p_receta, p_local, coalesce(p_activa, true), auth.uid(), now())
  on conflict (receta_id, location_id) do update set activa = excluded.activa, actualizado_por = excluded.actualizado_por,
                                                      actualizado_en = excluded.actualizado_en;
end $$;

-- 7.5 Árbol de sub-recetas: ciclo o profundidad. Aristas = líneas de la ÚLTIMA versión publicada de cada receta y ámbito,
-- más las líneas propuestas para (p_receta, p_local). Devuelve null si está bien, o el motivo.
create or replace function public._recetario_arbol_error(p_receta uuid, p_local text, p_subs uuid[])
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_motivo text;
begin
  with recursive ult as (
    select distinct on (v.receta_id, coalesce(v.location_id, '')) v.id, v.receta_id, v.location_id
      from public.inv_receta_versiones v
     where v.estado = 'publicada'
     order by v.receta_id, coalesce(v.location_id, ''), v.numero desc
  ), aristas as (
    select u.receta_id as padre, l.subreceta_id as hijo
      from ult u join public.inv_receta_lineas l on l.version_id = u.id
     where l.subreceta_id is not null
       and not (u.receta_id = p_receta and coalesce(u.location_id, '') = coalesce(p_local, ''))
    union
    select p_receta, s from unnest(coalesce(p_subs, '{}')) s
  ), arbol (nodo, nivel, ruta, ciclo) as (
    select a.hijo, 1, array[p_receta, a.hijo], a.hijo = p_receta from aristas a where a.padre = p_receta
    union all
    select a.hijo, t.nivel + 1, t.ruta || a.hijo, a.hijo = any (t.ruta)
      from arbol t join aristas a on a.padre = t.nodo
     where not t.ciclo and t.nivel <= 5
  )
  select case when bool_or(ciclo) then 'ciclo' when max(nivel) > 4 then 'profundidad' end into v_motivo from arbol;
  return v_motivo;
end $$;

-- 7.6 Huella del contenido de una versión (lo que se publica). Sin ids propios, fechas ni autor.
create or replace function public._recetario_huella(p_version uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select md5(jsonb_build_object(
    'c', jsonb_build_object('metodo', v.metodo, 'prep', v.prep_min, 'coccion', v.coccion_min,
                            'rinde', trim_scale(v.rinde_cantidad), 'rinde_u', v.rinde_unidad, 'porcion', v.porcion_texto,
                            'presentacion', v.presentacion, 'decoracion', v.decoracion, 'notas', v.notas,
                            'pasos', v.pasos, 'pcc', v.pcc,
                            'alergenos', (select jsonb_agg(a order by a) from unnest(v.alergenos) a), 'al_null', v.alergenos is null,
                            'foto', v.foto_path),
    'l', coalesce((select jsonb_agg(jsonb_build_array(l.orden, l.insumo_id, l.subreceta_id, trim_scale(l.cantidad),
                                                      l.unidad, l.escala, l.nota) order by l.orden)
                     from public.inv_receta_lineas l where l.version_id = v.id), '[]'::jsonb))::text)
    from public.inv_receta_versiones v where v.id = p_version
$$;

-- 7.7 Alérgenos derivados de los insumos (y, por sub-receta, de su última versión publicada de la base o del local).
create or replace function public._recetario_alergenos_derivados(p_version uuid)
returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  with recursive vs (version_id, nivel) as (
    select p_version, 0
    union
    select coalesce(
             (select v2.id from public.inv_receta_versiones v2
               where v2.receta_id = l.subreceta_id and v2.estado = 'publicada' and v2.location_id = v0.location_id
               order by v2.numero desc limit 1),
             (select v2.id from public.inv_receta_versiones v2
               where v2.receta_id = l.subreceta_id and v2.estado = 'publicada' and v2.location_id is null
               order by v2.numero desc limit 1)), vs.nivel + 1
      from vs join public.inv_receta_lineas l on l.version_id = vs.version_id
      join public.inv_receta_versiones v0 on v0.id = p_version
     where l.subreceta_id is not null and vs.nivel < 5
  )
  select coalesce(array_agg(distinct a order by a), '{}')
    from (select unnest(i.alergenos) a
            from vs join public.inv_receta_lineas l on l.version_id = vs.version_id
            join public.inv_receta_insumos i on i.id = l.insumo_id
          union
          select unnest(v.alergenos)
            from vs join public.inv_receta_versiones v on v.id = vs.version_id
           where vs.nivel > 0 and v.alergenos is not null) x
$$;

-- 7.8 Guardar borrador (crea o reemplaza el MIO para esa receta y ámbito). Las líneas se reemplazan enteras.
-- p_cabecera: { metodo, prep_min, coccion_min, rinde_cantidad, rinde_unidad, porcion_texto, presentacion, decoracion,
--               notas, pasos: [{texto, minutos?}], pcc: [{texto, limite?}], alergenos: [..] | null, foto_path, nota_cambio }
-- p_lineas: [{ insumo_id | subreceta_id, cantidad, unidad, escala?, nota? }]   (el orden es el del arreglo)
create or replace function public.recetario_version_guardar(p_receta uuid, p_local text, p_version uuid,
                                                            p_cabecera jsonb, p_lineas jsonb)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_rec public.inv_recetas; v_ver public.inv_receta_versiones; v_id uuid;
  c jsonb := coalesce(p_cabecera, '{}'); v_lin jsonb := coalesce(p_lineas, '[]');
  v_ale text[]; v_subs uuid[]; v_motivo text; x jsonb;
begin
  if not public._recetario_puede_escribir(p_local) then
    raise exception 'Sin permiso para escribir en ese ámbito (base: solo owner; local: owner o su manager)' using errcode = '42501';
  end if;
  select * into v_rec from public.inv_recetas where id = p_receta;
  if not found then raise exception 'No existe esa receta' using errcode = '22023'; end if;
  if jsonb_typeof(v_lin) <> 'array' then raise exception 'p_lineas tiene que ser una lista' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(c->'pasos', '[]')) <> 'array' or jsonb_typeof(coalesce(c->'pcc', '[]')) <> 'array'
     or exists (select 1 from jsonb_array_elements(coalesce(c->'pasos', '[]')) e
                 where jsonb_typeof(e) <> 'object' or length(btrim(coalesce(e->>'texto', ''))) = 0)
     or exists (select 1 from jsonb_array_elements(coalesce(c->'pcc', '[]')) e
                 where jsonb_typeof(e) <> 'object' or length(btrim(coalesce(e->>'texto', ''))) = 0) then
    raise exception 'Pasos y puntos críticos: lista de {texto} sin textos vacíos' using errcode = '22023';
  end if;
  if c ? 'alergenos' and jsonb_typeof(c->'alergenos') = 'array' then
    select coalesce(array_agg(distinct a order by a), '{}') into v_ale from jsonb_array_elements_text(c->'alergenos') a;
  elsif c ? 'alergenos' and jsonb_typeof(c->'alergenos') not in ('null') then
    raise exception 'alergenos: lista o null' using errcode = '22023';
  end if;
  if not public._recetario_alergenos_ok(v_ale) then raise exception 'Alérgeno fuera de la lista' using errcode = '22023'; end if;
  if nullif(c->>'foto_path', '') is not null
     and split_part(c->>'foto_path', '/', 1) || '/' || split_part(c->>'foto_path', '/', 2)
         <> coalesce(p_local, 'base') || '/' || p_receta::text then
    raise exception 'La foto tiene que estar en <ámbito>/<receta>/' using errcode = '22023';
  end if;
  if v_rec.tipo = 'reventa' and jsonb_array_length(v_lin) > 1 then
    raise exception 'Una receta de reventa tiene una sola línea' using errcode = '22023';
  end if;
  -- sub-recetas: existen, son preparaciones y no son la misma receta; sin ciclos ni más de 4 niveles
  select coalesce(array_agg((e->>'subreceta_id')::uuid), '{}') into v_subs
    from jsonb_array_elements(v_lin) e where nullif(e->>'subreceta_id', '') is not null;
  if v_rec.tipo = 'reventa' and cardinality(v_subs) > 0 then
    raise exception 'Una receta de reventa es un insumo que se vende tal cual (sin sub-receta)' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_subs) s left join public.inv_recetas r on r.id = s
              where r.id is null or r.tipo <> 'preparacion') then
    raise exception 'Una sub-receta tiene que ser una preparación existente' using errcode = '22023';
  end if;
  v_motivo := public._recetario_arbol_error(p_receta, p_local, v_subs);
  if v_motivo is not null then
    raise exception 'Sub-recetas: % (máximo 4 niveles, sin ciclos)', v_motivo using errcode = '22023';
  end if;

  if p_version is null then
    select * into v_ver from public.inv_receta_versiones
     where receta_id = p_receta and coalesce(location_id, '') = coalesce(p_local, '') and creado_por = auth.uid()
       and estado = 'borrador' for update;
  else
    select * into v_ver from public.inv_receta_versiones where id = p_version for update;
    if not found or v_ver.receta_id <> p_receta or coalesce(v_ver.location_id, '') <> coalesce(p_local, '') then
      raise exception 'Esa versión no es de esta receta y ámbito' using errcode = '22023';
    end if;
    if v_ver.estado <> 'borrador' or v_ver.creado_por <> auth.uid() then
      raise exception 'Solo se guarda un borrador propio (una versión publicada no cambia)' using errcode = '42501';
    end if;
  end if;

  if v_ver.id is null then
    insert into public.inv_receta_versiones (receta_id, location_id, creado_por) values (p_receta, p_local, auth.uid())
    returning id into v_id;
  else
    v_id := v_ver.id;
  end if;
  update public.inv_receta_versiones set
    metodo = nullif(btrim(c->>'metodo'), ''), prep_min = (c->>'prep_min')::integer, coccion_min = (c->>'coccion_min')::integer,
    rinde_cantidad = (c->>'rinde_cantidad')::numeric, rinde_unidad = nullif(c->>'rinde_unidad', ''),
    porcion_texto = nullif(btrim(c->>'porcion_texto'), ''), presentacion = nullif(btrim(c->>'presentacion'), ''),
    decoracion = nullif(btrim(c->>'decoracion'), ''), notas = nullif(btrim(c->>'notas'), ''),
    pasos = coalesce(c->'pasos', '[]'), pcc = coalesce(c->'pcc', '[]'), alergenos = v_ale,
    foto_path = nullif(c->>'foto_path', ''), nota_cambio = nullif(btrim(c->>'nota_cambio'), ''), actualizado_en = now()
   where id = v_id;
  delete from public.inv_receta_lineas where version_id = v_id;
  for x in select value from jsonb_array_elements(v_lin) with ordinality order by ordinality loop
    insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad, escala, nota)
    values (v_id, (select count(*) from public.inv_receta_lineas where version_id = v_id),
            nullif(x->>'insumo_id', '')::uuid, nullif(x->>'subreceta_id', '')::uuid, (x->>'cantidad')::numeric,
            x->>'unidad', coalesce((x->>'escala')::boolean, true), nullif(btrim(x->>'nota'), ''));
  end loop;
  return v_id;
end $$;

-- 7.9 Descartar MI borrador.
create or replace function public.recetario_borrador_descartar(p_version uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_receta_versiones;
begin
  select * into v from public.inv_receta_versiones where id = p_version for update;
  if not found then return; end if;
  if v.estado <> 'borrador' or v.creado_por <> auth.uid() or not public._recetario_puede_escribir(v.location_id) then
    raise exception 'Solo se descarta un borrador propio' using errcode = '42501';
  end if;
  delete from public.inv_receta_versiones where id = p_version;
end $$;

-- 7.10 Publicar. Base: solo owner; local: owner o su manager. Mismo contenido que la última publicada del ámbito = la
-- misma versión (el borrador se descarta). Devuelve { version_id, numero, resultado: publicada | ya_publicada | sin_cambios }.
create or replace function public.recetario_version_publicar(p_version uuid, p_vigente_desde timestamptz default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v public.inv_receta_versiones; v_rec public.inv_recetas; v_huella text; v_ult public.inv_receta_versiones;
  v_desde timestamptz := coalesce(p_vigente_desde, now()); v_n int; v_falta text[]; v_motivo text;
begin
  select * into v from public.inv_receta_versiones where id = p_version;
  if not found then raise exception 'No existe esa versión' using errcode = '22023'; end if;
  if not public._recetario_puede_escribir(v.location_id) then
    raise exception 'Sin permiso para publicar en ese ámbito (base: solo owner; local: owner o su manager)' using errcode = '42501';
  end if;
  if v.estado = 'publicada' then
    return jsonb_build_object('version_id', v.id, 'numero', v.numero, 'resultado', 'ya_publicada');
  end if;
  if v.estado <> 'borrador' then raise exception 'Solo se publica un borrador' using errcode = '22023'; end if;
  -- una publicación a la vez por receta (numeración y huella)
  select * into v_rec from public.inv_recetas where id = v.receta_id for update;
  select * into v from public.inv_receta_versiones where id = p_version for update;
  if v.estado <> 'borrador' then
    return jsonb_build_object('version_id', v.id, 'numero', v.numero, 'resultado', 'ya_publicada');
  end if;
  if v_desde < now() - interval '1 minute' then
    raise exception 'vigente_desde no puede ser pasada' using errcode = '22023';
  end if;
  select count(*) into v_n from public.inv_receta_lineas where version_id = v.id;
  if v_rec.tipo = 'reventa' and (v_n <> 1 or exists (select 1 from public.inv_receta_lineas where version_id = v.id and insumo_id is null)) then
    raise exception 'Una receta de reventa se publica con exactamente una línea de insumo' using errcode = '22023';
  end if;
  if v_n = 0 then raise exception 'Sin ingredientes no se publica' using errcode = '22023'; end if;
  if v_rec.tipo = 'preparacion'
     and (v.rinde_cantidad is null or (select base from public._recetario_unidad(v.rinde_unidad)) is null) then
    raise exception 'Una preparación se publica con su rinde (cantidad y unidad que costea)' using errcode = '22023';
  end if;
  v_motivo := public._recetario_arbol_error(v.receta_id, v.location_id,
                (select coalesce(array_agg(subreceta_id), '{}') from public.inv_receta_lineas where version_id = v.id and subreceta_id is not null));
  if v_motivo is not null then raise exception 'Sub-recetas: %', v_motivo using errcode = '22023'; end if;
  if v.alergenos is not null then
    select coalesce(array_agg(a order by a), '{}') into v_falta
      from unnest(public._recetario_alergenos_derivados(v.id)) a where not (a = any (v.alergenos));
    if cardinality(v_falta) > 0 then
      raise exception 'Alérgenos sin declarar que vienen de los ingredientes: % (agregarlos o corregir el insumo)',
        array_to_string(v_falta, ', ') using errcode = '22023';
    end if;
  end if;
  v_huella := public._recetario_huella(v.id);
  select * into v_ult from public.inv_receta_versiones
   where receta_id = v.receta_id and coalesce(location_id, '') = coalesce(v.location_id, '') and estado = 'publicada'
   order by numero desc limit 1;
  if v_ult.id is not null and v_ult.huella = v_huella then
    delete from public.inv_receta_versiones where id = v.id;          -- borrador idéntico: no hay versión nueva
    return jsonb_build_object('version_id', v_ult.id, 'numero', v_ult.numero, 'resultado', 'sin_cambios');
  end if;
  update public.inv_receta_versiones set estado = 'publicada', numero = coalesce(v_ult.numero, 0) + 1,
         vigente_desde = v_desde, huella = v_huella, publicado_por = auth.uid(), publicado_en = now(), actualizado_en = now()
   where id = v.id;
  return jsonb_build_object('version_id', v.id, 'numero', coalesce(v_ult.numero, 0) + 1, 'resultado', 'publicada');
end $$;

do $grants_rpc$
declare f text;
begin
  foreach f in array array['public.recetario_categoria_guardar(uuid,text,text,integer,boolean)',
                           'public.recetario_insumo_guardar(uuid,text,text,text[],boolean)',
                           'public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)',
                           'public.recetario_local_activar(uuid,text,boolean)',
                           'public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)',
                           'public.recetario_borrador_descartar(uuid)',
                           'public.recetario_version_publicar(uuid,timestamptz)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  foreach f in array array['public._recetario_arbol_error(uuid,text,uuid[])', 'public._recetario_huella(uuid)',
                           'public._recetario_alergenos_derivados(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $grants_rpc$;

comment on table public.inv_recetas is '246: receta (identidad estable, común a la marca). Sin plata. Escribe solo recetario_receta_guardar.';
comment on table public.inv_receta_versiones is '246: versión de una receta, base (location_id null) o variante de un local. Publicada = inmutable (trigger). Sin plata.';
comment on table public.inv_receta_lineas is '246: ingrediente de una versión: insumo O sub-receta (exactamente uno). Sin merma ni plata.';
comment on table public.inv_receta_insumos is '246: glosario de insumos de receta, común a la marca (D-XML-1). Sin plata.';
comment on table public.inv_receta_categorias is '246: categorías del recetario por área.';
comment on table public.inv_receta_local is '246: qué recetas se hacen en qué local.';
