# Satori App — Estado del proyecto

> Solo lo que no sale del código ni de git. Lo viejo va tal cual a [docs/historico/ESTADO-HISTORICO.md](docs/historico/ESTADO-HISTORICO.md)
> (incluye el ESTADO íntegro previo a la poda del 20-nov).

## ⚡ ARRANQUE — foto real (se REEMPLAZA en cada entrega)
**Al día: 2026-12-02 (~10:00 CR).** `main` = `185fcc60` (#423, 09:50 CR). **Ledger prod = 212 · staging 211 (la 212 entra a staging cuando la aplique la sesión de CC del dueño).** **Próximo libre: 215** (213 reservada para el PR 2 de la 211; 214 en PR, cola de compras desde el corte; la 189 se OMITE a propósito). **Punto de entrada:**
[docs/handoffs/HANDOFF-2026-11-20.md](docs/handoffs/HANDOFF-2026-11-20.md) (los handoffs del 21-nov en adelante viven en los documentos del proyecto de Claude, no en el repo).
- **Entró el 2-dic (hora CR):** #422 spec 212 (09:02, solo `.md`) · **#423 mig 212** NC por referencia + redespliegue de `fe-ingesta` (09:50, firma del dueño sobre `6b0bda7a`; batería 102/102 y 27/27 en staging; P2 con excepción, ver abajo; [PASE-212](docs/pases/PASE-212-nc-referencia.md)).
- **Corte FE histórico:** 2026-11-01 00:00 CR (firma del dueño, 30-nov), nunca hacia adelante; carga del correo hecha (`FE_DESDE` 2026/06/01, 1151 FE, 54 emisores). Bitácora: [PASE-209](docs/pases/PASE-209-fe-historico-costos.md) §6.
- **Abierto:** viejos #324, #287, #262, #252 · **#424** (En vivo B; espera validación física en un servicio real) · **#425** (runner de batería en staging, ronda 2 tras BLOQUEA del verificador de seguridad). #404 cerrado (bitácora P2 borrada en staging el 2-dic 09:44).
- **Pendiente del dueño:** «Actualizar» en «Líneas y costos» en prod (humo 211 y humo 212 §5.6: anuladas ≈14, `nc` vigentes 34→15) · validación física de la 212 (PASE §5.8) · validación física de En vivo B · secreto de staging cuando el runner esté listo · aplicar la 212 en staging · Malibu · contador (D6 y retenciones).
- **Decisiones de la 208 (firmadas):** `pl_cuentas` provisoria hasta la del contador · lo aprendido se aplica al abrir la pestaña o con «Actualizar» · ND no mueven stock y NC no entran al promedio · borrar en Caja el documento de una compra de foto confirmada la deja `sin_documento` y deciden owner o contador.
- **Decisiones nuevas (2-dic):** (a) **Excepción P2 de la 212:** `fe_conciliacion(local,120)` 1,32× (+27 ms, absoluto muy bajo de 2 s) aceptada por el dueño; optimizarla va a la cola. (b) **«Piezas ocultas, una validación por entrega» — A PRUEBA hasta el 16-dic:** las piezas de una misma pantalla se mergean ocultas detrás de un interruptor por local/rol (solo owner) con OK de merge pero sin validación física; el dueño valida una vez cuando la entrega completa se prende para el personal; plata y esquema siguen con firma pieza por pieza. El interruptor lo construye el primer PR que lo necesite. (c) **Plan runner primero, repo privado después:** runner de batería y P2 en staging con el repo público (sin gasto); repo privado solo si el runner vale la pena a las 2 semanas (criterio: sin intervención del dueño, sin falsos rojos, sin fugas, rama congelada→lista para firma < 1 h). (d) Los agentes dividen para construir y verifican pieza por pieza; el dueño solo ve decisiones, firmas de plata/esquema/prod y validación física de entregas completas. (e) P2 En vivo cerrada: 68 cuentas, 98,53 % (1 R→X, 1,5 % → D3 con rótulo), p95 74 s, cuadre 0.
- **Lecciones:** prompts de batería y de firma solo con la rama congelada · `fecha_cierra` e `ingested_at` del PoS se cargan en tanda: para cortes por hora usar `fecha_registra` · los reinicios cortan agentes: push seguido y verificar lo pusheado · **Branching vuelve a empaquetar todas las Edge en cada push a `main`: cambian versión y `ezbr_sha256` aunque el código no cambie (2-dic: el código de `ingest-ndf` desplegado = main). El humo de Edge compara contenido (`get_edge_function` vs main), no `ezbr`.**
- **Staging:** la clave del owner en staging no es la de prod. **La rama `staging` sigue congelada desde el 13-nov: no usar para pruebas** (van a la base de staging).
- **Archivos sagrados, sin cambios:** `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` (tabla de abajo).
- **Protección de `main`:** «Gate» requerido · rama al día (`strict`, regla 15) · sin excepción para admins. Las sesiones en la nube no pueden cambiarla (403); arnés a prueba hasta el 3-dic.
- **Decisiones vigentes:** base de profundidad obligatoria (`docs/BASE-PROFUNDIDAD.md`) · sin modo ahorro; el ahorro sale de chats más cortos · (P1) máx. 3 rondas por PR, desde la 2.ª solo el diff entre cabezas · (P2) toda función de compras, ventas o inventario se mide en staging con volumen de prod antes de pedir la firma · Club en PAUSA hasta que Apple apruebe la Wallet · sin alerta de latido · D1: 23:30–15:00 libre · 15:00–19:00 con OK · 19:00–23:30 solo urgente con OK · PRs solo `.md` sin OK únicamente de 23:30 a 15:00 · NO auto-merge de código.
- **Cola:** ver [PROMPT-CONTINUACION](PROMPT-CONTINUACION.md).
- **Cron:** job 4 (quincena) **NO volver a aplicar**. Job 8 (Club): repetir la verificación. Job 10 (`ventas-dia-contador`): primer envío 1-dic.
- **Deploy:** `version.json` y `/api/salud` dan 403 por el proxy de la sesión: verificar por los runs «Deploy to GitHub Pages», «Cloudflare Pages: satori-club» y «Supabase Preview».

> **Definition of Done:** ninguna entrega se cierra sin ⚡ARRANQUE al día (mismo PR o PR de docs inmediato). **El repo manda:** si este archivo y la realidad no coinciden, gana la realidad y se corrige el archivo.

| Puntero | Valor |
|---|---|
| `main` (PROD, Pages `/satori-app/`; «Gate» requerido) | `185fcc60` |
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
3. **Merges (D1, cambio del dueño 20/11):** libre 23:30–15:00 · 15:00–19:00 solo con OK del dueño en el momento para ese PR · 19:00–23:30 solo si es urgente y con OK del dueño (la cita dice URGENTE). Una sola sesión de CC mergea a la vez, solo sus PRs. **Excepción (20/11, a prueba hasta el 3-dic):** un PR solo de `.md` con Gate verde se mergea sin OK del dueño **solo de 23:30 a 15:00**; fuera de esa franja sigue la regla general. Lo hace cumplir la guardia de `scripts/hooks/` (marca de OK con el número de PR y `--match-head-commit`).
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
| `fe-ingesta` | **v11** (2-dic, #423; verify_jwt false) |

El código de `main` es el desplegado (Branching); las fuentes por rama de antes del ítem 11 están en el [histórico](docs/historico/ESTADO-HISTORICO.md).

- **Cloudflare:** Pages `satori-club` y Worker `satori-club-api` (Workers Builds desde `main`; secretos a mano). **Agentes del PoS:** staging @ `14bd278`; prod `agente-fe` @ `07782e49`. `biotime-bridge` publica solo a staging.

---

## 🗃️ Migraciones

### Numeración de migraciones
> **Fuente de verdad:** `supabase/migraciones-reservadas.json` (origen → número final de cada una), que lee `supabase/migraciones.test.ts`. La tabla número a número está en el [histórico](docs/historico/ESTADO-HISTORICO.md).

1. **Bloques por rama:** CAJA / operación **087–99** (**lleno**; un número nuevo hay que pedirlo al dueño) · CLUB SATORI + puente **100–149** (próximo libre **143**) · PASE A PROD **150–199** (próximo libre **199**; la 196 no se usa) · CAJA / operación, segundo bloque **200–249** (ratificado por el dueño el 25-nov). Detalle por número: `supabase/migraciones-reservadas.json` y el [histórico](docs/historico/ESTADO-HISTORICO.md). La **207** (#394), la **208** (#400) y la **209** (#401, facturas históricas solo para costos) están en prod y staging; la **210** (#410, rendimiento de `inv_compras_sincronizar` e `inv_avisos_precio`) también está en prod y staging; la **211** (#415, servicios y clasificador) entró a prod y staging el 1-dic; la **212** (#423, NC por referencia) entró a prod el 2-dic (staging pendiente); **213** reservada (PR 2 de la 211); **214** (#429, `inv_cola` desde el corte) entró a prod el 2-dic (staging pendiente); **215** = PR-0 de AUD-277 (#430, datos de pago de proveedores solo owner); **216** = pieza 3 de SPEC-bandeja-compras-ia (reglas del cruce, PR en borrador sin firma); **217** reservada para la pieza 4 (en paralelo); próximo libre **218**.
2. Cada PR que agrega una migración actualiza el registro. El gate falla si no está registrada, queda fuera del bloque de su rama o repite número.
3. **Pase a prod:** ninguna migración entra con número ≤ al último del ledger de prod; se renombra al siguiente libre del bloque 150–199, en el mismo PR (archivo, rollback, pruebas, scripts), con `origen` en el registro. Branching rechaza una versión menor que la última aplicada.
4. Un número usado no se reutiliza. Las versiones son **texto**: `0090` y `0095` son históricas y distintas de `090` / `095`.

**Ledger de prod: 214** (26-nov: 199–203; 27-nov: 204–206; 30-nov: 207 #394, 208 #400, 209 #401; 1-dic: 210 #410, 211 #415; 2-dic: 212 #423, 214 #429). Staging: 212 (la 214 entra cuando la aplique la sesión de CC del dueño; 189 omitida; faltan filas viejas).

Números registrados (lo exige el test; origen y destino en el JSON y en el histórico):
| 075 | 078 | 080 | 081 | 082 | 083 | 084 | 085 | 087 | 088 | 089 | 090 | 091 | 092 | 093 | 094 | 095 | 096 | 097 | 098 | 099 | 100 | 101 | 102 | 103 | 104 | 105 | 106 | 107 | 108 | 109 | 110 | 111 | 112 | 113 | 114 | 115 | 116 | 117 | 118 | 119 | 120 | 121 | 122 | 124 | 125 | 126 | 127 | 128 | 129 | 130 | 131 | 132 | 133 | 134 | 135 | 136 | 137 | 138 | 139 | 140 | 141 | 142 | 150 | 151 | 153 | 155 | 156 | 157 | 158 | 159 | 160 | 161 | 162 | 163 | 164 | 165 | 166 | 167 | 168 | 169 | 170 | 171 | 172 | 173 | 174 | 175 | 176 | 177 | 178 | 179 | 180 | 181 | 182 | 183 | 184 | 185 | 186 | 187 | 188 | 189 | 190 | 191 | 192 | 193 | 194 | 195 | 197 | 198 | 199 | 200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 209 | 210 | 211 | 212 | 213 | 214 | 215 | 216 | 217 |

## 🔒 Abierto que sigue vigente
- **Seguridad en prod:** 4 `SECURITY DEFINER` ejecutables por `anon` (`get_my_role`, `handle_new_user`, `log_movement_edit`, `unif_on_cash_movement`); sin `supabase/config.toml`.
- **Caja · documentos huérfanos al borrar un movimiento** (`delete_movement_cascade`): después del piloto, con firma.
