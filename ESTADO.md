## ⚡ ARRANQUE — foto real (se REEMPLAZA en cada entrega)
**Al día: 2026-12-08 (mañana, ~09:00 CR).** `main` = `cf547af4` (merge #485, 8-dic 08:37 CR). **Ledger prod 238 · staging 237** (Branching aplicó la 238 en prod con el merge del #486; falta alinear staging). Próximo libre: **240** (239 reservada: fotos pieza 1, PR en borrador; 234 y 225 descartadas; 223 y 219 no se usan; 213 reservada; la 189 se OMITE a propósito). **Punto de entrada:** [docs/handoffs/HANDOFF-2026-11-20.md](docs/handoffs/HANDOFF-2026-11-20.md) (los handoffs del 21-nov en adelante viven en los documentos del proyecto de Claude, no en el repo).
- **Entró el 8-dic (todo con OK/firma del dueño sobre el SHA):** #488 `ff00228d` 08:00 (test tiempos353 sin reloj) · #487 `63b2499d` 08:05 (Club: confirmar alta provisional desde el escaneo) · #486 `82e38c32` 08:11 (G-027: hallazgos 377+379+380, foto re-enlazada al editar un pago, saldo a favor vivo con salida solo owner con rastro, `delete_supplier_credit` rechaza sobrepago con origen vivo; **mig 238**) · #485 `cf547af4` 08:37 (menores del #482: código con guion/barra, nunca nombre vacío, código solo queda tal cual). Antes (7-dic y atrás): [histórico](docs/historico/ESTADO-HISTORICO.md).
- **Decisiones del dueño (8-dic):** #486 borrado físico con copia en el rastro (no anulación lógica) y 380 cerrado en el mismo PR · Fotos sin confirmar: D1 salen de «esconder» tras las piezas 1–3 + 2 semanas de medidor · D2 proformas y fotos sin pago entran al cruce y se cruzan SOLAS si la pareja es exacta y única (mismo emisor, total ±₡1, ≤ 7 días), si no van a revisar · D3 comida/bebida por artículo, gasto = el documento entero a una cuenta · D4 histórico desde el 1-nov, a pedido · Club: ficha del socio con sección «Visitas» · G-028: Nosara es OTRA sociedad (el hallazgo 407 baja a Baja; algunos proveedores facturan todo a una sola sociedad y se reclasifica a mano por pedido: G28-4 / hallazgo 410 importa) · D-G28-2 a futuro (hoy un correo por sociedad) · D-G28-3 usuario sin local asignado no ve ninguno (antes, cargar local a los usuarios que faltan) · D-G28-4 Nosara fuera de la app hasta que el dueño decida: se diseña multi-local pero hoy solo se aplica y se habla de Santa Teresa · D-G28-5 catálogo de Santa Teresa como sugerencia para Nosara. Vigentes del 7-dic (D-XML-1 a 6, D-G23-7, cuenta corriente con mínimo ₡500): [histórico](docs/historico/ESTADO-HISTORICO.md), [spec](docs/specs/SPEC-cuenta-corriente-proveedores.md).
- **Cola (en orden):** (1) fotos pieza 1, medidor «Cobertura de fotos» · (2) PR 2 cuenta corriente (pantalla) · (3) Club por local antes de Nosara · (4) sección «Visitas» en la ficha del socio · (5) spec «posible socio sin escanear» · (6) G28-4 reclasificar ida y vuelta (410) · (7) misma factura con mismo nombre de producto nuevo → unir o avisar · (8) ola 2 XML (400, 403) · (9) menores del #486: reemplazo offline (4) y prueba de la rama del aviso (7). Club sigue en pausa por la Wallet; guía 6.13 pendiente.
- **Spec vigente de compras y stock:** `claude/SPEC-flujo-compras-stock-2026-12-05.md` en el proyecto de Claude (no está en el repo). **Invariante I5:** ninguna migración ≥ 225 escribe `cash_movements` salvo la lista blanca firmada de `supabase/i5_cash_movements.test.ts`; hoy la 238 (firma del dueño, 8-dic). La lista ya no tiene que estar vacía, solo firmada.
- **Corte FE histórico:** 2026-11-01 00:00 CR (firma del dueño, 30-nov), nunca hacia adelante ([PASE-209](docs/pases/PASE-209-fe-historico-costos.md) §6).
- **Lecciones:** (a) Branching reempaqueta todas las Edge en cada push a `main`: comparar contenido, no `ezbr` · (b) baterías que comparan texto ordenado usan `collate "C"` · (c) el OK de merge dice «o el SHA de traer main»; si el traer main choca, la resolución cambia el SHA y hay que re-firmar · (d) al resolver un choque de `ESTADO.md`, resolver solo el bloque en conflicto (tomar el archivo entero de `main` borró la fila de números y el Gate cayó) · (e) cada agente usa su propio directorio de datos y no borra fuera de él · sin Gate no se mergea.
- **Protección de `main`:** «Gate» requerido · rama al día (`strict`, regla 15) · sin excepción para admins.
- **Archivos sagrados, sin cambios (verificados por blob en `main` el 8-dic):** `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` (tabla de abajo).
- **Decisiones vigentes:** base de profundidad obligatoria (`docs/BASE-PROFUNDIDAD.md`) · (P1) máx. 3 rondas por PR · (P2) toda función de compras, ventas o inventario se mide en staging con volumen de prod antes de pedir la firma · Club en PAUSA hasta que Apple apruebe la Wallet · D1: 23:30–15:00 libre · 15:00–19:00 con OK · 19:00–23:30 solo urgente con OK · PRs solo `.md` sin OK únicamente de 23:30 a 15:00 · NO auto-merge de código.
- **Staging:** la clave del owner en staging no es la de prod. **La rama `staging` sigue congelada desde el 13-nov: no usar para pruebas** (van a la base de staging).
- **Cron:** job 4 (quincena) **NO volver a aplicar**. Job 8 (Club): repetir la verificación. Job 10 (`ventas-dia-contador`): días 1 y 16.
- **Deploy:** `version.json` y `/api/salud` dan 403 por el proxy de la sesión: verificar por los runs «Deploy to GitHub Pages», «Cloudflare Pages: satori-club» y «Supabase Preview».
> **Definition of Done:** ninguna entrega se cierra sin ⚡ARRANQUE al día (mismo PR o PR de docs inmediato). **El repo manda:** si este archivo y la realidad no coinciden, gana la realidad y se corrige el archivo.

| Puntero | Valor |
|---|---|
| `main` (PROD, Pages `/satori-app/`; «Gate» requerido) | `cf547af4` |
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

[ROADMAP](ROADMAP.md) · [PROMPT-CONTINUACION](PROMPT-CONTINUACION.md) · [HALLAZGOS](HALLAZGOS.md) · [PASE-POZO-A-PROD](PASE-POZO-A-PROD.md) · [docs/README](docs/README.md) (SPECs) · [REGLAS-POR-INCIDENTE](docs/REGLAS-POR-INCIDENTE.md).

---

## 🛑 Reglas operativas (leer antes de tocar `main` o una base)
1. **Branching corre `migrate` contra PROD en cada push a `main`.** Las migraciones entran por merge → Branching; «a mano antes del merge» solo con firma del dueño y verificando el ref.
2. **Edge Functions (ítem 11, PR #313, en `main` desde el 20-nov):** con `supabase/config.toml` válido (lista blanca: solo `project_id` y `verify_jwt` por función; R04 en `scripts/ci/edgeConfig.mjs`), **las Edge entran por merge y Branching las despliega en cada push a `main`**: código de Edge en `main` = cambio en prod (firma). El Preview por PR está desactivado. Humo después del merge: versión, `verify_jwt` y contenido (`get_edge_function` vs `main`, no `ezbr`) de las 8 funciones y latido del PoS (`satori-merge-y-deploy` §4). Paquete: [PASE-item11-config-edge](docs/pases/PASE-item11-config-edge.md).
3. **Merges (D1, cambio del dueño 20/11):** libre 23:30–15:00 · 15:00–19:00 solo con OK del dueño en el momento para ese PR · 19:00–23:30 solo si es urgente y con OK del dueño (la cita dice URGENTE). Una sola sesión de CC mergea a la vez, solo sus PRs. **Excepción (20/11, a prueba hasta el 16-dic; extendida por el dueño el 3-dic):** un PR solo de `.md` con Gate verde se mergea sin OK del dueño **solo de 23:30 a 15:00**; fuera de esa franja sigue la regla general. Lo hace cumplir la guardia de `scripts/hooks/` (marca de OK con el número de PR y `--match-head-commit`).
4. **«Ver como» usa los permisos del owner:** probar permisos con un usuario real del rol o su JWT en `begin read only` … `rollback`.
5. **ICP = propina electrónica declarada (voluntaria: tarjeta/SINPE) / neta de sus mesas.** El 10 % de servicio no entra al numerador ni al denominador; `payout_crc` no es ICP; barra: «no aplica».
6. **El PoS se lee por las funciones de la 067** (`pos_ventas_tickets_rango`, `pos_ventas_lineas`, `pos_ventas_latido`), sin medios de pago ni `clase_ingreso`. **`pos_ndf_*` cerradas a gerencia** (`owner/manager/contador`; «En vivo» también). **Ventas = solo PoS** (16/11): ninguna pantalla lee `ventas_dias`; `ventas_hist` solo antes del 2024-01-05 (guarda `src/ventasSoloPos.test.ts`).
7. **Ritual antes de cualquier comando de base:** confirmar el ref (`yiczgdti…` PROD, `hwiatgic…` staging); nunca SQL de escritura sin haberlo leído.
8. **Sagrados por hash de blob, no por `git diff`.** Nunca reimplementarlos sin acuerdo explícito.
9. **Un deploy se verifica por contenido, no por HTTP 200** (el fallback del SPA devuelve `index.html` a cualquier ruta).
10. **Nunca revertir ni borrar el `.sql` de una migración que está en el ledger de prod** (Branching falla en cada push; pasó con la 074). Si se revierte el código, el archivo se queda.
11. **La fecha del movimiento de caja es el día en que se registró (el turno), nunca la de la factura** (14/11). La de factura va a la descripción («· fact AAAA-MM-DD»; `fechaFactura.ts`).
12. **Bitácora de permisos (165) caída = no se cambian roles ni activaciones** (fail closed). Si hay que cortar un acceso igual: (1) ban o cambio de clave en Auth; (2) si hay que desactivar, como dueño de la tabla y en UNA transacción: `alter table public.profiles disable trigger trg_profiles_bitacora_permisos;` → `update public.profiles set is_active = false where id = '<UUID>';` → `alter table public.profiles enable trigger trg_profiles_bitacora_permisos;`; (3) anotarlo a mano con `origen = 'manual'` y la hora real cuando vuelva. Guía 6.6.
13. **Turno de prod (18/11):** una sola sesión toca prod o `main` a la vez. Un prompt de CC que toca prod empieza con «TURNO DE PROD: esta sesión de CC».
14. **Staging, conector (18/11):** si el conector cancela una confirmación (`drop`, `delete`), NO se reescribe el SQL para esquivarla. La batería la corre la sesión de CC del dueño (Management API, ref de staging fijo, ROLLBACK).

15. **Protección `strict` de `main` (30/11):** cada merge deja atrás a los otros PR → `update-branch` → cambia el SHA → OK del dueño sobre el SHA final (el dueño acepta «OK condicionado: SHA que resulte de traer main, solo ese cambio y Gate verde»). `ready_for_review` dispara un Gate nuevo: esperar a que termine antes del merge.

---

## ☁️ Edge, Cloudflare y agentes
`verify_jwt`: **off** solo en `ingest-ndf` (el agente manda `x-ingest-secret`), `club-pase` (portón `x-club-web`) y `fe-ingesta` (portón `x-fe-secret`; desde #365, 26-nov); el resto **on** (`ingest-punches` no existe en prod). Secretos: por su lista (nombre + huella); código: por contenido contra `main`, no por `ezbr` ni versión.

| Función en prod (`fe-ingesta` v11, 2-dic, #423) | Versión / nota |
|---|---|
| `monthly-report`, `extract-document`, `cierre-email`, `pago-notificar`, `ventas-dia-contador`, `alta-empleado` | `ezbr_sha256` cambia en cada push a `main` (ver lección); verificar por contenido |
| `ingest-ndf` | verify_jwt false; ídem |
| `club-pase` | verify_jwt false; ídem |
| `fe-ingesta` | v11 (2-dic, #423; verify_jwt false) |

El código de `main` es el desplegado (Branching); las fuentes por rama de antes del ítem 11 están en el [histórico](docs/historico/ESTADO-HISTORICO.md).

- **Cloudflare:** Pages `satori-club` y Worker `satori-club-api` (Workers Builds desde `main`; secretos a mano). **Agentes del PoS:** staging @ `14bd278`; prod `agente-fe` @ `07782e49`. `biotime-bridge` publica solo a staging.

---

## 🗃️ Migraciones

### Numeración de migraciones
> **Fuente de verdad:** `supabase/migraciones-reservadas.json` (origen → número final de cada una), que lee `supabase/migraciones.test.ts`. La tabla número a número está en el [histórico](docs/historico/ESTADO-HISTORICO.md).

1. **Bloques por rama:** CAJA / operación **087–99** (**lleno**; un número nuevo hay que pedirlo al dueño) · CLUB SATORI + puente **100–149** (próximo libre **143**) · PASE A PROD **150–199** (próximo libre **199**; la 196 no se usa) · CAJA / operación, segundo bloque **200–249** (ratificado por el dueño el 25-nov). Detalle por número: `supabase/migraciones-reservadas.json` y el [histórico](docs/historico/ESTADO-HISTORICO.md). El detalle por número (207 a 238: qué PR y cuándo entró a prod) está en el [histórico](docs/historico/ESTADO-HISTORICO.md). **Descartadas:** 225 y 234; **no se usan:** 219 y 223; **213** reservada. **238** (#486, G-027) en prod el 8-dic (staging 237); **239** reservada (fotos pieza 1, PR en borrador); **240** (#492); **241** reservada (reemplazo sin RPC atómica + borrado directo, 377/385, PR en borrador SIN FIRMA); próximo libre **242**.
2. Cada PR que agrega una migración actualiza el registro. El gate falla si no está registrada, queda fuera del bloque de su rama o repite número.
3. **Pase a prod:** ninguna migración entra con número ≤ al último del ledger de prod; se renombra al siguiente libre del bloque 150–199, en el mismo PR (archivo, rollback, pruebas, scripts), con `origen` en el registro. Branching rechaza una versión menor que la última aplicada.
4. Un número usado no se reutiliza. Las versiones son **texto**: `0090` y `0095` son históricas y distintas de `090` / `095`.

**Ledger de prod 238 · staging 237** (la 238 entró a prod el 8-dic con el #486; falta alinear staging; el historial de alineaciones está en el [histórico](docs/historico/ESTADO-HISTORICO.md)).

Números registrados (lo exige el test; origen y destino en el JSON y en el histórico):
| 075 | 078 | 080 | 081 | 082 | 083 | 084 | 085 | 087 | 088 | 089 | 090 | 091 | 092 | 093 | 094 | 095 | 096 | 097 | 098 | 099 | 100 | 101 | 102 | 103 | 104 | 105 | 106 | 107 | 108 | 109 | 110 | 111 | 112 | 113 | 114 | 115 | 116 | 117 | 118 | 119 | 120 | 121 | 122 | 124 | 125 | 126 | 127 | 128 | 129 | 130 | 131 | 132 | 133 | 134 | 135 | 136 | 137 | 138 | 139 | 140 | 141 | 142 | 150 | 151 | 153 | 155 | 156 | 157 | 158 | 159 | 160 | 161 | 162 | 163 | 164 | 165 | 166 | 167 | 168 | 169 | 170 | 171 | 172 | 173 | 174 | 175 | 176 | 177 | 178 | 179 | 180 | 181 | 182 | 183 | 184 | 185 | 186 | 187 | 188 | 189 | 190 | 191 | 192 | 193 | 194 | 195 | 197 | 198 | 199 | 200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 209 | 210 | 211 | 212 | 213 | 214 | 215 | 216 | 217 | 218 | 219 | 220 | 221 | 222 | 223 | 224 | 225 | 226 | 228 | 229 | 230 | 231 | 232 | 233 | 234 | 235 | 236 | 237 | 238 | 239 | 240 | 241 |

## 🔒 Abierto que sigue vigente
- **Seguridad en prod:** 4 `SECURITY DEFINER` ejecutables por `anon` (`get_my_role`, `handle_new_user`, `log_movement_edit`, `unif_on_cash_movement`); sin `supabase/config.toml`.
- **Caja · documentos huérfanos al borrar un movimiento** (`delete_movement_cascade`): después del piloto, con firma.
