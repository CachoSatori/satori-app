# Pase a PROD de la mig 238 `caja_pago_foto_y_saldo_favor` (G-027: hallazgos 377 y 379) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** plata y esquema (reescribe `reemplazar_pago_caja` y `delete_movement_cascade`, suma una
función solo owner y una tabla de rastro). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR.

Formato de `PASE-237`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/g027-reemplazo-credito` sobre `main` `2b9a77f`.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde,
verificador independiente de plata y esquema, validación física: el personal ve un aviso nuevo en Caja).
Ventana: fuera de 19–22 h (función de plata en uso durante el servicio).

## Orden

Independiente de la 236/237 (no las llama). Si la 236 o la 237 entran antes, traer `main` y re-firmar el SHA (regla 15).
Branching rechaza una versión menor que la última aplicada (R16): la 238 tiene que entrar **después** de la 237.

## 1. Qué pasa y qué no

**Pasa:**
- `reemplazar_pago_caja` (= 206 + una línea): antes de borrar el pago viejo, **todas** las fotos (`documents`) enlazadas al
  viejo quedan enlazadas al pago nuevo (377). Misma transacción: si la cascada falla, el re-enlace se deshace.
- `delete_movement_cascade` (= 206 + dos cosas):
  - FASE 2b: si existe un `supplier_credits` con `origin = 'sobrepago'` y `source_movement_id` = este pago, **no borra**
    (errcode `SA379`, mensaje para el personal; dos textos: saldo vivo sin usar / saldo ya usado en otra factura). Como el
    reemplazo borra por la cascada, tampoco se **cambia** ese pago (379).
  - FASE 8: nunca borra una foto que esté enlazada a otro pago vivo (la que el reemplazo pasó al nuevo; 377 cuando el libro
    viejo cita la foto).
- `anular_saldo_favor_de_pago(saldo, nota)` nueva, **solo owner** (`SECURITY DEFINER`, `search_path` fijo, EXECUTE solo
  `authenticated`): para un saldo a favor por sobrepago con origen en un pago y **sin aplicaciones activas** (con
  aplicaciones se niega). Escribe el rastro y recién ahí saca el saldo a favor; después el pago se puede borrar o cambiar.
- Tabla nueva `supplier_credit_anulaciones` (solo inserción, triggers de inmutabilidad, RLS: leen owner, manager, contador;
  nadie escribe directo).

**No pasa:** no toca `_reemplazo_pago_coincide`, `apply_supplier_credit`, `delete_supplier_credit`, `fe_pago_grupos`,
políticas de `documents`/`cash_movements`/`cash_sessions`, la fase 8 general (384) ni datos existentes. No recupera las
fotos que ya quedaron huérfanas (H1) ni toca saldos a favor con origen ya borrado (H4). Sagrados sin cambios.

**Qué ve el personal:** al editar o borrar un pago que es «Movimiento origen» de un saldo a favor por sobrepago, el aviso
«Este pago generó un saldo a favor del proveedor (₡…) que sigue vivo…» y no cambia nada. Al editar un pago con foto, nada
nuevo en pantalla (la foto queda con el pago nuevo). Guía `docs/sop-app/6.2 Caja.md`, Tarea 3 y «Errores comunes».
**El dueño no tiene botón todavía** para la salida: la llama la sesión coordinadora con su firma, o va un PR de pantalla
aparte (decisión abierta, ver el PR).

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar.
- Blob de `supabase/migrations/238_caja_pago_foto_y_saldo_favor.sql`: **`616e1c1c`** · `scripts/sql/238_rollback.sql`:
  **`acd3c754`**.
- Guarda md5 (prosrc sin espacios): corre SOLO si `reemplazar_pago_caja` = `8545…a8d1b` (206), `_reemplazo_pago_coincide` =
  `ec56e5b7…` (202) y `delete_movement_cascade` = `bf0b1eda…` (206), y no existen la tabla ni la función nuevas. Ya
  aplicada (`94a2133d…` / `4a5d9a92…`) → se para sin tocar nada. Staging tenía las huellas de la 206 el 7-dic (leído).
- Después: `reemplazar_pago_caja` `94a2133de8c3fb79fd2ef7e6a5dc077b` · `delete_movement_cascade` `4a5d9a924962c09a75d71fbed117aea7`.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` (sin cambios).

## 3. Lecturas previas en PROD (a correr el día del pase, `begin read only … rollback`, ref `yiczgdti…`)

**No se corrieron** (el pedido G-027 no autoriza lecturas en prod). Las corre la sesión coordinadora antes del merge:

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,          -- ≥ 237; sin fila 238
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public.reemplazar_pago_caja(uuid,jsonb,text,text)'::regprocedure) as h_reemplazar,   -- 8545…a8d1b
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public.delete_movement_cascade(uuid,text,text,text)'::regprocedure) as h_cascada,    -- bf0b1eda…
       to_regclass('public.supplier_credit_anulaciones') as tabla,                                        -- null
       -- H4 · saldos a favor por sobrepago vivos con el origen YA borrado (379 pasado; la 238 no los toca)
       (select count(*) from public.supplier_credits sc where sc.origin = 'sobrepago' and sc.source_movement_id is null
           and sc.amount_crc > coalesce((select sum(ca.amount_applied) from public.credit_applications ca
                                          where ca.credit_id = sc.id and not ca.reversed), 0)) as h4_vivos_sin_origen,
       -- pagos que HOY quedarían frenados por la 238 (origen de un saldo a favor por sobrepago)
       (select count(*) from public.supplier_credits sc where sc.origin = 'sobrepago' and sc.source_movement_id is not null) as frenados,
       -- H1 · fotos «procesado» sin vínculo (377/384 pasado; la 238 no las re-enlaza)
       (select count(*) from public.documents where estado = 'procesado' and linked_movement_id is null) as h1_procesado_sin_vinculo,
       (select count(*) from public.documents d where d.estado = 'procesado' and d.linked_movement_id is null
           and exists (select 1 from public.inv_foto_lineas f where f.document_id = d.id)) as h8_con_lineas;
rollback;
```

Parada si `h_reemplazar` o `h_cascada` no son los de la 206 (la guarda abortaría igual) o si `frenados` > 0 sin que el
dueño sepa qué pagos quedan frenados (se le pasa la lista por chat, no al repo).

## 4. Prueba en staging (7-dic, ref `hwiatgic…`, una transacción `begin … rollback` por el conector)

`scripts/sql/238_pruebas.py --armar --staging` (la 238 entra dentro de la transacción; datos ficticios: local
`prueba-238`, proveedor A, montos ficticios):

| Corrida | Resultado |
|---|---|
| Batería con la 238 | **RESUMEN 43/43 TODO OK** |
| Mutación `viejas` (mismas pruebas 10–28 sobre las funciones de la 206, sin la 238) | **11/24** · caen 10a, 10b, 11a, 11b, 20, 20a, 21, 21a, 21b, 22, 22a, 23, 25 |
| Después, en staging (solo lectura) | tabla y función nuevas: no existen · `delete_movement_cascade` = `bf0b1eda` · ledger 237 · local `prueba-238`: 0 |

Local (Postgres 16, `local_armar_base.sh` + preludio 200/202/206): 43/43 y `--mutar todas` **25/25 muerden**.

**P2 (staging, ROLLBACK, volumen sintético 30.000 fotos y 3.000 saldos a favor con aplicaciones):** el re-enlace de fotos
(update por `linked_movement_id`) **2,9 ms** por llamada; el freno del saldo a favor **0,45 ms**. Sin índice nuevo (la fase 8
ya recorre `documents` por la misma columna).

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select count(*) from supabase_migrations.schema_migrations where version = '238') as fila_238,   -- antes 0 · después 1 (con su name)
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public.reemplazar_pago_caja(uuid,jsonb,text,text)'::regprocedure) as h_reemplazar,  -- después 94a2133d…
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public.delete_movement_cascade(uuid,text,text,text)'::regprocedure) as h_cascada,   -- después 4a5d9a92…
       (select p.prosecdef and p.proconfig = array['search_path=public, pg_temp']
               and not has_function_privilege('anon', p.oid, 'execute')
               and has_function_privilege('authenticated', p.oid, 'execute')
          from pg_proc p where p.oid = to_regprocedure('public.anular_saldo_favor_de_pago(uuid,text)')) as forma_salida,  -- después true
       (select relrowsecurity from pg_class where oid = to_regclass('public.supplier_credit_anulaciones')) as rls,          -- después true
       (select count(*) from public.supplier_credit_anulaciones) as rastro;                                                -- después 0
rollback;
```
Más los conteos de §3 (H4, H1, H8): **después = antes** (la 238 no toca datos). «Supabase Preview» en success («All
migrations are up to date»). Validación física del dueño: editar un pago con foto en Caja (la foto sigue en el pago nuevo).

## 6. Criterios de parada

La migración aborta sola si las huellas no son las de la 206, si la tabla o la función nuevas ya existen o si faltan
columnas. Si el humo no da lo esperado: se para y se avisa; no se improvisa en prod.

## 7. Vuelta atrás

`scripts/sql/238_rollback.sql`: guarda (solo si los cuerpos son los de la 238), deja las dos funciones **byte a byte** como
la 206 (probado: md5 = 206), saca `anular_saldo_favor_de_pago` y, si el rastro está vacío, la tabla; con filas la
**conserva** (es el rastro de quién anuló qué). Con firma, en una transacción. Si la 238 ya está en el ledger de prod, el
`.sql` se queda en `main` (regla 10) y la vuelta atrás entra como migración nueva con ese cuerpo. Con la vuelta atrás
vuelven 377 y 379. El cliente no necesita revertirse (sin el código `SA379` solo cae en el aviso de siempre).

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| 2026-12-07 | Batería en staging (§4), transacción con ROLLBACK | agente constructor | 43/43; mutación `viejas` 11/24 |
| — | Lecturas previas en prod (§3) | sesión coordinadora | pendiente |
| — | Firma sobre el SHA | dueño | pendiente |
