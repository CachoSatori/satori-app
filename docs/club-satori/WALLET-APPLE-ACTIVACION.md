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
4. **Baja** o sin ningún rol vigente: mismo camino, y el pase vuelve anulado, sin código, créditos ni links.

Código: `src/shared/wallet/` (`applePase.ts` arma y firma, `appleIdentidad.ts` revisa los secretos, `edgeApple.ts` las rutas,
`appleAvisos.ts` los avisos). Google va por su camino de siempre. Apagar la bandera quita el botón y deja de dar tarjetas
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

- El Edge comprueba que sirvan juntos: Pass Type ID del ambiente, certificado de ese ID y de ese equipo, vigente, emitido por ese WWDR, y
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
- `status: 503`: sin configurar o los secretos no cierran (el motivo, en el registro del Edge).
- `credencial: true`: Apple rechaza el certificado. No se pierde ningún aviso: salen cuando se arregle.
- `pendientes` que no baja: Apple no contesta o rechaza esos avisos.

## 6. Qué falta comprobar (no se puede sin la cuenta)
- Que Apple acepte el certificado real y que el iPhone agregue la tarjeta y se actualice solo.
- Que la puerta de Supabase deje pasar `Authorization: ApplePass …`, `GET` y `DELETE` en `club-pase` (`verify_jwt = false`).
- Si conviene mandar `apns-push-type`: la documentación no dice cuál es el de los pases, así que no se manda.
- Cómo llega la tarjeta de **staging** al iPhone: no hay club-web de staging publicado.

Recorrido entero en local, con certificados falsos: `scripts/club/apple_wallet_e2e.mjs`.
