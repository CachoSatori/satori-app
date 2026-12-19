-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 287 · Conteo: el catálogo del aparato manda el contenido del paquete                    ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Incidente en prod, 14-dic (conteo de Cocina): en artículos que se cuentan por paquete (unidad «ud» o «litro» con
-- unidad_base g/ml y contenido_base, p. ej. 5000) el personal tecleó GRAMOS (22 540 en vez de 4,508 paquetes). La
-- tablet mostraba solo «ud», sin decir de cuánto es el paquete, porque `_inv_conteo_catalogo` no mandaba esos campos.
--
-- Arreglo: cada producto del catálogo para contar suma `unidad_base` y `contenido_base` (columnas de la 222). Con eso la
-- pantalla muestra «ud · 5 kg» y pregunta «¿Contaste en gramos?» cuando el número no tiene sentido como paquetes.
-- No es stock, costo, proveedor ni precio (sigue la lista blanca de la 244/247).
--
-- Reemplaza SOLO `_inv_conteo_catalogo` (cuerpo de la 267 + las dos claves marcadas «285» dentro del
-- cuerpo: era su número de origen y el cuerpo no se toca al renumerar, para que su md5 no cambie). Guarda md5 sobre el cuerpo
-- VIVO sin espacios (417866196c2e0d91741f0a1e8bac9b97, leído el 19-dic en PROD en solo lectura con ledger 284, igual al de staging y al del
-- repo). Misma firma: permisos sin cambio (anon sigue sin acceso directo; la llaman inv_aparato_catalogo e
-- inv_conteo_catalogo, que no cambian). Sin DDL de tablas, sin datos, sin Caja (cash_movements, I5), sin sagrados, sin pg_net.
-- Vuelta atrás: scripts/sql/287_rollback.sql (vuelve EXACTO a la 267). Pruebas: scripts/sql/287_pruebas.sql y
-- supabase/migraciones287.test.ts.
-- Renumerada de 285 a 287 el 19-dic (R16: la 286 entró antes a prod con #591). Cuerpo idéntico al de la 285.

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda287$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = '_inv_conteo_catalogo') is distinct from '417866196c2e0d91741f0a1e8bac9b97' then
    raise exception '287: public._inv_conteo_catalogo no es la de la 267 (md5 distinto): se para sin tocar nada';
  end if;
end $guarda287$;

-- ── 1. Catálogo: cada producto con su contenido (cuerpo de la 267 + las claves «285») ──────────────────────────────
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

commit;
