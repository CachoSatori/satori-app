-- Lectura por rol, paso 2 de 2: el pozo de propinas (tip_sessions) solo para owner, manager, contador y cajero.
-- NO es una migración todavía: entra con número propio, PR y firma cuando se cumpla la condición de docs/pases/PASE-305 («Paso 2»).
-- Antes de eso, la app vieja le mostraría propina en cero al personal. La batería de la 305 ya lo prueba.
begin;
do $guarda$ begin
  if to_regprocedure('public.mis_propinas(date)') is null then
    raise exception 'paso 2: falta mis_propinas (305): se para sin tocar nada';
  end if;
  if (select array_agg(p.policyname::text order by p.policyname::text collate "C") from pg_policies p where p.schemaname = 'public' and p.tablename = 'tip_sessions')
     is distinct from array['Todos ven sesiones de propinas', 'tip_sessions_op_write', 'tip_sessions_por_local']
     or (select md5(coalesce(p.qual, '') || '|' || coalesce(p.with_check, '') || '|' || p.cmd || '|' || p.permissive || '|' || p.roles::text) from pg_policies p
         where p.schemaname = 'public' and p.tablename = 'tip_sessions' and p.policyname = 'Todos ven sesiones de propinas') is distinct from 'a4d0a0e9aacc129de8d082c512aeeb3c' then
    raise exception 'paso 2: las políticas de tip_sessions no son las esperadas: se para sin tocar nada';
  end if;
end $guarda$;
drop policy "Todos ven sesiones de propinas" on public.tip_sessions;
create policy tip_sessions_lee_gestion on public.tip_sessions
  for select to authenticated
  using ((select public.get_my_role()) = any (array['owner', 'manager', 'contador', 'cajero']::public.user_role[]));
commit;
-- Vuelta atrás: drop policy tip_sessions_lee_gestion on public.tip_sessions;
--   create policy "Todos ven sesiones de propinas" on public.tip_sessions for select to authenticated using (public.get_my_role() is not null);
