# Pase a PROD de la mig 231 `proveedor_unico` (PR 11 de SPEC-flujo-compras-stock, contrato C-5) — SIN FIRMA

> **Estado:** PR en borrador. **No se mergea ni se aplica sin la firma del dueño sobre el SHA de la cabeza.** Vía:
> **merge → Branching** (regla 1). Nada a mano. Staging: no se tocó (la batería en staging la corre la sesión de CC del
> dueño, §8). Repo público: acá solo conteos; ni nombres, ni cédulas, ni montos.

## 1. Qué pasa y qué no

**Pasa** (una transacción de Branching):
- `suppliers` + `cedula`, `cedula_tipo`, `razon_social`, `cedula_origen`. Relleno desde los **21** vínculos activos de
  `fe_emisor_proveedor` (sin tocar `updated_at`: se apaga el trigger de la 001 solo durante el relleno).
- Índice único parcial `suppliers_cedula_activa_uq (cedula) where is_active and cedula is not null`.
- `fe_emisor_proveedor` pasa a **derivarse** de `suppliers.cedula` (triggers en las dos tablas). La pantalla de hoy
  (Ficha de proveedores, que escribe directo el vínculo) sigue andando: el cambio se lleva al proveedor.
- Tabla `fe_emisor_destino` (decisión «no es proveedor», solo inserción, con nota, quién y cuándo).
- `fe_ajustes.proveedor_alta_auto` (**apagado**) + trigger AFTER INSERT en `fe_comprobantes` que, solo encendido,
  resuelve el emisor de una FE nueva (desde el corte, parseo `ok`); si falla deja un WARNING y la ingesta sigue.
- RPC: `proveedor_alta_desde_fe` (owner) · `fe_emisor_no_es_proveedor` / `fe_emisor_destino_quitar` (owner y contador) ·
  `fe_emisores_sin_destino` y `fe_emisores_no_proveedor` (**owner y contador**; el manager no, ronda 2) ·
  `fe_emisores_resolver` (owner) · `proveedores_duplicados` (owner).
- **Lo decidido a mano manda (ronda 2, V20/V21):** el modo automático (trigger y `fe_emisores_resolver`) **salta** un emisor
  que una persona ya decidió: fila de vínculo apagada (desvinculado a mano), proveedor con esa cédula aunque esté dado de
  baja, marca «no es proveedor» vigente o quitada, gasto o servicio aunque estén dados de baja. Queda en la lista como
  «a mano»; «Crear proveedor» del dueño sí funciona sobre él.
- **Por qué `fe_emisor_destino` no lleva `location_id`:** el emisor es una empresa (una cédula), global como `suppliers`;
  «no es proveedor» habla de esa empresa, no de un local. Lo que sí es por local (a qué cuenta va un gasto o servicio)
  ya vive en `fe_emisor_gasto` / `fe_emisor_servicio`, que llevan local. Como no hay local para filtrar, la tabla y la
  lista las leen solo owner y contador (la nota es de gerencia); el manager no.
- App (solo el owner la ve): tarjeta «Emisores sin proveedor (N)» en Inventario → 🔗 Cruce de compras.

**No pasa:** nada de `cash_movements` (ninguna función de la 231 lo escribe), `supplier_credits`, `credit_applications`,
`apply/create/delete_supplier_credit`, `reemplazar_pago_caja`, `_suppliers_guarda_pago` (215), `fe_ingestar` ni la Edge
`fe-ingesta`, ninguna función 207–224. **No se fusiona ningún proveedor** (§6). No se crea ningún proveedor al aplicar
(el interruptor arranca apagado y `fe_emisores_resolver` lo corre el dueño).

## 2. Huellas

| Qué | Valor |
|---|---|
| Rama · cabeza | `claude/pr11-proveedor-unico` · el SHA del PR al firmar |
| md5 `supabase/migrations/231_proveedor_unico.sql` | `a0e3074c5333d1a37af479d508832eb0` |
| md5 `scripts/sql/231_rollback.sql` | `7a89a089f5529ec7aa96c66c2bb11e82` |
| Guarda: md5(prosrc) `_suppliers_guarda_pago` | `91acdec3cec3d0e3510db281ac3f641f` (prod 5-dic = local; **releído por el verificador independiente**, ronda 1) |
| Guarda: md5(prosrc) `fe_receptores_sello` | `ffb4f02ca8585c79169bd1b30ef65577` (prod 5-dic = local; **releído por el verificador independiente**, ronda 1) |
| Guarda: triggers | suppliers `trg_suppliers_guarda_pago,trg_suppliers_updated_at` · fe_emisor_proveedor `trg_fe_emisor_proveedor_sello` · fe_comprobantes ninguno |
| Sagrados | `tipCalculations.ts` 7603ba5a · `cashUtils.ts` b597c697 · `cierrePozo.ts` bf22ee44 (sin cambios) |

### 2.1 Convivencia con 225–230 (PR abiertos)

Contrastado contra los borradores de la 225, 226, 228, 229 y 230 (copias del verificador, 5-dic): **ninguno** crea o
reemplaza funciones con los nombres de la 231, ni triggers en `suppliers`, `fe_emisor_proveedor` o `fe_comprobantes`, ni
columnas en `fe_ajustes`, ni toca `_suppliers_guarda_pago` / `fe_receptores_sello` (las guardas md5 de la 231 siguen
valiendo en cualquier orden). La 225 solo **lee** `suppliers.name`; la 226 solo **lee** `fe_emisor_proveedor` (cédula del
proveedor del pago «cuando tiene UN solo emisor vinculado», que la 231 garantiza: 1 proveedor = 1 cédula). La 227 no se
vio (sin borrador a la vista). Orden de ledger: 231 va después de 225–230 por número; si alguna entra después, Branching
la rechaza por versión menor (regla 3), no por choque con la 231.

## 3. Lecturas previas en PROD (5-dic, 04:40–05:20 CR; ref `yiczgdti…`; ledger 224; solo SELECT; solo conteos)

Consultas: [`scripts/sql/231_lecturas_prod.sql`](../../scripts/sql/231_lecturas_prod.sql) (L1–L6).

| # | Qué | Resultado |
|---|---|---|
| L1 | Emisores desde el corte · total | **36** · 55 |
| L1 | … con proveedor (vínculo activo) | **21** |
| L1 | … sin proveedor, con gasto o servicio vigente (destino) | **5** |
| L1 | … **sin proveedor ni destino** | **10** |
| L1 | Vínculos activos · a proveedor inactivo · proveedores con 2+ cédulas | 21 · **0** · **0** |
| L1 | Proveedores · activos | 91 · 64 |
| L2 | **Pares activos con la misma cédula** | **0** → la restricción va directo |
| L3 | Candidatos a duplicado por nombre (activos) | **2 pares**: par 1 «mismo nombre» (egresos 9 / 0; pendientes 0 / 0; créditos 0; sin vínculos) · par 2 «nombre contenido» (egresos 0 / 3; pendientes 0 / 0; créditos 0; vínculos 0 / 1) |
| L4 | Los 10 sin destino contra proveedores activos sin vínculo | **6** sin parecido (alta) · **3** con UN proveedor del mismo nombre o alias · **1** ambiguo (2 proveedores: es el par 1) |
| L5 | Huellas de la guarda | iguales a §2 |
| L6 | Humo (5-dic 05:20 CR) | egresos `19c60030…` (32 pendientes) · proveedores (columnas viejas) `574689f2…` · créditos `b8407ffe…` · aplicaciones `85f72591…` · vínculos `5501fad8…` |
| M5 (PR 0) | Notas de emisores sin proveedor | 2 notas de 1 emisor (está entre los 10) |
| M7 (PR 0) | Proveedores con ≥ 3 fotos y 0 FE en 30 días | 8; 7 sin emisor vinculado |
| M12 (PR 0) | Egresos de mercadería sin proveedor | 227 (221 de ene–may); nov y dic: 0. La 231 no los toca |

`fe_comprobantes.supplier_id` existe en prod y está vacío en todas las filas: la 231 no lo usa ni lo llena.

## 4. Pruebas (local, Postgres 16, base `HASTA=230` + preludios 207/211/215/231 + la 215; ROLLBACK)

- Batería `scripts/sql/231_pruebas.py --psql … --local`: **87/87** (ronda 3, solo la prueba: 16a cuenta únicamente los emisores de la batería, porque staging tiene emisores reales sin destino que caen en «alta» y daba 84/85; + 16a2 un emisor ajeno sin destino no cambia el 16a, 16a3 se deshace; 16c compara «quedan» con la lista y cuenta 2 de la batería; probado también sobre una base con un emisor ajeno cargado: la batería vieja da 84/85, la nueva 87/87; ronda 2: + 10d/10e rol primero, 12d/15f/1a desempate,
  14i/14j lectura por rol, 17i/17j/17k lo decidido a mano). Casos: relleno (1a, 1b), columnas viejas iguales con
  `updated_at` (2), **contrato de Caja idéntico** después de migrar (3) y después de todo (21), dos activos misma cédula →
  23505 (4, 4b normalizada), inactivo sí (5a) y reactivar no (5b), roles (6a–7b; el cajero sigue dando de alta sin cédula,
  6c), vínculo derivado (8a–8f), pantalla de hoy (9a–10c), invariante vínculo ⇔ cédula (3b, 8f, 11, 16d, 17h), lista
  (12a–13f), «no es proveedor» (14a–14h), alta desde FE (15a–15e), resolver (16a–16d, 16a2, 16a3: el ambiguo **no** crea un tercero),
  FE nueva con el interruptor (17a–17h: apagado no hace nada; encendido alta o por nombre; antes del corte / revisar /
  otro receptor nada; **un fallo no frena la ingesta**), candidatos (18a–18c), I5 estática (19), anon (20), guardas y vuelta
  atrás (90–95).
- Mutaciones `--mutar todas`: **36/36 muerden** (ver el cuerpo del PR).
- Casos y mutaciones del verificador independiente (28 casos V*, 12 mutaciones) contra esta cabeza: caen solo los que la
  ronda 2 cambió a propósito (V9, V10: el manager ya no lee; V20-OBS, V21-OBS: observaban el defecto y ahora dan «no»);
  2 de sus mutaciones ya no calzan (el texto cambió en la ronda 2) y las reemplazan `lista_manager` y `destino_leer_manager`.
- Formato staging (`para_staging`, compactado): **87/87** en local; bloque de **88 KB** (< 100 KB); medición **50 KB**.
- P2 sintética ×3 de prod (273 proveedores, 1 053 FE, 3 387 egresos; mediana de 3 rondas): insertar 150 FE **sin** la 231
  4,3 ms → **con** la 231 apagada 5,2 ms (diferencia < 100 ms) · encendida con 150 altas 309 ms · `fe_emisores_sin_destino`
  18 ms · `fe_emisores_resolver(false)` 19 ms · `proveedores_duplicados` 13 ms (ronda 2). Metas en `METAS` del script.
- TypeScript: contrato de Caja (`proveedorUnico.contratoCaja.test.ts`), RPC y lectura (`feCruce.contrato231.test.ts`),
  tarjeta (`InvEmisoresSinProveedor.render.test.tsx`) y «solo el owner» (`InvCruceFe.render.test.tsx`).

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta L6)

Antes: correr L6 **justo antes del merge** (los egresos cambian durante el día). Después (Branching en success, ledger
**231** con una fila): L6 otra vez → **egresos, créditos, aplicaciones y proveedores (columnas viejas, `updated_at`
incluido) idénticos**; vínculos idénticos (el relleno no los toca). Además:
- `select count(*) from suppliers where cedula is not null` → **21**; `… where cedula_origen = 'vinculo'` → 21.
- `select proveedor_alta_auto from fe_ajustes` → **false**.
- `select count(*) from fe_emisor_destino` → 0.

## 6. DECISIÓN DEL DUEÑO (después del merge; nada de esto lo hace la migración)

**D-231-1 · Los 2 pares por nombre (L3).** No son duplicados por cédula (no frenan el índice). Opciones por par:
(a) **no son el mismo** → nada; (b) **son el mismo** → fusión (procedimiento abajo). Recomendación: mirar los nombres con
`select public.proveedores_duplicados();` (como owner en la app o en la sesión de CC) y, si son el mismo, **(b) dejar
el que tiene egresos o cédula y desactivar el vacío**. Ninguno de los dos pares tiene pendientes ni créditos.

**Procedimiento de fusión (sin reescribir pagos; la sesión de CC del dueño, con su firma, por par; una transacción):**
1. `begin;` y releer: el que se apaga (B) tiene **0 egresos pendientes y 0 créditos** (`proveedores_duplicados()`).
   Si no, **parar**: con pendientes, Caja dejaría de encontrar sus datos de aviso; eso es otro PR.
2. Al que queda (A): `update suppliers set aliases = array(select distinct unnest(coalesce(aliases,'{}') || array[<nombre de B>])) where id = A;`
3. Si B tiene cédula y A no: `update suppliers set cedula = null where id = B;` y `update suppliers set cedula = <cédula> where id = A;`
   (el vínculo se mueve solo). Si los dos tienen cédula distinta: **parar** (son dos empresas).
4. `update suppliers set is_active = false where id = B;` (queda en la bitácora de proveedores).
5. Verificar: `select count(*) from cash_movements where supplier_id = B` = lo de antes (los egresos viejos **no** se
   mueven: quedan con B, inactivo); invariante: 0 filas de §4 «desfase»; `commit;`.

**D-231-2 · Los 10 emisores sin proveedor ni destino.** Opciones: (a) **recomendada**: después de D-231-1,
`select fe_emisores_resolver(false);` (vista previa; hoy daría 6 altas · 3 por nombre · 1 ambiguo, que con el par 1
resuelto pasa a «por nombre») y, si el dueño está de acuerdo, `select fe_emisores_resolver(true);` como owner; lo que quede,
uno por uno en la tarjeta (vincular, crear o «No es proveedor…»; «Deshacer» en los marcados). (b) Todos uno por uno en la tarjeta (≈ 10 toques).
Con eso se cumple el «Done»: **0 emisores desde el corte sin proveedor o destino**.

**D-231-3 · Interruptor `proveedor_alta_auto`.** (a) **recomendada**: encenderlo después de D-231-2 y de la validación
física de la tarjeta (`update fe_ajustes set proveedor_alta_auto = true;` con firma, como `cruce_exacta_auto`); desde ahí
cada emisor nuevo queda con proveedor (por nombre o alta) salvo los ambiguos, que se ven en la tarjeta. (b) Dejarlo
apagado y resolver a mano desde la tarjeta.

**D-231-4 · Altas automáticas visibles en Caja.** Un proveedor dado de alta desde la factura nace **activo** y aparece en
la lista de proveedores de Caja (con el nombre comercial de la FE). Recomendación: aceptarlo (es el proveedor real; evita
que el cajero cree otro a mano). Alternativa: nacer inactivo — pero entonces su vínculo no queda activo y el emisor sigue
«sin proveedor».

## 7. Criterios de parada

La guarda frena sola si: falta 207/209/211/215/217; `_suppliers_guarda_pago` o `fe_receptores_sello` no son las de §2;
los triggers no son los de §2; algo de la 231 ya existe; hay un proveedor con dos vínculos activos o un vínculo activo a un
proveedor inactivo; el relleno deja un vínculo con cédula distinta. Después del merge: si L6 cambia algo fuera de lo
esperado, o el ledger no tiene **una** fila 231 con su nombre → parar y avisar (no improvisar en prod).

## 8. Prompt para la sesión de CC del dueño (staging; Management API, ref fijo)

```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/pr11-proveedor-unico, cabeza <SHA del PR>.
Objetivo: batería (85 casos), 36 mutaciones y P2 ×3 de la mig 231 en STAGING, sin dejar nada: cada corrida termina en un ERROR
a propósito con el resultado en JSON (la transacción nunca llega a commit). De a UNA llamada por vez. Cada bloque pesa < 100 KB
(el script lo comprueba antes de mandarlo).
0. Leé el ref en pantalla. Solo lectura:
   select max(version) from supabase_migrations.schema_migrations;                          → 224 o más, y < 231
   select to_regprocedure('public._proveedor_resolver_emisor(text,text)');                  → null
   select md5(prosrc) from pg_proc where oid = 'public._suppliers_guarda_pago()'::regprocedure;  → 91acdec3…
   select md5(prosrc) from pg_proc where oid = 'public.fe_receptores_sello()'::regprocedure;     → ffb4f02c…
   (si staging no tiene la 215 o la 217, pará y avisá: la batería las necesita)
1. En el clon de la rama, con SUPABASE_ACCESS_TOKEN de la sesión (no lo muestres):
   python3 scripts/sql/231_pruebas.py --staging                  → {"ok": 87, "total": 87, "fallan": []}
   python3 scripts/sql/231_pruebas.py --staging --mutar todas    → 36 líneas «✓», ninguna «✗»
   python3 scripts/sql/231_pruebas.py --staging-medir            → corrélo 3 veces (P2 ×3); cada vez 5 líneas «✓»
   md5 del .sql en el clon: a0e3074c5333d1a37af479d508832eb0
2. Repetí el 0 (→ null) y: select count(*) from auth.users where id::text like '00000000-0000-4000-8231-%';  → 0
   select count(*) from public.suppliers where name like 'Proveedor ficticio 231m-%' or name like 'Proveedor de prueba 231%';  → 0
Guardrails: no apliques la 231 en staging ni toques prod. Si algo pide confirmar un drop/delete/truncate, NO reescribas el SQL
para esquivarlo (regla 14): pará y avisá. Si sale «✗» o fallan casos, no reintentes: traé la salida tal cual.
Entrega: las salidas, hora CR y SHA.
```

## 9. Vuelta atrás

`scripts/sql/231_rollback.sql` (una transacción) + un PR que saca el `.sql` de `main` (si la 231 ya está en el ledger,
el `.sql` **no** se borra: regla 10; se corrige con migración nueva). Saca triggers, funciones, índice e interruptor;
`fe_emisor_proveedor` vuelve a ser lo que escribe el owner (como en la 207). **Quedan** las columnas de `suppliers` (sin
unicidad) y `fe_emisor_destino` en solo lectura (decisiones de personas, spec §3.3 regla 2). Los proveedores dados de alta
desde la factura quedan como proveedores comunes. Probada en la batería (94, 95). La 231 no se puede volver a aplicar sobre
una base a la que se le hizo la vuelta atrás sin limpiar a mano.

## 10. Firma y bitácora

| Paso | Quién | Hora CR | Resultado |
|---|---|---|---|
| Batería en staging (§8) | sesión de CC del dueño | — | — |
| Verificador independiente (plata indirecta, esquema) | agente que no vio el trabajo | — | — |
| Firma sobre el SHA | dueño | — | — |
| Merge → Branching (ledger 231) | sesión coordinadora | — | — |
| Humo después (§5) | sesión coordinadora | — | — |
| D-231-1 / 2 / 3 | dueño | — | — |
