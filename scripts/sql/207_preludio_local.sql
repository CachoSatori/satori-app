-- 207_preludio_local · SOLO con `207_pruebas.py --local` (Postgres 16 armado con `local_armar_base.sh`). Corre DENTRO de la
-- transacción descartada, antes de todo. En staging NO va.
-- R38 (30-nov): la base local sale de las migraciones del repo y se apartó de la real. Este preludio la deja como
-- staging y prod (leído en solo lectura el 30-nov):
--   · `cash_movements.status` es TEXT con CHECK (pendiente / aprobado / rechazado), no el enum `movement_status` de la
--     001 (que en staging y prod no existe). Las políticas que miran `status` se recrean igual.
--   · el enum de moneda se llama `currency` (en la 001, `currency_type`).
-- Privilegios por defecto como Supabase: toda tabla y función nueva de public nace con permisos para anon y
-- authenticated (por eso la 207 los revoca; sin esto, las pruebas de permisos no muerden).
grant usage on schema public, auth to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;

do $preludio207$
declare
  p record;
  pols text[] := '{}';
  s text;
begin
  if (select udt_name from information_schema.columns
       where table_schema = 'public' and table_name = 'cash_movements' and column_name = 'status') = 'movement_status' then
    for p in select * from pg_policies
              where schemaname = 'public' and tablename = 'cash_movements'
                and (coalesce(qual, '') ~ '\mstatus\M' or coalesce(with_check, '') ~ '\mstatus\M') loop
      pols := pols || format('create policy %I on public.cash_movements as %s for %s to %s%s%s', p.policyname, p.permissive,
                             p.cmd, array_to_string(p.roles, ', '),
                             case when p.qual is not null then ' using (' || p.qual || ')' else '' end,
                             case when p.with_check is not null then ' with check (' || p.with_check || ')' else '' end);
      execute format('drop policy %I on public.cash_movements', p.policyname);
    end loop;
    alter table public.cash_movements alter column status drop default;
    alter table public.cash_movements alter column status type text using status::text;
    alter table public.cash_movements alter column status set default 'pendiente';
    alter table public.cash_movements add constraint cash_movements_status_check
      check (status = any (array['pendiente', 'aprobado', 'rechazado']));
    foreach s in array pols loop
      execute replace(s, '::movement_status', '::text');
    end loop;
  end if;
  -- el enum tampoco existe en staging ni prod: se saca si ya nadie lo usa
  -- (si solo lo usa un cast que dejó otro preludio local, el cast se va con él)
  if to_regtype('public.movement_status') is not null
     and not exists (select 1 from pg_depend d where d.refobjid = 'public.movement_status'::regtype and d.deptype = 'n'
                       and d.classid <> 'pg_cast'::regclass) then
    drop type public.movement_status cascade;
  end if;
  if to_regtype('public.currency_type') is not null and to_regtype('public.currency') is null then
    alter type public.currency_type rename to currency;
  end if;
end
$preludio207$;
