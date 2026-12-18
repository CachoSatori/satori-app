-- ╔══════════════════════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 278 — El portal del anfitrión trae el nombre de SU negocio (para la tarjeta QR, IDEA A-008)                      ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⚠ Lleva firma: esquema. Seguimiento de la IDEA A-008 (#574, tarjeta QR del referente). En la app, la ficha del manager
-- arma la tarjeta con el nombre del NEGOCIO del referente (club_miembros.negocio_id → club_negocios.nombre; si no tiene,
-- su nombre). El portal (club-web, /p/<token>) no recibía ese dato y ponía el nombre de la persona: la misma tarjeta salía
-- distinta según quién la bajara.
--
-- ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
--  1. club_portal: la de la 182 byte a byte + la clave de arriba `negocio` SOLO cuando la persona es anfitrión
--     (`anfitrion` = true, la misma condición que `reserva_url` de la 182). Valor: club_negocios.nombre del negocio del
--     miembro, tal cual (el mismo dato que usa la ficha del manager, sin filtrar por `activo`, igual que la ficha); sin
--     negocio → null. A quien no es anfitrión (socio puro) no le llega ninguna clave nueva: su portal queda idéntico.
--
-- ── LO QUE NO TOCA ───────────────────────────────────────────────────────────────────────────────────────────────
--  · Ni tablas, ni columnas, ni datos, ni plata, ni sagrados, ni canje, ni saldos, ni club_resolver__nucleo, ni
--    club_portal_datos. Ningún dato personal nuevo para terceros: el anfitrión ve el nombre de su propio negocio, el
--    mismo que va impreso en su tarjeta.
--  · Ni permisos: club_portal sigue con EXECUTE para anon/authenticated (como hoy), mismo portón x-club-web
--    (club_portal_datos), SECURITY DEFINER y `search_path = public, pg_temp`. Ninguna función nueva.
--  · Compatible hacia atrás: el club-web de prod ignora la clave nueva (sigue con el nombre de la persona).
--
-- Guarda: aborta sin tocar nada si la 278 ya está en el ledger, si falta la 277, o si club_portal no es la de la 182
-- (md5 del cuerpo 1b716215bc1672973bcbc687823e049c, igual en el repo y en staging el 18-dic). Sin pg_net.
-- Pruebas: scripts/sql/278_pruebas.sql (+ 278_pruebas.py; transacción descartada). Rollback: scripts/sql/278_rollback.sql.
begin;

do $guarda278$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '278') then
    raise exception '278: la 278 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '277') then
    raise exception '278: falta la 277 en el ledger: se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.club_portal(text)')) is distinct from '1b716215bc1672973bcbc687823e049c' then
    raise exception '278: club_portal no es la esperada (md5 de la 182): se para sin tocar nada';
  end if;
  if to_regprocedure('public.club_portal_datos(text)') is null or to_regclass('public.club_negocios') is null then
    raise exception '278: faltan club_portal_datos (167) o club_negocios (150)';
  end if;
end
$guarda278$;

-- ── 1. Portal: + `negocio` arriba para el anfitrión ─────────────────────────────────────────────────────────────
create or replace function public.club_portal(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_j   jsonb;
  v_id  uuid;
  v_loc text;
  v_r   record;
  v_url text;
  v_neg text;
begin
  v_j := public.club_portal_datos(p_token);   -- portón, formato del token y socio activo: igual que siempre
  select m.id, m.location_id into v_id, v_loc from public.club_miembros m
   where m.token_portal = lower(btrim(coalesce(p_token, ''))) and m.estado = 'activo';
  select * into v_r from public.club_resena_socio_toca(v_id) limit 1;
  -- 167: la reseña de Google del local de la última visita, cada N visitas con beneficio (a todos, sin premio)
  v_j := v_j || jsonb_build_object('resena', case when v_r.url is not null
                                                  then jsonb_build_object('url', v_r.url, 'local', v_r.local_nombre) end);
  -- 179/180: el OpenTable del local de la persona (Club → Locales), tal cual; sin link o no OpenTable → null
  select g.reserva_url into v_url from public.club_config g
   where g.location_id = v_loc and public.club_reserva_url_ok(g.reserva_url);
  -- 179/180: «Reservar» de «Mi Club» (socio)
  if jsonb_typeof(v_j->'socio') = 'object' then
    v_j := jsonb_set(v_j, '{socio,reserva_url}', coalesce(to_jsonb(v_url), 'null'::jsonb));
  end if;
  -- 182: «Reservar una mesa» de la pestaña del anfitrión, para TODO anfitrión (sea socio o no). Solo al anfitrión.
  if v_j->'anfitrion' = 'true'::jsonb then
    v_j := v_j || jsonb_build_object('reserva_url', v_url);
    -- 278: el nombre de SU negocio para la tarjeta QR (el mismo de la ficha del manager); sin negocio → null
    select n.nombre into v_neg from public.club_miembros m join public.club_negocios n on n.id = m.negocio_id
     where m.id = v_id;
    v_j := v_j || jsonb_build_object('negocio', v_neg);
  end if;
  return v_j;
end;
$$;
comment on function public.club_portal(text) is
  '167 + 179 + 180 + 182 + 278: envoltorio de club_portal_datos + la clave `resena` ({url, local} o null) + `socio.reserva_url` '
  '(el OpenTable del local del socio, de club_config.reserva_url, tal cual, o null) + `reserva_url` y `negocio` arriba, solo '
  'para el anfitrión (el link de su local y el nombre de su negocio, o null). El resto del portal se cambia en club_portal_datos.';
revoke all on function public.club_portal(text) from public, anon, authenticated;
grant execute on function public.club_portal(text) to anon, authenticated;

-- Verificación (si algo no quedó como se espera, aborta y no queda nada)
do $$
begin
  if not has_function_privilege('anon', 'public.club_portal(text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.club_portal(text)', 'EXECUTE') then
    raise exception '278: club-web tiene que poder llamar a club_portal';
  end if;
  if has_function_privilege('anon', 'public.club_portal_datos(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.club_portal_datos(text)', 'EXECUTE') then
    raise exception '278: las internas no se abren a la API';
  end if;
  if not (select prosecdef from pg_proc where oid = 'public.club_portal(text)'::regprocedure)
     or (select proconfig from pg_proc where oid = 'public.club_portal(text)'::regprocedure) is distinct from array['search_path=public, pg_temp'] then
    raise exception '278: club_portal sigue SECURITY DEFINER con search_path = public, pg_temp';
  end if;
end
$$;

commit;
