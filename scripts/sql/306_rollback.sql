-- 306 · Vuelta atrás: vuelven los cuerpos anteriores (validación del alta, provisional de 7 días, purga a 30 días y control por
-- artículo). OJO: vuelve la purga, así que un alta pendiente de más de 30 días se borra en la próxima corrida de las 03:15 CR.
-- Lo que NO se deshace, a propósito: las altas activadas (quedan activas y sin plazo), las visitas asignadas desde el aviso, las
-- excepciones cerradas y las filas de auditoría. El aviso vuelve a v1.4 (la fila v1.5 queda: la tabla es de solo inserción) y
-- club-web tiene que volver a v1.4 en el mismo momento (sin la 306 no hay plazo: la web v1.5 no podría anotar a nadie). Con la 306 en el ledger de prod, va como migración nueva (regla 10).
begin;
do $guarda306r$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.club_cupon_contacto(text,jsonb)', 'af0f3113fd059bf03029b6c899d6ec4d'),
      ('public.club_cupon_crear(text,jsonb)', '623301c4f5507b02b64b1199b17711a7'),
      ('public.club_excepciones__nucleo(date,date,text,text)', 'f9b2a67b83f780462f8f43ff932f94aa'),
      ('public.club_premios_generar(text)', 'd7d8b822dab3d8e172db7b4f6b33bbff'),
      ('public.club_primeros90_alta(uuid)', '1f7f7fb7035e23fae2ad735739a948d4'),
      ('public.club_primeros90_visitas(uuid,date,integer,date)', '2f8c0f7d0c517fe4d11370829c0d0edb'),
      ('public.club_referente_autoalta_negocio(text,jsonb)', '40837a7b5c9a541b7501a9c872051865'),
      ('public.club_reto_visita_con_factura(text,jsonb)', '8a622487b74f03d05f9feedaf3ef25fb'),
      ('public.club_socio_alta_caja__nucleo(text,text,text,boolean,text)', '603d4cbe07fd6e100c9277ad29942854'),
      ('public.club_socio_autoalta(jsonb)', '1e848a3cd30cf08f2e472e8256f0e477'),
      ('public.club_socio_provisional(uuid,integer)', 'c4b40cd0fd9899a6707b164bb44b33ec'),
      ('public.club_socio_sumar_rol(uuid,boolean,boolean,text)', '94a2f7cd7bb76e36a3d0111d0b4f6140'),
      ('public.club_socio_tope_comida(uuid,text,timestamp with time zone)', '9f22da0dcbba2f083b8dd0fbecf4a055'),
      ('public.club_socio_validar__nucleo(uuid,boolean,text)', '181eb5a138dc9256fd490d549cb6b4b9'),
      ('public.club_socio_visita_base(uuid,jsonb,uuid,text)', 'b512301b2703796ef737d1916c33964e'),
      ('public.club_socios_mantenimiento()', '750aa752de5a305f32a09e16df8468de'),
      ('public.pos_descuentos_cruce(text,date,date,text)', 'a7e47b6500566f344bcf821d3013f9be'),
      ('public._club_socio_activar_uso(uuid,text,timestamp with time zone,text)', '91073920bffb30719528f3fd5c98cf0a'),
      ('public._pos_descuentos_cruce_nucleo(text,date,date,text)', '17183ac13a3966a2c974aea40d1ed061'),
      ('public.club_socio_buscar_caja(text,text)', 'e98c8258ff982d970801e49dc8cb9624'),
      ('public.club_socio_asignar_factura(text,uuid,uuid,uuid)', 'b3f01c80a53b408bd532f4ae08a3ee98'),
      ('public._club_aviso_que_vale(text,text)', 'cb993f94b4e14e798182410077514a42')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '306 rollback: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda306r$;

CREATE OR REPLACE FUNCTION public.club_cupon_contacto(p_codigo text, p_contacto jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_cod    text := upper(btrim(coalesce(p_codigo, '')));
  v_c      public.club_cupones%rowtype;
  v_nombre text;
  v_wa     text;
  v_email  text;
  v_aviso  text;
  v_tok    text;
begin
  if not public.club_web_ok() then   -- CLUB-AUD-06: solo por club-web
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  if v_cod !~ '^[A-HJ-NP-Z2-9]{10}$' or p_contacto is null or jsonb_typeof(p_contacto) <> 'object' then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  if coalesce(jsonb_typeof(p_contacto->'optin'), '') <> 'boolean' or not (p_contacto->>'optin')::boolean then
    raise exception 'Falta el consentimiento' using errcode = 'P0001';
  end if;
  select * into v_c from public.club_cupones c where c.codigo = v_cod for update;
  if not found or v_c.estado <> 'vigente' or v_c.vence_en <= now() then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  -- LC-PRIV (Grok 63): el aviso de privacidad vigente del local del cupón, versión exacta (club-web la manda)
  select c.aviso_privacidad_version into v_aviso from public.club_config c where c.location_id = v_c.location_id;
  if v_aviso is null or coalesce(p_contacto->>'acepto', '') <> v_aviso then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.club_cupones_contactos k where k.cupon_id = v_c.id) then
    return jsonb_build_object('ok', true);   -- ya cargado: no se pisa ni se informa nada más (la llave no se repite)
  end if;
  v_nombre := nullif(btrim(regexp_replace(coalesce(p_contacto->>'nombre', ''), '[[:cntrl:]]', '', 'g')), '');
  if v_nombre is not null and length(v_nombre) > 80 then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  begin
    v_wa := public.club_norm_telefono(p_contacto->>'whatsapp');
  exception when others then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end;
  v_email := nullif(lower(btrim(coalesce(p_contacto->>'email', ''))), '');
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  if v_wa is null and v_email is null then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  insert into public.club_cupones_contactos (cupon_id, nombre, whatsapp, email, optin, aviso_version, aviso_aceptado_en)
  values (v_c.id, v_nombre, v_wa, v_email, true, v_aviso, now())
  on conflict (cupon_id) do nothing
  returning baja_token into v_tok;
  return jsonb_build_object('ok', true) || case when v_tok is null then '{}'::jsonb else jsonb_build_object('baja', v_tok) end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_cupon_crear(p_codigo_referente text, p_contacto jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(codigo text, vence_en timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_cod     text := upper(btrim(coalesce(p_codigo_referente, '')));
  v_ref     public.club_miembros%rowtype;
  v_cfg     public.club_config%rowtype;
  v_hoy     timestamptz;
  v_usados  int;
  v_nombre  text;
  v_wa      text;
  v_email   text;
  v_optin   boolean := false;
  v_cupon   public.club_cupones%rowtype;
  i int;
begin
  if not public.club_web_ok() then   -- CLUB-AUD-06: solo por club-web
    raise exception 'Código no válido' using errcode = 'P0001';
  end if;
  -- Código del referente: formato y existencia con el MISMO error (no se distingue).
  if v_cod !~ '^[A-HJ-NP-Z2-9]{8}$' then
    raise exception 'Código no válido' using errcode = 'P0001';
  end if;
  select * into v_ref from public.club_miembros m
   where m.codigo = v_cod and m.estado = 'activo' and m.tipo in ('referente','concierge_pm','equipo');
  if not found then
    raise exception 'Código no válido' using errcode = 'P0001';
  end if;

  perform public.club_local(v_ref.location_id, true);   -- LC-ML: Club activo en el local del anfitrión
  select * into v_cfg from public.club_config where location_id = v_ref.location_id;
  if not found then
    raise exception 'Código no válido' using errcode = 'P0001';
  end if;

  -- CLUB-AUD-06: tope global por local y por minuto (red de seguridad aunque se filtre la clave).
  perform pg_advisory_xact_lock(hashtextextended('club_cupon_local:' || v_ref.location_id, 0));
  if (select count(*) from public.club_cupones c
       where c.location_id = v_ref.location_id and c.creado_en >= now() - interval '1 minute') >= v_cfg.cupones_max_minuto_local then
    raise exception 'Demasiados cupones en este momento' using errcode = 'P0001';
  end if;
  -- Tope por referente por día (día de Costa Rica). Lock por referente contra carreras.
  perform pg_advisory_xact_lock(hashtextextended('club_cupon:' || v_ref.id::text, 0));
  v_hoy := date_trunc('day', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica';
  select count(*) into v_usados from public.club_cupones c
   where c.referente_id = v_ref.id and c.creado_en >= v_hoy;
  if v_usados >= v_cfg.cupones_max_dia_referente then
    raise exception 'No se pueden generar más cupones hoy' using errcode = 'P0001';
  end if;

  -- Contacto opt-in: cada campo validado y recortado. Nunca se consulta si ya existe.
  if p_contacto is not null then
    if jsonb_typeof(p_contacto) <> 'object' then
      raise exception 'Datos de contacto no válidos' using errcode = 'P0001';
    end if;
    v_nombre := nullif(btrim(regexp_replace(coalesce(p_contacto->>'nombre', ''), '[[:cntrl:]]', '', 'g')), '');
    if v_nombre is not null and length(v_nombre) > 80 then
      raise exception 'Datos de contacto no válidos' using errcode = 'P0001';
    end if;
    v_wa := nullif(regexp_replace(coalesce(p_contacto->>'whatsapp', ''), '[\s\-().]', '', 'g'), '');
    if v_wa is not null then
      if v_wa ~ '^[0-9]{8}$' then v_wa := '+506' || v_wa;          -- CR sin prefijo
      elsif v_wa ~ '^[1-9][0-9]{7,14}$' then v_wa := '+' || v_wa;   -- sin '+'
      end if;
      if v_wa !~ '^\+[1-9][0-9]{6,14}$' then
        raise exception 'Datos de contacto no válidos' using errcode = 'P0001';
      end if;
    end if;
    v_email := nullif(lower(btrim(coalesce(p_contacto->>'email', ''))), '');
    if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
      raise exception 'Datos de contacto no válidos' using errcode = 'P0001';
    end if;
    if p_contacto ? 'optin' then
      if jsonb_typeof(p_contacto->'optin') <> 'boolean' then
        raise exception 'Datos de contacto no válidos' using errcode = 'P0001';
      end if;
      v_optin := (p_contacto->>'optin')::boolean;
    end if;
    -- LC-PRIV (Grok 63): quien deja contacto acepta el aviso vigente del local (la versión exacta)
    if (v_wa is not null or v_email is not null)
       and coalesce(p_contacto->>'acepto', '') is distinct from v_cfg.aviso_privacidad_version then
      raise exception 'Datos de contacto no válidos' using errcode = 'P0001';
    end if;
  end if;

  -- Inserción con reintento si choca el código (muy improbable).
  for i in 1 .. 5 loop
    begin
      insert into public.club_cupones (location_id, referente_id, vence_en)
      values (v_ref.location_id, v_ref.id, now() + make_interval(days => v_cfg.cupon_dias))
      returning * into v_cupon;
      exit;
    exception when unique_violation then
      if i = 5 then raise exception 'No se pudo generar el cupón' using errcode = 'P0001'; end if;
    end;
  end loop;

  if v_wa is not null or v_email is not null then
    insert into public.club_cupones_contactos (cupon_id, nombre, whatsapp, email, optin, aviso_version, aviso_aceptado_en)
    values (v_cupon.id, v_nombre, v_wa, v_email, v_optin, v_cfg.aviso_privacidad_version, now());
  end if;

  codigo := v_cupon.codigo;
  vence_en := v_cupon.vence_en;
  return next;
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

CREATE OR REPLACE FUNCTION public.club_referente_autoalta_negocio(p_token text, p_datos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_neg   public.club_negocios%rowtype;
  v_cfg   public.club_config%rowtype;
  v_loc   text;
  v_d     jsonb;
  v_hoy   int;
  v_id    uuid;
  v_tok   text;
  v_ex    public.club_miembros%rowtype;
  v_res   text;
begin
  if not public.club_web_ok() then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  select n.* into v_neg from public.club_negocios_contacto k join public.club_negocios n on n.id = k.negocio_id
   where k.token_inscripcion = lower(btrim(coalesce(p_token, ''))) and k.token_inscripcion is not null;
  if v_neg.id is null or not v_neg.activo then
    raise exception 'Enlace no válido' using errcode = 'P0001';
  end if;
  v_loc := public.club_local(v_neg.location_id, true);
  select * into v_cfg from public.club_config where location_id = v_loc;
  -- la página pública no explica el motivo (como la autoalta de socios): cualquier dato malo es «Datos no válidos»
  begin
    v_d := public._club_referente_validar(p_datos,
             p_datos is not null and jsonb_typeof(p_datos) = 'object' and coalesce(p_datos->>'acepto', '') = v_cfg.aviso_privacidad_version);
  exception when sqlstate 'P0001' then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end;

  perform pg_advisory_xact_lock(hashtextextended('club_referente_autoalta_negocio:' || v_neg.id::text, 0));
  v_hoy := (select count(*) from public.club_miembros m
             where m.negocio_id = v_neg.id and m.origen = 'link_negocio'
               and m.created_at >= date_trunc('day', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica')
         + (select count(*) from public.club_negocio_link_intentos i
             where i.negocio_id = v_neg.id
               and i.en >= date_trunc('day', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica');
  if v_hoy >= 50 then
    raise exception 'Demasiadas altas hoy' using errcode = 'P0001';
  end if;

  -- mismo candado por teléfono que la autoalta de socios (159): dos altas simultáneas del mismo número no duplican
  perform pg_advisory_xact_lock(hashtextextended('club_socio_tel:' || (v_d->>'telefono'), 0));
  v_id := public.club_miembro_por_telefono(v_d->>'telefono');
  if v_id is not null then
    -- El número ya está en el Club: la página responde igual siempre (sin link; no revela si existía). Ronda 2 (el dueño):
    -- un REFERENTE con el nombre que coincide se reasigna a este negocio (créditos e historia intactos, se puede deshacer);
    -- el resto solo queda registrado para gerencia (un socio: «pendiente de doble rol», otra etapa).
    select * into v_ex from public.club_miembros m where m.id = v_id for update;
    v_res := case
      when v_ex.tipo = 'socio' then 'socio_pendiente_doble_rol'
      when v_ex.tipo <> 'referente' then 'otro_tipo'
      when v_ex.estado <> 'activo' then 'inactivo'
      when v_ex.negocio_id is not distinct from v_neg.id then 'ya_era_de_este_negocio'
      when v_ex.location_id is distinct from v_loc then 'otro_local'
      when public._club_nombres_coinciden(v_d->>'nombre', v_ex.nombre) then 'reasignado'
      else 'nombre_no_coincide' end;
    insert into public.club_negocio_link_intentos (negocio_id, miembro_id, resultado, negocio_anterior)
    values (v_neg.id, v_id, v_res, case when v_res = 'reasignado' then v_ex.negocio_id end);
    if v_res = 'reasignado' then
      update public.club_miembros set negocio_id = v_neg.id, updated_at = now() where id = v_id;
      perform public.club_auditar('negocio_reasignado_link', 'club_miembros', v_id,
                                  jsonb_build_object('negocio_id', v_ex.negocio_id), jsonb_build_object('negocio_id', v_neg.id));
    end if;
    return jsonb_build_object('ok', true);
  end if;

  v_id := public._club_referente_crear(v_loc, v_neg.id, v_d, v_cfg.aviso_privacidad_version, 'link_negocio');
  select token_portal into v_tok from public.club_miembros where id = v_id;
  return jsonb_build_object('ok', true, 'portal', public.club_url() || '/p/' || v_tok);
end;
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

CREATE OR REPLACE FUNCTION public.club_socio_autoalta(p_datos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_loc  text;
  v_cfg  public.club_config%rowtype;
  v_nom  text := btrim(coalesce(p_datos->>'nombre', ''));
  v_tel  text;
  v_ref  uuid;
  v_id   uuid;
  v_tok  text;
  v_hoy  int;
  v_cdia int;   -- 159
  v_cmes int;   -- 159
begin
  if not public.club_web_ok() then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  -- LC-ML: el local lo manda club-web (`local`); sin él, el único local con el Club activo
  v_loc := public.club_local(nullif(btrim(coalesce(p_datos->>'local', '')), ''), true);
  select * into v_cfg from public.club_config where location_id = v_loc;
  if jsonb_typeof(p_datos) <> 'object' or length(v_nom) not between 2 and 80
     or coalesce(p_datos->>'acepto', '') <> v_cfg.aviso_privacidad_version then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  -- 159 (D6 A): mayor de 18 obligatorio (booleano true, no un texto)
  if (p_datos->'mayor_edad') is distinct from 'true'::jsonb then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  -- 159 (D6 A): cumpleaños opcional; si viene algo, día y mes enteros válidos (29-feb sí) y el permiso en true
  if p_datos ? 'cumple_dia' or p_datos ? 'cumple_mes' or p_datos ? 'cumple_permiso' then
    if jsonb_typeof(p_datos->'cumple_dia') is distinct from 'number' or jsonb_typeof(p_datos->'cumple_mes') is distinct from 'number'
       or (p_datos->'cumple_permiso') is distinct from 'true'::jsonb
       or (p_datos->>'cumple_dia') !~ '^[0-9]{1,2}$' or (p_datos->>'cumple_mes') !~ '^[0-9]{1,2}$' then
      raise exception 'Datos no válidos' using errcode = 'P0001';
    end if;
    v_cdia := (p_datos->>'cumple_dia')::int;
    v_cmes := (p_datos->>'cumple_mes')::int;
    if v_cmes not between 1 and 12
       or v_cdia not between 1 and (case when v_cmes = 2 then 29 when v_cmes in (4, 6, 9, 11) then 30 else 31 end) then
      raise exception 'Datos no válidos' using errcode = 'P0001';
    end if;
  end if;
  begin v_tel := public.club_norm_telefono(p_datos->>'whatsapp'); exception when others then v_tel := null; end;
  if v_tel is null then raise exception 'Datos no válidos' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('club_socio_autoalta:' || v_loc, 0));
  v_hoy := (select count(*) from public.club_miembro_roles r join public.club_miembros m on m.id = r.miembro_id
             where m.location_id = v_loc and r.rol = 'socio' and r.alta_por = 'autoalta'
               and r.desde >= date_trunc('day', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica')
         + (select count(*) from public.club_socio_solicitudes q where q.location_id = v_loc
             and q.creada_en >= date_trunc('day', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica');
  if v_hoy >= v_cfg.socio_autoalta_max_dia then
    raise exception 'Demasiadas altas hoy' using errcode = 'P0001';
  end if;
  -- CLAUDE-HALL-04: al llegar al 80 % del cupo diario, una alerta (una por día) para gerencia.
  if v_hoy + 1 >= ceil(v_cfg.socio_autoalta_max_dia * 0.8)
     and not exists (select 1 from public.club_alertas a where a.location_id = v_loc and a.tipo = 'autoalta_cupo'
                      and a.creado_en >= date_trunc('day', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica') then
    insert into public.club_alertas (location_id, tipo, detalle)
    values (v_loc, 'autoalta_cupo', jsonb_build_object('altas_hoy', v_hoy + 1, 'cupo', v_cfg.socio_autoalta_max_dia));
  end if;
  select m.id into v_ref from public.club_miembros m
   where m.codigo = upper(btrim(coalesce(p_datos->>'ref', ''))) and m.estado = 'activo'
     and exists (select 1 from public.club_miembro_roles r where r.miembro_id = m.id and r.rol = 'socio' and r.estado = 'activo');
  perform pg_advisory_xact_lock(hashtextextended('club_socio_tel:' || v_tel, 0));
  -- CLAUDE-HALL-02: si el teléfono ya existe, la autoalta NO toca nada (ni roles, ni estado, ni baja, ni aviso):
  -- deja una solicitud que la caja valida en persona y responde lo mismo que siempre.
  -- 159: tampoco guarda la edad ni el cumpleaños (la caja confirma la edad en persona si hace un alta nueva).
  v_id := public.club_miembro_por_telefono(v_tel);
  if v_id is not null then
    insert into public.club_socio_solicitudes (location_id, miembro_id, aviso_version, referido_por)
    values (v_loc, v_id, v_cfg.aviso_privacidad_version, nullif(v_ref, v_id))
    on conflict (miembro_id) where atendida_en is null do nothing;
    return jsonb_build_object('ok', true);
  end if;
  v_id := public.club_socio_crear(v_nom, v_tel, null, 'pendiente', 'autoalta', v_ref, v_cfg.aviso_privacidad_version, v_loc);
  -- 159: la confirmación de edad y, si lo dio con permiso, el cumpleaños (la fila de contacto nació en esta transacción)
  update public.club_miembro_roles set mayor_edad_en = now() where miembro_id = v_id and rol = 'socio';
  if v_cdia is not null then
    update public.club_miembros_contacto set cumple_dia = v_cdia, cumple_mes = v_cmes, cumple_permiso_en = now()
     where miembro_id = v_id;
  end if;
  select token_portal into v_tok from public.club_miembros where id = v_id;
  return jsonb_build_object('ok', true, 'portal', public.club_url() || '/p/' || v_tok);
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

-- club_excepciones__nucleo: se deshacen, al revés, los reemplazos de la 306 (la huella final se controla abajo)
create function pg_temp.editar(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '306 rollback: en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;
select pg_temp.editar('public.club_excepciones__nucleo(date,date,text,text)',
  $a$     where mi.location_id = p_location and r.rol = 'socio' and r.registrado_por is not null and r.confirmado_en is null
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'SOCIO_ALTA_SIN_CONFIRMAR' and z.ref = 'alta:' || r.miembro_id)   -- 306: retirada$a$,
  $b$     where mi.location_id = p_location and r.rol = 'socio' and r.registrado_por is not null and r.confirmado_en is null$b$,
  $a$       and ((t.f >= v_art and t.dcto > 0)
            or t.id in (select ln.ticket_id from ln where (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion)
                         and (ln.f < v_art or not (ln.es_lc or ln.es_promo))))$a$,
  $b$       and exists (select 1 from ln where ln.ticket_id = t.id and (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion))$b$,
  $a$from mv m where m.tipo = 'canje' and t.id = any(m.ticket_ids)))
           || case when t.f >= v_art and t.dcto > 0 then jsonb_build_object('descuento_crc', t.dcto) else '{}'::jsonb end
      from tk t
     where t.estado = 'C'
       and (v_cfg.lc_excepciones_desde is null$a$,
  $b$from mv m where m.tipo = 'canje' and t.id = any(m.ticket_ids)))
      from tk t
     where t.estado = 'C'
       and (v_cfg.lc_excepciones_desde is null$b$,
  $a$                                                      from ln where ln.ticket_id = t.id and (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion)
                                                       and (t.f < v_art or not (ln.es_lc or ln.es_promo))),$a$,
  $b$                                                      from ln where ln.ticket_id = t.id and (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion)),$b$,
  $a$    -- CANJE_CON_DESCUENTO: pagada con créditos y con un descuento, otro marcador o una cortesía (306: los artículos del
    -- Club, solo en facturas anteriores a control_articulos_hasta)$a$,
  $b$    -- CANJE_CON_DESCUENTO: pagada con créditos y con 856, PROMO CLUB o una cortesía$b$,
  $a$       and v.estado_beneficio = 'aplica' and t.estado = 'C'
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'REGISTRO_LC_SIN_856' and z.ref = 'visita:' || v.id)   -- 306: retirada$a$,
  $b$       and v.estado_beneficio = 'aplica' and t.estado = 'C'$b$,
  $a$     where t.estado = 'C' and t.f < now() - make_interval(mins => v_cfg.puente_latencia_min)
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'LC_SIN_REGISTRO' and z.ref = 'lc:' || t.clave)   -- 306: retirada
       and (v_cfg.lc_excepciones_desde is null$a$,
  $b$     where t.estado = 'C' and t.f < now() - make_interval(mins => v_cfg.puente_latencia_min)
       and (v_cfg.lc_excepciones_desde is null$b$,
  $a$    -- TARJETA_MANUAL (CLUB-AUD-26)$a$,
  $b$    -- R02 (ronda 5): sin el código del artículo de la promo, las dos verificaciones NO pueden correr. En vez de
    -- desaparecer (que se lee como «ok»), sale una fila por verificación en «pendiente de configuración». No se
    -- resuelve con nota: se resuelve cargando club_config.promo_articulo_codigo.
    select x.tipo, 'config:promo_articulo_codigo', now(), null::text, 'pendiente_configuracion',
           jsonb_build_object('estado', 'pendiente_configuracion', 'falta', 'promo_articulo_codigo',
                              'texto', 'Falta el código del artículo «PROMO CLUB 10%» del PoS: esta verificación no corre hasta cargarlo')
      from (values ('PROMO_SIN_CUPON'), ('CUPON_SIN_PROMO')) x(tipo)
     where v_cfg.promo_articulo_codigo is null
    union all
    -- TARJETA_MANUAL (CLUB-AUD-26)$b$,
  $a$     where v_cfg.promo_articulo_codigo is not null
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'CUPON_SIN_PROMO' and z.ref = 'cupon:' || m.cupon_id)   -- 306: retirada
       and m.cupon_id is not null$a$,
  $b$     where v_cfg.promo_articulo_codigo is not null
       and m.cupon_id is not null$b$,
  $a$     where v_cfg.promo_articulo_codigo is not null
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'PROMO_SIN_CUPON' and z.ref = 'factura:' || t.clave)   -- 306: retirada
       and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id$a$,
  $b$     where v_cfg.promo_articulo_codigo is not null
       and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id$b$,
  $a$       and not (t.f >= v_art and exists (select 1 from rgo where rgo.tid = t.id))                      -- 306: registrado en la app
       and not coalesce(k.total, false)                                                                -- marcador sin %$a$,
  $b$       and not coalesce(k.total, false)                                                                -- marcador sin %$b$,
  $a$       and t.fecha_registra >= v_ini - interval '30 days' and t.fecha_registra < v_fin
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')
       and (t.fecha_registra < v_art or not coalesce(z.codigo_producto in (v_cfg.lc_articulo_codigo, v_cfg.lc_invitado_codigo, v_cfg.promo_articulo_codigo), false))
     group by t.id),
  -- 306: facturas con descuento que tienen registro en la app (el mismo cruce del aviso de caja). Lo anotado a mano
  -- («club_anotado») sale del aviso pero sigue acá: nadie leyó un QR, y lo tiene que mirar el manager.
  rgo as materialized (
    select c.ticket_id as tid
      from public._pos_descuentos_cruce_nucleo(p_location, greatest(p_desde - 1, public._pos_jornada(v_art)), p_hasta, null) c
     where c.registrado and c.registro <> 'club_anotado' and v_art < v_fin and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')),$a$,
  $b$       and t.fecha_registra >= v_ini - interval '30 days' and t.fecha_registra < v_fin
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')
     group by t.id),$b$,
  $a$coalesce(t.cxc_crc, 0) as cxc, t.total_crc, t.estado, coalesce(t.descuento_crc, 0) as dcto,$a$,
  $b$coalesce(t.cxc_crc, 0) as cxc, t.total_crc, t.estado,$b$,
  $a$  v_fin timestamptz;
  v_art timestamptz := coalesce((select g.control_articulos_hasta from public.club_config_global g limit 1), '-infinity');   -- 306
begin$a$,
  $b$  v_fin timestamptz;
begin$b$);
do $fin306r$ begin
  if (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.club_excepciones__nucleo(date,date,text,text)'::regprocedure) <> '7528f85739dafdedad83e36f23157190' then
    raise exception '306 rollback: club_excepciones__nucleo no quedó como en la 304';
  end if;
end $fin306r$;

drop index public.club_visitas_socio_ticket_uk;
drop function public.club_socio_asignar_factura(text, uuid, uuid, uuid);
drop function public.club_socio_buscar_caja(text, text);
drop function public._pos_descuentos_cruce_nucleo(text, date, date, text);
drop function public._club_socio_activar_uso(uuid, text, timestamptz, text);
drop function public._club_aviso_que_vale(text, text);
alter table public.club_miembro_roles drop column activado_uso_en;   -- el dato queda en club_auditoria (socio_activado_uso)
alter table public.club_config_global drop column control_articulos_hasta, drop column aviso_anterior, drop column aviso_anterior_hasta;
comment on column public.club_config.lc_articulo_codigo is null;
comment on column public.club_config.lc_invitado_codigo is null;
comment on column public.club_config.promo_articulo_codigo is null;
comment on column public.club_config.socio_autoalta_purga_dias is null;
comment on column public.club_config.socio_provisional_dias is null;
alter table public.club_config alter column aviso_privacidad_version set default 'v1.4';
update public.club_config set aviso_privacidad_version = 'v1.4' where aviso_privacidad_version = 'v1.5';
commit;
