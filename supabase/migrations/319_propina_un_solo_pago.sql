-- 319 · Una propina de turno tiene UN solo pago vivo en Caja (pagado o pendiente). PLATA: lleva firma del dueño.
--
-- Hasta acá lo cuidaba solo la pantalla: dos aparatos en el mismo segundo, o una pestaña cambiada con el pago en vuelo, podían
-- registrar dos veces la misma propina (6 casos en julio de 2026). «La misma» = mismo local y misma descripción, con la subcategoría
-- de propinas y sin rechazar: el criterio de `propinasPorPagarDe` (src/modules/cash/propinaPago.ts).
--
--   · Trigger: rechaza el segundo con un código propio, PC009. No alcanza con el índice: la cola sin señal toma cualquier 23505 como
--     «ya aplicada» (outbox.ts) y el segundo pago desaparecería sin avisarle a nadie. El candado por propina ordena los simultáneos.
--   · Índice único: la garantía en la base si algo se salta el trigger. Arranca el 21-jul-2026 porque antes hay 6 repetidos que se
--     corrigen aparte, con firma. El trigger no mira fechas.
--   · El reintento del MISMO movimiento (mismo id o client_op_id) sigue rebotando con 23505, como siempre.
--
-- No escribe ni cambia ningún movimiento (I5). No toca sagrados, cierres, montos ni permisos. Rollback: scripts/sql/319_rollback.sql.
begin;
set local lock_timeout = '5s';

do $$
declare v_n integer;
begin
  select count(*) into v_n from (
    select 1 from public.cash_movements
     where subcategory = 'Propinas por turno' and status <> 'rechazado' and created_at >= timestamptz '2026-07-21 06:00:00+00'
     group by location_id, description having count(*) > 1) x;
  if v_n > 0 then
    raise exception '319: hay % propinas con dos pagos vivos desde el 21-jul-2026. No se aplica: primero se corrigen, con firma.', v_n;
  end if;
end $$;

create unique index cash_movements_propina_un_pago_vivo
  on public.cash_movements (location_id, description)
  where subcategory = 'Propinas por turno' and status <> 'rechazado' and created_at >= timestamptz '2026-07-21 06:00:00+00';

create function public._cash_movements_propina_unica() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $f$
begin
  if new.subcategory is distinct from 'Propinas por turno' or new.status = 'rechazado' then
    return new;
  end if;
  -- Ya era el pago vivo de esa misma propina: cambiarle el estado o el medio no agrega otro (los repetidos viejos se pueden tocar).
  if tg_op = 'UPDATE' and old.subcategory = 'Propinas por turno' and old.status <> 'rechazado'
     and old.description = new.description and old.location_id = new.location_id then
    return new;
  end if;
  -- Uno por vez para esta propina: el segundo espera a que el primero termine y recién ahí mira.
  perform pg_advisory_xact_lock(319, hashtext(new.location_id || '|' || new.description));
  -- El mismo movimiento otra vez (respuesta perdida, cola): que lo resuelva la clave única, como siempre.
  if tg_op = 'INSERT' and exists (select 1 from public.cash_movements m where m.id = new.id or m.client_op_id = new.client_op_id) then
    return new;
  end if;
  if exists (select 1 from public.cash_movements m
              where m.subcategory = 'Propinas por turno' and m.status <> 'rechazado'
                and m.location_id = new.location_id and m.description = new.description and m.id <> new.id) then
    raise exception 'Esa propina ya está registrada en Caja, pagada o pendiente. No se registró otra vez. Si ya entregaste la plata, avisale al encargado.'
      using errcode = 'PC009';
  end if;
  return new;
end $f$;
revoke all on function public._cash_movements_propina_unica() from public, anon, authenticated;
comment on function public._cash_movements_propina_unica() is
  '319 · Un solo pago vivo por propina de turno (local + descripción). El segundo sale con PC009, no con 23505: la cola toma 23505 como «ya aplicada».';

create trigger trg_cash_movements_propina_unica
  before insert or update of subcategory, status, description, location_id on public.cash_movements
  for each row execute function public._cash_movements_propina_unica();

commit;
