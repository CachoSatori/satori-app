# Apple Wallet: qué hay, qué falta cargar y cómo se enciende

> **Apagado.** Ningún cliente ve nada hasta que estén la migración 328, los seis secretos y la bandera del local. Las claves
> **nunca** pasan por el chat, por el repo ni por un PR. El recorrido con un iPhone real sigue pendiente (§6).

## 1. Cómo funciona
1. **Agregar.** En el portal, solo en iPhone, aparece «Agregar a Apple Wallet» si `club_config.wallet_apple_activo` está en
   `true` en el local de la persona. El botón abre `/api/portal/{token}/wallet/apple` → Worker → Edge `club-pase/apple` →
   la tarjeta firmada (`.pkpass`).
2. **Registrar.** El iPhone le avisa directo al Edge que tiene la tarjeta (`…/functions/v1/club-pase/apple/v1/…`, la dirección
   va dentro del pase) y deja su «push token». Se autoriza con un token propio de cada pase.
3. **Actualizar.** Cambian los créditos → la base ya anota un evento → cada 10 minutos el cron del Worker llama a
   `club-pase/apple-avisar` → Apple avisa al iPhone (aviso vacío) → el iPhone pide la lista de cambiados y el pase nuevo.
4. **Baja** o sin ningún rol vigente: mismo camino, y la tarjeta vuelve anulada, sin nombre, código, créditos ni links.
5. **«Regenerar» o «Revocar» el botón Canjear, «Regenerar QR» o pasar de socio a anfitrión:** la tarjeta anterior queda **reemplazada**. Su
   token deja de servir para bajar datos y para registrarse; el iPhone recibe un aviso más y baja su anulación: «Tarjeta reemplazada ·
   Agréguela de nuevo desde su portal», y que pida su link nuevo a Satori si el que tiene no abre (con el QR nuevo o al pasar a anfitrión
   cambia; la app se lo recuerda al manager, solo donde `wallet_apple_activo` está en true). La persona agrega otra (el portal se lo explica). Revocado: no hay tarjeta hasta que se regenere.
   Es así porque Apple no deja cambiar el token ni la serie de una tarjeta ya entregada: la serie lleva una huella de los tokens de la
   persona (`club_apple_serie`), sin columna nueva. Si el iPhone está sin señal, sigue mostrando lo último que bajó hasta que se conecte.

Código: `src/shared/wallet/` (`applePase.ts` arma y firma, `appleIdentidad.ts` revisa los secretos, `edgeApple.ts` las rutas,
`appleAvisos.ts` los avisos). La tarjeta no se puede compartir desde el iPhone (`sharingProhibited`). Hasta 20 iPhone por persona; después cede
el lugar el que hace más que no se registra. El servicio tiene un tope de 120 pedidos por minuto y por IP (en IPv6, por red /64) para lo que no trae un token válido. Google va por su camino de siempre. Apagar la bandera quita el botón y deja de dar tarjetas
nuevas; las ya agregadas **se siguen actualizando** (si no, quedarían con créditos viejos y una baja no se anularía).

## 2. Los avisos: certificado, no clave .p8
Se usa **el mismo certificado que firma el pase**: es lo que pide Apple en
[Adding a Web Service to Update Passes](https://developer.apple.com/documentation/walletpasses/adding-a-web-service-to-update-passes)
y es un secreto menos. Solo funcionan en el APNs de **producción**, también para los pases de staging.

- **Runtime real:** el coordinador lo comprobó en staging el 28-dic (`supabase-edge-runtime-1.79.1`, compatible con Deno 2.1.4):
  `Deno.createHttpClient({ cert, key, http1: false, http2: true })` presenta el certificado por HTTP/2 y Apple lo evalúa (rechazó
  uno falso con la alerta TLS `UnknownCA`). Un certificado rechazado llega como **excepción**, no como respuesta.
- **Clave .p8 (plan B, sin construir):** la documentación de APNs dice que una clave del equipo sirve para cualquier tema del equipo, y
  soporte de Apple dijo en su [foro](https://developer.apple.com/forums/thread/758991) que para pases el tema es el Pass Type ID.
  La guía de pases no la menciona. Se cambia escribiendo otro `CanalAvisos` en `appleAvisos.ts`; la cola no se toca.

## 3. Secretos (Supabase → Edge Functions → Secrets; los carga el dueño, un juego por proyecto)

| Nombre exacto | Staging | Prod |
|---|---|---|
| `APPLE_PASS_TYPE_ID` | `pass.com.satoricostarica.club.staging` | `pass.com.satoricostarica.club` |
| `APPLE_TEAM_ID` | el Team ID, cuando Apple confirme la cuenta | el mismo |
| `APPLE_PASS_CERT` | certificado del Pass Type ID **de staging**, en PEM | el de prod, en PEM |
| `APPLE_PASS_KEY` | su clave privada, en PEM y sin contraseña (`BEGIN PRIVATE KEY`) | la del de prod |
| `APPLE_WWDR_CERT` | el intermedio WWDR de Apple **que emitió ese certificado**, en PEM | el del de prod |
| `APPLE_PASS_WS_SECRET` | al azar, 32 caracteres o más | **otro** |

`CLUB_WEB_KEY`, `CLUB_WEB_ORIGIN`, `WALLET_ENTORNO` y `CLUB_PASE_SYNC_KEY` son los que ya usa Google. En el Worker no hay secretos nuevos.

- El Edge comprueba que sirvan juntos: Pass Type ID del ambiente, certificado de ese ID y de ese equipo, vigente, firmado por ese WWDR, y
  clave de ese certificado. Si algo no cierra responde 503, y el registro dice qué, sin mostrar valores.
- **No cambiar `APPLE_PASS_WS_SECRET`** con tarjetas en la calle: dejarían de actualizarse hasta que la persona las agregue de nuevo.
- **El certificado vence** (la fecha está en la cuenta de Apple). Vencido, no salen tarjetas ni avisos. Se renueva con el mismo Pass Type
  ID y se cambian `APPLE_PASS_CERT`, `APPLE_PASS_KEY` y, si cambió, `APPLE_WWDR_CERT`.

**Pasar a PEM** (en la Mac del dueño, en una carpeta que no se comparta; después se borra). En Acceso a Llaveros, exportar el
certificado **con su clave** como `pase.p12`:

```bash
openssl pkcs12 -in pase.p12 -clcerts -nokeys -out cert.pem
openssl pkcs12 -in pase.p12 -nocerts -nodes | openssl pkcs8 -topk8 -nocrypt -out clave.pem
openssl x509 -inform der -in AppleWWDRCA.cer -out wwdr.pem
openssl rand -hex 32 | pbcopy        # APPLE_PASS_WS_SECRET: queda copiado, no en pantalla
```
Si el primero falla con «unsupported», agregar `-legacy` después de `pkcs12`.

## 4. Orden para encender
1. Firma del dueño y migración **328** (`supabase/migrations/328_club_apple_aparatos.sql`; vuelta atrás en `scripts/sql/328_rollback.sql`).
   Sin ella el Edge responde error a Apple y Google sigue igual.
2. Los dos Pass Type ID y sus certificados en la cuenta de Apple; los secretos de **staging**.
3. Prueba en staging con un iPhone (§6). Recién después, los secretos de prod.
4. Cambiar el botón de texto por la insignia oficial «Add to Apple Wallet», bajada de
   [Apple](https://developer.apple.com/wallet/resources/): sus reglas no dejan dibujar una propia.
5. Bandera, local por local, con firma: `update public.club_config set wallet_apple_activo = true where location_id = '<local>';`

**Apagar:** la misma línea con `false`. No hace falta deploy.

## 5. Mirar que ande
En los registros del Worker, cada 10 minutos: `club-pase-apple-avisar` con `marcados`, `pendientes`, `avisados`, `muertos` y `fallidos`.
- Sin ese renglón: Apple sin configurar (ningún secreto cargado). No es un error.
- `status: 503`: secretos a medias o que no sirven juntos (el motivo, en el registro del Edge).
- `credencial: true`: Apple rechaza el certificado. No se pierde ningún aviso: salen cuando se arregle.
- `pendientes` que no baja: Apple no contesta o rechaza esos avisos.

## 6. Qué falta comprobar (no se puede sin la cuenta)
- Que Apple acepte el certificado real y que el iPhone agregue la tarjeta y se actualice solo.
- Si conviene mandar `apns-push-type`: la documentación no dice cuál es el de los pases, así que no se manda.
- Que el iPhone cambie una tarjeta reemplazada por su anulación.
- **La IP del tope.** Se usa `cf-connecting-ip`, la que pone Cloudflare; si no llega, no hay tope por IP (nunca bloquea a todos juntos). En staging, con
  la función desplegada: (1) 130 `GET …/apple/v1/devices/aparato-de-prueba/registrations/<passTypeId>` en un minuto desde una red: los últimos dan 429 (el tope
  es por instancia: puede hacer falta repetir); (2) enseguida, uno desde **otra red** (datos del celular): tiene que dar 204; (3) repetir (1) mandando un
  `cf-connecting-ip` y un `x-forwarded-for` inventados y distintos en cada pedido: tiene que seguir dando 429. Si (2) da 429, la dirección es
  compartida: se saca el tope. Si (3) pasa, la dirección se puede inventar: el tope no sirve, pero no bloquea a nadie.

Ya comprobado por el coordinador en staging: la puerta de Supabase deja pasar `GET`, `DELETE` y `Authorization: ApplePass …` hasta la función.
Icono: 38×38 puntos, la medida de la [guía de diseño vigente](https://developer.apple.com/design/human-interface-guidelines/wallet); los 29×29 son de la guía archivada de 2018.
Límite conocido, también de Google: un vencimiento o el cambio de mes no generan evento; la tarjeta los toma en el cambio siguiente o al deslizar para actualizarla.

### Propuesta (sin construir): cómo abrir la tarjeta de prueba en el iPhone del dueño
| | A · Portal del Club de staging | B · Servidor local en la Mac del dueño |
|---|---|---|
| Qué es | Un proyecto de Pages y un Worker de staging con el código de `main`, contra la base de staging | `club-web/dev-server.mjs` en la Mac, y el iPhone en el mismo Wi-Fi |
| Costo | Sin costo mensual en el plan gratis. Configurarlo una vez; el dueño carga las claves en el panel; `club_url` y `CLUB_WEB_ORIGIN` de staging pasan al dominio nuevo | Nada que publicar, pero la clave `CLUB_WEB_KEY` de staging tiene que estar en la Mac cada vez |
| Prueba | El camino completo, cron incluido, y sirve después para Google y para el portal | Solo agregar la tarjeta; los avisos hay que dispararlos a mano |

**Recomendación: A.** Es el camino real, queda para cada cambio del portal y ninguna clave sale del panel.

Recorrido entero en local, con certificados falsos: `scripts/club/apple_wallet_e2e.mjs`.
