# Hooks de las sesiones de agentes (`.claude/settings.json`) — operativo

Toda sesión de Claude Code en satori-app carga estos hooks: frenan lo irreversible aunque el agente se equivoque. Son
**checks protegidos** (cambiarlos pide OK del dueño). Solo **exit 2** bloquea; la guardia falla cerrada. Diseño, porqué de la
firma, límites y `autoMode`: [DISENO.md](DISENO.md).

## Qué bloquea

| Evento | Script | Bloquea (exit 2) |
|---|---|---|
| `PreToolUse` · `Bash` | `guardia.mjs` | leer `.env*` (`.env.example` sí) · nombrar una marca, `settings.local.json` o `.claude/` sin ser lectura evidente o borrado de marca · código a un intérprete por tubo, `bash <(…)`, `eval "$…"` · `git push` a `main` o con `--force`/`-f`/`+refspec` (solo `--force-with-lease`) · `supabase db push` / `functions deploy` / `db reset --linked` · merge fuera de D1, con `--auto`, sin `--match-head-commit` de 40 hex = cabeza o sin SHA firmado exacto · SQL destructivo fuera de `begin … rollback` (salvo migración firmada) · escritura en prod sin turno · `DELETE` por PostgREST · **(18-dic)** escribir un sagrado por shell (`sed -i`, `>`/`>>`, `tee`, `mv`/`cp` hacia él, `perl -i`, código que lo abre para escribir, `git apply`/`patch`/`git mv`/`git rm`, `git checkout`/`restore` desde otra fuente que `origin/main`); además, si el comando nombra un sagrado **en cualquier parte**, toda escritura a un destino que la guardia no lee (variable, `$(…)`, `find -exec`/`-delete`, `xargs`, `git apply`/`patch`) · un subagente (`agent_id`) o `staging-agentes` poniendo `ok-dueno-sagrados`/`ok-dueno-edge`/`ok-dueno-checks` (también con `gh pr create --label`) o **cualquier etiqueta por variable** (`--add-label $L`, `labels[]=$(…)`: falla cerrado) |
| `PreToolUse` · `Edit\|Write\|MultiEdit\|NotebookEdit` | `firma.mjs` | escribir una marca desde un subagente, fuera de `<raíz>/.claude/`, sin `Write` o con contenido inválido. Bien formada: `ask` con «Aprobar = …». Otro archivo: pasa |
| `PreToolUse` · `mcp__*supabase*__*` | `guardia.mjs` | igual para `execute_sql`; contra prod, toda herramienta que escribe pide turno. **(18-dic)** `apply_migration`, `deploy_edge_function` y secretos (`*secret*` salvo `list_`/`get_`) contra prod, o sin `project_id` fuera del conector de staging: **negadas siempre**, con o sin turno o firma (solo Branching; regla 1). El conector cuyo nombre lleva la palabra `STAGING` (`Supabase_STAGING`), sin `project_id`, **es staging**: escribir pasa (lo destructivo, igual que en staging, dentro de `begin … rollback`) |
| `PostToolUse` · `Edit\|Write\|MultiEdit` | `lint-archivo.mjs` | un `.ts`/`.tsx` con más errores de eslint que en la base de la rama (archivo nuevo: cero) |
| `TaskCompleted` | `tests-tarea.mjs` | `vitest related` de lo cambiado cae |
| `Stop` | `gate-stop.mjs` | con cambios o commits sin pushear: `bash scripts/ci/gate.sh` (solo `.md`: guardas de documentos). Tope 3 rondas; un gate verde se recuerda para ese árbol |

`permissions.deny` niega además `Read` de `.env*`, push a `main` o forzado, `supabase db push`/`functions deploy`/`db reset
--linked`, **(18-dic)** `Edit` de los sagrados (`Edit(**/cashUtils.ts)` y `Edit(//**/…)`, igual `tipCalculations.ts`, `cierrePozo.ts`,
`posFiscal.ts`; `Edit` cubre `Write`, `MultiEdit` y `NotebookEdit`: Claude Code no aplica reglas `Write(ruta)`) y las herramientas
`apply_migration`, `deploy_edge_function` y de secretos del conector de prod (`mcp__Supabase__…`, `mcp__claude_ai_Supabase__…`).
`execute_sql` y el conector de staging, libres. Cambiar un sagrado con firma: el PR saca la regla `Edit` (pide permiso) y lleva
la etiqueta `ok-dueno-sagrados` (R-SAG en el Gate, `scripts/ci/sagrados-pr.mjs`). `permissions.ask` pide permiso para editar las marcas, `.claude/settings*.json` y `scripts/hooks/**`.

## D1 al mergear

Ventana: **ESTADO regla 3**. Aplica a `gh pr merge` y `gh api … /pulls/N/merge` (no GET). El merge fija la cabeza:
`--match-head-commit <sha firmado>` o `-f sha=<sha>`. Siempre bloqueados: `--auto`, merge por GraphQL o por `curl`.

## Marcas (no versionadas)

Archivo `.claude/*.local` **o** variable fijada al abrir la sesión. Las líneas que empiezan con `# ` son comentarios.

| Marca | Archivo | Variable | Formato | Vence |
|---|---|---|---|---|
| SHA firmado | `.claude/sha-firmado.local` | `SATORI_SHA_FIRMADO` | `#305 <sha>` por línea, SHA **completo** (40 hex) = cabeza por REST; prefijo corto no cuenta. Sin número solo por variable | al cambiar la cabeza |
| OK del dueño | `.claude/ok-dueno-noche.local` | `SATORI_OK_DUENO_NOCHE` | `AAAA-MM-DD #305 «cita textual del OK»`, nada más en la línea; fecha CR de hoy; cita de 8+ caracteres; un solo `#N`; de 19:00 a 23:30 la cita dice `URGENTE` | al cambiar el día CR |
| Migración firmada | `.claude/migracion-firmada.local` | `SATORI_MIGRACION_FIRMADA` | `<sha256 del .sql> [nombre]` por línea | al cambiar el archivo |
| Turno de prod | `.claude/turno-prod.local` | `SATORI_TURNO_PROD` | `TURNO DE PROD: esta sesión de CC · AAAA-MM-DD` (fecha CR de hoy; regla 13) | al cambiar el día CR |

- Un PR **solo de `.md`** queda exento del SHA, **no** de D1. Si no se puede leer el PR, no se mergea.
- La migración firmada habilita `drop`/`delete` de ESE texto exacto (`execute_sql`, o `apply_migration` en staging); no da turno de prod ni habilita `apply_migration` contra prod (18-dic: solo Branching).
- El turno no lo pide leer prod; sí escribir (SQL que no se puede leer cuenta como escritura). No habilita destructivo fuera de `begin … rollback`.

## Firma del dueño desde la app

1. La **sesión principal** (nunca un subagente, sin entrar a un worktree) escribe la marca entera con `Write` en
   `<raíz>/.claude/<marca>.local`; para sumar una firma, reescribe con las líneas viejas y la nueva.
2. `firma.mjs` revisa sesión, ruta, `Write`, formato y que el SHA sea la cabeza actual completa por REST (si REST falla: deny).
3. Si está bien, devuelve `ask` con una línea `# Aprobar = autorizo mergear el PR #N (…) solo con el commit <sha8>…`.
4. El dueño ve el archivo y toca **Aprobar** (firma) o **Rechazar** (no hay firma). Sin nadie mirando, puede negar: reintentar con el dueño presente.
5. Revocar: `rm .claude/<marca>.local` o `Write` vacío.

## SQL y staging

- `drop`/`delete`/`truncate` solo dentro de `begin … rollback` (también en `do $$ … $$` y `execute '…'`). Se mira en las
  herramientas MCP de SQL, `curl` a la Management API y `psql` a hosts no locales. Sin ref literal (regla 7) solo se lee.
- `SATORI_ENTORNO=staging-agentes`: niega toda herramienta de Supabase y SQL por Bash fuera del ref de staging, y todo merge.

## Probar

`npx vitest run scripts/hooks` (también corre en el gate). Reloj fijo con `SATORI_HOOKS_AHORA` (solo pruebas).
