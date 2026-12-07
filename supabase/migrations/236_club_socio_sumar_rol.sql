-- 236 (bloque operacion2) · Club: «Sumar como socio» a un miembro que YA está en el Club con otro rol (referente,
-- concierge o equipo), con las mismas garantías del alta de un socio en caja.
--
-- ⚠ Toca esquema (una función nueva del Club): no se mergea sin la firma del dueño. 235 es del #474: por eso 236.
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────────────────────────
-- Hoy un anfitrión que quiere ser socio solo entra por «Nuevo socio del Local Club» escribiendo SU MISMO WhatsApp (la base
-- reusa la persona por teléfono). Y las «Solicitudes para atender en caja» de una persona «sin rol de socio» (llenó la
-- autoalta con un número que ya era de un anfitrión) no tenían botón para resolverse. Ahora, desde la ficha, desde el
-- escaneo del QR del anfitrión o desde la solicitud: «Sumar como socio».
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────
--  club_socio_sumar_rol(miembro, verifico_residencia, mayor_edad, location) (NUEVA, SECURITY DEFINER):
--   · Permisos: owner; manager SOLO si la ficha es de su local (club_exigir_local_de, «Ficha de otro local») y el local de
--     la caja también (club_exigir_local). Cajero, contador, salonero y anon: 42501. Rol leído con get_my_role()
--     (null si el usuario está inactivo).
--   · Exige las dos casillas: «verifiqué que es local» (nunca un número de documento) y «es mayor de 18».
--   · La persona tiene que estar activa y tener un rol de anfitrión ACTIVO. Si ya es socio (activo) o tiene el alta de
--     socio pendiente (autoalta: va por «Validar socio»), se frena con un mensaje para la caja. Un rol de socio dado de
--     baja (por gerencia o por el propio socio desde el portal) vuelve: la persona está en caja y lo pide en persona,
--     igual que hoy por «Nuevo socio».
--   · El rol de socio queda ACTIVO PROVISIONAL (club_socio_provisional, la misma del alta en caja: registrado_por =
--     quien lo carga, los días del local de la caja) y lo confirma alguien DISTINTO con «Altas por confirmar»
--     (club_socio_confirmar, sin cambios). alta_por = 'caja' (como el alta en caja: el trigger de la edad de la 159/163
--     sigue de red), mayor_edad_en y la versión del aviso vigente del local.
--   · NO toca los otros roles ni la persona: ni club_miembros (tipo, estado, código, token del portal ni token del pase),
--     ni club_movimientos, ni saldos. Una comprobación al final lo verifica (roles de anfitrión, token del portal y
--     movimientos iguales que al empezar) y aborta si algo cambió. El link del portal NO cambia (el mismo portal muestra
--     las dos partes): la respuesta lo dice (`link_portal_cambia` = false) para que la pantalla avise.
--   · Las solicitudes abiertas de la persona quedan atendidas (club_socio_provisional) y se cuentan en la respuesta.
--   · Auditoría: «socio_sumar_rol» (quién y su rol los pone club_auditar) con el antes (estado del rol de socio y los
--     otros roles) y el después (local de la caja, días, casillas, solicitudes atendidas, link del portal).
--   · Multi-local: la ficha conserva su local; los días del provisional y la versión del aviso salen del local de la caja.
--
-- ── LO QUE NO TOCA ─────────────────────────────────────────────────────────────────────────────
--  Ninguna tabla, columna, policy ni dato existente; ninguna función existente (R13 no aplica). Ni plata ni
--  cash_movements (I5). No reporta en club_reporte_altas (cuenta «socio_alta_caja» de la auditoría): queda afuera.
--
-- Vuelta atrás: scripts/sql/236_rollback.sql. Pruebas: scripts/sql/236_pruebas.sql (+ 236_pruebas.py, con mutaciones).
begin;

do $$
begin
  if to_regprocedure('public.club_exigir_local_de(text)') is null or to_regprocedure('public.club_exigir_local(text)') is null
     or to_regprocedure('public.club_socio_provisional(uuid,integer)') is null
     or to_regprocedure('public.club_socio_confirmar(uuid,text)') is null then
    raise exception '236: falta la 150/170/172 (club_socio_provisional, club_socio_confirmar, club_exigir_local[_de]): se para sin tocar nada';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'club_miembro_roles' and column_name = 'mayor_edad_en') then
    raise exception '236: falta club_miembro_roles.mayor_edad_en (159): se para sin tocar nada';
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
  v_m      public.club_miembros%rowtype;
  v_r      public.club_miembro_roles%rowtype;
  v_hay    boolean;
  v_loc    text;
  v_cfg    public.club_config%rowtype;
  v_otros  jsonb;
  v_movs   jsonb;
  v_sol    int;
  v_hasta  timestamptz;
  v_tok    text;
begin
  -- 1. Quién: owner, o el manager de la ficha y de la caja. Nadie más.
  if v_rol is null or v_rol not in ('owner','manager') then
    raise exception 'Sin permiso: lo hace un owner o el manager del local' using errcode = '42501';
  end if;
  perform public.club_exigir_local_de((select m.location_id from public.club_miembros m where m.id = p_miembro));
  perform public.club_exigir_local(p_location);
  v_loc := public.club_local(p_location, true);
  select * into v_cfg from public.club_config where location_id = v_loc;

  -- 2. Las casillas, como en el alta en caja (nunca un número de documento).
  if coalesce(p_verifico_residencia, false) is not true then
    raise exception 'Falta «verifiqué que es local»: confirmalo antes de sumarlo como socio' using errcode = 'P0001';
  end if;
  if coalesce(p_mayor_edad, false) is not true then
    raise exception 'Falta «es mayor de 18»: preguntale y marcá la casilla (el Local Club es solo para mayores)' using errcode = 'P0001';
  end if;

  -- 3. La persona: activa, con un rol de anfitrión activo y sin rol de socio vigente.
  select * into v_m from public.club_miembros where id = p_miembro for update;
  if not found or v_m.estado <> 'activo' then
    raise exception 'No se encontró la cuenta activa: buscala de nuevo' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.club_miembro_roles
                  where miembro_id = p_miembro and rol in ('referente','concierge_pm','equipo') and estado = 'activo') then
    raise exception 'No tiene otro rol activo en el Club: dalo de alta desde «Nuevo socio del Local Club»' using errcode = 'P0001';
  end if;
  select * into v_r from public.club_miembro_roles where miembro_id = p_miembro and rol = 'socio' for update;
  v_hay := found;
  if v_hay and v_r.estado = 'activo' then
    raise exception 'Ya es socio del Local Club' using errcode = 'P0001';
  end if;
  if v_hay and v_r.estado = 'pendiente' then
    raise exception 'Tiene el alta de socio pendiente: validala con «Validar socio» (escaneá su QR de socio)' using errcode = 'P0001';
  end if;

  -- foto de lo que NO se toca (se compara al final)
  select coalesce(jsonb_agg(jsonb_build_object('rol', r.rol, 'estado', r.estado, 'desde', r.desde, 'validado_en', r.validado_en)
                            order by r.rol), '[]'::jsonb)
    into v_otros from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol <> 'socio';
  select jsonb_build_object('n', count(*), 'personas', coalesce(sum(x.personas), 0), 'creditos', coalesce(sum(x.creditos), 0))
    into v_movs from public.club_movimientos x where x.miembro_id = p_miembro;
  v_tok := v_m.token_portal;
  select count(*) into v_sol from public.club_socio_solicitudes where miembro_id = p_miembro and atendida_en is null;

  -- 4. El rol de socio (nuevo o el que estaba de baja), con la edad y el aviso vigente del local de la caja.
  if v_hay then
    update public.club_miembro_roles
       set estado = 'activo', alta_por = 'caja', desde = now(), actualizado_en = now(),
           validado_por = null, validado_en = null, confirmado_por = null, confirmado_en = null, provisional_hasta = null,
           mayor_edad_en = now(), aviso_version = v_cfg.aviso_privacidad_version, aviso_aceptado_en = now()
     where miembro_id = p_miembro and rol = 'socio';
  else
    insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por, mayor_edad_en, aviso_version, aviso_aceptado_en)
    values (p_miembro, 'socio', 'activo', 'caja', now(), v_cfg.aviso_privacidad_version, now());
  end if;
  -- activo provisional: registrado_por = quien lo carga; lo confirma otro (club_socio_confirmar). Atiende las solicitudes.
  perform public.club_socio_provisional(p_miembro, v_cfg.socio_provisional_dias);
  select provisional_hasta into v_hasta from public.club_miembro_roles where miembro_id = p_miembro and rol = 'socio';

  -- 5. Comprobación: los otros roles, sus movimientos y el portal quedaron como estaban.
  if (select coalesce(jsonb_agg(jsonb_build_object('rol', r.rol, 'estado', r.estado, 'desde', r.desde, 'validado_en', r.validado_en)
                                order by r.rol), '[]'::jsonb)
        from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol <> 'socio') is distinct from v_otros
     or (select jsonb_build_object('n', count(*), 'personas', coalesce(sum(x.personas), 0), 'creditos', coalesce(sum(x.creditos), 0))
           from public.club_movimientos x where x.miembro_id = p_miembro) is distinct from v_movs
     or (select m.tipo from public.club_miembros m where m.id = p_miembro) is distinct from v_m.tipo then
    raise exception '236: sumar como socio cambió otro rol o sus créditos: no se guardó nada' using errcode = 'P0001';
  end if;

  perform public.club_auditar('socio_sumar_rol', 'club_miembro_roles', p_miembro,
                              jsonb_build_object('socio', case when v_hay then v_r.estado end, 'otros_roles', v_otros),
                              jsonb_build_object('estado', 'activo', 'local', v_loc, 'provisional_dias', v_cfg.socio_provisional_dias,
                                                 'verifico_residencia', true, 'mayor_edad', true, 'solicitudes_atendidas', v_sol,
                                                 'link_portal_cambia',
                                                 (select m.token_portal from public.club_miembros m where m.id = p_miembro) is distinct from v_tok));
  return jsonb_build_object('miembro_id', p_miembro, 'estado', 'activo', 'provisional_hasta', v_hasta,
                            'solicitudes_atendidas', v_sol,
                            'link_portal_cambia', (select m.token_portal from public.club_miembros m where m.id = p_miembro) is distinct from v_tok);
end;
$$;
revoke all on function public.club_socio_sumar_rol(uuid, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.club_socio_sumar_rol(uuid, boolean, boolean, text) to authenticated;
comment on function public.club_socio_sumar_rol(uuid, boolean, boolean, text) is
  '236: suma el rol de socio (activo provisional, lo confirma otro) a una persona con un rol de anfitrión activo. owner; manager solo de su local. No toca los otros roles, sus créditos ni el portal.';

do $$
begin
  if has_function_privilege('anon', 'public.club_socio_sumar_rol(uuid,boolean,boolean,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.club_socio_sumar_rol(uuid,boolean,boolean,text)', 'execute') then
    raise exception '236: los permisos no quedaron como se esperaba';
  end if;
end $$;

commit;
