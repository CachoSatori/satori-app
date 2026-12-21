-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 297 · Nadie asienta un importe llamando directo a post_accounting_entry                ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ PLATA: lleva la firma del dueño antes del merge. Hallazgo del verificador del #605 (21-dic); viene de la 042.
--
-- Causa: `post_accounting_entry` es SECURITY DEFINER, inserta en `accounting_entries`, no pregunta el rol y `authenticated` la
--   podía ejecutar: cualquier sesión podía asentar un importe a mano.
-- Qué cambia: se le saca el EXECUTE a public, anon y authenticated. No se toca su cuerpo.
-- Qué NO cambia: los asientos automáticos. Solo la llaman `unif_on_cash_movement` (trigger de caja) y `complete_inventory_review`,
--   las dos SECURITY DEFINER del mismo dueño: la ejecutan con el permiso de ese dueño, no con el del usuario. La app no la llama.
-- No escribe asientos ni movimientos de caja (I5), no toca datos ni sagrados. Sin pg_net.
-- Vuelta atrás: scripts/sql/297_rollback.sql. Pruebas: scripts/sql/297_pruebas.py.

begin;

do $m297$
declare
  v_fn regprocedure := to_regprocedure('public.post_accounting_entry(date,text,numeric,text,uuid,text,text,numeric,uuid,text)');
  v text;
begin
  if v_fn is null then raise exception '297: no existe post_accounting_entry con esa firma: se para sin tocar nada'; end if;
  -- Guarda: toda función que la llama tiene que ser SECURITY DEFINER y del mismo dueño; si no, el revoke la rompería.
  select string_agg(p.proname, ', ') into v
    from pg_proc p join pg_proc d on d.oid = v_fn
   where p.oid <> v_fn and p.pronamespace = 'public'::regnamespace and p.prosrc ~* '\mpost_accounting_entry\M'
     and (not p.prosecdef or p.proowner <> d.proowner);
  if v is not null then raise exception '297: la llaman funciones que se romperían: %. Se para sin tocar nada', v; end if;

  execute format('revoke all on function %s from public, anon, authenticated', v_fn);
  if has_function_privilege('anon', v_fn, 'execute') or has_function_privilege('authenticated', v_fn, 'execute') then
    raise exception '297: sigue ejecutable por la API';
  end if;
end $m297$;

commit;
