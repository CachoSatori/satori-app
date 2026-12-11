-- 250 · Hora por plato en las líneas del PoS (puente unificado, 11-dic-2026).
--
-- QUÉ: cinco columnas NULAS y SIN default en `pos_ndf_ticket_lines` con las horas de `FAC_PedidosDet` (comandada,
-- enviada a cocina, preparando, lista, servida), y `pos_ndf_ingestar` las guarda. Solo traer y guardar: sin reportes.
-- Ninguna fila existente cambia (columnas nuevas en null). Nada de plata: no toca montos, ni tickets, ni cursor.
--
-- COMPATIBLE HACIA ATRÁS, en los cuatro órdenes posibles:
--   · Edge/puente viejos + base con la 250: las claves no vienen → `x ->> …` es null → columnas en null.
--   · Edge/puente nuevos + base SIN la 250: la 082 ignora las claves que no conoce (lee por nombre del jsonb).
--   · La 250 NO cambia la firma ni los permisos de `pos_ndf_ingestar` (create or replace del cuerpo de la 082 en prod,
--     md5 del cuerpo dab8ffdf…, con un único cambio: el insert de líneas).
-- Una hora ilegible NO tumba el lote (el lote es todo o nada): `pos_ndf_hora_linea` devuelve null en vez de fallar.
-- Exige zona explícita, igual que el Edge (nunca interpreta un naive con la zona del servidor).

alter table public.pos_ndf_ticket_lines
  add column if not exists comandada_en      timestamptz,
  add column if not exists enviada_cocina_en timestamptz,
  add column if not exists preparando_en     timestamptz,
  add column if not exists lista_en          timestamptz,
  add column if not exists servida_en        timestamptz;

comment on column public.pos_ndf_ticket_lines.comandada_en      is 'FAC_PedidosDet.FechaRegistra (hora CR con zona). Null: sin cruce inequívoco o puente viejo. Mig 250.';
comment on column public.pos_ndf_ticket_lines.enviada_cocina_en is 'FAC_PedidosDet.FechaEnvia: envío a cocina. Mig 250.';
comment on column public.pos_ndf_ticket_lines.preparando_en     is 'FAC_PedidosDet.FechaPreparando. Mig 250.';
comment on column public.pos_ndf_ticket_lines.lista_en          is 'FAC_PedidosDet.FechaPrepara: plato listo. Mig 250.';
comment on column public.pos_ndf_ticket_lines.servida_en        is 'FAC_PedidosDet.FechaSirve. Mig 250.';

-- Texto → instante. Solo con zona explícita (Z o ±hh:mm); cualquier otra cosa → null (nunca error, nunca inventa).
create or replace function public.pos_ndf_hora_linea(p text)
returns timestamptz
language plpgsql
stable
set search_path = public, pg_temp
as $$
begin
  if p is null or p !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' then
    return null;
  end if;
  return p::timestamptz;
exception when others then
  return null;
end;
$$;
revoke all on function public.pos_ndf_hora_linea(text) from public, anon, authenticated;

create or replace function public.pos_ndf_ingestar(p_local text, p_tickets jsonb, p_lineas jsonb, p_open jsonb, p_cursor jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_ids        jsonb;
  v_tickets    int := 0;
  v_lineas     int := 0;
  v_open       int := 0;
  v_borradas   int := 0;
  v_cur        public.pos_ndf_cursor%rowtype;
  v_fac        text;
  v_fec        timestamptz;
  v_max_c      text;
  v_min_r      numeric;
  v_alto       text;
  v_corte      text;
  v_min_r_lote numeric;
  v_min_r_bd   numeric;
  v_recalcula  boolean := false;
begin
  if p_local is null or p_local !~ '^[a-z0-9-]{2,40}$' then
    raise exception 'local no válido' using errcode = 'P0001';
  end if;
  if jsonb_typeof(coalesce(p_tickets, '[]')) <> 'array' or jsonb_typeof(coalesce(p_lineas, '[]')) <> 'array'
     or (p_open is not null and jsonb_typeof(p_open) <> 'array') then
    raise exception 'lote no válido' using errcode = 'P0001';
  end if;

  -- Un lote a la vez por local: el segundo POST espera al primero.
  perform pg_advisory_xact_lock(hashtextextended('pos_ndf_ingest:' || p_local, 0));

  -- 1. Tickets: upsert por (local, numero_factura). Pisa con lo último leído (si el PoS corrigió un monto, vale la
  --    corrección). `local` sale del parámetro, nunca del lote.
  with entrantes as (
    select t.* from jsonb_populate_recordset(null::public.pos_ndf_tickets, coalesce(p_tickets, '[]')) t
  ), up as (
    insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, fecha_cierra, estado, tipo, area, canal, mesa,
      salonero_login, registrado_por, turno, cajero_login, numero_pedido, efectivo_crc, tarjeta_crc, electronico_crc,
      deposito_crc, cheque_crc, cxc_crc, dolares_efectivo, dolares_tarjeta, vuelto_crc, descuento_crc, con_servicio,
      servicio_crc, valor_servido_crc, iva_crc, regalia_crc, clase_ingreso, pax_nativo, pax_articulo, pax, pax_alerta,
      total_crc, total_fuente, area_factura, mesa_factura, consecutivo_fe, clave_fe, pedido_abierto_en, ingested_at)
    select p_local, e.numero_factura, e.fecha_registra, e.fecha_cierra, e.estado, e.tipo, e.area, e.canal, e.mesa,
      e.salonero_login, e.registrado_por, e.turno, e.cajero_login, e.numero_pedido, e.efectivo_crc, e.tarjeta_crc,
      e.electronico_crc, e.deposito_crc, e.cheque_crc, e.cxc_crc, e.dolares_efectivo, e.dolares_tarjeta, e.vuelto_crc,
      e.descuento_crc, e.con_servicio, e.servicio_crc, e.valor_servido_crc, e.iva_crc, e.regalia_crc, e.clase_ingreso,
      e.pax_nativo, e.pax_articulo, e.pax, e.pax_alerta, e.total_crc, e.total_fuente, e.area_factura, e.mesa_factura,
      e.consecutivo_fe, e.clave_fe, e.pedido_abierto_en, now()
      from entrantes e
    on conflict (local, numero_factura) do update set
      fecha_registra = excluded.fecha_registra, fecha_cierra = excluded.fecha_cierra, estado = excluded.estado,
      tipo = excluded.tipo, area = excluded.area, canal = excluded.canal, mesa = excluded.mesa,
      salonero_login = excluded.salonero_login, registrado_por = excluded.registrado_por, turno = excluded.turno,
      cajero_login = excluded.cajero_login, numero_pedido = excluded.numero_pedido, efectivo_crc = excluded.efectivo_crc,
      tarjeta_crc = excluded.tarjeta_crc, electronico_crc = excluded.electronico_crc, deposito_crc = excluded.deposito_crc,
      cheque_crc = excluded.cheque_crc, cxc_crc = excluded.cxc_crc, dolares_efectivo = excluded.dolares_efectivo,
      dolares_tarjeta = excluded.dolares_tarjeta, vuelto_crc = excluded.vuelto_crc, descuento_crc = excluded.descuento_crc,
      con_servicio = excluded.con_servicio, servicio_crc = excluded.servicio_crc,
      valor_servido_crc = excluded.valor_servido_crc, iva_crc = excluded.iva_crc, regalia_crc = excluded.regalia_crc,
      clase_ingreso = excluded.clase_ingreso, pax_nativo = excluded.pax_nativo, pax_articulo = excluded.pax_articulo,
      pax = excluded.pax, pax_alerta = excluded.pax_alerta, total_crc = excluded.total_crc,
      total_fuente = excluded.total_fuente, area_factura = excluded.area_factura, mesa_factura = excluded.mesa_factura,
      consecutivo_fe = excluded.consecutivo_fe, clave_fe = excluded.clave_fe,
      pedido_abierto_en = excluded.pedido_abierto_en, ingested_at = now()
    returning id, numero_factura
  )
  select coalesce(jsonb_object_agg(numero_factura, id), '{}'::jsonb), count(*) into v_ids, v_tickets from up;

  -- 2. Líneas: se REEMPLAZAN enteras para las facturas del lote (borrar + insertar, dentro de la misma transacción).
  delete from public.pos_ndf_ticket_lines l
   where l.ticket_id in (select (value #>> '{}')::uuid from jsonb_each(v_ids));
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia,
                                           es_pax, es_extra, es_cortesia, usuario_registra,
                                           comandada_en, enviada_cocina_en, preparando_en, lista_en, servida_en)
  select (v_ids ->> (x ->> 'numero_factura'))::uuid, x ->> 'codigo_producto', x ->> 'nombre', (x ->> 'cantidad')::numeric,
         (x ->> 'precio')::numeric, (x ->> 'monto')::numeric, (x ->> 'familia')::int,
         coalesce((x ->> 'es_pax')::boolean, false), coalesce((x ->> 'es_extra')::boolean, false),
         coalesce((x ->> 'es_cortesia')::boolean, false), x ->> 'usuario_registra',
         -- 250: hora por plato. Clave ausente (Edge o puente viejos) → null. El Edge ya las validó con zona.
         public.pos_ndf_hora_linea(x ->> 'comandada_en'), public.pos_ndf_hora_linea(x ->> 'enviada_cocina_en'),
         public.pos_ndf_hora_linea(x ->> 'preparando_en'), public.pos_ndf_hora_linea(x ->> 'lista_en'),
         public.pos_ndf_hora_linea(x ->> 'servida_en')
    from jsonb_array_elements(coalesce(p_lineas, '[]')) x
   where v_ids ? (x ->> 'numero_factura');
  get diagnostics v_lineas = row_count;

  -- 3. Mesas abiertas: snapshot del local (null = el agente no mandó snapshot: no se toca nada).
  if p_open is not null then
    insert into public.pos_ndf_open (local, clave, numero_factura, id_pedido, mesa, salonero_login, canal, pax, pax_alerta,
                                     updated_at, monto_estimado_crc, pax_pedido, items_valor, detalle_productos,
                                     pedido_abierto_en, area)
    select p_local, o.clave, o.numero_factura, o.id_pedido, o.mesa, o.salonero_login, o.canal, o.pax, o.pax_alerta,
           o.updated_at, o.monto_estimado_crc, o.pax_pedido, o.items_valor, o.detalle_productos, o.pedido_abierto_en, o.area
      from jsonb_populate_recordset(null::public.pos_ndf_open, p_open) o
    on conflict (local, clave) do update set
      numero_factura = excluded.numero_factura, id_pedido = excluded.id_pedido, mesa = excluded.mesa,
      salonero_login = excluded.salonero_login, canal = excluded.canal, pax = excluded.pax, pax_alerta = excluded.pax_alerta,
      updated_at = excluded.updated_at, monto_estimado_crc = excluded.monto_estimado_crc, pax_pedido = excluded.pax_pedido,
      items_valor = excluded.items_valor, detalle_productos = excluded.detalle_productos,
      pedido_abierto_en = excluded.pedido_abierto_en, area = excluded.area;
    get diagnostics v_open = row_count;
    delete from public.pos_ndf_open o
     where o.local = p_local
       and not exists (select 1 from jsonb_array_elements(p_open) x where x ->> 'clave' = o.clave);
    get diagnostics v_borradas = row_count;
  end if;

  -- 4. Cursor (null = no se escribe; es lo que deja correr el backfill en paralelo sin mover el corte del agente).
  --    Contrato: ver la cabecera (Grok ID 83).
  select * into v_cur from public.pos_ndf_cursor where local = p_local for update;
  if p_cursor is not null and jsonb_array_length(coalesce(p_tickets, '[]')) = 0 and not (p_cursor ? 'last_factura') then
    -- v3 (Grok 113): lote vacío sin `last_factura` (error del PoS o ciclo sin nada): solo el latido y el error.
    insert into public.pos_ndf_cursor (local, last_poll_at, last_error)
    values (p_local, now(), case when p_cursor ? 'last_error' then p_cursor ->> 'last_error' end)
    on conflict (local) do update set
      last_poll_at = excluded.last_poll_at,
      last_error   = case when p_cursor ? 'last_error' then excluded.last_error else public.pos_ndf_cursor.last_error end;
    select * into v_cur from public.pos_ndf_cursor where local = p_local;
  elsif p_cursor is not null then
    v_recalcula := true;
    v_fac := case when p_cursor ? 'last_factura' then nullif(btrim(p_cursor ->> 'last_factura'), '') end;
    if v_fac !~ '^\d+$' then v_fac := null; end if;
    v_fec := case when p_cursor ? 'last_fecha_registra' then (p_cursor ->> 'last_fecha_registra')::timestamptz end;
    -- la mayor C y la menor R del lote (números del PoS; los que no son numéricos no entran en el orden)
    select x ->> 'numero_factura' into v_max_c
      from jsonb_array_elements(coalesce(p_tickets, '[]')) x
     where x ->> 'estado' = 'C' and x ->> 'numero_factura' ~ '^\d+$'
     order by (x ->> 'numero_factura')::numeric desc limit 1;
    select min((x ->> 'numero_factura')::numeric) into v_min_r_lote
      from jsonb_array_elements(coalesce(p_tickets, '[]')) x
     where x ->> 'estado' = 'R' and x ->> 'numero_factura' ~ '^\d+$';
    -- v3: y las R GUARDADAS del local en la ventana del agente (36 h). El upsert del paso 1 ya corrió: una R que llegó
    -- como C en este lote ya no cuenta, y una que sigue R, sí.
    select min(t.numero_factura::numeric) into v_min_r_bd
      from public.pos_ndf_tickets t
     where t.local = p_local and t.estado = 'R' and t.numero_factura ~ '^\d+$'
       and t.fecha_registra >= now() - interval '36 hours';
    v_min_r := least(v_min_r_lote, v_min_r_bd);
    if coalesce(v_cur.last_factura, '0') ~ '^\d+$' and coalesce(v_cur.max_factura_vista, '0') ~ '^\d+$' then
      -- el máximo: el mayor de lo guardado y las C del lote (el texto tal cual, con sus ceros)
      select f into v_alto from unnest(array[v_cur.max_factura_vista, v_cur.last_factura, v_max_c]) f
       where f is not null order by f::numeric desc limit 1;
      v_alto := coalesce(v_alto, v_fac);   -- arranque: nada guardado y ninguna C en el lote → lo propuesto
      v_corte := case when v_alto is not null and v_min_r is not null and v_min_r <= v_alto::numeric
                      then greatest(v_min_r - 1, 0)::text else v_alto end;
    else
      -- lo guardado no es numérico: no hay orden confiable, vale lo propuesto (null no borra)
      v_corte := coalesce(v_fac, v_cur.last_factura);
      v_alto  := coalesce(v_fac, v_cur.max_factura_vista);
    end if;
    insert into public.pos_ndf_cursor (local, last_factura, max_factura_vista, last_fecha_registra, last_poll_at, last_error)
    values (p_local, v_corte, v_alto,
      case when v_fec is null then v_cur.last_fecha_registra else greatest(v_fec, v_cur.last_fecha_registra) end,
      now(),
      case when p_cursor ? 'last_error' then p_cursor ->> 'last_error' else v_cur.last_error end)
    on conflict (local) do update set
      last_factura = excluded.last_factura, max_factura_vista = excluded.max_factura_vista,
      last_fecha_registra = excluded.last_fecha_registra, last_poll_at = excluded.last_poll_at,
      last_error = excluded.last_error;
    select * into v_cur from public.pos_ndf_cursor where local = p_local;
  end if;

  return jsonb_build_object('tickets', v_tickets, 'lineas', v_lineas, 'open_guardadas', v_open, 'open_borradas', v_borradas,
                            'cursor', case when v_cur.local is null then null else to_jsonb(v_cur) end,
                            'cursor_escrito', p_cursor is not null,
                            -- la R que retiene el corte (null = ninguna): para el control del paquete y los logs
                            'cursor_recalculado', v_recalcula,
                            'corte_retenido_por_r', case when v_recalcula and v_corte is distinct from v_alto
                                                         then v_min_r::text end);
end;
$$;

revoke all on function public.pos_ndf_ingestar(text, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.pos_ndf_ingestar(text, jsonb, jsonb, jsonb, jsonb) to service_role;
