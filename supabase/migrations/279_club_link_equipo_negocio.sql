-- 279 (bloque operacion3) · Club: link de inscripción de empleados por negocio y contacto del negocio.
--
-- Pedido del dueño (18-dic): cada negocio del Club tiene su propio link para que sus empleados se inscriban solos como
-- referentes, quedando asignados a ese negocio; la ficha del negocio guarda el teléfono y el nombre de contacto directo
-- (para mandar el link y para involucrar a sus dueños o encargados).
-- Decisiones del dueño (18-dic, firmes): D1 el empleado queda ACTIVO enseguida, sin confirmación · D2 el alta de un
-- referente es IGUAL en el link y en la app: nombre, WhatsApp, correo, permisos de WhatsApp y correo, cumpleaños opcional
-- con su permiso, aviso de privacidad y «mayor de 18» obligatorio (ronda 2) · D3 al encargado, SOLO visibilidad: ficha
-- del negocio y ranking por negocio (personas traídas por todo su equipo, por mes), sin reglas automáticas · (ronda 2)
-- los referentes reciben el aviso de cumpleaños como los socios · tope del link: 50 por negocio y día.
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
--         portal. La validación y el alta son las MISMAS internas que usa el alta desde la app (_club_referente_validar,
--         _club_referente_crear): nombre, WhatsApp normalizado, correo opcional, permisos, cumpleaños opcional con permiso
--         (reglas de la 159), mayor de 18 y el aviso vigente del local. Si el WhatsApp YA está en el Club (decisión del
--         dueño, ronda 2) la página responde igual en todos los casos ({ok:true} sin link: no revela si existía) y:
--           · REFERENTE activo del mismo local, de otro negocio o sin negocio, cuyo nombre coincide razonablemente con el
--             escrito (_club_nombres_coinciden: minúsculas, sin tildes, primer nombre igual y un apellido en común) →
--             se REASIGNA al negocio del link, con sus créditos e historia; queda en club_negocio_link_intentos con el
--             negocio anterior y gerencia lo puede DESHACER (club_negocio_reasignacion_deshacer).
--           · referente cuyo nombre NO coincide → no se mueve; queda registrado para el manager.
--           · SOCIO del Local Club → no se cambia nada: «Ya es socio del Club: pendiente de doble rol» (otra etapa).
--           · ya era de este negocio, de baja, de otro local u otro tipo → solo el registro.
--         Tope en la base: 50 por negocio y día CR, contando altas e intentos (además del tope por IP y Turnstile).
--         Candados por negocio y por teléfono, como la 159.
--   · App (owner y manager del local): club_referente_alta(datos, negocio, local) → el alta de un referente nuevo desde
--     Miembros, con los mismos datos y reglas; si el WhatsApp ya está en el Club, error claro (no crea otra ficha).
--   · Cumpleaños (ronda 2, el dueño): club_cumple_lista y club_cumple_marcar (173, internas del aviso del Inicio) se
--     reemplazan con guarda md5 para incluir a los REFERENTES activos además de los socios. Nada más del cumpleaños
--     cambia (uso en caja, portal, deshacer: siguen como estaban).
--   · Gerencia (owner y manager del local del negocio; cajero, contador y resto 42501; club_exigir_local):
--       club_negocio_ficha(id)                     → contacto, si tiene link, equipo (alta, origen, estado, «viene de»),
--                                                     personas traídas por mes (12 meses) y los intentos con un WhatsApp que
--                                                     ya estaba (resultado, se puede deshacer). Lectura del contacto auditada.
--       club_negocio_reasignacion_deshacer(intento) → el referente vuelve a su negocio anterior (si sigue en este).
--       club_negocio_contacto_guardar(id, nombre, telefono)
--       club_negocio_link(id, regenerar)           → el token (lo crea si no hay); regenerar = el anterior deja de servir.
--                                                     Auditado sin el valor.
--       club_ranking_negocios(mes, local)          → por negocio del local: equipo activo, personas y tarjetas del mes.
--     «Personas traídas» = la misma definición del reporte del mes y del ranking del equipo (157/150): suma de
--     club_movimientos.personas con tipo 'tarjeta', origen 'app' y fecha_visita en el mes CR, de los miembros cuyo
--     negocio_id es el negocio (a la fecha de hoy).
--
-- ── LO QUE NO TOCA ─────────────────────────────────────────────────────────────────────────────
--   · Solo reemplaza club_cumple_lista y club_cumple_marcar (guarda md5 = cuerpo de la 173). No toca club_negocio_guardar,
--     club_miembro_guardar*, club_socio_autoalta, club_portal (278), canje, saldos ni club_resolver__nucleo.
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
  if to_regclass('public.club_negocios_contacto') is not null or to_regclass('public.club_negocio_link_intentos') is not null
     or to_regprocedure('public.club_referente_autoalta_negocio(text,jsonb)') is not null then
    raise exception '279: ya está aplicada (club_negocios_contacto existe): se para sin tocar nada';
  end if;
  -- el check de origen tiene que ser el de la 150 (app | migracion)
  if (select pg_get_constraintdef(c.oid) from pg_constraint c
       where c.conrelid = 'public.club_miembros'::regclass and c.conname = 'club_miembros_origen_check')
     is distinct from 'CHECK ((origen = ANY (ARRAY[''app''::text, ''migracion''::text])))' then
    raise exception '279: club_miembros_origen_check no es el de la 150: se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.club_cumple_lista(text,date)'::regprocedure)
       is distinct from 'e72e1c35559cc28eab6015bb55e7a62c'
     or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.club_cumple_marcar(uuid,text,date)'::regprocedure)
       is distinct from '12306fe76e60fe7339d2904e1176ec97' then
    raise exception '279: club_cumple_lista o club_cumple_marcar no son los de la 173 (md5): se para sin tocar nada';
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

-- ── Intentos con el link de un WhatsApp que ya estaba en el Club (historial auditado; solo por funciones) ───
create table public.club_negocio_link_intentos (
  id                bigint generated always as identity primary key,
  negocio_id        uuid not null references public.club_negocios(id) on delete cascade,
  miembro_id        uuid not null references public.club_miembros(id),
  resultado         text not null check (resultado in ('reasignado', 'nombre_no_coincide', 'ya_era_de_este_negocio',
                                                       'socio_pendiente_doble_rol', 'otro_tipo', 'inactivo', 'otro_local')),
  negocio_anterior  uuid references public.club_negocios(id),
  origen            text not null default 'link_negocio' check (origen = 'link_negocio'),
  en                timestamptz not null default now(),
  deshecho_en       timestamptz,
  deshecho_por      uuid,
  check (deshecho_en is null or resultado = 'reasignado'),
  check ((deshecho_en is null) = (deshecho_por is null))
);
create index club_negocio_link_intentos_negocio_idx on public.club_negocio_link_intentos (negocio_id, en desc);
alter table public.club_negocio_link_intentos enable row level security;
revoke all on table public.club_negocio_link_intentos from public, anon, authenticated;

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

-- ── Internas: ¿el nombre escrito es el del miembro que ya existe? (freno de abuso de la reasignación) ─────
-- Palabras del nombre en minúsculas, sin tildes ni signos y sin «de, del, la, …».
create function public._club_nombre_palabras(p text)
returns text[]
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(array_agg(w order by o), '{}'::text[])
    from unnest(regexp_split_to_array(btrim(regexp_replace(
           translate(lower(coalesce(p, '')), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'),
           '[^a-z0-9]+', ' ', 'g')), ' ')) with ordinality as t(w, o)
   where w <> '' and w not in ('de', 'del', 'la', 'las', 'los', 'y', 'e', 'da', 'do', 'van', 'von')
$$;

-- Coinciden si el primer nombre es igual y, cuando los dos traen más de una palabra, comparten otra (un apellido).
create function public._club_nombres_coinciden(p_a text, p_b text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  with a as (select public._club_nombre_palabras(p_a) as w), b as (select public._club_nombre_palabras(p_b) as w)
  select cardinality(a.w) > 0 and cardinality(b.w) > 0 and a.w[1] = b.w[1]
         and (cardinality(a.w) = 1 or cardinality(b.w) = 1 or a.w[2:] && b.w[2:])
    from a, b
$$;

-- ── Internas: validar y crear un referente (las usan el link y la app: el alta es la misma) ──────
-- Devuelve los datos normalizados o un error P0001 con el motivo (el link lo traduce a «Datos no válidos»).
create function public._club_referente_validar(p_datos jsonb, p_aviso_ok boolean)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_nom   text;
  v_tel   text;
  v_email text;
  v_cdia  int;
  v_cmes  int;
begin
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  v_nom := regexp_replace(btrim(coalesce(p_datos->>'nombre', '')), '\s+', ' ', 'g');
  if length(v_nom) not between 2 and 80 then
    raise exception 'El nombre es obligatorio (de 2 a 80 caracteres)' using errcode = 'P0001';
  end if;
  begin v_tel := public.club_norm_telefono(p_datos->>'whatsapp'); exception when others then v_tel := null; end;
  if v_tel is null then
    raise exception 'WhatsApp no válido' using errcode = 'P0001';
  end if;
  v_email := nullif(lower(btrim(coalesce(p_datos->>'email', ''))), '');
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'Correo no válido' using errcode = 'P0001';
  end if;
  if (p_datos ? 'optin_whatsapp' and jsonb_typeof(p_datos->'optin_whatsapp') <> 'boolean')
     or (p_datos ? 'optin_email' and jsonb_typeof(p_datos->'optin_email') <> 'boolean') then
    raise exception 'Datos no válidos' using errcode = 'P0001';
  end if;
  -- mayor de 18 obligatorio (booleano true, no un texto), como el alta de socios (159)
  if (p_datos->'mayor_edad') is distinct from 'true'::jsonb then
    raise exception 'Falta confirmar que es mayor de 18 años' using errcode = 'P0001';
  end if;
  if not coalesce(p_aviso_ok, false) then
    raise exception 'Falta que acepte el aviso de privacidad' using errcode = 'P0001';
  end if;
  -- cumpleaños: opcional; si viene algo, día y mes enteros válidos (29-feb sí) y el permiso en true (159)
  if p_datos ? 'cumple_dia' or p_datos ? 'cumple_mes' or p_datos ? 'cumple_permiso' then
    if (p_datos->'cumple_permiso') is distinct from 'true'::jsonb then
      raise exception 'Para guardar el cumpleaños marcá que dio permiso; si no lo da, dejalo vacío' using errcode = 'P0001';
    end if;
    if jsonb_typeof(p_datos->'cumple_dia') is distinct from 'number' or jsonb_typeof(p_datos->'cumple_mes') is distinct from 'number'
       or (p_datos->>'cumple_dia') !~ '^[0-9]{1,2}$' or (p_datos->>'cumple_mes') !~ '^[0-9]{1,2}$' then
      raise exception 'Cumpleaños no válido: elegí un día y un mes que existan (o dejalo vacío)' using errcode = 'P0001';
    end if;
    v_cdia := (p_datos->>'cumple_dia')::int;
    v_cmes := (p_datos->>'cumple_mes')::int;
    if v_cmes not between 1 and 12
       or v_cdia not between 1 and (case when v_cmes = 2 then 29 when v_cmes in (4, 6, 9, 11) then 30 else 31 end) then
      raise exception 'Cumpleaños no válido: elegí un día y un mes que existan (o dejalo vacío)' using errcode = 'P0001';
    end if;
  end if;
  return jsonb_build_object('nombre', v_nom, 'telefono', v_tel, 'email', v_email,
    'optin_whatsapp', coalesce((p_datos->>'optin_whatsapp')::boolean, false),
    'optin_email', coalesce((p_datos->>'optin_email')::boolean, false) and v_email is not null,
    'cumple_dia', v_cdia, 'cumple_mes', v_cmes);
end;
$$;

-- Crea el referente ACTIVO con los datos ya validados (sin dedup: lo hace quien llama, con el candado del teléfono).
create function public._club_referente_crear(p_loc text, p_negocio uuid, p_d jsonb, p_aviso text, p_origen text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into public.club_miembros (location_id, tipo, nombre, negocio_id, estado, origen)
  values (p_loc, 'referente', p_d->>'nombre', p_negocio, 'activo', p_origen)
  returning id into v_id;
  -- el trigger de la 150 creó el rol 'referente' activo con alta_por 'app': se le pone el origen, el aviso y la edad
  update public.club_miembro_roles
     set alta_por = case when p_origen = 'link_negocio' then 'autoalta' else 'app' end,
         aviso_version = p_aviso, aviso_aceptado_en = now(), mayor_edad_en = now(), actualizado_en = now()
   where miembro_id = v_id and rol = 'referente';
  insert into public.club_miembros_contacto (miembro_id, location_id, telefono, email, optin_whatsapp, optin_email,
                                             cumple_dia, cumple_mes, cumple_permiso_en)
  values (v_id, p_loc, p_d->>'telefono', p_d->>'email', (p_d->>'optin_whatsapp')::boolean, (p_d->>'optin_email')::boolean,
          (p_d->>'cumple_dia')::smallint, (p_d->>'cumple_mes')::smallint,
          case when p_d->>'cumple_dia' is not null then now() end);
  return v_id;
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
$$;

-- ── App: alta de un referente nuevo desde Miembros (owner y manager; mismos datos que el link) ──
create function public.club_referente_alta(p_datos jsonb, p_negocio_id uuid default null, p_location text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_loc text;
  v_cfg public.club_config%rowtype;
  v_d   jsonb;
  v_id  uuid;
  v_otro text;
begin
  if public.get_my_role() is null or public.get_my_role() not in ('owner', 'manager') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_negocio_id is not null and not exists (select 1 from public.club_negocios n where n.id = p_negocio_id) then
    raise exception 'Negocio no encontrado' using errcode = 'P0001';
  end if;
  v_loc := coalesce(p_location, (select n.location_id from public.club_negocios n where n.id = p_negocio_id));
  perform public.club_exigir_local(v_loc);
  if p_negocio_id is not null then
    perform public.club_exigir_local((select n.location_id from public.club_negocios n where n.id = p_negocio_id));
  end if;
  v_loc := public.club_local(v_loc, false);
  select * into v_cfg from public.club_config where location_id = v_loc;
  -- en la app, quien carga marca que la persona aceptó el aviso vigente del local
  v_d := public._club_referente_validar(p_datos, (p_datos->'acepto_aviso') is not distinct from 'true'::jsonb);
  perform pg_advisory_xact_lock(hashtextextended('club_socio_tel:' || (v_d->>'telefono'), 0));
  v_id := public.club_miembro_por_telefono(v_d->>'telefono');
  if v_id is not null then
    -- el nombre solo si es de este local (ronda 3: de otro local no se muestra quién es)
    select public.club_nombre_limpio(m.nombre) into v_otro from public.club_miembros m where m.id = v_id and m.location_id = v_loc;
    if v_otro is null then
      raise exception 'Ese WhatsApp ya está en el Club: no se creó otra ficha' using errcode = 'P0001';
    end if;
    raise exception 'Ese WhatsApp ya está en el Club (%): buscalo en Miembros; no se creó otra ficha', v_otro using errcode = 'P0001';
  end if;
  v_id := public._club_referente_crear(v_loc, p_negocio_id, v_d, v_cfg.aviso_privacidad_version, 'app');
  return jsonb_build_object('miembro_id', v_id);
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
    -- Intentos con el link de un WhatsApp que ya estaba en el Club (los últimos 50; la página pública no lo dice).
    'intentos', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'en', x.en, 'resultado', x.resultado, 'miembro_id', x.miembro_id,
                                          'nombre', public.club_nombre_limpio(m.nombre), 'tipo', m.tipo,
                                          'negocio_anterior', na.nombre, 'deshecho_en', x.deshecho_en,
                                          'puede_deshacer', x.resultado = 'reasignado' and x.deshecho_en is null
                                                            and m.negocio_id is not distinct from v_n.id) order by x.en desc, x.id desc)
        from (select * from public.club_negocio_link_intentos i where i.negocio_id = v_n.id order by i.en desc, i.id desc limit 50) x
        join public.club_miembros m on m.id = x.miembro_id
        left join public.club_negocios na on na.id = x.negocio_anterior), '[]'::jsonb),
    'equipo', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'nombre', public.club_nombre_limpio(m.nombre), 'tipo', m.tipo,
                                          'estado', m.estado, 'origen', m.origen, 'alta', m.created_at,
                                          'viene_de', (select coalesce(na.nombre, 'sin negocio')
                                                         from public.club_negocio_link_intentos i
                                                         left join public.club_negocios na on na.id = i.negocio_anterior
                                                        where i.miembro_id = m.id and i.negocio_id = v_n.id
                                                          and i.resultado = 'reasignado' and i.deshecho_en is null
                                                        order by i.en desc, i.id desc limit 1))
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

-- ── Gerencia: deshacer una reasignación hecha por el link (el referente vuelve a su negocio anterior) ─────
create function public.club_negocio_reasignacion_deshacer(p_intento bigint)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_i public.club_negocio_link_intentos%rowtype;
  v_n public.club_negocios%rowtype;
begin
  select * into v_i from public.club_negocio_link_intentos where id = p_intento for update;
  if not found then
    raise exception 'No se encontró ese cambio' using errcode = 'P0002';
  end if;
  v_n := public._club_negocio_gerencia(v_i.negocio_id);   -- owner o manager del local del negocio nuevo
  if v_i.resultado <> 'reasignado' then
    raise exception 'Ese intento no movió a nadie: no hay nada que deshacer' using errcode = 'P0001';
  end if;
  if v_i.deshecho_en is not null then
    raise exception 'Ese cambio ya se deshizo' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.club_miembros m where m.id = v_i.miembro_id and m.negocio_id = v_n.id for update) then
    raise exception 'Ya no está en este negocio: cambiale el negocio desde Miembros → Editar' using errcode = 'P0001';
  end if;
  update public.club_miembros set negocio_id = v_i.negocio_anterior, updated_at = now() where id = v_i.miembro_id;
  update public.club_negocio_link_intentos set deshecho_en = now(), deshecho_por = auth.uid() where id = v_i.id;
  perform public.club_auditar('negocio_reasignado_deshecho', 'club_miembros', v_i.miembro_id,
                              jsonb_build_object('negocio_id', v_n.id), jsonb_build_object('negocio_id', v_i.negocio_anterior));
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

-- ── Cumpleaños (ronda 2): el aviso del Inicio incluye a los REFERENTES activos, como a los socios ─────
-- Cuerpos de la 173 con un solo cambio cada uno: el rol pasa de 'socio' a 'socio' o 'referente' (con exists, para que
-- quien tiene los dos roles aparezca una sola vez). Sin permisos (las llaman club_cumple_proximos / club_cumple_enviar).
create or replace function public.club_cumple_lista(p_location text, p_hoy date)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  with cfg as (select * from public.club_cumple_cfg(p_location)),
  s as (
    select m.id, m.nombre, f.cumple, (f.cumple - p_hoy) as faltan, c.telefono is not null as con_whatsapp
      from public.club_miembros m
      join public.club_miembros_contacto c on c.miembro_id = m.id and c.cumple_dia is not null and c.cumple_permiso_en is not null
      cross join cfg
      cross join lateral (select public.club_cumple_proximo(c.cumple_dia, c.cumple_mes, p_hoy) as cumple) f
     where m.location_id = p_location and m.estado = 'activo' and cfg.activo
       and exists (select 1 from public.club_miembro_roles r
                    where r.miembro_id = m.id and r.rol in ('socio', 'referente') and r.estado = 'activo')
       and f.cumple <= p_hoy + cfg.dias_antes
       and not exists (select 1 from public.club_cumple_envios e
                        where e.miembro_id = m.id and e.anio = extract(year from f.cumple)::int))
  select public.club_cumple_cfg_json(public.club_cumple_cfg(p_location)) || jsonb_build_object(
           'hoy', p_hoy,
           'socios', coalesce((select jsonb_agg(jsonb_build_object('miembro_id', s.id, 'nombre', s.nombre, 'faltan', s.faltan,
                                                                  'con_whatsapp', s.con_whatsapp)
                                                order by s.faltan, s.nombre) from s), '[]'::jsonb))
$$;
revoke all on function public.club_cumple_lista(text, date) from public, anon, authenticated;

create or replace function public.club_cumple_marcar(p_miembro uuid, p_location text, p_hoy date)
returns jsonb
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_cfg public.club_cumple_config%rowtype := public.club_cumple_cfg(p_location);
  v_m   public.club_miembros%rowtype;
  v_c   public.club_miembros_contacto%rowtype;
  v_f   date;
begin
  if not v_cfg.activo then
    raise exception 'El beneficio de cumpleaños está apagado en este local (Club → Promociones)' using errcode = 'P0001';
  end if;
  select * into v_m from public.club_miembros m where m.id = p_miembro and m.location_id = p_location and m.estado = 'activo' for update;
  select * into v_c from public.club_miembros_contacto c where c.miembro_id = p_miembro;
  if v_m.id is null or v_c.cumple_dia is null or v_c.cumple_permiso_en is null
     or not exists (select 1 from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol in ('socio', 'referente') and r.estado = 'activo') then
    raise exception 'Ese miembro ya no está en la lista: recargá el Inicio' using errcode = 'P0001';
  end if;
  if v_c.telefono is null then
    raise exception 'Ese miembro no tiene WhatsApp cargado' using errcode = 'P0001';
  end if;
  v_f := public.club_cumple_proximo(v_c.cumple_dia, v_c.cumple_mes, p_hoy);
  if v_f > p_hoy + v_cfg.dias_antes then
    raise exception 'Ese miembro ya no está en la lista: recargá el Inicio' using errcode = 'P0001';
  end if;
  insert into public.club_cumple_envios (miembro_id, anio, location_id, enviado_por)
  values (p_miembro, extract(year from v_f)::int, p_location, auth.uid())
  on conflict (miembro_id, anio) do nothing;
  if not found then
    raise exception 'Ya se le mandó el saludo de cumpleaños de este año' using errcode = 'P0001';
  end if;
  perform public.club_auditar('cumple_enviar', 'club_cumple_envios', p_miembro, null,
                              jsonb_build_object('anio', extract(year from v_f)::int, 'local', p_location));
  return public.club_cumple_cfg_json(v_cfg) || jsonb_build_object(
    'nombre', v_m.nombre, 'whatsapp', v_c.telefono, 'cumple', v_f,
    'desde', v_f - v_cfg.dias_antes, 'hasta', v_f + v_cfg.dias_despues,
    -- ronda 3: el saludo de un referente no habla del Local Club ni del QR de socio
    'es_socio', exists (select 1 from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol = 'socio' and r.estado = 'activo'));
end;
$$;
revoke all on function public.club_cumple_marcar(uuid, text, date) from public, anon, authenticated;

-- ── Permisos: anon solo las dos públicas; el resto, authenticated (cada una exige su rol) ─────
revoke all on function public._club_negocio_gerencia(uuid)                    from public, anon, authenticated;
revoke all on function public._club_referente_validar(jsonb, boolean)          from public, anon, authenticated;
revoke all on function public._club_nombre_palabras(text)                     from public, anon, authenticated;
revoke all on function public._club_nombres_coinciden(text, text)             from public, anon, authenticated;
revoke all on function public.club_negocio_reasignacion_deshacer(bigint)      from public, anon, authenticated;
revoke all on function public._club_referente_crear(text, uuid, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.club_referente_alta(jsonb, uuid, text)           from public, anon, authenticated;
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
grant execute on function public.club_referente_alta(jsonb, uuid, text)           to authenticated;
grant execute on function public.club_negocio_reasignacion_deshacer(bigint)      to authenticated;

commit;
