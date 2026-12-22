-- 306 · Vuelta atrás: vuelven los cuerpos anteriores (validación del alta, provisional de 7 días, purga a 30 días y control por
-- artículo). OJO: vuelve la purga, así que un alta pendiente de más de 30 días se borra en la próxima corrida de las 03:15 CR.
-- Lo que NO se deshace, a propósito: las altas activadas (quedan activas y sin plazo), las visitas asignadas desde el aviso, las
-- excepciones cerradas y las filas de auditoría. El aviso vuelve a v1.4 (la fila v1.5 queda: la tabla es de solo inserción) y
-- club-web tiene que volver a v1.4 en el mismo momento. Con la 306 en el ledger de prod, va como migración nueva (regla 10).
begin;
do $guarda306r$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.club_excepciones__nucleo(date,date,text,text)', 'cbec6b7b8fa56b20e3668c864085f267'),
      ('public.club_premios_generar(text)', 'd7d8b822dab3d8e172db7b4f6b33bbff'),
      ('public.club_primeros90_alta(uuid)', '1f7f7fb7035e23fae2ad735739a948d4'),
      ('public.club_primeros90_visitas(uuid,date,integer,date)', '2f8c0f7d0c517fe4d11370829c0d0edb'),
      ('public.club_reto_visita_con_factura(text,jsonb)', '8a622487b74f03d05f9feedaf3ef25fb'),
      ('public.club_socio_alta_caja__nucleo(text,text,text,boolean,text)', '603d4cbe07fd6e100c9277ad29942854'),
      ('public.club_socio_provisional(uuid,integer)', 'c4b40cd0fd9899a6707b164bb44b33ec'),
      ('public.club_socio_sumar_rol(uuid,boolean,boolean,text)', '94a2f7cd7bb76e36a3d0111d0b4f6140'),
      ('public.club_socio_tope_comida(uuid,text,timestamp with time zone)', '9f22da0dcbba2f083b8dd0fbecf4a055'),
      ('public.club_socio_validar__nucleo(uuid,boolean,text)', '181eb5a138dc9256fd490d549cb6b4b9'),
      ('public.club_socio_visita_base(uuid,jsonb,uuid,text)', 'b512301b2703796ef737d1916c33964e'),
      ('public.club_socios_mantenimiento()', '750aa752de5a305f32a09e16df8468de'),
      ('public.pos_descuentos_cruce(text,date,date,text)', 'a7e47b6500566f344bcf821d3013f9be'),
      ('public._club_socio_activar_uso(uuid,text,timestamp with time zone,text)', '91073920bffb30719528f3fd5c98cf0a'),
      ('public._pos_descuentos_cruce_nucleo(text,date,date,text)', '677495b69c1382840a3de75c58ccbb20'),
      ('public.club_socio_buscar_caja(text,text)', 'e98c8258ff982d970801e49dc8cb9624'),
      ('public.club_socio_asignar_factura(text,uuid,uuid,uuid)', 'f555421b0488f8bda713b36b1cd25ca3')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '306 rollback: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda306r$;

CREATE OR REPLACE FUNCTION public.club_excepciones__nucleo(p_desde date, p_hasta date, p_location text DEFAULT NULL::text, p_tipo text DEFAULT NULL::text)
 RETURNS TABLE(tipo text, ref text, fecha timestamp with time zone, factura text, certeza text, detalle jsonb, resuelta boolean, nota text, resuelta_en timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol public.user_role := public.get_my_role();
  v_cfg public.club_config%rowtype;
  v_ini timestamptz;
  v_fin timestamptz;
begin
  p_location := public.club_local(p_location, false);   -- LC-ML
  if not public.club_local_activo(p_location) then return; end if;   -- Club apagado en el local: sin excepciones LC
  if v_rol is null or v_rol not in ('owner','manager') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 400 then
    raise exception 'Rango de fechas no válido (máximo 400 días)' using errcode = 'P0001';
  end if;
  select * into v_cfg from public.club_config c where c.location_id = p_location;
  if not found then
    raise exception 'Local no válido' using errcode = 'P0001';
  end if;
  v_ini := p_desde::timestamp at time zone 'America/Costa_Rica';
  v_fin := (p_hasta + 1)::timestamp at time zone 'America/Costa_Rica';

  return query
  with tk as (
    select t.id, t.numero_factura, ltrim(t.numero_factura, '0') as clave,
           coalesce(t.fecha_registra, t.fecha_cierra) as f, coalesce(t.cxc_crc, 0) as cxc, t.total_crc, t.estado,
           coalesce(t.mesa_factura, t.mesa) as mesa,
           -- LC-A5 (Ismael, 08-nov): quién cobró la factura en el PoS, para la segregación de las que salen solo del PoS
           array_remove(array[nullif(btrim(t.cajero_login), ''), nullif(btrim(t.salonero_login), '')], null) as pos_logins,
           -- (08-nov) turno de la factura (corte del local) y los logins fijos de caja que aparecen en ella
           case when (coalesce(t.fecha_registra, t.fecha_cierra) at time zone 'America/Costa_Rica')::time < v_cfg.turno_corte
                then 'mañana' else 'tarde' end as turno,
           array(select x from unnest(array[nullif(btrim(t.cajero_login), ''), nullif(btrim(t.salonero_login), '')]) x
                  where x = any(v_cfg.pos_logins_caja)) as logins_fijos
      from public.pos_ndf_tickets t
     -- 183: fecha_registra es NOT NULL, así que es lo mismo que coalesce(fecha_registra, fecha_cierra); escrito así
     -- usa el índice (local, fecha_registra) en vez de recorrer todas las facturas del local
     where t.local = p_location and t.fecha_registra >= v_ini
       and t.fecha_registra < v_fin),
  mv0 as (
    select m.*, public.club_factura_clave(m.factura_pos) as clave
      from public.club_movimientos m
     where m.location_id = p_location and m.origen = 'app' and m.tipo in ('tarjeta','canje')
       and (m.factura_pos is not null or m.pos_ref is not null)
       -- CLUB-AUD-13: solo el rango pedido (más un día de margen para los canjes de facturas del borde),
       -- no todo el historial: cada registro dispara su cruce con pos_ndf_tickets.
       and m.fecha_visita >= v_ini - interval '1 day' and m.fecha_visita < v_fin + interval '1 day'),
  -- Facturas del puente de cada registro: la elegida a mano por el manager (si hay) o el cruce
  -- automático (club_cruce_facturas: la del pedido + las divididas de la misma mesa). La primera es
  -- la principal.
  mv as (
    select m.*, a.auto_ids,
           case when cm_t.id is not null then array[cm_t.id] else a.auto_ids end as ticket_ids,
           case when cm.movimiento_id is not null then 'manual' else 'exacta' end as cert,
           coalesce(m.factura_pos,
                    case m.pos_ref->>'modo'
                      when 'pedido'  then concat('pedido ', m.pos_ref->>'pedido', coalesce(' · área ' || (m.pos_ref->>'area'), ''),
                                                 coalesce(' · mesa ' || (m.pos_ref->>'mesa'), ''))
                      when 'factura' then m.pos_ref->>'numero_factura' end) as ref_factura
      from mv0 m
      cross join lateral (select public.club_cruce_facturas(p_location, m.pos_ref, m.factura_pos) as auto_ids) a
      left join public.club_cruces_manuales cm on cm.movimiento_id = m.id
      left join public.pos_ndf_tickets cm_t on cm_t.local = p_location and cm_t.numero_factura = cm.numero_factura
     -- LC-A5: con p_tipo, el cruce de cada registro (lo caro) solo para los tipos que lo usan
     where p_tipo is null or p_tipo not in ('LC_SIN_REGISTRO','REGISTRO_LC_SIN_856','SOCIO_USO_ANOMALO','CORTESIA_DISTINTA',
                                            'CORTESIA_SIN_SOCIO','CORTESIA_NO_CONFIGURADA','ANFITRION_SOBRE_TOPE',
                                            'SOCIO_ALTA_SIN_CONFIRMAR','TARJETA_MANUAL','CANJE_SIN_CODIGO')),
  -- LC-A5: visitas de socio con sus facturas (la del pedido + divididas)
  vs as (
    select v.*, public.club_cruce_facturas(v.location_id, v.pos_ref, null) as ticket_ids
      from public.club_visitas_socio v
     where v.location_id = p_location and v.registrada_en >= v_ini - interval '1 day' and v.registrada_en < v_fin + interval '1 day'
       and (p_tipo is null or p_tipo in ('LC_SIN_REGISTRO','REGISTRO_LC_SIN_856','SOCIO_USO_ANOMALO','CUPON_AUTOREFERIDO',
                                         'CORTESIA_DISTINTA','CORTESIA_SIN_SOCIO'))),
  -- Club compartido: las visitas de esos socios en TODOS los locales (para SOCIO_USO_ANOMALO entre locales)
  vsa as (
    select v.* from public.club_visitas_socio v
     where v.registrada_en >= v_ini - interval '7 days' and v.registrada_en < v_fin + interval '1 day'
       and (p_tipo is null or p_tipo = 'SOCIO_USO_ANOMALO')
       and v.miembro_id in (select x.miembro_id from public.club_visitas_socio x
                             where x.location_id = p_location and x.registrada_en >= v_ini - interval '7 days'
                               and x.registrada_en < v_fin + interval '1 day')),
  -- líneas de las facturas C del rango, marcadas
  ln as (
    select l.*, t.clave, t.f, t.numero_factura, t.cxc,
           (l.codigo_producto in (v_cfg.lc_articulo_codigo, v_cfg.lc_invitado_codigo)) as es_lc,   -- 856 y 857
           (l.codigo_producto = v_cfg.lc_invitado_codigo) as es_invitado,
           (v_cfg.promo_articulo_codigo is not null and l.codigo_producto = v_cfg.promo_articulo_codigo) as es_promo,
           -- LC-MD: marcador de descuento configurado (activo) del local
           (select mk.nombre from public.club_marcadores_descuento mk
             where mk.location_id = p_location and mk.activo and mk.codigo_producto = l.codigo_producto) as marcador,
           ((v_cfg.cortesia_familia is not null and l.familia = v_cfg.cortesia_familia)
             or exists (select 1 from public.club_cortesias c where c.location_id = p_location and c.codigo_producto = l.codigo_producto)) as es_seccion
      from public.pos_ndf_ticket_lines l join tk t on t.id = l.ticket_id
     where t.estado = 'C'
       and (p_tipo is null or p_tipo in ('LC_SIN_REGISTRO','CANJE_CON_DESCUENTO','CORTESIA_DISTINTA','CORTESIA_SIN_SOCIO','CORTESIA_NO_CONFIGURADA'))),
  seccion_ok as (
    select (v_cfg.cortesia_familia is not null or exists (select 1 from public.club_cortesias c where c.location_id = p_location)) as ok),
  -- LC-MD: facturas con un MARCADOR DE DESCUENTO activo del local (club_marcadores_descuento, configurable). Un marcador
  -- sin % esperado respalda cualquier descuento de la factura; con % esperado, solo un descuento de ese % (±1,5 puntos).
  dmk as materialized (
    select t.id as tid, bool_or(mk.pct_esperado is null) as total,
           array_agg(mk.pct_esperado) filter (where mk.pct_esperado is not null) as pcts
      from public.pos_ndf_ticket_lines z join public.pos_ndf_tickets t on t.id = z.ticket_id
      join public.club_marcadores_descuento mk on mk.location_id = p_location and mk.activo and mk.codigo_producto = z.codigo_producto
     where t.local = p_location and t.estado = 'C'
       and t.fecha_registra >= v_ini - interval '30 days' and t.fecha_registra < v_fin
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')
     group by t.id),
  -- DESCUENTO_SIN_RESPALDO: precios unitarios de las facturas C, desde 30 días antes del rango (una pasada). 221: solo
  -- para el precio habitual (referencia) de cada artículo, con el que se reparte y clasifica el descuento de la factura
  dpr as materialized (
    select l.ticket_id as tid, l.codigo_producto as cod, l.nombre, round(l.monto / l.cantidad, 2) as u, l.cantidad as q,
           (t.fecha_registra at time zone 'America/Costa_Rica')::date as dia,
           (k.tid is not null) as mk, coalesce(k.total, false) as mk_total, k.pcts as mk_pcts
      from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
      left join dmk k on k.tid = t.id
     where t.local = p_location and t.estado = 'C'
       and t.fecha_registra >= v_ini - interval '30 days' and t.fecha_registra < v_fin
       and l.cantidad > 0 and l.monto > 0 and not l.es_cortesia and not l.es_pax and l.codigo_producto is not null
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')),
  -- 221 (decisión del dueño 3-dic): la fuente del descuento es el PoS. Facturas C del rango con descuento_crc > 0 (el PoS
  -- lo guarda exacto: lista − neto) SIN respaldo: ni cupón, ni marcador sin %, ni marcador con % que coincida (±1,5
  -- puntos) con el % de la factura = descuento / (neto + descuento). Neto = suma de sus líneas (monto, sin IVA ni 10 %)
  -- SIN las de pax (decisión del dueño 3-dic: el PoS no descuenta el pax; con su monto adentro el % baja y clasifica mal).
  -- La regla del «cambio de lista» ya no decide qué factura sale: un descuento que registró el PoS no se esconde.
  dtk as materialized (
    select t.id as tid, x.descuento_crc as d, n.neto, 100 * x.descuento_crc / (n.neto + x.descuento_crc) as pct,
           k.pcts as mk_pcts, (t.f at time zone 'America/Costa_Rica')::date as dia
      from tk t
      join public.pos_ndf_tickets x on x.id = t.id
      left join dmk k on k.tid = t.id
      cross join lateral (select coalesce(sum(l.monto), 0) as neto from public.pos_ndf_ticket_lines l
                           where l.ticket_id = t.id and not coalesce(l.es_pax, false)) n   -- el pax no entra en el neto
     where t.estado = 'C' and x.descuento_crc > 0 and n.neto + x.descuento_crc > 0
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')
       and (v_cfg.lc_excepciones_desde is null or t.f >= v_cfg.lc_excepciones_desde::timestamp at time zone 'America/Costa_Rica')
       and not coalesce(k.total, false)                                                                -- marcador sin %
       and not exists (select 1 from mv m where m.cupon_id is not null and t.id = any(m.ticket_ids))    -- cupón
       and (k.pcts is null or not exists (select 1 from unnest(k.pcts) z(p)                            -- marcador con %
                                            where abs(100 * x.descuento_crc / (n.neto + x.descuento_crc) - z.p) <= 1.5))),
  -- 221: líneas con producto de esas facturas (también las que quedaron en ₡0: un 100 % en la línea)
  dln as materialized (
    select l.ticket_id as tid, l.codigo_producto as cod, l.nombre, round(l.monto / l.cantidad, 2) as u, l.cantidad as q, k.dia
      from dtk k join public.pos_ndf_ticket_lines l on l.ticket_id = k.tid
     where l.cantidad > 0 and l.monto >= 0 and not l.es_cortesia and not l.es_pax and l.codigo_producto is not null),
  -- referencia: la moda de los 30 días anteriores (facturas SIN marcador), solo para los (artículo, día) de esas líneas.
  -- Con conteos por (artículo, día, precio) y un join; empate → el precio más alto.
  dday as materialized (select cod, dia, u, count(*) as n from dpr where not mk group by cod, dia, u),
  dref as (
    select distinct on (z.cod, z.dia) z.cod, z.dia, z.u as ref
      from (select d.cod, d.dia, x.u, sum(x.n) as n
              from (select distinct cod, dia from dln) d
              join dday x on x.cod = d.cod and x.dia >= d.dia - 30 and x.dia < d.dia
             group by d.cod, d.dia, x.u) z
     order by z.cod, z.dia, z.n desc, z.u desc),
  -- 221: las líneas por debajo de su referencia (estimación por línea: con qué % y cuánto), cada una con su clasificación
  -- (tipo del local por % ±1,5 puntos)
  dlin as materialized (
    select l.*, r.ref, 100 * (1 - l.u / r.ref) as lpct, round((r.ref - l.u) * l.q) as est,
           (select dt.nombre from public.club_descuentos_tipo dt
             where dt.location_id = p_location and dt.activo and abs(100 * (1 - l.u / r.ref) - dt.pct) <= 1.5
             order by abs(100 * (1 - l.u / r.ref) - dt.pct), dt.pct limit 1) as clas
      from dln l join dref r on r.cod = l.cod and r.dia = l.dia
     where l.u < r.ref * 0.99),
  ex0 as (
    -- REGISTRO_SIN_FACTURA
    select 'REGISTRO_SIN_FACTURA'::text as tipo, m.id::text as ref, m.fecha_visita as fecha, m.ref_factura as factura,
           m.cert as certeza,
           jsonb_build_object('movimiento', case when m.cupon_id is not null then 'cupon' when m.tipo = 'canje' then 'canje' else 'tarjeta_manual' end,
                              'personas', m.personas, 'creditos', m.creditos,
                              'miembro', public.club_nombre_limpio(mi.nombre),
                              'registradores', jsonb_build_array(m.registrado_por)) as detalle
      from mv m join public.club_miembros mi on mi.id = m.miembro_id
     where m.fecha_visita >= v_ini and m.fecha_visita < v_fin
       and m.registrado_en < now() - make_interval(mins => v_cfg.puente_latencia_min)
       and cardinality(m.ticket_ids) = 0
       and coalesce(m.pos_ref->>'modo', '') <> 'pedido'
       and not public.club_cruce_provisional(p_location, m.pos_ref)   -- S0b: factura del plan B en R (falta el cierre)
    union all
    -- SIN_CRUCE: pedido sin su factura. Se marca cuando ya pasó la latencia del puente y el pedido no
    -- sigue abierto (o pasaron las 18 h). Sigue listada (resuelta) aunque el manager elija la factura.
    -- S0 (09-nov): con una factura R del pedido (cobrada, falta el cierre de caja) NO se marca.
    select 'SIN_CRUCE', m.id::text, m.fecha_visita, m.ref_factura, 'probable',
           jsonb_build_object('motivo', 'posible cuenta dividida',
                              'movimiento', case when m.cupon_id is not null then 'cupon' when m.tipo = 'canje' then 'canje' else 'tarjeta_manual' end,
                              'personas', m.personas, 'creditos', m.creditos,
                              'miembro', public.club_nombre_limpio(mi.nombre),
                              'pedido', m.pos_ref->>'pedido', 'area', m.pos_ref->>'area', 'mesa', m.pos_ref->>'mesa',
                              'total_crc', (m.pos_ref->>'total')::numeric, 'hora_escaneo', m.pos_ref->>'hora',
                              'registradores', jsonb_build_array(m.registrado_por),
                              'factura_elegida', cm.numero_factura, 'elegida_en', cm.elegido_en,
                              'elegida_por', (select p.full_name from public.profiles p where p.id = cm.elegido_por))
      from mv m
      join public.club_miembros mi on mi.id = m.miembro_id
      left join public.club_cruces_manuales cm on cm.movimiento_id = m.id
     where m.fecha_visita >= v_ini and m.fecha_visita < v_fin
       and m.pos_ref->>'modo' = 'pedido'
       and cardinality(m.auto_ids) = 0
       and not public.club_cruce_provisional(p_location, m.pos_ref)   -- S0: cobrada (R), falta el cierre de caja
       and m.registrado_en < now() - make_interval(mins => v_cfg.puente_latencia_min)
       and (now() >= (m.pos_ref->>'hora')::timestamptz + interval '18 hours'
            or not exists (select 1 from public.pos_ndf_open o where o.local = p_location and o.id_pedido = m.pos_ref->>'pedido'))
    union all
    -- AMBIGUA: una por factura (aunque la vean varios registros), con los pedidos del Club que la tocan
    select 'AMBIGUA', 'ambigua:' || ltrim(t.numero_factura, '0'), min(m.fecha_visita), t.numero_factura, 'probable',
           jsonb_build_object('mesa', t.mesa_factura, 'total_crc', t.total_crc, 'hora', t.fecha_registra,
                              'pedidos', jsonb_agg(distinct m.pos_ref->>'pedido'),
                              'registradores', jsonb_agg(distinct m.registrado_por),
                              'miembro', string_agg(distinct public.club_nombre_limpio(mi.nombre), ', '))
      from mv m
      join public.club_miembros mi on mi.id = m.miembro_id
      cross join lateral public.club_cruce_detalle(p_location, m.pos_ref, m.factura_pos) d
      join public.pos_ndf_tickets t on t.id = d.ticket_id
     where m.pos_ref->>'modo' = 'pedido' and d.rol = 'ambigua' and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
     group by t.id, t.numero_factura, t.mesa_factura, t.total_crc, t.fecha_registra
    union all
    -- VISITA_REPETIDA (CLUB-AUD-02): mismo miembro, misma factura principal, más de una tarjeta
    select 'VISITA_REPETIDA', 'visita:' || v.miembro_id || ':' || ltrim(t.numero_factura, '0'), v.f, t.numero_factura, 'exacta',
           jsonb_build_object('tarjetas', v.n, 'personas', v.personas, 'miembro', public.club_nombre_limpio(mi.nombre),
                              'registradores', v.registradores,
                              'mesa', coalesce(t.mesa_factura, t.mesa), 'pax', t.pax)
      from (select m.miembro_id, m.ticket_ids[1] as principal, count(*) as n, sum(m.personas) as personas, min(m.fecha_visita) as f,
                   jsonb_agg(distinct m.registrado_por) as registradores
              from mv m
             where m.tipo = 'tarjeta' and cardinality(m.ticket_ids) > 0 and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
             group by 1, 2 having count(*) > 1) v
      join public.pos_ndf_tickets t on t.id = v.principal
      join public.club_miembros mi on mi.id = v.miembro_id
    union all
    -- PERSONAS_SOBRE_PAX (CLUB-AUD-02): Σ personas de todas las tarjetas de la visita (todos los referentes)
    -- contra el pax DEL PEDIDO, nunca el de cada factura: en una cuenta dividida las facturas sin pedido llegan
    -- con pax 0 o con parte de los artículos de pax (677/678). Pax del pedido = el mayor entre las Personas
    -- del pedido (pax_nativo de la factura principal) y la suma del pax de todas las facturas de la visita
    -- (principal + divididas). Pax 0 = desconocido: no se compara.
    select 'PERSONAS_SOBRE_PAX', 'pax:' || ltrim(t.numero_factura, '0'), v.f, t.numero_factura, 'probable',
           jsonb_build_object('personas', v.personas, 'pax', x.pax, 'pax_personas_pedido', t.pax_nativo, 'pax_facturas', x.pax_facturas,
                              'tarjetas', v.n, 'referentes', v.miembros, 'mesa', coalesce(t.mesa_factura, t.mesa),
                              'registradores', v.registradores)
      from (select m.ticket_ids[1] as principal,
                   count(*) as n, sum(m.personas) as personas, min(m.fecha_visita) as f,
                   string_agg(distinct public.club_nombre_limpio(mi.nombre), ', ') as miembros,
                   jsonb_agg(distinct m.registrado_por) as registradores
              from mv m join public.club_miembros mi on mi.id = m.miembro_id
             where m.tipo = 'tarjeta' and cardinality(m.ticket_ids) > 0 and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
             group by 1) v
      join public.pos_ndf_tickets t on t.id = v.principal
      cross join lateral (select greatest(coalesce(t.pax_nativo, 0), coalesce(sum(z.pax), 0)) as pax, coalesce(sum(z.pax), 0) as pax_facturas
                            from public.pos_ndf_tickets z
                           where z.id in (select unnest(m2.ticket_ids) from mv m2
                                           where m2.tipo = 'tarjeta' and m2.ticket_ids[1] = v.principal)) x
     where x.pax > 0 and v.personas > x.pax
    union all
    -- CREDITOS_SIN_CANJE (heurística: cxc múltiplo de medio crédito)
    select 'CREDITOS_SIN_CANJE', 'factura:' || t.clave, t.f, t.numero_factura, 'probable',
           jsonb_build_object('cxc_crc', t.cxc, 'creditos_estimados', round(t.cxc / v_cfg.valor_credito_crc, 1), 'total_crc', t.total_crc)
      from tk t
     where t.cxc > 0 and t.cxc % (v_cfg.valor_credito_crc / 2.0) = 0
       and not exists (select 1 from mv m where m.tipo = 'canje' and t.id = any(m.ticket_ids))
    union all
    -- CANJE_MONTO_DISTINTO (por visita: Σ créditos × valor vs Σ cxc de sus facturas, principal + divididas)
    select 'CANJE_MONTO_DISTINTO', 'factura:' || ltrim(t.numero_factura, '0'), c.f, t.numero_factura, 'probable',
           jsonb_build_object('canje_crc', c.valor, 'cxc_crc', x.cxc, 'diferencia_crc', c.valor - x.cxc,
                              'creditos', c.creditos, 'miembro', c.miembro, 'mesa', coalesce(t.mesa_factura, t.mesa), 'total_crc', x.total,
                              'facturas', x.n, 'registradores', c.registradores)
      from (select m.ticket_ids, min(m.fecha_visita) as f,
                   sum(m.creditos * m.valor_credito_crc) as valor, sum(m.creditos) as creditos,
                   string_agg(distinct public.club_nombre_limpio(mi.nombre), ', ') as miembro,
                   jsonb_agg(distinct m.registrado_por) as registradores
              from mv m join public.club_miembros mi on mi.id = m.miembro_id
             where m.tipo = 'canje' and cardinality(m.ticket_ids) > 0 and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
             group by m.ticket_ids) c
      join public.pos_ndf_tickets t on t.id = c.ticket_ids[1]
      cross join lateral (select coalesce(sum(coalesce(z.cxc_crc, 0)), 0) as cxc, sum(z.total_crc) as total, count(*) as n
                            from public.pos_ndf_tickets z where z.id = any(c.ticket_ids)) x
     where abs(c.valor - x.cxc) > 1
    union all
    -- PROMO_SIN_CUPON (apagada mientras no haya artículo marcador)
    select 'PROMO_SIN_CUPON', 'factura:' || t.clave, t.f, t.numero_factura, 'exacta',
           jsonb_build_object('articulo', v_cfg.promo_articulo_codigo, 'total_crc', t.total_crc)
      from tk t
     where v_cfg.promo_articulo_codigo is not null
       and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id and l.codigo_producto = v_cfg.promo_articulo_codigo)
       and not exists (select 1 from mv m where m.tipo = 'tarjeta' and t.id = any(m.ticket_ids))
    union all
    -- CUPON_SIN_PROMO (R-02, apagada mientras no haya artículo marcador): cupón usado cuyas facturas de la
    -- visita (principal + divididas) no tienen el artículo de la promo: dio personas sin descuento aplicado.
    select 'CUPON_SIN_PROMO', 'cupon:' || m.cupon_id, m.fecha_visita, t.numero_factura, 'exacta',
           jsonb_build_object('articulo', v_cfg.promo_articulo_codigo, 'cupon', c.codigo, 'personas', m.personas,
                              'miembro', public.club_nombre_limpio(mi.nombre), 'facturas', cardinality(m.ticket_ids),
                              'mesa', coalesce(t.mesa_factura, t.mesa), 'total_crc', t.total_crc,
                              'registradores', jsonb_build_array(m.registrado_por))
      from mv m
      join public.club_miembros mi on mi.id = m.miembro_id
      join public.club_cupones c on c.id = m.cupon_id
      join public.pos_ndf_tickets t on t.id = m.ticket_ids[1]
     where v_cfg.promo_articulo_codigo is not null
       and m.cupon_id is not null and cardinality(m.ticket_ids) > 0
       and m.registrado_en < now() - make_interval(mins => v_cfg.puente_latencia_min)
       and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
       and not exists (select 1 from public.pos_ndf_ticket_lines l
                        where l.ticket_id = any(m.ticket_ids) and l.codigo_producto = v_cfg.promo_articulo_codigo)
    union all
    -- R02 (ronda 5): sin el código del artículo de la promo, las dos verificaciones NO pueden correr. En vez de
    -- desaparecer (que se lee como «ok»), sale una fila por verificación en «pendiente de configuración». No se
    -- resuelve con nota: se resuelve cargando club_config.promo_articulo_codigo.
    select x.tipo, 'config:promo_articulo_codigo', now(), null::text, 'pendiente_configuracion',
           jsonb_build_object('estado', 'pendiente_configuracion', 'falta', 'promo_articulo_codigo',
                              'texto', 'Falta el código del artículo «PROMO CLUB 10%» del PoS: esta verificación no corre hasta cargarlo')
      from (values ('PROMO_SIN_CUPON'), ('CUPON_SIN_PROMO')) x(tipo)
     where v_cfg.promo_articulo_codigo is null
    union all
    -- TARJETA_MANUAL (CLUB-AUD-26): toda tarjeta física cargada a mano. Siempre visible; no la resuelve quien la cargó.
    select 'TARJETA_MANUAL', m.id::text, m.fecha_visita, rf.ref_factura, 'exacta',
           jsonb_build_object('movimiento', 'tarjeta_manual', 'personas', m.personas, 'miembro', public.club_nombre_limpio(mi.nombre),
                              'cargada_por', (select p.full_name from public.profiles p where p.id = m.registrado_por),
                              'registradores', jsonb_build_array(m.registrado_por))
      from mv0 m join public.club_miembros mi on mi.id = m.miembro_id
      left join lateral (select coalesce(m.factura_pos,
                    case m.pos_ref->>'modo'
                      when 'pedido'  then concat('pedido ', m.pos_ref->>'pedido', coalesce(' · área ' || (m.pos_ref->>'area'), ''),
                                                 coalesce(' · mesa ' || (m.pos_ref->>'mesa'), ''))
                      when 'factura' then m.pos_ref->>'numero_factura' end) as ref_factura) rf on true
     where m.tipo = 'tarjeta' and m.cupon_id is null and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
    union all
    -- CANJE_SIN_CODIGO (R-01): canje sin celular aprobado por owner o manager. Siempre visible; no lo resuelve quien lo aprobó.
    select 'CANJE_SIN_CODIGO', m.id::text, m.fecha_visita, coalesce(m.factura_pos, m.pos_ref->>'numero_factura', 'pedido ' || (m.pos_ref->>'pedido')), 'exacta',
           jsonb_build_object('movimiento', 'canje', 'creditos', m.creditos, 'miembro', public.club_nombre_limpio(mi.nombre),
                              'motivo', substr(m.nota, length('Canje aprobado sin código: ') + 1),
                              'aprobado_por', (select p.full_name from public.profiles p where p.id = m.registrado_por),
                              'registradores', jsonb_build_array(m.registrado_por))
      from mv0 m join public.club_miembros mi on mi.id = m.miembro_id
     where m.tipo = 'canje' and m.nota like 'Canje aprobado sin código:%' and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
    union all
    -- ═══ LC-A5 ═══
    -- LC_SIN_REGISTRO: factura C con el 856 sin visita de socio que la cruce
    select 'LC_SIN_REGISTRO', 'lc:' || t.clave, t.f, t.numero_factura, 'exacta',
           jsonb_build_object('articulos', (select jsonb_agg(distinct ln.codigo_producto) from ln where ln.ticket_id = t.id and ln.es_lc),
                              'mesa', t.mesa, 'total_crc', t.total_crc, 'pos_logins', to_jsonb(t.pos_logins), 'turno', t.turno, 'logins_fijos', to_jsonb(t.logins_fijos))
      from tk t
     where t.estado = 'C' and t.f < now() - make_interval(mins => v_cfg.puente_latencia_min)
       and (v_cfg.lc_excepciones_desde is null or t.f >= v_cfg.lc_excepciones_desde::timestamp at time zone 'America/Costa_Rica')
       and exists (select 1 from ln where ln.ticket_id = t.id and ln.es_lc)
       and not exists (select 1 from vs where t.id = any(vs.ticket_ids))
    union all
    -- REGISTRO_LC_SIN_856: visita con beneficio cuya factura (ya cruzada) no tiene el 856
    select 'REGISTRO_LC_SIN_856', 'visita:' || v.id, v.registrada_en, t.numero_factura, 'exacta',
           jsonb_build_object('miembro', public.club_nombre_limpio(mi.nombre), 'beneficio', v.aplicar->>'texto',
                              'registradores', jsonb_build_array(v.registrado_por))
      from vs v join public.club_miembros mi on mi.id = v.miembro_id
      join public.pos_ndf_tickets t on t.id = v.ticket_ids[1]
     where v.registrada_en >= v_ini and v.registrada_en < v_fin and cardinality(v.ticket_ids) > 0
       and v.estado_beneficio = 'aplica' and t.estado = 'C'
       and not exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = any(v.ticket_ids)
                         and l.codigo_producto in (v_cfg.lc_articulo_codigo, v_cfg.lc_invitado_codigo))
    union all
    -- CANJE_CON_DESCUENTO: pagada con créditos y con 856, PROMO CLUB o una cortesía
    select 'CANJE_CON_DESCUENTO', 'canje-desc:' || t.clave, t.f, t.numero_factura, 'exacta',
           jsonb_build_object('cxc_crc', t.cxc, 'turno', t.turno, 'pos_logins', to_jsonb(t.pos_logins), 'logins_fijos', to_jsonb(t.logins_fijos), 'con', (select jsonb_agg(distinct case when ln.es_lc then 'LC' when ln.es_promo then 'PROMO'
                                                                                   when ln.marcador is not null then ln.marcador else 'cortesia' end)
                                                      from ln where ln.ticket_id = t.id and (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion)),
                              'registradores', (select coalesce(jsonb_agg(distinct m.registrado_por), '[]'::jsonb) from mv m where m.tipo = 'canje' and t.id = any(m.ticket_ids)))
      from tk t
     where t.estado = 'C'
       and (v_cfg.lc_excepciones_desde is null or t.f >= v_cfg.lc_excepciones_desde::timestamp at time zone 'America/Costa_Rica')
       and (t.cxc > 0 or exists (select 1 from mv m where m.tipo = 'canje' and t.id = any(m.ticket_ids)))
       and exists (select 1 from ln where ln.ticket_id = t.id and (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion))
    union all
    -- DESCUENTO_SIN_RESPALDO (ver el encabezado). 221: una por factura con descuento del PoS sin respaldo; el monto es el
    -- descuento_crc de la factura (exacto). Las líneas (moda) solo reparten y clasifican: si todas bajan el mismo % que la
    -- factura (±1 punto) es un DESCUENTO A LA CUENTA y va entero a la clasificación de la factura; si no, se reparte en
    -- proporción a lo estimado de cada línea, cada parte en la clasificación de su línea; sin líneas estimables, entero a la
    -- de la factura. club_reporte_descuentos suma «reparto». La línea ejemplo es la de mayor % (mismo desempate que la 183).
    select 'DESCUENTO_SIN_RESPALDO', 'desc:' || t.clave, t.f, t.numero_factura, 'exacta',
           jsonb_build_object('articulo', e.ej->>'articulo', 'nombre', e.ej->>'nombre', 'precio', e.ej->'precio',
                              'referencia', e.ej->'referencia', 'linea_pct', e.ej->'descuento_pct',
                              'descuento_pct', round(k.pct, 1), 'pos_logins', to_jsonb(t.pos_logins), 'turno', t.turno,
                              'logins_fijos', to_jsonb(t.logins_fijos), 'marcador_pct', to_jsonb(k.mk_pcts),
                              'descuento_crc', round(k.d, 2), 'descuento_fuente', 'pos', 'neto_crc', round(k.neto, 2),
                              'clasificacion', k.clas,
                              'descuento_a_la_cuenta', coalesce(e.parejo, false),
                              'lineas_sin_respaldo', coalesce(e.lineas, '[]'::jsonb),
                              'descuento_crc_lineas', coalesce(e.est, 0),
                              'reparto', case when coalesce(e.parejo, false) or coalesce(e.est, 0) = 0
                                              then jsonb_build_array(jsonb_build_object('clasificacion', k.clas, 'descuento_crc', round(k.d, 2)))
                                              else rp.reparto end)
      from (select d.*,
                   (select dt.nombre from public.club_descuentos_tipo dt
                     where dt.location_id = p_location and dt.activo and abs(d.pct - dt.pct) <= 1.5
                     order by abs(d.pct - dt.pct), dt.pct limit 1) as clas
              from dtk d) k
      join tk t on t.id = k.tid
      -- 221: agregados por factura con group by y hash join (no una pasada por factura sobre dlin)
      left join (select c.tid,
                        jsonb_agg(jsonb_build_object('articulo', c.cod, 'nombre', c.nombre, 'precio', c.u, 'referencia', c.ref,
                                                     'cantidad', c.q, 'descuento_pct', round(c.lpct, 1), 'descuento_crc', c.est,
                                                     'clasificacion', c.clas)
                                  order by c.u / c.ref, c.est desc, c.cod, c.nombre, c.u, c.q) as lineas,
                        (array_agg(jsonb_build_object('articulo', c.cod, 'nombre', c.nombre, 'precio', c.u, 'referencia', c.ref,
                                                      'descuento_pct', round(c.lpct, 1))
                                   order by c.u / c.ref, c.est desc, c.cod, c.nombre, c.u, c.q))[1] as ej,
                        sum(c.est) as est,
                        bool_and(abs(c.lpct - d.pct) <= 1) as parejo
                   from dlin c join dtk d on d.tid = c.tid
                  group by c.tid) e on e.tid = k.tid
      left join (select g.tid, jsonb_agg(jsonb_build_object('clasificacion', g.clas, 'descuento_crc', g.m) order by g.clas nulls first) as reparto
                   from (select c.tid, c.clas, round(d.d * sum(c.est) / nullif(sum(sum(c.est)) over (partition by c.tid), 0), 2) as m
                           from dlin c join dtk d on d.tid = c.tid
                          group by c.tid, c.clas, d.d) g
                  group by g.tid) rp on rp.tid = k.tid
    union all
    -- SOCIO_USO_ANOMALO: dos mesas en la MISMA COMIDA (181, firma del dueño 16-nov 14:51, opción A: con el tope por
    -- comida, almuerzo + cena es normal; almuerzo y cena con el corte turno_corte del local de CADA visita, hora CR).
    -- CLUB COMPARTIDO (08-nov): cuenta las visitas del socio en TODOS los locales (vsa) y sale en cada local donde tuvo
    -- una de esas visitas; dice en qué locales.
    select 'SOCIO_USO_ANOMALO', 'socio-comida:' || v.miembro_id || ':' || v.fecha || ':' || public.club_comida(v.location_id, v.registrada_en),
           min(v.registrada_en), null, 'probable',
           jsonb_build_object('miembro', public.club_nombre_limpio(min(mi.nombre)), 'motivo', 'dos mesas en la misma comida',
                              'comida', public.club_comida(v.location_id, v.registrada_en),
                              'mesas', jsonb_agg(distinct v.pos_ref->>'mesa'), 'locales', jsonb_agg(distinct v.location_id),
                              'registradores', jsonb_agg(distinct v.registrado_por))
      from vsa v join public.club_miembros mi on mi.id = v.miembro_id
     where v.registrada_en >= v_ini and v.registrada_en < v_fin
     group by v.miembro_id, v.fecha, public.club_comida(v.location_id, v.registrada_en)
    having count(distinct v.location_id || ':' || coalesce(v.pos_ref->>'mesa', v.visita_clave)) > 1
       and bool_or(v.location_id = p_location)
    union all
    -- SOCIO_USO_ANOMALO: más de N DÍAS con visita en la semana (en todos los locales; 181: días, no visitas, para que
    -- almuerzo + cena el mismo día no cuente doble y el umbral siga con la misma sensibilidad)
    select 'SOCIO_USO_ANOMALO', 'socio-semana:' || v.miembro_id || ':' || to_char(v.fecha, 'IYYY-IW'), min(v.registrada_en), null, 'probable',
           jsonb_build_object('miembro', public.club_nombre_limpio(min(mi.nombre)), 'motivo', 'muchos días con visita en la semana',
                              'visitas', count(*), 'dias', count(distinct v.fecha), 'maximo', v_cfg.socio_visitas_semana_max, 'locales', jsonb_agg(distinct v.location_id),
                              'registradores', jsonb_agg(distinct v.registrado_por))
      from vsa v join public.club_miembros mi on mi.id = v.miembro_id
     where v.registrada_en >= v_ini and v.registrada_en < v_fin
     group by v.miembro_id, to_char(v.fecha, 'IYYY-IW')
    having count(distinct v.fecha) > v_cfg.socio_visitas_semana_max and bool_or(v.location_id = p_location)
    union all
    -- CUPON_AUTOREFERIDO: cupón usado en una visita (misma clave o misma factura) donde su anfitrión es socio
    select 'CUPON_AUTOREFERIDO', 'autoref:' || m.id, m.fecha_visita, m.ref_factura, 'exacta',
           jsonb_build_object('miembro', public.club_nombre_limpio(mi.nombre), 'personas', m.personas,
                              'registradores', jsonb_build_array(m.registrado_por))
      from mv m join public.club_miembros mi on mi.id = m.miembro_id
     where m.tipo = 'tarjeta' and m.cupon_id is not null and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
       and exists (select 1 from vs where vs.miembro_id = m.miembro_id
                    and (vs.visita_clave = m.visita_clave or vs.ticket_ids && m.ticket_ids))
    union all
    -- CORTESIA_DISTINTA: en las facturas de la visita, un artículo de la sección distinto del sorteado, o más
    select 'CORTESIA_DISTINTA', 'cort-dist:' || v.id, v.registrada_en, null, 'exacta',
           jsonb_build_object('miembro', public.club_nombre_limpio(mi.nombre),
                              'sorteadas', (select coalesce(jsonb_agg(x->>'codigo'), '[]'::jsonb) from jsonb_array_elements(v.cortesias) x),
                              'cobradas', (select jsonb_agg(ln.codigo_producto) from ln where ln.ticket_id = any(v.ticket_ids) and ln.es_seccion),
                              'registradores', jsonb_build_array(v.registrado_por))
      from vs v join public.club_miembros mi on mi.id = v.miembro_id
     where (select ok from seccion_ok) and v.registrada_en >= v_ini and v.registrada_en < v_fin and cardinality(v.ticket_ids) > 0
       and ((select count(*) from ln where ln.ticket_id = any(v.ticket_ids) and ln.es_seccion) > jsonb_array_length(v.cortesias)
            or exists (select 1 from ln where ln.ticket_id = any(v.ticket_ids) and ln.es_seccion
                        and ln.codigo_producto not in (select x->>'codigo' from jsonb_array_elements(v.cortesias) x)))
    union all
    -- CORTESIA_SIN_SOCIO: artículo de la sección en una factura sin visita de socio
    select 'CORTESIA_SIN_SOCIO', 'cort-sin-socio:' || t.clave, t.f, t.numero_factura, 'exacta',
           jsonb_build_object('articulos', (select jsonb_agg(ln.codigo_producto) from ln where ln.ticket_id = t.id and ln.es_seccion), 'mesa', t.mesa,
                              'pos_logins', to_jsonb(t.pos_logins), 'turno', t.turno, 'logins_fijos', to_jsonb(t.logins_fijos))
      from tk t
     where (select ok from seccion_ok) and t.estado = 'C' and t.f < now() - make_interval(mins => v_cfg.puente_latencia_min)
       -- (08-nov) la sección se usa también fuera del Club hasta el lanzamiento: cuenta SOLO desde lc_excepciones_desde
       and v_cfg.lc_excepciones_desde is not null and t.f >= v_cfg.lc_excepciones_desde::timestamp at time zone 'America/Costa_Rica'
       and exists (select 1 from ln where ln.ticket_id = t.id and ln.es_seccion)
       and not exists (select 1 from vs where t.id = any(vs.ticket_ids))
    union all
    -- CORTESIA_NO_CONFIGURADA: línea a ₡0 fuera de la sección (ni PAX, ni LC, ni PROMO, ni las permitidas)
    select 'CORTESIA_NO_CONFIGURADA', 'cort-nc:' || t.clave, t.f, t.numero_factura, 'probable',
           jsonb_build_object('articulos', (select jsonb_agg(jsonb_build_object('codigo', ln.codigo_producto, 'nombre', ln.nombre))
                                              from ln where ln.ticket_id = t.id and ln.monto = 0 and ln.cantidad > 0 and not ln.es_pax
                                               and not ln.es_seccion and not ln.es_lc and not ln.es_promo
                                               and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos))),
                              'mesa', t.mesa, 'pos_logins', to_jsonb(t.pos_logins), 'turno', t.turno, 'logins_fijos', to_jsonb(t.logins_fijos))
      from tk t
     where (select ok from seccion_ok) and t.estado = 'C'
       and (v_cfg.lc_excepciones_desde is null or t.f >= v_cfg.lc_excepciones_desde::timestamp at time zone 'America/Costa_Rica')
       and exists (select 1 from ln where ln.ticket_id = t.id and ln.monto = 0 and ln.cantidad > 0 and not ln.es_pax
                    and not ln.es_seccion and not ln.es_lc and not ln.es_promo
                    and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos)))
    union all
    -- Sin la sección configurada, las tres de cortesía no pueden correr: «pendiente de configuración» (nunca «ok»)
    select x.tipo, 'config:cortesia_club', now(), null::text, 'pendiente_configuracion',
           jsonb_build_object('estado', 'pendiente_configuracion', 'falta', 'cortesia_familia',
                              'texto', 'Falta la sección «CORTESÍA CLUB» del PoS (familia o artículos): esta verificación no corre hasta cargarla')
      from (values ('CORTESIA_DISTINTA'), ('CORTESIA_SIN_SOCIO'), ('CORTESIA_NO_CONFIGURADA')) x(tipo)
     where not (select ok from seccion_ok)
    union all
    -- ANFITRION_SOBRE_TOPE: ganado en el mes (tarjetas + pendientes) por encima del tope
    select 'ANFITRION_SOBRE_TOPE', 'tope:' || g.miembro_id || ':' || to_char(g.mes, 'YYYY-MM'), g.ultimo, null, 'exacta',
           jsonb_build_object('miembro', public.club_nombre_limpio(mi.nombre), 'mes', to_char(g.mes, 'YYYY-MM'),
                              'ganado_crc', round(g.personas * v_cfg.valor_credito_crc / v_cfg.personas_por_credito),
                              'tope_crc', v_cfg.anfitrion_tope_mes_crc, 'pendientes', g.pend,
                              'registradores', coalesce(to_jsonb(g.regs), '[]'::jsonb))
      from (select x.miembro_id, x.mes, sum(x.personas) as personas, sum(x.pend) as pend, max(x.f) as ultimo,
                   array_remove(array_agg(distinct x.reg), null) as regs
              from (select m.miembro_id, date_trunc('month', m.fecha_visita at time zone 'America/Costa_Rica') as mes, m.personas, 0 as pend, m.fecha_visita as f,
                           m.registrado_por as reg
                      from public.club_movimientos m
                     where m.location_id = p_location and m.tipo = 'tarjeta' and m.personas > 0 and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
                       -- 155 (D5, 14-nov): la carga inicial (origen 'migracion') no cuenta para el tope, como en el reporte del mes
                       and m.origen <> 'migracion'
                    union all
                    select pp.miembro_id, date_trunc('month', pp.fecha_visita at time zone 'America/Costa_Rica'), pp.personas, pp.personas, pp.fecha_visita,
                           pp.registrado_por
                      from public.club_personas_pendientes pp
                     where pp.location_id = p_location and pp.estado = 'pendiente' and pp.fecha_visita >= v_ini and pp.fecha_visita < v_fin) x
             group by x.miembro_id, x.mes) g
      join public.club_miembros mi on mi.id = g.miembro_id
     where v_cfg.anfitrion_tope_mes_crc > 0
       and g.personas * v_cfg.valor_credito_crc / v_cfg.personas_por_credito > v_cfg.anfitrion_tope_mes_crc
    union all
    -- SOCIO_ALTA_SIN_CONFIRMAR: alta provisional que nadie distinto confirmó (vigente o ya vencida)
    select 'SOCIO_ALTA_SIN_CONFIRMAR', 'alta:' || r.miembro_id, coalesce(r.validado_en, r.desde), null, 'exacta',
           jsonb_build_object('miembro', public.club_nombre_limpio(mi.nombre), 'alta_por', r.alta_por, 'estado', r.estado,
                              'provisional_hasta', r.provisional_hasta,
                              'cargada_por', (select p.full_name from public.profiles p where p.id = r.registrado_por),
                              'registradores', jsonb_build_array(r.registrado_por))
      from public.club_miembro_roles r join public.club_miembros mi on mi.id = r.miembro_id
     where mi.location_id = p_location and r.rol = 'socio' and r.registrado_por is not null and r.confirmado_en is null
       and r.estado in ('activo','pendiente') and coalesce(r.validado_en, r.desde) >= v_ini and coalesce(r.validado_en, r.desde) < v_fin
  ),
  -- LC-A5: con p_tipo, solo esa verificación (el planificador descarta las otras ramas; lo usa la segregación)
  ex as (select * from ex0 where p_tipo is null or ex0.tipo = p_tipo)
  select ex.tipo, ex.ref, ex.fecha, ex.factura, ex.certeza,
         ex.detalle || case when r.id is null then '{}'::jsonb
                            else jsonb_build_object('resuelta_por', (select p.full_name from public.profiles p where p.id = r.resuelto_por)) end,
         r.id is not null, r.nota, r.resuelto_en
    from ex
    left join lateral (select x.* from public.club_excepciones_resueltas x
                        where x.location_id = p_location and x.tipo = ex.tipo and x.ref = ex.ref
                        order by x.resuelto_en desc, x.id desc limit 1) r on true
   order by ex.fecha desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_premios_generar(p_location text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
-- CLUB COMPARTIDO (08-nov): el premio nace con la primera factura C con el 856/857 del referido en CUALQUIER local
-- encendido (con los códigos de ESE local) y queda con ese local; se cobra en cualquier local. Los topes por mes son
-- por persona (globales); sus valores salen del local del premio. p_location null = todos los locales encendidos (lo
-- que usa la tarea diaria); con un local, solo las visitas de ese local (y 0 si está apagado).
declare
  v_cfg  public.club_config%rowtype;
  r      record;
  v_mes  timestamptz := date_trunc('month', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica';
  v_n    int := 0;
  v_mot  text;
begin
  if p_location is not null then
    p_location := public.club_local(p_location, false);
    if not public.club_local_activo(p_location) then return 0; end if;   -- Club apagado: no genera premios
  end if;
  perform pg_advisory_xact_lock(hashtextextended('club_premios', 0));    -- una pasada a la vez (los topes son por persona)
  for r in
    select rr.miembro_id as referido, rr.referido_por as benef, rr.validado_por as validador, f.ticket_id, f.loc
      from public.club_miembro_roles rr
      join public.club_miembros m on m.id = rr.miembro_id and m.estado = 'activo'
      cross join lateral (
        select t.id as ticket_id, t.fecha_registra, v.location_id as loc
          from public.club_visitas_socio v
          join public.club_config c on c.location_id = v.location_id and c.club_activo
          cross join lateral unnest(public.club_cruce_facturas(v.location_id, v.pos_ref, null)) x(tid)
          join public.pos_ndf_tickets t on t.id = x.tid and t.estado = 'C'
         where v.miembro_id = rr.miembro_id and (p_location is null or v.location_id = p_location)
           and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id
                         and l.codigo_producto in (c.lc_articulo_codigo, c.lc_invitado_codigo))
         order by t.fecha_registra limit 1) f
     where rr.rol = 'socio' and rr.estado = 'activo' and rr.referido_por is not null and rr.referido_por <> rr.miembro_id
       and not exists (select 1 from public.club_premios p where p.referido = rr.miembro_id)
       and exists (select 1 from public.club_miembro_roles b where b.miembro_id = rr.referido_por and b.rol = 'socio' and b.estado = 'activo')
     order by f.fecha_registra
  loop
    select * into v_cfg from public.club_config where location_id = r.loc;
    v_mot := null;
    if exists (select 1 from public.club_miembros_contacto a join public.club_miembros_contacto b on b.telefono = a.telefono
                where a.miembro_id = r.referido and b.miembro_id = r.benef and a.telefono is not null) then
      v_mot := 'autorreferido';
    elsif exists (select 1 from public.club_miembro_roles c where c.miembro_id = r.benef and c.rol = 'socio' and c.referido_por = r.referido) then
      v_mot := 'ciclo';
    elsif (select count(*) from public.club_premios p where p.beneficiario = r.benef and p.estado <> 'sin_premio' and p.creado_en >= v_mes)
          >= v_cfg.premios_referente_mes then
      v_mot := 'tope_referente';
    elsif r.validador is not null and (select count(*) from public.club_premios p join public.club_miembro_roles q on q.miembro_id = p.referido and q.rol = 'socio'
                                         where q.validado_por = r.validador and p.estado <> 'sin_premio' and p.creado_en >= v_mes)
          >= v_cfg.premios_validador_mes then
      v_mot := 'tope_validador';
    end if;
    insert into public.club_premios (location_id, beneficiario, referido, ticket_id, estado, motivo, vence_en)
    values (r.loc, r.benef, r.referido, r.ticket_id, case when v_mot is null then 'disponible' else 'sin_premio' end, v_mot,
            case when v_mot is null then now() + make_interval(days => v_cfg.premio_vence_dias) end);
    if v_mot is null then
      v_n := v_n + 1;
      insert into public.club_pase_eventos (miembro_id, motivo) values (r.benef, 'cortesia');
    end if;
  end loop;
  -- vencidos
  update public.club_premios set estado = 'vencido'
   where estado = 'disponible' and vence_en < now() and (p_location is null or location_id = p_location);
  return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_primeros90_alta(p_miembro uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select (r.desde at time zone 'America/Costa_Rica')::date
    from public.club_miembros m
    join public.club_miembro_roles r on r.miembro_id = m.id and r.rol = 'socio' and r.estado = 'activo'
   where m.id = p_miembro and m.estado = 'activo' and not m.sin_avance
     and m.tipo <> 'equipo'   -- D7: el equipo no es cliente (con y sin la 157)
     and not exists (select 1 from public.club_miembro_roles e where e.miembro_id = m.id and e.rol = 'equipo' and e.estado = 'activo')
$function$;

CREATE OR REPLACE FUNCTION public.club_primeros90_visitas(p_miembro uuid, p_alta date, p_dias integer, p_hoy date)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select 1 + count(distinct vs.fecha)::int
    from public.club_visitas_socio vs
   where vs.miembro_id = p_miembro and vs.fecha > p_alta and vs.fecha < p_alta + p_dias
     and (vs.fecha = p_hoy
          or not coalesce((select g.primeros90_exige_factura from public.club_config_global g limit 1), true)
          or exists (select 1
                       from public.club_config c
                       cross join lateral unnest(public.club_cruce_facturas(vs.location_id, vs.pos_ref, null)) x(tid)
                       join public.pos_ndf_tickets t on t.id = x.tid and t.estado = 'C'
                      where c.location_id = vs.location_id
                        and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id
                                      and l.codigo_producto in (c.lc_articulo_codigo, c.lc_invitado_codigo))))
$function$;

CREATE OR REPLACE FUNCTION public.club_reto_visita_con_factura(p_loc text, p_pos jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p_pos is not null and exists (
    select 1
      from public.club_config c
      cross join lateral unnest(public.club_cruce_facturas(p_loc, p_pos, null)) x(tid)
      join public.pos_ndf_tickets t on t.id = x.tid and t.estado = 'C'
     where c.location_id = p_loc
       and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id
                     and l.codigo_producto in (c.lc_articulo_codigo, c.lc_invitado_codigo)))
$function$;

CREATE OR REPLACE FUNCTION public.club_socio_alta_caja__nucleo(p_nombre text, p_whatsapp text, p_email text, p_verifico_residencia boolean, p_location text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol public.user_role := public.get_my_role();
  v_cfg public.club_config%rowtype;
  v_tel text;
  v_em  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_id  uuid;
  v_nuevo boolean;   -- 156: el teléfono no era de nadie → esta llamada crea la persona
  v_tok text;        -- 156: token del portal, SOLO si la persona es nueva
begin
  p_location := public.club_local(p_location, true);   -- LC-ML: el local sale de datos
  if v_rol is null or v_rol not in ('owner','manager','cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select * into v_cfg from public.club_config where location_id = p_location;
  if not found then raise exception 'Local no válido: elegí el local de la lista' using errcode = 'P0001'; end if;
  if length(btrim(coalesce(p_nombre, ''))) not between 2 and 120 then
    raise exception 'Falta el nombre: escribí nombre y apellido' using errcode = 'P0001';
  end if;
  if coalesce(p_verifico_residencia, false) is not true then
    raise exception 'Falta «verifiqué residencia»: confirmá que es local antes del alta' using errcode = 'P0001';
  end if;
  begin
    v_tel := public.club_norm_telefono(p_whatsapp);
  exception when others then
    raise exception 'WhatsApp no válido: revisá el número (8 dígitos o con código de país)' using errcode = 'P0001';
  end;
  if v_tel is null then raise exception 'Falta el WhatsApp: es obligatorio para el alta' using errcode = 'P0001'; end if;
  if v_em is not null and (v_em !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_em) > 254) then
    raise exception 'Email no válido: corregilo o dejalo vacío' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('club_socio_tel:' || v_tel, 0));
  -- 156: bajo el mismo candado del teléfono. Si el número ya es de alguien (un socio dado de baja, un anfitrión),
  -- club_socio_crear REUSA esa persona: entonces NO se devuelve su token (sería abrirle a la caja el portal de otro).
  v_nuevo := public.club_miembro_por_telefono(v_tel) is null;
  begin
    v_id := public.club_socio_crear(p_nombre, v_tel, v_em, 'activo', 'caja', null, null, p_location);
  exception when others then
    if sqlerrm = 'YA_ES_SOCIO' then
      raise exception 'Ya es socio (o tiene el alta pendiente): escaneá su QR o validalo desde ahí' using errcode = 'P0001';
    end if;
    raise;
  end;
  perform public.club_socio_provisional(v_id, v_cfg.socio_provisional_dias);
  -- CLAUDE-HALL-03: el alta en caja también registra la versión del aviso que la caja le muestra al socio.
  update public.club_miembro_roles set aviso_version = v_cfg.aviso_privacidad_version, aviso_aceptado_en = now()
   where miembro_id = v_id and rol = 'socio';
  perform public.club_auditar('socio_alta_caja', 'club_miembro_roles', v_id, null,
                              jsonb_build_object('verifico_residencia', true, 'provisional_dias', v_cfg.socio_provisional_dias));
  -- 156: el link del portal para mandárselo por WhatsApp (también al cajero), solo de la persona recién creada en
  -- ESTA llamada y solo en esta respuesta. Queda en la auditoría como «ver_link_portal», igual que club_miembro_token.
  if v_nuevo then
    select m.token_portal into v_tok from public.club_miembros m
     where m.id = v_id and m.created_at = now();   -- creada en esta misma transacción
    if v_tok is not null then
      perform public.club_auditar('ver_link_portal', 'club_miembros', v_id, null, jsonb_build_object('via', 'alta_caja'));
    end if;
  end if;
  return jsonb_build_object('miembro_id', v_id, 'estado', 'activo', 'provisional_hasta', now() + make_interval(days => v_cfg.socio_provisional_dias),
                            'token_portal', v_tok);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_socio_provisional(p_miembro uuid, p_dias integer)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  update public.club_socio_solicitudes set atendida_en = now(), atendida_por = auth.uid()
   where miembro_id = p_miembro and atendida_en is null;
  update public.club_miembro_roles
     set estado = 'activo', verifico_residencia = true, registrado_por = auth.uid(), validado_por = auth.uid(), validado_en = now(),
         provisional_hasta = now() + make_interval(days => p_dias), confirmado_por = null, confirmado_en = null, actualizado_en = now()
   where miembro_id = p_miembro and rol = 'socio';
$function$;

CREATE OR REPLACE FUNCTION public.club_socio_sumar_rol(p_miembro uuid, p_verifico_residencia boolean, p_mayor_edad boolean, p_location text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol    public.user_role := public.get_my_role();
  v_loc    text;
  v_cfg    public.club_config%rowtype;
  v_tel    text;
  v_m      public.club_miembros%rowtype;
  v_r      public.club_miembro_roles%rowtype;
  v_otros  jsonb;
  v_sol    boolean;
  v_rehace boolean := false;
begin
  if v_rol is null or v_rol not in ('owner','manager','cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  perform public.club_exigir_local(p_location);                     -- manager: la caja tiene que ser de su local
  perform public.club_exigir_local_de((select m.location_id from public.club_miembros m where m.id = p_miembro));   -- y la ficha
  v_loc := public.club_local(p_location, true);
  select * into v_cfg from public.club_config where location_id = v_loc;
  if not found then raise exception 'Local no válido: elegí el local de la lista' using errcode = 'P0001'; end if;
  if coalesce(p_verifico_residencia, false) is not true then
    raise exception 'Falta «verifiqué residencia»: confirmá que es local antes de sumarlo como socio' using errcode = 'P0001';
  end if;
  if coalesce(p_mayor_edad, false) is not true then
    raise exception 'Falta «es mayor de 18»: preguntale y marcá la casilla (el Local Club es solo para mayores)' using errcode = 'P0001';
  end if;
  -- el mismo candado del teléfono que toman el alta en caja y la autoalta: una sola alta de socio por persona a la vez
  select c.telefono into v_tel from public.club_miembros_contacto c where c.miembro_id = p_miembro;
  if v_tel is not null then
    perform pg_advisory_xact_lock(hashtextextended('club_socio_tel:' || v_tel, 0));
  end if;
  select * into v_m from public.club_miembros where id = p_miembro for update;
  if not found or v_m.estado <> 'activo' then
    raise exception 'No se encontró la cuenta activa: buscala de nuevo' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(r.rol order by r.rol), '[]'::jsonb) into v_otros
    from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol <> 'socio' and r.estado = 'activo';
  if jsonb_array_length(v_otros) = 0 then
    raise exception 'No tiene otro rol activo en el Club: para un socio nuevo usá «Nuevo socio del Local Club»' using errcode = 'P0001';
  end if;
  select * into v_r from public.club_miembro_roles where miembro_id = p_miembro and rol = 'socio' for update;
  if found and v_r.estado <> 'baja' then
    raise exception 'Ya es socio (o tiene el alta pendiente): escaneá su QR de socio o validalo desde ahí' using errcode = 'P0001';
  end if;
  if found then
    -- rol de socio de baja (de gerencia o del propio socio): un alta en caja lo rehace, igual que club_socio_crear
    v_rehace := true;
    update public.club_miembro_roles set estado = 'activo', alta_por = 'caja', desde = now(), actualizado_en = now(),
           validado_por = null, validado_en = null, confirmado_por = null, confirmado_en = null, provisional_hasta = null
     where miembro_id = p_miembro and rol = 'socio';
  else
    insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por) values (p_miembro, 'socio', 'activo', 'caja');
  end if;
  v_sol := exists (select 1 from public.club_socio_solicitudes q where q.miembro_id = p_miembro and q.atendida_en is null);
  -- activo provisional + quién lo cargó + solicitud atendida (la misma función del alta y de la validación en caja)
  perform public.club_socio_provisional(p_miembro, v_cfg.socio_provisional_dias);
  perform public.club_socio_mayor_edad_registrar(p_miembro, p_mayor_edad, 'sumar_rol');
  -- CLAUDE-HALL-03: como el alta en caja, la versión del aviso que la caja le muestra
  update public.club_miembro_roles set aviso_version = v_cfg.aviso_privacidad_version, aviso_aceptado_en = now()
   where miembro_id = p_miembro and rol = 'socio';
  perform public.club_auditar('socio_sumar_rol', 'club_miembro_roles', p_miembro,
                              case when v_rehace then jsonb_build_object('estado', 'baja', 'baja_por', v_r.baja_por) end,
                              jsonb_build_object('verifico_residencia', true, 'provisional_dias', v_cfg.socio_provisional_dias,
                                                 'otros_roles', v_otros, 'solicitud_atendida', v_sol, 'rehace_baja', v_rehace,
                                                 'location', v_loc));
  return jsonb_build_object('miembro_id', p_miembro, 'estado', 'activo',
                            'provisional_hasta', now() + make_interval(days => v_cfg.socio_provisional_dias),
                            'solicitud_atendida', v_sol, 'portal_cambia', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_socio_tope_comida(p_miembro uuid, p_location text, p_ahora timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_dia    date := (p_ahora at time zone 'America/Costa_Rica')::date;
  v_comida text := public.club_comida(p_location, p_ahora);
  v_corte  text := to_char(coalesce((select c.turno_corte from public.club_config c where c.location_id = p_location), time '16:00'), 'HH24:MI');
  v_tope   int;
  v_n      int;
  v_vuelve text;
  v_regla  text;
begin
  select g.socio_visitas_por_comida into v_tope from public.club_config_global g;   -- tope ÚNICO del Club
  v_tope := coalesce(v_tope, 1);
  -- en TODOS los locales; cada visita, con el corte de SU local
  select count(*) into v_n from public.club_visitas_socio v
   where v.miembro_id = p_miembro and v.fecha = v_dia and v.estado_beneficio in ('aplica','pendiente_configuracion')
     and public.club_comida(v.location_id, v.registrada_en) = v_comida;
  v_vuelve := case v_comida when 'almuerzo' then 'Vuelve a tenerlo en la cena, desde las ' || v_corte || '.'
                            else 'Vuelve a tenerlo mañana en el almuerzo.' end;
  v_regla := case when v_tope = 1 then 'Una visita con beneficio en el almuerzo y una en la cena, en cualquier Satori.'
                  else 'Hasta ' || v_tope || ' visitas con beneficio en el almuerzo y ' || v_tope || ' en la cena, en cualquier Satori.' end;
  return jsonb_build_object(
    'libre', v_n < v_tope, 'comida', v_comida, 'usadas', v_n, 'tope', v_tope, 'corte', v_corte, 'vuelve', v_vuelve,
    'texto', case v_comida when 'almuerzo' then 'Ya usó su beneficio del almuerzo hoy: NO aplicar beneficio'
                           else 'Ya usó su beneficio de la cena hoy: NO aplicar beneficio' end,
    'avisos', jsonb_build_array(v_vuelve, v_regla || ' Si viene con otro socio, puede ir como su invitado (857).'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_socio_validar__nucleo(p_miembro uuid, p_verifico_residencia boolean, p_location text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol public.user_role := public.get_my_role();
  v_r   public.club_miembro_roles%rowtype;
  v_cfg public.club_config%rowtype;
begin
  if v_rol is null or v_rol not in ('owner','manager','cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if coalesce(p_verifico_residencia, false) is not true then
    raise exception 'Falta «verifiqué residencia»: confirmá que es local antes de validar' using errcode = 'P0001';
  end if;
  select * into v_r from public.club_miembro_roles where miembro_id = p_miembro and rol = 'socio' for update;
  if not found then raise exception 'No es socio: hacé el alta desde «Nuevo socio»' using errcode = 'P0001'; end if;
  if v_r.estado <> 'pendiente' then
    raise exception 'El socio no está pendiente: no hace falta validarlo' using errcode = 'P0001';
  end if;
  -- CLAUDE-HALL-01: si ya tuvo un alta provisional que nadie confirmó (venció y volvió a pendiente), la caja no la
  -- renueva otros 7 días: la valida un manager u owner DISTINTO de quien la cargó, y esa validación ya la confirma.
  if v_r.registrado_por is not null and v_r.confirmado_en is null then
    if v_rol not in ('owner','manager') or v_r.registrado_por = auth.uid() then
      raise exception 'Este socio ya tuvo un alta provisional que nadie confirmó: la valida un manager u owner distinto de quien la cargó'
        using errcode = 'P0001';
    end if;
    update public.club_miembro_roles
       set estado = 'activo', verifico_residencia = true, validado_por = auth.uid(), validado_en = now(), provisional_hasta = null,
           confirmado_por = auth.uid(), confirmado_en = now(), actualizado_en = now()
     where miembro_id = p_miembro and rol = 'socio';
    update public.club_socio_solicitudes set atendida_en = now(), atendida_por = auth.uid()
     where miembro_id = p_miembro and atendida_en is null;
    perform public.club_auditar('socio_validar', 'club_miembro_roles', p_miembro, jsonb_build_object('estado', 'pendiente'),
                                jsonb_build_object('estado', 'activo', 'confirmado', true, 'registrado_por', v_r.registrado_por));
    return jsonb_build_object('miembro_id', p_miembro, 'estado', 'activo', 'provisional_hasta', null);
  end if;
  select c.* into v_cfg from public.club_config c where c.location_id = public.club_local(p_location, true);   -- el local de la caja
  perform public.club_socio_provisional(p_miembro, v_cfg.socio_provisional_dias);
  perform public.club_auditar('socio_validar', 'club_miembro_roles', p_miembro, jsonb_build_object('estado', 'pendiente'),
                              jsonb_build_object('estado', 'activo', 'provisional', true));
  return jsonb_build_object('miembro_id', p_miembro, 'estado', 'activo', 'provisional_hasta', now() + make_interval(days => v_cfg.socio_provisional_dias));
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_socio_visita_base(p_miembro uuid, p_pos jsonb, p_op uuid, p_location text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol   public.user_role := public.get_my_role();
  v_m     public.club_miembros%rowtype;
  v_r     public.club_miembro_roles%rowtype;
  v_cfg   public.club_config%rowtype;
  v_prev  public.club_visitas_socio%rowtype;
  v_pos   jsonb;
  v_clave text;
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;
  v_promo public.club_promociones%rowtype;
  v_cort  jsonb := '[]'::jsonb;
  v_est   text;
  v_pct   numeric := 0;
  v_avis  jsonb := '[]'::jsonb;
  v_texto text;
  v_n     int;
  v_id    uuid;
  v_prem  public.club_premios%rowtype;
  v_extra jsonb;
  v_loc   text;
  v_tope  int;
  v_tc    jsonb;   -- 181: tope por comida
  r       jsonb;
begin
  if v_rol is null or v_rol not in ('owner','manager','cajero') then raise exception 'Sin permiso' using errcode = '42501'; end if;
  if p_op is null then raise exception 'Falta el id de la operación: cerrá la cuenta en pantalla y escaneá de nuevo' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('club_op:' || p_op::text, 0));
  select * into v_prev from public.club_visitas_socio where client_op_id = p_op;
  if found then
    if v_prev.miembro_id <> p_miembro then
      raise exception 'Esta operación ya se usó para otro registro: cerrá la cuenta en pantalla y escaneá de nuevo' using errcode = 'P0001';
    end if;
    return v_prev.aplicar || jsonb_build_object('repetida', true);
  end if;

  select * into v_m from public.club_miembros where id = p_miembro;
  if not found then raise exception 'No se encontró al socio: escaneá su QR de nuevo' using errcode = 'P0001'; end if;
  v_loc := public.club_local(p_location, true);   -- Club compartido: el local de la CAJA, encendido (el del socio puede estar apagado)
  perform pg_advisory_xact_lock(hashtextextended('club_socio_visita:' || p_miembro::text, 0));
  select * into v_r from public.club_miembro_roles where miembro_id = p_miembro and rol = 'socio';
  if not found or v_m.estado <> 'activo' or v_r.estado = 'baja' then
    raise exception 'No es socio activo: seguí con la cuenta normal, sin beneficio' using errcode = 'P0001';
  end if;
  if v_r.estado = 'pendiente' then
    raise exception 'Socio pendiente: validalo primero (botón «Validar socio») y después registrá la visita' using errcode = 'P0001';
  end if;
  select * into v_cfg from public.club_config where location_id = v_loc;

  if p_pos is null or p_pos = '{}'::jsonb or jsonb_typeof(p_pos) = 'null' then
    raise exception 'Falta el pedido: elegí el pedido de la lista' using errcode = 'P0001';
  end if;
  v_pos := public.club_pos_ref(p_pos, v_loc);
  v_clave := coalesce(v_pos->>'visita', public.club_visita_canonica(v_loc, v_pos, null));

  -- (09-nov, B5) MISMO pedido, el mismo día: SIEMPRE la visita que ya está (misma cortesía, sin re-sorteo y sin otra
  -- visita), con cualquier tope. Antes solo pasaba al llegar al tope: con un tope de 2 o más, un segundo escaneo del
  -- mismo pedido registraba otra visita y volvía a sortear.
  select * into v_prev from public.club_visitas_socio
   where miembro_id = p_miembro and fecha = v_hoy and location_id = v_loc and visita_clave is not distinct from v_clave
   order by registrada_en desc limit 1;
  if v_prev.id is not null then
    return v_prev.aplicar || jsonb_build_object('repetida', true,
      'avisos', coalesce(v_prev.aplicar->'avisos', '[]'::jsonb) || to_jsonb('Ya registró su visita de hoy en este pedido: es la misma de antes (la cortesía no se vuelve a sortear).'::text));
  end if;
  -- 181 (firma del dueño 16-nov 13:36, opción B): el tope es por COMIDA, no por día. Cuentan SOLO las visitas CON
  -- beneficio (B5) del mismo día CR y de la misma comida (almuerzo antes de club_config.turno_corte del local de cada
  -- visita, cena desde el corte), en cualquier Satori. Con el tope cumplido → «ya_uso_hoy», NO aplicar beneficio (no se
  -- registra nada), y la caja lee qué comida ya usó y cuándo lo vuelve a tener.
  v_tc := public.club_socio_tope_comida(p_miembro, v_loc, now());
  if not coalesce((v_tc->>'libre')::boolean, false) then
    return jsonb_build_object('visita_id', null, 'socio', public.club_nombre_limpio(v_m.nombre), 'estado', 'ya_uso_hoy',
      'porcentaje', 0, 'cortesias', '[]'::jsonb, 'texto', v_tc->>'texto', 'avisos', v_tc->'avisos',
      'articulo_lc', v_cfg.lc_articulo_codigo, 'repetida', false, 'promo', null,
      'comida', v_tc->>'comida', 'vuelve', v_tc->>'vuelve');
  end if;

  -- Regla fija: pagada con créditos → sin descuento ni cortesía.
  if v_clave is not null and exists (select 1 from public.club_movimientos mv where mv.tipo = 'canje' and mv.location_id = v_loc and mv.visita_clave = v_clave) then
    v_est := 'paga_con_creditos';
  -- Grok 91: ya hay `socios_por_factura` socio(s) con beneficio en esta factura → este va como invitado (857).
  elsif v_clave is not null and (select count(*) from public.club_visitas_socio x
                                   where x.location_id = v_loc and x.visita_clave = v_clave and x.miembro_id <> p_miembro
                                     and x.estado_beneficio in ('aplica','pendiente_configuracion')) >= v_cfg.socios_por_factura then
    v_est := 'como_invitado';
  else
    select p.* into v_promo from public.club_promociones_vigentes(v_loc, now(), array['socio']) p limit 1;
    if v_promo.id is null then
      v_est := 'sin_promocion';
    else
      v_est := 'aplica';
      v_pct := v_promo.porcentaje;
      if v_promo.cortesias > 0 and v_cfg.cortesias_por_visita > 0 then
        select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'codigo', c.codigo_producto, 'nombre', c.nombre, 'motivo', 'promo')), '[]'::jsonb)
          into v_cort
          from (select * from public.club_cortesias c where c.location_id = v_loc and c.activa
                 order by random() limit least(v_promo.cortesias, v_cfg.cortesias_por_visita)) c;
        if jsonb_array_length(v_cort) = 0 then
          v_est := 'pendiente_configuracion';
          v_avis := v_avis || to_jsonb('Cortesía: pendiente de configuración (no hay artículos de «CORTESÍA CLUB» activos). Aplicá solo el descuento.'::text);
        end if;
      end if;
    end if;
  end if;

  -- A4.3: premio por referir disponible → una cortesía extra sorteada (no en una visita pagada con créditos ni sin promo).
  if v_est in ('aplica','pendiente_configuracion') then
    select * into v_prem from public.club_premios p
     where p.beneficiario = p_miembro and p.estado = 'disponible' and p.vence_en > now()
     order by p.vence_en limit 1 for update;
    if v_prem.id is not null then
      select jsonb_build_object('id', c.id, 'codigo', c.codigo_producto, 'nombre', c.nombre, 'motivo', 'premio_referido') into v_extra
        from public.club_cortesias c
       where c.location_id = v_loc and c.activa
         and not exists (select 1 from jsonb_array_elements(v_cort) y where y->>'id' = c.id::text)
       order by random() limit 1;
      if v_extra is null then   -- todas ya salieron en el sorteo de la promo: puede repetirse el producto
        select jsonb_build_object('id', c.id, 'codigo', c.codigo_producto, 'nombre', c.nombre, 'motivo', 'premio_referido') into v_extra
          from public.club_cortesias c where c.location_id = v_loc and c.activa order by random() limit 1;
      end if;
      if v_extra is null then
        v_avis := v_avis || to_jsonb('Tiene un premio por referir guardado: pendiente de configuración (no hay cortesías activas). Queda para la próxima.'::text);
        v_prem.id := null;
      else
        v_cort := v_cort || v_extra;
        if v_est = 'pendiente_configuracion' then v_est := 'aplica'; end if;
      end if;
    end if;
  end if;

  -- Antiautocanje (al revés): si este socio ya usó un cupón propio en este pedido, se avisa (A5: CUPON_AUTOREFERIDO).
  if v_clave is not null and exists (select 1 from public.club_movimientos mv where mv.tipo = 'tarjeta' and mv.miembro_id = p_miembro and mv.location_id = v_loc and mv.visita_clave = v_clave) then
    v_avis := v_avis || to_jsonb('Este socio ya registró un cupón propio en este pedido: queda para revisión.'::text);
  end if;

  v_texto := case v_est
    when 'paga_con_creditos' then 'Paga con créditos: NO aplicar descuento ni cortesía'
    when 'como_invitado' then 'Ya hay un socio con beneficio en esta factura: este socio va como invitado (marcá el ' || v_cfg.lc_invitado_codigo || '). El % se aplica una sola vez.'
    when 'sin_promocion' then case when exists (select 1 from public.club_promociones p where p.location_id = v_loc and p.estado = 'borrador' and 'socio' = any(p.para))
                                   then 'Promoción del Local Club en borrador (pendiente de configuración): NO aplicar beneficio'
                                   else 'Sin promoción vigente para socios ahora: NO aplicar beneficio' end
    else concat_ws(' + ',
           case when v_pct > 0 then trim(to_char(v_pct, 'FM990.##'), '.') || ' % LC' end,
           (select string_agg(case when x->>'motivo' = 'premio_referido' then '1 cortesía de premio: ' else '1 cortesía: ' end || (x->>'nombre'), ' + ')
              from jsonb_array_elements(v_cort) x))
    end;
  if v_est in ('aplica','pendiente_configuracion') then
    v_avis := v_avis || to_jsonb(format('Acompañantes: el artículo %s (INVITADO) por cada uno.', v_cfg.lc_invitado_codigo));
    v_avis := v_avis || to_jsonb(format('Marcá el artículo %s (LOCAL CLUB) en la factura%s.', v_cfg.lc_articulo_codigo,
      case when jsonb_array_length(v_cort) > 0 then ' y la cortesía con su artículo de «CORTESÍA CLUB»' else '' end));
  end if;

  v_id := gen_random_uuid();
  r := jsonb_build_object('visita_id', v_id, 'socio', public.club_nombre_limpio(v_m.nombre), 'estado', v_est,
                          'porcentaje', v_pct, 'cortesias', v_cort, 'texto', coalesce(nullif(v_texto, ''), 'Sin beneficio'),
                          'avisos', v_avis, 'articulo_lc', v_cfg.lc_articulo_codigo, 'repetida', false,
                          'promo', case when v_promo.id is not null then v_promo.nombre end);
  insert into public.club_visitas_socio (id, location_id, miembro_id, fecha, registrado_por, client_op_id, pos_ref, visita_clave,
                                         promo_id, porcentaje, cortesias, estado_beneficio, aplicar)
  values (v_id, v_loc, p_miembro, v_hoy, auth.uid(), p_op, v_pos, v_clave, v_promo.id, v_pct, v_cort, v_est, r);
  insert into public.club_pase_eventos (miembro_id, motivo) values (p_miembro, 'cortesia');
  if v_prem.id is not null then
    update public.club_premios set estado = 'usado', usado_en = now(), visita_id = v_id where id = v_prem.id;
  end if;
  return r;
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_socios_mantenimiento()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_venc int; v_purg int := 0; r record;
begin
  with v as (
    update public.club_miembro_roles set estado = 'pendiente', actualizado_en = now()
     where rol = 'socio' and estado = 'activo' and provisional_hasta is not null and provisional_hasta < now()
    returning miembro_id)
  select count(*) into v_venc from v;
  -- CLAUDE-HALL-03: purga de autoaltas sin validar.
  --   · sin otro rol ACTIVO (anfitrión): se borran el contacto, el pase, la solicitud y el rol de socio, y el nombre;
  --     la fila del miembro queda en baja (la referencian la auditoría y los eventos; los movimientos, si los hubiera).
  --   · con otro rol activo: solo los datos del Local Club (rol de socio y solicitudes); el contacto sigue, porque es
  --     del anfitrión.
  for r in select x.miembro_id,
                  exists (select 1 from public.club_miembro_roles y where y.miembro_id = x.miembro_id and y.rol <> 'socio' and y.estado = 'activo') otro_rol
             from public.club_miembro_roles x
             join public.club_miembros m on m.id = x.miembro_id
             join public.club_config c on c.location_id = m.location_id
            where x.rol = 'socio' and x.estado = 'pendiente' and x.alta_por = 'autoalta' and x.validado_en is null
              and x.desde < now() - make_interval(days => c.socio_autoalta_purga_dias) loop
    delete from public.club_socio_solicitudes where miembro_id = r.miembro_id;
    delete from public.club_miembro_roles where miembro_id = r.miembro_id and rol = 'socio';
    if not r.otro_rol then
      delete from public.club_miembros_contacto where miembro_id = r.miembro_id;
      delete from public.club_pases where miembro_id = r.miembro_id;
      update public.club_miembros set estado = 'baja', nombre = 'Purgado (autoalta sin validar)', updated_at = now() where id = r.miembro_id;
    end if;
    v_purg := v_purg + 1;
  end loop;
  return jsonb_build_object('provisionales_vencidas', v_venc, 'autoaltas_purgadas', v_purg,
                            'contactos_ofertas_borrados', public.club_contactos_ofertas_purgar(),   -- (08-nov noche)
                            'premios', case when exists (select 1 from public.club_config c where c.club_activo) then public.club_premios_generar(null) else 0 end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.pos_descuentos_cruce(p_location text, p_desde date, p_hasta date, p_turno text DEFAULT NULL::text)
 RETURNS TABLE(ticket_id uuid, numero_factura text, jornada date, hora timestamp with time zone, turno text, area text, mesa text, total_crc numeric, descuento_crc numeric, pct numeric, banda text, tipo_probable text, registrado boolean, registro text, registro_id uuid, registro_exacto boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_rol   text := public.get_my_role()::text;
  v_corte time;
  v_ini   timestamptz;
  v_fin   timestamptz;
begin
  if v_rol is null or v_rol not in ('owner', 'manager', 'cajero', 'contador') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_location is null or not exists (select 1 from public.locations l where l.id = p_location) then
    raise exception 'Local no válido' using errcode = '22023';
  end if;
  if not public.club_puede_ver_local(p_location) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 62 then
    raise exception 'Rango no válido (hasta 62 días)' using errcode = '22023';
  end if;
  if v_rol = 'cajero' and p_desde < public._pos_jornada(now()) - 1 then
    raise exception 'La caja ve solo hoy y ayer' using errcode = '42501';
  end if;
  if p_turno is not null and p_turno not in ('manana', 'noche') then
    raise exception 'Turno no válido' using errcode = '22023';
  end if;
  select c.turno_corte into v_corte from public.club_config c where c.location_id = p_location;
  v_corte := coalesce(v_corte, time '16:00');
  v_ini := (p_desde::timestamp + interval '5 hours') at time zone 'America/Costa_Rica';
  v_fin := ((p_hasta + 1)::timestamp + interval '5 hours') at time zone 'America/Costa_Rica';

  return query
  with tk as (
    select t.id, t.numero_factura nf, public._pos_jornada(t.fecha_registra) j, t.fecha_registra fr,
           case when ((t.fecha_registra at time zone 'America/Costa_Rica')::time >= time '05:00'
                      and (t.fecha_registra at time zone 'America/Costa_Rica')::time < v_corte) then 'manana' else 'noche' end tu,
           public._pos_area_norm(coalesce(t.area_factura, t.area)) ar,
           public._pos_mesa_norm(coalesce(t.mesa_factura, t.mesa)) me,
           t.total_crc tot, t.descuento_crc d,
           public._pos_descuento_pct(t.total_crc, t.servicio_crc, t.iva_crc, t.descuento_crc) p
      from public.pos_ndf_tickets t
     where t.local = p_location and t.estado in ('C', 'R') and t.descuento_crc > 0
       and t.fecha_registra >= v_ini and t.fecha_registra < v_fin
  ),
  tb as (
    select tk.*, public._pos_descuento_banda(tk.p) b from tk where p_turno is null or tk.tu = p_turno
  ),
  reg as (
    select 'club_tarjeta'::text k, '10'::text rb, m.id, m.pos_ref pr, m.factura_pos fp, null::uuid tid, null::uuid[] pids,
           public._pos_jornada(coalesce((m.pos_ref->>'hora')::timestamptz, m.fecha_visita)) j
      from public.club_movimientos m
     where m.location_id = p_location and m.tipo = 'tarjeta'
       and m.fecha_visita >= v_ini - interval '1 day' and m.fecha_visita < v_fin + interval '1 day'
    union all
    select 'club_socio', case when public._pos_descuento_banda(v.porcentaje) = '10' then '10' else '15' end, v.id, v.pos_ref, null, null, null,
           public._pos_jornada(coalesce((v.pos_ref->>'hora')::timestamptz, v.registrada_en))
      from public.club_visitas_socio v
     where v.location_id = p_location and v.fecha between p_desde - 1 and p_hasta + 1
    union all
    select case u.tipo when 'empleado' then 'empleado' else 'club_anotado' end, case u.tipo when 'empleado' then '30' end,
           u.id, u.pos_ref, null, u.ticket_id,
           case when u.ticket_id is null and u.pos_pedido is not null
                then public._pos_descuento_facturas_del_pedido(u.location_id, u.pos_pedido, u.pos_abierto_en) end, u.jornada
      from public.pos_descuento_usos u
     where u.location_id = p_location and u.jornada between p_desde - 1 and p_hasta + 1
  ),
  regx as materialized (
    select r.k, r.rb, r.id, r.j,
           public._pos_area_norm(r.pr->>'area') ar, public._pos_mesa_norm(r.pr->>'mesa') me,
           case when r.tid is not null then array[r.tid]
                else coalesce(r.pids, '{}'::uuid[])   -- (ronda 3) el pedido escaneado cruza con su factura también en «R»
                     || case when r.pr is not null or r.fp is not null then public.club_cruce_facturas(p_location, r.pr, r.fp)
                             else '{}'::uuid[] end end ids
      from reg r
  )
  select tb.id, tb.nf, tb.j, tb.fr, tb.tu, tb.ar, tb.me, tb.tot, tb.d, tb.p, tb.b,
         case tb.b when '10' then 'Tarjeta de referente' when '15' then 'Local Club' when '30' then 'Empleado' else 'Otro' end,
         x.id is not null, x.k, x.id, x.exacto
    from tb
    left join lateral (
      select rx.k, rx.id, tb.id = any (rx.ids) exacto
        from regx rx
       where (tb.b = 'otro' or rx.rb = tb.b or (rx.rb is null and tb.b in ('10', '15')))
         and (tb.id = any (rx.ids)
              or (rx.k <> 'empleado' and tb.me is not null and rx.me = tb.me and rx.j = tb.j
                  and (tb.ar is null or rx.ar is null or rx.ar = tb.ar)))
       order by (tb.id = any (rx.ids)) desc, rx.k, rx.id
       limit 1
    ) x on true
   order by tb.fr, tb.nf;
end;
$function$;

drop index public.club_visitas_socio_ticket_uk;
drop function public.club_socio_asignar_factura(text, uuid, uuid, uuid);
drop function public.club_socio_buscar_caja(text, text);
drop function public._pos_descuentos_cruce_nucleo(text, date, date, text);
drop function public._club_socio_activar_uso(uuid, text, timestamptz, text);
alter table public.club_miembro_roles drop column activado_uso_en;   -- el dato queda en club_auditoria (socio_activado_uso)
alter table public.club_config_global drop column control_articulos_hasta;
comment on column public.club_config.lc_articulo_codigo is null;
comment on column public.club_config.lc_invitado_codigo is null;
comment on column public.club_config.promo_articulo_codigo is null;
comment on column public.club_config.socio_autoalta_purga_dias is null;
comment on column public.club_config.socio_provisional_dias is null;
alter table public.club_config alter column aviso_privacidad_version set default 'v1.4';
update public.club_config set aviso_privacidad_version = 'v1.4' where aviso_privacidad_version = 'v1.5';
commit;
