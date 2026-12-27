# Reglas por incidente — índice

Cada fila es un incidente **real** que pasó a regla: ID · disparador (lo que se ve en el diff o la tarea) · regla en una línea ·
guarda que la cubre. El **relato y el origen** de cada fila (PR, PASE, fecha, números) están tal cual en el
[histórico](historico/REGLAS-POR-INCIDENTE-HISTORICO.md). El revisor ([`satori-revision-pr`](../.claude/skills/satori-revision-pr/SKILL.md))
y el autor miran solo las filas cuyo disparador coincide; un diff que repite una es hallazgo **Importante**.

**Cómo se agrega:** cuando un error llega a prod, a un PR revisado o hace caer el gate, el PR que lo arregla suma una fila acá
(ID siguiente, sin renumerar, una línea) y su relato al final del histórico. Si se puede volver prueba o guarda, se hace y la
columna «Guarda» la nombra. Una fila no se borra: si ya no aplica, se tacha y se dice por qué.

## Cubiertas por máquina (la guarda cae sola; leer la fila solo si la guarda cae o se toca lo que cuida)

| ID | Disparador | Regla | Guarda |
|---|---|---|---|
| R04 | `supabase/functions/**` hacia `main` | Solo con `supabase/config.toml` en regla (cada función con su `verify_jwt`, sin `[remotes]`) y firma: el merge despliega en prod (regla 2; el ítem 11 cerró el 20-nov) | `guardas-pr.mjs` + `edgeConfig.mjs` |
| R10 | `new Date()`, `toISOString().slice(0,10)`, `getDate/getHours`, fechas en nombres | «Hoy» es CR (`todayCR()`/`dateCR()`); pruebas con reloj de noche CR | `src/fechaHoyCR.test.ts` |
| R14 | Cambiar, borrar o revertir un `.sql` ya en el ledger; un `NNN_rollback.sql` que borra su fila del ledger | Nunca; la vuelta atrás es una migración nueva (regla 10); el borrado de staging, solo en comentario | `guardas-pr.mjs` (R14) · `supabase/rollbackLedger.test.ts` (≥ 268) |
| R15 | Baterías `scripts/sql/*_pruebas*` | Corre ANTES de aplicar; nada se traga el error; resumen pasaron/fallaron | `scripts/sql/baterias_assert.test.ts` |
| R16 | Migración con número ≤ último del ledger de prod | Se renumera al bloque de pase 150–199, en orden con las demás | `supabase/migraciones.test.ts` (R16) |
| R18 | Reportes, correos o pantallas de ventas | Solo del PoS (funciones de la 067), nunca `ventas_dias` | `src/ventasSoloPos.test.ts` |
| R21 | Texto que lee un cliente | «Usted» (salvo el aviso versionado) | `club-web/src/usted.test.ts`, `src/shared/wallet/usted.test.ts` |
| R22 | Todo diff (código, docs, `.claude/`, commits, PR) | Ni nombres, teléfonos, correos, cédulas, montos reales ni secretos | `src/privacidadRepo.test.ts` (todo el repo, `.claude/` y `docs/` incluidos); cuerpo del PR y commits, a mano |
| R26 | Teléfono en prueba, fixture o doc | Solo ficticios 80000000–80000099; proveedores «Proveedor de prueba N» | `telefonosMalos` en `src/privacidadRepo.test.ts` |
| R27 | Guarda con casos «no cae» o comentarios que la describen | El caso «no cae» usa un valor que la regla podría atrapar; mira todos los niveles; comentarios probados o borrados | `scripts/ci/workflows.test.ts` |
| R28–R31, R33, R35, R40 | **Familia «cuadro numérico»:** monto, cantidad o número que se guarda desde un cuadro (`Number(x) \|\| 0`, `N()`, `parseInt`, `type="number"`, texto con punto de miles) | Ilegible nunca es 0: `onChange` **y** `onInput`, `validity.badInput` → NaN, aviso que nombra el cuadro, no se guarda ni se borra nada; tope en el código; «1.250» pregunta. Helpers en `src/shared/cuadrosNumericos.ts` y `cuadrosMonto.ts`; pruebas con `teclearNumero` / `imitarInputNumeroDeChrome`. Variantes: R28 caja y API (`validarMovimiento`) · R29 inputs controlados · R30 React 19 sin onChange · R31 apertura y cierre · R33 facturas y puntos · R35 resto de pantallas · R40 punto de miles | `validarMovimiento.test.ts`, `cuadrosMonto.test.ts`, `cuadrosNumericos.test.ts` y sus render (ver histórico) |
| R34 | Prueba con fixtures desde la fecha real | Reloj fijo de noche CR y `describe.each` de fechas (`conRelojCR()`) | `src/test/relojCR.testutil.ts` y las pruebas que lo usan |
| R36 | Reemplazar un movimiento de plata sin RPC atómica | Crear el nuevo (id = `client_op_id`) antes de borrar el viejo; par abierto frena el cierre | `reemplazoPago.test.ts`, `cash.reemplazoAtomico.test.ts` y render de Caja |
| R37 | Armador `*_pruebas.py` que achica SQL o compara md5 de cuerpos | Compacto solo por `sql_compacto.py` | `scripts/sql/compacto.test.ts` |
| R49 | Pantalla o cruce que muestra o compara el proveedor de una foto de la Bandeja (`proveedor`, `cedula` de la recepción) | Con proveedor del pago, mandan su nombre y su cédula; lo leído por la IA solo sin proveedor (la cédula leída distinta se ignora y se marca) | `src/shared/fe/cruce.test.ts` («proveedorDelPagoManda»), `feCruce.proveedorPago.test.ts` |
| R47 | Service worker, `vite.config.ts` (VitePWA) o registro del SW en `main.tsx` | El SW nuevo espera (`skipWaiting: false`, `registerType: 'prompt'`); la app muestra «Hay una versión nueva de la app» y recarga solo al tocar «Actualizar» (revisa al abrir, al volver a primer plano y cada 10 min); única excepción, de 03:00 a 05:00 CR sin toques en 15 min se actualiza sola. Antes de pedir una validación, confirmar que no está el aviso o «cerrá y abrí la app» | `src/shared/pwa/versionNueva.test.ts`, `AvisoVersionNueva.test.tsx` |
| R50 | Un envío que «reemplaza al vigente» (vale el último) o una pantalla que reabre algo ya enviado leyendo solo lo guardado en el aparato | Un envío parcial **fusiona** con el vigente (lo nuevo pisa solo sus filas, el resto se conserva) y la pantalla carga lo ya enviado del servidor + el borrador; reemplazar entero solo con un completo | `scripts/sql/267_pruebas.sql` (caso 02: 53 → 1 → 53), `ConteoParcialFusiona.render.test.tsx` |
| R51 | Borrador local que guarda lo que vino del servidor, o que no se vacía después de enviar; envío viejo que llega tarde | El borrador guarda SOLO lo tecleado en el aparato y se vacía al enviar; el envío lleva solo lo tocado; la base no pisa una línea con un envío más viejo (hora por línea) | `ConteoGuardarTerminar.render.test.tsx` (A1, A3), `scripts/sql/267_pruebas.sql` (casos 14, 14b; M6, M7) |
| R52 | Decidir «más nuevo» con el reloj de un aparato (enviado_en del cliente); descartar datos sin decirlo; vaciar un borrador sin confirmar que lo encolado quedó | La hora la pone el servidor (recibido − lo que esperó en el aparato, medido con su mismo reloj); lo descartado vuelve en la respuesta y la pantalla lo avisa; el borrador se vacía solo tras leer de vuelta la cola | `scripts/sql/267_pruebas.sql` (casos 16–20b; M8, M9), `ConteoRelojDescarte.render.test.tsx` |
| R53 | Lector de un dato externo (XML de FE, archivo de un proveedor) con regex de formato | El formato se mide contra los documentos reales de prod (todos los emisores), no contra el anexo; lo nuevo entra solo si se valida igual de estricto (fecha imposible, día de la clave) y se normaliza (fracción ≤ 6, zona CR); motivo «formato desconocido» en prod = alarma, se revisa por emisor | `src/shared/fe/parseFe.test.ts` («fracción de 7 a 9 dígitos», «fracción larga mal armada») |
| R54 | Pantalla táctil que desmonta o corre botones mientras espera la red, o que pone una pregunta donde había otro botón | Lo que está bajo el dedo no se mueve mientras se espera (ocupado, no desmontado); un toque que empezó antes del cambio no contesta ni abre nada; se prueba con red de 300 ms o más y toques por coordenada | `ConteoTecladoFijo.render.test.tsx` |
| R55 | Callback de `onAuthStateChange` (o cualquier código que auth-js espera con su candado tomado) | Síncrono: nunca `async` ni devolver una promesa; la consulta sale con `void` y `loading` baja cuando el perfil llegó | `src/shared/hooks/useAuth.candado.test.tsx` (cliente real, candado exclusivo, y guarda de todos los callbacks) |
| R56 | Dos aparatos editan la misma fila, o un choque manda algo a «rechazadas» | Se compara y se pregunta por CUADRO; el campo que da sentido a los otros (rol cubierto) va siempre en el filtro; lo resuelve quien carga; elegir uno no toca los demás | `TipsModule.choques.render.test.tsx`, `tipsTurno.test.ts` |
| R62 | Corregir algo que ya tiene un pago hecho en Caja | Un pago de un día con cierre completo no se pisa: la diferencia va en un movimiento aparte con la fecha en que se movió la plata, con motivo y rastro; todo en una transacción de la base (318), sin tragar errores |
| R69 | Un dato que no quedó guardado y se completa con el valor de hoy (puesto, precio, punto) | Un solo lugar decide; si no se deduce y cambia plata, se pregunta. Prueba al azar que compara todas las elecciones |
| R70 | Borrar o cambiar por la API algo que la pantalla ya no ofrece (turno cerrado, pagado) | El freno vive en la base (disparador o función), no solo en el botón; contesta con error y no en silencio; lo que se borra deja registro de quién, cuándo y qué | `scripts/sql/325_pruebas.sql` (en local) y `TipHistory.eliminar.render.test.tsx` |

## A criterio (sin guarda automática)

| ID | Disparador | Regla |
|---|---|---|
| R01 | `**/*.sql` con `cron.` | Nada de `for update` sobre `cron.job`; `cron.schedule`/`unschedule`; humo con tarea temporal |
| R02 | Tarea `pg_cron` creada por migración | Crearla no prueba que corra: verificar una corrida en `cron.job_run_details` |
| R03 | `supabase/functions/**` en un PR | `git show --stat HEAD`: el `index.ts` está en el commit; sin `stash pop` a ciegas |
| R05 | Rangos de fechas a mano (`-31`, `setMonth`) | Último día real del mes; cada lectura revisa su `error` |
| R06 | `order by` + `limit`, «primera fila», `distinct on` | Desempate total y fijo, probado con un empate |
| R07 | `.map(` que dibuja filas; estado abierto/cerrado por clave | Clave = tupla completa con `JSON.stringify`, nunca `slugify` |
| R08 | Cola offline o escritura de plata por la cola | Lo no clasificable es retry; un fatal se guarda primero; `client_op_id` idempotente |
| R09 | Componente por fila que firma URLs de Storage | Firmar al verse, con memoria, máx. 4 en vuelo; probar con 100 filas |
| R11 | Test que recorre el repo, usa timers o depende de la carga | Sin reintento ni `sleep`: causa y tope explícito, o reporte |
| R12 | `pos-bridge/**` o docs con PCs, rutas, hosts o IPs | Nada real en el repo público |
| R13 | `create or replace function` sobre algo ya redefinido | Partir de la definición vigente en prod (md5) con guarda de md5 |
| R17 | Algo que «mide igual que antes» | Medir contra prod con consulta propia de solo lectura |
| R19 | Deploy, `vite.config.ts`, `public/**`, service worker | Verificar por contenido, no por HTTP 200 (regla 9) |
| R20 | Build local | Typecheck con `tsc -b`; build de prod con `VITE_APP_ENV=production` |
| R23 | Comparar md5 de un archivo clonado en Windows | Por blob de git (`git hash-object`), nunca md5 en disco; copia repetible |
| R24 | Regex sobre la salida de vitest/npm en consola | `NO_COLOR=1`, `FORCE_COLOR=0`, sin ANSI; fallar con `Tests N failed` |
| R25 | Validador que rechaza lo que escribe el personal | Todo rechazo dice el motivo y qué hacer; mirar el largo |
| R32 | Prueba de render que busca por una clase repetida | Buscar por rol y nombre accesible o algo propio, nunca «el primero» |
| R38 | Batería o preludio que castea o inserta en tablas reales | Leer tipos reales en staging antes; guarda de esquema por cada columna; sin casts a tipos propios |
| R39 | RPC que recorre historial y cruza por llave calculada | Llave una vez por fila (CTE `materialized`); permisos en arreglo; medir con volumen de prod (P2) |
| R41 | SECURITY DEFINER con chequeo de rol o filtro de locales | Un caso que muerde por chequeo (rol vecino, manager sin local y de otro local) con su mutación |
| R42 | Bucle que compara contra «la última vigente» que el mismo bucle reemplaza | Excluir lo que la corrida va a reemplazar con la misma condición |
| R43 | Render test que afirma algo de un efecto justo después de encontrar el DOM | Esperar la condición (`waitFor`) antes de afirmar o contar |
| R44 | PR firmado que choca al traer `main` | Re-firmar el SHA nuevo ANTES del merge |
| R45 | P2 en staging sobre un dato que staging no tiene | Medir en prod en solo lectura y decirlo |
| R46 | Cuenta de plata que depende de un vínculo hecho por personas | Saldo por grupo con los hechos; el vínculo solo se muestra; lo no medible va «a revisar» |
| R48 | Tabla o RPC nueva que vincula algo con un local (login del PoS, empleado) | Unicidad por local + `puede_ver_local_estricto` para el manager en la base; toda búsqueda filtra por el local del dato |
