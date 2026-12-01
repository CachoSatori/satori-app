# Pase a PROD de la mig 210 `inv_costos_rendimiento` (rendimiento de «Líneas y costos») — EN ESPERA DE FIRMA

Formato de `PASE-209`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron).
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR,
Gate verde). Sin pantallas nuevas ni cambios de reglas: la guía SOP no cambia (lo que cambia es que deja de frenarse).

## 1. Qué pasa y qué no

**Antes (30-nov ~23:37–23:41 CR):** en Inventario → «🧮 Líneas y costos», al aceptar sugerencias: «Se frenó en la línea N:
No se pudo guardar la asociación». `/rpc/inv_linea_resolver` y `/rpc/inv_compras_sincronizar` → 500, «canceling statement
due to statement timeout» (rol `authenticated`: `statement_timeout = 8s`).

**Causa (prod, solo lectura, 30-nov):** 1151 FE · 5594 líneas · 54 emisores · 37 reglas, **33 de un mismo proveedor de
~2900 líneas**. La consulta del bucle de `inv_compras_sincronizar` cruzaba regla y línea con `rg.llave = _inv_llave(línea…)`:
el plan recorre las líneas del proveedor **por cada regla** y recalcula la llave cada vez (los helpers tienen
`set search_path`, no se «inlinean»; ~70 µs por llamada) → ~95 000 llamadas ≈ **7,4 s** solo esa consulta (medida con un
SELECT de solo lectura). Cada regla nueva lo empeora. `inv_linea_resolver` llama a sincronizar al final → también > 8 s.
`inv_linea_producto` nunca fue analizada (37 filas, debajo del umbral del autovacuum): el planificador cree que hay 1 regla.

**Después:** la llave se calcula **una vez por línea** (CTE materializada, solo proveedores con regla) y se cruza por
igualdad con el índice único que ya existe; el «fuera» usa un anti-join. **Mismo resultado** (mismas filas, orden,
movimientos, estados y respuestas). La consulta nueva, medida en prod con un SELECT de solo lectura: **~0,57 s** (antes 7,4 s).

**No toca:** `inv_linea_resolver`, tablas, índices, permisos (se repiten los mismos), Caja, Bandeja, sagrados.

## 2. Huellas
- Guarda R13: `md5(regexp_replace(prosrc,'\s','','g'))` de `inv_compras_sincronizar` = `6ca4ff661d71ce34ab0521a180b20783`
  (prod y staging, 30-nov, ledger 209). Si no coincide, la 210 se para sin tocar nada.
- Contrato: `src/shared/api/invCompras.contrato210.test.ts` (resto del cuerpo letra por letra; la vuelta atrás = 208).

## 3. Prueba (staging y local, transacción descartada, datos ficticios)
`python3 scripts/sql/210_pruebas.py` (local: completo, 9 pasos + guarda + vuelta atrás) · `--medir` (staging, conector).
Volumen: 1200 FE · 5587 líneas · 50 emisores · 37 reglas (33 de un proveedor de 2900 líneas).

| paso | staging antes | staging después |
|---|---|---|
| sincronizar inicial (inserta 1749) | 5915 ms | 906 ms |
| sincronizar de nuevo | 5005 ms | 305 ms |
| resolver (regla nueva, 33 reglas del proveedor) | 5153 ms | 475 ms |

Huella de movimientos y respuestas antes = después (`a14955b0…` staging y local, corta; completa local `e1d52d19…`).
Mutación (orden invertido) → caen 01 y 02.

## 4. Lecturas previas en prod (solo lectura, el día del pase)
1. Ledger `select max(version)` = 209. 2. md5 de la guarda = `6ca4ff66…`. 3. Conteos de `fe_lineas`, `inv_linea_producto`,
`inv_movimientos` (para el humo).

## 5. Humo después
- md5 nuevo ≠ `6ca4ff66…`; ledger 210 con 1 fila. - El dueño acepta una sugerencia en «Líneas y costos»: no se frena.
- `postgres_logs` sin «statement timeout» en esos segundos. - Conteo de `inv_movimientos` por estado = antes + lo esperado.

## 6. Criterios de parada y vuelta atrás
Si la guarda frena o algo no coincide: se para y se avisa. Vuelta atrás: `scripts/sql/210_rollback.sql` (cuerpo de la 208
tal cual, en una transacción) + PR que saca el `.sql` de `main`. No hay datos que deshacer (no escribe filas).

## 7. Firma y bitácora
- [ ] Firma del dueño (SHA, fecha y hora -06:00):
