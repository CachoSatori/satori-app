#!/usr/bin/env bash
# 317 · dos conexiones a la vez sobre el mismo pago. Solo una base LOCAL descartable con la 317 (deja datos); nunca staging ni prod.
#   bash scripts/sql/317_concurrencia.sh <base>
set -euo pipefail
B=${1:?base local}; case "${PGHOST:-}" in /*) ;; *) echo 'solo un socket local'; exit 1;; esac
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
q() { psql -XqAt -v ON_ERROR_STOP=1 -d "$B" -c "$1"; }
U=$(q "select gen_random_uuid()"); P=$(q "select gen_random_uuid()"); S=$(q "select gen_random_uuid()")
q "insert into auth.users (id, raw_user_meta_data) values ('$U', '{\"full_name\": \"Ficticio 317\"}'); update public.profiles set role = 'owner', is_active = true where id = '$U';
insert into public.locations (id, name) values ('p317c', 'Local Ficticio C') on conflict do nothing; insert into public.suppliers (id, name) values ('$P', 'Proveedor Ficticio C');
insert into public.cash_sessions (id, session_date, status, opened_by, location_id) values ('$S', '2026-01-05', 'open', '$U', 'p317c')"
SOY="select set_config('request.jwt.claims', '{\"sub\": \"$U\", \"role\": \"authenticated\"}', false); set role authenticated;"
pago() { q "insert into public.cash_movements (session_id, created_by, movement_type, amount_crc, description, supplier_id, method, caja_origen, status, location_id, created_at) values ('$S', '$U', 'egreso_mercaderia', 1000, 'Ficticio', '$P', 'Transferencia', 'Banco', 'pendiente', 'p317c', '2026-01-05 12:00-06') returning id"; }
saldo() { q "insert into public.supplier_credits (supplier_id, origin, amount_crc, created_by) values ('$P', 'nota_credito', 1000, '$U') returning id"; }
aplicar() { echo "select public.apply_supplier_credit('$1', '$2', $3, gen_random_uuid());"; }
cambiar() { echo "select public.reemplazar_pago_caja('$1', jsonb_build_object('id', gen_random_uuid(), 'session_id', '$S', 'amount_crc', 1500, 'method', 'Transferencia', 'caja_origen', 'Banco', 'supplier_id', '$P'));"; }
poner() { echo "update public.cash_movements set status = '$2' where id = '$1' and status = 'pendiente';"; }
a_la_vez() { ( psql -XqAt -d "$B" -c "$SOY begin; $1 select pg_sleep(1); commit" >"$T/a" 2>&1 ) & sleep 0.3; psql -XqAt -d "$B" -c "$SOY $2" >"$T/b" 2>&1 || true; wait; }
bien() { if [ "$2" = "$3" ]; then echo "OK $1"; else echo "FALLA $1: «$2», se esperaba «$3»"; cat "$T/b"; exit 1; fi; }
usado() { q "select coalesce(sum(amount_applied), 0)::int from public.credit_applications where applied_to_movement_id = '$1'"; }
for e in aprobado rechazado; do
  M=$(pago); C=$(saldo); a_la_vez "$(poner "$M" $e)" "$(aplicar "$C" "$M" 1000)"
  bien "1 lo dejan $e mientras otro aplica saldo" "$(q "select status from public.cash_movements where id = '$M'") $(usado "$M") $(grep -c 'ya figura' "$T/b")" "$e 0 1"
  M=$(pago); a_la_vez "$(poner "$M" $e)" "$(cambiar "$M")"
  bien "2 lo dejan $e mientras otro lo edita en Caja Diaria" "$(q "select status from public.cash_movements where id = '$M'") $(grep -c 'ya figura' "$T/b")" "$e 1"
done
# «Terminar el cambio» contra pagar, en los dos órdenes. El nuevo ya está; el viejo sigue pendiente.
reemplazo() { q "insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, description, supplier_id, method, caja_origen, status, location_id, created_at) select i, i, '$S', '$U', 'egreso_mercaderia', 1500, 'Ficticio', '$P', 'Transferencia', 'Banco', 'pendiente', 'p317c', clock_timestamp() from (select gen_random_uuid() i) x returning id"; }
terminar() { echo "select public.terminar_reemplazo_pago('$1', '$2');"; }
como_esta() { q "select coalesce((select status from public.cash_movements where id = '$1'), 'borrado')"; }
for e in aprobado rechazado; do
  M=$(pago); N=$(reemplazo); a_la_vez "$(poner "$M" $e)" "$(terminar "$M" "$N")"
  bien "5 lo dejan $e y en ese momento otro termina el cambio" "$(como_esta "$M") $(como_esta "$N") $(grep -c 'no se borró nada' "$T/b")" "$e pendiente 1"
  M=$(pago); N=$(reemplazo); a_la_vez "$(terminar "$M" "$N")" "with p as ($(poner "$M" $e | tr -d ';') returning 1) select 'cambió ' || count(*) from p;"
  bien "6 terminan el cambio y en ese momento otro lo deja $e" "$(como_esta "$M") $(como_esta "$N") $(tail -1 "$T/b")" 'borrado pendiente cambió 0'
done
# La app paga atada a la versión que leyó: un saldo PARCIAL en el medio tiene que cambiarla.
M=$(pago); C=$(saldo); V=$(q "select updated_at from public.cash_movements where id = '$M'")
a_la_vez "$(aplicar "$C" "$M" 400)" "update public.cash_movements set status = 'aprobado' where id = '$M' and status = 'pendiente' and updated_at = '$V';"
bien '3 aplican un saldo parcial mientras otro lo paga entero' "$(q "select status from public.cash_movements where id = '$M'") $(usado "$M")" 'pendiente 400'
M=$(pago); C=$(saldo); D=$(saldo); a_la_vez "$(aplicar "$C" "$M" 1000)" "$(aplicar "$D" "$M" 1000)"
bien '4 dos saldos distintos a la vez sobre el mismo pago' "$(q "select status from public.cash_movements where id = '$M'") $(usado "$M")" 'aprobado 1000'
