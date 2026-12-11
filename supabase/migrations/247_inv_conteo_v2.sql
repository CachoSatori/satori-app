-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 247 · Inventario: conteo v2 — el jefe suma productos, área del producto, banda en el   ║
-- ║       servidor                                                                         ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Sobre las funciones de la 244 (conteo físico C1). Tres cambios:
--   1. El jefe de área suma productos nuevos a sus lugares (decisión del dueño, 10-dic). Función nueva
--      `inv_lugar_catalogo(local, área)` con el MISMO permiso que `_inv_puede_configurar` (owner, manager del local,
--      jefe vigente de esa área y ese local). Devuelve SOLO los productos activos del local que admite el área: id,
--      nombre, unidad, área y en qué lugar están hoy. Nada de costo, proveedor ni stock. `inv_lugar_productos` ya deja
--      al jefe asignar.
--   2. Control del área del producto (preexistente de la 244): `inv_lugar_productos` rechaza un producto cuya
--      `inv_productos.area` choca con el área del lugar. Mapeo: lugar de barra ← producto barra; lugar de cocina ←
--      producto cocina o sushi; producto general → cualquier lugar. (salon: ningún lugar de conteo.)
--   3. El aparato ya no recibe la banda (preexistente de la 244: con ÷3 y ×3 se deducía «la vez pasada").
--      `_inv_conteo_catalogo` deja de mandar banda_min / banda_max. «Muy distinto» lo decide el servidor:
--        · con señal: el aparato consulta `inv_aparato_vez_pasada` (sin cambios) al confirmar cada valor; con sesión,
--          la nueva `inv_conteo_vez_pasada` (mismo contrato; solo de un área que la sesión puede contar o configurar:
--          `_inv_ve_vez_pasada`, ronda 2 del verificador);
--        · sin señal: el envío se guarda igual (nada se pierde) y la respuesta trae `a_confirmar` (las líneas fuera de
--          banda sin confirmar, con la vez pasada de cada una; con sesión, la vez pasada solo si `_inv_ve_vez_pasada`
--          lo deja: si no, viaja vacía). El aparato pide la confirmación y reenvía con el MISMO
--          id: el reintento del mismo origen (mismo aparato o misma sesión) marca confirmadas esas líneas si la
--          cantidad es la misma. Una corrección es un conteo nuevo (id nuevo; «vale el último»).
--        · Un fuera de banda sin confirmar NO ancla: `inv_conteo_aprobar` no aprueba un envío con líneas a confirmar.
--          Queda «a confirmar» para el encargado (`inv_conteo_revision` lo cuenta) y él puede confirmarlas con
--          `inv_conteo_confirmar_fuera` (owner o manager del local que no contó: I16), con rastro de quién y cuándo.
--
-- Reemplaza (R13: guarda de md5 sobre el cuerpo VIVO, sin espacios; leído en PROD en solo lectura el 10-dic con ledger
-- 246, igual al del repo y al de staging): inv_lugar_productos, _inv_conteo_catalogo, _inv_conteo_guardar,
-- inv_conteo_aprobar e inv_conteo_revision (244). Misma firma: los permisos de ejecución quedan como estaban.
-- Esquema: dos columnas nuevas y vacías en inv_conteo_lineas (fuera_confirmado_por, fuera_confirmado_en: quién
-- confirmó desde la gerencia). No toca datos (ninguna fila cambia al aplicar), ni Caja (cash_movements, I5), ni
-- sagrados, ni inv_productos / inv_movimientos, ni las otras funciones de la 244. anon: nada nuevo.
-- Prod al 10-dic: 0 lugares, 0 asignaciones y 0 envíos: no hay asignaciones que ya choquen (cambio 2).
-- Vuelta atrás: scripts/sql/247_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/247_pruebas.sql (+ .py).

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda247$
declare o text; h text;
begin
  for o, h in select x.f, x.h from (values
      ('inv_lugar_productos',  '08e86fdd0d90cd06789417c64e8bc71c'),
      ('_inv_conteo_catalogo', '733840686f8250740b01d402274c6e6a'),
      ('_inv_conteo_guardar',  'e35dc313d83afd10b81cee70da336d76'),
      ('inv_conteo_aprobar',   '806c6b87140eaefeb377595beb2a2d23'),
      ('inv_conteo_revision',  'd4dd7f523853b4c9d170c2ea36a2e607')) x(f, h) loop
    if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = o) is distinct from h then
      raise exception '247: public.% no es la de la 244 (md5 distinto): se para sin tocar nada', o;
    end if;
  end loop;
  if to_regprocedure('public._inv_puede_configurar(text,text)') is null or to_regprocedure('public._inv_banda(uuid,uuid)') is null
     or to_regprocedure('public._inv_puede_contar(text)') is null then
    raise exception '247: faltan ayudantes de la 244: se para sin tocar nada';
  end if;
  if to_regprocedure('public.inv_lugar_catalogo(text,text)') is not null
     or to_regprocedure('public.inv_conteo_vez_pasada(text,uuid,uuid,numeric)') is not null
     or to_regprocedure('public.inv_conteo_confirmar_fuera(uuid,uuid[])') is not null
     or to_regprocedure('public._inv_area_admite(text,text)') is not null
     or to_regprocedure('public._inv_ve_vez_pasada(text,text)') is not null then
    raise exception '247: las funciones de la 247 ya existen: se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_conteo_lineas'
               and column_name in ('fuera_confirmado_por', 'fuera_confirmado_en')) then
    raise exception '247: inv_conteo_lineas ya tiene las columnas de la 247: se para sin tocar nada';
  end if;
end $guarda247$;

-- ── 1. Rastro de la confirmación de la gerencia (vacías al aplicar) ─────────────────────────────────────────────────
alter table public.inv_conteo_lineas add column fuera_confirmado_por uuid, add column fuera_confirmado_en timestamptz;

-- ── 2. Ayudantes internos (sin EXECUTE para nadie) ─────────────────────────────────────────────────────────────────
-- ¿El área del lugar admite un producto de esta área? barra ← barra; cocina ← cocina, sushi; general → cualquiera.
create function public._inv_area_admite(p_area_lugar text, p_area_producto text)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p_area_producto = 'general'
                  or (p_area_lugar = 'barra' and p_area_producto = 'barra')
                  or (p_area_lugar = 'cocina' and p_area_producto in ('cocina', 'sushi')), false)
$$;

-- ¿Quien tiene la sesión ve «la vez pasada» de esta área? Quien la configura (owner, manager del local, jefe vigente
-- del área: _inv_puede_configurar) o quien la cuenta por su rol en un local suyo: barra ← barman, barback; cocina ←
-- cocina. El resto (cajero, salonero, runner, contador) puede contar igual, pero sin ver el número de la vez pasada.
create function public._inv_ve_vez_pasada(p_local text, p_area text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public._inv_puede_configurar(p_local, p_area)
                  or (public._inv_puede_contar(p_local)
                      and ((p_area = 'barra' and (select public.get_my_role())::text in ('barman', 'barback'))
                           or (p_area = 'cocina' and (select public.get_my_role())::text = 'cocina'))), false)
$$;

-- Líneas de un envío fuera de banda y sin confirmar, con «la vez pasada» de cada una (solo de esas: igual que
-- inv_aparato_vez_pasada, que revela la vez pasada únicamente cuando el valor cae fuera). p_revela = false: la fecha y
-- la vez pasada viajan vacías (sesión que no ve esa área).
create function public._inv_conteo_a_confirmar(p_envio uuid, p_revela boolean)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('producto_id', l.producto_id, 'cantidad', l.cantidad,
                                               'fecha', case when p_revela then b.fecha end,
                                               'vez_pasada', case when p_revela then b.cantidad end) order by l.producto_id), '[]'::jsonb)
    from public.inv_conteo_lineas l join public.inv_conteo_envios e on e.id = l.envio_id
    left join lateral public._inv_banda(e.lugar_id, l.producto_id) b on true
   where l.envio_id = p_envio and l.fuera_banda and not l.fuera_confirmado
$$;

revoke all on function public._inv_area_admite(text,text) from public, anon, authenticated;
revoke all on function public._inv_conteo_a_confirmar(uuid,boolean) from public, anon, authenticated;
revoke all on function public._inv_ve_vez_pasada(text,text) from public, anon, authenticated;

-- ── 3. Cambio 1: catálogo para armar los lugares (jefe del área, owner, manager del local) ─────────────────────────
-- SOLO id, nombre, unidad, área y en qué lugares activos está hoy. Ni costo, ni proveedor, ni stock.
create function public.inv_lugar_catalogo(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_area is null or p_area not in ('barra', 'cocina') then
    raise exception 'área desconocida' using errcode = '22023';
  end if;
  if not public._inv_puede_configurar(p_local, p_area) then
    raise exception 'no podés configurar los lugares de % en este local', p_area using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'area', p.area,
             'lugares', coalesce((select jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre, 'area', lg.area)
                                                   order by lg.area, lg.orden, lg.nombre, lg.id)
                                    from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                                   where pl.producto_id = p.id and pl.activo and lg.baja_en is null
                                     and lg.location_id = p_local), '[]'::jsonb))
           order by p.nombre, p.id)
      from public.inv_productos p
     where p.location_id = p_local and p.activo and public._inv_area_admite(p_area, p.area)), '[]'::jsonb);
end $$;

-- ── 4. Cambio 2: inv_lugar_productos rechaza un producto de otra área (cuerpo de la 244 + el bloque «247») ────────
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

-- ── 5. Cambio 3a: el catálogo para contar SIN banda (nombre, unidad y orden; ni stock, ni costo, ni proveedor) ─────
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
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden)
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
       where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;

-- ── 6. Cambio 3b: guardar responde «a_confirmar»; el reintento del mismo origen confirma (cuerpo de la 244 + «247») ─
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
  v_revela boolean;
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
  select * into v_previo from public.inv_conteo_envios where id = v_id for update;
  if found then
    if v_previo.location_id <> p_local or v_previo.lugar_id is distinct from (p_envio->>'lugar_id')::uuid then
      raise exception 'ese id de envío ya se usó para otro lugar' using errcode = '23505';
    end if;
    -- 247: el mismo origen (mismo aparato o misma sesión) confirma «Sí, son N» de las líneas fuera de banda, si N es el
    -- mismo que quedó guardado. Otro origen solo ve «repetido».
    if v_previo.dispositivo_id is not distinct from p_dispositivo and v_previo.perfil_id is not distinct from p_perfil then
      v_revela := p_dispositivo is not null or public._inv_ve_vez_pasada(p_local, v_previo.area);
      begin
        update public.inv_conteo_lineas l set fuera_confirmado = true
          from jsonb_array_elements(p_envio->'lineas') x
         where l.envio_id = v_id and l.fuera_banda and not l.fuera_confirmado
           and l.producto_id::text = lower(x->>'producto_id')
           and coalesce((x->>'fuera_confirmado')::boolean, false)
           and l.cantidad = (x->>'cantidad')::numeric;
      exception when invalid_text_representation or numeric_value_out_of_range then
        raise exception 'una línea no se puede leer (producto o cantidad)' using errcode = '22023';
      end;
      return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                                'fecha_conteo', v_previo.fecha_conteo, 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela));
    end if;
    return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                              'fecha_conteo', v_previo.fecha_conteo, 'a_confirmar', '[]'::jsonb);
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
  -- 247: el aparato ya está limitado a sus áreas; con sesión, la vez pasada solo de un área que ve (_inv_ve_vez_pasada)
  v_revela := p_dispositivo is not null or public._inv_ve_vez_pasada(p_local, v_lugar.area);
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
                            'faltan', v_faltan, 'reemplazo_a', v_prev, 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela));
end $$;

-- ── 7. Cambio 3c: «la vez pasada» con sesión (mismo contrato que inv_aparato_vez_pasada), solo de un área que la ─────
--       sesión cuenta o configura (_inv_ve_vez_pasada): un barman sin marca no lee la cámara de cocina
create function public.inv_conteo_vez_pasada(p_local text, p_lugar uuid, p_producto uuid, p_valor numeric)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare lg public.inv_lugares; b record;
begin
  if not public._inv_puede_contar(p_local) then
    raise exception 'sin acceso al conteo de este local' using errcode = '42501';
  end if;
  select * into lg from public.inv_lugares where id = p_lugar;
  if not found or lg.location_id <> p_local then
    raise exception 'el lugar no es de este local' using errcode = '42501';
  end if;
  if not public._inv_ve_vez_pasada(p_local, lg.area) then
    raise exception 'no ves la vez pasada de % en este local', lg.area using errcode = '42501';
  end if;
  select * into b from public._inv_banda(p_lugar, p_producto);
  if b.minimo is null or p_valor is null or (p_valor >= b.minimo and p_valor <= b.maximo) then
    return jsonb_build_object('fuera', false);
  end if;
  return jsonb_build_object('fuera', true, 'fecha', b.fecha, 'cantidad', b.cantidad);
end $$;

-- ── 8. Cambio 3d: un fuera de banda sin confirmar no ancla (cuerpo de la 244 + el bloque «247») ────────────────────
create or replace function public.inv_conteo_aprobar(p_envio uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_n int;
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
  -- 247: un número muy distinto a la vez pasada sin confirmar no ancla
  select count(*) into v_n from public.inv_conteo_lineas l where l.envio_id = p_envio and l.fuera_banda and not l.fuera_confirmado;
  if e.aprobado_en is null and v_n > 0 then
    raise exception 'hay % número(s) muy distintos a la vez pasada sin confirmar: confirmalos o que se vuelva a contar', v_n
      using errcode = 'P0001';
  end if;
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

-- ── 9. Cambio 3e: el encargado confirma «a confirmar» (owner o manager del local que NO contó, I16) ───────────────
create function public.inv_conteo_confirmar_fuera(p_envio uuid, p_productos uuid[])
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_n int;
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) then
    raise exception 'confirma owner o manager del local' using errcode = '42501';
  end if;
  if e.perfil_id = auth.uid()
     or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid()) then
    raise exception 'quien contó no confirma su propio conteo (I16)' using errcode = '42501';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se revisa el último' using errcode = 'P0001'; end if;
  update public.inv_conteo_lineas set fuera_confirmado = true, fuera_confirmado_por = auth.uid(), fuera_confirmado_en = now()
   where envio_id = p_envio and fuera_banda and not fuera_confirmado and producto_id = any (coalesce(p_productos, array[]::uuid[]));
  get diagnostics v_n = row_count;
  return jsonb_build_object('id', p_envio, 'confirmadas', v_n, 'a_confirmar', public._inv_conteo_a_confirmar(p_envio, true));
end $$;

-- ── 10. Revisión (gerencia): suma «a_confirmar» (cuerpo de la 244 + la línea «247») ─────────────────────────────────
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
             'fuera_banda', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda),
             'a_confirmar', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda and not l.fuera_confirmado))
           order by lg.orden, lg.nombre, e.recibido_en)
      from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha), '[]'::jsonb);
end $$;

-- ── 11. Permisos de ejecución de lo nuevo (lo reemplazado conserva los suyos) ───────────────────────────────────────
do $acl247$
declare f text;
begin
  foreach f in array array['public.inv_lugar_catalogo(text,text)', 'public.inv_conteo_vez_pasada(text,uuid,uuid,numeric)',
                           'public.inv_conteo_confirmar_fuera(uuid,uuid[])'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $acl247$;
