-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 268 · Cron del reporte quincenal (jobid 4) a quincenas reales: días 1 y 16, 02:00 CR      ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Decisión del dueño (15-dic-2026; reemplaza la del 16-nov de «1 al 14»): los correos quincenales de ventas y
-- propinas cubren quincenas reales en hora CR: Q1 del 1 al 15 y Q2 del 16 al último día del mes. La Edge
-- `monthly-report` (periodo.ts, mismo PR) con body {"periodo":"quincena"} y sin quincena ni mes manda la ÚLTIMA
-- QUINCENA COMPLETA en CR: el 16 → Q1 del mes en curso; el 1 → Q2 del mes anterior.
--
-- Diseño (el más simple): UN solo job. El jobid 4 `satori-quincenal-report` pasa de `0 8 15 * *` a
-- `0 8 1,16 * *` (pg_cron corre en GMT: 08:00 UTC = 02:00 CR, sin horario de verano). Su comando NO cambia: es
-- el mismo `net.http_post` con el Bearer leído del Vault por nombre y body {"periodo":"quincena"}; acá solo se
-- llama a `cron.alter_job(..., schedule := ...)`, así que este archivo no arma ni repite ninguna llave ni header.
-- El día 1 corren a la vez el jobid 3 (mensual) y el 4 (Q2): llegan 4 correos (mes + Q2, ventas y propinas).
--
-- Guarda (se para con error, no adivina): el job 4 tiene que estar EXACTAMENTE como lo leímos en prod el 15-dic
-- (nombre, activo, horario `0 8 15 * *`, md5 del comando 122fa7131bc0c51dacf00c18dca8dedf). Si ya tiene el
-- horario nuevo y el mismo comando, no hace nada (re-ejecutable). Cualquier otra cosa: PARAR.
-- Sin pg_cron, o sin el job (staging, ramas de preview): no hace nada y lo avisa con NOTICE (no crea el job:
-- su comando apunta a prod y en staging no se usa pg_net).
--
-- Qué NO hace: no toca los jobs 3, 8 ni 10, ni tablas, funciones o permisos; no ejecuta la Edge.
-- R01: sin `select … for update` sobre cron.job; solo cron.alter_job.
-- Vuelta atrás: migración NUEVA con el cuerpo de scripts/sql/268_rollback.sql + revert de la Edge en el mismo PR; la 268
-- y su fila del ledger se quedan (regla 10, R14). Ver PASE-268 §9.
-- Pruebas: scripts/sql/268_pruebas.sh (Postgres local, shim de pg_cron) y la corrida en staging dentro de una
-- transacción descartada (PASE-268 §Prueba en staging).
begin;

do $mig$
declare
  c_nombre  constant text := 'satori-quincenal-report';
  c_viejo   constant text := '0 8 15 * *';
  c_nuevo   constant text := '0 8 1,16 * *';
  c_md5     constant text := '122fa7131bc0c51dacf00c18dca8dedf';
  r record;
  d record;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise notice '268: sin pg_cron en esta base, no se cambia nada';
    return;
  end if;

  select jobid, schedule, active, md5(command) as h into r from cron.job where jobname = c_nombre;
  if not found then
    raise notice '268: no existe el job % en esta base (staging o preview), no se cambia nada', c_nombre;
    return;
  end if;
  if (select count(*) from cron.job where jobname = c_nombre) <> 1 then
    raise exception '268 PARAR: hay más de un job %', c_nombre;
  end if;
  if r.h <> c_md5 then
    raise exception '268 PARAR: el comando del job % no es el leído el 15-dic (md5 %)', c_nombre, r.h;
  end if;
  if not r.active then
    raise exception '268 PARAR: el job % está apagado; no se reprograma sin saber por qué', c_nombre;
  end if;
  if r.schedule = c_nuevo then
    raise notice '268: el job % ya está en %, nada que hacer', c_nombre, c_nuevo;
    return;
  end if;
  if r.schedule <> c_viejo then
    raise exception '268 PARAR: el job % tiene el horario «%», se esperaba «%»', c_nombre, r.schedule, c_viejo;
  end if;

  perform cron.alter_job(job_id := r.jobid, schedule := c_nuevo);

  -- Verificación dentro de la transacción: mismo job, horario nuevo, mismo comando, activo.
  select jobid, schedule, active, md5(command) as h into d from cron.job where jobname = c_nombre;
  if d.jobid <> r.jobid or d.schedule <> c_nuevo or d.h <> c_md5 or not d.active then
    raise exception '268 PARAR: después del cambio el job % no quedó como se esperaba', c_nombre;
  end if;
  raise notice '268: job % (jobid %) pasó de % a %', c_nombre, r.jobid, c_viejo, c_nuevo;
end
$mig$;

commit;
