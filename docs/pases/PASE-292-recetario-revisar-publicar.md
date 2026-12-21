# PASE-292 · Recetario PR 3: esquema de «revisar y publicar»

**Firma del dueño requerida** (esquema y permisos; cambia lo que lee la tablet). Rama `claude/recetario-esquema-publicar`,
PR #600. Spec: `docs/specs/SPEC-recetario-consumo-por-producto.md` §5 PR 3; decisiones del dueño del 20-dic D-RC-1 (a),
D-RC-2 (a), D-RC-3 (a), D-RC-4 (a).
**Firma: PENDIENTE** (sobre el SHA final, el que resulte de traer `main` después del merge de la 291; regla 15).

## Qué hace y qué no
- Tablas nuevas (RLS prendida, sin políticas ni grants; solo por funciones; ninguna columna de plata):
  `inv_receta_propuestas` (revisión del jefe), `inv_receta_retiros` («esta versión no vale»: deshacer · corrige un error) e
  `inv_receta_lotes` (lote deshacible).
- `_recetario_vigente(receta, local, día)`: la única definición de qué versión vale un día (primera hacia atrás, retiros).
- Tablet o sesión (solo jefe vigente del área): `recetario_jefe_fichas`, `recetario_jefe_guardar`, `recetario_jefe_enviar`.
  Sin costos, precios ni proveedores; ingredientes y preparaciones solo de su área.
- Gerencia: `recetario_propuestas` (owner, contador, manager de su local), `recetario_propuestas_publicar` y
  `recetario_propuesta_devolver` (owner y contador), `inv_receta_lote_deshacer`.
- D-RC-2: reemplaza con guarda md5 `_recetario_puede_escribir`, `recetario_insumo_guardar` y `recetario_receta_guardar`
  (246): el contador escribe, publica y crea como el owner; por eso también prende/apaga recetas por local
  (`recetario_local_activar`) y sube/borra fotos (nunca la de una versión publicada).
- **No** escribe `cash_movements` (I5), cierres, `inv_movimientos` ni `inv_stock`. No toca sagrados. Sin `pg_net`. Sin
  pantallas (las traen los PR 4 y 5). Con las fichas sin publicar en prod, nada cambia para el personal.

## Responsables
- Ejecución: el merge (Branching) desde la sesión coordinadora del día.
- Control: otra persona o sesión que corre «Antes» y «Después».

## Prerrequisitos y orden de merge
- Vía: **merge → Branching** (no a mano; candado del 18-dic).
- Orden: **287 (#588) → 288 (#594) → 289 (#596) → 290 (#595) → 291 (#601) → 292 (#600)**. Por R16 la 292 no entra antes
  que la 291 (Branching rechaza una versión menor que la última aplicada). Cada uno con `update-branch` y firma sobre su SHA
  final.
- Prod en **291** justo antes del merge de la 292. Gate verde sobre el SHA firmado.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → `291`; ninguna fila `292`.
2. Las tres de la 246 que cambia la guarda (la migración se para si no coinciden):
   ```sql
   select p.oid::regprocedure, md5(p.prosrc), p.prosecdef from pg_proc p
    where p.oid in ('public._recetario_puede_escribir(text)'::regprocedure,
                    'public.recetario_insumo_guardar(uuid,text,text,text[],boolean)'::regprocedure,
                    'public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)'::regprocedure);
   ```
   Esperado: `02ac71bf2a3d85e60cc568bc6d50d0d7`, `fa0cee06e7d5188b37d5aa566d96440d`, `ea93ebe426dc361cbb0d454d6705f086`;
   las tres `prosecdef = true`.
3. Que no exista nada de la 292: `to_regclass('public.inv_receta_propuestas')`, `…retiros`, `…lotes` nulos;
   `to_regprocedure('public._recetario_vigente(uuid,text,date)')` nulo.
4. Humo: `select count(*) from inv_receta_versiones where estado = 'publicada'`, `… inv_recetas`, `… inv_receta_importacion`.
   Después tienen que ser iguales (la 292 no escribe fichas al aplicarse).

## Después (solo lectura en PROD)
1. Ledger: exactamente 1 fila `292` con su `name` (`recetario_revisar_publicar`).
2. md5 de las tres de la 246 = los del archivo de la 292 (staging, 21-dic tras la ronda 4: el md5 conjunto de las 21 funciones de la 292 es
   `7509b212d9fa34f625bbad7a55d35063`, con `md5(string_agg(proname||':'||md5(prosrc), ',' order by proname))`).
3. anon ejecuta solo las tres de la tablet:
   ```sql
   select p.proname, has_function_privilege('anon', p.oid, 'execute') from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('_recetario_vigente', '_recetario_jefe', '_recetario_fuente', 'recetario_jefe_fichas', 'recetario_jefe_guardar',
                        'recetario_jefe_enviar', 'recetario_propuestas', 'recetario_propuestas_publicar',
                        'recetario_propuesta_devolver', 'inv_receta_lote_deshacer');
   ```
   Esperado: `true` solo en `recetario_jefe_fichas`, `recetario_jefe_guardar`, `recetario_jefe_enviar`.
4. Sin credencial dan 42501 (en `begin read only … rollback`, como anon):
   `set local role anon; select public.recetario_jefe_fichas(null, 'cocina', null, 'santa-teresa');` → `42501`;
   y con una credencial inventada de 40 caracteres → `42501` («este aparato no está habilitado»).
5. Tablas: `has_table_privilege('anon'|'authenticated', 'public.inv_receta_propuestas', 'select')` = false (ídem las otras
   dos); `relrowsecurity` true en las tres.
6. Humo de «Antes» 4: mismos conteos.

## Pruebas
- `python3 scripts/sql/292_pruebas.py > /tmp/292.sql` (o `--ya-aplicada` en una base que ya la tiene): Postgres 16 local y
  staging → **292-OK: 38 de 38 · 18 mutaciones muerden · rollback ok** (transacción descartada).
- Batería de la 246 (`--ya-aplicada`, sin rollback): 27 de 27 casos funcionales; el caso 23 (rollback de la 246) no corre en
  una base con la 248 (preexistente). El caso 14 queda condicionado a la 292 (D-RC-2).
- P2 (staging, 157 recetas reales): fichas del jefe de Cocina 126–135 ms; publicar 100 en un lote 592–609 ms. Meta < 3000 ms.

## Pruebas en staging
- 20-dic: 292 aplicada en staging (el `.sql` tal cual + fila `292`); ronda 2: deshecha con `292_rollback.sql` y re-aplicada
  con el archivo nuevo. Ronda 4 (G-037): otra vez deshecha y re-aplicada con el archivo nuevo. Cuerpos vivos = archivo (md5
  conjunto de arriba). Staging quedó sin datos de prueba.
- **Ronda 4 (auditoría G-037, hallazgo #438):** `inv_receta_lote_deshacer` exige rol de gerencia (owner, contador o manager) y
  cuenta activa ANTES de mirar el lote (sin eso, 42501 aunque el lote no exista); el autor solo deshace si sigue en gerencia,
  activo y con ese local. Casos nuevos F05 (autor degradado a salonero, autor inactivo, lote inexistente con rol inválido →
  42501) y A06 (credencial de aparato con más de 35 días sin uso → 42501); mutación m14 (chequeo viejo) cae.

## Criterios de parada
- La guarda se para (ledger, md5 de la 246 o algo de la 292 que ya existe), el ledger no queda con 1 fila `292`, anon
  ejecuta otra función que las tres de la tablet, o cambian los conteos del humo → parar y avisar.

## Vuelta atrás
`scripts/sql/292_rollback.sql`: saca las funciones nuevas, vuelve las tres de la 246 a su cuerpo de la 246 (el contador deja
de escribir y publicar) y saca las tres tablas solo si están vacías (con revisiones de los jefes se quedan, regla de la 229).
Las versiones publicadas por la 292 quedan en la 246. Con la 292 en el ledger de prod, va como migración nueva (regla 10).

## Pendientes (no bloquean el pase)
- **Pasos y cuidados en texto libre hacia la tablet:** `pasos` y `pcc` viajan tal como los dejó el importador. Si una ficha
  de Drive trae un costo o un proveedor escrito ahí, llegaría a la tablet. Arreglarlo en el PR 4 (filtro) o en el importador.
- **Decisión abierta «No se hace más»:** hoy la 292 no la publica; se resuelve devolviendo o descartando, y desactivar la
  receta sigue siendo del owner por la 246. Falta que el dueño decida si al aceptarla la receta se desactiva sola (PR 5).
- RC-11 también vale para gerencia («Corregir yo» del PR 5): a confirmar en ese PR.

## Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| 2026-12-20 | agente | 292 aplicada en STAGING + fila del ledger; batería 35/35 | OK (staging 292) |
| 2026-12-20 | agente | Ronda 2: 292 deshecha y re-aplicada en STAGING con el archivo nuevo; batería 36/36 | OK |
| 2026-12-21 | agente | Ronda 4 (G-037): 292 deshecha y re-aplicada en STAGING; md5 conjunto `7509b212…`; batería 38/38, 18 mutaciones | OK |
| | dueño | Firma sobre el SHA `________` | PENDIENTE |
