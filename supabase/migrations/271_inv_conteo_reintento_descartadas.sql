-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 271 · Conteo: el reintento devuelve las «descartadas» y un reloj absurdo es «ilegible»    ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Menores del verificador de #552 (mig 267), 16-dic:
--   1. Si la respuesta de un envío se corta (sin señal justo al volver) y el aparato reintenta con el MISMO id, la base
--      contestaba «repetido» SIN `descartadas`: el aviso «había un dato más nuevo» se perdía (lo que no se guardó, no se
--      avisaba). Arreglo mínimo: el envío guarda sus `descartadas` (columna nueva `inv_conteo_envios.descartadas jsonb`,
--      nullable, solo se llena cuando hubo alguna) y el reintento las devuelve. La pantalla ya las lee de cualquier
--      respuesta «ok» (colaConteo.ts / invConteo.ts), repetida o no: no cambia nada del cliente.
--   2. Un reloj absurdo del aparato (`reloj_aparato` o `enviado_en` en el año 290000, «infinity», o una espera de más de
--      un año) daba «timestamp out of range» (22008), que la pantalla no entiende. Ahora es «envío ilegible (id,
--      empleado o fecha)» (22023), el mismo error que un envío que no se puede leer.
--
-- Reemplaza (guarda md5 sobre el cuerpo VIVO sin espacios; leído en PROD en solo lectura el 16-dic con ledger 270, igual
-- al de staging y al de la 267): _inv_conteo_guardar. Misma firma: permisos sin cambio. Solo agrega la columna
-- `descartadas` (nullable, sin default, sin backfill: los envíos de antes no tienen y el reintento devuelve [] como
-- hasta ahora). No toca datos existentes, ni Caja (cash_movements, I5), ni sagrados, ni stock. anon: nada nuevo.
-- Sin pg_net. Vuelta atrás: scripts/sql/271_rollback.sql. Pruebas y mutaciones: scripts/sql/271_pruebas.sql.

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda271$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = '_inv_conteo_guardar') is distinct from '5b48d4aa19c46c76ed1151eac051c09c' then
    raise exception '271: public._inv_conteo_guardar no es la de la 267 (md5 distinto): se para sin tocar nada';
  end if;
end $guarda271$;

-- ── 0b. Cada envío recuerda lo que no pisó (para el reintento) ─────────────────────────────────────────────────────
alter table public.inv_conteo_envios add column if not exists descartadas jsonb;
comment on column public.inv_conteo_envios.descartadas is
  '271: líneas que llegaron más viejas que la vigente y no se guardaron ([{producto_id, nombre}]). Null = ninguna. Se devuelven también en un reintento con el mismo id.';

-- ── 1. Guardar (cuerpo de la 267 + los bloques «271») ──────────────────────────────────────────────────────────────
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
                                'fecha_conteo', v_previo.fecha_conteo, 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela),
                                'descartadas', coalesce(v_previo.descartadas, '[]'::jsonb));   -- 271
    end if;
    return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                              'fecha_conteo', v_previo.fecha_conteo, 'a_confirmar', '[]'::jsonb,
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

  -- completo al que le faltan productos del lugar → se guarda como parcial (nada se pierde; un parcial no ancla)
  select count(*) into v_faltan
    from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = v_lugar.id and pl.activo and p.activo
     and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id);
  v_pedido := v_tipo;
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
    -- 256: el reconteo de un APROBADO tiene que ser completo. Un parcial no ancla: si reemplazara al aprobado, el lugar
    -- quedaría sin ancla hasta que llegue un completo. El aprobado sigue valiendo hasta que llegue el completo.
    if found and v_vig.aprobado_en is not null and v_vig.reconteo_en is not null and v_tipo = 'parcial' then
      raise exception 'el reconteo de un lugar ya aprobado se manda completo (todos los productos, con «Enviar»): hasta entonces sigue valiendo el aprobado'
        using errcode = 'P0001';
    end if;
  end if;

  if v_tipo <> 'prueba' then
    update public.inv_conteo_envios set estado = 'reemplazado', reemplazado_por = v_id
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
    returning id, tipo, recibido_en into v_prev, v_prev_tipo, v_prev_rec;
  end if;

  -- 267: un parcial NO borra lo ya contado. Si reemplaza a un vigente del mismo lugar y día, lo tecleado ahora pisa solo
  -- esos productos y los demás se conservan (copiados del vigente, si siguen activos en el lugar). Lo aprobado nunca
  -- llega acá (254/256 lo rechazan arriba). Si con lo conservado no falta ninguno y se pidió «Enviar» o lo de antes ya
  -- era completo, queda completo; si no, sigue parcial.
  if v_tipo = 'parcial' and v_prev is not null then
    select count(*) into v_faltan
      from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
     where pl.lugar_id = v_lugar.id and pl.activo and p.activo
       and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id)
       and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = pl.producto_id);
    if v_faltan = 0 and (v_pedido = 'completo' or v_prev_tipo = 'completo') then v_tipo := 'completo'; end if;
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
                                         and coalesce(l.contado_en, v_prev_rec) > v_hora) then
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
  end loop;

  -- 271: las que no pisaron quedan anotadas en el envío, para devolverlas también en un reintento con el mismo id
  if v_viejas > 0 then
    update public.inv_conteo_envios set descartadas = v_descartadas where id = v_id;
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
       and not exists (select 1 from public.inv_conteo_lineas n where n.envio_id = v_id and n.producto_id = l.producto_id);
    get diagnostics v_fusion = row_count;
  end if;

  return jsonb_build_object('id', v_id, 'repetido', false, 'tipo', v_tipo, 'estado', 'vigente', 'fecha_conteo', v_fecha,
                            'faltan', v_faltan, 'reemplazo_a', v_prev, 'fusionadas', v_fusion, 'viejas', v_viejas, 'descartadas', v_descartadas, 'reconteo', coalesce(v_vig.reconteo_en is not null, false), 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela));
end $$;

commit;
