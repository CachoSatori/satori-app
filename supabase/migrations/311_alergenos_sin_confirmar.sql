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
--   3. `recetario_insumo_alergenos_confirmar`: la única que confirma. Solo el owner, que es quien hoy cambia un ingrediente
--      del glosario (246 y 292): no se agrega ningún permiso. Pide la lista que se estaba viendo (dos aparatos a la vez).
--   4. `recetario_version_publicar`: una ficha que DECLARA su lista de alérgenos («ninguno» o cualquier otra) no se publica si
--      falta confirmar algo de lo que lleva, también adentro de sus preparaciones (P0311). Con los alérgenos «por confirmar»
--      (null, D7: todas las de hoy) se publica como hasta ahora y se lee «falta confirmar».
--   5. `recetario_importar_lote`: aunque la ficha de Drive diga «revisados», si falta confirmar un ingrediente queda en
--      borrador «por completar» con la duda `alergenos_sin_confirmar`. Importar nunca confirma un ingrediente.
--   6. `_recetario_alergenos_derivados` (246) tomaba la última versión publicada de la preparación aunque estuviera deshecha: con
--      la que vale hoy llevando maní se podía declarar «ninguno». Ahora sale de las mismas versiones que el punto 4.
--      Lo publicado no guarda una lista vieja: `recetario_alergenos` la calcula al leer, con los ingredientes y versiones de ahora.
--   7. `recetario_alergenos`: lectura para gerencia (owner, contador, manager): ingredientes con cuántas recetas los llevan, y
--      por receta si está confirmada, qué contiene y cuánto falta. Sin plata.
--
-- Qué cuenta como «falta» (`_recetario_alergenos_faltan`, la única definición): un ingrediente sin confirmar, una preparación
-- sin publicar o una ficha publicada con dudas del jefe, en cualquier nivel. Mira lo que vale hoy (292), lo publicado con fecha
-- futura y las variantes de cada local; de lo que no está publicado, sus borradores. Sin tope de niveles (corta los ciclos).
--
-- No toca: versiones publicadas (siguen inmutables; las que ya están no se despublican), caja (I5), permisos, stock ni sagrados.
-- Sin pg_net. No depende de la 308, la 309 ni la 310. Las 4 funciones que cambian llevan guarda md5; publicar e importar se editan por trozo.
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

-- ── 2. Qué falta confirmar (la única definición) ────────────────────────────────────────────────────────────────────
-- Las versiones de una receta que cuentan en un local (null = la base: mira también las variantes de cada local). Publicadas: la
-- que vale hoy y las que empiezan después. Sin ninguna: los borradores o, si no hay, la última publicada aunque esté retirada.
-- Siempre devuelve al menos una fila (versión null = sin escribir).
create function public._recetario_alergenos_versiones(p_receta uuid, p_local text)
returns table (version_id uuid, publicada boolean) language sql stable security definer set search_path = public, pg_temp as $$
  with loc as (
    select p_local as l
    union
    select v.location_id from public.inv_receta_versiones v
     where p_local is null and v.receta_id = p_receta and v.estado = 'publicada' and v.location_id is not null
  ), pub as (
    select public._recetario_vigente(p_receta, loc.l, public._recetario_hoy()) as id from loc
    union
    select v.id from public.inv_receta_versiones v
     where v.receta_id = p_receta and v.estado = 'publicada' and v.vigente_desde > now()
       and (v.location_id is null or p_local is null or v.location_id = p_local)
       and not exists (select 1 from public.inv_receta_retiros t where t.version_id = v.id and t.anulado_en is null)
  ), borr as (
    select v.id from public.inv_receta_versiones v
     where v.receta_id = p_receta and v.estado <> 'publicada' and v.estado <> 'rechazada'
       and (v.location_id is null or p_local is null or v.location_id = p_local)
  )
  select id, true from pub where id is not null
  union all
  select id, false from borr where not exists (select 1 from pub where id is not null)
  union all
  select (select v.id from public.inv_receta_versiones v
           where v.receta_id = p_receta and v.estado = 'publicada' and (v.location_id is null or v.location_id = p_local)
           order by v.numero desc limit 1), false
   where not exists (select 1 from pub where id is not null) and not exists (select 1 from borr)
$$;

-- Todas las versiones a las que se llega desde cada raíz, bajando por las preparaciones (raíz i = p_raices[i], versión
-- p_versiones[i]). `sin_publicar` = la preparación por la que se llegó a algo sin publicar (o sin escribir: versión null).
create function public._recetario_alergenos_arbol(p_raices uuid[], p_versiones uuid[], p_local text)
returns table (raiz uuid, version_id uuid, sin_publicar uuid) language sql stable security definer set search_path = public, pg_temp as $$
  with recursive m as materialized (
    select s.id as sub, x.version_id, x.publicada
      from (select distinct l.subreceta_id as id from public.inv_receta_lineas l where l.subreceta_id is not null) s
      cross join lateral public._recetario_alergenos_versiones(s.id, p_local) x
  ), a (raiz, version_id, sin_publicar) as (
    select r.raiz, r.version_id, null::uuid from unnest(p_raices, p_versiones) r(raiz, version_id)
    union
    select a.raiz, m.version_id, case when not m.publicada then m.sub end
      from a join public.inv_receta_lineas l on l.version_id = a.version_id and l.subreceta_id is not null
      join m on m.sub = l.subreceta_id
  )
  select a.raiz, a.version_id, a.sin_publicar from a
$$;

create function public._recetario_alergenos_faltan(p_raices uuid[], p_versiones uuid[], p_local text)
returns table (raiz uuid, tipo text, id uuid, nombre text) language sql stable security definer set search_path = public, pg_temp as $$
  with a as materialized (select * from public._recetario_alergenos_arbol(p_raices, p_versiones, p_local))
  select distinct a.raiz, 'insumo', i.id, i.nombre
    from a join public.inv_receta_lineas l on l.version_id = a.version_id join public.inv_receta_insumos i on i.id = l.insumo_id
   where i.alergenos_revisado_en is null
  union all
  select distinct a.raiz, 'preparacion', r.id, r.nombre from a join public.inv_recetas r on r.id = a.sin_publicar
  union all
  select distinct a.raiz, 'dudas', r.id, r.nombre
    from a join public.inv_receta_propuestas p on p.version_publicada = a.version_id join public.inv_recetas r on r.id = p.receta_id
   where jsonb_array_length(coalesce(p.contenido->'dudas', '[]'::jsonb)) > 0
$$;

-- Lo que se sabe que contiene lo que lleva una versión (246, misma firma y permisos). Cambia de dónde sale: las versiones que
-- cuentan de verdad (la que vale hoy y las que empiezan después), nunca una deshecha.
create or replace function public._recetario_alergenos_derivados(p_version uuid)
returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  with a as materialized (
    select t.version_id from public.inv_receta_versiones v
      cross join lateral public._recetario_alergenos_arbol(array[v.id], array[v.id], v.location_id) t where v.id = p_version
  )
  select coalesce(array_agg(distinct x.a order by x.a), '{}')
    from (select unnest(i.alergenos) as a from a join public.inv_receta_lineas l on l.version_id = a.version_id
            join public.inv_receta_insumos i on i.id = l.insumo_id
          union
          select unnest(w.alergenos) from a join public.inv_receta_versiones w on w.id = a.version_id where w.id <> p_version) x
$$;

-- ── 3. Confirmar (solo owner) ───────────────────────────────────────────────────────────────────────────────────────
-- p_alergenos = la lista completa que se confirma ('{}' = ninguno). p_antes = la que se veía. p_confirmado false = «Deshacer»:
-- deja esa lista y vuelve a «sin confirmar».
create function public.recetario_insumo_alergenos_confirmar(p_insumo uuid, p_alergenos text[], p_antes text[],
                                                            p_confirmado boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_receta_insumos; v_lista text[];
begin
  if auth.uid() is null or coalesce(public._recetario_rol(), '') <> 'owner' then
    raise exception 'Los alérgenos de un ingrediente los confirma el dueño' using errcode = '42501';
  end if;
  if p_alergenos is null or p_antes is null or p_confirmado is null or not public._recetario_alergenos_ok(p_alergenos)
     or array_position(p_alergenos, null) is not null then
    raise exception 'Falta la lista de alérgenos o tiene uno que no existe' using errcode = '22023';
  end if;
  select * into v from public.inv_receta_insumos where id = p_insumo for update;
  if not found then raise exception 'No existe ese ingrediente' using errcode = '22023'; end if;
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

-- ── 4. Lectura para gerencia ────────────────────────────────────────────────────────────────────────────────────────
create function public.recetario_alergenos()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), '');
begin
  if v_rol not in ('owner', 'contador', 'manager') or cardinality(public._recetario_mis_locales()) = 0 then
    raise exception 'Los alérgenos del recetario los ve gerencia' using errcode = '42501';
  end if;
  return (
    with w as materialized (
      select r.id, r.activa, x.version_id, x.publicada
        from public.inv_recetas r cross join lateral public._recetario_alergenos_versiones(r.id, null) x
    ), v as (
      select w.id, w.activa, bool_or(w.publicada) as publicada from w group by w.id, w.activa
    ), k as materialized (
      select array_agg(w.id) as raices, array_agg(w.version_id) as versiones from w where w.version_id is not null
    ), a as materialized (
      select distinct t.raiz as receta, v.activa, v.publicada, t.version_id
        from k cross join lateral public._recetario_alergenos_arbol(k.raices, k.versiones, null) t join v on v.id = t.raiz
       where t.version_id is not null
    ), u as materialized (
      select distinct a.receta, a.activa, a.publicada, l.insumo_id
        from a join public.inv_receta_lineas l on l.version_id = a.version_id where l.insumo_id is not null
    ), usos as (
      select u.insumo_id, count(*) as recetas, count(*) filter (where u.publicada) as publicadas from u where u.activa group by 1
    ), f as (
      select t.raiz as receta, count(*) filter (where t.tipo = 'insumo') as insumos,
             count(*) filter (where t.tipo = 'preparacion') as preparaciones, bool_or(t.tipo = 'dudas') as dudas
        from k cross join lateral public._recetario_alergenos_faltan(k.raices, k.versiones, null) t group by t.raiz
    ), c as (
      select x.receta, array_agg(distinct x.a order by x.a) as contiene
        from (select u.receta, unnest(i.alergenos) as a from u join public.inv_receta_insumos i on i.id = u.insumo_id
              union all
              select a.receta, unnest(w.alergenos) from a join public.inv_receta_versiones w on w.id = a.version_id) x
       group by x.receta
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
      'fichas', coalesce((select jsonb_agg(jsonb_build_object(
          'receta', v.id, 'publicada', v.publicada,
          'confirmada', v.publicada and f.receta is null and exists (select 1 from u where u.receta = v.id),
          'contiene', to_jsonb(coalesce(c.contiene, '{}')), 'faltan', coalesce(f.insumos, 0),
          'preparaciones', coalesce(f.preparaciones, 0), 'dudas', coalesce(f.dudas, false)) order by v.id)
        from v left join f on f.receta = v.id left join c on c.receta = v.id), '[]'::jsonb))
  );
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
$v$, $n$  -- 311: declarar la lista («ninguno» incluido) exige que TODO lo que lleva esté confirmado, también en sus preparaciones
  if v.alergenos is not null and exists (select 1 from public._recetario_alergenos_faltan(array[v.id], array[v.id], v.location_id)) then
    raise exception 'Falta confirmar los alérgenos de: % (confirmarlos, o publicar la ficha con los alérgenos por confirmar)',
      (select string_agg(x.nombre, ', ') from (select distinct f.nombre from public._recetario_alergenos_faltan(array[v.id], array[v.id], v.location_id) f
                                                order by 1 limit 5) x) using errcode = 'P0311';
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
$v$, $n$          -- 311: algo de lo que lleva todavía no está publicado o confirmado: queda en borrador y se publica al importar de nuevo
          if v_ok and exists (select 1 from public._recetario_alergenos_faltan(array[v_ver], array[v_ver], null)) then
            v_ok := false; v_estado := 'por_completar';
            v_dudas := v_dudas || '[{"tipo":"alergenos_sin_confirmar","detalle":"base: una preparación que lleva no estaba publicada o confirmada"}]';
            update _imp248 set ok = false, dudas = v_dudas where id_origen = f->>'id_origen';
          end if;
          if v_ok then
            v_res := public.recetario_version_publicar(v_ver, null);
$n$);

-- ── 6. Permisos de ejecución ────────────────────────────────────────────────────────────────────────────────────────
do $permisos311$
declare f text;
begin
  foreach f in array array['public._recetario_alergenos_versiones(uuid,text)', 'public._recetario_alergenos_arbol(uuid[],uuid[],text)',
                           'public._recetario_alergenos_faltan(uuid[],uuid[],text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array['public.recetario_insumo_alergenos_confirmar(uuid,text[],text[],boolean)', 'public.recetario_alergenos()'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $permisos311$;

comment on function public._recetario_alergenos_faltan(uuid[], uuid[], text) is
  'Mig 311. La única definición de qué falta para poder decir qué alérgenos tiene una ficha (ingredientes, preparaciones, dudas).';

commit;
