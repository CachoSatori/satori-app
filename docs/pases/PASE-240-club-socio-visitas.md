# Pase a PROD de la mig 240 `club_socio_visitas` (Club: «Visitas» en la ficha del socio) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (una función nueva del Club). No se mergea ni se aplica sin su firma por chat sobre
el SHA de cabeza del PR.

Formato de `PASE-237`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/club-ficha-visitas` sobre `main` `645f2d4`. Responsables: ejecución = sesión
coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde, verificador independiente de esquema,
permisos y privacidad, validación física: owner y manager ven la sección nueva en la ficha).

## Orden: 239 → 240

La 239 la tiene el PR del medidor de fotos. **Primero la 239**; después este PR trae `main` (re-firma si cambia el SHA,
regla 15) y Branching aplica solo la 240. Si la 240 entrara antes, Branching rechazaría después la 239 (R16): habría que
renumerarla. La 240 no depende de la 239. Al traer `main`, el choque esperado está en `supabase/migraciones-reservadas.json`
y en la fila de números de `ESTADO.md`: se resuelve solo ese bloque (lección (d) del ⚡ARRANQUE).

## 1. Qué pasa y qué no

**Pasa:** una función nueva `club_socio_visitas(p_miembro uuid, p_limite int = 20, p_antes timestamptz = null)`
(`SECURITY DEFINER`, `STABLE`, `search_path` fijo, EXECUTE solo `authenticated`):
- Owner y manager; el resto y anon, 42501. Ficha que no existe, P0002.
- Manager: la ficha tiene que pasar `club_ve_ficha` (176), si no 42501 «Esta ficha es de otro local» (el texto que la app ya
  traduce), y de las visitas ve solo las de sus locales (`club_ve_ficha` sobre el local de la visita).
- Devuelve `id`, `registrada_en`, `fecha` (día CR), `location_id`, `local` (nombre del Club en ese local; si no tiene, el
  del local) y `facturas` (números del PoS cruzados con `club_cruce_facturas`, como el Ranking; si no hay cruce y la caja
  eligió una factura, ese número). **Sin montos, contacto, quién registró, beneficio ni datos del pedido.**
- La más nueva arriba (`registrada_en desc, id desc`); página de 1 a 100 (null = 20); la siguiente con `p_antes` = la última.
- **Sin rastro:** la ficha no registra aperturas por este camino y la lista no trae contacto.

**No pasa:** ninguna tabla, política, grant de tabla ni función existente (no reemplaza nada: R13 no aplica); no escribe
nada (I5 no aplica); sagrados sin cambios.

**Qué ve el personal:** Club → Miembros → ficha (owner y manager): «Historial» pasa a «Historial de créditos» y, vacío,
dice «Sin movimientos de créditos.» (y, si el socio vino, que las visitas están abajo); debajo, la tarjeta «Visitas». Guía
`docs/sop-app/6.13 Club Satori.md`, Tarea 7. El cajero no la ve (su ficha de solo lectura, 237). Para el socio no cambia
nada (Club en pausa por la Wallet).

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar.
- Blob de `supabase/migrations/240_club_socio_visitas.sql`: **`dbb896d8`**.
- Guardas: de existencia (`club_ve_ficha`, `club_cruce_facturas`, `club_visitas_socio`, `pos_ndf_tickets` están; la
  función nueva no). No reemplaza ni envuelve funciones: sin guarda md5.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en PROD — PENDIENTE (las hace la sesión coordinadora, solo lectura)

Este agente no toca prod. Antes de la firma, `begin read only … rollback` en `yiczgdti…`:

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,               -- esperado 239 (o 238 si la 239 no entró: parar)
       (select count(*) from supabase_migrations.schema_migrations where version = '240') as fila_240, -- 0
       to_regprocedure('public.club_socio_visitas(uuid,int,timestamptz)') is null as no_existe,       -- true
       to_regprocedure('public.club_ve_ficha(text)') is not null as ve_ficha,                          -- true
       (select count(*) from public.club_visitas_socio) as visitas,
       (select max(n) from (select count(*) n from public.club_visitas_socio group by miembro_id) x) as max_por_socio;
rollback;
```
`max_por_socio` dice cuántas páginas de 20 tiene el socio que más vino (la función lee solo las filas de un socio, por el
índice `club_visitas_socio_miembro_idx`, y cruza el PoS de a 20 visitas por llamada).

## 4. Pruebas

- **Local (Postgres 16, base armada con `local_armar_base.sh`, sin la 240):**
  `python3 scripts/sql/240_pruebas.py --local "<local>" --semilla-local`: **14/14**. `--mutar todas`: **8/8 muerden**
  (`sin_filtro_visitas` → 02 · `sin_filtro_ficha` → 03 · `orden_asc` → 01, 02, 06 · `sin_rol` → 04 · `pagina_repite`
  → 06 · `sin_cruce` → 08 · `sin_tope` → 12 · `todo_error` → 8 casos con resultado, sin abortar).
- **Staging:** **NO PROBADO por este agente.** El conector canceló la confirmación del lote (trae el `drop` y el `delete`
  del rollback) y, por la regla 14, no se reescribió para esquivarla. La corre la sesión de CC del dueño por Management API
  con el ref de staging fijo: `python3 scripts/sql/240_pruebas.py --armar` (termina en ROLLBACK; si falla un caso, aborta
  con «240-FALLAN: …»).

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                  -- antes 239 · después 240
       (select count(*) from supabase_migrations.schema_migrations where version = '240') as fila_240, -- antes 0 · después 1 (con su name)
       (select p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=public, pg_temp']
               and not has_function_privilege('anon', p.oid, 'execute')
               and has_function_privilege('authenticated', p.oid, 'execute')
          from pg_proc p where p.oid = to_regprocedure('public.club_socio_visitas(uuid,int,timestamptz)')) as forma; -- después true
rollback;
```
Además: «Supabase Preview» en success («All migrations are up to date»); validación física del dueño: abrir la ficha de un
socio que vino (owner y, si se puede, manager) y ver sus visitas con local y factura.

## 6. Criterios de parada

La migración aborta sola si falta la 150/176 o si la función ya existe, y si los permisos no quedan como se espera. Si el
humo no da lo esperado: se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás

`scripts/sql/240_rollback.sql` (saca la función y la fila 240 del ledger; no hay datos que borrar). Con firma, como
`postgres`, y en el mismo momento revertir el código de la app (sin la función, la tarjeta «Visitas» muestra el error y el
resto de la ficha sigue andando). Si la 240 ya está en el ledger de prod, el `.sql` se queda en `main` (regla 10) y la
vuelta atrás es una migración nueva.

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| 2026-12-08 09:30 | Pruebas locales 14/14 y 8/8 mutaciones | agente constructor | ok |
| 2026-12-08 09:31 | Batería en staging por el conector | agente constructor | cancelada por el conector (regla 14): NO PROBADO |
| — | Lecturas previas en prod (§3) | sesión coordinadora | pendiente |
| — | Firma sobre el SHA (después de la 239) | dueño | pendiente |
