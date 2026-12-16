-- 275 · Vuelta atrás de «proveedor con varias cuentas de receptor».
-- Paso 1 (siempre): saca el trigger de la 275 y devuelve el trigger de la 272 y fe_ingestar a sus cuerpos de antes
-- (272 y 212, tal cual). Desde ahí: la marca de la 272 vuelve a generar para TODAS las facturas del proveedor marcado
-- y el nombre del receptor deja de guardarse. No toca cash_movements ni los pendientes ya creados.
-- Paso 2 (solo si la regla NUNCA clasificó una FE real): saca funciones, tablas y la columna receptor_nombre. Si ya
-- clasificó, se para después del paso 1 (las clasificaciones son decisiones vigentes; se corrigen con fe_reclasificar).
-- Con la 275 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
begin;
drop trigger if exists trg_fe_comprobante_cuenta_receptor on public.fe_comprobantes;
create or replace function public._fe_comprobante_genera_pendiente()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  begin
    perform public._fe_pendiente_generar(new.id);
  exception when others then
    raise warning '272: la FE % no generó su pendiente (%: %): queda «error» y se reintenta al releerla', new.id, sqlstate, sqlerrm;
    begin
      insert into public.caja_pendiente_fe as p (comprobante_id, clave, estado, motivo)
      values (new.id, new.clave, 'error', left(sqlstate || ': ' || sqlerrm, 500))
      on conflict (clave) do update set estado = 'error', motivo = excluded.motivo, actualizado_en = now()
        where p.estado = 'error';
    exception when others then
      raise warning '272: tampoco se pudo anotar el error de la FE %', new.id;
    end;
  end;
  return null;
end;
$function$;
revoke all on function public._fe_comprobante_genera_pendiente() from public, anon, authenticated;
create or replace function public.fe_ingestar(p jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  c         jsonb := p -> 'comprobante';
  v_fuente  text  := p ->> 'fuente';
  v_clave   text  := c ->> 'clave';
  v_sha     text  := p ->> 'xml_sha256';
  v_path    text  := p ->> 'xml_path';
  v_loc     text;
  v_estado  text  := p ->> 'estado';
  v_motivo  text  := nullif(left(array_to_string(array(select jsonb_array_elements_text(coalesce(p -> 'motivos', '[]'::jsonb))), ' · '), 1000), '');
  v_id      uuid;
  v_res     text;
  v_prev    record;
  v_ver     bigint;
  v_n       integer;
  m_version constant text := 'misma clave con otro XML: revisar cuál es el real (quedan todas las versiones)';
  m_resp    constant text := 'respuesta de Hacienda repetida con otro contenido: revisar';
begin
  if v_estado is null or v_estado not in ('ok', 'revisar') then
    raise exception 'fe_ingestar: estado inválido' using errcode = '22023';
  end if;
  if v_fuente is null or v_clave is null then
    raise exception 'fe_ingestar: falta fuente o clave' using errcode = '22023';
  end if;
  if v_sha is null or v_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'fe_ingestar: falta xml_sha256' using errcode = '22023';
  end if;
  -- 258: la fila apunta al archivo de SU sha. P0001 (no 22/23): la Edge responde 500 y el script reintenta.
  if v_path is null or right(v_path, 69) <> '/' || v_sha || '.xml' then
    raise exception 'fe_ingestar: xml_path no termina en /<xml_sha256>.xml (Edge anterior a la 201)';
  end if;

  -- dos llegadas de la misma clave a la vez: la segunda espera a la primera
  perform pg_advisory_xact_lock(hashtextextended('fe:' || v_clave, 201));

  select x.id, x.location_id into v_prev from public.fe_comprobantes x where x.clave = v_clave for update;
  if found then
    insert into public.fe_comprobante_versiones (comprobante_id, xml_sha256, xml_path, fuente, lote)
    values (v_prev.id, v_sha, v_path, v_fuente, p ->> 'lote')
    on conflict (comprobante_id, xml_sha256) do nothing
    returning id into v_ver;
    if v_ver is null then
      -- mismo XML (mismo sha) otra vez: duplicado de verdad
      insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
      values (v_fuente, p ->> 'lote', v_prev.location_id, 'duplicado', v_clave, null);
      return jsonb_build_object('resultado', 'duplicado');
    end if;
    -- 257: otro XML con la misma clave. No se descarta ni se pisa: versión guardada y comprobante a revisar.
    select count(*) into v_n from public.fe_comprobante_versiones v where v.comprobante_id = v_prev.id;
    update public.fe_comprobantes x
       set estado_parseo = case when x.location_id is null then 'receptor_distinto' else 'revisar' end,
           motivo = public.fe_motivo_sumar(x.motivo, m_version)
     where x.id = v_prev.id;
    insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
    values (v_fuente, p ->> 'lote', v_prev.location_id, 'revisar', v_clave, m_version || ' (' || v_n || ' versiones)');
    return jsonb_build_object('resultado', 'revisar', 'id', v_prev.id, 'location_id', v_prev.location_id, 'versiones', v_n);
  end if;

  -- comprobante nuevo
  if not exists (select 1 from public.fe_emisores_conocidos e where e.cedula = c ->> 'emisor_cedula' and e.activo) then
    v_estado := 'revisar';
    v_motivo := public.fe_motivo_sumar(v_motivo, case when c ->> 'emisor_cedula' is null then 'sin cédula del emisor'
                                                      else 'emisor no conocido (cédula sin cargar en emisores conocidos)' end);
  end if;
  if exists (select 1 from public.fe_respuestas r where r.clave = v_clave and r.estado = 'revisar') then
    v_estado := 'revisar';
    v_motivo := public.fe_motivo_sumar(v_motivo, m_resp);
  end if;

  select r.location_id into v_loc
  from public.fe_receptores r
  where r.cedula = c ->> 'receptor_cedula' and r.activo;
  if v_loc is null then
    v_estado := 'receptor_distinto';
    v_motivo := public.fe_motivo_sumar(v_motivo, case when c ->> 'receptor_cedula' is null then 'sin cédula del receptor'
                                                      else 'cédula del receptor no configurada' end);
  end if;

  insert into public.fe_comprobantes (
    location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_tipo_id, emisor_nombre,
    emisor_nombre_comercial, receptor_cedula, moneda, tipo_cambio, condicion_venta, plazo_credito, medio_pago,
    total_venta_neta, total_impuesto, total_descuentos, total_otros_cargos, total_comprobante,
    ref_tipo_doc, ref_clave, ref_codigo, ref_razon, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (
    v_loc, v_clave, c ->> 'tipo', c ->> 'version', c ->> 'consecutivo', (c ->> 'fecha_emision')::timestamptz,
    c ->> 'emisor_cedula', c ->> 'emisor_tipo_id', c ->> 'emisor_nombre', c ->> 'emisor_nombre_comercial',
    c ->> 'receptor_cedula', c ->> 'moneda', coalesce((c ->> 'tipo_cambio')::numeric, 1), c ->> 'condicion_venta',
    c ->> 'plazo_credito', c ->> 'medio_pago', (c ->> 'total_venta_neta')::numeric, (c ->> 'total_impuesto')::numeric,
    (c ->> 'total_descuentos')::numeric, (c ->> 'total_otros_cargos')::numeric, (c ->> 'total_comprobante')::numeric,
    c ->> 'ref_tipo_doc', c ->> 'ref_clave', c ->> 'ref_codigo', c ->> 'ref_razon', v_path, v_sha,
    v_estado, case when v_estado = 'ok' then null else v_motivo end, v_fuente, now())
  returning id into v_id;

  insert into public.fe_comprobante_versiones (comprobante_id, xml_sha256, xml_path, fuente, lote)
  values (v_id, v_sha, v_path, v_fuente, p ->> 'lote');

  insert into public.fe_lineas (
    comprobante_id, numero_linea, cabys, codigo_comercial_tipo, codigo_comercial, detalle, cantidad, unidad,
    unidad_comercial, precio_unitario, monto_total, descuento, subtotal, impuesto_codigo, impuesto_tarifa,
    impuesto_monto, impuesto_neto, total_linea)
  select v_id, (l ->> 'numero_linea')::integer, l ->> 'cabys', l ->> 'codigo_comercial_tipo', l ->> 'codigo_comercial',
         l ->> 'detalle', (l ->> 'cantidad')::numeric, l ->> 'unidad', l ->> 'unidad_comercial',
         (l ->> 'precio_unitario')::numeric, (l ->> 'monto_total')::numeric, (l ->> 'descuento')::numeric,
         (l ->> 'subtotal')::numeric, l ->> 'impuesto_codigo', (l ->> 'impuesto_tarifa')::numeric,
         (l ->> 'impuesto_monto')::numeric, (l ->> 'impuesto_neto')::numeric, (l ->> 'total_linea')::numeric
  from jsonb_array_elements(coalesce(p -> 'lineas', '[]'::jsonb)) l;

  -- 212: InformacionReferencia (hasta 10, tal cual el XML). La Edge nueva manda `comprobante.referencias`; una anterior
  -- a la 212 solo trae la primera en ref_*: se guarda esa (orden 1). Fecha no legible → null.
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero, fecha_ref, razon)
  select v_id, x.o::smallint, left(nullif(btrim(x.r ->> 'tipo_doc'), ''), 5), left(nullif(btrim(x.r ->> 'codigo'), ''), 5),
         left(nullif(btrim(x.r ->> 'numero'), ''), 50), public._fe212_ts(x.r ->> 'fecha'), left(x.r ->> 'razon', 180)
    from jsonb_array_elements(case when jsonb_typeof(c -> 'referencias') = 'array' then c -> 'referencias' else '[]'::jsonb end)
         with ordinality x(r, o)
   where x.o <= 10 and jsonb_typeof(x.r) = 'object';
  get diagnostics v_n = row_count;
  if v_n = 0 and (nullif(btrim(coalesce(c ->> 'ref_clave', '')), '') is not null or nullif(btrim(coalesce(c ->> 'ref_codigo', '')), '') is not null) then
    insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero, razon)
    values (v_id, 1, left(nullif(btrim(c ->> 'ref_tipo_doc'), ''), 5), left(nullif(btrim(c ->> 'ref_codigo'), ''), 5),
            left(nullif(btrim(c ->> 'ref_clave'), ''), 50), left(c ->> 'ref_razon', 180));
  end if;

  v_res := case when v_estado = 'ok' then 'nuevo' else 'revisar' end;
  insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
  values (v_fuente, p ->> 'lote', v_loc, v_res, v_clave, case when v_res = 'revisar' then v_motivo end);
  return jsonb_build_object('resultado', v_res, 'id', v_id, 'location_id', v_loc);
end;
$function$;
revoke all on function public.fe_ingestar(jsonb) from public, anon, authenticated;
grant execute on function public.fe_ingestar(jsonb) to service_role;
do $rb275$
begin
  if exists (select 1 from public.fe_clasificaciones where rol = 'regla_275') then
    raise notice '275 rollback: la regla ya clasificó FE; queda APAGADA (sin trigger) y se conservan tablas, columna y datos';
    return;
  end if;
  drop function if exists public._fe_comprobante_cuenta_receptor();
  drop function if exists public.fe_receptor_completar(text, text, text);
  drop function if exists public._fe_cuenta_destino(uuid);
  drop function if exists public.proveedor_fe_cuentas(uuid);
  drop function if exists public.proveedor_fe_cuenta_regla_guardar(uuid, text, text, text);
  drop table if exists public.fe_cuenta_aplicada;
  drop table if exists public.proveedor_fe_cuenta_regla;
  drop function if exists public._fe_receptor_cuenta(text);
  alter table public.fe_comprobantes drop column if exists receptor_nombre;
end
$rb275$;
commit;
