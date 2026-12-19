-- 290 · Club: aviso de privacidad v1.4 y la invitación grupal en el Tablero y el reporte del mes (cola (6), 19-dic).
--   1. Aviso v1.4 (ES/EN): «Sus derechos» ya no habla de cargar ni de cambiar el cumpleaños «desde el portal» (el mismo
--      aviso lo aceptan los referentes, y su portal no lo permite): «Para agregar o corregir su cumpleaños, o retirar el
--      permiso, escríbanos». Huellas en club_avisos_privacidad (las de club-web/src/config.ts), default y locales v1.3 →
--      v1.4. Quien aceptó v1.3 queda con v1.3 en su fila: la base solo exige la versión vigente en un alta nueva.
--   2. club_invitaciones_grupales_mes(mes, local): la invitación grupal de la 283 (vive en club_invitacion_usos, no en
--      club_movimientos) como una línea propia del Tablero y del reporte mensual: invitaciones ganadas por la meta del mes,
--      usos del mes (vigentes; los deshechos aparte), personas, créditos y su monto, y la venta COBRADA de sus facturas
--      (neta − regalía, la misma regla que club_tablero_mes). Para no contarla dos veces: dice cuántas de esas facturas
--      (y cuánta venta) YA entran en la «venta respaldada» del Tablero por otro motivo (socio, cupón o canje; la misma
--      regla de cruce que club_tablero_mes, CTE «reg»). Si se cambia una, se cambia la otra.
--      Permisos como club_tablero_mes (owner, manager de sus locales, contador); deja rastro en club_auditoria.
--   3. club_cumple_preparar(miembro, local) (ronda 2 del verificador): lo mismo que devuelve club_cumple_enviar (nombre,
--      WhatsApp, beneficio y ventana) SIN marcar «enviado». El Inicio arma el WhatsApp con esto y marca con
--      club_cumple_enviar recién cuando la pestaña de WhatsApp sigue abierta, o cuando la persona confirma «¿Se abrió
--      WhatsApp? Marcar enviado» (PWA del iPhone, que no abre pestañas). Mismas reglas que club_cumple_marcar (279):
--      si se cambia una, se cambia la otra. Si ya se mandó este año, el mismo error. Owner y manager del local; queda en
--      club_auditoria (devuelve un teléfono).
--   Ronda 2: «ya en la venta respaldada» mira si la factura entra en el Tablero de SU mes (no solo del mes pedido): un
--      uso del último día con la factura cerrada pasada la medianoche no suma de más.
-- No reemplaza funciones; no toca club_tablero_mes, club_reporte_mes ni sus cierres congelados; no escribe
-- club_movimientos, saldos ni cash_movements (I5). Sin pg_net. Vuelta atrás: scripts/sql/290_rollback.sql.

begin;

do $guarda290$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '290') then
    raise exception '290: la 290 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '283') then
    raise exception '290: falta la 283 (invitación grupal) en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from public.club_avisos_privacidad where version = 'v1.3') then
    raise exception '290: falta el aviso v1.3 (la 173): se para sin tocar nada';
  end if;
  if exists (select 1 from public.club_avisos_privacidad where version = 'v1.4'
              and (sha256_es, sha256_en) is distinct from
                  ('05b0c278ffe54b97fcb06beeed0bb22d8a7d14445ee4e1dd939710ccaa3f9002', 'e5751531b777baf3d453335f13f5df874e74bb60c8d8e4037f182aa3eac69d45')) then
    raise exception '290: ya hay un aviso v1.4 con otras huellas: se para sin tocar nada';
  end if;
  if to_regprocedure('public.club_invitaciones_grupales_mes(date,text)') is not null then
    raise exception '290: club_invitaciones_grupales_mes ya existe: se para sin tocar nada';
  end if;
  if to_regprocedure('public.club_cumple_preparar(uuid,text)') is not null then
    raise exception '290: club_cumple_preparar ya existe: se para sin tocar nada';
  end if;
  if to_regprocedure('public.club_cumple_marcar(uuid,text,date)') is null then
    raise exception '290: falta club_cumple_marcar (la 173/279): se para sin tocar nada';
  end if;
  if to_regprocedure('public.club_cruce_facturas(text,jsonb,text)') is null
     or to_regprocedure('public.club_puede_ver_local(text)') is null then
    raise exception '290: faltan club_cruce_facturas o club_puede_ver_local: se para sin tocar nada';
  end if;
end
$guarda290$;

-- ── 1. Aviso v1.4 ────────────────────────────────────────────────────────────────────────────────────────────────
insert into public.club_avisos_privacidad (version, sha256_es, sha256_en) values
  ('v1.4', '05b0c278ffe54b97fcb06beeed0bb22d8a7d14445ee4e1dd939710ccaa3f9002', 'e5751531b777baf3d453335f13f5df874e74bb60c8d8e4037f182aa3eac69d45')
on conflict (version) do nothing;   -- club_avisos_privacidad es de solo inserción: tras una vuelta atrás la fila queda
alter table public.club_config alter column aviso_privacidad_version set default 'v1.4';
update public.club_config set aviso_privacidad_version = 'v1.4' where aviso_privacidad_version = 'v1.3';

-- ── 2. La invitación grupal del mes ──────────────────────────────────────────────────────────────────────────────
create function public.club_invitaciones_grupales_mes(p_mes date, p_location text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol public.user_role := public.get_my_role();
  v_mes date;
  v_ini timestamptz;
  v_fin timestamptz;
  r     jsonb;
begin
  -- Como club_tablero_mes: rol primero (antes de decir si el local existe), después el local y si lo puede ver.
  if v_rol is null or v_rol not in ('owner','manager','contador') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_mes is null then
    raise exception 'Mes no válido' using errcode = 'P0001';
  end if;
  p_location := public.club_local(p_location, false);
  if not public.club_puede_ver_local(p_location) then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  v_mes := date_trunc('month', p_mes)::date;
  v_ini := v_mes::timestamp at time zone 'America/Costa_Rica';
  v_fin := (v_mes + interval '1 month')::timestamp at time zone 'America/Costa_Rica';

  with
  -- Usos del mes (hora CR del uso); los deshechos por el owner no cuentan (van aparte)
  u as (
    select x.* from public.club_invitacion_usos x
     where x.location_id = p_location and x.usada_en >= v_ini and x.usada_en < v_fin),
  -- Facturas cerradas de los usos vigentes (el cruce de siempre: pos_ref o número de factura)
  uf as (
    select distinct t.id, coalesce(t.regalia_crc, 0) as regalia
      from u cross join lateral unnest(public.club_cruce_facturas(p_location, u.pos_ref, u.factura_pos)) as c(tid)
      join public.pos_ndf_tickets t on t.id = c.tid and t.local = p_location and t.estado = 'C'
     where u.deshecho_en is null),
  neta as (
    select l.ticket_id, sum(l.monto) filter (where l.familia is null or l.familia not in (6, 17, 20)) as neta
      from public.pos_ndf_ticket_lines l join uf on uf.id = l.ticket_id
     group by l.ticket_id),
  -- Las facturas que club_tablero_mes ya cuenta en la venta respaldada (su CTE «reg», mismas reglas). Ronda 2: la del
  -- Tablero de SU mes, no solo la del mes pedido (un uso del 31 a las 23:50 con la factura del 1.º a las 00:10 la cuenta el
  -- Tablero del mes siguiente; «reg» ya toma ±1 día).
  reg as (
    select x.tid
      from public.club_visitas_socio v
      cross join lateral unnest(public.club_cruce_facturas(v.location_id, v.pos_ref, null)) as x(tid)
     where v.location_id = p_location
       and v.registrada_en >= v_ini - interval '1 day' and v.registrada_en < v_fin + interval '1 day'
    union
    select x.tid
      from public.club_movimientos m
      left join public.club_cruces_manuales cm on cm.movimiento_id = m.id
      left join public.pos_ndf_tickets cm_t on cm_t.local = p_location and cm_t.numero_factura = cm.numero_factura
      cross join lateral unnest(case when cm_t.id is not null then array[cm_t.id]
                                     else public.club_cruce_facturas(p_location, m.pos_ref, m.factura_pos) end) as x(tid)
     where m.location_id = p_location and m.origen = 'app'
       and (m.tipo = 'canje' or (m.tipo = 'tarjeta' and m.cupon_id is not null))
       and (m.factura_pos is not null or m.pos_ref is not null)
       and m.fecha_visita >= v_ini - interval '1 day' and m.fecha_visita < v_fin + interval '1 day'),
  tablero as (
    select t.id from public.pos_ndf_tickets t
     where t.id in (select tid from reg where tid is not null)
       and t.local = p_location and t.estado = 'C'),
  fa as (
    select uf.id, greatest(coalesce(n.neta, 0) - uf.regalia, 0) as cobrada, (tb.id is not null) as ya_en_club
      from uf left join neta n on n.ticket_id = uf.id left join tablero tb on tb.id = uf.id)
  select jsonb_build_object(
    'mes', to_char(v_mes, 'YYYY-MM'), 'local', p_location,
    'ganadas', (select count(*) from public.club_invitaciones_grupales g where g.location_id = p_location and g.mes = v_mes),
    'usados', (select count(*) from u where deshecho_en is null),
    'deshechos', (select count(*) from u where deshecho_en is not null),
    'personas', (select coalesce(sum(integrantes), 0) from u where deshecho_en is null),
    'creditos', (select coalesce(sum(creditos), 0) from u where deshecho_en is null),
    'monto_crc', (select coalesce(round(sum(creditos * valor_credito_crc)), 0) from u where deshecho_en is null),
    'usos_sin_factura', (select count(*) from u where deshecho_en is null
                           and cardinality(coalesce(public.club_cruce_facturas(p_location, u.pos_ref, u.factura_pos), '{}'::uuid[])) = 0),
    'facturas', (select count(*) from fa),
    'venta_respaldada_crc', (select coalesce(round(sum(cobrada)), 0) from fa),
    'facturas_ya_en_club', (select count(*) from fa where ya_en_club),
    'venta_ya_en_club_crc', (select coalesce(round(sum(cobrada) filter (where ya_en_club)), 0) from fa)
  ) into r;

  perform public.club_auditar('ver_invitaciones_mes', 'club_invitaciones_grupales_mes', null, null,
    jsonb_build_object('mes', to_char(v_mes, 'YYYY-MM'), 'local', p_location));
  return r;
end;
$function$;

revoke all on function public.club_invitaciones_grupales_mes(date, text) from public, anon, authenticated;
grant execute on function public.club_invitaciones_grupales_mes(date, text) to authenticated;

-- ── 3. Cumpleaños: los datos del saludo sin marcar «enviado» ─────────────────────────────────────────────────────
create function public.club_cumple_preparar(p_miembro uuid, p_location text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_cfg public.club_cumple_config%rowtype;
  v_m   public.club_miembros%rowtype;
  v_c   public.club_miembros_contacto%rowtype;
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_f   date;
begin
  -- Como club_cumple_enviar (173): rol, después el local
  if public.get_my_role() is null or public.get_my_role() not in ('owner','manager') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  perform public.club_exigir_local(p_location);
  p_location := public.club_local(p_location, false);
  v_cfg := public.club_cumple_cfg(p_location);
  -- Las mismas reglas y mensajes que club_cumple_marcar (279), sin el insert
  if not v_cfg.activo then
    raise exception 'El beneficio de cumpleaños está apagado en este local (Club → Promociones)' using errcode = 'P0001';
  end if;
  select * into v_m from public.club_miembros m where m.id = p_miembro and m.location_id = p_location and m.estado = 'activo';
  select * into v_c from public.club_miembros_contacto c where c.miembro_id = p_miembro;
  if v_m.id is null or v_c.cumple_dia is null or v_c.cumple_permiso_en is null
     or not exists (select 1 from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol in ('socio', 'referente') and r.estado = 'activo') then
    raise exception 'Ese miembro ya no está en la lista: recargá el Inicio' using errcode = 'P0001';
  end if;
  if v_c.telefono is null then
    raise exception 'Ese miembro no tiene WhatsApp cargado' using errcode = 'P0001';
  end if;
  v_f := public.club_cumple_proximo(v_c.cumple_dia, v_c.cumple_mes, v_hoy);
  if v_f > v_hoy + v_cfg.dias_antes then
    raise exception 'Ese miembro ya no está en la lista: recargá el Inicio' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.club_cumple_envios e where e.miembro_id = p_miembro and e.anio = extract(year from v_f)::int) then
    raise exception 'Ya se le mandó el saludo de cumpleaños de este año' using errcode = 'P0001';
  end if;
  perform public.club_auditar('cumple_preparar', 'club_cumple_envios', p_miembro, null,
                              jsonb_build_object('anio', extract(year from v_f)::int, 'local', p_location));
  return public.club_cumple_cfg_json(v_cfg) || jsonb_build_object(
    'nombre', v_m.nombre, 'whatsapp', v_c.telefono, 'cumple', v_f,
    'desde', v_f - v_cfg.dias_antes, 'hasta', v_f + v_cfg.dias_despues,
    'es_socio', exists (select 1 from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol = 'socio' and r.estado = 'activo'));
end;
$function$;

revoke all on function public.club_cumple_preparar(uuid, text) from public, anon, authenticated;
grant execute on function public.club_cumple_preparar(uuid, text) to authenticated;

-- Verificación (si algo no quedó como se espera, aborta y no queda nada)
do $verifica290$
begin
  if exists (select 1 from public.club_config where aviso_privacidad_version = 'v1.3') then
    raise exception '290: los locales tienen que quedar con el aviso v1.4';
  end if;
  if has_function_privilege('anon', 'public.club_invitaciones_grupales_mes(date,text)', 'EXECUTE') then
    raise exception '290: anon no puede leer la invitación del mes';
  end if;
  if has_function_privilege('anon', 'public.club_cumple_preparar(uuid,text)', 'EXECUTE') then
    raise exception '290: anon no puede leer los datos del saludo de cumpleaños';
  end if;
end
$verifica290$;

commit;
