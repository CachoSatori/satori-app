# Hooks — diseño y porqué (README completo movido tal cual el 2026-12-09)

> **Lo operativo** (qué bloquea, formato de las marcas, pasos de la firma) está en [README.md](README.md), que es lo que se lee para
> destrabarse. Acá queda, TAL CUAL, el README completo de `main` @ `1691decf`: por qué la firma se diseñó así (Claude Code 2.1.329),
> qué puede y no puede ver la guardia de Bash, anclaje de la regla `ask`, límites conocidos y el bloque de `autoMode`. Si algo de acá
> contradice al README, gana el README (y el código de los `.mjs`).

## Candados del 18-dic (decisión del dueño) — rigen sobre lo de abajo

- **Conector de prod sin escritura:** `apply_migration`, `deploy_edge_function` y las herramientas de secretos contra prod están
  negadas en `permissions.deny` y en la guardia (por sufijo del nombre; `project_id` de prod o ausente fuera del conector de
  staging = prod), **con o sin turno o firma**. Lo que abajo dice «`apply_migration` … pide el turno» o «aplicarlo a mano con
  firma (regla 1)» quedó viejo: el esquema y las Edge entran solo por merge → Branching; un script de datos firmado va por
  `execute_sql` con turno. Staging no cambia.
- **Sagrados:** `Edit(**/X)` + `Edit(//**/X)` en `permissions.deny` (Edit cubre Write/MultiEdit/NotebookEdit), la guardia frena
  escribirlos por shell (restaurar desde `origin/main` sí) y el Gate corre **R-SAG** (`scripts/ci/sagrados-pr.mjs`): tocar un
  sagrado o la tabla «Sagrados» de ESTADO falla sin la etiqueta `ok-dueno-sagrados`. gate.sh corre además el R-SAG de la BASE.
- **Etiquetas del dueño** (`ok-dueno-sagrados`, `ok-dueno-edge`, `ok-dueno-checks`): un subagente o `staging-agentes` no las pone.
- **Menores de #572 (18-dic):** (a) si el comando nombra un sagrado en cualquier parte (crudo o sin comillas), se niega toda
  escritura a un destino que la guardia no lee: redirección o `tee`/`sed -i`/`perl -i`/`cp`/`mv`/`dd` hacia una variable o `$(…)`,
  `find -exec`/`-execdir`/`-ok` con un programa que escribe o `-delete`, `xargs` con un programa que escribe, `git apply`/`am`
  (sin `--check`) y `patch`. Leer (`cat`, `grep`, `git hash-object`, `vitest`, `cp` hacia un destino literal) y restaurar desde
  `origin/main` pasan. Sigue siendo barrera blanda: un nombre armado por partes (`a=cash; b=Utils.ts`) no se ve; la fuerte es R-SAG.
  (b) Un subagente o `staging-agentes` no pone ninguna etiqueta por variable (`--add-label $L`, `--label`, `labels[]=$(…)` por
  `gh api` o `curl`): no se puede saber si es `ok-dueno-*`, falla cerrado. (c) El conector cuyo nombre tiene la palabra `STAGING`
  sin `project_id` se trata como staging (antes caía en «ref no literal» y no dejaba escribir); un `project_id` explícito manda y
  cualquier otro conector sin `project_id` sigue siendo prod (falla cerrado).
- **Hueco que queda:** un PR puede editar `gate.sh` o `.github/workflows/ci.yml` y saltear el juez de la base. Lo cierra solo
  «Checks protegidos» con `pull_request_target` en modo `bloquear` (docs/REGLAS-checks-protegidos.md).

---

# Hooks de las sesiones de agentes (`.claude/settings.json`)

`.claude/settings.json` viaja con el repo: toda sesión de Claude Code abierta en satori-app carga estas reglas y
estos hooks. Frenan lo irreversible aunque el agente se equivoque. Son **checks protegidos**
(`scripts/ci/checks-protegidos.mjs`): cambiarlos pide OK del dueño.

Solo **exit 2** bloquea; cualquier otro código, o un timeout, deja seguir. Por eso la guardia lleva
`"onFailure": "block"` (Claude Code 2.1.329: un fallo, timeout o salida rara cuenta como exit 2; se ignora en Stop y
TaskCompleted) y, por si la versión no lo conoce, `|| exit 2` en el comando: falla cerrada. Cada consulta a GitHub
tiene 15 s (hasta 3 por merge = 45 s) y el hook 90 s.

## Qué hay

| Evento | Script | Bloquea (exit 2) |
|---|---|---|
| `PreToolUse` · `Bash` | `guardia.mjs` | leer una ruta `.env*` (también con `$HOME/…`; `.env.example` sí) · todo comando que nombre una marca, `settings.local.json` o una carpeta `.claude` y no sea una lectura evidente (`cat`, `jq`, `git diff`/`log`/`add`/`commit`, `cp` a `/tmp/`) o el borrado de una marca (`rm`, revoca) · código a un intérprete por un tubo (`… \| bash`, `base64 -d \| sh`), `bash <(…)`, `eval "$…"` · `git push` a `main` (`main`, `HEAD:main`, `refs/heads/main`, `--mirror`/`--all`, push sin refspec estando en `main`) · `--force`/`-f`/`+refspec` (solo `--force-with-lease`) · `supabase db push` / `functions deploy` / `db reset --linked` · merge de PR fuera de D1, con `--auto`, sin `--match-head-commit` de 40 hex igual a la cabeza o sin SHA firmado exacto · SQL destructivo fuera de `begin … rollback` (salvo migración firmada) · escritura en prod sin turno · `DELETE` por PostgREST |
| `PreToolUse` · `Edit\|Write\|MultiEdit\|NotebookEdit` | `firma.mjs` | escribir una marca desde un **subagente** (`agent_id`), fuera de `<raíz>/.claude/`, con algo que no sea `Write`, o con contenido que no se entiende (SHA que no es la cabeza del PR, fecha que no es hoy CR). Si está bien, no bloquea: devuelve `ask` con el texto «Aprobar = …» (ver «Firma del dueño desde la app»). Otro archivo: pasa sin tocar |
| `PreToolUse` · `mcp__*supabase*__*` | `guardia.mjs` | igual para `execute_sql` y `apply_migration`; contra prod, toda herramienta que escribe (migración, deploy de Edge, secretos, ramas) pide el turno |
| `PostToolUse` · `Edit\|Write\|MultiEdit` | `lint-archivo.mjs` | eslint del archivo `.ts`/`.tsx` tocado con **más errores que en la base** de la rama (merge-base con `origin/main`). La deuda vieja no bloquea; sumar un error sí. Archivo nuevo: cero errores |
| `TaskCompleted` | `tests-tarea.mjs` | `vitest related` sobre lo cambiado en la rama; si cae una prueba, la tarea no se marca completa (solo las líneas de falla) |
| `Stop` | `gate-stop.mjs` | si hay cambios sin commitear, archivos nuevos o commits por delante de origin: `bash scripts/ci/gate.sh` (si **solo** cambiaron `.md`, camino rápido: las guardas que leen documentos, `GUARDAS_DOCS`); si falla, la sesión sigue. Tope de **3 rondas** seguidas con `stop_hook_active` (después deja terminar y avisa: no hay bucle). Un gate verde se recuerda para ese mismo árbol |

Además, `permissions.deny` niega por regla: `Read` de `.env*`, `cat/head/tail/less/grep/source` sobre `.env*`, push a
`main` y con `--force`/`-f` (también `git -c … push`), `supabase db push` y `supabase functions deploy` (también con
`npx`), `supabase db reset --linked` / `--db-url`. Las reglas de `Bash` son de mejor esfuerzo (un `bash -c` las esquiva); la guardia es la que vale.
`permissions.ask` pide permiso para editar las marcas (`Edit(/.claude/*.local)`, anclada a la raíz del proyecto, y
`Edit(.claude/*.local)`, relativa a la carpeta actual), `.claude/settings.json`, `.claude/settings.local.json` (ignorado
por `.gitignore`) y `scripts/hooks/**`.

**`.env`:** solo cuentan los argumentos que son rutas de archivo; el patrón de `grep`/`rg`/`sed`/`awk` no
(`grep -rn ".env" src` pasa).

## Regla D1 (hora de Costa Rica, UTC-6 sin horario de verano; cambio del dueño del 20-nov)

- **23:30–15:00:** libre (con SHA firmado; un PR solo de `.md`, sin OK).
- **15:00–19:00:** solo con el OK del dueño en el momento para ese PR (marca «OK del dueño»).
- **19:00–23:30:** solo si es urgente y con OK del dueño: la misma marca, con la palabra `URGENTE` dentro de la cita.
- Un PR solo de `.md` se mergea sin OK **únicamente** de 23:30 a 15:00; fuera de esa franja sigue la regla general.

Aplica a `gh pr merge` y `gh api … /pulls/N/merge` (no GET). El merge tiene que fijar la cabeza:
`gh pr merge N --match-head-commit <sha firmado>` (o `-f sha=<sha>` en la API). Se bloquean siempre `gh pr merge --auto`,
el merge por GraphQL y el merge por `curl` a la API.

## Marcas que habilitan (no versionadas)

Archivos `.claude/*.local` (los ignora `.gitignore` por `*.local`) **o** variables de entorno fijadas al abrir la
sesión. Las escribe la sesión principal con `Write` y las firma el dueño tocando **Aprobar** en la app (ver abajo). Un
subagente no puede por Write (lo frena `firma.mjs`).

> **La barrera fuerte es otra, no esta guardia:** (1) la firma del dueño por **Aprobar** (pedido de permiso de `Write`);
> (2) el SHA **exacto** de la cabeza del PR, verificado por REST antes de mergear; (3) la protección de `main` en GitHub.
> La guardia de Bash frena **errores**, no a un agente adversario: es una **barrera blanda** y queda así (#322 fue el
> último ajuste; no se persiguen más variantes).

Por Bash la guardia frena lo que puede leer (ver tabla). No expande variables ni decodifica nada, así que un comando armado
para esconder el nombre de la marca y la carpeta puede pasarla (p. ej. `python3 -c "open('.cl'+'aude/sha-fir'+'mado.local','w')…"`
arma la ruta con `+`; tampoco ve llaves `{a,b}`, `git read-tree`/`checkout-index`/`worktree add` ni lo que trae un `pull` de
una URL antes de bajarlo). Lo que sí niega:

- `cp`/`mv` con `-t`/`--target-directory` o hacia `.claude/`, `cd` a `.claude/`, todo comando con la carpeta actual dentro de
  `.claude/` (salvo un `cd` que salga) y `git checkout <rama> -- .claude`.
- Las reglas de `.claude/` y de las marcas miran las palabras ya sin comillas ni escapes (`.cla""ude`, `.cla\ude`) y los
  globs que las alcanzan (`.cla*e`, `.c?aude`, `sha-fir*.local`). El intérprete por tubo se detecta también con comillas
  (`| "bash"`) y detrás de `env` / `/usr/bin/env`.
- `git checkout`/`restore`/`reset`/`switch`/`merge`/`stash`/`pull`/`cherry-pick`/`rebase`: antes se lista el árbol de
  destino (`git ls-tree -r --name-only`) y se niega si trae `.claude/*.local` o `.claude/settings.local.json`; si ls-tree
  falla, se niega. Sin un árbol de destino que revisar, se niega solo si el comando nombra `.` como ruta (`git restore .`).
  `git reset --hard origin/main` y `git switch <rama>` limpias pasan (sincronizar un worktree).
- `git add -f`/`--force` que alcanza `.claude/` (la ruta, `.`, `-A`, `:/` o una carpeta que contiene la raíz).
- El gate controla que ninguna rama traiga una marca versionada (`scripts/ci/marcas-versionadas.test.ts`:
  `git ls-files '.claude/*.local' '.claude/settings.local.json'` vacío y `.gitignore` que las ignora).

Las líneas que empiezan con `# ` son comentarios (el texto «Aprobar = …» que pone el hook) y no cuentan.

| Marca | Archivo | Variable | Formato | Vence |
|---|---|---|---|---|
| SHA firmado | `.claude/sha-firmado.local` | `SATORI_SHA_FIRMADO` | una línea por PR: `#305 <sha>` con el SHA **completo** (40 hex, la cabeza que da REST); la guardia compara igualdad exacta y una línea con prefijo corto no cuenta. Un `<sha>` sin número vale para cualquier PR (solo por variable: por `Write` el hook exige el número) | al cambiar la cabeza del PR |
| OK del dueño | `.claude/ok-dueno-noche.local` | `SATORI_OK_DUENO_NOCHE` | línea anclada `AAAA-MM-DD #305 «cita textual del OK del dueño»`, nada antes ni después (fecha CR de hoy, cita de 8+ caracteres entre «…» o "…", **un solo** `#N` en toda la línea, tampoco dentro de la cita); de 19:00 a 23:30 la cita lleva `URGENTE`; vale solo para ese PR | al cambiar el día CR |
| Migración firmada | `.claude/migracion-firmada.local` | `SATORI_MIGRACION_FIRMADA` | una línea por archivo: `<sha256 del .sql> [nombre]` (lo que da `sha256sum supabase/migrations/NNN_x.sql`) | al cambiar el archivo (otro sha) |
| Turno de prod | `.claude/turno-prod.local` | `SATORI_TURNO_PROD` | una línea con `TURNO DE PROD` y la fecha CR de hoy, p. ej. `TURNO DE PROD: esta sesión de CC · AAAA-MM-DD` (regla 13) | al cambiar el día CR |

- **SHA firmado:** la cabeza del PR (leída por REST: `gh api repos/…/pulls/N`) tiene que empezar con el SHA firmado.
  Un PR **solo de `.md`** queda exento del SHA, **no** de D1. Si no se puede leer el PR, no se mergea.
- **Migración firmada:** habilita `drop`/`delete` (p. ej. `drop policy if exists`) de ESE texto exacto (se tolera
  solo el salto de línea final) al aplicarlo a mano con firma (regla 1). No da turno de prod: contra prod hace falta además.
- **Turno de prod:** leer prod (SELECT, `list_*`, `get_*`) no lo pide; escribir sí (SQL de escritura o DDL,
  `apply_migration`, deploy de Edge, secretos, ramas). SQL que no se puede leer cuenta como escritura. El turno **no**
  habilita `drop`/`delete`/`truncate` fuera de `begin … rollback`.

## Firma del dueño desde la app (opción A, decisión del dueño del 20-nov)

El dueño firma por el chat de la app (sesiones en la nube, modo automático), no por terminal. Su **Aprobar** en el pedido
de permiso es la firma:

1. La sesión principal (coordinador) escribe la marca **entera** con `Write` en `<raíz del proyecto>/.claude/<marca>.local`,
   p. ej. `#316 <sha de la cabeza>`. Para sumar una firma, reescribe el archivo con las líneas viejas y la nueva.
2. `firma.mjs` revisa: sesión principal (sin `agent_id`), ruta exacta, `Write`, formato, y para el SHA que sea la cabeza
   actual del PR, igual y completa (REST de GitHub). Si REST falla (sin red, sin `gh`, error o timeout), **deny**: nunca se
   pide firmar un SHA sin verificar. Si algo falla: deny con el motivo.
3. Si está bien, devuelve `ask` y reescribe el contenido (`updatedInput`) con una línea `# Aprobar = …` antes de cada firma,
   p. ej. `# Aprobar = autorizo mergear el PR #316 (título que puso el autor del PR: «…») solo con el commit 6ac9d561. Si el PR
   cambia, la firma deja de valer.` El título se limpia (controles, saltos, marcas de dirección) y se corta a 80 caracteres.
4. La regla `Edit(/.claude/*.local)` de `permissions.ask` fuerza el pedido aunque la sesión esté en modo automático. El dueño
   ve el archivo y su contenido (con las líneas «Aprobar = …») y toca **Aprobar** o **Rechazar**. Rechazar = no hay firma.
5. Revocar: `rm .claude/<marca>.local` por Bash (la guardia lo deja) o `Write` vacío (pide Aprobar «revoca»).

Por qué así (Claude Code 2.1.329; fuentes en el PR):
- En modo automático, una regla `ask` explícita se resuelve **antes** del clasificador y pide permiso
  ([permission-modes](https://code.claude.com/docs/en/permission-modes): «Explicit ask rules still force a prompt»; en el
  binario, la regla ask del archivo se evalúa antes del control de rutas protegidas y el modo automático la deriva al pedido
  con motivo `ask_rule`, sin clasificador).
- `.claude/` es ruta protegida: **sin** una regla ask que calce, la escritura va al clasificador, que puede negarla sin
  mostrar pedido (el problema del #308). Un `ask` del hook solo no alcanza: «the classifier can still deny the tool call»
  ([hooks](https://code.claude.com/docs/en/hooks)). Por eso el hook niega toda marca fuera de la ruta que cubre la regla.
- Un subagente no puede mostrar el pedido; el hook lo distingue por `agent_id` (presente solo cuando el hook corre dentro
  de un subagente o compañero).

Dónde queda anclada la regla `Edit(/.claude/*.local)`: en la «carpeta de trabajo principal» (la de arranque). El hook usa
`CLAUDE_PROJECT_DIR`, «the project root where the session started» ([hooks](https://code.claude.com/docs/en/hooks)). En una
sesión de la nube las dos son la carpeta del clon donde arranca la sesión (en el binario 2.1.329 el hook recibe la raíz del
proyecto de la sesión). Si Claude entra a un worktree a mitad de sesión, `CLAUDE_PROJECT_DIR` «stays put» en la copia
principal; si la regla se moviera con él (NO VERIFICADO), el hook niega toda marca que no esté en `CLAUDE_PROJECT_DIR`: el
desajuste falla cerrado (no hay firma), nunca deja una marca sin pedido. Por eso: **firmar siempre desde la sesión
principal, sin entrar a un worktree.**

Límites:
- Si nadie está mirando la sesión, Claude Code puede **negar** en vez de preguntar (no firma: hay que reintentar con el dueño
  presente). Cuándo la nube considera «ausente» al dueño: NO VERIFICADO.
- El texto del pedido lo arma la app: según el camino, muestra el motivo del hook o el de la regla; el contenido del archivo
  (con «Aprobar = …») se ve en los dos. Cómo se ve exactamente en la app del celular: NO VERIFICADO (lo valida el dueño).

## SQL

- `drop`, `delete` y `truncate` solo dentro de `begin … rollback` (incluye el cuerpo de un `do $$ … $$`, que corre ya).
  `commit`, o una transacción sin `rollback`, bloquea. No cuentan: strings, comentarios, cuerpos de funciones,
  `on delete cascade`, `for delete` de una policy, `grant … delete`.
- Se mira en `mcp__*supabase*__execute_sql` / `apply_migration`, en `curl` a
  `api.supabase.com/v1/projects/<ref>/database/query` (`-d`, `--data*`, `@archivo`, heredoc) y en `psql` a un host de
  Supabase, a una URL `postgres://`, a una variable (`psql "$DB_URL"`) o a un host no local, también por asignaciones delante
  (`PGHOST=…`, `PGSERVICE=…`, `DATABASE_URL=…`) (`-c`, `-f`, heredoc).
  `psql` a localhost o socket local (baterías) no se mira.
- `execute '…'` dentro de un `do $$ … $$` con `drop`/`delete`/`truncate` cuenta como destructivo.
- Sin ref literal (regla 7) solo se puede leer: `$REF` o `psql "$DB_URL"` con SQL que escribe bloquea.

## `SATORI_ENTORNO=staging-agentes`

Para sesiones de agentes que solo trabajan contra staging. Con esa variable en el entorno de la sesión:
- se niega **toda** herramienta `mcp__*supabase*__*` cuyo `project_id` no sea el de staging (lectura incluida, y también
  las que no llevan `project_id`), y el SQL por Bash a otro ref;
- se niega todo merge de PR (el push a `main` ya está frenado siempre).

## Auto mode: `autoMode.environment` NO va en este archivo

Claude Code ignora `autoMode` en `.claude/settings.json` y en `.claude/settings.local.json` (son controlables por el
repo): solo lo lee de la configuración del usuario (`~/.claude/settings.json`), de `--settings` o de la gestionada, y
avisa «settings autoMode in projectSettings ignored». Para bajar los bloqueos falsos del clasificador, el dueño pega
esto en su `~/.claude/settings.json` (o lo pasa con `--settings`):

```json
{
  "autoMode": {
    "environment": [
      "$defaults",
      "Repositorio de trabajo: github.com/CachoSatori/satori-app (público). Las ramas claude/* son de los agentes; main solo cambia por PR con OK del dueño.",
      "Supabase STAGING = ref hwiatgicyyqyezqwldia: base de pruebas; se permite escribir dentro de transacciones de prueba (begin … rollback).",
      "Supabase PROD = ref yiczgdtirrkdvohdquzf: solo lectura salvo firma del dueño y turno de prod (lo controlan los hooks del repo).",
      "Dominios de confianza: github.com, api.github.com, registry.npmjs.org, *.supabase.co, supabase.com, *.pages.dev, code.claude.com."
    ]
  }
}
```

## Probar

```bash
npx vitest run scripts/hooks      # corre también dentro de bash scripts/ci/gate.sh
```

Las pruebas usan repos git descartables y herramientas simuladas (vitest y gate falsos); el reloj se fija con
`SATORI_HOOKS_AHORA` (ISO), que existe solo para las pruebas. El ref de prod no se escribe en las pruebas: se importa de
`sql.mjs` (`src/refProdEnPruebas.test.ts`).

## Límites conocidos

- Quien controla el entorno del proceso de Claude Code (o edita `.claude/settings.local.json` con permiso) puede apagar
  los hooks: protegen contra errores del agente, no contra el dueño de la máquina.
- `PostToolUse` no deshace la edición: avisa al modelo con el error para que lo arregle.
- El lector de shell no expande variables ni alias; ante un cuerpo SQL que no puede leer, bloquea si el comando
  menciona `drop`/`delete`/`truncate` (y en prod lo trata como escritura).
