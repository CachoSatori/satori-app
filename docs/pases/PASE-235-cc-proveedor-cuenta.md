# Pase a PROD de la mig 235 `cc_proveedor_cuenta` (cuenta corriente por proveedor, PR 1, solo lectura) — SIN FIRMA

Formato de `PASE-224` / `PASE-230`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron;
nada bajo `supabase/functions/`). Spec: `docs/specs/SPEC-cuenta-corriente-proveedores.md` (#473), §6 «PR 1»; firma de
diseño del dueño del 6-dic: D-1 a D-11 tal como los recomienda la spec. Reemplaza a la 234 / #470 (cerrado sin mergear).
Rama `claude/cc-cuenta-corriente-pr1`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma
por chat sobre el SHA de cabeza, Gate verde, verificador independiente de plata y esquema).

**Numeración:** ledger de prod 233 → la 235 entra después (la 234 no se usa: #473). Branching rechaza una versión menor
que la última aplicada.

## 1. Qué pasa y qué no

**Pasa:** cuatro funciones, todas `stable` (Postgres no las deja escribir), `security definer` y `search_path` fijo:
- `_cc_movimientos()` (interna): una fila por hecho de la ventana (FE, ND, NC, pago de mercadería, ingreso con proveedor
  o «Devolución de proveedor»), dentro de una cuenta (proveedor con cédula · local · moneda) o fuera con su motivo.
- `_cc_cuentas(local)` (interna): `debe`, `pagado`, `exceso`, `neto`, `firme`, estado (confiable · a_revisar ·
  le_debemos · al_dia), motivos y dudas. Spec §2.
- `cc_proveedores_saldos(local)` y `cc_proveedor_cuenta(proveedor, local, moneda)`: owner y contador (lectura idéntica);
  manager, cajero y anon 42501.

**No pasa:** ninguna tabla nueva; no llama ni toca `fe_conciliacion`, `fe_saldos_a_favor`, `fe_cruces`,
`fe_pago_grupos`, `supplier_credits`, `credit_applications`, `cash_movements` (solo lee; I5), `_fe_notas` (solo la llama),
pantallas ni sagrados. La tarjeta vieja (212/216) queda como está (D-9).

**Lo que ve el personal:** nada (la pantalla es el PR 2).

## 2. Huellas

- Guarda md5 (cuerpo sin espacios), leídas en PROD en solo lectura el 6-dic (ledger 233) e iguales en la base local:
  `fe_corte_historico` bd52bfbb… · `_fe_notas` 327633cb… · `_fe_rol_compras` 88a1994e… · `_cedula_norm` 1cfa88cb… ·
  `_proveedor_norm` 71c183a4… · `proveedores_duplicados` 4a3cae6c… (su regla se copia: es solo del owner).
- SHA de cabeza: el del PR (lo fija el coordinador al pedir la firma).

## 3. Lectura de prod ANTES (6-dic, `begin read only … rollback`, `scripts/sql/235_prod_lectura.sql`)

La consulta está **generada desde el texto de la migración** (`235_pruebas.py --prod-lectura`) y la batería exige que dé
lo mismo que `_cc_cuentas` en los casos (L1). Solo conteos.

**B-1 con límite de 60 días (decisión del dueño 6-dic, ronda 2):** el pago sale solo si la fecha de factura de la foto es
anterior al corte **y** está a 60 días o menos antes del `created_at` del pago. Una fecha más vieja se toma como mal leída
y el pago queda en la cuenta (sin aviso ni duda: no se agregó un motivo nuevo). Sin fecha o con fecha futura: el pago queda.

| Qué | Ronda 1 (B-1 sin límite) | Ronda 2 (B-1 con 60 días) | Spec §8 «Hoy» (sin B-1) |
|---|---|---|---|
| Pagos que salen por B-1 | 21 | **1** | — |
| Pagos en cuentas con cédula | 91 | **111** | 111 |
| Cuentas CRC con cédula | 20 | 20 | 20 |
| Neto ≥ ₡500 | 2 | **3** | 3 |
| Confiable | 0 | 0 | 0 |
| A revisar (todas por `pago_de_mas`) | 2 | **3** | 3 |
| Le debemos / al día | 14 / 4 | **12 / 5** | 14 / 3 |
| Cuentas con NC firme | 4 | 4 | 4 |
| Sin cuenta (sin cédula, proveedor × local) | 21 | 21 | 21 |
| Cuentas USD | 1 (le debemos) | 1 (le debemos) | — |
| Fuera: FE de emisor sin proveedor | 77 | 77 | 77 |

Los 20 pagos que vuelven a la cuenta tenían en la foto una fecha de 148 a 5 113 días antes del registro (año mal leído).
Con ellos adentro hay más pagado: dos cuentas pasan de «le debemos» a «al día» o «a revisar». La diferencia con «Hoy»
de §8 en le debemos / al día (12 / 5 contra 14 / 3) no se investigó: §8 se midió de mañana y prod cambió en el día.
**Corrección de la ronda 1:** ahí se dijo que con un límite de 60 días «los estados quedan igual». Estaba mal: esa
cuenta aparte volvía a meter los pagos con monto 0. La medición buena es la de esta tabla.

**Ronda 3 (decisión del dueño 6-dic, verificador del #474):** (1) un pago de la cuenta sin foto con fecha de factura
legible desde el corte deja la duda `pago_sin_fecha_factura`: bloquea «confiable», no cambia ningún saldo; (2) una NC de
devolución con `devolucion_excede` queda en duda (no firme), como 212/216; (3) la lista y el estado de cuenta calculan los
movimientos una sola vez.

| Prod 6-dic (solo lectura) | Ronda 2 | Ronda 3 |
|---|---|---|
| Confiable / a revisar / le debemos / al día | 0 / 3 / 12 / 5 | **0 / 3 / 12 / 5** (ninguna cuenta cambia de estado) |
| Cuentas con la duda `pago_sin_fecha_factura` | — | **11** (31 pagos sin fecha de factura); 2 de las 3 «a revisar» suman ese motivo |
| Cuentas que serían confiables si no fuera por esa duda | — | 0 |
| NC con `devolucion_excede` | — | 0 |
| Pagos que salen por B-1 / pagos en cuenta | 1 / 111 | 1 / 111 |

**Ronda 4 (excepción a P1 firmada por el dueño 6-dic, acotada):** la fecha de factura sale solo de documentos `factura` /
`tiquete` / `factura_compra`, tiene que ser real y no posterior al día del registro (CR); con varias fechas, B-1 exige que
todas caigan en su ventana y el pago tiene fecha solo si todas son desde el corte.

| Prod 6-dic (solo lectura) | Ronda 3 | Ronda 4 |
|---|---|---|
| Confiable / a revisar / le debemos / al día | 0 / 3 / 12 / 5 | **0 / 3 / 12 / 5** (ningún cambio de estado) |
| Pagos con la duda `pago_sin_fecha_factura` | 31 | **72** (42 pagos traen solo proforma; 8 sin foto; 3 factura sin fecha válida; 2 «otro»; 1 comprobante de pago; 1 con fecha posterior al registro; el resto, fechas que no coinciden o viejas) |
| Cuentas con esa duda / «a revisar» que la suman | 11 / 2 | **12 / 2** |
| Cuentas que serían confiables sin esa duda | 0 | 0 |
| Pagos que salen por B-1 | 1 | **0** |
| Pagos en cuenta | 111 | 112 (vuelve el de B-1; prod también cambia en el día: sin cédula pasó de 102 a 104) |

**Ronda 5 (decisión del dueño 7-dic, mínima):** todas las facturas del pago tienen que tener fecha válida para «con
fecha» y para B-1; la fecha se valida sin errores (años 2000–2099, día que existe, `make_date` solo después de validar).

| Prod 7-dic (solo lectura) | Ronda 4 | Ronda 5 |
|---|---|---|
| Confiable / a revisar / le debemos / al día | 0 / 3 / 12 / 5 | **0 / 3 / 12 / 5** (sin cambios) |
| Pagos con la duda `pago_sin_fecha_factura` / cuentas | 72 / 12 | **72 / 12** |
| Pagos que salen por B-1 | 0 | 0 |
| Cuentas que serían confiables sin esa duda | 0 | 0 |

## 4. Pruebas (local Postgres 16 con 207–233 aplicadas; staging no tiene la 231)

`python3 scripts/sql/235_pruebas.py --psql "<local>"`: casos de la spec §3.1, §3.2 y §3.3 con el esperado de sus tablas,
propios (un caso por motivo de §2.3 y por «sin cuenta»/«fuera»), I-1 a I-6, L1 (lectura de prod = función), guardas y
vuelta atrás exacta, y el oráculo (12 secuencias × 120 pasos). Mutaciones: `--mutar todas` (cada una tiene que hacer caer
lo que lista). Resultados en el PR.

## 5. Humo después del merge (solo lectura)

1. Ledger: exactamente 1 fila `235` con su `name`; check «Supabase Preview» verde.
2. Catálogo: las 4 funciones con `provolatile = 's'`, `prosecdef`, `proconfig = {search_path=public, pg_temp}`;
   `_cc_*` sin EXECUTE para `authenticated`; las dos públicas con EXECUTE solo para `authenticated`.
3. `scripts/sql/235_prod_lectura.sql` otra vez = `cc_proveedores_saldos(null) -> 'contadores'` (como owner, JWT en
   `begin read only`). Después = antes salvo los hechos nuevos del día.

## 6. Criterios de parada

Guarda que frena (md5 distinto o algo de la 235 ya existe) · humo distinto de la lectura del mismo momento · cualquier
error en las públicas como owner. Se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás

`scripts/sql/235_rollback.sql` (saca las 4 funciones; no hay datos) y, en el mismo momento, un PR que saca el `.sql` de
`main` si todavía no está en el ledger; si ya está, el archivo se queda (regla 10) y se apaga con migración nueva.

## 8. Medición P2

Ver el PR (local ×3 de prod y prod ×1 en solo lectura, R45: staging no tiene la 231).

## 9. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| — | Firma del dueño sobre el SHA | pendiente |
