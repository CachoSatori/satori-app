# PROMPT-CONTINUACION — histórico (foto íntegra al 2026-11-17, `main` @ `36de2362`)

> **Esto NO es el backlog vivo.** Es el `PROMPT-CONTINUACION.md` completo, movido TAL CUAL el 17-nov-2026 cuando se podó el
> original (`git show 36de2362:PROMPT-CONTINUACION.md` da el mismo texto). El backlog abierto y priorizado está en
> [../../PROMPT-CONTINUACION.md](../../PROMPT-CONTINUACION.md). Acá queda el detalle heredado (backlog de `staging` del 29/10,
> pases y olas de junio–julio, lo hecho del 05 y 10–11/11, etc.). Si algo de acá contradice al backlog vivo o a `ESTADO.md`, ganan ellos.

---

# Continuación — backlog priorizado (al día: 2026-11-11)

> **📍 Punto de arranque: [docs/handoffs/HANDOFF-2026-11-13.md](../../docs/handoffs/HANDOFF-2026-11-13.md)** (13/11). El handoff
> anterior es el del [06/11](../../docs/handoffs/HANDOFF-2026-11-06.md). Lo de abajo es el backlog detallado.

> **Foto al 11/11:** `main` = **`66b3b85`** (PROD; merges de docs #96 y #108 sobre `c41e18b`). **Ledger de prod: 65 · 095.**
> Agente del PoS en prod: **`5da233a`** (desde el 10/11 23:37:18 -06:00). Staging: ledger **91 · 151**. **El Club Satori
> todavía no está en prod:** pase el **jue 12/11** (#59 @ `66c950d`, paquete #93 @ `d6c117b`). **Próximo número libre:**
> caja **096**; Club y lo que quede atrás, bloque de pase **152+**. Estado completo y reglas → [ESTADO.md](../../ESTADO.md).

## ▶️ Lo próximo (en este orden)
1. **Cerrar el #109** (agente nuevo): lecturas 5.2/5.4, logs del Edge y el cierre de caja del 11/11; después, el OK del
   dueño para mergear.
2. **Pase del Club, jue 12/11 por la mañana:** merge del #59 → Branching aplica la 150 y la 151 (65 · 095 → 67 · 151);
   configuración del local; sha256 de la `CLUB_WEB_KEY`; carga única firmada con `aplicar-firmado`.
3. **Prueba interna con el personal, jue 12/11 por la tarde**, con Santa Teresa encendido sin anunciarlo.
4. **Apertura a clientes: vie 13 o lun 16**, después de revisar las excepciones de la prueba.
5. **Google Wallet:** semana del 23/11 (#99).
6. **Bloque 152+:** la 087, la 088 y la MAINTAIN de `authenticated` en las tablas de caja. Después del Club.

## ✅ Hecho 10–11/11 (detalle en el [handoff del 11/11](../../docs/handoffs/HANDOFF-2026-11-11.md) y en el §9 de cada PASE)
- **Pases a prod del 10/11**, todos cerrados sin vuelta atrás: **085** (#80), **089** (#90), **090** (#97), **091** (#103)
  y la tanda **092–095** (#107, un solo merge). Ledger de prod 57 → 65.
- **Agente nuevo del PoS en prod** (`4d3513a` → `5da233a`), al segundo intento. Cierre abierto en el #109.
- **Cloudflare del Club (11/11):** Worker `satori-club-api` desplegado a mano, con sus variables y secretos cargados.
- **Carga única del Club (G-56):** firmada por el dueño el 11/11; ensayo en staging OK. Se aplica el jueves.
- **Staging:** de la 091 a la 095 aplicadas el 10/11; la sesión del Club renumeró la 075 a 150 y aplicó la 151.

---

> **De la foto anterior (07/11), como historia** (la foto completa está en `git show 66b3b85:PROMPT-CONTINUACION.md`):
>
> ✅ **Prom/PAX explicado en prod (07/11)** ([SPEC](../../docs/SPEC-prompax-explicado.md) v2.3, RPC = mig 080). Próximo: los
> huecos de permisos de Caja y Propinas (handoff de SoP, §4.1).
>
> **Cómo se armó:** se partió del backlog de `staging` del 29/10 (`a43d3d4`, que sigue abajo completo como
> detalle) y se sumaron los pendientes que dejaron el go-live del PoS (29–30/10) y el handoff del 30/10. Cada
> ítem dice de dónde sale. Lo marcado ✅ está verificado contra el repo o la base el 30/10.
>
> **El backlog de `main` del 30/07 quedó superado:** su P0 era T3 (endurecimiento de caja), que está ✅ en prod
> (merges `f11ccdb`, `8c65686`, `5c3b4ff`, `723f734`, `6bb9c33` — todos en `main`, verificado). Su texto sigue en
> el historial de git (`git show 43e843d:PROMPT-CONTINUACION.md`), y sus líneas propias están al final de este
> archivo.

**Firmas:** 🖊️ = necesita firma del dueño · 👁️ = validación en piso · 🔐 = seguridad · 🧹 = limpieza.

---

## ✅ Hecho 05/11 (todo en prod; detalle y evidencia en [HALLAZGOS.md](../../HALLAZGOS.md))

- **Cierre del día atómico (mig 071, PR #29):** `cerrar_dia_completo` / `deshacer_cierre_dia` escriben cierre, ventas, retiro y ajuste en una transacción, de forma idempotente y con `UNIQUE(session_date)`. La contraseña de gerencia se verifica en el servidor. Aplicada a mano a las 19:20 UTC. Rollback: revert + `scripts/sql/071_rollback.sql`.
- **Fix «Borrar TODO el día» (PR #25):** elige por día operativo, muestra una vista previa y ningún delete queda sin chequear el error. Solo código.
- **«Recontar» una vez + cierre de turno sin efectivo (PR #36, usa la mig 074):**
  - **Cierre del día:** la verificación sigue en vivo. Fuera de tolerancia (₡500 / US$1) se ofrece recontar una vez, y el primer conteo se guarda en `primer_conteo_crc/usd`. Si no, se elige «No recontar — registrar el motivo».
  - **Turno:** ya no cuenta efectivo; `final_cash_*` queda null.
  - El conteo ciego (#31) se probó y se revirtió (#32) sin tocar la base.
- **Alta de empleados desde Admin + config de Auth (PR #39, Edge Function `alta-empleado`):**
  - el owner activo crea la cuenta (sin crear owners) con una contraseña temporal que se muestra una vez;
  - en el primer ingreso el cambio es obligatorio (flag en `app_metadata`, que solo baja la función);
  - el login ya no tiene «Crear cuenta»;
  - **Auth de prod:** `site_url` → `https://cachosatori.github.io/satori-app/`, redirects → `https://cachosatori.github.io/satori-app/**`, contraseña mínima 8. Nada más cambió (`disable_signup` sigue en `true`);
  - **El dueño lo validó en prod.**
- **Antes, 04–05/11:** SEC-01 (068), SEC-01b (069), SEC-03 y SEC-04 (072 y 073), todas en prod. La 070 está solo en staging (va con el pase del PoS propio).

## 🟥 Pendiente — en este orden

> **⏸️ Pendiente de decisión (el dueño + contador, 08/11): montos de Salarios que todavía ve el manager.** La mig 084
> (SAL-AUD-01) saca la planilla de `employees` y deja `employee_payroll` y `employee_wage_rates` solo para owner y
> contador activos. **Quedan como están por ahora:** `salary_lines` (pago por horas, salario fijo, total) y
> `employee_payments` (monto neto), que el manager sigue viendo, y `employee_payments`, que el manager sigue
> escribiendo (registra los pagos). Decidir con el contador antes del pase de Salarios a prod.

1. ✅ **Alerta de días sin cierre: en prod el 06/11 (#43, merge `8c992fc`).** Owner/manager, solo lectura. (Era lo único que quedaba de la cola de caja.) Los huecos que muestra en prod: el cierre del día del 26/09 y los turnos del 18/10 y del 27/10.
2. **⏸️ POSPUESTO por el dueño (06/11): rotar los secretos de ingesta** (los 3: `POS_INGEST_SECRET` de prod y de staging y el `INGEST_SECRET` de BioTime, con su copia en los `.env` de la PC del PoS y de la PC del reloj). El plan está en el Paso 0 de CC del 06/11; ver también el handoff. **`claude-code-prod`:** el dueño tiene que identificarlo en Supabase → Account → Access Tokens antes de tocarlo. Si es la credencial de las sesiones de CC, se **reemplaza**: nunca se revoca solo.
3. ✅ **SEC-02**: cerrado en prod el 06/11 (`monthly-report` v10 con `verify_jwt` on; el cron con `Authorization` desde el Vault).
4. **🖊️ Ítem 11 · `supabase/config.toml`:** versionar `ingest-ndf` y las 6 funciones con su `verify_jwt` actual:
   - `monthly-report` **true** (v10+, SEC-02) · `extract-document` true · `cierre-email` true · `pago-notificar` true · `ingest-ndf` false · `alta-empleado` true;
   - el código de `alta-empleado` está en la rama `claude/alta-empleado-fn`;
   - **`supabase/functions/monthly-report/` de `main` es el código anterior a SEC-02.** El ítem 11 tiene que traer el código de la **v10** (y el de `alta-empleado`) **antes** de que Branching despliegue funciones, o pisaría la v10 de prod;
   - **ojo:** el `config.toml` también sincroniza `[auth]`/`[api]` de prod. Tiene que copiar la config actual (`disable_signup = true`, el `site_url` y los redirects nuevos, mínimo 8) o un merge la pisaría.
   - Hasta cerrarlo, **ningún PR a `main` con `supabase/functions/`**. Detalle: P2 #11 de abajo.
5. ✅ **`staging` sincronizada con `main` el 06/11** (merge `4793cf3`, sin conflictos). Sigue abierto: al ledger de staging le faltan las filas 065/066 (ítem 15).
6. **🔐 Mig 079 · SoP solo para usuarios activos:** `sops_read` (010) y `sops_storage_read` (077) pasan a exigir `public.get_my_role() is not null`. **Aplicada y probada en staging el 06/11**; en prod la aplica Branching al mergear su PR (OK del dueño, según la regla de merges D1 de [ESTADO.md](../../ESTADO.md)). Detalle en [ESTADO.md](../../ESTADO.md) § Migraciones.

**También abierto, sin orden:**
- **Club Satori** F1–F3: la 075 y la 081 están solo en staging; PR único «Club Satori» (borrador, ⛔ no mergear hasta el piloto). Spec en [docs/club-satori/](../../docs/club-satori/).
  - **🔑 Pendiente del dueño (07-nov):** cargar el secreto `CLUB_WEB_KEY` en Cloudflare Pages (`satori-club` → Settings → Variables and Secrets → Secret) y su **sha256** en Supabase con `select public.club_web_clave_cargar('<sha256>');`. Pasos en `club-web/README.md`. Sin eso, las 4 funciones públicas del Club fallan cerradas (CLUB-AUD-06).
  - **Confirmar en el PoS:** las facturas 112306 y 112308 (mesa 19, 31-oct, sin pedido) también entran en el cruce del pedido 33. ¿Son de esa mesa?
  - **⚠️ Regla (el dueño, 07-nov):** ninguna sesión corre `club_vencer` fuera de una transacción con ROLLBACK. En la app: simular → confirmar con el total.
  - **🟡 Ítem 11, en curso (07-nov, firma del dueño para staging; prod aparte y con firma):** mig **081** (aditiva: `mesa_factura`, `consecutivo_fe`, `clave_fe` y `pedido_abierto_en` en `pos_ndf_tickets`; `pedido_abierto_en` en `pos_ndf_open`) y Edge `ingest-ndf` v11 **en staging**. El agente nuevo está en la rama `claude/puente-item11` (subida el 07-nov; sale de `feat/pos-desglose` @ `14bd278`, la que corre en `C:\satori\satori-app`). **Falta:** actualizar el agente de staging (`C:\satori\satori-app`, tarea «Satori PoS Bridge», de día y nunca de 17 a 23 h) y el backfill desde el 1-sep, según `docs/puente/PLAN-agente-item11.md`; después, `scripts/sql/club_verificar_backfill.sql` (mesa 19 del 31-oct con datos reales). **Pase a prod (con firma, no hecho):** 081 → Edge v11 → agente de prod (`C:\satori\satori-app-prod`). Los archivos de `supabase/functions` no van en PRs a `main` hasta que exista `config.toml`. El cruce del Club ya usa estos campos: la factura del pedido + las sin pedido de la misma mesa, desde la apertura hasta 30 min después de la principal.
  - **🔴 Requisito ANTES de la salida general del Club (15-ene) — ítem 11 + puente del PoS** (decisiones del dueño, 06 y 07-nov). **El piloto arranca con el PEDIDO sin esperar este ítem:** la caja elige el pedido abierto («Pedido 14 · Mesa 20 · ₡48.500 · salonero»), se guardan el pedido y la hora del escaneo, y el cruce es la **primera factura cerrada con ese `numero_pedido` después del escaneo, con tope de 18 h** (no se usa el día de la factura, así se esquiva la medianoche). Plan B: elegir la factura de la lista de las últimas 2 h. Lo que no cruza va a Excepciones como `SIN_CRUCE` y el manager elige la factura. Para que todo sea exacto, `ingest-ndf` tiene que traer:
    - **🆕 el campo que une las facturas SIN pedido con su pedido.** Paso 0 del 07-nov: en prod, desde el 1-sep, 117 facturas cerradas de salón llegan sin pedido (~5 % de la plata de salón); la mesa la tienen en la factura (`NumeroMesa`), que el puente trae desde la 081, y ningún pedido tiene dos facturas cerradas. Las cuentas divididas y las refacturas se cobran en facturas que `FAC_Pedidos.NumeroFactura` no ata a su pedido; el pedido original queda en una factura anulada en ₡0. Ejemplo del 31-oct: las facturas internas 112310 y 112311 salen sin pedido y un minuto después se anula la 112312 (pedido 30). Hay que buscar en la PC del PoS qué columna (¿`Facturas.NumeroPedido`?, ¿otra tabla?) ata esas facturas al pedido 30.
    - **🆕 la fecha de apertura del pedido** (`Periodo`/`Mes`/`Dia` de `FAC_Pedidos`) en las facturas y en las mesas abiertas. Hoy no se guarda y `pos_ndf_open.clave` no lleva el día: con el día de la factura hay 29 choques en 22 meses (pedidos cobrados después de medianoche o al día siguiente).
    - **el consecutivo fiscal: la factura electrónica (20 dígitos) y la clave de 50 dígitos** de cada factura cerrada. Formato confirmado con un ticket real: `002 00001 04 0000016012` = sucursal (3), terminal (5), tipo (2; `04` tiquete, `01` factura) y número (10). El ticket no muestra el número interno.
    - **la clave completa del pedido** en las mesas abiertas (`Periodo`/`Mes`/`Dia`/`NumeroPedido`; el `NumeroPedido` solo se repite: es un contador) y **la lista de todos los pedidos** de cada factura (hoy se guarda solo el menor).
    - `NombreCliente` («CREDITOS NUEVO»), `MotivoRegalia`, el descuento por línea (`Descuento` / `TipoDescuento`) y la hora real de cobro: con eso las excepciones de créditos dejan de ser «probables» y la promo 10 % se detecta sin artículo marcador.
    - **Qué mirar en la PC del PoS (base de Nube de Fuego):**
      1. en `FAC_Facturas`, el nombre de las columnas del consecutivo y de la clave de 50 dígitos, y si el tipo (01 / 04) está en una columna propia;
      2. si tiquetes y facturas comparten la tabla y cómo se numera cada uno (serie por tipo);
      3. en `FAC_Pedidos`, si `NumeroPedido` se reinicia por día, por turno o por caja (en staging, el pedido «14» aparece dos veces el 11-oct, en mesas distintas);
      4. qué pasa con los pedidos al **dividir una cuenta**, al **unir mesas** y al **cambiar de mesa** (si se crean pedidos nuevos y cuál mesa queda);
      5. qué marca la hora de cobro de cada factura (`FechaRegistra` contra `FechaCierra`: hoy `fecha_cierra` llega agrupada por cierre);
      6. dónde quedan `NombreCliente`, `MotivoRegalia` y `Descuento` / `TipoDescuento` en `FAC_PedidosDet`;
      7. si hay forma de leer las mesas abiertas con su hora de apertura.
    - Lleva firma: toca el agente de la PC del PoS y la Edge `ingest-ndf`.
- **🧹🖊️ Respaldos `*_pre_migracion_2026_07` de staging:** decidir si se borran. Ya están cerrados a `anon` y `authenticated`.
- **Usuarios para RODRI, FRANCO y MAXI BARRA:** ahora se crean desde Admin → «+ Nuevo empleado», con vínculo al empleado.
- El resto del backlog sigue abajo, sin cambios.

## 🟥 P0 — Cerrar el go-live del PoS (seguridad y números que se ven mal)

1. **🔐 Revocar el token `claude-code-prod`.** Se usó durante el go-live; ya no hace falta. *(Nuevo, 30/10.)*
2. **⏸️ POSPUESTO (06/11) · 🔐 Rotar los secretos de ingest** (`x-ingest-secret` de `ingest-ndf` en prod y staging, y su copia en los dos
   agentes de la PC del PoS). Hacerlo con las dos tareas paradas y verificar `pos_ndf_cursor.last_error` null
   después. *(Nuevo, 30/10.)*
3. **🖊️ «Contexto jueves» de «Hoy» mostró un promedio mal** (₡235.773 contra ₡406.064) **mientras cargaba el
   histórico.** Revisar si mezcla días del Excel y del PoS en la comparativa de las 4 últimas ocurrencias del mismo
   día de semana (la carga temprana trae 90 días; el histórico completo llega después por `cargarDeFondo`).
   *(Nuevo, 30/10.)*
4. **Día sin pax muestra −100 %.** En las comparaciones «vs general», un día (o período) con pax 0 sale como
   −100 % en vez de «sin dato». *(Nuevo, 30/10.)*
5. **🖊️ Umbrales del ICP** (hoy ≥13 % excelente, 10–13 % bueno, <10 % a mejorar): recalibrar contra el histórico
   real, que da **5–9 %**. Con el PoS, el ICP del equipo de octubre es 10,6 %. *(Nuevo, 30/10.)*
6. **Usuarios de la app para RODRI, FRANCO y MAXI BARRA** (barmans activos sin perfil de login). El perfil
   «NACHO» (`<correo-de-la-cuenta-de-prueba>`) es la cuenta de prueba del dueño, sin empleado vinculado a
   propósito: no hay nada que decidir. *(Nuevo, 29–30/10; corregido 30/10.)*
7. **👁️ El deploy de #16 quedó en `waiting`** (job `deploy` del run #247: creado 17:42, arrancó 17:55 UTC). En
   GitHub Actions eso es una regla de protección del environment `github-pages` (aprobación o temporizador). El
   deploy de #15 (run #246, 17:21) no esperó. Revisar **Settings → Environments → github-pages**: si la regla no
   es a propósito, sacarla para que los deploys no queden trabados. *(Nuevo, 30/10.)*

## 🟧 P1 — Deuda corta

8b. **Ventas multi-local: el local está fijo en `santa-teresa`** (`LOCAL_POR_DEFECTO`). Todas las lecturas del PoS
   ya reciben `local` (#244 / #245), pero ninguna pantalla ni la Edge `monthly-report` lo eligen todavía. Antes de
   que abra Nosara: selector de local (o el local del manager) en Ventas, Resumen, Inicio, Inventario, Finanzas y el
   reporte por correo; el corte del PoS (`CORTE_POS`) por local.
8. **✅ (16-nov, #244) Retirar el Excel: la pestaña «Cargar XLS» y la Paridad temporal.** Con el PoS como fuente, el Excel solo
   es respaldo (último día en prod: 20/10). Retirar después de un período con el PoS solo, con firma. Ojo: el
   respaldo `{...xls, ...pos}` y `ventas_hist` (2023–2025) se siguen usando; lo que se retira es la carga manual y
   la pantalla de validación. *(Nuevo, 30/10.)*
9. **🖊️ Ítem 11 · versionar `ingest-ndf` en `main` con `supabase/config.toml`.** Detalle abajo (P2 #11 del
   backlog heredado). **Hasta cerrarlo, ningún PR a `main` con archivos bajo `supabase/functions/`.**
10. **🖊️ Ítem 9 · actualizar los dos agentes + re-ingesta 2025 del `01` → ROSAURA** (450 tickets, ₡19,06M,
    2025-01-01 → 2025-09-21). Detalle abajo (P2 #9). Depende de tener el código del agente con el cambio.
11. **`version.json` lleva al login** desde el navegador: el service worker responde `index.html` a toda
    navegación bajo `/satori-app/`. Arreglo: agregar `/\/version\.json$/` a `navigateFallbackDenylist` en
    `vite.config.ts`. Mientras tanto se ve con Cmd+Shift+R o `view-source:`. *(Nuevo, 30/10.)*
12. **Mi Rendimiento · Semana → Por día.** Pedido del dueño; definir con él el alcance (fusionar la pestaña Semana
    en Por día o renombrarla). *(Nuevo, 30/10.)*
13. **Empleados inactivos sin nombre para el salonero.** El RLS de `employees` solo le deja ver los activos, así
    que en 'pos' las facturas de empleados inactivos le quedan con el código del PoS en vez del nombre (el owner
    los ve con nombre). No cambia montos. *(Nuevo, 30/10.)*
14. **🧹 Alinear `integracion/analitica-staging` con `staging`** (FF de `a54d6ec` a `a4b11ae`, 4 commits) y
    confirmar desde qué rama publica Cloudflare Pages la URL principal de staging. *(Nuevo, 30/10.)*
15. **🧹 Ledger de staging sin las filas 065 y 066** (las columnas existen). Registrar las filas para que un
    `db push` a staging no intente re-aplicarlas. *(Nuevo, 30/10.)*
16. **🧹 `pos-bridge/backfill.test.ts` no carga sin el paquete `mssql`** (en staging falla la suite al importar).
    Instalarlo como dependencia de desarrollo o aislar ese test. *(Nuevo, 30/10.)*
17. ✅ **Agente de BioTime: está ingresando** (corrección del 06/11): la última marca entró a staging el **05/11 a las 17:44 UTC**
    (24.089 marcas). El «parado desde el 14/09» del 30/10 ya no vale. Sigue publicando solo a staging (`ingest-punches`).
18. **🔐 Hardening ACL en prod:** quedan **4** `SECURITY DEFINER` ejecutables por `anon` (`get_my_role`,
    `handle_new_user`, `log_movement_edit`, `unif_on_cash_movement`). `get_my_role` necesita un análisis de
    policies antes del revoke. *(Heredado P1 #3, actualizado: eran 3.)*
19. **Gate de tests en `deploy.yml`:** hoy publica sin correr `vitest`. *(HALLAZGOS #14.)*
20. **👁️ Validar Proveedores A+B en piso** y **📮 DNS de Resend + `RESEND_API_KEY`** (depende del dueño).
    *(Heredado P0 #1 y #2.)*
21. **🧹 Limpieza en `main`:** `src/shared/api/auth.ts` sin ningún import (verificado 30/10), assets sin uso y
    `public/_redirects`. Barrer en un pase con firma. *(Heredado P1 #6.)*
22. **🧹 Staging:** el empleado AMPI quedó sin perfil de login de prueba (se le pasó «Test Cajero» a FRANCISCO
    para probar la 067). *(Nuevo, 30/10.)*
22a. **Prom/PAX explicado** ([SPEC v2.2](../../docs/SPEC-prompax-explicado.md)). Espera el arreglo de seguridad de
     roles; el módulo de cálculo puro (`ventasPromPaxExplicado.ts` + tests de propiedad) puede arrancar en rama
     aparte. *(Nuevo, 30/10.)*
22b. **✅ HECHO (03/11) · Vigencia por fechas de los logins viejos** — en prod, PR #19, `main` = `ec37a6c`.
     Logins identificados (`0909` Rocío · `333` Emma · `999` Jazmín · `03` Alan · `04` Wesley · `02` genérico,
     fuera del ranking). El nombre vale desde 2025-01-01 (Rocío desde 07/01, Wesley desde 23/02) hasta el último
     día de cada titular; 2024 queda como «login XXXX» a propósito, porque no se puede confirmar quién usaba los
     códigos ese año. Validado físicamente por el dueño en staging.

22w. **🧹 Worker del Club: `[[unsafe.bindings]]` → `[[ratelimits]]`** en `club-web/worker/wrangler.toml` (los dos
    topes, `RL_CREAR` 2001 · 5/60 y `RL_LEER` 2002 · 60/60, mismos nombres y números). Achica el aviso que wrangler
    muestra en cada deploy (hoy los lista como diferencia con el panel; regla del dueño en
    `docs/pases/PASE-150-151-club.md` §11.4 paso 4c). Con su prueba en `club-web/worker/index.test.mjs`; el deploy lo
    hace el dueño y se verifica con `/api/salud`. *(Nuevo, 12/11.)*

## 🟨 P2 — Esperan decisión o firma del dueño

23. **🖊️ Salarios:** pase a prod por fase (migs 055–061 solo en staging), insumos humanos (6 activos sin código
    BioTime, `fecha_ingreso`), consulta al contador (bruto vs neto, vacaciones). *(Heredado P0 #3–#5, P2 #7.)*
24. **🖊️ Edición de propinas en Historial por cajero** con autorización · **foto de comprobante obligatoria**
    (diferida) · **`propina-pool`** (¿la propina electrónica va al mismo pool?). *(Heredado P2 #2–#4.)*
25. **🖊️ Reconciliación prod vs Excel del dueño** · **Etapa 2 de la Bandeja**. *(Heredado P2 #5 y #8.)*
26. **🖊️ Merch de mostrador (familia 21) en categoría propia.** *(Heredado P2 #12.)*

## 🟦 P3 — Lejos / bloqueante

27. **🚧 PILAR — sesión/auth escalable y multi-tenant.** Bloquea el gran pase del PoS.
28. **🧾 FE-CR** (factura electrónica real).
29. **🧪 Gran pase del PoS propio a prod**, detrás del PILAR.

## ✅ Cerrado en el go-live (29–30/10), para no reabrir

- #13 `9ada841`, #14 `c7b2f4b`, #15 `ba23a24`, #16 `43e843d` en prod; Pages, Branching («All migrations are up to
  date» / «No functions to deploy»), Edge Functions y agente verificados después de cada merge.
- Mig 067 aplicada a mano en prod antes del merge de #15 y verificada por JWT (owner, manager, salonero, cajero,
  `anon`).
- Tarea «Satori PoS Bridge PROD» arranca sola tras un reinicio (heredado P2 #10).
- ICP: numerador = propina electrónica declarada (no `payout_crc`); el 10 % de servicio no entra.

---

# 📚 Detalle heredado — backlog de `staging` al 29/10 (`a43d3d4`), sin editar

> Lo que sigue es el `PROMPT-CONTINUACION.md` de `staging` tal cual estaba el 29/10, con los títulos bajados un
> nivel. La numeración (P0 #1, P2 #9, P2 #11…) es la que citan los ítems de arriba. Si algo de abajo contradice
> el backlog vigente, gana el de arriba.

## Continuación — backlog priorizado (al día: 2026-09-11)

> **✅ EL REDISEÑO DE CAJAS (POZO ÚNICO) ESTÁ EN PROD Y VALIDADO.** Se firmó, construyó, pasó y se
> validó físicamente en un día: el **primer cierre real bajo el pozo (22/07) CUADRÓ** y las cargas
> reales del dueño reconciliaron **al colón**. `main` código = **`1c8a9ad`** · `staging` =
> **`5ae267f`** (base en CERO). **Cero migraciones** en todo el rediseño.
> Acta → [PASE-POZO-A-PROD.md](../../PASE-POZO-A-PROD.md) · contexto del modelo → [ESTADO.md](../../ESTADO.md).
>
> Lo de abajo es el **backlog vigente**. Las secciones numeradas más abajo (§0…, RCAs, planes de
> pases viejos) son **referencia histórica**.

> **AL DÍA (2026-09-11):** `main` = **`3e54aa4`** (PROD, intacto) · `staging` **≡** `integracion/analitica-staging` = **`35eeaff`** (las dos, mismo hash) · agente del PoS `feat/pos-desglose` = **`14bd278`**. **PoS "Nube de Fuego" EN VIVO en staging**: migs **062–065**, Edge `ingest-ndf`, agente `pos-bridge/` corriendo en la PC del PoS, módulo Ventas leyendo del PoS (P2), En vivo. **Validados en staging:** Frente C (≈₡/pax/prom-pax de mesa abierta, provisional, nunca en neta/Hoy/cuadre) · atribución de salón por línea · desplegable de productos por mesa abierta · fix 388. Auditoría 388 + 266: sin bug de plata (266 = fan-out colapsado por el Edge y el `unique (local, numero_factura)`). **Sigue:** (1) backfill histórico 388 (mapa read-only → firma) · (2) pase de todo a `main` (validación física sostenida + firma; ⚠️ auto-aplica 064/065 a prod) · (3) catálogo del PoS (tildes en `FAC_Productos`). Detalle vivo → PROYECTO claude.ai (HANDOFF consolidado 2026-09-11; CC no lo ve → texto verbatim). Todo toca plata/esquema → firma.
>
> **Ramas canónicas (fijado 2026-09-11):** `main` = PROD · `staging` **≡** `integracion/analitica-staging` = la **misma verdad**, alineadas — **todo FF va a las DOS** (Cloudflare Pages despliega desde `integracion/analitica-staging`) · `feat/pos-desglose` = la rama del **agente** del PoS (no se mergea a `main`). La `origin/staging` que citan las secciones históricas de abajo es **legado**: la canónica es el par.

> **🔌 MODELO DE MIGRACIONES A PROD — ADOPTADO (2026-08-10, REEMPLAZA el viejo "db push frenado / prod solo por
> canal firmado"):** `main` = la **base de producción** del proyecto Supabase de prod (`yiczgdti`, **Branching
> ON**). **Mergear/pushear una migración a `main` la AUTO-APLICA a prod** (`db push` de la integración) + la
> registra en `schema_migrations`. El check **"Supabase Preview"** verde sobre un commit de main con `.sql` nuevo =
> **ya está en prod** (⚠️ NO correr apply/repair manual). **Guardrails:** (1) una migración llega a `main` **solo
> cuando ya está lista para prod**, con el **ledger de prod consistente** (si hay drift → db push falla → check
> rojo → no aplica); (2) **STAGING sigue MANUAL** (CLI `db query --linked` / Management API firmada), NO está atado
> a la integración. Interruptor para desactivar: Dashboard → `yiczgdti` → Branches. Detalle + TODO de edge
> functions → [`_handoff/INTEGRACION-SUPABASE.md`](../../_handoff/INTEGRACION-SUPABASE.md).

---

### ✅ T3 · ENDURECIMIENTO DE CAJA — COMPLETO EN PROD (2026-08-10)

> **Los 8 ítems en prod.** El pozo cerró el agujero conceptual; T3 cerró las puertas por las que aún podía
> entrar un dato que lo ensucie. El ítem **5** (auditoría de EDICIONES, mig `052`) fue el último y ya está
> **en staging Y en prod** — a prod lo **auto-aplicó la integración Supabase Branching** al pushear la mig a
> `main` (`6bb9c33`), sin apply manual.

1. **✅ EN PROD** (ítem 1a, merge `f11ccdb`; `main` = `5c3b4ff`) — **dirección obligatoria en traspasos**: el
   `<select>` de Tipo de la fila ya no ofrece 'traspaso' (UI) + `createDayMovement`/`updateCashMovement`
   rechazan un traspaso cuyo `subcategory` no parsee 'A → B' (API, vía `parseTraspaso`); `recordCierreRetiro`
   intacto. **1b: cerrado SIN acción** — los 154 "indeterminados" en prod eran **ajustes de diferencia de caja**
   (Registradora), no transferencias → la data de prod está correcta, no hay que darles dirección.
2. **✅ EN PROD** (merge `8c65686`; staging `6479eb8`) — **Prohibir montos negativos MANUALES** (asistente /
   nuevo mov / edición inline / draft de pago = 4 puntos de carga). ⚠️ Los negativos bicurrency del SISTEMA
   son LEGÍTIMOS — la regla es solo para la carga **manual**.
3. **✅ EN PROD** (mismo `8c65686`) — **`ajuste_tipo` del cierre derivado del SIGNO** de la diferencia (₡ manda;
   si solo hay $, manda $), en vez de cargarse aparte y poder contradecirlo. El `select` queda solo-lectura.
4. **✅ EN PROD** (`b36a382`→`723f734`) — **guard de fechas de caja**: apertura fija en hoy (`min=max` +
   revalida en `handleApertura`); "Nuevo movimiento" con backdateo solo owner/manager/contador + confirm
   reforzado si el día ya tiene cierre `'completo'`.
5. **✅ EN PROD Y STAGING (mig `052`; staging `2ccdfa0`, prod `6bb9c33`) — Auditoría de EDICIONES** de movimientos
   (antes solo había auditoría de borrados vía `movement_deletions`). Tabla `movement_edits` **append-only** +
   trigger `AFTER UPDATE` `log_movement_edit()` que registra **solo** cambios en 10 columnas sensibles (plata /
   estado / clasificación / cuenta / proveedor); ignora no-op y cosméticos (p. ej. `description`). RLS
   **solo-SELECT** owner/manager/contador (escribe únicamente el trigger, `SECURITY DEFINER`). Verificada punta a
   punta en staging (una edición real por la app dejó su fila con `edited_by`=usuario) + estructural read-only en
   prod. **A prod la AUTO-APLICÓ la integración Supabase Branching** al pushear `6bb9c33` (ledger 35→36, registrada)
   — el apply/repair manual fue **STOP** porque ya estaba (ver [`_handoff/INTEGRACION-SUPABASE.md`](../../_handoff/INTEGRACION-SUPABASE.md)).
6. **✅ EN PROD** (`b36a382`→`723f734`) — **"Ingreso adicional" endurecido**: categoría (dropdown) + motivo
   obligatorios + umbral ₡100.000 (equiv. CRC) con autorización de gerencia. subcategory sigue
   `'Ingreso adicional'`; categoría+motivo en `description`. **Sin esquema.**
7. **✅ RESUELTO POR CORRECCIÓN (2026-08-07).** Era **1 huérfano, no 2**: `9b79e731` NO era basura — es una
   compra REAL de mercadería a <proveedor-A> (factura electrónica **2026-06-18**, ₡74.126,92) mal
   importada con `created_at=2020-07-09` y en `pendiente`. **Corregida** (UPDATE de UNA fila, solo
   `created_at`→2026-06-18 · `status`→aprobado · `method`→Transferencia; pagada por banco ese día); las 5
   `inventory_movements` y la foto (`6aef3a0b`) intactas, invariante de cajas físicas idéntica antes/después.
   El **"2016 · ₡54.978" NO existe en prod** (verificado read-only: sin created_at 2016, sin monto 54.978,
   sin fila en `movement_deletions`) → era **stale**.
8. **✅ EN PROD** (merge `5c3b4ff`) — cosmético "la dueña" → "el dueño": se pasaron **solo los 11 archivos
   no-PoS** de `6b7a7bc` (se omitieron los 6 solo-PoS que no existen en main). **Convergió la divergencia
   no-PoS** main↔staging (`AgregarAsistente.tsx` et al. ya no difieren). Cero riesgo (comentarios/strings).

> ✅ **EN PROD además** (fuera de T3): **`covered_role` canónico en los reportes de propinas** = **₡2.167.131**
> Jul (invariante de conservación pool==payout ±₡1 confirmada, 61/61). **`723f734`**: correo mensual (replica
> `calcTurno.totalPool` vía `monthly-report/pool.ts` + oracle test) + Estadísticas (TipStats pasa
> `covered_role` a `calcHistory`) + Historial (ya lo hacía). **`a6192cd`**: la pestaña **Quincenal**
> (`TipQuincenal.tsx`) —el último que quedaba en rol base— + "Total mes"=pool. **`5e85abc` (ítem B):**
> **`pool_total_crc` = fuente única del total del pool** — mig 051 (out-of-band en ambos entornos) + escritura
> al cerrar/editar (`updateSessionPools`) + **backfill de las 266 sesiones** (solo esa columna); Historial
> muestra el total real **sin expandir** (`poolTotalOf = pool_total_crc ?? fallback`). **Pendiente UI (letra
> chica):** "generado por cobertura" en Estadísticas cuando alguien cubrió otro puesto ese turno.

---

### 🟥 P0 — LO QUE SIGUE AHORA

1. **👁️ Validar PROVEEDORES A+B en piso (prod).** Está desplegado y verificado por esquema/chunk, pero **sin uso
   real**: registrar un **saldo a favor** de un proveedor, **aplicarlo** a una y a varias facturas (reparto FIFO),
   emitir el comprobante de **liquidación** y el **post-pago**, y mandar uno por **WhatsApp desde el celular**
   (ahí se prueba de verdad el Web Share con imagen; en desktop cae a `wa.me` texto, que es lo esperado).
   Mirar que el **residual** (`amount_crc − crédito`) cuadre en las 3 superficies y que `amount_crc` **no** cambie.

2. **📮 DNS de Resend + `RESEND_API_KEY` en prod — DEPENDE DEL DUEÑO.** Es lo único que separa a la Fase A de
   enviar correo. Hoy el sender sandbox solo entrega a una dirección. Hasta que se configure, el correo **no
   sale** y no rompe nada (la llamada a `pago-notificar` es fire-and-forget). **El WhatsApp ya funciona.**
   Cuando esté: smoke de un pago real con `notificar_pago='email'`.

3. **✅🧪 SALARIOS · Fase 0 — Maestro de empleados: HECHA EN STAGING (2026-08-19).** Se entregó en los 2
   tiempos de la regla §10 del SPEC: **mig `055`** (`f158bc2`, aditiva e idempotente, aplicada a `hwiatgic` con
   `db push`) y **después la UI** (`82bd0ce`: sección Salarios → pestaña Empleados/Tarifas). **Maestro cargado:
   18 empleados con código BioTime** (42 empleados · 24 activos). Prompt de la fase →
   [`claude/PROMPT-salarios-fase0.md`](../../claude/PROMPT-salarios-fase0.md).
   - **Queda del insumo humano:** **6 activos sin código BioTime** (`COCINA`, `JOTA`, `MAXI BARRA`, `MAXO`,
     `NACHO` manager, `ROMAN`) y **`fecha_ingreso` null en TODOS** (la pestaña muestra el contador de *"sin
     código de BioTime"*). Sin código, esa gente no entra al cálculo automático de la Fase 1.
   - **Queda el pase a PROD, con firma y en su propio ciclo:** la `055` toca esquema y **Branching ON** hace
     que pushearla a `main` **la aplique sola a la base de prod**. Hoy `main` sigue en `3e54aa4`, intacto.

4. **✅🧪 SALARIOS · Fase 1 — EN VIVO en staging (F1a/F1b/F1c). El bloqueo de credenciales está RESUELTO.**
   mig **057** (marcas) + Edge Function **`ingest-punches`** + agente **`tools/biotime-bridge/`** corriendo en la
   PC del reloj de Santa Teresa: **22.403 marcas** ingeridas (`last_id=213972`, ~68% mapeadas, 15 códigos sin mapear).
   **Lo que queda de la fase:** **(a)** dejar el agente en **Task Scheduler** de esa PC (pendiente humano: sin eso,
   un reinicio corta la captura sin avisar) · **(b)** la **decisión de identidad BioTime §7** (`emp_code` se recicla
   → capturar `emp_id` estable: 5 SELECT → decidir → re-drenar + mapear + Angela) · **(c)** **F1d** (derivación de
   horas a `work_days` + validación de fichajes), sin arrancar.
   Aceptación de la fase: las horas de la app **cuadran contra el reporte real de BioTime** de un día.

5. **🧮 SALARIOS · consultar al CONTADOR: bruto vs neto y modelo de vacaciones.** Condiciona las **Fases 2 y 5**
   (qué número es el que se paga y cómo se acumulan/liquidan las vacaciones). Es una decisión externa: conviene
   preguntarla **antes** de construir la Fase 2, no después.

### 🟧 P1 — DEUDA CORTA (técnica / datos)

1. **✅ Mergear `main → staging` — EJECUTADO 2026-07-23.** `origin/staging` `5ae267f → ec8070a`
   (merge commit `3f54b99`; `main`=`c77ced0` ahora ancestro de staging). Se re-sincronizó la parte
   común: sagrados byte-idénticos (`7603ba5a`/`b597c697`/`a3fd445f`), `cierrePozo`+`CashMovimientos`+
   `CashTurno` idénticos a main, **490 tests / 58 archivos** verdes, `build:staging` y
   `VITE_APP_ENV=production build` EXIT 0, cero migraciones nuevas, deploy Cloudflare verificado por
   grafo de chunks (corte `2026-07-22` + filtro nuevo presentes en el bundle servido). El **contrato
   de divergencia** (76 archivos, **cero de plata**) quedó fijado en `ESTADO.md §(b)`. `main` intacto.
   Para volver staging a espejo de prod: runbook [`scripts/refresh-staging/`](../../scripts/refresh-staging/PLAN.md).
2. **✅ Reconciliación del ledger — A + B1 + B2 COMPLETAS (B2: prod, 2026-07-27).**
   **✅ FASE A** (diagnóstico read-only, 2026-07-23) →
   [`_handoff/FASE-A-LEDGER-2026-07-23.md`](../../_handoff/FASE-A-LEDGER-2026-07-23.md).
   **✅ FASE B1 COMPLETA** (staging, 2026-07-23, con firma) — 3 movimientos:
   (a) archivo `035` traído de `propina-pool` (solo el DDL; el código de la feature NO se mergeó);
   (b) `repair --status applied` de las 9 out-of-band → ledger de **39 → 48 filas**, cero out-of-band;
   (c) fix del `009`: rename a `0090_user_selfsignup.sql` + `UPDATE` de **1 fila** del ledger
   (`009`→`0090`) → **`db push` DESBLOQUEADO** (`Remote database is up to date`, `migration list`
   alineado sin huérfanos). 4 backups del ledger en `_handoff/`.
   **✅ FASE B2 COMPLETA** (prod, 2026-07-27, con firma) — vía CLI re-linkeado a prod (ref verificado
   antes de cada comando, devuelto a staging al terminar):
   - **28 `repair --status applied`** (con `0090`) → ledger de prod **4 → 33 filas**, alineado sin huérfanos;
   - **rename `009`→`0090` replicado en `main`** por FF (cierra `R100` del §b);
   - **mig 049** aplicada por `db push` → `delete_movement_cascade` y `mark_factura_verified` a `anon`=false
     (ACL de prod medido: **5/10 → 3/10**; ver HALLAZGOS 2026-07-23 y `_handoff/acl-prod-2026-07-27.md`);
   - la 049 se **portó a staging** (10/17) y el **tooling `ledger-reconciliacion` se portó a `main`**.
   Backups: `_handoff/ledger-prod-2026-07-27-{pre,post}-B2.json`.
   **B3 = DECIDIDO:** la `026` en prod se **documenta como excepción permanente**, no se repara.
   ⚠️ **047 está RESERVADA** para proveedores — el hueco 046→048 es intencional.
   **🆕 RECONCILIACIÓN 2026-08-07 (staging):** las 3 out-of-band posteriores (`050 employee_pos_name`,
   `051 pool_total_crc`, `052 movement_edit_audit`) se registraron con `repair --status applied 050 051 052`
   → **staging 49 → 52 filas**, `migration list` alineado sin huérfanos, **`db push` desbloqueado** (no-op).
   Backups: `_handoff/ledger-staging-2026-08-07-{pre,post}-reconciliacion.json`. **Prod** estaba consistente
   (foto read-only 08-07: 35 filas, `050`/`051` en el ledger) y **la `052` entró sola a prod** al pushear `6bb9c33`
   (integración Supabase Branching → **prod 35 → 36 filas**). Ver [`_handoff/INTEGRACION-SUPABASE.md`](../../_handoff/INTEGRACION-SUPABASE.md).
3. **🔐🖊️ Hardening ACL — `get_my_role` + 2 triggers (los 3 que faltan en prod).** Tras B2, prod quedó
   en **3/10** `SECURITY DEFINER` ejecutables por `anon`: `get_my_role`, `unif_on_cash_movement`,
   `handle_new_user`. NO entraron en la 049 **a propósito**. **Accionable, sin urgencia, su propia sesión:**
   - `get_my_role` es **helper de policies RLS** (algunas sin cláusula `TO` → PUBLIC). Antes de cualquier
     `revoke`, hacer un **mini-análisis READ-ONLY**: barrer las policies que lo llaman y confirmar que
     ninguna `TO public` alcanzable por `anon` dependa de él (si no, el revoke cambia "RLS niega" por
     "permission denied for function"). A `anon` hoy **no le filtra nada** (devuelve NULL) → no es urgente.
   - Los 2 triggers son **inertes** (no invocables directo; el revoke no frena el disparo) → van en el
     mismo lote, sin análisis extra. Fix = `revoke all … from public, anon` (patrón mig 045), con firma.
     Ver [`_handoff/acl-prod-2026-07-27.md`](../../_handoff/acl-prod-2026-07-27.md) y el bloque `anon` de HALLAZGOS.
4. **👁️ Observar prod en uso real.** Consola/errores, Caja/Cierre/Bandeja/Propinas con datos reales,
   y que `extract-document` (modelo **Sonnet**) siga leyendo facturas bien. Hallazgos → HALLAZGOS.md.
5. **⏳ Smoke real de C3** — el email del cierre nocturno (a `<correo-del-dueño>` por la restricción
   sandbox de Resend) se manda solo al confirmarse un cierre completo.
6. **🧹 Deuda de limpieza en `main` (barrer en el PRÓXIMO pase a prod, NO suelta).** `main` todavía
   carga archivos que `staging` ya eliminó y que no aportan nada: `src/shared/api/auth.ts` (código
   muerto — confirmado 2026-07-23 que nadie lo importa) y `src/assets/{hero.png,react.svg,vite.svg}`
   (sin referencias). Aparte, `public/_redirects` (staging lo quitó porque en Cloudflare daba
   "Infinite loop"; en `main` es config de **GitHub Pages** → revisar si aplica **antes** de tocarlo).
   ⚠️ **Barrer esto modifica `main` = PASE A PROD**: sesión propia, **firma del dueño** y validación
   física; **jamás colado en un cleanup**. Solo anotado (también en `ESTADO.md §(b)`).
   📄 **Deuda de DOCS en `main` (misma regla):** la copia de **`ESTADO.md §(c)`** que vive en `main`
   sigue con los números viejos del ledger ("PROD ≤021"). Se corrigió en `staging` el 2026-07-23 con
   el resultado de la Fase A; **portarla a `main` en el próximo pase de docs a prod.**
   🔢 **✅ Deuda de MIGRACIONES en `main` — SALDADA en B2 (2026-07-27).** El rename
   **`009_user_selfsignup.sql` → `0090_user_selfsignup.sql`** se replicó en `main` por FF y el ledger de
   prod se reconcilió con `0090` (28 repairs). **`R100` cerrado** en el contrato §(b); prod ya no arrastra
   el bug de ordenamiento.

### 🟨 P2 — ESPERAN DECISIÓN O FIRMA DEL DUEÑO

1. **✅ SPEC notificación a proveedores — CONSTRUIDO Y EN PROD (2026-08-17).** Firma dada, **mig 047 aplicada**,
   Edge Fn `pago-notificar` desplegada. Lo único que queda es la **tarea de DNS** (dominio propio en Resend) +
   `RESEND_API_KEY` → movido a **P0 §2**. La Fase B (saldo a favor, migs 053/054) también entró en el mismo pase.
2. **🖊️ Edición de propinas en Historial por CAJERO** con autorización de gerencia — FIRMADO
   2026-07-17, sin construir. Patrón mig 045 `requireManager`. **Plata-adyacente → revisión estricta.**
3. **🖊️ Foto de comprobante obligatoria al pagar propina** — firmado, DIFERIDO. Toca
   `pagarPropina`/`propinaPago.ts`.
4. **🖊️ `propina-pool`** (rama, sin merge) — ¿la propina de tarjeta/SINPE va al mismo pool que la de
   efectivo o separada?
5. **🖊️ Reconciliación prod-vs-Excel.** **Ahora es viable**: el pozo da **UN número por día**, que es
   exactamente lo que el Excel del dueño tiene enfrente. Antes no había con qué comparar.
6. **✅ Hora-CR en bordes de período — RESUELTO Y EN PROD.** `monthRangeBounds` (`dateRange.ts`) acota
   `created_at` a **T06:00:00Z = medianoche de Costa Rica**; helper compartido por ReporteMensual + InvFoodCost.
   Impacto medido en el borde Jul/Ago 2026: 7 movimientos de caja (₡122.544,37) y 3 de mercadería pasaron al mes
   correcto. **Queda pendiente barrer el resto de las queries de plata** (P&L / `finance.ts`) con el mismo helper.
7. **🖊️ SALARIOS — firma por FASE.** El SPEC está firmado a nivel diseño, pero **cada fase toca dinero y/o
   esquema** ⇒ necesita firma propia antes de aplicar (0 → 1 → 2 → {3,4} → 5).
8. **🖊️ Decisión Etapa 2 de la Bandeja** (entrada foto-primero 100% dentro de Caja Diaria, hoy
   diseñada sin código) — construir **solo si** tras usar la Etapa 1 en prod sigue haciendo falta.
9. **🖊️ Ventas · re-ingesta del `01` → ROSAURA (POST go-live, con firma; NO ejecutar antes).** El `01` salió de
   `LOGINS_SISTEMA` (`f998e51`/`5343856`), pero eso decide `registrado_por` al INGESTAR: lo ya guardado no cambia.
   Medido en prod y staging (2026-10-29): **450 tickets del `01` marcados `sistema` = ₡19,06M** (2025-01-01 →
   2025-09-21). Plan: (1) actualizar los **DOS agentes** de la PC del PoS (`C:\satori\satori-app` hoy en `14bd278`
   y `C:\satori\satori-app-prod` hoy en `4d3513a`) a la versión con el cambio; (2) re-correr el backfill
   `--desde 2025-01-01 --hasta 2025-09-21` en los dos entornos (re-enviar no duplica: upsert por factura);
   (3) verificar por SQL que esos tickets pasan a `registrado_por='salonero'`, `salonero_login='01'`.
   Límite conocido: los **2.729 tickets `sin_pedido` del `01` (₡89,9M)** no tienen pedido en el PoS → el ranking
   por factura no puede atribuirlos a nadie (por diseño); sí le quedan a ROSAURA en las lentes por línea.
10. **✅ CERRADO (2026-10-29) · Ventas · tarea «Satori PoS Bridge PROD» arranca sola.** El 29/10 no había
   arrancado tras un reinicio (última ejecución 1999 / `0x41303`); la config era idéntica a la de staging y la
   hipótesis era que se registró después del último reinicio. **Validado:** reinicio de la PC el 29/10 a las 13:39 →
   las DOS tareas arrancaron solas (`LastTaskResult` 267009 = Running). En prod `pos_ndf_cursor.last_poll_at` =
   13:56:19 CR (posterior a 13:40), `last_error` null; staging igual (13:55:16, sin error).

11. **🖊️ Ventas · versionar `ingest-ndf` en `main` con `supabase/config.toml` (POST go-live, estudiar aparte).** En
   el release a prod (PR #13, merge `9ada841`, 29/10) la carpeta `supabase/functions/ingest-ndf/` quedó AFUERA a
   propósito: prod tiene la integración GitHub/Branching de Supabase atada a `main`, que despliega las funciones que
   cambian con `verify_jwt=true` por defecto (no hay `config.toml`), y el agente solo manda `x-ingest-secret` → 401.
   Hoy la función corre en prod como v1 desplegada a mano (`verify_jwt=false`) y su código vive en
   `integracion/analitica-staging`. Antes de traerla a `main`: estudiar qué más sincroniza un `config.toml` en la
   rama de producción (auth, API, otras funciones), declarar las 5 funciones con su `verify_jwt` actual
   (monthly-report true desde SEC-02 (06/11; false era lo de antes) · extract-document true · cierre-email true · pago-notificar true · ingest-ndf false) y
   validar en un proyecto aparte. Con firma.

12. **🖊️ Ventas · merch de mostrador (familia 21) en una categoría propia (decide el dueño).** Hoy una remera
   vendida en la caja va a «salón» en el PoS (canal real del pedido) y a «delivery» en el .xls (venta de caja sin
   10% de servicio) — p. ej. factura 111584, 03/10, ₡14.000. Propuesta: canal/categoría «mostrador» para merch
   (familias 21/23/24/26/27), fuera de salón y de delivery. Sin construir hasta la decisión.

### 🟦 P3 — LEJOS / BLOQUEANTE

1. **🚧 PILAR — arquitectura de sesión/auth escalable y multi-tenant.** **Bloquea el GRAN PASE del
   PoS** a prod (~10 dispositivos concurrentes; hotelería/franquicias).
2. **🧾 FE-CR** (factura electrónica real de Costa Rica) — hoy solo estructura SIM en staging.
3. **🧪 Gran pase del PoS** a prod — proyecto aparte, detrás del PILAR.

### ⛔ Fuera de alcance (no reabrir sin firma nueva)

- **Tier 1 — monto-on-modify desde Revisión: DESCARTADO por el dueño.** La Revisión **no** modifica caja.
- **El SOP interino de recategorizar un pago de proveedor a `Caja Fuerte`: RETIRADO.** Era el parche
  manual al bug que el pozo eliminó de raíz. **No aplicarlo más.**
- **Re-diagnosticar el flake TZ de los tests: MUERTO.** Los fixtures usaban `new Date().toISOString()`
  (UTC) contra un filtro con `todayCR()` → 5 tests fallaban solo de noche. Corregido a `todayCR()`.

---

## 📚 Referencia histórica (secciones de abajo)

> Lo que sigue es el **registro histórico** de las sesiones 2026-06-22 → 2026-07-03 (RCAs, el plan viejo de "PASE A PROD" y las prioridades previas, ya cumplidas o subsumidas por el pase único). Se conserva como contexto de ingeniería. **El backlog vigente es el de arriba (P0–P3).**

---

### 🗄️ (histórico) PASE A PROD — PLAN DE LA SESIÓN ANTERIOR — ✅ EJECUTADO 2026-07-04

> **✅ CÓMO SE EJECUTÓ REALMENTE (vs este plan):** NO fue cherry-pick FF-only de los 10 commits (conflictúan — la ola edita archivos que main no tenía). Se **portó el CONTENIDO** de los archivos de staging a la rama `prod/pase-ola-2026-07` sobre `main`, **excluyendo el PoS**, y se hizo **FF a main** (`92c0831`). Las **migs 038–045 se aplicaron a prod out-of-band vía Management API curl** (`db query --linked` colgaba) **SIN** la reconciliación previa del ledger (el paso 1 quedó como deuda P1, no bloqueó). Secret Sonnet ✅. Sinceramiento USD y smoke físico → **quedaron pendientes (P0)**.
>
> **Plan original (histórico):** llevar toda la ola `a4b1be3..ddb1c08` de `staging` a `main`/PROD, en orden, sin romper nada. **Guardrails de siempre:** nada a `main` sin orden explícita, **NUNCA `staging`→`main` en bloque** (solo cherry-pick FF-only, en orden), sagrados intactos, build+tests verdes por commit, y el **RITUAL del link** antes de cualquier comando de base (`cat supabase/.temp/project-ref` → `hwiatgicyyqyezqwldia` para staging; para prod, confirmar `yiczgdtirrkdvohdquzf` a conciencia y con doble check).

**Los 5 pasos (en este orden):**

1. **🔴 Reconciliación del ledger de migraciones — ANTES de aplicar nada nuevo a prod.** En staging, `schema_migrations` tiene 022–038 pero **039–045 se aplicaron out-of-band** (039 dashboard, 040–044 `db query`, 045 `db query --linked`), y arrastra 009 (drift) + 035 (fantasma, solo en `propina-pool`). `db push` se frena por 009/035. Hay que decidir cómo queda el ledger de **prod** (que hoy está en ≤021) para que las migs nuevas entren limpias. Sesión de reconciliación primero, o al menos su plan firmado. **Sin esto, aplicar migs a prod es a ciegas.**
2. **Cherry-pick FF-only de la ola a `main`, en orden** (`a4b1be3` → `4fddc5e` → `46ab5c6` → `86739f5` → `a628dbf` → `d5c8138` → `2784d93` → `e959fe5` → `a0e361c` → `380cb9a` → `ddb1c08`). Recordar que gran parte de la ola **depende del esquema 038–045** (Revisión, cascada, autorización por contraseña) → el código no funciona en prod sin las migraciones aplicadas. Evaluar si el pase de código y el de esquema van juntos o el esquema primero.
3. **Aplicar migraciones 038–045 en PROD** (con el resultado del paso 1). Verificar cada una; `verify_manager_password` (045) es SECURITY DEFINER — revisar grants/`revoke` como en staging.
4. **Replicar el secret `ANTHROPIC_MODEL=claude-sonnet-4-5`** en el proyecto Supabase de **prod** (`supabase secrets set --project-ref yiczgdtirrkdvohdquzf ANTHROPIC_MODEL=claude-sonnet-4-5`). Hoy solo está en staging; mejora la lectura de facturas (validado por el dueño). Reversible al instante (env var).
5. **Sinceramiento USD de Caja Fuerte en prod:** repetir el ajuste inicial (los −$2678 son espejo de staging) con el **conteo físico USD del día del pase** (Movimientos → Ingreso · Otro CF, USD = físico − saldo ledger, ₡ = 0). Recién la fórmula USD firmada empieza a cuadrar desde ese punto.
6. **Verificar el deploy vivo:** `version.json` de GitHub Pages = el `main` nuevo, y smoke físico con la dueña.

> **Ojo con el secret Sonnet:** es infra fuera del repo, no viaja con el cherry-pick. Fácil de olvidar. Anotarlo como checklist aparte del git.

---

### ★ (histórico) PENDIENTES NUEVOS — por prioridad (previos al pase)

> **Nota:** el pase a prod YA se ejecutó (2026-07-04). El backlog vigente está arriba (**P0–P3**); esta sección se conserva como contexto previo.

> **🆕 DIFERIDOS CON DECISIÓN (2026-07-03):**
> - **Foto de comprobante obligatoria al pagar propina** — firmado, pero **fuera de scope de la ola** (deliberadamente no se metió en propinas-vía-real). Pase siguiente, con firma. Toca el flujo de `pagarPropina` / `propinaPago.ts`.
> - **Tier 1 (monto-on-modify desde Revisión) — DESCARTADO por la dueña.** La decisión firmada es que la Revisión de inventario **no modifica la caja** (no reescribe montos del `cash_movement`). No reabrir sin nueva firma.

> **✅ HECHO (sesión previa 2026-06-28) — Hallazgo B + estabilización del render de Propinas PORTADOS A PROD** (`a14da50`, cherry-pick selectivo `52d26b9`+`a14da50`; deploy verde, `version.json.commit=a14da50`). El **bug prod-down de Propinas** quedó cerrado en prod; B también. Matemática intacta (`calcTurno` byte-idéntico, payout idéntico), validados en staging. Smoke en prod pendiente del OK de la dueña. **Nota:** la "Ola 2 — Bandeja Etapa 1 + migs 038/039" que este backlog viejo pintaba como próximo foco quedó **subsumida** por el pase único de la ola 2026-07-03 (que incluye 038–045 y todo el código de unificación ya construido).

> **✅ Cerrado el 2026-06-28 (cont.):** (a) **portar el `.gitignore` de `supabase/.temp/` a main** — hecho (`52d1475`, FF; un clon fresco de main ya no arranca en prod); (b) **bumpear las GitHub Actions a `@v5`/Node 24** — hecho en main (`52d1475`) y staging (`3b821f0`); deploy verde y warning de Node 20 desaparecido; `deploy.yml` byte-idéntico entre main y staging.

1. **🟡 [opcional, no bloqueante] Prueba cross-user del IDOR en prod.** Confirmar que un usuario con rol **fuera de caja** (sin acceso por RLS de storage, mig 016) recibe **`403` "Sin acceso al documento"** al pedir el documento de otro. El cierre ya está fundamentado en código + RLS + lectura física OK con rol de caja; esto es cinturón-y-tiradores.
2. **🟢 [deuda menor, aparte] Subir el `node-version: 20` del build a Node 22 (LTS).** Las **acciones** del workflow ya están en Node 24 (`@v5`); lo que queda es el **`node-version: 20`** del paso de build (`deploy.yml`, dentro de `setup-node`) — es el Node del **toolchain del build de prod**, por eso va en su propio cambio (no se metió con el bump de acciones). Node 20 se retira de los runners el 16-sep-2026; `setup-node` igual lo baja, así que no rompe, pero conviene subirlo. Cambio de CI, sin runtime de la app.
3. **🟡 [pendiente conocido, ajeno a este operativo] Check "Supabase Preview" del GitHub App en rojo crónico.** Sale `failure` en **todos** los commits de main (idéntico en `a0d9f0d` / `1788520` / `52d1475`) — es **pre-existente**, no lo causa ningún cambio de esta sesión. Lo que importa para validar un deploy a prod es `build` + `deploy` (GitHub Pages) y `Cloudflare Pages`, que sí dan verde. Mirar aparte: parece **config/secret del GitHub App de Supabase branching**, no código del repo. Si un cambio toca `supabase/` (migraciones/functions/config), recién ahí investigar si es propio.

> **🛠️ Nota de proceso (aprendizaje 2026-06-28):** una rama de prep destinada a FF a `main` tiene que sentarse **directo sobre `origin/main` actual**. Si `main` avanzó desde que se creó la rama (otro pase entró), hay que **`git rebase origin/main` ANTES del FF** — si no, el diff muestra reversiones espurias y `git merge --ff-only` falla. Si la rama ya estaba pusheada, tras rebasar: `git push --force-with-lease=<rama>:<OLD_SHA>` (**nunca** force-push a `main`). Pasó esta sesión con la rama del untrack de `.temp/` (se creó del main viejo `a0d9f0d`; main avanzó al bump `1788520`; se rebasó antes del FF).


Estado (baseline del handoff 2026-06-26 — **hoy prod = `main` `52d1475`** = `a0d9f0d` (IDOR alineado) + Actions `@v5` + untrack de `.temp/`, ver bloque superior): **PROD (`main`, entonces `79d8004`) ya tenía las OLAS 1 y 1.1 de estabilidad + el fix de la PANTALLA NEGRA del bootstrap + la
durabilidad de `createDayMovement` (todo ✅ validado físicamente) → la app vuelve a ser usable sin cuelgues.** main = capa de
inteligencia + fix SW viejo + fix fechas-borde + canario Realtime/candado + **Ola 1** (saga Realtime/suspensión + durabilidad
de escritura de caja, SIN diag) + **Ola 1.1** (timeout/abort del flush del outbox) + **fix PANTALLA NEGRA** (`5f22754`) +
**🆕 durabilidad `createDayMovement`** (FF `5f22754`→`79d8004`). STAGING (**`69d7749`**) = todo el PoS + Bandeja Etapa 1 + esos fixes + la saga
Realtime/suspensión + durabilidad de caja + flush del outbox con tope + auth-recovery (mergeado) + switch de diag solo-staging
(`[rt-diag]`) + IDOR de `extract-document` cerrado (`c38a252`) + borrado de caja → cascada de inventario (mig 039)
+ **🆕 esta sesión (2026-06-26): esquema 040–043 de la unificación APLICADO a la base de staging** (vía `db query`, no en `schema_migrations`; archivos ✅ **MERGEADOS a staging** `63ca7ce`) + **entorno de tests DOM** (happy-dom+RTL, smoke anti-loop). **🆕 El IDOR ya pasó a prod (2026-06-28).** **Pendiente de pase a prod:** la mig 039 (cherry-pick sobre main limpio, con firma). Auth-recovery quedó **DIFERIDO** (gate >1h pasó; ya mergeado — §0-bis).
Guardrails de siempre:
**nada a `main`/PROD sin orden explícita, DDL solo migraciones aditivas, sagrados intactos** (`cashUtils`,
`tipCalculations`, `computeTotals`, cierres, cobro/vuelto, `posFiscal`), builds+tests+eslint verdes por commit.
Estado completo → [ESTADO.md](../../ESTADO.md) · Fases → [ROADMAP.md](../../ROADMAP.md) · Hallazgos de auditoría → [HALLAZGOS.md](../../HALLAZGOS.md) ·
RCA Realtime → [docs/rca/2026-06-22-realtime-suspension.md](../../docs/rca/2026-06-22-realtime-suspension.md) · RCA auth → [docs/HANG-RCA-2.md](../../docs/HANG-RCA-2.md).

Marcadores: ✅ hecho · 🖊️ espera FIRMA/DECISIÓN de la dueña (plata) · 👁️ espera VALIDACIÓN FÍSICA ·
🟢 ingeniería lista para arrancar · 🔴 bloqueante / urgente.

> **Ya resuelto y EN PROD:** SW viejo (`fde9264`), fechas de borde de mes (`ff836a0`), y el canario
> Realtime/candado de auth. Eran las tres causas viejas del "se traba". **La causa NUEVA (Realtime tras suspensión
> profunda) + la durabilidad de escritura de caja + el timeout/abort del flush del outbox YA ESTÁN EN PROD y validadas
> físicamente** vía **OLA 1 (`2358f6c`)** y **OLA 1.1 (`ead4727`+`483d29c`)** — la cola del outbox drena sola. **🆕 También
> EN PROD: el fix de la PANTALLA NEGRA del bootstrap** (`5f22754`, ✅ validado físicamente) **y la durabilidad de
> `createDayMovement`** (`79d8004`, ✅ validada). **🆕 EN PROD (2026-06-28): el prerequisito de seguridad #1 (IDOR en
> `extract-document`) quedó CERRADO en producción** (versión segura desplegada al Supabase de prod + `main` alineado
> `a0d9f0d`; smoke `401`; lectura física OK con rol de caja). En staging sigue además la integridad borrado→inventario
> (mig 039, validada end-to-end por la dueña). **El foco AHORA es la OLA 2: Bandeja Etapa 1 + mig 038 a prod (§1)** — el
> IDOR **ya no bloquea y ya está en prod**; lo que falta pasar con la Bandeja es la mig 039.

---

### ★ PRÓXIMO (2026-06-26) — construcción del módulo de unificación Bandeja↔Caja

El **diseño** (SPEC firmado) y el **esquema** (migraciones 040–043) ya están: las 4 fueron **firmadas y aplicadas a la
base de staging** vía `supabase db query` (NO `db push` → no en `schema_migrations`; archivos ✅ **MERGEADOS a
staging** `63ca7ce`). Decisión **OPCIÓN A** firmada: `accounting_entries` es
auditoría/reversión, **no alimenta el P&L** (ver SPEC §19). Lo que sigue:

1. **🟢 PRIMER PASO — regenerar los tipos TS contra staging.** Ya existen en la base `accounting_entries`,
   `inventory_review_task`, las RPCs (`post_accounting_entry`, `complete_inventory_review`, `discard_inventory_review`,
   `unif_on_cash_movement`) y las 3 columnas de `cash_movements`. ⚠️ **RITUAL del link primero** (ver abajo y HALLAZGOS):
   confirmar `cat supabase/.temp/linked-project.json` → ref `hwiatgicyyqyezqwldia` ANTES de cualquier comando de Supabase.
2. **🟢 Construir F3–F5 del SPEC:** módulo de Inventarios (cola + completar revisión vía `complete_inventory_review`),
   el **"Agregar" único** en Caja Diaria con clasificación advisory, y la cascada extendida en la UI.
3. **✅ RESUELTO — archivos `040–043*.sql` MERGEADOS a `staging`** (`63ca7ce`): el repo ya es **fiel** al esquema de la base
   (sin drift archivo↔base).

> 🛑 **RITUAL OBLIGATORIO antes de CUALQUIER comando de base** (aprendizaje crítico de esta sesión, ver HALLAZGOS.md):
> `cat supabase/.temp/linked-project.json` → el `"ref"` DEBE ser `hwiatgicyyqyezqwldia` (staging). El CLI estaba
> **enlazado a PROD** (`yiczgdtirrkdvohdquzf`) sin avisar; lo cazó el guardrail. Nunca correr DB sin confirmar el ref.

#### DIFERIDOS (sesiones dedicadas, no bloquean lo de arriba)
- **Reconciliación del ledger de migraciones** (009 drift · 035 fantasma en `propina-pool` · 039 dashboard · 040–043 por
  `db query`): `db push` se frena por 009/035; NO usar `push`/`repair` hasta una **sesión dedicada de infraestructura**
  (resolver 035/`propina-pool` primero). Todo es idempotente. Ver ESTADO §d.
- **Auth-recovery** (§0-bis): DIFERIDO; su **precondición — el Hallazgo B (drain del outbox en `SIGNED_IN`) — quedó ✅ resuelta y 🆕 EN PROD** (`a14da50`). Si se retoma, ya no está bloqueado por B.
- **Riesgo latente `/caja` + Cmd+Shift+R** → ya registrado (RCA en la rama `rca/caja-hardreload-hang`, sin mergear); redirige a `/login` ~20s,
  recuperable. No bloquea el módulo nuevo. (No re-investigar salvo que la dueña lo priorice.)

---

### 0. ✅ RESUELTO esta sesión — Realtime tras suspensión profunda (máquina de 3 estados + gateo + endurecimiento)

`ensureRealtimeHealthy` (en `src/shared/api/supabase.ts`) quedó rediseñada como **MÁQUINA DE 3 ESTADOS** y **validada
físicamente** en el staging desplegado. **Ya NO es un pendiente** — queda acá como referencia para la Ola 1 (pase quirúrgico, §1).
- **`ONLINE_SUBSCRIBED`** (token fresco CONFIRMADO) → `setAuth` + revive socket si cayó + **única** emisión de `rt:healthy`.
- **`OFFLINE_WAITING`** (red zombi / refresh colgado) → NO emite, renueva el TCP, reintenta con backoff (3s→30s, un único timer).
- **`SESSION_EXPIRED`** (solo si `refresh.error`) → NO toca el socket; deja actuar el deslogueo declarativo.

**Regla madre cumplida:** nunca `rt:healthy` ni re-suscribir sin token fresco confirmado; ningún camino en loop. Esto
mató el **loop `InvalidJWT`** del viejo emit-on-timeout (`63ef0bb`). Encima: **gateo del emit** (flag `healthyAwaited`:
emite solo si hay recuperación pendiente → arregla la regresión de arranque) y **endurecimiento de `SESSION_EXPIRED`**
(`getSession→null` transitorio del arranque ya no desloguea; árbitro único = `refresh.error`) — `3a0fd20`.
**Validado con `window.__satoriDiag`:** `armZombie`→`OFFLINE_WAITING` + backoff sin loop ni `InvalidJWT`; `disarm`→`ONLINE_SUBSCRIBED`
emite y recupera a SUBSCRIBED; **arranque sin cascada CLOSED**; **foco rutinario → `setAuth` SIN emit**. `useRealtimeRefetch`
byte-idéntico (su contrato no cambió). Cronología → **`docs/rca/2026-06-22-realtime-suspension.md`** + `ESTADO-ARCHIVO.md` (2026-06-24).

---

### 0-bis. ✅ Auth-recovery — el loop `OFFLINE_WAITING` tras suspensión LARGA (MERGEADO en staging · DIFERIDO)

La máquina de 3 estados (§0, EN PROD) cubría el caso validado, pero **quedaba un modo de falla distinto**: tras una
suspensión **larga**, `getSession`/`refreshSession` **no vuelven** (el fetch interno queda sobre el socket zombi) y
`classifyRealtime` caía en `if (!sessionRead) return OFFLINE_WAITING` **sin escape** → loop eterno, el token no se
refresca y **el outbox no drena**. **El primer intento (bajar el lock 10s→5s, `ccef5f1`) fue un RED HERRING:** el escape
`no adquirido` disparó **0 veces** en TODOS los logs (incl. suspensión real ~4h) → el cuelgue es el fetch de auth, no la
adquisición del lock. Queda como hardening inofensivo.

**Fix real (client-side, solo staging):**
- `e0df9ae` — contador de timeouts consecutivos de `getSession`; tras **N=3** → `SESSION_EXPIRED` + `signOut({scope:'local'})`
  → `/login` → reingreso → el outbox drena (el signOut local NO toca el IndexedDB del outbox).
- `14e4546` — `signOut` SOLO en el path forzado (`forced:true`); el `refresh.error` vuelve a su comportamiento original
  (sin logout espurio) + **latch one-shot** (se limpia con sesión fresca en `onAuthStateChange`) → mata el ping-pong.

> ✅ **ESTADO CORREGIDO (2026-06-26):** está **MERGEADO en staging** (no vive "solo en una rama") y el **gate de
> suspensión real >1h PASÓ** — validado físicamente por la dueña: **la app desplegada se recupera sin este fix** → queda
> **DIFERIDO (posiblemente innecesario)**, NO es un pendiente bloqueante. **Si se retoma**, su precondición — el
> **Hallazgo B** (drain del outbox en `SIGNED_IN`) — **ya está ✅ CERRADA en staging** (`492eaa5`, ver PRIORIDAD 2). El lock `ccef5f1` fue red
> herring (hardening). Diagnóstico → **`docs/HANG-RCA-2.md`**.
> 🔧 **Identidad de build = `{base}version.json`→`.commit`**, NO un hash de chunk.

---

### 0-ter. ✅ PANTALLA NEGRA (splash 祭 eterno tras suspensión / cold-launch) — RESUELTO y EN PROD (`5f22754`)

**Causa raíz (capa de ARRANQUE, NO realtime):** en `useAuth.tsx` el bootstrap llamaba `getSession()` **y** `loadProfile()`
**sin tope**; sus `.finally(setLoading(false))`/`await` solo corren si la promesa SETTLEA → sobre el socket zombi se
colgaban → `loading` quedaba `true` para siempre → splash negro. Ningún fix de realtime tocaba esta capa de arranque
(Hallazgo A; por eso fallaba hace una semana). **Fix (3 commits sobre `692055d`):** `0adf30e` getSession con `withTimeout`
(→/login al vencer ~8s) · `f0f8127` loadProfile con `withTimeout`+1 reintento + `PrivateRoute` corta perfil nulo ·
`8bed794` `PublicRoute` exige `user&&profile` (corrige un LOOP `/`↔`/login` que introdujo `f0f8127`). Palanca de diag
`ee5878a` (`__satoriDiag.armBootHang('getSession'|'loadProfile')`, solo-staging). **✅ VALIDADO en staging** (determinístico
con `armBootHang` + natural; Service Worker Clients mostró `…/login`; build prod EXIT 0 + 138/138 tests).

> 🚀 **YA EN PROD** (`main` `5f22754`, FF `483d29c`→`5f22754`, commits `a1342c8`+`fd2755c`+`5f22754`): deploy confirmado
> por `version.json.commit=5f22754`. ⏳ **VALIDACIÓN FÍSICA EN DISPOSITIVO PENDIENTE** — la dueña la hace en el restaurante;
> NO marcar validado hasta su OK.
>
> ### ⚠️ RECETA DE PROD (registrada para NO redescubrirla) — NO es "cherry-pick de los 3 y listo"
> Cherry-pickear `0adf30e`+`f0f8127`+`8bed794` sobre `main` da **1 conflicto + 1 build break**. Receta correcta =
> **esos 3 commits + DOS `export` en `src/shared/api/supabase.ts`**, nada más:
> 1. **Conflicto en `withTimeout`:** quedarse con el **cuerpo de MAIN** (`_label`, SIN traza/`console.warn`) **+ `export`** →
>    `export const withTimeout = <T>(p: Promise<T>, ms: number, _label: string, fallback: T) => {`. **NO** la versión de
>    staging (la que dice "y deja rastro en consola" / usa `label` + loguea).
> 2. **Build break:** `useAuth.tsx` importa `withTimeout` **y** `AUTH_OP_TIMEOUT_MS` (en main existen pero NO exportados) →
>    `export const AUTH_OP_TIMEOUT_MS = 8_000` (sin cambiar el valor). En staging el `export` venía de `ccef5f1` (lock
>    10s→5s, **red herring que NO va a prod**); en el hotfix se exporta a mano sin traerlo.
> **NO traer** `ee5878a` (palanca `armBootHang`) ni `ccef5f1` (lock). Verificado: build prod **EXIT 0**, **vitest 42/42**,
> dist sin diag, diff = **4 archivos (+205/−11)**.

---

### 0-quater. 🆕 RESUELTO esta sesión (2026-06-26, SOLO en staging) — IDOR de `extract-document` + integridad borrado→inventario

**(1) IDOR de la Edge Function `extract-document` — CERRADO** (`c38a252`, desplegado a staging Supabase, **validado los 2 lados**).
Bajaba del bucket privado `documents` con la `service_role` **sin verificar al llamante** → cualquiera con la URL bajaba
cualquier factura; CORS `*`. Fix (contrato `{ image_path }`→`{ documentos[] }` intacto): exige `Authorization` (→`401`),
cliente con **ANON key + ese token** (aplica RLS), `auth.getUser()` (→`401`), **download con ese cliente** (no service_role) →
RLS de storage de mig 016 es el portón (→`403`); CORS por **allowlist** (`https://cachosatori.github.io` +
`https://satori-staging.pages.dev`). Validado: positivo (extracción en bandeja OK) + negativo (`curl` sin Authorization → `401`).
**Era el prerequisito de seguridad #1 de la Ola 2.** **🆕 ACTUALIZACIÓN 2026-06-28: ya pasó a PROD** — la versión segura se desplegó al Supabase de prod (`functions deploy --project-ref yiczgdtirrkdvohdquzf`) y `main` quedó alineado (`a0d9f0d`, byte-idéntico a staging); smoke `401` + validación física (lectura OK con rol de caja). Pendiente OPCIONAL: prueba cross-user (→ `403`).

**(2) Borrado de caja → cascada de inventario + auditoría — mig 039 + RPC** (`82d55cd`+tipos `a3dfacf`, **validado end-to-end
por la dueña**). Antes `inventory_movements.cash_movement_id` era `ON DELETE SET NULL` (mig 017) → al borrar el `cash_movement`
de una factura su inventario quedaba **huérfano** (inventario inflado + asientos duplicados al recargar). Ahora corre por la RPC
**`delete_movement_cascade(p_movement_id, p_note)`** (SECURITY DEFINER, 1 transacción): valida owner/manager, snapshotea,
audita en `movement_deletions`, borra inventario ligado + movimiento; idempotente. App: `deleteCashMovement(id, note)` enruta
TODO por la RPC, **requiere conexión** (offline BLOQUEA, NO encola un borrado parcial), **nota obligatoria** + `requireManager()`
en CashMovimientos y CashTurno. Test `cash.cascade.test.ts`. NO toca sagrados.

> ⚠️ **mig 039 aplicada por el SQL editor del DASHBOARD** (firma de la dueña), NO por `db push` → **no quedó en
> `supabase_migrations.schema_migrations`**. Un futuro `db push` la verá pendiente y la re-aplicará: es **idempotente**, no
> rompe. Discrepancia de ledger junto con la **035** (ver ESTADO §d).
> 🖊️ **SUB-DECISIÓN ABIERTA (a probar):** al borrar una factura se va movimiento + inventario, pero la **FOTO/documento queda**.
> ¿Borrarla también para poder **recargar la factura sin que el dedupe por hash la frene**? Decisión de la dueña.

---

### ★ PRIORIDAD 1 (pases a prod pendientes) — integridad mig 039 (+ auth-recovery diferido)
> ✅ La **PANTALLA NEGRA** (`5f22754`, §0-ter), **la durabilidad de `createDayMovement`** (`79d8004`) **y 🆕 el IDOR de
> `extract-document`** (desplegado al Supabase de prod + `main` alineado `a0d9f0d`, 2026-06-28) **ya pasaron a prod,
> validados** — salen de esta lista.

Cada pase es **NUEVO desde `main`**, NUNCA mergear `staging`→`main` en bloque; verificación: `VITE_APP_ENV=production npm run build`
EXIT 0 + suite verde + ritual de identidad `{base}version.json`→`.commit`; firma de la dueña. Orden lo decide la dueña:
1. **🆕 Integridad borrado→inventario** (`82d55cd` código + **mig 039 sobre la BASE de prod**, hoy NO aplicada) — pase de
   código por pase quirúrgico + aplicar la mig 039 en prod, con firma. La 039 es idempotente (ver nota §0-quater).
2. **Auth-recovery** (`e0df9ae`+`14e4546`) — **DIFERIDO, NO bloqueante** (§0-bis): el gate de suspensión >1h **pasó** y la app
   se recupera sin él → posiblemente innecesario. Su precondición — la **PRIORIDAD 2** (drain del outbox en `SIGNED_IN`) —
   **ya está ✅ cerrada en staging** (`492eaa5`). No es candidato de pase salvo que reaparezca el síntoma. Client-side, sin migración.

> ✅ **El IDOR de `extract-document` ya NO está en esta lista — pasó a prod el 2026-06-28** (ver §0-quater).

### ★ PRIORIDAD 2 — ✅ RESUELTO Y EN PROD — Hallazgo B: drain del outbox en `SIGNED_IN` (PLATA)
**CERRADO en staging y 🆕 PORTADO A PROD** (`a14da50`, cherry-pick `52d26b9`; smoke en prod pendiente del OK de la dueña). Origen: `492eaa5`, rama `fix/outbox-flush-on-signin`, mergeada por FF; client-side, **sin migración**. Antes
`outbox.ts` flusheaba por `'online'` / arranque / un backoff que se apaga con la cola vacía; faltaba el disparo en
`SIGNED_IN`/re-login → "el outbox drena al reloguear" (premisa del fix de auth-recovery, §0-bis) no estaba garantizado. **Fix:**
`initOutbox` engancha `onAuthStateChange` y, vía el predicado exportado `shouldFlushOnAuthEvent` (SOLO `SIGNED_IN`;
`TOKEN_REFRESHED`/`INITIAL_SESSION`/`SIGNED_OUT` no drenan), replica el patrón del handler de `online` (reset de backoff +
`autoFlush`, **no** `flushNow` directo); guard `outboxWired` contra doble-registro. **NO** toca el `onAuthStateChange` global de
`supabase.ts` ni `flushNow`/`supabaseExecutor`. +4 tests del gateo; build prod **EXIT 0** + 155 verdes. ⏳ Validación física
pendiente (es plata). → **desbloquea la precondición del auth-recovery**. Detalle → [HALLAZGOS.md](../../HALLAZGOS.md) §B.

---

### 1. 🟢 PLAN DE PASE A PROD — OPCIÓN A de la dueña: ESTABILIDAD primero, en 3 OLAS — **Ola 1 y 1.1 ✅ HECHAS**
**Principio:** la **estabilidad (Olas 1 + 1.1) fue ANTES que cualquier feature** y **ya está en prod, validada**.
⚠️ **Staging está ~143 commits y ~16 migraciones adelante de main → NUNCA mergear `staging`→`main`; a prod se va por
_cherry-pick selectivo_.** Hacer las olas EN ORDEN → **la SIGUIENTE es la Ola 2**.

#### Ola 1 ✅ HECHA (en prod `2358f6c`, validada físicamente) — pase QUIRÚRGICO de estabilidad a MAIN
**Qué se hizo:** cherry-pick/port de la **cadena de la saga Realtime** (worker:true + blindaje por timeout + máquina de 3
estados + gateo del emit + endurecimiento `SESSION_EXPIRED`) **+ la durabilidad de escritura de caja (§0.2)**, SIN el PoS,
sin la Bandeja, sin migraciones (client-side puro). **La instrumentación se borró por prefijo:** logs `[rt-diag]` +
módulo `realtimeReproSwitch` fuera de main; tree-shaking confirmado (grep del dist de prod por `__satoriDiag|rt-diag|armZombie`
→ VACÍO). En `staging` el diag sigue activo por diseño. Caja/propinas/ventas de vuelta en prod **sin cuelgues**.

#### Ola 1.1 ✅ HECHA (en prod `ead4727`+`483d29c`, validada físicamente) — timeout/abort del flush del outbox
**Qué se hizo:** las 5 llamadas de red del `supabaseExecutor` (`src/shared/offline/outbox.ts`) envueltas en
`withWriteTimeout` + `.abortSignal()` (mismo patrón que `cash.ts`), con **GUARDARRAÍL DE PLATA**: un timeout devuelve
`'retry'`, NUNCA `'fatal'` (fatal borra la op de la cola = pago perdido). **La cola del outbox drena sola tras suspender
la máquina** (antes el flush quedaba colgado en "por sincronizar" sobre el socket TCP zombi). Tests en `outbox.test.ts`.

#### Ola 2 🟢🖊️ — (SIGUIENTE foco de features, tras la estabilidad ya pasada) — Bandeja ETAPA 1 a prod con la mig 038
**Qué:** la **Etapa 1** (bandeja unificada `/inbox`, foto+IA Claude, enlace proveedor↔caja, visibilidad de pendientes)
**ya está construida y validada en staging** — esta ola la **activa en prod**. Da **foto+IA real sin construir nada nuevo**.
Es **esquema → firma de la dueña** (mig 038). ⚠️ **A verificar al planearla:** si la **mig 038 / la Etapa 1 se separan
limpio de las migraciones del PoS (022–037)** o vienen acopladas (define si se puede pasar la Bandeja sin arrastrar el PoS).
> ✅ **PREREQUISITO DE SEGURIDAD #1 — CERRADO EN PROD (2026-06-28, §0-quater):** el **IDOR en `extract-document`** ya
> está corregido **y desplegado en el Supabase de prod** + `main` alineado (`a0d9f0d`). **Ya NO es un pendiente de la Ola 2:**
> la Bandeja puede subir a prod sin arrastrar este fix (ya está allí). Pendiente OPCIONAL: prueba cross-user (→ `403`). Detalle → [HALLAZGOS.md](../../HALLAZGOS.md).

#### Ola 3 🔲 — (cuando la base esté sólida y probada) — CONSTRUIR la Bandeja ETAPA 2
**Qué:** entrada **foto-primero 100% dentro de Caja Diaria** — hoy **🔲 DISEÑADA, SIN código** (no hay nada en
`src/modules/cash` ni `inbox`). Se construye **solo si** tras usar la Etapa 1 sigue haciendo falta.
> **🖊️ DECISIÓN ABIERTA de la dueña (define si la Ola 3 se hace):** *¿la Bandeja **Etapa 1** (unificada con IA, ya lista
> y validada) ALCANZA, o se necesita la **Etapa 2** (integración foto-primero dentro de Caja Diaria, a construir)?*

#### 🆕 PRÓXIMO PROYECTO — SPEC de la unificación Bandeja↔Caja (arranca por DISEÑO, NO construir todavía)
Colapsar Bandeja y Caja Diaria en un solo flujo: **un único "Agregar"** en Caja Diaria · **auto-clasificar**
Proveedores/Operativa como ayuda visual (sugerencia, el humano confirma) · **sacar "Ingresar a inventario" del cajero** →
que el **contador/manager** lo revise y complete en el módulo de **Inventarios** · **asiento contable automático**.
**Primer entregable = documento de diseño; NO escribir código hasta tener el SPEC + firma.** Detalle → ROADMAP §1ter.

> **NO confundir con el GRAN PASE del PoS** (migs 022–037, comandero/KDS/cobro): es un **proyecto aparte y DIFERIDO**,
> posterior a estas olas y **bloqueado por el PILAR de escalabilidad de sesión/auth** (abajo) + validación física del PoS (§6).
> La dueña eligió OPCIÓN A (estabilidad), **no** el gran pase del PoS.

#### 0.1 — Pendientes secundarios anotados (del trabajo de Realtime/caja)
- **(a) UX — el revive tarda hasta ~30 s en encolar tras suspensión.** Con la red zombi, la primera escritura de caja
  puede tardar hasta ~30 s en caer al outbox (suma de topes de 8s + reintentos). **Funciona** (no se pierde el pago,
  ver durabilidad de caja, ítem 0.2), pero la espera se nota. Ya con la máquina de 3 estados; re-evaluar la UX si molesta.
- **(d) Menor — `SESSION_EXPIRED` transitorio en el arranque (inofensivo).** En el primer tick del arranque
  `getSession()` puede dar `null` → se ve un `SESSION_EXPIRED` transitorio en los logs `[rt-diag]` (**solo en staging**;
  en prod los `[rt-diag]` ya no existen tras la Ola 1). **Inofensivo** (no desloguea ni emite; lo arbitra `refresh.error`); no urgente.
- **(b) ✅ HECHO esta sesión — `createDayMovement` blindado** (`dea9486`, en staging). Mismo patrón que
  `registerCashMovement`: id+`client_op_id` en el cliente, `withWriteTimeout`+`.abortSignal()`, reintento único, y ante
  timeout/red-zombi **encola incondicionalmente en el outbox** (idempotente por `client_op_id`). Contrato intacto
  (`Promise<string>`); sin tocar sagrados. Test en `cash.durability.test.ts` (2 casos nuevos). **🆕 YA EN PROD (`79d8004`),
  VALIDADA:** el cherry-pick `399fc0b` se **re-cortó** sobre `5f22754` (rama `hotfix/createdaymovement-durability-prod-v2`)
  porque la rama vieja `hotfix/createdaymovement-durability-prod` había quedado stale sobre el main pre-pantalla-negra; FF limpio, sin `supplier_id`.
- **(c) 🔽 RIESGO LATENTE — baja prioridad — `Cmd+Shift+R` estando en `/caja`.** **Síntoma observado (corregido):**
  NO es un cuelgue infinito. En **staging Y prod** la app **redirige a `/login` tras ~20 s** y es **recuperable, SIN
  pérdida de datos** (el arranque de auth está acotado: `getSession`/`loadProfile` con `withTimeout` → al vencer cae a
  `/login`; el outbox preserva cualquier escritura). **RCA:** `docs/rca/RCA-caja-hardreload-hang.md` (rama
  `rca/caja-hardreload-hang`). El RCA documenta **dos debilidades latentes reales** que **NO son el síntoma observado**
  pero conviene blindar a futuro: el **`import()` de chunks sin tope** y el **`idbGet` (fallback de `cachedFetch`) sin
  tope** — bajo red zombi podrían colgar en vez de redirigir. **Decisión de la dueña:** registrado, **diferido, NO
  bloquea el módulo nuevo.**

#### 0.2 — ✅ Durabilidad de escritura de Caja (ya en staging `0dd258b`)
`registerCashMovement`/`updateCashMovement`/`deleteCashMovement`: el reintento ahora corre con `withWriteTimeout` (no
puede colgar) y, ante timeout o error de red, **encola INCONDICIONALMENTE en el outbox** (idempotente por
`client_op_id`); solo errores reales del server (RLS/FK/constraint) suben con throw. **Root cause** del bug viejo:
confiar en `isOffline()`/`navigator.onLine`, que en red zombi vale `true` → nunca encolaba y se perdía el pago.
Invariante: **toda escritura de caja termina confirmada en el server o encolada — nunca colgada, nunca descartada.**
Test `cash.durability.test.ts`. (No requiere acción; queda como referencia del patrón a replicar en (b).)

### 0bis-A. ⚠️ FOOTGUN de build — `npm run build` local compila como STAGING
Cualquier `npm run build` local **SIN forzar `VITE_APP_ENV`** compila como **STAGING**, no como prod: hay un
`.env.local` que setea `VITE_APP_ENV=staging` y Vite lo carga en **todos** los modos. Consecuencia: el bloque de
diagnóstico gateado por `VITE_APP_ENV==='staging'` (y cualquier código solo-staging) **queda incluido**, no se
tree-shakea. **Para verificar tree-shaking / un build prod real:** forzar el valor explícito —
`VITE_APP_ENV=production npm run build` (process.env gana sobre `.env.local`) o mover `.env.local` aparte. Verificado
en esta sesión: con `VITE_APP_ENV` ≠ staging (explícito **o** sin setear, como en CI) el DCE **elimina** el bloque +
su `import()` → no queda chunk del diag y `window.__satoriDiag` es `undefined`.

### 0bis-B. ⚠️ GOTCHA DE VERIFICACIÓN — `tsc --noEmit` es un FALSO VERDE (usar `npm run build`)
El `tsconfig.json` raíz tiene `"files": []` + `references` (estilo solución) → **`npx tsc --noEmit` no chequea NINGÚN
archivo** (es no-op). El typecheck REAL es **`npm run build`** = `tsc -b` (compila los proyectos referenciados, incl. los
`*.test.ts` vía `tsconfig.app.json`). En el pase de la Ola 1.1 un cast en un test (`SupabaseClient as Record<…>`) pasó
`tsc --noEmit` pero **rompió `tsc -b`** (TS2352); quedó latente en staging y solo apareció en el pase a prod. **Regla:
toda verificación de un pase corre `VITE_APP_ENV=production npm run build`, NUNCA `tsc --noEmit`.** Castear tipos
incompatibles en tests: `x as unknown as T`.

---

### 0bis. 🔐 Rotar los 2 tokens de GitHub (seguridad — pendiente de la sesión)

1. **`gh auth refresh -s repo,read:org,workflow`** (correr en terminal interactiva — abre device-flow en el navegador).
   El token `gho_` que estaba **embebido en el remote de `SATORI PROPINAS`** ya se limpió del `.git/config`
   (`git remote set-url` sin credenciales; auth ahora por osxkeychain), **pero sigue válido en GitHub hasta rotarlo**.
2. **Regenerar el PAT classic `ghp_` "Claude CLI" SIN scope `admin:org`** — su valor quedó en un transcript local de
   Claude Code (`~/.claude/projects/.../*.jsonl`). **Rotar ANTES del 27-jun.** (No está configurado en ningún remote/env/MCP;
   solo persiste en ese log.)

---

### 🚧 PILAR BLOQUEANTE — Arquitectura de sesión/auth escalable y multi-tenant (ALTA prioridad)

> **🔴 BLOQUEA el pase del PoS a PROD (ítem 5).**

La app hoy usa un **candado de sesión** (`navigator.locks`) que se contiende con pocos dispositivos.
El PoS llevará **~10 dispositivos concurrentes** (5 tablets salón + 2 cajas + 2 KDS + 1 cocina),
distintos usuarios al mismo tiempo. Antes del rollout del PoS hay que **rediseñar cómo cada dispositivo
mantiene su sesión sin pelear por el refresh del token**. **Objetivo de diseño:** escalable a
**HOTELERÍA con MÚLTIPLES restaurantes** y a **FRANQUICIAS** (multi-local / multi-tenant). **NO es un
parche:** es **diseño + prueba de carga simulando N dispositivos** antes de tocar prod. **Bloquea el
pase del PoS a producción.**

---

### 1. 🖊️👁️ Hora-CR en bordes de período (PLATA — cambia números, valida la dueña)
**Misma familia que el `-31`, NO tocada en el fix porque cambia atribuciones.** El fix de fechas resolvió el
400 (cobertura por día), pero las queries de plata siguen acotando `created_at` en **UTC** (`…Z`), con offset
**+6h** vs CR. Lugares: `finance.ts:132/139` (P&L borde de **año** — NO da 400 porque dic tiene 31, pero el
31-dic de noche cae en el año equivocado) y similares. **Diseño:** construir los límites en hora CR (mismo
`dateCR` ya usado). **Bloqueado por:** validación física de la dueña contra un cierre conocido (cambia números).
Ver `_handoff/RCA-FECHAS-BORDE.md` §5 + `fix/fecha-cr-consistente` (ya en staging, también pendiente de validar).

### 2. 🔲 Pendientes menores en PROD (prolijidad, NO bloquean — detectados en la validación física de las Olas)
- **404 de un recurso en la ruta `/caja`** (🆕 esta sesión) — aparece en consola, no rompe el flujo. Identificar el
  recurso (asset/manifest/SW/icono) en DevTools → Network y agregarlo o quitar la referencia. *(Relacionado, a mirar
  junto: §0.1(c) "Cmd+Shift+R en `/caja` → redirige a /login tras ~20s, riesgo latente".)*
- **404 menor sobre `propinas:1`** — probablemente un icono o source-map; las pantallas cargan igual.
- **Warning cosmético de recharts** (🆕) — `width(-1)/height(-1)` con contenedor de 0px al montar; solo ruido en consola,
  sin impacto visual. Envolver el chart para que no renderice con tamaño 0, o suprimir.
- **La Lenovo del restaurante (KDS de cocina) quedó con bundle viejo** (🆕) — requiere **Unregister SW + Clear site data**
  una vez en ese equipo para tomar el deploy nuevo (el watchdog de arranque debería curarlo solo; si no, a mano).

### 3. 🖊️ Migraciones — discrepancia 035 + verificar 038
- **035:** el ledger de staging la tiene **como aplicada** aunque el archivo solo vive en `propina-pool` (sin merge).
  Sesión dedicada de propinas: entender el origen ANTES de tocar nada. **NO tocar el historial de migraciones**.
- **038 (Bandeja):** el registro previo la marca **aplicada y firmada en STAGING** (`0205654`); este handoff la dejó
  anotada para **confirmar su estado real en el ledger** antes de actuar. A **PROD va con el pase del PoS** (sin aplicar aún ahí).
- Detalle en `_handoff/038-apply.log`. (No puedo verificar el estado del ledger desde acá — cero contacto con la base.)

### 4. 🔲 Bandeja ETAPA 2 — entrada única foto-primero 100% dentro de Caja Diaria (DISEÑADA, SIN código → es la Ola 3)
**= la Ola 3 de §1, y solo si la DECISIÓN ABIERTA de la dueña dice que la Etapa 1 no alcanza.** Hoy no hay código en
`src/modules/cash` ni `inbox`. La Bandeja **Etapa 1** (lo que SÍ está hecho y validado en staging) es distinta. Diseño de la Etapa 2:
- **Una sola entrada foto-primero** dentro de **Caja Diaria**; se **retira** el camino `facturas` (queda legacy).
- **Foto OBLIGATORIA** por pago. La **IA lee y SUGIERE** tipo/categoría (mercadería/operativo/personal/socios)
  mapeando a las categorías existentes; el **humano confirma** (nunca auto-commit de montos).
- **Propinas:** pide **turno (AM/PM)+fecha** en vez de proveedor y **concilia el pendiente**.
- **Offline — Opción A:** se registra el pago igual sin red; la IA procesa la foto al volver internet.

### 5. 🖊️ GRAN PASE del PoS a PROD — DIFERIDO (NO es una de las 3 olas)
La dueña eligió OPCIÓN A (estabilidad, §1). El gran pase del PoS es un **proyecto aparte y posterior**: consolidar las
migraciones del PoS (**022–037**) con guard anti-staging; crear buckets `facturas`/`productos`/`documents` en prod;
regenerar tipos. Bloqueado por el **PILAR de escalabilidad de sesión/auth** (abajo) + validación física del PoS (§6).
(La **Bandeja Etapa 1 + mig 038** NO espera a esto: va sola en la **Ola 2** — ver §1, sujeto a verificar que la 038 se
separe limpio de 022–037.)

### 6. 👁️ Validación física pendiente en staging (construido, verde, sin probar en piso)
Checklist en [REPORTE-NOCHE-2.md](../../REPORTE-NOCHE-2.md): **cobro + anti-doble-cobro** (mig 033), **comandero pro**,
**FE estructura (SIM)**, **inventario activo** (stock baja por receta + COGS al cerrar).

### 7. 🖊️ DECISIÓN dueña — propina PoS → pool (`propina-pool`, sin merge)
¿Propina de tarjeta/SINPE al **mismo** pool que efectivo (implementado) o **separada**? Sin tocar
`tipCalculations`. `git show propina-pool:ESTADO-PROPINA-POOL.md`.

### 8. 🟢 Deudas a futuro (documentadas, no urgentes)
- **Cuentas por pagar / crédito a proveedores 7-15-30 días** (fecha de PAGO ≠ fecha de registro).
- **Alerta de cambio de precio** de un producto (que el contador la detecte → ajustar la receta).
- **Offline robusto** con base local que sincroniza al volver internet.
- **Unidades de inventario por presentación** (kilo/litro/gramos; huevos por maple/caja) por ingrediente.
- **FE real:** emisor certificado CR (Hacienda 4.4) detrás de `FeProvider`. Bloqueado por CIIU/CABYS de la contadora.

### 9. 🟢 Deuda de lint del repo (ingeniería lista, baja prioridad)
`npm run lint` (eslint .) reporta **81 problemas (69 err + 12 warn) preexistentes** repartidos en ~30 archivos —
NO de ningún fix reciente. **Se absorbe en la estabilización por módulo:** al tocar un módulo, se limpia su lint
ahí; **NO barrido masivo** (68/69 son manuales — solo 1 autofixable con `--fix` — y caen en módulos en uso →
riesgo sin ganancia funcional). Dos grupos:
- **Grupo A (~28, cosmético/seguro):** `no-unused-vars`, `preserve-caught-error` (3 en `cash.ts`, solo
  observabilidad — NO matemática), `react-refresh/only-export-components`, `eslint-disable` muertos.
- **Grupo B (~41, correctness/perf-adjacent — revisar por archivo, NO `--fix` a ciegas):**
  `react-hooks/set-state-in-effect`, `react-hooks/refs`, `react-hooks/preserve-manual-memoization`.

---

# 🗄️ Histórico — lo que solo tenía el backlog de `main` (2026-07-30)

> Superado: el P0 «T3 · endurecimiento de caja» está ✅ en prod desde el 10/08. Se conserva sin editar.

> L1: # Continuación — backlog priorizado (handoff 2026-07-30)
> L5: > reales del dueño reconciliaron **al colón**. `main` = **`8d41d1a`** · `staging` = **`1b79265`**
> L6: > (base en CERO). **Cero migraciones** en todo el rediseño del pozo. Encima del pozo, `main` ya lleva
> L7: > los **3 pases de jul-2026** (vista del empleado · Reporte de Ventas · panel "Nombres sin asignar"),
> L8: > con **código real**. **Deuda de docs (repo-truth) SALDADA 2026-07-30.**
> L16: ## 🟥 P0 — T3 · ENDURECIMIENTO DE CAJA (sesión propia; firma del dueño donde toque plata)
> L18: El pozo cerró el agujero conceptual. T3 cierra las puertas por las que todavía puede entrar un dato
> L19: que lo ensucie. **Ninguno es urgente hoy** — el sistema cuadra —, pero cada uno es una forma
> L20: conocida de volver a descuadrar.
> L22: 1. **🖊️ Dirección obligatoria en traspasos.** Hoy un traspaso sin dirección legible (`subcategory`
> L23:    nula, `'Ajuste'`, `'Otro traspaso'`, texto libre) queda **neutro** y se cuenta aparte en
> L24:    `indeterminados`. Está bien como red de contención, pero el alta debería **exigir** origen→destino.
> L25:    Resolver además los `'Otro traspaso'` que ya existan. **Toca plata → firma.**
> L26: 2. **🖊️ Prohibir montos negativos MANUALES.** Un monto negativo invierte el asiento en silencio
> L27:    (`hayMontosNegativos` ya lo detecta en el cierre; falta en el alta manual). ⚠️ **Los negativos
> L28:    bicurrency del SISTEMA son LEGÍTIMOS** (pago en USD con vuelto en colones) — la regla es solo para
> L29:    la carga **manual**, no para el motor. **Toca plata → firma.**
> L30: 3. **🖊️ `ajuste_tipo` derivado del signo**, en vez de cargarse aparte y poder contradecirlo.
> L31: 4. **🖊️ Impedir operar cajas de fechas pasadas** (abrir/cargar sobre un día ya cerrado).
> L32: 5. **🖊️ Auditoría de ediciones** de movimientos (hoy hay auditoría de borrados vía
> L33:    `movement_deletions`; la edición pasa por reemplazo y no deja el mismo rastro).
> L34: 6. **👁️ Vigilar "Ingreso adicional".** Es la vía más fácil de meter plata sin respaldo; ver si
> L35:    merece categoría propia o justificación obligatoria.
> L36: 7. **🧹 Limpiar los 2 huérfanos de fecha imposible:** `9b79e731` (2020-07-09, ₡74.126,92) y uno de
> L37:    **2016** (₡54.978). **La app NO los muestra** — `getAllCashMovements(days = 1000)` arranca ~1.000
> L38:    días atrás — por eso la verificación de pantalla nunca los vio. Son pendientes que nadie va a pagar.
> L39: 8. **🧹 Comentarios "la dueña" → "el dueño"** en el código. Cosmético, cero riesgo, pero el repo
> L40:    está mal generizado en varios comentarios viejos.
> L44: 1. **✅ Mergear `main → staging` — HECHO (2026-07-23).** La parte común quedó re-sincronizada (los pases
> L45:    entran a prod por ramas **desde `main`**; staging arrastra el PoS, que no va a prod). Para volver staging
> L47: 2. **✅ Reconciliación del ledger de migraciones — HECHA.** A + **B1 (staging, 2026-07-23)** + **B2 (prod,
> L48:    2026-07-27, con firma)**: prod pasó de 4 → **33 filas** en `schema_migrations` (`009`→`0090`; mig 049
> L49:    aplicada por `db push`), staging al día (**49 filas**). **`db push` DESBLOQUEADO.** La **mig 050**
> L50:    (`employees.pos_name`, idempotente, ya viva out-of-band) queda en el repo esperando un push firmado.
> L51:    ⚠️ **047 sigue RESERVADA** para proveedores — el hueco 046→048 es intencional. Detalle → [ESTADO.md](../../ESTADO.md) §c.
> L52: 3. **👁️ Observar prod en uso real.** Consola/errores, Caja/Cierre/Bandeja/Propinas con datos reales,
> L54: 4. **⏳ Smoke real de C3** — el email del cierre nocturno (a `<correo-del-dueño>` por la restricción
> L59: 1. **🖊️ SPEC notificación a proveedores** — firma + **mig 047** (reservada) + tarea de **DNS**
> L60:    (dominio propio en Resend; hoy el sender sandbox solo entrega a una dirección).
> L69: 6. **🖊️👁️ Hora-CR en bordes de período.** Las queries de plata (P&L, `finance.ts`) acotan `created_at`
> L70:    en **UTC** (+6h vs CR) → un cierre de noche puede caer en el período equivocado. **Cambia números.**
> L71: 7. **🖊️ Decisión Etapa 2 de la Bandeja** (entrada foto-primero 100% dentro de Caja Diaria, hoy


## P0 del 23-nov, movido tal cual en la poda del 30-nov
## 🟥 P0 — Ahora (20/11)
1. **👁️ Cron del Club:** repetir el 23/11 la verificación del jobid 8 (solo `select`; nunca `for update` sobre `cron.job`).
2. **👁️ Validaciones del dueño:** cierre del 20-nov (Resumen del día, correo `cierre-email` v19, aviso de propinas sin repartir) · correo de pago agrupado, paso 2 (pagar 2 de 3 facturas del proveedor de prueba) · próximo crédito real (#310, FIFO) · #229 al lanzar el Club. **Club en PAUSA** hasta Apple.
3. **Firma del dueño (#317):** no se probó en vivo; probarla el 21-nov con el primer merge de código.
3a. **Cola (en orden):** menores del #317 (comillas en `cd`; CI que verifique `git ls-files '.claude/*.local'` vacío; permitir `reset --keep`/`switch -C`) · script de anonimización de staging (spec firmada, D1/D3/D4/D5) · rehacer lo útil del #73 (Opus) · rehacer el #75 (Sonnet) · rama `staging` congelada (decidir) · métricas por PR · WhatsApp a proveedores F0 → F1a (**🖊️** migración) · costos de producto junto con Inventario · H3 de propinas (decidir).
3b. **👁️ Revisar en 20–30 días** (≈ 8–18/12) si se sigue pisando la clave FE de los tiquetes 04 (el agente toma `clave_fe` por consecutivo sin filtrar el tipo).
3c. ~~Alerta de latido del agente~~: el dueño dijo que no por ahora (19/11).
3d. **Recorrer con `satori-verificar` en staging Tiempos y Resumen** cuando haya sesión (capturas por rol).
3f. **Inventario (prioridad 4 del proyecto):** inicio de spec en [docs/inventario/SPEC-inventario-v0.md](docs/inventario/SPEC-inventario-v0.md) (24-nov). F0 = piloto en planillas (barra desde 23-nov, cocina desde 30-nov; Nosara espera al contador) → con las ENTREGAS G-012 y G-014 del Auditor, spec completa (Fable) → F1 esquema `inv_*` + conteo en la app (🖊️). Absorbe «costos de producto junto con Inventario» de la 3a.
3e. **Cola del 23-nov (detalle en ⚡ARRANQUE):** Ventas 3.5.4 (#340, en verificación) → 3.5.5 limpieza · spec 3.1 catálogo (🖊️; propuesta en [docs/ventas/SPEC-3.1-catalogo.md](docs/ventas/SPEC-3.1-catalogo.md), dos rondas de decisiones del dueño del 24-nov incorporadas; faltan los nombres de seis familias leídos en la PC del PoS y la firma de la 196 sobre el SHA del PR 3.1a; la subcategoría del PoS va aparte, 3.1c) · la precarga de la apertura pisa el monto tecleado · texto en Caja Diaria cuando queda en déficit · 11 cuadros numéricos con hueco · tope de 50 puntos no validado («1e3») · 3.4 Regalías (🖊️) · deuda multi-local 067/080/190 (🖊️).
4. ~~Correos desplegados~~: en `main` y prod desde el ítem 11 (#313, #314); cerrados sin merge #241, #242, #243, #245, #235.
4b. **🧹 A04 · sacar del repo el nombre de la PC del PoS** (`pos-bridge/README.md`, `pos-bridge/.env.example` y el ESTADO de la rama del agente): se hace en la rama del agente, no desde `main` ([R12](docs/REGLAS-POR-INCIDENTE.md)).
4d. **Portal del socio (club-web):** pestañas con mayúscula uniforme «Tu red · Club Satori · Local» (decisión del dueño 17/11, B). Va en el próximo PR del portal.
4e. **🔐 Revisión de SiteGround (semana del 18/11, solo configuración, no se borra ningún sitio):** DMARC con dirección de reportes y después «quarantine» · copia de backups fuera de SiteGround · verificación en dos pasos de la cuenta · registros viejos de `staging3`.
5. **🧹 Staging:** reintentar el `drop` del índice de la v1 de la 183 (`pos_ndf_tickets_local_fecha_efectiva_idx`). La herramienta cancela los `drop`: va por sesión de CC.



## Backlog sin fecha del Club, 2-dic (movido tal cual desde PROMPT-CONTINUACION, P1 Club ítem 6)

6. **Backlog sin fecha del Club:** el contador ve «Cohortes» · buscador de Escanear con socios · botón anfitrión → socio · fecha elegida en Bandeja · unificar la auditoría de la 161 y la 162 · SQL fijo de la 162 · `p_factura` tipeada por API sin ventana (174) · tarjeta del día 1 con factura del mes anterior cuenta en el mes nuevo (174) · ~~`getEdadSocio` lee tabla directo (176)~~ → mig 188 en prod (#273, 17-nov) · ~~retos de varios locales cuentan el total (176)~~ → mig 187 en prod (#272, 17-nov; también el tope de 3 armados por año, ahora por local: decisión del dueño 17-nov) · ~~el botón de WhatsApp de cumpleaños marca «enviado» sin deshacer (173)~~ → mig 186 en prod (#271, 17-nov) · la fecha del pase de Wallet (`club_pases.actualizado_en`) queda como está (decisión del dueño 17-nov; sin código) · topes por IP del portal (232).


## P0 del 2-dic (~10:00 CR), movido tal cual en la poda del cierre del 2-dic
## 🟥 P0 — Ahora (2-dic)
**Abierto:** viejos #324, #287, #262, #252, #424 (En vivo B, espera validación física) y #425 (runner de batería en staging). Mig 209, 210, 211 (#415) y 212 (#423), Líneas y costos (#407, #412), lector de FE (#414), control de tipo de cambio (#418) y factor desde la descripción (#420) en prod. Validaciones del dueño y 👁️ cron del Club (job 8): ver ⚡ARRANQUE. **Club en PAUSA** hasta Apple.

**Cola (en orden):**
1. **Ventas En vivo B** (#424): validación física en un servicio real, luego OK de merge. P2 cerrada (2-dic).
2. **Próxima migración de compras** 🖊️: cruce fotos viejas ↔ FE históricas · proveedores de servicio sin recepción física (tipo «Servicio» en la ficha) · guarda de unidad en la base · D4 en esquema · RLS de las FE reclasificadas (spec #405).
3. **🖊️ PR 2 de la 211:** lector de `FechaEmision` (2 emisores de servicios) + `fe_releer` + relectura de las 12 FE.
4. **🔐 Rotar `FE_INGESTA_SECRET`** (quedó visible parcial en un chat).
5. **🖊️ Carga del catálogo** (planillas + facturas).
6. **Recetario interactivo** (spec #408).
7. **Liquidaciones de datáfono** (spec #406): total del mes para el contador + cruce con la tarjeta del PoS.
8. **Emisor ↔ proveedor** (confirmar los emisores de la carga histórica: pendiente del dueño).
9. Compras F4.
10. Spec de horarios y salarios (G-013).
11. Hallazgos 261 y 260.
12. Fotos de la Bandeja visibles entre locales.
13. Manager sin local asignado.
14. Guías de diseño.
15. Catálogo de cuentas en /finanzas.
16. Redireccionamiento oculto de la web.
17. Aviso en «Borrar día».
18. Menor de la 209: foto por fecha de subida vs FE por fecha de emisión.
19. **Leer el peso de la descripción** («50lb», «25 lb», «5kg») y proponer el factor de conversión (relacionado con G016-12).
20. **Una FE en USD con tipo de cambio ~3,4** (debería rondar 500): revisar ingesta y costo.
21. **🖊️ Migración chica:** guardar el motivo de respuesta tolerada y `sin_xml_pdf` / `sin_xml_imagen` en la bitácora y mostrarlos en `fe_ingesta_resumen` (hoy solo en el log de la Edge).
22. **Alta de proveedor desde la FE** (G016 Fase B).
23. Menor del #412: limpiar la pregunta de miles al cambiar de producto.
24. Prueba inestable `PulsoModule` bajo carga (R11: causa, no reintento).
25. Hallazgo 263 latente (lo cubre la 211).
26. Una FE recuperada del 1-dic trae respuesta de Hacienda «rechazado»: la ve el contador.
27. **La foto/OCR («Líneas y costos») no lee la descripción en ninguna línea** (pendiente del #420: hoy solo lo hace la factura electrónica).
28. **Revisar `anterior_al_corte` de la 211** (325, techo 330) en la próxima medición.
29. **🖊️ Costo real** de la compra (impuestos y `OtrosCargos`).
30. **Hallazgo 242 global** (manager sin local asignado, más allá de lo nuevo de la 211).
31. **Primera medición de la métrica de compras.**
32. **🖊️ Tope de costo en la base** (AUD-262: hoy el tope vive solo en la pantalla).
33. **«Listo» en verde** en «Productos» (Líneas y costos).
34. **Bitácora del lector** de FE (motivos y conteos).
35. **Guía de Inventario:** documentar los remitentes del banco y el corte 1-nov.
36. **Medidor de slop** (por semana y por PR: hallazgos Importantes del verificador, rondas y merges revertidos o arreglados después; si sube, se arreglan los controles antes de pedir más volumen; solo lectura sobre GitHub, reporte semanal corto).
37. **«Dividir por 30» con el PoS propio:** tomar la estimación, dividirla por 30 y listar qué haría falta para lograrlo en ese plazo; sirve para encontrar la restricción real (certificación de Hacienda, hardware, capacitación), no para recortar. Documento de un agente Fable que el dueño lee una vez.
38. **Optimizar `fe_conciliacion(local,120)`** (excepción P2 de la 212: 1,32×, +27 ms).
39. **Repo privado (Fase 2):** solo si el runner de batería y P2 vale la pena a las 2 semanas (sin intervención del dueño, sin falsos rojos, sin fugas, rama congelada→lista para firma < 1 h).
40. **Evaluar «piezas ocultas» el 16-dic** (a prueba desde el 2-dic; ver ESTADO).

**Además:** `ultimo_ledger_prod` de `supabase/migraciones-reservadas.json`: hoy dice 211 y prod está en 212: subirlo en el próximo PR de código · la rama `staging` sigue congelada desde el 13-nov (no usar para pruebas; decidir su destino).

**Lecciones a respetar:** baterías y firmas solo con la rama congelada · cortes por hora con `fecha_registra`, no `fecha_cierra`/`ingested_at` (el PoS los carga en tanda al cerrar caja) · los reinicios cortan agentes: push seguido y verificar lo pusheado · regla 15 de ESTADO (`strict`).


## P1 Seguridad: ítems cerrados, movidos tal cual en la poda del cierre del 2-dic
1. ~~Ítem 11 · `config.toml`~~: hecho (#313, 20-nov). Cada merge que toca `supabase/functions/` despliega por Branching (regla 2 de ESTADO).
9. **Guardia de Bash para las marcas = barrera blanda, cerrada (#317, #322):** #322 fue el último ajuste; no se persiguen más variantes. La barrera fuerte es la firma por «Aprobar» + el SHA exacto por REST + la protección de `main` (scripts/hooks/README.md).

## P1 Caja, Bandeja y ventas: ítems 5–13, movidos tal cual en la poda del cierre del 3-dic
5. **Cierres de Fase 1 nunca completados en prod** (07/06 y 06/07): decidir si se completan o se documentan como hueco.
6. **Propinas · reparto semanal de cocina:** pasar la exclusión de un nombre fijo en el código a una marca en la base (🖊️ spec y firma: toca propinas).
7. **Mi Rendimiento:** Semana → Por día (alcance con el dueño) · empleados inactivos sin nombre para el salonero (el RLS de `employees` muestra el código del PoS) · día sin pax muestra −100 % en vez de «sin dato».
8. **🖊️ Umbrales del ICP** (hoy ≥13 % excelente, <10 % a mejorar): recalibrar; el histórico real da 5–9 % y el del equipo en octubre 10,6 % con el PoS.
9. **Ventas 3.4 · reporte quincenal de excepciones con anotación** (spec en [docs/ventas/SPEC-ventas-v2.md](docs/ventas/SPEC-ventas-v2.md) §5.5 ítem 6, PR #330). Antes va la fase 3.5: unificar las vistas viejas en las 5 pestañas (§12).
10. **Policy de `pos_mesas_internas` por local** (backlog del #294): hoy un manager lee la lista de todos los locales; limitar con `puede_ver_local`. 🖊️ toca permisos.
11. **Ventas · «Contexto jueves» de «Hoy»** mostró un promedio mal mientras cargaba el histórico: revisar si mezcla días del Excel y del PoS en la comparativa de las 4 últimas ocurrencias.
12. **Propinas · aviso sin repartir (#320), menores del verificador:** la propiedad «avisa ⇔ guardas» no cubre montos con céntimos (barra < ₡0,5 bloquea sin aviso) · falta una mutación del aviso con cobertura (rol efectivo vs natural en `TipsModule`) · «Quincenal» recalcula con los puntos y roles **actuales** de `role_tip_points`, no con los del turno (`payout_crc` guardado).
13. **Caja · 6 traspasos viejos con ₡ negativo (#326):** desde `validarMovimiento` ya no se editan sus montos ni los $ en la tabla (solo un ingreso con $ admite ₡ negativos al editar); decidir si se corrigen a mano (con firma) o se dejan.

## P1 Seguridad, Edge y deploy: ítems 3–7, movidos tal cual en la poda del cierre del 3-dic
3. **Gate en el deploy:** `deploy.yml` publica sin correr `vitest` (HALLAZGOS #14).
4. **`version.json` lleva al login** desde el navegador (el service worker responde `index.html`): agregar `/\/version\.json$/` a `navigateFallbackDenylist` en `vite.config.ts`.
5. **👁️ Proveedores A+B** sin validar en piso y **DNS de Resend + `RESEND_API_KEY`** (depende del dueño).
6. **Edge `extract-document`:** prueba funcional en staging (v29) antes de cualquier pase.
7. **Sin confirmar desde el 30/10:** el environment `github-pages` dejó un deploy en `waiting` (regla de protección): revisar Settings → Environments.

### Podado del cierre del 4-dic (tal cual; la numeración del backlog no se corrió)

**Decisiones del 3-dic (tarde):**
- D-B5: el manager SIGUE viendo los montos de NC (se descarta B8).
- Contenido por unidad, D6-bis: el manager completa vacíos con sugerencia u «Otro…» y deshace lo suyo; mezcla = nada; «Asociar igual» va a la bitácora.
- La 219 no se usa: la migración es la 222.
- Pax fuera del neto; regla «cambio de lista» eliminada (221).

25. _(resuelta en #443, ver histórico)_ Pendiente: buscar el mismo patrón (`findBy` + efecto) en las demás pruebas de pantalla.

43. _(hecha: mig 224 #453 y pieza 4 #455, 4-dic; ver Menores de la 224 en el 51)_

1. **Humo de #434:** la próxima FE entra bien y un `MensajeReceptor` no crea comprobante (solo lectura).

50. **Ya estaban:** descuento por línea desde el PoS (B, a futuro) · factura personal o del negocio según recepción · equipo como activo · cuenta de decoración · «40X1» · origen de los factores del 2-dic · poda de ESTADO · «Checks protegidos» · correos solo PDF · #434 (falta ver un `MensajeReceptor`).

## Backlog absorbido por la spec de compras y stock, 5-dic (P0: ítems 2, 17, 29, 31, 41, 49; movidos tal cual)
2. **🖊️ Próxima migración de compras:** cruce fotos viejas ↔ FE históricas · proveedores de servicio sin recepción física · guarda de unidad en la base · D4 en esquema · RLS de las FE reclasificadas (spec #405).
17. Compras F4.
29. **🖊️ Costo real** de la compra (impuestos y `OtrosCargos`).
31. **🖊️ Tope de costo en la base** (AUD-262: hoy vive solo en la pantalla).
41. **Impuestos por código en `fe_lineas`** (C1; mide 287).
49. **Spec de recepción física (G-022):** D-G21-2/4 diferidas; marcar «No emite FE» recién con 312 y 318 cerrados.


## P0 del 4-dic: encabezado e ítems «En PR abierto» ya cerrados (#459, #461 y #462 mergeados; #457 cerrado sin merge), movidos tal cual en la poda del 9-dic
**Abierto:** viejos #324, #287, #262, #252. En prod: ver ESTADO. **Ledger prod 224 · staging 224.** Validaciones del dueño pendientes: pieza 4, ficha de la 224 y «Marcadores» (221).
39. **En PR abierto #459 (mig 226, ex-223).** **🖊️ Mig 223:** cruce «exacta» con guarda de emisor y moneda + 318 (foto con líneas → reemplazada cuando llega su FE; gemelas con un toque, nunca solas).
40. **En PR abierto #457 (mig 225).** **Registro de saldos a favor** (B4 con B5 adentro; D-B1 sí, D-B2 pide confirmación, D-B4 no entre locales). **Próximo.** Decisiones del 4-dic: **D-40-1** nada antes del corte FE 2026-11-01 · **D-40-2** el saldo a favor se ve en los pendientes de cada proveedor, sin pantalla aparte para el personal (owner y contador lo ven en el cruce) · **D-40-3** NC física al entregar: el cajero la carga en la Bandeja, descuento provisorio, se paga el neto, cruce automático con la NC electrónica y aviso a owner/contador si a los 7 días no llegó. **C0 (medición):** `fe_conciliacion` lee toda la historia (debe cortar en el corte FE) y el saldo depende de la fecha de pago, que `_fe_notas` no trae. Medir antes de tocar `_fe_notas` (D-C1 ratificada).
42. **En PR abierto #461 (mig 227).** **Editar, fusionar y aceptar en lote con deshacer** (B1 de G-019), después de la 222.
51. **En PR abierto #462 (mig 228).** **Menores de la 224 (verificador, 4-dic):** (1) un caso por API que cruza con el deshacer de la 217 deja una regla vigente en un artículo inactivo: frenar origen inactivo sin reglas · (2) posible deadlock entre la 217 y la 224 por el orden de los candados · (3) prueba que muerda «el manager no ve la vista previa».
52. **En PR abierto #462.** **Grok 325:** «Visto» con más de 50 oculta los no vistos: acotar `p_hasta`.
53. **En PR abierto #462.** **Grok 326:** «Asociar igual»: verificar la asociación y su idempotencia.
