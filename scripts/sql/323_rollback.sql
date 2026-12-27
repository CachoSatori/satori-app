-- 323 · Vuelta atrás: el reconteo vuelve a ser como en la 307 (todo el lugar, con los números a la vista). Un pedido abierto sigue pedido,
-- pero lo ya recontado de un pedido a medias no entra: hay que contarlo de nuevo. No borra lo que hicieron personas (regla de la 229): con
-- algún reconteo, la tabla se queda, sin acceso, como rastro; si no, se va. Con la tabla ahí, la 323 se puede volver a aplicar: sigue sobre ella.
-- Con la 323 en el ledger de prod va como migración nueva (regla 10).
begin;
do $guarda323r$
begin
  if to_regprocedure('public._inv_conteo_recibir(text,text[],uuid,uuid,jsonb)') is null or to_regclass('public.inv_conteo_reconteos') is null then
    raise exception '323 rollback: la 323 no está: se para sin tocar nada';
  end if;
end $guarda323r$;
drop function public.inv_conteo_pedir_reconteo(uuid, text, uuid[]), public.inv_conteo_retirar_reconteo(uuid), public.inv_conteo_reconteos(text, text, date);
create function public.inv_conteo_pedir_reconteo(p_envio uuid, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if public._inv_conteo_gerencia(e.location_id) is not true then   -- 307: también el contador · 296: sin rol (cuenta inactiva) no pasa
    raise exception 'pide reconteo el owner, el contador o el manager del local' using errcode = '42501';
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
  -- 307: con el área cerrada, pedir reconteo la reabre (el jefe la vuelve a cerrar cuando llegue el nuevo)
  update public.inv_conteo_cierres c set reabierto_en = now(), reabierto_por = auth.uid(), reabierto_motivo = v_motivo
   where c.id = (public._inv_cierre_ultimo(e.location_id, e.area, e.fecha_conteo)).id and c.reabierto_en is null;
  return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', false, 'motivo', v_motivo, 'aprobado', e.aprobado_en is not null);
end $$;
revoke all on function public.inv_conteo_pedir_reconteo(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.inv_conteo_pedir_reconteo(uuid, text) to authenticated;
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
    'acepta_no_esta', true,   -- 302: esta base guarda «No está en este lugar» (la app lo ofrece solo si viene)
    'empleados', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre) order by x.nombre, x.id)
                             from public._inv_conteo_empleados(p_local) x), '[]'::jsonb),
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
               'envio', (select jsonb_build_object('tipo', e.tipo, 'aprobado', e.aprobado_en is not null and e.tipo <> 'parcial', -- 301: «aprobado» = lugar cerrado; a medias se sigue contando
                                                  
                                                   'reconteo', e.reconteo_en is not null, 'reconteo_motivo', e.reconteo_motivo, -- 254
                                                   -- 267: lo ya contado hoy (sin aprobar), para que la pantalla lo muestre al reabrir
                                                   'lineas', case when e.aprobado_en is null or e.tipo = 'parcial' then coalesce((
                                                     select jsonb_agg(jsonb_build_object('producto_id', l.producto_id,
                                                              'cantidad', l.cantidad, 'cerradas', l.cerradas, 'fraccion', l.fraccion,
                                                              'gramos_confirmado', l.gramos_confirmado,
                                                              'fuera_confirmado', l.fuera_confirmado) order by l.producto_id)
                                                       from public.inv_conteo_lineas l where l.envio_id = e.id), '[]'::jsonb)
                                                     else '[]'::jsonb end,
                                                   -- 302: los que hoy ya respondieron «No está en este lugar» (sin aprobar)
                                                   'no_esta', coalesce((select jsonb_agg(x.producto_id order by x.producto_id) from public.inv_conteo_no_esta x
                                                                         where x.envio_id = e.id and x.estado = 'propuesto'), '[]'::jsonb))
                           from public.inv_conteo_envios e
                          where e.lugar_id = lg.id and e.fecha_conteo = v_fecha and e.estado = 'vigente' and e.tipo <> 'prueba'),
               'productos', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden,
                                                    -- 285: el contenido del paquete, para «ud · 5 kg» y «¿contaste en gramos?»
                                                    'unidad_base', p.unidad_base, 'contenido_base', p.contenido_base)
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
       where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;
create or replace function public.inv_aparato_catalogo(p_credencial text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', p_area using errcode = '42501';
  end if;
  return public._inv_conteo_catalogo(d.location_id, p_area);
end $$;
create or replace function public.inv_conteo_catalogo(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_puede_contar_area(p_local, p_area) then   -- 254: por área
    raise exception 'no contás % en este local: cuentan los de esa área, su jefe y la gerencia', coalesce(p_area, '?')
      using errcode = '42501';
  end if;
  return public._inv_conteo_catalogo(p_local, p_area);
end $$;
create or replace function public.inv_aparato_enviar(p_credencial text, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  return public._inv_conteo_guardar(d.location_id, d.areas, d.id, null, p_envio);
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
create or replace function public.inv_aparato_vez_pasada(p_credencial text, p_lugar uuid, p_producto uuid, p_valor numeric)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial); lg public.inv_lugares; b record;
begin
  select * into lg from public.inv_lugares where id = p_lugar;
  if not found or lg.location_id <> d.location_id or not (lg.area = any (d.areas)) then
    raise exception 'el lugar no es de este aparato' using errcode = '42501';
  end if;
  select * into b from public._inv_banda(p_lugar, p_producto);
  if b.minimo is null or p_valor is null or (p_valor >= b.minimo and p_valor <= b.maximo) then
    return jsonb_build_object('fuera', false);
  end if;
  return jsonb_build_object('fuera', true, 'fecha', b.fecha, 'cantidad', b.cantidad);
end $$;
create or replace function public.inv_conteo_vez_pasada(p_local text, p_lugar uuid, p_producto uuid, p_valor numeric)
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
create or replace function public.inv_aparato_cierre_ver(p_credencial text, p_area text, p_fecha date default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_cierre_aparato(p_credencial, p_area); v_fecha date; v_res jsonb; v_ant jsonb;
begin
  select f.fecha into v_fecha from public._inv_cierre_fechas(d.location_id, p_area) f where case when p_fecha is null then f.actual else f.fecha = p_fecha end;
  v_ant := case when p_fecha is null then (
    select jsonb_build_object('fecha', f.fecha) from public._inv_cierre_fechas(d.location_id, p_area) f
     where not f.actual and public._inv_cierre_abierto(d.location_id, p_area, f.fecha)) end;
  if v_fecha is null then return jsonb_build_object('disponible', false, 'anterior', v_ant); end if;
  v_res := public._inv_cierre_resumen(d.location_id, p_area, v_fecha);
  return jsonb_build_object('disponible', true, 'fecha', v_fecha, 'resumen', v_res, 'huella', md5(v_res::text),
    'se_puede_contar', public._inv_cierre_contable(v_fecha), 'anterior', v_ant,
    'cierre', public._inv_cierre_json(public._inv_cierre_ultimo(d.location_id, p_area, v_fecha)),
    'jefes', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'nombre', j.nombre) order by j.nombre, j.id)
                         from public._inv_cierre_jefes(d.location_id, p_area) j), '[]'::jsonb));
end $$;
create or replace function public.inv_aparato_dudas(p_credencial text, p_area text, p_empleado uuid, p_fecha date default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos; v_local text; v_fecha date; v jsonb; v_ids uuid[];
begin
  -- La cuenta va ANTES de la llave: _inv_aparato deja tomada la fila del aparato hasta terminar, y «Cerrar» desde la misma tablet
  -- esperaría a que esto acabe. Esta primera mirada no decide nada: sin la llave de abajo no se guarda ni sale nada.
  select a.location_id into v_local from public.inv_dispositivos a
   where a.huella = encode(sha256(convert_to(p_credencial, 'UTF8')), 'hex') and p_area = any (a.areas) and exists (select 1 from public._inv_cierre_jefes(a.location_id, p_area) j where j.id = p_empleado);
  select f.fecha into v_fecha from public._inv_cierre_fechas(v_local, p_area) f where case when p_fecha is null then f.actual else f.fecha = p_fecha end;
  if v_fecha is not null then v := public._inv_dudas_calcular(v_local, p_area, v_fecha); end if;
  d := public._inv_dudas_jefe(p_credencial, p_area, p_empleado);
  if v is null then return jsonb_build_object('disponible', false); end if;
  perform public._inv_dudas_guardar(d.location_id, p_area, v_fecha, v);
  v_ids := array(select q.id from public.inv_conteo_dudas q where q.location_id = d.location_id and q.area = p_area and q.fecha_b = v_fecha
                    and q.para = 'jefe' and q.estado in ('abierta', 'contestada') order by q.puesto, q.id limit 5);
  update public.inv_conteo_dudas set vista_en = now() where id = any (v_ids) and vista_en is null;
  return jsonb_build_object('disponible', true, 'fecha', v_fecha, 'anterior', v->'anterior', 'ceros', v->'ceros',
    'dudas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', q.id, 'clase', q.clase, 'huella', q.huella, 'producto_id', q.producto_id, 'nombre', p.nombre, 'unidad', p.unidad,
        'lugar_id', q.lugar_id, 'lugar', lg.nombre, 'en_lugar', q.datos->'en_lugar',
        'habia', q.datos->'habia', 'entro', q.datos->'entro', 'quedo', q.datos->'quedo', 'serie', q.datos->'serie', 'lugares', q.datos->'lugares',
        'compra_antes', case when jsonb_typeof(q.datos->'compra_antes') = 'object'
                             then jsonb_build_object('cantidad', q.datos->'compra_antes'->'cantidad', 'fecha', q.datos->'compra_antes'->'fecha') end,
        'causa', q.causa, 'cantidad', q.cantidad, 'otro_producto', o.nombre, 'contesto', e.nombre, 'contestada_en', q.contestada_en) order by q.puesto, q.id)
      from public.inv_conteo_dudas q join public.inv_productos p on p.id = q.producto_id
      left join public.inv_lugares lg on lg.id = q.lugar_id left join public.inv_productos o on o.id = q.otro_producto_id
      left join public._inv_conteo_empleados(d.location_id) e on e.id = q.contesto_empleado
     where q.id = any (v_ids)), '[]'::jsonb));
end $$;
create or replace function public.inv_aparato_lugares(p_credencial text, p_area text, p_empleado uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_lugares_aparato(p_credencial, p_area, p_empleado);
begin
  return jsonb_build_object(
    'local', d.location_id, 'area', p_area,
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
               'conteo_abierto', ab.id is not null,
               'productos', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden,
                                                     'contado', exists (select 1 from public.inv_conteo_lineas l
                                                                         where l.envio_id = ab.id and l.producto_id = p.id))
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
        left join lateral (select public._inv_lugar_envio_abierto(lg.id) as id) ab on true
       where lg.location_id = d.location_id and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;
drop function public._inv_conteo_recibir(text, text[], uuid, uuid, jsonb), public._inv_reconteo_ajustar(text, text), public._inv_reconteo_resolver(uuid, uuid),
  public._inv_reconteo_tapar(jsonb, date), public._inv_reconteo_abierto(uuid, date), public._inv_lo_pedido(uuid, date), public._inv_en_lugar(uuid, uuid);
do $rastro323$
begin
  if not exists (select 1 from public.inv_conteo_reconteos) then drop table public.inv_conteo_reconteos; end if;
end $rastro323$;
commit;
