# Pase a PROD de la mig 230 `revision_apagar_fuente` (apagar «Revisión» en la fuente) — SIN FIRMA

Formato de `PASE-224`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Origen: SPEC-flujo-compras-stock (documentos del proyecto, no del repo) PR 9 (costura D; D7 de la spec de bandeja).
Rama `claude/pr9-apagar-revision`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por
chat sobre el SHA de cabeza del PR, Gate verde, batería + mutaciones en staging por la sesión de CC del dueño —regla 14,
§8—, verificador independiente —esquema—).

> ⚠ **DECISIÓN DEL DUEÑO PENDIENTE: D-A4** (spec §5.2): «¿Se deja de crear tareas de Revisión desde Caja?» (a) sí ·
> (b) seguir creando. Recomendada **(a)**. Este pase está armado detrás de (a). Sin esa firma no se mergea.

**Numeración:** 225–228 en PRs abiertos (#457, #459, #462) y la **229** es el ítem 42 (#461, era la 227, se mergea
después de la 228): **230**. La 231 queda reservada para el PR 11 (proveedor único). Branching rechaza una versión menor
que la última aplicada: la 230 entra **después** de la 229; si entrara antes, la que quede atrás se renumera en su PR.

## 1. Qué pasa y qué no

**Pasa:** `public.unif_on_cash_movement()` (trigger `cash_movements_unif`, 042) se reemplaza por el MISMO cuerpo sin la
rama (b) «mercadería → insertar tarea PENDIENTE en `inventory_review_task`». La rama (a) (gasto operativo aprobado →
asiento en `accounting_entries`) queda letra por letra. Resultado: confirmar un pago con foto en Caja (o cualquier pago de
mercadería, por Caja, Bandeja o la cola sin conexión) deja de crear tareas.

**Fuentes que insertan en `inventory_review_task` (búsqueda en el repo, 5-dic):**

| Fuente | Dónde | Qué hace | En este PR |
|---|---|---|---|
| Rama (b) de `unif_on_cash_movement` | `supabase/migrations/042` (trigger `after insert or update` en `cash_movements`) | Inserta la tarea si el movimiento es `mercaderia` y no hay una activa | **Apagada** (230) |
| Cliente (`src/`) | `InvRevision.tsx` | Solo lee y cambia `supplier_id` de una tarea existente | Sin cambios (no inserta) |
| Edge (`supabase/functions/`) | — | Ninguna nombra la tabla | — |
| `complete_/discard_inventory_review`, `delete_movement_cascade` | 043, 044, 053, 069, 206 | Cambian el estado de tareas existentes | Sin cambios |

La guarda de la 230 además recorre **todas** las funciones de la base: si en prod apareciera otra que inserte en la tabla
(algo creado a mano fuera del repo), la 230 se para sin tocar nada. La §3 lo lee antes de la firma.

**No pasa:** no se borra ni se cambia ninguna de las 1 010 tareas (medición PR 0, M8); la tabla, sus policies (owner,
manager, contador) y la pestaña «🧾 Revisión» (en pausa desde el 2-dic) quedan igual; ninguna función escribe
`cash_movements`; sagrados intactos; el pago, la foto enlazada y los montos quedan como los confirmó el cajero.

**Lo que ve el personal:** el «Resultado» del asistente «➕ Agregar» de Caja ya no dice «· crea tarea de Revisión de
inventario» en una mercadería (dice «Caja Proveedores · Pagado»). Nada más cambia en pantalla.

**Efecto lateral conocido:** las mercaderías ya no generan asientos de mercadería en `accounting_entries` (esos los
posteaba `complete_inventory_review` al completar una tarea). No afecta el P&L (se deriva en vivo de `cash_movements`,
«opción A» de la 042) ni la caja.

## 2. Huellas (SHA de la rama: la cabeza del PR al firmar)

| Qué | Valor |
|---|---|
| Cabeza del PR | `<SHA del PR>` |
| md5 del cuerpo vivo esperado (sin espacios; 042) | `aa5c998da6148355c6a5b2db66fe1711` |
| md5 del cuerpo nuevo (230) | `ec591690dede949e3dbbafff1d70c3be` |
| Sagrados | `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` |

## 3. Lecturas previas en PROD (ref `yiczgdti…`; SOLO SELECT; la corre la sesión con turno de prod)

Corridas por la **sesión coordinadora** (solo SELECT, 2026-12-05 ~05:00 -06:00); el agente no tenía permiso de lectura de
prod. Anotadas tal cual las informó la coordinadora.

```sql
-- 3.1 ledger
select max(version) from supabase_migrations.schema_migrations;                      -- esperado: ≥ 229 (la 230 entra después)
-- 3.2 md5 del cuerpo vivo (tiene que ser el de la 042)
select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
 where oid = 'public.unif_on_cash_movement()'::regprocedure;                         -- esperado: aa5c998da6148355c6a5b2db66fe1711
-- 3.3 trigger
select tgname, tgenabled, pg_get_triggerdef(oid) from pg_trigger
 where tgrelid = 'public.cash_movements'::regclass and not tgisinternal order by 1;  -- cash_movements_unif · O · after insert or update
-- 3.4 ¿otra fuente? (tiene que dar SOLO unif_on_cash_movement)
select n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname not in ('pg_catalog', 'information_schema')
   and p.prosrc ~* 'insert\s+into\s+("?public"?\s*\.\s*)?"?inventory_review_task"?';
-- 3.5 tareas por semana (CR) y estado, últimas 8 semanas (solo conteos)
select date_trunc('week', created_at at time zone 'America/Costa_Rica')::date as semana, status, count(*)
  from public.inventory_review_task
 where created_at >= now() - interval '8 weeks' group by 1, 2 order by 1, 2;
-- 3.6 total
select count(*), count(*) filter (where created_at >= '2026-12-02 00:00-06') from public.inventory_review_task;  -- M8: 1 010 · 33
```

| Qué | Valor |
|---|---|
| Ledger | no informado en esta lectura |
| md5 vivo (sin espacios) | **`aa5c998da6148355c6a5b2db66fe1711`** = el de la guarda (042) ✔ |
| Trigger | no informado en esta lectura |
| Funciones vivas que mencionan la tabla | `unif_on_cash_movement`, `complete_inventory_review`, `discard_inventory_review`, `delete_movement_cascade`. **Solo la primera inserta** ✔ (las otras tres cambian el estado de tareas existentes; coincide con el repo) |
| Tareas por estado | **860 PENDIENTE** (última del 5-dic) · **140 DESCARTADA** (última del 3-dic) · **10 COMPLETADA** (última del 13-ago) = 1 010 |
| Tareas por semana | no informado en esta lectura (queda para el humo de §5 una semana después) |
| Asientos `compra_inventario` | **10 en total** (7 en julio, 3 en agosto), ninguno desde entonces |

**Lectura:** la guarda de la 230 pasa en prod y no hay otra fuente. El efecto lateral de §1 (sin tareas no hay asientos
`compra_inventario`) es **nulo en la práctica**: el último se posteó en agosto.

## 4. Pruebas (local, Postgres 16, base `HASTA=229` con las migraciones de `main`; ROLLBACK)

`python3 scripts/sql/230_pruebas.py --psql "<base local>"` → **20/20**. Casos: 00–01 control antes de la 230 (el pago con
foto **sí** crea su tarea; el gasto operativo sí asienta) · 10 pago con foto (pendiente → foto → aprobado) = 0 tareas ·
11 el pago queda como lo confirmó el cajero · 12 foto enlazada · 13 mercadería que entra aprobada = 0 · 14 editar un pago
viejo con tarea descartada = 0 · 15 huella de todas las tareas igual antes y después · 20 asiento operativo una sola vez ·
30–33 trigger intacto (`tgtype` 21: after insert or update, por fila), md5, ninguna función inserta, `security definer` + `search_path` · 40–41 vuelta atrás: md5 de la
042 y el pago con foto vuelve a crear tarea · 42 la guarda frena con otra fuente · 43 la 230 corre sobre la 042
restaurada · 44 la 230 dos veces se para · 45 la guarda frena con el trigger apagado · 46 la vuelta atrás frena si la función no es la de la 230.

Mutaciones (`--mutar todas`): `rama_b_vuelve` (la fuente vuelve) → caen 10, 13, 14, 15, 31, 32 · `sin_rama_a` → 20, 31 ·
`guarda_sin_otras` → 42 · `guarda_sin_md5` → 44 · `trigger_evento` (la 230 deja el trigger solo en insert) → 30 · `guarda_sin_trigger` → 45 · `rollback_sin_guarda` → 46. **7/7 muerden.**

Prueba estática del gate (`supabase/revisionApagada230.test.ts`): la última definición de `unif_on_cash_movement` no
inserta y mantiene el asiento; ninguna migración ≥ 230 inserta; ni el cliente ni una Edge insertan; el «Resultado» no
anuncia la tarea. Mutación: devolver la rama (b) a la 230 → caen 2; devolver el texto del «Resultado» → cae 1.

P2 (medición con volumen): no aplica (no hay consulta ni RPC nueva; el trigger hace menos trabajo que antes).

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta)

```sql
select (select max(version) from supabase_migrations.schema_migrations) as ledger,
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.unif_on_cash_movement()'::regprocedure) as md5_unif,
       (select count(*) from public.inventory_review_task) as tareas,
       (select md5(string_agg(t::text, '|' order by t.id)) from public.inventory_review_task t) as huella_tareas,
       (select count(*) from pg_trigger where tgrelid = 'public.cash_movements'::regclass and tgname = 'cash_movements_unif') as trigger_unif;
```
Esperado después = antes salvo `ledger` (230) y `md5_unif` (`ec591690…`). `tareas` y `huella_tareas` iguales (si alguien
completó o descartó una tarea entre las dos lecturas, la huella cambia: se anota quién). **Una semana después:** 3.5 da 0
tareas nuevas en la semana del merge en adelante.

## 6. Criterios de parada
- 3.2 no da `aa5c998d…` o 3.4 da otra función: se para (la guarda también lo haría) y se rehace el paquete.
- Branching falla: no se repara a mano; se avisa.
- Después del merge aparece una tarea nueva (3.5): se para y se busca la fuente.

## 7. Vuelta atrás
`scripts/sql/230_rollback.sql` (guarda md5 de la 230 → restaura el cuerpo de la 042 exacto; probado en el caso 40–41).
Con la 230 ya en el ledger de prod, el `.sql` **se queda** (regla 10): la vuelta atrás va como migración nueva con ese
mismo contenido. Las tareas que no nacieron mientras la 230 estuvo aplicada no se recrean solas.

## 8. Prompt para la sesión de CC del dueño (staging; Management API, ref fijo)
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/pr9-apagar-revision, cabeza <SHA del PR>.
Objetivo: batería (20 casos) y 7 mutaciones de la mig 230 en STAGING, sin dejar nada: cada corrida termina en un ERROR a
propósito con el resultado en JSON (la transacción nunca llega a commit). De a UNA llamada por vez.
0. Leé el ref en pantalla. Solo lectura:
   select max(version) from supabase_migrations.schema_migrations;                          → 224 o más (sin la 230)
   select md5(regexp_replace(prosrc,'\s','','g')) from pg_proc where oid='public.unif_on_cash_movement()'::regprocedure;  → aa5c998da6148355c6a5b2db66fe1711
   select count(*) from public.inventory_review_task;                                       → anotá el número (N0)
1. En el clon de la rama, con SUPABASE_ACCESS_TOKEN de la sesión (no lo muestres):
   python3 scripts/sql/230_pruebas.py --staging                 → {"pasa": true, "casos": 20, "fallan": []}
   python3 scripts/sql/230_pruebas.py --staging --mutar todas   → 7 líneas «MUERDE», ninguna «NO MUERDE»
2. Repetí el 0 (md5 igual, tareas = N0) y:
   select count(*) from auth.users where id::text like '00000000-0000-4000-8230-%';         → 0
Guardrails: no apliques la 230 en staging ni toques prod. Si algo pide confirmar un drop/delete/truncate, NO reescribas el SQL
para esquivarlo (regla 14): pará y avisá. Si fallan casos, no reintentes: traé la salida tal cual.
Entrega: las salidas, hora CR y SHA.
```

## 9. Decisiones abiertas
- **D-A4** (firma): (a) dejar de crear tareas · (b) seguir creando. Recomendada (a).
- **D-230-1** (pantalla «🧾 Revisión», sin firma de esquema): (a) **dejarla como está, en pausa** detrás de «Ver pantallas
  en pausa» (solo owner; puede completar o descartar lo pendiente) · (b) solo lectura (sacar «Completar», «Descartar»,
  «Guardar» y «Adjuntar») · (c) borrarla con el PR 20. Recomendada **(a)** ahora y **(c)** con el PR 20: ya no la ve
  nadie que no la prenda, y (b) es código nuevo en una pantalla que se va.

## 10. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-05 | Agente constructor | PR en borrador; batería local 18/18, mutaciones 4/4; §3 y §8 pendientes |
| 2026-12-05 ~05:00 | Sesión coordinadora | §3 en prod (solo SELECT): md5 vivo = guarda, una sola fuente, 860/140/10 tareas, 10 asientos `compra_inventario` (último en agosto) |
| 2026-12-05 | Agente constructor | Menores del verificador: `tgtype` en el caso 30, casos 45 y 46, mutaciones 7/7 (batería 20/20) |
