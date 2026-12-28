-- 331 (bloque operacion4) · Club → Excepciones: la «Tarjeta vieja» se revisa solo cuando tiene algo raro.
-- Decisión del dueño, 28-dic: «Tarjeta vieja: se revisan solo las raras (11 de 72)».
--   · Rara, con UNA sola alcanza: sin factura cerrada · sin descuento en la factura · factura anulada · más personas que la mesa.
--   · Dato que falta o que no se pudo leer = rara, nunca «revisada».
--   · Con factura cerrada, con descuento y sin nada raro: la da por buena la app, y lo dice (no fue una persona).
--   · No se guarda nada: se calcula en cada lectura. Si la factura se anula o cambia, vuelve a aparecer sola.
--   · Las raras sin revisar salen siempre, aunque sean de antes del «Desde». Por eso también se pueden resolver después de los
--     120 días que mira club_excepcion_segregacion.
--
-- Qué cambia: función nueva _club_tarjeta_vieja_estado (interna, sin EXECUTE) y dos funciones editadas por reemplazo exacto sobre su
-- cuerpo VIGENTE, con guarda de huella (md5 de prosrc): club_excepciones__nucleo (rama TARJETA_MANUAL y la salida) y
-- club_reporte_mes__nucleo (el mes cuenta solo lo suyo, y lo que dio por bueno la app va aparte de lo que resolvió una persona).
-- Es solo lectura: no toca créditos, saldos, club_movimientos, cash_movements (I5), sagrados, ni quién puede resolver qué
-- (club_excepcion_segregacion y club_excepcion_resolver, iguales). Sin tablas, sin datos, sin pg_net.
-- Vuelta atrás: scripts/sql/331_rollback.sql. Paquete: docs/pases/PASE-331-club-tarjeta-vieja-raras.md.

begin;
set local lock_timeout = '10s';

do $guarda331$
declare v text;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '331') then
    raise exception '331: ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '306') then
    raise exception '331: falta la 306 en el ledger: se para sin tocar nada';
  end if;
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.club_excepciones__nucleo(date,date,text,text)', 'fd10e19fa85c361606123d69eae98a1b'),
      ('public.club_reporte_mes__nucleo(date,text,boolean)', '4a86dda4b977e7c274dfe5604e453ccb'),
      ('public.club_cruce_facturas(text,jsonb,text)', '89066ac2a00e864141750e9e35689e62'),
      ('public.club_cruce_provisional(text,jsonb)', '870506df7451fdec2a53ee2f689c05b6'),
      ('public.club_excepciones(date,date,text,text)', '8ecd494cd54367bdafd7cc00c4ac1bdf'),
      ('public.club_excepciones_abiertas(integer,text)', 'b0c5b82cd58e8a5579f2f4df79fe44fb'),
      ('public.club_excepcion_segregacion(text,text,text,public.user_role)', 'a93749e181111a375cde19d98d123915')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if v is not null then
    raise exception '331: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda331$;

-- Edita una función: cada par (viejo, nuevo) tiene que estar exactamente una vez. Conserva dueño, permisos y atributos.
create function pg_temp.editar331(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '331: en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

-- Qué tiene de raro UNA tarjeta vieja, hoy. Devuelve {motivos: [...], mesa_personas, visita_personas}; motivos vacío = nada raro.
-- Las facturas son las mismas del resto de Excepciones: la elegida a mano o el cruce automático (principal + divididas).
--   sin_factura         no hay ninguna factura cerrada de ese pedido
--   falta_cierre        cobrada sin cierre de caja (R) o la cuenta sigue abierta: si cierra bien, sale sola
--   factura_anulada     la factura (o una del mismo pedido) está anulada
--   sin_descuento       ninguna factura de la visita tiene descuento en el PoS
--   descuento_sin_dato  el PoS no mandó el descuento
--   personas_de_mas     las personas del Club en esa visita (todas las tarjetas y cupones) pasan las de la mesa
--   mesa_sin_dato       el PoS no dice cuántas personas había (0 o vacío)
--   no_se_pudo_leer     cualquier error al leer: se revisa, nunca se da por buena
-- Interna (sin EXECUTE para nadie).
create function public._club_tarjeta_vieja_estado(p_movimiento uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  m       public.club_movimientos%rowtype;
  v_ids   uuid[];
  v_mot   text[] := '{}';
  v_modo  text;
  v_hora  timestamptz;
  v_abre  timestamptz;
  v_mano  boolean := false;
  v_x     boolean;
  v_noc   boolean;
  v_desc  boolean;
  v_dnull boolean;
  v_pax   int;
  v_per   int;
begin
  select * into m from public.club_movimientos x where x.id = p_movimiento;
  if not found then return jsonb_build_object('motivos', jsonb_build_array('no_se_pudo_leer')); end if;
  v_modo := m.pos_ref->>'modo';

  select array[t.id] into v_ids
    from public.club_cruces_manuales cm
    join public.pos_ndf_tickets t on t.local = m.location_id and t.numero_factura = cm.numero_factura
   where cm.movimiento_id = m.id;
  v_mano := v_ids is not null;
  if not v_mano then v_ids := public.club_cruce_facturas(m.location_id, m.pos_ref, m.factura_pos); end if;

  select coalesce(bool_or(t.estado = 'X'), false), coalesce(bool_or(t.estado not in ('C', 'X')), false),
         coalesce(bool_or(t.descuento_crc > 0), false), coalesce(bool_or(t.descuento_crc is null), false),
         greatest(max(t.pax_nativo) filter (where t.id = v_ids[1]), sum(t.pax))::int
    into v_x, v_noc, v_desc, v_dnull, v_pax
    from public.pos_ndf_tickets t where t.id = any (v_ids);

  -- una anulada del mismo pedido (o la elegida, o la tipeada), con el criterio de club_cruce_provisional. Con la factura elegida
  -- a mano no se mira: una persona ya decidió cuál vale.
  if not v_mano and not v_x then
    if v_modo = 'pedido' then
      v_hora := (m.pos_ref->>'hora')::timestamptz;
      v_abre := coalesce((m.pos_ref->>'abierto_en')::timestamptz, (m.pos_ref->>'visto')::timestamptz, v_hora);
      v_x := exists (select 1 from public.pos_ndf_tickets t
                      where t.local = m.location_id and t.estado = 'X' and t.numero_pedido = m.pos_ref->>'pedido'
                        and t.fecha_registra >= least(v_abre, v_hora) - interval '2 minutes' and t.fecha_registra < v_hora + interval '18 hours'
                        and (t.pedido_abierto_en is null or abs(extract(epoch from t.pedido_abierto_en - v_abre)) < 2));
    elsif v_modo = 'factura' then
      v_x := exists (select 1 from public.pos_ndf_tickets t
                      where t.local = m.location_id and t.estado = 'X' and t.numero_factura = m.pos_ref->>'numero_factura');
    else
      v_x := exists (select 1 from public.pos_ndf_tickets t
                      where t.local = m.location_id and t.estado = 'X' and ltrim(t.numero_factura, '0') = public.club_factura_clave(m.factura_pos));
    end if;
  end if;
  if v_x then v_mot := v_mot || 'factura_anulada'::text; end if;

  if coalesce(cardinality(v_ids), 0) = 0 then
    if not v_x then
      v_mot := v_mot || case
        when public.club_cruce_provisional(m.location_id, m.pos_ref)
          or (v_modo = 'pedido' and now() < v_hora + interval '18 hours'
              and exists (select 1 from public.pos_ndf_open o where o.local = m.location_id and o.id_pedido = m.pos_ref->>'pedido'))
        then 'falta_cierre' else 'sin_factura' end::text;
    end if;
    return jsonb_build_object('motivos', to_jsonb(v_mot));
  end if;

  if v_noc then v_mot := v_mot || 'falta_cierre'::text; end if;
  if not v_desc then v_mot := v_mot || case when v_dnull then 'descuento_sin_dato' else 'sin_descuento' end::text; end if;

  -- personas de toda la visita: dos anfitriones en la misma mesa suman juntos (como PERSONAS_SOBRE_PAX)
  select greatest(m.personas, coalesce(sum(v.personas), 0))::int into v_per
    from public.club_movimientos v
   where v.location_id = m.location_id and v.tipo = 'tarjeta' and v.origen = 'app' and v.visita_clave = m.visita_clave;
  if coalesce(v_pax, 0) <= 0 then v_mot := v_mot || 'mesa_sin_dato'::text;
  elsif v_per > v_pax then v_mot := v_mot || 'personas_de_mas'::text; end if;

  return jsonb_build_object('motivos', to_jsonb(v_mot), 'mesa_personas', nullif(v_pax, 0), 'visita_personas', v_per);
exception when others then
  return jsonb_build_object('motivos', jsonb_build_array('no_se_pudo_leer'));
end;
$$;
revoke all on function public._club_tarjeta_vieja_estado(uuid) from public, anon, authenticated;
comment on function public._club_tarjeta_vieja_estado(uuid) is '331: qué tiene de raro una tarjeta vieja (motivos vacío = la da por buena la app). Solo lectura, interna.';

-- ── La lista ──
select pg_temp.editar331('public.club_excepciones__nucleo(date,date,text,text)',
$v$  ex0 as (
    -- REGISTRO_SIN_FACTURA$v$,
$n$  -- 331 (dueño, 28-dic): tarjetas viejas con lo que tienen de raro (_club_tarjeta_vieja_estado). Las del rango y, además, las que
  -- nadie revisó de cualquier fecha: una rara no se va de la lista por vieja.
  tv as materialized (
    select m.*, not (m.fecha_visita >= v_ini and m.fecha_visita < v_fin) as fuera, public._club_tarjeta_vieja_estado(m.id) as est
      from public.club_movimientos m
     where m.location_id = p_location and m.origen = 'app' and m.tipo = 'tarjeta' and m.cupon_id is null
       and (p_tipo is null or p_tipo = 'TARJETA_MANUAL')
       and ((m.fecha_visita >= v_ini and m.fecha_visita < v_fin)
            or not exists (select 1 from public.club_excepciones_resueltas z
                            where z.location_id = p_location and z.tipo = 'TARJETA_MANUAL' and z.ref = m.id::text))),
  ex0 as (
    -- REGISTRO_SIN_FACTURA$n$,
$v$    -- TARJETA_MANUAL (CLUB-AUD-26): toda tarjeta física cargada a mano. Siempre visible; no la resuelve quien la cargó.$v$,
$n$    -- TARJETA_MANUAL (CLUB-AUD-26; 331): tarjeta física cargada a mano. Sin nada raro la da por buena la app; con algo raro la
    -- resuelve una persona, que no es quien la cargó. Se calcula en cada lectura: si la factura cambia, vuelve a aparecer.$n$,
$v$                              'cargada_por', (select p.full_name from public.profiles p where p.id = m.registrado_por),
                              'registradores', jsonb_build_array(m.registrado_por))
      from mv0 m join public.club_miembros mi on mi.id = m.miembro_id
      left join lateral (select coalesce(m.factura_pos,$v$,
$n$                              'cargada_por', (select p.full_name from public.profiles p where p.id = m.registrado_por),
                              'registradores', jsonb_build_array(m.registrado_por))
           || m.est || jsonb_build_object('fuera_del_periodo', m.fuera)
           || case when m.est->'motivos' = '[]'::jsonb then jsonb_build_object('revisada_por_app', true) else '{}'::jsonb end
      from tv m join public.club_miembros mi on mi.id = m.miembro_id
      left join lateral (select coalesce(m.factura_pos,$n$,
$v$     where m.tipo = 'tarjeta' and m.cupon_id is null and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
    union all
    -- CANJE_SIN_CODIGO$v$,
$n$     where not m.fuera or m.est->'motivos' is distinct from '[]'::jsonb
    union all
    -- CANJE_SIN_CODIGO$n$,
$v$         ex.detalle || case when r.id is null then '{}'::jsonb
                            else jsonb_build_object($v$,
$n$         (case when r.id is null then ex.detalle else ex.detalle - 'revisada_por_app' end)   -- 331: si la revisó alguien, manda la persona
                    || case when r.id is null then '{}'::jsonb
                            else jsonb_build_object($n$,
$v$         r.id is not null, r.nota, r.resuelto_en
    from ex$v$,
$n$         r.id is not null or ex.detalle ? 'revisada_por_app',
         case when r.id is null and ex.detalle ? 'revisada_por_app'
              then 'La dio por buena la app, no una persona: factura cerrada, con descuento y sin nada raro.' else r.nota end,
         r.resuelto_en
    from ex$n$);

-- ── El reporte del mes ──
select pg_temp.editar331('public.club_reporte_mes__nucleo(date,text,boolean)',
$v$'resueltas', coalesce(sum(e.n_res), 0),
$v$,
$n$'resueltas', coalesce(sum(e.n_res), 0),
                                          'revisadas_por_app', coalesce(sum(e.n_app), 0),   -- 331
$n$,
$v$count(*) filter (where x.resuelta) as n_res
$v$,
$n$count(*) filter (where x.resuelta and not x.detalle ? 'revisada_por_app') as n_res,
                               count(*) filter (where x.detalle ? 'revisada_por_app') as n_app
$n$,
$v$::date, p_location) x
                         group by x.tipo) e)$v$,
$n$::date, p_location) x
                         where not coalesce((x.detalle->>'fuera_del_periodo')::boolean, false)   -- 331: solo las del mes
                         group by x.tipo) e)$n$);

drop function pg_temp.editar331(text, text[]);

-- ── Control de salida ──
do $fin331$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values ('public.club_excepciones__nucleo(date,date,text,text)'), ('public.club_reporte_mes__nucleo(date,text,boolean)'), ('public._club_tarjeta_vieja_estado(uuid)')) f(sig)
    join pg_proc p on p.oid = to_regprocedure(f.sig)
   where not p.prosecdef or p.provolatile <> (case when f.sig like '%reporte%' then 'v' else 's' end)
      or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute');
  if v is not null then raise exception '331: permisos o atributos cambiados en %', v; end if;
end $fin331$;

commit;
