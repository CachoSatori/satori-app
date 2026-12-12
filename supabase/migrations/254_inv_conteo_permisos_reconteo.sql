-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 254 · Inventario: quién cuenta, no pisar lo aprobado y «Pedir reconteo»                ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Pedido del coordinador (11-dic), antes del primer conteo real (lunes 14-dic a la apertura). Sale de la prueba E2E del
-- #513 (48/51: las tres fallas eran de permisos) y del hallazgo 3 del verificador del #513 (la 244 deja que un envío
-- nuevo reemplace uno ya aprobado). Tres cambios:
--   1. Quién cuenta con sesión, POR ÁREA (`_inv_puede_contar_area`, nueva): quien es de esa área por su rol (barra ←
--      barman, barback; cocina ← cocina: la misma regla que `_inv_ve_vez_pasada` de la 247), el jefe vigente del área, o
--      el owner o el manager del local (estos tres = `_inv_puede_configurar`). El contador NO cuenta (lee); el proveedor
--      tampoco. Antes (244) contaba todo rol activo menos proveedor, de cualquier área. `_inv_puede_contar(local)` pasa a
--      ser «cuenta alguna área de este local» (la usan `inv_conteo_vez_pasada` y `_inv_ve_vez_pasada` de la 247, que no
--      cambian). `inv_conteo_catalogo` pide el área; `inv_conteo_enviar` pasa solo las áreas que la sesión cuenta y frena
--      un lugar de otra área con su motivo. El aparato sin sesión sigue limitado a las áreas de su código (sin cambios).
--   2. No pisar lo aprobado: un envío nuevo (completo o parcial; no «prueba») para un lugar y fecha cuyo envío vigente
--      está APROBADO se rechaza (P0001, con el motivo) salvo que el encargado haya pedido reconteo. Se valida en
--      `_inv_conteo_guardar`, con el envío vigente bloqueado (`for update`; el lugar ya lo estaba).
--   3. «Pedir reconteo» (`inv_conteo_pedir_reconteo(envío, motivo)`, nueva): owner o manager del local, sobre el envío
--      vigente de la app (aprobado o no) de una fecha que sigue abierta (hasta el día siguiente: después no entraría el
--      conteo nuevo). Motivo obligatorio (3 a 200 letras). Marca el envío (`reconteo_motivo/_por/_en`): el aparato y la
--      sesión pueden mandar uno nuevo para ese lugar y fecha, que lo reemplaza («vale el último»). Mientras no llega el
--      nuevo, lo aprobado sigue anclando (el stock no salta); un envío con reconteo pedido y SIN aprobar ya no se
--      aprueba (se aprueba el nuevo). El catálogo para contar trae `reconteo` y su motivo por lugar; la revisión, quién lo
--      pidió, cuándo y por qué. Repetir el pedido no cambia el primero.
--
-- Reemplaza (guarda md5 sobre el cuerpo VIVO, sin espacios; leído en PROD en solo lectura el 11-dic con ledger 253,
-- igual al del repo y al de staging): _inv_puede_contar, inv_conteo_catalogo, inv_conteo_enviar (244),
-- _inv_conteo_guardar, _inv_conteo_catalogo, inv_conteo_aprobar (247) e inv_conteo_revision (249). Misma firma: los
-- permisos de ejecución quedan como estaban.
-- Esquema: tres columnas nuevas y vacías en inv_conteo_envios (reconteo_motivo, reconteo_por, reconteo_en) con un check
-- «las tres o ninguna». No toca datos (prod al 11-dic: 0 envíos, ninguna área habilitada), ni Caja (cash_movements, I5),
-- ni sagrados, ni inv_productos / inv_movimientos, ni las demás funciones. anon: nada nuevo. Sin pg_net.
-- Grok 421/422 (Caja, Baja) NO van acá: son de Caja y esta migración no la toca.
-- Vuelta atrás: scripts/sql/254_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/254_pruebas.sql (+ .py).

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda254$
declare o text; h text;
begin
  for o, h in select x.f, x.h from (values
      ('_inv_puede_contar',    'eaf34a360458762fcd2b8227231fa15a'),
      ('inv_conteo_catalogo',  '0403a87b836bb7bb547c0ae69af05c7b'),
      ('inv_conteo_enviar',    '7111e7a94bdad1f84b2b8d5e383b3712'),
      ('_inv_conteo_guardar',  'ab6f49c86004211b3a7991a25c7ab039'),
      ('_inv_conteo_catalogo', '97b73a2092acbbc2f7142eea1bec52b8'),
      ('inv_conteo_aprobar',   '6bdffdd0786c8028a294454ea6aee6ee'),
      ('inv_conteo_revision',  '0971c392e15275b0b666ac7567cf2a77')) x(f, h) loop
    if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = o) is distinct from h then
      raise exception '254: public.% no es la de la 244/247/249 (md5 distinto): se para sin tocar nada', o;
    end if;
  end loop;
  if to_regprocedure('public._inv_puede_configurar(text,text)') is null
     or to_regprocedure('public._inv_ve_vez_pasada(text,text)') is null
     or to_regprocedure('public.puede_ver_local_estricto(text)') is null then
    raise exception '254: faltan ayudantes de la 244/247: se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_puede_contar_area(text,text)') is not null
     or to_regprocedure('public.inv_conteo_pedir_reconteo(uuid,text)') is not null then
    raise exception '254: las funciones de la 254 ya existen: se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_conteo_envios'
               and column_name in ('reconteo_motivo', 'reconteo_por', 'reconteo_en')) then
    raise exception '254: inv_conteo_envios ya tiene las columnas de la 254: se para sin tocar nada';
  end if;
end $guarda254$;

-- ── 1. Esquema: la marca del reconteo (vacía al aplicar) ───────────────────────────────────────────────────────────
alter table public.inv_conteo_envios
  add column reconteo_motivo text,
  add column reconteo_por    uuid,
  add column reconteo_en     timestamptz,
  add constraint inv_conteo_envios_reconteo_ck check (
    (reconteo_motivo is null and reconteo_por is null and reconteo_en is null)
    or (reconteo_motivo is not null and reconteo_por is not null and reconteo_en is not null
        and length(btrim(reconteo_motivo)) between 3 and 200));

-- ── 2. Quién cuenta (con sesión), por área ─────────────────────────────────────────────────────────────────────────
-- owner, manager del local o jefe vigente del área (_inv_puede_configurar), o quien es del área por su rol en un local
-- suyo (barra ← barman, barback; cocina ← cocina). Nunca el contador (lee) ni el proveedor. Sesión inactiva: no.
create function public._inv_puede_contar_area(p_local text, p_area text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select public.get_my_role())::text not in ('contador', 'proveedor')
    and p_local is not null and p_area in ('barra', 'cocina')
    and public.puede_ver_local_estricto(p_local)
    and (public._inv_puede_configurar(p_local, p_area)
         or (p_area = 'barra' and (select public.get_my_role())::text in ('barman', 'barback'))
         or (p_area = 'cocina' and (select public.get_my_role())::text = 'cocina')), false)
$$;
revoke all on function public._inv_puede_contar_area(text,text) from public, anon, authenticated;

-- «Cuenta alguna área de este local» (la leen inv_conteo_vez_pasada y _inv_ve_vez_pasada de la 247, sin cambios).
create or replace function public._inv_puede_contar(p_local text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select public._inv_puede_contar_area(p_local, 'barra') or public._inv_puede_contar_area(p_local, 'cocina')
$$;

create or replace function public.inv_conteo_catalogo(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_puede_contar_area(p_local, p_area) then   -- 254: por área
    raise exception 'no contás % en este local: cuentan los de esa área, su jefe y la gerencia', coalesce(p_area, '?')
      using errcode = '42501';
  end if;
  return public._inv_conteo_catalogo(p_local, p_area);
end $$;

create or replace function public.inv_conteo_enviar(p_local text, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_areas text[]; v_area text;
begin
  -- 254: solo las áreas que la sesión cuenta (antes, Barra y Cocina para todos)
  select coalesce(array_agg(a order by a), array[]::text[]) into v_areas
    from unnest(array['barra', 'cocina']) a where public._inv_puede_contar_area(p_local, a);
  if cardinality(v_areas) = 0 then
    raise exception 'sin acceso al conteo de este local' using errcode = '42501';
  end if;
  begin
    select lg.area into v_area from public.inv_lugares lg where lg.id = (p_envio->>'lugar_id')::uuid and lg.location_id = p_local;
  exception when others then
    raise exception 'envío ilegible (lugar)' using errcode = '22023';
  end;
  if v_area is not null and not (v_area = any (v_areas)) then
    raise exception 'no contás % en este local: cuentan los de esa área, su jefe y la gerencia', v_area using errcode = '42501';
  end if;
  return public._inv_conteo_guardar(p_local, v_areas, null, auth.uid(), p_envio);
end $$;

-- ── 3. Catálogo para contar: cada lugar dice si tiene reconteo pedido y por qué (cuerpo de la 247 + «254») ────────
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
               'envio', (select jsonb_build_object('tipo', e.tipo, 'aprobado', e.aprobado_en is not null,
                                                   'reconteo', e.reconteo_en is not null, 'reconteo_motivo', e.reconteo_motivo) -- 254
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
-- ── 4. Guardar: lo aprobado no se pisa sin reconteo pedido (cuerpo de la 247 + el bloque «254») ───────────────────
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
  v_vig public.inv_conteo_envios;   -- 254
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

  -- 254: lo aprobado no se pisa. Solo un «Pedir reconteo» del encargado (owner o manager del local) lo deja reemplazar.
  if v_tipo <> 'prueba' then
    select * into v_vig from public.inv_conteo_envios
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
     for update;
    if found and v_vig.aprobado_en is not null and v_vig.reconteo_en is null then
      raise exception 'ese lugar ya tiene un conteo aprobado del %: no se vuelve a contar salvo que el encargado pida reconteo', v_fecha
        using errcode = 'P0001';
    end if;
  end if;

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
                            'faltan', v_faltan, 'reemplazo_a', v_prev, 'reconteo', coalesce(v_vig.reconteo_en is not null, false), 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela));
end $$;
-- ── 5. Aprobar: con reconteo pedido se aprueba el nuevo (cuerpo de la 247 + el bloque «254») ──────────────────────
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
  -- 254: con reconteo pedido se aprueba el conteo NUEVO, no el que se mandó a recontar
  if e.aprobado_en is null and e.reconteo_en is not null then
    raise exception 'se pidió reconteo de ese lugar: se aprueba el conteo nuevo' using errcode = 'P0001';
  end if;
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
-- ── 6. Revisión: quién pidió reconteo, cuándo y por qué (cuerpo de la 249 + «254») ─────────────────────────────────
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
             'reconteo', case when e.reconteo_en is not null then jsonb_build_object(            -- 254
                           'motivo', e.reconteo_motivo, 'en', e.reconteo_en,
                           'por', (select jsonb_build_object('id', pq.id, 'nombre', pq.full_name) from public.profiles pq where pq.id = e.reconteo_por)) end,
             'lineas', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id),
             'fuera_banda', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda),
             'a_confirmar', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda and not l.fuera_confirmado))
           order by lg.orden, lg.nombre, e.recibido_en)
      from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha
       and e.origen = 'app'), '[]'::jsonb);                     -- 249: los importados no se revisan ni se aprueban
end $$;
-- ── 7. «Pedir reconteo» (owner o manager del local) ────────────────────────────────────────────────────────────────
create function public.inv_conteo_pedir_reconteo(p_envio uuid, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) then
    raise exception 'pide reconteo el owner o el manager del local' using errcode = '42501';
  end if;
  if e.origen <> 'app' or e.tipo = 'prueba' then
    raise exception 'ese conteo no se recuenta (es de la planilla o de prueba)' using errcode = 'P0001';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se pide reconteo del último' using errcode = 'P0001'; end if;
  if public._inv_hoy_cr() > e.fecha_conteo + 1 then
    raise exception 'la fecha de conteo % ya cerró: el reconteo no podría entrar', e.fecha_conteo using errcode = 'P0001';
  end if;
  if length(v_motivo) < 3 or length(v_motivo) > 200 then
    raise exception 'escribí el motivo del reconteo (de 3 a 200 letras)' using errcode = '22023';
  end if;
  if e.reconteo_en is not null then    -- repetido: queda el primero
    return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', true, 'motivo', e.reconteo_motivo,
                              'aprobado', e.aprobado_en is not null);
  end if;
  update public.inv_conteo_envios set reconteo_motivo = v_motivo, reconteo_por = auth.uid(), reconteo_en = now()
   where id = p_envio;
  return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', false, 'motivo', v_motivo, 'aprobado', e.aprobado_en is not null);
end $$;
revoke all on function public.inv_conteo_pedir_reconteo(uuid,text) from public, anon;
grant execute on function public.inv_conteo_pedir_reconteo(uuid,text) to authenticated;
