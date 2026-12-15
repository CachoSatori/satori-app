-- 268_rollback · Cron del reporte quincenal: devuelve el jobid 4 `satori-quincenal-report` a `0 8 15 * *`
-- (cron.alter_job, R01; el comando no se toca). Guarda: se para si el job no está en el horario de la 268 o si su
-- comando cambió.
--
-- FILA 268 DEL LEDGER: en PROD nunca se borra ni se marca «reverted», y el .sql de la 268 SE QUEDA en main (regla 10,
-- R14): la vuelta atrás entra como MIGRACIÓN NUEVA con este cuerpo, por merge → Branching y con firma. En STAGING, si
-- se deshace una aplicación de prueba, la fila se borra a mano en la misma transacción:
-- delete from supabase_migrations.schema_migrations where version = '268';
--
-- OJO, va JUNTO con el revert del código de la Edge `monthly-report` (periodo.ts de antes, «1 al 14»), en el mismo
-- PR de la migración nueva: con la Edge nueva y el cron viejo, la corrida del día 15 mandaría la Q2 del mes ANTERIOR
-- (repetida). Si no se puede en el momento, lo seguro es APAGAR el job (cron.alter_job(job_id, active := false)), con
-- firma, y avisar. Detalle: docs/pases/PASE-268-quincenas-reales.md §9.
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

commit;
