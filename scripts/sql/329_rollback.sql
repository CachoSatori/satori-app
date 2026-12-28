-- 329 · Vuelta atrás: la base vuelve a aceptar una ficha a la que le falta una preparación (queda solo el freno de la pantalla, #698).
-- Devuelve los seis cuerpos anteriores (246, 248, 292, 298, 299 + 312 y 298 + 321) y lo comprueba por md5. No borra ni cambia datos: las revisiones que
-- un «Deshacer» dejó en «descartada» quedan así. Con la 329 en el ledger de prod, va como migración nueva (regla 10). Va ANTES que las
-- vueltas atrás de la 321 y la 312: con la 329 puesta, esas se paran.
begin;
do $antes329$
begin
  if to_regprocedure('public._recetario_sin_publicar(uuid[])') is null then
    raise exception '329 (vuelta atrás): la 329 no está puesta: se para sin tocar nada';
  end if;
end $antes329$;

create function pg_temp.volver329(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '329 (vuelta atrás): en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

select pg_temp.volver329('public.recetario_version_publicar(uuid,timestamptz)',
  $b$  -- 329: con el turno tomado, nadie deshace lo que lleva entre esta pregunta y la publicación
  if exists (select 1 from public.inv_receta_lineas where version_id = v.id and subreceta_id is not null) then
    perform public._recetario_turno_publicar();
    v_motivo := public._recetario_sin_publicar((select array_agg(subreceta_id) from public.inv_receta_lineas where version_id = v.id and subreceta_id is not null));
    if v_motivo is not null then
      raise exception 'lleva %, sin publicar. Publicá primero lo que lleva', v_motivo using errcode = '22023';
    end if;
  end if;
  v_motivo := public._recetario_arbol_error(v.receta_id, v.location_id,$b$,
  $a$  v_motivo := public._recetario_arbol_error(v.receta_id, v.location_id,$a$);

select pg_temp.volver329('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)',
  $b$v_tipo text; v_borr_desc boolean; v_falta text;$b$,
  $a$v_tipo text; v_borr_desc boolean;$a$,
  $b$  foreach v_id in array (      -- 329: por escalón (una ficha va después de las que lleva); a igual escalón, por id, como antes
    with lote as (select distinct u as id from unnest(p_ids) u),
         q as (select l.id, z.receta_id, public._recetario_contenido_subs(z.contenido) as subs
                 from lote l join public.inv_receta_propuestas z on z.id = l.id and z.estado = 'enviada' and z.location_id = p_local),
         e as (select * from public._recetario_escalones((select jsonb_agg(jsonb_build_object('ficha', q.receta_id, 'subs', to_jsonb(q.subs))) from q)))
    select array_agg(l.id order by coalesce(e.escalon, 0), l.id) from lote l left join q on q.id = l.id left join e on e.ficha = q.receta_id) loop$b$,
  $a$  foreach v_id in array (select array_agg(distinct u) from unnest(p_ids) u) loop$a$,
  $b$    -- 329: lleva algo que no está publicado (ni acaba de publicarse en este lote): no se publica, y las demás siguen
    v_falta := public._recetario_sin_publicar(public._recetario_contenido_subs(p.contenido));
    if v_falta is not null then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'falta_preparacion',
                   'detalle', '22023: lleva ' || v_falta || ', sin publicar. Publicá primero lo que lleva')); continue;
    end if;
    v_tipo := case when public._recetario_publicada_base(p.receta_id) then p_tipo_cambio else 'primera' end;$b$,
  $a$    v_tipo := case when public._recetario_publicada_base(p.receta_id) then p_tipo_cambio else 'primera' end;$a$);

select pg_temp.volver329('public.inv_receta_lote_deshacer(uuid)',
  $b$v_res jsonb; v_r public.inv_receta_retiros;
  v_recetas uuid[]; v_estaban uuid[]; v_valian uuid[]; v_mal text; v_desc int := 0;$b$,
  $a$v_res jsonb; v_r public.inv_receta_retiros;$a$,
  $b$  set constraints public.trg_inv_receta_retiros_arbol deferred;
  -- 329: cómo estaba, para comparar con cómo queda
  select coalesce(array_agg(distinct w.receta_id), '{}') into v_recetas
    from jsonb_array_elements(l.filas) e join public.inv_receta_versiones w on w.id = (e->>'version')::uuid
   where e->>'resultado' in ('publicada', 'sin_cambios');
  select coalesce(array_agg(x), '{}') into v_estaban from unnest(v_recetas) x where public._recetario_publicada_base(x);
  v_valian := public._recetario_valen(v_recetas);$b$,
  $a$  set constraints public.trg_inv_receta_retiros_arbol deferred;$a$,
  $b$    begin
      update public.inv_receta_propuestas set estado = 'enviada', version_publicada = null, lote_id = null, resuelto_por = null,
             resuelto_en = null, actualizado_en = now()
       where id = (f->>'propuesta')::uuid;
    exception when unique_violation then      -- 329: ya hay otra revisión abierta de esta ficha en este local (una sola, 292): queda esa
      update public.inv_receta_propuestas set estado = 'descartada', version_publicada = null, lote_id = null, resuelto_por = v_uid,
             resuelto_en = now(), actualizado_en = now(), motivo_devolucion = 'Se deshizo su lote y esta ficha ya tenía otra revisión sin publicar: queda la otra'
       where id = (f->>'propuesta')::uuid;
      v_desc := v_desc + 1;
    end;$b$,
  $a$    update public.inv_receta_propuestas set estado = 'enviada', version_publicada = null, lote_id = null, resuelto_por = null,
           resuelto_en = null, actualizado_en = now()
     where id = (f->>'propuesta')::uuid;$a$,
  $b$  v_mal := public._recetario_deshacer_incompleta(v_recetas, v_estaban, v_valian);      -- 329: nada queda incompleto por deshacer
  if v_mal is not null then raise exception 'No se deshizo nada: %', v_mal using errcode = '22023'; end if;
  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok - v_desc, 'cambiados_despues', v_despues, 'ya_deshecho', false, 'descartadas', v_desc);$b$,
  $a$  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok, 'cambiados_despues', v_despues, 'ya_deshecho', false);$a$);

select pg_temp.volver329('public._inv_vinculos_lote_deshacer(uuid,uuid)',
  $b$  if l.tipo = 'venta' then      -- 329: el turno antes de preguntar quién lleva la ficha: nadie publica un plato con ella mientras tanto
    begin
      perform public._recetario_turno_publicar();
    exception when sqlstate '55P03' then
      raise exception 'Otra persona está publicando recetas en este momento: no se deshizo nada. Probá de nuevo en unos segundos' using errcode = '55P03';
    end;
  end if;
  -- los mismos candados que al ligar y en el mismo orden: códigos → ingredientes → productos → fichas$b$,
  $a$  -- los mismos candados que al ligar y en el mismo orden: códigos → ingredientes → productos → fichas$a$,
  $b$                 or exists (select 1 from public.inv_receta_pos p where p.receta_id = v_rec and p.vigente and p.id <> all (v_nuevos))
                 or exists (select 1 from public._recetario_quien_lleva(array[v_rec]))      -- 329$b$,
  $a$                 or exists (select 1 from public.inv_receta_pos p where p.receta_id = v_rec and p.vigente and p.id <> all (v_nuevos))$a$);

select pg_temp.volver329('public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)',
  $b$    if p_tipo = 'preparacion' and v_viejo.tipo <> 'preparacion' then      -- 329: con el turno, para que nadie deshaga la que sí lo dice
      perform public._recetario_turno_publicar();
      if public._recetario_sin_rinde(public._recetario_valen(array[p_id])) then
        raise exception '«%» está publicada y no dice cuánto rinde: publicá primero una versión con su rinde y después pasala a preparación', v_viejo.nombre using errcode = '22023';
      end if;
    end if;
    update public.inv_recetas set nombre = btrim(p_nombre)$b$,
  $a$    update public.inv_recetas set nombre = btrim(p_nombre)$a$);

select pg_temp.volver329('public.recetario_importar_lote(jsonb)',
  $b$  v_ins_creados int := 0; v_ins_conflicto int := 0; v_cambio int; v_listas uuid[]; v_frenada boolean;$b$,
  $a$  v_ins_creados int := 0; v_ins_conflicto int := 0; v_cambio int;$a$,
  $b$  perform public._recetario_turno_publicar();      -- 329: antes de trabar ninguna ficha; mientras importa, nadie publica ni deshace
  insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote)$b$,
  $a$  insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote)$a$,
  $b$  select coalesce(array_agg(i.receta_id), '{}') into v_listas from _imp248 i where i.ok;      -- 329: a estas solo les puede faltar lo que llevan
  -- Una ficha completa usa solo sub-recetas que quedan completas (o ya publicadas en la base). Punto fijo.$b$,
  $a$  -- Una ficha completa usa solo sub-recetas que quedan completas (o ya publicadas en la base). Punto fijo.$a$,
  $b$               or not public._recetario_publicada_base(s)));$b$,
  $a$               or not exists (select 1 from public.inv_receta_versiones v
                               where v.receta_id = s and v.location_id is null and v.estado = 'publicada')));$a$,
  $b$  for f in select i.ficha from _imp248 i      -- 329: una preparación que lleva otra va después de ella
              left join public._recetario_escalones((select jsonb_agg(jsonb_build_object('ficha', z.receta_id, 'subs', to_jsonb(z.subs))) from _imp248 z where z.receta_id is not null)) e
                on e.ficha = i.receta_id
            where i.receta_id is not null
            order by i.referida desc, (i.tipo = 'preparacion') desc, coalesce(e.escalon, 0), i.id_origen loop$b$,
  $a$  for f in select i.ficha from _imp248 i where i.receta_id is not null
            order by i.referida desc, (i.tipo = 'preparacion') desc, i.id_origen loop$a$,
  $b$    select receta_id, huella, ok, lineas, dudas, subs into v_rid, v_huella, v_ok, v_lineas, v_dudas, v_subs from _imp248 where id_origen = f->>'id_origen';
    -- 329: que lo que lleva haya venido en el lote no alcanza (pudo dar «sin cambios» y estar deshecha, chocar o fallar): tiene que estar publicado
    v_frenada := v_rid = any (v_listas) and (not v_ok or public._recetario_sin_publicar(v_subs) is not null);
    if v_frenada then
      v_ok := false;
      update _imp248 set ok = false where id_origen = f->>'id_origen';
    end if;$b$,
  $a$    select receta_id, huella, ok, lineas, dudas into v_rid, v_huella, v_ok, v_lineas, v_dudas from _imp248 where id_origen = f->>'id_origen';$a$,
  $b$    if v_prev.receta_id is not null and v_prev.huella_fuente = v_huella
       and (v_prev.estado = v_estado or (v_frenada and v_prev.estado = 'completa'))      -- 329: ya se había publicado y no cambió: no se toca$b$,
  $a$    if v_prev.receta_id is not null and v_prev.huella_fuente = v_huella and v_prev.estado = v_estado$a$);

drop function pg_temp.volver329(text, text[]);
drop function public._recetario_deshacer_incompleta(uuid[], uuid[], uuid[]);
drop function public._recetario_quien_lleva(uuid[]);
drop function public._recetario_sin_rinde(uuid[]);
drop function public._recetario_valen(uuid[]);
drop function public._recetario_escalones(jsonb);
drop function public._recetario_contenido_subs(jsonb);
drop function public._recetario_sin_publicar(uuid[]);

do $queda329$
declare v text;
begin
  select string_agg(f.sig, ', ' order by f.sig) into v
    from (values
      ('public.recetario_version_publicar(uuid,timestamptz)', '33670582b89651cb1bdc000ea94bf9ae'),
      ('public.recetario_importar_lote(jsonb)', '79c26ee4bb43488512581416e3dd4287'),
      ('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)', '7007bb2c0cf011d4746aed26dee20ec1'),
      ('public.inv_receta_lote_deshacer(uuid)', '00c53e4a1e0ed13e90fea6e3ac65480b'),
      ('public._inv_vinculos_lote_deshacer(uuid,uuid)', '56a3e5e7c6ca99a74a9b09b835d9c927'),
      ('public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)', '21c4de8d431f3074da422f4b7022c0f1')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if v is not null then
    raise exception '329 (vuelta atrás): no quedaron como antes: %. No se cambió nada', v;
  end if;
end $queda329$;
commit;
