-- 331 · Vuelta atrás: vuelven los cuerpos de antes (toda «Tarjeta vieja» sin revisar sale en la lista, solo la del rango pedido).
-- No hay datos que deshacer: la 331 no escribe nada. Las que resolvió una persona siguen resueltas.
-- Con la 331 en el ledger de prod va como migración nueva (regla 10). La pantalla nueva anda igual con la base vieja.
begin;
set local lock_timeout = '10s';
do $guarda331$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.club_excepciones__nucleo(date,date,text,text)', '056e9a1e9cdd3c4d4ba2fddceaaa6de2'),
      ('public.club_reporte_mes__nucleo(date,text,boolean)', '416afed77fc6bff5b5bf326887dffd76'),
      ('public.club_excepcion_resolver__nucleo(text,text,text,text)', '8f2a1dbfbe8b50ea814d4bf76c595939'),
      ('public._club_tarjeta_vieja_estado(uuid)', 'a4cb2f99a1d43301b70212f5272393c1'),
      ('public._club_movimiento_facturas(uuid)', '43f64e59e3806b45aeb2f5ffb4563c01')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if v is not null then
    raise exception '331 rollback: no son las esperadas: %. Se para sin tocar nada', v;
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

select pg_temp.editar331('public.club_excepciones__nucleo(date,date,text,text)',
$v$         r.id is not null or ex.detalle ? 'revisada_por_app',
         case when r.id is null and ex.detalle ? 'revisada_por_app'
              then 'La dio por buena la app, no una persona: factura cerrada, con descuento del 10 % y sin nada raro.' else r.nota end,
         r.resuelto_en
    from ex$v$,
$n$         r.id is not null, r.nota, r.resuelto_en
    from ex$n$,
$v$         (case when r.id is null then ex.detalle else ex.detalle - 'revisada_por_app' end)   -- 331: si la revisó alguien, manda la persona
                    || case when r.id is null then '{}'::jsonb
                            else jsonb_build_object($v$,
$n$         ex.detalle || case when r.id is null then '{}'::jsonb
                            else jsonb_build_object($n$,
$v$     where not m.fuera or m.est->'motivos' is distinct from '[]'::jsonb
    union all
    -- CANJE_SIN_CODIGO$v$,
$n$     where m.tipo = 'tarjeta' and m.cupon_id is null and m.fecha_visita >= v_ini and m.fecha_visita < v_fin
    union all
    -- CANJE_SIN_CODIGO$n$,
$v$                              'cargada_por', (select p.full_name from public.profiles p where p.id = m.registrado_por),
                              'registradores', jsonb_build_array(m.registrado_por))
           || m.est || jsonb_build_object('fuera_del_periodo', m.fuera)
           || case when m.est->'motivos' = '[]'::jsonb then jsonb_build_object('revisada_por_app', true) else '{}'::jsonb end
      from tv m join public.club_miembros mi on mi.id = m.miembro_id
      left join lateral (select coalesce(m.factura_pos,$v$,
$n$                              'cargada_por', (select p.full_name from public.profiles p where p.id = m.registrado_por),
                              'registradores', jsonb_build_array(m.registrado_por))
      from mv0 m join public.club_miembros mi on mi.id = m.miembro_id
      left join lateral (select coalesce(m.factura_pos,$n$,
$v$    -- TARJETA_MANUAL (CLUB-AUD-26; 331): tarjeta física cargada a mano. Sin nada raro la da por buena la app; con algo raro la
    -- resuelve una persona, que no es quien la cargó. Se calcula en cada lectura: si la factura cambia, vuelve a aparecer.$v$,
$n$    -- TARJETA_MANUAL (CLUB-AUD-26): toda tarjeta física cargada a mano. Siempre visible; no la resuelve quien la cargó.$n$,
$v$  -- 331 (dueño, 28-dic): tarjetas viejas con lo que tienen de raro (_club_tarjeta_vieja_estado). Las del rango y, además, las que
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
    -- REGISTRO_SIN_FACTURA$v$,
$n$  ex0 as (
    -- REGISTRO_SIN_FACTURA$n$);

select pg_temp.editar331('public.club_reporte_mes__nucleo(date,text,boolean)',
$v$::date, p_location) x
                         where not coalesce((x.detalle->>'fuera_del_periodo')::boolean, false)   -- 331: solo las del mes
                         group by x.tipo) e)$v$,
$n$::date, p_location) x
                         group by x.tipo) e)$n$,
$v$count(*) filter (where x.resuelta and not x.detalle ? 'revisada_por_app') as n_res,
                               count(*) filter (where x.detalle ? 'revisada_por_app') as n_app
$v$,
$n$count(*) filter (where x.resuelta) as n_res
$n$,
$v$'resueltas', coalesce(sum(e.n_res), 0),
                                          'revisadas_por_app', coalesce(sum(e.n_app), 0),   -- 331
$v$,
$n$'resueltas', coalesce(sum(e.n_res), 0),
$n$);

select pg_temp.editar331('public.club_excepcion_resolver__nucleo(text,text,text,text)',
$v$  perform public.club_excepcion_segregacion(p_tipo, v_ref, p_location, v_rol);
  -- 331: con la factura sin cerrar todavía no hay qué revisar. Si se resolviera ahora, una anulación posterior quedaría tapada.
  if p_tipo = 'TARJETA_MANUAL' and public._club_tarjeta_vieja_estado(v_ref::uuid)->'motivos' ? 'falta_cierre' then
    raise exception 'La factura todavía no está cerrada: revisala después del cierre de caja. Si cierra bien, sale sola de la lista' using errcode = 'P0001';
  end if;
$v$,
$n$  perform public.club_excepcion_segregacion(p_tipo, v_ref, p_location, v_rol);
$n$);

drop function public._club_tarjeta_vieja_estado(uuid);
drop function public._club_movimiento_facturas(uuid);
drop function pg_temp.editar331(text, text[]);
do $guarda331$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.club_excepciones__nucleo(date,date,text,text)', 'fd10e19fa85c361606123d69eae98a1b'),
      ('public.club_reporte_mes__nucleo(date,text,boolean)', '4a86dda4b977e7c274dfe5604e453ccb'),
      ('public.club_excepcion_resolver__nucleo(text,text,text,text)', '6e304bb564246797091979fb986145e6')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if v is not null then
    raise exception '331 rollback, después: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda331$;
commit;
