-- 303_pruebas · Unir una factura a su pago no la descruza de su foto. Usa la siembra ficticia de 264_pruebas.sql y las utilidades de
-- 300_pruebas.sql (las pega 303_pruebas.py). Postgres 16 local o STAGING con la 300 y sin la 303, en UNA transacción que termina en
-- error y descarta todo. Nunca prod. Resultado: «303-OK …» o «303-FALLAN …».
-- casos() corre varias veces, cada una en un subbloque que se deshace: con la 273 (tienen que caer los K), con la 303 y con cada mutación.
-- fijo() recorre TODOS los órdenes de llegada y de «Confirmar» de un proveedor de monto fijo y compara cada paso con la 273 (vieja303).
-- @@SIEMBRA@@
update public.fe_ajustes set corte_historico = pg_temp.tt(60, 0), cruce_exacta_auto = false;

-- una compra con foto CONFIRMADA en el inventario, sin pago vivo (rechazado, o la foto sin pago), y su factura electrónica cruzada con ella
create function pg_temp.compra(k text, n integer, monto numeric, con_pago boolean, dia integer default 20,
                               fe_monto numeric default null, fe_dia integer default null) returns uuid language plpgsql as $$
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
  perform pg_temp.fe('fe_' || k, n, 1, coalesce(fe_dia, dia), coalesce(fe_monto, monto)); perform pg_temp.linea(k);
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

-- la salida de la 273, para comparar paso a paso
do $v$ begin execute replace(pg_get_functiondef('public.fe_conciliacion(text,integer)'::regprocedure), 'FUNCTION public.fe_conciliacion(', 'FUNCTION pg_temp.vieja303('); end $v$;
-- cuántas compras cuenta el inventario con ese cruce: una por factura + las fotos que no están cruzadas (el mismo criterio de inv_compras_sincronizar)
create function pg_temp.cuenta(j jsonb, fes integer, fotos integer) returns integer language sql as $$
  select fes + fotos - count(distinct x ->> 'document_id')::integer from jsonb_array_elements(j -> 'comprobantes') x
   where x ->> 'document_id' is not null and x ->> 'estado' in ('conciliada', 'montos_distintos', 'exacta_por_confirmar') $$;
-- Proveedor de monto fijo: n facturas iguales en la misma semana, cada una con su pago; las fotos (sin pago vivo) son de las compras `de`.
-- Eventos: L = llega la factura i · F = llega la foto de la compra i · C = tocan «Confirmar» en el pago i (si el botón no sale, no pasa nada).
-- Prueba todos los órdenes (C después de L) y devuelve, por paso: orden | cuenta con la 273 | con la de ahora | cuántas compras son | salida idéntica
create function pg_temp.fijo(n integer, de integer[], rechazada boolean, camino text default '', t integer default 1) returns text[] language plpgsql as $$
declare e text; i integer; r text[] := '{}'; v text; jv jsonb; jn jsonb; nl integer; nf integer; verdad integer; fin boolean; c integer;
begin
  if camino = '' then
    perform pg_temp.pago('pf' || x, 's2', 1 + n - x, 30000) from generate_series(1, n) x;
    if rechazada then perform pg_temp.pago('pr' || x, 's2', 1, 30000, null, 10, 'rechazado') from unnest(de) x; end if;
  end if;
  foreach e in array array(select k || x from unnest(array['L', 'F', 'C']) k, generate_series(1, n) x order by 1) loop
    i := right(e, 1)::integer;
    continue when camino like '%' || e || '%' or (e like 'F%' and not (i = any (de))) or (e like 'C%' and camino not like '%L' || i || '%');
    v := null;
    begin
      if e like 'L%' then perform pg_temp.fe('ff' || i, 700 + i, 2, 1 + n - i, 30000);
      elsif e like 'F%' then
        insert into public.documents (image_path, sha256, tipo, raw_json, estado, linked_movement_id, created_at)
          values ('prueba-303/fijo' || i, md5('fijo-303-' || i), 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', 30000, 'proveedor_cedula', pg_temp.ced(2)),
                  case when rechazada then 'procesado' else 'nuevo' end, case when rechazada then pg_temp.id('pr' || i) end, now() - interval '30 minutes' + t * interval '1 minute');
      else
        v := pg_temp.conf('pf' || i);
        update public.fe_pago_grupos g set confirmado_en = now() - interval '30 minutes' + t * interval '1 minute' where g.vigente and g.cash_movement_id = pg_temp.id('pf' || i);
      end if;
      v := camino || e || case when v like 'ERR%' then '(sin botón)' else '' end || ' ';
      nl := (select count(*) from generate_series(1, n) x where v like '%L' || x || '%'); nf := (select count(*) from unnest(de) x where v like '%F' || x || '%');
      verdad := (select count(*) from generate_series(1, n) x where v like '%L' || x || '%' or v like '%F' || x || '%');
      jv := pg_temp.ver(pg_temp.ow(), 'select pg_temp.vieja303(''prueba-264a'', 120)::text')::jsonb; jn := pg_temp.ver(pg_temp.ow(), 'select public.fe_conciliacion(''prueba-264a'', 120)::text')::jsonb;
      fin := length(replace(regexp_replace(v, '\(sin botón\)', '', 'g'), ' ', '')) = 2 * (2 * n + cardinality(de));
      r := r || concat_ws('|', v, pg_temp.cuenta(jv, nl, nf), pg_temp.cuenta(jn, nl, nf), verdad, jv = jn, nl, case when fin then 'fin' else '' end, nf);
      if fin then   -- a mano: cada foto con su factura («Es esta recepción»). Tiene que quedar una compra por factura
        foreach c in array de loop
          v := pg_temp.ver(pg_temp.ow(), format('select public.fe_cruce_resolver(%L, ''elegir'', %L)::text', pg_temp.id('ff' || c), (select d.id from public.documents d where d.image_path = 'prueba-303/fijo' || c)));
          if v like 'ERR%' then r := r || ('A MANO ' || v); end if;
        end loop;
        jn := pg_temp.ver(pg_temp.ow(), 'select public.fe_conciliacion(''prueba-264a'', 120)::text')::jsonb;
        r := r || ('mano|' || pg_temp.cuenta(jn, nl, nf) || '|' || n);
      else r := r || pg_temp.fijo(n, de, rechazada, camino || e || ' ', t + 1); end if;
      raise exception 'DESHACER';
    exception when others then if sqlerrm <> 'DESHACER' then raise; end if; end;
  end loop;
  return r;
end $$;
-- resumen. compite = 2 o más facturas o fotos: ahí la salida tiene que ser la de la 273, idéntica
create function pg_temp.fijo_resumen(r text[]) returns jsonb language sql as $$
  with p as (select split_part(x, '|', 1) as o, split_part(x, '|', 2)::int as v, split_part(x, '|', 3)::int as c, split_part(x, '|', 4)::int as real, split_part(x, '|', 5)::boolean as igual,
                    split_part(x, '|', 6)::int > 1 or split_part(x, '|', 8)::int > 1 as compite, split_part(x, '|', 7) = 'fin' as fin from unnest(r) x where x !~ '^(mano|A MANO)')
  select jsonb_build_object('pasos', count(*), 'finales', count(*) filter (where fin), 'distinta_con_competencia', count(*) filter (where compite and not igual),
    'final_pierde', count(*) filter (where fin and c < real), 'final_doble', count(*) filter (where fin and c > real), 'arregla', count(*) filter (where v > real and c = real),
    'dobla_nuevo', count(*) filter (where c > v), 'pierde_nuevo', count(*) filter (where c < real and v >= real), 'foto_despues_cambia', count(*) filter (where o ~ 'C.*F' and o !~ 'F.*C' and not igual),
    'mano_mal', (select count(*) from unnest(r) x where x like 'A MANO%' or (x like 'mano|%' and split_part(x, '|', 2) <> split_part(x, '|', 3)))) from p $$;

create function pg_temp.casos() returns table (caso text, ok boolean, detalle text) language plpgsql as $$
declare a text; b text; c text; v text; w text; p uuid; r record; j jsonb; h text; limpio constant text := 'conciliada/su foto/sin pago | conciliada | fe:1';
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

  -- ── Los bordes de la regla. «respetado» = sigue con su foto y una compra; «suelta» = como hoy: la foto queda para decidir a mano
  for r in select * from (values
      ('E1', 'foto ₡1 más que la factura',     21, 98211::numeric, 98210::numeric, 20, 20, true),
      ('E2', 'foto ₡1 menos',                  22, 109212, 109213, 20, 20, true),
      ('E3', 'foto ₡2 más',                    23, 120215, 120213, 20, 20, false),
      ('E4', 'foto a 3 días',                  24, 131214, 131214, 20, 23, true),
      ('E5', 'foto a 4 días',                  25, 142215, 142215, 20, 24, false),
      ('E6', 'foto 3 días antes de la factura', 26, 153216, 153216, 20, 17, true)) x(c, d, n, foto, fe, dfoto, dfe, respeta) loop
    perform pg_temp.compra(r.c, r.n, r.foto, true, r.dfoto, r.fe, r.dfe), pg_temp.pago('p' || r.c, 's1', r.dfe, r.fe); a := pg_temp.como(r.c); v := pg_temp.conf('p' || r.c); b := pg_temp.como(r.c);
    perform pg_temp.desh('p' || r.c); c := pg_temp.como(r.c);
    caso := r.c; ok := a = limpio and v like '%confirmado%' and c = limpio
      and case when r.respeta then b = 'conciliada/su foto/grupo:p' || r.c || ' | conciliada | fe:1' else b like '%/sin foto/grupo:p' || r.c || ' | falta_fe% | fe:1 foto:1' end;
    detalle := r.d || ' · ' || concat_ws(' → ', a, b, c); return next;
  end loop;

  -- N1 · nota de crédito: manda el total neto (la foto es del neto). N2 · nota que llega después de confirmar: la foto ya no calza, queda como hoy
  perform pg_temp.compra('nc1', 31, 160000, true, 20, 164000, 20), pg_temp.nc('nota1', 32, 'fe_nc1', 4000, pg_temp.tt(19)), pg_temp.pago('pnc1', 's1', 20, 160000);
  a := pg_temp.como('nc1'); v := pg_temp.conf('pnc1'); b := pg_temp.como('nc1');
  caso := 'N1'; ok := a = limpio and v like '%confirmado%' and b = 'conciliada/su foto/grupo:pnc1 | conciliada | fe:1'; detalle := 'factura con nota de crédito, foto y pago por el neto · ' || concat_ws(' → ', a, v, b); return next;
  perform pg_temp.compra('nc2', 33, 175000, true), pg_temp.pago('pnc2', 's1', 20, 175000); v := pg_temp.conf('pnc2'); a := pg_temp.como('nc2');
  perform pg_temp.nc('nota2', 34, 'fe_nc2', 9000, now()); b := pg_temp.como('nc2');
  w := pg_temp.ver(pg_temp.ow(), format('select public.fe_cruce_resolver(%L, ''elegir'', %L)::text', pg_temp.id('fe_nc2'), pg_temp.id('doc_nc2'))); c := pg_temp.como('nc2');
  caso := 'N2'; ok := a = 'conciliada/su foto/grupo:pnc2 | conciliada | fe:1' and b like '%/sin foto/grupo:pnc2 | falta_fe% | fe:1 foto:1' and c = 'montos_distintos/su foto/grupo:pnc2 | montos_distintos | fe:1';
  detalle := 'la nota llega después de confirmar; a mano queda una · ' || concat_ws(' → ', a, b, w, c); return next;

  -- O1 · la foto que llega DESPUÉS de confirmar no era su cruce: queda suelta, como hoy. Si lo deshacen y confirman de nuevo, ya estaba: se respeta
  perform pg_temp.compra('o1', 35, 186000, false), pg_temp.pago('po1', 's1', 20, 186000); v := pg_temp.conf('po1');
  update public.fe_pago_grupos g set confirmado_en = pg_temp.tt(20, 9) where g.vigente and g.cash_movement_id = pg_temp.id('po1'); a := pg_temp.como('o1');
  perform pg_temp.desh('po1'); b := pg_temp.como('o1'); v := pg_temp.conf('po1'); c := pg_temp.como('o1');
  caso := 'O1'; ok := a like '%/sin foto/grupo:po1 | falta_fe% | fe:1 foto:1' and b = limpio and c = 'conciliada/su foto/grupo:po1 | conciliada | fe:1';
  detalle := 'foto después de confirmar → deshacer → confirmar · ' || concat_ws(' → ', a, b, c); return next;
  -- O2 · confirmar, deshacer y confirmar dos veces más: siempre una compra
  perform pg_temp.compra('o2', 36, 197000, true), pg_temp.pago('po2', 's1', 20, 197000); a := '';
  for i in 1 .. 3 loop v := pg_temp.conf('po2'); a := a || pg_temp.como('o2') || ' · '; perform pg_temp.desh('po2'); a := a || pg_temp.como('o2') || ' · '; end loop;
  caso := 'O2'; ok := a = repeat('conciliada/su foto/grupo:po2 | conciliada | fe:1 · ' || limpio || ' · ', 3); detalle := 'tres vueltas · ' || a; return next;

  -- F1 · monto fijo con el inventario de verdad (un producto): foto de la 1 → confirmar 1 → llega la 2 → confirmar 2 → a mano
  perform pg_temp.compra('m1', 41, 208000, true, 20), pg_temp.pago('pm1', 's1', 20, 208000); p := pg_temp.id('prod_m1'); a := pg_temp.inv(p); v := pg_temp.conf('pm1'); a := a || ' → ' || pg_temp.inv(p);
  perform pg_temp.fe('fe_m2', 42, 1, 19, 208000), pg_temp.pago('pm2', 's1', 19, 208000); insert into _id264 values ('prod_m2', p); perform pg_temp.linea('m2'); a := a || ' → ' || pg_temp.inv(p);
  v := pg_temp.conf('pm2'); a := a || ' → ' || pg_temp.inv(p);
  w := pg_temp.ver(pg_temp.ow(), format('select public.fe_cruce_resolver(%L, ''elegir'', %L)::text', pg_temp.id('fe_m1'), pg_temp.id('doc_m1'))); a := a || ' → ' || pg_temp.inv(p);
  caso := 'F1'; ok := v like '%confirmado%' and a = 'fe:1 → fe:1 → fe:2 → fe:2 foto:1 → fe:2'; detalle := 'dos iguales: cruzada → confirmada → llega la segunda → confirmada (duda, como hoy) → a mano · ' || a; return next;
  -- F2 · tres facturas: la tercera llega con las otras dos ya confirmadas y se lleva la foto; al confirmarla, a mano
  perform pg_temp.fe('fe_m3', 43, 1, 18, 208000), pg_temp.pago('pm3', 's1', 18, 208000); insert into _id264 values ('prod_m3', p); perform pg_temp.linea('m3'); b := pg_temp.inv(p); v := pg_temp.conf('pm3'); b := b || ' → ' || pg_temp.inv(p);
  caso := 'F2'; ok := v like '%confirmado%' and b = 'fe:3 → fe:3'; detalle := 'la tercera, con la foto ya decidida a mano · ' || b; return next;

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
  -- A2 · a una que unió la app le aparece una foto exacta de antes: la salida del cruce es la de la 273 y la app hace lo mismo que hacía
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, created_at)
    values ('prueba-303/a2.jpg', md5('foto-303-a2'), 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', 87209, 'proveedor_cedula', pg_temp.ced(1)), 'nuevo', pg_temp.tt(12));
  update public.fe_pago_grupos g set vigente = false, deshecho_en = now(), deshecho_por = pg_temp.ow() where g.vigente and g.origen is distinct from 'exacta_auto';
  j := pg_temp.ver(pg_temp.ow(), 'select public.fe_conciliacion(null, 120)::text')::jsonb;
  caso := 'A2'; ok := pg_temp.g('n7') = 'fe_s/exacta_auto' and j = pg_temp.ver(pg_temp.ow(), 'select pg_temp.vieja303(null, 120)::text')::jsonb;
  detalle := 'lo que unió la app: el cruce es el de la 273, idéntico'; return next;
end $$;
grant execute on all functions in schema pg_temp to public;
create temp table _r303 (n serial, caso text, ok boolean, det text) on commit drop;
-- X · todos los órdenes, un escenario por subbloque: facturas, de qué compras son las fotos, y si la foto tiene el pago rechazado o no tiene pago.
-- Con competencia, idéntica a la 273 en cada paso; nunca dobla más; al final ninguna perdida; a mano, una compra por factura.
-- pierde: pasos en los que la 273 contaba bien y ahora falta una compra HASTA que llega su factura (la foto era de otra igual, sin factura todavía)
create function pg_temp.fijos(cuales text) returns jsonb language plpgsql as $$
declare v jsonb := '[]'; r record; x jsonb;
begin
  for r in select * from (values ('X1', '2 facturas, foto de la 1', 2, '{1}'::int[], true, 2), ('X2', '2 facturas, foto de la 2', 2, '{2}'::int[], false, 2), ('X3', '2 facturas y 2 fotos', 2, '{1,2}'::int[], true, 4),
                                 ('X4', '3 facturas, foto de la 1', 3, '{1}'::int[], false, 4), ('X5', '3 facturas, foto de la 3', 3, '{3}'::int[], true, 4)) y(k, d, n, de, rech, pierde) where cuales like '%' || k || '%' loop
    begin
      x := pg_temp.fijo_resumen(pg_temp.fijo(r.n, r.de, r.rech)); raise exception 'DESHACER';
    exception when others then if sqlerrm <> 'DESHACER' then x := jsonb_build_object('error', sqlerrm); end if; end;
    v := v || jsonb_build_object('caso', r.k, 'd', r.d || ' · ' || x, 'ok', coalesce((x ->> 'finales')::int > 0 and (x ->> 'arregla')::int > 0 and (x ->> 'pierde_nuevo')::int = r.pierde
      and (x ->> 'distinta_con_competencia')::int + (x ->> 'final_pierde')::int + (x ->> 'dobla_nuevo')::int + (x ->> 'foto_despues_cambia')::int + (x ->> 'mano_mal')::int = 0, false));
  end loop;
  return v;
end $$;
create function pg_temp.correr() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  begin
    select jsonb_agg(jsonb_build_object('caso', c.caso, 'ok', coalesce(c.ok, false), 'd', left(c.detalle, 700))) into v from pg_temp.casos() c;
    raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then v := jsonb_build_array(jsonb_build_object('caso', 'REVIENTA', 'ok', false, 'd', sqlerrm)); end if;
  end;
  return v || pg_temp.fijos('X1 X3');
end $$;
-- @@CUERPO@@
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || left(coalesce(det, ''), 700) || ']', E'\n  ') filter (where not ok) into t, m from _r303;
  if m is null then raise exception '303-OK · pasaron % de %', t, t; else raise exception E'303-FALLAN (de %):\n  %', t, m; end if;
end $fin$;
rollback;
