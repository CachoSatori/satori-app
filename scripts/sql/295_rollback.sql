-- 295 · Vuelta atrás: los cuerpos de la 254 (aprobar) y la 247 (confirmar). El owner vuelve a no poder aprobar lo que contó.
-- Con la 295 en el ledger de prod, va como migración nueva (regla 10). Lo ya aprobado queda aprobado.
begin;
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

create or replace function public.inv_conteo_confirmar_fuera(p_envio uuid, p_productos uuid[])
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
commit;
