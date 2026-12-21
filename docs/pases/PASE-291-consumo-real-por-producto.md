# PASE-291 · Recetario PR 2: consumo real por producto (`inv_consumo_real`, ancla por producto) — CON FIRMA

> Función nueva de solo lectura que lee costos: **firma del dueño con el SHA de cabeza del PR #601** y Gate verde de ESE
> SHA. Entra por **merge → Branching** (regla 1); nada a mano en prod. Rama `claude/recetario-consumo-real`.
> Spec: [SPEC-recetario-consumo-por-producto](../specs/SPEC-recetario-consumo-por-producto.md) §2.7, §3.3, §5 (PR 2).
> Decisión del dueño **D-RC-5 (a)** (20-dic): ancla por producto. `inv_stock` no cambia.

## Qué pasa y qué no

- **Pasa:** se crea `public.inv_consumo_real(text, text, date, date)` (STABLE SECURITY DEFINER, `search_path = public,
  pg_temp`, EXECUTE solo `authenticated`). Por producto del área: había · entró · quedó · se gastó · colones, o «—» con su
  motivo; cobertura, «parcial», negativo fuera del total, «comprado sin lugar» del área, fechas del área. «Debió
  gastarse» = null (PR 10). En la app: «🗂 Ver conteos» → botón «Consumo» (gerencia).
- **Permisos:** `_inv_conteo_gerencia` (la de `inv_stock`): owner y contador, todo; manager, su local (locales estrictos);
  cualquier otro rol, el aparato y anon → 42501. Local nulo → 22023.
- **No pasa:** no crea tablas ni toca datos; no reemplaza ninguna función (`inv_stock`, `_inv_anclas` iguales); no escribe
  `cash_movements` (I5) ni `inv_movimientos`; sin `pg_net`; sin Edge ni secretos.
- **Por qué con firma:** función nueva que lee costos y regla de cálculo distinta a la de la 244 (D-RC-5).

## SHA y huellas

- SHA de cabeza: el del PR #601 al firmar (el dueño firma ESE SHA).
- md5(prosrc sin espacios) de `inv_consumo_real` **después**: `610f226aed183451743a66f1e3fb1e69` (ronda 2; = staging).
- Sin cambio: `inv_stock` `5098d5d382337382448b10fe9eabdec2` · `_inv_anclas` `ace1a4e02d1e095ef89b78565a4bd070` (los de
  la 249).
- sha256 `supabase/migrations/291_inv_consumo_real.sql` `2c783ef4dd253e6756cbbe685f3cd0932480672c4661d15cfb527348f7ea29d7` ·
  `scripts/sql/291_rollback.sql` `01ab3be79c1c6c5c26c5d8870e00d3779409220f6d8f92bb11ccedbf196450a8` (ronda 2).
- Guarda: se para sin tocar nada si la función ya existe o faltan `_inv_conteo_gerencia`, `_inv_hoy_cr`,
  `_inv_area_admite` o las columnas de la 249.

## Responsables

Ejecución: la sesión coordinadora (merge con turno de prod). Control: el dueño (firma) y el verificador independiente
(su veredicto sobre el SHA de cabeza).

## Prerrequisitos

1. **Orden de merge** (decisión del coordinador, sin renumerar): **287 → 288 → 289 → 290 → 291 → 292** (#588, #594, #596,
   #595, este #601, y #600 con la 292). Cada uno con `update-branch` y firma sobre el SHA final (regla 15).
2. **Si la 292 (#600) entrara antes que la 291**, Branching rechaza una versión menor que la última aplicada: la 291 se
   **renumera a 293** (R16) en este PR (archivo, rollback, pruebas, `migraciones-reservadas.json`, guía y este PASE) y
   se re-firma.
3. `ultimo_ledger_prod` de `supabase/migraciones-reservadas.json` se sube a 291 en este PR o en el del cierre, según cómo
   quede el orden.

## Lectura previa en prod (solo lectura, sesión coordinadora)

```sql
begin read only;
select max(version) as ledger from supabase_migrations.schema_migrations;               -- esperado: 290
select to_regprocedure('public.inv_consumo_real(text,text,date,date)') as existe;        -- esperado: null
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and proname in ('inv_stock', '_inv_anclas') order by proname; -- los md5 de arriba
select count(*) from public.cash_movements;                                              -- anotar
rollback;
```

## Prueba en staging (20-dic, conector «Supabase STAGING»)

`python3 scripts/sql/291_pruebas.py` arma la batería; se corrió en UNA transacción que termina en error (la función de
staging se saca DENTRO de la transacción para aplicar el archivo entero y el rollback): **291-OK, 40 de 40, 8 mutaciones
muerden** (ronda 2: + C23 «comprado sin lugar» por área y M8 sin el filtro de área). P2 con el triple de prod (51 lugares,
783 productos, 10 062 líneas, 30 000 movimientos): Barra 417 ms · Cocina 475 ms · 8 semanas 522 / 419 ms (meta < 2 s);
dato real de staging 35 ms. Detalle de casos y mutaciones: PR #601.

## Humo

**Antes** (prod, solo lectura): la lectura previa de arriba.

**Después** (prod, solo lectura, después de que Branching diga «All migrations are up to date»):

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;                          -- 291 (o la que siga)
select version, name from supabase_migrations.schema_migrations where version = '291';   -- 1 fila, inv_consumo_real
select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where proname = 'inv_consumo_real';  -- 610f226a…
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and proname in ('inv_stock', '_inv_anclas') order by proname; -- iguales a «antes»
select has_function_privilege('anon', 'public.inv_consumo_real(text,text,date,date)', 'execute');   -- false
select count(*) from public.cash_movements;                                              -- igual a «antes»
rollback;
-- anon recibe 42501:
begin read only;
set local role anon;
select public.inv_consumo_real('santa-teresa', 'barra');   -- ERROR 42501 (permission denied / sin acceso)
rollback;
```

**Consumo del 14-dic** (solo lectura, **después de que el dueño apruebe los lugares completos del 14-dic**), como owner
(su JWT en `begin read only`, regla 4):

```sql
begin read only;
select set_config('request.jwt.claims', json_build_object('sub', '<id del owner>', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.inv_consumo_real('santa-teresa', 'barra',  null, '2026-12-14')->'cobertura';   -- con_total_hasta: 117 de 117
select public.inv_consumo_real('santa-teresa', 'cocina', null, '2026-12-14')->'cobertura';   -- con_total_hasta: 87 de 144
rollback;
```

Si los números no son 117 y 87, comparar con la consulta del anexo de la spec («Cuántos productos tendrían total con ancla
por producto»): si la consulta suelta da otro número, se para y se revisa antes de mostrar «Consumo» al contador.

## Criterios de parada

Guarda falla · Branching no queda «All migrations are up to date» · md5 de `inv_stock`/`_inv_anclas` cambia ·
`cash_movements` cambia · anon no recibe 42501 · la función no está o su md5 no es el de arriba.

## Vuelta atrás

`scripts/sql/291_rollback.sql` (`drop function if exists public.inv_consumo_real(text, text, date, date)`). Con la 291 ya
en el ledger de prod, va como **migración nueva** con el mismo cuerpo (regla 10: el `.sql` de la 291 se queda en `main`).
Sin datos que perder. La pantalla sin la función muestra «El consumo todavía no está en la base: avisá al owner.»;
Conteos, Stock y aprobación siguen iguales.

## Orden

1. Firma del dueño con el SHA de cabeza (después de la 290 en `main`, con `update-branch`). 2. Lectura previa / humo
«antes». 3. Merge → Branching aplica la 291. 4. Humo «después». 5. Cuando el dueño apruebe los lugares del 14-dic:
consulta del 14-dic. Staging ya tiene la 291.

## Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| 2026-12-20 ~19:00 | Staging: 291 aplicada con el `.sql` tal cual + fila del ledger `291` | agente `claude/recetario-consumo-real` |
| 2026-12-20 ~19:15 | Staging: 291 re-aplicada (local nulo → 22023), md5 `d237c4e9…` | agente `claude/recetario-consumo-real` |
| 2026-12-20 (ronda 2) | Staging: 291 re-aplicada («comprado sin lugar» por área), md5 `610f226a…`, ledger sin duplicar | agente `claude/recetario-consumo-real` |
| | Firma del dueño sobre el SHA | |
| | Humo antes / merge / humo después | |
| | Consulta del 14-dic (después de aprobar los lugares) | |
