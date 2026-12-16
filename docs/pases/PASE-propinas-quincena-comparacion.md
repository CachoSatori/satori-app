# PASE — Correo quincenal de propinas comparado con la misma quincena del mes anterior (Edge `monthly-report`)

> **🖊️ Firma pendiente del dueño sobre el SHA exacto.** Toca prod en un solo lugar, **por merge → Branching**
> (regla 2): el código de la Edge `monthly-report`. Sin migración, sin cron, sin secretos, sin `verify_jwt`. Nada a mano.
> Decisión del dueño por el chat, 15-dic-2026: el correo quincenal de propinas también se compara con la misma
> quincena del mes anterior.

## 1. Qué pasa y qué no
**Pasa (solo en el correo quincenal de propinas, jobid 4):**
- «pozo repartido» con su variación % contra el pozo de la misma quincena del mes anterior.
- «promedio por día, N días con registro» (pozo ÷ días con al menos un turno cerrado), con su variación y los días
  del comparado («vs. ₡… por día en M días»); debajo, «N días sin registro: …» si faltan días del rango (igual que ventas).
- La bajada suma «Por día con registro, ₡…, ±x % vs. …». El promedio por turno queda en la bajada (la fila de cifras
  admite 4).
- «Por sector» suma la columna «variación» (total del sector vs el mismo sector del comparado).
- (16-dic, menores del verificador; PR de `claude/menores-firma`) un sector del comparado que en esta quincena no tuvo
  turnos sale al final como fila «sin turnos» con «antes ₡…» (antes desaparecía); los correos de enero dicen el año del
  mes comparado («diciembre de 2026»), en ventas y en propinas, mensual y quincenas.
- Comparado sin turnos o con pozo 0: «sin datos», nunca un % infinito. Sector que no estaba en el comparado: «sin datos».
- `index.ts` lee la misma quincena del mes anterior con la MISMA función (`calcPropinas` → `resumenPropinas` de
  `propinas.ts`). La lógica se movió tal cual de `index.ts` a `propinas.ts` (pura, para poder probarla).

**No pasa:** el pozo (`pool.ts`, sin cambios; sigue a `tipCalculations.ts`), los sagrados, el correo mensual (jobid 3:
vista previa del repo igual byte a byte; no lee el mes anterior), el correo de ventas, la tabla «Lo que se llevó cada
uno» (no se compara nada por persona), cron, migraciones, secretos, `verify_jwt`, permisos.

**Lecturas de más:** en la quincena, 4 lecturas más (tip_sessions ×2, tip_entries, employees) del rango comparado,
solo si la quincena tiene turnos. ~29 sesiones / ~120 entries por quincena en prod: el cálculo tarda ~1 ms.

## 2. SHA y huellas
| Qué | Valor |
|---|---|
| Rama / PR | `claude/propinas-quincena-comparacion` — SHA de la cabeza del PR (anotar al firmar) |
| Edge en prod hoy (leído 15-dic 22:55 CR, solo lectura) | `monthly-report` v69, `verify_jwt` true, `ezbr` `63d85f73…` |
| Sagrados | hashes de ESTADO sin cambios (ver el PR) |

## 3. Responsables
Ejecuta: la sesión coordinadora del día (merge; Branching despliega la Edge). Control: otra sesión, con el §5. Firma: el
dueño, por el chat.

## 4. Prerrequisitos y orden
1. **Merge fuera de 01:30–02:30 CR de los días 1 y 16** (jobid 3 y 4 a las 02:00 CR). Si entra antes de las 01:30 del
   16-dic, el correo de la 1.ª quincena de diciembre (1–15) ya sale con la comparación contra la 1.ª de noviembre.
   Ventana de merge: regla 3.
2. Humo «antes» (§5) tomado ANTES del merge.

## 5. Lecturas en prod (solo lectura) — antes y después
Edge: `list_edge_functions` → `monthly-report` versión, `verify_jwt` true y contenido de `propinas.ts` y `plantilla.ts`
igual a `main` (por contenido, no por `ezbr`, lecciones a y k).
**Después = antes salvo:** `monthly-report` con versión nueva y el código de `main`; las demás funciones sin cambio de
contenido.

## 6. Pruebas (hechas, sin pg_net ni disparar la Edge)
- `propinas.test.ts`: pozo del período === Σ `calcHistory(...).totalPool` (sagrado), al peso, del período y del
  comparado (covered_role cruzado, USD, barra electrónica); qué sesiones caen en Q1, Q2, cambio de año y febrero (28 y 29).
- `plantilla.test.ts`: variación del pozo y del promedio por día, días de cada lado, «N días sin registro», variación por
  sector, «sin datos» sin %, el mensual idéntico, la tabla por persona igual; vista previa nueva
  `docs/reportes/previews/monthly-report-propinas-quincena.html` (datos ficticios).
- Dato real (P2, solo lectura de prod, sin guardar nada en el repo): con las filas de prod del 1-nov al 15-dic,
  `resumenPropinas` da lo mismo que el código anterior (`toEqual`, por quincena y en total) y el pozo de la Q1 de
  diciembre y de la Q1 de noviembre es igual a Σ `calcHistory.totalPool` (29 sesiones y 15 días con registro de cada lado).
- **NO PROBADO:** la Edge nueva en un runtime real (solo entra por merge). Queda para el §7.

## 7. Humo después del merge (solo lectura, sin disparar correos)
1. Lecturas del §5.
2. `dry_run` con el JWT del dueño: `{"periodo":"quincena","tipo":"propinas","dry_run":true}` → 200 con
   `enviados: ["propinas"]` (no manda correo). `{"tipo":"propinas","dry_run":true}` → mensual de siempre.
3. Primera corrida real: el correo de propinas del 16-dic (o del 1-ene) en la bandeja del negocio con la variación y
   «promedio por día»; `cron.job_run_details` del jobid 4 en `succeeded`.

## 8. Criterios de parada
- `monthly-report` no tiene el código de `main`, o `verify_jwt` cambió, o el `dry_run` da 500 → vuelta atrás (§9).

## 9. Vuelta atrás (escrita antes)
- Un PR nuevo con firma que vuelve `supabase/functions/monthly-report/` a la fuente del `main` anterior a este merge
  (revert del merge). Sin migración: no hay nada en el ledger. Entra por merge → Branching.
- Si hace falta cortar antes: apagar el jobid 4 (`cron.alter_job(4, active := false)`, con firma); el mensual sigue.

## 10. Firma y bitácora
| Cuándo (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-15 | agente | PR en borrador, pruebas y lecturas de prod del §2 y §6 (solo lectura) |
| _pendiente_ | dueño | Firma sobre el SHA `________` |
