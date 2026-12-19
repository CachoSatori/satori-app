# PASE-286 · Cuenta corriente: menores de #570 (factura pagada a mano sin vínculo y una sola consulta) — CON FIRMA

> Esquema (dos funciones) y cómo se ve una cuenta de servicio: **firma del dueño con el SHA de cabeza del PR** y Gate verde
> de ESE SHA. Entra por **merge → Branching** (regla 1); nada a mano en prod. Rama `claude/menores-570`.
> Origen: [PASE-277](PASE-277-cc-operativo-x01.md) «Cola» (verificador de la ronda 3 de #570).

## Qué pasa y qué no

- **(a) El hueco:** el par de Caja de una FE de servicio miraba solo `caja_pendiente_fe`. Si el pendiente se borró (o la
  272 no unió el pago a mano: sin `pago_mano_id`) y la factura se pagó a mano, la FE quedaba «sin_pago» aunque el pago
  estuviera en la cuenta. Con otra factura por pagar, la cuenta decía «Factura sin pago» en vez de «Por pagar», la fila
  contaba la factura pagada y la columna «En Caja» decía «Sin pago en la app» en rojo.
- **Pasa (a):** `_cc_movimientos` (guarda md5 = la 277): una FE de servicio con par «sin_pago» busca su pago **en la
  cuenta** (pagos que cuentan, misma cuenta):
  1. unido a ESA factura por grupo vigente (207/211/264), foto con su clave o cruce vigente → `pagada_mano`;
  2. si no, un pago **libre** (sin pendiente ni pago a mano de la 272, sin grupo, sin foto con clave FE ni cruce) del
     **mismo monto** (₡ al colón, $ al centavo; bruto, antes de créditos) registrado desde **3 días antes** de la emisión
     (día CR). Uno a uno: la k-ésima factura con el k-ésimo pago de ese monto; si el k-ésimo no cae en la ventana, queda
     «sin_pago» (lado seguro) → `pagada_mano` con `aviso = 'pago_sin_vinculo'`.
- **(b) El hueco:** la sección «Servicios» y la línea de la ficha leían `cc_proveedor_cuenta` por cada servicio (N+1).
- **Pasa (b):** `cc_servicios` (guarda md5 = la 276) calcula los movimientos una vez (`p_mo` a `_cc_cuentas`, como
  `cc_proveedor_cuenta`) y cada cuenta trae `facturas` (FE y ND que cuentan, con su par). La pantalla arma los textos de
  §3.1 y §3.2 con eso; no lee más.
- **No pasa:** ningún debe, pagado, neto, firme, estado ni motivos de la 235 cambia (el par se muestra, no suma). Cambia
  solo el estado de servicio de una cuenta cuya única «factura sin pago» estaba pagada. No toca `_cc_cuentas` (md5 en la
  guarda), las públicas de la 235, tablas ni datos. No escribe `cash_movements` (I5). Sin pg_net.
- **Por qué con migración:** el estado de servicio lo decide `_cc_cuentas` con el par que arma la base; la pantalla no
  tiene los pagos en la lista.

## SHA y huellas

- md5(prosrc) **antes** → **después**: `_cc_movimientos` `6532852d057b426e154e1dd0a82d54db` (277) →
  `535c1dee4c560cbc0265518df7e600cb` · `cc_servicios` `0439a4c5a9fbd5762e05549804ab0f7c` (276) →
  `a9cd9af582bdb20ca921663d3a44c513` · `_cc_cuentas` `00120307f62b82c6ea79a60e574dcb81` (igual).
- sha256 de `supabase/migrations/286_cc_par_pago_mano.sql` y `scripts/sql/286_rollback.sql`: en el PR (cabeza).
- Se para sin tocar nada si la 286 ya está en el ledger, si falta la 277 o si alguno de los tres md5 no es el esperado.

## Prerrequisitos y lectura de prod

Prod **no se leyó** (este agente no toca prod). Antes del merge, la sesión coordinadora lee (solo lectura): ledger ≥ 285,
los tres md5 «antes», cuántas FE de servicio tienen par «sin_pago» y cuántas cambiarían (consulta del humo).

## Prueba en staging (19-dic, conector «Supabase STAGING», ledger 285)

`python3 scripts/sql/286_pruebas.py` arma `scripts/sql/286_pruebas.sql`; corrido en UNA transacción que termina en error
(sin comentarios ni los ayudantes que no usa): **286-OK, 24 de 24**. «Antes» (277): Y01 «sin_pago» y «factura_sin_pago» ·
Y01 pagada a mano sin vínculo → `pagada_mano/pago_sin_vinculo`, cuenta «por_pagar» · Y02 sin pago → igual · Y03 otro
monto → igual · Y04 dos FE iguales y un pago → tapa una sola · Y05 pago anterior a la ventana → igual · Y06 foto con su
clave → `pagada_mano` sin aviso · Y08 el pago a mano de otra FE (272) no la tapa · S1 `facturas` en `cc_servicios` · S2 el
resto de cada fila igual a la 277 · S3 `facturas` = las del estado de cuenta · S4 manager y cajero 42501 · R1 todo lo que
no es el par de una FE de los casos idéntico · R1b debe, pagado, neto, estado y motivos de cada cuenta iguales · I5 ·
**7 mutaciones, todas muerden** (`sin_emparejar`, `sin_ventana`, `sin_uno_a_uno`, `sin_monto`, `sin_vinculo_directo`,
`pfe_libre`, `servicios_sin_facturas`) · vuelta atrás (cuerpos y salidas exactos de la 277 y la 276).

**P2** (como la 277: 1 011 FE en la ventana, 1 150 egresos, 213 pendientes de la 272 con 103 borrados): lista 139 ms
(meta < 400) · detalle 162 ms (meta < 200) · `cc_servicios` 150 ms (< 400). Con 277/276 sobre los mismos datos: 102 /
130 / 69 ms. `cc_servicios` sube ~80 ms, pero reemplaza las N lecturas de `cc_proveedor_cuenta` (≈130 ms cada una) que
hacía la pantalla.

**Aplicada en staging** el 19-dic 11:12 CR con su fila del ledger (`286`, `cc_par_pago_mano`): guarda, comentarios,
permisos y huella tal cual del archivo; los cuerpos armados por pares sobre los vivos (la huella exige el md5 del
archivo: mismo texto). Ledger staging 285 → 286.

## Humo (antes y después del merge)

Ledger 286 · los dos md5 «después» · `select count(*) from cash_movements` igual · `_cc_cuentas(null)`: debe, pagado,
neto, estado y motivos iguales antes y después (hash) · cuántas cuentas cambian de estado de servicio (esperado: solo
«factura_sin_pago» → otro).

## Criterios de parada

Guarda o huella fallan · `cash_movements` cambia · el hash de saldos de `_cc_cuentas` cambia · Branching no queda «All
migrations are up to date».

## Vuelta atrás

`scripts/sql/286_rollback.sql` en una transacción (como migración nueva si la 286 ya está en el ledger; regla 10: el
`.sql` de la 286 se queda en `main`). Devuelve los cuerpos exactos de la 277 y la 276 (su huella compara los md5). Sin
datos. La pantalla nueva sin `facturas` muestra solo el estado de cada fila (sin montos), no falla.

## Orden

1. Firma del dueño con el SHA de cabeza. 2. Humo «antes» (prod, solo lectura). 3. Merge → Branching aplica la 286.
4. Humo «después». Staging ya está en la 286.

## Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| 2026-12-19 11:12 | Staging: 286 aplicada + fila del ledger (285 → 286) | agente `claude/menores-570` |
| | Firma del dueño sobre el SHA | |
| | Humo antes / merge / humo después | |
