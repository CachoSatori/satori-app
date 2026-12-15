-- 268_pruebas · Cron del reporte quincenal a quincenas reales. SOLO Postgres local (lo arma scripts/sql/268_pruebas.sh:
-- base nueva con un shim de pg_cron, pg_net y Vault que imita su API; nunca staging ni prod). Termina en ROLLBACK.
--
-- MARCADORES que llena el runner: «@@268@@» → cuerpo de supabase/migrations/268_cron_quincenas_reales.sql sin
-- begin/commit y con el chequeo de extensión apuntando a 'plpgsql' (el shim no es una extensión); «@@268ORIG@@» →
-- el cuerpo sin begin/commit pero con el chequeo TAL CUAL (camino sin pg_cron: no hace nada); «@@268R@@» →
-- scripts/sql/268_rollback.sql sin begin/commit. Los casos que esperan un PARAR corren la migración en un
-- bloque con excepción capturada. Cada caso deja su resultado en _r268; al final RESUMEN y, si cae alguno, error.
begin;

create temp table _r268 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.caso(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r268 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det);
$f$;

-- 01 · Sin pg_cron (base de preview): no-op aunque no exista nada.
-- @@268ORIG@@
select pg_temp.caso('01 sin pg_cron: no-op', not exists (select 1 from cron.job));

-- 02 · Con pg_cron pero sin el job (staging): no-op, no lo crea.
-- @@268@@
select pg_temp.caso('02 sin el job: no lo crea', not exists (select 1 from cron.job));

-- Jobs 3, 4 y 10 con la forma de prod (leída el 15-dic) pero con una URL ficticia: ninguna prueba lleva el ref de prod
-- (src/refProdEnPruebas.test.ts). Por eso el runner cambia el md5 de la guarda (el de prod) por el del comando ficticio
-- (@@MD5PRUEBA@@). Que el md5 de la guarda es el del comando REAL de prod se probó en staging con pg_cron real (PASE-268 §6).
select cron.schedule('satori-monthly-report', '0 8 1 * *',
  $c$SELECT net.http_post( url := 'https://ejemplo.supabase.co/functions/v1/monthly-report', headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')), body := '{}'::jsonb ) AS request_id$c$);
select cron.schedule('satori-quincenal-report', '0 8 15 * *',
  $c$SELECT net.http_post( url := 'https://ejemplo.supabase.co/functions/v1/monthly-report', headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')), body := '{"periodo":"quincena"}'::jsonb ) AS request_id$c$);
select cron.schedule('satori-ventas-dia-contador', '0 13 1,16 * *',
  $c$SELECT net.http_post( url := 'https://ejemplo.supabase.co/functions/v1/ventas-dia-contador', headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')), body := '{"local":"santa-teresa"}'::jsonb, timeout_milliseconds := 120000 ) AS request_id$c$);
select pg_temp.caso('03 el job 4 ficticio tiene el md5 que espera la guarda (sustituida)',
  (select md5(command) from cron.job where jobname = 'satori-quincenal-report') = '@@MD5PRUEBA@@');
create temp table _antes on commit drop as select jobid, jobname, schedule, active, md5(command) as h from cron.job;

-- 04 · Aplicar la 268.
-- @@268@@
select pg_temp.caso('04 job 4: horario 0 8 1,16 (02:00 CR días 1 y 16)',
  (select schedule from cron.job where jobname = 'satori-quincenal-report') = '0 8 1,16 * *');
select pg_temp.caso('05 job 4: mismo jobid, mismo comando, activo',
  (select j.jobid = a.jobid and md5(j.command) = a.h and j.active
     from cron.job j join _antes a using (jobname) where jobname = 'satori-quincenal-report'));
select pg_temp.caso('06 jobs 3 y 10 sin cambios',
  (select count(*) from _antes a join cron.job j using (jobid)
    where a.jobname in ('satori-monthly-report', 'satori-ventas-dia-contador')
      and j.schedule = a.schedule and md5(j.command) = a.h and j.active) = 2);
select pg_temp.caso('07 sigue habiendo 3 jobs', (select count(*) from cron.job) = 3);

-- 08 · El comando corre igual: misma Edge, Bearer del Vault, body {"periodo":"quincena"} (la quincena la elige la Edge).
do $$ begin execute (select command from cron.job where jobname = 'satori-quincenal-report'); end $$;
select pg_temp.caso('08 llama a monthly-report con {"periodo":"quincena"} y el Bearer del Vault',
  (select url like '%/functions/v1/monthly-report' and body = '{"periodo":"quincena"}'::jsonb
     and headers->>'Authorization' = 'Bearer valor-ficticio-de-prueba' from _llamadas order by n desc limit 1));

-- 09 · Re-ejecutable: aplicar otra vez no cambia nada.
-- @@268@@
select pg_temp.caso('09 re-ejecutable',
  (select schedule = '0 8 1,16 * *' and md5(command) = '@@MD5PRUEBA@@' from cron.job where jobname = 'satori-quincenal-report'));

-- 10–12 · Guardas: horario inesperado, comando cambiado, job apagado → PARAR y no toca nada.
update cron.job set schedule = '0 9 15 * *' where jobname = 'satori-quincenal-report';
do $t$ begin
  begin
    -- @@268@@
    perform pg_temp.caso('10 horario inesperado: PARAR', false, 'no paró');
  exception when others then
    perform pg_temp.caso('10 horario inesperado: PARAR', sqlerrm like '268 PARAR%horario%', sqlerrm);
  end;
end $t$;
select pg_temp.caso('10b horario inesperado: queda como estaba',
  (select schedule from cron.job where jobname = 'satori-quincenal-report') = '0 9 15 * *');
update cron.job set schedule = '0 8 15 * *', command = command || ' ' where jobname = 'satori-quincenal-report';
do $t$ begin
  begin
    -- @@268@@
    perform pg_temp.caso('11 comando cambiado: PARAR antes de tocar (guarda de md5)', false, 'no paró');
  exception when others then
    perform pg_temp.caso('11 comando cambiado: PARAR antes de tocar (guarda de md5)', sqlerrm like '268 PARAR%comando%', sqlerrm);
  end;
end $t$;
update cron.job set command = rtrim(command), active = false where jobname = 'satori-quincenal-report';
do $t$ begin
  begin
    -- @@268@@
    perform pg_temp.caso('12 job apagado: PARAR antes de tocar (guarda de apagado)', false, 'no paró');
  exception when others then
    perform pg_temp.caso('12 job apagado: PARAR antes de tocar (guarda de apagado)', sqlerrm like '268 PARAR%apagado%', sqlerrm);
  end;
end $t$;
select pg_temp.caso('12b job apagado: sigue en 0 8 15 y apagado',
  (select schedule = '0 8 15 * *' and not active from cron.job where jobname = 'satori-quincenal-report'));

-- 13 · Rollback: vuelve a 0 8 15 con el mismo comando y NO borra la fila del ledger (en prod va como migración nueva).
update cron.job set active = true where jobname = 'satori-quincenal-report';
-- @@268@@
insert into supabase_migrations.schema_migrations (version, name) values ('268', 'cron_quincenas_reales');
-- @@268R@@
select pg_temp.caso('13 rollback: job 4 vuelve a 0 8 15 con el mismo comando',
  (select schedule = '0 8 15 * *' and md5(command) = '@@MD5PRUEBA@@' and active from cron.job where jobname = 'satori-quincenal-report'));
select pg_temp.caso('14 rollback: NO toca el ledger (la fila 268 se queda; regla 10 / R14)',
  exists (select 1 from supabase_migrations.schema_migrations where version = '268'));
select pg_temp.caso('15 rollback: jobs 3 y 10 intactos',
  (select count(*) from _antes a join cron.job j using (jobid)
    where a.jobname <> 'satori-quincenal-report' and j.schedule = a.schedule and md5(j.command) = a.h) = 2);

do $$
declare v_ok int; v_mal int; v_tot int; v_esp constant int := 17; r record;
begin
  for r in select caso, detalle from _r268 where not ok order by n loop
    raise warning '268 FALLA % — %', r.caso, coalesce(r.detalle, '');
  end loop;
  select count(*) filter (where ok), count(*) filter (where not ok), count(*) into v_ok, v_mal, v_tot from _r268;
  raise notice '268 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_tot;
  if v_mal > 0 or v_tot <> v_esp then
    raise exception '268-FALLAN: % · pasaron % / fallaron %', case when v_tot <> v_esp then 'faltan casos' else 'casos caídos' end, v_ok, v_mal;
  end if;
end $$;

rollback;
