# Portal del Club de PRUEBA (staging): cómo se crea, paso a paso

> **Nada de esto está creado todavía.** El dueño aprobó tenerlo el 28-dic, para abrir la tarjeta de prueba de Apple en su iPhone. Sirve después para
> mirar cada cambio del portal antes de que llegue a los clientes. Ninguna clave pasa por el chat, por el repo ni por un PR.

## 0. Antes que nada: la base de staging tiene datos de personas
La base de staging **no está anonimizada** (medido el 28-dic, solo con conteos): tiene contactos que no son ficticios; los links de portal no se revisaron. Por eso el sitio de prueba va
**detrás de Cloudflare Access**: solo entra quien esté en la lista. Además, el Worker de prueba comprueba en cada pedido el pase firmado que da Access
(firma, equipo, aplicación y vencimiento; `club-web/worker/acceso.js`). Si Access falta o está mal puesto, el sitio carga vacío y no entrega ningún dato
(error 403). Anonimizarla está en [SPEC-anonimizar-staging](../specs/SPEC-anonimizar-staging.md); no hace falta para esto mientras Access esté prendido.

## 1. Qué es cada pieza

| Pieza | De verdad | De prueba |
|---|---|---|
| Sitio (Pages) | `satori-club` | `satori-club-staging` → `https://satori-club-staging.pages.dev` |
| API (Worker) | `satori-club-api` (`club-web/worker/wrangler.toml`) | `satori-club-api-staging` (`club-web/worker-staging/wrangler.toml`) |
| Base | prod | staging |
| Quién entra | cualquiera | solo la lista de Access |

**Por qué no se pueden cruzar** (pruebas: `club-web/worker/entorno.test.mjs`):
- La base de staging está escrita en el archivo del Worker de prueba. Con otra, o si el Worker de verdad apunta a staging, responde 503 (`entorno_equivocado`).
- El sitio de prueba se reconoce por su dirección y lo dice en cada pedido. Si el binding quedó en el Worker del otro, 503.
- Lo que se carga a mano en Cloudflare tiene nombre propio (`STAGING_…`, `CLUB_API_STAGING`): puesto por error en el de verdad, no pisa nada y nadie lo lee. Al revés tampoco: con el nombre
  viejo, el de prueba queda sin configurar.
- El build se frena si el proyecto y `VITE_CLUB_URL` no son del mismo sitio.
- Los topes por IP tienen contadores propios.

**Cómo se ve que es de prueba:** franja roja fija «SITIO DE PRUEBA · no sirve en el restaurante» y «PRUEBA» en el título. **Buscadores:** `noindex` en la página y en cada archivo, y
además Access no los deja entrar.

## 2. Claves: nombre y lugar (sin valores)

| Nombre | Dónde | Tipo | Qué es |
|---|---|---|---|
| `NODE_VERSION` | Pages de prueba → Variables | Texto | `22` |
| `VITE_CLUB_URL` | Pages de prueba → Variables | Texto | La dirección del sitio de prueba, sin barra final |
| `TEAM_DOMAIN` | Worker de prueba → Variables | Texto | La dirección del equipo de Access: `https://<equipo>.cloudflareaccess.com` |
| `POLICY_AUD` | Worker de prueba → Variables | Texto | El «AUD tag» de la aplicación de Access **sin** el `*`: 64 letras y números |
| `STAGING_SUPABASE_ANON_KEY` | Worker de prueba → Variables | Texto | La clave pública (anon) de **staging** |
| `STAGING_CLUB_WEB_KEY` en el Worker de prueba **y** `CLUB_WEB_KEY` en Supabase staging → Edge Functions → Secrets | Los dos lugares | Secret | El mismo valor en los dos. Nueva; nunca la de prod |
| `STAGING_CLUB_PASE_SYNC_KEY` en el Worker de prueba **y** `CLUB_PASE_SYNC_KEY` en Supabase staging | Los dos lugares | Secret | El mismo valor en los dos. Otra, nueva |
| `CLUB_WEB_ORIGIN` | Supabase staging → Secrets | Secret | La dirección del sitio de prueba |
| `WALLET_ENTORNO` | Supabase staging → Secrets | Secret | `stg` (si ya está, no se toca) |
| Los seis `APPLE_*` | Supabase staging → Secrets | Secret | Cuando Apple active la cuenta: `WALLET-APPLE-ACTIVACION.md` §3 (llega con el PR #707) |

`CLUB_ENTORNO`, `SUPABASE_URL` y la clave de prueba de Turnstile ya están en el archivo del Worker: **no se cargan en el panel**.

**Por qué en Supabase los nombres no cambian:** la función `club-pase` es la misma en los dos proyectos. Darle nombres de staging obliga a cambiar y volver a desplegar la función que
usan los clientes. Ahí la protección es una lectura de control: se entra por un enlace que ya lleva el proyecto de prueba, y se lee la dirección antes de pegar.

## 3. Pasos del dueño, de a uno
Van después de mergear el PR que trae esto. Un agente te guía: hacés uno, avisás y seguís.

**Regla de siempre, antes de tocar Guardar:** leé el nombre en la pantalla.
- En **Cloudflare** tiene que terminar en **`-staging`**. `satori-club` y `satori-club-api`, sin nada más, son los de los clientes: **salí sin guardar**.
- En **Supabase**, la dirección del navegador tiene que decir **`hwiatgicyyqyezqwldia`**. Si dice otra cosa, **no pegues nada**.

### 🟧 CLOUDFLARE · Worker `satori-club-api-staging` (el motor de prueba)
1. **Crear el motor.** Workers & Pages → Create → importar el repositorio `CachoSatori/satori-app`. Es uno **nuevo**: no abras uno que ya exista. Nombre: `satori-club-api-staging`.
   Rama: `main`. Build command: vacío. Deploy command: `npx wrangler deploy`. Root directory: `club-web/worker-staging`. Sin builds de otras ramas. Leer el nombre y crear.
   *(Si después aparece un PR de Cloudflare para «arreglar el nombre», no se acepta: avisá.)*

### 🟦 CLOUDFLARE · Pages `satori-club-staging` (la página de prueba)
2. **Crear la página.** Workers & Pages → Create → **Pages** → el mismo repositorio. También es **nueva**. Nombre: `satori-club-staging`. Rama: `main`. Build command:
   `npm ci && npm run build`. Output: `dist`. Root directory: `club-web`. En variables: `NODE_VERSION` = `22` y `VITE_CLUB_URL` = `https://satori-club-staging.pages.dev`. Leer el
   nombre y crear. *(Si Cloudflare le puso otra dirección, pasámela antes de seguir: hay que corregir `VITE_CLUB_URL`.)*
3. **Poner la puerta.** En `satori-club-staging`: Settings → General → **Enable access policy**.
   - **Si es la primera vez, Cloudflare te pide crear un equipo y elegir un plan.** Poné un nombre corto (queda en la dirección donde se entra) y elegí el plan **Free**: gratis hasta 50
     usuarios. Puede pedir una tarjeta igual; con el Free no cobra. Si la pantalla muestra un monto distinto de cero, no aceptes y avisá.
   - Después **Manage** → abrir la política → acción **Allow**, regla **Emails**, y solo los correos que van a probar. Nunca «Everyone».
4. **Que la puerta cubra la dirección principal.** Ahí mismo, en la aplicación: **Configure** → «Public hostname» → borrar el `*` del subdominio.
   **⚠️ ALTO, antes de guardar:** lo que queda en pantalla tiene que ser exactamente **`satori-club-staging.pages.dev`** (con la dirección del paso 2, si Cloudflare le puso otra). **Si dice
   otra cosa, salí sin guardar:** le estarías poniendo la puerta a la página de los clientes. *(Si al guardar da error, cambiale el nombre a la aplicación y probá de nuevo.)*
5. **Volver a poner la puerta de las otras direcciones.** El paso 4 las dejó abiertas. Volver a `satori-club-staging` → Settings → General → otra vez **Enable access policy**.
   En Zero Trust → Access controls → Applications tienen que verse **dos** de `satori-club-staging`: una con `*` y otra sin `*`. La regla del paso 3 (Allow, solo esos correos) va en las dos.
6. **Probar la puerta, en una ventana privada.** Abrir la dirección principal y también una de las largas (Deployments → la primera → algo como
   `https://a1b2c3d4.satori-club-staging.pages.dev`). **Las dos** tienen que pedir el correo. Si una abre directo, parar y avisar. Abrir también la página de los clientes: tiene que abrir
   **sin** pedir nada.

### 🟧 CLOUDFLARE · Worker `satori-club-api-staging`
7. **Decirle al motor cuál es la puerta.** En Zero Trust → Access controls → Applications → la de `satori-club-staging` que **no** tiene `*` → Edit → Additional settings: copiar el **AUD
   tag** y salir sin cambiar nada. En el motor `satori-club-api-staging`: Settings → Variables and Secrets → texto `POLICY_AUD` = ese código, y texto `TEAM_DOMAIN` = la dirección del equipo
   (`https://<equipo>.cloudflareaccess.com`, la que se ve al pedir el correo).
8. **Darle la clave pública de prueba.** En el mismo lugar: texto **`STAGING_SUPABASE_ANON_KEY`**. Se copia de [las claves del proyecto de prueba](https://supabase.com/dashboard/project/hwiatgicyyqyezqwldia/settings/api-keys)
   (la dirección tiene que decir `hwiatgicyyqyezqwldia`): la pública, «anon».

### 🟧 CLOUDFLARE · Worker `satori-club-api-staging` + 🟩 SUPABASE · proyecto STAGING
9. **Primera clave.** Antes de copiar nada, dejá abiertas las dos pantallas: el motor (Settings → Variables and Secrets) y
   [los secretos del proyecto de prueba](https://supabase.com/dashboard/project/hwiatgicyyqyezqwldia/functions/secrets). En la Mac, en Terminal:
   `openssl rand -base64 48 | tr -d '\n' | pbcopy`. No se ve nada: quedó copiada. Pegarla en los dos lugares:
   - en el **motor**, como **Secret** `STAGING_CLUB_WEB_KEY`;
   - en **Supabase**, con el nombre `CLUB_WEB_KEY`. **⚠️ ALTO, antes de guardar:** la dirección tiene que decir `hwiatgicyyqyezqwldia`. Si no, cerrá sin guardar.
10. **Su huella.** Sin copiar otra cosa, en Terminal: `pbpaste | shasum -a 256 | cut -c1-64`. Lo que aparece (64 letras y números) **es la huella, no la clave**: eso sí
    se pasa por el chat. La clave, nunca.
11. **Segunda clave.** Repetir **solo** el paso 9, con el mismo ALTO: en el motor, `STAGING_CLUB_PASE_SYNC_KEY`; en Supabase, `CLUB_PASE_SYNC_KEY`. Esta no lleva huella.

### 🟩 SUPABASE · proyecto STAGING
12. **Decirle cuál es la página.** En [los secretos del proyecto de prueba](https://supabase.com/dashboard/project/hwiatgicyyqyezqwldia/functions/secrets), con el mismo **ALTO** (`hwiatgicyyqyezqwldia` en la
    dirección): `CLUB_WEB_ORIGIN` = la dirección de la página de prueba. Mirar que `WALLET_ENTORNO` esté en la lista; si está, no se toca; si no está, crearlo con `stg`.

### 🟦 CLOUDFLARE · Pages `satori-club-staging`
13. **Conectar la página con el motor, al final.** Settings → Bindings → Service binding: nombre **`CLUB_API_STAGING`**, servicio `satori-club-api-staging`. En Settings → Builds → Branch control,
    vistas previas: None. Después Deployments → volver a desplegar. Avisar en el chat: «listo el portal de prueba».

### 🆘 Si guardaste algo en el lugar equivocado
**Avisá en el chat en el momento, y no borres ni «arregles» nada.** Decí qué paso era y en qué pantalla quedó; nunca el valor.

| Dónde quedó | Qué les pasa a los clientes | Qué se hace |
|---|---|---|
| Un `STAGING_…`, `POLICY_AUD` o `TEAM_DOMAIN` en `satori-club-api`, o `CLUB_API_STAGING` en `satori-club` | Nada: ahí nadie los lee | Se borra con calma |
| La puerta en la dirección de los clientes (paso 4) | El portal les pide un correo | **Urgente:** Zero Trust → Access controls → Applications → borrar **esa** aplicación, con el agente mirando. Vuelve solo |
| `CLUB_WEB_KEY` en el Supabase de los clientes | El portal sigue; fallan los pases de Google Wallet | **Urgente:** el valor anterior no se puede leer, así que va una clave nueva, **en el orden de abajo** |
| `CLUB_PASE_SYNC_KEY` en el Supabase de los clientes | El portal sigue; los pases de las bajas no se vencen solos | Clave nueva en los dos lugares, con tu firma |
| `CLUB_WEB_ORIGIN` en el Supabase de los clientes | El portal sigue; no se pueden agregar pases de Google Wallet: el botón da error (502). No sale ningún pase con la dirección cambiada | **Urgente:** volver a poner la dirección del Club, con tu firma |

**Clave nueva sin cortar el portal.** No se usa `club_web_clave_cargar`: anula la anterior en el momento y el portal queda cortado hasta cambiar el Worker. Mientras las dos huellas están activas,
sirven las dos claves. En prod, los dos SQL llevan **firma del dueño y los corre el coordinador**; el dueño solo genera la clave, la pega y pasa la huella.
1. Coordinador: sumar la huella nueva, sin anular la vieja.
   ```sql
   insert into public.club_web_clave (sha256) values ('<huella nueva>') on conflict (sha256) do update set revocada_en = null;
   ```
2. Dueño: pegar la clave nueva como `CLUB_WEB_KEY` en el Worker y en el Supabase del mismo proyecto.
3. Comprobar que abre un portal y que el botón de Google Wallet responde. Si algo falla, parar: la vieja sigue activa.
4. Coordinador: recién ahí, anular la vieja. Si la nueva no está activa, no cambia nada.
   ```sql
   update public.club_web_clave set revocada_en = now()
    where revocada_en is null and sha256 <> '<huella nueva>'
      and exists (select 1 from public.club_web_clave where sha256 = '<huella nueva>' and revocada_en is null);
   ```

## 4. Lo que hace un agente
- **Sin pedir nada:** revisar que quedó bien (§5) con lecturas.
- **Con el OK del dueño, SOLO en el proyecto STAGING:**
  - Antes de cualquier cambio, comprobar que la referencia del proyecto conectado es `REF_STAGING` (`club-web/worker/entorno.js`). La versión de la última migración no alcanza.
  - Cargar la huella del paso 10. **⚠️ `club_web_clave_cargar` anula todas las claves anteriores: en prod deja a los clientes sin portal.** El dueño no la corre nunca, y el agente la corre
    **solo así**, que donde ya hay una clave activa (prod) no hace nada y no devuelve filas:
    ```sql
    select public.club_web_clave_cargar('<huella>')
     where not exists (select 1 from public.club_web_clave where revocada_en is null);   -- tiene que dar 1
    ```
    El 28-dic la tabla de staging estaba vacía: carga bien. **Si no devuelve filas, ya hay una clave activa:** parar y volver a mirar la referencia del proyecto. Si no es la de staging, no se sigue. Si lo
    es, ver quién usa esa clave y seguir «Clave nueva sin cortar el portal» (§3), con `STAGING_CLUB_WEB_KEY` en el Worker de prueba.
  - Cargar la dirección nueva (igual a `CLUB_WEB_ORIGIN`; los QR con la dirección anterior dejan de leerse en la app de staging). Va después de la huella, que existe solo en staging: en prod no cambia
    ninguna fila.
    ```sql
    update public.club_config_global set club_url = '<dirección de prueba>'
     where exists (select 1 from public.club_web_clave where sha256 = '<huella>' and revocada_en is null);   -- UPDATE 1
    ```
  - Crear una persona ficticia y darle su link · aplicar la 328 y desplegar la función `club-pase` del #707 · prender `wallet_apple_activo` solo en el local de prueba.
- **Nunca:** cargar claves, tocar el proyecto de Pages o el Worker de verdad.

## 5. Cómo se comprueba
1. En una ventana privada, la dirección principal y una larga (con código adelante) piden identificarse. Con un correo que no está en la lista, no entra.
2. Ya adentro: franja roja y «PRUEBA» en el título.
3. `<dirección>/api/salud`: todo en `true`. Con `entorno_equivocado`, el binding o la base están mal; con `falta_el_binding_club_api_staging`, falta el paso 13
   o volver a desplegar. `falta_configurar_access`: falta el paso 7 o quedó mal copiado. `sin_acceso` estando adentro: el `POLICY_AUD` es el de la otra aplicación (la del `*`).
4. El portal de la persona ficticia abre. En el iPhone, usar **Safari** (dentro de otra app no guarda la identificación).
5. El sitio de verdad sigue igual: `/api/salud` en `true` y sin franja.

## 6. Costo
Entra en el plan gratis de Cloudflare: sin costo por el sitio ni por el Worker. Comparte con el de verdad los límites de la cuenta: 100.000 pedidos por día (sitio y Worker cuentan
los dos), 500 publicaciones de Pages por mes, 3.000 minutos de build de Workers por mes y 5 tareas programadas (este suma una). Si la cuenta ya es paga, tampoco suma un cargo fijo. Cada cambio en `club-web`
publica los dos sitios. **Access es gratis hasta 50 usuarios** (plan Zero Trust Free, [Cloudflare](https://developers.cloudflare.com/changelog/post/2026-11-25-activate-pay-as-you-go-cli-mcp/)). La primera vez pide crear el equipo, elegir el plan y dejar una forma de pago, aunque
con el Free [no cobra](https://developers.cloudflare.com/cloudflare-one/setup/).

## 7. Apagarlo
Pausar los deploys o borrar `satori-club-staging` y `satori-club-api-staging` en Cloudflare. **⚠️ ALTO, antes de borrar:** el nombre en pantalla tiene que terminar en `-staging`; si no, salí. Borrar también sus dos aplicaciones de Access, y devolver `club_url` y `CLUB_WEB_ORIGIN` de staging a su valor anterior. El de verdad no se
entera.
