# Pase a PROD de la mig 208 `compras_f3_lineas_costos` (compras F3-mín: línea → producto o cuenta, ledger y costo) — EN ESPERA DE FIRMA

Formato de `PASE-089`. Spec: [SPEC-compras-stock-costos](../inventario/SPEC-compras-stock-costos.md) §6, §6.7, §11 fila 4,
§2 (D-CSC-5), §12.1–§12.3 y §7.4 («sin precio», 30-nov). Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin
secretos, sin cron). Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el
SHA de cabeza del PR, Gate verde). Lo ve gerencia (owner, manager, contador): lleva **validación física** del dueño.
**Plata (costos) y esquema: firma.** Verificador independiente recomendado (esquema + permisos + costos).

## 1. Qué pasa y qué no

**Antes:** las facturas electrónicas (F1) entran y se cruzan con la Bandeja y el pago (F2), pero sus **líneas** no se
asocian a nada: no hay catálogo de lo que se compra, ni costo por producto, ni avisos de precio. El costo de un insumo
sale de `ingredients.cost_per_unit` cargado a mano (módulo viejo, «provisorio» desde P4).

**Después:**
- **Tablas nuevas** (todas con RLS; leen owner y contador todo, el manager sus locales; por la API **solo** se escribe
  `pl_cuentas`, owner y contador):
  - `pl_cuentas`: plan chico del P&L gerencial; cada cuenta mapeada a una de `finance_accounts` (P1). Arranca con la lista
    base de P1: Alimentos (a5200), Bebidas sin alcohol (a5321), Licores (a5330), Cervezas (a5340), Vinos (a5350) como costo
    de ventas; Descartables (a7121), Limpieza (a7130), Mantenimiento (repairs_and_maintenance) y **Servicios (sin mapeo:
    pendiente del contador)** como gasto operativo. El mapeo se carga solo si la cuenta existe en `finance_accounts`.
  - `inv_productos`: catálogo de lo que se compra, **por local** (adelantado de F4a, §11). Nombre + unidad (lista cerrada:
    g, ud, botella, paquete, litro, galón, cubeta, orden) + área + categoría (las de §15) + cuenta. No se borra: inactivo.
    `costo_manual` para el «sin precio» (§7.4).
  - `inv_linea_producto` / `fe_linea_cuenta`: lo aprendido (proveedor = cédula del emisor + llave de §6.1 → producto con
    factor, o → cuenta). Una llave tiene a lo sumo UNA regla vigente entre las dos; la anterior queda con quién y cuándo.
  - `inv_foto_lineas`: la decisión de una persona sobre una línea leída de foto (§6.4).
  - **`inv_movimientos`**: el ledger (D-CSC-5). Solo `compra` y `nc` (F4/F5 sumarán tipos con su propia firma). `idem_key`
    única + una línea de origen vigente a la vez (índice parcial). Un disparador frena todo `update` que no sea de estado y
    todo `delete` y todo `TRUNCATE` (ni el dueño de la tabla cambia una cantidad). Única excepción: `document_id` → null
    (ver «Interacción con `documents`» abajo).
  - `inv_avisos_vistos`: «Visto» de un aviso de precio.
- **Funciones** (SECURITY DEFINER, `search_path` fijo, rol y local adentro → 42501; roles de la 207): lectura `inv_cola`,
  `inv_costos`, `inv_avisos_precio`; escritura `inv_producto_crear` / `inv_producto_activo` (owner, contador, manager de su
  local), `inv_producto_costo_manual` (owner y contador), `inv_linea_resolver`, `inv_compras_sincronizar`,
  `inv_foto_confirmar`, `inv_movimiento_confirmar`, `inv_aviso_visto` (owner, contador, manager de su local);
  `inv_movimiento_descartar` (owner y contador). `inv_producto_activo` con un id que no existe → 22023. `anon`: nada.
- **Pantalla:** Inventario → **«🧮 Líneas y costos»** (owner, contador, manager). Guía: `docs/sop-app/INVENTARIO.md`.
- **Interacción con `documents` (ronda 2 del verificador):** la 208 NO escribe `documents`, pero `inv_movimientos.document_id`
  (`on delete set null`) e `inv_foto_lineas.document_id` (`on delete cascade`) apuntan a la foto. Cuando Caja borra un pago
  con `delete_movement_cascade` y su fase 8 borra la foto, la línea de foto se va y el movimiento queda con `document_id`
  null y estado **`sin_documento`**: sale del costo, aparece en «Compras a confirmar» y owner o contador eligen «Mantener la
  compra» (vuelve a vigente) o «Descartar» (queda reemplazado, no se borra). El disparador acepta ese único cambio, solo
  hacia null. **Borrar en Caja nunca se traba por inventario** (caso 40, con la RPC real de la 206).
- **No escribe:** `documents`, `cash_movements`, Caja, F1 (199/201/203), F2 (207), `finance_accounts`, el inventario viejo
  (`ingredients`, `inventory_movements`, `supplier_item_map`, `ingredient_prices`), la Edge, sagrados
  (`tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`). Ningún `create or replace`
  (R13). Lo cuidan `invCompras.contrato208.test.ts` y el caso 31 de la batería (huella).

## 2. Reglas de costo (las decide el dueño; hoy, las de la spec)

- **Conversión:** cantidad en la unidad del producto = cantidad de la línea × factor; costo unitario = subtotal **sin IVA**
  ÷ esa cantidad (el IVA va aparte en `impuesto_unitario`). En colones con el `TipoCambio` del XML. Costo con 6 decimales
  (B8: el costo por gramo); se redondea solo al mostrar.
- **Referencia (§12.1):** promedio ponderado por cantidad de las compras vigentes de los últimos 90 días (hora CR); si no
  hubo compras en 90 días, el último; si nunca hubo, el costo a mano; si tampoco, **«sin precio» (null, nunca ₡0)**. El
  último va al lado. Las NC no entran al promedio (sí al ledger, en negativo).
- **Guarda del factor (§6.1):** si el costo resultante se aleja más de 3× del último del producto → «a_confirmar» (no cuenta).
- **Aviso de precio (§6.3):** la última compra de cada producto + proveedor contra el promedio de sus 3 anteriores; > 8 %
  (suba o baja). Sin aviso si el factor de la línea cambió. Impacto del mes = Δ × cantidad comprada del producto en 30 días;
  la lista se ordena por |impacto|.
- **Foto ↔ FE (§6.4):** la de foto la confirma siempre una persona; si F2 cruza esa recepción con su FE, la de foto queda
  «reemplazado» (`fe_llego`) y manda la FE. Una FE reclasificada «personal»/«otra empresa» o rechazada sale («fuera»); si
  vuelve, revive el MISMO movimiento.

## 3. Decisiones propias del agente (a confirmar por el dueño)

1. **`pl_cuentas` se construye ahora** con la lista base de P1, aunque §12.3 decía esperar el catálogo del contador (el
   pedido del 30-nov lo incluye en F3-mín). Es provisoria: el contador la corrige en la tabla (owner/contador escriben).
2. **Catálogo por local** (`inv_productos.location_id`), sin «identidad compartida» (B11 quedó como propuesta).
3. **Proveedor = cédula del emisor** (no `supplier_id`): `fe_emisor_proveedor` todavía está vacío. En fotos sin cédula:
   `sup:<proveedor del pago>`.
4. **Unidad de la llave = la comercial** (`UnidadComercial`, «caja») y si no viene, la de medida («Unid»).
5. **Lo aprendido se aplica al abrir la pestaña** (`inv_compras_sincronizar`, idempotente) y al asociar; sin cron. Una FE
   que llega queda sin movimiento hasta la próxima apertura de la pestaña (o «Actualizar»).
6. **Notas de débito:** sus líneas van a la cola (para cuenta), pero no generan movimiento de stock en F3-mín.
7. Área (lista cerrada: barra, cocina, sushi, salón, general) y categorías (las seis de §15, con «insumos»).
8. Las fotos no «enseñan» reglas (la lectura no es exacta): cada línea de foto se confirma una por una.
9. `recibido_en` (B1) queda vacío en F3-mín: lo llena F4 desde la recepción de la Bandeja.

## 4. Prerrequisitos

- Ledger de prod = 207 (la 207 entró por merge) y staging a la par (199–207). `fe_comprobantes_pl`, `_fe_rol_compras`,
  `_fe_puede_local` y `fe_conciliacion` existen (207). `finance_accounts` con las cuentas de §2 (si falta alguna, ese mapeo
  queda null; no frena).
- Gate verde en el SHA firmado.

## 5. Lecturas previas en prod (solo lectura, la sesión coordinadora)

```sql
select max(version) from supabase_migrations.schema_migrations;                         -- 207
select to_regclass('public.inv_movimientos'), to_regclass('public.pl_cuentas');          -- null, null
select id from public.finance_accounts where id in ('a5200','a5321','a5330','a5340','a5350','a7121','a7130','repairs_and_maintenance') order by id;
select md5(string_agg(t::text, '|' order by id)) from public.cash_movements t;          -- huella «antes» (también documents y fe_comprobantes)
```

## 6. Prueba en staging (`hwiatgic…`)

- Batería **antes de aplicar** (R15): `python3 scripts/sql/208_pruebas.py --armar --staging` → un bloque DO que termina en
  ERROR con el JSON `{"bateria":"208","ok":42,"fallas":0}` (el error deshace todo). Local (Postgres 16 + preludio R38):
  42/42 y **34 mutaciones, todas muerden** (`--psql … --local --mutar todas`; el preludio local suma la
  `delete_movement_cascade` real de la 206).
- Aplicación en staging: archivo exacto + su fila del ledger (`208`, `compras_f3_lineas_costos`).
- Después: `--armar --staging-aplicada` (caso 00: los 16 cuerpos de función = los del archivo).
- Bitácora de staging: ver §10.

## 7. Humo antes / después (prod)

Antes = §5. Después: ledger 208 con 1 fila · las 7 tablas y 16 funciones · `pl_cuentas` con 9 filas · `inv_movimientos`
vacío · huellas de `cash_movements`, `documents`, `fe_comprobantes` **iguales** a las de antes · `has_function_privilege('anon',
'public.inv_cola(text)','execute')` = false. Validación física: abrir «🧮 Líneas y costos» como owner y como manager.

## 8. Criterios de parada

Cualquier huella de Caja/Bandeja/FE distinta · Branching en rojo · un 42501 donde no corresponde en el humo · el manager
viendo otro local. Se para y se avisa; no se improvisa en prod.

## 9. Vuelta atrás

`scripts/sql/208_rollback.sql` (orden inverso; antes, guardar las tablas como dice su encabezado) + PR que saca el `.sql`
de `main` **solo si la 208 no llegó al ledger de prod**; si llegó, el `.sql` se queda (regla 10) y se apaga con
`revoke execute … from authenticated` + migración nueva. App: revert del merge. Sin datos de Caja que reponer (no los toca).

## 10. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-11-30 | agente constructor | Batería local 35/35, 26 mutaciones muerden. Staging: ver el reporte del PR. |
| 2026-11-30 | agente constructor (ronda 2) | Borrado en Caja no se traba (`sin_documento`), TRUNCATE frenado, 3 casos nuevos de permisos y foto conciliada, `inv_producto_activo` con id inexistente. Local 42/42, 34 mutaciones muerden. Staging: nada aplicado. |
| | dueño | Firma sobre el SHA: _pendiente_ |
