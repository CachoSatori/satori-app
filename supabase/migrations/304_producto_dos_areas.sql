-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 304 · Un producto que se cuenta en Barra y en Cocina (compartido)                       ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Va DESPUÉS de la 302 (la guarda lo exige). Las pantallas que la entienden van en el mismo PR.
-- Decisión del dueño (21-dic): «cada uno cuenta lo suyo». Tomadas por defecto (él puede cambiarlas): marca solo el owner · el gasto
-- de un compartido va en una línea aparte «Compartidos» · si un área no contó esa fecha, no hay consumo y se nombra el lugar.
--
-- Qué cambia:
--   · Marca por (local, producto) en `inv_producto_compartido`, con quién y cuándo. Nada por defecto. SOLO abre el candado «un
--     producto, un área por local» (244) en los caminos de siempre; al que no está marcado le sigue dando 23505.
--   · `inv_compartidos_lista` (solo gerencia del local): los marcados y los que alguna vez se contaron en las dos áreas, con sus lugares
--     y las fechas en que estuvieron en las dos. La usan el catálogo, «Lugares» y el detalle de «Ver conteos».
--   · Los cálculos NO miran la marca: miran los lugares reales. «Compartido de verdad» (`_inv_compartidos`) = tuvo lugar en Barra
--     y en Cocina A LA VEZ en algún momento. Uno que se mudó de área no lo es, así que sin compartidos todo da igual que en la 302.
--   · `inv_consumo_real`: había (las dos) + entró − quedó (las dos), UN número, igual en las dos listas, con `compartido`. Sale de
--     `se_gasto_crc` del área y va en `compartidos`, que se suma UNA vez. Si a un área le falta contar un
--     lugar, o en A todavía no lo contaba (`todavia_no`: no es que falte contar), no hay consumo y `faltan_*` nombra el lugar y su área. Si esas fechas estaba solo en la
--     otra área, no sale en la lista de esta.
--   · `inv_stock`: la compra no dice a qué área fue. Si entre el ancla y la fecha pedida tuvo lugar en la otra área: stock null,
--     `compartido: true` y `contado_aca`. La app de hoy lo muestra «sin regla», sin número.
-- Qué NO cambia: `inv_conteo_importar`, `_inv_anclas`, `_inv_banda`, la encuesta (269), quién configura y quién lee; anon, nada nuevo.
-- No toca datos, caja (cash_movements, I5), inv_movimientos, inv_productos ni sagrados. Sin pg_net.
-- Vuelta atrás: scripts/sql/304_rollback.sql. Pruebas y mutaciones: scripts/sql/304_pruebas.py.

begin;

-- ── 0. Guarda (cuerpos de la 249, la 265, la 270 y la 302) ──
do $guarda304$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._inv_lugar_productos_hacer(uuid,uuid[],uuid)', 'a5058392f6bf8f6f8b95f63eb08c04ab'),
      ('public.inv_ubicar(text,text,uuid,text,uuid,uuid)', 'eb9efe1a1d2f3a5bedd01c01315a38e2'),
      ('public.inv_aparato_agregar(text,uuid,uuid,uuid)', '8d0690ab34933023d5a6e7f95992754c'),
      ('public.inv_aparato_productos(text,text)', '9b22a6fd630e01dae32bbe4837adcdde'),
      ('public.inv_stock(text,text,date)', '5098d5d382337382448b10fe9eabdec2'),
      ('public.inv_consumo_real(text,text,date,date)', 'c91c89992a9e9d8b4c5998ad222b2d9c')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '304: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda304$;

-- ── 1. Tabla: la marca, con quién y cuándo. Se da de baja, no se borra ──
create table if not exists public.inv_producto_compartido (
  id           uuid        primary key default gen_random_uuid(),
  location_id  text        not null references public.locations (id),
  producto_id  uuid        not null references public.inv_productos (id),
  por          uuid        not null,
  en           timestamptz not null default now(),
  baja_por     uuid,
  baja_en      timestamptz,
  constraint inv_producto_compartido_baja_ck check ((baja_por is null) = (baja_en is null))
);
create unique index if not exists inv_producto_compartido_vigente_uq on public.inv_producto_compartido (location_id, producto_id) where baja_en is null;
comment on table public.inv_producto_compartido is
  '304: productos que el owner dejó contar en Barra y en Cocina de un local. Solo abre el candado; stock y consumo miran los lugares reales. Solo por funciones.';
alter table public.inv_producto_compartido enable row level security;
revoke all on table public.inv_producto_compartido from public, anon, authenticated;

-- ── 2. Ayudantes internos ──
-- Los marcados de una lista. Con candado compartido sobre la marca: si alguien la está sacando, espera; y quien la quiera sacar
-- espera a que este toque termine y ve el lugar nuevo.
create or replace function public._inv_compartidos_marcados(p_local text, p_productos uuid[])
returns uuid[] language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v uuid[];
begin
  select coalesce(array_agg(x.producto_id), '{}') into v
    from (select c.producto_id from public.inv_producto_compartido c
           where c.location_id = p_local and c.producto_id = any (p_productos) and c.baja_en is null
           order by c.producto_id for share) x;
  return v;
end $$;

-- Compartidos de verdad: tuvieron lugar en las dos áreas del local a la vez en algún momento. No mira la marca. Mudarse de área
-- (sale de una y después entra en la otra) no cuenta: los dos tramos no se pisan.
create or replace function public._inv_compartidos(p_local text)
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  with t as (
    select pl.producto_id, lg.area, pl.en as desde, coalesce(least(pl.baja_en, lg.baja_en), 'infinity') as hasta
      from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where lg.location_id = p_local)
  select distinct b.producto_id from t b join t c on c.producto_id = b.producto_id and c.area = 'cocina'
   where b.area = 'barra' and greatest(b.desde, c.desde) < least(b.hasta, c.hasta)
$$;
revoke all on function public._inv_compartidos_marcados(text, uuid[]) from public, anon, authenticated;
revoke all on function public._inv_compartidos(text) from public, anon, authenticated;

-- ── 3. Marcar y desmarcar (solo owner) ──
create or replace function public.inv_producto_compartir(p_local text, p_producto uuid, p_compartido boolean)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_prod public.inv_productos; v_id uuid; v_lugares text;
begin
  if (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'solo el owner decide qué producto se cuenta en las dos áreas' using errcode = '42501';
  end if;
  if p_local is null or p_compartido is null then raise exception 'falta el local o el sí/no' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('inv-ubicar|' || p_local || '|' || coalesce(p_producto::text, '')));   -- el de inv_ubicar (251)
  select * into v_prod from public.inv_productos where id = p_producto and location_id = p_local;
  if not found then raise exception 'ese producto no es de este local' using errcode = '22023'; end if;
  select id into v_id from public.inv_producto_compartido
   where location_id = p_local and producto_id = p_producto and baja_en is null for update;
  if (v_id is not null) = p_compartido then
    return jsonb_build_object('local', p_local, 'producto_id', p_producto, 'compartido', p_compartido, 'ya_estaba', true);
  end if;
  if p_compartido then
    if not v_prod.activo then raise exception 'el producto «%» está inactivo', v_prod.nombre using errcode = '22023'; end if;
    if v_prod.area is distinct from 'general' then   -- 247: solo «general» entra en lugares de las dos
      raise exception 'el producto «%» es de %: para contarlo en Barra y en Cocina su área tiene que ser general', v_prod.nombre, v_prod.area
        using errcode = '22023';
    end if;
    insert into public.inv_producto_compartido (location_id, producto_id, por) values (p_local, p_producto, auth.uid());
  else
    select string_agg(lg.nombre || ' (' || lg.area || ')', ', ' order by lg.area, lg.nombre) into v_lugares
      from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.producto_id = p_producto and pl.activo and lg.baja_en is null and lg.location_id = p_local
    having count(distinct lg.area) > 1;
    if v_lugares is not null then
      raise exception 'el producto «%» todavía se cuenta en las dos áreas (%): primero sacalo de una', v_prod.nombre, v_lugares using errcode = 'P0001';
    end if;
    update public.inv_producto_compartido set baja_por = auth.uid(), baja_en = now() where id = v_id;
  end if;
  return jsonb_build_object('local', p_local, 'producto_id', p_producto, 'compartido', p_compartido, 'ya_estaba', false);
end $$;
revoke all on function public.inv_producto_compartir(text, uuid, boolean) from public, anon;
grant execute on function public.inv_producto_compartir(text, uuid, boolean) to authenticated;

-- La lista: marcados hoy + los que alguna vez estuvieron en las dos áreas a la vez. Sin números: nombre, lugares de hoy y fechas CR.
-- juntos_desde / juntos_hasta: primer y último día en las dos (hasta null = sigue). El detalle de «Ver conteos» no hace cuentas ahí.
create or replace function public.inv_compartidos_lista(p_local text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso a los productos compartidos de este local' using errcode = '42501';
  end if;
  if p_local is null then raise exception 'falta el local' using errcode = '22023'; end if;
  return coalesce((
    with t as (
      select pl.producto_id, lg.area, pl.en as desde, coalesce(least(pl.baja_en, lg.baja_en), 'infinity') as hasta
        from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
       where lg.location_id = p_local),
    j as (select b.producto_id, min(greatest(b.desde, c.desde)) as desde, max(least(b.hasta, c.hasta)) as hasta
            from t b join t c on c.producto_id = b.producto_id and c.area = 'cocina'
           where b.area = 'barra' and greatest(b.desde, c.desde) < least(b.hasta, c.hasta) group by b.producto_id),
    m as (select producto_id, en from public.inv_producto_compartido where location_id = p_local and baja_en is null)
    select jsonb_agg(jsonb_build_object('producto_id', p.id, 'nombre', p.nombre, 'marcado', m.producto_id is not null, 'marcado_en', m.en,
             'juntos_desde', (j.desde at time zone 'America/Costa_Rica')::date,
             'juntos_hasta', case when j.hasta < 'infinity' then (j.hasta at time zone 'America/Costa_Rica')::date end,
             'lugares', coalesce((select jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre, 'area', lg.area) order by lg.area, lg.orden, lg.nombre, lg.id)
                                    from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                                   where pl.producto_id = p.id and pl.activo and lg.baja_en is null and lg.location_id = p_local), '[]'::jsonb))
             order by lower(p.nombre), p.id)
      from public.inv_productos p left join m on m.producto_id = p.id left join j on j.producto_id = p.id
     where p.location_id = p_local and (m.producto_id is not null or j.producto_id is not null)), '[]'::jsonb);
end $$;
revoke all on function public.inv_compartidos_lista(text) from public, anon;
grant execute on function public.inv_compartidos_lista(text) to authenticated;

-- ── 4. Fijar los productos de un lugar (cuerpo de la 270 + «304») ──
create or replace function public._inv_lugar_productos_hacer(p_lugar uuid, p_productos uuid[], p_por uuid)
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares; v_mal record; v_comp uuid[];   -- 304
begin
  select * into v from public.inv_lugares where id = p_lugar for update;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  p_productos := coalesce(p_productos, array[]::uuid[]);
  if cardinality(p_productos) <> (select count(distinct x) from unnest(p_productos) x) then
    raise exception 'un producto está repetido en la lista' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_productos) x
              where not exists (select 1 from public.inv_productos p where p.id = x and p.location_id = v.location_id and p.activo)) then
    raise exception 'un producto no es de este local o está inactivo' using errcode = '22023';
  end if;
  -- 247: el área del producto tiene que ser la del lugar (general va en cualquiera)
  select p.nombre, p.area into v_mal from unnest(p_productos) x join public.inv_productos p on p.id = x
   where not public._inv_area_admite(v.area, p.area) order by p.nombre limit 1;
  if found then
    raise exception 'el producto «%» es de %: no va en un lugar de %', v_mal.nombre, v_mal.area, v.area using errcode = '22023';
  end if;
  v_comp := public._inv_compartidos_marcados(v.location_id, p_productos);   -- 304: primero la marca (con candado), después el chequeo
  if exists (select 1 from unnest(p_productos) x join public.inv_producto_lugar pl on pl.producto_id = x and pl.activo
               join public.inv_lugares o on o.id = pl.lugar_id
              where o.area <> v.area and o.location_id = v.location_id and not (x = any (v_comp))) then   -- 304
    raise exception 'un producto ya se cuenta en otra área de este local' using errcode = '23505';
  end if;
  update public.inv_producto_lugar set activo = false, baja_por = p_por, baja_en = now()
   where lugar_id = p_lugar and activo
     and (not (producto_id = any (p_productos))
          or orden <> array_position(p_productos, producto_id));
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  select v.location_id, p_lugar, x, o, p_por from unnest(p_productos) with ordinality u(x, o)
   where not exists (select 1 from public.inv_producto_lugar pl where pl.lugar_id = p_lugar and pl.producto_id = x and pl.activo);
  return cardinality(p_productos);
end $$;

-- ── 5. Un toque de «Ubicar productos» (cuerpo de la 265 + «304») ──
create or replace function public.inv_ubicar(p_local text, p_area text, p_producto uuid, p_accion text, p_de uuid, p_a uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_prod public.inv_productos; v_a public.inv_lugares; v_bajas uuid[] := '{}'; v_altas uuid[] := '{}';
  v_prop jsonb := '[]'::jsonb; v_id uuid; v_nuevo uuid; v_estado text; v_final uuid; r record; v_pl uuid; v_pp uuid[];
begin
  if p_area is null or p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if p_accion is null or p_accion not in ('aca', 'otro', 'sacar', 'fuera') then
    raise exception 'acción desconocida' using errcode = '22023';
  end if;
  if not public._inv_puede_configurar(p_local, p_area) then
    raise exception 'no podés ubicar los productos de % en este local', p_area using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('inv-ubicar|' || p_local || '|' || coalesce(p_producto::text, '')));
  select * into v_prod from public.inv_productos where id = p_producto and location_id = p_local and activo;
  if not found then raise exception 'ese producto no es de este local o está inactivo' using errcode = '22023'; end if;
  if p_accion in ('aca', 'otro') and p_a is null then raise exception 'falta el lugar' using errcode = '22023'; end if;
  if p_accion = 'sacar' and p_de is null then raise exception 'falta de qué lugar sacarlo' using errcode = '22023'; end if;
  if p_de is not null then perform public._inv_ubicar_lugar(p_local, p_area, p_de); end if;
  if p_a is not null then
    v_a := public._inv_ubicar_lugar(p_local, p_area, p_a);
    -- 247: el área del producto tiene que ser la del lugar
    if not public._inv_area_admite(p_area, v_prod.area) then
      raise exception 'el producto «%» es de %: no va en un lugar de %', v_prod.nombre, v_prod.area, p_area using errcode = '22023';
    end if;
    -- 244: un producto se cuenta en una sola área por local, salvo el que el owner marcó compartido (304)
    if cardinality(public._inv_compartidos_marcados(p_local, array[p_producto])) = 0 and exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
                where pl.producto_id = p_producto and pl.activo and o.baja_en is null
                  and o.location_id = p_local and o.area <> p_area) then
      raise exception 'el producto «%» ya se cuenta en otra área de este local', v_prod.nombre using errcode = '23505';
    end if;
  end if;

  -- Pares de la planilla que resuelve este toque: se toman ANTES de dar de baja (después ya no están activos)
  select coalesce(array_agg(q.lugar_id), '{}') into v_pp from public._inv_ubicar_planilla_pendientes(p_local, p_area) q
   where q.producto_id = p_producto and (p_accion = 'fuera' or q.lugar_id = coalesce(p_de, p_a));

  -- Bajas en inv_producto_lugar
  if p_accion in ('otro', 'sacar') and p_de is not null and p_de is distinct from p_a then
    for v_pl in update public.inv_producto_lugar set activo = false, baja_por = auth.uid(), baja_en = now()
                 where lugar_id = p_de and producto_id = p_producto and activo returning id loop
      v_bajas := v_bajas || v_pl;
    end loop;
  elsif p_accion = 'fuera' then
    for v_pl in update public.inv_producto_lugar pl set activo = false, baja_por = auth.uid(), baja_en = now()
                  from public.inv_lugares lg
                 where lg.id = pl.lugar_id and lg.location_id = p_local and lg.area = p_area
                   and pl.producto_id = p_producto and pl.activo returning pl.id loop
      v_bajas := v_bajas || v_pl;
    end loop;
  end if;
  -- Alta en el lugar «a» (al final), si no estaba
  if p_accion in ('aca', 'otro')
     and not exists (select 1 from public.inv_producto_lugar where lugar_id = p_a and producto_id = p_producto and activo) then
    insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
    values (p_local, p_a, p_producto,
            coalesce((select max(orden) from public.inv_producto_lugar where lugar_id = p_a and activo), 0) + 1, auth.uid())
    returning id into v_nuevo;
    v_altas := v_altas || v_nuevo;
  end if;

  -- Propuestas que resuelve este toque (se guarda el estado anterior para deshacer)
  v_estado := case p_accion when 'aca' then 'confirmada' when 'otro' then 'movida' else 'descartada' end;
  v_final := case when p_accion in ('aca', 'otro') then p_a end;
  for r in
    -- planilla: pares pendientes del lugar «de» (o «a» si no vino «de»); en «fuera», todos los del área
    select x as lugar_id from unnest(v_pp) x
  loop
    insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, fuente, estado, lugar_final,
                                              creado_por, resuelto_por, resuelto_en)
    values (p_local, p_area, p_producto, r.lugar_id, 'planilla', v_estado, v_final, auth.uid(), auth.uid(), now())
    on conflict (lugar_id, producto_id) where fuente = 'planilla'
    do update set estado = excluded.estado, lugar_final = excluded.lugar_final,
                  resuelto_por = excluded.resuelto_por, resuelto_en = excluded.resuelto_en
    returning id into v_id;
    v_prop := v_prop || jsonb_build_object('id', v_id, 'estado', 'pendiente', 'lugar_final', null,
                                           'resuelto_por', null, 'resuelto_en', null);
  end loop;
  for r in
    select * from public.inv_ubicar_propuestas
     where location_id = p_local and area = p_area and producto_id = p_producto and fuente in ('sugerencia', 'aparato') -- 265
       and estado = 'pendiente' and (p_accion = 'fuera' or lugar_id = coalesce(p_de, p_a))
     for update
  loop
    v_prop := v_prop || jsonb_build_object('id', r.id, 'estado', r.estado, 'lugar_final', r.lugar_final,
                                           'resuelto_por', r.resuelto_por, 'resuelto_en', r.resuelto_en);
    update public.inv_ubicar_propuestas set estado = v_estado, lugar_final = v_final, resuelto_por = auth.uid(), resuelto_en = now()
     where id = r.id;
  end loop;
  -- Marca «no se guarda en esta área»: se pone con «fuera» y se anula al ubicarlo en el área
  if p_accion = 'fuera' then
    if not exists (select 1 from public.inv_ubicar_propuestas where fuente = 'fuera_area' and estado = 'descartada'
                     and location_id = p_local and area = p_area and producto_id = p_producto) then
      insert into public.inv_ubicar_propuestas (location_id, area, producto_id, fuente, estado, creado_por, resuelto_por, resuelto_en)
      values (p_local, p_area, p_producto, 'fuera_area', 'descartada', auth.uid(), auth.uid(), now()) returning id into v_id;
      v_prop := v_prop || jsonb_build_object('id', v_id, 'estado', 'anulada', 'lugar_final', null,
                                             'resuelto_por', null, 'resuelto_en', null);
    end if;
  elsif p_accion in ('aca', 'otro') then
    for r in select * from public.inv_ubicar_propuestas where fuente = 'fuera_area' and estado = 'descartada'
               and location_id = p_local and area = p_area and producto_id = p_producto for update loop
      v_prop := v_prop || jsonb_build_object('id', r.id, 'estado', r.estado, 'lugar_final', null,
                                             'resuelto_por', r.resuelto_por, 'resuelto_en', r.resuelto_en);
      update public.inv_ubicar_propuestas set estado = 'anulada', resuelto_por = auth.uid(), resuelto_en = now() where id = r.id;
    end loop;
  end if;

  insert into public.inv_ubicar_acciones (location_id, area, producto_id, accion, de_lugar, a_lugar, pl_bajas, pl_altas, propuestas, por)
  values (p_local, p_area, p_producto, p_accion, p_de, p_a, v_bajas, v_altas, v_prop, auth.uid())
  returning id into v_id;
  return jsonb_build_object('accion', v_id, 'producto_id', p_producto,
                            'lugares', public._inv_ubicar_lugares_de(p_local, p_producto));
end $$;

-- ── 6. Aparato: agregar al lugar y lista para agregar (cuerpos de la 265 + «304») ──
create or replace function public.inv_aparato_agregar(p_credencial text, p_lugar uuid, p_producto uuid, p_empleado uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_aparato(p_credencial);
  lg public.inv_lugares; v_prod public.inv_productos; v_pl uuid; v_orden int; v_prop uuid;
begin
  select * into lg from public.inv_lugares where id = p_lugar;
  if not found or lg.baja_en is not null or lg.location_id <> d.location_id or not (lg.area = any (d.areas)) then
    raise exception 'el lugar no es de este aparato' using errcode = '42501';
  end if;
  if p_empleado is null or not exists (select 1 from public._inv_conteo_empleados(d.location_id) x where x.id = p_empleado) then
    raise exception 'elegí quién cuenta antes de agregar' using errcode = '22023';
  end if;
  select * into v_prod from public.inv_productos where id = p_producto and location_id = d.location_id and activo;
  if not found then raise exception 'ese producto no es de este local o está inactivo' using errcode = '22023'; end if;
  if not public._inv_area_admite(lg.area, v_prod.area) then
    raise exception 'el producto «%» es de %: no va en un lugar de %', v_prod.nombre, v_prod.area, lg.area using errcode = '22023';
  end if;
  -- mismo candado que inv_ubicar (251): un producto, un toque a la vez
  perform pg_advisory_xact_lock(hashtext('inv-ubicar|' || d.location_id || '|' || p_producto::text));
  if cardinality(public._inv_compartidos_marcados(d.location_id, array[p_producto])) = 0   -- 304: el compartido sí va en las dos
     and exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
              where pl.producto_id = p_producto and pl.activo and o.baja_en is null
                and o.location_id = d.location_id and o.area <> lg.area) then
    raise exception 'el producto «%» ya se cuenta en otra área de este local', v_prod.nombre using errcode = '23505';
  end if;
  select id, orden into v_pl, v_orden from public.inv_producto_lugar where lugar_id = p_lugar and producto_id = p_producto and activo;
  if found then
    return jsonb_build_object('ya_estaba', true, 'lugar_id', p_lugar,
                              'producto', jsonb_build_object('id', v_prod.id, 'nombre', v_prod.nombre, 'unidad', v_prod.unidad, 'orden', v_orden));
  end if;
  -- anti-abuso: un aparato no llena los lugares de productos (30 en 24 h; 15 pendientes por lugar)
  perform pg_advisory_xact_lock(hashtext('inv-aparato-agregar|' || d.id::text));
  if (select count(*) from public.inv_ubicar_propuestas
       where fuente = 'aparato' and aparato_id = d.id and creado_en > now() - interval '24 hours') >= 30 then
    raise exception 'este aparato ya agregó 30 productos hoy: avisá al jefe del área' using errcode = '54000';
  end if;
  if (select count(*) from public.inv_ubicar_propuestas
       where fuente = 'aparato' and lugar_id = p_lugar and estado = 'pendiente') >= 15 then
    raise exception 'este lugar ya tiene 15 productos por confirmar: avisá al jefe del área' using errcode = '54000';
  end if;
  v_orden := coalesce((select max(orden) from public.inv_producto_lugar where lugar_id = p_lugar and activo), 0) + 1;
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  values (d.location_id, p_lugar, p_producto, v_orden, d.habilitado_por)
  returning id into v_pl;
  insert into public.inv_ubicar_propuestas (location_id, area, producto_id, lugar_id, fuente, aparato_id, empleado_id)
  values (d.location_id, lg.area, p_producto, p_lugar, 'aparato', d.id, p_empleado)
  returning id into v_prop;
  return jsonb_build_object('ya_estaba', false, 'lugar_id', p_lugar, 'propuesta', v_prop,
                            'producto', jsonb_build_object('id', v_prod.id, 'nombre', v_prod.nombre, 'unidad', v_prod.unidad, 'orden', v_orden));
end $$;

create or replace function public.inv_aparato_productos(p_credencial text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if p_area is null or not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad,
             'lugares', coalesce((select jsonb_agg(lg.nombre order by lg.orden, lg.nombre, lg.id)
                                    from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                                   where pl.producto_id = p.id and pl.activo and lg.baja_en is null
                                     and lg.location_id = d.location_id and lg.area = p_area), '[]'::jsonb))
           order by p.nombre, p.id)
      from public.inv_productos p
     where p.location_id = d.location_id and p.activo and public._inv_area_admite(p_area, p.area)
       and (exists (select 1 from public.inv_producto_compartido c   -- 304: el compartido se ofrece en las dos áreas
                     where c.location_id = d.location_id and c.producto_id = p.id and c.baja_en is null)
         or not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and o.baja_en is null
                          and o.location_id = d.location_id and o.area <> p_area))), '[]'::jsonb);
end $$;

-- ── 7. Stock (cuerpo de la 249 + «304») ──
create or replace function public.inv_stock(p_local text, p_area text, p_fecha date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_fecha date := coalesce(p_fecha, public._inv_hoy_cr()); v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al stock de este local' using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  with anclas as (select a.fecha from public._inv_anclas(p_local, p_area, v_fecha) a),
  lin as (     -- lo contado por producto en cada fecha anclada (suma de sus lugares)
    select l.producto_id, e.fecha_conteo, sum(l.cantidad) as cant
      from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo in (select fecha from anclas)
       and e.estado = 'vigente' and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado') -- 249
     group by 1, 2),
  prods as (   -- productos del área: en un lugar activo del área, o contados en alguna ancla
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
    union
    select producto_id from lin),
  base as (    -- por producto: la última fecha anclada en que se contó (sin ninguna: sin total)
    select distinct on (pr.producto_id) pr.producto_id, x.fecha_conteo as ancla, x.cant as conteo
      from prods pr left join lin x on x.producto_id = pr.producto_id
     order by pr.producto_id, x.fecha_conteo desc nulls last),
  flujos as (
    select b.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from base b
      join public.inv_movimientos m on m.producto_id = b.producto_id and m.location_id = p_local
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= b.ancla
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) <= v_fecha
     where b.ancla is not null
     group by b.producto_id),
  otra as (    -- 304: compartidos de verdad que entre el ancla y la fecha pedida tuvieron lugar en la OTRA área: la compra es de las dos
    select b.producto_id from base b join public._inv_compartidos(p_local) c(id) on c.id = b.producto_id
     where exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                    where pl.producto_id = b.producto_id and lg.location_id = p_local and lg.area <> p_area
                      and case when pl.origen_id is not null then coalesce(lg.vigente_desde, lg.creado_en) else pl.en end
                          < ((v_fecha + 1)::timestamp at time zone 'America/Costa_Rica')
                      and coalesce(least(pl.baja_en, lg.baja_en), 'infinity')
                          >= (coalesce(b.ancla, v_fecha)::timestamp at time zone 'America/Costa_Rica')))
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'fecha', v_fecha, 'al', 'cierre del día',
           'ultima_ancla', (select max(fecha) from anclas),
           -- 249: la última ancla viene de la planilla (ningún conteo de la app esa fecha)
           'ultima_ancla_importada', coalesce((select bool_and(e.origen = 'importado') from public.inv_conteo_envios e
                                                where e.location_id = p_local and e.area = p_area and e.estado = 'vigente'
                                                  and e.tipo = 'completo' and e.fecha_conteo = (select max(fecha) from anclas)), false),
           'productos', coalesce(jsonb_agg(jsonb_build_object(
              'producto_id', b.producto_id, 'nombre', p.nombre, 'unidad', p.unidad,
              'ancla', b.ancla, 'conteo', b.conteo, 'flujos', coalesce(f.neto, 0),
              'stock', case when b.ancla is null or coalesce(f.sin_regla, 0) > 0 or o.producto_id is not null then null   -- 304
                            else b.conteo + coalesce(f.neto, 0) end,
              'negativo', b.ancla is not null and coalesce(f.sin_regla, 0) = 0 and o.producto_id is null and   -- 304
                          b.conteo + coalesce(f.neto, 0) < 0,
              'sin_total', b.ancla is null,
              'sin_regla', coalesce(f.sin_regla, 0),
              'compras_a_confirmar', coalesce(f.a_confirmar, 0),
              'compartido', o.producto_id is not null,   -- 304: sin stock por área; «contado_aca» = lo que contó esta área en su ancla
              'contado_aca', case when o.producto_id is not null then b.conteo end)
            order by p.nombre, b.producto_id), '[]'::jsonb))
    into v_res
    from base b join public.inv_productos p on p.id = b.producto_id
    left join flujos f on f.producto_id = b.producto_id
    left join otra o on o.producto_id = b.producto_id;   -- 304
  return v_res;
end $$;

-- ── 8. Consumo real (cuerpo de la 302 + «304») ──
create or replace function public.inv_consumo_real(p_local text, p_area text, p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_hoy date := public._inv_hoy_cr();
  v_a date;
  v_b date;
  v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al consumo de este local' using errcode = '42501';
  end if;
  if p_local is null then                     -- RC-8: ningún local por defecto (el owner sin local no ve «todos»)
    raise exception 'falta el local' using errcode = '22023';
  end if;
  if p_area is null or p_area not in ('barra', 'cocina') then
    raise exception 'área desconocida' using errcode = '22023';
  end if;

  -- B: la pedida o la última fecha del área con algún envío COMPLETO que sirve (vigente y aprobado o importado). 301: un
  -- aprobado a medias no corre la fecha por defecto; solo si el área no tiene ninguna fecha con completos se usa la suya.
  -- A mano (p_desde, p_hasta) se elige cualquiera.
  v_b := coalesce(p_hasta, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')), (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id   -- 301
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'parcial' and e.aprobado_en is not null));
  -- A: la pedida o la anterior a B con algún envío que sirve
  v_a := coalesce(p_desde, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')), (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id   -- 301
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'parcial' and e.aprobado_en is not null));
  if v_a is not null and v_b is not null and v_a >= v_b then
    raise exception 'el período va de un conteo a otro POSTERIOR' using errcode = '22023';
  end if;

  with
  fx as (                    -- las dos fechas del período (A puede faltar: primer conteo)
    select 'a'::text as k, v_a as f where v_a is not null
    union all select 'b', v_b where v_b is not null),
  lug as (                   -- lugares vigentes del local en cada fecha (regla de _inv_anclas), de cualquier área
    select lg.id, lg.area, lg.nombre, fx.k, fx.f
      from public.inv_lugares lg cross join fx
     where lg.location_id = p_local
       and coalesce(lg.vigente_desde, lg.creado_en) < ((fx.f + 2)::timestamp at time zone 'America/Costa_Rica')
       and (lg.baja_en is null or lg.baja_en >= (fx.f::timestamp at time zone 'America/Costa_Rica'))),
  env as (                   -- el envío que vale de cada lugar en cada fecha: el vigente que no es de prueba
    select distinct on (e.lugar_id, fx.k) e.id, e.lugar_id, fx.k, e.tipo,
           (e.aprobado_en is not null or e.origen = 'importado') as aprobado
      from public.inv_conteo_envios e join fx on e.fecha_conteo = fx.f
     where e.location_id = p_local and e.estado = 'vigente' and e.tipo <> 'prueba'
     order by e.lugar_id, fx.k, e.recibido_en desc),
  lin as (
    select env.k, env.lugar_id, l.producto_id, l.cantidad
      from env join public.inv_conteo_lineas l on l.envio_id = env.id),
  noe as (                   -- 302: «no está en este lugar», aprobado (sacado): ese lugar no pide número de ese producto esa fecha
    select env.k, env.lugar_id, x.producto_id from env join public.inv_conteo_no_esta x on x.envio_id = env.id
     where env.aprobado and x.estado = 'sacado'),
  asig as (                  -- lugares de cada producto en cada fecha: asignado ese día, o con línea en el envío de ese día
    select pl.producto_id, lug.id as lugar_id, lug.k
      from public.inv_producto_lugar pl join lug on lug.id = pl.lugar_id
     where pl.location_id = p_local
       and (pl.en < ((lug.f + 2)::timestamp at time zone 'America/Costa_Rica') or pl.origen_id is not null)
       and ((pl.baja_en is null and pl.activo) or pl.baja_en >= (lug.f::timestamp at time zone 'America/Costa_Rica'))
    union
    select lin.producto_id, lin.lugar_id, lin.k from lin join lug on lug.id = lin.lugar_id and lug.k = lin.k),
  est as (                   -- estado de cada lugar de cada producto en cada fecha
    select a.producto_id, a.k, lug.nombre, lug.area, li.cantidad,
           case when nx.producto_id is not null and li.producto_id is null then 'no_esta'   -- 302
                when e.id is null then 'sin_contar'
                when e.tipo <> 'completo' and not e.aprobado then 'a_medias'
                when not e.aprobado then 'sin_aprobar'
                when li.producto_id is null and e.tipo <> 'completo' then 'sin_contar'   -- 301: aprobado a medias, y este no se contó
                when li.producto_id is null then 'sin_linea'
                else 'ok' end as estado,
           coalesce(e.tipo <> 'completo' and e.aprobado, false) as lugar_a_medias   -- 301
      from asig a
      join lug on lug.id = a.lugar_id and lug.k = a.k
      left join env e on e.lugar_id = a.lugar_id and e.k = a.k
      left join lin li on li.lugar_id = a.lugar_id and li.k = a.k and li.producto_id = a.producto_id
      left join noe nx on nx.lugar_id = a.lugar_id and nx.k = a.k and nx.producto_id = a.producto_id),
  per as (                   -- 304: compartidos de verdad (_inv_compartidos): en qué áreas tuvo lugar en A o en B
    select est.producto_id, array_agg(distinct est.area) as areas, bool_or(est.k = 'a') as en_a
      from est join public._inv_compartidos(p_local) c(id) on c.id = est.producto_id group by est.producto_id),
  nue as (                   -- 304: área que en B lo cuenta y en A todavía no lo tenía: en A falta su número (no es un cero)
    select b.producto_id, jsonb_agg(jsonb_build_object('lugar', b.nombre, 'estado', 'todavia_no', 'area', b.area) order by b.nombre) as faltan
      from est b join per on per.producto_id = b.producto_id and per.en_a
     where b.k = 'b' and b.estado <> 'no_esta'
       and not exists (select 1 from est a where a.k = 'a' and a.producto_id = b.producto_id and a.area = b.area)
     group by b.producto_id),
  tot as (                   -- total contado por producto y fecha: solo con TODOS sus lugares «ok» (D-RC-5 a)
    select producto_id, k,
           case when bool_and(estado = 'ok') filter (where estado <> 'no_esta') then sum(cantidad) end as total,   -- 302: sin ningún otro lugar, null (nunca cero)
           count(*) filter (where estado <> 'no_esta') as lugares,
           bool_and(estado = 'no_esta') as sin_lugar,   -- 302
           array_agg(distinct area) as areas,
           coalesce(jsonb_agg(jsonb_build_object('lugar', nombre, 'estado', estado)
                                       || case when lugar_a_medias then '{"a_medias": true}'::jsonb else '{}'::jsonb end
                                       || case when producto_id in (select per.producto_id from per where cardinality(per.areas) = 2)
                                               then jsonb_build_object('area', area) else '{}'::jsonb end order by nombre)   -- 304
                      filter (where estado not in ('ok', 'no_esta')), '[]'::jsonb) as faltan
      from est group by producto_id, k),
  prods as (                 -- productos del área: con lugar activo del área hoy, o con un lugar del área en A o en B
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
       and not exists (select 1 from per where per.producto_id = pl.producto_id and not (p_area = any (per.areas)))   -- 304: ese período era solo de la otra área
    union
    select producto_id from est where area = p_area),
  flu as (                   -- [A, B): compras y NC vigentes suman; «a confirmar» aparte; otro tipo vigente = sin regla
    select m.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from public.inv_movimientos m join prods pr on pr.producto_id = m.producto_id
     where v_a is not null and m.location_id = p_local
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
     group by m.producto_id),
  fil as (
    select p.id, p.nombre, p.unidad,
           case when nue.producto_id is null then ta.total end as habia, tb.total as quedo,   -- 304
           coalesce(cardinality(per.areas) = 2, false) as compartido,   -- 304
           case when v_a is not null then round(coalesce(f.neto, 0), 4) end as entro,
           coalesce(f.sin_regla, 0) as sin_regla, coalesce(f.a_confirmar, 0) as a_confirmar,
           case when nue.producto_id is null then ta.faltan else coalesce(ta.faltan, '[]'::jsonb) || nue.faltan end as faltan_a, tb.faltan as faltan_b, ta.lugares as lugares_a, tb.lugares as lugares_b,
           coalesce(tb.sin_lugar, false) as sin_lugar_b, coalesce(ta.sin_lugar, false) and nue.producto_id is null as sin_lugar_a,   -- 302 · 304
           (select array_agg(distinct x order by x) from unnest(coalesce(ta.areas, '{}') || coalesce(tb.areas, '{}')) x
             where x <> p_area) as otras_areas,
           case when ta.total is not null and nue.producto_id is null and tb.total is not null and coalesce(f.sin_regla, 0) = 0
                then round(ta.total + coalesce(f.neto, 0) - tb.total, 4) end as se_gasto,
           c.costo, c.fuente
      from prods pr
      join public.inv_productos p on p.id = pr.producto_id and p.location_id = p_local
      left join tot ta on ta.producto_id = p.id and ta.k = 'a'
      left join tot tb on tb.producto_id = p.id and tb.k = 'b'
      left join flu f on f.producto_id = p.id
      left join per on per.producto_id = p.id   -- 304
      left join nue on nue.producto_id = p.id   -- 304
      left join lateral (    -- costo de referencia a la fecha B (regla de inv_costos con B en vez de hoy)
        select coalesce(pm.prom, ul.ult, p.costo_manual) as costo,
               case when pm.prom is not null then 'promedio_90' when ul.ult is not null then 'ultimo'
                    when p.costo_manual is not null then 'manual' end as fuente
          from (select round(sum(m.cantidad * m.costo_crc) / nullif(sum(m.cantidad), 0), 6) as prom
                  from public.inv_movimientos m
                 where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente'
                   and m.fecha > v_b - 90 and m.fecha <= v_b) pm
          left join lateral (select m.costo_crc as ult from public.inv_movimientos m
                              where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha <= v_b
                              order by m.fecha desc, m.creado_en desc, m.id desc limit 1) ul on true) c on v_b is not null),
  fil2 as (
    select fil.*,
           case when se_gasto is not null and costo is not null then round(se_gasto * costo, 2) end as colones,
           case when sin_lugar_b or sin_lugar_a then 'sin_lugar'   -- 302: dijeron que no está donde se contaba, y no tiene otro lugar contado
                when v_a is null then 'primer_conteo'
                when habia is null then 'falta_a'
                when quedo is null then 'falta_b'
                when sin_regla > 0 then 'sin_regla'
                when se_gasto < 0 then 'negativo'
                else 'ok' end as motivo
      from fil),
  sin_lugar as (             -- comprado en el período y sin ningún lugar de conteo activo (de eso no hay consumo real)
    select count(distinct p.id) as productos, round(coalesce(sum(m.cantidad * m.costo_crc), 0), 2) as comprado
      from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
     where v_a is not null and m.location_id = p_local and p.location_id = p_local
       and m.tipo = 'compra' and m.estado = 'vigente' and coalesce(p.inventariable, true)
       and public._inv_area_admite(p_area, p.area)   -- del área (regla de la 247: barra ← barra · cocina ← cocina, sushi · general → las dos)
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and lg.baja_en is null))
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'desde', v_a, 'hasta', v_b,
           'dias', case when v_a is not null and v_b is not null then v_b - v_a end,
           'regla', 'ancla por producto (D-RC-5): con número en todos sus lugares, aprobados, en las dos fechas',
           'debio_gastarse', null,
           'cobertura', jsonb_build_object(
              'productos', (select count(*) from fil2),
              'con_total_desde', (select count(*) from fil2 where habia is not null),
              'con_total_hasta', (select count(*) from fil2 where quedo is not null),
              'con_consumo', (select count(*) from fil2 where se_gasto is not null),
              'negativos', (select count(*) from fil2 where se_gasto < 0),
              'sin_costo', (select count(*) from fil2 where se_gasto >= 0 and costo is null),
              'parcial', (select count(*) from fil2 where se_gasto is null) > 0),
           'se_gasto_crc', (select round(coalesce(sum(colones), 0), 2) from fil2 where se_gasto >= 0 and colones is not null and not compartido),   -- 304
           -- 304: lo compartido va aparte: la misma línea sale en Barra y en Cocina y se suma UNA vez. Sin ningún gasto: null, no 0
           'compartidos', (select jsonb_build_object('productos', count(*), 'con_consumo', count(se_gasto),
                                                     'negativos', count(*) filter (where se_gasto < 0),
                                                     'sin_costo', count(*) filter (where se_gasto >= 0 and costo is null),
                                                     'se_gasto_crc', round(sum(colones) filter (where se_gasto >= 0), 2))
                             from fil2 where compartido),
           'comprado_sin_lugar', (select jsonb_build_object('productos', s.productos, 'comprado_crc', s.comprado) from sin_lugar s),
           'fechas', coalesce((   -- fechas de conteo del área (para elegir otro período): lugares que sirven de cuántos
              select jsonb_agg(jsonb_build_object('fecha', x.fecha_conteo, 'lugares', x.n, 'sirven', x.ok) order by x.fecha_conteo desc)
                from (select e.fecha_conteo, count(distinct e.lugar_id) as n,
                             count(distinct e.lugar_id) filter (where (   -- 301: el aprobado a medias también sirve
                                    e.aprobado_en is not null or e.origen = 'importado')) as ok
                        from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
                       where e.location_id = p_local and lg.area = p_area and e.estado = 'vigente' and e.tipo <> 'prueba'
                         and e.fecha_conteo <= v_hoy
                       group by e.fecha_conteo order by e.fecha_conteo desc limit 26) x), '[]'::jsonb),
           'productos', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'producto_id', f.id, 'nombre', f.nombre, 'unidad', f.unidad,
                       'habia', f.habia, 'entro', f.entro, 'quedo', f.quedo, 'se_gasto', f.se_gasto,
                       'debio', null, 'colones', f.colones, 'costo', f.costo, 'costo_fuente', f.fuente,
                       'negativo', coalesce(f.se_gasto < 0, false), 'motivo', f.motivo,
                       'faltan_desde', coalesce(f.faltan_a, '[]'::jsonb), 'faltan_hasta', coalesce(f.faltan_b, '[]'::jsonb),
                       'lugares_desde', coalesce(f.lugares_a, 0), 'lugares_hasta', coalesce(f.lugares_b, 0),
                       'compras_a_confirmar', f.a_confirmar, 'sin_regla', f.sin_regla,
                       'otras_areas', to_jsonb(coalesce(f.otras_areas, '{}'::text[])), 'compartido', f.compartido)   -- 304
                     order by abs(f.colones) desc nulls last, f.motivo = 'ok' desc, lower(f.nombre), f.id)
                from fil2 f), '[]'::jsonb))
    into v_res;
  return v_res;
end $$;

commit;
