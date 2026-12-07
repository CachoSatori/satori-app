# Pase a PROD de la mig 236 `club_socio_sumar_rol` (Club: «Sumar como socio») — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (función nueva del Club). No se mergea ni se aplica sin su firma por chat sobre el SHA
de cabeza del PR #475.

Formato de `PASE-233` / `PASE-235`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin
cron; nada bajo `supabase/functions/`). Rama `claude/club-sumar-socio`. Responsables: ejecución = sesión coordinadora del
día · control = el dueño (firma por chat sobre el SHA, Gate verde, verificador independiente de esquema y permisos; dio
«listo» sobre `b43329d8`, el traer `main` no tocó la 236).

**Numeración y orden:** ledger de prod **235** (7-dic) → la 236 entra después. **La 236 mergea ANTES que la 237 (#478)**:
el #478 está apilado sobre esta rama y Branching rechaza una versión menor que la última aplicada (R16). Si la 237 entrara
sola primero, la 236 habría que renumerarla.

## 1. Qué pasa y qué no

**Pasa:** una función nueva, `club_socio_sumar_rol(miembro, verifico_residencia, mayor_edad, location)` (`SECURITY
DEFINER`, `VOLATILE`, `search_path` fijo; EXECUTE solo `authenticated`). Suma el rol `socio` (activo provisional, lo
confirma otro manager u owner) a un miembro activo que ya tiene otro rol activo (referente, concierge o equipo). Owner,
manager de su local y cajero. Deja auditoría `socio_sumar_rol` (y `socio_mayor_edad` por la función que llama).

**No pasa:** no reemplaza ninguna función (R13 no aplica); no toca tablas, políticas ni grants de tabla; no toca los otros
roles, créditos, movimientos, cupones ni `token_portal`; no fusiona fichas duplicadas; no escribe `cash_movements` (I5);
sagrados sin cambios.

**Qué ve el personal:** en el Club (Miembros y Escanear), en la ficha de un anfitrión sin rol de socio, el botón «Sumar como
socio» con las dos casillas obligatorias (guía `docs/sop-app/6.13 Club Satori.md`).

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar (después de traer `main` el 7-dic; el traer `main` chocó solo en «Numeración» de
  `ESTADO.md` y en el registro de migraciones).
- Blob de `supabase/migrations/236_club_socio_sumar_rol.sql`: **`7a71c5b6`** (sin cambios desde `b43329d8`).
- Guardas md5 (`md5(pg_get_functiondef(…))`), leídas en PROD en solo lectura el 7-dic 08:23 CR (ledger 235) e iguales en
  la base local:
  - `club_socio_provisional(uuid,integer)` = `c6d12ebd26b2cedeac823d11bb60cd2d`
  - `club_socio_mayor_edad_registrar(uuid,boolean,text)` = `f1e9adfea49288a739083652f3faa9dc`
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en PROD (7-dic 08:23 CR, `begin read only … rollback`, ref `yiczgdti…`)

| Qué | Valor |
|---|---|
| `max(version)` del ledger | 235 |
| Filas 236 / 237 en el ledger | 0 |
| md5 de las dos guardas | iguales a las de la migración (§2) |
| `club_socio_sumar_rol` existe | no |
| `club_exigir_local`, `club_exigir_local_de` (170/172) | están |
| Filas de auditoría `socio_sumar_rol` | 0 |
| Roles `socio` (cualquier estado) | 18 |
| Solicitudes de socio abiertas | 2 |
| Miembros activos con otro rol y sin rol de socio vigente (candidatos) | 253 |

## 4. Prueba local (Postgres 16, base armada hasta la 235)

`python3 scripts/sql/236_pruebas.py --local "<local>" --semilla-local`: **15/15**. `--mutar todas`: **10/10 muerden**
(residencia, edad, rol, local de la ficha, provisional, otros roles, portal, auditoría, «otro rol», «ya es socio»).
Detalle en el PR.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                 -- antes 235 · después 236
       (select count(*) from supabase_migrations.schema_migrations where version = '236') as fila_236, -- antes 0 · después 1 (con su name)
       to_regprocedure('public.club_socio_sumar_rol(uuid,boolean,boolean,text)') is not null as existe, -- antes false · después true
       (select p.prosecdef and p.provolatile = 'v' and p.proconfig = array['search_path=public, pg_temp']
          from pg_proc p where p.oid = to_regprocedure('public.club_socio_sumar_rol(uuid,boolean,boolean,text)')) as forma, -- después true
       has_function_privilege('anon', 'public.club_socio_sumar_rol(uuid,boolean,boolean,text)', 'execute') as anon_exec, -- después false
       md5(pg_get_functiondef('public.club_socio_provisional(uuid,integer)'::regprocedure)) as g1,       -- antes = después = c6d12ebd…
       md5(pg_get_functiondef('public.club_socio_mayor_edad_registrar(uuid,boolean,text)'::regprocedure)) as g2, -- antes = después = f1e9adfe…
       (select count(*) from public.club_miembro_roles where rol = 'socio') as socios;                -- después = antes (nadie la usó todavía)
rollback;
```
Además: «Supabase Preview» en success («All migrations are up to date») y la app abre el Club con owner y cajero.

## 6. Criterios de parada

La migración aborta sola si falta la 170/172, si alguna guarda md5 no coincide o si la función ya existe (nada queda a
medias). Si después el humo no da lo esperado (fila del ledger ≠ 1, forma o permisos distintos, guardas cambiadas): se
para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás

`scripts/sql/236_rollback.sql` (saca la función y la fila 236 del ledger; no borra datos: los socios que ya se sumaron
quedan como cualquier alta en caja). Con firma, como `postgres`, y en el mismo momento revertir el código de la app. Si la
236 ya está en el ledger de prod, el `.sql` se queda en `main` (regla 10) y la vuelta atrás es una migración nueva que
borra la función. **Si la 237 ya entró:** la 237 no depende de la 236 (no la llama), así que la vuelta atrás de la 236 no
obliga a sacar la 237; la pestaña Miembros de la Caja mostraría el error de «Sumar como socio» en la tarjeta.

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| 2026-12-07 08:23 | Lecturas previas en prod (§3, solo lectura) | agente constructor | ok (ledger 235; guardas iguales) |
| — | Firma sobre el SHA | dueño | pendiente |
