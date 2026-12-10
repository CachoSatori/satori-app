-- 242_rollback · vuelta atrás de la mig 242 (factor de una compra, servicio revisado, FE sin receptor). Una transacción.
-- NO borra el .sql de la 242 del repo (regla 10). Restaura, LETRA POR LETRA, `inv_compras_sincronizar` de la 226,
-- `inv_cola` de la 217 y la vista `fe_comprobantes_pl` de la 207, y saca las funciones nuevas. CONSERVA las tablas
-- `inv_factor_compra`, `inv_servicio_producto_revisado` y `fe_emisor_sin_receptor` (decisiones de personas; reaplicar
-- la 242 las reusa). Efecto: (1) las compras que tenían «factor solo para esta compra» vuelven a «a confirmar» con el
-- factor de la regla; (2) las reglas revisadas vuelven a «Servicios asociados
-- a un producto»; (3) los comprobantes sin receptor salen del P&L (las decisiones de gasto por proveedor que creó la 242
-- quedan, sin efecto: esos comprobantes ya no están en fe_comprobantes_pl). Nada de Caja.
-- Ronda 2: antes de restaurar, las compras con «factor solo para esta compra» vigente vuelven a «a confirmar» con el factor
-- de la regla (la sincronización de la 226 no las revive sola) y ese factor deja de aplicarse.
-- Ritual (regla 7): leer el ref antes de correrlo. Con firma del dueño.
begin;
do $guarda242rb$
declare
  o text;
  h text;
begin
  for o, h in select x.f, x.h from (values
      ('inv_compras_sincronizar', 'd7a19b742e90fdfda4e40131eecd4d30'),
      ('inv_cola',                '90ba31dc3927a61cc853629a96cc6eae')) x(f, h) loop
    if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = o) is distinct from h then
      raise exception '242_rollback: public.% no es la de la 242 (md5 distinto): se para sin tocar nada', o;
    end if;
  end loop;
  if to_regprocedure('public._fe_sin_receptor_motivo_ok(text)') is null then
    raise exception '242_rollback: la 242 no está: se para sin tocar nada';
  end if;
end
$guarda242rb$;
-- ── ronda 2: compras con «factor solo para esta compra» → vuelven a «a confirmar» con el factor de la regla ──
-- Sin esto, la sincronización de la 226 deja la línea SIN ningún movimiento vigente: la compra corregida queda «fuera»
-- (su llave lleva «:p») y la original quedó «reemplazado» con un motivo que no se revive. Acá: la corregida sale
-- («vuelta_atras_242»), la original vuelve a «a confirmar» (con el factor de su regla, como estaba antes de corregirla)
-- y el factor de esa compra deja de aplicarse. Solo estados (lo único que deja cambiar _inv_movimientos_solo_estado).
update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'vuelta_atras_242', estado_en = now()
  from public.inv_factor_compra f
 where f.vigente and m.idem_key like '%:p' || f.id::text and m.estado <> 'reemplazado';
update public.inv_movimientos m
   set estado = 'a_confirmar', motivo_estado = 'factor: vuelta atrás de la 242 (vuelve con el factor de la regla)', estado_en = now()
  from public.inv_factor_compra f
 where f.vigente and m.id = f.movimiento_id and m.estado = 'reemplazado' and m.motivo_estado = 'factor_compra:' || f.id::text
   and not exists (select 1 from public.inv_movimientos o where o.origen_linea = m.origen_linea and o.estado <> 'reemplazado');
update public.inv_factor_compra f set vigente = false, baja_en = now(), motivo_baja = 'vuelta atrás de la 242' where f.vigente;
drop trigger if exists trg_inv_factor_compra_regla_baja on public.inv_linea_producto;
drop function public._inv_factor_compra_regla_baja();
-- ── la vista (207): primero, porque usa _fe_sin_receptor_motivo_ok ──
create or replace view public.fe_comprobantes_pl with (security_invoker = true) as
select c.id, coalesce(k.location_destino, c.location_id) as location_id, c.clave, c.tipo, c.fecha_emision, c.emisor_cedula,
       c.moneda, c.tipo_cambio, c.total_venta_neta, c.total_impuesto, c.total_comprobante,
       case when c.tipo = 'nota_credito' then -1 else 1 end as signo, c.ref_clave
  from public.fe_comprobantes c
  left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
 where c.estado_parseo = 'ok'
   and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito')
   and not exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado')
   and coalesce(k.clase, 'normal') in ('normal', 'otro_local');
revoke all on public.fe_comprobantes_pl from public, anon, authenticated;
grant select on public.fe_comprobantes_pl to authenticated;
comment on view public.fe_comprobantes_pl is
  'Mig 207. Comprobantes que cuentan para el P&L gerencial (F3 / P&L-mín): sin «otra empresa» ni «personal» (§12.3), sin rechazados por Hacienda, con el local efectivo. Solo lectura.';
drop function public.fe_sin_receptor_quitar(uuid, text);
drop function public.fe_sin_receptor_aceptar(text, text, text, text);
drop function public.fe_sin_receptor();
drop function public._fe_sin_receptor_motivo_ok(text);
drop function public.inv_servicio_producto_revisar(uuid, text);
drop function public.inv_movimiento_factor_compra(uuid, numeric, text);
-- ── inv_cola (217) ──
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
  ), eg as (
    -- 217 (§3.4): emisores de gasto en el local: sus líneas sin regla propia van a la cuenta de la decisión
    select g.id, g.location_id, g.cedula, g.cuenta_pl, g.en, g.rol from public.fe_emisor_gasto g
     where g.vigente and g.location_id in (select id from locs)
  ), sin as (
    select lk.* from lk
     where not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       -- 211: la línea de servicio de un emisor confirmado ya tiene cuenta (la del emisor); la división 63 sigue una por una
       and not (lk.clase is not null and not lk.div63
                and exists (select 1 from es where es.location_id = lk.loc and es.cedula = lk.prov))
       -- 212: la línea de una NC que no mueve stock no se ofrece como «producto nuevo»
       and not (lk.tipo = 'nota_credito' and exists (select 1 from nsx where nsx.nota_id = lk.cid))
       -- 217 (§3.4): la línea de un emisor de gasto ya tiene cuenta (la de la decisión); la división 63 sigue una por una
       and not (not lk.div63 and exists (select 1 from eg where eg.location_id = lk.loc and eg.cedula = lk.prov))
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
    -- 217 (§3.4, D5): decisiones vigentes de gasto por proveedor; reglas_producto = lo que «pasar también lo anterior» tocaría
    'gastos_emisor', coalesce((select jsonb_agg(jsonb_build_object('decision_id', eg.id, 'location_id', eg.location_id,
                 'proveedor', eg.cedula, 'cuenta', eg.cuenta_pl, 'decidido_en', eg.en, 'rol', eg.rol,
                 'emisor_nombre', (select coalesce(x.emisor_nombre, x.emisor_nombre_comercial) from public.fe_comprobantes x
                                    where x.emisor_cedula = eg.cedula order by x.fecha_emision desc nulls last, x.id limit 1),
                 'reglas_producto', (select count(*) from public.inv_linea_producto r
                                      where r.vigente and r.location_id = eg.location_id and r.proveedor = eg.cedula),
                 'pase_id', (select g.id from public.fe_emisor_gasto_pase g
                              where g.vigente and g.location_id = eg.location_id and g.cedula = eg.cedula))
                 order by eg.location_id, eg.cedula) from eg), '[]'::jsonb),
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
  'Mig 217. Cola de compras: grupos = líneas sin asociar desde el corte FE; historico = anteriores al corte (D6); sin las líneas de un emisor de gasto (§3.4); gastos_emisor = decisiones vigentes. Owner, contador y el manager de su local.';
-- ── inv_compras_sincronizar (226) ──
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
  v_cero int := 0;   -- 211 (hallazgo 265)
  v_anul jsonb;      -- 212: factura anulada del todo → «…<clave de la nota>»
  v_dev  jsonb;      -- 212: «nota:línea» de una devolución que calza → tope (cantidad de la nota)
  v_tope numeric;    -- 212
  v_anu  int := 0;   -- 212
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  -- 212 (D3, D4, D7): qué facturas quedaron anuladas por sus notas y qué líneas de NC son devolución, de TODAS las notas
  -- cargadas (unidas o de facturas históricas); UNA llamada a _fe_notas para todos los locales
  with n as materialized (
    select * from public._fe_notas(null, null) x where x.vinculo in ('unida', 'historica')
  )
  select coalesce((select jsonb_object_agg(a.factura_id::text, a.clave_fin)
                     from (select distinct on (n.factura_id) n.factura_id, right(n.nota_clave, 10) as clave_fin from n
                            where n.efecto = 'anula' order by n.factura_id, n.nota_recibido desc, n.nota_id) a), '{}'::jsonb),
         coalesce((select jsonb_object_agg(n.nota_id::text || ':' || (l ->> 'linea'), (l ->> 'tope')::numeric)
                     from n cross join lateral jsonb_array_elements(coalesce(n.lineas, '[]'::jsonb)) l
                    where n.efecto = 'devolucion' and n.nota_tipo = 'nota_credito' and (l ->> 'calza')::boolean
                      and (l ->> 'tope')::numeric > 0), '{}'::jsonb)
    into v_anul, v_dev;
  for v_loc in select l.id from public.locations l
                where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id) order by l.id loop
    perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_loc, 208));
    v_keys := '{}';
    for r in
      -- 210: la llave se calcula UNA vez por línea (CTE materializada), solo de los proveedores con alguna regla vigente
      -- en el local, y recién después se cruza con la regla por (proveedor, llave). Antes el plan la calculaba por cada
      -- par (regla × línea del mismo proveedor): con 33 reglas de un proveedor de ~2900 líneas eran ~95 000 llamadas y
      -- pasaba el statement_timeout (8 s) del rol authenticated. Mismas filas, mismas columnas, mismo orden.
      with lin as materialized (
        select c.id as cid, c.clave, c.tipo, c.moneda, c.tipo_cambio, c.emisor_cedula, c.fecha_emision,
               (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
               l.numero_linea, l.cantidad, l.unidad, l.unidad_comercial,
               coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,
               coalesce(l.impuesto_neto, l.impuesto_monto, 0) as imp,
               public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave
          from public.fe_comprobantes_pl c
          join public.fe_lineas l on l.comprobante_id = c.id
         where c.location_id = v_loc and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito')
           and c.emisor_cedula is not null
           and c.fecha_emision is not null   -- 211 (M2): una FE sin fecha no genera movimiento ni tumba el local (inv_cola.sin_fecha)
           and c.emisor_cedula in (select p.proveedor from public.inv_linea_producto p where p.vigente and p.location_id = v_loc)
           and l.cantidad > 0 and coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) > 0
      )
      select lin.cid, lin.clave, lin.tipo, lin.moneda, lin.tipo_cambio, lin.emisor_cedula, lin.fecha,
             (select x.emisor_nombre from public.fe_comprobantes x where x.id = lin.cid) as emisor_nombre,
             lin.numero_linea, lin.cantidad, lin.unidad, lin.unidad_comercial, lin.sub, lin.imp,
             rg.id as regla_id, rg.producto_id, rg.factor
        from lin
        join public.inv_linea_producto rg
          on rg.vigente and rg.location_id = v_loc and rg.proveedor = lin.emisor_cedula and rg.llave = lin.llave
       order by lin.fecha_emision, lin.clave, lin.numero_linea
    loop
      v_key := 'fe:' || r.clave || ':' || r.numero_linea || ':r' || r.regla_id;
      -- 212 (D3): compra de una factura anulada del todo por sus notas → sale del costo («reemplazado», con la nota) y
      -- no entra; vuelve sola («volvio») cuando deja de estar anulada (nota rechazada, reclasificada o decisión deshecha)
      if r.tipo <> 'nota_credito' and v_anul ? r.cid::text then
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'anulada_nc:' || (v_anul ->> r.cid::text),
               estado_por = v_uid, estado_en = now()
         where m.origen_linea = 'fe:' || r.clave || ':' || r.numero_linea and m.estado <> 'reemplazado';
        get diagnostics v_n = row_count;
        v_anu := v_anu + v_n;
        continue;
      end if;
      v_cant := r.cantidad * r.factor;
      v_cost := round(r.sub / v_cant, 6);
      -- 212 (D4): una línea de NC mueve stock SOLO si es devolución y calza con una línea de su factura; nunca más de lo
      -- comprado (tope). Ajuste de precio, anula, informativa o por decidir: ningún movimiento (el viejo queda «fuera»)
      if r.tipo = 'nota_credito' then
        v_tope := (v_dev ->> (r.cid::text || ':' || r.numero_linea))::numeric;
        if v_tope is null then
          continue;
        end if;
        if v_tope < r.cantidad then
          v_cant := v_tope * r.factor;
          v_key := v_key || ':t' || v_tope::text;
        end if;
      end if;
      -- 211 (hallazgo 265): un costo que redondea a 0 rompía el check de inv_movimientos y abortaba el local entero. Se
      -- salta (no cuenta: su llave no entra a v_keys, así que un movimiento viejo de esa línea queda «fuera») y la lista
      -- inv_cola.costo_cero la muestra para corregir el factor
      if v_cost <= 0 then
        v_cero := v_cero + 1;
        continue;
      end if;
      v_keys := v_keys || v_key;
      if exists (select 1 from public.inv_movimientos m where m.idem_key = v_key) then
        -- ya estaba: si había quedado afuera porque el comprobante salió y volvió, vuelve a contar
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'volvio', estado_por = v_uid, estado_en = now()
         where m.idem_key = v_key and m.estado = 'reemplazado' and (m.motivo_estado = 'fuera' or m.motivo_estado like 'anulada_nc:%')   -- 212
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
      -- 218: la referencia ignora las compras que esta misma corrida va a dejar «reemplazado» (regla cambiada, factura
      -- anulada por sus notas, comprobante fuera del P&L): antes comparaba contra el costo viejo (2-dic: 42 frenadas)
      v_ult := public._inv_costo_referencia(r.producto_id, v_anul);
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
     -- 210: anti-join con hash en vez de recorrer el arreglo por cada fila (v_keys no tiene nulos e idem_key es not null:
     -- mismo resultado que «not (m.idem_key = any (v_keys))»)
     where m.location_id = v_loc and m.origen = 'fe' and m.estado <> 'reemplazado'
       and not exists (select 1 from unnest(v_keys) k(x) where k.x = m.idem_key);
    get diagnostics v_n = row_count;
    v_rem := v_rem + v_n;
    -- foto ↔ FE: solo si hay movimientos de foto en este local
    if exists (select 1 from public.inv_movimientos m where m.location_id = v_loc and m.origen = 'foto') then
      v_conc := public.fe_conciliacion(v_loc, 400);
      with historicas as (
        -- 211: recepciones cuya FE es histórica (anterior al corte): el costo sale de esa FE, no de la foto
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) c
         where c ->> 'estado' = 'fe_historica'
      ), cruzadas as (
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
         -- 226 (318, D-G21-3): «exacta por confirmar» cuenta como cruzada: la foto con líneas se reemplaza YA y cuenta la
         -- FE (un solo movimiento vigente, I3); si después se elige otra recepción, la foto vuelve (fe_descruzada, abajo)
         where c ->> 'document_id' is not null and c ->> 'estado' in ('conciliada', 'montos_distintos', 'exacta_por_confirmar')
           and c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra') and c ->> 'clase' in ('normal', 'otro_local')
      ), fotos as (
        select m.id, m.estado, m.motivo_estado, f.document_id, f.indice,
               exists (select 1 from cruzadas z where z.doc = f.document_id and z.idx = f.indice) as cruzada,
               exists (select 1 from historicas h where h.doc = f.document_id and h.idx = f.indice) as historica   -- 211
          from public.inv_movimientos m join public.inv_foto_lineas f on f.movimiento_id = m.id
         where m.location_id = v_loc and m.origen = 'foto'
      ), a as (
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fe_llego', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and f.cruzada and m.estado <> 'reemplazado' returning 1
      ), a2 as (
        -- 211: foto con FE histórica → «reemplazado» (fe_historica): una sola compra
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fe_historica', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and not f.cruzada and f.historica and m.estado <> 'reemplazado' returning 1
      ), b as (
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'fe_descruzada', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and not f.cruzada and not f.historica   -- 211: «and not f.historica»
                         and m.estado = 'reemplazado' and m.motivo_estado in ('fe_llego', 'fe_historica') returning 1   -- 211: + fe_historica
      )
      select (select count(*) from a) + (select count(*) from a2), (select count(*) from b) into v_n, v_n2;
      v_rem := v_rem + v_n;
      v_rev := v_rev + v_n2;
    end if;
  end loop;
  return jsonb_build_object('resultado', 'ok', 'insertados', v_ins, 'reemplazados', v_rem, 'a_confirmar', v_conf, 'revividos', v_rev,
                            'costo_cero', v_cero, 'anuladas', v_anu);   -- 211 · 212
end;
$function$;
revoke all on function public.inv_compras_sincronizar(text) from public, anon, authenticated;
grant execute on function public.inv_compras_sincronizar(text) to authenticated;
comment on function public.inv_compras_sincronizar(text) is
  'Mig 226 (sobre la 218). Compras de FE al ledger de inventario; la foto con líneas queda reemplazada cuando su FE está conciliada, con montos distintos o «exacta por confirmar» (318).';
commit;
