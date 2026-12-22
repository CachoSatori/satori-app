-- 305_preludio_local · SOLO con `305_pruebas.py --local` (Postgres local). Corre dentro de la transacción descartada y deja las políticas y
-- permisos como staging (21-dic): en prod y staging cierre_read se creó a mano y las políticas viejas de la 001 se sacaron a mano.
-- Antes, una sola vez y fuera de la transacción: alter type public.user_role add value if not exists 'proveedor';
drop policy if exists gerencia_ve_entradas_propinas on public.tip_entries;
drop policy if exists empleado_ve_sus_entradas on public.tip_entries;
drop policy if exists owner_manager_gestionan_entradas on public.tip_entries;
drop policy if exists empleados_ven_sesion_abierta on public.tip_sessions;
drop policy if exists gerencia_ve_sesiones_propinas on public.tip_sessions;
drop policy if exists owner_manager_gestionan_sesiones_propinas on public.tip_sessions;
drop policy if exists owner_select_all_profiles on public.profiles;
drop policy if exists owner_update_all_profiles on public.profiles;
create policy cierre_read on public.cash_cierres_dia for select using (auth.role() = 'authenticated');
alter table public.cash_cierres_dia enable row level security;
alter table public.ventas_hist enable row level security;
grant usage on schema public, auth to anon, authenticated;
grant select, insert, update, delete on public.cash_cierres_dia, public.ventas_hist, public.tip_sessions, public.tip_entries to authenticated;
grant select on public.cash_cierres_dia to anon;
grant execute on function public.get_my_role(), public.mis_locales(), public.propinas_mis_empleados() to authenticated;
grant execute on all functions in schema auth to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
