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
  4. **(ronda 3 del verificador)** B-1 no saca un pago que está en `pfe` (el pendiente de la 272 o el pago a mano que la
     tapa conoce su factura, aunque tenga una foto vieja). Caso del verificador en staging: FE de servicio de 5 000 ya
     pagada con una foto de antes del corte → quedaba «le debemos» 5 000 sin dudas. Vale también para un pago a mano de
     mercadería que tapa una FE de servicio (antes salía por B-1); el resto de la mercadería, igual.
     ```diff
     -                when mv1.id in (select b1.mov from b1) then 'factura_anterior_corte'
     +                when mv1.id in (select b1.mov from b1) and mv1.id not in (select pfe.mov from pfe) then 'factura_anterior_corte'
     ```
- **No pasa:** no cambia ningún saldo (X01 solo impide «confiable»; B-1 saca el pago con aviso, como en la mercadería),
  ni el tipo de salida, ni `_cc_cuentas`, las públicas, `cc_servicios`, tablas o datos. No escribe `cash_movements` (I5).
  Sin pg_net.
- **Por qué con migración:** el estado «confiable» lo decide la base; la pantalla no tiene cómo verlo (en la lista no
  vienen los pagos).

## SHA y huellas

- `supabase/migrations/277_cc_operativo_x01.sql` sha256 `184bdc722781c6ef413f357c247776f244c442e852f6c39d32fe1bd59f235f4b`.
- `scripts/sql/277_rollback.sql` sha256 `14e0dcd65043d69a69d4bde4806d6c0bbc80819847fe54ab53b382d1c940b53e`.
- md5(prosrc) de `_cc_movimientos`: **antes** `f268035abbd41b01364ca4d860175412` (276; prod = staging = repo, leído el
  17-dic) → **después** `6532852d057b426e154e1dd0a82d54db` (ronda 3; en la ronda 1 era `4c4b7760…`).
- Se para sin tocar nada si la 277 ya está en el ledger, si falta la 276, si el cuerpo no es el de la 276 o si falta la
  272 o `cc_servicios`.

## Prerrequisitos y lectura de prod (17-dic, solo lectura, ledger 276)

Egresos operativos desde el corte: 2 con proveedor, **0** de un proveedor con cédula (los 2 quedan `sin_cedula`) · 0
pendientes de la 272 · 3 servicios marcados. **Ninguna cuenta de prod cambia hoy con la 277.**

## Prueba en staging (transacción descartada)

`python3 scripts/sql/277_pruebas.py` arma `scripts/sql/277_pruebas.sql`; corrido con el conector «Supabase STAGING»
(ledger 276) en UNA transacción que termina en error: **277-OK, 18 de 18** (ronda 3; en la ronda 1, 16 de 16). «Antes» (con la 276) el operativo entra
siempre con fecha y sin B-1 · X01 operativo sin foto → sin fecha y la cuenta trae la duda · X02 con foto de factura
desde el corte → con fecha · X03 pendiente de la 272 pagado sin foto → con fecha · X04 foto de factura de antes del
corte (≤ 60 d) → sale por B-1 · X05 mercadería sin foto → igual que la 276 · X06 proforma fechada → sin fecha · **X07 (ronda 3) pendiente de la 272 pagado con foto de antes del corte → cuenta como pago, al día** · R1 todo
lo que no es pago operativo idéntico · R1b debe, pagado, neto y estado de cada cuenta iguales (salvo la de X04) · I5 ·
**5 mutaciones, todas muerden** (la nueva, `pfe_en_b1`: volver a meter `pfe` en B-1 → caen X07 y R1b) · vuelta atrás (cuerpo y salida exactos de la 276). El cuerpo se arma con `replace`
sobre el vivo y la huella exige el md5 del archivo (mismo texto).

**P2 (×3 de prod, como la 276: ~1 000 FE en la ventana, ~1 190 egresos, 340 fotos):** ronda 3: lista 129 ms (meta < 400) ·
detalle 112 ms (meta < 200) · con la 276 sobre los mismos datos: lista 131 ms, detalle 113 ms (ronda 1: 118/103 vs 113/99).

**La batería de la 276 sobre la 277** (`python3 scripts/sql/276_pruebas.py --sobre-277`: con la 276 viva en staging,
«antes» = la 276 y la de movimientos se arma hasta la 277; guarda y huella de la 277): corrida el 17-dic con los esperados
de la 276 → **72 de 75**; las 3 que cambian son el efecto buscado de la 277 y nada más: S17, S24 y S25 (pago operativo a
mano sin foto) suman la duda `pago_sin_fecha_factura` a sus motivos, con el mismo saldo y el mismo estado. El generador
ya trae esos 3 esperados ajustados. Las 21 mutaciones de la 276 siguen mordiendo; I-1 a I-6, R1 e I5 verdes. Esa corrida
no incluyó la vuelta atrás ni la P2 de la 276 (las cubre la batería de la 277).

## Cola (sin código en este PR; del verificador de la ronda 3)

> **19-dic:** los dos puntos se resuelven en la mig 286 ([PASE-286](PASE-286-cc-par-pago-mano.md), rama `claude/menores-570`, PR en borrador con firma).

- **Hallazgo 4:** una factura de servicio pagada a mano **sin vínculo** con su pendiente (sin `pago_mano_id`) puede contar
  en «factura sin pago» aunque el pago esté en la cuenta: el par de Caja mira solo `caja_pendiente_fe`. Decidir si el par
  busca un pago a mano del mismo monto y proveedor, o si se avisa.
- **Consulta por fila:** la sección «Servicios» y la línea de la ficha leen el estado de cuenta de cada servicio para
  armar los textos de §3.1 (una lectura por fila; 3 servicios hoy en prod, ~110 ms cada una). Si crecen, sumar el resumen
  (por pagar, vencida, sin pago, última pagada) a `cc_servicios` en una migración.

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
