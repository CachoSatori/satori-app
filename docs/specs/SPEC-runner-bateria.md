# SPEC · Runner de batería, mutaciones y P2 sintética (Fase 1)

**Estado:** 2-dic-2026, PR #425 en borrador. Decisión del dueño (2-dic, ronda 3): **Postgres descartable dentro del runner de
Actions, SIN secretos** y sin tocar staging ni prod. Reemplaza que el dueño corra a mano la batería y las mutaciones de cada
migración. **La P2 real en staging la sigue corriendo la sesión de CC del dueño antes de la firma** (prompt al final).
No toca base, migraciones, Edge, `src/` ni sagrados. Lo nuevo: `.github/workflows/bateria-pr.yml`, `scripts/ci/bateria_pr.py`,
`scripts/ci/pg_simple.py` (+ pruebas y fixtures), `METAS` y `--medir --local` en `scripts/sql/211_pruebas.py` y `212_pruebas.py`.

## Base de profundidad (bloque A)
1. **Objetivo final:** que el dueño firme una migración sobre un SHA con la batería y las mutaciones corridas **sobre ese SHA**
   sin correr nada a mano. **Métrica:** migraciones firmadas con el comentario del runner sobre el SHA firmado / migraciones
   firmadas (meta 100 %).
2. **Lo que haría el mejor profesional:** no darle a código de un PR ningún secreto ni ninguna base con datos: base efímera
   armada de cero; el código del PR, aislado (otro usuario, sin sudo, sin token); el log, tratado como público.
3. **Dato más crudo:** las filas reales de las baterías (`n, ok|FALLA, caso, detalle`, `RESUMEN x/y`), el `ERROR {json}` de
   `--medir` y las etiquetas que devuelve el servidor por sentencia (BEGIN, COMMIT, ROLLBACK…).
4. **Herramientas de experto:** Postgres 16 del runner con TLS y SCRAM en 127.0.0.1; `local_armar_base.sh` + preludios R38 (los
   mismos de las baterías locales); el SQL por el protocolo de Postgres (`pg_simple.py`: un mensaje Query, sin psql ni
   metacomandos); `ast` para leer `METAS` sin ejecutar el script.
5. **Qué demuestra que está bien:** corrida real del mismo flujo con Postgres 16 y la 212 (**102/102, 27/27**, P2 sintética
   medida); 44 pruebas con un servidor Postgres falso que mete «DATO-CRUDO» en todo lo que devuelve; 9 mutaciones nombradas
   del runner (+1 de `preparar` y 3 manuales del workflow) que caen; verificador de seguridad independiente sobre el SHA.
6. **Causa raíz y vecinos:** la batería dependía de que alguien la corriera a mano. Mismo problema que queda afuera: la P2 en
   staging y el humo del pase (siguen manuales).

## Cómo se usa
- **Con la etiqueta:** poner `correr-bateria` en el PR. Un job sin acceso a nada pide el disparo a mano sobre la **cabeza actual**
  del PR (código de `main`). Para repetir: sacar y volver a poner la etiqueta.
- **A mano:** Actions → `bateria-pr` → *Run workflow* (rama `main`), con el número de PR y el SHA completo.
- Resultado: **un** comentario en el PR con una tabla: por migración nueva, base armada (hasta la anterior) · `RESUMEN N/N` (ids
  que caen) · mutaciones `N/N mordieron` (las que no) · P2 **sintética** por clave de `METAS`: `antes → después` (mediana de 3) ·
  meta · ✓/✗ · SHA corrido. VERDE / ROJO / NO CORRIÓ. El dueño sigue firmando sobre el SHA, con la P2 real de staging aparte.

## Flujo del job «bateria» (solo `workflow_dispatch` desde `main`; sin secretos ni environment)
1. Verifica `refs/heads/main` (el workflow y el runner, cada uno). Valida PR (dígitos) y SHA (40 hex); lee el PR (token de solo
   lectura, solo en este paso): mismo repo, abierto y **cabeza = SHA pedido** (si no: «no corrió»).
2. Baja el código confiable (`main`, el commit de la corrida) y el del PR (`pull/N/head` = SHA) a `/tmp`.
3. Como el usuario del sistema `bateria-sin-sudo` (entorno vacío, sin sudo, sin token): levanta Postgres 16 en 127.0.0.1:54329
   (TLS, SCRAM, clave fija no secreta), corre el `NNN_pruebas.py` del PR (`--armar --local`, `--lista`, `--mutar X --armar
   --local`, `--medir --local`) y arma una base por migración nueva con `local_armar_base.sh` de `main` sobre el árbol del PR
   (`HASTA=NNN-1`; las migraciones que no corren en Postgres local se cuentan «con aviso», igual que en local).
4. Corre todo por el protocolo, con el código de `main`: cada SQL en una conexión nueva, después de un `begin` propio. Si el
   servidor dice COMMIT/PREPARE o hay sentencias después del último ROLLBACK: ROJO + ALERTA (la base quedó tocada y lo que
   sigue no vale). P2 ×3 solo si el script trae `--medir` y `METAS`; si no, «sin medir» (no en rojo).
5. Mata los procesos del usuario sin sudo y pasa la tabla al job **comentar** (único con `pull-requests: write`, que no corre
   código del PR).

## Guardas
| Guarda | Dónde | Prueba · mutación que la hace caer |
|---|---|---|
| Sin secretos, sin environment, sin staging ni prod | workflow | «sin secretos ni environment…» |
| Corre solo desde `refs/heads/main` | workflow (paso «Validar origen») y `correr` | «no es desde refs/heads/main» · mut. *sin chequeo de refs/heads/main* · manual: sacar la línea → cae |
| El código del PR (scripts, psql de las migraciones, el servidor Postgres) corre como `bateria-sin-sudo`, con el entorno vacío | `como_usuario`, workflow | «preparar: … entorno vacío», «el código del PR corre como el usuario sin sudo…» · mut. *el script del PR hereda el entorno* · manual: sacar `--como` → cae |
| El job que corre código del PR no puede escribir (contents/pull-requests: read; token solo en el paso que lee el PR); comenta otro job | workflow | «permisos…» · manual: `pull-requests: write` en bateria → cae |
| El SQL del PR va tal cual por el protocolo, sin psql (`foo$$$`, `1$a$`, `\!`, `\gexec` son texto para el servidor) | `pg_simple.Conexion.consulta` | «llega al servidor TAL CUAL» (el `touch` no ocurre) · estático «sin psql, subprocess ni shell» (+ control) |
| `begin` propio y conexión nueva por SQL; COMMIT / sentencias después del ROLLBACK → ROJO + ALERTA | `correr_del_pr` | «cada SQL… begin propio», «el servidor dice COMMIT», «después del ROLLBACK» · mut. *no ve el COMMIT*, *no ve sentencias después* |
| Solo ids de `--lista` (los demás que caen se cuentan), RESUMEN y ms de claves de `METAS`; mensajes de la base descartados | `filtrar_bateria`, `numeros_p2` | «no sale nada crudo», «fuera de --lista» · mut. *ids fuera de --lista se publican*, *mensaje de error de la base al comentario* |
| Base sin armar = ROJO sin mandar nada | `correr` | «base que no se pudo armar» · mut. *base sin armar igual corre* |
| Mutación que no muerde / meta incumplida = ROJO; la relativa (×) no se juzga con un «antes» < 100 ms (ruido) | `correr` | mut. *…cuenta como buena*, *meta absoluta siempre cumple*, *meta relativa nunca se juzga* |
| Sin forks ni `pull_request_target`; `permissions: {}` arriba; sin `uses:`; `timeout-minutes` ≤ 30; `concurrency` por PR; sin `${{ }}` en `run:`; sin artefactos | workflow | bloque «workflow bateria-pr.yml» |

## Convención para los `NNN_pruebas.py`
- `--armar [--local]` imprime `begin; … rollback;` con filas `n, ok|FALLA, caso…` y `RESUMEN x/y`; `--lista` imprime
  `nombre: caen A, B`; `--mutar X --armar --local`; `--medir --local` imprime los preludios R38 y **un** bloque DO que termina
  en `raise exception '<json>'` con `antes_ms` y `despues_ms` (semilla ficticia de volumen tipo prod).
- `METAS = {'clave': {'max_ms': 3000, 'max_x': 1.2}}` a nivel de módulo (literal: se lee con `ast`). Sin `METAS` o sin
  `--medir`: «sin medir». Hoy lo traen 211 y 212.

## Modelo de amenaza
- Dispara alguien con escritura (etiqueta o dispatch); los forks no corren. El workflow y el runner son los de `main`.
- No hay nada que robar: ni secretos, ni datos (la base es de cero, con semilla ficticia), ni token de escritura donde corre
  el código del PR. Lo peor que puede hacer un PR malicioso es mentir en su propia batería, que es código revisado en el PR.
- El Postgres descartable lo maneja el usuario sin sudo: un superusuario de esa base puede ejecutar programas como ese usuario
  (`COPY … TO PROGRAM`); queda dentro de la misma caja que los scripts.

## Qué no es
- **No es staging:** Postgres 16 del runner (staging y prod son 17; las baterías locales ya se validan en 16, R38), armado con
  las migraciones del repo, sin los datos ni los objetos hechos a mano de staging.
- **La P2 es sintética:** tiempos de la máquina de Actions con semilla ficticia; sirve para ver órdenes de magnitud y
  regresiones grandes. La P2 que vale para la firma es la de staging (abajo).

## P2 real en staging: prompt para la sesión de CC del dueño (el mismo de la 212, con sus datos cambiados)
```text
TURNO DE STAGING (no prod) — sesión de CC del dueño, regla 14. Repo CachoSatori/satori-app, rama <rama del PR>, SHA <SHA completo>.
Objetivo: correr la batería y la medición P2 de la mig <NNN> en STAGING en transacciones descartadas y pegar el resultado en el PR.
Ritual: leer el ref en pantalla antes de cada SQL: STAGING = hwiatgicyyqyezqwldia. Si aparece yiczgdti… (PROD): PARAR.
Prerrequisito (solo lectura): select max(version) from supabase_migrations.schema_migrations; → tiene que dar <NNN-1> (sin la
  <NNN>), más los to_regprocedure que pida el PASE. Si no: PARAR y avisar.
Guardrails: nada persistente (todo termina en ROLLBACK o en un raise); no reescribir SQL para esquivar una confirmación del conector; sin datos reales en el PR.
Pasos (Management API, ref de staging fijo):
1. git fetch origin <rama> && git checkout <SHA>
2. python3 scripts/sql/<NNN>_pruebas.py --armar > /tmp/b<NNN>.sql → correrlo. Aceptación: «RESUMEN N/N TODO OK».
3. Mutaciones: para cada nombre de `python3 scripts/sql/<NNN>_pruebas.py --lista`: --armar --mutar <nombre> → correr → tienen que caer (FALLA) los casos que dice la lista. Aceptación: todas muerden.
4. P2: python3 scripts/sql/<NNN>_pruebas.py --medir > /tmp/m<NNN>.sql → correrlo 3 veces (sale como ERROR con un JSON: es a propósito, deshace todo). Pegar antes_ms / despues_ms y la mediana de las 3.
   Metas: las de METAS del script (las mismas de la spec de la migración).
5. Reporte en el PR (≤200 palabras + tabla «paso · resultado · meta»): ref leído, hora CR, RESUMEN, mutaciones, P2, y si algo no cumple, cuál y por cuánto. No mergear ni sacar el borrador.
```

## Pasos del dueño
Ninguno para crear secretos (no hay). Una vez: Issues → **Labels** → **New label** → `correr-bateria` → **Create label** (si no
existe). Después del merge, en cada PR con migración: poner la etiqueta y leer el comentario.

## Qué quedó afuera
P2 en staging (sigue manual, prompt arriba), humo del pase, Postgres 17 (hace falta fijar una imagen por digest; desde esta
sesión no se llega al registro de imágenes), baterías con convención vieja (210 y anteriores: DO suelto o `.sh`).

## Vuelta atrás
Revertir el PR. No toca ninguna base ni deja nada en ningún lado.
