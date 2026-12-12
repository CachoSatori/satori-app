# Pase a PROD de la mig 256 (Inventario: menores de la 254) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** cambia una regla de guardado de inventario (qué envío reemplaza a un aprobado) y agrega una
función de lectura de permisos. No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR. Objetivo:
firmado antes del **lunes 14-dic a la apertura** (primer conteo real de Barra).

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Orden: **después de la 254** (prod al 12-dic:
ledger 255). La guarda compara el md5 vivo de `_inv_conteo_guardar` y `_inv_puede_contar_area` (los de la 254); si
alguno cambió, para sin tocar nada. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma
sobre el SHA, Gate verde; verificador independiente recomendado: toca la regla de reemplazo). Validación física: sí
(«Contar» con sesión de un barman y un reconteo a medias de un lugar aprobado).

## 1. Qué pasa y qué no

**Pasa:**
- **M3** `_inv_conteo_guardar`: con reconteo pedido sobre un envío **aprobado**, un envío **parcial** (o un «completo»
  al que le faltan productos, que se guarda como parcial) se rechaza (P0001: «el reconteo de un lugar ya aprobado se
  manda completo…; hasta entonces sigue valiendo el aprobado»). El aprobado sigue vigente y anclando. El completo lo
  reemplaza como antes. Un parcial sobre un envío **sin aprobar** (con o sin reconteo) lo reemplaza como antes.
- **M1** `inv_conteo_mis_areas(local)` (nueva, `authenticated`; `anon` nada): devuelve `["barra"]`, `["cocina"]`, las
  dos o ninguna según `_inv_puede_contar_area` de la 254. La pantalla «Contar» con sesión muestra solo esas.
- **M2** (fuera de la base) `scripts/sql/254_rollback.sql` gana guarda md5 «antes» (los 9 cuerpos de la 254; se para si
  la 256 está aplicada) y huella «después» (las 7 vuelven al md5 de la 244/247/249).

**No pasa:** ningún dato ni columna cambia. Ningún pago, cierre, propina ni sagrado; I5: no escribe `cash_movements`; no
toca `inv_productos` ni `inv_movimientos`. Sin `pg_net`.

## 2. Lecturas previas en prod (solo lectura, 12-dic 07:2x CR, ledger 255)

md5 sin espacios del cuerpo vivo (= repo = staging antes de aplicar):

| Función | md5 |
|---|---|
| `_inv_conteo_guardar` (254) | `2649a7feb4e68311d56d76d921cd2de6` |
| `_inv_puede_contar_area` (254) | `b72b7a0ce2d5f89ffedd01454a777df3` |
| `_inv_puede_contar` (254) | `25eadafaba242c9de2aae3d655be6e23` |
| `inv_conteo_catalogo` (254) | `e4dee4f8669fad4aa82d2f0b59db8050` |
| `inv_conteo_enviar` (254) | `0a494711c97e5b1ef70721583e979a0c` |
| `_inv_conteo_catalogo` (254) | `80c0e4ce152aa020e72f036498df91ee` |
| `inv_conteo_aprobar` (254) | `48e06d55ec747def38341fa4f90e3ecf` |
| `inv_conteo_revision` (254) | `0b650949308faec3c6d8a74ede16571a` |
| `inv_conteo_pedir_reconteo` (254) | `b961d18e54aa738a02707a0a7c78364e` |
| `inv_conteo_mis_areas` | no existe |

Antes de aplicar, repetir: ledger ≥ 255 y esos md5 (los usan la guarda de la 256 y la del `254_rollback.sql`).

## 3. Prueba en staging (12-dic, `hwiatgicyyqyezqwldia`)

- **Aplicada** en staging 12-dic ~07:28 CR, desde el archivo, en una transacción con su fila (`'256'`,
  `inv_conteo_menores_254`). Ledger de staging 255 → **256**. Después: `_inv_conteo_guardar` = `3b059344…`,
  `inv_conteo_mis_areas` = `89a957b2…` (los que exige `256_rollback.sql`); `anon` sin EXECUTE.
- `scripts/sql/256_pruebas.sql` (`256_pruebas.py --min --aplicada`), transacciones descartadas, JWT por rol, local,
  usuarios y productos ficticios, lunes simulado con `_inv_hoy_cr`: **11/11 casos** (01–06 en una corrida, 07–11 en
  otra) y **4/4 mutaciones muerden** (`parcial_pisa_aprobado` → cae 02 · `parcial_frena_sin_aprobar` → 04 ·
  `frena_el_completo` → 03 · `mis_areas_todas` → 05).
- Vueltas atrás (casos 07–10, cada una dentro de un bloque que se deshace): la de la 254 con la 256 aplicada se para;
  la de la 256 deja `_inv_conteo_guardar` en `2649a7fe…` y saca `mis_areas`; 256 + 254 dejan las siete en el md5 de la
  244/247/249; con una función tocada a mano, cada una se para sin pisar.
- Staging quedó limpio: 0 locales, usuarios y productos ficticios; `_inv_hoy_cr` con su md5 de antes.
- **P2:** `inv_conteo_mis_areas` ≈ 4,4 ms por llamada (100 llamadas con el JWT de un manager de staging, 440 ms). El
  chequeo nuevo de `_inv_conteo_guardar` usa el envío vigente que la 254 ya lee (`for update`, índice lugar + fecha):
  ninguna consulta nueva. La medición de envío con 211 líneas del PASE-254 sigue valiendo.

## 4. Humo después

- `md5` de `_inv_conteo_guardar` = `3b059344dc6e9f7627d51000dabcb64c`; `inv_conteo_mis_areas` = `89a957b24d118120fdfef4133ca32c29`.
- `has_function_privilege('anon', 'public.inv_conteo_mis_areas(text)', 'execute')` = false; `authenticated` = true.
- `count(*)` de `inv_conteo_envios` = el de antes (ninguna fila cambia).
- Con el JWT del barman real en `begin read only … rollback` (regla 4): `inv_conteo_mis_areas('<local>')` = `["barra"]`.

## 5. Criterios de parada

La guarda falla (md5 distinto o `mis_areas` ya existe) · el humo no da · cualquier error de Branching. Se para y se avisa.

## 6. Vuelta atrás

`scripts/sql/256_rollback.sql`: guarda md5 «antes» (los dos cuerpos de la 256; si no, se para), vuelve
`_inv_conteo_guardar` al cuerpo de la 254 (`2649a7fe…`, copiado tal cual), saca `inv_conteo_mis_areas` y verifica la
huella «después». Con la fila 256 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10). Ojo: sin la
256, un reconteo parcial vuelve a pisar un aprobado y la pantalla vuelve a mostrar las dos áreas (la base igual frena la
que no es de la sesión). La app nueva sin la 256 en la base también muestra las dos (lee `mis_areas`; si no está, cae a
las dos).

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| 2026-12-12 ~07:28 | Aplicada en STAGING (no prod) con su fila de ledger; batería 11/11, 4/4 mutaciones | agente |
| | | |
