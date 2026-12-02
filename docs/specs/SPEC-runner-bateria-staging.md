# SPEC · Runner de batería y P2 en staging (Fase 1)

**Estado:** 2-dic-2026, propuesta en PR en borrador. Decisión del dueño del 2-dic: que la batería de cada migración deje de
correrse a mano. **No toca** base, migraciones, Edge, `src/` ni sagrados. Lo nuevo: `.github/workflows/bateria-staging.yml`,
`scripts/ci/bateria_staging.py` (+ pruebas y fixtures) y `METAS` en `scripts/sql/211_pruebas.py` (ejemplo de la convención).

## Base de profundidad (bloque A)
1. **Objetivo final:** que el dueño firme una migración sobre un SHA con la batería, las mutaciones y la P2 corridas **sobre ese
   SHA** en staging, sin correr nada a mano y sin que salga un dato de staging. **Métrica:** migraciones firmadas con su
   comentario del runner sobre el SHA firmado / migraciones firmadas (meta 100 %) · corridas con ledger antes ≠ después: 0.
2. **Lo que haría el mejor profesional:** separar quién tiene el secreto de quién ejecuta código del PR; tratar el log público
   como un canal de fuga (lista blanca, no lista negra); probar las guardas con mutaciones, no solo con casos felices.
3. **Dato más crudo:** la salida real de `psql -At` de las baterías (`n⇥ok|FALLA⇥caso⇥detalle`, `RESUMEN x/y`) y el `ERROR {json}`
   de `--medir`; la estructura armada real de 208, 209, 211 y 212 (pasan la guarda; la 210, DO suelto, no).
4. **Herramientas de experto:** environment de GitHub con un secreto; `workflow_dispatch` desde `main` (código confiable);
   usuario del sistema sin secreto + `env -i` para el código del PR; lexer al estilo de psql para bloquear `\!` y `commit`;
   conexión por variables `PG*` (no por argv, que se ve en `/proc`); `::add-mask::`.
5. **Qué demuestra que está bien:** 58 pruebas con psql falso que mete «DATO-CRUDO» en todo lo que devuelve una base, más 10
   mutaciones nombradas del runner que tienen que caer (y 4 manuales del workflow); verificador de seguridad independiente sobre el SHA; primera corrida real con el
   PR de la 212.
6. **Causa raíz y vecinos:** hoy la batería depende de que el dueño la corra (Management API) y la P2 de una sesión con el
   conector. Mismo problema: humo antes/después del pase (Fase 2, fuera de esto) y la medición semanal de la regla de altitud.

## Cómo se usa
- **Con la etiqueta:** poner `correr-bateria` en el PR. Un job sin secreto pide el disparo a mano sobre la **cabeza actual** del
  PR (código de `main`). Para repetir: sacar y volver a poner la etiqueta.
- **A mano:** Actions → `bateria-staging` → *Run workflow* (rama `main`), con el número de PR y el SHA completo.
- Resultado: **un** comentario en el PR con una tabla: base verificada · por migración nueva `RESUMEN N/N` (ids que caen) ·
  mutaciones `N/N mordieron` (las que no) · P2 por función `antes → después` (mediana de 3) · meta · ✓/✗ · ledger antes = después ·
  SHA corrido. Verde / ROJO / NO CORRIÓ. El dueño sigue firmando sobre el SHA.

## Flujo del job «bateria» (solo `workflow_dispatch` desde `main`, environment `staging`)
1. Valida PR (dígitos) y SHA (40 hex); lee el PR: mismo repo, abierto y **cabeza = SHA pedido** (si no: comenta «no corrió» y sale).
2. Baja el código confiable (`main`, el commit de la corrida) y el del PR (`pull/N/head` = SHA) a `/tmp`.
3. **Preparar, sin secreto:** detecta las migraciones **agregadas** en `supabase/migrations/` (merge-base con `main`) y su
   `scripts/sql/NNN_pruebas.py`; lo corre como el usuario `bateria-sin-secreto` con el entorno vacío (`--armar`, `--lista`,
   `--mutar X --armar` por cada una, `--medir`); lee `METAS` con `ast` sin ejecutarlo. Después mata todo proceso de ese usuario.
4. **Correr, con el secreto:** solo código de `main`. Máscaras → URL de staging → `system_identifier` → ledger → batería →
   mutaciones → P2 ×3 → ledger. Cada SQL pasa antes por la guarda de estructura.
5. Comenta la tabla (también en el resumen del run). Sin artefactos.

## Guardas
| Guarda | Dónde se cumple | Prueba · mutación que la hace caer |
|---|---|---|
| Único secreto `STAGING_DB_URL`, solo en el paso «Correr» | workflow, `environment: staging` | «el secreto: uno solo…» · «el paso que corre código del PR no tiene el secreto» |
| URL sin `yiczgdti` y con el ref de staging | `url_de_staging` | «URL de PROD: no llama a psql» · mut. *sin chequeo de URL de prod* |
| `system_identifier` = `7642734024280108049` antes de todo | `correr` | «system_identifier distinto: no corre nada más» · mut. *sin chequeo de system_identifier* |
| Todo en transacción descartada | `revisar_sql`: 1.ª sentencia `begin`, última `rollback`, nada que confirme en el medio; P2 envuelta en `begin … rollback` | 12 casos de «rechaza» · mut. *sin guarda de comandos de psql* |
| Ledger `max(version)` antes = después; si no, ROJO + ALERTA | `correr` | «ledger que cambia» · mut. *sin chequeo de ledger* |
| Salida solo agregada: ids (lista blanca `[A-Za-z0-9_.-]{1,16}`, si no `#n`), ok/FALLA, RESUMEN, ms | `filtrar_bateria`, `numeros_p2`; stderr se descarta | «no sale nada crudo…» · mut. *filtro deja pasar una fila cruda* · mut. *stderr de la base al comentario* |
| Error de la base = «no corrió: error de la base (texto descartado)» | `correr_bateria` | «error de la base» |
| `::add-mask::` de URL, host, usuario y clave antes de cualquier salida | `Base.mascaras` | «las máscaras salen primero» · mut. *máscaras después…* |
| psql sin URL ni clave en argv ni `STAGING_DB_URL` en su entorno | `Base` (variables `PG*`) | «psql nunca recibe la URL…» |
| `\!` u otro comando de psql no llega a psql | `revisar_sql` | «SQL con `\!`» |
| El código del PR corre sin secreto ni entorno | `correr_script` (`env -i`, `sudo -u`), `preparar` se niega con el secreto en el entorno | «preparar: … SIN el secreto» · mut. *el script del PR hereda el entorno* |
| Sin forks ni `pull_request_target`; `head.repo.full_name == github.repository` | workflow (`etiqueta` y validación del PR) | «etiqueta: solo del mismo repo…» (mutación manual: sacar la condición → cae) |
| `permissions` mínimos, sin `uses:` sin SHA, `timeout-minutes` ≤ 30, `concurrency` por PR, sin `${{ }}` en `run:` | workflow | bloque «workflow bateria-staging.yml» (mutaciones manuales: `write-all`, `push:`, timeout 120 → caen) |
| Mutación que no muerde = ROJO, con su nombre y los ids que no cayeron | `correr` | «mutación que no muerde» · mut. *…cuenta como buena* |
| Meta P2 incumplida = ✗ (absoluta y relativa ×) | `correr` | «meta incumplida» · mut. *meta absoluta siempre cumple* |

## Convención para los `NNN_pruebas.py`
- La de 211/212: `--armar` imprime `begin; … rollback;` con filas `n⇥ok|FALLA⇥caso…` y `RESUMEN x/y`; `--lista` imprime
  `nombre: caen A, B`; `--mutar X --armar`; `--medir` imprime **un** bloque DO que termina en `raise exception '<json>'` con
  `antes_ms` y `despues_ms`.
- **Nuevo:** `METAS = {'clave': {'max_ms': 3000, 'max_x': 1.2}}` a nivel de módulo (literal: se lee con `ast`). Clave = la de
  `antes_ms`/`despues_ms`; `max_x` opcional (× sobre el antes). Sin `METAS` la P2 sale ROJA («no se puede decir si cumple»).
  La 212 (rama `claude/mig212-nc-referencia`) todavía no la tiene: la agrega su autor (metas de SPEC-212 §8).

## Modelo de amenaza (qué cubre y qué no)
- El que dispara es alguien con permiso de escritura (etiqueta o dispatch); los PR de forks no corren.
- El workflow y el runner que tienen el secreto son los de `main`: un PR no puede cambiarlos para esa corrida.
- El SQL lo genera el PR y corre en staging: la guarda impide `\!` y `commit`, pero **no** impide efectos fuera de la
  transacción si staging tuviera `dblink` u otra vía (no verificado). El ledger lo detectaría solo si tocan `schema_migrations`.
- Un caso de la batería podría poner hasta 16 caracteres en su id, o números en la P2: canal angosto, solo desde código de
  alguien con escritura y revisado en el PR.

## Pasos del dueño, UNA vez (no se pega el secreto en ningún chat)
1. En GitHub, abrir el repo → **Settings** → **Environments** → **New environment**, nombre `staging` → *Configure environment*.
2. En **Deployment branches and tags**: *Selected branches and tags* → **Add** → `main` (así el secreto solo sirve a corridas
   desde `main`).
3. En **Environment secrets** → **Add environment secret**: nombre `STAGING_DB_URL`; valor: la cadena de conexión de staging
   (`hwiatgic…`) que copiás de Supabase → *Connect* → *Session pooler* (URI), con la clave de staging. **Add secret**.
4. Crear la etiqueta `correr-bateria` (Issues → Labels → New label) si no existe.
5. (Después del merge) primera corrida: etiqueta en el PR de la 212 y mirar el comentario.

## Qué quedó afuera (Fase 2 y siguientes)
Humo antes/después del pase, aplicar en staging con su fila del ledger, explain/buffers, medición semanal de altitud,
baterías con convención vieja (210 y anteriores: DO suelto o `.sh`).

## Vuelta atrás
Borrar el secreto del environment (corta todo al instante) o revertir el PR. No deja nada en ninguna base.
