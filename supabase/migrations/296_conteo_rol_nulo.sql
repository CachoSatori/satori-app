-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 296 · Una cuenta inactiva no pasa el control de rol en 8 funciones del conteo           ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Hallazgo del verificador del #604 (21-dic); viene de la 244, la 247, la 254 y la 269.
--
-- Causa: el control era «if not (rol = 'owner' or (rol = 'manager' and …)) then error». `get_my_role()` da NULL para una cuenta
--   inactiva o sin perfil; NOT NULL es NULL y el IF no entra: la función seguía de largo. Pide sesión iniciada (anon no tiene
--   EXECUTE).
-- Qué cambia: UNA línea por función, a «if (…) is not true then error» (en `inv_encuesta_propuestas`, con la variable del rol). Owner y manager de su local, igual que antes; el resto,
--   el mismo 42501. La 295 no se toca (la excepción I16 del owner sigue).
-- Otros caminos (prod, 21-dic, solo lectura): las demás funciones con rol preguntan «is null» o pasan por una función de ayuda
--   que da false. Con este patrón, el verificador encontró solo estas 8 entre las SECURITY DEFINER.
-- No toca tablas, datos, permisos de ejecución, caja (I5) ni sagrados. Sin pg_net.
-- Guarda: md5 de los 8 cuerpos vigentes. Si alguno no coincide, se para sin tocar nada. Entra después de la 295.
-- Vuelta atrás: scripts/sql/296_rollback.sql. Pruebas: scripts/sql/296_pruebas.py.

begin;

do $guarda296$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.inv_aparato_codigo(text,text[],text)', 'edf40dfb6262c09125d4be6ab8119ef9'),
      ('public.inv_aparato_revocar(uuid)', '64c3788dae1b1700e25d55bdcfe10723'),
      ('public.inv_aparatos(text)', 'dd2c59a7e0dfb40fd7400847e736d632'),
      ('public.inv_conteo_area_configurar(text,text,date,boolean)', '6089de1c961be87dabb4ce29a2690e02'),
      ('public.inv_conteo_pedir_reconteo(uuid,text)', 'b961d18e54aa738a02707a0a7c78364e'),
      ('public.inv_conteo_aprobar(uuid)', 'd0869db8072ee7379ee70ef44583074c'),
      ('public.inv_conteo_confirmar_fuera(uuid,uuid[])', '59d83dfff9dde36a76c5649d0fcf30d2'),
      ('public.inv_encuesta_propuestas(text,text)', '42370406ad5243d5172e6eb370bbd0bc')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '296: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda296$;

create or replace function public.inv_aparato_codigo(p_local text, p_areas text[], p_nombre text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_codigo text := ''; v_alfa constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; v_b bytea; i int;
begin
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(p_local))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'solo owner o manager del local habilitan aparatos' using errcode = '42501';
  end if;
  if p_areas is null or cardinality(p_areas) = 0 or not (p_areas <@ array['barra', 'cocina'])
     or length(btrim(coalesce(p_nombre, ''))) = 0 then
    raise exception 'áreas o nombre del aparato inválidos' using errcode = '22023';
  end if;
  v_b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  -- bytes 6 y 8 del uuid v4 llevan versión y variante: se usan los otros
  foreach i in array array[0, 1, 2, 3, 4, 5, 9, 10] loop
    v_codigo := v_codigo || substr(v_alfa, (get_byte(v_b, i) % 32) + 1, 1);
  end loop;
  insert into public.inv_dispositivo_codigos (location_id, nombre, areas, huella, creado_por, vence_en)
  values (p_local, btrim(p_nombre), p_areas, encode(sha256(convert_to(v_codigo, 'UTF8')), 'hex'), auth.uid(),
          now() + interval '10 minutes');
  return jsonb_build_object('codigo', v_codigo, 'vence_en', now() + interval '10 minutes');
end $$;

create or replace function public.inv_aparato_revocar(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos;
begin
  select * into d from public.inv_dispositivos where id = p_id for update;
  if not found then raise exception 'aparato desconocido' using errcode = '22023'; end if;
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(d.location_id))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'solo owner o manager del local' using errcode = '42501';
  end if;
  update public.inv_dispositivos set revocado_por = auth.uid(), revocado_en = now() where id = p_id and revocado_en is null;
end $$;

create or replace function public.inv_aparatos(p_local text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(p_local))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'solo owner o manager del local' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'nombre', d.nombre, 'areas', d.areas,
                                                       'habilitado_en', d.habilitado_en, 'ultimo_uso', d.ultimo_uso,
                                                       'revocado_en', d.revocado_en) order by d.habilitado_en desc)
                     from public.inv_dispositivos d where d.location_id = p_local), '[]'::jsonb);
end $$;

create or replace function public.inv_conteo_area_configurar(p_local text, p_area text, p_arranque date, p_activo boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(p_local))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'solo owner o manager del local' using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') or p_arranque is null then
    raise exception 'área o fecha de arranque inválida' using errcode = '22023';
  end if;
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por) values (p_local, p_area, p_arranque, p_activo, auth.uid())
  on conflict (location_id, area) do update set arranque = excluded.arranque, activo = excluded.activo, por = excluded.por, en = now();
  return jsonb_build_object('local', p_local, 'area', p_area, 'arranque', p_arranque, 'activo', p_activo);
end $$;

create or replace function public.inv_conteo_pedir_reconteo(p_envio uuid, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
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

create or replace function public.inv_conteo_aprobar(p_envio uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_n int;
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'aprueba owner o manager del local' using errcode = '42501';
  end if;
  -- 295: el owner sí puede (decisión del dueño, 21-dic); queda quién contó y quién aprobó
  if (select public.get_my_role())::text is distinct from 'owner'
     and (e.perfil_id = auth.uid()
          or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid())) then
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

create or replace function public.inv_conteo_confirmar_fuera(p_envio uuid, p_productos uuid[])
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_n int;
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'confirma owner o manager del local' using errcode = '42501';
  end if;
  -- 295: el owner sí puede (decisión del dueño, 21-dic); queda quién contó y quién aprobó
  if (select public.get_my_role())::text is distinct from 'owner'
     and (e.perfil_id = auth.uid()
          or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid())) then
    raise exception 'quien contó no confirma su propio conteo (I16)' using errcode = '42501';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se revisa el último' using errcode = 'P0001'; end if;
  update public.inv_conteo_lineas set fuera_confirmado = true, fuera_confirmado_por = auth.uid(), fuera_confirmado_en = now()
   where envio_id = p_envio and fuera_banda and not fuera_confirmado and producto_id = any (coalesce(p_productos, array[]::uuid[]));
  get diagnostics v_n = row_count;
  return jsonb_build_object('id', p_envio, 'confirmadas', v_n, 'a_confirmar', public._inv_conteo_a_confirmar(p_envio, true));
end $$;

create or replace function public.inv_encuesta_propuestas(p_local text, p_estado text default 'pendiente')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := (select public.get_my_role())::text;
begin
  if p_local is null or (v_rol = 'owner' or (v_rol = 'manager' and public.puede_ver_local_estricto(p_local))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'no podés ver la encuesta de ubicación de este local' using errcode = '42501';
  end if;
  if p_estado is not null and p_estado not in ('pendiente', 'aplicada', 'descartada', 'borrador') then
    raise exception 'estado desconocido' using errcode = '22023';
  end if;
  return coalesce((
    with x as (
      select r.*, p.nombre, p.unidad, p.area as area_producto
        from public.inv_ubicacion_propuestas r join public.inv_productos p on p.id = r.producto_id
       where r.location_id = p_local and (p_estado is null or r.estado = p_estado)
    )
    select jsonb_agg(jsonb_build_object(
             'id', x.id, 'producto_id', x.producto_id, 'nombre', x.nombre, 'unidad', x.unidad,
             'encuesta_area', x.encuesta_area, 'area_elegida', x.area_elegida, 'estado', x.estado,
             'no_se_usa', x.no_se_usa, 'no_se', x.no_se,
             'presentacion', x.presentacion, 'presentacion_otra', x.presentacion_otra,
             'lugares', coalesce((select jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre, 'area', lg.area)
                                                   order by lg.orden, lg.nombre, lg.id)
                                    from public.inv_lugares lg where lg.id = any (x.lugares)), '[]'::jsonb),
             'quien', (select e.nombre from public._inv_conteo_empleados(p_local) e where e.id = x.empleado_id),
             'aparato', (select dd.nombre from public.inv_dispositivos dd where dd.id = x.aparato_id),
             'respondido_en', x.respondido_en, 'enviado_en', x.enviado_en,
             'conflictos', to_jsonb(array_remove(array[
               -- el mismo producto en Barra por uno y en Cocina por otro (¿lo comparten o se confundieron?)
               case when x.area_elegida is not null and exists (
                      select 1 from x y where y.producto_id = x.producto_id and y.id <> x.id
                                          and y.area_elegida is not null and y.area_elegida <> x.area_elegida)
                    then 'barra_y_cocina' end,
               case when x.no_se then 'no_se' end,
               case when x.no_se_usa then 'no_se_usa' end,
               -- misma área, otros lugares
               case when x.area_elegida is not null and exists (
                      select 1 from x y where y.producto_id = x.producto_id and y.id <> x.id
                                          and y.area_elegida = x.area_elegida
                                          and not (y.lugares @> x.lugares and x.lugares @> y.lugares))
                    then 'lugares_distintos' end,
               -- inv_ubicar no lo dejaría: el área del producto no admite esa área (247)
               case when x.area_elegida is not null and not public._inv_area_admite(x.area_elegida, x.area_producto)
                    then 'area_no_admite' end,
               -- mientras tanto alguien ya lo ubicó
               case when exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                                  where pl.producto_id = x.producto_id and pl.activo and lg.baja_en is null
                                    and lg.location_id = p_local)
                    then 'ya_tiene_lugar' end], null)))
           order by x.nombre, x.producto_id, x.encuesta_area, x.enviado_en, x.id)
      from x), '[]'::jsonb);
end $$;

commit;
