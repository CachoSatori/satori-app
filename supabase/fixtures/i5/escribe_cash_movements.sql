-- Fixture de supabase/i5_cash_movements.test.ts: una migración que viola el invariante I5.
-- NO es una migración (no vive en supabase/migrations/); la prueba exige que el escáner la marque.
create or replace function public.fe_ejemplo_malo() returns void
language plpgsql as $$
begin
  update public.cash_movements set amount_crc = 0 where false;
end;
$$;
