-- 243 (bloque operacion2) · Club por local: cada usuario lee y opera el Club SOLO en sus locales; sin local, en ninguno.
--
-- Hallazgo (7-dic, cola (3) «Club por local antes de Nosara»): el cajero lee por RLS directo las fichas del Club de TODOS
-- los locales (club_miembros, club_miembro_roles, club_movimientos, club_negocios, club_visitas y la vista club_saldos;
-- sin contacto ni tokens). Las funciones SECURITY DEFINER del Club solo miraban el local del MANAGER (170/172/176): para
-- el cajero no había filtro. Y mis_locales() (091) le da Santa Teresa a quien no tiene local asignado. Latente hoy (solo
-- Santa Teresa con el Club encendido); Importante antes de que Nosara entre a la app. Decisión vigente D-G28-3: usuario
-- sin local asignado no ve ninguno.
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────────────────────────
--   1. club_mis_locales() (NUEVA, SECURITY DEFINER, STABLE): los locales del usuario PARA EL CLUB.
--      owner y contador activos → todos los locales (decisión 2 de la 091, igual que mis_locales) · cualquier otro rol
--      activo → solo sus filas de profile_locations, SIN el «santa-teresa» por defecto de la 091 · sin sesión o inactivo
--      → ninguno. EXECUTE para authenticated (la pantalla arma el selector con esto).
--   2. Los cuatro filtros del Club pasan de «solo el manager» a «todo rol que no sea owner ni contador», con
--      club_mis_locales():
--        · club_puede_ver_local(local): owner/contador activos → el local existe · resto activo → local ∈ club_mis_locales()
--          · null, sin sesión o inactivo → false.
--        · club_exigir_local(local) (170) y club_exigir_local_de(local) (172/176): cortan con 42501 a cualquier rol con
--          sesión que no sea owner ni contador si el local no es suyo (antes, solo al manager). Sin sesión (anon, el
--          portal por token) siguen sin hacer nada: cada núcleo decide, como hoy.
--        · club_ve_ficha(local) (176): el filtro de las LISTAS (club_buscar, solicitudes, por confirmar, retos, visitas
--          de la ficha) también para el cajero.
--      Con eso, las ~45 funciones envueltas de la 170/172/176 (y las que llaman a club_exigir_local) filtran al cajero sin
--      tocar ni una línea de su cuerpo. Las que NO dejan entrar al cajero siguen sin dejarlo (cada núcleo chequea su rol).
--   3. Seis funciones que miraban el local con puede_ver_local / mis_locales (091) pasan a club_puede_ver_local /
--      club_mis_locales — mismo cuerpo, solo ese cambio, y solo si el cuerpo es EXACTAMENTE el de hoy (md5):
--        club_caja_miembros y club_caja_solicitudes_socio (237: el «Miembros» del cajero) · club_alertas_inicio (164) ·
--        club_tablero_mes (160) · club_embudo_anfitrion (162) · club_locales_de_reporte (161, interna de Cohortes y Ranking).
--      Las de campañas (166) son solo del owner: quedan igual (para el owner no cambia nada).
--   4. RLS: las 17 políticas del Club que miran el local (176) cambian «no es manager → todo» por «owner o contador →
--      todo; el resto → solo club_mis_locales()». Así el cajero (y el manager sin local) dejan de leer fichas,
--      roles, movimientos, negocios y visitas de otros locales. La vista club_saldos (security_invoker) hereda el
--      filtro de club_movimientos. club_config y club_config_global quedan como están (configuración, no fichas: la
--      pantalla filtra la lista de locales con club_mis_locales()).
--
-- ── LO QUE NO CAMBIA ───────────────────────────────────────────────────────────────────────────────────────────────
--   · Owner: todo, como hoy. Contador: todos los locales, como hoy (decisión 2 de la 091), solo lo que su rol ya leía.
--   · El QR del SOCIO (/s/) sigue valiendo en todos los locales encendidos («Club compartido», 176): la visita va al local
--     de la caja (club_socio_visita chequea el local de la CAJA, que ahora tiene que ser del cajero).
--   · mis_locales() y puede_ver_local() (091) NO se tocan: las usan Caja, Ventas, Inventario y Mi Rendimiento, y el
--     cajero de prod hoy no tiene local asignado. Cambiar su «sin asignación = santa-teresa» es otra decisión.
--   · Ningún cuerpo de núcleo, ningún envoltorio de la 170/172/176, ninguna tabla, columna ni dato. No escribe
--     cash_movements (I5) ni ninguna tabla. Sin sagrados.
--
-- ⚠ ANTES DEL MERGE (decisión del dueño): un usuario activo sin local asignado que no sea owner ni contador deja de ver
--   el Club (lecturas vacías y 42501 al operar). La medición de prod va en el PR (por rol, sin nombres).
--
-- Guardas: aborta si algo de lo que reemplaza no es exactamente lo de hoy (md5 de cuerpos y políticas, iguales en prod y
-- staging al 10-dic). Vuelta atrás: scripts/sql/243_rollback.sql. Pruebas: scripts/sql/243_pruebas.sql (+ .py).
begin;

-- ── 0. Guardas: lo que reemplaza tiene que ser exactamente lo de hoy ───────────────────────────────────────────────
do $$
declare
  r record;
  v text;
begin
  for r in select * from (values
      ('public.club_puede_ver_local(text)',                         '0cd982208631254c96679302ca85e42d'),
      ('public.club_exigir_local(text)',                            'd909de2915366f8b3dafb0365fb3110b'),
      ('public.club_exigir_local_de(text)',                         '76dfc2b84898ea96124b1b0b73ac9ea1'),
      ('public.club_ve_ficha(text)',                                '8cb118ecd70edba7f40243d2edf17e16'),
      ('public.club_caja_miembros(text)',                           '05b43c332e25a29fc9497e1cc87aad71'),
      ('public.club_caja_solicitudes_socio(text)',                  'aea7908bc5590602e3d21837a27ed45c'),
      ('public.club_alertas_inicio(text)',                          '23037cea95ab330f712e073784ea2030'),
      ('public.club_tablero_mes(date,text)',                        '7c54bfc0aac0c86e5b20153a9cc78ae9'),
      ('public.club_embudo_anfitrion(date,text,boolean,uuid)',      '88ae0bd51a6e4b4e8aba2d7eb2e76d2c'),
      ('public.club_locales_de_reporte(text)',                      'bf26acd2396fa59e81f73698c4925baa')) x(fn, md5)
  loop
    if to_regprocedure(r.fn) is null then
      raise exception '243: falta %', r.fn;
    end if;
    select md5(p.prosrc) into v from pg_proc p where p.oid = to_regprocedure(r.fn);
    if v <> r.md5 then
      raise exception '243: % no es la de hoy (md5 %): no se reemplaza a ciegas', r.fn, v;
    end if;
  end loop;

  for r in select * from (values
      ('club_alertas',                   'club_alertas_gerencia',           '2d1e117b0c8e07a574427f9ba4556379', null),
      ('club_comparacion_vieja',         'club_comparacion_gerencia',       '2d1e117b0c8e07a574427f9ba4556379', null),
      ('club_cruces_manuales',           'club_cruces_gerencia',            '2d1e117b0c8e07a574427f9ba4556379', null),
      ('club_cruces_manuales_historial', 'club_cruces_hist_gerencia',       '2d1e117b0c8e07a574427f9ba4556379', null),
      ('club_cupones',                   'club_cupones_gerencia',           '2d1e117b0c8e07a574427f9ba4556379', null),
      ('club_cupones_contactos',         'club_cupones_contactos_gerencia', '7b76b4ee9ba53d569d72c5fccd0dc33a', null),
      ('club_excepciones_resueltas',     'club_exc_gerencia',               '2d1e117b0c8e07a574427f9ba4556379', null),
      ('club_miembro_roles',             'club_roles_staff',                '5512da12c3b1f5e4d8c7524eacab52c2', null),
      ('club_miembros',                  'club_staff_select',               'ac17820fa64ff7e11e10f94ff1c11c45', null),
      ('club_miembros_contacto',         'club_contacto_gerencia',          '2d1e117b0c8e07a574427f9ba4556379', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_movimientos',               'club_staff_select',               'cd3b42b5081316307062cbd817c5504b', null),
      ('club_negocios',                  'club_staff_select',               'ac17820fa64ff7e11e10f94ff1c11c45', null),
      ('club_pases',                     'club_pases_gerencia',             'c5f6965ee5df45798e955b23fb426ee1', null),
      ('club_primeros90',                'club_primeros90_ver',             '1306121fe0b68cae1a95f5d33bba1ade', null),
      ('club_resena_socio',              'club_resena_socio_ver',           '2d1e117b0c8e07a574427f9ba4556379', null),
      ('club_retos_ganados',             'club_retos_ganados_ver',          '17196be51a235ef4df41f8fc1233de38', null),
      ('club_visitas',                   'club_staff_select',               'ac17820fa64ff7e11e10f94ff1c11c45', null)) x(t, pol, mq, mc)
  loop
    if not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = r.t and p.policyname = r.pol
                     and md5(p.qual) = r.mq
                     and md5(coalesce(p.with_check, '')) = coalesce(r.mc, md5(''))) then
      raise exception '243: la política % de % no es la de hoy: no se reemplaza a ciegas', r.pol, r.t;
    end if;
  end loop;
end $$;

-- ── 1. Los locales del usuario para el Club (sin el «santa-teresa» por defecto) ───────────────────────────────────
create function public.club_mis_locales()
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when public.get_my_role() is null then array[]::text[]                       -- sin sesión o cuenta inactiva (069)
    when public.get_my_role() in ('owner', 'contador')                           -- decisión 2 de la 091: todos
      then coalesce((select array_agg(l.id order by l.id) from public.locations l), array[]::text[])
    else coalesce((select array_agg(pl.location_id order by pl.location_id) from public.profile_locations pl
                    where pl.profile_id = auth.uid()), array[]::text[])          -- D-G28-3: sin asignación, ninguno
  end
$$;
revoke all on function public.club_mis_locales() from public, anon;
grant execute on function public.club_mis_locales() to authenticated, service_role;
comment on function public.club_mis_locales() is
  '243: locales del usuario en el Club. owner/contador activos: todos; otro rol activo: solo profile_locations (sin asignación, ninguno: D-G28-3); sin sesión o inactivo: ninguno.';

-- ── 2. Los cuatro filtros: de «solo el manager» a «todo rol que no sea owner ni contador» ─────────────────────────
create or replace function public.club_puede_ver_local(p_location text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(p_location is not null and p_location = any (public.club_mis_locales()), false)
$$;
comment on function public.club_puede_ver_local(text) is
  '170/243: ¿el usuario ve este local del Club? owner/contador activos: cualquier local existente; otro rol activo: solo club_mis_locales() (sin asignación, ninguno); null, sin sesión o inactivo: false.';

create or replace function public.club_exigir_local(p_location text)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- Sin sesión (anon: portal por token) o cuenta inactiva: cada núcleo decide, como antes. Owner y contador: todos.
  if public.get_my_role() is null or public.get_my_role() in ('owner', 'contador') then
    return;
  end if;
  -- Cualquier otro rol (manager, cajero, salonero…): el local (resuelto como en cada función) tiene que ser suyo.
  if not public.club_puede_ver_local(public.club_local(p_location, false)) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
end;
$$;
comment on function public.club_exigir_local(text) is
  '170/243: corta con 42501 si el local (resuelto con club_local) no es del usuario. owner, contador y sin sesión: no hace nada.';

create or replace function public.club_exigir_local_de(p_location text)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if public.get_my_role() is null or public.get_my_role() in ('owner', 'contador') then
    return;
  end if;
  -- Objeto inexistente: nada que proteger; el núcleo contesta su «no encontrado» de siempre.
  if p_location is null then
    return;
  end if;
  if not public.club_puede_ver_local(p_location) then
    raise exception 'Ficha de otro local' using errcode = '42501';
  end if;
end;
$$;
comment on function public.club_exigir_local_de(text) is
  '172/176/243: corta con 42501 «Ficha de otro local» si el local del objeto no es del usuario. owner, contador, sin sesión u objeto inexistente (null): no hace nada.';

create or replace function public.club_ve_ficha(p_location text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.get_my_role() is null
      or public.get_my_role() in ('owner', 'contador')
      or public.club_puede_ver_local(p_location)
$$;
comment on function public.club_ve_ficha(text) is
  '176/243: filtro de las listas del Club. owner/contador (y sin sesión: el núcleo decide): true; cualquier otro rol: solo fichas de club_mis_locales().';

-- ── 3. Seis funciones: puede_ver_local / mis_locales (091) → club_puede_ver_local / club_mis_locales ──────────────
-- Mismo cuerpo, solo ese cambio (el md5 se comprobó arriba). create or replace conserva dueño, ACL y atributos.
do $$
declare
  r     record;
  v_def text;
  v_new text;
begin
  for r in select * from (values
      ('public.club_caja_miembros(text)', 1, 0),
      ('public.club_caja_solicitudes_socio(text)', 1, 0),
      ('public.club_alertas_inicio(text)', 3, 0),
      ('public.club_tablero_mes(date,text)', 1, 0),
      ('public.club_embudo_anfitrion(date,text,boolean,uuid)', 1, 1),
      ('public.club_locales_de_reporte(text)', 1, 1)) x(fn, n_pvl, n_ml)
  loop
    v_def := pg_get_functiondef(to_regprocedure(r.fn));
    if (select count(*) from regexp_matches(v_def, 'public\.puede_ver_local\(', 'g')) <> r.n_pvl
       or (select count(*) from regexp_matches(v_def, 'public\.mis_locales\(\)', 'g')) <> r.n_ml then
      raise exception '243: % no tiene las llamadas esperadas', r.fn;
    end if;
    v_new := replace(replace(v_def, 'public.puede_ver_local(', 'public.club_puede_ver_local('),
                     'public.mis_locales()', 'public.club_mis_locales()');
    execute v_new;
    -- después: ni una llamada a la 091
    select pg_get_functiondef(to_regprocedure(r.fn)) into v_def;
    if v_def ~ '(^|[^_])puede_ver_local\(' or v_def ~ '(^|[^_])mis_locales\(' then
      raise exception '243: % quedó con puede_ver_local / mis_locales', r.fn;
    end if;
  end loop;
end $$;

-- ── 4. RLS: «owner o contador → todo; el resto → solo club_mis_locales()» ─────────────────────────────────────────
-- Las mismas 17 políticas de la 176, con el mismo rol de entrada; cambia solo la parte del local.
alter policy club_alertas_gerencia on public.club_alertas using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_comparacion_gerencia on public.club_comparacion_vieja using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_cruces_gerencia on public.club_cruces_manuales using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_cruces_hist_gerencia on public.club_cruces_manuales_historial using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_cupones_gerencia on public.club_cupones using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_cupones_contactos_gerencia on public.club_cupones_contactos using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or exists (select 1 from public.club_cupones c where c.id = club_cupones_contactos.cupon_id
                    and c.location_id = any ((select public.club_mis_locales())::text[]))));
alter policy club_exc_gerencia on public.club_excepciones_resueltas using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_roles_staff on public.club_miembro_roles using (
  public.get_my_role() is not null
  and public.get_my_role() = any (array['owner', 'manager', 'cajero', 'contador']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or exists (select 1 from public.club_miembros m where m.id = club_miembro_roles.miembro_id
                    and m.location_id = any ((select public.club_mis_locales())::text[]))));
alter policy club_staff_select on public.club_miembros using (
  public.get_my_role() is not null
  and public.get_my_role() = any (array['owner', 'manager', 'cajero', 'contador']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_contacto_gerencia on public.club_miembros_contacto using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])))
with check (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_staff_select on public.club_movimientos using (
  public.get_my_role() is not null
  and public.get_my_role() = any (array['owner', 'manager', 'cajero', 'contador']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])
       or exists (select 1 from public.club_miembros m where m.id = club_movimientos.miembro_id
                    and m.location_id = any ((select public.club_mis_locales())::text[]))));
alter policy club_staff_select on public.club_negocios using (
  public.get_my_role() is not null
  and public.get_my_role() = any (array['owner', 'manager', 'cajero', 'contador']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_pases_gerencia on public.club_pases using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or exists (select 1 from public.club_miembros m where m.id = club_pases.miembro_id
                    and m.location_id = any ((select public.club_mis_locales())::text[]))));
alter policy club_primeros90_ver on public.club_primeros90 using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])
       or (location_id is null and exists (select 1 from public.club_miembros m where m.id = club_primeros90.miembro_id
                                             and m.location_id = any ((select public.club_mis_locales())::text[])))));
alter policy club_resena_socio_ver on public.club_resena_socio using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));
alter policy club_retos_ganados_ver on public.club_retos_ganados using (
  public.get_my_role() is not null and public.get_my_role() = any (array['owner', 'manager']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])
       or (location_id is null and exists (select 1 from public.club_miembros m where m.id = club_retos_ganados.miembro_id
                                             and m.location_id = any ((select public.club_mis_locales())::text[])))));
alter policy club_staff_select on public.club_visitas using (
  public.get_my_role() is not null
  and public.get_my_role() = any (array['owner', 'manager', 'cajero', 'contador']::public.user_role[])
  and ((select public.get_my_role()) = any (array['owner', 'contador']::public.user_role[])
       or location_id = any ((select public.club_mis_locales())::text[])));

-- ── 5. Después: ninguna política del Club mira mis_locales() (091) ni deja pasar por «no es manager» ──────────────
do $$
begin
  if exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename like 'club%'
               and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) ~ '(^|[^_])mis_locales\(') then
    raise exception '243: quedó una política del Club con mis_locales() (091)';
  end if;
  if exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename like 'club%'
               and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) ~* 'IS DISTINCT FROM ''manager''') then
    raise exception '243: quedó una política del Club con «no es manager → todo»';
  end if;
end $$;

commit;
