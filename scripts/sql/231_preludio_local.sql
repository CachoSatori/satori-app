-- 231_preludio_local · SOLO con `231_pruebas.py --local` (Postgres 16 armado con `local_armar_base.sh`). Corre DENTRO de
-- la transacción descartada, después de los preludios 207/211/215. En staging NO va.
-- R38: en staging y prod `cash_movements` tiene `supplier_name` (texto que muestra Caja → Pendientes; leído en PROD en
-- solo lectura el 5-dic); la base local armada de las migraciones del repo no lo tiene.
alter table public.cash_movements add column if not exists supplier_name text;
