# Pase a PROD de la mig 224 `inv_producto_reasignar` (desactivar y pasar a otro artículo, hallazgo 291) — SIN FIRMA

Formato de `PASE-222`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Origen: hallazgo 291, dependencia de la pieza 4 de
[SPEC-contenido-por-unidad](../specs/SPEC-contenido-por-unidad.md) §6 (en la rama `claude/mig219-contenido`). Rama
`claude/291-reasignar-articulos`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat
sobre el SHA de cabeza del PR, Gate verde, batería + mutaciones + P2 en staging por la sesión de CC del dueño —regla 14, §8—,
verificador independiente —esquema, plata y permisos—).

**Numeración:** 222 va en el PR #451 (sin mergear) y la 223 está reservada para el cruce «exacta» (cola #39): **224**.
Branching rechaza una versión menor que la última aplicada: si la 222 o la 223 entran después de la 224, se renumeran ellas
(o esta) en su propio PR, como dice ESTADO («Numeración», regla 3).

## 1. Qué pasa y qué no

**Pasa:**
- `inv_producto_reasignacion` (bitácora): origen, destino, si el origen estaba activo, reglas viejas → nuevas (mismo orden),
  la foto del estado de las compras de FE del origen (`id`, `estado`, `motivo_estado`, `estado_por`, `estado_en`), resultado,
  nota, quién, rol, cuándo; `vigente` + `deshecho_por/en` + `nota_baja`. Solo inserta (trigger: no se borra, no se vacía, y lo
  único que cambia es «deshecha», una vez). Índice único: un origen con UNA reasignación vigente a la vez. RLS de lectura como
  `inv_productos` (owner y contador; manager su local). Sin grant de escritura.
- `inv_producto_reasignar(origen, destino, aplicar, nota)` (owner y contador): con `aplicar = false` solo dice qué pasaría
  (reglas, compras, fotos que quedan, las dos referencias de costo y si se alejan ×3). Con `true`, en una transacción y con el
  candado del sincronizador del local: cada regla vigente del origen → `vigente = false` (como `inv_linea_resolver`) y una
  copia igual (proveedor, llave, código, CABYS, detalle, unidad, **factor**) hacia el destino; origen → inactivo;
  `inv_compras_sincronizar(local)`; fila en la bitácora.
- `inv_producto_reasignacion_deshacer(id, nota)` (owner y contador; nota de 3 a 500): reglas nuevas → no vigentes; sus compras
  → «reemplazado · reasignacion_deshecha»; reglas viejas → vigentes otra vez (**las mismas filas**, como el pase de la 217);
  compras del origen → el estado de la foto (mismas filas, también lo confirmado a mano); origen → activo si lo estaba;
  sincronizar (lo que llegó entre medio). **Fail closed:** si alguna regla nueva ya no está vigente, no toca nada (22023).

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
- `sha256` `supabase/migrations/224_inv_producto_reasignar.sql` = `8805c5971d66779ad4a676d9d0aa63e99726e3a1fca8a586a99b58615406e7b2`
- `sha256` `scripts/sql/224_rollback.sql` = `93357f85e9ad53d29a213593978ce5d61a45085aae3cd8ea84836cd7b61f68a6`
- Guarda R13: md5 sin espacios de `inv_compras_sincronizar` viva = `529f1a3083fe8b1e85f24e8eb576bb4b` (la de la 218).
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

## 4. Pruebas (local, Postgres 16, base `HASTA=221` + preludios 207/211; ROLLBACK)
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
  'triggers', (select count(*) from pg_trigger where tgrelid = 'public.inv_producto_reasignacion'::regclass and not tgisinternal))::text;  -- 2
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
Objetivo: batería (60 casos), 23 mutaciones y P2 de la mig 224 en STAGING, sin dejar nada: cada corrida termina en un ERROR a
propósito con el resultado en JSON (la transacción nunca llega a commit).
0. Leé el ref en pantalla. Solo lectura: select max(version) from supabase_migrations.schema_migrations;  → 218 o más
   select to_regclass('public.inv_producto_reasignacion');  → null
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.inv_compras_sincronizar(text)'::regprocedure;  → 529f1a30…
1. En el clon de la rama, con SUPABASE_ACCESS_TOKEN de la sesión (no lo muestres):
   python3 scripts/sql/224_pruebas.py --staging                 → {"ok": 60, "total": 60, "fallan": []}
   python3 scripts/sql/224_pruebas.py --staging --mutar todas   → 23 líneas «✓», ninguna «✗»
   python3 scripts/sql/224_pruebas.py --staging-medir           → 3 líneas «✓» (vista < 500 ms; reasignar y deshacer < 8 s y ≤ ×2 de resolver_regla)
2. Repetí el 0 (to_regclass → null) y: select count(*) from auth.users where id::text like '00000000-0000-4000-8224-%';  → 0
Guardrails: no apliques la 224 en staging ni toques prod. Si algo pide confirmar un drop/delete/truncate, NO reescribas el SQL
para esquivarlo (regla 14): pará y avisá. Si sale «✗» o fallan casos, no reintentes: traé la salida tal cual.
Entrega: las tres salidas, hora CR y SHA.
```

## 9. Decisiones abiertas (D-291-x; la recomendación entre paréntesis)
Ver la descripción del PR (D-291-1 a D-291-6).

**Junto a D-291-4 (hallazgo 3 del verificador, ronda 2):** cuando entre la 222, «misma unidad» deja pasar una botella de
750 ml a una botella de 1 L (las dos son `botella`): el factor copiado ya no sería el mismo producto y el costo por ml del
destino saldría corrido. **Propuesta:** una guarda por `contenido_base` (si los dos lo tienen y es distinto, se frena o se
pide confirmar) en una migración posterior a la 222. **Decisión del dueño.** La 224 no cambia.

## 10. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | — | (sin firma) |
