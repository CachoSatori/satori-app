# Pase a PROD de la mig 249 (Inventario C4: arranque del conteo desde las planillas) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (columnas nuevas, un check reemplazado, dos disparadores, tres funciones de la 244
reemplazadas y una función de carga nueva). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del
PR. **La carga de datos es un paso aparte, con su propia firma:** este pase NO carga nada en prod.

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Orden: después de la 247 y la 248 (la 249 no
exige la 247, pero se probó con y sin ella). Si otra migración entra antes con número mayor, se renumera antes del merge.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el SHA, Gate verde; verificador
independiente de esquema). Validación física: no hace falta para la migración (no cambia pantallas); para la CARGA, sí
(el jefe de barra y el de cocina revisan lugares y orden en la app).

## 1. Qué pasa y qué no

**Pasa:** `inv_conteo_envios.origen` ('app' por defecto · 'importado') y `origen_id`; `empleado_id` opcional SOLO para
importados (check `inv_conteo_envios_origen_ck` reemplaza al de «aparato o sesión»: la app queda exactamente igual);
disparador que impide aprobar un importado (I16) y cambiar su origen; disparador en `inv_conteo_areas`: el arranque va
después del último importado; `inv_lugares.origen_id / vigente_desde`, `inv_producto_lugar.origen_id`,
`inv_conteo_lineas.origen_id`; `_inv_anclas`, `inv_stock` y `_inv_banda` anclan con «aprobado O importado» (guarda md5,
iguales en prod y staging al 11-dic); `inv_conteo_importar` (sin EXECUTE para ningún rol de la API).

**No pasa:** ningún dato cambia al aplicar (columnas nuevas vacías o con su valor por defecto). Ningún pago, cierre,
propina ni sagrado; I5: no escribe `cash_movements`; no toca `inv_productos`, `inv_movimientos`, `employees` ni las
funciones de la 247. `anon` y `authenticated`: nada nuevo. Sin `pg_net`.

## 2. Lecturas previas en prod (solo lectura)

- `select max(version) from supabase_migrations.schema_migrations` = 248 (o el último que corresponda).
- md5 sin espacios de `_inv_anclas` = `66e42bb3…`, `inv_stock` = `0a3ce1c5…`, `_inv_banda` = `7e63dd08…` (si no, la guarda
  para sin tocar nada).
- `select count(*) from inv_conteo_envios` y `from inv_lugares` (para el humo de después: no cambian).

## 3. Prueba en staging (11-dic)

- Batería `scripts/sql/249_pruebas.sql` (22 casos) y 10 mutaciones: Postgres 16 local con la 244 sola y con 244 + 247.
- Staging: 249 aplicada (ledger 249) con md5 de las 7 funciones igual al local; carga REAL de las planillas dos veces:
  la segunda no agrega nada y la foto (filas + hash de contenido) es idéntica. `inv_stock` de barra 12 ms, cocina 3 ms.

## 4. Humo después

Ledger con 1 fila 249; las 7 funciones con su md5; `inv_conteo_envios` y `inv_lugares` con las mismas filas que antes;
`inv_stock` de cada área responde igual que antes (sin importados).

## 5. La carga (paso aparte, firma aparte)

1. `C4_DATOS=<dir fuera del repo> npx vitest run scripts/inventario-c4/correr.test.ts` con el catálogo de `inv_productos`
   de prod (lectura) y las planillas bajadas de Drive. Revisar `reporte.json` y `sin-mapear.json` con los jefes.
2. Con firma: `select public.inv_conteo_importar('<local>', '<área>', '<owner>', '<plan>')` por área. Repetible: una
   segunda corrida no agrega nada.
3. Después: los jefes ajustan lugares y orden en la app y recién ahí el owner fija el arranque de cada área (posterior
   al último importado: lo exige el disparador).

## 6. Vuelta atrás

`scripts/sql/249_rollback.sql` (vuelve las tres funciones al cuerpo de la 244, borra los conteos importados, deja los
lugares y asignaciones) y, en el mismo momento, el PR que saca el `.sql` de `main`.

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| | | | |
