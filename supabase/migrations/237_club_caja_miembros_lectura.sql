-- 237 (bloque operacion2) · Club en la Caja: pestaña «Miembros» de solo lectura para cajero, manager y owner.
--
-- Decisión del dueño (7-dic): en la Caja, una pestaña «Miembros» con la lista y la ficha del Club en SOLO LECTURA
-- (roles, estado, saldo; WhatsApp enmascarado) y «Solicitudes para atender en caja» con el botón «Sumar como socio»
-- (236). Solo del local de la caja.
--
-- ── POR QUÉ HACE FALTA UNA MIGRACIÓN ────────────────────────────────────────────────────────────
--   · El RLS de club_miembros / club_saldos / club_miembro_roles deja leer al cajero, pero de TODOS los locales (el
--     filtro por local de la 176 es solo para el manager). El filtro tiene que estar en la base, no en la pantalla.
--   · El WhatsApp vive en club_miembros_contacto, que solo lee owner/manager (y por club_miembro_contacto, con rastro).
--     El cajero no tiene cómo ver ni los últimos 4, y no se le abre la tabla.
--   · club_socio_solicitudes_abiertas() es solo owner/manager (150): el cajero recibe 42501.
--   No se abre ninguna política ni grant de tabla. Se suman DOS funciones nuevas, de solo lectura de datos del Club:
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────
--   club_caja_miembros(p_location) (NUEVA, SECURITY DEFINER, search_path fijo):
--   · Roles: owner, manager y cajero; el resto (contador, salonero, bartender, cocina…) 42501 «Sin permiso».
--   · Local: p_location tiene que estar en mis_locales() del usuario (puede_ver_local); si no, 42501 «Sin permiso en ese
--     local». Devuelve SOLO las fichas con location_id = p_location. Sin local → 42501 (nunca «todos»).
--   · Columnas: id, nombre, tipo, estado, negocio_id, negocio, roles [{rol, estado}], saldo (personas, créditos,
--     próximo medio crédito, última actividad) y wa_ultimos4 (los últimos 4 dígitos del WhatsApp, o null).
--     NUNCA el WhatsApp completo, el correo, el código del QR, el token del portal ni el del pase.
--   · Rastro: como toda lectura de datos personales del Club (LC-PRIV), deja una fila «caja_miembros_listar» en
--     club_auditoria (quién, local y cuántas filas; sin nombres ni dígitos). Por eso es VOLATILE.
--     UNA fila por persona y local cada 12 h (patrón de club_auditar_lectura, 161): si el mismo usuario ya dejó la fila
--     de ese local en las últimas 12 h, no deja otra (la pestaña se abre muchas veces por turno). 12 h = un turno de
--     caja largo y la misma ventana que la 161/162: el rastro sigue diciendo quién miró la lista de qué local en cada
--     turno, y crece a lo sumo 2 filas por persona, local y día. Un candado por (usuario, local) en la transacción
--     evita dos filas por dos aperturas simultáneas. No llama a club_auditar_lectura: esa marca por id de apertura
--     (objeto_id uuid) y acá la clave es el local (texto, en despues->>'location'); no se reemplaza nada.
--   club_caja_solicitudes_socio(p_location) (NUEVA, SECURITY DEFINER, STABLE, search_path fijo):
--   · Las mismas columnas que club_socio_solicitudes_abiertas() (miembro_id, nombre, estado_socio, creada_en), mismos
--     roles y mismo control de local que la de arriba; solo solicitudes abiertas de fichas de ese local. Sin contacto.
--
-- ── LO QUE NO TOCA ─────────────────────────────────────────────────────────────────────────────
--   · Ninguna tabla, política, grant de tabla ni función existente (no reemplaza nada: R13 no aplica). No escribe
--     cash_movements (I5) ni ninguna tabla del Club salvo la fila de auditoría.
--   · «Sumar como socio» sigue siendo club_socio_sumar_rol (236), con sus garantías.
--
-- Vuelta atrás: scripts/sql/237_rollback.sql. Pruebas: scripts/sql/237_pruebas.sql (+ .py), en transacción descartada.
begin;

do $$
begin
  if to_regprocedure('public.puede_ver_local(text)') is null or to_regprocedure('public.club_auditar(text,text,uuid,jsonb,jsonb)') is null
     or to_regclass('public.club_saldos') is null or to_regclass('public.club_socio_solicitudes') is null then
    raise exception '237: falta la 091 o la 150 (puede_ver_local / club_auditar / club_saldos / club_socio_solicitudes)';
  end if;
  if to_regprocedure('public.club_caja_miembros(text)') is not null or to_regprocedure('public.club_caja_solicitudes_socio(text)') is not null then
    raise exception '237: ya existe club_caja_miembros o club_caja_solicitudes_socio: se para sin tocar nada';
  end if;
end $$;

create function public.club_caja_miembros(p_location text)
returns table (id uuid, nombre text, tipo text, estado text, negocio_id uuid, negocio text, roles jsonb,
               personas int, creditos numeric, personas_proximo_credito int, ultima_actividad timestamptz, wa_ultimos4 text)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol public.user_role := public.get_my_role();
  v_n   int;
begin
  if v_rol is null or v_rol not in ('owner','manager','cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_location is null or not public.puede_ver_local(p_location) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  return query
    select m.id, m.nombre, m.tipo::text, m.estado::text, m.negocio_id, n.nombre,
           coalesce((select jsonb_agg(jsonb_build_object('rol', r.rol, 'estado', r.estado) order by r.rol)
                       from public.club_miembro_roles r where r.miembro_id = m.id), '[]'::jsonb),
           coalesce(s.personas, 0)::int, coalesce(s.creditos, 0)::numeric, s.personas_proximo_credito::int, s.ultima_actividad,
           (select case when length(d) >= 4 then right(d, 4) end
              from (select regexp_replace(c.telefono, '\D', '', 'g') d from public.club_miembros_contacto c
                     where c.miembro_id = m.id) x)
      from public.club_miembros m
      left join public.club_negocios n on n.id = m.negocio_id
      left join public.club_saldos s on s.miembro_id = m.id
     where m.location_id = p_location
     order by m.nombre;
  get diagnostics v_n = row_count;
  -- rastro: una fila por persona y local cada 12 h (patrón 161; índice club_auditoria_actor_accion_idx)
  perform pg_advisory_xact_lock(hashtextextended('club_caja_miembros:' || auth.uid()::text || ':' || p_location, 0));
  if not exists (select 1 from public.club_auditoria a
                  where a.actor = auth.uid() and a.accion = 'caja_miembros_listar'
                    and a.despues->>'location' = p_location and a.en > now() - interval '12 hours') then
    perform public.club_auditar('caja_miembros_listar', 'club_miembros', null, null,
                                jsonb_build_object('location', p_location, 'filas', v_n));
  end if;
end;
$$;
revoke all on function public.club_caja_miembros(text) from public, anon, authenticated;
grant execute on function public.club_caja_miembros(text) to authenticated;
comment on function public.club_caja_miembros(text) is
  '237: lista del Club para la pestaña Miembros de la Caja (solo lectura). Owner, manager y cajero; solo fichas del local pedido, que tiene que ser suyo. WhatsApp: solo los últimos 4; sin token ni código. Deja rastro «caja_miembros_listar» (una fila por persona y local cada 12 h).';

create function public.club_caja_solicitudes_socio(p_location text)
returns table (miembro_id uuid, nombre text, estado_socio text, creada_en timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_rol public.user_role := public.get_my_role();
begin
  if v_rol is null or v_rol not in ('owner','manager','cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_location is null or not public.puede_ver_local(p_location) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  return query
    select q.miembro_id, m.nombre, coalesce(r.estado::text, 'sin rol de socio'), q.creada_en
      from public.club_socio_solicitudes q
      join public.club_miembros m on m.id = q.miembro_id
      left join public.club_miembro_roles r on r.miembro_id = q.miembro_id and r.rol = 'socio'
     where q.atendida_en is null and m.location_id = p_location
     order by q.creada_en;
end;
$$;
revoke all on function public.club_caja_solicitudes_socio(text) from public, anon, authenticated;
grant execute on function public.club_caja_solicitudes_socio(text) to authenticated;
comment on function public.club_caja_solicitudes_socio(text) is
  '237: «Solicitudes para atender en caja» en la Caja. Owner, manager y cajero; solo fichas del local pedido, que tiene que ser suyo. Sin contacto.';

do $$
begin
  if has_function_privilege('anon', 'public.club_caja_miembros(text)', 'execute')
     or has_function_privilege('anon', 'public.club_caja_solicitudes_socio(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.club_caja_miembros(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.club_caja_solicitudes_socio(text)', 'execute') then
    raise exception '237: los permisos no quedaron como se esperaba';
  end if;
end $$;

commit;
