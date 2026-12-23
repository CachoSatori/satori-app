-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 312 · Un plato puede llevar otros platos (combos), con cantidad en porciones           ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge (esquema: tres disparadores; ocho funciones editadas, nueve con la de la 309).
--
-- El problema: un combo se vende como un producto que lleva otros platos (uno entero, media porción de otro). El modelo ya lo
-- permite (`inv_receta_lineas.subreceta_id` apunta a cualquier receta), pero las funciones solo aceptan una PREPARACIÓN. Esos
-- combos quedaban sin costo ni consumo.
--
-- El cambio más chico: ninguna tabla ni columna nueva. La línea sigue siendo `subreceta_id` + cantidad + unidad, y la unidad de
-- un plato es SIEMPRE «porcion» (0,5 = media). Todo lo que ya recorre sub-recetas (Salud, costo por plato, alérgenos, huella,
-- lo que se vende de cada ficha) recorre también los platos, por el mismo camino.
--
-- Reglas, en disparadores (valen para toda vía: la pantalla, el importador, un script firmado):
--   · línea: el componente es un plato (o una preparación, como siempre); una reventa no. Lo lleva solo otro PLATO. Va en
--     porciones, mayor que cero y hasta 100. El componente tiene que decir cuántas porciones rinde.
--   · publicar un combo: cada plato que lleva tiene que seguir rindiendo en porciones, y si el combo declara sus alérgenos, los
--     de cada plato tienen que estar publicados y confirmados (si no, faltarían en silencio). Un componente sin publicar NO
--     frena: el combo queda «incompleto» en Salud y en el costo, nunca con un número final.
--   · publicar un plato que otro lleva: tiene que rendir en porciones. Un plato que está dentro de otro, o que lleva otro, no
--     cambia de tipo. Cuenta lo VIVO (_recetario_version_viva): borradores, la versión que vale hoy y la que empieza después. Si ya
--     salió del combo, queda libre.
--   · un plato dado de baja (o sacado de uso en ese local) adentro de un combo: el combo queda incompleto.
--   · se publica de a uno por vez (candado de toda la marca, 5 s de espera y un mensaje para reintentar) y el árbol se vuelve a
--     mirar con el candado tomado: dos publicaciones a la vez no pueden armar un ciclo entre las dos, ni trabarse entre sí.
-- Ciclos y profundidad (≤ 4 niveles): `_recetario_arbol_error` (246). Se suma lo que ya cuelga de ARRIBA: antes, agregarle un
-- nivel a la ficha del fondo pasaba de cuatro sin avisar.
--
-- Funciones que cambian (se editan con guarda md5; prod = staging = repo, 23-dic): recetario_version_guardar, _recetario_arbol_error (246),
-- _recetario_contenido_normalizar, _recetario_lineas_json, _recetario_contenido_json, recetario_jefe_fichas (292),
-- recetario_propuestas_publicar (299) e inv_recetas_salud (298). Conservan firma, dueño y permisos.
-- Y inv_receta_costos (309), SI ESTÁ: un componente que rinde en otra cosa que «porcion» o dado de baja deja el costo incompleto.
-- Si la 309 no está, se avisa y se sigue: frenar acá trabaría Branching para todos. No queda un hueco: la 309 tendría que tomar un
-- número mayor (R16) y la prueba src/shared/api/recetarioCombos.contrato312.test.ts la rechaza en el Gate si no trae las dos reglas.
-- Si está pero no es la esperada, se para.
-- A propósito NO se tocan recetario_insumo_guardar, recetario_importar_lote, recetario_version_publicar ni
-- _recetario_alergenos_derivados (los trabaja la 311): por eso las reglas de publicar van en un disparador.
-- El importador de Drive sigue dejando afuera la línea que nombra otro plato: la resuelve una persona en la ficha.
--
-- No escribe datos. No toca Caja (cash_movements, I5), sagrados, permisos ni stock. Sin pg_net. No carga ningún combo.
-- Vuelta atrás: scripts/sql/312_rollback.sql (se frena si ya hay combos). Pruebas y P2: scripts/sql/312_pruebas.py.

begin;

-- ── 0. Guarda ───────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda312$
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
  if v is not null then
    raise exception '312: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
  if to_regprocedure('public.inv_receta_costos(text,date,uuid)') is null then
    raise notice '312: no está la 309 (costo por plato): se sigue sin tocarla. Cuando entre, tiene que traer las reglas de los combos';
  elsif (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.inv_receta_costos(text,date,uuid)')) <> '4a94f6990b60bc85584f9a25cadbde80' then
    raise exception '312: inv_receta_costos no es la de la 309: se para sin tocar nada';
  end if;
  if to_regprocedure('public._recetario_plato_porciones(uuid,text)') is not null then
    raise exception '312: lo de la 312 ya existe: se para sin tocar nada';
  end if;
  if exists (select 1 from public.inv_receta_lineas l join public.inv_recetas r on r.id = l.subreceta_id where r.tipo <> 'preparacion') then
    raise exception '312: ya hay una línea cuya sub-receta no es una preparación: se para sin tocar nada';
  end if;
end $guarda312$;

-- Edita una función: cada par (viejo, nuevo) tiene que estar exactamente una vez. Conserva dueño, permisos y atributos.
create function pg_temp.editar312(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '312: en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

-- ── 1. ¿Cuántas porciones rinde un plato? ───────────────────────────────────────────────────────────────────────────
-- De la versión que vale hoy; si no hay, de su borrador más nuevo; si tampoco, de la última publicada (deshecha). null = no lo dice o rinde en otra cosa.
create function public._recetario_plato_porciones(p_receta uuid, p_local text)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select case when v.rinde_unidad = 'porcion' then v.rinde_cantidad end
    from public.inv_receta_versiones v
   where v.id = coalesce(public._recetario_vigente(p_receta, p_local, public._recetario_hoy()),
                         (select b.id from public.inv_receta_versiones b
                           where b.receta_id = p_receta and b.estado in ('borrador', 'publicada') and (b.location_id is null or b.location_id = p_local)
                           order by (b.estado = 'borrador') desc, b.actualizado_en desc, b.id limit 1))
$$;

-- ¿Esta línea puede llevar esa receta? null = sí (o es una preparación: sigue como siempre). Si no, el motivo en palabras.
create function public._recetario_plato_error(p_receta uuid, p_sub uuid, p_unidad text, p_cantidad numeric, p_local text)
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_sub public.inv_recetas; v_padre text;
begin
  select * into v_sub from public.inv_recetas where id = p_sub;
  if not found or v_sub.tipo = 'preparacion' then return null; end if;
  select r.tipo into v_padre from public.inv_recetas r where r.id = p_receta;
  return case
    when v_sub.tipo <> 'plato' then format('«%s» se vende tal cual: poné el ingrediente, no la ficha', v_sub.nombre)
    when v_padre is distinct from 'plato' then format('«%s» es un plato: solo lo puede llevar otro plato', v_sub.nombre)
    when p_sub = p_receta then 'un plato no se puede llevar a sí mismo'
    when p_unidad is distinct from 'porcion' then format('«%s» es un plato: su cantidad va en porciones (0,5 es media)', v_sub.nombre)
    when p_cantidad is null or p_cantidad <= 0 or p_cantidad > 100 then format('«%s»: las porciones van de más de 0 a 100', v_sub.nombre)
    when public._recetario_plato_porciones(p_sub, p_local) is null
      then format('«%s» todavía no dice cuántas porciones rinde: completá primero esa ficha', v_sub.nombre)
  end;
end $$;

-- ¿Esta versión cuenta? Un borrador, la que vale hoy en su ámbito, o una publicada que empieza después (sin deshacer). Las viejas no.
create function public._recetario_version_viva(p_version uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select v.estado in ('borrador', 'propuesta')
                       or (v.estado = 'publicada'
                           and (v.id = public._recetario_vigente(v.receta_id, v.location_id, public._recetario_hoy())
                                or (v.vigente_desde > now()
                                    and not exists (select 1 from public.inv_receta_retiros t where t.version_id = v.id and t.anulado_en is null))))
                     from public.inv_receta_versiones v where v.id = p_version), false)
$$;

-- ¿Un plato dado de baja (para todos) o sacado de uso en ese local? Mirando un día pasado cuenta solo lo que ya se había sacado de
-- uso ese día: la baja general no guarda desde cuándo es.
create function public._recetario_plato_de_baja(p_receta uuid, p_local text, p_dia date)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.inv_recetas r where r.id = p_receta and not r.activa and p_dia >= public._recetario_hoy())
      or exists (select 1 from public.inv_receta_local l where l.receta_id = p_receta and l.location_id = p_local and not l.activa
                   and (l.actualizado_en at time zone 'America/Costa_Rica')::date <= p_dia)
$$;

-- El turno para publicar, hasta el fin de la transacción. Espera con tope (nunca un «deadlock» crudo): si no llega, se reintenta.
create function public._recetario_turno_publicar()
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  for i in 1 .. 100 loop
    if pg_try_advisory_xact_lock(hashtextextended('recetario:publicar', 312)) then return; end if;
    perform pg_sleep(0.05);
  end loop;
  raise exception 'Otra persona está publicando recetas en este momento: no se publicó. Probá de nuevo en unos segundos' using errcode = '55P03';
end $$;

-- ── 2. Las reglas, en disparadores ──────────────────────────────────────────────────────────────────────────────────
create function public._recetario_linea_plato()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.inv_receta_versiones; v_error text;
begin
  if new.subreceta_id is null then return new; end if;
  select * into v from public.inv_receta_versiones where id = new.version_id;
  v_error := public._recetario_plato_error(v.receta_id, new.subreceta_id, new.unidad, new.cantidad, v.location_id);
  if v_error is not null then raise exception '%', v_error using errcode = '22023'; end if;
  return new;
end $$;

create function public._recetario_publica_plato()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_subs uuid[]; v_mal text; v_tipo text; v_todas uuid[];
begin
  if new.estado <> 'publicada' or (tg_op = 'UPDATE' and old.estado = 'publicada') then return new; end if;
  select r.tipo into v_tipo from public.inv_recetas r where r.id = new.receta_id;
  select coalesce(array_agg(l.subreceta_id), '{}') into v_todas from public.inv_receta_lineas l where l.version_id = new.id and l.subreceta_id is not null;
  if v_tipo is distinct from 'plato' and cardinality(v_todas) = 0 then return new; end if;
  -- el turno, y el árbol otra vez: quien publicó mientras se esperaba ya se ve
  perform public._recetario_turno_publicar();
  v_mal := public._recetario_arbol_error(new.receta_id, new.location_id, v_todas);
  if v_mal is not null then
    raise exception 'Sub-recetas: % (máximo 4 niveles, sin ciclos)', v_mal using errcode = '22023';
  end if;
  if v_tipo is distinct from 'plato' then return new; end if;
  -- a) los platos que lleva (con el turno tomado, nadie los publica con otro rinde mientras tanto)
  select coalesce(array_agg(distinct l.subreceta_id), '{}') into v_subs
    from public.inv_receta_lineas l join public.inv_recetas r on r.id = l.subreceta_id and r.tipo = 'plato' where l.version_id = new.id;
  select string_agg('«' || r.nombre || '»', ', ' order by r.nombre) into v_mal
    from public.inv_recetas r where r.id = any (v_subs) and public._recetario_plato_porciones(r.id, new.location_id) is null;
  if v_mal is not null then
    raise exception 'Lleva % y esa ficha no dice cuántas porciones rinde: completala primero', v_mal using errcode = '22023';
  end if;
  -- alérgenos: los de la versión que VALE (una deshecha no cuenta), la misma regla que usa la 311
  if new.alergenos is not null then
    select string_agg('«' || r.nombre || '»', ', ' order by r.nombre) into v_mal
      from public.inv_recetas r
     where r.id = any (v_subs)
       and (select w.alergenos from public.inv_receta_versiones w
             where w.id = public._recetario_vigente(r.id, new.location_id, public._recetario_hoy())) is null;
    if v_mal is not null then
      raise exception 'Alérgenos: falta publicar y confirmar los de % antes de declarar los de este plato', v_mal using errcode = '22023';
    end if;
  end if;
  -- b) un plato que ya va dentro de otro (vivo) sigue rindiendo en porciones
  if new.rinde_unidad is distinct from 'porcion' or new.rinde_cantidad is null then
    select string_agg(distinct '«' || p.nombre || '»', ', ') into v_mal
      from public.inv_receta_lineas l join public.inv_receta_versiones w on w.id = l.version_id
      join public.inv_recetas p on p.id = w.receta_id
     where l.subreceta_id = new.receta_id and public._recetario_version_viva(w.id);
    if v_mal is not null then
      raise exception 'Este plato va dentro de %: tiene que rendir en porciones', v_mal using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

create function public._recetario_tipo_plato()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if old.tipo <> 'plato' or new.tipo = 'plato' then return new; end if;
  perform public._recetario_turno_publicar();
  if exists (select 1 from public.inv_receta_lineas l where l.subreceta_id = old.id and public._recetario_version_viva(l.version_id))
     or exists (select 1 from public.inv_receta_versiones v join public.inv_receta_lineas l on l.version_id = v.id
                  join public.inv_recetas r on r.id = l.subreceta_id and r.tipo = 'plato' where v.receta_id = old.id and public._recetario_version_viva(v.id)) then
    raise exception 'Este plato va dentro de otro, o lleva otro: no cambia de tipo' using errcode = '22023';
  end if;
  return new;
end $$;

create trigger trg_inv_receta_lineas_plato before insert or update on public.inv_receta_lineas
  for each row execute function public._recetario_linea_plato();
create trigger trg_inv_receta_versiones_plato before insert or update of estado on public.inv_receta_versiones
  for each row execute function public._recetario_publica_plato();
create trigger trg_inv_recetas_tipo_plato before update of tipo on public.inv_recetas
  for each row execute function public._recetario_tipo_plato();

do $permisos312$
declare f text;
begin
  foreach f in array array['public._recetario_plato_porciones(uuid,text)', 'public._recetario_plato_error(uuid,uuid,text,numeric,text)',
                           'public._recetario_version_viva(uuid)', 'public._recetario_plato_de_baja(uuid,text,date)', 'public._recetario_turno_publicar()',
                           'public._recetario_linea_plato()', 'public._recetario_publica_plato()', 'public._recetario_tipo_plato()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $permisos312$;

-- ── 3. Guardar: una sub-receta es una preparación o un plato (lo demás lo mira el disparador) ───────────────────────
select pg_temp.editar312('public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)',
  $a$where r.id is null or r.tipo <> 'preparacion') then$a$,
  $b$where r.id is null or r.tipo not in ('preparacion', 'plato')) then$b$,
  $a$'Una sub-receta tiene que ser una preparación existente'$a$,
  $b$'Una sub-receta tiene que ser una preparación o un plato que exista'$b$);

-- El árbol: a lo que cuelga de la ficha se le suma lo que ya cuelga de ella hacia arriba (≤ 4 niveles en total).
select pg_temp.editar312('public._recetario_arbol_error(uuid,text,uuid[])',
  $a$     where not t.ciclo and t.nivel <= 5
  )$a$,
  $b$     where not t.ciclo and t.nivel <= 5
  ), arriba (nodo, nivel, ruta) as (
    select a.padre, 1, array[p_receta, a.padre] from aristas a where a.hijo = p_receta and a.padre <> p_receta
    union all
    select a.padre, t.nivel + 1, t.ruta || a.padre
      from arriba t join aristas a on a.hijo = t.nodo
     where t.nivel <= 5 and a.padre <> all (t.ruta)
  )$b$,
  $a$when max(nivel) > 4 then$a$,
  $b$when max(nivel) + coalesce((select max(x.nivel) from arriba x), 0) > 4 then$b$);

-- ── 4. La revisión del jefe: elegir un plato ────────────────────────────────────────────────────────────────────────
select pg_temp.editar312('public._recetario_contenido_normalizar(uuid,jsonb)',
  $a$r.id = (x->>'subreceta_id')::uuid and r.tipo = 'preparacion') then
        raise exception 'una preparación de la línea tiene que ser otra preparación que existe' using errcode = '22023';
      end if;$a$,
  $b$r.id = (x->>'subreceta_id')::uuid and r.tipo in ('preparacion', 'plato')) then
        raise exception 'la línea tiene que llevar otra preparación u otro plato que exista' using errcode = '22023';
      end if;
      v_nom := public._recetario_plato_error(p_receta, (x->>'subreceta_id')::uuid, v_u, v_cant, null);
      if v_nom is not null then raise exception '%', v_nom using errcode = '22023'; end if;$b$);

select pg_temp.editar312('public._recetario_lineas_json(uuid)',
  $a$'subreceta', s.nombre,$a$, $b$'subreceta', s.nombre, 'subreceta_tipo', s.tipo,$b$);
select pg_temp.editar312('public._recetario_contenido_json(jsonb)',
  $a$'subreceta', s.nombre,$a$, $b$'subreceta', s.nombre, 'subreceta_tipo', s.tipo,$b$);

-- Los platos de su área (y los de otra que una ficha suya ya lleva). `porciones` null = todavía no lo dice: se ve y no se elige.
select pg_temp.editar312('public.recetario_jefe_fichas(text,text,uuid,text)',
  $a$      'preparaciones', coalesce($a$,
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
      'preparaciones', coalesce($b$);

-- ── 5. Salud: un plato que va adentro cuenta solo si rinde en «porción» (8 «unidades» no son 8 porciones) ───────────
select pg_temp.editar312('public.inv_recetas_salud(text,integer)',
  $a$       and (sv.rinde_cantidad is null or (select u.base from public._recetario_unidad(sv.rinde_unidad) u) is distinct from lin.base)$a$,
  $b$       and (sv.rinde_cantidad is null or (select u.base from public._recetario_unidad(sv.rinde_unidad) u) is distinct from lin.base
            or (sv.rinde_unidad <> 'porcion' and exists (select 1 from public.inv_recetas p where p.id = lin.subreceta_id and p.tipo = 'plato')))
    union all
    select lin.receta_id, 'plato_de_baja', lin.subreceta_id::text
      from lin join public.inv_recetas p on p.id = lin.subreceta_id and p.tipo = 'plato'
     where public._recetario_plato_de_baja(p.id, p_local, v_hoy)$b$,
  $a$'cuantos', (select count(*) from grp where tipo in ('producto_sin_contenido', 'producto_inactivo', 'falta_conversion', 'cambio_de_medida', 'producto_sin_costo', $a$,
  $b$'cuantos', (select count(*) from grp where tipo in ('plato_de_baja', 'producto_sin_contenido', 'producto_inactivo', 'falta_conversion', 'cambio_de_medida', 'producto_sin_costo', $b$,
  $a$and ap.tipo in ('producto_sin_contenido', $a$, $b$and ap.tipo in ('plato_de_baja', 'producto_sin_contenido', $b$,
  $a$from (select * from grp where tipo in ('producto_sin_contenido', $a$, $b$from (select * from grp where tipo in ('plato_de_baja', 'producto_sin_contenido', $b$,
  $a$when x.tipo <> 'preparacion_sin_rinde' then x.clave end$a$, $b$when x.tipo not in ('preparacion_sin_rinde', 'plato_de_baja') then x.clave end$b$,
  $a$'receta_id', case when x.tipo = 'preparacion_sin_rinde' then$a$, $b$'receta_id', case when x.tipo in ('preparacion_sin_rinde', 'plato_de_baja') then$b$,
  $a$from public.inv_recetas r where x.tipo = 'preparacion_sin_rinde' and$a$, $b$from public.inv_recetas r where x.tipo in ('preparacion_sin_rinde', 'plato_de_baja') and$b$,
  $a$from public.inv_productos p where x.tipo <> 'preparacion_sin_rinde'$a$, $b$from public.inv_productos p where x.tipo not in ('preparacion_sin_rinde', 'plato_de_baja')$b$);

-- ── 6. Publicar en lote: el turno se pide al empezar (antes de trabar ninguna ficha) y «ocupado» se dice aparte ─────
select pg_temp.editar312('public.recetario_propuestas_publicar(uuid,text,uuid[],text,date,jsonb)',
  $a$  foreach v_id in array ($a$,
  $b$  perform public._recetario_turno_publicar();
  foreach v_id in array ($b$,
  $a$'resultado', case when sqlstate = 'P0292' then sqlerrm else 'error' end,$a$,
  $b$'resultado', case when sqlstate = 'P0292' then sqlerrm when sqlstate in ('40P01', '55P03') then 'ocupado' else 'error' end,$b$);

-- ── 7. El costo por plato (309), si está ────────────────────────────────────────────────────────────────────────────
do $costos312$
begin
  if to_regprocedure('public.inv_receta_costos(text,date,uuid)') is null then return; end if;
  perform pg_temp.editar312('public.inv_receta_costos(text,date,uuid)',
    $a$                when s.rinde_base <> un.base then 'preparacion_otra_medida' end as falta_sub,$a$,
    $b$                when s.rinde_base <> un.base or (s.tipo = 'plato' and s.rinde_unidad <> 'porcion') then 'preparacion_otra_medida'
                when s.tipo = 'plato' and public._recetario_plato_de_baja(s.id, p_local, v_f) then 'plato_de_baja' end as falta_sub,$b$,
    $a$and un.base is not null and s.rinde_base = un.base
$a$,
    $b$and un.base is not null and s.rinde_base = un.base
                     and (s.tipo <> 'plato' or (s.rinde_unidad = 'porcion' and not public._recetario_plato_de_baja(s.id, p_local, v_f)))
$b$);
end $costos312$;

drop function pg_temp.editar312(text, text[]);

comment on column public.inv_receta_lineas.subreceta_id is
  '246: la receta que lleva esta línea. 312: una preparación, o un plato si la ficha también es un plato (combo): siempre en porciones.';

commit;
