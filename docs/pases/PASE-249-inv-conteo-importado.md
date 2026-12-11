# Pase a PROD de la mig 249 (Inventario C4: arranque del conteo desde las planillas) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (columnas nuevas, un check reemplazado, dos disparadores, tres funciones de la 244
y una de la 247 reemplazadas, y una función de carga nueva). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del
PR. **La carga de datos es un paso aparte, con su propia firma:** este pase NO carga nada en prod.

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). **Orden: 247 → 248 → 249.** Desde la ronda 2
la 249 **exige la 247** (reemplaza su `inv_conteo_revision`; la guarda para si no está o cambió). Probada sobre 244 + 247
y sobre 244 + 247 + 248; sin la 247, la guarda frena (probado). Si otra migración entra antes con número mayor, se renumera antes del merge.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el SHA, Gate verde; verificador
independiente de esquema). Validación física: no hace falta para la migración (no cambia pantallas); para la CARGA, sí
(el jefe de barra y el de cocina revisan lugares y orden en la app).

## 1. Qué pasa y qué no

**Pasa:** `inv_conteo_envios.origen` ('app' por defecto · 'importado') y `origen_id`; `empleado_id` opcional SOLO para
importados (check `inv_conteo_envios_origen_ck` reemplaza al de «aparato o sesión»: la app queda exactamente igual);
disparador que impide aprobar un importado (I16) y cambiar su origen; disparador en `inv_conteo_areas`: el arranque va
después del último importado; `inv_lugares.origen_id / vigente_desde`, `inv_producto_lugar.origen_id`,
`inv_conteo_lineas.origen_id`; `_inv_anclas`, `inv_stock` y `_inv_banda` anclan con «aprobado O importado» (guarda md5,
iguales en prod y staging al 11-dic); `inv_conteo_revision` (247) deja afuera los importados (ronda 2: no se revisan ni se aprueban; antes salían como
pendientes y «Aprobar» daba P0001); `inv_conteo_importar` sin EXECUTE para `anon`, `authenticated` ni `service_role`
(ronda 2: `service_role` lo tenía por los privilegios por defecto del esquema; ahora la corre solo el dueño de la base).
`p_por` es un dato que pone el que la corre (se exige owner activo), no una autenticación.

**No pasa:** ningún dato cambia al aplicar (columnas nuevas vacías o con su valor por defecto). Ningún pago, cierre,
propina ni sagrado; I5: no escribe `cash_movements`; no toca `inv_productos`, `inv_movimientos`, `employees` ni las
demás funciones de la 247 (solo `inv_conteo_revision`, con su cuerpo + una línea). `anon` y `authenticated`: nada nuevo. Sin `pg_net`.

## 2. Lecturas previas en prod (solo lectura)

- `select max(version) from supabase_migrations.schema_migrations` = 248 (la 247 tiene que estar: si no, se para).
- md5 sin espacios de `_inv_anclas` = `66e42bb3…`, `inv_stock` = `0a3ce1c5…`, `_inv_banda` = `7e63dd08…` (11-dic: iguales
  en prod) e `inv_conteo_revision` = `c34ac34d…` (el de la 247; la 247 entró el 11-dic, merge #514, 08:06 CR, y la 248 también, merge #515, 09:12 CR; ledger prod 248). Si no,
  la guarda para sin tocar nada.
- `select count(*) from inv_conteo_envios` y `from inv_lugares` (para el humo de después: no cambian).

## 3. Prueba en staging (11-dic)

- Batería `scripts/sql/249_pruebas.sql` (26 casos) y 15 mutaciones (ronda 2: revisión con importados → cae 23; negativo
  → 24; un millón → 25; `service_role` con EXECUTE → 26): Postgres 16 local con 244 + 247 y con 244 + 247 + 248. La
  batería fija los privilegios por defecto de Supabase (EXECUTE a `service_role`) para que el 26 muerda también local.
- Staging: 249 aplicada (ledger 249). Ronda 2 (11-dic): se aplicó el delta tomado del archivo (`inv_conteo_revision` y
  el revoke a `service_role`) sin rollback, para no borrar la carga de prueba (20 conteos importados); md5 de las 8
  funciones = archivo; `inv_conteo_revision` del 7-dic (barra y cocina, solo importados) → `[]`. Ronda 1: carga REAL de las planillas dos veces:
  la segunda no agrega nada y la foto (filas + hash de contenido) es idéntica. `inv_stock` de barra 12 ms, cocina 3 ms.

## 4. Humo después

Ledger con 1 fila 249; las 8 funciones con su md5; `inv_conteo_envios` y `inv_lugares` con las mismas filas que antes;
`inv_stock` de cada área responde igual que antes (sin importados).

## 5. La carga (paso aparte, firma aparte)

1. `C4_DATOS=<dir fuera del repo> npx vitest run scripts/inventario-c4/correr.test.ts` con el catálogo de `inv_productos`
   de prod (lectura) y las planillas bajadas de Drive. Revisar `reporte.json`, `sin-mapear.json` y `mapeados.json` (TODOS los pares planilla → app, ronda 2) con los
   jefes: firman los pares antes de la carga. El mapeo es exacto de los dos lados (mismas palabras significativas y
   números); lo dudoso queda sin mapear.
2. Con firma: `select public.inv_conteo_importar('<local>', '<área>', '<owner>', '<plan>')` por área. Repetible: una
   segunda corrida no agrega nada.
3. Después: los jefes ajustan lugares y orden en la app y recién ahí el owner fija el arranque de cada área (posterior
   al último importado: lo exige el disparador).

## 5b. Qué no se verificó

- La pantalla de revisión (PR #513, C3) no se recorrió con importados: se probó la función (local y staging).
- `ultima_ancla_importada` de `inv_stock` mira también envíos de la app sin aprobar de esa fecha (menor 5 del
  verificador): hoy no pasa porque el arranque va después de lo importado; sin cambio en esta ronda.
- El caso 18 (lugar con el mismo nombre) lo frena también el índice de la 244 (defensa doble).
- Staging tiene 71 productos copiados de prod (mismos id): nombres de catálogo, no datos personales.

## 6. Vuelta atrás

`scripts/sql/249_rollback.sql` (vuelve las tres funciones al cuerpo de la 244 e `inv_conteo_revision` al de la 247, borra los conteos importados, deja los
lugares y asignaciones) y, en el mismo momento, el PR que saca el `.sql` de `main`.

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| | | | |
