-- 234_rollback · vuelta atrás de la mig 234 (saldos v2, PR 1: _fe_saldo_base y fe_saldos). UNA transacción.
-- La 234 solo crea dos funciones de lectura: no hay datos que exportar ni nada que devolver a otro cuerpo. Se sacan las dos y
-- el catálogo queda exactamente como antes (lo prueba el caso 92 de 234_pruebas.sql).
-- Si el PR 2 (créditos, control al aplicar) ya está aplicado, primero va SU vuelta atrás: llama a _fe_saldo_base y esta
-- se para. El .sql de la 234 no se borra del repo si ya está en el ledger (regla 10).
begin;
do $rb234$
begin
  if to_regprocedure('public._fe_saldo_base(text)') is null or to_regprocedure('public.fe_saldos(text)') is null then
    raise exception '234 rollback: la 234 no está aplicada: no hay nada que deshacer';
  end if;
  -- plpgsql no anota dependencias: se busca el nombre en los cuerpos de las otras funciones
  if exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
              where s.nspname = 'public' and p.proname not in ('fe_saldos', '_fe_saldo_base') and p.prosrc like '%\_fe\_saldo\_base%') then
    raise exception '234 rollback: algo depende de _fe_saldo_base (¿el PR 2?): primero su vuelta atrás';
  end if;
end
$rb234$;
drop function public.fe_saldos(text);
drop function public._fe_saldo_base(text);
commit;
