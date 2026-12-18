-- 279 (bloque operacion3) · Club: link de inscripción de empleados por negocio y contacto del negocio.
--
-- Pedido del dueño (18-dic): cada negocio del Club tiene su propio link para que sus empleados se inscriban solos como
-- referentes, quedando asignados a ese negocio; la ficha del negocio guarda el teléfono y el nombre de contacto directo
-- (para mandar el link y para involucrar a sus dueños o encargados).
-- Decisiones del dueño (18-dic, firmes): D1 el empleado queda ACTIVO enseguida, sin confirmación · D2 se pide lo mismo
-- que el alta de un referente desde la app (nombre, WhatsApp, correo, permisos de contacto) + cumpleaños opcional con
-- permiso y el aviso de privacidad, con el negocio ya cargado · D3 al encargado, SOLO visibilidad: ficha del negocio y
-- ranking por negocio (personas traídas por todo su equipo, por mes), sin reglas automáticas.
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────
--   · Tabla NUEVA club_negocios_contacto (1 a 1 con club_negocios): token_inscripcion (128 bits, hex 32, único,
--     regenerable), contacto_nombre, contacto_telefono (normalizado como el WhatsApp del Club), quién y cuándo.
--     Va APARTE de club_negocios a propósito: club_negocios la leen por RLS owner, manager, CAJERO y contador
--     (política club_staff_select, 243); el link y el teléfono del contacto son solo de owner y manager. RLS encendida,
--     sin políticas ni grants: se llega solo por las funciones de abajo.
--   · club_miembros.origen admite 'link_negocio' (el check pasa de app|migracion a app|migracion|link_negocio).
--   · Públicas (anon y authenticated; exigen el header de club-web, club_web_ok, como la autoalta de socios):
--       club_negocio_inscripcion_ver(token)          → {negocio, local}; token viejo / negocio inactivo / Club apagado: error.
--       club_referente_autoalta_negocio(token, datos) → crea el REFERENTE activo del negocio (D1) y devuelve el link de su
--         portal. Misma validación que el alta desde la app (nombre, WhatsApp normalizado, correo opcional con la misma
--         expresión, permisos de WhatsApp/correo) + el aviso de privacidad vigente del local y el cumpleaños opcional con
--         permiso (reglas de la 159). Dedup por WhatsApp como la autoalta de socios (CLAUDE-HALL-02): si el número ya
--         está en el Club NO toca nada y responde {ok:true} sin link (no revela si existía); deja rastro en club_auditoria.
--         Tope en la base: 20 inscripciones por negocio y día CR (además del tope por IP y Turnstile de club-web).
--         Candados por negocio y por teléfono (pg_advisory_xact_lock), como la 159.
--   · Gerencia (owner y manager del local del negocio; cajero, contador y resto 42501; club_exigir_local):
--       club_negocio_ficha(id)                     → contacto, si tiene link, equipo (alta, origen, estado) y personas traídas
--                                                     por mes (12 meses). Lectura del contacto auditada.
--       club_negocio_contacto_guardar(id, nombre, telefono)
--       club_negocio_link(id, regenerar)           → el token (lo crea si no hay); regenerar = el anterior deja de servir.
--                                                     Auditado sin el valor.
--       club_ranking_negocios(mes, local)          → por negocio del local: equipo activo, personas y tarjetas del mes.
--     «Personas traídas» = la misma definición del reporte del mes y del ranking del equipo (157/150): suma de
--     club_movimientos.personas con tipo 'tarjeta', origen 'app' y fecha_visita en el mes CR, de los miembros cuyo
--     negocio_id es el negocio (a la fecha de hoy).
--
-- ── LO QUE NO TOCA ─────────────────────────────────────────────────────────────────────────────
--   · No reemplaza ninguna función existente (R13 no aplica): ni club_negocio_guardar, ni club_miembro_guardar*, ni
--     club_socio_autoalta, ni club_portal (la 278 la cambia en otra rama), ni canje, saldos, club_resolver__nucleo.
--   · No escribe cash_movements (I5) ni sagrados; sin pg_net.
--
-- Vuelta atrás: scripts/sql/279_rollback.sql. Pruebas: scripts/sql/279_pruebas.sql (+ .py), en transacción descartada.
begin;

do $g279$
begin
  if to_regprocedure('public.club_web_ok()') is null or to_regprocedure('public.club_norm_telefono(text)') is null
     or to_regprocedure('public.club_miembro_por_telefono(text)') is null or to_regprocedure('public.club_exigir_local(text)') is null
     or to_regprocedure('public.club_local(text,boolean)') is null or to_regprocedure('public.club_auditar(text,text,uuid,jsonb,jsonb)') is null
     or to_regprocedure('public.club_url()') is null or to_regclass('public.club_negocios') is null then
    raise exception '279: faltan funciones o tablas del Club (150/243): se para sin tocar nada';
  end if;
  if to_regclass('public.club_negocios_contacto') is not null
     or to_regprocedure('public.club_referente_autoalta_negocio(text,jsonb)') is not null then
    raise exception '279: ya está aplicada (club_negocios_contacto existe): se para sin tocar nada';
  end if;
  -- el check de origen tiene que ser el de la 150 (app | migracion)
  if (select pg_get_constraintdef(c.oid) from pg_constraint c
       where c.conrelid = 'public.club_miembros'::regclass and c.conname = 'club_miembros_origen_check')
     is distinct from 'CHECK ((origen = ANY (ARRAY[''app''::text, ''migracion''::text])))' then
    raise exception '279: club_miembros_origen_check no es el de la 150: se para sin tocar nada';
  end if;
end
$g279$;

-- ── Origen nuevo del miembro ──────────────────────────────────────────────────────────────────
alter table public.club_miembros drop constraint club_miembros_origen_check;
alter table public.club_miembros add constraint club_miembros_origen_check
  check (origen = any (array['app'::text, 'migracion'::text, 'link_negocio'::text]));

-- ── Link y contacto del negocio (solo por funciones) ─────────────────────────────────────────
create table public.club_negocios_contacto (
  negocio_id         uuid primary key references public.club_negocios(id) on delete cascade,
  token_inscripcion  text unique check (token_inscripcion ~ '^[0-9a-f]{32}$'),
  token_creado_en    timestamptz,
  contacto_nombre    text check (contacto_nombre is null or length(btrim(contacto_nombre)) between 1 and 120),
  contacto_telefono  text check (contacto_telefono is null or contacto_telefono ~ '^\+[1-9][0-9]{6,14}$'),
  actualizado_por    uuid,
  actualizado_en     timestamptz not null default now()
);
alter table public.club_negocios_contacto enable row level security;
revoke all on table public.club_negocios_contacto from public, anon, authenticated;

-- ── Interna: negocio de gerencia (owner/manager del local del negocio) ───────────────────────
create function public._club_negocio_gerencia(p_id uuid)
returns public.club_negocios
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_n public.club_negocios%rowtype;
begin
  if public.get_my_role() is null or public.get_my_role() not in ('owner', 'manager') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select * into v_n from public.club_negocios n where n.id = p_id;
  if not found then
    raise exception 'Negocio no encontrado' using errcode = 'P0002';
  end if;
  perform public.club_exigir_local(v_n.location_id);
  return v_n;
end;
$$;

-- ── Pública: qué negocio es el link ──────────────────────────────────────────────────────────
create function public.club_negocio_inscripcion_ver(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_neg text; v_loc text; v_act boolean; v_lnom text;
begin
  if not public.club_web_ok() then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  select n.nombre, n.location_id, n.activo into v_neg, v_loc, v_act
    from public.club_negocios_contacto k join public.club_negocios n on n.id = k.negocio_id
   where k.token_inscripcion = lower(btrim(coalesce(p_token, ''))) and k.token_inscripcion is not null;
  if v_neg is null or not v_act then
    raise exception 'Enlace no válido' using errcode = 'P0001';
  end if;
  v_loc := public.club_local(v_loc, true);   -- Club apagado en el local → «El Club no está activo…»
  select coalesce(c.nombre, c.location_id) into v_lnom from public.club_config c where c.location_id = v_loc;
  return jsonb_build_object('negocio', v_neg, 'local', v_lnom);
end;
$$;

-- ── Pública: el empleado se inscribe como referente del negocio ──────────────────────────────
create function public.club_referente_autoalta_negocio(p_token text, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_neg   public.club_negocios%rowtype;
  v_cfg   public.club_config%rowtype;
  v_loc   text;
  v_nom   text;
  v_tel   text;
  v_email text;
  v_cdia  int;
  v_cmes  int;
  v_hoy   int;
  v_id    uuid;
  v_tok   text;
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
  if p_datos is null or jsonb_typeof(p_datos) <> 'object'
     or coalesce(p_datos->>'acepto', '') <> v_cfg.aviso_privacidad_version then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  v_nom := regexp_replace(btrim(coalesce(p_datos->>'nombre', '')), '\s+', ' ', 'g');
  if length(v_nom) not between 2 and 80 then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  begin v_tel := public.club_norm_telefono(p_datos->>'whatsapp'); exception when others then v_tel := null; end;
  if v_tel is null then raise exception 'Datos no válidos' using errcode = 'P0001'; end if;
  -- correo: opcional, la misma regla que el alta desde la app (club_miembro_guardar__nucleo)
  v_email := nullif(lower(btrim(coalesce(p_datos->>'email', ''))), '');
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  if (p_datos ? 'optin_whatsapp' and jsonb_typeof(p_datos->'optin_whatsapp') <> 'boolean')
     or (p_datos ? 'optin_email' and jsonb_typeof(p_datos->'optin_email') <> 'boolean') then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  -- cumpleaños: opcional; si viene algo, día y mes enteros válidos (29-feb sí) y el permiso en true (159)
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

  perform pg_advisory_xact_lock(hashtextextended('club_referente_autoalta_negocio:' || v_neg.id::text, 0));
  v_hoy := (select count(*) from public.club_miembros m
             where m.negocio_id = v_neg.id and m.origen = 'link_negocio'
               and m.created_at >= date_trunc('day', now() at time zone 'America/Costa_Rica') at time zone 'America/Costa_Rica');
  if v_hoy >= 20 then
    raise exception 'Demasiadas altas hoy' using errcode = 'P0001';
  end if;

  -- mismo candado por teléfono que la autoalta de socios (159): dos altas simultáneas del mismo número no duplican
  perform pg_advisory_xact_lock(hashtextextended('club_socio_tel:' || v_tel, 0));
  v_id := public.club_miembro_por_telefono(v_tel);
  if v_id is not null then
    -- CLAUDE-HALL-02: el número ya está en el Club → no se toca nada y se responde igual (sin link); queda el rastro
    perform public.club_auditar('autoalta_negocio_repetida', 'club_negocios', v_neg.id, null,
                                jsonb_build_object('miembro_id', v_id));
    return jsonb_build_object('ok', true);
  end if;

  insert into public.club_miembros (location_id, tipo, nombre, negocio_id, estado, origen)
  values (v_loc, 'referente', v_nom, v_neg.id, 'activo', 'link_negocio')
  returning id, token_portal into v_id, v_tok;
  -- el trigger de la 150 creó el rol 'referente' activo con alta_por 'app': se le pone el origen y el aviso reales
  update public.club_miembro_roles
     set alta_por = 'autoalta', aviso_version = v_cfg.aviso_privacidad_version, aviso_aceptado_en = now(), actualizado_en = now()
   where miembro_id = v_id and rol = 'referente';
  insert into public.club_miembros_contacto (miembro_id, location_id, telefono, email, optin_whatsapp, optin_email,
                                             cumple_dia, cumple_mes, cumple_permiso_en)
  values (v_id, v_loc, v_tel, v_email,
          coalesce((p_datos->>'optin_whatsapp')::boolean, false),
          coalesce((p_datos->>'optin_email')::boolean, false) and v_email is not null,
          v_cdia, v_cmes, case when v_cdia is not null then now() end);
  return jsonb_build_object('ok', true, 'portal', public.club_url() || '/p/' || v_tok);
end;
$$;

-- ── Gerencia: ficha del negocio ──────────────────────────────────────────────────────────────
create function public.club_negocio_ficha(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype := public._club_negocio_gerencia(p_id);
  v_k   public.club_negocios_contacto%rowtype;
  v_mes date := date_trunc('month', now() at time zone 'America/Costa_Rica')::date;
begin
  select * into v_k from public.club_negocios_contacto where negocio_id = v_n.id;
  perform public.club_auditar('ver_negocio_contacto', 'club_negocios', v_n.id, null, null);
  return jsonb_build_object(
    'id', v_n.id, 'nombre', v_n.nombre, 'tipo', v_n.tipo, 'activo', v_n.activo, 'location_id', v_n.location_id,
    'contacto_nombre', v_k.contacto_nombre, 'contacto_telefono', v_k.contacto_telefono,
    'tiene_link', v_k.token_inscripcion is not null, 'link_creado_en', v_k.token_creado_en,
    'equipo', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'nombre', public.club_nombre_limpio(m.nombre), 'tipo', m.tipo,
                                          'estado', m.estado, 'origen', m.origen, 'alta', m.created_at)
                       order by m.estado, m.created_at desc)
        from public.club_miembros m where m.negocio_id = v_n.id), '[]'::jsonb),
    'meses', (
      select jsonb_agg(jsonb_build_object('mes', to_char(g.mes, 'YYYY-MM'), 'personas', coalesce(x.personas, 0),
                                          'tarjetas', coalesce(x.tarjetas, 0)) order by g.mes desc)
        from generate_series(v_mes - interval '11 months', v_mes, interval '1 month') as g(mes)
        left join lateral (
          select sum(v.personas)::int as personas, count(*)::int as tarjetas
            from public.club_movimientos v join public.club_miembros m on m.id = v.miembro_id
           where m.negocio_id = v_n.id and v.tipo = 'tarjeta' and v.origen = 'app'
             and v.fecha_visita >= g.mes::timestamp at time zone 'America/Costa_Rica'
             and v.fecha_visita < (g.mes + interval '1 month')::timestamp at time zone 'America/Costa_Rica') x on true));
end;
$$;

-- ── Gerencia: contacto del negocio ───────────────────────────────────────────────────────────
create function public.club_negocio_contacto_guardar(p_id uuid, p_nombre text, p_telefono text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype := public._club_negocio_gerencia(p_id);
  v_nom text := nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
  v_tel text;
begin
  if v_nom is not null and length(v_nom) > 120 then
    raise exception 'El nombre de contacto es muy largo (hasta 120 caracteres)' using errcode = 'P0001';
  end if;
  v_tel := public.club_norm_telefono(p_telefono);   -- vacío = sin teléfono; inválido = «Teléfono no válido»
  insert into public.club_negocios_contacto (negocio_id, contacto_nombre, contacto_telefono, actualizado_por, actualizado_en)
  values (v_n.id, v_nom, v_tel, auth.uid(), now())
  on conflict (negocio_id) do update
    set contacto_nombre = excluded.contacto_nombre, contacto_telefono = excluded.contacto_telefono,
        actualizado_por = excluded.actualizado_por, actualizado_en = excluded.actualizado_en;
  perform public.club_auditar('negocio_contacto', 'club_negocios', v_n.id, null,
                              jsonb_build_object('nombre', v_nom is not null, 'telefono', v_tel is not null));
end;
$$;

-- ── Gerencia: el link (token) del negocio ────────────────────────────────────────────────────
create function public.club_negocio_link(p_id uuid, p_regenerar boolean default false)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype := public._club_negocio_gerencia(p_id);
  v_tok text;
  v_nuevo boolean;
begin
  if not v_n.activo then
    raise exception 'El negocio está inactivo: activalo para usar su link' using errcode = 'P0001';
  end if;
  select token_inscripcion into v_tok from public.club_negocios_contacto where negocio_id = v_n.id for update;
  v_nuevo := v_tok is null or coalesce(p_regenerar, false);
  if v_nuevo then
    v_tok := encode(extensions.gen_random_bytes(16), 'hex');
    insert into public.club_negocios_contacto (negocio_id, token_inscripcion, token_creado_en, actualizado_por, actualizado_en)
    values (v_n.id, v_tok, now(), auth.uid(), now())
    on conflict (negocio_id) do update
      set token_inscripcion = excluded.token_inscripcion, token_creado_en = excluded.token_creado_en,
          actualizado_por = excluded.actualizado_por, actualizado_en = excluded.actualizado_en;
  end if;
  perform public.club_auditar(case when coalesce(p_regenerar, false) then 'negocio_link_regenerado'
                                   when v_nuevo then 'negocio_link_creado' else 'negocio_link_ver' end,
                              'club_negocios', v_n.id, null, null);
  return v_tok;
end;
$$;

-- ── Gerencia: ranking por negocio (personas traídas por todo el equipo en el mes) ───────────
create function public.club_ranking_negocios(p_mes date, p_location text default null)
returns table (negocio_id uuid, nombre text, tipo text, activo boolean, equipo_activos int, personas int, tarjetas int)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol public.user_role := public.get_my_role();
  v_mes date;
  v_ini timestamptz;
  v_fin timestamptz;
begin
  perform public.club_exigir_local(p_location);
  p_location := public.club_local(p_location, false);
  if v_rol is null or v_rol not in ('owner', 'manager') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_mes is null then
    raise exception 'Falta el mes' using errcode = 'P0001';
  end if;
  v_mes := date_trunc('month', p_mes)::date;
  v_ini := v_mes::timestamp at time zone 'America/Costa_Rica';
  v_fin := (v_mes + interval '1 month')::timestamp at time zone 'America/Costa_Rica';
  perform public.club_auditar('ver_ranking_negocios', 'club_negocios', null, null,
    jsonb_build_object('mes', to_char(v_mes, 'YYYY-MM'), 'local', p_location));
  return query
    select n.id, n.nombre, n.tipo, n.activo,
           (select count(*) from public.club_miembros m where m.negocio_id = n.id and m.estado = 'activo')::int,
           coalesce(x.personas, 0)::int, coalesce(x.tarjetas, 0)::int
      from public.club_negocios n
      left join lateral (
        select sum(v.personas) as personas, count(*) as tarjetas
          from public.club_movimientos v join public.club_miembros m on m.id = v.miembro_id
         where m.negocio_id = n.id and v.tipo = 'tarjeta' and v.origen = 'app'
           and v.fecha_visita >= v_ini and v.fecha_visita < v_fin) x on true
     where n.location_id = p_location
       and (n.activo or coalesce(x.personas, 0) > 0)
     order by coalesce(x.personas, 0) desc, coalesce(x.tarjetas, 0) desc, n.nombre;
end;
$$;

-- ── Permisos: anon solo las dos públicas; el resto, authenticated (cada una exige su rol) ─────
revoke all on function public._club_negocio_gerencia(uuid)                    from public, anon, authenticated;
revoke all on function public.club_negocio_inscripcion_ver(text)              from public, anon, authenticated;
revoke all on function public.club_referente_autoalta_negocio(text, jsonb)    from public, anon, authenticated;
revoke all on function public.club_negocio_ficha(uuid)                        from public, anon, authenticated;
revoke all on function public.club_negocio_contacto_guardar(uuid, text, text) from public, anon, authenticated;
revoke all on function public.club_negocio_link(uuid, boolean)                from public, anon, authenticated;
revoke all on function public.club_ranking_negocios(date, text)               from public, anon, authenticated;
grant execute on function public.club_negocio_inscripcion_ver(text)              to anon, authenticated;
grant execute on function public.club_referente_autoalta_negocio(text, jsonb)    to anon, authenticated;
grant execute on function public.club_negocio_ficha(uuid)                        to authenticated;
grant execute on function public.club_negocio_contacto_guardar(uuid, text, text) to authenticated;
grant execute on function public.club_negocio_link(uuid, boolean)                to authenticated;
grant execute on function public.club_ranking_negocios(date, text)               to authenticated;

commit;
