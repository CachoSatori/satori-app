-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 311 · Alérgenos: «sin confirmar» no es «no tiene»                                       ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Es seguridad de los clientes.
-- Problema: `inv_receta_insumos.alergenos` (246) vacío quiere decir «ninguno», y nadie miró la mayoría de esas listas.
--
-- Qué cambia:
--   1. Marca en el ingrediente: `alergenos_revisado_en` y `alergenos_revisado_por`. Las dos nulas = SIN CONFIRMAR. Todo lo
--      existente arranca sin confirmar, también lo que ya tiene alérgenos cargados (los sigue mostrando).
--   2. La marca vale para esa lista y ese nombre: si cambia una de las dos cosas (pantalla, función o script), se cae sola.
--      Lo hace el disparador de la 246 (`_recetario_insumo_cambio`), que además anota confirmar y quitar.
--      Por eso `recetario_insumo_guardar` NO cambia: crear o editar un ingrediente nunca lo confirma.
--   3. `recetario_insumo_alergenos_confirmar`: la única que confirma un ingrediente. Solo el owner, que es quien hoy cambia uno del
--      glosario (246 y 292): no se agrega ningún permiso. Pide el nombre y la lista que se estaban viendo.
--   4. **«Ninguno» nunca sale de contar ingredientes.** Una ficha queda confirmada solo si el owner DECLARÓ sus alérgenos para esa
--      versión (`recetario_alergenos_declarar`), viendo ingredientes, pasos, cuidados y notas. Lo declarado se cae solo si cambia una
--      versión o un ingrediente de adentro, o si un borrador, una variante de local o una revisión enviada suma un alérgeno.
--   5. Búsqueda de palabras en los textos (`_recetario_alergenos_palabras`): si nombran uno que no está en la lista, se avisa y no se
--      puede declarar «ninguno». Es una ayuda: que no encuentre nada no prueba nada.
--   6. `recetario_version_publicar`: una ficha que DECLARA su lista al publicarse no pasa si falta confirmar algo, también adentro de sus
--      preparaciones, o si dice «ninguno» y el texto nombra uno (P0311). Con los alérgenos «por confirmar» (null, D7: todas las de
--      hoy) se publica como hasta ahora y se lee «falta confirmar».
--   7. `recetario_importar_lote`: aunque la ficha de Drive diga «revisados», si falta confirmar algo queda en borrador «por completar»
--      con la duda `alergenos_sin_confirmar`. Importar nunca confirma ni declara.
--   8. `_recetario_alergenos_derivados` (246) tomaba la última versión publicada de la preparación aunque estuviera deshecha: con
--      la que vale hoy llevando maní se podía declarar «ninguno». Ahora sale de las mismas versiones que el punto 9.
--
-- Qué se mira (`_recetario_alergenos_versiones`, la única definición; la usa todo lo de acá): lo publicado que vale hoy (292), lo que
-- empieza después, las variantes de cada local, los borradores vivos y lo que el jefe envió y todavía no se resolvió. Baja por
-- `subreceta_id` sin tope de niveles (corta los ciclos). Falta (`_recetario_alergenos_faltan`): un ingrediente sin confirmar o nuevo, una
-- preparación sin publicar o una duda del jefe sin resolver.
--
-- No toca: versiones publicadas (siguen inmutables; las que ya están no se despublican), caja (I5), permisos, stock ni sagrados.
-- Sin pg_net. No depende de la 308, la 309 ni la 310. Las 4 funciones que cambian llevan guarda md5; publicar e importar se editan por trozo.
-- Tabla nueva: inv_receta_alergenos_declaraciones (solo por funciones).
-- Vuelta atrás: scripts/sql/311_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/311_pruebas.sql (+ .py).

begin;

do $guarda311$
declare v_mal text;
begin
  if to_regprocedure('public._recetario_vigente(uuid,text,date)') is null or to_regclass('public.inv_receta_retiros') is null
     or to_regclass('public.inv_receta_propuestas') is null then
    raise exception '311: falta la 292 (recetario): se para sin tocar nada';
  end if;
  if to_regprocedure('public.recetario_alergenos()') is not null
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_receta_insumos'
                   and column_name like 'alergenos_revisado%') then
    raise exception '311: lo de la 311 ya existe: se para sin tocar nada';
  end if;
  select string_agg(x.f, ', ') into v_mal
    from (values ('public._recetario_insumo_cambio()', '60347f4be1e60b6a2f9bb6f13cc68b49'),
                 ('public._recetario_alergenos_derivados(uuid)', 'e72e7d9901cc8df2d47c4608fb2c1722'),
                 ('public.recetario_version_publicar(uuid,timestamptz)', '33670582b89651cb1bdc000ea94bf9ae'),
                 ('public.recetario_importar_lote(jsonb)', '79c26ee4bb43488512581416e3dd4287')) x(f, h)
    left join pg_proc p on p.oid = to_regprocedure(x.f)
   where p.oid is null or md5(p.prosrc) <> x.h or not p.prosecdef;
  if v_mal is not null then
    raise exception '311: no son las esperadas: %. Se para sin tocar nada', v_mal;
  end if;
end $guarda311$;

-- ── 1. La marca ─────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.inv_receta_insumos
  add column alergenos_revisado_en  timestamptz,
  add column alergenos_revisado_por uuid references auth.users (id),
  add constraint inv_receta_insumos_revisado_check check ((alergenos_revisado_en is null) = (alergenos_revisado_por is null));
comment on column public.inv_receta_insumos.alergenos is
  '311: con alergenos_revisado_en nulo, la lista está SIN CONFIRMAR: vacía no quiere decir «ninguno».';
comment on column public.inv_receta_insumos.alergenos_revisado_en is
  '311: cuándo una persona confirmó la lista de alérgenos. null = sin confirmar. Se cae sola si cambia la lista o el nombre.';

alter table public.inv_receta_insumo_cambios drop constraint inv_receta_insumo_cambios_campo_check;
alter table public.inv_receta_insumo_cambios add constraint inv_receta_insumo_cambios_campo_check
  check (campo in ('nombre', 'unidad_base', 'alergenos', 'activo', 'alergenos_revisado'));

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
  -- 311: la confirmación vale para esa lista y ese nombre. Cambió una de las dos sin confirmar de nuevo → sin confirmar.
  if new.alergenos_revisado_en is not distinct from old.alergenos_revisado_en
     and (not (new.alergenos <@ old.alergenos and old.alergenos <@ new.alergenos)
          or lower(btrim(new.nombre)) <> lower(btrim(old.nombre))) then
    new.alergenos_revisado_en := null;
    new.alergenos_revisado_por := null;
  end if;
  insert into public.inv_receta_insumo_cambios (insumo_id, campo, antes, despues, en_uso, hecho_por)
  select old.id, c.campo, c.antes, c.despues, v_uso, auth.uid()
    from (values ('nombre', old.nombre, new.nombre),
                 ('unidad_base', old.unidad_base, new.unidad_base),
                 ('alergenos', array_to_string(old.alergenos, ','), array_to_string(new.alergenos, ',')),
                 ('activo', old.activo::text, new.activo::text),
                 ('alergenos_revisado', coalesce(old.alergenos_revisado_en::text, 'sin confirmar'),
                                        coalesce(new.alergenos_revisado_en::text, 'sin confirmar'))) c(campo, antes, despues)
   where c.antes is distinct from c.despues;
  return new;
end $$;

-- Lo que el owner declaró de una ficha publicada. Solo inserta; lo único que cambia es «quitada» (una vez).
create table public.inv_receta_alergenos_declaraciones (
  id              bigint      generated always as identity primary key,
  receta_id       uuid        not null references public.inv_recetas (id),
  version_id      uuid        not null references public.inv_receta_versiones (id),
  alergenos       text[]      not null check (public._recetario_alergenos_ok(alergenos)),   -- la lista entera; {} = ninguno
  texto_visto     text[]      not null default '{}' check (public._recetario_alergenos_ok(texto_visto)),  -- los nombra el texto y no los tiene
  dudas_resueltas uuid[]      not null default '{}',    -- revisiones publicadas cuya duda se resolvió al declarar
  huella          text        not null,                 -- versiones e ingredientes que se estaban viendo
  declarado_por   uuid        not null references auth.users (id),
  declarado_en    timestamptz not null default now(),
  quitada_por     uuid        references auth.users (id),
  quitada_en      timestamptz,
  check ((quitada_en is null) = (quitada_por is null))
);
create index inv_receta_alergenos_declaraciones_receta_idx on public.inv_receta_alergenos_declaraciones (receta_id, id desc) where quitada_en is null;
alter table public.inv_receta_alergenos_declaraciones enable row level security;
revoke all on table public.inv_receta_alergenos_declaraciones from public, anon, authenticated;
grant all on table public.inv_receta_alergenos_declaraciones to service_role;
comment on table public.inv_receta_alergenos_declaraciones is
  'Mig 311. Alérgenos que el owner declaró para una versión publicada, viendo pasos y notas. Vale mientras no cambie nada de adentro. Escribe solo recetario_alergenos_declarar / _declaracion_quitar.';
create function public._recetario_declaracion_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' or old.quitada_en is not null or new.quitada_en is null
     or (new.receta_id, new.version_id, new.alergenos, new.texto_visto, new.dudas_resueltas, new.huella, new.declarado_por, new.declarado_en)
        is distinct from (old.receta_id, old.version_id, old.alergenos, old.texto_visto, old.dudas_resueltas, old.huella, old.declarado_por, old.declarado_en) then
    raise exception 'inv_receta_alergenos_declaraciones: no se borra ni se cambia (solo se quita, una vez)' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._recetario_declaracion_candado() from public, anon, authenticated;
create trigger trg_inv_receta_alergenos_declaraciones_candado before update or delete on public.inv_receta_alergenos_declaraciones
  for each row execute function public._recetario_declaracion_candado();
create trigger trg_inv_receta_alergenos_declaraciones_sin_truncate before truncate on public.inv_receta_alergenos_declaraciones
  for each statement execute function public._recetario_sin_truncate();

-- ── 2. Qué se mira y qué falta (la única definición) ────────────────────────────────────────────────────────────────
-- Las palabras que nombran un alérgeno en un texto. Es una AYUDA para quien declara: encuentra de más («sin maní») y puede no
-- encontrar (otro nombre, mal escrito). La leche de coco y las harinas sin gluten no cuentan.
create function public._recetario_alergenos_palabras(p_texto text)
returns text[] language sql immutable set search_path = public, pg_temp as $$
  with t as materialized (
    select regexp_split_to_array(regexp_replace(regexp_replace(translate(lower(normalize(coalesce(p_texto, ''))), 'áéíóúüñ', 'aeiouun'),
      '(leche|crema|nata|agua) de coco|coconut (milk|cream)|harina de (arroz|maiz|yuca|coco)', ' ', 'g'),
      'frutos? (secos?|de cascara)', ' frutosdecascara ', 'g'), '[^a-z]+') as x
  )
  select coalesce(array_agg(w.a order by w.a), '{}') from t, (values
    ('gluten', 'gluten trigo harina harinas pan panes panko cebada centeno avena cerveza cervezas fideo fideos pasta pastas ramen udon soba wonton wontons gyoza gyozas tempura galleta galletas semola flour wheat bread beer'),
    ('crustaceos', 'crustaceo crustaceos camaron camarones langosta langostas langostino langostinos cangrejo cangrejos kani surimi jaiba jaibas marisco mariscos shrimp shrimps crab crabs lobster lobsters shellfish'),
    ('huevo', 'huevo huevos yema yemas clara claras mayonesa mayo tamago aioli alioli merengue egg eggs'),
    ('pescado', 'pescado pescados atun salmon corvina dashi hondashi katsuobushi anchoa anchoas anguila unagi masago tobiko ikura sardina sardinas fish tuna'),
    ('mani', 'mani manies cacahuate cacahuates cacahuete cacahuetes peanut peanuts'),
    ('soja', 'soja soya soy shoyu tamari tofu miso edamame edamames teriyaki ponzu'),
    ('lacteos', 'lacteo lacteos lactosa leche leches crema cremas queso quesos mantequilla mantequillas margarina margarinas yogures yogur yogurt nata natas natilla helado helados parmesano mozzarella ricotta philadelphia suero milk cream cheese butter'),
    ('frutos_de_cascara', 'frutosdecascara nuez nueces almendra almendras maranon maranones avellana avellanas pistacho pistachos macadamia macadamias pecana pecanas nut nuts almond almonds cashew cashews'),
    ('apio', 'apio apios celery'),
    ('mostaza', 'mostaza mostazas dijon mustard'),
    ('sesamo', 'sesamo ajonjoli tahin tahini gomasio furikake togarashi sesame'),
    ('sulfitos', 'sulfito sulfitos vino vinos wine'),
    ('altramuces', 'altramuz altramuces lupino lupinos chochos'),
    ('moluscos', 'molusco moluscos marisco mariscos pulpo pulpos calamar calamares almeja almejas mejillon mejillones ostra ostras ostiones vieira vieiras caracoles oyster oysters octopus squid clam clams shellfish')
  ) w(a, p) where t.x && string_to_array(w.p, ' ')
$$;

-- Lo que el jefe ya envió y no se publicó ni se descartó.
create function public._recetario_alergenos_enviadas()
returns setof public.inv_receta_propuestas language sql stable security definer set search_path = public, pg_temp as $$
  select * from public.inv_receta_propuestas where enviado_en is not null and estado in ('abierta', 'enviada', 'devuelta')
$$;

-- Las versiones de una receta que cuentan en un local (null = la base: mira también las variantes de cada local). Publicadas: la que
-- vale hoy y las que empiezan después. Además, siempre, los borradores vivos y lo que el jefe envió (su id hace de versión). Sin nada
-- de eso, la última publicada aunque esté retirada. Siempre devuelve al menos una fila (versión null = sin escribir).
create function public._recetario_alergenos_versiones(p_receta uuid, p_local text)
returns table (version_id uuid, publicada boolean, hay_publicada boolean) language sql stable security definer set search_path = public, pg_temp as $$
  with loc as (
    select p_local as l
    union
    select v.location_id from public.inv_receta_versiones v
     where p_local is null and v.receta_id = p_receta and v.estado = 'publicada' and v.location_id is not null
  ), pub as (
    select x.id from (select public._recetario_vigente(p_receta, loc.l, public._recetario_hoy()) as id from loc) x where x.id is not null
    union
    select v.id from public.inv_receta_versiones v
     where v.receta_id = p_receta and v.estado = 'publicada' and v.vigente_desde > now()
       and (v.location_id is null or p_local is null or v.location_id = p_local)
       and not exists (select 1 from public.inv_receta_retiros t where t.version_id = v.id and t.anulado_en is null)
  ), vivo as (
    select v.id from public.inv_receta_versiones v
     where v.receta_id = p_receta and v.estado in ('borrador', 'propuesta')
       and (v.location_id is null or p_local is null or v.location_id = p_local)
    union all
    select e.id from public._recetario_alergenos_enviadas() e where e.receta_id = p_receta and (p_local is null or e.location_id = p_local)
  )
  select id, true, true from pub
  union all
  select id, false, exists (select 1 from pub) from vivo
  union all
  select (select v.id from public.inv_receta_versiones v
           where v.receta_id = p_receta and v.estado = 'publicada' and (v.location_id is null or v.location_id = p_local)
           order by v.numero desc limit 1), false, false
   where not exists (select 1 from pub) and not exists (select 1 from vivo)
$$;

-- Las líneas de cada versión y de cada revisión enviada. `nuevo` = ingrediente que el jefe escribió y no está en el glosario.
create function public._recetario_alergenos_lineas()
returns table (version_id uuid, insumo_id uuid, subreceta_id uuid, nuevo text) language sql stable security definer set search_path = public, pg_temp as $$
  select l.version_id, l.insumo_id, l.subreceta_id, null::text from public.inv_receta_lineas l
  union all
  select e.id, nullif(x->>'insumo_id', '')::uuid, nullif(x->>'subreceta_id', '')::uuid, x->'insumo_nuevo'->>'nombre'
    from public._recetario_alergenos_enviadas() e
    cross join lateral jsonb_array_elements(case when jsonb_typeof(e.contenido->'lineas') = 'array' then e.contenido->'lineas' else '[]'::jsonb end) x
$$;

-- Dudas del jefe sin resolver: las de lo enviado, y las de lo publicado que nadie resolvió al declarar. `version_id` = de qué son.
create function public._recetario_alergenos_dudas()
returns table (version_id uuid, propuesta uuid, receta_id uuid, publicada boolean, textos text[]) language sql stable security definer set search_path = public, pg_temp as $$
  select case when p.estado = 'publicada' then p.version_publicada else p.id end, p.id, p.receta_id, p.estado = 'publicada',
         array(select d->>'texto' from jsonb_array_elements(p.contenido->'dudas') d)
    from public.inv_receta_propuestas p
   where jsonb_typeof(p.contenido->'dudas') = 'array' and jsonb_array_length(p.contenido->'dudas') > 0
     and ((p.enviado_en is not null and p.estado in ('abierta', 'enviada', 'devuelta'))
          or (p.estado = 'publicada'
              and not exists (select 1 from public.inv_receta_alergenos_declaraciones d where d.quitada_en is null and p.id = any (d.dudas_resueltas))))
$$;

-- Todo lo escrito de cada versión o revisión enviada, por partes: nombre, pasos, cuidado y el resto (notas, presentación, líneas).
create function public._recetario_alergenos_textos(p_versiones uuid[])
returns table (version_id uuid, receta_id uuid, pasos text[], cuidado text[], notas text[]) language sql stable security definer set search_path = public, pg_temp as $$
  select v.id, v.receta_id,
         array(select t.v from jsonb_array_elements(v.pasos) with ordinality e(x, n), jsonb_each_text(case when jsonb_typeof(e.x) = 'object' then e.x else jsonb_build_object('texto', e.x) end) t(k, v)
                where t.k <> 'minutos' and t.v is not null order by e.n),
         array(select t.v from jsonb_array_elements(v.pcc) with ordinality e(x, n), jsonb_each_text(case when jsonb_typeof(e.x) = 'object' then e.x else jsonb_build_object('texto', e.x) end) t(k, v)
                where t.v is not null order by e.n),
         array_remove(array[v.metodo, v.porcion_texto, v.presentacion, v.decoracion, v.notas, v.nota_cambio], null)
           || array(select l.nota from public.inv_receta_lineas l where l.version_id = v.id and l.nota is not null order by l.orden)
    from public.inv_receta_versiones v where v.id = any (p_versiones)
  union all
  select e.id, e.receta_id, '{}', '{}',
         array_remove(array[e.contenido->>'nota'], null)
           || array(select t from jsonb_array_elements(case when jsonb_typeof(e.contenido->'lineas') = 'array' then e.contenido->'lineas' else '[]'::jsonb end) x,
                                  unnest(array[x->>'nota', x->'insumo_nuevo'->>'nombre']) t where t is not null)
    from public._recetario_alergenos_enviadas() e where e.id = any (p_versiones)
$$;

-- Todas las versiones a las que se llega desde cada raíz, bajando por las preparaciones (raíz i = p_raices[i], versión
-- p_versiones[i]). `sin_publicar` = la preparación por la que se llegó a algo que no tiene nada publicado (o sin escribir: versión
-- null). `vivo` = se llegó por un borrador o por algo que envió el jefe.
create function public._recetario_alergenos_arbol(p_raices uuid[], p_versiones uuid[], p_local text)
returns table (raiz uuid, version_id uuid, sin_publicar uuid, vivo boolean) language sql stable security definer set search_path = public, pg_temp as $$
  with recursive l as materialized (
    select distinct x.version_id, x.subreceta_id from public._recetario_alergenos_lineas() x where x.subreceta_id is not null
  ), m as materialized (
    select s.id as sub, x.version_id, x.publicada, x.hay_publicada
      from (select distinct l.subreceta_id as id from l) s
      cross join lateral public._recetario_alergenos_versiones(s.id, p_local) x
  ), a (raiz, version_id, sin_publicar, vivo) as (
    select r.raiz, r.version_id, null::uuid, not exists (select 1 from public.inv_receta_versiones v where v.id = r.version_id and v.estado = 'publicada')
      from unnest(p_raices, p_versiones) r(raiz, version_id)
    union
    select a.raiz, m.version_id, case when not m.hay_publicada then m.sub end, a.vivo or not m.publicada
      from a join l on l.version_id = a.version_id
      join m on m.sub = l.subreceta_id
  )
  select a.raiz, a.version_id, a.sin_publicar, a.vivo from a
$$;

create function public._recetario_alergenos_faltan(p_raices uuid[], p_versiones uuid[], p_local text)
returns table (raiz uuid, tipo text, id uuid, nombre text) language sql stable security definer set search_path = public, pg_temp as $$
  with a as materialized (select distinct t.raiz, t.version_id, t.sin_publicar from public._recetario_alergenos_arbol(p_raices, p_versiones, p_local) t),
  l as materialized (select * from public._recetario_alergenos_lineas())
  select distinct a.raiz, 'insumo', i.id, i.nombre
    from a join l on l.version_id = a.version_id join public.inv_receta_insumos i on i.id = l.insumo_id
   where i.alergenos_revisado_en is null
  union all
  select distinct a.raiz, 'insumo', null::uuid, l.nuevo from a join l on l.version_id = a.version_id where l.nuevo is not null
  union all
  select distinct a.raiz, 'preparacion', r.id, r.nombre from a join public.inv_recetas r on r.id = a.sin_publicar
  union all
  select distinct a.raiz, 'dudas', r.id, r.nombre
    from a join public._recetario_alergenos_dudas() d on d.version_id = a.version_id join public.inv_recetas r on r.id = d.receta_id
$$;

-- Lo que se sabe que contiene lo que lleva una versión (246, misma firma y permisos). Cambia de dónde sale: las versiones que
-- cuentan de verdad, nunca una deshecha.
create or replace function public._recetario_alergenos_derivados(p_version uuid)
returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  with a as materialized (
    select distinct t.version_id from public.inv_receta_versiones v
      cross join lateral public._recetario_alergenos_arbol(array[v.id], array[v.id], v.location_id) t where v.id = p_version
  )
  select coalesce(array_agg(distinct x.a order by x.a), '{}')
    from (select unnest(i.alergenos) as a from a join public._recetario_alergenos_lineas() l on l.version_id = a.version_id
            join public.inv_receta_insumos i on i.id = l.insumo_id
          union
          select unnest(w.alergenos) from a join public.inv_receta_versiones w on w.id = a.version_id where w.id <> p_version) x
$$;

-- ¿Por qué no se puede publicar esta versión declarando su lista? null = se puede. (Con la lista «por confirmar» no se pregunta.)
create function public._recetario_alergenos_freno(p_version uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  with v as (select * from public.inv_receta_versiones where id = p_version),
  f as (select distinct x.nombre from v cross join lateral public._recetario_alergenos_faltan(array[v.id], array[v.id], v.location_id) x order by 1 limit 5),
  t as (select distinct unnest(public._recetario_alergenos_palabras(concat_ws(' · ', r.nombre, array_to_string(x.pasos, ' · '), array_to_string(x.cuidado, ' · '), array_to_string(x.notas, ' · ')))) as a
          from v cross join lateral public._recetario_alergenos_textos(array(select z.version_id from public._recetario_alergenos_arbol(array[v.id], array[v.id], v.location_id) z)) x
          join public.inv_recetas r on r.id = x.receta_id
         where v.alergenos = '{}')
  select nullif(concat_ws('; ', 'falta confirmar ' || (select string_agg(f.nombre, ', ') from f),
                                'el texto nombra ' || (select string_agg(t.a, ', ' order by t.a) from t)), '')
$$;

-- El estado de cada ficha de la base (o de una). `huella` = qué versiones publicadas e ingredientes la arman hoy.
-- Confirmada: publicada, con una declaración del owner para esa versión y esa huella, sin nada que falte, y donde ni lo conocido ni lo
-- que nombra el texto (borradores, variantes y enviadas incluidas) se sale de lo declarado. «Ninguno» no admite ninguna palabra.
create function public._recetario_alergenos_estado(p_receta uuid default null)
returns table (receta uuid, publicada boolean, version_id uuid, huella text, contiene text[], en_texto text[], faltan integer,
               preparaciones integer, dudas boolean, declarado text[], declaracion bigint, declarado_en timestamptz, confirmada boolean,
               insumos uuid[])
language sql stable security definer set search_path = public, pg_temp as $$
  with w as materialized (
    select r.id, x.version_id, x.hay_publicada
      from public.inv_recetas r cross join lateral public._recetario_alergenos_versiones(r.id, null) x where p_receta is null or r.id = p_receta
  ), v as (
    select w.id, bool_or(w.hay_publicada) as publicada from w group by w.id
  ), k as materialized (
    select array_agg(w.id) as raices, array_agg(w.version_id) as versiones from w where w.version_id is not null
  ), a as materialized (
    select t.raiz, t.version_id, bool_and(t.vivo) as vivo
      from k cross join lateral public._recetario_alergenos_arbol(k.raices, k.versiones, null) t where t.version_id is not null group by 1, 2
  ), i as materialized (
    select distinct a.raiz, a.vivo, n.id, n.alergenos, n.alergenos_revisado_en
      from a join public._recetario_alergenos_lineas() l on l.version_id = a.version_id join public.inv_receta_insumos n on n.id = l.insumo_id
  ), c as (
    select x.raiz, array_agg(distinct x.a order by x.a) as l
      from (select i.raiz, unnest(i.alergenos) as a from i
            union all select a.raiz, unnest(z.alergenos) from a join public.inv_receta_versiones z on z.id = a.version_id) x group by x.raiz
  ), p as materialized (
    select t.version_id, public._recetario_alergenos_palabras(concat_ws(' · ', r.nombre, array_to_string(t.pasos, ' · '), array_to_string(t.cuidado, ' · '), array_to_string(t.notas, ' · '))) as l
      from public._recetario_alergenos_textos(array(select distinct a.version_id from a)) t join public.inv_recetas r on r.id = t.receta_id
    union all
    select d.version_id, public._recetario_alergenos_palabras(array_to_string(d.textos, ' · ')) from public._recetario_alergenos_dudas() d
  ), t as (
    select a.raiz, array_agg(distinct x.a order by x.a) as l from a join p on p.version_id = a.version_id cross join lateral unnest(p.l) x(a) group by a.raiz
  ), f as (
    select z.raiz, count(*) filter (where z.tipo = 'insumo')::int as insumos, count(*) filter (where z.tipo = 'preparacion')::int as preparaciones,
           bool_or(z.tipo = 'dudas') as dudas
      from k cross join lateral public._recetario_alergenos_faltan(k.raices, k.versiones, null) z group by z.raiz
  ), h as (
    select x.raiz, md5(string_agg(x.x, '|' order by x.x)) as huella
      from (select a.raiz, a.version_id::text as x from a where not a.vivo
            union
            select i.raiz, i.id::text || array_to_string(array(select unnest(i.alergenos) order by 1), ',') || coalesce(i.alergenos_revisado_en::text, '') from i where not i.vivo) x
     group by x.raiz
  ), e as (
    select v.id, v.publicada, case when v.publicada then public._recetario_vigente(v.id, null, public._recetario_hoy()) end as version_id, h.huella,
           coalesce(c.l, '{}') as contiene, coalesce(t.l, '{}') as en_texto, coalesce(f.insumos, 0) as faltan, coalesce(f.preparaciones, 0) as preparaciones,
           coalesce(f.dudas, false) as dudas, d.alergenos, d.id as declaracion, d.declarado_en, d.version_id as d_version, d.huella as d_huella, d.texto_visto
      from v left join h on h.raiz = v.id left join c on c.raiz = v.id left join t on t.raiz = v.id left join f on f.raiz = v.id
      left join lateral (select * from public.inv_receta_alergenos_declaraciones q where q.receta_id = v.id and q.quitada_en is null order by q.id desc limit 1) d on true
  )
  select e.id, e.publicada, e.version_id, e.huella, e.contiene, e.en_texto, e.faltan, e.preparaciones, e.dudas, e.alergenos, e.declaracion, e.declarado_en,
         coalesce(e.publicada and e.d_version = e.version_id and e.d_huella = e.huella and e.faltan = 0 and e.preparaciones = 0 and not e.dudas
                  and e.contiene <@ e.alergenos and e.en_texto <@ case when e.alergenos = '{}' then e.alergenos else e.alergenos || e.texto_visto end, false),
         array(select distinct i.id from i where i.raiz = e.id)
    from e
$$;

-- ── 3. Confirmar (solo owner) ───────────────────────────────────────────────────────────────────────────────────────
-- p_alergenos = la lista completa que se confirma ('{}' = ninguno). p_antes y p_nombre = lo que se veía. p_confirmado false = «Deshacer»:
-- deja esa lista y vuelve a «sin confirmar».
create function public.recetario_insumo_alergenos_confirmar(p_insumo uuid, p_alergenos text[], p_antes text[], p_nombre text,
                                                            p_confirmado boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_receta_insumos; v_lista text[];
begin
  if auth.uid() is null or coalesce(public._recetario_rol(), '') <> 'owner' then
    raise exception 'Los alérgenos de un ingrediente los confirma el dueño' using errcode = '42501';
  end if;
  if p_alergenos is null or p_antes is null or p_nombre is null or p_confirmado is null or not public._recetario_alergenos_ok(p_alergenos)
     or array_position(p_alergenos, null) is not null then
    raise exception 'Falta la lista de alérgenos o tiene uno que no existe' using errcode = '22023';
  end if;
  select * into v from public.inv_receta_insumos where id = p_insumo for update;
  if not found then raise exception 'No existe ese ingrediente' using errcode = '22023'; end if;
  if btrim(v.nombre) <> btrim(p_nombre) then
    raise exception 'Este ingrediente ahora se llama «%»: mirá la lista de nuevo', v.nombre using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct a order by a), '{}') into v_lista from unnest(p_alergenos) a;
  -- lo mismo otra vez (reintento sin respuesta): no cambia nada ni a quién lo confirmó
  if (v.alergenos_revisado_en is not null) = p_confirmado and v.alergenos <@ v_lista and v_lista <@ v.alergenos then
    return jsonb_build_object('id', v.id, 'confirmado', p_confirmado, 'repetido', true);
  end if;
  if not (v.alergenos <@ p_antes and p_antes <@ v.alergenos) then
    raise exception 'Otra persona cambió los alérgenos de este ingrediente: mirá la lista de nuevo' using errcode = '22023';
  end if;
  update public.inv_receta_insumos
     set alergenos = v_lista,
         alergenos_revisado_en = case when p_confirmado then clock_timestamp() end,
         alergenos_revisado_por = case when p_confirmado then auth.uid() end
   where id = v.id;
  return jsonb_build_object('id', v.id, 'confirmado', p_confirmado, 'repetido', false);
end $$;

-- ── 4. Lectura para gerencia y declaración del owner ─────────────────────────────────────────────────────────────────
create function public._recetario_alergenos_gerencia()
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), '');
begin
  if v_rol not in ('owner', 'contador', 'manager') or cardinality(public._recetario_mis_locales()) = 0 then
    raise exception 'Los alérgenos del recetario los ve gerencia' using errcode = '42501';
  end if;
  return v_rol;
end $$;

create function public.recetario_alergenos()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := public._recetario_alergenos_gerencia();
begin
  return (
    with e as materialized (
      select z.*, r.nombre, r.activa from public._recetario_alergenos_estado() z join public.inv_recetas r on r.id = z.receta
    ), usos as (
      select u.id as insumo_id, count(*) as recetas, count(*) filter (where e.publicada) as publicadas
        from e cross join lateral unnest(e.insumos) u(id) where e.activa group by 1
    )
    select jsonb_build_object(
      'puede_confirmar', v_rol = 'owner',
      'insumos', coalesce((select jsonb_agg(jsonb_build_object(
          'id', i.id, 'nombre', i.nombre, 'alergenos', to_jsonb(i.alergenos), 'confirmado', i.alergenos_revisado_en is not null,
          'confirmado_en', i.alergenos_revisado_en, 'confirmado_por', p.full_name,
          'recetas', coalesce(usos.recetas, 0), 'publicadas', coalesce(usos.publicadas, 0))
          order by coalesce(usos.recetas, 0) desc, lower(i.nombre), i.id)
        from public.inv_receta_insumos i left join usos on usos.insumo_id = i.id
        left join public.profiles p on p.id = i.alergenos_revisado_por
       where i.activo or usos.insumo_id is not null), '[]'::jsonb),
      -- mientras no está confirmada, lo declarado antes también se muestra como conocido: nunca se pierde uno
      'fichas', coalesce((select jsonb_agg(jsonb_build_object(
          'receta', e.receta, 'nombre', e.nombre, 'activa', e.activa, 'publicada', e.publicada, 'confirmada', e.confirmada,
          'contiene', to_jsonb(case when e.confirmada then e.declarado
                                    else array(select distinct x from unnest(e.contiene || coalesce(e.declarado, '{}')) x order by x) end),
          'en_texto', to_jsonb(e.en_texto), 'faltan', e.faltan, 'preparaciones', e.preparaciones, 'dudas', e.dudas,
          'declarada_en', e.declarado_en) order by lower(e.nombre), e.receta) from e), '[]'::jsonb))
  );
end $$;

-- Una ficha para declarar: lo que lleva y TODO lo escrito, de ella y de lo que lleva adentro.
create function public.recetario_alergenos_ficha(p_receta uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := public._recetario_alergenos_gerencia(); e record; v_nodos uuid[];
begin
  select * into e from public._recetario_alergenos_estado(p_receta);
  if not found then raise exception 'No existe esa receta' using errcode = '22023'; end if;
  select array_agg(distinct t.version_id) into v_nodos
    from (select array_agg(p_receta) as r, array_agg(x.version_id) as v from public._recetario_alergenos_versiones(p_receta, null) x where x.version_id is not null) k
    cross join lateral public._recetario_alergenos_arbol(k.r, k.v, null) t where t.version_id is not null;
  return jsonb_build_object(
    'receta', p_receta, 'nombre', (select r.nombre from public.inv_recetas r where r.id = p_receta), 'puede_declarar', v_rol = 'owner',
    'publicada', e.publicada, 'version', e.version_id, 'huella', e.huella, 'confirmada', e.confirmada,
    'contiene', to_jsonb(e.contiene), 'declarado', to_jsonb(e.declarado), 'en_texto', to_jsonb(e.en_texto),
    'faltan', e.faltan, 'preparaciones', e.preparaciones,
    -- lo que nombran los textos, sin las dudas (cada duda dice lo suyo): la pantalla sabe qué deja de contar al resolverla
    'en_escrito', to_jsonb(array(select distinct x from public._recetario_alergenos_textos(v_nodos) t join public.inv_recetas r on r.id = t.receta_id
        cross join lateral unnest(public._recetario_alergenos_palabras(concat_ws(' · ', r.nombre, array_to_string(t.pasos, ' · '), array_to_string(t.cuidado, ' · '), array_to_string(t.notas, ' · ')))) x order by x)),
    'lleva', coalesce((select jsonb_agg(jsonb_build_object('nombre', x.nombre, 'alergenos', to_jsonb(x.alergenos), 'confirmado', x.ok) order by lower(x.nombre))
        from (select distinct i.nombre, i.alergenos, i.alergenos_revisado_en is not null as ok
                from public._recetario_alergenos_lineas() l join public.inv_receta_insumos i on i.id = l.insumo_id where l.version_id = any (v_nodos)
              union select distinct l.nuevo, '{}'::text[], false from public._recetario_alergenos_lineas() l where l.version_id = any (v_nodos) and l.nuevo is not null) x), '[]'::jsonb),
    'textos', coalesce((select jsonb_agg(jsonb_build_object('ficha', r.nombre, 'propia', t.receta_id = p_receta,
          'origen', case when z.id is null then 'enviada' when z.estado = 'publicada' then 'publicada' else 'borrador' end,
          'pasos', to_jsonb(t.pasos), 'cuidado', to_jsonb(t.cuidado), 'notas', to_jsonb(t.notas)) order by t.receta_id <> p_receta, lower(r.nombre), t.version_id)
        from public._recetario_alergenos_textos(v_nodos) t join public.inv_recetas r on r.id = t.receta_id
        left join public.inv_receta_versiones z on z.id = t.version_id), '[]'::jsonb),
    'dudas', coalesce((select jsonb_agg(jsonb_build_object('id', d.propuesta, 'ficha', r.nombre, 'publicada', d.publicada, 'textos', to_jsonb(d.textos),
          'nombra', to_jsonb(public._recetario_alergenos_palabras(array_to_string(d.textos, ' · ')))) order by lower(r.nombre), d.propuesta)
        from public._recetario_alergenos_dudas() d join public.inv_recetas r on r.id = d.receta_id where d.version_id = any (v_nodos)), '[]'::jsonb));
end $$;

-- El owner declara la lista ENTERA de una ficha publicada ('{}' = ninguno). p_version y p_huella = lo que se estaba viendo;
-- p_texto_visto = los que nombra el texto y dijo que no tiene (con «ninguno» no se admite); p_dudas = las del jefe que resolvió.
-- Se guarda y se vuelve a mirar con la definición de siempre: si no queda confirmada, no se guarda nada y dice por qué.
create function public.recetario_alergenos_declarar(p_receta uuid, p_version uuid, p_huella text, p_alergenos text[],
                                                    p_texto_visto text[] default '{}', p_dudas uuid[] default '{}')
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e record; v_lista text[]; v_id bigint;
begin
  if auth.uid() is null or coalesce(public._recetario_rol(), '') <> 'owner' then
    raise exception 'Los alérgenos de una ficha los declara el dueño' using errcode = '42501';
  end if;
  if p_alergenos is null or p_texto_visto is null or p_dudas is null or not public._recetario_alergenos_ok(p_alergenos)
     or not public._recetario_alergenos_ok(p_texto_visto) or array_position(p_alergenos, null) is not null or array_position(p_texto_visto, null) is not null then
    raise exception 'Falta la lista de alérgenos o tiene uno que no existe' using errcode = '22023';
  end if;
  perform 1 from public.inv_recetas where id = p_receta for update;
  select * into e from public._recetario_alergenos_estado(p_receta);
  if not found or not e.publicada or e.version_id is null then raise exception 'Se declara una ficha publicada' using errcode = '22023'; end if;
  if e.version_id is distinct from p_version or e.huella is distinct from p_huella then
    raise exception 'La ficha o algo de lo que lleva cambió mientras la mirabas: mirala de nuevo' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct a order by a), '{}') into v_lista from unnest(p_alergenos) a;
  if e.confirmada and e.declarado <@ v_lista and v_lista <@ e.declarado then
    return jsonb_build_object('receta', p_receta, 'declaracion', e.declaracion, 'repetido', true);
  end if;
  insert into public.inv_receta_alergenos_declaraciones (receta_id, version_id, alergenos, texto_visto, dudas_resueltas, huella, declarado_por)
  values (p_receta, p_version, v_lista, p_texto_visto, p_dudas, p_huella, auth.uid()) returning id into v_id;
  select * into e from public._recetario_alergenos_estado(p_receta);
  if e.faltan > 0 or e.preparaciones > 0 then
    raise exception 'Falta confirmar algo de lo que lleva: primero eso' using errcode = '22023';
  elsif e.dudas then
    raise exception 'El jefe dejó una duda sin resolver o mandó un cambio que todavía no se publicó' using errcode = '22023';
  elsif not (e.contiene <@ v_lista) then
    raise exception 'Falta en la lista: %', array_to_string(array(select unnest(e.contiene) except select unnest(v_lista) order by 1), ', ') using errcode = '22023';
  elsif not e.confirmada then
    raise exception 'El texto de la ficha nombra: %', array_to_string(array(select unnest(e.en_texto) except select unnest(v_lista) order by 1), ', ') using errcode = '22023';
  end if;
  return jsonb_build_object('receta', p_receta, 'declaracion', v_id, 'repetido', false);
end $$;

-- «Deshacer»: quita la última declaración de una ficha (vuelve a valer la anterior, si nada cambió).
create function public.recetario_alergenos_declaracion_quitar(p_receta uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or coalesce(public._recetario_rol(), '') <> 'owner' then
    raise exception 'Los alérgenos de una ficha los declara el dueño' using errcode = '42501';
  end if;
  update public.inv_receta_alergenos_declaraciones set quitada_en = now(), quitada_por = auth.uid()
   where id = (select d.id from public.inv_receta_alergenos_declaraciones d where d.receta_id = p_receta and d.quitada_en is null order by d.id desc limit 1);
end $$;

-- ── 5. Publicar e importar: se editan por trozo (cada trozo tiene que estar exactamente una vez) ─────────────────────
create function pg_temp.editar311(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '311: en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

select pg_temp.editar311('public.recetario_version_publicar(uuid,timestamptz)',
$v$  if v.alergenos is not null then
$v$, $n$  -- 311: declarar la lista exige que TODO lo que lleva esté confirmado; «ninguno», además, que ningún texto nombre uno
  if v.alergenos is not null and public._recetario_alergenos_freno(v.id) is not null then
    raise exception 'Alérgenos: % (resolverlo, o publicar la ficha con los alérgenos por confirmar)', public._recetario_alergenos_freno(v.id)
      using errcode = 'P0311';
  end if;
  if v.alergenos is not null then
$n$);

select pg_temp.editar311('public.recetario_importar_lote(jsonb)',
$v$  update _imp248 set ok = false where referida or receta_id is null;
$v$, $n$  update _imp248 set ok = false where referida or receta_id is null;
  -- 311: «revisados» en Drive no confirma ingredientes. Si falta confirmar alguno, queda en borrador (no se publica)
  update _imp248 i set ok = false,
         dudas = i.dudas || '[{"tipo":"alergenos_sin_confirmar","detalle":"base: falta confirmar los alérgenos de algún ingrediente"}]'
   where i.ok and (exists (select 1 from jsonb_array_elements(i.lineas) l join public.inv_receta_insumos n on n.id = (l->>'insumo_id')::uuid
                            where n.alergenos_revisado_en is null)
                   or exists (select 1 from unnest(i.subs) s
                               where not exists (select 1 from _imp248 j where j.receta_id = s)
                                 and exists (select 1 from public._recetario_alergenos_versiones(s, null) x
                                              cross join lateral public._recetario_alergenos_faltan(array[s], array[x.version_id], null))));
$n$,
$v$          if v_ok then
            v_res := public.recetario_version_publicar(v_ver, null);
$v$, $n$          -- 311: algo de lo que lleva no está publicado o confirmado, o dice «ninguno» y el texto nombra uno: queda en borrador
          if v_ok and public._recetario_alergenos_freno(v_ver) is not null then
            v_ok := false; v_estado := 'por_completar';
            v_dudas := v_dudas || '[{"tipo":"alergenos_sin_confirmar","detalle":"base: falta confirmar algo de lo que lleva, o el texto nombra un alérgeno"}]';
            update _imp248 set ok = false, dudas = v_dudas where id_origen = f->>'id_origen';
          end if;
          if v_ok then
            v_res := public.recetario_version_publicar(v_ver, null);
$n$);

-- ── 6. Permisos de ejecución ────────────────────────────────────────────────────────────────────────────────────────
do $permisos311$
declare f text;
begin
  foreach f in array array['public._recetario_alergenos_palabras(text)', 'public._recetario_alergenos_enviadas()', 'public._recetario_alergenos_versiones(uuid,text)',
                           'public._recetario_alergenos_lineas()', 'public._recetario_alergenos_dudas()', 'public._recetario_alergenos_textos(uuid[])',
                           'public._recetario_alergenos_arbol(uuid[],uuid[],text)', 'public._recetario_alergenos_faltan(uuid[],uuid[],text)',
                           'public._recetario_alergenos_freno(uuid)', 'public._recetario_alergenos_estado(uuid)', 'public._recetario_alergenos_gerencia()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array['public.recetario_insumo_alergenos_confirmar(uuid,text[],text[],text,boolean)', 'public.recetario_alergenos()', 'public.recetario_alergenos_ficha(uuid)',
                           'public.recetario_alergenos_declarar(uuid,uuid,text,text[],text[],uuid[])', 'public.recetario_alergenos_declaracion_quitar(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $permisos311$;

comment on function public._recetario_alergenos_faltan(uuid[], uuid[], text) is
  'Mig 311. La única definición de qué falta para poder decir qué alérgenos tiene una ficha (ingredientes, preparaciones, dudas).';

commit;
