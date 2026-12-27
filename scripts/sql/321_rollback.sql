-- 321 · Vuelta atrás: el árbol vuelve a mirar la última versión por número (246 + 312) y Salud deja de decir los círculos y las dudas.
-- Devuelve los cuatro cuerpos y lo comprueba por md5. No borra ni cambia datos: se puede correr con combos cargados, pero desde ese
-- momento un círculo puede volver a entrar (versión de fecha futura, o deshacer un lote): NO cargar ni publicar combos sin la 321.
-- Con la 321 en el ledger de prod, va como migración nueva (regla 10) junto con el revert del código de la app.
begin;
do $antes321$
begin
  if to_regprocedure('public._recetario_arbol_mirar(uuid,text,date,uuid[])') is null then
    raise exception '321 (vuelta atrás): la 321 no está puesta: se para sin tocar nada';
  end if;
end $antes321$;

create function pg_temp.volver321(p_sig text, variadic p_trios text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_trios, 1) by 3 loop
    n := (length(v) - length(replace(v, p_trios[i], ''))) / length(p_trios[i]);
    if n <> p_trios[i + 2]::int then raise exception '321 (vuelta atrás): en % el texto % aparece % veces (se esperaban %)', p_sig, left(p_trios[i], 80), n, p_trios[i + 2]; end if;
    v := replace(v, p_trios[i], p_trios[i + 1]);
  end loop;
  execute v;
end $$;

select pg_temp.volver321('public.inv_receta_lote_deshacer(uuid)',
  $b$  begin      -- 321: el turno de publicar (312) antes de leer ninguna ficha
    perform public._recetario_turno_publicar();
  exception when sqlstate '55P03' then
    raise exception 'Otra persona está publicando recetas en este momento: no se deshizo nada. Probá de nuevo en unos segundos' using errcode = '55P03';
  end;
  set constraints public.trg_inv_receta_retiros_arbol deferred;
  for f in select value from jsonb_array_elements(l.filas) with ordinality e(value, n) order by n desc loop
    continue when f->>'resultado' not in ('publicada', 'sin_cambios');$b$,
  $a$  for f in select value from jsonb_array_elements(l.filas) with ordinality e(value, n) order by n desc loop
    continue when f->>'resultado' not in ('publicada', 'sin_cambios');$a$, '1',
  $b$  begin      -- 321: cómo queda todo junto; si algo no cierra, no se deshace nada
    set constraints public.trg_inv_receta_retiros_arbol immediate;
  exception when sqlstate '22023' then
    raise exception 'No se deshizo nada: %. Publicá primero una versión que lo corrija y volvé a deshacer', sqlerrm using errcode = '22023';
  end;
  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok,$b$,
  $a$  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok,$a$, '1');

select pg_temp.volver321('public.inv_recetas_salud(text,integer)',
  $b$  arbol (raiz, receta_id, ver, nivel, camino, corte) as (      -- 321: corte = por qué no se sigue bajando (se dice; antes, callado)
    select r.receta_id, r.receta_id, public._recetario_vigente(r.receta_id, p_local, v_hoy), 0, array[r.receta_id], null::text$b$,
  $a$  arbol (raiz, receta_id, ver, nivel, camino) as (
    select r.receta_id, r.receta_id, public._recetario_vigente(r.receta_id, p_local, v_hoy), 0, array[r.receta_id]$a$, '1',
  $b$a.nivel + 1, a.camino || l.subreceta_id,
           case when l.subreceta_id = any (a.camino) then 'ciclo' when a.nivel + 1 > 4 then 'muchos_niveles' end
      from arbol a join public.inv_receta_lineas l on l.version_id = a.ver
     where l.subreceta_id is not null and a.corte is null and (select u.base from public._recetario_unidad(l.unidad) u) is not null),
  nodos as materialized (select distinct receta_id, ver from arbol where corte is null),
  rn as materialized (select distinct raiz, receta_id from arbol where corte is null),$b$,
  $a$a.nivel + 1, a.camino || l.subreceta_id
      from arbol a join public.inv_receta_lineas l on l.version_id = a.ver
     where l.subreceta_id is not null and a.nivel < 4 and not (l.subreceta_id = any (a.camino))),
  nodos as materialized (select distinct receta_id, ver from arbol),
  rn as materialized (select distinct raiz, receta_id from arbol),$a$, '1',
  $b$  quedo as materialized (    -- 321: lo que Costos (309) no da por confiable aunque todas las líneas tengan costo
    select d.receta_id as nodo, d.tipo from public._recetario_dudas(p_local, (select array_agg(n.ver) from nodos n where n.ver is not null)) d where d.cierre is null
    union
    select n.receta_id, 'nada_se_costea' from nodos n where n.ver is not null and not exists (select 1 from lin where lin.receta_id = n.receta_id and lin.base is not null)),
  ap as materialized (
    select rn.raiz, prob.tipo, prob.clave from rn join prob on prob.nodo = rn.receta_id
    union
    select rn.raiz, quedo.tipo, quedo.nodo::text from rn join quedo on quedo.nodo = rn.receta_id
    union
    select a.raiz, a.corte, a.receta_id::text from arbol a where a.corte is not null
    union
    select a.raiz, 'sin_porciones', a.raiz::text      -- cuántas porciones da: la regla de «porcion» de inv_receta_costos
      from arbol a join public.inv_receta_versiones w on w.id = a.ver join public.inv_recetas r on r.id = a.raiz
     where a.nivel = 0 and case when w.rinde_unidad = 'porcion' then w.rinde_cantidad when w.rinde_unidad is null and r.tipo <> 'preparacion' then 1 end is null),$b$,
  $a$  ap as materialized (select distinct rn.raiz, prob.tipo, prob.clave from rn join prob on prob.nodo = rn.receta_id),$a$, '1',
  $b$in ('ciclo', 'muchos_niveles', 'duda_del_jefe', 'linea_sin_cargar', 'nada_se_costea', 'sin_porciones', 'plato_de_baja', 'producto_sin_contenido',$b$,
  $a$in ('plato_de_baja', 'producto_sin_contenido',$a$, '3',
  $b$in ('preparacion_sin_rinde', 'plato_de_baja', 'ciclo', 'muchos_niveles', 'duda_del_jefe', 'linea_sin_cargar', 'nada_se_costea', 'sin_porciones')$b$,
  $a$in ('preparacion_sin_rinde', 'plato_de_baja')$a$, '4',
  $b$    select n.receta_id, l.insumo_id, l.subreceta_id, l.unidad, (select u.base$b$,
  $a$    select n.receta_id, l.insumo_id, l.subreceta_id, (select u.base$a$, '1',
  $b$(sv.rinde_unidad <> 'porcion' and (lin.unidad = 'porcion' or exists (select 1 from public.inv_recetas p where p.id = lin.subreceta_id and p.tipo = 'plato')))$b$,
  $a$(sv.rinde_unidad <> 'porcion' and exists (select 1 from public.inv_recetas p where p.id = lin.subreceta_id and p.tipo = 'plato'))$a$, '1');

select pg_temp.volver321('public.inv_receta_costos(text,date,uuid)',
  $b$or ((s.tipo = 'plato' or l.unidad = 'porcion') and s.rinde_unidad <> 'porcion') then 'preparacion_otra_medida'$b$,
  $a$or (s.tipo = 'plato' and s.rinde_unidad <> 'porcion') then 'preparacion_otra_medida'$a$, '1',
  $b$and un.base is not null and s.rinde_base = un.base and (l.unidad <> 'porcion' or s.rinde_unidad = 'porcion')
$b$,
  $a$and un.base is not null and s.rinde_base = un.base
$a$, '1');

drop function pg_temp.volver321(text, text[]);

CREATE OR REPLACE FUNCTION public._recetario_arbol_error(p_receta uuid, p_local text, p_subs uuid[])
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  ), arriba (nodo, nivel, ruta) as (
    select a.padre, 1, array[p_receta, a.padre] from aristas a where a.hijo = p_receta and a.padre <> p_receta
    union all
    select a.padre, t.nivel + 1, t.ruta || a.padre
      from arriba t join aristas a on a.hijo = t.nodo
     where t.nivel <= 5 and a.padre <> all (t.ruta)
  )
  select case when bool_or(ciclo) then 'ciclo' when max(nivel) + coalesce((select max(x.nivel) from arriba x), 0) > 4 then 'profundidad' end into v_motivo from arbol;
  return v_motivo;
end $function$;
comment on function public._recetario_arbol_error(uuid, text, uuid[]) is null;
comment on function public.inv_recetas_salud(text, integer) is
  'Mig 298. Salud de recetas: venta con decisión, con ficha publicada y con costo confiable (la métrica), y lo que frena cada escalón. Sin colones. Gerencia de ese local.';

drop trigger trg_inv_receta_versiones_arbol on public.inv_receta_versiones;
drop trigger trg_inv_receta_retiros_arbol on public.inv_receta_retiros;
drop function public._recetario_publica_arbol();
drop function public._recetario_retiro_arbol();
drop function public._recetario_arbol_problema(uuid, text, uuid);
drop function public._recetario_arbol_mirar(uuid, text, date, uuid[]);
drop function public._recetario_arbol_frase(text, uuid[], date, text);
drop function public._recetario_arbol_cuando(date, text);
drop function public._recetario_dias();
drop function public._recetario_lugares(text);

do $queda321$
declare v text;
begin
  select string_agg(f.sig, ', ' order by f.sig) into v
    from (values
      ('public._recetario_arbol_error(uuid,text,uuid[])', '1744d42979865c6a7c31f366c5a9b631'),
      ('public.inv_recetas_salud(text,integer)', 'b27bba4c6b75b75a2a17759ba5e87008'),
      ('public.inv_receta_lote_deshacer(uuid)', '8eb6d1d8c3cd5fc00125660804dc0bc6'),
      ('public.inv_receta_costos(text,date,uuid)', 'e3d642f785bcc55a34593233e4651792')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if v is not null then
    raise exception '321 (vuelta atrás): no quedaron como antes: %. No se cambió nada', v;
  end if;
end $queda321$;
commit;
