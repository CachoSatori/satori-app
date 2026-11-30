# Pase a PROD de la mig 209 `fe_historico_costos` (facturas electrónicas históricas solo para costos) — EN ESPERA DE FIRMA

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
  corte**. Corte = `2026-11-30 00:00` hora de Costa Rica, guardado en **un solo lugar**: la fila única
  `public.fe_ajustes.corte_historico`, que leen todas las funciones por `public.fe_corte_historico()`.
- Un histórico **se guarda igual** (`fe_comprobantes`, `fe_lineas`, XML en el bucket: la ingesta y la Edge no cambian) y
  sigue en `fe_comprobantes_pl` (lo que lee F3 para precio y costo).
- Un histórico **no entra** a `fe_conciliacion` → no sale en «🔗 Cruce de compras», ni en «Para revisar», «FE sin
  recepción», los avisos, Caja → «Pendientes», ni como factura «libre» para «Este pago cubre N facturas».
  `fe_cruce_resolver` y `fe_pago_grupo_confirmar` lo rechazan en la base (22023). Nada se escribe en `fe_cruces` ni en
  `fe_pago_grupos`.
- Una nota de crédito/débito **nueva** de una factura histórica sale con su tipo y el motivo «nota de una factura
  histórica (anterior al corte)…», no a «Para revisar».
- Nuevo: `fe_es_historico(emisión, recepción)` (la misma regla, para F3 o una pantalla).
- **No toca:** Caja, Bandeja, las tablas de F1, la Edge `fe-ingesta`, sagrados (`tipCalculations.ts` `7603ba5a` ·
  `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`). Reemplaza 3 funciones de la 207 con guarda de md5 (R13) y deja
  el resto de sus cuerpos letra por letra (lo cuida `feHistorico.contrato209.test.ts`).

**Mecanismo, y por qué:** fila única + función. Una **columna generada** en `fe_comprobantes` no sirve: su expresión es
inmutable (el corte quedaría escrito en la tabla y moverlo obliga a reescribirla) y no puede consultar otra tabla. Una
**vista** filtrada tampoco: las funciones de la 207 leen la tabla directo. Con la fila, cambiar el corte es UNA sentencia;
por la API no la escribe nadie (ni el owner): solo SQL con la firma del dueño.

**Detalles que el dueño debería conocer:**
- **La única FE que hay hoy en prod pasa a histórica.** Se emitió el 29-nov a las ~20:00 hora CR (llegó por correo el 30).
  Con el corte en 30-nov 00:00 deja de verse en el cruce. Si se quiere en el cruce, el corte va al 29-nov 00:00
  (sentencia del §6) — decisión del dueño.
- **Emisores por confirmar:** `fe_emisores_conocidos` tiene 1 emisor. Las históricas de un emisor no conocido entran
  «revisar» (F1) y **no cuentan para costos** (`fe_comprobantes_pl` pide «ok») hasta que el owner o el contador tocan
  «Es un proveedor real · recordar» en «📨 Facturas electrónicas». La carga histórica va a llenar esa lista: es el paso
  que destraba los costos.
- Las fotos de la Bandeja de esos meses siguen como hoy («falta FE»): no se cruzan con su FE histórica (a propósito).
- `fe_conciliacion` hace menos trabajo (lo histórico sale en el primer filtro): local 3x, 157 ms → 77 ms.

### Cómo lo usa F3 (#400, mig 208), sin depender de que esté mergeada

- La 208 lee precio y costo de `fe_comprobantes_pl` + `fe_lineas` (`inv_compras_sincronizar`, `inv_cola`,
  `inv_linea_resolver`), **sin filtro de fecha**: las líneas históricas ya entran a su ledger y a la cola de líneas sin
  asociar. No hay que cambiar nada para que funcione. El «último costo» ordena por fecha: una compra histórica no pisa
  una nueva.
- **Ojo, doble conteo foto ↔ FE (para #400 o una 210):** la 208 deja «reemplazado» el movimiento de una FOTO cuando
  `fe_conciliacion` cruzó esa foto con su FE. Con la 209, una FE histórica nunca se cruza: si alguien confirma en la cola
  de F3 las líneas de una foto vieja («falta FE vencida», que la 208 lista en `inv_cola.fotos`) y además la FE histórica de
  esa compra tiene regla de producto, el costo entra dos veces. Arreglo sugerido (no en este PR, no se toca la rama de
  #400): que `inv_cola` y `inv_foto_confirmar` no ofrezcan fotos con fecha anterior a `fe_corte_historico()`.
- **Orden de merge (R16):** la 208 y la 209 no dependen una de la otra, pero Branching rechaza un número menor que el
  último del ledger. **La 208 entra primero.** Si la 209 tuviera que entrar antes, #400 renumera la 208 al siguiente libre.
- `fe_comprobantes_pl` también incluye las históricas para un P&L-mín futuro: si ese P&L debe arrancar en el corte, que
  filtre por `fe_es_historico`.

## 2. Lecturas previas en prod (solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations)  as ledger,      -- 207 o 208 (< 209)
       to_regclass('public.fe_ajustes')                                    as ya_209,      -- null
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where proname = 'fe_conciliacion' and pronamespace = 'public'::regnamespace) as conc,  -- 4e19c4cd22864d8a0fcd2bce43747966
       (select count(*) from public.fe_comprobantes)                       as comprobantes,
       (select count(*) from public.fe_cruces)                             as cruces,
       (select count(*) from public.fe_pago_grupos)                        as grupos;
rollback;
```

30-nov (solo lectura): ledger 207 · 1 comprobante · 0 cruces · 0 grupos · md5 de los 3 cuerpos = la 207. Otro md5 → la
guarda de la 209 frena el merge (Branching falla): no mergear, avisar.

## 3. Pruebas

| Qué | Dónde | Resultado |
|---|---|---|
| Batería ANTES de aplicar (R15): casos 01–40, 90 vuelta atrás, 91 guarda | Postgres 16 local (`HASTA=207 local_armar_base.sh` + `207_preludio_local.sql`, R38) | **15/15** · `--mutar todas`: **13/13 muerden** |
| `--staging` (un bloque DO, como en staging) y `--staging-aplicada` (con la 209 aplicada: 00–40) | local | **15/15** y **14/14** |
| Vuelta atrás a mano + volver a aplicar | local | 3 cuerpos = 207 (md5), `fe_ajustes` fuera; la 209 se vuelve a aplicar sin error |
| Contrato (`feHistorico.contrato209.test.ts`) + script del correo (`feCorreo.test.ts`) | gate | ver PR |
| Staging | sesión de CC del dueño (abajo) | **pendiente** |

**Para la sesión de CC del dueño (SOLO staging, ref `hwiatgic…`; nada de prod):** staging tiene la 207 (ledger 207). Si ya
tiene la 208 no importa (no se tocan).

```bash
python3 scripts/sql/209_pruebas.py --armar --staging > /tmp/b209.sql            # 15 casos; aplica la 209 adentro y deshace todo
# correrlo en el SQL Editor de staging o por la Management API: termina en ERROR con {"bateria":"209","ok":15,"fallas":0,...}
# ok = 15 y fallas = 0 → seguir. Después, aplicar la 209 en staging en UN pedido (todo o nada; el SQL Editor corre
# instrucción por instrucción): «begin;» + el archivo supabase/migrations/209_fe_historico_costos.sql entero +
# «insert into supabase_migrations.schema_migrations (version, name) values ('209', 'fe_historico_costos'); commit;»
python3 scripts/sql/209_pruebas.py --armar --staging-aplicada > /tmp/b209_apl.sql   # 14 casos (00–40): ok = 14, fallas = 0
```

## 4. Firma → prod (merge → Branching) → humo

Firma del dueño sobre el SHA de cabeza → la sesión coordinadora mergea (ventana D1) → Branching aplica la 209.

```sql
begin read only;
select (select string_agg(version || ':' || name, ', ') from supabase_migrations.schema_migrations where version = '209') as ledger, -- 209:fe_historico_costos
       public.fe_corte_historico()                                    as corte,       -- 2026-11-30 06:00:00+00 (= 00:00 CR)
       (select count(*) from public.fe_ajustes)                       as filas,       -- 1
       has_table_privilege('authenticated', 'public.fe_ajustes', 'update') as api_cambia, -- false
       has_function_privilege('anon', 'public.fe_corte_historico()', 'execute') as anon, -- false
       (select count(*) from public.fe_comprobantes)                  as comprobantes; -- = antes
rollback;
```

Más: los 3 cuerpos = los del archivo (caso 00 de `--staging-aplicada`) · «Supabase Preview» en success · las Edge con el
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

## 6. Mover el corte (solo con la firma del dueño)

UNA sentencia, en prod por el SQL Editor (ref `yiczgdti…` confirmado antes, regla 7):

```sql
update public.fe_ajustes set corte_historico = timestamptz '2026-11-29 00:00:00-06';   -- ejemplo: incluir el 29-nov en el cruce
```

Lo que queda antes del corte nuevo sale del cruce en la próxima lectura; lo que queda después entra. Decisiones a mano ya
guardadas no se borran.

## 7. Vuelta atrás

`scripts/sql/209_rollback.sql` en UN bloque (deja las 3 funciones como la 207, saca `fe_ajustes`, `fe_corte_historico` y
`fe_es_historico`). Las históricas ya cargadas **no se borran**: con la 207 vuelven a aparecer en el cruce (para evitarlo,
no hacer la vuelta atrás después de la carga sin antes volver `FE_DESDE` y decidir qué hacer con ellas). Regla 10: el
`.sql` de la 209 se queda en `main` si ya está en el ledger. Si además hubiera que deshacer la 207, primero esta.

## 8. Tres preguntas antes de la firma

1. **¿Una factura vieja puede aparecer «sin pago» o meterse en un pago de hoy?** — No: no sale en el cruce y la base no
   deja agruparla ni cruzarla.
2. **¿Dónde se cambia la fecha de corte?** — En un solo lugar (`fe_ajustes`), con una sentencia y su firma.
3. **¿Cuándo cuenta una factura vieja para costos?** — Cuando su emisor está recordado (queda «ok») y F3 asocia la línea a
   un producto.

## 9. Firma y bitácora

| Cuándo (-06:00) | Qué | Quién |
|---|---|---|
| 2026-11-30 | PR en borrador; batería local 15/15, 13/13 mutaciones | agente constructor |
| | Batería `--staging` (15/15) · aplicar en staging · `--staging-aplicada` (14/14) | sesión de CC del dueño |
| | Firma sobre el SHA de cabeza (después de la 208, R16) | dueño |
| | Merge → Branching · humo §4 | sesión coordinadora |
| | §5: código del script, `FE_NO_PROVEEDOR` (opcional), `FE_DESDE` = 2026/06/01 | dueño |
