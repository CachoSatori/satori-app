# Pase a PROD de la mig 209 `fe_historico_costos` (facturas electrónicas históricas solo para costos) — EN PROD (30-nov 14:45 CR)

Formato de `PASE-207`. Decisión del dueño (30-nov): **«Historial solo para costos».** Vía: **merge → Branching** (nada a
mano en prod; sin Edge, sin secretos, sin cron). Después del merge, el dueño cambia una propiedad del script del correo.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR,
Gate verde). Sin pantallas nuevas: lo que cambia es qué facturas aparecen (guía INVENTARIO, fila de Inventario).

## 1. Qué pasa y qué no

**Antes:** la ingesta (199/201/203) carga lo que llega desde el 30-nov (`FE_DESDE` 2026/11/30). Si se cargaran los ~6
meses de XML del correo, todo entraría al cruce de la 207: cientos de «FE sin recepción», «Para revisar», avisos y
facturas «sin pago» sugeridas para agrupar en pagos de hoy.

**Después:**

- Un comprobante es **histórico** si su fecha de emisión (o la de recepción, si el XML no la trae) es **anterior al
  corte**. Corte = `2026-11-29 00:00` hora de Costa Rica, **puesto por la migración** (no hay un update aparte) y guardado
  en **un solo lugar**: la fila única `public.fe_ajustes.corte_historico`, que leen todas las funciones por
  `public.fe_corte_historico()`.
- Un histórico **se guarda igual** (`fe_comprobantes`, `fe_lineas`, XML en el bucket: la ingesta y la Edge no cambian) y
  sigue en `fe_comprobantes_pl` (lo que lee F3 para precio y costo).
- Un histórico **no entra** a `fe_conciliacion` → no sale en «🔗 Cruce de compras», ni en «Para revisar», «FE sin
  recepción», los avisos, Caja → «Pendientes», ni como factura «libre» para «Este pago cubre N facturas».
  `fe_cruce_resolver` y `fe_pago_grupo_confirmar` lo rechazan en la base (22023). Nada se escribe en `fe_cruces` ni en
  `fe_pago_grupos`.
- Una nota de crédito/débito **nueva** de una factura histórica sale con su tipo y el motivo «nota de una factura
  histórica (anterior al corte)…», no a «Para revisar».
- **F3 (208), doble costo (verificador, 30-nov):** una FOTO de la Bandeja cargada antes del corte que **esperaba una FE**
  (estado «falta FE» de la conciliación de la 207, vencidas incluidas) **no se ofrece** en `inv_cola` («🧮 Líneas y
  costos» → «Compras leídas de foto») y `inv_foto_confirmar` la rechaza (22023). Motivo: su FE histórica nunca se cruza
  con ella, así que la 208 no podría dejar «reemplazado» el movimiento de foto y el costo entraría dos veces (foto + FE).
  El costo de esas compras sale de la FE. **Decisión del dueño (30-nov):** un «recibo sin FE» (proveedor marcado «no emite
  FE») viejo **sigue entrando** al costo: no hay FE que lo duplique. El estado es el mismo que calcula `fe_conciliacion`
  para la Bandeja (no hay criterio nuevo).
- Nuevo: `fe_es_historico(emisión, recepción)` (la misma regla, para F3 o una pantalla).
- **No toca:** Caja, Bandeja, las tablas de F1, la Edge `fe-ingesta`, sagrados (`tipCalculations.ts` `7603ba5a` ·
  `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`). Reemplaza 3 funciones de la 207 (`fe_conciliacion`,
  `fe_cruce_resolver`, `fe_pago_grupo_confirmar`) y 2 de la 208 (`inv_cola`, `inv_foto_confirmar`) con guarda de md5 (R13,
  medida en prod el 30-nov con ledger 208) y deja el resto de sus cuerpos letra por letra (`feHistorico.contrato209.test.ts`).

**Mecanismo, y por qué:** fila única + función. Una **columna generada** en `fe_comprobantes` no sirve: su expresión es
inmutable (el corte quedaría escrito en la tabla y moverlo obliga a reescribirla) y no puede consultar otra tabla. Una
**vista** filtrada tampoco: las funciones de la 207 leen la tabla directo. Con la fila, cambiar el corte es UNA sentencia;
por la API no la escribe nadie (ni el owner): solo SQL con la firma del dueño.

**Detalles que el dueño debería conocer:**
- **Por qué el 29-nov y no el 30:** la única FE que hay en prod se emitió el 29-nov a las 20:02 hora CR y llegó a las 20:08.
  Con el corte en 29-nov 00:00 sigue en el cruce (es nueva). Decisión del coordinador con el verificador (30-nov).
- **Emisores por confirmar:** `fe_emisores_conocidos` tiene 1 emisor. Las históricas de un emisor no conocido entran
  «revisar» (F1) y **no cuentan para costos** (`fe_comprobantes_pl` pide «ok») hasta que el owner o el contador tocan
  «Es un proveedor real · recordar» en «📨 Facturas electrónicas». La carga histórica va a llenar esa lista: es el paso
  que destraba los costos.
- Las fotos de la Bandeja de esos meses siguen como hoy («falta FE») en el cruce: no se cruzan con su FE histórica (a
  propósito) y no entran a la cola de F3 (arriba).
- `fe_conciliacion` hace menos trabajo (lo histórico sale en el primer filtro): local 3x, 157 ms → 77 ms.

### Cómo lo usa F3 (mig 208, en prod desde el 30-nov)

- La 208 lee precio y costo de `fe_comprobantes_pl` + `fe_lineas` (`inv_compras_sincronizar`, `inv_cola`,
  `inv_linea_resolver`), **sin filtro de fecha**: las líneas históricas entran a su ledger y a la cola de líneas sin
  asociar. El «último costo» ordena por fecha: una compra histórica no pisa una nueva.
- Fotos «falta FE» anteriores al corte: fuera de la cola y sin confirmar; «recibo sin FE»: igual que siempre (arriba). En
  prod no hay ninguna foto confirmada todavía (`inv_foto_lineas` = 0, 30-nov), así que no queda nada viejo que limpiar.
- **Backlog (menor del verificador, ronda 2):** la foto se mide por su **subida** (`documents.created_at`) y la FE por su
  **emisión**. Una compra con FE emitida antes del corte (histórica) y foto subida después queda «falta FE» sin cruzar:
  la cola la ofrece y, si se confirma, ese costo puede entrar dos veces (foto + FE histórica). Ventana chica (días
  alrededor del corte). Para otro PR: cruzar también contra las FE históricas solo para costos, o no ofrecer una foto si
  hay una FE histórica del mismo emisor y total en su ventana.
- `fe_comprobantes_pl` también incluye las históricas para un P&L-mín futuro: si ese P&L debe arrancar en el corte, que
  filtre por `fe_es_historico`.

## 2. Lecturas previas en prod (solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations)  as ledger,      -- 208 (< 209)
       to_regclass('public.fe_ajustes')                                    as ya_209,      -- null
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where proname = 'fe_conciliacion' and pronamespace = 'public'::regnamespace) as conc,  -- 4e19c4cd22864d8a0fcd2bce43747966
       (select count(*) from public.fe_comprobantes)                       as comprobantes,
       (select count(*) from public.fe_cruces)                             as cruces,
       (select count(*) from public.fe_pago_grupos)                        as grupos,
       (select count(*) from public.inv_foto_lineas)                       as fotos_confirmadas;
rollback;
```

30-nov (solo lectura): ledger 208 · 1 comprobante · 0 cruces · 0 grupos · 0 fotos confirmadas · md5 de los 5 cuerpos =
207/208 (`fe_conciliacion` 4e19c4cd · `fe_cruce_resolver` e898a05e · `fe_pago_grupo_confirmar` bf908883 · `inv_cola`
977d746f · `inv_foto_confirmar` 440eeaae). Otro md5 → la guarda de la 209 frena el merge (Branching falla): no mergear,
avisar.

## 3. Pruebas

| Qué | Dónde | Resultado |
|---|---|---|
| Batería ANTES de aplicar (R15): casos 01–53 (bordes exactos del corte en cruce, NC, cruce a mano, pago agrupado y fotos de F3: «falta FE» vieja afuera, «recibo sin FE» viejo adentro), 90 vuelta atrás, 91 guarda | Postgres 16 local (`HASTA=208 local_armar_base.sh` + `207_preludio_local.sql`, R38) | **22/22** · `--mutar todas`: **24/24 muerden** (ronda 3: + estado invertido en cola y en confirmar) |
| `--staging` (un bloque DO, como en staging) y `--staging-aplicada` (con la 209 aplicada: 00–53) | local | **22/22** y **21/21** |
| Vuelta atrás a mano | local | 5 cuerpos = 207/208 (md5), `fe_ajustes` fuera |
| Contrato (`feHistorico.contrato209.test.ts`) + script del correo (`feCorreo.test.ts`) | gate | ver PR |
| Staging | sesión de CC del dueño (abajo) | **pendiente** |

**Para la sesión de CC del dueño (SOLO staging, ref `hwiatgic…`; nada de prod):** staging tiene la 208 (ledger 208).

```bash
python3 scripts/sql/209_pruebas.py --armar --staging > /tmp/b209.sql            # 22 casos; aplica la 209 adentro y deshace todo
# correrlo por la Management API: termina en ERROR con {"bateria":"209","ok":22,"fallas":0,...}
# ok = 22 y fallas = 0 → seguir. Después, aplicar la 209 en staging en UN pedido (todo o nada; el SQL Editor corre
# instrucción por instrucción): «begin;» + el archivo supabase/migrations/209_fe_historico_costos.sql entero +
# «insert into supabase_migrations.schema_migrations (version, name) values ('209', 'fe_historico_costos'); commit;»
python3 scripts/sql/209_pruebas.py --armar --staging-aplicada > /tmp/b209_apl.sql   # 21 casos (00–53): ok = 21, fallas = 0
```

## 4. Firma → prod (merge → Branching) → humo

Firma del dueño sobre el SHA de cabeza → la sesión coordinadora mergea (ventana D1) → Branching aplica la 209.

```sql
begin read only;
select (select string_agg(version || ':' || name, ', ') from supabase_migrations.schema_migrations where version = '209') as ledger, -- 209:fe_historico_costos
       public.fe_corte_historico()                                    as corte,       -- 2026-11-29 06:00:00+00 (= 00:00 CR)
       (select count(*) from public.fe_ajustes)                       as filas,       -- 1
       has_table_privilege('authenticated', 'public.fe_ajustes', 'update') as api_cambia, -- false
       has_function_privilege('anon', 'public.fe_corte_historico()', 'execute') as anon, -- false
       (select count(*) from public.fe_comprobantes)                  as comprobantes; -- = antes
rollback;
```

Más: los 5 cuerpos = los del archivo (caso 00 de `--staging-aplicada`) · «Supabase Preview» en success · las Edge con el
mismo `ezbr_sha256` (la 209 no toca Edge). **Parada:** la guarda · más de una fila 209 en el ledger · cambia el conteo de
comprobantes · una Edge cambia de hash.

## 5. Carga histórica (el dueño, DESPUÉS del humo; de a un paso)

1. **Código nuevo del script** (`scripts/apps-script/fe-correo/Codigo.gs`): en la cuenta de facturas, Apps Script →
   `Codigo.gs` → pegar el archivo entero → Guardar. No hace falta volver a correr `instalar` (la etiqueta nueva
   `fe-no-proveedor` se crea sola en la próxima corrida).
2. **(Opcional) Liquidación del datáfono:** Configuración del proyecto → Propiedades del script → agregar
   `FE_NO_PROVEEDOR` = la dirección o el `@dominio` del remitente de esos correos (solo en la propiedad, nunca en el repo).
   Sus correos sin XML quedan «fe-no-proveedor» y dejan de sumar «correos sin XML». Si un correo de ese remitente trae
   XML, se procesa igual.
3. **Cambiar `FE_DESDE` a `2026/06/01`** (misma pantalla de propiedades). Nada más: el disparador de cada 15 min empieza a
   levantar lo viejo, 20 correos por corrida, lo más nuevo primero; cada correo procesado queda etiquetado y no se repite.
4. **Para ir más rápido (opcional):** en el editor, elegir la función `cargaHistorica` → Ejecutar. Cada corrida procesa
   hasta 150 correos o 4,5 min. Repetir hasta que termine en segundos (no quedan correos sin etiqueta).
5. **Mientras carga:** «📨 Facturas electrónicas» va a mostrar muchas «nuevas» hoy, correos sin XML y una lista larga de
   «Emisores por confirmar». Recordar los emisores que son proveedores reales: recién ahí sus facturas cuentan para costos.

**Cuánto tarda (aprox., ~1.250 hilos → ~1.300–1.600 correos):** cada correo es leer el mensaje + 1 envío a la Edge
(~1–2 s). Solo con el disparador: ~20 correos cada 15 min → **~1 día** (≈ 1.900 correos/día como máximo), usando
~45–70 de los 90 min/día de disparadores. Con `cargaHistorica` a mano: ~150 correos cada ~4 min → **~10 corridas, menos de
1 hora**. Cuotas de Gmail común: 20.000 UrlFetch y 20.000 lecturas de Gmail por día (se usan ~2 y ~3 por correo) y 6 min
por ejecución (el tope a mano es 4,5 min). **Topes de tamaño (sin cambios):** XML de más de 1 MB → «fe-error»; hasta 20 XML
o 1,5 MB por envío (la Edge acepta 2 MB); el bucket `fe-xml` acepta archivos de hasta 1 MB. ~1.500 XML ≈ 50–100 MB.
**Si algo falla:** un 401 frena sin etiquetar (revisar el secreto); un error de red o 5xx deja el correo sin etiqueta y se
reintenta; un XML roto queda «fe-error» para el contador. La ingesta es idempotente por clave: repetir no duplica.

## 6. Mover el corte (solo con la firma del dueño, y SOLO HACIA ATRÁS)

UNA sentencia, en prod por el SQL Editor (ref `yiczgdti…` confirmado antes, regla 7):

```sql
update public.fe_ajustes set corte_historico = timestamptz '2026-11-01 00:00:00-06';   -- ejemplo: meter noviembre en el cruce
```

**Hacia atrás** (fecha más vieja): lo que queda después del corte nuevo entra al cruce y a la cola de F3 en la próxima
lectura, como cualquier factura o foto nueva.

**Hacia adelante, NUNCA.** Las FE y fotos entre el corte viejo y el nuevo pasarían a históricas con decisiones ya tomadas
encima: sus cruces y grupos de pago quedarían escondidos y, sobre todo, la 208 **revive** los movimientos de foto que había
dejado «reemplazados» porque su FE estaba cruzada (`inv_compras_sincronizar` los vuelve a «vigente» como «fe_descruzada»
apenas la FE sale del cruce): esa compra contaría dos veces en el costo. Si alguna vez hiciera falta, es una migración
nueva con su limpieza, no esta sentencia.

### Movimientos del corte (bitácora)

| Cuándo (CR) | De → a | Quién firmó | FE que entraron al cruce |
|---|---|---|---|
| 2026-11-30 | (migración) → 2026-11-29 00:00 | dueño (firma de la 209) | n/a |
| 2026-11-30 22:05 | 2026-11-29 00:00 → 2026-11-01 00:00 (hacia atrás) | dueño; una sentencia en prod por la sesión coordinadora | 179 (las de noviembre) |

Una fila por cada movimiento, siempre hacia atrás.

## 7. Vuelta atrás

`scripts/sql/209_rollback.sql` en UN bloque (deja las 5 funciones como la 207/208, saca `fe_ajustes`, `fe_corte_historico` y
`fe_es_historico`). Las históricas ya cargadas **no se borran**: con la 207 vuelven a aparecer en el cruce (para evitarlo,
no hacer la vuelta atrás después de la carga sin antes volver `FE_DESDE` y decidir qué hacer con ellas). Regla 10: el
`.sql` de la 209 se queda en `main` si ya está en el ledger. Con la vuelta atrás, las fotos viejas vuelven a la cola de F3
(riesgo de doble costo). Si además hubiera que deshacer la 208 o la 207, primero esta.

## 8. Tres preguntas antes de la firma

1. **¿Una factura vieja puede aparecer «sin pago» o meterse en un pago de hoy?** — No: no sale en el cruce y la base no
   deja agruparla ni cruzarla.
2. **¿Dónde se cambia la fecha de corte, y hacia dónde?** — En un solo lugar (`fe_ajustes`), con una sentencia y su
   firma, y solo hacia atrás.
3. **¿Cuándo cuenta una factura vieja para costos?** — Cuando su emisor está recordado (queda «ok») y F3 asocia la línea a
   un producto.

## 9. Firma y bitácora

| Cuándo (-06:00) | Qué | Quién |
|---|---|---|
| 2026-11-30 | PR en borrador; batería local 15/15, 13/13 mutaciones | agente constructor |
| 2026-11-30 | Ronda 2 (verificador): main con la 208; fotos viejas fuera de la cola de F3; corte 29-nov en la migración; bordes de NC, cruce a mano y pago; local 22/22, 20/20 mutaciones | agente constructor |
| 2026-11-30 | Ronda 3 (dueño): el filtro de fotos solo para «falta FE»; «recibo sin FE» viejo entra; backlog del menor del verificador; local 22/22, 24/24 mutaciones (+ estado invertido en cola y confirmar) | agente constructor |
| 2026-11-30 | Batería `--staging` (22/22) · aplicada en staging · `--staging-aplicada` (21/21) · verificador LISTO (ronda 3) | sesión de CC del dueño |
| 2026-11-30 | Firma sobre el SHA de cabeza | dueño |
| 2026-11-30 14:45 | Merge de #401 → Branching · mig 209 en prod (ledger 209) | sesión coordinadora |
| 2026-11-30 | §5: carga histórica del correo con `FE_DESDE` = 2026/06/01: 1151 FE, 54 emisores; emisores por confirmar, pendientes del dueño | dueño |
| 2026-11-30 22:05 | Corte movido a 2026-11-01 00:00 (ver «Movimientos del corte», §6) | dueño firma · sesión coordinadora ejecuta |
