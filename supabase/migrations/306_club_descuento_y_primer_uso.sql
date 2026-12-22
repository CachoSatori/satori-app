-- 306 (bloque operacion4) · Club: el control es el descuento de la factura y el alta se activa con el primer uso.
-- Decisiones del dueño, 22-dic:
--   1. Se elimina el control por artículo del PoS (LOCAL CLUB, INVITADO, PROMO CLUB): se marcaba mal y daba falsas alarmas.
--   2. Control único: descuento aplicado en la factura contra registro en la app (pos_descuentos_cruce, la 284). Una mesa
--      con el descuento del socio y sin registro se le asigna a un socio desde el mismo aviso: es una visita de ese día.
--   3. No hay validación del alta: el pendiente se activa solo en su primera visita, en la misma operación. El dueño acepta
--      que un turista se anote como local (se mide con scripts/sql/306_medir_un_solo_uso.sql; no hay otro control).
--   4. El alta del local no vence: ni la purga a 30 días ni el provisional de 7. El cupón del turista vence igual que antes.
--   5. Las altas pendientes anteriores al 22-dic (13 en prod) quedan activas: estuvieron en el restaurante y consumieron.
--
-- Cómo cambia lo que existe: las funciones largas se editan por reemplazo exacto sobre su cuerpo VIGENTE. Cada una se
-- compara antes con su huella (md5 del cuerpo sin espacios) y cada texto a reemplazar tiene que aparecer UNA vez: si algo
-- no coincide, se para sin tocar nada. Las huellas de después están en docs/pases/PASE-306-club-primer-uso.md.
--
-- No toca: valor ni cuenta de los créditos, club_movimientos, saldos, cash_movements (I5), cierres, sagrados, club-pase.
-- club_config conserva todas sus columnas. Sin pg_net. Vuelta atrás: scripts/sql/306_rollback.sql.

begin;
set local lock_timeout = '10s';

do $guarda306$
declare v text;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '306') then
    raise exception '306: ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '304') then
    raise exception '306: falta la 304 en el ledger: se para sin tocar nada';
  end if;
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._pos_descuento_facturas_del_pedido(text,text,timestamp with time zone)', '75b15ec7efb7777cf745d6fdaf5b6c2d'),
      ('public._pos_descuento_ticket(text,uuid,text)', '011837c1209563943819febdbd203df8'),
      ('public.club_cupon_contacto(text,jsonb)', 'b6dd005b88ae3ff266d6ec540780ddb7'),
      ('public.club_cupon_crear(text,jsonb)', '2505d4779bbd797d09c2ecb6c8c7fbf5'),
      ('public.club_excepciones__nucleo(date,date,text,text)', '7528f85739dafdedad83e36f23157190'),
      ('public.club_premios_generar(text)', '01fd83b6c4760f95d609afc7f4cbad15'),
      ('public.club_primeros90_alta(uuid)', '49c0bed4db8ee047d186babfa5c019b2'),
      ('public.club_primeros90_visitas(uuid,date,integer,date)', '5348372c841e7ee0708ce60ea40af767'),
      ('public.club_referente_autoalta_negocio(text,jsonb)', '14ef47f4f65085e1f3de9c954a3edaac'),
      ('public.club_reto_visita_con_factura(text,jsonb)', '9822d5aba8953af4937cbed6b2d30a7d'),
      ('public.club_socio_alta_caja__nucleo(text,text,text,boolean,text)', '22b73e417ac4586ddb957b168f15f415'),
      ('public.club_socio_autoalta(jsonb)', '172c183fe8dad8667bb6f1c86e99b3da'),
      ('public.club_socio_provisional(uuid,integer)', '6c136712772ed6c8cf682a1790645bd4'),
      ('public.club_socio_sumar_rol(uuid,boolean,boolean,text)', '9536bb891f683416c2e9453623340748'),
      ('public.club_socio_tope_comida(uuid,text,timestamp with time zone)', '3ed44f6e91f0fe718193c395845a7a10'),
      ('public.club_socio_validar__nucleo(uuid,boolean,text)', '03d3c5693516b7c8a7f55daf3dc3404e'),
      ('public.club_socio_visita_base(uuid,jsonb,uuid,text)', 'bd77fa32607c7fba43afd1f5e6e1a535'),
      ('public.club_socios_mantenimiento()', 'f0edcd6b17965580661f9389c9666099'),
      ('public.club_visita_canonica(text,jsonb,text)', 'd912295c4e424c6eb7cccb896642eb74'),
      ('public.club_visita_control(text,text,jsonb,text,uuid,integer)', '01983cc2353dc289f005bcae59c2cdb7'),
      ('public.pos_descuentos_cruce(text,date,date,text)', 'a3e46cd85119ed424743eaeec382543e')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '306: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
  if exists (select 1 from public.club_avisos_privacidad where version = 'v1.5'
              and (sha256_es, sha256_en) is distinct from
                  ('27ea15d65002ab3f3935e21b3297b7379f0c1e282c34d86dba7a4a3835d66aa5', '1bb019093196885b7e10f07f3aac24e3573ba84d4830aaa7022d455e0ddf61b3')) then
    raise exception '306: ya hay un aviso v1.5 con otras huellas: se para sin tocar nada';
  end if;
end $guarda306$;

-- Lo lento primero, leyendo: qué excepciones de las que se retiran están abiertas. Recién después se toman las tablas del
-- Club, así la caja espera lo menos posible.
create temp table ab306 on commit drop as
with
vf as materialized (   -- facturas cerradas que cruzan con una visita de socio, y la principal de cada visita
  select v.id as visita, v.location_id, v.estado_beneficio, public.club_cruce_facturas(v.location_id, v.pos_ref, null) as ids
    from public.club_visitas_socio v),
vt as materialized (select distinct x.tid from vf cross join lateral unnest(vf.ids) x(tid)),
mf as materialized (   -- ídem tarjetas y cupones (con la factura elegida a mano, si hay)
  select m.id, m.location_id, m.cupon_id,
         case when ct.id is not null then array[ct.id] else public.club_cruce_facturas(m.location_id, m.pos_ref, m.factura_pos) end as ids
    from public.club_movimientos m
    left join public.club_cruces_manuales cm on cm.movimiento_id = m.id
    left join public.pos_ndf_tickets ct on ct.local = m.location_id and ct.numero_factura = cm.numero_factura
   where m.origen = 'app' and m.tipo = 'tarjeta' and (m.factura_pos is not null or m.pos_ref is not null)),
mt as materialized (select distinct x.tid from mf cross join lateral unnest(mf.ids) x(tid)),
ab as (
  select distinct c.location_id, 'LC_SIN_REGISTRO'::text as tipo, 'lc:' || ltrim(t.numero_factura, '0') as ref
    from public.club_config c
    join public.pos_ndf_tickets t on t.local = c.location_id and t.estado = 'C'
     and (c.lc_excepciones_desde is null or t.fecha_registra >= c.lc_excepciones_desde::timestamp at time zone 'America/Costa_Rica')
    join public.pos_ndf_ticket_lines l on l.ticket_id = t.id and l.codigo_producto in (c.lc_articulo_codigo, c.lc_invitado_codigo)
   where c.club_activo and not exists (select 1 from vt where vt.tid = t.id)
  union all
  select vf.location_id, 'REGISTRO_LC_SIN_856', 'visita:' || vf.visita
    from vf join public.club_config c on c.location_id = vf.location_id and c.club_activo
   where vf.estado_beneficio = 'aplica' and cardinality(vf.ids) > 0
     and not exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = any(vf.ids)
                       and l.codigo_producto in (c.lc_articulo_codigo, c.lc_invitado_codigo))
  union all
  select distinct c.location_id, 'PROMO_SIN_CUPON', 'factura:' || ltrim(t.numero_factura, '0')
    from public.club_config c join public.pos_ndf_tickets t on t.local = c.location_id
    join public.pos_ndf_ticket_lines l on l.ticket_id = t.id and l.codigo_producto = c.promo_articulo_codigo
   where c.club_activo and not exists (select 1 from mt where mt.tid = t.id)
  union all
  select distinct mf.location_id, 'CUPON_SIN_PROMO', 'cupon:' || mf.cupon_id
    from mf join public.club_config c on c.location_id = mf.location_id and c.club_activo and c.promo_articulo_codigo is not null
   where mf.cupon_id is not null and cardinality(mf.ids) > 0
     and not exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = any(mf.ids) and l.codigo_producto = c.promo_articulo_codigo)
  union all
  select m.location_id, 'SOCIO_ALTA_SIN_CONFIRMAR', 'alta:' || r.miembro_id
    from public.club_miembro_roles r join public.club_miembros m on m.id = r.miembro_id
    join public.club_config c on c.location_id = m.location_id and c.club_activo
   where r.rol = 'socio' and r.registrado_por is not null and r.confirmado_en is null and r.estado in ('activo','pendiente'))
select * from ab;

-- Edita una función: cada par (viejo, nuevo) tiene que estar exactamente una vez. Conserva dueño, permisos y atributos.
create function pg_temp.editar(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '306: en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

-- ── 1. Datos nuevos ─────────────────────────────────────────────────────────────────────────────────────────────
alter table public.club_miembro_roles add column activado_uso_en timestamptz;
comment on column public.club_miembro_roles.activado_uso_en is
  '306: cuándo se activó sola el alta, con su primera visita. null = se activó de otra forma (caja, gerencia, regla de la 306).';
alter table public.club_config_global add column control_articulos_hasta timestamptz;
comment on column public.club_config_global.control_articulos_hasta is
  '306: hasta esta hora los artículos del PoS (LOCAL CLUB, INVITADO, PROMO CLUB) respaldaban un descuento. Desde acá, solo el registro en la app.';
update public.club_config_global set control_articulos_hasta = now();

comment on column public.club_config.lc_articulo_codigo is '306: ya no se pide ni controla nada; solo se usa para reconocer la línea de ₡0 si alguien la marca y para las cifras anteriores.';
comment on column public.club_config.lc_invitado_codigo is '306: ídem lc_articulo_codigo.';
comment on column public.club_config.promo_articulo_codigo is '306: ídem lc_articulo_codigo.';
comment on column public.club_config.socio_autoalta_purga_dias is '306: en desuso (el alta del local no vence).';
comment on column public.club_config.socio_provisional_dias is '306: en desuso (el alta no es provisional).';

-- ── 2. El alta: sin validación, sin provisional, sin purga ───────────────────────────────────────────────────────
-- Activa un alta pendiente por su primer uso. Devuelve si la activó esta llamada. Solo para funciones del Club.
create function public._club_socio_activar_uso(p_miembro uuid, p_location text, p_cuando timestamptz, p_via text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  -- quién la activó queda en la auditoría; validado_por no se llena: nadie validó nada (y ese campo topea premios)
  update public.club_miembro_roles
     set estado = 'activo', validado_en = coalesce(validado_en, now()), activado_uso_en = p_cuando, provisional_hasta = null,
         actualizado_en = now()
   where miembro_id = p_miembro and rol = 'socio' and estado = 'pendiente';
  if not found then return false; end if;
  update public.club_socio_solicitudes set atendida_en = now(), atendida_por = auth.uid()
   where miembro_id = p_miembro and atendida_en is null;
  perform public.club_auditar('socio_activado_uso', 'club_miembro_roles', p_miembro, jsonb_build_object('estado', 'pendiente'),
                              jsonb_build_object('estado', 'activo', 'via', p_via, 'location', p_location));
  return true;
end;
$function$;
revoke all on function public._club_socio_activar_uso(uuid, text, timestamptz, text) from public, anon, authenticated, service_role;

-- La usan el alta en caja, «Sumar como socio» y la validación de la app vieja: activo y sin vencimiento (p_dias ya no se mira).
create or replace function public.club_socio_provisional(p_miembro uuid, p_dias integer)
returns void
language sql
security definer
set search_path = public, pg_temp
as $function$
  update public.club_socio_solicitudes set atendida_en = now(), atendida_por = auth.uid()
   where miembro_id = p_miembro and atendida_en is null;
  update public.club_miembro_roles
     set estado = 'activo', verifico_residencia = true, registrado_por = auth.uid(), validado_por = auth.uid(), validado_en = now(),
         provisional_hasta = null, confirmado_por = null, confirmado_en = null, actualizado_en = now()
   where miembro_id = p_miembro and rol = 'socio';
$function$;

-- Queda para la app vieja (su botón «Validar socio») y para completar la edad de un alta que no la tenga.
create or replace function public.club_socio_validar__nucleo(p_miembro uuid, p_verifico_residencia boolean, p_location text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol public.user_role := public.get_my_role();
  v_r   public.club_miembro_roles%rowtype;
begin
  if v_rol is null or v_rol not in ('owner','manager','cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if coalesce(p_verifico_residencia, false) is not true then
    raise exception 'Falta «verifiqué residencia»: confirmá que es local antes de validar' using errcode = 'P0001';
  end if;
  perform public.club_local(p_location, true);   -- el local de la caja, encendido
  select * into v_r from public.club_miembro_roles where miembro_id = p_miembro and rol = 'socio' for update;
  if not found then raise exception 'No es socio: hacé el alta desde «Nuevo socio»' using errcode = 'P0001'; end if;
  if v_r.estado <> 'pendiente' then
    raise exception 'El socio no está pendiente: no hace falta validarlo' using errcode = 'P0001';
  end if;
  perform public.club_socio_provisional(p_miembro, null);
  perform public.club_auditar('socio_validar', 'club_miembro_roles', p_miembro, jsonb_build_object('estado', 'pendiente'),
                              jsonb_build_object('estado', 'activo'));
  return jsonb_build_object('miembro_id', p_miembro, 'estado', 'activo', 'provisional_hasta', null);
end;
$function$;
revoke all on function public.club_socio_validar__nucleo(uuid, boolean, text) from public, anon, authenticated;   -- como estaba: solo por su envoltorio

select pg_temp.editar('public.club_socio_alta_caja__nucleo(text,text,text,boolean,text)',
  $a$'Ya es socio (o tiene el alta pendiente): escaneá su QR o validalo desde ahí'$a$,
  $b$'Ya es socio (o tiene el alta pendiente): escaneá su QR y registrá la visita'$b$,
  $a$jsonb_build_object('verifico_residencia', true, 'provisional_dias', v_cfg.socio_provisional_dias)$a$,
  $b$jsonb_build_object('verifico_residencia', true)$b$,
  $a$'provisional_hasta', now() + make_interval(days => v_cfg.socio_provisional_dias)$a$,
  $b$'provisional_hasta', null::timestamptz$b$);
select pg_temp.editar('public.club_socio_sumar_rol(uuid,boolean,boolean,text)',
  $a$'Ya es socio (o tiene el alta pendiente): escaneá su QR de socio o validalo desde ahí'$a$,
  $b$'Ya es socio (o tiene el alta pendiente): escaneá su QR de socio y registrá la visita'$b$,
  $a$'verifico_residencia', true, 'provisional_dias', v_cfg.socio_provisional_dias,$a$,
  $b$'verifico_residencia', true,$b$,
  $a$'provisional_hasta', now() + make_interval(days => v_cfg.socio_provisional_dias)$a$,
  $b$'provisional_hasta', null::timestamptz$b$,
  $a$-- activo provisional + quién lo cargó$a$, $b$-- activo + quién lo cargó$b$);

-- La tarea diaria ya no vence provisionales ni borra altas. Siguen los contactos de ofertas y los premios.
create or replace function public.club_socios_mantenimiento()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  return jsonb_build_object('provisionales_vencidas', 0, 'autoaltas_purgadas', 0,   -- 306: el alta del local no vence
                            'contactos_ofertas_borrados', public.club_contactos_ofertas_purgar(),   -- (08-nov noche)
                            'premios', case when exists (select 1 from public.club_config c where c.club_activo) then public.club_premios_generar(null) else 0 end);
end;
$function$;

-- ── 3. La visita: el primer uso activa ──────────────────────────────────────────────────────────────────────────
select pg_temp.editar('public.club_socio_visita_base(uuid,jsonb,uuid,text)',
  $a$  v_tc    jsonb;   -- 181: tope por comida
$a$, $b$  v_tc    jsonb;   -- 181: tope por comida
  v_primera boolean := false;   -- 306: alta pendiente que se activa con esta visita
$b$,
  $a$  if v_r.estado = 'pendiente' then
    raise exception 'Socio pendiente: validalo primero (botón «Validar socio») y después registrá la visita' using errcode = 'P0001';
  end if;
$a$, $b$  v_primera := v_r.estado = 'pendiente';
  if v_primera and v_r.mayor_edad_en is null then
    raise exception 'Falta confirmar que es mayor de 18 años: el Local Club es solo para mayores de edad' using errcode = 'P0001';
  end if;
$b$,
  $a$  v_clave := coalesce(v_pos->>'visita', public.club_visita_canonica(v_loc, v_pos, null));
$a$, $b$  v_clave := coalesce(v_pos->>'visita', public.club_visita_canonica(v_loc, v_pos, null));
  -- 306: dos cajas con el mismo pedido y distinto socio esperan turno (antes las dos daban el beneficio). Primero la fila de
  -- la persona, en el orden en que la toman el cupón y la tarjeta: así no se traban entre sí.
  perform 1 from public.club_miembros where id = p_miembro for key share;
  if v_clave is not null then
    perform pg_advisory_xact_lock(hashtextextended('club_visita:' || v_loc || ':' || v_clave, 0));
  end if;
$b$,
  $a$      'articulo_lc', v_cfg.lc_articulo_codigo, 'repetida', false, 'promo', null,$a$,
  $b$      'articulo_lc', null, 'repetida', false, 'promo', null,$b$,
  $a$→ este va como invitado (857).$a$, $b$→ este va como invitado.$b$,
  $a$este socio va como invitado (marcá el ' || v_cfg.lc_invitado_codigo || '). El % se aplica una sola vez.'$a$,
  $b$este socio va como invitado. El % se aplica una sola vez.'$b$,
  $a$  if v_est in ('aplica','pendiente_configuracion') then
    v_avis := v_avis || to_jsonb(format('Acompañantes: el artículo %s (INVITADO) por cada uno.', v_cfg.lc_invitado_codigo));
    v_avis := v_avis || to_jsonb(format('Marcá el artículo %s (LOCAL CLUB) en la factura%s.', v_cfg.lc_articulo_codigo,
      case when jsonb_array_length(v_cort) > 0 then ' y la cortesía con su artículo de «CORTESÍA CLUB»' else '' end));
  end if;
$a$, $b$  if v_est in ('aplica','pendiente_configuracion') and jsonb_array_length(v_cort) > 0 then
    v_avis := v_avis || to_jsonb('Marcá la cortesía con su artículo de «CORTESÍA CLUB».'::text);
  end if;
  if v_primera then
    perform public._club_socio_activar_uso(p_miembro, v_loc, now(), 'qr');
  end if;
$b$,
  $a$'avisos', v_avis, 'articulo_lc', v_cfg.lc_articulo_codigo, 'repetida', false,$a$,
  $b$'avisos', v_avis, 'articulo_lc', null, 'repetida', false, 'primera_vez', v_primera,$b$);
select pg_temp.editar('public.club_socio_tope_comida(uuid,text,timestamp with time zone)',
  $a$puede ir como su invitado (857).'$a$, $b$puede ir como su invitado.'$b$);

-- Primeros 90 días: el plazo de un alta que se activó sola corre desde ese primer uso (que es su visita 1).
select pg_temp.editar('public.club_primeros90_alta(uuid)',
  $a$  select (r.desde at time zone$a$, $b$  select (greatest(r.activado_uso_en, r.desde) at time zone$b$);

-- ── 4. Donde se pedía el 856/857: alcanza con que la visita cruce con una factura cobrada ─────────────────────────
select pg_temp.editar('public.club_primeros90_visitas(uuid,date,integer,date)',
  $a$                       from public.club_config c
                       cross join lateral unnest(public.club_cruce_facturas(vs.location_id, vs.pos_ref, null)) x(tid)
                       join public.pos_ndf_tickets t on t.id = x.tid and t.estado = 'C'
                      where c.location_id = vs.location_id
                        and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id
                                      and l.codigo_producto in (c.lc_articulo_codigo, c.lc_invitado_codigo))))$a$,
  $b$                       from unnest(public.club_cruce_facturas(vs.location_id, vs.pos_ref, null)) x(tid)
                       join public.pos_ndf_tickets t on t.id = x.tid and t.estado = 'C'))$b$);
select pg_temp.editar('public.club_reto_visita_con_factura(text,jsonb)',
  $a$      from public.club_config c
      cross join lateral unnest(public.club_cruce_facturas(p_loc, p_pos, null)) x(tid)
      join public.pos_ndf_tickets t on t.id = x.tid and t.estado = 'C'
     where c.location_id = p_loc
       and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id
                     and l.codigo_producto in (c.lc_articulo_codigo, c.lc_invitado_codigo)))$a$,
  $b$      from unnest(public.club_cruce_facturas(p_loc, p_pos, null)) x(tid)
      join public.pos_ndf_tickets t on t.id = x.tid and t.estado = 'C')$b$);
select pg_temp.editar('public.club_premios_generar(text)',
  $a$-- CLUB COMPARTIDO (08-nov): el premio nace con la primera factura C con el 856/857 del referido en CUALQUIER local
-- encendido (con los códigos de ESE local) y queda con ese local;$a$,
  $b$-- CLUB COMPARTIDO (08-nov): el premio nace con la primera factura C que cruza con una visita del referido (306: sin
-- mirar artículos) en CUALQUIER local encendido y queda con ese local;$b$,
  $a$
           and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id
                         and l.codigo_producto in (c.lc_articulo_codigo, c.lc_invitado_codigo))$a$, '');

-- ── 5. El cruce de descuentos, en una función sin permisos que usan el aviso de caja y Excepciones ─────────────────
create function public._pos_descuentos_cruce_nucleo(p_location text, p_desde date, p_hasta date, p_turno text)
returns table (ticket_id uuid, numero_factura text, jornada date, hora timestamptz, turno text, area text, mesa text,
               total_crc numeric, descuento_crc numeric, pct numeric, banda text, tipo_probable text,
               registrado boolean, registro text, registro_id uuid, registro_exacto boolean)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_corte time := coalesce((select c.turno_corte from public.club_config c where c.location_id = p_location), time '16:00');
  v_ini   timestamptz := (p_desde::timestamp + interval '5 hours') at time zone 'America/Costa_Rica';
  v_fin   timestamptz := ((p_hasta + 1)::timestamp + interval '5 hours') at time zone 'America/Costa_Rica';
begin
  return query
  with tk as materialized (   -- 306: materializadas, para no recalcular el % y la banda por cada par factura-registro
    select t.id, t.numero_factura nf, public._pos_jornada(t.fecha_registra) j, t.fecha_registra fr,
           case when ((t.fecha_registra at time zone 'America/Costa_Rica')::time >= time '05:00'
                      and (t.fecha_registra at time zone 'America/Costa_Rica')::time < v_corte) then 'manana' else 'noche' end tu,
           public._pos_area_norm(coalesce(t.area_factura, t.area)) ar,
           public._pos_mesa_norm(coalesce(t.mesa_factura, t.mesa)) me,
           t.total_crc tot, t.descuento_crc d, t.pedido_abierto_en ab,
           public._pos_descuento_pct(t.total_crc, t.servicio_crc, t.iva_crc, t.descuento_crc) p
      from public.pos_ndf_tickets t
     where t.local = p_location and t.estado in ('C', 'R') and t.descuento_crc > 0
       and t.fecha_registra >= v_ini and t.fecha_registra < v_fin
  ),
  tb as materialized (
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
           (r.pr->>'hora')::timestamptz hora, case when r.pr->>'modo' = 'pedido' then (r.pr->>'abierto_en')::timestamptz end abre,
           case when r.tid is not null then array[r.tid]
                else coalesce(r.pids, '{}'::uuid[])   -- (284, ronda 3) el pedido escaneado cruza con su factura también en «R»
                     || case when r.pr is not null or r.fp is not null then public.club_cruce_facturas(p_location, r.pr, r.fp)
                             else '{}'::uuid[] end
                     -- 306: el registro del Club también, mientras la factura espera el cierre de caja («R»). Sin esto, una
                     -- factura sin mesa ya registrada seguía en el aviso y se podía asignar a otro socio.
                     || case when r.k not in ('club_tarjeta', 'club_socio') then '{}'::uuid[]
                             when r.pr->>'modo' = 'factura' then
                               array(select z.id from public.pos_ndf_tickets z
                                      where z.local = p_location and z.numero_factura = r.pr->>'numero_factura' and z.estado = 'R')
                             when r.pr->>'modo' = 'pedido' then
                               public._pos_descuento_facturas_del_pedido(p_location, r.pr->>'pedido', (r.pr->>'abierto_en')::timestamptz)
                             else '{}'::uuid[] end end ids
      from reg r
  ),
  -- 306: hasta cuándo un registro cubre OTRA factura de su mesa (el invitado que paga aparte). La mesa rota: lo registrado en
  -- el almuerzo no puede tapar la cena. Desde que se abrió el pedido hasta 30 minutos después de su factura (el margen de
  -- club_cruce_detalle); sin factura todavía, hasta 2 horas después de leer el QR; sin pedido, 30 minutos a cada lado. Vale la
  -- mesa del QR y la de su factura (si se cambiaron de mesa). Un pedido abierto después de su última factura es otra gente.
  regv as materialized (
    select rx.k, rx.rb, rx.id, rx.j, mm.ar, mm.me, f.fin ult,
           coalesce(rx.abre - interval '2 minutes', coalesce(f.ini, rx.hora) - interval '30 minutes') ini,
           coalesce(f.fin + interval '30 minutes', rx.hora + case when rx.abre is null then interval '30 minutes' else interval '2 hours' end) fin
      from regx rx
      left join lateral (select min(z.fecha_registra) ini, max(z.fecha_registra) fin from public.pos_ndf_tickets z where z.id = any (rx.ids)) f on true
      cross join lateral (
        select rx.ar, rx.me
        union
        select public._pos_area_norm(coalesce(z.area_factura, z.area)), public._pos_mesa_norm(coalesce(z.mesa_factura, z.mesa))
          from public.pos_ndf_tickets z where z.id = any (rx.ids)) mm(ar, me)
  ),
  -- La regla de la 284 en dos uniones con igualdad, en vez de comparar todos con todos: exacto, o misma mesa y a la misma hora.
  cand as (
    select tb.id tid, rx.k, rx.id rid, true exacto
      from regx rx cross join lateral unnest(rx.ids) i(tid) join tb on tb.id = i.tid
     where tb.b = 'otro' or rx.rb = tb.b or (rx.rb is null and tb.b in ('10', '15'))
    union all
    select tb.id, rx.k, rx.id, false
      from tb join regv rx on rx.me = tb.me and rx.j = tb.j and tb.fr between rx.ini and rx.fin
                                and (tb.ab is null or rx.ult is null or tb.ab <= rx.ult)
     where rx.k <> 'empleado' and (tb.ar is null or rx.ar is null or rx.ar = tb.ar)
       and (tb.b = 'otro' or rx.rb = tb.b or (rx.rb is null and tb.b in ('10', '15')))
  ),
  -- un registro de verdad (QR, tarjeta, empleado) le gana a uno anotado a mano: el anotado no respalda en Excepciones
  x as (select distinct on (cand.tid) cand.tid, cand.k, cand.rid, cand.exacto from cand
         order by cand.tid, (cand.k = 'club_anotado'), cand.exacto desc, cand.k, cand.rid)
  select tb.id, tb.nf, tb.j, tb.fr, tb.tu, tb.ar, tb.me, tb.tot, tb.d, tb.p, tb.b,
         case tb.b when '10' then 'Tarjeta de referente' when '15' then 'Local Club' when '30' then 'Empleado' else 'Otro' end,
         x.tid is not null, x.k, x.rid, x.exacto
    from tb left join x on x.tid = tb.id
   order by tb.fr, tb.nf;
end;
$function$;
revoke all on function public._pos_descuentos_cruce_nucleo(text, date, date, text) from public, anon, authenticated, service_role;

create or replace function public.pos_descuentos_cruce(p_location text, p_desde date, p_hasta date, p_turno text default null)
returns table (ticket_id uuid, numero_factura text, jornada date, hora timestamptz, turno text, area text, mesa text,
               total_crc numeric, descuento_crc numeric, pct numeric, banda text, tipo_probable text,
               registrado boolean, registro text, registro_id uuid, registro_exacto boolean)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public.get_my_role()::text;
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
  return query select * from public._pos_descuentos_cruce_nucleo(p_location, p_desde, p_hasta, p_turno);
end;
$function$;

-- ── 6. Desde el aviso: buscar al socio y asignarle la factura ─────────────────────────────────────────────────────
create function public.club_socio_buscar_caja(p_location text, p_q text)
returns table (id uuid, nombre text, ultimos4 text, primera_vez boolean)
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_q    text := public.club_norm_texto(p_q);
  v_dig  boolean;
  v_tope int;
  v_n    int;
begin
  perform public._pos_descuento_caja(p_location);   -- owner, manager o cajero con la cuenta activa y el local suyo
  if not public.club_puede_ver_local(p_location) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  perform public.club_local(p_location, true);
  v_dig := v_q ~ '^[0-9]{4}$';
  if not v_dig and length(regexp_replace(v_q, '[^a-z]', '', 'g')) < 3 then
    raise exception 'Escribí al menos 3 letras o los últimos 4 dígitos del teléfono' using errcode = 'P0001';
  end if;
  -- el mismo tope por minuto y el mismo rastro que club_buscar: las búsquedas de las dos se cuentan juntas
  select coalesce(min(c.buscar_tope_minuto), 30) into v_tope from public.club_config c where c.club_activo;
  perform pg_advisory_xact_lock(hashtextextended('club_buscar:' || auth.uid()::text, 0));
  if (select count(*) from public.club_auditoria a
       where a.actor = auth.uid() and a.accion = 'buscar' and a.en > now() - interval '1 minute') >= v_tope then
    raise exception 'Demasiadas búsquedas seguidas: esperá un minuto' using errcode = 'P0001';
  end if;
  return query
    select m.id, m.nombre, right(regexp_replace(c.telefono, '\D', '', 'g'), 4), r.estado = 'pendiente'
      from public.club_miembro_roles r
      join public.club_miembros m on m.id = r.miembro_id and m.estado = 'activo'
      left join public.club_miembros_contacto c on c.miembro_id = m.id
     where r.rol = 'socio' and r.estado in ('activo', 'pendiente')
       and public.club_puede_ver_local(m.location_id)
       and case when v_dig then right(regexp_replace(c.telefono, '\D', '', 'g'), 4) = v_q
                else strpos(public.club_norm_texto(m.nombre), v_q) > 0 end
     order by m.nombre, m.id
     limit 8;
  get diagnostics v_n = row_count;
  perform public.club_auditar('buscar', 'club_miembros', null, null,
    jsonb_build_object('por', case when v_dig then 'digitos_telefono' else 'texto' end, 'filas', v_n, 'donde', 'aviso_descuentos', 'location', p_location));
end;
$function$;
revoke all on function public.club_socio_buscar_caja(text, text) from public, anon, authenticated, service_role;
grant execute on function public.club_socio_buscar_caja(text, text) to authenticated;
comment on function public.club_socio_buscar_caja(text, text) is
  '306: socios activos o pendientes por nombre (3 letras) o últimos 4 del teléfono, para asignarles una factura del aviso. Hasta 8; sin teléfono completo.';

-- Asigna a un socio una factura con el descuento del socio que quedó sin registrar: es su visita de ESE día y hora.
create function public.club_socio_asignar_factura(p_location text, p_ticket uuid, p_miembro uuid, p_op uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol   text;
  v_prev  public.club_visitas_socio%rowtype;
  v_m     public.club_miembros%rowtype;
  v_r     public.club_miembro_roles%rowtype;
  t       public.pos_ndf_tickets;
  c       record;
  v_banda text;
  v_promo public.club_promociones%rowtype;
  v_pos   jsonb;
  v_clave text;
  v_tc    jsonb;
  v_prim  boolean;
  v_id    uuid := gen_random_uuid();
  r       jsonb;
begin
  v_rol := public._pos_descuento_caja(p_location);
  if not public.club_puede_ver_local(p_location) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
  perform public.club_local(p_location, true);
  if p_op is null or p_ticket is null or p_miembro is null then
    raise exception 'Elegí el pedido y el socio' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('club_op:' || p_op::text, 0));
  select * into v_prev from public.club_visitas_socio where client_op_id = p_op;
  if found then
    if v_prev.miembro_id <> p_miembro or v_prev.pos_ref->>'ticket_id' is distinct from p_ticket::text then
      raise exception 'Esta operación ya se usó para otro registro: empezá de nuevo' using errcode = 'P0001';
    end if;
    return v_prev.aplicar || jsonb_build_object('repetida', true);
  end if;
  -- candados en el orden de club_socio_visita_base: socio → persona → descuentos del local → visita
  perform pg_advisory_xact_lock(hashtextextended('club_socio_visita:' || p_miembro::text, 0));
  select * into v_m from public.club_miembros where id = p_miembro for key share;
  select * into v_r from public.club_miembro_roles where miembro_id = p_miembro and rol = 'socio';
  if v_m.id is null or v_r.miembro_id is null or v_m.estado <> 'activo' or v_r.estado = 'baja' then
    raise exception 'No es socio activo: elegí a otra persona' using errcode = 'P0001';
  end if;
  v_prim := v_r.estado = 'pendiente';
  if v_prim and v_r.mayor_edad_en is null then
    raise exception 'Falta confirmar que es mayor de 18 años: el Local Club es solo para mayores de edad' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pos_descuento:' || p_location, 0));
  -- reintento con otra operación: si esta factura ya quedó asignada a este socio, es la misma visita
  select * into v_prev from public.club_visitas_socio x
   where x.location_id = p_location and x.miembro_id = p_miembro and x.pos_ref->>'ticket_id' = p_ticket::text;
  if found then
    return v_prev.aplicar || jsonb_build_object('repetida', true);
  end if;
  t := public._pos_descuento_ticket(p_location, p_ticket, v_rol);   -- con descuento, en la ventana del rol y sin otro registro
  v_pos := jsonb_build_object('modo', 'factura', 'local', p_location, 'numero_factura', t.numero_factura,
                              'area', nullif(upper(btrim(coalesce(t.area_factura, t.area, ''))), ''),
                              'mesa', nullif(upper(btrim(coalesce(t.mesa_factura, t.mesa, ''))), ''), 'total', t.total_crc,
                              'pax', nullif(t.pax, 0), 'hora_factura', t.fecha_registra, 'hora', t.fecha_registra,
                              'via', 'aviso_descuento', 'ticket_id', t.id, 'asignada_en', now());
  v_clave := public.club_visita_canonica(p_location, v_pos, null);
  v_pos := v_pos || jsonb_build_object('visita', v_clave);
  perform pg_advisory_xact_lock(hashtextextended('club_visita:' || p_location || ':' || v_clave, 0));
  select x.* into c from public._pos_descuentos_cruce_nucleo(p_location, public._pos_jornada(t.fecha_registra),
                                                             public._pos_jornada(t.fecha_registra), null) x where x.ticket_id = t.id;
  if c.registrado then
    raise exception 'Ese pedido ya está registrado en el Club' using errcode = 'P0001';
  end if;
  -- regla fija, la misma del QR: lo que se paga con créditos no lleva descuento
  if exists (select 1 from public.club_movimientos mv
              where mv.tipo = 'canje' and mv.location_id = p_location
                and (mv.visita_clave = v_clave
                     or (mv.fecha_visita between t.fecha_registra - interval '1 day' and t.fecha_registra + interval '1 day'
                         and t.id = any (public.club_cruce_facturas(p_location, mv.pos_ref, mv.factura_pos))))) then
    raise exception 'Esa cuenta se pagó con créditos: no lleva descuento. Avisale al manager' using errcode = 'P0001';
  end if;
  -- el descuento tiene que ser el del socio: 15 %, o el de la promoción que estaba vigente a esa hora
  v_banda := c.banda;
  select p.* into v_promo from public.club_promociones_vigentes(p_location, t.fecha_registra, array['socio']) p limit 1;
  if v_banda is distinct from '15' and (v_promo.id is null or v_banda is distinct from public._pos_descuento_banda(v_promo.porcentaje)) then
    raise exception 'Ese descuento no es el del Local Club: registralo como corresponde o avisale al manager' using errcode = 'P0001';
  end if;
  -- las mismas reglas de siempre: un socio con beneficio por factura y el tope por comida, a la hora de la factura
  if (select count(*) from public.club_visitas_socio x where x.location_id = p_location and x.visita_clave = v_clave
        and x.estado_beneficio in ('aplica','pendiente_configuracion'))
     >= (select g.socios_por_factura from public.club_config g where g.location_id = p_location) then
    raise exception 'Ese pedido ya tiene un socio con beneficio' using errcode = 'P0001';
  end if;
  v_tc := public.club_socio_tope_comida(p_miembro, p_location, t.fecha_registra);
  if not coalesce((v_tc->>'libre')::boolean, false) then
    raise exception 'Ya usó su beneficio % ese día: esta factura no se le puede asignar. Avisale al manager',
      case v_tc->>'comida' when 'almuerzo' then 'del almuerzo' else 'de la cena' end using errcode = 'P0001';
  end if;
  if v_prim then
    perform public._club_socio_activar_uso(p_miembro, p_location, t.fecha_registra, 'aviso_descuento');
  end if;
  r := jsonb_build_object('visita_id', v_id, 'socio', public.club_nombre_limpio(v_m.nombre), 'estado', 'aplica',
                          'porcentaje', v_banda::numeric, 'cortesias', '[]'::jsonb, 'texto', v_banda || ' % LC (asignada desde el aviso)',
                          'avisos', '[]'::jsonb, 'articulo_lc', null, 'repetida', false, 'primera_vez', v_prim, 'promo', v_promo.nombre);
  -- registrada_en = la hora de la factura (de ahí salen el día, la comida y los retos); cuándo se asignó va en pos_ref
  insert into public.club_visitas_socio (id, location_id, miembro_id, fecha, registrada_en, registrado_por, client_op_id, pos_ref,
                                         visita_clave, promo_id, porcentaje, cortesias, estado_beneficio, aplicar)
  values (v_id, p_location, p_miembro, (t.fecha_registra at time zone 'America/Costa_Rica')::date, t.fecha_registra, auth.uid(), p_op,
          v_pos, v_clave, v_promo.id, v_banda::numeric, '[]'::jsonb, 'aplica', r);
  insert into public.club_pase_eventos (miembro_id, motivo) values (p_miembro, 'cortesia');
  perform public.club_auditar('socio_asignar_factura', 'club_visitas_socio', v_id, null,
                              jsonb_build_object('location', p_location, 'miembro_id', p_miembro, 'factura', t.numero_factura));
  return r;
end;
$function$;
revoke all on function public.club_socio_asignar_factura(text, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.club_socio_asignar_factura(text, uuid, uuid, uuid) to authenticated;
comment on function public.club_socio_asignar_factura(text, uuid, uuid, uuid) is
  '306: asigna a un socio una factura con el descuento del socio sin registrar. Es su visita de ese día; una sola por factura. Activa el alta pendiente.';
-- el cinturón: aunque fallara un candado, una factura del aviso no queda en dos visitas
create unique index club_visitas_socio_ticket_uk on public.club_visitas_socio ((pos_ref->>'ticket_id')) where pos_ref->>'ticket_id' is not null;

-- ── 7. Excepciones ───────────────────────────────────────────────────────────────────────────────────────────────
-- Se retiran las de artículo (4) y «Alta sin confirmar»: la rama queda SOLO para mostrar lo ya resuelto, así nunca se abre
-- una nueva y la historia no cambia. «Canje con descuento» mira el descuento de la factura; «Descuento sin respaldo» se
-- respalda con el registro en la app (el mismo cruce del aviso) para las facturas desde control_articulos_hasta.
select pg_temp.editar('public.club_excepciones__nucleo(date,date,text,text)',
  $a$  v_fin timestamptz;
begin$a$, $b$  v_fin timestamptz;
  v_art timestamptz := coalesce((select g.control_articulos_hasta from public.club_config_global g limit 1), '-infinity');   -- 306
begin$b$,
  $a$coalesce(t.cxc_crc, 0) as cxc, t.total_crc, t.estado,$a$,
  $b$coalesce(t.cxc_crc, 0) as cxc, t.total_crc, t.estado, coalesce(t.descuento_crc, 0) as dcto,$b$,
  -- marcadores: los tres artículos del Club respaldan solo hasta la 306
  $a$       and t.fecha_registra >= v_ini - interval '30 days' and t.fecha_registra < v_fin
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')
     group by t.id),$a$,
  $b$       and t.fecha_registra >= v_ini - interval '30 days' and t.fecha_registra < v_fin
       and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')
       and (t.fecha_registra < v_art or not coalesce(z.codigo_producto in (v_cfg.lc_articulo_codigo, v_cfg.lc_invitado_codigo, v_cfg.promo_articulo_codigo), false))
     group by t.id),
  -- 306: facturas con descuento que tienen registro en la app (el mismo cruce del aviso de caja). Lo anotado a mano
  -- («club_anotado») sale del aviso pero sigue acá: nadie leyó un QR, y lo tiene que mirar el manager.
  rgo as materialized (
    select c.ticket_id as tid
      from public._pos_descuentos_cruce_nucleo(p_location, greatest(p_desde - 1, public._pos_jornada(v_art)), p_hasta, null) c
     where c.registrado and c.registro <> 'club_anotado' and v_art < v_fin and (p_tipo is null or p_tipo = 'DESCUENTO_SIN_RESPALDO')),$b$,
  $a$       and not coalesce(k.total, false)                                                                -- marcador sin %$a$,
  $b$       and not (t.f >= v_art and exists (select 1 from rgo where rgo.tid = t.id))                      -- 306: registrado en la app
       and not coalesce(k.total, false)                                                                -- marcador sin %$b$,
  $a$     where v_cfg.promo_articulo_codigo is not null
       and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id$a$,
  $b$     where v_cfg.promo_articulo_codigo is not null
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'PROMO_SIN_CUPON' and z.ref = 'factura:' || t.clave)   -- 306: retirada
       and exists (select 1 from public.pos_ndf_ticket_lines l where l.ticket_id = t.id$b$,
  $a$     where v_cfg.promo_articulo_codigo is not null
       and m.cupon_id is not null$a$,
  $b$     where v_cfg.promo_articulo_codigo is not null
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'CUPON_SIN_PROMO' and z.ref = 'cupon:' || m.cupon_id)   -- 306: retirada
       and m.cupon_id is not null$b$,
  $a$    -- R02 (ronda 5): sin el código del artículo de la promo, las dos verificaciones NO pueden correr. En vez de
    -- desaparecer (que se lee como «ok»), sale una fila por verificación en «pendiente de configuración». No se
    -- resuelve con nota: se resuelve cargando club_config.promo_articulo_codigo.
    select x.tipo, 'config:promo_articulo_codigo', now(), null::text, 'pendiente_configuracion',
           jsonb_build_object('estado', 'pendiente_configuracion', 'falta', 'promo_articulo_codigo',
                              'texto', 'Falta el código del artículo «PROMO CLUB 10%» del PoS: esta verificación no corre hasta cargarlo')
      from (values ('PROMO_SIN_CUPON'), ('CUPON_SIN_PROMO')) x(tipo)
     where v_cfg.promo_articulo_codigo is null
    union all
$a$, '',
  $a$     where t.estado = 'C' and t.f < now() - make_interval(mins => v_cfg.puente_latencia_min)
       and (v_cfg.lc_excepciones_desde is null$a$,
  $b$     where t.estado = 'C' and t.f < now() - make_interval(mins => v_cfg.puente_latencia_min)
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'LC_SIN_REGISTRO' and z.ref = 'lc:' || t.clave)   -- 306: retirada
       and (v_cfg.lc_excepciones_desde is null$b$,
  $a$       and v.estado_beneficio = 'aplica' and t.estado = 'C'$a$,
  $b$       and v.estado_beneficio = 'aplica' and t.estado = 'C'
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'REGISTRO_LC_SIN_856' and z.ref = 'visita:' || v.id)   -- 306: retirada$b$,
  $a$    -- CANJE_CON_DESCUENTO: pagada con créditos y con 856, PROMO CLUB o una cortesía$a$,
  $b$    -- CANJE_CON_DESCUENTO: pagada con créditos y con un descuento, otro marcador o una cortesía (306: los artículos del
    -- Club, solo en facturas anteriores a control_articulos_hasta)$b$,
  $a$                                                      from ln where ln.ticket_id = t.id and (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion)),$a$,
  $b$                                                      from ln where ln.ticket_id = t.id and (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion)
                                                       and (t.f < v_art or not (ln.es_lc or ln.es_promo))),$b$,
  $a$from mv m where m.tipo = 'canje' and t.id = any(m.ticket_ids)))
      from tk t
     where t.estado = 'C'
       and (v_cfg.lc_excepciones_desde is null$a$,
  $b$from mv m where m.tipo = 'canje' and t.id = any(m.ticket_ids)))
           || case when t.f >= v_art and t.dcto > 0 then jsonb_build_object('descuento_crc', t.dcto) else '{}'::jsonb end
      from tk t
     where t.estado = 'C'
       and (v_cfg.lc_excepciones_desde is null$b$,
  $a$       and exists (select 1 from ln where ln.ticket_id = t.id and (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion))$a$,
  $b$       and ((t.f >= v_art and t.dcto > 0)
            or t.id in (select ln.ticket_id from ln where (ln.es_lc or ln.es_promo or ln.marcador is not null or ln.es_cortesia or ln.es_seccion)
                         and (ln.f < v_art or not (ln.es_lc or ln.es_promo))))$b$,
  $a$     where mi.location_id = p_location and r.rol = 'socio' and r.registrado_por is not null and r.confirmado_en is null$a$,
  $b$     where mi.location_id = p_location and r.rol = 'socio' and r.registrado_por is not null and r.confirmado_en is null
       and exists (select 1 from public.club_excepciones_resueltas z where z.location_id = p_location and z.tipo = 'SOCIO_ALTA_SIN_CONFIRMAR' and z.ref = 'alta:' || r.miembro_id)   -- 306: retirada$b$);

-- ── 8. Aviso de privacidad v1.5 ──────────────────────────────────────────────────────────────────────────────────
-- La v1.4 prometía borrar los datos si el alta no se validaba en 30 días; con la regla 4 eso deja de ser cierto. Cambia solo
-- lo que dice de los plazos y de cómo pedir que se borren los datos. Quien aceptó otra versión la conserva en su fila.
insert into public.club_avisos_privacidad (version, sha256_es, sha256_en) values
  ('v1.5', '27ea15d65002ab3f3935e21b3297b7379f0c1e282c34d86dba7a4a3835d66aa5', '1bb019093196885b7e10f07f3aac24e3573ba84d4830aaa7022d455e0ddf61b3')
on conflict (version) do nothing;
alter table public.club_config alter column aviso_privacidad_version set default 'v1.5';
update public.club_config set aviso_privacidad_version = 'v1.5' where aviso_privacidad_version = 'v1.4';

-- Por 7 días la base acepta también la v1.4: club-web se publica por su lado y una página que ya estaba abierta (la tablet)
-- sigue mandando la anterior; sin esto se rechaza el alta. En la ficha queda la versión que la persona leyó, no la vigente.
alter table public.club_config_global add column aviso_anterior text, add column aviso_anterior_hasta timestamptz;
comment on column public.club_config_global.aviso_anterior is '306: versión anterior del aviso que todavía se acepta, hasta aviso_anterior_hasta.';
update public.club_config_global set aviso_anterior = 'v1.4', aviso_anterior_hasta = now() + interval '7 days';
create function public._club_aviso_que_vale(p_vigente text, p_enviado text)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select case when p_vigente is not null and exists (select 1 from public.club_config_global g
                where g.aviso_anterior = p_enviado and now() < g.aviso_anterior_hasta) then p_enviado else p_vigente end
$function$;
revoke all on function public._club_aviso_que_vale(text, text) from public, anon, authenticated, service_role;
select pg_temp.editar('public.club_socio_autoalta(jsonb)',
  $a$  select * into v_cfg from public.club_config where location_id = v_loc;
$a$, $b$  select * into v_cfg from public.club_config where location_id = v_loc;
  v_cfg.aviso_privacidad_version := public._club_aviso_que_vale(v_cfg.aviso_privacidad_version, p_datos->>'acepto');   -- 306
$b$);
select pg_temp.editar('public.club_referente_autoalta_negocio(text,jsonb)',
  $a$  select * into v_cfg from public.club_config where location_id = v_loc;
$a$, $b$  select * into v_cfg from public.club_config where location_id = v_loc;
  v_cfg.aviso_privacidad_version := public._club_aviso_que_vale(v_cfg.aviso_privacidad_version, p_datos->>'acepto');   -- 306
$b$);
select pg_temp.editar('public.club_cupon_crear(text,jsonb)',
  $a$    -- LC-PRIV (Grok 63): quien deja contacto acepta el aviso vigente del local (la versión exacta)
$a$, $b$    -- LC-PRIV (Grok 63): quien deja contacto acepta el aviso vigente del local (la versión exacta)
    v_cfg.aviso_privacidad_version := public._club_aviso_que_vale(v_cfg.aviso_privacidad_version, p_contacto->>'acepto');   -- 306
$b$);
select pg_temp.editar('public.club_cupon_contacto(text,jsonb)',
  $a$  if v_aviso is null or coalesce$a$, $b$  v_aviso := public._club_aviso_que_vale(v_aviso, p_contacto->>'acepto');   -- 306
  if v_aviso is null or coalesce$b$);

-- ── 9. Datos: cerrar lo abierto y activar las altas ──────────────────────────────────────────────────────────────
do $datos306$
declare
  k_nota constant text := 'Cerrada por cambio de regla (dueño, 22-dic): se eliminó el control por artículo del PoS; ahora se compara el descuento de la factura con el registro en la app.';
  k_corte constant timestamptz := '2026-12-22 00:00:00-06';   -- las de después se activan solas con su primer uso
  v_exc int; v_alta int; v_prov int; v_n int; v_sin_edad int;
begin
  with ins as (
    insert into public.club_excepciones_resueltas (location_id, tipo, ref, nota, resuelto_por)
    select ab.location_id, ab.tipo, ab.ref,
           case when ab.tipo = 'SOCIO_ALTA_SIN_CONFIRMAR' then 'Cerrada por cambio de regla (dueño, 22-dic): el alta ya no necesita que la confirme otra persona.' else k_nota end,
           null
      from pg_temp.ab306 ab
     where not exists (select 1 from public.club_excepciones_resueltas z where z.location_id = ab.location_id and z.tipo = ab.tipo and z.ref = ab.ref)
    returning 1)
  select count(*) into v_exc from ins;

  -- Altas pendientes de antes del 22-dic: activas, sin inventar visitas ni créditos.
  select count(*) filter (where r.mayor_edad_en is not null), count(*) filter (where r.mayor_edad_en is null) into v_n, v_sin_edad
    from public.club_miembro_roles r join public.club_miembros m on m.id = r.miembro_id
   where r.rol = 'socio' and r.estado = 'pendiente' and r.alta_por = 'autoalta' and r.validado_en is null
     and m.estado = 'activo' and r.desde < k_corte;
  if v_n + v_sin_edad > 13 and not exists (select 1 from public.club_entorno where nombre = 'staging') then
    raise exception '306: hay % altas pendientes anteriores al 22-dic y se esperaban 13 o menos: se para sin tocar nada', v_n + v_sin_edad;
  end if;
  with a as (
    update public.club_miembro_roles r
       set estado = 'activo', validado_en = now(), provisional_hasta = null, actualizado_en = now()
      from public.club_miembros m
     where m.id = r.miembro_id and r.rol = 'socio' and r.estado = 'pendiente' and r.alta_por = 'autoalta' and r.validado_en is null
       and m.estado = 'activo' and r.desde < k_corte and r.mayor_edad_en is not null
    returning r.miembro_id),
  s as (
    update public.club_socio_solicitudes q set atendida_en = now() from a where q.miembro_id = a.miembro_id and q.atendida_en is null returning 1),
  au as (
    insert into public.club_auditoria (accion, tabla, objeto_id, antes, despues)
    select 'socio_activado_regla', 'club_miembro_roles', a.miembro_id, jsonb_build_object('estado', 'pendiente'),
           jsonb_build_object('estado', 'activo', 'migracion', '306',
                              'motivo', 'Decisión del dueño, 22-dic: estuvo en el restaurante y consumió; no se validó por error de uso. Sin visitas ni créditos agregados.')
      from a returning 1)
  select count(*) into v_alta from a;

  -- Las activas con plazo dejan de vencer.
  with p as (
    update public.club_miembro_roles set provisional_hasta = null, actualizado_en = now()
     where rol = 'socio' and estado = 'activo' and provisional_hasta is not null returning miembro_id),
  au as (
    insert into public.club_auditoria (accion, tabla, objeto_id, despues)
    select 'socio_sin_vencimiento', 'club_miembro_roles', p.miembro_id, jsonb_build_object('migracion', '306') from p returning 1)
  select count(*) into v_prov from p;

  insert into public.club_auditoria (accion, tabla, despues)
  values ('regla_306', 'club_config_global', jsonb_build_object('excepciones_cerradas', v_exc, 'altas_activadas', v_alta,
          'altas_sin_edad', v_sin_edad, 'provisionales_sin_plazo', v_prov));
  raise notice '306: excepciones cerradas %, altas activadas % (sin edad registrada: %), provisionales sin plazo %', v_exc, v_alta, v_sin_edad, v_prov;
end $datos306$;

-- Con la tabla recién llenada: sin estadísticas, Excepciones sale más lenta hasta el autoanalyze.
analyze public.club_excepciones_resueltas;

commit;
