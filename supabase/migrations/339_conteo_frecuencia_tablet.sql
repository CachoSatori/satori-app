-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 339 · Qué se cuenta y cada cuánto, parte 4: la lista de la tablet dice qué no toca       ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Va DESPUÉS de la 338 (el cierre ya usa la regla) y de la 323 (la lista para contar): la guarda lo exige.
-- La tablet no decide la regla. `_inv_conteo_catalogo` suma una clave, y sale de lo mismo que lee el cierre (_inv_frecuencia_tramos y _inv_frecuencia_toca):
--   no_tocan: [{fecha, productos: [{id, nunca, proxima}]}]   -- la fecha de conteo de hoy y la que sigue (la tablet puede quedar sin señal)
--   · nunca = no se cuenta · proxima = la próxima fecha de conteo en que toca (null si en 70 días no toca).
--   · Solo productos que están en un lugar de esa área. Un producto que no viene, toca.
--   · Si en el área nadie tiene (ni va a tener) otra frecuencia que semanal, la clave no viaja: la respuesta es, letra por letra, la de antes.
--   · No dice nada de lo contado: ni números, ni si había uno (reconteo a ciegas, 323).
-- Una sola función reemplazada (una línea) y una interna nueva, sin permiso para la app. La app vieja no lee la clave. No escribe ningún dato.
-- Sin caja (I5), pagos ni sagrados. Sin pg_net ni cron. Vuelta atrás: scripts/sql/339_rollback.sql. Pruebas: scripts/sql/339_pruebas.py.
-- PASE: docs/pases/PASE-339-frecuencia-tablet.md.

begin;

-- ── 0. Guarda ──
do $guarda339$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._inv_conteo_catalogo(text,text)', '012eb007c979dbd45da859861311e307'),        -- 323
      ('public._inv_cierre_resumen(text,text,date)', '47801d572e6c009eede429f30b4e73d8'),    -- 338
      ('public._inv_frecuencia_toca(text,date)', 'ddea82b44f5ea6f4ad8ce7fcab358570'),        -- 337
      ('public._inv_frecuencia_tramos(text,uuid)', 'ad7c36e9224a0573b8d9cd280d8830e3')) f(sig, huella)  -- 337
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '339: no son las esperadas (falta la 323 o la 338, o alguien las cambió): %. Se para sin tocar nada', v;
  end if;
  if to_regprocedure('public._inv_conteo_no_tocan(text,text,date)') is not null then
    raise exception '339: _inv_conteo_no_tocan ya existe: se para sin tocar nada';
  end if;
end $guarda339$;

-- ── 1. Lo que no toca ──
create function public._inv_conteo_no_tocan(p_local text, p_area text, p_fecha date)
returns jsonb language sql stable security definer set search_path = public, pg_temp set jit = off as $$
  with tr as materialized (   -- los tramos se arman una sola vez; solo productos que están hoy en algún lugar del área
    select t.producto_id, t.frecuencia, t.desde, t.hasta from public._inv_frecuencia_tramos(p_local) t
     where t.hasta > p_fecha and exists (
       select 1 from public.inv_producto_lugar pl join public.inv_lugares l on l.id = pl.lugar_id join public.inv_productos p on p.id = pl.producto_id
        where pl.producto_id = t.producto_id and pl.activo and p.activo and l.location_id = p_local and l.area = p_area and l.baja_en is null)),
  pr as materialized (select distinct tr.producto_id from tr where tr.frecuencia <> 'semanal'),
  cal as materialized (select p_fecha + i as f from generate_series(0, 70) i where public._inv_conteo_fecha(p_fecha + i) = p_fecha + i),   -- las fechas de conteo que vienen
  dia as (
    select pr.producto_id, cal.f, coalesce(tr.frecuencia, 'semanal') as frecuencia, public._inv_frecuencia_toca(coalesce(tr.frecuencia, 'semanal'), cal.f) as toca
      from pr cross join cal left join tr on tr.producto_id = pr.producto_id and cal.f >= tr.desde and cal.f < tr.hasta),
  x as materialized (
    select dia.*, min(dia.f) filter (where dia.toca) over (partition by dia.producto_id order by dia.f rows between 1 following and unbounded following) as proxima from dia)
  select case when exists (select 1 from pr) then jsonb_build_object('no_tocan', (
      select jsonb_agg(jsonb_build_object('fecha', c.f, 'productos', coalesce((
               select jsonb_agg(jsonb_build_object('id', x.producto_id, 'nunca', x.frecuencia = 'nunca', 'proxima', x.proxima) order by x.producto_id)
                 from x where x.f = c.f and not x.toca), '[]'::jsonb)) order by c.f)
        from (select cal.f from cal order by cal.f limit 2) c)) else '{}'::jsonb end
$$;
revoke all on function public._inv_conteo_no_tocan(text, text, date) from public, anon, authenticated;

-- ── 2. Lista para contar (cuerpo de la 323 + «339») ──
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
       where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb))
    || public._inv_conteo_no_tocan(p_local, p_area, v_fecha);   -- 339: lo que ese día no se pide (sin reglas, nada)
end $$;

commit;
