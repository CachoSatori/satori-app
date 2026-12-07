-- 236 (bloque operacion2) · Club: «Sumar como socio» a un miembro que ya está en el Club con otro rol.
--
-- Decisión del dueño (7-dic): una persona que ya es referente, concierge o del equipo no tenía cómo sumar el rol de
-- socio del Local Club. Si se anotaba sola con su WhatsApp, quedaba en «Solicitudes para atender en caja» («socio: sin
-- rol de socio») y ninguna pantalla tenía un botón para atenderla: «Validar socio» exige el rol pendiente y «Nuevo
-- socio» pide tipear de nuevo nombre y WhatsApp (con un número distinto, crea otra ficha). En prod quedó una persona
-- con tres fichas (una de referente con historial y dos de socio).
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────
--   club_socio_sumar_rol(miembro, verifico_residencia, mayor_edad, location) (NUEVA, SECURITY DEFINER):
--   · Roles: owner, manager y cajero (los mismos que validan o dan de alta un socio hoy); el resto 42501 «Sin permiso».
--   · Manager: la caja tiene que ser de su local (club_exigir_local) y la ficha también (club_exigir_local_de).
--     Owner y cajero, sin filtro de local (igual que el alta y la validación en caja).
--   · Obligatorios, como el alta en caja: «verifiqué residencia» y «es mayor de 18». Nunca un documento.
--   · La persona tiene que estar activa y tener otro rol activo (referente, concierge_pm o equipo). Si ya es socio
--     (activo o pendiente) se rechaza con el mismo texto del alta; si su rol de socio estaba de baja, se rehace como un
--     alta en caja (igual que club_socio_crear).
--   · Mismas garantías que el alta en caja: queda ACTIVO PROVISIONAL (club_socio_provisional, sin cambios: registra
--     quién lo cargó, el plazo del local y marca atendida la solicitud abierta) y la confirma un manager u owner
--     distinto de quien lo cargó (club_socio_confirmar, sin cambios). Si nadie la confirma, vence y vuelve a pendiente
--     como cualquier alta provisional (club_socios_mantenimiento).
--   · Edad: club_socio_mayor_edad_registrar (sin cambios; deja su propia auditoría «socio_mayor_edad»). El trigger
--     diferido de edad (159) sigue de guardia.
--   · Aviso de privacidad: registra la versión vigente del local, como el alta en caja (CLAUDE-HALL-03).
--   · Auditoría: «socio_sumar_rol» con los otros roles, el plazo, si atendió una solicitud y si rehízo un rol de baja.
--
-- ── LO QUE NO TOCA ─────────────────────────────────────────────────────────────────────────────
--   · Los otros roles, sus créditos, movimientos, cupones y saldos: solo inserta (o rehace) la fila 'socio'.
--   · El link del portal (token_portal) NO cambia: es la misma persona y el mismo portal, que ahora también muestra
--     «Mi Club». No se devuelve el token (la caja no abre el portal de un anfitrión, como en la 156).
--     El trigger de roles (150) le pone su código de socio si no tenía (club_roles_codigo_socio).
--   · club_miembros.tipo sigue siendo el del anfitrión. No reemplaza ninguna función (R13 no aplica): llama a
--     club_socio_provisional y club_socio_mayor_edad_registrar, cuyas huellas se exigen abajo (md5 de prod, 7-dic).
--   · No fusiona fichas duplicadas (otro PR).
--
-- Vuelta atrás: scripts/sql/236_rollback.sql. Pruebas: scripts/sql/236_pruebas.sql (+ .py), en transacción descartada.
begin;

do $$
begin
  if to_regprocedure('public.club_exigir_local(text)') is null or to_regprocedure('public.club_exigir_local_de(text)') is null then
    raise exception '236: falta la 170/172 (club_exigir_local / club_exigir_local_de)';
  end if;
  if to_regprocedure('public.club_socio_provisional(uuid,integer)') is null
     or md5(pg_get_functiondef('public.club_socio_provisional(uuid,integer)'::regprocedure)) <> 'c6d12ebd26b2cedeac823d11bb60cd2d' then
    raise exception '236: club_socio_provisional no es la que se revisó (md5 c6d12ebd…): se para sin tocar nada';
  end if;
  if to_regprocedure('public.club_socio_mayor_edad_registrar(uuid,boolean,text)') is null
     or md5(pg_get_functiondef('public.club_socio_mayor_edad_registrar(uuid,boolean,text)'::regprocedure)) <> 'f1e9adfea49288a739083652f3faa9dc' then
    raise exception '236: club_socio_mayor_edad_registrar no es la que se revisó (md5 f1e9adfe…): se para sin tocar nada';
  end if;
  if to_regprocedure('public.club_socio_sumar_rol(uuid,boolean,boolean,text)') is not null then
    raise exception '236: ya existe club_socio_sumar_rol: se para sin tocar nada';
  end if;
end $$;

create function public.club_socio_sumar_rol(p_miembro uuid, p_verifico_residencia boolean, p_mayor_edad boolean,
                                            p_location text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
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
$$;
revoke all on function public.club_socio_sumar_rol(uuid, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.club_socio_sumar_rol(uuid, boolean, boolean, text) to authenticated;
comment on function public.club_socio_sumar_rol(uuid, boolean, boolean, text) is
  '236: suma el rol de socio (activo provisional, lo confirma otro manager u owner) a un miembro activo con otro rol. Owner, manager (su local) y cajero. No toca los otros roles ni el link del portal.';

do $$
begin
  if has_function_privilege('anon', 'public.club_socio_sumar_rol(uuid,boolean,boolean,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.club_socio_sumar_rol(uuid,boolean,boolean,text)', 'execute') then
    raise exception '236: los permisos no quedaron como se esperaba';
  end if;
end $$;

commit;
