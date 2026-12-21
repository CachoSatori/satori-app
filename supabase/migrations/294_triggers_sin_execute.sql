-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 294 · Las 3 funciones de trigger SECURITY DEFINER dejan de ser ejecutables por la API ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Hallazgo G-037 #440 (auditoría externa). ⛔ Lleva la firma del dueño antes del merge.
--
-- Qué cierra: `handle_new_user`, `log_movement_edit` y `unif_on_cash_movement` conservan el EXECUTE de fábrica
--   (PUBLIC, anon, authenticated). Son funciones de trigger: llamarlas sueltas da error, así que hoy no hay fuga. Es
--   defensa en profundidad: nadie las necesita por la API.
-- Qué NO cambia: los triggers siguen disparando igual. Postgres revisa el EXECUTE de la función al CREAR el trigger, no
--   cada vez que dispara. No se toca ningún cuerpo, trigger, tabla ni dato. service_role y postgres quedan como están.
-- Afuera a propósito: `get_my_role()`. Hay políticas para {public} que la llaman; sin EXECUTE, una consulta de anon a esas
--   tablas pasaría de «0 filas» a error 42501. Para anon devuelve null: no expone nada.
-- No escribe movimientos de caja (I5) ni toca sagrados. Sin pg_net.
-- Vuelta atrás: scripts/sql/294_rollback.sql. Pruebas: scripts/sql/294_pruebas.sql.

begin;

do $m294$
declare
  v_fns text[] := array['handle_new_user', 'log_movement_edit', 'unif_on_cash_movement'];
  v_f text; v_mal text;
begin
  -- Guarda: las tres existen, devuelven trigger y tienen un trigger que las usa. Si no, se para sin tocar nada.
  foreach v_f in array v_fns loop
    if not exists (select 1 from pg_proc p join pg_trigger t on t.tgfoid = p.oid
                    where p.oid = to_regprocedure('public.' || v_f || '()') and p.prorettype = 'trigger'::regtype) then
      raise exception '294: public.%() no es una función de trigger en uso: se para sin tocar nada', v_f;
    end if;
    execute format('revoke all on function public.%I() from public, anon, authenticated', v_f);
  end loop;

  -- Verificación: ninguna función de trigger SECURITY DEFINER de public queda ejecutable por anon o authenticated.
  select string_agg(p.proname, ', ' order by p.proname) into v_mal
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.proname = any (v_fns)
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  if v_mal is not null then
    raise exception '294: siguen ejecutables por la API: %', v_mal;
  end if;
end $m294$;

commit;
