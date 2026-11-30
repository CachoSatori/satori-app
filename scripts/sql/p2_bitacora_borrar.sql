-- P2 · borra la bitácora temporal. SOLO STAGING (ref hwiatgicyyqyezqwldia).
-- Correr DESPUÉS de guardar la salida de p2_bitacora_medir.sql (la medición se pierde al borrar).
-- Si el conector pide confirmar el DROP y se cancela, NO se reescribe para esquivarlo (ESTADO regla 14):
-- lo corre la sesión de CC del dueño.

begin;
set local lock_timeout = '5s';

do $$
begin
  if (select system_identifier::text from pg_control_system()) <> '7642734024280108049' then
    raise exception 'P2: esta base no es staging (hwiatgic…). No se borra nada.';
  end if;
end $$;

drop trigger if exists tmp_p2_bitacora_ins on public.pos_ndf_tickets;
drop trigger if exists tmp_p2_bitacora_upd on public.pos_ndf_tickets;
drop function if exists public.tmp_p2_bitacora_trg();
drop table if exists public.tmp_p2_bitacora;

commit;

-- Después: 0 y 0.
select (select count(*) from pg_trigger where tgname like 'tmp_p2_%') as triggers,
       (select count(*) from pg_class where relname = 'tmp_p2_bitacora') as tablas;
