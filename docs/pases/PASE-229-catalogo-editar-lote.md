# Pase a PROD de la mig 229 `inv_catalogo_editar_lote` (ítem 42: editar, fusionar con gancho I17, aceptar en lote con deshacer) — SIN FIRMA

**Ronda 3 (5-dic): RENUMERADA 227 → 229** (archivo, vuelta atrás, pruebas, carrera, registro, ESTADO y este PASE, antes
PASE-227). Se mergea después de la 228: con la 227, el gate (`migraciones.test.ts`, R16) y Branching la rechazaban por número
menor, y aplicada de cero en orden de archivo corría antes que la 228 y su guarda la frenaba. Ahora 224 → 225 → 226 → 228 →
229 de cero, en orden de archivo, aplica sin frenos (local, 5-dic). La 230 y la 231 quedan reservadas (PR 9 «Revisión» y PR 11
«proveedor único» de SPEC-flujo-compras-stock).
**Candados de filas de artículos (mutación 17 del verificador):** con `inv-sync:` tomado antes, hoy sobran (ninguna función
escribe esas filas sin `inv-sync:`); se dejan como defensa por si una función futura las toca sin pasar por `inv-sync:`.

**⚠ DEPENDE DE LA 228 (#462): se mergea DESPUÉS.** Orden fijado por el verificador del #462 y el coordinador (5-dic): primero
la 228, después la 229. La rama está rebasada sobre `claude/menores-224-325-326` (#462, cabeza `537e0f53`). La 229 parte del
cuerpo de `inv_producto_reasignar` que deja la 228 (freno 224-1 y orden 224-2) y le suma solo el gancho; guarda md5
`35ffa74ae1e20e8d415d2586e39fe8c1`. Orden común de candados (228, alineado con la 217): llave «inv-regla:» → «inv-sync:» →
filas de artículos ordenadas por id, también en `inv_lote_aceptar` e `inv_lote_deshacer` (reemplaza el arreglo de la ronda 2).

**Ronda 2 (5-dic, verificador independiente: CAMBIOS):** 9 mutaciones del verificador no caían → 9 casos nuevos (factor, otro
local, mismo nombre con otra unidad, reactivar con otra cuenta, compra duplicada al deshacer, owner deshace un lote ajeno,
deshacer de otro local, lote deshecho no vuelve a vigente, candado de la llave) y `229_carrera.py` (candados de artículos)
· deadlock lote ↔ fusión: el lote toma los artículos de destino ordenados por id antes de insertar · la guarda mide también
`inv_producto_crear` de 9 argumentos · registro: `ultimo_ledger_prod` 224, 229 a este PR, 228 reservada para menores ·
batería de staging en 2 bloques de < 100 KB y P2 ×3.

Formato de `PASE-224`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Origen: ítem 42 de PROMPT-CONTINUACION (B1 de G-019; P0 punto 7) y SPEC-flujo-compras-stock
(§2.7 I14/I17, §3.3, §4.1 fila «Ítem 42»). Rama `claude/42-catalogo-editar-fusionar`. Responsables: ejecución = sesión
coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate verde, batería + mutaciones +
contrato + P2 en staging por la sesión de CC del dueño —regla 14, §8—, verificador independiente —esquema, plata y permisos—).

**Numeración:** 225 y 226 las toman PRs abiertos (ítem 40 y otro); 223 reservada/no se usa: **229**. Branching rechaza una
versión menor que la última aplicada: si la 229 entra a prod ANTES que la 225/226, esas se renumeran en su propio PR
(ESTADO, «Numeración», regla 3). **La 229 necesita la 224 y la 222** (guarda).

## 1. Qué pasa y qué no

**Pasa:**
- `inv_productos.inventariable boolean not null default true` (todo sigue «se cuenta»; nadie la lee todavía: el conteo, PR 14).
- `inv_producto_edicion` (bitácora; solo inserta; RLS de lectura como `inv_producto_reasignacion`; sin grant de escritura) e
  `inv_producto_editar(id, nombre, area, categoria, inventariable, nota)`: **owner y contador**; null = no cambia; nombre
  único por local (sin mayúsculas); deja antes/después de lo que cambió. **No** cambia unidad ni cuenta del P&L.
- `_inv_freno_baja_articulo(id)` → texto o null: **el gancho de I17**. Hoy `select null`. Sin grant.
- `inv_producto_reasignar` **reemplazada** (guarda md5 `35ffa74a…`, el cuerpo que deja la 228): el MISMO cuerpo + `v_freno`, la llamada al
  gancho (después del «ya se pasó»), `'freno'` en la vista y `raise 22023 «No se puede fusionar …»` al aplicar si hay
  motivo. Con el gancho en null es idéntica (contrato: la batería de la 224, 88/88, corre igual con la 229 encima; prueba
  estática `invCompras.contrato229.test.ts` compara el cuerpo contra el de la 224 sacando solo esas líneas). **Fusionar = esta
  función**: no hay `inv_producto_fusionar`.
- `inv_lote` (bitácora; solo inserta; lo único que cambia es «deshecho» una vez, con el resultado; `op` único; RLS de
  lectura owner/contador y manager su local; sin grant de escritura).
- `inv_lote_aceptar(local, items, op)`: rol y local como `inv_linea_resolver` (owner, contador, manager de su local). Por
  línea replica el resolver de la 208 (guarda md5 `1f473047…`): misma llave, mismo candado `inv-regla:` (todas las llaves
  primero, ordenadas), mismas validaciones (líneas del proveedor con esa llave en el local —UNA lectura para todo el lote—,
  producto activo del local, factor 0 < f ≤ 100 000, cuenta activa), «ya_estaba» si es igual, la vigente anterior queda
  reemplazada en cualquiera de las dos tablas, nace la nueva. «nuevo» llama a `inv_producto_crear` (la de 6 argumentos,
  md5 `7ccee39e…`); si el nombre es de un artículo que creó un lote **deshecho** y coincide unidad, área, categoría y cuenta,
  lo reactiva en vez de chocar, **solo si la última baja fue ese deshacer** (Grok 351, ronda 4): el lote deshecho más nuevo que
  lo creó o reactivó lo bajó él (no está en su `quedan_activos`), nada lo tocó después (`actualizado_en = deshecho_en`, la
  misma transacción) y **no tiene un pase vigente** (`inv_producto_reasignacion`). Bajado a mano o fusionado → choca, como siempre. Guarda la regla anterior y la foto de sus compras (`id, estado, motivo_estado, estado_por,
  estado_en`). **Una** `inv_compras_sincronizar` al final. Todo o nada. `op` repetido → «ya_estaba» con el mismo resultado
  (otra persona u otro local con el mismo op → 22023).
- `inv_lote_deshacer(id, nota)`: owner y contador cualquier lote de su local; **manager solo los suyos**. Candados (orden de la 228): llaves →
  `inv-sync:` → `FOR UPDATE` de los artículos creados y de las reglas anteriores, por id. Por línea: si la regla del lote **ya no está vigente** (se cambió
  después) → no se toca («cambio_despues»); si la anterior apunta a un artículo **inactivo** → no se toca
  («articulo_inactivo», I14); si no: la del lote sale y sus compras quedan «reemplazado · lote_deshecho», la anterior vuelve
  (misma fila) y sus compras vuelven a su foto (mismas filas; si no vuelven todas, se para sin tocar nada). Sincroniza una
  vez. Los artículos creados/reactivados por el lote quedan inactivos si nada vigente los usa y el gancho no frena; si no,
  quedan activos y lo dice.

- **Grok 350 (preexistente en main, 208): `inv_producto_activo` reemplazada** (guarda md5 `df6c9848…`, leído en PROD el 5-dic):
  el MISMO cuerpo + `FOR UPDATE` de la fila del artículo y, si se **activa** uno con un pase vigente, `raise 22023 «Este
  artículo se pasó a otro: para volver a usarlo, deshacé el pase…»`. Antes cualquiera con permiso (manager incluido)
  reactivaba un fusionado. Desactivar, igual. Prod 5-dic: 0 pases vigentes (nada que corregir en los datos).

**No pasa:** `inv_linea_resolver`, `inv_compras_sincronizar`, `inv_producto_crear`,
`inv_producto_reasignacion_deshacer`, la guarda ×3, `inv_costos`, `inv_cola`, foto, `fe_*`, Caja (**ninguna función escribe
`cash_movements`**), P&L, Edge, sagrados. Ninguna fila de `inv_movimientos` se inserta ni se borra desde la 229 (las compras
nuevas las hace el sincronizador; acá solo cambia el estado).

**Lo que ve el personal:** ver la guía `docs/sop-app/INVENTARIO.md` («Inventario · editar, fusionar y lote»).

## 2. Huellas (SHA de la rama: la cabeza del PR al firmar)
- **Orden de merge previsto: 225 → 226 → 228 → 229.** La 226 (#459) reemplaza `inv_compras_sincronizar`: la guarda de la 229 NO
  exige su md5; exige que exista con la firma `(text)` y que su cuerpo vivo tome el candado `inv-sync:` (estructural, como la
  228; casos 98a/98b y mutaciones `sin_guarda_sync_candado` / `guarda_sync_por_md5`). Tampoco depende de `aviso_marcar_visto`.
- `sha256` `supabase/migrations/229_inv_catalogo_editar_lote.sql` = ver el cuerpo del PR (se recalcula en cada ronda)
- md5 sin espacios de los cuerpos (ronda 2, sobre la 228; `--medir` los devuelve en `md5_229`): `inv_producto_reasignar`
  `044c8d7b…` · `inv_lote_aceptar` `1c826321…` (ronda 8, `v_hay`; antes `768d8bce…`, `68d67f4a…`) · `inv_lote_deshacer` `217e4fc3…` (ronda 5: «desactivados»; antes `31f7e0c3…`) ·
  `inv_producto_editar` `16b088ea…` · gancho `28912d45…` · `inv_producto_activo` `03659179…` (ronda 4, Grok 350)
- Guarda R13 (vivas): `inv_producto_reasignar` `35ffa74ae1e20e8d415d2586e39fe8c1` (el que deja la 228; en prod HOY sigue el de la 224, `c7451ede…`, hasta que entre la 228) · `inv_linea_resolver`
  `1f4730478c63670d7fa1d198bd76d255` (208) · `inv_compras_sincronizar`: solo que tome `inv-sync:` (sin md5) ·
  `inv_producto_crear(6)` `7ccee39ebe3bf25e84ee75a9ce52d8d8` y `inv_producto_crear(9)` `86053293231e9e7440d7ebf311ed4565`
  (222) · `inv_producto_activo` `df6c9848adeda356ef9fc1fa5f13f2a2` (208; leído en PROD 5-dic, igual al repo). Las otras cuatro
  iguales en local y en prod (§3).

## 3. Lecturas previas en PROD (solo SELECT; las corre la sesión coordinadora con turno de prod, NO esta)
**Ya leídas por el verificador independiente (5-dic, prod `yiczgdti…`, solo lectura):** `inv_producto_reasignar` `c7451ede…`
(la de la 224: con la 228 en prod tiene que dar `35ffa74a…`) · `inv_linea_resolver` `1f473047…` · `inv_compras_sincronizar`
`529f1a30…` · `inv_producto_crear(6)` `7ccee39e…` · `inv_producto_crear(9)` `86053293231e…`. Repetir la consulta el día del pase
(DESPUÉS de que entre la 228):
```sql
begin read only;
select jsonb_build_object(
  'ledger', (select max(version) from supabase_migrations.schema_migrations),
  'md5_reasignar', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)'::regprocedure),
  'md5_resolver', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where proname = 'inv_linea_resolver'),
  'md5_sync', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_compras_sincronizar(text)'::regprocedure),
  'md5_crear6', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_producto_crear(text,text,text,text,text,text)'::regprocedure),
  'md5_crear9', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_producto_crear(text,text,text,text,text,text,text,numeric,text)'::regprocedure),
  'md5_activo', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_producto_activo(uuid,boolean)'::regprocedure),
  'pases_vigentes_origen_activo', (select count(*) from public.inv_producto_reasignacion r join public.inv_productos p on p.id = r.origen_id where r.vigente and p.activo),
  'objetos_229', (select count(*) from pg_proc where proname in ('inv_lote_aceptar', 'inv_lote_deshacer', 'inv_producto_editar', '_inv_freno_baja_articulo')),
  'reglas_vigentes_a_inactivos', (select count(*) from public.inv_linea_producto r join public.inv_productos p on p.id = r.producto_id where r.vigente and not p.activo)
)::text;
rollback;
```
Esperado: los 6 md5 de §2 (reasignar = `35ffa74a…`, el de la 228; activo = `df6c9848…`), `objetos_229` 0,
`pases_vigentes_origen_activo` 0 (5-dic: 0; si no es 0, hay un fusionado reactivado a mano: decide el dueño antes del pase). Si alguno difiere, la migración frena sola (guarda) y se rehace el paquete.

## 4. Pruebas (local, Postgres 16; ROLLBACK)
- **Ronda 3 (5-dic, como 229; base local `HASTA=228` con la 225 #457 y la 226 #459 de sus ramas):** batería **79/79** ·
  **51/51 mutaciones** (entera; en 6 bloques `--con228` sobre `HASTA=226`) · carrera S1–S4 sin deadlock y sus 2 mutaciones ·
  **contrato 224: 88/88** sobre 224 + 228 + 229; con la 225 y la 226 en el medio **85/88**, IGUAL que sin la 229 (control):
  los casos 94, 96 y 97 de la 224 reaplican la 224, cuya guarda exige el md5 de sincronizar de la 218 que la 226 reemplaza
  (preexistente, no es de la 229) · **batería de la 228: 38/38** sobre 224 + 225 + 226 con la 229 encima · aplicar de cero
  en orden de archivo hasta la 229: sin frenos · **P2** (sobre 225 + 226 + 228): lote20 1,6–2,1 s (×1,65–2,02),
  deshacer20 1,2–1,6 s; **la primera corrida en frío después de armar la base dio lote20 10,8 s (> 8 s)**: medir en staging ×3.
- **Ronda 2 sobre la 228 (5-dic):** base local `HASTA=224` + la 228. Batería **77/77** entera; bloques
  **57 + 21** (2 bloques, staging con la 228) y **19 + 21 + 19 + 13 + 9** (5 bloques, `--con228`: staging SIN la 228, se aplica
  adentro de la transacción descartada) · **49/49 mutaciones** en los dos modos · las 16 del verificador que corren en una
  sesión, con su script, **16/16 muerden** · **contrato 224: 88/88** (224 + 228 + 229) · **batería de la 228: 30/30 con la
  229 encima** (`--contrato228`: la 229 se aplica después de la 228 y se deshace antes de los casos 90+ de la 228) ·
  **carrera** `229_carrera.py` (T3 retiene inv-sync; la otra función entra primero a la cola): **S1** lote ↔ fusión, **S2**
  deshacer ↔ fusión, **S3** lote ↔ revertir de la 217, **S4** deshacer ↔ pasar de la 217: sin deadlock; mutaciones
  `lote_orden_invertido` → S1 y S3 con deadlock (40P01) y `deshacer_orden_invertido` → S2 y S4 con deadlock · **P2**
  medianas: vista 12 ms · editar 1 ms · lote20 1 392 ms (×1,64) · deshacer20 1 191 ms (×1,40).
- **Ronda 2 (primera versión, sobre la 224; reemplazada por la de arriba en el orden de candados):** batería **77/77** entera y **57/57 + 21/21** en los dos bloques de staging (corridos local, con y sin el
  formato de la API: terminan en `229-RESULTADO`) · **49/49 mutaciones** muerden, enteras y por bloques (las 32 de la
  ronda 1, las 16 del verificador que corren en una sesión y `sin_guarda_crear9`) · **carrera** `229_carrera.py b224`:
  **S1** lote ↔ fusión y **S2** deshacer ↔ fusión sin deadlock; mutaciones `lote_sin_lock_destinos` → S1 deadlock y
  `deshacer_sin_lock_productos` (la 17.ª del verificador, con el texto de la ronda 2) → S2 deadlock · **contrato 224: 88/88**
  · **P2** medianas: vista 13 ms · editar 1 ms · lote20 1 393 ms (×1,66) · deshacer20 1 197 ms (×1,43).
  Casos nuevos: l5b factor (0, > 100 000, también en «nuevo») · l6b línea solo en otro local · l5c mismo nombre nuevo con
  otra unidad · l17b el autor ya no es de ese local · l25b reactivar con otra cuenta choca · l25c lote deshecho no vuelve a
  vigente · l29 el **owner deshace el lote de un manager** (regla: owner y contador, cualquier lote de su local) · l30 no
  devuelve una compra si su línea ya cuenta por otra · l31 candado `inv-regla:` de cada llave · 97 guarda de crear(9).
- **Ronda 1:**
- **Batería** `python3 scripts/sql/229_pruebas.py --psql … --local` (base `HASTA=224` + preludios 207/211): **68/68**.
  E (editar): owner renombra y queda en la bitácora · contador recategoriza (solo lo que cambió) · manager, cajero y anon no
  · nombre de otro del local (mayúsculas) no; de otro local sí · sin cambios no deja fila · área, nombre y nota inválidos ·
  no toca unidad, cuenta, reglas ni compras · bitácora sin grant, no se edita ni se borra · RLS por rol.
  L (lote): cajero, manager de otro local y anon no · **atómico** (la última línea mala → no queda nada, ni el artículo
  nuevo) · misma línea dos veces · línea sin factura · vacío · manager de su local acepta 6 (producto, nuevo, cuenta, y tres
  con regla anterior: producto→producto, producto→producto, cuenta→producto) · reglas y compras · foto de compras (con la
  confirmada a mano) · mismo op = «ya_estaba» sin duplicar · op de otra persona no · «sin_cambios» · RLS y grants · bitácora
  inmutable · **deshacer**: otro manager del local no, manager de otro local no; el autor deshace: 5 deshechas y **1 tocada
  después (no la pisa)** · reglas EXACTAS (mismas filas) · compras EXACTAS (estado, motivo, quién, cuándo) y la factura que
  llegó entre medio cuenta · las del lote «lote_deshecho» · artículo creado inactivo y **ninguna regla vigente a un inactivo**
  · deshacer dos veces · re-aceptar reactiva el mismo artículo · nombre de un inactivo ajeno choca · artículo reactivado con
  otra asociación queda activo · anterior a un inactivo → «articulo_inactivo».
  F (fusionar): vista con «freno» null · **otra unidad → rechazo** · **el manager no fusiona** ni ve la vista · gancho lleno
  → la vista lo dice y aplicar frena sin tocar nada · mira el origen, no el destino · gancho en null fusiona y se deshace
  exacto con la 224 · sin grant para anon · ninguna función de la 229 escribe `cash_movements` · security definer + search_path.
  90–96: dos veces frena · vuelta atrás (reasignar = md5 224, sin funciones, **bitácoras y columna quedan**) · reaplicar ·
  guarda md5 de reasignar y del resolver · vuelta atrás dos veces · vuelta atrás frena si reasignar ya no es la de la 229.
- **Ronda 4 (Grok 350 y 351, 5-dic; base con `main` al día):** batería **88/88** (+ l32 bajado a mano después del deshacer
  · l33 el deshacer lo dejó activo y lo bajaron a mano · l34 reactivado por otro lote y fusionado · l35 control: creado,
  reactivado y deshecho dos veces → SÍ se reactiva · f8b/f8c manager y owner no activan un fusionado · f8d control · 99/99b
  guarda md5 de `inv_producto_activo` y su vuelta atrás). **Reproducido antes del arreglo:** l32, l33 y l34 caían (el lote
  reactivaba). En bloques de staging (local) 61/61 + 28/28 (93 y 88 KB). **Mutaciones 57/57 muerden** (nuevas:
  `reactiva_fusionado` → l34 · `reactiva_sin_ultima_baja` → l32 · `reactiva_quedo_activo` → l33 · `reactiva_sin_creado_por_lote`
  → l27, l33 · `activo_reactiva_fusionado` → f8b, f8c · `sin_guarda_activo` → 99; `lote_reactiva_cualquiera` ahora saca la
  guarda nueva entera → l32, l33, l34). **Carrera** `229_carrera.py`: S1–S7 ✓ (nuevas: S5 «Activar» contra una fusión en
  curso: espera la fila y frena; S6 en transacciones confirmadas de verdad: bajado a mano → choca; S7 control → reactiva) y
  sus 5 mutaciones muerden (`activo_sin_for_update` → S5: **sin el FOR UPDATE la carrera reactiva el fusionado**;
  `reactiva_sin_ultima_baja` → S6; `reactiva_reloj_de_pared` → S7). Contratos: `--contrato` 88/88 · `--contrato228` 38/38. P2:
  lote20 1,58–1,65 s (×1,77–1,79) · deshacer20 1,28–1,38 s (×1,45–1,47); la primera corrida en frío dio lote20 12,5 s (lo de
  siempre, ver ronda 3). **Límite:** l32 simula «otra transacción» corriendo `actualizado_en` 1 s (la batería es UNA
  transacción); la versión de verdad es S6.
- **Ronda 5 (menores del verificador, 5-dic):** `inv_lote_deshacer` cuenta en «desactivados» solo los artículos que pasó de
  activo a inactivo (`get diagnostics`; uno ya inactivo no suma: l36). Casos nuevos: l36 · f9b (después de **deshacer el pase**,
  el manager baja y vuelve a activar el artículo: solo frena un pase **vigente**). Carrera **S8** (confirmada, DOS lotes: crear →
  deshacer → reactivar con otro lote → deshacer → el 3.er lote reactiva). Batería **90/90** (bloques 62/62 + 29/29, 94 y 89 KB) ·
  mutaciones **59/59** (`v4_activo_sin_vigente` → f9b · `deshacer_cuenta_ya_inactivos` → l36) · carrera S1–S8 ✓ y 7/7 mutaciones
  (`v1_orden_asc` → S8 · `v2_sin_reactivados` → S8 · `reactiva_reloj_de_pared` → S7, S8) · contratos 88/88 y 38/38.
- **Ronda 7 · P2 en staging (local, mismo volumen, PG16):** sembrar 0,8–1,0 s · cada medición: con la base «tibia» 7,6–9,1 s
  (armado de las compras ~3 s + lote20 1,4–2,1 s + deshacer20 1,1–1,4 s); la PRIMERA medición después de sembrar, 57–87 s, casi
  todo en el armado (la sincronización completa de la 208/218 sobre una inv_movimientos sin historia: 69 s medidos), no en la
  229 · limpiar < 1 s, 0 restos. En staging (~×2,7 de local) la 1.ª medición puede pasar los 2 min por ese armado.
  **⚠ Hallazgo de rendimiento de la 229 (no del armado):** `inv_lote_aceptar` con 20 líneas tarda **10,4–13,4 s en frío** (>
  8 s) en 6 de ~12 corridas locales, contra 1,4–2,1 s en caliente; el resolver y el deshacer no cambian. Con auto_explain: la
  consulta `v_hay` (`fe_comprobantes_pl` × `fe_lineas` filtrada por proveedores del lote) elige nested loop con la pkey de
  `fe_lineas` recorrida entera por cada FE (58 M filas descartadas, 11 s). Arreglo posible (no aplicado: la migración no se
  toca): buscar por (proveedor, llave) con EXISTS por índice. Decide el coordinador.
- **Ronda 8 · arreglo de `v_hay` (hallazgo de la ronda 7):** la consulta «¿hay líneas de ese proveedor con esa llave en el
  local?» de `inv_lote_aceptar` era UN join `fe_comprobantes_pl × fe_lineas` filtrado por los proveedores del lote. Plan malo
  capturado (auto_explain, local, seed ×3 sin estadísticas, 11,0 s): `Nested Loop` (estimado rows=1) con `Index Scan using
  fe_lineas_pkey` **sin Index Cond** (16 140 filas × 3 600 vueltas, `Rows Removed by Join Filter: 58 087 860`) debajo de un
  `Hash Semi Join` sobre `jsonb_array_elements`. **Ahora:** por proveedor y en dos pasos sin join: (1) los ids de
  `fe_comprobantes_pl` del local con `emisor_cedula = proveedor` (2,6 ms sin estadísticas) y (2) `fe_lineas where
  comprobante_id = any (ids)` (una sola tabla; 180 ms sin estadísticas, casi todo `_inv_llave`). Ese plan de 58 M filas ya no
  se puede armar. Mismo resultado (100 llaves en el escenario; batería igual). Mutaciones nuevas: `v_lote_otro_local` (paso 1
  sin el local) → l6b · `v_hay_todas_las_lineas` (paso 2 sin los ids) → l6b.
  **lote20, local, ×3, 12 corridas c/u** (frío = base recién armada + semilla recién sembrada + Postgres reiniciado; caliente
  = la siguiente): **después** frío 1,41–2,17 s · caliente 1,43–1,98 s; **antes**, mismo protocolo, frío 1,43–2,78 s ·
  caliente 1,47–2,31 s (este protocolo NO dispara el plan malo; las corridas de 10–13 s de la ronda 7 salieron de bases con
  estadísticas viejas). **Peor caso sintético** (solo local: estadísticas de `fe_comprobantes` y `fe_lineas` borradas antes del
  lote): antes 7,8–8,1 s, después 7,6–10,3 s, pero **8,4 de 9,3 s están adentro de `inv_compras_sincronizar` (208/218)**, una
  sentencia por compra × 1 743 (6,1 s); lo propio de la 229 suma 0,6 s (`v_hay` 0,36 s). Eso es de la 208/218 y no se tocó.
  Batería 90/90 · bloques 62+29 y `--con228` 9 bloques (máx. 94,3 KB) · mutaciones 60/60 · carrera S1–S8 y 7/7 · contratos
  88/88 y 38/38.
- **Mutaciones (rondas 1–3): 32/32 muerden** (`--mutar todas`; `--lista` dice qué cae con cada una).
- **Contrato de igualdad:** `--contrato` (base `HASTA=222`): la batería de la 224 con la 224 + 229 → **88/88**.
- **P2** (`--medir --local`, semilla ×3 de la 224: 3 600 FE, 16 140 líneas, 631 reglas; lote de 20 líneas que YA tienen
  regla, 1 743 compras que se mueven = peor caso), dos corridas de 5 rondas: medianas vista 16–23 ms · editar 1 ms · **lote20
  1 766–2 039 ms** (×1,50–2,06 de UNA línea con `inv_linea_resolver`; hoy esas 20 son 20 llamadas en fila, ~×20) · **deshacer20
  1 363–1 468 ms** (×1,16–1,48). Metas: < 8 s; lote ≤ ×3 y deshacer ≤ ×2 de `resolver_regla`. **Falta en staging** (§8).
- **Staging: NO corrido** por esta sesión (pedido: no tocar staging). Prompt en §8.
- **NO PROBADO:** pantalla en teléfono real y por rol con usuarios reales; carrera lote ↔ resolver suelto (los dos toman
  la misma llave primero; no hay escenario) y lote ↔ reactivación de un artículo de un lote deshecho (fila tomada a mitad).

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta)
La de §3, antes y después. **Después:** ledger con **una fila 229** `inv_catalogo_editar_lote` · `md5_reasignar` =
`044c8d7b…` · `md5_activo` = `03659179…` · `objetos_229` 4 · `reglas_vigentes_a_inactivos` igual que antes · y:
```sql
begin read only;
select jsonb_build_object(
  'lotes', (select count(*) from public.inv_lote), 'ediciones', (select count(*) from public.inv_producto_edicion),   -- 0, 0
  'no_inventariables', (select count(*) from public.inv_productos where not inventariable),                            -- 0
  'anon_ejecuta', (select count(*) from pg_proc where proname in ('inv_lote_aceptar', 'inv_lote_deshacer', 'inv_producto_editar', '_inv_freno_baja_articulo')
                   and has_function_privilege('anon', oid, 'EXECUTE')),                                                  -- 0
  'auth_escribe', has_table_privilege('authenticated', 'public.inv_lote', 'INSERT')
                  or has_table_privilege('authenticated', 'public.inv_producto_edicion', 'INSERT'),                    -- false
  'freno_hoy', (select count(*) from public.inv_productos p where public._inv_freno_baja_articulo(p.id) is not null)    -- 0
)::text;
rollback;
```

## 6. Criterios de parada
Cualquier diferencia en §5 · Branching falla · la migración aborta por una guarda (no tocó nada: se investiga, no se fuerza)
· «Productos» o «Por factura» no cargan.

## 7. Vuelta atrás
`scripts/sql/229_rollback.sql` (una transacción; frena si `inv_producto_reasignar` o `inv_producto_activo` ya no son las de la
229; deja `inv_producto_activo` como la 208, md5 `df6c9848…`) **y en el mismo
momento** un PR que saca el `.sql` de `main` (si la 229 ya está en el ledger, el `.sql` no se borra: regla 10). Deja
`inv_producto_reasignar` como la deja la 228 (md5 `35ffa74a…`) y saca las 4 funciones. **No borra** `inv_lote`,
`inv_producto_edicion` ni `inventariable` (decisiones de personas, §3.3 regla 2): sin funciones nadie las escribe. **No
deshace** lotes ni ediciones: antes, `inv_lote_deshacer(id, nota)` si hace falta. La pantalla, sin la 229, vuelve sola a
aceptar en fila (`PGRST202` → camino viejo) y «Editar artículo…» falla con su mensaje: revertir también el front.

## 8. Prompt para la sesión de CC del dueño (staging; Management API, ref fijo)
Tamaños por llamada (tope propio < 95 KB c/u, lo verifica el .py antes de mandar): con la 228 ya en staging, 2 bloques (≈ 94 y
87 KB) y P2 ≈ 52 KB; SIN la 228 en staging (`--con228`, la aplica adentro de la misma transacción descartada), **9 bloques**
(ronda 6: 90, 94, 95-, 88, 90, 90, 90, 90 y 88 KB; L en 4 partes, guardas en 3 y sin escenario) y P2 ≈ 79 KB. La
migración va UNA vez por llamada (como texto en una tabla temporal; las huellas md5 de los cuerpos no cambian).
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/42-catalogo-editar-fusionar, cabeza <SHA del PR>.
Objetivo: batería, 59 mutaciones y P2 ×3 (C25/R39) de la mig 229 en STAGING, sin dejar nada: cada llamada de batería y de medición
termina en un ERROR a propósito con el resultado en JSON (nunca llega a commit). Las ÚNICAS que hacen COMMIT son --staging-sembrar
(datos ficticios con ids reservados) y --staging-limpiar (los borra). De a UNA llamada por vez.
0. Leé el ref en pantalla. Solo lectura: select max(version) from supabase_migrations.schema_migrations;
   select to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)');  → null
   md5 sin espacios: inv_producto_reasignar → 35ffa74a… si la 228 ya está en staging (usá los comandos SIN --con228) o
   c7451ede… si todavía no (usá los comandos CON --con228) · inv_linea_resolver → 1f473047… · inv_compras_sincronizar: que exista (sin md5)
   · inv_producto_crear(6) → 7ccee39e… · inv_producto_crear(9) → 86053293231e… · inv_producto_activo → df6c9848…
1. En el clon de la rama, con SUPABASE_ACCESS_TOKEN de la sesión (no lo muestres); [--con228] según el paso 0:
   python3 scripts/sql/229_pruebas.py --staging [--con228]                → un «bloque N: {"ok": …, "fallan": []}» por bloque, sin fallas
   python3 scripts/sql/229_pruebas.py --staging [--con228] --mutar todas  → 59 líneas «✓», ninguna «✗»
   P2 en TRES pasos (ronda 7; cada llamada de la API tiene statement_timeout de 2 min; staging ya tiene la 226 y la 228):
   python3 scripts/sql/229_pruebas.py --staging-sembrar   → COMMIT de la semilla ×3 (3 600 FE, 16 140 líneas, 1 221 artículos,
                                     631 reglas; local y fuente 'prueba-229m', usuario …8229-00000000aa01, claves Z229…; SIN compras):
                                     «"sembrado": true». Frena si el ledger no es 228, si la 229 está o si ya hay semilla.
   python3 scripts/sql/229_pruebas.py --staging-medir     → TRES veces (la 1.ª en frío): cada una aplica la 229, arma las compras de la
                                     semilla, mide UNA ronda y termina en ERROR con el JSON (no deja nada); 4 líneas «✓»/«✗» por
                                     corrida. Traé las tres salidas tal cual. Si una se corta por el timeout, repetila una vez y decilo.
   python3 scripts/sql/229_pruebas.py --staging-limpiar   → SIEMPRE al final (aunque algo falle): «"limpio": true, "restos": 0,
                                     "ledger": "228", "la_229": false». Si dice que hay compras del local de prueba, NO borra nada: avisá.
   Los contratos (--contrato, --contrato228) y la carrera (229_carrera.py) son SOLO locales: no los corras en staging.
2. Repetí el 0 (to_regprocedure → null) y: select count(*) from auth.users where id::text like '00000000-0000-4000-8229-%';  → 0
Guardrails: no apliques la 229 (ni la 228) en staging ni toques prod. Si algo pide confirmar un drop/delete/truncate, NO reescribas el
SQL para esquivarlo (regla 14): pará y avisá. Si sale «✗» o fallan casos, no reintentes: traé la salida tal cual.
Entrega: las salidas, hora CR y SHA.
```

## 9. Decisiones
Ver la descripción del PR (spec, D-42-x y «DECISIÓN DEL DUEÑO»).

## 10. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | — | Sin firma todavía |
| 2026-12-05 | Agente constructor | Ronda 8: `v_hay` en dos pasos sin join (plan de 58 M filas imposible); lote20 frío 1,4–2,2 s; el peor caso sintético está en la sincronización 208/218 |
| 2026-12-05 | Agente constructor | Ronda 7: P2 de staging en 3 pasos (sembrar con COMMIT · medir 1 ronda por llamada ×3 · limpiar); hallazgo de rendimiento: lote20 en frío 10–13 s (consulta `v_hay`) |
| 2026-12-05 | Agente constructor | Ronda 6: `--con228` en 9 bloques < 95 KB (1c pesaba 104 KB); mismos casos, mismas mutaciones; migración sin cambios |
| 2026-12-05 | Agente constructor | Ronda 5: menores del verificador (S8, f9b, «desactivados» solo los que pasaron a inactivo) |
| 2026-12-05 | Agente constructor | Ronda 4 (Grok 350 y 351): guarda de reactivar en `inv_lote_aceptar` e `inv_producto_activo` frena con pase vigente; main al día (merge) |
