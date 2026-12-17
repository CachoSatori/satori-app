# PASE-272 · Servicios con factura solo electrónica: la FE genera su transferencia pendiente en Caja

**Firma del dueño requerida** (plata y esquema; escribe `cash_movements`: excepción I5). Rama `claude/servicios-genera-pendiente`.
Decisiones del dueño 16-dic (pop-up): transferencia pendiente en Caja · en la moneda de la factura · marca del dueño en la ficha ·
vencimiento sin plazo en la FE = ciclo del proveedor y, sin ciclo, 30 días · nunca pendientes de facturas emitidas antes de la marca
(las de diciembre ya están pagas: **no hay script de diciembre**) · el servicio de purificadores pasa a Pendientes de Caja ·
**va en la cuenta de servicios del proveedor, nunca mercadería ni Food Cost** (ronda del verificador).

## ⚠ Excepción I5 — se firma junto con el SHA
La invariante I5 prohíbe que una migración ≥ 225 escriba `cash_movements`. **La 272 la escribe a propósito** y va en la lista blanca de
`supabase/i5_cash_movements.test.ts` («Firma del dueño PENDIENTE … (PR #561)»). Al firmar el SHA, el dueño firma también esta excepción,
acotada a dos escrituras, solo dentro de `_fe_pendiente_generar` / `_fe_pendiente_a_revisar`:
1. **insert** de UNA transferencia pendiente por factura (idempotente por clave);
2. **update de la descripción** de ESE pendiente (antepone «⚠ REVISAR …») si llega una NC o cambia el total, solo mientras siga pendiente.
No cambia montos, estados ni ningún otro movimiento. Después de la firma, el texto de la lista blanca pasa de «PENDIENTE» a la fecha y hora.

## Qué pasa y qué no
- **Pasa:** tablas `proveedor_fe_pendiente_marca` (bitácora de la marca; solo la escribe `proveedor_fe_pendiente_marcar`, SOLO owner) y
  `caja_pendiente_fe` (una fila por FE, clave única). Trigger `trg_fe_comprobante_genera_pendiente` en `fe_comprobantes` (AFTER INSERT
  OR UPDATE OF estado_parseo, fecha_emision, tipo, ref_clave, location_id, total_comprobante) → `_fe_pendiente_generar`: factura o
  tiquete leída, de un proveedor **marcado**, emitida **desde la marca** (guarda sin excepción: nada anterior a la marca) → UN `cash_movements` igual al de la app para una
  transferencia pendiente de un gasto operativo (`egreso_operativo` · `operativa` · `account_id` = la cuenta de la marca o la del
  «proveedor de servicios» de la 211, nunca una de costo de ventas · `Transferencia` · `Banco` · `pendiente`, **sin turno**, moneda de
  la FE, local de la FE, `created_by` = el owner que marcó) unido a su FE en `fe_pago_grupos` (origen `fe_servicio_272`). NC: no genera; pasa
  la factura a «revisar» y antepone «⚠ REVISAR» a la descripción de SU pendiente. Pago igual ya cargado a mano (libre: sin otra factura por grupo, foto o
  cruce; UN pago tapa UNA factura; **pendiente** cargado entre 3 días antes y 15 después de la emisión, **aprobado** solo de 0 a 15
  días después) → `ya_cargado` con `pago_mano_id`, visible en la fila de ese pago en Pendientes. Pendiente borrado en Caja →
  `borrado` (aviso; no se regenera). **Se borra el pago a mano que la tapaba** → `borrado` con motivo (no se regenera; ver abajo) y
  aviso «⚠ Facturas de servicios sin pago (N)» arriba de Pendientes (45 días).
  Dos FE iguales el mismo día → par «es otro pago» (266) para que no avise contra sí mismo. Error → `error`, la ingesta sigue.
- **No pasa:** no toca el parser ni la Edge `fe-ingesta`, `fe_conciliacion`, 264, 235, 266 (salvo ese insert), sagrados, cierres,
  turnos, ni ningún movimiento que no haya creado ella. Sin `pg_net`. **No crea pendientes al aplicarse**: hasta que el dueño marque
  un proveedor (script de datos aparte) no pasa nada.

## SHA y huellas
- SHA del PR: el de la cabeza al firmar (ver el PR). Sagrados sin cambio (hashes en el PR).
- Guarda: la 271 está en el ledger y la 272 no; `fe_pago_grupos_origen_chk` = el de la 264; nada de la 272 existe.

## Responsables
- Ejecución: sesión coordinadora del día (turno de prod). Control: el dueño (no la misma persona).

## Prerrequisitos
- Firma del dueño sobre el SHA. Ledger de prod = 271 al leerlo (si entró otra, renumerar: R16).
- Vía: **merge → Branching** (no a mano).

## Lecturas previas en prod (solo lectura, 16-dic, ledger 271)
- 1.309 FE; ~44 por día; pico de 847 en una hora (re-lecturas en lote).
- Los 3 servicios pedidos (internet, agua, purificadores): internet 7 FE, todas en «revisar» (fecha ilegible); agua 5 facturas + 2 NC,
  todas en «revisar»; purificadores 6 ok + 1 revisar, en USD, condición 02 con plazo de 8 a 60 días. **Ninguno existe como proveedor ni
  tiene el emisor vinculado** (el script de datos los da de alta). El de purificadores ya es «proveedor de servicios» de la 211 (pago
  por banco); con la 272 su pago pasa a Caja → Pendientes. Ninguna de sus FE tiene pago unido ni foto.

## P2 (staging, transacción descartada)
- 600 FE insertadas (300 de un proveedor marcado que generan 300 pendientes + 300 sin marca): **759 ms con el trigger vs 145 ms
  sin él** → ~1 ms por FE (~2 ms la que genera). El pico real (847 en una hora) suma < 2 s repartidos. Meta: no frenar la ingesta. OK.

## Prueba en staging
`python3 scripts/sql/272_pruebas.py` → conector de STAGING, todo en ROLLBACK.
- 16-dic, ronda del verificador (staging en ledger 271): **272-OK 37 de 37 · 17 mutaciones muerden**: las 11 anteriores más un pago a
  mano tapa varias, sin ventana del pago a mano, un pago unido a otra FE cuenta, como mercadería (Food Cost), sin la cuenta de la
  211, borrado sin aviso. Casos nuevos: pago a mano (uno tapa una · fuera de ventana genera · unido a otra FE genera · visible para
  el cajero), cuenta (marca · 211 · costo de ventas rechazado), borrado, anon sin las funciones puras. La batería del repo suma P2
  (medido antes: 600 FE 759 ms con trigger vs 145 ms sin él) y el rollback con actividad. Finanzas: `finance.servicioFe.test.ts`.
- `servicios-marca-prod.sql` y su vuelta atrás: corridos **enteros** en staging en una transacción descartada (16-dic), con las tablas
  y la RPC reales de la 272 (generación reducida a un stub que no genera), FE ficticias de las 3 cédulas y el owner de staging en lugar
  del de prod: **SMARCA-OK** (3 altas + 3 marcas con su cuenta, 0 pendientes; la vuelta atrás desmarca las 3). Cuentas: internet
  a7750 · agua a7760 · alquiler de purificadores y hielo a8100 (Rent Expense: **a confirmar con el dueño**).

- 16-dic, ronda del dueño (staging en ledger 271, `main` be9cec6a): **272-OK 41 de 41 · 19 mutaciones muerden** (+ «un aprobado
  anterior a la emisión tapa» y «se borra el pago a mano sin aviso»). Casos nuevos: aprobado 2 días antes → genera; pendiente 2 días
  antes → `ya_cargado`; borrar el pago a mano → `borrado` con motivo, visible para el cajero. P2: 600 FE 878 ms con trigger vs 173 ms.
- **Por qué «borrado» y no regenerar:** el cambio pasa adentro del borrado de un movimiento de Caja (FK `on delete set null`); crear
  otro movimiento ahí sería una escritura en Caja escondida dentro de un borrado (y si el borrado era un «cambio de pago» de dos
  pasos, duplicaría). «Borrado» + aviso visible no escribe nada en Caja y deja la decisión a una persona.

## Humo antes y después (prod, solo lectura)
- Antes: `select max(version) from supabase_migrations.schema_migrations` = 271; `select count(*) from cash_movements` = N.
- Después: ledger 272 con su `name`; las 2 tablas, 6 funciones y el trigger existen; `has_function_privilege('authenticated',
  'public._fe_pendiente_generar(uuid)','execute')` = false; `select count(*) from cash_movements` = N (no crea nada solo);
  `select count(*) from caja_pendiente_fe` = 0.

## Criterios de parada
- La guarda falla, el ledger no es 271, o `cash_movements` cambia de cantidad al aplicar → se para y se avisa.

## Vuelta atrás
- `scripts/sql/272_rollback.sql`: paso 1 SIEMPRE saca el trigger (apaga la generación). Si ya hubo pendientes reales, se para ahí
  (no se borra actividad; los pendientes se pagan o rechazan en Caja). Sin actividad saca todo y vuelve el check de la 264.
  Con la 272 en el ledger, como migración nueva (regla 10).

## Backlog (no entra en esta migración)
- Factura reclasificada después («otra empresa», «personal», «otro local») o rechazada por Hacienda después de generar el pendiente:
  hoy el pendiente queda; falta pasarlo a «revisar».
- Nota de débito de un servicio marcado: hoy no genera ni avisa.
- proveedor X por cuenta de receptor (cuenta A = restaurante · cuentas B y C = otra empresa): el código **no viene** en las columnas leídas de la FE;
  confirmar dónde viene en el XML antes de hacer la regla (ver el PR).
- Cuenta corriente (235) y la lista vieja de Caja → Proveedores cuentan como pago solo `egreso_mercaderia`: un servicio pagado como
  operativo no resta allí (la ficha nueva de /proveedores sí lo muestra).

- Asiento contable de un pendiente en dólares: `unif_on_cash_movement` asienta `amount_crc` (₡0 en USD); falta usar el tipo de cambio.
- Volver a marcar desde la ficha (sin elegir cuenta) deja la marca sin `account_id`: se pierde la cuenta del script; falta elegir la
  cuenta en la ficha o conservar la anterior.

## Orden
(Sin script de diciembre: el dueño confirmó el 16-dic que esas facturas ya están pagas; la guarda de la marca impide crearlas.)
1. Firma → merge (Branching aplica la 272) → humo «después».
2. Firma aparte → `servicios-marca-prod.sql` (fuera del repo): alta de los 3 servicios + marca.
3. Validación física: Caja → Pendientes y la ficha del proveedor.

## Firma y bitácora
| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| | Firma del SHA | dueño | |
