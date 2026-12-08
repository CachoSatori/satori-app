## ⚡ ARRANQUE — foto real (se REEMPLAZA en cada entrega)
**Al día: 2026-12-07 (mañana).** `main` = `de700862` (merge #472, 6-dic 17:23 CR; antes #473 docs, 16:54). Último código = `de700862`. **Ledger prod 233; staging 228** (le faltan 229–233; pendiente alinear). Próximo libre: **236** (235 = cuenta corriente PR 1, #474; 234 y 225 descartadas; 223 y 219 no se usan; 213 reservada; la 189 se OMITE a propósito). **Punto de entrada:** [docs/handoffs/HANDOFF-2026-11-20.md](docs/handoffs/HANDOFF-2026-11-20.md) (los handoffs del 21-nov en adelante viven en los documentos del proyecto de Claude, no en el repo).
- **Entró el 5 y 6-dic:** #464 (I5) · #458 (Caja: lectura de facturas, validado por la encargada) · #460 · #459 **mig 226** (pantalla detrás del interruptor solo-owner) · #462 **mig 228** · #461 **mig 229** (catálogo: editar, fusionar y aceptar en lote; **validada por el dueño en prod el 6-dic**) · #465 **230** (apagar Revisión en la fuente) · #466 **231** (proveedor único) · #467 **232** (libro viejo de stock cerrado) · #468 **233** (TRUNCATE revocado en `public`).
- **Cerrados sin mergear:** #457 (225) y #469.
- **Cerrado sin mergear:** #470 (saldos v2, lista blanca; **la 234 se descarta**). 8 rondas; la 8 (excepción a P1 firmada) dio «cambios» con 3 Importantes: el modelo factura por factura no cierra. **Decisión del dueño (6-dic): cuenta corriente por proveedor y local** (D-1..D-11 aprobadas; [spec](docs/specs/SPEC-cuenta-corriente-proveedores.md)); arranca en la **235**, solo lectura. Mínimo para abrir un saldo: **₡500** (firma del dueño, 6-dic). **#472 mergeado y confirmado en prod por el dueño (7-dic):** la tarjeta vieja «Saldos a favor» (216) ya no se ve; la función de base sigue (hallazgos 372 y 308 de Grok pasan a latentes).
- **En curso:** #474 (mig 235, cuenta corriente PR 1, solo lectura): borrador, cabeza `75f799ef` (ronda 5), verificador independiente corriendo. Excepciones a P1 firmadas por el dueño: rondas 4 y 5 del #474 y ronda 8 del #470.
- **Club (sigue en pausa por la Wallet):** limpieza de fichas duplicadas hecha por el dueño en prod; PR «Club: sumar rol de socio a un miembro existente» en construcción (rama `claude/club-sumar-socio`). Cola: fusionar fichas duplicadas; guía 6.13.
- **Spec vigente de compras y stock:** `claude/SPEC-flujo-compras-stock-2026-12-05.md` en el proyecto de Claude (no está en el repo). Invariante I5: ninguna migración ≥ 225 escribe `cash_movements` (`supabase/i5_cash_movements.test.ts`).
- **Próximo:** (1) #474 firma · (2) «Sumar como socio» (Club) · (3) PR 2 de la cuenta corriente (pantalla) · (4) alinear el ledger de staging · (5) G-027 borrado/reversión (hallazgos 377–383 de Grok, en evaluación) · (6) ítem 55: optimizar `inv_compras_sincronizar` · (7) unificar la foto de factura.
- **Corte FE histórico:** 2026-11-01 00:00 CR (firma del dueño, 30-nov), nunca hacia adelante ([PASE-209](docs/pases/PASE-209-fe-historico-costos.md) §6).
- **Lecciones:** (a) Branching reempaqueta todas las Edge en cada push a `main`: comparar contenido, no `ezbr` · (b) baterías que comparan texto ordenado usan `collate "C"` · (c) el OK de merge dice «o el SHA de traer main»; si el traer main choca, la resolución cambia el SHA y hay que re-firmar · (d) al resolver un choque de `ESTADO.md`, resolver solo el bloque en conflicto (tomar el archivo entero de `main` borró la fila de números y el Gate cayó) · (e) cada agente usa su propio directorio de datos y no borra fuera de él · sin Gate no se mergea.
- **Protección de `main`:** «Gate» requerido · rama al día (`strict`, regla 15) · sin excepción para admins.
- **Archivos sagrados, sin cambios:** `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` (tabla de abajo).
- **Decisiones vigentes:** base de profundidad obligatoria (`docs/BASE-PROFUNDIDAD.md`) · (P1) máx. 3 rondas por PR · (P2) toda función de compras, ventas o inventario se mide en staging con volumen de prod antes de pedir la firma · Club en PAUSA hasta que Apple apruebe la Wallet · D1: 23:30–15:00 libre · 15:00–19:00 con OK · 19:00–23:30 solo urgente con OK · PRs solo `.md` sin OK únicamente de 23:30 a 15:00 · NO auto-merge de código.
- **Staging:** la clave del owner en staging no es la de prod. **La rama `staging` sigue congelada desde el 13-nov: no usar para pruebas** (van a la base de staging).
- **Cron:** job 4 (quincena) **NO volver a aplicar**. Job 8 (Club): repetir la verificación. Job 10 (`ventas-dia-contador`): días 1 y 16.
- **Deploy:** `version.json` y `/api/salud` dan 403 por el proxy de la sesión: verificar por los runs «Deploy to GitHub Pages», «Cloudflare Pages: satori-club» y «Supabase Preview».
> **Definition of Done:** ninguna entrega se cierra sin ⚡ARRANQUE al día (mismo PR o PR de docs inmediato). **El repo manda:** si este archivo y la realidad no coinciden, gana la realidad y se corrige el archivo.

| Puntero | Valor |
|---|---|
| `main` (PROD, Pages `/satori-app/`; «Gate» requerido) | `de700862` |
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

1. **Bloques por rama:** CAJA / operación **087–99** (**lleno**; un número nuevo hay que pedirlo al dueño) · CLUB SATORI + puente **100–149** (próximo libre **143**) · PASE A PROD **150–199** (próximo libre **199**; la 196 no se usa) · CAJA / operación, segundo bloque **200–249** (ratificado por el dueño el 25-nov). Detalle por número: `supabase/migraciones-reservadas.json` y el [histórico](docs/historico/ESTADO-HISTORICO.md). La **207** a la **212** (#394, #400, #401, #410, #415, #423) y la **214** (#429) y **215** (#430) están en prod y staging; **213** reservada (PR 2 de la 211); **216** (#435) y **217** (#433) en prod y staging el 3-dic; **218** (#438, guarda ×3) en prod; **219** no se usa (la pieza 3 de SPEC-contenido-por-unidad pasó a **222**: la 220 entró a prod antes, R16); **220** (#445) y **221** (#447) en prod; **222** (#451, contenido por unidad) en prod el 3-dic; **223** no se usa (R16); **224** (#453, hallazgo 291, reasignar artículos) en prod el 4-dic; **225** ítem 40 (#457) y **226** cruce «exacta» (cola #39) en PR, **la 225 mergea antes que la 226**; **228** (#462, cola #51–53, menores de la 224) en PR; **229** a **233** en prod (#461, #465, #466, #467, #468); la **225** y la **234** (saldos v2, #470) se descartan; **235** cuenta corriente PR 1 (#474) en `main` el 7-dic; **236** (Club: sumar socio, #475) y **237** (Caja: pestaña Miembros, solo lectura, #478; mergea después de la 236) en PR; **238** (G-027: foto al editar un pago y saldo a favor vivo, hallazgos 377/379) en PR en borrador, SIN FIRMA; próximo libre **239**.
2. Cada PR que agrega una migración actualiza el registro. El gate falla si no está registrada, queda fuera del bloque de su rama o repite número.
3. **Pase a prod:** ninguna migración entra con número ≤ al último del ledger de prod; se renombra al siguiente libre del bloque 150–199, en el mismo PR (archivo, rollback, pruebas, scripts), con `origen` en el registro. Branching rechaza una versión menor que la última aplicada.
4. Un número usado no se reutiliza. Las versiones son **texto**: `0090` y `0095` son históricas y distintas de `090` / `095`.

**Ledger de prod: 226 · staging 224** (26-nov: 199–203; 27-nov: 204–206; 30-nov: 207–209; 1-dic: 210, 211; 2-dic: 212, 214, 215; 3-dic: 216, 217, 218, 220, 221, 222; 4-dic: 224; 5-dic: 226; 189 y 219 omitidas; faltan filas viejas en staging).

Números registrados (lo exige el test; origen y destino en el JSON y en el histórico):
| 075 | 078 | 080 | 081 | 082 | 083 | 084 | 085 | 087 | 088 | 089 | 090 | 091 | 092 | 093 | 094 | 095 | 096 | 097 | 098 | 099 | 100 | 101 | 102 | 103 | 104 | 105 | 106 | 107 | 108 | 109 | 110 | 111 | 112 | 113 | 114 | 115 | 116 | 117 | 118 | 119 | 120 | 121 | 122 | 124 | 125 | 126 | 127 | 128 | 129 | 130 | 131 | 132 | 133 | 134 | 135 | 136 | 137 | 138 | 139 | 140 | 141 | 142 | 150 | 151 | 153 | 155 | 156 | 157 | 158 | 159 | 160 | 161 | 162 | 163 | 164 | 165 | 166 | 167 | 168 | 169 | 170 | 171 | 172 | 173 | 174 | 175 | 176 | 177 | 178 | 179 | 180 | 181 | 182 | 183 | 184 | 185 | 186 | 187 | 188 | 189 | 190 | 191 | 192 | 193 | 194 | 195 | 197 | 198 | 199 | 200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 209 | 210 | 211 | 212 | 213 | 214 | 215 | 216 | 217 | 218 | 219 | 220 | 221 | 222 | 223 | 224 | 225 | 226 | 228 | 229 | 230 | 231 | 232 | 233 | 234 | 235 | 236 | 237 | 238 |

## 🔒 Abierto que sigue vigente
- **Seguridad en prod:** 4 `SECURITY DEFINER` ejecutables por `anon` (`get_my_role`, `handle_new_user`, `log_movement_edit`, `unif_on_cash_movement`); sin `supabase/config.toml`.
- **Caja · documentos huérfanos al borrar un movimiento** (`delete_movement_cascade`): después del piloto, con firma.
