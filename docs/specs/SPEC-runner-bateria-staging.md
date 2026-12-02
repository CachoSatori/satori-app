# SPEC · Runner de batería y P2 en staging (Fase 1)

**Estado:** 2-dic-2026, propuesta en PR en borrador. Decisión del dueño del 2-dic: que la batería de cada migración deje de
correrse a mano. **No toca** base, migraciones, Edge, `src/` ni sagrados. Lo nuevo: `.github/workflows/bateria-staging.yml`,
`scripts/ci/bateria_staging.py` y `scripts/ci/pg_simple.py` (+ pruebas y fixtures) y `METAS` en `scripts/sql/211_pruebas.py`
(ejemplo de la convención). **Ronda 2 (verificador: BLOQUEA):** el SQL ya no pasa por psql ni por un lexer propio; corre con un
rol de pruebas sin red ni Vault (prerrequisito, §Rol de pruebas); el job verifica `refs/heads/main`; solo salen ids de `--lista`.

## Base de profundidad (bloque A)
1. **Objetivo final:** que el dueño firme una migración sobre un SHA con la batería, las mutaciones y la P2 corridas **sobre ese
   SHA** en staging, sin correr nada a mano y sin que salga un dato de staging. **Métrica:** migraciones firmadas con su
   comentario del runner sobre el SHA firmado / migraciones firmadas (meta 100 %) · corridas con ledger antes ≠ después: 0.
2. **Lo que haría el mejor profesional:** separar quién tiene el secreto de quién ejecuta código del PR; tratar el log público
   como un canal de fuga (lista blanca, no lista negra); probar las guardas con mutaciones, no solo con casos felices.
3. **Dato más crudo:** las filas reales de las baterías (`n, ok|FALLA, caso, detalle` y `RESUMEN x/y`), el mensaje del `ERROR
   {json}` de `--medir` y las etiquetas que devuelve el servidor por sentencia (BEGIN, COMMIT, ROLLBACK…), vistas contra
   Postgres 16 real.
4. **Herramientas de experto:** environment de GitHub con un secreto; `workflow_dispatch` desde `main` (código confiable);
   usuario del sistema sin secreto ni sudo + `env -i` para el código del PR; el SQL va por el protocolo de Postgres (mensaje
   Query, sin psql: nadie interpreta metacomandos de este lado) con TLS y SCRAM; rol de pruebas con permisos mínimos verificados
   antes de correr; etiquetas del servidor (COMMIT, ROLLBACK) para ver si algo pudo quedar; `::add-mask::`.
5. **Qué demuestra que está bien:** 62 pruebas con un servidor Postgres falso (TLS, protocolo v3) que mete «DATO-CRUDO» en
   todo lo que devuelve, 13 mutaciones nombradas del runner que tienen que caer (+1 de `preparar` y 6 manuales del workflow);
   cliente probado a mano contra Postgres 16 real (TLS + SCRAM; `foo$$$` y `\!` llegan al servidor como texto; COMMIT y
   `DO … commit` vistos); verificador de seguridad independiente sobre el SHA.
6. **Causa raíz y vecinos:** hoy la batería depende de que el dueño la corra (Management API) y la P2 de una sesión con el
   conector. Mismo problema: humo antes/después del pase (Fase 2, fuera de esto) y la medición semanal de la regla de altitud.

## Cómo se usa
- **Con la etiqueta:** poner `correr-bateria` en el PR. Un job sin secreto pide el disparo a mano sobre la **cabeza actual** del
  PR (código de `main`). Para repetir: sacar y volver a poner la etiqueta.
- **A mano:** Actions → `bateria-staging` → *Run workflow* (rama `main`), con el número de PR y el SHA completo.
- En los dos casos el job espera la **aprobación del dueño** (revisor obligatorio del environment `staging`).
- Resultado: **un** comentario en el PR con una tabla: base verificada · por migración nueva `RESUMEN N/N` (ids que caen) ·
  mutaciones `N/N mordieron` (las que no) · P2 por función `antes → después` (mediana de 3) · meta · ✓/✗ · ledger antes = después ·
  SHA corrido. Verde / ROJO / NO CORRIÓ. El dueño sigue firmando sobre el SHA.

## Flujo del job «bateria» (solo `workflow_dispatch` desde `main`, environment `staging`)
1. Verifica que corre desde `refs/heads/main` (el workflow y el runner, cada uno). Valida PR (dígitos) y SHA (40 hex); lee el
   PR: mismo repo, abierto y **cabeza = SHA pedido** (si no: comenta «no corrió» y sale).
2. Baja el código confiable (`main`, el commit de la corrida) y el del PR (`pull/N/head` = SHA) a `/tmp`.
3. **Preparar, sin secreto:** detecta las migraciones **agregadas** en `supabase/migrations/` (merge-base con `main`) y su
   `scripts/sql/NNN_pruebas.py`; lo corre como el usuario `bateria-sin-secreto` con el entorno vacío (`--armar`, `--lista`,
   `--mutar X --armar` por cada una, `--medir`); lee `METAS` con `ast` sin ejecutarlo. Después mata todo proceso de ese usuario.
4. Le saca `sudo` al usuario del runner y lo comprueba (`sudo -n true` tiene que fallar).
5. **Correr, con el secreto:** solo código de `main`, sin psql. Máscaras → `refs/heads/main` → URL de staging →
   `system_identifier` → **rol de pruebas** (permisos, §Rol de pruebas) → ledger → batería → mutaciones → P2 ×3 → ledger. Cada SQL
   del PR va en una conexión nueva: comprueba que la sesión es `bateria_pruebas`, manda un `begin` propio (así un `DO … commit`
   falla) y después el texto tal cual en **un** mensaje Query. Si el servidor responde COMMIT, PREPARE TRANSACTION o sentencias
   después del último ROLLBACK: ROJO + ALERTA.
6. Comenta la tabla (también en el resumen del run). Sin artefactos.

## Guardas
| Guarda | Dónde se cumple | Prueba · mutación que la hace caer |
|---|---|---|
| Único secreto `STAGING_DB_URL`, solo en el paso «Correr» | workflow, `environment: staging` | «el secreto: uno solo…» · «el paso que corre código del PR no tiene el secreto» |
| Corre solo desde `refs/heads/main` (no se depende de leer la protección del environment) | workflow (paso «Validar origen») y `correr` | «en Actions, si la corrida no es desde refs/heads/main…» · mut. *sin chequeo de refs/heads/main* · manual: sacar la línea del workflow → cae |
| El SQL del PR no pasa por psql ni por un lexer: va tal cual al servidor (`foo$$$`, `1$a$`, `\!`, `\gexec` son texto para el servidor) | `pg_simple.Conexion.consulta` | «el SQL del PR llega al servidor TAL CUAL…» (la marca de `\! touch` no aparece) · estático «ni el runner ni el cliente llaman a psql ni a una shell» (+ control) |
| Sin sudo y sin secreto donde corre código del PR; sin sudo en el paso con el secreto | workflow (`bateria-sin-secreto`, `env -i`, `pkill`; paso «Sacarle sudo») | «el paso que corre código del PR…», «antes del paso con el secreto se saca sudo…» · mut. *el script del PR hereda el entorno* · manual: `if false` en la comprobación → cae |
| URL sin `yiczgdti` y con el ref de staging | `url_de_staging` | «URL de PROD: no se conecta» · mut. *sin chequeo de URL de prod* |
| `system_identifier` = `7642734024280108049` antes de todo | `correr` | «system_identifier distinto…» · mut. *sin chequeo de system_identifier* |
| Rol de pruebas: la sesión es `bateria_pruebas`; sin superusuario ni atributos; no es miembro de `postgres` ni roles con red, Vault o archivos; ni él ni los roles a los que puede pasar tienen `create` en la base, Vault ni red | `chequear_rol` (antes de todo SQL del PR) | 6 escenarios de rol · mut. *sin chequeo del rol de pruebas* |
| Cada conexión comprueba la sesión antes de mandar el SQL | `Base.correr_del_pr` | «la sesión de una conexión no es el rol…» · mut. *sin chequeo de la sesión por conexión* |
| `begin` propio antes del SQL (un `DO … commit` adentro falla: «invalid transaction termination», visto en Postgres 16) | `Base.correr_del_pr` | «cada SQL del PR va en una conexión nueva…» |
| El servidor dice COMMIT / PREPARE TRANSACTION / sentencias después del ROLLBACK → ROJO + ALERTA (detecta, no impide) | `Base.correr_del_pr` | «el servidor dice COMMIT», «sentencias después del ROLLBACK» · mut. *no ve el COMMIT…*, *no ve sentencias después…* |
| Ledger antes = después; si no, ROJO + ALERTA | `correr` | «ledger que cambia» · mut. *sin chequeo de ledger* |
| Solo agregados: ids **que declara `--lista`** (los demás que caen se cuentan), ok/FALLA, RESUMEN; P2 solo claves de `METAS`; mensajes de la base descartados | `filtrar_bateria`, `numeros_p2` | «no sale nada crudo…», «casos que caen fuera de --lista…» · mut. *ids fuera de --lista se publican*, *mensaje de error de la base al comentario* |
| `::add-mask::` de URL, host, usuario y clave, primero | `Base.mascaras` | «las máscaras salen primero» · mut. *máscaras después…* |
| Sin forks ni `pull_request_target`; `head.repo.full_name == github.repository` | workflow | «etiqueta: solo del mismo repo…» (manual: sacar la condición → cae) |
| `permissions` mínimos, sin `uses:`, `timeout-minutes` ≤ 30, `concurrency` por PR, sin `${{ }}` en `run:`, sin artefactos | workflow | bloque «workflow…» (manual: `write-all`, `push:`, timeout 120 → caen) |
| Mutación que no muerde / meta incumplida = ROJO | `correr` | mut. *…cuenta como buena*, *meta absoluta siempre cumple* |

## Convención para los `NNN_pruebas.py`
- La de 211/212: `--armar` imprime `begin; … rollback;` con filas `n⇥ok|FALLA⇥caso…` y `RESUMEN x/y`; `--lista` imprime
  `nombre: caen A, B`; `--mutar X --armar`; `--medir` imprime **un** bloque DO que termina en `raise exception '<json>'` con
  `antes_ms` y `despues_ms`.
- **Nuevo:** `METAS = {'clave': {'max_ms': 3000, 'max_x': 1.2}}` a nivel de módulo (literal: se lee con `ast`). Clave = la de
  `antes_ms`/`despues_ms`; `max_x` opcional (× sobre el antes). Sin `METAS` la P2 sale ROJA («no se puede decir si cumple»).
  La 212 (rama `claude/mig212-nc-referencia`) todavía no la tiene: la agrega su autor (metas de SPEC-212 §8).

## Rol de pruebas (prerrequisito; NO va en este PR)
Lo aplica la sesión de CC del dueño **solo en staging** (`hwiatgic…`), con un script aparte que **no** va a
`supabase/migrations/` (Branching lo llevaría a prod). La clave la elige el dueño y va solo al secreto.
```sql
-- SOLO STAGING. Rol con el que se conecta el runner (STAGING_DB_URL usa este usuario: bateria_pruebas.<ref> en el pooler).
create role bateria_pruebas login password '<la pone el dueño; nunca al repo ni a un chat>'
  nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant authenticated, anon to bateria_pruebas;            -- las baterías hacen `set local role authenticated|anon`
grant usage, create on schema public to bateria_pruebas;
grant all on all tables in schema public to bateria_pruebas;
grant all on all sequences in schema public to bateria_pruebas;
grant execute on all functions in schema public to bateria_pruebas;
grant usage on schema auth to bateria_pruebas;
grant select, insert, update, delete on auth.users to bateria_pruebas;   -- las baterías crean usuarios ficticios
grant usage on schema supabase_migrations to bateria_pruebas;
grant select on supabase_migrations.schema_migrations to bateria_pruebas;  -- ledger antes/después
-- NADA de: membresía en postgres/service_role/supabase_admin, create en la base, net, http, dblink, vault, pgsodium.
-- El runner lo comprueba antes de correr (también para authenticated y anon) y, si sobra algo, no corre.
```
**Decisión abierta (bloquea el uso real):** las migraciones como la 211 y la 212 hacen `create or replace` de funciones cuyo
dueño es `postgres`; Postgres exige ser dueño (o miembro con herencia de `postgres`, que trae red y Vault). Con este rol esas
baterías van a salir «no corrió: error de la base». Opciones:
1. **Postgres efímero en el runner** (imagen fijada por digest) con el esquema de staging sin datos y los preludios que ya usan
   los `--local`: batería y mutaciones sin datos reales, sin Vault ni red; nada queda en ningún lado. La P2 sigue en staging
   (aparte). **Recomendada** para batería y mutaciones.
2. Rol de pruebas miembro de `postgres`: corre todo en staging, pero el chequeo de rol lo rechaza a propósito (hereda red y Vault);
   habría que aceptar el riesgo y apoyarse en el revisor obligatorio.
3. Dejar el runner solo para migraciones que crean objetos nuevos.

## Modelo de amenaza (qué cubre y qué no)
- Dispara alguien con escritura (etiqueta o dispatch) y **el dueño aprueba cada corrida** (revisor obligatorio del environment).
  Los PR de forks no corren.
- El workflow y el runner que tienen el secreto son los de `main`; el job y el runner verifican `refs/heads/main`.
- El SQL del PR corre en staging con `bateria_pruebas`: sin red, sin Vault, sin crear extensiones. **No es cierto que «no deja
  nada»:** un `COMMIT` arriba de todo o sentencias después del `ROLLBACK` sí confirman en staging (Postgres no deja prohibirlo a
  un rol). El runner lo **detecta** por las etiquetas del servidor y por el ledger y lo marca ROJO + ALERTA; lo que haya quedado
  se limpia a mano. Lo que un rol sin red ni Vault puede dejar: filas o tablas en staging, nada afuera.
- Un id de caso sale solo si lo declara `--lista` (código revisado del PR); la P2, solo para claves de `METAS`. Canal residual:
  los ms de la P2.

## Pasos del dueño, UNA vez (no se pega el secreto en ningún chat)
1. Pedirle a la sesión de CC que aplique en **staging** el rol de §Rol de pruebas (y resolver la decisión abierta de esa sección).
2. En GitHub, abrir el repo → **Settings**.
3. Menú de la izquierda → **Environments** → **New environment** → nombre `staging` → **Configure environment**.
4. Marcar **Required reviewers** → agregarte a vos → **Save protection rules**.
5. En **Deployment branches and tags** → elegir **Selected branches and tags**.
6. **Add deployment branch or tag rule** → escribir `main` → **Add rule**.
7. En **Environment secrets** → **Add environment secret** → nombre `STAGING_DB_URL`.
8. Valor: en Supabase, proyecto de staging (`hwiatgic…`) → **Connect** → **Session pooler** → URI; cambiar el usuario a
   `bateria_pruebas.hwiatgicyyqyezqwldia` y poner la clave del rol → **Add secret**.
9. Repo → **Issues** → **Labels** → **New label** → `correr-bateria` → **Create label** (si no existe).
10. Después del merge, en cada corrida: Actions te pide aprobar el job «Batería y P2 en staging» → **Review deployments** →
    **Approve and deploy**, mirando antes el PR y el SHA.

## Qué quedó afuera (Fase 2 y siguientes)
Humo antes/después del pase, aplicar en staging con su fila del ledger, explain/buffers, medición semanal de altitud,
baterías con convención vieja (210 y anteriores: DO suelto o `.sh`; la 210 saldría «no corrió»).

## Vuelta atrás
Borrar el secreto del environment (corta todo al instante) o revertir el PR; en staging, `drop role bateria_pruebas` (sesión del
dueño). Si una corrida dio ALERTA, lo confirmado se revisa y limpia a mano en staging.
