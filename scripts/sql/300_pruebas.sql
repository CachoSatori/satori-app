-- 300_pruebas · Las exactas se unen solas. Usa las utilidades y usuarios ficticios de 264_pruebas.sql (los pega 300_pruebas.py en
-- «-- @@SIEMBRA@@»). Postgres 16 local o STAGING sin la 300, en UNA transacción que termina en error y descarta todo. Nunca prod.
-- Resultado: «300-OK …» o «300-FALLAN …». Montos, cédulas y proveedores inventados.
-- Cada corrida de casos() va en un subbloque que se deshace: la buena y una por mutación (300_pruebas.py).
-- @@SIEMBRA@@
create temp table _u300 on commit drop as select '00000000-0000-4000-8300-0000000000c1'::uuid as ma, '00000000-0000-4000-8300-0000000000c2'::uuid as ms;
grant select on _u300 to public;
insert into public.locations (id, name, is_active) values ('prueba-300b', 'Local de prueba 300b', false), ('santa-teresa', 'Santa Teresa', true) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select ma, '{"full_name":"Ficticio 300 m"}'::jsonb from _u300 union all select ms, '{"full_name":"Ficticio 300 s"}'::jsonb from _u300;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _u300 u where p.id in (u.ma, u.ms);
delete from public.profile_locations where profile_id in (select ma from _u300 union select ms from _u300);
insert into public.profile_locations (profile_id, location_id) select ma, 'prueba-264a' from _u300;   -- ms: manager SIN local
update public.fe_ajustes set corte_historico = pg_temp.tt(60, 0), cruce_exacta_auto = false;
select pg_temp.prov('s1', 1), pg_temp.prov('s2', 2);
create temp table _txt300 (k text primary key, v text) on commit drop;
grant select on _txt300 to public;

create function pg_temp.unir1(p_u uuid default null, p_l text default 'prueba-264a') returns jsonb language plpgsql as $$
declare v text := pg_temp.ver(coalesce(p_u, pg_temp.ow()), format('select public.fe_pago_exactas_unir(%L)::text', p_l));
begin return case when v like 'ERR %' then jsonb_build_object('error', v) else v::jsonb end; end $$;
-- como la pantalla: llama hasta que deja de decir «releer»; unidas y soltadas_ahora, sumadas
create function pg_temp.unir(p_u uuid default null, p_l text default 'prueba-264a') returns jsonb language plpgsql as $$
declare j jsonb; u int := 0; s int := 0;
begin
  for i in 1 .. 6 loop
    j := pg_temp.unir1(p_u, p_l);
    u := u + coalesce((j ->> 'unidas')::int, 0); s := s + coalesce((j ->> 'soltadas_ahora')::int, 0);
    exit when not coalesce((j ->> 'releer')::boolean, false);
  end loop;
  return j || jsonb_build_object('unidas', u, 'soltadas_ahora', s);
end $$;
create function pg_temp.leer() returns jsonb language sql as $$ select pg_temp.ver(pg_temp.ow(), 'select public.fe_pago_exactas(''prueba-264a'')::text')::jsonb $$;
-- la unión vigente de un pago: «fa/exacta_auto» o «-»
create function pg_temp.g(p text) returns text language sql as $$
  select coalesce((select pg_temp.k(g.comprobante_id) || '/' || coalesce(g.origen, 'null') from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = pg_temp.id($1)), '-') $$;
create function pg_temp.mot(p text) returns text language plpgsql as $$ begin return   -- plpgsql: la columna es de la 300
  coalesce((select g.motivo_suelta || case when g.deshecho_por is null then '' else '!' end from public.fe_pago_grupos g
             where g.cash_movement_id = pg_temp.id(p) and not g.vigente order by g.id desc limit 1), '-'); end $$;
-- tipo del par de un pago y con quién: «ya_unida:pa» «exacta» «-»
create function pg_temp.t(j jsonb, p text) returns text language sql as $$
  select coalesce((select x ->> 'tipo' || case when x ? 'otro_movimiento' then ':' || pg_temp.k((x ->> 'otro_movimiento')::uuid) else '' end from jsonb_array_elements(j -> 'pares') x
                    where x ->> 'movimiento' = pg_temp.id($2)::text), '-') $$;
create function pg_temp.sol(j jsonb, p text) returns jsonb language sql as $$
  select x from jsonb_array_elements(j -> 'soltadas') x where x ->> 'movimiento' = pg_temp.id($2)::text $$;
create function pg_temp.fj(j jsonb, p text) returns jsonb language sql as $$
  select x from jsonb_array_elements(j -> 'cruce' -> 'comprobantes') x where x ->> 'id' = pg_temp.id($2)::text $$;
create function pg_temp.nc(k text, n integer, factura text, total numeric, recibido timestamptz) returns void language plpgsql as $$
declare i uuid; f public.fe_comprobantes%rowtype;
begin
  select * into f from public.fe_comprobantes c where c.id = pg_temp.id(factura);
  insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, tipo_cambio,
    total_venta_neta, total_impuesto, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en, ref_clave)
  values (f.location_id, pg_temp.clave(n), 'nota_credito', '4.4', lpad(n::text, 20, '0'), recibido, f.emisor_cedula, f.emisor_nombre, 'CRC', 1,
    total, 0, total, 'prueba-300/' || n || '.xml', md5('300-' || n) || md5('300b-' || n), 'ok', 'prueba-300', recibido, f.clave) returning id into i;
  insert into public.fe_referencias (comprobante_id, orden, codigo, numero) values (i, 1, '03', f.clave)
    on conflict do nothing;
  insert into _id264 values (k, i);
end $$;
create function pg_temp.h() returns text language sql as $$ select md5(string_agg(m::text, '|' order by m.id)) from public.cash_movements m $$;
-- el salto de hora entre dos corridas: adentro de una transacción now() no se mueve
create function pg_temp.hace(p text, i interval) returns void language sql as $$
  update public.fe_pago_grupos g set confirmado_en = now() - i where g.vigente and g.cash_movement_id = pg_temp.id($1) $$;

-- compras vigentes en el inventario de un producto: «foto:1»
create function pg_temp.inv(p uuid) returns text language plpgsql as $$ begin
  perform pg_temp.ver(pg_temp.ow(), 'select public.inv_compras_sincronizar(''prueba-264a'')::text');
  return (select coalesce(string_agg(x.origen || ':' || x.n, ' ' order by x.origen), '-')
            from (select origen, count(*) as n from public.inv_movimientos where producto_id = p and estado in ('vigente', 'a_confirmar') group by origen) x);
end $$;

create function pg_temp.casos() returns table (caso text, ok boolean, detalle text) language plpgsql as $$
declare j jsonb; w jsonb; v text; h text; doc uuid; prod uuid;
begin
  -- ── Unir
  perform pg_temp.pago('pa', 's1', 10, 4381, 'proforma'), pg_temp.fe('fa', 1, 1, 9, 4380.62);
  perform pg_temp.fe('fc', 4, 1, 30, 15000), pg_temp.pago('pc1', 's1', 31, 15000), pg_temp.pago('pc2', 's1', 29, 15000);   -- empate
  perform pg_temp.pago('pv', 's1', 20, 30000), pg_temp.fe('fv1', 21, 1, 20, 10000), pg_temp.fe('fv2', 22, 1, 20, 20000);     -- cubre 2 FE
  h := pg_temp.h();
  j := pg_temp.leer();
  caso := 'U0'; ok := pg_temp.t(j, 'pa') = 'exacta' and pg_temp.g('pa') = '-'; detalle := 'la lectura (stable) no une'; return next;
  j := pg_temp.unir();
  caso := 'U1'; ok := pg_temp.g('pa') = 'fa/exacta_auto' and (j ->> 'unidas')::int = 1 and j ->> 'error_unir' is null
    and (select g.confirmado_por is null and g.confirmado_rol = 'app' and g.nota like 'La unió la app%' from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = pg_temp.id('pa'));
  detalle := 'une la exacta con origen propio y sin persona · ' || (j - 'cruce')::text; return next;
  caso := 'U2'; ok := pg_temp.fj(j, 'fa') ->> 'pago_via' = 'grupo' and pg_temp.fj(j, 'fa') ->> 'pago_movimiento' = pg_temp.id('pa')::text
    and j -> 'grupos_app' @> jsonb_build_array(jsonb_build_object('movimiento', pg_temp.id('pa'), 'comprobante', pg_temp.id('fa'))) and pg_temp.t(j, 'pa') = '-';
  detalle := 'la misma respuesta ya trae la factura con su pago y dice que la unió la app'; return next;
  caso := 'U3'; ok := pg_temp.g('pc1') = '-' and pg_temp.g('pc2') = '-' and pg_temp.t(j, 'pc1') = 'empate' and pg_temp.g('pv') = '-';
  detalle := 'empate y pago de varias FE siguen a mano'; return next;
  w := pg_temp.unir();
  caso := 'U4'; ok := (w ->> 'unidas')::int = 0 and (w ->> 'soltadas_ahora')::int = 0 and (select count(*) = 1 from public.fe_pago_grupos g where g.cash_movement_id = pg_temp.id('pa'));
  detalle := 'otra vez: nada nuevo'; return next;
  caso := 'I5'; ok := pg_temp.h() = h; detalle := 'ningún pago cambió'; return next;

  -- ── Deshacer
  v := pg_temp.ver(pg_temp.ow(), format('select public.fe_pago_grupo_deshacer(%L, %L)::text', pg_temp.id('pa'), 'no era')); j := pg_temp.unir();
  caso := 'D1'; ok := v like '%deshecho%' and pg_temp.g('pa') = '-' and (j ->> 'unidas')::int = 0 and pg_temp.t(j, 'pa') = 'exacta' and pg_temp.sol(j, 'pa') is null;
  detalle := 'deshecha por una persona: no se vuelve a unir sola, y se sigue ofreciendo a mano · ' || pg_temp.t(j, 'pa'); return next;
  v := pg_temp.conf('pa');
  caso := 'D2'; ok := pg_temp.g('pa') = 'fa/exacta_264' and (select g.confirmado_por = pg_temp.ow() from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = pg_temp.id('pa'));
  detalle := 'a mano sí · ' || v; return next;
  perform pg_temp.pago('pk', 's1', 12, 5100), pg_temp.fe('fk', 31, 1, 12, 5100);
  insert into public.fe_servicio_pago_descartes (comprobante_id, cash_movement_id, location_id, por, rol) values (pg_temp.id('fk'), pg_temp.id('pk'), 'prueba-264a', pg_temp.ow(), 'owner');
  j := pg_temp.unir();
  caso := 'D3'; ok := pg_temp.g('pk') = '-'; detalle := '«No es este pago» (211) también frena'; return next;
  -- editar un pago en Caja Diaria = pago nuevo + borrado del viejo en cascada (reemplazar_pago_caja; el real, en 300_concurrencia.py)
  perform pg_temp.pago('pe1', 's1', 12, 5150), pg_temp.fe('fpe', 32, 1, 12, 5150); perform pg_temp.unir(); v := pg_temp.g('pe1');
  perform pg_temp.ver(pg_temp.ow(), format('select public.fe_pago_grupo_deshacer(%L)::text', pg_temp.id('pe1')));
  delete from public.cash_movements where id = pg_temp.id('pe1'); perform pg_temp.pago('pe2', 's1', 12, 5150); j := pg_temp.unir();
  caso := 'D4'; ok := v = 'fpe/exacta_auto' and pg_temp.g('pe2') = '-' and pg_temp.t(j, 'pe2') = 'exacta' and (select por = pg_temp.ow() from public.fe_exacta_no_sola where comprobante_id = pg_temp.id('fpe'));
  detalle := 'deshecha y después editado el pago (id nuevo): tampoco se vuelve a unir sola'; return next;

  -- ── Pago duplicado
  perform pg_temp.pago('p1', 's1', 8, 7700), pg_temp.fe('f1', 41, 1, 8, 7700); j := pg_temp.unir();
  caso := 'R0'; ok := pg_temp.g('p1') = 'f1/exacta_auto' and pg_temp.t(j, 'p1') = '-'; detalle := 'el primero se une solo, sin aviso'; return next;
  perform pg_temp.pago('p2', 's1', 6, 7700); j := pg_temp.unir(); w := pg_temp.leer();
  caso := 'R1'; ok := pg_temp.t(j, 'p2') = 'ya_unida:p1' and pg_temp.g('p2') = '-'; detalle := 'el segundo avisa que ya hay un pago igual unido · ' || pg_temp.t(j, 'p2'); return next;
  caso := 'R2'; ok := pg_temp.t(j, 'p1') = 'unida_con_otro:p2' and pg_temp.g('p1') = 'f1/exacta_auto'; detalle := 'y el primero también (el segundo puede estar ya pagado y no verse en Pendientes)'; return next;
  caso := 'R3'; ok := pg_temp.t(w, 'p2') = 'ya_unida:p1' and pg_temp.t(w, 'p1') = 'unida_con_otro:p2'; detalle := 'la lectura de siempre (app abierta de antes) trae lo mismo'; return next;
  update public.cash_movements set status = 'aprobado' where id = pg_temp.id('p2'); j := pg_temp.unir();
  caso := 'R4'; ok := pg_temp.t(j, 'p1') = 'unida_con_otro:p2'; detalle := 'con el segundo ya aprobado el aviso sigue en el primero'; return next;
  insert into public.caja_pago_repetido_ok (mov_a, mov_b, location_id, confirmado_por, confirmado_rol)
    values (least(pg_temp.id('p1'), pg_temp.id('p2')), greatest(pg_temp.id('p1'), pg_temp.id('p2')), 'prueba-264a', pg_temp.ow(), 'owner'); j := pg_temp.unir();
  caso := 'R5'; ok := pg_temp.t(j, 'p2') = '-' and pg_temp.t(j, 'p1') = '-'; detalle := '«Sí, es otro pago» (266) lo apaga'; return next;
  delete from public.caja_pago_repetido_ok where location_id = 'prueba-264a';
  perform pg_temp.fe('f2', 42, 1, 6, 7700); j := pg_temp.unir();
  caso := 'R6'; ok := pg_temp.g('p2') = 'f2/exacta_auto' and pg_temp.t(j, 'p2') = '-' and pg_temp.t(j, 'p1') = '-'; detalle := 'llega la factura del segundo: se une a la suya y el aviso se va (pedido fijo)'; return next;
  perform pg_temp.pago('p3', 's1', 5, 7705), pg_temp.pago('p4', 's2', 6, 7700); j := pg_temp.unir();
  caso := 'R7'; ok := pg_temp.t(j, 'p3') = '-' and pg_temp.t(j, 'p4') = '-'; detalle := 'otro monto u otro proveedor: sin aviso'; return next;
  perform pg_temp.pago('q1', 's1', 11, 8800), pg_temp.fe('fq', 43, 1, 11, 8800); j := pg_temp.unir();
  perform pg_temp.pago('q2', 's1', 10, 8800, 'factura'); j := pg_temp.unir();
  caso := 'R8'; ok := pg_temp.t(j, 'q2') = 'ya_unida:q1'; detalle := 'el segundo trae foto de factura (la 264 no lo miraba): avisa igual · ' || pg_temp.t(j, 'q2'); return next;
  perform pg_temp.pago('q3', 's1', 9, 999, 'factura');
  update public.documents set clave_fe = pg_temp.clave(43) where linked_movement_id = pg_temp.id('q3'); j := pg_temp.unir();
  caso := 'R9'; ok := pg_temp.t(j, 'q3') = 'ya_unida:q1'; detalle := 'la foto del segundo es la MISMA factura (por clave), con otro monto: avisa · ' || pg_temp.t(j, 'q3'); return next;
  perform pg_temp.fe('fz', 44, 1, 33, 9900), pg_temp.pago('z1', 's1', 33, 9900), pg_temp.pago('z2', 's1', 31, 9900); j := pg_temp.unir();
  caso := 'R10'; ok := pg_temp.g('z1') = 'fz/exacta_auto' and pg_temp.t(j, 'z2') = 'ya_unida:z1' and pg_temp.t(j, 'z1') = 'unida_con_otro:z2';
  detalle := 'los dos ya estaban: se une el más cercano (264) y los dos avisan'; return next;

  perform pg_temp.fe('fy', 45, 1, 25, 9950), pg_temp.pago('y1', 's1', 25, 9950), pg_temp.fe('fx', 46, 1, 25, 9960), pg_temp.pago('x7', 's1', 25, 9960); perform pg_temp.unir();
  perform pg_temp.pago('y2', 's1', 18, 9950), pg_temp.pago('x8', 's1', 17, 9960); j := pg_temp.unir();
  caso := 'R11'; ok := pg_temp.t(j, 'y2') = 'ya_unida:y1' and pg_temp.t(j, 'x8') = '-'; detalle := 'avisa hasta 7 días; a 8 no'; return next;
  perform pg_temp.fe('fh', 47, 1, 24, 9970), pg_temp.pago('h1', 's1', 24, 9970); perform pg_temp.conf('h1');
  update public.cash_movements set status = 'rechazado' where id = pg_temp.id('h1'); perform pg_temp.pago('h2', 's1', 23, 9970); j := pg_temp.unir();
  caso := 'R12'; ok := pg_temp.g('h1') = 'fh/exacta_264' and pg_temp.t(j, 'h2') = '-'; detalle := 'el pago unido está rechazado: no hay otro pago del que avisar'; return next;

  -- ── Factura con foto: la compra no puede entrar dos veces al inventario
  perform pg_temp.pago('o1', 's1', 20, 7201, 'factura'); select d.id into doc from public.documents d where d.linked_movement_id = pg_temp.id('o1');
  update public.documents d set raw_json = d.raw_json || '{"items":[{"descripcion":"x","unidad":"Unid","cantidad":1}]}' where d.id = doc;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
    values ('prueba-264a', 'Producto ficticio 300', 'ud', 'cocina', 'alimentos', (select c.id from public.pl_cuentas c where c.activo order by c.id limit 1), pg_temp.ow(), 'owner') returning id into prod;
  v := pg_temp.ver(pg_temp.ow(), format('select public.inv_foto_confirmar(%L, 0, 0, ''producto'', %L, 1, 1, 7201)::text', doc, prod));
  update public.cash_movements set status = 'rechazado' where id = pg_temp.id('o1'); perform pg_temp.fe('fo', 48, 1, 20, 7201);
  insert into public.inv_linea_producto (location_id, proveedor, llave, unidad, producto_id, factor, creado_por, creado_rol)
    select 'prueba-264a', c.emisor_cedula, public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)),
           coalesce(public._inv_unidad(l.unidad, l.unidad_comercial), 'ud'), prod, 1, pg_temp.ow(), 'owner'
      from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.id = pg_temp.id('fo');
  h := pg_temp.inv(prod); perform pg_temp.pago('o2', 's1', 19, 7201); j := pg_temp.unir();
  caso := 'F1'; ok := h ~ '^[a-z]+:1$' and pg_temp.inv(prod) = h and pg_temp.g('o2') = '-' and pg_temp.t(j, 'o2') = 'exacta' and pg_temp.fj(j, 'fo') ->> 'document_id' = doc::text;
  detalle := 'pago con foto rechazado y recargado sin foto: la factura sigue con su foto y la compra entra una vez · ' || h || ' → ' || pg_temp.inv(prod) || ' · ' || left(v, 60); return next;
  perform pg_temp.pago('o3', 's1', 16, 71301), pg_temp.fe('fo3', 49, 1, 16, 71301); perform pg_temp.unir(); v := pg_temp.g('o3');
  insert into public.documents (image_path, sha256, tipo, raw_json, estado, created_at)
    values ('prueba-300/o3.jpg', md5('foto-300-o3'), 'factura', jsonb_build_object('tipo', 'factura', 'moneda', 'CRC', 'total', 71301, 'proveedor_cedula', pg_temp.ced(1)), 'nuevo', pg_temp.tt(15));
  j := pg_temp.unir(null, null); w := pg_temp.unir(null, null); w := w || jsonb_build_object('unidas', (w ->> 'unidas')::int + (pg_temp.unir() ->> 'unidas')::int);   -- y leyendo solo el local
  caso := 'F2'; ok := v = 'fo3/exacta_auto' and pg_temp.g('o3') = '-' and pg_temp.mot('o3') = 'factura_con_foto' and pg_temp.fj(j, 'fo3') ->> 'estado' = 'conciliada'
    and pg_temp.sol(j, 'o3') ->> 'motivo' = 'factura_con_foto' and (w ->> 'unidas')::int + (w ->> 'soltadas_ahora')::int = 0;
  detalle := 'la foto llega después de unir: se suelta, la factura cruza con su foto y no va y viene · ' || pg_temp.mot('o3') || ' · ' || (pg_temp.fj(j, 'fo3') ->> 'estado'); return next;

  -- ── Lo que deja de ser cierto
  update public.cash_movements set status = 'rechazado' where id = pg_temp.id('z1'); j := pg_temp.unir();
  caso := 'S1'; ok := pg_temp.g('z1') = '-' and pg_temp.mot('z1') = 'pago_rechazado' and pg_temp.g('z2') = 'fz/exacta_auto' and pg_temp.t(j, 'z2') = '-' and pg_temp.sol(j, 'z1') is null;
  detalle := 'pago rechazado: se suelta y la factura pasa al otro pago · ' || pg_temp.mot('z1'); return next;
  perform pg_temp.pago('e1', 's1', 7, 6100), pg_temp.fe('fe1', 51, 1, 7, 6100); perform pg_temp.unir();
  update public.cash_movements set amount_crc = 6500 where id = pg_temp.id('e1'); j := pg_temp.unir(); w := pg_temp.sol(j, 'e1');
  caso := 'S2'; ok := pg_temp.g('e1') = '-' and pg_temp.mot('e1') = 'monto_distinto' and (w ->> 'monto')::numeric = 6500 and (w ->> 'esperado')::numeric = 6100
    and pg_temp.fj(j, 'fe1') ->> 'pago_via' is null; detalle := 'editaron el monto: se suelta y lo dice con los dos montos · ' || coalesce(w::text, '-'); return next;
  update public.cash_movements set amount_crc = 6100 where id = pg_temp.id('e1'); j := pg_temp.unir();
  caso := 'S3'; ok := pg_temp.g('e1') = 'fe1/exacta_auto' and pg_temp.sol(j, 'e1') is null; detalle := 'lo corrigen: se vuelve a unir sola (la soltó la app, no una persona)'; return next;
  update public.cash_movements set supplier_id = pg_temp.id('s2') where id = pg_temp.id('e1'); perform pg_temp.unir();
  caso := 'S4'; ok := pg_temp.g('e1') = '-' and pg_temp.mot('e1') = 'pago_cambio'; detalle := 'otro proveedor'; return next;
  perform pg_temp.pago('e2', 's1', 7, 6200), pg_temp.fe('fe2', 52, 1, 7, 6200); perform pg_temp.unir();
  v := pg_temp.g('e2'); update public.cash_movements set location_id = 'prueba-300b' where id = pg_temp.id('e2'); perform pg_temp.unir();
  caso := 'S5'; ok := v = 'fe2/exacta_auto' and pg_temp.g('e2') = '-' and pg_temp.mot('e2') = 'pago_cambio'; detalle := 'otro local'; return next;
  perform pg_temp.pago('n1', 's1', 7, 6300), pg_temp.fe('fn1', 53, 1, 7, 6300); perform pg_temp.unir(); perform pg_temp.hace('n1', '2 days');
  perform pg_temp.nc('nc1', 61, 'fn1', 1300, now() - interval '1 day'); j := pg_temp.unir(); w := pg_temp.sol(j, 'n1');
  caso := 'S6'; ok := pg_temp.g('n1') = '-' and pg_temp.mot('n1') = 'monto_distinto' and (w ->> 'esperado')::numeric = 5000; detalle := 'nota de crédito ANTES de pagar: se suelta y dice cuánto es ahora · ' || coalesce(w::text, '-'); return next;
  perform pg_temp.pago('n2', 's1', 7, 6400), pg_temp.fe('fn2', 54, 1, 7, 6400); perform pg_temp.unir(); perform pg_temp.hace('n2', '3 days');
  update public.cash_movements set status = 'aprobado', approved_at = now() - interval '2 days' where id = pg_temp.id('n2');
  perform pg_temp.nc('nc2', 62, 'fn2', 1400, now() - interval '1 day'); j := pg_temp.unir();
  caso := 'S7'; ok := pg_temp.g('n2') = 'fn2/exacta_auto' and (pg_temp.fj(j, 'fn2') ->> 'saldo_a_favor')::numeric = 1400; detalle := 'nota DESPUÉS de pagar: sigue unida y queda el saldo a favor (212) · ' || pg_temp.g('n2'); return next;
  perform pg_temp.pago('n3', 's1', 7, 6450), pg_temp.fe('fn3', 55, 1, 7, 6450); perform pg_temp.unir(); perform pg_temp.hace('n3', '3 days');
  perform pg_temp.nc('nc3', 63, 'fn3', 1450, now() - interval '2 days');
  update public.cash_movements set status = 'aprobado', approved_at = now() - interval '1 day' where id = pg_temp.id('n3'); j := pg_temp.unir();
  caso := 'S8'; ok := pg_temp.g('n3') = '-' and pg_temp.sol(j, 'n3') ->> 'pago_estado' = 'aprobado'; detalle := 'nota después de unir y ANTES de pagar, y se pagó entero: se suelta y queda a la vista'; return next;
  perform pg_temp.pago('x1', 's1', 7, 6500), pg_temp.fe('fx1', 56, 1, 7, 6500), pg_temp.pago('x2', 's1', 7, 6600), pg_temp.fe('fx2', 57, 1, 7, 6600),
          pg_temp.pago('x3', 's1', 7, 6700), pg_temp.fe('fx3', 58, 1, 7, 6700), pg_temp.pago('x4', 's1', 7, 6800), pg_temp.fe('fx4', 59, 1, 7, 6800),
          pg_temp.pago('x5', 's1', 7, 6900), pg_temp.fe('fx5', 60, 1, 7, 6900);
  perform pg_temp.unir(); v := concat_ws(' ', pg_temp.g('x1'), pg_temp.g('x2'), pg_temp.g('x3'), pg_temp.g('x4'), pg_temp.g('x5'));
  update public.fe_comprobantes set total_comprobante = 6550 where id = pg_temp.id('fx1');
  insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, por, rol) values (pg_temp.id('fx2'), 'otra_empresa', 'prueba-264a', pg_temp.ow(), 'owner');
  insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, location_destino, por, rol) values (pg_temp.id('fx3'), 'otro_local', 'prueba-264a', 'prueba-300b', pg_temp.ow(), 'owner');
  insert into public.fe_cruces (comprobante_id, location_id, decision, estado, nota, resuelto_por, resuelto_rol) values (pg_temp.id('fx4'), 'prueba-264a', 'descartar', 'descartada', 'prueba', pg_temp.ow(), 'owner');
  delete from public.cash_movements where id = pg_temp.id('x5');
  j := pg_temp.unir();
  caso := 'S9'; ok := v = 'fx1/exacta_auto fx2/exacta_auto fx3/exacta_auto fx4/exacta_auto fx5/exacta_auto'
    and concat_ws(' ', pg_temp.mot('x1'), pg_temp.mot('x2'), pg_temp.mot('x3'), pg_temp.mot('x4')) = 'monto_distinto factura_no_cuenta factura_no_cuenta factura_no_cuenta'
    and concat(pg_temp.g('x1'), pg_temp.g('x2'), pg_temp.g('x3'), pg_temp.g('x4')) = '----' and pg_temp.fj(j, 'fx5') ->> 'pago_via' is null;
  detalle := 'la factura cambia de total, sale a otra empresa, a otro local, se descarta; y borran el pago · ' || concat_ws(' ', pg_temp.mot('x1'), pg_temp.mot('x2'), pg_temp.mot('x3'), pg_temp.mot('x4')); return next;
  update public.cash_movements set status = 'rechazado' where id = pg_temp.id('pa'); j := pg_temp.unir();
  caso := 'S10'; ok := pg_temp.g('pa') = 'fa/exacta_264'; detalle := 'lo que confirmó una persona no lo suelta la app'; return next;

  perform pg_temp.pago('u1', 's1', 7, 1), pg_temp.fe('fu', 64, 1, 7, 150.25), pg_temp.pago('u2', 's1', 7, 6950), pg_temp.fe('fu2', 65, 1, 7, 6950);
  update public.fe_comprobantes set moneda = 'USD', tipo_cambio = 500 where id = pg_temp.id('fu'); update public.cash_movements set amount_crc = 0, amount_usd = 150.25 where id = pg_temp.id('u1');
  perform pg_temp.unir(); j := pg_temp.unir();
  caso := 'S11'; ok := pg_temp.g('u1') = 'fu/exacta_auto' and pg_temp.mot('u1') = '-'; detalle := 'en dólares: se une y no se suelta'; return next;
  -- fuera de los 120 días del cruce (acá: con el cruce vacío) las reglas que no son del monto siguen valiendo
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.ow(), 'role', 'authenticated')::text, true);
  v := (select count(*)::text from public._fe_exactas_por_soltar('prueba-264a', '{}') x where x.movimiento = pg_temp.id('u2'));
  insert into public.fe_respuestas (clave, mensaje, fuente, huella) values (pg_temp.clave(65), 'rechazado', 'prueba-300', md5('r300') || md5('r300b'));
  v := v || (select string_agg(x.motivo, ',') from public._fe_exactas_por_soltar('prueba-264a', '{}') x where x.movimiento = pg_temp.id('u2'));
  perform set_config('request.jwt.claims', '', true);
  caso := 'S12'; ok := v = '0factura_no_cuenta'; detalle := 'factura vieja que Hacienda rechaza: se suelta · ' || coalesce(v, 'null'); return next;

  -- ── Interruptor y locales
  perform pg_temp.pago('l1', 's1', 4, 5200), pg_temp.fe('fl1', 71, 1, 4, 5200);
  v := pg_temp.ver((select ma from _u300), 'insert into public.compras_avisos_local (location_id, exactas_solas) values (''prueba-264a'', false) returning ''entró''');
  caso := 'L1'; ok := v like 'ERR 42501%'; detalle := 'el manager no toca el interruptor · ' || v; return next;
  v := pg_temp.ver(pg_temp.ow(), 'insert into public.compras_avisos_local (location_id, exactas_solas) values (''prueba-264a'', false) returning ''entró''');
  update public.cash_movements set status = 'rechazado' where id = pg_temp.id('p1'); j := pg_temp.unir();
  caso := 'L2'; ok := v = 'entró' and pg_temp.g('l1') = '-' and pg_temp.t(j, 'l1') = 'exacta' and pg_temp.g('p1') = '-'; detalle := 'apagado por el owner: no une (queda el botón) y lo que dejó de ser cierto se suelta igual · ' || v; return next;
  delete from public.compras_avisos_local where location_id = 'prueba-264a';
  insert into public.compras_avisos_local (location_id, avisos_manager) values ('prueba-264a', true);   -- la fila de los avisos no dice nada de esto: prendido
  insert into public.compras_avisos_local (location_id, exactas_solas) values ('prueba-300b', false);
  -- otro local con su pareja
  perform pg_temp.pago('b1', 's1', 4, 5300), pg_temp.fe('fb1', 72, 1, 4, 5300), pg_temp.pago('c1', 's1', 4, 5400), pg_temp.fe('fc1', 73, 1, 4, 5400);
  update public.cash_movements set location_id = 'prueba-300b' where id = pg_temp.id('b1'); update public.fe_comprobantes set location_id = 'prueba-300b' where id = pg_temp.id('fb1');
  update public.cash_movements set location_id = 'santa-teresa' where id = pg_temp.id('c1'); update public.fe_comprobantes set location_id = 'santa-teresa' where id = pg_temp.id('fc1');
  j := pg_temp.unir((select ma from _u300), 'prueba-300b');
  w := pg_temp.unir((select ms from _u300), null);
  caso := 'L3'; ok := j ->> 'error' like 'ERR 42501%' and pg_temp.t(w, 'c1') = 'exacta' and pg_temp.g('c1') = '-' and pg_temp.g('l1') = '-'; detalle := 'manager: ni otro local, ni escribir sin local asignado · ' || (j ->> 'error'); return next;
  j := pg_temp.unir((select ma from _u300), null);
  caso := 'L4'; ok := pg_temp.g('l1') = 'fl1/exacta_auto' and pg_temp.g('b1') = '-' and pg_temp.g('c1') = '-'
    and (select g.confirmado_por is null from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = pg_temp.id('l1')); detalle := 'manager con su local: une solo ahí, y tampoco queda como persona'; return next;
  j := pg_temp.unir(null, null);
  caso := 'L5'; ok := pg_temp.g('b1') = '-' and pg_temp.g('c1') = 'fc1/exacta_auto'; detalle := 'owner, todos los locales: respeta el interruptor de cada uno'; return next;

  -- ── Permisos y falla de escritura
  j := pg_temp.unir((select sal_id from _c264)); v := pg_temp.ver(null, 'select public.fe_pago_exactas_unir(null)::text');
  caso := 'P1'; ok := j ->> 'error' like 'ERR 42501%' and v like 'ERR 42501%'; detalle := 'salonero y anon: 42501'; return next;
  v := concat_ws(' ', pg_temp.ver(pg_temp.ow(), 'select 1 from public._fe_exactas_por_unir(null, null)'), pg_temp.ver(pg_temp.ow(), 'select 1 from public._fe_exactas_por_soltar(null, null)'),
    pg_temp.ver(pg_temp.ow(), 'select public._fe_pago_exactas_json(null, null)::text'), pg_temp.ver(pg_temp.ow(), 'update public.fe_pago_grupos set vigente = false returning 1'));
  caso := 'P2'; ok := (length(v) - length(replace(v, 'ERR 42501', ''))) / length('ERR 42501') = 4; detalle := 'las tres internas y la tabla, cerradas también al owner · ' || v; return next;
  begin
    insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_rol, origen) values (pg_temp.id('pc1'), pg_temp.id('fc'), 'prueba-264a', 'owner', 'exacta_264'); v := 'entró';
  exception when check_violation then v := 'check'; end;
  caso := 'P3'; ok := v = 'check'; detalle := 'sin persona solo lo que unió la app'; return next;
  perform pg_temp.pago('w1', 's1', 3, 5500), pg_temp.fe('fw1', 81, 1, 3, 5500), pg_temp.pago('w2', 's1', 3, 5600), pg_temp.fe('fw2', 82, 1, 3, 5600);
  create function pg_temp.rompe() returns trigger language plpgsql as $r$ begin if new.cash_movement_id = pg_temp.id('w2') then raise exception 'rota a propósito'; end if; return new; end $r$;
  create trigger trg_rompe before insert on public.fe_pago_grupos for each row execute function pg_temp.rompe();
  j := pg_temp.unir(); drop trigger trg_rompe on public.fe_pago_grupos;
  caso := 'E1'; ok := j ->> 'error_unir' = 'P0001' and pg_temp.g('w1') = '-' and pg_temp.t(j, 'w1') = 'exacta' and pg_temp.fj(j, 'fw1') ->> 'pago_via' is null and jsonb_array_length(j -> 'cruce' -> 'comprobantes') > 0;
  detalle := 'no se pudo escribir: la pantalla igual recibe el cruce y los pares, y nada quedó a medias · ' || coalesce(j ->> 'error_unir', '-'); return next;
end $$;
grant execute on all functions in schema pg_temp to public;
create temp table _r300 (n serial, caso text, ok boolean, det text) on commit drop;
create function pg_temp.correr() returns jsonb language plpgsql as $$
declare v jsonb;
begin
  begin
    select jsonb_agg(jsonb_build_object('caso', c.caso, 'ok', coalesce(c.ok, false), 'd', left(c.detalle, 400))) into v from pg_temp.casos() c;
    raise exception 'DESHACER';
  exception when others then if sqlerrm <> 'DESHACER' then v := jsonb_build_array(jsonb_build_object('caso', 'REVIENTA', 'ok', false, 'd', sqlerrm)); end if;
  end;
  return v;
end $$;

-- @@GUARDA@@
-- @@300@@

insert into _r300 (caso, ok, det) select x ->> 'caso', (x ->> 'ok')::boolean, x ->> 'd' from jsonb_array_elements(pg_temp.correr()) x;
-- @@MUTACIONES@@
-- @@ROLLBACK@@
do $fin$ declare t int; m text; begin
  select count(*), string_agg(caso || ' [' || left(coalesce(det, ''), 400) || ']', E'\n  ') filter (where ok is not true) into t, m from _r300;
  if m is null then raise exception '300-OK · pasaron % de %', t, t; else raise exception E'300-FALLAN (de %):\n  %', t, m; end if;
end $fin$;
rollback;
