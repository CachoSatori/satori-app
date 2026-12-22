-- 305 · Vuelta atrás: las dos políticas como estaban y sin mis_propinas. Si el paso 2 ya entró, primero su vuelta atrás.
-- Con la 305 en el ledger de prod, va como migración nueva (regla 10). La app nueva sigue andando: sin la función usa la lectura de antes.
begin;
do $g$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'tip_sessions' and policyname = 'Todos ven sesiones de propinas') then
    raise exception '305 rollback: el paso 2 está aplicado; volvé atrás ese primero (sin mis_propinas el personal se queda sin su propina)';
  end if;
end $g$;
drop policy cierre_read on public.cash_cierres_dia;
create policy cierre_read on public.cash_cierres_dia for select using (auth.role() = 'authenticated');
drop policy ventas_hist_read on public.ventas_hist;
create policy ventas_hist_read on public.ventas_hist for select to authenticated using ((select public.get_my_role()) is not null);
drop function public.mis_propinas(date);
commit;
