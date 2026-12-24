-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 311 · Alérgenos: se muestra todo lo conocido y nunca se afirma que algo no tiene        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Es seguridad de los clientes. Decisión del dueño, 23-dic.
-- Problema: una lista vacía (`inv_receta_insumos.alergenos`, 246) se leía como una afirmación, y nadie miró la mayoría.
--
-- Qué hace:
--   1. `recetario_alergenos` (gerencia) devuelve, por ingrediente y por ficha, lo que LLEVA: la unión de todo lo conocido, en todos los
--      niveles. Y aparte lo que NOMBRAN los textos (palabras: una ayuda, muestra de más y puede no encontrar). Lo desconocido va en
--      null, nunca en una lista vacía, y siempre viaja el aviso de consultar con cocina.
--   2. El owner SUMA alérgenos a mano a una ficha o a un ingrediente. Lo sumado sube a todo lo que lo lleva. Saca solo lo que se
--      sumó a mano, diciendo cuál y con la pantalla al día. Es quien hoy cambia un ingrediente (246, 292): sin permisos nuevos.
--   3. `recetario_alergenos_jefe`: lo mismo, para el jefe del área en su tablet (las fichas de su área; su credencial, como en la 292).
--   4. Una versión no guarda una lista de alérgenos vacía: queda en null («por confirmar», D7).
-- Publicar no cambia y no pide nada.
--
-- De dónde sale lo conocido (`_recetario_alergenos_estado`, la única definición): los ingredientes, lo sumado a mano, la lista de la
-- versión y lo que avisó el jefe (líneas y palabras de lo enviado; notas y dudas, abiertas o resueltas; respuestas de la encuesta) y las
-- líneas de la ficha importada que no entraron al borrador (248). De
-- cada receta mira lo que vale hoy, lo que empieza después, las variantes de cada local y los borradores. Baja por `subreceta_id` (con la
-- 312, también los platos de un combo), sin tope de niveles.
--
-- No toca: funciones existentes, versiones publicadas, caja (I5), permisos, stock ni sagrados. Sin pg_net. No depende de la 308, la 309,
-- la 310 ni la 312. Vuelta atrás: scripts/sql/311_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/311_pruebas.sql (+ .py).

begin;

do $guarda311$
begin
  if to_regprocedure('public._recetario_vigente(uuid,text,date)') is null or to_regclass('public.inv_receta_retiros') is null
     or to_regclass('public.inv_receta_propuestas') is null or to_regclass('public.inv_receta_respuestas') is null then
    raise exception '311: falta la 280 o la 292 (recetario): se para sin tocar nada';
  end if;
  if to_regprocedure('public.recetario_alergenos()') is not null or to_regclass('public.inv_receta_alergenos_sumados') is not null then
    raise exception '311: lo de la 311 ya existe: se para sin tocar nada';
  end if;
end $guarda311$;

-- ── 1. Lo sumado a mano (sin políticas ni grants: todo por funciones) ──────────────────────────────
create table public.inv_receta_alergenos_sumados (
  id           bigint      generated always as identity primary key,
  receta_id    uuid        references public.inv_recetas (id),
  insumo_id    uuid        references public.inv_receta_insumos (id),
  alergeno     text        not null check (public._recetario_alergenos_ok(array[alergeno])),
  sumado_por   uuid        not null references auth.users (id),
  sumado_en    timestamptz not null default now(),
  quitado_por  uuid        references auth.users (id),
  quitado_en   timestamptz,
  check (num_nonnulls(receta_id, insumo_id) = 1),
  check ((quitado_en is null) = (quitado_por is null))
);
create unique index inv_receta_alergenos_sumados_uq on public.inv_receta_alergenos_sumados (coalesce(receta_id, insumo_id), alergeno) where quitado_en is null;
comment on table public.inv_receta_alergenos_sumados is 'Mig 311. Alérgenos que el owner sumó a mano a una ficha o a un ingrediente. No se borra: se marca quitado.';
comment on column public.inv_receta_insumos.alergenos is '311: los conocidos. Vacía = todavía no se cargó ninguno; no afirma nada.';
comment on column public.inv_receta_versiones.alergenos is '311: los que trajo la ficha; null = por confirmar. Una lista vacía se guarda como null.';

create function public._recetario_alergenos_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' or old.quitado_en is not null or new.quitado_en is null
     or (new.receta_id, new.insumo_id, new.alergeno, new.sumado_por, new.sumado_en) is distinct from (old.receta_id, old.insumo_id, old.alergeno, old.sumado_por, old.sumado_en) then
    raise exception 'inv_receta_alergenos_sumados: no se borra ni se cambia (solo se quita, una vez)' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger trg_inv_receta_alergenos_sumados_candado before update or delete on public.inv_receta_alergenos_sumados
  for each row execute function public._recetario_alergenos_candado();
create trigger trg_inv_receta_alergenos_sumados_sin_truncate before truncate on public.inv_receta_alergenos_sumados
  for each statement execute function public._recetario_solo_inserta();
create function public._recetario_alergenos_sin_vacia()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.alergenos = '{}' then new.alergenos := null; end if;
  return new;
end $$;
create trigger trg_inv_receta_versiones_alergenos before insert or update of alergenos on public.inv_receta_versiones
  for each row execute function public._recetario_alergenos_sin_vacia();

-- ── 2. Las palabras que nombran un alérgeno ─────────────────────────────────────────────────────────────────────────
-- Encuentra de más («sin maní», «leche de coco», «salsa clara») a propósito: filtrar de más escondería uno de verdad. Y puede no
-- encontrar (otro nombre, mal escrito). Solo muestra, no decide nada.
create function public._recetario_alergenos_palabras(p_texto text)
returns text[] language sql immutable set search_path = public, pg_temp as $$
  with t as materialized (
    select regexp_split_to_array(regexp_replace(translate(lower(normalize(coalesce(p_texto, ''))), 'áéíóúüñ', 'aeiouun'),
      'frutos? (secos?|de cascara)', ' frutosdecascara ', 'g'), '[^a-z]+') as x
  )
  select array_agg(w.a order by w.a) from t, (values
    ('gluten', 'gluten trigo harina harinas pan panes panko cebada centeno avena cerveza cervezas fideo fideos noodle noodles pasta pastas ramen udon soba wonton wontons wantan wantanes gyoza gyozas tempura empanizado empanizada empanizados empanizadas empanizar galleta galletas semola hoisin inglesa flour wheat bread beer'),
    ('crustaceos', 'crustaceo crustaceos camaron camarones langosta langostas langostino langostinos cangrejo cangrejos kani kanikama surimi jaiba jaibas marisco mariscos shrimp shrimps prawn prawns crab crabs lobster lobsters shellfish'),
    ('huevo', 'huevo huevos yema yemas clara claras mayonesa mayo tamago aioli alioli merengue egg eggs'),
    ('pescado', 'pescado pescados atun salmon corvina dorado dashi hondashi katsuobushi kanikama surimi anchoa anchoas anguila unagi masago tobiko ikura sardina sardinas tilapia tilapias bacalao inglesa fish tuna'),
    ('mani', 'mani manies cacahuate cacahuates cacahuete cacahuetes peanut peanuts'),
    ('soja', 'soja soya soy shoyu tamari tofu miso edamame edamames teriyaki ponzu hoisin inglesa'),
    ('lacteos', 'lacteo lacteos lactosa leche leches crema cremas queso quesos mantequilla mantequillas margarina margarinas yogures yogur yogurt nata natas natilla helado helados parmesano mozzarella mascarpone ricotta philadelphia suero milk cream cheese butter'),
    ('frutos_de_cascara', 'frutosdecascara nuez nueces almendra almendras maranon maranones avellana avellanas pistacho pistachos macadamia macadamias pecana pecanas nut nuts almond almonds cashew cashews'),
    ('apio', 'apio apios celery'),
    ('mostaza', 'mostaza mostazas wasabi dijon mustard'),
    ('sesamo', 'sesamo ajonjoli tahin tahini gomasio furikake togarashi hoisin sesame'),
    ('sulfitos', 'sulfito sulfitos vino vinos wine'),
    ('altramuces', 'altramuz altramuces lupino lupinos chochos'),
    ('moluscos', 'molusco moluscos marisco mariscos pulpo pulpos calamar calamares almeja almejas mejillon mejillones ostra ostras ostion ostiones vieira vieiras caracoles oyster oysters octopus squid clam clams shellfish')
  ) w(a, p) where t.x && string_to_array(w.p, ' ')
$$;

-- ── 3. Lo conocido, de cada ingrediente y de cada ficha (la única definición) ───────────────────────────────────────
-- `lleva` y `nombran` en null = nada conocido (nunca una lista vacía). `huella` = lo que se muestra: sacar uno pide que no haya cambiado.
create function public._recetario_alergenos_estado()
returns table (tipo text, id uuid, nombre text, activo boolean, publicada boolean, recetas integer, lleva text[], nombran text[], huella text)
language sql stable security definer set search_path = public, pg_temp set jit = off as $$   -- jit: compilarla tarda más que correrla
  with recursive vale as materialized (     -- por receta: lo que vale hoy en la base y en cada local, y lo que empieza después
    select r.id as receta, x.id as version
      from public.inv_recetas r
      cross join lateral (select null::text as l union select v.location_id from public.inv_receta_versiones v where v.receta_id = r.id and v.estado = 'publicada') loc
      cross join lateral (select public._recetario_vigente(r.id, loc.l, public._recetario_hoy()) as id) x where x.id is not null
    union
    select v.receta_id, v.id from public.inv_receta_versiones v
     where v.estado = 'publicada' and v.vigente_desde > now()
       and not exists (select 1 from public.inv_receta_retiros t where t.version_id = v.id and t.anulado_en is null)
  ), viva as materialized (                 -- más los borradores; y si no hay nada, la última publicada aunque se haya deshecho
    select receta, version from vale
    union
    select v.receta_id, v.id from public.inv_receta_versiones v where v.estado in ('borrador', 'propuesta')
    union
    (select distinct on (v.receta_id) v.receta_id, v.id from public.inv_receta_versiones v
      where v.estado = 'publicada' and not exists (select 1 from vale where vale.receta = v.receta_id) order by v.receta_id, v.numero desc)
  ), jefe as materialized (                 -- lo que el jefe envió y no se descartó
    select p.*, p.estado <> 'publicada' as abierta, case when jsonb_typeof(p.contenido->'lineas') = 'array' then p.contenido->'lineas' else '[]'::jsonb end as lineas
      from public.inv_receta_propuestas p where p.enviado_en is not null and p.estado <> 'descartada'
  ), lin as materialized (
    select viva.receta, l.insumo_id, l.subreceta_id, l.nota
      from viva join public.inv_receta_lineas l on l.version_id = viva.version
    union all
    select j.receta_id, nullif(x->>'insumo_id', '')::uuid, nullif(x->>'subreceta_id', '')::uuid, null
      from jefe j cross join lateral jsonb_array_elements(j.lineas) x where j.abierta
    union all
    select q.receta_id, a.insumo_id, null, null
      from public.inv_receta_preguntas q join public.inv_receta_respuestas a on a.id = q.respuesta_id where a.insumo_id is not null
    union all                               -- lo que la importación dejó afuera del borrador: su texto y, si se sabe cuál es, el ingrediente o la ficha
    select m.receta_id, n.id, s.id, concat_ws(' · ', x->>'texto', x->>'insumo')
      from public.inv_receta_importacion m
      cross join lateral jsonb_array_elements(case when jsonb_typeof(m.fuente->'lineas') = 'array' then m.fuente->'lineas' else '[]'::jsonb end) x
      left join public.inv_receta_insumos n on lower(btrim(n.nombre)) = lower(btrim(x->>'insumo'))
      left join public.inv_recetas s on s.id_origen = x->>'sub'
     where x->>'valida' is distinct from 'true'
        or exists (select 1 from jsonb_array_elements(m.dudas) d where d->>'linea' = x->>'orden' and d->>'detalle' like 'base:%')
  ), ing as materialized (
    select i.id, i.nombre, i.activo, x.l as lleva, public._recetario_alergenos_palabras(i.nombre) as palabras
      from public.inv_receta_insumos i
      cross join lateral (select array_agg(distinct a order by a) as l
                            from (select unnest(i.alergenos) as a union all select s.alergeno from public.inv_receta_alergenos_sumados s where s.insumo_id = i.id and s.quitado_en is null) z) x
  ), dicho as materialized (                -- todo lo escrito de cada receta
    select viva.receta, concat_ws(' · ', v.metodo, v.porcion_texto, v.presentacion, v.decoracion, v.notas, v.nota_cambio,
             (select string_agg(t.v, ' · ') from jsonb_array_elements(v.pasos || v.pcc) e, jsonb_each_text(case when jsonb_typeof(e) = 'object' then e else jsonb_build_object('t', e) end) t(k, v))) as txt
      from viva join public.inv_receta_versiones v on v.id = viva.version
    union all select lin.receta, lin.nota from lin where lin.nota is not null
    union all select r.id, r.nombre from public.inv_recetas r
  ), propio as materialized (
    select lin.receta, unnest(ing.lleva) as a from lin join ing on ing.id = lin.insumo_id
    union select viva.receta, unnest(v.alergenos) from viva join public.inv_receta_versiones v on v.id = viva.version
    union select s.receta_id, s.alergeno from public.inv_receta_alergenos_sumados s where s.receta_id is not null and s.quitado_en is null
    union select j.receta_id, unnest(public._recetario_alergenos_palabras(concat_ws(' · ', j.contenido->>'nota',
             (select string_agg(d->>'texto', ' · ') from jsonb_array_elements(case when jsonb_typeof(j.contenido->'dudas') = 'array' then j.contenido->'dudas' else '[]'::jsonb end) d),
             (select string_agg(concat_ws(' · ', x->>'nota', x->'insumo_nuevo'->>'nombre'), ' · ') from jsonb_array_elements(j.lineas) x)))) from jefe j
  ), nombra as materialized (
    select d.receta, unnest(public._recetario_alergenos_palabras(string_agg(d.txt, ' · '))) as a from dicho d group by d.receta
    union select lin.receta, unnest(ing.palabras) from lin join ing on ing.id = lin.insumo_id
  ), arbol (raiz, receta) as (
    select r.id, r.id from public.inv_recetas r
    union
    select a.raiz, lin.subreceta_id from arbol a join lin on lin.receta = a.receta where lin.subreceta_id is not null
  ), ll as (select a.raiz, array_agg(distinct p.a order by p.a) as l from arbol a join propio p on p.receta = a.receta group by 1),
     nn as (select a.raiz, array_agg(distinct n.a order by n.a) as l from arbol a join nombra n on n.receta = a.receta group by 1),
     us as (select lin.insumo_id, count(distinct a.raiz)::int as n from arbol a join lin on lin.receta = a.receta join public.inv_recetas r on r.id = a.raiz and r.activa where lin.insumo_id is not null group by 1)
  select y.*, md5(concat_ws('|', y.nombre, array_to_string(y.lleva, ','), '|', array_to_string(y.nombran, ',')))
    from (select 'ficha', r.id, r.nombre, r.activa, exists (select 1 from vale where vale.receta = r.id), null::int, ll.l,
                 (select array_agg(x order by x) from unnest(nn.l) x where ll.l is null or x <> all (ll.l))
            from public.inv_recetas r left join ll on ll.raiz = r.id left join nn on nn.raiz = r.id
          union all
          select 'ingrediente', i.id, i.nombre, i.activo, null, coalesce(us.n, 0), i.lleva,
                 (select array_agg(x order by x) from unnest(i.palabras) x where i.lleva is null or x <> all (i.lleva))
            from ing i left join us on us.insumo_id = i.id) y(tipo, id, nombre, activo, publicada, recetas, lleva, nombran)
$$;

-- ── 4. Lectura (gerencia) y lo que hace el owner ────────────────────────────────────────────────────────────────────
create function public.recetario_alergenos()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), '');
begin
  if v_rol not in ('owner', 'contador', 'manager') or cardinality(public._recetario_mis_locales()) = 0 then
    raise exception 'Los alérgenos del recetario los ve gerencia' using errcode = '42501';
  end if;
  return jsonb_build_object('puede_sumar', v_rol = 'owner', 'aviso', 'Ante una alergia, consultar con cocina.',
    'items', (select jsonb_agg(jsonb_build_object('tipo', e.tipo, 'id', e.id, 'nombre', e.nombre, 'publicada', e.publicada, 'recetas', e.recetas,
                'lleva', to_jsonb(e.lleva), 'nombran', to_jsonb(e.nombran), 'huella', e.huella,
                'sumados', (select jsonb_agg(jsonb_build_object('id', s.id, 'alergeno', s.alergeno) order by s.id) from public.inv_receta_alergenos_sumados s
                             where coalesce(s.receta_id, s.insumo_id) = e.id and s.quitado_en is null)) order by e.recetas desc nulls last, e.publicada desc, lower(e.nombre), e.id)
               from public._recetario_alergenos_estado() e
              where e.tipo = 'ficha' or e.activo or e.recetas > 0));
end $$;

-- El jefe del área, desde la tablet o con su usuario: las fichas de su área. Quién es lo decide `_recetario_jefe` (292).
create function public.recetario_alergenos_jefe(p_credencial text, p_area text, p_empleado uuid default null, p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._recetario_jefe(p_credencial, p_area, p_empleado, p_local);
  return (select jsonb_agg(jsonb_build_object('id', e.id, 'lleva', to_jsonb(e.lleva), 'nombran', to_jsonb(e.nombran)))
            from public._recetario_alergenos_estado() e join public.inv_recetas r on r.id = e.id
           where e.tipo = 'ficha' and r.activa and public._recetario_area_jefe(r.area) = p_area);
end $$;

create function public._recetario_alergenos_solo_owner()
returns uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or coalesce(public._recetario_rol(), '') <> 'owner' then
    raise exception 'Los alérgenos los suma y los saca el dueño' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- p_tipo: 'ficha' o 'ingrediente'. Repetir no cambia nada.
create function public.recetario_alergenos_sumar(p_tipo text, p_id uuid, p_alergenos text[])
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public._recetario_alergenos_solo_owner();
begin
  if coalesce(cardinality(p_alergenos), 0) = 0 or array_position(p_alergenos, null) is not null or not public._recetario_alergenos_ok(p_alergenos) then
    raise exception 'Decí cuál alérgeno se suma' using errcode = '22023';
  end if;
  if not exists (select 1 from public._recetario_alergenos_estado() e where e.tipo = p_tipo and e.id = p_id) then
    raise exception 'No existe esa ficha o ese ingrediente' using errcode = '22023';
  end if;
  insert into public.inv_receta_alergenos_sumados (receta_id, insumo_id, alergeno, sumado_por)
  select case when p_tipo = 'ficha' then p_id end, case when p_tipo = 'ingrediente' then p_id end, a, v_uid from (select distinct unnest(p_alergenos) as a) x
  on conflict do nothing;
end $$;

-- Saca UNO que se sumó a mano, diciendo cuál (fila y nombre) y con la huella que se estaba viendo.
create function public.recetario_alergenos_quitar(p_sumado bigint, p_alergeno text, p_huella text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public._recetario_alergenos_solo_owner(); s public.inv_receta_alergenos_sumados;
begin
  select * into s from public.inv_receta_alergenos_sumados where id = p_sumado for update;
  if not found or s.quitado_en is not null or s.alergeno is distinct from p_alergeno
     or not exists (select 1 from public._recetario_alergenos_estado() e where e.id = coalesce(s.receta_id, s.insumo_id) and e.huella = p_huella) then
    raise exception 'Esto cambió desde que lo abriste: miralo de nuevo. Se saca solo lo que se sumó a mano' using errcode = '22023';
  end if;
  update public.inv_receta_alergenos_sumados set quitado_en = now(), quitado_por = v_uid where id = s.id;
end $$;

-- ── 5. Permisos ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $permisos311$
declare f text;
begin
  alter table public.inv_receta_alergenos_sumados enable row level security;
  revoke all on table public.inv_receta_alergenos_sumados from public, anon, authenticated;
  grant all on table public.inv_receta_alergenos_sumados to service_role;
  foreach f in array array['_recetario_alergenos_candado()', '_recetario_alergenos_sin_vacia()', '_recetario_alergenos_palabras(text)',
                           '_recetario_alergenos_estado()', '_recetario_alergenos_solo_owner()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['recetario_alergenos()', 'recetario_alergenos_sumar(text,uuid,text[])', 'recetario_alergenos_quitar(bigint,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  -- la del jefe: con credencial de aparato o con sesión, como las tres de la 292
  revoke all on function public.recetario_alergenos_jefe(text, text, uuid, text) from public;
  grant execute on function public.recetario_alergenos_jefe(text, text, uuid, text) to anon, authenticated, service_role;
end $permisos311$;

commit;
