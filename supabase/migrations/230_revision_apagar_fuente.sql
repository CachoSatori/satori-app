-- 230 · Apagar «Revisión» en la fuente (SPEC-flujo-compras-stock PR 9, costura D; D7 de la spec de bandeja).
-- ⚠ DECISIÓN DEL DUEÑO PENDIENTE: D-A4 (spec §5.2) opción (a) «se deja de crear tareas desde Caja», recomendada y
--   SIN FIRMA al armar este PR. No se aplica sin la firma (Branching la aplica al mergear).
--
-- QUÉ HACE: el trigger `cash_movements_unif` (042) hace dos cosas en cada insert/update de `cash_movements`:
--   (a) gasto operativo aprobado → asiento en `accounting_entries` (vía `post_accounting_entry`);
--   (b) egreso de mercadería → inserta una tarea PENDIENTE en `inventory_review_task`.
-- La 230 reemplaza `unif_on_cash_movement()` por el MISMO cuerpo sin la rama (b). La rama (a) queda letra por letra.
-- El trigger no se toca (sigue `after insert or update`, mismo nombre, misma función).
--
-- FUENTES QUE INSERTAN EN `inventory_review_task` (repo, 5-dic): una sola, la rama (b) de `unif_on_cash_movement`
-- (042). Ningún cliente inserta (InvRevision solo lee y cambia `supplier_id`), ninguna Edge la nombra. La guarda de
-- abajo además recorre TODAS las funciones de la base: si en la base donde corre aparece otra que inserte en la tabla,
-- se para sin tocar nada (así lo que diga el repo se confirma contra la base real al aplicar).
--
-- NO toca: las 1 010 tareas que ya existen (ni borra ni cambia ninguna), la tabla, sus policies, `complete_inventory_review`,
-- `discard_inventory_review`, `delete_movement_cascade`, `cash_movements` (ninguna escritura), `accounting_entries`,
-- sagrados, Bandeja ni Caja (el pago con foto sigue igual; solo deja de nacer la tarea).
-- Vuelta atrás: scripts/sql/230_rollback.sql (restaura el cuerpo de la 042 exacto). Pruebas: scripts/sql/230_pruebas.py.
-- PASE: docs/pases/PASE-230-revision-apagar-fuente.md.

-- ── 0. Guarda: el cuerpo vivo tiene que ser el de la 042 y la única fuente de tareas ────────────────────────────────
do $guarda230$
declare
  v_md5   text;
  v_otras text;
begin
  if to_regprocedure('public.unif_on_cash_movement()') is null or to_regclass('public.inventory_review_task') is null
     or to_regprocedure('public.post_accounting_entry(date,text,numeric,text,uuid,text,text,numeric,uuid,text)') is null then
    raise exception '230: falta la 040 o la 042 (unif_on_cash_movement / inventory_review_task / post_accounting_entry): se para sin tocar nada';
  end if;
  -- md5 del cuerpo sin espacios (mismo criterio que la 225). Valor: el cuerpo de supabase/migrations/042 tal cual;
  -- la §3 del PASE-230 lo confirma en PROD (solo lectura) antes de pedir la firma.
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into v_md5
    from pg_proc p where p.oid = 'public.unif_on_cash_movement()'::regprocedure;
  if v_md5 is distinct from 'aa5c998da6148355c6a5b2db66fe1711' /* 042 */ then
    raise exception '230: public.unif_on_cash_movement no es la de la 042 (md5 %): se para sin tocar nada', v_md5;
  end if;
  if not exists (select 1 from pg_trigger t
                  where t.tgrelid = 'public.cash_movements'::regclass and t.tgname = 'cash_movements_unif'
                    and t.tgfoid = 'public.unif_on_cash_movement()'::regprocedure and t.tgenabled <> 'D') then
    raise exception '230: el trigger cash_movements_unif no está o no usa unif_on_cash_movement: se para sin tocar nada';
  end if;
  -- ¿Hay otra fuente? Cualquier función (de cualquier esquema que no sea del sistema) que inserte en la tabla.
  select string_agg(n.nspname || '.' || p.proname, ', ' order by 1) into v_otras
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname not in ('pg_catalog', 'information_schema')
     and p.oid <> 'public.unif_on_cash_movement()'::regprocedure
     and p.prosrc ~* 'insert\s+into\s+("?public"?\s*\.\s*)?"?inventory_review_task"?';
  if v_otras is not null then
    raise exception '230: hay otra fuente que inserta en inventory_review_task (%): se para sin tocar nada', v_otras;
  end if;
end
$guarda230$;

-- ── 1. El mismo cuerpo de la 042 sin la rama (b) ───────────────────────────────────────────────────────────────────
create or replace function public.unif_on_cash_movement() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_date date;
begin
  v_date := (NEW.created_at at time zone 'America/Costa_Rica')::date;

  -- (a) Vía operativa: asiento de gasto al confirmarse el pago.
  if NEW.classification = 'operativa' and NEW.status = 'aprobado' and NEW.account_id is not null then
    perform public.post_accounting_entry(
      v_date, NEW.account_id, NEW.amount_crc::numeric,
      'cash_movement', NEW.id, 'gasto_operativo',
      NEW.currency::text, coalesce(NEW.exchange_rate, 1), null,
      'asiento operativo automático (unificación Bandeja↔Caja)'
    );
  end if;

  -- (b) Vía mercadería: APAGADA en la 230 (PR 9, D-A4). Ya no se crea la tarea de Revisión de inventario.

  return null;
end $$;

comment on function public.unif_on_cash_movement() is
  '042 + 230: asiento operativo al aprobarse un gasto operativo. Desde la 230 ya NO crea tareas en inventory_review_task (PR 9, D-A4).';
