-- 290_pruebas · GENERADO por scripts/sql/290_pruebas.py: no editar a mano.
begin;
create temp table _r (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k (k text primary key, id uuid) on commit drop;
grant select on _k to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k where k = p_k $f$;
create function pg_temp.huella(p_fn text) returns text language sql stable as $f$
  select md5(p.prosrc) from pg_proc p where p.oid = p_fn::regprocedure $f$;
create temp table _h on commit drop as
select f, pg_temp.huella(f) h from unnest(array['public.club_tablero_mes(date,text)', 'public.club_reporte_mes__nucleo(date,text,boolean)',
  'public.club_invitacion_grupal_usar(uuid,uuid,integer,jsonb,uuid,text)', 'public.club_cruce_facturas(text,jsonb,text)']) f;

-- @@290@@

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
  -- Las facturas que club_tablero_mes ya cuenta en la venta respaldada del mes (su CTE «reg», mismas reglas)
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
       and t.local = p_location and t.estado = 'C'
       and coalesce(t.fecha_registra, t.fecha_cierra) >= v_ini and coalesce(t.fecha_registra, t.fecha_cierra) < v_fin),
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

-- Verificación (si algo no quedó como se espera, aborta y no queda nada)
do $verifica290$
begin
  if exists (select 1 from public.club_config where aviso_privacidad_version = 'v1.3') then
    raise exception '290: los locales tienen que quedar con el aviso v1.4';
  end if;
  if has_function_privilege('anon', 'public.club_invitaciones_grupales_mes(date,text)', 'EXECUTE') then
    raise exception '290: anon no puede leer la invitación del mes';
  end if;
end
$verifica290$;


-- ── Aviso ──
select pg_temp.r('A1 default y locales en v1.4',
  (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'club_config'
      and column_name = 'aviso_privacidad_version') like '''v1.4''%'
  and not exists (select 1 from public.club_config where aviso_privacidad_version <> 'v1.4'),
  (select string_agg(distinct aviso_privacidad_version, ',') from public.club_config));
select pg_temp.r('A2 huellas v1.4 = club-web/src/config.ts',
  exists (select 1 from public.club_avisos_privacidad where version = 'v1.4'
    and sha256_es = '05b0c278ffe54b97fcb06beeed0bb22d8a7d14445ee4e1dd939710ccaa3f9002'
    and sha256_en = 'e5751531b777baf3d453335f13f5df874e74bb60c8d8e4037f182aa3eac69d45'));
select pg_temp.r('A3 v1.3 sigue registrada (quien la aceptó queda con v1.3)',
  exists (select 1 from public.club_avisos_privacidad where version = 'v1.3'));

-- ── Datos ficticios ──
insert into _k (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MA', '00000000-0000-4000-8290-0000000000a1'), ('MB', '00000000-0000-4000-8290-0000000000b1'),
  ('CA', '00000000-0000-4000-8290-0000000000c1'), ('CO', '00000000-0000-4000-8290-0000000000d1'),
  ('NT', '00000000-0000-4000-8290-00000000ee01'), ('NH', '00000000-0000-4000-8290-00000000ee02'),
  ('NV', '00000000-0000-4000-8290-00000000ee03'), ('NB', '00000000-0000-4000-8290-00000000ee04'),
  ('E', '00000000-0000-4000-8290-0000000001e1'), ('H', '00000000-0000-4000-8290-0000000001e2'),
  ('V', '00000000-0000-4000-8290-0000000001e3'), ('B', '00000000-0000-4000-8290-0000000001e4');
insert into public.locations (id, name) values ('p290a', 'Local Ficticio A'), ('p290b', 'Local Ficticio B') on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values ('p290a', 'Local Ficticio A', true), ('p290b', 'Local Ficticio B', true);
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k where k in ('MA', 'MB', 'CA', 'CO');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MA', 'manager'), ('MB', 'manager'), ('CA', 'cajero'), ('CO', 'contador')) x(k, rol) where p.id = pg_temp.k(x.k);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p290a', true), (pg_temp.k('MB'), 'p290b', true), (pg_temp.k('CA'), 'p290a', true);
insert into public.club_negocios (id, location_id, nombre, tipo, activo) values
  (pg_temp.k('NT'), 'p290a', 'Tienda Ficticia 290', 'tienda', true), (pg_temp.k('NH'), 'p290a', 'Hotel Ficticio 290', 'hotel', true),
  (pg_temp.k('NV'), 'p290a', 'Casa Vieja Ficticia 290', 'host', true), (pg_temp.k('NB'), 'p290b', 'Negocio B 290', 'hotel', true);
insert into public.club_miembros (id, location_id, tipo, nombre, negocio_id, estado) values
  (pg_temp.k('E'), 'p290a', 'referente', 'Encargada Ficticia Uno', pg_temp.k('NT'), 'activo'),
  (pg_temp.k('H'), 'p290a', 'referente', 'Encargado Ficticio Dos', pg_temp.k('NH'), 'activo'),
  (pg_temp.k('V'), 'p290a', 'referente', 'Encargado Ficticio Tres', pg_temp.k('NV'), 'activo'),
  (pg_temp.k('B'), 'p290b', 'referente', 'Encargado Ficticio B', pg_temp.k('NB'), 'activo');
create function pg_temp.mes() returns date language sql stable as $f$ select date_trunc('month', now() at time zone 'America/Costa_Rica')::date $f$;
-- invitaciones: NT y NH ganadas este mes; NV el mes pasado (su uso cae el mes pasado); NB en el local B
insert into public.club_invitaciones_grupales (id, location_id, negocio_id, mes, meta, tarjetas, ganada_en, vence_en) values
  ('00000000-0000-4000-8290-0000000002a1', 'p290a', pg_temp.k('NT'), pg_temp.mes(), 10, 10, now() - interval '1 minute', now() + interval '60 days'),
  ('00000000-0000-4000-8290-0000000002a2', 'p290a', pg_temp.k('NH'), pg_temp.mes(), 10, 11, now() - interval '1 minute', now() + interval '60 days'),
  ('00000000-0000-4000-8290-0000000002a3', 'p290a', pg_temp.k('NV'), (pg_temp.mes() - interval '1 month')::date, 10, 10,
     (pg_temp.mes() - interval '1 month')::timestamp at time zone 'America/Costa_Rica' + interval '2 days',
     (pg_temp.mes() - interval '1 month')::timestamp at time zone 'America/Costa_Rica' + interval '62 days'),
  ('00000000-0000-4000-8290-0000000002b1', 'p290b', pg_temp.k('NB'), pg_temp.mes(), 10, 10, now() - interval '1 minute', now() + interval '60 days');
-- facturas: T1 neta 50.000 sin regalía (solo invitación) · T2 neta 30.000 con 5.000 de regalía y un canje del Club (ya en
-- la venta respaldada del Tablero) · línea de servicio (familia 6) que no suma · TB en el local B
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta, pax, regalia_crc)
values ('p290a', '9290001', now() - interval '5 minutes', 'C', 'salon', 'cajero', true, 'ok', 6, 0),
       ('p290a', '9290002', now() - interval '4 minutes', 'C', 'salon', 'cajero', true, 'ok', 4, 5000),
       ('p290b', '9290009', now() - interval '4 minutes', 'C', 'salon', 'cajero', true, 'ok', 4, 0);
insert into public.pos_ndf_ticket_lines (ticket_id, monto, familia, cantidad, codigo_producto)
select t.id, x.monto, x.fam, 1, 'P290' from (values ('9290001', 50000, 1), ('9290001', 5000, 6), ('9290002', 30000, 1), ('9290009', 70000, 1)) x(nf, monto, fam)
  join public.pos_ndf_tickets t on t.numero_factura = x.nf and t.local in ('p290a', 'p290b');
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, creditos, personas_por_credito, valor_credito_crc, fecha_visita, origen, factura_pos)
values ('p290a', pg_temp.k('H'), 'canje', -4, 1, 4, 1000, now() - interval '4 minutes', 'app', '9290002');
-- códigos /k/ (uno por uso) y usos: U1 (NT, 4, T1) · U2 (NH, 3, T2, DESHECHO) · U3 (NH, 2, T2) · U4 (NV, mes pasado) · U5 (local B)
create function pg_temp.cod(m uuid, loc text) returns uuid language sql as $f$
  insert into public.club_codigos_canje (location_id, miembro_id, codigo_hash, vence_en, invalidado_en)
  values (loc, m, encode(extensions.digest(gen_random_uuid()::text, 'sha256'), 'hex'), now() + interval '5 minutes', now()) returning id $f$;
create function pg_temp.uso(inv uuid, loc text, m uuid, n int, nf text, en timestamptz, deshecho boolean default false) returns void language sql as $f$
  insert into public.club_invitacion_usos (invitacion_id, location_id, encargado_id, integrantes, creditos, valor_credito_crc, factura_pos,
                                           pos_ref, client_op_id, codigo_canje_id, usada_en, deshecho_en, deshecho_por, deshecho_nota)
  values (inv, loc, m, n, n, 1000, nf, jsonb_build_object('modo', 'factura', 'local', loc, 'numero_factura', nf), gen_random_uuid(),
          pg_temp.cod(m, loc), en, case when deshecho then now() end, case when deshecho then pg_temp.k('OW') end,
          case when deshecho then 'prueba ficticia' end) $f$;
select pg_temp.uso('00000000-0000-4000-8290-0000000002a1', 'p290a', pg_temp.k('E'), 4, '9290001', now() - interval '3 minutes');
select pg_temp.uso('00000000-0000-4000-8290-0000000002a2', 'p290a', pg_temp.k('H'), 3, '9290002', now() - interval '3 minutes', true);
select pg_temp.uso('00000000-0000-4000-8290-0000000002a2', 'p290a', pg_temp.k('H'), 2, '9290002', now() - interval '2 minutes');
select pg_temp.uso('00000000-0000-4000-8290-0000000002a3', 'p290a', pg_temp.k('V'), 5, '9290777',
  (pg_temp.mes() - interval '1 month')::timestamp at time zone 'America/Costa_Rica' + interval '3 days');
select pg_temp.uso('00000000-0000-4000-8290-0000000002b1', 'p290b', pg_temp.k('B'), 3, '9290009', now() - interval '2 minutes');

-- como(usuario, expr): la expresión como ese usuario (null = anon); errores como {"error": "SQLSTATE:msg"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(r, 'null'::jsonb);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.ver(p_uid uuid, p_loc text) returns jsonb language sql as $f$
  select pg_temp.como(p_uid, format('public.club_invitaciones_grupales_mes(%L::date, %L)', pg_temp.mes(), p_loc)) $f$;
-- lo esperado del local A este mes
create function pg_temp.esperado() returns jsonb language sql immutable as $f$
  select '{"ganadas": 2, "usados": 2, "deshechos": 1, "personas": 6, "creditos": 6, "monto_crc": 6000, "usos_sin_factura": 0,
           "facturas": 2, "venta_respaldada_crc": 75000, "facturas_ya_en_club": 1, "venta_ya_en_club_crc": 25000}'::jsonb $f$;
create function pg_temp.coincide(x jsonb) returns boolean language sql immutable as $f$
  select x is not null and not (x ? 'error') and (select bool_and(x->k = v) from jsonb_each(pg_temp.esperado()) e(k, v)) $f$;

create temp table _mov0 on commit drop as select count(*) n from public.club_movimientos;
select pg_temp.r('B1 owner: cifras del local A (deshecho, mes pasado y local B afuera; regalía y servicio restados)',
  pg_temp.coincide(pg_temp.ver(pg_temp.k('OW'), 'p290a')), pg_temp.ver(pg_temp.k('OW'), 'p290a')::text);
select pg_temp.r('B2 manager de A ve A', pg_temp.coincide(pg_temp.ver(pg_temp.k('MA'), 'p290a')));
select pg_temp.r('B3 contador ve A', pg_temp.coincide(pg_temp.ver(pg_temp.k('CO'), 'p290a')));
select pg_temp.r('B4 manager de B NO ve A', pg_temp.ver(pg_temp.k('MB'), 'p290a')->>'error' like '42501%', pg_temp.ver(pg_temp.k('MB'), 'p290a')::text);
select pg_temp.r('B5 cajero NO', pg_temp.ver(pg_temp.k('CA'), 'p290a')->>'error' like '42501%');
select pg_temp.r('B6 anon NO', pg_temp.ver(null, 'p290a')->>'error' like '42501%');
select pg_temp.r('B7 local B: solo lo suyo', (pg_temp.ver(pg_temp.k('MB'), 'p290b')->>'usados')::int = 1
  and (pg_temp.ver(pg_temp.k('MB'), 'p290b')->>'venta_respaldada_crc')::int = 70000);
select pg_temp.r('B8 mes pasado: el uso de NV', (pg_temp.como(pg_temp.k('OW'), format('public.club_invitaciones_grupales_mes(%L::date, %L)',
  (pg_temp.mes() - interval '1 month')::date, 'p290a'))->>'usados')::int = 1
  and (pg_temp.como(pg_temp.k('OW'), format('public.club_invitaciones_grupales_mes(%L::date, %L)',
  (pg_temp.mes() - interval '1 month')::date, 'p290a'))->>'usos_sin_factura')::int = 1);
select pg_temp.r('B9 deja rastro en club_auditoria',
  exists (select 1 from public.club_auditoria where accion = 'ver_invitaciones_mes'));
select pg_temp.r('B10 el Tablero no cambia y no la cuenta como canje (canjes = 1, el del Club)',
  (pg_temp.como(pg_temp.k('OW'), format('public.club_tablero_mes(%L::date, %L)', pg_temp.mes(), 'p290a'))->'plata'->>'canjes')::int = 1);
select pg_temp.r('Q1 no escribe club_movimientos', (select count(*) from public.club_movimientos) = (select n from _mov0));
select pg_temp.r('Q2 huellas de lo que no se toca', not exists (select 1 from _h where pg_temp.huella(f) is distinct from h));

-- ── Mutaciones: cada una rompe la función en una subtransacción y la prueba B1 tiene que caer ──
create temp table _m (n serial, mut text, muerde boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_de text, p_a text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef('public.club_invitaciones_grupales_mes(date,text)'::regprocedure); ok boolean;
begin
  if position(p_de in d) = 0 then insert into _m (mut, muerde) values (p_nombre || ' (no encontró el texto)', false); return; end if;
  begin
    execute replace(d, p_de, p_a);
    ok := coalesce(pg_temp.coincide(pg_temp.ver(pg_temp.k('OW'), 'p290a')), false);
    raise exception 'deshacer' using errcode = 'P0290';
  exception when sqlstate 'P0290' then null;
  end;
  insert into _m (mut, muerde) values (p_nombre, not ok);
end $f$;
select pg_temp.mutar('M1 cuenta los deshechos', 'from u where deshecho_en is null),', 'from u),');
select pg_temp.mutar('M2 sin el filtro del mes', 'and x.usada_en >= v_ini and x.usada_en < v_fin', '');
select pg_temp.mutar('M3 sin restar la regalía', 'coalesce(n.neta, 0) - uf.regalia', 'coalesce(n.neta, 0)');
select pg_temp.mutar('M4 «ya en el Tablero» siempre falso', '(tb.id is not null) as ya_en_club', 'false as ya_en_club');
select pg_temp.mutar('M5 sin filtro de local', 'where x.location_id = p_location and', 'where');
select pg_temp.mutar('M6 suma el servicio (familia 6)', 'not in (6, 17, 20)', 'not in (17, 20)');
select pg_temp.r('M* todas las mutaciones muerden', not exists (select 1 from _m where not muerde),
  (select string_agg(mut || '=' || muerde, '; ') from _m));
-- permiso: club_local ya frena al manager de otro local (243) y club_puede_ver_local es la segunda capa; sin las dos, el
-- manager de B vería A
do $mp$
declare d text := pg_get_functiondef('public.club_invitaciones_grupales_mes(date,text)'::regprocedure); ok boolean;
begin
  begin
    execute replace(replace(d, 'if not public.club_puede_ver_local(p_location) then', 'if false then'),
                    'p_location := public.club_local(p_location, false);', '');
    ok := coalesce(pg_temp.ver(pg_temp.k('MB'), 'p290a')->>'error' like '42501%', false);
    raise exception 'deshacer' using errcode = 'P0290';
  exception when sqlstate 'P0290' then null;
  end;
  perform pg_temp.r('M7 sin club_local ni club_puede_ver_local la prueba B4 cae', not ok);
end $mp$;

-- ── P2: tiempo con el volumen de staging (todas las facturas del mes del local más grande) ──
do $p2$
declare t0 timestamptz; loc text := (select t.local from public.pos_ndf_tickets t group by 1 order by count(*) desc limit 1); ms numeric;
begin
  t0 := clock_timestamp();
  perform pg_temp.ver(pg_temp.k('OW'), loc);
  ms := extract(epoch from clock_timestamp() - t0) * 1000;
  perform pg_temp.r('P2 local con más facturas (' || loc || ') < 1.500 ms', ms < 1500, round(ms) || ' ms');
end $p2$;

-- ── Vuelta atrás ──
-- @@290R@@

do $guarda290r$
begin
  if to_regprocedure('public.club_invitaciones_grupales_mes(date,text)') is null then
    raise exception '290r: club_invitaciones_grupales_mes no existe: se para sin tocar nada';
  end if;
end
$guarda290r$;

drop function public.club_invitaciones_grupales_mes(date, text);
alter table public.club_config alter column aviso_privacidad_version set default 'v1.3';
update public.club_config set aviso_privacidad_version = 'v1.3' where aviso_privacidad_version = 'v1.4';

select pg_temp.r('R1 vuelta atrás: sin función y aviso en v1.3',
  to_regprocedure('public.club_invitaciones_grupales_mes(date,text)') is null
  and not exists (select 1 from public.club_config where aviso_privacidad_version <> 'v1.3')
  and exists (select 1 from public.club_avisos_privacidad where version = 'v1.4'));   -- solo inserción: la fila queda

do $fin$
declare n int := (select count(*) from _r); f text := (select string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') from _r where not ok);
        m int := (select count(*) from _m) + 1;
begin
  if f is null then raise exception '290-OK % de % · % mutaciones, todas muerden · P2 % · B1 %', n, n, m,
    (select detalle from _r where caso like 'P2%'), (select detalle from _r where caso like 'B1 %');
  else raise exception '290-FALLAN %', f; end if;
end $fin$;
