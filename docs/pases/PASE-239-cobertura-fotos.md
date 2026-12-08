# Pase a PROD de la mig 239 `fe_cobertura_fotos` (medidor «Cobertura de fotos», solo lectura) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (tres funciones nuevas). No se mergea ni se aplica sin su firma por chat sobre el SHA
de cabeza del PR.

Formato de `PASE-237`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/fotos-medidor-cobertura` sobre `main` `645f2d4`. Responsables: ejecución =
sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde, verificador independiente de
esquema y permisos). Validación física: la ve solo el dueño, detrás de su interruptor (no la ve el personal).

## 1. Qué pasa y qué no

**Pasa:** tres funciones nuevas, las tres `STABLE` con `search_path = public, pg_temp`:
- `_fe_fotos_ventana(desde, hasta)` (interna, sin EXECUTE para nadie): fotos factura/proforma no descartadas de la
  ventana, leídas como las lee `fe_conciliacion`, con la lectura de la IA.
- `_fe_foto_candidatas(desde, hasta, recepciones)` (interna): **la** regla «hay FE candidata» (solo facturas, no
  excluidas ni rechazadas; misma moneda y: mismo emisor, total ±1 %, ±30 días; o cualquier emisor, total ±₡1 / ±0,01,
  ±7 días). Con `recepciones` (las de `fe_conciliacion`) saca las FE ya tomadas por OTRA foto (ronda 2, I1). La
  reutiliza la pieza 2, que además tiene que sumar el local (con Nosara).
- `fe_cobertura_fotos(desde, hasta, local)` (`SECURITY DEFINER`, EXECUTE solo `authenticated`, **solo owner**: resto
  42501; ventana ≤ 92 días y desde ≥ hoy − 365, si no 22023): por semana CR, A / B / C con sub-baldes, ítems y lectura IA.
  Llama a `fe_conciliacion` (no la cambia).

**No pasa:** ninguna tabla, política, grant de tabla ni función existente; **no escribe nada** (I5: ni `cash_movements`,
`documents`, `inv_*` ni `fe_*`); `fe_conciliacion` intacta (guarda md5); sagrados sin cambios.

**Qué ve el personal:** nada. El dueño ve el bloque «📷 Cobertura de fotos» arriba de «🔗 Cruce de compras» solo si
prende «Cobertura de fotos» en Admin → Locales (guía 6.6 Tarea 5e; `INVENTARIO.md`). Sin pestaña nueva.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar.
- Blob de `supabase/migrations/239_fe_cobertura_fotos.sql`: **`72003311499d`** (ronda 2, 12 caracteres: 8 dígitos seguidos parecen un teléfono; ronda 1: `32a3ec01`).
- Guarda: `fe_conciliacion(text,integer)` md5 sin espacios **`1d361f8a4ca16ba4135749c265276678`** (la de la 216), leído
  en PROD y en staging (solo lectura, 8-dic ~09:10 CR, ledger 238): igual en los dos y en el repo. Y que las tres nuevas
  no existan.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en PROD (8-dic ~09:10 CR, `begin read only … rollback`, ref `yiczgdti…`, solo agregados)

| Qué | Valor |
|---|---|
| `max(version)` del ledger | 238 |
| `fe_cobertura_fotos` / `_fe_foto_candidatas` / `_fe_fotos_ventana` existen | no |
| Fotos (`documents`) en total / desde el 1-nov | 967 / 253 |
| Facturas electrónicas (`fe_comprobantes`) | 1260 |

## 4. Pruebas

- **Local (Postgres 16, base armada hasta la 238):** `python3 scripts/sql/239_pruebas.py --psql "<local>"` → **30/30**
  (ronda 2: + semana 3 con FE ya unida a otra foto, exacta por confirmar, NC, FE «personal» y FE rechazada; FE histórica
  = A moviendo el corte; tope de 365 días). `--mutar todas` → **20/20 muerden** (las 11 de la ronda 1 + candidata con
  FE tomadas, medidor sin recepciones, sin histórica, exacta como A, sin exacta_de, NC candidata, excluida candidata,
  rechazada candidata, sin tope de 365). Datos ficticios en una ventana FUTURA, todo en `begin … rollback`.
- **Staging:** la batería por el conector **fue cancelada** (trae el `delete` del ledger de la vuelta atrás, dentro del
  ROLLBACK). Regla 14: no se reescribió. Queda para la sesión de CC del dueño (Management API, ref de staging fijo):
  `python3 scripts/sql/239_pruebas.py --armar --compacto`, pegar y juzgar con `--veredicto '<r239>'`. Staging no tiene
  volumen (≈ 25 fotos) para medir tiempo.
- **P2 (prod, solo lectura y solo conteos, 8-dic, con I1 arreglado):** el SQL de la función **escrito en línea**, como
  owner con `request.jwt.claims` dentro de la transacción. **No se pudo medir la función creada:** en una transacción
  `read only` no se crean funciones y prod solo se lee; la medición de la función ya creada va en el humo de «después»
  (§5). Dos diferencias con la función: `_fe_fotos_ventana` lleva `set search_path` (no se «inlinea», R39) y el medidor
  la llama dos veces.

  | Ventana | Fotos | A | B | C | Tiempo |
  |---|---|---|---|---|---|
  | 1–22 nov, ronda 1 (sin I1) | 133 | 30 | 70 | 33 | 0,29–0,91 s |
  | **1–22 nov, ronda 2 (con I1)** | 133 | 30 | **64** | **39** | 1,01 s |
  | **29-nov → 8-dic (con I1)** | 58 | 24 | 17 | 17 | 0,19 s |
  | 92 días (8-sep → 8-dic, ronda 1) | 538 | — | — | — | 0,71 s |

  - 1–22 nov, con I1: B proforma 36 · sin pago 6 · por revisar 6 · mismo emisor 0 · otra cédula 16; C sin pago 10 ·
    emite FE 12 · nunca FE 17. I1 saca 6 fotos de B (las 2 de «mismo emisor», 3 de «sin pago» y 1 de «otra cédula»).
  - 29-nov → 8-dic: B proforma 10 · sin pago 3 · por revisar 2 · otra cédula 2; C sin pago 1 · emite FE 4 · nunca FE 12.
  - **A por FE histórica: 0 en las dos ventanas.** En prod el corte es el 1-nov: las A de noviembre salen del cruce
    (clave, regla 2, a mano o exacta), no de calces con FE históricas. (El «corte 29-nov» que leyó el
    verificador es el de staging.)
  - Diagnóstico ≈ 31 / 69 / 34; la ronda 1 daba 30 / 70 / 33. La diferencia de 1 no se investigó (habría que listar filas).

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                   -- antes 238 · después 239
       (select count(*) from supabase_migrations.schema_migrations where version = '239') as fila_239, -- antes 0 · después 1 (con su name)
       (select bool_and(p.provolatile = 's' and p.proconfig = array['search_path=public, pg_temp'])
          from pg_proc p where p.oid in (to_regprocedure('public.fe_cobertura_fotos(date,date,text)'),
                                         to_regprocedure('public._fe_foto_candidatas(date,date,jsonb)'),
                                         to_regprocedure('public._fe_fotos_ventana(date,date)'))) as forma,   -- después true
       (select prosecdef and not has_function_privilege('anon', oid, 'execute') and has_function_privilege('authenticated', oid, 'execute')
          from pg_proc where oid = to_regprocedure('public.fe_cobertura_fotos(date,date,text)')) as publica,  -- después true
       (select not has_function_privilege('authenticated', to_regprocedure('public._fe_foto_candidatas(date,date,jsonb)'), 'execute')
           and not has_function_privilege('authenticated', to_regprocedure('public._fe_fotos_ventana(date,date)'), 'execute')) as internas, -- después true
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public.fe_conciliacion(text,integer)'::regprocedure) as conc;                     -- antes = después = 1d361f8a…
rollback;
```

Después, el dueño (con su sesión): Admin → Locales → «Cobertura de fotos» prendido → Inventario → «🔗 Cruce de compras»
→ la ventana 1–22 nov tiene que dar ≈ 30 / 64 / 39 (puede moverse si se cruzaron fotos desde el 8-dic), en ≤ 2 s.

## 6. Criterios de parada

- La guarda frena (md5 de `fe_conciliacion` distinto): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success o el ledger no tiene exactamente 1 fila 239 con su `name`.
- La función tarda > 2 s o devuelve error para el owner en la ventana 1–22 nov (medirla en el humo de «después»: es la
  primera medición de la función creada).

## 7. Vuelta atrás

`scripts/sql/239_rollback.sql` (borra las tres funciones y la fila 239; no hay datos que deshacer) **y en el mismo
momento** un PR que saca el bloque (revert del código). Regla 10: si la 239 ya está en el ledger de prod, su `.sql` NO se
borra de `main`; la vuelta atrás es una migración nueva que hace el `drop`.

## 8. Orden

1. Firma del dueño sobre el SHA (y verificador independiente sobre ese SHA).
2. Ventana D1 (regla 3). Traer `main` si hace falta (regla 15: re-firma si cambia el SHA).
3. Merge → Branching aplica la 239 → humo §5 → bitácora acá y ⚡ARRANQUE («ledger 239»). Alinear staging.

## 9. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| | Firma del dueño sobre el SHA | | |
| | Merge y humo | | |
