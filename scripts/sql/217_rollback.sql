-- 217_rollback · vuelta atrás de la mig 217 (gasto por proveedor). Una transacción. NO borra el .sql de la 217 del repo
-- (regla 10). Restaura, LETRA POR LETRA, `inv_cola` de la 214 y `fe_gastos_por_cuenta` de la 212, y saca las funciones
-- nuevas. CONSERVA las tablas `fe_emisor_gasto` y `fe_emisor_gasto_pase` (decisiones de personas; reaplicar la 217 las
-- reusa). Sin las funciones nuevas, las líneas de un emisor de gasto vuelven a la cola como pendientes.
-- Se para si hay un pase de lo anterior (D5) vigente: dejaría reglas y artículos dados de baja sin forma de volver.
-- Ritual (regla 7): leer el ref antes de correrlo. Con firma del dueño.
begin;
do $guarda217rb$
declare
  o text;
  h text;
begin
  for o, h in select x.f, x.h from (values
      ('inv_cola',             '38e6c4317d9a7d788547e7d9f9b48262'),
      ('fe_gastos_por_cuenta', '692abc1b7446d81ef19baeec55b9eeb9')) x(f, h) loop
    if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = o) is distinct from h then
      raise exception '217_rollback: public.% no es la de la 217 (md5 distinto): se para sin tocar nada', o;
    end if;
  end loop;
  if exists (select 1 from public.fe_emisor_gasto_pase g where g.vigente) then
    raise exception '217_rollback: hay un pase de lo anterior vigente (fe_emisor_gasto_pase_deshacer primero): se para sin tocar nada';
  end if;
end
$guarda217rb$;
drop function public.fe_emisor_gasto_pase_deshacer(uuid, text);
drop function public.fe_emisor_gasto_pasar_anterior(uuid, boolean);
drop function public.fe_emisor_gasto_deshacer(uuid, text);
drop function public._fe_emisor_gasto_pase_revertir(uuid, text);
drop function public.fe_emisor_gasto_confirmar(text, text, text, text);
drop function public._fe_emisor_gasto_alcance(text, text);
-- ── inv_cola (214) ──
create or replace function public.inv_cola(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_hoy  date := (now() at time zone 'America/Costa_Rica')::date;
  v_conc jsonb;
  v_res  jsonb;
  v_corte timestamptz := public.fe_corte_historico();   -- 209
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 400);
  with locs as (
    select l.id from public.locations l where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id)
  ), lin as (
    select c.location_id as loc, c.emisor_cedula as prov, c.clave, c.tipo, c.moneda, c.tipo_cambio, c.id as cid,   -- 212: cid
           (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
           x.emisor_nombre, l.numero_linea, l.codigo_comercial, l.cabys, l.detalle, l.cantidad,
           public._inv_unidad(l.unidad, l.unidad_comercial) as uni,
           public.fe_clase_linea(l.cabys, l.unidad) as clase, l.unidad as unidad_fe,                                 -- 211: con la unidad cruda
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63,       -- 211: D5, una por una
           coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,
           -- 214: desde el corte (firma del dueño, 30-nov) = pendiente; antes = histórico. Sin fecha legible, la de llegada
           coalesce(c.fecha_emision, x.recibido_en) >= v_corte as desde_corte
      from public.fe_comprobantes_pl c
      join locs on locs.id = c.location_id
      join public.fe_comprobantes x on x.id = c.id
      join public.fe_lineas l on l.comprobante_id = c.id
     where c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito') and c.emisor_cedula is not null
  ), lk as (
    select lin.*, public._inv_llave(lin.codigo_comercial, lin.cabys, lin.detalle, lin.uni) as llave from lin
  ), nsx as (
    -- 212: notas de crédito unidas que nunca mueven stock (ajuste de precio, anula —sale la compra—, informativa)
    select distinct x.nota_id from public._fe_notas(null, null) x
     where x.nota_tipo = 'nota_credito' and x.vinculo in ('unida', 'historica') and x.efecto in ('ajuste_precio', 'anula', 'sin_efecto')
  ), es as (
    -- 211: emisores confirmados como proveedor de servicios en el local: sus líneas de servicio toman la cuenta del emisor
    select e.location_id, e.cedula from public.fe_emisor_servicio e where e.vigente and e.es_servicio
  ), sin as (
    select lk.* from lk
     where not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       -- 211: la línea de servicio de un emisor confirmado ya tiene cuenta (la del emisor); la división 63 sigue una por una
       and not (lk.clase is not null and not lk.div63
                and exists (select 1 from es where es.location_id = lk.loc and es.cedula = lk.prov))
       -- 212: la línea de una NC que no mueve stock no se ofrece como «producto nuevo»
       and not (lk.tipo = 'nota_credito' and exists (select 1 from nsx where nsx.nota_id = lk.cid))
  ), grupos as (
    select s.loc, s.prov, s.llave, count(*) as n, max(s.fecha) as ultima_fecha,
           (array_agg(jsonb_build_object('emisor_nombre', s.emisor_nombre, 'codigo', nullif(btrim(coalesce(s.codigo_comercial, '')), ''),
                                         'cabys', s.cabys, 'detalle', s.detalle, 'unidad', s.uni, 'cantidad', s.cantidad,
                                         'moneda', s.moneda, 'costo_linea', case when s.cantidad > 0 and s.sub > 0 then round(s.sub / s.cantidad, 6) end,
                                         'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha,
                                         'clase', s.clase, 'unidad_fe', s.unidad_fe)   -- 211
                      order by (s.tipo = 'nota_credito'), s.fecha desc, s.clave desc, s.numero_linea))[1] as ej
      from sin s
     where s.desde_corte   -- 214: solo las líneas desde el corte son pendientes
     group by s.loc, s.prov, s.llave
  ), hist as (
    -- 214 (D6): líneas anteriores al corte sin asociar, aparte (plegadas en la pantalla). Solo facturas, tiquetes y
    -- facturas de compra: sirven para la serie de precios; una NC no entra al promedio (decisión de la 208)
    select s.loc, s.prov, s.llave, count(*) as n, max(s.fecha) as ultima_fecha,
           (array_agg(jsonb_build_object('emisor_nombre', s.emisor_nombre, 'codigo', nullif(btrim(coalesce(s.codigo_comercial, '')), ''),
                                         'cabys', s.cabys, 'detalle', s.detalle, 'unidad', s.uni, 'cantidad', s.cantidad,
                                         'moneda', s.moneda, 'costo_linea', case when s.cantidad > 0 and s.sub > 0 then round(s.sub / s.cantidad, 6) end,
                                         'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha,
                                         'clase', s.clase, 'unidad_fe', s.unidad_fe)
                      order by s.fecha desc nulls last, s.clave desc, s.numero_linea))[1] as ej
      from sin s
     where not s.desde_corte and s.tipo in ('factura', 'tiquete', 'factura_compra')
     group by s.loc, s.prov, s.llave
  ), fotos as (
    select r ->> 'location_id' as loc, (r ->> 'document_id')::uuid as doc, (r ->> 'indice')::int as idx, r, it.v as item, it.i - 1 as item_i
      from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) r
      join public.documents d on d.id = (r ->> 'document_id')::uuid
      cross join lateral (select case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos' -> (r ->> 'indice')::int
                                      when (r ->> 'indice')::int = 0 then d.raw_json end as el) e
      cross join lateral jsonb_array_elements(case when jsonb_typeof(e.el -> 'items') = 'array' then e.el -> 'items' else '[]'::jsonb end)
           with ordinality it(v, i)
     where r ->> 'estado' in ('recibo_sin_fe', 'falta_fe_vencida') and r ->> 'location_id' is not null
       -- 209: una foto anterior al corte que esperaba una FE («falta FE», con las vencidas) no se ofrece: su FE histórica
       -- nunca se cruza con ella (doble costo). Un «recibo sin FE» (proveedor que no emite FE) sigue entrando (dueño, 30-nov)
       and (r ->> 'estado' = 'recibo_sin_fe' or d.created_at >= v_corte)
       and not exists (select 1 from public.inv_foto_lineas f where f.document_id = (r ->> 'document_id')::uuid
                         and f.indice = (r ->> 'indice')::int and f.item = it.i - 1)
  )
  select jsonb_build_object(
    'hoy', v_hoy, 'rol', v_rol,
    'grupos', coalesce((select jsonb_agg(g.ej || jsonb_build_object(
                 'location_id', g.loc, 'proveedor', g.prov, 'llave', g.llave, 'lineas', g.n, 'ultima_fecha', g.ultima_fecha,
                 'antecedentes', coalesce((select jsonb_agg(jsonb_build_object('unidad', a.unidad, 'factor', a.factor,
                                                   'producto_id', a.producto_id, 'producto', p.nombre, 'producto_unidad', p.unidad)
                                                   order by a.unidad, a.id)
                                             from public.inv_linea_producto a join public.inv_productos p on p.id = a.producto_id
                                            where a.vigente and a.location_id = g.loc and a.proveedor = g.prov
                                              and g.ej ->> 'codigo' is not null and a.codigo_comercial = g.ej ->> 'codigo'
                                              and a.unidad <> g.ej ->> 'unidad'), '[]'::jsonb))
                 order by g.n desc, g.ultima_fecha desc, g.loc, g.prov, g.llave) from grupos g), '[]'::jsonb),
    -- 214 (D6): histórico, sin antecedentes (no se resuelve desde ahí); la más reciente primero
    'historico', coalesce((select jsonb_agg(h.ej || jsonb_build_object(
                 'location_id', h.loc, 'proveedor', h.prov, 'llave', h.llave, 'lineas', h.n, 'ultima_fecha', h.ultima_fecha)
                 order by h.ultima_fecha desc nulls last, h.n desc, h.loc, h.prov, h.llave) from hist h), '[]'::jsonb),
    'fotos', coalesce((select jsonb_agg(jsonb_build_object(
                 'location_id', f.loc, 'document_id', f.doc, 'indice', f.idx, 'item', f.item_i, 'estado', f.r ->> 'estado',
                 'proveedor', f.r ->> 'proveedor', 'fecha', f.r ->> 'fecha', 'moneda', f.r ->> 'moneda',
                 'descripcion', f.item ->> 'descripcion', 'codigo', f.item ->> 'codigo', 'unidad', f.item ->> 'unidad',
                 'cantidad', public.fe_num(f.item ->> 'cantidad'), 'precio_unitario', public.fe_num(f.item ->> 'precio_unitario'),
                 'total', public.fe_num(f.item ->> 'total'))
                 order by f.r ->> 'fecha' desc, f.doc, f.idx, f.item_i) from fotos f), '[]'::jsonb),
    'a_confirmar', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', m.id, 'estado', m.estado, 'location_id', m.location_id, 'producto_id', m.producto_id, 'producto', p.nombre, 'unidad', p.unidad,
                 'fecha', m.fecha, 'proveedor_nombre', m.proveedor_nombre, 'origen', m.origen, 'cantidad', m.cantidad,
                 'cantidad_original', m.cantidad_original, 'unidad_original', m.unidad_original, 'factor', m.factor_usado,
                 'costo_crc', m.costo_crc,
                 'ultimo_crc', (select u.costo_crc from public.inv_movimientos u where u.producto_id = m.producto_id and u.tipo = 'compra'
                                  and u.estado = 'vigente' order by u.fecha desc, u.creado_en desc, u.id desc limit 1),
                 'motivo', m.motivo_estado,
                 -- la llave de la regla (solo FE), para corregir el factor desde la misma tarjeta
                 'regla_proveedor', rg.proveedor, 'regla_codigo', rg.codigo_comercial, 'regla_cabys', rg.cabys,
                 'regla_detalle', rg.detalle_norm, 'regla_unidad', rg.unidad) order by m.fecha desc, m.id)
               from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
               left join public.inv_linea_producto rg on m.origen = 'fe' and rg.id = m.regla_id
              where m.estado in ('a_confirmar', 'sin_documento') and m.location_id in (select id from locs)), '[]'::jsonb),
    'sin_cantidad', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle)
                 order by lk.fecha desc, lk.clave, lk.numero_linea)
               from lk where lk.tipo <> 'nota_debito' and not (lk.cantidad > 0 and lk.sub > 0)
                 and exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc
                               and r.proveedor = lk.prov and r.llave = lk.llave)), '[]'::jsonb),
    -- 211 (M2): líneas con regla de una FE sin fecha legible: no entran al costo hasta corregirla
    'sin_fecha', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle)
                 order by lk.clave, lk.numero_linea)
               from lk where lk.fecha is null
                 and exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc
                               and r.proveedor = lk.prov and r.llave = lk.llave)), '[]'::jsonb),
    -- 211 (hallazgo 265): líneas con regla cuyo costo por unidad del producto redondea a 0 (6 decimales): sincronizar
    -- las salta en vez de abortar el local entero; se corrigen cambiando el factor
    'costo_cero', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle,
                 'factor', r.factor, 'producto_id', r.producto_id)
                 order by lk.fecha desc nulls last, lk.clave, lk.numero_linea)
               from lk join public.inv_linea_producto r on r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave
              where lk.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito') and lk.cantidad > 0 and lk.sub > 0
                -- prefiltro exacto: factor ≤ 100000 (check de inv_linea_producto), así que con sub/cantidad ≥ 0,05 el
                -- costo es ≥ 0,0000005 y no redondea a 0; deja pocas líneas para el join con las reglas
                and lk.sub < 0.05 * lk.cantidad
                and round(lk.sub / (lk.cantidad * r.factor), 6) <= 0), '[]'::jsonb),
    -- 211 (D11): reglas vigentes a PRODUCTO sobre líneas que Hacienda clasifica como servicio: nada cambia solo, owner o
    -- contador las pasan a cuenta con «Cambiar» (inv_linea_resolver con la llave de la regla)
    'servicios_producto', coalesce((select jsonb_agg(jsonb_build_object('location_id', r.location_id, 'proveedor', r.proveedor,
                 'emisor_nombre', z.emisor_nombre, 'producto_id', r.producto_id, 'producto', p.nombre, 'clase', z.clase,
                 'lineas', z.n, 'regla_codigo', r.codigo_comercial, 'regla_cabys', r.cabys, 'regla_detalle', r.detalle_norm,
                 'regla_unidad', r.unidad)
                 order by r.location_id, z.emisor_nombre, p.nombre, r.id)
               from (select lk.loc, lk.prov, lk.llave, min(lk.clase) as clase, count(*) as n, max(lk.emisor_nombre) as emisor_nombre
                       from lk where lk.clase is not null group by lk.loc, lk.prov, lk.llave) z
               join public.inv_linea_producto r on r.vigente and r.location_id = z.loc and r.proveedor = z.prov and r.llave = z.llave
               join public.inv_productos p on p.id = r.producto_id), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'location_id', p.location_id, 'nombre', p.nombre,
                 'unidad', p.unidad, 'area', p.area, 'categoria', p.categoria, 'cuenta_pl', p.cuenta_pl)
                 order by p.location_id, lower(p.nombre), p.id)
               from public.inv_productos p where p.activo and p.location_id in (select id from locs)), '[]'::jsonb),
    'cuentas', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'tipo', c.tipo,
                 'finance_account_id', c.finance_account_id) order by c.orden, c.id)
               from public.pl_cuentas c where c.activo), '[]'::jsonb))
    into v_res;
  return v_res;
end;
$function$;
revoke all on function public.inv_cola(text) from public, anon, authenticated;
grant execute on function public.inv_cola(text) to authenticated;
comment on function public.inv_cola(text) is
  'Mig 214. Cola de compras: grupos = líneas sin asociar desde el corte FE (pendientes); historico = las anteriores al corte (facturas, tiquetes y facturas de compra), aparte (D6). Owner, contador y el manager de su local.';
-- ── fe_gastos_por_cuenta (212) ──
create or replace function public.fe_gastos_por_cuenta(p_local text, p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_locs text[] := array(select l.id from public.locations l where public._fe211_puede_local(l.id));   -- ronda 4
  v_res  jsonb;
  v_nc_sin boolean;   -- 212 (P2)
begin
  if v_rol is null or (p_local is not null and not public._fe211_puede_local(p_local)) then   -- ronda 4
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 400 then
    raise exception 'fe_gastos_por_cuenta: período inválido (máximo 400 días)' using errcode = '22023';
  end if;
  -- 212 (P2): ¿alguna línea de NC del período sin cuenta propia (ni producto, ni regla, ni emisor de servicio)? Solo
  -- entonces hace falta _fe_notas (heredar la cuenta de su factura, D6); si no, el resultado es el mismo sin llamarla
  select exists (
    select 1
      from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
     cross join lateral (select public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave,
                                public.fe_clase_linea(l.cabys, l.unidad) as clase,
                                regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63) k
     where c.tipo = 'nota_credito' and c.location_id = any (v_locs) and (p_local is null or c.location_id = p_local)
       and c.fecha_emision is not null
       and (c.fecha_emision at time zone 'America/Costa_Rica')::date between p_desde and p_hasta
       and not exists (select 1 from public.inv_linea_producto rp
                        where rp.vigente and rp.location_id = c.location_id and rp.proveedor = c.emisor_cedula and rp.llave = k.llave)
       and not exists (select 1 from public.fe_linea_cuenta rc
                        where rc.vigente and rc.location_id = c.location_id and rc.proveedor = c.emisor_cedula and rc.llave = k.llave)
       and not (k.clase is not null and not k.div63
                and exists (select 1 from public.fe_emisor_servicio es
                             where es.vigente and es.es_servicio and es.location_id = c.location_id and es.cedula = c.emisor_cedula))
  ) into v_nc_sin;
  with nx as materialized (
    -- 212 (D6): nota de crédito → su factura (una; la primera si se repartió), para heredar la cuenta
    select distinct on (x.nota_id) x.nota_id, x.factura_id from public._fe_notas(null, null) x
     where v_nc_sin   -- 212 (P2): sin NC sin cuenta en el período, no se llama
       and x.nota_tipo = 'nota_credito' and x.vinculo in ('unida', 'historica') and x.factura_id is not null
     order by x.nota_id, x.factura_id
  ), lin as materialized (
    -- la llave y la clase se calculan UNA vez por línea (R39)
    select c.id as cid, c.location_id as loc, c.emisor_cedula as ced, c.tipo,   -- 212: cid
           round(coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0), 0) * c.tipo_cambio
                 * case when c.tipo = 'nota_credito' then -1 else 1 end, 2) as monto,
           public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave,
           public.fe_clase_linea(l.cabys, l.unidad) as clase,
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63,
           true as en_periodo   -- 212
      from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
     where c.location_id = any (v_locs) and (p_local is null or c.location_id = p_local)
       and c.fecha_emision is not null
       and (c.fecha_emision at time zone 'America/Costa_Rica')::date between p_desde and p_hasta
    union all
    -- 212 (D6): las líneas de la factura de cada NC del período (de cualquier fecha), solo para repartir su cuenta
    select c.id, c.location_id, c.emisor_cedula, c.tipo,
           round(coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0), 0) * c.tipo_cambio, 2),
           public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)),
           public.fe_clase_linea(l.cabys, l.unidad),
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%',
           false
      from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
     where c.id in (select nx.factura_id from nx
                     where nx.nota_id in (select c2.id from public.fe_comprobantes_pl c2
                                           where c2.tipo = 'nota_credito' and c2.location_id = any (v_locs)
                                             and (p_local is null or c2.location_id = p_local) and c2.fecha_emision is not null
                                             and (c2.fecha_emision at time zone 'America/Costa_Rica')::date between p_desde and p_hasta))
  ), res0 as (
    select lin.cid, lin.tipo, lin.en_periodo, lin.monto,
           case when rp.id is not null then 'producto' when rc.id is not null then 'regla'
                when lin.clase is not null and not lin.div63 and es.id is not null then 'emisor' else 'sin_cuenta' end as origen,
           coalesce(p.cuenta_pl, rc.cuenta_pl, case when lin.clase is not null and not lin.div63 then es.cuenta_pl end) as cuenta
      from lin
      left join public.inv_linea_producto rp on rp.vigente and rp.location_id = lin.loc and rp.proveedor = lin.ced and rp.llave = lin.llave
      left join public.inv_productos p on p.id = rp.producto_id
      left join public.fe_linea_cuenta rc on rp.id is null and rc.vigente and rc.location_id = lin.loc and rc.proveedor = lin.ced and rc.llave = lin.llave
      left join public.fe_emisor_servicio es on es.vigente and es.es_servicio and es.location_id = lin.loc and es.cedula = lin.ced
  ), peso as (
    -- 212 (D6): cómo se reparte cada factura entre sus cuentas (por monto sin IVA de sus líneas con cuenta)
    select r.cid as fid, r.cuenta, sum(r.monto) / nullif(sum(sum(r.monto)) over (partition by r.cid), 0) as peso
      from res0 r
     where not r.en_periodo and r.cuenta is not null and r.monto > 0
     group by r.cid, r.cuenta
  ), res as (
    select res0.monto, res0.origen, res0.cuenta
      from res0
     where res0.en_periodo
       and not (res0.origen = 'sin_cuenta' and res0.tipo = 'nota_credito'
                and exists (select 1 from nx join peso on peso.fid = nx.factura_id where nx.nota_id = res0.cid))
    union all
    -- 212 (D6): línea de NC sin cuenta propia → hereda las cuentas de su factura, en proporción
    select res0.monto * peso.peso, 'heredada', peso.cuenta
      from res0 join nx on nx.nota_id = res0.cid join peso on peso.fid = nx.factura_id
     where res0.en_periodo and res0.origen = 'sin_cuenta' and res0.tipo = 'nota_credito'
  ), agg as (
    select res.cuenta, res.origen, round(sum(res.monto), 2) as monto, count(*) as lineas from res group by res.cuenta, res.origen
  )
  select jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'local', p_local,
           'total_crc', coalesce((select sum(a.monto) from agg a), 0),
           'cuentas', coalesce(jsonb_agg(jsonb_build_object('cuenta', a.cuenta, 'nombre', k.nombre, 'origen', a.origen,
                                                            'monto_crc', a.monto, 'lineas', a.lineas)
                                         order by a.cuenta nulls last, a.origen), '[]'::jsonb))
    into v_res
    from agg a left join public.pl_cuentas k on k.id = a.cuenta;
  return v_res;
end;
$function$;
revoke all on function public.fe_gastos_por_cuenta(text, date, date) from public, anon, authenticated;
grant execute on function public.fe_gastos_por_cuenta(text, date, date) to authenticated;
commit;
