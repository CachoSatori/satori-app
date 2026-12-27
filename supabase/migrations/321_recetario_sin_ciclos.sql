-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 321 · Ningún plato se lleva a sí mismo, en ninguna fecha; Salud y Costos, un solo «confiable» ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge (esquema: dos disparadores; cuatro funciones editadas). Condición para cargar combos.
--
-- El problema: la 312 deja que un plato lleve otros. El control del árbol (246) mira la ÚLTIMA versión por número, no la que vale o
-- va a valer (_recetario_vigente, 292). Con una versión de fecha futura, o al deshacer un lote, entraba un círculo (A lleva B, B lleva
-- A) y «Salud» lo contaba confiable. Al revés, una versión deshecha frenaba algo que estaba bien.
--
-- Qué cambia:
--   1. La base mira cómo QUEDA de verdad, después de publicar, de deshacer un lote y de anular un retiro: hoy y en cada fecha en que
--      empieza una versión, en la base de la marca y en cada local, con _recetario_vigente. Con un círculo o más de 4 niveles, no pasa y
--      dice desde cuándo y por dónde. Va en disparadores: vale también para un script. Deshacer se mira al final del lote, y es todo o nada.
--   2. Al publicar, además, que un plato de adentro no deje de rendir en porciones en una fecha futura; y al anular un retiro o
--      deshacer, que no vuelva a valer una preparación que lleva un plato.
--      Lo que sigue igual (312): si al deshacer vuelve un plato que rinde en otra medida, se deja y el combo queda «incompleto».
--   3. _recetario_arbol_error (la llaman guardar y publicar, con la misma firma): rechaza un borrador solo si no hay NINGUNA fecha en la
--      que se podría publicar, y contesta con una frase, no con una palabra clave.
--   4. inv_recetas_salud: un círculo y un quinto nivel se dicen y nunca son confiables (antes se cortaban callados). Y mira lo mismo que
--      inv_receta_costos (309): duda del jefe o línea de Drive sin cerrar, ficha donde nada se costea, no se sabe cuántas porciones salen.
--      Una preparación «a gusto» no se costea ni frena, como en Costos.
--   5. Salud e inv_receta_costos: una línea en PORCIONES cuenta solo si la ficha de adentro rinde en porciones, sea del tipo que sea. La 312 lo
--      pedía solo para platos: si el de adentro pasaba a preparación o reventa mientras estaba fuera del combo, al deshacer volvía y 8 «ud»
--      contaban como 8 porciones, con un costo confiable. Ahora queda «incompleto», como el rinde del punto 2.
--
-- Candados: el mismo turno de publicar de la 312, ahora también al deshacer un lote de publicar o tocar cualquier retiro.
-- No escribe datos. No toca Caja (cash_movements, I5), sagrados, permisos, stock, la 322 ni _recetario_vigente. Sin pg_net.
-- Va después de la 312 y de la 309. Vuelta atrás: scripts/sql/321_rollback.sql. Pruebas: scripts/sql/321_pruebas.py y 321_concurrencia.py.

begin;

-- ── 0. Guarda ───────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda321$
declare v text;
begin
  select string_agg(f.sig, ', ' order by f.sig) into v
    from (values
      ('public._recetario_arbol_error(uuid,text,uuid[])', '1744d42979865c6a7c31f366c5a9b631'),              -- 246 + 312
      ('public.inv_recetas_salud(text,integer)', 'b27bba4c6b75b75a2a17759ba5e87008'),                       -- 298 + 312
      ('public.inv_receta_lote_deshacer(uuid)', '8eb6d1d8c3cd5fc00125660804dc0bc6'),                        -- 298
      ('public.inv_receta_costos(text,date,uuid)', 'e3d642f785bcc55a34593233e4651792'),                     -- 309 + 312
      -- no se tocan, pero de ellas depende lo de acá
      ('public._recetario_vigente(uuid,text,date)', 'fec6bd041151ca5a0da3cc5b007847f1'),                    -- 292
      ('public._recetario_dudas(text,uuid[])', '5557085eaa92e4c62e36ca386bb2f6fe'),                         -- 309
      ('public._recetario_turno_publicar()', 'bed8789e327f1cbd09c54e84bdcc49b0')                            -- 312
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if v is not null then
    raise exception '321: no son las esperadas (van antes la 309 y la 312): %. Se para sin tocar nada', v;
  end if;
  if to_regprocedure('public._recetario_arbol_mirar(uuid,text,date,uuid[])') is not null then
    raise exception '321: lo de la 321 ya existe: se para sin tocar nada';
  end if;
end $guarda321$;

-- ── 1. Mirar el árbol de una ficha, en un local (null = la base de la marca) y un día ───────────────────────────────
-- Sin filas = está bien. p_subs: qué llevaría la ficha (un borrador); null = lo que lleva la versión que vale ese día.
-- Niveles = lo que cuelga para abajo más lo que ya la lleva para arriba. Nunca da vueltas: corta en el primer repetido y en el nivel 5.
create function public._recetario_arbol_mirar(p_receta uuid, p_local text, p_dia date, p_subs uuid[] default null)
returns table (motivo text, ruta uuid[]) language sql stable security definer set search_path = public, pg_temp as $$
  with recursive abajo (nodo, nivel, ruta, ciclo) as (
    select s.id, 1, array[p_receta, s.id], s.id = p_receta
      from (select unnest(p_subs) as id
            union
            select l.subreceta_id from public.inv_receta_lineas l
             where p_subs is null and l.subreceta_id is not null and l.version_id = public._recetario_vigente(p_receta, p_local, p_dia)) s
    union all
    select h.id, t.nivel + 1, t.ruta || h.id, h.id = any (t.ruta)
      from abajo t
     cross join lateral (select distinct l.subreceta_id as id from public.inv_receta_lineas l
                          where l.version_id = public._recetario_vigente(t.nodo, p_local, p_dia) and l.subreceta_id is not null) h
     where not t.ciclo and t.nivel <= 4
  ), arriba (nodo, nivel, ruta) as (
    select p_receta, 0, array[p_receta]
    union all
    select v.receta_id, t.nivel + 1, v.receta_id || t.ruta
      from arriba t join public.inv_receta_lineas l on l.subreceta_id = t.nodo
      join public.inv_receta_versiones v on v.id = l.version_id and v.estado = 'publicada' and (v.location_id is null or v.location_id = p_local)
     where t.nivel <= 4 and v.receta_id <> all (t.ruta) and v.id = public._recetario_vigente(v.receta_id, p_local, p_dia)
  ), cic as (
    select a.ruta[array_position(a.ruta, a.nodo):] as ruta from abajo a where a.ciclo order by a.nivel, a.ruta limit 1
  ), hondo as (
    select x.ruta || a.ruta[2:] as ruta from (select * from abajo order by nivel desc, ruta limit 1) a, (select * from arriba order by nivel desc, ruta limit 1) x
     where a.nivel + x.nivel > 4
  )
  select 'ciclo', cic.ruta from cic
  union all
  select 'profundidad', hondo.ruta from hondo where not exists (select 1 from cic)
$$;

-- Los días en que puede cambiar qué vale: hoy y cada día futuro en que empieza una versión publicada.
create function public._recetario_dias()
returns setof date language sql stable security definer set search_path = public, pg_temp as $$
  with h as materialized (select public._recetario_hoy() as d)
  select h.d from h
  union
  select (v.vigente_desde at time zone 'America/Costa_Rica')::date from h join public.inv_receta_versiones v
      on v.estado = 'publicada' and (v.vigente_desde at time zone 'America/Costa_Rica')::date > h.d
  order by 1
$$;

-- Dónde manda un ámbito: la base de la marca (null), además de ella misma, en cada local que ya tiene alguna variante publicada. Un local sin
-- ninguna da siempre lo mismo que la base: no se mira de nuevo (P2).
create function public._recetario_lugares(p_ambito text)
returns setof text language sql stable security definer set search_path = public, pg_temp as $$
  select p_ambito
  union
  select v.location_id from public.inv_receta_versiones v where p_ambito is null and v.estado = 'publicada' and v.location_id is not null
  order by 1 nulls first
$$;

-- «desde el 10/01/2027, en Local, » · vacío si es hoy y en la base.
create function public._recetario_arbol_cuando(p_dia date, p_local text)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_dia > public._recetario_hoy() then 'desde el ' || to_char(p_dia, 'DD/MM/YYYY') || ', ' else '' end
      || coalesce('en ' || (select l.name from public.locations l where l.id = p_local) || ', ', '')
$$;

-- El motivo, para leer en la pantalla.
create function public._recetario_arbol_frase(p_motivo text, p_ruta uuid[], p_dia date, p_local text)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select public._recetario_arbol_cuando(p_dia, p_local)
      || case when p_motivo = 'ciclo' then 'la ficha ' || split_part(n.camino, ' → ', 1) || ' terminaría adentro de sí misma: '
              else 'quedarían más de 4 niveles de fichas, una adentro de otra: ' end || n.camino
    from (select string_agg('«' || r.nombre || '»', ' → ' order by u.o) as camino
            from unnest(p_ruta) with ordinality u(id, o) join public.inv_recetas r on r.id = u.id) n
$$;

-- Cómo QUEDÓ la ficha, en cada fecha y en cada lugar donde manda su ámbito (la base de la marca: también en todos los locales). null = bien.
-- p_version: mira solo los días en que vale esa versión (la que se acaba de publicar).
create function public._recetario_arbol_problema(p_receta uuid, p_ambito text, p_version uuid default null)
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_dia date; v_local text; v_ver uuid; m record; v_mal text;
begin
  for v_dia, v_local in
    select d, c from public._recetario_dias() d cross join public._recetario_lugares(p_ambito) c order by d, c nulls first
  loop
    v_ver := public._recetario_vigente(p_receta, v_local, v_dia);
    continue when v_ver is null or (p_version is not null and v_ver <> p_version);
    select * into m from public._recetario_arbol_mirar(p_receta, v_local, v_dia);
    if found then return public._recetario_arbol_frase(m.motivo, m.ruta, v_dia, v_local); end if;
    if p_version is not null then
      -- un plato de adentro que ese día rinde en otra cosa que porciones (la 312 mira solo el de hoy)
      select string_agg(distinct '«' || r.nombre || '»', ', ') into v_mal
        from public.inv_receta_lineas l join public.inv_recetas r on r.id = l.subreceta_id and r.tipo = 'plato'
        join public.inv_receta_versiones w on w.id = public._recetario_vigente(r.id, v_local, v_dia)
       where l.version_id = v_ver and (w.rinde_unidad is distinct from 'porcion' or w.rinde_cantidad is null);
      if v_mal is not null then
        return public._recetario_arbol_cuando(v_dia, v_local) || v_mal || ' no dice cuántas porciones rinde: corregí primero esa ficha';
      end if;
    else
      -- vuelve a valer una versión que lleva un plato, y la ficha ya no es un plato (cambió de tipo mientras estaba deshecha)
      select string_agg(distinct '«' || r.nombre || '»', ', ') into v_mal
        from public.inv_receta_lineas l join public.inv_recetas r on r.id = l.subreceta_id and r.tipo = 'plato'
        join public.inv_recetas p on p.id = p_receta and p.tipo <> 'plato'
       where l.version_id = v_ver;
      if v_mal is not null then
        return 'volvería a llevar ' || v_mal || ', que es un plato, y esta ficha ya no lo es: solo un plato puede llevar otro plato';
      end if;
    end if;
  end loop;
  return null;
end $$;

-- ── 2. Guardar y publicar: la llaman recetario_version_guardar, recetario_version_publicar y el disparador de la 312 ─
-- Un borrador no tiene fecha: se rechaza solo si ninguna sirve. Al publicar, con fecha, manda el disparador de abajo.
create or replace function public._recetario_arbol_error(p_receta uuid, p_local text, p_subs uuid[])
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_dia date; v_local text; m record; v_mal boolean; v_primero text;
begin
  if coalesce(cardinality(p_subs), 0) = 0 then return null; end if;
  for v_dia in select d from public._recetario_dias() d order by d loop
    v_mal := false;
    for v_local in select c from public._recetario_lugares(p_local) c order by c nulls first loop
      -- la base no manda donde el local ya tiene su variante
      continue when p_local is null and v_local is not null
        and exists (select 1 from public.inv_receta_versiones v where v.id = public._recetario_vigente(p_receta, v_local, v_dia)
                       and v.location_id is not null and (v.vigente_desde at time zone 'America/Costa_Rica')::date <= v_dia);
      select * into m from public._recetario_arbol_mirar(p_receta, v_local, v_dia, p_subs);
      if found then
        v_mal := true;
        v_primero := coalesce(v_primero, public._recetario_arbol_frase(m.motivo, m.ruta, v_dia, v_local));
        exit;
      end if;
    end loop;
    if not v_mal then return null; end if;
  end loop;
  return v_primero;
end $$;

-- ── 3. Los disparadores: cómo quedó, después de publicar y después de tocar un retiro ───────────────────────────────
create function public._recetario_publica_arbol()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_mal text;
begin
  -- sin otras fichas adentro no puede cerrar un círculo ni sumar niveles
  if not exists (select 1 from public.inv_receta_lineas l where l.version_id = new.id and l.subreceta_id is not null) then return null; end if;
  perform public._recetario_turno_publicar();
  v_mal := public._recetario_arbol_problema(new.receta_id, new.location_id, new.id);
  if v_mal is not null then raise exception '%', v_mal using errcode = '22023'; end if;
  return null;
end $$;

create function public._recetario_retiro_arbol()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_receta uuid; v_ambito text; v_mal text;
begin
  select v.receta_id, v.location_id into v_receta, v_ambito from public.inv_receta_versiones v where v.id = new.version_id;
  -- el turno ANTES de preguntar: otra sesión puede estar publicando una versión de esta ficha que sí lleva otras
  begin
    perform public._recetario_turno_publicar();
  exception when sqlstate '55P03' then
    raise exception 'Otra persona está publicando recetas en este momento: no se cambió nada. Probá de nuevo en unos segundos' using errcode = '55P03';
  end;
  -- ninguna de sus versiones lleva otra ficha (las reventas de «se vende tal cual», por ejemplo): nada que mirar
  if not exists (select 1 from public.inv_receta_versiones v join public.inv_receta_lineas l on l.version_id = v.id and l.subreceta_id is not null
                  where v.receta_id = v_receta and v.estado = 'publicada') then return null; end if;
  v_mal := public._recetario_arbol_problema(v_receta, v_ambito);
  if v_mal is not null then raise exception '%', v_mal using errcode = '22023'; end if;
  return null;
end $$;

create trigger trg_inv_receta_versiones_arbol after insert or update of estado on public.inv_receta_versiones
  for each row when (new.estado = 'publicada') execute function public._recetario_publica_arbol();
-- diferible: al deshacer un lote de varias fichas se mira el final, no los pasos del medio
create constraint trigger trg_inv_receta_retiros_arbol after insert or update on public.inv_receta_retiros
  deferrable initially immediate for each row execute function public._recetario_retiro_arbol();

do $permisos321$
declare f text;
begin
  foreach f in array array['public._recetario_arbol_mirar(uuid,text,date,uuid[])', 'public._recetario_dias()', 'public._recetario_lugares(text)', 'public._recetario_arbol_cuando(date,text)', 'public._recetario_arbol_frase(text,uuid[],date,text)',
                           'public._recetario_arbol_problema(uuid,text,uuid)', 'public._recetario_publica_arbol()', 'public._recetario_retiro_arbol()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $permisos321$;

-- Edita una función: cada trío (viejo, nuevo, cuántas veces está). Conserva dueño, permisos y atributos.
create function pg_temp.editar321(p_sig text, variadic p_trios text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_trios, 1) by 3 loop
    n := (length(v) - length(replace(v, p_trios[i], ''))) / length(p_trios[i]);
    if n <> p_trios[i + 2]::int then raise exception '321: en % el texto % aparece % veces (se esperaban %)', p_sig, left(p_trios[i], 80), n, p_trios[i + 2]; end if;
    v := replace(v, p_trios[i], p_trios[i + 1]);
  end loop;
  execute v;
end $$;

-- ── 4. Deshacer un lote de publicar: con el turno, todo o nada, y dicho en claro ────────────────────────────────────
select pg_temp.editar321('public.inv_receta_lote_deshacer(uuid)',
  $a$  for f in select value from jsonb_array_elements(l.filas) with ordinality e(value, n) order by n desc loop
    continue when f->>'resultado' not in ('publicada', 'sin_cambios');$a$,
  $b$  begin      -- 321: el turno de publicar (312) antes de leer ninguna ficha
    perform public._recetario_turno_publicar();
  exception when sqlstate '55P03' then
    raise exception 'Otra persona está publicando recetas en este momento: no se deshizo nada. Probá de nuevo en unos segundos' using errcode = '55P03';
  end;
  set constraints public.trg_inv_receta_retiros_arbol deferred;
  for f in select value from jsonb_array_elements(l.filas) with ordinality e(value, n) order by n desc loop
    continue when f->>'resultado' not in ('publicada', 'sin_cambios');$b$, '1',
  $a$  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok,$a$,
  $b$  begin      -- 321: cómo queda todo junto; si algo no cierra, no se deshace nada
    set constraints public.trg_inv_receta_retiros_arbol immediate;
  exception when sqlstate '22023' then
    raise exception 'No se deshizo nada: %. Publicá primero una versión que lo corrija y volvé a deshacer', sqlerrm using errcode = '22023';
  end;
  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok,$b$, '1');

-- ── 5. Salud: el círculo y el quinto nivel se dicen, y «confiable» es lo mismo que en Costos ────────────────────────
select pg_temp.editar321('public.inv_recetas_salud(text,integer)',
  $a$  arbol (raiz, receta_id, ver, nivel, camino) as (
    select r.receta_id, r.receta_id, public._recetario_vigente(r.receta_id, p_local, v_hoy), 0, array[r.receta_id]$a$,
  $b$  arbol (raiz, receta_id, ver, nivel, camino, corte) as (      -- 321: corte = por qué no se sigue bajando (se dice; antes, callado)
    select r.receta_id, r.receta_id, public._recetario_vigente(r.receta_id, p_local, v_hoy), 0, array[r.receta_id], null::text$b$, '1',
  $a$a.nivel + 1, a.camino || l.subreceta_id
      from arbol a join public.inv_receta_lineas l on l.version_id = a.ver
     where l.subreceta_id is not null and a.nivel < 4 and not (l.subreceta_id = any (a.camino))),
  nodos as materialized (select distinct receta_id, ver from arbol),
  rn as materialized (select distinct raiz, receta_id from arbol),$a$,
  $b$a.nivel + 1, a.camino || l.subreceta_id,
           case when l.subreceta_id = any (a.camino) then 'ciclo' when a.nivel + 1 > 4 then 'muchos_niveles' end
      from arbol a join public.inv_receta_lineas l on l.version_id = a.ver
     where l.subreceta_id is not null and a.corte is null and (select u.base from public._recetario_unidad(l.unidad) u) is not null),
  nodos as materialized (select distinct receta_id, ver from arbol where corte is null),
  rn as materialized (select distinct raiz, receta_id from arbol where corte is null),$b$, '1',
  $a$  ap as materialized (select distinct rn.raiz, prob.tipo, prob.clave from rn join prob on prob.nodo = rn.receta_id),$a$,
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
     where a.nivel = 0 and case when w.rinde_unidad = 'porcion' then w.rinde_cantidad when w.rinde_unidad is null and r.tipo <> 'preparacion' then 1 end is null),$b$, '1',
  $a$in ('plato_de_baja', 'producto_sin_contenido',$a$,
  $b$in ('ciclo', 'muchos_niveles', 'duda_del_jefe', 'linea_sin_cargar', 'nada_se_costea', 'sin_porciones', 'plato_de_baja', 'producto_sin_contenido',$b$, '3',
  $a$in ('preparacion_sin_rinde', 'plato_de_baja')$a$,
  $b$in ('preparacion_sin_rinde', 'plato_de_baja', 'ciclo', 'muchos_niveles', 'duda_del_jefe', 'linea_sin_cargar', 'nada_se_costea', 'sin_porciones')$b$, '4',
  $a$    select n.receta_id, l.insumo_id, l.subreceta_id, (select u.base$a$,
  $b$    select n.receta_id, l.insumo_id, l.subreceta_id, l.unidad, (select u.base$b$, '1',
  $a$(sv.rinde_unidad <> 'porcion' and exists (select 1 from public.inv_recetas p where p.id = lin.subreceta_id and p.tipo = 'plato'))$a$,
  $b$(sv.rinde_unidad <> 'porcion' and (lin.unidad = 'porcion' or exists (select 1 from public.inv_recetas p where p.id = lin.subreceta_id and p.tipo = 'plato')))$b$, '1');

-- ── 6. Costos: la misma regla de las porciones ──────────────────────────────────────────────────────────────────────
select pg_temp.editar321('public.inv_receta_costos(text,date,uuid)',
  $a$or (s.tipo = 'plato' and s.rinde_unidad <> 'porcion') then 'preparacion_otra_medida'$a$,
  $b$or ((s.tipo = 'plato' or l.unidad = 'porcion') and s.rinde_unidad <> 'porcion') then 'preparacion_otra_medida'$b$, '1',
  $a$and un.base is not null and s.rinde_base = un.base
$a$,
  $b$and un.base is not null and s.rinde_base = un.base and (l.unidad <> 'porcion' or s.rinde_unidad = 'porcion')
$b$, '1');

drop function pg_temp.editar321(text, text[]);

comment on function public._recetario_arbol_error(uuid, text, uuid[]) is
  'Mig 321. Si esa ficha llevara p_subs: null = hay al menos una fecha en la que se puede publicar; si no, por qué, en una frase.';
comment on function public._recetario_arbol_problema(uuid, text, uuid) is
  'Mig 321. Cómo queda el árbol de una ficha con lo que vale hoy y en cada fecha futura, en la base y en cada local: null = bien; si no, la frase.';
comment on function public.inv_recetas_salud(text, integer) is
  'Mig 298, 312 y 321. Salud de recetas: venta con decisión, con ficha publicada y con costo confiable (la misma regla que inv_receta_costos), y lo que frena cada escalón. Sin colones. Gerencia de ese local.';

-- ── 7. Lo que ya estuviera mal no frena el pase: se avisa y Salud lo dice ───────────────────────────────────────────
do $queda321$
declare v text;
begin
  select string_agg(distinct x.p, ' | ') into v
    from (select public._recetario_arbol_problema(q.receta_id, q.location_id) as p
            from (select distinct w.receta_id, w.location_id from public.inv_receta_versiones w join public.inv_receta_lineas l on l.version_id = w.id
                   where w.estado = 'publicada' and l.subreceta_id is not null) q) x where x.p is not null;
  if v is not null then raise warning '321: ya había fichas para corregir: %', v; end if;
end $queda321$;

commit;
