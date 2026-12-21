-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 299 · Publicar recetas: el owner también las que revisó él, y solo lo que se vio        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Decisión del dueño (21-dic), la misma que la 295 para el conteo: RC-11 («quien
--   revisa no publica lo suyo») sigue para el contador; el owner queda afuera.
-- Qué cambia, solo en `recetario_propuestas_publicar` (cuerpo de la 292):
--   1. RC-11 no frena al owner. Queda el rastro de quién revisó y quién publicó.
--   2. Parámetro nuevo y opcional `p_vistas` ({id de la revisión: enviado_en que se mostró}). Si el jefe la reenvió después de que
--      quien publica la leyó, esa fila responde «cambio_despues» y no se publica; las demás siguen. Sin `p_vistas` (una app
--      abierta de antes) se comporta como hasta ahora.
--   Un parámetro más es otra función para Postgres: se saca la de 5 argumentos y se crea la de 6, con los mismos permisos.
-- Qué NO cambia: quién publica (owner y contador), local, estados, lotes, «Deshacer» ni ninguna otra función.
-- No toca tablas, datos, caja (I5), stock ni sagrados. Sin pg_net.
-- Guarda: md5 del cuerpo vigente (prod = repo, 21-dic). Si no coincide, se para sin tocar nada.
-- Vuelta atrás: scripts/sql/299_rollback.sql. Pruebas: scripts/sql/299_pruebas.py.

begin;

do $guarda299$
declare v text;
begin
  select md5(prosrc) into v from pg_proc where oid = to_regprocedure('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)');
  if v is distinct from 'e9fc421e93cfaa0673556b3662069a8b' then
    raise exception '299: recetario_propuestas_publicar (%) no es la de la 292: se para sin tocar nada', v;
  end if;
end $guarda299$;

drop function public.recetario_propuestas_publicar(uuid, text, uuid[], text, date);

create function public.recetario_propuestas_publicar(p_lote uuid, p_local text, p_ids uuid[], p_tipo_cambio text default null,
                                                     p_desde date default null, p_vistas jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_rol text := coalesce(public._recetario_rol(), ''); v_lote public.inv_receta_lotes;
  v_id uuid; p public.inv_receta_propuestas; v_filas jsonb := '[]'; v_fila jsonb; v_rec public.inv_recetas;
  v_mis_emp uuid[]; v_desde timestamptz; v_ver uuid; v_res jsonb; v_mala uuid; v_retiro uuid; v_anulado uuid;
  v_fuente public.inv_receta_versiones; v_cab jsonb; v_lin jsonb; x jsonb; v_ins uuid; v_base text; v_imp uuid; v_imp_h text;
  v_mio uuid; v_tipo text; v_borr_desc boolean;
begin
  if v_uid is null or v_rol not in ('owner', 'contador') then
    raise exception 'Publican el dueño y el contador' using errcode = '42501';
  end if;
  if p_local is null or not (p_local = any (public._recetario_mis_locales())) then
    raise exception 'local desconocido' using errcode = '42501';
  end if;
  if p_lote is null or p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then
    raise exception 'falta el lote o las fichas (200 como máximo)' using errcode = '22023';
  end if;
  if p_tipo_cambio is not null and p_tipo_cambio not in ('corrige_error', 'cambia_desde') then
    raise exception 'tipo de cambio desconocido' using errcode = '22023';
  end if;
  if p_desde is not null and p_desde < public._recetario_hoy() then
    raise exception 'un cambio rige desde hoy o desde un día que viene' using errcode = '22023';
  end if;
  select * into v_lote from public.inv_receta_lotes where id = p_lote;
  if found then
    if v_lote.hecho_por <> v_uid or v_lote.tipo <> 'publicar' or v_lote.location_id <> p_local then
      raise exception 'id del lote repetido' using errcode = '22023';
    end if;
    return coalesce(v_lote.resultado, '{}'::jsonb) || jsonb_build_object('repetido', true);
  end if;
  insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values (p_lote, p_local, 'publicar', v_uid);
  select coalesce(array_agg(e.id), '{}') into v_mis_emp from public.employees e where e.profile_id = v_uid;
  v_desde := case when p_tipo_cambio = 'cambia_desde' and p_desde > public._recetario_hoy()
                  then (p_desde::timestamp at time zone 'America/Costa_Rica') end;

  foreach v_id in array (select array_agg(distinct u) from unnest(p_ids) u) loop
    v_fila := jsonb_build_object('propuesta', v_id);
    select * into p from public.inv_receta_propuestas where id = v_id for update;
    if not found or p.location_id <> p_local then
      v_filas := v_filas || jsonb_build_array(v_fila || '{"resultado":"no_existe"}'); continue;
    end if;
    v_fila := v_fila || jsonb_build_object('receta', p.receta_id);
    if p.estado = 'publicada' then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'ya_publicada', 'version', p.version_publicada)); continue;
    end if;
    if p.estado <> 'enviada' then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'no_enviada', 'estado', p.estado)); continue;
    end if;
    -- 299: el jefe la reenvió después de que quien publica la leyó: no se publica algo que no se vio
    if p_vistas is not null and (p_vistas->>(v_id::text))::timestamptz is distinct from p.enviado_en then
      v_filas := v_filas || jsonb_build_array(v_fila || '{"resultado":"cambio_despues"}'); continue;
    end if;
    -- RC-11: quien revisó no publica lo suyo. 299: el owner sí (decisión del dueño, 21-dic); queda quién revisó y quién publicó
    if v_rol <> 'owner' and (v_uid = p.perfil_id or v_uid = any (p.revisores_perfil) or p.revisores && v_mis_emp) then
      v_filas := v_filas || jsonb_build_array(v_fila || '{"resultado":"la_reviso_quien_publica"}'); continue;
    end if;
    if p.accion not in ('asi_lo_hacemos', 'se_compra_hecha') then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'no_es_contenido', 'accion', p.accion)); continue;
    end if;
    v_tipo := case when public._recetario_publicada_base(p.receta_id) then p_tipo_cambio else 'primera' end;
    if v_tipo is null then
      v_filas := v_filas || jsonb_build_array(v_fila || '{"resultado":"falta_tipo_de_cambio"}'); continue;
    end if;
    begin
      select * into v_rec from public.inv_recetas where id = p.receta_id for update;
      v_borr_desc := false; v_retiro := null; v_anulado := null; v_imp := null; v_imp_h := null; v_mio := null;
      -- cabecera: la de lo que el jefe revisó (pasos, cuidados, alérgenos…), leída ANTES de descartar nada
      select * into v_fuente from public.inv_receta_versiones where id = coalesce(p.sobre_version, public._recetario_fuente(p.receta_id, p_local));
      -- el borrador importado que nadie tocó se descarta (248: después, el importador ya no la toca)
      select i.version_id, i.version_huella into v_imp, v_imp_h
        from public.inv_receta_importacion i join public.inv_receta_versiones v on v.id = i.version_id
       where i.receta_id = p.receta_id and v.estado = 'borrador' and v.location_id is null;
      if v_imp is not null and public._recetario_huella(v_imp) is not distinct from v_imp_h then
        delete from public.inv_receta_versiones where id = v_imp;
        v_borr_desc := true;
      end if;
      select v.id into v_mio from public.inv_receta_versiones v
       where v.receta_id = p.receta_id and v.location_id is null and v.estado = 'borrador' and v.creado_por = v_uid;
      if v_mio is not null then
        raise exception using errcode = 'P0292', message = 'borrador_propio';
      end if;
      v_cab := jsonb_build_object(
        'metodo', v_fuente.metodo, 'prep_min', v_fuente.prep_min, 'coccion_min', v_fuente.coccion_min,
        'rinde_cantidad', coalesce(p.contenido->'rinde'->'cantidad', to_jsonb(v_fuente.rinde_cantidad)),
        'rinde_unidad', coalesce(p.contenido->'rinde'->>'unidad', v_fuente.rinde_unidad),
        'porcion_texto', v_fuente.porcion_texto, 'presentacion', v_fuente.presentacion, 'decoracion', v_fuente.decoracion,
        'notas', v_fuente.notas, 'pasos', coalesce(v_fuente.pasos, '[]'), 'pcc', coalesce(v_fuente.pcc, '[]'),
        'alergenos', case when v_fuente.alergenos is null then null else to_jsonb(v_fuente.alergenos) end,
        'foto_path', case when split_part(coalesce(v_fuente.foto_path, ''), '/', 1) = 'base' then v_fuente.foto_path end,
        'nota_cambio', left('Revisión del jefe (app)' || coalesce(': ' || (p.contenido->>'nota'), ''), 500));
      -- líneas: un ingrediente nuevo se crea en el glosario (por la 246); si ya existe ese nombre con otra medida, error
      v_lin := '[]';
      for x in select value from jsonb_array_elements(coalesce(p.contenido->'lineas', '[]')) loop
        if x ? 'insumo_nuevo' then
          select i.id, i.unidad_base into v_ins, v_base from public.inv_receta_insumos i
           where lower(btrim(i.nombre)) = lower(btrim(x->'insumo_nuevo'->>'nombre'));
          if v_ins is not null and v_base <> x->'insumo_nuevo'->>'unidad_base' then
            raise exception 'el ingrediente nuevo «%» ya existe con otra medida', x->'insumo_nuevo'->>'nombre' using errcode = '22023';
          end if;
          if v_ins is null then
            v_ins := public.recetario_insumo_guardar(null, x->'insumo_nuevo'->>'nombre', x->'insumo_nuevo'->>'unidad_base', '{}'::text[], true);
          end if;
          x := (x - 'insumo_nuevo') || jsonb_build_object('insumo_id', v_ins);
        end if;
        v_lin := v_lin || jsonb_build_array(x);
      end loop;
      -- «corrige un error»: la versión que vale hoy (después de sus correcciones) queda retirada por la nueva
      v_mala := case when v_tipo = 'corrige_error' then public._recetario_vigente(p.receta_id, null, public._recetario_hoy()) end;
      v_ver := public.recetario_version_guardar(p.receta_id, null, null, v_cab, v_lin);
      v_res := public.recetario_version_publicar(v_ver, case when v_tipo = 'cambia_desde' then v_desde end);
      v_ver := (v_res->>'version_id')::uuid;
      if v_res->>'resultado' = 'publicada' then
        if v_tipo = 'corrige_error' and v_mala is not null and v_mala <> v_ver then
          insert into public.inv_receta_retiros (version_id, motivo, corregida_por, lote_id, hecho_por)
          values (v_mala, 'corrige_error', v_ver, p_lote, v_uid) returning id into v_retiro;
        end if;
      else
        -- la 246 dice «sin cambios»: es igual a la última publicada; si esa estaba retirada con «deshacer», vuelve a valer
        update public.inv_receta_retiros set anulado_por = v_uid, anulado_en = now()
         where version_id = v_ver and anulado_en is null and motivo = 'deshacer'
        returning id into v_anulado;
      end if;
      update public.inv_receta_propuestas set estado = 'publicada', version_publicada = v_ver, lote_id = p_lote,
             resuelto_por = v_uid, resuelto_en = now(), actualizado_en = now()
       where id = p.id;
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_strip_nulls(jsonb_build_object(
                   'resultado', v_res->>'resultado', 'version', v_ver, 'numero', (v_res->>'numero')::int, 'tipo', v_tipo,
                   'retiro_creado', v_retiro, 'retiro_anulado', v_anulado, 'corrige', case when v_retiro is not null then v_mala end,
                   'borrador_importado_descartado', case when v_borr_desc then true end)));
    exception when others then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object(
                   'resultado', case when sqlstate = 'P0292' then sqlerrm else 'error' end,
                   'detalle', case when sqlstate = 'P0292' then null else left(sqlstate || ': ' || sqlerrm, 300) end));
    end;
  end loop;

  v_res := jsonb_build_object('lote', p_lote, 'filas', v_filas,
             'publicadas', (select count(*) from jsonb_array_elements(v_filas) f where f->>'resultado' in ('publicada', 'sin_cambios')),
             'repetido', false);
  update public.inv_receta_lotes set filas = v_filas, resultado = v_res where id = p_lote;
  return v_res;
end $$;

revoke all on function public.recetario_propuestas_publicar(uuid, text, uuid[], text, date, jsonb) from public, anon;
grant execute on function public.recetario_propuestas_publicar(uuid, text, uuid[], text, date, jsonb) to authenticated, service_role;

commit;
