-- 339 · Vuelta atrás: la lista para contar vuelve al cuerpo de la 323 y la tablet pide todo, como antes. No hay datos que devolver.
-- El cierre, el stock y el correo siguen usando la regla (337 y 338): lo que quede vacío y no tocaba no falta. La app nueva anda sin la clave.
-- Va ANTES que la vuelta atrás de la 338, la 337 y la 323. Con la 339 en el ledger de prod va como migración nueva (regla 10).
begin;
do $guarda339r$
begin
  if to_regprocedure('public._inv_conteo_no_tocan(text,text,date)') is null then
    raise exception '339 rollback: la 339 no está: se para sin tocar nada';
  end if;
end $guarda339r$;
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
                                                  
                                                   'reconteo', e.reconteo_en is not null, 'reconteo_motivo', e.reconteo_motivo
                                                     || case when rp.pedido is not null then ' · Para recontar, actualizá la app' else '' end, -- 254 · 323: la app nueva lee `pedido`; esto lo ve solo la vieja
                                                   'pedido', case when rp.pedido is not null then jsonb_build_object('id', rp.pedido, 'motivo', e.reconteo_motivo, 'contados', rp.contados,   -- 323: qué se recuenta
                                                     'productos', rp.productos, 'tapados', to_jsonb(rp.tapados)) end,
                                                   -- 267: lo ya contado hoy (sin aprobar), para que la pantalla lo muestre al reabrir
                                                   'lineas', case when e.aprobado_en is null or e.tipo = 'parcial' then coalesce((
                                                     select jsonb_agg(jsonb_build_object('producto_id', l.producto_id,
                                                              'cantidad', l.cantidad, 'cerradas', l.cerradas, 'fraccion', l.fraccion,
                                                              'gramos_confirmado', l.gramos_confirmado,
                                                              'fuera_confirmado', l.fuera_confirmado) order by l.producto_id)
                                                       from public.inv_conteo_lineas l where l.envio_id = e.id and l.producto_id <> all (rp.tapados)), '[]'::jsonb)   -- 323: de lo pedido no viaja el número
                                                     else '[]'::jsonb end,
                                                   -- 302: los que hoy ya respondieron «No está en este lugar» (sin aprobar)
                                                   'no_esta', coalesce((select jsonb_agg(x.producto_id order by x.producto_id) from public.inv_conteo_no_esta x
                                                                         where x.envio_id = e.id and x.estado = 'propuesto' and x.producto_id <> all (rp.tapados)), '[]'::jsonb))
                           from public.inv_conteo_envios e cross join lateral public._inv_reconteo_abierto(e.lugar_id, e.fecha_conteo) rp   -- 323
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
drop function public._inv_conteo_no_tocan(text, text, date);
commit;
