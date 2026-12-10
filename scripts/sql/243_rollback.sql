-- Vuelta atrás de la 243 (Club por local). Deja los filtros del Club como estaban al 10-dic (170/172/176: solo el
-- manager, con mis_locales() de la 091) y borra club_mis_locales(). No toca datos (la 243 no escribe ninguna tabla).
-- Orden inverso: políticas → seis funciones (club_puede_ver_local → puede_ver_local, club_mis_locales → mis_locales) →
-- cuatro filtros → club_mis_locales → fila del ledger. Regla 10: si la 243 ya está en el ledger de prod, su .sql se queda en
-- main y la vuelta atrás va como migración nueva con este cuerpo (sin el delete del ledger).
-- Conviene revertir en el mismo momento el código de la app (el selector usa club_mis_locales: sin ella cae a «sin locales»).
begin;

-- ── 1. Políticas: las 17 de la 176, tal cual ──────────────────────────────────────────────────────────────────────
alter policy club_staff_select on public.club_miembros using (
  get_my_role() is not null and get_my_role() in ('owner','manager','cajero','contador')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_staff_select on public.club_negocios using (
  get_my_role() is not null and get_my_role() in ('owner','manager','cajero','contador')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_staff_select on public.club_movimientos using (
  get_my_role() is not null and get_my_role() in ('owner','manager','cajero','contador')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])
       or exists (select 1 from public.club_miembros m
                   where m.id = club_movimientos.miembro_id and m.location_id = any ((select public.mis_locales())::text[]))));
alter policy club_staff_select on public.club_visitas using (
  get_my_role() is not null and get_my_role() in ('owner','manager','cajero','contador')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_roles_staff on public.club_miembro_roles using (
  get_my_role() is not null and get_my_role() in ('owner','manager','cajero','contador')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or exists (select 1 from public.club_miembros m
                   where m.id = club_miembro_roles.miembro_id and m.location_id = any ((select public.mis_locales())::text[]))));
alter policy club_alertas_gerencia on public.club_alertas using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_comparacion_gerencia on public.club_comparacion_vieja using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_cruces_gerencia on public.club_cruces_manuales using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_cruces_hist_gerencia on public.club_cruces_manuales_historial using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_cupones_gerencia on public.club_cupones using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_cupones_contactos_gerencia on public.club_cupones_contactos using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or exists (select 1 from public.club_cupones c
                   where c.id = club_cupones_contactos.cupon_id and c.location_id = any ((select public.mis_locales())::text[]))));
alter policy club_exc_gerencia on public.club_excepciones_resueltas using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_contacto_gerencia on public.club_miembros_contacto
  using (
    get_my_role() is not null and get_my_role() in ('owner','manager')
    and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
         or location_id = any ((select public.mis_locales())::text[])))
  with check (
    get_my_role() is not null and get_my_role() in ('owner','manager')
    and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
         or location_id = any ((select public.mis_locales())::text[])));
alter policy club_pases_gerencia on public.club_pases using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or exists (select 1 from public.club_miembros m
                   where m.id = club_pases.miembro_id and m.location_id = any ((select public.mis_locales())::text[]))));
alter policy club_primeros90_ver on public.club_primeros90 using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])
       or (location_id is null and exists (select 1 from public.club_miembros m
                   where m.id = club_primeros90.miembro_id and m.location_id = any ((select public.mis_locales())::text[])))));
alter policy club_resena_socio_ver on public.club_resena_socio using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])));
alter policy club_retos_ganados_ver on public.club_retos_ganados using (
  get_my_role() is not null and get_my_role() in ('owner','manager')
  and ((select public.get_my_role()) is distinct from 'manager'::public.user_role
       or location_id = any ((select public.mis_locales())::text[])
       or (location_id is null and exists (select 1 from public.club_miembros m
                   where m.id = club_retos_ganados.miembro_id and m.location_id = any ((select public.mis_locales())::text[])))));

-- ── 2. Las seis funciones vuelven a la 091 ────────────────────────────────────────────────────────────────────────
do $$
declare
  r     record;
  v_def text;
begin
  for r in select * from (values
      ('public.club_caja_miembros(text)'), ('public.club_caja_solicitudes_socio(text)'), ('public.club_alertas_inicio(text)'),
      ('public.club_tablero_mes(date,text)'), ('public.club_embudo_anfitrion(date,text,boolean,uuid)'),
      ('public.club_locales_de_reporte(text)')) x(fn)
  loop
    v_def := pg_get_functiondef(to_regprocedure(r.fn));
    execute replace(replace(v_def, 'public.club_puede_ver_local(', 'public.puede_ver_local('),
                    'public.club_mis_locales()', 'public.mis_locales()');
  end loop;
end $$;

-- ── 3. Los cuatro filtros, como al 10-dic (170/176) ───────────────────────────────────────────────────────────────
create or replace function public.club_puede_ver_local(p_location text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when p_location is null then false
    when public.get_my_role() in ('owner', 'contador') then true                 -- get_my_role(): null si está inactivo (069)
    when public.get_my_role() = 'manager' then p_location = any (public.mis_locales())
    else false
  end
$$;
comment on function public.club_puede_ver_local(text) is
  '170: ¿el usuario ve este local del Club? owner/contador activos: todos; manager activo: solo mis_locales() (091); resto: ninguno.';

create or replace function public.club_exigir_local(p_location text)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- Solo el manager. Los demás roles siguen igual que hoy: cada función ya decide si los deja entrar.
  if public.get_my_role() is distinct from 'manager'::public.user_role then
    return;
  end if;
  -- Igual que cada función: sin dato, el único local con el Club encendido («todos mis locales» = solo los suyos).
  if not public.club_puede_ver_local(public.club_local(p_location, false)) then
    raise exception 'Sin permiso en ese local' using errcode = '42501';
  end if;
end;
$$;
comment on function public.club_exigir_local(text) is
  '170: para el manager, corta con 42501 si el local (resuelto con club_local) no es suyo. Para otros roles no hace nada.';

create or replace function public.club_exigir_local_de(p_location text)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- Solo el manager. Los demás roles siguen igual que hoy: cada función ya decide si los deja entrar.
  if public.get_my_role() is distinct from 'manager'::public.user_role then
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
  '172/176: para el manager, corta con 42501 «Ficha de otro local» si el local del objeto (miembro, cupón, movimiento…) no es suyo (club_puede_ver_local). Sin objeto (null) o con otro rol no hace nada.';

create or replace function public.club_ve_ficha(p_location text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.get_my_role() is distinct from 'manager'::public.user_role
      or public.club_puede_ver_local(p_location)
$$;
comment on function public.club_ve_ficha(text) is
  '176: filtro de las listas del Club. Manager: solo fichas de sus locales (club_puede_ver_local); cualquier otro rol: true.';

-- ── 4. Sin club_mis_locales y sin la fila del ledger ──────────────────────────────────────────────────────────────
drop function public.club_mis_locales();
delete from supabase_migrations.schema_migrations where version = '243';

-- ── 5. Comprobación: los cuerpos volvieron EXACTAMENTE a los de hoy (md5 de la guarda de la 243) ──────────────────
do $$
declare r record; v text;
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
    select md5(p.prosrc) into v from pg_proc p where p.oid = to_regprocedure(r.fn);
    if v is distinct from r.md5 then
      raise exception '243 rollback: % no volvió a la de antes (md5 %)', r.fn, v;
    end if;
  end loop;
  if to_regprocedure('public.club_mis_locales()') is not null then
    raise exception '243 rollback: quedó club_mis_locales';
  end if;
  -- las 17 políticas, exactamente como antes (md5 de la guarda de la 243)
  for r in select * from (values
      ('club_alertas', 'club_alertas_gerencia', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_comparacion_vieja', 'club_comparacion_gerencia', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_cruces_manuales', 'club_cruces_gerencia', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_cruces_manuales_historial', 'club_cruces_hist_gerencia', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_cupones', 'club_cupones_gerencia', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_cupones_contactos', 'club_cupones_contactos_gerencia', '7b76b4ee9ba53d569d72c5fccd0dc33a'),
      ('club_excepciones_resueltas', 'club_exc_gerencia', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_miembro_roles', 'club_roles_staff', '5512da12c3b1f5e4d8c7524eacab52c2'),
      ('club_miembros', 'club_staff_select', 'ac17820fa64ff7e11e10f94ff1c11c45'),
      ('club_miembros_contacto', 'club_contacto_gerencia', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_movimientos', 'club_staff_select', 'cd3b42b5081316307062cbd817c5504b'),
      ('club_negocios', 'club_staff_select', 'ac17820fa64ff7e11e10f94ff1c11c45'),
      ('club_pases', 'club_pases_gerencia', 'c5f6965ee5df45798e955b23fb426ee1'),
      ('club_primeros90', 'club_primeros90_ver', '1306121fe0b68cae1a95f5d33bba1ade'),
      ('club_resena_socio', 'club_resena_socio_ver', '2d1e117b0c8e07a574427f9ba4556379'),
      ('club_retos_ganados', 'club_retos_ganados_ver', '17196be51a235ef4df41f8fc1233de38'),
      ('club_visitas', 'club_staff_select', 'ac17820fa64ff7e11e10f94ff1c11c45')) x(t, fn, md5)
  loop
    if not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = r.t
                     and p.policyname = r.fn and md5(p.qual) = r.md5) then
      raise exception '243 rollback: la política % de % no volvió a la de antes', r.fn, r.t;
    end if;
  end loop;
  if not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = 'club_miembros_contacto'
                   and p.policyname = 'club_contacto_gerencia' and md5(p.with_check) = '2d1e117b0c8e07a574427f9ba4556379') then
    raise exception '243 rollback: el with_check de club_contacto_gerencia no volvió al de antes';
  end if;
  if exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename like 'club%'
               and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) ~ 'club_mis_locales') then
    raise exception '243 rollback: quedó una política con club_mis_locales';
  end if;
end $$;

commit;
