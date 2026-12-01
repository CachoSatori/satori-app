-- 210_rollback · vuelve inv_compras_sincronizar e inv_avisos_precio a los cuerpos de la 208, tal cual (letra por letra; lo cuida
-- src/shared/api/invCompras.contrato210.test.ts). No hay tablas ni índices que sacar. Con firma del dueño, en una
-- transacción, y en el mismo momento un PR que saca 210_inv_costos_rendimiento.sql de main (si queda, Branching la
-- reaplica). Después: md5(regexp_replace(prosrc, '\s', '', 'g')) = '6ca4ff661d71ce34ab0521a180b20783' (sincronizar) y
-- '1d804c8448c4d97e3bb69ee4118e5db1' (avisos). El analyze de la 210 no se deshace (solo estadísticas).
begin;
create or replace function public.inv_compras_sincronizar(p_local text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_loc  text;
  r      record;
  v_cant numeric;
  v_cost numeric;
  v_crc  numeric;
  v_ult  numeric;
  v_est  text;
  v_key  text;
  v_keys text[];
  v_conc jsonb;
  v_n    int;
  v_n2   int;
  v_ins  int := 0;
  v_rem  int := 0;
  v_conf int := 0;
  v_rev  int := 0;
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  for v_loc in select l.id from public.locations l
                where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id) order by l.id loop
    perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_loc, 208));
    v_keys := '{}';
    for r in
      select c.id as cid, c.clave, c.tipo, c.moneda, c.tipo_cambio, c.emisor_cedula,
             (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
             (select x.emisor_nombre from public.fe_comprobantes x where x.id = c.id) as emisor_nombre,
             l.numero_linea, l.cantidad, l.unidad, l.unidad_comercial,
             coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,
             coalesce(l.impuesto_neto, l.impuesto_monto, 0) as imp,
             rg.id as regla_id, rg.producto_id, rg.factor
        from public.fe_comprobantes_pl c
        join public.fe_lineas l on l.comprobante_id = c.id
        join public.inv_linea_producto rg
          on rg.vigente and rg.location_id = v_loc and rg.proveedor = c.emisor_cedula
         and rg.llave = public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))
       where c.location_id = v_loc and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito')
         and c.emisor_cedula is not null
         and l.cantidad > 0 and coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) > 0
       order by c.fecha_emision, c.clave, l.numero_linea
    loop
      v_key := 'fe:' || r.clave || ':' || r.numero_linea || ':r' || r.regla_id;
      v_keys := v_keys || v_key;
      v_cant := r.cantidad * r.factor;
      v_cost := round(r.sub / v_cant, 6);
      if exists (select 1 from public.inv_movimientos m where m.idem_key = v_key) then
        -- ya estaba: si había quedado afuera porque el comprobante salió y volvió, vuelve a contar
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'volvio', estado_por = v_uid, estado_en = now()
         where m.idem_key = v_key and m.estado = 'reemplazado' and m.motivo_estado = 'fuera'
           and not exists (select 1 from public.inv_movimientos o where o.origen_linea = m.origen_linea and o.estado <> 'reemplazado');
        get diagnostics v_n = row_count;
        v_rev := v_rev + v_n;
        continue;
      end if;
      -- la línea tenía otro movimiento (otra regla): queda reemplazado antes de insertar el nuevo
      update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'regla_nueva', estado_por = v_uid, estado_en = now()
       where m.origen_linea = 'fe:' || r.clave || ':' || r.numero_linea and m.estado <> 'reemplazado';
      get diagnostics v_n = row_count;
      v_rem := v_rem + v_n;
      v_crc := round(v_cost * r.tipo_cambio, 6);
      select m.costo_crc into v_ult from public.inv_movimientos m
       where m.producto_id = r.producto_id and m.tipo = 'compra' and m.estado = 'vigente'
       order by m.fecha desc, m.creado_en desc, m.id desc limit 1;
      v_est := case when v_ult is not null and (v_crc > v_ult * 3 or v_crc * 3 < v_ult) then 'a_confirmar' else 'vigente' end;
      insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, impuesto_unitario, moneda,
                                          tipo_cambio, fecha, recibido_en, proveedor, proveedor_nombre, origen, origen_linea,
                                          idem_key, fe_comprobante_id, fe_numero_linea, regla_id, factor_usado,
                                          cantidad_original, unidad_original, estado, motivo_estado, creado_por)
      values (v_loc, case when r.tipo = 'nota_credito' then 'nc' else 'compra' end, r.producto_id,
              case when r.tipo = 'nota_credito' then -v_cant else v_cant end, v_cost, round(r.imp / v_cant, 6), r.moneda,
              r.tipo_cambio, r.fecha, null::timestamptz, r.emisor_cedula, r.emisor_nombre, 'fe', 'fe:' || r.clave || ':' || r.numero_linea,
              v_key, r.cid, r.numero_linea, r.regla_id, r.factor, r.cantidad,
              public._inv_unidad(r.unidad, r.unidad_comercial), v_est,
              case when v_est = 'a_confirmar' then 'factor: el costo se aleja más de 3 veces del último' end, v_uid);
      v_ins := v_ins + 1;
      if v_est = 'a_confirmar' then v_conf := v_conf + 1; end if;
    end loop;
    -- lo de FE que ya no corresponde (regla cambiada a cuenta o desactivada, comprobante reclasificado o rechazado)
    update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fuera', estado_por = v_uid, estado_en = now()
     where m.location_id = v_loc and m.origen = 'fe' and m.estado <> 'reemplazado' and not (m.idem_key = any (v_keys));
    get diagnostics v_n = row_count;
    v_rem := v_rem + v_n;
    -- foto ↔ FE: solo si hay movimientos de foto en este local
    if exists (select 1 from public.inv_movimientos m where m.location_id = v_loc and m.origen = 'foto') then
      v_conc := public.fe_conciliacion(v_loc, 400);
      with cruzadas as (
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
         where c ->> 'document_id' is not null and c ->> 'estado' in ('conciliada', 'montos_distintos')
           and c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra') and c ->> 'clase' in ('normal', 'otro_local')
      ), fotos as (
        select m.id, m.estado, m.motivo_estado, f.document_id, f.indice,
               exists (select 1 from cruzadas z where z.doc = f.document_id and z.idx = f.indice) as cruzada
          from public.inv_movimientos m join public.inv_foto_lineas f on f.movimiento_id = m.id
         where m.location_id = v_loc and m.origen = 'foto'
      ), a as (
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fe_llego', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and f.cruzada and m.estado <> 'reemplazado' returning 1
      ), b as (
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'fe_descruzada', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and not f.cruzada and m.estado = 'reemplazado' and m.motivo_estado = 'fe_llego' returning 1
      )
      select (select count(*) from a), (select count(*) from b) into v_n, v_n2;
      v_rem := v_rem + v_n;
      v_rev := v_rev + v_n2;
    end if;
  end loop;
  return jsonb_build_object('resultado', 'ok', 'insertados', v_ins, 'reemplazados', v_rem, 'a_confirmar', v_conf, 'revividos', v_rev);
end;
$function$;
revoke all on function public.inv_compras_sincronizar(text) from public, anon, authenticated;
grant execute on function public.inv_compras_sincronizar(text) to authenticated;


create or replace function public.inv_avisos_precio(p_local text default null, p_umbral numeric default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_res jsonb;
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local ven costos' using errcode = '42501';
  end if;
  if p_umbral is null or not (p_umbral > 0 and p_umbral <= 100) then
    raise exception 'inv_avisos_precio: umbral fuera de rango' using errcode = '22023';
  end if;
  with m as (
    select x.* from public.inv_movimientos x
     where x.tipo = 'compra' and x.estado = 'vigente' and (p_local is null or x.location_id = p_local)
       and public._fe_puede_local(x.location_id)
  ), ultima as (
    select distinct on (m.producto_id, m.proveedor) m.*
      from m order by m.producto_id, m.proveedor, m.fecha desc, m.creado_en desc, m.id desc
  ), cmp as (
    select u.*, a.prev, a.n_prev, a.otro_factor
      from ultima u
      cross join lateral (
        select avg(q.costo_crc) as prev, count(*) as n_prev, bool_or(q.factor_usado <> u.factor_usado) as otro_factor
          from (select y.costo_crc, y.factor_usado from m y
                 where y.producto_id = u.producto_id and y.proveedor = u.proveedor and y.id <> u.id
                   and (y.fecha, y.creado_en, y.id) < (u.fecha, u.creado_en, u.id)
                 order by y.fecha desc, y.creado_en desc, y.id desc limit 3) q) a
  ), av as (
    select c.*, p.nombre, p.unidad,
           round((c.costo_crc - c.prev) / c.prev * 100, 1) as pct,
           (select coalesce(sum(z.cantidad), 0) from m z where z.producto_id = c.producto_id and z.fecha > v_hoy - 30) as cant30
      from cmp c join public.inv_productos p on p.id = c.producto_id
     where c.n_prev > 0 and not c.otro_factor and c.prev > 0
       and abs(c.costo_crc - c.prev) / c.prev * 100 > p_umbral
       and not exists (select 1 from public.inv_avisos_vistos v where v.movimiento_id = c.id)
  )
  select jsonb_build_object('hoy', v_hoy, 'umbral', p_umbral, 'avisos', coalesce(jsonb_agg(jsonb_build_object(
           'movimiento_id', a.id, 'location_id', a.location_id, 'producto_id', a.producto_id, 'producto', a.nombre,
           'unidad', a.unidad, 'proveedor', a.proveedor, 'proveedor_nombre', a.proveedor_nombre, 'fecha', a.fecha,
           'antes', round(a.prev, 6), 'despues', a.costo_crc, 'pct', a.pct, 'sentido', case when a.costo_crc > a.prev then 'suba' else 'baja' end,
           'cantidad_30d', a.cant30, 'impacto_mensual', round((a.costo_crc - a.prev) * a.cant30, 2))
           order by abs((a.costo_crc - a.prev) * a.cant30) desc, lower(a.nombre), a.id), '[]'::jsonb))
    into v_res
    from av a;
  return v_res;
end;
$function$;
revoke all on function public.inv_avisos_precio(text, numeric) from public, anon, authenticated;
grant execute on function public.inv_avisos_precio(text, numeric) to authenticated;
commit;
