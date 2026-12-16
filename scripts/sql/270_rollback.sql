-- 270 · Vuelta atrás de «Lugares y orden» en Satori Conteo. Devuelve inv_lugar_guardar, inv_lugar_baja e
-- inv_lugar_productos a sus cuerpos de la 244/247 (texto exacto: el md5 vuelve a 30daf573…, 6d372447…, c8a16288…),
-- saca las funciones del aparato, las internas y la bitácora (se pierde la bitácora: antes de correrlo, guardar
-- `select * from inv_lugares_bitacora`). Los cambios hechos desde la tablet (lugares creados, renombrados, ordenados,
-- dados de baja, productos movidos) QUEDAN: son datos de las tablas de siempre, iguales a los de la app completa.
-- Satori Conteo sigue andando sin la 270: el botón «Lugares y orden» muestra el error de la base y se sale.
-- Con la 270 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
begin;
create or replace function public.inv_lugar_guardar(p_local text, p_area text, p_id uuid, p_nombre text, p_orden integer)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares; v_id uuid;
begin
  if p_id is not null then
    select * into v from public.inv_lugares where id = p_id for update;
    if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
    p_local := v.location_id; p_area := v.area;
  end if;
  if not public._inv_puede_configurar(p_local, p_area) then
    raise exception 'no podés configurar los lugares de % en este local', p_area using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.inv_lugares (location_id, area, nombre, orden, creado_por)
    values (p_local, p_area, btrim(p_nombre), coalesce(p_orden, 0), auth.uid()) returning id into v_id;
    return v_id;
  end if;
  update public.inv_lugares set nombre = btrim(coalesce(p_nombre, nombre)), orden = coalesce(p_orden, orden),
         actualizado_por = auth.uid(), actualizado_en = now()
   where id = p_id;
  return p_id;
end $$;

-- Dar de baja un lugar (sus productos quedan inactivos en él). Los envíos viejos no cambian.
create or replace function public.inv_lugar_baja(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares;
begin
  select * into v from public.inv_lugares where id = p_id for update;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(v.location_id, v.area) then
    raise exception 'no podés configurar los lugares de % en este local', v.area using errcode = '42501';
  end if;
  update public.inv_producto_lugar set activo = false, baja_por = auth.uid(), baja_en = now() where lugar_id = p_id and activo;
  update public.inv_lugares set baja_por = auth.uid(), baja_en = now() where id = p_id;
end $$;

create or replace function public.inv_lugar_productos(p_lugar uuid, p_productos uuid[])
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares; v_n int; v_mal record;
begin
  select * into v from public.inv_lugares where id = p_lugar for update;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(v.location_id, v.area) then
    raise exception 'no podés configurar los lugares de % en este local', v.area using errcode = '42501';
  end if;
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
  if exists (select 1 from unnest(p_productos) x join public.inv_producto_lugar pl on pl.producto_id = x and pl.activo
               join public.inv_lugares o on o.id = pl.lugar_id
              where o.area <> v.area and o.location_id = v.location_id) then
    raise exception 'un producto ya se cuenta en otra área de este local' using errcode = '23505';
  end if;
  update public.inv_producto_lugar set activo = false, baja_por = auth.uid(), baja_en = now()
   where lugar_id = p_lugar and activo
     and (not (producto_id = any (p_productos))
          or orden <> array_position(p_productos, producto_id));
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  select v.location_id, p_lugar, x, o, auth.uid() from unnest(p_productos) with ordinality u(x, o)
   where not exists (select 1 from public.inv_producto_lugar pl where pl.lugar_id = p_lugar and pl.producto_id = x and pl.activo);
  get diagnostics v_n = row_count;
  return cardinality(p_productos);
end $$;

drop function if exists public.inv_aparato_lugar_sacar(text, text, uuid, uuid, uuid, uuid);
drop function if exists public.inv_aparato_lugar_ordenar(text, text, uuid, uuid, uuid[]);
drop function if exists public.inv_aparato_lugar_baja(text, text, uuid, uuid);
drop function if exists public.inv_aparato_lugares_ordenar(text, text, uuid, uuid[]);
drop function if exists public.inv_aparato_lugar_guardar(text, text, uuid, uuid, text);
drop function if exists public.inv_aparato_lugares(text, text, uuid);
drop function if exists public._inv_lugar_productos_ids(uuid);
drop function if exists public._inv_lugar_envio_abierto(uuid);
drop function if exists public._inv_lugares_del_aparato(public.inv_dispositivos, text, uuid);
drop function if exists public._inv_lugares_por(uuid);
drop function if exists public._inv_lugares_aparato(text, text, uuid);
drop function if exists public._inv_lugar_productos_hacer(uuid, uuid[], uuid);
drop function if exists public._inv_lugar_baja_hacer(uuid, uuid);
drop function if exists public._inv_lugar_guardar_hacer(text, text, uuid, text, integer, uuid);
drop table if exists public.inv_lugares_bitacora;
commit;
