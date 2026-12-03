# Pase a PROD de la mig 216 `fe_cruce_reglas_exacta` (reglas del cruce, pieza 3) — EN ESPERA DE FIRMA

Formato de `PASE-214`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron). Spec:
[SPEC-bandeja-compras-ia](../specs/SPEC-bandeja-compras-ia.md) §1.4, §3.1, §3.2, §3.3, §6 fila 3, §7, D2 y D12 (firma de
diseño del dueño, 2-dic). Numeración: 216 (esta) · 217 reservada (pieza 4, en paralelo) · 213 reservada (PR 2 de la 211).
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate
verde, batería y P2 en staging por la sesión de CC del dueño —regla 14—, verificador independiente —esquema—). Rama:
`claude/compras-p3-reglas-cruce`.

## 1. Qué pasa y qué no

**Pasa:** se reemplaza SOLO `fe_conciliacion(text, integer)` (cuerpo de la 212 + cambios marcados «216»), con guarda md5 sobre
el cuerpo vivo (`39d116d5…`, leído en PROD el 2-dic en solo lectura con ledger 215, igual al del repo), y se suma UNA columna:
`fe_ajustes.cruce_exacta_auto boolean not null default false` (el interruptor de D2, **apagado**).
- **§3.1 «exacta» (D12 a):** candidata de la regla 2 con diferencia ≤ ₡1 (≤ 0,01 en otra moneda) y foto a 3 días o menos.
  Pareja **inequívoca** = la única exacta de la factura y la foto es exacta solo de esa factura. Con el interruptor apagado
  queda `exacta_por_confirmar` (método `exacta`, con su foto): se confirma con **un toque** («Es esta recepción»,
  `fe_cruce_resolver`, sin cambios). Prendido: `conciliada`, método `exacta`. La rival que se queda sin candidatas vuelve a
  «en espera» / «FE sin recepción», sin aviso. Competencia real (dos exactas de un lado, o ninguna) sigue «para revisar».
- **§3.2 refacturación con evidencia:** total idéntico (≤ ₡1) a ≤ 7 días **y** mismas líneas (llave de la 208 + cantidad), o
  que una factura referencie a la otra (`fe_referencias`, clave o consecutivo). Total «parecido» ya no alcanza.
- **§3.3 clave mal leída:** la clave de la foto que no es la de ninguna FE se ignora para el cruce (queda guardada,
  `clave_ignorada`); la foto vuelve a jugar (también contra FE históricas), pero **nunca se concilia sola** (ronda 2, D2):
  si calza exacta queda `exacta_por_confirmar`. Lo que la regla 2 ya cruzaba con fotos sin clave se calcula **primero** y no
  se toca. La exacta no sale si la otra es gemela de una refacturación o si hay «¿Reemplaza a…?».
- **Caja igual hasta el toque (ronda 2):** la foto de una exacta trae el mismo `estado` y `comprobante_id` que con la 212 y
  la factura en `exacta_de`.
  Clave a ≤ 6 posiciones de UNA factura abierta del mismo emisor → `clave_parecida` y esa foto va primera en sus candidatas.
- **P2:** `fe_num(total)` de cada foto escrito en línea (misma expresión; la función lleva `set search_path` y no se
  «inlinea», R39) y la búsqueda de la clave por subconsulta con hash.
- App: contrato TS (`exacta_por_confirmar`, `exacta`, `cruce_exacta_auto`, `clave_ignorada`, `clave_parecida`); «🔗 Cruce de
  compras» pone las exactas primero en «Para decidir»; Caja → Pendientes no cambia. Guías 6.2 e INVENTARIO actualizadas.

**No pasa:** ninguna escritura de datos, regla, movimiento, costo, Caja, pago, Bandeja, sagrado ni otra función (tampoco
`fe_cruce_resolver`, `inv_cola` ni `inv_compras_sincronizar`, que solo usa `conciliada` / `montos_distintos`). El auto-cruce
exacto **no se prende** en este pase.

## 2. Huellas (SHA de la rama: ver la cabeza del PR al firmar)
- md5 sin espacios del cuerpo de `fe_conciliacion`: vivo (212) `39d116d5b3cac91da3db442388fbde0c` → 216: el que exige
  `scripts/sql/216_rollback.sql` (lo cuida `src/shared/api/feCruce.contrato216.test.ts`).
- `git hash-object` de la migración y la vuelta atrás: en el cuerpo del PR. Sagrados sin cambios (tabla de ESTADO).

## 3. Pruebas (local, Postgres 16; ROLLBACK)
- Batería `scripts/sql/216_pruebas.py --local` (base `HASTA=215`): **39/39**; mutaciones **24/24** muerden (`--lista`).
- Batería de la **212** con la 216 encima (`--bateria212`, base `HASTA=211`): **102/102**.
- Batería de la **207** (casos 01–42, con 208…214 encima y el corte al pasado; `--bateria207`, base `HASTA=206`): **41/42
  con y sin la 216**; el caso 14 cae igual en los dos (efecto de la 212: la NC queda «por decidir»), no por la 216.
- **P2** (`--medir`, semilla de la 212 + fotos con clave mal leída, pares de total idéntico y referencias; 212 y 216
  alternadas en 6 rondas, mediana de 18; ronda 2): `conciliacion_local_120` 44,0 → 50,2 ms (×1,14) · `local_400` 46,4 → 51,5
  (×1,11) · `todos_120` 39,0 → 42,3 (×1,08) · manager 12,2 → 12,7 (×1,04) · `inv_cola` 478 → 480 (×1,00). Metas (`METAS`):
  < 2–3 s y ≤ ×1,2; el runner no juzga el × con un «antes» < 100 ms. **Staging: pendiente, la corre la sesión de CC del
  dueño** (prompt en el PR).

## 4. Lecturas previas en PROD (2-dic noche, solo lectura, `begin read only`, ref `yiczgdti…` leído antes, solo conteos)
- Ledger **215** · md5 vivo de `fe_conciliacion` = `39d116d5…` (= repo) · `fe_ajustes` sin la columna.
- `scripts/sql/216_comparar.py` (ronda 2; la viva contra el cuerpo 216 corrido como bloque anónimo, rol owner, interruptor
  apagado, 120 días): **«para revisar» 42 → 20** (refacturación 23 → 3 · recepciones posibles 4 → 2 · lectura de la FE 15
  → 15) · **`exacta_por_confirmar` 12** (2 salen de «para revisar», el caso del dueño entre ellas; 10 de «en espera», 9 de
  ellas fotos con clave ignorada) · 20 rivales «para revisar → en espera» · **conciliadas: 55 → 55, 0 cambian de pareja** ·
  los 238 comprobantes iguales fuera de estado/motivo/método/candidatas · recepciones: solo 36 «anterior al corte → con FE
  histórica» (ninguna con pago pendiente); 180 con clave ignorada, 4 con clave parecida · **Caja → Pendientes: 0 pagos
  pendientes cambian** de estado ni de factura unida.
- Las 3 refacturaciones que quedan tienen total idéntico y **las mismas líneas** (9 facturas así desde el corte).

**Meta de la spec «≤ 12»: no se llega con esta pieza sola.** Los 15 de «lectura de la FE» (11 fecha con formato desconocido +
4 emisor no cargado) no son reglas del cruce: salen con la relectura (mig 213, PR 2 de la 211) y la pieza 5c / 5b. Con eso, 20
− 15 = 5 (≤ 12). Decisión para el dueño (D-216a, abajo).

## 5. Humo antes y después
Antes (solo lectura, rol owner, 120 días): conteo de `para_revisar` por motivo (SQL del anexo de la spec) = 42 ± lo del día.
Después: los números de §4 ± lo del día; `cruce_exacta_auto` = false en la respuesta; ninguna conciliada de antes cambia de
pareja (re-correr `216_comparar.py` no sirve después: la viva ya es la 216; se compara contra la foto de §4). Ledger con 1 fila
`216` y su `name`; check «Supabase Preview» en success.

## 6. Criterios de parada
La guarda frena (md5 distinto o la columna ya existe) · una conciliada de antes cambia de pareja · Caja → Pendientes muestra
«revisar antes de pagar» donde antes no · el tiempo sube más que la meta. Se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás
`scripts/sql/216_rollback.sql` (una transacción; frena si el cuerpo vivo no es el de la 216 o falta la columna; deja el de la
212 letra por letra, borra el comentario y la columna) y, en el mismo momento, un PR que saca el `.sql` de la 216 de `main`
(si no, Branching la reaplica). Los toques ya dados quedan como decisiones a mano (`fe_cruces`) y siguen valiendo. La app
tolera la base vieja (sin `cruce_exacta_auto` = apagado; un estado desconocido se ve «Para revisar»).

## 8. Orden
1. Gate verde, batería y P2 en staging (sesión de CC del dueño), verificador independiente sobre el SHA.
2. Firma del dueño por chat sobre el SHA (con D-216a). 3. Merge en ventana (regla 3). 4. Humo de §5 y bitácora.

**D-216a · «para revisar ≤ 12»:** (a) firmar la pieza 3 con 42 → 20 (las 27 de reglas del cruce → 5) y medir el ≤ 12 cuando
entre la relectura (213) · (b) esperar a la 213 para pasar las dos juntas · (c) otro. **Recomendación: (a).**
**Prender el auto-cruce (D2 b):** no en este pase; a las 4 semanas sin ningún «Deshacer» sobre una exacta, con firma y por SQL.

## 9. Firma y bitácora
Firma: — (pendiente). Bitácora: —.
