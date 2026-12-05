# Pase a PROD de la mig 224 `inv_producto_reasignar` (desactivar y pasar a otro artículo, hallazgo 291) — EN PROD (4-dic)

Formato de `PASE-222`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Origen: hallazgo 291, dependencia de la pieza 4 de
[SPEC-contenido-por-unidad](../specs/SPEC-contenido-por-unidad.md) §6 (en la rama `claude/mig219-contenido`). Rama
`claude/291-reasignar-articulos`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat
sobre el SHA de cabeza del PR, Gate verde, batería + mutaciones + P2 en staging por la sesión de CC del dueño —regla 14, §8—,
verificador independiente —esquema, plata y permisos—).

**Numeración:** la 222 (#451) está en prod desde el 3-dic 22:43 y la 223 está reservada para el cruce «exacta» (cola #39):
**224**. Branching rechaza una versión menor que la última aplicada: si la 223 entra después de la 224, se renumera ella (o
esta) en su propio PR, como dice ESTADO («Numeración», regla 3). **La 224 necesita la 222** (guarda).

**Ronda 3 (4-dic, decisiones del dueño):** D-291-3 = (a) · **D-291-4 / hallazgo 322** dentro de la 224 (contenido) ·
**hallazgo 323** (carrera con `inv_linea_resolver`) · **hallazgo 324** (banda ×3 al aplicar) · **límite S4: guarda dentro de
la 224** (trigger, decisión del dueño, 4-dic). D-291-1/2/5/6 como recomendó el PR.

## 1. Qué pasa y qué no

**Pasa:**
- `inv_producto_reasignacion` (bitácora): origen, destino, si el origen estaba activo, reglas viejas → nuevas (mismo orden),
  la foto del estado de las compras de FE del origen (`id`, `estado`, `motivo_estado`, `estado_por`, `estado_en`), resultado,
  nota, quién, rol, cuándo; `vigente` + `deshecho_por/en` + `nota_baja`. Solo inserta (trigger: no se borra, no se vacía, y lo
  único que cambia es «deshecha», una vez). Índice único: un origen con UNA reasignación vigente a la vez. RLS de lectura como
  `inv_productos` (owner y contador; manager su local). Sin grant de escritura.
- `inv_producto_reasignar(origen, destino, aplicar, nota, confirmar_contenido)` (owner y contador): con `aplicar = false`
  solo dice qué pasaría (reglas, compras, fotos que quedan, las dos referencias de costo, si se alejan ×3, y
  `contenido_origen` / `contenido_destino` / `contenido_distinto`). Con `true`: **candados en el orden del resolver** (323):
  `inv-regla:<local>|<proveedor>|<llave>` de cada regla vigente del origen (ordenadas) → `FOR UPDATE` de los dos artículos (por
  id) → `inv-sync:` del local; relee las reglas vigentes bajo candado (si apareció una con una llave que no se trabó: **40001**
  «probá de nuevo», sin tocar nada). **Contenido (322, D-291-4):** si los DOS tienen `contenido_base` y es distinto (o la
  `unidad_base` es distinta), **frena (22023)** salvo `confirmar_contenido = true` con nota de 3 a 500; queda
  `contenido_confirmado = true` y la nota en la bitácora (CHECK: confirmado ⇒ nota ≥ 3). Si a alguno le falta, nada cambia.
  **Banda ×3 (324):** se recalcula bajo candado y va en el resultado y en `resultado` de la bitácora (`referencia_origen`,
  `referencia_destino`, `lejos_x3`, y los contenidos). Después, como antes: cada regla vigente del origen → `vigente = false`
  (con `and vigente`; si no era 1 fila, 40001) y una copia igual (proveedor, llave, código, CABYS, detalle, unidad,
  **factor**) hacia el destino; origen → inactivo; `inv_compras_sincronizar(local)`; fila en la bitácora.
- `_inv_reasignar_contenido(inv_productos)` (auxiliar, sin grant): `{unidad_base, contenido_base}` o null.
- **Guarda S4 (trigger nuevo en `inv_linea_producto`, `_inv_regla_a_activo`):** una regla **vigente** que **nace** (insert)
  o que **pasa a otro artículo** (update de `producto_id`) no puede apuntar a un artículo inactivo. Toma `FOR SHARE` de la fila
  del artículo (espera el `FOR UPDATE` de reasignar y lee cómo quedó) y, si está inactivo, levanta **el mismo error del
  resolver** («Elegí un producto activo de este local», 22023).
  - **Cómo se maneja hoy un error ahí (208/218/222, leído en el código):** las reglas las inserta SOLO `inv_linea_resolver`
    (acción de una persona en «Por factura», «Cambiar» o «Productos») y esta 224. La ingesta (`inv_compras_sincronizar`, la
    cola, `inv_costos`) solo las LEE: un error en el insert nunca corta una factura. Si el resolver choca, su transacción vuelve
    atrás entera (también el reemplazo de la regla anterior) y la línea sigue sin regla en la cola, «para revisar»: lo mismo
    que pasa hoy cuando el artículo elegido está inactivo (el resolver ya lo frena con ese texto). No hizo falta otro
    mecanismo.
  - **No mira la vuelta a vigente de una regla vieja** (update de `vigente`): los deshacer de la 217 (en prod: reviven las
    reglas ANTES de reactivar los artículos) y de esta 224 (un origen que ya estaba inactivo) la usan; frenarla rompería el
    deshacer de la 217. La mutación `trigger_frena_revivir` lo demuestra (caen 25 casos). Tampoco mira las reglas no vigentes
    (historia) ni el «Desactivar» suelto del catálogo (D-291-5: deja sus reglas como están).
  - No cambia `inv_linea_resolver` ni ninguna función existente (guardas md5 intactas).
- `inv_producto_reasignacion_deshacer(id, nota)` (owner y contador; nota de 3 a 500): reglas nuevas → no vigentes; sus compras
  → «reemplazado · reasignacion_deshecha»; reglas viejas → vigentes otra vez (**las mismas filas**, como el pase de la 217);
  compras del origen → el estado de la foto (mismas filas, también lo confirmado a mano); origen → activo si lo estaba;
  sincronizar (lo que llegó entre medio). **Fail closed:** si alguna regla nueva ya no está vigente, no toca nada (22023).
  **Mismos candados que reasignar** (llaves de las reglas viejas y nuevas → filas de los dos artículos → `inv-sync:`).

**Cómo se mueven las compras:** por el mecanismo de siempre. `inv_compras_sincronizar` ve la regla nueva y deja las compras
viejas «reemplazado · regla_nueva» e inserta las del destino (idem por línea + regla). **Ninguna fila de `inv_movimientos`
se edita fuera de su estado ni se borra** (lo cuida además `_inv_movimientos_solo_estado`). Es lo mismo que pasa hoy al
corregir UNA asociación con «Cambiar» (D-291-3).

**No pasa:** `inv_linea_resolver`, `inv_compras_sincronizar`, `_inv_costo_referencia` (guarda ×3), `inv_producto_activo`,
`inv_costos`, `inv_cola`, `inv_foto_confirmar`, `inv_foto_lineas` (las compras de foto quedan en el origen; prod: 0),
`fe_*`, Caja, pagos, P&L, Edge y sagrados. **No cambia ninguna función existente.** Recetas: el recetario no apunta al
catálogo de compras (ninguna FK a `inv_productos` fuera de la 208): nada que pasar.

**Lo que ve el personal:** owner y contador, en Inventario → «🧮 Líneas y costos» → «Productos» → ficha de un artículo activo:
«Pasar a otro artículo y desactivar…» y, en las dos fichas, «Pasado a otro artículo» con «Deshacer». Manager: el historial
sin botones. Resto: nada (guía `docs/sop-app/INVENTARIO.md`).

## 2. Huellas (SHA de la rama: la cabeza del PR al firmar)
- `sha256` `supabase/migrations/224_inv_producto_reasignar.sql` = `093047b15f92e6e7c329460fca2bccbc669ad94dbb67fc990e47b7a6acb84e00`
  (md5 del archivo `b280a97c7ad85b61c6624d87adfd215b`)
- `sha256` `scripts/sql/224_rollback.sql` = `ecf7cdcb1bb33ca06499564c87f2946d1050bd56c817b430365bb00be7b83e29`
- md5 sin espacios de los cuerpos nuevos: `inv_producto_reasignar` `c7451ede…` · `inv_producto_reasignacion_deshacer` `704350930f07…` ·
  `_inv_regla_a_activo` `…e524bd312f127ffb5eedd6c3` (últimos 24 caracteres)
  (`--medir` los devuelve en `md5_224`: así se ve que lo medido es este archivo).
- Guarda R13: md5 sin espacios de `inv_compras_sincronizar` viva = `529f1a3083fe8b1e85f24e8eb576bb4b` (la de la 218) ·
  `inv_linea_resolver` = `1f4730478c63670d7fa1d198bd76d255` (208: la llave de su candado es la que se replica) · columnas
  `unidad_base` y `contenido_base` (222). Staging 4-dic (solo lectura): ledger 222, los dos md5 iguales, columnas presentes.
- Sagrados sin cambios: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en PROD (3-dic ~19:40 CR; ref `yiczgdti…`; solo SELECT, solo conteos)

| Qué | Valor |
|---|---|
| Ledger | **221** |
| md5 `inv_compras_sincronizar` / `inv_producto_activo` / `inv_linea_resolver` / `_fe_rol_compras` | `529f1a30…` / `df6c9848…` / `1f473047…` / `88a1994e…` (= base local con `HASTA=221`) |
| Artículos | 407 (269 activos) · con costo a mano: 0 |
| Reglas a artículo vigentes | 296 · máximo por artículo: 6 · **reglas vigentes que apuntan a un artículo inactivo: 0** |
| Compras | 4 789 · líneas de FE 5 877 · compras de foto que cuentan: 0 · líneas de foto a artículo: 0 |
| Objetos de la 224 | no existen |

## 4. Pruebas (local, Postgres 16, base `HASTA=222` + preludios 207/211; ROLLBACK)
- **Ronda 3 (4-dic, cabeza al final del PR):** batería **88/88** · mutaciones **36/36 muerden** · carrera con sesiones reales
  **4/4** (S1–S4) y **5/5** mutaciones · P2 abajo. **Guarda S4 (14a–14f):** regla vigente nueva hacia un inactivo frena con
  el error del resolver · regla histórica (no vigente) hacia un inactivo se permite · volver a vigente una regla vieja de un
  inactivo se permite · pasar una regla vigente a un inactivo (update de `producto_id`) frena · el resolver hacia un inactivo
  dice lo de siempre · lo normal nace igual. El escenario ahora desactiva D DESPUÉS de crear su regla (antes la insertaba
  vigente a un inactivo). Mutaciones nuevas: `sin_trigger_ins` (14a), `sin_trigger_upd` (14d), `trigger_frena_historia`
  (14b, 14c), `trigger_frena_revivir` (25, entre ellos 9d y 7a–7i: rompe los deshacer). Casos nuevos: **11a–11m** contenido (mismo contenido pasa; distinto frena y no toca
  nada; confirmado sin nota o con nota < 3 frena; confirmado con nota pasa y queda anotado con quién, nota y los dos
  contenidos; otra base (ml contra g) frena; destino u origen sin contenido pasa; **deshacer exacto** en cada camino contra
  una foto de compras, reglas y artículos) · **12a–12e** banda ×3 al aplicar directo (sin vista): devuelve `lejos_x3` y las
  dos referencias, lo guarda en la bitácora, la compra que pasó queda «a confirmar» y el resultado la cuenta; deshacer exacto
  · **13a** el candado `inv-regla:` de la llave del origen queda tomado (pg_locks) · **96** guarda md5 del resolver · **97**
  guarda de la 222. Mutaciones nuevas: `contenido_sin_freno` (caen 8), `contenido_sin_nota` (11f), `contenido_ignora_base`
  (11i), `contenido_falta_uno_frena` (4), `contenido_no_anota` (11g), `x3_solo_vista` (12a), `sin_lock_reglas` (13a),
  `sin_guarda_resolver` (96), `sin_guarda_222` (97).
- **Carrera (323)** `scripts/sql/224_carrera.py <plantilla>` (solo local: tres sesiones a la vez y datos confirmados en una
  base copia que se tira; la Management API no da eso). T3 retiene `inv-sync:` para forzar el orden. **S1** reasignar A → B y
  un resolver que cambia una regla de A (→ B × 6): terminan los dos, A sin reglas e inactivo, la regla queda × 6 (el resolver
  va después) · **S2** deshacer y un resolver sobre una regla pasada: terminan los dos, deshacer exacto y el resolver encima ·
  **S3** un resolver crea una regla NUEVA del origen antes del candado: reasignar frena con 40001 y no toca nada. Mutaciones:
  sin los candados de reasignar → **deadlock** en S1 · sin los del deshacer → **deadlock** en S2 · sin la relectura → S3 pasa
  igual. **S4 (cerrado con el trigger):** el resolver ya eligió el ORIGEN y pasó su chequeo de «activo» antes de que
  reasignar confirme → el trigger espera el `FOR UPDATE`, ve el origen inactivo y el resolver frena con su error de siempre;
  el origen queda inactivo y sin reglas vigentes. Mutaciones: **sin el trigger → S4 se reproduce** (regla vigente en el
  inactivo) · **sin el `FOR UPDATE` de reasignar → S4 cae** (deadlock entre el `FOR SHARE` del trigger y la desactivación):
  es la prueba que muerde del `FOR UPDATE`.
- **P2 ronda 3** (`--medir --local`, misma semilla ×3: 3 600 FE, 16 140 líneas, 631 reglas, 16 140 compras; origen con 6
  reglas y 518 compras), 5 corridas de 5 rondas: en caliente, medianas **reasignar 1 092–1 374 ms** vs `resolver_regla`
  1 062–1 320 ms (**×1,03–1,04**), **deshacer 915–1 243 ms** (×0,86–0,94), vista 17–18 ms. Dos corridas en frío (la primera
  después de arrancar la base, y una con el Gate corriendo al lado) dieron reasignar ×2,6–2,7 de `resolver_regla`
  (3,8–5,7 s, bajo la meta de 8 s pero sobre la de ×2). **Con el trigger:** en caliente reasignar 992 ms vs `resolver_regla`
  999 ms (×0,99), deshacer ×1,03; la primera corrida después de una pausa volvió a dar ×2,6 (3,4 s). Patrón: la primera
  corrida en frío; hay que mirarlo en staging. **Falta confirmarlo en staging** (§8). Staging tiene 2 artículos y 2
  líneas (4-dic): sin el volumen, la medición siembra ×3 dentro de la transacción (R45).
- **Staging ronda 3: NO corrido** por esta sesión: la Management API está bloqueada por el proxy y el conector de Supabase
  canceló la llamada (pide confirmación de un humano para un script con `create`/`drop`). Prompt en §8.
- **Ronda 1–2 (histórico):**
- **Batería** `python3 scripts/sql/224_pruebas.py --psql … --local`: **60/60**. Escenario: A (duplicado, 2 reglas, una con
  factor 12, una compra ×10 confirmada a mano) → B. Cubre: vista sin efectos · permisos (owner y contador sí; manager de su
  local, manager de otro local, cajero y anon no; insert directo a la bitácora no) · validaciones (mismo artículo, otro
  local, destino inactivo, otra unidad, falta «aplicar») · aplicar (reglas iguales hacia B, A inactivo, A sin compras que
  cuenten, B con la misma cantidad y monto que A + B antes, compras viejas «reemplazado · regla_nueva», ninguna columna fuera
  del estado cambió, bitácora con la confirmación a mano, segunda vez frena, sincronizar de nuevo no cambia nada) · RLS ·
  factura que llega entre medio · **deshacer EXACTO** (mismas reglas vigentes, mismo estado/motivo/quién/cuándo en cada compra
  que existía, artículos como antes, la factura nueva cuenta una vez en A, sincronizar después no cambia nada) · fail closed
  (una regla pasada se corrige con `inv_linea_resolver` → deshacer frena y no toca nada) · sin reglas · origen ya inactivo ·
  bitácora inmutable y grants · guarda (dos veces; md5), vuelta atrás (sin exportar frena; exportada borra todo y las reglas
  quedan en el destino; dos veces frena) y reaplicar.
- **Mutaciones: 23/23 muerden** (`--mutar todas`; `--lista` dice qué casos caen con cada una).
- **P2** (`--medir --local`, semilla ×3 de prod: 3 600 FE, 16 140 líneas, 631 reglas, 16 140 compras; el origen con 6 reglas y
  518 compras): mediana **vista 11 ms** (meta < 500) · **reasignar 721 ms** (meta < 8 s y ≤ ×2 de corregir UNA regla con
  `inv_linea_resolver` sobre los mismos datos, 747 ms: **×0,97**) · **deshacer 656 ms** (×0,88) · sincronizar sin nada 582 ms.
  Las dos funciones cuestan lo que un «Cambiar» de hoy: el grueso es el sincronizador del local.
- **Staging (regla 14): hecho** por la sesión de CC del dueño, 3-dic 20:47–20:49 CR, cabeza `f35f64c0`, ledger 221 antes y
  después (sin fila 224): batería 60/60 · mutaciones 23/23 muerden · P2 con semilla 3 600 FE / 16 140 líneas: medianas vista
  17,4 ms, reasignar 2 403,9 ms (×0,97 de `resolver_regla`), deshacer 2 281,5 ms (×0,92). El modo `--staging-medir` no
  leía el JSON porque Postgres reordena las claves (buscaba `{"semilla"` al principio): arreglado con `json_del_error`; las
  metas se evaluaron con `contra_metas` sobre la respuesta de esa corrida, sin otra llamada.
- **NO PROBADO:** la pantalla en un teléfono real y por rol con usuarios reales.

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta)
```sql
begin read only;
select jsonb_build_object(
  'ledger', (select max(version) from supabase_migrations.schema_migrations),
  'md5_sync', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure),
  'reglas_vigentes', (select count(*) from public.inv_linea_producto where vigente),
  'reglas_md5', (select md5(string_agg(id || '|' || producto_id || '|' || factor, ',' order by id)) from public.inv_linea_producto where vigente),
  'activos', (select count(*) from public.inv_productos where activo),
  'movimientos', (select count(*) from public.inv_movimientos),
  'mov_estado_md5', (select md5(string_agg(id || estado, ',' order by id)) from public.inv_movimientos),
  'objetos_224', (select count(*) from pg_proc where proname in ('inv_producto_reasignar', 'inv_producto_reasignacion_deshacer'))
                 + (case when to_regclass('public.inv_producto_reasignacion') is null then 0 else 1 end))::text;
rollback;
```
- **Antes:** ledger 221 (o el último), `md5_sync` `529f1a30…`, `objetos_224` 0; anotar el resto.
- **Después:** ledger con **una fila 224** `inv_producto_reasignar` · `objetos_224` 3 · **todo lo demás igual** (la migración no
  toca datos; si entró una FE entre las dos lecturas, `movimientos` puede subir: se repite el antes inmediatamente) · y:
```sql
begin read only;
select jsonb_build_object(
  'bitacora', (select count(*) from public.inv_producto_reasignacion),                                    -- 0
  'anon_ejecuta', (select count(*) from pg_proc where proname in ('inv_producto_reasignar', 'inv_producto_reasignacion_deshacer')
                   and has_function_privilege('anon', oid, 'EXECUTE')),                                     -- 0
  'auth_escribe', has_table_privilege('authenticated', 'public.inv_producto_reasignacion', 'INSERT'),       -- false
  'politicas', (select count(*) from pg_policies where tablename = 'inv_producto_reasignacion'),            -- 1
  'triggers', (select count(*) from pg_trigger where tgrelid = 'public.inv_producto_reasignacion'::regclass and not tgisinternal),  -- 2
  'trigger_reglas', (select count(*) from pg_trigger where tgrelid = 'public.inv_linea_producto'::regclass and tgname like 'trg_inv_regla_a_activo%'),  -- 2
  'reglas_vigentes_a_inactivos', (select count(*) from public.inv_linea_producto r join public.inv_productos p on p.id = r.producto_id
                                  where r.vigente and not p.activo))::text;  -- 0 (igual que antes)
rollback;
```
- Check «Supabase Preview» en success. La app: «Líneas y costos» → «Productos» → abrir un artículo carga igual.

## 6. Criterios de parada
Cualquier diferencia en §5 · Branching falla · la migración aborta por una guarda (no tocó nada: se investiga, no se fuerza) ·
«Productos» no carga.

## 7. Vuelta atrás
`scripts/sql/224_rollback.sql` (una transacción) **y en el mismo momento** un PR que saca el `.sql` de `main` (si la 224 ya está
en el ledger, el `.sql` no se borra: regla 10; se corrige con migración nueva). **No deshace las reasignaciones hechas:** las
reglas pasadas siguen en el destino (son reglas comunes de la 208). Para devolver alguna, antes:
`inv_producto_reasignacion_deshacer(id, nota)`. Si la bitácora tiene filas, se exporta primero (fuera del repo):
```sql
begin read only;
select coalesce(jsonb_agg(r order by r.en), '[]'::jsonb)::text from public.inv_producto_reasignacion r;
rollback;
-- guardar el resultado fuera del repo; en la sesión de la vuelta atrás: set satori.rollback_224_exportado = 'si';
```

## 8. Prompt para la sesión de CC del dueño (staging; Management API, ref fijo)
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/291-reasignar-articulos, cabeza <SHA del PR>.
Objetivo: batería (88 casos), 36 mutaciones y P2 de la mig 224 (ronda 3) en STAGING, sin dejar nada: cada corrida termina en
un ERROR a propósito con el resultado en JSON (la transacción nunca llega a commit). De a UNA llamada por vez.
0. Leé el ref en pantalla. Solo lectura: select max(version) from supabase_migrations.schema_migrations;  → 222 o más
   select to_regclass('public.inv_producto_reasignacion');  → null
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.inv_compras_sincronizar(text)'::regprocedure;  → 529f1a30…
   (ídem inv_linea_resolver(text,text,text,text,text,text,text,uuid,numeric,text) → 1f473047…)
1. En el clon de la rama, con SUPABASE_ACCESS_TOKEN de la sesión (no lo muestres):
   python3 scripts/sql/224_pruebas.py --staging                 → {"ok": 88, "total": 88, "fallan": []}
   python3 scripts/sql/224_pruebas.py --staging --mutar todas   → 36 líneas «✓», ninguna «✗»
   python3 scripts/sql/224_pruebas.py --staging-medir           → 3 líneas «✓» (vista < 500 ms; reasignar y deshacer < 8 s y ≤ ×2 de resolver_regla);
                                                                  md5_224 = reasignar c7451ede… · deshacer 704350930f07… · trigger …e524bd312f127ffb5eedd6c3
   md5 del .sql en el clon: b280a97c7ad85b61c6624d87adfd215b
   Si reasignar da > ×2, corré --staging-medir UNA vez más y traé las dos salidas (en local la primera en frío dio ×2,6).
   La carrera (224_carrera.py) es solo local: no la corras en staging.
2. Repetí el 0 (to_regclass → null) y: select count(*) from auth.users where id::text like '00000000-0000-4000-8224-%';  → 0
Guardrails: no apliques la 224 en staging ni toques prod. Si algo pide confirmar un drop/delete/truncate, NO reescribas el SQL
para esquivarlo (regla 14): pará y avisá. Si sale «✗» o fallan casos, no reintentes: traé la salida tal cual.
Entrega: las tres salidas, hora CR y SHA.
```

## 9. Decisiones abiertas (D-291-x; la recomendación entre paréntesis)
Ver la descripción del PR (D-291-1 a D-291-6).

**D-291-4 (hallazgo 322) — decidido por el dueño el 4-dic:** dentro de la 224, frenar con contenido distinto salvo
confirmación con nota (§1). Hecho en la ronda 3.

**Límite S4 del hallazgo 323 — decidido por el dueño el 4-dic:** guarda dentro de la 224 (trigger, §1). Hecho en la ronda 3.

## 10. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-04 | Dueño | Firma por chat sobre la cabeza del PR #453 (`a8df7dec`), con el verificador independiente listo |
| 2026-12-04 08:57 | Sesión coordinadora | Merge de #453 (`77d4c3b0`); Branching aplica la 224 en prod |
| 2026-12-04 | Sesión coordinadora | Humo de §5 en prod, la MISMA consulta antes y después: idéntico (ledger con la fila 224, `objetos_224` 3, bitácora 0, anon 0, todo lo demás igual) |
| 2026-12-04 10:26 | Sesión de CC del dueño | Staging al día: 224 aplicada (ledger staging 224 = prod) |
| 2026-12-04 10:47 | Sesión coordinadora | Entra #455 (pieza 4 «Completar contenido», `556dfc36`), sin migración, sobre la 224 |

**Pruebas que respaldaron la firma:** batería 88/88 · mutaciones 36/36 · carrera 4/4 · P2 reasignar ×0,98 de `resolver_regla`.

## 11. Menores que quedaron (al backlog, ítem 51 de PROMPT-CONTINUACION)
1. Caso por API cruzado con el deshacer de la 217: deja una regla vigente en un artículo inactivo (frenar origen inactivo sin reglas).
2. Posible deadlock 217 vs 224 por el orden de los candados.
3. Prueba que muerda «el manager no ve la vista previa».
