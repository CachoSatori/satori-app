-- Vuelta atrás de la 268 (cron del reporte quincenal a quincenas reales). Devuelve el jobid 4
-- `satori-quincenal-report` a `0 8 15 * *` (cron.alter_job, R01; el comando no se toca) y borra la fila 268 del ledger.
--
-- OJO, va JUNTO con el revert del merge de la Edge `monthly-report` (periodo.ts de antes, «1 al 14»): con la Edge
-- nueva y el cron viejo, la corrida del día 15 mandaría la Q2 del mes ANTERIOR (repetida). Si no se puede revertir
-- la Edge en el momento, la alternativa segura es APAGAR el job (cron.alter_job(job_id, active := false)) y avisar.
-- EN EL MISMO MOMENTO: un PR que saca supabase/migrations/268_cron_quincenas_reales.sql de main (si queda,
-- Branching la vuelve a aplicar; regla 10). Si la 268 ya está en el ledger y hay que dejarla, la alternativa sin
-- tocar el ledger es solo el alter_job de abajo + una migración nueva hacia adelante (R14).
-- Guarda: se para si el job no está en el horario de la 268 o si su comando cambió.
begin;

do $$
declare r record;
begin
  select jobid, schedule, active, md5(command) as h into r from cron.job where jobname = 'satori-quincenal-report';
  if not found then raise exception 'PARAR: no está el job satori-quincenal-report'; end if;
  if r.h <> '122fa7131bc0c51dacf00c18dca8dedf' then raise exception 'PARAR: el comando del job cambió (md5 %)', r.h; end if;
  if r.schedule <> '0 8 1,16 * *' then raise exception 'PARAR: el job tiene «%», se esperaba el de la 268', r.schedule; end if;
  perform cron.alter_job(job_id := r.jobid, schedule := '0 8 15 * *');
  if (select schedule from cron.job where jobid = r.jobid) <> '0 8 15 * *' then
    raise exception 'PARAR: el horario no volvió';
  end if;
end $$;

delete from supabase_migrations.schema_migrations where version = '268';

commit;
