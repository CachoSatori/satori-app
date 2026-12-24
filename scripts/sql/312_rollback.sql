-- 312 · Vuelta atrás: un plato deja de poder llevar otros platos. Las ocho funciones (y la de la 309, si está) vuelven a su cuerpo anterior (comprobado por md5).
-- SE FRENA si ya hay un combo cargado: una línea (borrador o publicada) o una revisión del jefe sin resolver que lleva un plato.
-- Primero se resuelven esos (con firma): una versión publicada no se borra, y sin la 312 su contenido no se podría volver a guardar.
-- Con la 312 en el ledger de prod, va como migración nueva (regla 10) junto con el código de la app.
begin;
do $freno312$
declare a int; b int;
begin
  select count(distinct l.version_id) into a from public.inv_receta_lineas l join public.inv_recetas r on r.id = l.subreceta_id where r.tipo <> 'preparacion';
  select count(distinct p.id) into b from public.inv_receta_propuestas p
    cross join lateral jsonb_array_elements(case when jsonb_typeof(p.contenido->'lineas') = 'array' then p.contenido->'lineas' else '[]'::jsonb end) x
    join public.inv_recetas r on r.id::text = lower(x->>'subreceta_id') and r.tipo <> 'preparacion'
   where p.estado in ('abierta', 'enviada', 'devuelta');
  if a + b > 0 then
    raise exception '312: ya hay combos cargados (% versiones y % revisiones del jefe): no se vuelve atrás sin resolverlos', a, b;
  end if;
end $freno312$;

create function pg_temp.volver312(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '312 (vuelta atrás): en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

select pg_temp.volver312('public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)',
  $b$where r.id is null or r.tipo not in ('preparacion', 'plato')) then$b$,
  $a$where r.id is null or r.tipo <> 'preparacion') then$a$,
  $b$'Una sub-receta tiene que ser una preparación o un plato que exista'$b$,
  $a$'Una sub-receta tiene que ser una preparación existente'$a$);
select pg_temp.volver312('public._recetario_arbol_error(uuid,text,uuid[])',
  $b$     where not t.ciclo and t.nivel <= 5
  ), arriba (nodo, nivel, ruta) as (
    select a.padre, 1, array[p_receta, a.padre] from aristas a where a.hijo = p_receta and a.padre <> p_receta
    union all
    select a.padre, t.nivel + 1, t.ruta || a.padre
      from arriba t join aristas a on a.hijo = t.nodo
     where t.nivel <= 5 and a.padre <> all (t.ruta)
  )$b$,
  $a$     where not t.ciclo and t.nivel <= 5
  )$a$,
  $b$when max(nivel) + coalesce((select max(x.nivel) from arriba x), 0) > 4 then$b$,
  $a$when max(nivel) > 4 then$a$);
select pg_temp.volver312('public._recetario_contenido_normalizar(uuid,jsonb)',
  $b$r.id = (x->>'subreceta_id')::uuid and r.tipo in ('preparacion', 'plato')) then
        raise exception 'la línea tiene que llevar otra preparación u otro plato que exista' using errcode = '22023';
      end if;
      v_nom := public._recetario_plato_error(p_receta, (x->>'subreceta_id')::uuid, v_u, v_cant, null);
      if v_nom is not null then raise exception '%', v_nom using errcode = '22023'; end if;$b$,
  $a$r.id = (x->>'subreceta_id')::uuid and r.tipo = 'preparacion') then
        raise exception 'una preparación de la línea tiene que ser otra preparación que existe' using errcode = '22023';
      end if;$a$);
select pg_temp.volver312('public._recetario_lineas_json(uuid)',
  $b$'subreceta', s.nombre, 'subreceta_tipo', s.tipo,$b$,
  $a$'subreceta', s.nombre,$a$);
select pg_temp.volver312('public._recetario_contenido_json(jsonb)',
  $b$'subreceta', s.nombre, 'subreceta_tipo', s.tipo,$b$,
  $a$'subreceta', s.nombre,$a$);
select pg_temp.volver312('public.recetario_jefe_fichas(text,text,uuid,text)',
  $b$      'platos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'area', p.area,
                                                              'publicada', public._recetario_publicada_base(p.id),
                                                              'porciones', trim_scale(public._recetario_plato_porciones(p.id, j.location_id)))
                                           order by lower(p.nombre), p.id)
                            from public.inv_recetas p
                           where p.tipo = 'plato' and not public._recetario_plato_de_baja(p.id, j.location_id, public._recetario_hoy())
                             and (public._recetario_area_jefe(p.area) = p_area
                                  or exists (select 1 from public.inv_receta_lineas l
                                               join public.inv_receta_versiones w on w.id = l.version_id
                                               join public.inv_recetas x on x.id = w.receta_id
                                              where l.subreceta_id = p.id and public._recetario_area_jefe(x.area) = p_area))), '[]'::jsonb),
      'preparaciones', coalesce($b$,
  $a$      'preparaciones', coalesce($a$);
select pg_temp.volver312('public.inv_recetas_salud(text,integer)',
  $b$       and (sv.rinde_cantidad is null or (select u.base from public._recetario_unidad(sv.rinde_unidad) u) is distinct from lin.base
            or (sv.rinde_unidad <> 'porcion' and exists (select 1 from public.inv_recetas p where p.id = lin.subreceta_id and p.tipo = 'plato')))
    union all
    select lin.receta_id, 'plato_de_baja', lin.subreceta_id::text
      from lin join public.inv_recetas p on p.id = lin.subreceta_id and p.tipo = 'plato'
     where public._recetario_plato_de_baja(p.id, p_local, v_hoy)$b$,
  $a$       and (sv.rinde_cantidad is null or (select u.base from public._recetario_unidad(sv.rinde_unidad) u) is distinct from lin.base)$a$,
  $b$'cuantos', (select count(*) from grp where tipo in ('plato_de_baja', 'producto_sin_contenido', 'producto_inactivo', 'falta_conversion', 'cambio_de_medida', 'producto_sin_costo', $b$,
  $a$'cuantos', (select count(*) from grp where tipo in ('producto_sin_contenido', 'producto_inactivo', 'falta_conversion', 'cambio_de_medida', 'producto_sin_costo', $a$,
  $b$and ap.tipo in ('plato_de_baja', 'producto_sin_contenido', $b$,
  $a$and ap.tipo in ('producto_sin_contenido', $a$,
  $b$from (select * from grp where tipo in ('plato_de_baja', 'producto_sin_contenido', $b$,
  $a$from (select * from grp where tipo in ('producto_sin_contenido', $a$,
  $b$when x.tipo not in ('preparacion_sin_rinde', 'plato_de_baja') then x.clave end$b$,
  $a$when x.tipo <> 'preparacion_sin_rinde' then x.clave end$a$,
  $b$'receta_id', case when x.tipo in ('preparacion_sin_rinde', 'plato_de_baja') then$b$,
  $a$'receta_id', case when x.tipo = 'preparacion_sin_rinde' then$a$,
  $b$from public.inv_recetas r where x.tipo in ('preparacion_sin_rinde', 'plato_de_baja') and$b$,
  $a$from public.inv_recetas r where x.tipo = 'preparacion_sin_rinde' and$a$,
  $b$from public.inv_productos p where x.tipo not in ('preparacion_sin_rinde', 'plato_de_baja')$b$,
  $a$from public.inv_productos p where x.tipo <> 'preparacion_sin_rinde'$a$);
select pg_temp.volver312('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)',
  $b$  perform public._recetario_turno_publicar();
  foreach v_id in array ($b$,
  $a$  foreach v_id in array ($a$,
  $b$'resultado', case when sqlstate = 'P0292' then sqlerrm when sqlstate in ('40P01', '55P03') then 'ocupado' else 'error' end,$b$,
  $a$'resultado', case when sqlstate = 'P0292' then sqlerrm else 'error' end,$a$);
do $costos312$      -- la 309, si está y tiene lo de la 312
begin
  if (select p.prosrc from pg_proc p where p.oid = to_regprocedure('public.inv_receta_costos(text,date,uuid)')) like '%_recetario_plato_de_baja%' then
    perform pg_temp.volver312('public.inv_receta_costos(text,date,uuid)',
    $b$                when s.rinde_base <> un.base or (s.tipo = 'plato' and s.rinde_unidad <> 'porcion') then 'preparacion_otra_medida'
                when s.tipo = 'plato' and public._recetario_plato_de_baja(s.id, p_local, v_f) then 'plato_de_baja' end as falta_sub,$b$,
    $a$                when s.rinde_base <> un.base then 'preparacion_otra_medida' end as falta_sub,$a$,
    $b$and un.base is not null and s.rinde_base = un.base
                     and (s.tipo <> 'plato' or (s.rinde_unidad = 'porcion' and not public._recetario_plato_de_baja(s.id, p_local, v_f)))
$b$,
    $a$and un.base is not null and s.rinde_base = un.base
$a$);
  end if;
end $costos312$;

drop function pg_temp.volver312(text, text[]);
drop trigger trg_inv_receta_lineas_plato on public.inv_receta_lineas;
drop trigger trg_inv_receta_versiones_plato on public.inv_receta_versiones;
drop trigger trg_inv_recetas_tipo_plato on public.inv_recetas;
drop function public._recetario_linea_plato();
drop function public._recetario_publica_plato();
drop function public._recetario_tipo_plato();
drop function public._recetario_plato_error(uuid, uuid, text, numeric, text);
drop function public._recetario_plato_porciones(uuid, text);
drop function public._recetario_version_viva(uuid);
drop function public._recetario_plato_de_baja(uuid, text, date);
drop function public._recetario_turno_publicar();
comment on column public.inv_receta_lineas.subreceta_id is null;

do $queda312$
declare v text;
begin
  select string_agg(f.sig, ', ' order by f.sig) into v
    from (values
      ('public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)', '19f10776905017387650ff42c9cb41c5'),
      ('public._recetario_arbol_error(uuid,text,uuid[])', '4bf0a33334f70d43b8795ef3f6bb7377'),
      ('public._recetario_contenido_normalizar(uuid,jsonb)', '4312e25e02477aca2090831b73bd0528'),
      ('public._recetario_lineas_json(uuid)', 'a48b53b2589ee65711efe174e4d783c7'),
      ('public._recetario_contenido_json(jsonb)', 'baa1555f8caea6744c41555bb44afefe'),
      ('public.recetario_jefe_fichas(text,text,uuid,text)', '8ee4e52f1f9f6c8b05ee12d7c7953c62'),
      ('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)', 'd1cd83bf4c150209301948c3c6aaadad'),
      ('public.inv_recetas_salud(text,integer)', '012fb21986bf788301b3799f787086e1')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.inv_receta_costos(text,date,uuid)')) not in ('4a94f6990b60bc85584f9a25cadbde80') then
    raise notice '312 (vuelta atrás): inv_receta_costos no es el cuerpo de la 309 (la cambió otra migración): se dejó como está';
  end if;
  if v is not null then
    raise exception '312 (vuelta atrás): no quedaron como antes: %. No se cambió nada', v;
  end if;
end $queda312$;
commit;
