# PASE-277 · Cuenta corriente: X01 y B-1 también para el pago operativo — CON FIRMA

> Plata (cuándo una cuenta puede ser «confiable») y esquema (una función): **firma del dueño con el SHA de cabeza del
> PR** y Gate verde de ESE SHA. Entra por **merge → Branching** (regla 1); nada a mano en prod. Rama
> `claude/servicios-cc-fase2` (va junto con la pantalla de la fase 2 de la 276).
> Origen: hallazgo 4 del verificador de la 276 ([PASE-276](PASE-276-cc-servicios.md) «Para la fase 2»).

## Qué pasa y qué no

- **El hueco:** con la 276 un egreso **operativo** aprobado con proveedor cuenta como pago (D1). El control X01 de la 235
  («pago sin fecha de factura»: un pago sin la foto de su factura con fecha desde el corte puede ser de una factura vieja
  y tapar una nueva → la cuenta no puede ser «confiable») solo miraba la mercadería: el operativo entraba siempre «con
  fecha». B-1 (sale el pago cuya foto dice que paga una factura de antes del corte) tampoco lo miraba.
- **Pasa:** se reemplaza `_cc_movimientos` (guarda md5 = el cuerpo de la 276), tres cambios de texto:
  1. `fotf0` lee también las fotos unidas a un `egreso_operativo` (misma regla de fecha de la 235: factura, tiquete o
     factura de compra; fecha real y no posterior al registro).
  2. CTE nueva `pfe`: los pagos que son el pendiente de una FE de la 272 (`caja_pendiente_fe.cash_movement_id`) o el
     pago a mano que la tapa (`pago_mano_id`).
  3. `con_fecha` del operativo = foto con fecha desde el corte **o** está en `pfe`. Mercadería e ingresos: igual.
- **No pasa:** no cambia ningún saldo (X01 solo impide «confiable»; B-1 saca el pago con aviso, como en la mercadería),
  ni el tipo de salida, ni `_cc_cuentas`, las públicas, `cc_servicios`, tablas o datos. No escribe `cash_movements` (I5).
  Sin pg_net.
- **Por qué con migración:** el estado «confiable» lo decide la base; la pantalla no tiene cómo verlo (en la lista no
  vienen los pagos).

## SHA y huellas

- `supabase/migrations/277_cc_operativo_x01.sql` sha256 `1b210ff7d2acc2064d6afa5c68e2cf70b29382b5e36ed5c11127a02d2f5faac7`.
- `scripts/sql/277_rollback.sql` sha256 `5fbf15e530d1803189edc8c5c7b72c4bb89cb99763b07a8803f5fec6f824a843`.
- md5(prosrc) de `_cc_movimientos`: **antes** `f268035abbd41b01364ca4d860175412` (276; prod = staging = repo, leído el
  17-dic) → **después** `4c4b7760836b24ffb4020d465657ea9b`.
- Se para sin tocar nada si la 277 ya está en el ledger, si falta la 276, si el cuerpo no es el de la 276 o si falta la
  272 o `cc_servicios`.

## Prerrequisitos y lectura de prod (17-dic, solo lectura, ledger 276)

Egresos operativos desde el corte: 2 con proveedor, **0** de un proveedor con cédula (los 2 quedan `sin_cedula`) · 0
pendientes de la 272 · 3 servicios marcados. **Ninguna cuenta de prod cambia hoy con la 277.**

## Prueba en staging (transacción descartada)

`python3 scripts/sql/277_pruebas.py` arma `scripts/sql/277_pruebas.sql`; corrido con el conector «Supabase STAGING»
(ledger 276) en UNA transacción que termina en error: **277-OK, 16 de 16.** «Antes» (con la 276) el operativo entra
siempre con fecha y sin B-1 · X01 operativo sin foto → sin fecha y la cuenta trae la duda · X02 con foto de factura
desde el corte → con fecha · X03 pendiente de la 272 pagado sin foto → con fecha · X04 foto de factura de antes del
corte (≤ 60 d) → sale por B-1 · X05 mercadería sin foto → igual que la 276 · X06 proforma fechada → sin fecha · R1 todo
lo que no es pago operativo idéntico · R1b debe, pagado, neto y estado de cada cuenta iguales (salvo la de X04) · I5 ·
**4 mutaciones, todas muerden** · vuelta atrás (cuerpo y salida exactos de la 276). El cuerpo se arma con `replace`
sobre el vivo y la huella exige el md5 del archivo (mismo texto).

**P2 (×3 de prod, como la 276: 1 007 FE en la ventana, 1 187 egresos, 343 fotos, 153 pendientes de la 272):** lista
118 ms (meta < 400) · detalle 103 ms (meta < 200) · con la 276 sobre los mismos datos: lista 113 ms, detalle 99 ms.

## Humo (antes y después del merge)

Ledger 277 · md5 «después» · `select count(*) from cash_movements` igual · la consulta de «resto» del PASE-276 da el
mismo `resto_md5` antes y después (hoy ningún operativo con cédula).

## Criterios de parada

Guarda o huella fallan · `cash_movements` cambia · `resto_md5` distinto · Branching no queda «All migrations are up to date».

## Vuelta atrás

`scripts/sql/277_rollback.sql` en una transacción (como migración nueva si la 277 ya está en el ledger; regla 10: el
`.sql` de la 277 se queda en `main`). Devuelve el cuerpo exacto de la 276 (su huella compara el md5). Sin datos.

## Orden

1. Firma del dueño con el SHA de cabeza. 2. Humo «antes». 3. Merge → Branching aplica la 277. 4. Humo «después».
5. Staging: alinear a la 277 (archivo tal cual + fila del ledger, lección p).

## Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| | Firma del dueño sobre el SHA | |
| | Humo antes / merge / humo después | |
