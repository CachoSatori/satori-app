# PASE-268 — Reporte quincenal a quincenas reales (Edge `monthly-report` + cron jobid 4, mig 268)

> **🖊️ Firma pendiente del dueño sobre el SHA exacto.** Toca prod en dos lugares, los dos **por merge → Branching**
> (regla 1 y regla 2): la Edge `monthly-report` (código nuevo de `periodo.ts`, `plantilla.ts`, `index.ts`) y el horario
> del jobid 4 de pg_cron (mig 268). Nada a mano. Si algo no coincide, **se para y se avisa**.
> Decisión del dueño por el chat, 15-dic-2026 (reemplaza la del 16-nov de «1 al 14»).

## 1. Qué pasa y qué no
**Pasa:**
- Correos quincenales de ventas y propinas = quincenas reales, en hora CR: **Q1 del 1 al 15** y **Q2 del 16 al último día**
  (28, 29, 30 o 31). Cada una vs la misma quincena del mes anterior. En ventas la variación va por **promedio por día**
  (venta ÷ días con registro, de los dos lados) porque la Q2 tiene de 13 a 16 días; el total va sin %, con el total y los
  días del comparado en gris. Títulos y asuntos: «Reporte 1.ª quincena (1–15) de diciembre de 2026», «Reporte 2.ª
  quincena (16–31) de diciembre de 2026». Los tramos «Semana a semana» de una quincena se rotulan por días («Días 16–21»).
- Body de la Edge: `periodo: "quincena"` + `quincena?: "q1"|"q2"` + `month?`. Sin `quincena` ni `month`: la última
  quincena completa en CR (el 16 → Q1 del mes en curso; el 1 → Q2 del anterior). Quincena sin terminar → 400.
- Mig 268: jobid 4 `satori-quincenal-report` de `0 8 15 * *` a **`0 8 1,16 * *`** (02:00 CR de los días 1 y 16) con
  `cron.alter_job`; el comando (Bearer del Vault por nombre, body `{"periodo":"quincena"}`) **no cambia** y la migración no
  lo repite.
- App: la franja de Admin dice «día 1 (mes anterior y 2.ª quincena, 16–fin) · día 16 (1.ª quincena, 1–15)».

**No pasa:** el mensual (jobid 3) ni su correo (vista previa del repo igual, byte a byte), el jobid 10
(`ventas-dia-contador`, ya usa 1–15 / 16–fin), el 8, secretos, `verify_jwt`, tablas, funciones, permisos, sagrados.

## 2. SHA y huellas
| Qué | Valor |
|---|---|
| Rama / PR | `claude/quincenas-reales` — SHA de la cabeza del PR (anotar al firmar) |
| Edge en prod hoy (leído 15-dic, solo lectura) | `monthly-report` v67, `verify_jwt` true, `ezbr` `d82e8b72…` |
| Job 4 en prod hoy (leído 15-dic) | jobid 4, `0 8 15 * *`, activo, `postgres`, md5 comando `122fa7131bc0c51dacf00c18dca8dedf` |
| Jobs que NO cambian | 3 `satori-monthly-report` `0 8 1 * *` md5 `95d77b5e…` · 10 `satori-ventas-dia-contador` `0 13 1,16 * *` md5 `bd40913a…` |
| Ledger prod | 267 (leído 15-dic) → 268 después del merge |

## 3. Responsables
Ejecuta: la sesión coordinadora del día (merge; Branching aplica la 268 y despliega la Edge). Control: otra sesión o
persona, con las lecturas del §5. Firma: el dueño, por el chat.

## 4. Prerrequisitos y orden
1. Ninguna migración > 267 entra antes por otro PR (R16); si entra, renumerar la 268.
2. **Merge fuera de 01:30–02:30 CR de los días 1, 15 y 16** (cron 3 y 4 a las 02:00 CR): Edge y cron se aplican juntos,
   pero no se quiere una corrida a mitad del despliegue. Ventana de merge: regla 3.
3. Humo «antes» (§5) tomado ANTES del merge (lección l).

## 5. Lecturas en prod (solo lectura) — antes y después
```sql
select jobid, jobname, schedule, active, md5(command) from cron.job where jobid in (3, 4, 10) order by jobid;
select max(version) from supabase_migrations.schema_migrations;
select version, name from supabase_migrations.schema_migrations where version = '268';
```
Edge: `list_edge_functions` → `monthly-report` versión, `verify_jwt` true y contenido de `periodo.ts` igual a `main`
(por contenido, no por `ezbr`, lecciones a y k).
**Después = antes salvo:** jobid 4 con `0 8 1,16 * *` (mismo jobid, mismo md5, activo); ledger 268 con 1 fila y su
`name`; `monthly-report` con versión nueva y el código de `main`.

## 6. Prueba en staging (hecha, sin pg_net)
- Pruebas unitarias (`periodo.test.ts`, `plantilla.test.ts`, `fechas.test.ts`): feb 2026 (28) y feb 2028 (29), meses de 30
  y 31, cambio de año (Q2 de diciembre vs Q2 de noviembre), borde CR 23:59 del 15 / 00:00 del 16 y del 31 / 1, promedio
  por día, re-intento tardío, validación de `quincena`.
- Mig 268 en Postgres local con shim de pg_cron (`scripts/sql/268_pruebas.sh`, 17 casos, 7 mutaciones caen; el rollback
  no toca el ledger, caso 14) y en
  **staging `hwiatgic…` dentro de una transacción descartada** con pg_cron real: se creó el job con el comando exacto de
  prod (md5 igual a `122fa713…`), se corrió el cuerpo de la 268 y quedó jobid igual, `0 8 1,16 * *`, activo, md5 igual;
  la transacción terminó en error forzado (nada commiteado; después, 0 jobs con ese nombre en staging). Staging no tiene
  el job 4: aplicada tal cual, la 268 es un no-op con NOTICE.
- **NO PROBADO:** la Edge nueva corriendo en un runtime real (el `dry_run` necesita desplegarla y las Edge solo entran
  por merge, nunca a mano). Queda para el humo del §7.

## 7. Humo después del merge (solo lectura, sin disparar correos)
1. Lecturas del §5.
2. `dry_run` con el JWT del dueño (botón no: va por `curl` o desde la consola de la app como owner):
   `{"periodo":"quincena","dry_run":true}` → `quincena: "q2"`, `desde` = día 16 del mes anterior, `hasta` = su último día
   (antes del 16) o `q1` 1–15 (desde el 16). `{"periodo":"quincena","quincena":"q1","month":"2026-11","dry_run":true}` →
   `2026-11-01`…`2026-11-15`. `{"dry_run":true}` → mensual de siempre.
3. Primera corrida real: `cron.job_run_details` del jobid 4 del 16-dic (o el 1-ene) en `succeeded`, y los correos en la
   bandeja del negocio con el asunto nuevo (R02: que exista la fila no prueba que corra).

## 8. Criterios de parada
- La 268 levanta «268 PARAR …» (job 4 distinto al leído) → Branching falla: no se toca nada a mano; se lee el job, se
  avisa y se corrige con el estado real (si la 268 no quedó en el ledger, se cambia el `.sql` en un PR nuevo; si quedó,
  migración nueva).
- Después del merge el jobid 4 no quedó en `0 8 1,16 * *` con el mismo md5, o `monthly-report` no tiene el código de
  `main`, o `verify_jwt` cambió → vuelta atrás (§9).

## 9. Vuelta atrás (escrita antes)
- **Nunca** se borra la fila 268 del ledger ni se saca el `.sql` de la 268 de `main` (regla 10, R14): si la fila se
  borra y el `.sql` sigue, Branching la re-aplica en el próximo push.
- **Las dos piezas juntas**, en UN PR nuevo con firma, por merge → Branching (con la Edge nueva y el cron viejo, el día
  15 saldría la Q2 del mes anterior repetida):
  1. Migración nueva (número libre del JSON) con el cuerpo de `scripts/sql/268_rollback.sql`: guarda de horario y md5, y
     `cron.alter_job` del jobid 4 a `0 8 15 * *` (mismo comando). La 268 queda en el ledger.
  2. En el mismo PR, `supabase/functions/monthly-report/` vuelve a la fuente anterior (revert de esos archivos); el
     `.sql` de la 268 no se toca.
- Si hace falta cortar antes de que entre ese PR: **apagar** el job 4 (`cron.alter_job(4, active := false)`, con firma)
  y avisar; el mensual (jobid 3) sigue.

## 10. Firma y bitácora
| Cuándo (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-15 | agente | PR en borrador, pruebas y lecturas de prod del §2 (solo lectura) |
| _pendiente_ | dueño | Firma sobre el SHA `________` |
