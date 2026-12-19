-- 284_preludio_local · SOLO para 284_pruebas en un Postgres 16 LOCAL armado con local_armar_base.sh (HASTA=283).
-- Nunca staging ni prod. La base local no tiene usuarios: crea UN owner activo ficticio (staging ya tiene uno), con los
-- triggers de usuario apagados solo durante este insert (la guardia SEC-01 pide un owner para crear el primero).
set session_replication_role = replica;
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8284-00000000000f', '{"full_name": "Owner Ficticio"}')
  on conflict (id) do nothing;
insert into public.profiles (id, full_name, role, is_active) values ('00000000-0000-4000-8284-00000000000f', 'Owner Ficticio', 'owner', true)
  on conflict (id) do update set role = 'owner', is_active = true;
set session_replication_role = origin;
