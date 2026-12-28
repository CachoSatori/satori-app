# Portal del Club de PRUEBA (staging): cómo se crea, paso a paso

> **Nada de esto está creado todavía.** El dueño aprobó tenerlo el 28-dic, para abrir la tarjeta de prueba de Apple en su iPhone. Sirve después para
> mirar cada cambio del portal antes de que llegue a los clientes. Ninguna clave pasa por el chat, por el repo ni por un PR.

## 0. Antes que nada: la base de staging tiene datos de personas
La base de staging **no está anonimizada** (medido el 28-dic, solo con conteos): tiene contactos que no son ficticios; los links de portal no se revisaron. Por eso el sitio de prueba va
**detrás de Cloudflare Access**: solo entra quien esté en la lista. Si Access no está prendido, el sitio carga vacío y no entrega ningún dato
(`falta_cloudflare_access`). Anonimizarla está en [SPEC-anonimizar-staging](../specs/SPEC-anonimizar-staging.md); no hace falta para esto mientras Access esté prendido.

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
| `SUPABASE_ANON_KEY` | Worker de prueba → Variables | Texto | La clave pública (anon) de **staging** |
| `CLUB_WEB_KEY` | Worker de prueba **y** Supabase staging → Edge Functions → Secrets | Secret | La misma en los dos. Nueva; nunca la de prod |
| `CLUB_PASE_SYNC_KEY` | Los mismos dos lugares | Secret | La misma en los dos. Otra, nueva |
| `CLUB_WEB_ORIGIN` | Supabase staging → Secrets | Secret | La dirección del sitio de prueba |
| `WALLET_ENTORNO` | Supabase staging → Secrets | Secret | `stg` (si ya está, no se toca) |
| Los seis `APPLE_*` | Supabase staging → Secrets | Secret | Cuando Apple active la cuenta: `WALLET-APPLE-ACTIVACION.md` §3 (llega con el PR #707) |

`CLUB_ENTORNO`, `SUPABASE_URL` y la clave de prueba de Turnstile ya están en el archivo del Worker: **no se cargan en el panel**.

## 3. Pasos del dueño, de a uno
Solo los puede hacer el dueño: son su cuenta de Cloudflare y sus claves. Va después de mergear el PR que trae esto. Leé siempre el nombre en pantalla: **termina en
`-staging`**.

**Worker de prueba**
1. Cloudflare → **Workers & Pages** → **Create** → importar un repositorio → `CachoSatori/satori-app`. Nombre: `satori-club-api-staging`.
2. Rama `main` · Build command: vacío · Deploy command: `npx wrangler deploy` · **Root directory: `club-web/worker-staging`** · sin builds de otras ramas. Crear.
3. En **Settings → Build → Build watch paths**: `club-web/**` (con dos asteriscos).
4. Si Cloudflare abre un PR para «arreglar el nombre» del Worker, **no se mergea**: la carpeta del paso 2 está mal.
5. **Settings → Variables and Secrets** → agregar `SUPABASE_ANON_KEY` (texto). Se copia de Supabase **staging** → Project Settings → API Keys.

**Las dos claves** (en la Mac, en Terminal; no se ven en pantalla)
6. `openssl rand -hex 32 | tr -d '\n' | pbcopy` → queda copiada. Pegarla como Secret `CLUB_WEB_KEY` en el Worker de prueba y en Supabase **staging** → Edge Functions → Secrets.
7. **Sin copiar otra cosa:** `pbpaste | shasum -a 256 | cut -c1-64 | tr -d '\n' | pbcopy` → ahora está copiada su huella. En Supabase **staging** → SQL Editor:
   `select public.club_web_clave_cargar('<pegar la huella>');`. Tiene que dar `1`.
8. Repetir solo el paso 6 para `CLUB_PASE_SYNC_KEY`, en los mismos dos lugares.

**Sitio de prueba**
9. **Workers & Pages** → **Create** → **Pages** → conectar el mismo repositorio. Nombre: `satori-club-staging`.
10. Rama `main` · Build command `npm ci && npm run build` · Output `dist` · **Root directory `club-web`**. Antes de crear, en variables: `NODE_VERSION` = `22` y
    `VITE_CLUB_URL` = `https://satori-club-staging.pages.dev`. Crear.
11. Mirar qué dirección le dio Cloudflare. Si le agregó algo (`satori-club-staging-xxx.pages.dev`), corregir `VITE_CLUB_URL` con esa y volver a desplegar.
12. **Settings → Bindings** → Service binding: nombre `CLUB_API`, servicio **`satori-club-api-staging`**.
13. **Settings → Builds → Branch control**: sin vistas previas (Preview: None).

**Access: quién entra**
14. En el mismo proyecto, **Settings → Enable access policy** → **Manage** → abrir la aplicación → **Configure** → en **Public hostname**, borrar el `*` del
    subdominio y guardar. Así queda protegida la dirección principal (Cloudflare lo explica en [Known issues](https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain)).
15. En la política: acción **Allow**, regla **Emails**, y solo los correos que van a probar. Nunca «Everyone».
16. Pages → **Deployments** → volver a desplegar.

**Supabase staging**
17. Edge Functions → Secrets: `CLUB_WEB_ORIGIN` = la dirección del sitio, y revisar que `WALLET_ENTORNO` diga `stg`.
18. Avisar en el chat «listo el portal de prueba», **con la dirección y sin claves**.

## 4. Lo que hace un agente
- **Sin pedir nada:** revisar que quedó bien (§5) con lecturas.
- **Con el OK del dueño, en staging:** cargar la dirección nueva en `club_config_global.club_url` (tiene que ser igual a `CLUB_WEB_ORIGIN`; los QR con la dirección anterior dejan
  de leerse en la app de staging) · crear una persona ficticia y darle su link · aplicar la 328 y desplegar la función `club-pase` del #707 · prender
  `wallet_apple_activo` solo en el local de prueba.
- **Nunca:** cargar claves, tocar el proyecto de Pages o el Worker de verdad.

## 5. Cómo se comprueba
1. En una ventana privada, la dirección pide identificarse. Con un correo que no está en la lista, no entra.
2. Ya adentro: franja roja y «PRUEBA» en el título.
3. `<dirección>/api/salud`: todo en `true`. Con `entorno_equivocado`, el binding o la base están mal; con `falta_el_binding_club_api`, falta el paso 12 o volver a desplegar.
4. El portal de la persona ficticia abre. En el iPhone, usar **Safari** (dentro de otra app no guarda la identificación).
5. El sitio de verdad sigue igual: `/api/salud` en `true` y sin franja.

## 6. Costo
Entra en el plan gratis de Cloudflare: sin costo por el sitio ni por el Worker. Comparte con el de verdad los límites de la cuenta: 100.000 pedidos por día (sitio y Worker cuentan
los dos), 500 publicaciones de Pages por mes, 3.000 minutos de build de Workers por mes y 5 tareas programadas (este suma una). Si la cuenta ya es paga, tampoco suma un cargo fijo. Cada cambio en `club-web`
publica los dos sitios. Access: gratis para pocos usuarios según lo conocido (hasta 50); **no está confirmado en la documentación leída**, y al activarlo Cloudflare puede pedir una forma de pago: leer la pantalla antes de aceptar.

## 7. Apagarlo
Pausar los deploys o borrar `satori-club-staging` y `satori-club-api-staging` en Cloudflare (leer el nombre dos veces), y devolver `club_url` y `CLUB_WEB_ORIGIN` de staging a su valor anterior. El de verdad no se
entera.
