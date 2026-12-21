-- 303_pruebas · Unir una factura a su pago no la descruza de su foto. Usa la siembra ficticia de 264_pruebas.sql y las utilidades de
-- 300_pruebas.sql (las pega 303_pruebas.py). Postgres 16 local o STAGING con la 300 y sin la 303, en UNA transacción que termina en
-- error y descarta todo. Nunca prod. Resultado: «303-OK …» o «303-FALLAN …».
-- casos() corre tres veces, cada una en un subbloque que se deshace: con la 273 (tienen que caer los K), con la 303 y con cada mutación.
-- @@SIEMBRA@@
update public.fe_ajustes set corte_historico = pg_temp.tt(60, 0), cruce_exacta_auto = false;

-- una compra con foto CONFIRMADA en el inventario, sin pago vivo (rechazado, o la foto sin pago), y su factura electrónica cruzada con ella
create function pg_temp.compra(k text, n integer, monto numeric, con_pago boolean, dia integer default 20) returns uuid language plpgsql as $$
declare v_doc uuid; v_prod uuid; r text;
begin
  perform pg_temp.pago('viejo_' || k, 's1', dia, monto, 'factura'); select d.id into v_doc from public.documents d where d.linked_movement_id = pg_temp.id('viejo_' || k);
  insert into _id264 values ('doc_' || k, v_doc);
  update public.documents d set raw_json = d.raw_json || jsonb_build_object('proveedor_cedula', pg_temp.ced(1), 'items', '[{"descripcion":"x","unidad":"Unid","cantidad":1}]'::jsonb) where d.id = v_doc;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
    values ('prueba-264a', 'Producto ficticio 303 ' || k, 'ud', 'cocina', 'alimentos', (select c.id from public.pl_cuentas c where c.activo order by c.id limit 1), pg_temp.ow(), 'owner') returning id into v_prod;
  insert into _id264 values ('prod_' || k, v_prod);
  r := pg_temp.ver(pg_temp.ow(), format('select public.inv_foto_confirmar(%L, 0, 0, ''producto'', %L, 1, 1, %s)::text', v_doc, v_prod, monto));
  if r like 'ERR%' then raise exception 'siembra %: %', k, r; end if;
  if con_pago then update public.cash_movements set status = 'rechazado' where id = pg_temp.id('viejo_' || k);
  else update public.documents set linked_movement_id = null, estado = 'nuevo' where id = v_doc; delete from public.cash_movements where id = pg_temp.id('viejo_' || k); end if;
  perform pg_temp.fe('fe_' || k, n, 1, dia, monto); perform pg_temp.linea(k);
  return v_prod;
end $$;
create function pg_temp.linea(k text) returns void language sql as $$
  insert into public.inv_linea_producto (location_id, proveedor, llave, unidad, producto_id, factor, creado_por, creado_rol)
    select 'prueba-264a', c.emisor_cedula, public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)),
           coalesce(public._inv_unidad(l.unidad, l.unidad_comercial), 'ud'), pg_temp.id('prod_' || k), 1, pg_temp.ow(), 'owner'
      from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.id = pg_temp.id('fe_' || k) $$;
-- «estado/foto/pago_via:pago | recepción | inventario»: p. ej. «conciliada/su foto/grupo:n1 | conciliada | fe:1»
create function pg_temp.como(k text) returns text language plpgsql as $$
declare j jsonb := pg_temp.ver(pg_temp.ow(), 'select public.fe_conciliacion(null, 120)::text')::jsonb; c jsonb; r jsonb;
begin
  select x into c from jsonb_array_elements(j -> 'comprobantes') x where x ->> 'id' = pg_temp.id('fe_' || k)::text;
  select x into r from jsonb_array_elements(j -> 'recepciones') x where x ->> 'document_id' = pg_temp.id('doc_' || k)::text;
  return (c ->> 'estado') || '/' || case when c ->> 'document_id' = pg_temp.id('doc_' || k)::text then 'su foto' else coalesce(c ->> 'document_id', 'sin foto') end || '/'
    || coalesce((c ->> 'pago_via') || ':' || pg_temp.k((c ->> 'pago_movimiento')::uuid), 'sin pago') || ' | ' || coalesce(r ->> 'estado', '-') || ' | ' || pg_temp.inv(pg_temp.id('prod_' || k));
end $$;
create function pg_temp.desh(p text) returns text language sql as $$ select pg_temp.ver(pg_temp.ow(), format('select public.fe_pago_grupo_deshacer(%L)::text', pg_temp.id($1))) $$;

create function pg_temp.casos() returns table (caso text, ok boolean, detalle text) language plpgsql as $$
declare a text; b text; c text; v text; j jsonb; h text; limpio constant text := 'conciliada/su foto/sin pago | conciliada | fe:1';
begin
  -- K1 · exacta a mano, foto con el pago rechazado
  perform pg_temp.compra('k1', 11, 7201, true), pg_temp.pago('n1', 's1', 19, 7201); a := pg_temp.como('k1'); v := pg_temp.conf('n1'); b := pg_temp.como('k1'); perform pg_temp.desh('n1'); c := pg_temp.como('k1');
  caso := 'K1'; ok := a = limpio and v like '%confirmado%' and b = 'conciliada/su foto/grupo:n1 | conciliada | fe:1' and c = limpio;
  detalle := 'exacta a mano (264), foto con pago rechazado · ' || concat_ws(' → ', a, b, c); return next;
  -- K2 · foto sin pago
  perform pg_temp.compra('k2', 12, 12202, false), pg_temp.pago('n2', 's1', 19, 12202); a := pg_temp.como('k2'); v := pg_temp.conf('n2'); b := pg_temp.como('k2'); perform pg_temp.desh('n2'); c := pg_temp.como('k2');
  caso := 'K2'; ok := a = limpio and v like '%confirmado%' and b = 'conciliada/su foto/grupo:n2 | conciliada | fe:1' and c = limpio;
  detalle := 'exacta a mano, foto sin pago · ' || concat_ws(' → ', a, b, c); return next;
  -- K3 · un pago de varias facturas, dos de ellas con foto
  perform pg_temp.compra('k3', 13, 21203, true), pg_temp.compra('k4', 14, 32204, false), pg_temp.fe('fe_sola', 15, 1, 20, 5000), pg_temp.pago('n3', 's1', 19, 58407);
  a := pg_temp.como('k3') || ' + ' || pg_temp.como('k4');
  v := pg_temp.ver(pg_temp.ow(), format('select public.fe_pago_grupo_confirmar(%L, %L::uuid[])::text', pg_temp.id('n3'), array[pg_temp.id('fe_k3'), pg_temp.id('fe_k4'), pg_temp.id('fe_sola')]));
  b := pg_temp.como('k3') || ' + ' || pg_temp.como('k4'); perform pg_temp.desh('n3'); c := pg_temp.como('k3') || ' + ' || pg_temp.como('k4');
  caso := 'K3'; ok := a = limpio || ' + ' || limpio and v like '%confirmado%' and b = 'conciliada/su foto/grupo:n3 | conciliada | fe:1 + conciliada/su foto/grupo:n3 | conciliada | fe:1' and c = a;
  detalle := 'pago de tres facturas (207) · ' || v || ' · ' || concat_ws(' → ', a, b, c); return next;
  -- K4 · servicio de la 272: la factura genera su pendiente sola, y la foto (sin pago) ya estaba
  v := pg_temp.ver(pg_temp.ow(), format('select public.proveedor_fe_pendiente_marcar(%L, true, ''prueba 303'', null)::text', pg_temp.id('s1')));
  perform pg_temp.compra('k5', 16, 43205, false); update public.documents set created_at = pg_temp.tt(3) where id = pg_temp.id('doc_k5');   -- (se confirma de foto recién a los 15 días)
  update public.fe_comprobantes set fecha_emision = now() + interval '1 second' where id = pg_temp.id('fe_k5');
  insert into _id264 select 'srv', g.cash_movement_id from public.fe_pago_grupos g where g.vigente and g.comprobante_id = pg_temp.id('fe_k5') and g.origen = 'fe_servicio_272';
  b := pg_temp.como('k5'); perform pg_temp.desh('srv'); c := pg_temp.como('k5');
  caso := 'K4'; ok := v like '%marcado%' and b = 'conciliada/su foto/grupo:srv | conciliada | fe:1' and c = limpio;
  detalle := 'pendiente de un servicio (272) · ' || v || ' · ' || concat_ws(' → ', b, c); return next;
  perform pg_temp.ver(pg_temp.ow(), format('select public.proveedor_fe_pendiente_marcar(%L, false, ''prueba 303'', null)::text', pg_temp.id('s1')));

  -- ── Lo que la 273 cuidaba sigue igual: la foto de OTRO pago vivo no se cruza
  perform pg_temp.fe('fe_v', 17, 1, 15, 54206), pg_temp.pago('v1', 's1', 15, 54206); v := pg_temp.conf('v1'); perform pg_temp.pago('v2', 's1', 14, 54206, 'factura');
  insert into _id264 select 'doc_v', d.id from public.documents d where d.linked_movement_id = pg_temp.id('v2');
  j := pg_temp.ver(pg_temp.ow(), 'select public.fe_pago_exactas(null, true)::text')::jsonb;
  caso := 'V1'; ok := v like '%confirmado%' and pg_temp.fj(j, 'fe_v') ->> 'document_id' is null and pg_temp.fj(j, 'fe_v') ->> 'pago_movimiento' = pg_temp.id('v1')::text and pg_temp.t(j, 'v2') = 'ya_unida:v1';
  detalle := 'la foto de otro pago vivo: no se cruza, y avisa · ' || pg_temp.t(j, 'v2'); return next;
  update public.cash_movements set status = 'rechazado' where id = pg_temp.id('v2'); a := pg_temp.fj(pg_temp.ver(pg_temp.ow(), 'select public.fe_pago_exactas(null, true)::text')::jsonb, 'fe_v') ->> 'document_id';
  update public.cash_movements set status = 'aprobado' where id = pg_temp.id('v2'); b := pg_temp.fj(pg_temp.ver(pg_temp.ow(), 'select public.fe_pago_exactas(null, true)::text')::jsonb, 'fe_v') ->> 'document_id';
  caso := 'K5'; ok := a = pg_temp.id('doc_v')::text and b is null; detalle := 'si rechazan ese otro pago, su foto pasa a ser la de la factura; si lo reviven, deja de serlo'; return next;
  -- la foto del propio pago
  perform pg_temp.fe('fe_p', 18, 1, 15, 65207), pg_temp.pago('p1', 's1', 15, 65207); v := pg_temp.conf('p1');
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
    values ('prueba-303/p1.jpg', md5('foto-303-p1'), 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', 65207), 'procesado', pg_temp.id('p1'), pg_temp.tt(15));
  j := pg_temp.ver(pg_temp.ow(), 'select public.fe_conciliacion(null, 120)::text')::jsonb;
  select x ->> 'estado' into a from jsonb_array_elements(j -> 'comprobantes') x where x ->> 'id' = pg_temp.id('fe_p')::text;
  caso := 'V2'; ok := v like '%confirmado%' and a = 'conciliada'; detalle := 'la foto del mismo pago se cruza, como siempre'; return next;

  -- ── La 300 no cambia: con foto no une sola; sin foto sí
  perform pg_temp.compra('k6', 19, 76208, true), pg_temp.pago('n6', 's1', 19, 76208), pg_temp.fe('fe_s', 20, 1, 12, 87209), pg_temp.pago('n7', 's1', 12, 87209); h := pg_temp.h(); j := pg_temp.unir(null, null);
  caso := 'A1'; ok := pg_temp.g('n6') = '-' and pg_temp.t(j, 'n6') = 'exacta' and pg_temp.como('k6') = limpio and pg_temp.g('n7') = 'fe_s/exacta_auto' and pg_temp.h() = h;
  detalle := 'unión automática: el freno «con foto» sigue · ' || pg_temp.g('n6') || ' ' || pg_temp.g('n7'); return next;
end $$;
grant execute on all functions in schema pg_temp to public;
create temp table _r303 (n serial, caso text, ok boolean, det text) on commit drop;
create function pg_temp.correr() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  begin
    select jsonb_agg(jsonb_build_object('caso', c.caso, 'ok', coalesce(c.ok, false), 'd', left(c.detalle, 700))) into v from pg_temp.casos() c;
    raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then v := jsonb_build_array(jsonb_build_object('caso', 'REVIENTA', 'ok', false, 'd', sqlerrm)); end if;
  end;
  return v;
end $$;
-- @@CUERPO@@
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || left(coalesce(det, ''), 700) || ']', E'\n  ') filter (where not ok) into t, m from _r303;
  if m is null then raise exception '303-OK · pasaron % de %', t, t; else raise exception E'303-FALLAN (de %):\n  %', t, m; end if;
end $fin$;
rollback;
