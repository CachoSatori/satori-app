-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 329 · La base no deja publicar una ficha a la que le falta una preparación             ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge (esquema: cuatro funciones editadas y cinco internas nuevas). Decisión del dueño (28-dic).
--
-- El problema: desde el #698 la pantalla «Para publicar» no manda un plato incompleto, pero la base lo acepta. Queda abierto por la API,
-- con una app vieja, con el importador, al deshacer un lote y con dos personas en el mismo instante.
--
-- Incompleta = lleva otra ficha (`subreceta_id`: una preparación, o un plato en un combo) sin versión publicada que valga. La definición
-- es una sola y ya existía: _recetario_publicada_base (292), la misma que la pantalla lee como `sub_publicada`.
--
-- Qué cambia:
--   1. recetario_version_publicar (246): no publica una incompleta y dice qué le falta. Para todos los que publican y también para la
--      variante de un local. Antes de mirar toma el turno de publicar (312): quien deshace también lo toma (321), así que
--      entre la pregunta y la publicación nadie retira lo que lleva.
--   2. recetario_propuestas_publicar (299 + 312): publica primero lo que otras fichas del lote llevan, en cadena. La que no puede responde
--      «falta_preparacion», con lo que le falta en `detalle`; las demás siguen.
--   3. inv_receta_lote_deshacer (298 + 321): mira cómo queda todo al final, como la 321, y es todo o nada. No deshace si otra ficha
--      publicada que vale (hoy o desde una fecha que viene, en la base o en un local) se quedaría sin lo que lleva, ni si volvería a valer
--      una versión anterior incompleta. Y si el jefe ya tiene otra revisión abierta de esa ficha, queda esa y la del lote pasa a
--      «descartada»: antes chocaba el índice «una sola abierta» (23505) y se caía el lote entero.
--   4. recetario_importar_lote (248): publica en orden de dependencia y, justo antes de publicar cada ficha, mira si lo que lleva quedó
--      publicado de verdad. Si no, la deja «por completar». Una ficha que ya estaba completa y no cambió no se vuelve a escribir.
-- Reemplaza una regla de la 312: un combo con un plato sin publicar ya no se publica. El control al deshacer mira solo lo que ese lote cambia:
-- una ficha que ya estaba incompleta de antes no frena nada.
--
-- Qué NO cambia: quién publica y quién deshace, reventa, «se compra hecha», guardar borradores, lo ya publicado, Salud y Costos.
-- No escribe datos. No toca Caja (cash_movements, I5), sagrados, permisos ni stock. Sin pg_net.
-- Va después de la 312 y la 321: la guarda se para si algún cuerpo no es el esperado. Vuelta atrás: scripts/sql/329_rollback.sql.
-- Pruebas: scripts/sql/329_pruebas.py y 329_concurrencia.py.

begin;

-- ── 0. Guarda ───────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda329$
declare v text;
begin
  select string_agg(f.sig, ', ' order by f.sig) into v
    from (values
      ('public.recetario_version_publicar(uuid,timestamptz)', '33670582b89651cb1bdc000ea94bf9ae'),                       -- 246
      ('public.recetario_importar_lote(jsonb)', '79c26ee4bb43488512581416e3dd4287'),                                     -- 248
      ('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)', '7007bb2c0cf011d4746aed26dee20ec1'),    -- 299 + 312
      ('public.inv_receta_lote_deshacer(uuid)', '00c53e4a1e0ed13e90fea6e3ac65480b'),                                     -- 298 + 321
      -- no se tocan, pero de ellas depende lo de acá
      ('public._recetario_publicada_base(uuid)', '4dff4d7bfc6fe5bce128502e18c56dce'),                                    -- 292
      ('public._recetario_vigente(uuid,text,date)', 'fec6bd041151ca5a0da3cc5b007847f1'),                                 -- 292
      ('public._recetario_version_viva(uuid)', '3d6e52f9b96acd1939620b3859d8fb55'),                                      -- 312
      ('public._recetario_turno_publicar()', 'bed8789e327f1cbd09c54e84bdcc49b0')                                         -- 312
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if v is not null then
    raise exception '329: no son las esperadas (van antes la 312 y la 321): %. Se para sin tocar nada', v;
  end if;
  if to_regprocedure('public._recetario_sin_publicar(uuid[])') is not null then
    raise exception '329: lo de la 329 ya existe: se para sin tocar nada';
  end if;
end $guarda329$;

-- ── 1. Internas ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Cuáles de esas fichas no tienen versión publicada que valga: «A», «B», «C» y 2 más. null = están todas.
create function public._recetario_sin_publicar(p_subs uuid[])
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select string_agg('«' || x.nombre || '»', ', ' order by x.n) filter (where x.n <= 3)
         || case when count(*) > 3 then ' y ' || (count(*) - 3) || ' más' else '' end
    from (select r.nombre, row_number() over (order by lower(r.nombre), r.id) as n
            from public.inv_recetas r where r.id = any (p_subs) and not public._recetario_publicada_base(r.id)) x
$$;

-- Lo que lleva un contenido propuesto (292: { lineas: [{subreceta_id…}] }).
create function public._recetario_contenido_subs(p_contenido jsonb)
returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct (l->>'subreceta_id')::uuid), '{}')
    from jsonb_array_elements(case when jsonb_typeof(p_contenido->'lineas') = 'array' then p_contenido->'lineas' else '[]'::jsonb end) l
   where nullif(l->>'subreceta_id', '') is not null
$$;

-- En qué escalón va cada ficha: 0 = no lleva nada; una que lleva otras va después de todas ellas. p_lleva: [{ficha, subs: [..]}].
-- Con un círculo no da vueltas (corta en 6; el árbol admite 4 niveles): esas fichas las rechaza la regla del árbol.
create function public._recetario_escalones(p_lleva jsonb)
returns table (ficha uuid, escalon integer) language sql stable security definer set search_path = public, pg_temp set jit = off as $$
  with recursive a as materialized (
    select distinct (e->>'ficha')::uuid as ficha, s::uuid as sub
      from jsonb_array_elements(coalesce(p_lleva, '[]'::jsonb)) e cross join lateral jsonb_array_elements_text(e->'subs') s
  ), n (ficha, escalon) as (
    select x.f, 0 from (select a.ficha as f from a union select a.sub from a) x
    union
    select a.ficha, n.escalon + 1 from n join a on a.sub = n.ficha where n.escalon < 6
  )
  select n.ficha, max(n.escalon) from n group by n.ficha
$$;

-- Las versiones publicadas de esas fichas que valen: hoy, o desde una fecha que viene.
create function public._recetario_valen(p_recetas uuid[])
returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(v.id), '{}') from public.inv_receta_versiones v
   where v.receta_id = any (p_recetas) and v.estado = 'publicada' and public._recetario_version_viva(v.id)
$$;

-- Cómo QUEDÓ después de deshacer. p_recetas: las fichas del lote · p_estaban: las que antes tenían versión publicada · p_valian: las
-- versiones que valían. null = nada quedó incompleto por esto; si no, por qué, en una frase.
create function public._recetario_deshacer_incompleta(p_recetas uuid[], p_estaban uuid[], p_valian uuid[])
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_falta text; v_ficha text; v_sacadas uuid[]; v record;
begin
  -- a) vuelve a valer una versión anterior que lleva algo sin publicar
  for v in select w.id, r.nombre from public.inv_receta_versiones w join public.inv_recetas r on r.id = w.receta_id
            where w.id = any (public._recetario_valen(p_recetas)) and w.id <> all (p_valian) order by lower(r.nombre), w.id loop
    v_falta := public._recetario_sin_publicar((select array_agg(l.subreceta_id) from public.inv_receta_lineas l where l.version_id = v.id and l.subreceta_id is not null));
    if v_falta is not null then
      return format('volvería a valer la «%s» de antes, que lleva %s, sin publicar', v.nombre, v_falta);
    end if;
  end loop;
  -- b) otra ficha publicada lleva una que dejó de estarlo
  select coalesce(array_agg(x), '{}') into v_sacadas from unnest(p_estaban) x where not public._recetario_publicada_base(x);
  if cardinality(v_sacadas) = 0 then return null; end if;
  select r.nombre, s.nombre into v_ficha, v_falta
    from (select distinct l.version_id, l.subreceta_id from public.inv_receta_lineas l where l.subreceta_id = any (v_sacadas)) c
    join public.inv_receta_versiones w on w.id = c.version_id and w.estado = 'publicada'
    join public.inv_recetas r on r.id = w.receta_id join public.inv_recetas s on s.id = c.subreceta_id
   where public._recetario_version_viva(w.id) order by lower(r.nombre), lower(s.nombre), w.id limit 1;
  if found then
    return format('«%s» está publicada y lleva «%s». Deshacé primero «%s», o publicá una versión que no la lleve', v_ficha, v_falta, v_ficha);
  end if;
  return null;
end $$;

do $permisos329$
declare f text;
begin
  foreach f in array array['public._recetario_sin_publicar(uuid[])', 'public._recetario_contenido_subs(jsonb)', 'public._recetario_escalones(jsonb)',
                           'public._recetario_valen(uuid[])', 'public._recetario_deshacer_incompleta(uuid[],uuid[],uuid[])'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $permisos329$;

-- Edita una función: cada par (viejo, nuevo) tiene que estar exactamente una vez. Conserva dueño, permisos y atributos.
create function pg_temp.editar329(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '329: en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

-- ── 2. Publicar una versión ─────────────────────────────────────────────────────────────────────────────────────────
-- Va antes de «sin cambios»: volver a publicar lo mismo es el camino por el que una versión deshecha vuelve a valer (292).
select pg_temp.editar329('public.recetario_version_publicar(uuid,timestamptz)',
  $a$  v_motivo := public._recetario_arbol_error(v.receta_id, v.location_id,$a$,
  $b$  -- 329: con el turno tomado, nadie deshace lo que lleva entre esta pregunta y la publicación
  if exists (select 1 from public.inv_receta_lineas where version_id = v.id and subreceta_id is not null) then
    perform public._recetario_turno_publicar();
    v_motivo := public._recetario_sin_publicar((select array_agg(subreceta_id) from public.inv_receta_lineas where version_id = v.id and subreceta_id is not null));
    if v_motivo is not null then
      raise exception 'lleva %, sin publicar. Publicá primero lo que lleva', v_motivo using errcode = '22023';
    end if;
  end if;
  v_motivo := public._recetario_arbol_error(v.receta_id, v.location_id,$b$);

-- ── 3. Publicar en lote: lo que se lleva, primero; la que no puede, lo dice ─────────────────────────────────────────
select pg_temp.editar329('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)',
  $a$v_tipo text; v_borr_desc boolean;$a$,
  $b$v_tipo text; v_borr_desc boolean; v_falta text;$b$,
  $a$  foreach v_id in array (select array_agg(distinct u) from unnest(p_ids) u) loop$a$,
  $b$  foreach v_id in array (      -- 329: por escalón (una ficha va después de las que lleva); a igual escalón, por id, como antes
    with lote as (select distinct u as id from unnest(p_ids) u),
         q as (select l.id, z.receta_id, public._recetario_contenido_subs(z.contenido) as subs
                 from lote l join public.inv_receta_propuestas z on z.id = l.id and z.estado = 'enviada' and z.location_id = p_local),
         e as (select * from public._recetario_escalones((select jsonb_agg(jsonb_build_object('ficha', q.receta_id, 'subs', to_jsonb(q.subs))) from q)))
    select array_agg(l.id order by coalesce(e.escalon, 0), l.id) from lote l left join q on q.id = l.id left join e on e.ficha = q.receta_id) loop$b$,
  $a$    v_tipo := case when public._recetario_publicada_base(p.receta_id) then p_tipo_cambio else 'primera' end;$a$,
  $b$    -- 329: lleva algo que no está publicado (ni acaba de publicarse en este lote): no se publica, y las demás siguen
    v_falta := public._recetario_sin_publicar(public._recetario_contenido_subs(p.contenido));
    if v_falta is not null then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'falta_preparacion',
                   'detalle', '22023: lleva ' || v_falta || ', sin publicar. Publicá primero lo que lleva')); continue;
    end if;
    v_tipo := case when public._recetario_publicada_base(p.receta_id) then p_tipo_cambio else 'primera' end;$b$);

-- ── 4. Deshacer un lote ─────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.editar329('public.inv_receta_lote_deshacer(uuid)',
  $a$v_res jsonb; v_r public.inv_receta_retiros;$a$,
  $b$v_res jsonb; v_r public.inv_receta_retiros;
  v_recetas uuid[]; v_estaban uuid[]; v_valian uuid[]; v_mal text; v_desc int := 0;$b$,
  $a$  set constraints public.trg_inv_receta_retiros_arbol deferred;$a$,
  $b$  set constraints public.trg_inv_receta_retiros_arbol deferred;
  -- 329: cómo estaba, para comparar con cómo queda
  select coalesce(array_agg(distinct w.receta_id), '{}') into v_recetas
    from jsonb_array_elements(l.filas) e join public.inv_receta_versiones w on w.id = (e->>'version')::uuid
   where e->>'resultado' in ('publicada', 'sin_cambios');
  select coalesce(array_agg(x), '{}') into v_estaban from unnest(v_recetas) x where public._recetario_publicada_base(x);
  v_valian := public._recetario_valen(v_recetas);$b$,
  $a$    update public.inv_receta_propuestas set estado = 'enviada', version_publicada = null, lote_id = null, resuelto_por = null,
           resuelto_en = null, actualizado_en = now()
     where id = (f->>'propuesta')::uuid;$a$,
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
  $a$  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok, 'cambiados_despues', v_despues, 'ya_deshecho', false);$a$,
  $b$  v_mal := public._recetario_deshacer_incompleta(v_recetas, v_estaban, v_valian);      -- 329: nada queda incompleto por deshacer
  if v_mal is not null then raise exception 'No se deshizo nada: %', v_mal using errcode = '22023'; end if;
  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok, 'cambiados_despues', v_despues, 'ya_deshecho', false, 'descartadas', v_desc);$b$);

-- ── 5. El importador de Drive ───────────────────────────────────────────────────────────────────────────────────────
select pg_temp.editar329('public.recetario_importar_lote(jsonb)',
  $a$  v_ins_creados int := 0; v_ins_conflicto int := 0; v_cambio int;$a$,
  $b$  v_ins_creados int := 0; v_ins_conflicto int := 0; v_cambio int; v_listas uuid[]; v_frenada boolean;$b$,
  $a$  insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote)$a$,
  $b$  perform public._recetario_turno_publicar();      -- 329: antes de trabar ninguna ficha; mientras importa, nadie publica ni deshace
  insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote)$b$,
  $a$  -- Una ficha completa usa solo sub-recetas que quedan completas (o ya publicadas en la base). Punto fijo.$a$,
  $b$  select coalesce(array_agg(i.receta_id), '{}') into v_listas from _imp248 i where i.ok;      -- 329: a estas solo les puede faltar lo que llevan
  -- Una ficha completa usa solo sub-recetas que quedan completas (o ya publicadas en la base). Punto fijo.$b$,
  $a$               or not exists (select 1 from public.inv_receta_versiones v
                               where v.receta_id = s and v.location_id is null and v.estado = 'publicada')));$a$,
  $b$               or not public._recetario_publicada_base(s)));$b$,
  $a$  for f in select i.ficha from _imp248 i where i.receta_id is not null
            order by i.referida desc, (i.tipo = 'preparacion') desc, i.id_origen loop$a$,
  $b$  for f in select i.ficha from _imp248 i      -- 329: una preparación que lleva otra va después de ella
              left join public._recetario_escalones((select jsonb_agg(jsonb_build_object('ficha', z.receta_id, 'subs', to_jsonb(z.subs))) from _imp248 z where z.receta_id is not null)) e
                on e.ficha = i.receta_id
            where i.receta_id is not null
            order by i.referida desc, (i.tipo = 'preparacion') desc, coalesce(e.escalon, 0), i.id_origen loop$b$,
  $a$    select receta_id, huella, ok, lineas, dudas into v_rid, v_huella, v_ok, v_lineas, v_dudas from _imp248 where id_origen = f->>'id_origen';$a$,
  $b$    select receta_id, huella, ok, lineas, dudas, subs into v_rid, v_huella, v_ok, v_lineas, v_dudas, v_subs from _imp248 where id_origen = f->>'id_origen';
    -- 329: que lo que lleva haya venido en el lote no alcanza (pudo dar «sin cambios» y estar deshecha, chocar o fallar): tiene que estar publicado
    v_frenada := v_rid = any (v_listas) and (not v_ok or public._recetario_sin_publicar(v_subs) is not null);
    if v_frenada then
      v_ok := false;
      update _imp248 set ok = false where id_origen = f->>'id_origen';
    end if;$b$,
  $a$    if v_prev.receta_id is not null and v_prev.huella_fuente = v_huella and v_prev.estado = v_estado$a$,
  $b$    if v_prev.receta_id is not null and v_prev.huella_fuente = v_huella
       and (v_prev.estado = v_estado or (v_frenada and v_prev.estado = 'completa'))      -- 329: ya se había publicado y no cambió: no se toca$b$);

drop function pg_temp.editar329(text, text[]);

comment on function public._recetario_sin_publicar(uuid[]) is
  'Mig 329. De esas fichas, las que no tienen versión publicada que valga (_recetario_publicada_base), por nombre. null = están todas.';
comment on function public._recetario_deshacer_incompleta(uuid[], uuid[], uuid[]) is
  'Mig 329. Después de deshacer: null = ninguna ficha publicada quedó sin lo que lleva; si no, cuál y por qué, en una frase.';

-- ── 6. Lo ya publicado no se toca: si hay alguna incompleta, se avisa ───────────────────────────────────────────────
do $queda329$
declare n int;
begin
  select count(distinct w.receta_id) into n
    from public.inv_receta_lineas l join public.inv_receta_versiones w on w.id = l.version_id and w.estado = 'publicada'
   where l.subreceta_id is not null and not public._recetario_publicada_base(l.subreceta_id) and public._recetario_version_viva(w.id);
  if n > 0 then raise warning '329: ya había % fichas publicadas a las que les falta lo que llevan. No se tocan', n; end if;
end $queda329$;

commit;
