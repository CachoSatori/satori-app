# PASE-290 · Club: aviso v1.4, invitación grupal en el Tablero y el reporte, cumpleaños «enviado» solo con WhatsApp abierto — CON FIRMA

> Esquema (2 funciones nuevas, el default y los locales de `club_config.aviso_privacidad_version`, una fila en
> `club_avisos_privacidad`) y lo que ve el cliente (aviso de privacidad del Club): **firma del dueño con el SHA de cabeza
> del PR #595** y Gate verde de ESE SHA. Entra por **merge → Branching** (regla 1); nada a mano en prod. Rama
> `claude/club-cumple-aviso-k`.

> **Ronda 2 (verificador independiente, «cambios» → corregido):** (1) este PASE; (2) cumpleaños: la base ya no marca
> antes de abrir WhatsApp (`club_cumple_preparar` nueva, sin marcar), se revisa `w.closed` después de la espera y la PWA
> del iPhone va a WhatsApp en la misma ventana y pregunta «¿Se abrió WhatsApp? Marcar enviado»; (3) dos usos vigentes
> en la misma factura cuentan una vez (prueba que muerde al sacar el `distinct`) y un uso del último día con la factura del
> 1.º no suma de más («ya en la venta respaldada» mira el Tablero del mes de la factura).

## ⚠ El merge NO es atómico

Un merge a `main` dispara **tres** despliegues independientes, que pueden salir en cualquier orden y fallar por separado:

| Qué | Lo hace | Qué trae de este PR |
|---|---|---|
| Base de prod | Branching de Supabase (check **«Supabase Preview»** del commit del merge) | la 290: aviso vigente **v1.4**, `club_invitaciones_grupales_mes`, `club_cumple_preparar` |
| Club web (`club.satoricostarica.com`) | Cloudflare Pages, check **«Cloudflare Pages: satori-club»** | `club-web` manda `aviso_version = 'v1.4'` en las altas |
| App | GitHub Pages («Deploy to GitHub Pages») | Inicio (cumpleaños con `club_cumple_preparar`), Tablero y Reportes (`club_invitaciones_grupales_mes`) |

**El riesgo:** la base solo acepta un alta con la versión del aviso **vigente** del local.

- **Pages sale y Branching falla** → `club-web` manda v1.4, la base sigue en v1.3 y **rechaza TODAS las altas** del Club
  (socios, referentes por link /e/, inscripciones). Es lo grave: se pierden clientes en la puerta.
- **Branching sale y Pages falla** (o tarda) → al revés: la base exige v1.4 y el `club-web` viejo manda v1.3 → **también
  rechaza todas las altas** hasta que Pages publique.
- La app sin la 290: el Inicio no puede mandar saludos de cumpleaños (error al tocar «WhatsApp ↗», **no marca nada**) y el
  Tablero y Reportes muestran la línea de invitaciones vacía o con error. No pierde datos, pero se arregla el mismo día.

Por eso: **merge de madrugada** (ventana libre 23:30–15:00, con firma; idealmente entre 00:00 y 05:00 CR, sin altas en
caja), con alguien mirando los dos checks **apenas termina**.

## Qué pasa y qué no

- **Pasa:**
  1. Aviso **v1.4** (ES/EN, `club-web/src/i18n.ts`; huellas en `club-web/src/config.ts`): «Sus derechos» ya no habla de cargar
     ni cambiar el cumpleaños «desde el portal». Fila v1.4 en `club_avisos_privacidad`, default y locales v1.3 → v1.4. Quien
     aceptó v1.3 queda con v1.3 en su fila.
  2. `club_invitaciones_grupales_mes(mes, local)`: la invitación grupal (mig 283) como línea propia del Tablero (5c) y del
     reporte mensual (PDF y CSV): ganadas, usos vigentes y deshechos, personas, créditos y su monto, venta cobrada de sus
     facturas y cuánto de esa venta **ya** está en la venta respaldada del Club (para no sumarla dos veces). Owner, manager
     de sus locales y contador; deja rastro en `club_auditoria`.
  3. `club_cumple_preparar(miembro, local)`: los datos del saludo (lo mismo que `club_cumple_enviar`) **sin marcar
     «enviado»**; mismas reglas y mensajes que `club_cumple_marcar` (279). Owner y manager del local; rastro
     `cumple_preparar`. La app marca con `club_cumple_enviar` recién con WhatsApp abierto o cuando la persona confirma.
- **No pasa:** no reemplaza ninguna función (`club_tablero_mes`, `club_reporte_mes__nucleo`, `club_invitacion_grupal_usar`,
  `club_cruce_facturas`: huellas iguales antes y después, Q2; `club_cumple_enviar` y `club_cumple_marcar` intactas). **No
  escribe `club_movimientos`, saldos ni `cash_movements`** (I5). No toca cierres congelados del Club. Sin pg_net. Sagrados no.

## SHA y huellas

- `supabase/migrations/290_club_aviso_v1_4_invitaciones_mes.sql` sha256
  `fc881c4788c85f0b21cac2e374724204321aacd68e589edd043b3f57ddd3786e`.
- `scripts/sql/290_rollback.sql` sha256 `e120d329c577a329ecb97e589ff3d39558cf53b0bffb1244b4a16c544009f3b3`.
- md5(prosrc sin espacios), staging = archivo: `club_invitaciones_grupales_mes` `5c30be2f8ec8bc2e0b9daf03f360aa94` ·
  `club_cumple_preparar` `ebfb9dfb44e16b863edead2ed87a95f6`.
- Aviso v1.4: sha256 ES `05b0c278ffe54b97fcb06beeed0bb22d8a7d14445ee4e1dd939710ccaa3f9002` · EN
  `e5751531b777baf3d453335f13f5df874e74bb60c8d8e4037f182aa3eac69d45` (= `club-web/src/config.ts`).
- Guarda: se para sin tocar nada si la 290 ya está en el ledger, si falta la 283, el aviso v1.3, `club_cumple_marcar`,
  `club_cruce_facturas` o `club_puede_ver_local`, si hay un v1.4 con otras huellas o si alguna de las dos funciones ya existe.

## Lectura de prod (19-dic, solo lectura)

Ledger **286** · 2 locales con `aviso_privacidad_version` = v1.3 · default `'v1.3'` · v1.4 no registrada ·
`club_invitaciones_grupales_mes` y `club_cumple_preparar`: no existen · `club_cumple_marcar`: existe · usos de invitación
grupal: 0. Si 287–289 entran antes, Branching las aplica en orden en el mismo merge o antes; la 290 solo exige la 283.

## Prueba (transacción descartada) — ronda 2

`python3 scripts/sql/290_pruebas.py` arma `scripts/sql/290_pruebas.sql` (datos ficticios, locales p290a / p290b).

- **Staging** `hwiatgicyyqyezqwldia` (19-dic): se deshizo la 290 (rollback + fila del ledger), se corrió la batería y se
  volvió a aplicar el archivo con la misma fila (`290 club_aviso_v1_4_invitaciones_mes`): **290-OK 27 de 27 · 11
  mutaciones, todas muerden · P2 5 ms**.
- Casos nuevos: **B8c** dos usos vigentes (NT y NZ) en la misma factura → 2 facturas y ₡75.000, no 3 y ₡125.000
  (**M8** sin `distinct`: cae) · **B8/B8b** uso del último día 23:50 con la factura del 1.º 00:10, que el Tablero del mes
  siguiente ya cuenta por un canje → «ya en el Club» = toda su venta, suma nueva 0 (**M9**, la versión de la ronda 1 con el
  filtro del mes pedido: cae) · **C1–C6** `club_cumple_preparar`: devuelve el WhatsApp sin marcar, «Ya se le mandó» con la
  marca puesta, cajero / manager de otro local / anon no, devuelve exactamente lo mismo que `club_cumple_enviar`, rastro
  (**M10** sin mirar la marca, **M11** marcando: caen).
- App: `src/modules/club/cumple.test.tsx` (pestaña cerrada durante la espera → no carga WhatsApp ni marca; PWA del iPhone →
  `location.assign` sin marcar, «¿Se abrió WhatsApp?» y «Marcar enviado» marca; la pregunta sobrevive a la recarga; «No se
  abrió» no marca). Mutaciones a mano: sin el `w.closed`, marcando en la PWA o marcando antes de abrir → caen.

## Prueba — ronda 3

- **Base:** la 290 no cambia. `scripts/sql/290_pruebas.py` suma `preparar_como` / `preparar_rol_ok` / `preparar_local_ok`,
  C3 ahora exige 42501, y **M12** (preparar sin el chequeo de rol: el cajero de A prepara → cae) y **M13** (sin
  `club_exigir_local`: el manager de B prepara el saludo de una socia de A → cae), más un control sin mutar. Corrido en
  STAGING en una transacción descartada (el subconjunto de cumpleaños, porque la 290 ya está aplicada allí):
  **290-subconjunto-OK 7 de 7**. Staging quedó igual (ledger 290, sin locales p290*, md5 = archivo). La batería entera
  (con la vuelta atrás adentro) no se volvió a correr en esta ronda.
- **App:** «Marcar enviado» deshabilitado mientras espera (y candado contra el doble toque); «Ya se le mandó» al marcar =
  éxito sin error, lista refrescada; computadora: si el marcado falla con WhatsApp abierto, solo «Marcar enviado», sin
  reabrir; la pendiente lleva usuario y local y `useAuth` la borra al cerrar sesión (SIGNED_OUT y «Cerrar sesión»).

## Humo antes (prod, solo lectura, minutos antes del merge)

```sql
select max(version) from supabase_migrations.schema_migrations;                         -- 286 (o la última que haya), sin 290
select location_id, aviso_privacidad_version from public.club_config order by 1;        -- todos v1.3
select column_default from information_schema.columns where table_schema = 'public'
   and table_name = 'club_config' and column_name = 'aviso_privacidad_version';         -- 'v1.3'::text
select to_regprocedure('public.club_invitaciones_grupales_mes(date,text)'),
       to_regprocedure('public.club_cumple_preparar(uuid,text)');                       -- null, null
```

Además: anotar en Cloudflare → Workers & Pages → `satori-club` → **Deployments** cuál es el deploy de producción actual
(commit y hora): es el destino de la vuelta atrás.

## Merge y lo que se mira apenas termina

1. Firma del dueño sobre el SHA de cabeza, Gate verde de ESE SHA, hora CR de madrugada. Humo «antes».
2. Merge (`satori-merge-y-deploy` §3). Anotar SHA del merge y hora `-06:00`.
3. **En los minutos siguientes**, en el commit del merge (`gh api repos/CachoSatori/satori-app/commits/<merge>/check-runs`):
   - **«Supabase Preview»** → `success`.
   - **«Cloudflare Pages: satori-club»** → `success`.
   - «Deploy to GitHub Pages» → `success`.
4. Humo «después» (abajo). Si los tres en verde y el humo coincide: bitácora y listo.

## Humo después (prod, solo lectura)

```sql
select version, name from supabase_migrations.schema_migrations where version = '290';  -- 1 fila: 290 club_aviso_v1_4_invitaciones_mes
select location_id, aviso_privacidad_version from public.club_config order by 1;        -- todos v1.4
select version, sha256_es, sha256_en from public.club_avisos_privacidad where version = 'v1.4';  -- las huellas de arriba
select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where oid in ('public.club_invitaciones_grupales_mes(date,text)'::regprocedure,
               'public.club_cumple_preparar(uuid,text)'::regprocedure);                 -- los md5 de arriba
select has_function_privilege('anon', 'public.club_cumple_preparar(uuid,text)', 'EXECUTE');  -- false
```

- Club web: abrir el aviso de privacidad en `club.satoricostarica.com` (ES y EN): «Sus derechos» sin «desde el portal». `curl -si https://club.satoricostarica.com/api/salud` como siempre (§4 de `satori-merge-y-deploy`).
- App: Tablero del Club → «Invitaciones grupales» carga (sin invitaciones: «Ningún negocio ganó ni usó…»).
- **Criterio de parada:** cualquier check en rojo, locales que no quedaron en v1.4, md5 distinto o el aviso del club-web en
  v1.3 con la base en v1.4 (o al revés) → vuelta atrás **ya**, abajo.

## Vuelta atrás

### A. Branching falló y Pages `satori-club` salió (lo más probable y lo más grave)

**Pages vuelve al deploy anterior en el acto** (no esperar al revert):

1. Cloudflare dashboard → **Workers & Pages** → proyecto **`satori-club`** → **Deployments**.
2. En **All deployments**, el deploy de **producción anterior** al merge (el anotado en el humo «antes»): menú de tres
   puntos → **Rollback to this deployment** → confirmar. Es instantáneo; el club-web vuelve a mandar v1.3 y la base (que
   sigue en v1.3) acepta las altas.
3. Verificar (sin dar de alta a nadie) que el aviso publicado vuelva a decir «desde el portal» (v1.3).
4. Después, con calma: PR de **revert** del merge (`satori-merge-y-deploy` §6: nunca `git reset`). Como la 290 **no** quedó
   en el ledger, el revert saca también su `.sql`. Mientras el revert no esté, **no** reintentar Branching.

### B. Branching salió y Pages `satori-club` falló

La base ya exige v1.4: hay que publicar el club-web nuevo. Cloudflare → `satori-club` → Deployments → el deploy fallido →
**Retry deployment**. Si vuelve a fallar en minutos: correr `scripts/sql/290_rollback.sql` **como migración nueva con
firma** (regla 10: la 290 ya está en el ledger y su `.sql` se queda en `main`) para volver el aviso vigente a v1.3, y
revert del código del club-web.

### C. Todo salió pero hay que deshacer la 290 (en otro momento)

`scripts/sql/290_rollback.sql`: saca `club_invitaciones_grupales_mes` y `club_cumple_preparar` y vuelve default y locales a
v1.3. La fila v1.4 de `club_avisos_privacidad` **queda** (solo inserción) y quien aceptó v1.4 conserva esa versión. Con la
290 en el ledger de prod va como **migración nueva** (regla 10) y **el mismo día** el revert del club-web a v1.3 y de la
app (si no, la base rechaza las altas y el Inicio no puede mandar saludos). Orden recomendado: Pages `satori-club` al
deploy anterior → migración de vuelta atrás → revert del PR.

## Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué | SHA | Resultado |
|---|---|---|---|---|
| 2026-12-19 | agente | Ronda 1: 290 aplicada en STAGING (archivo + fila `290 club_aviso_v1_4_invitaciones_mes`) | e2bdf5c | 290-OK (ronda 1) |
| 2026-12-19 | agente | Ronda 2: deshecha en STAGING, batería, reaplicada con la misma fila; md5 = archivo | 3058e82 | 290-OK 27/27 · 11 mutaciones |
| 2026-12-19 | agente | Ronda 3: la 290 no cambia (md5 `club_cumple_preparar` en STAGING = archivo). Casos nuevos de permisos de `club_cumple_preparar` (C2–C4 vía `preparar_como`, C3 exige 42501) y mutaciones M12 (sin chequeo de rol) y M13 (sin `club_exigir_local`), corridos en STAGING en una transacción descartada sobre la 290 ya aplicada (subconjunto de cumpleaños: datos ficticios + C1–C4 + M12/M13) | b28c3f5 | 290-subconjunto-OK 7 de 7 (M12 y M13 muerden) |
