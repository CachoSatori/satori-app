-- 236_pruebas · club_socio_sumar_rol: «Sumar como socio» a un miembro del Club con otro rol. Postgres 16 LOCAL o staging
-- (nunca prod). Aplica la 236 dentro de una transacción, corre la batería y la vuelta atrás y termina en ROLLBACK.
-- Corre ANTES de aplicar: base armada con scripts/sql/local_armar_base.sh (sin la 236). Se arma con scripts/sql/236_pruebas.py.
--
-- MARCADORES que llena el .py: «-- @@236@@» → cuerpo de la 236 sin begin/commit (con --mutar, con el arreglo roto a
-- propósito); «-- @@236R@@» → cuerpo de scripts/sql/236_rollback.sql sin begin/commit.
-- Todo FICTICIO: locales prueba236a y prueba236b; dos owners, un manager de A, un manager de B, un cajero, un contador y
-- un salonero de prueba; anfitriones «Anfitrión Ficticio N» con teléfonos +1 555 0236 0NN (ficción); saldos inventados.
begin;
set local timezone = 'UTC';
-- @@236@@   (aquí va el cuerpo de la 236 sin begin/commit)
create temp table _r236 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _c236 on commit drop as
select '00000000-0000-4000-8236-0000000000a1'::uuid as owner1,
       '00000000-0000-4000-8236-0000000000a2'::uuid as owner2,
       '00000000-0000-4000-8236-0000000000b1'::uuid as manager_a,
       '00000000-0000-4000-8236-0000000000b2'::uuid as manager_b,
       '00000000-0000-4000-8236-0000000000c1'::uuid as cajero,
       '00000000-0000-4000-8236-0000000000d1'::uuid as contador,
       '00000000-0000-4000-8236-0000000000e1'::uuid as salonero;
grant select on _c236 to authenticated;

insert into public.locations (id, name) values ('prueba236a', 'Local Ficticio A'), ('prueba236b', 'Local Ficticio B')
on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo, socio_provisional_dias) values
  ('prueba236a', 'Local Ficticio A', true, 7), ('prueba236b', 'Local Ficticio B', true, 3);

insert into auth.users (id, raw_user_meta_data)
select u, jsonb_build_object('full_name', 'Ficticio 236 ' || k)
  from _c236 c, lateral (values (c.owner1, 'o1'), (c.owner2, 'o2'), (c.manager_a, 'ma'), (c.manager_b, 'mb'),
                                (c.cajero, 'ca'), (c.contador, 'co'), (c.salonero, 'sa')) v(u, k);
insert into public.profiles (id, full_name)
select u, 'Ficticio 236' from _c236 c, unnest(array[c.owner1, c.owner2, c.manager_a, c.manager_b, c.cajero, c.contador, c.salonero]) u
on conflict (id) do nothing;
update public.profiles p set role = 'owner', is_active = true from _c236 c where p.id in (c.owner1, c.owner2);
update public.profiles p set role = 'manager', is_active = true from _c236 c where p.id in (c.manager_a, c.manager_b);
update public.profiles p set role = 'cajero', is_active = true from _c236 c where p.id = c.cajero;
update public.profiles p set role = 'contador', is_active = true from _c236 c where p.id = c.contador;
update public.profiles p set role = 'salonero', is_active = true from _c236 c where p.id = c.salonero;
insert into public.profile_locations (profile_id, location_id, principal)
select manager_a, 'prueba236a', true from _c236 union all select manager_b, 'prueba236b', true from _c236;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.ok(c text, b boolean, d text default null) returns void language sql as
$$ insert into _r236 (caso, ok, detalle) values (c, coalesce(b, false), d) $$;
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  raise;
end $f$;
create function pg_temp.err_como(p_uid uuid, p_sql text) returns text language plpgsql as $f$
begin
  perform pg_temp.como(p_uid, p_sql);
  return null;
exception when others then
  return sqlstate || ':' || sqlerrm;
end $f$;
-- como «como», pero un error vuelve como {"error": …} (nada se escapa: un caso que falla no se lleva a los demás)
create function pg_temp.intentar(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
begin
  return coalesce(pg_temp.como(p_uid, p_sql), 'null'::jsonb);
exception when others then
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- miembro por su número de prueba
create function pg_temp.mid(n int) returns uuid language sql stable as $f$
  select m.id from public.club_miembros m where m.nombre = 'Anfitrión Ficticio ' || n $f$;
create function pg_temp.sumar(n int, loc text, verif boolean default true, mayor boolean default true) returns text language sql as $f$
  select format('public.club_socio_sumar_rol(%L::uuid, %L, %L, %L)', pg_temp.mid(n), verif, mayor, loc) $f$;
create function pg_temp.socio(n int) returns public.club_miembro_roles language sql stable as $f$
  select r from public.club_miembro_roles r where r.miembro_id = pg_temp.mid(n) and r.rol = 'socio' $f$;
-- lo que NO se tiene que tocar: los otros roles (fila entera), la persona (sin codigo_socio, que es del QR de socio),
-- sus movimientos (filas enteras) y su saldo
create function pg_temp.huella(n int) returns text language sql stable as $f$
  select md5(concat_ws('|',
    (select string_agg(to_jsonb(r)::text, ',' order by r.rol) from public.club_miembro_roles r where r.miembro_id = pg_temp.mid(n) and r.rol <> 'socio'),
    (select (to_jsonb(m) - 'codigo_socio')::text from public.club_miembros m where m.id = pg_temp.mid(n)),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.club_movimientos x where x.miembro_id = pg_temp.mid(n)),
    (select public.club_saldo_personas(pg_temp.mid(n))::text))) $f$;

-- ── datos: anfitriones ficticios ───────────────────────────────────────────────────────────────────────────────────
--  1 referente de A con saldo (2 movimientos) · 2 referente de A · 3 referente de B · 4 concierge de A con solicitud abierta
--  5 referente de A con el rol de socio dado de baja por él · 6 equipo de A · 7 referente de A dado de baja (persona)
--  8 socio puro de A (sin otro rol) · 9 referente de A con el socio pendiente (autoalta) · 10 referente de A ya socio activo
do $$
declare v uuid; i int; t text; l text;
begin
  for i in 1 .. 10 loop
    t := case when i = 4 then 'concierge_pm' when i = 6 then 'equipo' when i = 8 then 'socio' else 'referente' end;
    l := case when i = 3 then 'prueba236b' else 'prueba236a' end;
    insert into public.club_miembros (location_id, tipo, nombre) values (l, t, 'Anfitrión Ficticio ' || i) returning id into v;
    insert into public.club_miembros_contacto (miembro_id, location_id, telefono) values (v, l, '+1555023600' || lpad(i::text, 2, '0'));
  end loop;
  insert into public.club_movimientos (location_id, miembro_id, tipo, personas, personas_por_credito, valor_credito_crc, nota)
  values ('prueba236a', pg_temp.mid(1), 'ajuste', 9, 4, 1000, 'saldo ficticio'),
         ('prueba236a', pg_temp.mid(1), 'ajuste', 3, 4, 1000, 'saldo ficticio 2');
  insert into public.club_socio_solicitudes (location_id, miembro_id) values ('prueba236a', pg_temp.mid(4));
  insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por, mayor_edad_en, baja_por)
  values (pg_temp.mid(5), 'socio', 'baja', 'caja', now(), 'socio');
  update public.club_miembros set estado = 'baja' where id = pg_temp.mid(7);
  insert into public.club_miembro_roles (miembro_id, rol, estado, alta_por, mayor_edad_en)
  values (pg_temp.mid(9), 'socio', 'pendiente', 'autoalta', now()),
         (pg_temp.mid(10), 'socio', 'activo', 'caja', now());
end $$;
create temp table _h236 on commit drop as select i as n, pg_temp.huella(i) as h,
  (select m.token_portal from public.club_miembros m where m.id = pg_temp.mid(i)) as tok from generate_series(1, 10) i;

select pg_temp.ok('00 armado: 7 usuarios activos con su rol, 10 personas ficticias, saldo de 12 personas en el 1',
  (select count(*) from public.profiles p, _c236 c where p.is_active and p.id in (c.owner1, c.owner2, c.manager_a, c.manager_b, c.cajero, c.contador, c.salonero)) = 7
  and (select count(*) from generate_series(1, 10) i where pg_temp.mid(i) is not null) = 10
  and public.club_saldo_personas(pg_temp.mid(1)) = 12 and pg_temp.socio(1) is null and pg_temp.socio(4) is null);

-- ── 01 owner suma al referente 1: activo provisional, quien lo cargó, casillas, edad, aviso ─────────────────────────
do $$
declare r jsonb; s public.club_miembro_roles;
begin
  r := pg_temp.intentar((select owner1 from _c236), pg_temp.sumar(1, 'prueba236a'));
  s := pg_temp.socio(1);
  perform pg_temp.ok('01 owner: activo provisional (7 días del local A), registrado_por = quien lo cargó, alta en caja, edad y residencia',
    s.estado = 'activo' and s.provisional_hasta between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days' + interval '1 minute'
    and s.registrado_por = (select owner1 from _c236) and s.confirmado_en is null and s.alta_por = 'caja'
    and s.verifico_residencia and s.mayor_edad_en is not null and s.aviso_version is not null
    and (r->>'estado') = 'activo' and (r->>'provisional_hasta') is not null,
    r::text);
end $$;

-- ── 02 no toca los otros roles, sus créditos, sus movimientos ni el portal ───────────────────────────────────────────
select pg_temp.ok('02 referente 1: rol de referente, persona, movimientos, saldo y link del portal iguales; avisa link_portal_cambia = false',
  pg_temp.huella(1) = h.h
  and (select m.token_portal from public.club_miembros m where m.id = pg_temp.mid(1)) = h.tok
  and (select a.despues->>'link_portal_cambia' from public.club_auditoria a where a.accion = 'socio_sumar_rol' and a.objeto_id = pg_temp.mid(1)) = 'false'
  and public.club_saldo_personas(pg_temp.mid(1)) = 12
  and (select m.tipo from public.club_miembros m where m.id = pg_temp.mid(1)) = 'referente',
  concat_ws(' ', pg_temp.huella(1), h.h, public.club_saldo_personas(pg_temp.mid(1))))
from _h236 h where h.n = 1;

-- ── 03 la confirma alguien distinto de quien la cargó ───────────────────────────────────────────────────────────────
do $$
declare e text; r jsonb; s public.club_miembro_roles;
begin
  e := pg_temp.err_como((select owner1 from _c236), format('public.club_socio_confirmar(%L::uuid, %L)', pg_temp.mid(1), 'nota'));
  s := pg_temp.socio(1);
  perform pg_temp.ok('03a la misma persona no la confirma («La cargaste vos»); sigue provisional',
    e like '%La cargaste vos%' and s.provisional_hasta is not null and s.confirmado_en is null, coalesce(e, 'confirmó la misma persona'));
  r := pg_temp.intentar((select owner2 from _c236), format('public.club_socio_confirmar(%L::uuid, %L)', pg_temp.mid(1), 'la conozco'));
  s := pg_temp.socio(1);
  perform pg_temp.ok('03b otro owner la confirma: sin provisional, confirmado_por = el otro',
    s.provisional_hasta is null and s.confirmado_por = (select owner2 from _c236) and s.estado = 'activo', r::text);
end $$;

-- ── 04 manager: solo fichas de su local; 05 y el local de la caja también ────────────────────────────────────────────
do $$
declare e text; r jsonb;
begin
  e := pg_temp.err_como((select manager_a from _c236), pg_temp.sumar(3, 'prueba236a'));
  perform pg_temp.ok('04a manager de A con un anfitrión de B → 42501 «Ficha de otro local»; no se sumó nada',
    e = '42501:Ficha de otro local' and pg_temp.socio(3) is null, e);
  e := pg_temp.err_como((select manager_a from _c236), pg_temp.sumar(2, 'prueba236b'));
  perform pg_temp.ok('05 manager de A con la caja de B → 42501 «Sin permiso en ese local»',
    e = '42501:Sin permiso en ese local' and pg_temp.socio(2) is null, e);
  r := pg_temp.intentar((select manager_a from _c236), pg_temp.sumar(2, 'prueba236a'));
  perform pg_temp.ok('04b manager de A con su anfitrión: activo provisional, registrado_por = el manager',
    (pg_temp.socio(2)).estado = 'activo' and (pg_temp.socio(2)).registrado_por = (select manager_a from _c236), r::text);
  e := pg_temp.err_como((select manager_a from _c236), format('public.club_socio_confirmar(%L::uuid, %L)', pg_temp.mid(2), 'x'));
  perform pg_temp.ok('04c el mismo manager no confirma la suya', e like '%La cargaste vos%', e);
  r := pg_temp.intentar((select manager_b from _c236), pg_temp.sumar(3, 'prueba236b'));
  perform pg_temp.ok('04d manager de B con el anfitrión de B: sí', (pg_temp.socio(3)).estado = 'activo', r::text);
end $$;

-- ── 06 nadie más: cajero, contador, salonero → 42501; anon sin EXECUTE ───────────────────────────────────────────────
select pg_temp.ok('06 cajero, contador y salonero → 42501; anon sin EXECUTE; el 6 sigue sin socio',
  pg_temp.err_como(c.cajero, pg_temp.sumar(6, 'prueba236a')) like '42501:%'
  and pg_temp.err_como(c.contador, pg_temp.sumar(6, 'prueba236a')) like '42501:%'
  and pg_temp.err_como(c.salonero, pg_temp.sumar(6, 'prueba236a')) like '42501:%'
  and not has_function_privilege('anon', 'public.club_socio_sumar_rol(uuid,boolean,boolean,text)', 'execute')
  and pg_temp.socio(6) is null,
  pg_temp.err_como(c.cajero, pg_temp.sumar(6, 'prueba236a')))
from _c236 c;

-- ── 07 las casillas son obligatorias ─────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('07 sin «verifiqué que es local» o sin «mayor de 18» → error, nada escrito',
  pg_temp.err_como(c.owner1, pg_temp.sumar(6, 'prueba236a', false, true)) like '%verifiqué que es local%'
  and pg_temp.err_como(c.owner1, pg_temp.sumar(6, 'prueba236a', true, false)) like '%mayor de 18%'
  and pg_temp.err_como(c.owner1, pg_temp.sumar(6, 'prueba236a', null, null)) is not null
  and pg_temp.socio(6) is null,
  pg_temp.err_como(c.owner1, pg_temp.sumar(6, 'prueba236a', false, true)))
from _c236 c;

-- ── 08 casos que se frenan con un mensaje para la caja ───────────────────────────────────────────────────────────────
select pg_temp.ok('08 persona de baja, socio puro, socio pendiente y ya socio → se frenan; nada cambia',
  pg_temp.err_como(c.owner1, pg_temp.sumar(7, 'prueba236a')) like '%cuenta activa%'
  and pg_temp.err_como(c.owner1, pg_temp.sumar(8, 'prueba236a')) like '%No tiene otro rol activo%'
  and pg_temp.err_como(c.owner1, pg_temp.sumar(9, 'prueba236a')) like '%Validar socio%'
  and pg_temp.err_como(c.owner1, pg_temp.sumar(10, 'prueba236a')) like '%Ya es socio%'
  and (pg_temp.socio(9)).estado = 'pendiente' and pg_temp.socio(7) is null
  and (select bool_and(pg_temp.huella(h.n) = h.h) from _h236 h where h.n in (7, 8, 9, 10)),
  concat_ws(' | ', pg_temp.err_como(c.owner1, pg_temp.sumar(8, 'prueba236a')), pg_temp.err_como(c.owner1, pg_temp.sumar(9, 'prueba236a'))))
from _c236 c;

-- ── 09 la solicitud «sin rol de socio» queda atendida ────────────────────────────────────────────────────────────────
do $$
declare antes int; r jsonb; despues int;
begin
  antes := (select count(*) from jsonb_array_elements(pg_temp.como((select owner1 from _c236),
            '(select coalesce(jsonb_agg(to_jsonb(s)), ''[]'') from public.club_socio_solicitudes_abiertas() s)')) x
             where x->>'miembro_id' = pg_temp.mid(4)::text and x->>'estado_socio' = 'sin rol de socio');
  r := pg_temp.intentar((select owner1 from _c236), pg_temp.sumar(4, 'prueba236a'));
  despues := (select count(*) from jsonb_array_elements(pg_temp.como((select owner1 from _c236),
              '(select coalesce(jsonb_agg(to_jsonb(s)), ''[]'') from public.club_socio_solicitudes_abiertas() s)')) x
               where x->>'miembro_id' = pg_temp.mid(4)::text);
  perform pg_temp.ok('09 concierge 4 con solicitud «sin rol de socio»: sale de la lista, atendida por quien lo sumó; la respuesta la cuenta',
    antes = 1 and despues = 0 and (r->>'solicitudes_atendidas')::int = 1
    and exists (select 1 from public.club_socio_solicitudes q where q.miembro_id = pg_temp.mid(4)
                 and q.atendida_en is not null and q.atendida_por = (select owner1 from _c236))
    and pg_temp.huella(4) = (select h from _h236 where n = 4),
    concat_ws(' ', antes, despues, r));
end $$;

-- ── 10 auditoría ─────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.ok('10 auditoría «socio_sumar_rol»: actor, su rol, antes (otros roles) y después (local, casillas)',
  (select count(*) from public.club_auditoria a where a.accion = 'socio_sumar_rol') = 4   -- 1, 2, 3 y 4
  and exists (select 1 from public.club_auditoria a, _c236 c
               where a.accion = 'socio_sumar_rol' and a.objeto_id = pg_temp.mid(1) and a.actor = c.owner1 and a.rol = 'owner'
                 and a.antes->'otros_roles'->0->>'rol' = 'referente' and a.antes->>'socio' is null
                 and a.despues->>'local' = 'prueba236a' and a.despues->>'verifico_residencia' = 'true'
                 and a.despues->>'mayor_edad' = 'true')
  and exists (select 1 from public.club_auditoria a, _c236 c
               where a.accion = 'socio_sumar_rol' and a.objeto_id = pg_temp.mid(2) and a.actor = c.manager_a and a.rol = 'manager'),
  (select count(*)::text from public.club_auditoria a where a.accion = 'socio_sumar_rol'));

-- ── 11 un socio dado de baja (por él, desde el portal) vuelve, en persona ────────────────────────────────────────────
do $$
declare r jsonb; s public.club_miembro_roles;
begin
  r := pg_temp.intentar((select owner1 from _c236), pg_temp.sumar(5, 'prueba236a'));
  s := pg_temp.socio(5);
  perform pg_temp.ok('11 rol de socio en baja → activo provisional, sin marca de baja, confirmación borrada; el referente igual',
    s.estado = 'activo' and s.baja_por is null and s.provisional_hasta is not null and s.confirmado_en is null
    and s.registrado_por = (select owner1 from _c236) and pg_temp.huella(5) = (select h from _h236 where n = 5), r::text);
end $$;

-- ── 12 multi-local: los días del local de la caja; la ficha sigue en su local ───────────────────────────────────────
do $$
declare r jsonb; s public.club_miembro_roles;
begin
  r := pg_temp.intentar((select owner1 from _c236), pg_temp.sumar(6, 'prueba236b'));
  s := pg_temp.socio(6);
  perform pg_temp.ok('12 equipo 6 (de A) sumado en la caja de B: 3 días (los de B), la ficha sigue en A, equipo igual',
    s.estado = 'activo' and s.provisional_hasta between now() + interval '3 days' - interval '1 minute' and now() + interval '3 days' + interval '1 minute'
    and (select m.location_id from public.club_miembros m where m.id = pg_temp.mid(6)) = 'prueba236a'
    and pg_temp.huella(6) = (select h from _h236 where n = 6), r::text);
end $$;

-- ── 13 dos veces: la segunda se frena («Ya es socio») ───────────────────────────────────────────────────────────────
select pg_temp.ok('13 sumar dos veces al mismo → «Ya es socio»; un solo rol de socio',
  pg_temp.err_como(c.owner2, pg_temp.sumar(1, 'prueba236a')) like '%Ya es socio%'
  and (select count(*) from public.club_miembro_roles r where r.miembro_id = pg_temp.mid(1) and r.rol = 'socio') = 1,
  pg_temp.err_como(c.owner2, pg_temp.sumar(1, 'prueba236a')))
from _c236 c;

-- ── 14 vuelta atrás ──────────────────────────────────────────────────────────────────────────────────────────────────
-- @@236R@@   (aquí va el cuerpo de scripts/sql/236_rollback.sql sin begin/commit)
select pg_temp.ok('14 vuelta atrás: la función ya no existe; los socios sumados quedan como socios comunes',
  to_regprocedure('public.club_socio_sumar_rol(uuid,boolean,boolean,text)') is null and (pg_temp.socio(1)).estado = 'activo');

select n, case when ok then 'ok' else 'FALLA' end as r, caso, case when not ok then left(detalle, 400) end as detalle from _r236 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || greatest(count(*), 19) || case when bool_and(ok) and count(*) = 19 then ' TODO OK' else ' HAY FALLAS' end from _r236;
rollback;
