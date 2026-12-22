---
name: satori-verificar
description: Usala cuando un cambio lo ve el personal o un cliente y hay que recorrer las pantallas en staging, por rol y con capturas, ANTES de pedirle la validación física al dueño — usuarios de prueba, tabla «pantalla · rol · qué se ve · OK/no», proxy bloqueado y privacidad.
---

# Verificar pantallas en staging — Satori App

Prueba técnica de los agentes antes de la validación física del dueño (no la reemplaza). Solo staging: **nunca prod ni usuarios reales**. Si esta skill y `ESTADO.md` no coinciden, gana `ESTADO.md`.

**Cuándo:** el PR cambia algo que ve el personal o un cliente (pantallas, textos, roles visibles, Club, pase de Wallet, correos con vista). No hace falta en docs, scripts, migraciones sin pantalla ni refactors sin cambio visible.

## 1. Levantar
- [ ] Preview de Cloudflare Pages del PR (URL en los checks) o `main.satori-staging.pages.dev` (sin `main.` sirve un build del 13-nov); confirmá por contenido que trae tu cambio (R19) y que apunta a la base de **staging** antes de escribir nada.
- [ ] Si falta una migración o Edge en staging: fila «NO PROBADO»; no se aplica sin firma.

## 2. Entrar con usuarios de prueba
- [ ] Uno por rol, `prueba-<rol>@staging-satori.test` (plan: [docs/seguridad/PLAN-usuarios-prueba-staging.md](../../../docs/seguridad/PLAN-usuarios-prueba-staging.md)). En reposo **nadie conoce su contraseña**.
- [ ] **Desde la nube** (sin service_role ni `api.supabase.com`; la red solo deja staging y `*.satori-staging.pages.dev`), `scripts/staging-usuarios-prueba/sesion-nube.sh`, en tres pasos y por rol:
  1. `preparar <rol>` → clave de un solo uso al azar en un archivo 0600 fuera del repo; imprime un SQL que solo lleva su **hash bcrypt**. Lo corrés con el conector `Supabase_STAGING` → `execute_sql`.
  2. `recorrer <rol> [url] [ruta ...]` (con `COMMIT_ESPERADO=<sha>` frena si `version.json` es de otro commit) → baja el build de esa URL (index.html + todos sus .js) y aborta si no apunta a staging o si apunta además a otro proyecto; saca la clave pública (JWT anon de staging, o `sb_publishable_` probada contra la URL fija de staging), login, Chrome headless (Playwright global, no toca `package.json`) y una captura por ruta en `$HOME/satori-capturas/` (nunca al repo). Carga «/», **espera el menú de AppShell** (`nav[aria-label="Menú principal"]`) y la red quieta, y recién ahí navega a cada ruta (si la app vuelve a otra, una carga completa de esa ruta). Imprime rol, ruta pedida, ruta final, `llego`, si entró y el menú; una redirección de la app (p. ej. «/» → `/caja` para el cajero) queda en `llego: false`. `MOVIL=1` para teléfono. El trap borra siempre la clave, la sesión y el build bajado.
  3. `limpiar <rol>` → SQL de una sola sentencia que vuelve a un hash al azar (como lo deja el alta), cierra **todas** las sesiones del usuario de prueba (`not_after = now()` y refresh tokens revocados: sin `DELETE`, que la guardia niega fuera de `begin … rollback`) y verifica `hash_al_azar` y `clave_anulada` (contra el hash anterior; con el directorio de `preparar`, también `clave_de_la_corrida_anulada`). Después, el bloque «verificar» (`sesiones_vivas = 0`). **Siempre**, aunque el paso 2 falle. El JWT ya emitido vive hasta su vencimiento (1 h).
  - `limpiar-viejas` (sin rol) → cierra las sesiones de refresh vivas de todos los `prueba-*@staging-satori.test` y trae la verificación.
- [ ] Con `api.supabase.com` permitido sigue sirviendo `sesion.sh <rol> <archivo>` (magic link; archivo **fuera del repo**, 1 h; el JSON va a `localStorage` con la clave del encabezado del script).
- [ ] Nunca una sesión, token o llave en chat, PR o commit. «Ver como» no prueba permisos (regla 4): entrá con el usuario de cada rol.
- [ ] Locales: owner y contador ven todos; los demás, `santa-teresa` salvo fila en `profile_locations`.

## 3. Recorrer y capturar
- [ ] Cada pantalla que toca el diff, por cada rol que la ve **y cada rol que no debe verla** (rutas: `src/App.tsx` y el plan de usuarios §3).
- [ ] Estados vacío, con datos, error y carga; móvil (el personal usa teléfono y PWA) y escritorio si es de layout; el camino de «no» y que lo existente sigue andando.
- [ ] Una captura por fila (viewport).

## 4. Privacidad (repo público)
- [ ] Staging tiene copias de personas reales: si aparece nombre, correo, teléfono, cédula o monto real, **no se sube**: recortá, tapá o usá otro dato. Sin URL con tokens ni consola o `localStorage` abiertos. Adjuntá solo las capturas que prueban algo.

## 5. Proxy bloqueado
- [ ] El propio Chrome intenta hosts de Google (403 `accounts.google.com`): es ruido, no afecta la app.
- [ ] Si `pages.dev` o el navegador no cargan (403/407, reset, TLS): no desactives TLS ni busques otro camino (`~/.ccr/README.md`). Anotá dominio, error y hora, marcá **NO PROBADO (proxy)** y dale al coordinador la tabla vacía con rol y pasos. Lo que sí podés (vitest, build, revisión de código) lo decís sin darlo por verde.

## 6. Tabla en el PR
Con el SHA verificado y fecha CR; un push nuevo la invalida.

| Pantalla | Rol | Qué se ve | OK / no |
|---|---|---|---|
| Caja → Cierre | cajero | Botón nuevo visible, total correcto | OK |
| Caja → Cierre | salonero | Sin acceso (redirige) | OK |

- [ ] Cada «no» lleva detalle y qué falta; el PR no queda listo con un «no» abierto ni con NO PROBADO sin dueño. Cierre en una línea: qué se verificó, en qué entorno, qué quedó sin probar y qué debe mirar el dueño en persona.

## 7. Rondas y volumen
- [ ] Rondas: **P1** (`satori-estandar-pr` §9); desde la 2.ª recorrés solo lo que cambió entre cabezas, salvo que toque algo ya aprobado.
- [ ] Compras, ventas o inventario: el PR trae la medición **P2** (`satori-migraciones-y-prod` §2); si podés, repetí una de solo lectura. Sin medición: NO PROBADO, no «OK».
