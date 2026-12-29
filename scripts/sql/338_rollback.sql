-- 338 · Vuelta atrás: guardar, anclas, cierre y la cuenta del reconteo vuelven a los cuerpos de la 302, la 249, la 307 y la 323. No hay datos que
-- devolver: las frecuencias quedan guardadas (332) y stock y consumo las siguen usando (337), pero un conteo sin los mensuales vuelve a quedar a medias.
-- Un área que ancló sin contar un lugar donde no tocaba nada deja de anclar en esa fecha hasta que se cuente. Los cierres guardados no cambian.
-- Va ANTES que la vuelta atrás de la 337 y la de la 323. Con la 338 en el ledger de prod va como migración nueva (regla 10).
begin;
do $guarda338r$
begin
  if to_regprocedure('public._inv_lugar_no_tocan(text,uuid,date)') is null or to_regprocedure('public._inv_lugar_no_toca(text,uuid[],date[])') is null
     or to_regprocedure('public._inv_envios_incompletos(text,uuid[])') is null then
    raise exception '338 rollback: la 338 no está: se para sin tocar nada';
  end if;
end $guarda338r$;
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
  v_pedido text;                    -- 267: el tipo que pidió la pantalla
  v_prev_tipo text;                 -- 267
  v_fusion int := 0;                -- 267: líneas que se conservaron del vigente
  v_prev_rec timestamptz;           -- 267: recibido_en (reloj del servidor) del vigente que se reemplaza
  v_viejas int := 0;                -- 267: líneas que llegaron más viejas que la vigente y no pisaron
  v_reloj timestamptz;              -- 267: reloj del aparato en el momento de mandar (lo pone la pantalla en cada intento)
  v_hora timestamptz;               -- 267: hora del dato en el reloj del SERVIDOR (nunca la del aparato)
  v_no uuid[] := '{}';              -- 302: «No está en este lugar» que trae este envío
  v_otro boolean;                   -- 302: la respuesta que se cambia la dio otra persona u otro aparato
  v_cambiadas jsonb := '[]';        -- 302: número de otro ↔ «no está» (nunca callado: la pantalla avisa)
  v_cambia boolean;                 -- 302
  v_completa boolean;               -- 302 · ronda 3: con este envío el lugar queda sin faltantes
  v_descartadas jsonb := '[]';      -- 267: las líneas que no pisaron (producto y nombre), para avisar en la pantalla
begin
  begin
    v_id := (p_envio->>'id')::uuid;
    v_emp := (p_envio->>'empleado_id')::uuid;
    v_enviado := coalesce((p_envio->>'enviado_en')::timestamptz, now());
    v_reloj := (p_envio->>'reloj_aparato')::timestamptz;
  exception when others then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end;
  if v_id is null or v_emp is null or jsonb_typeof(p_envio->'lineas') is distinct from 'array' then
    raise exception 'envío incompleto: falta id, empleado o líneas' using errcode = '22023';
  end if;
  if v_tipo not in ('completo', 'parcial', 'prueba') then
    raise exception 'tipo de envío desconocido: %', v_tipo using errcode = '22023';
  end if;

  -- 302: respuestas «No está en este lugar» (ids). No son líneas: nunca viajan como cantidad 0.
  begin
    if jsonb_typeof(coalesce(p_envio->'no_esta', '[]'::jsonb)) <> 'array' then raise exception 'no_esta'; end if;
    select coalesce(array_agg(distinct x::uuid), '{}') into v_no from jsonb_array_elements_text(coalesce(p_envio->'no_esta', '[]'::jsonb)) x;
  exception when others then
    raise exception 'una respuesta «no está» no se puede leer' using errcode = '22023';
  end;
  if exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where lower(x->>'producto_id') = any (v_no::text[])) then
    raise exception 'un producto viene con número y como «no está»: elegí una sola' using errcode = '22023';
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
                                'fecha_conteo', v_previo.fecha_conteo, 'cambiadas', coalesce(v_previo.cambiadas, '[]'::jsonb), 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela),
                                'descartadas', coalesce(v_previo.descartadas, '[]'::jsonb));   -- 271
    end if;
    return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                              'fecha_conteo', v_previo.fecha_conteo, 'cambiadas', coalesce(v_previo.cambiadas, '[]'::jsonb), 'a_confirmar', '[]'::jsonb,
                              'descartadas', coalesce(v_previo.descartadas, '[]'::jsonb));   -- 271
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

  -- 267: la hora del dato NO sale del reloj del aparato (una tablet adelantada o atrasada descartaba correcciones de
  -- otro). Es la hora del servidor al recibir menos lo que el dato esperó en el aparato (cola sin señal), medido con el
  -- MISMO reloj del aparato: reloj_aparato (al mandar) − enviado_en (al guardar). El desfase del aparato se cancela.
  -- Sin reloj_aparato (pantalla vieja en caché): enviado_en, nunca más adelante que el servidor.
  -- 271: un reloj absurdo (año 290000, infinito o más de un año de espera) es un envío ilegible, no un error de rango
  begin
    v_hora := case when p_envio->>'enviado_en' is null then now()
                   when v_reloj is null then least(v_enviado, now())
                   else now() - greatest(v_reloj - v_enviado, interval '0') end;
  exception when datetime_field_overflow or interval_field_overflow then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end;
  if v_hora is null or not isfinite(v_hora) or v_hora < now() - interval '366 days' then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end if;
  if v_enviado > now() + interval '5 minutes' then v_enviado := now(); end if;
  v_fecha := public._inv_conteo_fecha((v_hora at time zone 'America/Costa_Rica')::date);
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

  -- 302: solo cuentan los productos que siguen en el lugar (si ya no están, no hay nada que responder)
  select coalesce(array_agg(x), '{}') into v_no from unnest(v_no) x
   where exists (select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = v_lugar.id and pl.producto_id = x and pl.activo and p.activo);

  -- completo al que le faltan productos del lugar → se guarda como parcial (nada se pierde; un parcial no ancla)
  select count(*) into v_faltan
    from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = v_lugar.id and pl.activo and p.activo
     and not (pl.producto_id = any (v_no))   -- 302
     and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id);
  v_pedido := v_tipo;
  if v_tipo = 'completo' and v_faltan > 0 then v_tipo := 'parcial'; end if;

  -- 301: un aprobado A MEDIAS no cierra el lugar: se puede seguir contando. El envío nuevo lo reemplaza, conserva lo
  -- contado (fusión de la 267) y entra SIN aprobar (aprobado_* no se copia).
  -- 254: lo aprobado no se pisa. Solo un «Pedir reconteo» del encargado (owner o manager del local) lo deja reemplazar.
  if v_tipo <> 'prueba' then
    select * into v_vig from public.inv_conteo_envios
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
     for update;
    if found and v_vig.aprobado_en is not null and v_vig.tipo <> 'parcial' and v_vig.reconteo_en is null then
      raise exception 'ese lugar ya tiene un conteo aprobado del %: no se vuelve a contar salvo que el encargado pida reconteo', v_fecha
        using errcode = 'P0001';
    end if;
    -- 256: el reconteo de un APROBADO tiene que ser completo. Un parcial no ancla: si reemplazara al aprobado, el lugar
    -- quedaría sin ancla hasta que llegue un completo. El aprobado sigue valiendo hasta que llegue el completo.
    if found and v_vig.aprobado_en is not null and v_vig.tipo <> 'parcial' and v_vig.reconteo_en is not null and v_tipo = 'parcial' then
      raise exception 'el reconteo de un lugar ya aprobado se manda completo (todos los productos, con «Enviar»): hasta entonces sigue valiendo el aprobado'
        using errcode = 'P0001';
    end if;
  end if;

  -- 302: sobre un lugar aprobado A MEDIAS, un envío que no cambia ningún número ni respuesta («Terminar conteo» sin contar nada
  -- nuevo, o algo viejo que llega tarde) no lo reemplaza: la aprobación sigue. Con reconteo pedido sí entra (es la confirmación).
  if v_tipo <> 'prueba' and v_vig.id is not null and v_vig.tipo = 'parcial' and v_vig.aprobado_en is not null and v_vig.reconteo_en is null then
    select coalesce(jsonb_agg(jsonb_build_object('producto_id', r.producto_id, 'nombre', p.nombre)) filter (where not r.igual and r.vieja), '[]'),
           coalesce(bool_or(not r.igual and not r.vieja), false)
      into v_descartadas, v_cambia
      from (select y.producto_id,
                   coalesce(case when y.cantidad is null then coalesce(x.estado in ('propuesto', 'sacado'), false)
                        else l.cantidad = y.cantidad and l.cerradas is not distinct from y.cerradas and l.fraccion is not distinct from y.fraccion end, false) as igual,
                   coalesce(coalesce(l.contado_en, v_vig.recibido_en) > v_hora and l.producto_id is not null
                            or x.estado = 'propuesto' and x.contado_en > v_hora, false) as vieja
              from (select (z->>'producto_id')::uuid as producto_id, (z->>'cantidad')::numeric as cantidad, (z->>'cerradas')::numeric as cerradas,
                           (z->>'fraccion')::numeric as fraccion from jsonb_array_elements(p_envio->'lineas') z
                    union all select z, null, null, null from unnest(v_no) z) y
              left join public.inv_conteo_lineas l on l.envio_id = v_vig.id and l.producto_id = y.producto_id
              left join public.inv_conteo_no_esta x on x.envio_id = v_vig.id and x.producto_id = y.producto_id) r
      join public.inv_productos p on p.id = r.producto_id;
    -- ronda 3: pero si con este envío el lugar ya no tiene faltantes y se pidió completo («Sí, terminé» después de contar
    -- todo con «Guardar y seguir», o el jefe sacó el único que faltaba), entra como en la 301: reemplaza y queda completo.
    v_completa := v_pedido = 'completo' and not exists (
      select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
       where pl.lugar_id = v_lugar.id and pl.activo and p.activo
         and not (pl.producto_id = any (v_no))
         and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id)
         and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_vig.id and l.producto_id = pl.producto_id)
         and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_vig.id and x.producto_id = pl.producto_id and x.estado = 'propuesto'));
    if not v_cambia and not v_completa then
      -- ronda 3: recontar el MISMO número renueva su hora: un envío atrasado de otra tablet no lo pisa
      update public.inv_conteo_lineas l set contado_en = v_hora
        from jsonb_array_elements(p_envio->'lineas') z
       where l.envio_id = v_vig.id and l.producto_id = (z->>'producto_id')::uuid and l.cantidad = (z->>'cantidad')::numeric
         and l.cerradas is not distinct from (z->>'cerradas')::numeric and l.fraccion is not distinct from (z->>'fraccion')::numeric
         and coalesce(l.contado_en, v_vig.recibido_en) < v_hora;
      return jsonb_build_object('id', v_id, 'repetido', false, 'sin_cambios', true, 'tipo', v_vig.tipo, 'estado', 'vigente', 'fecha_conteo', v_fecha,
                                'faltan', v_faltan, 'reemplazo_a', null, 'fusionadas', 0, 'viejas', jsonb_array_length(v_descartadas),
                                'descartadas', v_descartadas, 'cambiadas', '[]'::jsonb, 'reconteo', false, 'a_confirmar', '[]'::jsonb);
    end if;
    v_descartadas := '[]';
  end if;

  if v_tipo <> 'prueba' then
    update public.inv_conteo_envios set estado = 'reemplazado', reemplazado_por = v_id
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
    returning id, tipo, recibido_en into v_prev, v_prev_tipo, v_prev_rec;
  end if;

  -- 267: un parcial NO borra lo ya contado. Si reemplaza a un vigente del mismo lugar y día, lo tecleado ahora pisa solo
  -- esos productos y los demás se conservan (copiados del vigente, si siguen activos en el lugar). Lo aprobado completo nunca
  -- llega acá (254/256 lo rechazan arriba). Si con lo conservado no falta ninguno y se pidió «Enviar» o lo de antes ya
  -- era completo, queda completo; si no, sigue parcial.
  if v_tipo = 'parcial' and v_prev is not null then
    select count(*) into v_faltan
      from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
     where pl.lugar_id = v_lugar.id and pl.activo and p.activo
       and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id)
       and not (pl.producto_id = any (v_no))   -- 302
       and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_prev and x.producto_id = pl.producto_id and x.estado = 'propuesto')
       and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = pl.producto_id);
    -- ronda 3: también si el encargado pidió reconteo (un reconteo de un lugar a medias que ya tiene todo, no queda a medias)
    if v_faltan = 0 and (v_pedido = 'completo' or v_prev_tipo = 'completo' or v_vig.reconteo_en is not null) then v_tipo := 'completo'; end if;
  end if;

  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id,
                                        perfil_id, tipo, enviado_en)
  values (v_id, p_local, v_lugar.area, v_lugar.id, v_fecha, v_emp, p_dispositivo, p_perfil, v_tipo, v_enviado);

  for v_lin in select * from jsonb_array_elements(p_envio->'lineas') loop
    v_prod := (v_lin->>'producto_id')::uuid;
    v_cant := (v_lin->>'cantidad')::numeric;
    -- 267: si la línea vigente de este producto es MÁS NUEVA que este dato (llegó tarde), no se pisa: se copia abajo y se
    -- devuelve en «descartadas» (la pantalla avisa: nada se descarta en silencio)
    if v_prev is not null and exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = v_prod
                                         and coalesce(l.contado_en, v_prev_rec) > v_hora
                                      union all   -- 302: un «no está» más nuevo tampoco se pisa
                                      select 1 from public.inv_conteo_no_esta x where x.envio_id = v_prev and x.producto_id = v_prod
                                         and x.estado = 'propuesto' and x.contado_en > v_hora) then
      v_viejas := v_viejas + 1;
      v_descartadas := v_descartadas || jsonb_build_object('producto_id', v_prod,
                         'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
      continue;
    end if;
    select * into b from public._inv_banda(v_lugar.id, v_prod);
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado,
                                          fuera_banda, fuera_confirmado, contado_en)
    values (v_id, v_prod, v_cant, (v_lin->>'cerradas')::numeric, (v_lin->>'fraccion')::numeric,
            coalesce((v_lin->>'gramos_confirmado')::boolean, false),
            coalesce(b.minimo is not null and (v_cant < b.minimo or v_cant > b.maximo), false),
            coalesce((v_lin->>'fuera_confirmado')::boolean, false), v_hora);
    if exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_prev and x.producto_id = v_prod and x.estado = 'propuesto'   -- 302
                  and (x.dispositivo_id, x.perfil_id, x.empleado_id) is distinct from (p_dispositivo, p_perfil, v_emp)) then
      v_cambiadas := v_cambiadas || jsonb_build_object('producto_id', v_prod, 'antes', null, 'ahora', v_cant,
                       'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
    end if;
  end loop;

  -- 302: «No está en este lugar». Misma regla de hora que un número: más viejo que lo vigente no pisa (vuelve en
  -- «descartadas»). Si reemplaza un número, queda anotado cuál era (`antes`) para quien aprueba.
  foreach v_prod in array v_no loop
    if exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = v_prod and coalesce(l.contado_en, v_prev_rec) > v_hora) then
      v_viejas := v_viejas + 1;
      v_descartadas := v_descartadas || jsonb_build_object('producto_id', v_prod,
                         'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
      continue;
    end if;
    select l.cantidad into v_cant from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = v_prod;
    if found then
      -- quién puso ese número: hacia atrás por los envíos reemplazados mientras la línea sea la misma (la fusión la copia)
      with recursive o as (
        select e.id, e.dispositivo_id, e.perfil_id, e.empleado_id, 1 as n, l.cantidad, coalesce(l.contado_en, e.recibido_en) as en
          from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id and l.producto_id = v_prod where e.id = v_prev
        union all
        select e.id, e.dispositivo_id, e.perfil_id, e.empleado_id, o.n + 1, l.cantidad, o.en
          from o join public.inv_conteo_envios e on e.reemplazado_por = o.id
          join public.inv_conteo_lineas l on l.envio_id = e.id and l.producto_id = v_prod and l.cantidad = o.cantidad
                                         and coalesce(l.contado_en, e.recibido_en) = o.en
         where o.n < 200)
      select (o.dispositivo_id, o.perfil_id, o.empleado_id) is distinct from (p_dispositivo, p_perfil, v_emp) into v_otro from o order by o.n desc limit 1;
    else v_otro := false; end if;
    if v_otro then
      v_cambiadas := v_cambiadas || jsonb_build_object('producto_id', v_prod, 'antes', v_cant, 'ahora', null,
                       'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
    end if;
    insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id, dispositivo_id, perfil_id, antes)
    values (v_id, v_prod, v_hora, v_emp, p_dispositivo, p_perfil,
            coalesce(v_cant, (select x.antes from public.inv_conteo_no_esta x where x.envio_id = v_prev and x.producto_id = v_prod and x.estado = 'propuesto')));
  end loop;

  -- 271: las que no pisaron quedan anotadas en el envío, para devolverlas también en un reintento con el mismo id
  if v_viejas > 0 then
    update public.inv_conteo_envios set descartadas = v_descartadas where id = v_id;
  end if;
  if v_cambiadas <> '[]'::jsonb then
    update public.inv_conteo_envios set cambiadas = v_cambiadas where id = v_id;   -- 302
  end if;

  -- 267: lo que el vigente ya tenía y no vino ahora, se conserva tal cual (con su banda y su confirmación)
  if v_prev is not null and v_tipo <> 'prueba' then
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado,
                                          fuera_banda, fuera_confirmado, contado_en)
    select v_id, l.producto_id, l.cantidad, l.cerradas, l.fraccion, l.gramos_confirmado, l.fuera_banda, l.fuera_confirmado,
           coalesce(l.contado_en, v_prev_rec)
      from public.inv_conteo_lineas l
      join public.inv_producto_lugar pl on pl.lugar_id = v_lugar.id and pl.producto_id = l.producto_id and pl.activo
      join public.inv_productos p on p.id = l.producto_id and p.activo
     where l.envio_id = v_prev
       and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_id and x.producto_id = l.producto_id)   -- 302
       and not exists (select 1 from public.inv_conteo_lineas n where n.envio_id = v_id and n.producto_id = l.producto_id);
    get diagnostics v_fusion = row_count;
    -- 302: y los «no está» sin aprobar que nadie contestó de nuevo, con su autor; los ya sacados al aprobar, como rastro
    insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id, dispositivo_id, perfil_id, antes, estado, resuelto_por, resuelto_en)
    select v_id, x.producto_id, x.contado_en, x.empleado_id, x.dispositivo_id, x.perfil_id, x.antes, x.estado, x.resuelto_por, x.resuelto_en
      from public.inv_conteo_no_esta x
     where x.envio_id = v_prev
       and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_id and l.producto_id = x.producto_id)
       and not exists (select 1 from public.inv_conteo_no_esta y where y.envio_id = v_id and y.producto_id = x.producto_id)
       -- un «no está» viaja aunque el jefe ya haya sacado el producto; un «sacado», mientras no lo vuelvan a poner
       and (x.estado = 'propuesto'
            or x.estado = 'sacado' and not exists (select 1 from public.inv_producto_lugar pl
                                                    where pl.lugar_id = v_lugar.id and pl.producto_id = x.producto_id and pl.activo));
  end if;

  return jsonb_build_object('id', v_id, 'repetido', false, 'tipo', v_tipo, 'estado', 'vigente', 'fecha_conteo', v_fecha,
                            'faltan', v_faltan, 'reemplazo_a', v_prev, 'fusionadas', v_fusion, 'viejas', v_viejas, 'descartadas', v_descartadas, 'cambiadas', v_cambiadas, 'reconteo', coalesce(v_vig.reconteo_en is not null, false), 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela));
end $$;

create or replace function public._inv_anclas(p_local text, p_area text, p_hasta date)
returns table (fecha date) language sql stable security definer set search_path = public, pg_temp as $$
  with f as (
    select distinct e.fecha_conteo as fecha from public.inv_conteo_envios e
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo <= p_hasta
       and e.estado = 'vigente' and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado'))
  select f.fecha from f
   where exists (select 1 from public.inv_lugares lg
                  where lg.location_id = p_local and lg.area = p_area
                    and coalesce(lg.vigente_desde, lg.creado_en) < ((f.fecha + 2)::timestamp at time zone 'America/Costa_Rica')
                    and (lg.baja_en is null or lg.baja_en >= (f.fecha::timestamp at time zone 'America/Costa_Rica')))
     and not exists (
       select 1 from public.inv_lugares lg
        where lg.location_id = p_local and lg.area = p_area
          and coalesce(lg.vigente_desde, lg.creado_en) < ((f.fecha + 2)::timestamp at time zone 'America/Costa_Rica')
          and (lg.baja_en is null or lg.baja_en >= (f.fecha::timestamp at time zone 'America/Costa_Rica'))
          and not exists (select 1 from public.inv_conteo_envios e
                           where e.lugar_id = lg.id and e.fecha_conteo = f.fecha and e.estado = 'vigente'
                             and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')))
$$;

create or replace function public._inv_cierre_resumen(p_local text, p_area text, p_fecha date)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with c as (select (p_fecha + 2)::timestamp at time zone 'America/Costa_Rica' as corte),   -- fin de la ventana de esa fecha (como _inv_anclas)
  x as (                 -- cada producto activo de cada lugar activo, con lo que dice el envío que vale
    select lg.id as lugar_id, lg.nombre as lugar, lg.orden, p.id as producto_id, p.nombre, p.unidad, pl.orden as orden_p,
           e.id as envio_id, e.tipo, coalesce(e.aprobado_en is not null and e.tipo = 'completo' and e.reconteo_en is null, false) as bloqueado, (e.aprobado_en is not null or e.origen = 'importado') as vale, e.reconteo_en is not null as reconteo, e.reconteo_motivo,
           l.cantidad, l.fuera_banda, l.fuera_confirmado,
           ne.producto_id is not null as dicen_no, ne.antes,
           ne.producto_id is not null and coalesce(ne.antes, 0) <= 0
             -- 302: después lo volvieron a poner ahí (reordenar no cuenta) o lo contaron ahí en otra fecha
             and not exists (select 1 from public.inv_producto_lugar r
                              where r.lugar_id = lg.id and r.producto_id = p.id and r.baja_en > ne.contado_en
                                and not exists (select 1 from public.inv_producto_lugar s where s.lugar_id = r.lugar_id and s.producto_id = r.producto_id
                                                   and s.id <> r.id and s.en <= r.baja_en and (s.baja_en is null or s.baja_en > r.baja_en)))
             and not exists (select 1 from public.inv_conteo_envios d join public.inv_conteo_lineas dl on dl.envio_id = d.id
                              where d.lugar_id = lg.id and d.estado = 'vigente' and d.tipo <> 'prueba' and d.fecha_conteo > p_fecha
                                and dl.producto_id = p.id) as sale
      from c cross join public.inv_lugares lg
      join public.inv_producto_lugar pl on pl.lugar_id = lg.id and pl.activo
      join public.inv_productos p on p.id = pl.producto_id and p.activo
      left join public.inv_conteo_envios e on e.lugar_id = lg.id and e.fecha_conteo = p_fecha and e.estado = 'vigente' and e.tipo <> 'prueba'
      left join public.inv_conteo_lineas l on l.envio_id = e.id and l.producto_id = p.id
      left join public.inv_conteo_no_esta ne on ne.envio_id = e.id and ne.producto_id = p.id and ne.estado = 'propuesto' and e.aprobado_en is null
     where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null and coalesce(lg.vigente_desde, lg.creado_en) < c.corte
       -- lo que pusieron en el lugar después de esa fecha no falta en ella (reordenar no cuenta: sale y entra en el mismo instante)
       and (pl.en < c.corte or pl.origen_id is not null or l.producto_id is not null or ne.producto_id is not null
            or exists (select 1 from public.inv_producto_lugar r where r.lugar_id = lg.id and r.producto_id = p.id and r.en < c.corte and r.baja_en >= c.corte))),
  g as (
    select lugar_id, lugar, orden, envio_id, tipo, bloqueado, vale, reconteo, reconteo_motivo,
           count(*) filter (where not sale) as total,
           count(cantidad) as contados,
           coalesce(jsonb_agg(nombre order by orden_p, nombre, producto_id) filter (where cantidad is null and not sale), '[]') as faltan,
           coalesce(jsonb_agg(jsonb_build_object('id', producto_id, 'nombre', nombre) order by orden_p, nombre, producto_id) filter (where sale), '[]') as salen,
           coalesce(jsonb_agg(jsonb_build_object('id', producto_id, 'nombre', nombre, 'antes', antes) order by orden_p, nombre, producto_id)
                    filter (where dicen_no and not sale), '[]') as quedan,
           coalesce(jsonb_agg(jsonb_build_object('producto_id', producto_id, 'nombre', nombre, 'unidad', unidad, 'cantidad', cantidad,
                                                 'confirmado', fuera_confirmado, 'fecha', v.fecha, 'vez_pasada', v.cant) order by orden_p, nombre, producto_id)
                    filter (where fuera_banda), '[]') as distintos,
           count(*) filter (where fuera_banda and not fuera_confirmado) as sin_confirmar
      from x left join lateral (   -- la vez pasada: como _inv_banda, pero de una fecha ANTERIOR (al volver a cerrar, el de hoy ya vale)
        select pe.fecha_conteo as fecha, l2.cantidad as cant
          from public.inv_conteo_envios pe join public.inv_conteo_lineas l2 on l2.envio_id = pe.id and l2.producto_id = x.producto_id
         where x.fuera_banda and pe.lugar_id = x.lugar_id and pe.estado = 'vigente' and pe.tipo = 'completo' and pe.fecha_conteo < p_fecha
           and (pe.aprobado_en is not null or pe.origen = 'importado')
         order by pe.fecha_conteo desc limit 1) v on true
     group by lugar_id, lugar, orden, envio_id, tipo, bloqueado, vale, reconteo, reconteo_motivo),
  h as (
    select g.*, case
             when envio_id is null then 'sin_contar'
             when vale and reconteo then 'vale_reconteo'
             when vale and tipo = 'completo' then 'vale'
             when vale then 'vale_a_medias'
             when reconteo then 'reconteo'
             when sin_confirmar > 0 then 'a_confirmar'
             when contados = 0 and total > 0 then 'sin_contar'
             when (tipo = 'completo' or jsonb_array_length(faltan) = 0) and jsonb_array_length(quedan) = 0 then 'listo'   -- por partes y sin faltantes: completo
             else 'a_medias' end as estado
      from g),
  t as (                 -- los que «no están» salen SOLO si el lugar vale; si no, siguen ahí y sin número
    select h.*, total + case when estado in ('listo', 'a_medias') then 0 else jsonb_array_length(salen) end as total_v from h),
  ap as (                -- lugares que _inv_anclas pide y que no tienen nada para contar
    select lg.id, lg.nombre, lg.orden, case when lg.baja_en is null then 'sin_productos' else 'de_baja' end as motivo
      from c cross join public.inv_lugares lg
     where lg.location_id = p_local and lg.area = p_area and coalesce(lg.vigente_desde, lg.creado_en) < c.corte
       and (lg.baja_en is null or lg.baja_en >= (p_fecha::timestamp at time zone 'America/Costa_Rica'))
       and not exists (select 1 from h where h.lugar_id = lg.id)
       and not exists (select 1 from public.inv_conteo_envios e where e.lugar_id = lg.id and e.fecha_conteo = p_fecha and e.estado = 'vigente'
                          and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')))
  select jsonb_build_object('fecha', p_fecha,
           'lugares_total', count(*), 'lugares_contados', count(*) filter (where contados > 0 or (estado in ('listo', 'vale') and total = 0)),
           'total', coalesce(sum(total_v), 0), 'contados', coalesce(sum(contados), 0),
           'aparte', (select coalesce(jsonb_agg(jsonb_build_object('nombre', ap.nombre, 'motivo', ap.motivo) order by ap.orden, ap.nombre, ap.id), '[]') from ap),
           'lugares', coalesce(jsonb_agg(jsonb_build_object('id', lugar_id, 'nombre', lugar, 'envio_id', envio_id, 'estado', estado, 'bloqueado', bloqueado,
                        'total', total_v, 'contados', contados, 'faltan', faltan, 'salen', salen, 'quedan', quedan, 'distintos', distintos,
                        'reconteo_motivo', reconteo_motivo) order by orden, lugar, lugar_id), '[]'))
    from t
$$;

create or replace function public._inv_reconteo_tapar(p_resumen jsonb, p_fecha date)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with l as (
    select x.o, x.l, rp.pedido, rp.tapados, n.nombres,
           (select count(*) from public.inv_conteo_lineas c where c.envio_id = (x.l->>'envio_id')::uuid and c.producto_id = any (rp.tapados) and public._inv_en_lugar((x.l->>'id')::uuid, c.producto_id)) as con
      from jsonb_array_elements(p_resumen->'lugares') with ordinality x(l, o) cross join lateral public._inv_reconteo_abierto((x.l->>'id')::uuid, p_fecha) rp
      cross join lateral (select coalesce(jsonb_agg(p.nombre order by p.nombre), '[]') as nombres from public.inv_productos p
                           where p.id = any (rp.tapados) and public._inv_en_lugar((x.l->>'id')::uuid, p.id)) n),
  t as (
    select l.o, case when l.pedido is null then l.l else l.l || jsonb_build_object('recontar', l.nombres, 'contados', (l.l->>'contados')::int - l.con,
             'faltan', (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(l.l->'faltan') with ordinality d(y, o) where not l.nombres @> y),
             'salen', (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(l.l->'salen') with ordinality d(y, o) where (y->>'id')::uuid <> all (l.tapados)),
             'quedan', (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(l.l->'quedan') with ordinality d(y, o) where (y->>'id')::uuid <> all (l.tapados)),
             'distintos', (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(l.l->'distintos') with ordinality d(y, o) where (y->>'producto_id')::uuid <> all (l.tapados))) end as l,
           l.pedido
      from l)
  select case when bool_or(t.pedido is not null) is not true then p_resumen else p_resumen || jsonb_build_object('lugares', jsonb_agg(t.l order by t.o), 'contados', sum((t.l->>'contados')::int),
           'lugares_contados', count(*) filter (where (t.l->>'contados')::int > 0 or t.l->>'estado' in ('listo', 'vale') and (t.l->>'total')::int = 0)) end from t
$$;

drop function public._inv_envios_incompletos(text, uuid[]), public._inv_lugar_no_tocan(text, uuid, date), public._inv_lugar_no_toca(text, uuid[], date[]);
commit;
