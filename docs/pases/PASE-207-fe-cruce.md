# Pase a PROD de la mig 207 `fe_cruce_bandeja` (compras F2: factura electrónica ↔ Bandeja ↔ pago) — EN ESPERA DE FIRMA

Formato de `PASE-089`. Spec: [SPEC-compras-stock-costos §5](../inventario/SPEC-compras-stock-costos.md) con §2, §12.1, §12.2 y
§12.3. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron). Responsables: ejecución = sesión
coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate verde).
Lo ve el personal de gerencia (owner, manager, contador): lleva **validación física** del dueño.

## 1. Qué pasa y qué no

**Antes:** las facturas electrónicas (F1) entran y se revisan en «📨 Facturas electrónicas», pero nadie las cruza con la
foto de la Bandeja ni con el pago. **Después:**

- Tablas nuevas (todas con RLS; leen owner y contador todo, el manager sus locales):
  `fe_emisor_proveedor` (cédula → proveedor de la Bandeja; escribe el owner) · `proveedor_compras_config` (por proveedor
  y local: «no emite FE», ventana, margen; F4 usará días de pedido y demora; escribe el owner) · `compras_avisos_local`
  (interruptor del aviso al manager; **arranca apagado**, §12.1; escribe el owner) · `fe_cruces` (decisiones a mano) ·
  `fe_clasificaciones` (otro local / otra empresa / personal / normal) · `fe_pago_grupos` («este pago cubre N facturas»).
  Las tres últimas no se escriben por la API: solo por sus funciones.
- Vista `fe_comprobantes_pl` (security_invoker): lo que contará para el P&L gerencial (sin «otra empresa» ni «personal»,
  sin rechazadas por Hacienda, con el local efectivo). Hoy no la lee ninguna pantalla: es para F3 / P&L-mín.
- Funciones (SECURITY DEFINER, `search_path` fijo, rol mirado adentro → 42501): `fe_conciliacion` (lectura) ·
  `fe_cruce_resolver` / `fe_cruce_deshacer` (owner, contador, manager de su local) · `fe_reclasificar` (owner y contador)
  · `fe_pago_grupo_confirmar` / `fe_pago_grupo_deshacer` (owner, contador, manager de su local). `anon`: nada.
- Pantallas: Inventario → **«🔗 Cruce de compras»** (owner, contador, manager) y en Caja → «Pendientes» una línea con el
  estado del cruce en cada pago + «Este pago cubre N facturas · Confirmar» (guías 6.2 Tarea 15 e INVENTARIO).
- **No toca:** `documents`, `cash_movements` ni ninguna tabla de Caja (la prueba de contrato y el caso 32 lo cuidan),
  las tablas y funciones de F1 (199/201/203: ningún `create or replace`), la Edge `fe-ingesta`, sagrados
  (`tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`, sin cambios).
  **Nada de plata se mueve ni se marca pagado:** el pago sigue siendo «✓ Pagado» de siempre.

**Desvío consciente del borrador §5.5:** el cruce **automático no se guarda**: `fe_conciliacion` lo calcula en cada lectura.
Así siempre está al día (un pago borrado, una foto nueva, una FE que llega) sin cron (regla 5 de §5.1 por construcción) y
no hay filas automáticas que se desactualicen. Se guarda solo lo que decide una persona (`fe_cruces`, con quién y cuándo),
y ninguna lectura lo pisa (regla 4). `fe_cruces.metodo` admite los tres valores del borrador; hoy solo se escribe `manual`.

**Detalles de diseño que el dueño debería conocer:**
- La «fecha de la recepción» es el día (CR) en que se cargó la foto. Ventana por defecto: la foto entre 15 días antes y
  30 después de la emisión. «Recibida, falta FE» dura los 15 días «antes» de la ventana; después, aviso.
- Una foto «nuevo» (sin pago todavía) no tiene local: cuenta como candidata para cualquier local y se lista solo sin
  filtro de local.
- Si un pago se borra con `delete_movement_cascade`, la foto **no** se borra: al borrar el movimiento, la FK de la 016
  (`on delete set null`) deja la foto huérfana antes del paso 8 de la RPC, que ya no la encuentra. La foto deja de ser
  vigente, la factura vuelve a esperar y, si era un cruce a mano, pasa a «Para revisar» (caso 37, con la RPC real). Si
  después alguien borra esa foto a mano, el cruce no lo traba (el `document_id` queda en null).
- **Riesgo aceptado por el dueño (30-nov, chat):** un grupo de pago se va con su pago (`fe_pago_grupos.cash_movement_id …
  on delete cascade`): si se borra el pago, se pierde también el rastro de quién confirmó ese grupo. La auditoría del
  borrado del pago queda en Caja. No se cambia en esta entrega.
- **Decisión del dueño (30-nov 07:54, A): pago rechazado = sin pago.** Una factura cuya foto quedó unida a un pago con
  estado «rechazado» se trata como SIN pago: queda libre para pagarse o agruparse (`pago_via` null; caso 42). Con pago
  pendiente o aprobado sí cuenta como pagada por su foto.
- **Límite de la guarda «ya pagada por su foto» (pago agrupado):** la base la revisa con `fe_conciliacion(local del pago,
  400)`, que solo mira facturas emitidas en los últimos 400 días. Una factura de más de 400 días se saltea esa guarda (las
  demás —proveedor, local, sin otro grupo, suma— se revisan igual). La pantalla tampoco la sugiere: solo mira 120 días.
- **Rendimiento (verificador, 30-nov):** `fe_conciliacion` se llama en cada carga de Caja → Pendientes. Con la primera
  versión tardaba ~1,8 s (604 FE / 1200 fotos) y ~10 s al triple, casi cuadrático: las CTE se estimaban en ~1 fila y el
  planificador cruzaba fotos × facturas con bucles anidados. Ahora: los joins por factura en un CTE (hash), los locales
  visibles calculados una vez, y la función con `enable_nestloop = off` y `jit = off` solo para ella. Medido en local
  (`scripts/sql/207_rendimiento.sql`, mediana de 5): **antes 578 ms (1x) · 3016 ms (3x); ahora 76–94 ms (1x) · 271–285 ms
  (3x) · 483–503 ms (6x)**, con y sin estadísticas. Lineal.
- **Decisión del dueño (30-nov 07:02, opción A):** el manager ve la línea «revisar antes de pagar» en Caja → Pendientes
  aunque los avisos de compras de su local estén apagados (los avisos son la sección «Avisos» de la pestaña del cruce).
- Reclasificar a «otro local» no edita `fe_comprobantes`: el local efectivo sale de la reclasificación. El RLS de
  `fe_comprobantes` (de la 199) sigue mirando el local original: el manager del local nuevo lo ve en el cruce (función),
  no en la tabla cruda.
- **Queda afuera (decisión pendiente):** la regla automática candidata de §12.3 («emisor recordado como personal / otra
  empresa → entra así directo, con aviso»). Hoy se reclasifica factura por factura.

## 2. Lecturas previas en prod (solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations)            as ledger,   -- 206 (o lo que haya entrado después, < 207)
       to_regclass('public.fe_cruces')                                               as ya_207,   -- null
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'fe_respuestas' and column_name = 'estado') as tiene_201, -- 1
       to_regprocedure('public.fe_receptores_sello()') is not null                   as sello_199, -- true
       (select count(*) from public.fe_comprobantes)                                 as comprobantes,
       (select count(*) from public.documents where estado <> 'descartado')          as fotos_vigentes;
rollback;
```

`ya_207` no nulo o `tiene_201` = 0 → la guarda de la 207 para el merge (Branching falla): no mergear, avisar.

## 3. Pruebas (local y staging)

| Qué | Dónde | Resultado |
|---|---|---|
| Batería completa ANTES de aplicar (R15): 44 casos (01–42, 90 vuelta atrás, 91 guarda; el 00 es del modo aplicada) | Postgres 16 local armado con `local_armar_base.sh` + `207_preludio_local.sql` (esquema real, R38) | **44/44 local** · `--mutar todas`: **37/37 muerden** · en staging (`--staging-aplicada`, 00–42): **43/43 esperado** |
| Simulación de staging en local: base con 199, 200, 201, 205 y la 207 vieja → `207_staging_a_la_par.py --aplicar` → `--staging-aplicada` | Postgres 16 local | Ledger 199–207 completo, 15/15 cuerpos = archivo; la segunda corrida se para; batería **43/43** (00–42) |
| Aplicar la 207 + fila del ledger (`207` / `fe_cruce_bandeja`), un bloque DO (todo o nada), texto compactado con `sql_compacto` (R37: cuerpos intactos) | **staging** `hwiatgic…`, 28-nov ~23:50 CR | Aplicada. Ledger staging 205 → **207**. 6 tablas + vista. **9/9 cuerpos = archivo** (md5 sin espacios). `anon` sin `execute` |
| Batería «aplicada» (`--staging-aplicada`, casos 00–37) | staging | **NO CORRIÓ:** el conector canceló la confirmación (el SQL tiene `delete`). Regla 14: no se reescribió. La sesión de CC del dueño la corrió el 30-nov 06:45 CR y **falló antes de los casos**: `42704 type "public.movement_status" does not exist` (la batería casteaba a un enum que solo existe en la base local; staging y prod tienen `status` TEXT + CHECK). **Arreglado (R38):** sin cast, `207_preludio_local.sql` deja la base local como la real y la batería arranca con una guarda de esquema. Local con el esquema real: 39/39, 31/31 mutaciones; `--staging-aplicada` sobre la 207 aplicada en esa base: 38/38. **Falta volver a correrla en staging** (sesión del dueño, abajo) |
| Permisos con los usuarios de prueba REALES de staging (JWT de cada uno, solo lectura) | staging | owner, contador, manager leen (manager con avisos `[]`); barback, barman, cajero, cocina, proveedor, runner, salonero → **42501**; reclasificar: owner y contador pasan el control de rol, manager 42501 |

**Para la sesión de CC del dueño (SOLO staging, ref `hwiatgic…` fijo; nada de prod):** staging tiene en el ledger 199, 200,
201, 205 y la 207 **vieja**; le faltan 202, 203, 204 y 206 (prod tiene hasta 206). Ninguna choca con la 207, pero la 207
cambió en esta ronda: el bloque saca la 207 vieja, aplica 202 → 203 → 204 → 206 tal cual y pone la 207 nueva, cada una con
su fila del ledger, **todo o nada**, y al final compara el md5 de cada cuerpo de función con el archivo.

```bash
python3 scripts/sql/207_staging_a_la_par.py --previa  > /tmp/previa.sql    # solo lectura: ledger y tablas de la 207 vacías
python3 scripts/sql/207_staging_a_la_par.py --aplicar > /tmp/alapar.sql    # UN bloque DO; se para si el ledger no es el esperado
python3 scripts/sql/207_staging_a_la_par.py --despues > /tmp/despues.sql   # solo lectura: ledger 199–207 y 15 cuerpos «igual» = true
python3 scripts/sql/207_pruebas.py --armar --staging-aplicada > /tmp/b207_apl.sql   # 43 casos (00–42); termina en ERROR con el JSON
# en ese orden, en el SQL Editor de staging o por la Management API. El último ERROR trae {"bateria":"207","ok":43,"fallas":0,...}
# y deshace todo (no queda nada). ok = 43 y fallas = 0 → listo.
```

## 4. Humo antes y después (prod, solo lectura)

Antes = §2. Después del merge (Branching):

```sql
begin read only;
select (select string_agg(version || ':' || name, ', ') from supabase_migrations.schema_migrations where version = '207') as ledger, -- 207:fe_cruce_bandeja (una fila)
       (select count(*) from pg_tables where schemaname = 'public' and tablename in
          ('fe_emisor_proveedor','proveedor_compras_config','compras_avisos_local','fe_cruces','fe_clasificaciones','fe_pago_grupos')) as tablas, -- 6
       (select bool_and(relrowsecurity) from pg_class where oid in ('public.fe_cruces'::regclass, 'public.fe_clasificaciones'::regclass,
          'public.fe_pago_grupos'::regclass, 'public.fe_emisor_proveedor'::regclass, 'public.proveedor_compras_config'::regclass,
          'public.compras_avisos_local'::regclass)) as rls, -- true
       has_function_privilege('anon', 'public.fe_conciliacion(text,integer)', 'execute') as anon, -- false
       (select count(*) from public.compras_avisos_local) as avisos_filas, -- 0 (= apagado para el manager)
       (select count(*) from public.fe_comprobantes) as comprobantes,     -- = antes (la 207 no los toca)
       (select count(*) from public.documents where estado <> 'descartado') as fotos_vigentes; -- = antes
rollback;
```

Más: los 9 cuerpos de función = los del archivo (misma consulta del caso 00, `207_pruebas.py --armar --staging-aplicada`
la trae armada) · check «Supabase Preview» en success · las 9 Edge con el mismo `ezbr_sha256` (la 207 no toca Edge).

**Parada:** la guarda de la 207 · el ledger no queda con una sola fila 207 · cambia el conteo de comprobantes o de fotos ·
una Edge cambia de hash.

## 5. Validación física del dueño (después del merge)

1. Owner: Inventario → «🔗 Cruce de compras»: números arriba, lista de facturas con su estado, «Ficha de proveedores» con
   los selectores, «Avisos al manager» con una casilla por local (apagadas).
2. Contador: misma pestaña, «Reclasificar…» visible; ficha solo para leer; sin «Avisos al manager».
3. Manager: la pestaña con la nota «Los avisos de compras están apagados…»; sin «Reclasificar…».
4. Caja → «Pendientes» (owner, manager o contador): un pago con foto muestra su línea de estado; «✓ Pagado» igual que siempre.
5. Cajero: Caja → «Pendientes» sin ninguna línea nueva.

## 6. Vuelta atrás

`scripts/sql/207_rollback.sql` (borra funciones, vista y las 6 tablas; no toca F1, Bandeja ni Caja; guarda antes lo que
decidió una persona, ver su cabecera) + PR que saca el `.sql` de `main` **solo** si la 207 no está en el ledger de prod
(regla 10). Con uso real: `revoke execute … from authenticated` de las 5 funciones de escritura y migración nueva. App:
revert del merge (la pestaña y la línea de Pendientes desaparecen; Caja queda como antes).
Staging (si hiciera falta): `207_rollback.sql` + `delete from supabase_migrations.schema_migrations where version = '207'`.

## 7. Tres preguntas antes de la firma

El dueño firma solo si las contesta sin mirar; si falla una, se le explica ese punto antes de firmar.

1. **¿Puede marcar algo como pagado o cambiar un monto?** — No. Solo lee Caja y Bandeja; «Confirmar» solo une facturas
   con el pago.
2. **¿Quién reclasifica?** — Solo el owner y el contador. Nunca se borra: queda quién y cuándo, y sale del P&L.
3. **¿Qué se pierde si se vuelve atrás?** — Las decisiones a mano, las reclasificaciones, los grupos y la ficha de
   proveedores (exportarlas antes: cabecera de `207_rollback.sql`). Caja, Bandeja y F1 quedan intactas.

## 8. Firma y bitácora

| Cuándo (-06:00) | Qué | Quién |
|---|---|---|
| 2026-11-28 ~23:50 | 207 aplicada en STAGING (ledger 205 → 207), 9/9 cuerpos = archivo | agente constructor |
| 2026-11-30 06:45 | Batería `--staging-aplicada` en staging: falló antes de los casos (42704 `movement_status`); arreglado en el PR (R38) | sesión de CC del dueño |
| | Staging a la par (`207_staging_a_la_par.py`: 207 vieja fuera → 202, 203, 204, 206 → 207 nueva) y batería `--staging-aplicada` (43/43 esperado) | sesión de CC del dueño |
| | Firma sobre el SHA de cabeza | dueño |
| | Merge → Branching · humo §4 | sesión coordinadora |
| | Validación física §5 | dueño |
