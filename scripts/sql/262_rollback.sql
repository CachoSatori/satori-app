-- Vuelta atrás de la 262 (Compras: regla por proveedor para las líneas de foto).
-- Deja inv_cola LETRA POR LETRA como la de la 242 (se comprueba por md5), saca el trigger de unión, las funciones, la
-- columna regla_id y el destino «no_compra» de inv_foto_lineas (checks de la 208). Las líneas que resolvió una regla
-- (cuenta o no_compra, sin movimiento) se borran: vuelven a la cola, como con «Deshacer».
-- Se CONSERVAN (decisiones de personas y datos que otras tablas pueden citar): la tabla inv_foto_regla_proveedor (las
-- reglas vigentes quedan en baja con motivo «vuelta_atras») y las cuentas entretenimiento, delivery y envios de pl_cuentas.
-- Regla 10: si la 262 ya está en el ledger de prod, su .sql se queda en main y esto va como migración nueva.
begin;

do $g$
begin
  if to_regprocedure('public.inv_foto_regla_crear(text,uuid,text,text,text)') is null then
    raise exception '262 rollback: la 262 no está aplicada: no se toca nada';
  end if;
end $g$;

drop trigger if exists trg_inv_foto_regla_union on public.suppliers;
drop function public._inv_foto_regla_union();
drop function public.inv_foto_regla_crear(text, uuid, text, text, text);
drop function public.inv_foto_regla_quitar(uuid, text);
drop function public.inv_foto_reglas_aplicar(text);
drop function public._inv_foto_regla_aplicar(text, uuid);

delete from public.inv_foto_lineas f where f.regla_id is not null and f.movimiento_id is null and f.destino in ('cuenta', 'no_compra');
do $g$
begin
  if exists (select 1 from public.inv_foto_lineas where destino = 'no_compra' or regla_id is not null) then
    raise exception '262 rollback: quedan líneas con regla o «no_compra» que no se pudieron devolver: se para';
  end if;
end $g$;
alter table public.inv_foto_lineas drop constraint inv_foto_lineas_destino_chk;
drop index if exists public.inv_foto_lineas_regla_idx;
alter table public.inv_foto_lineas drop column regla_id;
alter table public.inv_foto_lineas add constraint inv_foto_lineas_destino_check check (destino in ('producto', 'cuenta'));
alter table public.inv_foto_lineas add constraint inv_foto_lineas_destino_chk check (
    (destino = 'producto' and producto_id is not null and factor is not null and cantidad is not null and costo_unitario is not null
     and cuenta_pl is null)
    or (destino = 'cuenta' and producto_id is null and cuenta_pl is not null));
comment on table public.inv_foto_lineas is
  'Mig 208. Decisión de una persona sobre una línea leída de la foto (proveedor sin FE o FE que nunca llegó, spec §6.4): la lectura de una foto no es exacta, así que nunca cuenta sola. Si después llega la FE de esa compra, el movimiento de foto queda «reemplazado». La escribe SOLO inv_foto_confirmar.';

update public.inv_foto_regla_proveedor set vigente = false, baja_en = now(), motivo_baja = 'vuelta_atras',
       nota_baja = 'vuelta atrás de la 262' where vigente;

-- inv_cola: cuerpo de la 242, letra por letra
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
                 'regla_unidad', r.unidad, 'regla_id', r.id)   -- 242: para «Es producto, está bien»
                 order by r.location_id, z.emisor_nombre, p.nombre, r.id)
               from (select lk.loc, lk.prov, lk.llave, min(lk.clase) as clase, count(*) as n, max(lk.emisor_nombre) as emisor_nombre
                       from lk where lk.clase is not null group by lk.loc, lk.prov, lk.llave) z
               join public.inv_linea_producto r on r.vigente and r.location_id = z.loc and r.proveedor = z.prov and r.llave = z.llave
               join public.inv_productos p on p.id = r.producto_id
              -- 242: la regla que owner o contador ya revisaron («Es producto, está bien») sale de la lista
              where not exists (select 1 from public.inv_servicio_producto_revisado v where v.vigente and v.regla_id = r.id)), '[]'::jsonb),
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
  'Mig 242 (sobre la 217). Cola de compras: grupos = líneas sin asociar desde el corte FE; historico = anteriores al corte (D6); sin las líneas de un emisor de gasto (§3.4); gastos_emisor = decisiones vigentes; servicios_producto sin las reglas revisadas («Es producto, está bien»). Owner, contador y el manager de su local.';
drop function public._inv_proveedor_final(uuid);

do $v$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.inv_cola(text)'::regprocedure)
       is distinct from '90ba31dc3927a61cc853629a96cc6eae' then
    raise exception '262 rollback: inv_cola no quedó como la de la 242';
  end if;
end $v$;

commit;
