-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 295 · El owner aprueba y confirma también el conteo que contó o mandó él               ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Decisión del dueño (21-dic): la regla I16 («quien contó no aprueba») sigue para el manager; el owner queda afuera. El
--   conteo se hace en el local con quien lleva el área al lado y a veces sale de la sesión del owner: hoy eso lo traba.
-- Qué cambia: UNA condición en `inv_conteo_aprobar` (cuerpo de la 254) y la misma en `inv_conteo_confirmar_fuera` (247).
-- Qué NO cambia: un parcial no se aprueba; con «a confirmar» o reconteo pedido, tampoco; un importado, tampoco; el manager no
--   aprueba lo que contó; los demás roles, 42501. Queda el rastro (perfil_id / empleado_id y aprobado_por / aprobado_en).
-- No toca tablas, datos, permisos de ejecución, inv_stock, caja (I5) ni sagrados. Sin pg_net.
-- Guarda: md5 de los dos cuerpos vigentes (prod = staging = repo, 21-dic). Si no coinciden, se para sin tocar nada.
-- Vuelta atrás: scripts/sql/295_rollback.sql. Pruebas: scripts/sql/295_pruebas.py.

begin;

do $guarda295$
declare v_a text; v_c text;
begin
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_a from pg_proc where oid = to_regprocedure('public.inv_conteo_aprobar(uuid)');
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_c from pg_proc where oid = to_regprocedure('public.inv_conteo_confirmar_fuera(uuid,uuid[])');
  if v_a is distinct from '48e06d55ec747def38341fa4f90e3ecf' or v_c is distinct from 'bc3283703d03e255ca6f2bceef1c20b4' then
    raise exception '295: inv_conteo_aprobar (%) o inv_conteo_confirmar_fuera (%) no son las esperadas: se para sin tocar nada', v_a, v_c;
  end if;
end $guarda295$;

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
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) then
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

commit;
