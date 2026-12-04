# Satori App — Estado del proyecto

> Solo lo que no sale del código ni de git. Lo viejo va tal cual a [docs/historico/ESTADO-HISTORICO.md](docs/historico/ESTADO-HISTORICO.md)
> (incluye el ESTADO íntegro previo a la poda del 20-nov).

## ⚡ ARRANQUE — foto real (se REEMPLAZA en cada entrega)
**Al día: 2026-12-03 (~09:30 CR).** `main` = `2d9e2129` (#438, mig 218). **Ledger prod 218 · staging 218** (218 en staging 08:49 por la sesión de CC del dueño; md5 = prod). **Próximo libre: 222** (220 en PR #445, hallazgo 297; 221 de otro PR; 219 reservada para SPEC-contenido-por-unidad, sin `.sql`; 213 reservada para el PR 2 de la 211; la 189 se OMITE a propósito). **Punto de entrada:**
[docs/handoffs/HANDOFF-2026-11-20.md](docs/handoffs/HANDOFF-2026-11-20.md) (los handoffs del 21-nov en adelante viven en los documentos del proyecto de Claude, no en el repo).
- **Entró del 2-dic 23:34 al 3-dic 06:04 (hora CR, todo con OK/firma y humo de solo lectura):** #432 docs (23:34) · **#424** Ventas En vivo B (23:41; validación física 2-dic 22:48; deploy OK) · **#434** lector FE: `MensajeReceptor` no es comprobante y clave contra el cuerpo (23:47; AUD-279/282; `fe-ingesta` redesplegada v14, contenido = `main`) · **#435 mig 216** reglas del cruce exacto (05:55; «para revisar» 42 → 20, `exacta_por_confirmar` 12, 55 conciliadas con la misma pareja, `cruce_exacta_auto` apagado; [PASE-216](docs/pases/PASE-216-reglas-cruce.md)) · **#433 mig 217** gasto por proveedor (06:04; `inv_cola` con `gastos_emisor` vacío, `grupos` y `fe_gastos_por_cuenta` idénticos; D5 sigue siendo decisión aparte; [PASE-217](docs/pases/PASE-217-gasto-por-proveedor.md)). Después: #436 docs (06:21) · **#437** la medida física del producto («85X120», «20X30 CM») no es cantidad por empaque (06:45; solo front). **Datos en prod con firma (D5 de la 217, 06:50):** lo anterior del proveedor de ferretería pasó a la cuenta Mantenimiento (129 reglas; se puede deshacer exacto con `fe_emisor_gasto_pase_deshacer`). #435 y #433 chocaron con #432 en `ESTADO.md` (y la 217 en el JSON): se resolvieron sin tocar `.sql` ni código y el dueño re-firmó.
- **Corte FE histórico:** 2026-11-01 00:00 CR (firma del dueño, 30-nov), nunca hacia adelante. Bitácora: [PASE-209](docs/pases/PASE-209-fe-historico-costos.md) §6.
- **Entró después (3-dic):** **#438 mig 218** guarda ×3 sin la referencia vieja (08:4x; firma del dueño sobre 08b570e6; verificador independiente listo; staging 26/26 y 15/15; humo: md5 = PASE, movimientos sin cambios; «Líneas y costos» validada por el dueño) · **215 validada en piso** por el dueño (cajero: solo nombre y categoría editables).
- **Abierto:** viejos #324, #287, #262, #252. «Checks protegidos» da `startup_failure` desde el 3-dic (no es requerido): diagnosticar.
- **Decisiones (3-dic):** D-216a = aceptar «para revisar» 20 y medir el ≤ 12 cuando entre la 213 · las pruebas que vencían el 3-dic (regla 3, brief, skill de arranque) se extienden al 16-dic.
- **Pendiente del dueño:** pregunta al contador sobre impuestos no IVA en el costo · validación de Caja → Proveedores como cajero (215) · tipo de los otros proveedores no alimentarios (menaje, oficina, servicios) · Malibu.
- **Datos en prod con firma (3-dic ~07:10):** cuentas nuevas `menaje` y `oficina` en `pl_cuentas` (sin cuenta contable: la define el contador); papelería → Oficina y soporte de computación → Servicios (pases de la 217, se deshacen exacto); 15 artículos de un proveedor de utensilios reasignados a Menaje o Limpieza.
- **Humo pendiente:** la próxima FE que llegue entra bien y un `MensajeReceptor` no crea comprobante (#434).
- **Decisiones (2-dic):** «piezas ocultas, una validación por entrega» A PRUEBA hasta el 16-dic · orden del módulo de compras: llegada, costo y pantalla al 100 %; después conteo; después recetas y food cost; nada de pestañas nuevas · plan runner primero, repo privado después.
- **Lecciones:** (a) Branching reempaqueta todas las Edge en cada push a `main`: comparar contenido, no `ezbr` · (b) baterías que comparan texto ordenado usan `collate "C"` · (c) el OK de merge dice «o el SHA de traer main»; si el traer main choca, la resolución cambia el SHA y hay que re-firmar · (d) al resolver un choque de `ESTADO.md`, resolver solo el bloque en conflicto (tomar el archivo entero de `main` borró la fila de números y el Gate cayó) · (e) cada agente usa su propio directorio de datos y no borra fuera de él · sin Gate no se mergea.
- **Protección de `main`:** «Gate» requerido · rama al día (`strict`, regla 15) · sin excepción para admins.
- **Archivos sagrados, sin cambios:** `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` (tabla de abajo).
- **Decisiones vigentes:** base de profundidad obligatoria (`docs/BASE-PROFUNDIDAD.md`) · (P1) máx. 3 rondas por PR · (P2) toda función de compras, ventas o inventario se mide en staging con volumen de prod antes de pedir la firma · Club en PAUSA hasta que Apple apruebe la Wallet · D1: 23:30–15:00 libre · 15:00–19:00 con OK · 19:00–23:30 solo urgente con OK · PRs solo `.md` sin OK únicamente de 23:30 a 15:00 · NO auto-merge de código.
- **Staging:** la clave del owner en staging no es la de prod. **La rama `staging` sigue congelada desde el 13-nov: no usar para pruebas** (van a la base de staging).
- **Cola:** ver [PROMPT-CONTINUACION](PROMPT-CONTINUACION.md).
- **Cron:** job 4 (quincena) **NO volver a aplicar**. Job 8 (Club): repetir la verificación. Job 10 (`ventas-dia-contador`): días 1 y 16.
- **Deploy:** `version.json` y `/api/salud` dan 403 por el proxy de la sesión: verificar por los runs «Deploy to GitHub Pages», «Cloudflare Pages: satori-club» y «Supabase Preview».

> **Definition of Done:** ninguna entrega se cierra sin ⚡ARRANQUE al día (mismo PR o PR de docs inmediato). **El repo manda:** si este archivo y la realidad no coinciden, gana la realidad y se corrige el archivo.

| Puntero | Valor |
|---|---|
| `main` (PROD, Pages `/satori-app/`; «Gate» requerido) | `2d9e2129` |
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

1. **Bloques por rama:** CAJA / operación **087–99** (**lleno**; un número nuevo hay que pedirlo al dueño) · CLUB SATORI + puente **100–149** (próximo libre **143**) · PASE A PROD **150–199** (próximo libre **199**; la 196 no se usa) · CAJA / operación, segundo bloque **200–249** (ratificado por el dueño el 25-nov). Detalle por número: `supabase/migraciones-reservadas.json` y el [histórico](docs/historico/ESTADO-HISTORICO.md). La **207** a la **212** (#394, #400, #401, #410, #415, #423) y la **214** (#429) y **215** (#430) están en prod y staging; **213** reservada (PR 2 de la 211); **216** (#435) y **217** (#433) en prod y staging el 3-dic; **218** en PR (#438, guarda ×3); **219** reservada (3-dic, SPEC-contenido-por-unidad pieza 3; sin `.sql`); **220** en PR (#445, «Visto» por usuario, hallazgo 297; sin firma); **221** en PR (#447, descuento del PoS en DESCUENTO_SIN_RESPALDO); **224** en PR (hallazgo 291, reasignar artículos; sin firma: la 222 va en #451 y la 223 está reservada para el cruce «exacta»); próximo libre **222**.
2. Cada PR que agrega una migración actualiza el registro. El gate falla si no está registrada, queda fuera del bloque de su rama o repite número.
3. **Pase a prod:** ninguna migración entra con número ≤ al último del ledger de prod; se renombra al siguiente libre del bloque 150–199, en el mismo PR (archivo, rollback, pruebas, scripts), con `origen` en el registro. Branching rechaza una versión menor que la última aplicada.
4. Un número usado no se reutiliza. Las versiones son **texto**: `0090` y `0095` son históricas y distintas de `090` / `095`.

**Ledger de prod: 218 · staging 218** (26-nov: 199–203; 27-nov: 204–206; 30-nov: 207–209; 1-dic: 210, 211; 2-dic: 212, 214, 215; 3-dic: 216, 217, 218; 189 omitida; faltan filas viejas en staging).

Números registrados (lo exige el test; origen y destino en el JSON y en el histórico):
| 075 | 078 | 080 | 081 | 082 | 083 | 084 | 085 | 087 | 088 | 089 | 090 | 091 | 092 | 093 | 094 | 095 | 096 | 097 | 098 | 099 | 100 | 101 | 102 | 103 | 104 | 105 | 106 | 107 | 108 | 109 | 110 | 111 | 112 | 113 | 114 | 115 | 116 | 117 | 118 | 119 | 120 | 121 | 122 | 124 | 125 | 126 | 127 | 128 | 129 | 130 | 131 | 132 | 133 | 134 | 135 | 136 | 137 | 138 | 139 | 140 | 141 | 142 | 150 | 151 | 153 | 155 | 156 | 157 | 158 | 159 | 160 | 161 | 162 | 163 | 164 | 165 | 166 | 167 | 168 | 169 | 170 | 171 | 172 | 173 | 174 | 175 | 176 | 177 | 178 | 179 | 180 | 181 | 182 | 183 | 184 | 185 | 186 | 187 | 188 | 189 | 190 | 191 | 192 | 193 | 194 | 195 | 197 | 198 | 199 | 200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 209 | 210 | 211 | 212 | 213 | 214 | 215 | 216 | 217 | 218 | 219 | 220 | 221 | 224 |

## 🔒 Abierto que sigue vigente
- **Seguridad en prod:** 4 `SECURITY DEFINER` ejecutables por `anon` (`get_my_role`, `handle_new_user`, `log_movement_edit`, `unif_on_cash_movement`); sin `supabase/config.toml`.
- **Caja · documentos huérfanos al borrar un movimiento** (`delete_movement_cascade`): después del piloto, con firma.
