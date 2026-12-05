-- 230_rollback · vuelve `unif_on_cash_movement()` al cuerpo EXACTO de la 042 (rama (b) incluida: vuelve a crear tareas
-- en inventory_review_task). No toca las tareas, la tabla ni el trigger. Las tareas que no nacieron mientras la 230
-- estuvo aplicada NO se recrean solas (un pago nuevo o un update de un pago de mercadería sí crea la suya).
-- Si se revierte, también va un PR que saca supabase/migrations/230_*.sql de main (si queda, Branching la reaplica;
-- regla 10: si ya está en el ledger de prod, el .sql se queda y se revierte con una migración nueva).
do $guarda230r$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.unif_on_cash_movement()'::regprocedure) is distinct from 'ec591690dede949e3dbbafff1d70c3be' /* 230 */ then
    raise exception '230_rollback: unif_on_cash_movement no es la de la 230: se para sin tocar nada';
  end if;
end
$guarda230r$;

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

  -- (b) Vía mercadería: crear la tarea de revisión de inventario (INV-1) si no hay una activa.
  if NEW.classification = 'mercaderia' then
    if not exists (
      select 1 from public.inventory_review_task
       where cash_movement_id = NEW.id
         and status in ('PENDIENTE','EN_REVISION','COMPLETADA')
    ) then
      insert into public.inventory_review_task (
        cash_movement_id, supplier_id, document_id, status,
        classification, suggested_classification, suggested_confidence,
        amount_crc, currency, fx_rate, entry_date, created_by
      ) values (
        NEW.id, NEW.supplier_id,
        (select id from public.documents
           where linked_movement_id = NEW.id order by created_at desc limit 1),
        'PENDIENTE',
        NEW.classification, NEW.suggested_classification, NEW.suggested_confidence,
        NEW.amount_crc::numeric, NEW.currency::text, coalesce(NEW.exchange_rate, 1), v_date, auth.uid()
      );
    end if;
  end if;

  return null;
end $$;

comment on function public.unif_on_cash_movement() is null;
