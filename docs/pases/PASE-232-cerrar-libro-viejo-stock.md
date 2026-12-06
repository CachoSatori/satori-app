# Pase a PROD de la mig 232 `cerrar_libro_viejo_stock` (C-6, hallazgo 328) — SIN FIRMA

Formato de `PASE-224`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Origen: SPEC-flujo-compras-stock §0 costura D, §3 C-6, §4.2 PR 13; medición del PR 0 (M8). Rama
`claude/pr13-cerrar-libro-viejo`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat
sobre el SHA de cabeza del PR, Gate verde, batería + mutaciones en staging por la sesión de CC del dueño —regla 14, §8—,
verificador independiente —permisos—).

**Numeración y orden:** ledger de prod 224; 225–231 están tomadas por PRs abiertos: **232**. **La 232 entra ÚLTIMA de
225–232** (después de que mergeen las que vayan a entrar de 225–231): Branching rechaza una versión menor que la última
aplicada, así que si la 232 entrara antes, cada una de las que queden atrás tendría que renumerarse por encima. La 232 no
depende de ninguna de ellas (solo toca policies y grants de cuatro tablas que ninguna toca), así que esperar no le cuesta nada.

## 1. Qué pasa y qué no

**Pasa (solo permisos; ninguna fila, ninguna función):**

| Tabla | Antes (prod, 5-dic) | Después |
|---|---|---|
| `ingredients` | leer: cualquier autenticado · escribir: owner, manager, cajero | leer: owner, manager, contador · escribir: owner |
| `inventory_movements` | leer: cualquier autenticado · escribir: owner, manager, cajero | leer: owner, manager, contador, **cajero** · escribir: owner |
| `supplier_item_map` | leer: owner, manager, contador, cajero · escribir: owner, manager, cajero | leer: owner, manager, contador · escribir: owner |
| `ingredient_prices` | leer: owner, manager, contador, cajero · escribir: owner, manager, cajero | leer: owner, manager, contador · escribir: owner |
| las cuatro | `TRUNCATE` para anon y authenticated (no pasa por RLS) | sin `TRUNCATE` |

Nombres: `inv_read_ingredients`, `inv_write_ingredients`, `inv_read_mov`, `inv_write_mov`, `sim_read`, `sim_write`, `ip_read`,
`ip_write` → `ingredients_leer_232`, `ingredients_escribir_232`, `inv_mov_leer_232`, `inv_mov_escribir_232`, `sim_leer_232`,
`sim_escribir_232`, `ip_leer_232`, `ip_escribir_232` (todas `to authenticated`).

**Por qué el cajero sigue leyendo `inventory_movements`:** la Bandeja (`/inbox`, ruta abierta al cajero) llama a
`listDocsNeedingInventory()` y pregunta qué facturas ya tienen inventario (`select document_id`). Sin esa lectura la RLS
devuelve vacío sin error y la lista «📦 Inventario pendiente» del cajero mostraría todas las facturas procesadas con ítems:
cambio visible. Es el único camino vivo del cajero sobre estas tablas.

**No pasa:** `inventory_review_task` (PR 9) · `recipes`, `recipe_ingredients` · ledger nuevo `inv_*` · `cash_movements` (I5) ·
funciones (`delete_movement_cascade`, `complete_inventory_review`, `update_ingredient_stock` quedan iguales) · Edge ·
sagrados (`7603ba5a` · `b597c697` · `bf22ee44`) · pantallas. **Multi-local:** ninguna de las cuatro tablas tiene
`location_id`; no se agrega acá (el modelo viejo se retira en el PR 20; inventarle un local sería un dato falso).

## 2. Huellas

- Cabeza del PR al firmar: (la pone la sesión coordinadora).
- md5 de las 8 policies vivas que exige la guarda (nombre|comando|roles|using|check, ordenadas): `9f27d04e3b41aa8783a5118cfe81edaf`
  (leído en prod el 5-dic; el mismo cálculo en un Postgres 16 local con el preludio da el mismo md5).

## 3. Lecturas previas en PROD (5-dic ~05:15 CR; ref `yiczgdti…`; solo SELECT, solo conteos)

**Policies, RLS y grants**

| Tabla | RLS | FORCE | Dueño (bypass RLS) | `location_id` | Grants anon / authenticated |
|---|---|---|---|---|---|
| `ingredients` | sí | no | `postgres` (sí) | no | todos, incluido TRUNCATE |
| `inventory_movements` | sí | no | `postgres` (sí) | no | todos, incluido TRUNCATE |
| `supplier_item_map` | sí | no | `postgres` (sí) | no | todos, incluido TRUNCATE |
| `ingredient_prices` | sí | no | `postgres` (sí) | no | todos, incluido TRUNCATE |

Policies: las 8 de la tabla de §1 («antes»); `inv_read_*` usan `auth.role() = 'authenticated'` (creadas a mano en prod; el
repo no las tiene), las `*_write` son las de la 017 (`for all`, owner/manager/cajero). Todas con `roles = {public}`.

**Quién escribe hoy (por función y trigger)**

| Objeto | Tipo | Qué hace | ¿Lo afecta la 232? |
|---|---|---|---|
| `trg_update_stock` → `update_ingredient_stock()` | trigger AFTER INSERT en `inventory_movements`, **invocador** | suma `qty_delta` a `ingredients.current_stock` | No: corre con quien inserta; el owner conserva la escritura de `ingredients`; dentro de una función DEFINER corre como `postgres` |
| `complete_inventory_review(uuid, jsonb, text)` | SECURITY DEFINER (`postgres`), adentro exige owner/manager/contador | inserta `purchase` en `inventory_movements` | No (salta RLS). Batería 9a |
| `delete_movement_cascade(uuid, text, text, text)` | SECURITY DEFINER (`postgres`); la llama el **cajero** con clave de gerencia desde Caja | borra el inventario ligado al pago | No (salta RLS). Batería 9b |

Ninguna otra función de `public` escribe en las cuatro tablas (búsqueda en `prosrc`).

**Escrituras por mes (America/Costa_Rica)**

| Mes | `inventory_movements` (todas `purchase`) | `ingredients` creados / tocados | `supplier_item_map` | `ingredient_prices` | Revisiones completadas |
|---|---|---|---|---|---|
| 2026-06 | 20 | 19 / 6 | 19 | 20 | 0 |
| 2026-07 | 43 | 22 / 30 | 43 | 0 | 7 |
| 2026-08 | 11 | 6 / 11 | 12 | 0 | 3 |
| sep–dic | **0** | **0 / 0** | **0** | **0** | 0 |

Total 74 movimientos (60 con pago enlazado, 20 con documento) y 47 ingredientes, como el PR 0 (M8). Ningún `sale_deduction`
ni `count_adjustment` en prod. Borrados en cascada desde Caja (`movement_deletions`): jul 94 · ago 35 · sep 11 · oct 51 · nov 43 ·
dic 1; **ninguno** arrastró inventario. Perfiles por rol (solo conteos): owner 3, manager 1 activo, contador 1, cajero 1,
salonero 2, barman 1.

**Caminos del cliente (código en `main` `712ac20`)**

| Camino | Rol que lo usa hoy | Escribe | Después de la 232 |
|---|---|---|---|
| Bandeja `listDocsNeedingInventory` (`/inbox`) | cajero, gerencia | — (lee `document_id`) | igual |
| Inventario → Movimientos / Consumo / Ingredientes / Revisión (`learnSupplierMappings`, `createIngredient`) | **en pausa** desde el 2-dic: solo el owner con el interruptor | sí | solo el owner (el que puede verlas) |
| `InventoryStep` (`commitInventoryForDocument`) | ninguno: el componente no se importa en ningún lado | sí | — |
| `depleteOrderInventory` (consumo por pedido del PoS) | ninguno: sin llamadas | sí | — |
| Inicio, aviso de stock | no lee (`STOCK_EN_PAUSA`) | — | — |

## 4. Pruebas (local, Postgres 16 armado con `local_armar_base.sh` + `232_preludio_local.sql`; ROLLBACK)

`python3 scripts/sql/232_pruebas.py --psql "<local>" --local` → **50/50** (ronda 2: + 5c–5g, 8f y el 92 ampliado; el
preludio suma las 3 FK de `inventory_movements` leídas en prod: ingrediente ON DELETE CASCADE, pago y documento SET NULL). Casos: cajero no inserta/cambia/borra en las cuatro
tablas (1–3) · manager y contador no escriben (4) · TRUNCATE rechazado (5) · owner escribe y el trigger de stock suma (6) ·
TRUNCATE de anon y en `supplier_item_map`/`ingredient_prices` rechazado, y ninguno queda en las 4 (5c–5g) ·
owner, manager y contador leen las cuatro (7) · cajero lee `inventory_movements` y no las otras (8b, 8c, 8f); salonero no lee (8) ·
`complete_inventory_review` como manager y `delete_movement_cascade` como cajero con clave de gerencia siguen andando (9) ·
guarda frena sobre la 232 ya aplicada y sobre una policy con el mismo nombre y otra definición (90, 94) · vuelta atrás deja el
md5 de prod, devuelve a anon y authenticated **exactamente** los permisos de tabla de antes (foto tomada antes de la 232, los
7 privilegios × 4 tablas) y el cajero vuelve a insertar; la 232 se reaplica encima (91–93b).

`--mutar todas` → **17/17 muerden**: `revertir` (la migración no cambia nada: caen 25) · `cajero_escribe_mov` (1a–1c) ·
`manager_escribe_mov` (4a) · `cajero_escribe_ing` (2a–2c, 4b, 8b) · `cajero_escribe_sim` (3a, 8c) · `cajero_escribe_ip` (3b) ·
`owner_sin_escritura` (6a, 6b) · `cajero_sin_lectura_mov` (8a) · `lectura_abierta_mov` (8d) · `lectura_abierta_ing` (8b, 8e) ·
`contador_sin_lectura` (7b) · `truncate_queda` (5a–5g) · `truncate_solo_authenticated` (5c, 5f, 5g) · `truncate_sin_ip`
(5e, 5f, 5g) · `ip_leer_cajero` (8f) · `sin_guarda` (90, 94) · `rollback_sin_truncate_anon` (sobre la vuelta atrás: 92).

Estática en el gate: `supabase/libroViejoStock.test.ts` (ninguna migración ≥ 232 reabre escritura a un no-owner —`create`
o `alter policy`, incluidos `using (true)` y `get_my_role() is not null`— ni devuelve TRUNCATE o escritura, tampoco con
`grant all on all tables in schema public`; I5), con un fixture rojo por patrón. Mutaciones sobre la 232: abrir
`inv_mov_escribir_232` al cajero, sumar `alter policy … using (true)`, `… is not null` o `grant all on all tables in schema
public` → cae 1 cada una.

P2 no aplica: no hay función nueva ni consulta que recorra historial (las policies nuevas cuestan lo mismo que las viejas:
`get_my_role()` por fila, como hoy en `sim_*`/`ip_*`).

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta)

```sql
select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies
 where schemaname = 'public' and tablename in ('ingredients','inventory_movements','supplier_item_map','ingredient_prices')
 order by 1, 2;
select c.relname, has_table_privilege('authenticated', c.oid, 'TRUNCATE') trunc_auth, has_table_privilege('anon', c.oid, 'TRUNCATE') trunc_anon,
       (select count(*) from public.inventory_movements) movs, (select count(*) from public.ingredients) ings
  from pg_class c where c.relnamespace = 'public'::regnamespace
   and c.relname in ('ingredients','inventory_movements','supplier_item_map','ingredient_prices') order by 1;
select md5(prosrc) from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('delete_movement_cascade','complete_inventory_review','update_ingredient_stock') order by proname;
```
Esperado después: las 8 policies `*_232` · TRUNCATE falso en las cuatro · 74 movimientos y 47 ingredientes (sin cambio) ·
md5 de funciones iguales a antes (`980a252e…`, `643cdcf6…`, `c688d266…`, leídos el 5-dic). Funcional: el cajero abre la
Bandeja y la lista «📦 Inventario pendiente» muestra lo mismo que antes del merge.

## 6. Criterios de parada

- La guarda frena (policies vivas ≠ md5 del 5-dic): no se fuerza; se vuelve a leer prod y se rehace el paquete.
- Branching en rojo o ledger sin la fila `232` exacta: se para y se avisa.
- Después del merge la Bandeja del cajero cambia su lista: vuelta atrás (§7).

## 7. Vuelta atrás

`scripts/sql/232_rollback.sql` (una transacción; guarda: tienen que estar las 8 policies de la 232): recrea las 8 policies de
prod con su definición exacta, devuelve TRUNCATE a anon y authenticated y verifica el md5 `9f27d04e…`. Probado en la batería
(91–93). La fila del ledger y el `.sql` se quedan (regla 10); si hay que volver de forma estable, una migración nueva.

## 8. Prompt para la sesión de CC del dueño (staging; Management API, ref fijo)

```
TURNO DE STAGING (solo lectura salvo la batería, que termina en ERROR/ROLLBACK). Repo CachoSatori/satori-app, rama
claude/pr13-cerrar-libro-viejo en el SHA <cabeza>. Ref FIJO de staging hwiatgicyyqyezqwldia (nunca yiczgdti…).
1. Leé en staging (solo SELECT): las policies de ingredients, inventory_movements, supplier_item_map e ingredient_prices
   (pg_policies) y su md5 con el cálculo de PASE-232 §2. Si no es 9f27d04e…, anotá la diferencia (staging no es espejo
   de prod) y NO cambies staging: la batería frena en la guarda y eso se reporta como «staging distinto», no como falla.
2. python3 scripts/sql/232_pruebas.py --staging            → esperado 44/44.
3. python3 scripts/sql/232_pruebas.py --staging --mutar todas → esperado 13/13 «✓».
4. Reporte: md5 de staging, resultado de 2 y 3 tal cual, y que el ledger de staging no cambió (select max(version)).
Nada de escritura fuera de la batería; ningún secreto en la salida.
```

## 9. Decisiones abiertas

- **DECISIÓN DEL DUEÑO (D-328-1):** la lista «📦 Inventario pendiente» de la Bandeja del cajero es un resto del modelo viejo
  (dice «se procesa en Inventario → Revisión», pantalla en pausa). Opciones: (a, recomendada) sacarla en un PR chico de
  pantalla y, en ese mismo PR, quitar la lectura del cajero de `inventory_movements` (migración aparte) · (b) dejarla hasta el
  PR 20 (borrar lo viejo) · otro.
- Decidido en este PR siguiendo C-6: el manager también pierde la escritura (las pantallas que la usaban están en pausa y
  solo el owner las ve).

## 10. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-05 | agente constructor | lecturas de §3 en prod (solo SELECT), batería local 44/44 y 13/13 mutaciones; PR en borrador |
| 2026-12-05 | agente constructor | ronda 2 (menores del verificador): FK de prod leídas (solo SELECT), batería 50/50, 17/17 mutaciones, estática ampliada |
| | dueño | firma sobre el SHA |
