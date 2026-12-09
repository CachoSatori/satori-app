-- 241 · vuelta atrás: saca el trigger trg_cash_movements_borrado_directo y las tres funciones nuevas de la 241
-- (terminar_reemplazo_pago, _cash_movements_borrado_directo, _cash_movement_ligado). No toca datos ni ninguna función de
-- la 238. Se corre en UNA transacción. Si la 241 ya está en el ledger de prod, su .sql NO se borra de main (regla 10):
-- esta vuelta atrás se aplica como migración nueva con este mismo cuerpo (con su número del bloque operacion2).
-- OJO: sin la 241 vuelve el resto del hallazgo 377 (en el camino sin la RPC atómica, «Terminar el cambio» deja la foto
-- sin pago) y el 385 (un borrado directo por la API saltea la FASE 2b y deja la foto, el libro o el saldo huérfanos).
-- Las versiones de la app con la 241 que llamen terminar_reemplazo_pago caen solas al borrado de siempre
-- (deleteCashMovement) cuando la función no está.
-- GUARDA: solo corre si están el trigger y las tres funciones de la 241; si no, se para sin tocar nada.
do $vuelta241$
begin
  if to_regprocedure('public.terminar_reemplazo_pago(uuid,uuid,text,text)') is null
     or to_regprocedure('public._cash_movement_ligado(uuid)') is null
     or to_regprocedure('public._cash_movements_borrado_directo()') is null
     or not exists (select 1 from pg_trigger where tgname = 'trg_cash_movements_borrado_directo'
                     and tgrelid = 'public.cash_movements'::regclass) then
    raise exception '241_rollback: la 241 no está entera en la base: se para sin tocar nada';
  end if;
end
$vuelta241$;

drop trigger trg_cash_movements_borrado_directo on public.cash_movements;
drop function public._cash_movements_borrado_directo();
drop function public._cash_movement_ligado(uuid);
drop function public.terminar_reemplazo_pago(uuid, uuid, text, text);
-- El rastro de pares: se saca solo si está VACÍO (con filas se conserva: dice qué pago reemplazó a cuál).
do $pares241$
begin
  if not exists (select 1 from public.cash_reemplazo_pares) then
    drop table public.cash_reemplazo_pares;
  end if;
end
$pares241$;
