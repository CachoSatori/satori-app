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

| Qué | Prod 6-dic | Spec §8 «Hoy con B-1» |
|---|---|---|
| Cuentas CRC con cédula | 20 | 20 |
| Neto ≥ ₡500 | 2 | 2 |
| Confiable | 0 | 0 |
| A revisar (las 2 por `pago_de_mas`) | 2 | 2 |
| Le debemos / al día | 14 / 4 | — |
| Cuentas con NC firme | 4 | 4 |
| Sin cuenta (sin cédula, proveedor × local) | 21 | 21 |
| Cuentas USD | 1 (le debemos) | — |
| Fuera: FE de emisor sin proveedor | 77 | 77 |

**Hallazgo B-1 (para el coordinador):** la regla de la spec («la foto dice una fecha de factura anterior al corte → el pago
sale») saca hoy **21** pagos de cuentas con cédula, no 6. 20 de esos 21 traen en la foto una fecha de **148 a 5 113 días**
antes del registro: son lecturas malas de la fecha (año mal leído), no facturas viejas. Lado seguro (sale plata pagada,
nunca se fabrica saldo) y el resultado de hoy es el mismo con o sin ese límite (medido: con «solo fechas de hasta 60 días
antes del corte» saldría 1 pago y los estados quedan 2 / 14 / 4 igual). No se agregó la condición (P1: se vuelve a la
spec). Decisión a la cola: ¿B-1 con ventana de 60 días (la `VENTANA_DIAS` de `fechaFactura.ts`)?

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
