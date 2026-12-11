-- 247_rollback · Conteo v2: vuelve las cinco funciones reemplazadas al cuerpo de la 244 (copiado tal cual) y saca las
-- seis nuevas (y la `_inv_conteo_a_confirmar(uuid)` de la 1.ª ronda, si quedó). Las columnas fuera_confirmado_por / fuera_confirmado_en se borran SOLO si están vacías: si la gerencia ya
-- confirmó algo, se quedan (es el rastro de una decisión de una persona) y se avisa. No toca filas.
-- Ojo: un envío guardado con líneas «a confirmar» se puede aprobar otra vez con la 244 (que no lo frenaba).
-- En el mismo momento va el PR que saca el .sql de main (si no, Branching la reaplica).
begin;
do $rb247a$
declare f text;
begin
  foreach f in array array['public.inv_conteo_confirmar_fuera(uuid,uuid[])', 'public.inv_conteo_vez_pasada(text,uuid,uuid,numeric)',
                           'public.inv_lugar_catalogo(text,text)'] loop
    execute format('drop function if exists %s', f);
  end loop;
end $rb247a$;

create or replace function public.inv_lugar_productos(p_lugar uuid, p_productos uuid[])
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares; v_n int;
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

create or replace function public._inv_conteo_catalogo(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  a public.inv_conteo_areas;
  v_hoy date := public._inv_hoy_cr();
  v_fecha date := public._inv_conteo_fecha(public._inv_hoy_cr());
begin
  select * into a from public.inv_conteo_areas where location_id = p_local and area = p_area and activo;
  if not found then
    raise exception 'el área % no está habilitada para contar en este local', p_area using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'local', p_local, 'area', p_area, 'hoy', v_hoy, 'fecha_conteo', v_fecha,
    'abierta', v_fecha >= a.arranque and v_hoy <= v_fecha + 1,
    'empleados', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre) order by x.nombre, x.id)
                             from public._inv_conteo_empleados(p_local) x), '[]'::jsonb),
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
               'envio', (select jsonb_build_object('tipo', e.tipo, 'aprobado', e.aprobado_en is not null)
                           from public.inv_conteo_envios e
                          where e.lugar_id = lg.id and e.fecha_conteo = v_fecha and e.estado = 'vigente' and e.tipo <> 'prueba'),
               'productos', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden,
                                                     'banda_min', b.minimo, 'banda_max', b.maximo)
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                   left join lateral public._inv_banda(lg.id, p.id) b on true
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
       where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;

create or replace function public._inv_conteo_guardar(p_local text, p_areas text[], p_dispositivo uuid, p_perfil uuid, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_lugar public.inv_lugares;
  v_area public.inv_conteo_areas;
  v_tipo text := coalesce(p_envio->>'tipo', 'completo');
  v_emp uuid;
  v_enviado timestamptz;
  v_fecha date;
  v_prev uuid;
  v_faltan int;
  v_previo public.inv_conteo_envios;
  v_lin jsonb;
  v_cant numeric;
  v_prod uuid;
  b record;
begin
  begin
    v_id := (p_envio->>'id')::uuid;
    v_emp := (p_envio->>'empleado_id')::uuid;
    v_enviado := coalesce((p_envio->>'enviado_en')::timestamptz, now());
  exception when others then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end;
  if v_id is null or v_emp is null or jsonb_typeof(p_envio->'lineas') is distinct from 'array' then
    raise exception 'envío incompleto: falta id, empleado o líneas' using errcode = '22023';
  end if;
  if v_tipo not in ('completo', 'parcial', 'prueba') then
    raise exception 'tipo de envío desconocido: %', v_tipo using errcode = '22023';
  end if;

  -- reintento: el mismo id ya entró → se devuelve lo guardado, sin duplicar
  select * into v_previo from public.inv_conteo_envios where id = v_id;
  if found then
    if v_previo.location_id <> p_local or v_previo.lugar_id is distinct from (p_envio->>'lugar_id')::uuid then
      raise exception 'ese id de envío ya se usó para otro lugar' using errcode = '23505';
    end if;
    return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                              'fecha_conteo', v_previo.fecha_conteo);
  end if;

  select * into v_lugar from public.inv_lugares where id = (p_envio->>'lugar_id')::uuid for update;
  if not found or v_lugar.location_id <> p_local or v_lugar.baja_en is not null then
    raise exception 'el lugar no existe en este local' using errcode = '42501';
  end if;
  if not (v_lugar.area = any (p_areas)) then
    raise exception 'este aparato no está habilitado para el área %', v_lugar.area using errcode = '42501';
  end if;
  select * into v_area from public.inv_conteo_areas where location_id = p_local and area = v_lugar.area and activo;
  if not found then
    raise exception 'el área % no está habilitada para contar en este local', v_lugar.area using errcode = 'P0001';
  end if;
  if not exists (select 1 from public._inv_conteo_empleados(p_local) x where x.id = v_emp) then
    raise exception 'el nombre elegido no es un empleado activo de este local' using errcode = '42501';
  end if;

  if v_enviado > now() + interval '5 minutes' then v_enviado := now(); end if;
  v_fecha := public._inv_conteo_fecha((v_enviado at time zone 'America/Costa_Rica')::date);
  if public._inv_hoy_cr() > v_fecha + 1 then
    raise exception 'la fecha de conteo % ya cerró (se puede enviar hasta el día siguiente)', v_fecha using errcode = 'P0001';
  end if;
  if v_tipo <> 'prueba' and v_fecha < v_area.arranque then
    raise exception 'antes del arranque del área (%) no entra ningún conteo', v_area.arranque using errcode = 'P0001';
  end if;

  -- líneas: producto activo asignado a ESTE lugar, número legible; vacío no se manda (no es cero)
  for v_lin in select * from jsonb_array_elements(p_envio->'lineas') loop
    begin
      v_prod := (v_lin->>'producto_id')::uuid;
      v_cant := (v_lin->>'cantidad')::numeric;
    exception when others then
      raise exception 'una línea no se puede leer (producto o cantidad)' using errcode = '22023';
    end;
    if v_prod is null or v_cant is null then
      raise exception 'una línea viene vacía: vacío no es cero, no se manda' using errcode = '22023';
    end if;
    if not exists (select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                    where pl.lugar_id = v_lugar.id and pl.producto_id = v_prod and pl.activo and p.activo
                      and p.location_id = p_local) then
      raise exception 'un producto no está en este lugar: actualizá la lista y volvé a enviar' using errcode = '22023';
    end if;
  end loop;

  -- completo al que le faltan productos del lugar → se guarda como parcial (nada se pierde; un parcial no ancla)
  select count(*) into v_faltan
    from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = v_lugar.id and pl.activo and p.activo
     and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id);
  if v_tipo = 'completo' and v_faltan > 0 then v_tipo := 'parcial'; end if;

  if v_tipo <> 'prueba' then
    update public.inv_conteo_envios set estado = 'reemplazado', reemplazado_por = v_id
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
    returning id into v_prev;
  end if;

  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id,
                                        perfil_id, tipo, enviado_en)
  values (v_id, p_local, v_lugar.area, v_lugar.id, v_fecha, v_emp, p_dispositivo, p_perfil, v_tipo, v_enviado);

  for v_lin in select * from jsonb_array_elements(p_envio->'lineas') loop
    v_prod := (v_lin->>'producto_id')::uuid;
    v_cant := (v_lin->>'cantidad')::numeric;
    select * into b from public._inv_banda(v_lugar.id, v_prod);
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado,
                                          fuera_banda, fuera_confirmado)
    values (v_id, v_prod, v_cant, (v_lin->>'cerradas')::numeric, (v_lin->>'fraccion')::numeric,
            coalesce((v_lin->>'gramos_confirmado')::boolean, false),
            coalesce(b.minimo is not null and (v_cant < b.minimo or v_cant > b.maximo), false),
            coalesce((v_lin->>'fuera_confirmado')::boolean, false));
  end loop;

  return jsonb_build_object('id', v_id, 'repetido', false, 'tipo', v_tipo, 'estado', 'vigente', 'fecha_conteo', v_fecha,
                            'faltan', v_faltan, 'reemplazo_a', v_prev);
end $$;

create or replace function public.inv_conteo_aprobar(p_envio uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios;
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) then
    raise exception 'aprueba owner o manager del local' using errcode = '42501';
  end if;
  if e.perfil_id = auth.uid()
     or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid()) then
    raise exception 'quien contó no aprueba su propio conteo (I16)' using errcode = '42501';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se aprueba el último' using errcode = 'P0001'; end if;
  if e.tipo <> 'completo' then raise exception 'un conteo % no se aprueba (no ancla)', e.tipo using errcode = 'P0001'; end if;
  if e.aprobado_en is null then
    update public.inv_conteo_envios set aprobado_por = auth.uid(), aprobado_en = now() where id = p_envio;
  end if;
  return jsonb_build_object('id', p_envio, 'aprobado', true,
                            'aparato', (select jsonb_build_object('nombre', d.nombre, 'habilitado_por', d.habilitado_por,
                                                                  'habilitado_por_nombre', pr.full_name, 'habilitado_en', d.habilitado_en)
                                          from public.inv_dispositivos d left join public.profiles pr on pr.id = d.habilitado_por
                                         where d.id = e.dispositivo_id),
                            'area_anclada', exists (select 1 from public._inv_anclas(e.location_id, e.area, e.fecha_conteo) a
                                                     where a.fecha = e.fecha_conteo));
end $$;

create or replace function public.inv_conteo_revision(p_local text, p_area text, p_fecha date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso a los conteos de este local' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'lugar_id', e.lugar_id, 'lugar', lg.nombre, 'tipo', e.tipo, 'estado', e.estado,
             'enviado_en', e.enviado_en, 'recibido_en', e.recibido_en,
             'conto', (select x.nombre from public._inv_conteo_empleados(p_local) x where x.id = e.empleado_id),
             'empleado_id', e.empleado_id,
             'origen', case when e.dispositivo_id is not null then 'aparato' else 'sesion' end,
             'sesion', (select jsonb_build_object('id', pr.id, 'nombre', pr.full_name) from public.profiles pr where pr.id = e.perfil_id),
             'aparato', (select jsonb_build_object('nombre', d.nombre, 'habilitado_por', d.habilitado_por,
                                                   'habilitado_por_nombre', ph.full_name, 'habilitado_en', d.habilitado_en)
                           from public.inv_dispositivos d left join public.profiles ph on ph.id = d.habilitado_por
                          where d.id = e.dispositivo_id),
             'aprobado_por', (select jsonb_build_object('id', pa.id, 'nombre', pa.full_name) from public.profiles pa where pa.id = e.aprobado_por),
             'aprobado_en', e.aprobado_en,
             'lineas', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id),
             'fuera_banda', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda))
           order by lg.orden, lg.nombre, e.recibido_en)
      from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha), '[]'::jsonb);
end $$;

drop function if exists public._inv_conteo_a_confirmar(uuid,boolean);
drop function if exists public._inv_conteo_a_confirmar(uuid);   -- la de la 1.ª ronda (staging la tuvo)
drop function if exists public._inv_ve_vez_pasada(text,text);
drop function if exists public._inv_area_admite(text,text);

do $rb247b$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_conteo_lineas'
               and column_name = 'fuera_confirmado_por') then
    if exists (select 1 from public.inv_conteo_lineas where fuera_confirmado_por is not null or fuera_confirmado_en is not null) then
      raise notice '247 rollback: hay confirmaciones de la gerencia: las columnas fuera_confirmado_por/_en se conservan';
    else
      alter table public.inv_conteo_lineas drop column fuera_confirmado_por, drop column fuera_confirmado_en;
    end if;
  end if;
  if to_regprocedure('public.inv_lugar_catalogo(text,text)') is not null or to_regprocedure('public._inv_area_admite(text,text)') is not null
     or to_regprocedure('public.inv_conteo_vez_pasada(text,uuid,uuid,numeric)') is not null
     or to_regprocedure('public._inv_ve_vez_pasada(text,text)') is not null
     or to_regprocedure('public._inv_conteo_a_confirmar(uuid,boolean)') is not null then
    raise exception '247 rollback: quedó alguna función de la 247';
  end if;
end $rb247b$;
commit;
