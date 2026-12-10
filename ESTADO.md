## ⚡ ARRANQUE (se reemplaza una vez, al cierre del día)
**Al día: 2026-12-10.** Lo que sale de git o de una consulta no se anota acá: `main` y qué entró (`git log origin/main`), PRs abiertos
(REST), ledger (`select max(version)`, regla 7), Edge (`config.toml`). Acá: decisiones vigentes, cola, reservas y lecciones.
Migraciones y Edge en detalle: [docs/ESTADO-migraciones-edge.md](docs/ESTADO-migraciones-edge.md) (se lee solo al tocarlas).
- **Decisiones que condicionan la cola (8-dic; texto íntegro en el [histórico](docs/historico/ESTADO-HISTORICO.md)):** Fotos sin confirmar: D1 salen de «esconder» tras las piezas 1–3 + 2 semanas de medidor · D2 proformas y fotos sin pago entran al cruce y se cruzan SOLAS si la pareja es exacta y única (mismo emisor, total ±₡1, ≤ 7 días), si no van a revisar · D3 comida/bebida por artículo, gasto = el documento entero a una cuenta · D4 histórico desde el 1-nov, a pedido · G-028: Nosara es OTRA sociedad; D-G28-3 usuario sin local asignado no ve ninguno (antes, cargar local a los que faltan) · D-G28-4 Nosara fuera de la app hasta que el dueño decida (se diseña multi-local, hoy solo Santa Teresa) · D-G28-5 catálogo de Santa Teresa como sugerencia para Nosara. Vigentes del 7-dic (D-XML-1 a 6, D-G23-7, cuenta corriente con mínimo ₡500): [spec](docs/specs/SPEC-cuenta-corriente-proveedores.md).
- **Cola (en orden):** (1) fotos pieza 1 y (2) PR 2 cuenta corriente: en `main` desde el 8-dic (#491, #490) · (3) Club por local antes de Nosara: PR en borrador (243), espera decisión del dueño sobre los usuarios sin local · (4) «Visitas» en la ficha del socio: en `main` (#492) · (5) spec «posible socio sin escanear» · (6) G28-4 reclasificar ida y vuelta (410) · (7) misma factura con mismo nombre de producto nuevo → unir o avisar · (8) ola 2 XML (400, 403) · (9) menores del #486: reemplazo offline (4) y prueba de la rama del aviso (7). Club en pausa por la Wallet; guía 6.13 pendiente. Backlog sin fecha: [PROMPT-CONTINUACION](PROMPT-CONTINUACION.md).
- **Reservas de migraciones:** 239 y 240 en `main` (8-dic); **241** en `main` (#495, 9-dic; ledger de prod 241); **242** en `main` (#497, 9-dic; ledger de prod 242); **243** en `main` (#501); **244** reservada (conteo C1, #502 en borrador); **245** reservada (Proveedores PR 1: identidad, rama `claude/proveedores-pr1-identidad`, PR en borrador sin firma); próximo libre **246** (bloque 200–249). Descartadas 225 y 234; no se usan 219 y 223; 213 reservada; la 189 se omite.
- **Spec vigente de compras y stock:** `claude/SPEC-flujo-compras-stock-2026-12-05.md` en el proyecto de Claude (no en el repo). **Invariante I5:** ninguna migración ≥ 225 escribe `cash_movements` salvo la lista blanca firmada de `supabase/i5_cash_movements.test.ts` (hoy la 238).
- **Corte FE histórico:** 2026-11-01 00:00 CR (firma del dueño, 30-nov), nunca hacia adelante ([PASE-209](docs/pases/PASE-209-fe-historico-costos.md) §6).
- **Lecciones:** (a) Branching reempaqueta todas las Edge en cada push a `main`: comparar contenido, no `ezbr` · (b) baterías que comparan texto ordenado usan `collate "C"` · (c) si traer `main` choca, la resolución cambia el SHA y hay que re-firmar (R44) · (d) al resolver un choque de `ESTADO.md`, resolver solo el bloque en conflicto (tomar el archivo de `main` entero borra lo de la rama) · (e) cada agente usa su propio directorio de datos y no borra fuera de él · sin Gate no se mergea · (f) la PWA avisa «Hay una versión nueva de la app» y recarga solo con «Actualizar», salvo de 03:00 a 05:00 CR en un equipo que nadie toca (R47, con guarda): antes de pedir una validación, confirmar que no está el aviso o «cerrá y abrí la app»; el primer deploy con el aviso todavía lo pide a mano (el código viejo no activa el SW que espera).
- **Protección de `main`:** «Gate» requerido · rama al día (`strict`, regla 15) · sin excepción para admins.
- **Decisiones vigentes:** base de profundidad (bloque B en `satori-estandar-pr` §8; el archivo largo, para specs) · P1 máx. 3 rondas por PR (`satori-estandar-pr` §9) · P2 medición con volumen de prod antes de la firma (`satori-migraciones-y-prod` §2) · Club en PAUSA hasta que Apple apruebe la Wallet · ventana de merge: regla 3.
- **Staging:** ledger en 237 (sin 238–242; se alinea cuando una prueba lo necesite). La clave del owner en staging no es la de prod. **La rama `staging` sigue congelada desde el 13-nov: no usar para pruebas** (van a la base de staging).
- **Cron:** job 4 (quincena) **NO volver a aplicar**. Job 8 (Club): repetir la verificación. Job 10 (`ventas-dia-contador`): días 1 y 16.
- **Deploy:** `version.json` y `/api/salud` dan 403 por el proxy de la sesión: verificar por los runs «Deploy to GitHub Pages», «Cloudflare Pages: satori-club» y «Supabase Preview».
> **Definition of Done:** ⚡ARRANQUE al día **al cierre del día** (no un PR de docs por merge). **El repo manda:** si este archivo y la realidad no coinciden, gana la realidad y se corrige el archivo.

| Puntero | Valor |
|---|---|
| `main` (PROD, Pages `/satori-app/`; «Gate» requerido) | `git log -1 origin/main` (no se anota a mano) |
| `staging` (rama) | congelada desde el 13/11 (`5158698`, #167); no usar para pruebas |
| `feat/pos-desglose` | `14bd278`: rama del **agente** del PoS (`pos-bridge/`), no se mergea a `main` |
| Refs Supabase | **PROD `yiczgdtirrkdvohdquzf`** (`satori-app`) · **STAGING `hwiatgicyyqyezqwldia`** (`satori-staging`) |
| Gate | `bash scripts/ci/gate.sh` (único; mismo en CI y local) |

**Sagrados (hash de blob, regla 8; el CI los lee de aquí):**

| Archivo | Hash |
|---|---|
| `src/shared/utils/tipCalculations.ts` | `7603ba5a` |
| `src/modules/cash/cashUtils.ts` | `b597c697` |
| `cierrePozo.ts` | `bf22ee44` |
| `posFiscal.ts` (con `computeTotals`, solo `staging`) | `a3fd445f` |

[ROADMAP](ROADMAP.md) · [PROMPT-CONTINUACION](PROMPT-CONTINUACION.md) · [HALLAZGOS](HALLAZGOS.md) · [PASE-POZO-A-PROD](PASE-POZO-A-PROD.md) · [docs/README](docs/README.md) (SPECs) · [REGLAS-POR-INCIDENTE](docs/REGLAS-POR-INCIDENTE.md) · [Migraciones y Edge](docs/ESTADO-migraciones-edge.md).

---

## 🛑 Reglas operativas (leer antes de tocar `main` o una base)
1. **Branching corre `migrate` contra PROD en cada push a `main`.** Las migraciones entran por merge → Branching; «a mano antes del merge» solo con firma del dueño y verificando el ref.
2. **Edge Functions (ítem 11, PR #313, en `main` desde el 20-nov):** con `supabase/config.toml` válido (lista blanca: solo `project_id` y `verify_jwt` por función; R04 en `scripts/ci/edgeConfig.mjs`), **las Edge entran por merge y Branching las despliega en cada push a `main`**: código de Edge en `main` = cambio en prod (firma). Nunca a mano (`functions deploy` está negado). El Preview por PR está desactivado. Humo después del merge: versión, `verify_jwt` y contenido (`get_edge_function` vs `main`, no `ezbr`) de las funciones de `config.toml` y latido del PoS (`satori-merge-y-deploy` §4). Paquete: [PASE-item11-config-edge](docs/pases/PASE-item11-config-edge.md).
3. **Merges (D1, cambio del dueño 20/11):** libre 23:30–15:00 · 15:00–19:00 solo con OK del dueño en el momento para ese PR · 19:00–23:30 solo si es urgente y con OK del dueño (la cita dice URGENTE). Una sola sesión de CC mergea a la vez, solo sus PRs. El código nunca se mergea solo. **Excepción (20/11, a prueba hasta el 16-dic; extendida por el dueño el 3-dic):** un PR solo de `.md` con Gate verde se mergea sin OK del dueño **solo de 23:30 a 15:00**; fuera de esa franja sigue la regla general. Lo hace cumplir la guardia de `scripts/hooks/` (marca de OK con el número de PR y `--match-head-commit`).
4. **«Ver como» usa los permisos del owner:** probar permisos con un usuario real del rol o su JWT en `begin read only` … `rollback`.
5. **ICP = propina electrónica declarada (voluntaria: tarjeta/SINPE) / neta de sus mesas.** El 10 % de servicio no entra al numerador ni al denominador; `payout_crc` no es ICP; barra: «no aplica».
6. **El PoS se lee por las funciones de la 067** (`pos_ventas_tickets_rango`, `pos_ventas_lineas`, `pos_ventas_latido`), sin medios de pago ni `clase_ingreso`. **`pos_ndf_*` cerradas a gerencia** (`owner/manager/contador`; «En vivo» también). **Ventas = solo PoS** (16/11): ninguna pantalla lee `ventas_dias`; `ventas_hist` solo antes del 2024-01-05 (guarda `src/ventasSoloPos.test.ts`).
7. **Ritual antes de cualquier comando de base:** confirmar el ref (`yiczgdti…` PROD, `hwiatgic…` staging); nunca SQL de escritura sin haberlo leído.
8. **Sagrados por hash de blob, no por `git diff`.** Nunca reimplementarlos sin acuerdo explícito.
9. **Un deploy se verifica por contenido, no por HTTP 200** (el fallback del SPA devuelve `index.html` a cualquier ruta).
10. **Nunca revertir ni borrar el `.sql` de una migración que está en el ledger de prod** (Branching falla en cada push; pasó con la 074). Si se revierte el código, el archivo se queda.
11. **La fecha del movimiento de caja es el día en que se registró (el turno), nunca la de la factura** (14/11). La de factura va a la descripción («· fact AAAA-MM-DD»; `fechaFactura.ts`).
12. **Bitácora de permisos (165) caída = no se cambian roles ni activaciones** (fail closed). Cortar un acceso igual es un procedimiento de emergencia: paso a paso (con el SQL) en la guía 6.6 de `docs/sop-app/` y en el [histórico](docs/historico/ESTADO-HISTORICO.md).
13. **Turno de prod (18/11):** una sola sesión toca prod o `main` a la vez. Un prompt de CC que toca prod empieza con «TURNO DE PROD: esta sesión de CC».
14. **Staging, conector (18/11; 9-dic):** el conector «Supabase STAGING» (solo `hwiatgic…`) corre SQL sin confirmación: los agentes corren las baterías solos (ROLLBACK salvo limpieza de sus propios datos de prueba). Si algún conector cancela una confirmación (`drop`, `delete`), NO se reescribe el SQL para esquivarla. Prod sigue solo lectura.
15. **Protección `strict` de `main` (30/11):** cada merge deja atrás a los otros PR → `update-branch` → cambia el SHA → OK del dueño sobre el SHA final (el dueño acepta «OK condicionado: SHA que resulte de traer main, solo ese cambio y Gate verde»; si el traer main choca, re-firma, R44). `ready_for_review` dispara un Gate nuevo: esperar a que termine antes del merge.

## 🔒 Abierto que sigue vigente
- **Seguridad en prod:** 4 `SECURITY DEFINER` ejecutables por `anon` (`get_my_role`, `handle_new_user`, `log_movement_edit`, `unif_on_cash_movement`).
- **Caja · documentos huérfanos al borrar un movimiento** (`delete_movement_cascade`): después del piloto, con firma.
