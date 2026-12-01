-- 211_preludio_local · SOLO con `211_pruebas.py --local`, DESPUÉS de 207_preludio_local.sql y dentro de la transacción
-- descartada. En staging NO va.
-- R38 (1-dic, ronda 4 de la 211): en staging y prod `cash_movements.movement_type` es TEXT con CHECK (leído en solo
-- lectura el 1-dic: `cash_movements_movement_type_check`, seis valores) y el enum `movement_type` de la 001 NO existe.
-- La base local sale de las migraciones del repo y lo tiene como enum: este preludio la deja como staging y prod.
do $preludio211$
begin
  if (select udt_name from information_schema.columns
       where table_schema = 'public' and table_name = 'cash_movements' and column_name = 'movement_type') = 'movement_type' then
    alter table public.cash_movements alter column movement_type type text using movement_type::text;
    alter table public.cash_movements add constraint cash_movements_movement_type_check
      check (movement_type = any (array['ingreso', 'egreso_mercaderia', 'egreso_personal', 'egreso_operativo', 'egreso_socios',
                                        'traspaso']));
  end if;
  if to_regtype('public.movement_type') is not null
     and not exists (select 1 from pg_depend d where d.refobjid = 'public.movement_type'::regtype and d.deptype = 'n'
                       and d.classid <> 'pg_cast'::regclass) then
    drop type public.movement_type cascade;
  end if;
end
$preludio211$;
