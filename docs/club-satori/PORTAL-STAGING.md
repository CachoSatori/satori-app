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
| `SUPABASE_ANON_KEY` | Worker de prueba → Variables | Texto | La clave pública (anon) de **staging** |
| `CLUB_WEB_KEY` | Worker de prueba **y** Supabase staging → Edge Functions → Secrets | Secret | La misma en los dos. Nueva; nunca la de prod |
| `CLUB_PASE_SYNC_KEY` | Los mismos dos lugares | Secret | La misma en los dos. Otra, nueva |
| `CLUB_WEB_ORIGIN` | Supabase staging → Secrets | Secret | La dirección del sitio de prueba |
| `WALLET_ENTORNO` | Supabase staging → Secrets | Secret | `stg` (si ya está, no se toca) |
| Los seis `APPLE_*` | Supabase staging → Secrets | Secret | Cuando Apple active la cuenta: `WALLET-APPLE-ACTIVACION.md` §3 (llega con el PR #707) |

`CLUB_ENTORNO`, `SUPABASE_URL` y la clave de prueba de Turnstile ya están en el archivo del Worker: **no se cargan en el panel**.

## 3. Pasos del dueño, de a uno
Van después de mergear el PR que trae esto. Un agente te guía: hacés uno, avisás y seguís. **Antes de guardar, leé el nombre de arriba de la pantalla: tiene que
terminar en `-staging`.** Si no, salí sin guardar.

### 🟧 CLOUDFLARE · Worker `satori-club-api-staging` (el motor de prueba)
1. **Crear el motor.** Workers & Pages → Create → importar el repositorio `CachoSatori/satori-app`. Nombre: `satori-club-api-staging`. Rama: `main`. Build command: vacío.
   Deploy command: `npx wrangler deploy`. Root directory: `club-web/worker-staging`. Sin builds de otras ramas. Crear. *(Si después aparece un PR de Cloudflare
   para «arreglar el nombre», no se acepta: avisá.)*

### 🟦 CLOUDFLARE · Pages `satori-club-staging` (la página de prueba)
2. **Crear la página.** Workers & Pages → Create → **Pages** → el mismo repositorio. Nombre: `satori-club-staging`. Rama: `main`. Build command: `npm ci && npm run build`.
   Output: `dist`. Root directory: `club-web`. En variables: `NODE_VERSION` = `22` y `VITE_CLUB_URL` = `https://satori-club-staging.pages.dev`. Crear.
   *(Si Cloudflare le puso otra dirección, pasámela antes de seguir: hay que corregir `VITE_CLUB_URL`.)*
3. **Poner la puerta.** En esa página: Settings → General → **Enable access policy**. Después **Manage** → abrir la política → acción **Allow**, regla **Emails**, y solo los
   correos que van a probar. Nunca «Everyone».
4. **Que la puerta cubra la dirección principal.** Ahí mismo, en la aplicación: **Configure** → en «Public hostname», borrar el `*` del subdominio → guardar. *(Si da error, cambiarle el nombre
   a la aplicación y guardar de nuevo.)*
5. **Volver a poner la puerta de las otras direcciones.** El paso 4 las dejó abiertas. Volver a la página → Settings → General → otra vez **Enable access policy**.
   En Zero Trust → Access controls → Applications tienen que verse **dos**: una con `*` y otra sin `*`. La regla del paso 3 (Allow, solo esos correos) va en las dos.
6. **Probar la puerta, en una ventana privada.** Abrir la dirección principal y también una de las largas (Deployments → la primera → algo como
   `https://a1b2c3d4.satori-club-staging.pages.dev`). **Las dos** tienen que pedir el correo. Si una abre directo, parar y avisar.

### 🟧 CLOUDFLARE · Worker `satori-club-api-staging`
7. **Decirle al motor cuál es la puerta.** En Zero Trust → Access controls → Applications → la que **no** tiene `*` → Edit → Additional settings: copiar el **AUD tag**. En el motor: Settings →
   Variables and Secrets → texto `POLICY_AUD` = ese código, y texto `TEAM_DOMAIN` = la dirección del equipo (`https://<equipo>.cloudflareaccess.com`, la que se ve al
   pedir el correo).
8. **Darle la clave pública de prueba.** En el mismo lugar: texto `SUPABASE_ANON_KEY`. Se copia del proyecto de Supabase **STAGING** → Project Settings → API Keys.

### 🟧 CLOUDFLARE · Worker `satori-club-api-staging` + 🟩 SUPABASE · proyecto STAGING
9. **Primera clave.** En la Mac, en Terminal: `openssl rand -base64 48 | tr -d '\n' | pbcopy`. No se ve nada: quedó copiada. Pegarla como **Secret** `CLUB_WEB_KEY` en los dos lugares:
   el motor, y Supabase STAGING → Edge Functions → Secrets.
10. **Su huella.** Sin copiar otra cosa, en Terminal: `pbpaste | shasum -a 256 | cut -c1-64`. Lo que aparece (64 letras y números) **es la huella, no la clave**: eso sí
    se pasa por el chat. La clave, nunca.
11. **Segunda clave.** Repetir **solo** el paso 9, con el nombre `CLUB_PASE_SYNC_KEY`. Esta no lleva huella.

### 🟩 SUPABASE · proyecto STAGING
12. **Decirle cuál es la página.** Edge Functions → Secrets: `CLUB_WEB_ORIGIN` = la dirección de la página de prueba. Mirar que `WALLET_ENTORNO` esté en la lista; si no está,
    crearlo con `stg`.

### 🟦 CLOUDFLARE · Pages `satori-club-staging`
13. **Conectar la página con el motor, al final.** Settings → Bindings → Service binding: nombre `CLUB_API`, servicio `satori-club-api-staging`. En Settings → Builds → Branch control,
    vistas previas: None. Después Deployments → volver a desplegar. Avisar en el chat: «listo el portal de prueba».

## 4. Lo que hace un agente
- **Sin pedir nada:** revisar que quedó bien (§5) con lecturas.
- **Con el OK del dueño, SOLO en el proyecto STAGING:**
  - Cargar la huella del paso 10: `select public.club_web_clave_cargar('<huella>');` → da `1`. **⚠️ Esa función anula todas las claves anteriores: corrida en prod deja a los clientes sin
    portal.** Antes, comprobar que la conexión es la de staging (`select max(version) from supabase_migrations.schema_migrations` no alcanza: mirar la referencia del proyecto,
    `REF_STAGING` en `club-web/worker/entorno.js`). El dueño no la corre nunca.
  - Cargar la dirección nueva en `club_config_global.club_url` (tiene que ser igual a `CLUB_WEB_ORIGIN`; los QR con la dirección anterior dejan de leerse en la app de staging).
  - Crear una persona ficticia y darle su link · aplicar la 328 y desplegar la función `club-pase` del #707 · prender `wallet_apple_activo` solo en el local de prueba.
- **Nunca:** cargar claves, tocar el proyecto de Pages o el Worker de verdad.

## 5. Cómo se comprueba
1. En una ventana privada, la dirección principal y una larga (con código adelante) piden identificarse. Con un correo que no está en la lista, no entra.
2. Ya adentro: franja roja y «PRUEBA» en el título.
3. `<dirección>/api/salud`: todo en `true`. Con `entorno_equivocado`, el binding o la base están mal; con `falta_el_binding_club_api`, falta el paso 13
   o volver a desplegar. `falta_configurar_access`: falta el paso 7 o quedó mal copiado. `sin_acceso` estando adentro: el `POLICY_AUD` es el de la otra aplicación (la del `*`).
4. El portal de la persona ficticia abre. En el iPhone, usar **Safari** (dentro de otra app no guarda la identificación).
5. El sitio de verdad sigue igual: `/api/salud` en `true` y sin franja.

## 6. Costo
Entra en el plan gratis de Cloudflare: sin costo por el sitio ni por el Worker. Comparte con el de verdad los límites de la cuenta: 100.000 pedidos por día (sitio y Worker cuentan
los dos), 500 publicaciones de Pages por mes, 3.000 minutos de build de Workers por mes y 5 tareas programadas (este suma una). Si la cuenta ya es paga, tampoco suma un cargo fijo. Cada cambio en `club-web`
publica los dos sitios. Access: gratis para pocos usuarios según lo conocido (hasta 50); **no está confirmado en la documentación leída**, y al activarlo Cloudflare puede pedir una forma de pago: leer la pantalla antes de aceptar.

## 7. Apagarlo
Pausar los deploys o borrar `satori-club-staging` y `satori-club-api-staging` en Cloudflare (leer el nombre dos veces), y devolver `club_url` y `CLUB_WEB_ORIGIN` de staging a su valor anterior. El de verdad no se
entera.
