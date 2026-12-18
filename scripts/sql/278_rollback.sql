-- Rollback de la 278: el portal del anfitrión deja de traer `negocio`. Vuelve club_portal a la de la 182 byte a byte
-- (cuerpo, comentario y permisos). Nada de datos que devolver (la 278 no tiene tablas ni columnas). club-web sin la 278
-- sigue andando: sin `negocio`, la tarjeta usa el nombre de la persona (como antes).
-- No toca el ledger (R14, supabase/rollbackLedger.test.ts): en PROD la vuelta atrás se aplica como migración NUEVA y la
-- fila y el .sql de la 278 se quedan (regla 10). Solo en STAGING, para volver a aplicar la 278 tal cual, después se
-- borra a mano su fila: delete from supabase_migrations.schema_migrations where version = '278';
begin;

do $guarda278r$
begin
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.club_portal(text)')) is distinct from '604e4af69161af98c37a808de8d44118' then
    raise exception '278r: club_portal no es la de la 278 (md5): se para sin tocar nada';
  end if;
end
$guarda278r$;

-- club_portal: la de la 182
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
  end if;
  return v_j;
end;
$$;
comment on function public.club_portal(text) is
  '167 + 179 + 180 + 182: envoltorio de club_portal_datos + la clave `resena` ({url, local} o null) + `socio.reserva_url` '
  '(el OpenTable del local del socio, de club_config.reserva_url, tal cual, o null) + `reserva_url` arriba, solo para el '
  'anfitrión (el mismo link de su local, o null). El resto del portal se cambia en club_portal_datos.';
revoke all on function public.club_portal(text) from public, anon, authenticated;
grant execute on function public.club_portal(text) to anon, authenticated;

commit;
