# PASE-266 · Caja: posible pago repetido (mismo proveedor, monto y día)

**Firma del dueño requerida** (esquema). Rama `claude/caja-pago-repetido`. Decisión del dueño 14-dic (pop-up): «Aviso al cargar el pago y en Pendientes».

## Qué hace
- Tabla nueva `caja_pago_repetido_ok` (par `mov_a < mov_b`, quién, rol, cuándo, nota; FK a `cash_movements` con `on delete cascade`; RLS de lectura: owner, manager, contador y cajero de sus locales; sin escritura directa).
- `caja_pagos_repetidos(local, desde)`: pares sin confirmar (solo lectura, security definer, mis_locales()).
- `caja_pago_repetido_confirmar(pago, otros, nota)`: «Sí, es otro pago»; valida que sean iguales, del local y que ninguno esté rechazado.
- No reemplaza ninguna función; no escribe `cash_movements` (I5); sin `pg_net`; sagrados intactos.
- El aviso al cargar NO depende de la 266 (lo calcula la pantalla con los movimientos que ya tiene). Sin la 266, Pendientes y /proveedores no muestran la marca y no dan error.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → la 266 no está (al 14-dic: 265).
2. Guarda de la 266: que no exista nada de la 266 (lo hace el bloque `$guarda266$`).

## P2 (medición en prod, solo lectura, 14-dic)
- Desde el 1-nov (primera medición, 14-dic): 307 egresos con proveedor no rechazados; **2 pares** iguales (mismo proveedor, local, día CR y monto); los 2 con los dos pagos aprobados; 1 con la misma referencia; los 2 en el mismo turno. Sin nombres ni montos acá.
- Re-medición del 14-dic (después de borrar uno de los dos pagos del caso real): **1 par**.
- `explain analyze` del cálculo (mismo SQL que la función, desde el 1-nov): ~64 ms de ejecución (scan de `cash_movements`, ~3.000 filas). La pantalla pide 45 días por defecto.

## Pruebas en staging
`python3 scripts/sql/266_pruebas.py` → correr con el conector de STAGING. Resultado del 14-dic (ronda 2): **266-OK: 29 de 29 · 7 mutaciones muerden** (±₡1 → exacto, día del registro en vez del turno, sin filtro de local, rechazados cuentan, confirmar sin chequear monto, sin chequeo de rol, confirmar contra un rechazado) · rollback ok. Todo en una transacción descartada.

## Después
1. `to_regclass('public.caja_pago_repetido_ok')` no nulo; las 3 funciones existen; `has_function_privilege('anon', 'public.caja_pagos_repetidos(text,date)', 'execute')` = false.
2. Como owner (en `begin read only` … `rollback` con su JWT): `select jsonb_array_length(public.caja_pagos_repetidos(null, '2026-11-01'))` = **1** (la re-medición del 14-dic; si antes del pase se borra o se confirma ese par, 0). Volver a medir con el SQL de P2 justo antes del pase.
3. En la app: Caja → Pendientes muestra «⚠ Posible pago repetido» con los pares.

## Vuelta atrás
`scripts/sql/266_rollback.sql` (saca las funciones y la tabla; se pierden las marcas «es otro pago»). Con la 266 en el ledger de prod, como migración nueva (regla 10), no borrando el `.sql`.
