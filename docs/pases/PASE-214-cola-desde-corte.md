# Pase a PROD de la mig 214 `inv_cola_desde_corte` (cola de compras desde el corte) — EN PROD (2-dic, #429)

Formato de `PASE-212`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron). Spec:
[SPEC-bandeja-compras-ia](../specs/SPEC-bandeja-compras-ia.md) §1.1, §1.2, §6 fila 2 y D6 (PR #427; firma de diseño del dueño
2-dic). Corte FE: 2026-11-01 00:00 CR (firma del dueño, 30-nov). Numeración: 214 (esta) · 213 reservada (PR 2 de la 211).
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate
verde, batería y P2 en staging por la sesión de CC del dueño —regla 14—, verificador independiente —esquema—). Rama:
`claude/compras-p2-cola-corte`.

## 1. Qué pasa y qué no

**Pasa:** se reemplaza SOLO `inv_cola(text)` (cuerpo de la 212 + cambios marcados «214»), con guarda md5 sobre el cuerpo vivo
(`7500926e…`, leído en PROD el 2-dic en solo lectura, igual al del repo).
- `grupos` (lo que «Líneas y costos → Por factura» ofrece asociar) = solo líneas con fecha de emisión **desde el corte**
  (sin fecha legible, la de llegada).
- `historico` (nuevo, D6 a) = líneas sin asociar **anteriores** al corte, solo facturas, tiquetes y facturas de compra, sin
  `antecedentes`, la más reciente primero. Una llave con líneas a los dos lados aparece en las dos listas (igual que el anexo).
- Pantalla: «Por factura» lista solo facturas **emitidas desde el corte** (sin fecha de emisión, llegadas desde el corte; el
  corte se lee por RPC `fe_corte_historico()`, ronda 2): en prod ~40 facturas en vez de ~150. Debajo, plegado, «Ver anteriores
  al corte (N artículo(s), M línea(s))», tabla de solo lectura. Guía de Inventario actualizada.

**No pasa:** ninguna tabla, regla, movimiento, costo, Caja, pago, Bandeja, sagrado ni otra función. Ningún dato cambia; solo
cómo se agrupa lo que se lee.

**Decisión para el dueño (D-214a, va con la firma):** las líneas de **notas de crédito y débito anteriores al corte** sin
asociar quedan fuera de las dos listas (hoy en prod: **3 llaves, 7 líneas**; las llaves que además tienen facturas siguen en
«historico» por esas facturas). Opciones: (a) fuera, como el SQL del anexo de la spec, que da 472 — una NC no entra al
promedio de costo (decisión de la 208) y no es pendiente · (b) sumarlas a «historico» (daría 475, no 472). **Recomendación:
(a).** Si el dueño elige (b), es un cambio de una línea en la 214 antes de aplicarla (cambia su md5).

## 2. Huellas (SHA de la rama: ver la cabeza del PR al firmar)
- md5 sin espacios del cuerpo de `inv_cola`: vivo (212) `7500926e6e3c99f26d02fa2c6e4a12dd` → 214 `ec799d226f1417c1a105f4235227fb07`.
- `git hash-object` de `supabase/migrations/214_inv_cola_desde_corte.sql` y `scripts/sql/214_rollback.sql`: en el cuerpo del PR.
- Sagrados sin cambios (tabla de ESTADO).

## 3. Pruebas
- Batería `scripts/sql/214_pruebas.py` (Postgres 16 local, 212 aplicada adentro, ROLLBACK): **26/26**; mutaciones **8/8**
  muerden (`--lista`). Contrato `src/shared/api/invCola.contrato214.test.ts` + pruebas de pantalla y de `armarFacturas`.
- **P2** (`--medir`, semilla 1200 FE / 5200 líneas / 461 reglas / 900 FE antes del corte; 212 y 214 alternadas en 6
  rondas, mediana de 18). Local (PG16), última corrida: `inv_cola` 470 → 461 ms (×0,98) · un local 456 → 454 ms (×1,00) ·
  manager 32,8 → 34,1 ms (×1,04, «≈»). Corridas previas ×0,91–×1,06; control A/A (212 contra sí misma) ×0,91–×1,02: **empate
  dentro del ruido**. **Staging: pendiente, la corre la sesión de CC del dueño** (prompt en el PR).
  Meta (`METAS`): después / antes ≤ ×1,00 en `inv_cola` (todos los locales, un local, manager); «≈» hasta ×1,05 (ruido).

## 4. Lecturas previas en PROD (2-dic, solo lectura, `begin read only`, ref `yiczgdti…` leído antes, solo conteos)
- Ledger 212 · `fe_corte_historico()` = 2026-11-01 06:00 UTC · md5 vivo de `inv_cola` = `7500926e…` (= repo).
- SQL del anexo: desde el corte **67 líneas / 62 grupos**; antes **788 / 472**.
- La lógica nueva (CTE del cuerpo 214, rol owner, sin escribir): `grupos` **62** (67 líneas) · `historico` **472** (788
  líneas) · 27 llaves en las dos · hoy `inv_cola.grupos` = 510 (348 KB) · quedan fuera 3 llaves (solo NC anteriores).
- Tiempo de hoy: `inv_cola(null)` con el rol owner ≈ **1,06 s** por llamada (3 llamadas, 3,18 s, `explain analyze`).

## 5. Humo antes y después
Antes (solo lectura, rol owner): `jsonb_array_length(inv_cola(null)->'grupos')` = 510 (± lo que entre en el día) y sin
`historico`. Después: `grupos` = lo del anexo desde el corte (62 ± lo nuevo), `historico` = lo del anexo antes del corte
(472 ± lo asociado), el resto de las claves igual (`(antes - 'grupos') = (después - 'grupos' - 'historico')`), tiempo ≤ el de
antes. Ledger con 1 fila `214` y su `name`; check «Supabase Preview» en success.

## 6. Criterios de parada
La guarda frena (md5 distinto) · los conteos no calzan con el anexo · el tiempo sube más que el ruido de la medición ·
cualquier otra clave de `inv_cola` cambia. Se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás
`scripts/sql/214_rollback.sql` (una transacción; frena si el cuerpo vivo no es el de la 214; deja el de la 212 letra por letra
y borra el comentario) y, en el mismo momento, un PR que saca el `.sql` de la 214 de `main` (si no, Branching la reaplica). La
pantalla nueva lee `historico` como lista vacía con la 212: sigue andando. No hay datos que devolver.

## 8. Orden
1. Gate verde, batería y P2 en staging (sesión de CC del dueño), verificador independiente sobre el SHA.
2. Firma del dueño por chat sobre el SHA. 3. Merge en ventana (regla 3). 4. Humo de §5 y bitácora.

## 9. Firma y bitácora
Firma: dueño, por chat (2-dic).

**Bitácora (2-dic, hora CR):**
- **Merge y humo en prod (14:20):** ledger 214 · grupos 62 (pendientes 510 → 62) · `historico` 471 · las claves de `inv_cola` iguales más `historico` · caja igual (sin cambios en caja ni pagos).
- **Staging:** aplicada el 2-dic 18:26 por la sesión de CC del dueño.
- **Lección de la batería:** el texto ordenado se compara con `collate "C"` (staging en_US dio 22/26).
