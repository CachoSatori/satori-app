# PASE-289 · Cuenta corriente fase 3: «⚠ REVISAR» en Pendientes y aviso de nota de débito — CON FIRMA

> Plata (escribe la descripción de un pendiente de Caja: **excepción I5**) y esquema. **Firma del dueño con el SHA de
> cabeza del PR**, Gate verde de ESE SHA y **validación física** (el cajero ve el texto nuevo en Caja → Pendientes).
> Entra por **merge → Branching** (regla 1); nada a mano en prod. Rama `claude/cc-revisar-pendientes-289`.
> Origen: `docs/specs/SPEC-servicios-cuenta-corriente.md` fase 3 (§2.5, §3.3, S05–S07 y S12) y el «Backlog» del
> [PASE-272](PASE-272-fe-servicio-genera-pendiente.md).

## ⚠ Excepción I5 — se firma junto con el SHA
La 289 escribe `cash_movements` en UN solo lugar (`_fe_pendiente_revisar_aviso`) y solo así:
- **update de `description`** del pendiente que **creó la 272** para esa factura (`caja_pendiente_fe.cash_movement_id`
  y su grupo `fe_pago_grupos` con origen `fe_servicio_272`), **solo si sigue `pendiente`**, anteponiendo el aviso una
  sola vez (si el texto ya está, no lo repite).
- Nunca monto, estado, fecha, cuenta, proveedor ni ningún movimiento que no haya creado la 272 (un pago cargado a mano
  que tapa la factura, «ya_cargado», no se toca).
Va en la lista blanca de `supabase/i5_cash_movements.test.ts` («Firma del dueño PENDIENTE … (PR #596)»); al firmar pasa a
la fecha y hora.

## Qué pasa y qué no
- **Pasa:**
  1. `proveedor_fe_pendiente_marcar` (guarda md5 = la 272): si se marca sin elegir cuenta, **conserva la cuenta de la
     marca anterior** (la última con cuenta de ese proveedor; si ya no es una cuenta de gasto válida, queda sin cuenta
     como hoy). Re-marcar desde la ficha ya no pierde la cuenta del script.
  2. Disparador en `fe_clasificaciones` (AFTER INSERT, clase `otra_empresa` / `personal` / `otro_local`) y en
     `fe_respuestas` (AFTER INSERT OR UPDATE OF mensaje, `rechazado`): la fila de `caja_pendiente_fe` de esa factura
     (si está `generada` o `revisar`) pasa a **`revisar`** con el motivo, y su pendiente, si sigue pendiente, empieza con
     «⚠ REVISAR: Hacienda rechazó esta factura. No pagar sin confirmar.» o «⚠ REVISAR: esta factura se pasó a {otra
     empresa / personal / otro local}.». Idempotente. Un error **nunca** frena la reclasificación ni la ingesta de la
     respuesta: `raise warning` y la fila queda `revisar` con el motivo del error si se puede.
  3. Nota de débito (ND) de un servicio **marcado**, leída, emitida desde la marca y el corte, no excluida: una fila en
     `caja_pendiente_fe` en **`revisar`** **sin movimiento** (`cash_movement_id` null) → sale en el aviso «⚠ Facturas
     de servicios sin pago» arriba de Pendientes (45 días). Disparador nuevo en `fe_comprobantes` solo para `tipo =
     'nota_debito'`; el error queda `error` y se reintenta al releer (igual que la 272). Respeta la regla de cuenta del
     receptor de la 275 (una cuenta que no es «pendiente» no avisa).
  4. Pantalla: Pendientes ya muestra la descripción entera (el «⚠ REVISAR» se ve) y la marca «⚠ REVISAR · revisar antes
     de pagar» de la 272; el aviso «sin pago» suma las ND (`leerFeServicios`). Guías 6.2 Caja y Compras.
- **No pasa:** no toca `_fe_pendiente_generar`, `_fe_pendiente_a_revisar`, `_caja_pendiente_fe_borrado`, el trigger de la
  272/275, `fe_conciliacion`, `_fe_notas`, `_cc_*` (235/276/277/286), cierres, turnos ni sagrados. Sin tablas nuevas.
  Sin pg_net. No crea ningún movimiento. **Al aplicarse no cambia nada** (los disparadores actúan desde ahí).
- **Cuenta corriente:** sin cambio de fórmula. S05/S07: la FE ya sale del debe (276) y ahora su par dice `revisar`.
  S06: el par queda `revisar` en el local de origen. S12: la ND sigue «factura sin pago», con `revisar` en su par.

## SHA y huellas
- SHA: el de cabeza al firmar (ver el PR). Sagrados sin cambio (hashes en el PR).
- md5(prosrc) de `proveedor_fe_pendiente_marcar`: `9ab5ff91bdc0184f5ef6c097ee077089` (272) → el del PR (huella).

## Responsables
- Ejecución: sesión coordinadora del día (turno de prod). Control: el dueño.

## Prerrequisitos
- Firma del dueño sobre el SHA. Ledger de prod con la 286 y sin la 289 (si entró una mayor, renumerar: R16).

## Resultados (19-dic, staging `hwiatgic…` con la 286–288; ledger staging 288 → 289)
- **289 aplicada en staging** (archivo tal cual + fila del ledger `289 cc_revisar_pendientes`, 14:2x CR): `cash_movements`
  37 filas antes = después, mismo hash agregado; `caja_pendiente_fe` 0 = 0 (**A0: no actúa al aplicarse**). md5 de
  `proveedor_fe_pendiente_marcar` en staging = `2c6d9ddae45c65a9cfb334075cb06022` (el del archivo).
- **289-OK 22 de 22 · 14 mutaciones muerden** (`--viva`): u1 avisa aunque ya esté pagado · u2 sin idempotencia · u3 toca
  un movimiento unido por otro origen · u3b sin grupo · u4 cambia el monto · u5 cambia el estado · u6/u7 sin manejador de
  error · u8 la reclasificación no avisa · u9 el rechazo no avisa · u10 ND de un desmarcado avisa · u11 ND sin corte ·
  u12 ND no avisa · u13 la marca no conserva la cuenta.
- **Ronda 2 (19-dic, menores del verificador; el `.sql` de la 289 no cambió, staging no se tocó):** caso nuevo **M01b**
  «la cuenta anterior ya no es válida» (la cuenta deja de ser hoja de gasto → re-marcar queda sin cuenta y sin
  `cuenta_conservada`) y mutación **u14** (la V6 del verificador: conserva la cuenta inválida) **muerde**; corrido en
  staging sobre la 289 viva (M01, M01b, u13, u14 en transacción descartada). La batería pasa a esperar **23** casos y 15
  mutaciones. `i5_cash_movements.test.ts` exige además `m.id = v_mov` al frente, `g.cash_movement_id = m.id and
  g.comprobante_id = p_comprobante` y ningún `or` (12 variantes; quitar solo `g.comprobante_id` o `m.id = v_mov` del
  archivo de la 289 la hace caer).
- **Vuelta atrás: RB-OK** en su transacción (md5 de la 272, sin disparadores ni funciones de la 289, permisos, cash igual).
- **Regresión 272 con la 289 encima: 272-OK 41 de 41 · 19 mutaciones muerden** (C20 ajustado: la ND ahora avisa sin
  movimiento).
- **235 en Postgres 16 local: 203/203** (base HASTA=234 + preludios 215/231/232/233; la 289 no toca objetos de la 235).
- **P2** (staging, transacción descartada): 300 reclasificaciones 282 ms · 300 rechazos (con `fe_respuesta_registrar`)
  441 ms · 600 ND (300 de un marcado) 623 ms con el disparador vs 225 ms sin él (~0,7 ms por ND) · 100 facturas de un
  marcado: 222 ms con la 289 vs 201 ms con el disparador de ND apagado (la 289 no frena la ingesta de facturas).
  Volumen de prod (lectura, ledger 286): 1.345 FE, 0 ND, 11 clasificaciones, 1.338 respuestas (1 rechazo), ~12
  respuestas por día, 3 servicios marcados (todos con cuenta), 0 filas en `caja_pendiente_fe`.
- **Observación (preexistente, no de la 289):** el P2 de la batería de la 272 dio 7,6 s para 600 FE (vs 0,8 s el 16-dic);
  medido aparte, el disparador de la 289 no cambia el tiempo de una factura. Queda para revisar la 272 o el estado de
  staging.

## Pruebas (staging, transacción descartada)
`python3 scripts/sql/289_pruebas.py > /tmp/289.sql` → conector de STAGING; termina en error que descarta todo
(«289-OK …»). Casos: marca conserva cuenta · S05 reclasificada (otra empresa, personal) · S06 otro local · S07 rechazo
de Hacienda (antes y después de pagar) · S12 ND · idempotencia · no cambia monto ni estado · no toca un movimiento que
no creó la 272 · un error en el disparo no frena · par de Caja de la cuenta corriente · RLS · mutaciones · P2 · rollback.
Regresión: la batería de la 272 con la 289 encima (`--regresion-272`, C20 ajustado: la ND ahora avisa) y la de la 235
en Postgres 16 local.

## Humo antes y después (prod, solo lectura)
- Antes: ledger (`select max(version)`); `count(*)` de `cash_movements` y de `caja_pendiente_fe` (por estado);
  `md5(description)` agregada de los pendientes de la 272.
- Después: ledger 289 con su `name`; los 3 disparadores y 3 funciones nuevas existen; `authenticated` no ejecuta las
  internas; `cash_movements` misma cantidad y mismas descripciones; `caja_pendiente_fe` igual (no actúa al aplicarse).

## Criterios de parada
- La guarda falla, el ledger no es el esperado o `cash_movements` cambia al aplicar → se para y se avisa.

## Vuelta atrás
- `scripts/sql/289_rollback.sql`: saca los 3 disparadores y las 3 funciones y repone `proveedor_fe_pendiente_marcar`
  EXACTA de la 272 (md5). No borra datos: las filas ND y los «⚠ REVISAR» ya puestos quedan (son avisos; el pendiente se
  paga o rechaza en Caja). Con la 289 en el ledger de prod, como migración nueva (regla 10).

## Firma y bitácora
| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| | Firma del SHA | dueño | |
