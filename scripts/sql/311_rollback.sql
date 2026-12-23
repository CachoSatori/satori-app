-- 311 · Vuelta atrás. En prod va como migración nueva (regla 10: el .sql de la 311 no se borra), junto con el revert del código.
-- ⚠ Se pierde la marca «confirmado» de cada ingrediente (la lista de alérgenos queda) y vacío vuelve a leerse «ninguno».
--   Lo declarado por ficha queda en inv_receta_alergenos_declaraciones.
--   Quién confirmó y cuándo queda en inv_receta_insumo_cambios (campo «alergenos_revisado»): por eso su check no se achica.
-- Vuelve a poner, tal cual, los cuerpos de la 246 y la 248. Si otra migración (la 312, por ejemplo) editó después
-- recetario_version_publicar o recetario_importar_lote, se para: hay que rehacer esta vuelta atrás sobre el cuerpo nuevo.

begin;

do $guarda311r$
declare v_mal text;
begin
  select string_agg(x.f, ', ') into v_mal
    from (values ('public._recetario_insumo_cambio()', '33e8075d7237dfe00a102d448ae96580'),
                 ('public._recetario_alergenos_derivados(uuid)', '364964fefa5b84a106dab1bd2b8e9976'),
                 ('public.recetario_version_publicar(uuid,timestamptz)', 'da11dd69f124592b2a4dba19359032be'),
                 ('public.recetario_importar_lote(jsonb)', '8b5983a1a0f8abe6af9fd26c5d2aca09')) x(f, h)
    left join pg_proc p on p.oid = to_regprocedure(x.f)
   where p.oid is null or md5(p.prosrc) <> x.h;
  if v_mal is not null then
    raise exception '311 (vuelta atrás): no son las de la 311: %. Se para sin tocar nada', v_mal;
  end if;
end $guarda311r$;

drop function public.recetario_alergenos();
drop function public.recetario_insumo_alergenos_confirmar(uuid, text[], text[], text, boolean);
drop function public.recetario_alergenos_ficha(uuid);
drop function public.recetario_alergenos_declarar(uuid, uuid, text, text[], text[], uuid[]);
drop function public.recetario_alergenos_declaracion_quitar(uuid);
drop function public._recetario_alergenos_estado(uuid);
drop function public._recetario_alergenos_gerencia();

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

create or replace function public.recetario_importar_lote(p_lote jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_corrida bigint;
  f jsonb; x jsonb; g jsonb;
  v_nombre text; v_base text; v_ins record; v_rec public.inv_recetas; v_rid uuid; v_cat uuid; v_ident jsonb;
  v_prev public.inv_receta_importacion; v_pub public.inv_receta_versiones; v_borr public.inv_receta_versiones;
  v_lineas jsonb; v_dudas jsonb; v_subs uuid[]; v_ok boolean; v_u text; v_cant numeric; v_sub uuid; v_fam text;
  v_huella text; v_ver uuid; v_res jsonb; v_resultado text; v_vhuella text; v_estado text; v_cab jsonb;
  v_ins_creados int := 0; v_ins_conflicto int := 0; v_cambio int;
  v_resumen jsonb;
begin
  if v_uid is null or coalesce(public._recetario_rol(), '') <> 'owner' then
    raise exception 'Solo el owner importa recetas a la base de la marca' using errcode = '42501';
  end if;
  if p_lote->>'formato' is distinct from 'satori-fichas-2027/v1'
     or jsonb_typeof(p_lote->'fichas') is distinct from 'array' or jsonb_typeof(p_lote->'glosario') is distinct from 'array' then
    raise exception 'Lote con otro formato (se espera satori-fichas-2027/v1 con fichas y glosario)' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lote->'fichas') e group by e->>'id_origen' having count(*) > 1 or e->>'id_origen' is null) then
    raise exception 'Lote con id_origen vacío o repetido' using errcode = '22023';
  end if;

  insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote)
  values (v_uid, p_lote->>'formato', md5(p_lote::text)) returning id into v_corrida;

  -- ── 2.1 Glosario: crea lo que falta; un nombre que ya existe con otra base NO se cambia (sus líneas, dudosas).
  create temp table if not exists _imp248_ins (k text primary key, id uuid, base text, conflicto boolean) on commit drop;
  truncate _imp248_ins;
  for g in select value from jsonb_array_elements(p_lote->'glosario') loop
    v_nombre := btrim(coalesce(g->>'nombre', '')); v_base := g->>'unidad_base';
    if length(v_nombre) not between 1 and 120 or v_base is null or v_base not in ('g', 'ml', 'ud') then
      v_ins_conflicto := v_ins_conflicto + 1; continue;
    end if;
    select i.id, i.unidad_base into v_ins from public.inv_receta_insumos i where lower(btrim(i.nombre)) = lower(v_nombre);
    if v_ins.id is not null and v_ins.unidad_base <> v_base then
      insert into _imp248_ins values (lower(v_nombre), v_ins.id, v_ins.unidad_base, true) on conflict (k) do update set conflicto = true;
      v_ins_conflicto := v_ins_conflicto + 1; continue;
    end if;
    if v_ins.id is null then
      v_ins.id := public.recetario_insumo_guardar(null, v_nombre, v_base, '{}'::text[], true);
      v_ins_creados := v_ins_creados + 1;
    end if;
    insert into _imp248_ins values (lower(v_nombre), v_ins.id, v_base, false) on conflict (k) do nothing;
  end loop;

  -- ── 2.2 Identidad de cada receta (y la de las referidas). Adopta una referida si su ficha llegó.
  create temp table if not exists _imp248 (
    id_origen text primary key, receta_id uuid, ficha jsonb, referida boolean, tipo text, huella text,
    lineas jsonb, dudas jsonb, subs uuid[], ok boolean, resultado text) on commit drop;
  truncate _imp248;
  for f in select value from jsonb_array_elements(p_lote->'fichas') loop
    v_dudas := '[]'::jsonb; v_rid := null; v_rec := null;
    if f->>'area' is null or f->>'area' not in ('cocina', 'sushi', 'barra') or f->>'tipo' is null
       or f->>'tipo' not in ('plato', 'preparacion') or length(btrim(coalesce(f->>'nombre', ''))) not between 1 and 120 then
      insert into _imp248 values (f->>'id_origen', null, f, coalesce((f->>'referida')::boolean, false), f->>'tipo',
                                  md5(f::text), '[]', '[{"tipo":"ficha_invalida","detalle":"área, tipo o nombre fuera de la lista"}]', '{}', false, 'rechazada');
      continue;
    end if;
    select * into v_rec from public.inv_recetas where id_origen = f->>'id_origen';
    if v_rec.id is null and not coalesce((f->>'referida')::boolean, false) then
      select r.* into v_rec from public.inv_recetas r
       where r.id_origen in (select jsonb_array_elements_text(coalesce(f->'reemplaza', '[]'::jsonb)))
         and r.tipo = f->>'tipo' and r.area = f->>'area'
       order by r.creado_en limit 1;
      if v_rec.id is not null then
        perform public.recetario_receta_guardar(v_rec.id, v_rec.nombre, v_rec.area, v_rec.tipo, v_rec.categoria_id, v_rec.activa, f->>'id_origen');
        update public.inv_receta_importacion set id_origen = f->>'id_origen', referida = false where receta_id = v_rec.id;
        v_dudas := v_dudas || '[{"tipo":"adoptada","detalle":"era una sub-receta referida: se adoptó (mismo id)"}]';
      end if;
    end if;
    v_cat := null;
    if nullif(btrim(f->>'categoria'), '') is not null then
      select c.id into v_cat from public.inv_receta_categorias c
       where c.area = f->>'area' and lower(btrim(c.nombre)) = lower(btrim(f->>'categoria'));
      if v_cat is null then v_cat := public.recetario_categoria_guardar(null, f->>'area', left(btrim(f->>'categoria'), 80), 0, true); end if;
    end if;
    v_ident := jsonb_build_object('nombre', btrim(f->>'nombre'), 'area', f->>'area', 'tipo', f->>'tipo', 'categoria_id', v_cat);
    if v_rec.id is null then
      v_rid := public.recetario_receta_guardar(null, btrim(f->>'nombre'), f->>'area', f->>'tipo', v_cat, true, f->>'id_origen');
    else
      v_rid := v_rec.id;
      select * into v_prev from public.inv_receta_importacion where receta_id = v_rid;
      if jsonb_build_object('nombre', v_rec.nombre, 'area', v_rec.area, 'tipo', v_rec.tipo, 'categoria_id', v_rec.categoria_id) <> v_ident then
        if v_prev.receta_id is not null and v_prev.identidad is not null
           and v_prev.identidad <> jsonb_build_object('nombre', v_rec.nombre, 'area', v_rec.area, 'tipo', v_rec.tipo, 'categoria_id', v_rec.categoria_id) then
          v_dudas := v_dudas || '[{"tipo":"identidad_editada_a_mano","detalle":"nombre, área, tipo o categoría cambiados en la app: no se tocan"}]';
          v_ident := v_prev.identidad;
        else
          begin
            perform public.recetario_receta_guardar(v_rid, btrim(f->>'nombre'), f->>'area', f->>'tipo', v_cat, v_rec.activa, null);
          exception when others then
            v_dudas := v_dudas || jsonb_build_array(jsonb_build_object('tipo', 'identidad_no_actualizada', 'detalle', left(sqlerrm, 200)));
            v_ident := jsonb_build_object('nombre', v_rec.nombre, 'area', v_rec.area, 'tipo', v_rec.tipo, 'categoria_id', v_rec.categoria_id);
          end;
        end if;
      end if;
    end if;
    insert into _imp248 values (f->>'id_origen', v_rid, f || jsonb_build_object('_identidad', v_ident),
                                coalesce((f->>'referida')::boolean, false), f->>'tipo', md5(f::text), '[]', v_dudas, '{}', true, null);
  end loop;

  -- ── 2.3 Líneas: la base VUELVE a validar cada una (el lote no se cree a sí mismo).
  for f in select i.ficha from _imp248 i where not i.referida and i.receta_id is not null loop
    v_lineas := '[]'::jsonb; v_dudas := (select dudas from _imp248 where id_origen = f->>'id_origen'); v_subs := '{}';
    v_ok := true;
    for x in select value from jsonb_array_elements(coalesce(f->'lineas', '[]'::jsonb)) loop
      if not coalesce((x->>'valida')::boolean, false) then v_ok := false; continue; end if;
      v_u := x->>'unidad';
      if v_u is null or not exists (select 1 from public._recetario_unidad(v_u)) then
        v_dudas := v_dudas || jsonb_build_array(jsonb_build_object('tipo', 'unidad_desconocida', 'linea', x->'orden', 'detalle', 'base: unidad fuera de la tabla'));
        v_ok := false; continue;
      end if;
      v_cant := case when jsonb_typeof(x->'cantidad') = 'number' then (x->>'cantidad')::numeric end;
      if v_u <> 'a_gusto' and (v_cant is null or v_cant <= 0) then
        v_dudas := v_dudas || jsonb_build_array(jsonb_build_object('tipo', 'cantidad_invalida', 'linea', x->'orden', 'detalle', 'base: cantidad'));
        v_ok := false; continue;
      end if;
      if v_u = 'a_gusto' then v_cant := null; end if;
      if nullif(x->>'sub', '') is not null then
        select i.receta_id into v_sub from _imp248 i where i.id_origen = x->>'sub' and i.tipo = 'preparacion';
        if v_sub is null then
          select r.id into v_sub from public.inv_recetas r where r.id_origen = x->>'sub' and r.tipo = 'preparacion';
        end if;
        if v_sub is null then
          v_dudas := v_dudas || jsonb_build_array(jsonb_build_object('tipo', 'subreceta_sin_ficha', 'linea', x->'orden', 'detalle', 'base: la sub-receta no existe o no es preparación'));
          v_ok := false; continue;
        end if;
        v_subs := v_subs || v_sub;
        v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('subreceta_id', v_sub, 'cantidad', v_cant, 'unidad', v_u,
                                                                     'nota', left(nullif(btrim(x->>'texto'), ''), 200)));
      else
        select * into v_ins from _imp248_ins where k = lower(btrim(coalesce(x->>'insumo', '')));
        if v_ins.id is null or v_ins.conflicto then
          v_dudas := v_dudas || jsonb_build_array(jsonb_build_object('tipo', 'insumo_fuera_glosario', 'linea', x->'orden', 'detalle', 'base: insumo fuera del glosario'));
          v_ok := false; continue;
        end if;
        select u.base into v_fam from public._recetario_unidad(v_u) u;
        if v_fam is not null and v_fam <> v_ins.base then
          v_dudas := v_dudas || jsonb_build_array(jsonb_build_object('tipo', 'unidad_incompatible', 'linea', x->'orden', 'detalle', 'base: otra familia que el insumo'));
          v_ok := false; continue;
        end if;
        v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('insumo_id', v_ins.id, 'cantidad', v_cant, 'unidad', v_u,
                                                                     'nota', left(nullif(btrim(x->>'texto'), ''), 200)));
      end if;
    end loop;
    -- Completa: TODO lo de la fuente, sin dudas del lector ni de la base, con líneas y (preparación) con rinde.
    v_ok := v_ok and f->>'estado' = 'completa' and f->>'carpeta' = 'completas' and lower(coalesce(f->>'estado_fuente', '')) = 'completa'
            and coalesce((f->>'alergenos_revisados')::boolean, false)
            and jsonb_array_length(coalesce(f->'dudas', '[]'::jsonb)) = 0
            and not exists (select 1 from jsonb_array_elements(v_dudas) d where d->>'tipo' <> 'adoptada')
            and jsonb_array_length(v_lineas) > 0
            and (f->>'tipo' <> 'preparacion'
                 or (jsonb_typeof(f->'cabecera'->'rinde_cantidad') = 'number' and (f->'cabecera'->>'rinde_cantidad')::numeric > 0
                     and (select u.base from public._recetario_unidad(f->'cabecera'->>'rinde_unidad') u) is not null));
    update _imp248 set lineas = v_lineas, dudas = v_dudas, subs = v_subs, ok = v_ok where id_origen = f->>'id_origen';
  end loop;
  update _imp248 set ok = false where referida or receta_id is null;

  -- Ciclos dentro del lote: ninguna ficha de un ciclo se publica (la 246 los ve recién al publicar la segunda).
  with recursive camino (origen, nodo, ruta, ciclo) as (
    select i.receta_id, s, array[i.receta_id, s], s = i.receta_id from _imp248 i, unnest(i.subs) s
    union all
    select c.origen, s, c.ruta || s, s = any (c.ruta)
      from camino c join _imp248 i on i.receta_id = c.nodo, unnest(i.subs) s
     where not c.ciclo and cardinality(c.ruta) <= 12
  )
  update _imp248 i set ok = false,
         dudas = i.dudas || '[{"tipo":"ciclo","detalle":"base: sub-recetas en ciclo dentro del lote"}]'
   where i.receta_id in (select origen from camino where ciclo and nodo = origen);

  -- Una ficha completa usa solo sub-recetas que quedan completas (o ya publicadas en la base). Punto fijo.
  loop
    update _imp248 i set ok = false
     where i.ok and exists (
       select 1 from unnest(i.subs) s
        where not exists (select 1 from _imp248 j where j.receta_id = s and j.ok)
          and (exists (select 1 from _imp248 j where j.receta_id = s)
               or not exists (select 1 from public.inv_receta_versiones v
                               where v.receta_id = s and v.location_id is null and v.estado = 'publicada')));
    get diagnostics v_cambio = row_count;
    exit when v_cambio = 0;
  end loop;

  -- ── 2.4 Escribir: por ficha, en su subtransacción. Preparaciones primero.
  for f in select i.ficha from _imp248 i where i.receta_id is not null
            order by i.referida desc, (i.tipo = 'preparacion') desc, i.id_origen loop
    select * into v_prev from public.inv_receta_importacion where receta_id = (select receta_id from _imp248 where id_origen = f->>'id_origen');
    select receta_id, huella, ok, lineas, dudas into v_rid, v_huella, v_ok, v_lineas, v_dudas from _imp248 where id_origen = f->>'id_origen';
    v_estado := case when v_ok then 'completa' else 'por_completar' end;
    v_ver := v_prev.version_id; v_vhuella := v_prev.version_huella; v_resultado := null;

    if v_prev.receta_id is not null and v_prev.huella_fuente = v_huella and v_prev.estado = v_estado
       and v_prev.resultado not like 'conflicto%' and v_prev.resultado <> 'error' then
      v_resultado := 'sin_cambios';
    elsif coalesce((f->>'referida')::boolean, false) then
      v_resultado := case when v_prev.receta_id is null then 'creada' else 'actualizada' end;
    else
      select * into v_pub from public.inv_receta_versiones
       where receta_id = v_rid and location_id is null and estado = 'publicada' order by numero desc limit 1;
      select * into v_borr from public.inv_receta_versiones
       where receta_id = v_rid and location_id is null and estado = 'borrador' and creado_por = v_uid;
      if v_pub.id is not null and v_pub.id is distinct from v_prev.version_id then
        v_resultado := 'conflicto_publicada_a_mano';
      elsif v_borr.id is not null and v_borr.id is distinct from v_prev.version_id then
        v_resultado := 'conflicto_borrador_a_mano';
      elsif v_borr.id is not null and public._recetario_huella(v_borr.id) is distinct from v_prev.version_huella then
        v_resultado := 'conflicto_borrador_editado';
      end if;
      if v_resultado is null then
        v_cab := jsonb_build_object(
          'rinde_cantidad', f->'cabecera'->'rinde_cantidad', 'rinde_unidad', f->'cabecera'->'rinde_unidad',
          'porcion_texto', f->'cabecera'->'porcion_texto', 'presentacion', f->'cabecera'->'presentacion',
          'decoracion', f->'cabecera'->'decoracion', 'notas', f->'cabecera'->'notas',
          'pasos', coalesce(f->'cabecera'->'pasos', '[]'::jsonb), 'pcc', coalesce(f->'cabecera'->'pcc', '[]'::jsonb),
          'alergenos', case when v_ok and coalesce((f->>'alergenos_revisados')::boolean, false) then f->'cabecera'->'alergenos' end,
          'nota_cambio', 'Importada de Drive (corrida ' || v_corrida || ')');
        if (v_cab->>'rinde_unidad') is not null and (select u.base from public._recetario_unidad(v_cab->>'rinde_unidad') u) is null then
          v_cab := v_cab || '{"rinde_cantidad": null, "rinde_unidad": null}';
        end if;
        begin
          v_ver := public.recetario_version_guardar(v_rid, null, v_borr.id, v_cab, v_lineas);
          if v_ok then
            v_res := public.recetario_version_publicar(v_ver, null);
            v_ver := (v_res->>'version_id')::uuid;
            v_resultado := v_res->>'resultado';                       -- publicada | sin_cambios
          else
            v_resultado := case when v_prev.receta_id is null then 'creada' else 'actualizada' end;
          end if;
          v_vhuella := public._recetario_huella(v_ver);
        exception when others then
          v_resultado := 'error';
          v_dudas := v_dudas || jsonb_build_array(jsonb_build_object('tipo', 'error_al_guardar', 'detalle', left(sqlstate || ': ' || sqlerrm, 300)));
          v_estado := 'por_completar';
          v_ver := v_prev.version_id; v_vhuella := v_prev.version_huella;
        end;
      end if;
    end if;

    update _imp248 set resultado = v_resultado where id_origen = f->>'id_origen';
    if v_resultado = 'sin_cambios' and v_prev.receta_id is not null and v_prev.huella_fuente = v_huella then
      continue;                                                       -- nada que escribir, ni el seguimiento
    end if;
    insert into public.inv_receta_importacion as t (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente,
                                                    version_id, version_huella, identidad, resultado, corrida_id, actualizado_en)
    values (v_rid, f->>'id_origen', coalesce((f->>'referida')::boolean, false),
            case when v_resultado like 'conflicto%' or v_resultado = 'error' then coalesce(v_prev.huella_fuente, v_huella) else v_huella end,
            v_estado, coalesce(f->'dudas', '[]'::jsonb) || v_dudas, f - '_identidad', v_ver, v_vhuella, f->'_identidad', v_resultado,
            v_corrida, now())
    on conflict (receta_id) do update set
      id_origen = excluded.id_origen, referida = excluded.referida, huella_fuente = excluded.huella_fuente,
      estado = excluded.estado, dudas = excluded.dudas, fuente = excluded.fuente, version_id = excluded.version_id,
      version_huella = excluded.version_huella, identidad = excluded.identidad, resultado = excluded.resultado,
      corrida_id = excluded.corrida_id, actualizado_en = excluded.actualizado_en;
  end loop;

  -- ── 2.5 Resumen (solo conteos, sin nombres)
  select jsonb_build_object(
    'corrida', v_corrida,
    'fichas', count(*) filter (where not referida),
    'referidas', count(*) filter (where referida),
    'rechazadas', count(*) filter (where resultado = 'rechazada'),
    'completas', count(*) filter (where not referida and ok and resultado in ('publicada', 'sin_cambios')),
    'por_completar', count(*) filter (where not referida and not ok and resultado <> 'rechazada'
                                       and jsonb_array_length(coalesce(ficha->'dudas', '[]'::jsonb)) = 0
                                       and not exists (select 1 from jsonb_array_elements(dudas) d where d->>'tipo' <> 'adoptada')),
    'dudosas', count(*) filter (where not referida and resultado <> 'rechazada'
                                 and (jsonb_array_length(coalesce(ficha->'dudas', '[]'::jsonb)) > 0
                                      or exists (select 1 from jsonb_array_elements(dudas) d where d->>'tipo' <> 'adoptada'))),
    'resultados', (select jsonb_object_agg(r, n) from (select resultado r, count(*) n from _imp248 group by 1) q),
    'insumos_creados', v_ins_creados, 'insumos_en_conflicto', v_ins_conflicto,
    'no_vinieron', (select count(*) from public.inv_receta_importacion t
                     where not t.referida and t.id_origen not in (select id_origen from _imp248)))
    into v_resumen from _imp248;
  update public.inv_receta_import_corridas set resumen = v_resumen where id = v_corrida;
  return v_resumen;
end $$;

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

drop function public._recetario_alergenos_faltan(uuid[], uuid[], text);
drop function public._recetario_alergenos_arbol(uuid[], uuid[], text);
drop function public._recetario_alergenos_freno(uuid);
drop function public._recetario_alergenos_versiones(uuid, text);
drop function public._recetario_alergenos_textos(uuid[]);
drop function public._recetario_alergenos_dudas();
drop function public._recetario_alergenos_lineas();
drop function public._recetario_alergenos_enviadas();
drop function public._recetario_alergenos_palabras(text);

-- Lo que declaró el owner no se borra: si hay algo, la tabla queda (cerrada, con su candado) y solo se va vacía.
do $decl311$ begin
  if not exists (select 1 from public.inv_receta_alergenos_declaraciones) then
    drop table public.inv_receta_alergenos_declaraciones;
    drop function public._recetario_declaracion_candado();
  end if;
end $decl311$;

alter table public.inv_receta_insumos drop column alergenos_revisado_en, drop column alergenos_revisado_por;
comment on column public.inv_receta_insumos.alergenos is null;

commit;
