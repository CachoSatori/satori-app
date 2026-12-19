-- 285 · Vuelta atrás: vuelve _inv_conteo_catalogo EXACTO a la 267 (md5 417866196c2e0d91741f0a1e8bac9b97). No toca datos.
-- Con la 285 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
-- La app nueva aguanta la vuelta atrás: sin los campos, la pantalla muestra solo la unidad y no hace el aviso.
begin;
do $guarda285r$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = '_inv_conteo_catalogo') is distinct from 'be7791630f4e8005443447f0ed800234' then
    raise exception '285 rollback: _inv_conteo_catalogo no es la de la 285: se para sin tocar nada';
  end if;
end $guarda285r$;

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
                                                   'reconteo', e.reconteo_en is not null, 'reconteo_motivo', e.reconteo_motivo, -- 254
                                                   -- 267: lo ya contado hoy (sin aprobar), para que la pantalla lo muestre al reabrir
                                                   'lineas', case when e.aprobado_en is null then coalesce((
                                                     select jsonb_agg(jsonb_build_object('producto_id', l.producto_id,
                                                              'cantidad', l.cantidad, 'cerradas', l.cerradas, 'fraccion', l.fraccion,
                                                              'gramos_confirmado', l.gramos_confirmado,
                                                              'fuera_confirmado', l.fuera_confirmado) order by l.producto_id)
                                                       from public.inv_conteo_lineas l where l.envio_id = e.id), '[]'::jsonb)
                                                     else '[]'::jsonb end)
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

commit;
