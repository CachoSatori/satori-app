---
name: satori-estandar-pr
description: Usala al arrancar cualquier cambio en satori-app que vaya a terminar en un PR (código o docs) — rama, sagrados, gate, pruebas que muerden, hora CR, «usted», guía SOP, repo público y reporte.
---

# Estándar de PR — Satori App

Fuente única de rama, gate, pruebas, privacidad y reporte; las otras skills apuntan acá. Si esta skill y `ESTADO.md` no coinciden, gana `ESTADO.md`.

## 0. Antes de tocar nada
- [ ] Leer `CLAUDE.md`, ⚡ARRANQUE y 🛑 Reglas de `ESTADO.md`. Migraciones o Edge: además [docs/ESTADO-migraciones-edge.md](../../../docs/ESTADO-migraciones-edge.md).
- [ ] Del índice [docs/REGLAS-POR-INCIDENTE.md](../../../docs/REGLAS-POR-INCIDENTE.md), las filas cuyo disparador coincide con lo que vas a tocar (el relato, en el histórico, solo si hace falta).
- [ ] Plata, esquema, permisos o prod: frenar y pedir la firma del dueño (`satori-migraciones-y-prod`). Sin firma, solo lectura y staging.

## 1. Rama
- [ ] `git fetch origin && git switch -c claude/<tema> origin/main`. Un tema por rama; nunca sobre `main` ni `staging`. Traer `main` con `git merge origin/main`.
- [ ] **Una sesión, un worktree.** Si puede haber otra sesión o agente en paralelo, cada uno trabaja en su propio worktree o clon (`git worktree add ../<tema> -b claude/<tema> origin/main`, o un directorio propio) y su rama `claude/<tema>`. Nunca dos sesiones sobre la misma rama ni el mismo directorio. Solo la sesión coordinadora mergea (`satori-merge-y-deploy`).
- [ ] Force-push solo `--force-with-lease` y en tu rama. Nunca en `main`, `staging`, ramas de Edge ni la del agente del PoS.

## 2. Sagrados (regla 8; hashes en ESTADO)
`cashUtils.ts`, `tipCalculations.ts`, `cierrePozo.ts`, `posFiscal.ts`; sin acuerdo explícito tampoco se reimplementa la lógica de cierres (`pozo.ts`, `cierrePozo.ts`, cierre del día de la 071) ni cobro, vuelto o conversión.
- [ ] Al final: `git hash-object <archivo>` = la tabla de ESTADO. Va en el PR.

## 3. Gate
Mientras trabajás, lo barato: `npx tsc -b`, `npx eslint <lo tocado>`, `npx vitest run <lo tocado>`. El gate entero lo corre el hook de Stop (`scripts/hooks/gate-stop.mjs`) al cerrar con cambios sin pushear, y el CI en cada push; a mano (`bash scripts/ci/gate.sh`, sin pipes que tapen la salida) solo para depurar una falla o donde no corren los hooks. Revisor y merge no lo repiten: leen el check «Gate» de ESE SHA.
La última línea es el veredicto: `GATE: PASS sha=<8> tests=<n> lint=<n>/<tope> build=ok` o `GATE: FAIL paso=<nombre> sha=<8>`. Si el lint baja, bajá el tope de `scripts/ci/lint-linea-base.json` en el mismo PR.
- [ ] Si tocás `club-web/`: `cd club-web && npm ci && VITE_CLUB_URL=https://club.ejemplo.test npm run build` (sin la variable el build de producción falla a propósito).
- [ ] Un test que falla a veces no se reintenta ni se tapa con `sleep`: causa o reporte (R11).

## 4. Pruebas que muerden
- [ ] Lógica crítica (plata, caja, propinas, permisos, fechas, migraciones) lleva prueba nueva o ajustada.
- [ ] **Mutación:** romper el arreglo a propósito y ver que la prueba cae; deshacer y ver verde. En SQL, dentro de la transacción descartada (`scripts/sql/mutar_bateria.py`). En el PR: «mutación X → caen N».
- [ ] Lo que no se pudo probar se dice (NO PROBADO), no da verde. Permisos: usuario real del rol o su JWT en `begin read only` … `rollback` (regla 4).

## 5. Fechas y textos
- [ ] «Hoy» es Costa Rica: `todayCR()` / `dateCR()` de `src/shared/utils`; nunca `new Date().toISOString().slice(0, 10)`. Las pruebas de fecha fijan el reloj de noche en CR (23:30 CR = 05:30 UTC del día siguiente).
- [ ] Texto para **clientes** (club-web, portal, Wallet) en «usted» (`club-web/src/usted.test.ts`, `src/shared/wallet/usted.test.ts`); única excepción, el aviso versionado `alta_aviso`.
- [ ] Si cambia algo que ve el personal, el PR dice en concreto qué va a ver el encargado.

## 6. Guía SOP, esquema y estado
- [ ] Cambio de pantallas, botones, roles o reglas: guía de `docs/sop-app/` en el mismo PR con `verificado_en_commit`, o el PR dice por qué no.
- [ ] Migración: número de tu bloque, en `supabase/migraciones-reservadas.json`, con `scripts/sql/NNN_rollback.sql` y pruebas (`satori-migraciones-y-prod`). Nada bajo `supabase/functions/` en un PR a `main` (regla 2). Nunca revertir un `.sql` del ledger (regla 10).
- [ ] Si el PR cambia una decisión vigente, la cola o una reserva de migración, lo anota en ⚡ARRANQUE. Lo que sale de git o de una consulta (`main`, qué entró, ledger) no se anota.

## 7. Repo público
Reglas y las dos excepciones del correo: `CLAUDE.md`. Revisá el diff antes de cada commit: `git diff origin/main | grep -nEi '@|\+?506|[0-9]{9}|key|secret|token'` y leé cada coincidencia. `src/privacidadRepo.test.ts` recorre todo el repo, `.claude/` y `docs/` incluidos (lo controla su prueba de cobertura); a mano quedan el cuerpo del PR y los mensajes de commit.

## 8. PR
- [ ] Commit con el trailer de la sesión y `Verificado:` = `gate` (la línea `GATE:` tal cual) · `gate+staging` · `gate+verificador` (solo si otro agente que no vio el trabajo lo revisó sobre ese SHA) · `ninguno (motivo)`. Push: `git -c push.negotiate=true push -u origin claude/<tema>`.
- [ ] PR por REST (GraphQL no anda), en borrador si hay que esperar OK (`-F draft=true`). Todo código pide OK (lo hace cumplir la guardia): sin prefijo general. Si toca plata, esquema o prod, el título empieza «🖊️ firma —».
- [ ] **Base de profundidad** (sección del cuerpo en todo PR de código; falta en plata o esquema = Importante, C26):
  1. **Causa raíz, no síntoma:** ¿qué otros caminos tienen el mismo problema?
  2. **Dato real:** con qué volumen o casos de prod se prueba (P2).
  3. **Qué lo demuestra:** la prueba o mutación que falla si se rompe.
  4. **Qué más toca:** pantallas, funciones, reglas y guías vecinas.
  En un PR menor (texto, prueba, estilo) alcanza una línea. El bloque A y los ejemplos, para specs: [docs/BASE-PROFUNDIDAD.md](../../../docs/BASE-PROFUNDIDAD.md).
- [ ] Cuerpo: qué y por qué · gate con números · hashes de sagrados · mutaciones · guía SOP · riesgos · vuelta atrás · qué quedó afuera.
- [ ] No mergear desde acá: `satori-merge-y-deploy`.
- [ ] Reporte: ≤ ~200 palabras + una tabla (archivo · qué cambió · prueba); detalle al PR.
- [ ] El reporte y el cuerpo del PR llevan siempre, aunque sea «ninguna»/«nada»:
  - **Decisiones propias:** lo que el agente decidió sin que lo dijera la spec o el pedido (valores por defecto, qué dejó afuera, qué requisito reinterpretó cuando dos chocaban).
  - **Qué NO se verificó:** qué prueba cada check verde y qué no cubre (pantallas sin recorrer, roles sin probar, staging o prod sin correr, casos sin prueba). Un verde no se presenta como «probado» más allá de lo que prueba.

## 9. Rondas
- El autor pone en el cuerpo el SHA y la línea `GATE:` (del hook o del check del CI). El verificador (otro agente) recibe hallazgos y gate de ESE SHA y no los rehace; en plata, esquema y seguridad recalcula con su SQL de solo lectura.
- **P1 (fuente única): tope de 3 rondas por PR** (obligatorio desde el 1-dic). Desde la 2.ª, solo el diff entre la cabeza anterior y la actual (`git diff <ant>..<act>`), salvo que toque algo ya aprobado. Sin «Listo» en la 3.ª no hay 4.ª: se para y se trae al coordinador la causa y lo descartado (y al dueño si es plata o esquema). Test inestable: ni reintento ni `sleep` (R11).
- Cada error que llega a prod, al revisor o al gate suma una fila (una línea) al índice `docs/REGLAS-POR-INCIDENTE.md` y su relato al histórico, en el mismo PR que lo arregla.

## 10. Poda de ESTADO y PROMPT-CONTINUACION
Al pasar los 15 KB (`wc -c`), la sesión de cierre mueve lo viejo **tal cual** a `docs/historico/` (con puntero y lista de secciones en el PR). ESTADO conserva solo lo que no sale del código ni de git (la numeración vive solo en `supabase/migraciones-reservadas.json`). El tope lo hace cumplir `scripts/ci/tope-docs.test.ts`. Links rotos, se corrigen en el mismo PR.
