# Pase a PROD de la mig 210 `inv_costos_rendimiento` (rendimiento de «Líneas y costos» y de los avisos de precio) — EN ESPERA DE FIRMA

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
igualdad (proveedor, llave); el «fuera» usa un anti-join. Ojo (verificador, M1): sin estadísticas de `inv_linea_producto`
el plan usa el índice único solo por `location_id` y compara proveedor y llave como filtro del join (texto, barato); por
eso la 210 termina con `analyze public.inv_linea_producto`. **Mismo resultado** (mismas filas, orden,
movimientos, estados y respuestas). La consulta nueva, medida en prod con un SELECT de solo lectura: **~0,57 s** (antes 7,4 s).

**Ronda 2 (verificador, P1) — `inv_avisos_precio` (208):** en prod (`pg_stat_statements`) 73 llamadas, promedio 2,4 s,
máximo 7,6 s (el corte es a los 8 s). Causa: `_fe_puede_local(x.location_id)` se evaluaba **por cada movimiento**
(~0,3 ms c/u). Ahora los locales permitidos se calculan **una vez** en un arreglo (`v_locs`) y el filtro es
`x.location_id = any (v_locs)`. Misma semántica: owner y contador ven todos; manager solo los suyos; el resto 42501 (la
comprobación de entrada no cambia). `location_id` es NOT NULL con FK a `locations`: mismo conjunto de filas.

**No toca:** `inv_linea_resolver`, tablas, índices, permisos (se repiten los mismos), Caja, Bandeja, sagrados.

## 2. Huellas
- Guarda R13: `md5(regexp_replace(prosrc,'\s','','g'))` de `inv_compras_sincronizar` = `6ca4ff661d71ce34ab0521a180b20783`
  e `inv_avisos_precio` = `1d804c8448c4d97e3bb69ee4118e5db1` (prod y staging, ledger 209). Si alguno no coincide, la 210
  se para sin tocar nada.
- Contrato: `src/shared/api/invCompras.contrato210.test.ts` (resto del cuerpo letra por letra; la vuelta atrás = 208).

## 3. Prueba (staging y local, transacción descartada, datos ficticios)
`python3 scripts/sql/210_pruebas.py` (local: completo, 9 pasos + guarda + vuelta atrás) · `--medir` (staging, conector).
Volumen: 1200 FE · 5587 líneas · 50 emisores · 37 reglas (33 de un proveedor de 2900 líneas).

| paso | staging antes | staging después |
|---|---|---|
| sincronizar inicial (inserta 1749) | 5915 ms | 906 ms |
| sincronizar de nuevo | 5005 ms | 305 ms |
| resolver (regla nueva, 33 reglas del proveedor) | 5153 ms | 475 ms |

**Ronda 2, avisos** (staging, misma semilla con 2 locales y 2 managers, 1749 movimientos; prod tiene ~2500):

| llamada | staging antes | staging después |
|---|---|---|
| `inv_avisos_precio(null)` owner | 615 ms | 28 ms |
| `inv_avisos_precio(null)` manager de un local | 1592 ms | 5 ms |

Respuestas de avisos antes = después en 7 casos (owner todos / por local / otro umbral; manager de cada local; manager
pidiendo el otro local → 42501). Mutación: `v_locs` con todos los locales → caen 02 y 03 (el manager ve el otro local).

Huella de movimientos y respuestas antes = después (staging, medida con la 210 final: `d955c8d65f39a32cb08adc8e13de77a8`; `a14955b0…` era de la ronda 1; completa local `e1d52d19…`).
Mutación (orden invertido) → caen 01 y 02.

## 4. Lecturas previas en prod (solo lectura, el día del pase)
1. Ledger `select max(version)` = 209. 2. md5 de la guarda = `6ca4ff66…` y `1d804c84…`. 3. Conteos de `fe_lineas`, `inv_linea_producto`,
`inv_movimientos` (para el humo).

## 5. Humo después
- md5 nuevo ≠ `6ca4ff66…`; ledger 210 con 1 fila. - El dueño acepta una sugerencia en «Líneas y costos»: no se frena.
- `postgres_logs` sin «statement timeout» en esos segundos. - Los avisos de precio cargan (owner y manager).
- `pg_stat_statements` de `inv_avisos_precio`: el promedio de las llamadas nuevas baja (antes 2,4 s). - Conteo de `inv_movimientos` por estado = antes + lo esperado.

## 6. Backlog (no se arregla en la 210)
- **M2 (verificador, preexistente en la 208):** en `inv_compras_sincronizar`, una FE con `fecha_emision` nula cuya línea
  coincide con una regla hace fallar toda la sincronización del local (`inv_movimientos.fecha` es NOT NULL), y con ella
  `inv_linea_resolver`. Pasa igual antes y después de la 210. En prod hoy hay **0** FE así. Opciones: saltar la línea (y
  mostrarla en «sin cantidad»/aviso) o usar la fecha de recepción. Necesita decisión del dueño y migración propia.

## 7. Criterios de parada y vuelta atrás
Si la guarda frena o algo no coincide: se para y se avisa. Vuelta atrás: `scripts/sql/210_rollback.sql` (los dos cuerpos de la
208 tal cual, en una transacción; el analyze no se deshace: solo estadísticas) + PR que saca el `.sql` de `main`. No hay datos que deshacer (no escribe filas).

## 8. Firma y bitácora
- [x] Firma del dueño por chat el 1-dic-2026 05:20 (-06:00) sobre el SHA `94ecfe10`. OK condicionado: «SHA que resulte de traer main, solo ese cambio y Gate verde».
- [x] Merge `7b7b1a0c` (trae #409; conflicto solo en `ESTADO.md`) → `a02563f1` (#410), 05:25 (-06:00).
- [x] Staging 210 aplicado por el dueño antes de la firma. Verificador independiente: LISTO en ronda 1 y en ronda 2.
- [x] Ledger prod 210 y staging 210 verificados (`select max(version)`) el 1-dic ~05:50. md5 de cuerpos prod = staging: `inv_avisos_precio` `dc085bcd`, `inv_compras_sincronizar` `4d34a84d`.
- [ ] Humo funcional («Líneas y costos» sin «statement timeout» en logs): PENDIENTE, lo hace el dueño al probar la pantalla.
