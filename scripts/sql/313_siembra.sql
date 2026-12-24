-- 313_siembra · datos FICTICIOS al azar (con semilla) para comparar la función vieja con la nueva y para medir. SOLO Postgres LOCAL:
-- lo cargan 313_equivalencia.py y 313_medir.py. Va en el esquema t313. Sin triggers ni FK (session_replication_role), para poder
-- armar también los estados raros. Nombres, cédulas y montos inventados.
create schema t313;
create table t313.yo (rol text primary key, id uuid);
insert into t313.yo select r, ('00000000-0000-4000-8313-0000000000' || lpad(n::text, 2, '0'))::uuid
  from unnest(array['owner', 'contador', 'manager', 'manager_sin_local', 'cajero', 'owner_inactivo']) with ordinality x(r, n);
insert into public.locations (id, name, is_active) values ('e15-a', 'Local de prueba A', true), ('e15-b', 'Local de prueba B', true) on conflict do nothing;
insert into auth.users (id, raw_user_meta_data) select id, jsonb_build_object('full_name', 'Ficticio ' || rol) from t313.yo;
update public.profiles p set is_active = (y.rol <> 'owner_inactivo'),
       role = (case when y.rol like 'owner%' then 'owner' when y.rol like 'manager%' then 'manager' else y.rol end)::public.user_role
  from t313.yo y where p.id = y.id;
delete from public.profile_locations where profile_id in (select id from t313.yo);
insert into public.profile_locations (profile_id, location_id) select id, 'e15-a' from t313.yo where rol = 'manager';

create function t313.az(n integer) returns integer language sql volatile as $$ select floor(random() * n)::integer $$;   -- 0 … n-1
create function t313.p(x numeric) returns boolean language sql volatile as $$ select random() < x $$;
create function t313.ced(n integer) returns text language sql immutable as $$ select '3101313' || lpad(n::text, 3, '0') $$;
create function t313.clave(n integer) returns text language sql immutable as $$ select '506011226' || lpad(n::text, 40, '0') || '7' $$;
create function t313.como(p_rol text) returns void language sql as $$
  select set_config('request.jwt.claims', case when p_rol = 'anon' then '{"role":"anon"}'
    else json_build_object('sub', (select id from t313.yo where rol = p_rol), 'role', 'authenticated')::text end, false) $$;

create function t313.limpiar() returns void language plpgsql as $$ begin
  set local session_replication_role = replica;
  delete from public.fe_cruces; delete from public.fe_pago_grupos; delete from public.fe_nota_decisiones; delete from public.fe_referencias; delete from public.fe_lineas;
  delete from public.fe_clasificaciones; delete from public.fe_respuestas; delete from public.fe_exacta_no_sola; delete from public.fe_servicio_pago_descartes;
  delete from public.fe_emisor_servicio; delete from public.caja_pago_repetido_ok; delete from public.documents; delete from public.fe_comprobantes;
  delete from public.fe_emisor_proveedor; delete from public.proveedor_compras_config; delete from public.cash_movements; delete from public.suppliers;
  set local session_replication_role = origin;
end $$;

-- p: prov, fe (vivas), hist, notas, pagos, dias (en cuántos días caen), montos (cuántos montos distintos: pocos = muchos empates), raro (0 a 1);
-- uno_por_factura: cada factura con un solo pago y el resto de los pagos sin factura (lo normal en prod; sin eso, casi todo son repetidos)
create function t313.sembrar(p jsonb, semilla double precision) returns void language plpgsql as $$
declare
  hoy date := (now() at time zone 'America/Costa_Rica')::date;
  dias int := (p ->> 'dias')::int; montos int := (p ->> 'montos')::int; raro numeric := (p ->> 'raro')::numeric; np int := (p ->> 'prov')::int;
  v_ow uuid := (select id from t313.yo where rol = 'owner');
  r record; s record; i uuid; m uuid; v_loc text; v_tot numeric; v_mon text; v_d date; k int; v_ced text; v_sup uuid;
begin
  perform setseed(semilla);
  set local session_replication_role = replica;
  update public.fe_ajustes set corte_historico = ((hoy - 60)::timestamp) at time zone 'America/Costa_Rica', cruce_exacta_auto = t313.p(0.5);
  -- proveedores: con y sin cédula, con uno, dos o ningún emisor, vínculo apagado, cédula distinta a la del emisor
  for k in 1 .. np loop
    insert into public.suppliers (name, cedula) values ('Proveedor de prueba 313-' || k, case when t313.p(1 - raro * .5) then t313.ced(k) end) returning id into v_sup;
    insert into public.fe_emisor_proveedor (cedula, supplier_id, activo) values (t313.ced(k), v_sup, t313.p(1 - raro * .1));
    if t313.p(raro * .2) then insert into public.fe_emisor_proveedor (cedula, supplier_id, activo) values (t313.ced(500 + k), v_sup, true); end if;
    if t313.p(raro * .1) then insert into public.fe_emisor_proveedor (cedula, supplier_id, activo) values (t313.ced(k) || 'A', v_sup, true); end if;   -- mismos dígitos
    -- otro proveedor (inactivo) con la misma cédula: sus fotos cuentan para las facturas de este
    if t313.p(raro * .2) then
      insert into public.suppliers (name, cedula, is_active) values ('Proveedor de prueba 313-' || k || ' repetido', t313.ced(k), false);
    end if;
    if t313.p(raro * .3) then
      insert into public.proveedor_compras_config (supplier_id, location_id, ventana_antes, ventana_despues, margen_pct, margen_min)
      values (v_sup, 'e15-a', t313.az(20), t313.az(40), t313.az(5), t313.az(300));
    end if;
    if t313.p(raro * .15) then
      insert into public.fe_emisor_servicio (location_id, cedula, es_servicio, pago, cuenta_pl, por, rol) values ('e15-a', t313.ced(k), t313.p(.7), case when t313.p(.5) then 'banco' else 'caja' end, '6100', v_ow, 'owner');
    end if;
  end loop;
  -- facturas (vivas y anteriores al corte)
  for k in 1 .. (p ->> 'fe')::int + (p ->> 'hist')::int loop
    v_d := case when k <= (p ->> 'fe')::int then hoy - t313.az(dias) else hoy - 61 - t313.az(200) end;
    -- pocos proveedores se llevan casi todo, como en prod
    v_ced := t313.ced(1 + floor(np * power(random(), 2.2))::int);
    select ep.cedula into v_ced from public.fe_emisor_proveedor ep where regexp_replace(ep.cedula, '\D', '', 'g') = v_ced or ep.supplier_id = (select e2.supplier_id from public.fe_emisor_proveedor e2 where e2.cedula = v_ced) order by random() limit 1;
    v_tot := 1000 + 500 * t313.az(montos) + case when t313.p(.3) then .4 else 0 end;
    v_mon := case when t313.p(.06) then 'USD' else 'CRC' end;
    insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, total_comprobante,
                                        xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
    select case when z.ep = 'receptor_distinto' then null when t313.p(.92 - raro * .2) then 'e15-a' else 'e15-b' end, t313.clave(k), case when t313.p(.04) then 'tiquete' else 'factura' end, '4.4',
           lpad(k::text, 20, '0'), ((v_d + make_time(t313.az(24), 0, 0)) at time zone 'America/Costa_Rica'), v_ced, 'Emisor de prueba', v_mon, v_tot, 'p/' || k, md5(k::text) || md5('b' || k), z.ep,
           case when z.ep <> 'ok' then 'prueba' end, 'prueba-313', (v_d + 1)::timestamp at time zone 'America/Costa_Rica'
      from (select case when t313.p(raro * .03) then 'revisar' when t313.p(raro * .02) then 'receptor_distinto' else 'ok' end as ep offset 0) z
    returning id into i;
    insert into public.fe_lineas (comprobante_id, numero_linea, cabys, codigo_comercial, detalle, cantidad, unidad, precio_unitario, monto_total, subtotal, impuesto_neto, total_linea)
    select i, n, case when t313.p(raro * .1) then '8310000000000' else '2300000000000' end, 'C' || t313.az(6), 'Renglón ' || t313.az(6), 1 + t313.az(2), case when t313.p(raro * .1) then 'Sp' else 'Unid' end, 10, 10, 10, 0, 10
      from generate_series(1, coalesce((p ->> 'lineas')::int, 1 + t313.az(2))) n;
    if t313.p(raro * .06) then
      insert into public.fe_clasificaciones (comprobante_id, clase, location_destino, por, rol)
      select i, c, case when c = 'otro_local' then case when t313.p(.5) then 'e15-a' else 'e15-b' end end, v_ow, 'owner' from (select (array['otro_local', 'otra_empresa', 'personal', 'normal'])[1 + t313.az(4)] as c offset 0) z;
    end if;
    if t313.p(raro * .05) then insert into public.fe_respuestas (clave, mensaje, fuente, huella) values (t313.clave(k), case when t313.p(.6) then 'rechazado' else 'aceptado' end, 'p', md5('x') || md5('y')); end if;
    if t313.p(raro * .03) and k > 5 then   -- una factura que sustituye (o nombra) a otra, a veces de otro emisor
      insert into public.fe_referencias (comprobante_id, orden, codigo, numero) values (i, 1, (array['01', '05', '15', '04'])[1 + t313.az(4)], case when t313.p(.7) then t313.clave(1 + t313.az(k)) else lpad((1 + t313.az(k))::text, 20, '0') end);
    end if;
  end loop;
  -- notas de crédito y débito
  for k in 1 .. (p ->> 'notas')::int loop
    select * into s from public.fe_comprobantes c where c.tipo in ('factura', 'tiquete') and c.location_id is not null order by random() limit 1;
    insert into public.fe_comprobantes (location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_nombre, moneda, total_comprobante, xml_path, xml_sha256, estado_parseo, fuente, recibido_en)
    values (case when t313.p(.95) then s.location_id else 'e15-b' end, t313.clave(900000 + k), case when t313.p(.8) then 'nota_credito' else 'nota_debito' end, '4.4', lpad((900000 + k)::text, 20, '0'), s.fecha_emision + interval '2 days',
            case when t313.p(.95) then s.emisor_cedula else t313.ced(1) end, 'Emisor de prueba', s.moneda, case when t313.p(.4) then s.total_comprobante when t313.p(.1) then s.total_comprobante * 2 else 500 end,
            'n/' || k, md5('n' || k) || md5('m' || k), 'ok', 'prueba-313', least(s.fecha_emision + interval '3 days', now() - interval '1 hour')) returning id into i;
    insert into public.fe_referencias (comprobante_id, orden, codigo, numero) values (i, 1, (array['01', '02', '03', '05', '08'])[1 + t313.az(5)], case when t313.p(.8) then s.clave else s.consecutivo end);
    if t313.p(raro * .3) then
      insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, nota, por, rol)
      select i, s.location_id, d, case when d = 'unir' then s.id end, case when d = 'efecto' then 'devolucion' end, 'prueba', v_ow, 'owner' from (select (array['unir', 'sin_factura', 'efecto'])[1 + t313.az(3)] as d offset 0) z;
    end if;
  end loop;
  -- pagos: la mayoría cerca de una factura del mismo proveedor; con foto factura, proforma o sin foto
  for k in 1 .. (p ->> 'pagos')::int loop
    select c.*, ep.supplier_id as sup into s from public.fe_comprobantes c join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula
     where c.tipo in ('factura', 'tiquete') and c.fecha_emision > now() - interval '125 days' offset case when (p ->> 'uno_por_factura')::boolean then (k - 1) % (p ->> 'fe')::int else t313.az((p ->> 'fe')::int) end limit 1;
    if s is null then select c.*, ep.supplier_id as sup into s from public.fe_comprobantes c join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula where c.tipo = 'factura' limit 1; end if;
    v_tot := round(s.total_comprobante, 0) + (array[0, 0, 0, 0, 0, 0, 1, 2, 500, -500])[1 + t313.az(10)];
    if (p ->> 'uno_por_factura')::boolean and k > (p ->> 'fe')::int then v_tot := 2000000 + 10 * k; end if;   -- como en prod: el resto son compras sin factura electrónica
    insert into public.cash_movements (created_by, movement_type, amount_crc, amount_usd, description, status, location_id, created_at, approved_at, supplier_id)
    values (v_ow, (case when t313.p(raro * .05) then 'ingreso' when t313.p(.15) then 'egreso_operativo' else 'egreso_mercaderia' end)::public.movement_type,
            case when s.moneda = 'USD' then 0 else v_tot end, case when s.moneda = 'USD' then v_tot when t313.p(raro * .02) then 5 else 0 end, 'Prueba 313',
            (case when t313.p(.08) then 'rechazado' when t313.p(.5) then 'aprobado' else 'pendiente' end)::public.movement_status, case when t313.p(.95) then coalesce(s.location_id, 'e15-a') else 'e15-b' end,
            s.fecha_emision + make_interval(days => t313.az(13) - 5, hours => t313.az(24)), s.fecha_emision + interval '2 days',
            case when t313.p(raro * .04) then null when t313.p(raro * .06) then (select id from public.suppliers order by random() limit 1) when t313.p(raro * .3) then coalesce((select o.id from public.suppliers o where not o.is_active and o.cedula = regexp_replace(s.emisor_cedula, '\D', '', 'g')), s.sup) else s.sup end) returning id into m;
    if t313.p(coalesce((p ->> 'foto')::numeric, .45)) then
      for r in select n from generate_series(1, case when t313.p(raro * .1) then 2 else 1 end) n loop
        insert into public.documents (image_path, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
        select 'f', case when t313.p(.2) then case when t313.p(.7) then s.clave else t313.clave(800000 + k) end end, z.t,
               case when t313.p(raro * .08) then jsonb_build_object('documentos', jsonb_build_array(z.v, z.v || jsonb_build_object('total', (v_tot + 500)::text))) else z.v end,
               case when t313.p(raro * .05) then 'descartado' when t313.p(.95) then 'procesado' else 'nuevo' end, case when t313.p(1 - raro * .15) then m end, s.fecha_emision + make_interval(days => t313.az(5))
          from (select case when t313.p(.65) then 'factura' when t313.p(.9) then 'proforma' end as t,
                       jsonb_strip_nulls(jsonb_build_object('moneda', case when t313.p(.95) then s.moneda end, 'total', case when t313.p(.1) then null when t313.p(.8) then v_tot::text else '777' end,
                                          'proveedor_cedula', case when t313.p(.8) then regexp_replace(s.emisor_cedula, '\D', '', 'g') end)) as v offset 0) z;
      end loop;
    end if;
    -- fotos que solo se ligan por la clave (en el documento o en lo leído), sueltas o con el pago de otro proveedor
    if t313.p(raro * .08) then
      insert into public.documents (image_path, clave_fe, tipo, raw_json, estado, linked_movement_id, created_at)
      select 'g', case when z.en_doc then c.clave end, 'factura', jsonb_strip_nulls(jsonb_build_object('moneda', c.moneda, 'total', c.total_comprobante::text, 'clave_fe', case when not z.en_doc then ' ' || c.clave end)),
             'procesado', case when z.otro then (select id from public.cash_movements order by random() limit 1) end, c.fecha_emision
        from (select t313.p(.5) as en_doc, t313.p(.5) as otro offset 0) z, lateral (select * from public.fe_comprobantes where tipo = 'factura' order by random() limit 1) c
       where z.otro or c.location_id is not null;
      if t313.p(.5) then update public.documents set estado = 'nuevo' where image_path = 'g' and linked_movement_id is null; end if;
    end if;
  end loop;
  -- decisiones a mano: una foto elegida (a veces de otra cédula) o la factura descartada
  for s in select c.id, c.location_id from public.fe_comprobantes c where c.tipo = 'factura' order by random() limit ((p ->> 'fe')::int * raro * .08)::int loop
    if t313.p(.6) then
      insert into public.fe_cruces (comprobante_id, location_id, document_id, decision, estado, resuelto_por, resuelto_rol)
      select s.id, s.location_id, d.id, 'elegir', 'conciliada', v_ow, 'owner' from public.documents d order by random() limit 1 on conflict do nothing;
    else
      insert into public.fe_cruces (comprobante_id, location_id, decision, estado, nota, resuelto_por, resuelto_rol) values (s.id, s.location_id, 'descartar', 'descartada', 'prueba', v_ow, 'owner');
    end if;
  end loop;
  -- pagos ya unidos (por una persona, por la app o deshechos)
  for s in select distinct on (c.id) c.id as cid, mv.id as mov, mv.location_id from public.fe_comprobantes c join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula
             join public.cash_movements mv on mv.supplier_id = ep.supplier_id and abs(mv.amount_crc - c.total_comprobante) <= 1 where c.tipo = 'factura' order by c.id, random() loop
    if t313.p(coalesce((p ->> 'unidas')::numeric, .15)) then
      insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, origen, vigente, deshecho_en, deshecho_por, confirmado_en)
      select s.mov, s.cid, s.location_id, case when z.app then null else v_ow end, case when z.app then 'app' else 'owner' end, case when z.app then 'exacta_auto' else 'exacta_264' end, z.v,
             case when not z.v then now() end, case when not z.v then v_ow end, now() - interval '10 days'
        from (select t313.p(.5) as app, t313.p(.85) as v offset 0) z
       where not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = s.mov);
    end if;
  end loop;
  insert into public.fe_exacta_no_sola (comprobante_id, por) select distinct comprobante_id, v_ow from public.fe_pago_grupos where not vigente on conflict do nothing;
  insert into public.fe_servicio_pago_descartes (cash_movement_id, comprobante_id, location_id, por, rol)
  select mv.id, c.id, mv.location_id, v_ow, 'owner' from public.fe_comprobantes c join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula
    join public.cash_movements mv on mv.supplier_id = ep.supplier_id and mv.amount_crc = c.total_comprobante where t313.p(raro * .05) limit 5 on conflict do nothing;
  set local session_replication_role = origin;
end $$;
