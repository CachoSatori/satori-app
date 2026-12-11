-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 250 · Hora por plato: las cinco horas de la línea del pedido del PoS en                ║
-- ║       pos_ndf_ticket_lines (registra, envía a cocina, preparando, listo, sirve)        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- El PoS guarda en FAC_PedidosDet la hora de cada paso de la línea: FechaRegistra, FechaEnvia (a cocina),
-- FechaPreparando, FechaPrepara (listo) y FechaSirve (confirmado por el dueño en la PC del PoS, 11-dic). Hoy el puente
-- no las lee. Esta migración SOLO deja dónde guardarlas; no hay reportes todavía (pedido del coordinador, 11-dic).
--
-- Agrega / cambia:
--   1. Cinco columnas `timestamptz` en `pos_ndf_ticket_lines`, NULAS y SIN default: pedido_registra_en, pedido_envia_en,
--      pedido_preparando_en, pedido_prepara_en, pedido_sirve_en. Sin default no se reescribe la tabla (~237 mil filas en
--      prod): es solo catálogo. Las líneas ya guardadas quedan en null (nunca una hora inventada).
--   2. `_pos_ndf_instante(text)`: interna, texto ISO en UTC → instante, o null ante cualquier otra cosa (nunca error).
--   3. `pos_ndf_ingestar` (082; create or replace, MISMA firma, mismo SECURITY DEFINER, search_path y permisos): el
--      INSERT de las líneas suma las cinco columnas. Nada más cambia (tickets, mesas abiertas, cursor y candado: letra
--      por letra los de la 082; lo comprueba la batería por md5 del cuerpo sin el bloque de líneas).
--
-- Compatible hacia atrás:
--   · un agente viejo (no manda las horas) → las claves no están → null. La venta entra igual.
--   · el Edge de hoy (antes del merge) arma las líneas sin las horas → null. La venta entra igual.
--   · un valor que no es un instante ISO en UTC (lo que arma el Edge) → null, nunca tumba el lote.
--
-- Cómo llega la hora a la línea (lo decide el agente, no esta migración): las líneas guardadas son las de la FACTURA
-- (FAC_FacturasDet) y las horas viven en las del PEDIDO (FAC_PedidosDet). El agente las cruza por (factura, producto) y
-- manda la hora SOLO si todas las líneas del pedido de ese producto tienen la misma; si no, null (no se adivina).
--
-- GUARDA: corre solo si `pos_ndf_ingestar` es EXACTAMENTE la de la 082 (md5 del cuerpo sin espacios = el de prod y
-- staging al 11-dic) y las columnas no existen. Si no, se para sin tocar nada.
-- NO toca: tickets, cash_movements (I5), posFiscal, el disparador del catálogo (198/205), RLS ni permisos de la tabla.
-- Vuelta atrás: scripts/sql/250_rollback.sql. Pruebas: scripts/sql/250_pruebas.sql (con 250_pruebas.py; terminan en ROLLBACK).
begin;

do $guarda250$
declare
  v_h text;
begin
  if to_regprocedure('public.pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)') is null then
    raise exception '250: falta pos_ndf_ingestar (082): se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'pos_ndf_ticket_lines'
                and column_name in ('pedido_registra_en', 'pedido_envia_en', 'pedido_preparando_en', 'pedido_prepara_en',
                                    'pedido_sirve_en'))
     or to_regprocedure('public._pos_ndf_instante(text)') is not null then
    raise exception '250: ya aplicada (alguna columna pedido_*_en o _pos_ndf_instante ya existe): se para sin tocar nada';
  end if;
  select md5(regexp_replace(prosrc, '\s', '', 'g')) into v_h
    from pg_proc where oid = 'public.pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)'::regprocedure;
  if v_h <> '6f1b15b829c3cbb24e81af793cc127f4' then
    raise exception '250: pos_ndf_ingestar en la base no es la de la 082 (huella %): se para sin tocar nada', left(v_h, 8);
  end if;
end
$guarda250$;

-- ── 1. Columnas (nulas, sin default: solo catálogo, no reescribe la tabla) ─────────────────────────
alter table public.pos_ndf_ticket_lines
  add column pedido_registra_en   timestamptz,
  add column pedido_envia_en      timestamptz,
  add column pedido_preparando_en timestamptz,
  add column pedido_prepara_en    timestamptz,
  add column pedido_sirve_en      timestamptz;

comment on column public.pos_ndf_ticket_lines.pedido_registra_en is
  'Mig 250. FAC_PedidosDet.FechaRegistra (hora CR del PoS, guardada con zona). Null si el PoS no la tiene, si la línea de la factura no se pudo atar a una sola hora del pedido (mismo producto en rondas distintas, cuenta dividida sin pedido) o si la línea entró antes de la 250. Nunca se inventa.';
comment on column public.pos_ndf_ticket_lines.pedido_envia_en is
  'Mig 250. FAC_PedidosDet.FechaEnvia: envío a cocina/barra. Null con las mismas reglas que pedido_registra_en.';
comment on column public.pos_ndf_ticket_lines.pedido_preparando_en is
  'Mig 250. FAC_PedidosDet.FechaPreparando: la cocina/barra empezó. Null con las mismas reglas que pedido_registra_en.';
comment on column public.pos_ndf_ticket_lines.pedido_prepara_en is
  'Mig 250. FAC_PedidosDet.FechaPrepara: listo para servir. Null con las mismas reglas que pedido_registra_en.';
comment on column public.pos_ndf_ticket_lines.pedido_sirve_en is
  'Mig 250. FAC_PedidosDet.FechaSirve: servido. Null con las mismas reglas que pedido_registra_en.';

-- ── 2. Ayudante: texto → instante, o null (nunca un error) ────────────────────────────────────────
-- Acepta solo lo que arma el Edge (`Date.toISOString()`: AAAA-MM-DDTHH:MM:SS(.fff)Z, en UTC). Cualquier otra forma, o una
-- fecha imposible con buena forma (31 de febrero), da null en vez de un error que tumbaría el lote entero.
create function public._pos_ndf_instante(p text)
returns timestamptz
language sql
stable
set search_path = pg_catalog, pg_temp
as $f$
  -- Sin bloque de excepción a propósito: uno por línea abre una subtransacción y el lote tarda 4× (medido en staging).
  -- pg_input_is_valid (PG 16+; prod y staging en 17.6) descarta el 31 de febrero sin tirar error.
  select case when p ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$'
               and pg_catalog.pg_input_is_valid(p, 'timestamptz')
              then p::timestamptz end
$f$;
revoke all on function public._pos_ndf_instante(text) from public, anon, authenticated;
comment on function public._pos_ndf_instante(text) is
  'Mig 250. Interna de pos_ndf_ingestar: instante ISO en UTC → timestamptz; cualquier otra cosa → null (nunca error).';

-- ── 3. La ingesta guarda las horas (082 + el INSERT de líneas) ─────────────────────────────────────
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
  -- 250: las cinco horas de la línea del pedido (FAC_PedidosDet), por `_pos_ndf_instante`: lo que no es un instante ISO
  -- en UTC entra null y NUNCA tumba el lote (la hora es informativa: la venta manda).
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia,
                                           es_pax, es_extra, es_cortesia, usuario_registra,
                                           pedido_registra_en, pedido_envia_en, pedido_preparando_en, pedido_prepara_en,
                                           pedido_sirve_en)
  select (v_ids ->> (x ->> 'numero_factura'))::uuid, x ->> 'codigo_producto', x ->> 'nombre', (x ->> 'cantidad')::numeric,
         (x ->> 'precio')::numeric, (x ->> 'monto')::numeric, (x ->> 'familia')::int,
         coalesce((x ->> 'es_pax')::boolean, false), coalesce((x ->> 'es_extra')::boolean, false),
         coalesce((x ->> 'es_cortesia')::boolean, false), x ->> 'usuario_registra',
         public._pos_ndf_instante(x ->> 'pedido_registra_en'),
         public._pos_ndf_instante(x ->> 'pedido_envia_en'),
         public._pos_ndf_instante(x ->> 'pedido_preparando_en'),
         public._pos_ndf_instante(x ->> 'pedido_prepara_en'),
         public._pos_ndf_instante(x ->> 'pedido_sirve_en')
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

commit;
