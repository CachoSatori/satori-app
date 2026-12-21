-- 292 · Vuelta atrás de «revisar y publicar» (Recetario PR 3).
-- Vuelve las tres funciones de la 246 a su cuerpo de la 246 (el contador deja de escribir y publicar: D4 del 30-nov),
-- saca las funciones nuevas y saca las tres tablas SOLO si están vacías: si ya tienen revisiones de los jefes, retiros o
-- lotes, se quedan (son decisiones de personas, regla de la 229) y se avisa. Sin las funciones nadie las escribe ni las
-- lee. Las versiones que se publicaron por acá quedan en la 246 (son historia; la 246 no conoce el retiro: una versión
-- retirada vuelve a contar como «la última publicada» para la 246 y el importador, que era su estado antes de la 292).
-- Con la 292 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10).
begin;
drop function if exists public.inv_receta_lote_deshacer(uuid);
drop function if exists public.recetario_propuesta_devolver(uuid, text, boolean);
drop function if exists public.recetario_propuestas_publicar(uuid, text, uuid[], text, date);
drop function if exists public.recetario_propuestas(text, text);
drop function if exists public.recetario_jefe_enviar(text, text, uuid, uuid, text);
drop function if exists public.recetario_jefe_guardar(text, text, uuid, uuid, uuid, text, jsonb, uuid, text);
drop function if exists public.recetario_jefe_fichas(text, text, uuid, text);
drop function if exists public._recetario_jefe(text, text, uuid, text);
drop function if exists public._recetario_contenido_normalizar(uuid, jsonb);
drop function if exists public._recetario_contenido_json(jsonb);
drop function if exists public._recetario_lineas_json(uuid);
drop function if exists public._recetario_fuente(uuid, text);
drop function if exists public._recetario_hoy();
drop function if exists public._recetario_publicada_base(uuid);
drop function if exists public._recetario_vigente(uuid, text, date);

-- las tres de la 246, con su cuerpo de la 246 (copiado tal cual)
create or replace function public._recetario_puede_escribir(p_local text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(case public.get_my_role()::text
    when 'owner' then p_local is null or exists (select 1 from public.locations l where l.id = p_local)
    when 'manager' then p_local is not null and p_local = any (public._recetario_mis_locales())
    else false
  end, false)
$$;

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

do $vuelta292$
begin
  if not exists (select 1 from public.inv_receta_propuestas) and not exists (select 1 from public.inv_receta_retiros)
     and not exists (select 1 from public.inv_receta_lotes) then
    drop table public.inv_receta_propuestas;
    drop table public.inv_receta_retiros;
    drop table public.inv_receta_lotes;
    drop function if exists public._recetario_propuesta_candado();
    drop function if exists public._recetario_retiro_candado();
    drop function if exists public._recetario_lote_candado();
  else
    raise notice '292 vuelta atrás: las tablas de revisiones, retiros y lotes tienen datos de personas: se quedan (sin funciones que las usen)';
  end if;
end $vuelta292$;
commit;
